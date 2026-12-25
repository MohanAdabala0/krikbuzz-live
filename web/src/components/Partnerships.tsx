import { type Stand, partnerships } from '../../../shared/cricket/context.js';
import type { BallEvent } from '../../../shared/events.js';

const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n] ?? 'th'}`;
const score = (p: { runs: number; balls: number }) => <><b>{p.runs}</b> <span>({p.balls})</span></>;

function Pair({ stand, biggest, playing }: { stand: Stand; biggest: number; playing: boolean }) {
  const [a, b] = stand.batters;
  const extras = stand.runs - a.runs - b.runs;
  const part = (runs: number, className: string) => runs > 0 && <i className={className} style={{ flexGrow: runs }} />;
  return (
    <li>
      <p className="sum">
        <span>{ordinal(stand.wicket)} wicket{playing && stand.unbroken && ', batting now'}</span>
        <span>{score(stand)}</span>
      </p>
      {/* The bar repeats the numbers around it, so screen readers skip it. */}
      <div className="pair-bar" aria-hidden="true" style={{ width: `${(stand.runs / biggest) * 100}%` }}>
        {part(a.runs, 'one')}{part(extras, 'rest')}{part(b.runs, 'two')}
      </div>
      <p className="batters">
        <span>{a.name} {score(a)}</span>
        {extras > 0 && <span className="extras">Extras {extras}</span>}
        <span>{b.name} {score(b)}</span>
      </p>
    </li>
  );
}

/** Who scored what while they batted together. `balls` is one innings. */
export function Partnerships({ balls, playing }: { balls: readonly BallEvent[]; playing: boolean }) {
  const stands = partnerships(balls);
  if (stands.length === 0) return null;
  const biggest = Math.max(1, ...stands.map((s) => s.runs));
  return (
    <section className={`pairs innings-${balls[0]!.innings}`}>
      <h3>Partnerships</h3>
      <p className="note">Runs each pair added together, with balls faced in brackets. A longer bar is a bigger partnership.</p>
      <ol>{stands.map((s) => <Pair key={s.wicket} stand={s} biggest={biggest} playing={playing} />)}</ol>
    </section>
  );
}
