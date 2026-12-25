import { cloneGameState, hashGameState } from '../core/stateFactory';
import { stepSimulation } from '../core/simulation';
import type { FighterDef } from '../types/fighter';
import { type FrameInput, InputBits, sanitizeInput } from '../types/input';
import type {
  INetTransport,
  InputPacket,
  RollbackConfig,
  RollbackStats,
} from '../types/netcode';
import type { StageDef } from '../types/stage';
import type { GameState, PlayerIndex, SimEvent } from '../types/state';

export const DEFAULT_ROLLBACK_CONFIG: RollbackConfig = {
  inputDelay: 0,
  maxRollbackFrames: 16,
  inputRedundancy: 8,
  checksumInterval: 30,
};

interface FrameInputRecord {
  p0: FrameInput;
  p1: FrameInput;
}

/**
 * GGPO-style Rollback Netcode Engine wrapping the pure deterministic simulation.
 *
 * Frame indexing convention:
 * - Initial state has `state.frame === 0`.
 * - Snapshot `snapshots.get(f)` stores the exact GameState BEFORE stepping frame `f`.
 * - Stepping frame `f` applies inputs indexed at `f` and produces `state.frame === f + 1`.
 */
export class RollbackEngine {
  private state: GameState;
  private readonly roster: Record<string, FighterDef>;
  private readonly stages?: Record<string, StageDef>;
  private readonly config: RollbackConfig;

  /** Snapshot stored BEFORE simulating frame f (so snapshot[f].frame === f). */
  private readonly snapshots = new Map<number, GameState>();
  /** Actual inputs used when frame f was last simulated. */
  private readonly simulatedInputs = new Map<number, FrameInputRecord>();
  /** Confirmed inputs per player keyed by input frame f. */
  private readonly confirmedInputs: [Map<number, FrameInput>, Map<number, FrameInput>] = [
    new Map(),
    new Map(),
  ];
  /** Highest contiguous confirmed input frame per player (-1 = none yet). */
  private readonly highestConfirmed: [number, number] = [-1, -1];
  /** Periodic checksums recorded per state.frame for desync verification. */
  private readonly localChecksums = new Map<number, number>();

  private lastRollbackDepth = 0;
  private maxObservedRollback = 0;
  private totalRollbacks = 0;
  private desyncDetected = false;
  private remoteAckedFrame = -1;
  private remoteAdvantage = 0;
  private lastChecksumSentBucket = 0;
  private stalled = false;

  private readonly localPlayer: PlayerIndex | null;
  private readonly transport: INetTransport | null;

  constructor(
    initialState: GameState,
    roster: Record<string, FighterDef>,
    options?: {
      stages?: Record<string, StageDef>;
      config?: Partial<RollbackConfig>;
      localPlayer?: PlayerIndex | null;
      transport?: INetTransport | null;
    },
  ) {
    this.state = cloneGameState(initialState);
    this.roster = roster;
    this.stages = options?.stages;
    this.config = { ...DEFAULT_ROLLBACK_CONFIG, ...options?.config };
    this.localPlayer = options?.localPlayer ?? null;
    this.transport = options?.transport ?? null;

    this.snapshots.set(this.state.frame, cloneGameState(this.state));
    this.localChecksums.set(this.state.frame, hashGameState(this.state));
  }

  getState(): Readonly<GameState> {
    return this.state;
  }

  getChecksum(): number {
    return hashGameState(this.state);
  }

  getStats(): RollbackStats {
    const confirmedFrame = Math.min(this.highestConfirmed[0], this.highestConfirmed[1]);
    return {
      currentFrame: this.state.frame,
      confirmedFrame,
      lastRollbackDepth: this.lastRollbackDepth,
      maxObservedRollback: this.maxObservedRollback,
      totalRollbacks: this.totalRollbacks,
      predictedFrames: Math.max(0, this.state.frame - 1 - confirmedFrame),
      desyncDetected: this.desyncDetected,
      localChecksum: this.localChecksums.get(this.state.frame) ?? hashGameState(this.state),
      stalled: this.stalled,
      frameRift: this.getFrameRift(),
    };
  }

