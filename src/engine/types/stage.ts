import type { Fixed } from '../math/fixed';

/**
 * Piecewise-linear walkable ground elevation vertex.
 * Flat terraces connect smoothly via walkable staircases or metallic ramps!
 */
export interface GroundPoint {
  /** World X in Fixed units (monotonically increasing from 0 to stage.width). */
  x: Fixed;
  /** Walkable ground surface elevation above base floor (y >= 0) in Fixed units. */
  y: Fixed;
}

export type PlatformKind =
  | 'invisible_ledge'
  | 'penacony_arch_bridge'
  | 'penacony_balcony'
  | 'penacony_marquee'
  | 'penacony_belfry'
  | 'penacony_skyway'
  | 'herta_gangway'
  | 'herta_cargo'
  | 'herta_catwalk'
  | 'herta_holo_bridge'
  | 'herta_observatory';

export interface MovingPlatformMotion {
  /** Leftmost world X of the walkable deck edge (Fixed). */
  minX: Fixed;
  /** Rightmost world X of the walkable deck edge (Fixed). */
  maxX: Fixed;
  /** Horizontal cruise speed in Fixed units per 60 Hz simulation tick. */
  speedX: Fixed;
  /** Optional dwell pause ticks at each endpoint before reversing direction. */
  pauseFrames?: number;
  /** Optional initial phase offset in frames. */
  initialFrameOffset?: number;
}

export interface PlatformSpriteVisual {
  spriteUrl: string;
  drawWidth: number;
  drawHeight: number;
  /** Horizontal sprite draw offset relative to walkable deck left edge `pos.x` (pixels). */
  offsetX: number;
  /** Vertical distance from sprite top edge down to the walkable deck surface (pixels). */
  deckOffsetY: number;
  /** Mirror sprite horizontally when traveling leftward (`facing === -1`). */
  flipWithDirection?: boolean;
}

/**
 * Background-matched architectural walkable platform in world Fixed coordinates.
 * - Fighters jump up through one-way structures when vy > 0
 * - Fighters land on `y` when falling from above (`prevY >= y && nextY <= y`)
 * - Fighters can drop through via DOWN + GUARD or double-tapping DOWN
 * - Optional `motion` + `spriteVisual` powers deterministic moving platforms (e.g. Xianzhou Starskiff)
 */
export interface PlatformDef {
  id: string;
  x: Fixed;
  /** Surface altitude above base floor (y > 0) in Fixed units. */
  y: Fixed;
  width: Fixed;
  oneWay: boolean;
  /** Architectural style rendered with supports, arches, railings, crates, or trusses. */
  kind: PlatformKind;
  /** Optional readable landmark label. */
  label?: string;
  /** Optional deterministic shuttle motion along X. */
  motion?: MovingPlatformMotion;
  /** Optional isolated sprite drawn anchored to the platform deck. */
  spriteVisual?: PlatformSpriteVisual;
}

/**
 * Interactive stage terrain launcher (Penacony Dream Bubbles / Herta Anti-Grav Pads).
 * Deterministic fixed-point launch upward that also refreshes air jump & air dash!
 */
export interface BouncePadDef {
  id: string;
  /** Center X in Fixed units. */
  x: Fixed;
  /** Resting surface Y in Fixed units. */
  y: Fixed;
  /** Trigger half-width in Fixed units. */
  halfWidth: Fixed;
  /** Deterministic upward launch velocity in Fixed units. */
  launchVy: Fixed;
  kind: 'dream_bubble' | 'grav_pad';
  label?: string;
}

/** Named architectural landmark zone across the 3x panoramic stage. */
export interface StageZoneDef {
  id: string;
  name: string;
  englishName: string;
  minX: Fixed;
  maxX: Fixed;
}

