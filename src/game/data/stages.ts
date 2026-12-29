import { toFixed } from '@engine/math/fixed';
import type { StageDef } from '@engine/types/stage';

/**
 * Penacony: Golden Hour — Pure Hand-Painted BVN-Style Panoramic Stage (1280×720, >3.1× original area).
 * All playable architectural ledges are aligned 1:1 to the painted pixel artwork with ZERO visual
 * platform markers drawn over the scene:
 * - Bottom main floor: ornate champagne-gold & dark marble boulevard (`floorImageY = 636`)
 * - Right hovering vintage limousine hood (`y=112`) & flat roof (`y=147`)
 * - Left gilded brass boutique balcony (`y=192`)
 * - Center-right grand Art Deco theater canopy (`y=244`)
 * - Upper-left ornamental golden skybridge (`y=396`)
 */
export const PENACONY_STAGE: StageDef = {
  id: 'penacony',
  name: '匹诺康尼 · 黄金的时刻',
  englishName: 'PENACONY · GOLDEN HOUR',
  subtitle: '无缝手绘黄金都会 · 精品阳台 / 盛会雨棚 / 悬浮豪车 / 黄金天桥',
  renderMode: 'illustrated',
  backgroundUrl: './assets/stages/penacony_bvn.png',
  width: toFixed(1280),
  height: 720,
  floorImageY: 636,
  spawnP1X: toFixed(490),
  spawnP2X: toFixed(790),
  platformStyle: 'penacony_gold',
  accentColor: '#fbbf24',
  secondaryColor: '#4ef2c8',
  zones: [
    {
      id: 'penacony_west',
      name: '黄金精品街 · 阳台与天桥',
      englishName: 'BOUTIQUE BALCONY & SKYBRIDGE',
      minX: toFixed(0),
      maxX: toFixed(460),
    },
    {
      id: 'penacony_center',
      name: '白日梦主大道 · 盛会剧院',
      englishName: 'GOLDEN HOUR BOULEVARD',
      minX: toFixed(460),
      maxX: toFixed(920),
    },
    {
      id: 'penacony_east',
      name: '复古车廊 · 悬浮豪车泊位',
      englishName: 'HOVER LIMOUSINE PROMENADE',
      minX: toFixed(920),
      maxX: toFixed(1280),
    },
  ],
  groundProfile: [
    { x: toFixed(0), y: toFixed(0) },
    { x: toFixed(1280), y: toFixed(0) },
  ],
  platforms: [
    // Index 0: single-jump reachable hovering limousine hood step-up (`y=112` over `y=0`)
    {
      id: 'penacony_limo_hood',
      x: toFixed(974),
      y: toFixed(112),
      width: toFixed(80),
      oneWay: true,
      kind: 'invisible_ledge',
      label: '悬浮豪车车头',
    },
    {
      id: 'penacony_limo_roof',
      x: toFixed(1052),
      y: toFixed(147),
      width: toFixed(164),
      oneWay: true,
      kind: 'invisible_ledge',
      label: '悬浮豪车车顶',
    },
    {
      id: 'penacony_left_balcony',
      x: toFixed(0),
      y: toFixed(192),
      width: toFixed(316),
      oneWay: true,
      kind: 'invisible_ledge',
      label: '左侧黄铜阳台',
    },
    {
      id: 'penacony_theater_canopy',
      x: toFixed(606),
      y: toFixed(244),
      width: toFixed(402),
      oneWay: true,
      kind: 'invisible_ledge',
      label: '盛会剧院黄金雨棚',
    },
    {
      id: 'penacony_skybridge',
      x: toFixed(162),
      y: toFixed(396),
      width: toFixed(468),
      oneWay: true,
      kind: 'invisible_ledge',
      label: '左上角黄金天桥',
    },
  ],
  bouncePads: [],
};

