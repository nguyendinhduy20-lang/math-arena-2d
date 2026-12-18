import type {
  ChoiceKey,
  MathChoice,
  MathQuestion,
  MathTemplateId,
  MathTier,
} from '../engine/types';

export interface MathGeneratorOptions {
  seed?: number;
  allowNegative?: boolean;
}

const CHOICE_KEYS: ChoiceKey[] = ['A', 'B', 'C', 'D'];

const TIER1_TEMPLATES: MathTemplateId[] = [
  'T1_ADD_SUB',
  'T1_MUL_DIV_EXACT',
  'T1_CHAIN_2OP',
];

const TIER2_TEMPLATES: MathTemplateId[] = [
  'T2_LINEAR_1VAR',
  'T2_POW_ADD',
  'T2_PCT_OF_INT',
  'T2_CHAIN_3OP',
];

/**
 * Mulberry32 fast deterministic PRNG for 100% offline reproducible question generation.
 */
class SeededRNG {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)];
  }

  bool(prob = 0.5): boolean {
    return this.next() < prob;
  }

  shuffle<T>(arr: T[]): T[] {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
}

interface RawProblem {
  templateId: MathTemplateId;
  promptText: string;
  answer: number;
  smartCandidates: number[];
}

export class MathBreakGenerator {
  private rng: SeededRNG;
  private allowNegative: boolean;
  private questionCounter = 0;
  private recentTemplates: MathTemplateId[] = [];

  constructor(options: MathGeneratorOptions = {}) {
    const seed =
      options.seed !== undefined
        ? options.seed
        : Math.floor(Date.now() ^ (Math.random() * 0xffffffff));
    this.rng = new SeededRNG(seed);
    this.allowNegative = options.allowNegative ?? false;
  }

  /** Reset template history at the start of a new round. */
  public resetRoundHistory(): void {
    this.recentTemplates = [];
  }

  /** Generate a single MathQuestion strictly matching the specification JSON schema. */
  public generate(tier: MathTier): MathQuestion {
    const pool = tier === 'tier1' ? TIER1_TEMPLATES : TIER2_TEMPLATES;
    const templateId = this.pickTemplateNoTripleRepeat(pool);

    const problem = this.buildProblem(templateId);
    const distractors = this.buildSmartDistractors(problem.answer, problem.smartCandidates);

    const allValues = this.rng.shuffle([problem.answer, ...distractors]);
    const choices: MathChoice[] = CHOICE_KEYS.map((key, idx) => ({
      key,
      label: String(allValues[idx]),
      value: allValues[idx],
    }));

    const correctChoice = choices.find((c) => c.value === problem.answer)!;

    this.questionCounter += 1;
    const tierTag = tier === 'tier1' ? 'T1' : 'T2';
    const numTag = String(this.questionCounter).padStart(4, '0');

    const timeLimit = tier === 'tier1' ? 8 : 12;
    const fastThreshold = tier === 'tier1' ? 4.0 : 6.0;

    return {
      question_id: `Q_${tierTag}_${numTag}`,
      tier,
      time_limit_sec: timeLimit,
      fast_threshold_sec: fastThreshold,
      template_id: problem.templateId,
      prompt_text: problem.promptText,
      choices,
      correct_key: correctChoice.key,
      scoring_spec: {
        fast_mult: 1.25,
        normal_mult: 1.0,
        wrong_mult: 0.0,
      },
    };
  }

  /**
   * Generate a math question calibrated for ANY damage-dealing AI action:
   * - 'light': Fast 6.0s prompt (Fast Crit <= 3.0s) using clean Tier 1 arithmetic templates
   * - 'tier1': Skill Tier 1 (8.0s, Fast Crit <= 4.0s)
   * - 'tier2': Ulti Tier 2 (12.0s, Fast Crit <= 6.0s)
   */
  public generateForAction(actionKind: 'light' | MathTier): MathQuestion {
    if (actionKind === 'light') {
      const q = this.generate('tier1');
      return {
        ...q,
        time_limit_sec: 6,
        fast_threshold_sec: 3.0,
      };
    }
    return this.generate(actionKind);
  }

