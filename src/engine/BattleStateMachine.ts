import { ARENA_MAP } from '../data/arenas';
import { ROSTER_MAP } from '../data/roster';
import { MathBreakGenerator } from '../math/MathBreakGenerator';
import type {
  ActiveProjectile,
  ArenaConfig,
  BattleConfig,
  ChoiceKey,
  CombatState,
  CutInBanner,
  FighterInput,
  FighterRuntime,
  FloatingText,
  MathActionKind,
  MathBreakSession,
  MathOutcome,
  MathTier,
} from './types';

export const STAGE_HALF_WIDTH = 450; // World X bounds [-450, +450]
export const GRAVITY = 2150;
export const JUMP_VELOCITY = 820;
export const DEFAULT_HP = 1000;
export const MAX_SP = 100;
export const ROUND_TIME_SEC = 75;
export const TIER1_SP_COST = 25;
export const TIER2_SP_COST = 50;
export const MATH_BREAK_COOLDOWN_SEC = 10.0;
export const LIGHT_MATH_PACING_COOLDOWN_SEC = 1.55;
export const SLOW_MOTION_SCALE = 0.18; // Within 0.15x - 0.2x spec
export const PUNISH_WINDOW_DURATION = 1.2;
export const PUNISH_STAGGER_DURATION = 0.6;
export const PUNISH_BONUS_MULT = 1.2; // +20% bonus damage
export const GUARD_LIGHT_DAMAGE_MULT = 0.35; // 65% damage reduction
export const LIGHT_HIT_SP_GAIN = 8;
export const LIGHT_FAST_BONUS_SP = 4;
export const GUARD_BLOCK_SP_GAIN = 5;
export const COUNTER_PERFECT_WINDOW = 0.18;
export const COUNTER_MATH_TIME_SEC = 5.0;
export const ANTI_GUESS_LOCK_DELAY_SEC = 1.5;

export interface BattleEventCallbacks {
  onHit?: (x: number, y: number, color: string, heavy: boolean, blocked: boolean) => void;
  onShieldBreak?: (x: number, y: number) => void;
  onUltiImpact?: (x: number, y: number, primary: string, secondary: string) => void;
  onSound?: (sfx: string) => void;
  onFloatingText?: (x: number, y: number, text: string, subtext: string | undefined, color: string, scale: number) => void;
  onMathStateChange?: (session: MathBreakSession | null) => void;
  onActionDecided?: (playerIndex: 0 | 1, actionKind: MathActionKind, outcome: MathOutcome) => void;
  onRoundEnd?: (winnerIndex: 0 | 1 | -1, roundNumber: number) => void;
  onMatchEnd?: (winnerIndex: 0 | 1) => void;
}

/**
 * Core 4-State Autonomous Combat & Math-Gated Execution Engine.
 *
 * Gameplay Architecture:
 * - Both fighters are piloted autonomously by Combat AI (movement, spacing, jump, dash, guard,
 *   combo selection, and skill timing).
 * - EVERY damage-dealing action (Light Attack, Skill Tier 1, Ulti Tier 2) MUST pass a 4-choice
 *   Math Gate:
 *   - Correct Answer -> Action executes (1.25x Fast Crit or 1.0x Normal).
 *   - Wrong Answer   -> Action fails (0 dmg, 0 SP), 0.6s Stagger + 1.2s Punish Window (+20% dmg),
 *                       anti-guessing penalty after >= 2 consecutive wrongs, AI moves to next action.
 *   - Timeout        -> Action fails, -5% Max HP backlash, 0.6s Stagger + Punish Window, AI moves on.
 *   - Cancelled      -> Player declines to execute; safe skip (no HP recoil, no Punish Window),
 *                       AI immediately transitions to its next tactical move.
 */
export class BattleStateMachine {
  public readonly config: BattleConfig;
  public readonly arena: ArenaConfig;
  public readonly mathGen: MathBreakGenerator;
  public fighters: [FighterRuntime, FighterRuntime];

  public combatState: CombatState = 'NEUTRAL';
  public roundNumber = 1;
  public roundTimerSec = ROUND_TIME_SEC;
  public roundPhase: 'INTRO' | 'FIGHTING' | 'ROUND_OVER' | 'MATCH_OVER' = 'INTRO';
  public phaseTimer = 1.4;
  public roundBannerText = 'HIỆP 1';

  public mathSession: MathBreakSession | null = null;
  public punishTargetIndex: 0 | 1 | null = null;
  public punishWindowTimer = 0;
  public resolveTimer = 0;

  // Game Feel: Hit-Stop (3-5 frames at 60fps), Camera Shake, Dynamic Camera Tracking
  public hitStopFrames = 0;
  public cameraShake = 0;
  public cameraX = 0;
  public cameraZoom = 1.0;
  public globalTime = 0;

  public cutIn: CutInBanner | null = null;
  public projectiles: ActiveProjectile[] = [];
  public floatingTexts: FloatingText[] = [];
  private nextEntityId = 1;

  private callbacks: BattleEventCallbacks;

  constructor(config: BattleConfig, callbacks: BattleEventCallbacks = {}) {
    this.config = config;
    this.arena = ARENA_MAP[config.arenaId];
    this.mathGen = new MathBreakGenerator({ seed: config.seed });
    this.callbacks = callbacks;

    const p1Cfg = ROSTER_MAP[config.p1CharId];
    const p2Cfg = ROSTER_MAP[config.p2CharId];
    if (!p1Cfg || !p2Cfg) {
      throw new Error(`Invalid character IDs: ${config.p1CharId}, ${config.p2CharId}`);
    }

    this.fighters = [
      this.createFighterRuntime(0, p1Cfg, -210, 1),
      this.createFighterRuntime(1, p2Cfg, 210, -1),
    ];

    if (config.mode === 'TRAINING') {
      this.fighters[0].sp = 50;
      this.fighters[1].sp = 25;
      this.roundPhase = 'FIGHTING';
      this.phaseTimer = 0;
      this.roundBannerText = '';
    }
  }

  private createFighterRuntime(
    playerIndex: 0 | 1,
    config: FighterRuntime['config'],
    x: number,
    facing: 1 | -1
  ): FighterRuntime {
    return {
      playerIndex,
      config,
      x,
      y: 0,
      vx: 0,
      vy: 0,
      facing,
      hp: DEFAULT_HP,
      maxHp: DEFAULT_HP,
      sp: 0,
      maxSp: MAX_SP,
      animState: 'IDLE',
      animTime: 0,
      stateTimer: 0,
      comboStep: 0,
      comboWindowTimer: 0,
      attackHasHit: false,
      pendingLightMult: 1.0,
      pendingLightIsCrit: false,
      attackCooldown: 0,
      dashCooldown: 0,
      dashTimer: 0,
      guarding: false,
      guardStartTime: -10,
      staggerTimer: 0,
      hitFlashTimer: 0,
      invulnTimer: 0,
      mathBreakCooldown: 0,
      lightMathCooldown: 0.4,
      aiIntentLabel: 'Quan sát đối thủ',
      aiNextPlanLabel: 'Đánh Thường (Combo 1/3)',
      consecutiveWrongCount: 0,
      correctMathCount: 0,
      fastCritCount: 0,
      wrongMathCount: 0,
      totalDamageDealt: 0,
      roundsWon: 0,
      afterimages: [],
    };
  }

