import { BattleStateMachine, TIER1_SP_COST, TIER2_SP_COST } from './BattleStateMachine';
import type { Difficulty, FighterInput, MathActionKind, MathOutcome } from './types';

export function createEmptyInput(): FighterInput {
  return {
    left: false,
    right: false,
    jump: false,
    dash: false,
    guard: false,
    lightAttack: false,
    skillT1: false,
    ultiT2: false,
  };
}

/**
 * Autonomous Combat AI piloting BOTH Player 1's Champion and Player 2's Opponent!
 * - Handles all movement, spacing, dashing, jumping, reactive guarding, and move selection.
 * - Whenever a planned damage action fails (WRONG / TIMEOUT) or is skipped (CANCELLED),
 *   immediately advances to its next tactical maneuver (reposition / guard / dash)
 *   before queuing the next strike so combat flows naturally without robotic repetition.
 */
export class AIController {
  private difficulty: Difficulty;
  private isPlayerHero: boolean;
  private decisionTimer = 0;
  private currentAction: 'APPROACH' | 'RETREAT' | 'GUARD' | 'ATTACK' | 'SKILL_SETUP' = 'APPROACH';
  private postFailRepositionTimer = 0;
  private aiMathSolveTargetSec = 0;
  private aiMathWillBeCorrect = true;
  private trackedQuestionId = '';

  constructor(difficulty: Difficulty, isPlayerHero = false) {
    this.difficulty = difficulty;
    this.isPlayerHero = isPlayerHero;
  }

  public setDifficulty(diff: Difficulty): void {
    this.difficulty = diff;
  }

  /**
   * Called by BattleStateMachine after a Math Gate resolves so the AI smoothly transitions
   * to its next tactical action when an attack fails or is declined!
   */
  public notifyActionDecided(_actionKind: MathActionKind, outcome: MathOutcome): void {
    if (outcome === 'WRONG' || outcome === 'TIMEOUT' || outcome === 'CANCELLED') {
      // Shift cleanly to next tactical maneuver (guard / reposition / dash) before next strike!
      this.postFailRepositionTimer = outcome === 'CANCELLED' ? 0.75 : 0.95;
      this.currentAction = Math.random() < 0.55 ? 'RETREAT' : 'GUARD';
      this.decisionTimer = 0.55;
    } else {
      // Approved strike! Keep momentum high for follow-up combo or pressure!
      this.postFailRepositionTimer = 0;
      this.currentAction = 'APPROACH';
      this.decisionTimer = 0.25;
    }
  }

