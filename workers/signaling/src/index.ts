import { DurableObject } from 'cloudflare:workers';

export interface Env {
  ROOMS: DurableObjectNamespace<RoomDurableObject>;
  CF_TURN_TOKEN_ID?: string;
  CF_TURN_API_TOKEN?: string;
}

type Role = 'host' | 'guest';

interface SocketAttachment {
  role: Role;
  roomCode: string;
  fighterId?: string;
  stageId?: string;
  seed?: number;
  p2pReady?: boolean;
}

interface TurnResponse {
  iceServers?: RTCIceServer | RTCIceServer[];
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const FORWARD_TYPES = new Set([
  'sdp_offer',
  'sdp_answer',
  'ice_candidate',
  'relay_enable',
  'relay_input',
  'relay_control',
  'p2p_ready',
]);

async function fetchTurnIceServers(env: Env): Promise<RTCIceServer[] | undefined> {
  if (!env.CF_TURN_TOKEN_ID || !env.CF_TURN_API_TOKEN) return undefined;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.CF_TURN_TOKEN_ID)}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.CF_TURN_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl: 3600 }),
        signal: controller.signal,
      },
    );
    if (!res.ok) return undefined;
    const data = (await res.json()) as TurnResponse;
    if (!data?.iceServers) return undefined;
    return Array.isArray(data.iceServers) ? data.iceServers : [data.iceServers];
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

function sendJson(ws: WebSocket, payload: unknown): void {
  try {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  } catch {
    // Ignore closed/broken sockets
  }
}

