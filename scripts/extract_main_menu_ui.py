#!/usr/bin/env python3
"""
Tekken 8 Main Menu UI Asset Pipeline:
Processes the 3 high-res uploaded assets into public/assets/ui/main_menu/:
  - bg_clash_16x9.png               (1600x900 Key Art, bottom-right watermark patched cleanly)
  - logo_dau_truong_toan_chien_2d.png (True-alpha trimmed metallic VI logo + fiery 2D glow)
  - mode_buttons_sheet.png          (True-alpha cleaned full sprite sheet)
  - btn_mode_red.png                (Crimson-energy skewed steel frame — AI Arena)
  - btn_mode_blue.png               (Electric-blue skewed steel frame — Online PvP)
  - btn_mode_silver.png             (Silver-carbon skewed steel frame — Secondary/Default)
  - btn_util_audio.png              (Skewed metallic Audio button frame)
  - btn_util_fullscreen.png         (Skewed metallic Fullscreen button frame)
"""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

UPLOAD_DIR = Path("/home/antigravity/upload/fd4334a0-1173-4c54-86fa-c180d40c71d7")
OUT_DIR = Path("/home/antigravity/math-arena-2d/public/assets/ui/main_menu")
PREVIEW_OUT = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "418f8ec0-8466-4693-b897-4ad503982a90/scratch/main_menu_assets_preview.jpg"
)

BG_SRC = UPLOAD_DIR / "Gemini_Generated_Image_18681aee26bae2a0_(2).png"
LOGO_SRC = UPLOAD_DIR / "Gemini_Generated_Image_18681aee26bae2a0_(1).png"
SHEET_SRC = UPLOAD_DIR / "Gemini_Generated_Image_18681aee26bae2a0.png"


def patch_bg_watermark(im: Image.Image) -> Image.Image:
    """Cleanly remove bottom-right Gemini sparkle from 2000x1125 key art with feathered patch."""
    out = im.convert("RGB").copy()
    w, h = out.size
    # Bottom-right sparkle sits around x=[1850..1980], y=[980..1100]
    pw, ph = int(w * 0.085), int(h * 0.13)
    dx, dy = w - pw - 6, h - ph - 6
    src_box = (dx - pw - 14, dy, dx - 14, dy + ph)
    patch = out.crop(src_box)

    mask = Image.new("L", (pw, ph), 255)
    draw = ImageDraw.Draw(mask)
    draw.rectangle((0, 0, pw - 1, ph - 1), outline=0, width=14)
    mask = mask.filter(ImageFilter.GaussianBlur(radius=10))
    out.paste(patch, (dx, dy), mask)
    return out


def clear_corner_sparkle_rgba(im: Image.Image) -> Image.Image:
    """Zero out alpha in the bottom-right watermark corner (x >= 1820, y >= 940)."""
    out = im.convert("RGBA").copy()
    w, h = out.size
    clear = Image.new("RGBA", (w - 1820, h - 940), (0, 0, 0, 0))
    out.paste(clear, (1820, 940))
    return out


