import { ROSTER, ROSTER_MAP } from './roster';
import type { CharacterConfig } from '../engine/types';

export type RosterCategoryId =
  | 'base_roster'
  | 'expansion'
  | 'pet_fighters'
  | 'guest_characters';

export interface CategoryLegendSpec {
  id: RosterCategoryId;
  labelVi: string;
  labelEn: string;
  gradStart: string;
  gradEnd: string;
  accentColor: string;
}

export interface GridSlotPos {
  /** 1-based row (1..3) */
  row: 1 | 2 | 3;
  /** 1-based column (1..15); col 8 is the Center Spine */
  col: number;
  wing: 'left' | 'center' | 'right';
}

export interface CharacterSelectSlotMeta {
  character_id: string;
  display_name: string;
  category: RosterCategoryId;
  grid_slot: GridSlotPos;
  is_locked: boolean;
  is_center_boss?: boolean;
  assets: {
    portrait_crop_pos: string;
    showcase_scale: number;
    showcase_offset_y: number;
    default_facing: 'right' | 'left';
  };
  skills_preview: {
    passive: string;
    tier1: string;
    tier2: string;
  };
}

export interface ComingSoonSlotMeta {
  slot_id: string;
  label: string;
  category: RosterCategoryId;
  grid_slot: GridSlotPos;
  is_locked: true;
  tooltip: string;
}

export const ROSTER_CATEGORIES: CategoryLegendSpec[] = [
  {
    id: 'base_roster',
    labelVi: 'ĐỘI HÌNH CƠ BẢN',
    labelEn: 'BASE ROSTER',
    gradStart: '#5A4668',
    gradEnd: '#2C2236',
    accentColor: '#A98AC4',
  },
  {
    id: 'expansion',
    labelVi: 'GÓI MỞ RỘNG',
    labelEn: 'EXPANSION',
    gradStart: '#8C7A32',
    gradEnd: '#3E3614',
    accentColor: '#E8CB5A',
  },
  {
    id: 'pet_fighters',
    labelVi: 'ĐẤU SĨ THÚ CƯNG',
    labelEn: 'PET FIGHTERS',
    gradStart: '#9C4152',
    gradEnd: '#4A1B24',
    accentColor: '#F06A82',
  },
  {
    id: 'guest_characters',
    labelVi: 'KHÁCH MỜI ĐẶC BIỆT',
    labelEn: 'GUEST CHARACTERS',
    gradStart: '#3C6E99',
    gradEnd: '#183047',
    accentColor: '#66B5F5',
  },
];

export const CATEGORY_MAP: Record<RosterCategoryId, CategoryLegendSpec> = Object.fromEntries(
  ROSTER_CATEGORIES.map((c) => [c.id, c])
) as Record<RosterCategoryId, CategoryLegendSpec>;

/** Grid dimensions: 15 columns (7 Left Wing + 1 Center Spine + 7 Right Wing) × 3 rows */
export const GRID_COLS = 15;
export const GRID_ROWS = 3;
export const CENTER_COL = 8;

