import { describe, expect, it } from 'vitest';
import {
  ANTI_GUESS_LOCK_DELAY_SEC,
  BattleStateMachine,
  DEFAULT_HP,
  GUARD_BLOCK_SP_GAIN,
  LIGHT_FAST_BONUS_SP,
  LIGHT_HIT_SP_GAIN,
  MATH_BREAK_COOLDOWN_SEC,
  PUNISH_WINDOW_DURATION,
  ROUND_TIME_SEC,
  TIER1_SP_COST,
  TIER2_SP_COST,
} from './BattleStateMachine';
import { AIController, createEmptyInput } from './AIController';
import type { BattleConfig } from './types';

function makeBattle(overrides: Partial<BattleConfig> = {}): BattleStateMachine {
  const bm = new BattleStateMachine({
    p1CharId: 'OP_ZORO',
    p2CharId: 'TQ_LUBO',
    arenaId: 'three_kingdoms_courtyard',
    mode: 'ONLINE_PVP',
    difficulty: 'NORMAL',
    roundsToWin: 2,
    seed: 202601,
    ...overrides,
  });
  for (let i = 0; i < 120; i++) {
    bm.step(1 / 60, [createEmptyInput(), createEmptyInput()]);
  }
  bm.fighters[0].lightMathCooldown = 0;
  bm.fighters[1].lightMathCooldown = 0;
  return bm;
}

