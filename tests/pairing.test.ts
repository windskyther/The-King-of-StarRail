import { describe, expect, it } from 'vitest';

import { FIXED_DT_MS } from '../src/engine/core/constants';
import {
  decodePairingCode,
  encodePairingCode,
  generateRoomCode,
  isShortRoomCode,
  normalizeRoomCode,
  type PairingPayload,
} from '../src/engine/netcode/pairingCode';
import {
  CallbackRelayTransport,
  MockLatencyTransportPair,
} from '../src/engine/netcode/transport';
import { normalizeSignalingServerUrl } from '../src/game/net/onlinePeer';
import { InputBits } from '../src/engine/types/input';
import type { INetTransport, NetPacket } from '../src/engine/types/netcode';
import { GameSession } from '../src/game/session/gameSession';

describe('pairingCode codec', () => {
  it('generates valid 6-character unambiguous room codes', () => {
    for (let i = 0; i < 20; i++) {
      const code = generateRoomCode();
      expect(code).toHaveLength(6);
      expect(isShortRoomCode(code)).toBe(true);
      expect(code).not.toMatch(/[01IO]/);
    }
    expect(normalizeRoomCode(' ab-c2_34x ')).toBe('ABC234');
    expect(isShortRoomCode('ABC234')).toBe(true);
    expect(isShortRoomCode('KSR1:z:abc')).toBe(false);
  });

  it('round-trips offer/answer payloads, tolerates chat wrappers, and sanitizes roomCode', async () => {
    const offer: PairingPayload = {
      v: 1,
      t: 'offer',
      s: 'v=0\r\no=- 123456 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\n'.repeat(4),
      m: {
        fighterId: 'feiying',
        stageId: 'penacony',
        seed: 0x12345678,
        roomCode: 'AB3K7P',
      },
    };
    const encoded = await encodePairingCode(offer);
    expect(encoded.startsWith('KSR1:')).toBe(true);
    const decoded = await decodePairingCode(
      `来打一把星铁格斗！邀请码："${encoded.slice(0, 20)}\n${encoded.slice(20)}"`,
    );
    expect(decoded).toEqual(offer);

    const untrusted: PairingPayload = {
      v: 1,
      t: 'answer',
      s: 'v=0\r\no=- 654321 2 IN IP4 127.0.0.1\r\ns=-\r\n',
      m: {
        fighterId: 'firefly',
        roomCode: '<img src=x onerror=1>',
      },
    };
    const ansEncoded = await encodePairingCode(untrusted);
    const ansDecoded = await decodePairingCode(ansEncoded);
    expect(ansDecoded.m.roomCode).toBe('IMGSRC');
  });

  it('rejects malformed or corrupted pairing codes', async () => {
    await expect(decodePairingCode('HELLO')).rejects.toThrow(/KSR1:/);
    await expect(decodePairingCode('KSR1:x:AAAA')).rejects.toThrow(/格式/);
    await expect(decodePairingCode('KSR1:r:!!!')).rejects.toThrow(/Base64/);
    await expect(decodePairingCode('KSR1:r:e30')).rejects.toThrow(/数据结构/);
  });

  it('compresses and decompresses realistic large WebRTC SDPs (>4 KB) without stream deadlock', async () => {
    const candidateLines = Array.from({ length: 48 }, (_, i) =>
      `a=candidate:${100000 + i} 1 udp ${2122260223 - i} 192.168.1.${(i % 250) + 1} ${50000 + i} typ host generation 0 ufrag abcd${i} network-id ${(i % 4) + 1} network-cost 10`,
    ).join('\r\n');
    const largeSdp = [
      'v=0',
      'o=- 8149283749182734 2 IN IP4 127.0.0.1',
      's=-',
      't=0 0',
      'a=group:BUNDLE 0',
      'a=extmap-allow-mixed',
      'a=msid-semantic: WMS',
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
      'c=IN IP4 0.0.0.0',
      'a=ice-ufrag:ksr1testufrag',
      'a=ice-pwd:ksr1testpassword0123456789abcdef',
      'a=ice-options:trickle',
      'a=fingerprint:sha-256 AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99',
      'a=setup:actpass',
      'a=mid:0',
      'a=sctp-port:5000',
      'a=max-message-size:262144',
      candidateLines,
      '',
    ].join('\r\n');

    expect(largeSdp.length).toBeGreaterThan(4096);

    const payload: PairingPayload = {
      v: 1,
      t: 'offer',
      s: largeSdp,
      m: {
        fighterId: 'aglaea',
        stageId: 'penacony',
        seed: 0x0badc0de,
        roomCode: 'KSR99X',
      },
    };
    const encoded = await encodePairingCode(payload);
    expect(encoded.startsWith('KSR1:z:')).toBe(true);
    expect(encoded.length).toBeLessThan(largeSdp.length);
    const decoded = await decodePairingCode(encoded);
    expect(decoded).toEqual(payload);
  });
});

