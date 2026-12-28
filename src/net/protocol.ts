import type {
  ActiveProjectile,
  ArenaId,
  ChoiceKey,
  CombatState,
  FighterAnimState,
  MathActionKind,
  MathChoice,
  MathOutcome,
  MathTier,
} from '../engine/types';

export interface LobbyPlayerInfo {
  slot: 0 | 1;
  name: string;
  charId: string;
  ready: boolean;
  connected: boolean;
  rttMs: number;
}

export interface RoomStatePayload {
  roomCode: string;
  status: 'WAITING' | 'PLAYING' | 'FINISHED';
  yourSlot: 0 | 1;
  resumeToken?: string;
  arenaId: ArenaId;
  roundsToWin: number;
  players: [LobbyPlayerInfo | null, LobbyPlayerInfo | null];
  rematchVotes: [boolean, boolean];
}

export interface NetFighterState {
  playerIndex: 0 | 1;
  charId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  hp: number;
  maxHp: number;
  sp: number;
  maxSp: number;
  animState: FighterAnimState;
  animTime: number;
  comboStep: 0 | 1 | 2;
  guarding: boolean;
  staggerTimer: number;
  hitFlashTimer: number;
  mathBreakCooldown: number;
  roundsWon: number;
  aiIntentLabel: string;
  aiNextPlanLabel: string;
  totalDamageDealt: number;
  correctMathCount: number;
  fastCritCount: number;
  wrongMathCount: number;
  totalMathResponseSec?: number;
  answeredMathCount?: number;
}

export type NetBattleEvent =
  | { type: 'hit'; x: number; y: number; color: string; heavy: boolean; blocked: boolean }
  | { type: 'shieldBreak'; x: number; y: number }
  | { type: 'ultiImpact'; x: number; y: number; primary: string; secondary: string }
  | { type: 'sound'; sfx: string }
  | { type: 'floatingText'; x: number; y: number; text: string; subtext?: string; color: string; scale: number };

export interface NetCutInState {
  playerIndex: 0 | 1;
  charId: string;
  skillName: string;
  skillSubtitle: string;
  tier: MathTier;
  isCrit: boolean;
  timer: number;
  duration: number;
}

export interface StateSnapshotPayload {
  tick: number;
  serverTime: number;
  roundNumber: number;
  roundTimerSec: number;
  roundPhase: 'INTRO' | 'FIGHTING' | 'ROUND_OVER' | 'MATCH_OVER';
  roundBannerText: string;
  combatState: CombatState;
  punishTargetIndex: 0 | 1 | null;
  punishWindowTimer: number;
  cameraX: number;
  cameraZoom: number;
  cameraShake: number;
  fighters: [NetFighterState, NetFighterState];
  projectiles: ActiveProjectile[];
  cutIn: NetCutInState | null;
  events: NetBattleEvent[];
  mathElapsedSec: number | null;
}

/**
 * Cheat-proof Math Prompt sent to clients:
 * NEVER includes `correct_key` while the question is open!
 */
export interface NetMathPromptPayload {
  question_id: string;
  activePlayerIndex: 0 | 1;
  responderIndex: 0 | 1;
  isCounterMath: boolean;
  actionKind: MathActionKind;
  actionLabel: string;
  tier: MathTier;
  spCost: number;
  timeLimitSec: number;
  fastThresholdSec: number;
  lockDelaySec: number;
  critDisabled: boolean;
  prompt_text: string;
  choices: MathChoice[];
  elapsedSec: number;
}

export interface NetMathResolvedPayload {
  question_id: string;
  activePlayerIndex: 0 | 1;
  responderIndex: 0 | 1;
  selectedKey: ChoiceKey | null;
  correct_key: ChoiceKey;
  outcome: MathOutcome;
}

export type ClientMessage =
  | { type: 'CREATE_ROOM'; playerName: string; charId: string; arenaId: ArenaId; roundsToWin: number }
  | { type: 'JOIN_ROOM'; roomCode: string; playerName: string; charId: string }
  | { type: 'REJOIN_ROOM'; roomCode: string; resumeToken: string }
  | { type: 'QUICK_MATCH'; playerName: string; charId: string; arenaId: ArenaId; roundsToWin: number }
  | { type: 'UPDATE_LOADOUT'; charId?: string; arenaId?: ArenaId; roundsToWin?: number; ready?: boolean }
  | { type: 'MATH_ANSWER'; questionId: string; choiceKey: ChoiceKey }
  | { type: 'MATH_CANCEL'; questionId: string }
  | { type: 'REQUEST_REMATCH' }
  | { type: 'LEAVE_ROOM' }
  | { type: 'PING'; clientTime: number };

export type ServerMessage =
  | { type: 'ROOM_STATE'; payload: RoomStatePayload }
  | { type: 'MATCH_START'; arenaId: ArenaId; roundsToWin: number; p1CharId: string; p2CharId: string; p1Name: string; p2Name: string }
  | { type: 'STATE_SNAPSHOT'; payload: StateSnapshotPayload }
  | { type: 'MATH_PROMPT'; payload: NetMathPromptPayload | null }
  | { type: 'MATH_RESOLVED'; payload: NetMathResolvedPayload }
  | { type: 'MATCH_END'; winnerIndex: 0 | 1; fighters: [NetFighterState, NetFighterState] }
  | { type: 'OPPONENT_DISCONNECTED'; message: string }
  | { type: 'PONG'; clientTime: number; serverTime: number; rttMs: number }
  | { type: 'ERROR'; code: string; message: string };
