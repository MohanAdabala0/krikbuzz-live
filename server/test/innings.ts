import type { BallEvent } from '../../shared/events.js';
import { applyDelivery, formatOvers, isLegal, startInnings, startOver, totalRuns } from '../../shared/cricket/engine.js';
import { TEAMS } from '../../shared/cricket/teams.js';
import type { Delivery, InningsState } from '../../shared/cricket/types.js';
import { winChance } from '../../shared/cricket/winChance.js';

export const [home, away] = [TEAMS[0]!, TEAMS[1]!];

/** Bowls a ball and describes it the way the server does. */
export function bowl(s: InningsState, d: Delivery, seq: number): [InningsState, BallEvent] {
  const after = applyDelivery(s, d);
  const [batter, nonStriker] = [s.batters[s.striker]!.name, s.batters[s.nonStriker]!.name];
  return [after, {
    type: 'ball', matchId: 'demo', seq, game: 1, innings: s.number, battingTeam: s.batting.name, bowlingTeam: s.bowling.name,
    over: Math.floor(s.legalBalls / 6) + 1, ball: (s.legalBalls % 6) + 1, isLegal: isLegal(d),
    batter, nonStriker, bowler: s.bowler!, runs: totalRuns(d), batRuns: d.bat,
    extras: { wides: d.wides, noBalls: d.noBalls, byes: d.byes, legByes: d.legByes },
    wicket: d.wicket && { kind: d.wicket.kind, player: d.wicket.out === 'striker' ? batter : nonStriker, fielder: d.wicket.fielder ?? null },
    score: { runs: after.runs, wickets: after.wickets, overs: formatOvers(after.legalBalls), legalBalls: after.legalBalls, runRate: 0, target: s.target, requiredRate: null },
    winChance: winChance(after), at: '', commentary: null,
  }];
}

/** Plays the given balls from the start of an innings. With a target, the home team is chasing. 'w' is a wicket, 'ro' a run-out, 'wd' a wide, 'lb' a leg bye. */
export function play(script: string, target: number | null = null, firstSeq = 1): BallEvent[] {
  let s = startInnings(target === null ? 1 : 2, home, away, target);
  return script.split(' ').map((what, i) => {
    const d: Delivery = { bat: Number(what) || 0, wides: 0, noBalls: 0, byes: 0, legByes: 0, wicket: null };
    if (what === 'w') d.wicket = { kind: 'bowled', out: 'striker' };
    if (what === 'ro') d.wicket = { kind: 'run out', out: 'nonStriker', fielder: away.players[4]! };
    if (what === 'wd') d.wides = 1;
    if (what === 'lb') d.legByes = 1;
    if (s.bowler === null) s = startOver(s, away.bowlers[Math.floor(s.legalBalls / 6) % away.bowlers.length]!);
    const [after, ball] = bowl(s, d, firstSeq + i);
    s = after;
    return ball;
  });
}