/** Concise Vietnamese passive names for clean 1-line Nameplate skill previews */
const PASSIVE_NAMES: Record<string, string> = {
  OP_ZORO: 'Tam Kiếm Haki',
  NR_GAARA: 'Giáp Cát Tuyệt Đối',
  NR_NARUTO: 'Lục Đạo Tiên Nhân',
  NR_SASUKE: 'Rinnegan & Chidori',
  OP_LUFFY: 'Haki Bá Vương',
  TQ_LUBO: 'Chiến Thần Vô Song',
  TQ_QUANVU: 'Võ Thánh Thanh Long',
  TQ_TRIEUVAN: 'Thất Tiến Thất Xuất',
  TQ_TRUONGPHI: 'Vạn Nhân Địch',
  TQ_CHUDU: 'Hỏa Công Xích Bích',
  TQ_TUMAAY: 'Quỷ Tài Thâm Trầm',
  TQ_GIACATLUONG: 'Kỳ Môn Bát Quái',
  OP_LAW: 'Không Gian ROOM',
  NR_KAKASHI: 'Sharingan Sao Chép',
  NR_ITACHI: 'Mangekyou Ảo Thuật',
  OP_SANJI: 'Hắc Cước Hỏa Viêm',
  TQ_TAOTHAO: 'Gian Hùng Ngụy Đế',
  TQ_LUBI: 'Nhân Đức Hán Thất',
  NR_ROCKLEE: 'Bát Môn Độn Giáp',
  OP_MIHAWK: 'Đệ Nhất Kiếm Hào',
  OP_KATAKURI: 'Kiến Văn Thấy Tương Lai',
  TQ_DIEUTHUYEN: 'Bế Nguyệt Mê Hoặc',
  LOL_YASUO: 'Đạo Của Lãng Khách',
  LOL_ZED: 'Khinh Thường Kẻ Yếu',
  LOL_AHRI: 'Hút Hồn Hồ Ly',
  LOL_LEESIN: 'Loạn Đả Vô Ảnh',
  ORIG_DRAKE: 'Cơn Giận Thủy Thủ',
  ORIG_FREYA: 'Hàn Khí Tích Tụ',
  ORIG_MOMO: 'Nhịp Điệu Ngọt Ngào',
  PKM_PIKACHU: 'Tĩnh Điện Tích Tụ',
  PKM_MEWTWO: 'Áp Lực Tâm Linh',
  PKM_SNORLAX: 'Lớp Mỡ Dày',
  DBZ_GOKU_UI: 'Bản Năng Vô Cực',
  DBZ_FAT_BUU: 'Cơ Thể Tái Tạo',
  PET_GINGER_CAT: 'Bản Năng Liều Lĩnh',
  PET_BRITISH_CAT: 'Khí Chất Quý Tộc',
  PET_NATIVE_DOG: 'Bản Lĩnh Giữ Nhà',
  PET_SHIBA_INU: 'Bướng Bỉnh Bất Khuất',
};

/**
 * Per-character framing metadata for Tekken 8 Hero Showcase & Portrait Tiles.
 * Quadrupeds (Char_35–38) and compact/wide fighters receive elevated Y offsets and tuned scales
 * so their faces and bodies align proudly at eye level above the roster grid.
 */
const FRAMING_OVERRIDES: Record<
  string,
  { portraitCropPos?: string; showcaseScale?: number; showcaseOffsetY?: number }
> = {
  // Quadruped Pets — show full silhouette prominently above the roster grid!
  PET_GINGER_CAT: { portraitCropPos: '72% 28%', showcaseScale: 0.96, showcaseOffsetY: -36 },
  PET_BRITISH_CAT: { portraitCropPos: '70% 26%', showcaseScale: 0.96, showcaseOffsetY: -36 },
  PET_NATIVE_DOG: { portraitCropPos: '70% 24%', showcaseScale: 0.96, showcaseOffsetY: -32 },
  PET_SHIBA_INU: { portraitCropPos: '70% 24%', showcaseScale: 0.96, showcaseOffsetY: -32 },
  // Compact / Wide Expansion Fighters
  PKM_PIKACHU: { portraitCropPos: '50% 28%', showcaseScale: 0.94, showcaseOffsetY: -22 },
  PKM_SNORLAX: { portraitCropPos: '50% 24%', showcaseScale: 0.94, showcaseOffsetY: -16 },
  ORIG_DRAKE: { portraitCropPos: '50% 22%', showcaseScale: 0.96, showcaseOffsetY: -12 },
  ORIG_MOMO: { portraitCropPos: '50% 22%', showcaseScale: 0.95, showcaseOffsetY: -14 },
  DBZ_FAT_BUU: { portraitCropPos: '50% 20%', showcaseScale: 0.96, showcaseOffsetY: -10 },
  PKM_MEWTWO: { portraitCropPos: '50% 20%', showcaseScale: 1.0, showcaseOffsetY: 6 },
  DBZ_GOKU_UI: { portraitCropPos: '50% 18%', showcaseScale: 1.04, showcaseOffsetY: 10 },
  ORIG_FREYA: { portraitCropPos: '50% 18%', showcaseScale: 1.02, showcaseOffsetY: 10 },
};

export function resolveCategoryForCharacter(char: CharacterConfig): RosterCategoryId {
  if (char.isQuadruped || char.character_id.startsWith('PET_')) {
    return 'pet_fighters';
  }
  if (char.isCoreRoster) {
    return 'base_roster';
  }
  if (
    char.character_id.startsWith('DBZ_') ||
    char.character_id.startsWith('PKM_') ||
    char.character_id.startsWith('ORIG_')
  ) {
    return 'expansion';
  }
  return 'guest_characters';
}

