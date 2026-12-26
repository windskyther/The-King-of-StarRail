import type { FighterDef } from '../types/fighter';
import { getStageGroundY, type StageDef } from '../types/stage';
import type {
  FighterState,
  GameState,
  PlayerIndex,
  ProjectileState,
  PuppetState,
} from '../types/state';
import {
  INPUT_HISTORY_LENGTH,
  MAX_AIR_DASHES,
  MAX_AIR_JUMPS,
  MAX_ENERGY,
  MAX_SP,
  P1_SPAWN_X,
  P2_SPAWN_X,
  ROUND_DURATION_FRAMES,
  ROUND_INTRO_FRAMES,
  STARTING_SP,
} from './constants';

export interface CreateMatchOptions {
  seed?: number;
  stageId?: string;
  stage?: StageDef;
  trainingMode?: boolean;
  skipIntro?: boolean;
}

function createInitialPuppet(spawnX: number, facing: 1 | -1): PuppetState {
  return {
    active: false,
    hp: 500,
    maxHp: 500,
    hitFlashFrames: 0,
    x: spawnX,
    y: 0,
    vx: 0,
    vy: 0,
    facing,
    action: 'idle',
    actionFrame: 0,
    hasHitCurrentAction: false,
    pendingCoopDelay: 0,
    swapBeamFrames: 0,
    swapFromX: 0,
    swapFromY: 0,
    swapToX: 0,
    swapToY: 0,
  };
}

export function createFighterState(
  playerIndex: PlayerIndex,
  def: FighterDef,
  roundsWon = 0,
  carryEnergy = 0,
  stage?: StageDef,
): FighterState {
  const inputHistory = new Array<number>(INPUT_HISTORY_LENGTH).fill(0);
  const spawnX =
    playerIndex === 0
      ? (stage?.spawnP1X ?? (stage ? Math.trunc(stage.width / 2) - 130000 : P1_SPAWN_X))
      : (stage?.spawnP2X ?? (stage ? Math.trunc(stage.width / 2) + 130000 : P2_SPAWN_X));
  const spawnY = getStageGroundY(stage, spawnX);
  const facing: 1 | -1 = playerIndex === 0 ? 1 : -1;
  return {
    playerIndex,
    fighterId: def.id,
    x: spawnX,
    y: spawnY,
    vx: 0,
    vy: 0,
    facing,
    grounded: true,
    standingPlatformId: null,
    dropThroughFrames: 0,
    coyoteFrames: 0,
    jumpBufferFrames: 0,
    airJumpsRemaining: MAX_AIR_JUMPS,
    airDashesRemaining: MAX_AIR_DASHES,
    guardJustPressedFrames: 0,
    hp: def.maxHp,
    maxHp: def.maxHp,
    toughness: def.maxToughness,
    maxToughness: def.maxToughness,
    toughnessRegenCooldown: 0,
    sp: STARTING_SP,
    maxSp: MAX_SP,
    energy: Math.min(MAX_ENERGY, Math.max(0, carryEnergy)),
    maxEnergy: MAX_ENERGY,
    action: 'idle',
    actionFrame: 0,
    currentMove: null,
    moveHasConnected: false,
    moveHitMask: 0,
    moveHasHitPuppet: false,
    movePuppetHitMask: 0,
    stunFrames: 0,
    invincibleFrames: 0,
    enhancedFrames: 0,
    comboCount: 0,
    comboDamage: 0,
    inputHistory,
    bufferedMove: null,
    bufferedMoveTimer: 0,
    comboChainNext: null,
    comboChainTimer: 0,
    roundsWon,
    lastFrameAdvantage: 0,
    heavyHoldFrames: 0,
    moveChargeFrames: 0,
    puppet: def.hasPuppet ? createInitialPuppet(spawnX, facing) : null,
    sakuraMarkTimer: 0,
    sakuraMarkOwner: -1,
    sakuraMarkAutoDetonate: false,
    sakuraMarkDouble: false,
    sakuraDetonateAnimFrames: 0,
    evernightForm: false,
    memoria: 0,
    formSwitchCooldown: 0,
    iceMarkTimer: 0,
    iceMarkOwner: -1,
    shutterVfxFrames: 0,
    shutterVfxKind: null,
  };
}

