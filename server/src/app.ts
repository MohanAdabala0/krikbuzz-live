import { existsSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';
import path from 'node:path';
import compress from '@fastify/compress';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { Auth, authRoutes } from './auth/auth.js';
import type { Config } from './config.js';
import { createPool, type Db } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { ReadCache } from './match/cache.js';
import { startCleanUp } from './match/cleanup.js';
import { statusRoutes } from './status.js';
import { ApiError } from './errors.js';
import { askRoutes } from './ai/ask.js';
import { Ai, type Provider } from './ai/client.js';
import { Commentator } from './ai/commentary.js';
import { rewriteLatestSummary, summariseInnings } from './ai/summary.js';
import { chatRoutes } from './chat/chat.js';
import { leagueRoutes } from './leagues/leagues.js';
import { catchUpRoutes } from './match/catchup.js';
import { matchRoutes } from './match/routes.js';
import { MatchRunner } from './match/runner.js';
import { predictionRoutes } from './predictions/predictions.js';
import { type Sender, pushRoutes, WicketAlerts } from './push/push.js';
import { type Bus, LocalBus, quickRedis, RedisBus } from './realtime/bus.js';
import { Hub } from './realtime/hub.js';

export interface RunningApp {
  app: FastifyInstance;
  db: Db;
  bus: Bus;
  auth: Auth;
  close(): Promise<void>;
}

/**
 * The visitor's address, which the limits count against. Without a proxy it is
 * the address of the connection. Behind one, that is only the proxy, and the
 * real address comes in a header. We read just the part the proxy wrote:
 * anything else was typed by the visitor and could be fake.
 */
export function clientIp(request: IncomingMessage, config: Pick<Config, 'CLIENT_IP_HEADER' | 'TRUST_PROXY_HOPS'>): string {
  const direct = request.socket.remoteAddress ?? 'unknown';
  if (config.CLIENT_IP_HEADER) {
    // The host sets this header itself and replaces any value the visitor sent.
    const value = String(request.headers[config.CLIENT_IP_HEADER] ?? '').trim();
    return isIP(value) ? value : direct;
  }
  if (config.TRUST_PROXY_HOPS === 0) return direct;
  // Each proxy adds one entry to the end, so only the last few can be trusted.
  const chain = String(request.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return chain.at(-config.TRUST_PROXY_HOPS) ?? direct;
}

/** Which AI services we have keys for, in the order we try them. */
function aiProviders(config: Config): Provider[] {
  return [
    config.GEMINI_API_KEY && {
      name: 'gemini', key: config.GEMINI_API_KEY, model: config.GEMINI_MODEL,
      url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    },
    config.GROQ_API_KEY && {
      name: 'groq', key: config.GROQ_API_KEY, model: config.GROQ_MODEL,
      url: 'https://api.groq.com/openai/v1/chat/completions',
    },
  ].filter((p) => typeof p === 'object');
}

export interface AppOptions { runDemo?: boolean; providers?: Provider[]; sendAlert?: Sender }

/** Builds and wires every part, in the order they depend on each other. */
export async function createApp(config: Config, options: AppOptions = {}): Promise<RunningApp> {
  const app = Fastify({
    logger: { level: config.LOG_LEVEL, redact: ['req.headers.authorization'] },
    bodyLimit: 10_240,
  });
  const visitorIp = (request: IncomingMessage) => clientIp(request, config);
  const db = createPool(config.DATABASE_URL);
  // An idle connection dropping is normal. Without this line it would crash the server.
  db.on('error', (err) => app.log.warn({ err }, 'idle database connection dropped'));
  await migrate(db);

  const bus: Bus = config.REDIS_URL
    ? new RedisBus(config.REDIS_URL, (err) => app.log.warn({ err }, 'redis problem'))
    : new LocalBus();
  const auth = new Auth(db, config.JWT_SECRET);
  if (config.ADMIN_EMAIL && config.ADMIN_PASSWORD) {
    await auth.ensureAdmin(config.ADMIN_EMAIL, config.ADMIN_PASSWORD);
  }
  const hub = new Hub(db, bus, app.log, visitorIp);

  const ai = new Ai(db, app.log, options.providers ?? aiProviders(config), {
    commentary: config.AI_DAILY_COMMENTARY, summary: 500,
    ask: config.AI_DAILY_ASK, moderation: config.AI_DAILY_MODERATION,
  });
  const useAi = () => config.AI_COMMENTARY === 'always' || hub.online('demo') > 0;
  const commentator = new Commentator(db, bus, ai, app.log, useAi);
  hub.onFirstFan = (matchId, recent) => {
    rewriteLatestSummary({ db, bus, ai, log: app.log }, matchId)
      .catch((err: unknown) => app.log.warn({ err }, 'could not rewrite the summary'));
    commentator.rewrite(recent).catch((err: unknown) => app.log.warn({ err }, 'could not rewrite commentary'));
  };

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"],
        formAction: ["'self'"],
        // The host already redirects to https. Forcing it here would break running on localhost.
        upgradeInsecureRequests: null,
      },
    },
  });
  await app.register(compress);
  // Counted in Redis when there are several servers, so each visitor has one allowance and not one per server.
  const limits = config.REDIS_URL
    ? quickRedis(config.REDIS_URL, (err) => app.log.warn({ err }, 'redis problem')) : null;
  await app.register(rateLimit, {
    // Without Redis for a moment, scores matter more than limits. Login attempts are counted in Postgres.
    ...(limits ? { redis: limits, skipOnError: true, nameSpace: 'krikbuzz:limit:' } : {}),
    max: 600, timeWindow: '1 minute', keyGenerator: (request) => visitorIp(request.raw),
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError) {
      return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message } });
    }
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status < 500) {
      return reply.code(status).send({
        error: { code: status === 429 ? 'RATE_LIMITED' : 'BAD_REQUEST', message: (error as Error).message },
      });
    }
    // Details go to our log. The visitor learns only that something broke.
    request.log.error({ err: error }, 'request failed');
    return reply.code(500).send({ error: { code: 'INTERNAL', message: 'Something went wrong on our side.' } });
  });
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'There is nothing here.' } }));

  app.get('/api/health', async () => {
    await db.query('SELECT 1');
    return { status: 'ok' };
  });
  authRoutes(app, auth, visitorIp);
  const cache = new ReadCache((matchId) => hub.version(matchId));
  matchRoutes(app, { db, auth, bus, hub, cache });
  predictionRoutes(app, { db, auth, cache });
  chatRoutes(app, { db, auth, bus, ai, cache });
  const redis = () => (limits === null ? 'not used' : limits.status === 'ready' ? 'ok' : 'down');
  statusRoutes(app, { db, hub, redis });
  askRoutes(app, { db, ai });
  const alerts = new WicketAlerts(db, app.log, options.sendAlert);
  pushRoutes(app, { db, alerts });
  leagueRoutes(app, { db, auth });
  catchUpRoutes(app, { db });

  // The built web app, served from the same address as the API.
  const webRoot = path.resolve('web/dist');
  if (existsSync(webRoot)) {
    await app.register(fastifyStatic, {
      root: webRoot,
      setHeaders(response, file) {
        // Built files have a new name whenever they change, so browsers may keep them for good.
        const forever = file.includes(`${path.sep}assets${path.sep}`);
        response.header('cache-control', forever ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  }

  await app.ready();
  await hub.start(app.server);
  // The match has its own few connections, so a rush of visitors can never hold up a ball.
  const matchDb = createPool(config.DATABASE_URL, 3);
  matchDb.on('error', (err) => app.log.warn({ err }, 'idle database connection dropped'));
  const runner = new MatchRunner(matchDb, bus, app.log, 'demo', config.BALL_INTERVAL_MS, {
    overPlanned: (balls) => commentator.overPlanned(balls),
    ballBowled: (ball) => {
      commentator.ballBowled(ball);
      alerts.ballBowled(ball).catch((err: unknown) => app.log.warn({ err }, 'could not send wicket alerts'));
    },
    inningsEnded: (game, innings, first) => {
      summariseInnings({ db, bus, ai, log: app.log, useAi: useAi() }, 'demo', game.id, game.number, innings, first)
        .catch((err: unknown) => app.log.warn({ err }, 'could not summarise the innings'));
    },
  });
  if (options.runDemo ?? true) runner.start();
  const cleaning = config.KEEP_GAMES ? startCleanUp(db, config.KEEP_GAMES, app.log) : undefined;

  return {
    app, db, bus, auth,
    async close() {
      clearInterval(cleaning);
      // Stop bowling first, so the last ball reaches everyone before they are disconnected.
      await runner.stop();
      await hub.stop();
      await app.close();
      limits?.disconnect();
      await bus.close();
      await Promise.all([db.end(), matchDb.end()]);
    },
  };
}
