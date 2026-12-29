import { STAGE_MAX_X, STAGE_MIN_X, VARIABLE_JUMP_CUT_MIN_VY } from '../core/constants';
import { fpAbs, toFixed } from '../math/fixed';
import { type FrameInput, hasInput, InputBits } from '../types/input';
import { getPlatformPositionAtFrame, type StageDef } from '../types/stage';
import type { FighterState, GameState, PlayerIndex, ProjectileState } from '../types/state';

/**
 * Pure deterministic tactical fighting AI controller for all 5 characters:
 * - Firefly (firefly): Heavy charge spacing/punish, Complete Combustion install & enhanced_skill sword wave
 * - Dan Heng (danheng): Spear-tip footsies, full 2-hit light_2 -> light_3 chains, wind_blade zoning
 * - Aglaea (aglaea): 3-SP summon, Weave Swap lightning pierce, puppet_hold channeling, co-op combos
 * - Feiying (feiying): 150ms Foresight Parry Counter timing, Sakura Mark plant & 2nd-press/heavy detonation
 * - March 7th / Evernight (march7): Bow zoning + 3-hit volley chain, 2-SP 入夜 burst, homing jellyfish, 0-SP 破晓 reset
 *
 * Uses zero Math.random() and zero module-level mutable state so replays & GGPO rollback stay bit-exact.
 */

interface EnemyMoveProfile {
  activeStart: number;
  activeEnd: number;
  totalFrames: number;
  reachPx: number;
  isProjectileOnly: boolean;
}

interface ProjectileThreat {
  proj: ProjectileState;
  eta: number;
  distPx: number;
}

interface CpuCtx {
  state: GameState;
  player: PlayerIndex;
  stage?: StageDef;
  me: FighterState;
  opp: FighterState;
  dx: number;
  dy: number;
  absDx: number;
  absDy: number;
  distPx: number;
  dyPx: number;
  towardFacing: 1 | -1;
  towardBit: FrameInput;
  awayBit: FrameInput;
  facingOpp: boolean;
  prevInput: FrameInput;
  stageMinX: number;
  stageMaxX: number;
  nearBackCorner: boolean;
  oppCornered: boolean;
  macroRoll: number;
  shortRoll: number;
  frameRoll: number;
  projThreat: ProjectileThreat | null;
  enemyMove: EnemyMoveProfile | null;
  oppWhiffRecovering: boolean;
  oppVulnerable: boolean;
  oppUntargetable: boolean;
  oppThreatNear: boolean;
}

