import {
  aabbIntersects,
  aabbOverlapCenter,
  fpAbs,
  fpClamp,
  fpMul,
  fpSign,
  toFixed,
} from '../math/fixed';
import { nextUint32 } from '../math/prng';
import type { ElementType, FighterDef, MoveDef, MoveId } from '../types/fighter';
import { type FrameInput, hasInput, InputBits, sanitizeInput } from '../types/input';
import {
  getPlatformDeltaX,
  getPlatformPositionAtFrame,
  getStageGroundY,
  type PlatformDef,
  type StageDef,
} from '../types/stage';
import type { FighterState, GameState, PlayerIndex, ProjectileState, SimEvent } from '../types/state';
import {
  getActiveHitboxWindows,
  getFighterHurtbox,
  getFighterMoveDef,
  getProjectileHitbox,
  getPuppetHurtbox,
  getStageMaxX,
  getStageMinX,
  resolvePushboxes,
} from './collision';
import {
  AIR_DASH_DURATION,
  AIR_FRICTION,
  animFrames,
  COMBO_CHAIN_GRACE_FRAMES,
  COMBO_SCALING_MIN_PCT,
  COMBO_SCALING_STEP_PCT,
  COYOTE_TIME_FRAMES,
  DASH_INVINCIBLE_FRAMES,
  DROP_THROUGH_FRAMES,
  GROUND_FRICTION,
  JUMP_SQUAT_FRAMES,
  KNOCKDOWN_FRAMES,
  KO_SLOWMO_FRAMES,
  MAX_AIR_DASHES,
  MAX_AIR_JUMPS,
  MAX_ENERGY,
  MAX_MEMORIA,
  MAX_SP,
  PERFECT_GUARD_ENERGY_GAIN,
  PERFECT_GUARD_HITSTOP,
  PERFECT_GUARD_SP_GAIN,
  ROUND_OVER_FRAMES,
  ROUNDS_TO_WIN,
  STAGE_HEIGHT,
  STARTING_SP,
  TOUGHNESS_REGEN_DELAY,
  TOUGHNESS_REGEN_INTERVAL,
  TRAINING_RECOVERY_IDLE_FRAMES,
  TURN_DURATION_FRAMES,
  VARIABLE_JUMP_CUT_MIN_VY,
  VARIABLE_JUMP_CUT_MULT,
  WAKEUP_FRAMES,
  WAKEUP_INVINCIBLE_FRAMES,
  WEAKNESS_BREAK_BONUS_HP_PCT,
  WEAKNESS_BREAK_HITSTOP,
} from './constants';
import {
  consumeBufferedMove,
  detectDoubleTapDown,
  detectDoubleTapHorizontal,
  getLatestInput,
  isJustPressed,
  pushInputHistory,
  updateInputBuffers,
} from './inputBuffer';
import { resetRoundState } from './stateFactory';

interface PendingHit {
  attackerIdx: PlayerIndex;
  defenderIdx: PlayerIndex;
  x: number;
  y: number;
  damage: number;
  chipDamage: number;
  toughnessDamage: number;
  guardToughnessDamage: number;
  hitstun: number;
  blockstun: number;
  hitstop: number;
  knockbackX: number;
  knockbackY: number;
  causesKnockdown: boolean;
  spGainOnConnect: number;
  energyGainOnHit: number;
  energyGainOnBlock: number;
  attackerRemainingFrames: number;
  heavy: boolean;
  element: ElementType;
  sourceMoveId?: MoveId;
  sourceProjectileId?: number;
  /** True when an earlier hitGroup of this same move already connected against the fighter. */
  isFollowUpHitInMove?: boolean;
  plantsIceMark?: boolean;
  detonatesIceMark?: boolean;
  memoriaGainOnHit?: number;
  spGainOnHit?: number;
  sourceVolleyId?: number;
}

const PLATFORM_FOOT_MARGIN = toFixed(10);
const AIR_DRIFT_ACCEL = toFixed(0.36);
const AIR_ATTACK_DRIFT_ACCEL = toFixed(0.52);
const EMPTY_PLATFORMS: readonly PlatformDef[] = [];

/** Deterministic Puppet-Master (Aglaea + Garmentmaker) tuning constants. */
const PUPPET_MAX_HP = 500;
const PUPPET_SUMMON_SP_COST = 3; // Summoning Garmentmaker costs 3 SP
const PUPPET_COMMAND_SP_COST = 1; // Commanding active Garmentmaker to attack costs 1 SP
const PUPPET_HOLD_THRESHOLD_TICKS = 10; // >= 10 ticks hold -> Puppet Channeling; release < 10 -> Tap Swap!
const PUPPET_MAX_RADIUS = toFixed(320); // 2D Euclidean absolute distance radius from Aglaea
const PUPPET_MIN_Y = toFixed(14);
const PUPPET_CEILING_MARGIN_PX = 48;
const PUPPET_GLIDE_SPEED = toFixed(5.4);
const PUPPET_COOP_DASH_SPEED = toFixed(6.8);
const PUPPET_SUMMON_FRAMES = animFrames(4); // 20 ticks
const PUPPET_SCISSOR_FRAMES = animFrames(5); // 25 ticks
const PUPPET_COOP_FRAMES = animFrames(5); // 25 ticks
const PUPPET_ULT_FRAMES = animFrames(6); // 30 ticks

function getMoveSpCost(fighter: FighterState, move: MoveDef): number {
  if (move.id === 'skill' && fighter.puppet && !fighter.puppet.active) {
    return PUPPET_SUMMON_SP_COST;
  }
  return move.spCost;
}

function getPuppetCeilingY(stage?: StageDef): number {
  const topPx = stage ? stage.floorImageY : STAGE_HEIGHT;
  return toFixed(Math.max(180, topPx - PUPPET_CEILING_MARGIN_PX));
}

function summonPuppetNearFighter(
  fighter: FighterState,
  offsetPx = 70,
  stage?: StageDef,
): void {
  const puppet = fighter.puppet;
  if (!puppet) return;
  const minX = getStageMinX(stage);
  const maxX = getStageMaxX(stage);
  puppet.active = true;
  puppet.hp = PUPPET_MAX_HP;
  puppet.maxHp = PUPPET_MAX_HP;
  puppet.hitFlashFrames = 0;
  puppet.x = fpClamp(fighter.x + fighter.facing * toFixed(offsetPx), minX, maxX);
  const groundY = getStageGroundY(stage, puppet.x);
  puppet.y = fpClamp(
    Math.max(groundY + PUPPET_MIN_Y, fighter.y + toFixed(18)),
    groundY + PUPPET_MIN_Y,
    getPuppetCeilingY(stage),
  );
  puppet.vx = 0;
  puppet.vy = 0;
  puppet.facing = fighter.facing;
  puppet.action = 'summon';
  puppet.actionFrame = 0;
  puppet.hasHitCurrentAction = false;
  puppet.pendingCoopDelay = 0;
}

function scheduleSupremeStanceCoop(fighter: FighterState, opponent: FighterState): void {
  const puppet = fighter.puppet;
  if (!puppet || fighter.enhancedFrames <= 0) return;
  // Supreme Stance co-op only fires while Garmentmaker is alive on the field (in place, no teleport).
  if (!puppet.active || puppet.hp <= 0) return;
  if (puppet.action === 'ult' || puppet.action === 'scissor' || puppet.action === 'summon') return;
  if (puppet.action === 'coop' && !puppet.hasHitCurrentAction && puppet.actionFrame < 16) return;
  puppet.vx = 0;
  puppet.vy = 0;
  puppet.facing = (opponent.x >= puppet.x ? 1 : -1) as 1 | -1;
  puppet.action = 'idle';
  puppet.actionFrame = 0;
  puppet.hasHitCurrentAction = false;
  puppet.pendingCoopDelay = 6; // 100ms rhythmic master-and-puppet attack delay without teleporting!
}

function triggerPuppetSwap(
  state: GameState,
  fighter: FighterState,
  opponent: FighterState,
  def: FighterDef,
  defs: readonly [FighterDef, FighterDef],
  stage: StageDef | undefined,
  events: SimEvent[],
): void {
  const puppet = fighter.puppet;
  if (!puppet || !puppet.active) return;

  const oldFx = fighter.x;
  const oldFy = fighter.y;
  const oldPx = puppet.x;
  const oldPy = puppet.y;

  // Record flashing golden swap chord endpoints!
  puppet.swapFromX = oldFx;
  puppet.swapFromY = oldFy + toFixed(42);
  puppet.swapToX = oldPx;
  puppet.swapToY = oldPy + toFixed(42);
  puppet.swapBeamFrames = 12;

  // Swap positions cleanly (respecting stage width & stepped ground terraces!)
  const minX = getStageMinX(stage);
  const maxX = getStageMaxX(stage);
  fighter.x = fpClamp(oldPx, minX, maxX);
  const swapGroundY = getStageGroundY(stage, fighter.x);
  if (oldPy <= swapGroundY + toFixed(28)) {
    fighter.y = swapGroundY;
    fighter.grounded = true;
    fighter.standingPlatformId = null;
    fighter.vy = 0;
  } else {
    fighter.y = oldPy;
    fighter.grounded = false;
    fighter.standingPlatformId = null;
    fighter.vy = toFixed(1.2);
  }
  fighter.vx = 0;
  fighter.facing = (opponent.x >= fighter.x ? 1 : -1) as 1 | -1;
  fighter.invincibleFrames = Math.max(fighter.invincibleFrames, 14); // ~0.23s swap invincibility!

  puppet.x = fpClamp(oldFx, minX, maxX);
  const puppetGroundY = getStageGroundY(stage, puppet.x);
  puppet.y = Math.max(puppetGroundY + PUPPET_MIN_Y, oldFy + toFixed(16));
  puppet.vx = 0;
  puppet.vy = 0;
  puppet.facing = (opponent.x >= puppet.x ? 1 : -1) as 1 | -1;
  puppet.action = 'summon';
  puppet.actionFrame = 10; // Fast 2x materialize transition on swap!
  puppet.hasHitCurrentAction = false;

  // Trigger Aglaea's 4f Golden Thread Swap animation (`heavy`).
  startMove(state, fighter, def, 'heavy', events, stage);

  // Immediately evaluate Golden Lightning Thread line-pierce hit against opponent!
  if (!isDefenderUntargetable(opponent)) {
    const minX = Math.min(puppet.swapFromX, puppet.swapToX) - toFixed(10);
    const maxX = Math.max(puppet.swapFromX, puppet.swapToX) + toFixed(10);
    const minY = Math.min(puppet.swapFromY, puppet.swapToY) - toFixed(24);
    const maxY = Math.max(puppet.swapFromY, puppet.swapToY) + toFixed(24);
    const oppTop = opponent.y + toFixed(74);
    const oppBot = opponent.y;
    const oppLeft = opponent.x - toFixed(18);
    const oppRight = opponent.x + toFixed(18);
    if (oppRight >= minX && oppLeft <= maxX && oppTop >= minY && oppBot <= maxY) {
      const move = def.moves.heavy;
      applyPendingHits(
        state,
        [
          {
            attackerIdx: fighter.playerIndex,
            defenderIdx: opponent.playerIndex,
            x: opponent.x,
            y: opponent.y + toFixed(40),
            damage: move.damage,
            chipDamage: move.chipDamage,
            toughnessDamage: move.toughnessDamage,
            guardToughnessDamage: move.guardToughnessDamage,
            hitstun: move.hitstun,
            blockstun: move.blockstun,
            hitstop: move.hitstop,
            knockbackX: move.knockbackX,
            knockbackY: move.knockbackY,
            causesKnockdown: false,
            spGainOnConnect: 0,
            energyGainOnHit: move.energyGainOnHit,
            energyGainOnBlock: move.energyGainOnBlock,
            attackerRemainingFrames: move.totalFrames,
            heavy: true,
            element: def.element,
          },
        ],
        defs,
        events,
      );
    }
  }
}

