import { afterAll, beforeAll, expect, it } from 'vitest';
import { cleanUp } from '../src/match/cleanup.js';
import { call, resetDatabase, startServer, type TestServer, until } from './helpers.js';

let server: TestServer;
beforeAll(async () => {
  await resetDatabase();
  server = await startServer();
});
afterAll(() => server.close());

it('says that the match is moving', async () => {
  await until(async () => (await call(server, 'GET', '/api/status')).status === 200);
  const { body } = await call(server, 'GET', '/api/status');
  expect(body).toMatchObject({ status: 'ok', redis: 'not used', online: 0 });
  expect(body.secondsSinceLastBall).toBeLessThan(5);
  expect(body.databaseMb).toBeGreaterThan(0);
});

it('survives losing a database connection between two queries', async () => {
  const client = await server.db.connect();
  const { rows } = await client.query('SELECT pg_backend_pid() AS pid');
  await server.db.query('SELECT pg_terminate_backend($1)', [rows[0].pid]);
  await new Promise((r) => setTimeout(r, 100));
  await expect(client.query('SELECT 1')).rejects.toThrow();
  client.release();
  expect((await call(server, 'GET', '/api/health')).status).toBe(200);
});

it('says so when the match has stopped, although the server is healthy', async () => {
  await server.close();
  await resetDatabase();
  const idle = await startServer({}, { runDemo: false });
  expect(await call(idle, 'GET', '/api/health')).toEqual({ status: 200, body: { status: 'ok' } });
  const { status, body } = await call(idle, 'GET', '/api/status');
  await idle.close();
  expect(status).toBe(503);
  expect(body).toMatchObject({ status: 'stuck', secondsSinceLastBall: null });
});

it('deletes only the balls of old games, and old chat', async () => {
  await resetDatabase();
  server = await startServer({ BALL_INTERVAL_MS: '10' });
  const { db } = server;
  const games = async () => (await db.query<{ number: number; result: string | null; balls: number }>(
    `SELECT number, result, (SELECT count(*) FROM balls WHERE game_id = g.id) AS balls FROM games g ORDER BY number`)).rows;
  await until(async () => (await games()).length >= 4, 60_000);
  const { body } = await call(server, 'POST', '/api/auth/signup', { email: 'a@example.com', password: 'long-enough-1', name: 'Asha' });
  await db.query(
    `INSERT INTO chat_messages (match_id, user_id, text, status, created_at)
     VALUES ('demo', $1, 'old', 'allowed', now() - interval '8 days'), ('demo', $1, 'new', 'allowed', now())`, [body.user.id]);

  const gone = await cleanUp(db, 2);
  expect(gone.balls).toBeGreaterThan(100);
  expect(gone.messages).toBe(1);
  const after = await games();
  const latest = after.at(-1)!.number;
  for (const game of after.filter((g) => g.number < latest)) {
    // The next game may have begun during the cleanup, so only look at games that are surely old or surely new.
    if (game.number <= latest - 3) expect(game.balls).toBe(0);
    if (game.number > latest - 2) expect(game.balls).toBeGreaterThan(0);
    expect(game.result).toBeTruthy();
  }
  expect((await db.query('SELECT text FROM chat_messages')).rows).toEqual([{ text: 'new' }]);
  expect((await call(server, 'GET', '/api/matches/demo/balls?since=0')).body.balls.length).toBeGreaterThan(0);
}, 90_000);