describe('GameSession online pairing mode', () => {
  it('stays deterministic across two independent online sessions with simulated latency', () => {
    const pair = new MockLatencyTransportPair(3);

    const host = new GameSession({
      p1Id: 'firefly',
      p2Id: 'feiying',
      stageId: 'penacony',
      mode: '2p',
    });
    const guest = new GameSession({
      p1Id: 'firefly',
      p2Id: 'feiying',
      stageId: 'penacony',
      mode: '2p',
    });

    const seed = 0xabcdef01;
    host.startOnlineMatch({
      localPlayer: 0,
      p1Id: 'firefly',
      p2Id: 'feiying',
      stageId: 'penacony',
      seed,
      transport: pair.endpointA,
      inputDelay: 1,
    });
    guest.startOnlineMatch({
      localPlayer: 1,
      p1Id: 'firefly',
      p2Id: 'feiying',
      stageId: 'penacony',
      seed,
      transport: pair.endpointB,
      inputDelay: 1,
    });

    for (let f = 0; f < 120; f++) {
      const p1In = f < 40 ? InputBits.RIGHT : f === 55 ? InputBits.LIGHT : InputBits.NONE;
      const p2In = f < 40 ? InputBits.LEFT : f === 58 ? InputBits.GUARD : InputBits.NONE;
      pair.stepClock();
      host.update(FIXED_DT_MS, () => p1In, () => InputBits.NONE);
      guest.update(FIXED_DT_MS, () => InputBits.NONE, () => p2In);
    }

    // Drain remaining in-flight packets and converge both rollback engines.
    for (let f = 0; f < 10; f++) {
      pair.stepClock();
      host.update(FIXED_DT_MS, () => InputBits.NONE, () => InputBits.NONE);
      guest.update(FIXED_DT_MS, () => InputBits.NONE, () => InputBits.NONE);
    }

    expect(host.getRollbackStats().desyncDetected).toBe(false);
    expect(guest.getRollbackStats().desyncDetected).toBe(false);
    expect(host.getState().frame).toBe(guest.getState().frame);
    expect(host.getRollbackStats().localChecksum).toBe(guest.getRollbackStats().localChecksum);
  });

  it('stalls safely instead of desyncing when remote peer pauses >40 frames, then converges', () => {
    const pair = new MockLatencyTransportPair(2);
    const seed = 0x55aa77cc;

    const host = new GameSession({ p1Id: 'firefly', p2Id: 'danheng', mode: '2p' });
    const guest = new GameSession({ p1Id: 'firefly', p2Id: 'danheng', mode: '2p' });

    host.startOnlineMatch({
      localPlayer: 0,
      p1Id: 'firefly',
      p2Id: 'danheng',
      stageId: 'penacony',
      seed,
      transport: pair.endpointA,
      inputDelay: 1,
    });
    guest.startOnlineMatch({
      localPlayer: 1,
      p1Id: 'firefly',
      p2Id: 'danheng',
      stageId: 'penacony',
      seed,
      transport: pair.endpointB,
      inputDelay: 1,
    });

    // Host ticks 45 frames while guest tab is temporarily frozen; host must stall at rollback cap!
    for (let f = 0; f < 45; f++) {
      pair.stepClock();
      host.update(FIXED_DT_MS, () => InputBits.RIGHT, () => InputBits.NONE);
    }
    expect(host.isOnlineStalled()).toBe(true);
    expect(host.getState().frame).toBeLessThanOrEqual(30);

    // Guest wakes up and both run 120 frames; clock-rift sync + stall recovery must converge cleanly.
    for (let f = 0; f < 160; f++) {
      pair.stepClock();
      host.update(FIXED_DT_MS, () => (f < 20 ? InputBits.LIGHT : InputBits.NONE), () => 0);
      guest.update(FIXED_DT_MS, () => 0, () => (f < 25 ? InputBits.LEFT : InputBits.NONE));
    }

    // Equalize any remaining frame difference and flush packets.
    while (host.getState().frame !== guest.getState().frame) {
      pair.stepClock();
      if (host.getState().frame < guest.getState().frame) {
        host.update(FIXED_DT_MS, () => 0, () => 0);
      } else {
        guest.update(FIXED_DT_MS, () => 0, () => 0);
      }
    }
    for (let i = 0; i < 6; i++) {
      pair.stepClock();
      host.getState();
      guest.getState();
      host.update(FIXED_DT_MS, () => 0, () => 0);
      guest.update(FIXED_DT_MS, () => 0, () => 0);
    }

    expect(host.isOnlineStalled()).toBe(false);
    expect(host.getRollbackStats().desyncDetected).toBe(false);
    expect(guest.getRollbackStats().desyncDetected).toBe(false);
    expect(host.getState().frame).toBe(guest.getState().frame);
    expect(host.getRollbackStats().localChecksum).toBe(guest.getRollbackStats().localChecksum);
  });

  it('recovers from a 16-packet UDP drop burst without gaps via dynamic ackFrame redundancy', () => {
    const basePair = new MockLatencyTransportPair(1);
    let dropBurst = false;

    const wrapDrop = (inner: INetTransport): INetTransport => ({
      send: (pkt: NetPacket) => {
        if (dropBurst) return;
        inner.send(pkt);
      },
      poll: () => inner.poll(),
      close: () => inner.close(),
    });

    const host = new GameSession({ p1Id: 'aglaea', p2Id: 'feiying', mode: '2p' });
    const guest = new GameSession({ p1Id: 'aglaea', p2Id: 'feiying', mode: '2p' });
    const seed = 0x99887766;

    host.startOnlineMatch({
      localPlayer: 0,
      p1Id: 'aglaea',
      p2Id: 'feiying',
      stageId: 'herta',
      seed,
      transport: wrapDrop(basePair.endpointA),
      inputDelay: 1,
    });
    guest.startOnlineMatch({
      localPlayer: 1,
      p1Id: 'aglaea',
      p2Id: 'feiying',
      stageId: 'herta',
      seed,
      transport: wrapDrop(basePair.endpointB),
      inputDelay: 1,
    });

    for (let f = 0; f < 100; f++) {
      // Drop 16 consecutive frames (> base inputRedundancy of 12)!
      dropBurst = f >= 30 && f < 46;
      basePair.stepClock();
      const p1 = f % 7 === 0 ? InputBits.LIGHT : InputBits.RIGHT;
      const p2 = f % 9 === 0 ? InputBits.SKILL : InputBits.LEFT;
      host.update(FIXED_DT_MS, () => p1, () => 0);
      guest.update(FIXED_DT_MS, () => 0, () => p2);
    }

    dropBurst = false;
    for (let f = 0; f < 10; f++) {
      basePair.stepClock();
      host.update(FIXED_DT_MS, () => 0, () => 0);
      guest.update(FIXED_DT_MS, () => 0, () => 0);
    }

    expect(host.getRollbackStats().desyncDetected).toBe(false);
    expect(guest.getRollbackStats().desyncDetected).toBe(false);
    expect(host.getRollbackStats().localChecksum).toBe(guest.getRollbackStats().localChecksum);
  });

  it('normalizes signaling server URLs cleanly across protocols and rejects invalid inputs', () => {
    expect(normalizeSignalingServerUrl('https://ksr-signaling.example.workers.dev/')).toEqual({
      httpBase: 'https://ksr-signaling.example.workers.dev',
      wsBase: 'wss://ksr-signaling.example.workers.dev',
    });
    expect(normalizeSignalingServerUrl('wss://ksr-signaling.example.workers.dev/ws')).toEqual({
      httpBase: 'https://ksr-signaling.example.workers.dev',
      wsBase: 'wss://ksr-signaling.example.workers.dev',
    });
    expect(normalizeSignalingServerUrl('ksr-signaling.example.workers.dev')).toEqual({
      httpBase: 'https://ksr-signaling.example.workers.dev',
      wsBase: 'wss://ksr-signaling.example.workers.dev',
    });
    expect(normalizeSignalingServerUrl('http://localhost:8787/health')).toEqual({
      httpBase: 'http://localhost:8787',
      wsBase: 'ws://localhost:8787',
    });
    expect(normalizeSignalingServerUrl('localhost:8787')).toEqual({
      httpBase: 'http://localhost:8787',
      wsBase: 'ws://localhost:8787',
    });
    expect(normalizeSignalingServerUrl('')).toBeNull();
    expect(normalizeSignalingServerUrl('ftp://example.com')).toBeNull();
  });

  it('stays deterministic over CallbackRelayTransport fallback with simulated relay latency', () => {
    const queueToHost: Array<{ deliverAt: number; packet: NetPacket }> = [];
    const queueToGuest: Array<{ deliverAt: number; packet: NetPacket }> = [];
    let tick = 0;
    const relayDelay = 2;

    const hostTransport = new CallbackRelayTransport((packet) => {
      queueToGuest.push({ deliverAt: tick + relayDelay, packet: structuredClone(packet) });
    });
    const guestTransport = new CallbackRelayTransport((packet) => {
      queueToHost.push({ deliverAt: tick + relayDelay, packet: structuredClone(packet) });
    });

    const flush = () => {
      while (queueToHost.length > 0 && queueToHost[0]!.deliverAt <= tick) {
        hostTransport.receive(queueToHost.shift()!.packet);
      }
      while (queueToGuest.length > 0 && queueToGuest[0]!.deliverAt <= tick) {
        guestTransport.receive(queueToGuest.shift()!.packet);
      }
    };

    const host = new GameSession({ p1Id: 'firefly', p2Id: 'danheng', mode: '2p' });
    const guest = new GameSession({ p1Id: 'firefly', p2Id: 'danheng', mode: '2p' });
    const seed = 0x44556677;

    host.startOnlineMatch({
      localPlayer: 0,
      p1Id: 'firefly',
      p2Id: 'danheng',
      stageId: 'penacony',
      seed,
      transport: hostTransport,
      inputDelay: 2,
    });
    guest.startOnlineMatch({
      localPlayer: 1,
      p1Id: 'firefly',
      p2Id: 'danheng',
      stageId: 'penacony',
      seed,
      transport: guestTransport,
      inputDelay: 2,
    });

    for (let f = 0; f < 100; f++) {
      tick += 1;
      flush();
      const p1 = f < 30 ? InputBits.RIGHT : f === 40 ? InputBits.SKILL : InputBits.NONE;
      const p2 = f < 30 ? InputBits.LEFT : f === 45 ? InputBits.HEAVY : InputBits.NONE;
      host.update(FIXED_DT_MS, () => p1, () => 0);
      guest.update(FIXED_DT_MS, () => 0, () => p2);
    }

    for (let f = 0; f < 10; f++) {
      tick += 1;
      flush();
      host.update(FIXED_DT_MS, () => 0, () => 0);
      guest.update(FIXED_DT_MS, () => 0, () => 0);
    }

    expect(host.getRollbackStats().desyncDetected).toBe(false);
    expect(guest.getRollbackStats().desyncDetected).toBe(false);
    expect(host.getState().frame).toBe(guest.getState().frame);
    expect(host.getRollbackStats().localChecksum).toBe(guest.getRollbackStats().localChecksum);
  });
});
