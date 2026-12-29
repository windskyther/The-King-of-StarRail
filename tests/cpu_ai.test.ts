import { describe, expect, it } from 'vitest';
import { computeCpuInput } from '../src/engine/ai/cpuController';
import { stepSimulation } from '../src/engine/core/simulation';
import { createInitialGameState, hashGameState } from '../src/engine/core/stateFactory';
import { toFixed } from '../src/engine/math/fixed';
import { InputBits } from '../src/engine/types/input';
import type { GameState, SimEvent } from '../src/engine/types/state';
import { AGLAEA_DEF } from '../src/game/data/aglaea';
import { DANHENG_DEF } from '../src/game/data/danheng';
import { FEIYING_DEF } from '../src/game/data/feiying';
import { FIREFLY_DEF } from '../src/game/data/firefly';
import { MARCH7_DEF } from '../src/game/data/march7';
import { FIGHTER_ROSTER } from '../src/game/data/roster';
import { getStageDef, STAGE_MAP } from '../src/game/data/stages';

function makeFight(
  p0Def = FIREFLY_DEF,
  p1Def = DANHENG_DEF,
  stageId = 'penacony',
): GameState {
  const stage = getStageDef(stageId);
  return createInitialGameState(p0Def, p1Def, {
    seed: 0x20261229,
    stageId,
    stage,
    skipIntro: true,
    trainingMode: false,
  });
}

