import type { FastifyBaseLogger } from 'fastify';
import type pg from 'pg';
import { applyDelivery, BALLS_PER_OVER, describeResult, startOver } from '../../../shared/cricket/engine.js';
import { planOver, type Rng, secureRng } from '../cricket/simulate.js';
import type { Delivery, InningsState } from '../../../shared/cricket/types.js';
import { type Db, inTransaction } from '../db/pool.js';
import { bucketFor, leaderboard, scoreOver, voidUnplayed } from '../predictions/predictions.js';
import type { BallEvent } from '../../../shared/events.js';
import type { Bus } from '../realtime/bus.js';
import { currentInnings, type GameState, startSecondInnings, withInnings } from '../../../shared/cricket/game.js';
import {
  ballsOfGame, type BallRow, claimSeq, createGame, type GameRow, getMatch, insertBall, LostLeadership,
  rebuildGame, recentGames, rowToEvent, startGame,
} from './repo.js';

const RETRY_MS = 1_000;
/** Pause between balls when an admin asks for some early. */
const HURRY_MS = 300;
/** A server silent for this long loses the match to another one. */
const FROZEN_SECONDS = 10;

/** Told about the match as it happens. Used for commentary, which must never slow a ball down. */
export interface MatchObserver {
  /** The balls of an over, before they are bowled. They must stay secret until then. */
  overPlanned(balls: readonly BallEvent[]): void;
  ballBowled(ball: BallEvent): void;
  inningsEnded(game: GameRow, innings: InningsState, first: InningsState): void;
}

const SILENT: MatchObserver = { overPlanned() {}, ballBowled() {}, inningsEnded() {} };

/** Describes one ball as a database row, given the innings just before and just after it. */
function toRow(game: GameRow, seq: number, before: InningsState, after: InningsState, d: Delivery): BallRow {
  return {
    match_id: game.match_id, seq, game_id: game.id, innings: after.number,
    over_no: Math.floor(before.legalBalls / BALLS_PER_OVER) + 1,
    ball_no: (before.legalBalls % BALLS_PER_OVER) + 1,
    bowler: before.bowler!,
    striker: before.batters[before.striker]!.name,
    non_striker: before.batters[before.nonStriker]!.name,
    bat: d.bat, wides: d.wides, no_balls: d.noBalls, byes: d.byes, leg_byes: d.legByes,
    wicket_kind: d.wicket?.kind ?? null, wicket_out: d.wicket?.out ?? null,
    fielder: d.wicket?.fielder ?? null,
    runs_after: after.runs, wickets_after: after.wickets, legal_after: after.legalBalls,
    target: after.target, bowled_at: new Date(),
  };
}

interface Position {
  game: GameRow;
  state: GameState;
  lastSeq: number;
  /** Balls of the current over that are decided but not yet bowled. Never leaves this process. */
  plan: Delivery[];
}

/**
 * Bowls the demo match, one ball at a time, forever.
 *
 * Several servers may run this class, but only the one holding a Postgres
 * advisory lock bowls. If it dies, Postgres drops the lock and another takes over.
 */
export class MatchRunner {
  private position: Position | null = null;
  private lock: pg.PoolClient | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private stopped = false;
  private hurry = 0;

  constructor(
    private readonly db: Db,
    private readonly bus: Bus,
    private readonly log: FastifyBaseLogger,
    private readonly matchId: string,
    private readonly intervalMs: number,
    private readonly observer: MatchObserver = SILENT,
    private readonly rng: Rng = secureRng,
  ) {}

  start(): void {
    this.bus.subscribe((m) => {
      if (m.kind !== 'bowl-now' || m.matchId !== this.matchId || !this.lock) return;
      // Capped, so repeated requests cannot fast-forward the match.
      this.hurry = Math.min(BALLS_PER_OVER, this.hurry + m.balls);
      if (this.timer) this.schedule(0);
    });
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
    await this.releaseLock();
  }