function stepPuppet(
  fighter: FighterState,
  opponent: FighterState,
  def: FighterDef,
  stage: StageDef | undefined,
): void {
  const puppet = fighter.puppet;
  if (!puppet) return;

  if (puppet.swapBeamFrames > 0) {
    puppet.swapBeamFrames -= 1;
  }
  if (puppet.hitFlashFrames > 0) {
    puppet.hitFlashFrames -= 1;
  }

  if (!puppet.active) return;

  // Despawn cleanly if owner is KO'd.
  if (fighter.action === 'ko') {
    puppet.active = false;
    return;
  }

  // Handle Supreme Stance delayed co-op slash trigger.
  if (puppet.pendingCoopDelay > 0) {
    puppet.pendingCoopDelay -= 1;
    if (puppet.pendingCoopDelay === 0) {
      puppet.facing = (opponent.x >= puppet.x ? 1 : -1) as 1 | -1;
      puppet.action = 'coop';
      puppet.actionFrame = 0;
      puppet.hasHitCurrentAction = false;
    }
  }

  puppet.actionFrame += 1;

  switch (puppet.action) {
    case 'summon': {
      puppet.vx = 0;
      puppet.vy = 0;
      if (puppet.actionFrame >= PUPPET_SUMMON_FRAMES) {
        puppet.action = 'idle';
        puppet.actionFrame = 0;
      }
      break;
    }

    case 'scissor': {
      puppet.vx = fpMul(puppet.vx, toFixed(0.75));
      puppet.vy = fpMul(puppet.vy, toFixed(0.75));
      if (puppet.actionFrame === 6) {
        puppet.vx = puppet.facing * toFixed(3.8);
      }
      if (puppet.actionFrame >= PUPPET_SCISSOR_FRAMES) {
        puppet.action = 'idle';
        puppet.actionFrame = 0;
        puppet.hasHitCurrentAction = false;
      }
      break;
    }

    case 'coop': {
      if (puppet.actionFrame >= 5 && puppet.actionFrame <= 14) {
        puppet.vx = puppet.facing * PUPPET_COOP_DASH_SPEED;
      } else {
        puppet.vx = fpMul(puppet.vx, toFixed(0.72));
      }
      puppet.vy = 0;
      if (puppet.actionFrame >= PUPPET_COOP_FRAMES) {
        puppet.action = 'idle';
        puppet.actionFrame = 0;
        puppet.hasHitCurrentAction = false;
      }
      break;
    }

    case 'ult': {
      puppet.vx = puppet.actionFrame >= 10 && puppet.actionFrame <= 16 ? puppet.facing * toFixed(3.4) : 0;
      puppet.vy = 0;
      if (puppet.actionFrame >= PUPPET_ULT_FRAMES) {
        puppet.action = 'idle';
        puppet.actionFrame = 0;
        puppet.hasHitCurrentAction = false;
      }
      break;
    }

    case 'glide': {
      if (fighter.action !== 'puppet_hold') {
        puppet.action = 'idle';
        puppet.actionFrame = 0;
        puppet.vx = 0;
        puppet.vy = 0;
      }
      break;
    }

    case 'idle': {
      puppet.vx = fpMul(puppet.vx, toFixed(0.75));
      puppet.vy = fpMul(puppet.vy, toFixed(0.75));
      // Gently face opponent while hovering on standby.
      if (puppet.actionFrame % 8 === 0) {
        puppet.facing = (opponent.x >= puppet.x ? 1 : -1) as 1 | -1;
      }
      break;
    }
  }

  // Integrate Garmentmaker position and enforce stage boundaries + 2D Euclidean absolute distance from Aglaea!
  const minX = getStageMinX(stage);
  const maxX = getStageMaxX(stage);
  const ceilingY = getPuppetCeilingY(stage);
  puppet.x += puppet.vx;
  puppet.y += puppet.vy;
  puppet.x = fpClamp(puppet.x, minX, maxX);
  const pGroundY0 = getStageGroundY(stage, puppet.x);
  puppet.y = fpClamp(puppet.y, pGroundY0 + PUPPET_MIN_Y, ceilingY);

  if (puppet.action !== 'ult' && puppet.action !== 'coop') {
    const dx = puppet.x - fighter.x;
    const dy = puppet.y - fighter.y;
    const distSq = dx * dx + dy * dy;
    const maxRadSq = PUPPET_MAX_RADIUS * PUPPET_MAX_RADIUS;
    if (distSq > maxRadSq) {
      const dist = Math.sqrt(distSq);
      puppet.x = fighter.x + Math.trunc((dx * PUPPET_MAX_RADIUS) / dist);
      puppet.y = fighter.y + Math.trunc((dy * PUPPET_MAX_RADIUS) / dist);
    }
    puppet.x = fpClamp(puppet.x, minX, maxX);
    const pGroundY1 = getStageGroundY(stage, puppet.x);
    puppet.y = fpClamp(puppet.y, pGroundY1 + PUPPET_MIN_Y, ceilingY);
    const dx2 = puppet.x - fighter.x;
    const dy2 = puppet.y - fighter.y;
    if (dx2 * dx2 + dy2 * dy2 > maxRadSq) {
      const remSq = Math.max(0, maxRadSq - dy2 * dy2);
      const maxDx = Math.trunc(Math.sqrt(remSq));
      puppet.x = fpClamp(
        puppet.x,
        Math.max(minX, fighter.x - maxDx),
        Math.min(maxX, fighter.x + maxDx),
      );
    }
  }
  void def;
}

function getDef(roster: Record<string, FighterDef>, id: string): FighterDef {
  const def = roster[id];
  if (!def) {
    throw new Error(`Fighter definition not found for id: ${id}`);
  }
  return def;
}

function canExecuteMove(fighter: FighterState, def: FighterDef, move: MoveDef): boolean {
  const airborne = !fighter.grounded;
  if (move.airOnly && !airborne) return false;
  if (move.groundOnly && airborne) return false;
  if (def.hasDualForm && move.id === 'skill' && fighter.formSwitchCooldown > 0) return false;
  if (fighter.sp < getMoveSpCost(fighter, move)) return false;
  if (fighter.energy < move.energyCost) return false;
  return true;
}

function startMove(
  state: GameState,
  fighter: FighterState,
  def: FighterDef,
  moveId: MoveId,
  events: SimEvent[],
  stage?: StageDef,
): boolean {
  const move = getFighterMoveDef(fighter, def, moveId);
  if (!move || !canExecuteMove(fighter, def, move)) {
    return false;
  }

  const spCost = getMoveSpCost(fighter, move);
  fighter.sp = Math.max(0, fighter.sp - spCost);
  fighter.energy = Math.max(0, fighter.energy - move.energyCost);
  fighter.action = 'attack';
  fighter.actionFrame = 0;
  fighter.currentMove = moveId;
  fighter.moveHasConnected = false;
  fighter.moveHitMask = 0;
  fighter.moveHasHitPuppet = false;
  fighter.movePuppetHitMask = 0;
  fighter.heavyHoldFrames = 0;
  fighter.moveChargeFrames = 0;
  // Evernight Light 3 spends 30 「忆质」 to empower the crimson bloom finisher (+35% DMG)!
  if (def.hasDualForm && fighter.evernightForm && moveId === 'light_3' && fighter.memoria >= 30) {
    fighter.memoria = Math.max(0, fighter.memoria - 30);
    fighter.moveChargeFrames = 35;
  }
  fighter.comboChainNext = null;
  fighter.comboChainTimer = 0;

  if (fighter.grounded) {
    // Keep slight dash carry momentum on neutral attacks for fluid offensive feel!
    fighter.vx = fpMul(fighter.vx, toFixed(0.35));
  } else if (moveId === 'ultimate') {
    // Arrest downward/drift velocity on airborne Ultimate startup so the cast hangs crisply.
    fighter.vx = fpMul(fighter.vx, toFixed(0.25));
    fighter.vy = Math.max(0, fpMul(fighter.vy, toFixed(0.25)));
  }

  if (move.enhancedInstallFrames && move.enhancedInstallFrames > 0) {
    fighter.enhancedFrames = move.enhancedInstallFrames;
  }

  // March 7th / Evernight Ultimate immediately refills her toughness bar to full.
  if (def.hasDualForm && moveId === 'ultimate') {
    fighter.toughness = fighter.maxToughness;
    fighter.toughnessRegenCooldown = 0;
  }

  // Auto-summon Garmentmaker near Aglaea if absent when casting Ultimate (no teleport to enemy).
  if (def.hasPuppet && fighter.puppet && moveId === 'ultimate' && !fighter.puppet.active) {
    summonPuppetNearFighter(fighter, 74, stage);
  }

  // Puppet-master hook: during Supreme Stance, normal attacks trigger Garmentmaker to attack in place (no teleport).
  if (
    def.hasPuppet &&
    fighter.puppet &&
    fighter.enhancedFrames > 0 &&
    (moveId === 'light_1' || moveId === 'light_2' || moveId === 'light_3' || moveId === 'air_attack')
  ) {
    const opponent = state.fighters[fighter.playerIndex === 0 ? 1 : 0];
    scheduleSupremeStanceCoop(fighter, opponent);
  }

  if (move.superFlashFrames && move.superFlashFrames > 0) {
    state.superFlashFrames = move.superFlashFrames;
    state.superFlashOwner = fighter.playerIndex;
    state.superFlashMoveName = def.ultimateTitle;
    events.push({
      type: 'super_flash',
      player: fighter.playerIndex,
      fighterId: fighter.fighterId,
      moveName: def.ultimateTitle,
      isInstall: (move.enhancedInstallFrames ?? 0) > 0,
    });
  }

  events.push({
    type: 'attack_start',
    player: fighter.playerIndex,
    moveId,
    sfx: move.sfx,
    x: fighter.x,
    y: fighter.y,
    facing: fighter.facing,
    enhanced: fighter.enhancedFrames > 0,
  });
  return true;
}

function applyPuppetDamageReduction(defender: FighterState, rawDamage: number): number {
  if (rawDamage <= 0) return 0;
  if (defender.puppet?.active && defender.puppet.hp > 0) {
    return Math.max(1, Math.trunc((rawDamage * 90) / 100));
  }
  return rawDamage;
}

function addFighterEnergy(fighter: FighterState, amount: number): void {
  if (amount <= 0 || fighter.enhancedFrames > 0) return;
  fighter.energy = Math.min(MAX_ENERGY, fighter.energy + amount);
}

function canGuardIncoming(defender: FighterState): boolean {
  if (!defender.grounded) return false;
  if (
    defender.action !== 'idle' &&
    defender.action !== 'walk_b' &&
    defender.action !== 'turn' &&
    defender.action !== 'crouch' &&
    defender.action !== 'guard' &&
    defender.action !== 'blockstun'
  ) {
    return false;
  }
  return hasInput(getLatestInput(defender), InputBits.DOWN);
}

function dropThroughPlatform(fighter: FighterState): void {
  fighter.dropThroughFrames = DROP_THROUGH_FRAMES;
  fighter.grounded = false;
  fighter.standingPlatformId = null;
  fighter.coyoteFrames = 0;
  fighter.y = Math.max(0, fighter.y - toFixed(2));
  fighter.vy = toFixed(-2.4);
  fighter.action = 'airborne';
  fighter.actionFrame = 0;
}

function triggerAirDash(
  fighter: FighterState,
  def: FighterDef,
  dir: 1 | -1,
  events: SimEvent[],
): void {
  fighter.airDashesRemaining -= 1;
  fighter.facing = dir;
  fighter.action = 'dash_f';
  fighter.actionFrame = 0;
  fighter.invincibleFrames = Math.max(fighter.invincibleFrames, DASH_INVINCIBLE_FRAMES);
  fighter.vy = 0;
  const dashMult =
    (fighter.evernightForm ? toFixed(1.14) : toFixed(1)) as number;
  const slowMult = fighter.iceMarkTimer > 0 ? toFixed(0.75) : toFixed(1);
  fighter.vx = dir * fpMul(fpMul(def.dashSpeedF, dashMult), slowMult);
  events.push({
    type: 'dash',
    player: fighter.playerIndex,
    x: fighter.x,
    y: fighter.y,
    forward: true,
    air: true,
  });
}

function startTurn(
  fighter: FighterState,
  newFacing: 1 | -1,
  events: SimEvent[],
): void {
  fighter.facing = newFacing;
  fighter.action = 'turn';
  fighter.actionFrame = 0;
  fighter.vx = fpMul(fighter.vx, toFixed(0.32));
  events.push({
    type: 'turn',
    player: fighter.playerIndex,
    x: fighter.x,
    y: fighter.y,
    newFacing,
  });
}

function stepFighterTimers(fighter: FighterState, trainingMode: boolean): void {
  if (fighter.invincibleFrames > 0) fighter.invincibleFrames -= 1;
  if (fighter.enhancedFrames > 0) fighter.enhancedFrames -= 1;
  if (fighter.formSwitchCooldown > 0) fighter.formSwitchCooldown -= 1;
  if (fighter.iceMarkTimer > 0) {
    fighter.iceMarkTimer -= 1;
    if (fighter.iceMarkTimer === 0) fighter.iceMarkOwner = -1;
  }
  if (fighter.shutterVfxFrames > 0) {
    fighter.shutterVfxFrames -= 1;
    if (fighter.shutterVfxFrames === 0) fighter.shutterVfxKind = null;
  }
  if (fighter.dropThroughFrames > 0) fighter.dropThroughFrames -= 1;
  if (fighter.coyoteFrames > 0) fighter.coyoteFrames -= 1;
  if (fighter.comboChainTimer > 0) {
    fighter.comboChainTimer -= 1;
    if (fighter.comboChainTimer === 0) {
      fighter.comboChainNext = null;
    }
  }

  if (fighter.toughness === 0) {
    // Once a Weakness-Broken fighter has finished all stun/recovery states,
    // snap Toughness straight back to full instead of trickling +1 at a time!
    if (
      fighter.action !== 'weakness_broken' &&
      fighter.action !== 'hitstun' &&
      fighter.action !== 'blockstun' &&
      fighter.action !== 'knockdown' &&
      fighter.action !== 'wakeup' &&
      fighter.action !== 'ko'
    ) {
      fighter.toughness = fighter.maxToughness;
      fighter.toughnessRegenCooldown = 0;
    }
  } else if (fighter.toughnessRegenCooldown > 0) {
    fighter.toughnessRegenCooldown -= 1;
  } else if (
    fighter.action !== 'weakness_broken' &&
    fighter.action !== 'hitstun' &&
    fighter.action !== 'blockstun' &&
    fighter.toughness > 0 &&
    fighter.toughness < fighter.maxToughness &&
    fighter.actionFrame % TOUGHNESS_REGEN_INTERVAL === 0
  ) {
    fighter.toughness = Math.min(fighter.maxToughness, fighter.toughness + 1);
  }

  if (
    trainingMode &&
    fighter.action === 'idle' &&
    fighter.actionFrame >= TRAINING_RECOVERY_IDLE_FRAMES
  ) {
    fighter.hp = Math.min(fighter.maxHp, fighter.hp + 18);
    fighter.toughness = Math.min(fighter.maxToughness, fighter.toughness + 5);
    if (fighter.sp < STARTING_SP) fighter.sp = STARTING_SP;
    addFighterEnergy(fighter, 3);
  }
}

