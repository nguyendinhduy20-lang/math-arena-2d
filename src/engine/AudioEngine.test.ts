import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine, BGM_TRACK_ASSETS } from './AudioEngine';

class MockAudioElement {
  public src: string;
  public loop = false;
  public preload = '';
  public volume = 1;
  public muted = false;
  public paused = true;
  public currentTime = 0;
  public playCount = 0;
  public attrs: Record<string, string> = {};

  constructor(src: string) {
    this.src = src;
  }

  public setAttribute(k: string, v: string): void {
    this.attrs[k] = v;
  }

  public play(): Promise<void> {
    this.paused = false;
    this.playCount += 1;
    return Promise.resolve();
  }

  public pause(): void {
    this.paused = true;
  }
}

describe('AudioEngine (9 Mastered Google Drive BGM Tracks)', () => {
  const originalAudio = globalThis.Audio;

  afterEach(() => {
    if (originalAudio === undefined) {
      delete (globalThis as unknown as { Audio?: unknown }).Audio;
    } else {
      globalThis.Audio = originalAudio;
    }
    vi.restoreAllMocks();
  });

  it('maps lobby and all 8 battle arenas to the exact 9 MP3 tracks', () => {
    expect(BGM_TRACK_ASSETS.menu).toEqual({
      url: './assets/audio/hanh_lang_tinh_lang.mp3',
      title: 'Hành Lang Tĩnh Lặng',
    });
    expect(BGM_TRACK_ASSETS.sunny).toEqual({
      url: './assets/audio/ra_khoi_hao_khi.mp3',
      title: 'Ra Khơi Hào Khí',
    });
    expect(BGM_TRACK_ASSETS.chunin).toEqual({
      url: './assets/audio/y_chi_nhan_gia.mp3',
      title: 'Ý Chí Nhẫn Giả',
    });
    expect(BGM_TRACK_ASSETS.three_kingdoms).toEqual({
      url: './assets/audio/hung_ca_co_thanh.mp3',
      title: 'Hùng Ca Cổ Thành',
    });
    expect(BGM_TRACK_ASSETS.cosmic).toEqual({
      url: './assets/audio/lunar_vanguard.mp3',
      title: 'Lunar Vanguard',
    });
    expect(BGM_TRACK_ASSETS.forest).toEqual({
      url: './assets/audio/sylvan_clash.mp3',
      title: 'Sylvan Clash',
    });
    expect(BGM_TRACK_ASSETS.castle).toEqual({
      url: './assets/audio/royal_fireworks.mp3',
      title: 'Royal Fireworks',
    });
    expect(BGM_TRACK_ASSETS.alley).toEqual({
      url: './assets/audio/alley_clash.mp3',
      title: 'Alley Clash',
    });
    expect(BGM_TRACK_ASSETS.saigon_yacht).toEqual({
      url: './assets/audio/neon_horizon.mp3',
      title: 'Neon Horizon',
    });
    expect(BGM_TRACK_ASSETS.co_loa_citadel).toMatchObject({
      url: './assets/audio/bgm_battle_co_loa_citadel.mp3',
      title: 'Hào Khí Cổ Loa',
    });
    expect(BGM_TRACK_ASSETS.office_deadline).toMatchObject({
      url: './assets/audio/bgm_battle_office_deadline.mp3',
      title: 'Chạy Deadline Chiều Muộn',
    });
    expect(BGM_TRACK_ASSETS.mekong_mangrove).toMatchObject({
      url: './assets/audio/bgm_battle_mekong_mangrove.mp3',
      title: 'Nhịp Chèo Rừng Đước',
    });
  });

  it('keeps lobby music continuous across lobby screens, switches cleanly into each battle track, and ducks/mutes properly', () => {
    const created: MockAudioElement[] = [];
    (globalThis as unknown as { Audio: unknown }).Audio = class extends MockAudioElement {
      constructor(src: string) {
        super(src);
        created.push(this);
      }
    };

    const audio = new AudioEngine();
    audio.playBgm('menu');
    expect(audio.getCurrentTrackTitle()).toBe('Hành Lang Tĩnh Lặng');
    expect(created).toHaveLength(1);
    expect(created[0].loop).toBe(true);
    expect(created[0].paused).toBe(false);

    // Calling playBgm('menu') again (e.g. Title -> Select -> Online Hub) must NOT restart the track
    audio.playBgm('menu');
    expect(created[0].playCount).toBe(1);

    // Entering Thousand Sunny Deck switches to Ra Khơi Hào Khí
    audio.playBgm('sunny');
    expect(audio.getCurrentTrackTitle()).toBe('Ra Khơi Hào Khí');
    expect(created).toHaveLength(2);
    expect(created[1].src).toBe('./assets/audio/ra_khoi_hao_khi.mp3');
    expect(created[1].paused).toBe(false);

    // Math break ducking lowers volume smoothly
    audio.setBgmDucked(true);
    expect(created[1].volume).toBeLessThan(audio.bgmVolume);
    audio.setBgmDucked(false);
    expect(created[1].volume).toBeCloseTo(audio.bgmVolume, 2);

    // Switching across all remaining 10 battle arena tracks
    audio.playBgm('chunin');
    expect(audio.getCurrentTrackTitle()).toBe('Ý Chí Nhẫn Giả');
    audio.playBgm('three_kingdoms');
    expect(audio.getCurrentTrackTitle()).toBe('Hùng Ca Cổ Thành');
    audio.playBgm('cosmic');
    expect(audio.getCurrentTrackTitle()).toBe('Lunar Vanguard');
    audio.playBgm('forest');
    expect(audio.getCurrentTrackTitle()).toBe('Sylvan Clash');
    audio.playBgm('castle');
    expect(audio.getCurrentTrackTitle()).toBe('Royal Fireworks');
    audio.playBgm('alley');
    expect(audio.getCurrentTrackTitle()).toBe('Alley Clash');
    audio.playBgm('saigon_yacht');
    expect(audio.getCurrentTrackTitle()).toBe('Neon Horizon');
    audio.playBgm('co_loa_citadel');
    expect(audio.getCurrentTrackTitle()).toBe('Hào Khí Cổ Loa');
    audio.playBgm('office_deadline');
    expect(audio.getCurrentTrackTitle()).toBe('Chạy Deadline Chiều Muộn');
    audio.playBgm('mekong_mangrove');
    expect(audio.getCurrentTrackTitle()).toBe('Nhịp Chèo Rừng Đước');

    // Victory screen transitions gently back to lobby track (Hành Lang Tĩnh Lặng)
    audio.playBgm('victory');
    expect(audio.getCurrentTrackTitle()).toBe('Hành Lang Tĩnh Lặng');

    // Mute/unmute propagates to active track
    expect(audio.toggleMute()).toBe(true);
    expect(created[0].muted).toBe(true);
    expect(audio.toggleMute()).toBe(false);
    expect(created[0].muted).toBe(false);

    audio.stopBgm();
    expect(audio.getCurrentTrackTitle()).toBe('');
  });

  it('persists and clamps BGM and SFX volumes to localStorage and applies BGM scaling live', () => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
      length: 0,
      key: () => null,
    };
    const origStorage = (globalThis as unknown as { localStorage?: unknown }).localStorage;
    (globalThis as unknown as { localStorage: typeof mockStorage }).localStorage = mockStorage;

    const created: MockAudioElement[] = [];
    (globalThis as unknown as { Audio: unknown }).Audio = class extends MockAudioElement {
      constructor(src: string) {
        super(src);
        created.push(this);
      }
    };

    try {
      const audio = new AudioEngine();
      audio.playBgm('menu');
      expect(audio.getBgmVolumePct()).toBe(65);
      expect(audio.getSfxVolumePct()).toBe(70);

      audio.setBgmVolumePct(50);
      audio.setSfxVolumePct(35);
      expect(store.get('game_bgm_volume')).toBe('50');
      expect(store.get('game_sfx_volume')).toBe('35');
      expect(created[0].volume).toBeCloseTo(0.68 * 0.5, 3);

      // Clamping out-of-range inputs
      audio.setBgmVolumePct(180);
      expect(audio.getBgmVolumePct()).toBe(100);
      audio.setSfxVolumePct(-20);
      expect(audio.getSfxVolumePct()).toBe(0);

      // Reloading a new AudioEngine reads persisted values
      store.set('game_bgm_volume', '72');
      store.set('game_sfx_volume', '64');
      const reloaded = new AudioEngine();
      expect(reloaded.getBgmVolumePct()).toBe(72);
      expect(reloaded.getSfxVolumePct()).toBe(64);
    } finally {
      if (origStorage === undefined) {
        delete (globalThis as unknown as { localStorage?: unknown }).localStorage;
      } else {
        (globalThis as unknown as { localStorage: unknown }).localStorage = origStorage;
      }
    }
  });
});
