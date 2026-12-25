import {
  decodePairingCode,
  encodePairingCode,
  generateRoomCode,
  normalizeRoomCode,
  type PairingPayload,
} from '@engine/netcode/pairingCode';
import { WebRTCDataChannelTransport } from '@engine/netcode/transport';
import type { INetTransport } from '@engine/types/netcode';
import type { PlayerIndex } from '@engine/types/state';
import { FIGHTER_ROSTER } from '@game/data/roster';
import { STAGE_MAP } from '@game/data/stages';

export type OnlineConnectionStatus =
  | 'idle'
  | 'gathering'
  | 'waiting-answer'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'error';

export interface OnlineMatchMeta {
  localPlayer: PlayerIndex;
  p1Id: string;
  p2Id: string;
  stageId: string;
  seed: number;
  roomCode: string;
}

export type ControlMessage =
  | { type: 'ping'; ts: number }
  | { type: 'pong'; ts: number }
  | { type: 'rematch'; seed: number }
  | { type: 'bye' };

interface LocalSignalMessage {
  roomCode: string;
  kind: 'offer-request' | 'offer' | 'answer';
  code?: string;
}

export interface OnlinePeerCallbacks {
  onStatusChange?: (status: OnlineConnectionStatus, detail?: string) => void;
  onMatchReady?: (meta: OnlineMatchMeta, transport: INetTransport) => void;
  onRttUpdate?: (rttMs: number) => void;
  onRematch?: (seed: number) => void;
  onDisconnect?: (reason: string) => void;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
];

const LOCAL_SIGNAL_CHANNEL = 'ksr-online-pairing-v1';

/**
 * Serverless WebRTC P2P session using copy-pasteable `KSR1:...` pairing codes
 * for internet/LAN play, plus optional same-browser 6-char room codes via
 * BroadcastChannel for instant local dual-tab pairing.
 */
export class OnlinePeerSession {
  private pc: RTCPeerConnection | null = null;
  private inputChannel: RTCDataChannel | null = null;
  private controlChannel: RTCDataChannel | null = null;
  private transport: WebRTCDataChannelTransport | null = null;
  private signalChannel: BroadcastChannel | null = null;
  private pingTimer: number | null = null;
  private disconnectTimer: number | null = null;
  private connectWatchdogTimer: number | null = null;

  private generation = 0;
  private status: OnlineConnectionStatus = 'idle';
  private meta: OnlineMatchMeta | null = null;
  private offerCode = '';
  private answerCode = '';
  private rttMs: number | null = null;
  private matchReadyEmitted = false;
  private disconnectEmitted = false;

  private readonly callbacks: OnlinePeerCallbacks;

  constructor(callbacks: OnlinePeerCallbacks = {}) {
    this.callbacks = callbacks;
  }

  getStatus(): OnlineConnectionStatus {
    return this.status;
  }

  getMatchMeta(): OnlineMatchMeta | null {
    return this.meta;
  }

  getOfferCode(): string {
    return this.offerCode;
  }

  getAnswerCode(): string {
    return this.answerCode;
  }

  getRttMs(): number | null {
    return this.rttMs;
  }

  getTransport(): INetTransport | null {
    return this.transport;
  }

