import { describe, expect, it } from 'vitest';
import { createInitialGameState } from '../src/engine/core/stateFactory';
import { RollbackEngine } from '../src/engine/netcode/rollbackEngine';
import { MockLatencyTransportPair } from '../src/engine/netcode/transport';
import { type FrameInput, InputBits } from '../src/engine/types/input';
import { DANHENG_DEF } from '../src/game/data/danheng';
import { FIREFLY_DEF } from '../src/game/data/firefly';
import { FIGHTER_ROSTER } from '../src/game/data/roster';
import { STAGE_MAP } from '../src/game/data/stages';

function scriptP0Input(frame: number): FrameInput {
  if (frame < 20) return InputBits.RIGHT;
  if (frame === 22) return InputBits.RIGHT | InputBits.DASH; // Forward dash
  if (frame >= 38 && frame <= 44) return InputBits.LIGHT;
  if (frame >= 55 && frame <= 57) return InputBits.SKILL;
  if (frame >= 80 && frame < 105) return InputBits.RIGHT;
  if (frame === 110) return InputBits.HEAVY;
  if (frame === 140) return InputBits.UP | InputBits.RIGHT;
  if (frame === 150) return InputBits.HEAVY; // Aerial dive!
  return InputBits.NONE;
}

function scriptP1Input(frame: number): FrameInput {
  if (frame < 24) return InputBits.LEFT;
  if (frame >= 35 && frame <= 46) return InputBits.DOWN;
  if (frame === 62) return InputBits.SKILL; // Wind Blade projectile!
  if (frame >= 90 && frame <= 105) return InputBits.LEFT;
  if (frame === 115) return InputBits.LIGHT;
  if (frame === 130) return InputBits.HEAVY;
  return InputBits.NONE;
}

describe('GGPO-style Rollback Netcode Engine', () => {
  it('rolls back mispredicted remote frames and converges to exact clean-run checksum', () => {
    const initial = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, {
      seed: 0x13572468,
      skipIntro: true,
    });

    const cleanEngine = new RollbackEngine(initial, FIGHTER_ROSTER, { stages: STAGE_MAP });
    const peerEngine = new RollbackEngine(initial, FIGHTER_ROSTER, {
      stages: STAGE_MAP,
      localPlayer: 0,
      config: { inputDelay: 0, maxRollbackFrames: 24 },
    });

    // Advance 60 frames: cleanEngine sees true P1 inputs immediately,
    // while peerEngine predicts P1 = NONE until delayed delivery 6 frames later.
    const delay = 6;
    for (let f = 0; f < 70; f++) {
      const i0 = scriptP0Input(f);
      const i1 = scriptP1Input(f);
      cleanEngine.advanceLocal(i0, i1);

      if (f >= delay) {
        peerEngine.receiveRemoteInput(1, f - delay, scriptP1Input(f - delay));
      }
      peerEngine.advanceNetworked(i0);
    }

    // Flush the last `delay` frames of remote inputs.
    for (let f = 70 - delay; f < 70; f++) {
      peerEngine.receiveRemoteInput(1, f, scriptP1Input(f));
    }

    expect(peerEngine.getStats().totalRollbacks).toBeGreaterThan(0);
    expect(peerEngine.getChecksum()).toBe(cleanEngine.getChecksum());
  });

  it('keeps two independent peers 100% in sync across 5-frame network latency', () => {
    const initial = createInitialGameState(FIREFLY_DEF, DANHENG_DEF, {
      seed: 0x2468ace0,
      skipIntro: true,
    });

    const latency = 5;
    const transport = new MockLatencyTransportPair(latency);

    const authoritative = new RollbackEngine(initial, FIGHTER_ROSTER, { stages: STAGE_MAP });
    const peerA = new RollbackEngine(initial, FIGHTER_ROSTER, {
      stages: STAGE_MAP,
      localPlayer: 0,
      transport: transport.endpointA,
      config: { inputDelay: 0, maxRollbackFrames: 20, inputRedundancy: 10, checksumInterval: 20 },
    });
    const peerB = new RollbackEngine(initial, FIGHTER_ROSTER, {
      stages: STAGE_MAP,
      localPlayer: 1,
      transport: transport.endpointB,
      config: { inputDelay: 0, maxRollbackFrames: 20, inputRedundancy: 10, checksumInterval: 20 },
    });

    const totalFrames = 200;
    for (let f = 0; f < totalFrames; f++) {
      const i0 = scriptP0Input(f);
      const i1 = scriptP1Input(f);

      authoritative.advanceLocal(i0, i1);

      transport.stepClock();
      peerA.advanceNetworked(i0);
      peerB.advanceNetworked(i1);
    }

    // Let in-flight packets arrive after the final simulated frame.
    for (let i = 0; i <= latency + 2; i++) {
      transport.stepClock();
      peerA.pollTransport();
      peerB.pollTransport();
    }

    const statsA = peerA.getStats();
    const statsB = peerB.getStats();

    expect(statsA.totalRollbacks).toBeGreaterThan(0);
    expect(statsB.totalRollbacks).toBeGreaterThan(0);
    expect(statsA.desyncDetected).toBe(false);
    expect(statsB.desyncDetected).toBe(false);
    expect(peerA.getChecksum()).toBe(authoritative.getChecksum());
    expect(peerB.getChecksum()).toBe(authoritative.getChecksum());
  });
});
