import { BALLS_PER_OVER, MAX_LEGAL_BALLS, MAX_WICKETS } from './engine.js';
import { type BallKind, ballKinds, batRuns, BYES, LEG_BYES, type Odds, type Situation, WIDES } from './odds.js';

/** Totals above this are treated as this. No innings of ours gets close. */
const MAX_RUNS = 320;
/** Tail-enders come in from the seventh wicket. */
const TAIL_WICKETS = 7;

interface Next { runs: number; legal: boolean; wicket: boolean; chance: number }

/** Everything the next ball can do, with its chance. The chances add up to 1. */
export function nextBall(s: Situation): Next[] {
  const share = <T>(odds: Odds<T>) => {
    const total = odds.reduce((sum, [, weight]) => sum + weight, 0);
    return odds.map(([value, weight]) => [value, weight / total] as const);
  };
  const runsFor: Record<BallKind, Odds<number>> = {
    wide: WIDES, noBall: batRuns(s).map(([r, w]) => [r + 1, w] as const),
    bye: BYES, legBye: LEG_BYES, wicket: [[0, 1]], runs: batRuns(s),
  };
  const all = share(ballKinds(s)).flatMap(([kind, chance]) => share(runsFor[kind]).map(([runs, part]) => ({
    runs, chance: chance * part, wicket: kind === 'wicket', legal: kind !== 'wide' && kind !== 'noBall',
  })));
  // One run off the bat and one bye change the match in the same way, so count them together.
  return [...Map.groupBy(all, (o) => `${o.runs} ${o.legal} ${o.wicket}`).values()]
    .map((same) => ({ ...same[0]!, chance: same.reduce((sum, o) => sum + o.chance, 0) }));
}

type Table = (balls: number, wickets: number, runs: number) => number;

/**
 * Fills in the chance for every situation, working backwards from the last ball.
 *
 * At the end the answer is known (`atEnd`). One ball earlier it is the average
 * of what each possible ball leads to, weighted by how likely that ball is.
 * Repeating that step reaches every situation back to the first ball.
 */
function workBackwards(target: 'chase' | 'none', atEnd: (runs: number) => number): Table {
  const width = MAX_RUNS + 1;
  const table = new Float32Array((MAX_LEGAL_BALLS + 1) * (MAX_WICKETS + 1) * width);
  const at = (balls: number, wickets: number, runs: number) => (balls * (MAX_WICKETS + 1) + wickets) * width + runs;
  // `runs` counts down to zero in a chase, and up from zero when setting a total.
  const step = target === 'chase' ? -1 : 1;
  const order = Array.from({ length: width }, (_, i) => (target === 'chase' ? i : MAX_RUNS - i));
  for (let balls = 0; balls <= MAX_LEGAL_BALLS; balls++) {
    for (let wickets = MAX_WICKETS; wickets >= 0; wickets--) {
      const over = Math.floor((MAX_LEGAL_BALLS - balls) / BALLS_PER_OVER);
      const options = nextBall({ over, tail: wickets >= TAIL_WICKETS });
      for (const runs of order) {
        let chance = 0;
        if (balls === 0 || wickets === MAX_WICKETS || (target === 'chase' && runs === 0)) chance = atEnd(runs);
        else {
          for (const o of options) {
            const then = Math.min(MAX_RUNS, Math.max(0, runs + step * o.runs));
            chance += o.chance * table[at(balls - (o.legal ? 1 : 0), wickets + (o.wicket ? 1 : 0), then)]!;
          }
        }
        table[at(balls, wickets, runs)] = chance;
      }
    }
  }
  return (balls, wickets, runs) => table[at(balls, wickets, Math.min(MAX_RUNS, Math.max(0, runs)))]!;
}

// Built the first time they are needed, then kept.
let chasing: Table | undefined;
let setting: Table | undefined;

/** `runs` is what is still needed. One short at the end is a tie, which counts as half a win. */
const chaseTable = () => (chasing ??= workBackwards('chase', (runs) => (runs === 0 ? 1 : runs === 1 ? 0.5 : 0)));
/** The first team wins whenever the other team's chase from the start fails. */
const settingTable = () => (setting ??= workBackwards('none', (runs) => 1 - chaseTable()(MAX_LEGAL_BALLS, 0, runs + 1)));

/** The batting team's chance of winning, from 0 to 1, using only the score that everyone can see. */
export function winChance(s: { legalBalls: number; wickets: number; runs: number; target: number | null }): number {
  const ballsLeft = MAX_LEGAL_BALLS - s.legalBalls;
  return s.target === null
    ? settingTable()(ballsLeft, s.wickets, s.runs)
    : chaseTable()(ballsLeft, s.wickets, s.target - s.runs);
}
