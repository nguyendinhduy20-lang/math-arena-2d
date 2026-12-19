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

describe('Roster Integrity (26 existing + 8 expansion = 34 fighters)', () => {
  it('preserves all 20 core + 6 original bonus fighters and adds 8 new expansion fighters cleanly', () => {
    expect(CORE_ROSTER).toHaveLength(20);
    expect(BONUS_ROSTER).toHaveLength(14);
    expect(ROSTER).toHaveLength(34);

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

    // Verify all 8 new expansion characters exist with exact expected IDs
    const expectedNewIds = [
      'ORIG_DRAKE',
      'ORIG_FREYA',
      'ORIG_MOMO',
      'PKM_PIKACHU',
      'PKM_MEWTWO',
      'PKM_SNORLAX',
      'DBZ_GOKU_UI',
      'DBZ_FAT_BUU',
    ];
    for (const id of expectedNewIds) {
      expect(ROSTER_MAP[id], `Missing expansion character: ${id}`).toBeDefined();
    }
  });

  it('runs a live BattleStateMachine simulation between expansion fighters without errors', () => {
    const pairs: Array<[string, string]> = [
      ['DBZ_GOKU_UI', 'PKM_PIKACHU'],
      ['ORIG_DRAKE', 'ORIG_FREYA'],
      ['ORIG_MOMO', 'PKM_MEWTWO'],
      ['PKM_SNORLAX', 'DBZ_FAT_BUU'],
    ];

    for (const [p1, p2] of pairs) {
      const bm = new BattleStateMachine({
        p1CharId: p1,
        p2CharId: p2,
        arenaId: 'thousand_sunny_deck',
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

  it('includes all 6 arenas (3 original + Vũ Trụ, Khu Rừng, Lâu Đài) with valid bundled WebP backdrops', async () => {
    const { ARENAS, ARENA_MAP } = await import('./arenas');
    expect(ARENAS).toHaveLength(6);
    for (const aid of [
      'thousand_sunny_deck',
      'chunin_exams_arena',
      'three_kingdoms_courtyard',
      'cosmic_moon_arena',
      'enchanted_forest_glade',
      'royal_castle_plaza',
    ] as const) {
      const a = ARENA_MAP[aid];
      expect(a, `Missing arena ${aid}`).toBeDefined();
      expect(a.imagePath.startsWith('data:image/webp;base64,')).toBe(true);
      const bm = new BattleStateMachine({
        p1CharId: 'DBZ_GOKU_UI',
        p2CharId: 'PKM_MEWTWO',
        arenaId: aid,
        mode: 'VS_AI',
        difficulty: 'NORMAL',
        roundsToWin: 2,
        seed: 7,
      });
      expect(bm.arena.id).toBe(aid);
    }
  });
});
