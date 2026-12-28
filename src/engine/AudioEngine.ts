export type BgmTrackId =
  | 'menu'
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
  | 'mekong_mangrove'
  | 'victory';
export type RealBgmTrackId = Exclude<BgmTrackId, 'victory'>;

export interface BgmTrackMeta {
  url: string;
  title: string;
  loopStartSec?: number;
  loopEndSec?: number;
  baseGain?: number;
  mathBreakDuckGain?: number;
}

/**
 * Real mastered studio BGM tracks bundled offline under `public/assets/audio/`:
 * - `menu` (Lobby / Title / Select / Online Room / Summary): Hành Lang Tĩnh Lặng
 * - `sunny` (Thousand Sunny Deck): Ra Khơi Hào Khí
 * - `chunin` (Chunin Exams Arena): Ý Chí Nhẫn Giả
 * - `three_kingdoms` (Three Kingdoms Courtyard): Hùng Ca Cổ Thành
 * - `cosmic` (Đấu Trường Vũ Trụ): Lunar Vanguard
 * - `forest` (Thung Lũng Khu Rừng): Sylvan Clash
 * - `castle` (Quảng Trường Lâu Đài): Royal Fireworks
 * - `alley` (Hẻm Khu Phố Việt Nam): Alley Clash
 * - `saigon_yacht` (Boong Tàu Du Thuyền Quận 1): Neon Horizon
 * - `co_loa_citadel` (Cổ Loa Thành): Hào Khí Cổ Loa
 * - `office_deadline` (Văn Phòng Công Sở): Chạy Deadline Chiều Muộn
 * - `mekong_mangrove` (Miền Tây Sông Nước): Nhịp Chèo Rừng Đước
 */
export const BGM_TRACK_ASSETS: Record<RealBgmTrackId, BgmTrackMeta> = {
  menu: {
    url: './assets/audio/hanh_lang_tinh_lang.mp3',
    title: 'Hành Lang Tĩnh Lặng',
  },
  sunny: {
    url: './assets/audio/ra_khoi_hao_khi.mp3',
    title: 'Ra Khơi Hào Khí',
  },
  chunin: {
    url: './assets/audio/y_chi_nhan_gia.mp3',
    title: 'Ý Chí Nhẫn Giả',
  },
  three_kingdoms: {
    url: './assets/audio/hung_ca_co_thanh.mp3',
    title: 'Hùng Ca Cổ Thành',
  },
  cosmic: {
    url: './assets/audio/lunar_vanguard.mp3',
    title: 'Lunar Vanguard',
  },
  forest: {
    url: './assets/audio/sylvan_clash.mp3',
    title: 'Sylvan Clash',
  },
  castle: {
    url: './assets/audio/royal_fireworks.mp3',
    title: 'Royal Fireworks',
  },
  alley: {
    url: './assets/audio/alley_clash.mp3',
    title: 'Alley Clash',
  },
  saigon_yacht: {
    url: './assets/audio/neon_horizon.mp3',
    title: 'Neon Horizon',
  },
  co_loa_citadel: {
    url: './assets/audio/bgm_battle_co_loa_citadel.mp3',
    title: 'Hào Khí Cổ Loa',
    loopStartSec: 3.6,
    loopEndSec: 122.0,
    baseGain: 0.65,
    mathBreakDuckGain: 0.34,
  },
  office_deadline: {
    url: './assets/audio/bgm_battle_office_deadline.mp3',
    title: 'Chạy Deadline Chiều Muộn',
    loopStartSec: 3.0,
    loopEndSec: 116.5,
    baseGain: 0.62,
    mathBreakDuckGain: 0.32,
  },
  mekong_mangrove: {
    url: './assets/audio/bgm_battle_mekong_mangrove.mp3',
    title: 'Nhịp Chèo Rừng Đước',
    loopStartSec: 3.2,
    loopEndSec: 118.0,
    baseGain: 0.62,
    mathBreakDuckGain: 0.34,
  },
};

const FADE_TICK_MS = 25;
export const BGM_VOL_STORAGE_KEY = 'game_bgm_volume';
export const SFX_VOL_STORAGE_KEY = 'game_sfx_volume';

function readStoredVolumePct(key: string, fallbackPct: number): number {
  try {
    if (typeof localStorage === 'undefined') return fallbackPct;
    const raw = localStorage.getItem(key);
    if (raw === null) return fallbackPct;
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      return Math.max(0, Math.min(100, Math.round(parsed)));
    }
  } catch {
    // Ignore restricted storage environments
  }
  return fallbackPct;
}

