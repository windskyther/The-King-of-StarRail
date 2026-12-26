import { fromFixed } from '@engine/math/fixed';
import type { ElementType } from '@engine/types/fighter';
import type { GameState, SimEvent } from '@engine/types/state';
import type { FightingCamera } from './camera';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
  gravity: number;
  streak?: boolean;
}

interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  life: number;
  maxLife: number;
  ellipseRatio?: number;
}

interface FloatingPopup {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
  big: boolean;
}

const ELEMENT_COLORS: Record<ElementType, string> = {
  fire: '#ff7a33',
  wind: '#34d399',
  physical: '#e2e8f0',
  ice: '#60a5fa',
  lightning: '#c084fc',
  quantum: '#818cf8',
  imaginary: '#fbbf24',
};

/**
 * Presentation-only pixel VFX system:
 * directional hit streaks, Perfect Guard golden parries, Weakness Break shatters,
 * double-jump / platform-land rings, SAM embers, and crisp floating popups.
 */
export class VfxManager {
  private readonly particles: Particle[] = [];
  private readonly waves: Shockwave[] = [];
  private readonly popups: FloatingPopup[] = [];
  private flashAlpha = 0;
  private flashColor = '#ffffff';

  clear(): void {
    this.particles.length = 0;
    this.waves.length = 0;
    this.popups.length = 0;
    this.flashAlpha = 0;
  }

  handleEvents(
    events: readonly SimEvent[],
    camera: FightingCamera,
    floorImageY: number,
  ): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'perfect_guard': {
          const wx = fromFixed(ev.x);
          const wy = floorImageY - fromFixed(ev.y);
          this.spawnBurst(wx, wy, '#fef08a', 20, 5.4, 3, true);
          this.spawnBurst(wx, wy, '#67e8f9', 12, 4.0, 2, false);
          this.waves.push({
            x: wx,
            y: wy,
            radius: 6,
            maxRadius: 52,
            color: '#fef08a',
            life: 16,
            maxLife: 16,
          });
          this.popups.push({
            x: wx,
            y: wy - 26,
            vy: -0.75,
            text: 'PERFECT GUARD! +1 SP',
            color: '#fef08a',
            life: 44,
            maxLife: 44,
            big: true,
          });
          this.flashColor = '#fef08a';
          this.flashAlpha = 0.28;
          camera.triggerShake(5.5);
          break;
        }

        case 'hit': {
          const wx = fromFixed(ev.x);
          const wy = floorImageY - fromFixed(ev.y);
          if (ev.blocked) {
            this.spawnBurst(wx, wy, '#7dd3fc', 9, 3.4, 2, true);
            this.waves.push({
              x: wx,
              y: wy,
              radius: 4,
              maxRadius: 24,
              color: '#7dd3fc',
              life: 10,
              maxLife: 10,
            });
            this.popups.push({
              x: wx,
              y: wy - 14,
              vy: -0.6,
              text: 'GUARD',
              color: '#93c5fd',
              life: 24,
              maxLife: 24,
              big: false,
            });
            camera.triggerShake(2.5);
          } else {
            const col = ELEMENT_COLORS[ev.element];
            this.spawnBurst(
              wx,
              wy,
              col,
              ev.heavy ? 20 : 12,
              ev.heavy ? 5.6 : 3.8,
              ev.heavy ? 3 : 2,
              true,
            );
            this.spawnBurst(wx, wy, '#ffffff', 6, 3.0, 2, true);
            this.waves.push({
              x: wx,
              y: wy,
              radius: 5,
              maxRadius: ev.heavy ? 38 : 22,
              color: col,
              life: 12,
              maxLife: 12,
            });
            this.popups.push({
              x: wx,
              y: wy - 18,
              vy: -0.9,
              text: `-${ev.damage}`,
              color: ev.heavy ? '#fde047' : '#ffffff',
              life: 32,
              maxLife: 32,
              big: ev.heavy,
            });
            camera.triggerShake(ev.heavy ? 6.8 : 3.4);
          }
          break;
        }