  isStalled(): boolean {
    return this.stalled;
  }

  /**
   * Estimated clock/frame lead (+) or lag (-) relative to the remote peer,
   * cancelling out symmetric network RTT via `(localAdvantage - remoteAdvantage) / 2`.
   */
  getFrameRift(): number {
    if (this.localPlayer === null) return 0;
    const remotePlayer: PlayerIndex = this.localPlayer === 0 ? 1 : 0;
    if (this.highestConfirmed[remotePlayer] < 0) return 0;
    const localAdv = this.state.frame - (this.highestConfirmed[remotePlayer] + 1);
    return (localAdv - this.remoteAdvantage) * 0.5;
  }

  /**
   * Local 2P / offline tick where both inputs are immediately known and authoritative.
   */
  advanceLocal(p0Input: FrameInput, p1Input: FrameInput): SimEvent[] {
    const f = this.state.frame;
    const s0 = sanitizeInput(p0Input);
    const s1 = sanitizeInput(p1Input);

    this.confirmedInputs[0].set(f, s0);
    this.confirmedInputs[1].set(f, s1);
    this.updateHighestConfirmed(0);
    this.updateHighestConfirmed(1);

    return this.simulateSingleFrame(f, s0, s1);
  }

  /**
   * Networked rollback tick for a peer owning `localPlayer`.
   * 1. Polls incoming packets from transport and rolls back if any remote prediction was wrong.
   * 2. Records local input at `currentFrame + inputDelay` and transmits redundant input packet.
   * 3. Predicts remote input if not yet arrived and advances 1 frame immediately (zero stutter!).
   */
  advanceNetworked(localRawInput: FrameInput): SimEvent[] {
    if (this.localPlayer === null) {
      throw new Error('advanceNetworked requires localPlayer to be set (0 or 1).');
    }

    const remotePlayer: PlayerIndex = this.localPlayer === 0 ? 1 : 0;

    // 1. Receive any arrived remote packets first (this may also clear a previous stall).
    this.pollTransport();

    const f = this.state.frame;
    const unconfirmedRemote = f - (this.highestConfirmed[remotePlayer] + 1);
    const maxPredict = Math.max(2, this.config.maxRollbackFrames - 2);
    if (this.transport && unconfirmedRemote >= maxPredict) {
      // Never step past the rollback snapshot window (which would cause irreversible desync);
      // re-broadcast unacknowledged local inputs as keepalive and wait for remote peer.
      this.stalled = true;
      this.sendRedundantInputs(this.highestConfirmed[this.localPlayer], remotePlayer);
      return [];
    }
    this.stalled = false;

    // 2. Record local input with configured local input delay.
    const targetFrame = f + this.config.inputDelay;
    const sanitized = sanitizeInput(localRawInput);
    // Fill any initial delay frames with NONE if not yet set.
    for (let d = 0; d < this.config.inputDelay; d++) {
      if (!this.confirmedInputs[this.localPlayer].has(d)) {
        this.confirmedInputs[this.localPlayer].set(d, InputBits.NONE);
      }
    }
    this.confirmedInputs[this.localPlayer].set(targetFrame, sanitized);
    this.updateHighestConfirmed(this.localPlayer);

    // 3. Send redundant local input packet (+ dynamic unacked tail, frame advantage, & checksum).
    this.sendRedundantInputs(targetFrame, remotePlayer);

    // 4. Resolve inputs for current frame f (predicting remote if unconfirmed).
    const p0Input =
      this.localPlayer === 0
        ? (this.confirmedInputs[0].get(f) ?? InputBits.NONE)
        : this.getOrPredictInput(remotePlayer, f);
    const p1Input =
      this.localPlayer === 1
        ? (this.confirmedInputs[1].get(f) ?? InputBits.NONE)
        : this.getOrPredictInput(remotePlayer, f);

    return this.simulateSingleFrame(f, p0Input, p1Input);
  }