  /**
   * Ensures the same template_id NEVER repeats more than 2 times consecutively in a round.
   */
  private pickTemplateNoTripleRepeat(pool: readonly MathTemplateId[]): MathTemplateId {
    const n = this.recentTemplates.length;
    let blocked: MathTemplateId | null = null;
    if (n >= 2 && this.recentTemplates[n - 1] === this.recentTemplates[n - 2]) {
      blocked = this.recentTemplates[n - 1];
    }
    const allowed = blocked ? pool.filter((t) => t !== blocked) : pool;
    const chosen = this.rng.pick(allowed);
    this.recentTemplates.push(chosen);
    return chosen;
  }

  private buildProblem(templateId: MathTemplateId): RawProblem {
    switch (templateId) {
      case 'T1_ADD_SUB':
        return this.genT1AddSub();
      case 'T1_MUL_DIV_EXACT':
        return this.genT1MulDivExact();
      case 'T1_CHAIN_2OP':
        return this.genT1Chain2Op();
      case 'T2_LINEAR_1VAR':
        return this.genT2Linear1Var();
      case 'T2_POW_ADD':
        return this.genT2PowAdd();
      case 'T2_PCT_OF_INT':
        return this.genT2PctOfInt();
      case 'T2_CHAIN_3OP':
        return this.genT2Chain3Op();
    }
  }

  // =========================================================================
  // TIER 1 TEMPLATES (<= 32 chars, clean integers)
  // =========================================================================
  private genT1AddSub(): RawProblem {
    let a = this.rng.int(5, 50);
    let b = this.rng.int(5, 50);
    const isAdd = this.rng.bool(0.5);

    if (!isAdd && !this.allowNegative && a < b) {
      [a, b] = [b, a];
      if (a === b) a = Math.min(50, a + this.rng.int(3, 12));
    }

    const ans = isAdd ? a + b : a - b;
    const promptText = isAdd ? `${a} + ${b} = ?` : `${a} - ${b} = ?`;

    const candidates: number[] = [
      ans + 10,
      ans - 10,
      ans + 1,
      ans - 1,
      ans + 2,
      ans - 2,
      isAdd ? a + b - 10 : a - b + 10,
    ];
    if (this.allowNegative && ans !== 0) {
      candidates.push(-ans);
    }

    return { templateId: 'T1_ADD_SUB', promptText, answer: ans, smartCandidates: candidates };
  }

  private genT1MulDivExact(): RawProblem {
    const isMul = this.rng.bool(0.55);
    if (isMul) {
      const a = this.rng.int(2, 15);
      const b = this.rng.int(2, 12);
      const ans = a * b;
      const candidates = [
        (a + 1) * b,
        (a - 1) * b,
        a * (b + 1),
        a * (b - 1),
        ans + 10,
        ans - 10,
        ans + 2,
        ans - 2,
      ];
      return {
        templateId: 'T1_MUL_DIV_EXACT',
        promptText: `${a} × ${b} = ?`,
        answer: ans,
        smartCandidates: candidates,
      };
    } else {
      // Exact division: dividend = quotient * divisor, divisor >= 2 (NEVER 0!)
      const divisor = this.rng.int(2, 12);
      const quotient = this.rng.int(2, 15);
      const dividend = divisor * quotient;
      const candidates = [
        quotient + 1,
        quotient - 1,
        quotient + 2,
        quotient - 2,
        quotient + divisor,
        quotient + 10,
        divisor,
      ];
      return {
        templateId: 'T1_MUL_DIV_EXACT',
        promptText: `${dividend} ÷ ${divisor} = ?`,
        answer: quotient,
        smartCandidates: candidates,
      };
    }
  }

