import type { Fixed } from '../math/fixed';
import type { ElementType, FighterActionId, MoveId } from './fighter';
import type { FrameInput } from './input';

export type PlayerIndex = 0 | 1;

export type MatchPhase = 'intro' | 'fighting' | 'round_over' | 'match_over';

export type PuppetActionId = 'summon' | 'idle' | 'glide' | 'scissor' | 'coop' | 'ult';

export interface PuppetState {
  active: boolean;
  hp: number;
  maxHp: number;
  hitFlashFrames: number;
  x: Fixed;
  y: Fixed;
  vx: Fixed;
  vy: Fixed;
  facing: 1 | -1;
  action: PuppetActionId;
  actionFrame: number;
  hasHitCurrentAction: boolean;
  /** Delayed synchronized co-op slash countdown (ticks) used during Supreme Stance. */
  pendingCoopDelay: number;
  /** Flashing golden swap lightning chord remaining ticks (visual + piercing hit window). */
  swapBeamFrames: number;
  swapFromX: Fixed;
  swapFromY: Fixed;
  swapToX: Fixed;
  swapToY: Fixed;
}

export interface FighterState {
  playerIndex: PlayerIndex;
  fighterId: string;
  x: Fixed;
  y: Fixed;
  vx: Fixed;
  vy: Fixed;
  facing: 1 | -1;

  /** Ground & platform traversal state (100% deterministic for rollback). */
  grounded: boolean;
  standingPlatformId: string | null;
  dropThroughFrames: number;
  coyoteFrames: number;
  jumpBufferFrames: number;
  airJumpsRemaining: number;
  airDashesRemaining: number;
  /** Tracks fresh Guard press window for Perfect Guard parry! */
  guardJustPressedFrames: number;

  hp: number;
  maxHp: number;
  toughness: number;
  maxToughness: number;
  toughnessRegenCooldown: number;
  /** Skill Points (战技点): 0..5 */
  sp: number;
  maxSp: number;
  /** Ultimate Energy (终结技能量): 0..100 */
  energy: number;
  maxEnergy: number;

  action: FighterActionId;
  actionFrame: number;
  currentMove: MoveId | null;
  moveHasConnected: boolean;
  /** Per-hitGroup bitmask for multi-hit melee moves (bit `1 << hitGroup`). */
  moveHitMask: number;
  /** Tracks whether current melee move has already struck the opponent's puppet (prevents multi-tick drain). */
  moveHasHitPuppet: boolean;
  /** Per-hitGroup bitmask for multi-hit melee strikes against the opponent's puppet. */
  movePuppetHitMask: number;
  stunFrames: number;
  invincibleFrames: number;
  /** Remaining frames of Enhanced/Install state (e.g., Firefly Complete Combustion). */
  enhancedFrames: number;

  /** Combo counter representing hits currently taken by this fighter. */
  comboCount: number;
  comboDamage: number;
  /** Recent 16 frames of sanitized inputs, index 0 = oldest, last = most recent. */
  inputHistory: FrameInput[];
  bufferedMove: MoveId | null;
  bufferedMoveTimer: number;
  /** Short post-recovery link window so rhythmic J -> J -> J never drops back to light_1! */
  comboChainNext: MoveId | null;
  comboChainTimer: number;

  roundsWon: number;
  lastFrameAdvantage: number;
  /** Consecutive grounded frames HEAVY is held for dual-mode Tap Swap vs Hold Puppet Channel. */
  heavyHoldFrames: number;
  /** Accumulated charge ticks on chargeable moves (e.g. Firefly Heavy, 0..120). */
  moveChargeFrames: number;
  /** Optional independent Memosprite Puppet entity (Aglaea's Garmentmaker). */
  puppet: PuppetState | null;
  /** Active Crimson Sakura Mark placed ON this fighter by Feiying (ticks remaining). */
  sakuraMarkTimer: number;
  sakuraMarkOwner: PlayerIndex | -1;
  /** When true, mark auto-detonates cleanly when sakuraMarkTimer hits 1 (Heavy Iai / Parry Counter / Ult). */
  sakuraMarkAutoDetonate: boolean;
  /** Double-damage detonation flag for Foresight Parry Counter & Ultimate. */
  sakuraMarkDouble: boolean;
  /** Visual 4f @ 12 FPS (20 ticks) playback countdown after Sakura Mark detonates on this fighter. */
  sakuraDetonateAnimFrames: number;
  /** Dual-form state (March 7th false ↔ Evernight true). */
  evernightForm: boolean;
  /** 「忆质」 resource meter (0..150) accumulated by March 7th and spent by Evernight. */
  memoria: number;
  /** Short cooldown preventing instant accidental double form-switch. */
  formSwitchCooldown: number;
  /** Active 「冰封留影」 slow/detonation mark placed ON this fighter by March 7th (ticks remaining). */
  iceMarkTimer: number;
  iceMarkOwner: PlayerIndex | -1;
  /** Camera shutter / glass shatter VFX overlay timer on this fighter. */
  shutterVfxFrames: number;
  shutterVfxKind: 'mark' | 'switch' | 'detonate' | null;
}

