import type { Fixed } from '../math/fixed';

export type ElementType =
  | 'fire'
  | 'wind'
  | 'physical'
  | 'ice'
  | 'lightning'
  | 'quantum'
  | 'imaginary';

export type PathType =
  | 'destruction'
  | 'hunt'
  | 'erudition'
  | 'harmony'
  | 'nihility'
  | 'preservation'
  | 'abundance'
  | 'remembrance'
  | 'elation';

export type FighterActionId =
  | 'idle'
  | 'walk_f'
  | 'walk_b'
  | 'turn'
  | 'crouch'
  | 'dash_f'
  | 'dash_b'
  | 'jump_squat'
  | 'airborne'
  | 'guard'
  | 'hitstun'
  | 'blockstun'
  | 'weakness_broken'
  | 'knockdown'
  | 'wakeup'
  | 'ko'
  | 'victory'
  | 'puppet_hold'
  | 'attack';

export type MoveId =
  | 'light_1'
  | 'light_2'
  | 'light_3'
  | 'heavy'
  | 'air_attack'
  | 'skill'
  | 'enhanced_skill'
  | 'parry_counter'
  | 'ultimate';

/**
 * Box offset relative to fighter pivot (x = horizontal center, y = feet on ground).
 * offsetX is forward-positive and automatically mirrored when facing === -1.
 */
export interface BoxDef {
  offsetX: Fixed;
  offsetY: Fixed;
  width: Fixed;
  height: Fixed;
}

export interface HitboxWindow {
  /** Inclusive 1-based frame inside move */
  startFrame: number;
  /** Inclusive 1-based frame inside move */
  endFrame: number;
  box: BoxDef;
  /**
   * Optional independent hit-group ID (0..30, default 0).
   * Distinct hitGroup values allow genuine multi-hit follow-up strikes within a single move.
   */
  hitGroup?: number;
  /** Optional per-window overrides (default to parent MoveDef values). */
  damage?: number;
  chipDamage?: number;
  toughnessDamage?: number;
  guardToughnessDamage?: number;
  hitstun?: number;
  blockstun?: number;
  hitstop?: number;
  knockbackX?: Fixed;
  knockbackY?: Fixed;
}

export interface ProjectileSpawnDef {
  spawnFrame: number;
  offsetX: Fixed;
  offsetY: Fixed;
  width: Fixed;
  height: Fixed;
  vx: Fixed;
  vy: Fixed;
  lifetime: number;
  damage: number;
  chipDamage: number;
  toughnessDamage: number;
  guardToughnessDamage: number;
  hitstun: number;
  blockstun: number;
  hitstop: number;
  knockbackX: Fixed;
  knockbackY: Fixed;
  visualKind: 'wind_blade' | 'fire_wave' | 'sword_wave' | 'energy_orb' | 'ice_arrow' | 'jellyfish';
  color: string;
  hitsMax: number;
  /** Gently steers projectile toward opponent (e.g., Evernight Memory Jellyfish). */
  homing?: boolean;
  /** Plants 「冰封留影」 slow/detonation mark on unblocked hit (March 7th Heavy). */
  plantsIceMark?: boolean;
  /** Detonates opponent's active 「冰封留影」 mark for bonus burst damage (Evernight Jellyfish). */
  detonatesIceMark?: boolean;
  /** Adds 「忆质」 meter to owner on unblocked hit (March 7th arrows). */
  memoriaGainOnHit?: number;
  /** Restores SP to owner on unblocked hit (deduped across projectiles sharing a volleyId). */
  spGainOnHit?: number;
}

export interface MoveImpulse {
  frame: number;
  vx: Fixed;
  vy: Fixed;
}

export interface MoveChargeDef {
  /** 1-based actionFrame where holding HEAVY pauses progression to charge. */
  holdFrame: number;
  /** Maximum charge duration in 60 Hz sim ticks (e.g. 120 = 2.0s). */
  maxChargeFrames: number;
  /** Damage percentage at max charge (200 = 2.0x minimum uncharged damage). */
  maxDamagePct: number;
}

export interface MoveDef {
  id: MoveId;
  name: string;
  animKey: string;
  groundOnly?: boolean;
  airOnly?: boolean;
  totalFrames: number;
  hitboxes: HitboxWindow[];
  damage: number;
  chipDamage: number;
  toughnessDamage: number;
  guardToughnessDamage: number;
  hitstun: number;
  blockstun: number;
  hitstop: number;
  knockbackX: Fixed;
  knockbackY: Fixed;
  causesKnockdown?: boolean;
  spCost: number;
  spGainOnConnect: number;
  energyCost: number;
  energyGainOnHit: number;
  energyGainOnBlock: number;
  cancelWindowStart?: number;
  cancelInto?: MoveId[];
  impulses?: MoveImpulse[];
  charge?: MoveChargeDef;
  invincibleRange?: [number, number];
  superFlashFrames?: number;
  /** If > 0, activates fighter's Enhanced/Install form (e.g. Firefly Complete Combustion SAM). */
  enhancedInstallFrames?: number;
  /** Bonus % damage applied when fighter is in Enhanced/Install form. */
  enhancedDamageBonusPct?: number;
  /** Bonus toughness damage applied when fighter is in Enhanced/Install form. */
  enhancedToughnessBonus?: number;
  projectile?: ProjectileSpawnDef;
  /** Optional additional projectile spawns (e.g. double-shot / 3-arrow fan volley). */
  extraProjectiles?: ProjectileSpawnDef[];
  sfx: 'light' | 'heavy' | 'skill' | 'ultimate';
  /** Allow landing to cancel airborne attacks (typical fighting game air normal behavior). */
  cancelOnLand?: boolean;
  /** Allow jump-cancel on hit to chase launched opponents onto upper platforms! */
  canJumpCancelOnHit?: boolean;
}

export interface FighterPalette {
  primary: string;
  secondary: string;
  accent: string;
  hair: string;
  skin: string;
  weaponGlow: string;
  enhancedGlow: string;
  uiColor: string;
}

export interface FighterDef {
  id: string;
  name: string;
  englishName: string;
  title: string;
  element: ElementType;
  path: PathType;
  maxHp: number;
  maxToughness: number;
  walkSpeedF: Fixed;
  walkSpeedB: Fixed;
  dashSpeedF: Fixed;
  dashSpeedB: Fixed;
  dashDuration: number;
  jumpVelocityY: Fixed;
  jumpVelocityX: Fixed;
  gravity: Fixed;
  pushbox: BoxDef;
  standingHurtbox: BoxDef;
  crouchingHurtbox: BoxDef;
  airHurtbox: BoxDef;
  ultimateTitle: string;
  enhancedFormName?: string;
  /** Enables independent Memosprite Puppet mechanics (e.g., Aglaea + Garmentmaker). */
  hasPuppet?: boolean;
  /** Enables Neo-Edo Iaijutsu mechanics: 150ms Foresight Parry Counter, pass-through slashes & Sakura Marks (Feiying). */
  hasIaijutsu?: boolean;
  /** Enables Dual-Form switching mechanics (e.g., March 7th ↔ Evernight). */
  hasDualForm?: boolean;
  palette: FighterPalette;
  moves: Record<'light_1' | 'light_2' | 'heavy' | 'air_attack' | 'skill' | 'ultimate', MoveDef> &
    Partial<Record<'light_3' | 'enhanced_skill' | 'parry_counter', MoveDef>>;
  /** Optional alternate-form moveset used when `fighter.evernightForm` is active. */
  altMoves?: Partial<Record<MoveId, MoveDef>>;
}
