import { describe, expect, it } from 'vitest';
import { MathBreakGenerator } from './MathBreakGenerator';

describe('MathBreakGenerator (Offline Smart 4-Choice Math Engine)', () => {
  it('is strictly deterministic when constructed with the same seed', () => {
    const genA = new MathBreakGenerator({ seed: 20261218 });
    const genB = new MathBreakGenerator({ seed: 20261218 });

    for (let i = 0; i < 40; i++) {
      const tier = i % 2 === 0 ? 'tier1' : 'tier2';
      expect(genA.generate(tier)).toEqual(genB.generate(tier));
    }
  });

  it('matches exact JSON schema and invariants across 2000 Tier 1 & Tier 2 questions', () => {
    const gen = new MathBreakGenerator({ seed: 987654321 });

    let prev1: string | null = null;
    let prev2: string | null = null;

    for (let i = 0; i < 2000; i++) {
      const tier = i < 1000 ? 'tier1' : 'tier2';
      if (i === 1000) {
        gen.resetRoundHistory();
        prev1 = null;
        prev2 = null;
      }

      const q = gen.generate(tier);

      // Schema checks
      expect(q.question_id).toMatch(/^Q_T[12]_\d{4}$/);
      expect(q.tier).toBe(tier);
      expect(q.time_limit_sec).toBe(tier === 'tier1' ? 8 : 12);
      expect(q.fast_threshold_sec).toBe(tier === 'tier1' ? 4.0 : 6.0);
      expect(q.scoring_spec).toEqual({
        fast_mult: 1.25,
        normal_mult: 1.0,
        wrong_mult: 0.0,
      });

      // Prompt length constraints
      const maxLen = tier === 'tier1' ? 32 : 42;
      expect(q.prompt_text.length).toBeLessThanOrEqual(maxLen);

      // Never divide by 0
      expect(q.prompt_text).not.toMatch(/÷\s*0\b/);

      // Never repeat same template_id > 2 times consecutively
      if (prev1 !== null && prev2 !== null && prev1 === prev2) {
        expect(q.template_id).not.toBe(prev1);
      }
      prev2 = prev1;
      prev1 = q.template_id;

      // 4 pairwise distinct integer choices with keys A, B, C, D
      expect(q.choices).toHaveLength(4);
      expect(q.choices.map((c) => c.key)).toEqual(['A', 'B', 'C', 'D']);

      const values = q.choices.map((c) => c.value);
      expect(new Set(values).size).toBe(4);
      for (const c of q.choices) {
        expect(Number.isInteger(c.value)).toBe(true);
        expect(c.label).toBe(String(c.value));
      }

      // Valid correct_key
      const correctChoice = q.choices.find((c) => c.key === q.correct_key);
      expect(correctChoice).toBeDefined();

      // Distractors are smart (reasonably close to correct answer)
      const ans = correctChoice!.value;
      const maxAllowedSpread = Math.max(25, Math.round(Math.abs(ans) * 0.45) + 12);
      for (const c of q.choices) {
        if (c.key !== q.correct_key) {
          expect(Math.abs(c.value - ans)).toBeLessThanOrEqual(maxAllowedSpread);
        }
      }
    }
  });

  it('covers all 3 Tier 1 templates and all 4 Tier 2 templates', () => {
    const gen = new MathBreakGenerator({ seed: 424242 });
    const seenT1 = new Set<string>();
    const seenT2 = new Set<string>();

    for (let i = 0; i < 80; i++) seenT1.add(gen.generate('tier1').template_id);
    gen.resetRoundHistory();
    for (let i = 0; i < 100; i++) seenT2.add(gen.generate('tier2').template_id);

    expect(seenT1).toEqual(new Set(['T1_ADD_SUB', 'T1_MUL_DIV_EXACT', 'T1_CHAIN_2OP']));
    expect(seenT2).toEqual(
      new Set(['T2_LINEAR_1VAR', 'T2_POW_ADD', 'T2_PCT_OF_INT', 'T2_CHAIN_3OP'])
    );
  });

  it('produces mathematically accurate answers for every prompt format', () => {
    const gen = new MathBreakGenerator({ seed: 1337 });

    for (let i = 0; i < 300; i++) {
      const q = gen.generate(i % 2 === 0 ? 'tier1' : 'tier2');
      const ans = q.choices.find((c) => c.key === q.correct_key)!.value;

      if (q.template_id === 'T2_LINEAR_1VAR') {
        const m = q.prompt_text.match(/^(\d+)x\s*([+-])\s*(\d+)\s*=\s*(-?\d+)\s*→\s*x = \?$/);
        expect(m).not.toBeNull();
        const a = Number(m![1]);
        const op = m![2];
        const b = Number(m![3]);
        const c = Number(m![4]);
        const lhs = op === '+' ? a * ans + b : a * ans - b;
        expect(lhs).toBe(c);
      } else if (q.template_id === 'T2_PCT_OF_INT') {
        const m = q.prompt_text.match(/^(\d+)%\s*×\s*(\d+)\s*=\s*\?$/);
        expect(m).not.toBeNull();
        expect((Number(m![1]) * Number(m![2])) / 100).toBe(ans);
      } else if (q.template_id === 'T2_POW_ADD') {
        const m = q.prompt_text.match(/^(\d+)([²³])\s*([+-])\s*(\d+)\s*=\s*\?$/);
        expect(m).not.toBeNull();
        const base = Number(m![1]);
        const exp = m![2] === '²' ? 2 : 3;
        const op = m![3];
        const c = Number(m![4]);
        const expected = op === '+' ? base ** exp + c : base ** exp - c;
        expect(expected).toBe(ans);
      } else {
        // Direct arithmetic expression evaluation
        const expr = q.prompt_text
          .replace(/\s*=\s*\?$/, '')
          .replace(/×/g, '*')
          .replace(/÷/g, '/');
        const evaluated = Function(`"use strict"; return (${expr});`)();
        expect(evaluated).toBe(ans);
      }
    }
  });
});
