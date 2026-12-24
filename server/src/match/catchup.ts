import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { CatchUp } from '../../../shared/events.js';
import { formatOvers } from '../../../shared/cricket/engine.js';
import { type Db, inTransaction, type Tx } from '../db/pool.js';
import { ApiError, parse } from '../errors.js';
import { getMatch, recentGames, teamByShort } from './repo.js';

const params = z.object({ id: z.string().min(1).max(64) });
const query = z.object({ since: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER) });

/**
 * What happened after ball `since`, counted by the database. No AI writes any
 * of it, so it cannot be wrong, and it costs nothing.
 */
export function catchUp(db: Db, matchId: string, since: number): Promise<CatchUp> {
  return inTransaction(db, async (tx) => {
    // Every query below sees the match as it was at one instant, even if a ball is bowled in between.
    await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    return collect(tx, matchId, since);
  });
}

async function collect(db: Tx, matchId: string, since: number): Promise<CatchUp> {
  const match = await getMatch(db, matchId);
  if (!match) throw new ApiError(404, 'MATCH_NOT_FOUND', 'There is no such match.');
  const [game] = await recentGames(db, matchId, 1);
  const { rows: results } = await db.query<{ result: string; total: number }>(
    `SELECT result, count(*) OVER ()::int AS total FROM games
     WHERE match_id = $1 AND result IS NOT NULL AND number >= (
       -- The game that the first missed ball belongs to.
       SELECT coalesce(max(number), 1) FROM games WHERE match_id = $1 AND first_seq <= $2::bigint + 1)
     ORDER BY number DESC LIMIT 3`, [matchId, since]);
  const { rows: innings } = await db.query<{
    innings: 1 | 2; runs: number; wickets: number; fours: number; sixes: number; out: string[];
    runs_now: number; wickets_now: number; legal_now: number;
  }>(
    `SELECT innings, sum(bat + wides + no_balls + byes + leg_byes)::int AS runs,
            count(wicket_kind)::int AS wickets,
            count(*) FILTER (WHERE bat = 4)::int AS fours, count(*) FILTER (WHERE bat = 6)::int AS sixes,
            coalesce(array_agg(CASE wicket_out WHEN 'striker' THEN striker ELSE non_striker END ORDER BY seq)
              FILTER (WHERE wicket_kind IS NOT NULL), '{}') AS out,
            max(runs_after)::int AS runs_now, max(wickets_after)::int AS wickets_now, max(legal_after)::int AS legal_now
     FROM balls WHERE game_id = $1 AND seq > $2 GROUP BY innings ORDER BY innings`, [game?.id ?? 0, since]);
  return {
    since, upTo: match.last_seq, balls: Math.max(0, match.last_seq - since),
    // A fan who left in an earlier game wants its result before anything else.
    results: { latest: results.map((r) => r.result), total: results[0]?.total ?? 0 },
    innings: innings.map((i) => ({
      team: teamByShort(i.innings === 1 ? game!.first_batting : game!.second_batting).name,
      runs: i.runs, wickets: i.wickets, fours: i.fours, sixes: i.sixes, out: i.out,
      score: `${i.runs_now}/${i.wickets_now}`, overs: formatOvers(i.legal_now),
    })),
  };
}

export function catchUpRoutes(app: FastifyInstance, { db }: { db: Db }): void {
  app.get('/api/matches/:id/catch-up', async (request) => {
    const { id } = parse(params, request.params);
    return catchUp(db, id, parse(query, request.query).since);
  });
}
