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

describe('Roster Integrity (34 existing + 4 quadruped pets = 38 fighters)', () => {
  it('preserves all 20 core + 14 earlier bonus fighters and adds 4 quadruped pet fighters cleanly', () => {
    expect(CORE_ROSTER).toHaveLength(20);
    expect(BONUS_ROSTER).toHaveLength(18);
    expect(ROSTER).toHaveLength(38);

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

    // Verify all 8 Batch 3 + 4 Batch 4 quadruped characters exist with exact expected IDs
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
    ];
    for (const id of expectedExpansionIds) {
      expect(ROSTER_MAP[id], `Missing expansion character: ${id}`).toBeDefined();
    }

    // Quadruped flag strictly enabled for the 4 new pet fighters only
    for (const petId of ['PET_GINGER_CAT', 'PET_BRITISH_CAT', 'PET_NATIVE_DOG', 'PET_SHIBA_INU']) {
      expect(ROSTER_MAP[petId].isQuadruped).toBe(true);
    }
    expect(ROSTER_MAP['OP_ZORO'].isQuadruped).toBeFalsy();
  });

  it('runs a live BattleStateMachine simulation between expansion and pet fighters without errors', () => {
    const pairs: Array<[string, string]> = [
      ['DBZ_GOKU_UI', 'PKM_PIKACHU'],
      ['ORIG_DRAKE', 'ORIG_FREYA'],
      ['PET_GINGER_CAT', 'PET_BRITISH_CAT'],
      ['PET_NATIVE_DOG', 'PET_SHIBA_INU'],
    ];

    for (const [p1, p2] of pairs) {
      const bm = new BattleStateMachine({
        p1CharId: p1,
        p2CharId: p2,
        arenaId: 'vietnam_alley_street',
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

  it('includes all 8 arenas (6 existing + Hẻm Khu Phố VN & Du Thuyền Q1) with valid bundled WebP backdrops and BGM tracks', async () => {
    const { ARENAS, ARENA_MAP } = await import('./arenas');
    expect(ARENAS).toHaveLength(8);
    for (const aid of [
      'thousand_sunny_deck',
      'chunin_exams_arena',
      'three_kingdoms_courtyard',
      'cosmic_moon_arena',
      'enchanted_forest_glade',
      'royal_castle_plaza',
      'vietnam_alley_street',
      'saigon_yacht_deck',
    ] as const) {
      const a = ARENA_MAP[aid];
      expect(a, `Missing arena ${aid}`).toBeDefined();
      expect(a.imagePath.startsWith('data:image/webp;base64,')).toBe(true);
      const bm = new BattleStateMachine({
        p1CharId: 'PET_GINGER_CAT',
        p2CharId: 'PET_SHIBA_INU',
        arenaId: aid,
        mode: 'VS_AI',
        difficulty: 'NORMAL',
        roundsToWin: 2,
        seed: 7,
      });
      expect(bm.arena.id).toBe(aid);
    }
    expect(ARENA_MAP['vietnam_alley_street'].bgmTrack).toBe('alley');
    expect(ARENA_MAP['saigon_yacht_deck'].bgmTrack).toBe('saigon_yacht');
  });
});
