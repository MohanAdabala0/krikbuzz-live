import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import { describeResult, formatOvers, runRate } from '../../../shared/cricket/engine.js';
import type { InningsState } from '../../../shared/cricket/types.js';
import type { Db } from '../db/pool.js';
import { ballsOfGame, type GameRow, rebuildGame } from '../match/repo.js';
import type { Bus } from '../realtime/bus.js';
import type { Ai } from './client.js';
import { numbersAreGrounded, playersAreGrounded } from './grounding.js';

const SYSTEM = `You summarise one cricket innings for fans, from the JSON scorecard you are given.
Return a summary of one or two sentences and exactly three highlights of at most 15 words each.
Copy numbers exactly as they appear. Never calculate, estimate or invent a number or a name.
Each highlight must be about a different thing, such as the best batter, the best bowler or a turning point.`;

const schema = z.object({ summary: z.string(), highlights: z.array(z.string()) });

const best = <T>(items: readonly T[], score: (item: T) => number): T =>
  items.reduce((a, b) => (score(b) > score(a) ? b : a));

function factsFor(s: InningsState, first: InningsState) {
  const topBatter = best(s.batters, (b) => b.runs * 1000 - b.balls);
  const topBowler = best(s.bowlers, (b) => b.wickets * 1000 - b.runs);
  return {
    battingTeam: s.batting.name, bowlingTeam: s.bowling.name,
    score: `${s.runs}/${s.wickets}`, overs: formatOvers(s.legalBalls), runRate: runRate(s.runs, s.legalBalls),
    target: s.target, result: s.number === 2 ? describeResult(first, s) : null,
    topBatter: { name: topBatter.name, runs: topBatter.runs, balls: topBatter.balls, fours: topBatter.fours, sixes: topBatter.sixes },
    topBowler: { name: topBowler.name, wickets: topBowler.wickets, runs: topBowler.runs, overs: formatOvers(topBowler.legalBalls) },
    boundaries: {
      fours: s.batters.reduce((n, b) => n + b.fours, 0), sixes: s.batters.reduce((n, b) => n + b.sixes, 0),
    },
    extras: Object.values(s.extras).reduce((a, b) => a + b, 0),
  };
}
type Facts = ReturnType<typeof factsFor>;

const autoSummary = (f: Facts) => ({
  summary: `${f.battingTeam} finished on ${f.score} in ${f.overs} overs.${f.result ? ` ${f.result}.` : ''}`,
  highlights: [
    `${f.topBatter.name} top-scored with ${f.topBatter.runs} off ${f.topBatter.balls} balls.`,
    `${f.topBowler.name} took ${f.topBowler.wickets} for ${f.topBowler.runs} in ${f.topBowler.overs} overs.`,
    `${f.battingTeam} hit ${f.boundaries.fours} fours and ${f.boundaries.sixes} sixes.`,
  ],
});

interface Deps { db: Db; bus: Bus; ai: Ai; log: FastifyBaseLogger }

/** Asks AI for a summary. Every number must come from the scorecard, or the answer is null. */
async function aiSummary(ai: Ai, facts: Facts) {
  const written = await ai.json({
    purpose: 'summary', system: SYSTEM, data: facts, schema, timeoutMs: 12_000, maxTokens: 1_500, tries: 2,
  });
  if (!written) return null;
  const text = [written.summary, ...written.highlights].join('\n');
  const ok = written.highlights.length === 3
    && [written.summary, ...written.highlights].every((t) => t.trim().length > 0 && t.length <= 300)
    && numbersAreGrounded(text, facts)
    && playersAreGrounded(text, [facts.topBatter.name, facts.topBowler.name]);
  return ok ? written : null;
}

/** Saves a summary and sends it to fans. An AI summary may replace a template, but never the other way round. */
async function publish(
  { db, bus }: Deps, matchId: string, game: { id: number; number: number }, innings: 1 | 2,
  { summary, highlights }: { summary: string; highlights: string[] }, source: 'ai' | 'auto',
): Promise<void> {
  await db.query(
    `INSERT INTO innings_summaries AS old (game_id, innings, summary, highlights, source) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (game_id, innings) DO UPDATE
       SET summary = excluded.summary, highlights = excluded.highlights, source = excluded.source
       WHERE old.source = 'auto' AND excluded.source = 'ai'`, [game.id, innings, summary, highlights, source]);
  bus.publish({
    kind: 'event',
    event: { type: 'innings_summary', matchId, game: game.number, innings, summary, highlights, source },
  });
}

/** Writes the end-of-innings summary, with AI if someone is watching. */
export async function summariseInnings(
  deps: Deps & { useAi: boolean }, matchId: string, gameId: number, gameNumber: number,
  innings: InningsState, first: InningsState,
): Promise<void> {
  const facts = factsFor(innings, first);
  const written = deps.useAi ? await aiSummary(deps.ai, facts) : null;
  await publish(deps, matchId, { id: gameId, number: gameNumber }, innings.number, written ?? autoSummary(facts), written ? 'ai' : 'auto');
}

/** Nobody was watching when the latest summary was written, so it is a template. Now someone is here to read it. */
export async function rewriteLatestSummary(deps: Deps, matchId: string): Promise<void> {
  const { rows } = await deps.db.query<GameRow & { innings: 1 | 2; source: string }>(
    `SELECT g.*, s.innings, s.source FROM innings_summaries s JOIN games g ON g.id = s.game_id
     WHERE g.match_id = $1 ORDER BY g.number DESC, s.innings DESC LIMIT 1`, [matchId]);
  const latest = rows[0];
  if (!latest || latest.source === 'ai') return;
  const { first, second } = rebuildGame(latest, await ballsOfGame(deps.db, latest.id));
  const written = await aiSummary(deps.ai, factsFor(latest.innings === 1 ? first : second!, first));
  if (written) await publish(deps, matchId, latest, latest.innings, written, 'ai');
}
