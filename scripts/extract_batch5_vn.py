#!/usr/bin/env python3
"""
Batch 5 Vietnamese Content Expansion Asset Pipeline:
- 5 New Fighters (Char_39 .. Char_43) with crisp pure-white background removal,
  anti-fringe alpha cleanup, and face-centered 384x384 portraits:
    Char_39: son_tinh      (Sơn Tinh)
    Char_40: hai_ba_trung  (Hai Bà Trưng — Trưng Trắc & Trưng Nhị cưỡi voi chiến)
    Char_41: office_lady   (Nữ Nhân Viên Văn Phòng)
    Char_42: it_guy        (Nam IT Văn Phòng)
    Char_43: mekong_girl   (Cô Gái Miền Tây)
- 5 Dedicated Weapons under public/assets/weapons/ (RGBA, tip-up normalized for hand anchor):
    weapon_son_tinh_boulder.png
    weapon_hai_ba_trung_banner.png
    weapon_office_lady_files.png
    weapon_it_guy_keyboard.png
    weapon_mekong_girl_basket.png
- 3 New 16:9 Vietnamese Stages under public/assets/arenas/ (1600x900 JPG, corner watermark patched):
    co_loa_citadel_stage.jpg
    modern_office_stage.jpg
    mekong_mangrove_boat_stage.jpg
- 3 New Battle BGM MP3 Tracks under public/assets/audio/ + bgm_catalog.json
"""

import json
import shutil
from collections import deque
from pathlib import Path
from PIL import Image, ImageDraw

ARTIFACT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/418f8ec0-8466-4693-b897-4ad503982a90"
)
RAW_DIR = ARTIFACT_DIR / "scratch" / "batch5_raw"
PUBLIC_ASSETS = Path("/home/antigravity/math-arena-2d/public/assets")

BOULDER_SRC = ARTIFACT_DIR / "weapon_son_tinh_boulder_1797826844687.jpg"

CHAR_SPECS = {
    "Char_39": {
        "id": "son_tinh",
        "file": RAW_DIR / "img_08_8fa7ecc4.png",
        "target_h": 768,
        "head_box": (0.28, 0.00, 0.72, 0.28),
        "crop_mult": 1.38,
        "extra_seeds": [],
        "keep_all_large": False,
        "strip_floor_shadow": False,
    },
    "Char_40": {
        "id": "hai_ba_trung",
        "file": RAW_DIR / "img_01_099ded17.png",
        "target_h": 768,
        # Portrait frames BOTH Trưng Trắc & Trưng Nhị + top of elephant crown clearly!
        "head_box": (0.14, 0.00, 0.72, 0.42),
        "crop_mult": 1.15,
        # Exact enclosed white gaps under reins/elephant legs
        "extra_seeds": [(0.42, 0.85), (0.62, 0.85), (0.574, 0.305), (0.607, 0.323)],
        "keep_all_large": False,
        "strip_floor_shadow": False,
    },
    "Char_41": {
        "id": "office_lady",
        "file": RAW_DIR / "img_04_583261ab.png",
        "target_h": 768,
        "head_box": (0.26, 0.00, 0.74, 0.25),
        "crop_mult": 1.45,
        "extra_seeds": [],
        "keep_all_large": False,
        "strip_floor_shadow": False,
    },
    "Char_42": {
        "id": "it_guy",
        "file": RAW_DIR / "img_07_8c0ebfb9.png",
        "target_h": 768,
        "head_box": (0.28, 0.00, 0.72, 0.25),
        "crop_mult": 1.45,
        "extra_seeds": [(0.473, 0.789)],
        "keep_all_large": False,
        "strip_floor_shadow": True,
    },
    "Char_43": {
        "id": "mekong_girl",
        "file": RAW_DIR / "img_11_b143534f.png",
        "target_h": 768,
        "head_box": (0.26, 0.00, 0.74, 0.26),
        "crop_mult": 1.42,
        "extra_seeds": [(0.473, 0.809)],
        "keep_all_large": False,
        "strip_floor_shadow": True,
    },
}

