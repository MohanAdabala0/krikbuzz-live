import { randomInt } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { LeaderboardRow } from '../../../shared/events.js';
import type { Auth } from '../auth/auth.js';
import { brokenRule } from '../chat/moderation.js';
import { type Db, inTransaction } from '../db/pool.js';
import { ApiError, parse } from '../errors.js';

const MAX_LEAGUES = 10;
const MAX_MEMBERS = 100;
/** No 0, O, 1, I or L, which are easy to mix up when read aloud. */
const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 8;

/** About 850 billion possible codes, from secure randomness, so guessing one is hopeless. */
const newCode = () => Array.from({ length: CODE_LENGTH }, () => LETTERS[randomInt(LETTERS.length)]).join('');

const matchParams = z.object({ id: z.string().min(1).max(64) });
const leagueParams = z.object({ leagueId: z.uuid() });
const createBody = z.object({ name: z.string().trim().min(1, 'cannot be empty').max(40) });
const joinBody = z.object({
  code: z.string().max(40).transform((c) => c.toUpperCase().replace(/[^A-Z0-9]/g, ''))
    .pipe(z.string().length(CODE_LENGTH, `must have ${CODE_LENGTH} letters and numbers`)),
});

interface League { id: string; code: string; name: string; members: number }

/** Adds a fan, or does nothing if they are already in. The lock keeps two joins from both taking the last place. */
async function join(db: Db, userId: string, find: { code: string } | { create: { matchId: string; name: string } }): Promise<League> {
  return inTransaction(db, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`leagues:${userId}`]);
    let league: Omit<League, 'members'> | undefined;
    if ('create' in find) {
      const { rows } = await tx.query<Omit<League, 'members'>>(
        'INSERT INTO leagues (code, match_id, name) SELECT $1, id, $3 FROM matches WHERE id = $2 RETURNING id, code, name',
        [newCode(), find.create.matchId, find.create.name]);
      league = rows[0];
      if (!league) throw new ApiError(404, 'MATCH_NOT_FOUND', 'There is no such match.');
    } else {
      const { rows } = await tx.query<Omit<League, 'members'>>(
        'SELECT id, code, name FROM leagues WHERE code = $1 FOR UPDATE', [find.code]);
      league = rows[0];
      if (!league) throw new ApiError(404, 'LEAGUE_NOT_FOUND', 'No league has that code. Check it with your friend.');
    }
    await tx.query('INSERT INTO league_members (league_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [league.id, userId]);
    const { rows } = await tx.query<{ mine: number; members: number }>(
      `SELECT count(*) FILTER (WHERE user_id = $1)::int AS mine,
              count(*) FILTER (WHERE league_id = $2)::int AS members
       FROM league_members WHERE user_id = $1 OR league_id = $2`, [userId, league.id]);
    // Throwing here undoes the join, and the new league too.
    if (rows[0]!.mine > MAX_LEAGUES) throw new ApiError(409, 'TOO_MANY_LEAGUES', `You can be in ${MAX_LEAGUES} leagues. Leave one first.`);
    if (rows[0]!.members > MAX_MEMBERS) throw new ApiError(409, 'LEAGUE_FULL', 'That league is full.');
    return { ...league, members: rows[0]!.members };
  });
}

/** Everyone in the league, including friends who have not scored yet. */
async function leagueTable(db: Db, leagueId: string): Promise<LeaderboardRow[]> {
  const { rows } = await db.query<LeaderboardRow>(
    `SELECT rank() OVER (ORDER BY coalesce(sum(p.points), 0) DESC)::int AS rank, u.id AS "userId", u.name,
            coalesce(sum(p.points), 0)::int AS points, count(p.points)::int AS predictions,
            count(*) FILTER (WHERE p.points = 10)::int AS exact
     FROM leagues l
     JOIN league_members m ON m.league_id = l.id
     JOIN users u ON u.id = m.user_id
     LEFT JOIN predictions p ON p.user_id = u.id AND p.match_id = l.match_id AND p.points IS NOT NULL
     WHERE l.id = $1
     GROUP BY u.id ORDER BY points DESC, exact DESC, u.name`, [leagueId]);
  return rows;
}

export function leagueRoutes(app: FastifyInstance, { db, auth }: { db: Db; auth: Auth }): void {
  const limit = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

  app.get('/api/matches/:id/leagues', async (request) => {
    const user = await auth.requireUser(request);
    const { id } = parse(matchParams, request.params);
    const { rows } = await db.query<League>(
      `SELECT l.id, l.code, l.name, (SELECT count(*)::int FROM league_members WHERE league_id = l.id) AS members
       FROM leagues l JOIN league_members m ON m.league_id = l.id
       WHERE m.user_id = $1 AND l.match_id = $2 ORDER BY m.joined_at`, [user.id, id]);
    return { leagues: rows };
  });

  app.post('/api/matches/:id/leagues', limit, async (request, reply) => {
    const user = await auth.requireUser(request);
    const { id: matchId } = parse(matchParams, request.params);
    const { name } = parse(createBody, request.body);
    if (brokenRule(name)) throw new ApiError(422, 'NAME_BLOCKED', 'Please choose a different name.');
    return reply.code(201).send({ league: await join(db, user.id, { create: { matchId, name } }) });
  });

  app.post('/api/leagues/join', limit, async (request) => {
    const user = await auth.requireUser(request);
    const { code } = parse(joinBody, request.body);
    return { league: await join(db, user.id, { code }) };
  });

  /** Strangers get the same answer as for a league that does not exist. */
  const requireMember = async (userId: string, leagueId: string) => {
    const { rowCount } = await db.query(
      'SELECT 1 FROM league_members WHERE league_id = $1 AND user_id = $2', [leagueId, userId]);
    if (!rowCount) throw new ApiError(404, 'LEAGUE_NOT_FOUND', 'You are not in that league.');
  };

  app.get('/api/leagues/:leagueId/leaderboard', async (request) => {
    const user = await auth.requireUser(request);
    const { leagueId } = parse(leagueParams, request.params);
    await requireMember(user.id, leagueId);
    return { leaderboard: await leagueTable(db, leagueId) };
  });

  app.post('/api/leagues/:leagueId/leave', limit, async (request) => {
    const user = await auth.requireUser(request);
    const { leagueId } = parse(leagueParams, request.params);
    await requireMember(user.id, leagueId);
    await db.query('DELETE FROM league_members WHERE league_id = $1 AND user_id = $2', [leagueId, user.id]);
    // The last one out turns off the lights.
    await db.query('DELETE FROM leagues l WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM league_members WHERE league_id = l.id)', [leagueId]);
    return { left: true };
  });
}
