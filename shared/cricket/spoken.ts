import type { BallEvent } from '../events.js';

/** The caller says what happened. The expert adds the written commentary after the big moments. */
export type Voice = 'caller' | 'expert';
export interface Line { voice: Voice; text: string; seq: number }

const COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'];
const runs = (n: number) => `${COUNT[n] ?? n} ${n === 1 ? 'run' : 'runs'}`;
const surname = (name: string) => name.split(' ').at(-1)!;
const score = (b: BallEvent) => `${b.score.runs} for ${b.score.wickets}`;

function whatHappened(b: BallEvent): string {
  if (b.wicket) return `Out! ${b.wicket.player}, ${b.wicket.kind}. ${score(b)}.`;
  if (b.batRuns === 6) return `Six! ${surname(b.batter)}.`;
  if (b.batRuns === 4) return `Four! ${surname(b.batter)}.`;
  if (b.extras.noBalls) return `No ball. ${runs(b.runs)}.`;
  if (b.extras.wides) return b.runs > 1 ? `Wide. ${runs(b.runs)}.` : 'Wide.';
  if (b.extras.byes) return `${runs(b.runs)}, ${b.runs === 1 ? 'bye' : 'byes'}.`;
  if (b.extras.legByes) return `${runs(b.runs)}, ${b.runs === 1 ? 'leg bye' : 'leg byes'}.`;
  return b.runs === 0 ? 'No run.' : `${runs(b.runs)}.`;
}

const overDone = (b: BallEvent) => b.isLegal && b.ball === 6;
const isBig = (b: BallEvent) => b.wicket !== null || b.batRuns >= 4;

/** Said when an innings or the match is over, or nothing. */
function ending(b: BallEvent): string {
  const { runs: made, wickets, target, legalBalls } = b.score;
  if (target !== null && made >= target) return ` ${b.battingTeam} win the match!`;
  if (wickets < 10 && legalBalls < 120) return '';
  if (target === null) return ' That is the end of the innings.';
  return made === target - 1 ? ' The match is tied!' : ` ${b.bowlingTeam} win the match!`;
}

/** The written line, without the part of a template line that repeats what the caller just said. */
function expertText(b: BallEvent): string {
  const { text, source } = b.commentary!;
  const call = `${b.bowler} to ${b.batter}: `;
  if (source !== 'auto' || !text.startsWith(call)) return text;
  return text.slice(call.length).replace(/^(OUT! )?[^.!]*[.!] ?/, '');
}

/** How old a wicket may be and still be news. */
const STILL_NEWS = 4;

/**
 * What to say next, or null to wait for the next ball.
 *
 * Talking takes longer than bowling, so this never works through a queue. It looks at
 * the match as it is now: balls that went by while someone was talking are skipped, and
 * the caller gives the score instead. So the voices are never more than a line behind.
 */
export function nextLine(balls: readonly BallEvent[], before: Line | null): Line | null {
  const latest = balls.at(-1);
  if (!latest) return null;

  if (before?.voice === 'caller') {
    const called = balls.find((b) => b.seq === before.seq);
    if (called?.commentary && (isBig(called) || overDone(called))) {
      const text = expertText(called);
      if (text) return { voice: 'expert', text, seq: called.seq };
    }
  }

  const missed = before ? balls.filter((b) => b.seq > before.seq) : [latest];
  if (missed.length === 0) return null;
  const wicket = missed.slice(-STILL_NEWS).findLast((b) => b.wicket);
  const ball = wicket ?? latest;
  let text = whatHappened(ball);
  if (overDone(ball)) text += ` End of over ${ball.over}.`;
  if (!ball.wicket && (overDone(ball) || missed.length > 1)) text += ` ${score(ball)}.`;
  return { voice: 'caller', text: text + ending(ball), seq: ball.seq };
}

/** A wicket is worth stopping the expert for. */
export const interrupts = (balls: readonly BallEvent[], now: Line): boolean =>
  now.voice === 'expert' && balls.slice(-STILL_NEWS).some((b) => b.wicket && b.seq > now.seq);
