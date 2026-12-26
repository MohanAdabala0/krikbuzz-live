import { describe, expect, it } from 'vitest';
import { interrupts, type Line, nextLine } from '../../shared/cricket/spoken.js';
import { autoLine } from '../src/ai/commentary.js';
import { play } from './innings.js';

const withLine = (balls: ReturnType<typeof play>, text = 'A line about it.') =>
  balls.map((b) => ({ ...b, commentary: { text, source: 'ai' as const } }));

describe('spoken commentary', () => {
  it('starts with the newest ball, not the whole innings', () => {
    expect(nextLine(play('4 1 2'), null)).toEqual({ voice: 'caller', text: 'Two runs.', seq: 3 });
    expect(nextLine([], null)).toBeNull();
  });
  it('waits when there is nothing new', () => {
    const balls = withLine(play('1'));
    expect(nextLine(balls, nextLine(balls, null))).toBeNull();
  });
  it('lets the expert follow a big moment or the end of an over, once', () => {
    const balls = withLine(play('0 4'), 'Lovely timing.');
    const call = nextLine(balls, null)!;
    expect(call.text).toMatch(/^Four! /);
    const expert = nextLine(balls, call)!;
    expect(expert).toEqual({ voice: 'expert', text: 'Lovely timing.', seq: 2 });
    expect(nextLine(balls, expert)).toBeNull();
    const over = withLine(play('0 0 0 0 0 1'));
    expect(nextLine(over, null)!.text).toBe('One run. End of over 1. 1 for 0.');
    expect(nextLine(over, nextLine(over, null))!.voice).toBe('expert');
  });
  it('does not repeat the call when the written line is a template', () => {
    const [ball] = play('4');
    const say = (rest: string) => nextLine([{ ...ball!, commentary: { source: 'auto', text: `${autoLine(ball!)}${rest}` } }], { voice: 'caller', text: '', seq: 1 });
    expect(say('')).toBeNull();
    expect(say(' It is the first boundary in 14 balls.')!.text).toBe('It is the first boundary in 14 balls.');
    const [out] = play('w');
    const wicket = { ...out!, commentary: { source: 'auto' as const, text: `${autoLine(out!)} It ends a partnership of 0 off 1 ball.` } };
    expect(nextLine([wicket], { voice: 'caller', text: '', seq: 1 })!.text).toBe('It ends a partnership of 0 off 1 ball.');
  });
  it('carries on without the expert if the written line has not arrived', () => {
    const balls = play('4 1');
    expect(nextLine(balls, { voice: 'caller', text: '', seq: 1 })).toEqual({ voice: 'caller', text: 'One run.', seq: 2 });
  });
  it('skips balls it was too slow for, and gives the score instead', () => {
    expect(nextLine(play('1 4 0 2'), { voice: 'expert', text: '', seq: 1 })).toEqual({ voice: 'caller', text: 'Two runs. 7 for 0.', seq: 4 });
  });
  it('never skips a fresh wicket, and stops the expert for one', () => {
    const balls = play('4 1 w 0');
    const expert: Line = { voice: 'expert', text: '', seq: 1 };
    expect(nextLine(balls, expert)).toMatchObject({ seq: 3, text: expect.stringMatching(/^Out! .*, bowled\. 5 for 1\.$/) });
    expect(interrupts(balls, expert)).toBe(true);
    expect(interrupts(balls, { ...expert, seq: 3 })).toBe(false);
    expect(interrupts(balls, { ...expert, voice: 'caller' })).toBe(false);
  });
  it('says how the match ended', () => {
    expect(nextLine(play('4 6', 10), null)!.text).toMatch(/^Six! .* win the match!$/);
    expect(nextLine(play(Array(10).fill('w').join(' ')), null)!.text).toMatch(/end of the innings\.$/);
    expect(nextLine(play(Array(10).fill('w').join(' '), 1), null)!.text).toMatch(/tied!$/);
    expect(nextLine(play(Array(10).fill('w').join(' '), 9), null)!.text).toMatch(/win the match!$/);
  });
  it('stays close to the live score when talking takes longer than bowling', () => {
    const script = Array.from({ length: 110 }, (_, i) => (i % 17 === 16 ? 'w' : ['0', '1', '4', '2', '6', '1'][i % 6]!)).join(' ');
    const balls = withLine(play(script), 'A line of about seventy seven letters, which is what our commentary has on average.');
    let before: Line | null = null;
    // The clock of a listener: a ball every 2.5 seconds, 14 letters a second.
    for (let t = 2.5; t < balls.length * 2.5;) {
      const bowled = balls.slice(0, Math.floor(t / 2.5));
      const line = nextLine(bowled, before);
      if (!line) { t += 0.25; continue; }
      expect(bowled.length - line.seq).toBeLessThan(4);
      before = line;
      t += line.text.length / 14;
    }
    expect(before!.seq).toBeGreaterThan(balls.length - 4);
  });
});
