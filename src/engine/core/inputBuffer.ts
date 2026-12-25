import type { FighterDef, MoveId } from '../types/fighter';
import { type FrameInput, hasInput, InputBits } from '../types/input';
import type { FighterState } from '../types/state';
import {
  DASH_DOUBLE_TAP_WINDOW,
  DOUBLE_TAP_DOWN_WINDOW,
  INPUT_BUFFER_WINDOW,
  INPUT_HISTORY_LENGTH,
  JUMP_BUFFER_FRAMES,
  PERFECT_GUARD_WINDOW,
} from './constants';

export function pushInputHistory(fighter: FighterState, input: FrameInput): void {
  fighter.inputHistory.push(input);
  if (fighter.inputHistory.length > INPUT_HISTORY_LENGTH) {
    fighter.inputHistory.shift();
  }
}

export function getLatestInput(fighter: FighterState): FrameInput {
  return fighter.inputHistory[fighter.inputHistory.length - 1] ?? 0;
}

export function getPrevInput(fighter: FighterState): FrameInput {
  return fighter.inputHistory[fighter.inputHistory.length - 2] ?? 0;
}

export function isJustPressed(fighter: FighterState, bit: number): boolean {
  return hasInput(getLatestInput(fighter), bit) && !hasInput(getPrevInput(fighter), bit);
}

export function isHoldingForward(input: FrameInput, facing: 1 | -1): boolean {
  return facing === 1 ? hasInput(input, InputBits.RIGHT) : hasInput(input, InputBits.LEFT);
}

export function isHoldingBack(input: FrameInput, facing: 1 | -1): boolean {
  return facing === 1 ? hasInput(input, InputBits.LEFT) : hasInput(input, InputBits.RIGHT);
}

function detectDoubleTapBit(fighter: FighterState, bit: number, windowFrames: number): boolean {
  const hist = fighter.inputHistory;
  const len = hist.length;
  if (len < 3) return false;

  const curr = hist[len - 1] ?? 0;
  const prev = hist[len - 2] ?? 0;
  if (!hasInput(curr, bit) || hasInput(prev, bit)) {
    return false;
  }

  const minIdx = Math.max(0, len - 1 - windowFrames);
  let sawRelease = false;
  for (let i = len - 2; i >= minIdx; i--) {
    const sample = hist[i] ?? 0;
    if (!hasInput(sample, bit)) {
      sawRelease = true;
    } else if (sawRelease) {
      return true;
    }
  }
  return false;
}

/**
 * Detects classic fighting-game double-tap dash in world Left (-1) or Right (+1) direction.
 */
export function detectDoubleTapHorizontal(fighter: FighterState): -1 | 0 | 1 {
  if (detectDoubleTapBit(fighter, InputBits.RIGHT, DASH_DOUBLE_TAP_WINDOW)) return 1;
  if (detectDoubleTapBit(fighter, InputBits.LEFT, DASH_DOUBLE_TAP_WINDOW)) return -1;
  return 0;
}

/**
 * Detects double-tap forward/back relative to current facing.
 */
export function detectDoubleTapDash(fighter: FighterState, forward: boolean): boolean {
  const dirBit =
    (forward && fighter.facing === 1) || (!forward && fighter.facing === -1)
      ? InputBits.RIGHT
      : InputBits.LEFT;
  return detectDoubleTapBit(fighter, dirBit, DASH_DOUBLE_TAP_WINDOW);
}

/**
 * Detects double-tap Down to cleanly drop through one-way elevated platforms.
 */
export function detectDoubleTapDown(fighter: FighterState): boolean {
  return detectDoubleTapBit(fighter, InputBits.DOWN, DOUBLE_TAP_DOWN_WINDOW);
}

/**
 * Updates attack, jump, and Perfect Guard input buffers so responsive inputs are never dropped.
 */
export function updateInputBuffers(
  fighter: FighterState,
  def: FighterDef,
  frozen = false,
): void {
  const airborne = !fighter.grounded;

  // Jump input buffer (forgiving landing-jump timing).
  if (isJustPressed(fighter, InputBits.UP)) {
    fighter.jumpBufferFrames = JUMP_BUFFER_FRAMES;
  } else if (!frozen && fighter.jumpBufferFrames > 0) {
    fighter.jumpBufferFrames -= 1;
  }

  // Fresh Crouch/Guard (DOWN) tap window for Perfect Guard parry (Feiying gets 150ms = 9 ticks)!
  if (isJustPressed(fighter, InputBits.DOWN) && fighter.grounded) {
    fighter.guardJustPressedFrames = def.hasIaijutsu ? 9 : PERFECT_GUARD_WINDOW;
  } else if (!frozen && fighter.guardJustPressedFrames > 0) {
    fighter.guardJustPressedFrames -= 1;
  }

  let requested: MoveId | null = null;
  if (fighter.action === 'puppet_hold') {
    // While channeling Garmentmaker, Light/Skill/Directions route to the puppet inside simulation.ts;
    // only Ultimate overrides channeling immediately.
    if (isJustPressed(fighter, InputBits.ULTIMATE)) {
      requested = 'ultimate';
    }
  } else if (isJustPressed(fighter, InputBits.ULTIMATE)) {
    requested = 'ultimate';
  } else if (isJustPressed(fighter, InputBits.SKILL)) {
    requested =
      fighter.enhancedFrames > 0 && def.moves.enhanced_skill ? 'enhanced_skill' : 'skill';
  } else if (isJustPressed(fighter, InputBits.HEAVY)) {
    // Puppet-master fighters handle grounded HEAVY via dual-mode Tap Swap vs Hold Channeling.
    if (airborne) {
      requested = 'air_attack';
    } else if (!def.hasPuppet) {
      requested = 'heavy';
    }
  } else if (isJustPressed(fighter, InputBits.LIGHT)) {
    if (airborne) {
      requested = 'air_attack';
    } else if (fighter.action === 'attack' && fighter.currentMove === 'light_1') {
      requested = 'light_2';
    } else if (
      fighter.action === 'attack' &&
      fighter.currentMove === 'light_2' &&
      def.moves.light_3
    ) {
      requested = 'light_3';
    } else if (
      fighter.comboChainTimer > 0 &&
      fighter.comboChainNext &&
      def.moves[fighter.comboChainNext]
    ) {
      requested = fighter.comboChainNext;
    } else {
      requested = 'light_1';
    }
  }

  if (requested && def.moves[requested]) {
    fighter.bufferedMove = requested;
    fighter.bufferedMoveTimer = INPUT_BUFFER_WINDOW;
  } else if (!frozen && fighter.bufferedMoveTimer > 0) {
    fighter.bufferedMoveTimer -= 1;
    if (fighter.bufferedMoveTimer === 0) {
      fighter.bufferedMove = null;
    }
  }
}

export function consumeBufferedMove(fighter: FighterState): MoveId | null {
  const move = fighter.bufferedMove;
  fighter.bufferedMove = null;
  fighter.bufferedMoveTimer = 0;
  return move;
}