WEAPON_SPECS = {
    "weapon_son_tinh_boulder.png": {
        "file": BOULDER_SRC,
        "rotate_ccw_90": False,
        "max_dim": 512,
        "extra_seeds": [(0.403, 0.285), (0.641, 0.740)],
        "keep_all_large": False,
        "lum_thresh": 234,
    },
    "weapon_hai_ba_trung_banner.png": {
        "file": RAW_DIR / "img_06_8a65ae99.png",
        # Horizontal spear pointing right -> rotate 90 CCW so spear tip points UP & butt at bottom!
        "rotate_ccw_90": True,
        "max_dim": 560,
        "extra_seeds": [],
        "keep_all_large": False,
        "lum_thresh": 238,
    },
    "weapon_office_lady_files.png": {
        "file": RAW_DIR / "img_13_dee16356.png",
        # Rotate 90 CCW so binder clip handle is at bottom & papers fan upward/forward!
        "rotate_ccw_90": True,
        "max_dim": 512,
        "extra_seeds": [(0.08, 0.50)],
        "keep_all_large": False,
        "lum_thresh": 240,
    },
    "weapon_it_guy_keyboard.png": {
        "file": RAW_DIR / "img_12_ce53ec4e.png",
        # Horizontal handle-left keyboard-right -> rotate 90 CCW so handle at bottom & keyboard UP!
        "rotate_ccw_90": True,
        "max_dim": 560,
        "extra_seeds": [(0.19, 0.65)],
        # Keep floating flying keycaps near top-right of keyboard!
        "keep_all_large": True,
        "lum_thresh": 238,
    },
    "weapon_mekong_girl_basket.png": {
        "file": RAW_DIR / "img_02_133c8d76.png",
        "rotate_ccw_90": False,
        "max_dim": 512,
        # Interior white space inside basket handle arch
        "extra_seeds": [(0.45, 0.14), (0.55, 0.14)],
        "keep_all_large": False,
        "lum_thresh": 238,
    },
}

ARENA_SPECS = {
    "co_loa_citadel_stage": RAW_DIR / "img_09_98b41f75.png",
    "modern_office_stage": RAW_DIR / "img_14_f8917f32.png",
    "mekong_mangrove_boat_stage": RAW_DIR / "img_05_7db6339f.png",
}

BGM_SPECS = {
    "bgm_battle_co_loa_citadel.mp3": RAW_DIR / "co_loa_fortress.mp3",
    "bgm_battle_office_deadline.mp3": RAW_DIR / "deadline_rush.mp3",
    "bgm_battle_mekong_mangrove.mp3": RAW_DIR / "mekong_river_clash.mp3",
}


