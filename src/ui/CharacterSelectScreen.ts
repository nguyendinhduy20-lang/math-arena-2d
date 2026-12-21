import { ARENAS, ARENA_MAP } from '../data/arenas';
import {
  CATEGORY_MAP,
  CENTER_COL,
  CHARACTER_SELECT_CONFIG,
  CHARACTER_SELECT_MAP,
  COMING_SOON_SLOTS,
  GRID_COLS,
  GRID_ROWS,
  ROSTER_CATEGORIES,
  type RosterCategoryId,
} from '../data/characterSelectConfig';
import {
  getCharacterPortraitUrl,
  getCharacterSpriteUrl,
  getWeaponSpriteUrl,
  ROSTER_MAP,
} from '../data/roster';
import type { ArenaId, Difficulty, GameMode } from '../engine/types';
import type { RoomStatePayload } from '../net/protocol';

export interface CharacterSelectOfflineState {
  variant: 'OFFLINE';
  mode: GameMode;
  p1CharId: string;
  p2CharId: string;
  arenaId: ArenaId;
  roundsToWin: number;
  difficulty: Difficulty;
  onModeChange: (mode: GameMode) => void;
  onCharsChange: (p1CharId: string, p2CharId: string) => void;
  onArenaChange: (arenaId: ArenaId) => void;
  onRoundsChange: (roundsToWin: number) => void;
  onDifficultyChange: (difficulty: Difficulty) => void;
  onLaunchBattle: () => void;
  onBack: () => void;
  onPlaySfx: (sfx: string) => void;
}

export interface CharacterSelectOnlineState {
  variant: 'ONLINE_ROOM';
  room: RoomStatePayload;
  pingBadge: { label: string; cls: string };
  onlineError: string;
  onUpdateLoadout: (updates: {
    charId?: string;
    arenaId?: ArenaId;
    roundsToWin?: number;
    ready?: boolean;
  }) => void;
  onLeaveRoom: () => void;
  onPlaySfx: (sfx: string) => void;
}

export type CharacterSelectOptions = CharacterSelectOfflineState | CharacterSelectOnlineState;

type GridCellRef =
  | { kind: 'char'; charId: string; row: number; col: number }
  | { kind: 'random'; row: number; col: number }
  | { kind: 'coming_soon'; slotId: string; row: number; col: number };

interface EmberParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alpha: number;
  hue: number;
  phase: number;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Tekken 8 AAA-inspired Character Select & Stage Select Screen (16:9 Landscape, 60 FPS).
 * Cleanly supports BOTH Offline (1P vs CPU / 2P Duel / Training) AND Online Waiting Room modes
 * with zero full-DOM remount flicker, smooth hero transitions, quadruped framing, ? Roulette,
 * 4-color interactive legend filter, keyboard + touch controls, and Step 2 Stage Select overlay.
 */
export class CharacterSelectScreen {
  private host: HTMLElement;
  private opts: CharacterSelectOptions;
  private rootEl: HTMLElement | null = null;

  // Selection & cursor state
  private p1CharId: string;
  private p2CharId: string;
  private p1Locked = false;
  private p2Locked = false;
  private activePicker: 0 | 1 = 0; // Used for touch & 1P vs CPU
  private cursorOnRandom: [boolean, boolean] = [false, false];
  private activeLegendFilter: RosterCategoryId | null = null;
  private stageOverlayOpen = false;
  private infoModalOpen = false;
  private rouletteRunning = false;
  private rouletteTimerIds: number[] = [];
  private toastTimerId: number | null = null;
  private lastShowcaseIds: [string, string] = ['', ''];

  // 3×15 navigation lookup matrix
  private gridMatrix: Array<Array<GridCellRef | null>> = [];

  // 60 FPS GPU-light ember canvas backdrop
  private emberCanvas: HTMLCanvasElement | null = null;
  private emberCtx: CanvasRenderingContext2D | null = null;
  private emberRafId: number | null = null;
  private embers: EmberParticle[] = [];
  private lastEmberTs = 0;

  private boundKeyDown: (e: KeyboardEvent) => void;

  constructor(host: HTMLElement, opts: CharacterSelectOptions) {
    this.host = host;
    this.opts = opts;

    if (opts.variant === 'OFFLINE') {
      this.p1CharId = ROSTER_MAP[opts.p1CharId] ? opts.p1CharId : 'OP_ZORO';
      this.p2CharId = ROSTER_MAP[opts.p2CharId] ? opts.p2CharId : 'TQ_LUBO';
      this.p1Locked = false;
      this.p2Locked = false;
      this.activePicker = 0;
    } else {
      const p1 = opts.room.players[0];
      const p2 = opts.room.players[1];
      this.p1CharId = p1?.charId && ROSTER_MAP[p1.charId] ? p1.charId : 'OP_ZORO';
      this.p2CharId = p2?.charId && ROSTER_MAP[p2.charId] ? p2.charId : 'TQ_LUBO';
      this.p1Locked = Boolean(p1?.ready);
      this.p2Locked = Boolean(p2?.ready);
      this.activePicker = opts.room.yourSlot;
    }

    this.buildGridMatrix();
    this.boundKeyDown = (e) => this.handleKeyDown(e);
    this.mount();
    window.addEventListener('keydown', this.boundKeyDown);
  }

  public destroy(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
    if (this.emberRafId !== null) {
      cancelAnimationFrame(this.emberRafId);
      this.emberRafId = null;
    }
    for (const id of this.rouletteTimerIds) {
      clearTimeout(id);
    }
    this.rouletteTimerIds = [];
    if (this.toastTimerId !== null) {
      clearTimeout(this.toastTimerId);
      this.toastTimerId = null;
    }
  }

  /**
   * Live-updates Online Waiting Room state (opponent join, fighter change, stage/rounds change,
   * ready toggle, ping badge, or error message) WITHOUT remounting the DOM or flickering!
   */
  public syncOnlineRoom(
    room: RoomStatePayload,
    pingBadge: { label: string; cls: string },
    onlineError: string
  ): void {
    if (this.opts.variant !== 'ONLINE_ROOM' || !this.rootEl) return;
    const prevP1Ready = this.p1Locked;
    const prevP2Ready = this.p2Locked;

    this.opts.room = room;
    this.opts.pingBadge = pingBadge;
    this.opts.onlineError = onlineError;
    this.activePicker = room.yourSlot;

    const p1 = room.players[0];
    const p2 = room.players[1];
    if (p1?.charId && ROSTER_MAP[p1.charId]) this.p1CharId = p1.charId;
    if (p2?.charId && ROSTER_MAP[p2.charId]) this.p2CharId = p2.charId;
    this.p1Locked = Boolean(p1?.ready);
    this.p2Locked = Boolean(p2?.ready);

    if (this.p1Locked && !prevP1Ready) this.triggerLockFlash(0);
    if (this.p2Locked && !prevP2Ready) this.triggerLockFlash(1);

    this.updatePingBadge(pingBadge);
    this.updateOnlineHeaderAndStatus();
    this.updateShowcase(0, true);
    this.updateShowcase(1, true);
    this.updateGridCursors();
    if (this.stageOverlayOpen) this.renderStageOverlayContent();
    if (this.infoModalOpen) this.renderInfoModalContent();
  }

  public updatePingBadge(pingBadge: { label: string; cls: string }): void {
    if (!this.rootEl) return;
    const el = this.rootEl.querySelector('#online-ping-badge') as HTMLElement | null;
    if (el) {
      el.textContent = pingBadge.label;
      el.className = pingBadge.cls;
    }
  }

  public setOnlineError(msg: string): void {
    if (this.opts.variant === 'ONLINE_ROOM') {
      this.opts.onlineError = msg;
      if (msg) this.showToast(`⚠ ${msg}`);
    }
  }

