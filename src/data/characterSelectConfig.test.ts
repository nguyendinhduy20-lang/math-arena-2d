import { describe, expect, it } from 'vitest';
import {
  CATEGORY_MAP,
  CENTER_COL,
  CHARACTER_SELECT_CONFIG,
  CHARACTER_SELECT_MAP,
  COMING_SOON_SLOTS,
  GRID_COLS,
  GRID_ROWS,
  ROSTER_CATEGORIES,
} from './characterSelectConfig';
import { ROSTER, ROSTER_MAP } from './roster';

describe('Tekken 8 AAA Character Select Config (15x3 Split-Wing Grid)', () => {
  it('maps all 38 playable fighters 1-to-1 with ROSTER and fills every 15x3 slot cleanly without collisions', () => {
    expect(GRID_COLS).toBe(15);
    expect(GRID_ROWS).toBe(3);
    expect(CENTER_COL).toBe(8);
    expect(CHARACTER_SELECT_CONFIG).toHaveLength(ROSTER.length);

    const occupied = new Set<string>();

    // Reserve Center Spine Rows 2 & 3 for the tall 2-row "?" RANDOM tile
    occupied.add(`2:${CENTER_COL}`);
    occupied.add(`3:${CENTER_COL}`);

    const seenCharIds = new Set<string>();
    for (const meta of CHARACTER_SELECT_CONFIG) {
      expect(ROSTER_MAP[meta.character_id], `Unknown charId: ${meta.character_id}`).toBeDefined();
      expect(seenCharIds.has(meta.character_id), `Duplicate charId: ${meta.character_id}`).toBe(false);
      seenCharIds.add(meta.character_id);

      const { row, col, wing } = meta.grid_slot;
      expect(row).toBeGreaterThanOrEqual(1);
      expect(row).toBeLessThanOrEqual(GRID_ROWS);
      expect(col).toBeGreaterThanOrEqual(1);
      expect(col).toBeLessThanOrEqual(GRID_COLS);

      if (col < CENTER_COL) expect(wing).toBe('left');
      else if (col > CENTER_COL) expect(wing).toBe('right');
      else expect(wing).toBe('center');

      const key = `${row}:${col}`;
      expect(occupied.has(key), `Grid collision at ${key} for ${meta.character_id}`).toBe(false);
      occupied.add(key);

      expect(CATEGORY_MAP[meta.category], `Invalid category: ${meta.category}`).toBeDefined();
      expect(meta.display_name.trim().length).toBeGreaterThan(0);
      expect(meta.skills_preview.passive.trim().length).toBeGreaterThan(0);
      expect(meta.skills_preview.tier1.trim().length).toBeGreaterThan(0);
      expect(meta.skills_preview.tier2.trim().length).toBeGreaterThan(0);
      expect(meta.assets.showcase_scale).toBeGreaterThan(0.5);
      expect(meta.assets.portrait_crop_pos.length).toBeGreaterThan(0);
    }

    for (const cs of COMING_SOON_SLOTS) {
      expect(cs.is_locked).toBe(true);
      const { row, col } = cs.grid_slot;
      const key = `${row}:${col}`;
      expect(occupied.has(key), `Coming Soon collision at ${key} for ${cs.slot_id}`).toBe(false);
      occupied.add(key);
      expect(CATEGORY_MAP[cs.category]).toBeDefined();
    }

    // All 15 * 3 = 45 cells are symmetrically occupied (38 playable + 5 NEW + 2-row RANDOM spine)
    expect(occupied.size).toBe(GRID_COLS * GRID_ROWS);
  });

  it('places Son Goku (UI) in the Center Spine Row 1 boss slot and populates all 4 legend categories', () => {
    const goku = CHARACTER_SELECT_MAP['DBZ_GOKU_UI'];
    expect(goku).toBeDefined();
    expect(goku.grid_slot).toEqual({ wing: 'center', row: 1, col: CENTER_COL });
    expect(goku.is_center_boss).toBe(true);

    expect(ROSTER_CATEGORIES).toHaveLength(4);
    for (const cat of ROSTER_CATEGORIES) {
      const members = CHARACTER_SELECT_CONFIG.filter((m) => m.category === cat.id);
      expect(members.length, `Category ${cat.id} should have playable fighters`).toBeGreaterThan(0);
    }
  });

  it('applies dedicated elevated framing metadata to all 4 quadruped pet fighters and all 5 Vietnamese legends', () => {
    expect(CHARACTER_SELECT_CONFIG).toHaveLength(43);
    expect(COMING_SOON_SLOTS).toHaveLength(0);

    const petIds = ['PET_GINGER_CAT', 'PET_BRITISH_CAT', 'PET_NATIVE_DOG', 'PET_SHIBA_INU'];
    for (const id of petIds) {
      const cfg = CHARACTER_SELECT_MAP[id];
      expect(cfg, `Missing config for ${id}`).toBeDefined();
      expect(cfg.category).toBe('pet_fighters');
      expect(cfg.assets.showcase_offset_y).toBeLessThan(0);
      expect(cfg.assets.portrait_crop_pos).not.toBe('50% 18%');
    }

    const vnIds = ['son_tinh', 'hai_ba_trung', 'office_lady', 'it_guy', 'mekong_girl'];
    for (const id of vnIds) {
      const cfg = CHARACTER_SELECT_MAP[id];
      expect(cfg, `Missing VN config for ${id}`).toBeDefined();
      expect(cfg.category).toBe('guest_characters');
      expect(cfg.grid_slot.wing).toBe('right');
      expect(cfg.grid_slot.col).toBeGreaterThanOrEqual(14);
    }
    expect(CHARACTER_SELECT_MAP['hai_ba_trung'].assets.showcase_offset_y).toBeLessThan(0);
  });
});