describe('BattleStateMachine (Autonomous AI + Universal Math-Gated Combat)', () => {
  it('gates even Light Attacks with a 6s Math prompt: correct executes strike, wrong aborts with 0 damage', () => {
    const bm = makeBattle();
    bm.fighters[0].x = -40;
    bm.fighters[1].x = 40;

    // P1 AI requests a Light Attack -> MUST enter MATH_BREAK instead of dealing immediate damage!
    const atk = createEmptyInput();
    atk.lightAttack = true;
    bm.step(1 / 60, [atk, createEmptyInput()]);

    expect(bm.combatState).toBe('MATH_BREAK');
    expect(bm.mathSession).not.toBeNull();
    expect(bm.mathSession!.actionKind).toBe('light');
    expect(bm.mathSession!.timeLimitSec).toBe(6);
    expect(bm.mathSession!.spCost).toBe(0);
    expect(bm.fighters[1].hp).toBe(DEFAULT_HP); // No damage before answering!

    // Answer correctly & fast (1.0s <= 3.0s) -> executes Fast Crit 1.25x Light Attack!
    bm.mathSession!.elapsedSec = 1.0;
    const out = bm.submitMathChoice(bm.mathSession!.question.correct_key);
    expect(out).toBe('FAST_CORRECT');

    for (let i = 0; i < 20; i++) {
      bm.step(1 / 60, [createEmptyInput(), createEmptyInput()]);
    }
    const fastCritDmg = DEFAULT_HP - bm.fighters[1].hp;
    expect(fastCritDmg).toBeGreaterThan(25);
    expect(bm.fighters[0].sp).toBe(LIGHT_HIT_SP_GAIN + LIGHT_FAST_BONUS_SP);

    // Wrong answer on Light Attack -> 0 damage dealt, Stagger 0.6s, opens PUNISH_WINDOW!
    const bmWrong = makeBattle();
    bmWrong.fighters[0].x = -40;
    bmWrong.fighters[1].x = 40;
    bmWrong.step(1 / 60, [atk, createEmptyInput()]);
    const wrongChoice = bmWrong.mathSession!.question.choices.find(
      (c) => c.key !== bmWrong.mathSession!.question.correct_key
    )!;
    expect(bmWrong.submitMathChoice(wrongChoice.key)).toBe('WRONG');
    for (let i = 0; i < 35; i++) {
      bmWrong.step(1 / 60, [createEmptyInput(), createEmptyInput()]);
    }
    expect(bmWrong.fighters[1].hp).toBe(DEFAULT_HP); // Strictly 0 damage!
    expect(bmWrong.combatState).toBe('PUNISH_WINDOW');
    expect(bmWrong.punishTargetIndex).toBe(0);
  });

  it('pauses round timer during MATH_BREAK and applies Guard -65% reduction (+5 SP) on approved Light Attacks', () => {
    const bm = makeBattle();
    bm.fighters[0].x = -40;
    bm.fighters[1].x = 40;

    // Normal unblocked approved light hit
    const atk = createEmptyInput();
    atk.lightAttack = true;
    bm.step(1 / 60, [atk, createEmptyInput()]);
    const timerBefore = bm.roundTimerSec;
    for (let i = 0; i < 60; i++) {
      bm.step(1 / 60, [createEmptyInput(), createEmptyInput()]);
    }
    // Round clock MUST stay paused during MATH_BREAK!
    expect(bm.roundTimerSec).toBe(timerBefore);
    expect(bm.roundTimerSec).toBeLessThanOrEqual(ROUND_TIME_SEC);

    // Answer slowly (4.5s > 3.0s) -> NORMAL_CORRECT 1.0x
    bm.mathSession!.elapsedSec = 4.5;
    expect(bm.submitMathChoice(bm.mathSession!.question.correct_key)).toBe('NORMAL_CORRECT');
    for (let i = 0; i < 20; i++) {
      bm.step(1 / 60, [createEmptyInput(), createEmptyInput()]);
    }
    const unblockedDmg = DEFAULT_HP - bm.fighters[1].hp;
    expect(unblockedDmg).toBeGreaterThan(20);
    expect(bm.fighters[0].sp).toBe(LIGHT_HIT_SP_GAIN);

    // Now test against a Guarding opponent -> -65% dmg & +5 SP for defender!
    const bmGuard = makeBattle();
    bmGuard.fighters[0].x = -40;
    bmGuard.fighters[1].x = 40;
    const guardInp = createEmptyInput();
    guardInp.guard = true;
    for (let i = 0; i < 20; i++) {
      bmGuard.step(1 / 60, [createEmptyInput(), guardInp]);
    }
    bmGuard.step(1 / 60, [atk, guardInp]);
    bmGuard.mathSession!.elapsedSec = 4.5;
    bmGuard.submitMathChoice(bmGuard.mathSession!.question.correct_key);
    for (let i = 0; i < 20; i++) {
      bmGuard.step(1 / 60, [createEmptyInput(), guardInp]);
    }
    const blockedDmg = DEFAULT_HP - bmGuard.fighters[1].hp;
    expect(blockedDmg).toBeCloseTo(Math.round(unblockedDmg * 0.35), 1);
    expect(bmGuard.fighters[1].sp).toBe(GUARD_BLOCK_SP_GAIN);
  });

  it('awards FAST_CORRECT (+25 SP, 1.25x) vs NORMAL_CORRECT (+15 SP, 1.0x) on Tier 1/2 skills with 10s CD', () => {
    const bmFast = makeBattle();
    bmFast.fighters[0].sp = 50;
    expect(bmFast.tryTriggerMathBreak(0, 'tier1')).toBe(true);
    expect(bmFast.fighters[0].mathBreakCooldown).toBe(MATH_BREAK_COOLDOWN_SEC);

    bmFast.mathSession!.elapsedSec = 1.5;
    expect(bmFast.submitMathChoice(bmFast.mathSession!.question.correct_key)).toBe('FAST_CORRECT');
    expect(bmFast.submitMathChoice(bmFast.mathSession!.question.correct_key)).toBeNull(); // Anti double-tap!
    expect(bmFast.fighters[0].sp).toBe(50 - TIER1_SP_COST + 25);

    const bmNorm = makeBattle();
    bmNorm.fighters[0].sp = 50;
    bmNorm.tryTriggerMathBreak(0, 'tier1');
    bmNorm.mathSession!.elapsedSec = 5.5;
    expect(bmNorm.submitMathChoice(bmNorm.mathSession!.question.correct_key)).toBe('NORMAL_CORRECT');
    expect(bmNorm.fighters[0].sp).toBe(50 - TIER1_SP_COST + 15);
  });

  it('enforces anti-guessing (+1.5s lock & disables Crit) after >= 2 consecutive wrong answers across Light & Skill', () => {
    const bm = makeBattle();
    bm.fighters[0].sp = 100;

    // Wrong #1 on Light Attack
    expect(bm.tryTriggerMathBreak(0, 'light')).toBe(true);
    const w1 = bm.mathSession!.question.choices.find(
      (c) => c.key !== bm.mathSession!.question.correct_key
    )!;
    expect(bm.submitMathChoice(w1.key)).toBe('WRONG');
    expect(bm.fighters[0].consecutiveWrongCount).toBe(1);

    for (let i = 0; i < 35; i++) bm.step(1 / 60, [createEmptyInput(), createEmptyInput()]);
    expect(bm.combatState).toBe('PUNISH_WINDOW');
    expect(bm.punishWindowTimer).toBeLessThanOrEqual(PUNISH_WINDOW_DURATION);

    // Wrong #2 on Skill Tier 1
    bm.fighters[0].mathBreakCooldown = 0;
    bm.fighters[0].staggerTimer = 0;
    bm.combatState = 'NEUTRAL';
    bm.tryTriggerMathBreak(0, 'tier1');
    const w2 = bm.mathSession!.question.choices.find(
      (c) => c.key !== bm.mathSession!.question.correct_key
    )!;
    expect(bm.submitMathChoice(w2.key)).toBe('WRONG');
    expect(bm.fighters[0].consecutiveWrongCount).toBe(2);

    // Next prompt (Tier 2) MUST activate +1.5s lock and disable FAST_CORRECT Crit!
    bm.fighters[0].mathBreakCooldown = 0;
    bm.fighters[0].staggerTimer = 0;
    bm.combatState = 'NEUTRAL';
    bm.fighters[0].sp = 100;
    bm.tryTriggerMathBreak(0, 'tier2');
    expect(bm.fighters[0].sp).toBe(100 - TIER2_SP_COST);
    expect(bm.mathSession!.lockDelaySec).toBe(ANTI_GUESS_LOCK_DELAY_SEC);
    expect(bm.mathSession!.critDisabled).toBe(true);

    bm.mathSession!.elapsedSec = 0.8;
    expect(bm.submitMathChoice(bm.mathSession!.question.correct_key)).toBeNull(); // Locked!

    bm.mathSession!.elapsedSec = 2.0;
    expect(bm.submitMathChoice(bm.mathSession!.question.correct_key)).toBe('NORMAL_CORRECT');
    expect(bm.fighters[0].consecutiveWrongCount).toBe(0); // Reset on correct!
  });

  it('inflicts -5% HP recoil on TIMEOUT, safe exit on CANCELLED, and Autonomous AI automatically triggers math gates', () => {
    const bm = makeBattle();
    bm.tryTriggerMathBreak(0, 'light');
    for (let i = 0; i < 370; i++) {
      bm.step(1 / 60, [createEmptyInput(), createEmptyInput()]);
    }
    expect(bm.fighters[0].hp).toBe(DEFAULT_HP - 50); // Exact -5% HP recoil!

    // Safe Cancel on Light Attack -> 0 HP loss, 0 SP loss, returns cleanly to NEUTRAL
    const bmCancel = makeBattle();
    bmCancel.tryTriggerMathBreak(0, 'light');
    expect(bmCancel.cancelMathBreak()).toBe('CANCELLED');
    expect(bmCancel.fighters[0].hp).toBe(DEFAULT_HP);
    for (let i = 0; i < 25; i++) bmCancel.step(1 / 60, [createEmptyInput(), createEmptyInput()]);
    expect(bmCancel.combatState).toBe('NEUTRAL');

    // Autonomous P1 AI vs P2 AI automatically walks into range & opens a Math prompt without manual input!
    const bmAuto = makeBattle({ mode: 'VS_AI' });
    const p1Ai = new AIController('HARD', true);
    const p2Ai = new AIController('NORMAL', false);
    let prompted = false;
    for (let frame = 0; frame < 360; frame++) {
      const i1 = p1Ai.computeInput(bmAuto, 0, 1 / 60);
      const i2 = p2Ai.computeInput(bmAuto, 1, 1 / 60);
      bmAuto.step(1 / 60, [i1, i2]);
      if (bmAuto.combatState === 'MATH_BREAK' && bmAuto.mathSession?.activePlayerIndex === 0) {
        prompted = true;
        break;
      }
    }
    expect(prompted).toBe(true);
  });
});
