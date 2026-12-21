import { ROSTER } from '../data/roster';
import type { ArenaConfig, CharacterConfig } from '../engine/types';
import viLocale from './locales/vi.json';
import enLocale from './locales/en.json';

export type GameLang = 'vi' | 'en';

export const LANG_STORAGE_KEY = 'game_lang';

type Dict = Record<string, unknown>;

const LOCALES: Record<GameLang, Dict> = {
  vi: viLocale as Dict,
  en: enLocale as Dict,
};

type LangListener = (lang: GameLang) => void;

const listeners = new Set<LangListener>();

function loadInitialLang(): GameLang {
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(LANG_STORAGE_KEY) : null;
    if (saved === 'en' || saved === 'vi') return saved;
  } catch {
    // Ignore storage access errors in restricted webviews/tests
  }
  return 'vi';
}

let currentLang: GameLang = loadInitialLang();

function lookupPath(dict: Dict, key: string): string | undefined {
  const parts = key.split('.');
  let node: unknown = dict;
  for (const part of parts) {
    if (node && typeof node === 'object' && part in (node as Dict)) {
      node = (node as Dict)[part];
    } else {
      return undefined;
    }
  }
  return typeof node === 'string' ? node : undefined;
}

export function getLang(): GameLang {
  return currentLang;
}

export function t(key: string, params?: Record<string, string | number>): string {
  const raw = lookupPath(LOCALES[currentLang], key) ?? lookupPath(LOCALES.vi, key) ?? key;
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, name: string) =>
    params[name] !== undefined ? String(params[name]) : `{${name}}`
  );
}

export function syncDocumentLocale(): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = currentLang;
  document.title = t('app.title');
  const appEl = document.getElementById('app');
  if (appEl) appEl.setAttribute('aria-label', t('app.ariaLabel'));

  const pg = document.getElementById('portrait-guard');
  if (pg) {
    const h2 = pg.querySelector('h2');
    const p = pg.querySelector('p');
    const btn = pg.querySelector('#btn-force-landscape');
    if (h2) h2.textContent = t('portrait.title');
    if (p) p.textContent = t('portrait.desc');
    if (btn) btn.textContent = t('portrait.lockBtn');
  }
}

export function setLang(lang: GameLang): void {
  if (lang !== 'vi' && lang !== 'en') return;
  const changed = currentLang !== lang;
  currentLang = lang;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LANG_STORAGE_KEY, lang);
    }
  } catch {
    // Ignore storage quota / sandbox errors
  }
  syncDocumentLocale();
  if (changed) {
    for (const cb of listeners) {
      try {
        cb(lang);
      } catch {
        // Never allow one listener failure to stop UI updates
      }
    }
  }
}

export function toggleLang(): GameLang {
  const next: GameLang = currentLang === 'vi' ? 'en' : 'vi';
  setLang(next);
  return next;
}

