/**
 * Pairing code codec for serverless WebRTC signaling.
 * Encodes an SDP Offer/Answer plus minimal match metadata into a compact,
 * copy-pasteable `KSR1:...` string (with deflate-raw compression when available).
 */

export interface PairingMetadata {
  fighterId: string;
  stageId?: string;
  seed?: number;
  roomCode?: string;
}

export interface PairingPayload {
  v: 1;
  t: 'offer' | 'answer';
  /** Compact SDP string */
  s: string;
  m: PairingMetadata;
}

export const PAIRING_PREFIX = 'KSR1:';
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Generate a human-friendly 6-character room code (no ambiguous 0/O/1/I). */
export function generateRoomCode(): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let code = '';
  for (let i = 0; i < bytes.length; i++) {
    code += ROOM_CODE_ALPHABET[bytes[i]! % ROOM_CODE_ALPHABET.length];
  }
  return code;
}

/** Normalize user-entered 6-char room code. */
export function normalizeRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

export function isShortRoomCode(raw: string): boolean {
  const trimmed = raw.trim().toUpperCase();
  return /^[A-Z0-9]{6}$/.test(trimmed);
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  const b64 = btoa(binary);
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const normalized = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function transformDeflateStream(
  stream: CompressionStream | DecompressionStream,
  data: Uint8Array,
): Promise<Uint8Array> {
  // Start consuming `readable` BEFORE writing to `writable` so large SDPs (>2 KB)
  // never hit a WHATWG Streams backpressure deadlock in Chromium.
  const readPromise = new Response(stream.readable).arrayBuffer();
  const writer = stream.writable.getWriter();
  const writePromise = (async () => {
    await writer.write(new Uint8Array(data));
    await writer.close();
  })();
  const [buf] = await Promise.all([readPromise, writePromise]);
  return new Uint8Array(buf);
}

async function compressDeflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    return await transformDeflateStream(new CompressionStream('deflate-raw'), data);
  } catch {
    return null;
  }
}

async function decompressDeflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    return await transformDeflateStream(new DecompressionStream('deflate-raw'), data);
  } catch {
    return null;
  }
}

/**
 * Encode a pairing payload into `KSR1:z:<base64url>` (deflate-raw) or
 * `KSR1:r:<base64url>` (raw UTF-8 fallback when CompressionStream is unavailable).
 */
export async function encodePairingCode(payload: PairingPayload): Promise<string> {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(payload));
  const compressed = await compressDeflateRaw(jsonBytes);
  if (compressed && compressed.length < jsonBytes.length) {
    return `${PAIRING_PREFIX}z:${bytesToBase64Url(compressed)}`;
  }
  return `${PAIRING_PREFIX}r:${bytesToBase64Url(jsonBytes)}`;
}

/**
 * Decode and validate a `KSR1:...` pairing code. Throws a descriptive Error on invalid input.
 */
export async function decodePairingCode(rawInput: string): Promise<PairingPayload> {
  const prefixIdx = rawInput.indexOf(PAIRING_PREFIX);
  const sliced = prefixIdx >= 0 ? rawInput.slice(prefixIdx) : rawInput;
  const cleaned = sliced
    .trim()
    .replace(/["'`\u4e00-\u9fff\uff00-\uffef]+$/g, '')
    .replace(/\s+/g, '');
  if (!cleaned.startsWith(PAIRING_PREFIX)) {
    throw new Error('配对码格式无效，应以 KSR1: 开头');
  }

  const body = cleaned.slice(PAIRING_PREFIX.length);
  const colonIdx = body.indexOf(':');
  if (colonIdx !== 1) {
    throw new Error('配对码缺少压缩标识，请确认是否完整复制');
  }

  const mode = body[0];
  const encoded = body.slice(2);
  if (!encoded) {
    throw new Error('配对码内容为空');
  }

  let rawBytes: Uint8Array;
  try {
    rawBytes = base64UrlToBytes(encoded);
  } catch {
    throw new Error('配对码 Base64 解码失败，请确认是否完整复制');
  }

  let jsonBytes: Uint8Array;
  if (mode === 'z') {
    const decompressed = await decompressDeflateRaw(rawBytes);
    if (!decompressed) {
      throw new Error('当前浏览器不支持解压该配对码（缺少 DecompressionStream）');
    }
    jsonBytes = decompressed;
  } else if (mode === 'r') {
    jsonBytes = rawBytes;
  } else {
    throw new Error(`未知的配对码编码格式: ${mode}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(jsonBytes));
  } catch {
    throw new Error('配对码 JSON 内容损坏');
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    (parsed as PairingPayload).v !== 1 ||
    ((parsed as PairingPayload).t !== 'offer' && (parsed as PairingPayload).t !== 'answer') ||
    typeof (parsed as PairingPayload).s !== 'string' ||
    !(parsed as PairingPayload).m ||
    typeof (parsed as PairingPayload).m.fighterId !== 'string'
  ) {
    throw new Error('配对码数据结构不符合协议要求');
  }

  const payload = parsed as PairingPayload;
  const cleanMeta: PairingMetadata = {
    fighterId: payload.m.fighterId.trim(),
  };
  if (typeof payload.m.stageId === 'string' && payload.m.stageId.trim()) {
    cleanMeta.stageId = payload.m.stageId.trim();
  }
  if (typeof payload.m.seed === 'number' && Number.isFinite(payload.m.seed)) {
    cleanMeta.seed = payload.m.seed >>> 0;
  }
  if (typeof payload.m.roomCode === 'string') {
    const normRoom = normalizeRoomCode(payload.m.roomCode);
    if (normRoom) cleanMeta.roomCode = normRoom;
  }

  return {
    v: 1,
    t: payload.t,
    s: payload.s,
    m: cleanMeta,
  };
}
