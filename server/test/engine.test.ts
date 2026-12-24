import { describe, expect, it } from 'vitest';
import {
  applyDelivery, describeResult, formatOvers, requiredRate, runRate, startInnings, startOver,
} from '../../shared/cricket/engine.js';
import { chooseBowler, planOver, seededRng } from '../src/cricket/simulate.js';
import { TEAMS } from '../../shared/cricket/teams.js';
import type { Delivery, InningsState } from '../../shared/cricket/types.js';

const [A, B] = [TEAMS[0]!, TEAMS[1]!];
const ball = (d: Partial<Delivery> = {}): Delivery =>
  ({ bat: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0, wicket: null, ...d });
const bowled = ball({ wicket: { kind: 'bowled', out: 'striker' } });

const fresh = (target: number | null = null) =>
  startOver(startInnings(target ? 2 : 1, A, B, target), B.bowlers[0]!);
const play = (state: InningsState, ...ds: Delivery[]) => ds.reduce(applyDelivery, state);
const onStrike = (s: InningsState) => s.batters[s.striker]!.name;

/** Bowls `ds`, changing between two bowlers whenever an over ends. */
function playOvers(state: InningsState, ds: Delivery[]) {
  return ds.reduce((s, d) => {
    if (s.bowler === null) s = startOver(s, chooseBowler(s, () => 0));
    return applyDelivery(s, d);
  }, state);
}

describe('counting runs, balls and extras', () => {
  it('counts only legal balls toward the over', () => {
    const s = play(fresh(), ball({ bat: 1 }), ball({ wides: 1 }), ball({ noBalls: 1 }), ball());
    expect(s.legalBalls).toBe(2);
    expect(formatOvers(s.legalBalls)).toBe('0.2');
    expect(s.runs).toBe(3);
  });

  it('gives a wide to the team and the bowler, not the batter', () => {
    const s = play(fresh(), ball({ wides: 5 }));
    expect(s.runs).toBe(5);
    expect(s.batters[0]).toMatchObject({ runs: 0, balls: 0 });
    expect(s.bowlers[0]).toMatchObject({ runs: 5, legalBalls: 0 });
  });

  it('gives a no-ball boundary to the batter plus one extra', () => {
    const s = play(fresh(), ball({ noBalls: 1, bat: 4 }));
    expect(s.runs).toBe(5);
    expect(s.batters[0]).toMatchObject({ runs: 4, balls: 1, fours: 1 });
    expect(s.bowlers[0]!.runs).toBe(5);
    expect(s.freeHit).toBe(true);
  });

  it('does not charge byes or leg byes to the bowler', () => {
    const s = play(fresh(), ball({ byes: 4 }), ball({ legByes: 1 }));
    expect(s.runs).toBe(5);
    expect(s.legalBalls).toBe(2);
    expect(s.bowlers[0]!.runs).toBe(0);
    expect(s.extras).toMatchObject({ byes: 4, legByes: 1 });
  });

  it('records a maiden when only byes are scored', () => {
    const s = play(fresh(), ball(), ball(), ball({ byes: 1 }), ball(), ball(), ball());
    expect(s.bowlers[0]!.maidens).toBe(1);
  });

  it('does not record a maiden when a wide is bowled', () => {
    const s = play(fresh(), ball({ wides: 1 }), ...Array.from({ length: 6 }, () => ball()));
    expect(s.bowlers[0]!.maidens).toBe(0);
  });
});

describe('strike', () => {
  it('swaps on odd runs and stays on even runs', () => {
    expect(onStrike(play(fresh(), ball({ bat: 1 })))).toBe(A.players[1]);
    expect(onStrike(play(fresh(), ball({ bat: 2 })))).toBe(A.players[0]);
  });
  it('swaps at the end of an over', () => {
    expect(onStrike(play(fresh(), ...Array.from({ length: 6 }, () => ball())))).toBe(A.players[1]);
  });
  it('keeps the batter on strike after a single off the last ball', () => {
    const dots = Array.from({ length: 5 }, () => ball());
    expect(onStrike(play(fresh(), ...dots, ball({ bat: 1 })))).toBe(A.players[0]);
  });
  it('ignores the penalty run of a wide but counts what was run', () => {
    expect(onStrike(play(fresh(), ball({ wides: 1 })))).toBe(A.players[0]);
    expect(onStrike(play(fresh(), ball({ wides: 2 })))).toBe(A.players[1]);
  });
});