export function createInitialGameState(
  p1Def: FighterDef,
  p2Def: FighterDef,
  options: CreateMatchOptions = {},
): GameState {
  const trainingMode = options.trainingMode ?? false;
  const skipIntro = options.skipIntro ?? trainingMode;

  return {
    frame: 0,
    rngState: (options.seed ?? 0x57a44a11) >>> 0,
    stageId: options.stageId ?? 'penacony',
    phase: skipIntro ? 'fighting' : 'intro',
    phaseTimer: skipIntro ? 0 : ROUND_INTRO_FRAMES,
    pendingRoundWinner: -1,
    roundNumber: 1,
    roundTimerFrames: ROUND_DURATION_FRAMES,
    hitstopFrames: 0,
    koSlowMoFrames: 0,
    superFlashFrames: 0,
    superFlashOwner: -1,
    superFlashMoveName: '',
    parryFlashFrames: 0,
    parryFlashX: 0,
    parryFlashY: 0,
    trainingMode,
    winner: -1,
    nextProjectileId: 1,
    fighters: [
      createFighterState(0, p1Def, 0, trainingMode ? 100 : 0, options.stage),
      createFighterState(1, p2Def, 0, trainingMode ? 100 : 0, options.stage),
    ],
    projectiles: [],
  };
}

export function resetRoundState(
  state: GameState,
  p1Def: FighterDef,
  p2Def: FighterDef,
  stage?: StageDef,
): void {
  const f0 = state.fighters[0];
  const f1 = state.fighters[1];
  state.roundNumber += 1;
  state.phase = 'intro';
  state.phaseTimer = ROUND_INTRO_FRAMES;
  state.pendingRoundWinner = -1;
  state.roundTimerFrames = ROUND_DURATION_FRAMES;
  state.hitstopFrames = 0;
  state.koSlowMoFrames = 0;
  state.superFlashFrames = 0;
  state.superFlashOwner = -1;
  state.superFlashMoveName = '';
  state.parryFlashFrames = 0;
  state.parryFlashX = 0;
  state.parryFlashY = 0;
  state.projectiles = [];
  state.fighters = [
    createFighterState(0, p1Def, f0.roundsWon, Math.min(50, f0.energy), stage),
    createFighterState(1, p2Def, f1.roundsWon, Math.min(50, f1.energy), stage),
  ];
}

function clonePuppet(p: PuppetState | null): PuppetState | null {
  if (!p) return null;
  return {
    active: p.active,
    hp: p.hp,
    maxHp: p.maxHp,
    hitFlashFrames: p.hitFlashFrames,
    x: p.x,
    y: p.y,
    vx: p.vx,
    vy: p.vy,
    facing: p.facing,
    action: p.action,
    actionFrame: p.actionFrame,
    hasHitCurrentAction: p.hasHitCurrentAction,
    pendingCoopDelay: p.pendingCoopDelay,
    swapBeamFrames: p.swapBeamFrames,
    swapFromX: p.swapFromX,
    swapFromY: p.swapFromY,
    swapToX: p.swapToX,
    swapToY: p.swapToY,
  };
}

