import type { BatterLine, BowlerLine, Delivery, InningsState, Team } from './types.js';

export const BALLS_PER_OVER = 6;
export const OVERS_PER_INNINGS = 20;
export const MAX_LEGAL_BALLS = BALLS_PER_OVER * OVERS_PER_INNINGS;
export const MAX_WICKETS = 10;
export const MAX_OVERS_PER_BOWLER = 4;

const newBatter = (name: string): BatterLine => ({
  name, runs: 0, balls: 0, fours: 0, sixes: 0, dismissal: null,
});

function playerAt(team: Team, index: number): string {
  const name = team.players[index];
  if (name === undefined) throw new Error(`${team.name} has no player ${index + 1}`);
  return name;
}

export function startInnings(
  number: 1 | 2, batting: Team, bowling: Team, target: number | null,
): InningsState {
  return {
    number, batting, bowling, target,
    runs: 0, wickets: 0, legalBalls: 0,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    batters: [newBatter(playerAt(batting, 0)), newBatter(playerAt(batting, 1))],
    bowlers: [], fallOfWickets: [],
    striker: 0, nonStriker: 1,
    bowler: null, previousBowler: null,
    overConceded: 0, overRuns: 0, freeHit: false, complete: false,
  };
}

/** Puts a bowler on for the next over, enforcing the two bowling rules. */
export function startOver(state: InningsState, bowler: string): InningsState {
  if (state.complete) throw new Error('The innings is over');
  if (state.bowler !== null) throw new Error('An over is already in progress');
  if (!state.bowling.bowlers.includes(bowler)) throw new Error(`${bowler} does not bowl`);
  if (bowler === state.previousBowler) throw new Error(`${bowler} bowled the previous over`);

  const line = state.bowlers.find((b) => b.name === bowler);
  if (line && line.legalBalls >= MAX_OVERS_PER_BOWLER * BALLS_PER_OVER) {
    throw new Error(`${bowler} has already bowled ${MAX_OVERS_PER_BOWLER} overs`);
  }
  const bowlers = line
    ? state.bowlers
    : [...state.bowlers, { name: bowler, legalBalls: 0, maidens: 0, runs: 0, wickets: 0 }];
  return { ...state, bowlers, bowler, overConceded: 0, overRuns: 0 };
}

export const isLegal = (d: Delivery): boolean => d.wides === 0 && d.noBalls === 0;

export const totalRuns = (d: Delivery): number =>
  d.bat + d.wides + d.noBalls + d.byes + d.legByes;

/** Rejects balls that cannot happen, so a simulator bug can never corrupt a score. */
export function assertValid(d: Delivery, freeHit: boolean): void {
  const counts = [d.bat, d.wides, d.noBalls, d.byes, d.legByes];
  if (counts.some((n) => !Number.isInteger(n) || n < 0)) throw new Error('Runs must be whole numbers');
  if (d.noBalls > 1) throw new Error('A no-ball is worth exactly one run');
  if (d.wides > 0 && (d.bat || d.noBalls || d.byes || d.legByes)) {
    throw new Error('Every run off a wide is a wide');
  }
  if (d.byes > 0 && d.legByes > 0) throw new Error('A ball cannot be both a bye and a leg bye');
  if (d.bat > 0 && (d.byes || d.legByes)) throw new Error('Byes mean the bat was not used');

  const w = d.wicket;
  if (!w) return;
  if (w.kind !== 'run out' && w.out !== 'striker') throw new Error(`Only the striker can be ${w.kind}`);
  if (d.wides > 0 && w.kind !== 'run out' && w.kind !== 'stumped') {
    throw new Error(`Nobody can be ${w.kind} off a wide`);
  }
  if ((d.noBalls > 0 || freeHit) && w.kind !== 'run out') {
    throw new Error('Only a run-out counts off a no-ball or free hit');
  }
  if (w.kind !== 'run out' && totalRuns(d) - d.wides > 0) {
    throw new Error(`No runs are scored when a batter is ${w.kind}`);
  }
}

function describeDismissal(d: Delivery, bowler: string): string {
  const { kind, fielder } = d.wicket!;
  if (kind === 'bowled') return `b ${bowler}`;
  if (kind === 'lbw') return `lbw b ${bowler}`;
  if (kind === 'caught') return `c ${fielder} b ${bowler}`;
  if (kind === 'stumped') return `st ${fielder} b ${bowler}`;
  return `run out (${fielder})`;
}

