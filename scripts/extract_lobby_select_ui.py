#!/usr/bin/env python3
"""
Tekken 8 Online Lobby & Character Select UI Asset Pipeline:
Processes the 4 uploaded high-res assets into:
  public/assets/ui/online_lobby/:
    - bg_online_lobby_16x9.png     (1600x900 stormy ruined city, watermark removed)
    - online_panel_red.png         (True-alpha chamfered crimson-steel panel)
    - online_panel_blue.png        (True-alpha chamfered electric-blue steel panel)
    - online_btn_red.png           (True-alpha skewed crimson-fire CTA button)
    - online_btn_blue.png          (True-alpha skewed electric-blue CTA button)
    - online_btn_silver.png        (True-alpha skewed brushed-silver button)
  public/assets/ui/char_select/:
    - bg_char_select_16x9.png      (1600x900 stormy rooftop stage, watermark removed)
    - frame_cat_base.png           (Hollow chamfered silver-violet steel frame)
    - frame_cat_expansion.png      (Hollow chamfered gold-amber steel frame)
    - frame_cat_pet.png            (Hollow chamfered crimson steel frame)
    - frame_cat_guest.png          (Hollow chamfered electric-blue steel frame)
    - frame_cursor_p1.png          (Hollow electric-blue lightning P1 cursor overlay)
    - frame_cursor_p2.png          (Hollow blazing crimson fire P2/CPU cursor overlay)
    - frame_cursor_locked.png      (Hollow radiant gold locked-in frame overlay)
    - frame_cursor_overlap.png     (Hollow split blue/red overlap & random frame)
"""

from collections import deque
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

UPLOAD_DIR = Path("/home/antigravity/upload/3576da4b-079c-4e36-9111-6a6feeb725ef")
LOBBY_OUT = Path("/home/antigravity/math-arena-2d/public/assets/ui/online_lobby")
SELECT_OUT = Path("/home/antigravity/math-arena-2d/public/assets/ui/char_select")
PREVIEW_OUT = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "418f8ec0-8466-4693-b897-4ad503982a90/scratch/lobby_select_assets_preview.jpg"
)

BG_LOBBY_SRC = UPLOAD_DIR / "Gemini_Generated_Image_a96488c129d90a58_(1).png"
SHEET_LOBBY_SRC = UPLOAD_DIR / "Gemini_Generated_Image_a96488c129d90a58_(2).png"
BG_SELECT_SRC = UPLOAD_DIR / "Gemini_Generated_Image_c21d5c1eb29a18ac_(1).png"
SHEET_FRAMES_SRC = UPLOAD_DIR / "Gemini_Generated_Image_c21d5c1eb29a18ac.png"


def patch_bg_watermark(im: Image.Image) -> Image.Image:
    """Cleanly remove bottom-right Gemini sparkle from 2000x1125 backgrounds."""
    out = im.convert("RGB").copy()
    w, h = out.size
    pw, ph = int(w * 0.085), int(h * 0.135)
    dx, dy = w - pw - 6, h - ph - 6
    src_box = (dx - pw - 16, dy, dx - 16, dy + ph)
    patch = out.crop(src_box)

    mask = Image.new("L", (pw, ph), 255)
    draw = ImageDraw.Draw(mask)
    draw.rectangle((0, 0, pw - 1, ph - 1), outline=0, width=14)
    mask = mask.filter(ImageFilter.GaussianBlur(radius=10))
    out.paste(patch, (dx, dy), mask)
    return out


