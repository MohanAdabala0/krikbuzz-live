import { describe, expect, it } from 'vitest';
import { figures, firstTeamChance, impacts, keyMoments, playerOfTheMatch, sameStage } from '../../shared/cricket/story.js';
import type { BallEvent } from '../../shared/events.js';
import { away, home, play } from './innings.js';

const times = (n: number, ball: string) => Array(n).fill(ball).join(' ');
/** A first innings by the away team, made by swapping the names, then the home team's chase. */
function match(first: string, chase: string): BallEvent[] {
  const opening = play(first).map((b) => ({ ...b, battingTeam: away.name, bowlingTeam: home.name }));
  return [...opening, ...play(chase, opening.at(-1)!.score.runs + 1, opening.length + 1)];
}

describe('key moments', () => {
  it('finds the balls that swung the match, in the order they were bowled', () => {
    const balls = play(`${times(5, '0')} w ${times(6, '1')} 6 0 0`);
    const moments = keyMoments(balls);
    expect(moments.map((m) => m.ball.seq)).toEqual([6, 13]);
    expect(moments.map((m) => m.team)).toEqual([away.name, home.name]);
    for (const m of moments) expect(m.after - m.before).toBeGreaterThanOrEqual(0.03);
  });
  it('says what a ball did for the team it helped, in either innings', () => {
    const balls = match(times(120, '1'), '6 6 w');
    const wicket = keyMoments(balls, 99).find((m) => m.ball.wicket)!;
    expect(wicket.team).toBe(away.name);
    expect(wicket.after).toBeCloseTo(firstTeamChance(balls.at(-1)!), 10);
  });
});

describe('player of the match', () => {
  it('gives the batter and the bowler equal and opposite shares of a ball', () => {
    const [good, bad] = [impacts(play('6'))[0]!, impacts(play('6')).at(-1)!];
    expect([good.name, bad.name]).toEqual([home.players[0], away.bowlers[0]]);
    expect(good.added).toBeCloseTo(-bad.added, 10);
  });
  it('credits a run-out to the fielder, not the bowler', () => {
    const list = impacts(play('ro'));
    expect(list[0]!.name).toBe(away.players[4]);
    expect(list.some((p) => p.name === away.bowlers[0])).toBe(false);
  });
  it('does not credit the batter for a wide or a leg bye', () => {
    expect(impacts(play('wd lb')).some((p) => p.team === home.name)).toBe(false);
  });
  it('comes from the winning team once the match is won', () => {
    const balls = match(`${times(119, '1')} 6`, `${times(17, '6')} 6 6 6 6`);
    expect(balls.at(-1)!.winChance).toBe(1);
    expect(playerOfTheMatch(balls)!.team).toBe(home.name);
  });
  it('describes what they did', () => {
    const balls = play('4 wd 0 1 w');
    expect(figures(balls, home.players[0]!)).toBe('5 off 3');
    expect(figures(balls, away.bowlers[0]!)).toBe('1 for 6');
  });
});

describe('the same stage of the other innings', () => {
  const first = `6 1 w ${times(9, '1')}`;
  it('has nothing to compare before the chase', () => expect(sameStage(play('6 1'))).toBeNull());
  it('compares after the same number of legal balls, ignoring wides', () => {
    expect(sameStage(match(first, '4 0'))).toEqual({ team: away.name, runs: 7, wickets: 0, ahead: -3 });
    expect(sameStage(match(first, '4 wd 4 0'))).toEqual({ team: away.name, runs: 7, wickets: 1, ahead: 2 });
  });
  it('stays on the final score of a team that was bowled out sooner', () => {
    const balls = match(`4 ${times(10, 'w')}`, times(12, '0'));
    expect(sameStage(balls)).toEqual({ team: away.name, runs: 4, wickets: 10, ahead: -4 });
  });
  it('waits for the first legal ball', () => expect(sameStage(match(first, 'wd'))).toBeNull());
});
