import type { MatchStore } from '../useMatch.js';
import { mark } from './ballText.js';

/**
 * Speaks only the big moments to screen readers. Reading out every ball,
 * one every few seconds, would drown out everything else on the page.
 */
export function Announcer({ match }: { match: MatchStore }) {
  const b = match.balls.at(-1);
  if (!b) return null;
  const { kind, spoken } = mark(b);
  const overDone = b.isLegal && b.ball === 6;
  const big = kind === 'wicket' || kind === 'six' || kind === 'four';
  const text = [
    big && `${spoken}.`,
    (kind === 'wicket' || overDone) && `${b.battingTeam} ${b.score.runs} for ${b.score.wickets} after ${b.score.overs} overs.`,
  ].filter(Boolean).join(' ');
  return <p className="sr" aria-live="polite">{text}</p>;
}