  private schedule(delayMs: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.running = this.tick();
    }, delayMs);
  }

  private async tick(): Promise<void> {
    const startedAt = Date.now();
    try {
      if (!(await this.holdLock())) return this.schedule(RETRY_MS);
      this.position ??= await this.load();
      await this.bowl();
      const hurrying = this.hurry > 0;
      if (hurrying) this.hurry -= 1;
      // Measure from when this ball started, so slow saves do not add up into drift.
      const gap = hurrying && this.hurry > 0 ? HURRY_MS : this.intervalMs;
      this.schedule(Math.max(0, gap - (Date.now() - startedAt)));
    } catch (error) {
      // The database is the truth. After any failure, forget memory and read it again.
      this.position = null;
      if (error instanceof LostLeadership) await this.releaseLock();
      this.log.error({ err: error }, 'ball failed, retrying from the saved state');
      this.schedule(Math.min(RETRY_MS, this.intervalMs));
    }
  }

  private async holdLock(): Promise<boolean> {
    if (this.lock) {
      const held = this.lock;
      // Tells Postgres that we are alive, and finds out if the lock is gone. The ball does not wait for
      // the answer: if another server has taken over, saving the ball fails, because its number is taken.
      held.query('SELECT 1').catch((err: unknown) => this.lostLock(held, err));
      return true;
    }
    const client = await this.db.connect();
    try {
      const { rows } = await client.query<{ ok: boolean }>(
        'SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [`runner:${this.matchId}`]);
      if (!rows[0]?.ok) {
        client.release();
        return false;
      }
      // A frozen computer does not hang up, so without this it would keep the lock, and the match would stop.
      const patience = Math.max(FROZEN_SECONDS * 1_000, 4 * this.intervalMs);
      await client.query(`SET idle_session_timeout = ${patience}`);
    } catch (error) {
      // Give the connection back whatever happens. There are only a few.
      client.release(true);
      throw error;
    }
    client.on('error', (err) => this.lostLock(client, err));
    this.lock = client;
    this.log.info({ matchId: this.matchId }, 'this server now runs the match');
    return true;
  }

  /** The connection dropped, and the lock went with it. */
  private lostLock(client: pg.PoolClient, err: unknown): void {
    if (this.lock !== client) return;
    this.log.warn({ err }, 'lost the lock on the match');
    this.position = null;
    void this.releaseLock();
  }

  private async releaseLock(): Promise<void> {
    const client = this.lock;
    this.lock = null;
    // Closing the connection is the one sure way to give up its locks.
    client?.release(true);
  }

  /** Picks up exactly where the last saved ball left off. */
  private async load(): Promise<Position> {
    return inTransaction(this.db, async (tx) => {
      const match = await getMatch(tx, this.matchId);
      if (!match) throw new Error(`Match ${this.matchId} does not exist`);
      const [latest] = await recentGames(tx, this.matchId, 1);
      const game = latest && latest.result === null
        ? latest
        : await createGame(tx, this.matchId, latest ?? null, match.last_seq + 1);
      const state = rebuildGame(game, await ballsOfGame(tx, game.id));
      return { game, state, lastSeq: match.last_seq, plan: [] };
    });
  }

  private async bowl(): Promise<void> {
    const p = this.position!;
    if (currentInnings(p.state).complete) p.state = startSecondInnings(p.state);
    if (p.plan.length === 0) await this.beginOver(p);

    const before = currentInnings(p.state);
    const delivery = p.plan[0]!;
    const after = applyDelivery(before, delivery);
    const state = withInnings(p.state, after);
    const result = after.complete && after.number === 2 ? describeResult(state.first, after) : null;

    const row = toRow(p.game, p.lastSeq + 1, before, after, delivery);

    // An innings can also end mid-over. That over still counts, with the runs it had.
    const overEnded = after.bowler === null || after.complete;
    let scored = 0;

    // The ball, the points it decides and any new game are saved together or not at all.
    const nextGame = await inTransaction(this.db, async (tx) => {
      await claimSeq(tx, this.matchId, p.lastSeq);
      await insertBall(tx, row);
      if (overEnded) scored = await scoreOver(tx, p.game.id, after.number, row.over_no, after.overRuns);
      if (after.complete) await voidUnplayed(tx, p.game.id, after.number);
      if (result === null) return null;
      await tx.query('UPDATE games SET result = $2, ended_at = now() WHERE id = $1', [p.game.id, result]);
      return createGame(tx, this.matchId, p.game, row.seq + 1);
    });

    // Only now, with the ball safely stored, does anyone get to see it.
    const event = rowToEvent(row, p.game);
    this.bus.publish({ kind: 'event', event });
    this.observer.ballBowled(event);
    if (after.complete) this.observer.inningsEnded(p.game, after, state.first);
    p.lastSeq = row.seq;
    p.plan.shift();
    p.state = state;
    if (overEnded) {
      this.bus.publish({
        kind: 'event',
        event: {
          type: 'over_end', matchId: this.matchId, game: p.game.number, innings: after.number,
          over: row.over_no, runs: after.overRuns, bucket: bucketFor(after.overRuns),
        },
      });
      if (scored > 0) this.announceLeaderboard();
    }
    if (nextGame && result !== null) {
      this.bus.publish({
        kind: 'event',
        event: { type: 'game_end', matchId: this.matchId, game: p.game.number, result },
      });
      p.game = nextGame;
      p.state = startGame(nextGame);
      p.plan = [];
    }
  }

  /** Runs on the side: a slow leaderboard must not delay the next ball. */
  private announceLeaderboard(): void {
    leaderboard(this.db, this.matchId).then(
      (rows) => this.bus.publish({
        kind: 'event', event: { type: 'leaderboard', matchId: this.matchId, leaderboard: rows },
      }),
      (err: unknown) => this.log.warn({ err }, 'could not announce the leaderboard'));
  }

  /** Locks predictions first, and only then decides what happens in the over. */
  private async beginOver(p: Position): Promise<void> {
    const innings = currentInnings(p.state);
    const over = Math.floor(innings.legalBalls / BALLS_PER_OVER) + 1;
    // The lock only ever moves forward, so a confused server cannot reopen an old over.
    await this.db.query(
      `UPDATE games SET locked_innings = $2, locked_over = $3
       WHERE id = $1 AND (locked_innings, locked_over) < ($2::smallint, $3::smallint)`,
      [p.game.id, innings.number, over]);

    const planned = planOver(innings, this.rng);
    p.plan = planned.deliveries;
    // After a restart mid-over the bowler is already on, and fans know about the over.
    const resumed = innings.bowler !== null;
    let s = resumed ? innings : startOver(innings, planned.bowler);
    p.state = withInnings(p.state, s);
    this.observer.overPlanned(planned.deliveries.map((d, i) => {
      const before = s;
      s = applyDelivery(before, d);
      return rowToEvent(toRow(p.game, p.lastSeq + 1 + i, before, s, d), p.game);
    }));
    if (resumed) return;
    this.bus.publish({
      kind: 'event',
      event: {
        type: 'over_start', matchId: this.matchId, game: p.game.number,
        innings: innings.number, over, bowler: planned.bowler,
      },
    });
  }
}