function stepFighterBehavior(
  state: GameState,
  fighter: FighterState,
  opponent: FighterState,
  def: FighterDef,
  defs: readonly [FighterDef, FighterDef],
  stage: StageDef | undefined,
  events: SimEvent[],
): void {
  const input = getLatestInput(fighter);
  fighter.actionFrame += 1;

  // Reset combo counter when fighter leaves stunned/knocked states.
  if (
    fighter.action !== 'hitstun' &&
    fighter.action !== 'weakness_broken' &&
    fighter.action !== 'knockdown'
  ) {
    fighter.comboCount = 0;
    fighter.comboDamage = 0;
  }

  // Clear post-recovery light combo link window if fighter transitions into defensive/mobility/stun states.
  if (
    fighter.action !== 'idle' &&
    fighter.action !== 'walk_f' &&
    fighter.action !== 'walk_b'
  ) {
    fighter.comboChainNext = null;
    fighter.comboChainTimer = 0;
  }

  // Auto-face opponent ONLY when actively guarding so players have full free directional control!
  if (fighter.grounded && fighter.action === 'guard') {
    if (opponent.x > fighter.x) fighter.facing = 1;
    else if (opponent.x < fighter.x) fighter.facing = -1;
  }

  switch (fighter.action) {
    case 'ko':
    case 'victory':
      return;

    case 'hitstun':
    case 'blockstun': {
      fighter.stunFrames -= 1;
      if (fighter.stunFrames <= 0) {
        if (fighter.toughness === 0) {
          fighter.toughness = fighter.maxToughness;
          fighter.toughnessRegenCooldown = 0;
        }
        fighter.action = fighter.grounded ? 'idle' : 'airborne';
        fighter.actionFrame = 0;
      }
      return;
    }

    case 'weakness_broken': {
      fighter.stunFrames -= 1;
      if (fighter.stunFrames <= 0 && fighter.grounded) {
        fighter.toughness = fighter.maxToughness;
        fighter.toughnessRegenCooldown = 0;
        fighter.action = 'idle';
        fighter.actionFrame = 0;
      }
      return;
    }

    case 'knockdown': {
      if (fighter.grounded) {
        fighter.stunFrames -= 1;
      }
      // Weakness Break causes a forced knockdown (no quick-tech wakeup allowed).
      const canTech = fighter.toughness > 0;
      const techPressed =
        canTech &&
        fighter.actionFrame >= 10 &&
        (isJustPressed(fighter, InputBits.UP) || isJustPressed(fighter, InputBits.DASH));
      if ((fighter.stunFrames <= 0 || techPressed) && fighter.grounded) {
        fighter.action = 'wakeup';
        fighter.actionFrame = 0;
        fighter.stunFrames = WAKEUP_FRAMES;
        fighter.invincibleFrames = WAKEUP_FRAMES + WAKEUP_INVINCIBLE_FRAMES;
      }
      return;
    }

    case 'wakeup': {
      fighter.stunFrames -= 1;
      if (fighter.stunFrames <= 0) {
        if (fighter.toughness === 0) {
          fighter.toughness = fighter.maxToughness;
          fighter.toughnessRegenCooldown = 0;
        }
        fighter.action = 'idle';
        fighter.actionFrame = 0;
      }
      return;
    }

    case 'jump_squat': {
      if (fighter.actionFrame >= JUMP_SQUAT_FRAMES) {
        fighter.grounded = false;
        fighter.standingPlatformId = null;
        fighter.coyoteFrames = 0;
        fighter.jumpBufferFrames = 0;
        fighter.action = 'airborne';
        fighter.actionFrame = 0;
        fighter.vy = def.jumpVelocityY;

        // Preserve dash-jump horizontal momentum if jumping out of forward dash!
        const dashCarry = fpAbs(fighter.vx) > def.jumpVelocityX ? fpMul(fighter.vx, toFixed(0.75)) : 0;
        if (hasInput(input, InputBits.RIGHT)) {
          fighter.vx = dashCarry > def.jumpVelocityX ? dashCarry : def.jumpVelocityX;
        } else if (hasInput(input, InputBits.LEFT)) {
          fighter.vx = dashCarry < -def.jumpVelocityX ? dashCarry : -def.jumpVelocityX;
        } else {
          fighter.vx = fpMul(fighter.vx, toFixed(0.45));
        }

        events.push({
          type: 'jump',
          player: fighter.playerIndex,
          x: fighter.x,
          y: fighter.y,
          doubleJump: false,
        });
      }
      return;
    }

    case 'dash_f':
    case 'dash_b': {
      const forward = fighter.action === 'dash_f';
      const isAirDash = !fighter.grounded;
      const speed = forward ? def.dashSpeedF : def.dashSpeedB;
      fighter.vx = (forward ? 1 : -1) * fighter.facing * speed;
      if (isAirDash) {
        fighter.vy = 0; // Crisp horizontal anime air-dash glide!
      }

      // Ground dash-jump cancel for explosive platform traversal!
      if (!isAirDash && fighter.actionFrame >= 2 && fighter.jumpBufferFrames > 0) {
        fighter.action = 'jump_squat';
        fighter.actionFrame = 0;
        fighter.jumpBufferFrames = 0;
        return;
      }

      // Attack cancel from forward dash (or air-dash into air_attack!).
      if (fighter.actionFrame >= 3 && fighter.bufferedMove) {
        const rawNext = fighter.bufferedMove;
        const nextMove: MoveId =
          rawNext === 'light_2' || rawNext === 'light_3' ? 'light_1' : rawNext;
        if (startMove(state, fighter, def, nextMove, events, stage)) {
          consumeBufferedMove(fighter);
          return;
        }
      }

      const maxDur = isAirDash ? AIR_DASH_DURATION : def.dashDuration;
      if (fighter.actionFrame >= maxDur) {
        fighter.action = isAirDash ? 'airborne' : 'idle';
        fighter.actionFrame = 0;
        if (isAirDash) {
          fighter.vx = fpMul(fighter.vx, toFixed(0.65));
        }
      }
      return;
    }

    case 'attack': {
      const move = fighter.currentMove ? getFighterMoveDef(fighter, def, fighter.currentMove) : null;
      if (!move) {
        fighter.action = fighter.grounded ? 'idle' : 'airborne';
        fighter.actionFrame = 0;
        return;
      }

      if (
        move.invincibleRange &&
        fighter.actionFrame >= move.invincibleRange[0] &&
        fighter.actionFrame <= move.invincibleRange[1]
      ) {
        fighter.invincibleFrames = Math.max(fighter.invincibleFrames, 1);
      }

      // Optional chargeable Heavy (e.g. Firefly Heavy: hold up to 2.0s for up to 2.0x damage).
      if (
        move.charge &&
        fighter.actionFrame === move.charge.holdFrame &&
        hasInput(input, InputBits.HEAVY) &&
        fighter.moveChargeFrames < move.charge.maxChargeFrames
      ) {
        fighter.moveChargeFrames += 1;
        fighter.vx = fpMul(fighter.vx, toFixed(0.6));
        if (fighter.moveChargeFrames < move.charge.maxChargeFrames) {
          fighter.actionFrame = move.charge.holdFrame - 1;
          return;
        }
      }

      if (move.impulses) {
        const steerAirAttack =
          Boolean(move.airOnly) &&
          !fighter.grounded &&
          (hasInput(input, InputBits.LEFT) || hasInput(input, InputBits.RIGHT));
        for (const imp of move.impulses) {
          if (imp.frame === fighter.actionFrame) {
            if (!steerAirAttack) {
              fighter.vx = imp.vx * fighter.facing;
            }
            if (imp.vy !== 0) {
              fighter.vy = imp.vy;
              if (imp.vy > 0) {
                fighter.grounded = false;
                fighter.standingPlatformId = null;
              }
            }
          }
        }
      }

      // Allow responsive left/right movement during aerial attacks while preserving facing direction.
      if (move.airOnly && !fighter.grounded) {
        const maxAirVx = fpMul(def.jumpVelocityX, toFixed(1.18));
        if (hasInput(input, InputBits.RIGHT)) {
          fighter.vx = fpClamp(fighter.vx + AIR_ATTACK_DRIFT_ACCEL, -maxAirVx, maxAirVx);
        } else if (hasInput(input, InputBits.LEFT)) {
          fighter.vx = fpClamp(fighter.vx - AIR_ATTACK_DRIFT_ACCEL, -maxAirVx, maxAirVx);
        }
      }

      // Aglaea Skill ("织命唤灵") at F2 (tick 6): summon Garmentmaker if absent, or command Co-op Dash-Slash!
      if (def.hasPuppet && fighter.puppet && move.id === 'skill' && fighter.actionFrame === 6) {
        if (!fighter.puppet.active) {
          summonPuppetNearFighter(fighter, 74, stage);
          fighter.heavyHoldFrames = 0;
        } else {
          fighter.puppet.facing = (opponent.x >= fighter.puppet.x ? 1 : -1) as 1 | -1;
          fighter.puppet.action = 'coop';
          fighter.puppet.actionFrame = 0;
          fighter.puppet.hasHitCurrentAction = false;
        }
      }

      // Feiying Skill ("绯樱瞬步") 2nd-press reversing slash detonates active 「绯樱印记」!
      if (
        def.hasIaijutsu &&
        move.id === 'skill' &&
        fighter.actionFrame >= 14 &&
        fighter.actionFrame <= 32 &&
        isJustPressed(fighter, InputBits.SKILL) &&
        opponent.sakuraMarkTimer > 0 &&
        opponent.sakuraMarkOwner === fighter.playerIndex
      ) {
        fighter.facing = (opponent.x >= fighter.x ? 1 : -1) as 1 | -1;
        fighter.vx = fighter.facing * toFixed(5.2);
        detonateSakuraMark(state, fighter, opponent, events);
      }

      // March 7th / Evernight Dual-Form Switch ("昼夜反转") at F3 (tick 11)
      if (def.hasDualForm && move.id === 'skill' && fighter.actionFrame === 11) {
        fighter.evernightForm = !fighter.evernightForm;
        fighter.formSwitchCooldown = 30;
        fighter.shutterVfxFrames = animFrames(4);
        fighter.shutterVfxKind = 'switch';
        events.push({
          type: 'form_switch',
          player: fighter.playerIndex,
          toEvernight: fighter.evernightForm,
          x: fighter.x,
          y: fighter.y + toFixed(38),
        });
      }

      // March 7th / Evernight Ultimate ("记忆终章·长夜降临") enters Evernight + refills 「忆质」!
      if (def.hasDualForm && move.id === 'ultimate' && fighter.actionFrame === 11) {
        fighter.evernightForm = true;
        fighter.memoria = MAX_MEMORIA;
        fighter.shutterVfxFrames = animFrames(4);
        fighter.shutterVfxKind = 'switch';
        events.push({
          type: 'form_switch',
          player: fighter.playerIndex,
          toEvernight: true,
          x: fighter.x,
          y: fighter.y + toFixed(42),
        });
      }

      const projSpawns = [
        ...(move.projectile ? [move.projectile] : []),
        ...(move.extraProjectiles ?? []),
      ];
      const volleyId = state.nextProjectileId;
      for (const pDef of projSpawns) {
        if (fighter.actionFrame !== pDef.spawnFrame) continue;
        let enhancedBoost =
          fighter.enhancedFrames > 0 ? move.enhancedDamageBonusPct ?? 0 : 0;
        let spawnVx = pDef.vx;
        let isHoming = Boolean(pDef.homing);
        let spawnLifetime = pDef.lifetime;
        if (
          def.hasDualForm &&
          pDef.visualKind === 'jellyfish' &&
          move.id === 'heavy' &&
          fighter.memoria >= 40
        ) {
          fighter.memoria = Math.max(0, fighter.memoria - 40);
          enhancedBoost += 45;
          spawnVx = fpMul(spawnVx, toFixed(1.2));
          isHoming = true;
          spawnLifetime = Math.max(spawnLifetime, 260);
        }
        const projDamage = Math.trunc((pDef.damage * (100 + enhancedBoost)) / 100);
        const proj: ProjectileState = {
          id: state.nextProjectileId++,
          owner: fighter.playerIndex,
          x: fighter.x + pDef.offsetX * fighter.facing,
          y: fighter.y + pDef.offsetY,
          vx: spawnVx * fighter.facing,
          vy: pDef.vy,
          width: pDef.width,
          height: pDef.height,
          facing: fighter.facing,
          lifetime: spawnLifetime,
          damage: projDamage,
          chipDamage: pDef.chipDamage,
          toughnessDamage: pDef.toughnessDamage,
          guardToughnessDamage: pDef.guardToughnessDamage,
          hitstun: pDef.hitstun,
          blockstun: pDef.blockstun,
          hitstop: pDef.hitstop,
          knockbackX: pDef.knockbackX,
          knockbackY: pDef.knockbackY,
          hitsRemaining: pDef.hitsMax,
          hitCooldown: 0,
          element: def.element,
          visualKind: pDef.visualKind,
          color: fighter.enhancedFrames > 0 ? def.palette.enhancedGlow : pDef.color,
          ...(isHoming ? { homing: true } : {}),
          ...(pDef.plantsIceMark ? { plantsIceMark: true } : {}),
          ...(pDef.detonatesIceMark ? { detonatesIceMark: true } : {}),
          ...(pDef.memoriaGainOnHit !== undefined ? { memoriaGainOnHit: pDef.memoriaGainOnHit } : {}),
          ...(pDef.spGainOnHit !== undefined ? { spGainOnHit: pDef.spGainOnHit, volleyId } : {}),
        };
        state.projectiles.push(proj);
      }

      // Jump-Cancel (JC) on launcher hit to pursue opponent into the air / onto upper platforms!
      if (
        fighter.moveHasConnected &&
        move.canJumpCancelOnHit &&
        fighter.grounded &&
        fighter.jumpBufferFrames > 0 &&
        move.cancelWindowStart !== undefined &&
        fighter.actionFrame >= move.cancelWindowStart
      ) {
        fighter.currentMove = null;
        fighter.moveHasConnected = false;
        fighter.moveHitMask = 0;
        fighter.moveHasHitPuppet = false;
        fighter.movePuppetHitMask = 0;
        fighter.moveChargeFrames = 0;
        fighter.grounded = false;
        fighter.standingPlatformId = null;
        fighter.jumpBufferFrames = 0;
        fighter.action = 'airborne';
        fighter.actionFrame = 0;
        fighter.vy = def.jumpVelocityY;
        fighter.vx = def.jumpVelocityX * fighter.facing;
        events.push({
          type: 'jump',
          player: fighter.playerIndex,
          x: fighter.x,
          y: fighter.y,
          doubleJump: false,
        });
        return;
      }

      // Target-combo (light_1 -> light_2 -> light_3 works on BOTH hit AND whiff!)
      // and Special / Heavy / Ultimate cancels on hit/block (or puppet hit!).
      if (move.cancelInto && fighter.bufferedMove && move.cancelInto.includes(fighter.bufferedMove)) {
        const cancelTarget = fighter.bufferedMove;
        const isLightChain =
          (move.id === 'light_1' && cancelTarget === 'light_2') ||
          (move.id === 'light_2' && cancelTarget === 'light_3');
        const didConnect = fighter.moveHasConnected || fighter.moveHasHitPuppet;
        const minCancelFrame = isLightChain
          ? didConnect
            ? Math.max(move.cancelWindowStart ?? 10, 10)
            : Math.min(move.totalFrames - 5, Math.max(move.cancelWindowStart ?? 12, 14))
          : (move.cancelWindowStart ?? 1);

        if ((isLightChain || didConnect) && fighter.actionFrame >= minCancelFrame) {
          if (startMove(state, fighter, def, cancelTarget, events, stage)) {
            consumeBufferedMove(fighter);
            return;
          }
        }
      }

      if (fighter.actionFrame >= move.totalFrames) {
        const finishedMove = move.id;
        fighter.currentMove = null;
        fighter.moveHasConnected = false;
        fighter.moveHitMask = 0;
        fighter.moveHasHitPuppet = false;
        fighter.movePuppetHitMask = 0;
        fighter.moveChargeFrames = 0;
        fighter.action = fighter.grounded ? 'idle' : 'airborne';
        fighter.actionFrame = 0;

        // Grant a short natural rhythm link window after light_1 / light_2 recovery
        // so tapping J at normal human cadence smoothly continues into hit 2 / hit 3!
        if (fighter.grounded) {
          if (finishedMove === 'light_1' && def.moves.light_2) {
            fighter.comboChainNext = 'light_2';
            fighter.comboChainTimer = COMBO_CHAIN_GRACE_FRAMES;
          } else if (finishedMove === 'light_2' && def.moves.light_3) {
            fighter.comboChainNext = 'light_3';
            fighter.comboChainTimer = COMBO_CHAIN_GRACE_FRAMES;
          }
        }
      }
      return;
    }

    case 'airborne': {
      // 1. Variable Jump Height cut when player releases UP early while rising!
      if (fighter.vy > VARIABLE_JUMP_CUT_MIN_VY && !hasInput(input, InputBits.UP)) {
        fighter.vy = fpMul(fighter.vy, VARIABLE_JUMP_CUT_MULT);
      }

      // 2. Smooth mid-air horizontal steering so landing on elevated platforms feels effortless.
      const maxAirVx = fpMul(def.jumpVelocityX, toFixed(1.18));
      if (hasInput(input, InputBits.RIGHT)) {
        fighter.vx = fpClamp(fighter.vx + AIR_DRIFT_ACCEL, -maxAirVx, maxAirVx);
      } else if (hasInput(input, InputBits.LEFT)) {
        fighter.vx = fpClamp(fighter.vx - AIR_DRIFT_ACCEL, -maxAirVx, maxAirVx);
      }

      // Fast-fall when tapping DOWN while descending!
      if (hasInput(input, InputBits.DOWN) && fighter.vy < 0 && fighter.vy > toFixed(-9.5)) {
        fighter.vy -= toFixed(0.45);
      }

      // 3. Coyote jump if just stepped off a platform edge!
      if (fighter.coyoteFrames > 0 && fighter.jumpBufferFrames > 0) {
        fighter.coyoteFrames = 0;
        fighter.jumpBufferFrames = 0;
        fighter.vy = def.jumpVelocityY;
        events.push({
          type: 'jump',
          player: fighter.playerIndex,
          x: fighter.x,
          y: fighter.y,
          doubleJump: false,
        });
        return;
      }

      // 4. Buffered aerial attack!
      if (fighter.bufferedMove) {
        const airMove = fighter.bufferedMove;
        if (startMove(state, fighter, def, airMove, events, stage)) {
          consumeBufferedMove(fighter);
          return;
        }
      }

      // 5. Mid-air Dash (dedicated DASH button OR double-tap Left/Right — turns freely in air!).
      const dashJust = isJustPressed(fighter, InputBits.DASH);
      const doubleTapAir = detectDoubleTapHorizontal(fighter);
      if (fighter.airDashesRemaining > 0) {
        if (doubleTapAir !== 0) {
          triggerAirDash(fighter, def, doubleTapAir, events);
          return;
        }
        if (dashJust) {
          const airDir: 1 | -1 = hasInput(input, InputBits.RIGHT)
            ? 1
            : hasInput(input, InputBits.LEFT)
              ? -1
              : fighter.facing;
          triggerAirDash(fighter, def, airDir, events);
          return;
        }
      }

      // 6. Mid-air Double Jump (also turns facing toward held horizontal direction!).
      if (isJustPressed(fighter, InputBits.UP) && fighter.airJumpsRemaining > 0) {
        fighter.airJumpsRemaining -= 1;
        fighter.jumpBufferFrames = 0;
        fighter.actionFrame = 0;
        fighter.vy = fpMul(def.jumpVelocityY, toFixed(0.92));
        if (hasInput(input, InputBits.RIGHT)) {
          fighter.facing = 1;
          fighter.vx = def.jumpVelocityX;
        } else if (hasInput(input, InputBits.LEFT)) {
          fighter.facing = -1;
          fighter.vx = -def.jumpVelocityX;
        }
        events.push({
          type: 'jump',
          player: fighter.playerIndex,
          x: fighter.x,
          y: fighter.y,
          doubleJump: true,
        });
      }
      return;
    }

    case 'turn': {
      // Turnaround is 100% responsive: instantly cancellable into attacks, jump, dash, or guard!
      if (fighter.bufferedMove) {
        const moveId: MoveId =
          fighter.bufferedMove === 'light_2' || fighter.bufferedMove === 'light_3'
            ? 'light_1'
            : fighter.bufferedMove;
        if (startMove(state, fighter, def, moveId, events, stage)) {
          consumeBufferedMove(fighter);
          return;
        }
      }

      const wantDir: -1 | 0 | 1 = hasInput(input, InputBits.RIGHT)
        ? 1
        : hasInput(input, InputBits.LEFT)
          ? -1
          : 0;

      if (isJustPressed(fighter, InputBits.DASH)) {
        const dashDir = (wantDir !== 0 ? wantDir : fighter.facing) as 1 | -1;
        fighter.facing = dashDir;
        fighter.action = 'dash_f';
        fighter.actionFrame = 0;
        fighter.invincibleFrames = Math.max(fighter.invincibleFrames, DASH_INVINCIBLE_FRAMES);
        fighter.vx = def.dashSpeedF * dashDir;
        events.push({
          type: 'dash',
          player: fighter.playerIndex,
          x: fighter.x,
          y: fighter.y,
          forward: true,
          air: false,
        });
        return;
      }

      if (hasInput(input, InputBits.DOWN)) {
        if (opponent.x > fighter.x) fighter.facing = 1;
        else if (opponent.x < fighter.x) fighter.facing = -1;
        fighter.action = 'guard';
        fighter.actionFrame = 0;
        fighter.vx = 0;
        return;
      }

      if (hasInput(input, InputBits.UP) || fighter.jumpBufferFrames > 0) {
        fighter.action = 'jump_squat';
        fighter.actionFrame = 0;
        fighter.jumpBufferFrames = 0;
        return;
      }

      // Immediate reverse if player snaps stick back the other way!
      if (wantDir !== 0 && wantDir !== fighter.facing) {
        startTurn(fighter, wantDir, events);
        return;
      }

      // Gently build momentum into the new direction during second half of turn.
      if (wantDir === fighter.facing && fighter.actionFrame >= 3) {
        fighter.vx = fpMul(def.walkSpeedF, toFixed(0.62)) * fighter.facing;
      }

      if (fighter.actionFrame >= TURN_DURATION_FRAMES) {
        if (wantDir === fighter.facing) {
          fighter.action = 'walk_f';
          fighter.actionFrame = 0;
          fighter.vx = def.walkSpeedF * fighter.facing;
        } else {
          fighter.action = 'idle';
          fighter.actionFrame = 0;
        }
      }
      return;
    }

    case 'puppet_hold': {
      // Stationary Puppet-Master Channeling ("提线操偶"):
      // Aglaea remains poised in place while directional & attack inputs steer Garmentmaker!
      fighter.vx = 0;
      fighter.heavyHoldFrames = 0;

      if (fighter.bufferedMove === 'ultimate') {
        if (startMove(state, fighter, def, 'ultimate', events, stage)) {
          consumeBufferedMove(fighter);
          return;
        }
      }

      const puppet = fighter.puppet;
      if (!hasInput(input, InputBits.HEAVY) || !puppet || !puppet.active) {
        fighter.action = 'idle';
        fighter.actionFrame = 0;
        return;
      }

      if (puppet.action === 'idle' || puppet.action === 'glide') {
        const steerX = hasInput(input, InputBits.RIGHT) ? 1 : hasInput(input, InputBits.LEFT) ? -1 : 0;
        const steerY = hasInput(input, InputBits.UP) ? 1 : hasInput(input, InputBits.DOWN) ? -1 : 0;

        if (isJustPressed(fighter, InputBits.LIGHT)) {
          puppet.facing =
            steerX !== 0
              ? (steerX as 1 | -1)
              : ((opponent.x >= puppet.x ? 1 : -1) as 1 | -1);
          puppet.action = 'scissor';
          puppet.actionFrame = 0;
          puppet.hasHitCurrentAction = false;
          puppet.vx = 0;
          puppet.vy = 0;
        } else if (isJustPressed(fighter, InputBits.SKILL) && fighter.sp >= PUPPET_COMMAND_SP_COST) {
          // Commanding active Garmentmaker via Skill costs 1 SP!
          fighter.sp = Math.max(0, fighter.sp - PUPPET_COMMAND_SP_COST);
          puppet.facing =
            steerX !== 0
              ? (steerX as 1 | -1)
              : ((opponent.x >= puppet.x ? 1 : -1) as 1 | -1);
          puppet.action = 'coop';
          puppet.actionFrame = 0;
          puppet.hasHitCurrentAction = false;
          puppet.vx = 0;
          puppet.vy = 0;
        } else if (steerX !== 0 || steerY !== 0) {
          puppet.vx = steerX * PUPPET_GLIDE_SPEED;
          puppet.vy = steerY * PUPPET_GLIDE_SPEED;
          if (steerX !== 0) puppet.facing = steerX as 1 | -1;
          if (puppet.action !== 'glide') {
            puppet.action = 'glide';
            puppet.actionFrame = 0;
          }
        } else {
          puppet.vx = 0;
          puppet.vy = 0;
          if (puppet.action !== 'idle') {
            puppet.action = 'idle';
            puppet.actionFrame = 0;
          }
        }
      }
      return;
    }

    case 'idle':
    case 'walk_f':
    case 'walk_b':
    case 'crouch':
    case 'guard': {
      // 0. Dual-Mode HEAVY for Puppet-Master fighters (Tap -> Weave Swap, Hold -> Puppet Channeling)!
      // Summoning on empty field requires & spends 3 SP and suppresses tap-swap on release (`heavyHoldFrames < 0`)!
      if (def.hasPuppet && fighter.puppet && fighter.grounded) {
        if (fighter.action === 'guard') {
          fighter.heavyHoldFrames = 0;
        } else if (hasInput(input, InputBits.HEAVY)) {
          if (!fighter.puppet.active) {
            if (fighter.sp >= PUPPET_SUMMON_SP_COST) {
              fighter.sp = Math.max(0, fighter.sp - PUPPET_SUMMON_SP_COST);
              summonPuppetNearFighter(fighter, 68, stage);
              // Negative hold counter: releasing this summon press NEVER triggers an accidental Weave Swap;
              // continuing to hold >= PUPPET_HOLD_THRESHOLD_TICKS seamlessly enters Puppet Channeling!
              fighter.heavyHoldFrames = -1;
            } else {
              fighter.heavyHoldFrames = 0;
            }
          } else if (fighter.heavyHoldFrames < 0) {
            fighter.heavyHoldFrames -= 1;
            if (fighter.heavyHoldFrames <= -PUPPET_HOLD_THRESHOLD_TICKS) {
              fighter.action = 'puppet_hold';
              fighter.actionFrame = 0;
              fighter.vx = 0;
              fighter.heavyHoldFrames = 0;
              return;
            }
          } else if (fighter.puppet.action !== 'summon') {
            fighter.heavyHoldFrames += 1;
            if (fighter.heavyHoldFrames >= PUPPET_HOLD_THRESHOLD_TICKS) {
              fighter.action = 'puppet_hold';
              fighter.actionFrame = 0;
              fighter.vx = 0;
              fighter.heavyHoldFrames = 0;
              return;
            }
          }
        } else if (fighter.heavyHoldFrames < 0) {
          fighter.heavyHoldFrames = 0;
        } else if (fighter.heavyHoldFrames > 0) {
          const wasTap = fighter.heavyHoldFrames < PUPPET_HOLD_THRESHOLD_TICKS;
          fighter.heavyHoldFrames = 0;
          if (wasTap && fighter.puppet.active && fighter.puppet.action !== 'summon') {
            triggerPuppetSwap(state, fighter, opponent, def, defs, stage, events);
            return;
          }
        }
      }

      // 1. Check buffered attacks first (preserving light_2 / light_3 if inside post-recovery link window!).
      if (fighter.bufferedMove) {
        const isValidLink =
          fighter.comboChainTimer > 0 && fighter.comboChainNext === fighter.bufferedMove;
        const moveId: MoveId =
          (fighter.bufferedMove === 'light_2' || fighter.bufferedMove === 'light_3') && !isValidLink
            ? 'light_1'
            : fighter.bufferedMove;
        if (startMove(state, fighter, def, moveId, events, stage)) {
          consumeBufferedMove(fighter);
          return;
        }
      }

      // 2. Drop through one-way elevated platform (DOWN + DASH or double-tap DOWN)!
      if (
        fighter.standingPlatformId !== null &&
        ((hasInput(input, InputBits.DOWN) && isJustPressed(fighter, InputBits.DASH)) ||
          detectDoubleTapDown(fighter))
      ) {
        dropThroughPlatform(fighter);
        return;
      }

      // 3. Dedicated Dash (DASH button tap OR double-tap Left/Right).
      const dashJustPressed = isJustPressed(fighter, InputBits.DASH);
      const doubleTapDir = detectDoubleTapHorizontal(fighter);
      const wantDir: -1 | 0 | 1 = hasInput(input, InputBits.RIGHT)
        ? 1
        : hasInput(input, InputBits.LEFT)
          ? -1
          : 0;

      if (dashJustPressed || doubleTapDir !== 0) {
        const dashDir = (doubleTapDir !== 0 ? doubleTapDir : wantDir !== 0 ? wantDir : fighter.facing) as 1 | -1;
        fighter.facing = dashDir;
        fighter.action = 'dash_f';
        fighter.actionFrame = 0;
        fighter.invincibleFrames = Math.max(fighter.invincibleFrames, DASH_INVINCIBLE_FRAMES);
        const dashMult = fighter.evernightForm ? toFixed(1.14) : toFixed(1);
        const slowMult = fighter.iceMarkTimer > 0 ? toFixed(0.75) : toFixed(1);
        fighter.vx = fpMul(fpMul(def.dashSpeedF, dashMult), slowMult) * dashDir;
        events.push({
          type: 'dash',
          player: fighter.playerIndex,
          x: fighter.x,
          y: fighter.y,
          forward: true,
          air: false,
        });
        return;
      }

      // 4. Jump (supports buffered jump right upon landing!).
      if (hasInput(input, InputBits.UP) || fighter.jumpBufferFrames > 0) {
        if (wantDir !== 0) fighter.facing = wantDir;
        fighter.action = 'jump_squat';
        fighter.actionFrame = 0;
        fighter.jumpBufferFrames = 0;
        return;
      }

      // 5. Bound Crouch + Guard (DOWN — auto-faces opponent!).
      if (hasInput(input, InputBits.DOWN)) {
        if (opponent.x > fighter.x) fighter.facing = 1;
        else if (opponent.x < fighter.x) fighter.facing = -1;
        if (fighter.action !== 'guard') {
          fighter.action = 'guard';
          fighter.actionFrame = 0;
        }
        fighter.vx = 0;
        return;
      }

      // 7. Free directional movement with crisp `turn` turnaround pivot!
      if (wantDir !== 0) {
        if (wantDir !== fighter.facing) {
          startTurn(fighter, wantDir, events);
          return;
        }
        if (fighter.action !== 'walk_f') {
          fighter.action = 'walk_f';
          fighter.actionFrame = 0;
        }
        let walkSpeed =
          (def.hasPuppet && fighter.enhancedFrames > 0) || fighter.evernightForm
            ? fpMul(def.walkSpeedF, toFixed(1.18))
            : def.walkSpeedF;
        if (fighter.iceMarkTimer > 0) {
          walkSpeed = fpMul(walkSpeed, toFixed(0.75));
        }
        fighter.vx = walkSpeed * fighter.facing;
        return;
      }

      // 8. Neutral idle (keep current facing!).
      if (fighter.action !== 'idle') {
        fighter.action = 'idle';
        fighter.actionFrame = 0;
      }
      return;
    }
  }
}

