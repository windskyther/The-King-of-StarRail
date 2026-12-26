import {
  decodePairingCode,
  encodePairingCode,
  generateRoomCode,
  normalizeRoomCode,
  type PairingPayload,
} from '@engine/netcode/pairingCode';
import {
  CallbackRelayTransport,
  WebRTCDataChannelTransport,
} from '@engine/netcode/transport';
import type { INetTransport, NetPacket } from '@engine/types/netcode';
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

export type OnlineTransportMode = 'none' | 'p2p' | 'relay';

export interface OnlineMatchMeta {
  localPlayer: PlayerIndex;
  p1Id: string;
  p2Id: string;
  stageId: string;
  seed: number;
  roomCode: string;
}

export type LobbySyncMessage =
  | { type: 'select_open' }
  | { type: 'select_char'; player: PlayerIndex; cursor: number; fighterId: string; locked: boolean }
  | { type: 'select_stage'; stageCursor: number }
  | { type: 'select_back_char' }
  | { type: 'select_confirm'; p1Id: string; p2Id: string; stageId: string; seed: number }
  | { type: 'rematch_vote'; ready: boolean };

export type ControlMessage =
  | { type: 'ping'; ts: number }
  | { type: 'pong'; ts: number }
  | { type: 'rematch'; seed: number }
  | LobbySyncMessage
  | { type: 'bye' };

interface LocalSignalMessage {
  roomCode: string;
  kind: 'offer-request' | 'offer' | 'answer';
  code?: string;
}

interface RoomReadySignalMessage {
  type: 'room_ready';
  roomCode: string;
  p1Id: string;
  p2Id: string;
  stageId: string;
  seed: number;
  iceServers?: RTCIceServer[];
}

export interface SignalingHealthResult {
  ok: boolean;
  turnConfigured: boolean;
  latencyMs: number;
  error?: string;
}

export interface OnlinePeerCallbacks {
  onStatusChange?: (status: OnlineConnectionStatus, detail?: string) => void;
  onMatchReady?: (meta: OnlineMatchMeta, transport: INetTransport) => void;
  onRttUpdate?: (rttMs: number) => void;
  onRematch?: (seed: number) => void;
  onLobbyMessage?: (msg: LobbySyncMessage) => void;
  onDisconnect?: (reason: string) => void;
}

/**
 * China-friendly STUN servers first, followed by global fallbacks.
 */
const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.qq.com:3478' },
  { urls: 'stun:stun.miwifi.com:3478' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
];

const LOCAL_SIGNAL_CHANNEL = 'ksr-online-pairing-v1';

/**
 * Normalize a user-provided Cloudflare Worker signaling URL into HTTP and WebSocket bases.
 * Supports `https://...`, `http://...`, `wss://...`, `ws://...`, or bare hostnames.
 */
export function normalizeSignalingServerUrl(
  raw: string,
): { httpBase: string; wsBase: string } | null {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    const isLocal = /^(localhost|127\.0\.0\.1|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/|$)/i.test(candidate);
    candidate = `${isLocal ? 'http' : 'https'}://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (!parsed.hostname) return null;

  let httpProto: string;
  let wsProto: string;
  if (parsed.protocol === 'https:' || parsed.protocol === 'wss:') {
    httpProto = 'https:';
    wsProto = 'wss:';
  } else if (parsed.protocol === 'http:' || parsed.protocol === 'ws:') {
    httpProto = 'http:';
    wsProto = 'ws:';
  } else {
    return null;
  }

  const basePath = parsed.pathname.replace(/\/+$/, '').replace(/\/(ws|health)$/i, '');
  const httpBase = `${httpProto}//${parsed.host}${basePath}`;
  const wsBase = `${wsProto}//${parsed.host}${basePath}`;
  return { httpBase, wsBase };
}

