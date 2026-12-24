import { formatOvers, requiredRate, runRate } from './engine.js';
import type { InningsState } from './types.js';

/** The full scorecard of one innings, ready to show. */
export function inningsView(s: InningsState) {
  return {
    innings: s.number,
    battingTeam: s.batting.name,
    bowlingTeam: s.bowling.name,
    runs: s.runs, wickets: s.wickets,
    overs: formatOvers(s.legalBalls), legalBalls: s.legalBalls,
    runRate: runRate(s.runs, s.legalBalls),
    target: s.target, requiredRate: requiredRate(s),
    extras: { ...s.extras, total: Object.values(s.extras).reduce((a, b) => a + b, 0) },
    batters: s.batters.map((b, i) => ({
      ...b,
      strikeRate: b.balls === 0 ? 0 : Math.round((b.runs * 1000) / b.balls) / 10,
      onStrike: !s.complete && i === s.striker,
      atCrease: b.dismissal === null,
    })),
    bowlers: s.bowlers.map(({ legalBalls, ...b }) => ({
      ...b, overs: formatOvers(legalBalls), economy: runRate(b.runs, legalBalls),
      bowling: b.name === s.bowler,
    })),
    fallOfWickets: s.fallOfWickets.map(({ legalBalls, ...f }) => ({ ...f, overs: formatOvers(legalBalls) })),
    complete: s.complete,
  };
}

export type InningsView = ReturnType<typeof inningsView>;