function onFighterLand(
  fighter: FighterState,
  def: FighterDef,
  surfaceY: number,
  platformId: string | null,
  events: SimEvent[],
): void {
  const wasAirborne = !fighter.grounded;
  fighter.y = surfaceY;
  fighter.vy = 0;
  fighter.grounded = true;
  fighter.standingPlatformId = platformId;
  fighter.coyoteFrames = 0;
  fighter.airJumpsRemaining = MAX_AIR_JUMPS;
  fighter.airDashesRemaining = MAX_AIR_DASHES;

  if (!wasAirborne) return;

  events.push({
    type: 'land',
    player: fighter.playerIndex,
    x: fighter.x,
    y: surfaceY,
    onPlatform: platformId !== null,
  });

  if (fighter.action === 'airborne' || fighter.action === 'dash_f' || fighter.action === 'dash_b') {
    fighter.action = 'idle';
    fighter.actionFrame = 0;
    fighter.vx = fpMul(fighter.vx, toFixed(0.45));
  } else if (fighter.action === 'attack' && fighter.currentMove) {
    const move = getFighterMoveDef(fighter, def, fighter.currentMove);
    if (move?.cancelOnLand) {
      fighter.currentMove = null;
      fighter.moveHasConnected = false;
      fighter.moveHitMask = 0;
      fighter.moveHasHitPuppet = false;
      fighter.movePuppetHitMask = 0;
      fighter.moveChargeFrames = 0;
      fighter.action = 'idle';
      fighter.actionFrame = 0;
      fighter.vx = 0;
    }
  } else if (fighter.action === 'hitstun' && fighter.stunFrames <= 0) {
    if (fighter.toughness === 0) {
      fighter.toughness = fighter.maxToughness;
      fighter.toughnessRegenCooldown = 0;
    }
    fighter.action = 'idle';
    fighter.actionFrame = 0;
  }
}

