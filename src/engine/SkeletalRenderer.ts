import {
  CHARACTER_SKILL_VFX,
  getCharacterPortraitUrl,
  getCharacterSpriteUrl,
  getCharVfxPaths,
  getVfxSpriteUrl,
  getWeaponSpriteUrl,
} from '../data/roster';
import type {
  AnchorSlot,
  CharacterConfig,
  FighterAnimState,
  FighterRuntime,
  WeaponAnchorSpec,
} from './types';

interface BonePose {
  tx: number; // normalized [-1..1] shift relative to sprite width
  ty: number; // normalized [-1..1] shift relative to sprite height
  rot: number; // radians
  sx: number;
  sy: number;
}

interface SkeletonPose {
  // 0: pelvis, 1: torso, 2: head, 3: armL, 4: armR, 5: legL, 6: legR
  bones: [BonePose, BonePose, BonePose, BonePose, BonePose, BonePose, BonePose];
  rootOffsetX: number;
  rootOffsetY: number;
  rootRot: number;
  squashX: number;
  squashY: number;
  weaponSwingAngle: number;
  weaponThrust: number;
  trailActive: boolean;
  auraIntensity: number;
}

interface TrailPoint {
  x: number;
  y: number;
  bx: number;
  by: number;
  life: number;
}

function isImageReady(img: HTMLImageElement | undefined): img is HTMLImageElement {
  return Boolean(img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0);
}

/**
 * High-resolution 2D Articulated Fighter Renderer (100% Pure Native Canvas 2D)
 * + Dedicated Multi-Anchor 2D Weapon & Aura VFX Renderer.
 *
 * Uses direct Canvas 2D rendering + 2D `source-atop` compositing (no WebGL2 offscreen
 * readback or ctx.filter) so fighters render crisply and reliably on every desktop,
 * mobile, Safari/WebKit, and sandboxed preview iframe GPU/driver.
 */
export class SkeletalRenderer {
  private spriteImages = new Map<string, HTMLImageElement>();
  private portraitImages = new Map<string, HTMLImageElement>();
  private weaponImages = new Map<string, HTMLImageElement>();
  private vfxImages = new Map<string, HTMLImageElement>();
  private pendingLoads = new Map<string, Promise<void>>();
  private fxCanvas: HTMLCanvasElement | null = null;
  private fxCtx: CanvasRenderingContext2D | null = null;

  // Per-fighter weapon tip trails
  private trails: [TrailPoint[], TrailPoint[]] = [[], []];

  // Smooth horizontal body-turn interpolation state for quadruped pet fighters
  private quadVisualFacing: [number, number] = [1, -1];
  private quadFromFacing: [number, number] = [1, -1];
  private quadTargetFacing: [number, number] = [1, -1];
  private quadTurnStartTime: [number, number] = [-10, -10];
  private quadInitCharId: [string, string] = ['', ''];

  constructor() {
    this.initScratch2D();
  }

