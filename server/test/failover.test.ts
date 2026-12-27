import { afterAll, beforeAll, expect, it } from 'vitest';
import { call, Phone, range, resetDatabase, startServer, type TestServer, until } from './helpers.js';

const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379';
const servers: TestServer[] = [];
const start = async () => {
  const s = await startServer({ REDIS_URL });
  servers.push(s);
  return s;
};
beforeAll(resetDatabase);
afterAll(async () => { for (const s of servers) await s.close(); });

const everyBall = async (server: TestServer) =>
  (await call(server, 'GET', '/api/matches/demo/balls?since=0')).body.balls as { seq: number }[];

it('continues from the last saved ball when a server restarts', async () => {
  const first = await start();
  await until(async () => (await everyBall(first)).length >= 20);
  await servers.pop()!.close();

  const second = await start();
  await until(async () => (await everyBall(second)).length >= 40);
  const seqs = (await everyBall(second)).map((b) => b.seq);
  expect(seqs).toEqual(range(1, seqs.length));
});

it('shares balls between two servers, and either can take over', async () => {
  const one = servers[0]!;
  const two = await start();
  const onOne = new Phone(one, 0);
  const onTwo = new Phone(two, 0);
  await until(() => onOne.balls.length > 60 && onTwo.balls.length > 60);
  const facts = (p: Phone) => p.balls.slice(0, 60).map((b) => ({ ...b, commentary: null }));
  expect(facts(onTwo)).toEqual(facts(onOne));

  const lastBeforeStop = onTwo.lastSeq;
  servers.shift();
  await one.close();
  await until(() => onTwo.lastSeq > lastBeforeStop + 20);
  expect(onTwo.seqs).toEqual(range(1, onTwo.lastSeq));
  onTwo.drop();
});

it('loses no ball when the connection holding the match drops', async () => {
  const [one] = servers;
  const phone = new Phone(one!, 0);
  await until(() => phone.balls.length > 0);
  for (let i = 0; i < 3; i++) {
    const before = phone.lastSeq;
    const { rowCount } = await one!.db.query(
      `SELECT pg_terminate_backend(pid) FROM pg_locks
       WHERE locktype = 'advisory' AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`);
    expect(rowCount).toBeGreaterThan(0);
    await until(() => phone.lastSeq > before + 10);
  }
  expect(phone.seqs).toEqual(range(phone.seqs[0]!, phone.lastSeq));
  phone.drop();
});

it('gives a visitor one allowance across two servers', async () => {
  const two = await start();
  const left = async (server: TestServer) =>
    Number((await fetch(`${server.http}/api/matches`)).headers.get('x-ratelimit-remaining'));
  const before = await left(servers[0]!);
  expect(await left(two)).toBe(before - 1);
  expect(await left(servers[0]!)).toBe(before - 2);
});

it('answers quickly without request limits while Redis cannot be reached', async () => {
  const alone = await startServer({ REDIS_URL: 'redis://127.0.0.1:1' }, { runDemo: false });
  const started = Date.now();
  const { status } = await call(alone, 'GET', '/api/matches');
  await alone.close();
  expect(status).toBe(200);
  expect(Date.now() - started).toBeLessThan(1_000);
});

it('keeps balls coming to fans of the second server when Redis is down', async () => {
  // Two servers that cannot hear each other: the same as Redis failing for both.
  while (servers.length) await servers.pop()!.close();
  // Slow enough that the quiet seconds cannot span three matches. Only the last two are ever replayed.
  const slowly = { BALL_INTERVAL_MS: '100' };
  const bowling = await startServer(slowly);
  await until(async () => (await everyBall(bowling)).length > 0);
  const deaf = await startServer(slowly);
  servers.push(bowling, deaf);
  const fan = new Phone(deaf);
  await fan.opened;
  await until(() => fan.hello !== null);
  await until(() => fan.balls.length > 0, 9_000);
  expect(fan.seqs).toEqual(range(fan.hello!.lastSeq + 1, fan.lastSeq));
  expect(fan.hello!.server).not.toBe('');
  fan.drop();
}, 15_000);
