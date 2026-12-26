import { STAGE_HEIGHT, STAGE_WIDTH, VIEWPORT_HEIGHT, VIEWPORT_WIDTH } from '@engine/core/constants';
import { fromFixed } from '@engine/math/fixed';
import type { StageDef } from '@engine/types/stage';
import type { GameState } from '@engine/types/state';

/** Default world-space pixel height of panoramic multi-terrain stages (2160×520). */
export const STAGE_IMAGE_HEIGHT = STAGE_HEIGHT;

const MIN_CAMERA_ZOOM = 0.5;
const BASE_CAMERA_ZOOM = 1.0;

/** Smooth, motion-sickness-free zoom tuning (rates per 60 Hz frame). */
const ZOOM_OUT_LERP = 0.095;
const ZOOM_IN_LERP = 0.032;
const MAX_ZOOM_OUT_PER_FRAME = 0.015;
const MAX_ZOOM_IN_PER_FRAME = 0.0055;
const ZOOM_VEL_BLEND = 0.25;
const ZOOM_IN_HOLD_FRAMES = 30;
const ZOOM_IN_DEADZONE = 0.014;

/** Full-body vertical framing bounds inside the HUD-safe viewport band (640x360 virtual coords). */
const FIGHTER_BODY_TOP_PX = 96;
const FIGHTER_FOOT_PAD_PX = 8;
const SCREEN_PAD_TOP = 54;
const SCREEN_PAD_BOTTOM = 36;
const USABLE_SCREEN_H = VIEWPORT_HEIGHT - SCREEN_PAD_TOP - SCREEN_PAD_BOTTOM;
const SCREEN_CENTER_SHIFT_Y = (SCREEN_PAD_TOP - SCREEN_PAD_BOTTOM) * 0.5;

/**
 * Presentation-only 2D panoramic platform-fighter camera:
 * - Tracks P1 & P2 midpoint across the full 3x stage width (2160px) and multi-story height (520px).
 * - Smoothly zooms out (down to 0.78x) when fighters separate horizontally or duel on high tiers
 *   so both characters stay cleanly framed with generous tactical sightlines.
 * - Clamps camera center strictly inside `[halfVisibleW, worldW - halfVisibleW]` so zero black
 *   edge voids ever appear even while zoomed out!
 */
export class FightingCamera {
  /** Top-left of the unzoomed 640×360 reference frame centered on the camera focus point. */
  x = fromFixed(STAGE_WIDTH) * 0.5 - VIEWPORT_WIDTH * 0.5;
  y = STAGE_IMAGE_HEIGHT - VIEWPORT_HEIGHT;
  zoom = 1;
  targetZoom = 1;
  shakeIntensity = 0;
  shakeOffsetX = 0;
  shakeOffsetY = 0;

  private initialized = false;
  private zoomVel = 0;
  private zoomInHoldFrames = 0;
  private zoomPulse = 0;

  resetForStage(stage?: StageDef): void {
    const worldW = stage ? fromFixed(stage.width) : fromFixed(STAGE_WIDTH);
    const worldH = stage ? stage.height : STAGE_IMAGE_HEIGHT;
    this.zoom = 1;
    this.targetZoom = 1;
    this.zoomVel = 0;
    this.zoomInHoldFrames = 0;
    this.zoomPulse = 0;
    this.x = Math.max(0, worldW * 0.5 - VIEWPORT_WIDTH * 0.5);
    this.y = Math.max(0, worldH - VIEWPORT_HEIGHT);
    this.shakeIntensity = 0;
    this.shakeOffsetX = 0;
    this.shakeOffsetY = 0;
    this.initialized = true;
  }