describe('Deterministic Per-Character CPU AI', () => {
  it('stays bit-for-bit deterministic across repeated runs including moving platforms (Xianzhou)', () => {
    const stage = getStageDef('xianzhou');
    const a = makeFight(MARCH7_DEF, AGLAEA_DEF, 'xianzhou');
    const b = makeFight(MARCH7_DEF, AGLAEA_DEF, 'xianzhou');

    for (let f = 0; f < 300; f++) {
      const i0a = computeCpuInput(a, 0, stage);
      const i1a = computeCpuInput(a, 1, stage);
      const i0b = computeCpuInput(b, 0, stage);
      const i1b = computeCpuInput(b, 1, stage);

      expect(i0a).toBe(i0b);
      expect(i1a).toBe(i1b);

      stepSimulation(a, [i0a, i1a], FIGHTER_ROSTER, STAGE_MAP);
      stepSimulation(b, [i0b, i1b], FIGHTER_ROSTER, STAGE_MAP);
      expect(hashGameState(a)).toBe(hashGameState(b));
    }
  });

  it('turns toward an opponent behind it before attacking', () => {
    const stage = getStageDef('penacony');
    const state = makeFight(FIREFLY_DEF, DANHENG_DEF, 'penacony');
    const me = state.fighters[0];
    const opp = state.fighters[1];
    me.x = toFixed(1080);
    opp.x = toFixed(1020);
    me.facing = 1; // Facing away from opponent!
    opp.facing = 1;

    const input = computeCpuInput(state, 0, stage);
    expect(input & InputBits.LEFT).not.toBe(0);
    expect(input & (InputBits.LIGHT | InputBits.HEAVY | InputBits.SKILL | InputBits.ULTIMATE)).toBe(0);
  });

  it('Firefly holds Heavy to charge on a Weakness Break opening and casts enhanced_skill sword waves', () => {
    const stage = getStageDef('penacony');
    // 1. Heavy charge on Weakness Break opening.
    const chargeState = makeFight(FIREFLY_DEF, DANHENG_DEF);
    chargeState.fighters[0].x = toFixed(980);
    chargeState.fighters[1].x = toFixed(1090); // 110px away
    chargeState.fighters[1].action = 'weakness_broken';
    chargeState.fighters[1].stunFrames = 120;
    chargeState.fighters[1].toughness = 0;

    let maxCharge = 0;
    for (let f = 0; f < 95; f++) {
      const i0 = computeCpuInput(chargeState, 0, stage);
      stepSimulation(chargeState, [i0, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      maxCharge = Math.max(maxCharge, chargeState.fighters[0].moveChargeFrames);
    }
    expect(maxCharge).toBeGreaterThanOrEqual(20);

    // 2. Enhanced Skill sword_wave during Complete Combustion.
    const ultState = makeFight(FIREFLY_DEF, DANHENG_DEF);
    ultState.fighters[0].x = toFixed(920);
    ultState.fighters[1].x = toFixed(1110); // 190px mid-range
    ultState.fighters[0].enhancedFrames = 400;
    ultState.fighters[0].sp = 3;

    let sawEnhancedSkill = false;
    let sawSwordWave = false;
    for (let f = 0; f < 90; f++) {
      const i0 = computeCpuInput(ultState, 0, stage);
      stepSimulation(ultState, [i0, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      if (ultState.fighters[0].currentMove === 'enhanced_skill') sawEnhancedSkill = true;
      if (ultState.projectiles.some((p) => p.owner === 0 && p.visualKind === 'sword_wave')) {
        sawSwordWave = true;
      }
    }
    expect(sawEnhancedSkill).toBe(true);
    expect(sawSwordWave).toBe(true);
  });

  it('Dan Heng chains light_1 -> light_2 -> light_3 and fires wind_blade skill at mid-range', () => {
    const stage = getStageDef('penacony');
    // 1. Combo chain close range.
    const comboState = makeFight(DANHENG_DEF, FIREFLY_DEF);
    comboState.fighters[0].x = toFixed(1000);
    comboState.fighters[1].x = toFixed(1058); // 58px away
    comboState.fighters[0].sp = 2;

    const seenMoves = new Set<string>();
    for (let f = 0; f < 130; f++) {
      const i0 = computeCpuInput(comboState, 0, stage);
      stepSimulation(comboState, [i0, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      if (comboState.fighters[0].currentMove) seenMoves.add(comboState.fighters[0].currentMove);
    }
    expect(seenMoves.has('light_1')).toBe(true);
    expect(seenMoves.has('light_2')).toBe(true);
    expect(seenMoves.has('light_3')).toBe(true);

    // 2. Wind Blade poke at mid-range.
    const zoneState = makeFight(DANHENG_DEF, FIREFLY_DEF);
    zoneState.fighters[0].x = toFixed(920);
    zoneState.fighters[1].x = toFixed(1130); // 210px away
    zoneState.fighters[0].sp = 3;

    let sawWindBlade = false;
    for (let f = 0; f < 100; f++) {
      const i0 = computeCpuInput(zoneState, 0, stage);
      stepSimulation(zoneState, [i0, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      if (zoneState.projectiles.some((p) => p.owner === 0 && p.visualKind === 'wind_blade')) {
        sawWindBlade = true;
      }
    }
    expect(sawWindBlade).toBe(true);
  });

  it('Aglaea summons Garmentmaker at 3 SP, executes Tap Weave Swap pierce, and channels puppet_hold at range', () => {
    const stage = getStageDef('penacony');

    // 1. Summon Garmentmaker with 3 SP at safe spacing.
    const summonState = makeFight(AGLAEA_DEF, FIREFLY_DEF);
    summonState.fighters[0].x = toFixed(960);
    summonState.fighters[1].x = toFixed(1120); // 160px safe spacing
    summonState.fighters[0].sp = 3;
    summonState.fighters[0].energy = 0;

    let summoned = false;
    for (let f = 0; f < 40; f++) {
      const i0 = computeCpuInput(summonState, 0, stage);
      stepSimulation(summonState, [i0, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      if (summonState.fighters[0].puppet?.active) summoned = true;
    }
    expect(summoned).toBe(true);

    // 2. Weave Swap pierce when opponent stands between Aglaea and Garmentmaker.
    const swapState = makeFight(AGLAEA_DEF, FIREFLY_DEF);
    const ag = swapState.fighters[0];
    ag.x = toFixed(920);
    swapState.fighters[1].x = toFixed(1030);
    ag.puppet!.active = true;
    ag.puppet!.hp = 500;
    ag.puppet!.x = toFixed(1140);
    ag.puppet!.y = toFixed(20);
    ag.puppet!.action = 'idle';

    let sawSwap = false;
    for (let f = 0; f < 50; f++) {
      const i0 = computeCpuInput(swapState, 0, stage);
      stepSimulation(swapState, [i0, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      if ((ag.puppet?.swapBeamFrames ?? 0) > 0) sawSwap = true;
    }
    expect(sawSwap).toBe(true);

    // 3. Enters puppet_hold at safe long distance.
    const holdState = makeFight(AGLAEA_DEF, FIREFLY_DEF);
    const ag2 = holdState.fighters[0];
    ag2.x = toFixed(880);
    holdState.fighters[1].x = toFixed(1120); // 240px away
    ag2.puppet!.active = true;
    ag2.puppet!.hp = 500;
    ag2.puppet!.x = toFixed(960);
    ag2.puppet!.y = toFixed(24);
    ag2.puppet!.action = 'idle';
    ag2.sp = 0;
    ag2.energy = 0;

    let sawPuppetHold = false;
    for (let f = 0; f < 180; f++) {
      const i0 = computeCpuInput(holdState, 0, stage);
      stepSimulation(holdState, [i0, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      if (ag2.action === 'puppet_hold') sawPuppetHold = true;
    }
    expect(sawPuppetHold).toBe(true);
  });

  it('Feiying executes Foresight parry_counter and detonates Sakura Marks on marked opponents', () => {
    const stage = getStageDef('penacony');

    // 1. Foresight parry_counter (test across several start frames so deterministic atkRoll hits the 48% parry band).
    let triggeredParry = false;
    for (let seedOffset = 0; seedOffset < 16 && !triggeredParry; seedOffset++) {
      const state = makeFight(FEIYING_DEF, DANHENG_DEF);
      state.frame = seedOffset * 7;
      state.fighters[0].x = toFixed(1040);
      state.fighters[1].x = toFixed(1112);
      state.fighters[1].facing = -1;
      state.fighters[1].action = 'attack';
      state.fighters[1].currentMove = 'light_1';
      state.fighters[1].actionFrame = 1;
      for (let f = 0; f < 40; f++) {
        const i0 = computeCpuInput(state, 0, stage);
        stepSimulation(state, [i0, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
        if (state.fighters[0].currentMove === 'parry_counter') {
          triggeredParry = true;
          break;
        }
      }
    }
    expect(triggeredParry).toBe(true);

    // 2. Detonate existing Sakura Mark.
    const markState = makeFight(FEIYING_DEF, DANHENG_DEF);
    markState.fighters[0].x = toFixed(1000);
    markState.fighters[1].x = toFixed(1080);
    markState.fighters[0].sp = 2;
    markState.fighters[1].sakuraMarkTimer = 110;
    markState.fighters[1].sakuraMarkOwner = 0;
    markState.fighters[1].sakuraMarkAutoDetonate = false;

    let detonated = false;
    for (let f = 0; f < 60; f++) {
      const i0 = computeCpuInput(markState, 0, stage);
      const events: SimEvent[] = stepSimulation(markState, [i0, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      if (events.some((e) => e.type === 'sakura_detonate' && e.attacker === 0)) {
        detonated = true;
        break;
      }
    }
    expect(detonated).toBe(true);
  });

  it('March 7th chains bow light_3, plants iceMark via heavy, switches to Evernight, fires homing jellyfish, and resets at 0 SP', () => {
    const stage = getStageDef('penacony');

    // 1. Bow 3-hit chain + iceMark via heavy in bow form.
    const bowState = makeFight(MARCH7_DEF, DANHENG_DEF);
    bowState.fighters[0].x = toFixed(900);
    bowState.fighters[1].x = toFixed(1130); // 230px ideal bow zoning range
    bowState.fighters[0].sp = 1; // Keep below 2 so she stays in bow form
    bowState.fighters[0].energy = 0;

    let sawLight3 = false;
    let sawIceMark = false;
    for (let f = 0; f < 220; f++) {
      const i0 = computeCpuInput(bowState, 0, stage);
      stepSimulation(bowState, [i0, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      if (bowState.fighters[0].currentMove === 'light_3') sawLight3 = true;
      if (bowState.fighters[1].iceMarkTimer > 0) sawIceMark = true;
    }
    expect(sawLight3).toBe(true);
    expect(sawIceMark).toBe(true);

    // 2. Switch to Evernight with 3 SP & iceMark on opponent.
    const switchState = makeFight(MARCH7_DEF, DANHENG_DEF);
    switchState.fighters[0].x = toFixed(960);
    switchState.fighters[1].x = toFixed(1100);
    switchState.fighters[0].sp = 3;
    switchState.fighters[0].energy = 0;
    switchState.fighters[1].iceMarkTimer = 240;
    switchState.fighters[1].iceMarkOwner = 0;

    let switchedToEvernight = false;
    for (let f = 0; f < 40; f++) {
      const i0 = computeCpuInput(switchState, 0, stage);
      stepSimulation(switchState, [i0, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      if (switchState.fighters[0].evernightForm) switchedToEvernight = true;
    }
    expect(switchedToEvernight).toBe(true);

    // 3. Fire homing Memory Jellyfish in Evernight form.
    const jellyState = makeFight(MARCH7_DEF, DANHENG_DEF);
    jellyState.fighters[0].evernightForm = true;
    jellyState.fighters[0].memoria = 80;
    jellyState.fighters[0].sp = 2;
    jellyState.fighters[0].energy = 0;
    jellyState.fighters[0].x = toFixed(940);
    jellyState.fighters[1].x = toFixed(1130);
    jellyState.fighters[1].iceMarkTimer = 240;
    jellyState.fighters[1].iceMarkOwner = 0;

    let sawHomingJellyfish = false;
    for (let f = 0; f < 60; f++) {
      const i0 = computeCpuInput(jellyState, 0, stage);
      stepSimulation(jellyState, [i0, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      if (jellyState.projectiles.some((p) => p.owner === 0 && p.visualKind === 'jellyfish' && p.homing)) {
        sawHomingJellyfish = true;
      }
    }
    expect(sawHomingJellyfish).toBe(true);

    // 4. Switch back to March 7th (0 SP) when depleted at range.
    const resetState = makeFight(MARCH7_DEF, DANHENG_DEF);
    resetState.fighters[0].evernightForm = true;
    resetState.fighters[0].memoria = 10;
    resetState.fighters[0].sp = 0;
    resetState.fighters[0].energy = 0;
    resetState.fighters[0].x = toFixed(900);
    resetState.fighters[1].x = toFixed(1120);

    let switchedBack = false;
    for (let f = 0; f < 40; f++) {
      const i0 = computeCpuInput(resetState, 0, stage);
      stepSimulation(resetState, [i0, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      if (!resetState.fighters[0].evernightForm) switchedBack = true;
    }
    expect(switchedBack).toBe(true);
  });

  it('holds UP to full jump height and climbs mid-high and top-tier platforms across all 3 stages', () => {
    // 1. Firefly (lowest jumper) climbs onto Penacony left balcony (y=192) via held jump + apex double jump.
    const penStage = getStageDef('penacony');
    const penState = makeFight(FIREFLY_DEF, DANHENG_DEF, 'penacony');
    penState.fighters[0].x = toFixed(160);
    penState.fighters[0].y = 0;
    penState.fighters[1].x = toFixed(160);
    penState.fighters[1].y = toFixed(192);
    penState.fighters[1].grounded = true;
    penState.fighters[1].standingPlatformId = 'penacony_left_balcony';

    let heldUpWhileRising = false;
    let landedOnBalcony = false;
    let maxY = 0;
    for (let f = 0; f < 160; f++) {
      const i0 = computeCpuInput(penState, 0, penStage);
      if (!penState.fighters[0].grounded && penState.fighters[0].vy > toFixed(4.4) && (i0 & InputBits.UP) !== 0) {
        heldUpWhileRising = true;
      }
      stepSimulation(penState, [i0, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      maxY = Math.max(maxY, penState.fighters[0].y);
      if (penState.fighters[0].standingPlatformId === 'penacony_left_balcony') {
        landedOnBalcony = true;
        break;
      }
    }
    expect(heldUpWhileRising).toBe(true);
    expect(maxY).toBeGreaterThanOrEqual(toFixed(190));
    expect(landedOnBalcony).toBe(true);

    // 2. Firefly climbs multi-step to Penacony top-tier skybridge (y=396).
    const skyState = makeFight(FIREFLY_DEF, DANHENG_DEF, 'penacony');
    skyState.fighters[0].x = toFixed(180);
    skyState.fighters[0].y = 0;
    skyState.fighters[1].x = toFixed(340);
    skyState.fighters[1].y = toFixed(396);
    skyState.fighters[1].grounded = true;
    skyState.fighters[1].standingPlatformId = 'penacony_skybridge';

    let skyLanded = false;
    let skyMaxY = 0;
    for (let f = 0; f < 260; f++) {
      const i0 = computeCpuInput(skyState, 0, penStage);
      stepSimulation(skyState, [i0, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      skyMaxY = Math.max(skyMaxY, skyState.fighters[0].y);
      if (skyState.fighters[0].standingPlatformId === 'penacony_skybridge') {
        skyLanded = true;
        break;
      }
    }
    expect(skyLanded || skyMaxY >= toFixed(396)).toBe(true);

    // 3. Dan Heng climbs Herta Station via cyan bridge (y=166) onto amber bridge (y=276).
    const hertaStage = getStageDef('herta');
    const hertaState = makeFight(DANHENG_DEF, FIREFLY_DEF, 'herta');
    hertaState.fighters[0].x = toFixed(800);
    hertaState.fighters[0].y = 0;
    hertaState.fighters[1].x = toFixed(860);
    hertaState.fighters[1].y = toFixed(276);
    hertaState.fighters[1].grounded = true;
    hertaState.fighters[1].standingPlatformId = 'herta_amber_bridge';

    let hertaLanded = false;
    let hertaMaxY = 0;
    for (let f = 0; f < 220; f++) {
      const i0 = computeCpuInput(hertaState, 0, hertaStage);
      stepSimulation(hertaState, [i0, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      hertaMaxY = Math.max(hertaMaxY, hertaState.fighters[0].y);
      if (hertaState.fighters[0].standingPlatformId === 'herta_amber_bridge') {
        hertaLanded = true;
        break;
      }
    }
    expect(hertaLanded || hertaMaxY >= toFixed(276)).toBe(true);

    // 4. Feiying climbs onto Xianzhou marble arch bridge.
    const xzStage = getStageDef('xianzhou');
    const xzBridge = xzStage.platforms.find((p) => p.id === 'xianzhou_arch_bridge')!;
    const xzState = makeFight(FEIYING_DEF, DANHENG_DEF, 'xianzhou');
    xzState.fighters[0].x = xzBridge.x + Math.trunc(xzBridge.width / 2) - toFixed(30);
    xzState.fighters[0].y = 0;
    xzState.fighters[1].x = xzBridge.x + Math.trunc(xzBridge.width / 2);
    xzState.fighters[1].y = xzBridge.y;
    xzState.fighters[1].grounded = true;
    xzState.fighters[1].standingPlatformId = xzBridge.id;

    let xzLanded = false;
    for (let f = 0; f < 160; f++) {
      const i0 = computeCpuInput(xzState, 0, xzStage);
      stepSimulation(xzState, [i0, InputBits.NONE], FIGHTER_ROSTER, STAGE_MAP);
      if (xzState.fighters[0].standingPlatformId === xzBridge.id) {
        xzLanded = true;
        break;
      }
    }
    expect(xzLanded).toBe(true);
  });

  it('plays active, non-stalling CPU-vs-CPU matches across all 5 fighters and all 3 stages', () => {
    const fighters = [FIREFLY_DEF, DANHENG_DEF, AGLAEA_DEF, FEIYING_DEF, MARCH7_DEF];
    const stageIds = ['penacony', 'herta', 'xianzhou'];

    for (let i = 0; i < fighters.length; i++) {
      for (let j = i + 1; j < fighters.length; j++) {
        const stageId = stageIds[(i + j) % stageIds.length]!;
        const stage = getStageDef(stageId);
        const state = makeFight(fighters[i]!, fighters[j]!, stageId);

        let totalDamage = 0;
        let totalSkillsOrUlts = 0;
        for (let f = 0; f < 900; f++) {
          const i0 = computeCpuInput(state, 0, stage);
          const i1 = computeCpuInput(state, 1, stage);
          const events = stepSimulation(state, [i0, i1], FIGHTER_ROSTER, STAGE_MAP);
          for (const e of events) {
            if (e.type === 'hit' && !e.blocked) totalDamage += e.damage;
            if (
              e.type === 'attack_start' &&
              (e.moveId === 'skill' || e.moveId === 'enhanced_skill' || e.moveId === 'ultimate')
            ) {
              totalSkillsOrUlts += 1;
            }
          }
          if (state.phase === 'match_over') break;
        }

        expect(totalDamage, `${fighters[i]!.id} vs ${fighters[j]!.id} on ${stageId}`).toBeGreaterThan(200);
        expect(totalSkillsOrUlts, `${fighters[i]!.id} vs ${fighters[j]!.id} skills/ults`).toBeGreaterThan(0);
      }
    }
  });
});
