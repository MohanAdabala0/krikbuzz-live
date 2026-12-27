import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BallEvent } from '../../shared/events.js';
import { REFUSAL } from '../src/ai/ask.js';
import { autoLine } from '../src/ai/commentary.js';
import { numbersAreGrounded, problemWithLine, problemWithNotes } from '../src/ai/grounding.js';
import { FakeAi } from './fake-ai.js';
import { call, Phone, resetDatabase, startServer, type TestServer, until } from './helpers.js';

const four: BallEvent = {
  type: 'ball', matchId: 'demo', seq: 7, game: 1, innings: 1, battingTeam: 'Hyderabad Comets', bowlingTeam: 'Mumbai Mariners',
  over: 2, ball: 1, isLegal: true, batter: 'Arjun Velkar', nonStriker: 'Rohan Desikan', bowler: 'Imran Qadri',
  runs: 4, batRuns: 4, extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 }, wicket: null,
  score: { runs: 12, wickets: 0, overs: '1.1', legalBalls: 7, runRate: 10.29, target: null, requiredRate: null },
  winChance: 0.5, at: '2026-12-24T00:00:00.000Z', commentary: null,
};

describe('checks on AI text', () => {
  it.each([
    'Velkar leans in and finds the boundary off Qadri!',
    'Four! The Comets race to 12.',
  ])('accepts: %s', (line) => expect(problemWithNotes(line, four, [])).toBeNull());
  it.each([
    ['an invented number', 'Four more, and that is his 50th run tonight!'],
    ['an invented number in words', 'Four, his seven thousandth of the season!'],
    ['a six that was a four', 'That has gone all the way for six!'],
    ['a wicket that did not fall', 'Velkar is caught in the deep!'],
    ['a player who was not involved', 'Kolte finds the fence with ease!'],
    ['a shot direction we never recorded', 'Four! Velkar drives it through mid-wicket.'],
    ['a crowd we know nothing about', 'Four! The crowd is on its feet.'],
    ['markup', 'Four <b>runs</b> to Velkar'],
  ])('rejects %s', (_why, line) => expect(problemWithNotes(line, four, [])).not.toBeNull());
  it('allows facts about the match, but never two mixed into one claim', () => {
    const drought = 'It is the first boundary in 14 balls.';
    const line = 'Velkar finds the fence at last, the first boundary in 14 balls!';
    expect(problemWithLine(line, four, drought)).toBeNull();
    expect(problemWithLine(line, four)).toBe('number');
    const batter = 'Arjun Velkar has 31 off 19 balls.';
    expect(problemWithNotes(line, four, [batter, drought])).toBeNull();
    expect(problemWithNotes(`${line} He has 31 off 19 balls.`, four, [batter, drought])).toBeNull();
    expect(problemWithNotes('Four! His 31 off 19 balls includes the first boundary in 14.', four, [batter, drought])).toBe('number');
    expect(problemWithLine('Four! And that will win the match by 12 runs.', four, drought)).toBe('event');
  });
  it('can talk about boundaries and wickets without claiming one', () => {
    const single = { ...four, runs: 1, batRuns: 1 };
    const note = 'There has been no boundary for 15 balls.';
    expect(problemWithLine('Just a push for 1, and still no boundary for 15 balls.', single, note)).toBeNull();
    expect(problemWithLine('Velkar finds the boundary, none for 15 balls.', single, note)).toBe('event');
  });
  it('knows that there is no chase before there is a target', () => {
    const line = 'Four runs, as the required run rate shifts.';
    const chasing = { ...four, score: { ...four.score, target: 150 } };
    expect(problemWithLine(line, { ...four, score: { ...four.score, target: null } })).toBe('event');
    expect(problemWithLine(line, chasing)).toBeNull();
  });
  it('compares numbers whole, not digit by digit', () => {
    expect(numbersAreGrounded('He made 5', { runs: 45 })).toBe(false);
    expect(numbersAreGrounded('He made forty', { runs: 45 })).toBe(false);
    expect(numbersAreGrounded('He made 45', { runs: 45 })).toBe(true);
  });
});

