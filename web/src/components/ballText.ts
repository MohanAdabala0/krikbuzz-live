import type { BallEvent } from '../../../shared/events.js';

/** The short mark a scorer writes in the book, and the words for it. */
export function mark(b: BallEvent): { text: string; kind: 'wicket' | 'six' | 'four' | 'extra' | 'dot' | 'run'; spoken: string } {
  const runs = (n: number) => `${n} run${n === 1 ? '' : 's'}`;
  if (b.wicket) return { text: 'W', kind: 'wicket', spoken: `Wicket, ${b.wicket.player} ${b.wicket.kind}` };
  if (b.extras.noBalls) return { text: b.batRuns ? `${b.batRuns}nb` : 'nb', kind: 'extra', spoken: `No-ball, ${runs(b.runs)}` };
  if (b.extras.wides) return { text: b.extras.wides > 1 ? `${b.extras.wides}wd` : 'wd', kind: 'extra', spoken: `Wide, ${runs(b.runs)}` };
  if (b.batRuns === 6) return { text: '6', kind: 'six', spoken: 'Six' };
  if (b.batRuns === 4) return { text: '4', kind: 'four', spoken: 'Four' };
  if (b.extras.byes) return { text: `${b.extras.byes}b`, kind: 'extra', spoken: `Bye, ${runs(b.runs)}` };
  if (b.extras.legByes) return { text: `${b.extras.legByes}lb`, kind: 'extra', spoken: `Leg bye, ${runs(b.runs)}` };
  if (b.runs === 0) return { text: '·', kind: 'dot', spoken: 'No run' };
  return { text: String(b.runs), kind: 'run', spoken: runs(b.runs) };
}