def extract_clean_rgba(
    src_path: Path,
    extra_seeds: list[tuple[float, float]],
    keep_all_large: bool = False,
    lum_thresh: int = 238,
    sat_thresh: int = 16,
    strip_floor_shadow: bool = False,
) -> Image.Image:
    im = Image.open(src_path).convert("RGBA")
    w, h = im.size
    pix = im.load()
    shadow_y_start = int(h * 0.875)

    def is_bg_pixel(x: int, y: int) -> bool:
        r, g, b, a = pix[x, y]
        if a < 20:
            return True
        sat = max(r, g, b) - min(r, g, b)
        lum = (r + g + b) // 3
        if sat <= sat_thresh and lum >= lum_thresh:
            return True
        if strip_floor_shadow and y >= shadow_y_start and sat <= 22 and lum >= 165:
            return True
        return False

    bg = bytearray(w * h)
    q: deque[tuple[int, int]] = deque()

    def try_seed(x: int, y: int):
        if x < 0 or x >= w or y < 0 or y >= h:
            return
        idx = y * w + x
        if not bg[idx] and is_bg_pixel(x, y):
            bg[idx] = 1
            q.append((x, y))

    for x in range(w):
        try_seed(x, 0)
        try_seed(x, h - 1)
    for y in range(h):
        try_seed(0, y)
        try_seed(w - 1, y)

    for sx_f, sy_f in extra_seeds:
        sx, sy = int(w * sx_f), int(h * sy_f)
        for dy in range(-14, 15, 2):
            for dx in range(-14, 15, 2):
                try_seed(sx + dx, sy + dy)

    while q:
        x, y = q.popleft()
        if x > 0:
            ni = y * w + (x - 1)
            if not bg[ni] and is_bg_pixel(x - 1, y):
                bg[ni] = 1
                q.append((x - 1, y))
        if x + 1 < w:
            ni = y * w + (x + 1)
            if not bg[ni] and is_bg_pixel(x + 1, y):
                bg[ni] = 1
                q.append((x + 1, y))
        if y > 0:
            ni = (y - 1) * w + x
            if not bg[ni] and is_bg_pixel(x, y - 1):
                bg[ni] = 1
                q.append((x, y - 1))
        if y + 1 < h:
            ni = (y + 1) * w + x
            if not bg[ni] and is_bg_pixel(x, y + 1):
                bg[ni] = 1
                q.append((x, y + 1))

    # Clean tiny stray noise specs (like bottom-right Gemini sparkle on white canvas!)
    fg_visited = bytearray(w * h)
    components = []
    for y in range(h):
        row = y * w
        for x in range(w):
            idx = row + x
            if bg[idx] or fg_visited[idx]:
                continue
            comp = []
            cq = deque([(x, y)])
            fg_visited[idx] = 1
            while cq:
                cx, cy = cq.popleft()
                comp.append((cx, cy))
                for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    nx, ny = cx + dx, cy + dy
                    if 0 <= nx < w and 0 <= ny < h:
                        ni = ny * w + nx
                        if not bg[ni] and not fg_visited[ni]:
                            fg_visited[ni] = 1
                            cq.append((nx, ny))
            components.append(comp)

    if components:
        max_size = max(len(c) for c in components)
        min_keep = 450 if keep_all_large else max_size
        for comp in components:
            # Always strip tiny corner watermark specks in bottom-right 8% corner
            avg_x = sum(p[0] for p in comp) / len(comp)
            avg_y = sum(p[1] for p in comp) / len(comp)
            in_watermark_corner = avg_x > w * 0.90 and avg_y > h * 0.88 and len(comp) < max_size * 0.05
            if in_watermark_corner or len(comp) < min_keep:
                for cx, cy in comp:
                    bg[cy * w + cx] = 1

    # Soft 1px white-fringe cleanup on foreground boundary
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    opix = out.load()
    for y in range(h):
        row = y * w
        for x in range(w):
            if bg[row + x]:
                continue
            r, g, b, a = pix[x, y]
            near_bg = False
            for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                nx, ny = x + dx, y + dy
                if 0 <= nx < w and 0 <= ny < h and bg[ny * w + nx]:
                    near_bg = True
                    break
            if near_bg:
                sat = max(r, g, b) - min(r, g, b)
                lum = (r + g + b) // 3
                if sat <= 20 and lum > 192:
                    alpha = int(max(0.0, min(1.0, (250 - lum) / 64.0)) * 255)
                    if alpha < 28:
                        continue
                    opix[x, y] = (int(r * 0.65), int(g * 0.65), int(b * 0.65), alpha)
                else:
                    opix[x, y] = (r, g, b, a)
            else:
                opix[x, y] = (r, g, b, a)

    bbox = out.getbbox()
    if bbox:
        pad = 8
        out = out.crop((
            max(0, bbox[0] - pad),
            max(0, bbox[1] - pad),
            min(out.width, bbox[2] + pad),
            min(out.height, bbox[3] + pad),
        ))
    return out


def make_portrait(sprite: Image.Image, head_box: tuple[float, float, float, float], crop_mult: float) -> Image.Image:
    w, h = sprite.size
    hx0, hy0, hx1, hy1 = head_box
    x0, y0, x1, y1 = int(w * hx0), int(h * hy0), int(w * hx1), int(h * hy1)
    head_region = sprite.crop((x0, y0, x1, y1))
    hb = head_region.getbbox()
    if hb:
        cx = x0 + (hb[0] + hb[2]) // 2
        cy = y0 + (hb[1] + hb[3]) // 2
        span = max(hb[2] - hb[0], hb[3] - hb[1])
        crop_size = max(120, int(span * crop_mult))
    else:
        cx, cy = w // 2, int(h * 0.16)
        crop_size = int(h * 0.34)

    canvas = Image.new("RGBA", (crop_size, crop_size), (0, 0, 0, 0))
    sx0 = cx - crop_size // 2
    sy0 = cy - crop_size // 2
    region = sprite.crop((
        max(0, sx0),
        max(0, sy0),
        min(w, sx0 + crop_size),
        min(h, sy0 + crop_size),
    ))
    canvas.paste(region, (max(0, -sx0), max(0, -sy0)), region)
    return canvas.resize((384, 384), Image.Resampling.LANCZOS)


