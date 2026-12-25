import { TICKS_PER_ANIM_FRAME } from '@engine/core/constants';
import type { CharacterSpriteManifest, SpriteFrameRect } from './spriteRegistry';

const CELL = 200;
/** Pure 12 FPS Animation Standard: 1 animation keyframe = 5 simulation ticks @ 60 Hz. */
const F12 = TICKS_PER_ANIM_FRAME;

function cell(
  col: number,
  row: number,
  sheetKey?: string,
  hold = 1,
  anchorX = 100,
  anchorY = 192,
): SpriteFrameRect {
  return {
    x: col * CELL,
    y: row * CELL,
    w: CELL,
    h: CELL,
    ...(sheetKey ? { sheetKey } : {}),
    ...(hold !== 1 ? { hold } : {}),
    anchorX,
    anchorY,
  };
}

/**
 * 流萤 (Firefly) — Pure 12 FPS Animation Standard (1 keyframe = 5 logic ticks @ 60 Hz).
 */
export const FIREFLY_SPRITE_MANIFEST: CharacterSpriteManifest = {
  fighterId: 'firefly',
  sheets: {
    v2_01: './assets/sprites/firefly/v2_01_move.png',
    v2_02: './assets/sprites/firefly/v2_02_jump_dash.png',
    v2_03: './assets/sprites/firefly/v2_03_light_combo.png',
    v2_04: './assets/sprites/firefly/v2_04_cross_air.png',
    v2_05: './assets/sprites/firefly/v2_05_heavy_death.png',
    v2_06: './assets/sprites/firefly/v2_06_skill_ult.png',
    v2_07: './assets/sprites/firefly/v2_07_enh_skill.png',
    v2_08: './assets/sprites/firefly/v2_08_vfx.png',
  },
  portraitUrl: './assets/portraits/firefly.png',
  ultimateIconUrl: './assets/icons/ultimates/firefly.png',
  scale: 1,
  hasNativeKnockdown: true,
  clips: {
    idle: {
      frames: [
        cell(0, 0, 'v2_01', 2),
        cell(1, 0, 'v2_01', 2),
        cell(2, 0, 'v2_01', 2),
        cell(3, 0, 'v2_01', 2),
        cell(0, 1, 'v2_01', 2),
        cell(1, 1, 'v2_01'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    walk_f: {
      frames: [
        cell(0, 2, 'v2_01'),
        cell(1, 2, 'v2_01'),
        cell(2, 2, 'v2_01'),
        cell(3, 2, 'v2_01'),
        cell(0, 3, 'v2_01'),
        cell(1, 3, 'v2_01'),
        cell(2, 3, 'v2_01'),
        cell(3, 3, 'v2_01'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    walk_b: {
      frames: [
        cell(3, 3, 'v2_01'),
        cell(2, 3, 'v2_01'),
        cell(1, 3, 'v2_01'),
        cell(0, 3, 'v2_01'),
        cell(3, 2, 'v2_01'),
        cell(2, 2, 'v2_01'),
        cell(1, 2, 'v2_01'),
        cell(0, 2, 'v2_01'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    turn: {
      frames: [
        cell(3, 1, 'v2_01'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    jump_squat: {
      frames: [
        cell(0, 0, 'v2_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    jump_up: {
      frames: [
        cell(1, 0, 'v2_02'),
        cell(2, 0, 'v2_02'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    jump_apex: {
      frames: [
        cell(3, 0, 'v2_02'),
        cell(0, 1, 'v2_02'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    jump_fall: {
      frames: [
        cell(1, 1, 'v2_02'),
        cell(2, 1, 'v2_02'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    landing: {
      frames: [
        cell(3, 1, 'v2_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    airborne: {
      frames: [
        cell(1, 0, 'v2_02'),
        cell(3, 0, 'v2_02'),
        cell(1, 1, 'v2_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    dash_f: {
      frames: [
        cell(0, 2, 'v2_02'),
        cell(1, 2, 'v2_02'),
        cell(2, 2, 'v2_02'),
        cell(3, 2, 'v2_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    dash_b: {
      frames: [
        cell(3, 2, 'v2_02'),
        cell(0, 2, 'v2_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    air_dash: {
      frames: [
        cell(3, 3, 'v2_04'),
        cell(2, 3, 'v2_05'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    crouch: {
      frames: [
        cell(3, 1, 'v2_03'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    guard: {
      frames: [
        cell(3, 3, 'v2_02'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    blockstun: {
      frames: [
        cell(1, 3, 'v2_02'),
        cell(2, 3, 'v2_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    parry: {
      frames: [
        cell(0, 3, 'v2_02'),
        cell(1, 3, 'v2_02'),
        cell(2, 3, 'v2_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    hitstun: {
      frames: [
        cell(1, 1, 'v2_03'),
        cell(2, 1, 'v2_03'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    weakness_broken: {
      frames: [
        cell(1, 3, 'v2_04', 2),
        cell(2, 3, 'v2_04', 2),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    knockdown: {
      frames: [
        cell(0, 2, 'v2_05'),
        cell(1, 2, 'v2_05'),
        cell(2, 2, 'v2_05'),
        cell(3, 2, 'v2_05'),
        cell(0, 3, 'v2_05'),
        cell(1, 3, 'v2_05'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    wakeup: {
      frames: [
        cell(2, 1, 'v2_04'),
        cell(3, 1, 'v2_04'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    ko: {
      frames: [
        cell(0, 2, 'v2_05'),
        cell(1, 2, 'v2_05'),
        cell(2, 2, 'v2_05'),
        cell(3, 2, 'v2_05'),
        cell(0, 3, 'v2_05'),
        cell(1, 3, 'v2_05', 4),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    victory: {
      frames: [
        cell(0, 0, 'v2_01', 3),
        cell(3, 3, 'v2_03', 12),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    light_1: {
      frames: [
        cell(0, 0, 'v2_03'),
        cell(1, 0, 'v2_03'),
        cell(2, 0, 'v2_03'),
        cell(3, 0, 'v2_03'),
        cell(0, 1, 'v2_03'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    light_2: {
      frames: [
        cell(0, 2, 'v2_03'),
        cell(1, 2, 'v2_03'),
        cell(2, 2, 'v2_03'),
        cell(3, 2, 'v2_03'),
        cell(0, 3, 'v2_03'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    light_3: {
      frames: [
        cell(0, 0, 'v2_04'),
        cell(1, 0, 'v2_04'),
        cell(2, 0, 'v2_04'),
        cell(3, 0, 'v2_04'),
        cell(0, 1, 'v2_04'),
        cell(1, 1, 'v2_04'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    air_attack: {
      frames: [
        cell(0, 2, 'v2_04'),
        cell(1, 2, 'v2_04'),
        cell(2, 2, 'v2_04'),
        cell(3, 2, 'v2_04'),
        cell(0, 3, 'v2_04'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    heavy: {
      frames: [
        cell(0, 0, 'v2_05'),
        cell(1, 0, 'v2_05'),
        cell(2, 0, 'v2_05'),
        cell(3, 0, 'v2_05'),
        cell(0, 1, 'v2_05'),
        cell(1, 1, 'v2_05'),
        cell(2, 1, 'v2_05'),
        cell(3, 1, 'v2_05'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    skill: {
      frames: [
        cell(0, 0, 'v2_06'),
        cell(1, 0, 'v2_06'),
        cell(2, 0, 'v2_06'),
        cell(3, 0, 'v2_06'),
        cell(0, 1, 'v2_06'),
        cell(1, 1, 'v2_06'),
        cell(2, 1, 'v2_06'),
        cell(3, 1, 'v2_06'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    enhanced_skill: {
      frames: [
        cell(0, 0, 'v2_07'),
        cell(1, 0, 'v2_07'),
        cell(2, 0, 'v2_07'),
        cell(3, 0, 'v2_07'),
        cell(0, 1, 'v2_07'),
        cell(1, 1, 'v2_07'),
        cell(2, 1, 'v2_07'),
        cell(3, 1, 'v2_07'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    ultimate: {
      frames: [
        cell(0, 2, 'v2_06'),
        cell(1, 2, 'v2_06'),
        cell(2, 2, 'v2_06'),
        cell(3, 2, 'v2_06'),
        cell(0, 3, 'v2_06'),
        cell(1, 3, 'v2_06'),
        cell(2, 3, 'v2_06'),
        cell(3, 3, 'v2_06'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    wing_overlay: {
      frames: [
        cell(0, 0, 'v2_08', 1, 100, 100),
        cell(1, 0, 'v2_08', 1, 100, 100),
        cell(2, 0, 'v2_08', 1, 100, 100),
        cell(3, 0, 'v2_08', 1, 100, 100),
        cell(0, 1, 'v2_08', 1, 100, 100),
        cell(1, 1, 'v2_08', 1, 100, 100),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    sword_wave: {
      frames: [
        cell(0, 2, 'v2_08', 1, 100, 100),
        cell(1, 2, 'v2_08', 1, 100, 100),
        cell(2, 2, 'v2_08', 1, 100, 100),
        cell(1, 2, 'v2_08', 1, 100, 100),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    crimson_slash: {
      frames: [
        cell(0, 3, 'v2_08', 1, 100, 100),
        cell(1, 3, 'v2_08', 1, 100, 100),
        cell(2, 3, 'v2_08', 1, 100, 100),
        cell(3, 3, 'v2_08', 1, 100, 100),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    crimson_slash_light_1: {
      frames: [
        cell(0, 3, 'v2_08', 1, 100, 100),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    crimson_slash_light_2: {
      frames: [
        cell(1, 3, 'v2_08', 1, 100, 100),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    crimson_slash_light_3: {
      frames: [
        cell(2, 3, 'v2_08', 1, 100, 100),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    crimson_slash_air_attack: {
      frames: [
        cell(3, 3, 'v2_08', 1, 100, 100),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    crimson_slash_heavy: {
      frames: [
        cell(0, 3, 'v2_08', 1, 100, 100),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
  },
};

/**
 * 丹恒 (Dan Heng) — Pure 12 FPS Animation Standard (1 keyframe = 5 logic ticks @ 60 Hz).
 */
export const DANHENG_SPRITE_MANIFEST: CharacterSpriteManifest = {
  fighterId: 'danheng',
  sheets: {
    dh_01: './assets/sprites/danheng/v2_01_move.png',
    dh_02: './assets/sprites/danheng/v2_02_jump_dash.png',
    dh_03: './assets/sprites/danheng/v2_03_light_combo.png',
    dh_04: './assets/sprites/danheng/v2_04_spin_air.png',
    dh_05: './assets/sprites/danheng/v2_05_heavy_death.png',
    dh_06: './assets/sprites/danheng/v2_06_skill_ult.png',
    dh_07: './assets/sprites/danheng/v2_07_vfx.png',
  },
  portraitUrl: './assets/portraits/danheng.png',
  ultimateIconUrl: './assets/icons/ultimates/danheng.png',
  scale: 1,
  hasNativeKnockdown: true,
  clips: {
    idle: {
      frames: [
        cell(1, 0, 'dh_01', 2),
        cell(2, 0, 'dh_01', 2),
        cell(3, 0, 'dh_01', 2),
        cell(0, 1, 'dh_01', 2),
        cell(2, 0, 'dh_01', 2),
        cell(1, 1, 'dh_01'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    walk_f: {
      frames: [
        cell(0, 2, 'dh_01'),
        cell(1, 2, 'dh_01'),
        cell(2, 2, 'dh_01'),
        cell(3, 2, 'dh_01'),
        cell(0, 3, 'dh_01'),
        cell(1, 3, 'dh_01'),
        cell(2, 3, 'dh_01'),
        cell(3, 3, 'dh_01'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    walk_b: {
      frames: [
        cell(3, 3, 'dh_01'),
        cell(2, 3, 'dh_01'),
        cell(1, 3, 'dh_01'),
        cell(0, 3, 'dh_01'),
        cell(3, 2, 'dh_01'),
        cell(2, 2, 'dh_01'),
        cell(1, 2, 'dh_01'),
        cell(0, 2, 'dh_01'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    turn: {
      frames: [
        cell(3, 1, 'dh_01'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    jump_squat: {
      frames: [
        cell(0, 0, 'dh_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    jump_up: {
      frames: [
        cell(1, 0, 'dh_02'),
        cell(2, 0, 'dh_02'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    jump_apex: {
      frames: [
        cell(3, 0, 'dh_02'),
        cell(0, 1, 'dh_02'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    jump_fall: {
      frames: [
        cell(1, 1, 'dh_02'),
        cell(2, 1, 'dh_02'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    landing: {
      frames: [
        cell(3, 1, 'dh_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    airborne: {
      frames: [
        cell(1, 0, 'dh_02'),
        cell(3, 0, 'dh_02'),
        cell(1, 1, 'dh_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    dash_f: {
      frames: [
        cell(0, 2, 'dh_02'),
        cell(1, 2, 'dh_02'),
        cell(2, 2, 'dh_02'),
        cell(3, 2, 'dh_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    dash_b: {
      frames: [
        cell(3, 2, 'dh_02'),
        cell(0, 2, 'dh_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    air_dash: {
      frames: [
        cell(3, 3, 'dh_04'),
        cell(3, 1, 'dh_05'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    crouch: {
      frames: [
        cell(3, 1, 'dh_03'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    guard: {
      frames: [
        cell(3, 3, 'dh_02'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    blockstun: {
      frames: [
        cell(1, 3, 'dh_02'),
        cell(2, 3, 'dh_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    parry: {
      frames: [
        cell(0, 3, 'dh_02'),
        cell(1, 3, 'dh_02'),
        cell(2, 3, 'dh_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    hitstun: {
      frames: [
        cell(1, 1, 'dh_03'),
        cell(2, 1, 'dh_03'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    weakness_broken: {
      frames: [
        cell(1, 3, 'dh_04', 2),
        cell(2, 3, 'dh_04', 2),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    knockdown: {
      frames: [
        cell(0, 2, 'dh_05'),
        cell(1, 2, 'dh_05'),
        cell(2, 2, 'dh_05'),
        cell(3, 2, 'dh_05'),
        cell(0, 3, 'dh_05'),
        cell(1, 3, 'dh_05'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    wakeup: {
      frames: [
        cell(2, 1, 'dh_04'),
        cell(3, 1, 'dh_04'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    ko: {
      frames: [
        cell(0, 2, 'dh_05'),
        cell(1, 2, 'dh_05'),
        cell(2, 2, 'dh_05'),
        cell(3, 2, 'dh_05'),
        cell(0, 3, 'dh_05'),
        cell(1, 3, 'dh_05', 4),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    victory: {
      frames: [
        cell(1, 3, 'dh_03', 2),
        cell(2, 3, 'dh_03', 2),
        cell(3, 3, 'dh_03', 3),
        cell(2, 3, 'dh_03', 2),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    light_1: {
      frames: [
        cell(0, 0, 'dh_03'),
        cell(1, 0, 'dh_03'),
        cell(2, 0, 'dh_03'),
        cell(3, 0, 'dh_03'),
        cell(0, 1, 'dh_03'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    light_2: {
      frames: [
        cell(0, 2, 'dh_03'),
        cell(1, 2, 'dh_03'),
        cell(2, 2, 'dh_03'),
        cell(3, 2, 'dh_03'),
        cell(0, 3, 'dh_03'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    light_3: {
      frames: [
        cell(0, 0, 'dh_04'),
        cell(1, 0, 'dh_04'),
        cell(2, 0, 'dh_04'),
        cell(3, 0, 'dh_04'),
        cell(0, 1, 'dh_04'),
        cell(1, 1, 'dh_04'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    air_attack: {
      frames: [
        cell(0, 2, 'dh_04'),
        cell(1, 2, 'dh_04'),
        cell(2, 2, 'dh_04'),
        cell(3, 2, 'dh_04'),
        cell(0, 3, 'dh_04'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    heavy: {
      frames: [
        cell(0, 0, 'dh_05'),
        cell(1, 0, 'dh_05'),
        cell(2, 0, 'dh_05'),
        cell(3, 0, 'dh_05'),
        cell(0, 1, 'dh_05'),
        cell(1, 1, 'dh_05'),
        cell(2, 1, 'dh_05'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    skill: {
      frames: [
        cell(0, 0, 'dh_06'),
        cell(1, 0, 'dh_06'),
        cell(2, 0, 'dh_06'),
        cell(3, 0, 'dh_06'),
        cell(0, 1, 'dh_06'),
        cell(1, 1, 'dh_06'),
        cell(2, 1, 'dh_06'),
        cell(3, 1, 'dh_06'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    ultimate: {
      frames: [
        cell(0, 2, 'dh_06'),
        cell(1, 2, 'dh_06'),
        cell(2, 2, 'dh_06'),
        cell(3, 2, 'dh_06'),
        cell(0, 3, 'dh_06'),
        cell(1, 3, 'dh_06'),
        cell(2, 3, 'dh_06'),
        cell(3, 3, 'dh_06'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    ult_beam: {
      frames: [
        cell(0, 0, 'dh_07', 1, 100, 100),
        cell(1, 0, 'dh_07', 1, 100, 100),
        cell(2, 0, 'dh_07', 1, 100, 100),
        cell(3, 0, 'dh_07', 1, 100, 100),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    wind_blade: {
      frames: [
        cell(0, 1, 'dh_07', 1, 100, 100),
        cell(1, 1, 'dh_07', 1, 100, 100),
        cell(2, 1, 'dh_07', 1, 100, 100),
        cell(1, 1, 'dh_07', 1, 100, 100),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
  },
};

/**
 * 阿格莱雅 (Aglaea) & 衣匠 (Garmentmaker) — Pure 12 FPS Animation Standard (1 keyframe = 5 logic ticks @ 60 Hz).
 */
export const AGLAEA_SPRITE_MANIFEST: CharacterSpriteManifest = {
  fighterId: 'aglaea',
  sheets: {
    ag_01: './assets/sprites/aglaea/v2_01_move.png',
    ag_02: './assets/sprites/aglaea/v2_02_jump_dash.png',
    ag_03: './assets/sprites/aglaea/v2_03_light_combo.png',
    ag_04: './assets/sprites/aglaea/v2_04_thrust_air.png',
    ag_05: './assets/sprites/aglaea/v2_05_puppet_death.png',
    ag_06: './assets/sprites/aglaea/v2_06_skill_ult.png',
    ag_07: './assets/sprites/aglaea/v2_07_puppet_a.png',
    ag_08: './assets/sprites/aglaea/v2_08_puppet_b.png',
  },
  portraitUrl: './assets/portraits/aglaea.png',
  ultimateIconUrl: './assets/icons/ultimates/aglaea.png',
  scale: 1,
  hasNativeKnockdown: true,
  clips: {
    idle: {
      frames: [
        cell(0, 0, 'ag_01', 2),
        cell(1, 0, 'ag_01', 2),
        cell(2, 0, 'ag_01', 2),
        cell(3, 0, 'ag_01', 2),
        cell(0, 1, 'ag_01', 2),
        cell(1, 1, 'ag_01'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    walk_f: {
      frames: [
        cell(0, 2, 'ag_01'),
        cell(1, 2, 'ag_01'),
        cell(2, 2, 'ag_01'),
        cell(3, 2, 'ag_01'),
        cell(0, 3, 'ag_01'),
        cell(1, 3, 'ag_01'),
        cell(2, 3, 'ag_01'),
        cell(3, 3, 'ag_01'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    walk_b: {
      frames: [
        cell(3, 3, 'ag_01'),
        cell(2, 3, 'ag_01'),
        cell(1, 3, 'ag_01'),
        cell(0, 3, 'ag_01'),
        cell(3, 2, 'ag_01'),
        cell(2, 2, 'ag_01'),
        cell(1, 2, 'ag_01'),
        cell(0, 2, 'ag_01'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    turn: {
      frames: [
        cell(2, 1, 'ag_01'),
        cell(3, 1, 'ag_01'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    jump_squat: {
      frames: [
        cell(0, 0, 'ag_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    jump_up: {
      frames: [
        cell(1, 0, 'ag_02'),
        cell(2, 0, 'ag_02'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    jump_apex: {
      frames: [
        cell(3, 0, 'ag_02'),
        cell(0, 1, 'ag_02'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    jump_fall: {
      frames: [
        cell(1, 1, 'ag_02'),
        cell(2, 1, 'ag_02'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    landing: {
      frames: [
        cell(3, 1, 'ag_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    airborne: {
      frames: [
        cell(1, 0, 'ag_02'),
        cell(3, 0, 'ag_02'),
        cell(1, 1, 'ag_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    dash_f: {
      frames: [
        cell(0, 2, 'ag_02'),
        cell(1, 2, 'ag_02'),
        cell(2, 2, 'ag_02'),
        cell(3, 2, 'ag_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    dash_b: {
      frames: [
        cell(3, 2, 'ag_02'),
        cell(0, 2, 'ag_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    air_dash: {
      frames: [
        cell(3, 3, 'ag_04'),
        cell(2, 1, 'ag_06'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    crouch: {
      frames: [
        cell(3, 1, 'ag_03'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    guard: {
      frames: [
        cell(3, 3, 'ag_02'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    blockstun: {
      frames: [
        cell(1, 3, 'ag_02'),
        cell(2, 3, 'ag_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    parry: {
      frames: [
        cell(0, 3, 'ag_02'),
        cell(1, 3, 'ag_02'),
        cell(2, 3, 'ag_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    hitstun: {
      frames: [
        cell(1, 1, 'ag_03'),
        cell(2, 1, 'ag_03'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    weakness_broken: {
      frames: [
        cell(1, 3, 'ag_04', 2),
        cell(2, 3, 'ag_04', 2),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    knockdown: {
      frames: [
        cell(2, 2, 'ag_05'),
        cell(3, 2, 'ag_05'),
        cell(0, 3, 'ag_05'),
        cell(1, 3, 'ag_05'),
        cell(2, 3, 'ag_05'),
        cell(3, 3, 'ag_05'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    wakeup: {
      frames: [
        cell(2, 1, 'ag_04'),
        cell(3, 1, 'ag_04'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    ko: {
      frames: [
        cell(2, 2, 'ag_05'),
        cell(3, 2, 'ag_05'),
        cell(0, 3, 'ag_05'),
        cell(1, 3, 'ag_05'),
        cell(2, 3, 'ag_05'),
        cell(3, 3, 'ag_05', 4),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    victory: {
      frames: [
        cell(1, 3, 'ag_03', 3),
        cell(3, 3, 'ag_03', 4),
        cell(2, 3, 'ag_03', 12),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    light_1: {
      frames: [
        cell(0, 0, 'ag_03'),
        cell(1, 0, 'ag_03'),
        cell(2, 0, 'ag_03'),
        cell(3, 0, 'ag_03'),
        cell(0, 1, 'ag_03'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    light_2: {
      frames: [
        cell(0, 2, 'ag_03'),
        cell(1, 2, 'ag_03'),
        cell(2, 2, 'ag_03'),
        cell(3, 2, 'ag_03'),
        cell(0, 3, 'ag_03'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    light_3: {
      frames: [
        cell(0, 0, 'ag_04'),
        cell(1, 0, 'ag_04'),
        cell(2, 0, 'ag_04'),
        cell(3, 0, 'ag_04'),
        cell(0, 1, 'ag_04'),
        cell(1, 1, 'ag_04'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    air_attack: {
      frames: [
        cell(0, 2, 'ag_04'),
        cell(1, 2, 'ag_04'),
        cell(2, 2, 'ag_04'),
        cell(3, 2, 'ag_04'),
        cell(0, 3, 'ag_04'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    puppet_hold: {
      frames: [
        cell(1, 0, 'ag_05'),
        cell(2, 0, 'ag_05'),
        cell(3, 0, 'ag_05'),
        cell(0, 1, 'ag_05'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    heavy: {
      frames: [
        cell(2, 1, 'ag_05'),
        cell(3, 1, 'ag_05'),
        cell(0, 2, 'ag_05'),
        cell(1, 2, 'ag_05'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    skill: {
      frames: [
        cell(0, 0, 'ag_06'),
        cell(1, 0, 'ag_06'),
        cell(2, 0, 'ag_06'),
        cell(3, 0, 'ag_06'),
        cell(0, 1, 'ag_06'),
        cell(1, 1, 'ag_06'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    ultimate: {
      frames: [
        cell(3, 1, 'ag_06'),
        cell(0, 2, 'ag_06'),
        cell(1, 2, 'ag_06'),
        cell(2, 2, 'ag_06'),
        cell(3, 2, 'ag_06'),
        cell(0, 3, 'ag_06'),
        cell(1, 3, 'ag_06'),
        cell(2, 3, 'ag_06'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    puppet_summon: {
      frames: [
        cell(0, 0, 'ag_07'),
        cell(1, 0, 'ag_07'),
        cell(2, 0, 'ag_07'),
        cell(3, 0, 'ag_07'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    puppet_idle: {
      frames: [
        cell(0, 1, 'ag_07'),
        cell(1, 1, 'ag_07'),
        cell(2, 1, 'ag_07'),
        cell(3, 1, 'ag_07'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    puppet_glide: {
      frames: [
        cell(0, 2, 'ag_07'),
        cell(1, 2, 'ag_07'),
        cell(2, 2, 'ag_07'),
        cell(3, 2, 'ag_07'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    puppet_scissor: {
      frames: [
        cell(0, 0, 'ag_08'),
        cell(1, 0, 'ag_08'),
        cell(2, 0, 'ag_08'),
        cell(3, 0, 'ag_08'),
        cell(0, 1, 'ag_08'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    puppet_coop: {
      frames: [
        cell(1, 1, 'ag_08'),
        cell(2, 1, 'ag_08'),
        cell(3, 1, 'ag_08'),
        cell(0, 2, 'ag_08'),
        cell(1, 2, 'ag_08'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    puppet_ult: {
      frames: [
        cell(2, 2, 'ag_08'),
        cell(3, 2, 'ag_08'),
        cell(0, 3, 'ag_08'),
        cell(1, 3, 'ag_08'),
        cell(2, 3, 'ag_08'),
        cell(3, 3, 'ag_08'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
  },
};

/**
 * 绯英 (Feiying) — Pure 12 FPS Animation Standard (1 keyframe = 5 logic ticks @ 60 Hz).
 */
export const FEIYING_SPRITE_MANIFEST: CharacterSpriteManifest = {
  fighterId: 'feiying',
  sheets: {
    fy_01: './assets/sprites/feiying/v2_01_move.png',
    fy_02: './assets/sprites/feiying/v2_02_jump_dash.png',
    fy_03: './assets/sprites/feiying/v2_03_light_combo.png',
    fy_04: './assets/sprites/feiying/v2_04_air_heavy.png',
    fy_05: './assets/sprites/feiying/v2_05_skill_parry.png',
    fy_06: './assets/sprites/feiying/v2_06_death_ult.png',
    fy_07: './assets/sprites/feiying/v2_07_vfx_slashes.png',
    fy_08: './assets/sprites/feiying/v2_08_vfx_fox_ult.png',
    fy_09: './assets/sprites/feiying/v2_09_air_fall.png',
    fy_10: './assets/sprites/feiying/v2_10_run_tights.png',
    fy_11: './assets/sprites/feiying/v2_11_air_somersault.png',
  },
  portraitUrl: './assets/portraits/feiying.png',
  ultimateIconUrl: './assets/icons/ultimates/feiying.png',
  scale: 1,
  hasNativeKnockdown: true,
  clips: {
    idle: {
      frames: [
        cell(0, 0, 'fy_01', 2),
        cell(2, 0, 'fy_01', 2),
        cell(3, 0, 'fy_01', 2),
        cell(0, 1, 'fy_01', 2),
        cell(1, 1, 'fy_01'),
        cell(3, 0, 'fy_01'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    walk_f: {
      frames: [
        cell(0, 0, 'fy_10'),
        cell(1, 0, 'fy_10'),
        cell(2, 0, 'fy_10'),
        cell(3, 0, 'fy_10'),
        cell(0, 1, 'fy_10'),
        cell(1, 1, 'fy_10'),
        cell(2, 1, 'fy_10'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    walk_b: {
      frames: [
        cell(3, 1, 'fy_10'),
        cell(2, 1, 'fy_10'),
        cell(1, 1, 'fy_10'),
        cell(0, 1, 'fy_10'),
        cell(3, 0, 'fy_10'),
        cell(2, 0, 'fy_10'),
        cell(1, 0, 'fy_10'),
        cell(0, 0, 'fy_10'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    turn: {
      frames: [
        cell(2, 1, 'fy_01'),
        cell(3, 1, 'fy_01'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    jump_squat: {
      frames: [
        cell(0, 0, 'fy_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    jump_up: {
      frames: [
        cell(0, 3, 'fy_09'),
        cell(1, 3, 'fy_09'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    jump_apex: {
      frames: [
        cell(2, 1, 'fy_09'),
        cell(0, 2, 'fy_09'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    jump_fall: {
      frames: [
        cell(0, 2, 'fy_09'),
        cell(1, 2, 'fy_09'),
        cell(2, 2, 'fy_09'),
        cell(3, 2, 'fy_09'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    landing: {
      frames: [
        cell(2, 3, 'fy_09'),
        cell(3, 3, 'fy_09'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    dash_f: {
      frames: [
        cell(0, 2, 'fy_02'),
        cell(1, 2, 'fy_02'),
        cell(2, 2, 'fy_02'),
        cell(3, 2, 'fy_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    dash_b: {
      frames: [
        cell(3, 2, 'fy_02'),
        cell(2, 2, 'fy_02'),
        cell(1, 2, 'fy_02'),
        cell(0, 2, 'fy_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    air_dash: {
      frames: [
        cell(1, 2, 'fy_02'),
        cell(2, 2, 'fy_02'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    crouch: {
      frames: [
        cell(2, 3, 'fy_02'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    guard: {
      frames: [
        cell(3, 3, 'fy_02'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    blockstun: {
      frames: [
        cell(2, 1, 'fy_04'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    parry: {
      frames: [
        cell(1, 1, 'fy_04'),
        cell(2, 1, 'fy_04'),
        cell(3, 1, 'fy_04'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    hitstun: {
      frames: [
        cell(0, 3, 'fy_02'),
        cell(1, 3, 'fy_02'),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    weakness_broken: {
      frames: [
        cell(0, 3, 'fy_02', 2),
        cell(1, 3, 'fy_02', 2),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    knockdown: {
      frames: [
        cell(0, 0, 'fy_06'),
        cell(1, 0, 'fy_06'),
        cell(2, 0, 'fy_06'),
        cell(3, 0, 'fy_06'),
        cell(0, 1, 'fy_06'),
        cell(1, 1, 'fy_06', 3),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    wakeup: {
      frames: [
        cell(2, 1, 'fy_06'),
        cell(3, 1, 'fy_06'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    ko: {
      frames: [
        cell(0, 0, 'fy_06'),
        cell(1, 0, 'fy_06'),
        cell(2, 0, 'fy_06'),
        cell(3, 0, 'fy_06'),
        cell(0, 1, 'fy_06'),
        cell(1, 1, 'fy_06', 4),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    victory: {
      frames: [
        cell(1, 3, 'fy_05', 2),
        cell(2, 3, 'fy_05', 2),
        cell(3, 3, 'fy_05', 10),
      ],
      ticksPerFrame: F12,
      loop: true,
    },
    light_1: {
      frames: [
        cell(0, 0, 'fy_03'),
        cell(1, 0, 'fy_03'),
        cell(2, 0, 'fy_03'),
        cell(3, 0, 'fy_03'),
        cell(0, 1, 'fy_03'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    light_2: {
      frames: [
        cell(1, 1, 'fy_03'),
        cell(2, 1, 'fy_03'),
        cell(3, 1, 'fy_03'),
        cell(0, 2, 'fy_03'),
        cell(1, 2, 'fy_03'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    light_3: {
      frames: [
        cell(2, 2, 'fy_03'),
        cell(3, 2, 'fy_03'),
        cell(0, 3, 'fy_03'),
        cell(1, 3, 'fy_03'),
        cell(2, 3, 'fy_03'),
        cell(3, 3, 'fy_03'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    air_attack: {
      frames: [
        cell(0, 2, 'fy_11', 1, 96, 204),
        cell(1, 2, 'fy_11', 1, 115, 210),
        cell(2, 2, 'fy_11', 1, 110, 192),
        cell(3, 2, 'fy_11', 1, 98, 191),
        cell(0, 3, 'fy_11', 1, 100, 193),
        cell(1, 3, 'fy_11'),
        cell(2, 3, 'fy_11', 1, 99, 193),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    heavy: {
      frames: [
        cell(0, 2, 'fy_04'),
        cell(1, 2, 'fy_04'),
        cell(2, 2, 'fy_04'),
        cell(3, 2, 'fy_04'),
        cell(0, 3, 'fy_04'),
        cell(1, 3, 'fy_04'),
        cell(2, 3, 'fy_04'),
        cell(3, 3, 'fy_04'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    skill: {
      frames: [
        cell(0, 0, 'fy_05'),
        cell(1, 0, 'fy_05'),
        cell(2, 0, 'fy_05'),
        cell(3, 0, 'fy_05'),
        cell(0, 1, 'fy_05'),
        cell(1, 1, 'fy_05'),
        cell(2, 1, 'fy_05'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    parry_counter: {
      frames: [
        cell(3, 1, 'fy_05'),
        cell(0, 2, 'fy_05'),
        cell(1, 2, 'fy_05'),
        cell(2, 2, 'fy_05'),
        cell(3, 2, 'fy_05'),
        cell(0, 3, 'fy_05'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    ultimate: {
      frames: [
        cell(0, 2, 'fy_06'),
        cell(1, 2, 'fy_06'),
        cell(2, 2, 'fy_06'),
        cell(3, 2, 'fy_06'),
        cell(0, 3, 'fy_06'),
        cell(1, 3, 'fy_06'),
        cell(2, 3, 'fy_06'),
        cell(3, 3, 'fy_06'),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    parry_flash: {
      frames: [
        cell(0, 0, 'fy_07', 1, 100, 100),
        cell(1, 0, 'fy_07', 1, 100, 100),
        cell(2, 0, 'fy_07', 1, 100, 100),
        cell(3, 0, 'fy_07', 1, 100, 100),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    sakura_mark: {
      frames: [
        cell(0, 1, 'fy_07', 1, 100, 100),
        cell(1, 1, 'fy_07', 1, 100, 100),
        cell(2, 1, 'fy_07', 1, 100, 100),
        cell(3, 1, 'fy_07', 1, 100, 100),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    ult_web: {
      frames: [
        cell(0, 2, 'fy_07', 1, 100, 100),
        cell(1, 2, 'fy_07', 1, 100, 100),
        cell(2, 2, 'fy_07', 1, 100, 100),
        cell(3, 2, 'fy_07', 1, 100, 100),
        cell(0, 3, 'fy_07', 1, 100, 100),
        cell(1, 3, 'fy_07', 1, 100, 100),
        cell(2, 3, 'fy_07', 1, 100, 100),
        cell(3, 3, 'fy_07', 1, 100, 100),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
    ult_fox: {
      frames: [
        cell(1, 0, 'fy_08', 1, 100, 118),
        cell(2, 0, 'fy_08', 1, 100, 118),
        cell(1, 1, 'fy_08', 1, 100, 118),
        cell(2, 1, 'fy_08', 1, 100, 118),
        cell(3, 1, 'fy_08', 1, 100, 118),
        cell(1, 2, 'fy_08', 1, 100, 118),
        cell(0, 3, 'fy_08', 1, 100, 118),
        cell(1, 3, 'fy_08', 1, 100, 118),
      ],
      ticksPerFrame: F12,
      loop: false,
    },
  },
};

export const ALL_SPRITE_MANIFESTS: readonly CharacterSpriteManifest[] = [
  FIREFLY_SPRITE_MANIFEST,
  DANHENG_SPRITE_MANIFEST,
  AGLAEA_SPRITE_MANIFEST,
  FEIYING_SPRITE_MANIFEST,
];
