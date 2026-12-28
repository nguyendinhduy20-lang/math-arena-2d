export type PostMatchOutcome = 'VICTORY' | 'DEFEAT' | 'DRAW';
export type PostMatchRank = 'S' | 'A' | 'B' | 'C';

export interface FighterMatchStatsInput {
  correctMathCount: number;
  wrongMathCount: number;
  fastCritCount: number;
  totalDamageDealt: number;
  totalMathResponseSec?: number;
  answeredMathCount?: number;
}

export interface ComputedPostMatchStats {
  correctCount: number;
  wrongCount: number;
  totalQuestions: number;
  accuracyPercent: number;
  critCount: number;
  avgResponseSec: number | null;
  totalDamageDealt: number;
  rank: PostMatchRank;
  rankColor: string;
}

export const RANK_COLORS: Record<PostMatchRank, string> = {
  S: '#FFAE00',
  A: '#00B8FF',
  B: '#D6DDE6',
  C: '#E6192E',
};

/**
 * Computes Post-Match Rank (S / A / B / C) strictly per Tekken 8 Math Arena specification:
 * - S (#FFAE00): VICTORY, totalQuestions > 0, accuracy >= 85%, and avgResponseSec <= 2.2s
 * - A (#00B8FF): VICTORY, totalQuestions > 0, and accuracy >= 70%
 * - B (#D6DDE6): (totalQuestions > 0 && accuracy >= 55%) OR (VICTORY with accuracy < 70%)
 * - C (#E6192E): all remaining cases
 */
export function computeMatchRank(
  outcome: PostMatchOutcome,
  totalQuestions: number,
  accuracyPercent: number,
  avgResponseSec: number | null
): PostMatchRank {
  if (
    outcome === 'VICTORY' &&
    totalQuestions > 0 &&
    accuracyPercent >= 85 &&
    avgResponseSec !== null &&
    avgResponseSec <= 2.2
  ) {
    return 'S';
  }
  if (outcome === 'VICTORY' && totalQuestions > 0 && accuracyPercent >= 70) {
    return 'A';
  }
  if ((totalQuestions > 0 && accuracyPercent >= 55) || outcome === 'VICTORY') {
    return 'B';
  }
  return 'C';
}

/**
 * Safely computes all 4 Post-Match statistics + Rank without ever producing NaN or Infinity.
 */
export function computePostMatchStats(
  stats: FighterMatchStatsInput,
  outcome: PostMatchOutcome
): ComputedPostMatchStats {
  const correctCount = Math.max(0, Math.round(stats.correctMathCount || 0));
  const wrongCount = Math.max(0, Math.round(stats.wrongMathCount || 0));
  const totalQuestions = correctCount + wrongCount;
  const accuracyPercent =
    totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0;
  const critCount = Math.max(0, Math.round(stats.fastCritCount || 0));

  const answeredCount = Math.max(0, Math.round(stats.answeredMathCount || 0));
  const totalSec = Math.max(0, Number(stats.totalMathResponseSec || 0));
  const avgResponseSec =
    answeredCount > 0 && Number.isFinite(totalSec / answeredCount)
      ? totalSec / answeredCount
      : null;

  const totalDamageDealt = Math.max(0, Math.round(stats.totalDamageDealt || 0));
  const rank = computeMatchRank(outcome, totalQuestions, accuracyPercent, avgResponseSec);

  return {
    correctCount,
    wrongCount,
    totalQuestions,
    accuracyPercent,
    critCount,
    avgResponseSec,
    totalDamageDealt,
    rank,
    rankColor: RANK_COLORS[rank],
  };
}

export function formatDamageNumber(dmg: number): string {
  return Math.max(0, Math.round(dmg || 0)).toLocaleString('en-US');
}
