import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { BUCKETS, type Bucket, type LeaderboardRow } from '../../../shared/events.js';
import type { Auth, User } from '../auth/auth.js';
import { OVERS_PER_INNINGS } from '../../../shared/cricket/engine.js';
import { type Db, inTransaction, type Tx } from '../db/pool.js';
import type { ReadCache } from '../match/cache.js';
import { ApiError, parse } from '../errors.js';
import type { GameRow } from '../match/repo.js';

const body = z.object({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1).max(OVERS_PER_INNINGS),
  bucket: z.enum(BUCKETS),
});
const params = z.object({ id: z.string().min(1).max(64) });

export const bucketFor = (runs: number): Bucket => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');

/** 10 for the right bucket, 3 for the one next to it, 0 for two away. */
export function pointsFor(guess: Bucket, runs: number): 0 | 3 | 10 {
  const distance = Math.abs(BUCKETS.indexOf(guess) - BUCKETS.indexOf(bucketFor(runs)));
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}

/** Scores one finished over. Runs inside the same transaction that saves its last ball. */
export async function scoreOver(tx: Tx, gameId: number, innings: number, over: number, runs: number): Promise<number> {
  const { rowCount } = await tx.query(
    `UPDATE predictions SET over_runs = $4,
       points = CASE bucket WHEN '0-5' THEN $5::int WHEN '6-10' THEN $6::int ELSE $7::int END
     WHERE game_id = $1 AND innings = $2 AND over_no = $3 AND points IS NULL AND NOT void`,
    [gameId, innings, over, runs, ...BUCKETS.map((b) => pointsFor(b, runs))]);
  return rowCount ?? 0;
}

/** Cancels guesses for overs an innings never reached. They score nothing and cost nothing. */
export async function voidUnplayed(tx: Tx, gameId: number, innings: number): Promise<void> {
  await tx.query(
    'UPDATE predictions SET void = true WHERE game_id = $1 AND innings = $2 AND points IS NULL', [gameId, innings]);
}

async function predict(db: Db, user: User, matchId: string, input: z.infer<typeof body>) {
  return inTransaction(db, async (tx) => {
    // FOR SHARE makes this wait if the server is locking an over at this very
    // moment, so a guess lands clearly before the lock or is clearly refused.
    const { rows } = await tx.query<GameRow>(
      'SELECT * FROM games WHERE match_id = $1 AND ended_at IS NULL FOR SHARE', [matchId]);
    const game = rows[0];
    if (!game) throw new ApiError(404, 'MATCH_NOT_FOUND', 'There is no such live match.');
    const started = input.innings < game.locked_innings
      || (input.innings === game.locked_innings && input.over <= game.locked_over);
    if (started) {
      throw new ApiError(409, 'OVER_LOCKED', 'That over has already started, so predictions for it are closed.');
    }
    const saved = await tx.query<{ id: number; created_at: Date }>(
      `INSERT INTO predictions (match_id, game_id, user_id, innings, over_no, bucket)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING RETURNING id, created_at`,
      [matchId, game.id, user.id, input.innings, input.over, input.bucket]);
    if (!saved.rows[0]) {
      throw new ApiError(409, 'ALREADY_PREDICTED', 'You have already predicted this over.');
    }
    return { id: saved.rows[0].id, game: game.number, ...input };
  });
}

/** Everyone's points across every game of the match. Fans level on points share a rank. */
const RANKED = `
  SELECT rank() OVER (ORDER BY sum(p.points) DESC)::int AS rank, u.id AS "userId", u.name,
         sum(p.points)::int AS points, count(*)::int AS predictions,
         count(*) FILTER (WHERE p.points = 10)::int AS exact
  FROM predictions p JOIN users u ON u.id = p.user_id
  WHERE p.match_id = $1 AND p.points IS NOT NULL
  GROUP BY u.id`;

export async function leaderboard(db: Db, matchId: string, limit = 20): Promise<LeaderboardRow[]> {
  const { rows } = await db.query<LeaderboardRow>(
    `${RANKED} ORDER BY points DESC, exact DESC, u.name LIMIT $2`, [matchId, limit]);
  return rows;
}

/** One fan's place, even far below the part of the table that everyone sees. */
async function standing(db: Db, matchId: string, userId: string): Promise<LeaderboardRow | null> {
  const { rows } = await db.query<LeaderboardRow>(
    `SELECT * FROM (${RANKED}) AS ranked WHERE "userId" = $2`, [matchId, userId]);
  return rows[0] ?? null;
}

export function predictionRoutes(app: FastifyInstance, { db, auth, cache }: { db: Db; auth: Auth; cache: ReadCache }): void {
  app.post('/api/matches/:id/predictions', async (request, reply) => {
    const user = await auth.requireUser(request);
    const { id } = parse(params, request.params);
    return reply.code(201).send({ prediction: await predict(db, user, id, parse(body, request.body)) });
  });

  /** This fan's latest guesses, and their place, so the app can show how it is going. */
  app.get('/api/matches/:id/predictions', async (request) => {
    const user = await auth.requireUser(request);
    const { id } = parse(params, request.params);
    const { rows } = await db.query(
      `SELECT g.number AS game, p.innings, p.over_no AS over, p.bucket, p.over_runs AS "overRuns", p.points, p.void
       FROM predictions p JOIN games g ON g.id = p.game_id
       WHERE p.user_id = $1 AND p.match_id = $2 ORDER BY p.id DESC LIMIT 20`, [user.id, id]);
    return { predictions: rows, standing: await standing(db, id, user.id) };
  });

  app.get('/api/matches/:id/leaderboard', async (request, reply) => {
    const { id } = parse(params, request.params);
    return cache.send(reply, id, 'leaderboard', async () => {
      const found = await db.query('SELECT 1 FROM matches WHERE id = $1', [id]);
      if (!found.rowCount) throw new ApiError(404, 'MATCH_NOT_FOUND', 'There is no such match.');
      return { leaderboard: await leaderboard(db, id) };
    });
  });
}
