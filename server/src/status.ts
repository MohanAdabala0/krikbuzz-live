import type { FastifyInstance } from 'fastify';
import type { Db } from './db/pool.js';
import type { Hub } from './realtime/hub.js';

/** The match has stopped if this long passes with no ball. */
const STUCK_SECONDS = 30;

/**
 * More than "is the server on": is the match really moving?
 * It answers 503 if not, so a simple check from outside can raise the alarm.
 */
export function statusRoutes(app: FastifyInstance, deps: { db: Db; hub: Hub; redis: () => string }): void {
  app.get('/api/status', async (_request, reply) => {
    const { rows } = await deps.db.query<{ seq: number; age: number; mb: number }>(
      `SELECT seq, extract(epoch FROM now() - bowled_at)::float8 AS age,
              pg_database_size(current_database()) / 1000000 AS mb
       FROM balls WHERE match_id = 'demo' ORDER BY seq DESC LIMIT 1`);
    const last = rows[0];
    const moving = last !== undefined && last.age < STUCK_SECONDS;
    return reply.code(moving ? 200 : 503).send({
      status: moving ? 'ok' : 'stuck',
      lastSeq: last?.seq ?? 0,
      secondsSinceLastBall: last ? Math.max(0, Math.round(last.age * 10) / 10) : null,
      online: deps.hub.online('demo'),
      redis: deps.redis(),
      databaseMb: last?.mb ?? null,
      server: deps.hub.name,
      upSeconds: Math.round(process.uptime()),
    });
  });
}
