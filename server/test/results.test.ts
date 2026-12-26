import { afterAll, beforeAll, expect, it } from 'vitest';
import { describeResult, formatOvers } from '../../shared/cricket/engine.js';
import { gameFromEvents } from '../../shared/cricket/game.js';
import type { MatchResult } from '../../shared/events.js';
import { call, resetDatabase, startServer, type TestServer, until } from './helpers.js';

let server: TestServer;
beforeAll(async () => {
  await resetDatabase();
  server = await startServer({ BALL_INTERVAL_MS: '10' });
});
afterAll(() => server.close());

it('lists the last five finished matches, and opens each one', async () => {
  const list = async () => (await call(server, 'GET', '/api/matches/demo/results')).body.results as MatchResult[];
  await until(async () => {
    const { rows } = await server.db.query('SELECT count(*) AS over FROM games WHERE ended_at IS NOT NULL');
    return rows[0].over >= 6;
  }, 60_000);
  const results = await list();
  expect(results.map((r) => r.game)).toEqual([0, 1, 2, 3, 4].map((n) => results[0]!.game - n));
  for (const { game, result, teams } of results) {
    const { status, body } = await call(server, 'GET', `/api/matches/demo/results/${game}`);
    expect(status).toBe(200);
    const played = gameFromEvents(body.balls)!;
    // The list and the balls must tell the same story.
    expect(describeResult(played.first, played.second!)).toBe(result);
    expect(teams).toEqual([played.first, played.second!].map((s) => (
      { name: s.batting.name, runs: s.runs, wickets: s.wickets, overs: formatOvers(s.legalBalls) })));
  }
  const status = async (path: string) => (await call(server, 'GET', `/api/matches/${path}`)).status;
  expect(await status(`demo/results/${results[0]!.game + 1}`)).toBe(404);
  expect(await status('demo/results/999999999')).toBe(404);
  expect(await status('demo/results/one')).toBe(400);
  expect(await status('nope/results')).toBe(404);
}, 70_000);
