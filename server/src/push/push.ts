import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import * as webpush from 'web-push';
import { z } from 'zod';
import type { BallEvent } from '../../../shared/events.js';
import { describeBall } from '../ai/commentary.js';
import type { Db } from '../db/pool.js';
import { ApiError, parse } from '../errors.js';

const ALERT_HOURS = 1;
const MAX_SUBSCRIPTIONS = 20_000;
const AT_ONCE = 50;

/**
 * The push services of Chrome, Firefox, Safari and Edge. We send a request to
 * whatever address a visitor registers, so without this list anyone could make
 * our server call any address they like, including private ones.
 */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];

export function isPushService(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const { protocol, hostname, port, username, password } = new URL(address);
  return protocol === 'https:' && !port && !username && !password && PUSH_HOSTS.some((h) => h.test(hostname));
}

const params = z.object({ id: z.string().min(1).max(64) });
const base64url = (bytes: number) => z.string().regex(/^[\w-]+={0,2}$/)
  .refine((s) => Buffer.from(s, 'base64url').length === bytes, 'has the wrong length');
const subscriptionBody = z.object({
  endpoint: z.string().max(1_000).refine(isPushService, 'is not a known push service'),
  keys: z.object({ p256dh: base64url(65), auth: base64url(16) }),
});
const endpointBody = z.object({ endpoint: z.string().max(1_000) });

type Subscription = z.infer<typeof subscriptionBody>;
export interface VapidKeys { publicKey: string; privateKey: string }
/** Sends one alert and returns the push service's status code. Tests replace it. */
export type Sender = (to: Subscription, payload: string, keys: VapidKeys) => Promise<number>;

const sendForReal: Sender = async (to, payload, keys) => {
  try {
    const { statusCode } = await webpush.sendNotification(to, payload, {
      vapidDetails: { subject: 'https://github.com/MohanAdabala0/krikbuzz-live', ...keys },
      // A wicket is old news after a minute, so a phone that is off should not get it later.
      TTL: 60, urgency: 'high', timeout: 5_000,
    });
    return statusCode;
  } catch (error) {
    const { statusCode } = error as { statusCode?: number };
    if (statusCode) return statusCode;
    throw error;
  }
};

export class WicketAlerts {
  constructor(
    private readonly db: Db,
    private readonly log: FastifyBaseLogger,
    private readonly send: Sender = sendForReal,
  ) {}

  /** The first server to start makes the keys. Everyone, including that server, then reads the saved ones. */
  async keys(): Promise<VapidKeys> {
    const read = async () => (await this.db.query<VapidKeys>(
      'SELECT public_key AS "publicKey", private_key AS "privateKey" FROM push_keys')).rows[0];
    const saved = await read();
    if (saved) return saved;
    const made = webpush.generateVAPIDKeys();
    await this.db.query('INSERT INTO push_keys (public_key, private_key) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [made.publicKey, made.privateKey]);
    return (await read())!;
  }

  /** Only the server that bowls calls this, so each phone hears about a wicket once. */
  async ballBowled(ball: BallEvent): Promise<void> {
    if (!ball.wicket) return;
    await this.db.query('DELETE FROM push_subscriptions WHERE expires_at <= now()');
    const { rows } = await this.db.query<{ endpoint: string; p256dh: string; auth: string }>(
      'SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE match_id = $1', [ball.matchId]);
    if (rows.length === 0) return;
    const keys = await this.keys();
    const payload = JSON.stringify({
      title: `Wicket! ${ball.wicket.player}`,
      body: `${describeBall(ball).replace(/^.*OUT! /, '')}. ${ball.battingTeam} ${ball.score.runs}/${ball.score.wickets} after ${ball.score.overs} overs.`,
    });
    const gone: string[] = [];
    for (let i = 0; i < rows.length; i += AT_ONCE) {
      await Promise.all(rows.slice(i, i + AT_ONCE).map(async ({ endpoint, p256dh, auth }) => {
        try {
          const status = await this.send({ endpoint, keys: { p256dh, auth } }, payload, keys);
          // The phone unsubscribed or the app was removed.
          if (status === 404 || status === 410) gone.push(endpoint);
          else if (status >= 400) this.log.warn({ status }, 'wicket alert refused');
        } catch (error) {
          this.log.warn({ reason: (error as Error).name }, 'wicket alert failed');
        }
      }));
    }
    if (gone.length > 0) await this.db.query('DELETE FROM push_subscriptions WHERE endpoint = ANY($1)', [gone]);
  }
}

export function pushRoutes(app: FastifyInstance, { db, alerts }: { db: Db; alerts: WicketAlerts }): void {
  const limit = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

  app.get('/api/push/key', async () => ({ publicKey: (await alerts.keys()).publicKey }));

  /** Alerts stop by themselves after an hour. The demo match never ends, and a phone should not buzz all night. */
  app.post('/api/matches/:id/alerts', limit, async (request, reply) => {
    const { id } = parse(params, request.params);
    const { endpoint, keys } = parse(subscriptionBody, request.body);
    const { rows } = await db.query<{ expires_at: Date }>(
      `INSERT INTO push_subscriptions (endpoint, match_id, p256dh, auth, expires_at)
       SELECT $1, m.id, $3, $4, now() + make_interval(hours => $5) FROM matches m
       WHERE m.id = $2 AND (SELECT count(*) FROM push_subscriptions) < $6
       ON CONFLICT (endpoint) DO UPDATE SET match_id = excluded.match_id, p256dh = excluded.p256dh,
         auth = excluded.auth, expires_at = excluded.expires_at
       RETURNING expires_at`, [endpoint, id, keys.p256dh, keys.auth, ALERT_HOURS, MAX_SUBSCRIPTIONS]);
    if (!rows[0]) throw new ApiError(404, 'ALERTS_UNAVAILABLE', 'Alerts cannot be turned on for this match right now.');
    return reply.code(201).send({ until: rows[0].expires_at.toISOString() });
  });

  /** Knowing the long random address is the proof that it is your phone. */
  app.post('/api/matches/:id/alerts/off', limit, async (request) => {
    const { endpoint } = parse(endpointBody, request.body);
    await db.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
    return { until: null };
  });
}