  /**
   * Host (P1): Create a room, gather ICE candidates, and produce an offer pairing code.
   * Also listens on BroadcastChannel so another tab can auto-join with the 6-char room code.
   */
  async createHost(fighterId: string, stageId: string): Promise<{ roomCode: string; offerCode: string }> {
    this.teardownResources(true);
    const gen = ++this.generation;
    this.resetFlags();

    const roomCode = generateRoomCode();
    const seed = ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 0x57a44a11;
    this.meta = {
      localPlayer: 0,
      p1Id: fighterId,
      p2Id: 'danheng',
      stageId,
      seed,
      roomCode,
    };

    this.setStatus('gathering', '正在创建房间并收集网络节点...');

    const pc = this.createPeerConnection(gen);
    this.pc = pc;

    // Unreliable, unordered channel for GGPO rollback input packets (zero head-of-line blocking)
    const inputCh = pc.createDataChannel('ksr-inputs', {
      ordered: false,
      maxRetransmits: 0,
    });
    this.attachInputChannel(inputCh, gen);

    // Reliable, ordered channel for ping/pong and rematch control messages
    const controlCh = pc.createDataChannel('ksr-control', {
      ordered: true,
    });
    this.attachControlChannel(controlCh, gen);

    const gatherPromise = this.waitForIceGathering(pc, 3200);
    const offer = await pc.createOffer();
    if (this.generation !== gen) throw new Error('房间创建已取消');
    await pc.setLocalDescription(offer);
    if (this.generation !== gen) throw new Error('房间创建已取消');
    await gatherPromise;
    if (this.generation !== gen) throw new Error('房间创建已取消');

    const sdp = pc.localDescription?.sdp;
    if (!sdp) {
      this.setStatus('error', '生成 WebRTC Offer 失败');
      throw new Error('Failed to generate local SDP offer');
    }

    const payload: PairingPayload = {
      v: 1,
      t: 'offer',
      s: sdp,
      m: {
        fighterId,
        stageId,
        seed,
        roomCode,
      },
    };
    const encodedOffer = await encodePairingCode(payload);
    if (this.generation !== gen) throw new Error('房间创建已取消');
    this.offerCode = encodedOffer;

    // Enable instant same-browser pairing via 6-char room code
    this.setupHostBroadcastListener(roomCode, gen);

    this.setStatus('waiting-answer', `房间 ${roomCode} 已创建，等待对方发回应答码（同浏览器可直接输短码）`);
    return { roomCode, offerCode: this.offerCode };
  }

  /** Host (P1): Accept the guest's `KSR1:...` answer code and finalize the P2P connection. */
  async acceptAnswer(rawAnswerCode: string): Promise<void> {
    if (!this.pc || !this.meta || this.meta.localPlayer !== 0) {
      throw new Error('请先创建房间后再输入应答码');
    }
    if (this.pc.signalingState !== 'have-local-offer') {
      throw new Error('当前房间已处理过应答码；如需重连请重新生成房间');
    }

    const gen = this.generation;
    const payload = await decodePairingCode(rawAnswerCode);
    if (this.generation !== gen || !this.pc || !this.meta) return;

    if (payload.t !== 'answer') {
      throw new Error('请输入对方发回的“应答码”（Answer），而不是邀请码');
    }
    if (!FIGHTER_ROSTER[payload.m.fighterId]) {
      throw new Error(`对方选择的角色 "${payload.m.fighterId}" 在当前版本不存在，请确认双方版本一致`);
    }

    this.meta.p2Id = payload.m.fighterId;
    this.answerCode = rawAnswerCode.trim();
    this.setStatus('connecting', '正在建立 P2P 直连通道...');
    this.armConnectWatchdog(gen, 16000);

    await this.pc.setRemoteDescription({
      type: 'answer',
      sdp: payload.s,
    });
  }

