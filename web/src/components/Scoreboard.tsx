import { partnerships } from '../../../shared/cricket/context.js';
import { formatOvers, MAX_LEGAL_BALLS, requiredRate, runRate } from '../../../shared/cricket/engine.js';
import { currentInnings, type GameState } from '../../../shared/cricket/game.js';
import { sameStage } from '../../../shared/cricket/story.js';
import { canSpeak } from '../speech.js';
import type { Connection, MatchStore } from '../useMatch.js';
import { BallMark } from './BallMark.js';
import { WinMeter } from './WinMeter.js';

const time = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });

const status = (connection: Connection, lastBallAt: string) => ({
  live: 'Live',
  connecting: 'Connecting…',
  reconnecting: `Reconnecting. Score as of ${time.format(new Date(lastBallAt))}.`,
})[connection];

export function Scoreboard({ match, game, sound, onToggleSound, onShowLastMatch }: {
  match: MatchStore; game: GameState; sound: boolean; onToggleSound: () => void; onShowLastMatch: () => void;
}) {
  const s = currentInnings(game);
  const last = match.balls.at(-1)!;
  const striker = s.batters[s.striker]!;
  const partner = s.batters[s.nonStriker]!;
  const bowler = s.bowlers.find((b) => b.name === last.bowler)!;
  const need = requiredRate(s);
  const lastPair = partnerships(match.balls.filter((b) => b.innings === last.innings)).at(-1)!;
  // After a wicket the new pair starts from nothing. After the last one there is no new pair.
  const pair = lastPair.unbroken || s.complete ? lastPair : { runs: 0, balls: 0 };
  const then = sameStage(match.balls);
  const thisOver = match.balls.filter((b) => b.innings === last.innings && b.over === last.over);
  const moment = last.wicket ? 'wicket' : last.batRuns === 6 ? 'six' : last.batRuns === 4 ? 'four' : null;
  const ballsLeft = MAX_LEGAL_BALLS - s.legalBalls;

  return (
    <section className="board" aria-label="Scoreboard">
      {moment && <i className={`glow ${moment}`} key={last.seq} />}
      <div className="board-head">
        <p className={`status ${match.connection}`} role="status">{status(match.connection, last.at)}</p>
        {canSpeak && (
          <button className="sound" onClick={onToggleSound}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor" stroke="none" />
              {sound ? <path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" /> : <path d="M16.5 9.5l5 5M21.5 9.5l-5 5" />}
            </svg>
            {sound ? 'Mute' : 'Listen'}<span className="sr"> {sound ? 'the commentary' : 'to the commentary'}</span>
          </button>
        )}
      </div>
      <div className="total">
        <h2>{s.batting.name} <span>v {s.bowling.name}</span></h2>
        {/* The key restarts the short highlight each time the score changes. */}
        <p className="runs" key={`${s.runs}/${s.wickets}`}>{s.runs}<span>/</span>{s.wickets}</p>
        <p className="overs">{formatOvers(s.legalBalls)} <span>overs</span></p>
      </div>
      <p className="chase">
        {s.target === null
          ? <>Run rate <b>{runRate(s.runs, s.legalBalls).toFixed(2)}</b></>
          : s.complete ? 'Innings complete'
            : <>Need <b>{s.target - s.runs}</b> from <b>{ballsLeft}</b> balls, at <b>{need?.toFixed(2)}</b> an over</>}
      </p>
      {then && (
        <p className="chase then">
          {then.ahead === 0 ? 'Level with' : <><b>{Math.abs(then.ahead)}</b> {then.ahead > 0 ? 'ahead of' : 'behind'}</>}
          {' '}{then.team} at this stage (<b>{then.runs}/{then.wickets}</b>)
        </p>
      )}
      <WinMeter ball={last} />
      <dl className="crease">
        <div><dt>{striker.name} <abbr title="on strike">*</abbr></dt><dd>{striker.runs} <span>({striker.balls})</span></dd></div>
        <div><dt>{partner.name}</dt><dd>{partner.runs} <span>({partner.balls})</span></dd></div>
        <div className="pair"><dt>Partnership</dt><dd>{pair.runs} <span>({pair.balls})</span></dd></div>
        <div><dt>{bowler.name}</dt><dd>{bowler.wickets}-{bowler.runs} <span>({formatOvers(bowler.legalBalls)})</span></dd></div>
      </dl>
      <div className="this-over">
        <h3>Over {last.over}</h3>
        <ol>{thisOver.map((b) => <li key={b.seq}><BallMark ball={b} /></li>)}</ol>
      </div>
      {match.previousResult && (
        <button className="previous" onClick={onShowLastMatch}>
          <span>Last match: <b>{match.previousResult}</b></span> <span aria-hidden="true">›</span>
        </button>
      )}
    </section>
  );
}