        case 'weakness_break': {
          const wx = fromFixed(ev.x);
          const wy = floorImageY - fromFixed(ev.y);
          const col = ELEMENT_COLORS[ev.element];
          this.spawnBurst(wx, wy, '#fef08a', 26, 6.8, 3, true);
          this.spawnBurst(wx, wy, col, 24, 6.0, 4, true);
          this.waves.push({
            x: wx,
            y: wy,
            radius: 8,
            maxRadius: 80,
            color: '#fef08a',
            life: 22,
            maxLife: 22,
          });
          this.popups.push({
            x: wx,
            y: wy - 34,
            vy: -0.65,
            text: `WEAKNESS BREAK! -${ev.bonusDamage}`,
            color: '#fde047',
            life: 54,
            maxLife: 54,
            big: true,
          });
          this.flashColor = '#fef08a';
          this.flashAlpha = 0.52;
          camera.triggerShake(11);
          camera.triggerZoomPulse(1.04);
          break;
        }

        case 'super_flash': {
          this.flashColor = ev.isInstall ? '#ff7a1f' : '#34d399';
          this.flashAlpha = 0.42;
          camera.triggerShake(8);
          camera.triggerZoomPulse(1.045);
          break;
        }

        case 'jump': {
          const wx = fromFixed(ev.x);
          const wy = floorImageY - fromFixed(ev.y);
          if (ev.doubleJump) {
            // Crisp holographic air-jump ring under boots!
            this.waves.push({
              x: wx,
              y: wy - 2,
              radius: 4,
              maxRadius: 24,
              color: '#67e8f9',
              life: 14,
              maxLife: 14,
              ellipseRatio: 0.35,
            });
            this.spawnBurst(wx, wy - 2, '#67e8f9', 8, 2.6, 2, false);
          } else {
            this.spawnBurst(wx, wy - 2, '#cbd5e1', 5, 2.0, 2, false);
          }
          break;
        }

        case 'turn': {
          const wx = fromFixed(ev.x);
          const wy = floorImageY - fromFixed(ev.y);
          // Crisp skid dust puff under boots when pivoting turnaround!
          this.spawnBurst(wx, wy - 2, '#e2e8f0', 6, 2.2, 2, false);
          break;
        }

        case 'dash': {
          const wx = fromFixed(ev.x);
          const wy = floorImageY - fromFixed(ev.y) - (ev.air ? 30 : 6);
          this.spawnBurst(wx, wy, ev.air ? '#5eead4' : '#cbd5e1', 8, 2.8, 2, true);
          break;
        }

        case 'land': {
          const wx = fromFixed(ev.x);
          const wy = floorImageY - fromFixed(ev.y);
          this.spawnBurst(wx, wy - 2, ev.onPlatform ? '#fde68a' : '#cbd5e1', 6, 2.2, 2, false);
          if (ev.onPlatform) {
            this.waves.push({
              x: wx,
              y: wy,
              radius: 4,
              maxRadius: 22,
              color: '#67e8f9',
              life: 12,
              maxLife: 12,
              ellipseRatio: 0.25,
            });
          }
          break;
        }

        case 'bounce_pad': {
          const wx = fromFixed(ev.x);
          const wy = floorImageY - fromFixed(ev.y);
          const isBubble = ev.kind === 'dream_bubble';
          const col1 = isBubble ? '#fde68a' : '#38bdf8';
          const col2 = isBubble ? '#f0abfc' : '#5eead4';
          this.spawnBurst(wx, wy, col1, 14, 3.8, 2, false);
          this.spawnBurst(wx, wy - 6, col2, 10, 4.4, 2, true);
          this.waves.push({
            x: wx,
            y: wy,
            radius: 6,
            maxRadius: 36,
            color: col1,
            life: 16,
            maxLife: 16,
            ellipseRatio: 0.42,
          });
          this.waves.push({
            x: wx,
            y: wy - 10,
            radius: 4,
            maxRadius: 28,
            color: col2,
            life: 14,
            maxLife: 14,
            ellipseRatio: 0.45,
          });
          this.popups.push({
            x: wx,
            y: wy - 24,
            vy: -0.75,
            text: isBubble ? '梦泡跃升!' : '反重力跃迁!',
            color: col1,
            life: 28,
            maxLife: 28,
            big: false,
          });
          break;
        }

