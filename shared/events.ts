/** Everything the server sends over the WebSocket. The web app imports these too. */

export interface Score {
  runs: number;
  wickets: number;
  /** Cricket notation: "4.3" is four overs and three balls. */
  overs: string;
  legalBalls: number;
  runRate: number;
  target: number | null;
  requiredRate: number | null;
}

export interface BallEvent {
  type: 'ball';
  matchId: string;
  seq: number;
  game: number;
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  /** Counted from 1. */
  over: number;
  /** Which legal ball of the over this is. A wide or no-ball shares its number with the re-bowl. */
  ball: number;
  isLegal: boolean;
  batter: string;
  nonStriker: string;
  bowler: string;
  /** Everything scored off this ball. */
  runs: number;
  batRuns: number;
  extras: { wides: number; noBalls: number; byes: number; legByes: number };
  wicket: { kind: string; player: string; fielder: string | null } | null;
  /** The score after this ball. */
  score: Score;
  at: string;
}

export interface OverStartEvent {
  type: 'over_start';
  matchId: string;
  game: number;
  innings: 1 | 2;
  over: number;
  bowler: string;
}

export interface GameEndEvent {
  type: 'game_end';
  matchId: string;
  game: number;
  result: string;
}

export type MatchEvent = BallEvent | OverStartEvent | GameEndEvent;

/** First message on every connection. */
export interface HelloEvent {
  type: 'hello';
  matchId: string;
  lastSeq: number;
  /** The oldest ball that can still be replayed. */
  oldestSeq: number;
  /** True when the client asked for balls older than that. */
  truncated: boolean;
}

export interface PresenceEvent {
  type: 'presence';
  matchId: string;
  online: number;
}
