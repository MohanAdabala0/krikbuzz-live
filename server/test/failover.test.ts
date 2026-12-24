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
