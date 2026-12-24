import type { BallEvent } from '../../../shared/events.js';

/** Never shows 0% or 100% while the match can still turn. */
export const percent = (chance: number): number =>
  chance <= 0 ? 0 : chance >= 1 ? 100 : Math.min(99, Math.max(1, Math.round(chance * 100)));

/** The chance of the team that batted first, so the colours stay with the same team all match. */
export const firstTeamChance = (b: BallEvent): number => (b.innings === 1 ? b.winChance : 1 - b.winChance);

export function WinMeter({ ball }: { ball: BallEvent }) {
  // A match saved on the phone by an older version has no win chance.
  if (ball.winChance === undefined) return null;
  const [first, second] = ball.innings === 1 ? [ball.battingTeam, ball.bowlingTeam] : [ball.bowlingTeam, ball.battingTeam];
  const a = percent(firstTeamChance(ball));
  return (
    <div className="win" role="img" aria-label={`Win chance: ${first} ${a}%, ${second} ${100 - a}%`}>
      <h3>Win chance</h3>
      <p><span className="team-a">{first} <b>{a}%</b></span><span className="team-b"><b>{100 - a}%</b> {second}</span></p>
      <div className="win-bar"><i className="a" style={{ flexGrow: a }} /><i className="b" style={{ flexGrow: 100 - a }} /></div>
    </div>
  );
}
