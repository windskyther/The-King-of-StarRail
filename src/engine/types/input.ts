/**
 * Compact 16-bit per-frame player input bitmask.
 * Tiny wire size (2 bytes/frame) makes online Rollback Netcode bandwidth minimal.
 */
export const InputBits = {
  NONE: 0,
  UP: 1 << 0,
  DOWN: 1 << 1,      // 下蹲 / 格挡 (Crouch & Guard)
  LEFT: 1 << 2,
  RIGHT: 1 << 3,
  LIGHT: 1 << 4,     // 普攻 (Basic Attack — builds SP)
  HEAVY: 1 << 5,     // 重击 (Heavy Attack)
  SKILL: 1 << 6,     // 战技 (HSR Skill — costs 1 SP, high Toughness damage)
  ULTIMATE: 1 << 7,  // 终结技 (Ultimate — costs 100 Energy)
  DASH: 1 << 8,      // 冲刺 (Dedicated Dash — ground & air)
} as const;

export type FrameInput = number;

export function hasInput(mask: FrameInput, bit: number): boolean {
  return (mask & bit) !== 0;
}

/**
 * Tournament-standard SOCD (Simultaneous Opposite Cardinal Directions) cleaner:
 * - Left + Right => Neutral
 * - Up + Down => Up
 */
export function sanitizeInput(raw: FrameInput): FrameInput {
  let mask = raw & 0x01ff;
  if ((mask & InputBits.LEFT) !== 0 && (mask & InputBits.RIGHT) !== 0) {
    mask &= ~(InputBits.LEFT | InputBits.RIGHT);
  }
  if ((mask & InputBits.UP) !== 0 && (mask & InputBits.DOWN) !== 0) {
    mask &= ~InputBits.DOWN;
  }
  return mask;
}