  private buildGridMatrix(): void {
    this.gridMatrix = Array.from({ length: GRID_ROWS }, () =>
      Array.from({ length: GRID_COLS }, () => null)
    );

    for (const meta of CHARACTER_SELECT_CONFIG) {
      const r = meta.grid_slot.row - 1;
      const c = meta.grid_slot.col - 1;
      if (r >= 0 && r < GRID_ROWS && c >= 0 && c < GRID_COLS) {
        this.gridMatrix[r][c] = {
          kind: 'char',
          charId: meta.character_id,
          row: meta.grid_slot.row,
          col: meta.grid_slot.col,
        };
      }
    }

    for (const cs of COMING_SOON_SLOTS) {
      const r = cs.grid_slot.row - 1;
      const c = cs.grid_slot.col - 1;
      if (r >= 0 && r < GRID_ROWS && c >= 0 && c < GRID_COLS && !this.gridMatrix[r][c]) {
        this.gridMatrix[r][c] = {
          kind: 'coming_soon',
          slotId: cs.slot_id,
          row: cs.grid_slot.row,
          col: cs.grid_slot.col,
        };
      }
    }

    // Center Spine Rows 2 & 3 = Tall 2-row "?" RANDOM tile
    this.gridMatrix[1][CENTER_COL - 1] = { kind: 'random', row: 2, col: CENTER_COL };
    this.gridMatrix[2][CENTER_COL - 1] = { kind: 'random', row: 3, col: CENTER_COL };
  }

  private mount(): void {
    const opts = this.opts;
    const currentArena =
      ARENA_MAP[opts.variant === 'ONLINE_ROOM' ? opts.room.arenaId : opts.arenaId] || ARENAS[0];
    const currentRounds =
      opts.variant === 'ONLINE_ROOM' ? opts.room.roundsToWin : opts.roundsToWin;
    const roundsLabel = currentRounds === 1 ? 'Bo1' : currentRounds === 3 ? 'Bo5' : 'Bo3';

    const leftHeaderHtml =
      opts.variant === 'ONLINE_ROOM'
        ? `
        <div class="t8-header-group">
          <button id="t8-btn-back" class="t8-hdr-btn">← RỜI PHÒNG</button>
          <div class="t8-room-pill">
            <span class="t8-room-lbl">MÃ PHÒNG</span>
            <strong id="room-code-value">${escapeHtml(opts.room.roomCode)}</strong>
            <button id="t8-btn-copy-code" class="t8-copy-btn" title="Sao chép mã phòng">📋</button>
          </div>
          <div id="online-ping-badge" class="${opts.pingBadge.cls}">${opts.pingBadge.label}</div>
        </div>
      `
        : `
        <div class="t8-header-group">
          <button id="t8-btn-back" class="t8-hdr-btn">← QUAY LẠI</button>
          <div class="t8-picker-pill" id="t8-picker-pill">
            <button class="t8-pick-tab active" id="t8-tab-p1" data-pick-slot="0">P1</button>
            <button class="t8-pick-tab" id="t8-tab-p2" data-pick-slot="1">${opts.mode === 'VS_P2' ? 'P2' : 'CPU'}</button>
          </div>
        </div>
      `;

    const rightHeaderHtml =
      opts.variant === 'ONLINE_ROOM'
        ? `
        <div class="t8-header-group t8-header-right">
          <button id="t8-btn-stage" class="t8-hdr-btn" title="Chọn sân đấu & thể thức">
            🏟 <span id="t8-stage-short">${escapeHtml(currentArena.name)}</span> • <span id="t8-rounds-short">${roundsLabel}</span>
          </button>
          <button id="t8-btn-info" class="t8-hdr-btn">ℹ CHIÊU</button>
          <button id="btn-online-ready" class="t8-ready-btn">⚔ SẴN SÀNG!</button>
        </div>
      `
        : `
        <div class="t8-header-group t8-header-right">
          <div class="t8-mode-toggle" id="t8-mode-toggle">
            <button class="t8-mode-btn ${opts.mode !== 'VS_P2' ? 'active' : ''}" data-t8-mode="VS_AI">1P vs CPU</button>
            <button class="t8-mode-btn ${opts.mode === 'VS_P2' ? 'active' : ''}" data-t8-mode="VS_P2">2P ĐỐI KHÁNG</button>
          </div>
          <button id="t8-btn-stage" class="t8-hdr-btn" title="Chọn sàn đấu & thể thức">
            🏟 <span id="t8-stage-short">${escapeHtml(currentArena.name)}</span>
          </button>
          <button id="t8-btn-info" class="t8-hdr-btn">ℹ CHIÊU THỨC</button>
        </div>
      `;

    // Build all 38 playable tiles + 5 coming-soon tiles + 1 tall 2-row "?" center tile
    const tilesHtml: string[] = [];

    for (const meta of CHARACTER_SELECT_CONFIG) {
      const char = ROSTER_MAP[meta.character_id];
      if (!char) continue;
      const cat = CATEGORY_MAP[meta.category];
      const bossCls = meta.is_center_boss ? 'is-boss' : '';
      tilesHtml.push(`
        <button
          class="t8-tile ${bossCls}"
          data-char-id="${meta.character_id}"
          data-category="${meta.category}"
          data-row="${meta.grid_slot.row}"
          data-col="${meta.grid_slot.col}"
          style="grid-row:${meta.grid_slot.row};grid-column:${meta.grid_slot.col};--cat-start:${cat.gradStart};--cat-end:${cat.gradEnd};"
          title="${escapeHtml(char.name)} — ${escapeHtml(meta.skills_preview.passive)}"
        >
          <div class="t8-tile-bg"></div>
          <img
            class="t8-tile-img"
            src="${getCharacterPortraitUrl(char)}"
            alt="${escapeHtml(char.name)}"
            style="object-position:${meta.assets.portrait_crop_pos}"
            draggable="false"
          />
          <div class="t8-tile-vignette"></div>
          ${meta.is_center_boss ? '<span class="t8-boss-crown" aria-hidden="true">👑</span>' : ''}
          <span class="t8-tile-name">${escapeHtml(char.name)}</span>
          <div class="t8-cursor-ring"></div>
          <span class="t8-badge-p1">P1</span>
          <span class="t8-badge-p2">${opts.variant === 'ONLINE_ROOM' || opts.mode === 'VS_P2' ? 'P2' : 'CPU'}</span>
        </button>
      `);
    }

    for (const cs of COMING_SOON_SLOTS) {
      const cat = CATEGORY_MAP[cs.category];
      tilesHtml.push(`
        <button
          class="t8-tile is-coming-soon"
          data-coming-soon="${cs.slot_id}"
          data-category="${cs.category}"
          data-row="${cs.grid_slot.row}"
          data-col="${cs.grid_slot.col}"
          style="grid-row:${cs.grid_slot.row};grid-column:${cs.grid_slot.col};--cat-start:${cat.gradStart};--cat-end:${cat.gradEnd};"
          title="${escapeHtml(cs.tooltip)}"
        >
          <div class="t8-tile-bg"></div>
          <div class="t8-silhouette" aria-hidden="true"></div>
          <span class="t8-new-tag">${cs.label}</span>
        </button>
      `);
    }

    // Tall 2-row Center Spine "?" RANDOM tile
    tilesHtml.push(`
      <button
        id="t8-tile-random"
        class="t8-tile t8-random-tile"
        data-random="1"
        data-row="2"
        data-col="${CENTER_COL}"
        style="grid-row:2 / span 2;grid-column:${CENTER_COL};"
        title="Chọn ngẫu nhiên tướng (Roulette)"
      >
        <div class="t8-random-glow"></div>
        <span class="t8-random-q">?</span>
        <span class="t8-random-sub">RANDOM</span>
        <div class="t8-cursor-ring"></div>
        <span class="t8-badge-p1">P1</span>
        <span class="t8-badge-p2">${opts.variant === 'ONLINE_ROOM' || opts.mode === 'VS_P2' ? 'P2' : 'CPU'}</span>
      </button>
    `);

    const legendHtml = ROSTER_CATEGORIES.map(
      (cat) => `
        <button
          class="t8-legend-item"
          data-legend-cat="${cat.id}"
          style="--cat-start:${cat.gradStart};--cat-end:${cat.gradEnd};--cat-accent:${cat.accentColor};"
          title="Chạm để lọc nổi bật nhóm ${cat.labelVi}"
        >
          <span class="t8-legend-swatch"></span>
          <span class="t8-legend-text">
            <strong>${cat.labelEn}</strong>
            <small>${cat.labelVi}</small>
          </span>
        </button>
      `
    ).join('');

    this.host.innerHTML = `
      <div class="t8-select-screen" id="t8-select-screen">
        <!-- LAYER 0: Cinematic Dark Backdrop + Dual Smoky Crimson Glows + 60 FPS Embers -->
        <div class="t8-backdrop">
          <div class="t8-smoke-glow t8-glow-p1"></div>
          <div class="t8-smoke-glow t8-glow-p2"></div>
          <canvas id="t8-ember-canvas" class="t8-ember-canvas" width="1280" height="720"></canvas>
          <div class="t8-vignette"></div>
        </div>

        <!-- LAYER 1: Top Header (~9% height) -->
        <header class="t8-top-header">
          ${leftHeaderHtml}
          <div class="t8-center-logo">
            <span class="t8-logo-main">TOÁN CHIẾN</span><span class="t8-logo-accent">2D</span>
            <span class="t8-logo-sub" id="t8-logo-sub">
              ${opts.variant === 'ONLINE_ROOM' ? 'ONLINE PvP • CHỌN CHIẾN BINH' : `CHỌN ĐẤU SĨ • ${CHARACTER_SELECT_CONFIG.length} TƯỚNG`}
            </span>
          </div>
          ${rightHeaderHtml}
        </header>

        <!-- LAYER 2: Symmetrical P1 vs P2 Hero Showcase (Extends cleanly behind top of grid) -->
        <section class="t8-hero-showcase">
          <!-- Left Hero (P1) -->
          <div class="t8-hero-side t8-hero-p1" id="t8-hero-p1">
            <div class="t8-hero-stage" id="t8-stage-p1">
              <img class="t8-hero-sprite" id="t8-sprite-p1" src="" alt="" draggable="false" />
            </div>
            <div class="t8-hero-flash" id="t8-flash-p1"></div>
            <div class="t8-ready-stamp" id="t8-ready-p1">READY</div>
            <div class="t8-nameplate t8-nameplate-p1" id="t8-nameplate-p1">
              <div class="t8-side-kicker" id="t8-kicker-p1">PLAYER 1</div>
              <div class="t8-char-name" id="t8-name-p1"></div>
              <div class="t8-skill-line" id="t8-skills-p1"></div>
              <div class="t8-nameplate-actions" id="t8-actions-p1"></div>
            </div>
          </div>

          <!-- Center VS Divider Emblem -->
          <div class="t8-vs-emblem" aria-hidden="true">
            <div class="t8-vs-text">VS</div>
            <div class="t8-flow-hint" id="t8-flow-hint"></div>
          </div>

          <!-- Right Hero (P2 / CPU) -->
          <div class="t8-hero-side t8-hero-p2" id="t8-hero-p2">
            <div class="t8-hero-stage" id="t8-stage-p2">
              <img class="t8-hero-sprite" id="t8-sprite-p2" src="" alt="" draggable="false" />
            </div>
            <div class="t8-hero-waiting" id="t8-waiting-p2" style="display:none">
              <div class="t8-wait-icon">⚔</div>
              <div class="t8-wait-title">ĐANG CHỜ ĐỐI THỦ VÀO PHÒNG</div>
              <div class="t8-wait-code" id="t8-wait-code"></div>
            </div>
            <div class="t8-hero-flash" id="t8-flash-p2"></div>
            <div class="t8-ready-stamp" id="t8-ready-p2">READY</div>
            <div class="t8-nameplate t8-nameplate-p2" id="t8-nameplate-p2">
              <div class="t8-side-kicker" id="t8-kicker-p2">CPU</div>
              <div class="t8-char-name" id="t8-name-p2"></div>
              <div class="t8-skill-line" id="t8-skills-p2"></div>
              <div class="t8-nameplate-actions" id="t8-actions-p2"></div>
            </div>
          </div>
        </section>

        <!-- LAYER 3: 15×3 Symmetrical Split-Wing Roster Grid + Bottom 4-Color Legend Bar -->
        <section class="t8-bottom-dock">
          <div class="t8-roster-grid" id="t8-roster-grid">
            ${tilesHtml.join('')}
          </div>
          <footer class="t8-legend-bar" id="t8-legend-bar">
            ${legendHtml}
          </footer>
        </section>

        <!-- Subtle Toast Feedback (Coming Soon / Copy / Error) -->
        <div class="t8-toast" id="t8-toast"></div>

        <!-- STEP 2: Tekken 8 Stage & Match Options Overlay (8 Arenas 4×2 + Bo1/Bo3/Bo5 + AI Diff) -->
        <div class="t8-modal-backdrop" id="t8-stage-modal">
          <div class="t8-stage-panel" id="t8-stage-panel"></div>
        </div>

        <!-- Fighter Skills & Stats Quick Info Modal -->
        <div class="t8-modal-backdrop" id="t8-info-modal">
          <div class="t8-info-panel" id="t8-info-panel"></div>
        </div>
      </div>
    `;

    this.rootEl = this.host.querySelector('#t8-select-screen') as HTMLElement;
    this.wireEvents();
    this.initEmberCanvas();

    // Render initial Showcase, Cursors & Status cleanly
    this.updateShowcase(0, false);
    this.updateShowcase(1, false);
    this.updateGridCursors();
    this.updateFlowHints();
    if (opts.variant === 'ONLINE_ROOM') {
      this.updateOnlineHeaderAndStatus();
      if (opts.onlineError) this.showToast(`⚠ ${opts.onlineError}`);
    }
  }