def trim_alpha(im: Image.Image, alpha_thresh: int = 8, pad: int = 12) -> Image.Image:
    a = im.getchannel("A")
    mask = a.point(lambda v: 255 if v >= alpha_thresh else 0)
    bb = mask.getbbox()
    if not bb:
        return im
    x0 = max(0, bb[0] - pad)
    y0 = max(0, bb[1] - pad)
    x1 = min(im.width, bb[2] + pad)
    y1 = min(im.height, bb[3] + pad)
    return im.crop((x0, y0, x1, y1))


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Key Art 16:9 (1600x900 crisp PNG)
    bg = patch_bg_watermark(Image.open(BG_SRC))
    bg_1600 = bg.resize((1600, 900), Image.Resampling.LANCZOS)
    bg_out = OUT_DIR / "bg_clash_16x9.png"
    bg_1600.save(bg_out, format="PNG", optimize=True)
    print(f"[UI] {bg_out.name}: {bg_1600.size} ({bg_out.stat().st_size / 1024:.1f} KB)")

    # 2. Vietnamese Metallic Logo (trimmed RGBA, preserving red fiery glow around 2D)
    logo = clear_corner_sparkle_rgba(Image.open(LOGO_SRC))
    logo_trim = trim_alpha(logo, alpha_thresh=4, pad=18)
    # Resize smoothly to max width 1280 for razor-sharp Retina rendering
    if logo_trim.width > 1280:
        nh = int(round(logo_trim.height * (1280 / logo_trim.width)))
        logo_trim = logo_trim.resize((1280, nh), Image.Resampling.LANCZOS)
    logo_out = OUT_DIR / "logo_dau_truong_toan_chien_2d.png"
    logo_trim.save(logo_out, format="PNG", optimize=True)
    print(f"[UI] {logo_out.name}: {logo_trim.size} ({logo_out.stat().st_size / 1024:.1f} KB)")

    # 3. Full cleaned button sprite sheet + 5 crisp slices
    sheet = clear_corner_sparkle_rgba(Image.open(SHEET_SRC))
    sheet_out = OUT_DIR / "mode_buttons_sheet.png"
    sheet.save(sheet_out, format="PNG", optimize=True)
    print(f"[UI] {sheet_out.name}: {sheet.size} ({sheet_out.stat().st_size / 1024:.1f} KB)")

    slices = {
        "btn_mode_red.png": ((0, 0, 1000, 585), 900),
        "btn_mode_blue.png": ((1000, 0, 2000, 585), 900),
        "btn_mode_silver.png": ((0, 585, 1000, 1040), 900),
        "btn_util_audio.png": ((1120, 620, 1488, 980), 256),
        "btn_util_fullscreen.png": ((1488, 620, 1850, 980), 256),
    }

    sliced_imgs: dict[str, Image.Image] = {}
    for fname, (box, max_w) in slices.items():
        part = trim_alpha(sheet.crop(box), alpha_thresh=6, pad=14)
        if part.width > max_w:
            nh = int(round(part.height * (max_w / part.width)))
            part = part.resize((max_w, nh), Image.Resampling.LANCZOS)
        p_out = OUT_DIR / fname
        part.save(p_out, format="PNG", optimize=True)
        sliced_imgs[fname] = part
        print(f"[UI] {fname}: {part.size} ({p_out.stat().st_size / 1024:.1f} KB)")

    # 4. Save visual QA composite preview on real key art background
    PREVIEW_OUT.parent.mkdir(parents=True, exist_ok=True)
    comp = bg_1600.convert("RGBA")
    # Place logo upper-center
    l_prev = logo_trim.resize((720, int(logo_trim.height * 720 / logo_trim.width)), Image.Resampling.LANCZOS)
    comp.alpha_composite(l_prev, ((1600 - l_prev.width) // 2, 56))
    # Place red & blue buttons lower-left / lower-right
    r_prev = sliced_imgs["btn_mode_red.png"].resize((540, int(sliced_imgs["btn_mode_red.png"].height * 540 / sliced_imgs["btn_mode_red.png"].width)), Image.Resampling.LANCZOS)
    b_prev = sliced_imgs["btn_mode_blue.png"].resize((540, int(sliced_imgs["btn_mode_blue.png"].height * 540 / sliced_imgs["btn_mode_blue.png"].width)), Image.Resampling.LANCZOS)
    comp.alpha_composite(r_prev, (200, 665))
    comp.alpha_composite(b_prev, (860, 665))
    # Place utility icons top-right
    a_prev = sliced_imgs["btn_util_audio.png"].resize((68, int(sliced_imgs["btn_util_audio.png"].height * 68 / sliced_imgs["btn_util_audio.png"].width)), Image.Resampling.LANCZOS)
    f_prev = sliced_imgs["btn_util_fullscreen.png"].resize((68, int(sliced_imgs["btn_util_fullscreen.png"].height * 68 / sliced_imgs["btn_util_fullscreen.png"].width)), Image.Resampling.LANCZOS)
    comp.alpha_composite(a_prev, (1430, 22))
    comp.alpha_composite(f_prev, (1506, 22))

    comp.convert("RGB").save(PREVIEW_OUT, format="JPEG", quality=92)
    print(f"[PREVIEW] Saved composite: {PREVIEW_OUT}")


if __name__ == "__main__":
    main()
