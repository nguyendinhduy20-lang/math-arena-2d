#!/usr/bin/env python3
"""
Encodes all high-resolution 2D game assets from public/assets/ (26 character portraits,
26 full-body character sprites, 9 extracted weapon sprites, and 3 panoramic arenas)
into crisp WebP base64 Data URLs split across small TypeScript chunk modules
(each <= 380 KB raw, well under any proxy/gRPC payload limit!) under src/data/assets/,
re-exported cleanly from src/data/bundledAssets.ts.
"""

import base64
import io
import json
from pathlib import Path
from PIL import Image

PUBLIC_ASSETS = Path("/home/antigravity/math-arena-2d/public/assets")
ASSETS_DIR = Path("/home/antigravity/math-arena-2d/src/data/assets")
OUT_TS = Path("/home/antigravity/math-arena-2d/src/data/bundledAssets.ts")

MAX_CHUNK_BYTES = 360 * 1024  # Keep every chunk comfortably under 380 KB raw (~280 KB gzip)


def encode_webp_data_url(img_path: Path, max_h: int, quality: int, lossless: bool = False) -> str:
    im = Image.open(img_path)
    if im.mode not in ("RGB", "RGBA"):
        im = im.convert("RGBA")
    if im.height > max_h:
        scale = max_h / im.height
        nw = max(1, int(round(im.width * scale)))
        im = im.resize((nw, max_h), Image.Resampling.LANCZOS)

    buf = io.BytesIO()
    im.save(buf, format="WEBP", quality=quality, method=5, lossless=lossless)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/webp;base64,{b64}"


def split_dict_into_chunks(data: dict[str, str], max_bytes: int) -> list[dict[str, str]]:
    chunks: list[dict[str, str]] = []
    cur: dict[str, str] = {}
    cur_size = 0
    for k, v in data.items():
        item_size = len(k) + len(v) + 16
        if cur and cur_size + item_size > max_bytes:
            chunks.append(cur)
            cur = {}
            cur_size = 0
        cur[k] = v
        cur_size += item_size
    if cur:
        chunks.append(cur)
    return chunks


def write_chunks(prefix: str, export_prefix: str, data: dict[str, str]) -> list[tuple[str, str]]:
    chunks = split_dict_into_chunks(data, MAX_CHUNK_BYTES)
    results: list[tuple[str, str]] = []
    for idx, chunk in enumerate(chunks, start=1):
        mod_name = f"{prefix}_{idx}"
        export_name = f"{export_prefix}_{idx}"
        out_file = ASSETS_DIR / f"{mod_name}.ts"
        out_file.write_text(
            f"// Auto-generated HD WebP asset chunk ({len(chunk)} items)\n"
            f"export const {export_name}: Record<string, string> = {json.dumps(chunk, indent=2)};\n",
            encoding="utf-8",
        )
        size_kb = out_file.stat().st_size / 1024
        print(f"  -> {out_file.name}: {len(chunk)} items ({size_kb:.1f} KB)")
        results.append((mod_name, export_name))
    return results


