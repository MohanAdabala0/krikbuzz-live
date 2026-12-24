import type { BallEvent } from '../../../shared/events.js';
import {
  applyDelivery, formatOvers, isLegal, MAX_LEGAL_BALLS, runRate, startInnings, startOver, totalRuns,
} from '../cricket/engine.js';
import { TEAMS } from '../cricket/teams.js';
import type { Delivery, InningsState, Team, WicketKind } from '../cricket/types.js';
import type { Db, Tx } from '../db/pool.js';

export interface GameRow {
  id: number;
  match_id: string;
  number: number;
  first_batting: string;
  second_batting: string;
  first_seq: number;
  locked_innings: number;
  locked_over: number;
  result: string | null;
}

export interface BallRow {
  match_id: string; seq: number; game_id: number; innings: 1 | 2;
  over_no: number; ball_no: number;
  bowler: string; striker: string; non_striker: string;
  bat: number; wides: number; no_balls: number; byes: number; leg_byes: number;
  wicket_kind: WicketKind | null; wicket_out: 'striker' | 'nonStriker' | null; fielder: string | null;
  runs_after: number; wickets_after: number; legal_after: number; target: number | null;
  bowled_at: Date;
}

const BALL_COLUMNS = [
  'match_id', 'seq', 'game_id', 'innings', 'over_no', 'ball_no', 'bowler', 'striker', 'non_striker',
  'bat', 'wides', 'no_balls', 'byes', 'leg_byes', 'wicket_kind', 'wicket_out', 'fielder',
  'runs_after', 'wickets_after', 'legal_after', 'target', 'bowled_at',
] as const satisfies readonly (keyof BallRow)[];

const INSERT_BALL = `INSERT INTO balls (${BALL_COLUMNS.join(', ')})
  VALUES (${BALL_COLUMNS.map((_, i) => `$${i + 1}`).join(', ')})`;

export function teamByShort(short: string): Team {
  const team = TEAMS.find((t) => t.short === short);
  if (!team) throw new Error(`Unknown team ${short}`);
  return team;
}

export const rowToDelivery = (r: BallRow): Delivery => ({
  bat: r.bat, wides: r.wides, noBalls: r.no_balls, byes: r.byes, legByes: r.leg_byes,
  wicket: r.wicket_kind && r.wicket_out
    ? { kind: r.wicket_kind, out: r.wicket_out, ...(r.fielder ? { fielder: r.fielder } : {}) }
    : null,
});

/**
 * The one place a stored ball becomes a message. Live balls and replayed
 * balls both pass through here, so a fan who reconnects sees identical data.
 */
export function rowToEvent(r: BallRow, game: GameRow): BallEvent {
  const d = rowToDelivery(r);
  const [batting, bowling] = r.innings === 1
    ? [game.first_batting, game.second_batting]
    : [game.second_batting, game.first_batting];
  const ballsLeft = MAX_LEGAL_BALLS - r.legal_after;
  const chasing = r.target !== null && r.runs_after < r.target && r.wickets_after < 10 && ballsLeft > 0;
  return {
    type: 'ball', matchId: r.match_id, seq: r.seq, game: game.number, innings: r.innings,
    battingTeam: teamByShort(batting).name, bowlingTeam: teamByShort(bowling).name,
    over: r.over_no, ball: r.ball_no, isLegal: isLegal(d),
    batter: r.striker, nonStriker: r.non_striker, bowler: r.bowler,
    runs: totalRuns(d), batRuns: d.bat,
    extras: { wides: d.wides, noBalls: d.noBalls, byes: d.byes, legByes: d.legByes },
    wicket: d.wicket && {
      kind: d.wicket.kind,
      player: d.wicket.out === 'striker' ? r.striker : r.non_striker,
      fielder: d.wicket.fielder ?? null,
    },
    score: {
      runs: r.runs_after, wickets: r.wickets_after,
      overs: formatOvers(r.legal_after), legalBalls: r.legal_after,
      runRate: runRate(r.runs_after, r.legal_after),
      target: r.target,
      requiredRate: chasing ? runRate(r.target! - r.runs_after, ballsLeft) : null,
    },
    at: r.bowled_at.toISOString(),
  };
}

/** Both innings of one game, rebuilt from nothing but its saved balls. */
export interface GameState {
  first: InningsState;
  second: InningsState | null;
}

