import { describe, expect, it } from 'vitest';
import { consistencyBand, consistencyScore, hoursToHold, projectedScores } from './consistency';

describe('consistency, as TrainerRoad scores it', () => {
  it('is 100 for the same hours every week, 0 for all or nothing', () => {
    expect(consistencyScore([5, 5, 5, 5])).toBe(100);
    // "Score 0 = 8 h or 0 h weeks" at 4 h a week
    expect(consistencyScore([8, 0, 8, 0])).toBe(0);
    // floored: never below 0
    expect(consistencyScore([12, 0, 0, 0])).toBe(0);
  });

  it('comes out as TrainerRoad’s own examples say', () => {
    // "Score 75 = mostly 3–5 h weeks" at 4 h a week
    expect(consistencyScore([3, 5, 3, 5, 3, 5])).toBeCloseTo(75, 6);
    // a plan with a 40%-lighter recovery week every fourth: about 80 (TrainerRoad says ~82)
    expect(consistencyScore([10, 10, 10, 6, 10, 10, 10, 6, 10, 10, 10, 6])).toBeCloseTo(80.75, 1);
  });

  it('counts weeks without riding, and has nothing to say without any', () => {
    expect(consistencyScore([6, 6, 0, 6])!).toBeLessThan(consistencyScore([6, 6, 6])!);
    expect(consistencyScore([0, 0])).toBeNull();
    expect(consistencyScore([])).toBeNull();
  });

  it('puts a score in its band', () => {
    expect(consistencyBand(0).id).toBe('erratic');
    expect(consistencyBand(19.9).id).toBe('erratic');
    expect(consistencyBand(20).id).toBe('uneven');
    expect(consistencyBand(45).id).toBe('moderate');
    expect(consistencyBand(64.9).id).toBe('moderate');
    expect(consistencyBand(65).id).toBe('steady');
    expect(consistencyBand(100).id).toBe('steady');
  });
});

describe('consistency, looking ahead', () => {
  const steady = Array(12).fill(5);

  it('scores each week ahead over the twelve to its end: a break counts while it’s in them', () => {
    const [a, b, c, d] = projectedScores(steady, [5, 5, 0, 0]);
    expect(a).toBe(100);
    expect(b).toBe(100);
    // one week off in twelve, then two: √(1/11) and √(2/10) of the average
    expect(c).toBeCloseTo(100 - 100 * Math.sqrt(1 / 11), 6);
    expect(d).toBeCloseTo(100 - 100 * Math.sqrt(2 / 10), 6);
    expect(d).toBeLessThan(65);
    // the weeks behind it slide out as the weeks ahead come in
    expect(projectedScores([0, ...Array(11).fill(5)], [5])).toEqual([100]);
    // fewer weeks behind than the window: what there is
    expect(projectedScores([4, 4], [4])).toEqual([100]);
  });

  it('finds the fewest hours in the light weeks that keep the score where it is', () => {
    // an hour in each of the two weeks keeps 65; half an hour doesn't
    expect(hoursToHold(steady, [5, 5, 0, 0], [2, 3], 65)).toBe(1);
    expect(projectedScores(steady, [5, 5, 1, 1])[3]).toBeGreaterThanOrEqual(65);
    expect(projectedScores(steady, [5, 5, 0.5, 0.5])[3]).toBeLessThan(65);
    // already holds with the weeks off
    expect(hoursToHold(steady, [5, 5, 0, 0], [2, 3], 50)).toBe(0);
    // what's done of the week under way is the least that week can be: 3 h there, so less in the next
    expect(hoursToHold(steady, [0, 0, 5, 5], [0, 1], 70)).toBe(1.5);
    expect(hoursToHold(steady, [0, 0, 5, 5], [0, 1], 70, { floors: [3] })).toBe(0.5);
    // weeks too uneven already: no amount holds it
    expect(hoursToHold([10, 0, 10, 0, 10, 0, 10, 0, 10, 0, 10], [10, 0], [1], 65)).toBeNull();
  });
});