function stepFighterPhysics(
  fighter: FighterState,
  def: FighterDef,
  stage: StageDef | undefined,
  frame: number,
  events: SimEvent[],
): void {
  const platforms = stage?.platforms ?? EMPTY_PLATFORMS;
  const bouncePads = stage?.bouncePads ?? [];
  const prevY = fighter.y;
  const isAirDash =
    !fighter.grounded && (fighter.action === 'dash_f' || fighter.action === 'dash_b');

  fighter.x += fighter.vx;
  fighter.y += fighter.vy;
  fighter.x = fpClamp(fighter.x, getStageMinX(stage), getStageMaxX(stage));

  const groundY = getStageGroundY(stage, fighter.x);

  // Smooth traversal over stepped terraces, grand stairs & sloped boarding ramps!
  if (fighter.grounded && fighter.standingPlatformId === null) {
    if (groundY >= fighter.y) {
      fighter.y = groundY;
    } else if (fighter.y - groundY <= toFixed(16)) {
      // Gently stick to downward stairs/ramps while walking or dashing down.
      fighter.y = groundY;
    } else {
      // Stepped off a sheer ledge -> enter airborne with generous coyote time!
      fighter.grounded = false;
      fighter.coyoteFrames = COYOTE_TIME_FRAMES;
      if (
        fighter.action === 'idle' ||
        fighter.action === 'walk_f' ||
        fighter.action === 'walk_b' ||
        fighter.action === 'crouch' ||
        fighter.action === 'guard'
      ) {
        fighter.action = 'airborne';
        fighter.actionFrame = 0;
      }
    }
  }

  // Check if fighter walked/was pushed off an elevated architectural platform edge
  // (and carry fighters riding deterministic moving platforms such as the Xianzhou Starskiff!).
  if (fighter.grounded && fighter.standingPlatformId !== null) {
    const plat = platforms.find((p) => p.id === fighter.standingPlatformId);
    if (plat && plat.motion) {
      const dx = getPlatformDeltaX(plat, Math.max(0, frame - 1), frame);
      if (dx !== 0) {
        fighter.x = fpClamp(fighter.x + dx, getStageMinX(stage), getStageMaxX(stage));
      }
    }
    const platX = plat ? getPlatformPositionAtFrame(plat, frame).x : 0;
    const stillOverPlatform =
      plat !== undefined &&
      fighter.x >= platX - PLATFORM_FOOT_MARGIN &&
      fighter.x <= platX + plat.width + PLATFORM_FOOT_MARGIN;

    if (!stillOverPlatform) {
      fighter.grounded = false;
      fighter.standingPlatformId = null;
      fighter.coyoteFrames = COYOTE_TIME_FRAMES;
      if (
        fighter.action === 'idle' ||
        fighter.action === 'walk_f' ||
        fighter.action === 'walk_b' ||
        fighter.action === 'crouch' ||
        fighter.action === 'guard'
      ) {
        fighter.action = 'airborne';
        fighter.actionFrame = 0;
      }
    }
  }

  // Gravity & air drag when airborne (paused during horizontal air-dash burst!).
  if (!fighter.grounded) {
    if (!isAirDash) {
      const isAirUltHang =
        fighter.action === 'attack' &&
        fighter.currentMove === 'ultimate' &&
        fighter.actionFrame <= 24 &&
        fighter.vy >= toFixed(-1.5);
      const isUmbrellaGlide =
        fighter.evernightForm &&
        fighter.action === 'airborne' &&
        fighter.vy < 0 &&
        !hasInput(getLatestInput(fighter), InputBits.DOWN);
      fighter.vy -= isAirUltHang
        ? fpMul(def.gravity, toFixed(0.22))
        : isUmbrellaGlide
          ? fpMul(def.gravity, toFixed(0.52))
          : def.gravity;
      if (isUmbrellaGlide && fighter.vy < toFixed(-3.1)) {
        fighter.vy = toFixed(-3.1);
      }
      if (fighter.vx !== 0) {
        const drag = AIR_FRICTION;
        if (fpAbs(fighter.vx) <= drag) fighter.vx = 0;
        else fighter.vx -= fpSign(fighter.vx) * drag;
      }
    }

    // Check one-way elevated architectural platform landing when descending!
    if (fighter.vy <= 0 && fighter.dropThroughFrames === 0 && platforms.length > 0) {
      let landedPlat: PlatformDef | null = null;
      for (const plat of platforms) {
        const platX = getPlatformPositionAtFrame(plat, frame).x;
        if (
          prevY >= plat.y &&
          fighter.y <= plat.y &&
          fighter.x >= platX - PLATFORM_FOOT_MARGIN &&
          fighter.x <= platX + plat.width + PLATFORM_FOOT_MARGIN
        ) {
          if (!landedPlat || plat.y > landedPlat.y) {
            landedPlat = plat;
          }
        }
      }
      if (landedPlat) {
        onFighterLand(fighter, def, landedPlat.y, landedPlat.id, events);
      }
    }
  }

  // Main terrain floor landing (contour-aware: plazas, stairs, ramps!).
  if (fighter.y <= groundY) {
    onFighterLand(fighter, def, groundY, null, events);
  }

  // Interactive Stage Bounce Pads (Penacony Dream Bubbles & Herta Anti-Grav Jump Pads)!
  // Holding DOWN lets a fighter pass over a bounce pad cleanly without launching.
  if (
    bouncePads.length > 0 &&
    fighter.vy <= toFixed(2) &&
    !hasInput(getLatestInput(fighter), InputBits.DOWN) &&
    fighter.action !== 'ko' &&
    fighter.action !== 'victory' &&
    fighter.action !== 'hitstun' &&
    fighter.action !== 'knockdown' &&
    fighter.action !== 'weakness_broken'
  ) {
    for (const pad of bouncePads) {
      if (
        fpAbs(fighter.x - pad.x) <= pad.halfWidth &&
        fighter.y >= pad.y - toFixed(10) &&
        fighter.y <= pad.y + toFixed(22)
      ) {
        fighter.y = pad.y + toFixed(4);
        fighter.vy = pad.launchVy;
        fighter.grounded = false;
        fighter.standingPlatformId = null;
        fighter.coyoteFrames = 0;
        fighter.airJumpsRemaining = MAX_AIR_JUMPS;
        fighter.airDashesRemaining = MAX_AIR_DASHES;
        if (
          fighter.action === 'idle' ||
          fighter.action === 'walk_f' ||
          fighter.action === 'walk_b' ||
          fighter.action === 'crouch' ||
          fighter.action === 'guard' ||
          fighter.action === 'turn' ||
          fighter.action === 'dash_f' ||
          fighter.action === 'dash_b' ||
          fighter.action === 'jump_squat'
        ) {
          fighter.action = 'airborne';
          fighter.actionFrame = 0;
        }
        events.push({
          type: 'bounce_pad',
          player: fighter.playerIndex,
          x: pad.x,
          y: pad.y + toFixed(16),
          kind: pad.kind,
        });
        break;
      }
    }
  }

  // Ground friction when grounded and not actively walking/dashing.
  if (
    fighter.grounded &&
    fighter.action !== 'walk_f' &&
    fighter.action !== 'walk_b' &&
    fighter.action !== 'dash_f' &&
    fighter.action !== 'dash_b'
  ) {
    if (fpAbs(fighter.vx) <= GROUND_FRICTION) {
      fighter.vx = 0;
    } else {
      fighter.vx -= fpSign(fighter.vx) * GROUND_FRICTION;
    }
  }
}

function stepProjectiles(state: GameState, stage: StageDef | undefined): void {
  const remaining: ProjectileState[] = [];
  const minX = getStageMinX(stage);
  const maxX = getStageMaxX(stage);
  for (const p of state.projectiles) {
    if (p.detonatingFrames && p.detonatingFrames > 0) {
      p.detonatingFrames -= 1;
      if (p.detonatingFrames > 0) {
        remaining.push(p);
      }
      continue;
    }

    if (p.homing && p.hitsRemaining > 0) {
      const target = state.fighters[p.owner === 0 ? 1 : 0];
      const tx = target.x;
      const ty = target.y + toFixed(38);
      const dx = tx - p.x;
      const dy = ty - p.y;
      const accel = toFixed(0.42);
      const maxSpeedX = toFixed(6.8);
      const maxSpeedY = toFixed(5.2);
      p.vx = fpClamp(p.vx + fpSign(dx) * accel, -maxSpeedX, maxSpeedX);
      p.vy = fpClamp(p.vy + fpSign(dy) * accel, -maxSpeedY, maxSpeedY);
      if (p.vx > 0) p.facing = 1;
      else if (p.vx < 0) p.facing = -1;
    }

    p.x += p.vx;
    p.y += p.vy;
    p.lifetime -= 1;
    if (p.hitCooldown > 0) p.hitCooldown -= 1;

    const projGround = getStageGroundY(stage, p.x);
    if (
      p.lifetime > 0 &&
      p.hitsRemaining > 0 &&
      p.x >= minX - toFixed(60) &&
      p.x <= maxX + toFixed(60) &&
      p.y >= projGround - toFixed(28)
    ) {
      remaining.push(p);
    }
  }
  state.projectiles = remaining;
}

function isDefenderUntargetable(defender: FighterState): boolean {
  return (
    defender.invincibleFrames > 0 ||
    (defender.action === 'knockdown' && defender.toughness === 0)
  );
}

function isPassThroughActive(f: FighterState, def: FighterDef): boolean {
  if (f.action === 'dash_f' || f.action === 'dash_b') return true;
  if (!def.hasIaijutsu || f.action !== 'attack' || !f.currentMove) return false;
  if (f.currentMove === 'heavy' && f.actionFrame >= 10 && f.actionFrame <= 20) return true;
  if (f.currentMove === 'skill' && f.actionFrame >= 5 && f.actionFrame <= 15) return true;
  if (f.currentMove === 'parry_counter' && f.actionFrame >= 5 && f.actionFrame <= 16) return true;
  if (f.currentMove === 'ultimate' && f.actionFrame >= 10 && f.actionFrame <= 24) return true;
  return false;
}