export function startGame(game: GameRow): GameState {
  return {
    first: startInnings(1, teamByShort(game.first_batting), teamByShort(game.second_batting), null),
    second: null,
  };
}

export const currentInnings = (g: GameState): InningsState => g.second ?? g.first;

export const startSecondInnings = (g: GameState): GameState => ({
  ...g, second: startInnings(2, g.first.bowling, g.first.batting, g.first.runs + 1),
});

export const withInnings = (g: GameState, s: InningsState): GameState =>
  s.number === 1 ? { ...g, first: s } : { ...g, second: s };

export function rebuildGame(game: GameRow, balls: readonly BallRow[]): GameState {
  let g = startGame(game);
  for (const row of balls) {
    if (row.innings === 2 && !g.second) g = startSecondInnings(g);
    let s = currentInnings(g);
    if (s.bowler === null) s = startOver(s, row.bowler);
    g = withInnings(g, applyDelivery(s, rowToDelivery(row)));
  }
  return g;
}

export async function getMatch(db: Db | Tx, matchId: string) {
  const { rows } = await db.query<{ id: string; title: string; last_seq: number }>(
    'SELECT id, title, last_seq FROM matches WHERE id = $1', [matchId]);
  return rows[0] ?? null;
}

export async function listMatches(db: Db) {
  const { rows } = await db.query<{ id: string; title: string; last_seq: number }>(
    'SELECT id, title, last_seq FROM matches ORDER BY id');
  return rows;
}

/** Newest first. The first row is the game being played now. */
export async function recentGames(db: Db | Tx, matchId: string, limit: number): Promise<GameRow[]> {
  const { rows } = await db.query<GameRow>(
    'SELECT * FROM games WHERE match_id = $1 ORDER BY number DESC LIMIT $2', [matchId, limit]);
  return rows;
}

export async function ballsOfGame(db: Db | Tx, gameId: number): Promise<BallRow[]> {
  const { rows } = await db.query<BallRow>('SELECT * FROM balls WHERE game_id = $1 ORDER BY seq', [gameId]);
  return rows;
}

/** How many games a reconnecting fan can catch up on: this one and the one before. */
export const REPLAY_GAMES = 2;

/** Every ball after `since` that is still in the replay window, oldest first. */
export async function ballsSince(db: Db, matchId: string, since: number) {
  const games = await recentGames(db, matchId, REPLAY_GAMES);
  const oldestSeq = games.at(-1)?.first_seq ?? 1;
  const byId = new Map(games.map((g) => [g.id, g]));
  const { rows } = await db.query<BallRow>(
    `SELECT * FROM balls WHERE match_id = $1 AND seq > $2 AND game_id = ANY($3::bigint[]) ORDER BY seq`,
    [matchId, since, [...byId.keys()]]);
  return {
    balls: rows.map((r) => rowToEvent(r, byId.get(r.game_id)!)),
    oldestSeq,
    truncated: since < oldestSeq - 1,
  };
}

export async function createGame(tx: Tx, matchId: string, previous: GameRow | null, firstSeq: number) {
  // Rotate through the fixtures so neighbouring games differ.
  const number = (previous?.number ?? 0) + 1;
  const home = TEAMS[number % TEAMS.length]!;
  const away = TEAMS[(number + 1 + (Math.floor(number / TEAMS.length) % (TEAMS.length - 1))) % TEAMS.length]!;
  const { rows } = await tx.query<GameRow>(
    `INSERT INTO games (match_id, number, first_batting, second_batting, first_seq)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [matchId, number, home.short, away.short, firstSeq]);
  return rows[0]!;
}

export class LostLeadership extends Error {}

/**
 * Takes the next sequence number, but only if nobody else has bowled since we
 * last looked. If two servers ever both believe they run the match, exactly
 * one of them succeeds here.
 */
export async function claimSeq(tx: Tx, matchId: string, expectedLast: number): Promise<number> {
  const { rowCount } = await tx.query(
    'UPDATE matches SET last_seq = last_seq + 1 WHERE id = $1 AND last_seq = $2', [matchId, expectedLast]);
  if (rowCount !== 1) throw new LostLeadership('Another server is running this match');
  return expectedLast + 1;
}

export const insertBall = (tx: Tx, row: BallRow) =>
  tx.query(INSERT_BALL, BALL_COLUMNS.map((c) => row[c]));
