#!/usr/bin/env python3
"""
Tekken 8 Battle HUD, Math Gate, Pause Overlay, Post-Match Results & App Icon Pipeline:
  1. Cleans & exports the new square Math Clash App Icon to:
     - public/favicon.png (64x64), public/icon-192.png (192x192), public/icon-512.png (512x512)
     - android/app/src/main/res/mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher{,_round,_foreground}.png
  2. Extracts 20 true-alpha Tekken 8 UI components (preserving glowing lightning & sparks with zero black halo):
     - public/assets/ui/battle_hud/: hud_punish_banner, hud_center_badge, hud_btn_audio, hud_btn_pause
     - public/assets/ui/math_gate/:  math_choice_{default,hover,correct,wrong}
     - public/assets/ui/pause/:      pause_panel, pause_btn_{blue,steel,gold,red}
     - public/assets/ui/results/:    results_banner_{victory,defeat,draw}, results_rank_hex, results_btn_{rematch,change,menu}
"""

from collections import deque
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

UPLOAD_DIR = Path("/home/antigravity/upload/5592991e-fe54-4c74-842b-d5afa726f801")
ROOT = Path("/home/antigravity/math-arena-2d")
PUBLIC = ROOT / "public"
ANDROID_RES = ROOT / "android" / "app" / "src" / "main" / "res"
PREVIEW_OUT = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "418f8ec0-8466-4693-b897-4ad503982a90/scratch/battle_ui_assets_preview.jpg"
)

ICON_SRC = UPLOAD_DIR / "Gemini_Generated_Image_740e56882a527c4b.png"
RESULTS_SRC = UPLOAD_DIR / "Gemini_Generated_Image_688a811ff7f08521.png"
PAUSE_SRC = UPLOAD_DIR / "Gemini_Generated_Image_7a4309961c316e0b_(1).png"
HUD_SRC = UPLOAD_DIR / "Gemini_Generated_Image_906dc4f8858e9bb4_(1).png"
MATH_SRC = UPLOAD_DIR / "Gemini_Generated_Image_c4f17271003db7e7.png"


def remove_black_exterior_with_glow(
    crop_rgb: Image.Image,
    interior_mask: Image.Image | None = None,
    solid_thresh: int = 24,
    glow_boost: float = 1.65,
) -> Image.Image:
    """Flood-fill dark/glowing exterior outside solid metallic mask, unpremultiplying neon glow on black."""
    w, h = crop_rgb.size
    px = crop_rgb.load()
    int_px = interior_mask.load() if interior_mask is not None else None

    visited = bytearray(w * h)
    q = deque()

    def seed(x: int, y: int) -> None:
        idx = y * w + x
        if not visited[idx]:
            visited[idx] = 1
            q.append((x, y))

    for x in range(w):
        seed(x, 0)
        seed(x, h - 1)
    for y in range(h):
        seed(0, y)
        seed(w - 1, y)

    while q:
        x, y = q.popleft()
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                idx = ny * w + nx
                if visited[idx]:
                    continue
                if int_px is not None and int_px[nx, ny] > 128:
                    continue
                if interior_mask is None:
                    r, g, b = px[nx, ny]
                    mx, mn = max(r, g, b), min(r, g, b)
                    if mx >= solid_thresh and (mn >= 16 or mx >= 88):
                        continue
                visited[idx] = 1
                q.append((nx, ny))

    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    opx = out.load()
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            if visited[y * w + x]:
                mx = max(r, g, b)
                if mx <= 5:
                    opx[x, y] = (0, 0, 0, 0)
                else:
                    a = min(255, int((mx - 4) * glow_boost))
                    sc = 255.0 / max(a, 1)
                    opx[x, y] = (min(255, int(r * sc)), min(255, int(g * sc)), min(255, int(b * sc)), a)
            else:
                opx[x, y] = (r, g, b, 255)
    return out


def make_poly_mask(w: int, h: int, pts: list[tuple[float, float]]) -> Image.Image:
    s = 2
    m = Image.new("L", (w * s, h * s), 0)
    ImageDraw.Draw(m).polygon([(x * s, y * s) for x, y in pts], fill=255)
    return m.resize((w, h), Image.Resampling.LANCZOS)


def make_skew_mask(w: int, h: int, ix: int, iy: int, skew: int) -> Image.Image:
    return make_poly_mask(
        w,
        h,
        [
            (ix + skew, iy),
            (w - ix, iy),
            (w - ix - skew, h - iy),
            (ix, h - iy),
        ],
    )


