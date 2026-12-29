import { VIEWPORT_HEIGHT, VIEWPORT_WIDTH } from '@engine/core/constants';
import { fromFixed } from '@engine/math/fixed';
import type { FighterDef } from '@engine/types/fighter';
import type { RollbackStats } from '@engine/types/netcode';
import { getPlatformPositionAtFrame, getStageGroundY, type StageDef } from '@engine/types/stage';
import type { FighterState, GameState, SimEvent } from '@engine/types/state';
import { STAGE_LIST } from '@game/data/stages';
import { FightingCamera } from './camera';
import { renderDebugBoxes, renderDebugTelemetryHD } from './debugOverlay';
import { HudRenderer, type OnlineHudInfo } from './hudRenderer';
import { renderProceduralFighter, renderProjectile } from './proceduralSprites';
import { ALL_SPRITE_MANIFESTS } from './spriteManifests';
import { SpriteRegistry } from './spriteRegistry';
import { StageRenderer } from './stageRenderer';
import { VfxManager } from './vfx';

interface AfterimageGhost {
  fighterId: string;
  clipKey: string;
  actionFrame: number;
  enhanced: boolean;
  x: number;
  y: number;
  facing: 1 | -1;
  alpha: number;
}

/**
 * Dual-Layer Canvas Compositor:
 * - Layer 1 (`pixelCanvas`, 640x360, image-rendering: pixelated):
 *   Pure pixel-art characters, multi-frame sprite animations, stage backgrounds, projectiles,
 *   pixel sparks/shockwaves, and world collision boxes.
 * - Layer 2 (`hudCanvas`, native HiDPI resolution × devicePixelRatio):
 *   Razor-sharp non-pixelated UI fonts, HUD bars, portraits, floating damage/Break text,
 *   Ultimate cut-in banners, and F1 debug telemetry.
 */
export class CanvasRenderer {
  private readonly pixelCanvas: HTMLCanvasElement;
  private readonly pixelCtx: CanvasRenderingContext2D;
  private readonly hudCanvas: HTMLCanvasElement;
  private readonly hudCtx: CanvasRenderingContext2D;
  /** Whether sprite sampling uses HiDPI smooth filtering (prevents dropped pixel rows when zoomed out!). */
  private useSmoothSprites = false;

  readonly camera = new FightingCamera();
  readonly vfx = new VfxManager();
  readonly hud = new HudRenderer();
  readonly sprites = new SpriteRegistry();
  readonly stageRenderer = new StageRenderer();

  private readonly afterimages: AfterimageGhost[] = [];

  showDebug = false;

  constructor(pixelCanvas: HTMLCanvasElement, hudCanvas: HTMLCanvasElement) {
    this.pixelCanvas = pixelCanvas;
    pixelCanvas.width = VIEWPORT_WIDTH * 2;
    pixelCanvas.height = VIEWPORT_HEIGHT * 2;
    const pixelCtx = pixelCanvas.getContext('2d');
    if (!pixelCtx) {
      throw new Error('Could not initialize 2D pixel canvas context.');
    }
    this.pixelCtx = pixelCtx;

    this.hudCanvas = hudCanvas;
    const hudCtx = hudCanvas.getContext('2d');
    if (!hudCtx) {
      throw new Error('Could not initialize 2D HD HUD canvas context.');
    }
    this.hudCtx = hudCtx;

    for (const manifest of ALL_SPRITE_MANIFESTS) {
      this.sprites.registerManifest(manifest);
    }
    this.stageRenderer.preload(STAGE_LIST);
    this.syncCanvasResolutions();
  }

  reset(p1MaxHp: number, p2MaxHp: number, stage?: StageDef): void {
    this.vfx.clear();
    this.afterimages.length = 0;
    this.hud.reset(p1MaxHp, p2MaxHp);
    this.camera.resetForStage(stage);
  }

  handleEvents(events: readonly SimEvent[], stage: StageDef): void {
    this.vfx.handleEvents(events, this.camera, stage.floorImageY);
  }

  render(
    state: Readonly<GameState>,
    defs: readonly [FighterDef, FighterDef],
    stage: StageDef,
    rollbackStats: RollbackStats,
    peerChecksum: number | null,
    onlineInfo?: OnlineHudInfo | null,
  ): void {
    this.syncCanvasResolutions();

    this.camera.update(state, stage);
    this.vfx.update(state, stage.floorImageY);
    this.updateAfterimages(state);

    const camX = this.camera.getRenderX();
    const camY = this.camera.getRenderY();
    const dimFactor = state.superFlashFrames > 0 ? 0.56 : 0;

    // =========================================================================
    // LAYER 1: HiDPI SUPERSAMPLED WORLD CANVAS (zero line shimmer & crisp wide-zoom sprites!)
    // =========================================================================
    const ctx = this.pixelCtx;
    const worldScaleX = this.pixelCanvas.width / VIEWPORT_WIDTH;
    const worldScaleY = this.pixelCanvas.height / VIEWPORT_HEIGHT;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.pixelCanvas.width, this.pixelCanvas.height);
    ctx.setTransform(worldScaleX, 0, 0, worldScaleY, 0, 0);

    // At exact integer scale (e.g. 2.0x @ zoom=1.0) keep razor-crisp pixel edges;
    // whenever zoomed out or on non-integer device scale, engage high-quality HiDPI filtering
    // so character faces, hair & weapons never lose pixel rows or turn jagged!
    const effSpriteScale = worldScaleX * this.camera.zoom;
    this.useSmoothSprites =
      this.camera.zoom < 0.992 || Math.abs(effSpriteScale - Math.round(effSpriteScale)) > 0.04;
    ctx.imageSmoothingEnabled = this.useSmoothSprites;
    ctx.imageSmoothingQuality = 'high';

    ctx.save();

