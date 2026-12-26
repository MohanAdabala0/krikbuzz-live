import { formatOvers } from '../../../shared/cricket/engine.js';
import type { BallEvent, MatchResult } from '../../../shared/events.js';
import type { Db } from '../db/pool.js';
import { ballsOfGame, type GameRow, rowToEvent, teamByShort } from './repo.js';

const SHOWN = 5;
/** Details stay open a little longer than the list, for a fan who is still choosing when a match ends. */
const OPENABLE = 10;

/** The latest finished matches, newest first. The last ball of each innings already holds its score. */
export async function latestResults(db: Db, matchId: string): Promise<MatchResult[]> {
  const { rows } = await db.query<GameRow & {
    ended_at: Date; innings: 1 | 2; runs_after: number; wickets_after: number; legal_after: number;
  }>(
    `SELECT g.*, i.innings, b.runs_after, b.wickets_after, b.legal_after
     FROM (SELECT * FROM games WHERE match_id = $1 AND ended_at IS NOT NULL ORDER BY number DESC LIMIT $2) g
     CROSS JOIN (VALUES (1), (2)) AS i (innings)
     JOIN LATERAL (
       SELECT * FROM balls WHERE game_id = g.id AND innings = i.innings ORDER BY seq DESC LIMIT 1
     ) b ON true
     ORDER BY g.number DESC, i.innings`, [matchId, SHOWN]);
  return [...Map.groupBy(rows, (r) => r.number).values()].map((innings) => {
    const game = innings[0]!;
    return {
      game: game.number, result: game.result!, endedAt: game.ended_at.toISOString(),
      teams: innings.map((r) => ({
        name: teamByShort(r.innings === 1 ? game.first_batting : game.second_batting).name,
        runs: r.runs_after, wickets: r.wickets_after, overs: formatOvers(r.legal_after),
      })),
    };
  });
}

/** Every ball of one recently finished match, or null if there is no such match. */
export async function ballsOfFinished(db: Db, matchId: string, number: number): Promise<BallEvent[] | null> {
  const { rows } = await db.query<GameRow>(
    `SELECT * FROM games WHERE match_id = $1 AND number = $2 AND ended_at IS NOT NULL
       AND number >= (SELECT max(number) FROM games WHERE match_id = $1) - $3::int`, [matchId, number, OPENABLE]);
  const game = rows[0];
  return game ? (await ballsOfGame(db, game.id)).map((row) => rowToEvent(row, game)) : null;
}