  triggerShake(intensity: number): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
  }

  triggerZoomPulse(amount: number): void {
    // Apply a subtle relative boost instead of snapping absolute zoom to >1.0 when zoomed out!
    const rel = Math.max(0, Math.min(0.02, (amount - 1) * 0.45));
    this.zoomPulse = Math.max(this.zoomPulse, rel);
  }

  update(state: Readonly<GameState>, stage?: StageDef): void {
    const worldW = stage ? fromFixed(stage.width) : fromFixed(STAGE_WIDTH);
    const worldH = stage ? stage.height : STAGE_IMAGE_HEIGHT;
    const floorY = stage ? stage.floorImageY : worldH - 52;

    const f0x = fromFixed(state.fighters[0].x);
    const f1x = fromFixed(state.fighters[1].x);
    const f0y = fromFixed(state.fighters[0].y);
    const f1y = fromFixed(state.fighters[1].y);

    let minX = Math.min(f0x, f1x);
    let maxX = Math.max(f0x, f1x);
    let minAlt = Math.min(f0y, f1y);
    let maxAlt = Math.max(f0y, f1y);

    // Puppet-Master camera framing: while channeling Garmentmaker, EXPAND the bounding box
    // to include the puppet WITHOUT discarding the grounded owner's feet!
    const p0 = state.fighters[0].puppet;
    if (state.fighters[0].action === 'puppet_hold' && p0?.active) {
      const px = fromFixed(p0.x);
      const py = fromFixed(p0.y);
      minX = Math.min(minX, px);
      maxX = Math.max(maxX, px);
      minAlt = Math.min(minAlt, py);
      maxAlt = Math.max(maxAlt, py);
    }
    const p1 = state.fighters[1].puppet;
    if (state.fighters[1].action === 'puppet_hold' && p1?.active) {
      const px = fromFixed(p1.x);
      const py = fromFixed(p1.y);
      minX = Math.min(minX, px);
      maxX = Math.max(maxX, px);
      minAlt = Math.min(minAlt, py);
      maxAlt = Math.max(maxAlt, py);
    }

    const sepX = maxX - minX;

    // Exact vertical body box in world image coordinates (y = 0 at top, y = floorY at ground).
    const topWorldY = floorY - maxAlt - FIGHTER_BODY_TOP_PX;
    const bottomWorldY = floorY - minAlt + FIGHTER_FOOT_PAD_PX;
    const bodySpanY = Math.max(104, bottomWorldY - topWorldY);
    const bodyMidY = (topWorldY + bottomWorldY) * 0.5;

    // Clamp minimum zoom dynamically to exact stage aspect bounds so zero black voids ever appear,
    // while allowing full-stage zoom-out (e.g. 0.50x on 1280x720) when fighters separate horizontally OR vertically!
    const safeMinZoom = Math.max(MIN_CAMERA_ZOOM, VIEWPORT_WIDTH / worldW, VIEWPORT_HEIGHT / worldH);

    // Dynamic Smash/BVN separation zoom keeping BOTH fighters' full bodies inside HUD-safe screen bounds.
    const padX = Math.max(116, 190 - Math.max(0, sepX - 520) * 0.14);
    const neededW = sepX + padX;
    const fitZoomX = Math.min(BASE_CAMERA_ZOOM, Math.max(safeMinZoom, VIEWPORT_WIDTH / neededW));
    const fitZoomY = Math.min(BASE_CAMERA_ZOOM, Math.max(safeMinZoom, USABLE_SCREEN_H / bodySpanY));
    let desiredZoom = Math.min(fitZoomX, fitZoomY);

    // Relative gentle dramatic pulse on Super Flash / KO / Break (never snaps zoomed-out views!).
    if (this.zoomPulse > 0.0005) {
      this.zoomPulse *= 0.88;
    } else {
      this.zoomPulse = 0;
    }
    if (state.superFlashFrames > 0) {
      desiredZoom = Math.min(1.018, desiredZoom * 1.018);
    } else if (state.koSlowMoFrames > 0) {
      desiredZoom = Math.min(1.022, desiredZoom * 1.022);
    }
    if (this.zoomPulse > 0) {
      desiredZoom = Math.min(1.025, desiredZoom * (1 + this.zoomPulse));
    }

    this.targetZoom = Math.max(safeMinZoom, desiredZoom);
    if (!this.initialized) {
      this.zoom = this.targetZoom;
      this.zoomVel = 0;
      this.zoomInHoldFrames = 0;
    } else {
      const diff = this.targetZoom - this.zoom;
      let desiredStep = 0;
      if (diff < -0.004) {
        this.zoomInHoldFrames = ZOOM_IN_HOLD_FRAMES;
        desiredStep = Math.max(-MAX_ZOOM_OUT_PER_FRAME, diff * ZOOM_OUT_LERP);
      } else if (diff > 0) {
        if (this.zoomInHoldFrames > 0) {
          this.zoomInHoldFrames -= 1;
          desiredStep = 0;
        } else if (diff <= ZOOM_IN_DEADZONE && this.targetZoom < 0.998) {
          desiredStep = 0;
        } else {
          desiredStep = Math.min(MAX_ZOOM_IN_PER_FRAME, diff * ZOOM_IN_LERP);
        }
      }
      this.zoomVel += (desiredStep - this.zoomVel) * ZOOM_VEL_BLEND;
      const step = Math.max(-MAX_ZOOM_OUT_PER_FRAME, Math.min(MAX_ZOOM_IN_PER_FRAME, this.zoomVel));
      this.zoom += step;

      // Snap cleanly to 1.0 when settled so resting close-up stays crisp integer-locked.
      if (
        Math.abs(this.zoom - 1) < 0.0015 &&
        Math.abs(this.targetZoom - 1) < 0.0015 &&
        Math.abs(this.zoomVel) < 0.0008
      ) {
        this.zoom = 1;
        this.zoomVel = 0;
      }
    }

    const effectiveZoom = Math.max(safeMinZoom, this.zoom);
    this.zoom = effectiveZoom;

    const halfVisW = (VIEWPORT_WIDTH * 0.5) / effectiveZoom;
    const halfVisH = (VIEWPORT_HEIGHT * 0.5) / effectiveZoom;

    const midX = (minX + maxX) * 0.5;
    const targetCenterX = Math.max(halfVisW, Math.min(worldW - halfVisW, midX));

    // Place vertical midpoint of both fighters' full bodies inside the HUD-safe band [SCREEN_PAD_TOP, VIEWPORT_HEIGHT - SCREEN_PAD_BOTTOM].
    const desiredCenterY = bodyMidY - SCREEN_CENTER_SHIFT_Y / effectiveZoom;
    const targetCenterY = Math.max(halfVisH, Math.min(worldH - halfVisH, desiredCenterY));

    const targetX = targetCenterX - VIEWPORT_WIDTH * 0.5;
    const targetY = targetCenterY - VIEWPORT_HEIGHT * 0.5;

    if (!this.initialized) {
      this.x = targetX;
      this.y = targetY;
      this.initialized = true;
    } else {
      this.x += (targetX - this.x) * 0.12;
      this.y += (targetY - this.y) * 0.14;
    }

    if (this.shakeIntensity > 0.25) {
      const phase = state.frame * 2.1;
      this.shakeOffsetX = Math.cos(phase * 3.1) * this.shakeIntensity;
      this.shakeOffsetY = Math.sin(phase * 4.3) * this.shakeIntensity;
      this.shakeIntensity *= 0.8;
    } else {
      this.shakeIntensity = 0;
      this.shakeOffsetX = 0;
      this.shakeOffsetY = 0;
    }
  }

  getRenderX(): number {
    return this.x + this.shakeOffsetX;
  }

  getRenderY(): number {
    return this.y + this.shakeOffsetY;
  }

  /** Visible world-space bounding box `[left, right]` used by HUD minimap viewport box. */
  getVisibleWorldXRange(): [number, number] {
    const centerX = this.x + VIEWPORT_WIDTH * 0.5;
    const halfVisW = (VIEWPORT_WIDTH * 0.5) / Math.max(0.5, this.zoom);
    return [centerX - halfVisW, centerX + halfVisW];
  }
}