  public isHumanControlledMath(playerIndex: 0 | 1): boolean {
    if (playerIndex === 0) return true;
    return this.config.mode === 'VS_P2';
  }

  public startNextRound(): void {
    this.roundNumber += 1;
    this.roundTimerSec = ROUND_TIME_SEC;
    this.combatState = 'NEUTRAL';
    this.mathSession = null;
    this.punishTargetIndex = null;
    this.punishWindowTimer = 0;
    this.resolveTimer = 0;
    this.cutIn = null;
    this.projectiles = [];
    this.floatingTexts = [];
    this.mathGen.resetRoundHistory();

    for (let i = 0; i < 2; i++) {
      const f = this.fighters[i];
      f.x = i === 0 ? -210 : 210;
      f.y = 0;
      f.vx = 0;
      f.vy = 0;
      f.facing = i === 0 ? 1 : -1;
      f.hp = DEFAULT_HP;
      f.sp = this.config.mode === 'TRAINING' ? 50 : 0;
      f.animState = 'IDLE';
      f.animTime = 0;
      f.stateTimer = 0;
      f.comboStep = 0;
      f.pendingLightMult = 1.0;
      f.pendingLightIsCrit = false;
      f.attackCooldown = 0;
      f.dashCooldown = 0;
      f.dashTimer = 0;
      f.guarding = false;
      f.staggerTimer = 0;
      f.hitFlashTimer = 0;
      f.invulnTimer = 0;
      f.mathBreakCooldown = 0;
      f.lightMathCooldown = 0.5;
      f.consecutiveWrongCount = 0;
      f.afterimages = [];
    }

    this.roundPhase = 'INTRO';
    this.phaseTimer = 1.3;
    this.roundBannerText = `HIỆP ${this.roundNumber}`;
    this.callbacks.onMathStateChange?.(null);
  }