function detonateSakuraMark(
  state: GameState,
  attacker: FighterState,
  defender: FighterState,
  events: SimEvent[],
): void {
  if (defender.sakuraMarkTimer <= 0 || defender.action === 'ko') return;
  if (defender.invincibleFrames > 0) {
    defender.sakuraMarkTimer = 0;
    defender.sakuraMarkOwner = -1;
    defender.sakuraMarkAutoDetonate = false;
    defender.sakuraMarkDouble = false;
    return;
  }
  const isDouble = defender.sakuraMarkDouble;
  defender.sakuraMarkTimer = 0;
  defender.sakuraMarkOwner = -1;
  defender.sakuraMarkAutoDetonate = false;
  defender.sakuraMarkDouble = false;
  defender.sakuraDetonateAnimFrames = animFrames(4); // Exact 4f @ 12 FPS explosion!

  const rawDmg = isDouble ? 112 : 64;
  const dmg = applyPuppetDamageReduction(defender, rawDmg);
  const tough = isDouble ? 26 : 16;
  defender.hp = Math.max(0, defender.hp - dmg);
  defender.comboCount += 1;
  defender.comboDamage += dmg;

  let brokeNow = false;
  if (defender.action !== 'weakness_broken' && defender.toughness > 0) {
    defender.toughness = Math.max(0, defender.toughness - tough);
    defender.toughnessRegenCooldown = TOUGHNESS_REGEN_DELAY;
    if (defender.toughness === 0) brokeNow = true;
  }

  const pushDir: 1 | -1 = defender.x >= attacker.x ? 1 : -1;
  defender.vx = pushDir * (isDouble ? toFixed(5.8) : toFixed(3.6));
  const inForcedBreakKnockdown = defender.action === 'knockdown' && defender.toughness === 0;
  if (isDouble) {
    defender.vy = toFixed(4.8);
    defender.grounded = false;
    defender.standingPlatformId = null;
    if (!brokeNow && !inForcedBreakKnockdown) {
      defender.action = 'knockdown';
      defender.actionFrame = 0;
      defender.stunFrames = KNOCKDOWN_FRAMES;
    }
  } else if (defender.action !== 'weakness_broken' && !inForcedBreakKnockdown) {
    defender.action = 'hitstun';
    defender.actionFrame = 0;
    defender.stunFrames = Math.max(defender.stunFrames, 20);
  }

  state.hitstopFrames = Math.max(state.hitstopFrames, isDouble ? 8 : 5);
  events.push({
    type: 'sakura_detonate',
    attacker: attacker.playerIndex,
    defender: defender.playerIndex,
    x: defender.x,
    y: defender.y + toFixed(40),
    damage: dmg,
    doubleDamage: isDouble,
  });

  if (brokeNow && defender.hp > 0) {
    triggerWeaknessBreak(state, attacker, defender, defender.x, defender.y + toFixed(40), 'physical', events);
  }
}

function stepSakuraMarks(state: GameState, events: SimEvent[]): void {
  if (state.parryFlashFrames > 0) {
    state.parryFlashFrames -= 1;
  }
  for (let i = 0; i < 2; i++) {
    const f = state.fighters[i]!;
    if (f.sakuraDetonateAnimFrames > 0) {
      f.sakuraDetonateAnimFrames -= 1;
    }
    if (f.sakuraMarkTimer > 0) {
      f.sakuraMarkTimer -= 1;
      if (f.sakuraMarkTimer === 0 && f.sakuraMarkAutoDetonate && f.sakuraMarkOwner !== -1) {
        f.sakuraMarkTimer = 1;
        const owner = state.fighters[f.sakuraMarkOwner]!;
        detonateSakuraMark(state, owner, f, events);
      } else if (f.sakuraMarkTimer === 0) {
        f.sakuraMarkOwner = -1;
        f.sakuraMarkAutoDetonate = false;
        f.sakuraMarkDouble = false;
      }
    }
  }
}

function applyPendingHits(
  state: GameState,
  pendingHits: PendingHit[],
  defs: readonly [FighterDef, FighterDef],
  events: SimEvent[],
): void {
  let maxHitstop = 0;
  const awardedSpVolleys = new Set<number>();

  for (const hit of pendingHits) {
    const attacker = state.fighters[hit.attackerIdx];
    const defender = state.fighters[hit.defenderIdx];

    if (isDefenderUntargetable(defender) || defender.action === 'ko') {
      continue;
    }

    const attackerPosX = hit.sourceProjectileId !== undefined ? hit.x : attacker.x;
    const blocked = canGuardIncoming(defender);
    const pushDir = defender.x >= attackerPosX ? 1 : -1;

    if (blocked && defender.guardJustPressedFrames > 0) {
      // --- PERFECT GUARD PARRY (and Feiying's 150ms Foresight Counter-Iaijutsu!) ---
      defender.guardJustPressedFrames = 0;
      addFighterEnergy(defender, PERFECT_GUARD_ENERGY_GAIN);
      if (defender.sp < MAX_SP) {
        defender.sp = Math.min(MAX_SP, defender.sp + PERFECT_GUARD_SP_GAIN);
        events.push({ type: 'sp_gain', player: defender.playerIndex, sp: defender.sp });
      }
      const dDef = defs[hit.defenderIdx];
      if (dDef.hasIaijutsu && dDef.moves.parry_counter) {
        defender.facing = (attacker.x >= defender.x ? 1 : -1) as 1 | -1;
        state.parryFlashFrames = animFrames(3); // Exact 3f @ 12 FPS cross-star flare!
        state.parryFlashX = hit.x;
        state.parryFlashY = hit.y;
        maxHitstop = Math.max(maxHitstop, PERFECT_GUARD_HITSTOP);
        events.push({
          type: 'perfect_guard',
          defender: hit.defenderIdx,
          attacker: hit.attackerIdx,
          x: hit.x,
          y: hit.y,
        });
        startMove(state, defender, dDef, 'parry_counter', events);
        continue;
      }

      defender.action = 'blockstun';
      defender.actionFrame = 0;
      defender.stunFrames = Math.min(4, hit.blockstun);
      defender.vx = pushDir * toFixed(1.4);
      if (hit.sourceProjectileId === undefined) {
        attacker.vx = -pushDir * toFixed(3.2);
      }
      attacker.lastFrameAdvantage = defender.stunFrames - hit.attackerRemainingFrames;
      maxHitstop = Math.max(maxHitstop, PERFECT_GUARD_HITSTOP);

      events.push({
        type: 'perfect_guard',
        defender: hit.defenderIdx,
        attacker: hit.attackerIdx,
        x: hit.x,
        y: hit.y,
      });
      continue;
    }

    // SP gain on normal connect (hit or standard guard).
    if (hit.spGainOnConnect > 0 && attacker.sp < MAX_SP) {
      attacker.sp = Math.min(MAX_SP, attacker.sp + hit.spGainOnConnect);
      events.push({ type: 'sp_gain', player: attacker.playerIndex, sp: attacker.sp });
    }

    if (blocked) {
      const rawChip = Math.min(hit.chipDamage, Math.max(0, defender.hp - 1));
      const appliedChip =
        rawChip > 0
          ? Math.min(applyPuppetDamageReduction(defender, rawChip), Math.max(0, defender.hp - 1))
          : 0;
      defender.hp -= appliedChip;
      const blockedToughnessLoss =
        hit.toughnessDamage > 0 ? Math.max(1, Math.trunc((hit.toughnessDamage * 20) / 100)) : 0;
      defender.toughness = Math.max(0, defender.toughness - blockedToughnessLoss);
      defender.toughnessRegenCooldown = TOUGHNESS_REGEN_DELAY;

      addFighterEnergy(attacker, hit.energyGainOnBlock);
      addFighterEnergy(defender, Math.trunc(hit.energyGainOnBlock / 2) + 2);

      defender.vx = pushDir * Math.trunc((hit.knockbackX * 70) / 100);
      defender.action = 'blockstun';
      defender.actionFrame = 0;
      defender.stunFrames = hit.blockstun;
      attacker.lastFrameAdvantage = hit.blockstun - hit.attackerRemainingFrames;

      maxHitstop = Math.max(maxHitstop, Math.max(3, Math.trunc(hit.hitstop * 0.75)));

      events.push({
        type: 'hit',
        attacker: hit.attackerIdx,
        defender: hit.defenderIdx,
        x: hit.x,
        y: hit.y,
        damage: appliedChip,
        heavy: hit.heavy,
        combo: 0,
        blocked: true,
        element: hit.element,
      });

      if (defender.toughness === 0 && defender.hp > 0) {
        triggerWeaknessBreak(state, attacker, defender, hit.x, hit.y, hit.element, events);
        maxHitstop = Math.max(maxHitstop, WEAKNESS_BREAK_HITSTOP);
      }
    } else {
      const comboIdx = defender.comboCount;
      const scalePct = Math.max(
        COMBO_SCALING_MIN_PCT,
        100 - comboIdx * COMBO_SCALING_STEP_PCT,
      );
      const baseScaledDamage = Math.max(1, Math.trunc((hit.damage * scalePct) / 100));
      const scaledDamage = applyPuppetDamageReduction(defender, baseScaledDamage);

      defender.hp = Math.max(0, defender.hp - scaledDamage);
      defender.comboCount += 1;
      defender.comboDamage += scaledDamage;

      let brokeNow = false;
      if (defender.action !== 'weakness_broken' && defender.toughness > 0) {
        defender.toughness = Math.max(0, defender.toughness - hit.toughnessDamage);
        defender.toughnessRegenCooldown = TOUGHNESS_REGEN_DELAY;
        if (defender.toughness === 0) {
          brokeNow = true;
        }
      }

      addFighterEnergy(attacker, hit.energyGainOnHit);
      addFighterEnergy(defender, Math.trunc((Math.trunc(hit.energyGainOnHit * 0.7) + 3) / 2));

      defender.currentMove = null;
      defender.moveHasConnected = false;
      defender.moveHitMask = 0;
      defender.moveHasHitPuppet = false;
      defender.movePuppetHitMask = 0;
      defender.heavyHoldFrames = 0;
      defender.moveChargeFrames = 0;
      defender.vx = pushDir * hit.knockbackX;
      if (hit.knockbackY > 0) {
        defender.vy = hit.knockbackY;
        defender.grounded = false;
        defender.standingPlatformId = null;
      }

      const wasBrokenBeforeHit = defender.action === 'weakness_broken';
      if (hit.causesKnockdown && !brokeNow) {
        defender.action = 'knockdown';
        defender.actionFrame = 0;
        defender.stunFrames = KNOCKDOWN_FRAMES;
        defender.evernightForm = false;
      } else {
        defender.action = 'hitstun';
        defender.actionFrame = 0;
        defender.stunFrames = wasBrokenBeforeHit ? Math.max(defender.stunFrames, hit.hitstun) : hit.hitstun;
      }

      // March 7th / Evernight 「忆质」 gain, 「冰封留影」 mark & Jellyfish detonation!
      const aDef = defs[hit.attackerIdx];
      if (hit.spGainOnHit && hit.spGainOnHit > 0) {
        const vk = hit.sourceVolleyId ?? -1;
        if (vk === -1 || !awardedSpVolleys.has(vk)) {
          if (vk !== -1) {
            awardedSpVolleys.add(vk);
            for (const other of state.projectiles) {
              if (other.owner === attacker.playerIndex && other.volleyId === vk) {
                other.spGainOnHit = 0;
              }
            }
          }
          if (attacker.sp < MAX_SP) {
            attacker.sp = Math.min(MAX_SP, attacker.sp + hit.spGainOnHit);
            events.push({ type: 'sp_gain', player: attacker.playerIndex, sp: attacker.sp });
          }
        }
      }
      if (hit.memoriaGainOnHit && aDef.hasDualForm) {
        attacker.memoria = Math.min(MAX_MEMORIA, attacker.memoria + hit.memoriaGainOnHit);
      }
      if (hit.plantsIceMark && defender.hp > 0) {
        defender.iceMarkTimer = 300;
        defender.iceMarkOwner = attacker.playerIndex;
        defender.shutterVfxFrames = animFrames(2);
        defender.shutterVfxKind = 'mark';
      }
      if (
        hit.detonatesIceMark &&
        defender.hp > 0 &&
        defender.iceMarkTimer > 0 &&
        defender.iceMarkOwner === attacker.playerIndex
      ) {
        defender.iceMarkTimer = 0;
        defender.iceMarkOwner = -1;
        const detonateDmg = applyPuppetDamageReduction(defender, 95);
        defender.hp = Math.max(0, defender.hp - detonateDmg);
        defender.comboCount += 1;
        defender.comboDamage += detonateDmg;
        defender.shutterVfxFrames = animFrames(3);
        defender.shutterVfxKind = 'detonate';
        defender.vx = pushDir * toFixed(5.2);
        defender.vy = toFixed(4.8);
        defender.grounded = false;
        defender.standingPlatformId = null;
        if (!wasBrokenBeforeHit && defender.toughness > 0) {
          defender.toughness = Math.max(0, defender.toughness - 24);
          defender.toughnessRegenCooldown = TOUGHNESS_REGEN_DELAY;
          if (defender.toughness === 0) brokeNow = true;
        }
        events.push({
          type: 'ice_mark_detonate',
          attacker: attacker.playerIndex,
          defender: defender.playerIndex,
          x: defender.x,
          y: defender.y + toFixed(40),
          damage: detonateDmg,
        });
      }

      attacker.lastFrameAdvantage = hit.hitstun - hit.attackerRemainingFrames;
      maxHitstop = Math.max(maxHitstop, hit.hitstop);

      events.push({
        type: 'hit',
        attacker: hit.attackerIdx,
        defender: hit.defenderIdx,
        x: hit.x,
        y: hit.y,
        damage: scaledDamage,
        heavy: hit.heavy,
        combo: defender.comboCount,
        blocked: false,
        element: hit.element,
      });

      // Feiying 「绯樱印记」 planting & delayed sheathing detonations!
      if (aDef.hasIaijutsu && defender.hp > 0 && hit.sourceMoveId) {
        if (hit.sourceMoveId === 'heavy') {
          if (defender.sakuraMarkTimer > 0 && defender.sakuraMarkOwner === attacker.playerIndex) {
            // Target already carries Feiying's Sakura Mark -> trigger delayed sheathing explosion 2nd hit!
            defender.sakuraMarkTimer = 18;
            defender.sakuraMarkAutoDetonate = true;
          } else {
            // Unmarked target -> deal 1 hit and plant persistent Sakura Mark (no follow-up explosion).
            defender.sakuraMarkOwner = attacker.playerIndex;
            defender.sakuraMarkTimer = 120;
            defender.sakuraMarkAutoDetonate = false;
            defender.sakuraMarkDouble = false;
          }
        } else if (hit.sourceMoveId === 'skill') {
          if (hit.isFollowUpHitInMove) {
            // Follow-up hit within the same Skill cast (e.g. Frame 5 rear reverse-slash):
            // keep any newly planted Sakura Mark intact instead of self-detonating immediately!
            if (defender.sakuraMarkTimer > 0 && defender.sakuraMarkOwner === attacker.playerIndex) {
              defender.sakuraMarkTimer = Math.max(defender.sakuraMarkTimer, 90);
            }
          } else if (defender.sakuraMarkTimer > 0 && defender.sakuraMarkOwner === attacker.playerIndex) {
            detonateSakuraMark(state, attacker, defender, events);
          } else {
            defender.sakuraMarkOwner = attacker.playerIndex;
            defender.sakuraMarkTimer = 90; // 1.5s persistent mark ready for 2nd-press detonation!
            defender.sakuraMarkAutoDetonate = false;
            defender.sakuraMarkDouble = false;
          }
        } else if (hit.sourceMoveId === 'parry_counter') {
          defender.sakuraMarkOwner = attacker.playerIndex;
          defender.sakuraMarkTimer = 16; // Explodes on F6 scabbard click for DOUBLE damage!
          defender.sakuraMarkAutoDetonate = true;
          defender.sakuraMarkDouble = true;
        } else if (hit.sourceMoveId === 'ultimate') {
          defender.sakuraMarkOwner = attacker.playerIndex;
          defender.sakuraMarkTimer = 14; // Explodes on F8 scabbard click across full screen!
          defender.sakuraMarkAutoDetonate = true;
          defender.sakuraMarkDouble = true;
        }
      }

      if (brokeNow && defender.hp > 0) {
        triggerWeaknessBreak(state, attacker, defender, hit.x, hit.y, hit.element, events);
        maxHitstop = Math.max(maxHitstop, WEAKNESS_BREAK_HITSTOP);
      }
    }
  }

  if (maxHitstop > 0) {
    state.hitstopFrames = Math.max(state.hitstopFrames, maxHitstop);
  }
}

