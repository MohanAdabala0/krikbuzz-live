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
  /** The batting team's chance of winning after this ball, from 0 to 1. Worked out from the score alone. */
  winChance: number;
  at: string;
  /** null on a live ball. The line follows in its own message moments later. */
  commentary: { text: string; source: 'ai' | 'auto' } | null;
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

export type MatchEvent =
  | BallEvent | OverStartEvent | OverEndEvent | GameEndEvent | LeaderboardEvent | ChatEvent
  | CommentaryEvent | SummaryEvent;

/** First message on every connection. */
export interface HelloEvent {
  type: 'hello';
  matchId: string;
  /** A short random name for the server that answered. Shows that several share the work. */
  server: string;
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

export const BUCKETS = ['0-5', '6-10', '11+'] as const;
export type Bucket = (typeof BUCKETS)[number];

export interface LeaderboardRow {
  rank: number;
  userId: string;
  name: string;
  points: number;
  predictions: number;
  exact: number;
}

/** Sent when an over ends, after its predictions have been scored. */
export interface OverEndEvent {
  type: 'over_end';
  matchId: string;
  game: number;
  innings: 1 | 2;
  over: number;
  runs: number;
  bucket: Bucket;
}

export interface LeaderboardEvent {
  type: 'leaderboard';
  matchId: string;
  leaderboard: LeaderboardRow[];
}

export interface ChatMessage {
  id: number;
  userId: string;
  name: string;
  text: string;
  at: string;
}

export interface ChatEvent {
  type: 'chat';
  matchId: string;
  message: ChatMessage;
}

/** Arrives after its ball, because writing it must never hold the ball up. */
export interface CommentaryEvent {
  type: 'commentary';
  matchId: string;
  seq: number;
  text: string;
  source: 'ai' | 'auto';
}

export interface SummaryEvent {
  type: 'innings_summary';
  matchId: string;
  game: number;
  innings: 1 | 2;
  summary: string;
  highlights: string[];
  source: 'ai' | 'auto';
}

/** What a returning fan missed. Fetched, not sent. */
/** One finished match, as shown in the list of results. */
export interface MatchResult {
  game: number;
  result: string;
  endedAt: string;
  /** In batting order. */
  teams: { name: string; runs: number; wickets: number; overs: string }[];
}

export interface CatchUp {
  since: number;
  upTo: number;
  balls: number;
  /** Games that finished in between, newest first. Only the latest few are named. */
  results: { latest: string[]; total: number };
  /** What was added in the game being played now. */
  innings: {
    team: string; runs: number; wickets: number; fours: number; sixes: number; out: string[];
    score: string; overs: string;
  }[];
}
