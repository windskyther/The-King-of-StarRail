import { type AABB, aabbIntersects, fpClamp, fpMax, fpMin, toFixed } from '../math/fixed';
import type { BoxDef, FighterDef, HitboxWindow, MoveDef, MoveId } from '../types/fighter';
import type { StageDef } from '../types/stage';
import type { FighterState, ProjectileState, PuppetState } from '../types/state';
import { STAGE_MAX_X, STAGE_MIN_X } from './constants';

const STAGE_WALL_MARGIN = toFixed(44);

export function getStageMinX(stage?: StageDef): number {
  return stage ? STAGE_WALL_MARGIN : STAGE_MIN_X;
}

export function getStageMaxX(stage?: StageDef): number {
  return stage ? stage.width - STAGE_WALL_MARGIN : STAGE_MAX_X;
}

/**
 * Projects a fighter-local BoxDef into world AABB coordinates, mirroring offsetX when facing left.
 */
export function boxToWorldAABB(
  x: number,
  y: number,
  facing: 1 | -1,
  box: BoxDef,
): AABB {
  const worldX = facing === 1 ? x + box.offsetX : x - box.offsetX - box.width;
  return {
    x: worldX,
    y: y + box.offsetY,
    w: box.width,
    h: box.height,
  };
}

export function getFighterPushbox(fighter: FighterState, def: FighterDef): AABB {
  return boxToWorldAABB(fighter.x, fighter.y, fighter.facing, def.pushbox);
}

export function getFighterHurtbox(fighter: FighterState, def: FighterDef): AABB {
  if (!fighter.grounded || fighter.action === 'airborne') {
    return boxToWorldAABB(fighter.x, fighter.y, fighter.facing, def.airHurtbox);
  }
  if (fighter.action === 'crouch' || fighter.action === 'guard' || fighter.action === 'knockdown') {
    return boxToWorldAABB(fighter.x, fighter.y, fighter.facing, def.crouchingHurtbox);
  }
  return boxToWorldAABB(fighter.x, fighter.y, fighter.facing, def.standingHurtbox);
}

export interface ActiveHitboxEntry {
  aabb: AABB;
  window: HitboxWindow;
  hitGroup: number;
}

export function getFighterMoveDef(
  fighter: FighterState,
  def: FighterDef,
  moveId: MoveId,
): MoveDef | undefined {
  // Dual-form Skill toggles evernightForm at frame 11; keep hitboxes/projectiles locked
  // to the form's MoveDef that initiated the switch for frames 12..totalFrames.
  const useAlt =
    def.hasDualForm &&
    moveId === 'skill' &&
    fighter.action === 'attack' &&
    fighter.currentMove === 'skill' &&
    fighter.actionFrame >= 12
      ? !fighter.evernightForm
      : fighter.evernightForm;
  if (useAlt && def.altMoves?.[moveId]) {
    return def.altMoves[moveId];
  }
  return def.moves[moveId];
}

export function getActiveHitboxWindows(
  fighter: FighterState,
  def: FighterDef,
): ActiveHitboxEntry[] {
  if (fighter.action !== 'attack' || !fighter.currentMove) {
    return [];
  }
  const move = getFighterMoveDef(fighter, def, fighter.currentMove);
  if (!move) return [];

  const frame = fighter.actionFrame;
  const result: ActiveHitboxEntry[] = [];
  for (const win of move.hitboxes) {
    if (frame >= win.startFrame && frame <= win.endFrame) {
      result.push({
        aabb: boxToWorldAABB(fighter.x, fighter.y, fighter.facing, win.box),
        window: win,
        hitGroup: win.hitGroup ?? 0,
      });
    }
  }
  return result;
}

export function getActiveHitboxes(fighter: FighterState, def: FighterDef): AABB[] {
  return getActiveHitboxWindows(fighter, def).map((entry) => entry.aabb);
}

export function getProjectileHitbox(proj: ProjectileState): AABB {
  return {
    x: proj.x - Math.trunc(proj.width / 2),
    y: proj.y - Math.trunc(proj.height / 2),
    w: proj.width,
    h: proj.height,
  };
}

export function getPuppetHurtbox(puppet: PuppetState): AABB {
  return {
    x: puppet.x - toFixed(18),
    y: Math.max(0, puppet.y),
    w: toFixed(36),
    h: toFixed(68),
  };
}

/**
 * Deterministic pushbox separation + stage wall & camera max-separation clamping.
 */
export function resolvePushboxes(
  f0: FighterState,
  def0: FighterDef,
  f1: FighterState,
  def1: FighterDef,
  stage?: StageDef,
): void {
  const minX = getStageMinX(stage);
  const maxX = getStageMaxX(stage);
  const p0 = getFighterPushbox(f0, def0);
  const p1 = getFighterPushbox(f1, def1);

  if (aabbIntersects(p0, p1)) {
    const overlapLeft = fpMax(p0.x, p1.x);
    const overlapRight = fpMin(p0.x + p0.w, p1.x + p1.w);
    const overlapX = overlapRight - overlapLeft;

    if (overlapX > 0) {
      const half = Math.trunc((overlapX + 1) / 2);
      // Determine deterministic left/right ordering.
      const f0IsLeft = f0.x < f1.x || (f0.x === f1.x && f0.facing === 1);
      if (f0IsLeft) {
        f0.x -= half;
        f1.x += half;
      } else {
        f0.x += half;
        f1.x -= half;
      }

      // If one fighter hits the stage wall, transfer remaining push to the other fighter.
      if (f0.x < minX) {
        const excess = minX - f0.x;
        f0.x = minX;
        f1.x += excess;
      } else if (f0.x > maxX) {
        const excess = f0.x - maxX;
        f0.x = maxX;
        f1.x -= excess;
      }

      if (f1.x < minX) {
        const excess = minX - f1.x;
        f1.x = minX;
        f0.x += excess;
      } else if (f1.x > maxX) {
        const excess = f1.x - maxX;
        f1.x = maxX;
        f0.x -= excess;
      }
    }
  }

  // Clamp both fighters to stage walls (zero horizontal separation cap: fighters can stand at opposite ends!).
  f0.x = fpClamp(f0.x, minX, maxX);
  f1.x = fpClamp(f1.x, minX, maxX);
}