def remove_black_exterior_with_glow(
    crop_rgb: Image.Image,
    solid_thresh: int = 24,
    glow_boost: float = 1.6,
    interior_mask: Image.Image | None = None,
) -> Image.Image:
    """
    Flood-fill from image border through dark/glowing pixels outside the solid metallic body.
    - Solid metallic body & interior carbon keep alpha=255.
    - Pure black exterior becomes alpha=0.
    - Exterior lightning/fire glow gets unpremultiplied alpha so neon sparks stay vibrant with zero black halo!
    """
    w, h = crop_rgb.size
    px = crop_rgb.load()

    # Build barrier mask: pixels inside interior_mask OR solidly bright steel/bevel
    # We use luminance + saturation check so thin exterior lightning arcs don't block the flood-fill,
    # while solid metallic steel edges (high brightness & lower saturation OR inside interior_mask) DO block it.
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
                r, g, b = px[nx, ny]
                # Stop flood-fill when we hit solid metallic bevel (high min channel or grey steel)
                mx = max(r, g, b)
                mn = min(r, g, b)
                if interior_mask is None:
                    # Without explicit interior mask, stop at steel rim (mx >= solid_thresh and relatively neutral or bright)
                    if mx >= solid_thresh and (mn >= 16 or mx >= 95):
                        continue
                else:
                    # With explicit interior mask covering the entire steel frame + center,
                    # flood-fill cleanly covers 100% of the exterior glow!
                    pass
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
                    # Unpremultiply glow on black so sparks/lightning stay luminous!
                    a = min(255, int((mx - 4) * glow_boost))
                    scale = 255.0 / max(a, 1)
                    nr = min(255, int(r * scale))
                    ng = min(255, int(g * scale))
                    nb = min(255, int(b * scale))
                    opx[x, y] = (nr, ng, nb, a)
            else:
                opx[x, y] = (r, g, b, 255)

    return out


def make_chamfered_octagon_mask(w: int, h: int, inset_x: int, inset_y: int, chamfer: int) -> Image.Image:
    """Create an anti-aliased chamfered octagonal mask (exact shape of the Tekken 8 tile frames)."""
    scale = 2
    sw, sh = w * scale, h * scale
    x0, y0 = inset_x * scale, inset_y * scale
    x1, y1 = (w - inset_x) * scale, (h - inset_y) * scale
    c = chamfer * scale
    poly = [
        (x0 + c, y0),
        (x1 - c, y0),
        (x1, y0 + c),
        (x1, y1 - c),
        (x1 - c, y1),
        (x0 + c, y1),
        (x0, y1 - c),
        (x0, y0 + c),
    ]
    m = Image.new("L", (sw, sh), 0)
    ImageDraw.Draw(m).polygon(poly, fill=255)
    return m.resize((w, h), Image.Resampling.LANCZOS)


def make_skewed_button_mask(w: int, h: int, inset_x: int, inset_y: int, skew_px: int, chamfer: int) -> Image.Image:
    """Create a skewed chamfered parallelogram mask for Tekken 8 buttons."""
    scale = 2
    sw, sh = w * scale, h * scale
    x0, y0 = inset_x * scale, inset_y * scale
    x1, y1 = (w - inset_x) * scale, (h - inset_y) * scale
    sk = skew_px * scale
    ch = chamfer * scale
    poly = [
        (x0 + sk + ch, y0),
        (x1 - ch, y0),
        (x1, y0 + ch),
        (x1 - sk, y1 - ch),
        (x1 - sk - ch, y1),
        (x0 + ch, y1),
        (x0, y1 - ch),
        (x0 + sk, y0 + ch),
    ]
    m = Image.new("L", (sw, sh), 0)
    ImageDraw.Draw(m).polygon(poly, fill=255)
    return m.resize((w, h), Image.Resampling.LANCZOS)


