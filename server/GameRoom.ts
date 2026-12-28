import crypto from 'node:crypto';
import { ARENA_MAP } from '../src/data/arenas';
import { ROSTER_MAP } from '../src/data/roster';
import { AIController } from '../src/engine/AIController';
import { BattleStateMachine } from '../src/engine/BattleStateMachine';
import type { ArenaId, ChoiceKey, FighterRuntime, MathBreakSession } from '../src/engine/types';
import type {
  LobbyPlayerInfo,
  NetBattleEvent,
  NetFighterState,
  NetMathPromptPayload,
  RoomStatePayload,
  ServerMessage,
  StateSnapshotPayload,
} from '../src/net/protocol';
import type { ClientTransport } from './transport';

export interface PlayerSeat {
  slot: 0 | 1;
  transport: ClientTransport;
  resumeToken: string;
  connected: boolean;
  disconnectTimer: ReturnType<typeof setTimeout> | null;
  name: string;
  charId: string;
  ready: boolean;
  rttMs: number;
}

const FIXED_DT = 1 / 60;
const SNAPSHOT_EVERY_N_TICKS = 3; // 20 Hz snapshots -> 60 FPS interpolated on client!

export class GameRoom {
  public readonly roomCode: string;
  public readonly isQuickMatch: boolean;
  public status: 'WAITING' | 'PLAYING' | 'FINISHED' = 'WAITING';
  public arenaId: ArenaId;
  public roundsToWin: number;
  public seats: [PlayerSeat | null, PlayerSeat | null] = [null, null];
  public rematchVotes: [boolean, boolean] = [false, false];

  private battle: BattleStateMachine | null = null;
  private p1Ai: AIController | null = null;
  private p2Ai: AIController | null = null;
  private loopTimer: ReturnType<typeof setInterval> | null = null;
  private tickCount = 0;
  private pendingEvents: NetBattleEvent[] = [];
  private lastPromptId = '';

  constructor(roomCode: string, arenaId: ArenaId, roundsToWin: number, isQuickMatch = false) {
    this.roomCode = roomCode;
    this.arenaId = ARENA_MAP[arenaId] ? arenaId : 'three_kingdoms_courtyard';
    this.roundsToWin = Math.min(3, Math.max(1, roundsToWin || 2));
    this.isQuickMatch = isQuickMatch;
  }

  public get playerCount(): number {
    return (this.seats[0] ? 1 : 0) + (this.seats[1] ? 1 : 0);
  }

  public isFull(): boolean {
    return this.seats[0] !== null && this.seats[1] !== null;
  }

  public addPlayer(transport: ClientTransport, name: string, charId: string): 0 | 1 | null {
    const slot: 0 | 1 | null = this.seats[0] === null ? 0 : this.seats[1] === null ? 1 : null;
    if (slot === null) return null;

    const safeChar = ROSTER_MAP[charId] ? charId : slot === 0 ? 'OP_ZORO' : 'TQ_LUBO';
    const safeName = (name || `Chiến Binh ${slot + 1}`).trim().slice(0, 18) || `Chiến Binh ${slot + 1}`;

    this.seats[slot] = {
      slot,
      transport,
      resumeToken: crypto.randomBytes(12).toString('hex'),
      connected: true,
      disconnectTimer: null,
      name: safeName,
      charId: safeChar,
      ready: false,
      rttMs: 25,
    };

    this.broadcastRoomState();
    return slot;
  }

  public findSlotByResumeToken(resumeToken: string): 0 | 1 | null {
    if (!resumeToken) return null;
    if (this.seats[0]?.resumeToken === resumeToken) return 0;
    if (this.seats[1]?.resumeToken === resumeToken) return 1;
    return null;
  }

  public markDisconnectedTemporarily(slot: 0 | 1, graceMs: number, onExpire: () => void): void {
    const seat = this.seats[slot];
    if (!seat) return;
    seat.connected = false;
    if (seat.disconnectTimer) {
      clearTimeout(seat.disconnectTimer);
    }
    seat.disconnectTimer = setTimeout(() => {
      seat.disconnectTimer = null;
      if (this.seats[slot] === seat && !seat.connected) {
        onExpire();
      }
    }, graceMs);
    this.broadcastRoomState();
  }