export const HERTA_STAGE: StageDef = {
  id: 'herta',
  name: '黑塔空间站 · 观测连廊',
  englishName: 'HERTA STATION · OBSERVATION ATRIUM',
  subtitle: '无缝手绘全景大厅 · 偏心星盘中庭 / 奇物收容廊 / 二层回廊 / 硬光能量桥',
  renderMode: 'illustrated',
  backgroundUrl: './assets/stages/herta_bvn.png',
  width: toFixed(1280),
  height: 720,
  floorImageY: 640,
  spawnP1X: toFixed(480),
  spawnP2X: toFixed(790),
  platformStyle: 'herta_holo',
  accentColor: '#38bdf8',
  secondaryColor: '#fbbf24',
  zones: [
    {
      id: 'herta_west',
      name: '西区 · 奇物收容廊与电梯井',
      englishName: 'CURIO GALLERY & ELEVATOR SHAFT',
      minX: toFixed(0),
      maxX: toFixed(420),
    },
    {
      id: 'herta_center',
      name: '中区 · 偏心星盘观测中庭',
      englishName: 'ASTROLABE OBSERVATION ATRIUM',
      minX: toFixed(420),
      maxX: toFixed(760),
    },
    {
      id: 'herta_east',
      name: '东区 · 硬光能量桥与停机港湾',
      englishName: 'HARD-LIGHT BRIDGES & HANGAR BAY',
      minX: toFixed(760),
      maxX: toFixed(1280),
    },
  ],
  groundProfile: [
    { x: toFixed(0), y: toFixed(0) },
    { x: toFixed(1280), y: toFixed(0) },
  ],
  platforms: [
    // Right curved outer landing deck (single-jump reachable from main floor)
    {
      id: 'herta_right_pad',
      x: toFixed(1150),
      y: toFixed(82),
      width: toFixed(130),
      oneWay: true,
      kind: 'invisible_ledge',
      label: '右侧外部停机台',
    },
    // Lower ice-cyan wall-anchored hard-light energy bridge (double-jump from floor)
    {
      id: 'herta_cyan_bridge',
      x: toFixed(748),
      y: toFixed(166),
      width: toFixed(238),
      oneWay: true,
      kind: 'invisible_ledge',
      label: '冰青硬光能量桥',
    },
    // Left freight gate upper bulkhead ledge
    {
      id: 'herta_curio_gate',
      x: toFixed(0),
      y: toFixed(206),
      width: toFixed(134),
      oneWay: true,
      kind: 'invisible_ledge',
      label: '货运闸口平台',
    },
    // Upper amber-orange wall-anchored hard-light energy bridge (single jump from cyan bridge)
    {
      id: 'herta_amber_bridge',
      x: toFixed(748),
      y: toFixed(276),
      width: toFixed(248),
      oneWay: true,
      kind: 'invisible_ledge',
      label: '琥珀硬光能量桥',
    },
    // Mid-left titanium-white 2nd-floor corridor balcony
    {
      id: 'herta_mid_balcony',
      x: toFixed(152),
      y: toFixed(306),
      width: toFixed(546),
      oneWay: true,
      kind: 'invisible_ledge',
      label: '二层观测回廊阳台',
    },
    // Upper-left elevator shaft balcony
    {
      id: 'herta_left_balcony',
      x: toFixed(0),
      y: toFixed(432),
      width: toFixed(134),
      oneWay: true,
      kind: 'invisible_ledge',
      label: '上层升降梯阳台',
    },
  ],
  bouncePads: [],
};