  /** Guest (P2): Join using the host's `KSR1:...` offer code and generate an answer code. */
  async joinWithOffer(
    rawOfferCode: string,
    guestFighterId: string,
    options?: { keepSignalChannel?: boolean },
  ): Promise<{ roomCode: string; answerCode: string }> {
    this.teardownResources(!options?.keepSignalChannel);
    const gen = ++this.generation;
    this.resetFlags();

    this.setStatus('gathering', '正在解析邀请码并生成应答码...');
    const payload = await decodePairingCode(rawOfferCode);
    if (this.generation !== gen) throw new Error('加入房间已取消');

    if (payload.t !== 'offer') {
      this.setStatus('error', '请输入房主提供的“邀请码”（Offer）');
      throw new Error('请输入房主提供的“邀请码”（Offer）');
    }
    if (!FIGHTER_ROSTER[payload.m.fighterId]) {
      const msg = `房主选择的角色 "${payload.m.fighterId}" 在当前版本不存在，请确认双方版本一致`;
      this.setStatus('error', msg);
      throw new Error(msg);
    }
    const stageId = payload.m.stageId ?? 'penacony';
    if (!STAGE_MAP[stageId]) {
      const msg = `房主选择的舞台 "${stageId}" 在当前版本不存在，请确认双方版本一致`;
      this.setStatus('error', msg);
      throw new Error(msg);
    }

    const roomCode = normalizeRoomCode(payload.m.roomCode ?? '') || generateRoomCode();
    this.meta = {
      localPlayer: 1,
      p1Id: payload.m.fighterId,
      p2Id: guestFighterId,
      stageId,
      seed: payload.m.seed ?? 0x57a44a11,
      roomCode,
    };

    const pc = this.createPeerConnection(gen);
    this.pc = pc;
    pc.ondatachannel = (ev) => {
      if (this.generation !== gen) return;
      if (ev.channel.label === 'ksr-inputs') {
        this.attachInputChannel(ev.channel, gen);
      } else if (ev.channel.label === 'ksr-control') {
        this.attachControlChannel(ev.channel, gen);
      }
    };

    await pc.setRemoteDescription({
      type: 'offer',
      sdp: payload.s,
    });
    if (this.generation !== gen) throw new Error('加入房间已取消');

    const gatherPromise = this.waitForIceGathering(pc, 3200);
    const answer = await pc.createAnswer();
    if (this.generation !== gen) throw new Error('加入房间已取消');
    await pc.setLocalDescription(answer);
    if (this.generation !== gen) throw new Error('加入房间已取消');
    await gatherPromise;
    if (this.generation !== gen) throw new Error('加入房间已取消');

    const sdp = pc.localDescription?.sdp;
    if (!sdp) {
      this.setStatus('error', '生成 WebRTC Answer 失败');
      throw new Error('Failed to generate local SDP answer');
    }

    const answerPayload: PairingPayload = {
      v: 1,
      t: 'answer',
      s: sdp,
      m: {
        fighterId: guestFighterId,
        roomCode,
      },
    };
    const encodedAnswer = await encodePairingCode(answerPayload);
    if (this.generation !== gen) throw new Error('加入房间已取消');

    this.answerCode = encodedAnswer;
    this.offerCode = rawOfferCode.trim();

    this.setStatus('connecting', '应答码已生成，请发回房主等待连接');
    return { roomCode, answerCode: this.answerCode };
  }

  /**
   * Guest (P2): Same-browser dual-tab quick join using the 6-character room code.
   * Exchanges offer/answer automatically over BroadcastChannel, then connects via WebRTC.
   */
  async joinByRoomCode(rawRoomCode: string, guestFighterId: string): Promise<void> {
    const roomCode = normalizeRoomCode(rawRoomCode);
    if (roomCode.length !== 6) {
      throw new Error('请输入 6 位房间配对码');
    }
    if (typeof BroadcastChannel === 'undefined') {
      throw new Error('当前浏览器不支持 BroadcastChannel，请改用 KSR1: 完整配对码');
    }

    this.teardownResources(true);
    const startGen = ++this.generation;
    this.resetFlags();
    this.setStatus('connecting', `正在本机寻找房间 ${roomCode}...`);

    const bc = new BroadcastChannel(LOCAL_SIGNAL_CHANNEL);
    this.signalChannel = bc;

    await new Promise<void>((resolve, reject) => {
      let offerHandled = false;
      const timeout = window.setTimeout(() => {
        if (this.generation !== startGen) return;
        this.closeSignalChannel();
        const msg = `未在本机找到房间 ${roomCode}（需同一浏览器的另一标签页创建）；跨浏览器/跨设备请用 KSR1: 完整邀请码`;
        this.setStatus('error', msg);
        reject(new Error(msg));
      }, 5000);

      bc.onmessage = (ev: MessageEvent<LocalSignalMessage>) => {
        if (offerHandled || this.generation !== startGen) return;
        const msg = ev.data;
        if (!msg || msg.roomCode !== roomCode || msg.kind !== 'offer' || !msg.code) return;
        offerHandled = true;
        window.clearTimeout(timeout);

        void this.joinWithOffer(msg.code, guestFighterId, { keepSignalChannel: true })
          .then(({ answerCode }) => {
            if (this.signalChannel === bc) {
              bc.postMessage({
                roomCode,
                kind: 'answer',
                code: answerCode,
              } satisfies LocalSignalMessage);
              this.closeSignalChannel();
            }
            this.setStatus('connecting', `已找到房间 ${roomCode}，正在建立本机连接...`);
            this.armConnectWatchdog(this.generation, 10000);
            resolve();
          })
          .catch((err: unknown) => {
            this.closeSignalChannel();
            reject(err);
          });
      };

      bc.postMessage({
        roomCode,
        kind: 'offer-request',
      } satisfies LocalSignalMessage);
    });
  }

