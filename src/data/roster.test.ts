import { describe, expect, it } from 'vitest';
import { createEmptyInput } from '../engine/AIController';
import { BattleStateMachine } from '../engine/BattleStateMachine';
import {
  BONUS_ROSTER,
  CORE_ROSTER,
  ROSTER,
  ROSTER_MAP,
  getCharacterPortraitUrl,
  getCharacterSpriteUrl,
} from './roster';

describe('Roster Integrity (38 existing + 5 Vietnamese legends = 43 fighters)', () => {
  it('preserves all 20 core + 18 earlier bonus fighters and adds 5 Vietnamese fighters with weapons cleanly', () => {
    expect(CORE_ROSTER).toHaveLength(20);
    expect(BONUS_ROSTER).toHaveLength(23);
    expect(ROSTER).toHaveLength(43);

    const ids = new Set<string>();
    const folders = new Set<string>();
    for (const c of ROSTER) {
      expect(ids.has(c.character_id), `Duplicate id: ${c.character_id}`).toBe(false);
      expect(folders.has(c.folder), `Duplicate folder: ${c.folder}`).toBe(false);
      ids.add(c.character_id);
      folders.add(c.folder);

      expect(getCharacterSpriteUrl(c).startsWith('data:image/webp;base64,')).toBe(true);
      expect(getCharacterPortraitUrl(c).startsWith('data:image/webp;base64,')).toBe(true);
      expect(c.stats.damageMult).toBeGreaterThan(0.8);
      expect(c.stats.t1BaseDmg).toBeGreaterThan(100);
      expect(c.stats.t2BaseDmg).toBeGreaterThan(200);
      expect(c.skills.t1Name.length).toBeGreaterThan(0);
      expect(c.skills.t2Name.length).toBeGreaterThan(0);
    }

    // Verify all Batch 3, Batch 4 quadruped, and Batch 5 Vietnamese characters exist with exact expected IDs
    const expectedExpansionIds = [
      'ORIG_DRAKE',
      'ORIG_FREYA',
      'ORIG_MOMO',
      'PKM_PIKACHU',
      'PKM_MEWTWO',
      'PKM_SNORLAX',
      'DBZ_GOKU_UI',
      'DBZ_FAT_BUU',
      'PET_GINGER_CAT',
      'PET_BRITISH_CAT',
      'PET_NATIVE_DOG',
      'PET_SHIBA_INU',
      'son_tinh',
      'hai_ba_trung',
      'office_lady',
      'it_guy',
      'mekong_girl',
    ];
    for (const id of expectedExpansionIds) {
      expect(ROSTER_MAP[id], `Missing expansion character: ${id}`).toBeDefined();
    }

    // Quadruped flag strictly enabled for the 4 pet fighters; isMounted strictly for Hai Bà Trưng
    for (const petId of ['PET_GINGER_CAT', 'PET_BRITISH_CAT', 'PET_NATIVE_DOG', 'PET_SHIBA_INU']) {
      expect(ROSTER_MAP[petId].isQuadruped).toBe(true);
    }
    expect(ROSTER_MAP['hai_ba_trung'].isMounted).toBe(true);
    expect(ROSTER_MAP['OP_ZORO'].isQuadruped).toBeFalsy();

    // Every Batch 5 Vietnamese fighter has a real bundled WebP weapon sprite!
    for (const vnId of ['son_tinh', 'hai_ba_trung', 'office_lady', 'it_guy', 'mekong_girl']) {
      const sp = ROSTER_MAP[vnId].anchors[0]?.spritePath;
      expect(sp, `Missing weapon spritePath for ${vnId}`).toBeTruthy();
    }
  });

  it('runs a live BattleStateMachine simulation between expansion, pet, and Vietnamese fighters without errors', () => {
    const pairs: Array<[string, string, 'vietnam_alley_street' | 'co_loa_citadel_stage' | 'modern_office_stage' | 'mekong_mangrove_boat_stage']> = [
      ['DBZ_GOKU_UI', 'PKM_PIKACHU', 'vietnam_alley_street'],
      ['PET_GINGER_CAT', 'PET_SHIBA_INU', 'vietnam_alley_street'],
      ['son_tinh', 'hai_ba_trung', 'co_loa_citadel_stage'],
      ['office_lady', 'it_guy', 'modern_office_stage'],
      ['mekong_girl', 'son_tinh', 'mekong_mangrove_boat_stage'],
    ];

    for (const [p1, p2, aid] of pairs) {
      const bm = new BattleStateMachine({
        p1CharId: p1,
        p2CharId: p2,
        arenaId: aid,
        mode: 'VS_AI',
        difficulty: 'NORMAL',
        roundsToWin: 2,
        seed: 42,
      });
      bm.roundPhase = 'FIGHTING';
      bm.fighters[0].sp = 50;
      bm.fighters[1].sp = 50;
      for (let i = 0; i < 30; i++) {
        bm.step(1 / 60, [
          { ...createEmptyInput(), right: true },
          { ...createEmptyInput(), left: true },
        ]);
      }
      expect(bm.fighters[0].hp).toBe(1000);
      expect(bm.fighters[1].hp).toBe(1000);
      expect(bm.fighters[0].config.character_id).toBe(p1);
      expect(bm.fighters[1].config.character_id).toBe(p2);
    }
  });

  it('includes all 11 arenas (8 existing + Cổ Loa Thành, Văn Phòng Công Sở, Miền Tây Sông Nước) with valid bundled WebP backdrops and BGM tracks', async () => {
    const { ARENAS, ARENA_MAP } = await import('./arenas');
    expect(ARENAS).toHaveLength(11);
    for (const aid of [
      'thousand_sunny_deck',
      'chunin_exams_arena',
      'three_kingdoms_courtyard',
      'cosmic_moon_arena',
      'enchanted_forest_glade',
      'royal_castle_plaza',
      'vietnam_alley_street',
      'saigon_yacht_deck',
      'co_loa_citadel_stage',
      'modern_office_stage',
      'mekong_mangrove_boat_stage',
    ] as const) {
      const a = ARENA_MAP[aid];
      expect(a, `Missing arena ${aid}`).toBeDefined();
      expect(a.imagePath.startsWith('data:image/webp;base64,')).toBe(true);
      const bm = new BattleStateMachine({
        p1CharId: 'son_tinh',
        p2CharId: 'hai_ba_trung',
        arenaId: aid,
        mode: 'VS_AI',
        difficulty: 'NORMAL',
        roundsToWin: 2,
        seed: 7,
      });
      expect(bm.arena.id).toBe(aid);
    }
    expect(ARENA_MAP['co_loa_citadel_stage'].bgmTrack).toBe('co_loa_citadel');
    expect(ARENA_MAP['modern_office_stage'].bgmTrack).toBe('office_deadline');
    expect(ARENA_MAP['mekong_mangrove_boat_stage'].bgmTrack).toBe('mekong_mangrove');
  });
});