export class RoomDurableObject extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    const upgradeHeader = request.headers.get('Upgrade');
    if (upgradeHeader?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const url = new URL(request.url);
    const roomCode = (url.searchParams.get('room') ?? '').toUpperCase();
    const roleParam = url.searchParams.get('role');
    if (!/^[A-Z0-9]{6}$/.test(roomCode) || (roleParam !== 'host' && roleParam !== 'guest')) {
      return new Response('Invalid room or role parameter', { status: 400 });
    }
    const role: Role = roleParam;

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    if (role === 'guest') {
      const hosts = this.ctx.getWebSockets('host');
      if (hosts.length === 0) {
        server.accept();
        sendJson(server, {
          type: 'room_error',
          message: '未找到该房间，请确认房主已创建且房间号正确',
        });
        server.close(4004, 'room_not_found');
        return new Response(null, { status: 101, webSocket: client });
      }
      const existingGuests = this.ctx.getWebSockets('guest');
      if (existingGuests.length > 0) {
        server.accept();
        sendJson(server, {
          type: 'room_error',
          message: '房间已满',
        });
        server.close(4009, 'room_full');
        return new Response(null, { status: 101, webSocket: client });
      }
    } else {
      const oldHosts = this.ctx.getWebSockets('host');
      for (const old of oldHosts) {
        try {
          old.close(4001, 'room_reset');
        } catch {
          // Ignore
        }
      }
      const oldGuests = this.ctx.getWebSockets('guest');
      for (const g of oldGuests) {
        sendJson(g, { type: 'peer_left', reason: '房主已重置房间' });
        try {
          g.close(4001, 'room_reset');
        } catch {
          // Ignore
        }
      }
    }

    this.ctx.acceptWebSocket(server, [role]);
    const attachment: SocketAttachment = { role, roomCode };
    server.serializeAttachment(attachment);

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    let data: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(message);
      if (!parsed || typeof parsed !== 'object') return;
      data = parsed as Record<string, unknown>;
    } catch {
      return;
    }

    const att = (ws.deserializeAttachment() as SocketAttachment | null) ?? null;
    if (!att) return;

    const msgType = data.type;
    if (typeof msgType !== 'string') return;

    if (msgType === 'host_init' && att.role === 'host') {
      const fighterId = typeof data.fighterId === 'string' ? data.fighterId.trim() : '';
      const stageId = typeof data.stageId === 'string' ? data.stageId.trim() : 'penacony';
      const seed = typeof data.seed === 'number' && Number.isFinite(data.seed) ? data.seed >>> 0 : 0x57a44a11;
      if (!fighterId) {
        sendJson(ws, { type: 'room_error', message: '缺少房主角色信息' });
        return;
      }
      const nextAtt: SocketAttachment = {
        ...att,
        fighterId,
        stageId,
        seed,
      };
      ws.serializeAttachment(nextAtt);
      sendJson(ws, { type: 'room_created', roomCode: att.roomCode });
      return;
    }

    if (msgType === 'guest_join' && att.role === 'guest') {
      const guestFighterId = typeof data.fighterId === 'string' ? data.fighterId.trim() : '';
      if (!guestFighterId) {
        sendJson(ws, { type: 'room_error', message: '缺少加入方角色信息' });
        return;
      }
      const hostWs = this.ctx.getWebSockets('host')[0];
      const hostAtt = (hostWs?.deserializeAttachment() as SocketAttachment | null) ?? null;
      if (!hostWs || !hostAtt?.fighterId) {
        sendJson(ws, { type: 'room_error', message: '未找到该房间或房主尚未准备就绪' });
        try {
          ws.close(4004, 'host_not_ready');
        } catch {
          // Ignore
        }
        return;
      }

      const nextGuestAtt: SocketAttachment = {
        ...att,
        fighterId: guestFighterId,
      };
      ws.serializeAttachment(nextGuestAtt);

      const iceServers = await fetchTurnIceServers(this.env);
      const readyPayload: Record<string, unknown> = {
        type: 'room_ready',
        roomCode: att.roomCode,
        p1Id: hostAtt.fighterId,
        p2Id: guestFighterId,
        stageId: hostAtt.stageId ?? 'penacony',
        seed: hostAtt.seed ?? 0x57a44a11,
      };
      if (iceServers && iceServers.length > 0) {
        readyPayload.iceServers = iceServers;
      }
      sendJson(hostWs, readyPayload);
      sendJson(ws, readyPayload);
      return;
    }

    if (msgType === 'p2p_ready') {
      ws.serializeAttachment({ ...att, p2pReady: true } satisfies SocketAttachment);
    }

    if (FORWARD_TYPES.has(msgType)) {
      const peerRole: Role = att.role === 'host' ? 'guest' : 'host';
      const peerWs = this.ctx.getWebSockets(peerRole)[0];
      if (peerWs) {
        sendJson(peerWs, data);
      }
    }
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    this.handleSocketGone(ws, code);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.handleSocketGone(ws, 1006);
  }

  private handleSocketGone(ws: WebSocket, code: number): void {
    const att = (ws.deserializeAttachment() as SocketAttachment | null) ?? null;
    if (!att) return;
    // Expected handoff / validation close codes: don't broadcast peer_left.
    if (code === 4000 || code === 4001 || code === 4004 || code === 4009 || att.p2pReady) {
      return;
    }
    const peerRole: Role = att.role === 'host' ? 'guest' : 'host';
    const peerWs = this.ctx.getWebSockets(peerRole)[0];
    if (!peerWs) return;
    const peerAtt = (peerWs.deserializeAttachment() as SocketAttachment | null) ?? null;
    if (peerAtt?.p2pReady) return;
    sendJson(peerWs, { type: 'peer_left', reason: '对方已断开连接' });
    try {
      peerWs.close(4000, 'peer_left');
    } catch {
      // Ignore
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === '/health' && request.method === 'GET') {
      return new Response(
        JSON.stringify({
          ok: true,
          service: 'ksr-signaling-v1',
          relay: true,
          turnConfigured: Boolean(env.CF_TURN_TOKEN_ID && env.CF_TURN_API_TOKEN),
        }),
        {
          status: 200,
          headers: {
            ...CORS_HEADERS,
            'Content-Type': 'application/json; charset=utf-8',
          },
        },
      );
    }

    if (url.pathname === '/ws') {
      const room = (url.searchParams.get('room') ?? '').toUpperCase();
      const role = url.searchParams.get('role');
      if (!/^[A-Z0-9]{6}$/.test(room)) {
        return new Response('Invalid room code', { status: 400, headers: CORS_HEADERS });
      }
      if (role !== 'host' && role !== 'guest') {
        return new Response('Invalid role', { status: 400, headers: CORS_HEADERS });
      }
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426, headers: CORS_HEADERS });
      }
      const id = env.ROOMS.idFromName(room);
      const stub = env.ROOMS.get(id);
      return stub.fetch(request);
    }

    return new Response('KSR Signaling Worker (endpoints: /health, /ws)', {
      status: 404,
      headers: CORS_HEADERS,
    });
  },
} satisfies ExportedHandler<Env>;