def extract_hollow_select_frame(
    sheet: Image.Image,
    core_box: tuple[int, int, int, int],
    pad_x: int,
    pad_y: int,
    out_size: tuple[int, int],
    has_outer_glow: bool,
) -> Image.Image:
    """
    Extract one chamfered steel tile frame with:
      - transparent exterior (preserving vivid blue lightning / red fire / gold glow via unpremultiplied alpha)
      - crisp solid brushed-steel bezel + corner rivets + inner neon rim
      - transparent hollow octagonal inner window so character portraits show cleanly underneath!
    """
    cx0, cy0, cx1, cy1 = core_box
    x0 = max(0, cx0 - pad_x)
    y0 = max(0, cy0 - pad_y)
    x1 = min(sheet.width, cx1 + pad_x)
    y1 = min(sheet.height, cy1 + pad_y)

    # Actual offsets of the steel frame inside this padded crop
    ox0 = cx0 - x0
    oy0 = cy0 - y0
    cw = cx1 - cx0
    ch = cy1 - cy0
    w = x1 - x0
    h = y1 - y0

    crop = sheet.crop((x0, y0, x1, y1)).convert("RGB")

    # Outer solid octagon covers the exact steel frame (offset inside padded crop)
    outer_mask = Image.new("L", (w, h), 0)
    frame_oct = make_chamfered_octagon_mask(cw, ch, inset_x=2, inset_y=2, chamfer=34)
    outer_mask.paste(frame_oct, (ox0, oy0))

    rgba = remove_black_exterior_with_glow(
        crop,
        glow_boost=1.75 if has_outer_glow else 1.25,
        interior_mask=outer_mask,
    )

    # Punch out clean hollow octagonal viewport inside the inner neon hairline (~29px from steel edge)
    hole_mask = Image.new("L", (w, h), 0)
    inner_oct = make_chamfered_octagon_mask(cw, ch, inset_x=30, inset_y=30, chamfer=22)
    hole_mask.paste(inner_oct, (ox0, oy0))
    hole_mask = hole_mask.filter(ImageFilter.GaussianBlur(radius=2.0))

    # Apply hole: alpha = alpha * (1 - hole/255)
    r_ch, g_ch, b_ch, a_ch = rgba.split()
    a_px = a_ch.load()
    h_px = hole_mask.load()
    for yy in range(h):
        for xx in range(w):
            hv = h_px[xx, yy]
            if hv > 0:
                a_px[xx, yy] = int(a_px[xx, yy] * (255 - hv) / 255)

    rgba = Image.merge("RGBA", (r_ch, g_ch, b_ch, a_ch))
    return rgba.resize(out_size, Image.Resampling.LANCZOS)