/**
 * The whole scoring engine: old state + one ball = new state.
 * It never changes its input and touches nothing outside, so replaying the
 * saved balls always rebuilds exactly the same scorecard.
 */
export function applyDelivery(state: InningsState, d: Delivery): InningsState {
  if (state.complete) throw new Error('The innings is over');
  if (state.bowler === null) throw new Error('No over is in progress');
  assertValid(d, state.freeHit);

  const bowlerName = state.bowler;
  const legal = isLegal(d);
  const total = totalRuns(d);
  // Byes and leg byes are not the bowler's fault.
  const conceded = d.bat + d.wides + d.noBalls;

  const runs = state.runs + total;
  const legalBalls = state.legalBalls + (legal ? 1 : 0);
  const overConceded = state.overConceded + conceded;
  const overRuns = state.overRuns + total;
  const overDone = legal && legalBalls % BALLS_PER_OVER === 0;

  let batters = state.batters.map((b, i) =>
    i !== state.striker ? b : {
      ...b,
      runs: b.runs + d.bat,
      // A wide does not count as a ball faced. A no-ball does.
      balls: b.balls + (d.wides > 0 ? 0 : 1),
      fours: b.fours + (d.bat === 4 ? 1 : 0),
      sixes: b.sixes + (d.bat === 6 ? 1 : 0),
    });

  const bowlers = state.bowlers.map((b): BowlerLine =>
    b.name !== bowlerName ? b : {
      ...b,
      runs: b.runs + conceded,
      legalBalls: b.legalBalls + (legal ? 1 : 0),
      maidens: b.maidens + (overDone && overConceded === 0 ? 1 : 0),
      // A run-out belongs to the fielder, not the bowler.
      wickets: b.wickets + (d.wicket && d.wicket.kind !== 'run out' ? 1 : 0),
    });

  let { striker, nonStriker, wickets, fallOfWickets } = state;

  if (d.wicket) {
    wickets += 1;
    const outIndex = d.wicket.out === 'striker' ? striker : nonStriker;
    batters = batters.map((b, i) =>
      i !== outIndex ? b : { ...b, dismissal: describeDismissal(d, bowlerName) });
    fallOfWickets = [
      ...fallOfWickets,
      { wicket: wickets, runs, legalBalls, batter: batters[outIndex]!.name },
    ];
    if (wickets < MAX_WICKETS) {
      batters = [...batters, newBatter(playerAt(state.batting, batters.length))];
      if (d.wicket.out === 'striker') striker = batters.length - 1;
      else nonStriker = batters.length - 1;
    }
  }

  // Batters change ends when they run an odd number, and at the end of an over.
  const ran = d.bat + d.byes + d.legByes + Math.max(0, d.wides - 1);
  if ((ran % 2 === 1) !== overDone) [striker, nonStriker] = [nonStriker, striker];

  const complete =
    wickets >= MAX_WICKETS ||
    legalBalls >= MAX_LEGAL_BALLS ||
    (state.target !== null && runs >= state.target);

  return {
    ...state,
    runs, wickets, legalBalls, batters, bowlers, fallOfWickets, striker, nonStriker,
    overConceded, overRuns, complete,
    extras: {
      wides: state.extras.wides + d.wides,
      noBalls: state.extras.noBalls + d.noBalls,
      byes: state.extras.byes + d.byes,
      legByes: state.extras.legByes + d.legByes,
    },
    // A wide on a free hit leaves the free hit in place.
    freeHit: d.noBalls > 0 || (state.freeHit && !legal),
    bowler: overDone ? null : bowlerName,
    previousBowler: overDone ? bowlerName : state.previousBowler,
  };
}

/** 27 legal balls is written 4.3: four overs and three balls. */
export const formatOvers = (legalBalls: number): string =>
  `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Runs per six legal balls. Uses the ball count, never the "4.3" text. */
export const runRate = (runs: number, legalBalls: number): number =>
  legalBalls === 0 ? 0 : round2((runs * BALLS_PER_OVER) / legalBalls);

export function requiredRate(state: InningsState): number | null {
  if (state.target === null || state.complete) return null;
  return round2(((state.target - state.runs) * BALLS_PER_OVER) / (MAX_LEGAL_BALLS - state.legalBalls));
}

export function describeResult(first: InningsState, second: InningsState): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (second.runs > first.runs) {
    return `${second.batting.name} won by ${plural(MAX_WICKETS - second.wickets, 'wicket')}`;
  }
  if (second.runs < first.runs) {
    return `${first.batting.name} won by ${plural(first.runs - second.runs, 'run')}`;
  }
  return 'Match tied';
}
