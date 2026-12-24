import type { BallEvent } from '../events.js';
import { applyDelivery, startInnings, startOver } from './engine.js';
import { TEAMS } from './teams.js';
import type { Delivery, InningsState, Team, WicketKind } from './types.js';

/** Both innings of one game. */
export interface GameState {
  first: InningsState;
  second: InningsState | null;
}

export const newGame = (battingFirst: Team, battingSecond: Team): GameState => ({
  first: startInnings(1, battingFirst, battingSecond, null), second: null,
});

export const currentInnings = (g: GameState): InningsState => g.second ?? g.first;

export const startSecondInnings = (g: GameState): GameState => ({
  ...g, second: startInnings(2, g.first.bowling, g.first.batting, g.first.runs + 1),
});

export const withInnings = (g: GameState, s: InningsState): GameState =>
  s.number === 1 ? { ...g, first: s } : { ...g, second: s };

/** Adds one ball, starting the over or the second innings if this ball is the first of it. */
export function playBall(game: GameState, innings: 1 | 2, bowler: string, delivery: Delivery): GameState {
  const g = innings === 2 && !game.second ? startSecondInnings(game) : game;
  let s = currentInnings(g);
  if (s.bowler === null) s = startOver(s, bowler);
  return withInnings(g, applyDelivery(s, delivery));
}

const teamNamed = (name: string): Team => {
  const team = TEAMS.find((t) => t.name === name);
  if (!team) throw new Error(`Unknown team ${name}`);
  return team;
};

/** Rebuilds a game in the browser from the balls the server sent. Needs every ball from the first. */
export function gameFromEvents(balls: readonly BallEvent[]): GameState | null {
  const opening = balls[0];
  if (!opening) return null;
  return balls.reduce((g, b) => playBall(g, b.innings, b.bowler, {
    bat: b.batRuns, ...b.extras,
    wicket: b.wicket && {
      kind: b.wicket.kind as WicketKind,
      out: b.wicket.player === b.batter ? 'striker' : 'nonStriker',
      ...(b.wicket.fielder ? { fielder: b.wicket.fielder } : {}),
    },
  }), newGame(teamNamed(opening.battingTeam), teamNamed(opening.bowlingTeam)));
}
