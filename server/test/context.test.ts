import { describe, expect, it } from 'vitest';
import type { BallEvent } from '../../shared/events.js';
import { matchNotes, partnerships, situation } from '../../shared/cricket/context.js';
import { applyDelivery, formatOvers, isLegal, startInnings, startOver, totalRuns } from '../../shared/cricket/engine.js';
import { TEAMS } from '../../shared/cricket/teams.js';
import type { Delivery, InningsState } from '../../shared/cricket/types.js';
import { problemWithLine } from '../src/ai/grounding.js';
import { planOver, seededRng } from '../src/cricket/simulate.js';

const [home, away] = [TEAMS[0]!, TEAMS[1]!];

/** Bowls a ball and describes it the way the server does. */
function bowl(s: InningsState, d: Delivery, seq: number): [InningsState, BallEvent] {
  const after = applyDelivery(s, d);
  const [batter, nonStriker] = [s.batters[s.striker]!.name, s.batters[s.nonStriker]!.name];
  return [after, {
    type: 'ball', matchId: 'demo', seq, game: 1, innings: s.number, battingTeam: s.batting.name, bowlingTeam: s.bowling.name,
    over: Math.floor(s.legalBalls / 6) + 1, ball: (s.legalBalls % 6) + 1, isLegal: isLegal(d),
    batter, nonStriker, bowler: s.bowler!, runs: totalRuns(d), batRuns: d.bat,
    extras: { wides: d.wides, noBalls: d.noBalls, byes: d.byes, legByes: d.legByes },
    wicket: d.wicket && { kind: d.wicket.kind, player: d.wicket.out === 'striker' ? batter : nonStriker, fielder: d.wicket.fielder ?? null },
    score: { runs: after.runs, wickets: after.wickets, overs: formatOvers(after.legalBalls), legalBalls: after.legalBalls, runRate: 0, target: s.target, requiredRate: null },
    winChance: 0.5, at: '', commentary: null,
  }];
}

/** Plays the given balls from the start of an innings. 'w' is a wicket, 'wd' a wide, 'lb' a leg bye. */
function play(script: string, target: number | null = null): BallEvent[] {
  let s = startInnings(target === null ? 1 : 2, home, away, target);
  return script.split(' ').map((what, i) => {
    const d: Delivery = { bat: Number(what) || 0, wides: 0, noBalls: 0, byes: 0, legByes: 0, wicket: null };
    if (what === 'w') d.wicket = { kind: 'bowled', out: 'striker' };
    if (what === 'wd') d.wides = 1;
    if (what === 'lb') d.legByes = 1;
    if (s.bowler === null) s = startOver(s, away.bowlers[Math.floor(s.legalBalls / 6) % away.bowlers.length]!);
    const [after, ball] = bowl(s, d, i + 1);
    s = after;
    return ball;
  });
}

describe('partnerships', () => {
  it('gives extras to the pair but to neither batter, and does not count a wide as a ball', () => {
    const [stand] = partnerships(play('4 wd lb 2'));
    expect(stand).toEqual({
      wicket: 1, runs: 8, balls: 3, unbroken: true,
      batters: [{ name: home.players[0], runs: 4, balls: 2 }, { name: home.players[1], runs: 2, balls: 1 }],
    });
  });
  it('starts a new pair after each wicket', () => {
    const stands = partnerships(play('4 w 6 w'));
    expect(stands.map((s) => [s.wicket, s.runs, s.balls, s.unbroken])).toEqual([[1, 4, 2, false], [2, 6, 2, false]]);
    expect(stands[1]!.batters.map((b) => b.name)).toEqual([home.players[2], home.players[1]]);
  });
  it('adds up to the scorecard in 200 simulated innings', () => {
    const rng = seededRng(11);
    for (let n = 0; n < 200; n++) {
      let s = startInnings(1, home, away, null);
      const balls: BallEvent[] = [];
      while (!s.complete) {
        const over = planOver(s, rng);
        s = startOver(s, over.bowler);
        for (const d of over.deliveries) {
          const [after, ball] = bowl(s, d, balls.length + 1);
          s = after;
          balls.push(ball);
          // The app must accept its own template sentences, whatever happens in a match.
          for (const note of matchNotes(balls)) {
            if (problemWithLine(note, ball, note) !== null) throw new Error(`${problemWithLine(note, ball, note)}: ${note}`);
          }
        }
      }
      const stands = partnerships(balls);
      expect(stands.reduce((sum, p) => sum + p.runs, 0)).toBe(s.runs);
      for (const line of s.batters) {
        const mine = stands.flatMap((p) => p.batters).filter((b) => b.name === line.name);
        expect(mine.reduce((sum, b) => sum + b.runs, 0)).toBe(line.runs);
        expect(mine.reduce((sum, b) => sum + b.balls, 0)).toBe(line.balls);
      }
    }
  });
});

describe('match notes', () => {
  it('has nothing to say on the first ball', () => expect(matchNotes(play('0'))).toEqual([]));
  it('spots quick wickets, a broken partnership and what the batter made', () => {
    expect(matchNotes(play('4 4 6 6 w w'))).toContain('That is 2 wickets in the last 2 balls.');
    expect(matchNotes(play('4 4 6 6 w'))).toEqual([
      'It ends a partnership of 20 off 5 balls.', `${home.players[0]} made 20 off 5 balls.`,
    ]);
  });
  it('announces a fifty once, on the ball that brings it up', () => {
    // The openers swap ends between overs, so the first one bats in overs 1 and 3.
    const balls = play('6 6 6 6 6 6 0 0 0 0 0 0 6 6 6 4');
    const said = balls.map((_, i) => matchNotes(balls.slice(0, i + 1), 9).some((n) => n.includes('reaches 50')));
    expect(said.indexOf(true)).toBe(14);
    expect(said.lastIndexOf(true)).toBe(14);
  });
  it('knows a chase: what is needed, a win, a tie and a defeat', () => {
    expect(matchNotes(play('4 2', 20))[0]).toBe(`${home.name} need 14 from 118 balls.`);
    expect(matchNotes(play('4 6', 10))[0]).toBe(`${home.name} win the match with 118 balls to spare.`);
    const noRuns = Array(120).fill('0').join(' ');
    expect(matchNotes(play(noRuns, 10))[0]).toBe(`${away.name} win the match by 9 runs.`);
    expect(matchNotes(play(noRuns, 1))[0]).toBe('The scores are level, so the match is tied.');
    expect(matchNotes(play(noRuns))[0]).toBe(`${home.name} finish on 0/0, so ${away.name} need 1 to win.`);
  });
  it('never reads past the ball it is about', () => {
    const balls = play('4 0 6 w 1 4');
    expect(matchNotes(balls.slice(0, 2))).toEqual(matchNotes(play('4 0')));
  });
  it('words the situation from the win chance', () => {
    const [b] = play('0');
    expect([0.9, 0.7, 0.5, 0.3, 0.1].map((winChance) => situation({ ...b!, winChance }))).toEqual([
      `${home.name} are cruising`, `${home.name} are on top`, 'evenly balanced', `${home.name} are under pressure`, `${home.name} are in deep trouble`,
    ]);
  });
});
