import { VIEWPORT_HEIGHT, VIEWPORT_WIDTH } from '@engine/core/constants';
import { fromFixed } from '@engine/math/fixed';
import { getPlatformPositionAtFrame, type StageDef } from '@engine/types/stage';
import type { FighterState } from '@engine/types/state';
import { renderStageTerrain } from './stageTerrainRenderer';

interface StageAssetEntry {
  url: string;
  image: HTMLImageElement;
  ready: boolean;
}

/**
 * Dual-Mode Stage Renderer:
 * - `'illustrated'` mode (e.g. Penacony BVN): renders the pure, full-resolution hand-painted
 *   panoramic artwork at exact 1:1 world alignment with ZERO glowing ledge lines or procedural
 *   markers drawn on top of the architecture!
 * - `'procedural'` mode (e.g. Herta Space Station 3×): composites far panoramic sky parallax,
 *   atmospheric midground layers, and pixel-exact architectural terrain.
 */
export class StageRenderer {
  private readonly cache = new Map<string, StageAssetEntry>();
  private readonly spriteCache = new Map<string, StageAssetEntry>();

  preload(stages: readonly StageDef[]): void {
    for (const s of stages) {
      this.ensureLoaded(s);
      for (const plat of s.platforms) {
        if (plat.spriteVisual) {
          this.ensureSpriteLoaded(plat.spriteVisual.spriteUrl);
        }
      }
    }
  }

  render(
    ctx: CanvasRenderingContext2D,
    stage: StageDef,
    fighters: readonly [FighterState, FighterState],
    camX: number,
    camY: number,
    zoom: number,
    frame: number,
    dimFactor: number,
  ): void {
    const entry = this.ensureLoaded(stage);
    const worldW = fromFixed(stage.width);
    const worldH = stage.height;

    const effZoom = Math.max(0.5, zoom);
    const halfVisW = (VIEWPORT_WIDTH * 0.5) / effZoom;
    const halfVisH = (VIEWPORT_HEIGHT * 0.5) / effZoom;
    const camCenterX = camX + VIEWPORT_WIDTH * 0.5;
    const camCenterY = camY + VIEWPORT_HEIGHT * 0.5;
    const visLeft = camCenterX - halfVisW;
    const visRight = camCenterX + halfVisW;
    const visTop = camCenterY - halfVisH;
    const visBottom = camCenterY + halfVisH;

    if (stage.renderMode === 'illustrated') {
      // Pure 1:1 illustrated panoramic stage rendered with smooth HiDPI filtering & sub-pixel
      // float positioning so camera pans & zooms glide silky-smooth with ZERO line shimmer!
      if (entry.ready) {
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(entry.image, -camX, -camY, worldW, worldH);
        ctx.restore();
      } else {
        const grad = ctx.createLinearGradient(0, visTop - camY, 0, visBottom - camY);
        grad.addColorStop(0, '#090d1f');
        grad.addColorStop(1, '#1a2342');
        ctx.fillStyle = grad;
        ctx.fillRect(
          Math.round(visLeft - camX) - 4,
          Math.round(visTop - camY) - 4,
          Math.ceil(halfVisW * 2) + 8,
          Math.ceil(halfVisH * 2) + 8,
        );
      }

      // Very subtle ambient golden starlight motes only (zero collision markings!)
      ctx.save();
      for (let i = 0; i < 12; i++) {
        const worldMx = (i * 113 + Math.floor(frame * 0.28)) % worldW;
        if (worldMx < visLeft - 10 || worldMx > visRight + 10) continue;
        const worldMy = 50 + ((i * 53) % (stage.floorImageY - 90)) + Math.round(Math.sin(frame * 0.035 + i) * 4);
        ctx.fillStyle = i % 2 === 0 ? stage.accentColor : stage.secondaryColor;
        ctx.globalAlpha = 0.16 + 0.14 * Math.sin(frame * 0.06 + i);
        ctx.fillRect(Math.round(worldMx - camX), Math.round(worldMy - camY), 2, 2);
      }
      ctx.restore();

      // Render dynamic standable platform sprites (e.g. Xianzhou Starskiff shuttling along aerial skyway)
      for (const plat of stage.platforms) {
        const vis = plat.spriteVisual;
        if (!vis) continue;
        const spr = this.ensureSpriteLoaded(vis.spriteUrl);
        if (!spr.ready) continue;
        const pos = getPlatformPositionAtFrame(plat, frame);
        const deckLeft = fromFixed(pos.x);
        const deckY = stage.floorImageY - fromFixed(pos.y);
        const drawLeft = deckLeft + vis.offsetX - camX;
        const drawTop = deckY - vis.deckOffsetY - camY;
        const centerX = drawLeft + vis.drawWidth * 0.5;
        const centerY = drawTop + vis.drawHeight * 0.5;
        const bob = Math.sin(frame * 0.05) * 1.4;

        ctx.save();
        ctx.translate(centerX, centerY + bob);
        if (vis.flipWithDirection && pos.facing === -1) {
          ctx.scale(-1, 1);
        }
        // Subtle animated jade-cyan propulsion shimmer behind the stern
        const pulse = 0.35 + 0.2 * Math.sin(frame * 0.24);
        const jetGrad = ctx.createLinearGradient(-vis.drawWidth * 0.5 - 24, 0, -vis.drawWidth * 0.5 + 16, 0);
        jetGrad.addColorStop(0, 'rgba(94, 234, 212, 0)');
        jetGrad.addColorStop(1, `rgba(94, 234, 212, ${pulse.toFixed(2)})`);
        ctx.fillStyle = jetGrad;
        ctx.fillRect(-vis.drawWidth * 0.5 - 24, -4, 40, 10);

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(
          spr.image,
          -vis.drawWidth * 0.5,
          -vis.drawHeight * 0.5,
          vis.drawWidth,
          vis.drawHeight,
        );
        ctx.restore();
      }

      if (dimFactor > 0) {
        ctx.fillStyle = `rgba(4, 7, 16, ${dimFactor})`;
        ctx.fillRect(
          Math.round(visLeft - camX) - 4,
          Math.round(visTop - camY) - 4,
          Math.ceil(halfVisW * 2) + 8,
          Math.ceil(halfVisH * 2) + 8,
        );
      }
      return;
    }

    // --- PROCEDURAL + PARALLAX STAGE MODE (e.g. Herta Space Station) ---
    if (entry.ready) {
      const drawW = 1240;
      const drawH = 698;
      const panSpanX = Math.max(1, worldW - halfVisW * 2);
      const normX = Math.max(0, Math.min(1, visLeft / panSpanX));
      const panSpanY = Math.max(1, worldH - halfVisH * 2);
      const normY = Math.max(0, Math.min(1, visTop / panSpanY));

      const skyLeftWorld = visLeft - normX * Math.max(0, drawW - halfVisW * 2);
      const skyTopWorld = visTop - (0.35 + normY * 0.45) * Math.max(0, drawH - halfVisH * 2);

      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        entry.image,
        skyLeftWorld - camX,
        skyTopWorld - camY,
        drawW,
        drawH,
      );
      ctx.restore();

      const mist = ctx.createLinearGradient(0, visTop - camY, 0, visBottom - camY);
      mist.addColorStop(0, 'rgba(6, 12, 24, 0.1)');
      mist.addColorStop(0.7, 'rgba(10, 18, 36, 0.18)');
      mist.addColorStop(1, 'rgba(7, 13, 26, 0.56)');
      ctx.fillStyle = mist;
      ctx.fillRect(
        Math.round(visLeft - camX) - 4,
        Math.round(visTop - camY) - 4,
        Math.ceil(halfVisW * 2) + 8,
        Math.ceil(halfVisH * 2) + 8,
      );
    } else {
      const grad = ctx.createLinearGradient(0, visTop - camY, 0, visBottom - camY);
      grad.addColorStop(0, '#070c1a');
      grad.addColorStop(1, '#18294a');
      ctx.fillStyle = grad;
      ctx.fillRect(
        Math.round(visLeft - camX) - 4,
        Math.round(visTop - camY) - 4,
        Math.ceil(halfVisW * 2) + 8,
        Math.ceil(halfVisH * 2) + 8,
      );
    }

