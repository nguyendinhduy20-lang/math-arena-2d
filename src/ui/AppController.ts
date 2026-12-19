import { ARENAS, ARENA_MAP } from '../data/arenas';
import {
  getCharacterPortraitUrl,
  getCharacterSpriteUrl,
  getWeaponSpriteUrl,
  ROSTER,
  ROSTER_MAP,
  UNIVERSE_LABELS,
} from '../data/roster';
import { AIController } from '../engine/AIController';
import { ArenaRenderer } from '../engine/ArenaRenderer';
import { AudioEngine } from '../engine/AudioEngine';
import {
  BattleStateMachine,
  TIER1_SP_COST,
  TIER2_SP_COST,
} from '../engine/BattleStateMachine';
import { SkeletalRenderer } from '../engine/SkeletalRenderer';
import type {
  ArenaId,
  ChoiceKey,
  Difficulty,
  GameMode,
  MathBreakSession,
} from '../engine/types';
import { isNativeOfflineApp, OnlineBattleMirror, OnlineClient } from '../net/OnlineClient';
import type {
  NetFighterState,
  NetMathPromptPayload,
  NetMathResolvedPayload,
  RoomStatePayload,
  StateSnapshotPayload,
} from '../net/protocol';
import { TouchControls } from './TouchControls';

type ScreenName =
  | 'TITLE'
  | 'SELECT'
  | 'BATTLE'
  | 'ONLINE_HUB'
  | 'ONLINE_ROOM'
  | 'ONLINE_BATTLE';

const CANVAS_W = 1280;
const CANVAS_H = 720;
const FIXED_DT = 1 / 60;
const PLAYER_NAME_STORAGE_KEY = 'math_arena_2d_player_name';

export class AppController {
  private root: HTMLElement;
  private stageFrame: HTMLElement;
  private audio = new AudioEngine();
  private skeletalRenderer = new SkeletalRenderer();
  private arenaRenderer = new ArenaRenderer();
  private controls: TouchControls;

  // Selections
  private currentScreen: ScreenName = 'TITLE';
  private selectedMode: GameMode = 'VS_AI';
  private selectedDifficulty: Difficulty = 'NORMAL';
  private roundsToWin = 2; // Best of 3 default
  private p1CharId = 'OP_ZORO';
  private p2CharId = 'TQ_LUBO';
  private selectedArenaId: ArenaId = 'three_kingdoms_courtyard';
  private activeSlotPicker: 0 | 1 = 0;
  private universeFilter = 'ALL';

  // Live Offline Battle Runtime (BOTH fighters piloted autonomously by Combat AI!)
  private battle: BattleStateMachine | null = null;
  private p1Ai: AIController | null = null;
  private p2Ai: AIController | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private rafId: number | null = null;
  private lastFrameTs = 0;
  private accumulator = 0;
  private paused = false;
  private ghostHp: [number, number] = [1000, 1000];
  private lastTrackedHp: [number, number] = [1000, 1000];
  private lastTrackedRound = 1;
  private hpBurstTotal: [number, number] = [0, 0];
  private hpBurstCount: [number, number] = [0, 0];
  private hpBurstResetAt: [number, number] = [0, 0];
  private renderedMathQuestionId = '';

  // Online PvP Runtime (Server-Authoritative WebSocket)
  private onlineClient: OnlineClient;
  private onlinePlayerName: string;
  private onlineCharId = 'OP_ZORO';
  private onlineStatus: 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED' = 'DISCONNECTED';
  private onlineRttMs = 0;
  private onlineError = '';
  private onlineRoom: RoomStatePayload | null = null;
  private onlineMirror: OnlineBattleMirror | null = null;
  private onlineMatchInfo: {
    arenaId: ArenaId;
    roundsToWin: number;
    p1CharId: string;
    p2CharId: string;
    p1Name: string;
    p2Name: string;
  } | null = null;
  private onlineMathPrompt: NetMathPromptPayload | null = null;
  private onlineMathLocked = false;
  private onlineMathSelectedKey: ChoiceKey | null = null;
  private onlineRoomFilter = 'ALL';
  private onlineMatchWinner: 0 | 1 | null = null;
  private fillScreenMode = false;

  constructor(root: HTMLElement) {
    this.root = root;
    this.stageFrame = document.createElement('div');
    this.stageFrame.className = 'stage-frame';
    this.root.innerHTML = '';
    this.root.appendChild(this.stageFrame);

    try {
      this.fillScreenMode = localStorage.getItem('math_arena_fill_screen_v1') === '1';
    } catch {
      this.fillScreenMode = false;
    }

    const savedName = (() => {
      try {
        return localStorage.getItem(PLAYER_NAME_STORAGE_KEY)?.trim() || '';
      } catch {
        return '';
      }
    })();
    this.onlinePlayerName = savedName || `Chiến Binh ${Math.floor(10 + Math.random() * 89)}`;

    this.onlineClient = new OnlineClient({
      onConnectionChange: (status) => {
        this.onlineStatus = status;
        this.updateOnlineConnectionBadges();
      },
      onPingUpdate: (rttMs) => {
        this.onlineRttMs = rttMs;
        this.updateOnlineConnectionBadges();
      },
      onRoomState: (room) => {
        this.onlineRoom = room;
        this.onlineError = '';
        if (this.currentScreen === 'ONLINE_HUB' || this.currentScreen === 'ONLINE_ROOM') {
          this.showOnlineRoom();
        } else if (this.currentScreen === 'ONLINE_BATTLE' && this.onlineMatchWinner !== null) {
          this.refreshOnlineRematchButton();
        }
      },
      onMatchStart: (info) => {
        this.onlineError = '';
        void this.startOnlineBattle(info);
      },
      onSnapshot: (snap) => {
        this.handleOnlineSnapshot(snap);
      },
      onMathPrompt: (prompt) => {
        this.handleOnlineMathPrompt(prompt);
      },
      onMathResolved: (res) => {
        this.applyOnlineMathResolved(res);
      },
      onMatchEnd: (winnerIdx, fighters) => {
        this.onlineMatchWinner = winnerIdx;
        this.audio.playBgm('victory');
        window.setTimeout(() => {
          if (this.currentScreen === 'ONLINE_BATTLE') {
            this.showOnlineMatchSummaryModal(winnerIdx, fighters);
          }
        }, 1050);
      },
      onOpponentDisconnected: (message) => {
        if (this.currentScreen === 'ONLINE_BATTLE') {
          this.stopBattleLoop();
          this.audio.setBgmDucked(false);
          this.showOnlineDisconnectModal(message);
        } else if (this.currentScreen === 'ONLINE_ROOM') {
          this.onlineError = message;
          this.showOnlineRoom();
        }
      },
      onError: (message) => {
        this.onlineError = message;
        this.renderOnlineErrorBanner();
      },
    });

    this.controls = new TouchControls({
      onMathKey: (playerIndex, key) => this.handleMathKeyShortcut(playerIndex, key),
      onMathCancel: () => this.handleMathCancelClick(),
      onPause: () => this.togglePause(),
    });

    this.updateViewportScale();
    window.addEventListener('resize', () => this.updateViewportScale());
    window.visualViewport?.addEventListener('resize', () => this.updateViewportScale());
    window.addEventListener('orientationchange', () => setTimeout(() => this.updateViewportScale(), 120));
    document.addEventListener('fullscreenchange', () => {
      this.updateViewportScale();
      this.updateFullscreenButtonLabel();
    });

    // Unlock audio cleanly on first gesture anywhere (tap, click, or key press)
    const unlockOnce = () => {
      this.audio.unlock();
      if (this.currentScreen !== 'BATTLE' && this.currentScreen !== 'ONLINE_BATTLE') {
        this.audio.playBgm('menu');
      }
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
    window.addEventListener('pointerdown', unlockOnce);
    window.addEventListener('keydown', unlockOnce);

    this.showTitleScreen();
  }

  public updateViewportScale(): void {
    const vv = window.visualViewport;
    const vw = vv?.width || window.innerWidth || document.documentElement.clientWidth || CANVAS_W;
    const vh = vv?.height || window.innerHeight || document.documentElement.clientHeight || CANVAS_H;
    const scaleX = vw / CANVAS_W;
    const scaleY = vh / CANVAS_H;
    let fitScale = Math.min(scaleX, scaleY);
    if (!Number.isFinite(fitScale) || fitScale <= 0.05) {
      fitScale = Math.max(0.25, Math.min(1, vw / CANVAS_W) || 1);
    }

    if (this.fillScreenMode && Number.isFinite(scaleX) && Number.isFinite(scaleY) && scaleX > 0.05 && scaleY > 0.05) {
      this.stageFrame.style.transform = `translate(-50%, -50%) scale(${scaleX.toFixed(4)}, ${scaleY.toFixed(4)})`;
    } else {
      this.stageFrame.style.transform = `translate(-50%, -50%) scale(${fitScale.toFixed(4)})`;
    }
  }

  private getFullscreenButtonLabel(): string {
    if (isNativeOfflineApp()) {
      return this.fillScreenMode ? '⛶ CHẾ ĐỘ: TRÀN VIỀN' : '⛶ TOÀN MÀN HÌNH (16:9)';
    }
    if (document.fullscreenElement) {
      return '⛶ THOÁT TOÀN MÀN HÌNH';
    }
    return this.fillScreenMode ? '⛶ CHẾ ĐỘ: TRÀN VIỀN' : '⛶ TOÀN MÀN HÌNH';
  }

  private updateFullscreenButtonLabel(): void {
    const btn = this.stageFrame.querySelector('#btn-title-fs') as HTMLElement | null;
    if (btn) btn.textContent = this.getFullscreenButtonLabel();
  }

  private toggleFillScreenMode(): void {
    this.fillScreenMode = !this.fillScreenMode;
    try {
      localStorage.setItem('math_arena_fill_screen_v1', this.fillScreenMode ? '1' : '0');
    } catch {
      // ignore
    }
    this.updateViewportScale();
    this.updateFullscreenButtonLabel();
  }

  public requestLandscapeFullscreen(): void {
    const nativeBridge = (window as unknown as {
      MathArenaNative?: { enterFullscreen?: () => void };
    }).MathArenaNative;

    // On Android APK (Capacitor WebView): re-enforce native immersive fullscreen AND toggle 16:9 vs Edge-to-Edge Fill!
    if (nativeBridge?.enterFullscreen || isNativeOfflineApp()) {
      try {
        nativeBridge?.enterFullscreen?.();
      } catch {
        // ignore
      }
      this.toggleFillScreenMode();
      return;
    }

    // On Web browsers: toggle standard Fullscreen API, falling back cleanly to Fill mode if blocked (e.g. iframe)
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => this.toggleFillScreenMode());
      return;
    }

    const el = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    const req = el.requestFullscreen
      ? el.requestFullscreen()
      : el.webkitRequestFullscreen
      ? Promise.resolve(el.webkitRequestFullscreen())
      : null;