  public reattachPlayer(slot: 0 | 1, transport: ClientTransport): boolean {
    const seat = this.seats[slot];
    if (!seat) return false;
    if (seat.disconnectTimer) {
      clearTimeout(seat.disconnectTimer);
      seat.disconnectTimer = null;
    }
    seat.transport = transport;
    seat.connected = true;
    this.broadcastRoomState();

    // Immediately resync live match state & open math prompt so player resumes seamlessly!
    if (this.status === 'PLAYING' && this.battle) {
      this.sendSnapshotTo(transport);
      const s = this.battle.mathSession;
      if (s && !s.locked) {
        this.sendTo(transport, {
          type: 'MATH_PROMPT',
          payload: this.buildMathPromptPayload(s),
        });
      }
    }
    return true;
  }

  public updateLoadout(
    slot: 0 | 1,
    updates: { charId?: string; arenaId?: ArenaId; roundsToWin?: number; ready?: boolean }
  ): void {
    const seat = this.seats[slot];
    if (!seat || this.status === 'PLAYING') return;

    if (this.status === 'FINISHED') {
      this.status = 'WAITING';
      this.rematchVotes = [false, false];
    }

    if (updates.charId && ROSTER_MAP[updates.charId]) {
      seat.charId = updates.charId;
      seat.ready = false; // Unready if fighter changed so opponent sees update
    }
    if (slot === 0 && updates.arenaId && ARENA_MAP[updates.arenaId]) {
      this.arenaId = updates.arenaId;
    }
    if (slot === 0 && updates.roundsToWin !== undefined) {
      this.roundsToWin = Math.min(3, Math.max(1, Number(updates.roundsToWin) || 2));
    }
    if (updates.ready !== undefined) {
      seat.ready = Boolean(updates.ready);
    }

    this.broadcastRoomState();

    // Launch match automatically once BOTH players are ready!
    if (this.seats[0]?.ready && this.seats[1]?.ready) {
      this.startMatch();
    }
  }

  public updateRtt(slot: 0 | 1, rttMs: number): void {
    const seat = this.seats[slot];
    if (!seat) return;
    const clamped = Math.max(0, Math.min(1000, Math.round(rttMs)));
    seat.rttMs = Math.round(seat.rttMs * 0.6 + clamped * 0.4);
  }

  public startMatch(): void {
    const s0 = this.seats[0];
    const s1 = this.seats[1];
    if (!s0 || !s1) return;

    this.stopLoop();
    this.status = 'PLAYING';
    this.rematchVotes = [false, false];
    this.tickCount = 0;
    this.pendingEvents = [];
    this.lastPromptId = '';

    this.p1Ai = new AIController('HARD', true);
    this.p2Ai = new AIController('HARD', true);

    this.battle = new BattleStateMachine(
      {
        p1CharId: s0.charId,
        p2CharId: s1.charId,
        arenaId: this.arenaId,
        mode: 'ONLINE_PVP', // BOTH seats are human-gated by Math Prompts!
        difficulty: 'NORMAL',
        roundsToWin: this.roundsToWin,
      },
      {
        onHit: (x, y, color, heavy, blocked) => {
          this.pendingEvents.push({ type: 'hit', x, y, color, heavy, blocked });
        },
        onShieldBreak: (x, y) => {
          this.pendingEvents.push({ type: 'shieldBreak', x, y });
        },
        onUltiImpact: (x, y, primary, secondary) => {
          this.pendingEvents.push({ type: 'ultiImpact', x, y, primary, secondary });
        },
        onSound: (sfx) => {
          this.pendingEvents.push({ type: 'sound', sfx });
        },
        onFloatingText: (x, y, text, subtext, color, scale) => {
          this.pendingEvents.push({ type: 'floatingText', x, y, text, subtext, color, scale });
        },
        onActionDecided: (playerIndex, actionKind, outcome) => {
          if (playerIndex === 0) this.p1Ai?.notifyActionDecided(actionKind, outcome);
          else this.p2Ai?.notifyActionDecided(actionKind, outcome);
        },
        onMathStateChange: (session) => {
          this.handleMathStateChange(session);
        },
        onMatchEnd: (winnerIndex) => {
          this.status = 'FINISHED';
          this.stopLoop();
          if (this.battle) {
            // Flush final snapshot first
            this.broadcastSnapshot();
            this.broadcast({
              type: 'MATCH_END',
              winnerIndex,
              fighters: [
                this.serializeFighter(this.battle.fighters[0]),
                this.serializeFighter(this.battle.fighters[1]),
              ],
            });
          }
          if (this.seats[0]) this.seats[0].ready = false;
          if (this.seats[1]) this.seats[1].ready = false;
          this.broadcastRoomState();
        },
      }
    );

    this.broadcast({
      type: 'MATCH_START',
      arenaId: this.arenaId,
      roundsToWin: this.roundsToWin,
      p1CharId: s0.charId,
      p2CharId: s1.charId,
      p1Name: s0.name,
      p2Name: s1.name,
    });
    this.broadcastRoomState();

    // Run authoritative 60 Hz simulation loop
    this.loopTimer = setInterval(() => this.tick(), 1000 / 60);
  }

