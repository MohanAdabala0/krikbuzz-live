import { winChance } from '../../../shared/cricket/winChance.js';
import {
  BALLS_PER_OVER, formatOvers, MAX_LEGAL_BALLS, MAX_WICKETS, requiredRate, runRate,
} from '../../../shared/cricket/engine.js';
import { partnerships } from '../../../shared/cricket/context.js';
import { figures, keyMoments, playerOfTheMatch, sameStage } from '../../../shared/cricket/story.js';
import type { InningsState } from '../../../shared/cricket/types.js';
import { currentInnings, type GameState } from '../../../shared/cricket/game.js';
import type { BallEvent } from '../../../shared/events.js';

/** Everything a lookup may read: the real match, and nothing else. */
export interface MatchFacts {
  state: GameState;
  balls: readonly BallEvent[];
  previousResult: string | null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const inningsOf = (m: MatchFacts): InningsState[] => [m.state.first, m.state.second].filter((s) => s !== null);
const scoreLine = (s: InningsState) => `${s.batting.name} are ${s.runs}/${s.wickets} in ${formatOvers(s.legalBalls)} overs`;
const list = (items: string[]) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/** Everyone sharing the top value, so a tie is never reported as one leader. */
function leaders<T>(items: T[], value: (item: T) => number): T[] {
  const top = Math.max(...items.map(value));
  return items.filter((i) => value(i) === top);
}

/** Matches "Rohan", "desikan" or a full name to someone in this match. */
export function findPlayer(m: MatchFacts, asked: string): string[] {
  const words = asked.toLowerCase().match(/\p{L}+/gu) ?? [];
  const everyone = [...m.state.first.batting.players, ...m.state.first.bowling.players];
  const exact = everyone.filter((p) => p.toLowerCase() === words.join(' '));
  if (exact.length) return exact;
  // All words must match, so "Virat Rohan" is not mistaken for Rohan Desikan.
  return words.length === 0 ? [] : everyone.filter((p) =>
    words.every((w) => p.toLowerCase().split(' ').includes(w)));
}

function player(m: MatchFacts, asked: string): string {
  const [name, second] = findPlayer(m, asked);
  if (!name) return `There is no player called "${asked.slice(0, 40)}" in this match.`;
  if (second) return `More than one player matches that name: ${list(findPlayer(m, asked))}. Which one?`;
  const parts: string[] = [];
  for (const s of inningsOf(m)) {
    const bat = s.batters.find((b) => b.name === name);
    if (bat) {
      const status = bat.dismissal ? `out, ${bat.dismissal}` : 'not out';
      parts.push(`${name} has ${plural(bat.runs, 'run')} off ${plural(bat.balls, 'ball')}, with ${plural(bat.fours, 'four')} and ${bat.sixes === 1 ? '1 six' : `${bat.sixes} sixes`} (${status}).`);
    }
    const bowl = s.bowlers.find((b) => b.name === name);
    if (bowl) parts.push(`${name} has bowled ${formatOvers(bowl.legalBalls)} overs, taking ${plural(bowl.wickets, 'wicket')} for ${plural(bowl.runs, 'run')}.`);
  }
  return parts.join(' ') || `${name} has not batted or bowled yet in this match.`;
}

/** The whole match in a few sentences, each one worked out from the stored balls. */
function summary(m: MatchFacts): string {
  const s = currentInnings(m.state);
  const parts = s.target === null ? [`${scoreLine(s)}, batting first.`] : [
    LOOKUPS.first_innings.answer(m),
    s.complete ? `${scoreLine(s)}.`
      : `${scoreLine(s)} and need ${plural(s.target - s.runs, 'run')} from ${plural(MAX_LEGAL_BALLS - s.legalBalls, 'ball')}.`,
  ];
  return [...parts, LOOKUPS.top_scorer.answer(m), LOOKUPS.top_wicket_taker.answer(m)].join(' ');
}

/**
 * Every question the app can answer. Each entry reads the stored match and
 * builds the whole sentence itself. AI only chooses which entry fits a
 * question, so there is no point at which it could make up a number.
 */
export const LOOKUPS = {
  summary: { about: 'a summary, recap or overview of the match, or what has happened so far', answer: summary },
  score: {
    about: 'the current score, overs, or who is batting',
    answer: (m) => {
      const s = currentInnings(m.state);
      return `${scoreLine(s)}${s.target ? `, chasing ${s.target}` : ''}.`;
    },
  },
  winning: {
    about: 'who is ahead or winning, how the match stands. Not who will win',
    answer: (m) => {
      const s = currentInnings(m.state);
      if (s.target === null) return `It is the first innings, so nobody is ahead yet. ${scoreLine(s)}.`;
      return `${scoreLine(s)}. They need ${plural(Math.max(0, s.target - s.runs), 'run')} from ${plural(MAX_LEGAL_BALLS - s.legalBalls, 'ball')} with ${plural(MAX_WICKETS - s.wickets, 'wicket')} left. The win-chance meter gives them ${Math.round(winChance(s) * 100)}%.`;
    },
  },
  top_scorer: {
    about: 'the top scorer, best batter or most runs',
    answer: (m) => {
      const top = leaders(inningsOf(m).flatMap((s) => s.batters.map((b) => ({ ...b, team: s.batting.name }))), (b) => b.runs);
      if (top[0]!.runs === 0) return 'No batter has scored a run yet in this match.';
      const who = list(top.map((b) => `${b.name} (${b.team})`));
      return `${who} ${top.length === 1 ? 'is the top scorer' : 'are the joint top scorers'} with ${plural(top[0]!.runs, 'run')}${top.length === 1 ? ` off ${plural(top[0]!.balls, 'ball')}` : ' each'}.`;
    },
  },
  top_wicket_taker: {
    about: 'the best bowler or most wickets',
    answer: (m) => {
      const bowlers = inningsOf(m).flatMap((s) => s.bowlers.map((b) => ({ ...b, team: s.bowling.name })));
      const top = bowlers.length ? leaders(bowlers, (b) => b.wickets) : [];
      if (!top[0]?.wickets) return 'No bowler has taken a wicket yet in this match.';
      return `${list(top.map((b) => `${b.name} (${b.team})`))} ${top.length === 1 ? 'has' : 'each have'} the most wickets: ${top[0].wickets}${top.length === 1 ? ` for ${plural(top[0].runs, 'run')}` : ''}.`;
    },
  },
  run_rate: {
    about: 'the current run rate or the required run rate',
    answer: (m) => {
      const s = currentInnings(m.state);
      const needed = requiredRate(s);
      return `${s.batting.name} are scoring at ${runRate(s.runs, s.legalBalls)} runs an over${needed === null ? '' : ` and need ${needed} an over`}.`;
    },
  },
  target: {
    about: 'the target, or runs needed to win',
    answer: (m) => {
      const s = currentInnings(m.state);
      if (s.target === null) return `There is no target yet, because ${s.batting.name} are still batting first.`;
      return `The target is ${s.target}. ${s.batting.name} need ${plural(Math.max(0, s.target - s.runs), 'run')} from ${plural(MAX_LEGAL_BALLS - s.legalBalls, 'ball')}.`;
    },
  },
  at_crease: {
    about: 'who is batting now, on strike, or bowling now',
    answer: (m) => {
      const s = currentInnings(m.state);
      const [a, b] = [s.batters[s.striker]!, s.batters[s.nonStriker]!];
      const bowling = s.bowler ?? s.previousBowler;
      return `${a.name} (${a.runs} off ${a.balls}) is on strike, with ${b.name} (${b.runs} off ${b.balls}).${bowling ? ` ${s.bowler ? `${bowling} is bowling` : `${bowling} bowled the last over`}.` : ''}`;
    },
  },
  partnership: {
    about: 'the current partnership or stand, or the biggest partnership',
    answer: (m) => {
      const s = currentInnings(m.state);
      const stands = partnerships(m.balls.filter((b) => b.innings === s.number));
      if (stands.length === 0) return `${s.batting.name} have not faced a ball yet in this innings.`;
      const say = (p: (typeof stands)[number]) =>
        `${p.batters[0].name} and ${p.batters[1].name} ${p.unbroken && !s.complete ? 'have added' : 'added'} ${plural(p.runs, 'run')} off ${plural(p.balls, 'ball')}`;
      const last = stands.at(-1)!;
      const best = stands.reduce((a, b) => (b.runs > a.runs ? b : a));
      return best === last ? `${say(last)}, the biggest partnership of the innings.`
        : `${say(last)}. The biggest partnership of the innings: ${say(best)}.`;
    },
  },
  key_moments: {
    about: 'the key moments, turning points or biggest balls of the match',
    answer: (m) => {
      const moments = keyMoments(m.balls);
      if (moments.length === 0) return 'No single ball has swung this match yet.';
      return `The balls that moved the win chance most: ${list(moments.map(({ ball, team, before, after }) =>
        `${ball.wicket ? `the wicket of ${ball.wicket.player}` : `${plural(ball.runs, 'run')} off ${ball.bowler}`} at ${ball.score.overs} overs (${team} ${Math.round(before * 100)}% to ${Math.round(after * 100)}%)`))}.`;
    },
  },
  best_player: {
    about: 'the player of the match, or the player with the biggest impact. Not the top scorer or best bowler',
    answer: (m) => {
      const best = playerOfTheMatch(m.balls);
      if (!best || best.added < 0.01) return 'Nobody has made a big impact yet in this match.';
      const did = figures(m.balls, best.name);
      return `${best.name} (${best.team}) has made the biggest impact so far${did ? `, with ${did}` : ''}, adding ${Math.round(best.added * 100)}% to the team's win chance.`;
    },
  },
  same_stage: {
    about: 'in a chase, how it compares with the other team at the same stage of their innings',
    answer: (m) => {
      const then = sameStage(m.balls);
      if (!then) return `The chase has not started yet. ${scoreLine(currentInnings(m.state))}.`;
      const s = currentInnings(m.state);
      return `${then.team} were ${then.runs}/${then.wickets} at the same stage. ${scoreLine(s)}${then.ahead === 0 ? ', exactly level' : `, ${plural(Math.abs(then.ahead), 'run')} ${then.ahead > 0 ? 'ahead' : 'behind'}`}.`;
    },
  },
  boundaries: {
    about: 'how many fours or sixes have been hit',
    answer: (m) => `${list(inningsOf(m).map((s) => {
      const sum = (key: 'fours' | 'sixes') => s.batters.reduce((n, b) => n + b[key], 0);
      const sixes = sum('sixes');
      return `${s.batting.name} have hit ${plural(sum('fours'), 'four')} and ${sixes} ${sixes === 1 ? 'six' : 'sixes'}`;
    }))}.`,
  },
  extras: {
    about: 'extras, wides, no-balls or byes',
    answer: (m) => inningsOf(m).map((s) => {
      const e = s.extras;
      return `${s.batting.name} have received ${plural(e.wides + e.noBalls + e.byes + e.legByes, 'extra')}: ${plural(e.wides, 'wide')}, ${plural(e.noBalls, 'no-ball')}, ${plural(e.byes, 'bye')} and ${plural(e.legByes, 'leg bye')}.`;
    }).join(' '),
  },
  last_wicket: {
    about: 'the last or most recent wicket, or who got out last',
    answer: (m) => {
      const s = currentInnings(m.state);
      const w = s.fallOfWickets.at(-1);
      if (!w) return `${s.batting.name} have not lost a wicket in this innings.`;
      const how = s.batters.find((b) => b.name === w.batter)!.dismissal;
      return `${w.batter} was the last to go (${how}), with the score at ${w.runs}/${w.wicket} after ${formatOvers(w.legalBalls)} overs.`;
    },
  },
  last_over: {
    about: 'runs in the last completed over',
    answer: (m) => {
      const s = currentInnings(m.state);
      const over = Math.floor(s.legalBalls / BALLS_PER_OVER);
      if (over === 0) return 'No over has been completed yet in this innings.';
      const balls = m.balls.filter((b) => b.innings === s.number && b.over === over);
      const wickets = balls.filter((b) => b.wicket).length;
      return `Over ${over}, bowled by ${balls[0]!.bowler}, went for ${plural(balls.reduce((n, b) => n + b.runs, 0), 'run')}${wickets ? ` with ${plural(wickets, 'wicket')}` : ''}.`;
    },
  },
  first_innings: {
    about: 'what the team batting first scored',
    answer: (m) => {
      const s = m.state.first;
      return s.complete ? `${s.batting.name} made ${s.runs}/${s.wickets} in ${formatOvers(s.legalBalls)} overs batting first.` : `The first innings is still going. ${scoreLine(s)}.`;
    },
  },
  previous_match: {
    about: 'the result of the previous match',
    answer: (m) => (m.previousResult ? `Previous match: ${m.previousResult}.` : 'There is no earlier match on record.'),
  },
  player: { about: 'one named player\'s runs, wickets or figures. Put the name in "player"', answer: player },
} satisfies Record<string, { about: string; answer: (m: MatchFacts, player: string) => string }>;

export type LookupName = keyof typeof LOOKUPS;
export const LOOKUP_NAMES = Object.keys(LOOKUPS) as LookupName[];