export interface ProjectileState {
  id: number;
  owner: PlayerIndex;
  x: Fixed;
  y: Fixed;
  vx: Fixed;
  vy: Fixed;
  width: Fixed;
  height: Fixed;
  facing: 1 | -1;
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
  hitsRemaining: number;
  hitCooldown: number;
  element: ElementType;
  visualKind: 'wind_blade' | 'fire_wave' | 'sword_wave' | 'energy_orb' | 'ice_arrow' | 'jellyfish';
  color: string;
  homing?: boolean;
  plantsIceMark?: boolean;
  detonatesIceMark?: boolean;
  memoriaGainOnHit?: number;
  spGainOnHit?: number;
  /** Shared ID across multi-arrow volleys so per-volley effects trigger at most once. */
  volleyId?: number;
  /** Remaining visual detonation playback ticks after a Jellyfish impacts/bursts. */
  detonatingFrames?: number;
}

export interface GameState {
  frame: number;
  rngState: number;
  stageId: string;
  phase: MatchPhase;
  phaseTimer: number;
  pendingRoundWinner: PlayerIndex | -1;
  roundNumber: number;
  roundTimerFrames: number;
  hitstopFrames: number;
  /** Dramatic slow-motion finish ticks on KO (deterministic 1/3 cadence). */
  koSlowMoFrames: number;
  superFlashFrames: number;
  superFlashOwner: PlayerIndex | -1;
  superFlashMoveName: string;
  /** Feiying Foresight Parry 3f cross-star flash VFX & brief high-contrast invert flash (deterministic). */
  parryFlashFrames: number;
  parryFlashX: Fixed;
  parryFlashY: Fixed;
  trainingMode: boolean;
  winner: PlayerIndex | -1;
  nextProjectileId: number;
  fighters: [FighterState, FighterState];
  projectiles: ProjectileState[];
}

export type SimEvent =
  | {
      type: 'attack_start';
      player: PlayerIndex;
      moveId: MoveId;
      sfx: 'light' | 'heavy' | 'skill' | 'ultimate';
      x: Fixed;
      y: Fixed;
      facing: 1 | -1;
      enhanced: boolean;
    }
  | {
      type: 'hit';
      attacker: PlayerIndex;
      defender: PlayerIndex;
      x: Fixed;
      y: Fixed;
      damage: number;
      heavy: boolean;
      combo: number;
      blocked: boolean;
      element: ElementType;
    }
  | {
      type: 'perfect_guard';
      defender: PlayerIndex;
      attacker: PlayerIndex;
      x: Fixed;
      y: Fixed;
    }
  | {
      type: 'weakness_break';
      attacker: PlayerIndex;
      defender: PlayerIndex;
      x: Fixed;
      y: Fixed;
      bonusDamage: number;
      element: ElementType;
    }
  | {
      type: 'super_flash';
      player: PlayerIndex;
      fighterId: string;
      moveName: string;
      isInstall: boolean;
    }
  | {
      type: 'sp_gain';
      player: PlayerIndex;
      sp: number;
    }
  | {
      type: 'turn';
      player: PlayerIndex;
      x: Fixed;
      y: Fixed;
      newFacing: 1 | -1;
    }
  | {
      type: 'dash';
      player: PlayerIndex;
      x: Fixed;
      y: Fixed;
      forward: boolean;
      air: boolean;
    }
  | {
      type: 'jump';
      player: PlayerIndex;
      x: Fixed;
      y: Fixed;
      doubleJump: boolean;
    }
  | {
      type: 'land';
      player: PlayerIndex;
      x: Fixed;
      y: Fixed;
      onPlatform: boolean;
    }
  | {
      type: 'ko';
      winner: PlayerIndex | -1;
      x: Fixed;
      y: Fixed;
    }
  | {
      type: 'puppet_break';
      owner: PlayerIndex;
      x: Fixed;
      y: Fixed;
    }
  | {
      type: 'sakura_detonate';
      attacker: PlayerIndex;
      defender: PlayerIndex;
      x: Fixed;
      y: Fixed;
      damage: number;
      doubleDamage: boolean;
    }
  | {
      type: 'form_switch';
      player: PlayerIndex;
      toEvernight: boolean;
      x: Fixed;
      y: Fixed;
    }
  | {
      type: 'ice_mark_detonate';
      attacker: PlayerIndex;
      defender: PlayerIndex;
      x: Fixed;
      y: Fixed;
      damage: number;
    }
  | {
      type: 'bounce_pad';
      player: PlayerIndex;
      x: Fixed;
      y: Fixed;
      kind: 'dream_bubble' | 'grav_pad';
    }
  | {
      type: 'round_start';
      round: number;
    };
