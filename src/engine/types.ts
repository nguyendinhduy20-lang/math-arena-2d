export type UniverseId = 'ONE_PIECE' | 'NARUTO' | 'THREE_KINGDOMS' | 'BONUS';

export type CombatState = 'NEUTRAL' | 'MATH_BREAK' | 'RESOLVE' | 'PUNISH_WINDOW';

export type FighterAnimState =
  | 'IDLE'
  | 'WALK'
  | 'DASH'
  | 'JUMP'
  | 'GUARD'
  | 'LIGHT_COMBO'
  | 'CHARGE'
  | 'SKILL_T1'
  | 'ULTI_T2'
  | 'HIT_STAGGER'
  | 'KNOCKBACK'
  | 'VICTORY'
  | 'DEFEAT';

export type MathTier = 'tier1' | 'tier2';
export type MathActionKind = 'light' | 'tier1' | 'tier2';

export type MathTemplateId =
  | 'T1_ADD_SUB'
  | 'T1_MUL_DIV_EXACT'
  | 'T1_CHAIN_2OP'
  | 'T2_LINEAR_1VAR'
  | 'T2_POW_ADD'
  | 'T2_PCT_OF_INT'
  | 'T2_CHAIN_3OP';

export type ChoiceKey = 'A' | 'B' | 'C' | 'D';

export interface MathChoice {
  key: ChoiceKey;
  label: string;
  value: number;
}

export interface MathQuestion {
  question_id: string;
  tier: MathTier;
  time_limit_sec: number;
  fast_threshold_sec: number;
  template_id: MathTemplateId;
  prompt_text: string;
  choices: MathChoice[];
  correct_key: ChoiceKey;
  scoring_spec: {
    fast_mult: number;
    normal_mult: number;
    wrong_mult: number;
  };
}

export type MathOutcome =
  | 'FAST_CORRECT'
  | 'NORMAL_CORRECT'
  | 'WRONG'
  | 'TIMEOUT'
  | 'CANCELLED';

export type WeaponStyle =
  | 'katana_3'
  | 'sand_gourd'
  | 'six_paths_staff'
  | 'kusanagi_chidori'
  | 'haki_fists'
  | 'halberd'
  | 'guandao'
  | 'dragon_spear'
  | 'serpent_spear'
  | 'flame_dao'
  | 'dark_fan'
  | 'feather_fan'
  | 'kikoku_room'
  | 'kunai_raikiri'
  | 'crow_amaterasu'
  | 'diable_jambe'
  | 'yitian_sword'
  | 'twin_swords'
  | 'eight_gates'
  | 'yoru_greatsword'
  | 'mochi_trident'
  | 'silk_ribbons'
  | 'wind_katana'
  | 'shadow_blades'
  | 'fox_orb'
  | 'dragon_chi'
  | 'sailor_anchor'
  | 'frost_magic'
  | 'thunder_bolt'
  | 'psychic_orb'
  | 'divine_ki'
  | 'majin_candy'
  | 'claw_slash'
  | 'fang_bite'
  | 'boulder_earth'
  | 'melinh_banner'
  | 'office_files'
  | 'mech_keyboard'
  | 'fruit_basket';

export type AnchorSlot = 'handR' | 'handL' | 'mouth' | 'back' | 'orbit' | 'legR';

export interface WeaponAnchorSpec {
  slot: AnchorSlot;
  weaponName: string;
  length: number;
  colorPrimary: string;
  colorAccent: string;
  auraEffect:
    | 'haki'
    | 'chakra'
    | 'chidori'
    | 'truth_orbs'
    | 'three_kingdoms'
    | 'fire'
    | 'sand'
    | 'room'
    | 'amaterasu'
    | 'gates'
    | 'wind'
    | 'shadow'
    | 'petals'
    | 'fox_fire'
    | 'dragon_chi'
    | 'frost'
    | 'electric'
    | 'psychic'
    | 'divine_ui'
    | 'majin'
    | 'claw'
    | 'fang'
    | 'earth'
    | 'melinh'
    | 'office'
    | 'cyber'
    | 'orchard';
  /** Optional high-resolution extracted 2D weapon PNG path under /assets/weapons/ (tip oriented UP) */
  spritePath?: string;
  /** Grip pivot position from bottom (0.0 = bottom butt, 1.0 = top tip) */
  gripRatio?: number;
}

export interface CharacterConfig {
  folder: string; // Char_01 .. Char_43
  character_id: string;
  name: string;
  title: string;
  universe: UniverseId;
  isCoreRoster: boolean;
  isQuadruped?: boolean;
  /** Mounted cavalry fighter (e.g. Hai Bà Trưng riding armored war elephant) with wide stance & elevated commander anchor */
  isMounted?: boolean;
  /** Optional vertical floor offset in canvas px for exact foot grounding */
  groundOffsetY?: number;
  anchorCount: number;
  weaponDescription: string;
  weaponStyle: WeaponStyle;
  anchors: WeaponAnchorSpec[];
  primaryColor: string;
  auraColor: string;
  secondaryAuraColor: string;
  stats: {
    damageMult: number; // ~0.92..1.16
    reach: number;      // melee reach in world px (95..160)
    speed: number;      // movement speed px/s (310..420)
    defense: number;    // slight damage scaling (0.94..1.08)
    lightDmg: number;   // base light hit dmg (34..46)
    t1BaseDmg: number;  // base Skill Tier 1 dmg (145..185)
    t2BaseDmg: number;  // base Ulti Tier 2 dmg (265..330)
  };
  skills: {
    t1Name: string;
    t1Subtitle: string;
    t2Name: string;
    t2Subtitle: string;
  };
  heightScale: number; // visual height scale around 1.0
}

