import type { FastifyBaseLogger } from 'fastify';
import type { Db } from '../db/pool.js';

const EVERY_MS = 60 * 60_000;
const GAMES_AT_ONCE = 20;
const KEEP_CHAT_DAYS = 7;

/**
 * Deletes the balls and commentary of games older than the last `keepGames`, and old chat.
 * Results, summaries, predictions and points are kept for good.
 */
export async function cleanUp(db: Db, keepGames: number): Promise<{ balls: number; messages: number }> {
  let balls = 0;
  // A few games at a time, so no single delete holds up the match.
  for (;;) {
    const { rows } = await db.query<{ id: number }>(
      `SELECT g.id FROM games g
       WHERE g.ended_at IS NOT NULL
         AND g.number <= (SELECT max(number) FROM games WHERE match_id = g.match_id) - $1
         AND EXISTS (SELECT 1 FROM balls b WHERE b.game_id = g.id)
       ORDER BY g.id LIMIT $2`, [keepGames, GAMES_AT_ONCE]);
    if (rows.length === 0) break;
    // Commentary goes with its ball (ON DELETE CASCADE).
    const gone = await db.query('DELETE FROM balls WHERE game_id = ANY($1::bigint[])', [rows.map((g) => g.id)]);
    balls += gone.rowCount ?? 0;
  }
  const chat = await db.query(
    'DELETE FROM chat_messages WHERE created_at < now() - make_interval(days => $1)', [KEEP_CHAT_DAYS]);
  return { balls, messages: chat.rowCount ?? 0 };
}

/** Cleans up every hour. Two servers doing it at once is harmless: the second finds nothing left. */
export function startCleanUp(db: Db, keepGames: number, log: FastifyBaseLogger): NodeJS.Timeout {
  return setInterval(() => {
    cleanUp(db, keepGames)
      .then((gone) => log.info(gone, 'cleaned up old games'))
      .catch((err: unknown) => log.warn({ err }, 'could not clean up old games'));
  }, EVERY_MS);
}