function cloneFighter(f: FighterState): FighterState {
  return {
    playerIndex: f.playerIndex,
    fighterId: f.fighterId,
    x: f.x,
    y: f.y,
    vx: f.vx,
    vy: f.vy,
    facing: f.facing,
    grounded: f.grounded,
    standingPlatformId: f.standingPlatformId,
    dropThroughFrames: f.dropThroughFrames,
    coyoteFrames: f.coyoteFrames,
    jumpBufferFrames: f.jumpBufferFrames,
    airJumpsRemaining: f.airJumpsRemaining,
    airDashesRemaining: f.airDashesRemaining,
    guardJustPressedFrames: f.guardJustPressedFrames,
    hp: f.hp,
    maxHp: f.maxHp,
    toughness: f.toughness,
    maxToughness: f.maxToughness,
    toughnessRegenCooldown: f.toughnessRegenCooldown,
    sp: f.sp,
    maxSp: f.maxSp,
    energy: f.energy,
    maxEnergy: f.maxEnergy,
    action: f.action,
    actionFrame: f.actionFrame,
    currentMove: f.currentMove,
    moveHasConnected: f.moveHasConnected,
    moveHitMask: f.moveHitMask,
    moveHasHitPuppet: f.moveHasHitPuppet,
    movePuppetHitMask: f.movePuppetHitMask,
    stunFrames: f.stunFrames,
    invincibleFrames: f.invincibleFrames,
    enhancedFrames: f.enhancedFrames,
    comboCount: f.comboCount,
    comboDamage: f.comboDamage,
    inputHistory: f.inputHistory.slice(),
    bufferedMove: f.bufferedMove,
    bufferedMoveTimer: f.bufferedMoveTimer,
    comboChainNext: f.comboChainNext,
    comboChainTimer: f.comboChainTimer,
    roundsWon: f.roundsWon,
    lastFrameAdvantage: f.lastFrameAdvantage,
    heavyHoldFrames: f.heavyHoldFrames,
    moveChargeFrames: f.moveChargeFrames,
    puppet: clonePuppet(f.puppet),
    sakuraMarkTimer: f.sakuraMarkTimer,
    sakuraMarkOwner: f.sakuraMarkOwner,
    sakuraMarkAutoDetonate: f.sakuraMarkAutoDetonate,
    sakuraMarkDouble: f.sakuraMarkDouble,
    sakuraDetonateAnimFrames: f.sakuraDetonateAnimFrames,
    evernightForm: f.evernightForm,
    memoria: f.memoria,
    formSwitchCooldown: f.formSwitchCooldown,
    iceMarkTimer: f.iceMarkTimer,
    iceMarkOwner: f.iceMarkOwner,
    shutterVfxFrames: f.shutterVfxFrames,
    shutterVfxKind: f.shutterVfxKind,
  };
}

function cloneProjectile(p: ProjectileState): ProjectileState {
  return {
    id: p.id,
    owner: p.owner,
    x: p.x,
    y: p.y,
    vx: p.vx,
    vy: p.vy,
    width: p.width,
    height: p.height,
    facing: p.facing,
    lifetime: p.lifetime,
    damage: p.damage,
    chipDamage: p.chipDamage,
    toughnessDamage: p.toughnessDamage,
    guardToughnessDamage: p.guardToughnessDamage,
    hitstun: p.hitstun,
    blockstun: p.blockstun,
    hitstop: p.hitstop,
    knockbackX: p.knockbackX,
    knockbackY: p.knockbackY,
    hitsRemaining: p.hitsRemaining,
    hitCooldown: p.hitCooldown,
    element: p.element,
    visualKind: p.visualKind,
    color: p.color,
    ...(p.homing !== undefined ? { homing: p.homing } : {}),
    ...(p.plantsIceMark !== undefined ? { plantsIceMark: p.plantsIceMark } : {}),
    ...(p.detonatesIceMark !== undefined ? { detonatesIceMark: p.detonatesIceMark } : {}),
    ...(p.memoriaGainOnHit !== undefined ? { memoriaGainOnHit: p.memoriaGainOnHit } : {}),
    ...(p.spGainOnHit !== undefined ? { spGainOnHit: p.spGainOnHit } : {}),
    ...(p.volleyId !== undefined ? { volleyId: p.volleyId } : {}),
    ...(p.detonatingFrames !== undefined ? { detonatingFrames: p.detonatingFrames } : {}),
  };
}

