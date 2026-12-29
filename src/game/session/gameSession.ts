import { computeCpuInput } from '@engine/ai/cpuController';
import { FIXED_DT_MS } from '@engine/core/constants';
import { createInitialGameState } from '@engine/core/stateFactory';
import { ReplayRecorder } from '@engine/netcode/replay';
import { RollbackEngine } from '@engine/netcode/rollbackEngine';
import { MockLatencyTransportPair } from '@engine/netcode/transport';
import type { FrameInput } from '@engine/types/input';
import type { INetTransport, RollbackStats } from '@engine/types/netcode';
import type { GameState, PlayerIndex, SimEvent } from '@engine/types/state';
import { FIGHTER_ROSTER, getFighterDef } from '@game/data/roster';
import { getStageDef, STAGE_MAP } from '@game/data/stages';

export type PlayMode = '2p' | 'cpu' | 'training' | 'online';

export interface OnlineStartOptions {
  localPlayer: PlayerIndex;
  p1Id: string;
  p2Id: string;
  stageId: string;
  seed: number;
  transport: INetTransport;
  inputDelay?: number;
}

export interface SessionOptions {
  p1Id: string;
  p2Id: string;
  stageId?: string;
  mode: PlayMode;
  rollbackSimLatencyFrames?: number;
  seed?: number;
}

/**
 * Coordinates the fixed-timestep 60 FPS accumulator loop, input providers,
 * stage platforms, RollbackEngine (both offline and simulated-network rollback), and events.
 */
export class GameSession {
  private mode: PlayMode;
  private p1Id: string;
  private p2Id: string;
  private stageId: string;
  private seed: number;
  private rollbackSimLatency: number;

  private engine!: RollbackEngine;
  private peerEngine: RollbackEngine | null = null;
  private mockTransport: MockLatencyTransportPair | null = null;
  private onlineTransport: INetTransport | null = null;
  private onlineLocalPlayer: PlayerIndex = 0;
  private onlineInputDelay = 1;
  private onlineRiftCooldown = 0;
  private recorder!: ReplayRecorder;

  private accumulatorMs = 0;
  private lastEvents: SimEvent[] = [];

  constructor(options: SessionOptions) {
    this.p1Id = options.p1Id;
    this.p2Id = options.p2Id;
    this.stageId = options.stageId ?? 'penacony';
    this.mode = options.mode;
    this.seed = options.seed ?? 0x57a44a11;
    this.rollbackSimLatency = options.rollbackSimLatencyFrames ?? 0;
    this.reset();
  }

  getMode(): PlayMode {
    return this.mode;
  }

  getP1Id(): string {
    return this.p1Id;
  }

  getP2Id(): string {
    return this.p2Id;
  }

  getStageId(): string {
    return this.stageId;
  }

  getRollbackSimLatency(): number {
    return this.rollbackSimLatency;
  }

  setMode(mode: PlayMode): void {
    this.mode = mode;
    if (mode !== 'online') {
      this.onlineTransport = null;
    }
    this.reset();
  }

  getOnlineLocalPlayer(): PlayerIndex | null {
    return this.mode === 'online' ? this.onlineLocalPlayer : null;
  }

  startOnlineMatch(options: OnlineStartOptions): void {
    this.mode = 'online';
    this.rollbackSimLatency = 0;
    this.p1Id = options.p1Id;
    this.p2Id = options.p2Id;
    this.stageId = options.stageId;
    this.seed = options.seed;
    this.onlineLocalPlayer = options.localPlayer;
    this.onlineTransport = options.transport;
    this.onlineInputDelay = Math.max(0, Math.min(6, options.inputDelay ?? 1));
    this.reset();
  }

  setOnlineInputDelay(frames: number): void {
    this.onlineInputDelay = Math.max(0, Math.min(6, frames));
  }

  getOnlineInputDelay(): number {
    return this.onlineInputDelay;
  }

  isOnlineStalled(): boolean {
    return this.mode === 'online' && this.engine.isStalled();
  }

  restartOnlineMatch(seed: number): void {
    if (this.mode !== 'online' || !this.onlineTransport) return;
    this.seed = seed;
    // Drain stale queued packets from the previous round before creating the new engine.
    this.onlineTransport.poll();
    this.reset();
  }

  leaveOnlineMatch(fallbackMode: PlayMode = '2p'): void {
    this.onlineTransport = null;
    this.mode = fallbackMode;
    this.reset();
  }

  setFighters(p1Id: string, p2Id: string): void {
    this.p1Id = p1Id;
    this.p2Id = p2Id;
    this.reset();
  }

  setStage(stageId: string): void {
    this.stageId = stageId;
    this.reset();
  }

