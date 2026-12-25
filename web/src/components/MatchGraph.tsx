import { type PointerEvent, useState } from 'react';
import type { BallEvent } from '../../../shared/events.js';
import { MAX_LEGAL_BALLS } from '../../../shared/cricket/engine.js';
import { firstTeamChance } from '../../../shared/cricket/story.js';
import { percent } from './WinMeter.js';

const W = 380;
const H = 190;
const PAD = { left: 40, right: 10, top: 10, bottom: 24 };
const plotW = W - PAD.left - PAD.right;
const plotH = H - PAD.top - PAD.bottom;

interface Point { x: number; y: number; ball: BallEvent }
interface Line { className: string; points: Point[] }
interface ChartProps {
  title: string;
  lines: Line[];
  /** Where the x axis ends, in balls, and where to write the overs. */
  maxX: number;
  xTicks: { at: number; label: string }[];
  maxY: number;
  yTicks: { at: number; label: string }[];
  middle?: number;
  describe: (ball: BallEvent) => string;
}

function Chart({ title, lines, maxX, xTicks, maxY, yTicks, middle, describe }: ChartProps) {
  const [chosen, setChosen] = useState<BallEvent | null>(null);
  const px = (x: number) => PAD.left + (x / maxX) * plotW;
  const py = (y: number) => PAD.top + plotH - (y / maxY) * plotH;
  const all = lines.flatMap((l) => l.points);
  const marked = all.find((p) => p.ball.seq === chosen?.seq) ?? all.at(-1);
  if (!marked) return null;

  function follow(e: PointerEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * W;
    const y = ((e.clientY - box.top) / box.height) * H;
    const distance = (p: Point) => Math.abs(px(p.x) - x) + Math.abs(py(p.y) - y) / 4;
    setChosen(all.reduce((best, p) => (distance(p) < distance(best) ? p : best)).ball);
  }

  return (
    <figure className="graph">
      <figcaption>{title}</figcaption>
      <p className="readout">{describe(marked.ball)}</p>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}. ${describe(all.at(-1)!.ball)}`}
        onPointerMove={follow} onPointerDown={follow} onPointerLeave={() => setChosen(null)}>
        {yTicks.map((t) => (
          <g key={t.label}>
            <line className={t.at === middle ? 'grid strong' : 'grid'} x1={PAD.left} x2={W - PAD.right} y1={py(t.at)} y2={py(t.at)} />
            <text x={PAD.left - 6} y={py(t.at) + 4} textAnchor="end">{t.label}</text>
          </g>
        ))}
        {xTicks.map((t) => <text key={t.at} x={px(t.at)} y={H - 4} textAnchor="middle">{t.label}</text>)}
        <line className="cursor" x1={px(marked.x)} x2={px(marked.x)} y1={PAD.top} y2={PAD.top + plotH} />
        {lines.map((l) => (
          <polyline key={l.className} className={`line ${l.className}`} points={l.points.map((p) => `${px(p.x)},${py(p.y)}`).join(' ')} />
        ))}
        {lines.flatMap((l) => l.points.filter((p) => p.ball.wicket).map((p) => (
          <circle key={p.ball.seq} className={`wicket-dot ${l.className}`} cx={px(p.x)} cy={py(p.y)} r="4" />
        )))}
        <circle className="here" cx={px(marked.x)} cy={py(marked.y)} r="5" />
      </svg>
    </figure>
  );
}

export function MatchGraph({ balls }: { balls: BallEvent[] }) {
  const opening = balls[0]!;
  const teams = [opening.battingTeam, opening.bowlingTeam] as const;
  const has = (n: 1 | 2) => balls.filter((b) => b.innings === n);
  const overs = (n: number) => ({ at: n * 6, label: `${n}` });

  const runs = [1, 2].map((n) => ({
    className: n === 1 ? 'a' : 'b',
    points: has(n as 1 | 2).map((ball) => ({ x: ball.score.legalBalls, y: ball.score.runs, ball })),
  })).filter((l) => l.points.length > 0);
  const top = Math.max(100, Math.ceil(Math.max(...balls.map((b) => b.score.runs)) / 50) * 50);

  // The chase starts at the middle of the chart even if the first innings ended early.
  const chance = [{
    className: 'only',
    points: balls.filter((b) => b.winChance !== undefined).map((ball) => ({
      x: (ball.innings - 1) * MAX_LEGAL_BALLS + ball.score.legalBalls, y: firstTeamChance(ball) * 100, ball,
    })),
  }];
  const when = (b: BallEvent) => `${b.innings === 2 ? 'Chase, ' : ''}${b.score.overs} overs`;

  return (
    <section className="graphs" aria-label="Match graphs">
      <Chart title="Win chance" lines={chance} maxX={2 * MAX_LEGAL_BALLS} maxY={100} middle={50}
        xTicks={[{ at: 60, label: '10 overs' }, { at: 120, label: 'chase' }, { at: 180, label: '10 overs' }]}
        yTicks={[{ at: 0, label: '0%' }, { at: 50, label: '50%' }, { at: 100, label: '100%' }]}
        describe={(b) => {
          const first = percent(firstTeamChance(b));
          return `${when(b)}: ${first >= 50 ? `${teams[0]} ${first}%` : `${teams[1]} ${100 - first}%`}`;
        }} />
      <p className="note">The line shows {teams[0]}. Above the middle they are ahead, below it {teams[1]} are. Dots are wickets. Worked out from the score and how often each kind of ball happens in our matches, not by AI.</p>
      <p className="legend"><span className="team-a">{teams[0]}</span>{runs.length > 1 && <span className="team-b">{teams[1]}</span>}</p>
      <Chart title="Runs, over by over" lines={runs} maxX={MAX_LEGAL_BALLS} maxY={top}
        xTicks={[overs(5), overs(10), overs(15), overs(20)]}
        yTicks={[0, top / 2, top].map((n) => ({ at: n, label: `${n}` }))}
        describe={(b) => `${when(b)}: ${b.battingTeam} ${b.score.runs}/${b.score.wickets}`} />
      <details>
        <summary>Show these numbers as a table</summary>
        <table>
          <thead><tr><th scope="col">Over</th><th scope="col">Batting</th><th scope="col">Score</th><th scope="col">{teams[0]} win chance</th></tr></thead>
          <tbody>
            {[...Map.groupBy(balls, (b) => `${b.innings}.${b.over}`).values()].map((over) => over.at(-1)!).map((b) => (
              <tr key={b.seq}><th scope="row">{b.over}</th><td>{b.battingTeam}</td><td>{b.score.runs}/{b.score.wickets}</td>
                <td>{b.winChance === undefined ? '' : `${percent(firstTeamChance(b))}%`}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
