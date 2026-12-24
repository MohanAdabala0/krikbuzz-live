import type { CatchUp } from '../../../shared/events.js';

const some = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "3 fours and 1 six", leaving out whichever did not happen. */
const boundaries = (fours: number, sixes: number) =>
  [fours && some(fours, 'four'), sixes && (sixes === 1 ? '1 six' : `${sixes} sixes`)].filter(Boolean).join(' and ');

/** At most three names, or the card gets longer than the match. */
const names = (out: string[]) =>
  out.length <= 3 ? out.join(', ') : `${out.slice(-3).join(', ')} and ${out.length - 3} more`;

export function CatchUpCard({ news, onClose }: { news: CatchUp; onClose: () => void }) {
  const { latest, total } = news.results;
  return (
    <section className="catchup" aria-labelledby="catchup-title">
      <header>
        <h2 id="catchup-title">While you were away</h2>
        <button className="link" onClick={onClose}>Got it</button>
      </header>
      <ul>
        {latest.map((r) => <li key={r}>{r}.</li>)}
        {total > latest.length && <li>{some(total - latest.length, 'earlier match')} also finished.</li>}
        {news.innings.map((i) => (
          <li key={i.team}>
            <b>{i.team}</b> {i.score.startsWith(`${i.runs}/`)
              ? `are ${i.score} after ${i.overs} overs`
              : `added ${some(i.runs, 'run')} to reach ${i.score} after ${i.overs} overs`}
            {i.fours + i.sixes > 0 && `, with ${boundaries(i.fours, i.sixes)}`}.
            {i.out.length > 0 && ` Out: ${names(i.out)}.`}
          </li>
        ))}
      </ul>
    </section>
  );
}
