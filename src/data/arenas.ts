import type { ArenaConfig, ArenaId } from '../engine/types';
import { ARENA_ASSETS } from './bundledAssets';

export const ARENAS: ArenaConfig[] = [
  {
    id: 'thousand_sunny_deck',
    name: 'Thousand Sunny Deck',
    subtitle: 'Võ đài la bàn gỗ • Boong tàu Hải Tặc Mũ Rơm',
    universe: 'ONE_PIECE',
    imagePath: ARENA_ASSETS['thousand_sunny_deck'] || '/assets/arenas/thousand_sunny_deck.jpg',
    floorYRatio: 0.72,
    centerXRatio: 0.44,
    ambientTint: 'rgba(255, 226, 150, 0.08)',
    floorShadowColor: 'rgba(28, 16, 8, 0.45)',
    particleType: 'ocean_sparkle',
    bgmTrack: 'sunny',
  },
  {
    id: 'chunin_exams_arena',
    name: 'Đấu Trường Thi Chunin',
    subtitle: 'Võ đài cát la bàn • Khán đài ngói xanh Konoha',
    universe: 'NARUTO',
    imagePath: ARENA_ASSETS['chunin_exams_arena'] || '/assets/arenas/chunin_exams_arena.jpg',
    floorYRatio: 0.785,
    centerXRatio: 0.50,
    ambientTint: 'rgba(230, 198, 130, 0.08)',
    floorShadowColor: 'rgba(42, 30, 15, 0.48)',
    particleType: 'sand_leaves',
    bgmTrack: 'chunin',
  },
  {
    id: 'three_kingdoms_courtyard',
    name: 'Cổ Thành Tam Quốc',
    subtitle: 'Đài Bát Quái Âm Dương • Cờ Ngụy-Thục-Ngô & Chậu lửa',
    universe: 'THREE_KINGDOMS',
    imagePath: ARENA_ASSETS['three_kingdoms_courtyard'] || '/assets/arenas/three_kingdoms_courtyard.jpg',
    floorYRatio: 0.715,
    centerXRatio: 0.495,
    ambientTint: 'rgba(255, 165, 85, 0.08)',
    floorShadowColor: 'rgba(22, 12, 8, 0.52)',
    particleType: 'fire_embers',
    bgmTrack: 'three_kingdoms',
  },
];

export const ARENA_MAP: Record<ArenaId, ArenaConfig> = ARENAS.reduce((acc, a) => {
  acc[a.id] = a;
  return acc;
}, {} as Record<ArenaId, ArenaConfig>);
