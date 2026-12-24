import type { BallEvent } from '../../../shared/events.js';
import { TEAMS } from '../../../shared/cricket/teams.js';

const WORDS: Record<string, string> = {
  two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  eleven: '11', twelve: '12', twenty: '20', thirty: '30', forty: '40', fifty: '50', sixty: '60', seventy: '70',
  eighty: '80', ninety: '90', hundred: '100', century: '100', dozen: '12', thousand: '1000', thousandth: '1000',
  lakh: '100000', million: '1000000',
};

const numbersIn = (text: string): string[] => text.match(/\d+(?:\.\d+)?/g) ?? [];

/** True when every number in `text`, in digits or words, also appears in the facts. */
export function numbersAreGrounded(text: string, facts: unknown): boolean {
  const known = new Set(numbersIn(JSON.stringify(facts)));
  const spelled = (text.toLowerCase().match(/[a-z]+/g) ?? []).flatMap((w) => WORDS[w] ?? []);
  return [...numbersIn(text), ...spelled].every((n) => known.has(n));
}

const ALL_PLAYERS = TEAMS.flatMap((t) => t.players);

/** True when every known player named in `text` is one of `allowed`. */
export function playersAreGrounded(text: string, allowed: readonly string[]): boolean {
  const allowedParts = new Set(allowed.flatMap((n) => n.split(' ')));
  const parts = new Set(ALL_PLAYERS.flatMap((n) => n.split(' ')));
  return (text.match(/\p{L}+/gu) ?? []).every((word) => !parts.has(word) || allowedParts.has(word));
}

/** Why a commentary line cannot be used, or null if everything it says is in the ball data. */
export function problemWithLine(line: string, ball: BallEvent): 'form' | 'event' | 'number' | 'player' | null {
  const claims: [RegExp, boolean][] = [
    [/\b(wicket|dismissed|departs|bowled him|caught|stumped|lbw|run out|gone|walks back)\b/i, ball.wicket !== null],
    [/\b(six|sixer|maximum|over the ropes?)\b/i, ball.batRuns === 6],
    [/\b(four|boundary)\b/i, [ball.batRuns, ball.extras.byes, ball.extras.legByes].includes(4)],
    [/\bwide\b/i, ball.extras.wides > 0],
    [/\bno[- ]ball\b/i, ball.extras.noBalls > 0],
    [/\bdot( ball)?\b/i, ball.runs === 0],
  ];
  const facts = { over: ball.over, ball: ball.ball, runs: ball.runs, bat: ball.batRuns, extras: ball.extras, score: ball.score,
    needed: ball.score.target === null ? null : ball.score.target - ball.score.runs };
  const names = [ball.batter, ball.bowler, ball.nonStriker, ball.wicket?.player, ball.wicket?.fielder]
    .filter((n) => typeof n === 'string');
  if (line.length < 8 || line.length > 180 || /[\n<>]/.test(line)) return 'form';
  if (claims.some(([words, isTrue]) => !isTrue && words.test(line))) return 'event';
  if (!numbersAreGrounded(line, facts)) return 'number';
  return playersAreGrounded(line, names) ? null : 'player';
}
