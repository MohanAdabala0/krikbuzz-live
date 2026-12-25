import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ChatMessage } from '../../../shared/events.js';
import type { Ai } from '../ai/client.js';
import type { Auth, User } from '../auth/auth.js';
import { type Db, inTransaction } from '../db/pool.js';
import type { ReadCache } from '../match/cache.js';
import { ApiError, parse } from '../errors.js';
import type { Bus } from '../realtime/bus.js';
import { moderate } from './moderation.js';

const RATE_MESSAGES = 5;
const RATE_SECONDS = 10;
const HISTORY = 50;

const params = z.object({ id: z.string().min(1).max(64) });
const body = z.object({
  // Zero-width characters are removed first: they are used to hide words from filters.
  text: z.string().max(1_000)
    .transform((t) => t.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '').replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(1, 'cannot be empty').max(300)),
});

/**
 * Saves the message as pending, unless the fan already sent 5 in the last 10
 * seconds. Blocked messages count too, so abuse cannot be retried quickly.
 */
async function reserve(db: Db, user: User, matchId: string, text: string) {
  return inTransaction(db, async (tx) => {
    // One fan's messages are counted one at a time, so ten sent together cannot all slip in.
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`chat:${user.id}`]);
    const { rows } = await tx.query<{ sent: number; wait: number }>(
      `SELECT count(*)::int AS sent,
              ceil(extract(epoch FROM min(created_at) + make_interval(secs => $2) - clock_timestamp()))::int AS wait
       FROM (SELECT created_at FROM chat_messages
             WHERE user_id = $1 AND created_at > clock_timestamp() - make_interval(secs => $2)
             ORDER BY created_at DESC LIMIT $3) recent`, [user.id, RATE_SECONDS, RATE_MESSAGES]);
    if (rows[0]!.sent >= RATE_MESSAGES) return { limited: Math.max(1, rows[0]!.wait) } as const;
    const saved = await tx.query<{ id: number; created_at: Date }>(
      'INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3) RETURNING id, created_at',
      [matchId, user.id, text]);
    return saved.rows[0]!;
  });
}

export function chatRoutes(app: FastifyInstance, deps: { db: Db; auth: Auth; bus: Bus; ai: Ai; cache: ReadCache }): void {
  const { db, auth, bus, ai, cache } = deps;
  const requireMatch = async (id: string) => {
    const { rowCount } = await db.query('SELECT 1 FROM matches WHERE id = $1', [id]);
    if (!rowCount) throw new ApiError(404, 'MATCH_NOT_FOUND', 'There is no such match.');
  };

  app.post('/api/matches/:id/chat', async (request, reply) => {
    const user = await auth.requireUser(request);
    const { id } = parse(params, request.params);
    const { text } = parse(body, request.body);
    await requireMatch(id);

    const saved = await reserve(db, user, id, text);
    if ('limited' in saved) {
      reply.header('retry-after', saved.limited);
      throw new ApiError(429, 'SLOW_DOWN', `You can send ${RATE_MESSAGES} messages every ${RATE_SECONDS} seconds. Try again in ${saved.limited}s.`);
    }
    const { allowed, by } = await moderate(ai, text);
    await db.query('UPDATE chat_messages SET status = $2, moderated_by = $3 WHERE id = $1',
      [saved.id, allowed ? 'allowed' : 'blocked', by]);
    if (!allowed) {
      throw new ApiError(422, 'MESSAGE_BLOCKED', 'That message was not sent because it may hurt someone. Please reword it.');
    }
    const message: ChatMessage = { id: saved.id, userId: user.id, name: user.name, text, at: saved.created_at.toISOString() };
    bus.publish({ kind: 'event', event: { type: 'chat', matchId: id, message } });
    return reply.code(201).send({ message });
  });

  app.get('/api/matches/:id/chat', async (request, reply) => {
    const { id } = parse(params, request.params);
    return cache.send(reply, id, 'chat', async () => {
      await requireMatch(id);
      const { rows } = await db.query<Omit<ChatMessage, 'at'> & { at: Date }>(
        `SELECT c.id, c.user_id AS "userId", u.name, c.text, c.created_at AS at
         FROM chat_messages c JOIN users u ON u.id = c.user_id
         WHERE c.match_id = $1 AND c.status = 'allowed'
           -- Older talk was about a different game.
           AND c.created_at > now() - interval '3 hours'
         ORDER BY c.id DESC LIMIT $2`, [id, HISTORY]);
      return { messages: rows.reverse() };
    });
  });
}
