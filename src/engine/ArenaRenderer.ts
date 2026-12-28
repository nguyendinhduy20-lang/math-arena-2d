import type {
  ActiveProjectile,
  ArenaConfig,
  CombatState,
  CutInBanner,
  FloatingText,
} from './types';
import { getSkillVfxSpec } from '../data/roster';
import { withAlpha } from './SkeletalRenderer';

interface AmbientParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vrot: number;
  alpha: number;
  color: string;
}

interface BurstParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
  kind: 'spark' | 'ring' | 'slash' | 'shard' | 'crow' | 'petal';
  angle: number;
}

/**
 * Multi-layer 2D Parallax Stage & Cinematic Battle VFX Renderer.
 * Renders the high-res 16:9 arena backdrop with camera pan/zoom parallax,
 * live environmental overlays (ocean glints/clouds, sand/leaves, fire braziers/embers),
 * hit sparks, shield-break shards, projectiles, slow-motion vignette, and full-screen anime Cut-Ins.
 */
export class ArenaRenderer {
  private arenaImages = new Map<string, HTMLImageElement>();
  private ambientParticles: AmbientParticle[] = [];
  private burstParticles: BurstParticle[] = [];
  private currentArenaId = '';

  public preloadArena(arena: ArenaConfig): Promise<void> {
    return new Promise((resolve) => {
      if (this.arenaImages.has(arena.id)) {
        resolve();
        return;
      }
      const img = new Image();
      img.onload = () => {
        this.arenaImages.set(arena.id, img);
        resolve();
      };
      img.onerror = () => resolve();
      img.src = arena.imagePath;
    });
  }

  public initAmbient(arena: ArenaConfig, width: number, height: number): void {
    if (this.currentArenaId === arena.id && this.ambientParticles.length > 0) return;
    this.currentArenaId = arena.id;
    this.ambientParticles = [];

    const count = 42;
    for (let i = 0; i < count; i++) {
      this.ambientParticles.push(this.createAmbientParticle(arena, width, height, true));
    }
  }

  private createAmbientParticle(
    arena: ArenaConfig,
    width: number,
    height: number,
    randomPos: boolean
  ): AmbientParticle {
    if (arena.particleType === 'ocean_sparkle') {
      return {
        x: randomPos ? Math.random() * width : -30,
        y: randomPos ? Math.random() * height * 0.72 : Math.random() * height * 0.55,
        vx: 16 + Math.random() * 24,
        vy: -4 + Math.random() * 8,
        size: 3 + Math.random() * 6,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 1.4,
        alpha: 0.35 + Math.random() * 0.45,
        color: Math.random() > 0.4 ? '#fff6cc' : '#8ef2ff',
      };
    } else if (arena.particleType === 'sand_leaves') {
      const isLeaf = Math.random() > 0.52;
      return {
        x: randomPos ? Math.random() * width : width + 20,
        y: randomPos ? Math.random() * height * 0.85 : Math.random() * height * 0.65,
        vx: -(45 + Math.random() * 65),
        vy: 12 + Math.random() * 24,
        size: isLeaf ? 6 + Math.random() * 5 : 2 + Math.random() * 3,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 5,
        alpha: isLeaf ? 0.82 : 0.48,
        color: isLeaf ? '#65a844' : '#e6ca94',
      };
    } else if (arena.particleType === 'cosmic_stars') {
      // Zero-gravity blue crystal motes & cosmic stardust rising slowly on the moon
      return {
        x: randomPos ? Math.random() * width : Math.random() * width,
        y: randomPos ? Math.random() * height : height + 15,
        vx: (Math.random() - 0.5) * 18,
        vy: -(10 + Math.random() * 24),
        size: 1.8 + Math.random() * 3.4,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 2.2,
        alpha: 0.4 + Math.random() * 0.55,
        color: Math.random() > 0.35 ? '#8ee8ff' : '#ffffff',
      };
    } else if (arena.particleType === 'forest_fireflies') {
      // Glowing golden-lime fireflies + occasional drifting forest leaf
      const isLeaf = Math.random() > 0.78;
      return {
        x: randomPos ? Math.random() * width : (isLeaf ? Math.random() * width : -20 + Math.random() * (width + 40)),
        y: randomPos ? Math.random() * height * 0.86 : (isLeaf ? -16 : height * (0.25 + Math.random() * 0.62)),
        vx: isLeaf ? -(18 + Math.random() * 28) : (Math.random() - 0.5) * 24,
        vy: isLeaf ? 22 + Math.random() * 24 : -(8 + Math.random() * 18),
        size: isLeaf ? 5.5 + Math.random() * 3.5 : 2.6 + Math.random() * 3.6,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 3.4,
        alpha: isLeaf ? 0.78 : 0.55 + Math.random() * 0.42,
        color: isLeaf ? '#68b847' : (Math.random() > 0.4 ? '#fff394' : '#b7ff7a'),
      };
    } else if (arena.particleType === 'castle_fireworks') {
      // Warm golden twilight sparkles drifting gently over the royal plaza
      return {
        x: randomPos ? Math.random() * width : Math.random() * width,
        y: randomPos ? Math.random() * height * 0.85 : height * 0.78 + Math.random() * 60,
        vx: (Math.random() - 0.5) * 22 + 8,
        vy: -(16 + Math.random() * 32),
        size: 2.0 + Math.random() * 3.4,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 2.8,
        alpha: 0.45 + Math.random() * 0.5,
        color: Math.random() > 0.5 ? '#ffe082' : (Math.random() > 0.5 ? '#ffb3d9' : '#b3e5ff'),
      };
    } else if (arena.particleType === 'alley_birds') {
      // Warm golden afternoon dust motes floating lazily through the Vietnamese alley sunlight
      return {
        x: randomPos ? Math.random() * width : -15,
        y: randomPos ? Math.random() * height * 0.88 : height * (0.2 + Math.random() * 0.65),
        vx: 10 + Math.random() * 18,
        vy: -5 + Math.random() * 10,
        size: 1.6 + Math.random() * 2.6,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 1.4,
        alpha: 0.3 + Math.random() * 0.42,
        color: Math.random() > 0.4 ? '#ffe49e' : '#ffd080',
      };
    } else if (arena.particleType === 'yacht_dolphins') {
      // Subtle neon river-breeze reflections & mist sparkles over Saigon River deck
      return {
        x: randomPos ? Math.random() * width : Math.random() * width,
        y: randomPos ? height * (0.45 + Math.random() * 0.45) : height * (0.58 + Math.random() * 0.25),
        vx: -14 - Math.random() * 22,
        vy: -6 + Math.random() * 12,
        size: 1.5 + Math.random() * 2.4,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 1.8,
        alpha: 0.32 + Math.random() * 0.42,
        color: Math.random() > 0.5 ? '#7fe6ff' : (Math.random() > 0.5 ? '#ff9ee0' : '#ffe29c'),
      };
    } else if (arena.particleType === 'co_loa_braziers') {
      // Cổ Loa Thành: rising golden-orange embers from left & right bronze pedestals + sunset dust
      const isEmber = Math.random() > 0.35;
      const fromLeft = Math.random() > 0.5;
      return {
        x: randomPos
          ? Math.random() * width
          : isEmber
          ? (fromLeft ? width * 0.125 : width * 0.88) + (Math.random() - 0.5) * 34
          : Math.random() * width,
        y: randomPos ? Math.random() * height * 0.82 : isEmber ? height * 0.55 + Math.random() * 18 : height * 0.65,
        vx: (Math.random() - 0.5) * 24 + 8,
        vy: isEmber ? -(28 + Math.random() * 48) : -(6 + Math.random() * 12),
        size: isEmber ? 2.0 + Math.random() * 3.4 : 1.5 + Math.random() * 2.2,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 2.6,
        alpha: isEmber ? 0.5 + Math.random() * 0.45 : 0.26 + Math.random() * 0.32,
        color: isEmber ? (Math.random() > 0.4 ? '#ff9c38' : '#ffe57f') : '#ffd996',
      };
    } else if (arena.particleType === 'office_sunbeams') {
      // Văn Phòng Công Sở: soft sunlit dust motes floating lazily in late-afternoon window rays
      return {
        x: randomPos ? Math.random() * width : -12,
        y: randomPos ? Math.random() * height * 0.86 : height * (0.14 + Math.random() * 0.68),
        vx: 8 + Math.random() * 14,
        vy: 3 + Math.random() * 7,
        size: 1.4 + Math.random() * 2.2,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 1.1,
        alpha: 0.22 + Math.random() * 0.34,
        color: Math.random() > 0.4 ? '#fff4d4' : '#ffe2a8',
      };
    } else if (arena.particleType === 'mekong_river') {
      // Miền Tây Sông Nước: drifting green mangrove leaves + warm sunlight motes
      const isLeaf = Math.random() > 0.68;
      return {
        x: randomPos ? Math.random() * width : width + 18,
        y: randomPos ? Math.random() * height * 0.78 : height * (0.12 + Math.random() * 0.56),
        vx: -(16 + Math.random() * 26),
        vy: isLeaf ? 10 + Math.random() * 16 : -4 + Math.random() * 8,
        size: isLeaf ? 5.2 + Math.random() * 3.4 : 1.8 + Math.random() * 2.4,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 2.8,
        alpha: isLeaf ? 0.76 : 0.35 + Math.random() * 0.35,
        color: isLeaf ? '#65b34c' : '#ffedb0',
      };
    } else {
      // Three Kingdoms fire embers rising from left/right braziers
      const fromLeft = Math.random() > 0.5;
      return {
        x: randomPos
          ? Math.random() * width
          : (fromLeft ? width * 0.16 : width * 0.84) + (Math.random() - 0.5) * 70,
        y: randomPos ? Math.random() * height : height * 0.64 + Math.random() * 40,
        vx: (Math.random() - 0.5) * 32 + 12,
        vy: -(38 + Math.random() * 62),
        size: 2.5 + Math.random() * 4.5,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 3,
        alpha: 0.55 + Math.random() * 0.45,
        color: Math.random() > 0.35 ? '#ff8a2b' : '#ffe275',
      };
    }
  }

