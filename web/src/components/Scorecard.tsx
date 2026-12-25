import { useState } from 'react';
import type { GameState } from '../../../shared/cricket/game.js';
import { inningsView } from '../../../shared/cricket/scorecard.js';
import type { BallEvent } from '../../../shared/events.js';
import { Partnerships } from './Partnerships.js';

export function Scorecard({ game, balls }: { game: GameState; balls: readonly BallEvent[] }) {
  const [chosen, setChosen] = useState<1 | 2 | null>(null);
  const showing = game.second && chosen !== 1 ? game.second : game.first;
  const v = inningsView(showing);
  return (
    <div className="card">
      {game.second && (
        <div className="switch" role="group" aria-label="Innings">
          {[game.first, game.second].map((s) => (
            <button key={s.number} aria-pressed={showing.number === s.number} onClick={() => setChosen(s.number)}>
              {s.batting.short} {s.runs}/{s.wickets}
            </button>
          ))}
        </div>
      )}
      <table>
        <caption>{v.battingTeam} batting</caption>
        <thead><tr><th scope="col">Batter</th><th scope="col">Runs</th><th scope="col">Balls</th><th scope="col"><abbr title="Fours">4s</abbr></th><th scope="col"><abbr title="Sixes">6s</abbr></th><th scope="col"><abbr title="Strike rate: runs per 100 balls">SR</abbr></th></tr></thead>
        <tbody>
          {v.batters.map((b) => (
            <tr key={b.name}>
              <th scope="row">{b.name}{b.onStrike && ' *'}<small>{b.dismissal ?? 'not out'}</small></th>
              <td><b>{b.runs}</b></td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td><td>{b.strikeRate.toFixed(1)}</td>
            </tr>
          ))}
          <tr>
            <th scope="row">Extras<small>{v.extras.wides} wide, {v.extras.noBalls} no-ball, {v.extras.byes} bye, {v.extras.legByes} leg bye</small></th>
            <td><b>{v.extras.total}</b></td><td colSpan={4} />
          </tr>
        </tbody>
      </table>
      <table>
        <caption>{v.bowlingTeam} bowling</caption>
        <thead><tr><th scope="col">Bowler</th><th scope="col">Overs</th><th scope="col"><abbr title="Maidens: overs with no runs">M</abbr></th><th scope="col">Runs</th><th scope="col"><abbr title="Wickets">W</abbr></th><th scope="col"><abbr title="Economy: runs per over">Econ</abbr></th></tr></thead>
        <tbody>
          {v.bowlers.map((b) => (
            <tr key={b.name}>
              <th scope="row">{b.name}</th>
              <td>{b.overs}</td><td>{b.maidens}</td><td>{b.runs}</td><td><b>{b.wickets}</b></td><td>{b.economy.toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Partnerships balls={balls.filter((b) => b.innings === v.innings)} playing={!v.complete} />
      {v.fallOfWickets.length > 0 && (
        <section className="fow">
          <h3>Fall of wickets</h3>
          <ul>{v.fallOfWickets.map((f) => <li key={f.wicket}><b>{f.runs}/{f.wicket}</b> {f.batter}, {f.overs} overs</li>)}</ul>
        </section>
      )}
    </div>
  );
}