def process_arena(src_path: Path, out_path: Path) -> None:
    im = Image.open(src_path).convert("RGB")
    w, h = im.size
    # Cleanly remove tiny bottom-right Gemini sparkle watermark with feathered floor patch
    pw, ph = int(w * 0.068), int(h * 0.115)
    dst_x, dst_y = w - pw, h - ph
    patch = im.crop((dst_x - pw, dst_y, dst_x, h))
    mask = Image.new("L", (pw, ph), 255)
    mpix = mask.load()
    fade = max(10, pw // 5)
    for y in range(ph):
        fy = min(1.0, y / fade)
        for x in range(pw):
            fx = min(1.0, x / fade)
            mpix[x, y] = int(255 * fx * fy)
    im.paste(patch, (dst_x, dst_y), mask)
    im = im.resize((1600, 900), Image.Resampling.LANCZOS)
    im.save(out_path, "JPEG", quality=92, optimize=True)
    print(f"[ARENA] {out_path.name}: {im.size} ({out_path.stat().st_size/1024:.1f} KB)")


def build_preview_sheet(chars_root: Path, weapons_root: Path, arenas_root: Path) -> None:
    # Build dark checkerboard verification sheet so we visually confirm 100% clean alpha + exact floor lines!
    sheet = Image.new("RGB", (1600, 1220), (24, 26, 36))
    draw = ImageDraw.Draw(sheet)

    def paste_checker(img_path: Path, x0: int, y0: int, bw: int, bh: int, label: str):
        for cy in range(y0, y0 + bh, 16):
            for cx in range(x0, x0 + bw, 16):
                col = (44, 48, 62) if ((cx // 16 + cy // 16) % 2 == 0) else (32, 35, 46)
                draw.rectangle((cx, cy, min(x0 + bw, cx + 16), min(y0 + bh, cy + 16)), fill=col)
        im = Image.open(img_path).convert("RGBA")
        im.thumbnail((bw - 12, bh - 28), Image.Resampling.LANCZOS)
        px = x0 + (bw - im.width) // 2
        py = y0 + 22 + (bh - 28 - im.height) // 2
        sheet.paste(im, (px, py), im)
        draw.rectangle((x0, y0, x0 + bw - 1, y0 + 20), fill=(12, 14, 20))
        draw.text((x0 + 6, y0 + 4), label, fill=(255, 224, 120))

    # Row 1: 5 extracted character sprites (310px each)
    for idx, (folder, spec) in enumerate(CHAR_SPECS.items()):
        paste_checker(chars_root / folder / "sprite.png", 10 + idx * 318, 10, 310, 320, f"{folder} {spec['id']} sprite")

    # Row 2: 5 portraits + 5 weapons (155px each)
    for idx, (folder, spec) in enumerate(CHAR_SPECS.items()):
        paste_checker(chars_root / folder / "portrait.png", 10 + idx * 158, 340, 152, 180, f"{spec['id']} port")
    for idx, wname in enumerate(WEAPON_SPECS.keys()):
        paste_checker(weapons_root / wname, 810 + idx * 158, 340, 152, 180, wname.replace("weapon_", "").replace(".png", ""))

    # Row 3: 3 Arenas with horizontal Y-ratio guide lines (0.75, 0.80, 0.85, 0.88, 0.90) for exact floorY calibration!
    for idx, aid in enumerate(ARENA_SPECS.keys()):
        ax, ay, aw, ah = 10 + idx * 530, 540, 520, 293
        aim = Image.open(arenas_root / f"{aid}.jpg").convert("RGB").resize((aw, ah), Image.Resampling.LANCZOS)
        sheet.paste(aim, (ax, ay))
        draw.rectangle((ax, ay, ax + aw, ay + 20), fill=(12, 14, 20))
        draw.text((ax + 6, ay + 4), aid, fill=(130, 235, 255))
        for ratio, col in [(0.78, (255, 100, 100)), (0.83, (255, 220, 80)), (0.87, (100, 255, 130)), (0.91, (100, 210, 255))]:
            ly = ay + int(ah * ratio)
            draw.line((ax, ly, ax + aw, ly), fill=col, width=2)
            draw.text((ax + 6, ly - 12), f"y={ratio:.2f}", fill=col)

    out_preview = ARTIFACT_DIR / "scratch" / "batch5_extracted_preview.jpg"
    sheet.save(out_preview, quality=90)
    print(f"[PREVIEW] Saved verification sheet: {out_preview}")


def main():
    chars_root = PUBLIC_ASSETS / "characters"
    weapons_root = PUBLIC_ASSETS / "weapons"
    arenas_root = PUBLIC_ASSETS / "arenas"
    audio_root = PUBLIC_ASSETS / "audio"
    for d in (chars_root, weapons_root, arenas_root, audio_root):
        d.mkdir(parents=True, exist_ok=True)

    # 1. Extract 5 Characters (Char_39 .. Char_43)
    for folder, spec in CHAR_SPECS.items():
        sprite = extract_clean_rgba(
            spec["file"],
            spec["extra_seeds"],
            spec["keep_all_large"],
            strip_floor_shadow=spec["strip_floor_shadow"],
        )
        scale = spec["target_h"] / max(1, sprite.height)
        nw = max(1, int(round(sprite.width * scale)))
        sprite = sprite.resize((nw, spec["target_h"]), Image.Resampling.LANCZOS)
        portrait = make_portrait(sprite, spec["head_box"], spec["crop_mult"])

        cdir = chars_root / folder
        cdir.mkdir(parents=True, exist_ok=True)
        sprite.save(cdir / "sprite.png", "PNG", optimize=True)
        portrait.save(cdir / "portrait.png", "PNG", optimize=True)
        print(f"[CHAR] {folder} ({spec['id']}): sprite={sprite.size}, portrait={portrait.size}")

    # 2. Extract 5 Weapons
    for wname, wspec in WEAPON_SPECS.items():
        wimg = extract_clean_rgba(
            wspec["file"],
            wspec["extra_seeds"],
            wspec["keep_all_large"],
            lum_thresh=wspec["lum_thresh"],
        )
        if wspec["rotate_ccw_90"]:
            wimg = wimg.transpose(Image.Transpose.ROTATE_90)
        wimg.thumbnail((wspec["max_dim"], wspec["max_dim"]), Image.Resampling.LANCZOS)
        out_w = weapons_root / wname
        wimg.save(out_w, "PNG", optimize=True)
        print(f"[WEAPON] {wname}: {wimg.size}")

    # 3. Process 3 Arenas
    for aid, src in ARENA_SPECS.items():
        process_arena(src, arenas_root / f"{aid}.jpg")

    # 4. Copy 3 MP3 BGM Tracks & Write Full bgm_catalog.json
    for dst_name, src in BGM_SPECS.items():
        dst = audio_root / dst_name
        shutil.copy2(src, dst)
        print(f"[BGM] {dst_name}: {dst.stat().st_size / 1024:.1f} KB")

    bgm_catalog = [
        {
            "track_id": "bgm_menu_lobby",
            "title": "Hành Lang Tĩnh Lặng",
            "category": "menu",
            "stage_id": None,
            "file_path": "./assets/audio/hanh_lang_tinh_lang.mp3",
            "base_gain": 0.48,
            "math_break_duck_gain": 0.25,
        },
        {
            "track_id": "bgm_battle_sunny",
            "title": "Ra Khơi Hào Khí",
            "category": "battle",
            "stage_id": "thousand_sunny_deck",
            "file_path": "./assets/audio/ra_khoi_hao_khi.mp3",
            "base_gain": 0.48,
            "math_break_duck_gain": 0.34,
        },
        {
            "track_id": "bgm_battle_chunin",
            "title": "Ý Chí Nhẫn Giả",
            "category": "battle",
            "stage_id": "chunin_exams_arena",
            "file_path": "./assets/audio/y_chi_nhan_gia.mp3",
            "base_gain": 0.48,
            "math_break_duck_gain": 0.34,
        },
        {
            "track_id": "bgm_battle_three_kingdoms",
            "title": "Hùng Ca Cổ Thành",
            "category": "battle",
            "stage_id": "three_kingdoms_courtyard",
            "file_path": "./assets/audio/hung_ca_co_thanh.mp3",
            "base_gain": 0.48,
            "math_break_duck_gain": 0.34,
        },
        {
            "track_id": "bgm_battle_cosmic",
            "title": "Lunar Vanguard",
            "category": "battle",
            "stage_id": "cosmic_moon_arena",
            "file_path": "./assets/audio/lunar_vanguard.mp3",
            "base_gain": 0.48,
            "math_break_duck_gain": 0.34,
        },
        {
            "track_id": "bgm_battle_forest",
            "title": "Sylvan Clash",
            "category": "battle",
            "stage_id": "enchanted_forest_glade",
            "file_path": "./assets/audio/sylvan_clash.mp3",
            "base_gain": 0.48,
            "math_break_duck_gain": 0.34,
        },
        {
            "track_id": "bgm_battle_castle",
            "title": "Royal Fireworks",
            "category": "battle",
            "stage_id": "royal_castle_plaza",
            "file_path": "./assets/audio/royal_fireworks.mp3",
            "base_gain": 0.48,
            "math_break_duck_gain": 0.34,
        },
        {
            "track_id": "bgm_battle_alley",
            "title": "Alley Clash",
            "category": "battle",
            "stage_id": "vietnam_alley_street",
            "file_path": "./assets/audio/alley_clash.mp3",
            "base_gain": 0.48,
            "math_break_duck_gain": 0.34,
        },
        {
            "track_id": "bgm_battle_saigon_yacht",
            "title": "Neon Horizon",
            "category": "battle",
            "stage_id": "saigon_yacht_deck",
            "file_path": "./assets/audio/neon_horizon.mp3",
            "base_gain": 0.48,
            "math_break_duck_gain": 0.34,
        },
        {
            "track_id": "bgm_battle_co_loa_citadel",
            "title": "Hào Khí Cổ Loa",
            "category": "battle",
            "stage_id": "co_loa_citadel_stage",
            "style": "Ancient Vietnamese Orchestral-Rock",
            "mood": ["hào hùng", "cổ đại", "bi tráng"],
            "bpm": 132,
            "file_path": "./assets/audio/bgm_battle_co_loa_citadel.mp3",
            "loop_start_sec": 3.6,
            "loop_end_sec": 122.0,
            "base_gain": 0.65,
            "math_break_duck_gain": 0.34,
        },
        {
            "track_id": "bgm_battle_office_deadline",
            "title": "Chạy Deadline Chiều Muộn",
            "category": "battle",
            "stage_id": "modern_office_stage",
            "style": "Funk Jazz Fusion / Electro-Swing",
            "mood": ["dồn dập", "hài hước", "sôi động"],
            "bpm": 128,
            "file_path": "./assets/audio/bgm_battle_office_deadline.mp3",
            "loop_start_sec": 3.0,
            "loop_end_sec": 116.5,
            "base_gain": 0.62,
            "math_break_duck_gain": 0.32,
        },
        {
            "track_id": "bgm_battle_mekong_mangrove",
            "title": "Nhịp Chèo Rừng Đước",
            "category": "battle",
            "stage_id": "mekong_mangrove_boat_stage",
            "style": "Southern Vietnamese Folk-Rock",
            "mood": ["phóng khoáng", "hào sảng", "vui tươi"],
            "bpm": 122,
            "file_path": "./assets/audio/bgm_battle_mekong_mangrove.mp3",
            "loop_start_sec": 3.2,
            "loop_end_sec": 118.0,
            "base_gain": 0.62,
            "math_break_duck_gain": 0.34,
        },
    ]
    (audio_root / "bgm_catalog.json").write_text(
        json.dumps(bgm_catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"[BGM] Wrote bgm_catalog.json ({len(bgm_catalog)} tracks)")

    build_preview_sheet(chars_root, weapons_root, arenas_root)


if __name__ == "__main__":
    main()
