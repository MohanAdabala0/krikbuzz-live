/**
 * How often each kind of ball happens in our matches. The simulator draws from
 * these odds and the win chance is worked out from them, so the two agree.
 */
export type Odds<T> = readonly (readonly [T, number])[];

export interface Situation {
  /** Overs already completed. */
  over: number;
  /** True when a bowler is batting. They score less and get out more. */
  tail: boolean;
}

const isDeath = (s: Situation) => s.over >= 16;
/** More risk early and late: more boundaries. */
const attack = (s: Situation) => (isDeath(s) ? 1.5 : s.over < 6 ? 1.2 : 1);

export type BallKind = 'wide' | 'noBall' | 'bye' | 'legBye' | 'wicket' | 'runs';
export const ballKinds = (s: Situation): Odds<BallKind> => [
  ['wide', 3.5], ['noBall', 0.7], ['bye', 0.7], ['legBye', 1.6],
  ['wicket', (s.tail ? 9 : 4.4) * (isDeath(s) ? 1.5 : 1)],
  ['runs', 89],
];
export const batRuns = (s: Situation): Odds<number> => [
  [0, s.tail ? 48 : 34], [1, 37], [2, 7.5], [3, 0.5],
  [4, (s.tail ? 6 : 12) * attack(s)], [6, (s.tail ? 2.5 : 5.5) * attack(s)],
];
export const WIDES: Odds<number> = [[1, 92], [2, 5], [5, 3]];
export const BYES: Odds<number> = [[1, 80], [4, 20]];
export const LEG_BYES: Odds<number> = [[1, 85], [2, 10], [4, 5]];