  private genT1Chain2Op(): RawProblem {
    const a = this.rng.int(3, 14);
    const b = this.rng.int(2, 9);
    const prod = a * b;
    const isAdd = this.rng.bool(0.5);
    const maxC = isAdd ? 35 : Math.max(5, Math.min(35, prod - 3));
    const c = this.rng.int(4, maxC);

    const ans = isAdd ? prod + c : prod - c;
    const op = isAdd ? '+' : '-';
    const promptText = `${a} × ${b} ${op} ${c} = ?`;

    // Order-of-operations mistake: a * (b +/- c), plus off-by-1 factor & +/-10
    const wrongOrder = isAdd ? a * (b + c) : a * (b - c);
    const candidates: number[] = [
      ans + 10,
      ans - 10,
      ans + 2,
      ans - 2,
      ans + 1,
      ans - 1,
      isAdd ? (a + 1) * b + c : (a + 1) * b - c,
      isAdd ? (a - 1) * b + c : (a - 1) * b - c,
      isAdd ? prod - c : prod + c,
    ];
    if (Math.abs(wrongOrder - ans) <= 60 && wrongOrder !== ans) {
      candidates.unshift(wrongOrder);
    }
    return {
      templateId: 'T1_CHAIN_2OP',
      promptText,
      answer: ans,
      smartCandidates: candidates,
    };
  }

  // =========================================================================
  // TIER 2 TEMPLATES (<= 42 chars, standard ×, ÷, ², ³ symbols, exact integers)
  // =========================================================================
  private genT2Linear1Var(): RawProblem {
    const a = this.rng.int(2, 9);
    const x = this.allowNegative ? this.rng.int(-10, 14) : this.rng.int(2, 15);
    const safeX = x === 0 ? 4 : x;
    const b = this.rng.int(3, 32);
    const isAdd = this.rng.bool(0.5);
    const c = isAdd ? a * safeX + b : a * safeX - b;

    const op = isAdd ? '+' : '-';
    const promptText = `${a}x ${op} ${b} = ${c} → x = ?`;

    const candidates: number[] = [
      safeX + 1,
      safeX - 1,
      safeX + 2,
      safeX - 2,
      safeX + 10,
    ];
    // Classic sign-flip mistake when moving b across '='
    const oppositeNum = isAdd ? c + b : c - b;
    if (oppositeNum % a === 0 && oppositeNum / a !== safeX) {
      candidates.unshift(oppositeNum / a);
    }
    if (this.allowNegative) {
      candidates.push(-safeX);
    }

    return {
      templateId: 'T2_LINEAR_1VAR',
      promptText,
      answer: safeX,
      smartCandidates: candidates,
    };
  }

  private genT2PowAdd(): RawProblem {
    const useCube = this.rng.bool(0.32);
    const base = useCube ? this.rng.int(2, 6) : this.rng.int(3, 14);
    const powVal = useCube ? base * base * base : base * base;
    const sym = useCube ? '³' : '²';

    const isAdd = this.rng.bool(0.55);
    const maxC = isAdd ? 45 : Math.max(4, Math.min(45, powVal - 2));
    const c = this.rng.int(3, maxC);

    const ans = isAdd ? powVal + c : powVal - c;
    const op = isAdd ? '+' : '-';
    const promptText = `${base}${sym} ${op} ${c} = ?`;

    // Plausible errors: confusing a² with 2*a, or (a±1)² ± c, or ±10, ±1, ±2
    const mulMistake = (useCube ? base * 3 : base * 2) + (isAdd ? c : -c);
    const basePlus = useCube ? (base + 1) ** 3 : (base + 1) ** 2;
    const baseMinus = useCube ? Math.max(1, base - 1) ** 3 : Math.max(1, base - 1) ** 2;

    const candidates: number[] = [
      ans + 10,
      ans - 10,
      ans + 2,
      ans - 2,
      ans + 1,
      ans - 1,
      isAdd ? basePlus + c : basePlus - c,
      isAdd ? baseMinus + c : baseMinus - c,
      isAdd ? powVal - c : powVal + c,
    ];
    if (Math.abs(mulMistake - ans) <= 50 && mulMistake !== ans) {
      candidates.push(mulMistake);
    }

    return {
      templateId: 'T2_POW_ADD',
      promptText,
      answer: ans,
      smartCandidates: candidates,
    };
  }

