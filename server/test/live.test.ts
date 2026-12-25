import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { gameFromEvents } from '../../shared/cricket/game.js';
import { inningsView } from '../../shared/cricket/scorecard.js';
import type { BallEvent } from '../../shared/events.js';
import { call, Phone, range, resetDatabase, startServer, type TestServer, until } from './helpers.js';

let server: TestServer;
beforeAll(async () => {
  await resetDatabase();
  server = await startServer({ BALL_INTERVAL_MS: '10' });
});
afterAll(() => server.close());

const storedAfter = async (since: number): Promise<BallEvent[]> =>
  (await call(server, 'GET', `/api/matches/demo/balls?since=${since}`)).body.balls;

describe('contract', () => {
  it('answers health and match list', async () => {
    expect(await call(server, 'GET', '/api/health')).toEqual({ status: 200, body: { status: 'ok' } });
    await until(async () => (await storedAfter(0)).length > 0);
    const { body } = await call(server, 'GET', '/api/matches');
    expect(body.matches[0]).toMatchObject({ id: 'demo', status: 'live', score: { runs: expect.any(Number) } });
    expect(body.matches[0]).not.toHaveProperty('innings');
  });
  it('returns only balls after since, in order, with no gaps', async () => {
    await until(async () => (await storedAfter(0)).length > 20);
    const all = await storedAfter(0);
    expect(all.map((b) => b.seq)).toEqual(range(1, all.at(-1)!.seq));
    expect((await storedAfter(15))[0]!.seq).toBe(16);
  });
  it('is certain of the winner only when the match is over', async () => {
    await until(async () => (await storedAfter(0)).some((b) => b.game === 2));
    const balls = (await storedAfter(0)).filter((b) => b.game === 1);
    const certain = balls.filter((b) => b.winChance === 0 || b.winChance === 1);
    expect(certain.every((b) => b === balls.at(-1))).toBe(true);
  });
  it('refuses bad input clearly', async () => {
    expect((await call(server, 'GET', '/api/matches/demo/balls?since=abc')).status).toBe(400);
    expect((await call(server, 'GET', '/api/matches/demo/balls?since=-1')).status).toBe(400);
    expect((await call(server, 'GET', '/api/matches/nope/balls')).status).toBe(404);
    await expect(new Phone(server, 0, 'nope').opened).rejects.toThrow('404');
  });
});

describe('the browser and the server', () => {
  it('work out exactly the same scorecard', async () => {
    const { match } = (await call(server, 'GET', '/api/matches/demo')).body;
    const balls = (await storedAfter(match.firstSeq - 1)).filter((b) => b.seq <= match.lastSeq && b.game === match.game);
    const game = gameFromEvents(balls)!;
    const mine = [game.first, game.second].filter((s) => s !== null).map(inningsView);
    expect(mine).toEqual(match.innings);
  });
});

describe('live updates', () => {
  it('sends a fan with no since only new balls', async () => {
    const phone = new Phone(server);
    await until(() => phone.balls.length >= 5);
    expect(phone.seqs[0]).toBe(phone.hello!.lastSeq + 1);
    phone.drop();
  });

  it('gives fans who keep dropping every ball exactly once, in order', async () => {
    const stayed = new Phone(server, 0);
    await until(() => stayed.balls.length > 0);

    // Ten fans each lose their network 25 times, at different moments.
    const dropping = Array.from({ length: 10 }, async (_, fan) => {
      const seen: number[] = [];
      let last = 0;
      for (let trip = 0; trip < 25; trip++) {
        const phone = new Phone(server, last);
        await phone.opened;
        await new Promise((r) => setTimeout(r, (fan * 7 + trip * 13) % 60));
        phone.drop();
        seen.push(...phone.seqs);
        last = seen.at(-1) ?? last;
      }
      expect(seen).toEqual(range(1, last));
      return last;
    });
    for (const last of await Promise.all(dropping)) expect(last).toBeGreaterThan(50);
    expect(stayed.seqs).toEqual(range(1, stayed.lastSeq));
    stayed.drop();
  });

  it('replays exactly the same data that was sent live', async () => {
    const live = new Phone(server);
    await until(() => live.balls.length >= 10);
    const first = live.balls[0]!.seq;
    const replay = new Phone(server, first - 1);
    await until(() => replay.balls.length >= 10);
    // Commentary is the one part that is added later.
    const facts = (balls: BallEvent[]) => balls.slice(0, 10).map((b) => ({ ...b, commentary: null }));
    expect(facts(replay.balls)).toEqual(facts(live.balls));
    expect(facts(await storedAfter(first - 1))).toEqual(facts(live.balls));
    live.drop();
    replay.drop();
  });
});

describe('the endless match', () => {
  it('rolls into new games, keeps seq rising, and always adds up', async () => {
    const phone = new Phone(server, 0);
    await until(() => phone.messages.filter((m) => m.type === 'game_end').length >= 2, 18_000);
    expect(phone.seqs).toEqual(range(phone.seqs[0]!, phone.lastSeq));

    const innings = Map.groupBy(phone.balls, (b) => `${b.game}/${b.innings}`);
    for (const balls of innings.values()) {
      let runs = 0, wickets = 0, legal = 0;
      for (const b of balls) {
        runs += b.runs;
        wickets += b.wicket ? 1 : 0;
        legal += b.isLegal ? 1 : 0;
        expect(b.score).toMatchObject({ runs, wickets, legalBalls: legal });
      }
    }
    // The scorecard is rebuilt from the database and must agree with the feed.
    const { match } = (await call(server, 'GET', '/api/matches/demo')).body;
    await until(() => phone.lastSeq >= match.lastSeq);
    const same = phone.balls.find((b) => b.seq === match.lastSeq)!;
    if (same.game === match.game) {
      expect(match.score).toMatchObject({ runs: same.score.runs, wickets: same.score.wickets });
    }
    phone.drop();
  });

  it('replays the current and previous game, and says when that is not enough', async () => {
    // Only from the third game on is the first ball out of reach.
    await until(async () => (await storedAfter(0))[0]!.seq > 1, 25_000);
    const phone = new Phone(server, 0);
    await until(() => phone.balls.length > 0);
    expect(phone.hello!.truncated).toBe(true);
    expect(phone.seqs[0]).toBe(phone.hello!.oldestSeq);
    expect(new Set(phone.balls.map((b) => b.game)).size).toBeLessThanOrEqual(3);
    phone.drop();
  }, 30_000);
});