export const XIANZHOU_STAGE: StageDef = {
  id: 'xianzhou',
  name: '仙舟「罗浮」· 流云渡',
  englishName: 'XIANZHOU LUOFU · STARSKIFF HAVEN',
  subtitle: '无缝手绘丝绸朋克渡口 · 古银杏石桥 / 茶楼回廊 / 悬挑玉台 / 动态星槎航道',
  renderMode: 'illustrated',
  backgroundUrl: './assets/stages/xianzhou_bvn.png',
  width: toFixed(2160),
  height: 720,
  floorImageY: 640,
  spawnP1X: toFixed(920),
  spawnP2X: toFixed(1240),
  platformStyle: 'xianzhou_jade',
  accentColor: '#5eead4',
  secondaryColor: '#fbbf24',
  zones: [
    {
      id: 'xianzhou_west',
      name: '西区 · 古韵坊市与茶楼回廊',
      englishName: 'TEAHOUSE CORRIDOR & PAILOU',
      minX: toFixed(0),
      maxX: toFixed(720),
    },
    {
      id: 'xianzhou_center',
      name: '中区 · 汉白玉石桥与古银杏',
      englishName: 'MARBLE ARCH BRIDGE & GINKGO',
      minX: toFixed(720),
      maxX: toFixed(1440),
    },
    {
      id: 'xianzhou_east',
      name: '东区 · 流云渡云海码头与灯塔',
      englishName: 'CLOUD-SEA PIER & BEACON TOWER',
      minX: toFixed(1440),
      maxX: toFixed(2160),
    },
  ],
  groundProfile: [
    { x: toFixed(0), y: toFixed(0) },
    { x: toFixed(2160), y: toFixed(0) },
  ],
  platforms: [
    // Far-right curved cloud-sea observation terrace around the guidance lighthouse
    {
      id: 'xianzhou_right_gallery',
      x: toFixed(1978),
      y: toFixed(110),
      width: toFixed(182),
      oneWay: true,
      kind: 'invisible_ledge',
      label: '观云石台',
    },
    // Right cantilevered bronze-jade loading platform over the cloud sea
    {
      id: 'xianzhou_jade_dock',
      x: toFixed(1560),
      y: toFixed(152),
      width: toFixed(352),
      oneWay: true,
      kind: 'invisible_ledge',
      label: '玉石装卸浮台',
    },
    // Center white marble arch bridge crest spanning the cloud canal
    {
      id: 'xianzhou_arch_bridge',
      x: toFixed(918),
      y: toFixed(182),
      width: toFixed(128),
      oneWay: true,
      kind: 'invisible_ledge',
      label: '汉白玉拱桥',
    },
    // West red-lacquer two-story teahouse wooden veranda
    {
      id: 'xianzhou_teahouse_balcony',
      x: toFixed(348),
      y: toFixed(190),
      width: toFixed(308),
      oneWay: true,
      kind: 'invisible_ledge',
      label: '茶楼朱栏回廊',
    },
    // West upper teahouse roof terrace (step-up toward aerial Starskiff lane)
    {
      id: 'xianzhou_teahouse_roof',
      x: toFixed(398),
      y: toFixed(360),
      width: toFixed(138),
      oneWay: true,
      kind: 'invisible_ledge',
      label: '茶楼二层飞檐',
    },
    // Dynamic standable Starskiff shuttling horizontally between both aerial beacon rings!
    {
      id: 'xianzhou_starskiff',
      x: toFixed(780),
      y: toFixed(370),
      width: toFixed(172),
      oneWay: true,
      kind: 'invisible_ledge',
      label: '巡航星槎甲板',
      motion: {
        minX: toFixed(780),
        maxX: toFixed(1840),
        speedX: toFixed(2.0),
        pauseFrames: 42,
      },
      spriteVisual: {
        spriteUrl: './assets/stages/xianzhou_starskiff.png',
        drawWidth: 240,
        drawHeight: 59,
        offsetX: -34,
        deckOffsetY: 22,
        flipWithDirection: true,
      },
    },
  ],
  bouncePads: [],
};

export const STAGE_LIST: readonly StageDef[] = [PENACONY_STAGE, HERTA_STAGE, XIANZHOU_STAGE];

export const STAGE_MAP: Record<string, StageDef> = {
  [PENACONY_STAGE.id]: PENACONY_STAGE,
  [HERTA_STAGE.id]: HERTA_STAGE,
  [XIANZHOU_STAGE.id]: XIANZHOU_STAGE,
};

export function getStageDef(id: string): StageDef {
  return STAGE_MAP[id] ?? PENACONY_STAGE;
}
