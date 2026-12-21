import { describe, expect, it, beforeEach } from 'vitest';
import { ARENAS } from '../data/arenas';
import { ROSTER } from '../data/roster';
import {
  getArenaName,
  getArenaSubtitle,
  getCharName,
  getCharPassive,
  getCharSkillName,
  getCharTitle,
  getLang,
  LANG_STORAGE_KEY,
  localizeRuntimeText,
  onLangChange,
  setLang,
  t,
  toggleLang,
} from './i18n';

describe('i18n (Vietnamese <-> English reactive localization)', () => {
  beforeEach(() => {
    setLang('vi');
  });

  it('switches between vi and en, notifies listeners, and interpolates dynamic parameters', () => {
    const events: string[] = [];
    const unsub = onLangChange((l) => events.push(l));

    expect(getLang()).toBe('vi');
    expect(t('menu.modeAiTitle')).toBe('ĐẤU TRƯỜNG AI (OFFLINE)');
    expect(t('menu.statusBadge', { characterCount: 43, stageCount: 11 })).toContain('43 TƯỚNG • 11 SÂN');

    expect(toggleLang()).toBe('en');
    expect(getLang()).toBe('en');
    expect(events).toEqual(['en']);
    expect(t('menu.modeAiTitle')).toBe('VS AI ARENA (OFFLINE)');
    expect(t('menu.modeOnlineTitle')).toBe('ONLINE PVP DUEL');
    expect(t('menu.statusBadge', { characterCount: 43, stageCount: 11 })).toContain('43 FIGHTERS • 11 STAGES');

    expect(toggleLang()).toBe('vi');
    expect(events).toEqual(['en', 'vi']);
    expect(LANG_STORAGE_KEY).toBe('game_lang');
    unsub();
  });

  it('provides complete English translations for all 43 fighters (including exact Batch 5 names) and all 11 stages', () => {
    setLang('en');
    expect(ROSTER).toHaveLength(43);
    expect(ARENAS).toHaveLength(11);

    for (const c of ROSTER) {
      expect(getCharName(c).length).toBeGreaterThan(0);
      expect(getCharTitle(c).length).toBeGreaterThan(0);
      expect(getCharSkillName(c, 't1').length).toBeGreaterThan(0);
      expect(getCharSkillName(c, 't2').length).toBeGreaterThan(0);
      expect(getCharPassive(c.character_id, 'fallback')).not.toBe('fallback');
    }

    const byId = Object.fromEntries(ROSTER.map((c) => [c.character_id, c]));
    expect(getCharName(byId['son_tinh'])).toBe('Son Tinh');
    expect(getCharSkillName(byId['son_tinh'], 't1')).toBe('Boulder Hurl');
    expect(getCharSkillName(byId['son_tinh'], 't2')).toBe('Move Mountains, Fill Seas');
    expect(getCharName(byId['hai_ba_trung'])).toBe('Trung Sisters');
    expect(getCharSkillName(byId['hai_ba_trung'], 't2')).toBe('Me Linh Uprising');
    expect(getCharName(byId['office_lady'])).toBe('Office Lady');
    expect(getCharSkillName(byId['office_lady'], 't2')).toBe('Resignation Letter');
    expect(getCharName(byId['it_guy'])).toBe('IT Engineer');
    expect(getCharSkillName(byId['it_guy'], 't2')).toBe('Blue Screen of Death');
    expect(getCharName(byId['mekong_girl'])).toBe('Mekong Girl');
    expect(getCharSkillName(byId['mekong_girl'], 't2')).toBe('Skyfall Durian');

    const arenaById = Object.fromEntries(ARENAS.map((a) => [a.id, a]));
    for (const a of ARENAS) {
      expect(getArenaName(a).length).toBeGreaterThan(0);
      expect(getArenaSubtitle(a).length).toBeGreaterThan(0);
    }
    expect(getArenaName(arenaById['co_loa_citadel_stage'])).toBe('Co Loa Citadel');
    expect(getArenaName(arenaById['modern_office_stage'])).toBe('Corporate Office');
    expect(getArenaName(arenaById['mekong_mangrove_boat_stage'])).toBe('Mekong Mangrove River');
  });

  it('translates runtime combat banners and server callouts cleanly in EN mode', () => {
    setLang('en');
    expect(localizeRuntimeText('HIỆP 2')).toBe('ROUND 2');
    expect(localizeRuntimeText('CHIẾN ĐẤU!')).toBe('FIGHT!');
    expect(localizeRuntimeText('HẾT GIỜ!')).toBe('TIME OVER!');
    expect(localizeRuntimeText('ĐỠ -65% • +5 SP')).toBe('GUARD -65% • +5 SP');
    expect(localizeRuntimeText('TƯỜNG LỬA PHẢN KÍCH!')).toBe('FIREWALL COUNTER!');
    expect(localizeRuntimeText('Quan sát đối thủ')).toBe('Observing opponent');
    expect(localizeRuntimeText('Đánh Thường (Combo 1/3)')).toBe('Basic Attack (Combo 1/3)');
    expect(localizeRuntimeText('🔥 Chiêu 1: Ném Tảng Cự Thạch')).toBe('🔥 Skill 1: Boulder Hurl');
    expect(localizeRuntimeText('👑 Tuyệt Chiêu: Mê Linh Khởi Nghĩa')).toBe('👑 Ultimate: Me Linh Uprising');
  });
});