describe('wickets', () => {
  it('brings in the next batter and credits the bowler', () => {
    const s = play(fresh(), bowled);
    expect(s.wickets).toBe(1);
    expect(onStrike(s)).toBe(A.players[2]);
    expect(s.bowlers[0]!.wickets).toBe(1);
    expect(s.fallOfWickets[0]).toMatchObject({ wicket: 1, runs: 0, batter: A.players[0] });
  });
  it('does not credit a run-out to the bowler', () => {
    const s = play(fresh(), ball({ bat: 1, wicket: { kind: 'run out', out: 'nonStriker', fielder: 'X' } }));
    expect(s.bowlers[0]!.wickets).toBe(0);
    expect(s.batters[1]!.dismissal).toBe('run out (X)');
    expect(s.batters[0]).toMatchObject({ runs: 1, dismissal: null });
    expect(onStrike(s)).toBe(A.players[2]);
  });
  it('ends the innings at ten wickets', () => {
    const s = playOvers(fresh(), Array.from({ length: 10 }, () => bowled));
    expect(s).toMatchObject({ wickets: 10, complete: true });
    expect(s.batters).toHaveLength(11);
    expect(() => applyDelivery(s, ball())).toThrow('innings is over');
  });
  it('allows only a run-out on a no-ball or free hit', () => {
    expect(() => play(fresh(), { ...bowled, noBalls: 1 })).toThrow('run-out');
    expect(() => play(fresh(), ball({ noBalls: 1 }), bowled)).toThrow('run-out');
    // A wide in between does not use up the free hit.
    expect(() => play(fresh(), ball({ noBalls: 1 }), ball({ wides: 1 }), bowled)).toThrow('run-out');
    expect(play(fresh(), ball({ noBalls: 1 }), ball(), bowled).wickets).toBe(1);
  });
});

describe('ending an innings', () => {
  it('stops at 20 overs', () => {
    const s = playOvers(fresh(), Array.from({ length: 120 }, () => ball()));
    expect(s.complete).toBe(true);
    expect(formatOvers(s.legalBalls)).toBe('20.0');
  });
  it('stops as soon as the target is passed, even by a wide', () => {
    const s = play(fresh(3), ball({ bat: 2 }), ball({ wides: 1 }));
    expect(s).toMatchObject({ runs: 3, complete: true });
  });
});

describe('rates and results', () => {
  it('uses balls, not the 4.3 notation, for run rate', () => {
    expect(runRate(45, 27)).toBe(10);
    expect(runRate(0, 0)).toBe(0);
  });
  it('works out the required rate from balls left', () => {
    const s = play(fresh(121), ball({ bat: 1 }));
    expect(requiredRate(s)).toBe(6.05);
  });
  it('describes wins and ties', () => {
    const inn = (n: 1 | 2, runs: number, wickets = 4) =>
      ({ ...startInnings(n, n === 1 ? A : B, n === 1 ? B : A, null), runs, wickets });
    expect(describeResult(inn(1, 150), inn(2, 151, 9))).toBe(`${B.name} won by 1 wicket`);
    expect(describeResult(inn(1, 150), inn(2, 140))).toBe(`${A.name} won by 10 runs`);
    expect(describeResult(inn(1, 150), inn(2, 150))).toBe('Match tied');
  });
});

describe('500 simulated innings', () => {
  it('always add up and never break a bowling rule', () => {
    const totals: number[] = [];
    for (let seed = 1; seed <= 500; seed++) {
      const rng = seededRng(seed);
      let s = startInnings(1, A, B, null);
      while (!s.complete) {
        const { bowler, deliveries } = planOver(s, rng);
        s = startOver(s, bowler);
        s = play(s, ...deliveries);
      }
      const extras = Object.values(s.extras).reduce((a, b) => a + b, 0);
      const batRuns = s.batters.reduce((a, b) => a + b.runs, 0);
      expect(batRuns + extras).toBe(s.runs);
      expect(s.bowlers.reduce((a, b) => a + b.runs, 0)).toBe(s.runs - s.extras.byes - s.extras.legByes);
      expect(s.bowlers.reduce((a, b) => a + b.legalBalls, 0)).toBe(s.legalBalls);
      expect(s.bowlers.every((b) => b.legalBalls <= 24)).toBe(true);
      expect(s.fallOfWickets).toHaveLength(s.wickets);
      totals.push(s.runs);
    }
    const average = totals.reduce((a, b) => a + b, 0) / totals.length;
    // A believable T20 average.
    expect(average).toBeGreaterThan(140);
    expect(average).toBeLessThan(190);
  });
});
