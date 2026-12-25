import type { FrameInput } from './input';
import type { PlayerIndex } from './state';

/**
 * Wire packet exchanged between peers in online Rollback Netcode.
 * Includes a redundant tail of recent inputs (input redundancy) to absorb UDP/WebRTC packet loss.
 */
export interface InputPacket {
  type: 'input';
  player: PlayerIndex;
  startFrame: number;
  inputs: FrameInput[];
  /** Highest contiguous input frame confirmed from the remote peer (for gap-free dynamic redundancy). */
  ackFrame?: number;
  /** Local frame advantage (currentFrame - nextUnconfirmedRemoteFrame) for GGPO clock-rift sync. */
  advantage?: number;
  /** Optional periodic state hash for desync detection */
  checksumFrame?: number;
  checksum?: number;
}

export interface SyncAckPacket {
  type: 'ack';
  player: PlayerIndex;
  confirmedFrame: number;
}

export type NetPacket = InputPacket | SyncAckPacket;

/**
 * Transport abstraction for online multiplayer.
 * Implementations can plug in WebRTC DataChannel, WebSocket relay, or Local/Mock transports.
 */
export interface INetTransport {
  send(packet: NetPacket): void;
  poll(): NetPacket[];
  close(): void;
}

export interface RollbackConfig {
  /** Number of local input delay frames (0-3 typical). */
  inputDelay: number;
  /** Maximum rollback depth in frames (snapshot ring capacity). */
  maxRollbackFrames: number;
  /** Redundant input frames sent per packet to tolerate packet drops. */
  inputRedundancy: number;
  /** Checksum exchange interval in frames for desync detection. */
  checksumInterval: number;
}

export interface RollbackStats {
  currentFrame: number;
  confirmedFrame: number;
  lastRollbackDepth: number;
  maxObservedRollback: number;
  totalRollbacks: number;
  predictedFrames: number;
  desyncDetected: boolean;
  localChecksum: number;
  /** True when simulation is paused at the rollback window cap waiting for remote packets. */
  stalled?: boolean;
  /** Estimated local clock lead (+) / lag (-) vs remote peer in frames. */
  frameRift?: number;
}