def make_oct_mask(w: int, h: int, ix: int, iy: int, ch: int) -> Image.Image:
    return make_poly_mask(
        w,
        h,
        [
            (ix + ch, iy),
            (w - ix - ch, iy),
            (w - ix, iy + ch),
            (w - ix, h - iy - ch),
            (w - ix - ch, h - iy),
            (ix + ch, h - iy),
            (ix, h - iy - ch),
            (ix, iy + ch),
        ],
    )


def make_hex_mask(w: int, h: int, ix: int, iy: int) -> Image.Image:
    cx, cy = w / 2.0, h / 2.0
    rx, ry = w / 2.0 - ix, h / 2.0 - iy
    return make_poly_mask(
        w,
        h,
        [
            (cx, cy - ry),
            (cx + rx, cy - ry * 0.5),
            (cx + rx, cy + ry * 0.5),
            (cx, cy + ry),
            (cx - rx, cy + ry * 0.5),
            (cx - rx, cy - ry * 0.5),
        ],
    )


def clean_app_icon() -> Image.Image:
    """Clean bottom-right Gemini sparkle from 2000x2000 icon by feathered steel-plate patch."""
    im = Image.open(ICON_SRC).convert("RGB").copy()
    # Sparkle sits on bottom-right riveted metal corner ~ x=[1815..1975], y=[1805..1965]
    # Top-right corner plate (x=1815..1980, y=20..185) has matching warm crimson brushed steel!
    top_right = im.crop((1815, 25, 1980, 190)).transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    mask = Image.new("L", top_right.size, 255)
    ImageDraw.Draw(mask).rectangle((0, 0, top_right.width - 1, top_right.height - 1), outline=0, width=18)
    mask = mask.filter(ImageFilter.GaussianBlur(radius=10))
    im.paste(top_right, (1815, 1810), mask)
    return im


def make_round_icon(sq_rgb: Image.Image, size: int) -> Image.Image:
    im = sq_rgb.resize((size, size), Image.Resampling.LANCZOS).convert("RGBA")
    mask = Image.new("L", (size * 2, size * 2), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size * 2 - 1, size * 2 - 1), fill=255)
    mask = mask.resize((size, size), Image.Resampling.LANCZOS)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(im, (0, 0), mask)
    return out


def make_adaptive_foreground(sq_rgb: Image.Image, size: int) -> Image.Image:
    """Android adaptive icon foreground (108dp canvas, 72dp safe center, full-bleed dark carbon fill)."""
    canvas = Image.new("RGBA", (size, size), (9, 12, 18, 255))
    inner = int(round(size * 0.72))
    resized = sq_rgb.resize((inner, inner), Image.Resampling.LANCZOS).convert("RGBA")
    off = (size - inner) // 2
    canvas.paste(resized, (off, off))
    return canvas


def export_icons(icon_rgb: Image.Image) -> None:
    # Web / PWA Icons
    icon_rgb.resize((64, 64), Image.Resampling.LANCZOS).save(PUBLIC / "favicon.png", optimize=True)
    icon_rgb.resize((192, 192), Image.Resampling.LANCZOS).save(PUBLIC / "icon-192.png", optimize=True)
    icon_rgb.resize((512, 512), Image.Resampling.LANCZOS).save(PUBLIC / "icon-512.png", optimize=True)
    print("[ICON] Exported public/favicon.png, public/icon-192.png, public/icon-512.png")

    # Android Launcher Mipmaps
    densities = {
        "mipmap-mdpi": (48, 108),
        "mipmap-hdpi": (72, 162),
        "mipmap-xhdpi": (96, 216),
        "mipmap-xxhdpi": (144, 324),
        "mipmap-xxxhdpi": (192, 432),
    }
    for folder, (legacy_sz, fg_sz) in densities.items():
        d = ANDROID_RES / folder
        if not d.exists():
            continue
        icon_rgb.resize((legacy_sz, legacy_sz), Image.Resampling.LANCZOS).save(d / "ic_launcher.png", optimize=True)
        make_round_icon(icon_rgb, legacy_sz).save(d / "ic_launcher_round.png", optimize=True)
        make_adaptive_foreground(icon_rgb, fg_sz).save(d / "ic_launcher_foreground.png", optimize=True)
    print("[ICON] Updated all Android mipmap-{mdpi..xxxhdpi} launcher icons")