    if (Math.abs(this.camera.zoom - 1) > 0.001) {
      ctx.translate(VIEWPORT_WIDTH / 2, VIEWPORT_HEIGHT / 2);
      ctx.scale(this.camera.zoom, this.camera.zoom);
      ctx.translate(-VIEWPORT_WIDTH / 2, -VIEWPORT_HEIGHT / 2);
    }

    this.stageRenderer.render(
      ctx,
      stage,
      state.fighters,
      camX,
      camY,
      this.camera.zoom,
      state.frame,
      dimFactor,
    );
    this.renderAfterimages(ctx, stage, camX, camY);

    const drawOrder: [0 | 1, 0 | 1] =
      state.fighters[0].action === 'attack' && state.fighters[1].action !== 'attack'
        ? [1, 0]
        : [0, 1];

    // Render Aglaea's dynamic procedural Golden Silk Bezier Threads & Swap Lightning Chord behind/between fighters!
    for (const idx of drawOrder) {
      this.drawPuppetThreads(ctx, state.fighters[idx], stage, camX, camY, state.frame);
    }

    for (const idx of drawOrder) {
      this.drawPuppet(ctx, state.fighters[idx], stage, camX, camY, state.frame);
      this.drawFighter(
        ctx,
        state.fighters[idx],
        defs[idx],
        stage,
        camX,
        camY,
        state.frame,
        state.hitstopFrames > 0,
      );
    }

    for (const proj of state.projectiles) {
      const spriteClip =
        proj.visualKind === 'sword_wave'
          ? { fighterId: 'firefly', clipKey: 'sword_wave', scale: 1, rotate: false, tick: state.frame }
          : proj.visualKind === 'wind_blade'
            ? { fighterId: 'danheng', clipKey: 'wind_blade', scale: 1, rotate: false, tick: state.frame }
            : proj.visualKind === 'ice_arrow'
              ? { fighterId: 'march7', clipKey: 'ice_arrow', scale: 0.42, rotate: true, tick: state.frame }
              : proj.visualKind === 'jellyfish'
                ? proj.detonatingFrames && proj.detonatingFrames > 0
                  ? {
                      fighterId: 'march7',
                      clipKey: 'jellyfish_detonate',
                      scale: 0.62,
                      rotate: false,
                      tick: Math.max(0, 15 - proj.detonatingFrames),
                    }
                  : { fighterId: 'march7', clipKey: 'jellyfish', scale: 0.46, rotate: false, tick: state.frame }
                : null;
      if (spriteClip && this.sprites.hasClip(spriteClip.fighterId, spriteClip.clipKey)) {
        const projSprite = this.sprites.resolveFrame(
          spriteClip.fighterId,
          spriteClip.clipKey,
          spriteClip.tick,
          true,
        );
        if (projSprite) {
          const px = fromFixed(proj.x) - camX;
          const py = stage.floorImageY - fromFixed(proj.y) - camY;
          const pScale = projSprite.scale * spriteClip.scale;
          const ax = (projSprite.rect.anchorX ?? projSprite.rect.w / 2) * pScale;
          const ay = (projSprite.rect.anchorY ?? projSprite.rect.h / 2) * pScale;
          ctx.save();
          ctx.translate(px, py);
          ctx.scale(proj.facing, 1);
          if (spriteClip.rotate && proj.vy !== 0) {
            ctx.rotate(Math.atan2(-fromFixed(proj.vy), Math.max(0.5, Math.abs(fromFixed(proj.vx)))));
          }
          ctx.imageSmoothingEnabled = this.useSmoothSprites;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(
            projSprite.image,
            projSprite.rect.x,
            projSprite.rect.y,
            projSprite.rect.w,
            projSprite.rect.h,
            -ax,
            -ay,
            projSprite.rect.w * pScale,
            projSprite.rect.h * pScale,
          );
          ctx.restore();
          continue;
        }
      }
      renderProjectile(ctx, proj, stage.floorImageY, camX, camY, state.frame);
    }

    this.vfx.renderWorld(ctx, camX, camY);

    // Feiying 3f Foresight Parry Cross-Star Flash VFX & brief high-contrast crimson flash!
    if (state.parryFlashFrames > 0) {
      const flashTick = 15 - state.parryFlashFrames;
      const flashSprite = this.sprites.resolveFrame('feiying', 'parry_flash', flashTick, true);
      if (state.parryFlashFrames >= 13) {
        ctx.save();
        ctx.fillStyle = 'rgba(244, 63, 94, 0.24)';
        ctx.fillRect(0, 0, VIEWPORT_WIDTH, VIEWPORT_HEIGHT);
        ctx.restore();
      }
      if (flashSprite) {
        const px = Math.round(fromFixed(state.parryFlashX) - camX);
        const py = Math.round(stage.floorImageY - fromFixed(state.parryFlashY) - camY);
        const ax = (flashSprite.rect.anchorX ?? flashSprite.rect.w / 2) * flashSprite.scale;
        const ay = (flashSprite.rect.anchorY ?? flashSprite.rect.h / 2) * flashSprite.scale;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.translate(px, py);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(
          flashSprite.image,
          flashSprite.rect.x,
          flashSprite.rect.y,
          flashSprite.rect.w,
          flashSprite.rect.h,
          Math.round(-ax),
          Math.round(-ay),
          Math.round(flashSprite.rect.w * flashSprite.scale),
          Math.round(flashSprite.rect.h * flashSprite.scale),
        );
        ctx.restore();
      }
    }

    if (this.showDebug) {
      renderDebugBoxes(ctx, state, defs, stage, camX, camY);
    }

    ctx.restore();
    this.vfx.renderScreenFlash(ctx, VIEWPORT_WIDTH, VIEWPORT_HEIGHT);

    // =========================================================================
    // LAYER 2: NATIVE HiDPI HD TEXT & HUD CANVAS (crystal-clear typography!)
    // =========================================================================
    const hCtx = this.hudCtx;
    hCtx.setTransform(1, 0, 0, 1, 0, 0);
    hCtx.clearRect(0, 0, this.hudCanvas.width, this.hudCanvas.height);