  public computeInput(bm: BattleStateMachine, myIndex: 0 | 1, dt: number): FighterInput {
    const inp = createEmptyInput();
    if (bm.roundPhase !== 'FIGHTING') return inp;

    const me = bm.fighters[myIndex];
    const opp = bm.fighters[1 - myIndex];

    // Passive sparring target for P2 in Training Mode (still guards occasionally so player sees all VFX)
    if (bm.config.mode === 'TRAINING' && myIndex === 1) {
      me.aiIntentLabel = 'Hình nhân tập luyện';
      me.aiNextPlanLabel = 'Chịu đòn & Hồi máu';
      if (opp.animState === 'LIGHT_COMBO' && Math.random() < 0.2) inp.guard = true;
      return inp;
    }

    // 1. Behavior during active MATH_BREAK state
    if (bm.combatState === 'MATH_BREAK' && bm.mathSession) {
      const s = bm.mathSession;

      // If this fighter is the responder AND is NOT human-controlled (AI opponent solving its T1/T2 skill)
      if (s.responderIndex === myIndex && !bm.isHumanControlledMath(myIndex) && !s.locked) {
        me.aiIntentLabel = 'Đang giải toán tụ chiêu...';
        me.aiNextPlanLabel = s.actionLabel;
        if (this.trackedQuestionId !== s.question.question_id) {
          this.trackedQuestionId = s.question.question_id;
          const accuracy =
            this.difficulty === 'EASY' ? 0.52 : this.difficulty === 'NORMAL' ? 0.72 : 0.88;
          this.aiMathWillBeCorrect = Math.random() < accuracy;

          const minTime =
            this.difficulty === 'EASY' ? 3.0 : this.difficulty === 'NORMAL' ? 2.2 : 1.5;
          const maxTime =
            this.difficulty === 'EASY' ? 5.6 : this.difficulty === 'NORMAL' ? 4.4 : 3.2;
          const rawTarget = minTime + Math.random() * (maxTime - minTime);
          this.aiMathSolveTargetSec = Math.max(
            s.lockDelaySec + 0.35,
            Math.min(s.timeLimitSec - 0.5, rawTarget)
          );
        }

        if (s.elapsedSec >= this.aiMathSolveTargetSec) {
          if (this.aiMathWillBeCorrect) {
            bm.submitMathChoice(s.question.correct_key);
          } else {
            const wrongChoice = s.question.choices.find((c) => c.key !== s.question.correct_key)!;
            bm.submitMathChoice(wrongChoice.key);
          }
        }
        return inp;
      }

      // If opponent is casting a big Skill T1/T2 and I'm P1 with >= 25 SP, trigger simultaneous Counter Math clash!
      if (
        s.activePlayerIndex !== myIndex &&
        s.actionKind !== 'light' &&
        !s.isCounterMath &&
        !s.counterContestPending &&
        s.elapsedSec <= 0.55 &&
        me.sp >= TIER1_SP_COST &&
        me.mathBreakCooldown <= 0
      ) {
        inp.skillT1 = true;
        bm.tryTriggerMathBreak(myIndex, 'tier1');
        me.aiIntentLabel = '⚡ Tranh chiêu Counter Math!';
        return inp;
      }

      // Otherwise defend smartly while the other fighter solves!
      if (s.activePlayerIndex !== myIndex) {
        me.aiIntentLabel = '🛡 Thủ thế chống chiêu';
        const guardProb = this.isPlayerHero
          ? 0.72
          : this.difficulty === 'EASY'
          ? 0.35
          : this.difficulty === 'NORMAL'
          ? 0.62
          : 0.84;
        if (Math.abs(opp.x - me.x) < 290 && Math.random() < guardProb) {
          inp.guard = true;
        } else if (me.sp >= 15 && me.dashCooldown <= 0 && s.actionKind !== 'light') {
          inp.dash = true;
        }
      } else {
        me.aiIntentLabel = `⏳ Chờ quyết định: ${s.actionLabel}`;
        me.aiNextPlanLabel = s.actionLabel;
      }
      return inp;
    }

    if (bm.combatState === 'RESOLVE') {
      me.aiIntentLabel = me.animState === 'HIT_STAGGER' ? '💫 Bị choáng!' : '⚡ Đang xả đòn!';
      return inp;
    }

    if (me.staggerTimer > 0) {
      me.aiIntentLabel = '💫 Choáng • Không thể đỡ';
      me.aiNextPlanLabel = 'Hồi phục tư thế';
      return inp;
    }

    const dx = opp.x - me.x;
    const dist = Math.abs(dx);
    const towardRight = dx > 0;
    const reach = me.config.stats.reach;

    // Update Next Planned Action Telemetry for HUD
    const canSpecial = me.mathBreakCooldown <= 0 || bm.config.mode === 'TRAINING';
    const nextComboNum = me.comboWindowTimer > 0 ? ((me.comboStep + 1) % 3) + 1 : 1;
    if (canSpecial && me.sp >= TIER2_SP_COST) {
      me.aiNextPlanLabel = `👑 Tuyệt Chiêu: ${me.config.skills.t2Name}`;
    } else if (canSpecial && me.sp >= TIER1_SP_COST) {
      me.aiNextPlanLabel = `🔥 Chiêu 1: ${me.config.skills.t1Name}`;
    } else {
      me.aiNextPlanLabel = `⚔ Đánh Thường (Combo ${nextComboNum}/3)`;
    }

    // 2. Post-Fail / Post-Cancel Repositioning (AI naturally performs its next non-attacking maneuver!)
    if (this.postFailRepositionTimer > 0) {
      this.postFailRepositionTimer -= dt;
      if (this.currentAction === 'GUARD') {
        me.aiIntentLabel = '🛡 Chuyển thế phòng thủ';
        inp.guard = true;
      } else {
        me.aiIntentLabel = '💨 Lùi nhịp tái định vị';
        inp.right = !towardRight;
        inp.left = towardRight;
        if (me.dashCooldown <= 0 && dist < 130) inp.dash = true;
      }
      return inp;
    }

    // 3. Capitalize aggressively on PUNISH_WINDOW (+20% DMG!)
    if (bm.combatState === 'PUNISH_WINDOW' && bm.punishTargetIndex === opp.playerIndex) {
      me.aiIntentLabel = '⚡ Trừng phạt phản công (+20% DMG)!';
      if (canSpecial && me.sp >= TIER2_SP_COST && dist < 390) {
        inp.ultiT2 = true;
        return inp;
      }
      if (canSpecial && me.sp >= TIER1_SP_COST && dist < 390) {
        inp.skillT1 = true;
        return inp;
      }
      if (dist > reach * 0.92) {
        inp.right = towardRight;
        inp.left = !towardRight;
        if (dist > reach * 1.4 && me.dashCooldown <= 0) inp.dash = true;
      } else {
        inp.lightAttack = true;
      }
      return inp;
    }

    // 4. Reactive Guard when opponent is actively swinging right in front!
    if (opp.animState === 'LIGHT_COMBO' && dist <= opp.config.stats.reach + 36) {
      const blockChance = this.isPlayerHero
        ? 0.68
        : this.difficulty === 'EASY'
        ? 0.24
        : this.difficulty === 'NORMAL'
        ? 0.52
        : 0.78;
      if (Math.random() < blockChance) {
        me.aiIntentLabel = '🛡 Tự động Đỡ đòn (-65% DMG)';
        inp.guard = true;
        return inp;
      }
    }

    // 5. Cast Skill Tier 1 (25 SP) or Ulti Tier 2 (50 SP) when SP ready & off cooldown!
    if (canSpecial && dist < 410 && me.lightMathCooldown <= 0.4) {
      const castRate = this.isPlayerHero
        ? 0.85
        : this.difficulty === 'EASY'
        ? 0.22
        : this.difficulty === 'NORMAL'
        ? 0.42
        : 0.65;
      if (me.sp >= TIER2_SP_COST && Math.random() < castRate * dt * 2.2) {
        me.aiIntentLabel = '👑 Tụ lực Tuyệt Chiêu!';
        inp.ultiT2 = true;
        return inp;
      }
      if (me.sp >= TIER1_SP_COST && Math.random() < castRate * dt * 1.9) {
        me.aiIntentLabel = '🔥 Tụ lực Kỹ Năng Cấp 1!';
        inp.skillT1 = true;
        return inp;
      }
    }

    // 6. Periodic Autonomous Footsies Decision
    this.decisionTimer -= dt;
    if (this.decisionTimer <= 0) {
      this.decisionTimer = this.isPlayerHero
        ? 0.24 + Math.random() * 0.22
        : this.difficulty === 'EASY'
        ? 0.46 + Math.random() * 0.34
        : this.difficulty === 'NORMAL'
        ? 0.28 + Math.random() * 0.24
        : 0.18 + Math.random() * 0.16;

      const r = Math.random();
      if (dist > reach * 1.05) {
        this.currentAction = r < 0.82 ? 'APPROACH' : r < 0.92 ? 'GUARD' : 'RETREAT';
      } else {
        if (r < 0.68) this.currentAction = 'ATTACK';
        else if (r < 0.84) this.currentAction = 'GUARD';
        else this.currentAction = 'RETREAT';
      }
    }

    switch (this.currentAction) {
      case 'APPROACH':
      case 'SKILL_SETUP':
        me.aiIntentLabel = dist > 240 ? '⚡ Lướt áp sát mục tiêu' : '⚔ Đang áp sát tầm đánh';
        inp.right = towardRight;
        inp.left = !towardRight;
        if (dist > 250 && me.dashCooldown <= 0 && Math.random() < 0.14) {
          inp.dash = true;
        }
        if (dist <= reach * 1.05 && me.lightMathCooldown <= 0) {
          inp.lightAttack = true;
        }
        break;

      case 'RETREAT':
        me.aiIntentLabel = '💨 Giữ khoảng cách chiến thuật';
        inp.right = !towardRight;
        inp.left = towardRight;
        if (Math.random() < 0.05 && me.y === 0) inp.jump = true;
        break;

      case 'GUARD':
        me.aiIntentLabel = '🛡 Giữ thế phòng thủ';
        inp.guard = true;
        break;

      case 'ATTACK':
        if (dist > reach * 0.96) {
          me.aiIntentLabel = '⚔ Áp sát tung đòn';
          inp.right = towardRight;
          inp.left = !towardRight;
        } else if (me.lightMathCooldown <= 0) {
          me.aiIntentLabel = `⚔ Tung Đánh Thường (Combo ${nextComboNum}/3)`;
          inp.lightAttack = true;
        } else {
          me.aiIntentLabel = '🛡 Chờ nhịp ra đòn';
          inp.guard = dist < reach * 0.85;
        }
        break;
    }

    return inp;
  }
}