/** Fast explicit deep clone used for Rollback snapshot ring buffer. */
export function cloneGameState(state: GameState): GameState {
  return {
    frame: state.frame,
    rngState: state.rngState,
    stageId: state.stageId,
    phase: state.phase,
    phaseTimer: state.phaseTimer,
    pendingRoundWinner: state.pendingRoundWinner,
    roundNumber: state.roundNumber,
    roundTimerFrames: state.roundTimerFrames,
    hitstopFrames: state.hitstopFrames,
    koSlowMoFrames: state.koSlowMoFrames,
    superFlashFrames: state.superFlashFrames,
    superFlashOwner: state.superFlashOwner,
    superFlashMoveName: state.superFlashMoveName,
    parryFlashFrames: state.parryFlashFrames,
    parryFlashX: state.parryFlashX,
    parryFlashY: state.parryFlashY,
    trainingMode: state.trainingMode,
    winner: state.winner,
    nextProjectileId: state.nextProjectileId,
    fighters: [cloneFighter(state.fighters[0]), cloneFighter(state.fighters[1])],
    projectiles: state.projectiles.map(cloneProjectile),
  };
}

function fnvMixInt(hash: number, value: number): number {
  let h = hash >>> 0;
  const v = value | 0;
  h ^= v & 0xff;
  h = Math.imul(h, 0x01000193) >>> 0;
  h ^= (v >>> 8) & 0xff;
  h = Math.imul(h, 0x01000193) >>> 0;
  h ^= (v >>> 16) & 0xff;
  h = Math.imul(h, 0x01000193) >>> 0;
  h ^= (v >>> 24) & 0xff;
  h = Math.imul(h, 0x01000193) >>> 0;
  return h;
}

