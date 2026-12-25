import type { BallEvent } from '../events.js';

/** The chance of the team that batted first, so both innings can be read as one line. */
export const firstTeamChance = (b: BallEvent): number => (b.innings === 1 ? b.winChance : 1 - b.winChance);

export interface Moment {
  ball: BallEvent;
  /** The team this ball helped, and its win chance before and after. */
  team: string;
  before: number;
  after: number;
}

/** How far each ball moved the match, helping one team and hurting the other. `balls` is one game from its first ball. */
function swings(balls: readonly BallEvent[]): Moment[] {
  return balls.map((ball, i) => {
    // Before the first ball, nobody is ahead.
    const [before, after] = [i === 0 ? 0.5 : firstTeamChance(balls[i - 1]!), firstTeamChance(ball)];
    const [first, second] = ball.innings === 1 ? [ball.battingTeam, ball.bowlingTeam] : [ball.bowlingTeam, ball.battingTeam];
    return after >= before ? { ball, team: first, before, after }
      : { ball, team: second, before: 1 - before, after: 1 - after };
  });
}

const size = (m: Moment): number => m.after - m.before;

/** The balls that changed the win chance most, in the order they were bowled. */
export const keyMoments = (balls: readonly BallEvent[], most = 3): Moment[] =>
  swings(balls)
    .filter((m) => size(m) >= 0.03)
    .sort((a, b) => size(b) - size(a))
    .slice(0, most)
    .sort((a, b) => a.ball.seq - b.ball.seq);

export interface Impact {
  name: string;
  team: string;
  /** Win chance this player added for their team, minus what they cost it. 0.25 is 25 points. */
  added: number;
}

/**
 * Adds up what each player did to the win chance. The batter and the bowler
 * share every ball: what one gains, the other loses. A run-out belongs to the
 * fielder, and a wide or a bye is not the batter's work.
 */
export function impacts(balls: readonly BallEvent[]): Impact[] {
  const players = new Map<string, Impact>();
  const add = (name: string, team: string, amount: number) => {
    const player = players.get(name) ?? { name, team, added: 0 };
    player.added += amount;
    players.set(name, player);
  };
  for (const m of swings(balls)) {
    const { ball } = m;
    const gain = m.team === ball.battingTeam ? size(m) : -size(m);
    if (ball.wicket?.kind === 'run out') {
      add(ball.wicket.player, ball.battingTeam, gain);
      add(ball.wicket.fielder!, ball.bowlingTeam, -gain);
      continue;
    }
    const { wides, byes, legByes } = ball.extras;
    if (byes + legByes > 0) continue;
    if (wides === 0 || ball.wicket) add(ball.batter, ball.battingTeam, gain);
    add(ball.bowler, ball.bowlingTeam, -gain);
  }
  return [...players.values()].sort((a, b) => b.added - a.added);
}

/** The player who added most. Once the match is won, only the winning team is considered, as in real cricket. */
export function playerOfTheMatch(balls: readonly BallEvent[]): Impact | null {
  const last = balls.at(-1);
  if (!last) return null;
  const winner = last.winChance === 1 ? last.battingTeam : last.winChance === 0 ? last.bowlingTeam : null;
  return impacts(balls).find((p) => winner === null || p.team === winner) ?? null;
}

/** What a player did, in one phrase: "72 off 49, 1 for 20". */
export function figures(balls: readonly BallEvent[], name: string): string {
  const faced = balls.filter((b) => b.batter === name);
  const bowled = balls.filter((b) => b.bowler === name);
  const sum = (list: BallEvent[], of: (b: BallEvent) => number) => list.reduce((n, b) => n + of(b), 0);
  const parts: string[] = [];
  if (faced.length) parts.push(`${sum(faced, (b) => b.batRuns)} off ${faced.filter((b) => !b.extras.wides).length}`);
  if (bowled.length) {
    const wickets = bowled.filter((b) => b.wicket && b.wicket.kind !== 'run out').length;
    parts.push(`${wickets} for ${sum(bowled, (b) => b.batRuns + b.extras.wides + b.extras.noBalls)}`);
  }
  return parts.join(', ');
}

/** In a chase: where the first team stood after the same number of legal balls. Null before the chase. */
export function sameStage(balls: readonly BallEvent[]) {
  const now = balls.at(-1);
  if (now?.innings !== 2) return null;
  const { legalBalls, runs } = now.score;
  // The ball that completed this stage. A team bowled out earlier stays on its final score.
  const first = balls.filter((b) => b.innings === 1);
  const then = first.find((b) => b.score.legalBalls === legalBalls && b.isLegal) ?? (legalBalls ? first.at(-1)! : null);
  if (!then) return null;
  return {
    team: then.battingTeam, runs: then.score.runs, wickets: then.score.wickets,
    /** How many runs the chasing team is ahead. Negative when behind. */
    ahead: runs - then.score.runs,
  };
}