function triggerWeaknessBreak(
  state: GameState,
  attacker: FighterState,
  defender: FighterState,
  x: number,
  y: number,
  element: ElementType,
  events: SimEvent[],
): void {
  nextUint32(state);
  const rawBonus = Math.max(1, Math.trunc((defender.maxHp * WEAKNESS_BREAK_BONUS_HP_PCT) / 100));
  const bonus = applyPuppetDamageReduction(defender, rawBonus);
  defender.hp = Math.max(0, defender.hp - bonus);
  defender.comboDamage += bonus;
  defender.action = 'knockdown';
  defender.actionFrame = 0;
  defender.stunFrames = KNOCKDOWN_FRAMES;
  defender.evernightForm = false;
  defender.grounded = false;
  defender.standingPlatformId = null;
  defender.vx = (defender.x >= attacker.x ? 1 : -1) * toFixed(3.8);
  defender.vy = toFixed(5.2);
  addFighterEnergy(attacker, 12);

  events.push({
    type: 'weakness_break',
    attacker: attacker.playerIndex,
    defender: defender.playerIndex,
    x,
    y,
    bonusDamage: bonus,
    element,
  });
}

function applyDamageToPuppet(
  state: GameState,
  ownerIdx: PlayerIndex,
  attackerIdx: PlayerIndex,
  damage: number,
  contactX: number,
  contactY: number,
  element: ElementType,
  heavy: boolean,
  hitstop: number,
  energyGain: number,
  events: SimEvent[],
): void {
  const owner = state.fighters[ownerIdx];
  const attacker = state.fighters[attackerIdx];
  const puppet = owner.puppet;
  if (!puppet || !puppet.active || puppet.hp <= 0) return;

  // Garmentmaker has SUPER ARMOR (霸体): takes full damage & flashes without hitstun or interruption!
  puppet.hp = Math.max(0, puppet.hp - damage);
  puppet.hitFlashFrames = 8;

  addFighterEnergy(attacker, energyGain);
  state.hitstopFrames = Math.max(state.hitstopFrames, Math.max(2, Math.trunc(hitstop / 2)));

  events.push({
    type: 'hit',
    attacker: attackerIdx,
    defender: ownerIdx,
    x: contactX,
    y: contactY,
    damage,
    heavy,
    combo: 0,
    blocked: false,
    element,
  });

  if (puppet.hp <= 0) {
    puppet.hp = 0;
    puppet.active = false;
    puppet.pendingCoopDelay = 0;
    if (owner.action === 'puppet_hold') {
      owner.action = 'idle';
      owner.actionFrame = 0;
    }
    events.push({
      type: 'puppet_break',
      owner: ownerIdx,
      x: puppet.x,
      y: puppet.y + toFixed(36),
    });
  }
}

function resolveCombatHits(
  state: GameState,
  defs: readonly [FighterDef, FighterDef],
  events: SimEvent[],
): void {
  const pendingHits: PendingHit[] = [];

  for (let i = 0; i < 2; i++) {
    const attackerIdx = i as PlayerIndex;
    const defenderIdx = (1 - i) as PlayerIndex;
    const attacker = state.fighters[attackerIdx];
    const defender = state.fighters[defenderIdx];
    const aDef = defs[attackerIdx];
    const dDef = defs[defenderIdx];

    if (
      attacker.action !== 'attack' ||
      !attacker.currentMove
    ) {
      continue;
    }

    const move = getFighterMoveDef(attacker, aDef, attacker.currentMove);
    if (!move) continue;

    const activeWindows = getActiveHitboxWindows(attacker, aDef);
    if (activeWindows.length === 0) continue;

    // 1a. Check melee hit against defender's active Garmentmaker (500 HP + Super Armor)!
    const defPuppet = defender.puppet;
    if (defPuppet && defPuppet.active && defPuppet.hp > 0) {
      const puppetBox = getPuppetHurtbox(defPuppet);
      for (const entry of activeWindows) {
        const groupBit = 1 << entry.hitGroup;
        if ((attacker.movePuppetHitMask & groupBit) !== 0) continue;
        if (aabbIntersects(entry.aabb, puppetBox)) {
          const contact = aabbOverlapCenter(entry.aabb, puppetBox);
          const enhancedPct =
            attacker.enhancedFrames > 0 ? move.enhancedDamageBonusPct ?? 0 : 0;
          const chargePct =
            move.charge && attacker.moveChargeFrames > 0
              ? 100 +
                Math.trunc(
                  (attacker.moveChargeFrames * (move.charge.maxDamagePct - 100)) /
                    move.charge.maxChargeFrames,
                )
              : aDef.hasDualForm && attacker.evernightForm && move.id === 'light_3' && attacker.moveChargeFrames > 0
                ? 100 + attacker.moveChargeFrames
                : 100;
          const baseDamage = entry.window.damage ?? move.damage;
          const chargedDamage = Math.trunc((baseDamage * chargePct) / 100);
          const finalDamage = Math.trunc((chargedDamage * (100 + enhancedPct)) / 100);
          attacker.moveHasHitPuppet = true;
          attacker.movePuppetHitMask |= groupBit;
          applyDamageToPuppet(
            state,
            defenderIdx,
            attackerIdx,
            finalDamage,
            contact.x,
            contact.y,
            aDef.element,
            move.id === 'heavy' || move.id === 'skill' || move.id === 'ultimate',
            (entry.window.hitstop ?? move.hitstop) + (chargePct >= 180 ? 2 : 0),
            Math.trunc(move.energyGainOnHit / 2),
            events,
          );
          break;
        }
      }
    }

    if (isDefenderUntargetable(defender)) {
      continue;
    }

    const hurtbox = getFighterHurtbox(defender, dDef);
    for (const entry of activeWindows) {
      const groupBit = 1 << entry.hitGroup;
      if ((attacker.moveHitMask & groupBit) !== 0) continue;
      if (aabbIntersects(entry.aabb, hurtbox)) {
        const contact = aabbOverlapCenter(entry.aabb, hurtbox);
        const enhancedPct =
          attacker.enhancedFrames > 0 ? move.enhancedDamageBonusPct ?? 0 : 0;
        const enhancedTough =
          attacker.enhancedFrames > 0 ? move.enhancedToughnessBonus ?? 0 : 0;
        const chargePct =
          move.charge && attacker.moveChargeFrames > 0
            ? 100 +
              Math.trunc(
                (attacker.moveChargeFrames * (move.charge.maxDamagePct - 100)) /
                  move.charge.maxChargeFrames,
              )
            : aDef.hasDualForm && attacker.evernightForm && move.id === 'light_3' && attacker.moveChargeFrames > 0
              ? 100 + attacker.moveChargeFrames
              : 100;
        const chargeToughPct = 100 + Math.trunc((chargePct - 100) / 2);

        const baseDamage = entry.window.damage ?? move.damage;
        const chargedDamage = Math.trunc((baseDamage * chargePct) / 100);
        const finalDamage = Math.trunc((chargedDamage * (100 + enhancedPct)) / 100);
        const chargedChip = Math.trunc(((entry.window.chipDamage ?? move.chipDamage) * chargePct) / 100);
        const chargedTough = Math.trunc(((entry.window.toughnessDamage ?? move.toughnessDamage) * chargeToughPct) / 100);
        const priorHitInMove = attacker.moveHasConnected;
        attacker.moveHasConnected = true;
        attacker.moveHitMask |= groupBit;

        pendingHits.push({
          attackerIdx,
          defenderIdx,
          x: contact.x,
          y: contact.y,
          damage: finalDamage,
          chipDamage: chargedChip,
          toughnessDamage: chargedTough + enhancedTough,
          guardToughnessDamage:
            (entry.window.guardToughnessDamage ?? move.guardToughnessDamage) +
            Math.trunc(enhancedTough / 2),
          hitstun: entry.window.hitstun ?? move.hitstun,
          blockstun: entry.window.blockstun ?? move.blockstun,
          hitstop: (entry.window.hitstop ?? move.hitstop) + (chargePct >= 180 ? 2 : 0),
          knockbackX: entry.window.knockbackX ?? move.knockbackX,
          knockbackY: entry.window.knockbackY ?? move.knockbackY,
          causesKnockdown: Boolean(move.causesKnockdown),
          spGainOnConnect: priorHitInMove ? 0 : move.spGainOnConnect,
          energyGainOnHit: priorHitInMove
            ? Math.trunc(move.energyGainOnHit / 2)
            : move.energyGainOnHit,
          energyGainOnBlock: priorHitInMove
            ? Math.trunc(move.energyGainOnBlock / 2)
            : move.energyGainOnBlock,
          attackerRemainingFrames: Math.max(0, move.totalFrames - attacker.actionFrame),
          heavy: move.id === 'heavy' || move.id === 'skill' || move.id === 'ultimate' || move.id === 'parry_counter',
          element: aDef.element,
          sourceMoveId: move.id,
          isFollowUpHitInMove: priorHitInMove,
        });
        break;
      }
    }
  }

  for (const proj of state.projectiles) {
    if (proj.hitsRemaining <= 0 || proj.hitCooldown > 0) continue;
    const defenderIdx = (1 - proj.owner) as PlayerIndex;
    const defender = state.fighters[defenderIdx];
    const pBox = getProjectileHitbox(proj);

    // 2a. Check projectile hit against defender's active Garmentmaker (500 HP + Super Armor)!
    const defPuppet = defender.puppet;
    if (defPuppet && defPuppet.active && defPuppet.hp > 0) {
      const puppetBox = getPuppetHurtbox(defPuppet);
      if (aabbIntersects(pBox, puppetBox)) {
        const contact = aabbOverlapCenter(pBox, puppetBox);
        proj.hitsRemaining -= 1;
        proj.hitCooldown = 6;
        applyDamageToPuppet(
          state,
          defenderIdx,
          proj.owner,
          proj.damage,
          contact.x,
          contact.y,
          proj.element,
          true,
          proj.hitstop,
          4,
          events,
        );
        if (proj.hitsRemaining <= 0) continue;
      }
    }

    if (isDefenderUntargetable(defender)) continue;

    const hurtbox = getFighterHurtbox(defender, defs[defenderIdx]);
    if (aabbIntersects(pBox, hurtbox)) {
      const contact = aabbOverlapCenter(pBox, hurtbox);
      proj.hitsRemaining -= 1;
      proj.hitCooldown = 6;
      if (proj.visualKind === 'jellyfish') {
        proj.detonatingFrames = animFrames(3);
        proj.hitsRemaining = 0;
        proj.vx = 0;
        proj.vy = 0;
      }

      pendingHits.push({
        attackerIdx: proj.owner,
        defenderIdx,
        x: contact.x,
        y: contact.y,
        damage: proj.damage,
        chipDamage: proj.chipDamage,
        toughnessDamage: proj.toughnessDamage,
        guardToughnessDamage: proj.guardToughnessDamage,
        hitstun: proj.hitstun,
        blockstun: proj.blockstun,
        hitstop: proj.hitstop,
        knockbackX: proj.knockbackX,
        knockbackY: proj.knockbackY,
        causesKnockdown: false,
        spGainOnConnect: 0,
        energyGainOnHit: 7,
        energyGainOnBlock: 3,
        attackerRemainingFrames: 0,
        heavy: true,
        element: proj.element,
        sourceProjectileId: proj.id,
        plantsIceMark: proj.plantsIceMark,
        detonatesIceMark: proj.detonatesIceMark,
        memoriaGainOnHit: proj.memoriaGainOnHit,
        spGainOnHit: proj.spGainOnHit,
        sourceVolleyId: proj.volleyId,
      });
    }
  }

  // Check independent Memosprite Puppet active melee hitboxes (Scissor / Co-op / Ult)!
  for (let i = 0; i < 2; i++) {
    const ownerIdx = i as PlayerIndex;
    const defenderIdx = (1 - i) as PlayerIndex;
    const owner = state.fighters[ownerIdx];
    const defender = state.fighters[defenderIdx];
    const puppet = owner.puppet;
    if (!puppet || !puppet.active || puppet.hasHitCurrentAction) {
      continue;
    }

    let active = false;
    let dmg = 0;
    let chip = 0;
    let tough = 0;
    let gTough = 0;
    let hStun = 20;
    let bStun = 12;
    let hStop = 6;
    let kbX = toFixed(4.2);
    let kbY = toFixed(1.6);
    let boxW = toFixed(64);
    let boxH = toFixed(56);
    let boxOffX = toFixed(8);

    if (puppet.action === 'scissor' && puppet.actionFrame >= 6 && puppet.actionFrame <= 15) {
      active = true;
      dmg = 94;
      chip = 14;
      tough = 24;
      gTough = 12;
      hStun = 22;
      bStun = 14;
      hStop = 7;
      kbX = toFixed(4.8);
      kbY = toFixed(2.4);
      boxW = toFixed(66);
      boxH = toFixed(58);
      boxOffX = toFixed(6);
    } else if (puppet.action === 'coop' && puppet.actionFrame >= 6 && puppet.actionFrame <= 15) {
      active = true;
      dmg = owner.enhancedFrames > 0 ? 52 : 96;
      chip = 12;
      tough = owner.enhancedFrames > 0 ? 12 : 24;
      gTough = 10;
      hStun = 20;
      bStun = 12;
      hStop = 6;
      kbX = toFixed(4.0);
      kbY = toFixed(1.2);
      boxW = toFixed(72);
      boxH = toFixed(54);
      boxOffX = toFixed(10);
    } else if (puppet.action === 'ult' && puppet.actionFrame >= 11 && puppet.actionFrame <= 22) {
      active = true;
      dmg = 112;
      chip = 20;
      tough = 28;
      gTough = 16;
      hStun = 28;
      bStun = 16;
      hStop = 8;
      kbX = toFixed(6.2);
      kbY = toFixed(4.6);
      boxW = toFixed(86);
      boxH = toFixed(70);
      boxOffX = toFixed(-8);
    }

    if (!active) continue;

    const pBox = {
      x: puppet.facing === 1 ? puppet.x + boxOffX : puppet.x - boxOffX - boxW,
      y: Math.max(0, puppet.y - toFixed(6)),
      w: boxW,
      h: boxH,
    };

    // 3a. Mirror-match puppet-vs-puppet hit (Super Armor trade!)
    const oppPuppet = defender.puppet;
    if (oppPuppet && oppPuppet.active && oppPuppet.hp > 0 && aabbIntersects(pBox, getPuppetHurtbox(oppPuppet))) {
      const contact = aabbOverlapCenter(pBox, getPuppetHurtbox(oppPuppet));
      puppet.hasHitCurrentAction = true;
      applyDamageToPuppet(
        state,
        defenderIdx,
        ownerIdx,
        dmg,
        contact.x,
        contact.y,
        defs[ownerIdx].element,
        true,
        hStop,
        4,
        events,
      );
      continue;
    }

    if (isDefenderUntargetable(defender)) continue;

    const hurtbox = getFighterHurtbox(defender, defs[defenderIdx]);
    if (aabbIntersects(pBox, hurtbox)) {
      const contact = aabbOverlapCenter(pBox, hurtbox);
      puppet.hasHitCurrentAction = true;
      pendingHits.push({
        attackerIdx: ownerIdx,
        defenderIdx,
        x: contact.x,
        y: contact.y,
        damage: dmg,
        chipDamage: chip,
        toughnessDamage: tough,
        guardToughnessDamage: gTough,
        hitstun: hStun,
        blockstun: bStun,
        hitstop: hStop,
        knockbackX: kbX,
        knockbackY: kbY,
        causesKnockdown: false,
        spGainOnConnect: 0,
        energyGainOnHit: 8,
        energyGainOnBlock: 4,
        attackerRemainingFrames: 0,
        heavy: true,
        element: defs[ownerIdx].element,
      });
    }
  }

  if (pendingHits.length > 0) {
    applyPendingHits(state, pendingHits, defs, events);
  }
}

