import { fpAbs, toFixed } from '../math/fixed';
import { type FrameInput, InputBits } from '../types/input';
import type { GameState, PlayerIndex } from '../types/state';

/**
 * Pure deterministic platform-aware fighting AI controller.
 * Uses only GameState + frame hash (zero Math.random) so CPU matches remain 100% replayable.
 */
export function computeCpuInput(state: GameState, player: PlayerIndex): FrameInput {
  if (state.phase !== 'fighting') return InputBits.NONE;

  const me = state.fighters[player];
  const opp = player === 0 ? state.fighters[1] : state.fighters[0];
  const dx = opp.x - me.x;
  const dy = opp.y - me.y;
  const dist = fpAbs(dx);
  const towardBit = dx >= 0 ? InputBits.RIGHT : InputBits.LEFT;

  const roll =
    (((state.frame * 2654435761) ^ (me.x >> 4) ^ (opp.x >> 3) ^ (me.y >> 3) ^ (player * 97)) >>> 0) %
    100;

  // 1. Defensive reaction (and occasional Perfect Guard or Aglaea Weave Swap!) when opponent attacks nearby.
  if (opp.action === 'attack' && dist < toFixed(115) && fpAbs(dy) < toFixed(48) && me.grounded) {
    if (me.puppet?.active && roll < 22 && state.frame % 6 === 0) {
      return InputBits.HEAVY; // Tap Weave Swap dodge!
    }
    if (roll < 58) {
      return InputBits.DOWN;
    }
    if (roll < 72 && me.energy >= 100) {
      return InputBits.ULTIMATE;
    }
  }

  // 2. React to incoming projectile by guarding or jumping onto a platform!
  for (const proj of state.projectiles) {
    if (proj.owner !== player) {
      const pDist = fpAbs(proj.x - me.x);
      const pDy = fpAbs(proj.y - (me.y + toFixed(36)));
      if (pDist < toFixed(115) && pDy < toFixed(46)) {
        return roll < 50 ? InputBits.DOWN : InputBits.UP | towardBit;
      }
    }
  }

  // 3. Vertical platform chase: opponent is on an elevated platform above us!
  if (dy > toFixed(48)) {
    if (me.grounded && state.frame % 14 === 0) {
      return InputBits.UP | towardBit;
    }
    if (!me.grounded && me.vy < toFixed(1.5) && me.airJumpsRemaining > 0 && state.frame % 6 === 0) {
      return InputBits.UP | towardBit;
    }
    return towardBit;
  }

  // 4. Vertical platform drop / dive attack: we are on a platform above the opponent!
  if (dy < toFixed(-48)) {
    if (me.grounded && me.standingPlatformId !== null && dist < toFixed(130) && state.frame % 16 === 0) {
      return InputBits.DOWN | InputBits.DASH; // Drop through platform!
    }
    if (!me.grounded && dist < toFixed(95) && state.frame % 5 === 0) {
      return InputBits.HEAVY; // Aerial dive attack onto opponent below!
    }
    return towardBit;
  }

  // 5. Chain combo follow-up if we just connected!
  if (me.action === 'attack' && me.moveHasConnected) {
    if (me.currentMove === 'light_1' && state.frame % 3 === 0) {
      return InputBits.LIGHT;
    }
    if (me.currentMove === 'light_2' && state.frame % 4 === 0) {
      if (me.energy >= 100) return InputBits.ULTIMATE;
      if (me.sp >= 1) return InputBits.SKILL;
      return InputBits.HEAVY;
    }
    if (me.currentMove === 'heavy' && state.frame % 5 === 0) {
      return InputBits.UP | towardBit; // Jump-cancel pursuit!
    }
  }

  // 6. Airborne dive attack!
  if (!me.grounded && dist < toFixed(95) && state.frame % 5 === 0) {
    return InputBits.HEAVY;
  }

  // 7. Close range offense (< 88px).
  if (me.fighterId === 'march7' && state.frame % 14 === 0) {
    if (
      !me.evernightForm &&
      me.sp >= 2 &&
      (opp.iceMarkTimer > 0 || me.memoria >= 50) &&
      me.formSwitchCooldown === 0
    ) {
      return InputBits.SKILL;
    }
    if (me.evernightForm && me.sp >= 1 && opp.iceMarkTimer > 0) {
      return InputBits.HEAVY; // Summon Memory Jellyfish to detonate 「冰封留影」!
    }
  }

  if (dist < toFixed(88)) {
    if (me.energy >= 100 && roll < 22 && state.frame % 10 === 0) {
      return InputBits.ULTIMATE;
    }
    if (opp.action === 'weakness_broken' && state.frame % 8 === 0) {
      return me.sp >= 1 ? InputBits.SKILL : InputBits.HEAVY;
    }
    if (state.frame % 13 === 0) {
      const skillSpNeed = me.puppet && !me.puppet.active ? 3 : 1;
      if (roll < 42) return InputBits.LIGHT;
      if (roll < 68) return InputBits.HEAVY;
      if (roll < 88 && me.sp >= skillSpNeed) return InputBits.SKILL;
      return InputBits.DOWN;
    }
    return towardBit;
  }

  // 8. Mid range: poke, dash in, hop onto platforms, or fire Skill!
  if (dist < toFixed(175)) {
    const skillSpNeed = me.puppet && !me.puppet.active ? 3 : 1;
    if (state.frame % 17 === 0) {
      if (me.sp >= skillSpNeed && roll < 34) return InputBits.SKILL;
      if (roll < 58) return towardBit | InputBits.DASH;
      if (roll < 78) return InputBits.UP | towardBit;
    }
    return towardBit;
  }

  if (state.frame % 22 === 0 && roll < 52) {
    return towardBit | InputBits.DASH;
  }
  return towardBit;
}
