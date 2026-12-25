import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LeaderboardRow } from '../../shared/events.js';
import { inTransaction } from '../src/db/pool.js';
import { bucketFor, pointsFor, scoreOver, voidUnplayed } from '../src/predictions/predictions.js';
import { call, Phone, resetDatabase, startServer, type TestServer, until } from './helpers.js';

describe('scoring rules', () => {
  it.each([[0, '0-5'], [5, '0-5'], [6, '6-10'], [10, '6-10'], [11, '11+'], [36, '11+']])(
    '%i runs falls in %s', (runs, bucket) => expect(bucketFor(runs)).toBe(bucket));
  it.each([
    ['0-5', 3, 10], ['6-10', 3, 3], ['11+', 3, 0],
    ['0-5', 8, 3], ['6-10', 8, 10], ['11+', 8, 3],
    ['0-5', 15, 0], ['6-10', 15, 3], ['11+', 15, 10],
  ] as const)('a guess of %s when %i runs came scores %i', (guess, runs, points) =>
    expect(pointsFor(guess, runs)).toBe(points));
});

const signUp = async (server: TestServer, name: string) => {
  const { body } = await call(server, 'POST', '/api/auth/signup',
    { email: `${name}@example.com`, password: 'a-good-password', name });
  return { token: body.token as string, id: body.user.id as string };
};

describe('predicting, with the match paused in over 3 of innings 1', () => {
  let server: TestServer;
  let asha: { token: string; id: string };
  let gameId: number;
  const predict = (token: string | undefined, innings: number, over: number, bucket = '6-10') =>
    call(server, 'POST', '/api/matches/demo/predictions', { innings, over, bucket }, token);

  beforeAll(async () => {
    await resetDatabase();
    server = await startServer({}, { runDemo: false });
    asha = await signUp(server, 'asha');
    const { rows } = await server.db.query(
      `INSERT INTO games (match_id, number, first_batting, second_batting, first_seq, locked_innings, locked_over)
       VALUES ('demo', 1, 'HYC', 'MUM', 1, 1, 3) RETURNING id`);
    gameId = rows[0].id;
  });
  afterAll(() => server.close());

  it('needs a login', async () => expect((await predict(undefined, 1, 4)).status).toBe(401));
  it('refuses overs that have started', async () => {
    expect((await predict(asha.token, 1, 3)).body.error.code).toBe('OVER_LOCKED');
    expect((await predict(asha.token, 1, 1)).status).toBe(409);
  });
  it('refuses buckets and overs that do not exist', async () => {
    expect((await predict(asha.token, 1, 4, '7-9')).status).toBe(400);
    expect((await predict(asha.token, 1, 21)).status).toBe(400);
    expect((await predict(asha.token, 3, 1)).status).toBe(400);
  });
  it('keeps exactly one of twenty simultaneous guesses', async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => predict(asha.token, 1, 4)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(19);
  });
  it('scores the over once, ranks fans, and ignores overs never bowled', async () => {
    const ravi = await signUp(server, 'ravi');
    await predict(ravi.token, 1, 4, '11+');
    await predict(ravi.token, 1, 20, '11+');
    const score = () => inTransaction(server.db, (tx) => scoreOver(tx, gameId, 1, 4, 8));
    expect(await score()).toBe(2);
    expect(await score()).toBe(0);
    await inTransaction(server.db, (tx) => voidUnplayed(tx, gameId, 1));

    const { body } = await call(server, 'GET', '/api/matches/demo/leaderboard');
    expect(body.leaderboard.map((r: LeaderboardRow) => [r.rank, r.name, r.points, r.predictions]))
      .toEqual([[1, 'asha', 10, 1], [2, 'ravi', 3, 1]]);
    expect(body.leaderboard[0]).not.toHaveProperty('email');
    const mine = await call(server, 'GET', '/api/matches/demo/predictions', undefined, ravi.token);
    expect(mine.body.predictions[0]).toMatchObject({ over: 20, points: null, void: true });
    expect(mine.body.standing).toEqual(body.leaderboard[1]);
    const newcomer = await signUp(server, 'nobody');
    const none = await call(server, 'GET', '/api/matches/demo/predictions', undefined, newcomer.token);
    expect(none.body).toEqual({ predictions: [], standing: null });
  });
});

describe('predicting during a running match', () => {
  let server: TestServer;
  beforeAll(async () => {
    await resetDatabase();
    server = await startServer({ BALL_INTERVAL_MS: '15' });
  });
  afterAll(() => server.close());

  it('gives every fan the points the ball feed says they earned', async () => {
    const fan = await signUp(server, 'meera');
    const phone = new Phone(server, 0);
    let accepted = 0;
    while (accepted < 25) {
      const { nextOver } = (await call(server, 'GET', '/api/matches/demo')).body.match;
      if (nextOver) {
        const { status } = await call(server, 'POST', '/api/matches/demo/predictions', { ...nextOver, bucket: '6-10' }, fan.token);
        if (status === 201) accepted += 1;
      }
      // One over lasts about 90 ms here. Asking more often runs into the request limit on a slow computer.
      await new Promise((r) => setTimeout(r, 30));
    }
    const mine = async () => (await call(server, 'GET', '/api/matches/demo/predictions', undefined, fan.token)).body.predictions;
    await until(async () => (await mine()).slice(5).every((p: any) => p.void || p.points !== null));

    let checked = 0;
    for (const p of await mine()) {
      if (p.points === null) continue;
      const balls = phone.balls.filter((b) => b.game === p.game && b.innings === p.innings && b.over === p.over);
      if (balls.length === 0) continue;
      const runs = balls.reduce((sum, b) => sum + b.runs, 0);
      expect(p.overRuns).toBe(runs);
      expect(p.points).toBe(pointsFor('6-10', runs));
      checked += 1;
    }
    expect(checked).toBeGreaterThan(10);
    expect(phone.messages.some((m) => m.type === 'leaderboard')).toBe(true);
    phone.drop();
  });
});