        case 'form_switch': {
          const wx = fromFixed(ev.x);
          const wy = floorImageY - fromFixed(ev.y);
          const col = ev.toEvernight ? '#e11d48' : '#67e8f9';
          this.spawnBurst(wx, wy, col, 16, 4.6, 3, true);
          this.spawnBurst(wx, wy, '#ffffff', 8, 3.2, 2, false);
          this.waves.push({
            x: wx,
            y: wy,
            radius: 6,
            maxRadius: 46,
            color: col,
            life: 16,
            maxLife: 16,
          });
          this.flashColor = col;
          this.flashAlpha = 0.2;
          camera.triggerShake(4.5);
          break;
        }

        case 'ice_mark_detonate': {
          const wx = fromFixed(ev.x);
          const wy = floorImageY - fromFixed(ev.y);
          this.spawnBurst(wx, wy, '#c4b5fd', 20, 5.8, 3, true);
          this.spawnBurst(wx, wy, '#e11d48', 14, 4.4, 2, false);
          this.waves.push({
            x: wx,
            y: wy,
            radius: 6,
            maxRadius: 58,
            color: '#c4b5fd',
            life: 18,
            maxLife: 18,
          });
          this.popups.push({
            x: wx,
            y: wy - 28,
            vy: -0.7,
            text: `留影爆裂! -${ev.damage}`,
            color: '#fda4af',
            life: 40,
            maxLife: 40,
            big: true,
          });
          camera.triggerShake(6.5);
          break;
        }

        case 'puppet_break': {
          const wx = fromFixed(ev.x);
          const wy = floorImageY - fromFixed(ev.y);
          this.spawnBurst(wx, wy, '#fde047', 24, 5.8, 3, true);
          this.spawnBurst(wx, wy, '#fef9c3', 14, 4.2, 2, false);
          this.waves.push({
            x: wx,
            y: wy,
            radius: 6,
            maxRadius: 56,
            color: '#facc15',
            life: 18,
            maxLife: 18,
          });
          this.popups.push({
            x: wx,
            y: wy - 26,
            vy: -0.75,
            text: '衣匠破损!',
            color: '#fde047',
            life: 44,
            maxLife: 44,
            big: true,
          });
          camera.triggerShake(6.5);
          break;
        }

        case 'sakura_detonate': {
          const wx = fromFixed(ev.x);
          const wy = floorImageY - fromFixed(ev.y);
          this.spawnBurst(wx, wy, '#f43f5e', ev.doubleDamage ? 28 : 18, ev.doubleDamage ? 6.2 : 4.6, 3, true);
          this.spawnBurst(wx, wy, '#fda4af', ev.doubleDamage ? 18 : 12, 3.6, 2, false);
          this.spawnBurst(wx, wy, '#ffffff', 8, 4.0, 2, true);
          this.waves.push({
            x: wx,
            y: wy,
            radius: 6,
            maxRadius: ev.doubleDamage ? 76 : 50,
            color: '#fb7185',
            life: 16,
            maxLife: 16,
          });
          this.popups.push({
            x: wx,
            y: wy - 28,
            vy: -0.85,
            text: ev.doubleDamage ? `见切·双倍爆斩! -${ev.damage}` : `绯樱爆斩! -${ev.damage}`,
            color: ev.doubleDamage ? '#fef08a' : '#fda4af',
            life: 44,
            maxLife: 44,
            big: true,
          });
          this.flashColor = ev.doubleDamage ? '#fb7185' : '#fda4af';
          this.flashAlpha = ev.doubleDamage ? 0.34 : 0.18;
          camera.triggerShake(ev.doubleDamage ? 8.5 : 5.0);
          break;
        }

        case 'ko': {
          const wx = fromFixed(ev.x);
          const wy = floorImageY - fromFixed(ev.y);
          this.spawnBurst(wx, wy, '#fb7185', 30, 6.4, 3, true);
          this.waves.push({
            x: wx,
            y: wy,
            radius: 10,
            maxRadius: 100,
            color: '#f43f5e',
            life: 28,
            maxLife: 28,
          });
          this.flashColor = '#ffffff';
          this.flashAlpha = 0.62;
          camera.triggerShake(12);
          camera.triggerZoomPulse(1.05);
          break;
        }

