import { randomInt } from 'node:crypto';
import { applyDelivery, MAX_OVERS_PER_BOWLER, BALLS_PER_OVER, startOver } from '../../../shared/cricket/engine.js';
import type { Delivery, InningsState, Wicket } from '../../../shared/cricket/types.js';

/** Returns a number from 0 up to, but not including, 1. */
export type Rng = () => number;

/**
 * Real matches use the operating system's secure randomness. Math.random()
 * can be predicted from earlier outputs, which would let a fan cheat.
 */
export const secureRng: Rng = () => randomInt(2 ** 32) / 2 ** 32;

/** Repeatable randomness for tests: the same seed always gives the same match. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

function weighted<T>(rng: Rng, options: readonly (readonly [T, number])[]): T {
  const total = options.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = rng() * total;
  for (const [value, weight] of options) {
    roll -= weight;
    if (roll < 0) return value;
  }
  return options[options.length - 1]![0];
}

const pick = <T>(rng: Rng, items: readonly T[]): T => items[Math.floor(rng() * items.length)]!;

/**
 * Picks whoever has the most overs left (never the previous bowler). Always
 * using the freshest bowler means we cannot run out of legal choices late on.
 */
export function chooseBowler(state: InningsState, rng: Rng): string {
  const oversLeft = (name: string) => {
    const line = state.bowlers.find((b) => b.name === name);
    return MAX_OVERS_PER_BOWLER - (line ? line.legalBalls / BALLS_PER_OVER : 0);
  };
  const eligible = state.bowling.bowlers.filter((b) => b !== state.previousBowler && oversLeft(b) > 0);
  const most = Math.max(...eligible.map(oversLeft));
  return pick(rng, eligible.filter((b) => oversLeft(b) === most));
}

const NOTHING: Delivery = { bat: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0, wicket: null };

/** Invents one believable ball for the current match situation. */
export function nextDelivery(state: InningsState, rng: Rng): Delivery {
  const over = Math.floor(state.legalBalls / BALLS_PER_OVER);
  const deathOvers = over >= 16;
  const powerplay = over < 6;
  const tail = state.striker >= 7;
  // More risk late in the innings: more boundaries, but more wickets too.
  const attack = deathOvers ? 1.5 : powerplay ? 1.2 : 1;

  const outcome = weighted(rng, [
    ['wide', 3.5], ['noBall', 0.7], ['bye', 0.7], ['legBye', 1.6],
    ['wicket', (tail ? 9 : 4.4) * (deathOvers ? 1.5 : 1)],
    ['runs', 89],
  ] as const);

  const fielder = () => pick(rng, state.bowling.players.filter((p) => p !== state.bowler));
  const batRuns = () => weighted(rng, [
    [0, tail ? 48 : 34], [1, 37], [2, 7.5], [3, 0.5],
    [4, (tail ? 6 : 12) * attack], [6, (tail ? 2.5 : 5.5) * attack],
  ] as const);

  switch (outcome) {
    case 'wide':
      return { ...NOTHING, wides: weighted(rng, [[1, 92], [2, 5], [5, 3]] as const) };
    case 'noBall':
      return { ...NOTHING, noBalls: 1, bat: batRuns() };
    case 'bye':
      return { ...NOTHING, byes: weighted(rng, [[1, 80], [4, 20]] as const) };
    case 'legBye':
      return { ...NOTHING, legByes: weighted(rng, [[1, 85], [2, 10], [4, 5]] as const) };
    case 'wicket': {
      const kind = state.freeHit ? 'run out' : weighted(rng, [
        ['caught', 60], ['bowled', 19], ['lbw', 11], ['run out', 7], ['stumped', 3],
      ] as const);
      const wicket: Wicket = kind === 'run out'
        ? { kind, out: rng() < 0.5 ? 'striker' : 'nonStriker', fielder: fielder() }
        : kind === 'bowled' || kind === 'lbw'
          ? { kind, out: 'striker' }
          : { kind, out: 'striker', fielder: kind === 'stumped' ? state.bowling.keeper : fielder() };
      return { ...NOTHING, bat: kind === 'run out' && rng() < 0.4 ? 1 : 0, wicket };
    }
    case 'runs':
      return { ...NOTHING, bat: batRuns() };
  }
}

export interface PlannedOver {
  bowler: string;
  deliveries: Delivery[];
}

/**
 * Decides every remaining ball of an over in one go. The match runner calls
 * this only after predictions for that over are locked.
 */
export function planOver(state: InningsState, rng: Rng): PlannedOver {
  const bowler = state.bowler ?? chooseBowler(state, rng);
  let s = state.bowler === null ? startOver(state, bowler) : state;
  const deliveries: Delivery[] = [];
  while (s.bowler !== null && !s.complete) {
    const d = nextDelivery(s, rng);
    deliveries.push(d);
    s = applyDelivery(s, d);
  }
  return { bowler, deliveries };
}