def save_ui(img: Image.Image, folder: str, name: str, out_sz: tuple[int, int]) -> Image.Image:
    out_dir = PUBLIC / "assets" / "ui" / folder
    out_dir.mkdir(parents=True, exist_ok=True)
    res = img.resize(out_sz, Image.Resampling.LANCZOS)
    p = out_dir / f"{name}.png"
    res.save(p, format="PNG", optimize=True)
    print(f"[UI/{folder}] {name}.png: {res.size} ({p.stat().st_size / 1024:.1f} KB)")
    return res


def main() -> None:
    extracted: dict[str, Image.Image] = {}

    # 1. App Icon
    icon_clean = clean_app_icon()
    export_icons(icon_clean)
    extracted["app_icon"] = icon_clean.resize((256, 256), Image.Resampling.LANCZOS).convert("RGBA")

    # 2. Battle HUD Components (906dc4f8858e9bb4_(1).png)
    hud_sheet = Image.open(HUD_SRC).convert("RGB").copy()
    # Wipe bottom-right Gemini sparkle cleanly outside pause button slant
    hpx = hud_sheet.load()
    for y in range(970, 1125):
        for x in range(1855, 2000):
            if x + y > 2922:
                hpx[x, y] = (0, 0, 0)

    c = hud_sheet.crop((48, 878, 868, 1084))
    m = make_skew_mask(c.width, c.height, ix=30, iy=24, skew=58)
    extracted["hud_punish_banner"] = save_ui(
        remove_black_exterior_with_glow(c, m, glow_boost=1.75), "battle_hud", "hud_punish_banner", (560, 140)
    )

    c = hud_sheet.crop((904, 896, 1622, 1070))
    m = make_poly_mask(
        c.width,
        c.height,
        [(46, 16), (c.width - 46, 16), (c.width - 14, c.height / 2), (c.width - 46, c.height - 16), (46, c.height - 16), (14, c.height / 2)],
    )
    extracted["hud_center_badge"] = save_ui(
        remove_black_exterior_with_glow(c, m, glow_boost=1.6), "battle_hud", "hud_center_badge", (480, 116)
    )

    c = hud_sheet.crop((1644, 932, 1796, 1040))
    m = make_skew_mask(c.width, c.height, ix=8, iy=8, skew=26)
    extracted["hud_btn_audio"] = save_ui(
        remove_black_exterior_with_glow(c, m, glow_boost=1.4), "battle_hud", "hud_btn_audio", (140, 92)
    )

    c = hud_sheet.crop((1804, 932, 1954, 1040))
    m = make_skew_mask(c.width, c.height, ix=8, iy=8, skew=26)
    extracted["hud_btn_pause"] = save_ui(
        remove_black_exterior_with_glow(c, m, glow_boost=1.4), "battle_hud", "hud_btn_pause", (140, 92)
    )

    # 3. Math Execution Gate 4-State Choice Frames (c4f17271003db7e7.png)
    math_sheet = Image.open(MATH_SRC).convert("RGB").copy()
    mpx = math_sheet.load()
    for y in range(980, 1125):
        for x in range(1868, 2000):
            mpx[x, y] = (0, 0, 0)

    math_choice_boxes = {
        "math_choice_default": (110, 682, 982, 888),
        "math_choice_hover": (1018, 678, 1894, 888),
        "math_choice_correct": (106, 892, 986, 1094),
        "math_choice_wrong": (1018, 892, 1894, 1086),
    }
    for name, box in math_choice_boxes.items():
        c = math_sheet.crop(box)
        w, h = c.size
        pts = [
            (88, 18), (156, 36), (w - 22, 36), (w - 64, h - 24),
            (152, h - 24), (88, h - 18), (18, h / 2),
        ]
        m = make_poly_mask(w, h, pts)
        extracted[name] = save_ui(
            remove_black_exterior_with_glow(c, m, glow_boost=1.7), "math_gate", name, (540, 134)
        )

    # 4. Pause Menu Components (7a4309961c316e0b_(1).png)
    pause_sheet = Image.open(PAUSE_SRC).convert("RGB")
    c = pause_sheet.crop((124, 54, 1038, 1068))
    m = make_oct_mask(c.width, c.height, ix=22, iy=30, ch=42)
    extracted["pause_panel"] = save_ui(
        remove_black_exterior_with_glow(c, m, glow_boost=1.65), "pause", "pause_panel", (640, 710)
    )

    pause_btns = {
        "pause_btn_blue": (1126, 348, 1874, 492),
        "pause_btn_steel": (1126, 494, 1874, 626),
        "pause_btn_gold": (1126, 634, 1874, 766),
        "pause_btn_red": (1126, 774, 1874, 924),
    }
    for name, box in pause_btns.items():
        c = pause_sheet.crop(box)
        m = make_skew_mask(c.width, c.height, ix=22, iy=14, skew=46)
        extracted[name] = save_ui(
            remove_black_exterior_with_glow(c, m, glow_boost=1.75), "pause", name, (520, 110)
        )

    # 5. Post-Match Results Components (688a811ff7f08521.png)
    res_sheet = Image.open(RESULTS_SRC).convert("RGB").copy()
    rpx = res_sheet.load()
    for y in range(975, 1125):
        for x in range(1865, 2000):
            rpx[x, y] = (0, 0, 0)

    res_banners = {
        "results_banner_victory": (36, 48, 678, 282),
        "results_banner_defeat": (680, 56, 1314, 282),
        "results_banner_draw": (1316, 48, 1958, 286),
    }
    for name, box in res_banners.items():
        c = res_sheet.crop(box)
        m = make_skew_mask(c.width, c.height, ix=22, iy=22, skew=66)
        extracted[name] = save_ui(
            remove_black_exterior_with_glow(c, m, glow_boost=1.75), "results", name, (540, 194)
        )

    # Hexagonal Rank Badge Frame (stop cleanly above score pills below at y=632)
    c = res_sheet.crop((1436, 304, 1806, 632))
    m = make_hex_mask(c.width, c.height, ix=42, iy=18)
    extracted["results_rank_hex"] = save_ui(
        remove_black_exterior_with_glow(c, m, glow_boost=1.65), "results", "results_rank_hex", (250, 222)
    )

    # 3 Post-Match Action Buttons
    res_btns = {
        "results_btn_rematch": (106, 896, 696, 1094),
        "results_btn_change": (700, 908, 1290, 1084),
        "results_btn_menu": (1304, 922, 1894, 1072),
    }
    for name, box in res_btns.items():
        c = res_sheet.crop(box)
        m = make_skew_mask(c.width, c.height, ix=22, iy=18, skew=48)
        extracted[name] = save_ui(
            remove_black_exterior_with_glow(c, m, glow_boost=1.75), "results", name, (420, 132)
        )

    # 6. Visual QA Composite Preview Sheet
    PREVIEW_OUT.parent.mkdir(parents=True, exist_ok=True)
    canvas = Image.new("RGBA", (1600, 1180), (12, 16, 24, 255))

    def paste_fit(key: str, x: int, y: int, w: int) -> None:
        im = extracted[key]
        h = int(round(im.height * w / im.width))
        canvas.alpha_composite(im.resize((w, h), Image.Resampling.LANCZOS), (x, y))

    # Row 1: App Icon + 3 Post-Match Banners + Rank Hex
    paste_fit("app_icon", 20, 20, 190)
    paste_fit("results_banner_victory", 230, 30, 380)
    paste_fit("results_banner_defeat", 625, 30, 380)
    paste_fit("results_banner_draw", 1020, 30, 380)
    paste_fit("results_rank_hex", 1418, 22, 160)

    # Row 2: 4 Math Choice States
    paste_fit("math_choice_default", 20, 250, 375)
    paste_fit("math_choice_hover", 415, 250, 375)
    paste_fit("math_choice_correct", 810, 250, 375)
    paste_fit("math_choice_wrong", 1205, 250, 375)

    # Row 3: Battle HUD components
    paste_fit("hud_punish_banner", 20, 380, 440)
    paste_fit("hud_center_badge", 485, 385, 420)
    paste_fit("hud_btn_audio", 930, 398, 120)
    paste_fit("hud_btn_pause", 1070, 398, 120)
    paste_fit("results_btn_rematch", 1220, 378, 355)

    # Row 4: Pause Panel + 4 Pause Buttons + Results Change/Menu Buttons
    paste_fit("pause_panel", 20, 520, 520)
    paste_fit("pause_btn_blue", 575, 530, 470)
    paste_fit("pause_btn_steel", 575, 650, 470)
    paste_fit("pause_btn_gold", 575, 770, 470)
    paste_fit("pause_btn_red", 575, 890, 470)
    paste_fit("results_btn_change", 1085, 550, 460)
    paste_fit("results_btn_menu", 1085, 720, 460)

    canvas.convert("RGB").save(PREVIEW_OUT, format="JPEG", quality=92)
    print(f"[PREVIEW] Saved composite: {PREVIEW_OUT}")


if __name__ == "__main__":
    main()
