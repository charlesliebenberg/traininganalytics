import { describe, expect, it } from 'vitest';
import { consistencyBand, consistencyScore } from './consistency';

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