    if (req && typeof (req as Promise<void>).then === 'function') {
      (req as Promise<void>)
        .then(() => {
          const orientation = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
          orientation?.lock?.('landscape').catch(() => {});
          this.updateViewportScale();
          this.updateFullscreenButtonLabel();
        })
        .catch(() => {
          this.toggleFillScreenMode();
        });
    } else {
      this.toggleFillScreenMode();
    }
  }

  private stopBattleLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public destroy(): void {
    this.stopBattleLoop();
    this.onlineClient.disconnect(false);
    this.controls.destroy();
  }

  // ===========================================================================
  // SCREEN 1: TITLE / MAIN MENU
  // ===========================================================================
  public showTitleScreen(): void {
    this.stopBattleLoop();
    if (this.onlineRoom) {
      this.onlineClient.leaveRoom();
      this.onlineRoom = null;
    }
    this.currentScreen = 'TITLE';
    this.battle = null;
    this.onlineMirror = null;
    this.onlineMathPrompt = null;
    this.audio.setBgmDucked(false);
    this.audio.playBgm('menu');

    const leftChar = ROSTER_MAP['OP_ZORO'];
    const rightChar = ROSTER_MAP['TQ_LUBO'];

    const titleBg = ARENA_MAP['three_kingdoms_courtyard'].imagePath;

    this.stageFrame.innerHTML = `
      <div class="title-screen" style="background-image:url('${titleBg}')">
        <div class="title-heroes-backdrop">
          <img class="hero-showcase left" src="${getCharacterSpriteUrl(leftChar)}" alt="${leftChar.name}" />
          <img class="hero-showcase right" src="${getCharacterSpriteUrl(rightChar)}" alt="${rightChar.name}" />
        </div>

        <div class="title-topbar">
          <div class="offline-badge">🤖 AI TỰ CHIẾN • 🧠 GIẢI TOÁN QUYẾT ĐÒN • 🌐 ONLINE PvP &amp; OFFLINE • 38 TƯỚNG</div>
          <div class="topbar-tools">
            <button id="btn-title-mute" class="btn-bronze">${this.audio.muted ? '🔇 TẮT TIẾNG' : '🔊 ÂM THANH'}</button>
            <button id="btn-title-fs" class="btn-bronze">${this.getFullscreenButtonLabel()}</button>
          </div>
        </div>

        <div class="title-center">
          <div class="title-crest">AUTO-BATTLE COMBAT AI × REAL-TIME MATH EXECUTION GATE</div>
          <h1 class="title-heading">ĐẤU TRƯỜNG<br/>TOÁN CHIẾN 2D</h1>
          <p class="title-sub">
            Tướng AI tự động áp sát, đỡ đòn &amp; lựa chiêu — <strong>mọi đòn đánh gây sát thương</strong> (đánh thường, kỹ năng, tuyệt chiêu) đều cần bạn giải toán 4 đáp án để quyết định triển khai!
          </p>

          <div class="mode-buttons">
            <button id="btn-mode-ai" class="btn-gold btn-mode-primary">
              <span>⚔ ĐẤU TRƯỜNG AI (OFFLINE)</span>
              <span>▶</span>
            </button>
            <button id="btn-mode-online" class="btn-online-primary">
              <span>🌐 ĐẤU ONLINE PvP (TẠO PHÒNG / GHÉP TRẬN)</span>
              <span>⚡</span>
            </button>
            <div class="btn-mode-secondary-row">
              <button id="btn-mode-p2" class="btn-bronze btn-mode-sub">
                👥 ĐẤU TRÍ 2 NGƯỜI
                <span>Cùng máy • P1 (1-4) vs P2 (7-0)</span>
              </button>
              <button id="btn-mode-train" class="btn-bronze btn-mode-sub">
                🥋 LUYỆN TẬP GIẢI TOÁN
                <span>AI tự giao tranh • Liên hoàn đòn</span>
              </button>
            </div>
          </div>
        </div>

        <div class="title-footer">
          <div><strong>AI Tự Động:</strong> Di chuyển, lướt, đỡ đòn (-65%), chọn combo &amp; tụ tuyệt chiêu</div>
          <div><strong>Quyền Của Bạn:</strong> Chạm A/B/C/D (hoặc 1–4) để tung đòn • Đúng nhanh = Crit 1.25× • Online bù trễ RTT/2</div>
        </div>
      </div>
    `;

    this.stageFrame.querySelector('#btn-mode-ai')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.selectedMode = 'VS_AI';
      this.showSelectScreen();
    });
    this.stageFrame.querySelector('#btn-mode-online')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.showOnlineHub();
    });
    this.stageFrame.querySelector('#btn-mode-p2')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.selectedMode = 'VS_P2';
      this.showSelectScreen();
    });
    this.stageFrame.querySelector('#btn-mode-train')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.selectedMode = 'TRAINING';
      this.showSelectScreen();
    });
    this.stageFrame.querySelector('#btn-title-mute')?.addEventListener('click', (e) => {
      const m = this.audio.toggleMute();
      (e.currentTarget as HTMLElement).textContent = m ? '🔇 TẮT TIẾNG' : '🔊 ÂM THANH';
    });
    this.stageFrame.querySelector('#btn-title-fs')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.requestLandscapeFullscreen();
    });
  }

  // ===========================================================================
  // SCREEN 2: ROSTER & ARENA SELECT
  // ===========================================================================
  public showSelectScreen(): void {
    this.stopBattleLoop();
    this.currentScreen = 'SELECT';
    this.audio.setBgmDucked(false);
    this.audio.playBgm('menu');

    const p1 = ROSTER_MAP[this.p1CharId];
    const p2 = ROSTER_MAP[this.p2CharId];

    const filteredRoster = ROSTER.filter((c) => {
      if (this.universeFilter === 'ALL') return true;
      if (this.universeFilter === 'CORE') return c.isCoreRoster;
      return c.universe === this.universeFilter;
    });

    const renderPreview = (char: typeof p1, slot: 0 | 1) => {
      const atkPct = Math.round(((char.stats.damageMult - 0.85) / 0.35) * 100);
      const reachPct = Math.round(((char.stats.reach - 90) / 72) * 100);
      const spdPct = Math.round(((char.stats.speed - 300) / 130) * 100);
      const picking = this.activeSlotPicker === slot ? 'picking' : '';
      const weaponIcons = char.anchors
        .filter((a) => a.spritePath)
        .map(
          (a) =>
            `<img class="preview-weapon-thumb" src="${getWeaponSpriteUrl(a.spritePath!)}" alt="${a.weaponName}" title="${a.weaponName}" />`
        )
        .join('');
      return `
        <div class="bronze-panel fighter-preview-card ${picking}" data-select-slot="${slot}">
          <div class="preview-slot-badge">
            <span class="${slot === 0 ? 'slot-p1' : 'slot-p2'}">${slot === 0 ? 'NGƯỜI CHƠI 1 (P1)' : this.selectedMode === 'VS_AI' ? 'ĐỐI THỦ AI (P2)' : 'NGƯỜI CHƠI 2 (P2)'}</span>
            <span>${char.folder} • ${char.anchorCount} Anchor${char.anchorCount === 1 ? '' : 's'}</span>
          </div>
          <div class="preview-sprite-box ${slot === 1 ? 'flip' : ''}">
            <img class="preview-char-img" src="${getCharacterSpriteUrl(char)}" alt="${char.name}" />
            ${weaponIcons ? `<div class="preview-weapons-dock">${weaponIcons}</div>` : ''}
          </div>
          <div class="preview-char-name">${char.name}</div>
          <div class="preview-char-title">${char.title}</div>
          <div class="preview-weapon">⚔ ${char.weaponDescription}</div>
          <div class="stat-bars">
            <div class="stat-row"><span>Sát thương</span><div class="stat-track"><div class="stat-fill" style="width:${Math.min(100, Math.max(25, atkPct))}%"></div></div><strong>${Math.round(char.stats.damageMult * 100)}</strong></div>
            <div class="stat-row"><span>Tầm đánh</span><div class="stat-track"><div class="stat-fill" style="width:${Math.min(100, Math.max(25, reachPct))}%"></div></div><strong>${char.stats.reach}</strong></div>
            <div class="stat-row"><span>Tốc độ</span><div class="stat-track"><div class="stat-fill" style="width:${Math.min(100, Math.max(25, spdPct))}%"></div></div><strong>${Math.round(char.stats.speed / 4)}</strong></div>
          </div>
          <div class="preview-skills">
            <div><b>Chiêu 1 (25 SP):</b> ${char.skills.t1Name}</div>
            <div><b>Ulti (50 SP):</b> ${char.skills.t2Name}</div>
          </div>
        </div>
      `;
    };

    const filterKeys = ['ALL', 'CORE', 'ONE_PIECE', 'NARUTO', 'THREE_KINGDOMS', 'BONUS'];

    this.stageFrame.innerHTML = `
      <div class="select-screen">
        <div class="bronze-panel select-header">
          <button id="btn-back-title" class="btn-bronze">◀ TRANG CHỦ</button>
          <h1>CHỌN TƯỚNG &amp; ĐẤU TRƯỜNG</h1>
          <div class="filter-bar">
            ${filterKeys
              .map(
                (k) =>
                  `<button class="btn-bronze filter-pill ${this.universeFilter === k ? 'active' : ''}" data-filter="${k}">${UNIVERSE_LABELS[k]}</button>`
              )
              .join('')}
          </div>
        </div>

        <div class="select-main">
          ${renderPreview(p1, 0)}

          <div class="bronze-panel roster-center">
            <div class="roster-picker-bar">
              <div class="picker-tabs">
                <button id="btn-pick-p1" class="btn-bronze ${this.activeSlotPicker === 0 ? 'active' : ''}">Đang chọn: P1</button>
                <button id="btn-pick-p2" class="btn-bronze ${this.activeSlotPicker === 1 ? 'active' : ''}">Đang chọn: P2</button>
              </div>
              <button id="btn-random-chars" class="btn-bronze">🎲 NGẪU NHIÊN</button>
            </div>

            <div class="roster-grid">
              ${filteredRoster
                .map((c) => {
                  const isP1 = c.character_id === this.p1CharId;
                  const isP2 = c.character_id === this.p2CharId;
                  const cls = isP1 && isP2 ? 'sel-both' : isP1 ? 'sel-p1' : isP2 ? 'sel-p2' : '';
                  const tagHtml =
                    isP1 && isP2
                      ? '<span class="char-tile-tag tag-p1">P1/2</span>'
                      : isP1
                      ? '<span class="char-tile-tag tag-p1">P1</span>'
                      : isP2
                      ? '<span class="char-tile-tag tag-p2">P2</span>'
                      : '';
                  return `
                    <button class="char-tile ${cls}" data-char-id="${c.character_id}" title="${c.name} — ${c.weaponDescription}">
                      <span class="char-tile-code">${c.folder.replace('Char_', '#')}</span>
                      ${tagHtml}
                      <img src="${getCharacterPortraitUrl(c)}" alt="${c.name}" />
                      <div class="char-tile-name">${c.name}</div>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </div>

          ${renderPreview(p2, 1)}
        </div>

        <div class="bronze-panel select-footer">
          <div class="arena-strip">
            ${ARENAS.map(
              (a) => `
              <div class="arena-card ${this.selectedArenaId === a.id ? 'selected' : ''}" data-arena-id="${a.id}" style="background-image:url('${a.imagePath}')">
                <div class="arena-card-title">${a.name}</div>
                <div class="arena-card-sub">${a.subtitle}</div>
              </div>
            `
            ).join('')}
          </div>

          <div class="match-opts">
            <div class="opt-row">
              <span>Thể thức:</span>
              <div class="opt-pills">
                <button class="btn-bronze ${this.roundsToWin === 1 ? 'active' : ''}" data-rounds="1">Bo1</button>
                <button class="btn-bronze ${this.roundsToWin === 2 ? 'active' : ''}" data-rounds="2">Bo3</button>
                <button class="btn-bronze ${this.roundsToWin === 3 ? 'active' : ''}" data-rounds="3">Bo5</button>
              </div>
            </div>
            <div class="opt-row">
              <span>Độ khó AI:</span>
              <div class="opt-pills">
                <button class="btn-bronze ${this.selectedDifficulty === 'EASY' ? 'active' : ''}" data-diff="EASY">Dễ</button>
                <button class="btn-bronze ${this.selectedDifficulty === 'NORMAL' ? 'active' : ''}" data-diff="NORMAL">Thường</button>
                <button class="btn-bronze ${this.selectedDifficulty === 'HARD' ? 'active' : ''}" data-diff="HARD">Khó</button>
              </div>
            </div>
          </div>

          <button id="btn-launch-battle" class="btn-gold btn-start-fight">⚔ VÀO TRẬN!</button>
        </div>
      </div>
    `;

    // Wire events
    this.stageFrame.querySelector('#btn-back-title')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.showTitleScreen();
    });

    this.stageFrame.querySelector('#btn-pick-p1')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.activeSlotPicker = 0;
      this.showSelectScreen();
    });

    this.stageFrame.querySelector('#btn-pick-p2')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.activeSlotPicker = 1;
      this.showSelectScreen();
    });

    this.stageFrame.querySelectorAll<HTMLElement>('[data-select-slot]').forEach((card) => {
      card.addEventListener('click', () => {
        this.activeSlotPicker = Number(card.dataset.selectSlot) as 0 | 1;
        this.showSelectScreen();
      });
    });

    this.stageFrame.querySelectorAll<HTMLElement>('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.playSfx('ui_click');
        this.universeFilter = btn.dataset.filter || 'ALL';
        this.showSelectScreen();
      });
    });

    this.stageFrame.querySelectorAll<HTMLElement>('[data-char-id]').forEach((tile) => {
      tile.addEventListener('click', () => {
        this.audio.playSfx('ui_click');
        const cid = tile.dataset.charId!;
        if (this.activeSlotPicker === 0) {
          this.p1CharId = cid;
        } else {
          this.p2CharId = cid;
        }
        this.showSelectScreen();
      });
    });

    this.stageFrame.querySelector('#btn-random-chars')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      const r1 = ROSTER[Math.floor(Math.random() * ROSTER.length)];
      let r2 = ROSTER[Math.floor(Math.random() * ROSTER.length)];
      if (r2.character_id === r1.character_id) {
        r2 = ROSTER[(ROSTER.indexOf(r1) + 1) % ROSTER.length];
      }
      this.p1CharId = r1.character_id;
      this.p2CharId = r2.character_id;
      this.showSelectScreen();
    });

    this.stageFrame.querySelectorAll<HTMLElement>('[data-arena-id]').forEach((card) => {
      card.addEventListener('click', () => {
        this.audio.playSfx('ui_click');
        this.selectedArenaId = card.dataset.arenaId as ArenaId;
        this.showSelectScreen();
      });
    });

    this.stageFrame.querySelectorAll<HTMLElement>('[data-rounds]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.playSfx('ui_click');
        this.roundsToWin = Number(btn.dataset.rounds);
        this.showSelectScreen();
      });
    });

    this.stageFrame.querySelectorAll<HTMLElement>('[data-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.playSfx('ui_click');
        this.selectedDifficulty = btn.dataset.diff as Difficulty;
        this.showSelectScreen();
      });
    });

    this.stageFrame.querySelector('#btn-launch-battle')?.addEventListener('click', () => {
      this.audio.playSfx('gong');
      this.startBattle();
    });
  }

  // ===========================================================================
  // SCREEN 3: LIVE 60 FPS BATTLE ARENA
  // ===========================================================================
  public async startBattle(): Promise<void> {
    this.stopBattleLoop();
    this.currentScreen = 'BATTLE';
    this.paused = false;
    this.renderedMathQuestionId = '';
    this.ghostHp = [1000, 1000];
    this.resetHpDeltaTrackers();
    this.skeletalRenderer.clearTrails();

    const p1Cfg = ROSTER_MAP[this.p1CharId];
    const p2Cfg = ROSTER_MAP[this.p2CharId];
    const arenaCfg = ARENA_MAP[this.selectedArenaId];

    // Preload high-res textures cleanly before starting simulation
    await Promise.all([
      this.skeletalRenderer.preloadCharacter(p1Cfg),
      this.skeletalRenderer.preloadCharacter(p2Cfg),
      this.arenaRenderer.preloadArena(arenaCfg),
    ]);

    this.p1Ai = new AIController('HARD', true);
    this.p2Ai = new AIController(this.selectedDifficulty, false);

    this.battle = new BattleStateMachine(
      {
        p1CharId: this.p1CharId,
        p2CharId: this.p2CharId,
        arenaId: this.selectedArenaId,
        mode: this.selectedMode,
        difficulty: this.selectedDifficulty,
        roundsToWin: this.roundsToWin,
      },
      {
        onHit: (wx, wy, color, heavy) => {
          const sx = this.worldToScreenX(wx);
          const sy = CANVAS_H * arenaCfg.floorYRatio - wy;
          this.arenaRenderer.spawnHitBurst(sx, sy, color, heavy);
        },
        onShieldBreak: (wx, wy) => {
          const sx = this.worldToScreenX(wx);
          const sy = CANVAS_H * arenaCfg.floorYRatio - wy;
          this.arenaRenderer.spawnShieldBreak(sx, sy);
        },
        onUltiImpact: (wx, wy, primary, secondary) => {
          const sx = this.worldToScreenX(wx);
          const sy = CANVAS_H * arenaCfg.floorYRatio - wy;
          this.arenaRenderer.spawnUltiExplosion(sx, sy, primary, secondary);
        },
        onSound: (sfx) => this.audio.playSfx(sfx),
        onMathStateChange: (session) => {
          this.audio.setBgmDucked(session !== null);
          this.syncMathOverlay(session);
        },
        onActionDecided: (playerIndex, actionKind, outcome) => {
          if (playerIndex === 0) this.p1Ai?.notifyActionDecided(actionKind, outcome);
          else this.p2Ai?.notifyActionDecided(actionKind, outcome);
        },
        onMatchEnd: (winnerIdx) => {
          this.audio.playBgm('victory');
          setTimeout(() => this.showMatchSummaryModal(winnerIdx), 1150);
        },
      }
    );

    this.audio.setBgmDucked(false);
    this.audio.playBgm(arenaCfg.bgmTrack);

    const orbSlots = (count: number) =>
      Array.from({ length: count }, (_, idx) => `<div class="round-orb" data-orb="${idx}"></div>`).join('');

    this.stageFrame.innerHTML = `
      <div class="battle-screen">
        <canvas id="battle-canvas" width="${CANVAS_W}" height="${CANVAS_H}"></canvas>

        <!-- Classic Bronze-Gold Top HUD -->
        <div class="battle-hud">
          <!-- P1 HUD -->
          <div class="hud-fighter p1">
            <div class="hud-avatar-frame">
              <img src="${getCharacterPortraitUrl(p1Cfg)}" alt="${p1Cfg.name}" />
            </div>
            <div class="hud-bars-col">
              <div class="hud-name-row">
                <span class="hud-name-label">${p1Cfg.name}</span>
                <div class="round-orbs" id="p1-orbs">${orbSlots(this.roundsToWin)}</div>
              </div>
              <div class="hp-bar-wrap" id="p1-hp-wrap">
                <div class="hp-track" id="p1-hp-track">
                  <div class="hp-ghost-bar" id="p1-hp-ghost"></div>
                  <div class="hp-fill-bar" id="p1-hp-fill"></div>
                  <div class="hp-num" id="p1-hp-num">1000 / 1000</div>
                </div>
                <div class="hp-combo-loss" id="p1-hp-combo-loss"></div>
                <div class="hp-delta-layer" id="p1-hp-delta-layer"></div>
              </div>
              <div class="sp-row">
                <div class="sp-track">
                  <div class="sp-fill-bar" id="p1-sp-fill"></div>
                  <div class="sp-tick" style="left:25%"></div>
                  <div class="sp-tick" style="left:50%"></div>
                  <div class="sp-num" id="p1-sp-num">SP 0 / 100</div>
                </div>
                <div class="cd-pill ready" id="p1-cd-pill">TÍCH SP...</div>
              </div>
            </div>
          </div>

          <!-- Center Round Timer -->
          <div class="hud-timer-box">
            <div class="timer-round-label" id="hud-round-label">HIỆP 1</div>
            <div class="timer-digits" id="hud-timer-digits">75</div>
            <div class="timer-status-tag" id="hud-timer-status">ĐANG GIAO TRANH</div>
          </div>

          <!-- P2 HUD -->
          <div class="hud-fighter p2">
            <div class="hud-avatar-frame">
              <img src="${getCharacterPortraitUrl(p2Cfg)}" alt="${p2Cfg.name}" />
            </div>
            <div class="hud-bars-col">
              <div class="hud-name-row">
                <span class="hud-name-label">${p2Cfg.name}</span>
                <div class="round-orbs" id="p2-orbs">${orbSlots(this.roundsToWin)}</div>
              </div>
              <div class="hp-bar-wrap" id="p2-hp-wrap">
                <div class="hp-track" id="p2-hp-track">
                  <div class="hp-ghost-bar" id="p2-hp-ghost"></div>
                  <div class="hp-fill-bar" id="p2-hp-fill"></div>
                  <div class="hp-num" id="p2-hp-num">1000 / 1000</div>
                </div>
                <div class="hp-combo-loss" id="p2-hp-combo-loss"></div>
                <div class="hp-delta-layer" id="p2-hp-delta-layer"></div>
              </div>
              <div class="sp-row">
                <div class="sp-track">
                  <div class="sp-fill-bar" id="p2-sp-fill"></div>
                  <div class="sp-tick" style="right:25%"></div>
                  <div class="sp-tick" style="right:50%"></div>
                  <div class="sp-num" id="p2-sp-num">SP 0 / 100</div>
                </div>
                <div class="cd-pill ready" id="p2-cd-pill">TÍCH SP...</div>
              </div>
            </div>
          </div>
        </div>

        <!-- Quick Utility Buttons -->
        <div class="hud-utils">
          <button id="btn-hud-mute" class="btn-bronze hud-util-btn" title="Bật/Tắt Âm Thanh">${this.audio.muted ? '🔇' : '🔊'}</button>
          <button id="btn-hud-pause" class="btn-bronze hud-util-btn" title="Tạm Dừng (P)">⏸</button>
        </div>

        <!-- Punish Window & Round Center Callout -->
        <div id="punish-banner" class="punish-banner">⚡ CỬA SỔ PHẢN CÔNG • +20% SÁT THƯƠNG!</div>
        <div id="round-banner" class="round-center-banner">HIỆP 1</div>

        <!-- MATH EXECUTION DECISION OVERLAY (Triggered whenever a fighter prepares an attack!) -->
        <div id="math-overlay" class="math-overlay" role="dialog" aria-label="Hộp Thoại Giải Toán Triển Khai Đòn">
          <div class="math-header">
            <div id="math-tier-badge" class="math-tier-badge">⚔ ${p1Cfg.name} đang thực hiện đòn đánh</div>
            <button id="btn-math-cancel" class="btn-math-cancel">✕ BỎ QUA ĐÒN (ESC)</button>
          </div>

          <div id="math-action-sub" class="math-action-sub">
            Đúng → Triển khai ngay • Sai → Hụt đòn, choáng 0.6s &amp; chuyển hành động tiếp
          </div>

          <div class="math-timer-track">
            <div id="math-timer-fill" class="math-timer-fill"></div>
            <div class="math-crit-marker" title="Ngưỡng Chí Mạng Nhanh (>50% thời gian)"></div>
          </div>
          <div class="math-timer-labels">
            <span id="math-time-left">6.0s</span>
            <span id="math-crit-hint">⚡ &gt;50% THỜI GIAN: CHÍ MẠNG 1.25×</span>
          </div>

          <div id="math-anti-guess" class="math-anti-guess-bar">
            🔒 CHỐNG BẤM BỪA: Đang khóa 1.5s • Tắt Chí Mạng đến khi trả lời đúng!
          </div>

          <div id="math-equation" class="math-equation-box">14 × 6 - 29 = ?</div>

          <div id="math-choices" class="math-choices-grid"></div>
          <div id="math-ai-notice" class="math-ai-notice" style="display:none">
            ⏳ ${p2Cfg.name} đang tụ lực giải toán — ${p1Cfg.name} đang tự động phòng thủ!
          </div>
        </div>

        <!-- Non-Intrusive Bottom Tactical Telemetry Bar (ZERO manual combat buttons!) -->
        <div class="ai-telemetry-bar" id="ai-telemetry-bar">
          <div class="ai-telemetry-side p1">
            <div class="ai-tag">⚔ ${p1Cfg.name.toUpperCase()} (P1)</div>
            <div class="ai-intent-text" id="p1-ai-intent">Đang áp sát mục tiêu</div>
            <div class="ai-plan-pill" id="p1-ai-plan">Dự kiến: ⚔ Đánh Thường</div>
          </div>

          <div class="ai-telemetry-center">
            <div class="ai-mode-badge">🧠 BẠN QUYẾT ĐỊNH ĐÒN ĐÁNH BẰNG GIẢI TOÁN</div>
            <div class="ai-mode-hint">Chọn đáp án đúng (Chạm A–D / Phím 1–4) để ${p1Cfg.name} thi triển • Sai → Chuyển hành động tiếp</div>
          </div>

          <div class="ai-telemetry-side p2">
            <div class="ai-tag p2-tag">⚔ ${p2Cfg.name.toUpperCase()} (${this.selectedMode === 'VS_P2' ? 'P2 • PHÍM 7–0' : 'ĐỐI THỦ'})</div>
            <div class="ai-intent-text" id="p2-ai-intent">Đang quan sát</div>
            <div class="ai-plan-pill" id="p2-ai-plan">Dự kiến: ⚔ Đánh Thường</div>
          </div>
        </div>

        <!-- Pause Modal -->
        <div id="pause-modal" class="modal-backdrop">
          <div class="bronze-panel summary-card" style="width:440px">
            <h2 class="summary-title" style="font-size:30px;margin-bottom:16px">TẠM DỪNG</h2>
            <div class="summary-actions" style="flex-direction:column">
              <button id="btn-resume" class="btn-gold">▶ TIẾP TỤC CHIẾN ĐẤU</button>
              <button id="btn-restart-match" class="btn-bronze">↻ ĐẤU LẠI TỪ ĐẦU</button>
              <button id="btn-quit-select" class="btn-bronze">⚔ CHỌN LẠI TƯỚNG &amp; SÂN</button>
              <button id="btn-quit-title" class="btn-bronze">🏠 VỀ TRANG CHỦ</button>
            </div>
          </div>
        </div>

        <!-- Match Summary Modal -->
        <div id="summary-modal" class="modal-backdrop">
          <div id="summary-card-body" class="bronze-panel summary-card"></div>
        </div>
      </div>
    `;

    this.canvas = this.stageFrame.querySelector('#battle-canvas') as HTMLCanvasElement;
    this.ctx = this.canvas.getContext('2d')!;

    this.stageFrame.querySelector('#btn-hud-mute')?.addEventListener('click', (e) => {
      const m = this.audio.toggleMute();
      (e.currentTarget as HTMLElement).textContent = m ? '🔇' : '🔊';
    });
    this.stageFrame.querySelector('#btn-hud-pause')?.addEventListener('click', () => this.togglePause());
    this.stageFrame.querySelector('#btn-resume')?.addEventListener('click', () => this.togglePause());
    this.stageFrame.querySelector('#btn-restart-match')?.addEventListener('click', () => this.startBattle());
    this.stageFrame.querySelector('#btn-quit-select')?.addEventListener('click', () => this.showSelectScreen());
    this.stageFrame.querySelector('#btn-quit-title')?.addEventListener('click', () => this.showTitleScreen());
    this.stageFrame.querySelector('#btn-math-cancel')?.addEventListener('click', () => this.handleMathCancelClick());

    this.lastFrameTs = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame((ts) => this.loop(ts));
  }

  private togglePause(): void {
    if (this.currentScreen !== 'BATTLE' || !this.battle || this.battle.roundPhase === 'MATCH_OVER') return;
    this.paused = !this.paused;
    const modal = this.stageFrame.querySelector('#pause-modal');
    modal?.classList.toggle('visible', this.paused);
  }

  private handleMathKeyShortcut(playerIndex: 0 | 1, key: ChoiceKey): void {
    if (this.currentScreen === 'ONLINE_BATTLE') {
      if (playerIndex === 0) {
        this.submitOnlineMathChoice(key);
      }
      return;
    }
    if (!this.battle || this.battle.combatState !== 'MATH_BREAK' || !this.battle.mathSession) return;
    const s = this.battle.mathSession;
    // In 2P Duel, ensure P1 keys (1-4) only answer P1 prompts and P2 keys (7-0) only answer P2 prompts
    if (this.selectedMode === 'VS_P2' && s.responderIndex !== playerIndex) return;
    if (this.selectedMode !== 'VS_P2' && s.responderIndex === 1) return;
    this.battle.submitMathChoice(key);
  }

  private handleMathChoiceClick(key: ChoiceKey): void {
    if (this.currentScreen === 'ONLINE_BATTLE') {
      this.submitOnlineMathChoice(key);
      return;
    }
    if (!this.battle || this.battle.combatState !== 'MATH_BREAK' || !this.battle.mathSession) return;
    const s = this.battle.mathSession;
    if (this.selectedMode !== 'VS_P2' && s.responderIndex === 1) return;
    this.battle.submitMathChoice(key);
  }

  private handleMathCancelClick(): void {
    if (this.currentScreen === 'ONLINE_BATTLE') {
      this.submitOnlineMathCancel();
      return;
    }
    if (!this.battle || this.battle.combatState !== 'MATH_BREAK' || !this.battle.mathSession) return;
    const s = this.battle.mathSession;
    if (this.selectedMode !== 'VS_P2' && s.responderIndex === 1) return;
    this.battle.cancelMathBreak();
  }

  private worldToScreenX(wx: number): number {
    const camX =
      this.currentScreen === 'ONLINE_BATTLE'
        ? this.onlineMirror?.cameraX ?? 0
        : this.battle?.cameraX ?? 0;
    const zoom =
      this.currentScreen === 'ONLINE_BATTLE'
        ? this.onlineMirror?.cameraZoom ?? 1
        : this.battle?.cameraZoom ?? 1;
    return CANVAS_W * 0.5 + (wx - camX) * zoom;
  }

  private loop(now: number): void {
    if (this.currentScreen !== 'BATTLE' || !this.battle || !this.ctx) return;

    const frameSec = Math.min(0.05, (now - this.lastFrameTs) / 1000);
    this.lastFrameTs = now;

    if (!this.paused) {
      this.accumulator += frameSec;
      while (this.accumulator >= FIXED_DT) {
        // BOTH fighters are piloted 100% autonomously by Combat AI!
        const p1In = this.p1Ai!.computeInput(this.battle, 0, FIXED_DT);
        const p2In = this.p2Ai!.computeInput(this.battle, 1, FIXED_DT);

        this.battle.step(FIXED_DT, [p1In, p2In]);
        const vfxDt = this.battle.combatState === 'MATH_BREAK' ? FIXED_DT * 0.2 : FIXED_DT;
        this.arenaRenderer.update(vfxDt, this.battle.arena, CANVAS_W, CANVAS_H);
        this.skeletalRenderer.updateTrails(vfxDt);

        this.accumulator -= FIXED_DT;
      }
    }

    this.renderBattleCanvas();
    this.syncBattleHud();

    this.rafId = requestAnimationFrame((ts) => this.loop(ts));
  }

  private renderBattleCanvas(): void {
    const bm = this.battle!;
    const ctx = this.ctx!;
    const groundY = CANVAS_H * bm.arena.floorYRatio;

    ctx.save();
    if (bm.cameraShake > 0.2) {
      const sx = (Math.random() - 0.5) * bm.cameraShake * 1.4;
      const sy = (Math.random() - 0.5) * bm.cameraShake;
      ctx.translate(sx, sy);
    }

    this.arenaRenderer.renderBackground(
      ctx,
      bm.arena,
      CANVAS_W,
      CANVAS_H,
      bm.cameraX,
      bm.cameraZoom,
      bm.globalTime,
      bm.combatState
    );

    const order: [0 | 1, 0 | 1] =
      bm.fighters[0].animState === 'SKILL_T1' ||
      bm.fighters[0].animState === 'ULTI_T2' ||
      bm.fighters[0].animState === 'LIGHT_COMBO'
        ? [1, 0]
        : [0, 1];

    for (const idx of order) {
      const f = bm.fighters[idx];
      const screenX = this.worldToScreenX(f.x);
      this.skeletalRenderer.renderFighter(ctx, f, screenX, groundY, bm.globalTime);
    }

    const screenFloating = bm.floatingTexts.map((ft) => ({
      ...ft,
      x: this.worldToScreenX(ft.x),
      y: groundY - ft.y,
    }));

    this.arenaRenderer.renderForegroundVFX(
      ctx,
      bm.arena,
      bm.projectiles,
      screenFloating,
      bm.cutIn,
      (cid) => this.skeletalRenderer.getPortrait(cid),
      CANVAS_W,
      CANVAS_H,
      (wx) => this.worldToScreenX(wx),
      groundY,
      bm.globalTime
    );

    ctx.restore();
  }

  private resetHpDeltaTrackers(roundNumber = 1): void {
    this.lastTrackedHp = [1000, 1000];
    this.lastTrackedRound = roundNumber;
    this.hpBurstTotal = [0, 0];
    this.hpBurstCount = [0, 0];
    this.hpBurstResetAt = [0, 0];
    for (const prefix of ['p1', 'p2']) {
      const layer = this.stageFrame.querySelector(`#${prefix}-hp-delta-layer`);
      if (layer) layer.innerHTML = '';
      const comboBadge = this.stageFrame.querySelector(`#${prefix}-hp-combo-loss`) as HTMLElement | null;
      if (comboBadge) {
        comboBadge.textContent = '';
        comboBadge.classList.remove('visible');
      }
    }
  }

  /**
   * Drives dramatic, multi-tier damage number sequences (-55, -165!, -310 ⚡) directly on the
   * big P1/P2 top HP bars so both players immediately feel damage dealt and received.
   */
  private updateHpBarDeltaVfx(
    fighterIdx: 0 | 1,
    currentHp: number,
    maxHp: number,
    roundNumber: number
  ): void {
    const now = performance.now();
    const prefix = fighterIdx === 0 ? 'p1' : 'p2';

    // Round transition reset: never pop fake +1000 heal numbers when starting Round 2/3/etc.
    if (roundNumber !== this.lastTrackedRound) {
      this.resetHpDeltaTrackers(roundNumber);
      this.lastTrackedHp[fighterIdx] = currentHp;
      return;
    }

    // Hide cumulative burst badge smoothly once the combo window expires
    const comboBadge = this.stageFrame.querySelector(`#${prefix}-hp-combo-loss`) as HTMLElement | null;
    if (this.hpBurstTotal[fighterIdx] > 0 && now >= this.hpBurstResetAt[fighterIdx]) {
      this.hpBurstTotal[fighterIdx] = 0;
      this.hpBurstCount[fighterIdx] = 0;
      comboBadge?.classList.remove('visible');
    }

    const prevCeil = Math.ceil(this.lastTrackedHp[fighterIdx]);
    const currCeil = Math.ceil(currentHp);
    this.lastTrackedHp[fighterIdx] = currentHp;

    const delta = currCeil - prevCeil;
    if (delta === 0) return;
    // Ignore full-bar resets (e.g. Training dummy full reset or reconnect full restore)
    if (delta > 260) return;

    const layer = this.stageFrame.querySelector(`#${prefix}-hp-delta-layer`) as HTMLElement | null;
    if (!layer) return;

    const hpPct = Math.max(12, Math.min(86, (currentHp / Math.max(1, maxHp)) * 100));

    if (delta < 0) {
      const dmg = -delta;
      if (now < this.hpBurstResetAt[fighterIdx]) {
        this.hpBurstTotal[fighterIdx] += dmg;
        this.hpBurstCount[fighterIdx] += 1;
      } else {
        this.hpBurstTotal[fighterIdx] = dmg;
        this.hpBurstCount[fighterIdx] = 1;
      }
      this.hpBurstResetAt[fighterIdx] = now + 2200;

      const tier: 'normal' | 'heavy' | 'crit' = dmg >= 220 ? 'crit' : dmg >= 100 ? 'heavy' : 'normal';
      const staggerPx = ((this.hpBurstCount[fighterIdx] - 1) % 4) * 18 * (fighterIdx === 0 ? 1 : -1);

      // Shake & flash the big HP bar on impact
      const track = this.stageFrame.querySelector(`#${prefix}-hp-track`) as HTMLElement | null;
      if (track) {
        track.classList.remove('hp-hit-shake', 'hp-crit-shake');
        void track.offsetWidth; // trigger CSS animation restart cleanly
        track.classList.add(tier === 'normal' ? 'hp-hit-shake' : 'hp-crit-shake');
      }

      // Spawn crisp floating damage pop anchored near the exact chunked HP edge
      const pop = document.createElement('span');
      pop.className = `hp-delta-pop ${tier}`;
      pop.textContent = tier === 'crit' ? `-${dmg} ⚡` : tier === 'heavy' ? `-${dmg}!` : `-${dmg}`;
      if (fighterIdx === 0) {
        pop.style.left = `calc(${hpPct.toFixed(1)}% + ${staggerPx}px)`;
      } else {
        pop.style.right = `calc(${hpPct.toFixed(1)}% - ${staggerPx}px)`;
      }
      layer.appendChild(pop);

      const ttl = tier === 'crit' ? 1580 : tier === 'heavy' ? 1380 : 1180;
      window.setTimeout(() => pop.remove(), ttl);

      // Update cumulative sequence badge right on the HP bar
      if (comboBadge) {
        const hits = this.hpBurstCount[fighterIdx];
        const total = this.hpBurstTotal[fighterIdx];
        comboBadge.textContent = hits >= 2 ? `-${total} (${hits} ĐÒN)` : `-${total}`;
        comboBadge.classList.add('visible');
      }
    } else if (delta >= 15) {
      // Genuine healing skill (Aria / Snorlax / Buu)
      const pop = document.createElement('span');
      pop.className = 'hp-delta-pop heal';
      pop.textContent = `+${delta}`;
      if (fighterIdx === 0) {
        pop.style.left = `${hpPct.toFixed(1)}%`;
      } else {
        pop.style.right = `${hpPct.toFixed(1)}%`;
      }
      layer.appendChild(pop);
      window.setTimeout(() => pop.remove(), 1180);
    }
  }

  private syncBattleHud(): void {
    const bm = this.battle!;

    for (let i = 0; i < 2; i++) {
      const f = bm.fighters[i];
      const prefix = i === 0 ? 'p1' : 'p2';
      const hpPct = (f.hp / f.maxHp) * 100;
      if (this.ghostHp[i] > f.hp) {
        this.ghostHp[i] = Math.max(f.hp, this.ghostHp[i] - 4.5);
      } else {
        this.ghostHp[i] = f.hp;
      }

      this.updateHpBarDeltaVfx(i as 0 | 1, f.hp, f.maxHp, bm.roundNumber);

      const hpFill = this.stageFrame.querySelector(`#${prefix}-hp-fill`) as HTMLElement | null;
      const hpGhost = this.stageFrame.querySelector(`#${prefix}-hp-ghost`) as HTMLElement | null;
      const hpNum = this.stageFrame.querySelector(`#${prefix}-hp-num`) as HTMLElement | null;
      if (hpFill) {
        hpFill.style.width = `${hpPct.toFixed(1)}%`;
        hpFill.classList.toggle('low', hpPct < 25);
      }
      if (hpGhost) hpGhost.style.width = `${((this.ghostHp[i] / f.maxHp) * 100).toFixed(1)}%`;
      if (hpNum) hpNum.textContent = `${Math.ceil(f.hp)} / ${f.maxHp}`;

      const spFill = this.stageFrame.querySelector(`#${prefix}-sp-fill`) as HTMLElement | null;
      const spNum = this.stageFrame.querySelector(`#${prefix}-sp-num`) as HTMLElement | null;
      if (spFill) {
        spFill.style.width = `${f.sp.toFixed(1)}%`;
        spFill.classList.toggle('tier2-ready', f.sp >= TIER2_SP_COST);
        spFill.classList.toggle('tier1-ready', f.sp >= TIER1_SP_COST && f.sp < TIER2_SP_COST);
      }
      if (spNum) spNum.textContent = `SP ${Math.floor(f.sp)} / 100`;

      const cdPill = this.stageFrame.querySelector(`#${prefix}-cd-pill`) as HTMLElement | null;
      if (cdPill) {
        if (f.mathBreakCooldown > 0.05) {
          cdPill.textContent = `CD CHIÊU ${f.mathBreakCooldown.toFixed(1)}s`;
          cdPill.className = 'cd-pill cooling';
        } else if (f.sp >= TIER2_SP_COST) {
          cdPill.textContent = 'ULTI SẴN SÀNG';
          cdPill.className = 'cd-pill ready';
        } else if (f.sp >= TIER1_SP_COST) {
          cdPill.textContent = 'CHIÊU 1 SẴN SÀNG';
          cdPill.className = 'cd-pill ready';
        } else {
          cdPill.textContent = 'TÍCH SP...';
          cdPill.className = 'cd-pill';
        }
      }

      const orbs = this.stageFrame.querySelectorAll(`#${prefix}-orbs .round-orb`);
      orbs.forEach((orb, idx) => orb.classList.toggle('won', idx < f.roundsWon));

      // Live Autonomous AI Telemetry Readout
      const intentEl = this.stageFrame.querySelector(`#${prefix}-ai-intent`);
      const planEl = this.stageFrame.querySelector(`#${prefix}-ai-plan`);
      if (intentEl) intentEl.textContent = f.aiIntentLabel;
      if (planEl) planEl.textContent = `Dự kiến: ${f.aiNextPlanLabel}`;
    }

    // Center Round Timer
    const rLabel = this.stageFrame.querySelector('#hud-round-label');
    const tDigits = this.stageFrame.querySelector('#hud-timer-digits');
    const tStatus = this.stageFrame.querySelector('#hud-timer-status');
    const isPausedClock = bm.combatState === 'MATH_BREAK' || bm.combatState === 'RESOLVE';
    if (rLabel) rLabel.textContent = bm.config.mode === 'TRAINING' ? 'LUYỆN TẬP' : `HIỆP ${bm.roundNumber}`;
    if (tDigits) {
      tDigits.textContent = bm.config.mode === 'TRAINING' ? '∞' : String(Math.ceil(bm.roundTimerSec));
      tDigits.classList.toggle('paused', isPausedClock);
    }
    if (tStatus) {
      tStatus.textContent =
        bm.combatState === 'MATH_BREAK'
          ? 'TẠM DỪNG • QUYẾT ĐÒN'
          : bm.combatState === 'PUNISH_WINDOW'
          ? 'PHẢN CÔNG +20%'
          : bm.combatState === 'RESOLVE'
          ? 'TRIỂN KHAI ĐÒN'
          : 'ĐANG GIAO TRANH';
      tStatus.classList.toggle('paused', isPausedClock);
    }

    const punishEl = this.stageFrame.querySelector('#punish-banner');
    punishEl?.classList.toggle('visible', bm.combatState === 'PUNISH_WINDOW');

    const rBanner = this.stageFrame.querySelector('#round-banner');
    if (rBanner) {
      rBanner.textContent = bm.roundBannerText;
      rBanner.classList.toggle('visible', Boolean(bm.roundBannerText));
    }

    if (bm.mathSession) {
      this.updateMathTimerUI(bm.mathSession);
    }
  }

  private syncMathOverlay(session: MathBreakSession | null): void {
    const overlay = this.stageFrame.querySelector('#math-overlay') as HTMLElement | null;
    if (!overlay) return;

    if (!session) {
      overlay.classList.remove('visible', 'tier2', 'action-light', 'action-tier1');
      this.renderedMathQuestionId = '';
      return;
    }

    overlay.classList.add('visible');
    overlay.classList.toggle('action-light', session.actionKind === 'light' && !session.isCounterMath);
    overlay.classList.toggle('action-tier1', session.actionKind === 'tier1' && !session.isCounterMath);
    overlay.classList.toggle('tier2', session.actionKind === 'tier2' && !session.isCounterMath);

    const isAiAnswering = !this.battle!.isHumanControlledMath(session.responderIndex);
    const badge = overlay.querySelector('#math-tier-badge') as HTMLElement;
    const subEl = overlay.querySelector('#math-action-sub') as HTMLElement;
    const cancelBtn = overlay.querySelector('#btn-math-cancel') as HTMLElement;
    const eqBox = overlay.querySelector('#math-equation') as HTMLElement;
    const choicesBox = overlay.querySelector('#math-choices') as HTMLElement;
    const aiNotice = overlay.querySelector('#math-ai-notice') as HTMLElement;
    const critHint = overlay.querySelector('#math-crit-hint') as HTMLElement;

    const responderName = this.battle!.fighters[session.responderIndex].config.name;
    const otherHeroName = this.battle!.fighters[1 - session.responderIndex].config.name;
    const comboMatch = session.actionLabel.match(/Combo \d+\/\d+/);
    const lightComboSuffix = comboMatch ? ` (${comboMatch[0]})` : '';

    if (session.isCounterMath) {
      badge.textContent = `⚡ ${responderName} đang thực hiện phá chiêu • ${session.timeLimitSec}s`;
      badge.className = 'math-tier-badge counter';
      subEl.textContent = `${responderName} đang phản chiêu: Trả lời đúng để PHÁ TAN tuyệt chiêu đối thủ & gây choáng!`;
    } else if (session.actionKind === 'light') {
      badge.textContent = `⚔ ${responderName} đang thực hiện đánh thường${lightComboSuffix} • ${session.timeLimitSec}s`;
      badge.className = 'math-tier-badge light';
      subEl.textContent = `Chọn đáp án đúng để ${responderName} tung đòn ngay • Sai → Hụt đòn & chuyển hành động tiếp`;
    } else if (session.actionKind === 'tier2') {
      badge.textContent = `👑 ${responderName} đang thực hiện tuyệt chiêu: ${session.actionLabel} • ${session.timeLimitSec}s`;
      badge.className = 'math-tier-badge';
      subEl.textContent = `${responderName} tụ Tuyệt Chiêu (50 SP): Đúng → Bùng nổ Cut-In • Sai → Choáng & mở Phản Công`;
    } else {
      badge.textContent = `🔥 ${responderName} đang thực hiện chiêu 1: ${session.actionLabel} • ${session.timeLimitSec}s`;
      badge.className = 'math-tier-badge tier1';
      subEl.textContent = `${responderName} tụ Kỹ Năng (25 SP): Đúng → Tung chiêu • Sai → Choáng 0.6s & chuyển hành động tiếp`;
    }

    cancelBtn.style.display = isAiAnswering || session.locked ? 'none' : 'inline-block';
    eqBox.textContent = session.question.prompt_text;

    const fastBonusText = session.actionKind === 'light' ? 'CHÍ MẠNG 1.25× (+4 SP THƯỞNG)' : 'CHÍ MẠNG 1.25× (+25 SP)';
    critHint.textContent = session.critDisabled
      ? '⚠ TẮT CHÍ MẠNG (Do sai ≥ 2 câu liên tiếp)'
      : `⚡ ≤ ${session.fastThresholdSec.toFixed(1)}s: ${fastBonusText}`;

    const keyHints =
      this.selectedMode === 'VS_P2' && session.responderIndex === 1
        ? ['7', '8', '9', '0']
        : ['1', '2', '3', '4'];

    if (this.renderedMathQuestionId !== session.question.question_id) {
      this.renderedMathQuestionId = session.question.question_id;
      choicesBox.innerHTML = session.question.choices
        .map(
          (ch, idx) => `
          <button class="math-choice-btn" data-choice-key="${ch.key}" ${isAiAnswering ? 'disabled' : ''}>
            <span class="choice-key-badge">${ch.key}</span>
            <span class="choice-value">${ch.label}</span>
            <span style="margin-left:auto;font-size:11px;color:#9d8b70">[${keyHints[idx]}]</span>
          </button>
        `
        )
        .join('');

      if (!isAiAnswering) {
        choicesBox.querySelectorAll<HTMLButtonElement>('[data-choice-key]').forEach((btn) => {
          btn.addEventListener('click', () => {
            this.handleMathChoiceClick(btn.dataset.choiceKey as ChoiceKey);
          });
        });
      }
    }

    aiNotice.textContent = `⏳ ${responderName} đang tụ lực giải toán — ${otherHeroName} đang tự động phòng thủ!`;
    aiNotice.style.display = isAiAnswering ? 'block' : 'none';

    if (session.locked) {
      choicesBox.querySelectorAll<HTMLButtonElement>('[data-choice-key]').forEach((btn) => {
        btn.disabled = true;
        const k = btn.dataset.choiceKey as ChoiceKey;
        if (k === session.question.correct_key) {
          btn.classList.add(session.outcome === 'FAST_CORRECT' ? 'res-fast' : 'res-correct');
        } else if (k === session.selectedKey && session.outcome === 'WRONG') {
          btn.classList.add('res-wrong');
        }
      });

      const lockedQId = session.question.question_id;
      window.setTimeout(() => {
        if (this.renderedMathQuestionId === lockedQId) {
          overlay.classList.remove('visible');
        }
      }, 220);
    }

    this.updateMathTimerUI(session);
  }

  private updateMathTimerUI(session: MathBreakSession): void {
    const fill = this.stageFrame.querySelector('#math-timer-fill') as HTMLElement | null;
    const leftText = this.stageFrame.querySelector('#math-time-left') as HTMLElement | null;
    const antiBar = this.stageFrame.querySelector('#math-anti-guess') as HTMLElement | null;
    const choicesBox = this.stageFrame.querySelector('#math-choices');

    const remaining = Math.max(0, session.timeLimitSec - session.elapsedSec);
    const pct = (remaining / session.timeLimitSec) * 100;

    if (fill) {
      fill.style.width = `${pct.toFixed(1)}%`;
      fill.classList.toggle('normal-zone', pct <= 50 && pct > 22);
      fill.classList.toggle('danger-zone', pct <= 22);
    }
    if (leftText) {
      leftText.textContent = `${remaining.toFixed(1)}s / ${session.timeLimitSec}s`;
    }

    const inLockWait = !session.locked && session.lockDelaySec > 0 && session.elapsedSec < session.lockDelaySec;
    if (antiBar) {
      antiBar.classList.toggle('visible', session.critDisabled);
      if (inLockWait) {
        const waitLeft = (session.lockDelaySec - session.elapsedSec).toFixed(1);
        antiBar.textContent = `🔒 KHÓA CHỐNG BẤM BỪA: Chờ ${waitLeft}s để chọn • Tắt Chí Mạng!`;
      } else if (session.critDisabled) {
        antiBar.textContent = '⚠ PHẠT CHỐNG BẤM BỪA: Tắt thưởng Chí Mạng 1.25× cho đến khi trả lời đúng!';
      }
    }

    if (choicesBox && !session.locked) {
      const isAiAnswering = this.selectedMode !== 'VS_P2' && session.responderIndex === 1;
      choicesBox.querySelectorAll<HTMLButtonElement>('[data-choice-key]').forEach((btn) => {
        btn.disabled = isAiAnswering || inLockWait;
        btn.classList.toggle('lock-wait', inLockWait);
      });
    }
  }

  private showMatchSummaryModal(winnerIdx: 0 | 1): void {
    if (!this.battle) return;
    const modal = this.stageFrame.querySelector('#summary-modal') as HTMLElement | null;
    const body = this.stageFrame.querySelector('#summary-card-body') as HTMLElement | null;
    if (!modal || !body) return;

    const winner = this.battle.fighters[winnerIdx];
    const [p1, p2] = this.battle.fighters;

    const acc = (f: typeof p1) => {
      const total = f.correctMathCount + f.wrongMathCount;
      return total === 0 ? '—' : `${Math.round((f.correctMathCount / total) * 100)}%`;
    };

    body.innerHTML = `
      <div class="summary-header">
        <img class="summary-winner-portrait" src="${getCharacterPortraitUrl(winner.config)}" alt="${winner.config.name}" />
        <div class="summary-title-col">
          <div class="summary-kicker">CHIẾN THẮNG CHUNG CUỘC • ${winnerIdx === 0 ? 'NGƯỜI CHƠI 1' : this.selectedMode === 'VS_AI' ? 'ĐỐI THỦ AI' : 'NGƯỜI CHƠI 2'}</div>
          <h2 class="summary-title">${winner.config.name}</h2>
          <div class="summary-score">TỈ SỐ HIỆP: ${p1.roundsWon} — ${p2.roundsWon} • Sân: ${this.battle.arena.name}</div>
        </div>
      </div>

      <div class="summary-stats-grid">
        <div class="summary-player-box">
          <h3>P1 • ${p1.config.name}</h3>
          <div class="summary-stat-line"><span>Tổng sát thương:</span><strong>${p1.totalDamageDealt}</strong></div>
          <div class="summary-stat-line"><span>Giải toán đúng:</span><strong>${p1.correctMathCount} câu (${acc(p1)})</strong></div>
          <div class="summary-stat-line"><span>Chí Mạng Nhanh (1.25×):</span><strong>${p1.fastCritCount} lần</strong></div>
          <div class="summary-stat-line"><span>Trả lời sai / Hết giờ:</span><strong>${p1.wrongMathCount} lần</strong></div>
        </div>

        <div class="summary-player-box">
          <h3>P2 • ${p2.config.name}</h3>
          <div class="summary-stat-line"><span>Tổng sát thương:</span><strong>${p2.totalDamageDealt}</strong></div>
          <div class="summary-stat-line"><span>Giải toán đúng:</span><strong>${p2.correctMathCount} câu (${acc(p2)})</strong></div>
          <div class="summary-stat-line"><span>Chí Mạng Nhanh (1.25×):</span><strong>${p2.fastCritCount} lần</strong></div>
          <div class="summary-stat-line"><span>Trả lời sai / Hết giờ:</span><strong>${p2.wrongMathCount} lần</strong></div>
        </div>
      </div>

      <div class="summary-actions">
        <button id="btn-sum-rematch" class="btn-gold">⚔ TÁI ĐẤU NGAY</button>
        <button id="btn-sum-select" class="btn-bronze">ĐỔI TƯỚNG &amp; SÂN ĐẤU</button>
        <button id="btn-sum-title" class="btn-bronze">TRANG CHỦ</button>
      </div>
    `;

    modal.classList.add('visible');

    body.querySelector('#btn-sum-rematch')?.addEventListener('click', () => {
      this.audio.playSfx('gong');
      this.startBattle();
    });
    body.querySelector('#btn-sum-select')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.showSelectScreen();
    });
    body.querySelector('#btn-sum-title')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.showTitleScreen();
    });
  }

  // ===========================================================================
  // ONLINE PvP HELPERS
  // ===========================================================================
  private escapeHtml(raw: string): string {
    return raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private saveOnlinePlayerName(raw: string): string {
    const cleaned = raw.trim().slice(0, 18) || this.onlinePlayerName;
    this.onlinePlayerName = cleaned;
    try {
      localStorage.setItem(PLAYER_NAME_STORAGE_KEY, cleaned);
    } catch {
      // ignore storage quota errors
    }
    return cleaned;
  }

  private formatPingBadgeText(): { label: string; cls: string } {
    if (this.onlineStatus === 'CONNECTING') {
      return {
        label: this.onlineRoom ? '🟡 ĐANG KẾT NỐI LẠI...' : '🟡 ĐANG KẾT NỐI MÁY CHỦ...',
        cls: 'ping-badge warn',
      };
    }
    if (this.onlineStatus === 'DISCONNECTED') {
      return { label: '🔴 CHƯA KẾT NỐI MÁY CHỦ', cls: 'ping-badge bad' };
    }
    const ms = Math.max(1, this.onlineRttMs || 1);
    if (ms <= 60) {
      return { label: `🟢 ONLINE • ${ms} ms`, cls: 'ping-badge good' };
    }
    if (ms <= 120) {
      return { label: `🟡 ONLINE • ${ms} ms`, cls: 'ping-badge warn' };
    }
    return { label: `🔴 PING CAO • ${ms} ms`, cls: 'ping-badge bad' };
  }

  private updateOnlineConnectionBadges(): void {
    const badge = this.stageFrame.querySelector('#online-ping-badge') as HTMLElement | null;
    if (!badge) return;
    const { label, cls } = this.formatPingBadgeText();
    badge.textContent = label;
    badge.className = cls;
  }

  private renderOnlineErrorBanner(): void {
    const el = this.stageFrame.querySelector('#online-error-banner') as HTMLElement | null;
    if (!el) return;
    if (this.onlineError) {
      el.textContent = `⚠ ${this.onlineError}`;
      el.classList.add('visible');
    } else {
      el.textContent = '';
      el.classList.remove('visible');
    }
  }

  private async ensureOnlineConnected(): Promise<boolean> {
    if (this.onlineStatus === 'CONNECTED') return true;
    try {
      await this.onlineClient.connect();
      this.onlineError = '';
      this.renderOnlineErrorBanner();
      return true;
    } catch (err) {
      this.onlineError =
        err instanceof Error ? err.message : 'Không thể kết nối máy chủ WebSocket Online.';
      this.renderOnlineErrorBanner();
      return false;
    }
  }

  // ===========================================================================
  // SCREEN 4: ONLINE PvP HUB (CREATE ROOM / JOIN CODE / QUICK MATCH)
  // ===========================================================================
  public showOnlineHub(): void {
    this.stopBattleLoop();
    if (this.onlineRoom) {
      this.onlineClient.leaveRoom();
      this.onlineRoom = null;
    }
    this.currentScreen = 'ONLINE_HUB';
    this.battle = null;
    this.onlineMirror = null;
    this.onlineMathPrompt = null;
    this.onlineMatchWinner = null;
    this.audio.setBgmDucked(false);
    this.audio.playBgm('menu');

    // Auto-connect to the unified WebSocket server
    void this.ensureOnlineConnected();

    const hero = ROSTER_MAP[this.onlineCharId] || ROSTER[0];
    const weaponIcons = hero.anchors
      .filter((a) => a.spritePath)
      .map(
        (a) =>
          `<img class="preview-weapon-thumb" src="${getWeaponSpriteUrl(a.spritePath!)}" alt="${a.weaponName}" title="${a.weaponName}" />`
      )
      .join('');
    const ping = this.formatPingBadgeText();

    this.stageFrame.innerHTML = `
      <div class="online-hub-screen">
        <div class="bronze-panel select-header">
          <button id="btn-online-back-title" class="btn-bronze">◀ TRANG CHỦ</button>
          <h1>🌐 ĐẤU TRƯỜNG ONLINE PvP</h1>
          <div class="online-header-right">
            <div id="online-ping-badge" class="${ping.cls}">${ping.label}</div>
            <button id="btn-online-reconnect" class="btn-bronze" style="padding:5px 10px;font-size:11px">↻ KẾT NỐI LẠI</button>
          </div>
        </div>

        <div class="online-hub-grid">
          <!-- Left Column: Warrior Profile & Quick Fighter Pick -->
          <div class="bronze-panel online-profile-panel">
            <div class="online-section-title">HỒ SƠ CHIẾN BINH CỦA BẠN</div>
            <label class="online-input-label" for="online-name-input">Tên hiển thị trong trận (tối đa 18 ký tự)</label>
            <input
              id="online-name-input"
              class="online-text-input"
              type="text"
              maxlength="18"
              value="${this.escapeHtml(this.onlinePlayerName)}"
              placeholder="Nhập tên của bạn..."
            />

            <div class="online-hero-showcase">
              <div class="preview-sprite-box" style="height:175px;flex:none">
                <img class="preview-char-img" style="max-height:170px" src="${getCharacterSpriteUrl(hero)}" alt="${hero.name}" />
                ${weaponIcons ? `<div class="preview-weapons-dock">${weaponIcons}</div>` : ''}
              </div>
              <div class="online-hero-meta">
                <div class="preview-char-name" style="font-size:20px">${hero.name}</div>
                <div class="preview-char-title">${hero.title} • ${hero.folder}</div>
                <div class="preview-weapon">⚔ ${hero.weaponDescription}</div>
                <div class="preview-skills" style="border-top:none;padding-top:2px">
                  <div><b>Chiêu 1 (25 SP):</b> ${hero.skills.t1Name}</div>
                  <div><b>Ulti (50 SP):</b> ${hero.skills.t2Name}</div>
                </div>
              </div>
            </div>

            <div class="online-mini-roster-label">Chọn nhanh tướng xuất trận (có thể đổi tiếp trong phòng chờ):</div>
            <div class="online-mini-roster">
              ${ROSTER.map(
                (c) => `
                  <button
                    class="char-tile online-mini-tile ${c.character_id === this.onlineCharId ? 'sel-p1' : ''}"
                    data-hub-char="${c.character_id}"
                    title="${c.name}"
                  >
                    <img src="${getCharacterPortraitUrl(c)}" alt="${c.name}" />
                    <div class="char-tile-name">${c.name}</div>
                  </button>
                `
              ).join('')}
            </div>
          </div>

          <!-- Right Column: Matchmaking, Create Room, Join by Code -->
          <div class="bronze-panel online-actions-panel">
            <div class="online-section-title">CHỌN PHƯƠNG THỨC THI ĐẤU ONLINE</div>
            <div id="online-error-banner" class="online-error-banner ${this.onlineError ? 'visible' : ''}">
              ${this.onlineError ? `⚠ ${this.escapeHtml(this.onlineError)}` : ''}
            </div>

            <div class="online-action-card highlight">
              <div class="online-card-info">
                <h3>⚡ GHÉP TRẬN NHANH (QUICK MATCH)</h3>
                <p>Tự động tìm đối thủ đang chờ hoặc mở sảnh chờ công khai để ghép đôi ngay lập tức.</p>
              </div>
              <button id="btn-online-quick" class="btn-gold online-card-btn">⚡ TÌM TRẬN NGAY</button>
            </div>

            <div class="online-action-card">
              <div class="online-card-info">
                <h3>🏰 TẠO PHÒNG RIÊNG (MÃ 6 KÝ TỰ)</h3>
                <p>Mở phòng riêng nhận mã <strong>TCXXXX</strong>, tự chọn 3 sân đấu Parallax &amp; thể thức Bo1/Bo3/Bo5 để mời bạn bè.</p>
              </div>
              <button id="btn-online-create" class="btn-bronze online-card-btn">🏰 TẠO PHÒNG</button>
            </div>

            <div class="online-action-card">
              <div class="online-card-info">
                <h3>🔑 VÀO PHÒNG BẰNG MÃ</h3>
                <p>Nhập mã phòng bạn bè vừa chia sẻ (không phân biệt chữ hoa/thường).</p>
                <div class="online-join-row">
                  <input
                    id="online-room-code"
                    class="online-code-input"
                    type="text"
                    maxlength="8"
                    placeholder="VD: TC7K2M"
                  />
                  <button id="btn-online-join" class="btn-gold online-join-btn">🔑 VÀO PHÒNG</button>
                </div>
              </div>
            </div>

            <div class="online-server-box">
              <div class="online-server-label">🌐 ĐỊA CHỈ MÁY CHỦ ONLINE (DÙNG CHO APP APK / WI-FI LAN)</div>
              <div class="online-join-row">
                <input
                  id="online-server-url"
                  class="online-server-input"
                  type="text"
                  value="${this.escapeHtml(this.onlineClient.getConfiguredServerUrl())}"
                  placeholder="${isNativeOfflineApp() ? 'VD: https://ten-server.run.app hoặc 192.168.1.5:5173' : 'Mặc định: tự động theo trang hiện tại (hoặc nhập URL khác)'}"
                />
                <button id="btn-online-save-server" class="btn-bronze online-server-btn">🔌 KẾT NỐI</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    // Wire events
    this.stageFrame.querySelector('#btn-online-back-title')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.showTitleScreen();
    });

    this.stageFrame.querySelector('#btn-online-reconnect')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.onlineClient.disconnect(false);
      void this.ensureOnlineConnected();
    });

    const serverUrlInput = this.stageFrame.querySelector('#online-server-url') as HTMLInputElement | null;
    const applyServerUrl = async () => {
      this.audio.playSfx('ui_click');
      try {
        const saved = this.onlineClient.setCustomServerUrl(serverUrlInput?.value || '');
        if (serverUrlInput && saved) serverUrlInput.value = saved;
        this.onlineError = '';
        this.renderOnlineErrorBanner();
        this.onlineClient.disconnect(false);
        await this.ensureOnlineConnected();
      } catch (err) {
        this.onlineError = err instanceof Error ? err.message : 'Địa chỉ máy chủ không hợp lệ.';
        this.renderOnlineErrorBanner();
      }
    };
    this.stageFrame.querySelector('#btn-online-save-server')?.addEventListener('click', () => {
      void applyServerUrl();
    });
    serverUrlInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        void applyServerUrl();
      }
    });

    const nameInput = this.stageFrame.querySelector('#online-name-input') as HTMLInputElement | null;
    nameInput?.addEventListener('input', () => {
      this.saveOnlinePlayerName(nameInput.value);
    });

    this.stageFrame.querySelectorAll<HTMLElement>('[data-hub-char]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.playSfx('ui_click');
        this.onlineCharId = btn.dataset.hubChar!;
        if (nameInput) this.saveOnlinePlayerName(nameInput.value);
        this.showOnlineHub();
      });
    });

    const getPlayerName = () => this.saveOnlinePlayerName(nameInput?.value || this.onlinePlayerName);

    this.stageFrame.querySelector('#btn-online-quick')?.addEventListener('click', async () => {
      this.audio.playSfx('ui_click');
      const ok = await this.ensureOnlineConnected();
      if (!ok) return;
      this.onlineClient.quickMatch(
        getPlayerName(),
        this.onlineCharId,
        this.selectedArenaId,
        this.roundsToWin
      );
    });

    this.stageFrame.querySelector('#btn-online-create')?.addEventListener('click', async () => {
      this.audio.playSfx('ui_click');
      const ok = await this.ensureOnlineConnected();
      if (!ok) return;
      this.onlineClient.createRoom(
        getPlayerName(),
        this.onlineCharId,
        this.selectedArenaId,
        this.roundsToWin
      );
    });

    const codeInput = this.stageFrame.querySelector('#online-room-code') as HTMLInputElement | null;
    const submitJoin = async () => {
      const code = (codeInput?.value || '').trim().toUpperCase();
      if (!code) {
        this.onlineError = 'Vui lòng nhập mã phòng (VD: TC7K2M).';
        this.renderOnlineErrorBanner();
        return;
      }
      this.audio.playSfx('ui_click');
      const ok = await this.ensureOnlineConnected();
      if (!ok) return;
      this.onlineClient.joinRoom(code, getPlayerName(), this.onlineCharId);
    };

    this.stageFrame.querySelector('#btn-online-join')?.addEventListener('click', () => {
      void submitJoin();
    });
    codeInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        void submitJoin();
      }
    });
  }

  // ===========================================================================
  // SCREEN 5: ONLINE WAITING ROOM (SHARED LOBBY, CHARACTER PICK & READY)
  // ===========================================================================
  public showOnlineRoom(): void {
    const room = this.onlineRoom;
    if (!room) {
      this.showOnlineHub();
      return;
    }

    this.stopBattleLoop();
    this.currentScreen = 'ONLINE_ROOM';
    this.onlineMirror = null;
    this.onlineMathPrompt = null;
    this.onlineMatchWinner = null;
    this.audio.setBgmDucked(false);
    this.audio.playBgm('menu');

    const yourSlot = room.yourSlot;
    const isHost = yourSlot === 0;
    const myPlayer = room.players[yourSlot];
    const p1 = room.players[0];
    const p2 = room.players[1];
    const p1Char = p1 ? ROSTER_MAP[p1.charId] : null;
    const p2Char = p2 ? ROSTER_MAP[p2.charId] : null;
    const ping = this.formatPingBadgeText();

    const filteredRoster = ROSTER.filter((c) => {
      if (this.onlineRoomFilter === 'ALL') return true;
      if (this.onlineRoomFilter === 'CORE') return c.isCoreRoster;
      return c.universe === this.onlineRoomFilter;
    });

    const renderOnlineSlot = (slot: 0 | 1) => {
      const player = room.players[slot];
      const isYou = slot === yourSlot;

      if (!player) {
        return `
          <div class="bronze-panel fighter-preview-card waiting-slot-card">
            <div class="preview-slot-badge">
              <span class="slot-p2">ĐỐI THỦ (P2)</span>
              <span>ĐANG CHỜ...</span>
            </div>
            <div class="waiting-slot-body">
              <div class="waiting-spinner">⚔</div>
              <div class="waiting-title">ĐANG CHỜ ĐỐI THỦ VÀO PHÒNG</div>
              <div class="waiting-sub">Gửi mã phòng bên dưới cho bạn bè hoặc chờ người chơi ghép nhanh:</div>
              <div class="waiting-big-code">${room.roomCode}</div>
            </div>
          </div>
        `;
      }

      const char = ROSTER_MAP[player.charId] || ROSTER[0];
      const atkPct = Math.round(((char.stats.damageMult - 0.85) / 0.35) * 100);
      const reachPct = Math.round(((char.stats.reach - 90) / 72) * 100);
      const spdPct = Math.round(((char.stats.speed - 300) / 130) * 100);
      const weaponIcons = char.anchors
        .filter((a) => a.spritePath)
        .map(
          (a) =>
            `<img class="preview-weapon-thumb" src="${getWeaponSpriteUrl(a.spritePath!)}" alt="${a.weaponName}" title="${a.weaponName}" />`
        )
        .join('');

      return `
        <div class="bronze-panel fighter-preview-card ${isYou ? 'picking' : ''}">
          <div class="preview-slot-badge">
            <span class="${slot === 0 ? 'slot-p1' : 'slot-p2'}">
              ${slot === 0 ? '👑 P1' : '⚔ P2'} • ${this.escapeHtml(player.name)}${isYou ? ' (BẠN)' : ''}
            </span>
            <span class="ready-badge ${player.ready ? 'is-ready' : ''}">
              ${player.ready ? '✅ SẴN SÀNG' : '⏳ CHỌN TƯỚNG'}
            </span>
          </div>
          <div class="preview-sprite-box ${slot === 1 ? 'flip' : ''}">
            <img class="preview-char-img" src="${getCharacterSpriteUrl(char)}" alt="${char.name}" />
            ${weaponIcons ? `<div class="preview-weapons-dock">${weaponIcons}</div>` : ''}
          </div>
          <div class="preview-char-name">${char.name}</div>
          <div class="preview-char-title">${char.title} • ${player.rttMs} ms</div>
          <div class="preview-weapon">⚔ ${char.weaponDescription}</div>
          <div class="stat-bars">
            <div class="stat-row"><span>Sát thương</span><div class="stat-track"><div class="stat-fill" style="width:${Math.min(100, Math.max(25, atkPct))}%"></div></div><strong>${Math.round(char.stats.damageMult * 100)}</strong></div>
            <div class="stat-row"><span>Tầm đánh</span><div class="stat-track"><div class="stat-fill" style="width:${Math.min(100, Math.max(25, reachPct))}%"></div></div><strong>${char.stats.reach}</strong></div>
            <div class="stat-row"><span>Tốc độ</span><div class="stat-track"><div class="stat-fill" style="width:${Math.min(100, Math.max(25, spdPct))}%"></div></div><strong>${Math.round(char.stats.speed / 4)}</strong></div>
          </div>
          <div class="preview-skills">
            <div><b>Chiêu 1 (25 SP):</b> ${char.skills.t1Name}</div>
            <div><b>Ulti (50 SP):</b> ${char.skills.t2Name}</div>
          </div>
        </div>
      `;
    };

    const filterKeys = ['ALL', 'CORE', 'ONE_PIECE', 'NARUTO', 'THREE_KINGDOMS', 'BONUS'];
    const myReady = Boolean(myPlayer?.ready);
    const bothPresent = Boolean(p1 && p2);

    this.stageFrame.innerHTML = `
      <div class="select-screen">
        <div class="bronze-panel select-header">
          <button id="btn-leave-room" class="btn-bronze">◀ RỜI PHÒNG</button>
          <div class="room-code-pill">
            <span>MÃ PHÒNG:</span>
            <strong id="room-code-value">${room.roomCode}</strong>
            <button id="btn-copy-code" class="btn-bronze room-copy-btn">📋 SAO CHÉP</button>
          </div>
          <div class="online-header-right">
            <div class="filter-bar">
              ${filterKeys
                .map(
                  (k) =>
                    `<button class="btn-bronze filter-pill ${this.onlineRoomFilter === k ? 'active' : ''}" data-room-filter="${k}">${UNIVERSE_LABELS[k]}</button>`
                )
                .join('')}
            </div>
            <div id="online-ping-badge" class="${ping.cls}">${ping.label}</div>
          </div>
        </div>

        <div class="select-main">
          ${renderOnlineSlot(0)}

          <div class="bronze-panel roster-center">
            <div class="roster-picker-bar">
              <div class="picker-tabs" style="align-items:center">
                <span class="online-slot-hint">
                  ${yourSlot === 0 ? '👑 Bạn là Chủ Phòng (P1)' : '⚔ Bạn là Khách (P2)'} — Chọn tướng cho đội của bạn
                </span>
              </div>
              <button id="btn-online-random-char" class="btn-bronze">🎲 NGẪU NHIÊN</button>
            </div>

            <div id="online-error-banner" class="online-error-banner ${this.onlineError ? 'visible' : ''}" style="margin-bottom:6px">
              ${this.onlineError ? `⚠ ${this.escapeHtml(this.onlineError)}` : ''}
            </div>

            <div class="roster-grid">
              ${filteredRoster
                .map((c) => {
                  const isP1 = p1Char?.character_id === c.character_id;
                  const isP2 = p2Char?.character_id === c.character_id;
                  const cls = isP1 && isP2 ? 'sel-both' : isP1 ? 'sel-p1' : isP2 ? 'sel-p2' : '';
                  const tagHtml =
                    isP1 && isP2
                      ? '<span class="char-tile-tag tag-p1">P1/2</span>'
                      : isP1
                      ? '<span class="char-tile-tag tag-p1">P1</span>'
                      : isP2
                      ? '<span class="char-tile-tag tag-p2">P2</span>'
                      : '';
                  return `
                    <button class="char-tile ${cls}" data-online-char="${c.character_id}" title="${c.name} — ${c.weaponDescription}">
                      <span class="char-tile-code">${c.folder.replace('Char_', '#')}</span>
                      ${tagHtml}
                      <img src="${getCharacterPortraitUrl(c)}" alt="${c.name}" />
                      <div class="char-tile-name">${c.name}</div>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </div>

          ${renderOnlineSlot(1)}
        </div>

        <div class="bronze-panel select-footer">
          <div class="arena-strip">
            ${ARENAS.map(
              (a) => `
              <div
                class="arena-card ${room.arenaId === a.id ? 'selected' : ''} ${isHost ? '' : 'readonly'}"
                data-online-arena="${a.id}"
                style="background-image:url('${a.imagePath}')"
              >
                <div class="arena-card-title">${a.name}</div>
                <div class="arena-card-sub">${isHost ? a.subtitle : room.arenaId === a.id ? 'Sân đã chọn' : 'Chủ phòng chọn'}</div>
              </div>
            `
            ).join('')}
          </div>

          <div class="match-opts">
            <div class="opt-row">
              <span>Thể thức:</span>
              <div class="opt-pills">
                <button class="btn-bronze ${room.roundsToWin === 1 ? 'active' : ''}" data-online-rounds="1" ${isHost ? '' : 'disabled'}>Bo1</button>
                <button class="btn-bronze ${room.roundsToWin === 2 ? 'active' : ''}" data-online-rounds="2" ${isHost ? '' : 'disabled'}>Bo3</button>
                <button class="btn-bronze ${room.roundsToWin === 3 ? 'active' : ''}" data-online-rounds="3" ${isHost ? '' : 'disabled'}>Bo5</button>
              </div>
            </div>
            <div class="opt-row">
              <span>Trạng thái:</span>
              <span style="color:var(--gold-bright)">
                ${!bothPresent ? 'Chờ người chơi thứ 2...' : p1?.ready && p2?.ready ? 'Đang khởi trận!' : 'Cả 2 bấm Sẵn Sàng để bắt đầu'}
              </span>
            </div>
          </div>

          <button id="btn-online-ready" class="${myReady ? 'btn-bronze btn-ready-cancel' : 'btn-gold'} btn-start-fight">
            ${myReady ? '✕ HỦY SẴN SÀNG' : bothPresent ? '⚔ SẴN SÀNG!' : '✓ SẴN SÀNG CHỜ'}
          </button>
        </div>
      </div>
    `;

    // Wire Waiting Room events
    this.stageFrame.querySelector('#btn-leave-room')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.onlineClient.leaveRoom();
      this.onlineRoom = null;
      this.showOnlineHub();
    });

    this.stageFrame.querySelector('#btn-copy-code')?.addEventListener('click', (e) => {
      this.audio.playSfx('ui_click');
      const btn = e.currentTarget as HTMLElement;
      navigator.clipboard?.writeText(room.roomCode).catch(() => {});
      btn.textContent = '✅ ĐÃ CHÉP!';
      window.setTimeout(() => {
        btn.textContent = '📋 SAO CHÉP';
      }, 1400);
    });

    this.stageFrame.querySelectorAll<HTMLElement>('[data-room-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.playSfx('ui_click');
        this.onlineRoomFilter = btn.dataset.roomFilter || 'ALL';
        this.showOnlineRoom();
      });
    });

    this.stageFrame.querySelectorAll<HTMLElement>('[data-online-char]').forEach((tile) => {
      tile.addEventListener('click', () => {
        this.audio.playSfx('ui_click');
        const cid = tile.dataset.onlineChar!;
        this.onlineCharId = cid;
        this.onlineClient.updateLoadout({ charId: cid });
      });
    });

    this.stageFrame.querySelector('#btn-online-random-char')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      const rand = ROSTER[Math.floor(Math.random() * ROSTER.length)];
      this.onlineCharId = rand.character_id;
      this.onlineClient.updateLoadout({ charId: rand.character_id });
    });

    if (isHost) {
      this.stageFrame.querySelectorAll<HTMLElement>('[data-online-arena]').forEach((card) => {
        card.addEventListener('click', () => {
          this.audio.playSfx('ui_click');
          const arenaId = card.dataset.onlineArena as ArenaId;
          this.selectedArenaId = arenaId;
          this.onlineClient.updateLoadout({ arenaId });
        });
      });

      this.stageFrame.querySelectorAll<HTMLElement>('[data-online-rounds]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.audio.playSfx('ui_click');
          const rounds = Number(btn.dataset.onlineRounds);
          this.roundsToWin = rounds;
          this.onlineClient.updateLoadout({ roundsToWin: rounds });
        });
      });
    }

    this.stageFrame.querySelector('#btn-online-ready')?.addEventListener('click', () => {
      this.audio.playSfx(myReady ? 'ui_click' : 'gong');
      this.onlineClient.updateLoadout({ ready: !myReady });
    });
  }

  // ===========================================================================
  // SCREEN 6: LIVE 60 FPS ONLINE PvP BATTLE (SERVER-AUTHORITATIVE)
  // ===========================================================================
  private async startOnlineBattle(info: {
    arenaId: ArenaId;
    roundsToWin: number;
    p1CharId: string;
    p2CharId: string;
    p1Name: string;
    p2Name: string;
  }): Promise<void> {
    this.stopBattleLoop();
    this.currentScreen = 'ONLINE_BATTLE';
    this.battle = null;
    this.onlineMatchInfo = info;
    this.onlineMathPrompt = null;
    this.onlineMathLocked = false;
    this.onlineMathSelectedKey = null;
    this.onlineMatchWinner = null;
    this.renderedMathQuestionId = '';
    this.ghostHp = [1000, 1000];
    this.resetHpDeltaTrackers();
    this.skeletalRenderer.clearTrails();

    const p1Cfg = ROSTER_MAP[info.p1CharId];
    const p2Cfg = ROSTER_MAP[info.p2CharId];
    const arenaCfg = ARENA_MAP[info.arenaId];

    this.onlineMirror = new OnlineBattleMirror(
      info.arenaId,
      info.p1CharId,
      info.p2CharId,
      info.roundsToWin
    );

    await Promise.all([
      this.skeletalRenderer.preloadCharacter(p1Cfg),
      this.skeletalRenderer.preloadCharacter(p2Cfg),
      this.arenaRenderer.preloadArena(arenaCfg),
    ]);

    this.audio.setBgmDucked(false);
    this.audio.playBgm(arenaCfg.bgmTrack);
    this.audio.playSfx('gong');

    const yourSlot = this.onlineRoom?.yourSlot ?? 0;
    const roomCode = this.onlineRoom?.roomCode ?? '';
    const ping = this.formatPingBadgeText();
    const orbSlots = (count: number) =>
      Array.from({ length: count }, (_, idx) => `<div class="round-orb" data-orb="${idx}"></div>`).join('');

    this.stageFrame.innerHTML = `
      <div class="battle-screen">
        <canvas id="battle-canvas" width="${CANVAS_W}" height="${CANVAS_H}"></canvas>

        <!-- Bronze-Gold Top HUD with Online Player Names -->
        <div class="battle-hud">
          <!-- P1 HUD -->
          <div class="hud-fighter p1">
            <div class="hud-avatar-frame">
              <img src="${getCharacterPortraitUrl(p1Cfg)}" alt="${p1Cfg.name}" />
            </div>
            <div class="hud-bars-col">
              <div class="hud-name-row">
                <span class="hud-name-label">
                  ${this.escapeHtml(info.p1Name)}${yourSlot === 0 ? ' (BẠN)' : ''} • ${p1Cfg.name}
                </span>
                <div class="round-orbs" id="p1-orbs">${orbSlots(info.roundsToWin)}</div>
              </div>
              <div class="hp-bar-wrap" id="p1-hp-wrap">
                <div class="hp-track" id="p1-hp-track">
                  <div class="hp-ghost-bar" id="p1-hp-ghost"></div>
                  <div class="hp-fill-bar" id="p1-hp-fill"></div>
                  <div class="hp-num" id="p1-hp-num">1000 / 1000</div>
                </div>
                <div class="hp-combo-loss" id="p1-hp-combo-loss"></div>
                <div class="hp-delta-layer" id="p1-hp-delta-layer"></div>
              </div>
              <div class="sp-row">
                <div class="sp-track">
                  <div class="sp-fill-bar" id="p1-sp-fill"></div>
                  <div class="sp-tick" style="left:25%"></div>
                  <div class="sp-tick" style="left:50%"></div>
                  <div class="sp-num" id="p1-sp-num">SP 0 / 100</div>
                </div>
                <div class="cd-pill ready" id="p1-cd-pill">TÍCH SP...</div>
              </div>
            </div>
          </div>

          <!-- Center Round Timer -->
          <div class="hud-timer-box">
            <div class="timer-round-label" id="hud-round-label">HIỆP 1</div>
            <div class="timer-digits" id="hud-timer-digits">75</div>
            <div class="timer-status-tag" id="hud-timer-status">ONLINE PvP</div>
          </div>

          <!-- P2 HUD -->
          <div class="hud-fighter p2">
            <div class="hud-avatar-frame">
              <img src="${getCharacterPortraitUrl(p2Cfg)}" alt="${p2Cfg.name}" />
            </div>
            <div class="hud-bars-col">
              <div class="hud-name-row">
                <span class="hud-name-label">
                  ${p2Cfg.name} • ${this.escapeHtml(info.p2Name)}${yourSlot === 1 ? ' (BẠN)' : ''}
                </span>
                <div class="round-orbs" id="p2-orbs">${orbSlots(info.roundsToWin)}</div>
              </div>
              <div class="hp-bar-wrap" id="p2-hp-wrap">
                <div class="hp-track" id="p2-hp-track">
                  <div class="hp-ghost-bar" id="p2-hp-ghost"></div>
                  <div class="hp-fill-bar" id="p2-hp-fill"></div>
                  <div class="hp-num" id="p2-hp-num">1000 / 1000</div>
                </div>
                <div class="hp-combo-loss" id="p2-hp-combo-loss"></div>
                <div class="hp-delta-layer" id="p2-hp-delta-layer"></div>
              </div>
              <div class="sp-row">
                <div class="sp-track">
                  <div class="sp-fill-bar" id="p2-sp-fill"></div>
                  <div class="sp-tick" style="right:25%"></div>
                  <div class="sp-tick" style="right:50%"></div>
                  <div class="sp-num" id="p2-sp-num">SP 0 / 100</div>
                </div>
                <div class="cd-pill ready" id="p2-cd-pill">TÍCH SP...</div>
              </div>
            </div>
          </div>
        </div>

        <!-- Online Ping Pill & Utility Buttons -->
        <div class="hud-utils online-hud-utils">
          <div id="online-ping-badge" class="${ping.cls}">${ping.label}</div>
          ${roomCode ? `<div class="online-room-chip">PHÒNG ${roomCode}</div>` : ''}
          <button id="btn-hud-mute" class="btn-bronze hud-util-btn" title="Bật/Tắt Âm Thanh">${this.audio.muted ? '🔇' : '🔊'}</button>
          <button id="btn-online-leave-battle" class="btn-bronze hud-util-btn" title="Rời Trận Online">🚪</button>
        </div>

        <!-- Punish Window, Non-Intrusive Opponent-Math Pill & Round Center Callout -->
        <div id="punish-banner" class="punish-banner">⚡ CỬA SỔ PHẢN CÔNG • +20% SÁT THƯƠNG!</div>
        <div id="opponent-math-pill" class="opponent-math-pill"></div>
        <div id="round-banner" class="round-center-banner">HIỆP 1</div>

        <!-- CHEAT-PROOF ONLINE MATH OVERLAY (STRICTLY ONLY SHOWN FOR YOUR OWN TURN!) -->
        <div id="math-overlay" class="math-overlay" role="dialog" aria-label="Hộp Thoại Giải Toán Online PvP">
          <div class="math-header">
            <div id="math-tier-badge" class="math-tier-badge">⚔ ${p1Cfg.name} đang thực hiện đòn đánh</div>
            <button id="btn-math-cancel" class="btn-math-cancel">✕ BỎ QUA ĐÒN (ESC)</button>
          </div>
          <div id="math-action-sub" class="math-action-sub">
            Đúng → Triển khai ngay • Sai → Hụt đòn, choáng 0.6s &amp; mở Phản Công
          </div>
          <div class="math-timer-track">
            <div id="math-timer-fill" class="math-timer-fill"></div>
            <div class="math-crit-marker" title="Ngưỡng Chí Mạng Nhanh (>50% thời gian, có bù trễ RTT/2)"></div>
          </div>
          <div class="math-timer-labels">
            <span id="math-time-left">6.0s</span>
            <span id="math-crit-hint">⚡ &gt;50% THỜI GIAN: CHÍ MẠNG 1.25×</span>
          </div>
          <div id="math-anti-guess" class="math-anti-guess-bar">
            🔒 CHỐNG BẤM BỪA: Đang khóa 1.5s • Tắt Chí Mạng đến khi trả lời đúng!
          </div>
          <div id="math-equation" class="math-equation-box">...</div>
          <div id="math-choices" class="math-choices-grid"></div>
          <div id="math-ai-notice" class="math-ai-notice" style="display:none"></div>
        </div>

        <!-- Bottom Online Tactical Telemetry Bar -->
        <div class="ai-telemetry-bar" id="ai-telemetry-bar">
          <div class="ai-telemetry-side p1">
            <div class="ai-tag">⚔ ${p1Cfg.name.toUpperCase()} • ${this.escapeHtml(info.p1Name)}${yourSlot === 0 ? ' (BẠN)' : ''}</div>
            <div class="ai-intent-text" id="p1-ai-intent">Đang áp sát mục tiêu</div>
            <div class="ai-plan-pill" id="p1-ai-plan">Dự kiến: ⚔ Đánh Thường</div>
          </div>

          <div class="ai-telemetry-center">
            <div class="ai-mode-badge">🌐 ĐẤU TRÍ ONLINE PvP • SERVER 60Hz</div>
            <div class="ai-mode-hint">Chỉ hiện bảng giải toán lượt của bạn — Chạm A–D (hoặc phím 1–4) thật nhanh để kích hoạt đòn!</div>
          </div>

          <div class="ai-telemetry-side p2">
            <div class="ai-tag p2-tag">⚔ ${p2Cfg.name.toUpperCase()} • ${this.escapeHtml(info.p2Name)}${yourSlot === 1 ? ' (BẠN)' : ''}</div>
            <div class="ai-intent-text" id="p2-ai-intent">Đang quan sát</div>
            <div class="ai-plan-pill" id="p2-ai-plan">Dự kiến: ⚔ Đánh Thường</div>
          </div>
        </div>

        <!-- Online Match Summary Modal -->
        <div id="summary-modal" class="modal-backdrop">
          <div id="summary-card-body" class="bronze-panel summary-card"></div>
        </div>

        <!-- Opponent Disconnected Modal -->
        <div id="disconnect-modal" class="modal-backdrop">
          <div id="disconnect-card-body" class="bronze-panel summary-card" style="width:480px"></div>
        </div>
      </div>
    `;

    this.canvas = this.stageFrame.querySelector('#battle-canvas') as HTMLCanvasElement;
    this.ctx = this.canvas.getContext('2d')!;

    this.stageFrame.querySelector('#btn-hud-mute')?.addEventListener('click', (e) => {
      const m = this.audio.toggleMute();
      (e.currentTarget as HTMLElement).textContent = m ? '🔇' : '🔊';
    });
    this.stageFrame.querySelector('#btn-online-leave-battle')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.onlineClient.leaveRoom();
      this.onlineRoom = null;
      this.showOnlineHub();
    });
    this.stageFrame.querySelector('#btn-math-cancel')?.addEventListener('click', () => {
      this.handleMathCancelClick();
    });

    this.lastFrameTs = performance.now();
    this.rafId = requestAnimationFrame((ts) => this.onlineLoop(ts));
  }

  private handleOnlineSnapshot(snap: StateSnapshotPayload): void {
    if (this.currentScreen !== 'ONLINE_BATTLE' || !this.onlineMirror) return;
    const arenaCfg = this.onlineMirror.arena;

    this.onlineMirror.applySnapshot(snap, (ev) => {
      const groundY = CANVAS_H * arenaCfg.floorYRatio;
      switch (ev.type) {
        case 'hit':
          this.arenaRenderer.spawnHitBurst(
            this.worldToScreenX(ev.x),
            groundY - ev.y,
            ev.color,
            ev.heavy
          );
          break;
        case 'shieldBreak':
          this.arenaRenderer.spawnShieldBreak(this.worldToScreenX(ev.x), groundY - ev.y);
          break;
        case 'ultiImpact':
          this.arenaRenderer.spawnUltiExplosion(
            this.worldToScreenX(ev.x),
            groundY - ev.y,
            ev.primary,
            ev.secondary
          );
          break;
        case 'sound':
          this.audio.playSfx(ev.sfx);
          break;
      }
    });

    if (this.onlineMathPrompt && snap.mathElapsedSec !== null && !this.onlineMathLocked) {
      // Gently lock client countdown bar to server authoritative elapsed time
      this.onlineMathPrompt.elapsedSec = snap.mathElapsedSec;
    }
  }

  private handleOnlineMathPrompt(prompt: NetMathPromptPayload | null): void {
    if (this.currentScreen !== 'ONLINE_BATTLE') return;
    this.onlineMathPrompt = prompt ? { ...prompt } : null;
    this.onlineMathLocked = false;
    this.onlineMathSelectedKey = null;
    const yourSlot = this.onlineRoom?.yourSlot ?? 0;
    const isYourTurn = prompt !== null && prompt.responderIndex === yourSlot;
    // Duck BGM only when YOU are solving your own math prompt
    this.audio.setBgmDucked(isYourTurn);
    this.syncOnlineMathOverlay(this.onlineMathPrompt);
  }

  private submitOnlineMathChoice(key: ChoiceKey): void {
    const prompt = this.onlineMathPrompt;
    const yourSlot = this.onlineRoom?.yourSlot;
    if (!prompt || yourSlot === undefined || this.onlineMathLocked) return;
    if (prompt.responderIndex !== yourSlot) return;
    if (prompt.lockDelaySec > 0 && prompt.elapsedSec < prompt.lockDelaySec) return;

    this.onlineMathLocked = true;
    this.onlineMathSelectedKey = key;
    this.stageFrame
      .querySelectorAll<HTMLButtonElement>('#math-choices [data-choice-key]')
      .forEach((btn) => {
        btn.disabled = true;
      });
    const cancelBtn = this.stageFrame.querySelector('#btn-math-cancel') as HTMLElement | null;
    if (cancelBtn) cancelBtn.style.display = 'none';

    this.onlineClient.submitMathAnswer(prompt.question_id, key);
  }

  private submitOnlineMathCancel(): void {
    const prompt = this.onlineMathPrompt;
    const yourSlot = this.onlineRoom?.yourSlot;
    if (!prompt || yourSlot === undefined || this.onlineMathLocked) return;
    if (prompt.responderIndex !== yourSlot) return;

    this.onlineMathLocked = true;
    this.onlineClient.cancelMath(prompt.question_id);
  }

  private formatOpponentMathPillText(prompt: NetMathPromptPayload): string {
    const responderPlayerName =
      prompt.responderIndex === 0
        ? this.onlineMatchInfo?.p1Name || 'P1'
        : this.onlineMatchInfo?.p2Name || 'P2';
    const responderHeroName =
      this.onlineMirror?.fighters[prompt.responderIndex].config.name || responderPlayerName;
    const remaining = Math.max(0, prompt.timeLimitSec - prompt.elapsedSec).toFixed(1);
    const kindTag = prompt.isCounterMath
      ? 'phá chiêu'
      : prompt.actionKind === 'tier2'
      ? 'tụ Tuyệt Chiêu'
      : prompt.actionKind === 'tier1'
      ? 'tụ Chiêu 1'
      : 'đánh thường';
    return `⏳ ${responderHeroName} (${responderPlayerName}) đang giải toán ${kindTag} • ${remaining}s`;
  }

  private syncOnlineMathOverlay(prompt: NetMathPromptPayload | null): void {
    const overlay = this.stageFrame.querySelector('#math-overlay') as HTMLElement | null;
    const oppPill = this.stageFrame.querySelector('#opponent-math-pill') as HTMLElement | null;
    if (!overlay) return;

    if (!prompt) {
      overlay.classList.remove('visible', 'tier2', 'action-light', 'action-tier1');
      oppPill?.classList.remove('visible');
      this.renderedMathQuestionId = '';
      return;
    }

    const yourSlot = this.onlineRoom?.yourSlot ?? 0;
    const isYourTurn = prompt.responderIndex === yourSlot;

    // ONLINE RULE: NEVER open or display the opponent's math dialog on your screen!
    if (!isYourTurn) {
      overlay.classList.remove('visible', 'tier2', 'action-light', 'action-tier1');
      this.renderedMathQuestionId = '';
      if (oppPill) {
        oppPill.textContent = this.formatOpponentMathPillText(prompt);
        oppPill.classList.add('visible');
      }
      return;
    }

    // YOUR TURN: hide opponent pill and display your math execution dialog cleanly
    oppPill?.classList.remove('visible');
    overlay.classList.add('visible');
    overlay.classList.toggle('action-light', prompt.actionKind === 'light' && !prompt.isCounterMath);
    overlay.classList.toggle('action-tier1', prompt.actionKind === 'tier1' && !prompt.isCounterMath);
    overlay.classList.toggle('tier2', prompt.actionKind === 'tier2' && !prompt.isCounterMath);

    const badge = overlay.querySelector('#math-tier-badge') as HTMLElement;
    const subEl = overlay.querySelector('#math-action-sub') as HTMLElement;
    const cancelBtn = overlay.querySelector('#btn-math-cancel') as HTMLElement;
    const eqBox = overlay.querySelector('#math-equation') as HTMLElement;
    const choicesBox = overlay.querySelector('#math-choices') as HTMLElement;
    const aiNotice = overlay.querySelector('#math-ai-notice') as HTMLElement;
    const critHint = overlay.querySelector('#math-crit-hint') as HTMLElement;

    const responderPlayerName =
      prompt.responderIndex === 0
        ? this.onlineMatchInfo?.p1Name || 'P1'
        : this.onlineMatchInfo?.p2Name || 'P2';
    const responderHeroName =
      this.onlineMirror?.fighters[prompt.responderIndex].config.name || responderPlayerName;
    const comboMatch = prompt.actionLabel.match(/Combo \d+\/\d+/);
    const lightComboSuffix = comboMatch ? ` (${comboMatch[0]})` : '';

    if (prompt.isCounterMath) {
      badge.textContent = `⚡ ${responderHeroName} đang thực hiện phá chiêu • ${prompt.timeLimitSec}s`;
      badge.className = 'math-tier-badge counter';
      subEl.textContent = `Lượt bạn: Trả lời đúng để ${responderHeroName} PHÁ TAN tuyệt chiêu đối thủ & gây choáng!`;
    } else if (prompt.actionKind === 'light') {
      badge.textContent = `⚔ ${responderHeroName} đang thực hiện đánh thường${lightComboSuffix} • ${prompt.timeLimitSec}s`;
      badge.className = 'math-tier-badge light';
      subEl.textContent = `Lượt bạn: Chọn đúng để ${responderHeroName} đánh ngay • Sai → Hụt đòn & chuyển chiêu`;
    } else if (prompt.actionKind === 'tier2') {
      badge.textContent = `👑 ${responderHeroName} đang thực hiện tuyệt chiêu: ${prompt.actionLabel} • ${prompt.timeLimitSec}s`;
      badge.className = 'math-tier-badge';
      subEl.textContent = `Lượt bạn: ${responderHeroName} tụ Tuyệt Chiêu (50 SP) — Đúng → Bùng nổ Cut-In • Sai → Phản Công`;
    } else {
      badge.textContent = `🔥 ${responderHeroName} đang thực hiện chiêu 1: ${prompt.actionLabel} • ${prompt.timeLimitSec}s`;
      badge.className = 'math-tier-badge tier1';
      subEl.textContent = `Lượt bạn: ${responderHeroName} tụ Kỹ Năng (25 SP) — Đúng → Tung chiêu • Sai → Choáng 0.6s`;
    }

    cancelBtn.style.display = !this.onlineMathLocked ? 'inline-block' : 'none';
    eqBox.textContent = prompt.prompt_text;

    const fastBonusText =
      prompt.actionKind === 'light' ? 'CHÍ MẠNG 1.25× (+4 SP)' : 'CHÍ MẠNG 1.25× (+25 SP)';
    critHint.textContent = prompt.critDisabled
      ? '⚠ TẮT CHÍ MẠNG (Do sai ≥ 2 câu liên tiếp)'
      : `⚡ ≤ ${prompt.fastThresholdSec.toFixed(1)}s: ${fastBonusText}`;

    if (this.renderedMathQuestionId !== prompt.question_id) {
      this.renderedMathQuestionId = prompt.question_id;
      const keyHints = ['1', '2', '3', '4'];
      choicesBox.innerHTML = prompt.choices
        .map(
          (ch, idx) => `
          <button class="math-choice-btn" data-choice-key="${ch.key}">
            <span class="choice-key-badge">${ch.key}</span>
            <span class="choice-value">${ch.label}</span>
            <span style="margin-left:auto;font-size:11px;color:#9d8b70">[${keyHints[idx]}]</span>
          </button>
        `
        )
        .join('');

      choicesBox.querySelectorAll<HTMLButtonElement>('[data-choice-key]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.handleMathChoiceClick(btn.dataset.choiceKey as ChoiceKey);
        });
      });
    }

    aiNotice.style.display = 'none';
    this.updateOnlineMathTimerUI(prompt);
  }

  private applyOnlineMathResolved(res: NetMathResolvedPayload): void {
    if (this.currentScreen !== 'ONLINE_BATTLE') return;
    const yourSlot = this.onlineRoom?.yourSlot ?? 0;
    const oppPill = this.stageFrame.querySelector('#opponent-math-pill') as HTMLElement | null;
    const overlay = this.stageFrame.querySelector('#math-overlay') as HTMLElement | null;

    this.onlineMathLocked = true;

    // Never flash or open the math modal for the opponent's resolved question!
    if (res.responderIndex !== yourSlot) {
      oppPill?.classList.remove('visible');
      overlay?.classList.remove('visible');
      return;
    }

    const choicesBox = this.stageFrame.querySelector('#math-choices');
    const cancelBtn = this.stageFrame.querySelector('#btn-math-cancel') as HTMLElement | null;
    if (!overlay || !choicesBox) return;

    if (cancelBtn) cancelBtn.style.display = 'none';

    const pickedKey = res.selectedKey ?? this.onlineMathSelectedKey;
    choicesBox.querySelectorAll<HTMLButtonElement>('[data-choice-key]').forEach((btn) => {
      btn.disabled = true;
      const k = btn.dataset.choiceKey as ChoiceKey;
      if (k === res.correct_key) {
        btn.classList.add(res.outcome === 'FAST_CORRECT' ? 'res-fast' : 'res-correct');
      } else if (k === pickedKey && res.outcome === 'WRONG') {
        btn.classList.add('res-wrong');
      }
    });

    const lockedQId = res.question_id;
    window.setTimeout(() => {
      if (this.renderedMathQuestionId === lockedQId) {
        overlay.classList.remove('visible');
      }
    }, 220);
  }

  private updateOnlineMathTimerUI(prompt: NetMathPromptPayload): void {
    const yourSlot = this.onlineRoom?.yourSlot ?? 0;
    const isYourTurn = prompt.responderIndex === yourSlot;

    if (!isYourTurn) {
      const oppPill = this.stageFrame.querySelector('#opponent-math-pill') as HTMLElement | null;
      if (oppPill && !this.onlineMathLocked) {
        oppPill.textContent = this.formatOpponentMathPillText(prompt);
      }
      return;
    }

    const fill = this.stageFrame.querySelector('#math-timer-fill') as HTMLElement | null;
    const leftText = this.stageFrame.querySelector('#math-time-left') as HTMLElement | null;
    const antiBar = this.stageFrame.querySelector('#math-anti-guess') as HTMLElement | null;
    const choicesBox = this.stageFrame.querySelector('#math-choices');

    const remaining = Math.max(0, prompt.timeLimitSec - prompt.elapsedSec);
    const pct = (remaining / prompt.timeLimitSec) * 100;

    if (fill) {
      fill.style.width = `${pct.toFixed(1)}%`;
      fill.classList.toggle('normal-zone', pct <= 50 && pct > 22);
      fill.classList.toggle('danger-zone', pct <= 22);
    }
    if (leftText) {
      leftText.textContent = `${remaining.toFixed(1)}s / ${prompt.timeLimitSec}s`;
    }

    const inLockWait =
      !this.onlineMathLocked && prompt.lockDelaySec > 0 && prompt.elapsedSec < prompt.lockDelaySec;
    if (antiBar) {
      antiBar.classList.toggle('visible', prompt.critDisabled);
      if (inLockWait) {
        const waitLeft = (prompt.lockDelaySec - prompt.elapsedSec).toFixed(1);
        antiBar.textContent = `🔒 KHÓA CHỐNG BẤM BỪA: Chờ ${waitLeft}s để chọn • Tắt Chí Mạng!`;
      } else if (prompt.critDisabled) {
        antiBar.textContent = '⚠ PHẠT CHỐNG BẤM BỪA: Tắt thưởng Chí Mạng 1.25× cho đến khi trả lời đúng!';
      }
    }

    if (choicesBox && !this.onlineMathLocked) {
      choicesBox.querySelectorAll<HTMLButtonElement>('[data-choice-key]').forEach((btn) => {
        btn.disabled = inLockWait;
        btn.classList.toggle('lock-wait', inLockWait);
      });
    }
  }

  private onlineLoop(now: number): void {
    if (this.currentScreen !== 'ONLINE_BATTLE' || !this.onlineMirror || !this.ctx) return;

    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTs) / 1000));
    this.lastFrameTs = now;

    this.onlineMirror.stepVisuals(dt);
    const vfxDt = this.onlineMirror.combatState === 'MATH_BREAK' ? dt * 0.2 : dt;
    this.arenaRenderer.update(vfxDt, this.onlineMirror.arena, CANVAS_W, CANVAS_H);
    this.skeletalRenderer.updateTrails(vfxDt);

    if (this.onlineMathPrompt && !this.onlineMathLocked) {
      this.onlineMathPrompt.elapsedSec = Math.min(
        this.onlineMathPrompt.timeLimitSec,
        this.onlineMathPrompt.elapsedSec + dt
      );
      this.updateOnlineMathTimerUI(this.onlineMathPrompt);
    }

    this.renderOnlineCanvas();
    this.syncOnlineBattleHud();

    this.rafId = requestAnimationFrame((ts) => this.onlineLoop(ts));
  }

  private renderOnlineCanvas(): void {
    const mirror = this.onlineMirror!;
    const ctx = this.ctx!;
    const groundY = CANVAS_H * mirror.arena.floorYRatio;

    ctx.save();
    if (mirror.cameraShake > 0.2) {
      const sx = (Math.random() - 0.5) * mirror.cameraShake * 1.4;
      const sy = (Math.random() - 0.5) * mirror.cameraShake;
      ctx.translate(sx, sy);
    }

    this.arenaRenderer.renderBackground(
      ctx,
      mirror.arena,
      CANVAS_W,
      CANVAS_H,
      mirror.cameraX,
      mirror.cameraZoom,
      mirror.globalTime,
      mirror.combatState
    );

    const order: [0 | 1, 0 | 1] =
      mirror.fighters[0].animState === 'SKILL_T1' ||
      mirror.fighters[0].animState === 'ULTI_T2' ||
      mirror.fighters[0].animState === 'LIGHT_COMBO'
        ? [1, 0]
        : [0, 1];

    for (const idx of order) {
      const f = mirror.fighters[idx];
      const screenX = this.worldToScreenX(f.x);
      this.skeletalRenderer.renderFighter(ctx, f, screenX, groundY, mirror.globalTime);
    }

    const screenFloating = mirror.floatingTexts.map((ft) => ({
      ...ft,
      x: this.worldToScreenX(ft.x),
      y: groundY - ft.y,
    }));

    this.arenaRenderer.renderForegroundVFX(
      ctx,
      mirror.arena,
      mirror.projectiles,
      screenFloating,
      mirror.cutIn,
      (cid) => this.skeletalRenderer.getPortrait(cid),
      CANVAS_W,
      CANVAS_H,
      (wx) => this.worldToScreenX(wx),
      groundY,
      mirror.globalTime
    );

    ctx.restore();
  }

  private syncOnlineBattleHud(): void {
    const mirror = this.onlineMirror!;

    for (let i = 0; i < 2; i++) {
      const f = mirror.fighters[i];
      const prefix = i === 0 ? 'p1' : 'p2';
      const hpPct = (f.hp / f.maxHp) * 100;
      if (this.ghostHp[i] > f.hp) {
        this.ghostHp[i] = Math.max(f.hp, this.ghostHp[i] - 4.5);
      } else {
        this.ghostHp[i] = f.hp;
      }

      this.updateHpBarDeltaVfx(i as 0 | 1, f.hp, f.maxHp, mirror.roundNumber);

      const hpFill = this.stageFrame.querySelector(`#${prefix}-hp-fill`) as HTMLElement | null;
      const hpGhost = this.stageFrame.querySelector(`#${prefix}-hp-ghost`) as HTMLElement | null;
      const hpNum = this.stageFrame.querySelector(`#${prefix}-hp-num`) as HTMLElement | null;
      if (hpFill) {
        hpFill.style.width = `${hpPct.toFixed(1)}%`;
        hpFill.classList.toggle('low', hpPct < 25);
      }
      if (hpGhost) hpGhost.style.width = `${((this.ghostHp[i] / f.maxHp) * 100).toFixed(1)}%`;
      if (hpNum) hpNum.textContent = `${Math.ceil(f.hp)} / ${f.maxHp}`;

      const spFill = this.stageFrame.querySelector(`#${prefix}-sp-fill`) as HTMLElement | null;
      const spNum = this.stageFrame.querySelector(`#${prefix}-sp-num`) as HTMLElement | null;
      if (spFill) {
        spFill.style.width = `${f.sp.toFixed(1)}%`;
        spFill.classList.toggle('tier2-ready', f.sp >= TIER2_SP_COST);
        spFill.classList.toggle('tier1-ready', f.sp >= TIER1_SP_COST && f.sp < TIER2_SP_COST);
      }
      if (spNum) spNum.textContent = `SP ${Math.floor(f.sp)} / 100`;

      const cdPill = this.stageFrame.querySelector(`#${prefix}-cd-pill`) as HTMLElement | null;
      if (cdPill) {
        if (f.mathBreakCooldown > 0.05) {
          cdPill.textContent = `CD CHIÊU ${f.mathBreakCooldown.toFixed(1)}s`;
          cdPill.className = 'cd-pill cooling';
        } else if (f.sp >= TIER2_SP_COST) {
          cdPill.textContent = 'ULTI SẴN SÀNG';
          cdPill.className = 'cd-pill ready';
        } else if (f.sp >= TIER1_SP_COST) {
          cdPill.textContent = 'CHIÊU 1 SẴN SÀNG';
          cdPill.className = 'cd-pill ready';
        } else {
          cdPill.textContent = 'TÍCH SP...';
          cdPill.className = 'cd-pill';
        }
      }

      const orbs = this.stageFrame.querySelectorAll(`#${prefix}-orbs .round-orb`);
      orbs.forEach((orb, idx) => orb.classList.toggle('won', idx < f.roundsWon));

      const intentEl = this.stageFrame.querySelector(`#${prefix}-ai-intent`);
      const planEl = this.stageFrame.querySelector(`#${prefix}-ai-plan`);
      if (intentEl) intentEl.textContent = f.aiIntentLabel;
      if (planEl) planEl.textContent = `Dự kiến: ${f.aiNextPlanLabel}`;
    }

    const yourSlot = this.onlineRoom?.yourSlot ?? 0;
    const oppPlayer = this.onlineRoom?.players[1 - yourSlot];
    const oppReconnecting = Boolean(oppPlayer && !oppPlayer.connected);
    const isOppMath =
      mirror.combatState === 'MATH_BREAK' &&
      this.onlineMathPrompt !== null &&
      this.onlineMathPrompt.responderIndex !== yourSlot;

    const rLabel = this.stageFrame.querySelector('#hud-round-label');
    const tDigits = this.stageFrame.querySelector('#hud-timer-digits');
    const tStatus = this.stageFrame.querySelector('#hud-timer-status');
    const isPausedClock = mirror.combatState === 'MATH_BREAK' || mirror.combatState === 'RESOLVE';
    if (rLabel) rLabel.textContent = `HIỆP ${mirror.roundNumber}`;
    if (tDigits) {
      tDigits.textContent = String(Math.ceil(mirror.roundTimerSec));
      tDigits.classList.toggle('paused', isPausedClock);
    }
    if (tStatus) {
      tStatus.textContent = oppReconnecting
        ? 'ĐỐI THỦ ĐANG NỐI LẠI...'
        : isOppMath
        ? 'ĐỐI THỦ GIẢI TOÁN'
        : mirror.combatState === 'MATH_BREAK'
        ? 'TẠM DỪNG • QUYẾT ĐÒN'
        : mirror.combatState === 'PUNISH_WINDOW'
        ? 'PHẢN CÔNG +20%'
        : mirror.combatState === 'RESOLVE'
        ? 'TRIỂN KHAI ĐÒN'
        : 'ONLINE PvP';
      tStatus.classList.toggle('paused', isPausedClock || oppReconnecting);
    }

    const punishEl = this.stageFrame.querySelector('#punish-banner');
    punishEl?.classList.toggle('visible', mirror.combatState === 'PUNISH_WINDOW');

    const rBanner = this.stageFrame.querySelector('#round-banner');
    if (rBanner) {
      rBanner.textContent = mirror.roundBannerText;
      rBanner.classList.toggle('visible', Boolean(mirror.roundBannerText));
    }
  }

  private showOnlineMatchSummaryModal(
    winnerIdx: 0 | 1,
    fighters: [NetFighterState, NetFighterState]
  ): void {
    const modal = this.stageFrame.querySelector('#summary-modal') as HTMLElement | null;
    const body = this.stageFrame.querySelector('#summary-card-body') as HTMLElement | null;
    if (!modal || !body || !this.onlineMatchInfo) return;

    const info = this.onlineMatchInfo;
    const yourSlot = this.onlineRoom?.yourSlot ?? 0;
    const [p1, p2] = fighters;
    const p1Cfg = ROSTER_MAP[p1.charId];
    const p2Cfg = ROSTER_MAP[p2.charId];
    const winnerCfg = winnerIdx === 0 ? p1Cfg : p2Cfg;
    const winnerPlayerName = winnerIdx === 0 ? info.p1Name : info.p2Name;
    const youWon = winnerIdx === yourSlot;

    const acc = (f: NetFighterState) => {
      const total = f.correctMathCount + f.wrongMathCount;
      return total === 0 ? '—' : `${Math.round((f.correctMathCount / total) * 100)}%`;
    };

    body.innerHTML = `
      <div class="summary-header">
        <img class="summary-winner-portrait" src="${getCharacterPortraitUrl(winnerCfg)}" alt="${winnerCfg.name}" />
        <div class="summary-title-col">
          <div class="summary-kicker">${youWon ? '🏆 BẠN ĐÃ CHIẾN THẮNG ONLINE!' : '⚔ KẾT THÚC TRẬN ĐẤU ONLINE'}</div>
          <h2 class="summary-title">${this.escapeHtml(winnerPlayerName)} • ${winnerCfg.name}</h2>
          <div class="summary-score">TỈ SỐ HIỆP: ${p1.roundsWon} — ${p2.roundsWon} • Sân: ${ARENA_MAP[info.arenaId].name}</div>
        </div>
      </div>

      <div class="summary-stats-grid">
        <div class="summary-player-box">
          <h3>P1 • ${this.escapeHtml(info.p1Name)} (${p1Cfg.name})</h3>
          <div class="summary-stat-line"><span>Tổng sát thương:</span><strong>${p1.totalDamageDealt}</strong></div>
          <div class="summary-stat-line"><span>Giải toán đúng:</span><strong>${p1.correctMathCount} câu (${acc(p1)})</strong></div>
          <div class="summary-stat-line"><span>Chí Mạng Nhanh (1.25×):</span><strong>${p1.fastCritCount} lần</strong></div>
          <div class="summary-stat-line"><span>Trả lời sai / Hết giờ:</span><strong>${p1.wrongMathCount} lần</strong></div>
        </div>

        <div class="summary-player-box">
          <h3>P2 • ${this.escapeHtml(info.p2Name)} (${p2Cfg.name})</h3>
          <div class="summary-stat-line"><span>Tổng sát thương:</span><strong>${p2.totalDamageDealt}</strong></div>
          <div class="summary-stat-line"><span>Giải toán đúng:</span><strong>${p2.correctMathCount} câu (${acc(p2)})</strong></div>
          <div class="summary-stat-line"><span>Chí Mạng Nhanh (1.25×):</span><strong>${p2.fastCritCount} lần</strong></div>
          <div class="summary-stat-line"><span>Trả lời sai / Hết giờ:</span><strong>${p2.wrongMathCount} lần</strong></div>
        </div>
      </div>

      <div class="summary-actions">
        <button id="btn-online-rematch" class="btn-gold">⚔ TÁI ĐẤU ONLINE (0/2)</button>
        <button id="btn-online-back-room" class="btn-bronze">◀ VỀ PHÒNG CHỜ</button>
        <button id="btn-online-leave" class="btn-bronze">🏠 RỜI PHÒNG</button>
      </div>
    `;

    modal.classList.add('visible');
    this.refreshOnlineRematchButton();

    body.querySelector('#btn-online-rematch')?.addEventListener('click', () => {
      this.audio.playSfx('gong');
      this.onlineClient.requestRematch();
    });
    body.querySelector('#btn-online-back-room')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.showOnlineRoom();
    });
    body.querySelector('#btn-online-leave')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.onlineClient.leaveRoom();
      this.onlineRoom = null;
      this.showOnlineHub();
    });
  }

  private refreshOnlineRematchButton(): void {
    const btn = this.stageFrame.querySelector('#btn-online-rematch') as HTMLButtonElement | null;
    if (!btn || !this.onlineRoom) return;
    const votes = this.onlineRoom.rematchVotes;
    const count = (votes[0] ? 1 : 0) + (votes[1] ? 1 : 0);
    const myVote = votes[this.onlineRoom.yourSlot];
    btn.textContent = myVote
      ? `⏳ CHỜ ĐỐI THỦ TÁI ĐẤU (${count}/2)`
      : `⚔ TÁI ĐẤU ONLINE (${count}/2)`;
    btn.disabled = myVote;
  }

  private showOnlineDisconnectModal(message: string): void {
    const modal = this.stageFrame.querySelector('#disconnect-modal') as HTMLElement | null;
    const body = this.stageFrame.querySelector('#disconnect-card-body') as HTMLElement | null;
    if (!modal || !body) return;

    body.innerHTML = `
      <div class="summary-kicker" style="margin-bottom:6px">MẤT KẾT NỐI ĐỐI THỦ</div>
      <h2 class="summary-title" style="font-size:28px;margin-bottom:10px">ĐỐI THỦ ĐÃ RỜI TRẬN</h2>
      <p style="color:var(--ivory-muted);font-size:14px;margin:0 0 22px">${this.escapeHtml(message)}</p>
      <div class="summary-actions">
        <button id="btn-dc-room" class="btn-gold">◀ VỀ PHÒNG CHỜ</button>
        <button id="btn-dc-hub" class="btn-bronze">🏠 VỀ SẢNH ONLINE</button>
      </div>
    `;

    modal.classList.add('visible');

    body.querySelector('#btn-dc-room')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.showOnlineRoom();
    });
    body.querySelector('#btn-dc-hub')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.onlineClient.leaveRoom();
      this.onlineRoom = null;
      this.showOnlineHub();
    });
  }
}