def main() -> None:
    LOBBY_OUT.mkdir(parents=True, exist_ok=True)
    SELECT_OUT.mkdir(parents=True, exist_ok=True)

    # -------------------------------------------------------------------------
    # 1. Clean 16:9 Stormy City Backgrounds (Online Lobby + Character Select)
    # -------------------------------------------------------------------------
    bg_lobby = patch_bg_watermark(Image.open(BG_LOBBY_SRC)).resize((1600, 900), Image.Resampling.LANCZOS)
    bg_lobby_path = LOBBY_OUT / "bg_online_lobby_16x9.png"
    bg_lobby.save(bg_lobby_path, format="PNG", optimize=True)
    print(f"[LOBBY] {bg_lobby_path.name}: {bg_lobby.size} ({bg_lobby_path.stat().st_size / 1024:.1f} KB)")

    bg_select = patch_bg_watermark(Image.open(BG_SELECT_SRC)).resize((1600, 900), Image.Resampling.LANCZOS)
    bg_select_path = SELECT_OUT / "bg_char_select_16x9.png"
    bg_select.save(bg_select_path, format="PNG", optimize=True)
    print(f"[SELECT] {bg_select_path.name}: {bg_select.size} ({bg_select_path.stat().st_size / 1024:.1f} KB)")

    # -------------------------------------------------------------------------
    # 2. Online Lobby UI Sheet: 2 Panels + 3 Skewed CTA Buttons
    # -------------------------------------------------------------------------
    lobby_sheet = Image.open(SHEET_LOBBY_SRC).convert("RGB")

    # Panels: Row 0 left (Red) & right (Blue)
    panel_specs = {
        "online_panel_red.png": ((42, 42, 976, 580), (42, 42, 42, 42), (760, 438)),
        "online_panel_blue.png": ((996, 42, 1938, 580), (42, 42, 42, 42), (760, 438)),
    }
    extracted_lobby: dict[str, Image.Image] = {}
    for fname, (box, _, out_sz) in panel_specs.items():
        crop = lobby_sheet.crop(box)
        cw, ch = crop.size
        # Chamfered panel steel silhouette sits inset ~32px from padded crop
        mask = make_chamfered_octagon_mask(cw, ch, inset_x=34, inset_y=36, chamfer=38)
        rgba = remove_black_exterior_with_glow(crop, glow_boost=1.65, interior_mask=mask)
        rgba = rgba.resize(out_sz, Image.Resampling.LANCZOS)
        out_p = LOBBY_OUT / fname
        rgba.save(out_p, format="PNG", optimize=True)
        extracted_lobby[fname] = rgba
        print(f"[LOBBY] {fname}: {rgba.size} ({out_p.stat().st_size / 1024:.1f} KB)")

    # Skewed CTA Buttons: Row 1 (Red Fire, Blue Lightning, Silver Steel)
    btn_specs = {
        "online_btn_red.png": ((56, 622, 686, 872), 40, 44, 52, (480, 190)),
        "online_btn_blue.png": ((686, 622, 1316, 872), 40, 44, 52, (480, 190)),
        "online_btn_silver.png": ((1320, 646, 1940, 846), 24, 22, 48, (480, 155)),
    }
    for fname, (box, ix, iy, skew, out_sz) in btn_specs.items():
        crop = lobby_sheet.crop(box)
        cw, ch = crop.size
        mask = make_skewed_button_mask(cw, ch, inset_x=ix, inset_y=iy, skew_px=skew, chamfer=10)
        rgba = remove_black_exterior_with_glow(crop, glow_boost=1.75, interior_mask=mask)
        rgba = rgba.resize(out_sz, Image.Resampling.LANCZOS)
        out_p = LOBBY_OUT / fname
        rgba.save(out_p, format="PNG", optimize=True)
        extracted_lobby[fname] = rgba
        print(f"[LOBBY] {fname}: {rgba.size} ({out_p.stat().st_size / 1024:.1f} KB)")

    # -------------------------------------------------------------------------
    # 3. Character Select 8 Hollow Chamfered Steel Frames
    # -------------------------------------------------------------------------
    frames_sheet = Image.open(SHEET_FRAMES_SRC).convert("RGB").copy()

    # Clean bottom-right Gemini sparkle from R1C3 (Split Blue/Red frame) by mirroring
    # R1C3's spotless top-right crimson steel corner onto its bottom-right corner!
    # R1C3 core steel box is (1510, 594, 1912, 1075)
    top_right_corner = frames_sheet.crop((1820, 594, 1924, 692))
    bot_right_clean = top_right_corner.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    # Clear wider sparkle area to pure black first, then paste spotless crimson corner!
    black_patch = Image.new("RGB", (170, 140), (1, 1, 1))
    frames_sheet.paste(black_patch, (1820, 978))
    frames_sheet.paste(bot_right_clean, (1820, 977))

    # Row 0: 4 Category Frames (exact core steel boxes: 402x481 -> padded 12px -> 196x232)
    cat_specs = {
        "frame_cat_base.png": (90, 53, 492, 534),
        "frame_cat_expansion.png": (563, 53, 965, 534),
        "frame_cat_pet.png": (1037, 53, 1439, 534),
        "frame_cat_guest.png": (1511, 53, 1913, 534),
    }
    extracted_frames: dict[str, Image.Image] = {}
    for fname, cbox in cat_specs.items():
        rgba = extract_hollow_select_frame(
            frames_sheet, cbox, pad_x=10, pad_y=10, out_size=(192, 228), has_outer_glow=False
        )
        out_p = SELECT_OUT / fname
        rgba.save(out_p, format="PNG", optimize=True)
        extracted_frames[fname] = rgba
        print(f"[SELECT] {fname}: {rgba.size} ({out_p.stat().st_size / 1024:.1f} KB)")

    # Row 1: 4 Active Cursor / State Overlays (padded 28px for full lightning/fire aura -> 224x264)
    cursor_specs = {
        "frame_cursor_p1.png": ((90, 594, 492, 1075), True),
        "frame_cursor_p2.png": ((563, 594, 965, 1075), True),
        "frame_cursor_locked.png": ((1037, 594, 1439, 1075), True),
        "frame_cursor_overlap.png": ((1511, 594, 1913, 1075), False),
    }
    for fname, (cbox, glow) in cursor_specs.items():
        rgba = extract_hollow_select_frame(
            frames_sheet, cbox, pad_x=28, pad_y=28, out_size=(224, 262), has_outer_glow=glow
        )
        out_p = SELECT_OUT / fname
        rgba.save(out_p, format="PNG", optimize=True)
        extracted_frames[fname] = rgba
        print(f"[SELECT] {fname}: {rgba.size} ({out_p.stat().st_size / 1024:.1f} KB)")

    # -------------------------------------------------------------------------
    # 4. Composite QA Preview Sheet (Verify transparency, zero watermarks, zero halos)
    # -------------------------------------------------------------------------
    PREVIEW_OUT.parent.mkdir(parents=True, exist_ok=True)
    canvas = Image.new("RGBA", (1600, 1200), (14, 18, 26, 255))

    # Top half: 2 cleaned 16:9 backgrounds side-by-side (800x450 each)
    canvas.paste(bg_lobby.resize((780, 439), Image.Resampling.LANCZOS).convert("RGBA"), (15, 15))
    canvas.paste(bg_select.resize((780, 439), Image.Resampling.LANCZOS).convert("RGBA"), (805, 15))

    # Middle band: 8 hollow Character Select frames composited over bright checkerboard/sample art
    sample_portrait = Image.open(
        "/home/antigravity/math-arena-2d/public/assets/characters/Char_01/portrait.png"
    ).convert("RGBA").resize((156, 188), Image.Resampling.LANCZOS)

    x_cursor = 24
    for fname in [
        "frame_cat_base.png",
        "frame_cat_expansion.png",
        "frame_cat_pet.png",
        "frame_cat_guest.png",
        "frame_cursor_p1.png",
        "frame_cursor_p2.png",
        "frame_cursor_locked.png",
        "frame_cursor_overlap.png",
    ]:
        fr = extracted_frames[fname]
        scale_w = 186
        scale_h = int(fr.height * scale_w / fr.width)
        fr_r = fr.resize((scale_w, scale_h), Image.Resampling.LANCZOS)
        # Paste sample portrait centered behind hollow frame to verify hollow cutout!
        px0 = x_cursor + (scale_w - 144) // 2
        py0 = 490 + (scale_h - 172) // 2
        canvas.alpha_composite(sample_portrait.resize((144, 172), Image.Resampling.LANCZOS), (px0, py0))
        canvas.alpha_composite(fr_r, (x_cursor, 490))
        x_cursor += 196

    # Bottom band: Online Lobby panels + 3 CTA buttons over real lobby backdrop snippet
    lobby_strip = bg_lobby.crop((0, 380, 1600, 820)).convert("RGBA")
    canvas.alpha_composite(lobby_strip, (0, 750))
    canvas.alpha_composite(extracted_lobby["online_panel_red.png"].resize((460, 265), Image.Resampling.LANCZOS), (24, 780))
    canvas.alpha_composite(extracted_lobby["online_panel_blue.png"].resize((460, 265), Image.Resampling.LANCZOS), (510, 780))
    canvas.alpha_composite(extracted_lobby["online_btn_red.png"].resize((360, 142), Image.Resampling.LANCZOS), (1020, 770))
    canvas.alpha_composite(extracted_lobby["online_btn_blue.png"].resize((360, 142), Image.Resampling.LANCZOS), (1020, 910))
    canvas.alpha_composite(extracted_lobby["online_btn_silver.png"].resize((360, 116), Image.Resampling.LANCZOS), (1020, 1055))

    canvas.convert("RGB").save(PREVIEW_OUT, format="JPEG", quality=92)
    print(f"[PREVIEW] Saved composite: {PREVIEW_OUT}")


if __name__ == "__main__":
    main()