  private wireEvents(): void {
    if (!this.rootEl) return;

    this.rootEl.querySelector('#t8-btn-back')?.addEventListener('click', () => {
      this.opts.onPlaySfx('ui_click');
      if (this.opts.variant === 'OFFLINE') {
        this.opts.onBack();
      } else {
        this.opts.onLeaveRoom();
      }
    });

    this.rootEl.querySelector('#t8-btn-copy-code')?.addEventListener('click', () => {
      if (this.opts.variant !== 'ONLINE_ROOM') return;
      this.opts.onPlaySfx('ui_click');
      navigator.clipboard?.writeText(this.opts.room.roomCode).catch(() => {});
      this.showToast(`✅ Đã sao chép mã phòng: ${this.opts.room.roomCode}`);
    });

    // Offline P1/P2 active picker switcher
    this.rootEl.querySelectorAll<HTMLElement>('[data-pick-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.opts.variant !== 'OFFLINE' || this.rouletteRunning) return;
        this.opts.onPlaySfx('ui_click');
        const slot = Number(btn.dataset.pickSlot) as 0 | 1;
        this.activePicker = slot;
        if (slot === 0 && this.p1Locked) this.p1Locked = false;
        if (slot === 1 && this.p2Locked) this.p2Locked = false;
        this.updateShowcase(slot, false);
        this.updateGridCursors();
        this.updateFlowHints();
      });
    });

    // Offline Mode Quick Toggle (1P vs CPU / 2P ĐỐI KHÁNG)
    this.rootEl.querySelectorAll<HTMLElement>('[data-t8-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.opts.variant !== 'OFFLINE') return;
        this.opts.onPlaySfx('ui_click');
        const nextMode = btn.dataset.t8Mode as GameMode;
        this.opts.mode = nextMode;
        this.opts.onModeChange(nextMode);
        this.rootEl?.querySelectorAll<HTMLElement>('[data-t8-mode]').forEach((b) => {
          b.classList.toggle('active', b.dataset.t8Mode === nextMode);
        });
        const tabP2 = this.rootEl?.querySelector('#t8-tab-p2');
        if (tabP2) tabP2.textContent = nextMode === 'VS_P2' ? 'P2' : 'CPU';
        this.rootEl?.querySelectorAll('.t8-badge-p2').forEach((el) => {
          el.textContent = nextMode === 'VS_P2' ? 'P2' : 'CPU';
        });
        this.updateShowcase(1, false);
        this.updateFlowHints();
      });
    });

    // Stage Select Header button
    this.rootEl.querySelector('#t8-btn-stage')?.addEventListener('click', () => {
      this.opts.onPlaySfx('ui_click');
      this.openStageOverlay();
    });

    // Fighter Info Modal button
    this.rootEl.querySelector('#t8-btn-info')?.addEventListener('click', () => {
      this.opts.onPlaySfx('ui_click');
      this.openInfoModal();
    });

    // Online Ready toggle button
    this.rootEl.querySelector('#btn-online-ready')?.addEventListener('click', () => {
      if (this.opts.variant !== 'ONLINE_ROOM') return;
      const mySlot = this.opts.room.yourSlot;
      const currentlyReady = Boolean(this.opts.room.players[mySlot]?.ready);
      this.opts.onPlaySfx(currentlyReady ? 'ui_click' : 'gong');
      this.opts.onUpdateLoadout({ ready: !currentlyReady });
    });

    // Portrait tiles click
    this.rootEl.querySelectorAll<HTMLElement>('[data-char-id]').forEach((tile) => {
      tile.addEventListener('click', () => {
        const cid = tile.dataset.charId!;
        this.handleTileClick(cid);
      });
    });

    // Coming Soon ("NEW") tiles click
    this.rootEl.querySelectorAll<HTMLElement>('[data-coming-soon]').forEach((tile) => {
      tile.addEventListener('click', () => {
        this.opts.onPlaySfx('ui_click');
        const tip = tile.getAttribute('title') || 'Tướng mới — Sắp ra mắt!';
        this.showToast(`🔒 ${tip}`);
      });
    });

    // Center 2-row "?" Random Roulette tile
    this.rootEl.querySelector('#t8-tile-random')?.addEventListener('click', () => {
      this.triggerRandomRoulette(this.activePicker);
    });

    // Bottom 4-Color Legend Bar interactive filter
    this.rootEl.querySelectorAll<HTMLElement>('[data-legend-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.opts.onPlaySfx('ui_click');
        const cat = btn.dataset.legendCat as RosterCategoryId;
        this.activeLegendFilter = this.activeLegendFilter === cat ? null : cat;
        this.applyLegendFilter();
      });
    });

    // Clicking outside modals closes them
    this.rootEl.querySelector('#t8-info-modal')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) this.closeInfoModal();
    });
    this.rootEl.querySelector('#t8-stage-modal')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) this.closeStageOverlay();
    });
  }

  private handleTileClick(charId: string): void {
    if (this.rouletteRunning) return;

    if (this.opts.variant === 'ONLINE_ROOM') {
      const slot = this.opts.room.yourSlot;
      this.cursorOnRandom[slot] = false;
      this.opts.onPlaySfx('ui_click');
      if (slot === 0) this.p1CharId = charId;
      else this.p2CharId = charId;
      this.opts.onUpdateLoadout({ charId });
      this.updateShowcase(slot, true);
      this.updateGridCursors();
      return;
    }

    // Offline Mode: Tap once to preview, tap same tile again to LOCK IN!
    const slot = this.activePicker;
    this.cursorOnRandom[slot] = false;
    const currentId = slot === 0 ? this.p1CharId : this.p2CharId;
    const isLocked = slot === 0 ? this.p1Locked : this.p2Locked;

    if (!isLocked && currentId === charId) {
      this.confirmSlot(slot);
      return;
    }

    this.opts.onPlaySfx('ui_click');
    if (slot === 0) {
      this.p1CharId = charId;
      this.p1Locked = false;
    } else {
      this.p2CharId = charId;
      this.p2Locked = false;
    }
    this.opts.onCharsChange(this.p1CharId, this.p2CharId);
    this.updateShowcase(slot, true);
    this.updateGridCursors();
    this.updateFlowHints();
  }

  private confirmSlot(slot: 0 | 1): void {
    if (this.rouletteRunning) return;

    if (this.opts.variant === 'ONLINE_ROOM') {
      if (slot !== this.opts.room.yourSlot) return;
      const ready = Boolean(this.opts.room.players[slot]?.ready);
      this.opts.onPlaySfx(ready ? 'ui_click' : 'gong');
      this.opts.onUpdateLoadout({ ready: !ready });
      return;
    }

    this.opts.onPlaySfx('gong');
    if (slot === 0) {
      this.p1Locked = true;
    } else {
      this.p2Locked = true;
    }
    this.triggerLockFlash(slot);
    this.updateShowcase(slot, false);
    this.updateGridCursors();

    if (this.p1Locked && !this.p2Locked) {
      this.activePicker = 1;
      this.updateFlowHints();
      return;
    }

    if (!this.p1Locked && this.p2Locked) {
      this.activePicker = 0;
      this.updateFlowHints();
      return;
    }

    // BOTH P1 & P2 LOCKED -> Step 2: Cinematic Stage & Match Options Select!
    this.updateFlowHints();
    const tid = window.setTimeout(() => {
      if (this.p1Locked && this.p2Locked) {
        this.openStageOverlay();
      }
    }, 260);
    this.rouletteTimerIds.push(tid);
  }

  private unlockSlot(slot: 0 | 1): void {
    if (this.opts.variant === 'ONLINE_ROOM') {
      if (slot === this.opts.room.yourSlot && this.opts.room.players[slot]?.ready) {
        this.opts.onPlaySfx('ui_click');
        this.opts.onUpdateLoadout({ ready: false });
      }
      return;
    }
    this.opts.onPlaySfx('ui_click');
    if (slot === 0) this.p1Locked = false;
    else this.p2Locked = false;
    this.activePicker = slot;
    this.updateShowcase(slot, false);
    this.updateGridCursors();
    this.updateFlowHints();
  }

  /**
   * 0.8s Roulette animation across 12 valid playable characters when clicking "?" Random!
   */
  private triggerRandomRoulette(slot: 0 | 1): void {
    if (this.rouletteRunning) return;
    if (this.opts.variant === 'ONLINE_ROOM' && slot !== this.opts.room.yourSlot) return;

    const pool = CHARACTER_SELECT_CONFIG.filter(
      (m) => !m.is_locked && (!this.activeLegendFilter || m.category === this.activeLegendFilter)
    );
    if (pool.length === 0) return;

    this.rouletteRunning = true;
    this.cursorOnRandom[slot] = false;
    if (slot === 0) this.p1Locked = false;
    else this.p2Locked = false;

    const steps = 12;
    const delays = [40, 45, 50, 55, 62, 70, 80, 92, 108, 128, 152, 180];
    let elapsed = 0;
    let lastPicked = '';

    for (let i = 0; i < steps; i++) {
      elapsed += delays[i] ?? 100;
      const isFinal = i === steps - 1;
      const tid = window.setTimeout(() => {
        let pick = pool[Math.floor(Math.random() * pool.length)];
        if (pool.length > 1 && pick.character_id === lastPicked) {
          pick = pool[(pool.indexOf(pick) + 1) % pool.length];
        }
        lastPicked = pick.character_id;

        if (slot === 0) this.p1CharId = pick.character_id;
        else this.p2CharId = pick.character_id;

        this.opts.onPlaySfx(isFinal ? 'gong' : 'ui_click');
        this.updateShowcase(slot, true);
        this.updateGridCursors();

        if (isFinal) {
          this.rouletteRunning = false;
          if (this.opts.variant === 'OFFLINE') {
            this.opts.onCharsChange(this.p1CharId, this.p2CharId);
            this.confirmSlot(slot);
          } else {
            this.opts.onUpdateLoadout({ charId: pick.character_id });
            this.triggerLockFlash(slot);
          }
        }
      }, elapsed);
      this.rouletteTimerIds.push(tid);
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const targetTag = (e.target as HTMLElement | null)?.tagName;
    if (targetTag === 'INPUT' || targetTag === 'TEXTAREA') return;

    // Close modals with Escape
    if (e.code === 'Escape') {
      if (this.infoModalOpen) {
        this.closeInfoModal();
        e.preventDefault();
        return;
      }
      if (this.stageOverlayOpen) {
        this.closeStageOverlay();
        e.preventDefault();
        return;
      }
    }

    if (this.stageOverlayOpen) {
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        if (this.opts.variant === 'OFFLINE') {
          this.opts.onPlaySfx('gong');
          this.opts.onLaunchBattle();
        } else {
          this.closeStageOverlay();
        }
      }
      return;
    }

    if (this.infoModalOpen || this.rouletteRunning) return;

    const is2P = this.opts.variant === 'OFFLINE' && this.opts.mode === 'VS_P2';
    const myOnlineSlot: 0 | 1 = this.opts.variant === 'ONLINE_ROOM' ? this.opts.room.yourSlot : 0;

    // P1 keys: W/A/S/D + F/Space (confirm) + G (cancel)
    // In 1P vs CPU or Online Room, Arrow keys & Enter also control the active picker for effortless desktop play!
    if (e.code === 'KeyW') {
      e.preventDefault();
      this.moveCursor(is2P ? 0 : this.opts.variant === 'ONLINE_ROOM' ? myOnlineSlot : this.activePicker, -1, 0);
    } else if (e.code === 'KeyS') {
      e.preventDefault();
      this.moveCursor(is2P ? 0 : this.opts.variant === 'ONLINE_ROOM' ? myOnlineSlot : this.activePicker, 1, 0);
    } else if (e.code === 'KeyA') {
      e.preventDefault();
      this.moveCursor(is2P ? 0 : this.opts.variant === 'ONLINE_ROOM' ? myOnlineSlot : this.activePicker, 0, -1);
    } else if (e.code === 'KeyD') {
      e.preventDefault();
      this.moveCursor(is2P ? 0 : this.opts.variant === 'ONLINE_ROOM' ? myOnlineSlot : this.activePicker, 0, 1);
    } else if (e.code === 'KeyF' || e.code === 'Space') {
      e.preventDefault();
      const slot = is2P ? 0 : this.opts.variant === 'ONLINE_ROOM' ? myOnlineSlot : this.activePicker;
      if (this.cursorOnRandom[slot]) this.triggerRandomRoulette(slot);
      else this.confirmSlot(slot);
    } else if (e.code === 'KeyG') {
      e.preventDefault();
      const slot = is2P ? 0 : this.opts.variant === 'ONLINE_ROOM' ? myOnlineSlot : this.activePicker;
      this.unlockSlot(slot);
    } else if (e.code === 'ArrowUp') {
      e.preventDefault();
      this.moveCursor(is2P ? 1 : this.opts.variant === 'ONLINE_ROOM' ? myOnlineSlot : this.activePicker, -1, 0);
    } else if (e.code === 'ArrowDown') {
      e.preventDefault();
      this.moveCursor(is2P ? 1 : this.opts.variant === 'ONLINE_ROOM' ? myOnlineSlot : this.activePicker, 1, 0);
    } else if (e.code === 'ArrowLeft') {
      e.preventDefault();
      this.moveCursor(is2P ? 1 : this.opts.variant === 'ONLINE_ROOM' ? myOnlineSlot : this.activePicker, 0, -1);
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      this.moveCursor(is2P ? 1 : this.opts.variant === 'ONLINE_ROOM' ? myOnlineSlot : this.activePicker, 0, 1);
    } else if (e.code === 'Enter') {
      e.preventDefault();
      const slot = is2P ? 1 : this.opts.variant === 'ONLINE_ROOM' ? myOnlineSlot : this.activePicker;
      if (this.cursorOnRandom[slot]) this.triggerRandomRoulette(slot);
      else this.confirmSlot(slot);
    } else if (e.code === 'Backspace') {
      e.preventDefault();
      const slot = is2P ? 1 : this.opts.variant === 'ONLINE_ROOM' ? myOnlineSlot : this.activePicker;
      this.unlockSlot(slot);
    }
  }

  private moveCursor(slot: 0 | 1, dRow: number, dCol: number): void {
    const isLocked = slot === 0 ? this.p1Locked : this.p2Locked;
    if (isLocked && this.opts.variant === 'OFFLINE') return;

    let rowIdx = 0;
    let colIdx = 0;

    if (this.cursorOnRandom[slot]) {
      rowIdx = dRow < 0 ? 1 : 2;
      colIdx = CENTER_COL - 1;
    } else {
      const cid = slot === 0 ? this.p1CharId : this.p2CharId;
      const meta = CHARACTER_SELECT_MAP[cid];
      if (meta) {
        rowIdx = meta.grid_slot.row - 1;
        colIdx = meta.grid_slot.col - 1;
      }
    }

    // Step through matrix wrapping smoothly across rows/cols, skipping Coming Soon slots
    for (let attempt = 0; attempt < GRID_COLS * GRID_ROWS; attempt++) {
      rowIdx = (rowIdx + dRow + GRID_ROWS) % GRID_ROWS;
      colIdx = (colIdx + dCol + GRID_COLS) % GRID_COLS;
      const cell = this.gridMatrix[rowIdx]?.[colIdx];
      if (!cell || cell.kind === 'coming_soon') continue;

      // Avoid staying stuck between top & bottom halves of the tall 2-row "?" tile on vertical move
      if (this.cursorOnRandom[slot] && cell.kind === 'random' && dRow !== 0) {
        continue;
      }

      this.opts.onPlaySfx('ui_click');
      if (cell.kind === 'random') {
        this.cursorOnRandom[slot] = true;
        this.updateGridCursors();
        return;
      }

      this.cursorOnRandom[slot] = false;
      if (slot === 0) this.p1CharId = cell.charId;
      else this.p2CharId = cell.charId;

      if (this.opts.variant === 'OFFLINE') {
        this.opts.onCharsChange(this.p1CharId, this.p2CharId);
      } else if (slot === this.opts.room.yourSlot) {
        this.opts.onUpdateLoadout({ charId: cell.charId });
      }
      this.updateShowcase(slot, true);
      this.updateGridCursors();
      this.updateFlowHints();
      return;
    }
  }

  private updateShowcase(slot: 0 | 1, animateSlide: boolean): void {
    if (!this.rootEl) return;
    const opts = this.opts;
    const sideKey = slot === 0 ? 'p1' : 'p2';
    const charId = slot === 0 ? this.p1CharId : this.p2CharId;
    const locked = slot === 0 ? this.p1Locked : this.p2Locked;

    const sideEl = this.rootEl.querySelector(`#t8-hero-${sideKey}`) as HTMLElement | null;
    const stageEl = this.rootEl.querySelector(`#t8-stage-${sideKey}`) as HTMLElement | null;
    const imgEl = this.rootEl.querySelector(`#t8-sprite-${sideKey}`) as HTMLImageElement | null;
    const waitEl = this.rootEl.querySelector('#t8-waiting-p2') as HTMLElement | null;
    const waitCodeEl = this.rootEl.querySelector('#t8-wait-code') as HTMLElement | null;
    const nameplateEl = this.rootEl.querySelector(`#t8-nameplate-${sideKey}`) as HTMLElement | null;
    const kickerEl = this.rootEl.querySelector(`#t8-kicker-${sideKey}`) as HTMLElement | null;
    const nameEl = this.rootEl.querySelector(`#t8-name-${sideKey}`) as HTMLElement | null;
    const skillsEl = this.rootEl.querySelector(`#t8-skills-${sideKey}`) as HTMLElement | null;
    const actionsEl = this.rootEl.querySelector(`#t8-actions-${sideKey}`) as HTMLElement | null;
    const readyStamp = this.rootEl.querySelector(`#t8-ready-${sideKey}`) as HTMLElement | null;

    // Online Room: waiting for Opponent P2 to join
    if (opts.variant === 'ONLINE_ROOM' && slot === 1 && !opts.room.players[1]) {
      if (stageEl) stageEl.style.display = 'none';
      if (nameplateEl) nameplateEl.style.display = 'none';
      if (readyStamp) readyStamp.classList.remove('visible');
      if (waitEl) waitEl.style.display = 'flex';
      if (waitCodeEl) waitCodeEl.textContent = opts.room.roomCode;
      sideEl?.classList.remove('is-locked');
      return;
    }

    if (stageEl) stageEl.style.display = '';
    if (nameplateEl) nameplateEl.style.display = '';
    if (waitEl) waitEl.style.display = 'none';

    const char = ROSTER_MAP[charId];
    const meta = CHARACTER_SELECT_MAP[charId];
    if (!char || !meta || !imgEl) return;

    const changed = this.lastShowcaseIds[slot] !== charId;
    this.lastShowcaseIds[slot] = charId;

    if (changed || !imgEl.src) {
      imgEl.src = getCharacterSpriteUrl(char);
      imgEl.alt = char.name;
    }

    // Apply intelligent quadruped / compact character framing so pets & Pikachu sit cleanly at eye level!
    const flipX = slot === 1 ? -1 : 1;
    imgEl.style.setProperty('--hero-flip', String(flipX));
    imgEl.style.setProperty('--hero-scale', String(meta.assets.showcase_scale));
    imgEl.style.setProperty('--hero-offset-y', `${meta.assets.showcase_offset_y}px`);
    imgEl.classList.toggle('is-quadruped', Boolean(char.isQuadruped));

    if (animateSlide && changed && stageEl && nameplateEl) {
      stageEl.classList.remove('slide-in');
      nameplateEl.classList.remove('name-slide-in');
      void stageEl.offsetWidth;
      stageEl.classList.add('slide-in');
      nameplateEl.classList.add('name-slide-in');
    }

    sideEl?.classList.toggle('is-locked', locked);
    sideEl?.classList.toggle(
      'is-active-pick',
      opts.variant === 'OFFLINE' && this.activePicker === slot && !locked
    );
    readyStamp?.classList.toggle('visible', locked);

    if (kickerEl) {
      if (opts.variant === 'ONLINE_ROOM') {
        const player = opts.room.players[slot];
        const isYou = opts.room.yourSlot === slot;
        const prefix = slot === 0 ? '👑 P1' : '⚔ P2';
        kickerEl.textContent = player
          ? `${prefix} • ${player.name}${isYou ? ' (BẠN)' : ''} • ${player.rttMs} ms`
          : prefix;
      } else {
        kickerEl.textContent =
          slot === 0
            ? 'PLAYER 1 • PHÍM WASD'
            : opts.mode === 'VS_P2'
            ? 'PLAYER 2 • MŨI TÊN'
            : opts.mode === 'TRAINING'
            ? 'ĐỐI THỦ TẬP LUYỆN'
            : 'CPU ĐỐI THỦ';
      }
    }

    if (nameEl) nameEl.textContent = meta.display_name;
    if (skillsEl) {
      skillsEl.textContent = `${meta.skills_preview.passive}  •  ${meta.skills_preview.tier1}  •  ${meta.skills_preview.tier2}`;
    }

    if (actionsEl) {
      if (opts.variant === 'ONLINE_ROOM') {
        actionsEl.innerHTML = '';
      } else if (locked) {
        actionsEl.innerHTML = `<button class="t8-mini-action unlock" data-unlock-slot="${slot}">↺ ĐỔI TƯỚNG</button>`;
        actionsEl.querySelector('[data-unlock-slot]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          this.unlockSlot(slot);
        });
      } else if (this.activePicker === slot || opts.mode === 'VS_P2') {
        const label = slot === 0 ? '✓ CHỐT P1' : opts.mode === 'VS_P2' ? '✓ CHỐT P2' : '✓ CHỐT CPU';
        actionsEl.innerHTML = `<button class="t8-mini-action confirm ${sideKey}" data-confirm-slot="${slot}">${label}</button>`;
        actionsEl.querySelector('[data-confirm-slot]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          this.confirmSlot(slot);
        });
      } else {
        actionsEl.innerHTML = '';
      }
    }
  }

  private updateGridCursors(): void {
    if (!this.rootEl) return;
    const opts = this.opts;
    const hasP2 = opts.variant === 'OFFLINE' || Boolean(opts.room.players[1]);

    this.rootEl.querySelectorAll<HTMLElement>('.t8-tile').forEach((tile) => {
      const cid = tile.dataset.charId;
      const isRand = tile.dataset.random === '1';

      const onP1 = isRand
        ? this.cursorOnRandom[0]
        : Boolean(cid && !this.cursorOnRandom[0] && cid === this.p1CharId);
      const onP2 = hasP2
        ? isRand
          ? this.cursorOnRandom[1]
          : Boolean(cid && !this.cursorOnRandom[1] && cid === this.p2CharId)
        : false;

      tile.classList.toggle('cur-p1', onP1 && !onP2);
      tile.classList.toggle('cur-p2', onP2 && !onP1);
      tile.classList.toggle('cur-both', onP1 && onP2);
      tile.classList.toggle('locked-p1', onP1 && this.p1Locked);
      tile.classList.toggle('locked-p2', onP2 && this.p2Locked);
    });
  }

  private applyLegendFilter(): void {
    if (!this.rootEl) return;
    const filter = this.activeLegendFilter;

    this.rootEl.querySelectorAll<HTMLElement>('[data-legend-cat]').forEach((btn) => {
      const cat = btn.dataset.legendCat as RosterCategoryId;
      btn.classList.toggle('active', filter === cat);
      btn.classList.toggle('dimmed', filter !== null && filter !== cat);
    });

    this.rootEl.querySelectorAll<HTMLElement>('.t8-tile[data-category]').forEach((tile) => {
      const cat = tile.dataset.category as RosterCategoryId;
      tile.classList.toggle('legend-dim', filter !== null && cat !== filter);
      tile.classList.toggle('legend-lit', filter !== null && cat === filter);
    });
  }

  private updateFlowHints(): void {
    if (!this.rootEl || this.opts.variant !== 'OFFLINE') return;
    const hint = this.rootEl.querySelector('#t8-flow-hint') as HTMLElement | null;
    const tabP1 = this.rootEl.querySelector('#t8-tab-p1');
    const tabP2 = this.rootEl.querySelector('#t8-tab-p2');
    tabP1?.classList.toggle('active', this.activePicker === 0);
    tabP2?.classList.toggle('active', this.activePicker === 1);

    if (hint) {
      if (this.p1Locked && this.p2Locked) {
        hint.textContent = 'CHỌN SÀN ĐẤU!';
      } else if (!this.p1Locked && this.activePicker === 0) {
        hint.textContent = 'CHẠM 2 LẦN ĐỂ CHỐT P1';
      } else {
        hint.textContent = this.opts.mode === 'VS_P2' ? 'CHẠM 2 LẦN ĐỂ CHỐT P2' : 'CHỌN ĐỐI THỦ CPU / ?';
      }
    }
  }

  private updateOnlineHeaderAndStatus(): void {
    if (this.opts.variant !== 'ONLINE_ROOM' || !this.rootEl) return;
    const room = this.opts.room;
    const mySlot = room.yourSlot;
    const myReady = Boolean(room.players[mySlot]?.ready);
    const bothPresent = Boolean(room.players[0] && room.players[1]);

    const readyBtn = this.rootEl.querySelector('#btn-online-ready') as HTMLElement | null;
    if (readyBtn) {
      readyBtn.classList.toggle('is-ready', myReady);
      readyBtn.textContent = myReady
        ? '✕ HỦY SẴN SÀNG'
        : bothPresent
        ? '⚔ SẴN SÀNG!'
        : '✓ SẴN SÀNG CHỜ';
    }

    const arena = ARENA_MAP[room.arenaId] || ARENAS[0];
    const rShort = room.roundsToWin === 1 ? 'Bo1' : room.roundsToWin === 3 ? 'Bo5' : 'Bo3';
    const stageEl = this.rootEl.querySelector('#t8-stage-short');
    const roundsEl = this.rootEl.querySelector('#t8-rounds-short');
    if (stageEl) stageEl.textContent = arena.name;
    if (roundsEl) roundsEl.textContent = rShort;

    const hint = this.rootEl.querySelector('#t8-flow-hint') as HTMLElement | null;
    if (hint) {
      hint.textContent = !bothPresent
        ? 'CHỜ ĐỐI THỦ...'
        : room.players[0]?.ready && room.players[1]?.ready
        ? 'KHỞI TRẬN!'
        : 'BẤM SẴN SÀNG!';
    }
  }

  private triggerLockFlash(slot: 0 | 1): void {
    if (!this.rootEl) return;
    const flashEl = this.rootEl.querySelector(`#t8-flash-${slot === 0 ? 'p1' : 'p2'}`) as HTMLElement | null;
    if (flashEl) {
      flashEl.classList.remove('pop');
      void flashEl.offsetWidth;
      flashEl.classList.add('pop');
    }
    const charId = slot === 0 ? this.p1CharId : this.p2CharId;
    const tile = this.rootEl.querySelector(`.t8-tile[data-char-id="${charId}"]`) as HTMLElement | null;
    if (tile) {
      tile.classList.remove('tile-flash');
      void tile.offsetWidth;
      tile.classList.add('tile-flash');
    }
  }

  private showToast(text: string): void {
    if (!this.rootEl) return;
    const el = this.rootEl.querySelector('#t8-toast') as HTMLElement | null;
    if (!el) return;
    el.textContent = text;
    el.classList.add('visible');
    if (this.toastTimerId !== null) clearTimeout(this.toastTimerId);
    this.toastTimerId = window.setTimeout(() => {
      el.classList.remove('visible');
      this.toastTimerId = null;
    }, 2200);
  }

  // ===========================================================================
  // STEP 2: TEKKEN 8 STAGE SELECT & MATCH OPTIONS OVERLAY (8 ARENAS 4×2)
  // ===========================================================================
  private openStageOverlay(): void {
    this.stageOverlayOpen = true;
    this.renderStageOverlayContent();
    this.rootEl?.querySelector('#t8-stage-modal')?.classList.add('visible');
  }

  private closeStageOverlay(): void {
    this.stageOverlayOpen = false;
    this.rootEl?.querySelector('#t8-stage-modal')?.classList.remove('visible');
  }

  private renderStageOverlayContent(): void {
    if (!this.rootEl) return;
    const panel = this.rootEl.querySelector('#t8-stage-panel') as HTMLElement | null;
    if (!panel) return;

    const opts = this.opts;
    const isOnline = opts.variant === 'ONLINE_ROOM';
    const isHost = opts.variant === 'OFFLINE' || opts.room.yourSlot === 0;
    const selectedArenaId = opts.variant === 'ONLINE_ROOM' ? opts.room.arenaId : opts.arenaId;
    const roundsToWin = opts.variant === 'ONLINE_ROOM' ? opts.room.roundsToWin : opts.roundsToWin;
    const difficulty = opts.variant === 'ONLINE_ROOM' ? 'NORMAL' : opts.difficulty;
    const showAiDiff = opts.variant === 'OFFLINE' && opts.mode !== 'VS_P2';
    const p1 = ROSTER_MAP[this.p1CharId];
    const p2 = ROSTER_MAP[this.p2CharId];

    panel.innerHTML = `
      <div class="t8-stage-header">
        <button id="t8-stage-back" class="t8-hdr-btn">← ĐỔI TƯỚNG</button>
        <div class="t8-stage-title-wrap">
          <div class="t8-stage-kicker">BƯỚC 2 • THIẾT LẬP TRẬN ĐẤU</div>
          <h2 class="t8-stage-title">CHỌN SÀN ĐẤU (${ARENAS.length} ĐẤU TRƯỜNG)</h2>
        </div>
        <div class="t8-stage-matchup">
          <img src="${getCharacterPortraitUrl(p1)}" alt="${escapeHtml(p1.name)}" />
          <span>${escapeHtml(p1.name)}</span>
          <strong class="t8-vs-mini">VS</strong>
          <span>${escapeHtml(p2.name)}</span>
          <img src="${getCharacterPortraitUrl(p2)}" alt="${escapeHtml(p2.name)}" />
        </div>
      </div>

      <div class="t8-stage-grid">
        ${ARENAS.map(
          (a) => `
          <button
            class="t8-stage-card ${selectedArenaId === a.id ? 'selected' : ''} ${isHost ? '' : 'readonly'}"
            data-arena-id="${a.id}"
            style="background-image:url('${a.imagePath}')"
          >
            <div class="t8-stage-card-shade"></div>
            <div class="t8-stage-card-info">
              <div class="t8-stage-card-title">${escapeHtml(a.name)}</div>
              <div class="t8-stage-card-sub">${escapeHtml(a.subtitle)}</div>
            </div>
            ${selectedArenaId === a.id ? '<span class="t8-stage-check">✓ ĐÃ CHỌN</span>' : ''}
          </button>
        `
        ).join('')}
      </div>

      <div class="t8-stage-footer">
        <div class="t8-stage-opts">
          <div class="t8-opt-group">
            <span>Thể thức:</span>
            <button class="t8-opt-pill ${roundsToWin === 1 ? 'active' : ''}" data-rounds="1" ${isHost ? '' : 'disabled'}>Bo1</button>
            <button class="t8-opt-pill ${roundsToWin === 2 ? 'active' : ''}" data-rounds="2" ${isHost ? '' : 'disabled'}>Bo3</button>
            <button class="t8-opt-pill ${roundsToWin === 3 ? 'active' : ''}" data-rounds="3" ${isHost ? '' : 'disabled'}>Bo5</button>
          </div>
          ${
            showAiDiff
              ? `
            <div class="t8-opt-group">
              <span>Độ khó AI:</span>
              <button class="t8-opt-pill ${difficulty === 'EASY' ? 'active' : ''}" data-diff="EASY">Dễ</button>
              <button class="t8-opt-pill ${difficulty === 'NORMAL' ? 'active' : ''}" data-diff="NORMAL">Thường</button>
              <button class="t8-opt-pill ${difficulty === 'HARD' ? 'active' : ''}" data-diff="HARD">Khó</button>
            </div>
          `
              : isOnline && !isHost
              ? '<div class="t8-opt-note">Chỉ Chủ Phòng (P1) có quyền đổi Sân Đấu &amp; Thể thức.</div>'
              : ''
          }
        </div>

        ${
          isOnline
            ? '<button id="t8-stage-done" class="t8-launch-btn">✓ XONG &amp; QUAY LẠI PHÒNG</button>'
            : '<button id="btn-launch-battle" class="t8-launch-btn">⚔ VÀO TRẬN NGAY!</button>'
        }
      </div>
    `;

    panel.querySelector('#t8-stage-back')?.addEventListener('click', () => {
      this.opts.onPlaySfx('ui_click');
      if (this.opts.variant === 'OFFLINE') {
        this.p2Locked = false;
        this.activePicker = 1;
        this.updateShowcase(1, false);
        this.updateGridCursors();
        this.updateFlowHints();
      }
      this.closeStageOverlay();
    });

    if (isHost) {
      panel.querySelectorAll<HTMLElement>('[data-arena-id]').forEach((card) => {
        card.addEventListener('click', () => {
          this.opts.onPlaySfx('ui_click');
          const aid = card.dataset.arenaId as ArenaId;
          if (this.opts.variant === 'OFFLINE') {
            this.opts.arenaId = aid;
            this.opts.onArenaChange(aid);
          } else {
            this.opts.room.arenaId = aid;
            this.opts.onUpdateLoadout({ arenaId: aid });
          }
          const stageShort = this.rootEl?.querySelector('#t8-stage-short');
          if (stageShort) stageShort.textContent = ARENA_MAP[aid]?.name || aid;
          this.renderStageOverlayContent();
        });
      });

      panel.querySelectorAll<HTMLElement>('[data-rounds]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.opts.onPlaySfx('ui_click');
          const r = Number(btn.dataset.rounds);
          if (this.opts.variant === 'OFFLINE') {
            this.opts.roundsToWin = r;
            this.opts.onRoundsChange(r);
          } else {
            this.opts.room.roundsToWin = r;
            this.opts.onUpdateLoadout({ roundsToWin: r });
          }
          const rShort = this.rootEl?.querySelector('#t8-rounds-short');
          if (rShort) rShort.textContent = r === 1 ? 'Bo1' : r === 3 ? 'Bo5' : 'Bo3';
          this.renderStageOverlayContent();
        });
      });
    }

    if (this.opts.variant === 'OFFLINE') {
      panel.querySelectorAll<HTMLElement>('[data-diff]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (this.opts.variant !== 'OFFLINE') return;
          this.opts.onPlaySfx('ui_click');
          const d = btn.dataset.diff as Difficulty;
          this.opts.difficulty = d;
          this.opts.onDifficultyChange(d);
          this.renderStageOverlayContent();
        });
      });

      panel.querySelector('#btn-launch-battle')?.addEventListener('click', () => {
        if (this.opts.variant !== 'OFFLINE') return;
        this.opts.onPlaySfx('gong');
        this.opts.onLaunchBattle();
      });
    } else {
      panel.querySelector('#t8-stage-done')?.addEventListener('click', () => {
        this.opts.onPlaySfx('ui_click');
        this.closeStageOverlay();
      });
    }
  }

  // ===========================================================================
  // QUICK FIGHTER STATS & SKILLS INFO MODAL (ℹ CHIÊU THỨC)
  // ===========================================================================
  private openInfoModal(): void {
    this.infoModalOpen = true;
    this.renderInfoModalContent();
    this.rootEl?.querySelector('#t8-info-modal')?.classList.add('visible');
  }

  private closeInfoModal(): void {
    this.infoModalOpen = false;
    this.rootEl?.querySelector('#t8-info-modal')?.classList.remove('visible');
  }

  private renderInfoModalContent(): void {
    if (!this.rootEl) return;
    const panel = this.rootEl.querySelector('#t8-info-panel') as HTMLElement | null;
    if (!panel) return;

    const renderFighterDetail = (charId: string, sideLabel: string, sideCls: string) => {
      const char = ROSTER_MAP[charId];
      const meta = CHARACTER_SELECT_MAP[charId];
      if (!char || !meta) return '';
      const atkPct = Math.min(100, Math.max(25, Math.round(((char.stats.damageMult - 0.85) / 0.35) * 100)));
      const reachPct = Math.min(100, Math.max(25, Math.round(((char.stats.reach - 90) / 72) * 100)));
      const spdPct = Math.min(100, Math.max(25, Math.round(((char.stats.speed - 300) / 130) * 100)));
      const weapons = char.anchors
        .filter((a) => a.spritePath)
        .map(
          (a) =>
            `<img class="t8-info-weapon" src="${getWeaponSpriteUrl(a.spritePath!)}" alt="${escapeHtml(a.weaponName)}" title="${escapeHtml(a.weaponName)}" />`
        )
        .join('');

      return `
        <div class="t8-info-card ${sideCls}">
          <div class="t8-info-top">
            <img class="t8-info-portrait" src="${getCharacterPortraitUrl(char)}" alt="${escapeHtml(char.name)}" />
            <div>
              <div class="t8-info-slot">${sideLabel} • ${char.folder}</div>
              <h3>${escapeHtml(char.name)}</h3>
              <div class="t8-info-sub">${escapeHtml(char.title)}</div>
            </div>
            ${weapons ? `<div class="t8-info-weapons">${weapons}</div>` : ''}
          </div>
          <div class="t8-info-weapon-desc">⚔ ${escapeHtml(char.weaponDescription)}</div>
          <div class="stat-bars">
            <div class="stat-row"><span>Sát thương</span><div class="stat-track"><div class="stat-fill" style="width:${atkPct}%"></div></div><strong>${Math.round(char.stats.damageMult * 100)}</strong></div>
            <div class="stat-row"><span>Tầm đánh</span><div class="stat-track"><div class="stat-fill" style="width:${reachPct}%"></div></div><strong>${char.stats.reach}</strong></div>
            <div class="stat-row"><span>Tốc độ</span><div class="stat-track"><div class="stat-fill" style="width:${spdPct}%"></div></div><strong>${Math.round(char.stats.speed / 4)}</strong></div>
          </div>
          <div class="t8-info-skills">
            <div><b>Nội tại:</b> ${escapeHtml(meta.skills_preview.passive)}</div>
            <div><b>Chiêu 1 (25 SP • 8s):</b> ${escapeHtml(char.skills.t1Name)} (${char.stats.t1BaseDmg} DMG)</div>
            <div><b>Tuyệt kỹ (50 SP • 12s):</b> ${escapeHtml(char.skills.t2Name)} (${char.stats.t2BaseDmg} DMG)</div>
          </div>
        </div>
      `;
    };

    panel.innerHTML = `
      <div class="t8-stage-header">
        <div class="t8-stage-title-wrap" style="text-align:left">
          <div class="t8-stage-kicker">THÔNG SỐ CHIẾN ĐẤU &amp; BỘ CHIÊU THỨC</div>
          <h2 class="t8-stage-title">SO SÁNH ĐẤU SĨ</h2>
        </div>
        <button id="t8-info-close" class="t8-hdr-btn">✕ ĐÓNG</button>
      </div>
      <div class="t8-info-grid">
        ${renderFighterDetail(this.p1CharId, 'PLAYER 1', 'p1')}
        ${renderFighterDetail(this.p2CharId, this.opts.variant === 'OFFLINE' && this.opts.mode !== 'VS_P2' ? 'CPU' : 'PLAYER 2', 'p2')}
      </div>
    `;

    panel.querySelector('#t8-info-close')?.addEventListener('click', () => {
      this.opts.onPlaySfx('ui_click');
      this.closeInfoModal();
    });
  }

  // ===========================================================================
  // LAYER 0: 60 FPS GPU-LIGHT RISING EMBERS & SMOKE CANVAS
  // ===========================================================================
  private initEmberCanvas(): void {
    if (!this.rootEl) return;
    this.emberCanvas = this.rootEl.querySelector('#t8-ember-canvas') as HTMLCanvasElement | null;
    if (!this.emberCanvas) return;
    this.emberCtx = this.emberCanvas.getContext('2d');
    if (!this.emberCtx) return;

    this.embers = Array.from({ length: 42 }, () => this.spawnEmber(true));
    this.lastEmberTs = performance.now();
    const tick = (now: number) => {
      if (!this.emberCtx || !this.emberCanvas) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastEmberTs) / 1000));
      this.lastEmberTs = now;
      this.renderEmbers(dt, now / 1000);
      this.emberRafId = requestAnimationFrame(tick);
    };
    this.emberRafId = requestAnimationFrame(tick);
  }

  private spawnEmber(randomY: boolean): EmberParticle {
    return {
      x: Math.random() * 1280,
      y: randomY ? Math.random() * 720 : 728 + Math.random() * 40,
      vx: (Math.random() - 0.5) * 24,
      vy: -(24 + Math.random() * 52),
      r: 1.2 + Math.random() * 2.6,
      alpha: 0.28 + Math.random() * 0.58,
      hue: 10 + Math.random() * 28, // Fiery crimson-amber embers
      phase: Math.random() * Math.PI * 2,
    };
  }

  private renderEmbers(dt: number, t: number): void {
    const ctx = this.emberCtx!;
    ctx.clearRect(0, 0, 1280, 720);

    // Subtle rising embers with additive warm glow
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < this.embers.length; i++) {
      const p = this.embers[i];
      p.x += (p.vx + Math.sin(t * 1.6 + p.phase) * 14) * dt;
      p.y += p.vy * dt;
      if (p.y < -14 || p.x < -20 || p.x > 1300) {
        this.embers[i] = this.spawnEmber(false);
        continue;
      }
      const fadeTop = Math.min(1, p.y / 140);
      const twinkle = 0.72 + 0.28 * Math.sin(t * 5.2 + p.phase);
      const a = p.alpha * fadeTop * twinkle;
      ctx.fillStyle = `hsla(${p.hue}, 100%, 62%, ${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
