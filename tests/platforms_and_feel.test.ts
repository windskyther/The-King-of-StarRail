import { describe, expect, it } from 'vitest';
import { PERFECT_GUARD_HITSTOP, VIEWPORT_HEIGHT } from '../src/engine/core/constants';
import { stepSimulation } from '../src/engine/core/simulation';
import {
  cloneGameState,
  createInitialGameState,
  hashGameState,
} from '../src/engine/core/stateFactory';
import { fromFixed, toFixed } from '../src/engine/math/fixed';
import { InputBits } from '../src/engine/types/input';
import { getPlatformPositionAtFrame, type StageDef } from '../src/engine/types/stage';
import { AGLAEA_DEF } from '../src/game/data/aglaea';
import { DANHENG_DEF } from '../src/game/data/danheng';
import { FIREFLY_DEF } from '../src/game/data/firefly';
import { FIGHTER_ROSTER } from '../src/game/data/roster';
import { HERTA_STAGE, PENACONY_STAGE, STAGE_LIST, STAGE_MAP, XIANZHOU_STAGE } from '../src/game/data/stages';
import { FightingCamera } from '../src/render/camera';

describe('Jumpable Platforms & Combat Feel Upgrades', () => {
  it('jumps up through a one-way platform, lands cleanly on top, and drops through via DOWN+GUARD', () => {
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, {
      stageId: 'penacony',
      skipIntro: true,
    });
    const leftPlat = PENACONY_STAGE.platforms[0]!;
    // Stand directly underneath the left elevated platform!
    state.fighters[0].x = leftPlat.x + Math.trunc(leftPlat.width / 2);
    state.fighters[0].y = 0;

    // Hold UP to full-hop straight up through the one-way platform!
    for (let f = 0; f < 40; f++) {
      const inp = f < 22 ? InputBits.UP : InputBits.NONE;
      stepSimulation(state, [inp, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      if (state.fighters[0].standingPlatformId === leftPlat.id) {
        break;
      }
    }

    expect(state.fighters[0].grounded).toBe(true);
    expect(state.fighters[0].standingPlatformId).toBe(leftPlat.id);
    expect(state.fighters[0].y).toBe(leftPlat.y);

    // Drop cleanly through the elevated platform via DOWN + DASH!
    stepSimulation(state, [InputBits.DOWN | InputBits.DASH, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
    expect(state.fighters[0].grounded).toBe(false);
    expect(state.fighters[0].standingPlatformId).toBeNull();

    // Fall back down to the main stage floor (y === 0).
    for (let f = 0; f < 30; f++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      if (state.fighters[0].grounded) break;
    }
    expect(state.fighters[0].grounded).toBe(true);
    expect(state.fighters[0].y).toBe(0);
    expect(state.fighters[0].standingPlatformId).toBeNull();
  });

  it('supports Mid-Air Double Jump and Mid-Air Dash and refreshes both upon landing', () => {
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, {
      stageId: 'penacony',
      skipIntro: true,
    });
    state.fighters[0].x = toFixed(340);

    // First jump
    for (let f = 0; f < 10; f++) {
      stepSimulation(state, [InputBits.UP, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
    }
    expect(state.fighters[0].grounded).toBe(false);
    expect(state.fighters[0].airJumpsRemaining).toBe(1);

    // Release UP for 1 frame, then press UP again for Double Jump!
    stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
    const evsJump = stepSimulation(state, [InputBits.UP, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
    expect(evsJump.some((e) => e.type === 'jump' && e.doubleJump)).toBe(true);
    expect(state.fighters[0].airJumpsRemaining).toBe(0);

    // Execute Mid-Air Dash via RIGHT + DASH!
    const evsDash = stepSimulation(
      state,
      [InputBits.RIGHT | InputBits.DASH, InputBits.NONE],
      FIGHTER_ROSTER,
      STAGE_MAP,
    );
    expect(evsDash.some((e) => e.type === 'dash' && e.air)).toBe(true);
    expect(state.fighters[0].airDashesRemaining).toBe(0);

    // Wait until landing on floor or platform -> air resources refresh!
    for (let f = 0; f < 80; f++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      if (state.fighters[0].grounded) break;
    }
    expect(state.fighters[0].grounded).toBe(true);
    expect(state.fighters[0].airJumpsRemaining).toBe(1);
    expect(state.fighters[0].airDashesRemaining).toBe(1);
  });

  it('triggers Perfect Guard with 0 chip damage, 0 toughness loss, +1 SP, and +18 Energy', () => {
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, {
      stageId: 'penacony',
      skipIntro: true,
    });
    state.fighters[0].x = toFixed(320);
    state.fighters[1].x = toFixed(366);
    state.fighters[1].sp = 2;
    state.fighters[1].energy = 10;
    const initialHp = state.fighters[1].hp;
    const initialTough = state.fighters[1].toughness;

    // P1 starts light_1 (hits on frame 5)
    stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
    stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
    stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);

    // P2 taps DOWN (bound Crouch+Guard) right before impact (within 6-frame Perfect Guard window!)
    let parried = false;
    for (let f = 0; f < 6; f++) {
      const evs = stepSimulation(
        state,
        [InputBits.NONE, InputBits.DOWN],
        FIGHTER_ROSTER,
        STAGE_MAP,
      );
      if (evs.some((e) => e.type === 'perfect_guard')) {
        parried = true;
        break;
      }
    }

    expect(parried).toBe(true);
    expect(state.hitstopFrames).toBe(PERFECT_GUARD_HITSTOP);
    expect(state.fighters[1].hp).toBe(initialHp);
    expect(state.fighters[1].toughness).toBe(initialTough);
    expect(state.fighters[1].sp).toBe(3);
    expect(state.fighters[1].energy).toBe(28);
  });

  it('triggers crisp turnaround pivot action when changing direction and supports instant attack cancel', () => {
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, {
      stageId: 'penacony',
      skipIntro: true,
    });
    expect(state.fighters[0].facing).toBe(1);

    // Press LEFT while facing RIGHT -> flips facing to -1, enters `turn`, emits `turn` event!
    const evsTurn = stepSimulation(state, [InputBits.LEFT, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
    expect(state.fighters[0].facing).toBe(-1);
    expect(state.fighters[0].action).toBe('turn');
    expect(evsTurn.some((e) => e.type === 'turn' && e.newFacing === -1)).toBe(true);

    // Hold LEFT through the 2f @ 12 FPS (10-tick) turnaround -> smoothly transitions into `walk_f` running left!
    for (let f = 0; f < 11; f++) {
      stepSimulation(state, [InputBits.LEFT, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
    }
    expect(state.fighters[0].action).toBe('walk_f');
    expect(state.fighters[0].facing).toBe(-1);
    expect(state.fighters[0].vx).toBeLessThan(0);

    // Snap RIGHT to enter `turn` again, then immediately cancel `turn` into `light_1` with zero lag!
    stepSimulation(state, [InputBits.RIGHT, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
    expect(state.fighters[0].action).toBe('turn');
    expect(state.fighters[0].facing).toBe(1);

    stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
    expect(state.fighters[0].action).toBe('attack');
    expect(state.fighters[0].currentMove).toBe('light_1');
  });

  it('supports Penacony illustrated architectural ledges (hovering limo, balcony, theater canopy & upper skybridge) and Herta 3x terrain staircases', () => {
    expect(PENACONY_STAGE.renderMode).toBe('illustrated');
    expect(fromFixed(PENACONY_STAGE.width)).toBe(1280);
    expect(PENACONY_STAGE.height).toBe(720);
    expect(PENACONY_STAGE.platforms.map((p) => p.id)).toEqual([
      'penacony_limo_hood',
      'penacony_limo_roof',
      'penacony_left_balcony',
      'penacony_theater_canopy',
      'penacony_skybridge',
    ]);

    // Verify jumping from Hovering Limousine Roof (y=147) cleanly onto Grand Theater Canopy (y=244)!
    const pState = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, {
      stageId: 'penacony',
      stage: PENACONY_STAGE,
      skipIntro: true,
    });
    const limoRoof = PENACONY_STAGE.platforms.find((p) => p.id === 'penacony_limo_roof')!;
    const theaterCanopy = PENACONY_STAGE.platforms.find((p) => p.id === 'penacony_theater_canopy')!;
    pState.fighters[0].x = limoRoof.x + toFixed(14);
    pState.fighters[0].y = limoRoof.y;
    pState.fighters[0].grounded = true;
    pState.fighters[0].standingPlatformId = limoRoof.id;
    pState.fighters[1].x = theaterCanopy.x + toFixed(80);

    for (let f = 0; f < 45; f++) {
      const inp = f < 22 ? InputBits.UP | InputBits.LEFT : InputBits.LEFT;
      stepSimulation(pState, [inp, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      if (pState.fighters[0].standingPlatformId === theaterCanopy.id) break;
    }
    expect(pState.fighters[0].grounded).toBe(true);
    expect(pState.fighters[0].standingPlatformId).toBe(theaterCanopy.id);
    expect(pState.fighters[0].y).toBe(theaterCanopy.y);

    // Verify newly illustrated Herta Space Station (`herta_bvn.png`) ledges & vertical bridge chaining!
    expect(HERTA_STAGE.renderMode).toBe('illustrated');
    expect(HERTA_STAGE.backgroundUrl).toBe('./assets/stages/herta_bvn.png');
    expect(fromFixed(HERTA_STAGE.width)).toBe(1280);
    expect(HERTA_STAGE.height).toBe(720);
    expect(HERTA_STAGE.platforms.map((p) => p.id)).toEqual([
      'herta_right_pad',
      'herta_cyan_bridge',
      'herta_curio_gate',
      'herta_amber_bridge',
      'herta_mid_balcony',
      'herta_left_balcony',
    ]);

    const hState = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, {
      stageId: 'herta',
      stage: HERTA_STAGE,
      skipIntro: true,
    });
    const cyanBridge = HERTA_STAGE.platforms.find((p) => p.id === 'herta_cyan_bridge')!;
    const amberBridge = HERTA_STAGE.platforms.find((p) => p.id === 'herta_amber_bridge')!;
    hState.fighters[0].x = cyanBridge.x + toFixed(100);
    hState.fighters[0].y = cyanBridge.y;
    hState.fighters[0].grounded = true;
    hState.fighters[0].standingPlatformId = cyanBridge.id;
    hState.fighters[1].x = amberBridge.x + toFixed(20);

    for (let f = 0; f < 45; f++) {
      const inp = f < 22 ? InputBits.UP : InputBits.NONE;
      stepSimulation(hState, [inp, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      if (hState.fighters[0].standingPlatformId === amberBridge.id) break;
    }
    expect(hState.fighters[0].grounded).toBe(true);
    expect(hState.fighters[0].standingPlatformId).toBe(amberBridge.id);
    expect(hState.fighters[0].y).toBe(amberBridge.y);
  });

  it('launches fighters cleanly on Anti-Grav Bounce Pads and refreshes air resources', () => {
    const bounceStage: StageDef = {
      ...HERTA_STAGE,
      id: 'herta_bounce_fixture',
      bouncePads: [
        {
          id: 'test_grav_pad',
          x: toFixed(692),
          y: toFixed(0),
          halfWidth: toFixed(22),
          launchVy: toFixed(14.8),
          kind: 'grav_pad',
          label: '测试跃迁垫',
        },
      ],
    };
    const fixtureMap = { ...STAGE_MAP, [bounceStage.id]: bounceStage };
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, {
      stageId: bounceStage.id,
      stage: bounceStage,
      skipIntro: true,
    });
    const pad = bounceStage.bouncePads[0]!;
    state.fighters[0].x = pad.x - toFixed(34);
    state.fighters[0].y = 0;
    state.fighters[0].airJumpsRemaining = 0;
    state.fighters[0].airDashesRemaining = 0;
    state.fighters[1].x = pad.x + toFixed(220);

    let bounced = false;
    for (let f = 0; f < 25; f++) {
      const evs = stepSimulation(state, [InputBits.RIGHT, InputBits.NONE], FIGHTER_ROSTER, fixtureMap);
      if (evs.some((e) => e.type === 'bounce_pad' && e.kind === pad.kind)) {
        bounced = true;
        break;
      }
    }

    expect(bounced).toBe(true);
    expect(state.fighters[0].grounded).toBe(false);
    expect(state.fighters[0].vy).toBeGreaterThan(toFixed(12));
    expect(state.fighters[0].airJumpsRemaining).toBe(1);
    expect(state.fighters[0].airDashesRemaining).toBe(1);
  });

  it('allows fighters to stand all the way at opposite stage boundaries with zero horizontal separation limit', () => {
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, {
      stageId: 'penacony',
      stage: PENACONY_STAGE,
      skipIntro: true,
    });
    // Walk P1 continuously LEFT and P2 continuously RIGHT all the way to opposite ends of the 1280px stage!
    for (let f = 0; f < 160; f++) {
      stepSimulation(state, [InputBits.LEFT, InputBits.RIGHT], FIGHTER_ROSTER, STAGE_MAP);
    }

    expect(fromFixed(state.fighters[0].x)).toBeLessThanOrEqual(45);
    expect(fromFixed(state.fighters[1].x)).toBeGreaterThanOrEqual(1235);
    expect(fromFixed(state.fighters[1].x - state.fighters[0].x)).toBeGreaterThan(1180);
  });

  it('keeps both fighters full bodies (head to feet) visible regardless of vertical separation', () => {
    const projectScreenY = (cam: FightingCamera, floorY: number, altPx: number) => {
      const worldY = floorY - altPx;
      return VIEWPORT_HEIGHT * 0.5 + (worldY - (cam.y + VIEWPORT_HEIGHT * 0.5)) * cam.zoom;
    };

    const cases = [
      {
        label: 'Penacony floor vs theater canopy (244px)',
        stage: PENACONY_STAGE,
        f0Def: FIREFLY_DEF,
        p1Y: 0,
        p2Y: 244,
        minHead: 40,
        maxFoot: 330,
      },
      {
        label: 'Penacony floor vs top skybridge (396px)',
        stage: PENACONY_STAGE,
        f0Def: FIREFLY_DEF,
        p1Y: 0,
        p2Y: 396,
        minHead: 40,
        maxFoot: 330,
      },
      {
        label: 'Penacony floor vs double-jump above skybridge (520px)',
        stage: PENACONY_STAGE,
        f0Def: FIREFLY_DEF,
        p1Y: 0,
        p2Y: 520,
        minHead: 0,
        maxFoot: 330,
      },
      {
        label: 'Herta floor vs jump above holo bridge (300px)',
        stage: HERTA_STAGE,
        f0Def: FIREFLY_DEF,
        p1Y: 0,
        p2Y: 300,
        minHead: 16,
        maxFoot: 330,
      },
    ];

    for (const c of cases) {
      const state = createInitialGameState(c.f0Def, DANHENG_DEF, {
        stageId: c.stage.id,
        stage: c.stage,
        skipIntro: true,
      });
      state.fighters[0].y = toFixed(c.p1Y);
      state.fighters[1].y = toFixed(c.p2Y);
      const cam = new FightingCamera();
      cam.resetForStage(c.stage);
      for (let i = 0; i < 60; i++) {
        cam.update(state, c.stage);
      }
      for (const f of state.fighters) {
        const alt = fromFixed(f.y);
        const headY = projectScreenY(cam, c.stage.floorImageY, alt + 88);
        const footY = projectScreenY(cam, c.stage.floorImageY, alt);
        expect(headY, `${c.label} headY`).toBeGreaterThanOrEqual(c.minHead);
        expect(footY, `${c.label} footY`).toBeLessThanOrEqual(c.maxFoot);
        expect(headY, `${c.label} head visible`).toBeGreaterThanOrEqual(0);
        expect(footY, `${c.label} feet visible`).toBeLessThanOrEqual(VIEWPORT_HEIGHT);
      }
    }

    // Aglaea channeling Garmentmaker high overhead must keep P1, P2, AND Garmentmaker fully visible!
    const pupState = createInitialGameState(AGLAEA_DEF, DANHENG_DEF, {
      stageId: 'penacony',
      stage: PENACONY_STAGE,
      skipIntro: true,
    });
    pupState.fighters[0].y = 0;
    pupState.fighters[1].y = 0;
    pupState.fighters[0].action = 'puppet_hold';
    pupState.fighters[0].puppet!.active = true;
    pupState.fighters[0].puppet!.x = pupState.fighters[0].x;
    pupState.fighters[0].puppet!.y = toFixed(300);

    const pupCam = new FightingCamera();
    pupCam.resetForStage(PENACONY_STAGE);
    for (let i = 0; i < 60; i++) {
      pupCam.update(pupState, PENACONY_STAGE);
    }
    const checkAlts = [
      fromFixed(pupState.fighters[0].y),
      fromFixed(pupState.fighters[1].y),
      fromFixed(pupState.fighters[0].puppet!.y),
    ];
    for (const alt of checkAlts) {
      const headY = projectScreenY(pupCam, PENACONY_STAGE.floorImageY, alt + 88);
      const footY = projectScreenY(pupCam, PENACONY_STAGE.floorImageY, alt);
      expect(headY).toBeGreaterThanOrEqual(0);
      expect(footY).toBeLessThanOrEqual(VIEWPORT_HEIGHT);
    }
  });

  it('caps per-frame camera zoom speed, avoids zoom snaps on zoomed-out pulses, and holds before zooming back in', () => {
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, {
      stageId: 'penacony',
      stage: PENACONY_STAGE,
      skipIntro: true,
    });
    const cam = new FightingCamera();
    cam.resetForStage(PENACONY_STAGE);

    // Sudden full-stage separation must glide smoothly (never jump more than 0.016 per frame).
    state.fighters[0].x = toFixed(120);
    state.fighters[1].x = toFixed(1160);
    let prevZoom = cam.zoom;
    let maxZoomOutDelta = 0;
    for (let i = 0; i < 60; i++) {
      cam.update(state, PENACONY_STAGE);
      const d = Math.abs(cam.zoom - prevZoom);
      if (d > maxZoomOutDelta) maxZoomOutDelta = d;
      prevZoom = cam.zoom;
    }
    expect(cam.zoom).toBeLessThan(0.7);
    expect(maxZoomOutDelta).toBeLessThanOrEqual(0.016);

    // Firing triggerZoomPulse(1.05) while zoomed out must NOT teleport zoom back toward 1.05!
    const beforePulse = cam.zoom;
    cam.triggerZoomPulse(1.05);
    cam.update(state, PENACONY_STAGE);
    expect(Math.abs(cam.zoom - beforePulse)).toBeLessThanOrEqual(0.006);

    // Returning fighters close together holds briefly, then zooms back in gently (<= 0.006/frame).
    state.fighters[0].x = toFixed(600);
    state.fighters[1].x = toFixed(680);
    prevZoom = cam.zoom;
    let maxZoomInDelta = 0;
    for (let i = 0; i < 160; i++) {
      cam.update(state, PENACONY_STAGE);
      const d = cam.zoom - prevZoom;
      if (d > maxZoomInDelta) maxZoomInDelta = d;
      prevZoom = cam.zoom;
    }
    expect(maxZoomInDelta).toBeLessThanOrEqual(0.006);
    expect(cam.zoom).toBeGreaterThan(0.95);
  });

  it('registers Xianzhou Luofu stage with deterministic moving Starskiff carrier and rollback safety', () => {
    expect(STAGE_LIST.some((s) => s.id === 'xianzhou')).toBe(true);
    expect(STAGE_MAP.xianzhou).toBe(XIANZHOU_STAGE);
    expect(XIANZHOU_STAGE.renderMode).toBe('illustrated');
    expect(XIANZHOU_STAGE.backgroundUrl).toBe('./assets/stages/xianzhou_bvn.png');
    expect(fromFixed(XIANZHOU_STAGE.width)).toBe(2160);
    expect(XIANZHOU_STAGE.height).toBe(720);

    const skiff = XIANZHOU_STAGE.platforms.find((p) => p.id === 'xianzhou_starskiff')!;
    expect(skiff).toBeDefined();
    expect(skiff.motion).toBeDefined();
    expect(skiff.spriteVisual?.spriteUrl).toBe('./assets/stages/xianzhou_starskiff.png');

    // Verify deterministic shuttle travel, endpoint dwell pause, and reversal
    const motion = skiff.motion!;
    const travelFrames = Math.ceil((motion.maxX - motion.minX) / motion.speedX);
    const pause = motion.pauseFrames ?? 0;
    const pStart = getPlatformPositionAtFrame(skiff, 0);
    const pMid = getPlatformPositionAtFrame(skiff, Math.trunc(travelFrames / 2));
    expect(pStart.x).toBe(motion.minX);
    expect(pStart.facing).toBe(1);
    expect(pMid.x).toBeGreaterThan(pStart.x);
    expect(pMid.x).toBeLessThan(motion.maxX);

    const pEnd = getPlatformPositionAtFrame(skiff, travelFrames + Math.trunc(pause / 2));
    expect(pEnd.x).toBe(motion.maxX);
    expect(pEnd.facing).toBe(-1);

    const pBack = getPlatformPositionAtFrame(
      skiff,
      travelFrames + pause + Math.trunc(travelFrames / 2),
    );
    expect(pBack.x).toBeLessThan(motion.maxX);
    expect(pBack.facing).toBe(-1);

    // Riding the moving Starskiff carries the fighter horizontally by exact platform dx
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, {
      stageId: 'xianzhou',
      stage: XIANZHOU_STAGE,
      skipIntro: true,
    });
    const f0 = state.fighters[0];
    f0.x = pStart.x + toFixed(80);
    f0.y = skiff.y;
    f0.grounded = true;
    f0.standingPlatformId = skiff.id;
    state.fighters[1].x = toFixed(1100);
    const startFighterX = f0.x;

    const a = cloneGameState(state);
    const b = cloneGameState(state);
    for (let i = 0; i < 60; i++) {
      stepSimulation(a, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      stepSimulation(b, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      expect(hashGameState(a)).toBe(hashGameState(b));
    }
    expect(a.fighters[0].standingPlatformId).toBe(skiff.id);
    expect(a.fighters[0].x - startFighterX).toBe(
      getPlatformPositionAtFrame(skiff, a.frame).x - pStart.x,
    );

    // Drop through Starskiff deck via DOWN + DASH
    stepSimulation(a, [InputBits.DOWN | InputBits.DASH, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
    expect(a.fighters[0].grounded).toBe(false);
    expect(a.fighters[0].standingPlatformId).toBeNull();
  });
});
