import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import type { BallEvent, CommentaryEvent } from '../../../shared/events.js';
import { matchNotes, situation } from '../../../shared/cricket/context.js';
import type { Db } from '../db/pool.js';
import { ballsOfGame, recentGames, REPLAY_GAMES, rowToEvent } from '../match/repo.js';
import type { Bus } from '../realtime/bus.js';
import type { Ai } from './client.js';
import { problemWithNotes } from './grounding.js';

/** How long a bowled ball waits for its AI line before the template line is used. */
const LINE_WAIT_MS = 4_000;
const REWRITE_BALLS = 12;

const SYSTEM = `You write live cricket commentary for Indian fans reading on their phones.
You get a JSON list of balls. Write exactly one line for each, copying its seq.
Each ball has "what" (exactly what happened), "situation" (how the match stands) and "notes" (true facts about the match after that ball, the most important first).
Rules:
- 10 to 20 words for a quiet ball, up to 35 for a wicket, a boundary or a milestone. Plain English.
- Vivid, warm and varied, like an expert on the radio. Do not start two lines the same way, and do not repeat a phrase such as "disaster" or "keeps the scoreboard ticking".
- Mention "situation" in at most two lines.
- Say what happened on the ball, then what it means for the match. For that, reword one note, or two in separate sentences. A quiet ball can do without.
- Always use a note on a wicket, a four or a six if there is one. Never use the same kind of note on two balls running.
- Use only facts in that ball's own data. Never add up or work out a number yourself. Never invent a name, a shot direction, a record, a time of day, a home side or crowd detail.
- Write every number in digits, and only numbers from "what", "scoreAfter" or a note you used.
- Never mention or hint at any other ball in the list. Never contradict "what" or "situation".`;

const linesSchema = z.object({ lines: z.array(z.object({ seq: z.number(), text: z.string() })) });

/** What code worked out about the match after each ball, by seq. */
type Notes = Map<number, string[]>;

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

export const autoLine = (b: BallEvent, notes: readonly string[] = []): string =>
  [`${b.bowler} to ${b.batter}: ${describeBall(b)}.`, ...notes.slice(0, 1)].join(' ');

const factsFor = (b: BallEvent, notes: readonly string[]) => ({
  seq: b.seq, bowler: b.bowler, batter: b.batter,
  what: describeBall(b), batting: b.battingTeam, bowling: b.bowlingTeam, scoreAfter: `${b.score.runs}/${b.score.wickets}`,
  // An even match is not news, and saying so on every ball is dull.
  ...(situation(b) === 'evenly balanced' ? {} : { situation: situation(b) }), notes,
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
  /** Lines that failed the check, held back until their ball is bowled so they give nothing away. */
  private readonly failed = new Map<number, { line: string; what: string; wrong: string }>();
  private notes: Promise<Notes> = Promise.resolve(new Map());

  constructor(
    private readonly db: Db,
    private readonly bus: Bus,
    private readonly ai: Ai,
    private readonly log: FastifyBaseLogger,
    /** AI writes only while someone is watching, unless the settings say always. */
    private readonly shouldUseAi: () => boolean,
  ) {}

  overPlanned(balls: readonly BallEvent[]): void {
    this.notes = this.notesFor(balls);
    this.lines = this.ai.enabled && this.shouldUseAi() ? this.write(balls, this.notes) : null;
  }

  ballBowled(ball: BallEvent): void {
    const { lines, notes } = this;
    void (async () => {
      const timeout = new Promise<null>((resolve) => { setTimeout(resolve, LINE_WAIT_MS, null).unref(); });
      const inTime = lines && await Promise.race([lines, timeout]);
      const line = inTime?.get(ball.seq);
      await this.save(ball, line ?? autoLine(ball, (await notes).get(ball.seq)), line ? 'ai' : 'auto');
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
    const lines = await this.write(plain, this.notesFor(plain));
    for (const ball of plain) {
      const line = lines.get(ball.seq);
      if (line) await this.save(ball, line, 'ai');
    }
  }

  /** Reads the match so far from the database, so any server can do this at any moment. */
  private async notesFor(balls: readonly BallEvent[]): Promise<Notes> {
    try {
      const games = (await recentGames(this.db, balls[0]!.matchId, REPLAY_GAMES))
        .filter((g) => balls.some((b) => b.game === g.number));
      const saved = await Promise.all(games.map(async (g) =>
        (await ballsOfGame(this.db, g.id)).map((row) => rowToEvent(row, g))));
      const all = [...new Map([...saved.flat(), ...balls].map((b) => [b.seq, b])).values()].sort((a, b) => a.seq - b.seq);
      return new Map(balls.map((b) => [b.seq, matchNotes(
        all.filter((x) => x.game === b.game && x.innings === b.innings && x.seq <= b.seq))]));
    } catch (err) {
      this.log.warn({ err }, 'commentary has no match notes');
      return new Map();
    }
  }

  private async write(balls: readonly BallEvent[], working: Promise<Notes>): Promise<Map<number, string>> {
    const notes = await working;
    const result = await this.ai.json({
      purpose: 'commentary', system: SYSTEM, data: balls.map((b) => factsFor(b, notes.get(b.seq) ?? [])),
      schema: linesSchema, timeoutMs: 12_000, maxTokens: 3_000, tries: 2,
    });
    const bySeq = new Map(balls.map((b) => [b.seq, b]));
    const good = new Map<number, string>();
    for (const { seq, text } of result?.lines ?? []) {
      const ball = bySeq.get(seq);
      // AI sometimes copies the ball's number into the words.
      const line = text.replace(/^\s*\d+\s*[:.-]\s+/, '').trim();
      // A line that claims something the data does not say is thrown away.
      const problem = ball ? problemWithNotes(line, ball, notes.get(seq) ?? []) : 'ball';
      if (!problem) good.set(seq, line);
      else {
        this.ai.count('commentary', `line thrown away, wrong ${problem}`);
        if (ball) this.failed.set(seq, { line, what: describeBall(ball), wrong: problem });
      }
    }
    return good;
  }

  private async save(ball: BallEvent, text: string, source: 'ai' | 'auto'): Promise<void> {
    await this.db.query(
      `INSERT INTO commentary (match_id, seq, text, source) VALUES ($1, $2, $3, $4)
       ON CONFLICT (match_id, seq) DO UPDATE SET text = excluded.text, source = excluded.source
       WHERE commentary.source = 'auto'`, [ball.matchId, ball.seq, text, source]);
    const failed = this.failed.get(ball.seq);
    if (failed) this.ai.showThrownAway(failed);
    this.failed.delete(ball.seq);
    const event: CommentaryEvent = { type: 'commentary', matchId: ball.matchId, seq: ball.seq, text, source };
    this.bus.publish({ kind: 'event', event });
  }
}