  /**
   * Manually inject a confirmed remote input (also usable directly by tests or custom transports).
   * Returns true if this caused a rollback & resimulation.
   */
  receiveRemoteInput(player: PlayerIndex, frame: number, rawInput: FrameInput): boolean {
    const clean = sanitizeInput(rawInput);
    const existing = this.confirmedInputs[player].get(frame);
    if (existing === clean) {
      return false;
    }

    this.confirmedInputs[player].set(frame, clean);
    this.updateHighestConfirmed(player);

    // If this frame was already simulated with a different predicted input, roll back!
    const used = this.simulatedInputs.get(frame);
    if (used && frame < this.state.frame) {
      const prevUsed = player === 0 ? used.p0 : used.p1;
      if (prevUsed !== clean) {
        return this.rollbackAndResimulate(frame);
      }
    }
    return false;
  }

  /** Poll all queued packets from transport and trigger a single earliest rollback if needed. */
  pollTransport(): boolean {
    if (!this.transport) return false;
    const packets = this.transport.poll();
    if (packets.length === 0) return false;

    let earliestMispredict = Number.POSITIVE_INFINITY;

    for (const pkt of packets) {
      if (pkt.type === 'ack') {
        if (pkt.confirmedFrame > this.remoteAckedFrame) {
          this.remoteAckedFrame = pkt.confirmedFrame;
        }
        continue;
      }
      if (pkt.type !== 'input') continue;

      if (pkt.ackFrame !== undefined && pkt.ackFrame > this.remoteAckedFrame) {
        this.remoteAckedFrame = pkt.ackFrame;
      }
      if (pkt.advantage !== undefined && Number.isFinite(pkt.advantage)) {
        this.remoteAdvantage = pkt.advantage;
      }

      if (pkt.checksumFrame !== undefined && pkt.checksum !== undefined) {
        const localChk = this.localChecksums.get(pkt.checksumFrame);
        if (localChk !== undefined && localChk !== pkt.checksum) {
          this.desyncDetected = true;
        }
      }

      for (let i = 0; i < pkt.inputs.length; i++) {
        const frame = pkt.startFrame + i;
        const clean = sanitizeInput(pkt.inputs[i] ?? 0);
        if (this.confirmedInputs[pkt.player].has(frame)) continue;

        this.confirmedInputs[pkt.player].set(frame, clean);
        const used = this.simulatedInputs.get(frame);
        if (used && frame < this.state.frame) {
          const prevUsed = pkt.player === 0 ? used.p0 : used.p1;
          if (prevUsed !== clean && frame < earliestMispredict) {
            earliestMispredict = frame;
          }
        }
      }

      this.updateHighestConfirmed(pkt.player);
    }

    if (earliestMispredict < this.state.frame) {
      return this.rollbackAndResimulate(earliestMispredict);
    }
    return false;
  }

  private sendRedundantInputs(targetFrame: number, remotePlayer: PlayerIndex): void {
    if (!this.transport || this.localPlayer === null || targetFrame < 0) return;

    const minByRedundancy = Math.max(0, targetFrame - this.config.inputRedundancy + 1);
    const minByUnacked = Math.max(0, this.remoteAckedFrame + 1);
    const maxPacketSpan = Math.max(this.config.inputRedundancy, this.config.maxRollbackFrames + 8);
    const minAllowed = Math.max(0, targetFrame - maxPacketSpan + 1);
    const startFrame = Math.max(minAllowed, Math.min(minByRedundancy, minByUnacked));

    const inputs: FrameInput[] = [];
    for (let i = startFrame; i <= targetFrame; i++) {
      inputs.push(this.confirmedInputs[this.localPlayer].get(i) ?? InputBits.NONE);
    }

    const packet: InputPacket = {
      type: 'input',
      player: this.localPlayer,
      startFrame,
      inputs,
      ackFrame: this.highestConfirmed[remotePlayer],
      advantage: this.state.frame - (this.highestConfirmed[remotePlayer] + 1),
    };

    const confirmedAll = Math.min(this.highestConfirmed[0], this.highestConfirmed[1]);
    const interval = Math.max(1, this.config.checksumInterval);
    const chkBucket = Math.floor(confirmedAll / interval) * interval;
    if (chkBucket > 0 && chkBucket > this.lastChecksumSentBucket) {
      const chkFrame = chkBucket + 1;
      const chk = this.localChecksums.get(chkFrame);
      if (chk !== undefined) {
        packet.checksumFrame = chkFrame;
        packet.checksum = chk;
        this.lastChecksumSentBucket = chkBucket;
      }
    }

    this.transport.send(packet);
  }