/** Probe `<serverUrl>/health` and measure HTTP latency + TURN configuration state. */
export async function checkSignalingServerHealth(raw: string): Promise<SignalingHealthResult> {
  const norm = normalizeSignalingServerUrl(raw);
  if (!norm) {
    return { ok: false, turnConfigured: false, latencyMs: 0, error: '服务器地址格式无效' };
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5000);
  const t0 = performance.now();
  try {
    const res = await fetch(`${norm.httpBase}/health`, {
      method: 'GET',
      signal: controller.signal,
    });
    const latencyMs = Math.max(0, Math.round(performance.now() - t0));
    if (!res.ok) {
      return { ok: false, turnConfigured: false, latencyMs, error: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as { ok?: boolean; turnConfigured?: boolean };
    if (!data?.ok) {
      return { ok: false, turnConfigured: false, latencyMs, error: '服务响应异常' };
    }
    return {
      ok: true,
      turnConfigured: Boolean(data.turnConfigured),
      latencyMs,
    };
  } catch (err: unknown) {
    const latencyMs = Math.max(0, Math.round(performance.now() - t0));
    const message =
      err instanceof Error && err.name === 'AbortError'
        ? '连接超时'
        : err instanceof Error
          ? err.message
          : '无法连接服务器';
    return { ok: false, turnConfigured: false, latencyMs, error: message };
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Online multiplayer session supporting:
 * 1) Cross-device 6-char room codes via Cloudflare Worker + Durable Object WebSocket signaling
 *    (real-time Trickle ICE WebRTC P2P + automatic WebSocket Relay fallback).
 * 2) Serverless copy-pasteable `KSR1:...` pairing codes.
 * 3) Same-browser 6-char room codes via BroadcastChannel.
 */
export class OnlinePeerSession {
  private pc: RTCPeerConnection | null = null;
  private inputChannel: RTCDataChannel | null = null;
  private controlChannel: RTCDataChannel | null = null;
  private transport: INetTransport | null = null;
  private relayTransport: CallbackRelayTransport | null = null;
  private signalingWs: WebSocket | null = null;
  private signalChannel: BroadcastChannel | null = null;
  private pingTimer: number | null = null;
  private disconnectTimer: number | null = null;
  private connectWatchdogTimer: number | null = null;
  private p2pFallbackTimer: number | null = null;
  private p2pCloseWsTimer: number | null = null;

  private generation = 0;
  private status: OnlineConnectionStatus = 'idle';
  private transportMode: OnlineTransportMode = 'none';
  private meta: OnlineMatchMeta | null = null;
  private offerCode = '';
  private answerCode = '';
  private rttMs: number | null = null;
  private matchReadyEmitted = false;
  private disconnectEmitted = false;
  private pendingRemoteCandidates: RTCIceCandidateInit[] = [];
  private pendingControlQueue: ControlMessage[] = [];
  private iceCounts = { host: 0, srflx: 0, relay: 0 };

  private readonly callbacks: OnlinePeerCallbacks;

  constructor(callbacks: OnlinePeerCallbacks = {}) {
    this.callbacks = callbacks;
  }

  getStatus(): OnlineConnectionStatus {
    return this.status;
  }

  getTransportMode(): OnlineTransportMode {
    return this.transportMode;
  }

  private isRelayActive(): boolean {
    return this.transportMode === 'relay';
  }

  getIceSummary(): string {
    const { host, srflx, relay } = this.iceCounts;
    if (host === 0 && srflx === 0 && relay === 0) return '';
    return `ICE 节点：局域网 ${host} / 公网 ${srflx} / 中继 ${relay}`;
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
   * Online Host (P1): Create a 6-char room on the Cloudflare Worker signaling server
   * with real-time Trickle ICE P2P negotiation and automatic WebSocket Relay fallback.
   */
  async createOnlineRoom(
    serverUrl: string,
    fighterId: string,
    stageId: string,
  ): Promise<{ roomCode: string }> {
    const norm = normalizeSignalingServerUrl(serverUrl);
    if (!norm) {
      throw new Error('联机服务器地址无效，请检查「联机服务器设置」');
    }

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

    this.setStatus('gathering', `正在连接信令服务器并创建房间 ${roomCode}...`);

    const wsUrl = `${norm.wsBase}/ws?room=${roomCode}&role=host`;
    const ws = await this.openSignalingSocket(wsUrl, gen, 8000);
    if (this.generation !== gen) {
      this.safeCloseWs(ws, 4000);
      throw new Error('房间创建已取消');
    }
    this.signalingWs = ws;

    return await new Promise<{ roomCode: string }>((resolve, reject) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled || this.generation !== gen) return;
        settled = true;
        this.teardownResources(true);
        const msg = '创建房间超时，请检查信令服务器地址与网络';
        this.setStatus('error', msg);
        reject(new Error(msg));
      }, 8000);

      const finishOk = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        this.setStatus(
          'waiting-answer',
          `房间 ${roomCode} 已创建，把 6 位房间号发给对方即可开战（自动 P2P / 中继兜底）`,
        );
        resolve({ roomCode });
      };

      const finishErr = (msg: string) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        this.setStatus('error', msg);
        reject(new Error(msg));
      };

      this.attachSignalingHandlers(ws, gen, {
        onCreated: finishOk,
        onError: finishErr,
      });

      ws.send(
        JSON.stringify({
          type: 'host_init',
          fighterId,
          stageId,
          seed,
        }),
      );
    });
  }

  /**
   * Online Guest (P2): Join a 6-char room on the Cloudflare Worker signaling server.
   */
  async joinOnlineRoom(
    serverUrl: string,
    rawRoomCode: string,
    guestFighterId: string,
  ): Promise<{ roomCode: string }> {
    const norm = normalizeSignalingServerUrl(serverUrl);
    if (!norm) {
      throw new Error('联机服务器地址无效，请检查「联机服务器设置」');
    }
    const roomCode = normalizeRoomCode(rawRoomCode);
    if (roomCode.length !== 6) {
      throw new Error('请输入 6 位房间号');
    }

    this.teardownResources(true);
    const gen = ++this.generation;
    this.resetFlags();

    this.setStatus('connecting', `正在加入房间 ${roomCode}...`);
    const wsUrl = `${norm.wsBase}/ws?room=${roomCode}&role=guest`;
    const ws = await this.openSignalingSocket(wsUrl, gen, 8000);
    if (this.generation !== gen) {
      this.safeCloseWs(ws, 4000);
      throw new Error('加入房间已取消');
    }
    this.signalingWs = ws;

    return await new Promise<{ roomCode: string }>((resolve, reject) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled || this.generation !== gen) return;
        settled = true;
        this.teardownResources(true);
        const msg = '加入房间超时，请确认房间号和服务器状态';
        this.setStatus('error', msg);
        reject(new Error(msg));
      }, 10000);

      const finishOk = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve({ roomCode });
      };

      const finishErr = (msg: string) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        this.teardownResources(true);
        this.setStatus('error', msg);
        reject(new Error(msg));
      };

      this.attachSignalingHandlers(ws, gen, {
        onReady: finishOk,
        onError: finishErr,
      });

      ws.send(
        JSON.stringify({
          type: 'guest_join',
          fighterId: guestFighterId,
        }),
      );
    });
  }

  /**
   * Manual Host (P1): Create a room, gather ICE candidates, and produce an offer pairing code.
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

    const pc = this.createPeerConnection(gen, DEFAULT_ICE_SERVERS);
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

    const gatherPromise = this.waitForIceGathering(pc, 4500);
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

    const iceHint = this.getIceSummary();
    this.setStatus(
      'waiting-answer',
      `房间 ${roomCode} 已创建，等待对方发回应答码${iceHint ? `（${iceHint}）` : ''}`,
    );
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

    const pc = this.createPeerConnection(gen, DEFAULT_ICE_SERVERS);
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

    const gatherPromise = this.waitForIceGathering(pc, 4500);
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

    const iceHint = this.getIceSummary();
    this.setStatus(
      'connecting',
      `应答码已生成，请发回房主等待连接${iceHint ? `（${iceHint}）` : ''}`,
    );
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
        const msg = `未在本机找到房间 ${roomCode}（未配置联机服务器时仅支持同浏览器标签页）；跨设备请配置联机服务器或使用 KSR1: 邀请码`;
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

  /** Send a synchronized lobby / character-select / rematch-vote message over the reliable control channel. */
  sendLobbyMessage(msg: LobbySyncMessage): void {
    this.sendControl(msg);
  }

  /** Gracefully disconnect and release WebRTC / WebSocket / BroadcastChannel resources. */
  close(): void {
    this.generation += 1;
    if (this.transportMode === 'relay' || this.controlChannel?.readyState === 'open') {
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
    this.transportMode = 'none';
    this.rttMs = null;
    this.pendingRemoteCandidates = [];
    this.pendingControlQueue = [];
    this.iceCounts = { host: 0, srflx: 0, relay: 0 };
  }

  private openSignalingSocket(wsUrl: string, gen: number, timeoutMs: number): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      let settled = false;
      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch (err: unknown) {
        reject(new Error(err instanceof Error ? err.message : '无法创建 WebSocket 连接'));
        return;
      }

      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        this.safeCloseWs(ws, 4000);
        reject(new Error('连接信令服务器超时，请检查地址和网络'));
      }, timeoutMs);

      ws.onopen = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        if (this.generation !== gen) {
          this.safeCloseWs(ws, 4000);
          reject(new Error('连接已取消'));
          return;
        }
        resolve(ws);
      };

      ws.onerror = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(new Error('无法连接信令服务器（请检查 Worker 是否已部署及地址是否正确）'));
      };
    });
  }

  private attachSignalingHandlers(
    ws: WebSocket,
    gen: number,
    hooks: {
      onCreated?: () => void;
      onReady?: () => void;
      onError?: (message: string) => void;
    },
  ): void {
    ws.onmessage = (ev: MessageEvent<string>) => {
      if (this.generation !== gen) return;
      let msg: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(ev.data);
        if (!parsed || typeof parsed !== 'object') return;
        msg = parsed as Record<string, unknown>;
      } catch {
        return;
      }

      const type = msg.type;
      if (type === 'room_created') {
        hooks.onCreated?.();
      } else if (type === 'room_error') {
        const message = typeof msg.message === 'string' ? msg.message : '房间操作失败';
        hooks.onError?.(message);
        if (!this.matchReadyEmitted) {
          this.teardownResources(true);
          this.setStatus('error', message);
        }
      } else if (type === 'room_ready') {
        const readyMsg = msg as unknown as RoomReadySignalMessage;
        hooks.onReady?.();
        void this.handleRoomReady(readyMsg, gen).catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          this.setStatus('error', message);
        });
      } else if (type === 'sdp_offer' && typeof msg.sdp === 'string') {
        void this.handleRemoteOffer(msg.sdp, gen);
      } else if (type === 'sdp_answer' && typeof msg.sdp === 'string') {
        void this.handleRemoteAnswer(msg.sdp, gen);
      } else if (type === 'ice_candidate' && msg.candidate) {
        void this.handleRemoteIceCandidate(msg.candidate as RTCIceCandidateInit, gen);
      } else if (type === 'relay_enable') {
        this.activateRelayFallback(gen, false);
      } else if (type === 'relay_input' && msg.packet) {
        this.relayTransport?.receive(msg.packet as NetPacket);
      } else if (type === 'relay_control' && msg.msg) {
        this.handleControlMessage(msg.msg as ControlMessage, gen);
      } else if (type === 'peer_left') {
        if (this.transportMode !== 'p2p') {
          const reason = typeof msg.reason === 'string' ? msg.reason : '对方已离开房间';
          this.handleRemoteDisconnect(gen, reason);
        }
      }
    };

    ws.onclose = (ev) => {
      if (this.generation !== gen) return;
      if (this.transportMode === 'p2p' || ev.code === 4000) return;
      if (this.signalingWs === ws) {
        this.signalingWs = null;
      }
      if (this.transportMode === 'relay' || !this.matchReadyEmitted) {
        if (this.status === 'error' || this.status === 'disconnected' || this.status === 'idle') return;
        this.handleRemoteDisconnect(gen, '与联机服务器的连接已断开');
      }
    };

    ws.onerror = () => {
      if (this.generation !== gen) return;
      if (this.transportMode === 'relay') {
        this.handleRemoteDisconnect(gen, '中继通道网络异常');
      }
    };
  }

  private async handleRoomReady(msg: RoomReadySignalMessage, gen: number): Promise<void> {
    if (!this.meta || this.generation !== gen) return;

    if (!FIGHTER_ROSTER[msg.p1Id] || !FIGHTER_ROSTER[msg.p2Id]) {
      const errMsg = '双方角色数据不一致，请确认使用同一版本游戏';
      this.teardownResources(true);
      this.setStatus('error', errMsg);
      return;
    }
    if (!STAGE_MAP[msg.stageId]) {
      const errMsg = `舞台 "${msg.stageId}" 在当前版本不存在，请确认双方版本一致`;
      this.teardownResources(true);
      this.setStatus('error', errMsg);
      return;
    }

    this.meta = {
      ...this.meta,
      p1Id: msg.p1Id,
      p2Id: msg.p2Id,
      stageId: msg.stageId,
      seed: msg.seed >>> 0,
      roomCode: msg.roomCode,
    };

    const iceServers =
      Array.isArray(msg.iceServers) && msg.iceServers.length > 0
        ? [...msg.iceServers, ...DEFAULT_ICE_SERVERS]
        : DEFAULT_ICE_SERVERS;

    this.setStatus('connecting', '对方已加入，正在尝试 P2P 直连（失败自动切中继）...');

    const pc = this.createPeerConnection(gen, iceServers, {
      streamCandidates: true,
      enableRelayFallback: true,
    });
    this.pc = pc;

    // Auto WebSocket Relay fallback timer if NAT/firewall blocks WebRTC P2P.
    const fallbackDelayMs = this.meta.localPlayer === 0 ? 4500 : 6000;
    this.p2pFallbackTimer = window.setTimeout(() => {
      this.activateRelayFallback(gen, true);
    }, fallbackDelayMs);

    if (this.meta.localPlayer === 0) {
      const inputCh = pc.createDataChannel('ksr-inputs', {
        ordered: false,
        maxRetransmits: 0,
      });
      this.attachInputChannel(inputCh, gen);

      const controlCh = pc.createDataChannel('ksr-control', {
        ordered: true,
      });
      this.attachControlChannel(controlCh, gen);

      const offer = await pc.createOffer();
      if (this.generation !== gen || this.isRelayActive()) return;
      await pc.setLocalDescription(offer);
      if (this.generation !== gen || this.isRelayActive()) return;
      if (pc.localDescription?.sdp) {
        this.sendSignal({ type: 'sdp_offer', sdp: pc.localDescription.sdp });
      }
    } else {
      pc.ondatachannel = (ev) => {
        if (this.generation !== gen || this.isRelayActive()) return;
        if (ev.channel.label === 'ksr-inputs') {
          this.attachInputChannel(ev.channel, gen);
        } else if (ev.channel.label === 'ksr-control') {
          this.attachControlChannel(ev.channel, gen);
        }
      };
    }
  }

  private async handleRemoteOffer(sdp: string, gen: number): Promise<void> {
    if (!this.pc || this.generation !== gen || this.isRelayActive()) return;
    try {
      await this.pc.setRemoteDescription({ type: 'offer', sdp });
      if (this.generation !== gen || this.isRelayActive()) return;
      await this.flushPendingCandidates(gen);
      const answer = await this.pc.createAnswer();
      if (this.generation !== gen || this.isRelayActive()) return;
      await this.pc.setLocalDescription(answer);
      if (this.pc.localDescription?.sdp) {
        this.sendSignal({ type: 'sdp_answer', sdp: this.pc.localDescription.sdp });
      }
    } catch {
      this.activateRelayFallback(gen, true);
    }
  }

  private async handleRemoteAnswer(sdp: string, gen: number): Promise<void> {
    if (!this.pc || this.generation !== gen || this.isRelayActive()) return;
    try {
      await this.pc.setRemoteDescription({ type: 'answer', sdp });
      if (this.generation !== gen || this.isRelayActive()) return;
      await this.flushPendingCandidates(gen);
    } catch {
      this.activateRelayFallback(gen, true);
    }
  }

  private async handleRemoteIceCandidate(candidate: RTCIceCandidateInit, gen: number): Promise<void> {
    if (!this.pc || this.generation !== gen || this.transportMode === 'relay') return;
    if (this.pc.remoteDescription) {
      try {
        await this.pc.addIceCandidate(candidate);
      } catch {
        // Ignore stale or duplicate candidates
      }
    } else {
      this.pendingRemoteCandidates.push(candidate);
    }
  }

  private async flushPendingCandidates(gen: number): Promise<void> {
    if (!this.pc || this.generation !== gen) return;
    const queued = this.pendingRemoteCandidates.splice(0, this.pendingRemoteCandidates.length);
    for (const cand of queued) {
      try {
        await this.pc.addIceCandidate(cand);
      } catch {
        // Ignore
      }
    }
  }

  private activateRelayFallback(gen: number, notifyPeer: boolean): void {
    if (this.generation !== gen || this.matchReadyEmitted) return;
    if (!this.meta || !this.signalingWs || this.signalingWs.readyState !== WebSocket.OPEN) return;

    if (this.p2pFallbackTimer !== null) {
      window.clearTimeout(this.p2pFallbackTimer);
      this.p2pFallbackTimer = null;
    }
    if (this.connectWatchdogTimer !== null) {
      window.clearTimeout(this.connectWatchdogTimer);
      this.connectWatchdogTimer = null;
    }

    if (notifyPeer) {
      this.sendSignal({ type: 'relay_enable' });
    }

    // Close the unused RTCPeerConnection silently so its state handlers never fire disconnect.
    this.closePeerConnectionOnly();

    const relay = new CallbackRelayTransport((packet) => {
      this.sendSignal({ type: 'relay_input', packet });
    });
    this.relayTransport = relay;
    this.transport = relay;
    this.transportMode = 'relay';
    this.matchReadyEmitted = true;

    this.closeSignalChannel();
    this.startPingLoop(gen);
    this.setStatus('connected', 'P2P 直连受限，已自动切换到 WebSocket 中继通道');
    this.callbacks.onMatchReady?.(this.meta, relay);
  }

  private closePeerConnectionOnly(): void {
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
      this.pc.oniceconnectionstatechange = null;
      this.pc.onicecandidate = null;
      this.pc.ondatachannel = null;
      try {
        this.pc.close();
      } catch {
        // Ignore
      }
      this.pc = null;
    }
  }

  private safeCloseWs(ws: WebSocket, code = 4000): void {
    ws.onmessage = null;
    ws.onclose = null;
    ws.onerror = null;
    try {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(code);
      }
    } catch {
      // Ignore
    }
  }

  private sendSignal(payload: Record<string, unknown>): void {
    if (this.signalingWs?.readyState === WebSocket.OPEN) {
      try {
        this.signalingWs.send(JSON.stringify(payload));
      } catch {
        // Ignore
      }
    }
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
    if (this.p2pFallbackTimer !== null) {
      window.clearTimeout(this.p2pFallbackTimer);
      this.p2pFallbackTimer = null;
    }
    if (this.p2pCloseWsTimer !== null) {
      window.clearTimeout(this.p2pCloseWsTimer);
      this.p2pCloseWsTimer = null;
    }
  }

  private teardownResources(includeSignalChannel: boolean): void {
    this.clearTimers();
    this.pendingControlQueue = [];
    if (this.relayTransport) {
      try {
        this.relayTransport.close();
      } catch {
        // Ignore
      }
      this.relayTransport = null;
    }
    if (this.transport) {
      try {
        this.transport.close();
      } catch {
        // Ignore
      }
      this.transport = null;
    }
    this.closePeerConnectionOnly();
    if (this.signalingWs) {
      this.safeCloseWs(this.signalingWs, 4000);
      this.signalingWs = null;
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
      const iceHint = this.getIceSummary();
      this.teardownResources(true);
      this.setStatus(
        'error',
        `P2P 直连超时${iceHint ? `（${iceHint}）` : ''}；请配置 6 位房间号联机服务器（自动中继穿透），或使用同一局域网/热点`,
      );
    }, timeoutMs);
  }

  private handleRemoteDisconnect(gen: number, reason: string): void {
    if (this.generation !== gen || this.disconnectEmitted) return;
    this.disconnectEmitted = true;
    const wasConnected = this.matchReadyEmitted || this.status === 'connected';
    this.teardownResources(true);
    this.matchReadyEmitted = false;
    this.transportMode = 'none';
    this.rttMs = null;
    this.setStatus('disconnected', reason);
    if (wasConnected) {
      this.callbacks.onDisconnect?.(reason);
    }
  }

  private createPeerConnection(
    gen: number,
    iceServers: RTCIceServer[],
    options?: { streamCandidates?: boolean; enableRelayFallback?: boolean },
  ): RTCPeerConnection {
    const pc = new RTCPeerConnection({ iceServers });

    pc.onicecandidate = (ev) => {
      if (this.generation !== gen || !ev.candidate) return;
      this.recordIceCandidate(ev.candidate.candidate);
      if (options?.streamCandidates && this.transportMode !== 'relay') {
        this.sendSignal({
          type: 'ice_candidate',
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (this.generation !== gen) return;
      if (
        options?.enableRelayFallback &&
        !this.matchReadyEmitted &&
        pc.iceConnectionState === 'failed'
      ) {
        this.activateRelayFallback(gen, true);
      }
    };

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
        if (options?.enableRelayFallback && !this.matchReadyEmitted) {
          this.activateRelayFallback(gen, true);
        } else {
          this.handleRemoteDisconnect(gen, 'P2P 连接失败或已断开');
        }
      } else if (state === 'closed' && this.status === 'connected' && this.transportMode === 'p2p') {
        this.handleRemoteDisconnect(gen, '对方已退出房间');
      }
    };

    return pc;
  }

  private recordIceCandidate(candStr: string): void {
    if (candStr.includes(' typ relay')) this.iceCounts.relay += 1;
    else if (candStr.includes(' typ srflx')) this.iceCounts.srflx += 1;
    else if (candStr.includes(' typ host')) this.iceCounts.host += 1;
  }

  private attachInputChannel(channel: RTCDataChannel, gen: number): void {
    this.inputChannel = channel;
    channel.onopen = () => {
      if (this.generation !== gen || this.transportMode === 'relay') return;
      this.transport = new WebRTCDataChannelTransport(channel);
      this.maybeEmitMatchReady(gen);
    };
    channel.onclose = () => {
      if (this.generation !== gen || this.status === 'idle' || this.transportMode === 'relay') return;
      this.handleRemoteDisconnect(gen, '对战数据通道已关闭');
    };
  }

  private attachControlChannel(channel: RTCDataChannel, gen: number): void {
    this.controlChannel = channel;
    channel.onopen = () => {
      if (this.generation !== gen || this.transportMode === 'relay') return;
      this.flushPendingControlQueue();
      this.startPingLoop(gen);
    };
    channel.onmessage = (ev: MessageEvent<string>) => {
      if (this.generation !== gen || this.transportMode === 'relay') return;
      try {
        const msg = JSON.parse(ev.data) as ControlMessage;
        this.handleControlMessage(msg, gen);
      } catch {
        // Ignore malformed control messages
      }
    };
  }

  private handleControlMessage(msg: ControlMessage, gen: number): void {
    if (this.generation !== gen) return;
    if (msg.type === 'ping' && typeof msg.ts === 'number') {
      this.sendControl({ type: 'pong', ts: msg.ts });
    } else if (msg.type === 'pong' && typeof msg.ts === 'number') {
      const sample = Math.max(0, Math.round(performance.now() - msg.ts));
      // Smooth jitter with light EMA after first measurement
      this.rttMs = this.rttMs === null ? sample : Math.round(this.rttMs * 0.7 + sample * 0.3);
      this.callbacks.onRttUpdate?.(this.rttMs);
    } else if (msg.type === 'rematch' && typeof msg.seed === 'number' && Number.isFinite(msg.seed)) {
      this.callbacks.onRematch?.(msg.seed >>> 0);
    } else if (
      msg.type === 'select_open' ||
      msg.type === 'select_char' ||
      msg.type === 'select_stage' ||
      msg.type === 'select_back_char' ||
      msg.type === 'select_confirm' ||
      msg.type === 'rematch_vote'
    ) {
      this.callbacks.onLobbyMessage?.(msg);
    } else if (msg.type === 'bye') {
      this.handleRemoteDisconnect(gen, '对方已离开房间');
    }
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
    this.transportMode = 'p2p';
    if (this.connectWatchdogTimer !== null) {
      window.clearTimeout(this.connectWatchdogTimer);
      this.connectWatchdogTimer = null;
    }
    if (this.p2pFallbackTimer !== null) {
      window.clearTimeout(this.p2pFallbackTimer);
      this.p2pFallbackTimer = null;
    }
    // Notify Worker that P2P succeeded and gracefully release signaling socket to save quota.
    if (this.signalingWs) {
      this.sendSignal({ type: 'p2p_ready' });
      const wsToClose = this.signalingWs;
      this.p2pCloseWsTimer = window.setTimeout(() => {
        if (this.signalingWs === wsToClose) {
          this.safeCloseWs(wsToClose, 4000);
          this.signalingWs = null;
        }
        this.p2pCloseWsTimer = null;
      }, 1500);
    }
    // Close local signaling channel once P2P is live so no third tab interferes.
    this.closeSignalChannel();
    this.setStatus('connected', 'P2P 直连已建立，正在同步对局');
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

  private flushPendingControlQueue(): void {
    if (this.controlChannel?.readyState !== 'open' || this.pendingControlQueue.length === 0) return;
    const queued = this.pendingControlQueue.splice(0, this.pendingControlQueue.length);
    for (const msg of queued) {
      this.controlChannel.send(JSON.stringify(msg));
    }
  }

  private sendControl(msg: ControlMessage): void {
    if (this.transportMode === 'relay') {
      this.sendSignal({ type: 'relay_control', msg });
      return;
    }
    if (this.controlChannel?.readyState === 'open') {
      this.controlChannel.send(JSON.stringify(msg));
      return;
    }
    if (this.controlChannel && this.pendingControlQueue.length < 32 && msg.type !== 'ping' && msg.type !== 'pong') {
      this.pendingControlQueue.push(msg);
    }
  }

  private setStatus(status: OnlineConnectionStatus, detail?: string): void {
    this.status = status;
    this.callbacks.onStatusChange?.(status, detail);
  }

  /**
   * Resolves immediately when ICE gathering completes, or after a short quiet window
   * ONLY once public (`srflx`) or relay (`relay`) candidates have been gathered — so
   * instant mDNS `.local` host candidates never prematurely truncate STUN collection!
   */
  private waitForIceGathering(pc: RTCPeerConnection, maxTimeoutMs: number): Promise<void> {
    if (pc.iceGatheringState === 'complete') {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let settled = false;
      let hasPublicOrRelay = false;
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
        if (!hasPublicOrRelay) return;
        if (quietTimer !== null) window.clearTimeout(quietTimer);
        quietTimer = window.setTimeout(done, 450);
      };

      const onStateChange = () => {
        if (pc.iceGatheringState === 'complete') done();
      };

      const onCandidate = (ev: RTCPeerConnectionIceEvent) => {
        if (!ev.candidate) {
          done();
          return;
        }
        const candStr = ev.candidate.candidate;
        if (candStr.includes(' typ srflx') || candStr.includes(' typ relay')) {
          hasPublicOrRelay = true;
          scheduleQuietCheck();
        }
      };

      const hardTimer = window.setTimeout(done, maxTimeoutMs);
      pc.addEventListener('icegatheringstatechange', onStateChange);
      pc.addEventListener('icecandidate', onCandidate);
    });
  }
}