describe('with AI working', () => {
  const ai = new FakeAi();
  let server: TestServer;
  beforeAll(async () => {
    await resetDatabase();
    await ai.start();
    ai.reply = ({ purpose, data }) => {
      if (purpose === 'commentary') {
        return { lines: data.map((b: any, i: number) => ({
          seq: b.seq,
          // Every third line lies, to prove that lies are caught.
          text: i % 3 === 2 ? `${b.batter} brings up 9999 career runs!` : `${b.bowler} runs in, ${b.batter} on strike. ${b.notes[0] ?? ''}`,
        })) };
      }
      if (purpose === 'summary') return { summary: `They made ${data.score}.`, highlights: ['A fine innings.', 'Good bowling.', 'Loud crowd.'] };
      return 500;
    };
    server = await startServer({ BALL_INTERVAL_MS: '40' }, { providers: [ai.provider()] });
  });
  afterAll(async () => { await server.close(); ai.stop(); });

  it('gives every ball one line after the ball, and replaces lies with the template', async () => {
    const phone = new Phone(server);
    await until(() => phone.balls.length >= 40);
    const upTo = phone.balls[34]!.seq;
    await until(() => phone.messages.some((m) => m.type === 'commentary' && m.seq === upTo));
    const from = phone.balls[12]!.seq;
    const lines = phone.messages.filter((m) => m.type === 'commentary');

    for (const ball of phone.balls.filter((b) => b.seq >= from && b.seq <= upTo)) {
      const mine = lines.filter((l) => l.seq === ball.seq);
      expect(mine).toHaveLength(1);
      expect(phone.messages.indexOf(mine[0]!)).toBeGreaterThan(phone.messages.indexOf(ball));
      if (mine[0]!.source === 'auto') expect(mine[0]!.text.startsWith(autoLine(ball))).toBe(true);
    }
    const recent = lines.filter((l) => l.seq >= from);
    expect(recent.some((l) => l.source === 'ai')).toBe(true);
    expect(recent.some((l) => l.source === 'auto')).toBe(true);
    expect(JSON.stringify(phone.messages)).not.toContain('9999');
    expect(recent.some((l) => l.source === 'ai' && / have added \d+ off /.test(l.text))).toBe(true);
    // One request per over, not one per ball.
    expect(ai.calls.filter((c) => c.purpose === 'commentary').length).toBeLessThan(phone.balls.length / 3);

    const stored = (await call(server, 'GET', `/api/matches/demo/balls?since=${from - 1}`)).body.balls as BallEvent[];
    expect(stored[0]!.commentary?.text).toBe(lines.find((l) => l.seq === from)!.text);
    phone.drop();
  });
});

describe('when AI hangs or is missing', () => {
  it('keeps the balls on time and uses template lines', async () => {
    const ai = await new FakeAi().start();
    ai.reply = () => 'hang';
    await resetDatabase();
    const server = await startServer({ BALL_INTERVAL_MS: '50', AI_COMMENTARY: 'always' }, { providers: [ai.provider()] });
    const phone = new Phone(server, 0);
    await until(() => phone.balls.length >= 30);
    const times = phone.balls.map((b) => Date.parse(b.at));
    expect(Math.max(...times.slice(1).map((t, i) => t - times[i]!))).toBeLessThan(500);
    await until(() => phone.messages.some((m) => m.type === 'commentary' && m.source === 'auto'), 8_000);
    phone.drop();
    await server.close();
    ai.stop();
  });

  it('spends nothing while nobody is watching, then rewrites the latest summary for the first fan', async () => {
    const ai = await new FakeAi().start();
    ai.reply = ({ purpose, data }) => (purpose !== 'summary' ? 500 : {
      summary: `${data.battingTeam} made ${data.score}.`,
      highlights: ['A strong start.', 'Tight bowling.', `${data.topBatter.name} led the way.`],
    });
    await resetDatabase();
    const server = await startServer({ BALL_INTERVAL_MS: '10' }, { providers: [ai.provider()] });
    await until(async () => (await call(server, 'GET', '/api/matches/demo/summaries')).body.summaries.length >= 2, 15_000);
    expect(ai.calls).toHaveLength(0);
    const { summaries } = (await call(server, 'GET', '/api/matches/demo/summaries')).body;
    expect(summaries[0].highlights).toHaveLength(3);
    expect(summaries[0].source).toBe('auto');

    const phone = new Phone(server);
    await until(() => phone.messages.some((m) => m.type === 'innings_summary' && m.source === 'ai'));
    const sent = phone.messages.find((m) => m.type === 'innings_summary' && m.source === 'ai');
    expect(sent.game).toBeGreaterThanOrEqual(summaries[0].game);
    const { rows } = await server.db.query(
      'SELECT s.summary, s.source FROM innings_summaries s JOIN games g ON g.id = s.game_id WHERE g.number = $1 AND s.innings = $2',
      [sent.game, sent.innings]);
    expect(rows).toEqual([{ summary: sent.summary, source: 'ai' }]);
    phone.drop();
    await server.close();
    ai.stop();
  });
});