  private getOrPredictInput(player: PlayerIndex, frame: number): FrameInput {
    const confirmed = this.confirmedInputs[player].get(frame);
    if (confirmed !== undefined) return confirmed;

    // Standard GGPO prediction: repeat last confirmed input (hold direction/button continuity).
    const lastFrame = this.highestConfirmed[player];
    if (lastFrame >= 0) {
      return this.confirmedInputs[player].get(lastFrame) ?? InputBits.NONE;
    }
    return InputBits.NONE;
  }

  private simulateSingleFrame(
    frame: number,
    p0Input: FrameInput,
    p1Input: FrameInput,
  ): SimEvent[] {
    this.simulatedInputs.set(frame, { p0: p0Input, p1: p1Input });
    const events = stepSimulation(this.state, [p0Input, p1Input], this.roster, this.stages);

    this.snapshots.set(this.state.frame, cloneGameState(this.state));
    this.localChecksums.set(this.state.frame, hashGameState(this.state));
    this.pruneHistory();

    return events;
  }

  private rollbackAndResimulate(fromFrame: number): boolean {
    const tipFrame = this.state.frame;
    const minAvailable = tipFrame - this.config.maxRollbackFrames;
    const targetFrame = Math.max(fromFrame, minAvailable);
    const snap = this.snapshots.get(targetFrame);

    if (!snap) {
      return false;
    }

    const depth = tipFrame - targetFrame;
    this.lastRollbackDepth = depth;
    if (depth > this.maxObservedRollback) {
      this.maxObservedRollback = depth;
    }
    this.totalRollbacks += 1;

    // Restore snapshot at targetFrame and silently re-simulate up to tipFrame.
    this.state = cloneGameState(snap);

    for (let f = targetFrame; f < tipFrame; f++) {
      const p0 = this.getOrPredictInput(0, f);
      const p1 = this.getOrPredictInput(1, f);
      this.simulatedInputs.set(f, { p0, p1 });
      stepSimulation(this.state, [p0, p1], this.roster, this.stages);
      this.snapshots.set(this.state.frame, cloneGameState(this.state));
      this.localChecksums.set(this.state.frame, hashGameState(this.state));
    }

    return true;
  }

  private updateHighestConfirmed(player: PlayerIndex): void {
    let next = this.highestConfirmed[player] + 1;
    while (this.confirmedInputs[player].has(next)) {
      this.highestConfirmed[player] = next;
      next += 1;
    }
  }

  private pruneHistory(): void {
    const keepAfter = this.state.frame - this.config.maxRollbackFrames - 4;
    if (keepAfter <= 0) return;

    for (const key of this.snapshots.keys()) {
      if (key < keepAfter) this.snapshots.delete(key);
    }
    for (const key of this.simulatedInputs.keys()) {
      if (key < keepAfter) this.simulatedInputs.delete(key);
    }
    // Keep slightly longer checksum & confirmed-input window for delayed packets/checks.
    const chkKeepAfter = this.state.frame - this.config.maxRollbackFrames - 64;
    for (const key of this.localChecksums.keys()) {
      if (key < chkKeepAfter) this.localChecksums.delete(key);
    }
    for (const map of this.confirmedInputs) {
      for (const key of map.keys()) {
        if (key < chkKeepAfter) map.delete(key);
      }
    }
  }
}