  /**
   * Main fixed-timestep simulation step (60 Hz).
   */
  public step(rawDt: number, inputs: [FighterInput, FighterInput]): void {
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    this.globalTime += dt;

    if (this.cameraShake > 0) {
      this.cameraShake = Math.max(0, this.cameraShake - dt * 24);
    }

    this.updateFloatingTexts(dt);
    if (this.cutIn && this.cutIn.active) {
      this.cutIn.timer -= dt;
      if (this.cutIn.timer <= 0) {
        this.cutIn = null;
      }
    }

    if (this.hitStopFrames > 0) {
      this.hitStopFrames -= 1;
      return;
    }

    if (this.roundPhase === 'INTRO') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0.42) {
        this.roundBannerText = 'CHIẾN ĐẤU!';
      }
      if (this.phaseTimer <= 0) {
        this.roundPhase = 'FIGHTING';
        this.roundBannerText = '';
        this.callbacks.onSound?.('gong');
      }
      this.updateCamera(dt);
      return;
    }

    if (this.roundPhase === 'ROUND_OVER') {
      this.phaseTimer -= dt;
      this.stepPhysicsAndTimers(dt * 0.45);
      if (this.phaseTimer <= 0) {
        this.startNextRound();
      }
      this.updateCamera(dt);
      return;
    }

    if (this.roundPhase === 'MATCH_OVER') {
      this.stepPhysicsAndTimers(dt * 0.35);
      this.updateCamera(dt);
      return;
    }

    // Training Mode smooth SP & Dummy HP regeneration
    if (this.config.mode === 'TRAINING' && this.combatState === 'NEUTRAL') {
      if (this.fighters[0].sp < 100) this.fighters[0].sp = Math.min(100, this.fighters[0].sp + dt * 14);
      if (
        this.fighters[1].hp < DEFAULT_HP &&
        this.fighters[1].staggerTimer <= 0 &&
        this.fighters[1].animState === 'IDLE'
      ) {
        this.fighters[1].hp = Math.min(DEFAULT_HP, this.fighters[1].hp + dt * 140);
      }
    }

    // Cooldowns & Round Timer run in NEUTRAL & PUNISH_WINDOW (paused during MATH_BREAK & RESOLVE!)
    if (this.combatState === 'NEUTRAL' || this.combatState === 'PUNISH_WINDOW') {
      for (const f of this.fighters) {
        if (f.mathBreakCooldown > 0) f.mathBreakCooldown = Math.max(0, f.mathBreakCooldown - dt);
        if (f.lightMathCooldown > 0) f.lightMathCooldown = Math.max(0, f.lightMathCooldown - dt);
      }
      if (this.config.mode !== 'TRAINING') {
        this.roundTimerSec = Math.max(0, this.roundTimerSec - dt);
        if (this.roundTimerSec <= 0) {
          this.concludeRoundByTimeout();
          return;
        }
      }
    }

    if (this.combatState === 'MATH_BREAK') {
      this.stepMathBreak(dt, inputs);
    } else if (this.combatState === 'RESOLVE') {
      this.stepResolve(dt);
    } else {
      if (this.combatState === 'PUNISH_WINDOW') {
        this.punishWindowTimer -= dt;
        if (this.punishWindowTimer <= 0) {
          this.combatState = 'NEUTRAL';
          this.punishTargetIndex = null;
        }
      }
      this.stepNeutralCombat(dt, inputs);
    }

    this.updateCamera(dt);
  }

  /**
   * Opens the Math Execution Gate for ANY damage-dealing AI action:
   * - 'light': Light Combo strike (0 SP, 6.0s, Crit <= 3.0s)
   * - 'tier1': Skill Tier 1 (25 SP, 8.0s, Crit <= 4.0s, 10s cooldown)
   * - 'tier2': Ulti Tier 2 (50 SP, 12.0s, Crit <= 6.0s, 10s cooldown)
   */
  public tryTriggerMathBreak(playerIndex: 0 | 1, actionKind: MathActionKind): boolean {
    if (this.roundPhase !== 'FIGHTING') return false;
    const f = this.fighters[playerIndex];

    if (f.staggerTimer > 0 || f.animState === 'KNOCKBACK' || f.animState === 'DEFEAT') return false;

    const spCost = actionKind === 'tier2' ? TIER2_SP_COST : actionKind === 'tier1' ? TIER1_SP_COST : 0;
    if (f.sp < spCost) return false;

    if (actionKind === 'light') {
      if (f.lightMathCooldown > 0 || f.attackCooldown > 0 || f.dashTimer > 0) return false;
    } else {
      if (f.mathBreakCooldown > 0 && this.config.mode !== 'TRAINING') return false;
    }

    // Simultaneous Clash Check (for T1/T2 skills clashing against another active skill)
    if (this.combatState === 'MATH_BREAK' && this.mathSession && actionKind !== 'light') {
      const s = this.mathSession;
      if (
        s.activePlayerIndex !== playerIndex &&
        s.actionKind !== 'light' &&
        !s.isCounterMath &&
        !s.counterContestPending &&
        s.elapsedSec <= 0.65 &&
        !s.locked
      ) {
        const currentAct = this.fighters[s.activePlayerIndex];
        const actOriginalSp = currentAct.sp + s.spCost;
        if (f.sp > actOriginalSp) {
          currentAct.sp = Math.min(MAX_SP, currentAct.sp + s.spCost);
          this.launchMathBreakSession(playerIndex, actionKind, true);
        } else {
          f.sp = Math.max(0, f.sp - TIER1_SP_COST);
          s.counterContestPending = true;
          this.spawnFloatingText(f.x, 190, 'TRANH CHIÊU!', 'COUNTER MATH SẴN SÀNG', '#5ce1ff', 1.05);
          this.callbacks.onSound?.('charge');
          this.callbacks.onMathStateChange?.(s);
        }
        return true;
      }
      return false;
    }

    if (this.combatState !== 'NEUTRAL' && this.combatState !== 'PUNISH_WINDOW') {
      return false;
    }

    this.launchMathBreakSession(playerIndex, actionKind, false);
    return true;
  }

  private launchMathBreakSession(
    playerIndex: 0 | 1,
    actionKind: MathActionKind,
    counterContestPending: boolean
  ): void {
    const f = this.fighters[playerIndex];
    const opp = this.fighters[1 - playerIndex];
    const spCost = actionKind === 'tier2' ? TIER2_SP_COST : actionKind === 'tier1' ? TIER1_SP_COST : 0;

    if (spCost > 0) {
      f.sp = Math.max(0, f.sp - spCost);
      f.mathBreakCooldown = this.config.mode === 'TRAINING' ? 2.5 : MATH_BREAK_COOLDOWN_SEC;
    } else {
      f.lightMathCooldown = LIGHT_MATH_PACING_COOLDOWN_SEC;
    }

    f.animState = 'CHARGE';
    f.animTime = 0;
    f.vx = 0;
    f.guarding = false;
    f.facing = opp.x >= f.x ? 1 : -1;

    const antiGuessActive = f.consecutiveWrongCount >= 2;
    const question = this.mathGen.generateForAction(actionKind);
    const tier: MathTier = actionKind === 'tier2' ? 'tier2' : 'tier1';

    const nextComboNum = f.comboWindowTimer > 0 ? ((f.comboStep + 1) % 3) + 1 : 1;
    const actionLabel =
      actionKind === 'light'
        ? `Đánh Thường • Combo ${nextComboNum}/3`
        : actionKind === 'tier1'
        ? f.config.skills.t1Name
        : f.config.skills.t2Name;

    // Remember if opponent was currently inside PUNISH_WINDOW so approved strike gets +20% bonus!
    const wasPunishingOpponent =
      this.combatState === 'PUNISH_WINDOW' && this.punishTargetIndex === opp.playerIndex;
    if (!wasPunishingOpponent) {
      this.punishTargetIndex = null;
      this.punishWindowTimer = 0;
    }

    this.combatState = 'MATH_BREAK';

    this.mathSession = {
      activePlayerIndex: playerIndex,
      responderIndex: playerIndex,
      isCounterMath: false,
      actionKind,
      actionLabel,
      tier,
      spCost,
      question,
      elapsedSec: 0,
      timeLimitSec: question.time_limit_sec,
      fastThresholdSec: question.fast_threshold_sec,
      lockDelaySec: antiGuessActive ? ANTI_GUESS_LOCK_DELAY_SEC : 0,
      critDisabled: antiGuessActive,
      locked: false,
      selectedKey: null,
      outcome: null,
      counterContestPending,
      counterAttackerDefeated: false,
    };

    this.callbacks.onSound?.(actionKind === 'light' ? 'charge' : 'math_break');
    this.callbacks.onMathStateChange?.(this.mathSession);
  }

  /**
   * Player (or AI responder) submits one of A/B/C/D. Immediately locks to prevent double-tap.
   * Optional pingCompensationSec (capped at 0.15s) ensures fair Online PvP FAST_CORRECT evaluation.
   */
  public submitMathChoice(key: ChoiceKey, pingCompensationSec = 0): MathOutcome | null {
    if (this.combatState !== 'MATH_BREAK' || !this.mathSession) return null;
    const s = this.mathSession;
    if (s.locked) return null;
    if (s.lockDelaySec > 0 && s.elapsedSec < s.lockDelaySec) {
      return null;
    }

    s.locked = true;
    s.selectedKey = key;

    const isCorrect = key === s.question.correct_key;
    let outcome: MathOutcome;

    if (isCorrect) {
      const fairComp = Math.min(0.15, Math.max(0, pingCompensationSec));
      const effectiveElapsed = Math.max(0, s.elapsedSec - fairComp);
      const remaining = s.timeLimitSec - effectiveElapsed;
      const isFast = remaining > s.timeLimitSec * 0.5 && !s.critDisabled;
      outcome = isFast ? 'FAST_CORRECT' : 'NORMAL_CORRECT';
    } else {
      outcome = 'WRONG';
    }

    s.outcome = outcome;
    this.resolveMathOutcome(s);
    return outcome;
  }

  /**
   * Player declines to execute this AI move:
   * - For Light Attack: 0 SP lost, 0 HP recoil, no Punish Window -> AI skips to next move!
   * - For Tier 1/2 Skill: loses spent SP, 0 HP recoil, no Punish Window -> AI skips to next move!
   */
  public cancelMathBreak(): MathOutcome | null {
    if (this.combatState !== 'MATH_BREAK' || !this.mathSession) return null;
    const s = this.mathSession;
    if (s.locked) return null;

    s.locked = true;
    s.outcome = 'CANCELLED';
    this.resolveMathOutcome(s);
    return 'CANCELLED';
  }

  private stepMathBreak(dt: number, inputs: [FighterInput, FighterInput]): void {
    const s = this.mathSession;
    if (!s) {
      this.combatState = 'NEUTRAL';
      return;
    }

    const slowDt = dt * SLOW_MOTION_SCALE;
    const activator = this.fighters[s.activePlayerIndex];
    const opponent = this.fighters[1 - s.activePlayerIndex];

    activator.animTime += slowDt;
    opponent.animTime += slowDt;

    // Opponent AI can still hold Guard or Dash Evade (-10 SP) while waiting (cannot break the math panel)
    const oppInput = inputs[opponent.playerIndex];
    if (!s.isCounterMath) {
      if (oppInput.guard) {
        opponent.guarding = true;
        opponent.animState = 'GUARD';
      } else {
        opponent.guarding = false;
        if (opponent.animState === 'GUARD') opponent.animState = 'IDLE';
      }

      if (oppInput.dash && opponent.dashCooldown <= 0 && opponent.sp >= 10 && s.actionKind !== 'light') {
        opponent.sp -= 10;
        opponent.dashCooldown = 1.4;
        opponent.dashTimer = 0.22;
        opponent.animState = 'DASH';
        const awayDir = opponent.x >= activator.x ? 1 : -1;
        opponent.vx = awayDir * 560;
        this.spawnFloatingText(opponent.x, 150, 'NÉ ĐÒN!', '-10 SP', '#7ee8ff', 0.85);
        this.callbacks.onSound?.('dash');
      }

      if (opponent.dashTimer > 0) {
        opponent.dashTimer -= dt;
        opponent.x = clamp(opponent.x + opponent.vx * slowDt * 2.0, -STAGE_HALF_WIDTH, STAGE_HALF_WIDTH);
        if (opponent.dashTimer <= 0) {
          opponent.vx = 0;
          opponent.animState = opponent.guarding ? 'GUARD' : 'IDLE';
        }
      }
      if (opponent.dashCooldown > 0) opponent.dashCooldown -= dt;
    }

    // Real-time countdown for the math prompt
    if (!s.locked) {
      const prevSec = Math.ceil(s.timeLimitSec - s.elapsedSec);
      s.elapsedSec += dt;
      const curSec = Math.ceil(s.timeLimitSec - s.elapsedSec);
      if (curSec !== prevSec && curSec > 0 && curSec <= 3) {
        this.callbacks.onSound?.('tick');
      }

      if (s.elapsedSec >= s.timeLimitSec) {
        s.locked = true;
        s.outcome = 'TIMEOUT';
        this.resolveMathOutcome(s);
      }
    }
  }

  private resolveMathOutcome(s: MathBreakSession): void {
    const activator = this.fighters[s.activePlayerIndex];
    const opponent = this.fighters[1 - s.activePlayerIndex];
    const actName = activator.config.name;
    const oppName = opponent.config.name;

    // Counter Math (5s) resolution
    if (s.isCounterMath) {
      if (s.outcome === 'FAST_CORRECT' || s.outcome === 'NORMAL_CORRECT') {
        opponent.correctMathCount += 1;
        opponent.consecutiveWrongCount = 0;
        opponent.sp = Math.min(MAX_SP, opponent.sp + 15);
        activator.animState = 'HIT_STAGGER';
        activator.staggerTimer = 0.9;
        this.spawnFloatingText(
          opponent.x,
          210,
          `${oppName} giải đúng • PHÁ CHIÊU!`,
          'COUNTER MATH THÀNH CÔNG',
          '#54f7b8',
          1.15
        );
        this.callbacks.onSound?.('crit');
        this.callbacks.onMathStateChange?.(s);
        this.combatState = 'RESOLVE';
        this.resolveTimer = 1.15;
        return;
      } else {
        s.isCounterMath = false;
        s.outcome = s.counterAttackerDefeated ? 'NORMAL_CORRECT' : 'FAST_CORRECT';
      }
    }

    // Pending Counter Math handoff if both triggered T1/T2 simultaneously
    if (
      s.counterContestPending &&
      (s.outcome === 'FAST_CORRECT' || s.outcome === 'NORMAL_CORRECT')
    ) {
      s.counterContestPending = false;
      s.isCounterMath = true;
      s.counterAttackerDefeated = s.outcome === 'NORMAL_CORRECT';
      s.responderIndex = opponent.playerIndex;
      s.question = this.mathGen.generate('tier1');
      s.question.time_limit_sec = COUNTER_MATH_TIME_SEC;
      s.question.fast_threshold_sec = 2.5;
      s.elapsedSec = 0;
      s.timeLimitSec = COUNTER_MATH_TIME_SEC;
      s.fastThresholdSec = 2.5;
      s.lockDelaySec = 0;
      s.critDisabled = false;
      s.locked = false;
      s.selectedKey = null;
      s.outcome = null;
      this.callbacks.onSound?.('charge');
      this.callbacks.onMathStateChange?.(s);
      return;
    }

    const finalOutcome = s.outcome!;

    switch (finalOutcome) {
      case 'FAST_CORRECT':
      case 'NORMAL_CORRECT': {
        const isFast = finalOutcome === 'FAST_CORRECT';
        activator.consecutiveWrongCount = 0;
        activator.correctMathCount += 1;
        if (isFast) activator.fastCritCount += 1;

        if (s.actionKind === 'light') {
          // APPROVED LIGHT ATTACK! Execute fighter's Light Combo strike (+0.5s extended showcase)
          this.executeApprovedLightAttack(activator, opponent, isFast);
          this.spawnFloatingText(
            activator.x,
            235,
            isFast ? `${actName} giải đúng nhanh ⚡` : `${actName} giải đúng ✓`,
            isFast ? 'CRIT 1.25× • +4 SP' : undefined,
            isFast ? '#ffe159' : '#4ff29b',
            isFast ? 1.08 : 0.96
          );
          this.callbacks.onSound?.(isFast ? 'crit' : 'correct');
          this.combatState = 'RESOLVE';
          this.resolveTimer = 0.92; // +0.50s over previous 0.42s
        } else {
          // APPROVED SKILL TIER 1 (+0.75s) OR ULTI TIER 2 (+1.0s)!
          const spGain = isFast ? 25 : 15;
          activator.sp = Math.min(MAX_SP, activator.sp + spGain);

          const baseDmg =
            s.actionKind === 'tier1' ? activator.config.stats.t1BaseDmg : activator.config.stats.t2BaseDmg;
          const mult = isFast ? s.question.scoring_spec.fast_mult : s.question.scoring_spec.normal_mult;
          const isPunishHit = this.punishTargetIndex === opponent.playerIndex;
          const punishMult = isPunishHit ? PUNISH_BONUS_MULT : 1.0;
          const guardFactor = opponent.guarding && !isPunishHit ? 0.78 : 1.0;
          const finalDmg = Math.round(
            baseDmg *
              mult *
              punishMult *
              activator.config.stats.damageMult *
              (2 - opponent.config.stats.defense) *
              guardFactor
          );

          activator.animState = s.actionKind === 'tier1' ? 'SKILL_T1' : 'ULTI_T2';
          activator.animTime = 0;
          activator.stateTimer = s.actionKind === 'tier1' ? 1.5 : 2.08;
          activator.facing = opponent.x >= activator.x ? 1 : -1;

          const cutInDuration = s.actionKind === 'tier2' ? 2.15 : 1.55;
          this.cutIn = {
            active: true,
            playerIndex: activator.playerIndex,
            character: activator.config,
            skillName:
              s.actionKind === 'tier1' ? activator.config.skills.t1Name : activator.config.skills.t2Name,
            skillSubtitle:
              s.actionKind === 'tier1'
                ? activator.config.skills.t1Subtitle
                : activator.config.skills.t2Subtitle,
            tier: s.tier,
            isCrit: isFast,
            timer: cutInDuration,
            duration: cutInDuration,
          };

          const dir = opponent.x >= activator.x ? 1 : -1;
          this.projectiles.push({
            id: this.nextEntityId++,
            ownerIndex: activator.playerIndex,
            x: activator.x + dir * 65,
            y: 120,
            vx: dir * (s.actionKind === 'tier2' ? 580 : 640),
            vy: 0,
            radius: s.actionKind === 'tier2' ? 68 : 44,
            color: activator.config.auraColor,
            accentColor: activator.config.secondaryAuraColor,
            style: activator.config.weaponStyle,
            tier: s.tier,
            isCrit: isFast,
            life: s.actionKind === 'tier2' ? 2.6 : 2.2,
            maxLife: s.actionKind === 'tier2' ? 2.6 : 2.2,
            hitApplied: false,
            pendingDamage: finalDmg,
            pendingKnockback: isFast ? 520 : 320,
          });

          this.spawnFloatingText(
            activator.x,
            240,
            isFast ? `${actName} giải đúng nhanh ⚡` : `${actName} giải đúng ✓`,
            isFast ? `CRIT 1.25× • +${spGain} SP` : `1.0× DMG • +${spGain} SP`,
            isFast ? '#ffe159' : '#4ff29b',
            isFast ? 1.18 : 1.05
          );

          this.callbacks.onSound?.(isFast ? 'crit' : 'correct');
          this.combatState = 'RESOLVE';
          this.resolveTimer = s.actionKind === 'tier2' ? 2.25 : 1.68;
        }
        break;
      }

      case 'WRONG': {
        activator.consecutiveWrongCount += 1;
        activator.wrongMathCount += 1;
        activator.animState = 'HIT_STAGGER';
        activator.animTime = 0;
        activator.staggerTimer = PUNISH_STAGGER_DURATION;
        activator.guarding = false;
        activator.comboStep = 0;
        activator.comboWindowTimer = 0;

        this.callbacks.onShieldBreak?.(activator.x, 140);
        this.callbacks.onSound?.('wrong');
        this.spawnFloatingText(
          activator.x,
          230,
          `${actName} giải sai!`,
          activator.consecutiveWrongCount >= 2
            ? 'RẠN KHIÊN • KHÓA BẤM BỪA (+1.5s)!'
            : `HỤT ĐÒN • ${actName} CHUYỂN ĐÒN TIẾP!`,
          '#ff4d4f',
          1.08
        );

        this.combatState = 'RESOLVE';
        this.resolveTimer = 0.42;
        break;
      }

      case 'TIMEOUT': {
        const recoil = Math.round(activator.maxHp * 0.05); // Exact -5% HP backlash (-50 HP)
        activator.hp = Math.max(0, activator.hp - recoil);
        activator.consecutiveWrongCount += 1;
        activator.wrongMathCount += 1;
        activator.animState = 'HIT_STAGGER';
        activator.animTime = 0;
        activator.staggerTimer = PUNISH_STAGGER_DURATION;
        activator.guarding = false;
        activator.comboStep = 0;
        activator.comboWindowTimer = 0;

        this.callbacks.onShieldBreak?.(activator.x, 140);
        this.callbacks.onSound?.('wrong');
        this.spawnFloatingText(
          activator.x,
          230,
          `${actName} hết giờ! -${recoil} HP`,
          'PHẢN CHẤN -5% HP • PHẢN CÔNG +20%!',
          '#ff4d4f',
          1.12
        );

        this.combatState = 'RESOLVE';
        this.resolveTimer = 0.42;
        break;
      }

      case 'CANCELLED': {
        // Player chose NOT to execute the planned move -> safe transition to next action
        activator.animState = 'IDLE';
        activator.animTime = 0;
        activator.comboStep = 0;
        activator.comboWindowTimer = 0;
        this.spawnFloatingText(
          activator.x,
          210,
          `${actName} bỏ qua đòn!`,
          `AN TOÀN • ${actName} CHUYỂN HÀNH ĐỘNG TIẾP`,
          '#b8c4d4',
          0.95
        );
        this.callbacks.onSound?.('cancel');
        this.combatState = 'RESOLVE';
        this.resolveTimer = 0.3;
        break;
      }
    }

    this.callbacks.onActionDecided?.(s.activePlayerIndex, s.actionKind, finalOutcome);
    this.callbacks.onMathStateChange?.(s);
  }

  private executeApprovedLightAttack(
    attacker: FighterRuntime,
    defender: FighterRuntime,
    isFastCrit: boolean
  ): void {
    if (attacker.comboWindowTimer > 0) {
      attacker.comboStep = ((attacker.comboStep + 1) % 3) as 0 | 1 | 2;
    } else {
      attacker.comboStep = 0;
    }

    attacker.facing = defender.x >= attacker.x ? 1 : -1;
    attacker.animState = 'LIGHT_COMBO';
    attacker.animTime = 0;
    attacker.stateTimer = attacker.comboStep === 2 ? 0.88 : 0.82; // +0.50s longer showcase
    attacker.attackCooldown = attacker.comboStep === 2 ? 1.02 : 0.92;
    attacker.comboWindowTimer = 4.5; // Generous window so consecutive approved light hits chain Combo 1->2->3!
    attacker.attackHasHit = false;
    attacker.pendingLightMult = isFastCrit ? 1.25 : 1.0;
    attacker.pendingLightIsCrit = isFastCrit;

    // Lunge cleanly toward defender so approved math strikes connect crisply
    const dist = Math.abs(defender.x - attacker.x);
    const lungeSpd = dist > attacker.config.stats.reach ? 420 : attacker.comboStep === 2 ? 260 : 160;
    attacker.vx = attacker.facing * lungeSpd;

    this.callbacks.onSound?.('slash');
    if (isFastCrit) {
      attacker.sp = Math.min(MAX_SP, attacker.sp + LIGHT_FAST_BONUS_SP);
    }
  }

  /**
   * Autonomous simulated math resolution for non-human light attacks (P2 in VS_AI)
   * so P2 ALSO strictly obeys math-gated attacks (can Crit 1.25x OR fail & stagger into Punish Window!)
   * without constantly freezing P1's screen with non-interactive popups.
   */
  private resolveAiSimulatedLightAttack(attacker: FighterRuntime, defender: FighterRuntime): void {
    attacker.lightMathCooldown = LIGHT_MATH_PACING_COOLDOWN_SEC + 0.55;
    const atkName = attacker.config.name;

    const acc =
      this.config.difficulty === 'EASY'
        ? 0.56
        : this.config.difficulty === 'NORMAL'
        ? 0.72
        : 0.86;
    const critChance =
      attacker.consecutiveWrongCount >= 2
        ? 0
        : this.config.difficulty === 'EASY'
        ? 0.14
        : this.config.difficulty === 'NORMAL'
        ? 0.28
        : 0.46;

    // Deterministic roll from our seeded PRNG via a throwaway draw or Math.random
    const success = Math.random() < acc;

    if (success) {
      const isFast = Math.random() < critChance;
      attacker.consecutiveWrongCount = 0;
      attacker.correctMathCount += 1;
      if (isFast) attacker.fastCritCount += 1;

      this.executeApprovedLightAttack(attacker, defender, isFast);
      this.spawnFloatingText(
        attacker.x,
        220,
        isFast ? `${atkName} giải đúng nhanh ⚡` : `${atkName} giải đúng ✓`,
        undefined,
        isFast ? '#ffe159' : '#7ef5b4',
        0.84
      );
      this.callbacks.onActionDecided?.(
        attacker.playerIndex,
        'light',
        isFast ? 'FAST_CORRECT' : 'NORMAL_CORRECT'
      );
    } else {
      attacker.consecutiveWrongCount += 1;
      attacker.wrongMathCount += 1;
      attacker.animState = 'HIT_STAGGER';
      attacker.animTime = 0;
      attacker.staggerTimer = PUNISH_STAGGER_DURATION;
      attacker.guarding = false;
      attacker.comboStep = 0;

      this.combatState = 'PUNISH_WINDOW';
      this.punishTargetIndex = attacker.playerIndex;
      this.punishWindowTimer = PUNISH_WINDOW_DURATION;

      this.callbacks.onShieldBreak?.(attacker.x, 140);
      this.callbacks.onSound?.('wrong');
      this.spawnFloatingText(
        attacker.x,
        225,
        `${atkName} giải sai! ✗`,
        'CƠ HỘI PHẢN CÔNG +20% DMG!',
        '#ff6b6b',
        0.96
      );
      this.callbacks.onActionDecided?.(attacker.playerIndex, 'light', 'WRONG');
    }
  }

  private stepResolve(dt: number): void {
    const s = this.mathSession;
    this.resolveTimer -= dt;
    this.stepPhysicsAndTimers(dt);

    // Check melee contact for approved Light Attacks during RESOLVE!
    for (let i = 0; i < 2; i++) {
      const f = this.fighters[i];
      const opp = this.fighters[1 - i];
      if (f.animState === 'LIGHT_COMBO' && !f.attackHasHit && f.animTime >= 0.14 && f.animTime <= 0.58) {
        this.checkMeleeHit(f, opp);
      }
    }

    this.stepProjectiles(dt);
    if (this.checkRoundKO()) return;

    if (this.resolveTimer <= 0) {
      const outcome = s?.outcome;
      const activatorIdx = s?.activePlayerIndex ?? 0;

      this.mathSession = null;
      this.callbacks.onMathStateChange?.(null);

      if (outcome === 'WRONG' || outcome === 'TIMEOUT') {
        this.combatState = 'PUNISH_WINDOW';
        this.punishTargetIndex = activatorIdx;
        this.punishWindowTimer = PUNISH_WINDOW_DURATION;
      } else {
        this.combatState = 'NEUTRAL';
        this.punishTargetIndex = null;
      }
    }
  }

  private stepNeutralCombat(dt: number, inputs: [FighterInput, FighterInput]): void {
    for (let i = 0; i < 2; i++) {
      const f = this.fighters[i as 0 | 1];
      const opp = this.fighters[(1 - i) as 0 | 1];
      const inp = inputs[i];

      // 1. Skill Tier 2 (50 SP) -> Math Break Gate
      if (inp.ultiT2 && f.sp >= TIER2_SP_COST) {
        if (this.tryTriggerMathBreak(i as 0 | 1, 'tier2')) return;
      }
      // 2. Skill Tier 1 (25 SP) -> Math Break Gate
      if (inp.skillT1 && f.sp >= TIER1_SP_COST) {
        if (this.tryTriggerMathBreak(i as 0 | 1, 'tier1')) return;
      }

      if (f.staggerTimer > 0 || f.animState === 'KNOCKBACK' || f.animState === 'HIT_STAGGER') {
        f.guarding = false;
        continue;
      }

      if (f.animState !== 'DASH' && f.animState !== 'LIGHT_COMBO') {
        f.facing = opp.x >= f.x ? 1 : -1;
      }

      const inAttack = f.animState === 'LIGHT_COMBO' && f.stateTimer > 0;
      if (inp.guard && !inAttack && f.y === 0) {
        if (!f.guarding) {
          f.guardStartTime = this.globalTime;
        }
        f.guarding = true;
        f.animState = 'GUARD';
        f.vx *= 0.7;
        continue;
      } else {
        f.guarding = false;
      }

      // Autonomous Dash
      if (inp.dash && f.dashCooldown <= 0 && !inAttack) {
        const dir = inp.right ? 1 : inp.left ? -1 : f.facing;
        f.facing = dir as 1 | -1;
        f.vx = dir * (f.config.stats.speed * 2.15);
        f.dashTimer = 0.2;
        f.dashCooldown = 0.75;
        f.invulnTimer = 0.14;
        f.animState = 'DASH';
        f.animTime = 0;
        this.callbacks.onSound?.('dash');
      }

      // 3. Light Attack -> ALWAYS Gated by Math Execution!
      if (inp.lightAttack && f.attackCooldown <= 0 && f.lightMathCooldown <= 0 && f.dashTimer <= 0 && !inAttack) {
        if (this.isHumanControlledMath(i as 0 | 1)) {
          if (this.tryTriggerMathBreak(i as 0 | 1, 'light')) return;
        } else {
          this.resolveAiSimulatedLightAttack(f, opp);
          if (this.combatState !== 'NEUTRAL' && this.combatState !== 'PUNISH_WINDOW') return;
        }
      }

      // Autonomous Movement & Jump
      const inAttackNow = f.animState === 'LIGHT_COMBO' && f.stateTimer > 0;
      if (f.dashTimer <= 0 && !inAttackNow && f.staggerTimer <= 0) {
        const moveDir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
        f.vx = moveDir * f.config.stats.speed;

        if (inp.jump && f.y === 0) {
          f.vy = JUMP_VELOCITY;
          f.animState = 'JUMP';
          f.animTime = 0;
          this.callbacks.onSound?.('jump');
        } else if (f.y === 0) {
          if (moveDir !== 0) {
            if (f.animState !== 'WALK') {
              f.animState = 'WALK';
              f.animTime = 0;
            }
          } else if (f.animState !== 'IDLE') {
            f.animState = 'IDLE';
            f.animTime = 0;
          }
        }
      }

      // Active Hit Frame Check for currently executing approved Light Attack
      if (f.animState === 'LIGHT_COMBO' && !f.attackHasHit && f.animTime >= 0.14 && f.animTime <= 0.58) {
        this.checkMeleeHit(f, opp);
      }
    }

    this.stepPhysicsAndTimers(dt);
    this.stepProjectiles(dt);
    this.checkRoundKO();
  }

  private checkMeleeHit(attacker: FighterRuntime, defender: FighterRuntime): void {
    if (defender.invulnTimer > 0) return;

    const dx = defender.x - attacker.x;
    const dist = Math.abs(dx);
    const dy = Math.abs(defender.y - attacker.y);
    const inFront = dx * attacker.facing >= -35;
    const reach = attacker.config.stats.reach + (attacker.comboStep === 2 ? 32 : 16);

    if (inFront && dist <= reach && dy <= 118) {
      attacker.attackHasHit = true;

      const isPunishHit =
        (this.combatState === 'PUNISH_WINDOW' || this.combatState === 'RESOLVE') &&
        this.punishTargetIndex === defender.playerIndex;
      const comboMult = attacker.comboStep === 2 ? 1.32 : attacker.comboStep === 1 ? 1.12 : 1.0;
      const punishMult = isPunishHit ? PUNISH_BONUS_MULT : 1.0;
      const mathMult = attacker.pendingLightMult; // 1.25 on FAST_CORRECT, 1.0 on NORMAL_CORRECT

      const sonTinhArmorMult =
        defender.config.character_id === 'son_tinh' &&
        (defender.animState === 'CHARGE' ||
          defender.animState === 'LIGHT_COMBO' ||
          defender.animState === 'SKILL_T1' ||
          defender.animState === 'ULTI_T2')
          ? 0.86
          : 1.0;

      const rawDamage =
        attacker.config.stats.lightDmg *
        comboMult *
        mathMult *
        attacker.config.stats.damageMult *
        (2 - defender.config.stats.defense) *
        sonTinhArmorMult *
        punishMult;

      if (defender.guarding && !isPunishHit) {
        const isPerfectCounter = this.globalTime - defender.guardStartTime <= COUNTER_PERFECT_WINDOW;
        const dmg = Math.round(rawDamage * GUARD_LIGHT_DAMAGE_MULT); // 65% damage reduction
        defender.hp = Math.max(0, defender.hp - dmg);
        defender.sp = Math.min(MAX_SP, defender.sp + (isPerfectCounter ? 10 : GUARD_BLOCK_SP_GAIN));
        defender.vx = attacker.facing * 140;
        attacker.totalDamageDealt += dmg;

        if (isPerfectCounter) {
          attacker.animState = 'HIT_STAGGER';
          attacker.staggerTimer = 0.55;
          attacker.vx = -attacker.facing * 200;
          this.hitStopFrames = 4;
          const counterLabel =
            defender.config.character_id === 'son_tinh'
              ? 'VÁCH CHẮN SÓNG!'
              : defender.config.character_id === 'hai_ba_trung'
              ? 'THIẾT TƯỢNG HỘ GIÁ!'
              : defender.config.character_id === 'office_lady'
              ? 'TỪ CHỐI TĂNG CA!'
              : defender.config.character_id === 'it_guy'
              ? 'TƯỜNG LỬA PHẢN KÍCH!'
              : defender.config.character_id === 'mekong_girl'
              ? 'NÓN LÁ HẤT ĐÒN!'
              : 'PHẢN ĐÒN!';
          this.spawnFloatingText(defender.x, 195, counterLabel, '+10 SP', '#ffe066', 1.05);
          this.callbacks.onSound?.('counter');
        } else {
          this.hitStopFrames = 2;
          this.spawnFloatingText(defender.x, 175, `-${dmg}`, 'ĐỠ -65% • +5 SP', '#8ce0ff', 0.85);
          this.callbacks.onSound?.('guard');
        }
        this.callbacks.onHit?.(defender.x, 125 + defender.y, '#99e6ff', false, true);
      } else {
        const dmg = Math.round(rawDamage);
        defender.hp = Math.max(0, defender.hp - dmg);
        const bonusSp = attacker.config.character_id === 'hai_ba_trung' ? 2 : 0;
        attacker.sp = Math.min(MAX_SP, attacker.sp + LIGHT_HIT_SP_GAIN + bonusSp);
        attacker.totalDamageDealt += dmg;

        if (attacker.config.character_id === 'it_guy' && attacker.pendingLightIsCrit && attacker.mathBreakCooldown > 0) {
          attacker.mathBreakCooldown = Math.max(0, attacker.mathBreakCooldown - 1.5);
        }

        defender.hitFlashTimer = 0.26;
        const isFinisher = attacker.comboStep === 2 || attacker.pendingLightIsCrit;
        const hasSuperArmor =
          defender.config.character_id === 'hai_ba_trung' &&
          (defender.animState === 'SKILL_T1' || defender.animState === 'DASH');

        if (!hasSuperArmor) {
          if (attacker.comboStep === 2) {
            defender.animState = 'KNOCKBACK';
            defender.animTime = 0;
            defender.vx = attacker.facing * 350;
            defender.vy = 310;
            defender.staggerTimer = 0.68;
            this.hitStopFrames = 4;
            this.cameraShake = 11;
          } else {
            defender.animState = 'HIT_STAGGER';
            defender.animTime = 0;
            defender.vx = attacker.facing * (attacker.pendingLightIsCrit ? 200 : 140);
            defender.staggerTimer = 0.45;
            this.hitStopFrames = attacker.pendingLightIsCrit ? 4 : 3;
            this.cameraShake = attacker.pendingLightIsCrit ? 8 : 5;
          }
        }

        const sub = isPunishHit
          ? 'PHẢN CÔNG +20%!'
          : attacker.pendingLightIsCrit
          ? '⚡ CHÍ MẠNG 1.25×!'
          : attacker.comboStep === 2
          ? 'COMBO FINISHER!'
          : undefined;

        this.spawnFloatingText(
          defender.x,
          175 + defender.y,
          `-${dmg}`,
          sub,
          isPunishHit ? '#ff7043' : isFinisher ? '#ffe159' : '#ffffff',
          isPunishHit || isFinisher ? 1.08 : 0.94
        );
        this.callbacks.onHit?.(defender.x, 130 + defender.y, attacker.config.auraColor, isFinisher, false);
        this.callbacks.onSound?.(isFinisher ? 'heavy_hit' : 'hit');
      }
    }
  }

  private stepProjectiles(dt: number): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.life -= dt;
      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;

      const owner = this.fighters[pr.ownerIndex];
      const target = this.fighters[1 - pr.ownerIndex];

      if (!pr.hitApplied && Math.abs(pr.x - target.x) <= pr.radius + 54) {
        pr.hitApplied = true;
        target.hp = Math.max(0, target.hp - pr.pendingDamage);
        owner.totalDamageDealt += pr.pendingDamage;
        target.hitFlashTimer = 0.45;
        target.animState = 'KNOCKBACK';
        target.animTime = 0;
        const dir = pr.vx >= 0 ? 1 : -1;
        target.vx = dir * pr.pendingKnockback;
        target.vy = pr.isCrit ? 430 : 290;
        target.staggerTimer = pr.tier === 'tier2' ? 1.15 : pr.isCrit ? 0.92 : 0.78;

        // Batch 5 Signature Passives on Skill Hit
        if (owner.config.character_id === 'mekong_girl' && owner.hp > 0 && owner.hp < owner.maxHp) {
          const heal = pr.tier === 'tier2' ? 45 : 30;
          owner.hp = Math.min(owner.maxHp, owner.hp + heal);
          this.spawnFloatingText(owner.x, 225, `+${heal} HP`, 'LỘC MIỆT VƯỜN', '#6bff95', 0.92);
        } else if (owner.config.character_id === 'it_guy' && pr.isCrit && owner.mathBreakCooldown > 0) {
          owner.mathBreakCooldown = Math.max(0, owner.mathBreakCooldown - 2.0);
        } else if (owner.config.character_id === 'hai_ba_trung') {
          owner.sp = Math.min(MAX_SP, owner.sp + 4);
        }

        this.hitStopFrames = pr.isCrit || pr.tier === 'tier2' ? 5 : 4;
        this.cameraShake = pr.tier === 'tier2' ? 22 : pr.isCrit ? 16 : 11;

        this.spawnFloatingText(
          target.x,
          210 + target.y,
          `-${pr.pendingDamage}`,
          pr.isCrit ? '⚡ CHÍ MẠNG 1.25×!' : pr.tier === 'tier2' ? 'TUYỆT CHIÊU!' : 'KỸ NĂNG!',
          pr.isCrit ? '#ffe159' : pr.color,
          pr.tier === 'tier2' ? 1.38 : 1.2
        );

        if (pr.tier === 'tier2') {
          this.callbacks.onUltiImpact?.(target.x, 140 + target.y, pr.color, pr.accentColor);
          this.callbacks.onSound?.('ulti_impact');
        } else {
          this.callbacks.onHit?.(target.x, 140 + target.y, pr.color, true, false);
          this.callbacks.onSound?.('heavy_hit');
        }
        pr.life = 0;
      }

      if (pr.life <= 0 || Math.abs(pr.x) > STAGE_HALF_WIDTH + 220) {
        this.projectiles.splice(i, 1);
      }
    }
  }

  private stepPhysicsAndTimers(dt: number): void {
    for (const f of this.fighters) {
      f.animTime += dt;
      if (f.stateTimer > 0) {
        f.stateTimer -= dt;
        if (
          f.stateTimer <= 0 &&
          (f.animState === 'LIGHT_COMBO' || f.animState === 'SKILL_T1' || f.animState === 'ULTI_T2')
        ) {
          f.animState = f.y > 0 ? 'JUMP' : 'IDLE';
          f.animTime = 0;
        }
      }
      // Office Lady Passive (Áp Lực Deadline): faster cooldown tempo when HP < 50% or late in round
      const cdRate =
        f.config.character_id === 'office_lady' && (f.hp < f.maxHp * 0.5 || this.roundTimerSec < 35)
          ? 1.22
          : 1.0;
      if (f.attackCooldown > 0) f.attackCooldown = Math.max(0, f.attackCooldown - dt * cdRate);
      if (f.comboWindowTimer > 0) f.comboWindowTimer = Math.max(0, f.comboWindowTimer - dt);
      if (f.dashCooldown > 0) f.dashCooldown = Math.max(0, f.dashCooldown - dt * cdRate);
      if (f.hitFlashTimer > 0) f.hitFlashTimer = Math.max(0, f.hitFlashTimer - dt);
      if (f.invulnTimer > 0) f.invulnTimer = Math.max(0, f.invulnTimer - dt);

      if (f.dashTimer > 0) {
        f.dashTimer -= dt;
        if (Math.random() < 0.55) {
          f.afterimages.push({
            x: f.x,
            y: f.y,
            facing: f.facing,
            alpha: 0.72,
            tint: f.config.auraColor,
          });
        }
        if (f.dashTimer <= 0 && f.animState === 'DASH') {
          f.animState = 'IDLE';
          f.vx *= 0.25;
        }
      }

      if (f.staggerTimer > 0) {
        f.staggerTimer -= dt;
        if (f.staggerTimer <= 0 && (f.animState === 'HIT_STAGGER' || f.animState === 'KNOCKBACK')) {
          if (f.y === 0) {
            f.animState = 'IDLE';
            f.animTime = 0;
          }
        }
      }

      if ((f.animState === 'SKILL_T1' || f.animState === 'ULTI_T2') && Math.random() < 0.4) {
        f.afterimages.push({
          x: f.x,
          y: f.y,
          facing: f.facing,
          alpha: 0.65,
          tint: f.config.auraColor,
        });
      }

      for (let j = f.afterimages.length - 1; j >= 0; j--) {
        f.afterimages[j].alpha -= dt * 2.0;
        if (f.afterimages[j].alpha <= 0) f.afterimages.splice(j, 1);
      }

      f.x = clamp(f.x + f.vx * dt, -STAGE_HALF_WIDTH, STAGE_HALF_WIDTH);
      if (f.y > 0 || f.vy !== 0) {
        f.y += f.vy * dt;
        f.vy -= GRAVITY * dt;
        if (f.y <= 0) {
          f.y = 0;
          f.vy = 0;
          if (f.animState === 'JUMP' || f.animState === 'KNOCKBACK') {
            f.animState = f.staggerTimer > 0 ? 'HIT_STAGGER' : 'IDLE';
            f.animTime = 0;
          }
        }
      }

      if (f.y === 0 && (f.staggerTimer > 0 || f.animState === 'LIGHT_COMBO')) {
        f.vx *= Math.pow(0.015, dt);
      }
    }

    const [a, b] = this.fighters;
    const minDist = 78;
    const dist = Math.abs(b.x - a.x);
    if (dist < minDist && Math.abs(a.y - b.y) < 95) {
      const push = (minDist - dist) * 0.5;
      const dir = b.x >= a.x ? 1 : -1;
      a.x = clamp(a.x - dir * push, -STAGE_HALF_WIDTH, STAGE_HALF_WIDTH);
      b.x = clamp(b.x + dir * push, -STAGE_HALF_WIDTH, STAGE_HALF_WIDTH);
    }
  }

  private checkRoundKO(): boolean {
    if (this.config.mode === 'TRAINING') {
      for (const f of this.fighters) {
        if (f.hp <= 0) f.hp = 1;
      }
      return false;
    }

    const p1Dead = this.fighters[0].hp <= 0;
    const p2Dead = this.fighters[1].hp <= 0;
    if (!p1Dead && !p2Dead) return false;

    const winnerIdx: 0 | 1 | -1 = p1Dead && p2Dead ? -1 : p2Dead ? 0 : 1;
    this.concludeRound(winnerIdx, 'K.O.!');
    return true;
  }

  private concludeRoundByTimeout(): void {
    const h0 = this.fighters[0].hp;
    const h1 = this.fighters[1].hp;
    const winnerIdx: 0 | 1 | -1 = h0 > h1 ? 0 : h1 > h0 ? 1 : -1;
    this.concludeRound(winnerIdx, 'HẾT GIỜ!');
  }

  private concludeRound(winnerIdx: 0 | 1 | -1, label: string): void {
    this.combatState = 'NEUTRAL';
    this.mathSession = null;
    this.cutIn = null;
    this.callbacks.onMathStateChange?.(null);
    this.callbacks.onSound?.('ko');
    this.cameraShake = 20;

    if (winnerIdx === 0 || winnerIdx === 1) {
      this.fighters[winnerIdx].roundsWon += 1;
      this.fighters[winnerIdx].animState = 'VICTORY';
      this.fighters[winnerIdx].animTime = 0;
      this.fighters[1 - winnerIdx].animState = 'DEFEAT';
      this.fighters[1 - winnerIdx].animTime = 0;
    }

    this.roundBannerText = label;
    this.callbacks.onRoundEnd?.(winnerIdx, this.roundNumber);

    if (winnerIdx !== -1 && this.fighters[winnerIdx].roundsWon >= this.config.roundsToWin) {
      this.roundPhase = 'MATCH_OVER';
      this.phaseTimer = 99;
      this.callbacks.onMatchEnd?.(winnerIdx);
    } else {
      this.roundPhase = 'ROUND_OVER';
      this.phaseTimer = 2.4;
    }
  }

  private updateCamera(dt: number): void {
    const midX = (this.fighters[0].x + this.fighters[1].x) * 0.5;
    const targetCamX = clamp(midX * 0.45, -210, 210);
    const dist = Math.abs(this.fighters[0].x - this.fighters[1].x);
    const targetZoom =
      this.combatState === 'MATH_BREAK'
        ? 1.07
        : clamp(1.05 - (dist - 300) * 0.00025, 0.95, 1.06);

    this.cameraX += (targetCamX - this.cameraX) * Math.min(1, dt * 6);
    this.cameraZoom += (targetZoom - this.cameraZoom) * Math.min(1, dt * 5);
  }

  public spawnFloatingText(
    worldX: number,
    worldY: number,
    text: string,
    subtext: string | undefined,
    color: string,
    scale = 1.0
  ): void {
    this.floatingTexts.push({
      id: this.nextEntityId++,
      x: worldX,
      y: worldY,
      vy: 46,
      text,
      subtext,
      color,
      scale,
      life: 1.65,
      maxLife: 1.65,
    });
    this.callbacks.onFloatingText?.(worldX, worldY, text, subtext, color, scale);
  }

  private updateFloatingTexts(dt: number): void {
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.life -= dt;
      ft.y += ft.vy * dt;
      ft.vy *= Math.pow(0.2, dt);
      if (ft.life <= 0) this.floatingTexts.splice(i, 1);
    }
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
