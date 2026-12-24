import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, resetDatabase, startServer, type TestServer } from './helpers.js';

let server: TestServer;
const tokens: Record<string, string> = {};
beforeAll(async () => {
  await resetDatabase();
  server = await startServer({}, { runDemo: false });
  for (const name of ['Asha', 'Bala', 'Chitra']) {
    const { body } = await call(server, 'POST', '/api/auth/signup',
      { email: `${name}@example.com`, password: 'a-good-password', name });
    tokens[name] = body.token;
  }
});
afterAll(() => server.close());

const create = (name: unknown, who = 'Asha') => call(server, 'POST', '/api/matches/demo/leagues', { name }, tokens[who]);
const join = (code: string, who: string) => call(server, 'POST', '/api/leagues/join', { code }, tokens[who]);
const table = (id: string, who: string) => call(server, 'GET', `/api/leagues/${id}/leaderboard`, undefined, tokens[who]);
const mine = async (who: string) => (await call(server, 'GET', '/api/matches/demo/leagues', undefined, tokens[who])).body.leagues;

describe('friends leagues', () => {
  it('needs a login and a decent name', async () => {
    expect((await call(server, 'POST', '/api/matches/demo/leagues', { name: 'x' })).status).toBe(401);
    expect((await create('')).status).toBe(400);
    expect((await create('sh1t league')).status).toBe(422);
  });
  it('lets a friend join with the code, however they type it, and shows only the members', async () => {
    const { status, body: { league } } = await create('Hostel Block C');
    expect(status).toBe(201);
    expect(league.code).toMatch(/^[2-9A-HJ-KM-NP-Z]{8}$/);
    const typed = `${league.code.slice(0, 4)}-${league.code.slice(4)}`.toLowerCase();
    expect((await join(typed, 'Bala')).body.league).toMatchObject({ name: 'Hostel Block C', members: 2 });
    expect((await join(typed, 'Bala')).body.league.members).toBe(2);

    const { rows: [game] } = await server.db.query(
      "INSERT INTO games (match_id, number, first_batting, second_batting, first_seq) VALUES ('demo', 1, 'HYC', 'CHC', 1) RETURNING id");
    await server.db.query(
      `INSERT INTO predictions (match_id, game_id, user_id, innings, over_no, bucket, over_runs, points)
       SELECT 'demo', $1, id, 1, 1, '0-5', 4, 10 FROM users WHERE name IN ('Bala', 'Chitra')`, [game.id]);
    const { body } = await table(league.id, 'Asha');
    expect(body.leaderboard.map((r: any) => [r.rank, r.name, r.points])).toEqual([[1, 'Bala', 10], [2, 'Asha', 0]]);
  });
  it('tells a stranger nothing', async () => {
    const [league] = await mine('Asha');
    expect((await table(league.id, 'Chitra')).status).toBe(404);
    expect(await mine('Chitra')).toEqual([]);
    expect((await join('22222222', 'Chitra')).status).toBe(404);
  });
  it('disappears when the last member leaves', async () => {
    const [league] = await mine('Asha');
    for (const who of ['Asha', 'Bala']) {
      expect((await call(server, 'POST', `/api/leagues/${league.id}/leave`, {}, tokens[who])).status).toBe(200);
    }
    expect((await join(league.code, 'Asha')).status).toBe(404);
  });
  it('stops at ten leagues and does not leave a half-made one behind', async () => {
    for (let i = 0; i < 10; i++) expect((await create(`League ${i}`, 'Bala')).status).toBe(201);
    expect((await create('One more', 'Bala')).status).toBe(409);
    expect((await server.db.query('SELECT count(*)::int AS n FROM leagues')).rows[0].n).toBe(10);
  });
});