function isNeutralGroundedForVictory(f: FighterState): boolean {
  return (
    f.grounded &&
    (f.action === 'idle' ||
      f.action === 'walk_f' ||
      f.action === 'walk_b' ||
      f.action === 'crouch' ||
      f.action === 'guard')
  );
}

function enterVictoryPose(winner: FighterState): void {
  if (winner.toughness === 0) {
    winner.toughness = winner.maxToughness;
    winner.toughnessRegenCooldown = 0;
  }
  winner.currentMove = null;
  winner.moveHasConnected = false;
  winner.moveHitMask = 0;
  winner.moveHasHitPuppet = false;
  winner.movePuppetHitMask = 0;
  winner.moveChargeFrames = 0;
  winner.action = 'victory';
  winner.actionFrame = 0;
  winner.vx = 0;
}

function stepRoundOverWinner(winner: FighterState, def: FighterDef): void {
  if (winner.action === 'victory') {
    winner.actionFrame += 1;
    winner.vx = 0;
    return;
  }

  winner.actionFrame += 1;

  if (winner.action === 'attack' && winner.currentMove) {
    const move = def.moves[winner.currentMove];
    if (!move) {
      if (winner.grounded) enterVictoryPose(winner);
      else {
        winner.currentMove = null;
        winner.action = 'airborne';
        winner.actionFrame = 0;
      }
      return;
    }
    if (move.impulses) {
      for (const imp of move.impulses) {
        if (imp.frame === winner.actionFrame) {
          winner.vx = imp.vx * winner.facing;
          if (imp.vy !== 0) {
            winner.vy = imp.vy;
            if (imp.vy > 0) {
              winner.grounded = false;
              winner.standingPlatformId = null;
            }
          }
        }
      }
    }
    if (winner.actionFrame >= move.totalFrames) {
      winner.currentMove = null;
      winner.moveHasConnected = false;
      winner.moveHitMask = 0;
      winner.moveHasHitPuppet = false;
      winner.movePuppetHitMask = 0;
      winner.moveChargeFrames = 0;
      if (winner.grounded) enterVictoryPose(winner);
      else {
        winner.action = 'airborne';
        winner.actionFrame = 0;
      }
    }
    return;
  }

  if (winner.action === 'dash_f' || winner.action === 'dash_b') {
    const maxDur = !winner.grounded ? AIR_DASH_DURATION : def.dashDuration;
    if (winner.actionFrame >= maxDur) {
      if (winner.grounded) enterVictoryPose(winner);
      else {
        winner.action = 'airborne';
        winner.actionFrame = 0;
      }
    }
    return;
  }

  if (winner.action === 'turn') {
    if (winner.actionFrame >= TURN_DURATION_FRAMES) {
      if (winner.grounded) enterVictoryPose(winner);
      else {
        winner.action = 'airborne';
        winner.actionFrame = 0;
      }
    }
    return;
  }

  if (
    winner.action === 'hitstun' ||
    winner.action === 'blockstun' ||
    winner.action === 'knockdown' ||
    winner.action === 'wakeup' ||
    winner.action === 'weakness_broken'
  ) {
    winner.stunFrames -= 1;
    if (winner.stunFrames <= 0 && winner.grounded) {
      enterVictoryPose(winner);
    }
    return;
  }

  if (winner.grounded) {
    enterVictoryPose(winner);
  }
}

function finishRound(
  state: GameState,
  roundWinner: PlayerIndex | -1,
  events: SimEvent[],
): void {
  const f0 = state.fighters[0];
  const f1 = state.fighters[1];

  state.pendingRoundWinner = roundWinner;

  if (roundWinner === 0) {
    f0.roundsWon += 1;
    if (isNeutralGroundedForVictory(f0)) {
      enterVictoryPose(f0);
    }
    f1.currentMove = null;
    f1.moveChargeFrames = 0;
    f1.evernightForm = false;
    f1.action = 'ko';
    f1.actionFrame = 0;
  } else if (roundWinner === 1) {
    f1.roundsWon += 1;
    if (isNeutralGroundedForVictory(f1)) {
      enterVictoryPose(f1);
    }
    f0.currentMove = null;
    f0.moveChargeFrames = 0;
    f0.evernightForm = false;
    f0.action = 'ko';
    f0.actionFrame = 0;
  } else {
    f0.currentMove = null;
    f0.moveChargeFrames = 0;
    f0.evernightForm = false;
    f1.currentMove = null;
    f1.moveChargeFrames = 0;
    f1.evernightForm = false;
    f0.action = 'ko';
    f1.action = 'ko';
    f0.actionFrame = 0;
    f1.actionFrame = 0;
  }

  state.phase = 'round_over';
  state.phaseTimer = ROUND_OVER_FRAMES;
  state.hitstopFrames = 12;
  state.koSlowMoFrames = KO_SLOWMO_FRAMES;
  state.projectiles = [];

  const koTarget = roundWinner === 0 ? f1 : f0;
  events.push({
    type: 'ko',
    winner: roundWinner,
    x: koTarget.x,
    y: koTarget.y + toFixed(42),
  });
}

/**
 * Pure deterministic 60 FPS simulation step with one-way platform collision and anime fighter feel.
 */
export function stepSimulation(
  state: GameState,
  rawInputs: readonly [FrameInput, FrameInput],
  roster: Record<string, FighterDef>,
  stages?: Record<string, StageDef>,
): SimEvent[] {
  const events: SimEvent[] = [];
  const f0 = state.fighters[0];
  const f1 = state.fighters[1];
  const def0 = getDef(roster, f0.fighterId);
  const def1 = getDef(roster, f1.fighterId);
  const defs: readonly [FighterDef, FighterDef] = [def0, def1];
  const stage = stages?.[state.stageId];

  state.frame += 1;

  // Always record sanitized inputs so buffers survive hitstop / superflash freezes.
  const in0 = sanitizeInput(rawInputs[0]);
  const in1 = sanitizeInput(rawInputs[1]);
  pushInputHistory(f0, in0);
  pushInputHistory(f1, in1);

  const inputFrozen = state.superFlashFrames > 0 || state.hitstopFrames > 0;
  if (state.phase === 'fighting') {
    updateInputBuffers(f0, def0, inputFrozen);
    updateInputBuffers(f1, def1, inputFrozen);
  }

  // Super Flash dramatic freeze.
  if (state.superFlashFrames > 0) {
    state.superFlashFrames -= 1;
    if (state.superFlashFrames === 0) {
      state.superFlashOwner = -1;
      state.superFlashMoveName = '';
    }
    return events;
  }

  // Hitstop impact freeze.
  if (state.hitstopFrames > 0) {
    state.hitstopFrames -= 1;
    return events;
  }

  if (state.phase === 'intro') {
    state.phaseTimer -= 1;
    f0.actionFrame += 1;
    f1.actionFrame += 1;
    if (state.phaseTimer <= 0) {
      state.phase = 'fighting';
      events.push({ type: 'round_start', round: state.roundNumber });
    }
    return events;
  }

  if (state.phase === 'round_over') {
    state.phaseTimer -= 1;
    const shouldStepSlow = state.koSlowMoFrames <= 0 || state.koSlowMoFrames % 3 === 0;
    if (state.koSlowMoFrames > 0) {
      state.koSlowMoFrames -= 1;
    }

    if (shouldStepSlow) {
      if (state.pendingRoundWinner === 0) {
        stepRoundOverWinner(f0, def0);
        f1.actionFrame += 1;
      } else if (state.pendingRoundWinner === 1) {
        f0.actionFrame += 1;
        stepRoundOverWinner(f1, def1);
      } else {
        f0.actionFrame += 1;
        f1.actionFrame += 1;
      }
      stepFighterPhysics(f0, def0, stage, state.frame, events);
      stepFighterPhysics(f1, def1, stage, state.frame, events);
      // Avoid even a 1-frame idle flicker after landing out of an airborne finishing blow.
      if (state.pendingRoundWinner === 0 && f0.grounded && f0.action === 'idle') {
        enterVictoryPose(f0);
      } else if (state.pendingRoundWinner === 1 && f1.grounded && f1.action === 'idle') {
        enterVictoryPose(f1);
      }
      if (!isPassThroughActive(f0, def0) && !isPassThroughActive(f1, def1)) {
        resolvePushboxes(f0, def0, f1, def1, stage);
        if (f0.grounded && f0.standingPlatformId === null) f0.y = getStageGroundY(stage, f0.x);
        if (f1.grounded && f1.standingPlatformId === null) f1.y = getStageGroundY(stage, f1.x);
      }
    }

    if (state.phaseTimer <= 0) {
      if (f0.roundsWon >= ROUNDS_TO_WIN) {
        if (f0.action !== 'victory') enterVictoryPose(f0);
        state.phase = 'match_over';
        state.winner = 0;
      } else if (f1.roundsWon >= ROUNDS_TO_WIN) {
        if (f1.action !== 'victory') enterVictoryPose(f1);
        state.phase = 'match_over';
        state.winner = 1;
      } else {
        resetRoundState(state, def0, def1, stage);
      }
    }
    return events;
  }

  if (state.phase === 'match_over') {
    f0.actionFrame += 1;
    f1.actionFrame += 1;
    return events;
  }

  // --- FIGHTING PHASE ---
  if (!state.trainingMode && state.roundTimerFrames > 0) {
    state.roundTimerFrames -= 1;
  }

  stepFighterTimers(f0, state.trainingMode);
  stepFighterTimers(f1, state.trainingMode);

  stepFighterBehavior(state, f0, f1, def0, defs, stage, events);
  stepFighterBehavior(state, f1, f0, def1, defs, stage, events);

  stepFighterPhysics(f0, def0, stage, state.frame, events);
  stepFighterPhysics(f1, def1, stage, state.frame, events);
  if (!isPassThroughActive(f0, def0) && !isPassThroughActive(f1, def1)) {
    resolvePushboxes(f0, def0, f1, def1, stage);
    if (f0.grounded && f0.standingPlatformId === null) f0.y = getStageGroundY(stage, f0.x);
    if (f1.grounded && f1.standingPlatformId === null) f1.y = getStageGroundY(stage, f1.x);
  }

  stepPuppet(f0, f1, def0, stage);
  stepPuppet(f1, f0, def1, stage);
  stepSakuraMarks(state, events);

  stepProjectiles(state, stage);
  resolveCombatHits(state, defs, events);

  if (state.trainingMode) {
    if (f0.hp <= 0) f0.hp = f0.maxHp;
    if (f1.hp <= 0) f1.hp = f1.maxHp;
    return events;
  }

  if (f0.hp <= 0 || f1.hp <= 0) {
    const winner: PlayerIndex | -1 =
      f0.hp <= 0 && f1.hp <= 0 ? -1 : f0.hp <= 0 ? 1 : 0;
    finishRound(state, winner, events);
  } else if (state.roundTimerFrames <= 0) {
    const ratio0 = Math.trunc((f0.hp * 10000) / f0.maxHp);
    const ratio1 = Math.trunc((f1.hp * 10000) / f1.maxHp);
    const winner: PlayerIndex | -1 =
      ratio0 === ratio1 ? -1 : ratio0 > ratio1 ? 0 : 1;
    finishRound(state, winner, events);
  }

  return events;
}