export function onLangChange(listener: LangListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// ============================================================================
// CHARACTER & ARENA LOCALIZATION HELPERS (43 Fighters • 11 Arenas)
// ============================================================================

export function getCharName(char: CharacterConfig): string {
  if (currentLang === 'vi') return char.name;
  return lookupPath(LOCALES.en, `characters.${char.character_id}.name`) ?? char.name;
}

export function getCharTitle(char: CharacterConfig): string {
  if (currentLang === 'vi') return char.title;
  return lookupPath(LOCALES.en, `characters.${char.character_id}.title`) ?? char.title;
}

export function getCharWeaponDesc(char: CharacterConfig): string {
  if (currentLang === 'vi') return char.weaponDescription;
  return lookupPath(LOCALES.en, `characters.${char.character_id}.weapon`) ?? char.weaponDescription;
}

export function getCharPassive(charId: string, fallbackVi: string): string {
  if (currentLang === 'vi') return fallbackVi;
  return lookupPath(LOCALES.en, `characters.${charId}.passive`) ?? fallbackVi;
}

export function getCharSkillName(char: CharacterConfig, tier: 't1' | 't2'): string {
  const fallback = tier === 't1' ? char.skills.t1Name : char.skills.t2Name;
  if (currentLang === 'vi') return fallback;
  return lookupPath(LOCALES.en, `characters.${char.character_id}.${tier}`) ?? fallback;
}

export function getCharExtraMove(charId: string, kind: 'basic' | 'counter'): string | undefined {
  return lookupPath(LOCALES[currentLang], `characters.${charId}.${kind}`);
}

export function getArenaName(arena: ArenaConfig): string {
  if (currentLang === 'vi') return arena.name;
  return lookupPath(LOCALES.en, `arenas.${arena.id}.name`) ?? arena.name;
}

export function getArenaSubtitle(arena: ArenaConfig): string {
  if (currentLang === 'vi') return arena.subtitle;
  return lookupPath(LOCALES.en, `arenas.${arena.id}.subtitle`) ?? arena.subtitle;
}

// ============================================================================
// RUNTIME COMBAT / SERVER TEXT LOCALIZATION (Seamless VI <-> EN in Offline & PvP)
// ============================================================================

const RUNTIME_EXACT_EN: Record<string, string> = {
  'CHIẾN ĐẤU!': 'FIGHT!',
  'HẾT GIỜ!': 'TIME OVER!',
  'K.O.!': 'K.O.!',
  'HÒA!': 'DRAW!',
  'TRANH CHIÊU!': 'CLASH BREAK!',
  'COUNTER MATH SẴN SÀNG': 'COUNTER MATH READY',
  'NÉ ĐÒN!': 'EVADE!',
  'PHẢN ĐÒN!': 'PARRY!',
  'DỰNG VÁCH CHẮN SÓNG!': 'TIDAL BULWARK!',
  'THIẾT TƯỢNG HỘ GIÁ!': 'IRON ELEPHANT GUARD!',
  'TỪ CHỐI TĂNG CA!': 'OVERTIME REJECTED!',
  'TƯỜNG LỬA PHẢN KÍCH!': 'FIREWALL COUNTER!',
  'NÓN LÁ HẤT ĐÒN!': 'CONICAL HAT DEFLECT!',
  'ĐỠ -65% • +5 SP': 'GUARD -65% • +5 SP',
  'PHẢN CÔNG +20%!': 'PUNISH +20%!',
  '⚡ CHÍ MẠNG 1.25×!': '⚡ CRIT 1.25×!',
  'TUYỆT CHIÊU!': 'ULTIMATE!',
  'KỸ NĂNG!': 'SKILL 1!',
  'LỘC MIỆT VƯỜN': 'ORCHARD BOUNTY',
  'PHẢN CHẤN -5% HP • PHẢN CÔNG +20%!': 'RECOIL -5% HP • PUNISH +20%!',
  'CƠ HỘI PHẢN CÔNG +20% DMG!': 'PUNISH WINDOW +20% DMG!',
  'Đang áp sát mục tiêu': 'Closing in on target',
  'Đang quan sát': 'Observing opponent',
  'Quan sát đối thủ': 'Observing opponent',
  'Đang kết nối...': 'Connecting...',
  'Đánh Thường': 'Basic Attack',
  'Đang giải toán tụ chiêu...': 'Solving math gate...',
  '⚡ Tranh chiêu Counter Math!': '⚡ Counter Math Clash!',
  '🛡 Thủ thế chống chiêu': '🛡 Guarding incoming skill',
  '💫 Bị choáng!': '💫 Staggered!',
  '⚡ Đang xả đòn!': '⚡ Unleashing strike!',
  '💫 Choáng • Không thể đỡ': '💫 Staggered • Guard Broken',
  'Hồi phục tư thế': 'Recovering stance',
  '🛡 Chuyển thế phòng thủ': '🛡 Switching to guard',
  '💨 Lùi nhịp tái định vị': '💨 Repositioning back',
  '⚡ Trừng phạt phản công (+20% DMG)!': '⚡ Punish Counter (+20% DMG)!',
  '🛡 Tự động Đỡ đòn (-65% DMG)': '🛡 Auto-Guarding (-65% DMG)',
  '👑 Tụ lực Tuyệt Chiêu!': '👑 Charging Ultimate!',
  '🔥 Tụ lực Kỹ Năng Cấp 1!': '🔥 Charging Skill 1!',
  '⚡ Lướt áp sát mục tiêu': '⚡ Dashing toward target',
  '⚔ Đang áp sát tầm đánh': '⚔ Closing into strike range',
  '💨 Giữ khoảng cách chiến thuật': '💨 Tactical spacing',
  '🛡 Giữ thế phòng thủ': '🛡 Holding guard stance',
  '⚔ Áp sát tung đòn': '⚔ Advancing to strike',
  '🛡 Chờ nhịp ra đòn': '🛡 Waiting for opening',
  'Dữ liệu gói tin không hợp lệ.': 'Invalid packet data.',
  'Phiên thi đấu cũ đã hết hạn. Vui lòng vào lại phòng.': 'Session expired. Please rejoin the room.',
  'Mất kết nối máy chủ quá lâu. Bấm "Kết nối lại" để vào lại trận.': 'Server connection timed out. Tap "Reconnect" to rejoin.',
  'Không thể kết nối máy chủ Online (vui lòng nhập địa chỉ máy chủ hoặc bấm "Kết nối lại").':
    'Unable to reach Online server (check server address or tap "Reconnect").',
  'Địa chỉ máy chủ không hợp lệ (VD: https://ten-server.run.app hoặc 192.168.1.5:5173).':
    'Invalid server address (e.g. https://math-arena-2d.cloud.run or 192.168.1.5:5173).',
};

let cachedViToEnTerms: Array<[string, string]> | null = null;

function getViToEnTermList(): Array<[string, string]> {
  if (cachedViToEnTerms) return cachedViToEnTerms;
  const map = new Map<string, string>();
  for (const c of ROSTER) {
    const enName = lookupPath(LOCALES.en, `characters.${c.character_id}.name`);
    const enT1 = lookupPath(LOCALES.en, `characters.${c.character_id}.t1`);
    const enT2 = lookupPath(LOCALES.en, `characters.${c.character_id}.t2`);
    if (enName && enName !== c.name) {
      map.set(c.name, enName);
      map.set(c.name.toUpperCase(), enName.toUpperCase());
    }
    if (enT1 && enT1 !== c.skills.t1Name) {
      map.set(c.skills.t1Name, enT1);
      map.set(c.skills.t1Name.toUpperCase(), enT1.toUpperCase());
    }
    if (enT2 && enT2 !== c.skills.t2Name) {
      map.set(c.skills.t2Name, enT2);
      map.set(c.skills.t2Name.toUpperCase(), enT2.toUpperCase());
    }
  }
  cachedViToEnTerms = Array.from(map.entries()).sort((a, b) => b[0].length - a[0].length);
  return cachedViToEnTerms;
}

function translateEmbeddedViTerm(text: string): string {
  const list = getViToEnTermList();
  let out = text;
  for (const [viTerm, enTerm] of list) {
    if (viTerm.length >= 3 && out.includes(viTerm)) {
      out = out.split(viTerm).join(enTerm);
    }
  }
  return out;
}

export function localizeRuntimeText(raw: string): string {
  if (!raw || currentLang === 'vi') return raw;
  const exact = RUNTIME_EXACT_EN[raw];
  if (exact) return exact;

  // Dynamic round banners: "HIỆP 2" -> "ROUND 2", "K.O.! — X THẮNG" -> "K.O.! — X WINS"
  const roundMatch = raw.match(/^HIỆP (\d+)$/);
  if (roundMatch) return `ROUND ${roundMatch[1]}`;

  if (raw.startsWith('⚔ Tung Đánh Thường')) {
    return raw.replace('⚔ Tung Đánh Thường', '⚔ Basic Attack');
  }
  if (raw.startsWith('⚔ Đánh Thường')) {
    return raw.replace('⚔ Đánh Thường', '⚔ Basic Attack');
  }
  if (raw.startsWith('Đánh Thường')) {
    return raw.replace('Đánh Thường', 'Basic Attack');
  }
  if (raw.startsWith('🔥 Chiêu 1: ')) {
    const skill = translateEmbeddedViTerm(raw.slice('🔥 Chiêu 1: '.length));
    return `🔥 Skill 1: ${skill}`;
  }
  if (raw.startsWith('👑 Tuyệt Chiêu: ')) {
    const skill = translateEmbeddedViTerm(raw.slice('👑 Tuyệt Chiêu: '.length));
    return `👑 Ultimate: ${skill}`;
  }
  if (raw.startsWith('⏳ Chờ quyết định: ')) {
    const act = localizeRuntimeText(raw.slice('⏳ Chờ quyết định: '.length));
    return `⏳ Awaiting decision: ${act}`;
  }

  let out = raw;
  if (out.includes('THẮNG HIỆP!')) {
    out = out.replace('THẮNG HIỆP!', 'WINS THE ROUND!');
  }
  if (out.includes('GIẢI ĐÚNG')) {
    out = out.replace('GIẢI ĐÚNG', 'SOLVED RIGHT');
  }
  if (out.includes('GIẢI SAI')) {
    out = out.replace('GIẢI SAI', 'WRONG ANSWER');
  }
  if (out.includes('HỤT ĐÒN')) {
    out = out.replace('HỤT ĐÒN', 'WHIFFED').replace('CHUYỂN ĐÒN TIẾP!', 'NEXT MOVE!');
  }
  if (out.includes('Không tìm thấy phòng')) {
    out = out.replace('Không tìm thấy phòng', 'Room not found:');
  }
  if (out.includes('đã đầy hoặc đang thi đấu')) {
    out = out.replace('Phòng', 'Room').replace('đã đầy hoặc đang thi đấu.', 'is full or already in battle.');
  }
  if (out.includes('đã ngắt kết nối') || out.includes('đã rời phòng')) {
    return 'Your opponent disconnected or left the room.';
  }
  if (out.includes('App APK đang chạy Offline')) {
    return 'Offline APK mode: Enter the Online server URL below (e.g. https://math-arena-2d.cloud.run) and tap Connect.';
  }
  return translateEmbeddedViTerm(out);
}