  private genT2PctOfInt(): RawProblem {
    const pctOptions = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 75, 80];
    const pct = this.rng.pick(pctOptions);
    // Choose a round number that guarantees (pct * base) % 100 === 0
    const basePool =
      pct % 10 === 0
        ? [40, 60, 80, 100, 120, 140, 150, 160, 180, 200, 250, 300, 400]
        : pct % 25 === 0
        ? [40, 80, 120, 160, 200, 240, 280, 320, 400]
        : [60, 80, 100, 120, 140, 160, 200, 240, 300, 400];
    const base = this.rng.pick(basePool);
    const ans = Math.round((pct * base) / 100);

    const promptText = `${pct}% × ${base} = ?`;

    const candidates: number[] = [
      Math.round(((pct + 5) * base) / 100),
      Math.round((Math.max(5, pct - 5) * base) / 100),
      Math.round(((pct + 10) * base) / 100),
      Math.round((Math.max(5, pct - 10) * base) / 100),
      ans + 10,
      ans - 10,
      ans + 5,
      ans - 5,
      ans + 2,
      ans - 2,
    ];

    return {
      templateId: 'T2_PCT_OF_INT',
      promptText,
      answer: ans,
      smartCandidates: candidates,
    };
  }

  private genT2Chain3Op(): RawProblem {
    const a = this.rng.int(3, 11);
    const b = this.rng.int(2, 8);
    const c = this.rng.int(2, 9);
    const d = this.rng.int(2, 7);
    const sum = a * b + c * d;
    const e = this.rng.int(4, Math.min(35, sum - 3));
    const ans = sum - e;

    const promptText = `${a}×${b} + ${c}×${d} - ${e} = ?`;

    // Order-of-ops mistake: ((a*b + c) * d - e) if close enough, plus factor offsets & +/-10
    const candidates: number[] = [
      ans + 10,
      ans - 10,
      ans + 2,
      ans - 2,
      ans + 1,
      ans - 1,
      (a + 1) * b + c * d - e,
      (a - 1) * b + c * d - e,
      a * b + (c + 1) * d - e,
      sum + e,
    ];

    return {
      templateId: 'T2_CHAIN_3OP',
      promptText,
      answer: ans,
      smartCandidates: candidates,
    };
  }

  /**
   * Picks 3 distinct, plausible smart distractors near the true answer.
   * Rejects duplicates, non-integers, wild outliers, and negatives when allowNegative=false.
   */
  private buildSmartDistractors(answer: number, rawCandidates: number[]): number[] {
    const chosen = new Set<number>();
    const maxSpread = Math.max(25, Math.round(Math.abs(answer) * 0.45) + 12);

    const shuffled = this.rng.shuffle(rawCandidates);
    for (const val of shuffled) {
      if (chosen.size >= 3) break;
      if (!Number.isInteger(val)) continue;
      if (val === answer) continue;
      if (!this.allowNegative && val < 0) continue;
      if (Math.abs(val - answer) > maxSpread) continue;
      chosen.add(val);
    }

    // Deterministic close fallback offsets if fewer than 3 survived filtering
    const fallbackOffsets = this.rng.shuffle([1, -1, 2, -2, 3, -3, 5, -5, 10, -10, 4, -4, 6, -6]);
    for (const offset of fallbackOffsets) {
      if (chosen.size >= 3) break;
      const candidate = answer + offset;
      if (candidate === answer) continue;
      if (!this.allowNegative && candidate < 0) continue;
      chosen.add(candidate);
    }

    // Ultimate safety guarantee (always 3 distinct integers)
    let step = 1;
    while (chosen.size < 3) {
      const cand = answer + step;
      if (cand !== answer && (this.allowNegative || cand >= 0)) {
        chosen.add(cand);
      }
      step += 1;
    }

    return Array.from(chosen).slice(0, 3);
  }
}