/**
 * 100% Offline Audio Engine:
 * - High-bitrate studio MP3 BGM playback with smooth crossfade, custom loop points,
 *   Math-Break / Pause ducking, persistent BGM/SFX volume sliders, autoplay-policy retry,
 *   and mobile visibility pause/resume.
 * - Low-latency Web Audio Synthesizer for detailed fighting & math SFX.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;

  public muted = false;
  public bgmVolume = 0.48;
  public sfxVolume = 0.65;
  private bgmVolumePct = 65;
  private sfxVolumePct = 70;

  private ducked = false;
  private currentTrack: RealBgmTrackId | null = null;
  private activeAudio: HTMLAudioElement | null = null;
  private trackPool = new Map<RealBgmTrackId, HTMLAudioElement>();
  private fadeTimer: number | null = null;
  private fadingOutAudios = new Set<{ el: HTMLAudioElement; timer: number }>();
  private pendingAutoplayRetry = false;
  private pausedByVisibility = false;

  constructor() {
    this.bgmVolumePct = readStoredVolumePct(BGM_VOL_STORAGE_KEY, 65);
    this.sfxVolumePct = readStoredVolumePct(SFX_VOL_STORAGE_KEY, 70);
    this.bgmVolume = (this.bgmVolumePct / 100) * 0.68;
    this.sfxVolume = (this.sfxVolumePct / 100) * 0.92;

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          if (this.activeAudio && !this.activeAudio.paused) {
            this.activeAudio.pause();
            this.pausedByVisibility = true;
          }
        } else if (this.pausedByVisibility) {
          this.pausedByVisibility = false;
          if (this.activeAudio && !this.muted) {
            this.tryPlayElement(this.activeAudio);
          }
        }
      });
    }
  }

  public getBgmVolumePct(): number {
    return this.bgmVolumePct;
  }

  public getSfxVolumePct(): number {
    return this.sfxVolumePct;
  }

  public setBgmVolumePct(pct: number): number {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    this.bgmVolumePct = clamped;
    this.bgmVolume = (clamped / 100) * 0.68;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(BGM_VOL_STORAGE_KEY, String(clamped));
      }
    } catch {
      // ignore storage errors
    }
    if (this.muted && clamped > 0) {
      this.toggleMute();
    } else if (this.activeAudio) {
      this.rampActiveVolume(this.getTargetBgmVolume(), 40);
    }
    return clamped;
  }

  public setSfxVolumePct(pct: number): number {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    this.sfxVolumePct = clamped;
    this.sfxVolume = (clamped / 100) * 0.92;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SFX_VOL_STORAGE_KEY, String(clamped));
      }
    } catch {
      // ignore storage errors
    }
    if (this.muted && clamped > 0) {
      this.toggleMute();
    }
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.sfxVolume, this.ctx.currentTime, 0.02);
    }
    return clamped;
  }

  private getTargetBgmVolume(): number {
    if (this.muted || this.bgmVolumePct <= 0) return 0;
    const scale = this.bgmVolumePct / 100;
    const meta = this.currentTrack ? BGM_TRACK_ASSETS[this.currentTrack] : undefined;
    const trackBase = meta?.baseGain ?? 0.68;
    if (this.ducked) {
      const duckBase = meta?.mathBreakDuckGain !== undefined ? meta.mathBreakDuckGain : trackBase * 0.42;
      return Math.max(0, Math.min(1, duckBase * scale));
    }
    return Math.max(0, Math.min(1, trackBase * scale));
  }

  private getOrCreateAudio(track: RealBgmTrackId): HTMLAudioElement | null {
    if (typeof Audio === 'undefined') return null;
    let el = this.trackPool.get(track);
    if (!el) {
      const meta = BGM_TRACK_ASSETS[track];
      el = new Audio(meta.url);
      el.loop = true;
      el.preload = 'auto';
      el.setAttribute('playsinline', 'true');
      el.volume = 0;
      el.muted = this.muted;
      if (
        typeof el.addEventListener === 'function' &&
        meta.loopStartSec !== undefined &&
        meta.loopEndSec !== undefined &&
        meta.loopEndSec > meta.loopStartSec
      ) {
        const startSec = meta.loopStartSec;
        const endSec = meta.loopEndSec;
        el.addEventListener('timeupdate', () => {
          const maxLoop = Number.isFinite(el!.duration) && el!.duration > startSec + 2
            ? Math.min(endSec, el!.duration - 0.15)
            : endSec;
          if (el!.currentTime >= maxLoop) {
            el!.currentTime = startSec;
          }
        });
      }
      this.trackPool.set(track, el);
    }
    return el;
  }

  private tryPlayElement(el: HTMLAudioElement): void {
    try {
      const result = el.play();
      if (result && typeof result.then === 'function') {
        result
          .then(() => {
            if (this.activeAudio === el) {
              this.pendingAutoplayRetry = false;
            }
          })
          .catch(() => {
            if (this.activeAudio === el) {
              this.pendingAutoplayRetry = true;
            }
          });
      }
    } catch {
      if (this.activeAudio === el) {
        this.pendingAutoplayRetry = true;
      }
    }
  }

  private rampActiveVolume(targetVol: number, durationMs: number): void {
    if (this.fadeTimer !== null) {
      clearInterval(this.fadeTimer);
      this.fadeTimer = null;
    }
    const el = this.activeAudio;
    if (!el) return;

    const clampedTarget = Math.max(0, Math.min(1, targetVol));
    if (durationMs <= 0 || typeof window === 'undefined') {
      el.volume = clampedTarget;
      return;
    }

    const startVol = el.volume;
    const steps = Math.max(1, Math.round(durationMs / FADE_TICK_MS));
    let step = 0;

    this.fadeTimer = window.setInterval(() => {
      if (this.activeAudio !== el) {
        if (this.fadeTimer !== null) {
          clearInterval(this.fadeTimer);
          this.fadeTimer = null;
        }
        return;
      }
      step += 1;
      const t = Math.min(1, step / steps);
      el.volume = Math.max(0, Math.min(1, startVol + (clampedTarget - startVol) * t));
      if (t >= 1 && this.fadeTimer !== null) {
        clearInterval(this.fadeTimer);
        this.fadeTimer = null;
      }
    }, FADE_TICK_MS);
  }

  private fadeOutElement(el: HTMLAudioElement, durationMs: number): void {
    if (typeof window === 'undefined' || el.paused || durationMs <= 0) {
      el.pause();
      el.volume = 0;
      return;
    }
    const startVol = el.volume;
    const steps = Math.max(1, Math.round(durationMs / FADE_TICK_MS));
    let step = 0;
    const entry = {
      el,
      timer: 0,
    };
    entry.timer = window.setInterval(() => {
      step += 1;
      const t = Math.min(1, step / steps);
      el.volume = Math.max(0, startVol * (1 - t));
      if (t >= 1) {
        clearInterval(entry.timer);
        this.fadingOutAudios.delete(entry);
        // Only pause if this track was not immediately re-activated as activeAudio
        if (this.activeAudio !== el) {
          el.pause();
          el.volume = 0;
        }
      }
    }, FADE_TICK_MS);
    this.fadingOutAudios.add(entry);
  }

  private cancelFadeOutFor(el: HTMLAudioElement): void {
    for (const entry of [...this.fadingOutAudios]) {
      if (entry.el === el) {
        clearInterval(entry.timer);
        this.fadingOutAudios.delete(entry);
      }
    }
  }

  public getCurrentTrackTitle(): string {
    return this.currentTrack ? BGM_TRACK_ASSETS[this.currentTrack].title : '';
  }

  public unlock(): void {
    if (typeof window !== 'undefined' && !this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.sfxGain = this.ctx.createGain();

        this.sfxGain.gain.value = this.sfxVolume;
        this.masterGain.gain.value = this.muted ? 0 : 1;

        this.sfxGain.connect(this.masterGain);
        this.masterGain.connect(this.ctx.destination);
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    // Retry BGM playback if browser autoplay blocked the initial play() before user gesture
    if (
      this.activeAudio &&
      !this.muted &&
      !this.pausedByVisibility &&
      (this.pendingAutoplayRetry || this.activeAudio.paused)
    ) {
      this.tryPlayElement(this.activeAudio);
      this.rampActiveVolume(this.getTargetBgmVolume(), 260);
    }
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 1, this.ctx.currentTime, 0.03);
    }
    for (const el of this.trackPool.values()) {
      el.muted = this.muted;
    }
    if (this.activeAudio) {
      this.activeAudio.muted = this.muted;
      if (!this.muted) {
        if (this.activeAudio.paused && !this.pausedByVisibility) {
          this.tryPlayElement(this.activeAudio);
        }
        this.rampActiveVolume(this.getTargetBgmVolume(), 180);
      } else {
        this.rampActiveVolume(0, 100);
      }
    }
    return this.muted;
  }

  public setBgmDucked(ducked: boolean): void {
    if (this.ducked === ducked) return;
    this.ducked = ducked;
    this.rampActiveVolume(this.getTargetBgmVolume(), 180);
  }

  public playBgm(track: BgmTrackId): void {
    if (track === 'victory') {
      this.playSfx('victory_fanfare');
    }

    const resolved: RealBgmTrackId = track === 'victory' ? 'menu' : track;
    const isBattleTrack = resolved !== 'menu';

    // Keep lobby music playing smoothly across Title -> Select -> Online Hub -> Online Room
    if (this.currentTrack === resolved && this.activeAudio) {
      this.activeAudio.muted = this.muted;
      if (this.activeAudio.paused && !this.muted && !this.pausedByVisibility) {
        this.tryPlayElement(this.activeAudio);
      }
      this.rampActiveVolume(this.getTargetBgmVolume(), 220);
      return;
    }

    const prevAudio = this.activeAudio;
    const nextAudio = this.getOrCreateAudio(resolved);
    this.currentTrack = resolved;
    this.activeAudio = nextAudio;
    this.pausedByVisibility = false;

    if (prevAudio && prevAudio !== nextAudio) {
      this.fadeOutElement(prevAudio, 320);
    }

    if (!nextAudio) return;

    this.cancelFadeOutFor(nextAudio);
    nextAudio.loop = true;
    nextAudio.muted = this.muted;
    nextAudio.volume = 0;

    // Always start battle themes from the opening beat; reset lobby track when returning from battle
    try {
      if (isBattleTrack || prevAudio !== null) {
        nextAudio.currentTime = 0;
      }
    } catch {
      // Ignore if metadata not yet loaded
    }

    if (typeof document === 'undefined' || !document.hidden) {
      this.tryPlayElement(nextAudio);
    } else {
      this.pausedByVisibility = true;
    }

    this.rampActiveVolume(this.getTargetBgmVolume(), isBattleTrack ? 280 : 480);
  }

  public stopBgm(): void {
    if (this.fadeTimer !== null) {
      clearInterval(this.fadeTimer);
      this.fadeTimer = null;
    }
    for (const entry of [...this.fadingOutAudios]) {
      clearInterval(entry.timer);
      entry.el.pause();
      entry.el.volume = 0;
    }
    this.fadingOutAudios.clear();

    if (this.activeAudio) {
      this.activeAudio.pause();
      this.activeAudio.volume = 0;
      this.activeAudio = null;
    }
    this.currentTrack = null;
    this.pendingAutoplayRetry = false;
    this.pausedByVisibility = false;
  }

  public playSfx(name: string): void {
    this.unlock();
    if (this.muted || !this.ctx || !this.sfxGain) return;
    const ctx = this.ctx;
    const dest = this.sfxGain;
    const now = ctx.currentTime;

    switch (name) {
      case 'ui_hover': {
        this.tone(ctx, dest, 'sine', 620, 760, 0.032, 0.06, now);
        break;
      }
      case 'ui_click': {
        this.tone(ctx, dest, 'triangle', 740, 980, 0.06, 0.18, now);
        break;
      }
      case 'gong': {
        this.tone(ctx, dest, 'sawtooth', 196, 188, 0.55, 0.3, now);
        this.tone(ctx, dest, 'sine', 392, 388, 0.65, 0.25, now);
        break;
      }
      case 'victory_fanfare': {
        this.tone(ctx, dest, 'triangle', 523.25, 523.25, 0.14, 0.24, now);
        this.tone(ctx, dest, 'triangle', 659.25, 659.25, 0.14, 0.26, now + 0.1);
        this.tone(ctx, dest, 'triangle', 783.99, 783.99, 0.16, 0.28, now + 0.2);
        this.tone(ctx, dest, 'sine', 1046.5, 1046.5, 0.55, 0.32, now + 0.32);
        this.tone(ctx, dest, 'triangle', 523.25, 523.25, 0.52, 0.18, now + 0.32);
        break;
      }
      case 'slash': {
        this.noiseSweep(ctx, dest, 2200, 520, 0.12, 0.24, now);
        break;
      }
      case 'dash': {
        this.noiseSweep(ctx, dest, 1200, 320, 0.16, 0.22, now);
        break;
      }
      case 'jump': {
        this.tone(ctx, dest, 'sine', 240, 560, 0.11, 0.18, now);
        break;
      }
      case 'hit': {
        this.tone(ctx, dest, 'square', 190, 58, 0.11, 0.34, now);
        this.noiseSweep(ctx, dest, 1400, 400, 0.08, 0.25, now);
        break;
      }
      case 'heavy_hit': {
        this.tone(ctx, dest, 'sawtooth', 150, 36, 0.22, 0.45, now);
        this.noiseSweep(ctx, dest, 1900, 260, 0.18, 0.36, now);
        break;
      }
      case 'guard': {
        // Metallic bronze parry clang
        this.tone(ctx, dest, 'triangle', 1040, 760, 0.12, 0.28, now);
        this.tone(ctx, dest, 'square', 1580, 1240, 0.08, 0.14, now);
        break;
      }
      case 'counter': {
        this.tone(ctx, dest, 'triangle', 980, 1760, 0.16, 0.34, now);
        this.tone(ctx, dest, 'sine', 1480, 2240, 0.2, 0.24, now + 0.04);
        break;
      }
      case 'charge':
      case 'math_break': {
        // Deep slow-mo bass drop + rising harmonic chakra hum
        this.tone(ctx, dest, 'sine', 160, 46, 0.35, 0.44, now);
        this.tone(ctx, dest, 'triangle', 320, 660, 0.38, 0.22, now + 0.06);
        break;
      }
      case 'tick': {
        this.tone(ctx, dest, 'sine', 880, 820, 0.06, 0.22, now);
        break;
      }
      case 'correct': {
        this.tone(ctx, dest, 'triangle', 587, 587, 0.1, 0.26, now);
        this.tone(ctx, dest, 'triangle', 880, 880, 0.18, 0.3, now + 0.08);
        break;
      }
      case 'crit': {
        this.tone(ctx, dest, 'sawtooth', 523, 523, 0.09, 0.26, now);
        this.tone(ctx, dest, 'sawtooth', 659, 659, 0.09, 0.26, now + 0.07);
        this.tone(ctx, dest, 'triangle', 1046, 1318, 0.28, 0.34, now + 0.14);
        break;
      }
      case 'wrong': {
        // Shield shatter + dissonant low buzz
        this.tone(ctx, dest, 'sawtooth', 180, 95, 0.28, 0.35, now);
        this.tone(ctx, dest, 'square', 130, 82, 0.3, 0.22, now + 0.05);
        this.noiseSweep(ctx, dest, 3400, 900, 0.18, 0.24, now);
        break;
      }
      case 'cancel': {
        this.tone(ctx, dest, 'sine', 440, 260, 0.14, 0.2, now);
        break;
      }
      case 'ulti_impact': {
        this.tone(ctx, dest, 'sawtooth', 120, 28, 0.48, 0.52, now);
        this.noiseSweep(ctx, dest, 2600, 180, 0.42, 0.44, now);
        break;
      }
      case 'ko': {
        this.tone(ctx, dest, 'sawtooth', 140, 26, 0.72, 0.55, now);
        this.noiseSweep(ctx, dest, 1800, 120, 0.52, 0.42, now);
        break;
      }
      case 'rank_stamp': {
        // Metallic hexagonal seal impact + heroic chime
        this.tone(ctx, dest, 'triangle', 165, 58, 0.2, 0.44, now);
        this.tone(ctx, dest, 'sine', 660, 990, 0.16, 0.24, now + 0.03);
        this.noiseSweep(ctx, dest, 3200, 700, 0.14, 0.22, now);
        break;
      }
    }
  }

  private tone(
    ctx: AudioContext,
    dest: AudioNode,
    type: OscillatorType,
    f0: number,
    f1: number,
    dur: number,
    vol: number,
    start: number
  ): void {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, start);
    if (f0 !== f1) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), start + dur);
    g.gain.setValueAtTime(vol, start);
    g.gain.exponentialRampToValueAtTime(0.001, start + dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }

  private noiseSweep(
    ctx: AudioContext,
    dest: AudioNode,
    f0: number,
    f1: number,
    dur: number,
    vol: number,
    start: number
  ): void {
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(f0, start);
    filter.frequency.exponentialRampToValueAtTime(Math.max(80, f1), start + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, start);
    g.gain.exponentialRampToValueAtTime(0.001, start + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(start);
  }
}
