import { describe, expect, it } from 'vitest';
import { DASH_INVINCIBLE_FRAMES, PERFECT_GUARD_HITSTOP } from '../src/engine/core/constants';
import { stepSimulation } from '../src/engine/core/simulation';
import { createInitialGameState } from '../src/engine/core/stateFactory';
import { fromFixed, toFixed } from '../src/engine/math/fixed';
import { InputBits } from '../src/engine/types/input';
import { AGLAEA_DEF } from '../src/game/data/aglaea';
import { DANHENG_DEF } from '../src/game/data/danheng';
import { FEIYING_DEF } from '../src/game/data/feiying';
import { FIREFLY_DEF } from '../src/game/data/firefly';
import { FIGHTER_ROSTER } from '../src/game/data/roster';
import { getRoundOverBannerText } from '../src/render/hudRenderer';

describe('Honkai: Star Rail Fighting Mechanics', () => {
  it('chains light_1 -> light_2, deals damage, and generates SP on connect', () => {
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    // Position fighters in melee range.
    state.fighters[0].x = toFixed(440);
    state.fighters[1].x = toFixed(486);
    state.fighters[0].sp = 2;

    // Trigger light_1
    stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    expect(state.fighters[0].currentMove).toBe('light_1');

    // Advance through startup/active frames until light_1 hits.
    let connected = false;
    for (let i = 0; i < 12; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (state.fighters[0].moveHasConnected) {
        connected = true;
        break;
      }
    }
    expect(connected).toBe(true);
    expect(state.fighters[0].sp).toBe(3); // +1 SP gained!
    expect(state.fighters[1].hp).toBeLessThan(state.fighters[1].maxHp);

    // Clear hitstop, then press LIGHT again to buffer cancel into light_2!
    while (state.hitstopFrames > 0) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    for (let i = 0; i < 8 && state.fighters[0].currentMove !== 'light_2'; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(state.fighters[0].currentMove).toBe('light_2');

    // Wait for light_2 to hit, clear hitstop, then press LIGHT a third time for Firefly's 3-hit Cross Slash!
    for (let i = 0; i < 16; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (state.fighters[0].moveHasConnected) break;
    }
    expect(state.fighters[0].moveHasConnected).toBe(true);
    while (state.hitstopFrames > 0) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    for (let i = 0; i < 8 && state.fighters[0].currentMove !== 'light_3'; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(state.fighters[0].currentMove).toBe('light_3');

    // Verify hit 3 cleanly connects as a true 3-hit combo!
    for (let i = 0; i < 20; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (state.fighters[0].moveHasConnected) break;
    }
    expect(state.fighters[0].moveHasConnected).toBe(true);
    expect(state.fighters[1].comboCount).toBe(3);
  });

  it('switches Firefly Skill to Enhanced Blazing Whirlwind and launches sword_wave projectile during Ultimate', () => {
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(280);
    state.fighters[1].x = toFixed(480);
    state.fighters[0].enhancedFrames = 600;
    state.fighters[0].sp = 3;

    stepSimulation(state, [InputBits.SKILL, InputBits.NONE], FIGHTER_ROSTER);
    expect(state.fighters[0].currentMove).toBe('enhanced_skill');

    let sawSwordWave = false;
    for (let i = 0; i < 35; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (state.projectiles.some((p) => p.visualKind === 'sword_wave')) {
        sawSwordWave = true;
        break;
      }
    }
    expect(sawSwordWave).toBe(true);
  });

  it('spends 1 SP on Dan Heng Skill and fires a hitting Wind Blade projectile', () => {
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(340);
    state.fighters[1].x = toFixed(520);
    const initialHp = state.fighters[0].hp;

    stepSimulation(state, [InputBits.NONE, InputBits.SKILL], FIGHTER_ROSTER);
    expect(state.fighters[1].sp).toBe(2);

    let sawProjectile = false;
    for (let i = 0; i < 60; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (state.projectiles.length > 0) sawProjectile = true;
    }

    expect(sawProjectile).toBe(true);
    expect(state.fighters[0].hp).toBeLessThan(initialHp);
  });

  it('chains Dan Heng 3-hit spear combo light_1 -> light_2 -> light_3 (Spin Pierce)', () => {
    const state = createInitialGameState(DANHENG_DEF, FIREFLY_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(430);
    state.fighters[1].x = toFixed(484);

    stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    expect(state.fighters[0].currentMove).toBe('light_1');

    for (let i = 0; i < 14; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (state.fighters[0].moveHasConnected) break;
    }
    expect(state.fighters[0].moveHasConnected).toBe(true);
    while (state.hitstopFrames > 0) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }

    stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    for (let i = 0; i < 8 && state.fighters[0].currentMove !== 'light_2'; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(state.fighters[0].currentMove).toBe('light_2');

    for (let i = 0; i < 16; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (state.fighters[0].moveHasConnected) break;
    }
    expect(state.fighters[0].moveHasConnected).toBe(true);
    while (state.hitstopFrames > 0) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }

    stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    for (let i = 0; i < 8 && state.fighters[0].currentMove !== 'light_3'; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(state.fighters[0].currentMove).toBe('light_3');

    for (let i = 0; i < 20; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (state.fighters[0].moveHasConnected) break;
    }
    expect(state.fighters[0].moveHasConnected).toBe(true);
    expect(state.fighters[1].comboCount).toBe(3);
  });

  it('reduces guard toughness loss by 80% and forces knockdown on Weakness Break', () => {
    // 1. Guarding Firefly Skill (toughnessDamage: 38) reduces toughness by 20% = 7.
    const guardState = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    guardState.fighters[0].x = toFixed(320);
    guardState.fighters[1].x = toFixed(368);
    const startTough = guardState.fighters[1].toughness;

    for (let i = 0; i < 7; i++) {
      stepSimulation(guardState, [InputBits.NONE, InputBits.DOWN], FIGHTER_ROSTER);
    }
    stepSimulation(guardState, [InputBits.SKILL, InputBits.DOWN], FIGHTER_ROSTER);
    let blockedHit = false;
    for (let i = 0; i < 30; i++) {
      const evs = stepSimulation(guardState, [InputBits.NONE, InputBits.DOWN], FIGHTER_ROSTER);
      if (evs.some((e) => e.type === 'hit' && e.defender === 1 && e.blocked)) {
        blockedHit = true;
        break;
      }
    }
    expect(blockedHit).toBe(true);
    expect(startTough - guardState.fighters[1].toughness).toBe(7);

    // 2. Breaking toughness while guarding triggers Weakness Break -> forced knockdown!
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(320);
    state.fighters[1].x = toFixed(368);
    state.fighters[1].toughness = 5;
    state.fighters[1].toughnessRegenCooldown = 150;

    // Hold DOWN (bound Crouch+Guard) for 7 frames first so the 6-frame Perfect Guard window expires (testing standard Guard!)
    for (let i = 0; i < 7; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.DOWN], FIGHTER_ROSTER);
    }

    // P2 holds DOWN while P1 uses Skill (blocked toughness loss = 7 > 5!)
    stepSimulation(state, [InputBits.SKILL, InputBits.DOWN], FIGHTER_ROSTER);

    let broke = false;
    for (let i = 0; i < 30; i++) {
      const evs = stepSimulation(state, [InputBits.NONE, InputBits.DOWN], FIGHTER_ROSTER);
      if (evs.some((e) => e.type === 'weakness_break')) {
        broke = true;
        break;
      }
    }

    expect(broke).toBe(true);
    expect(state.fighters[1].action).toBe('knockdown');
    expect(state.fighters[1].toughness).toBe(0);
  });

  it('activates Firefly Complete Combustion Ultimate (Super Flash + 600f Install)', () => {
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].energy = 100;
    state.fighters[0].x = toFixed(430);
    state.fighters[1].x = toFixed(500);

    const evs = stepSimulation(state, [InputBits.ULTIMATE, InputBits.NONE], FIGHTER_ROSTER);
    expect(evs.some((e) => e.type === 'super_flash')).toBe(true);
    expect(state.superFlashFrames).toBeGreaterThan(0);
    expect(state.fighters[0].energy).toBe(0);
    expect(state.fighters[0].enhancedFrames).toBe(600);
  });

  it('transitions cleanly through KO -> round_over -> next round', () => {
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(440);
    state.fighters[1].x = toFixed(484);
    state.fighters[1].hp = 20;

    stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);

    let koTriggered = false;
    for (let i = 0; i < 20; i++) {
      const evs = stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (evs.some((e) => e.type === 'ko')) {
        koTriggered = true;
        break;
      }
    }

    expect(koTriggered).toBe(true);
    expect(state.phase).toBe('round_over');
    expect(state.fighters[0].roundsWon).toBe(1);
  });

  it('supports Aglaea Puppet Master mechanics: 3 SP Summon, 1 SP Command, 500 HP Super Armor Garmentmaker, Hold Channel, Tap Swap & Supreme Stance', () => {
    const state = createInitialGameState(AGLAEA_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(300);
    state.fighters[1].x = toFixed(460);

    // 1a. Summoning Garmentmaker via Skill requires 3 SP (blocked at 2 SP; Heavy cannot free-summon either!)
    state.fighters[0].sp = 2;
    stepSimulation(state, [InputBits.SKILL, InputBits.NONE], FIGHTER_ROSTER);
    expect(state.fighters[0].currentMove).toBeNull();
    expect(state.fighters[0].puppet?.active).toBe(false);
    stepSimulation(state, [InputBits.HEAVY, InputBits.NONE], FIGHTER_ROSTER);
    expect(state.fighters[0].puppet?.active).toBe(false);

    // 1b. With 3 SP, Skill spends 3 SP and summons Garmentmaker with 500 HP!
    state.fighters[0].sp = 3;
    stepSimulation(state, [InputBits.SKILL, InputBits.NONE], FIGHTER_ROSTER);
    expect(state.fighters[0].currentMove).toBe('skill');
    expect(state.fighters[0].sp).toBe(0);
    for (let i = 0; i < 32; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(state.fighters[0].puppet?.active).toBe(true);
    expect(state.fighters[0].puppet?.hp).toBe(500);
    expect(state.fighters[0].puppet?.maxHp).toBe(500);
    expect(state.fighters[0].action).toBe('idle');

    // 1c. With Garmentmaker already active, Skill costs only 1 SP and commands Co-op Dash-Slash!
    state.fighters[0].sp = 1;
    stepSimulation(state, [InputBits.SKILL, InputBits.NONE], FIGHTER_ROSTER);
    expect(state.fighters[0].currentMove).toBe('skill');
    expect(state.fighters[0].sp).toBe(0);
    for (let i = 0; i < 8; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(state.fighters[0].puppet?.action).toBe('coop');
    for (let i = 0; i < 28; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }

    // 2. Hold HEAVY >= 10 ticks -> stationary Puppet Channeling (`puppet_hold`), steer puppet right & trigger Scissor!
    const startAglaeaX = state.fighters[0].x;
    const startPuppetX = state.fighters[0].puppet!.x;
    for (let i = 0; i < 12; i++) {
      stepSimulation(state, [InputBits.HEAVY, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(state.fighters[0].action).toBe('puppet_hold');
    for (let i = 0; i < 8; i++) {
      stepSimulation(state, [InputBits.HEAVY | InputBits.RIGHT, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(state.fighters[0].x).toBe(startAglaeaX); // Aglaea stays planted!
    expect(state.fighters[0].puppet!.x).toBeGreaterThan(startPuppetX); // Garmentmaker glided right!

    // Press LIGHT while holding HEAVY -> Garmentmaker executes Scissor Attack!
    // Position Dan Heng right next to Garmentmaker and hit Garmentmaker mid-Scissor to verify SUPER ARMOR (霸体)!
    state.fighters[1].x = state.fighters[0].puppet!.x + toFixed(34);
    state.fighters[1].facing = -1;
    stepSimulation(state, [InputBits.HEAVY | InputBits.LIGHT, InputBits.LIGHT], FIGHTER_ROSTER);
    expect(state.fighters[0].puppet!.action).toBe('scissor');
    let puppetWasHit = false;
    for (let i = 0; i < 10; i++) {
      stepSimulation(state, [InputBits.HEAVY, InputBits.NONE], FIGHTER_ROSTER);
      if (state.fighters[0].puppet!.hp < 500) {
        puppetWasHit = true;
        // Super Armor check: Garmentmaker takes HP damage & flashes WITHOUT being interrupted out of Scissor!
        expect(state.fighters[0].puppet!.action).toBe('scissor');
        expect(state.fighters[0].puppet!.hitFlashFrames).toBeGreaterThan(0);
        break;
      }
    }
    expect(puppetWasHit).toBe(true);

    // Verify destroying Garmentmaker at 0 HP despawns it, emits puppet_break, & exits Aglaea's puppet_hold!
    state.fighters[0].puppet!.hp = 20;
    for (let i = 0; i < 30; i++) {
      stepSimulation(state, [InputBits.HEAVY, InputBits.NONE], FIGHTER_ROSTER);
    }
    state.fighters[1].x = state.fighters[0].puppet!.x + toFixed(32);
    state.fighters[1].facing = -1;
    let sawPuppetBreak = false;
    stepSimulation(state, [InputBits.HEAVY, InputBits.LIGHT], FIGHTER_ROSTER);
    for (let i = 0; i < 14; i++) {
      const evs = stepSimulation(state, [InputBits.HEAVY, InputBits.NONE], FIGHTER_ROSTER);
      if (evs.some((e) => e.type === 'puppet_break')) {
        sawPuppetBreak = true;
        break;
      }
    }
    expect(sawPuppetBreak).toBe(true);
    expect(state.fighters[0].puppet!.active).toBe(false);
    expect(state.fighters[0].action).toBe('idle');

    // Re-summon via Skill (3 SP) to verify Tap Swap & Ultimate Supreme Stance!
    for (let i = 0; i < 20; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    state.fighters[0].sp = 3;
    stepSimulation(state, [InputBits.SKILL, InputBits.NONE], FIGHTER_ROSTER);
    for (let i = 0; i < 32; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }

    // 3. Tap HEAVY (< 10 ticks) -> Weave Swap exchanges positions, grants invincibility, & fires golden thread beam!
    state.fighters[0].x = toFixed(260);
    state.fighters[1].x = toFixed(340);
    state.fighters[0].puppet!.x = toFixed(420);
    const hpBeforeSwap = state.fighters[1].hp;
    stepSimulation(state, [InputBits.HEAVY, InputBits.NONE], FIGHTER_ROSTER);
    stepSimulation(state, [InputBits.HEAVY, InputBits.NONE], FIGHTER_ROSTER);
    stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    expect(state.fighters[0].currentMove).toBe('heavy');
    expect(state.fighters[0].invincibleFrames).toBeGreaterThan(0);
    expect(state.fighters[0].x).toBeGreaterThan(toFixed(410)); // Swapped behind opponent!
    expect(state.fighters[0].puppet!.swapBeamFrames).toBeGreaterThan(0);
    expect(state.fighters[1].hp).toBeLessThan(hpBeforeSwap); // Lightning thread pierced opponent!

    // 4. Ultimate activates Supreme Stance (600f) WITHOUT teleporting Garmentmaker behind opponent!
    for (let i = 0; i < 30; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    state.fighters[1].x = toFixed(680);
    const prevPuppetX = state.fighters[0].puppet!.x;
    const prevPuppetY = state.fighters[0].puppet!.y;
    const oppHpBeforeUlt = state.fighters[1].hp;
    state.fighters[0].energy = 100;
    stepSimulation(state, [InputBits.ULTIMATE, InputBits.NONE], FIGHTER_ROSTER);
    expect(state.fighters[0].enhancedFrames).toBe(600);
    expect(state.fighters[0].puppet!.action).not.toBe('ult');
    expect(state.fighters[0].puppet!.x).toBe(prevPuppetX);
    expect(state.fighters[0].puppet!.y).toBe(prevPuppetY);
    for (let i = 0; i < 45; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(state.fighters[1].hp).toBe(oppHpBeforeUlt);
  });

  it('executes full 3-hit light combo on WHIFF (empty air) and rhythmic delayed taps for all 4 fighters', () => {
    for (const fighterDef of [FIREFLY_DEF, DANHENG_DEF, AGLAEA_DEF, FEIYING_DEF]) {
      const state = createInitialGameState(fighterDef, DANHENG_DEF, { skipIntro: true });
      // Place opponent far away so every swing completely whiffs!
      state.fighters[0].x = toFixed(160);
      state.fighters[1].x = toFixed(600);

      // Hit 1 on whiff
      stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
      expect(state.fighters[0].currentMove).toBe('light_1');

      // Mash Hit 2 mid-swing (whiff cancel!)
      for (let i = 0; i < 10; i++) {
        stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      }
      stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
      let sawLight2 = false;
      for (let i = 0; i < 12; i++) {
        stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
        if (state.fighters[0].currentMove === 'light_2') {
          sawLight2 = true;
          break;
        }
      }
      expect(sawLight2, `${fighterDef.id} should whiff-chain into light_2`).toBe(true);

      // Let light_2 finish all the way to idle + wait 5 ticks (rhythmic human delay inside grace window!)
      for (let i = 0; i < 30; i++) {
        stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
        if (state.fighters[0].action === 'idle') break;
      }
      expect(state.fighters[0].action).toBe('idle');
      for (let i = 0; i < 5; i++) {
        stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      }

      // Tap LIGHT again -> MUST link cleanly into light_3 instead of resetting to light_1!
      stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
      expect(
        state.fighters[0].currentMove,
        `${fighterDef.id} should link into light_3 within post-recovery grace window`,
      ).toBe('light_3');
    }
  });

  it('supports Feiying Iaijutsu mechanics: Skill Sakura Mark, Foresight 150ms Parry Counter + Double Detonation & Pink Fox Ultimate', () => {
    const state = createInitialGameState(FEIYING_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(420);
    state.fighters[1].x = toFixed(476);

    // 1. Skill (Sakura Phantom Dash) spends 1 SP, passes through & plants Sakura Mark on opponent!
    stepSimulation(state, [InputBits.SKILL, InputBits.NONE], FIGHTER_ROSTER);
    expect(state.fighters[0].currentMove).toBe('skill');
    expect(state.fighters[0].sp).toBe(2);

    let markPlanted = false;
    for (let i = 0; i < 46; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (state.fighters[1].sakuraMarkTimer > 0) markPlanted = true;
    }
    expect(markPlanted).toBe(true);
    expect(state.fighters[0].action).toBe('idle');

    // 2. Foresight 150ms Parry Counter: position Dan Heng attacking Feiying while Feiying taps GUARD!
    state.fighters[0].x = toFixed(420);
    state.fighters[0].facing = 1;
    state.fighters[1].x = toFixed(468);
    state.fighters[1].facing = -1;
    state.fighters[1].action = 'idle';
    state.fighters[1].stunFrames = 0;
    state.fighters[1].sakuraMarkTimer = 0;

    // Dan Heng starts light_1 (hits around frame 5-6)
    stepSimulation(state, [InputBits.NONE, InputBits.LIGHT], FIGHTER_ROSTER);
    stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);

    // Feiying presses & holds DOWN (bound Crouch+Guard) right inside the 150ms (9-tick) Foresight window -> auto triggers parry_counter & parryFlash with hitstop!
    let sawParryCounter = false;
    let sawParryHitstop = false;
    let sawDoubleDetonate = false;
    for (let i = 0; i < 85; i++) {
      const p0In = i < 6 ? InputBits.DOWN : InputBits.NONE;
      const evs = stepSimulation(state, [p0In, InputBits.NONE], FIGHTER_ROSTER);
      if (state.fighters[0].currentMove === 'parry_counter') {
        if (!sawParryCounter && state.hitstopFrames === PERFECT_GUARD_HITSTOP) {
          sawParryHitstop = true;
        }
        sawParryCounter = true;
      }
      if (evs.some((e) => e.type === 'sakura_detonate' && e.doubleDamage)) {
        sawDoubleDetonate = true;
      }
    }
    expect(sawParryCounter).toBe(true);
    expect(sawParryHitstop).toBe(true);
    expect(sawDoubleDetonate).toBe(true);

    // 3. Pink Fox Spirit Ultimate fires cleanly with Super Flash + Sakura Detonation!
    for (let i = 0; i < 20; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    state.fighters[0].x = toFixed(420);
    state.fighters[0].facing = 1;
    state.fighters[1].x = toFixed(488);
    state.fighters[1].hp = 900;
    state.fighters[0].energy = 100;
    const ultEvs = stepSimulation(state, [InputBits.ULTIMATE, InputBits.NONE], FIGHTER_ROSTER);
    expect(ultEvs.some((e) => e.type === 'super_flash')).toBe(true);
    expect(state.fighters[0].currentMove).toBe('ultimate');
    expect(state.fighters[0].energy).toBe(0);
  });

  it('lands Feiying Skill Frame 5 rear hitbox behind her back (both facings & pass-through 2-hit)', () => {
    // Case 1: Facing RIGHT, opponent moves behind Feiying's back right before Frame 5 -> Hit 1 whiffs, Frame 5 rear slash hits!
    const sRight = createInitialGameState(FEIYING_DEF, DANHENG_DEF, { skipIntro: true });
    sRight.fighters[0].x = toFixed(420);
    sRight.fighters[0].facing = 1;
    sRight.fighters[1].x = toFixed(260); // Out of Hit 1 range
    sRight.fighters[1].facing = 1;
    const hpBeforeRear = sRight.fighters[1].hp;

    stepSimulation(sRight, [InputBits.SKILL, InputBits.NONE], FIGHTER_ROSTER);
    let rearHitActionFrame = -1;
    let rearPushXBefore = 0;
    for (let i = 0; i < 42; i++) {
      // Right before Frame 5 (ticks 20..24), place opponent 48px BEHIND Feiying's back (to her left while facing right)
      if (sRight.fighters[0].actionFrame === 18) {
        sRight.fighters[1].x = sRight.fighters[0].x - toFixed(48);
        rearPushXBefore = sRight.fighters[1].x;
      }
      const evs = stepSimulation(sRight, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (evs.some((e) => e.type === 'hit' && e.attacker === 0)) {
        rearHitActionFrame = sRight.fighters[0].actionFrame;
      }
    }
    expect(rearHitActionFrame).toBeGreaterThanOrEqual(21);
    expect(rearHitActionFrame).toBeLessThanOrEqual(25);
    expect(sRight.fighters[1].hp).toBe(hpBeforeRear - 46);
    expect(sRight.fighters[1].x).toBeLessThan(rearPushXBefore); // Pushed away to the LEFT behind Feiying!
    expect(sRight.fighters[1].sakuraMarkTimer).toBeGreaterThan(0);

    // Case 2: Facing LEFT, opponent stands 48px behind Feiying's back on the RIGHT -> mirrored Frame 5 rear slash hits!
    const sLeft = createInitialGameState(FEIYING_DEF, DANHENG_DEF, { skipIntro: true });
    sLeft.fighters[0].x = toFixed(420);
    sLeft.fighters[0].facing = -1;
    sLeft.fighters[1].x = toFixed(620); // Out of Hit 1 range
    sLeft.fighters[1].facing = -1;
    const hpBeforeLeftRear = sLeft.fighters[1].hp;

    stepSimulation(sLeft, [InputBits.SKILL, InputBits.NONE], FIGHTER_ROSTER);
    let leftRearFrame = -1;
    let leftPushXBefore = 0;
    for (let i = 0; i < 42; i++) {
      if (sLeft.fighters[0].actionFrame === 18) {
        sLeft.fighters[1].x = sLeft.fighters[0].x + toFixed(48);
        leftPushXBefore = sLeft.fighters[1].x;
      }
      const evs = stepSimulation(sLeft, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (evs.some((e) => e.type === 'hit' && e.attacker === 0)) {
        leftRearFrame = sLeft.fighters[0].actionFrame;
      }
    }
    expect(leftRearFrame).toBeGreaterThanOrEqual(21);
    expect(leftRearFrame).toBeLessThanOrEqual(25);
    expect(sLeft.fighters[1].hp).toBe(hpBeforeLeftRear - 46);
    expect(sLeft.fighters[1].x).toBeGreaterThan(leftPushXBefore); // Pushed away to the RIGHT behind Feiying!

    // Case 3: Pass-through close range in front -> Hit 1 connects on F2-F3 AND Frame 5 rear slash connects as Hit 2!
    const sPass = createInitialGameState(FEIYING_DEF, DANHENG_DEF, { skipIntro: true });
    sPass.fighters[0].x = toFixed(420);
    sPass.fighters[0].facing = 1;
    sPass.fighters[1].x = toFixed(452);
    sPass.fighters[1].facing = -1;

    stepSimulation(sPass, [InputBits.SKILL, InputBits.NONE], FIGHTER_ROSTER);
    const hitFrames: number[] = [];
    for (let i = 0; i < 55; i++) {
      const evs = stepSimulation(sPass, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (evs.some((e) => e.type === 'hit' && e.attacker === 0)) {
        hitFrames.push(sPass.fighters[0].actionFrame);
      }
    }
    expect(hitFrames.length).toBe(2);
    expect(hitFrames[0]).toBeGreaterThanOrEqual(6);
    expect(hitFrames[0]).toBeLessThanOrEqual(15);
    expect(hitFrames[1]).toBeGreaterThanOrEqual(21);
    expect(hitFrames[1]).toBeLessThanOrEqual(25);
    // Sakura Mark stays cleanly planted after 2-hit Skill (does not self-detonate immediately)
    expect(sPass.fighters[1].sakuraMarkTimer).toBeGreaterThan(0);
  });

  it('prevents unintended swap when Aglaea summons Garmentmaker and enforces 2D Euclidean max control distance', () => {
    // 1. Summoning via HEAVY tap (3 SP) on empty field summons Garmentmaker WITHOUT swapping on release!
    const sHeavy = createInitialGameState(AGLAEA_DEF, DANHENG_DEF, { skipIntro: true });
    sHeavy.fighters[0].x = toFixed(400);
    sHeavy.fighters[1].x = toFixed(760);
    sHeavy.fighters[0].sp = 3;
    for (let i = 0; i < 3; i++) {
      stepSimulation(sHeavy, [InputBits.HEAVY, InputBits.NONE], FIGHTER_ROSTER);
    }
    for (let i = 0; i < 24; i++) {
      stepSimulation(sHeavy, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(sHeavy.fighters[0].puppet?.active).toBe(true);
    expect(sHeavy.fighters[0].x).toBe(toFixed(400)); // Aglaea did NOT teleport/swap!
    expect(sHeavy.fighters[0].puppet!.swapBeamFrames).toBe(0);
    expect(sHeavy.fighters[0].currentMove).toBeNull();

    // 2. Summoning via SKILL (3 SP) even after a prior HEAVY tap NEVER triggers an unintended swap!
    const sSkill = createInitialGameState(AGLAEA_DEF, DANHENG_DEF, { skipIntro: true });
    sSkill.fighters[0].x = toFixed(400);
    sSkill.fighters[1].x = toFixed(760);
    sSkill.fighters[0].sp = 3;
    sSkill.fighters[0].heavyHoldFrames = 4; // Simulate stale pre-skill heavy hold state
    stepSimulation(sSkill, [InputBits.SKILL, InputBits.NONE], FIGHTER_ROSTER);
    for (let i = 0; i < 40; i++) {
      stepSimulation(sSkill, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(sSkill.fighters[0].puppet?.active).toBe(true);
    expect(sSkill.fighters[0].x).toBe(toFixed(400)); // Zero swap!
    expect(sSkill.fighters[0].puppet!.swapBeamFrames).toBe(0);
    expect(sSkill.fighters[0].currentMove).toBeNull();

    // 3. 2D Euclidean absolute distance leash: diagonal steering clamps strictly to sqrt(dx^2 + dy^2) <= 320px!
    const sDist = createInitialGameState(AGLAEA_DEF, DANHENG_DEF, { skipIntro: true });
    sDist.fighters[0].x = toFixed(500);
    sDist.fighters[1].x = toFixed(1100);
    sDist.fighters[0].sp = 3;
    stepSimulation(sDist, [InputBits.SKILL, InputBits.NONE], FIGHTER_ROSTER);
    for (let i = 0; i < 32; i++) {
      stepSimulation(sDist, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    // Enter puppet_hold and steer diagonally UP + RIGHT for 90 ticks
    for (let i = 0; i < 12; i++) {
      stepSimulation(sDist, [InputBits.HEAVY, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(sDist.fighters[0].action).toBe('puppet_hold');
    for (let i = 0; i < 90; i++) {
      stepSimulation(
        sDist,
        [InputBits.HEAVY | InputBits.RIGHT | InputBits.UP, InputBits.NONE],
        FIGHTER_ROSTER,
      );
    }
    const ag = sDist.fighters[0];
    const pup = ag.puppet!;
    const dxDiag = (pup.x - ag.x) / 1000;
    const dyDiag = (pup.y - ag.y) / 1000;
    const absDistDiag = Math.hypot(dxDiag, dyDiag);
    expect(absDistDiag).toBeLessThanOrEqual(320.5);
    expect(absDistDiag).toBeGreaterThan(310);
    // Because it's a 2D circle (not an X-only box), diagonal dx MUST be strictly < 260 (around ~226px), NOT 320px!
    expect(dxDiag).toBeLessThan(260);
    expect(dyDiag).toBeGreaterThan(190);

    // Pure vertical upward steering can fly cleanly above old 220px cap up to ~320px radius!
    for (let i = 0; i < 80; i++) {
      stepSimulation(
        sDist,
        [InputBits.HEAVY | InputBits.LEFT | InputBits.UP, InputBits.NONE],
        FIGHTER_ROSTER,
      );
    }
    const dxUp = (pup.x - ag.x) / 1000;
    const dyUp = (pup.y - ag.y) / 1000;
    expect(Math.hypot(dxUp, dyUp)).toBeLessThanOrEqual(320.5);
    expect(dyUp).toBeGreaterThan(260);
  });

  it('allows left/right horizontal movement during air_attack without changing facing direction', () => {
    // Facing RIGHT (1), hold LEFT during air_attack -> moves left while keeping facing === 1.
    const stateRight = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    const fRight = stateRight.fighters[0];
    fRight.x = toFixed(420);
    fRight.y = toFixed(140);
    fRight.grounded = false;
    fRight.action = 'airborne';
    fRight.facing = 1;
    const startRightX = fRight.x;

    stepSimulation(stateRight, [InputBits.LIGHT | InputBits.LEFT, InputBits.NONE], FIGHTER_ROSTER);
    expect(fRight.currentMove).toBe('air_attack');
    for (let i = 0; i < 14; i++) {
      stepSimulation(stateRight, [InputBits.LEFT, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(fRight.x).toBeLessThan(startRightX);
    expect(fRight.vx).toBeLessThan(0);
    expect(fRight.facing).toBe(1);

    // Facing LEFT (-1), hold RIGHT during air_attack -> moves right while keeping facing === -1.
    const stateLeft = createInitialGameState(DANHENG_DEF, FIREFLY_DEF, { skipIntro: true });
    const fLeft = stateLeft.fighters[0];
    fLeft.x = toFixed(420);
    fLeft.y = toFixed(140);
    fLeft.grounded = false;
    fLeft.action = 'airborne';
    fLeft.facing = -1;
    const startLeftX = fLeft.x;

    stepSimulation(stateLeft, [InputBits.LIGHT | InputBits.RIGHT, InputBits.NONE], FIGHTER_ROSTER);
    expect(fLeft.currentMove).toBe('air_attack');
    for (let i = 0; i < 14; i++) {
      stepSimulation(stateLeft, [InputBits.RIGHT, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(fLeft.x).toBeGreaterThan(startLeftX);
    expect(fLeft.vx).toBeGreaterThan(0);
    expect(fLeft.facing).toBe(-1);
  });

  it('allows casting Ultimate while airborne for all 4 fighters and cancelling from air_attack', () => {
    for (const fighterDef of [FIREFLY_DEF, DANHENG_DEF, AGLAEA_DEF, FEIYING_DEF]) {
      const state = createInitialGameState(fighterDef, DANHENG_DEF, { skipIntro: true });
      const f = state.fighters[0];
      f.x = toFixed(320);
      f.y = toFixed(110);
      f.grounded = false;
      f.action = 'airborne';
      f.energy = 100;

      const evs = stepSimulation(state, [InputBits.ULTIMATE, InputBits.NONE], FIGHTER_ROSTER);
      expect(
        evs.some((e) => e.type === 'super_flash'),
        `${fighterDef.id} should trigger super_flash in mid-air`,
      ).toBe(true);
      expect(f.currentMove, `${fighterDef.id} should enter ultimate while airborne`).toBe('ultimate');
      expect(f.energy).toBe(0);
    }

    // Cancel a connecting air_attack straight into airborne Ultimate.
    const cancelState = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    const p1 = cancelState.fighters[0];
    const p2 = cancelState.fighters[1];
    p1.x = toFixed(360);
    p1.y = toFixed(120);
    p1.grounded = false;
    p1.action = 'airborne';
    p1.energy = 100;
    p2.x = toFixed(400);
    p2.y = toFixed(95);
    p2.grounded = false;
    p2.action = 'airborne';

    stepSimulation(cancelState, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    expect(p1.currentMove).toBe('air_attack');
    let connected = false;
    for (let i = 0; i < 16; i++) {
      stepSimulation(cancelState, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (p1.moveHasConnected) {
        connected = true;
        break;
      }
    }
    expect(connected).toBe(true);
    while (cancelState.hitstopFrames > 0) {
      stepSimulation(cancelState, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    const ultEvs = stepSimulation(cancelState, [InputBits.ULTIMATE, InputBits.NONE], FIGHTER_ROSTER);
    expect(ultEvs.some((e) => e.type === 'super_flash')).toBe(true);
    expect(p1.currentMove).toBe('ultimate');
    expect(p1.energy).toBe(0);
  });

  it('adds a smaller-damage Frame 4 overhead spin hitbox to Dan Heng light_2', () => {
    // 1. Standalone Frame 4 hit: opponent positioned out of reach until ticks 16..20.
    const soloState = createInitialGameState(DANHENG_DEF, FIREFLY_DEF, { skipIntro: true });
    const d1 = soloState.fighters[0];
    const opp1 = soloState.fighters[1];
    d1.x = toFixed(360);
    opp1.x = toFixed(560);
    d1.comboChainNext = 'light_2';
    d1.comboChainTimer = 10;

    stepSimulation(soloState, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    expect(d1.currentMove).toBe('light_2');

    // Advance cleanly through ticks 1..15 (F1..F3) so only F4 (ticks 16..20) can connect.
    for (let i = 0; i < 15; i++) {
      stepSimulation(soloState, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(d1.actionFrame).toBe(15);
    expect(d1.moveHasConnected).toBe(false);

    // Move opponent directly into overhead spin reach for Frame 4.
    const hpBeforeF4 = opp1.hp;
    opp1.x = d1.x + toFixed(10);
    let f4HitDamage = 0;
    for (let i = 0; i < 6; i++) {
      const evs = stepSimulation(soloState, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      const hitEv = evs.find((e) => e.type === 'hit');
      if (hitEv) {
        f4HitDamage = hitEv.damage;
        break;
      }
    }
    expect(f4HitDamage).toBe(24);
    expect(f4HitDamage).toBeLessThan(DANHENG_DEF.moves.light_2.damage);
    expect(hpBeforeF4 - opp1.hp).toBe(24);

    // 2. Uncancelled close-range light_2 connects BOTH hitGroup 0 (F2-F3) and hitGroup 1 (F4).
    const multiState = createInitialGameState(DANHENG_DEF, FIREFLY_DEF, { skipIntro: true });
    const d2 = multiState.fighters[0];
    const opp2 = multiState.fighters[1];
    d2.x = toFixed(360);
    opp2.x = toFixed(396);
    d2.sp = 1;
    d2.comboChainNext = 'light_2';
    d2.comboChainTimer = 10;

    stepSimulation(multiState, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    expect(d2.currentMove).toBe('light_2');

    const hitDamages: number[] = [];
    for (let i = 0; i < 36; i++) {
      const evs = stepSimulation(multiState, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      for (const e of evs) {
        if (e.type === 'hit') hitDamages.push(e.damage);
      }
    }
    expect(hitDamages.length).toBe(2);
    expect(hitDamages[1]!).toBeLessThan(hitDamages[0]!);
    expect(d2.sp).toBe(2); // SP gained only once (+1) per move cast
    expect(opp2.comboCount).toBe(2);
  });

  it('auto-summons Garmentmaker near Aglaea on Ultimate if absent and keeps it in place during Supreme Stance', () => {
    // Part A: With Garmentmaker NOT summoned, Ultimate grants Supreme Stance AND auto-summons Garmentmaker near Aglaea (no teleport to enemy).
    const noPuppetState = createInitialGameState(AGLAEA_DEF, DANHENG_DEF, { skipIntro: true });
    noPuppetState.fighters[0].x = toFixed(240);
    noPuppetState.fighters[1].x = toFixed(620);
    noPuppetState.fighters[0].energy = 100;
    const hpNoPuppet = noPuppetState.fighters[1].hp;

    stepSimulation(noPuppetState, [InputBits.ULTIMATE, InputBits.NONE], FIGHTER_ROSTER);
    expect(noPuppetState.fighters[0].enhancedFrames).toBe(600);
    expect(noPuppetState.fighters[0].puppet!.active).toBe(true);
    expect(noPuppetState.fighters[0].puppet!.hp).toBe(500);
    expect(Math.abs(fromFixed(noPuppetState.fighters[0].puppet!.x - noPuppetState.fighters[0].x))).toBeLessThanOrEqual(80);
    for (let i = 0; i < 45; i++) {
      stepSimulation(noPuppetState, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(noPuppetState.fighters[0].puppet!.active).toBe(true);
    expect(Math.abs(fromFixed(noPuppetState.fighters[0].puppet!.x - noPuppetState.fighters[0].x))).toBeLessThanOrEqual(80);
    expect(noPuppetState.fighters[1].hp).toBe(hpNoPuppet);

    // Part B: With Garmentmaker active far from the opponent during Supreme Stance, light_1 triggers in-place coop attack (no teleport).
    const coopState = createInitialGameState(AGLAEA_DEF, DANHENG_DEF, { skipIntro: true });
    const ag = coopState.fighters[0];
    const opp = coopState.fighters[1];
    ag.x = toFixed(220);
    opp.x = toFixed(620);
    ag.enhancedFrames = 600;
    const puppet = ag.puppet!;
    puppet.active = true;
    puppet.hp = 500;
    puppet.maxHp = 500;
    puppet.x = toFixed(180);
    puppet.y = toFixed(14);
    puppet.action = 'idle';
    puppet.actionFrame = 0;

    stepSimulation(coopState, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    expect(ag.currentMove).toBe('light_1');
    expect(puppet.pendingCoopDelay).toBe(5); // 6 set in startMove, decremented by 1 in same tick's stepPuppet
    expect(puppet.x).toBe(toFixed(180)); // Did not teleport on attack start!

    let sawCoop = false;
    for (let i = 0; i < 16; i++) {
      stepSimulation(coopState, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (ag.puppet!.action === 'coop') {
        sawCoop = true;
        expect(Math.abs(fromFixed(ag.puppet!.x - opp.x))).toBeGreaterThan(300);
      }
    }
    expect(sawCoop).toBe(true);
    expect(Math.abs(fromFixed(puppet.x - opp.x))).toBeGreaterThan(300);
  });

  it('triggers Feiying Heavy delayed Sakura detonation ONLY when opponent already carries a Sakura Mark', () => {
    const state = createInitialGameState(FEIYING_DEF, DANHENG_DEF, { skipIntro: true });
    const fy = state.fighters[0];
    const opp = state.fighters[1];
    fy.x = toFixed(360);
    opp.x = toFixed(420);
    const startHp = opp.hp;

    // Part A: Heavy against UNMARKED opponent -> single 86-damage hit + plants persistent mark, NO delayed explosion!
    stepSimulation(state, [InputBits.HEAVY, InputBits.NONE], FIGHTER_ROSTER);
    expect(fy.currentMove).toBe('heavy');
    const detonationsPartA: number[] = [];
    for (let i = 0; i < 85; i++) {
      const evs = stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      for (const e of evs) {
        if (e.type === 'sakura_detonate') detonationsPartA.push(e.damage);
      }
    }
    expect(detonationsPartA).toEqual([]);
    expect(startHp - opp.hp).toBe(86);
    expect(opp.sakuraMarkTimer).toBeGreaterThan(0);
    expect(opp.sakuraMarkOwner).toBe(0);
    expect(opp.sakuraMarkAutoDetonate).toBe(false);

    // Part B: Heavy against ALREADY-MARKED opponent -> deals Heavy hit AND triggers delayed Sakura detonation 2nd hit!
    fy.x = toFixed(360);
    opp.x = toFixed(420);
    opp.action = 'idle';
    opp.stunFrames = 0;
    const hpBeforeMarkedHeavy = opp.hp;

    stepSimulation(state, [InputBits.HEAVY, InputBits.NONE], FIGHTER_ROSTER);
    expect(fy.currentMove).toBe('heavy');
    let sawHeavyHit = false;
    let sawDetonation = false;
    for (let i = 0; i < 65; i++) {
      const evs = stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (evs.some((e) => e.type === 'hit' && e.attacker === 0)) sawHeavyHit = true;
      if (evs.some((e) => e.type === 'sakura_detonate' && e.attacker === 0)) sawDetonation = true;
    }
    expect(sawHeavyHit).toBe(true);
    expect(sawDetonation).toBe(true);
    expect(hpBeforeMarkedHeavy - opp.hp).toBeGreaterThan(86);
    expect(opp.sakuraMarkTimer).toBe(0);
  });

  it('lets the winning fighter finish their current attack before entering the victory pose on KO', () => {
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(440);
    state.fighters[1].x = toFixed(484);
    state.fighters[1].hp = 20;

    stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    expect(state.fighters[0].currentMove).toBe('light_1');

    let koDetected = false;
    for (let i = 0; i < 20; i++) {
      const evs = stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (evs.some((e) => e.type === 'ko')) {
        koDetected = true;
        break;
      }
    }
    expect(koDetected).toBe(true);
    expect(state.phase).toBe('round_over');
    expect(state.fighters[1].action).toBe('ko');
    // Winner MUST still be finishing light_1 instead of snapping directly to victory!
    expect(state.fighters[0].action).toBe('attack');
    expect(state.fighters[0].currentMove).toBe('light_1');

    // Advance through round_over slow-mo until light_1 finishes naturally -> transitions to victory!
    let sawVictoryAfterAttack = false;
    for (let i = 0; i < 160; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (state.fighters[0].action === 'victory') {
        sawVictoryAfterAttack = true;
        break;
      }
    }
    expect(sawVictoryAfterAttack).toBe(true);
    expect(state.fighters[0].currentMove).toBeNull();
  });

  it('scales Firefly Heavy damage from 1x uncharged (112) to 1.5x (168) at 1s and 2x (224) at 2s max charge', () => {
    const measureHeavyDamage = (holdTicks: number) => {
      const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
      state.fighters[0].x = toFixed(360);
      state.fighters[1].x = toFixed(420);
      const startHp = state.fighters[1].hp;

      // Press HEAVY to start move (tick 1, actionFrame = 0)
      stepSimulation(state, [InputBits.HEAVY, InputBits.NONE], FIGHTER_ROSTER);
      // Advance up to holdFrame - 1 (actionFrame = 13) so every tick of holdTicks charges!
      for (let i = 0; i < 13; i++) {
        stepSimulation(state, [holdTicks > 0 ? InputBits.HEAVY : InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      }
      // Hold HEAVY for requested extra charge ticks
      for (let i = 0; i < holdTicks; i++) {
        stepSimulation(state, [InputBits.HEAVY, InputBits.NONE], FIGHTER_ROSTER);
      }
      // Release and let the strike complete
      for (let i = 0; i < 40; i++) {
        stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      }
      return startHp - state.fighters[1].hp;
    };

    const dmgUncharged = measureHeavyDamage(0);
    const dmgHalf = measureHeavyDamage(60);
    const dmgFull = measureHeavyDamage(120);

    expect(dmgUncharged).toBe(112);
    expect(dmgHalf).toBe(168);
    expect(dmgFull).toBe(224);
  });

  it('gives Firefly Skill strong horizontal knockback launch across the arena', () => {
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(320);
    state.fighters[1].x = toFixed(376);
    const startOppX = state.fighters[1].x;

    stepSimulation(state, [InputBits.SKILL, InputBits.NONE], FIGHTER_ROSTER);

    let peakVx = 0;
    let wentAirborne = false;
    for (let i = 0; i < 55; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (state.fighters[1].vx > peakVx) peakVx = state.fighters[1].vx;
      if (!state.fighters[1].grounded) wentAirborne = true;
    }

    expect(wentAirborne).toBe(true);
    expect(peakVx).toBeGreaterThanOrEqual(toFixed(9.5));
    expect(state.fighters[1].x - startOppX).toBeGreaterThan(toFixed(120));
  });

  it('forces uninterruptible knockdown on Weakness Break and grants full toughness + 0.5s invincibility on wakeup', () => {
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(340);
    state.fighters[1].x = toFixed(388);
    state.fighters[1].toughness = 18;

    // Break P2's toughness via Skill.
    stepSimulation(state, [InputBits.SKILL, InputBits.NONE], FIGHTER_ROSTER);
    let broke = false;
    for (let i = 0; i < 30; i++) {
      const evs = stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (evs.some((e) => e.type === 'weakness_break')) {
        broke = true;
        break;
      }
    }
    expect(broke).toBe(true);
    expect(state.fighters[1].action).toBe('knockdown');
    expect(state.fighters[1].toughness).toBe(0);

    // Move P2 back to melee range while forced down: attacks must NOT interrupt or damage P2, and quick-tech (UP/DASH) must NOT wake them up early!
    state.fighters[1].x = state.fighters[0].x + toFixed(42);
    state.fighters[1].y = 0;
    state.fighters[1].vx = 0;
    state.fighters[1].vy = 0;
    state.fighters[1].grounded = true;
    const hpDuringDown = state.fighters[1].hp;
    state.fighters[0].action = 'idle';
    state.fighters[0].y = 0;
    state.fighters[0].vx = 0;
    state.fighters[0].vy = 0;
    state.fighters[0].grounded = true;
    state.fighters[0].currentMove = null;
    state.fighters[0].moveHasConnected = false;
    state.fighters[0].moveHitMask = 0;
    state.hitstopFrames = 0;

    stepSimulation(state, [InputBits.LIGHT, InputBits.UP], FIGHTER_ROSTER);
    for (let i = 0; i < 16; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.DASH], FIGHTER_ROSTER);
    }
    expect(state.fighters[1].hp).toBe(hpDuringDown);
    expect(state.fighters[1].toughness).toBe(0);

    // Wait until P2 rises through wakeup into idle -> full toughness + exact 30f (0.5s) invincibility!
    let sawWakeup = false;
    let recovered = false;
    for (let i = 0; i < 80; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (state.fighters[1].action === 'wakeup') sawWakeup = true;
      if (sawWakeup && state.fighters[1].action === 'idle') {
        recovered = true;
        break;
      }
    }
    expect(sawWakeup).toBe(true);
    expect(recovered).toBe(true);
    expect(state.fighters[1].toughness).toBe(state.fighters[1].maxToughness);
    expect(state.fighters[1].invincibleFrames).toBe(30);

    // Confirm P2 is untargetable during the 0.5s post-wakeup invincibility window.
    state.fighters[0].action = 'idle';
    state.fighters[0].currentMove = null;
    state.fighters[0].moveHasConnected = false;
    state.fighters[0].moveHitMask = 0;
    state.fighters[1].x = state.fighters[0].x + toFixed(42);
    state.hitstopFrames = 0;
    stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    let hitWhileInvincible = false;
    for (let i = 0; i < 12; i++) {
      const evs = stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (evs.some((e) => e.type === 'hit' && e.defender === 1)) {
        hitWhileInvincible = true;
      }
    }
    expect(hitWhileInvincible).toBe(false);

    // Wait until invincibility expires -> P2 becomes hittable again!
    for (let i = 0; i < 30; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    expect(state.fighters[1].invincibleFrames).toBe(0);
    state.fighters[0].action = 'idle';
    state.fighters[0].currentMove = null;
    state.fighters[0].moveHasConnected = false;
    state.fighters[0].moveHitMask = 0;
    state.fighters[1].x = state.fighters[0].x + toFixed(42);
    state.hitstopFrames = 0;
    stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    let hitAfterInvincible = false;
    for (let i = 0; i < 12; i++) {
      const evs = stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (evs.some((e) => e.type === 'hit' && e.defender === 1)) {
        hitAfterInvincible = true;
        break;
      }
    }
    expect(hitAfterInvincible).toBe(true);
  });

  it('uses updated fighter maxHp values and halves defender Ultimate energy gained on unblocked hit', () => {
    expect(FIREFLY_DEF.maxHp).toBe(2500);
    expect(DANHENG_DEF.maxHp).toBe(2500);
    expect(FEIYING_DEF.maxHp).toBe(2000);
    expect(AGLAEA_DEF.maxHp).toBe(1800);

    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(440);
    state.fighters[1].x = toFixed(486);
    state.fighters[0].energy = 0;
    state.fighters[1].energy = 0;

    // Firefly light_1 (energyGainOnHit: 7) unblocked hit on Dan Heng.
    // Expected defender energy = trunc((trunc(7 * 0.7) + 3) / 2) = trunc(7 / 2) = 3.
    stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    let connected = false;
    for (let i = 0; i < 12; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (state.fighters[0].moveHasConnected) {
        connected = true;
        break;
      }
    }
    expect(connected).toBe(true);
    expect(state.fighters[0].energy).toBe(7);
    expect(state.fighters[1].energy).toBe(3);
  });

  it('prevents Firefly and Aglaea from gaining Ultimate energy while enhancedFrames > 0', () => {
    for (const def of [FIREFLY_DEF, AGLAEA_DEF]) {
      const state = createInitialGameState(def, DANHENG_DEF, { skipIntro: true });
      state.fighters[0].x = toFixed(420);
      state.fighters[1].x = toFixed(468);
      state.fighters[0].energy = 0;
      state.fighters[0].enhancedFrames = 300;

      // 1. Landing an attack while enhanced must gain 0 energy.
      stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
      let connected = false;
      for (let i = 0; i < 14; i++) {
        stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
        if (state.fighters[0].moveHasConnected) {
          connected = true;
          break;
        }
      }
      expect(connected).toBe(true);
      expect(state.fighters[0].energy).toBe(0);

      // 2. Taking an unblocked hit while enhanced must gain 0 energy.
      state.fighters[0].action = 'idle';
      state.fighters[0].currentMove = null;
      state.fighters[0].stunFrames = 0;
      state.fighters[1].action = 'idle';
      state.fighters[1].currentMove = null;
      state.fighters[1].stunFrames = 0;
      state.fighters[1].x = state.fighters[0].x + toFixed(46);
      state.hitstopFrames = 0;

      stepSimulation(state, [InputBits.NONE, InputBits.LIGHT], FIGHTER_ROSTER);
      let gotHit = false;
      for (let i = 0; i < 14; i++) {
        const evs = stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
        if (evs.some((e) => e.type === 'hit' && e.defender === 0 && !e.blocked)) {
          gotHit = true;
          break;
        }
      }
      expect(gotHit).toBe(true);
      expect(state.fighters[0].energy).toBe(0);

      // 3. Triggering Perfect Guard while enhanced must gain 0 energy.
      state.fighters[0].action = 'idle';
      state.fighters[0].currentMove = null;
      state.fighters[0].stunFrames = 0;
      state.fighters[0].guardJustPressedFrames = 0;
      state.fighters[1].action = 'idle';
      state.fighters[1].currentMove = null;
      state.fighters[1].stunFrames = 0;
      state.fighters[1].x = state.fighters[0].x + toFixed(46);
      state.hitstopFrames = 0;

      stepSimulation(state, [InputBits.NONE, InputBits.LIGHT], FIGHTER_ROSTER);
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      let parried = false;
      for (let i = 0; i < 6; i++) {
        const evs = stepSimulation(state, [InputBits.DOWN, InputBits.NONE], FIGHTER_ROSTER);
        if (evs.some((e) => e.type === 'perfect_guard' && e.defender === 0)) {
          parried = true;
          break;
        }
      }
      expect(parried).toBe(true);
      expect(state.fighters[0].energy).toBe(0);

      // 4. Once enhancedFrames expires, energy gain resumes normally.
      state.fighters[0].enhancedFrames = 0;
      state.fighters[0].action = 'idle';
      state.fighters[0].currentMove = null;
      state.fighters[0].stunFrames = 0;
      state.fighters[1].action = 'idle';
      state.fighters[1].currentMove = null;
      state.fighters[1].stunFrames = 0;
      state.fighters[1].x = state.fighters[0].x + toFixed(46);
      state.hitstopFrames = 0;

      stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
      let postEnhancedHit = false;
      for (let i = 0; i < 14; i++) {
        stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
        if (state.fighters[0].moveHasConnected) {
          postEnhancedHit = true;
          break;
        }
      }
      expect(postEnhancedHit).toBe(true);
      expect(state.fighters[0].energy).toBeGreaterThan(0);
    }
  });

  it('binds Crouch and Guard on DOWN while DASH exclusively triggers dash (never guards)', () => {
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(420);
    state.fighters[1].x = toFixed(466);

    // Holding DOWN immediately enters bound crouch-guard stance.
    stepSimulation(state, [InputBits.NONE, InputBits.DOWN], FIGHTER_ROSTER);
    expect(state.fighters[1].action).toBe('guard');

    // Hold DOWN past Perfect Guard window and confirm incoming light_1 is blocked.
    for (let i = 0; i < 7; i++) {
      stepSimulation(state, [InputBits.NONE, InputBits.DOWN], FIGHTER_ROSTER);
    }
    stepSimulation(state, [InputBits.LIGHT, InputBits.DOWN], FIGHTER_ROSTER);
    let blocked = false;
    for (let i = 0; i < 14; i++) {
      const evs = stepSimulation(state, [InputBits.NONE, InputBits.DOWN], FIGHTER_ROSTER);
      if (evs.some((e) => e.type === 'hit' && e.defender === 1 && e.blocked)) {
        blocked = true;
        break;
      }
    }
    expect(blocked).toBe(true);

    // Pressing DASH alone (no direction held) executes pure dash_f on the ground and never enters guard!
    const dashState = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    const evsDash = stepSimulation(dashState, [InputBits.DASH, InputBits.NONE], FIGHTER_ROSTER);
    expect(dashState.fighters[0].action).toBe('dash_f');
    expect(dashState.fighters[0].vx).toBeGreaterThan(0);
    expect(evsDash.some((e) => e.type === 'dash' && !e.air)).toBe(true);

    // Pressing DASH alone in mid-air executes pure air-dash!
    for (let f = 0; f < 10; f++) {
      stepSimulation(dashState, [f < 6 ? InputBits.UP : InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }
    dashState.fighters[0].grounded = false;
    dashState.fighters[0].action = 'airborne';
    dashState.fighters[0].airDashesRemaining = 1;
    const evsAirDash = stepSimulation(dashState, [InputBits.DASH, InputBits.NONE], FIGHTER_ROSTER);
    expect(dashState.fighters[0].action).toBe('dash_f');
    expect(evsAirDash.some((e) => e.type === 'dash' && e.air)).toBe(true);
  });

  it('disables pushbox collision during dash so fighters pass cleanly through the opponent', () => {
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(400);
    state.fighters[1].x = toFixed(435);
    state.fighters[0].facing = 1;
    state.fighters[1].facing = -1;

    stepSimulation(state, [InputBits.DASH, InputBits.NONE], FIGHTER_ROSTER);
    expect(state.fighters[0].action).toBe('dash_f');

    for (let f = 0; f < 20; f++) {
      stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    }

    expect(fromFixed(state.fighters[0].x)).toBeGreaterThan(fromFixed(state.fighters[1].x));
  });

  it('deals 4% maxHp bonus damage on Weakness Break regardless of fighter HP pool', () => {
    for (const [def, expectedBonus] of [
      [DANHENG_DEF, 100], // 4% of 2500
      [AGLAEA_DEF, 72],   // 4% of 1800
    ] as const) {
      const state = createInitialGameState(FIREFLY_DEF, def, { skipIntro: true });
      state.fighters[0].x = toFixed(340);
      state.fighters[1].x = toFixed(388);
      state.fighters[1].toughness = 18;

      stepSimulation(state, [InputBits.SKILL, InputBits.NONE], FIGHTER_ROSTER);
      let bonusDamage: number | null = null;
      for (let i = 0; i < 30; i++) {
        const evs = stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
        const brk = evs.find((e) => e.type === 'weakness_break');
        if (brk && brk.type === 'weakness_break') {
          bonusDamage = brk.bonusDamage;
          break;
        }
      }
      expect(bonusDamage).toBe(expectedBonus);
    }
  });

  it('grants invincibility during the 1st keyframe (5 ticks @ 12 FPS) of both ground and air dash', () => {
    const state = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    state.fighters[0].x = toFixed(420);
    state.fighters[1].x = toFixed(466);
    const initialHp = state.fighters[1].hp;

    // P1 starts light_1 (hits around tick 5-6)
    stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
    stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);

    // P2 dashes RIGHT on startup right before impact -> 1st keyframe (5 ticks) is invincible!
    stepSimulation(state, [InputBits.NONE, InputBits.DASH], FIGHTER_ROSTER);
    expect(state.fighters[1].action).toBe('dash_f');
    expect(state.fighters[1].invincibleFrames).toBe(DASH_INVINCIBLE_FRAMES);

    let tookDamage = false;
    for (let i = 0; i < 4; i++) {
      const evs = stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
      if (evs.some((e) => e.type === 'hit' && e.defender === 1)) {
        tookDamage = true;
      }
    }
    expect(tookDamage).toBe(false);
    expect(state.fighters[1].hp).toBe(initialHp);

    // Once dash enters frame 2 (tick 5+), invincibility expires.
    stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    expect(state.fighters[1].invincibleFrames).toBe(0);

    // Air dash frame 1 must also grant DASH_INVINCIBLE_FRAMES.
    const airState = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    airState.fighters[0].grounded = false;
    airState.fighters[0].y = toFixed(80);
    airState.fighters[0].action = 'airborne';
    airState.fighters[0].airDashesRemaining = 1;
    stepSimulation(airState, [InputBits.DASH, InputBits.NONE], FIGHTER_ROSTER);
    expect(airState.fighters[0].action).toBe('dash_f');
    expect(airState.fighters[0].invincibleFrames).toBe(DASH_INVINCIBLE_FRAMES);
  });

  it('gives Aglaea 10% damage reduction on her main body while Garmentmaker is active', () => {
    const measureUnblockedLight = (puppetActive: boolean): number => {
      const state = createInitialGameState(DANHENG_DEF, AGLAEA_DEF, { skipIntro: true });
      state.fighters[0].x = toFixed(420);
      state.fighters[1].x = toFixed(466);
      const puppet = state.fighters[1].puppet!;
      puppet.active = puppetActive;
      puppet.hp = puppetActive ? 500 : 0;
      puppet.maxHp = 500;
      puppet.x = toFixed(560);
      puppet.y = toFixed(16);
      const startHp = state.fighters[1].hp;

      stepSimulation(state, [InputBits.LIGHT, InputBits.NONE], FIGHTER_ROSTER);
      for (let i = 0; i < 14; i++) {
        stepSimulation(state, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
        if (state.fighters[0].moveHasConnected) break;
      }
      return startHp - state.fighters[1].hp;
    };

    const rawDamage = measureUnblockedLight(false);
    const reducedDamage = measureUnblockedLight(true);
    expect(rawDamage).toBeGreaterThan(0);
    expect(reducedDamage).toBe(Math.max(1, Math.trunc((rawDamage * 90) / 100)));
  });

  it('displays the correct TIME OVER and DOUBLE K.O. round-over banner subtitle from pendingRoundWinner', () => {
    const defs = [FIREFLY_DEF, DANHENG_DEF] as const;

    // 1. TIME OVER with P1 higher HP ratio -> P1 wins subtitle
    const p1Win = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    p1Win.roundTimerFrames = 1;
    p1Win.fighters[0].hp = 2000;
    p1Win.fighters[1].hp = 1500;
    stepSimulation(p1Win, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    expect(p1Win.phase).toBe('round_over');
    expect(p1Win.pendingRoundWinner).toBe(0);
    expect(getRoundOverBannerText(p1Win, defs)).toEqual({
      title: 'TIME OVER',
      subtitle: `${FIREFLY_DEF.name} 拿下本回合胜利`,
      color: '#fbbf24',
    });

    // 2. TIME OVER with P2 higher HP ratio -> P2 wins subtitle
    const p2Win = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    p2Win.roundTimerFrames = 1;
    p2Win.fighters[0].hp = 1200;
    p2Win.fighters[1].hp = 1800;
    stepSimulation(p2Win, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    expect(p2Win.phase).toBe('round_over');
    expect(p2Win.pendingRoundWinner).toBe(1);
    expect(getRoundOverBannerText(p2Win, defs)).toEqual({
      title: 'TIME OVER',
      subtitle: `${DANHENG_DEF.name} 拿下本回合胜利`,
      color: '#fbbf24',
    });

    // 3. TIME OVER with equal HP ratio -> DRAW subtitle
    const draw = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    draw.roundTimerFrames = 1;
    draw.fighters[0].hp = 1250;
    draw.fighters[1].hp = 1250;
    stepSimulation(draw, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    expect(draw.phase).toBe('round_over');
    expect(draw.pendingRoundWinner).toBe(-1);
    expect(getRoundOverBannerText(draw, defs)).toEqual({
      title: 'TIME OVER',
      subtitle: '平局 · DRAW',
      color: '#fbbf24',
    });

    // 4. Double K.O. -> K.O.! + DOUBLE K.O. subtitle
    const doubleKo = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, { skipIntro: true });
    doubleKo.fighters[0].hp = 0;
    doubleKo.fighters[1].hp = 0;
    stepSimulation(doubleKo, [InputBits.NONE, InputBits.NONE], FIGHTER_ROSTER);
    expect(doubleKo.phase).toBe('round_over');
    expect(doubleKo.pendingRoundWinner).toBe(-1);
    expect(getRoundOverBannerText(doubleKo, defs)).toEqual({
      title: 'K.O.!',
      subtitle: '双败平局 · DOUBLE K.O.',
      color: '#fb7185',
    });
  });
});