  public spawnHitBurst(x: number, y: number, color: string, heavy: boolean): void {
    const count = heavy ? 32 : 16;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (heavy ? 220 : 130) + Math.random() * (heavy ? 360 : 190);
      const life = (heavy ? 0.92 : 0.72) + Math.random() * 0.35;
      this.burstParticles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 45,
        size: (heavy ? 5.5 : 3.5) + Math.random() * (heavy ? 6 : 3.2),
        color: i % 3 === 0 ? '#ffffff' : color,
        life,
        maxLife: life,
        kind: 'spark',
        angle: ang,
      });
    }

    // Expanding impact shockwave ring (+0.4-0.5s longer!)
    this.burstParticles.push({
      x,
      y,
      vx: 0,
      vy: 0,
      size: heavy ? 200 : 110,
      color,
      life: heavy ? 0.78 : 0.58,
      maxLife: heavy ? 0.78 : 0.58,
      kind: 'ring',
      angle: 0,
    });

    if (heavy) {
      // Diagonal anime impact slash cross
      this.burstParticles.push({
        x,
        y,
        vx: 0,
        vy: 0,
        size: 245,
        color,
        life: 0.68,
        maxLife: 0.68,
        kind: 'slash',
        angle: -0.45 + (Math.random() - 0.5) * 0.5,
      });
    }
  }

  public spawnShieldBreak(x: number, y: number): void {
    for (let i = 0; i < 18; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 110 + Math.random() * 230;
      this.burstParticles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 90,
        size: 8 + Math.random() * 10,
        color: i % 2 === 0 ? '#ff5555' : '#ffcf70',
        life: 1.05,
        maxLife: 1.05,
        kind: 'shard',
        angle: Math.random() * Math.PI * 2,
      });
    }
  }

  public spawnUltiExplosion(x: number, y: number, primary: string, secondary: string): void {
    this.spawnHitBurst(x, y, primary, true);
    this.spawnHitBurst(x, y, secondary, true);
    // Layered full-screen cinematic rings (+1.0s duration)
    for (let k = 0; k < 4; k++) {
      const life = 1.05 + k * 0.14;
      this.burstParticles.push({
        x,
        y,
        vx: 0,
        vy: 0,
        size: 260 + k * 95,
        color: k % 2 === 0 ? primary : secondary,
        life,
        maxLife: life,
        kind: 'ring',
        angle: 0,
      });
    }
    // Crossed dramatic ultimate slash arcs
    for (let s = 0; s < 2; s++) {
      this.burstParticles.push({
        x,
        y,
        vx: 0,
        vy: 0,
        size: 320,
        color: s === 0 ? primary : secondary,
        life: 1.15,
        maxLife: 1.15,
        kind: 'slash',
        angle: s === 0 ? -0.55 : 0.55,
      });
    }
  }

  public update(dt: number, arena: ArenaConfig, width: number, height: number): void {
    this.initAmbient(arena, width, height);

    for (let i = 0; i < this.ambientParticles.length; i++) {
      const p = this.ambientParticles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;
      if (p.x < -50 || p.x > width + 50 || p.y < -50 || p.y > height + 50) {
        this.ambientParticles[i] = this.createAmbientParticle(arena, width, height, false);
      }
    }

    for (let i = this.burstParticles.length - 1; i >= 0; i--) {
      const b = this.burstParticles[i];
      b.life -= dt;
      if (b.life <= 0) {
        this.burstParticles.splice(i, 1);
        continue;
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.kind === 'shard') {
        b.vy += 680 * dt;
        b.angle += 7 * dt;
      } else if (b.kind === 'spark') {
        b.vx *= Math.pow(0.08, dt);
        b.vy *= Math.pow(0.08, dt);
      }
    }
  }

  public renderBackground(
    ctx: CanvasRenderingContext2D,
    arena: ArenaConfig,
    width: number,
    height: number,
    cameraX: number,
    cameraZoom: number,
    globalTime: number,
    combatState: CombatState
  ): void {
    const img = this.arenaImages.get(arena.id);
    // Aspect-preserving Panoramic Cover Parallax: zero distortion, glides smoothly across wide 3/4 stage!
    const panNorm = Math.max(-1, Math.min(1, cameraX / 210));
    const zoom = 1.03 * cameraZoom;
    let drawW = width * zoom;
    let drawH = height * zoom;

    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const imgAspect = img.naturalWidth / img.naturalHeight;
      drawH = height * zoom;
      drawW = Math.max(width * (1.06 * cameraZoom), drawH * imgAspect);
    }

    const overflowX = Math.max(0, drawW - width);
    const maxPan = Math.min(overflowX * 0.46, 220);
    const baseOx = -overflowX * arena.centerXRatio;
    const ox = Math.min(0, Math.max(-overflowX, baseOx - panNorm * maxPan));
    const oy = (height - drawH) * 0.5;

    if (img) {
      ctx.drawImage(img, ox, oy, drawW, drawH);
    } else {
      const grad = ctx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, '#1e2c3e');
      grad.addColorStop(1, '#3b2b1d');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }

    // Live Parallax Mid-Layer Environmental Motion!
    ctx.save();
    if (arena.id === 'thousand_sunny_deck') {
      // Bright sunlit sky shafts gliding over Thousand Sunny deck
      const sunPulse = 0.08 + Math.sin(globalTime * 1.4) * 0.03;
      const sunGrad = ctx.createRadialGradient(
        width * 0.22 - panNorm * 34,
        height * 0.14,
        10,
        width * 0.22,
        height * 0.14,
        width * 0.55
      );
      sunGrad.addColorStop(0, `rgba(255, 248, 200, ${sunPulse * 2.1})`);
      sunGrad.addColorStop(1, 'rgba(255, 220, 140, 0)');
      ctx.fillStyle = sunGrad;
      ctx.fillRect(0, 0, width, height);
    } else if (arena.id === 'chunin_exams_arena') {
      // Sweeping golden sand haze across the Chunin sand floor
      const haze = ctx.createLinearGradient(0, height * 0.65, 0, height);
      haze.addColorStop(0, 'rgba(235, 205, 145, 0)');
      haze.addColorStop(1, 'rgba(210, 175, 110, 0.15)');
      ctx.fillStyle = haze;
      ctx.fillRect(0, height * 0.65, width, height * 0.35);
    } else if (arena.id === 'three_kingdoms_courtyard') {
      // Flickering warm firelight anchored onto the real bronze braziers around the Bagua stone stage!
      const flicker = 0.20 + Math.sin(globalTime * 15) * 0.05 + Math.cos(globalTime * 23) * 0.03;
      const braziers = [
        [ox + drawW * 0.295, oy + drawH * 0.625],
        [ox + drawW * 0.420, oy + drawH * 0.805],
        [ox + drawW * 0.695, oy + drawH * 0.625],
      ];
      ctx.globalCompositeOperation = 'lighter';
      for (const [bx, by] of braziers) {
        const g = ctx.createRadialGradient(bx, by, 6, bx, by, 110);
        g.addColorStop(0, `rgba(255, 185, 65, ${flicker * 1.4})`);
        g.addColorStop(0.5, `rgba(255, 95, 25, ${flicker * 0.55})`);
        g.addColorStop(1, 'rgba(255, 80, 10, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(bx, by, 110, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    } else if (arena.id === 'cosmic_moon_arena') {
      // 1. Pulsing cyan atmospheric halo around Earth rising over the lunar horizon
      ctx.globalCompositeOperation = 'lighter';
      const earthPulse = 0.16 + Math.sin(globalTime * 1.3) * 0.05;
      const ex = ox + drawW * 0.5;
      const ey = oy + drawH * 0.44;
      const earthGrad = ctx.createRadialGradient(ex, ey, drawW * 0.14, ex, ey, drawW * 0.31);
      earthGrad.addColorStop(0, `rgba(110, 215, 255, ${earthPulse})`);
      earthGrad.addColorStop(0.55, `rgba(65, 165, 255, ${earthPulse * 0.55})`);
      earthGrad.addColorStop(1, 'rgba(40, 120, 255, 0)');
      ctx.fillStyle = earthGrad;
      ctx.beginPath();
      ctx.arc(ex, ey, drawW * 0.31, 0, Math.PI * 2);
      ctx.fill();

      // 2. Twinkling deep-space stars
      for (let s = 0; s < 18; s++) {
        const sx = ox + drawW * (((s * 0.173 + 0.04) % 0.92) + 0.04);
        const sy = oy + drawH * (((s * 0.137 + 0.03) % 0.34) + 0.03);
        const tw = 0.25 + 0.75 * Math.abs(Math.sin(globalTime * (1.8 + (s % 4) * 0.6) + s * 1.9));
        ctx.fillStyle = `rgba(225, 245, 255, ${tw * 0.85})`;
        const r = s % 3 === 0 ? 2.4 : 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. Staggered shooting stars (meteors) streaking diagonally across the starry sky
      for (let m = 0; m < 2; m++) {
        const period = m === 0 ? 4.4 : 6.1;
        const phase = ((globalTime + m * 2.3) % period) / 1.15;
        if (phase >= 0 && phase <= 1) {
          const mx0 = ox + drawW * (m === 0 ? 0.18 : 0.82);
          const my0 = oy + drawH * (m === 0 ? 0.06 : 0.08);
          const dirX = m === 0 ? 1 : -1;
          const mx = mx0 + dirX * phase * drawW * 0.26;
          const my = my0 + phase * drawH * 0.19;
          const tailX = mx - dirX * 85;
          const tailY = my - 46;
          const alpha = Math.sin(phase * Math.PI) * 0.92;
          const mg = ctx.createLinearGradient(mx, my, tailX, tailY);
          mg.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
          mg.addColorStop(0.45, `rgba(120, 225, 255, ${alpha * 0.65})`);
          mg.addColorStop(1, 'rgba(120, 225, 255, 0)');
          ctx.strokeStyle = mg;
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.moveTo(mx, my);
          ctx.lineTo(tailX, tailY);
          ctx.stroke();
        }
      }
      ctx.globalCompositeOperation = 'source-over';
    } else if (arena.id === 'enchanted_forest_glade') {
      // 1. Swaying diagonal volumetric golden sunbeams streaming through the upper forest canopy
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 4; i++) {
        const sway = Math.sin(globalTime * 0.85 + i * 1.4) * 18;
        const topX = ox + drawW * (0.48 + i * 0.075) + sway * 0.4;
        const botX = topX - drawW * 0.18 + sway;
        const beamAlpha = 0.06 + 0.04 * Math.sin(globalTime * 1.3 + i * 1.9);
        const bg = ctx.createLinearGradient(topX, oy, botX, oy + drawH * 0.72);
        bg.addColorStop(0, `rgba(255, 250, 195, ${beamAlpha * 1.5})`);
        bg.addColorStop(0.6, `rgba(220, 255, 180, ${beamAlpha})`);
        bg.addColorStop(1, 'rgba(200, 255, 170, 0)');
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.moveTo(topX - 24, oy);
        ctx.lineTo(topX + 32, oy);
        ctx.lineTo(botX + 68, oy + drawH * 0.72);
        ctx.lineTo(botX - 42, oy + drawH * 0.72);
        ctx.closePath();
        ctx.fill();
      }
      // 2. Soft sunlit mist shimmer above the central woodland waterfall
      const mistPulse = 0.14 + Math.sin(globalTime * 2.1) * 0.05;
      const mx = ox + drawW * 0.5;
      const my = oy + drawH * 0.6;
      const mg = ctx.createRadialGradient(mx, my, 8, mx, my, 125);
      mg.addColorStop(0, `rgba(235, 255, 240, ${mistPulse})`);
      mg.addColorStop(1, 'rgba(180, 245, 220, 0)');
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.arc(mx, my, 125, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    } else if (arena.id === 'royal_castle_plaza') {
      // 1. Animated blooming fireworks bursts in the twilight sky behind the royal castle
      ctx.globalCompositeOperation = 'lighter';
      const bursts = [
        { rx: 0.665, ry: 0.185, period: 3.4, offset: 0.0, c1: '#ffe082', c2: '#ff8fb8' },
        { rx: 0.735, ry: 0.295, period: 4.1, offset: 1.5, c1: '#ffd180', c2: '#b3e5fc' },
        { rx: 0.175, ry: 0.135, period: 4.7, offset: 2.7, c1: '#fff1a8', c2: '#d7a8ff' },
      ];
      for (const fw of bursts) {
        const p = ((globalTime + fw.offset) % fw.period) / 1.9;
        if (p >= 0 && p <= 1) {
          const fx = ox + drawW * fw.rx;
          const fy = oy + drawH * fw.ry;
          const radius = (18 + p * 86) * (drawH / 720);
          const alpha = p < 0.2 ? p / 0.2 : Math.max(0, 1 - (p - 0.2) / 0.8);
          // Central flash glow
          if (p < 0.35) {
            const flashG = ctx.createRadialGradient(fx, fy, 2, fx, fy, 42);
            flashG.addColorStop(0, `rgba(255, 250, 220, ${(1 - p / 0.35) * 0.75})`);
            flashG.addColorStop(1, 'rgba(255, 200, 140, 0)');
            ctx.fillStyle = flashG;
            ctx.beginPath();
            ctx.arc(fx, fy, 42, 0, Math.PI * 2);
            ctx.fill();
          }
          // 14 radial firework spark trails with gentle gravity droop
          for (let k = 0; k < 14; k++) {
            const ang = (k / 14) * Math.PI * 2;
            const droop = p * p * 16;
            const px = fx + Math.cos(ang) * radius;
            const py = fy + Math.sin(ang) * radius + droop;
            const tx = fx + Math.cos(ang) * radius * 0.68;
            const ty = fy + Math.sin(ang) * radius * 0.68 + droop * 0.55;
            ctx.strokeStyle = withAlpha(k % 2 === 0 ? fw.c1 : fw.c2, alpha * 0.85);
            ctx.lineWidth = 2.0;
            ctx.beginPath();
            ctx.moveTo(tx, ty);
            ctx.lineTo(px, py);
            ctx.stroke();
            ctx.fillStyle = withAlpha('#ffffff', alpha * 0.9);
            ctx.beginPath();
            ctx.arc(px, py, 2.0, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // 2. Warm flickering golden lantern glow halos anchored onto the wrought-iron plaza lamps
      const lampFlicker = 0.22 + Math.sin(globalTime * 9.5) * 0.04 + Math.cos(globalTime * 15) * 0.025;
      const lamps = [
        [ox + drawW * 0.18, oy + drawH * 0.505, 92],
        [ox + drawW * 0.82, oy + drawH * 0.505, 92],
        [ox + drawW * 0.365, oy + drawH * 0.64, 52],
        [ox + drawW * 0.632, oy + drawH * 0.64, 52],
      ];
      for (const [lx, ly, lr] of lamps) {
        const lg = ctx.createRadialGradient(lx, ly, 4, lx, ly, lr);
        lg.addColorStop(0, `rgba(255, 224, 130, ${lampFlicker * 1.45})`);
        lg.addColorStop(0.45, `rgba(255, 165, 65, ${lampFlicker * 0.6})`);
        lg.addColorStop(1, 'rgba(255, 140, 40, 0)');
        ctx.fillStyle = lg;
        ctx.beginPath();
        ctx.arc(lx, ly, lr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    } else if (arena.id === 'vietnam_alley_street') {
      // Hẻm Khu Phố Việt Nam: warm golden afternoon sunbeams + flock of animated birds soaring across the open sky
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const sunPulse = 0.08 + Math.sin(globalTime * 0.7) * 0.025;
      const sunGrad = ctx.createLinearGradient(ox + drawW * 0.28, oy, ox + drawW * 0.62, oy + drawH * 0.58);
      sunGrad.addColorStop(0, `rgba(255, 224, 150, ${sunPulse * 1.4})`);
      sunGrad.addColorStop(0.55, `rgba(255, 198, 120, ${sunPulse * 0.65})`);
      sunGrad.addColorStop(1, 'rgba(255, 180, 100, 0)');
      ctx.fillStyle = sunGrad;
      ctx.beginPath();
      ctx.moveTo(ox + drawW * 0.22, oy);
      ctx.lineTo(ox + drawW * 0.68, oy);
      ctx.lineTo(ox + drawW * 0.80, oy + drawH * 0.64);
      ctx.lineTo(ox + drawW * 0.16, oy + drawH * 0.52);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Animated flocks of birds soaring smoothly across the golden afternoon sky gap (below HUD HP bars)
      const birdFlock = [
        // Foreground trio gliding left-to-right across the open golden sky
        { rx0: 0.18, ry0: 0.175, speed: 0.036, scale: 1.12, flapRate: 6.2, phase: 0.0, dir: 1, span: 0.74 },
        { rx0: 0.145, ry0: 0.198, speed: 0.036, scale: 0.96, flapRate: 6.5, phase: 1.4, dir: 1, span: 0.74 },
        { rx0: 0.12, ry0: 0.155, speed: 0.036, scale: 0.88, flapRate: 6.0, phase: 2.8, dir: 1, span: 0.74 },
        // Distant pair drifting gently right-to-left over the clouds
        { rx0: 0.68, ry0: 0.142, speed: 0.025, scale: 0.74, flapRate: 5.4, phase: 0.7, dir: -1, span: 0.66 },
        { rx0: 0.73, ry0: 0.162, speed: 0.025, scale: 0.64, flapRate: 5.7, phase: 2.1, dir: -1, span: 0.66 },
        // Mid-distance solitary swallow sweeping above the rooftops
        { rx0: 0.36, ry0: 0.222, speed: 0.044, scale: 0.82, flapRate: 7.2, phase: 3.9, dir: 1, span: 0.78 },
      ];

      // Clip birds cleanly to the open upper sky wedge so they pass naturally behind tall buildings on the far edges
      ctx.save();
      ctx.beginPath();
      ctx.rect(ox + drawW * 0.21, oy + drawH * 0.09, drawW * 0.59, drawH * 0.23);
      ctx.clip();

      for (const b of birdFlock) {
        const u = ((globalTime * b.speed + b.rx0) % b.span) / b.span; // 0..1 loop across sky
        const rx = b.dir > 0 ? 0.18 + u * b.span : 0.84 - u * b.span;
        const glideWave = Math.sin(globalTime * 1.3 + b.phase) * 0.014;
        const bx = ox + drawW * rx;
        const by = oy + drawH * (b.ry0 + glideWave);
        const fadeEdge = Math.min(1, u * 7, (1 - u) * 7);
        const wingAngle = Math.sin(globalTime * b.flapRate + b.phase);
        const spanPx = 15 * b.scale;
        const wingLift = wingAngle * 8.5 * b.scale;

        ctx.save();
        ctx.translate(bx, by);
        ctx.scale(b.dir, 1);
        ctx.globalAlpha = Math.max(0, fadeEdge * 0.88);

        // Warm backlit silhouette with crisp dark-brown body + curved flapping wings
        ctx.strokeStyle = '#3b2822';
        ctx.lineWidth = Math.max(1.8, 2.5 * b.scale);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        // Far wing (slightly behind)
        ctx.moveTo(1 * b.scale, -1 * b.scale);
        ctx.quadraticCurveTo(-spanPx * 0.35, -wingLift * 1.15 - 3 * b.scale, -spanPx * 0.92, -wingLift * 0.85);
        // Near wing
        ctx.moveTo(2 * b.scale, 0);
        ctx.quadraticCurveTo(spanPx * 0.22, -wingLift - 2 * b.scale, spanPx * 0.95, -wingLift * 0.65);
        ctx.stroke();

        // Slim tapered bird torso & tail
        ctx.fillStyle = '#3b2822';
        ctx.beginPath();
        ctx.ellipse(0, 0.5 * b.scale, 4.6 * b.scale, 1.8 * b.scale, -0.08, 0, Math.PI * 2);
        ctx.fill();

        // Subtle golden afternoon rim highlight along upper wing edge
        ctx.strokeStyle = 'rgba(255, 226, 158, 0.55)';
        ctx.lineWidth = Math.max(0.8, 1.0 * b.scale);
        ctx.beginPath();
        ctx.moveTo(2 * b.scale, -1.2 * b.scale);
        ctx.quadraticCurveTo(spanPx * 0.25, -wingLift - 3.2 * b.scale, spanPx * 0.85, -wingLift * 0.68 - 1);
        ctx.stroke();

        ctx.restore();
      }
      ctx.restore();
    } else if (arena.id === 'saigon_yacht_deck') {
      // Boong Tàu Du Thuyền Quận 1 (View Cầu Ba Son):
      // 1. Shimmering neon Saigon River water reflections (between skyline shoreline y=0.618 & yacht handrail y=0.680)
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const waterTop = oy + drawH * 0.618;
      const railY = oy + drawH * 0.678;
      const riverBands = [
        { rx: 0.34, rw: 0.08, col: '#ffbe66', speed: 2.1, phase: 0.0 },
        { rx: 0.45, rw: 0.09, col: '#b87cff', speed: 2.5, phase: 1.3 },
        { rx: 0.56, rw: 0.08, col: '#56e8ff', speed: 1.9, phase: 2.6 },
        { rx: 0.66, rw: 0.10, col: '#ffe8a8', speed: 2.3, phase: 4.1 },
        { rx: 0.77, rw: 0.07, col: '#ff66c4', speed: 2.7, phase: 5.2 },
      ];
      for (const rb of riverBands) {
        const bx = ox + drawW * rb.rx;
        for (let r = 0; r < 4; r++) {
          const ry = waterTop + (r + 0.5) * ((railY - waterTop) / 4.2);
          const shimmer = 0.14 + 0.12 * Math.sin(globalTime * rb.speed + rb.phase + r * 1.4);
          const shiftX = Math.sin(globalTime * 1.8 + r * 1.9 + rb.phase) * 9;
          const halfW = drawW * rb.rw * (0.42 + r * 0.12);
          ctx.fillStyle = withAlpha(rb.col, shimmer);
          ctx.beginPath();
          ctx.ellipse(bx + shiftX, ry, halfW, 2.2 + r * 0.55, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      // 2. Animated Dolphins leaping smoothly out of the Saigon River at moderate frequency (every ~6.4s)
      // Clipped strictly above the yacht's wooden handrail (y <= railY) so they jump naturally in the river behind the deck!
      const cycleDur = 6.4;
      const leapDur = 1.85;
      const cycleIdx = Math.floor(globalTime / cycleDur);
      const localT = globalTime % cycleDur;

      if (localT < leapDur + 0.65) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(ox + drawW * 0.16, oy + drawH * 0.34, drawW * 0.70, railY - (oy + drawH * 0.34));
        ctx.clip();

        const isLeftSpot = cycleIdx % 2 === 1;
        const hasTwin = cycleIdx % 3 === 2;
        const waterY = oy + drawH * 0.664;
        const jumpSpecs = [
          {
            delay: 0.0,
            startRx: isLeftSpot ? 0.45 : 0.51,
            endRx: isLeftSpot ? 0.29 : 0.67,
            peakH: drawH * 0.092,
            scale: 1.0,
          },
          ...(hasTwin
            ? [
                {
                  delay: 0.28,
                  startRx: isLeftSpot ? 0.48 : 0.48,
                  endRx: isLeftSpot ? 0.34 : 0.62,
                  peakH: drawH * 0.074,
                  scale: 0.82,
                },
              ]
            : []),
        ];

        for (const js of jumpSpecs) {
          const dt = localT - js.delay;
          if (dt < 0 || dt > leapDur + 0.35) continue;

          const p = Math.min(1, dt / leapDur);
          const startX = ox + drawW * js.startRx;
          const endX = ox + drawW * js.endRx;
          const dir = endX >= startX ? 1 : -1;

          // Expanding white river ripple + foam spray on breach (p ~ 0..0.32) & re-entry (p ~ 0.82..1.18)
          const drawSplash = (sx: number, phase: number, sScale: number) => {
            if (phase < 0 || phase > 1) return;
            const alpha = (1 - phase) * 0.88;
            ctx.save();
            // Horizontal river ripple rings
            ctx.strokeStyle = `rgba(215, 244, 255, ${alpha * 0.78})`;
            ctx.lineWidth = 2.0 * sScale;
            ctx.beginPath();
            ctx.ellipse(sx, waterY, (14 + phase * 42) * sScale, (3.2 + phase * 6.5) * sScale, 0, 0, Math.PI * 2);
            ctx.stroke();

            // Arcing water spray droplets
            ctx.fillStyle = `rgba(235, 249, 255, ${alpha})`;
            for (let d = 0; d < 9; d++) {
              const frac = (d / 8) * 2 - 1;
              const dropX = sx + frac * (10 + phase * 34) * sScale;
              const peakDropY = (14 + (1 - Math.abs(frac)) * 22) * sScale;
              const dropY = waterY - Math.sin(phase * Math.PI) * peakDropY;
              const dropR = Math.max(1.0, (2.8 - phase * 1.6) * sScale);
              ctx.beginPath();
              ctx.arc(dropX, dropY, dropR, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
          };

          // Breach splash at launch
          drawSplash(startX, dt / 0.55, js.scale);
          // Re-entry splash as dolphin dives cleanly nose-first back into Saigon River
          if (dt > leapDur * 0.82) {
            drawSplash(endX, (dt - leapDur * 0.82) / 0.55, js.scale * 1.05);
          }

          // Render sleek leaping anime dolphin body along smooth parabolic arc
          if (dt <= leapDur) {
            const dx = startX + (endX - startX) * p;
            // Smooth parabolic arch: starts slightly below waterY, peaks at waterY - peakH, dives cleanly below waterY
            const arch = 4 * p * (1 - p);
            const dy = waterY + 14 * js.scale - arch * (js.peakH + 14 * js.scale);
            // Tangent velocity angle so snout leads upward on breach and dives downward cleanly!
            const vx = (endX - startX) / leapDur;
            const vy = -(4 * (1 - 2 * p)) * (js.peakH + 14 * js.scale) / leapDur;
            const angle = Math.atan2(vy, Math.abs(vx));
            const s = js.scale;

            ctx.save();
            ctx.translate(dx, dy);
            ctx.scale(dir, 1);
            ctx.rotate(angle);

            // Subtle moonlight rim halo around leaping dolphin
            ctx.shadowColor = 'rgba(130, 225, 255, 0.55)';
            ctx.shadowBlur = 10;

            // Main sleek arched dolphin silhouette (blue-slate back with crisp anime ink outline)
            const bodyGrad = ctx.createLinearGradient(0, -14 * s, 0, 11 * s);
            bodyGrad.addColorStop(0, '#4a7ca8');
            bodyGrad.addColorStop(0.52, '#79afd6');
            bodyGrad.addColorStop(1, '#e2f4ff');
            ctx.fillStyle = bodyGrad;
            ctx.strokeStyle = 'rgba(16, 36, 62, 0.78)';
            ctx.lineWidth = 1.4 * s;
            ctx.beginPath();
            // Snout (right, +x) curving smoothly over arched back to slender tail peduncle (left, -x)
            ctx.moveTo(30 * s, 1 * s);
            ctx.quadraticCurveTo(22 * s, -4 * s, 14 * s, -9 * s);
            ctx.quadraticCurveTo(-2 * s, -15 * s, -20 * s, -5 * s);
            ctx.quadraticCurveTo(-28 * s, 0, -34 * s, 4 * s);
            // Lower belly contour curving smoothly back to snout
            ctx.quadraticCurveTo(-20 * s, 6 * s, -6 * s, 7 * s);
            ctx.quadraticCurveTo(10 * s, 8 * s, 22 * s, 5 * s);
            ctx.quadraticCurveTo(28 * s, 4 * s, 30 * s, 1 * s);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();

            // Distinct curved dorsal fin on back
            ctx.fillStyle = '#3d668c';
            ctx.beginPath();
            ctx.moveTo(3 * s, -10 * s);
            ctx.quadraticCurveTo(-5 * s, -22 * s, -11 * s, -19 * s);
            ctx.quadraticCurveTo(-6 * s, -12 * s, -8 * s, -8 * s);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();

            // Forked horizontal tail fluke with gentle swimming flex
            const tailWag = Math.sin(p * Math.PI * 3.5) * 3 * s;
            ctx.fillStyle = '#47749c';
            ctx.beginPath();
            ctx.moveTo(-31 * s, 3 * s);
            ctx.quadraticCurveTo(-39 * s, -6 * s + tailWag, -43 * s, -4 * s + tailWag);
            ctx.quadraticCurveTo(-37 * s, 3 * s + tailWag * 0.5, -34 * s, 5 * s);
            ctx.quadraticCurveTo(-41 * s, 10 * s + tailWag, -38 * s, 14 * s + tailWag);
            ctx.quadraticCurveTo(-32 * s, 8 * s, -29 * s, 4 * s);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();

            // Side pectoral fin
            ctx.fillStyle = '#3e6a92';
            ctx.beginPath();
            ctx.moveTo(7 * s, 5 * s);
            ctx.quadraticCurveTo(1 * s, 14 * s, -5 * s, 13 * s);
            ctx.quadraticCurveTo(-1 * s, 7 * s, 1 * s, 5 * s);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();

            // Moonlight glossy highlight strip along dorsal curve
            ctx.shadowBlur = 0;
            ctx.strokeStyle = 'rgba(235, 250, 255, 0.78)';
            ctx.lineWidth = 1.6 * s;
            ctx.beginPath();
            ctx.moveTo(18 * s, -5 * s);
            ctx.quadraticCurveTo(2 * s, -11 * s, -16 * s, -4 * s);
            ctx.stroke();

            ctx.restore();
          }
        }
        ctx.restore();
      }

      // 3. Warm pulsing glow on the yacht deck floor lanterns & upper right deck lantern
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const deckGlow = 0.22 + Math.sin(globalTime * 4.2) * 0.04;
      const yachtLamps = [
        [ox + drawW * 0.235, oy + drawH * 0.785, 42],
        [ox + drawW * 0.385, oy + drawH * 0.785, 42],
        [ox + drawW * 0.617, oy + drawH * 0.785, 42],
        [ox + drawW * 0.922, oy + drawH * 0.765, 48],
        [ox + drawW * 0.870, oy + drawH * 0.275, 58],
      ];
      for (const [lx, ly, lr] of yachtLamps) {
        const lg = ctx.createRadialGradient(lx, ly, 3, lx, ly, lr);
        lg.addColorStop(0, `rgba(255, 228, 148, ${deckGlow * 1.4})`);
        lg.addColorStop(0.5, `rgba(255, 185, 85, ${deckGlow * 0.55})`);
        lg.addColorStop(1, 'rgba(255, 160, 50, 0)');
        ctx.fillStyle = lg;
        ctx.beginPath();
        ctx.arc(lx, ly, lr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    } else if (arena.id === 'co_loa_citadel_stage') {
      // Cổ Loa Thành: flickering sacred flames on both bronze pedestals + warm golden sunset haze
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const braziers = [
        [ox + drawW * 0.125, oy + drawH * 0.548],
        [ox + drawW * 0.880, oy + drawH * 0.548],
      ];
      for (let i = 0; i < braziers.length; i++) {
        const [bx, by] = braziers[i];
        const flicker = 0.78 + Math.sin(globalTime * 13.5 + i * 2.3) * 0.14 + Math.cos(globalTime * 21 + i) * 0.08;
        const glowR = 88 * flicker;
        const lg = ctx.createRadialGradient(bx, by, 4, bx, by, glowR);
        lg.addColorStop(0, `rgba(255, 240, 168, ${0.42 * flicker})`);
        lg.addColorStop(0.42, `rgba(255, 146, 46, ${0.24 * flicker})`);
        lg.addColorStop(1, 'rgba(255, 100, 20, 0)');
        ctx.fillStyle = lg;
        ctx.beginPath();
        ctx.arc(bx, by, glowR, 0, Math.PI * 2);
        ctx.fill();

        // Dancing flame tongue above bronze cauldron
        const sway = Math.sin(globalTime * 11 + i * 1.9) * 5;
        ctx.fillStyle = `rgba(255, 210, 95, ${0.65 * flicker})`;
        ctx.beginPath();
        ctx.moveTo(bx - 12, by + 6);
        ctx.quadraticCurveTo(bx + sway, by - 28 * flicker, bx + 12, by + 6);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    } else if (arena.id === 'modern_office_stage') {
      // Văn Phòng Công Sở: warm golden late-afternoon sunbeams slanting from left skyline windows
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const rayPulse = 0.065 + Math.sin(globalTime * 0.85) * 0.018;
      const shafts = [
        { x0: 0.08, x1: 0.24, bx0: 0.24, bx1: 0.44 },
        { x0: 0.24, x1: 0.40, bx0: 0.44, bx1: 0.65 },
        { x0: 0.42, x1: 0.56, bx0: 0.64, bx1: 0.84 },
      ];
      for (const sh of shafts) {
        const rg = ctx.createLinearGradient(ox + drawW * sh.x0, oy + drawH * 0.14, ox + drawW * sh.bx1, oy + drawH * 0.86);
        rg.addColorStop(0, `rgba(255, 232, 168, ${rayPulse * 1.65})`);
        rg.addColorStop(0.55, `rgba(255, 214, 140, ${rayPulse * 0.65})`);
        rg.addColorStop(1, 'rgba(255, 200, 120, 0)');
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.moveTo(ox + drawW * sh.x0, oy + drawH * 0.15);
        ctx.lineTo(ox + drawW * sh.x1, oy + drawH * 0.15);
        ctx.lineTo(ox + drawW * sh.bx1, oy + drawH * 0.86);
        ctx.lineTo(ox + drawW * sh.bx0, oy + drawH * 0.86);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    } else if (arena.id === 'mekong_mangrove_boat_stage') {
      // Miền Tây Sông Nước: gentle shimmering mangrove river ripples (strictly above boat deck!) + distant gliding white egrets
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const riverBands = [
        { rx: 0.36, ry: 0.56, rw: 0.12, phase: 0.0 },
        { rx: 0.50, ry: 0.60, rw: 0.18, phase: 1.7 },
        { rx: 0.62, ry: 0.64, rw: 0.16, phase: 3.1 },
        { rx: 0.42, ry: 0.66, rw: 0.14, phase: 4.5 },
      ];
      for (const rb of riverBands) {
        const shimmer = 0.11 + 0.08 * Math.sin(globalTime * 2.2 + rb.phase);
        const shiftX = Math.sin(globalTime * 1.4 + rb.phase) * 10;
        ctx.fillStyle = `rgba(255, 240, 185, ${shimmer})`;
        ctx.beginPath();
        ctx.ellipse(ox + drawW * rb.rx + shiftX, oy + drawH * rb.ry, drawW * rb.rw * 0.5, 2.4, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Gliding white egrets in distant golden Mekong sky (below top HP bars)
      ctx.save();
      const egrets = [
        { rx0: 0.15, ry0: 0.175, speed: 0.022, scale: 0.86, phase: 0.0 },
        { rx0: 0.22, ry0: 0.195, speed: 0.022, scale: 0.72, phase: 1.5 },
        { rx0: 0.55, ry0: 0.165, speed: 0.018, scale: 0.68, phase: 2.8 },
      ];
      for (const eg of egrets) {
        const u = (globalTime * eg.speed + eg.rx0) % 1;
        const ex = ox + drawW * (0.12 + u * 0.78);
        const ey = oy + drawH * (eg.ry0 + Math.sin(globalTime * 1.2 + eg.phase) * 0.012);
        const edgeAlpha = Math.min(1, u * 6, (1 - u) * 6) * 0.88;
        const wing = Math.sin(globalTime * 5.2 + eg.phase) * 7 * eg.scale;
        ctx.save();
        ctx.translate(ex, ey);
        ctx.globalAlpha = Math.max(0, edgeAlpha);
        ctx.strokeStyle = '#fffaf0';
        ctx.lineWidth = 2.0 * eg.scale;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-12 * eg.scale, -wing);
        ctx.quadraticCurveTo(-4 * eg.scale, -wing * 0.5 - 2, 0, 0);
        ctx.quadraticCurveTo(4 * eg.scale, -wing * 0.5 - 2, 12 * eg.scale, -wing);
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }
    ctx.restore();

    // Subtle fighting plane readability rim & ambient tint
    ctx.fillStyle = arena.ambientTint;
    ctx.fillRect(0, 0, width, height);

    // Slow-motion dramatic atmospheric dimming during MATH_BREAK
    if (combatState === 'MATH_BREAK') {
      const vGrad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.55,
        width * 0.16,
        width * 0.5,
        height * 0.55,
        width * 0.72
      );
      vGrad.addColorStop(0, 'rgba(18, 12, 8, 0.14)');
      vGrad.addColorStop(1, 'rgba(8, 6, 12, 0.62)');
      ctx.fillStyle = vGrad;
      ctx.fillRect(0, 0, width, height);
    }

    // Subtle ground horizon contact fade for fighter contrast
    const floorGrad = ctx.createLinearGradient(0, height * (arena.floorYRatio - 0.06), 0, height);
    floorGrad.addColorStop(0, 'rgba(0,0,0,0)');
    floorGrad.addColorStop(1, 'rgba(10,8,6,0.34)');
    ctx.fillStyle = floorGrad;
    ctx.fillRect(0, height * (arena.floorYRatio - 0.06), width, height * 0.3);
  }

  public renderForegroundVFX(
    ctx: CanvasRenderingContext2D,
    arena: ArenaConfig,
    projectiles: ActiveProjectile[],
    floatingTexts: FloatingText[],
    cutIn: CutInBanner | null,
    portraitGetter: (charId: string) => HTMLImageElement | undefined,
    width: number,
    height: number,
    worldToScreenX: (wx: number) => number,
    groundY: number,
    globalTime: number,
    fighterCharIds?: [string, string],
    vfxGetter?: (vfxPath: string) => HTMLImageElement | undefined
  ): void {
    // 1. Active Projectiles / Energy Waves (BIG UPDATE HD VFX Sprites + Batch 5 Vietnamese VFX + Fallback)
    for (const pr of projectiles) {
      const sx = worldToScreenX(pr.x);
      const sy = groundY - pr.y;
      const r = pr.radius * (pr.isCrit ? 1.25 : 1.0);
      const dir = pr.vx >= 0 ? 1 : -1;

      const ownerCharId = fighterCharIds?.[pr.ownerIndex];
      const vfxSpec = ownerCharId ? getSkillVfxSpec(ownerCharId, pr.tier) : undefined;
      const vfxImg = vfxSpec && vfxGetter ? vfxGetter(vfxSpec.path) : undefined;

      if (vfxSpec && vfxImg && vfxImg.complete && vfxImg.naturalWidth > 0 && vfxImg.naturalHeight > 0) {
        const tierMul = pr.tier === 'tier2' ? 1.38 : 1.04;
        const critMul = pr.isCrit ? 1.16 : 1.0;
        const specScale = vfxSpec.scale ?? 1.0;
        const pulse = 1 + Math.sin(globalTime * 16 + pr.id) * 0.045;
        const targetSize = r * 2.55 * tierMul * critMul * specScale * pulse;
        const aspect = vfxImg.naturalWidth / vfxImg.naturalHeight;
        const drawW = aspect >= 1 ? targetSize : targetSize * aspect;
        const drawH = aspect >= 1 ? targetSize / aspect : targetSize;
        const drawY = vfxSpec.groundAligned ? groundY - drawH * 0.44 : sy;

        ctx.save();
        // Subtle luminous energy bloom behind the HD VFX sprite (preserves crisp sprite detail!)
        ctx.globalCompositeOperation = 'lighter';
        const auraR = Math.max(drawW, drawH) * 0.56;
        const bgGrad = ctx.createRadialGradient(sx, drawY, auraR * 0.08, sx, drawY, auraR);
        bgGrad.addColorStop(0, withAlpha(pr.isCrit ? '#ffe47a' : pr.color, 0.3));
        bgGrad.addColorStop(0.55, withAlpha(pr.accentColor, 0.16));
        bgGrad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = bgGrad;
        ctx.beginPath();
        ctx.arc(sx, drawY, auraR, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        ctx.save();
        ctx.translate(sx, drawY);
        ctx.scale(dir, 1);
        if (vfxSpec.spin) {
          ctx.rotate(globalTime * (pr.tier === 'tier2' ? 8.5 : 6.5));
        }
        if (vfxSpec.additive) {
          ctx.globalCompositeOperation = 'lighter';
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.shadowColor = pr.isCrit ? '#ffcf48' : pr.color;
        ctx.shadowBlur = pr.tier === 'tier2' ? 24 : 14;
        ctx.drawImage(vfxImg, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
        ctx.restore();
        continue;
      }

      if (pr.style === 'boulder_earth') {
        // Sơn Tinh: Spinning Jagged Mountain Boulder (T1) / Tectonic Meteor Slab (T2 Dời Non Lấp Bể)
        ctx.save();
        ctx.translate(sx, sy - (pr.tier === 'tier2' ? 18 : 0));
        ctx.rotate(globalTime * 7.5 * dir);
        const br = pr.tier === 'tier2' ? r * 1.18 : r * 0.92;
        ctx.fillStyle = '#6c5a46';
        ctx.strokeStyle = '#241a12';
        ctx.lineWidth = 3;
        ctx.beginPath();
        for (let k = 0; k < 8; k++) {
          const ang = (k / 8) * Math.PI * 2;
          const rad = br * (k % 2 === 0 ? 1.0 : 0.78);
          if (k === 0) ctx.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
          else ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        // Glowing golden-amber tectonic cracks
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(-br * 0.55, -br * 0.15);
        ctx.lineTo(0, br * 0.12);
        ctx.lineTo(br * 0.52, -br * 0.25);
        ctx.moveTo(0, br * 0.12);
        ctx.lineTo(br * 0.15, br * 0.58);
        ctx.stroke();
        ctx.restore();
      } else if (pr.style === 'melinh_banner') {
        // Hai Bà Trưng: Blazing Crimson-Gold Đông Sơn Sunburst & Lạc Wave Crest
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const grad = ctx.createRadialGradient(sx, sy, r * 0.12, sx, sy, r * 1.45);
        grad.addColorStop(0, '#fff7c2');
        grad.addColorStop(0.45, '#ff8f26');
        grad.addColorStop(0.8, 'rgba(204, 34, 34, 0.55)');
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(sx, sy, r * 1.45, 0, Math.PI * 2);
        ctx.fill();
        // Rotating Đông Sơn bronze drum solar ring
        ctx.translate(sx, sy);
        ctx.rotate(globalTime * 5 * dir);
        ctx.strokeStyle = '#ffe57a';
        ctx.lineWidth = pr.tier === 'tier2' ? 4.5 : 3;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
        ctx.stroke();
        for (let ray = 0; ray < 8; ray++) {
          const a = (ray / 8) * Math.PI * 2;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * r * 0.42, Math.sin(a) * r * 0.42);
          ctx.lineTo(Math.cos(a) * r * 0.96, Math.sin(a) * r * 0.96);
          ctx.stroke();
        }
        ctx.restore();
      } else if (pr.style === 'office_files') {
        // Nữ Văn Phòng: Swirling A4 Papers & Sticky Notes + Giant Red "REJECTED" Seal on Ulti T2!
        ctx.save();
        const sheetCount = pr.tier === 'tier2' ? 9 : 6;
        for (let k = 0; k < sheetCount; k++) {
          const ang = globalTime * 9 + k * 1.05;
          const ox = Math.cos(ang) * r * 0.75;
          const oy = Math.sin(ang * 1.3) * r * 0.55;
          ctx.save();
          ctx.translate(sx + ox, sy + oy);
          ctx.rotate(ang);
          ctx.fillStyle = k % 3 === 0 ? '#fff08a' : '#f7f9fc';
          ctx.strokeStyle = '#5c6a80';
          ctx.lineWidth = 1.4;
          const pw = k % 3 === 0 ? 18 : 26;
          const ph = k % 3 === 0 ? 18 : 34;
          ctx.fillRect(-pw * 0.5, -ph * 0.5, pw, ph);
          ctx.strokeRect(-pw * 0.5, -ph * 0.5, pw, ph);
          ctx.restore();
        }
        if (pr.tier === 'tier2') {
          ctx.translate(sx, sy);
          ctx.rotate(-0.18);
          ctx.fillStyle = 'rgba(255, 250, 245, 0.94)';
          ctx.strokeStyle = '#e02436';
          ctx.lineWidth = 4;
          ctx.fillRect(-62, -24, 124, 48);
          ctx.strokeRect(-62, -24, 124, 48);
          ctx.font = '900 18px "Segoe UI", system-ui, sans-serif';
          ctx.fillStyle = '#e02436';
          ctx.textAlign = 'center';
          ctx.fillText('REJECTED', 0, 7);
        }
        ctx.restore();
      } else if (pr.style === 'mech_keyboard') {
        // Nam IT: Neon RGB Flying Keycaps (ESC, CTRL, ALT, DEL, ENTER) + brief BSOD Glitch Overlay on Ulti T2!
        ctx.save();
        const labels = ['ESC', 'CTRL', 'ALT', 'DEL', 'ENT', 'F5'];
        const colors = ['#38e8ff', '#ff4fd8', '#7cff5c', '#ffd166', '#66a3ff', '#ff5964'];
        const count = pr.tier === 'tier2' ? 6 : 5;
        for (let k = 0; k < count; k++) {
          const ang = globalTime * 8 + k * 1.1;
          const kx = sx + Math.cos(ang) * r * 0.72;
          const ky = sy + Math.sin(ang * 1.2) * r * 0.52;
          ctx.save();
          ctx.translate(kx, ky);
          ctx.rotate(Math.sin(ang) * 0.45);
          ctx.fillStyle = '#181e2c';
          ctx.strokeStyle = colors[k % colors.length];
          ctx.lineWidth = 2.4;
          ctx.fillRect(-18, -14, 36, 28);
          ctx.strokeRect(-18, -14, 36, 28);
          ctx.font = '900 10px ui-monospace, monospace';
          ctx.fillStyle = colors[k % colors.length];
          ctx.textAlign = 'center';
          ctx.fillText(labels[k % labels.length], 0, 4);
          ctx.restore();
        }
        ctx.restore();
      } else if (pr.style === 'fruit_basket') {
        // Cô Gái Miền Tây: Rainbow Tropical Fruit Volley (T1) / Giant Spiked Durian Drop + Target Ring (T2)!
        ctx.save();
        if (pr.tier === 'tier2') {
          // Ground warning target ring under incoming giant durian
          ctx.strokeStyle = 'rgba(185, 255, 76, 0.82)';
          ctx.lineWidth = 3.5;
          ctx.beginPath();
          ctx.ellipse(sx, groundY - 4, r * 0.95, 16, 0, 0, Math.PI * 2);
          ctx.stroke();

          // Giant spiked glowing Sầu Riêng!
          ctx.translate(sx, sy - 24);
          ctx.rotate(globalTime * 6 * dir);
          const dr = r * 0.88;
          ctx.fillStyle = '#99b83c';
          ctx.strokeStyle = '#3c4a12';
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          const spikes = 16;
          for (let s = 0; s < spikes * 2; s++) {
            const a = (s / (spikes * 2)) * Math.PI * 2;
            const rad = s % 2 === 0 ? dr * 1.12 : dr * 0.84;
            if (s === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
            else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
          }
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else {
          // Colorful spinning Mekong fruits (Cam, Dừa, Mãng Cầu, Mít)
          const fruitColors = ['#ff8c1a', '#4fa83b', '#b8db4b', '#ffd23f'];
          for (let k = 0; k < 4; k++) {
            const ang = globalTime * 8 + k * 1.57;
            const fx = sx + Math.cos(ang) * r * 0.68;
            const fy = sy + Math.sin(ang) * r * 0.48;
            ctx.fillStyle = fruitColors[k];
            ctx.strokeStyle = '#243012';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(fx, fy, 13 + (k % 2) * 3, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }
        ctx.restore();
      } else {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const grad = ctx.createRadialGradient(sx, sy, r * 0.15, sx, sy, r * 1.45);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.35, pr.color);
        grad.addColorStop(0.75, withAlpha(pr.accentColor, 0.65));
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(sx, sy, r * 1.45, 0, Math.PI * 2);
        ctx.fill();

        // Crescent energy wave arc
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = pr.tier === 'tier2' ? 7 : 4.5;
        ctx.beginPath();
        ctx.arc(sx - dir * r * 0.25, sy, r * 0.9, dir > 0 ? -1.1 : Math.PI - 1.1, dir > 0 ? 1.1 : Math.PI + 1.1);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 1b. Non-blocking brief BSOD Glitch Overlay flash (~0.55s) during Nam IT's Ulti Cut-In!
    if (
      cutIn &&
      cutIn.active &&
      cutIn.tier === 'tier2' &&
      cutIn.character.character_id === 'it_guy' &&
      cutIn.duration - cutIn.timer < 0.62
    ) {
      const elapsed = cutIn.duration - cutIn.timer;
      const alpha = Math.max(0, (1 - elapsed / 0.62) * 0.44);
      ctx.save();
      ctx.fillStyle = `rgba(0, 102, 214, ${alpha})`;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha * 1.85})`;
      ctx.font = '700 44px ui-monospace, Menlo, Consolas, monospace';
      ctx.fillText(':(', 92, 210);
      ctx.font = '700 18px ui-monospace, Menlo, Consolas, monospace';
      ctx.fillText('CRITICAL_MATH_OVERFLOW • STOP CODE: BSOD_ULTI_0xDEAD', 92, 252);
      // Scanline glitch strips
      ctx.fillStyle = `rgba(56, 232, 255, ${alpha * 0.9})`;
      const stripY = ((globalTime * 420) % (height - 40)) + 20;
      ctx.fillRect(0, stripY, width, 6);
      ctx.restore();
    }

    // 2. Burst Particles (Sparks, Rings, Heavy Slash Cross, Shield Shards)
    ctx.save();
    for (const b of this.burstParticles) {
      const progress = 1 - b.life / b.maxLife;
      const alpha = Math.max(0, 1 - progress);
      if (b.kind === 'ring') {
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = withAlpha(b.color, alpha * 0.9);
        ctx.lineWidth = Math.max(1.5, (1 - progress) * 9);
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.size * (0.2 + progress * 0.85), 0, Math.PI * 2);
        ctx.stroke();
      } else if (b.kind === 'slash') {
        ctx.globalCompositeOperation = 'lighter';
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.angle);
        ctx.fillStyle = withAlpha('#ffffff', alpha);
        ctx.shadowColor = b.color;
        ctx.shadowBlur = 22;
        ctx.beginPath();
        ctx.moveTo(-b.size, 0);
        ctx.quadraticCurveTo(0, -16 * alpha, b.size, 0);
        ctx.quadraticCurveTo(0, 16 * alpha, -b.size, 0);
        ctx.fill();
        ctx.restore();
      } else if (b.kind === 'shard') {
        ctx.globalCompositeOperation = 'source-over';
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.angle);
        ctx.fillStyle = withAlpha(b.color, alpha);
        ctx.beginPath();
        ctx.moveTo(0, -b.size);
        ctx.lineTo(b.size * 0.7, b.size * 0.6);
        ctx.lineTo(-b.size * 0.7, b.size * 0.4);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else {
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = withAlpha(b.color, alpha);
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.size * (0.4 + 0.6 * alpha), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    // 3. Ambient Foreground Parallax Particles
    ctx.save();
    for (const p of this.ambientParticles) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = p.alpha;
      ctx.fillStyle = p.color;
      if (
        (arena.particleType === 'sand_leaves' ||
          arena.particleType === 'forest_fireflies' ||
          arena.particleType === 'mekong_river') &&
        p.size > 5
      ) {
        ctx.beginPath();
        ctx.ellipse(0, 0, p.size * 1.4, p.size * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (
        arena.particleType === 'fire_embers' ||
        arena.particleType === 'forest_fireflies' ||
        arena.particleType === 'castle_fireworks' ||
        arena.particleType === 'alley_birds' ||
        arena.particleType === 'yacht_dolphins' ||
        arena.particleType === 'co_loa_braziers' ||
        arena.particleType === 'office_sunbeams' ||
        arena.particleType === 'mekong_river'
      ) {
        ctx.globalCompositeOperation = 'lighter';
        const pulse =
          arena.particleType === 'forest_fireflies' ||
          arena.particleType === 'yacht_dolphins' ||
          arena.particleType === 'co_loa_braziers'
            ? 0.55 + 0.45 * Math.sin(globalTime * 4.5 + p.rot * 3)
            : 1;
        ctx.globalAlpha = p.alpha * pulse;
        ctx.beginPath();
        ctx.arc(0, 0, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (arena.particleType === 'cosmic_stars') {
        ctx.globalCompositeOperation = 'lighter';
        ctx.beginPath();
        ctx.moveTo(0, -p.size * 1.5);
        ctx.lineTo(p.size * 0.6, 0);
        ctx.lineTo(0, p.size * 1.5);
        ctx.lineTo(-p.size * 0.6, 0);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.75, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();

    // 4. Floating Damage & Combat Callout Numbers (Tekken 8 Typography)
    ctx.save();
    for (const ft of floatingTexts) {
      const alpha = Math.min(1, (ft.life / ft.maxLife) * 2.2);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(ft.x, ft.y);
      const pop = ft.life > ft.maxLife * 0.82 ? 1.28 : 1.0;
      ctx.scale(ft.scale * pop, ft.scale * pop);
      const isDmgNum = /^-\d+/.test(ft.text.trim());
      ctx.font = isDmgNum
        ? 'italic 800 38px "Chakra Petch", "Be Vietnam Pro", system-ui, sans-serif'
        : 'italic 800 28px "Chakra Petch", "Be Vietnam Pro", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = isDmgNum ? 7 : 6;
      ctx.strokeStyle = 'rgba(8, 10, 16, 0.96)';
      ctx.strokeText(ft.text, 0, 0);
      if (isDmgNum) {
        const dg = ctx.createLinearGradient(0, -30, 0, 6);
        dg.addColorStop(0, '#fff4b8');
        dg.addColorStop(0.45, '#ffae00');
        dg.addColorStop(1, '#e6192e');
        ctx.fillStyle = dg;
      } else {
        ctx.fillStyle = ft.color;
      }
      ctx.fillText(ft.text, 0, 0);
      if (ft.subtext) {
        ctx.font = 'italic 800 14px "Be Vietnam Pro", "Chakra Petch", system-ui, sans-serif';
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(6, 9, 15, 0.94)';
        ctx.strokeText(ft.subtext, 0, 22);
        ctx.fillStyle = '#e8f6ff';
        ctx.fillText(ft.subtext, 0, 22);
      }
      ctx.restore();
    }
    ctx.restore();

    // 5. Full-Screen Anime Skill / Ulti Cut-In Banner!
    if (cutIn && cutIn.active) {
      this.renderCutInBanner(ctx, cutIn, portraitGetter, width, height, globalTime);
    }
  }

  private renderCutInBanner(
    ctx: CanvasRenderingContext2D,
    cutIn: CutInBanner,
    portraitGetter: (charId: string) => HTMLImageElement | undefined,
    width: number,
    height: number,
    t: number
  ): void {
    const p = 1 - cutIn.timer / cutIn.duration;
    const enter = Math.min(1, p / 0.16);
    const exit = p > 0.8 ? Math.max(0, (1 - p) / 0.2) : 1;
    const alpha = enter * exit;
    const isP1 = cutIn.playerIndex === 0;
    const dir = isP1 ? 1 : -1;

    ctx.save();
    ctx.globalAlpha = alpha;

    // Dramatic dark diagonal anime speed-line strip
    const bandH = cutIn.tier === 'tier2' ? 195 : 155;
    const bandY = height * 0.34;
    const slideOffset = (1 - enter) * -width * 0.4 * dir;

    ctx.save();
    ctx.translate(slideOffset, 0);

    // Strip background gradient
    const bgGrad = ctx.createLinearGradient(0, bandY, width, bandY + bandH);
    bgGrad.addColorStop(0, 'rgba(8, 12, 20, 0.95)');
    bgGrad.addColorStop(0.5, withAlpha(cutIn.character.primaryColor, 0.92));
    bgGrad.addColorStop(1, 'rgba(8, 12, 20, 0.95)');

    ctx.fillStyle = bgGrad;
    ctx.beginPath();
    ctx.moveTo(-40, bandY + (isP1 ? 14 : -14));
    ctx.lineTo(width + 40, bandY + (isP1 ? -14 : 14));
    ctx.lineTo(width + 40, bandY + bandH + (isP1 ? -14 : 14));
    ctx.lineTo(-40, bandY + bandH + (isP1 ? 14 : -14));
    ctx.closePath();
    ctx.fill();

    // Brushed energy border trim
    ctx.strokeStyle = cutIn.isCrit ? '#ffae00' : isP1 ? '#00b8ff' : '#e6192e';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Speed lines inside banner
    ctx.strokeStyle = withAlpha('#ffffff', 0.22);
    ctx.lineWidth = 2;
    for (let i = 0; i < 18; i++) {
      const ly = bandY + 12 + (i / 18) * (bandH - 24);
      const lx = ((t * 1400 * dir + i * 197) % (width + 400)) - 200;
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(lx + 180, ly);
      ctx.stroke();
    }

    // High-res Character Portrait inside the Cut-In
    const portrait = portraitGetter(cutIn.character.character_id);
    if (portrait) {
      const pSize = bandH * 1.24;
      const px = isP1 ? width * 0.14 : width * 0.86 - pSize;
      const py = bandY + bandH - pSize + 8;
      ctx.save();
      ctx.shadowColor = cutIn.character.auraColor;
      ctx.shadowBlur = 24;
      ctx.drawImage(portrait, px, py, pSize, pSize);
      ctx.restore();
    }

    // Skill Title & Crit Badge (Chakra Petch + Be Vietnam Pro)
    const textX = isP1 ? width * 0.34 : width * 0.66;
    ctx.textAlign = isP1 ? 'left' : 'right';

    ctx.font = 'italic 800 17px "Chakra Petch", "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillStyle = cutIn.isCrit ? '#ffcf5c' : '#8ce3ff';
    const tag = cutIn.isCrit
      ? `⚡ CRITICAL 1.25× • ${cutIn.skillSubtitle}`
      : cutIn.skillSubtitle;
    ctx.fillText(tag, textX, bandY + bandH * 0.36);

    ctx.font = `italic 800 ${cutIn.tier === 'tier2' ? 40 : 32}px "Chakra Petch", "Be Vietnam Pro", system-ui, sans-serif`;
    ctx.lineWidth = 7;
    ctx.strokeStyle = '#070a12';
    ctx.strokeText(cutIn.skillName, textX, bandY + bandH * 0.72);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(cutIn.skillName, textX, bandY + bandH * 0.72);

    ctx.restore();
    ctx.restore();
  }
}
