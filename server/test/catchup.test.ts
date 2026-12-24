import { afterAll, beforeAll, expect, it } from 'vitest';
import type { BallEvent, CatchUp } from '../../shared/events.js';
import { call, Phone, resetDatabase, startServer, type TestServer, until } from './helpers.js';

let server: TestServer;
let phone: Phone;
beforeAll(async () => {
  await resetDatabase();
  server = await startServer({ BALL_INTERVAL_MS: '10' });
  phone = new Phone(server, 0);
});
afterAll(async () => { phone.drop(); await server.close(); });

const missed = async (since: number) =>
  (await call(server, 'GET', `/api/matches/demo/catch-up?since=${since}`)).body as CatchUp;
/** The same facts, worked out separately from the balls a fan was sent. */
const expected = (balls: BallEvent[], since: number, game: number) =>
  ([1, 2] as const).flatMap((n) => {
    const part = balls.filter((b) => b.seq > since && b.game === game && b.innings === n);
    if (part.length === 0) return [];
    return [{
      team: part[0]!.battingTeam, runs: part.reduce((sum, b) => sum + b.runs, 0),
      wickets: part.filter((b) => b.wicket).length, fours: part.filter((b) => b.batRuns === 4).length,
      sixes: part.filter((b) => b.batRuns === 6).length, out: part.flatMap((b) => (b.wicket ? [b.wicket.player] : [])),
      score: `${part.at(-1)!.score.runs}/${part.at(-1)!.score.wickets}`, overs: part.at(-1)!.score.overs,
    }];
  });

it('counts what was missed in this game', async () => {
  await until(() => phone.balls.length > 60);
  const c = await missed(20);
  await until(() => phone.lastSeq >= c.upTo);
  expect(c.balls).toBe(c.upTo - 20);
  expect(c.results).toEqual({ latest: [], total: 0 });
  expect(c.innings).toEqual(expected(phone.balls.filter((b) => b.seq <= c.upTo), 20, 1));
});

it('names the results of games that finished meanwhile', async () => {
  await until(() => phone.balls.some((b) => b.game === 3 && b.over > 1), 30_000);
  const results = phone.messages.filter((m) => m.type === 'game_end').map((m) => m.result);
  const firstOfThree = phone.balls.find((b) => b.game === 3)!.seq;
  const c = await missed(20);
  expect(c.results).toEqual({ latest: [results[1], results[0]], total: 2 });
  expect(c.innings[0]!.team).toBe(phone.balls.find((b) => b.game === 3)!.battingTeam);
  // The very last ball of game 2 was the last one seen: nothing finished since.
  expect((await missed(firstOfThree - 1)).results.total).toBe(0);
  expect((await missed(firstOfThree - 2)).results.total).toBe(1);
}, 40_000);

it('has nothing to say to someone who is up to date, or to a bad request', async () => {
  expect(await missed(9_999_999)).toMatchObject({ balls: 0, innings: [] });
  expect((await call(server, 'GET', '/api/matches/demo/catch-up?since=abc')).status).toBe(400);
  expect((await call(server, 'GET', '/api/matches/nope/catch-up?since=1')).status).toBe(404);
});