  setRollbackSimLatency(frames: number): void {
    this.rollbackSimLatency = Math.max(0, frames);
    this.reset();
  }

  reset(): void {
    const p1Def = getFighterDef(this.p1Id);
    const p2Def = getFighterDef(this.p2Id);
    const initial = createInitialGameState(p1Def, p2Def, {
      seed: this.seed,
      stageId: this.stageId,
      stage: getStageDef(this.stageId),
      trainingMode: this.mode === 'training',
      skipIntro: this.mode === 'training',
    });

    this.recorder = new ReplayRecorder(this.seed, this.p1Id, this.p2Id);
    this.accumulatorMs = 0;
    this.onlineRiftCooldown = 0;
    this.lastEvents = [];

    if (this.mode === 'online' && this.onlineTransport) {
      this.mockTransport = null;
      this.peerEngine = null;
      this.engine = new RollbackEngine(initial, FIGHTER_ROSTER, {
        stages: STAGE_MAP,
        localPlayer: this.onlineLocalPlayer,
        transport: this.onlineTransport,
        config: {
          inputDelay: this.onlineInputDelay,
          maxRollbackFrames: 30,
          inputRedundancy: 12,
        },
      });
    } else if (this.rollbackSimLatency > 0) {
      this.mockTransport = new MockLatencyTransportPair(this.rollbackSimLatency);
      this.engine = new RollbackEngine(initial, FIGHTER_ROSTER, {
        stages: STAGE_MAP,
        localPlayer: 0,
        transport: this.mockTransport.endpointA,
        config: { inputDelay: 0, maxRollbackFrames: 20, inputRedundancy: 10 },
      });
      this.peerEngine = new RollbackEngine(initial, FIGHTER_ROSTER, {
        stages: STAGE_MAP,
        localPlayer: 1,
        transport: this.mockTransport.endpointB,
        config: { inputDelay: 0, maxRollbackFrames: 20, inputRedundancy: 10 },
      });
    } else {
      this.mockTransport = null;
      this.peerEngine = null;
      this.engine = new RollbackEngine(initial, FIGHTER_ROSTER, {
        stages: STAGE_MAP,
      });
    }
  }

  getState(): Readonly<GameState> {
    return this.engine.getState();
  }

  getRollbackStats(): RollbackStats {
    return this.engine.getStats();
  }

  getPeerChecksum(): number | null {
    return this.peerEngine ? this.peerEngine.getChecksum() : null;
  }

  getReplayData() {
    return this.recorder.export();
  }

  update(
    deltaMs: number,
    sampleP1: () => FrameInput,
    sampleP2: () => FrameInput,
    onEvents?: (events: SimEvent[]) => void,
  ): number {
    const clampedDelta = Math.min(deltaMs, FIXED_DT_MS * 4);
    this.accumulatorMs += clampedDelta;
    let steps = 0;

    while (this.accumulatorMs >= FIXED_DT_MS) {
      this.accumulatorMs -= FIXED_DT_MS;
      let events: SimEvent[];

      if (this.mode === 'online' && this.onlineTransport) {
        // Gentle GGPO clock-rift equalization: if our simulation clock leads the remote peer
        // by >= 1.5 frames, yield 1 tick periodically so both peers converge smoothly to 0 rift.
        const rift = this.engine.getFrameRift();
        if (this.onlineRiftCooldown > 0) {
          this.onlineRiftCooldown -= 1;
        } else if (rift >= 1.5) {
          this.onlineRiftCooldown = rift >= 4 ? 5 : 12;
          this.engine.pollTransport();
          continue;
        }

        const localInput = this.onlineLocalPlayer === 0 ? sampleP1() : sampleP2();
        events = this.engine.advanceNetworked(localInput);
        if (this.engine.isStalled()) {
          // Discard accumulated wall-clock backlog while waiting for the remote peer.
          this.accumulatorMs = 0;
          break;
        }
      } else {
        const p1Input = sampleP1();
        const p2Input =
          this.mode === 'cpu'
            ? computeCpuInput(this.engine.getState() as GameState, 1, getStageDef(this.stageId))
            : sampleP2();

        this.recorder.recordFrame(p1Input, p2Input);

        if (this.mockTransport && this.peerEngine) {
          this.mockTransport.stepClock();
          events = this.engine.advanceNetworked(p1Input);
          this.peerEngine.advanceNetworked(p2Input);
        } else {
          events = this.engine.advanceLocal(p1Input, p2Input);
        }
      }

      this.lastEvents = events;
      if (onEvents && events.length > 0) {
        onEvents(events);
      }
      steps += 1;
    }

    return steps;
  }

  getLastEvents(): readonly SimEvent[] {
    return this.lastEvents;
  }
}