/**
 * Curated Tekken 8 Symmetrical 15×3 Split-Wing Roster Placement:
 * - Center Spine (Col 8):
 *     Row 1: Son Goku (UI) [Center Boss]
 *     Rows 2–3: Tall 2-row "?" RANDOM tile
 * - Left Wing (Cols 1..7, 21 slots): 19 live fighters + 2 NEW slots on far-left outer edge (Col 1, Rows 2–3)
 * - Right Wing (Cols 9..15, 21 slots): 18 live fighters + 3 NEW slots on far-right outer edge (Col 15, Rows 1–3)
 * Every color group forms clean visual clusters reminiscent of Tekken 8's iconic roster!
 */
const CURATED_SLOTS: Array<{ id: string; row: 1 | 2 | 3; col: number; boss?: boolean }> = [
  // CENTER SPINE (Col 8, Row 1) — Center Crown Fighter
  { id: 'DBZ_GOKU_UI', row: 1, col: 8, boss: true },

  // === LEFT WING (Cols 1..7) ===
  // Row 1 (Cols 1..7): Guests + One Piece & Naruto icons flanking Center Spine
  { id: 'OP_KATAKURI', row: 1, col: 1 },
  { id: 'LOL_YASUO', row: 1, col: 2 },
  { id: 'OP_ZORO', row: 1, col: 3 },
  { id: 'OP_LUFFY', row: 1, col: 4 },
  { id: 'OP_SANJI', row: 1, col: 5 },
  { id: 'NR_NARUTO', row: 1, col: 6 },
  { id: 'NR_SASUKE', row: 1, col: 7 },

  // Row 2 (Cols 2..7; Col 1 is NEW): Guests + One Piece & Naruto Base Roster
  { id: 'LOL_ZED', row: 2, col: 2 },
  { id: 'OP_LAW', row: 2, col: 3 },
  { id: 'OP_MIHAWK', row: 2, col: 4 },
  { id: 'NR_KAKASHI', row: 2, col: 5 },
  { id: 'NR_ITACHI', row: 2, col: 6 },
  { id: 'NR_GAARA', row: 2, col: 7 },

  // Row 3 (Cols 2..7; Col 1 is NEW): Pet Fighters (Cats) + Expansion + Base
  { id: 'PET_GINGER_CAT', row: 3, col: 2 },
  { id: 'PET_BRITISH_CAT', row: 3, col: 3 },
  { id: 'ORIG_DRAKE', row: 3, col: 4 },
  { id: 'ORIG_FREYA', row: 3, col: 5 },
  { id: 'ORIG_MOMO', row: 3, col: 6 },
  { id: 'NR_ROCKLEE', row: 3, col: 7 },

  // === RIGHT WING (Cols 9..15; Col 15 is 3 NEW Coming-Soon DLC tiles) ===
  // Row 1 (Cols 9..14): Tam Quốc Titans + Guest
  { id: 'TQ_LUBO', row: 1, col: 9 },
  { id: 'TQ_QUANVU', row: 1, col: 10 },
  { id: 'TQ_TRIEUVAN', row: 1, col: 11 },
  { id: 'TQ_TRUONGPHI', row: 1, col: 12 },
  { id: 'TQ_DIEUTHUYEN', row: 1, col: 13 },
  { id: 'LOL_AHRI', row: 1, col: 14 },

  // Row 2 (Cols 9..14): Tam Quốc Strategists & Emperors + Guest
  { id: 'TQ_GIACATLUONG', row: 2, col: 9 },
  { id: 'TQ_CHUDU', row: 2, col: 10 },
  { id: 'TQ_TUMAAY', row: 2, col: 11 },
  { id: 'TQ_TAOTHAO', row: 2, col: 12 },
  { id: 'TQ_LUBI', row: 2, col: 13 },
  { id: 'LOL_LEESIN', row: 2, col: 14 },

  // Row 3 (Cols 9..14): Expansion (DBZ + Pokémon) + Pet Fighters (Dogs)
  { id: 'DBZ_FAT_BUU', row: 3, col: 9 },
  { id: 'PKM_MEWTWO', row: 3, col: 10 },
  { id: 'PKM_PIKACHU', row: 3, col: 11 },
  { id: 'PKM_SNORLAX', row: 3, col: 12 },
  { id: 'PET_NATIVE_DOG', row: 3, col: 13 },
  { id: 'PET_SHIBA_INU', row: 3, col: 14 },
];

