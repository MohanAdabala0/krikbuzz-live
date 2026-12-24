import { describe, expect, it } from 'vitest';
import { currentInnings, type GameState, newGame, startSecondInnings, withInnings } from '../../shared/cricket/game.js';
import { applyDelivery, startOver } from '../../shared/cricket/engine.js';
import { TEAMS } from '../../shared/cricket/teams.js';
import { nextBall, winChance } from '../../shared/cricket/winChance.js';
import { planOver, seededRng } from '../src/cricket/simulate.js';

describe('win chance', () => {
  it('covers every possible next ball', () => {
    for (const s of [{ over: 0, tail: false }, { over: 10, tail: true }, { over: 19, tail: false }]) {
      expect(nextBall(s).reduce((sum, o) => sum + o.chance, 0)).toBeCloseTo(1, 10);
    }
  });
  it('is certain once the match is decided', () => {
    expect(winChance({ legalBalls: 60, wickets: 2, runs: 150, target: 150 })).toBe(1);
    expect(winChance({ legalBalls: 120, wickets: 2, runs: 148, target: 150 })).toBe(0);
    expect(winChance({ legalBalls: 60, wickets: 10, runs: 90, target: 150 })).toBe(0);
    expect(winChance({ legalBalls: 120, wickets: 5, runs: 149, target: 150 })).toBe(0.5);
  });
  it('rises with runs and falls with wickets', () => {
    const now = { legalBalls: 60, wickets: 3, runs: 80, target: 160 };
    expect(winChance({ ...now, runs: 90 })).toBeGreaterThan(winChance(now));
    expect(winChance({ ...now, wickets: 4 })).toBeLessThan(winChance(now));
    expect(winChance({ ...now, target: null, runs: 90 })).toBeGreaterThan(winChance({ ...now, target: null }));
  });
  it('comes true about as often as it says, over 1,500 matches', () => {
    const rng = seededRng(7);
    const groups = Array.from({ length: 5 }, () => ({ said: 0, won: 0, n: 0 }));
    for (let i = 0; i < 1_500; i++) {
      let game: GameState = newGame(TEAMS[i % TEAMS.length]!, TEAMS[(i + 1) % TEAMS.length]!);
      const said: { chance: number; first: boolean }[] = [];
      for (;;) {
        if (game.first.complete && !game.second) game = startSecondInnings(game);
        const s = currentInnings(game);
        if (s.complete) break;
        const over = planOver(s, rng);
        let next = startOver(s, over.bowler);
        for (const d of over.deliveries) next = applyDelivery(next, d);
        game = withInnings(game, next);
        // One look every five overs keeps the samples from being near copies of each other.
        if (!next.complete && next.legalBalls % 30 === 0) said.push({ chance: winChance(next), first: next.number === 1 });
      }
      const diff = game.first.runs - game.second!.runs;
      const firstWon = diff > 0 ? 1 : diff < 0 ? 0 : 0.5;
      for (const { chance, first } of said) {
        const g = groups[Math.min(4, Math.floor(chance * 5))]!;
        g.said += chance; g.won += first ? firstWon : 1 - firstWon; g.n += 1;
      }
    }
    for (const g of groups) {
      expect(g.n).toBeGreaterThan(200);
      expect(Math.abs(g.said / g.n - g.won / g.n)).toBeLessThan(0.05);
    }
  });
});
