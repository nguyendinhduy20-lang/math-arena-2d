import { describe, expect, it } from 'vitest';
import { computePostMatchStats, formatDamageNumber } from './postMatchUtils';

describe('postMatchUtils (Post-Match Statistics & S/A/B/C Rank Grading)', () => {
  it('awards S rank only on VICTORY with >=85% accuracy, <=2.2s avg speed, and >=1 question', () => {
    const s = computePostMatchStats(
      {
        correctMathCount: 9,
        wrongMathCount: 1,
        fastCritCount: 7,
        totalDamageDealt: 2150,
        totalMathResponseSec: 18.0,
        answeredMathCount: 10,
      },
      'VICTORY'
    );
    expect(s.accuracyPercent).toBe(90);
    expect(s.avgResponseSec).toBeCloseTo(1.8, 2);
    expect(s.rank).toBe('S');
    expect(s.rankColor).toBe('#FFAE00');

    // Too slow (> 2.2s) drops from S to A
    const slowA = computePostMatchStats(
      {
        correctMathCount: 9,
        wrongMathCount: 1,
        fastCritCount: 2,
        totalDamageDealt: 1950,
        totalMathResponseSec: 26.0,
        answeredMathCount: 10,
      },
      'VICTORY'
    );
    expect(slowA.rank).toBe('A');
    expect(slowA.rankColor).toBe('#00B8FF');
  });

  it('handles zero questions safely with no NaN/Infinity and never awards S rank', () => {
    const zeroWin = computePostMatchStats(
      {
        correctMathCount: 0,
        wrongMathCount: 0,
        fastCritCount: 0,
        totalDamageDealt: 0,
        totalMathResponseSec: 0,
        answeredMathCount: 0,
      },
      'VICTORY'
    );
    expect(zeroWin.totalQuestions).toBe(0);
    expect(zeroWin.accuracyPercent).toBe(0);
    expect(zeroWin.avgResponseSec).toBeNull();
    expect(zeroWin.rank).toBe('B');

    const zeroLoss = computePostMatchStats(
      {
        correctMathCount: 0,
        wrongMathCount: 0,
        fastCritCount: 0,
        totalDamageDealt: 0,
      },
      'DEFEAT'
    );
    expect(zeroLoss.rank).toBe('C');
    expect(zeroLoss.rankColor).toBe('#E6192E');
  });

  it('grades DRAW and DEFEAT accurately into B (>=55%) and C (<55%) and formats thousands', () => {
    const drawB = computePostMatchStats(
      {
        correctMathCount: 6,
        wrongMathCount: 4,
        fastCritCount: 3,
        totalDamageDealt: 1420,
        totalMathResponseSec: 19.5,
        answeredMathCount: 10,
      },
      'DRAW'
    );
    expect(drawB.accuracyPercent).toBe(60);
    expect(drawB.rank).toBe('B');
    expect(formatDamageNumber(drawB.totalDamageDealt)).toBe('1,420');

    const defeatC = computePostMatchStats(
      {
        correctMathCount: 2,
        wrongMathCount: 5,
        fastCritCount: 0,
        totalDamageDealt: 420,
        totalMathResponseSec: 24.5,
        answeredMathCount: 7,
      },
      'DEFEAT'
    );
    expect(defeatC.accuracyPercent).toBe(29);
    expect(defeatC.rank).toBe('C');
  });
});