function mix32(x: number): number {
  let h = x >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

function getEnemyMoveProfile(opp: FighterState): EnemyMoveProfile | null {
  if (opp.action !== 'attack' || !opp.currentMove) return null;
  const id = opp.fighterId;
  const move = opp.currentMove;

  // March 7th bow form uses projectiles for normals & heavy.
  if (id === 'march7' && !opp.evernightForm) {
    if (move === 'light_1') {
      return { activeStart: 6, activeEnd: 12, totalFrames: 20, reachPx: 20, isProjectileOnly: true };
    }
    if (move === 'light_2') {
      return { activeStart: 6, activeEnd: 14, totalFrames: 20, reachPx: 20, isProjectileOnly: true };
    }
    if (move === 'light_3') {
      return { activeStart: 12, activeEnd: 18, totalFrames: 30, reachPx: 20, isProjectileOnly: true };
    }
    if (move === 'heavy') {
      return { activeStart: 13, activeEnd: 18, totalFrames: 30, reachPx: 20, isProjectileOnly: true };
    }
    if (move === 'air_attack') {
      return { activeStart: 6, activeEnd: 14, totalFrames: 25, reachPx: 20, isProjectileOnly: true };
    }
    if (move === 'skill') {
      return { activeStart: 14, activeEnd: 22, totalFrames: 30, reachPx: 92, isProjectileOnly: false };
    }
    if (move === 'ultimate') {
      return { activeStart: 16, activeEnd: 34, totalFrames: 50, reachPx: 142, isProjectileOnly: false };
    }
  }

  // Evernight alter form.
  if (id === 'march7' && opp.evernightForm) {
    if (move === 'light_1') return { activeStart: 6, activeEnd: 15, totalFrames: 25, reachPx: 82, isProjectileOnly: false };
    if (move === 'light_2') return { activeStart: 6, activeEnd: 16, totalFrames: 25, reachPx: 84, isProjectileOnly: false };
    if (move === 'light_3') return { activeStart: 11, activeEnd: 20, totalFrames: 30, reachPx: 90, isProjectileOnly: false };
    if (move === 'air_attack') return { activeStart: 6, activeEnd: 20, totalFrames: 25, reachPx: 76, isProjectileOnly: false };
    if (move === 'heavy') return { activeStart: 16, activeEnd: 22, totalFrames: 35, reachPx: 20, isProjectileOnly: true };
    if (move === 'skill') return { activeStart: 14, activeEnd: 20, totalFrames: 30, reachPx: 20, isProjectileOnly: true };
    if (move === 'ultimate') return { activeStart: 16, activeEnd: 34, totalFrames: 50, reachPx: 142, isProjectileOnly: false };
  }

  // Firefly
  if (id === 'firefly') {
    if (move === 'light_1') return { activeStart: 5, activeEnd: 15, totalFrames: 25, reachPx: 70, isProjectileOnly: false };
    if (move === 'light_2') return { activeStart: 6, activeEnd: 15, totalFrames: 25, reachPx: 76, isProjectileOnly: false };
    if (move === 'light_3') return { activeStart: 11, activeEnd: 20, totalFrames: 30, reachPx: 86, isProjectileOnly: false };
    if (move === 'heavy') return { activeStart: 16, activeEnd: 25, totalFrames: 40, reachPx: 102, isProjectileOnly: false };
    if (move === 'air_attack') return { activeStart: 6, activeEnd: 15, totalFrames: 25, reachPx: 72, isProjectileOnly: false };
    if (move === 'skill') return { activeStart: 6, activeEnd: 25, totalFrames: 40, reachPx: 92, isProjectileOnly: false };
    if (move === 'enhanced_skill') return { activeStart: 6, activeEnd: 20, totalFrames: 40, reachPx: 98, isProjectileOnly: false };
    if (move === 'ultimate') return { activeStart: 11, activeEnd: 30, totalFrames: 40, reachPx: 120, isProjectileOnly: false };
  }

  // Dan Heng
  if (id === 'danheng') {
    if (move === 'light_1') return { activeStart: 5, activeEnd: 15, totalFrames: 25, reachPx: 80, isProjectileOnly: false };
    if (move === 'light_2') return { activeStart: 6, activeEnd: 20, totalFrames: 25, reachPx: 86, isProjectileOnly: false };
    if (move === 'light_3') return { activeStart: 11, activeEnd: 20, totalFrames: 30, reachPx: 96, isProjectileOnly: false };
    if (move === 'heavy') return { activeStart: 11, activeEnd: 20, totalFrames: 35, reachPx: 112, isProjectileOnly: false };
    if (move === 'air_attack') return { activeStart: 6, activeEnd: 15, totalFrames: 25, reachPx: 78, isProjectileOnly: false };
    if (move === 'skill') return { activeStart: 6, activeEnd: 25, totalFrames: 40, reachPx: 92, isProjectileOnly: false };
    if (move === 'ultimate') return { activeStart: 11, activeEnd: 26, totalFrames: 40, reachPx: 152, isProjectileOnly: false };
  }

  // Aglaea
  if (id === 'aglaea') {
    if (move === 'light_1') return { activeStart: 5, activeEnd: 15, totalFrames: 25, reachPx: 74, isProjectileOnly: false };
    if (move === 'light_2') return { activeStart: 6, activeEnd: 15, totalFrames: 25, reachPx: 80, isProjectileOnly: false };
    if (move === 'light_3') return { activeStart: 11, activeEnd: 20, totalFrames: 30, reachPx: 92, isProjectileOnly: false };
    if (move === 'heavy') return { activeStart: 1, activeEnd: 14, totalFrames: 20, reachPx: 40, isProjectileOnly: true };
    if (move === 'air_attack') return { activeStart: 6, activeEnd: 15, totalFrames: 25, reachPx: 74, isProjectileOnly: false };
    if (move === 'skill') return { activeStart: 11, activeEnd: 18, totalFrames: 30, reachPx: 70, isProjectileOnly: false };
    if (move === 'ultimate') return { activeStart: 21, activeEnd: 34, totalFrames: 40, reachPx: 132, isProjectileOnly: false };
  }

  // Feiying
  if (id === 'feiying') {
    if (move === 'light_1') return { activeStart: 5, activeEnd: 15, totalFrames: 25, reachPx: 76, isProjectileOnly: false };
    if (move === 'light_2') return { activeStart: 6, activeEnd: 15, totalFrames: 25, reachPx: 78, isProjectileOnly: false };
    if (move === 'light_3') return { activeStart: 6, activeEnd: 16, totalFrames: 30, reachPx: 88, isProjectileOnly: false };
    if (move === 'heavy') return { activeStart: 11, activeEnd: 20, totalFrames: 40, reachPx: 118, isProjectileOnly: false };
    if (move === 'air_attack') return { activeStart: 6, activeEnd: 28, totalFrames: 35, reachPx: 78, isProjectileOnly: false };
    if (move === 'skill') return { activeStart: 6, activeEnd: 25, totalFrames: 35, reachPx: 102, isProjectileOnly: false };
    if (move === 'parry_counter') return { activeStart: 6, activeEnd: 15, totalFrames: 30, reachPx: 122, isProjectileOnly: false };
    if (move === 'ultimate') return { activeStart: 11, activeEnd: 26, totalFrames: 40, reachPx: 152, isProjectileOnly: false };
  }

  // Safe generic fallback.
  if (move === 'ultimate') {
    return { activeStart: 11, activeEnd: 32, totalFrames: 40, reachPx: 145, isProjectileOnly: false };
  }
  return { activeStart: 6, activeEnd: 18, totalFrames: 30, reachPx: 86, isProjectileOnly: false };
}

function analyzeProjectileThreat(
  state: GameState,
  player: PlayerIndex,
  me: FighterState,
): ProjectileThreat | null {
  let best: ProjectileThreat | null = null;
  for (const proj of state.projectiles) {
    if (proj.owner === player || proj.hitsRemaining <= 0) continue;
    if (proj.detonatingFrames && proj.detonatingFrames > 0) continue;

    const movingToward =
      Boolean(proj.homing) ||
      (me.x >= proj.x && proj.vx > 0) ||
      (me.x < proj.x && proj.vx < 0);
    if (!movingToward) continue;

    const inVerticalBand =
      Boolean(proj.homing) ||
      (proj.y >= me.y - toFixed(16) && proj.y <= me.y + toFixed(84));
    if (!inVerticalBand) continue;

    const absProjDx = fpAbs(me.x - proj.x);
    const speedX = Math.max(toFixed(1), fpAbs(proj.vx));
    const eta = Math.max(0, Math.trunc((absProjDx - toFixed(26)) / speedX));
    const distPx = Math.trunc(absProjDx / 1000);
    if (distPx > 320 || eta > 24) continue;

    if (!best || eta < best.eta) {
      best = { proj, eta, distPx };
    }
  }
  return best;
}

function buildContext(state: GameState, player: PlayerIndex, stage?: StageDef): CpuCtx {
  const me = state.fighters[player];
  const opp = player === 0 ? state.fighters[1] : state.fighters[0];
  const dx = opp.x - me.x;
  const dy = opp.y - me.y;
  const absDx = fpAbs(dx);
  const absDy = fpAbs(dy);
  const distPx = Math.trunc(absDx / 1000);
  const dyPx = Math.trunc(dy / 1000);
  const towardFacing: 1 | -1 = dx >= 0 ? 1 : -1;
  const towardBit = dx >= 0 ? InputBits.RIGHT : InputBits.LEFT;
  const awayBit = dx >= 0 ? InputBits.LEFT : InputBits.RIGHT;
  const facingOpp = me.facing === towardFacing || absDx <= toFixed(8);
  const prevInput = me.inputHistory[me.inputHistory.length - 1] ?? InputBits.NONE;

  const stageMinX = stage ? toFixed(56) : STAGE_MIN_X;
  const stageMaxX = stage ? stage.width - toFixed(56) : STAGE_MAX_X;
  const nearBackCorner =
    (towardFacing === 1 && me.x - stageMinX < toFixed(135)) ||
    (towardFacing === -1 && stageMaxX - me.x < toFixed(135));
  const oppCornered =
    (towardFacing === 1 && stageMaxX - opp.x < toFixed(145)) ||
    (towardFacing === -1 && opp.x - stageMinX < toFixed(145));

  const macroSeed =
    (Math.trunc(state.frame / 28) * 2654435761) ^
    (player * 977) ^
    (state.roundNumber * 313) ^
    (Math.trunc(me.hp / 200) * 193);
  const shortSeed =
    (Math.trunc(state.frame / 9) * 2246822519) ^
    (player * 1013) ^
    (state.roundNumber * 619);
  const frameSeed =
    (state.frame * 3266489917) ^
    (player * 97) ^
    (me.x >> 5) ^
    (opp.x >> 5);

  const projThreat = analyzeProjectileThreat(state, player, me);
  const enemyMove = getEnemyMoveProfile(opp);
  const oppWhiffRecovering =
    enemyMove !== null &&
    opp.action === 'attack' &&
    !opp.moveHasConnected &&
    opp.actionFrame > enemyMove.activeEnd &&
    enemyMove.totalFrames - opp.actionFrame >= 8;
  const oppVulnerable =
    opp.action === 'weakness_broken' ||
    oppWhiffRecovering ||
    (opp.action === 'puppet_hold' && distPx < 180);
  const oppUntargetable =
    opp.invincibleFrames > 0 || opp.action === 'knockdown' || opp.action === 'wakeup';
  const oppThreatNear =
    enemyMove !== null &&
    !enemyMove.isProjectileOnly &&
    distPx <= enemyMove.reachPx + 24 &&
    absDy < toFixed(64) &&
    opp.actionFrame <= enemyMove.activeEnd;

  return {
    state,
    player,
    stage,
    me,
    opp,
    dx,
    dy,
    absDx,
    absDy,
    distPx,
    dyPx,
    towardFacing,
    towardBit,
    awayBit,
    facingOpp,
    prevInput,
    stageMinX,
    stageMaxX,
    nearBackCorner,
    oppCornered,
    macroRoll: mix32(macroSeed) % 100,
    shortRoll: mix32(shortSeed) % 100,
    frameRoll: mix32(frameSeed) % 100,
    projThreat,
    enemyMove,
    oppWhiffRecovering,
    oppVulnerable,
    oppUntargetable,
    oppThreatNear,
  };
}

/**
 * Cleanly edge-triggers `bit`: if held on the previous tick, releases for 1 tick
 * so `isJustPressed(fighter, bit)` fires on the very next frame.
 */
function pressFresh(ctx: CpuCtx, bit: FrameInput, holdBits: FrameInput = InputBits.NONE): FrameInput {
  if (hasInput(ctx.prevInput, bit)) {
    return holdBits & ~bit;
  }
  return holdBits | bit;
}

/**
 * Guarantees grounded attacks face the opponent before firing.
 * Turning via `towardBit` flips facing on tick 1 and cancels cleanly into the attack on tick 2.
 */
function attackFacing(ctx: CpuCtx, bit: FrameInput): FrameInput {
  if (!ctx.facingOpp && ctx.me.grounded) {
    return ctx.towardBit;
  }
  return pressFresh(ctx, bit);
}

/**
 * Handles active move continuations that must run before neutral/defense:
 * - Firefly Heavy charge hold & timed release
 * - Feiying Skill 2nd-press Sakura Mark detonation
 * - Aglaea puppet_hold channeling & heavyHoldFrames Tap-Swap vs Hold decisions
 * - March 7th bow 3-hit combo chaining (projectile normals never set moveHasConnected)
 * - Standard melee combo chaining & forward-dash cancels
 */
function decideActiveContinuation(ctx: CpuCtx): FrameInput | null {
  const { me, opp, player, distPx, absDy, shortRoll, macroRoll } = ctx;

  // 1. Firefly chargeable Heavy continuation.
  if (me.fighterId === 'firefly' && me.action === 'attack' && me.currentMove === 'heavy') {
    let targetCharge = 45 + (macroRoll % 45);
    let releaseEarly = false;

    if (opp.action === 'weakness_broken') {
      targetCharge = 75;
      if (opp.stunFrames <= 18) releaseEarly = true;
    } else if (opp.action === 'knockdown') {
      targetCharge = 55;
      if (opp.stunFrames <= 10) releaseEarly = true;
    }

    if (
      me.moveChargeFrames >= targetCharge ||
      releaseEarly ||
      (me.moveChargeFrames >= 20 && distPx <= 84 && !ctx.oppUntargetable) ||
      (me.moveChargeFrames >= 12 && opp.action === 'attack' && distPx <= 115) ||
      (ctx.projThreat !== null && ctx.projThreat.eta <= 9)
    ) {
      return InputBits.NONE;
    }

    if (me.actionFrame <= 14 && me.moveChargeFrames < 118) {
      return InputBits.HEAVY;
    }
    return InputBits.NONE;
  }

  // 2. Feiying Skill 2nd-press reversing slash detonation on marked opponent.
  if (
    me.fighterId === 'feiying' &&
    me.action === 'attack' &&
    me.currentMove === 'skill' &&
    me.actionFrame >= 15 &&
    me.actionFrame <= 30 &&
    opp.sakuraMarkTimer > 0 &&
    opp.sakuraMarkOwner === player &&
    !opp.sakuraMarkAutoDetonate
  ) {
    return pressFresh(ctx, InputBits.SKILL);
  }

  // 3. Aglaea Puppet Channeling (`puppet_hold`) & dual-mode `heavyHoldFrames`.
  if (me.fighterId === 'aglaea' && me.puppet) {
    if (me.action === 'puppet_hold') {
      if (!me.puppet.active || me.puppet.hp <= 0) {
        return InputBits.NONE;
      }
      if (me.energy >= 100 && distPx < 150 && !ctx.oppUntargetable) {
        return attackFacing(ctx, InputBits.ULTIMATE);
      }
      const projDanger = ctx.projThreat !== null && ctx.projThreat.eta <= 11;
      if (
        distPx < 92 ||
        (opp.action === 'attack' && distPx < 135) ||
        projDanger ||
        me.actionFrame >= 85
      ) {
        return opp.action === 'attack' && distPx < 120 ? InputBits.DOWN : InputBits.NONE;
      }

      const pDx = opp.x - me.puppet.x;
      const pDy = opp.y + toFixed(20) - me.puppet.y;
      const pDistPx = Math.trunc(fpAbs(pDx) / 1000);
      if (
        pDistPx < 74 &&
        fpAbs(pDy) < toFixed(50) &&
        (me.puppet.action === 'idle' || me.puppet.action === 'glide')
      ) {
        if (me.sp >= 2 && shortRoll < 45) {
          return pressFresh(ctx, InputBits.SKILL, InputBits.HEAVY);
        }
        return pressFresh(ctx, InputBits.LIGHT, InputBits.HEAVY);
      }

      let steerBits: FrameInput = InputBits.HEAVY;
      if (pDx > toFixed(24)) steerBits |= InputBits.RIGHT;
      else if (pDx < toFixed(-24)) steerBits |= InputBits.LEFT;
      if (pDy > toFixed(28)) steerBits |= InputBits.UP;
      else if (pDy < toFixed(-28)) steerBits |= InputBits.DOWN;
      return steerBits;
    }

    if (me.grounded && me.heavyHoldFrames > 0) {
      const projDanger = ctx.projThreat !== null && ctx.projThreat.eta <= 12;
      const wantChannel =
        me.puppet.active &&
        distPx >= 135 &&
        !ctx.oppThreatNear &&
        !projDanger &&
        macroRoll < 52;
      // Hold to reach PUPPET_HOLD_THRESHOLD_TICKS (10), or release immediately for Tap Weave Swap!
      return wantChannel ? InputBits.HEAVY : InputBits.NONE;
    }

    if (me.grounded && me.heavyHoldFrames < 0) {
      const projDanger = ctx.projThreat !== null && ctx.projThreat.eta <= 12;
      if (distPx >= 155 && !projDanger && macroRoll < 45) {
        return InputBits.HEAVY;
      }
      return InputBits.NONE;
    }
  }

  // 4. March 7th bow form 3-hit combo chaining (projectiles never set moveHasConnected).
  if (
    me.fighterId === 'march7' &&
    !me.evernightForm &&
    me.action === 'attack' &&
    ctx.facingOpp &&
    distPx < 420 &&
    absDy < toFixed(95)
  ) {
    if (me.currentMove === 'light_1' && me.actionFrame >= 11) {
      return pressFresh(ctx, InputBits.LIGHT);
    }
    if (me.currentMove === 'light_2' && me.actionFrame >= 12) {
      return pressFresh(ctx, InputBits.LIGHT);
    }
  }

  // 5. Melee combo chains on hit/block/puppet hit.
  if (me.action === 'attack' && (me.moveHasConnected || me.moveHasHitPuppet)) {
    const move = me.currentMove;
    if (move === 'light_1' && me.actionFrame >= 11) {
      return pressFresh(ctx, InputBits.LIGHT);
    }

    if (move === 'light_2') {
      // Wait for Dan Heng's overhead spin follow-through hitbox (f16..20) before cancelling!
      const minFrame = me.fighterId === 'danheng' ? 17 : 11;
      if (me.actionFrame >= minFrame) {
        if (me.energy >= 100 && (opp.hp <= 420 || shortRoll < 35)) {
          return pressFresh(ctx, InputBits.ULTIMATE);
        }
        return pressFresh(ctx, InputBits.LIGHT);
      }
    }

    if (move === 'light_3' && me.actionFrame >= 13) {
      if (me.energy >= 100) {
        return pressFresh(ctx, InputBits.ULTIMATE);
      }
      switch (me.fighterId) {
        case 'firefly':
          if (me.sp >= 1) return pressFresh(ctx, InputBits.SKILL);
          if (shortRoll < 50) return pressFresh(ctx, InputBits.UP, ctx.towardBit);
          return pressFresh(ctx, InputBits.HEAVY);
        case 'danheng':
          if (me.sp >= 1) return pressFresh(ctx, InputBits.SKILL);
          return pressFresh(ctx, InputBits.HEAVY);
        case 'aglaea':
          if (me.puppet?.active && me.sp >= 1) return pressFresh(ctx, InputBits.SKILL);
          if (!me.puppet?.active && me.sp >= 3 && shortRoll < 65) {
            return pressFresh(ctx, InputBits.SKILL);
          }
          break;
        case 'feiying':
          if (
            opp.sakuraMarkTimer > 0 &&
            opp.sakuraMarkOwner === player &&
            !opp.sakuraMarkAutoDetonate
          ) {
            return me.sp >= 1 && shortRoll < 50
              ? pressFresh(ctx, InputBits.SKILL)
              : pressFresh(ctx, InputBits.HEAVY);
          }
          if (me.sp >= 1) return pressFresh(ctx, InputBits.SKILL);
          return pressFresh(ctx, InputBits.HEAVY);
        case 'march7':
          if (me.evernightForm) {
            if (me.sp >= 1 && (opp.iceMarkTimer > 0 || me.memoria >= 40)) {
              return pressFresh(ctx, InputBits.HEAVY);
            }
            if (shortRoll < 55) return pressFresh(ctx, InputBits.UP, ctx.towardBit);
          }
          break;
      }
    }

    if (move === 'heavy') {
      const minHeavyCancel =
        me.fighterId === 'feiying' ? 22 : me.fighterId === 'firefly' ? 17 : 13;
      if (me.actionFrame >= minHeavyCancel) {
        if (me.energy >= 100) {
          return pressFresh(ctx, InputBits.ULTIMATE);
        }
        if (
          me.sp >= 1 &&
          (me.fighterId === 'firefly' ||
            me.fighterId === 'danheng' ||
            (me.fighterId === 'feiying' &&
              opp.sakuraMarkTimer > 0 &&
              opp.sakuraMarkOwner === player))
        ) {
          return pressFresh(ctx, InputBits.SKILL);
        }
        if (me.fighterId !== 'feiying' && me.fighterId !== 'march7' && shortRoll < 55) {
          return pressFresh(ctx, InputBits.UP, ctx.towardBit);
        }
      }
    }
  }

  // 6. Natural post-recovery light combo link window.
  if (
    me.grounded &&
    me.comboChainTimer > 0 &&
    me.comboChainNext !== null &&
    distPx < 95 &&
    ctx.facingOpp &&
    !ctx.oppUntargetable &&
    absDy < toFixed(52)
  ) {
    return pressFresh(ctx, InputBits.LIGHT);
  }

  // 7. Forward dash attack cancel.
  if (me.action === 'dash_f' && me.actionFrame >= 3) {
    if (
      me.grounded &&
      distPx < 86 &&
      ctx.facingOpp &&
      !ctx.oppUntargetable &&
      absDy < toFixed(52)
    ) {
      if (me.fighterId === 'march7' && !me.evernightForm) {
        return null;
      }
      if (ctx.oppVulnerable) {
        if (me.energy >= 100) return pressFresh(ctx, InputBits.ULTIMATE);
        if (me.sp >= 1) return pressFresh(ctx, InputBits.SKILL);
      }
      return pressFresh(ctx, InputBits.LIGHT);
    }
    if (!me.grounded && distPx < 95 && absDy < toFixed(60)) {
      if (me.fighterId !== 'march7' || me.evernightForm) {
        return pressFresh(ctx, InputBits.LIGHT);
      }
    }
  }

  // If already committed to a ground attack that isn't cancelling, let it finish cleanly.
  if (me.grounded && me.action === 'attack') {
    return InputBits.NONE;
  }

  // Prevent accidentally cancelling mid-dash away on frame 1-2.
  if ((me.action === 'dash_f' || me.action === 'dash_b') && me.actionFrame < 3 && me.grounded) {
    return InputBits.NONE;
  }

  return null;
}

function isDefensible(me: FighterState): boolean {
  if (!me.grounded) return false;
  return (
    me.action === 'idle' ||
    me.action === 'walk_f' ||
    me.action === 'walk_b' ||
    me.action === 'turn' ||
    me.action === 'crouch' ||
    me.action === 'guard' ||
    me.action === 'blockstun'
  );
}

function decideDefense(ctx: CpuCtx): FrameInput | null {
  const { me, opp, state, player, distPx, enemyMove } = ctx;
  if (!isDefensible(me)) return null;

  // 1. Incoming enemy projectile defense (Perfect Guard / Guard / Dash i-frame / Jump / Aglaea Swap).
  if (ctx.projThreat !== null) {
    const { proj, eta } = ctx.projThreat;
    const projRoll =
      mix32((proj.id * 4099) ^ (player * 997) ^ (state.roundNumber * 271)) % 100;

    if (me.fighterId === 'feiying') {
      if (projRoll < 46) {
        if (eta <= 2) return InputBits.DOWN;
        if (eta <= 7) {
          return me.action !== 'guard' && me.action !== 'blockstun'
            ? pressFresh(ctx, InputBits.DOWN)
            : InputBits.DOWN;
        }
        return null;
      }
      if (projRoll < 78) {
        return eta <= 12 ? InputBits.DOWN : null;
      }
      if (projRoll < 92) {
        return eta <= 4 ? pressFresh(ctx, InputBits.DASH, ctx.towardBit) : null;
      }
      if (!proj.homing && eta <= 15 && eta >= 5) {
        return pressFresh(ctx, InputBits.UP, ctx.towardBit);
      }
    } else if (
      me.fighterId === 'aglaea' &&
      me.puppet?.active &&
      me.puppet.action !== 'summon' &&
      fpAbs(me.puppet.x - proj.x) > toFixed(72) &&
      projRoll < 34 &&
      eta <= 6 &&
      me.heavyHoldFrames === 0
    ) {
      return InputBits.HEAVY; // 1-tick tap -> next tick releases for Weave Swap!
    } else {
      if (projRoll < 20) {
        if (eta <= 2) return InputBits.DOWN;
        if (eta <= 5) {
          return me.action !== 'guard' && me.action !== 'blockstun'
            ? pressFresh(ctx, InputBits.DOWN)
            : InputBits.DOWN;
        }
        return null;
      }
      if (projRoll < 60) {
        return eta <= 12 ? InputBits.DOWN : null;
      }
      if (projRoll < 80) {
        return eta <= 4
          ? pressFresh(
              ctx,
              InputBits.DASH,
              me.fighterId === 'march7' && !me.evernightForm ? ctx.awayBit : ctx.towardBit,
            )
          : null;
      }
      if (!proj.homing && eta <= 15 && eta >= 5) {
        return pressFresh(ctx, InputBits.UP, ctx.towardBit);
      }
    }
  }

  // 2. Opponent's active Garmentmaker attacking us.
  const oppPuppet = opp.puppet;
  if (
    oppPuppet?.active &&
    (oppPuppet.action === 'scissor' || oppPuppet.action === 'coop' || oppPuppet.action === 'ult') &&
    fpAbs(oppPuppet.x - me.x) < toFixed(108) &&
    fpAbs(oppPuppet.y - me.y) < toFixed(62)
  ) {
    const pRoll = mix32(((state.frame - oppPuppet.actionFrame) * 5381) ^ player) % 100;
    const parryChance = me.fighterId === 'feiying' ? 48 : 22;
    if (pRoll < parryChance) {
      if (oppPuppet.actionFrame >= 4 && oppPuppet.actionFrame <= 8) {
        return me.action !== 'guard' && me.action !== 'blockstun'
          ? pressFresh(ctx, InputBits.DOWN)
          : InputBits.DOWN;
      }
      return oppPuppet.actionFrame > 8 ? InputBits.DOWN : null;
    }
    if (pRoll < 72) {
      return InputBits.DOWN;
    }
    return pressFresh(ctx, InputBits.DASH, ctx.awayBit);
  }

  // 3. Opponent melee attack threat.
  if (ctx.oppThreatNear && enemyMove !== null) {
    const atkStart = state.frame - opp.actionFrame;
    const atkRoll =
      mix32((atkStart * 7919) ^ (player * 1013) ^ (state.roundNumber * 313)) % 100;
    const eta = enemyMove.activeStart - opp.actionFrame;

    // Aglaea Tap Weave Swap dodge.
    if (
      me.fighterId === 'aglaea' &&
      me.puppet?.active &&
      me.puppet.action !== 'summon' &&
      atkRoll < 32 &&
      eta <= 5 &&
      me.heavyHoldFrames === 0
    ) {
      return InputBits.HEAVY;
    }

    if (me.fighterId === 'feiying') {
      // Highest Foresight Parry Counter rate!
      if (atkRoll < 48) {
        if (eta > 5) return null;
        if (eta >= -1) {
          return me.action !== 'guard' && me.action !== 'blockstun'
            ? pressFresh(ctx, InputBits.DOWN)
            : InputBits.DOWN;
        }
        return InputBits.DOWN;
      }
      if (atkRoll < 72) {
        return eta <= 6 ? InputBits.DOWN : null;
      }
      if (atkRoll < 84 && eta <= 3) {
        return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
      }
      if (atkRoll < 92 && me.energy >= 100 && eta <= 4 && distPx < 145) {
        return attackFacing(ctx, InputBits.ULTIMATE);
      }
    } else {
      if (atkRoll < 20) {
        if (eta > 4) return null;
        if (eta >= -1) {
          return me.action !== 'guard' && me.action !== 'blockstun'
            ? pressFresh(ctx, InputBits.DOWN)
            : InputBits.DOWN;
        }
        return InputBits.DOWN;
      }
      if (atkRoll < 58) {
        return eta <= 7 ? InputBits.DOWN : null;
      }
      if (atkRoll < 72 && eta <= 3) {
        return pressFresh(
          ctx,
          InputBits.DASH,
          me.fighterId === 'march7' && !me.evernightForm ? ctx.awayBit : ctx.towardBit,
        );
      }
      if (atkRoll < 80 && me.energy >= 100 && eta <= 4 && distPx < 145) {
        return attackFacing(ctx, InputBits.ULTIMATE);
      }
    }
  }

  return null;
}

interface ClimbTarget {
  platId: string;
  x: number;
  y: number;
  width: number;
  landingX: number;
}

const MAX_CLIMB_STEP_Y = toFixed(222);

function steerTowardX(meX: number, targetX: number, deadzonePx = 14): FrameInput {
  if (targetX - meX > toFixed(deadzonePx)) return InputBits.RIGHT;
  if (meX - targetX > toFixed(deadzonePx)) return InputBits.LEFT;
  return InputBits.NONE;
}

function findClimbTarget(ctx: CpuCtx): ClimbTarget | null {
  const { me, opp, stage, state } = ctx;
  if (!stage || stage.platforms.length === 0) return null;

  const minPlatY = me.grounded
    ? me.y + toFixed(24)
    : Math.max(toFixed(40), me.y - toFixed(95));
  const maxPlatY = me.grounded
    ? Math.min(opp.y + toFixed(42), me.y + MAX_CLIMB_STEP_Y)
    : Math.min(
        opp.y + toFixed(42),
        me.y + (me.airJumpsRemaining > 0 ? toFixed(215) : toFixed(115)),
      );

  let best: ClimbTarget | null = null;
  let bestScore = Number.MAX_SAFE_INTEGER;

  for (const plat of stage.platforms) {
    if (plat.id === me.standingPlatformId) continue;
    const pos = getPlatformPositionAtFrame(plat, state.frame);
    if (pos.y < minPlatY || pos.y > maxPlatY) continue;
    if (
      !me.grounded &&
      me.vy <= 0 &&
      me.airJumpsRemaining === 0 &&
      pos.y > me.y + toFixed(4)
    ) {
      continue;
    }

    const margin = Math.min(toFixed(44), Math.trunc(plat.width / 3));
    const minDeckX = pos.x + margin;
    const maxDeckX = pos.x + plat.width - margin;
    const clampedMeX = me.x < minDeckX ? minDeckX : me.x > maxDeckX ? maxDeckX : me.x;
    const clampedOppX = opp.x < minDeckX ? minDeckX : opp.x > maxDeckX ? maxDeckX : opp.x;
    if (!me.grounded && me.airJumpsRemaining === 0 && fpAbs(clampedMeX - me.x) > toFixed(150)) {
      continue;
    }
    const landingX = me.x >= minDeckX && me.x <= maxDeckX ? clampedOppX : clampedMeX;

    const horizDistMe = fpAbs(landingX - me.x);
    const horizDistOpp = fpAbs(clampedOppX - opp.x);
    const heightRemain = fpAbs(opp.y - pos.y);
    let score =
      horizDistMe +
      Math.trunc((horizDistOpp * 7) / 10) +
      Math.trunc((heightRemain * 11) / 10);

    if (
      !me.grounded &&
      me.airJumpsRemaining === 0 &&
      me.x >= pos.x &&
      me.x <= pos.x + plat.width &&
      me.y >= pos.y - toFixed(4) &&
      me.y <= pos.y + toFixed(95)
    ) {
      score -= toFixed(260);
    }

    if (score < bestScore) {
      bestScore = score;
      best = {
        platId: plat.id,
        x: pos.x,
        y: pos.y,
        width: plat.width,
        landingX,
      };
    }
  }

  return best;
}

function decideAirAndPlatform(ctx: CpuCtx): FrameInput | null {
  const { me, opp, stage, state, distPx, dyPx, absDy, shortRoll } = ctx;
  const isBowZoner = me.fighterId === 'march7' && !me.evernightForm;
  const climbTarget =
    dyPx > 28 || (!me.grounded && opp.y > me.y - toFixed(10))
      ? findClimbTarget(ctx)
      : null;

  // 0. Jump Squat: ALWAYS hold UP continuously through all takeoff ticks so variable-jump cut never slashes vy!
  if (me.action === 'jump_squat') {
    const horizDir =
      climbTarget !== null
        ? steerTowardX(me.x, climbTarget.landingX, 18)
        : isBowZoner && distPx < 130 && !ctx.nearBackCorner
          ? ctx.awayBit
          : ctx.towardBit;
    return InputBits.UP | horizDir;
  }

  // 1. Airborne decisions with full held-jump & apex double-jump platform climbing.
  if (!me.grounded) {
    if (me.action === 'attack') {
      if (isBowZoner) {
        return distPx < 175 ? ctx.awayBit : InputBits.NONE;
      }
      return ctx.towardBit;
    }

    const targetY = climbTarget
      ? climbTarget.y + toFixed(16)
      : opp.y > me.y + toFixed(20)
        ? opp.y + toFixed(16)
        : 0;
    const needClimbHeight = targetY > 0 && me.y < targetY;
    const overClimbDeck =
      climbTarget !== null &&
      me.x >= climbTarget.x + toFixed(14) &&
      me.x <= climbTarget.x + climbTarget.width - toFixed(14);

    let airSteer =
      climbTarget !== null
        ? steerTowardX(me.x, climbTarget.landingX, overClimbDeck ? 22 : 12)
        : isBowZoner
          ? distPx < 120
            ? ctx.awayBit
            : ctx.towardBit
          : ctx.towardBit;

    // Edge-braking while descending over a climb target deck so momentum doesn't carry us off the far cliff.
    if (climbTarget !== null && me.vy <= toFixed(2.0) && me.y >= climbTarget.y - toFixed(8)) {
      if (me.vx > toFixed(1.5) && me.x >= climbTarget.x + climbTarget.width - toFixed(48)) {
        airSteer = InputBits.LEFT;
      } else if (me.vx < toFixed(-1.5) && me.x <= climbTarget.x + toFixed(48)) {
        airSteer = InputBits.RIGHT;
      }
    }

    // A. Hold UP while rising so variable-jump cut NEVER slashes ascent velocity!
    const holdForProjectile = ctx.projThreat !== null && me.vy > VARIABLE_JUMP_CUT_MIN_VY;
    const holdForNormalArc =
      me.vy > VARIABLE_JUMP_CUT_MIN_VY && me.actionFrame < 12 && !(distPx < 85 && dyPx <= 12);
    const holdForClimb = needClimbHeight && me.vy > toFixed(3.6);
    if (holdForClimb || holdForProjectile || holdForNormalArc) {
      return InputBits.UP | airSteer;
    }

    // B. Apex double-jump (vy <= 2.8 < VARIABLE_JUMP_CUT_MIN_VY = 4.4 => zero velocity cut on 1-tick release!).
    if (needClimbHeight && me.airJumpsRemaining > 0 && me.vy <= toFixed(2.8)) {
      return pressFresh(ctx, InputBits.UP, airSteer);
    }

    // C. Air-dash onto platform deck when vertically high enough but horizontally short (within air-dash range).
    const distToLandingX = climbTarget ? fpAbs(climbTarget.landingX - me.x) : 0;
    if (
      climbTarget !== null &&
      !overClimbDeck &&
      me.y >= climbTarget.y - toFixed(10) &&
      distToLandingX > toFixed(36) &&
      distToLandingX <= toFixed(140) &&
      me.airDashesRemaining > 0 &&
      me.vy < toFixed(2.5)
    ) {
      return pressFresh(ctx, InputBits.DASH, airSteer);
    }

    // D. Air Ultimate / Air Attacks / Approach Air-Dash.
    if (
      me.energy >= 100 &&
      distPx < 130 &&
      absDy < toFixed(75) &&
      !ctx.oppUntargetable &&
      shortRoll < 40
    ) {
      return pressFresh(ctx, InputBits.ULTIMATE);
    }

    if (isBowZoner) {
      if (
        !needClimbHeight &&
        ctx.facingOpp &&
        distPx < 220 &&
        dyPx < 20 &&
        dyPx > -130 &&
        !ctx.oppUntargetable
      ) {
        return pressFresh(ctx, InputBits.LIGHT, ctx.awayBit);
      }
      return airSteer;
    }

    if (
      !(needClimbHeight && me.vy > 0) &&
      distPx < 98 &&
      dyPx < 36 &&
      dyPx > -105 &&
      !ctx.oppUntargetable
    ) {
      return pressFresh(ctx, InputBits.LIGHT, ctx.towardBit);
    }
    if (
      climbTarget === null &&
      !needClimbHeight &&
      distPx > 125 &&
      distPx < 260 &&
      absDy < toFixed(55) &&
      me.airDashesRemaining > 0 &&
      me.vy < toFixed(3.5)
    ) {
      return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
    }
    return airSteer;
  }

  // 2. Grounded platform climb (opponent is elevated above us).
  if (dyPx > 46) {
    if (isBowZoner && distPx > 140 && distPx < 320 && dyPx < 110) {
      return null;
    }

    if (climbTarget !== null) {
      const horizToTarget = fpAbs(climbTarget.landingX - me.x);
      const toTargetBit = steerTowardX(me.x, climbTarget.landingX, 14);

      const curPlat =
        me.standingPlatformId && stage
          ? stage.platforms.find((p) => p.id === me.standingPlatformId)
          : undefined;
      let nearEdgeTowardTarget = false;
      if (curPlat) {
        const curPos = getPlatformPositionAtFrame(curPlat, state.frame);
        nearEdgeTowardTarget =
          (toTargetBit === InputBits.RIGHT && me.x >= curPos.x + curPlat.width - toFixed(34)) ||
          (toTargetBit === InputBits.LEFT && me.x <= curPos.x + toFixed(34));
      }

      if (
        horizToTarget <= toFixed(130) ||
        (nearEdgeTowardTarget && horizToTarget <= toFixed(210))
      ) {
        return pressFresh(ctx, InputBits.UP, toTargetBit);
      }

      return horizToTarget > toFixed(200) && me.standingPlatformId === null
        ? pressFresh(ctx, InputBits.DASH, toTargetBit)
        : toTargetBit;
    }

    if (distPx < 170) {
      return pressFresh(ctx, InputBits.UP, ctx.towardBit);
    }
    return ctx.towardBit;
  }

  // 3. Grounded platform drop-through (we stand above opponent).
  if (dyPx < -54 && me.standingPlatformId !== null) {
    if (isBowZoner && distPx > 120) return null;
    if (me.fighterId === 'aglaea' && me.puppet?.active && distPx > 130) return null;
    if (distPx < 190) {
      return pressFresh(ctx, InputBits.DASH, InputBits.DOWN);
    }
    return ctx.towardBit;
  }

  // 4. Anti-air reaction (opponent is airborne & descending near us).
  if (
    !opp.grounded &&
    me.grounded &&
    distPx < 115 &&
    dyPx > 24 &&
    dyPx < 115 &&
    opp.vy < toFixed(1.5) &&
    !ctx.oppUntargetable
  ) {
    if (me.energy >= 100 && shortRoll < 35) {
      return attackFacing(ctx, InputBits.ULTIMATE);
    }
    if (shortRoll < 45) {
      return pressFresh(ctx, InputBits.UP, ctx.towardBit);
    }
    if (shortRoll < 75) {
      return isBowZoner
        ? pressFresh(ctx, InputBits.DASH, ctx.awayBit)
        : attackFacing(ctx, InputBits.LIGHT);
    }
    return !ctx.nearBackCorner ? pressFresh(ctx, InputBits.DASH, ctx.awayBit) : null;
  }

  return null;
}

function decideWakeupRespect(ctx: CpuCtx): FrameInput | null {
  const { me, opp, distPx } = ctx;
  const oppProtected =
    opp.invincibleFrames > 3 ||
    opp.action === 'wakeup' ||
    (opp.action === 'knockdown' && opp.stunFrames > 14);
  if (!oppProtected || !me.grounded) return null;

  if (me.fighterId === 'firefly' && distPx >= 60 && distPx <= 155) {
    return attackFacing(ctx, InputBits.HEAVY); // Meaty charged thrust setup!
  }
  if (me.fighterId === 'aglaea' && !me.puppet?.active && me.sp >= 3) {
    return attackFacing(ctx, InputBits.SKILL); // Free Garmentmaker summon during knockdown!
  }
  if (me.fighterId === 'march7' && !me.evernightForm) {
    if (
      me.formSwitchCooldown === 0 &&
      me.sp >= 2 &&
      (opp.iceMarkTimer > 0 || me.memoria >= 50)
    ) {
      return attackFacing(ctx, InputBits.SKILL);
    }
    if (distPx < 170 && !ctx.nearBackCorner) return ctx.awayBit;
    if (distPx > 260) return ctx.towardBit;
    return ctx.facingOpp ? InputBits.NONE : ctx.towardBit;
  }

  if (distPx < 75 && !ctx.nearBackCorner) return ctx.awayBit;
  if (distPx > 110) return ctx.towardBit;
  return ctx.facingOpp ? InputBits.NONE : ctx.towardBit;
}

function decidePuppetTargetNeutral(ctx: CpuCtx): FrameInput | null {
  const { me, opp, distPx, shortRoll } = ctx;
  if (me.fighterId === 'march7' && !me.evernightForm) return null;
  const oppPuppet = opp.puppet;
  if (!oppPuppet?.active || oppPuppet.hp <= 0) return null;
  if (distPx <= 135) return null;

  const pDistPx = Math.trunc(fpAbs(oppPuppet.x - me.x) / 1000);
  const pDyPx = Math.trunc(fpAbs(oppPuppet.y - me.y) / 1000);
  if (pDistPx < 78 && pDyPx < 56 && shortRoll < 45) {
    const facePuppet: 1 | -1 = oppPuppet.x >= me.x ? 1 : -1;
    if (me.facing !== facePuppet && me.grounded) {
      return facePuppet === 1 ? InputBits.RIGHT : InputBits.LEFT;
    }
    return pressFresh(ctx, InputBits.LIGHT);
  }
  return null;
}

function decideFirefly(ctx: CpuCtx): FrameInput {
  const { me, opp, distPx, macroRoll, shortRoll } = ctx;

  if (me.energy >= 100 && me.enhancedFrames === 0 && distPx < 145) {
    return attackFacing(ctx, InputBits.ULTIMATE);
  }

  if (ctx.oppVulnerable) {
    if (distPx < 145 && me.energy >= 100) return attackFacing(ctx, InputBits.ULTIMATE);
    if (distPx < 130 && me.enhancedFrames > 0 && me.sp >= 1) {
      return attackFacing(ctx, InputBits.SKILL);
    }
    if (distPx < 125 && opp.action === 'weakness_broken') {
      return attackFacing(ctx, InputBits.HEAVY);
    }
    if (distPx < 95) return attackFacing(ctx, InputBits.LIGHT);
    return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
  }

  if (me.enhancedFrames > 0) {
    if (distPx >= 105 && distPx <= 265 && me.sp >= 1 && shortRoll < 62) {
      return attackFacing(ctx, InputBits.SKILL); // Blazing sword wave!
    }
    if (distPx < 86) {
      if (shortRoll < 70) return attackFacing(ctx, InputBits.LIGHT);
      if (shortRoll < 90 && me.sp >= 1) return attackFacing(ctx, InputBits.SKILL);
      return attackFacing(ctx, InputBits.HEAVY);
    }
    if (shortRoll < 68) return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
    return ctx.towardBit;
  }

  if (distPx < 82) {
    if (shortRoll < 62) return attackFacing(ctx, InputBits.LIGHT);
    if (shortRoll < 84 && (me.sp >= 2 || opp.toughness <= 40) && me.sp >= 1) {
      return attackFacing(ctx, InputBits.SKILL);
    }
    return attackFacing(ctx, InputBits.HEAVY);
  }

  if (distPx < 168) {
    if (macroRoll < 28 && opp.action !== 'attack') {
      return attackFacing(ctx, InputBits.HEAVY); // Charged thrust trap!
    }
    if (me.sp >= 2 && distPx < 120 && shortRoll < 38) {
      return attackFacing(ctx, InputBits.SKILL);
    }
    if (macroRoll < 68) return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
    if (macroRoll < 82) return pressFresh(ctx, InputBits.UP, ctx.towardBit);
    return ctx.towardBit;
  }

  if (shortRoll < 55) return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
  return ctx.towardBit;
}

function decideDanHeng(ctx: CpuCtx): FrameInput {
  const { me, opp, distPx, macroRoll, shortRoll } = ctx;

  if (ctx.oppVulnerable) {
    if (distPx < 175 && me.energy >= 100) return attackFacing(ctx, InputBits.ULTIMATE);
    if (distPx >= 75 && distPx < 135) return attackFacing(ctx, InputBits.HEAVY);
    if (distPx < 95) return attackFacing(ctx, InputBits.LIGHT);
    if (distPx < 250 && me.sp >= 1) return attackFacing(ctx, InputBits.SKILL);
    return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
  }

  if (distPx < 55) {
    if (shortRoll >= 75 && !ctx.nearBackCorner) {
      return pressFresh(ctx, InputBits.DASH, ctx.awayBit);
    }
    return attackFacing(ctx, InputBits.LIGHT);
  }

  if (distPx <= 118) {
    if (me.energy >= 100 && shortRoll < 28) return attackFacing(ctx, InputBits.ULTIMATE);
    if (distPx <= 88) {
      if (shortRoll < 68) return attackFacing(ctx, InputBits.LIGHT);
      if (shortRoll < 86 && me.sp >= 2) return attackFacing(ctx, InputBits.SKILL);
      return attackFacing(ctx, InputBits.HEAVY);
    }
    if (shortRoll < 42) return attackFacing(ctx, InputBits.HEAVY);
    if (shortRoll < 72 && me.sp >= 1) return attackFacing(ctx, InputBits.SKILL);
    return macroRoll < 55 ? pressFresh(ctx, InputBits.DASH, ctx.towardBit) : ctx.towardBit;
  }

  if (distPx < 270) {
    if (me.sp >= 1 && (me.sp >= 2 || opp.toughness <= 35) && shortRoll < 48) {
      return attackFacing(ctx, InputBits.SKILL); // Wind blade poke!
    }
    if (macroRoll < 55) return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
    if (macroRoll < 85) return ctx.towardBit;
    return pressFresh(ctx, InputBits.UP, ctx.towardBit);
  }

  if (shortRoll < 55) return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
  return ctx.towardBit;
}

function decideAglaea(ctx: CpuCtx): FrameInput {
  const { me, opp, distPx, macroRoll, shortRoll } = ctx;
  const hasPuppet = Boolean(me.puppet?.active && me.puppet.hp > 0);

  // Case 1: No Garmentmaker on field -> summon via 0-SP Ultimate or 3-SP Skill.
  if (!hasPuppet) {
    if (me.energy >= 100 && distPx < 170) {
      return attackFacing(ctx, InputBits.ULTIMATE);
    }
    if (me.sp >= 3) {
      if (distPx >= 95 || ctx.oppVulnerable) {
        return attackFacing(ctx, InputBits.SKILL);
      }
      if (!ctx.nearBackCorner) {
        return pressFresh(ctx, InputBits.DASH, ctx.awayBit);
      }
      return attackFacing(ctx, InputBits.LIGHT);
    }
    if (distPx < 86) return attackFacing(ctx, InputBits.LIGHT);
    if (distPx < 170 && shortRoll < 55) return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
    return ctx.towardBit;
  }

  // Case 2: Garmentmaker is active -> pincer, swap-pierce, co-op slash & channeling.
  const puppet = me.puppet!;
  const oppBetween =
    ((opp.x > me.x && opp.x < puppet.x) || (opp.x < me.x && opp.x > puppet.x)) &&
    fpAbs(opp.y - me.y) < toFixed(56) &&
    fpAbs(puppet.y - opp.y) < toFixed(68);
  if (oppBetween && puppet.action !== 'summon' && me.heavyHoldFrames === 0 && shortRoll < 48) {
    return InputBits.HEAVY; // 1-tick tap -> next tick releases for piercing Weave Swap!
  }

  if (me.energy >= 100 && me.enhancedFrames === 0 && distPx < 155) {
    return attackFacing(ctx, InputBits.ULTIMATE);
  }

  if (me.enhancedFrames > 0) {
    if (distPx < 88) return attackFacing(ctx, InputBits.LIGHT);
    if (shortRoll < 65) return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
    return ctx.towardBit;
  }

  if (
    me.sp >= 1 &&
    fpAbs(puppet.x - opp.x) < toFixed(145) &&
    fpAbs(puppet.y - opp.y) < toFixed(62) &&
    (puppet.action === 'idle' || puppet.action === 'glide') &&
    (ctx.oppVulnerable || shortRoll < 42)
  ) {
    return attackFacing(ctx, InputBits.SKILL); // Co-op Dash-Slash!
  }

  if (
    distPx >= 145 &&
    !ctx.oppThreatNear &&
    puppet.action !== 'summon' &&
    macroRoll < 48
  ) {
    return InputBits.HEAVY; // Begin hold -> enters puppet_hold at tick 10!
  }

  if (distPx < 86) {
    if (shortRoll < 75 || me.sp < 1) return attackFacing(ctx, InputBits.LIGHT);
    return attackFacing(ctx, InputBits.SKILL);
  }

  if (shortRoll < 52) return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
  return ctx.towardBit;
}

function decideFeiying(ctx: CpuCtx): FrameInput {
  const { me, opp, player, distPx, shortRoll } = ctx;
  const oppMarked =
    opp.sakuraMarkTimer > 0 && opp.sakuraMarkOwner === player && !opp.sakuraMarkAutoDetonate;

  if (me.energy >= 100 && distPx < 150 && (ctx.oppVulnerable || oppMarked || shortRoll < 32)) {
    return attackFacing(ctx, InputBits.ULTIMATE);
  }

  if (oppMarked) {
    if (distPx < 135) {
      if (me.sp >= 1 && shortRoll < 52) return attackFacing(ctx, InputBits.SKILL);
      return attackFacing(ctx, InputBits.HEAVY);
    }
    return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
  }

  if (ctx.oppVulnerable) {
    if (distPx < 130 && me.sp >= 1) return attackFacing(ctx, InputBits.SKILL);
    if (distPx < 135) return attackFacing(ctx, InputBits.HEAVY);
    return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
  }

  if (distPx < 82) {
    if (shortRoll < 58) return attackFacing(ctx, InputBits.LIGHT);
    if (shortRoll < 82 && me.sp >= 1) return attackFacing(ctx, InputBits.SKILL);
    return attackFacing(ctx, InputBits.HEAVY);
  }

  if (distPx < 165) {
    if (me.sp >= 1 && shortRoll < 34) return attackFacing(ctx, InputBits.SKILL);
    if (shortRoll < 56) return attackFacing(ctx, InputBits.HEAVY);
    if (shortRoll < 86) return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
    return pressFresh(ctx, InputBits.UP, ctx.towardBit);
  }

  if (shortRoll < 65) return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
  return ctx.towardBit;
}

function decideMarch7(ctx: CpuCtx): FrameInput {
  const { me, opp, player, distPx, shortRoll } = ctx;
  const oppIceMarked = opp.iceMarkTimer > 0 && opp.iceMarkOwner === player;

  if (
    me.energy >= 100 &&
    (distPx < 165 || oppIceMarked || me.toughness < 35 || ctx.oppVulnerable)
  ) {
    return attackFacing(ctx, InputBits.ULTIMATE);
  }

  // Form A: March 7th (ranged ice bow zoner & SP/Memoria builder).
  if (!me.evernightForm) {
    if (me.formSwitchCooldown === 0 && me.sp >= 2) {
      const readyToSwitch =
        (oppIceMarked && me.sp >= 3) ||
        (oppIceMarked && me.memoria >= 40 && distPx < 170) ||
        (me.memoria >= 80 && distPx < 155) ||
        (ctx.oppVulnerable && distPx < 175);
      if (readyToSwitch) {
        return attackFacing(ctx, InputBits.SKILL);
      }
    }

    if (distPx < 118) {
      if (!ctx.nearBackCorner) {
        if (shortRoll < 48) return pressFresh(ctx, InputBits.DASH, ctx.awayBit);
        if (shortRoll < 74) return pressFresh(ctx, InputBits.UP, ctx.awayBit);
        return attackFacing(ctx, InputBits.LIGHT);
      }
      if (shortRoll < 55) return pressFresh(ctx, InputBits.UP, ctx.towardBit);
      return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
    }

    if (distPx <= 345) {
      if (!oppIceMarked && (ctx.oppVulnerable || shortRoll < 42)) {
        return attackFacing(ctx, InputBits.HEAVY); // Plants 「冰封留影」 + +28 Memoria!
      }
      if (shortRoll < 84) {
        return attackFacing(ctx, InputBits.LIGHT); // Chains bow volley -> +1 SP!
      }
      if (distPx < 185 && !ctx.nearBackCorner) return ctx.awayBit;
      return ctx.towardBit;
    }

    if (shortRoll < 55) return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
    return ctx.towardBit;
  }

  // Form B: Evernight (high-speed parasol rushdown & homing Memory Jellyfish burst).
  if (me.formSwitchCooldown === 0) {
    if (
      (me.memoria < 30 && me.sp === 0 && distPx > 140) ||
      (me.memoria < 20 && !oppIceMarked && distPx > 225)
    ) {
      return attackFacing(ctx, InputBits.SKILL); // 0-SP backhop reset to bow form!
    }
  }

  if (me.sp >= 1) {
    const wantJellyfish =
      (oppIceMarked && (me.memoria >= 40 || distPx < 195)) ||
      (me.memoria >= 40 && distPx >= 115 && distPx <= 390 && shortRoll < 52) ||
      (ctx.oppVulnerable && distPx >= 95 && distPx <= 260);
    if (wantJellyfish) {
      return attackFacing(ctx, InputBits.HEAVY);
    }
  }

  if (distPx < 92) {
    if (shortRoll < 76 || me.sp < 1 || (!oppIceMarked && me.memoria < 40)) {
      return attackFacing(ctx, InputBits.LIGHT);
    }
    return attackFacing(ctx, InputBits.HEAVY);
  }

  if (shortRoll < 62) return pressFresh(ctx, InputBits.DASH, ctx.towardBit);
  if (shortRoll < 82) return pressFresh(ctx, InputBits.UP, ctx.towardBit);
  return ctx.towardBit;
}

function decideCharacterNeutral(ctx: CpuCtx): FrameInput {
  switch (ctx.me.fighterId) {
    case 'firefly':
      return decideFirefly(ctx);
    case 'danheng':
      return decideDanHeng(ctx);
    case 'aglaea':
      return decideAglaea(ctx);
    case 'feiying':
      return decideFeiying(ctx);
    case 'march7':
      return decideMarch7(ctx);
    default:
      return ctx.distPx < 86 ? attackFacing(ctx, InputBits.LIGHT) : ctx.towardBit;
  }
}

export function computeCpuInput(
  state: GameState,
  player: PlayerIndex,
  stage?: StageDef,
): FrameInput {
  if (state.phase !== 'fighting') return InputBits.NONE;

  const ctx = buildContext(state, player, stage);
  const { me, opp, distPx } = ctx;

  // Super Flash freeze-frame preparation.
  if (state.superFlashFrames > 0) {
    if (state.superFlashOwner !== player && me.grounded && distPx < 260) {
      if (me.fighterId === 'feiying' && state.superFlashFrames > 1) {
        return InputBits.NONE; // Keep DOWN fresh to parry right after flash!
      }
      return InputBits.DOWN;
    }
    return InputBits.NONE;
  }

  // Unactionable states.
  if (me.action === 'ko' || me.action === 'victory' || me.action === 'wakeup') {
    return InputBits.NONE;
  }
  if (me.action === 'knockdown') {
    if (me.toughness > 0 && me.grounded && me.actionFrame >= 10) {
      const techRoll = mix32(((state.frame - me.actionFrame) * 3571) ^ player) % 100;
      if (techRoll < 78) return pressFresh(ctx, InputBits.DASH);
    }
    return InputBits.NONE;
  }
  if (me.action === 'hitstun' || me.action === 'weakness_broken') {
    return InputBits.NONE;
  }

  // Hold guard through blockstun when attack/projectile pressure continues.
  if (me.action === 'blockstun') {
    if (
      opp.action === 'attack' ||
      (ctx.projThreat !== null && ctx.projThreat.distPx < 95)
    ) {
      return InputBits.DOWN;
    }
    return InputBits.NONE;
  }

  // Hitstop freeze-frame: maintain intentional holds & buffer combo continuations.
  if (state.hitstopFrames > 0) {
    if (me.action === 'puppet_hold') return InputBits.HEAVY;
    if (me.fighterId === 'firefly' && me.action === 'attack' && me.currentMove === 'heavy') {
      return InputBits.HEAVY;
    }
    if (me.action === 'guard') return InputBits.DOWN;
    if (me.action === 'attack' && (me.moveHasConnected || me.moveHasHitPuppet)) {
      const cont = decideActiveContinuation(ctx);
      if (cont !== null) return cont;
    }
    return InputBits.NONE;
  }

  // Active move continuation & combo chaining.
  const continuation = decideActiveContinuation(ctx);
  if (continuation !== null) return continuation;

  // Defensive reactions (Perfect Guard / Parry Counter / Dash i-frames / Jump / Weave Swap).
  const defense = decideDefense(ctx);
  if (defense !== null) return defense;

  // Airborne & platform traversal + anti-air checks.
  const airPlat = decideAirAndPlatform(ctx);
  if (airPlat !== null) return airPlat;

  // Respect opponent invincibility / knockdown wakeup frames.
  const wakeupWait = decideWakeupRespect(ctx);
  if (wakeupWait !== null) return wakeupWait;

  // Opportunistic strike against opponent's Garmentmaker when safe.
  const puppetTarget = decidePuppetTargetNeutral(ctx);
  if (puppetTarget !== null) return puppetTarget;

  // Character-specific tactical neutral game.
  return decideCharacterNeutral(ctx);
}
