import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import type { BallEvent, CommentaryEvent } from '../../../shared/events.js';
import type { Db } from '../db/pool.js';
import type { Bus } from '../realtime/bus.js';
import type { Ai } from './client.js';
import { problemWithLine } from './grounding.js';

/** How long a bowled ball waits for its AI line before the template line is used. */
const LINE_WAIT_MS = 4_000;
const REWRITE_BALLS = 12;

const SYSTEM = `You write live cricket commentary for Indian fans reading on their phones.
You get a JSON list of balls. Write exactly one line for each, copying its seq.
Rules:
- At most 20 words. Vivid, warm and varied, like a radio commentator. Plain English.
- Use only facts in that ball's own data. Never invent a number, a name, a shot direction, a record or crowd detail.
- Prefer words to numbers. If you use a number, it must appear in that ball's data.
- Never mention or hint at any other ball in the list.
- "what" says exactly what happened. Never contradict it.`;

const linesSchema = z.object({ lines: z.array(z.object({ seq: z.number(), text: z.string() })) });

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What happened on a ball, in fixed words. Shared by the AI prompt and the template. */
export function describeBall(b: BallEvent): string {
  const { extras, wicket } = b;
  const parts: string[] = [];
  if (extras.wides) parts.push(extras.wides === 1 ? 'wide' : `wide, ${extras.wides} runs in all`);
  if (extras.noBalls) parts.push('no-ball, free hit next');
  if (b.batRuns === 4) parts.push('FOUR');
  else if (b.batRuns === 6) parts.push('SIX');
  else if (b.batRuns > 0) parts.push(plural(b.batRuns, 'run'));
  if (extras.byes) parts.push(plural(extras.byes, 'bye'));
  if (extras.legByes) parts.push(plural(extras.legByes, 'leg bye'));
  if (wicket) {
    const how = wicket.kind === 'caught' ? `caught by ${wicket.fielder}`
      : wicket.kind === 'stumped' ? `stumped by ${wicket.fielder}`
        : wicket.kind === 'run out' ? `run out by ${wicket.fielder}` : wicket.kind;
    parts.push(`OUT! ${wicket.player} ${how}`);
  }
  return parts.join(', ') || 'no run';
}

export const autoLine = (b: BallEvent): string => `${b.bowler} to ${b.batter}: ${describeBall(b)}.`;

const factsFor = (b: BallEvent) => ({
  seq: b.seq, over: `${b.over - 1}.${b.ball}`, bowler: b.bowler, batter: b.batter,
  what: describeBall(b), batting: b.battingTeam, scoreAfter: `${b.score.runs}/${b.score.wickets}`,
  ...(b.score.requiredRate === null ? {} : { runsNeeded: b.score.target! - b.score.runs }),
});

/**
 * Gives every ball one line of commentary.
 *
 * The over's balls are decided once predictions lock, so one request at the
 * start of the over covers all of them. A line is published only after its
 * ball. Nothing in the match ever waits for this class.
 */
export class Commentator {
  private lines: Promise<Map<number, string>> | null = null;

  constructor(
    private readonly db: Db,
    private readonly bus: Bus,
    private readonly ai: Ai,
    private readonly log: FastifyBaseLogger,
    /** AI writes only while someone is watching, unless the settings say always. */
    private readonly shouldUseAi: () => boolean,
  ) {}

  overPlanned(balls: readonly BallEvent[]): void {
    this.lines = this.ai.enabled && this.shouldUseAi() ? this.write(balls, 12_000) : null;
  }

  ballBowled(ball: BallEvent): void {
    const lines = this.lines;
    void (async () => {
      const timeout = new Promise<null>((resolve) => { setTimeout(resolve, LINE_WAIT_MS, null).unref(); });
      const inTime = lines && await Promise.race([lines, timeout]);
      const line = inTime?.get(ball.seq);
      await this.save(ball, line ?? autoLine(ball), line ? 'ai' : 'auto');
      if (!lines || inTime) return;
      // The AI line was slow. Better late than never: it replaces the template.
      const late = (await lines).get(ball.seq);
      if (late) await this.save(ball, late, 'ai');
    })().catch((err: unknown) => this.log.warn({ err }, 'commentary was not saved'));
  }

  /** When a fan arrives after a quiet spell, gives the balls on their screen real commentary. */
  async rewrite(balls: readonly BallEvent[]): Promise<void> {
    if (!this.ai.enabled) return;
    const plain = balls.filter((b) => b.commentary?.source === 'auto').slice(-REWRITE_BALLS);
    if (plain.length === 0) return;
    const lines = await this.write(plain, 12_000);
    for (const ball of plain) {
      const line = lines.get(ball.seq);
      if (line) await this.save(ball, line, 'ai');
    }
  }

  private async write(balls: readonly BallEvent[], timeoutMs: number): Promise<Map<number, string>> {
    const result = await this.ai.json({
      purpose: 'commentary', system: SYSTEM, data: balls.map(factsFor), schema: linesSchema,
      timeoutMs, maxTokens: 2_000, tries: 2,
    });
    const bySeq = new Map(balls.map((b) => [b.seq, b]));
    const good = new Map<number, string>();
    for (const { seq, text } of result?.lines ?? []) {
      const ball = bySeq.get(seq);
      const line = text.trim();
      // A line that claims something the data does not say is thrown away.
      const problem = ball ? problemWithLine(line, ball) : 'ball';
      if (!problem) good.set(seq, line);
      else {
        this.ai.count('commentary', `line thrown away, wrong ${problem}`);
        this.log.info({ problem, line, what: ball && describeBall(ball) }, 'AI line thrown away');
      }
    }
    return good;
  }

  private async save(ball: BallEvent, text: string, source: 'ai' | 'auto'): Promise<void> {
    await this.db.query(
      `INSERT INTO commentary (match_id, seq, text, source) VALUES ($1, $2, $3, $4)
       ON CONFLICT (match_id, seq) DO UPDATE SET text = excluded.text, source = excluded.source
       WHERE commentary.source = 'auto'`, [ball.matchId, ball.seq, text, source]);
    const event: CommentaryEvent = { type: 'commentary', matchId: ball.matchId, seq: ball.seq, text, source };
    this.bus.publish({ kind: 'event', event });
  }
}
