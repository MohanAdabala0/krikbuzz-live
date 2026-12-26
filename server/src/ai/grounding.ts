import type { BallEvent } from '../../../shared/events.js';
import { TEAMS } from '../../../shared/cricket/teams.js';

const WORDS: Record<string, string> = {
  two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  eleven: '11', twelve: '12', twenty: '20', thirty: '30', forty: '40', fifty: '50', sixty: '60', seventy: '70',
  eighty: '80', ninety: '90', hundred: '100', century: '100', dozen: '12', thousand: '1000', thousandth: '1000',
  lakh: '100000', million: '1000000',
  third: '3', fourth: '4', fifth: '5', sixth: '6', seventh: '7', eighth: '8', ninth: '9', tenth: '10',
};

const numbersIn = (text: string): string[] => text.match(/\d+(?:\.\d+)?/g) ?? [];

/** True when every number in `text`, in digits or words, also appears in the facts. */
export function numbersAreGrounded(text: string, facts: unknown): boolean {
  const known = new Set(numbersIn(JSON.stringify(facts)));
  const spelled = (text.toLowerCase().replace(/half[- ]century/g, 'fifty').match(/[a-z]+/g) ?? []).flatMap((w) => WORDS[w] ?? []);
  return [...numbersIn(text), ...spelled].every((n) => known.has(n));
}

const ALL_PLAYERS = TEAMS.flatMap((t) => t.players);

/** True when every known player named in `text` is one of `allowed`. */
export function playersAreGrounded(text: string, allowed: readonly string[]): boolean {
  const allowedParts = new Set(allowed.flatMap((n) => n.split(' ')));
  const parts = new Set(ALL_PLAYERS.flatMap((n) => n.split(' ')));
  return (text.match(/\p{L}+/gu) ?? []).every((word) => !parts.has(word) || allowedParts.has(word));
}

/** Talk about the match so far, not a claim about this ball: "no boundary for 15 balls", "6 wickets in hand". */
const MATCH_TALK = /\b(no|without an?|since the last) (wickets?|boundar(y|ies))\b|\bwickets? (in hand|left)\b/gi;

/**
 * Why part of a commentary line cannot be used, or null if everything it says is true.
 * `note` is the one sentence about the match that the line may draw on.
 */
export function problemWithLine(
  line: string, ball: BallEvent, note = '',
): 'event' | 'number' | 'player' | null {
  const rope = [ball.batRuns, ball.extras.byes, ball.extras.legByes];
  const claims: [RegExp, boolean][] = [
    [/\b(wicket|dismissed|departs|bowled him|caught|stumped|lbw|run out|gone|walks back)\b/i, ball.wicket !== null],
    [/\b(six|sixer|maximum|over the ropes?)\b/i, ball.batRuns === 6],
    [/\bfour\b/i, rope.includes(4)],
    [/\bboundary\b/i, rope.includes(4) || ball.batRuns === 6],
    [/\bwide\b/i, ball.extras.wides > 0],
    [/\bno[- ]ball\b/i, ball.extras.noBalls > 0],
    [/\bdot( ball)?\b/i, ball.runs === 0],
    [/\b(wins? the match|won|victory|clinch\w*|seals?)\b/i, note.includes('win the match')],
    // Nobody is chasing in the first innings.
    [/\b(required (run )?rate|chas(e|es|ed|ing)|target)\b/i, ball.score.target !== null],
    // Things our data never says.
    [/\b(hat[- ]?trick|visitors|hosts|home (side|team)|crowd|tonight|umpire|pads?|(off|leg|middle) (stump|side)|outside off|covers|mid-?(on|off|wicket)|(square|fine|long) (leg|on|off))\b/i, false],
  ];
  const facts = { over: ball.over, ball: ball.ball, runs: ball.runs, bat: ball.batRuns, extras: ball.extras, score: ball.score,
    needed: ball.score.target === null ? null : ball.score.target - ball.score.runs, note };
  const names = [ball.batter, ball.bowler, ball.nonStriker, ball.wicket?.player, ball.wicket?.fielder,
    ...ALL_PLAYERS.filter((p) => note.includes(p))].filter((n) => typeof n === 'string');
  const aboutThisBall = line.replace(MATCH_TALK, '');
  if (claims.some(([words, isTrue]) => !isTrue && words.test(aboutThisBall))) return 'event';
  if (!numbersAreGrounded(line, facts)) return 'number';
  return playersAreGrounded(line, names) ? null : 'player';
}

/**
 * Each part of a line, between full stops or commas, may draw on one note.
 * So a line can use two facts, but never mix the numbers of both in one claim.
 */
export function problemWithNotes(line: string, ball: BallEvent, notes: readonly string[]) {
  if (line.length < 8 || line.length > 260 || /[\n<>]/.test(line)) return 'form';
  for (const part of line.split(/[.,;!?]+(?:\s|$)/)) {
    const problems = ['', ...notes].map((note) => problemWithLine(part, ball, note));
    if (!problems.includes(null)) return problems.at(-1)!;
  }
  return null;
}
