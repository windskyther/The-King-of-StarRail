import { toFixed } from '../math/fixed';

export const SIM_FPS = 60;
export const FIXED_DT_MS = 1000 / SIM_FPS;

/**
 * Pure 12 FPS Animation Standard (`ANIM_FPS = 12`):
 * - Physics, input sampling, hitboxes, hitstop & GGPO rollback run at crisp 60 Hz (`SIM_FPS`).
 * - All character sprite keyframes run on an exact 12 FPS grid (`TICKS_PER_ANIM_FRAME = 5` sim ticks = 83.33ms).
 */
export const ANIM_FPS = 12;
export const TICKS_PER_ANIM_FRAME = SIM_FPS / ANIM_FPS;

/** Convert a duration expressed in pure 12 FPS animation keyframes into 60 Hz simulation ticks. */
export function animFrames(count: number): number {
  return Math.round(count * TICKS_PER_ANIM_FRAME);
}

/** Logical internal canvas resolution (16:9 hi-bit pixel art). */
export const VIEWPORT_WIDTH = 640;
export const VIEWPORT_HEIGHT = 360;
/** Screen-space pixel Y coordinate of the stage floor when cameraY === 0. */
export const STAGE_FLOOR_SCREEN_Y = 304;

/**
 * World-space stage geometry in Fixed units (1000 = 1 px).
 * 2160px wide (3x original 720px arena) × 520px tall panoramic multi-zone stages with
 * stepped terraces, walkable staircases/ramps, architectural platforms, and bounce pads!
 */
export const STAGE_WIDTH = toFixed(2160);
export const STAGE_HEIGHT = 520;
export const STAGE_MIN_X = toFixed(56);
export const STAGE_MAX_X = toFixed(2104);
export const P1_SPAWN_X = toFixed(950);
export const P2_SPAWN_X = toFixed(1210);

/** Physics & timing constants (in fixed units per frame or frame counts). */
export const GROUND_FRICTION = toFixed(0.72);
export const AIR_FRICTION = toFixed(0.05);
export const JUMP_SQUAT_FRAMES = 3;
export const TURN_DURATION_FRAMES = animFrames(2); // 2f @ 12 FPS (10 sim ticks: skid -> pivot)
export const KNOCKDOWN_FRAMES = animFrames(6); // 6f @ 12 FPS (30 sim ticks)
export const WAKEUP_FRAMES = animFrames(2); // 2f @ 12 FPS (10 sim ticks)
export const WAKEUP_INVINCIBLE_FRAMES = 30; // 0.5s @ 60 Hz post-wakeup invincibility

/** Platforming & Game-Feel responsiveness constants. */
export const COYOTE_TIME_FRAMES = 5;
export const JUMP_BUFFER_FRAMES = 6;
export const DROP_THROUGH_FRAMES = 12;
export const DOUBLE_TAP_DOWN_WINDOW = 12;
export const MAX_AIR_JUMPS = 1;
export const MAX_AIR_DASHES = 1;
export const AIR_DASH_DURATION = animFrames(2); // 2f @ 12 FPS (10 sim ticks)
export const DASH_INVINCIBLE_FRAMES = animFrames(1); // 1st keyframe @ 12 FPS (5 sim ticks)
export const VARIABLE_JUMP_CUT_MIN_VY = toFixed(4.4);
export const VARIABLE_JUMP_CUT_MULT = toFixed(0.56);
export const PERFECT_GUARD_WINDOW = 6;
export const PERFECT_GUARD_HITSTOP = 18; // ~300ms crisp freeze-frame on Perfect Guard
export const PERFECT_GUARD_SP_GAIN = 1;
export const PERFECT_GUARD_ENERGY_GAIN = 18;
export const KO_SLOWMO_FRAMES = animFrames(7); // 7f @ 12 FPS (35 sim ticks)

/** Match flow timing. */
export const ROUND_INTRO_FRAMES = 72;
export const ROUND_OVER_FRAMES = 128;
export const ROUND_DURATION_FRAMES = 99 * SIM_FPS;
export const ROUNDS_TO_WIN = 2;

/** Input feel constants. */
export const INPUT_HISTORY_LENGTH = 16;
export const INPUT_BUFFER_WINDOW = 14;
export const COMBO_CHAIN_GRACE_FRAMES = 14;
export const DASH_DOUBLE_TAP_WINDOW = 12;

/** Honkai: Star Rail combat resource rules. */
export const STARTING_SP = 3;
export const MAX_SP = 5;
export const MAX_ENERGY = 100;
export const MAX_MEMORIA = 150;

export const WEAKNESS_BREAK_STUN_FRAMES = animFrames(12); // 12f @ 12 FPS (60 sim ticks = 1.0s)
export const WEAKNESS_BREAK_HITSTOP = animFrames(3); // 3f @ 12 FPS (15 sim ticks)
export const WEAKNESS_BREAK_BONUS_HP_PCT = 4; // 4% of defender maxHp
export const TOUGHNESS_REGEN_DELAY = 150;
export const TOUGHNESS_REGEN_INTERVAL = 12;

export const COMBO_SCALING_STEP_PCT = 10;
export const COMBO_SCALING_MIN_PCT = 40;

/** Training mode auto-recovery delay after leaving combat state. */
export const TRAINING_RECOVERY_IDLE_FRAMES = 85;