  private tick(): void {
    if (!this.battle || !this.p1Ai || !this.p2Ai) return;

    const i1 = this.p1Ai.computeInput(this.battle, 0, FIXED_DT);
    const i2 = this.p2Ai.computeInput(this.battle, 1, FIXED_DT);
    this.battle.step(FIXED_DT, [i1, i2]);

    this.tickCount += 1;
    if (this.tickCount % SNAPSHOT_EVERY_N_TICKS === 0 || this.pendingEvents.length > 0) {
      this.broadcastSnapshot();
    }
  }

  private buildMathPromptPayload(session: MathBreakSession): NetMathPromptPayload {
    return {
      question_id: session.question.question_id,
      activePlayerIndex: session.activePlayerIndex,
      responderIndex: session.responderIndex,
      isCounterMath: session.isCounterMath,
      actionKind: session.actionKind,
      actionLabel: session.actionLabel,
      tier: session.tier,
      spCost: session.spCost,
      timeLimitSec: session.timeLimitSec,
      fastThresholdSec: session.fastThresholdSec,
      lockDelaySec: session.lockDelaySec,
      critDisabled: session.critDisabled,
      prompt_text: session.question.prompt_text,
      choices: session.question.choices,
      elapsedSec: session.elapsedSec,
    };
  }

  private handleMathStateChange(session: MathBreakSession | null): void {
    if (!session) {
      this.lastPromptId = '';
      this.broadcast({ type: 'MATH_PROMPT', payload: null });
      return;
    }

    if (!session.locked) {
      // Broadcast CHEAT-PROOF prompt (strictly strips `correct_key`!)
      if (this.lastPromptId !== session.question.question_id) {
        this.lastPromptId = session.question.question_id;
        this.broadcast({ type: 'MATH_PROMPT', payload: this.buildMathPromptPayload(session) });
      }
    } else if (session.outcome) {
      // Reveal `correct_key` ONLY AFTER locked!
      this.broadcast({
        type: 'MATH_RESOLVED',
        payload: {
          question_id: session.question.question_id,
          activePlayerIndex: session.activePlayerIndex,
          responderIndex: session.responderIndex,
          selectedKey: session.selectedKey,
          correct_key: session.question.correct_key,
          outcome: session.outcome,
        },
      });
    }
  }

  public handleMathAnswer(slot: 0 | 1, questionId: string, choiceKey: ChoiceKey): void {
    if (!this.battle || this.battle.combatState !== 'MATH_BREAK' || !this.battle.mathSession) return;
    const s = this.battle.mathSession;
    // Strict server-side authorization: only the designated responder can answer!
    if (s.responderIndex !== slot) return;
    if (s.question.question_id !== questionId) return;

    const seat = this.seats[slot];
    // Fair RTT/2 ping compensation (capped at 150ms inside BattleStateMachine)
    const compSec = seat ? seat.rttMs / 2000 : 0;
    this.battle.submitMathChoice(choiceKey, compSec);
    this.broadcastSnapshot();
  }