def main():
    ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    for old in ASSETS_DIR.glob("*.ts"):
        old.unlink()

    portraits: dict[str, str] = {}
    sprites: dict[str, str] = {}
    weapons: dict[str, str] = {}
    arenas: dict[str, str] = {}

    chars_dir = PUBLIC_ASSETS / "characters"
    for cdir in sorted(chars_dir.glob("Char_*")):
        folder = cdir.name
        p_path = cdir / "portrait.png"
        s_path = cdir / "sprite.png"
        if p_path.exists():
            portraits[folder] = encode_webp_data_url(p_path, max_h=256, quality=90)
        if s_path.exists():
            sprites[folder] = encode_webp_data_url(s_path, max_h=640, quality=90)

    weapons_dir = PUBLIC_ASSETS / "weapons"
    for w_path in sorted(weapons_dir.glob("*.png")):
        key = f"/assets/weapons/{w_path.name}"
        weapons[key] = encode_webp_data_url(w_path, max_h=512, quality=92)

    arenas_dir = PUBLIC_ASSETS / "arenas"
    for a_path in sorted(arenas_dir.glob("*.jpg")):
        aid = a_path.stem
        arenas[aid] = encode_webp_data_url(a_path, max_h=800, quality=86)

    ui_assets: dict[str, str] = {}
    ui_specs_all = [
        # Main Menu (Tekken 8)
        ("main_menu/bg_clash_16x9.png", "bg_clash_16x9", 800, 86),
        ("main_menu/logo_dau_truong_toan_chien_2d.png", "logo_dau_truong_toan_chien_2d", 420, 92),
        ("main_menu/btn_mode_red.png", "btn_mode_red", 280, 92),
        ("main_menu/btn_mode_blue.png", "btn_mode_blue", 280, 92),
        ("main_menu/btn_mode_silver.png", "btn_mode_silver", 280, 92),
        ("main_menu/btn_util_audio.png", "btn_util_audio", 140, 92),
        ("main_menu/btn_util_fullscreen.png", "btn_util_fullscreen", 140, 92),
        # Online Lobby (Tekken 8)
        ("online_lobby/bg_online_lobby_16x9.png", "bg_online_lobby_16x9", 800, 86),
        ("online_lobby/online_panel_red.png", "online_panel_red", 438, 90),
        ("online_lobby/online_panel_blue.png", "online_panel_blue", 438, 90),
        ("online_lobby/online_btn_red.png", "online_btn_red", 190, 92),
        ("online_lobby/online_btn_blue.png", "online_btn_blue", 190, 92),
        ("online_lobby/online_btn_silver.png", "online_btn_silver", 155, 92),
        # Character Select (Tekken 8 — Shared across Offline AI & Online PvP)
        ("char_select/bg_char_select_16x9.png", "bg_char_select_16x9", 800, 86),
        ("char_select/frame_cat_base.png", "frame_cat_base", 228, 92),
        ("char_select/frame_cat_expansion.png", "frame_cat_expansion", 228, 92),
        ("char_select/frame_cat_pet.png", "frame_cat_pet", 228, 92),
        ("char_select/frame_cat_guest.png", "frame_cat_guest", 228, 92),
        ("char_select/frame_cursor_p1.png", "frame_cursor_p1", 262, 92),
        ("char_select/frame_cursor_p2.png", "frame_cursor_p2", 262, 92),
        ("char_select/frame_cursor_locked.png", "frame_cursor_locked", 262, 92),
        ("char_select/frame_cursor_overlap.png", "frame_cursor_overlap", 262, 92),
        # Battle HUD (Tekken 8)
        ("battle_hud/hud_punish_banner.png", "hud_punish_banner", 140, 92),
        ("battle_hud/hud_center_badge.png", "hud_center_badge", 116, 92),
        ("battle_hud/hud_btn_audio.png", "hud_btn_audio", 92, 92),
        ("battle_hud/hud_btn_pause.png", "hud_btn_pause", 92, 92),
        # Math Execution Gate 4-State Choice Frames
        ("math_gate/math_choice_default.png", "math_choice_default", 134, 92),
        ("math_gate/math_choice_hover.png", "math_choice_hover", 134, 92),
        ("math_gate/math_choice_correct.png", "math_choice_correct", 134, 92),
        ("math_gate/math_choice_wrong.png", "math_choice_wrong", 134, 92),
        # Pause Overlay
        ("pause/pause_panel.png", "pause_panel", 560, 88),
        ("pause/pause_btn_blue.png", "pause_btn_blue", 110, 92),
        ("pause/pause_btn_steel.png", "pause_btn_steel", 110, 92),
        ("pause/pause_btn_gold.png", "pause_btn_gold", 110, 92),
        ("pause/pause_btn_red.png", "pause_btn_red", 110, 92),
        # Post-Match Results
        ("results/results_banner_victory.png", "results_banner_victory", 194, 92),
        ("results/results_banner_defeat.png", "results_banner_defeat", 194, 92),
        ("results/results_banner_draw.png", "results_banner_draw", 194, 92),
        ("results/results_rank_hex.png", "results_rank_hex", 222, 92),
        ("results/results_btn_rematch.png", "results_btn_rematch", 132, 92),
        ("results/results_btn_change.png", "results_btn_change", 132, 92),
        ("results/results_btn_menu.png", "results_btn_menu", 132, 92),
    ]
    ui_root = PUBLIC_ASSETS / "ui"
    for rel_path, key, max_h, qual in ui_specs_all:
        p = ui_root / rel_path
        if p.exists():
            ui_assets[key] = encode_webp_data_url(p, max_h=max_h, quality=qual)

    vfx_assets: dict[str, str] = {}
    vfx_dir = PUBLIC_ASSETS / "vfx"
    if vfx_dir.exists():
        for v_path in sorted(vfx_dir.glob("*.png")):
            key = f"/assets/vfx/{v_path.name}"
            vfx_assets[key] = encode_webp_data_url(v_path, max_h=400, quality=88)

    print("[BUNDLED] Generating size-capped asset chunks:")
    p_mods = write_chunks("portraits", "PORTRAITS", portraits)
    s_mods = write_chunks("sprites", "SPRITES", sprites)
    w_mods = write_chunks("weapons", "WEAPONS", weapons)
    v_mods = write_chunks("vfx", "VFX_PACK", vfx_assets)
    a_mods = write_chunks("arenas", "ARENAS", arenas)
    u_mods = write_chunks("ui", "UI_PACK", ui_assets)

    imports: list[str] = []
    for mod_name, export_name in p_mods + s_mods + w_mods + v_mods + a_mods + u_mods:
        imports.append(f"import {{ {export_name} }} from './assets/{mod_name}';")

    def spread_expr(mods: list[tuple[str, str]]) -> str:
        return ", ".join(f"...{export_name}" for _, export_name in mods)

    content = (
        "// Auto-generated by scripts/build_bundled_assets.py — 100% offline HD WebP assets.\n"
        "// Split across small <=380 KB chunk modules so every HTTP asset stays well under proxy limits.\n\n"
        + "\n".join(imports)
        + "\n\n"
        + f"export const PORTRAIT_ASSETS: Record<string, string> = {{ {spread_expr(p_mods)} }};\n"
        + f"export const SPRITE_ASSETS: Record<string, string> = {{ {spread_expr(s_mods)} }};\n"
        + f"export const WEAPON_ASSETS: Record<string, string> = {{ {spread_expr(w_mods)} }};\n"
        + f"export const VFX_ASSETS: Record<string, string> = {{ {spread_expr(v_mods)} }};\n"
        + f"export const ARENA_ASSETS: Record<string, string> = {{ {spread_expr(a_mods)} }};\n"
        + f"export const UI_ASSETS: Record<string, string> = {{ {spread_expr(u_mods)} }};\n"
    )
    OUT_TS.write_text(content, encoding="utf-8")

    print(
        f"[BUNDLED] Done: portraits={len(portraits)}, sprites={len(sprites)}, "
        f"weapons={len(weapons)}, vfx={len(vfx_assets)}, arenas={len(arenas)}, ui={len(ui_assets)} "
        f"-> {len(p_mods)+len(s_mods)+len(w_mods)+len(v_mods)+len(a_mods)+len(u_mods)} chunk modules"
    )


if __name__ == "__main__":
    main()
