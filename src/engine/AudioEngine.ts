export type BgmTrackId = 'menu' | 'sunny' | 'chunin' | 'three_kingdoms' | 'victory';

interface NoteStep {
  melody: number; // MIDI note or 0 for rest
  bass: number;   // MIDI note or 0 for rest
  perc?: 'kick' | 'snare' | 'hihat' | 'taiko';
}

function midiToFreq(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

// Curated looping melodies for each stage (100% offline synthesized BGM!)
const TRACKS: Record<BgmTrackId, { bpm: number; wave: OscillatorType; steps: NoteStep[] }> = {
  menu: {
    bpm: 112,
    wave: 'triangle',
    steps: [
      { melody: 62, bass: 38, perc: 'taiko' }, { melody: 0, bass: 38 },
      { melody: 65, bass: 41, perc: 'hihat' }, { melody: 69, bass: 41 },
      { melody: 74, bass: 45, perc: 'taiko' }, { melody: 72, bass: 45 },
      { melody: 69, bass: 43, perc: 'snare' }, { melody: 67, bass: 43 },
      { melody: 65, bass: 41, perc: 'taiko' }, { melody: 69, bass: 41 },
      { melody: 72, bass: 48, perc: 'hihat' }, { melody: 74, bass: 48 },
      { melody: 76, bass: 45, perc: 'taiko' }, { melody: 74, bass: 45 },
      { melody: 69, bass: 38, perc: 'snare' }, { melody: 0, bass: 38 },
    ],
  },
  sunny: {
    // Adventurous maritime brass/flute pirate groove (C major / G Mixolydian)
    bpm: 136,
    wave: 'sawtooth',
    steps: [
      { melody: 72, bass: 48, perc: 'kick' }, { melody: 74, bass: 48, perc: 'hihat' },
      { melody: 76, bass: 52, perc: 'snare' }, { melody: 79, bass: 55, perc: 'hihat' },
      { melody: 84, bass: 48, perc: 'kick' }, { melody: 81, bass: 48, perc: 'hihat' },
      { melody: 79, bass: 55, perc: 'snare' }, { melody: 76, bass: 52, perc: 'hihat' },
      { melody: 77, bass: 53, perc: 'kick' }, { melody: 76, bass: 53, perc: 'hihat' },
      { melody: 74, bass: 50, perc: 'snare' }, { melody: 72, bass: 50, perc: 'hihat' },
      { melody: 74, bass: 55, perc: 'kick' }, { melody: 79, bass: 55, perc: 'hihat' },
      { melody: 76, bass: 48, perc: 'snare' }, { melody: 0, bass: 48, perc: 'hihat' },
    ],
  },
  chunin: {
    // Fast shinobi pentatonic rock + taiko drums (D minor / Hirajoshi vibe)
    bpm: 146,
    wave: 'square',
    steps: [
      { melody: 69, bass: 45, perc: 'taiko' }, { melody: 72, bass: 45, perc: 'hihat' },
      { melody: 74, bass: 45, perc: 'snare' }, { melody: 76, bass: 45, perc: 'hihat' },
      { melody: 77, bass: 41, perc: 'taiko' }, { melody: 76, bass: 41, perc: 'hihat' },
      { melody: 74, bass: 43, perc: 'snare' }, { melody: 72, bass: 43, perc: 'hihat' },
      { melody: 69, bass: 45, perc: 'taiko' }, { melody: 74, bass: 45, perc: 'hihat' },
      { melody: 79, bass: 48, perc: 'snare' }, { melody: 77, bass: 48, perc: 'hihat' },
      { melody: 76, bass: 40, perc: 'taiko' }, { melody: 72, bass: 40, perc: 'hihat' },
      { melody: 69, bass: 45, perc: 'snare' }, { melody: 67, bass: 45, perc: 'taiko' },
    ],
  },
  three_kingdoms: {
    // Epic Chinese pentatonic war drums + guzheng pluck (E minor pentatonic)
    bpm: 128,
    wave: 'triangle',
    steps: [
      { melody: 64, bass: 40, perc: 'taiko' }, { melody: 67, bass: 40 },
      { melody: 69, bass: 40, perc: 'taiko' }, { melody: 71, bass: 43, perc: 'hihat' },
      { melody: 76, bass: 40, perc: 'taiko' }, { melody: 74, bass: 40 },
      { melody: 71, bass: 47, perc: 'snare' }, { melody: 69, bass: 47 },
      { melody: 67, bass: 43, perc: 'taiko' }, { melody: 71, bass: 43 },
      { melody: 74, bass: 45, perc: 'taiko' }, { melody: 76, bass: 45, perc: 'hihat' },
      { melody: 79, bass: 40, perc: 'taiko' }, { melody: 76, bass: 40 },
      { melody: 74, bass: 47, perc: 'snare' }, { melody: 71, bass: 47, perc: 'taiko' },
    ],
  },
  victory: {
    bpm: 120,
    wave: 'triangle',
    steps: [
      { melody: 72, bass: 48, perc: 'taiko' }, { melody: 76, bass: 48 },
      { melody: 79, bass: 55, perc: 'snare' }, { melody: 84, bass: 60, perc: 'taiko' },
      { melody: 0, bass: 60 }, { melody: 79, bass: 55 },
      { melody: 84, bass: 48, perc: 'taiko' }, { melody: 0, bass: 48 },
    ],
  },
};

/**
 * 100% Offline Web Audio Synthesizer for Stage BGM & Detailed Fighting/Math SFX.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;

  public muted = false;
  public bgmVolume = 0.28;
  public sfxVolume = 0.62;

  private currentTrack: BgmTrackId | null = null;
  private stepIdx = 0;
  private bgmTimer: number | null = null;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.bgmGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();

      this.bgmGain.gain.value = this.bgmVolume;
      this.sfxGain.gain.value = this.sfxVolume;
      this.masterGain.gain.value = this.muted ? 0 : 1;

      this.bgmGain.connect(this.masterGain);
      this.sfxGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 1, this.ctx.currentTime, 0.03);
    }
    return this.muted;
  }

  public setBgmDucked(ducked: boolean): void {
    if (!this.bgmGain || !this.ctx) return;
    this.bgmGain.gain.setTargetAtTime(ducked ? this.bgmVolume * 0.35 : this.bgmVolume, this.ctx.currentTime, 0.08);
  }

  public playBgm(track: BgmTrackId): void {
    if (this.currentTrack === track && this.bgmTimer !== null) return;
    this.stopBgm();
    this.currentTrack = track;
    this.stepIdx = 0;

    const spec = TRACKS[track];
    const stepMs = (60 / spec.bpm / 2) * 1000; // 8th-note sequencer

    this.bgmTimer = window.setInterval(() => {
      if (this.muted || !this.ctx || this.ctx.state !== 'running' || !this.bgmGain) return;
      const step = spec.steps[this.stepIdx % spec.steps.length];
      this.stepIdx += 1;
      const now = this.ctx.currentTime;

      if (step.melody > 0) {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        const filter = this.ctx.createBiquadFilter();
        osc.type = spec.wave;
        osc.frequency.setValueAtTime(midiToFreq(step.melody), now);
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(track === 'chunin' ? 1600 : 2100, now);

        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.18, now + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, now + (stepMs / 1000) * 0.92);

        osc.connect(filter);
        filter.connect(g);
        g.connect(this.bgmGain);
        osc.start(now);
        osc.stop(now + stepMs / 1000);
      }

      if (step.bass > 0) {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(midiToFreq(step.bass), now);
        g.gain.setValueAtTime(0.24, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + (stepMs / 1000) * 0.9);
        osc.connect(g);
        g.connect(this.bgmGain);
        osc.start(now);
        osc.stop(now + stepMs / 1000);
      }

      if (step.perc) {
        this.playDrum(step.perc, now, this.bgmGain);
      }
    }, stepMs);
  }

  public stopBgm(): void {
    if (this.bgmTimer !== null) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
    this.currentTrack = null;
  }

  private playDrum(kind: 'kick' | 'snare' | 'hihat' | 'taiko', now: number, dest: AudioNode): void {
    if (!this.ctx) return;
    if (kind === 'kick' || kind === 'taiko') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(kind === 'taiko' ? 125 : 150, now);
      osc.frequency.exponentialRampToValueAtTime(kind === 'taiko' ? 42 : 38, now + 0.14);
      g.gain.setValueAtTime(kind === 'taiko' ? 0.42 : 0.34, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
      osc.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 0.18);
    } else {
      // Filtered noise burst for snare/hihat
      const len = kind === 'snare' ? 0.1 : 0.04;
      const buf = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * len), this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const filter = this.ctx.createBiquadFilter();
      filter.type = kind === 'hihat' ? 'highpass' : 'bandpass';
      filter.frequency.value = kind === 'hihat' ? 6800 : 1800;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(kind === 'snare' ? 0.18 : 0.08, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + len);
      src.connect(filter);
      filter.connect(g);
      g.connect(dest);
      src.start(now);
    }
  }

  public playSfx(name: string): void {
    this.unlock();
    if (this.muted || !this.ctx || !this.sfxGain) return;
    const ctx = this.ctx;
    const dest = this.sfxGain;
    const now = ctx.currentTime;

    switch (name) {
      case 'ui_click': {
        this.tone(ctx, dest, 'triangle', 740, 980, 0.06, 0.18, now);
        break;
      }
      case 'gong': {
        this.tone(ctx, dest, 'sawtooth', 196, 188, 0.55, 0.3, now);
        this.tone(ctx, dest, 'sine', 392, 388, 0.65, 0.25, now);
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
