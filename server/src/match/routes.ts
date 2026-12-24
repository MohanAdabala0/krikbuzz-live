import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Auth } from '../auth/auth.js';
import { BALLS_PER_OVER, formatOvers, OVERS_PER_INNINGS, requiredRate, runRate } from '../cricket/engine.js';
import type { InningsState } from '../cricket/types.js';
import type { Db } from '../db/pool.js';
import { ApiError, parse } from '../errors.js';
import type { Bus } from '../realtime/bus.js';
import type { Hub } from '../realtime/hub.js';
import {
  ballsOfGame, ballsSince, currentInnings, getMatch, listMatches, rebuildGame, recentGames, teamByShort,
} from './repo.js';

const matchParams = z.object({ id: z.string().min(1).max(64) });
const sinceQuery = z.object({
  since: z.string().regex(/^\d{1,15}$/, 'must be a whole number, 0 or more').default('0').transform(Number),
});
const simulateBody = z.object({ balls: z.number().int().min(1).max(BALLS_PER_OVER).default(1) });

/** The full scorecard of one innings, ready to show. */
function inningsView(s: InningsState) {
  return {
    innings: s.number,
    battingTeam: s.batting.name,
    bowlingTeam: s.bowling.name,
    runs: s.runs, wickets: s.wickets,
    overs: formatOvers(s.legalBalls), legalBalls: s.legalBalls,
    runRate: runRate(s.runs, s.legalBalls),
    target: s.target, requiredRate: requiredRate(s),
    extras: { ...s.extras, total: Object.values(s.extras).reduce((a, b) => a + b, 0) },
    batters: s.batters.map((b, i) => ({
      ...b,
      strikeRate: b.balls === 0 ? 0 : Math.round((b.runs * 1000) / b.balls) / 10,
      onStrike: !s.complete && i === s.striker,
      atCrease: b.dismissal === null,
    })),
    bowlers: s.bowlers.map(({ legalBalls, ...b }) => ({
      ...b, overs: formatOvers(legalBalls), economy: runRate(b.runs, legalBalls),
      bowling: b.name === s.bowler,
    })),
    fallOfWickets: s.fallOfWickets.map(({ legalBalls, ...f }) => ({ ...f, overs: formatOvers(legalBalls) })),
    complete: s.complete,
  };
}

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
    game: game.number,
    teams: [teamByShort(game.first_batting), teamByShort(game.second_batting)]
      .map(({ name, short }) => ({ name, short })),
    score: {
      innings: now.number, battingTeam: now.batting.name, bowlingTeam: now.bowling.name,
      runs: now.runs, wickets: now.wickets, overs: formatOvers(now.legalBalls), legalBalls: now.legalBalls,
      runRate: runRate(now.runs, now.legalBalls), target: now.target, requiredRate: requiredRate(now),
    },
    // The over fans can predict now: the first one that has not started.
    nextOver: game.locked_over < OVERS_PER_INNINGS
      ? { innings: Math.max(1, game.locked_innings), over: game.locked_over + 1 }
      : game.locked_innings === 1 ? { innings: 2, over: 1 } : null,
    innings: [state.first, state.second].filter((s) => s !== null).map(inningsView),
    previousResult: previous?.result ?? null,
  };
}

export function matchRoutes(app: FastifyInstance, deps: { db: Db; auth: Auth; bus: Bus; hub: Hub }): void {
  const { db, auth, bus, hub } = deps;

  app.get('/api/matches', async () => {
    const matches = await Promise.all((await listMatches(db)).map(async ({ id }) => {
      const { innings: _tooLong, ...summary } = { innings: null, ...(await snapshot(db, id)) };
      return { ...summary, online: hub.online(id) };
    }));
    return { matches };
  });

  app.get('/api/matches/:id', async (request) => {
    const { id } = parse(matchParams, request.params);
    return { match: { ...(await snapshot(db, id)), online: hub.online(id) } };
  });

  app.get('/api/matches/:id/balls', async (request) => {
    const { id } = parse(matchParams, request.params);
    const { since } = parse(sinceQuery, request.query);
    if (!(await getMatch(db, id))) throw new ApiError(404, 'MATCH_NOT_FOUND', 'There is no such match.');
    return ballsSince(db, id, since);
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
