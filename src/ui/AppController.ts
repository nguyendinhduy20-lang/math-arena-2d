import { ARENAS, ARENA_MAP } from '../data/arenas';
import { UI_ASSETS } from '../data/bundledAssets';
import {
  getCharacterPortraitUrl,
  ROSTER,
  ROSTER_MAP,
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
  MathBreakSession,
} from '../engine/types';
import {
  getArenaName,
  getCharName,
  getCharSkillName,
  getLang,
  localizeRuntimeText,
  onLangChange,
  syncDocumentLocale,
  t,
  toggleLang,
} from '../i18n/i18n';
import { isNativeOfflineApp, OnlineBattleMirror, OnlineClient } from '../net/OnlineClient';
import type {
  NetFighterState,
  NetMathPromptPayload,
  NetMathResolvedPayload,
  RoomStatePayload,
  StateSnapshotPayload,
} from '../net/protocol';
import { CharacterSelectScreen } from './CharacterSelectScreen';
import { TouchControls } from './TouchControls';

type ScreenName =
  | 'TITLE'
  | 'SELECT'
  | 'BATTLE'
  | 'ONLINE_HUB'
  | 'ONLINE_ROOM'
  | 'ONLINE_BATTLE';

interface MenuSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alpha: number;
  isBlue: boolean;
  phase: number;
}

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
  private selectScreen: CharacterSelectScreen | null = null;
  private unsubLang: (() => void) | null = null;

  // Title Screen ambient GPU particles + subtle parallax cleanup
  private titleFxRafId: number | null = null;
  private titleParallaxCleanup: (() => void) | null = null;

  // Selections
  private currentScreen: ScreenName = 'TITLE';
  private selectedDifficulty: Difficulty = 'NORMAL';
  private roundsToWin = 2; // Best of 3 default
  private p1CharId = 'OP_ZORO';
  private p2CharId = 'TQ_LUBO';
  private selectedArenaId: ArenaId = 'three_kingdoms_courtyard';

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
  private offlineMatchWinner: 0 | 1 | null = null;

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
  private onlineMatchWinner: 0 | 1 | null = null;
  private onlineMatchEndFighters: [NetFighterState, NetFighterState] | null = null;
  private fillScreenMode = false;

  constructor(root: HTMLElement) {
    this.root = root;
    this.stageFrame = document.createElement('div');
    this.stageFrame.className = 'stage-frame';
    this.root.innerHTML = '';
    this.root.appendChild(this.stageFrame);

    syncDocumentLocale();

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
    this.onlinePlayerName =
      savedName || t('online.defaultPlayerName', { num: Math.floor(10 + Math.random() * 89) });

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
        this.onlineMatchEndFighters = fighters;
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
          this.renderOnlineErrorBanner();
        }
      },
      onError: (message) => {
        this.onlineError = message;
        this.renderOnlineErrorBanner();
      },
    });

    this.controls = new TouchControls({
      onMathKey: (key) => this.handleMathKeyShortcut(key),
      onMathCancel: () => this.handleMathCancelClick(),
      onPause: () => this.togglePause(),
    });

    this.unsubLang = onLangChange(() => this.handleLanguageChanged());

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

  private handleLanguageChanged(): void {
    switch (this.currentScreen) {
      case 'TITLE':
        this.showTitleScreen();
        break;
      case 'SELECT':
        this.selectScreen?.refreshLocale();
        break;
      case 'ONLINE_ROOM':
        this.selectScreen?.refreshLocale(this.formatPingBadgeText());
        break;
      case 'ONLINE_HUB': {
        const nameInput = this.stageFrame.querySelector('#online-name-input') as HTMLInputElement | null;
        const codeInput = this.stageFrame.querySelector('#online-room-code') as HTMLInputElement | null;
        const prevCode = codeInput?.value ?? '';
        if (nameInput) this.saveOnlinePlayerName(nameInput.value);
        this.showOnlineHub();
        const restoredCode = this.stageFrame.querySelector('#online-room-code') as HTMLInputElement | null;
        if (restoredCode && prevCode) restoredCode.value = prevCode;
        break;
      }
      case 'BATTLE':
        this.refreshOfflineBattleLocale();
        break;
      case 'ONLINE_BATTLE':
        this.refreshOnlineBattleLocale();
        break;
    }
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

  private getFullscreenTooltip(): string {
    if (isNativeOfflineApp()) {
      return this.fillScreenMode ? t('menu.fullscreenFill') : t('menu.fullscreen16x9');
    }
    if (document.fullscreenElement) {
      return t('menu.fullscreenExit');
    }
    return this.fillScreenMode ? t('menu.fullscreenFill') : t('menu.fullscreenEnter');
  }

  private updateFullscreenButtonLabel(): void {
    const btn = this.stageFrame.querySelector('#btn-title-fs') as HTMLElement | null;
    if (!btn) return;
    const tip = this.getFullscreenTooltip();
    btn.title = tip;
    btn.setAttribute('aria-label', tip);
    btn.classList.toggle('is-active', Boolean(document.fullscreenElement) || this.fillScreenMode);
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

    if (nativeBridge?.enterFullscreen || isNativeOfflineApp()) {
      try {
        nativeBridge?.enterFullscreen?.();
      } catch {
        // ignore
      }
      this.toggleFillScreenMode();
      return;
    }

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

  private stopTitleEffects(): void {
    if (this.titleFxRafId !== null) {
      cancelAnimationFrame(this.titleFxRafId);
      this.titleFxRafId = null;
    }
    if (this.titleParallaxCleanup) {
      this.titleParallaxCleanup();
      this.titleParallaxCleanup = null;
    }
  }

  private destroySelectScreen(): void {
    if (this.selectScreen) {
      this.selectScreen.destroy();
      this.selectScreen = null;
    }
  }

  public destroy(): void {
    this.stopBattleLoop();
    this.stopTitleEffects();
    this.destroySelectScreen();
    this.unsubLang?.();
    this.onlineClient.disconnect(false);
    this.controls.destroy();
  }

  // ===========================================================================
  // SCREEN 1: TEKKEN 8 MAIN MENU (2 MODES ONLY: VS AI & ONLINE PvP + VI/EN)
  // ===========================================================================
  public showTitleScreen(): void {
    this.stopBattleLoop();
    this.stopTitleEffects();
    this.destroySelectScreen();
    if (this.onlineRoom) {
      this.onlineClient.leaveRoom();
      this.onlineRoom = null;
    }
    this.currentScreen = 'TITLE';
    this.battle = null;
    this.onlineMirror = null;
    this.onlineMathPrompt = null;
    this.offlineMatchWinner = null;
    this.audio.setBgmDucked(false);
    this.audio.playBgm('menu');

    const lang = getLang();
    const bgUrl = UI_ASSETS['bg_clash_16x9'] || '/assets/ui/main_menu/bg_clash_16x9.png';
    const logoViUrl =
      UI_ASSETS['logo_dau_truong_toan_chien_2d'] ||
      '/assets/ui/main_menu/logo_dau_truong_toan_chien_2d.png';
    const btnRedUrl = UI_ASSETS['btn_mode_red'] || '/assets/ui/main_menu/btn_mode_red.png';
    const btnBlueUrl = UI_ASSETS['btn_mode_blue'] || '/assets/ui/main_menu/btn_mode_blue.png';
    const utilAudioUrl = UI_ASSETS['btn_util_audio'] || '/assets/ui/main_menu/btn_util_audio.png';
    const utilFsUrl =
      UI_ASSETS['btn_util_fullscreen'] || '/assets/ui/main_menu/btn_util_fullscreen.png';

    const statusBadgeText = t('menu.statusBadge', {
      characterCount: ROSTER.length,
      stageCount: ARENAS.length,
    });

    const titleHeroBrandHtml =
      lang === 'vi'
        ? `
          <div class="t8m-logo-wrap">
            <img
              class="t8m-logo-img"
              src="${logoViUrl}"
              alt="${this.escapeHtml(t('app.ariaLabel'))}"
              draggable="false"
            />
            <div class="t8m-logo-shimmer" aria-hidden="true"></div>
          </div>
        `
        : `
          <div class="t8m-logo-wrap t8m-logo-en-wrap" aria-label="Math Combat Arena 2D">
            <h1 class="t8m-logo-en">
              <span class="t8m-logo-en-stack">
                <span class="t8m-logo-en-line">MATH COMBAT</span>
                <span class="t8m-logo-en-line">ARENA</span>
              </span>
              <span class="t8m-logo-en-2d">2D</span>
            </h1>
            <div class="t8m-logo-shimmer" aria-hidden="true"></div>
          </div>
        `;

    this.stageFrame.innerHTML = `
      <div class="t8m-screen" id="t8m-screen">
        <!-- LAYER 0: Key Art 16:9 Clash Backdrop + Breathing Zoom + Mouse Parallax + Sparks -->
        <div class="t8m-bg-layer" id="t8m-bg-layer">
          <img class="t8m-bg-img" src="${bgUrl}" alt="" draggable="false" />
        </div>
        <canvas id="t8m-fx-canvas" class="t8m-fx-canvas" width="1280" height="720"></canvas>
        <div class="t8m-edge-vignette" aria-hidden="true"></div>

        <!-- LAYER 1: Top HUD Bar (Dynamic Registry Pill + VI/EN, Audio, Fullscreen) -->
        <header class="t8m-topbar">
          <div class="t8m-status-badge">
            <span class="t8m-status-dot" aria-hidden="true"></span>
            <span class="t8m-status-text">${this.escapeHtml(statusBadgeText)}</span>
          </div>

          <div class="t8m-util-cluster">
            <button
              id="btn-title-lang"
              class="t8m-lang-btn"
              title="${this.escapeHtml(t('menu.langSwitchTitle'))}"
              aria-label="${this.escapeHtml(t('menu.langSwitchTitle'))}"
            >
              <span class="t8m-unskew">
                <span class="t8m-globe" aria-hidden="true">🌐</span>
                <span class="t8m-lang-opt ${lang === 'vi' ? 'active' : ''}">VI</span>
                <span class="t8m-lang-sep">/</span>
                <span class="t8m-lang-opt ${lang === 'en' ? 'active' : ''}">EN</span>
              </span>
            </button>

            <button
              id="btn-title-mute"
              class="t8m-util-icon-btn ${this.audio.muted ? 'is-muted' : ''}"
              title="${this.escapeHtml(this.audio.muted ? t('menu.soundOff') : t('menu.soundOn'))}"
              aria-label="${this.escapeHtml(this.audio.muted ? t('menu.soundOff') : t('menu.soundOn'))}"
              style="background-image:url('${utilAudioUrl}')"
            >
              <span class="t8m-mute-slash" aria-hidden="true"></span>
            </button>

            <button
              id="btn-title-fs"
              class="t8m-util-icon-btn ${Boolean(document.fullscreenElement) || this.fillScreenMode ? 'is-active' : ''}"
              title="${this.escapeHtml(this.getFullscreenTooltip())}"
              aria-label="${this.escapeHtml(this.getFullscreenTooltip())}"
              style="background-image:url('${utilFsUrl}')"
            ></button>
          </div>
        </header>

        <!-- LAYER 2: Upper-Center Crest & Metallic Logo (Strictly in upper 28%, zero clash overlap) -->
        <section class="t8m-hero-brand">
          <div class="t8m-crest">${this.escapeHtml(t('menu.crest'))}</div>
          ${titleHeroBrandHtml}
        </section>

        <!-- LAYER 3: Bottom Dock (2 Symmetrical Skewed Cards + Ultra-Slim Control Strip) -->
        <section class="t8m-bottom-dock">
          <div class="t8m-mode-row">
            <button
              id="btn-mode-ai"
              class="t8m-mode-card t8m-mode-red"
              style="--btn-art:url('${btnRedUrl}')"
            >
              <span class="t8m-mode-art" aria-hidden="true"></span>
              <span class="t8m-mode-shimmer" aria-hidden="true"></span>
              <span class="t8m-mode-content">
                <span class="t8m-mode-title">${this.escapeHtml(t('menu.modeAiTitle'))}</span>
                <span class="t8m-mode-sub">${this.escapeHtml(t('menu.modeAiSub'))}</span>
              </span>
            </button>

            <button
              id="btn-mode-online"
              class="t8m-mode-card t8m-mode-blue"
              style="--btn-art:url('${btnBlueUrl}')"
            >
              <span class="t8m-mode-art" aria-hidden="true"></span>
              <span class="t8m-mode-shimmer" aria-hidden="true"></span>
              <span class="t8m-mode-content">
                <span class="t8m-mode-title">${this.escapeHtml(t('menu.modeOnlineTitle'))}</span>
                <span class="t8m-mode-sub">${this.escapeHtml(t('menu.modeOnlineSub'))}</span>
              </span>
            </button>
          </div>

          <footer class="t8m-footer-strip">
            <span><strong>${this.escapeHtml(t('menu.footerAiLabel'))}</strong> ${this.escapeHtml(t('menu.footerAiDesc'))}</span>
            <span class="t8m-footer-div">|</span>
            <span><strong>${this.escapeHtml(t('menu.footerControlLabel'))}</strong> ${this.escapeHtml(t('menu.footerControlDesc'))}</span>
          </footer>
        </section>
      </div>
    `;

    // Mode Card Events (with subtle hover SFX + confirm SFX)
    const aiBtn = this.stageFrame.querySelector('#btn-mode-ai');
    const onlineBtn = this.stageFrame.querySelector('#btn-mode-online');

    aiBtn?.addEventListener('pointerenter', () => this.audio.playSfx('ui_hover'));
    onlineBtn?.addEventListener('pointerenter', () => this.audio.playSfx('ui_hover'));

    aiBtn?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.showSelectScreen();
    });
    onlineBtn?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.showOnlineHub();
    });

    // Top-Right Utility Events
    this.stageFrame.querySelector('#btn-title-lang')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      toggleLang();
    });

    this.stageFrame.querySelector('#btn-title-mute')?.addEventListener('click', (e) => {
      const m = this.audio.toggleMute();
      const btn = e.currentTarget as HTMLElement;
      btn.classList.toggle('is-muted', m);
      const tip = m ? t('menu.soundOff') : t('menu.soundOn');
      btn.title = tip;
      btn.setAttribute('aria-label', tip);
    });

    this.stageFrame.querySelector('#btn-title-fs')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.requestLandscapeFullscreen();
    });

    this.initTitleAmbientFx();
  }

  private initTitleAmbientFx(): void {
    const screen = this.stageFrame.querySelector('#t8m-screen') as HTMLElement | null;
    const bgLayer = this.stageFrame.querySelector('#t8m-bg-layer') as HTMLElement | null;
    const canvas = this.stageFrame.querySelector('#t8m-fx-canvas') as HTMLCanvasElement | null;

    if (screen && bgLayer) {
      const onMove = (e: PointerEvent) => {
        const rect = screen.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const nx = (e.clientX - rect.left) / rect.width - 0.5;
        const ny = (e.clientY - rect.top) / rect.height - 0.5;
        bgLayer.style.setProperty('--px', `${(-nx * 14).toFixed(1)}px`);
        bgLayer.style.setProperty('--py', `${(-ny * 8).toFixed(1)}px`);
      };
      const onLeave = () => {
        bgLayer.style.setProperty('--px', '0px');
        bgLayer.style.setProperty('--py', '0px');
      };
      screen.addEventListener('pointermove', onMove, { passive: true });
      screen.addEventListener('pointerleave', onLeave);
      this.titleParallaxCleanup = () => {
        screen.removeEventListener('pointermove', onMove);
        screen.removeEventListener('pointerleave', onLeave);
      };
    }

    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const spawnSpark = (randomY: boolean): MenuSpark => {
      const x = Math.random() * CANVAS_W;
      const isBlue = x > CANVAS_W * 0.52 ? Math.random() < 0.85 : Math.random() < 0.15;
      return {
        x,
        y: randomY ? Math.random() * CANVAS_H : CANVAS_H + 10 + Math.random() * 40,
        vx: (isBlue ? -1 : 1) * (10 + Math.random() * 24) + (Math.random() - 0.5) * 14,
        vy: -(30 + Math.random() * 64),
        r: 1.1 + Math.random() * 2.2,
        alpha: 0.35 + Math.random() * 0.55,
        isBlue,
        phase: Math.random() * Math.PI * 2,
      };
    };

    const sparks: MenuSpark[] = Array.from({ length: 34 }, () => spawnSpark(true));
    const rainDrops = Array.from({ length: 24 }, () => ({
      x: Math.random() * CANVAS_W,
      y: Math.random() * CANVAS_H,
      len: 14 + Math.random() * 22,
      spd: 520 + Math.random() * 280,
      alpha: 0.08 + Math.random() * 0.12,
    }));

    let lastTs = performance.now();
    const tick = (now: number) => {
      if (this.currentScreen !== 'TITLE') return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const sec = now / 1000;

      ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

      // Subtle slanted neon rain streaks
      ctx.save();
      ctx.lineWidth = 1;
      for (const drop of rainDrops) {
        drop.x -= drop.spd * 0.18 * dt;
        drop.y += drop.spd * dt;
        if (drop.y > CANVAS_H + 20) {
          drop.y = -25;
          drop.x = Math.random() * (CANVAS_W + 180);
        }
        ctx.strokeStyle = `rgba(195, 224, 255, ${drop.alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(drop.x, drop.y);
        ctx.lineTo(drop.x - drop.len * 0.18, drop.y + drop.len);
        ctx.stroke();
      }
      ctx.restore();

      // Rising crimson (left) & electric-blue (right) clash embers
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < sparks.length; i++) {
        const p = sparks[i];
        p.x += (p.vx + Math.sin(sec * 2.1 + p.phase) * 14) * dt;
        p.y += p.vy * dt;
        if (p.y < -12 || p.x < -20 || p.x > CANVAS_W + 20) {
          sparks[i] = spawnSpark(false);
          continue;
        }
        const fade = Math.min(1, p.y / 140) * (0.65 + 0.35 * Math.sin(sec * 6 + p.phase));
        const a = p.alpha * fade;
        ctx.fillStyle = p.isBlue
          ? `rgba(45, 196, 255, ${a.toFixed(3)})`
          : `rgba(255, 72, 62, ${a.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      this.titleFxRafId = requestAnimationFrame(tick);
    };
    this.titleFxRafId = requestAnimationFrame(tick);
  }

  // ===========================================================================
  // SCREEN 2: TEKKEN 8 AAA CHARACTER & STAGE SELECT (OFFLINE VS AI)
  // ===========================================================================
  public showSelectScreen(): void {
    this.stopBattleLoop();
    this.stopTitleEffects();
    this.destroySelectScreen();
    this.currentScreen = 'SELECT';
    this.audio.setBgmDucked(false);
    this.audio.playBgm('menu');

    this.selectScreen = new CharacterSelectScreen(this.stageFrame, {
      variant: 'OFFLINE',
      p1CharId: this.p1CharId,
      p2CharId: this.p2CharId,
      arenaId: this.selectedArenaId,
      roundsToWin: this.roundsToWin,
      difficulty: this.selectedDifficulty,
      onCharsChange: (p1Id, p2Id) => {
        this.p1CharId = p1Id;
        this.p2CharId = p2Id;
      },
      onArenaChange: (arenaId) => {
        this.selectedArenaId = arenaId;
      },
      onRoundsChange: (rounds) => {
        this.roundsToWin = rounds;
      },
      onDifficultyChange: (diff) => {
        this.selectedDifficulty = diff;
      },
      onLaunchBattle: () => {
        this.audio.playSfx('gong');
        void this.startBattle();
      },
      onBack: () => {
        this.audio.playSfx('ui_click');
        this.showTitleScreen();
      },
      onPlaySfx: (sfx) => this.audio.playSfx(sfx),
    });
  }

  // ===========================================================================
  // SCREEN 3: LIVE 60 FPS OFFLINE VS AI BATTLE ARENA
  // ===========================================================================
  public async startBattle(): Promise<void> {
    this.stopBattleLoop();
    this.stopTitleEffects();
    this.destroySelectScreen();
    this.currentScreen = 'BATTLE';
    this.paused = false;
    this.offlineMatchWinner = null;
    this.renderedMathQuestionId = '';
    this.ghostHp = [1000, 1000];
    this.resetHpDeltaTrackers();
    this.skeletalRenderer.clearTrails();

    const p1Cfg = ROSTER_MAP[this.p1CharId];
    const p2Cfg = ROSTER_MAP[this.p2CharId];
    const arenaCfg = ARENA_MAP[this.selectedArenaId];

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
        mode: 'VS_AI',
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
          this.offlineMatchWinner = winnerIdx;
          this.audio.playBgm('victory');
          setTimeout(() => {
            if (this.currentScreen === 'BATTLE') {
              this.showMatchSummaryModal(winnerIdx);
            }
          }, 1150);
        },
      }
    );

    this.audio.setBgmDucked(false);
    this.audio.playBgm(arenaCfg.bgmTrack);

    const p1Name = getCharName(p1Cfg);
    const p2Name = getCharName(p2Cfg);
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
              <img src="${getCharacterPortraitUrl(p1Cfg)}" alt="${this.escapeHtml(p1Name)}" />
            </div>
            <div class="hud-bars-col">
              <div class="hud-name-row">
                <span class="hud-name-label" id="p1-hud-name">${this.escapeHtml(p1Name)}</span>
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
                <div class="cd-pill ready" id="p1-cd-pill">${this.escapeHtml(t('battle.chargeSp'))}</div>
              </div>
            </div>
          </div>

          <!-- Center Round Timer -->
          <div class="hud-timer-box">
            <div class="timer-round-label" id="hud-round-label">${this.escapeHtml(t('battle.round', { n: 1 }))}</div>
            <div class="timer-digits" id="hud-timer-digits">75</div>
            <div class="timer-status-tag" id="hud-timer-status">${this.escapeHtml(t('battle.statusFighting'))}</div>
          </div>

          <!-- P2 HUD -->
          <div class="hud-fighter p2">
            <div class="hud-avatar-frame">
              <img src="${getCharacterPortraitUrl(p2Cfg)}" alt="${this.escapeHtml(p2Name)}" />
            </div>
            <div class="hud-bars-col">
              <div class="hud-name-row">
                <span class="hud-name-label" id="p2-hud-name">${this.escapeHtml(p2Name)}</span>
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
                <div class="cd-pill ready" id="p2-cd-pill">${this.escapeHtml(t('battle.chargeSp'))}</div>
              </div>
            </div>
          </div>
        </div>

        <!-- Quick Utility Buttons -->
        <div class="hud-utils">
          <button id="btn-hud-mute" class="btn-bronze hud-util-btn" title="${this.escapeHtml(t('battle.muteTitle'))}">${this.audio.muted ? '🔇' : '🔊'}</button>
          <button id="btn-hud-pause" class="btn-bronze hud-util-btn" title="${this.escapeHtml(t('battle.pauseTitle'))}">⏸</button>
        </div>

        <!-- Punish Window & Round Center Callout -->
        <div id="punish-banner" class="punish-banner">${this.escapeHtml(t('battle.punishBanner'))}</div>
        <div id="round-banner" class="round-center-banner">${this.escapeHtml(t('battle.round', { n: 1 }))}</div>

        <!-- MATH EXECUTION DECISION OVERLAY -->
        <div id="math-overlay" class="math-overlay" role="dialog" aria-label="${this.escapeHtml(t('math.dialogAria'))}">
          <div class="math-header">
            <div id="math-tier-badge" class="math-tier-badge"></div>
            <button id="btn-math-cancel" class="btn-math-cancel">${this.escapeHtml(t('math.cancelBtn'))}</button>
          </div>

          <div id="math-action-sub" class="math-action-sub"></div>

          <div class="math-timer-track">
            <div id="math-timer-fill" class="math-timer-fill"></div>
            <div class="math-crit-marker" title="${this.escapeHtml(t('math.critMarkerTitle'))}"></div>
          </div>
          <div class="math-timer-labels">
            <span id="math-time-left">6.0s</span>
            <span id="math-crit-hint"></span>
          </div>

          <div id="math-anti-guess" class="math-anti-guess-bar"></div>

          <div id="math-equation" class="math-equation-box">...</div>

          <div id="math-choices" class="math-choices-grid"></div>
          <div id="math-ai-notice" class="math-ai-notice" style="display:none"></div>
        </div>

        <!-- Non-Intrusive Bottom Tactical Telemetry Bar -->
        <div class="ai-telemetry-bar" id="ai-telemetry-bar">
          <div class="ai-telemetry-side p1">
            <div class="ai-tag" id="p1-ai-tag">⚔ ${this.escapeHtml(p1Name.toUpperCase())} (P1)</div>
            <div class="ai-intent-text" id="p1-ai-intent">${this.escapeHtml(localizeRuntimeText('Đang áp sát mục tiêu'))}</div>
            <div class="ai-plan-pill" id="p1-ai-plan"></div>
          </div>

          <div class="ai-telemetry-center">
            <div class="ai-mode-badge" id="ai-mode-badge">${this.escapeHtml(t('battle.telemetryModeOffline'))}</div>
            <div class="ai-mode-hint" id="ai-mode-hint">${this.escapeHtml(t('battle.telemetryHintOffline', { name: p1Name }))}</div>
          </div>

          <div class="ai-telemetry-side p2">
            <div class="ai-tag p2-tag" id="p2-ai-tag">⚔ ${this.escapeHtml(p2Name.toUpperCase())} (${this.escapeHtml(t('battle.opponentTag'))})</div>
            <div class="ai-intent-text" id="p2-ai-intent">${this.escapeHtml(localizeRuntimeText('Đang quan sát'))}</div>
            <div class="ai-plan-pill" id="p2-ai-plan"></div>
          </div>
        </div>

        <!-- Pause Modal (Includes Live Language Toggle!) -->
        <div id="pause-modal" class="modal-backdrop">
          <div class="bronze-panel summary-card" style="width:450px">
            <h2 id="pause-modal-title" class="summary-title" style="font-size:30px;margin-bottom:16px">${this.escapeHtml(t('pause.title'))}</h2>
            <div class="summary-actions" style="flex-direction:column">
              <button id="btn-resume" class="btn-gold">${this.escapeHtml(t('pause.resume'))}</button>
              <button id="btn-pause-lang" class="btn-bronze">${this.escapeHtml(t('pause.langBtn'))}</button>
              <button id="btn-restart-match" class="btn-bronze">${this.escapeHtml(t('pause.restart'))}</button>
              <button id="btn-quit-select" class="btn-bronze">${this.escapeHtml(t('pause.reselect'))}</button>
              <button id="btn-quit-title" class="btn-bronze">${this.escapeHtml(t('pause.mainMenu'))}</button>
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
    this.stageFrame.querySelector('#btn-pause-lang')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      toggleLang();
    });
    this.stageFrame.querySelector('#btn-restart-match')?.addEventListener('click', () => this.startBattle());
    this.stageFrame.querySelector('#btn-quit-select')?.addEventListener('click', () => this.showSelectScreen());
    this.stageFrame.querySelector('#btn-quit-title')?.addEventListener('click', () => this.showTitleScreen());
    this.stageFrame.querySelector('#btn-math-cancel')?.addEventListener('click', () => this.handleMathCancelClick());

    this.lastFrameTs = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame((ts) => this.loop(ts));
  }

  private refreshOfflineBattleLocale(): void {
    if (!this.battle) return;
    const p1Name = getCharName(this.battle.fighters[0].config);
    const p2Name = getCharName(this.battle.fighters[1].config);

    const setText = (sel: string, text: string) => {
      const el = this.stageFrame.querySelector(sel);
      if (el) el.textContent = text;
    };

    setText('#p1-hud-name', p1Name);
    setText('#p2-hud-name', p2Name);
    setText('#punish-banner', t('battle.punishBanner'));
    setText('#btn-math-cancel', t('math.cancelBtn'));
    setText('#p1-ai-tag', `⚔ ${p1Name.toUpperCase()} (P1)`);
    setText('#p2-ai-tag', `⚔ ${p2Name.toUpperCase()} (${t('battle.opponentTag')})`);
    setText('#ai-mode-badge', t('battle.telemetryModeOffline'));
    setText('#ai-mode-hint', t('battle.telemetryHintOffline', { name: p1Name }));
    setText('#pause-modal-title', t('pause.title'));
    setText('#btn-resume', t('pause.resume'));
    setText('#btn-pause-lang', t('pause.langBtn'));
    setText('#btn-restart-match', t('pause.restart'));
    setText('#btn-quit-select', t('pause.reselect'));
    setText('#btn-quit-title', t('pause.mainMenu'));

    const muteBtn = this.stageFrame.querySelector('#btn-hud-mute');
    if (muteBtn) muteBtn.setAttribute('title', t('battle.muteTitle'));
    const pauseBtn = this.stageFrame.querySelector('#btn-hud-pause');
    if (pauseBtn) pauseBtn.setAttribute('title', t('battle.pauseTitle'));

    if (this.battle.mathSession) {
      this.syncMathOverlay(this.battle.mathSession);
    }
    if (this.offlineMatchWinner !== null) {
      this.showMatchSummaryModal(this.offlineMatchWinner);
    }
    this.syncBattleHud();
  }

  private togglePause(): void {
    if (this.currentScreen !== 'BATTLE' || !this.battle || this.battle.roundPhase === 'MATCH_OVER') return;
    this.paused = !this.paused;
    const modal = this.stageFrame.querySelector('#pause-modal');
    modal?.classList.toggle('visible', this.paused);
  }

  private handleMathKeyShortcut(key: ChoiceKey): void {
    if (this.currentScreen === 'ONLINE_BATTLE') {
      this.submitOnlineMathChoice(key);
      return;
    }
    if (!this.battle || this.battle.combatState !== 'MATH_BREAK' || !this.battle.mathSession) return;
    const s = this.battle.mathSession;
    if (s.responderIndex === 1) return;
    this.battle.submitMathChoice(key);
  }

  private handleMathChoiceClick(key: ChoiceKey): void {
    if (this.currentScreen === 'ONLINE_BATTLE') {
      this.submitOnlineMathChoice(key);
      return;
    }
    if (!this.battle || this.battle.combatState !== 'MATH_BREAK' || !this.battle.mathSession) return;
    const s = this.battle.mathSession;
    if (s.responderIndex === 1) return;
    this.battle.submitMathChoice(key);
  }

  private handleMathCancelClick(): void {
    if (this.currentScreen === 'ONLINE_BATTLE') {
      this.submitOnlineMathCancel();
      return;
    }
    if (!this.battle || this.battle.combatState !== 'MATH_BREAK' || !this.battle.mathSession) return;
    const s = this.battle.mathSession;
    if (s.responderIndex === 1) return;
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
      text: localizeRuntimeText(ft.text),
      subtext: ft.subtext ? localizeRuntimeText(ft.subtext) : undefined,
      x: this.worldToScreenX(ft.x),
      y: groundY - ft.y,
    }));

    const localizedCutIn = bm.cutIn
      ? {
          ...bm.cutIn,
          skillName: getCharSkillName(bm.cutIn.character, bm.cutIn.tier === 'tier2' ? 't2' : 't1'),
        }
      : null;

    this.arenaRenderer.renderForegroundVFX(
      ctx,
      bm.arena,
      bm.projectiles,
      screenFloating,
      localizedCutIn,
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

  private updateHpBarDeltaVfx(
    fighterIdx: 0 | 1,
    currentHp: number,
    maxHp: number,
    roundNumber: number
  ): void {
    const now = performance.now();
    const prefix = fighterIdx === 0 ? 'p1' : 'p2';

    if (roundNumber !== this.lastTrackedRound) {
      this.resetHpDeltaTrackers(roundNumber);
      this.lastTrackedHp[fighterIdx] = currentHp;
      return;
    }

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

      const track = this.stageFrame.querySelector(`#${prefix}-hp-track`) as HTMLElement | null;
      if (track) {
        track.classList.remove('hp-hit-shake', 'hp-crit-shake');
        void track.offsetWidth;
        track.classList.add(tier === 'normal' ? 'hp-hit-shake' : 'hp-crit-shake');
      }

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

      if (comboBadge) {
        const hits = this.hpBurstCount[fighterIdx];
        const total = this.hpBurstTotal[fighterIdx];
        comboBadge.textContent = hits >= 2 ? t('battle.hitsBurst', { total, hits }) : `-${total}`;
        comboBadge.classList.add('visible');
      }
    } else if (delta >= 15) {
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
          cdPill.textContent = t('battle.cdSkill', { sec: f.mathBreakCooldown.toFixed(1) });
          cdPill.className = 'cd-pill cooling';
        } else if (f.sp >= TIER2_SP_COST) {
          cdPill.textContent = t('battle.ultiReady');
          cdPill.className = 'cd-pill ready';
        } else if (f.sp >= TIER1_SP_COST) {
          cdPill.textContent = t('battle.skill1Ready');
          cdPill.className = 'cd-pill ready';
        } else {
          cdPill.textContent = t('battle.chargeSp');
          cdPill.className = 'cd-pill';
        }
      }

      const orbs = this.stageFrame.querySelectorAll(`#${prefix}-orbs .round-orb`);
      orbs.forEach((orb, idx) => orb.classList.toggle('won', idx < f.roundsWon));

      const intentEl = this.stageFrame.querySelector(`#${prefix}-ai-intent`);
      const planEl = this.stageFrame.querySelector(`#${prefix}-ai-plan`);
      if (intentEl) intentEl.textContent = localizeRuntimeText(f.aiIntentLabel);
      if (planEl) planEl.textContent = t('battle.planPrefix', { plan: localizeRuntimeText(f.aiNextPlanLabel) });
    }

    const rLabel = this.stageFrame.querySelector('#hud-round-label');
    const tDigits = this.stageFrame.querySelector('#hud-timer-digits');
    const tStatus = this.stageFrame.querySelector('#hud-timer-status');
    const isPausedClock = bm.combatState === 'MATH_BREAK' || bm.combatState === 'RESOLVE';
    if (rLabel) rLabel.textContent = t('battle.round', { n: bm.roundNumber });
    if (tDigits) {
      tDigits.textContent = String(Math.ceil(bm.roundTimerSec));
      tDigits.classList.toggle('paused', isPausedClock);
    }
    if (tStatus) {
      tStatus.textContent =
        bm.combatState === 'MATH_BREAK'
          ? t('battle.statusMathBreak')
          : bm.combatState === 'PUNISH_WINDOW'
          ? t('battle.statusPunish')
          : bm.combatState === 'RESOLVE'
          ? t('battle.statusResolve')
          : t('battle.statusFighting');
      tStatus.classList.toggle('paused', isPausedClock);
    }

    const punishEl = this.stageFrame.querySelector('#punish-banner');
    punishEl?.classList.toggle('visible', bm.combatState === 'PUNISH_WINDOW');

    const rBanner = this.stageFrame.querySelector('#round-banner');
    if (rBanner) {
      rBanner.textContent = localizeRuntimeText(bm.roundBannerText);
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

    const responderCfg = this.battle!.fighters[session.responderIndex].config;
    const otherCfg = this.battle!.fighters[1 - session.responderIndex].config;
    const responderName = getCharName(responderCfg);
    const otherHeroName = getCharName(otherCfg);
    const comboMatch = session.actionLabel.match(/Combo \d+\/\d+/);
    const lightComboSuffix = comboMatch ? ` (${comboMatch[0]})` : '';
    const locT1 = getCharSkillName(responderCfg, 't1');
    const locT2 = getCharSkillName(responderCfg, 't2');

    if (session.isCounterMath) {
      badge.textContent = t('math.badgeCounter', { name: responderName, sec: session.timeLimitSec });
      badge.className = 'math-tier-badge counter';
      subEl.textContent = t('math.subCounter', { name: responderName });
    } else if (session.actionKind === 'light') {
      badge.textContent = t('math.badgeLight', {
        name: responderName,
        combo: lightComboSuffix,
        sec: session.timeLimitSec,
      });
      badge.className = 'math-tier-badge light';
      subEl.textContent = t('math.subLight', { name: responderName });
    } else if (session.actionKind === 'tier2') {
      badge.textContent = t('math.badgeTier2', {
        name: responderName,
        skill: locT2,
        sec: session.timeLimitSec,
      });
      badge.className = 'math-tier-badge';
      subEl.textContent = t('math.subTier2', { name: responderName });
    } else {
      badge.textContent = t('math.badgeTier1', {
        name: responderName,
        skill: locT1,
        sec: session.timeLimitSec,
      });
      badge.className = 'math-tier-badge tier1';
      subEl.textContent = t('math.subTier1', { name: responderName });
    }

    cancelBtn.style.display = isAiAnswering || session.locked ? 'none' : 'inline-block';
    eqBox.textContent = session.question.prompt_text;

    const fastBonusText =
      session.actionKind === 'light' ? t('math.critLightBonus') : t('math.critSkillBonus');
    critHint.textContent = session.critDisabled
      ? t('math.critDisabled')
      : t('math.critHint', { sec: session.fastThresholdSec.toFixed(1), bonus: fastBonusText });

    const keyHints = ['1', '2', '3', '4'];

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

    aiNotice.textContent = t('math.aiSolvingNotice', {
      responder: responderName,
      other: otherHeroName,
    });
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
        antiBar.textContent = t('math.antiGuessLock', { sec: waitLeft });
      } else if (session.critDisabled) {
        antiBar.textContent = t('math.antiGuessNoCrit');
      }
    }

    if (choicesBox && !session.locked) {
      const isAiAnswering = session.responderIndex === 1;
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
    const winnerName = getCharName(winner.config);
    const p1Name = getCharName(p1.config);
    const p2Name = getCharName(p2.config);
    const arenaName = getArenaName(this.battle.arena);

    const acc = (f: typeof p1) => {
      const total = f.correctMathCount + f.wrongMathCount;
      return total === 0 ? '—' : `${Math.round((f.correctMathCount / total) * 100)}%`;
    };

    body.innerHTML = `
      <div class="summary-header">
        <img class="summary-winner-portrait" src="${getCharacterPortraitUrl(winner.config)}" alt="${this.escapeHtml(winnerName)}" />
        <div class="summary-title-col">
          <div class="summary-kicker">${this.escapeHtml(winnerIdx === 0 ? t('summary.victoryOffline') : t('summary.defeatOffline'))}</div>
          <h2 class="summary-title">${this.escapeHtml(winnerName)}</h2>
          <div class="summary-score">${this.escapeHtml(t('summary.scoreLine', { p1: p1.roundsWon, p2: p2.roundsWon, arena: arenaName }))}</div>
        </div>
      </div>

      <div class="summary-stats-grid">
        <div class="summary-player-box">
          <h3>P1 • ${this.escapeHtml(p1Name)}</h3>
          <div class="summary-stat-line"><span>${this.escapeHtml(t('summary.totalDmg'))}</span><strong>${p1.totalDamageDealt}</strong></div>
          <div class="summary-stat-line"><span>${this.escapeHtml(t('summary.correctMath'))}</span><strong>${this.escapeHtml(t('summary.correctCount', { count: p1.correctMathCount, acc: acc(p1) }))}</strong></div>
          <div class="summary-stat-line"><span>${this.escapeHtml(t('summary.fastCrit'))}</span><strong>${this.escapeHtml(t('summary.times', { count: p1.fastCritCount }))}</strong></div>
          <div class="summary-stat-line"><span>${this.escapeHtml(t('summary.wrongMath'))}</span><strong>${this.escapeHtml(t('summary.times', { count: p1.wrongMathCount }))}</strong></div>
        </div>

        <div class="summary-player-box">
          <h3>CPU • ${this.escapeHtml(p2Name)}</h3>
          <div class="summary-stat-line"><span>${this.escapeHtml(t('summary.totalDmg'))}</span><strong>${p2.totalDamageDealt}</strong></div>
          <div class="summary-stat-line"><span>${this.escapeHtml(t('summary.correctMath'))}</span><strong>${this.escapeHtml(t('summary.correctCount', { count: p2.correctMathCount, acc: acc(p2) }))}</strong></div>
          <div class="summary-stat-line"><span>${this.escapeHtml(t('summary.fastCrit'))}</span><strong>${this.escapeHtml(t('summary.times', { count: p2.fastCritCount }))}</strong></div>
          <div class="summary-stat-line"><span>${this.escapeHtml(t('summary.wrongMath'))}</span><strong>${this.escapeHtml(t('summary.times', { count: p2.wrongMathCount }))}</strong></div>
        </div>
      </div>

      <div class="summary-actions">
        <button id="btn-sum-rematch" class="btn-gold">${this.escapeHtml(t('summary.rematchOffline'))}</button>
        <button id="btn-sum-select" class="btn-bronze">${this.escapeHtml(t('summary.changeFighter'))}</button>
        <button id="btn-sum-title" class="btn-bronze">${this.escapeHtml(t('summary.mainMenu'))}</button>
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
        label: this.onlineRoom ? t('online.pingReconnecting') : t('online.pingConnecting'),
        cls: 'ping-badge warn',
      };
    }
    if (this.onlineStatus === 'DISCONNECTED') {
      return { label: t('online.pingDisconnected'), cls: 'ping-badge bad' };
    }
    const ms = Math.max(1, this.onlineRttMs || 1);
    if (ms <= 60) {
      return { label: t('online.pingGood', { ms }), cls: 'ping-badge good' };
    }
    if (ms <= 120) {
      return { label: t('online.pingWarn', { ms }), cls: 'ping-badge warn' };
    }
    return { label: t('online.pingBad', { ms }), cls: 'ping-badge bad' };
  }

  private updateOnlineConnectionBadges(): void {
    const ping = this.formatPingBadgeText();
    if (this.currentScreen === 'ONLINE_ROOM' && this.selectScreen) {
      this.selectScreen.updatePingBadge(ping);
      return;
    }
    const badge = this.stageFrame.querySelector('#online-ping-badge') as HTMLElement | null;
    if (!badge) return;
    badge.textContent = ping.label;
    badge.className = ping.cls;
  }

  private renderOnlineErrorBanner(): void {
    if (this.currentScreen === 'ONLINE_ROOM' && this.selectScreen) {
      this.selectScreen.setOnlineError(this.onlineError);
      return;
    }
    const el = this.stageFrame.querySelector('#online-error-banner') as HTMLElement | null;
    if (!el) return;
    if (this.onlineError) {
      el.textContent = `⚠ ${localizeRuntimeText(this.onlineError)}`;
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
        err instanceof Error ? err.message : t('online.errConnectFailed');
      this.renderOnlineErrorBanner();
      return false;
    }
  }

  // ===========================================================================
  // SCREEN 4: TEKKEN 8 ONLINE PvP LOBBY (NO FIGHTER PICKER IN PROFILE)
  // ===========================================================================
  public showOnlineHub(): void {
    this.stopBattleLoop();
    this.stopTitleEffects();
    this.destroySelectScreen();
    if (this.onlineRoom) {
      this.onlineClient.leaveRoom();
      this.onlineRoom = null;
    }
    this.currentScreen = 'ONLINE_HUB';
    this.battle = null;
    this.onlineMirror = null;
    this.onlineMathPrompt = null;
    this.onlineMatchWinner = null;
    this.onlineMatchEndFighters = null;
    this.audio.setBgmDucked(false);
    this.audio.playBgm('menu');

    void this.ensureOnlineConnected();

    const lang = getLang();
    const ping = this.formatPingBadgeText();
    const bgUrl =
      UI_ASSETS['bg_online_lobby_16x9'] || '/assets/ui/online_lobby/bg_online_lobby_16x9.png';
    const btnRedUrl =
      UI_ASSETS['online_btn_red'] || '/assets/ui/online_lobby/online_btn_red.png';
    const btnBlueUrl =
      UI_ASSETS['online_btn_blue'] || '/assets/ui/online_lobby/online_btn_blue.png';
    const btnSilverUrl =
      UI_ASSETS['online_btn_silver'] || '/assets/ui/online_lobby/online_btn_silver.png';

    this.stageFrame.innerHTML = `
      <div class="t8o-screen">
        <!-- Stormy Ruined City Backdrop (Crimson Left / Electric Blue Right) -->
        <div class="t8o-bg-layer" aria-hidden="true">
          <img class="t8o-bg-img" src="${bgUrl}" alt="" draggable="false" />
          <div class="t8o-bg-vignette"></div>
        </div>

        <!-- Top Steel Header Bar -->
        <header class="t8o-header">
          <div class="t8o-header-left">
            <button id="btn-online-back-title" class="t8o-pill-btn">
              <span class="t8o-unskew">◀ ${this.escapeHtml(t('online.backHome'))}</span>
            </button>
          </div>

          <div class="t8o-title-crest">
            <h1>${this.escapeHtml(t('online.hubTitle'))}</h1>
          </div>

          <div class="t8o-header-right">
            <button
              id="btn-online-lang"
              class="t8o-pill-btn t8o-lang-pill"
              title="${this.escapeHtml(t('menu.langSwitchTitle'))}"
            >
              <span class="t8o-unskew">
                <span class="${lang === 'vi' ? 't8-lang-on' : ''}">VI</span>
                <span class="t8o-lang-sep">/</span>
                <span class="${lang === 'en' ? 't8-lang-on' : ''}">EN</span>
              </span>
            </button>
            <div id="online-ping-badge" class="${ping.cls}">${ping.label}</div>
            <button id="btn-online-reconnect" class="t8o-pill-btn">
              <span class="t8o-unskew">↻ ${this.escapeHtml(t('online.reconnect'))}</span>
            </button>
          </div>
        </header>

        <!-- Main 2-Column Carbon-Steel Grid -->
        <main class="t8o-grid">
          <!-- Left Column: Warrior Profile (Display Name Only) + Online Server -->
          <div class="t8o-left-col">
            <!-- Panel 1: Warrior Profile (Fighter selector removed cleanly) -->
            <section class="t8o-panel t8o-panel-red t8o-profile-panel">
              <div class="t8o-panel-crest is-red">
                <span>${this.escapeHtml(t('online.profileTitle'))}</span>
              </div>
              <div class="t8o-panel-body">
                <label class="t8o-field-label" for="online-name-input">
                  ${this.escapeHtml(t('online.nameLabel'))}
                </label>
                <input
                  id="online-name-input"
                  class="t8o-input"
                  type="text"
                  maxlength="18"
                  value="${this.escapeHtml(this.onlinePlayerName)}"
                  placeholder="${this.escapeHtml(t('online.namePlaceholder'))}"
                />

                <div class="t8o-profile-note">
                  <div class="t8o-profile-note-kicker">
                    <span class="t8o-note-dot" aria-hidden="true"></span>
                    ${this.escapeHtml(t('online.profileReadyTitle'))}
                  </div>
                  <p>${this.escapeHtml(
                    t('online.profileReadyDesc', {
                      characterCount: ROSTER.length,
                      stageCount: ARENAS.length,
                    })
                  )}</p>
                </div>
              </div>
            </section>

            <!-- Panel 2: Online Server -->
            <section class="t8o-panel t8o-panel-blue t8o-server-panel">
              <div class="t8o-panel-crest is-blue">
                <span>${this.escapeHtml(t('online.serverBoxTitle'))}</span>
              </div>
              <div class="t8o-panel-body t8o-server-body">
                <input
                  id="online-server-url"
                  class="t8o-input t8o-input-mono"
                  type="text"
                  value="${this.escapeHtml(this.onlineClient.getConfiguredServerUrl())}"
                  placeholder="${this.escapeHtml(isNativeOfflineApp() ? t('online.serverPlaceholderNative') : t('online.serverPlaceholderWeb'))}"
                />
                <div class="t8o-server-btn-wrap">
                  <button
                    id="btn-online-save-server"
                    class="t8o-cta-btn is-blue"
                    style="--cta-art:url('${btnBlueUrl}')"
                  >
                    <span>${this.escapeHtml(t('online.connectBtn'))}</span>
                  </button>
                </div>
              </div>
            </section>
          </div>

          <!-- Right Column: Match Modes (Quick Match / Create Room / Join Code) -->
          <section class="t8o-panel t8o-panel-blue t8o-actions-panel">
            <div class="t8o-panel-crest is-blue">
              <span>${this.escapeHtml(t('online.actionsTitle'))}</span>
            </div>

            <div class="t8o-panel-body t8o-actions-body">
              <div id="online-error-banner" class="online-error-banner t8o-error-banner ${this.onlineError ? 'visible' : ''}">
                ${this.onlineError ? `⚠ ${this.escapeHtml(localizeRuntimeText(this.onlineError))}` : ''}
              </div>

              <!-- Row 1: Quick Match (Crimson Energy) -->
              <div class="t8o-action-row is-red">
                <div class="t8o-action-info">
                  <h3>${this.escapeHtml(t('online.quickMatchTitle'))}</h3>
                  <p>${this.escapeHtml(t('online.quickMatchDesc'))}</p>
                </div>
                <button
                  id="btn-online-quick"
                  class="t8o-cta-btn is-red"
                  style="--cta-art:url('${btnRedUrl}')"
                >
                  <span>${this.escapeHtml(t('online.quickMatchBtn'))}</span>
                </button>
              </div>

              <!-- Row 2: Create Private Room (Electric Blue) -->
              <div class="t8o-action-row is-blue">
                <div class="t8o-action-info">
                  <h3>${this.escapeHtml(t('online.createRoomTitle'))}</h3>
                  <p>${t('online.createRoomDesc', { stageCount: ARENAS.length })}</p>
                </div>
                <button
                  id="btn-online-create"
                  class="t8o-cta-btn is-silver"
                  style="--cta-art:url('${btnSilverUrl}')"
                >
                  <span>${this.escapeHtml(t('online.createRoomBtn'))}</span>
                </button>
              </div>

              <!-- Row 3: Join by Room Code (Steel Carbon + Inline Code Input) -->
              <div class="t8o-action-row is-steel">
                <div class="t8o-action-info">
                  <h3>${this.escapeHtml(t('online.joinRoomTitle'))}</h3>
                  <p>${this.escapeHtml(t('online.joinRoomDesc'))}</p>
                </div>
                <div class="t8o-join-controls">
                  <input
                    id="online-room-code"
                    class="t8o-code-input"
                    type="text"
                    maxlength="8"
                    placeholder="${this.escapeHtml(t('online.joinPlaceholder'))}"
                  />
                  <button
                    id="btn-online-join"
                    class="t8o-cta-btn is-blue t8o-cta-compact"
                    style="--cta-art:url('${btnBlueUrl}')"
                  >
                    <span>${this.escapeHtml(t('online.joinRoomBtn'))}</span>
                  </button>
                </div>
              </div>
            </div>
          </section>
        </main>
      </div>
    `;

    // Hover SFX for metallic buttons
    this.stageFrame
      .querySelectorAll<HTMLElement>('.t8o-cta-btn, .t8o-pill-btn')
      .forEach((btn) => {
        btn.addEventListener('pointerenter', () => this.audio.playSfx('ui_hover'));
      });

    this.stageFrame.querySelector('#btn-online-back-title')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      this.showTitleScreen();
    });

    this.stageFrame.querySelector('#btn-online-lang')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      toggleLang();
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
        this.onlineError = err instanceof Error ? err.message : t('online.errInvalidServer');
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
        this.onlineError = t('online.errEmptyCode');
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
  // SCREEN 5: TEKKEN 8 AAA ONLINE WAITING ROOM (SHARED LOBBY & LIVE SYNC)
  // ===========================================================================
  public showOnlineRoom(): void {
    const room = this.onlineRoom;
    if (!room) {
      this.showOnlineHub();
      return;
    }

    const ping = this.formatPingBadgeText();
    if (this.currentScreen === 'ONLINE_ROOM' && this.selectScreen) {
      this.selectScreen.syncOnlineRoom(room, ping, this.onlineError);
      return;
    }

    this.stopBattleLoop();
    this.stopTitleEffects();
    this.destroySelectScreen();
    this.currentScreen = 'ONLINE_ROOM';
    this.onlineMirror = null;
    this.onlineMathPrompt = null;
    this.onlineMatchWinner = null;
    this.onlineMatchEndFighters = null;
    this.audio.setBgmDucked(false);
    this.audio.playBgm('menu');

    this.selectScreen = new CharacterSelectScreen(this.stageFrame, {
      variant: 'ONLINE_ROOM',
      room,
      pingBadge: ping,
      onlineError: this.onlineError,
      onUpdateLoadout: (updates) => {
        if (updates.charId) this.onlineCharId = updates.charId;
        if (updates.arenaId) this.selectedArenaId = updates.arenaId;
        if (updates.roundsToWin) this.roundsToWin = updates.roundsToWin;
        this.onlineClient.updateLoadout(updates);
      },
      onLeaveRoom: () => {
        this.audio.playSfx('ui_click');
        this.onlineClient.leaveRoom();
        this.onlineRoom = null;
        this.showOnlineHub();
      },
      onPlaySfx: (sfx) => this.audio.playSfx(sfx),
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
    this.stopTitleEffects();
    this.destroySelectScreen();
    this.currentScreen = 'ONLINE_BATTLE';
    this.battle = null;
    this.onlineMatchInfo = info;
    this.onlineMathPrompt = null;
    this.onlineMathLocked = false;
    this.onlineMathSelectedKey = null;
    this.onlineMatchWinner = null;
    this.onlineMatchEndFighters = null;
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

    const lang = getLang();
    const yourSlot = this.onlineRoom?.yourSlot ?? 0;
    const roomCode = this.onlineRoom?.roomCode ?? '';
    const ping = this.formatPingBadgeText();
    const p1CharName = getCharName(p1Cfg);
    const p2CharName = getCharName(p2Cfg);
    const youTag = ` ${t('select.youTag')}`;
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
              <img src="${getCharacterPortraitUrl(p1Cfg)}" alt="${this.escapeHtml(p1CharName)}" />
            </div>
            <div class="hud-bars-col">
              <div class="hud-name-row">
                <span class="hud-name-label" id="p1-hud-name">
                  ${this.escapeHtml(info.p1Name)}${yourSlot === 0 ? this.escapeHtml(youTag) : ''} • ${this.escapeHtml(p1CharName)}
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
                <div class="cd-pill ready" id="p1-cd-pill">${this.escapeHtml(t('battle.chargeSp'))}</div>
              </div>
            </div>
          </div>

          <!-- Center Round Timer -->
          <div class="hud-timer-box">
            <div class="timer-round-label" id="hud-round-label">${this.escapeHtml(t('battle.round', { n: 1 }))}</div>
            <div class="timer-digits" id="hud-timer-digits">75</div>
            <div class="timer-status-tag" id="hud-timer-status">${this.escapeHtml(t('battle.statusOnline'))}</div>
          </div>

          <!-- P2 HUD -->
          <div class="hud-fighter p2">
            <div class="hud-avatar-frame">
              <img src="${getCharacterPortraitUrl(p2Cfg)}" alt="${this.escapeHtml(p2CharName)}" />
            </div>
            <div class="hud-bars-col">
              <div class="hud-name-row">
                <span class="hud-name-label" id="p2-hud-name">
                  ${this.escapeHtml(p2CharName)} • ${this.escapeHtml(info.p2Name)}${yourSlot === 1 ? this.escapeHtml(youTag) : ''}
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
                <div class="cd-pill ready" id="p2-cd-pill">${this.escapeHtml(t('battle.chargeSp'))}</div>
              </div>
            </div>
          </div>
        </div>

        <!-- Online Ping Pill & Utility Buttons -->
        <div class="hud-utils online-hud-utils">
          <div id="online-ping-badge" class="${ping.cls}">${ping.label}</div>
          ${roomCode ? `<div class="online-room-chip" id="online-room-chip">${this.escapeHtml(t('online.roomChip', { code: roomCode }))}</div>` : ''}
          <button id="btn-hud-lang" class="btn-bronze hud-util-btn" style="width:auto;padding:0 8px;font-size:11px" title="${this.escapeHtml(t('menu.langSwitchTitle'))}">${lang.toUpperCase()}</button>
          <button id="btn-hud-mute" class="btn-bronze hud-util-btn" title="${this.escapeHtml(t('battle.muteTitle'))}">${this.audio.muted ? '🔇' : '🔊'}</button>
          <button id="btn-online-leave-battle" class="btn-bronze hud-util-btn" title="${this.escapeHtml(t('battle.leaveOnlineTitle'))}">🚪</button>
        </div>

        <!-- Punish Window, Non-Intrusive Opponent-Math Pill & Round Center Callout -->
        <div id="punish-banner" class="punish-banner">${this.escapeHtml(t('battle.punishBanner'))}</div>
        <div id="opponent-math-pill" class="opponent-math-pill"></div>
        <div id="round-banner" class="round-center-banner">${this.escapeHtml(t('battle.round', { n: 1 }))}</div>

        <!-- CHEAT-PROOF ONLINE MATH OVERLAY (STRICTLY ONLY SHOWN FOR YOUR OWN TURN!) -->
        <div id="math-overlay" class="math-overlay" role="dialog" aria-label="${this.escapeHtml(t('math.dialogAria'))}">
          <div class="math-header">
            <div id="math-tier-badge" class="math-tier-badge"></div>
            <button id="btn-math-cancel" class="btn-math-cancel">${this.escapeHtml(t('math.cancelBtn'))}</button>
          </div>
          <div id="math-action-sub" class="math-action-sub"></div>
          <div class="math-timer-track">
            <div id="math-timer-fill" class="math-timer-fill"></div>
            <div class="math-crit-marker" title="${this.escapeHtml(t('math.critMarkerTitle'))}"></div>
          </div>
          <div class="math-timer-labels">
            <span id="math-time-left">6.0s</span>
            <span id="math-crit-hint"></span>
          </div>
          <div id="math-anti-guess" class="math-anti-guess-bar"></div>
          <div id="math-equation" class="math-equation-box">...</div>
          <div id="math-choices" class="math-choices-grid"></div>
          <div id="math-ai-notice" class="math-ai-notice" style="display:none"></div>
        </div>

        <!-- Bottom Online Tactical Telemetry Bar -->
        <div class="ai-telemetry-bar" id="ai-telemetry-bar">
          <div class="ai-telemetry-side p1">
            <div class="ai-tag" id="p1-ai-tag">⚔ ${this.escapeHtml(p1CharName.toUpperCase())} • ${this.escapeHtml(info.p1Name)}${yourSlot === 0 ? this.escapeHtml(youTag) : ''}</div>
            <div class="ai-intent-text" id="p1-ai-intent">${this.escapeHtml(localizeRuntimeText('Đang áp sát mục tiêu'))}</div>
            <div class="ai-plan-pill" id="p1-ai-plan"></div>
          </div>

          <div class="ai-telemetry-center">
            <div class="ai-mode-badge" id="ai-mode-badge">${this.escapeHtml(t('battle.telemetryModeOnline'))}</div>
            <div class="ai-mode-hint" id="ai-mode-hint">${this.escapeHtml(t('battle.telemetryHintOnline'))}</div>
          </div>

          <div class="ai-telemetry-side p2">
            <div class="ai-tag p2-tag" id="p2-ai-tag">⚔ ${this.escapeHtml(p2CharName.toUpperCase())} • ${this.escapeHtml(info.p2Name)}${yourSlot === 1 ? this.escapeHtml(youTag) : ''}</div>
            <div class="ai-intent-text" id="p2-ai-intent">${this.escapeHtml(localizeRuntimeText('Đang quan sát'))}</div>
            <div class="ai-plan-pill" id="p2-ai-plan"></div>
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

    this.stageFrame.querySelector('#btn-hud-lang')?.addEventListener('click', () => {
      this.audio.playSfx('ui_click');
      toggleLang();
    });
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

  private refreshOnlineBattleLocale(): void {
    if (!this.onlineMirror || !this.onlineMatchInfo) return;
    const info = this.onlineMatchInfo;
    const yourSlot = this.onlineRoom?.yourSlot ?? 0;
    const roomCode = this.onlineRoom?.roomCode ?? '';
    const p1CharName = getCharName(this.onlineMirror.fighters[0].config);
    const p2CharName = getCharName(this.onlineMirror.fighters[1].config);
    const youTag = ` ${t('select.youTag')}`;

    const setText = (sel: string, text: string) => {
      const el = this.stageFrame.querySelector(sel);
      if (el) el.textContent = text;
    };

    setText('#p1-hud-name', `${info.p1Name}${yourSlot === 0 ? youTag : ''} • ${p1CharName}`);
    setText('#p2-hud-name', `${p2CharName} • ${info.p2Name}${yourSlot === 1 ? youTag : ''}`);
    if (roomCode) setText('#online-room-chip', t('online.roomChip', { code: roomCode }));
    setText('#btn-hud-lang', getLang().toUpperCase());
    setText('#punish-banner', t('battle.punishBanner'));
    setText('#btn-math-cancel', t('math.cancelBtn'));
    setText('#p1-ai-tag', `⚔ ${p1CharName.toUpperCase()} • ${info.p1Name}${yourSlot === 0 ? youTag : ''}`);
    setText('#p2-ai-tag', `⚔ ${p2CharName.toUpperCase()} • ${info.p2Name}${yourSlot === 1 ? youTag : ''}`);
    setText('#ai-mode-badge', t('battle.telemetryModeOnline'));
    setText('#ai-mode-hint', t('battle.telemetryHintOnline'));

    this.updateOnlineConnectionBadges();
    if (this.onlineMathPrompt) {
      this.syncOnlineMathOverlay(this.onlineMathPrompt);
    }
    if (this.onlineMatchWinner !== null && this.onlineMatchEndFighters) {
      this.showOnlineMatchSummaryModal(this.onlineMatchWinner, this.onlineMatchEndFighters);
    }
    this.syncOnlineBattleHud();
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
    const fighterCfg = this.onlineMirror?.fighters[prompt.responderIndex].config;
    const responderHeroName = fighterCfg ? getCharName(fighterCfg) : responderPlayerName;
    const remaining = Math.max(0, prompt.timeLimitSec - prompt.elapsedSec).toFixed(1);
    const kindTag = prompt.isCounterMath
      ? t('math.oppKindCounter')
      : prompt.actionKind === 'tier2'
      ? t('math.oppKindTier2')
      : prompt.actionKind === 'tier1'
      ? t('math.oppKindTier1')
      : t('math.oppKindLight');
    return t('math.oppPill', {
      hero: responderHeroName,
      player: responderPlayerName,
      kind: kindTag,
      sec: remaining,
    });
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

    if (!isYourTurn) {
      overlay.classList.remove('visible', 'tier2', 'action-light', 'action-tier1');
      this.renderedMathQuestionId = '';
      if (oppPill) {
        oppPill.textContent = this.formatOpponentMathPillText(prompt);
        oppPill.classList.add('visible');
      }
      return;
    }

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
    const responderCfg = this.onlineMirror?.fighters[prompt.responderIndex].config;
    const responderHeroName = responderCfg ? getCharName(responderCfg) : responderPlayerName;
    const comboMatch = prompt.actionLabel.match(/Combo \d+\/\d+/);
    const lightComboSuffix = comboMatch ? ` (${comboMatch[0]})` : '';
    const locT1 = responderCfg ? getCharSkillName(responderCfg, 't1') : prompt.actionLabel;
    const locT2 = responderCfg ? getCharSkillName(responderCfg, 't2') : prompt.actionLabel;

    if (prompt.isCounterMath) {
      badge.textContent = t('math.badgeCounter', { name: responderHeroName, sec: prompt.timeLimitSec });
      badge.className = 'math-tier-badge counter';
      subEl.textContent = t('math.subCounterOnline', { name: responderHeroName });
    } else if (prompt.actionKind === 'light') {
      badge.textContent = t('math.badgeLight', {
        name: responderHeroName,
        combo: lightComboSuffix,
        sec: prompt.timeLimitSec,
      });
      badge.className = 'math-tier-badge light';
      subEl.textContent = t('math.subLightOnline', { name: responderHeroName });
    } else if (prompt.actionKind === 'tier2') {
      badge.textContent = t('math.badgeTier2', {
        name: responderHeroName,
        skill: locT2,
        sec: prompt.timeLimitSec,
      });
      badge.className = 'math-tier-badge';
      subEl.textContent = t('math.subTier2Online', { name: responderHeroName });
    } else {
      badge.textContent = t('math.badgeTier1', {
        name: responderHeroName,
        skill: locT1,
        sec: prompt.timeLimitSec,
      });
      badge.className = 'math-tier-badge tier1';
      subEl.textContent = t('math.subTier1Online', { name: responderHeroName });
    }

    cancelBtn.style.display = !this.onlineMathLocked ? 'inline-block' : 'none';
    eqBox.textContent = prompt.prompt_text;

    const fastBonusText =
      prompt.actionKind === 'light' ? t('math.critLightBonus') : t('math.critSkillBonus');
    critHint.textContent = prompt.critDisabled
      ? t('math.critDisabled')
      : t('math.critHint', { sec: prompt.fastThresholdSec.toFixed(1), bonus: fastBonusText });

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
        antiBar.textContent = t('math.antiGuessLock', { sec: waitLeft });
      } else if (prompt.critDisabled) {
        antiBar.textContent = t('math.antiGuessNoCrit');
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
      text: localizeRuntimeText(ft.text),
      subtext: ft.subtext ? localizeRuntimeText(ft.subtext) : undefined,
      x: this.worldToScreenX(ft.x),
      y: groundY - ft.y,
    }));

    const localizedCutIn = mirror.cutIn
      ? {
          ...mirror.cutIn,
          skillName: getCharSkillName(
            mirror.cutIn.character,
            mirror.cutIn.tier === 'tier2' ? 't2' : 't1'
          ),
        }
      : null;

    this.arenaRenderer.renderForegroundVFX(
      ctx,
      mirror.arena,
      mirror.projectiles,
      screenFloating,
      localizedCutIn,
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
          cdPill.textContent = t('battle.cdSkill', { sec: f.mathBreakCooldown.toFixed(1) });
          cdPill.className = 'cd-pill cooling';
        } else if (f.sp >= TIER2_SP_COST) {
          cdPill.textContent = t('battle.ultiReady');
          cdPill.className = 'cd-pill ready';
        } else if (f.sp >= TIER1_SP_COST) {
          cdPill.textContent = t('battle.skill1Ready');
          cdPill.className = 'cd-pill ready';
        } else {
          cdPill.textContent = t('battle.chargeSp');
          cdPill.className = 'cd-pill';
        }
      }

      const orbs = this.stageFrame.querySelectorAll(`#${prefix}-orbs .round-orb`);
      orbs.forEach((orb, idx) => orb.classList.toggle('won', idx < f.roundsWon));

      const intentEl = this.stageFrame.querySelector(`#${prefix}-ai-intent`);
      const planEl = this.stageFrame.querySelector(`#${prefix}-ai-plan`);
      if (intentEl) intentEl.textContent = localizeRuntimeText(f.aiIntentLabel);
      if (planEl) planEl.textContent = t('battle.planPrefix', { plan: localizeRuntimeText(f.aiNextPlanLabel) });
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
    if (rLabel) rLabel.textContent = t('battle.round', { n: mirror.roundNumber });
    if (tDigits) {
      tDigits.textContent = String(Math.ceil(mirror.roundTimerSec));
      tDigits.classList.toggle('paused', isPausedClock);
    }
    if (tStatus) {
      tStatus.textContent = oppReconnecting
        ? t('battle.statusOppReconnecting')
        : isOppMath
        ? t('battle.statusOppMath')
        : mirror.combatState === 'MATH_BREAK'
        ? t('battle.statusMathBreak')
        : mirror.combatState === 'PUNISH_WINDOW'
        ? t('battle.statusPunish')
        : mirror.combatState === 'RESOLVE'
        ? t('battle.statusResolve')
        : t('battle.statusOnline');
      tStatus.classList.toggle('paused', isPausedClock || oppReconnecting);
    }

    const punishEl = this.stageFrame.querySelector('#punish-banner');
    punishEl?.classList.toggle('visible', mirror.combatState === 'PUNISH_WINDOW');

    const rBanner = this.stageFrame.querySelector('#round-banner');
    if (rBanner) {
      rBanner.textContent = localizeRuntimeText(mirror.roundBannerText);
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
    const p1CharName = getCharName(p1Cfg);
    const p2CharName = getCharName(p2Cfg);
    const winnerCharName = getCharName(winnerCfg);
    const arenaName = getArenaName(ARENA_MAP[info.arenaId]);

    const acc = (f: NetFighterState) => {
      const total = f.correctMathCount + f.wrongMathCount;
      return total === 0 ? '—' : `${Math.round((f.correctMathCount / total) * 100)}%`;
    };

    body.innerHTML = `
      <div class="summary-header">
        <img class="summary-winner-portrait" src="${getCharacterPortraitUrl(winnerCfg)}" alt="${this.escapeHtml(winnerCharName)}" />
        <div class="summary-title-col">
          <div class="summary-kicker">${this.escapeHtml(youWon ? t('summary.victoryOnline') : t('summary.defeatOnline'))}</div>
          <h2 class="summary-title">${this.escapeHtml(winnerPlayerName)} • ${this.escapeHtml(winnerCharName)}</h2>
          <div class="summary-score">${this.escapeHtml(t('summary.scoreLine', { p1: p1.roundsWon, p2: p2.roundsWon, arena: arenaName }))}</div>
        </div>
      </div>

      <div class="summary-stats-grid">
        <div class="summary-player-box">
          <h3>P1 • ${this.escapeHtml(info.p1Name)} (${this.escapeHtml(p1CharName)})</h3>
          <div class="summary-stat-line"><span>${this.escapeHtml(t('summary.totalDmg'))}</span><strong>${p1.totalDamageDealt}</strong></div>
          <div class="summary-stat-line"><span>${this.escapeHtml(t('summary.correctMath'))}</span><strong>${this.escapeHtml(t('summary.correctCount', { count: p1.correctMathCount, acc: acc(p1) }))}</strong></div>
          <div class="summary-stat-line"><span>${this.escapeHtml(t('summary.fastCrit'))}</span><strong>${this.escapeHtml(t('summary.times', { count: p1.fastCritCount }))}</strong></div>
          <div class="summary-stat-line"><span>${this.escapeHtml(t('summary.wrongMath'))}</span><strong>${this.escapeHtml(t('summary.times', { count: p1.wrongMathCount }))}</strong></div>
        </div>

        <div class="summary-player-box">
          <h3>P2 • ${this.escapeHtml(info.p2Name)} (${this.escapeHtml(p2CharName)})</h3>
          <div class="summary-stat-line"><span>${this.escapeHtml(t('summary.totalDmg'))}</span><strong>${p2.totalDamageDealt}</strong></div>
          <div class="summary-stat-line"><span>${this.escapeHtml(t('summary.correctMath'))}</span><strong>${this.escapeHtml(t('summary.correctCount', { count: p2.correctMathCount, acc: acc(p2) }))}</strong></div>
          <div class="summary-stat-line"><span>${this.escapeHtml(t('summary.fastCrit'))}</span><strong>${this.escapeHtml(t('summary.times', { count: p2.fastCritCount }))}</strong></div>
          <div class="summary-stat-line"><span>${this.escapeHtml(t('summary.wrongMath'))}</span><strong>${this.escapeHtml(t('summary.times', { count: p2.wrongMathCount }))}</strong></div>
        </div>
      </div>

      <div class="summary-actions">
        <button id="btn-online-rematch" class="btn-gold">${this.escapeHtml(t('summary.rematchOnline', { count: 0 }))}</button>
        <button id="btn-online-back-room" class="btn-bronze">${this.escapeHtml(t('summary.backToRoom'))}</button>
        <button id="btn-online-leave" class="btn-bronze">${this.escapeHtml(t('summary.leaveRoom'))}</button>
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
      ? t('summary.waitingRematchOnline', { count })
      : t('summary.rematchOnline', { count });
    btn.disabled = myVote;
  }

  private showOnlineDisconnectModal(message: string): void {
    const modal = this.stageFrame.querySelector('#disconnect-modal') as HTMLElement | null;
    const body = this.stageFrame.querySelector('#disconnect-card-body') as HTMLElement | null;
    if (!modal || !body) return;

    body.innerHTML = `
      <div class="summary-kicker" style="margin-bottom:6px">${this.escapeHtml(t('disconnect.kicker'))}</div>
      <h2 class="summary-title" style="font-size:28px;margin-bottom:10px">${this.escapeHtml(t('disconnect.title'))}</h2>
      <p style="color:var(--ivory-muted);font-size:14px;margin:0 0 22px">${this.escapeHtml(localizeRuntimeText(message))}</p>
      <div class="summary-actions">
        <button id="btn-dc-room" class="btn-gold">${this.escapeHtml(t('disconnect.backToRoom'))}</button>
        <button id="btn-dc-hub" class="btn-bronze">${this.escapeHtml(t('disconnect.backToHub'))}</button>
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
