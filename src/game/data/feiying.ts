import { animFrames } from '@engine/core/constants';
import { toFixed } from '@engine/math/fixed';
import type { FighterDef } from '@engine/types/fighter';

/**
 * 绯英 (Feiying) — 欢愉 · 物理 (和风居合落樱剑豪)
 * Pure 12 FPS Design Document Spec (`chr_design_docs/绯英.md`):
 * - Fighting Style: Iaijutsu Quick-Draw × Foresight Perfect Parry Counter × Delayed Sakura Mark Detonation
 * - 3-hit Light combo: Quick Draw 1 (5f) -> Rising Cut 2 (5f) -> Sheath Finisher 3 (6f)
 * - Aerial Full-Moon 360° Slash (5f), Sakura Step Dash (4f), Katana Deflect Guard (3f)
 * - Heavy (8f — 蓄力居合·一闪): Pass-through crimson flash-cut planting 0.3s delayed Sakura Cross-Slash detonation on sheathing!
 * - Skill (7f — 绯樱瞬步): Pass-through phantom dash-cut planting 「绯樱印记」; press Skill again mid-move (or on marked foe) for reversing 2nd cut detonation!
 * - Perfect Parry Counter (6f — 见切·绯樱反斩): Triggered on 150ms Foresight Parry -> 100ms freeze + 3f cross-star flash + unstoppable pass-through counter cut -> F6 scabbard-click DOUBLE damage Sakura detonation!
 * - Ultimate (8f — 落英归鞘): Vanish into sakura petals + 5f Dimensional Crimson Slash Web -> scabbard-click full-screen detonation!
 */
