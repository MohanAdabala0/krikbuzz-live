import type { BallEvent } from '../events.js';
import { formatOvers, MAX_LEGAL_BALLS, MAX_WICKETS } from './engine.js';

export interface Stand {
  /** 1 for the opening pair, 2 for the pair after the first wicket, and so on. */
  wicket: number;
  runs: number;
  balls: number;
  batters: [StandBatter, StandBatter];
  /** Still batting together. */
  unbroken: boolean;
}
export interface StandBatter { name: string; runs: number; balls: number }

/** A wide is not a ball faced. A no-ball is. */
const faced = (b: BallEvent): number => (b.extras.wides > 0 ? 0 : 1);

/** Every partnership of one innings, worked out from its balls. Extras count for the pair but for neither batter. */
export function partnerships(balls: readonly BallEvent[]): Stand[] {
  const stands: Stand[] = [];
  for (const b of balls) {
    let stand = stands.at(-1);
    if (!stand?.unbroken) {
      stand = {
        wicket: stands.length + 1, runs: 0, balls: 0, unbroken: true,
        batters: [{ name: b.batter, runs: 0, balls: 0 }, { name: b.nonStriker, runs: 0, balls: 0 }],
      };
      stands.push(stand);
    }
    const striker = stand.batters.find((x) => x.name === b.batter)!;
    striker.runs += b.batRuns;
    striker.balls += faced(b);
    stand.runs += b.runs;
    stand.balls += faced(b);
    if (b.wicket) stand.unbroken = false;
  }
  return stands;
}

const some = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const isBoundary = (b: BallEvent) => b.batRuns === 4 || b.batRuns === 6;

/** How many balls at the end of the list pass the test, one after another. */
function streak(balls: readonly BallEvent[], test: (b: BallEvent) => boolean): number {
  const breaker = balls.findLastIndex((b) => !test(b));
  return balls.length - 1 - breaker;
}

/** The highest of 50, 100, 150... that this ball took the total past, or null. */
function passed(before: number, after: number): number | null {
  const mark = Math.floor(after / 50) * 50;
  return mark > 0 && before < mark ? mark : null;
}

/** How the batting side is placed, from the same win chance that fans see. */
export function situation(b: BallEvent): string {
  const side = b.battingTeam;
  if (b.winChance >= 0.8) return `${side} are cruising`;
  if (b.winChance >= 0.6) return `${side} are on top`;
  if (b.winChance > 0.4) return 'evenly balanced';
  if (b.winChance > 0.2) return `${side} are under pressure`;
  return `${side} are in deep trouble`;
}

/**
 * True sentences about the match after the last ball of the list, the most
 * important first. The list is one innings so far, so a note can never give
 * away a later ball. Code works out every number here, and AI may only reword
 * one of these notes.
 */
export function matchNotes(innings: readonly BallEvent[], most = 3): string[] {
  const b = innings.at(-1);
  if (!b) return [];
  const before = innings.slice(0, -1);
  const { runs, wickets, legalBalls, target } = b.score;
  const left = MAX_LEGAL_BALLS - legalBalls;
  const need = target === null ? null : target - runs;
  const over = wickets === MAX_WICKETS || left === 0 || (need !== null && need <= 0);
  const stand = partnerships(innings).at(-1)!;
  const by = (name: string) => {
    const mine = innings.filter((x) => x.batter === name);
    const count = (hit: number) => mine.filter((x) => x.batRuns === hit).length;
    return { runs: mine.reduce((n, x) => n + x.batRuns, 0), balls: mine.reduce((n, x) => n + faced(x), 0), fours: count(4), sixes: count(6) };
  };
  const batter = by(b.batter);

  const big: string[] = [];
  if (over && need !== null) {
    big.push(need <= 0 ? `${b.battingTeam} win the match${left > 0 ? ` with ${some(left, 'ball')} to spare` : ' off the last ball'}.`
      : need === 1 ? 'The scores are level, so the match is tied.' : `${b.bowlingTeam} win the match by ${some(need - 1, 'run')}.`);
  } else if (over) {
    big.push(`${b.battingTeam} finish on ${runs}/${wickets}, so ${b.bowlingTeam} need ${runs + 1} to win.`);
  }

  if (b.wicket) {
    const last18 = innings.slice(-18);
    const quick = last18.filter((x) => x.wicket).length;
    if (quick >= 2) {
      big.push(`That is ${quick} wickets in the last ${last18.length - last18.findIndex((x) => x.wicket)} balls.`);
    }
    if (stand.runs >= 20) big.push(`It ends a partnership of ${stand.runs} off ${some(stand.balls, 'ball')}.`);
    const out = by(b.wicket.player);
    big.push(`${b.wicket.player} made ${out.runs} off ${some(out.balls, 'ball')}.`);
    const taken = innings.filter((x) => x.bowler === b.bowler && x.wicket && x.wicket.kind !== 'run out').length;
    if (taken >= 2 && b.wicket.kind !== 'run out') big.push(`${b.bowler} now has ${taken} wickets.`);
  }

  const own = passed(batter.runs - b.batRuns, batter.runs);
  if (own) big.push(`${b.batter} reaches ${own} off ${some(batter.balls, 'ball')}.`);
  const together = passed(stand.runs - b.runs, stand.runs);
  if (together && !b.wicket) big.push(`The partnership passes ${together}, off ${some(stand.balls, 'ball')}.`);
  const team = passed(runs - b.runs, runs);
  if (team) big.push(`${b.battingTeam} pass ${team} in ${formatOvers(legalBalls)} overs.`);

  if (isBoundary(b)) {
    const inARow = streak(innings, isBoundary);
    const drought = streak(before, (x) => !isBoundary(x));
    if (inARow >= 2) big.push(`That is ${inARow} boundaries in a row.`);
    else if (drought >= 12) big.push(`It is the first boundary in ${drought + 1} balls.`);
    if (b.batRuns === 6 && batter.sixes >= 2) big.push(`${b.batter} has now hit ${batter.sixes} sixes.`);
  }
  const dots = streak(innings, (x) => x.runs === 0 && !x.wicket);
  if (dots >= 3) big.push(`That is ${dots} dot balls in a row.`);
  const thisOver = innings.filter((x) => x.over === b.over).reduce((n, x) => n + x.runs, 0);
  if (thisOver >= 12 && b.runs > 0) big.push(`${thisOver} runs have come from this over.`);

  // Always true but less special, so each ball leads with a different one.
  const steady: string[] = [];
  if (!over) {
    if (need !== null) steady.push(`${b.battingTeam} need ${need} from ${some(left, 'ball')}.`);
    if (need !== null && left > 30) steady.push(`The required rate is ${b.score.requiredRate} runs an over.`);
    if (need === null && legalBalls >= 36) {
      steady.push(`At this rate ${b.battingTeam} are heading for about ${Math.round((runs / legalBalls) * MAX_LEGAL_BALLS)}.`);
    }
    if (stand.unbroken && stand.runs >= 15) {
      steady.push(`${stand.batters[0].name} and ${stand.batters[1].name} have added ${stand.runs} off ${some(stand.balls, 'ball')}.`);
    }
    if (!b.wicket && batter.runs >= 15) steady.push(`${b.batter} has ${batter.runs} off ${some(batter.balls, 'ball')}.`);
    const quiet = streak(innings, (x) => !isBoundary(x));
    if (quiet >= 15) steady.push(`There has been no boundary for ${quiet} balls.`);
  }
  const turn = steady.length ? b.seq % steady.length : 0;
  return [...big, ...steady.slice(turn), ...steady.slice(0, turn)].slice(0, most);
}