    const scaleX = this.hudCanvas.width / VIEWPORT_WIDTH;
    const scaleY = this.hudCanvas.height / VIEWPORT_HEIGHT;
    hCtx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    hCtx.imageSmoothingEnabled = true;

    // Crisp HD floating damage / Break / Perfect Guard popups (synced to camera zoom!)
    hCtx.save();
    if (Math.abs(this.camera.zoom - 1) > 0.002) {
      hCtx.translate(VIEWPORT_WIDTH / 2, VIEWPORT_HEIGHT / 2);
      hCtx.scale(this.camera.zoom, this.camera.zoom);
      hCtx.translate(-VIEWPORT_WIDTH / 2, -VIEWPORT_HEIGHT / 2);
    }
    this.vfx.renderPopupsHD(hCtx, camX, camY);
    hCtx.restore();

    // Crisp HD HUD (portraits, HP/Toughness/SP/Ult, announcements, Super Flash cut-in)
    this.hud.render(hCtx, state, defs, this.sprites, onlineInfo);

    // Crisp HD F1 Debug Telemetry text panel
    if (this.showDebug) {
      renderDebugTelemetryHD(hCtx, state, stage, rollbackStats, peerChecksum);
    }
  }

  private syncCanvasResolutions(): void {
    const rect = this.hudCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const targetW = Math.min(2560, Math.max(VIEWPORT_WIDTH * 2, Math.round(rect.width * dpr)));
    const targetH = Math.min(1440, Math.max(VIEWPORT_HEIGHT * 2, Math.round(rect.height * dpr)));
    if (this.pixelCanvas.width !== targetW || this.pixelCanvas.height !== targetH) {
      this.pixelCanvas.width = targetW;
      this.pixelCanvas.height = targetH;
    }
    if (this.hudCanvas.width !== targetW || this.hudCanvas.height !== targetH) {
      this.hudCanvas.width = targetW;
      this.hudCanvas.height = targetH;
    }
  }

  private resolveClipKey(fighter: FighterState): string {
    const withEv = (baseKey: string): string => {
      if (fighter.evernightForm) {
        const evKey = `ev_${baseKey}`;
        if (this.sprites.hasClip(fighter.fighterId, evKey)) return evKey;
      }
      return baseKey;
    };

    if (fighter.action === 'attack' && fighter.currentMove) {
      // Keep Form Switch Skill locked to the clip it started on across the frame-11 form flip!
      if (fighter.fighterId === 'march7' && fighter.currentMove === 'skill') {
        const startedAsEvernight =
          fighter.actionFrame < 11 ? fighter.evernightForm : !fighter.evernightForm;
        return startedAsEvernight ? 'ev_skill' : 'skill';
      }
      if (fighter.currentMove === 'ultimate') {
        return 'ultimate';
      }
      return withEv(fighter.currentMove);
    }
    if (fighter.action === 'airborne') {
      const vyPx = fromFixed(fighter.vy);
      if (Math.abs(vyPx) < 2.2 && this.sprites.hasClip(fighter.fighterId, withEv('jump_apex'))) {
        return withEv('jump_apex');
      }
      return vyPx >= 0 ? withEv('jump_up') : withEv('jump_fall');
    }
    if (
      !fighter.grounded &&
      (fighter.action === 'dash_f' || fighter.action === 'dash_b') &&
      this.sprites.hasClip(fighter.fighterId, withEv('air_dash'))
    ) {
      return withEv('air_dash');
    }
    if (
      fighter.action === 'blockstun' &&
      fighter.stunFrames <= 4 &&
      this.sprites.hasClip(fighter.fighterId, withEv('parry'))
    ) {
      return withEv('parry');
    }
    if (
      fighter.action === 'idle' &&
      fighter.enhancedFrames > 0 &&
      this.sprites.hasClip(fighter.fighterId, 'enhanced_idle')
    ) {
      return 'enhanced_idle';
    }
    if (
      fighter.action === 'ko' ||
      fighter.action === 'knockdown' ||
      fighter.action === 'wakeup' ||
      fighter.action === 'weakness_broken'
    ) {
      return fighter.action;
    }
    return withEv(fighter.action);
  }

  private updateAfterimages(state: Readonly<GameState>): void {
    for (let i = this.afterimages.length - 1; i >= 0; i--) {
      const g = this.afterimages[i]!;
      g.alpha -= 0.09;
      if (g.alpha <= 0.02) {
        this.afterimages.splice(i, 1);
      }
    }

    if (state.hitstopFrames > 0 || state.superFlashFrames > 0) return;

    for (let i = 0; i < 2; i++) {
      const f = state.fighters[i]!;
      const activeTrail =
        f.action === 'dash_f' ||
        f.action === 'dash_b' ||
        (f.action === 'attack' &&
          (f.currentMove === 'skill' ||
            f.currentMove === 'enhanced_skill' ||
            f.currentMove === 'parry_counter' ||
            (f.fighterId === 'feiying' && f.currentMove === 'heavy') ||
            f.currentMove === 'ultimate')) ||
        (f.enhancedFrames > 0 && state.frame % 6 === 0) ||
        (f.evernightForm && f.action === 'walk_f' && state.frame % 5 === 0);

      const trailModulo =
        f.fighterId === 'feiying' &&
        f.action === 'attack' &&
        (f.currentMove === 'parry_counter' || f.currentMove === 'heavy' || f.currentMove === 'skill')
          ? 2
          : 3;

      if (activeTrail && state.frame % trailModulo === 0) {
        this.afterimages.push({
          fighterId: f.fighterId,
          clipKey: this.resolveClipKey(f),
          actionFrame: f.actionFrame,
          enhanced: f.enhancedFrames > 0,
          x: fromFixed(f.x),
          y: fromFixed(f.y),
          facing: f.facing,
          alpha: 0.4,
        });
      }
    }
  }

  private renderAfterimages(
    ctx: CanvasRenderingContext2D,
    stage: StageDef,
    camX: number,
    camY: number,
  ): void {
    for (const g of this.afterimages) {
      const sprite = this.sprites.resolveFrame(g.fighterId, g.clipKey, g.actionFrame, g.enhanced);
      if (!sprite) continue;
      const sx = g.x - camX;
      const sy = stage.floorImageY - g.y - camY;
      const anchorX = (sprite.rect.anchorX ?? sprite.rect.w / 2) * sprite.scale;
      const anchorY = (sprite.rect.anchorY ?? sprite.rect.h) * sprite.scale;

      ctx.save();
      if (g.fighterId === 'aglaea' && g.enhanced) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = g.alpha * 0.72;
      } else {
        ctx.globalAlpha = g.alpha;
      }
      ctx.translate(sx, sy);
      ctx.scale(g.facing, 1);
      ctx.imageSmoothingEnabled = this.useSmoothSprites;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        sprite.image,
        sprite.rect.x,
        sprite.rect.y,
        sprite.rect.w,
        sprite.rect.h,
        -anchorX,
        -anchorY,
        sprite.rect.w * sprite.scale,
        sprite.rect.h * sprite.scale,
      );
      ctx.restore();
    }
  }

  private findShadowAltitude(fighter: FighterState, stage: StageDef, frame: number): number {
    let bestY = fromFixed(getStageGroundY(stage, fighter.x));
    for (const plat of stage.platforms) {
      const platX = getPlatformPositionAtFrame(plat, frame).x;
      if (
        fighter.y >= plat.y &&
        fighter.x >= platX - 10000 &&
        fighter.x <= platX + plat.width + 10000
      ) {
        const py = fromFixed(plat.y);
        if (py > bestY) bestY = py;
      }
    }
    return bestY;
  }

  private drawPuppetThreads(
    ctx: CanvasRenderingContext2D,
    fighter: FighterState,
    stage: StageDef,
    camX: number,
    camY: number,
    globalFrame: number,
  ): void {
    const puppet = fighter.puppet;
    if (!puppet) return;

    // 1. Bold flashing golden lightning beam on Weave Swap ("织命换位")!
    if (puppet.swapBeamFrames > 0) {
      const x1 = Math.round(fromFixed(puppet.swapFromX) - camX);
      const y1 = Math.round(stage.floorImageY - fromFixed(puppet.swapFromY) - camY);
      const x2 = Math.round(fromFixed(puppet.swapToX) - camX);
      const y2 = Math.round(stage.floorImageY - fromFixed(puppet.swapToY) - camY);
      const t = puppet.swapBeamFrames / 12;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      // Wide outer golden lightning glow
      ctx.strokeStyle = `rgba(250, 204, 21, ${(0.75 * t).toFixed(2)})`;
      ctx.lineWidth = Math.max(2, Math.round(6 * t));
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      const steps = 6;
      for (let s = 1; s < steps; s++) {
        const u = s / steps;
        const jx = x1 + (x2 - x1) * u;
        const jy =
          y1 +
          (y2 - y1) * u +
          Math.sin(globalFrame * 1.9 + s * 2.4) * (5 * t);
        ctx.lineTo(Math.round(jx), Math.round(jy));
      }
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // Razor-sharp white-gold inner silk filament
      ctx.strokeStyle = `rgba(255, 251, 235, ${(0.95 * t).toFixed(2)})`;
      ctx.lineWidth = Math.max(1, Math.round(2 * t));
      ctx.stroke();
      ctx.restore();
    }

    if (!puppet.active) return;

    // 2. Real-time luminous golden Bezier silk threads linking Aglaea's fingertips to Garmentmaker's back!
    const fx = Math.round(fromFixed(fighter.x) + fighter.facing * 14 - camX);
    const fy = Math.round(stage.floorImageY - fromFixed(fighter.y) - 52 - camY);
    const px = Math.round(fromFixed(puppet.x) - puppet.facing * 6 - camX);
    const py = Math.round(stage.floorImageY - fromFixed(puppet.y) - 44 - camY);

    const channeling = fighter.action === 'puppet_hold';
    const empowered = fighter.enhancedFrames > 0 || puppet.action === 'ult' || puppet.action === 'scissor';
    const sag = channeling ? 14 : 24;
    const midX = (fx + px) * 0.5;
    const midY = (fy + py) * 0.5 + sag + Math.sin(globalFrame * 0.18) * 3;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // Primary golden silk thread
    ctx.strokeStyle = channeling
      ? 'rgba(254, 240, 138, 0.88)'
      : empowered
        ? 'rgba(250, 204, 21, 0.68)'
        : 'rgba(250, 204, 21, 0.38)';
    ctx.lineWidth = channeling ? 2 : 1.25;
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.quadraticCurveTo(midX, midY, px, py);
    ctx.stroke();

    // Secondary delicate harmonic thread
    ctx.strokeStyle = channeling
      ? 'rgba(255, 255, 255, 0.62)'
      : 'rgba(253, 224, 71, 0.24)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(fx, fy + 4);
    ctx.quadraticCurveTo(midX, midY - 8 + Math.cos(globalFrame * 0.22) * 3, px, py + 6);
    ctx.stroke();

    // Animated golden lightning pulse traveling along thread during Puppet Channeling!
    if (channeling || empowered) {
      const u = (globalFrame % 18) / 18;
      const inv = 1 - u;
      const bx = inv * inv * fx + 2 * inv * u * midX + u * u * px;
      const by = inv * inv * fy + 2 * inv * u * midY + u * u * py;
      ctx.fillStyle = '#fef9c3';
      ctx.fillRect(Math.round(bx) - 2, Math.round(by) - 2, 4, 4);
    }
    ctx.restore();
  }

  private drawPuppet(
    ctx: CanvasRenderingContext2D,
    fighter: FighterState,
    stage: StageDef,
    camX: number,
    camY: number,
    globalFrame: number,
  ): void {
    const puppet = fighter.puppet;
    if (!puppet || !puppet.active) return;

    const clipKey = `puppet_${puppet.action}`;
    const sprite = this.sprites.resolveFrame(fighter.fighterId, clipKey, puppet.actionFrame, true);

    const worldX = fromFixed(puppet.x);
    const worldY = fromFixed(puppet.y);
    const hoverBob =
      puppet.action === 'idle' ? Math.sin(globalFrame * 0.16) * 2.5 : 0;
    const sx = worldX - camX;
    const sy = stage.floorImageY - worldY - camY + hoverBob;

    // Soft floating shadow projected onto ground contour below Garmentmaker.
    const groundAlt = fromFixed(getStageGroundY(stage, puppet.x));
    const shadowY = stage.floorImageY - groundAlt - camY;
    const shadowScale = Math.max(0.32, 1 - Math.max(0, worldY - groundAlt) / 210);
    ctx.save();
    ctx.fillStyle = 'rgba(250, 204, 21, 0.16)';
    ctx.beginPath();
    ctx.ellipse(sx, shadowY + 2, Math.round(18 * shadowScale), 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (!sprite) {
      // Crisp procedural golden mannequin placeholder until sprite sheet loads.
      ctx.save();
      ctx.translate(sx, sy);
      ctx.scale(puppet.facing, 1);
      ctx.fillStyle = '#fef3c7';
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -64);
      ctx.lineTo(14, -44);
      ctx.lineTo(8, -14);
      ctx.lineTo(-8, -14);
      ctx.lineTo(-14, -44);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      return;
    }

    const { image, rect, scale } = sprite;
    const anchorX = (rect.anchorX ?? rect.w / 2) * scale;
    const anchorY = (rect.anchorY ?? rect.h) * scale;
    const armorFlash = puppet.hitFlashFrames > 0;
    const rattleX = armorFlash ? (globalFrame % 2 === 0 ? -2 : 2) : 0;

    ctx.save();
    ctx.translate(sx + rattleX, sy);
    // Warm golden ethereal halo behind Garmentmaker (flares bright white-gold on Super Armor hit!)
    const haloRadius = armorFlash ? 42 : 34;
    const haloGrad = ctx.createRadialGradient(0, -40, 4, 0, -40, haloRadius);
    haloGrad.addColorStop(0, armorFlash ? 'rgba(255, 251, 235, 0.72)' : 'rgba(253, 224, 71, 0.34)');
    haloGrad.addColorStop(1, 'rgba(253, 224, 71, 0)');
    ctx.fillStyle = haloGrad;
    ctx.beginPath();
    ctx.arc(0, -40, haloRadius, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.scale(puppet.facing, 1);
    ctx.imageSmoothingEnabled = this.useSmoothSprites;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      image,
      rect.x,
      rect.y,
      rect.w,
      rect.h,
      -anchorX,
      -anchorY,
      rect.w * scale,
      rect.h * scale,
    );
    // Super Armor (霸体) white-gold flash pass when struck while holding stance!
    if (armorFlash) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.52;
      ctx.drawImage(
        image,
        rect.x,
        rect.y,
        rect.w,
        rect.h,
        -anchorX,
        -anchorY,
        rect.w * scale,
        rect.h * scale,
      );
    }
    ctx.restore();

    // Compact 500 HP Bar + Golden Super Armor Crest directly above Garmentmaker!
    const hpRatio = Math.max(0, Math.min(1, puppet.hp / Math.max(1, puppet.maxHp)));
    const barW = 42;
    const barH = 4;
    const barX = -Math.round(barW / 2);
    const barY = -84;
    ctx.fillStyle = 'rgba(9, 16, 32, 0.88)';
    ctx.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);
    ctx.fillStyle = armorFlash
      ? '#fef9c3'
      : hpRatio <= 0.3
        ? '#f97316'
        : '#facc15';
    ctx.fillRect(barX, barY, Math.round(barW * hpRatio), barH);
    ctx.strokeStyle = armorFlash ? '#ffffff' : 'rgba(253, 224, 71, 0.85)';
    ctx.lineWidth = 1;
    ctx.strokeRect(barX - 0.5, barY - 0.5, barW + 1, barH + 1);

    // Super Armor (霸体) golden diamond shield indicator at left edge of HP bar
    const pipX = barX - 5;
    const pipY = barY + 2;
    ctx.fillStyle = armorFlash ? '#ffffff' : '#fde047';
    ctx.beginPath();
    ctx.moveTo(pipX, pipY - 3);
    ctx.lineTo(pipX + 3, pipY);
    ctx.lineTo(pipX, pipY + 3);
    ctx.lineTo(pipX - 3, pipY);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  private drawFighter(
    ctx: CanvasRenderingContext2D,
    fighter: FighterState,
    def: FighterDef,
    stage: StageDef,
    camX: number,
    camY: number,
    globalFrame: number,
    inHitstop: boolean,
  ): void {
    const clipKey = this.resolveClipKey(fighter);
    const heavyChargeDef =
      fighter.action === 'attack' && fighter.currentMove === 'heavy'
        ? def.moves.heavy?.charge
        : undefined;
    const isChargingHeavy =
      Boolean(heavyChargeDef) &&
      fighter.moveChargeFrames > 0 &&
      fighter.actionFrame < heavyChargeDef!.holdFrame;
    // For Aglaea's stationary Puppet-Master Channeling (`puppet_hold`), play F1-F2 (ticks 0..9)
    // once to raise hands, then loop F3-F6 (ticks 10..29) seamlessly forever while Heavy is held!
    // For Firefly's chargeable Heavy, cleanly alternate F2 (tick 5) and F3 (tick 10) at 12 FPS.
    const effectiveFrame =
      clipKey === 'puppet_hold' && fighter.actionFrame >= 10
        ? 10 + ((fighter.actionFrame - 10) % 20)
        : isChargingHeavy
          ? 5 + (Math.floor((fighter.moveChargeFrames - 1) / 5) % 2) * 5
          : fighter.actionFrame;
    const sprite = this.sprites.resolveFrame(
      fighter.fighterId,
      clipKey,
      effectiveFrame,
      fighter.enhancedFrames > 0,
    );

    const worldX = fromFixed(fighter.x);
    const worldY = fromFixed(fighter.y);
    const sx = worldX - camX;
    const sy = stage.floorImageY - worldY - camY;

    // Dynamic contact shadow projected onto the platform or floor directly beneath fighter.
    const shadowAlt = this.findShadowAltitude(fighter, stage, globalFrame);
    const heightAboveShadow = Math.max(0, worldY - shadowAlt);
    const shadowY = stage.floorImageY - shadowAlt - camY;
    const shadowScale = Math.max(0.35, 1 - heightAboveShadow / 180);

    ctx.save();
    ctx.fillStyle = 'rgba(4, 8, 18, 0.56)';
    ctx.beginPath();
    ctx.ellipse(sx, shadowY + 2, Math.round(22 * shadowScale), 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (!sprite) {
      renderProceduralFighter(ctx, fighter, def, stage.floorImageY, camX, camY, globalFrame);
      return;
    }

    const { image, rect, scale } = sprite;
    const anchorX = (rect.anchorX ?? rect.w / 2) * scale;
    const anchorY = (rect.anchorY ?? rect.h) * scale;

    let shakeX = 0;
    let bobY = 0;
    let scaleX = 1;
    let scaleY = 1;
    let rot = 0;

    if (inHitstop && (fighter.action === 'hitstun' || fighter.action === 'weakness_broken')) {
      shakeX = globalFrame % 2 === 0 ? -3 : 3;
    }

    if (fighter.action === 'jump_squat') {
      scaleX = 1.09;
      scaleY = 0.89;
    } else if (fighter.action === 'turn') {
      // Crisp skid brake squash during turnaround pivot!
      scaleX = fighter.actionFrame <= 2 ? 0.86 : 1.04;
      scaleY = fighter.actionFrame <= 2 ? 1.03 : 0.98;
    } else if (
      (fighter.action === 'knockdown' || fighter.action === 'ko') &&
      !this.sprites.hasNativeKnockdown(fighter.fighterId)
    ) {
      rot = -Math.PI * 0.42;
      bobY = -6;
    }

    ctx.save();
    ctx.translate(sx + shakeX, sy + bobY);

    if (fighter.invincibleFrames > 0) {
      ctx.globalAlpha = 0.5;
    }

    // Enhanced Install Aura (Firefly Complete Combustion crimson, Aglaea gold, Evernight deep rose!)
    if (fighter.enhancedFrames > 0 || fighter.evernightForm) {
      const auraPulse = 36 + Math.sin(globalFrame * 0.25) * 4;
      const grad = ctx.createRadialGradient(0, -40, 4, 0, -40, auraPulse);
      if (fighter.fighterId === 'aglaea') {
        grad.addColorStop(0, 'rgba(253, 224, 71, 0.42)');
        grad.addColorStop(0.6, 'rgba(245, 158, 11, 0.20)');
        grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
      } else if (fighter.evernightForm) {
        grad.addColorStop(0, 'rgba(225, 29, 72, 0.34)');
        grad.addColorStop(0.6, 'rgba(136, 19, 55, 0.16)');
        grad.addColorStop(1, 'rgba(136, 19, 55, 0)');
      } else {
        grad.addColorStop(0, 'rgba(255, 77, 46, 0.44)');
        grad.addColorStop(0.6, 'rgba(239, 68, 68, 0.22)');
        grad.addColorStop(1, 'rgba(239, 68, 68, 0)');
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, -40, auraPulse, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.scale(fighter.facing * scaleX, scaleY);
    if (rot !== 0) {
      ctx.rotate(rot);
    }

    // Layer A (BEHIND fighter): Independent Back-Mounted Crimson Wing Overlay!
    // Follows fighter's back shoulder anchor with subtle velocity tilt so we reuse all normal frames cleanly.
    const showBackWings =
      fighter.enhancedFrames > 0 &&
      fighter.action !== 'ko' &&
      !(
        fighter.action === 'attack' &&
        (fighter.currentMove === 'ultimate' || fighter.currentMove === 'enhanced_skill')
      ) &&
      this.sprites.hasClip(fighter.fighterId, 'wing_overlay');
    if (showBackWings) {
      const wingSprite = this.sprites.resolveFrame(
        fighter.fighterId,
        'wing_overlay',
        globalFrame,
        true,
      );
      if (wingSprite) {
        const vxPx = fromFixed(fighter.vx) * fighter.facing;
        const wingTilt = Math.max(-0.2, Math.min(0.16, -vxPx * 0.024));
        const isLeaning =
          fighter.action === 'walk_f' ||
          fighter.action === 'dash_f' ||
          fighter.action === 'dash_b' ||
          (!fighter.grounded && fighter.action === 'airborne' && Math.abs(vxPx) > 2);
        const isLow =
          fighter.action === 'crouch' ||
          fighter.action === 'jump_squat';
        const wingX = isLeaning ? -8 : isLow ? -4 : -2;
        const wingY = isLow ? -34 : isLeaning ? -44 : -48;
        const wAx = (wingSprite.rect.anchorX ?? wingSprite.rect.w / 2) * wingSprite.scale;
        const wAy = (wingSprite.rect.anchorY ?? wingSprite.rect.h / 2) * wingSprite.scale;
        ctx.save();
        ctx.translate(wingX, wingY);
        ctx.rotate(wingTilt);
        ctx.imageSmoothingEnabled = this.useSmoothSprites;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(
          wingSprite.image,
          wingSprite.rect.x,
          wingSprite.rect.y,
          wingSprite.rect.w,
          wingSprite.rect.h,
          -wAx,
          -wAy,
          wingSprite.rect.w * wingSprite.scale,
          wingSprite.rect.h * wingSprite.scale,
        );
        ctx.restore();
      }
    }

    ctx.imageSmoothingEnabled = this.useSmoothSprites;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      image,
      rect.x,
      rect.y,
      rect.w,
      rect.h,
      -anchorX,
      -anchorY,
      rect.w * scale,
      rect.h * scale,
    );

    // Independent Ultimate VFX: Giant Pink Fox Spirit Summon (Feiying `ult_fox`)!
    // Materializes behind Feiying on F1-F2, pounces forward across the arena on F3-F6,
    // and dissolves into sakura petals right as her katana clicks shut on F7-F8!
    if (
      fighter.fighterId === 'feiying' &&
      fighter.action === 'attack' &&
      fighter.currentMove === 'ultimate' &&
      this.sprites.hasClip('feiying', 'ult_fox')
    ) {
      const foxSprite = this.sprites.resolveFrame('feiying', 'ult_fox', fighter.actionFrame, true);
      if (foxSprite) {
        const progress = Math.min(1, fighter.actionFrame / 40);
        const foxScale = 1.55;
        const foxOffsetX = -24 + progress * 124;
        const foxOffsetY = -58 - Math.sin(progress * Math.PI) * 18;
        const fAx = (foxSprite.rect.anchorX ?? foxSprite.rect.w / 2) * foxSprite.scale * foxScale;
        const fAy = (foxSprite.rect.anchorY ?? foxSprite.rect.h / 2) * foxSprite.scale * foxScale;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = progress > 0.85 ? Math.max(0.25, (1 - progress) * 5.5) : 0.94;
        ctx.translate(foxOffsetX, foxOffsetY);
        ctx.imageSmoothingEnabled = this.useSmoothSprites;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(
          foxSprite.image,
          foxSprite.rect.x,
          foxSprite.rect.y,
          foxSprite.rect.w,
          foxSprite.rect.h,
          -fAx,
          -fAy,
          foxSprite.rect.w * foxSprite.scale * foxScale,
          foxSprite.rect.h * foxSprite.scale * foxScale,
        );
        ctx.restore();
      }
    }

    // Independent Ultimate VFX Beam / Dimensional Slash Web Overlay
    // (Dan Heng's 4f Diagonal Dragon Wind Beam OR Feiying's 8f Dimensional Sakura Slash Web!)
    if (
      fighter.action === 'attack' &&
      fighter.currentMove === 'ultimate' &&
      fighter.actionFrame >= 10 &&
      fighter.actionFrame <= 40
    ) {
      const vfxClip =
        fighter.fighterId === 'feiying' && this.sprites.hasClip('feiying', 'ult_web')
          ? 'ult_web'
          : fighter.actionFrame <= 30 && this.sprites.hasClip(fighter.fighterId, 'ult_beam')
            ? 'ult_beam'
            : null;
      if (vfxClip) {
        const beamSprite = this.sprites.resolveFrame(
          fighter.fighterId,
          vfxClip,
          fighter.actionFrame - 10,
          true,
        );
        if (beamSprite) {
          const bScale = vfxClip === 'ult_web' ? 1.35 : 1.0;
          const bAx = (beamSprite.rect.anchorX ?? beamSprite.rect.w / 2) * beamSprite.scale * bScale;
          const bAy = (beamSprite.rect.anchorY ?? beamSprite.rect.h / 2) * beamSprite.scale * bScale;
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = 0.96;
          ctx.translate(vfxClip === 'ult_web' ? 48 : 38, -44);
          ctx.imageSmoothingEnabled = this.useSmoothSprites;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(
            beamSprite.image,
            beamSprite.rect.x,
            beamSprite.rect.y,
            beamSprite.rect.w,
            beamSprite.rect.h,
            -bAx,
            -bAy,
            beamSprite.rect.w * beamSprite.scale * bScale,
            beamSprite.rect.h * beamSprite.scale * bScale,
          );
          ctx.restore();
        }
      }
    }

    // Feiying 「绯樱印记」 active blossom emblem OR 4f crimson X-slash detonation overlay on this fighter!
    if (
      (fighter.sakuraMarkTimer > 0 || fighter.sakuraDetonateAnimFrames > 0) &&
      this.sprites.hasClip('feiying', 'sakura_mark')
    ) {
      const markTick =
        fighter.sakuraDetonateAnimFrames > 0
          ? 20 - fighter.sakuraDetonateAnimFrames
          : globalFrame % 10; // Gentle pulse between F1-F2 while marked!
      const markSprite = this.sprites.resolveFrame('feiying', 'sakura_mark', markTick, true);
      if (markSprite) {
        // Active Sakura Mark reduced by 70% (0.62 -> 0.19) so it sits crisply on target's torso!
        const mScale = fighter.sakuraDetonateAnimFrames > 0 ? 0.52 : 0.19;
        const mAx = (markSprite.rect.anchorX ?? markSprite.rect.w / 2) * markSprite.scale * mScale;
        const mAy = (markSprite.rect.anchorY ?? markSprite.rect.h / 2) * markSprite.scale * mScale;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = fighter.sakuraDetonateAnimFrames > 0 ? 0.96 : 0.84;
        ctx.translate(0, -42);
        ctx.imageSmoothingEnabled = this.useSmoothSprites;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(
          markSprite.image,
          markSprite.rect.x,
          markSprite.rect.y,
          markSprite.rect.w,
          markSprite.rect.h,
          -mAx,
          -mAy,
          markSprite.rect.w * markSprite.scale * mScale,
          markSprite.rect.h * markSprite.scale * mScale,
        );
        ctx.restore();
      }
    }

    // March 7th 「冰封留影」 compact camera-lock emblem on marked opponent
    if (fighter.iceMarkTimer > 0 && this.sprites.hasClip('march7', 'ice_mark')) {
      const markSprite = this.sprites.resolveFrame('march7', 'ice_mark', globalFrame, true);
      if (markSprite) {
        const mScale = 0.42;
        const mAx = (markSprite.rect.anchorX ?? markSprite.rect.w / 2) * markSprite.scale * mScale;
        const mAy = (markSprite.rect.anchorY ?? markSprite.rect.h / 2) * markSprite.scale * mScale;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.85 + Math.sin(globalFrame * 0.2) * 0.1;
        ctx.translate(0, -42);
        ctx.imageSmoothingEnabled = this.useSmoothSprites;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(
          markSprite.image,
          markSprite.rect.x,
          markSprite.rect.y,
          markSprite.rect.w,
          markSprite.rect.h,
          -mAx,
          -mAy,
          markSprite.rect.w * markSprite.scale * mScale,
          markSprite.rect.h * markSprite.scale * mScale,
        );
        ctx.restore();
      }
    }

    // March 7th / Evernight camera shutter, form-switch glass shatter, or ice-mark detonation overlay
    if (fighter.shutterVfxFrames > 0 && fighter.shutterVfxKind) {
      const vKey =
        fighter.shutterVfxKind === 'switch'
          ? 'shutter_switch'
          : fighter.shutterVfxKind === 'detonate'
            ? 'jellyfish_detonate'
            : 'shutter_mark';
      if (this.sprites.hasClip('march7', vKey)) {
        const totalTicks =
          fighter.shutterVfxKind === 'switch' ? 20 : fighter.shutterVfxKind === 'detonate' ? 15 : 10;
        const vTick = Math.max(0, totalTicks - fighter.shutterVfxFrames);
        const vSprite = this.sprites.resolveFrame('march7', vKey, vTick, true);
        if (vSprite) {
          const vScale = fighter.shutterVfxKind === 'switch' ? 0.68 : fighter.shutterVfxKind === 'detonate' ? 0.7 : 0.56;
          const vAx = (vSprite.rect.anchorX ?? vSprite.rect.w / 2) * vSprite.scale * vScale;
          const vAy = (vSprite.rect.anchorY ?? vSprite.rect.h / 2) * vSprite.scale * vScale;
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = 0.94;
          ctx.translate(0, -42);
          ctx.imageSmoothingEnabled = this.useSmoothSprites;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(
            vSprite.image,
            vSprite.rect.x,
            vSprite.rect.y,
            vSprite.rect.w,
            vSprite.rect.h,
            -vAx,
            -vAy,
            vSprite.rect.w * vSprite.scale * vScale,
            vSprite.rect.h * vSprite.scale * vScale,
          );
          ctx.restore();
        }
      }
    }

    // Layer B (IN FRONT OF fighter, Additive blend): Crimson Flame Slash Overlay during Awakened attacks!
    if (
      fighter.enhancedFrames > 0 &&
      fighter.action === 'attack' &&
      fighter.currentMove &&
      fighter.currentMove !== 'ultimate' &&
      fighter.currentMove !== 'enhanced_skill'
    ) {
      const moveDef = def.moves[fighter.currentMove];
      const inActiveWindow = moveDef?.hitboxes.some(
        (hb) => fighter.actionFrame >= hb.startFrame - 1 && fighter.actionFrame <= hb.endFrame + 2,
      );
      if (inActiveWindow) {
        const slashClipKey = `crimson_slash_${fighter.currentMove}`;
        const fallbackKey = this.sprites.hasClip(fighter.fighterId, slashClipKey)
          ? slashClipKey
          : this.sprites.hasClip(fighter.fighterId, 'crimson_slash')
            ? 'crimson_slash'
            : null;
        if (fallbackKey) {
          const slashSprite = this.sprites.resolveFrame(
            fighter.fighterId,
            fallbackKey,
            fighter.actionFrame,
            true,
          );
          if (slashSprite) {
            const sAx = (slashSprite.rect.anchorX ?? slashSprite.rect.w / 2) * slashSprite.scale;
            const sAy = (slashSprite.rect.anchorY ?? slashSprite.rect.h / 2) * slashSprite.scale;
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = 0.88;
            ctx.translate(22, -40);
            ctx.imageSmoothingEnabled = this.useSmoothSprites;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(
              slashSprite.image,
              slashSprite.rect.x,
              slashSprite.rect.y,
              slashSprite.rect.w,
              slashSprite.rect.h,
              -sAx,
              -sAy,
              slashSprite.rect.w * slashSprite.scale,
              slashSprite.rect.h * slashSprite.scale,
            );
            ctx.restore();
          }
        }
      }
    }

    if (fighter.action === 'guard' || fighter.action === 'blockstun') {
      ctx.strokeStyle = fighter.guardJustPressedFrames > 0 ? '#fef08a' : '#7dd3fc';
      ctx.lineWidth = fighter.guardJustPressedFrames > 0 ? 3 : 2;
      ctx.beginPath();
      ctx.arc(14, -40, 28, -Math.PI * 0.42, Math.PI * 0.42);
      ctx.stroke();
    }

    if (fighter.action === 'weakness_broken') {
      for (let i = 0; i < 3; i++) {
        const ang = globalFrame * 0.2 + (i * Math.PI * 2) / 3;
        const stx = Math.round(Math.cos(ang) * 20);
        const sty = Math.round(-88 + Math.sin(ang) * 6);
        ctx.fillStyle = '#fde047';
        ctx.fillRect(stx - 2, sty - 2, 4, 4);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(stx - 1, sty - 1, 2, 2);
      }
    }

    ctx.restore();
  }
}