export type ArenaId =
  | 'thousand_sunny_deck'
  | 'chunin_exams_arena'
  | 'three_kingdoms_courtyard'
  | 'cosmic_moon_arena'
  | 'enchanted_forest_glade'
  | 'royal_castle_plaza'
  | 'vietnam_alley_street'
  | 'saigon_yacht_deck'
  | 'co_loa_citadel_stage'
  | 'modern_office_stage'
  | 'mekong_mangrove_boat_stage';

export interface ArenaConfig {
  id: ArenaId;
  name: string;
  subtitle: string;
  universe: UniverseId;
  imagePath: string;
  floorYRatio: number; // 0..1 of canvas height where fighter feet rest
  centerXRatio: number; // 0..1 horizontal focal center of the fighting ring in panoramic image
  ambientTint: string;
  floorShadowColor: string;
  particleType:
    | 'ocean_sparkle'
    | 'sand_leaves'
    | 'fire_embers'
    | 'cosmic_stars'
    | 'forest_fireflies'
    | 'castle_fireworks'
    | 'alley_birds'
    | 'yacht_dolphins'
    | 'co_loa_braziers'
    | 'office_sunbeams'
    | 'mekong_river';
  bgmTrack:
    | 'sunny'
    | 'chunin'
    | 'three_kingdoms'
    | 'cosmic'
    | 'forest'
    | 'castle'
    | 'alley'
    | 'saigon_yacht'
    | 'co_loa_citadel'
    | 'office_deadline'
    | 'mekong_mangrove';
}

export type GameMode = 'VS_AI' | 'ONLINE_PVP';
export type Difficulty = 'EASY' | 'NORMAL' | 'HARD';

export interface FighterInput {
  left: boolean;
  right: boolean;
  jump: boolean;
  dash: boolean;
  guard: boolean;
  lightAttack: boolean;
  skillT1: boolean;
  ultiT2: boolean;
}

export interface MathBreakSession {
  activePlayerIndex: 0 | 1; // Who initiated the attack/skill
  responderIndex: 0 | 1;    // Who is currently answering (differs in Counter Math!)
  isCounterMath: boolean;
  actionKind: MathActionKind; // 'light' | 'tier1' | 'tier2'
  actionLabel: string;        // Human-readable name of the planned AI move
  tier: MathTier;
  spCost: number;
  question: MathQuestion;
  elapsedSec: number;
  timeLimitSec: number;
  fastThresholdSec: number;
  lockDelaySec: number;     // > 0 when anti-guessing lock is active (+1.5s)
  critDisabled: boolean;    // true after >= 2 consecutive wrong answers
  locked: boolean;          // immediately true once an option is tapped
  selectedKey: ChoiceKey | null;
  outcome: MathOutcome | null;
  counterContestPending: boolean; // Opponent also triggered during clash window
  counterAttackerDefeated: boolean;
}

export interface FighterRuntime {
  playerIndex: 0 | 1;
  config: CharacterConfig;
  x: number;
  y: number; // 0 = ground, >0 = airborne height
  vx: number;
  vy: number;
  facing: 1 | -1;
  hp: number;
  maxHp: number;
  sp: number;
  maxSp: number;
  animState: FighterAnimState;
  animTime: number;
  stateTimer: number;
  comboStep: 0 | 1 | 2;
  comboWindowTimer: number;
  attackHasHit: boolean;
  pendingLightMult: number;      // 1.25 for FAST_CORRECT, 1.0 for NORMAL_CORRECT
  pendingLightIsCrit: boolean;
  attackCooldown: number;
  dashCooldown: number;
  dashTimer: number;
  guarding: boolean;
  guardStartTime: number;
  staggerTimer: number;
  hitFlashTimer: number;
  invulnTimer: number;
  mathBreakCooldown: number; // 10s minimum between T1/T2 skill MATH_BREAK activations
  lightMathCooldown: number; // brief pacing cooldown after a light attack decision
  aiIntentLabel: string;     // Live autonomous AI behavior readout for HUD
  aiNextPlanLabel: string;   // Next planned move readout for HUD
  consecutiveWrongCount: number; // anti-guessing streak in current round
  correctMathCount: number;
  fastCritCount: number;
  wrongMathCount: number;
  totalMathResponseSec: number;
  answeredMathCount: number;
  totalDamageDealt: number;
  roundsWon: number;
  afterimages: Array<{ x: number; y: number; facing: 1 | -1; alpha: number; tint: string }>;
}

export interface CutInBanner {
  active: boolean;
  playerIndex: 0 | 1;
  character: CharacterConfig;
  skillName: string;
  skillSubtitle: string;
  tier: MathTier;
  isCrit: boolean;
  timer: number;
  duration: number;
}

export interface FloatingText {
  id: number;
  x: number;
  y: number;
  vy: number;
  text: string;
  subtext?: string;
  color: string;
  scale: number;
  life: number;
  maxLife: number;
}

export interface ActiveProjectile {
  id: number;
  ownerIndex: 0 | 1;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  accentColor: string;
  style: WeaponStyle;
  tier: MathTier;
  isCrit: boolean;
  life: number;
  maxLife: number;
  hitApplied: boolean;
  pendingDamage: number;
  pendingKnockback: number;
}

export interface BattleConfig {
  p1CharId: string;
  p2CharId: string;
  arenaId: ArenaId;
  mode: GameMode;
  difficulty: Difficulty;
  roundsToWin: number; // 2 for Best of 3, 1 for Bo1, 3 for Bo5
  seed?: number;
}
