import { describe, expect, it } from 'vitest';
import { stepSimulation } from '../src/engine/core/simulation';
import {
  cloneGameState,
  createInitialGameState,
  hashGameState,
} from '../src/engine/core/stateFactory';
import { fromFixed, toFixed } from '../src/engine/math/fixed';
import { type FrameInput, InputBits } from '../src/engine/types/input';
import { DANHENG_DEF } from '../src/game/data/danheng';
import { MARCH7_DEF } from '../src/game/data/march7';
import { FIGHTER_ROSTER } from '../src/game/data/roster';
import { MARCH7_SPRITE_MANIFEST } from '../src/render/spriteManifests';

describe('March 7th / Evernight Dual-Form Fighter', () => {
  it('registers march7 in roster with expected Ice/Remembrance stats and complete manifest', () => {
    const def = FIGHTER_ROSTER.march7;
    expect(def).toBeDefined();
    expect(def!.element).toBe('ice');
    expect(def!.path).toBe('remembrance');
    expect(def!.maxHp).toBe(2100);
    expect(def!.hasDualForm).toBe(true);
    expect(def!.altMoves?.light_1).toBeDefined();
    expect(def!.altMoves?.light_2).toBeDefined();
    expect(def!.altMoves?.light_3).toBeDefined();
    expect(def!.altMoves?.heavy).toBeDefined();
    expect(def!.altMoves?.skill).toBeDefined();

    // Verify manifest sheets & key clips exist with 200x200 frame rects
    expect(MARCH7_SPRITE_MANIFEST.fighterId).toBe('march7');
    expect(Object.keys(MARCH7_SPRITE_MANIFEST.sheets ?? {})).toHaveLength(10);
    const requiredClips = [
      'idle', 'walk_f', 'turn', 'light_1', 'light_2', 'light_3', 'heavy', 'skill', 'ultimate',
      'ev_idle', 'ev_walk_f', 'ev_jump_fall', 'ev_dash_f',
      'ev_light_1', 'ev_light_2', 'ev_light_3', 'ev_air_attack', 'ev_heavy', 'ev_skill',
      'ice_arrow', 'jellyfish', 'jellyfish_detonate', 'ice_mark', 'shutter_switch',
    ];
    for (const key of requiredClips) {
      const clip = MARCH7_SPRITE_MANIFEST.clips[key];
      expect(clip, `Missing clip ${key}`).toBeDefined();
      expect(clip!.frames.length).toBeGreaterThan(0);
      for (const rect of clip!.frames) {
        expect(rect.w).toBe(200);
        expect(rect.h).toBe(200);
      }
    }
  });

  it('spawns ice arrows across light_1 -> light_2 (double) -> light_3 (3-arrow fan volley)', () => {
    const state = createInitialGameState(MARCH7_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(320);
    state.fighters[1].x = toFixed(560);

    // Light 1 spawns 1 arrow
    let spawned = 0;
    let prevNextId = state.nextProjectileId;
    stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    for (let i = 0; i < 14; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    spawned = state.nextProjectileId - prevNextId;
    expect(spawned).toBe(1);

    // Chain into Light 2 (double shot)
    prevNextId = state.nextProjectileId;
    stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    for (let i = 0; i < 14; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(state.fighters[0].currentMove).toBe('light_2');
    expect(state.nextProjectileId - prevNextId).toBe(2);

    // Chain into Light 3 (3-arrow fan volley + backflip hop)
    prevNextId = state.nextProjectileId;
    stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    for (let i = 0; i < 16; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(state.fighters[0].currentMove).toBe('light_3');
    expect(state.nextProjectileId - prevNextId).toBe(3);
  });

  it('plants 「冰封留影」 mark, builds 「忆质」, and slows target movement on Heavy hit', () => {
    const state = createInitialGameState(MARCH7_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(380);
    state.fighters[1].x = toFixed(500);

    // Measure unmarked target walk speed
    const unmarked = cloneGameState(state);
    unmarked.fighters[1].facing = 1;
    stepSimulation(unmarked, [InputBits.NONE, InputBits.RIGHT], FIGHTER_ROSTER);
    const unmarkedVx = Math.abs(unmarked.fighters[1].vx);

    // Fire March 7th Heavy charged ice arrow
    stepSimulation(state, [InputBits.HEAVY, InputBits.NONE], FIGHTER_ROSTER);
    for (let i = 0; i < 36; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }

    expect(state.fighters[1].iceMarkTimer).toBeGreaterThan(0);
    expect(state.fighters[1].iceMarkOwner).toBe(0);
    expect(state.fighters[1].comboCount).toBe(1); // Heavy arrow hits once (not 2 hits)
    expect(state.fighters[0].memoria).toBe(28);

    // Wait out hitstun, then verify target walk speed is reduced (~75%)
    while (state.fighters[1].action !== 'idle') {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    state.fighters[1].facing = 1;
    stepSimulation(state, [InputBits.NONE, InputBits.RIGHT], FIGHTER_ROSTER);
    const markedVx = Math.abs(state.fighters[1].vx);
    expect(markedVx).toBeLessThan(unmarkedVx);
    expect(fromFixed(markedVx)).toBeCloseTo(fromFixed(unmarkedVx) * 0.75, 1);
  });

  it('toggles dual form via Skill 「昼夜反转」 (M7->Ev costs 2 SP, Ev->M7 costs 0 SP) with cooldown', () => {
    const state = createInitialGameState(MARCH7_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(380);
    state.fighters[1].x = toFixed(540);
    expect(state.fighters[0].evernightForm).toBe(false);

    // Fails when SP < 2
    state.fighters[0].sp = 1;
    stepSimulation(state, [InputBits.SKILL, InputBits.NONE], FIGHTER_ROSTER);
    expect(state.fighters[0].currentMove).toBeNull();
    expect(state.fighters[0].sp).toBe(1);

    // Switch March 7th -> Evernight consumes 2 SP
    state.fighters[0].sp = 2;
    stepSimulation(state, [InputBits.SKILL, InputBits.NONE], FIGHTER_ROSTER);
    for (let i = 0; i < 15; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(state.fighters[0].evernightForm).toBe(true);
    expect(state.fighters[0].sp).toBe(0);
    expect(state.fighters[0].formSwitchCooldown).toBeGreaterThan(0);
    expect(state.fighters[0].shutterVfxKind).toBe('switch');

    // Finish skill + wait cooldown, then switch Evernight -> March 7th costs 0 SP
    for (let i = 0; i < 40; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(state.fighters[0].formSwitchCooldown).toBe(0);
    expect(state.fighters[0].sp).toBe(0);
    const prevProjId = state.nextProjectileId;
    stepSimulation(state, [InputBits.SKILL, InputBits.NONE], FIGHTER_ROSTER);
    for (let i = 0; i < 20; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(state.fighters[0].evernightForm).toBe(false);
    expect(state.fighters[0].sp).toBe(0);
    // Reverse switch fires a parting ice arrow
    expect(state.nextProjectileId).toBeGreaterThan(prevProjId);
  });

  it('gives Evernight faster hover glide and umbrella slow-fall descent', () => {
    const m7 = createInitialGameState(MARCH7_DEF, DANHENG_DEF, { skipIntro: true });
    const ev = createInitialGameState(MARCH7_DEF, DANHENG_DEF, { skipIntro: true });
    ev.fighters[0].evernightForm = true;

    stepSimulation(m7, [InputBits.RIGHT, InputBits.NONE], FIGHTER_ROSTER);
    stepSimulation(ev, [InputBits.RIGHT, InputBits.NONE], FIGHTER_ROSTER);
    expect(ev.fighters[0].vx).toBeGreaterThan(m7.fighters[0].vx);

    // Airborne descending comparison (umbrella slow-fall)
    m7.fighters[0].grounded = false;
    m7.fighters[0].action = 'airborne';
    m7.fighters[0].y = toFixed(160);
    m7.fighters[0].vy = toFixed(-2.0);

    ev.fighters[0].grounded = false;
    ev.fighters[0].action = 'airborne';
    ev.fighters[0].y = toFixed(160);
    ev.fighters[0].vy = toFixed(-2.0);

    for (let i = 0; i < 12; i++) {
      stepSimulation(m7, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      stepSimulation(ev, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    // Evernight falls noticeably slower (higher Y remains)
    expect(ev.fighters[0].y).toBeGreaterThan(m7.fighters[0].y);
  });

  it('Evernight Heavy costs 1 SP, flies straight without 「忆质」, and gains full-map homing with 40 「忆质」', () => {
    // 1. Fails when SP === 0
    const noSp = createInitialGameState(MARCH7_DEF, DANHENG_DEF, { skipIntro: true });
    noSp.fighters[0].evernightForm = true;
    noSp.fighters[0].sp = 0;
    stepSimulation(noSp, [InputBits.HEAVY, InputBits.NONE], FIGHTER_ROSTER);
    expect(noSp.fighters[0].currentMove).toBeNull();

    // 2. Unempowered (<40 「忆质」): spends 1 SP, spawns straight non-homing jellyfish
    const straight = createInitialGameState(MARCH7_DEF, DANHENG_DEF, { skipIntro: true });
    straight.fighters[0].x = toFixed(200);
    straight.fighters[1].x = toFixed(720);
    straight.fighters[1].y = toFixed(160);
    straight.fighters[1].grounded = false;
    straight.fighters[1].action = 'airborne';
    straight.fighters[0].evernightForm = true;
    straight.fighters[0].sp = 1;
    straight.fighters[0].memoria = 20;

    stepSimulation(straight, [InputBits.HEAVY, InputBits.NONE], FIGHTER_ROSTER);
    expect(straight.fighters[0].sp).toBe(0);
    for (let i = 0; i < 22; i++) {
      stepSimulation(straight, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(straight.fighters[0].memoria).toBe(20);
    const straightProj = straight.projectiles.find((p) => p.visualKind === 'jellyfish');
    expect(straightProj).toBeDefined();
    expect(Boolean(straightProj!.homing)).toBe(false);
    expect(straightProj!.vy).toBe(0);

    // 3. Empowered (>=40 「忆质」): spends 1 SP + 40 「忆质」, grants full-map homing & detonates mark
    const state = createInitialGameState(MARCH7_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(360);
    state.fighters[1].x = toFixed(510);
    state.fighters[0].evernightForm = true;
    state.fighters[0].sp = 2;
    state.fighters[0].memoria = 60;
    state.fighters[1].iceMarkTimer = 240;
    state.fighters[1].iceMarkOwner = 0;
    const hpBefore = state.fighters[1].hp;

    stepSimulation(state, [InputBits.HEAVY, InputBits.NONE], FIGHTER_ROSTER);
    let sawHomingLongLife = false;
    let sawDetonateEvent = false;
    for (let i = 0; i < 65; i++) {
      const evs = stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      const jf = state.projectiles.find((p) => p.visualKind === 'jellyfish');
      if (jf && jf.homing && jf.lifetime >= 240) {
        sawHomingLongLife = true;
      }
      if (evs.some((e) => e.type === 'ice_mark_detonate')) {
        sawDetonateEvent = true;
      }
    }

    expect(state.fighters[0].sp).toBe(1);
    expect(state.fighters[0].memoria).toBe(20); // Spent 40 「忆质」 for empower
    expect(sawHomingLongLife).toBe(true);
    expect(sawDetonateEvent).toBe(true);
    expect(state.fighters[1].iceMarkTimer).toBe(0); // Consumed
    expect(hpBefore - state.fighters[1].hp).toBeGreaterThan(180); // Empowered jellyfish + 95 burst
  });

  it('Ultimate switches into Evernight, refills toughness & 「忆质」 to 150, clamps gain, and auto-reverts on KO', () => {
    const state = createInitialGameState(MARCH7_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(420);
    state.fighters[1].x = toFixed(490);
    state.fighters[0].energy = 100;
    state.fighters[0].memoria = 0;
    state.fighters[0].toughness = 20;
    state.fighters[0].toughnessRegenCooldown = 120;

    stepSimulation(state, [InputBits.ULTIMATE, InputBits.NONE], FIGHTER_ROSTER);
    expect(state.fighters[0].toughness).toBe(state.fighters[0].maxToughness);
    expect(state.fighters[0].toughnessRegenCooldown).toBe(0);
    for (let i = 0; i < 75; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }

    expect(state.fighters[0].evernightForm).toBe(true);
    expect(state.fighters[0].memoria).toBe(150);

    // Extra arrow hit clamps cleanly at MAX_MEMORIA (150)
    state.fighters[0].evernightForm = false;
    state.fighters[0].action = 'idle';
    state.fighters[0].currentMove = null;
    state.fighters[1].action = 'idle';
    state.fighters[1].stunFrames = 0;
    state.fighters[1].x = toFixed(500);
    stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    for (let i = 0; i < 20; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(state.fighters[0].memoria).toBe(150);
    state.fighters[0].evernightForm = true;
    expect(state.fighters[1].hp).toBeLessThan(state.fighters[1].maxHp - 150);

    // KO reverts Evernight back to March 7th
    state.fighters[0].hp = 1;
    state.fighters[1].x = toFixed(470);
    state.fighters[1].action = 'idle';
    state.fighters[1].stunFrames = 0;
    state.fighters[1].facing = -1;
    stepSimulation(state, [InputBits.NONE, InputBits.LIGHT], FIGHTER_ROSTER);
    for (let i = 0; i < 20; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(state.fighters[0].action).toBe('ko');
    expect(state.fighters[0].evernightForm).toBe(false);
  });

  it('March 7th light_3 restores strictly +1 SP on unblocked hit and 0 SP on block/whiff', () => {
    const runLight3 = (oppX: number, oppGuard: boolean) => {
      const state = createInitialGameState(MARCH7_DEF, DANHENG_DEF, { skipIntro: true });
      state.fighters[0].x = toFixed(340);
      state.fighters[0].sp = 1;
      state.fighters[1].x = toFixed(1200);
      // Put P1 straight into light_3 chain via light_1 -> light_2 -> light_3 out of arrow range first
      stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
      for (let i = 0; i < 14; i++) stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
      for (let i = 0; i < 14; i++) stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      // Clear any earlier arrows and reset SP right before light_3
      state.projectiles = [];
      state.fighters[0].sp = 1;
      state.fighters[1].x = toFixed(oppX);
      state.fighters[1].action = 'idle';
      state.fighters[1].stunFrames = 0;
      const p2In = oppGuard ? InputBits.DOWN : InputBits.NONE;
      stepSimulation(state, [InputBits.LIGHT, p2In], FIGHTER_ROSTER);
      for (let i = 0; i < 16 && state.fighters[0].currentMove !== 'light_3'; i++) {
        stepSimulation(state, [InputBits.NONE, p2In], FIGHTER_ROSTER);
      }
      expect(state.fighters[0].currentMove).toBe('light_3');
      for (let i = 0; i < 38; i++) {
        stepSimulation(state, [InputBits.NONE, p2In], FIGHTER_ROSTER);
      }
      return state.fighters[0].sp;
    };

    expect(runLight3(420, false)).toBe(2); // Unblocked hit grants strictly +1 SP across 3-arrow volley
    expect(runLight3(420, true)).toBe(1); // Blocked grants 0 SP
    expect(runLight3(1200, false)).toBe(1); // Whiff grants 0 SP
  });

  it('maintains bit-identical rollback state hash across dual-form switch and jellyfish homing', () => {
    const base = createInitialGameState(MARCH7_DEF, DANHENG_DEF, { skipIntro: true, seed: 42 });
    base.fighters[0].x = toFixed(360);
    base.fighters[1].x = toFixed(510);
    base.fighters[1].iceMarkTimer = 200;
    base.fighters[1].iceMarkOwner = 0;

    const a = cloneGameState(base);
    const b = cloneGameState(base);

    const script = (f: number): FrameInput => {
      if (f === 0) return InputBits.SKILL;
      if (f === 36) return InputBits.HEAVY;
      return InputBits.NONE;
    };

    for (let f = 0; f < 90; f++) {
      const inp = script(f);
      stepSimulation(a, [inp, InputBits.NONE], FIGHTER_ROSTER);
      stepSimulation(b, [inp, InputBits.NONE], FIGHTER_ROSTER);
      expect(hashGameState(a)).toBe(hashGameState(b));
    }
  });
});