  /** Send a rematch request with a synchronized random seed to the remote peer. */
  sendRematch(seed: number): void {
    this.sendControl({ type: 'rematch', seed: seed >>> 0 });
  }

  /** Gracefully disconnect and release WebRTC / BroadcastChannel resources. */
  close(): void {
    this.generation += 1;
    if (this.controlChannel?.readyState === 'open') {
      this.sendControl({ type: 'bye' });
    }
    this.teardownResources(true);
    this.resetFlags();
    this.offerCode = '';
    this.answerCode = '';
    this.meta = null;
    this.status = 'idle';
  }

  private resetFlags(): void {
    this.matchReadyEmitted = false;
    this.disconnectEmitted = false;
    this.rttMs = null;
  }

  private closeSignalChannel(): void {
    if (this.signalChannel) {
      try {
        this.signalChannel.close();
      } catch {
        // Ignore already-closed channel
      }
      this.signalChannel = null;
    }
  }

  private clearTimers(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.disconnectTimer !== null) {
      window.clearTimeout(this.disconnectTimer);
      this.disconnectTimer = null;
    }
    if (this.connectWatchdogTimer !== null) {
      window.clearTimeout(this.connectWatchdogTimer);
      this.connectWatchdogTimer = null;
    }
  }

  private teardownResources(includeSignalChannel: boolean): void {
    this.clearTimers();
    if (this.transport) {
      try {
        this.transport.close();
      } catch {
        // Ignore
      }
      this.transport = null;
    }
    if (this.inputChannel) {
      this.inputChannel.onopen = null;
      this.inputChannel.onclose = null;
      try {
        this.inputChannel.close();
      } catch {
        // Ignore
      }
      this.inputChannel = null;
    }
    if (this.controlChannel) {
      this.controlChannel.onopen = null;
      this.controlChannel.onmessage = null;
      try {
        this.controlChannel.close();
      } catch {
        // Ignore
      }
      this.controlChannel = null;
    }
    if (this.pc) {
      this.pc.onconnectionstatechange = null;
      this.pc.ondatachannel = null;
      try {
        this.pc.close();
      } catch {
        // Ignore
      }
      this.pc = null;
    }
    if (includeSignalChannel) {
      this.closeSignalChannel();
    }
  }

  private armConnectWatchdog(gen: number, timeoutMs: number): void {
    if (this.connectWatchdogTimer !== null) {
      window.clearTimeout(this.connectWatchdogTimer);
    }
    this.connectWatchdogTimer = window.setTimeout(() => {
      if (this.generation !== gen || this.status === 'connected') return;
      this.teardownResources(true);
      this.setStatus(
        'error',
        'P2P 直连超时，可能受对称型 NAT / 校园网防火墙限制；请尝试同一局域网、手机热点或虚拟局域网',
      );
    }, timeoutMs);
  }

  private handleRemoteDisconnect(gen: number, reason: string): void {
    if (this.generation !== gen || this.disconnectEmitted) return;
    this.disconnectEmitted = true;
    const wasConnected = this.matchReadyEmitted || this.status === 'connected';
    this.teardownResources(true);
    this.matchReadyEmitted = false;
    this.rttMs = null;
    this.setStatus('disconnected', reason);
    if (wasConnected) {
      this.callbacks.onDisconnect?.(reason);
    }
  }

  private createPeerConnection(gen: number): RTCPeerConnection {
    const pc = new RTCPeerConnection({ iceServers: DEFAULT_ICE_SERVERS });

    pc.onconnectionstatechange = () => {
      if (this.generation !== gen) return;
      const state = pc.connectionState;
      if (state === 'connected') {
        if (this.disconnectTimer !== null) {
          window.clearTimeout(this.disconnectTimer);
          this.disconnectTimer = null;
        }
        if (this.connectWatchdogTimer !== null) {
          window.clearTimeout(this.connectWatchdogTimer);
          this.connectWatchdogTimer = null;
        }
        this.maybeEmitMatchReady(gen);
      } else if (state === 'disconnected') {
        // WebRTC 'disconnected' can be a brief Wi-Fi hiccup; give ICE 3.5s to recover before dropping.
        if (this.disconnectTimer === null) {
          this.disconnectTimer = window.setTimeout(() => {
            if (this.generation === gen && this.pc?.connectionState !== 'connected') {
              this.handleRemoteDisconnect(gen, 'P2P 连接中断（网络超时）');
            }
          }, 3500);
        }
      } else if (state === 'failed') {
        this.handleRemoteDisconnect(gen, 'P2P 连接失败或已断开');
      } else if (state === 'closed' && this.status === 'connected') {
        this.handleRemoteDisconnect(gen, '对方已退出房间');
      }
    };

    return pc;
  }

  private attachInputChannel(channel: RTCDataChannel, gen: number): void {
    this.inputChannel = channel;
    channel.onopen = () => {
      if (this.generation !== gen) return;
      this.transport = new WebRTCDataChannelTransport(channel);
      this.maybeEmitMatchReady(gen);
    };
    channel.onclose = () => {
      if (this.generation !== gen || this.status === 'idle') return;
      this.handleRemoteDisconnect(gen, '对战数据通道已关闭');
    };
  }

  private attachControlChannel(channel: RTCDataChannel, gen: number): void {
    this.controlChannel = channel;
    channel.onopen = () => {
      if (this.generation !== gen) return;
      this.startPingLoop(gen);
    };
    channel.onmessage = (ev: MessageEvent<string>) => {
      if (this.generation !== gen) return;
      try {
        const msg = JSON.parse(ev.data) as ControlMessage;
        if (msg.type === 'ping' && typeof msg.ts === 'number') {
          this.sendControl({ type: 'pong', ts: msg.ts });
        } else if (msg.type === 'pong' && typeof msg.ts === 'number') {
          const sample = Math.max(0, Math.round(performance.now() - msg.ts));
          // Smooth jitter with light EMA after first measurement
          this.rttMs = this.rttMs === null ? sample : Math.round(this.rttMs * 0.7 + sample * 0.3);
          this.callbacks.onRttUpdate?.(this.rttMs);
        } else if (msg.type === 'rematch' && typeof msg.seed === 'number' && Number.isFinite(msg.seed)) {
          this.callbacks.onRematch?.(msg.seed >>> 0);
        } else if (msg.type === 'bye') {
          this.handleRemoteDisconnect(gen, '对方已离开房间');
        }
      } catch {
        // Ignore malformed control messages
      }
    };
  }

  private setupHostBroadcastListener(roomCode: string, gen: number): void {
    if (typeof BroadcastChannel === 'undefined') return;
    this.closeSignalChannel();
    const bc = new BroadcastChannel(LOCAL_SIGNAL_CHANNEL);
    this.signalChannel = bc;

    bc.onmessage = (ev: MessageEvent<LocalSignalMessage>) => {
      if (this.generation !== gen) return;
      const msg = ev.data;
      if (!msg || msg.roomCode !== roomCode) return;

      if (msg.kind === 'offer-request' && this.offerCode && this.status === 'waiting-answer') {
        bc.postMessage({
          roomCode,
          kind: 'offer',
          code: this.offerCode,
        } satisfies LocalSignalMessage);
      } else if (msg.kind === 'answer' && msg.code && this.status === 'waiting-answer') {
        void this.acceptAnswer(msg.code).catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          this.setStatus('error', message);
        });
      }
    };
  }

  private maybeEmitMatchReady(gen: number): void {
    if (this.generation !== gen || this.matchReadyEmitted || !this.transport || !this.meta) return;
    if (this.inputChannel?.readyState !== 'open') return;
    this.matchReadyEmitted = true;
    if (this.connectWatchdogTimer !== null) {
      window.clearTimeout(this.connectWatchdogTimer);
      this.connectWatchdogTimer = null;
    }
    // Close local signaling channel once P2P is live so no third tab interferes.
    this.closeSignalChannel();
    this.setStatus('connected', 'P2P 已连接，正在同步对局');
    this.callbacks.onMatchReady?.(this.meta, this.transport);
  }

  private startPingLoop(gen: number): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
    }
    const sendPing = () => {
      if (this.generation !== gen) return;
      this.sendControl({ type: 'ping', ts: performance.now() });
    };
    sendPing();
    this.pingTimer = window.setInterval(sendPing, 1200);
  }

  private sendControl(msg: ControlMessage): void {
    if (this.controlChannel?.readyState === 'open') {
      this.controlChannel.send(JSON.stringify(msg));
    }
  }

  private setStatus(status: OnlineConnectionStatus, detail?: string): void {
    this.status = status;
    this.callbacks.onStatusChange?.(status, detail);
  }

  /**
   * Resolves immediately when ICE gathering completes, or early via quiet-window debounce
   * once usable candidates (especially public STUN `srflx`) have been collected — avoiding
   * a mandatory 4-second stall when one secondary STUN server is unreachable.
   */
  private waitForIceGathering(pc: RTCPeerConnection, maxTimeoutMs: number): Promise<void> {
    if (pc.iceGatheringState === 'complete') {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let settled = false;
      let hasCandidate = false;
      let hasSrflx = false;
      let quietTimer: number | null = null;

      const done = () => {
        if (settled) return;
        settled = true;
        pc.removeEventListener('icegatheringstatechange', onStateChange);
        pc.removeEventListener('icecandidate', onCandidate);
        window.clearTimeout(hardTimer);
        if (quietTimer !== null) window.clearTimeout(quietTimer);
        resolve();
      };

      const scheduleQuietCheck = () => {
        if (quietTimer !== null) window.clearTimeout(quietTimer);
        const waitMs = hasSrflx ? 350 : 1100;
        quietTimer = window.setTimeout(() => {
          if (hasCandidate) done();
        }, waitMs);
      };

      const onStateChange = () => {
        if (pc.iceGatheringState === 'complete') done();
      };

      const onCandidate = (ev: RTCPeerConnectionIceEvent) => {
        if (!ev.candidate) {
          done();
          return;
        }
        hasCandidate = true;
        if (ev.candidate.candidate.includes(' typ srflx')) {
          hasSrflx = true;
        }
        scheduleQuietCheck();
      };

      const hardTimer = window.setTimeout(done, maxTimeoutMs);
      pc.addEventListener('icegatheringstatechange', onStateChange);
      pc.addEventListener('icecandidate', onCandidate);
    });
  }
}