describe('Ask the match', () => {
  const main = new FakeAi();
  const backup = new FakeAi();
  let server: TestServer;
  let balls: BallEvent[];
  // A game can end early, and then the feed also holds the start of the next one.
  const newestGame = () => balls.filter((b) => b.game === balls.at(-1)!.game);
  const ask = async (question: unknown) => call(server, 'POST', '/api/matches/demo/ask', { question });

  beforeAll(async () => {
    await resetDatabase();
    // Play part of a match, then stop it, so the right answers stay still.
    const playing = await startServer({ BALL_INTERVAL_MS: '10' });
    await until(async () => {
      balls = (await call(playing, 'GET', '/api/matches/demo/balls?since=0')).body.balls;
      return newestGame().length >= 160;
    });
    await playing.close();
    await Promise.all([main.start(), backup.start()]);
    server = await startServer({}, { runDemo: false, providers: [main.provider('main'), backup.provider('backup')] });
    balls = (await call(server, 'GET', '/api/matches/demo/balls?since=0')).body.balls;
    balls = newestGame();
  });
  afterAll(async () => { await server.close(); main.stop(); backup.stop(); });

  const topScore = () => {
    const runs = new Map<string, number>();
    for (const b of balls) runs.set(b.batter, (runs.get(b.batter) ?? 0) + b.batRuns);
    return [...runs].sort((a, b) => b[1] - a[1])[0]!;
  };

  it('answers from the database, whatever AI claims', async () => {
    main.reply = () => ({ lookups: ['top_scorer'], player: null, answer: 'Sachin made 500' });
    const { status, body } = await ask('who is the top scorer?');
    const [name, runs] = topScore();
    expect(status).toBe(200);
    expect(body.answer).toContain(name);
    expect(body.answer).toContain(`${runs} runs`);
    expect(body.answer).not.toContain('Sachin');
  });
  it('refuses when no lookup fits', async () => {
    main.reply = () => ({ lookups: [], player: null });
    expect((await ask('who will win the election?')).body).toMatchObject({ answer: REFUSAL, answered: false });
  });
  it('says so when a player is not in the match', async () => {
    main.reply = () => ({ lookups: ['player'], player: 'Virat Kohli' });
    expect((await ask('how many runs has Virat Kohli made?')).body.answer).toContain('no player called "Virat Kohli"');
  });
  it('switches to the backup when the first service hits its limit, then leaves it alone', async () => {
    main.reply = () => 429;
    backup.reply = () => ({ lookups: ['score'], player: null });
    const last = balls.at(-1)!;
    expect((await ask('score?')).body.answer).toContain(`${last.score.runs}/${last.score.wickets}`);
    const before = main.calls.length;
    await ask('score?');
    expect(main.calls.length).toBe(before);
  });
  it('still answers and refuses correctly with no AI at all', async () => {
    backup.reply = () => 500;
    expect((await ask('Who is the top scorer?')).body.answer).toContain(topScore()[0]);
    expect((await ask('what is the score')).body.answer).toContain(balls.at(-1)!.score.overs);
    expect((await ask(`how many runs has ${balls[0]!.batter.split(' ')[1]} scored?`)).body.answer).toContain(balls[0]!.batter);
    for (const q of ['who will win?', 'what is the weather', "what is Rohan's career average?", 'tell me a joke']) {
      expect((await ask(q)).body.answer).toBe(REFUSAL);
    }
  });
  it('summarises the match from the stored balls', async () => {
    main.reply = backup.reply = () => 500;
    const last = balls.at(-1)!;
    for (const q of ['Summarize the match for me', 'what has happened so far?']) {
      const { answer } = (await ask(q)).body;
      expect(answer).toContain(`${last.score.runs}/${last.score.wickets} in ${last.score.overs} overs`);
      expect(answer).toContain(topScore()[0]);
    }
    expect((await ask('What happened in the last over?')).body.answer).toMatch(/^(Over \d+, bowled by|No over has been completed)/);
  });
  it('refuses bad input', async () => {
    expect((await ask('')).status).toBe(400);
    expect((await ask('x'.repeat(301))).status).toBe(400);
  });
});