function fnvMixStr(hash: number, str: string): number {
  let h = hash >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * Deterministic 32-bit FNV-1a state checksum for Rollback desync detection and unit tests.
 */
export function hashGameState(state: GameState): number {
  let h = 0x811c9dc5;
  h = fnvMixInt(h, state.frame);
  h = fnvMixInt(h, state.rngState);
  h = fnvMixStr(h, state.stageId);
  h = fnvMixStr(h, state.phase);
  h = fnvMixInt(h, state.phaseTimer);
  h = fnvMixInt(h, state.pendingRoundWinner);
  h = fnvMixInt(h, state.roundNumber);
  h = fnvMixInt(h, state.roundTimerFrames);
  h = fnvMixInt(h, state.hitstopFrames);
  h = fnvMixInt(h, state.koSlowMoFrames);
  h = fnvMixInt(h, state.superFlashFrames);
  h = fnvMixInt(h, state.superFlashOwner);
  h = fnvMixInt(h, state.parryFlashFrames);
  h = fnvMixInt(h, state.winner);
  h = fnvMixInt(h, state.nextProjectileId);

  for (const f of state.fighters) {
    h = fnvMixStr(h, f.fighterId);
    h = fnvMixInt(h, f.x);
    h = fnvMixInt(h, f.y);
    h = fnvMixInt(h, f.vx);
    h = fnvMixInt(h, f.vy);
    h = fnvMixInt(h, f.facing);
    h = fnvMixInt(h, f.grounded ? 1 : 0);
    h = fnvMixStr(h, f.standingPlatformId ?? '');
    h = fnvMixInt(h, f.dropThroughFrames);
    h = fnvMixInt(h, f.coyoteFrames);
    h = fnvMixInt(h, f.jumpBufferFrames);
    h = fnvMixInt(h, f.airJumpsRemaining);
    h = fnvMixInt(h, f.airDashesRemaining);
    h = fnvMixInt(h, f.guardJustPressedFrames);
    h = fnvMixInt(h, f.hp);
    h = fnvMixInt(h, f.toughness);
    h = fnvMixInt(h, f.toughnessRegenCooldown);
    h = fnvMixInt(h, f.sp);
    h = fnvMixInt(h, f.energy);
    h = fnvMixStr(h, f.action);
    h = fnvMixInt(h, f.actionFrame);
    h = fnvMixStr(h, f.currentMove ?? '');
    h = fnvMixInt(h, f.moveHasConnected ? 1 : 0);
    h = fnvMixInt(h, f.moveHitMask);
    h = fnvMixInt(h, f.moveHasHitPuppet ? 1 : 0);
    h = fnvMixInt(h, f.movePuppetHitMask);
    h = fnvMixInt(h, f.stunFrames);
    h = fnvMixInt(h, f.invincibleFrames);
    h = fnvMixInt(h, f.enhancedFrames);
    h = fnvMixInt(h, f.comboCount);
    h = fnvMixInt(h, f.comboDamage);
    h = fnvMixInt(h, f.roundsWon);
    h = fnvMixStr(h, f.bufferedMove ?? '');
    h = fnvMixInt(h, f.bufferedMoveTimer);
    h = fnvMixStr(h, f.comboChainNext ?? '');
    h = fnvMixInt(h, f.comboChainTimer);
    h = fnvMixInt(h, f.heavyHoldFrames);
    h = fnvMixInt(h, f.moveChargeFrames);
    h = fnvMixInt(h, f.sakuraMarkTimer);
    h = fnvMixInt(h, f.sakuraMarkOwner);
    h = fnvMixInt(h, f.sakuraMarkAutoDetonate ? 1 : 0);
    h = fnvMixInt(h, f.sakuraMarkDouble ? 1 : 0);
    h = fnvMixInt(h, f.sakuraDetonateAnimFrames);
    h = fnvMixInt(h, f.evernightForm ? 1 : 0);
    h = fnvMixInt(h, f.memoria);
    h = fnvMixInt(h, f.formSwitchCooldown);
    h = fnvMixInt(h, f.iceMarkTimer);
    h = fnvMixInt(h, f.iceMarkOwner);
    h = fnvMixInt(h, f.shutterVfxFrames);
    h = fnvMixStr(h, f.shutterVfxKind ?? '');
    if (f.puppet) {
      h = fnvMixInt(h, f.puppet.active ? 1 : 0);
      h = fnvMixInt(h, f.puppet.hp);
      h = fnvMixInt(h, f.puppet.hitFlashFrames);
      h = fnvMixInt(h, f.puppet.x);
      h = fnvMixInt(h, f.puppet.y);
      h = fnvMixInt(h, f.puppet.vx);
      h = fnvMixInt(h, f.puppet.vy);
      h = fnvMixInt(h, f.puppet.facing);
      h = fnvMixStr(h, f.puppet.action);
      h = fnvMixInt(h, f.puppet.actionFrame);
      h = fnvMixInt(h, f.puppet.hasHitCurrentAction ? 1 : 0);
      h = fnvMixInt(h, f.puppet.pendingCoopDelay);
      h = fnvMixInt(h, f.puppet.swapBeamFrames);
    }
    for (let i = 0; i < f.inputHistory.length; i++) {
      h = fnvMixInt(h, f.inputHistory[i] ?? 0);
    }
  }

  h = fnvMixInt(h, state.projectiles.length);
  for (const p of state.projectiles) {
    h = fnvMixInt(h, p.id);
    h = fnvMixInt(h, p.owner);
    h = fnvMixInt(h, p.x);
    h = fnvMixInt(h, p.y);
    h = fnvMixInt(h, p.vx);
    h = fnvMixInt(h, p.vy);
    h = fnvMixInt(h, p.lifetime);
    h = fnvMixInt(h, p.hitsRemaining);
    h = fnvMixInt(h, p.hitCooldown);
    h = fnvMixInt(h, p.spGainOnHit ?? 0);
    h = fnvMixInt(h, p.volleyId ?? 0);
    h = fnvMixInt(h, p.detonatingFrames ?? 0);
  }

  return h >>> 0;
}