export interface StageDef {
  id: string;
  name: string;
  englishName: string;
  subtitle: string;
  /** Rendering mode: 'illustrated' renders pure hand-painted background art with invisible aligned ledges; 'procedural' overlays parallax terrain. */
  renderMode: 'illustrated' | 'procedural';
  /** Unobstructed panoramic pixel-art stage artwork or far sky backdrop. */
  backgroundUrl: string;
  /** World width in Fixed units. */
  width: Fixed;
  /** World vertical height in pixels. */
  height: number;
  /** Y coordinate of base floor (`y === 0`) inside the world height coordinate space. */
  floorImageY: number;
  /** Optional stage-specific P1/P2 spawn X in Fixed units (defaults to stage center ±130px). */
  spawnP1X?: Fixed;
  spawnP2X?: Fixed;
  /** Piecewise-linear ground terrain contour (flat or stepped plazas + walkable stairs/ramps). */
  groundProfile: readonly GroundPoint[];
  /** Multi-tier architectural platforms matching the stage theme. */
  platforms: readonly PlatformDef[];
  /** Thematic bounce pads (Dream Bubbles / Anti-Grav Jump Pads). */
  bouncePads: readonly BouncePadDef[];
  /** Named architectural zones across the stage. */
  zones: readonly StageZoneDef[];
  platformStyle: 'penacony_gold' | 'herta_holo' | 'xianzhou_jade';
  accentColor: string;
  secondaryColor: string;
}

/**
 * Deterministic fixed-point piecewise-linear lookup for walkable ground elevation at world `x`.
 * Uses pure integer math so GGPO rollback & cross-platform determinism remain bit-exact!
 */
export function getStageGroundY(stage: StageDef | undefined, x: Fixed): Fixed {
  if (!stage || stage.groundProfile.length === 0) return 0;
  const pts = stage.groundProfile;
  if (x <= pts[0]!.x) return pts[0]!.y;
  const last = pts[pts.length - 1]!;
  if (x >= last.x) return last.y;

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    if (x >= a.x && x <= b.x) {
      const span = b.x - a.x;
      if (span <= 0) return b.y;
      const dx = x - a.x;
      const dy = b.y - a.y;
      return a.y + Math.trunc((dx * dy) / span);
    }
  }
  return 0;
}

/**
 * Pure integer deterministic position & facing lookup for static or shuttling platforms.
 * Safe for 60 Hz GGPO rollback and cross-platform replay determinism.
 */
export function getPlatformPositionAtFrame(
  plat: PlatformDef,
  frame: number,
): { x: Fixed; y: Fixed; facing: 1 | -1 } {
  const m = plat.motion;
  if (!m || m.speedX <= 0 || m.maxX <= m.minX) {
    return { x: plat.x, y: plat.y, facing: 1 };
  }

  const span = m.maxX - m.minX;
  const travelFrames = Math.max(1, Math.ceil(span / m.speedX));
  const pause = Math.max(0, m.pauseFrames ?? 0);
  const halfCycle = travelFrames + pause;
  const fullCycle = halfCycle * 2;
  const rawPhase = frame + (m.initialFrameOffset ?? 0);
  const phase = ((rawPhase % fullCycle) + fullCycle) % fullCycle;

  if (phase < travelFrames) {
    const offset = Math.min(span, Math.trunc((phase * span) / travelFrames));
    return { x: m.minX + offset, y: plat.y, facing: 1 };
  }
  if (phase < halfCycle) {
    return { x: m.maxX, y: plat.y, facing: -1 };
  }
  if (phase < halfCycle + travelFrames) {
    const backTick = phase - halfCycle;
    const offset = Math.min(span, Math.trunc((backTick * span) / travelFrames));
    return { x: m.maxX - offset, y: plat.y, facing: -1 };
  }
  return { x: m.minX, y: plat.y, facing: 1 };
}

export function getPlatformDeltaX(
  plat: PlatformDef,
  prevFrame: number,
  currFrame: number,
): Fixed {
  if (!plat.motion) return 0;
  return (
    getPlatformPositionAtFrame(plat, currFrame).x -
    getPlatformPositionAtFrame(plat, prevFrame).x
  );
}

export function getStageZoneAt(stage: StageDef, x: Fixed): StageZoneDef | undefined {
  for (const z of stage.zones) {
    if (x >= z.minX && x <= z.maxX) return z;
  }
  return stage.zones[0];
}
