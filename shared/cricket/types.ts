/** How a batter can get out in our simulator. */
export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'stumped' | 'run out';

export interface Wicket {
  kind: WicketKind;
  /** Either batter can be run out. Every other dismissal is the striker's. */
  out: 'striker' | 'nonStriker';
  fielder?: string;
}

/**
 * What physically happened on one ball. This is the only input to scoring:
 * every total in the app is worked out from a list of these.
 */
export interface Delivery {
  /** Runs credited to the batter. */
  bat: number;
  /** Whole wide penalty including anything run: 1 for a plain wide, 5 if it reaches the rope. */
  wides: number;
  /** 1 for a no-ball, otherwise 0. */
  noBalls: number;
  byes: number;
  legByes: number;
  wicket: Wicket | null;
}

export interface Team {
  name: string;
  short: string;
  /** Eleven names in batting order. */
  players: readonly string[];
  /** The wicketkeeper, the only player who can make a stumping. */
  keeper: string;
  /** Names from `players` who bowl. */
  bowlers: readonly string[];
}

export interface BatterLine {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  /** null while batting, otherwise how they got out. */
  dismissal: string | null;
}

export interface BowlerLine {
  name: string;
  legalBalls: number;
  maidens: number;
  runs: number;
  wickets: number;
}

export interface FallOfWicket {
  wicket: number;
  runs: number;
  legalBalls: number;
  batter: string;
}

export interface InningsState {
  number: 1 | 2;
  batting: Team;
  bowling: Team;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: { wides: number; noBalls: number; byes: number; legByes: number };
  batters: BatterLine[];
  bowlers: BowlerLine[];
  fallOfWickets: FallOfWicket[];
  /** Indexes into `batters`. */
  striker: number;
  nonStriker: number;
  /** null between overs, until the next bowler is chosen. */
  bowler: string | null;
  previousBowler: string | null;
  /** Runs charged to the current bowler in this over, used to spot maidens. */
  overConceded: number;
  /** All runs in the current over, extras included. Predictions are scored on this. */
  overRuns: number;
  /** Set by a no-ball: on the next legal ball the only dismissal is a run-out. */
  freeHit: boolean;
  /** Runs needed to win. Only the second innings has one. */
  target: number | null;
  complete: boolean;
}