  public handleMathCancel(slot: 0 | 1, questionId: string): void {
    if (!this.battle || this.battle.combatState !== 'MATH_BREAK' || !this.battle.mathSession) return;
    const s = this.battle.mathSession;
    if (s.responderIndex !== slot) return;
    if (s.question.question_id !== questionId) return;

    this.battle.cancelMathBreak();
    this.broadcastSnapshot();
  }

  public handleRematchRequest(slot: 0 | 1): void {
    if (!this.isFull()) return;
    if (this.status === 'WAITING') {
      // One player returned to Waiting Room while the other clicked Rematch — mark ready cleanly!
      const seat = this.seats[slot];
      if (seat) {
        seat.ready = true;
        this.rematchVotes[slot] = true;
        this.broadcastRoomState();
        if (this.seats[0]?.ready && this.seats[1]?.ready) {
          this.startMatch();
        }
      }
      return;
    }
    if (this.status !== 'FINISHED') return;
    this.rematchVotes[slot] = true;
    this.broadcastRoomState();
    if (this.rematchVotes[0] && this.rematchVotes[1]) {
      this.startMatch();
    }
  }

  public removePlayer(slot: 0 | 1): void {
    const leavingSeat = this.seats[slot];
    if (leavingSeat?.disconnectTimer) {
      clearTimeout(leavingSeat.disconnectTimer);
      leavingSeat.disconnectTimer = null;
    }

    const wasPlaying = this.status === 'PLAYING';
    const leavingName = leavingSeat?.name ?? `Người chơi ${slot + 1}`;
    this.seats[slot] = null;
    this.rematchVotes = [false, false];

    if (wasPlaying) {
      this.stopLoop();
      this.battle = null;
      this.status = 'WAITING';
      const remaining = this.seats[1 - slot];
      if (remaining) {
        remaining.ready = false;
        this.sendTo(remaining.transport, {
          type: 'OPPONENT_DISCONNECTED',
          message: `${leavingName} đã rời trận đấu.`,
        });
      }
    }

    // Promote P2 to host (slot 0) if P1 left while waiting
    if (this.seats[0] === null && this.seats[1] !== null && this.status === 'WAITING') {
      const moved = this.seats[1];
      moved.slot = 0;
      moved.ready = false;
      this.seats[0] = moved;
      this.seats[1] = null;
    }

    if (this.playerCount > 0) {
      this.broadcastRoomState();
    }
  }

  public stopLoop(): void {
    if (this.loopTimer !== null) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
  }

  public destroy(): void {
    this.stopLoop();
    for (const seat of this.seats) {
      if (seat?.disconnectTimer) {
        clearTimeout(seat.disconnectTimer);
        seat.disconnectTimer = null;
      }
    }
  }

  private buildSnapshotPayload(events: NetBattleEvent[]): StateSnapshotPayload | null {
    if (!this.battle) return null;
    const bm = this.battle;
    return {
      tick: this.tickCount,
      serverTime: Date.now(),
      roundNumber: bm.roundNumber,
      roundTimerSec: bm.roundTimerSec,
      roundPhase: bm.roundPhase,
      roundBannerText: bm.roundBannerText,
      combatState: bm.combatState,
      punishTargetIndex: bm.punishTargetIndex,
      punishWindowTimer: bm.punishWindowTimer,
      cameraX: bm.cameraX,
      cameraZoom: bm.cameraZoom,
      cameraShake: bm.cameraShake,
      fighters: [
        this.serializeFighter(bm.fighters[0]),
        this.serializeFighter(bm.fighters[1]),
      ],
      projectiles: bm.projectiles.map((p) => ({ ...p })),
      cutIn: bm.cutIn
        ? {
            playerIndex: bm.cutIn.playerIndex,
            charId: bm.cutIn.character.character_id,
            skillName: bm.cutIn.skillName,
            skillSubtitle: bm.cutIn.skillSubtitle,
            tier: bm.cutIn.tier,
            isCrit: bm.cutIn.isCrit,
            timer: bm.cutIn.timer,
            duration: bm.cutIn.duration,
          }
        : null,
      events,
      mathElapsedSec: bm.mathSession ? bm.mathSession.elapsedSec : null,
    };
  }