export const FEIYING_DEF: FighterDef = {
  id: 'feiying',
  name: '绯英',
  englishName: 'FEIYING',
  title: '落樱居合 · 见切剑豪',
  element: 'physical',
  path: 'elation',
  hasIaijutsu: true,
  maxHp: 2000,
  maxToughness: 90,
  walkSpeedF: toFixed(3.85),
  walkSpeedB: toFixed(3.1),
  dashSpeedF: toFixed(8.6),
  dashSpeedB: toFixed(7.0),
  dashDuration: animFrames(4), // 4f @ 12 FPS (20 sim ticks)
  jumpVelocityY: toFixed(12.8),
  jumpVelocityX: toFixed(4.0),
  gravity: toFixed(0.6),
  pushbox: {
    offsetX: toFixed(-14),
    offsetY: toFixed(0),
    width: toFixed(28),
    height: toFixed(66),
  },
  standingHurtbox: {
    offsetX: toFixed(-17),
    offsetY: toFixed(0),
    width: toFixed(34),
    height: toFixed(76),
  },
  crouchingHurtbox: {
    offsetX: toFixed(-19),
    offsetY: toFixed(0),
    width: toFixed(38),
    height: toFixed(50),
  },
  airHurtbox: {
    offsetX: toFixed(-17),
    offsetY: toFixed(8),
    width: toFixed(34),
    height: toFixed(64),
  },
  ultimateTitle: '落英灵狐 · 归鞘绝斩',
  palette: {
    primary: '#1f1620',
    secondary: '#fff5f7',
    accent: '#fb7185',
    hair: '#fbcfe8',
    skin: '#ffe8df',
    weaponGlow: '#f43f5e',
    enhancedGlow: '#fda4af',
    uiColor: '#fb7185',
  },
  moves: {
    light_1: {
      id: 'light_1',
      name: '轻攻一段·平抽居合',
      animKey: 'light_1',
      groundOnly: true,
      totalFrames: animFrames(5), // 5f @ 12 FPS (25 sim ticks): F1 hilt crouch, F2-F3 quick-draw slash, F4-F5 drawn poise
      hitboxes: [
        {
          startFrame: 5,
          endFrame: 15,
          box: {
            offsetX: toFixed(12),
            offsetY: toFixed(22),
            width: toFixed(54),
            height: toFixed(32),
          },
        },
      ],
      damage: 44,
      chipDamage: 5,
      toughnessDamage: 10,
      guardToughnessDamage: 5,
      hitstun: 20,
      blockstun: 12,
      hitstop: 4,
      knockbackX: toFixed(2.1),
      knockbackY: toFixed(0),
      spCost: 0,
      spGainOnConnect: 1,
      energyCost: 0,
      energyGainOnHit: 8,
      energyGainOnBlock: 4,
      cancelWindowStart: 11,
      cancelInto: ['light_2', 'heavy', 'skill', 'ultimate'],
      impulses: [{ frame: 5, vx: toFixed(2.6), vy: 0 }],
      sfx: 'light',
    },
    light_2: {
      id: 'light_2',
      name: '轻攻二段·反手斜挑',
      animKey: 'light_2',
      groundOnly: true,
      totalFrames: animFrames(5), // 5f @ 12 FPS (25 sim ticks): F1 low grip, F2-F3 rising crimson crescent, F4-F5 wrist recover
      hitboxes: [
        {
          startFrame: 6,
          endFrame: 15,
          box: {
            offsetX: toFixed(12),
            offsetY: toFixed(18),
            width: toFixed(56),
            height: toFixed(44),
          },
        },
      ],
      damage: 56,
      chipDamage: 6,
      toughnessDamage: 14,
      guardToughnessDamage: 7,
      hitstun: 24,
      blockstun: 13,
      hitstop: 5,
      knockbackX: toFixed(2.5),
      knockbackY: toFixed(1.2),
      spCost: 0,
      spGainOnConnect: 1,
      energyCost: 0,
      energyGainOnHit: 10,
      energyGainOnBlock: 5,
      cancelWindowStart: 11,
      cancelInto: ['light_3', 'heavy', 'skill', 'ultimate'],
      canJumpCancelOnHit: true,
      impulses: [{ frame: 6, vx: toFixed(3.1), vy: 0 }],
      sfx: 'light',
    },
    light_3: {
      id: 'light_3',
      name: '轻攻三段·旋身纳鞘',
      animKey: 'light_3',
      groundOnly: true,
      totalFrames: animFrames(6), // 6f @ 12 FPS (30 sim ticks): F1 spin, F2-F3 ink-crimson horizontal sweep, F4-F6 flick & sheath!
      hitboxes: [
        {
          startFrame: 6,
          endFrame: 16,
          box: {
            offsetX: toFixed(10),
            offsetY: toFixed(16),
            width: toFixed(68),
            height: toFixed(44),
          },
        },
      ],
      damage: 84,
      chipDamage: 10,
      toughnessDamage: 20,
      guardToughnessDamage: 11,
      hitstun: 22,
      blockstun: 14,
      hitstop: 7,
      knockbackX: toFixed(5.5),
      knockbackY: toFixed(3.6),
      spCost: 0,
      spGainOnConnect: 1,
      energyCost: 0,
      energyGainOnHit: 12,
      energyGainOnBlock: 6,
      cancelWindowStart: 12,
      cancelInto: ['heavy', 'skill', 'ultimate'],
      canJumpCancelOnHit: true,
      impulses: [{ frame: 6, vx: toFixed(4.8), vy: 0 }],
      sfx: 'heavy',
    },
    air_attack: {
      id: 'air_attack',
      name: '空中圆月斩',
      animKey: 'air_attack',
      airOnly: true,
      cancelOnLand: true,
      totalFrames: animFrames(7), // 7f @ 12 FPS (35 sim ticks): smooth progressive 360° clockwise somersault (+35°→90°→140°→195°→255°→315°→350°)
      hitboxes: [
        {
          startFrame: 6,
          endFrame: 28,
          box: {
            offsetX: toFixed(-24),
            offsetY: toFixed(0),
            width: toFixed(88),
            height: toFixed(74),
          },
        },
      ],
      damage: 78,
      chipDamage: 9,
      toughnessDamage: 19,
      guardToughnessDamage: 10,
      hitstun: 22,
      blockstun: 13,
      hitstop: 6,
      knockbackX: toFixed(3.8),
      knockbackY: toFixed(1.4),
      spCost: 0,
      spGainOnConnect: 1,
      energyCost: 0,
      energyGainOnHit: 11,
      energyGainOnBlock: 5,
      cancelWindowStart: 6,
      cancelInto: ['ultimate'],
      impulses: [
        { frame: 4, vx: toFixed(2.2), vy: toFixed(3.4) },
        { frame: 18, vx: toFixed(1.8), vy: toFixed(1.6) },
      ], // Smooth mid-air hang so all 8 progressive 360° somersault frames complete cleanly!
      sfx: 'heavy',
    },
    heavy: {
      id: 'heavy',
      name: '重击·蓄力居合一闪',
      animKey: 'heavy',
      groundOnly: true,
      totalFrames: animFrames(8), // 8f @ 12 FPS (40 sim ticks): F1-F2 hilt glint charge, F3-F4 pass-through flash cut, F5-F8 sheath (plants mark; detonates if already marked!)
      invincibleRange: [10, 19], // Pass-through flash cut i-frames!
      hitboxes: [
        {
          startFrame: 11,
          endFrame: 20,
          box: {
            offsetX: toFixed(-10),
            offsetY: toFixed(16),
            width: toFixed(92),
            height: toFixed(40),
          },
        },
      ],
      damage: 86, // Plants 「绯樱印记」 on unmarked foe; detonates existing mark on sheathing for 2nd hit!
      chipDamage: 14,
      toughnessDamage: 20,
      guardToughnessDamage: 12,
      hitstun: 28,
      blockstun: 16,
      hitstop: 7,
      knockbackX: toFixed(1.6), // Keeps foe cleanly behind Feiying for dramatic sheathing detonation!
      knockbackY: toFixed(0),
      spCost: 0,
      spGainOnConnect: 0,
      energyCost: 0,
      energyGainOnHit: 14,
      energyGainOnBlock: 8,
      cancelWindowStart: 22,
      cancelInto: ['skill', 'ultimate'],
      impulses: [
        { frame: 10, vx: toFixed(11.4), vy: 0 },
        { frame: 20, vx: toFixed(1.2), vy: 0 },
      ],
      sfx: 'heavy',
    },
    skill: {
      id: 'skill',
      name: '战技·绯樱瞬步',
      animKey: 'skill',
      groundOnly: true,
      totalFrames: animFrames(7), // 7f @ 12 FPS (35 sim ticks): F1 coil, F2-F3 phantom pass-through mark, F4-F5 reversing cut detonate, F6-F7 recover
      invincibleRange: [5, 13], // Brief phantom pass-through invincibility!
      hitboxes: [
        {
          startFrame: 6,
          endFrame: 15,
          hitGroup: 0,
          box: {
            offsetX: toFixed(-8),
            offsetY: toFixed(14),
            width: toFixed(80),
            height: toFixed(46),
          },
        },
        {
          // Frame 5 @ 12 FPS (1-based ticks 21..25): reverse backhand crimson slash behind Feiying's back!
          startFrame: 21,
          endFrame: 25,
          hitGroup: 1,
          damage: 46,
          chipDamage: 8,
          toughnessDamage: 12,
          guardToughnessDamage: 7,
          hitstun: 22,
          blockstun: 12,
          hitstop: 5,
          knockbackX: toFixed(3.2),
          box: {
            offsetX: toFixed(-74),
            offsetY: toFixed(16),
            width: toFixed(78),
            height: toFixed(56),
          },
        },
      ],
      damage: 78, // Plants 「绯樱印记」; pressing Skill again detonates immediately for +72 DMG!
      chipDamage: 12,
      toughnessDamage: 20,
      guardToughnessDamage: 12,
      hitstun: 24,
      blockstun: 14,
      hitstop: 6,
      knockbackX: toFixed(2.0),
      knockbackY: toFixed(0),
      spCost: 1,
      spGainOnConnect: 0,
      energyCost: 0,
      energyGainOnHit: 14,
      energyGainOnBlock: 8,
      cancelWindowStart: 18,
      cancelInto: ['ultimate'],
      impulses: [
        { frame: 5, vx: toFixed(9.8), vy: 0 },
        { frame: 16, vx: toFixed(-4.2), vy: 0 }, // Swift reversing backhand step!
      ],
      sfx: 'skill',
    },
    parry_counter: {
      id: 'parry_counter',
      name: '见切·绯樱反斩',
      animKey: 'parry_counter',
      groundOnly: true,
      totalFrames: animFrames(6), // 6f @ 12 FPS (30 sim ticks): F1 low foresight, F2-F3 explosive pass-through counter, F4 stop, F5-F6 sheath click -> 2x detonate!
      invincibleRange: [1, 24], // Unstoppable Super-Armor / Invincible foresight counter!
      hitboxes: [
        {
          startFrame: 6,
          endFrame: 15,
          box: {
            offsetX: toFixed(-12),
            offsetY: toFixed(12),
            width: toFixed(104),
            height: toFixed(52),
          },
        },
      ],
      damage: 112, // +112 DOUBLE-DAMAGE Sakura Mark detonation on F6 scabbard click!
      chipDamage: 20,
      toughnessDamage: 30,
      guardToughnessDamage: 18,
      hitstun: 36,
      blockstun: 18,
      hitstop: 7,
      knockbackX: toFixed(1.4),
      knockbackY: toFixed(0),
      spCost: 0,
      spGainOnConnect: 0,
      energyCost: 0,
      energyGainOnHit: 16,
      energyGainOnBlock: 8,
      impulses: [
        { frame: 5, vx: toFixed(12.2), vy: 0 },
        { frame: 15, vx: toFixed(1.0), vy: 0 },
      ],
      sfx: 'heavy',
    },
    ultimate: {
      id: 'ultimate',
      name: '终结技·落英灵狐归鞘',
      animKey: 'ultimate',
      totalFrames: animFrames(8), // 8f @ 12 FPS (40 sim ticks): F1-F2 charge, F3 vanish -> 5f Ult Slash Web, F4-F5 mid-air flash, F6-F8 sheath click -> full detonate!
      superFlashFrames: animFrames(5), // 5f @ 12 FPS (25 sim ticks)
      invincibleRange: [1, 28],
      hitboxes: [
        {
          startFrame: 11,
          endFrame: 26,
          box: {
            offsetX: toFixed(-16),
            offsetY: toFixed(4),
            width: toFixed(148),
            height: toFixed(84),
          },
        },
      ],
      damage: 175, // +112 full-screen scabbard-click detonation on F8!
      chipDamage: 38,
      toughnessDamage: 48,
      guardToughnessDamage: 30,
      hitstun: 42,
      blockstun: 22,
      hitstop: 12,
      knockbackX: toFixed(3.0),
      knockbackY: toFixed(2.0),
      causesKnockdown: false, // Final scabbard-click detonation sends them flying!
      spCost: 0,
      spGainOnConnect: 1,
      energyCost: 100,
      energyGainOnHit: 0,
      energyGainOnBlock: 0,
      impulses: [
        { frame: 10, vx: toFixed(8.6), vy: 0 },
        { frame: 24, vx: toFixed(1.2), vy: 0 },
      ],
      sfx: 'ultimate',
    },
  },
};
