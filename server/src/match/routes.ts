import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Auth } from '../auth/auth.js';
import { BALLS_PER_OVER, formatOvers, requiredRate, runRate } from '../../../shared/cricket/engine.js';
import { currentInnings } from '../../../shared/cricket/game.js';
import { overAfter } from '../../../shared/cricket/overs.js';
import { inningsView } from '../../../shared/cricket/scorecard.js';
import type { Db } from '../db/pool.js';
import { ApiError, parse } from '../errors.js';
import type { Bus } from '../realtime/bus.js';
import type { Hub } from '../realtime/hub.js';
import type { ReadCache } from './cache.js';
import { ballsOfFinished, latestResults } from './results.js';
import {
  ballsOfGame, ballsSince, getMatch, listMatches, rebuildGame, recentGames, teamByShort,
} from './repo.js';

const matchParams = z.object({ id: z.string().min(1).max(64) });
const gameParams = matchParams.extend({
  game: z.string().regex(/^\d{1,9}$/, 'must be a whole number').transform(Number),
});
const sinceQuery = z.object({
  since: z.string().regex(/^\d{1,15}$/, 'must be a whole number, 0 or more').default('0').transform(Number),
});
const simulateBody = z.object({ balls: z.number().int().min(1).max(BALLS_PER_OVER).default(1) });

async function snapshot(db: Db, id: string) {
  const match = await getMatch(db, id);
  if (!match) throw new ApiError(404, 'MATCH_NOT_FOUND', 'There is no such match.');
  const base = { id: match.id, title: match.title, status: 'live' as const, lastSeq: match.last_seq };
  const [game, previous] = await recentGames(db, id, 2);
  if (!game) return { ...base, game: null };

  const balls = await ballsOfGame(db, game.id);
  const state = rebuildGame(game, balls);
  const now = currentInnings(state);
  return {
    ...base,
    lastSeq: balls.at(-1)?.seq ?? game.first_seq - 1,
    firstSeq: game.first_seq,
    game: game.number,
    teams: [teamByShort(game.first_batting), teamByShort(game.second_batting)]
      .map(({ name, short }) => ({ name, short })),
    score: {
      innings: now.number, battingTeam: now.batting.name, bowlingTeam: now.bowling.name,
      runs: now.runs, wickets: now.wickets, overs: formatOvers(now.legalBalls), legalBalls: now.legalBalls,
      runRate: runRate(now.runs, now.legalBalls), target: now.target, requiredRate: requiredRate(now),
    },
    // The over fans can predict now: the first one that has not started.
    nextOver: game.locked_over === 0
      ? { innings: 1, over: 1 }
      : overAfter({ innings: game.locked_innings as 1 | 2, over: game.locked_over }),
    innings: [state.first, state.second].filter((s) => s !== null).map(inningsView),
    previousResult: previous?.result ?? null,
  };
}

export function matchRoutes(app: FastifyInstance, deps: { db: Db; auth: Auth; bus: Bus; hub: Hub; cache: ReadCache }): void {
  const { db, auth, bus, hub, cache } = deps;
  const current = (id: string) => cache.read(id, 'match', () => snapshot(db, id));

  app.get('/api/matches', async () => {
    const matches = await Promise.all((await listMatches(db)).map(async ({ id }) => {
      const { innings: _tooLong, ...summary } = { innings: null, ...(await current(id)) };
      return { ...summary, online: hub.online(id) };
    }));
    return { matches };
  });

  app.get('/api/matches/:id', async (request) => {
    const { id } = parse(matchParams, request.params);
    return { match: { ...(await current(id)), online: hub.online(id) } };
  });

  app.get('/api/matches/:id/balls', async (request, reply) => {
    const { id } = parse(matchParams, request.params);
    const { since } = parse(sinceQuery, request.query);
    return cache.send(reply, id, `balls ${since}`, async () => {
      if (!(await getMatch(db, id))) throw new ApiError(404, 'MATCH_NOT_FOUND', 'There is no such match.');
      return ballsSince(db, id, since);
    });
  });

  /** The last few finished matches. */
  app.get('/api/matches/:id/results', async (request, reply) => {
    const { id } = parse(matchParams, request.params);
    return cache.send(reply, id, 'results', async () => {
      if (!(await getMatch(db, id))) throw new ApiError(404, 'MATCH_NOT_FOUND', 'There is no such match.');
      return { results: await latestResults(db, id) };
    });
  });

  /** One of them, ball by ball. */
  app.get('/api/matches/:id/results/:game', async (request, reply) => {
    const { id, game } = parse(gameParams, request.params);
    return cache.send(reply, id, `result ${game}`, async () => {
      const balls = await ballsOfFinished(db, id, game);
      if (!balls?.length) throw new ApiError(404, 'RESULT_NOT_FOUND', 'The details of that match are no longer kept.');
      return { balls };
    });
  });

  app.get('/api/matches/:id/summaries', async (request, reply) => {
    const { id } = parse(matchParams, request.params);
    return cache.send(reply, id, 'summaries', async () => {
      const { rows } = await db.query(
        `SELECT g.number AS game, s.innings, s.summary, s.highlights, s.source
         FROM innings_summaries s JOIN games g ON g.id = s.game_id
         WHERE g.match_id = $1 ORDER BY g.number DESC, s.innings DESC LIMIT 3`, [id]);
      return { summaries: rows };
    });
  });

  app.post('/api/matches/:id/simulate',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      await auth.requireAdmin(request);
      const { id } = parse(matchParams, request.params);
      const { balls } = parse(simulateBody, request.body ?? {});
      if (!(await getMatch(db, id))) throw new ApiError(404, 'MATCH_NOT_FOUND', 'There is no such match.');
      bus.publish({ kind: 'bowl-now', matchId: id, balls });
      return reply.code(202).send({ accepted: true, balls });
    });
}