        default:
          break;
      }
    }
  }

  update(state: Readonly<GameState>, floorImageY: number): void {
    for (const f of state.fighters) {
      if (f.enhancedFrames > 0) {
        const isAglaea = f.fighterId === 'aglaea';
        // Rising embers (Firefly crimson/orange) OR golden silk lightning motes (Aglaea Supreme Stance)
        if (state.frame % 3 === 0) {
          const fx = fromFixed(f.x) + (Math.random() - 0.5) * 42;
          const fy = floorImageY - fromFixed(f.y) - 10 - Math.random() * 60;
          this.particles.push({
            x: fx,
            y: fy,
            vx: (Math.random() - 0.5) * 1.1,
            vy: -1.1 - Math.random() * 1.5,
            size: Math.random() > 0.5 ? 3 : 2,
            color: isAglaea
              ? Math.random() > 0.4
                ? '#fde047'
                : Math.random() > 0.4
                  ? '#f59e0b'
                  : '#fef9c3'
              : Math.random() > 0.4
                ? '#ff4d2e'
                : Math.random() > 0.4
                  ? '#ff8c24'
                  : '#fde047',
            life: 22,
            maxLife: 22,
            gravity: -0.02,
          });
        }
        // Blade-tip ember/lightning trail during Empowered attacks!
        if (f.action === 'attack' && state.frame % 2 === 0) {
          const tipX = fromFixed(f.x) + f.facing * (18 + Math.random() * 26);
          const tipY = floorImageY - fromFixed(f.y) - 24 - Math.random() * 34;
          this.particles.push({
            x: tipX,
            y: tipY,
            vx: f.facing * (1.2 + Math.random() * 1.8),
            vy: (Math.random() - 0.5) * 1.6,
            size: 2,
            color: isAglaea
              ? Math.random() > 0.35
                ? '#fde047'
                : '#ffffff'
              : Math.random() > 0.35
                ? '#ff3b30'
                : '#fde047',
            life: 14,
            maxLife: 14,
            gravity: 0.02,
            streak: true,
          });
        }
      }
      // Aglaea Puppet Channeling golden silk fingertip sparks & Swap endpoint bursts!
      if (f.fighterId === 'aglaea') {
        if (f.action === 'puppet_hold' && state.frame % 4 === 0) {
          const hx = fromFixed(f.x) + f.facing * 14 + (Math.random() - 0.5) * 14;
          const hy = floorImageY - fromFixed(f.y) - 52 + (Math.random() - 0.5) * 12;
          this.particles.push({
            x: hx,
            y: hy,
            vx: (Math.random() - 0.5) * 0.9,
            vy: -0.6 - Math.random() * 0.8,
            size: 2,
            color: Math.random() > 0.4 ? '#fde047' : '#fef9c3',
            life: 16,
            maxLife: 16,
            gravity: -0.01,
          });
        }
        if (f.puppet && f.puppet.swapBeamFrames === 11) {
          this.spawnBurst(
            fromFixed(f.puppet.swapFromX),
            floorImageY - fromFixed(f.puppet.swapFromY),
            '#fde047',
            14,
            4.2,
            2,
            true,
          );
          this.spawnBurst(
            fromFixed(f.puppet.swapToX),
            floorImageY - fromFixed(f.puppet.swapToY),
            '#fef9c3',
            14,
            4.2,
            2,
            true,
          );
        }
      }
      // Feiying drifting crimson-pink sakura petals during Iaijutsu attacks & Ultimate!
      if (
        f.fighterId === 'feiying' &&
        f.action === 'attack' &&
        (f.currentMove === 'heavy' ||
          f.currentMove === 'skill' ||
          f.currentMove === 'parry_counter' ||
          f.currentMove === 'ultimate') &&
        state.frame % 2 === 0
      ) {
        const fx = fromFixed(f.x) + (Math.random() - 0.5) * 60;
        const fy = floorImageY - fromFixed(f.y) - 10 - Math.random() * 68;
        this.particles.push({
          x: fx,
          y: fy,
          vx: -f.facing * (0.8 + Math.random() * 1.6),
          vy: 0.4 + Math.random() * 1.1,
          size: Math.random() > 0.4 ? 3 : 2,
          color: Math.random() > 0.45 ? '#fda4af' : Math.random() > 0.4 ? '#fb7185' : '#e11d48',
          life: 28,
          maxLife: 28,
          gravity: 0.02,
          streak: false,
        });
      }
      // Dan Heng Ultimate ink-green wind vortex & drifting crimson maple leaf pixels!
      if (
        f.fighterId === 'danheng' &&
        f.action === 'attack' &&
        f.currentMove === 'ultimate' &&
        state.frame % 2 === 0
      ) {
        const fx = fromFixed(f.x) + (Math.random() - 0.5) * 56;
        const fy = floorImageY - fromFixed(f.y) - 12 - Math.random() * 68;
        const isMaple = Math.random() < 0.36;
        this.particles.push({
          x: fx,
          y: fy,
          vx: f.facing * (isMaple ? 1.4 + Math.random() * 1.6 : 2.8 + Math.random() * 2.2),
          vy: isMaple ? 0.5 + Math.random() * 1.1 : -0.6 + Math.random() * 1.4,
          size: isMaple ? 3 : 2,
          color: isMaple
            ? Math.random() > 0.4
              ? '#dc2626'
              : '#f87171'
            : Math.random() > 0.5
              ? '#10b981'
              : '#6ee7b7',
          life: isMaple ? 28 : 16,
          maxLife: isMaple ? 28 : 16,
          gravity: isMaple ? 0.03 : 0,
          streak: !isMaple,
        });
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      if (!p) continue;
      p.x += p.vx;
      p.y += p.vy;
      p.vy += p.gravity;
      p.life -= 1;
      if (p.life <= 0) this.particles.splice(i, 1);
    }

    for (let i = this.waves.length - 1; i >= 0; i--) {
      const w = this.waves[i];
      if (!w) continue;
      w.life -= 1;
      const t = 1 - w.life / w.maxLife;
      w.radius = 5 + (w.maxRadius - 5) * t;
      if (w.life <= 0) this.waves.splice(i, 1);
    }

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      if (!p) continue;
      p.y += p.vy;
      p.vy *= 0.94;
      p.life -= 1;
      if (p.life <= 0) this.popups.splice(i, 1);
    }

    if (this.flashAlpha > 0.01) {
      this.flashAlpha *= 0.85;
    } else {
      this.flashAlpha = 0;
    }
  }

  /** Pixel-art sparks & shockwaves drawn onto the 640x360 pixel world canvas. */
  renderWorld(ctx: CanvasRenderingContext2D, camX: number, camY: number): void {
    for (const w of this.waves) {
      const alpha = Math.max(0, w.life / w.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha * 0.92;
      ctx.strokeStyle = w.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      const rx = Math.round(w.radius);
      const ry = Math.max(2, Math.round(w.radius * (w.ellipseRatio ?? 1)));
      ctx.ellipse(Math.round(w.x - camX), Math.round(w.y - camY), rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (const p of this.particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      const sx = Math.round(p.x - camX);
      const sy = Math.round(p.y - camY);
      ctx.save();
      ctx.globalAlpha = alpha;
      if (p.streak) {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1, p.size - 1);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(Math.round(sx - p.vx * 2.2), Math.round(sy - p.vy * 2.2));
        ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        ctx.fillRect(sx, sy, p.size, p.size);
      }
      ctx.restore();
    }
  }

  /** Crisp non-pixelated HD floating damage / Break / Perfect Guard popups on `#hud-canvas`. */
  renderPopupsHD(ctx: CanvasRenderingContext2D, camX: number, camY: number): void {
    const fontFamily = '"Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
    for (const pop of this.popups) {
      const alpha = Math.min(1, (pop.life / pop.maxLife) * 1.6);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = pop.big ? `800 12.5px ${fontFamily}` : `700 10.5px ${fontFamily}`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 2.8;
      ctx.strokeStyle = 'rgba(5, 9, 18, 0.92)';
      ctx.lineJoin = 'round';
      const px = pop.x - camX;
      const py = pop.y - camY;
      ctx.strokeText(pop.text, px, py);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, px, py);
      ctx.restore();
    }
  }

  renderScreenFlash(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    if (this.flashAlpha <= 0.01) return;
    ctx.save();
    ctx.globalAlpha = this.flashAlpha;
    ctx.fillStyle = this.flashColor;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  private spawnBurst(
    x: number,
    y: number,
    color: string,
    count: number,
    speed: number,
    size: number,
    streak: boolean,
  ): void {
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const spd = speed * (0.45 + Math.random() * 0.78);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd - 0.7,
        size,
        color,
        life: 11 + Math.floor(Math.random() * 12),
        maxLife: 23,
        gravity: streak ? 0.06 : 0.14,
        streak,
      });
    }
  }
}