  private initScratch2D(): void {
    if (typeof document === 'undefined') return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 512;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        this.fxCanvas = canvas;
        this.fxCtx = ctx;
      }
    } catch {
      this.fxCanvas = null;
      this.fxCtx = null;
    }
  }

  private loadImageIntoMap(
    cacheKey: string,
    mapKey: string,
    url: string,
    map: Map<string, HTMLImageElement>
  ): Promise<void> {
    const existing = map.get(mapKey);
    if (isImageReady(existing)) {
      return Promise.resolve();
    }
    const inflight = this.pendingLoads.get(cacheKey);
    if (inflight) return inflight;

    const promise = new Promise<void>((resolve) => {
      const img = new Image();
      const finish = (ok: boolean) => {
        if (ok && img.naturalWidth > 0 && img.naturalHeight > 0) {
          map.set(mapKey, img);
        }
        this.pendingLoads.delete(cacheKey);
        resolve();
      };
      img.onload = () => {
        if (typeof img.decode === 'function') {
          img
            .decode()
            .then(() => finish(true))
            .catch(() => finish(true));
        } else {
          finish(true);
        }
      };
      img.onerror = () => finish(false);
      img.src = url;
      if (img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
        finish(true);
      }
    });

    this.pendingLoads.set(cacheKey, promise);
    return promise;
  }

  public preloadCharacter(char: CharacterConfig): Promise<void> {
    const jobs: Promise<void>[] = [
      this.loadImageIntoMap(
        `sprite:${char.character_id}`,
        char.character_id,
        getCharacterSpriteUrl(char),
        this.spriteImages
      ),
      this.loadImageIntoMap(
        `portrait:${char.character_id}`,
        char.character_id,
        getCharacterPortraitUrl(char),
        this.portraitImages
      ),
    ];

    for (const anchor of char.anchors) {
      if (anchor.spritePath) {
        jobs.push(
          this.loadImageIntoMap(
            `weapon:${anchor.spritePath}`,
            anchor.spritePath,
            getWeaponSpriteUrl(anchor.spritePath),
            this.weaponImages
          )
        );
      }
    }

    for (const vfxPath of getCharVfxPaths(char.character_id)) {
      jobs.push(
        this.loadImageIntoMap(
          `vfx:${vfxPath}`,
          vfxPath,
          getVfxSpriteUrl(vfxPath),
          this.vfxImages
        )
      );
    }

    return Promise.all(jobs).then(() => {});
  }

  public getPortrait(charId: string): HTMLImageElement | undefined {
    const img = this.portraitImages.get(charId);
    return isImageReady(img) ? img : undefined;
  }

  public getVfxImage(vfxPath: string): HTMLImageElement | undefined {
    const img = this.vfxImages.get(vfxPath);
    return isImageReady(img) ? img : undefined;
  }

  public clearTrails(): void {
    this.trails[0] = [];
    this.trails[1] = [];
    this.quadInitCharId = ['', ''];
    this.quadTurnStartTime = [-10, -10];
  }

  public updateTrails(dt: number): void {
    for (let i = 0; i < 2; i++) {
      const list = this.trails[i];
      for (let j = list.length - 1; j >= 0; j--) {
        list[j].life -= dt * 2.1;
        if (list[j].life <= 0) list.splice(j, 1);
      }
    }
  }

  /**
   * Computes expressive 2D skeletal bone poses for all 12+ fighter states.
   */
  public evaluatePose(fighter: FighterRuntime, globalTime: number): SkeletonPose {
    const t = fighter.animTime;
    const state: FighterAnimState = fighter.animState;
    const mk = (): BonePose => ({ tx: 0, ty: 0, rot: 0, sx: 1, sy: 1 });
    const bones: [BonePose, BonePose, BonePose, BonePose, BonePose, BonePose, BonePose] = [
      mk(), mk(), mk(), mk(), mk(), mk(), mk(),
    ];

    let rootOffsetX = 0;
    let rootOffsetY = 0;
    let rootRot = 0;
    let squashX = 1;
    let squashY = 1;
    let weaponSwingAngle = -0.35;
    let weaponThrust = 0;
    let trailActive = false;
    let auraIntensity = 0.15;

    switch (state) {
      case 'IDLE': {
        const b = Math.sin(globalTime * 4.2 + fighter.playerIndex * 1.7);
        bones[1].ty = b * 0.012;
        bones[2].ty = b * 0.015;
        bones[2].rot = Math.sin(globalTime * 2.1) * 0.04;
        bones[3].rot = 0.14 + b * 0.06;
        bones[4].rot = -0.22 - b * 0.07;
        bones[4].ty = b * 0.014;
        bones[5].rot = 0.04;
        bones[6].rot = -0.05;
        squashY = 1 + b * 0.018;
        squashX = 1 - b * 0.01;
        weaponSwingAngle = -0.4 + b * 0.08;
        break;
      }

      case 'WALK': {
        const c = Math.sin(t * 12.5);
        const s = Math.cos(t * 12.5);
        rootRot = 0.11;
        rootOffsetY = -Math.abs(c) * 10;
        bones[1].rot = 0.08;
        bones[2].rot = -0.06;
        bones[3].rot = c * 0.38;
        bones[4].rot = -c * 0.34 - 0.18;
        bones[5].rot = -c * 0.42;
        bones[6].rot = c * 0.42;
        bones[5].ty = Math.min(0, s * 0.04);
        bones[6].ty = Math.min(0, -s * 0.04);
        weaponSwingAngle = -0.55 + c * 0.22;
        break;
      }

      case 'DASH': {
        rootRot = 0.34;
        rootOffsetY = -12;
        squashX = 1.12;
        squashY = 0.92;
        bones[1].rot = 0.22;
        bones[2].rot = -0.18;
        bones[3].rot = -0.55;
        bones[4].rot = -0.45;
        bones[5].rot = 0.48;
        bones[6].rot = -0.42;
        weaponSwingAngle = -1.1;
        auraIntensity = 0.55;
        break;
      }

      case 'JUMP': {
        const rising = fighter.vy > 0;
        rootRot = rising ? 0.14 : -0.08;
        squashX = rising ? 0.92 : 1.04;
        squashY = rising ? 1.09 : 0.97;
        bones[3].rot = rising ? -0.55 : 0.28;
        bones[4].rot = rising ? -0.75 : -0.25;
        bones[5].rot = rising ? -0.35 : 0.18;
        bones[6].rot = rising ? 0.35 : -0.15;
        bones[5].ty = -0.06;
        bones[6].ty = -0.04;
        weaponSwingAngle = rising ? -1.2 : 0.3;
        break;
      }

      case 'GUARD': {
        rootOffsetY = 10;
        rootRot = -0.08;
        squashX = 1.06;
        squashY = 0.93;
        bones[1].rot = -0.1;
        bones[2].ty = 0.02;
        bones[3].rot = -0.62;
        bones[3].tx = 0.1;
        bones[4].rot = 0.72;
        bones[4].tx = -0.12;
        bones[5].rot = 0.2;
        bones[6].rot = -0.22;
        weaponSwingAngle = -1.45;
        auraIntensity = 0.45;
        break;
      }

      case 'LIGHT_COMBO': {
        const dur = 0.82; // Extended +0.48s so player clearly enjoys the full windup, slash & follow-through
        const p = Math.min(1, t / dur);
        const step = fighter.comboStep;
        if (step === 0) {
          // Dramatic horizontal slash
          const swing = p < 0.24 ? -p / 0.24 : Math.min(1, (p - 0.24) / 0.42);
          const dir = p < 0.24 ? -1 : 1;
          rootRot = dir < 0 ? -0.14 : 0.24 * swing;
          rootOffsetX = dir < 0 ? -10 : 24 * swing;
          bones[1].rot = dir < 0 ? -0.14 : 0.22 * swing;
          bones[4].rot = dir < 0 ? -0.88 : 0.98 * swing;
          bones[4].tx = dir < 0 ? -0.05 : 0.15 * swing;
          bones[3].rot = 0.35;
          bones[5].rot = -0.22;
          bones[6].rot = 0.26;
          weaponSwingAngle = dir < 0 ? -1.75 : -1.75 + 3.2 * swing;
          weaponThrust = dir < 0 ? 0 : 30 * Math.sin(swing * Math.PI);
          trailActive = p >= 0.16 && p <= 0.84;
          auraIntensity = 0.45;
        } else if (step === 1) {
          // Rising reverse cross strike
          const swing = p < 0.22 ? 0 : Math.min(1, (p - 0.22) / 0.46);
          rootRot = -0.14 + 0.36 * swing;
          rootOffsetX = 18 * swing;
          rootOffsetY = -14 * Math.sin(swing * Math.PI);
          bones[1].rot = 0.2 * swing;
          bones[3].rot = -0.95 + 1.85 * swing;
          bones[4].rot = 0.85 - 1.95 * swing;
          bones[6].rot = -0.45 * Math.sin(swing * Math.PI);
          weaponSwingAngle = 1.45 - 3.1 * swing;
          weaponThrust = 32 * Math.sin(swing * Math.PI);
          trailActive = p >= 0.16 && p <= 0.84;
          auraIntensity = 0.55;
        } else {
          // Heavy combo finisher lunge!
          const swing = p < 0.26 ? 0 : Math.min(1, (p - 0.26) / 0.44);
          rootRot = p < 0.26 ? -0.24 : 0.38 * swing;
          rootOffsetX = p < 0.26 ? -16 : 36 * swing;
          squashX = p < 0.26 ? 0.93 : 1.15;
          squashY = p < 0.26 ? 1.06 : 0.91;
          bones[1].rot = p < 0.26 ? -0.2 : 0.3 * swing;
          bones[4].rot = p < 0.26 ? -1.25 : 1.25 * swing;
          bones[4].tx = 0.17 * swing;
          bones[3].rot = -0.65;
          bones[5].rot = 0.35;
          bones[6].rot = -0.35;
          weaponSwingAngle = p < 0.26 ? -2.25 : -2.25 + 3.9 * swing;
          weaponThrust = 46 * Math.sin(swing * Math.PI);
          trailActive = p >= 0.18 && p <= 0.88;
          auraIntensity = 0.72;
        }
        break;
      }

      case 'CHARGE': {
        // Intense glowing power-gathering stance during MATH_BREAK!
        const pulse = Math.sin(globalTime * 18);
        const heave = Math.sin(globalTime * 7);
        rootOffsetY = 12 + heave * 3;
        rootOffsetX = pulse * 2.2;
        squashX = 1.07 + pulse * 0.025;
        squashY = 0.93 - pulse * 0.02;
        bones[1].rot = -0.06;
        bones[2].rot = -0.08 + heave * 0.04;
        bones[3].rot = -0.58 + pulse * 0.08;
        bones[4].rot = -0.78 - pulse * 0.08;
        bones[5].rot = 0.25;
        bones[6].rot = -0.25;
        weaponSwingAngle = -1.65 + pulse * 0.12;
        auraIntensity = 1.0;
        break;
      }

      case 'SKILL_T1': {
        const dur = 1.45; // Extended +0.77s cinematic skill showcase
        const p = Math.min(1, t / dur);
        const wind = p < 0.26;
        const release = Math.min(1, Math.max(0, (p - 0.26) / 0.38));
        rootRot = wind ? -0.26 : 0.34 * release;
        rootOffsetX = wind ? -20 : 48 * Math.sin(release * Math.PI * 0.7);
        rootOffsetY = -18 * Math.sin(release * Math.PI);
        squashX = wind ? 0.9 : 1.18;
        squashY = wind ? 1.1 : 0.9;
        bones[1].rot = wind ? -0.24 : 0.32 * release;
        bones[3].rot = wind ? -0.7 : 0.75 * release;
        bones[4].rot = wind ? -1.35 : 1.35 * release;
        bones[4].tx = 0.2 * release;
        bones[5].rot = 0.38;
        bones[6].rot = -0.4;
        weaponSwingAngle = wind ? -2.4 : -2.4 + 4.3 * release;
        weaponThrust = 58 * Math.sin(release * Math.PI);
        trailActive = p >= 0.18 && p <= 0.86;
        auraIntensity = 1.05;
        break;
      }

      case 'ULTI_T2': {
        const dur = 2.05; // Extended +1.00s cinematic ultimate showcase
        const p = Math.min(1, t / dur);
        const rise = p < 0.34 ? p / 0.34 : 1;
        const slam = p >= 0.34 ? Math.min(1, (p - 0.34) / 0.36) : 0;
        rootOffsetY = p < 0.34 ? -48 * rise : -48 * (1 - slam);
        rootOffsetX = p < 0.34 ? -28 * rise : 66 * slam;
        rootRot = p < 0.34 ? -0.34 * rise : 0.44 * slam;
        squashX = slam > 0.5 ? 1.24 : 0.91;
        squashY = slam > 0.5 ? 0.87 : 1.13;
        bones[1].rot = p < 0.34 ? -0.3 : 0.38 * slam;
        bones[3].rot = p < 0.34 ? -1.1 : 0.95 * slam;
        bones[4].rot = p < 0.34 ? -1.55 : 1.45 * slam;
        bones[4].tx = 0.22 * slam;
        bones[5].rot = 0.42;
        bones[6].rot = -0.45;
        weaponSwingAngle = p < 0.34 ? -2.7 : -2.7 + 4.9 * slam;
        weaponThrust = 76 * Math.sin(slam * Math.PI);
        trailActive = p >= 0.2 && p <= 0.9;
        auraIntensity = 1.4;
        break;
      }

      case 'HIT_STAGGER': {
        const shake = Math.sin(t * 42) * 5;
        rootOffsetX = -14 + shake;
        rootRot = -0.28;
        squashX = 0.92;
        squashY = 1.06;
        bones[1].rot = -0.25;
        bones[2].rot = -0.32;
        bones[3].rot = 0.65;
        bones[4].rot = -0.65;
        bones[5].rot = -0.18;
        bones[6].rot = 0.14;
        weaponSwingAngle = 0.85;
        auraIntensity = 0;
        break;
      }

      case 'KNOCKBACK': {
        rootRot = -0.78 - Math.min(0.45, t * 1.4);
        rootOffsetY = -12;
        squashX = 1.14;
        squashY = 0.88;
        bones[1].rot = -0.32;
        bones[2].rot = -0.35;
        bones[3].rot = 0.9;
        bones[4].rot = -0.9;
        bones[5].rot = -0.5;
        bones[6].rot = -0.35;
        weaponSwingAngle = 1.5;
        auraIntensity = 0;
        break;
      }

      case 'VICTORY': {
        const b = Math.sin(globalTime * 4.5);
        rootOffsetY = -8 + b * 4;
        bones[1].rot = -0.05;
        bones[2].rot = -0.05;
        bones[3].rot = -0.35;
        bones[4].rot = -1.05 + b * 0.08;
        weaponSwingAngle = -1.65 + b * 0.08;
        auraIntensity = 0.85;
        break;
      }

      case 'DEFEAT': {
        rootOffsetY = 44;
        rootRot = -0.95;
        squashX = 1.08;
        squashY = 0.86;
        bones[1].rot = 0.25;
        bones[2].rot = 0.35;
        bones[3].rot = 0.7;
        bones[4].rot = 0.5;
        bones[5].rot = -0.4;
        bones[6].rot = 0.35;
        weaponSwingAngle = 1.9;
        auraIntensity = 0;
        break;
      }
    }

    return {
      bones,
      rootOffsetX,
      rootOffsetY,
      rootRot,
      squashX,
      squashY,
      weaponSwingAngle,
      weaponThrust,
      trailActive,
      auraIntensity,
    };
  }

  /**
   * Renders a fighter with dynamic ground shadow, aura VFX, afterimages, crisp high-res
   * Canvas 2D articulated sprite transforms, weapon anchors, slash trails, and guard shield.
   */
  public renderFighter(
    ctx: CanvasRenderingContext2D,
    fighter: FighterRuntime,
    screenX: number,
    groundY: number,
    globalTime: number
  ): void {
    const rawImg = this.spriteImages.get(fighter.config.character_id);
    const img = isImageReady(rawImg) ? rawImg : undefined;
    if (!img) {
      // Self-heal if preloadCharacter hasn't completed yet or was bypassed
      void this.preloadCharacter(fighter.config);
    }

    const pose = this.evaluatePose(fighter, globalTime);
    const charH = 264 * fighter.config.heightScale;
    const rawAspect = img ? img.naturalWidth / img.naturalHeight : 0.56;
    const aspect = Number.isFinite(rawAspect) && rawAspect > 0.15 && rawAspect < 3.0 ? rawAspect : 0.56;
    const charW = charH * aspect;

    const drawX = screenX + pose.rootOffsetX * fighter.facing;
    const drawY = groundY + (fighter.config.groundOffsetY ?? 0) - fighter.y + pose.rootOffsetY;

    // Smooth horizontal body-turn interpolation for quadruped pet fighters (Char_35–Char_38)
    let renderFacing: number = fighter.facing;
    let turnHopY = 0;
    let turnSquashY = 1;
    if (fighter.config.isQuadruped) {
      const idx = fighter.playerIndex;
      // Face movement direction when running/dashing; face opponent cleanly on idle/guard/charge/attack
      const desiredFacing: 1 | -1 =
        (fighter.animState === 'WALK' || fighter.animState === 'DASH') && Math.abs(fighter.vx) > 40
          ? fighter.vx >= 0
            ? 1
            : -1
          : fighter.facing;

      if (
        this.quadInitCharId[idx] !== fighter.config.character_id ||
        globalTime < this.quadTurnStartTime[idx]
      ) {
        this.quadInitCharId[idx] = fighter.config.character_id;
        this.quadVisualFacing[idx] = desiredFacing;
        this.quadFromFacing[idx] = desiredFacing;
        this.quadTargetFacing[idx] = desiredFacing;
        this.quadTurnStartTime[idx] = -10;
      } else if (desiredFacing !== this.quadTargetFacing[idx]) {
        this.quadFromFacing[idx] = this.quadVisualFacing[idx];
        this.quadTargetFacing[idx] = desiredFacing;
        this.quadTurnStartTime[idx] = globalTime;
      }

      const TURN_DUR = 0.22;
      const elapsed = globalTime - this.quadTurnStartTime[idx];
      if (elapsed >= 0 && elapsed < TURN_DUR) {
        const u = elapsed / TURN_DUR;
        const smooth = u * u * (3 - 2 * u); // cubic ease-in-out
        const val =
          this.quadFromFacing[idx] +
          (this.quadTargetFacing[idx] - this.quadFromFacing[idx]) * smooth;
        this.quadVisualFacing[idx] = val;
        // Clamp away from 0 so the sprite flips smoothly without a zero-width flicker frame
        renderFacing = Math.abs(val) < 0.14 ? (val >= 0 ? 0.14 : -0.14) : val;
        const arc = Math.sin(u * Math.PI);
        turnHopY = -arc * 14;
        turnSquashY = 1 + arc * 0.08;
      } else {
        this.quadVisualFacing[idx] = this.quadTargetFacing[idx];
        renderFacing = this.quadVisualFacing[idx];
      }
    }

    // 1. Dynamic Ground Contact Shadow
    const airFactor = Math.max(0.35, 1 - fighter.y / 380);
    const shadowHalfW =
      (fighter.config.isMounted ? 116 : fighter.config.isQuadruped ? 82 : 62) * airFactor;
    ctx.save();
    ctx.fillStyle = 'rgba(10, 8, 6, 0.48)';
    ctx.beginPath();
    ctx.ellipse(screenX, groundY + 4, shadowHalfW, (fighter.config.isMounted ? 17 : 14) * airFactor, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 2. Back Aura Pillar (CHARGE / SKILL / ULTI / VICTORY)
    if (pose.auraIntensity > 0.2) {
      this.drawAura(ctx, drawX, drawY - charH * 0.48, charW, charH, fighter, pose.auraIntensity, globalTime);
    }

    // 3. Motion Afterimages (Dash / Skill / Ulti) — pure 2D tinted silhouette (zero ctx.filter!)
    if (img && fighter.afterimages.length > 0) {
      for (const ghost of fighter.afterimages) {
        const gx = screenX + (ghost.x - fighter.x);
        const gy = groundY - ghost.y;
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, ghost.alpha * 0.45));
        ctx.translate(gx, gy);
        ctx.scale(ghost.facing, 1);
        this.drawTintedSprite2D(ctx, img, -charW * 0.5, -charH, charW, charH, ghost.tint, 0.65);
        ctx.restore();
      }
    }

    // 4. Back / Orbit Weapon Anchors (behind body: Gaara Sand Gourd waves, Naruto Truth-Seeking Orbs, Law ROOM, Mihawk cross aura)
    this.drawAnchorWeapons(
      ctx,
      fighter,
      pose,
      drawX,
      drawY,
      charW,
      charH,
      globalTime,
      'back_layer'
    );

    // 5. High-Res Character Body (100% Native Canvas 2D with dynamic lean/shear/squash + hit-flash/aura tint)
    ctx.save();
    ctx.translate(drawX, drawY + turnHopY);
    ctx.scale(renderFacing * pose.squashX, pose.squashY * turnSquashY);
    ctx.rotate(pose.rootRot);

    // Subtle upper-body lean shear driven by torso bone rotation during dashes, slashes & staggers
    const skewX = Math.max(-0.16, Math.min(0.16, pose.bones[1].rot * 0.32));
    if (Math.abs(skewX) > 0.004) {
      ctx.transform(1, 0, -skewX, 1, 0, 0);
    }

    if (img) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      const bobY = pose.bones[1].ty * charH * 0.55;
      const flash = fighter.hitFlashTimer > 0 ? Math.min(0.82, fighter.hitFlashTimer * 4.5) : 0;
      const auraTint =
        fighter.animState === 'CHARGE' || fighter.animState === 'ULTI_T2'
          ? 0.2
          : fighter.animState === 'SKILL_T1'
          ? 0.12
          : 0;

      if (flash > 0.02) {
        this.drawTintedSprite2D(ctx, img, -charW * 0.5, -charH + bobY, charW, charH, '#fff6e0', flash);
      } else if (auraTint > 0.02) {
        this.drawTintedSprite2D(
          ctx,
          img,
          -charW * 0.5,
          -charH + bobY,
          charW,
          charH,
          fighter.config.auraColor,
          auraTint
        );
      } else {
        ctx.drawImage(img, -charW * 0.5, -charH + bobY, charW, charH);
      }
    } else {
      // Clean stylized silhouette while sprite finishes decoding on very first frame
      ctx.fillStyle = fighter.config.primaryColor;
      ctx.fillRect(-36, -charH, 72, charH);
    }
    ctx.restore();

    // 6. Front Weapon Anchors (handR, handL, mouth, legR) + Slash Trail Recording
    this.drawAnchorWeapons(
      ctx,
      fighter,
      pose,
      drawX,
      drawY,
      charW,
      charH,
      globalTime,
      'front_layer'
    );

    // 7. Render Tapered Weapon Slash Trails
    this.drawWeaponTrails(ctx, fighter);

    // 8. Guard Energy Barrier
    if (fighter.animState === 'GUARD') {
      this.drawGuardShield(ctx, drawX + fighter.facing * 42, drawY - charH * 0.48, fighter.config.auraColor, globalTime);
    }

    // 9. Stagger / Punish Window Indicator over head
    if (fighter.animState === 'HIT_STAGGER' && fighter.staggerTimer > 0.1) {
      this.drawStaggerStars(ctx, drawX, drawY - charH - 12, globalTime);
    }
  }

  /**
   * Draws a sprite with a crisp alpha-preserving color tint (hit flash, charge aura, or afterimage)
   * using standard Canvas 2D `source-atop` compositing — 100% compatible across all browsers.
   */
  private drawTintedSprite2D(
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
    tintColor: string,
    tintAlpha: number
  ): void {
    if (!this.fxCanvas || !this.fxCtx) {
      ctx.drawImage(img, dx, dy, dw, dh);
      return;
    }

    const w = Math.max(1, Math.min(512, Math.ceil(dw * 1.25)));
    const h = Math.max(1, Math.min(512, Math.ceil(dh * 1.25)));
    if (this.fxCanvas.width !== w || this.fxCanvas.height !== h) {
      this.fxCanvas.width = w;
      this.fxCanvas.height = h;
    }

    const fctx = this.fxCtx;
    fctx.save();
    fctx.globalCompositeOperation = 'source-over';
    fctx.globalAlpha = 1;
    fctx.clearRect(0, 0, w, h);
    fctx.imageSmoothingEnabled = true;
    fctx.imageSmoothingQuality = 'high';
    fctx.drawImage(img, 0, 0, w, h);

    fctx.globalCompositeOperation = 'source-atop';
    fctx.fillStyle = withAlpha(tintColor, tintAlpha);
    fctx.fillRect(0, 0, w, h);
    fctx.restore();

    ctx.drawImage(this.fxCanvas, 0, 0, w, h, dx, dy, dw, dh);
  }

  private drawAura(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    charW: number,
    charH: number,
    fighter: FighterRuntime,
    intensity: number,
    t: number
  ): void {
    const primary = fighter.config.auraColor;
    const secondary = fighter.config.secondaryAuraColor;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // Vertical energy pillar
    const grad = ctx.createRadialGradient(cx, cy, 12, cx, cy, charH * 0.65 * intensity);
    grad.addColorStop(0, withAlpha(primary, 0.42 * intensity));
    grad.addColorStop(0.55, withAlpha(secondary, 0.22 * intensity));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(cx, cy, charW * 0.85 * intensity, charH * 0.68 * intensity, 0, 0, Math.PI * 2);
    ctx.fill();

    // Rising anime aura flames / wisps
    const wisps = fighter.animState === 'CHARGE' || fighter.animState === 'ULTI_T2' ? 9 : 4;
    for (let i = 0; i < wisps; i++) {
      const phase = (t * 3.8 + i * 0.77) % 1;
      const wx = cx + Math.sin(t * 5 + i * 2.1) * (charW * 0.36);
      const wy = cy + charH * 0.45 - phase * charH * 1.1;
      const r = (1 - phase) * 24 * intensity;
      ctx.fillStyle = withAlpha(i % 2 === 0 ? primary : secondary, (1 - phase) * 0.42);
      ctx.beginPath();
      ctx.ellipse(wx, wy, r * 0.55, r * 1.6, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Ground energy rings during CHARGE / ULTI
    if (fighter.animState === 'CHARGE' || fighter.animState === 'ULTI_T2') {
      const ringPhase = (t * 2.2) % 1;
      ctx.strokeStyle = withAlpha(primary, (1 - ringPhase) * 0.85);
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.ellipse(
        cx,
        cy + charH * 0.46,
        (45 + ringPhase * 95) * intensity,
        (12 + ringPhase * 22) * intensity,
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();
    }

    ctx.restore();
  }

  private getAnchorPoint(
    slot: AnchorSlot,
    fighter: FighterRuntime,
    pose: SkeletonPose,
    drawX: number,
    drawY: number,
    charW: number,
    charH: number
  ): { x: number; y: number } {
    const f = fighter.facing;
    const isDynamicStance = Boolean(CHARACTER_SKILL_VFX[fighter.config.character_id]);
    switch (slot) {
      case 'handR':
        if (fighter.config.isMounted) {
          return {
            x: drawX + f * (charW * 0.06 + pose.weaponThrust * 0.85),
            y: drawY - charH * 0.79 + Math.sin(pose.weaponSwingAngle) * 14,
          };
        }
        return {
          x: drawX + f * (charW * (isDynamicStance ? 0.24 : 0.27) + pose.weaponThrust * 0.85),
          y: drawY - charH * (isDynamicStance ? 0.57 : 0.46) + Math.sin(pose.weaponSwingAngle) * 18,
        };
      case 'handL':
        return {
          x: drawX - f * (charW * (isDynamicStance ? 0.19 : 0.24) - pose.weaponThrust * 0.35),
          y: drawY - charH * (isDynamicStance ? 0.56 : 0.45),
        };
      case 'mouth':
        return {
          x: drawX + f * (charW * (isDynamicStance ? 0.06 : 0.08)),
          y: drawY - charH * (isDynamicStance ? 0.86 : 0.81),
        };
      case 'back':
        return {
          x: drawX - f * (charW * 0.14),
          y: drawY - charH * 0.56,
        };
      case 'orbit':
        return {
          x: drawX,
          y: drawY - charH * 0.56,
        };
      case 'legR':
        return {
          x: drawX + f * (charW * 0.18 + pose.weaponThrust * 0.6),
          y: drawY - charH * 0.22,
        };
    }
  }

  private drawAnchorWeapons(
    ctx: CanvasRenderingContext2D,
    fighter: FighterRuntime,
    pose: SkeletonPose,
    drawX: number,
    drawY: number,
    charW: number,
    charH: number,
    t: number,
    layer: 'back_layer' | 'front_layer'
  ): void {
    const cfg = fighter.config;

    // Special case: Sanji & Lee Sin have 0 handheld weapons -> fiery Diable Jambe / Dragon Chi martial VFX!
    if ((cfg.weaponStyle === 'diable_jambe' || cfg.weaponStyle === 'dragon_chi') && layer === 'front_layer') {
      const isLee = cfg.weaponStyle === 'dragon_chi';
      const anchorPt = this.getAnchorPoint(isLee ? 'handR' : 'legR', fighter, pose, drawX, drawY, charW, charH);
      const secPt = isLee ? this.getAnchorPoint('legR', fighter, pose, drawX, drawY, charW, charH) : null;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const intensity = pose.trailActive || fighter.animState === 'CHARGE' ? 1.55 : 0.85;
      for (const pt of secPt ? [anchorPt, secPt] : [anchorPt]) {
        for (let i = 0; i < 6; i++) {
          const a = t * 12 + i * 1.1;
          const fx = pt.x + Math.cos(a) * 14 * intensity;
          const fy = pt.y + Math.sin(a) * 18 * intensity - i * 4;
          ctx.fillStyle = withAlpha(
            i % 2 === 0 ? (isLee ? '#ff9e33' : '#ff7d26') : '#ffe047',
            0.65
          );
          ctx.beginPath();
          ctx.arc(fx, fy, (11 - i) * intensity, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
      if (pose.trailActive) {
        this.pushTrail(fighter.playerIndex, anchorPt.x + fighter.facing * 58, anchorPt.y - 26, anchorPt.x, anchorPt.y);
      }
      return;
    }

    for (const anchor of cfg.anchors) {
      const isBack = anchor.slot === 'back' || anchor.slot === 'orbit';
      if ((layer === 'back_layer' && !isBack) || (layer === 'front_layer' && isBack)) {
        continue;
      }

      const pt = this.getAnchorPoint(anchor.slot, fighter, pose, drawX, drawY, charW, charH);
      this.renderSingleAnchor(ctx, fighter, anchor, pose, pt.x, pt.y, t);
    }
  }

  private renderSingleAnchor(
    ctx: CanvasRenderingContext2D,
    fighter: FighterRuntime,
    anchor: WeaponAnchorSpec,
    pose: SkeletonPose,
    ax: number,
    ay: number,
    t: number
  ): void {
    const f = fighter.facing;
    const style = fighter.config.weaponStyle;
    const activeCombat =
      fighter.animState === 'LIGHT_COMBO' ||
      fighter.animState === 'SKILL_T1' ||
      fighter.animState === 'ULTI_T2' ||
      fighter.animState === 'CHARGE' ||
      fighter.animState === 'GUARD' ||
      fighter.animState === 'VICTORY';

    // Orbit anchors (Naruto Truth-Seeking Orbs, Law ROOM dome, Ahri Spirit Orb + Fox-Fire)
    if (anchor.slot === 'orbit') {
      ctx.save();
      if (anchor.auraEffect === 'truth_orbs') {
        const orbCount = 6;
        const r = fighter.animState === 'CHARGE' || fighter.animState === 'ULTI_T2' ? 92 : 76;
        for (let i = 0; i < orbCount; i++) {
          const ang = -Math.PI * 0.85 + (i / (orbCount - 1)) * Math.PI * 0.7 + Math.sin(t * 3 + i) * 0.08;
          const ox = ax + Math.cos(ang - Math.PI * 0.5) * r * 1.1;
          const oy = ay + Math.sin(ang - Math.PI * 0.5) * r * 0.85;
          ctx.fillStyle = 'rgba(255, 200, 64, 0.45)';
          ctx.beginPath();
          ctx.arc(ox, oy, 11, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#0d0f17';
          ctx.strokeStyle = '#ffd75e';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(ox, oy, 7.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      } else if (anchor.auraEffect === 'room') {
        const roomR = activeCombat ? 128 + Math.sin(t * 6) * 8 : 82 + Math.sin(t * 3) * 4;
        ctx.strokeStyle = withAlpha('#3be3ff', activeCombat ? 0.75 : 0.35);
        ctx.fillStyle = withAlpha('#25b8ff', activeCombat ? 0.11 : 0.04);
        ctx.lineWidth = activeCombat ? 3 : 1.8;
        ctx.beginPath();
        ctx.arc(ax, ay, roomR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (anchor.auraEffect === 'fox_fire') {
        ctx.globalCompositeOperation = 'lighter';
        // Primary Spirit Orb floating forward
        const orbX = ax + f * (54 + pose.weaponThrust * 1.1);
        const orbY = ay - 10 + Math.sin(t * 5) * 10;
        const orbR = activeCombat ? 24 : 17;
        const orbGrad = ctx.createRadialGradient(orbX, orbY, 3, orbX, orbY, orbR * 1.5);
        orbGrad.addColorStop(0, '#ffffff');
        orbGrad.addColorStop(0.45, '#66e3ff');
        orbGrad.addColorStop(1, 'rgba(102, 227, 255, 0)');
        ctx.fillStyle = orbGrad;
        ctx.beginPath();
        ctx.arc(orbX, orbY, orbR * 1.5, 0, Math.PI * 2);
        ctx.fill();
        // 3 Orbiting Fox-Fire flames
        for (let i = 0; i < 3; i++) {
          const ang = t * 3.6 + (i * Math.PI * 2) / 3;
          const fx = ax + Math.cos(ang) * 76;
          const fy = ay - 26 + Math.sin(ang) * 38;
          ctx.fillStyle = withAlpha(i % 2 === 0 ? '#66e3ff' : '#ff78bd', 0.85);
          ctx.beginPath();
          ctx.arc(fx, fy, activeCombat ? 10 : 7, 0, Math.PI * 2);
          ctx.fill();
        }
        if (pose.trailActive) {
          this.pushTrail(fighter.playerIndex, orbX + f * 24, orbY, orbX - f * 12, orbY);
        }
      } else if (anchor.auraEffect === 'frost') {
        ctx.globalCompositeOperation = 'lighter';
        const orbX = ax + f * (50 + pose.weaponThrust * 1.15);
        const orbY = ay - 14 + Math.sin(t * 4.5) * 9;
        const orbR = activeCombat ? 24 : 16;
        const orbGrad = ctx.createRadialGradient(orbX, orbY, 2, orbX, orbY, orbR * 1.6);
        orbGrad.addColorStop(0, '#ffffff');
        orbGrad.addColorStop(0.45, '#7be8ff');
        orbGrad.addColorStop(1, 'rgba(123, 232, 255, 0)');
        ctx.fillStyle = orbGrad;
        ctx.beginPath();
        ctx.arc(orbX, orbY, orbR * 1.6, 0, Math.PI * 2);
        ctx.fill();
        // Orbiting diamond frost crystals
        for (let i = 0; i < 4; i++) {
          const ang = t * 3.1 + (i * Math.PI) / 2;
          const fx = ax + Math.cos(ang) * 72;
          const fy = ay - 22 + Math.sin(ang) * 36;
          ctx.fillStyle = withAlpha('#d9f8ff', activeCombat ? 0.92 : 0.68);
          ctx.beginPath();
          ctx.moveTo(fx, fy - 9);
          ctx.lineTo(fx + 6, fy);
          ctx.lineTo(fx, fy + 9);
          ctx.lineTo(fx - 6, fy);
          ctx.closePath();
          ctx.fill();
        }
        if (pose.trailActive) {
          this.pushTrail(fighter.playerIndex, orbX + f * 26, orbY, orbX - f * 14, orbY);
        }
      } else if (anchor.auraEffect === 'psychic') {
        const orbX = ax + f * (56 + pose.weaponThrust * 1.2);
        const orbY = ay - 16 + Math.sin(t * 5.2) * 8;
        const orbR = activeCombat ? 26 : 18;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const orbGrad = ctx.createRadialGradient(orbX, orbY, 2, orbX, orbY, orbR * 1.65);
        orbGrad.addColorStop(0, '#2a0845');
        orbGrad.addColorStop(0.42, '#a84dff');
        orbGrad.addColorStop(0.75, '#e2a8ff');
        orbGrad.addColorStop(1, 'rgba(168, 77, 255, 0)');
        ctx.fillStyle = orbGrad;
        ctx.beginPath();
        ctx.arc(orbX, orbY, orbR * 1.65, 0, Math.PI * 2);
        ctx.fill();
        // Swirling psychic telekinesis rings
        ctx.strokeStyle = withAlpha('#d580ff', activeCombat ? 0.85 : 0.45);
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.ellipse(orbX, orbY, orbR * 1.35, orbR * 0.52, t * 2.4, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        // Telekinetic floating Mewtwo Psychic Spoon sprite!
        const rawSpoon = anchor.spritePath ? this.weaponImages.get(anchor.spritePath) : undefined;
        if (isImageReady(rawSpoon)) {
          const spoonH = activeCombat ? 104 : 84;
          const spoonW = Math.max(16, spoonH * (rawSpoon.naturalWidth / rawSpoon.naturalHeight));
          ctx.save();
          ctx.translate(orbX + f * 6, orbY - 4);
          ctx.scale(f, 1);
          ctx.rotate(activeCombat ? 0.42 + pose.weaponSwingAngle * 0.45 : -0.28 + Math.sin(t * 3.8) * 0.14);
          ctx.shadowColor = '#d580ff';
          ctx.shadowBlur = activeCombat ? 18 : 10;
          ctx.drawImage(rawSpoon, -spoonW * 0.5, -spoonH * 0.55, spoonW, spoonH);
          ctx.restore();
        }

        if (pose.trailActive) {
          this.pushTrail(fighter.playerIndex, orbX + f * 28, orbY, orbX - f * 14, orbY);
        }
      }
      ctx.restore();
      return;
    }

    // Back anchors (Gaara swirling sand ribbon, Mihawk cross aura)
    if (anchor.slot === 'back') {
      ctx.save();
      if (anchor.auraEffect === 'sand') {
        ctx.strokeStyle = withAlpha('#e6c27c', activeCombat ? 0.85 : 0.55);
        ctx.lineWidth = activeCombat ? 14 : 8;
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (let k = 0; k <= 12; k++) {
          const frac = k / 12;
          const sx = ax + f * (frac * 105 * (activeCombat ? 1.4 : 0.85));
          const sy = ay - 22 + Math.sin(t * 7 + frac * 5.2) * (18 + frac * 16);
          if (k === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.stroke();
        if (pose.trailActive) {
          this.pushTrail(fighter.playerIndex, ax + f * 135, ay - 24, ax + f * 40, ay - 10);
        }
      } else {
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = withAlpha(anchor.colorAccent, activeCombat ? 0.55 : 0.25);
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(ax - f * 30, ay - 65);
        ctx.lineTo(ax + f * 36, ay + 45);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    // Handheld & Mouth Anchors
    const angle =
      anchor.slot === 'mouth'
        ? (pose.trailActive ? pose.weaponSwingAngle * 0.45 : -0.12)
        : anchor.slot === 'handL'
        ? -pose.weaponSwingAngle * 0.72 + 0.35
        : pose.weaponSwingAngle;

    const len = anchor.length * (activeCombat ? 1.12 : 0.9);
    const rawWeaponImg = anchor.spritePath ? this.weaponImages.get(anchor.spritePath) : undefined;
    const weaponImg = isImageReady(rawWeaponImg) ? rawWeaponImg : undefined;
    const gripRatio = anchor.gripRatio ?? 0.2;

    ctx.save();
    ctx.translate(ax, ay);
    ctx.scale(f, 1);
    ctx.rotate(angle);

    if (weaponImg) {
      // Draw the REAL extracted high-resolution 2D weapon PNG during IDLE, WALK, and COMBAT!
      // Elongated weapons are normalized tip-UP (rotated +90° to align tip along +X);
      // radial weapons (Fuma Shuriken) spin around center; compact upright props stay upright.
      const isCompactUprightProp = style === 'boulder_earth' || style === 'fruit_basket';
      const isRadialSpinWeapon = Boolean(anchor.spritePath?.includes('fuma_shuriken'));
      const isHeroicPolearm =
        style === 'halberd' ||
        style === 'guandao' ||
        style === 'dragon_spear' ||
        style === 'serpent_spear' ||
        style === 'mochi_trident';
      const drawLen = len * (isHeroicPolearm ? (activeCombat ? 1.3 : 1.16) : activeCombat ? 1.16 : 1.0);
      const drawWidth = Math.max(14, drawLen * (weaponImg.naturalWidth / weaponImg.naturalHeight));
      const pivotFromTip = drawLen * (1 - gripRatio);

      ctx.save();
      if (activeCombat) {
        ctx.shadowColor = anchor.colorAccent;
        ctx.shadowBlur = 14;
      } else {
        ctx.globalAlpha = 0.98;
      }
      if (isRadialSpinWeapon) {
        ctx.rotate(activeCombat ? t * 14 : t * 1.4);
        ctx.drawImage(weaponImg, -drawLen * 0.5, -drawLen * 0.5, drawLen, drawLen);
      } else if (isCompactUprightProp) {
        ctx.drawImage(weaponImg, -drawWidth * 0.35, -drawLen * 0.58, drawWidth, drawLen);
      } else {
        ctx.rotate(Math.PI * 0.5);
        ctx.drawImage(weaponImg, -drawWidth * 0.5, -pivotFromTip, drawWidth, drawLen);
      }
      ctx.restore();
    } else {
      // Stylized vector 2D weapon silhouette fallback for characters without dedicated weapon sheets
      this.drawWeaponGeometry(ctx, style, anchor, len, activeCombat, t);
    }

    // Energy infusion glow along blade (skip thick linear bar over fans/shurikens & IDLE weapon sprites so artwork stays crystal-clear!)
    const isFanOrRadialSprite = Boolean(
      weaponImg &&
        (anchor.spritePath?.includes('fan') ||
          anchor.spritePath?.includes('dark_feathered_staff') ||
          anchor.spritePath?.includes('fuma_shuriken'))
    );
    const shouldInfuse = weaponImg
      ? activeCombat && !isFanOrRadialSprite
      : activeCombat || anchor.auraEffect === 'chidori' || anchor.auraEffect === 'gates';
    if (shouldInfuse) {
      this.drawWeaponInfusion(ctx, anchor, len * (1 - gripRatio * 0.7), t, activeCombat);
    }

    ctx.restore();

    // Record slash trail from primary weapon tip
    if (pose.trailActive && (anchor.slot === 'handR' || anchor.slot === 'mouth')) {
      const tipDist = len * (1 - gripRatio * 0.65);
      const tipX = ax + f * Math.cos(angle) * tipDist;
      const tipY = ay + Math.sin(angle) * tipDist;
      const baseX = ax + f * Math.cos(angle) * (tipDist * 0.25);
      const baseY = ay + Math.sin(angle) * (tipDist * 0.25);
      this.pushTrail(fighter.playerIndex, tipX, tipY, baseX, baseY);
    }
  }

  private drawWeaponGeometry(
    ctx: CanvasRenderingContext2D,
    style: CharacterConfig['weaponStyle'],
    anchor: WeaponAnchorSpec,
    len: number,
    active: boolean,
    t: number
  ): void {
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    switch (style) {
      case 'claw_slash': {
        // Three gleaming parallel claw slash arcs for feline fighters (Mèo Cam / Mèo Anh Quốc)
        if (!active) return;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const rLen = Math.max(46, len);
        for (const offsetY of [-16, 0, 16]) {
          ctx.strokeStyle = withAlpha(anchor.colorAccent, 0.85);
          ctx.lineWidth = 6.5;
          ctx.beginPath();
          ctx.moveTo(-4, offsetY * 0.55);
          ctx.quadraticCurveTo(rLen * 0.52, offsetY - 9, rLen * 1.05, offsetY * 1.15);
          ctx.stroke();

          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(0, offsetY * 0.55);
          ctx.quadraticCurveTo(rLen * 0.52, offsetY - 9, rLen * 1.02, offsetY * 1.12);
          ctx.stroke();
        }
        ctx.restore();
        return;
      }

      case 'fang_bite': {
        // Snapping glowing twin fang jaws for canine fighters (Chó Cỏ / Chó Shiba Inu)
        if (!active) return;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const rLen = Math.max(44, len);
        const snap = 0.65 + 0.35 * Math.abs(Math.sin(t * 22));
        const jawOpen = 18 * snap;

        // Upper & lower energy fangs
        for (const sgn of [-1, 1]) {
          ctx.fillStyle = withAlpha(anchor.colorAccent, 0.85);
          ctx.beginPath();
          ctx.moveTo(4, sgn * jawOpen);
          ctx.quadraticCurveTo(rLen * 0.5, sgn * (jawOpen + 11), rLen * 0.95, sgn * 3);
          ctx.lineTo(rLen * 0.56, sgn * (jawOpen * 0.35));
          ctx.closePath();
          ctx.fill();

          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(8, sgn * jawOpen);
          ctx.lineTo(rLen * 0.92, sgn * 3);
          ctx.stroke();
        }

        // Bite impact flash core
        const grad = ctx.createRadialGradient(rLen * 0.62, 0, 2, rLen * 0.62, 0, 26);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.5, withAlpha(anchor.colorAccent, 0.72));
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(rLen * 0.62, 0, 26, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
      }

      case 'haki_fists':
      case 'eight_gates':
      case 'thunder_bolt':
      case 'divine_ki':
      case 'majin_candy': {
        // Enlarged glowing energy gauntlet / ki / lightning / majin burst around hand during combat!
        if (!active) return;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const r = style === 'divine_ki' ? 32 : style === 'majin_candy' ? 28 : style === 'haki_fists' ? 28 : 24;
        const grad = ctx.createRadialGradient(16, 0, 4, 16, 0, r * 1.45);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.4, anchor.colorAccent);
        grad.addColorStop(0.75, withAlpha(anchor.colorPrimary, 0.55));
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(16, 0, r * 1.45, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
      }

      case 'sailor_anchor': {
        // Heavy bronze captain anchor swung during combat/charge!
        if (!active) return;
        ctx.strokeStyle = '#6c471e';
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(-12, 0);
        ctx.lineTo(len * 0.85, 0);
        ctx.stroke();

        // Crossbar
        ctx.strokeStyle = '#e0b052';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(len * 0.25, -16);
        ctx.lineTo(len * 0.25, 16);
        ctx.stroke();

        // Curved anchor flukes
        ctx.strokeStyle = '#c9933b';
        ctx.lineWidth = 6.5;
        ctx.beginPath();
        ctx.arc(len * 0.65, 0, 26, -1.15, 1.15);
        ctx.stroke();
        return;
      }

      case 'feather_fan':
      case 'dark_fan': {
        // Ornate war strategist fan + Bagua halo
        ctx.fillStyle = anchor.colorPrimary;
        ctx.strokeStyle = anchor.colorAccent;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, len * 0.65, -0.78, 0.78);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        if (style === 'feather_fan' && active) {
          // Rotating Bagua octagon aura
          ctx.save();
          ctx.translate(len * 0.65, 0);
          ctx.rotate(t * 2.5);
          ctx.strokeStyle = withAlpha('#47f5d2', 0.85);
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2;
            const px = Math.cos(a) * 34;
            const py = Math.sin(a) * 34;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.stroke();
          ctx.restore();
        }
        return;
      }

      case 'silk_ribbons': {
        // Flowing silk dance ribbon
        ctx.strokeStyle = anchor.colorPrimary;
        ctx.lineWidth = 10;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        for (let k = 1; k <= 8; k++) {
          const x = (k / 8) * len;
          const y = Math.sin(t * 10 + k * 0.9) * (10 + k * 2);
          ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.strokeStyle = anchor.colorAccent;
        ctx.lineWidth = 3;
        ctx.stroke();
        return;
      }

      case 'halberd':
      case 'guandao':
      case 'dragon_spear':
      case 'serpent_spear':
      case 'six_paths_staff':
      case 'mochi_trident': {
        // Long polearms & staff — only overlay dynamic blade during combat/charge so it complements character art cleanly
        if (!active) return;
        // Shaft
        ctx.strokeStyle = '#3d281a';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(-len * 0.35, 0);
        ctx.lineTo(len * 0.72, 0);
        ctx.stroke();

        // Ornate metallic head
        ctx.fillStyle = '#e8eef5';
        ctx.strokeStyle = anchor.colorAccent;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        if (style === 'guandao') {
          ctx.moveTo(len * 0.65, -4);
          ctx.quadraticCurveTo(len * 0.92, -22, len * 1.08, -2);
          ctx.quadraticCurveTo(len * 0.9, 14, len * 0.65, 8);
        } else if (style === 'halberd') {
          ctx.moveTo(len * 0.72, -3);
          ctx.lineTo(len * 1.08, 0);
          ctx.lineTo(len * 0.72, 3);
          ctx.moveTo(len * 0.78, -20);
          ctx.quadraticCurveTo(len * 0.95, 0, len * 0.78, 20);
        } else if (style === 'six_paths_staff') {
          ctx.arc(len * 0.86, 0, 14, 0, Math.PI * 2);
        } else {
          // Spear / Trident
          ctx.moveTo(len * 0.68, -7);
          ctx.lineTo(len * 1.1, 0);
          ctx.lineTo(len * 0.68, 7);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        return;
      }

      default: {
        // Swords, Katanas, Kunai, Yoru Greatsword, Shadow Blades
        if (!active && anchor.slot !== 'mouth') return;
        const bladeWidth = style === 'yoru_greatsword' ? 14 : style === 'kikoku_room' ? 8 : 6.5;

        // Hilt + golden crossguard
        ctx.strokeStyle = anchor.colorPrimary;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(-18, 0);
        ctx.lineTo(2, 0);
        ctx.stroke();

        ctx.strokeStyle = '#e8c468';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(2, -bladeWidth * 1.35);
        ctx.lineTo(2, bladeWidth * 1.35);
        ctx.stroke();

        // Tapered gleaming blade
        const grad = ctx.createLinearGradient(0, -bladeWidth, len, bladeWidth);
        grad.addColorStop(0, style === 'yoru_greatsword' ? '#1c1e26' : '#dfe8f2');
        grad.addColorStop(0.55, style === 'yoru_greatsword' ? '#2c3442' : '#ffffff');
        grad.addColorStop(1, anchor.colorAccent);
        ctx.fillStyle = grad;
        ctx.strokeStyle = '#12151c';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(4, -bladeWidth * 0.5);
        ctx.lineTo(len * 0.88, -bladeWidth * 0.35);
        ctx.lineTo(len, 0);
        ctx.lineTo(len * 0.88, bladeWidth * 0.45);
        ctx.lineTo(4, bladeWidth * 0.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  private drawWeaponInfusion(
    ctx: CanvasRenderingContext2D,
    anchor: WeaponAnchorSpec,
    len: number,
    t: number,
    active: boolean
  ): void {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    if (anchor.auraEffect === 'chidori' || anchor.auraEffect === 'electric') {
      // Crackling lightning bolts (Chidori cyan / Pikachu 100,000V golden-yellow!)
      ctx.strokeStyle = anchor.auraEffect === 'electric' ? '#ffea00' : '#75ebff';
      ctx.lineWidth = anchor.auraEffect === 'electric' ? 3.2 : 2.6;
      for (let b = 0; b < 3; b++) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        for (let k = 1; k <= 5; k++) {
          const lx = (k / 5) * len;
          const ly = Math.sin(t * 50 + k * 4.9 + b * 2.3) * 15;
          ctx.lineTo(lx, ly);
        }
        ctx.stroke();
      }
    } else if (anchor.auraEffect === 'divine_ui') {
      // Ultra Instinct blazing silver-blue ki ribbon + star sparks
      ctx.strokeStyle = withAlpha('#60c5ff', active ? 0.9 : 0.45);
      ctx.lineWidth = active ? 10 : 5;
      ctx.beginPath();
      ctx.moveTo(4, 0);
      ctx.lineTo(len * 1.08, 0);
      ctx.stroke();
      ctx.strokeStyle = withAlpha('#ffffff', active ? 0.88 : 0.4);
      ctx.lineWidth = active ? 3.5 : 2;
      ctx.beginPath();
      ctx.moveTo(4, 0);
      ctx.lineTo(len * 1.08, 0);
      ctx.stroke();
    } else if (anchor.auraEffect === 'majin') {
      // Fat Buu magenta-pink candy beam ribbon
      ctx.strokeStyle = withAlpha('#ff66b2', active ? 0.88 : 0.45);
      ctx.lineWidth = active ? 9 : 4.5;
      ctx.beginPath();
      ctx.moveTo(6, 0);
      for (let k = 1; k <= 6; k++) {
        ctx.lineTo((k / 6) * len, Math.sin(t * 16 + k * 1.2) * 8);
      }
      ctx.stroke();
    } else if (anchor.auraEffect === 'claw') {
      // Triple feline claw gleam trails
      for (const oy of [-9, 0, 9]) {
        ctx.strokeStyle = withAlpha(anchor.colorAccent, active ? 0.88 : 0.42);
        ctx.lineWidth = active ? 4.2 : 2.2;
        ctx.beginPath();
        ctx.moveTo(4, oy);
        ctx.lineTo(len * 0.98, oy * 1.15);
        ctx.stroke();
      }
    } else if (anchor.auraEffect === 'fang') {
      // Converging canine fang energy sparks
      ctx.strokeStyle = withAlpha(anchor.colorAccent, active ? 0.88 : 0.42);
      ctx.lineWidth = active ? 5.2 : 2.6;
      ctx.beginPath();
      ctx.moveTo(4, -10);
      ctx.lineTo(len * 0.95, 0);
      ctx.lineTo(4, 10);
      ctx.stroke();
    } else if (anchor.auraEffect === 'cyber') {
      // Nam IT Mechanical Keyboard RGB LED Neon Sparks
      const rgbColors = ['#38e8ff', '#ff4fd8', '#7cff5c'];
      for (let b = 0; b < 3; b++) {
        ctx.strokeStyle = withAlpha(rgbColors[b], active ? 0.88 : 0.45);
        ctx.lineWidth = active ? 3.0 : 1.8;
        ctx.beginPath();
        ctx.moveTo(4, (b - 1) * 8);
        for (let k = 1; k <= 4; k++) {
          const lx = (k / 4) * len;
          const ly = (b - 1) * 8 + Math.sin(t * 36 + k * 3.8 + b * 2.1) * 9;
          ctx.lineTo(lx, ly);
        }
        ctx.stroke();
      }
    } else if (anchor.auraEffect === 'earth' || anchor.auraEffect === 'melinh') {
      // Sơn Tinh Golden Tectonic Cracks / Hai Bà Trưng Crimson-Gold Mê Linh Aura
      ctx.strokeStyle = withAlpha(anchor.colorAccent, active ? 0.9 : 0.48);
      ctx.lineWidth = active ? 8.5 : 4.2;
      ctx.beginPath();
      ctx.moveTo(6, 0);
      ctx.lineTo(len * 1.06, 0);
      ctx.stroke();
      if (active) {
        for (let i = 0; i < 4; i++) {
          const px = len * (0.25 + i * 0.22);
          const py = Math.sin(t * 22 + i * 2.4) * 14;
          ctx.fillStyle = withAlpha(i % 2 === 0 ? '#ffe57f' : anchor.colorPrimary, 0.85);
          ctx.beginPath();
          ctx.arc(px, py, 4.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (anchor.auraEffect === 'office' || anchor.auraEffect === 'orchard') {
      // Office Lady Crimson Deadline Slash / Mekong Girl Lime-Gold Orchard Gleam
      ctx.strokeStyle = withAlpha(anchor.colorAccent, active ? 0.82 : 0.38);
      ctx.lineWidth = active ? 6.5 : 3.2;
      ctx.beginPath();
      ctx.moveTo(6, 0);
      ctx.lineTo(len * 1.02, 0);
      ctx.stroke();
    } else if (anchor.auraEffect === 'haki' || anchor.auraEffect === 'amaterasu' || anchor.auraEffect === 'shadow') {
      // Haki black-crimson/purple edge aura + lightning sparks
      ctx.strokeStyle = withAlpha(anchor.colorAccent, active ? 0.85 : 0.45);
      ctx.lineWidth = active ? 8 : 4;
      ctx.beginPath();
      ctx.moveTo(8, 0);
      ctx.lineTo(len, 0);
      ctx.stroke();
    } else {
      // Chakra / Fire / Three Kingdoms / Wind / Petals glow ribbon along blade
      ctx.strokeStyle = withAlpha(anchor.colorAccent, active ? 0.72 : 0.35);
      ctx.lineWidth = active ? 7 : 3.5;
      ctx.beginPath();
      ctx.moveTo(6, 0);
      ctx.lineTo(len * 1.04, 0);
      ctx.stroke();
    }
    ctx.restore();
  }

  private pushTrail(playerIndex: 0 | 1, x: number, y: number, bx: number, by: number): void {
    const arr = this.trails[playerIndex];
    arr.push({ x, y, bx, by, life: 1.0 });
    if (arr.length > 22) arr.shift();
  }

  private drawWeaponTrails(ctx: CanvasRenderingContext2D, fighter: FighterRuntime): void {
    const pts = this.trails[fighter.playerIndex];
    if (pts.length < 2) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1];
      const p1 = pts[i];
      const alpha = Math.max(0, p1.life * 0.78);
      ctx.fillStyle = withAlpha(fighter.config.auraColor, alpha);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(p1.bx, p1.by);
      ctx.lineTo(p0.bx, p0.by);
      ctx.closePath();
      ctx.fill();

      // Bright core edge
      ctx.strokeStyle = withAlpha('#ffffff', alpha * 0.9);
      ctx.lineWidth = 3.2 * p1.life;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawGuardShield(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    color: string,
    t: number
  ): void {
    ctx.save();
    ctx.translate(x, y);
    const pulse = 1 + Math.sin(t * 12) * 0.04;
    ctx.scale(0.65 * pulse, 1.15 * pulse);

    // Hexagonal energy barrier
    ctx.fillStyle = withAlpha(color, 0.2);
    ctx.strokeStyle = withAlpha('#ffe599', 0.9);
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      const px = Math.cos(a) * 66;
      const py = Math.sin(a) * 66;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private drawStaggerStars(ctx: CanvasRenderingContext2D, x: number, y: number, t: number): void {
    ctx.save();
    for (let i = 0; i < 3; i++) {
      const a = t * 7 + (i * Math.PI * 2) / 3;
      const sx = x + Math.cos(a) * 32;
      const sy = y + Math.sin(a) * 10;
      ctx.fillStyle = '#ffd94a';
      ctx.strokeStyle = '#8c3b00';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(sx, sy, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }
}

export function withAlpha(hexOrRgb: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  if (hexOrRgb.startsWith('#')) {
    const clean = hexOrRgb.replace('#', '');
    const full = clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean;
    const n = parseInt(full, 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a.toFixed(3)})`;
  }
  return hexOrRgb;
}
