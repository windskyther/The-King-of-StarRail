import type { INetTransport, NetPacket } from '../types/netcode';

interface QueuedPacket {
  deliverTick: number;
  packet: NetPacket;
}

/**
 * Deterministic in-memory paired transport with configurable frame latency.
 * Used both in Rollback unit tests and in the browser's live "Rollback Sim" test toggle!
 */
export class MockLatencyTransportPair {
  private tick = 0;
  private readonly latencyFrames: number;
  private readonly queueToA: QueuedPacket[] = [];
  private readonly queueToB: QueuedPacket[] = [];

  readonly endpointA: INetTransport;
  readonly endpointB: INetTransport;

  constructor(latencyFrames = 4) {
    this.latencyFrames = Math.max(0, latencyFrames);

    this.endpointA = {
      send: (packet: NetPacket) => {
        this.queueToB.push({
          deliverTick: this.tick + this.latencyFrames,
          packet: structuredClone(packet),
        });
      },
      poll: () => this.drainReady(this.queueToA),
      close: () => {
        this.queueToA.length = 0;
        this.queueToB.length = 0;
      },
    };

    this.endpointB = {
      send: (packet: NetPacket) => {
        this.queueToA.push({
          deliverTick: this.tick + this.latencyFrames,
          packet: structuredClone(packet),
        });
      },
      poll: () => this.drainReady(this.queueToB),
      close: () => {
        this.queueToA.length = 0;
        this.queueToB.length = 0;
      },
    };
  }

  /** Advance simulated network clock by 1 simulation frame. */
  stepClock(): void {
    this.tick += 1;
  }

  private drainReady(queue: QueuedPacket[]): NetPacket[] {
    const ready: NetPacket[] = [];
    let i = 0;
    while (i < queue.length) {
      const item = queue[i];
      if (item && item.deliverTick <= this.tick) {
        ready.push(item.packet);
        queue.splice(i, 1);
      } else {
        i += 1;
      }
    }
    return ready;
  }
}

/**
 * Drop-in WebRTC DataChannel transport adapter for future P2P online multiplayer.
 * Usage: open an unreliable/unordered RTCDataChannel (`{ ordered: false, maxRetransmits: 0 }`)
 * and wrap it in `WebRTCDataChannelTransport`.
 */
export class WebRTCDataChannelTransport implements INetTransport {
  private readonly inbox: NetPacket[] = [];
  private readonly channel: RTCDataChannel;

  constructor(channel: RTCDataChannel) {
    this.channel = channel;
    this.channel.onmessage = (ev: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(ev.data) as NetPacket;
        this.inbox.push(parsed);
      } catch {
        // Ignore malformed packets
      }
    };
  }

  send(packet: NetPacket): void {
    if (this.channel.readyState === 'open') {
      this.channel.send(JSON.stringify(packet));
    }
  }

  poll(): NetPacket[] {
    if (this.inbox.length === 0) return [];
    return this.inbox.splice(0, this.inbox.length);
  }

  close(): void {
    this.channel.close();
  }
}

/**
 * Callback-driven INetTransport adapter for WebSocket Relay fallback
 * when direct WebRTC P2P is blocked by symmetric NAT or strict firewalls.
 */
export class CallbackRelayTransport implements INetTransport {
  private readonly inbox: NetPacket[] = [];
  private closed = false;

  constructor(
    private readonly onSend: (packet: NetPacket) => void,
    private readonly onClose?: () => void,
  ) {}

  /** Enqueue a packet received from the signaling/relay WebSocket. */
  receive(packet: NetPacket): void {
    if (this.closed) return;
    this.inbox.push(packet);
  }

  send(packet: NetPacket): void {
    if (this.closed) return;
    this.onSend(packet);
  }

  poll(): NetPacket[] {
    if (this.inbox.length === 0) return [];
    return this.inbox.splice(0, this.inbox.length);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.inbox.length = 0;
    this.onClose?.();
  }
}