    ctx.save();
    for (let i = 0; i < 4; i++) {
      const sx = 240 + i * 510 - camX * 0.55;
      ctx.fillStyle = 'rgba(56, 189, 248, 0.04)';
      ctx.fillRect(Math.round(sx), Math.round(-camY), 44, stage.height);
    }
    ctx.restore();

    renderStageTerrain(ctx, stage, fighters, camX, camY, frame, visLeft, visRight);

    ctx.save();
    for (let i = 0; i < 18; i++) {
      const worldMx = (i * 137 + Math.floor(frame * 0.38)) % worldW;
      if (worldMx < visLeft - 10 || worldMx > visRight + 10) continue;
      const worldMy = 60 + ((i * 47) % 340) + Math.round(Math.sin(frame * 0.04 + i) * 5);
      ctx.fillStyle = i % 2 === 0 ? stage.secondaryColor : stage.accentColor;
      ctx.globalAlpha = 0.24 + 0.22 * Math.sin(frame * 0.07 + i);
      ctx.fillRect(Math.round(worldMx - camX), Math.round(worldMy - camY), 2, 2);
    }
    ctx.restore();

    if (dimFactor > 0) {
      ctx.fillStyle = `rgba(4, 7, 16, ${dimFactor})`;
      ctx.fillRect(
        Math.round(visLeft - camX) - 4,
        Math.round(visTop - camY) - 4,
        Math.ceil(halfVisW * 2) + 8,
        Math.ceil(halfVisH * 2) + 8,
      );
    }
  }

  private ensureLoaded(stage: StageDef): StageAssetEntry {
    const existing = this.cache.get(stage.id);
    if (existing && existing.url === stage.backgroundUrl) {
      return existing;
    }
    const image = new Image();
    const entry: StageAssetEntry = {
      url: stage.backgroundUrl,
      image,
      ready: false,
    };
    image.onload = () => {
      entry.ready = true;
    };
    image.src = stage.backgroundUrl;
    this.cache.set(stage.id, entry);
    return entry;
  }

  private ensureSpriteLoaded(url: string): StageAssetEntry {
    const existing = this.spriteCache.get(url);
    if (existing) return existing;
    const image = new Image();
    const entry: StageAssetEntry = {
      url,
      image,
      ready: false,
    };
    image.onload = () => {
      entry.ready = true;
    };
    image.src = url;
    this.spriteCache.set(url, entry);
    return entry;
  }
}