  private sendSnapshotTo(transport: ClientTransport): void {
    const payload = this.buildSnapshotPayload([]);
    if (payload) {
      this.sendTo(transport, { type: 'STATE_SNAPSHOT', payload });
    }
  }

  private broadcastSnapshot(): void {
    if (!this.battle) return;
    const events = this.pendingEvents;
    this.pendingEvents = [];
    const payload = this.buildSnapshotPayload(events);
    if (payload) {
      this.broadcast({ type: 'STATE_SNAPSHOT', payload });
    }
  }

  private serializeFighter(f: FighterRuntime): NetFighterState {
    return {
      playerIndex: f.playerIndex,
      charId: f.config.character_id,
      x: Math.round(f.x * 10) / 10,
      y: Math.round(f.y * 10) / 10,
      vx: Math.round(f.vx),
      vy: Math.round(f.vy),
      facing: f.facing,
      hp: Math.round(f.hp),
      maxHp: f.maxHp,
      sp: Math.round(f.sp * 10) / 10,
      maxSp: f.maxSp,
      animState: f.animState,
      animTime: Math.round(f.animTime * 1000) / 1000,
      comboStep: f.comboStep,
      guarding: f.guarding,
      staggerTimer: Math.round(f.staggerTimer * 100) / 100,
      hitFlashTimer: Math.round(f.hitFlashTimer * 100) / 100,
      mathBreakCooldown: Math.round(f.mathBreakCooldown * 10) / 10,
      roundsWon: f.roundsWon,
      aiIntentLabel: f.aiIntentLabel,
      aiNextPlanLabel: f.aiNextPlanLabel,
      totalDamageDealt: f.totalDamageDealt,
      correctMathCount: f.correctMathCount,
      fastCritCount: f.fastCritCount,
      wrongMathCount: f.wrongMathCount,
      totalMathResponseSec: Math.round(f.totalMathResponseSec * 100) / 100,
      answeredMathCount: f.answeredMathCount,
    };
  }

  public broadcastRoomState(): void {
    const players: [LobbyPlayerInfo | null, LobbyPlayerInfo | null] = [
      this.seats[0]
        ? {
            slot: 0,
            name: this.seats[0].name,
            charId: this.seats[0].charId,
            ready: this.seats[0].ready,
            connected: this.seats[0].connected && this.seats[0].transport.isOpen,
            rttMs: this.seats[0].rttMs,
          }
        : null,
      this.seats[1]
        ? {
            slot: 1,
            name: this.seats[1].name,
            charId: this.seats[1].charId,
            ready: this.seats[1].ready,
            connected: this.seats[1].connected && this.seats[1].transport.isOpen,
            rttMs: this.seats[1].rttMs,
          }
        : null,
    ];

    for (const seat of this.seats) {
      if (!seat) continue;
      const payload: RoomStatePayload = {
        roomCode: this.roomCode,
        status: this.status,
        yourSlot: seat.slot,
        resumeToken: seat.resumeToken,
        arenaId: this.arenaId,
        roundsToWin: this.roundsToWin,
        players,
        rematchVotes: [...this.rematchVotes] as [boolean, boolean],
      };
      this.sendTo(seat.transport, { type: 'ROOM_STATE', payload });
    }
  }

  private broadcast(msg: ServerMessage): void {
    const data = JSON.stringify(msg);
    for (const seat of this.seats) {
      if (seat && seat.connected && seat.transport.isOpen) {
        seat.transport.send(data);
      }
    }
  }

  private sendTo(transport: ClientTransport, msg: ServerMessage): void {
    if (transport.isOpen) {
      transport.send(JSON.stringify(msg));
    }
  }
}