export const COMING_SOON_SLOTS: ComingSoonSlotMeta[] = [
  {
    slot_id: 'CS_L_R2',
    label: 'NEW',
    category: 'guest_characters',
    grid_slot: { row: 2, col: 1, wing: 'left' },
    is_locked: true,
    tooltip: 'Đấu sĩ khách mời bí ẩn — Sắp ra mắt!',
  },
  {
    slot_id: 'CS_L_R3',
    label: 'NEW',
    category: 'pet_fighters',
    grid_slot: { row: 3, col: 1, wing: 'left' },
    is_locked: true,
    tooltip: 'Đấu sĩ thú cưng mới — Sắp ra mắt!',
  },
  {
    slot_id: 'CS_R_R1',
    label: 'NEW',
    category: 'guest_characters',
    grid_slot: { row: 1, col: 15, wing: 'right' },
    is_locked: true,
    tooltip: 'Khách mời đặc biệt mới — Sắp ra mắt!',
  },
  {
    slot_id: 'CS_R_R2',
    label: 'NEW',
    category: 'expansion',
    grid_slot: { row: 2, col: 15, wing: 'right' },
    is_locked: true,
    tooltip: 'Gói mở rộng mới — Sắp ra mắt!',
  },
  {
    slot_id: 'CS_R_R3',
    label: 'NEW',
    category: 'pet_fighters',
    grid_slot: { row: 3, col: 15, wing: 'right' },
    is_locked: true,
    tooltip: 'Đấu sĩ thú cưng mới — Sắp ra mắt!',
  },
];

function buildCharacterSelectConfig(): CharacterSelectSlotMeta[] {
  const result: CharacterSelectSlotMeta[] = [];
  const placed = new Set<string>();

  for (const slot of CURATED_SLOTS) {
    const char = ROSTER_MAP[slot.id];
    if (!char) continue;
    placed.add(char.character_id);
    const frame = FRAMING_OVERRIDES[char.character_id] ?? {};
    const wing: 'left' | 'center' | 'right' =
      slot.col < CENTER_COL ? 'left' : slot.col > CENTER_COL ? 'right' : 'center';

    result.push({
      character_id: char.character_id,
      display_name: char.name.toUpperCase(),
      category: resolveCategoryForCharacter(char),
      grid_slot: { row: slot.row, col: slot.col, wing },
      is_locked: false,
      is_center_boss: Boolean(slot.boss),
      assets: {
        portrait_crop_pos: frame.portraitCropPos ?? (char.isQuadruped ? '70% 26%' : '50% 18%'),
        showcase_scale: frame.showcaseScale ?? (char.isQuadruped ? 0.96 : 1.06),
        showcase_offset_y: frame.showcaseOffsetY ?? (char.isQuadruped ? -34 : 18),
        default_facing: 'right',
      },
      skills_preview: {
        passive: PASSIVE_NAMES[char.character_id] ?? char.title,
        tier1: char.skills.t1Name,
        tier2: char.skills.t2Name,
      },
    });
  }

  // Defensive safety: ensure any future character added to ROSTER is never accidentally lost
  for (const char of ROSTER) {
    if (placed.has(char.character_id)) continue;
    result.push({
      character_id: char.character_id,
      display_name: char.name.toUpperCase(),
      category: resolveCategoryForCharacter(char),
      grid_slot: { row: 3, col: 15, wing: 'right' },
      is_locked: false,
      assets: {
        portrait_crop_pos: char.isQuadruped ? '70% 26%' : '50% 18%',
        showcase_scale: char.isQuadruped ? 0.96 : 1.06,
        showcase_offset_y: char.isQuadruped ? -34 : 18,
        default_facing: 'right',
      },
      skills_preview: {
        passive: PASSIVE_NAMES[char.character_id] ?? char.title,
        tier1: char.skills.t1Name,
        tier2: char.skills.t2Name,
      },
    });
  }

  return result;
}

export const CHARACTER_SELECT_CONFIG: CharacterSelectSlotMeta[] = buildCharacterSelectConfig();

export const CHARACTER_SELECT_MAP: Record<string, CharacterSelectSlotMeta> = Object.fromEntries(
  CHARACTER_SELECT_CONFIG.map((m) => [m.character_id, m])
);
