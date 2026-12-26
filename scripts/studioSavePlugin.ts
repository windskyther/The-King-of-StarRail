import fs from 'node:fs/promises';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

export interface SerializedFrame {
  col: number;
  row: number;
  sheetKey?: string;
  /** Hold duration in pure 12 FPS animation beats (default 1 = 5 sim ticks @ 60 Hz). */
  hold?: number;
  anchorX?: number;
  anchorY?: number;
}

export interface SerializedClip {
  ticksPerFrame: number;
  loop: boolean;
  frames: SerializedFrame[];
}

export interface SerializedManifest {
  fighterId: string;
  sheets: Record<string, string>;
  portraitUrl?: string;
  scale?: number;
  hasNativeKnockdown?: boolean;
  clips: Record<string, SerializedClip>;
}

const ALLOWED_FIGHTERS = new Set(['firefly', 'danheng', 'aglaea', 'feiying', 'march7']);
const ALLOWED_SHEETS = new Set([
  'default',
  's03', 's04', 's05', 's06', 's07', 's08',
  'v2_01', 'v2_02', 'v2_03', 'v2_04', 'v2_05', 'v2_06', 'v2_07', 'v2_08',
  'dh_01', 'dh_02', 'dh_03', 'dh_04', 'dh_05', 'dh_06', 'dh_07',
  'ag_01', 'ag_02', 'ag_03', 'ag_04', 'ag_05', 'ag_06', 'ag_07', 'ag_08',
  'fy_01', 'fy_02', 'fy_03', 'fy_04', 'fy_05', 'fy_06', 'fy_07', 'fy_08', 'fy_09', 'fy_10', 'fy_11',
  'm7_01', 'm7_02', 'm7_03', 'm7_04', 'm7_05', 'ev_06', 'ev_07', 'ev_08', 'ev_09', 'm7_10',
]);

function isIntInRange(val: unknown, min: number, max: number): val is number {
  return typeof val === 'number' && Number.isInteger(val) && val >= min && val <= max;
}

function validateAndSerializeManifests(manifests: SerializedManifest[]): string {
  if (!Array.isArray(manifests) || manifests.length === 0) {
    throw new Error('manifests array is empty');
  }

  const byId = new Map<string, SerializedManifest>();
  for (const m of manifests) {
    if (!m || !ALLOWED_FIGHTERS.has(m.fighterId)) {
      throw new Error(`Unsupported fighterId: ${String(m?.fighterId)}`);
    }
    if (!m.clips || typeof m.clips !== 'object') {
      throw new Error(`Missing clips for ${m.fighterId}`);
    }
    for (const [clipKey, clip] of Object.entries(m.clips)) {
      if (!/^[a-z0-9_]+$/.test(clipKey)) {
        throw new Error(`Invalid clipKey: ${clipKey}`);
      }
      if (!clip || !Array.isArray(clip.frames) || clip.frames.length === 0) {
        throw new Error(`Clip ${m.fighterId}.${clipKey} must have at least 1 frame`);
      }
      if (!isIntInRange(clip.ticksPerFrame, 1, 60)) {
        throw new Error(`Invalid ticksPerFrame on ${m.fighterId}.${clipKey}`);
      }
      for (const f of clip.frames) {
        const sk = f.sheetKey ?? 'default';
        if (!ALLOWED_SHEETS.has(sk)) {
          throw new Error(`Invalid sheetKey "${sk}" on ${m.fighterId}.${clipKey}`);
        }
        const maxCol = sk === 'default' ? 7 : 3;
        if (!isIntInRange(f.col, 0, maxCol) || !isIntInRange(f.row, 0, 3)) {
          throw new Error(`Invalid cell (${f.col},${f.row}) on ${m.fighterId}.${clipKey}`);
        }
        if (f.hold !== undefined && !isIntInRange(f.hold, 1, 30)) {
          throw new Error(`Invalid frame hold on ${m.fighterId}.${clipKey}`);
        }
      }
    }
    byId.set(m.fighterId, m);
  }

  const orderedIds = ['firefly', 'danheng', 'aglaea', 'feiying', 'march7'].filter((id) => byId.has(id));
  if (orderedIds.length < 2) {
    throw new Error('Expected fighter manifests');
  }

  const formatCellCall = (f: SerializedFrame): string => {
    const sk = f.sheetKey && f.sheetKey !== 'default' ? `'${f.sheetKey}'` : 'undefined';
    const hold = f.hold ?? 1;
    const ax = f.anchorX ?? 100;
    const ay = f.anchorY ?? 192;
    const hasCustomAnchor = ax !== 100 || ay !== 192;
    if (hasCustomAnchor) {
      return `cell(${f.col}, ${f.row}, ${sk}, ${hold}, ${ax}, ${ay})`;
    }
    if (hold !== 1) {
      return `cell(${f.col}, ${f.row}, ${sk}, ${hold})`;
    }
    if (sk !== 'undefined') {
      return `cell(${f.col}, ${f.row}, ${sk})`;
    }
    return `cell(${f.col}, ${f.row})`;
  };

  const formatManifestConst = (constName: string, titleComment: string, m: SerializedManifest): string => {
    const sheetsLines = Object.entries(m.sheets)
      .map(([k, v]) => `    ${k}: '${v}',`)
      .join('\n');

    const clipBlocks = Object.entries(m.clips)
      .map(([clipKey, clip]) => {
        const frameLines = clip.frames.map((f) => `        ${formatCellCall(f)},`).join('\n');
        const tpfExpr = clip.ticksPerFrame === 5 ? 'F12' : String(clip.ticksPerFrame);
        return [
          `    ${clipKey}: {`,
          `      frames: [`,
          frameLines,
          `      ],`,
          `      ticksPerFrame: ${tpfExpr},`,
          `      loop: ${clip.loop ? 'true' : 'false'},`,
          `    },`,
        ].join('\n');
      })
      .join('\n');

    return [
      `/**`,
      ` * ${titleComment}`,
      ` */`,
      `export const ${constName}: CharacterSpriteManifest = {`,
      `  fighterId: '${m.fighterId}',`,
      `  sheets: {`,
      sheetsLines,
      `  },`,
      m.portraitUrl ? `  portraitUrl: '${m.portraitUrl}',` : '',
      `  scale: ${m.scale ?? 1},`,
      `  hasNativeKnockdown: ${m.hasNativeKnockdown !== false ? 'true' : 'false'},`,
      `  clips: {`,
      clipBlocks,
      `  },`,
      `};`,
    ]
      .filter(Boolean)
      .join('\n');
  };

  const fireflyBlock = formatManifestConst(
    'FIREFLY_SPRITE_MANIFEST',
    '流萤 (Firefly) — Pure 12 FPS Animation Standard (1 keyframe = 5 logic ticks @ 60 Hz).',
    byId.get('firefly')!,
  );
  const danhengBlock = formatManifestConst(
    'DANHENG_SPRITE_MANIFEST',
    '丹恒 (Dan Heng) — Pure 12 FPS Animation Standard (1 keyframe = 5 logic ticks @ 60 Hz).',
    byId.get('danheng')!,
  );
  const aglaeaManifest = byId.get('aglaea');
  const aglaeaBlock = aglaeaManifest
    ? '\n\n' +
      formatManifestConst(
        'AGLAEA_SPRITE_MANIFEST',
        '阿格莱雅 (Aglaea) & 衣匠 (Garmentmaker) — Pure 12 FPS Animation Standard (1 keyframe = 5 logic ticks @ 60 Hz).',
        aglaeaManifest,
      )
    : '';
  const feiyingManifest = byId.get('feiying');
  const feiyingBlock = feiyingManifest
    ? '\n\n' +
      formatManifestConst(
        'FEIYING_SPRITE_MANIFEST',
        '绯英 (Feiying) — Pure 12 FPS Animation Standard (1 keyframe = 5 logic ticks @ 60 Hz).',
        feiyingManifest,
      )
    : '';
  const march7Manifest = byId.get('march7');
  const march7Block = march7Manifest
    ? '\n\n' +
      formatManifestConst(
        'MARCH7_SPRITE_MANIFEST',
        '三月七·长夜月 (March 7th / Evernight) — Pure 12 FPS Animation Standard (1 keyframe = 5 logic ticks @ 60 Hz).',
        march7Manifest,
      )
    : '';
  const exportList = [
    '  FIREFLY_SPRITE_MANIFEST,',
    '  DANHENG_SPRITE_MANIFEST,',
    ...(aglaeaManifest ? ['  AGLAEA_SPRITE_MANIFEST,'] : []),
    ...(feiyingManifest ? ['  FEIYING_SPRITE_MANIFEST,'] : []),
    ...(march7Manifest ? ['  MARCH7_SPRITE_MANIFEST,'] : []),
  ].join('\n');

  return `import { TICKS_PER_ANIM_FRAME } from '@engine/core/constants';
import type { CharacterSpriteManifest, SpriteFrameRect } from './spriteRegistry';

const CELL = 200;
/** Pure 12 FPS Animation Standard: 1 animation keyframe = 5 simulation ticks @ 60 Hz. */
const F12 = TICKS_PER_ANIM_FRAME;

function cell(
  col: number,
  row: number,
  sheetKey?: string,
  hold = 1,
  anchorX = 100,
  anchorY = 192,
): SpriteFrameRect {
  return {
    x: col * CELL,
    y: row * CELL,
    w: CELL,
    h: CELL,
    ...(sheetKey ? { sheetKey } : {}),
    ...(hold !== 1 ? { hold } : {}),
    anchorX,
    anchorY,
  };
}

${fireflyBlock}

${danhengBlock}${aglaeaBlock}${feiyingBlock}${march7Block}

export const ALL_SPRITE_MANIFESTS: readonly CharacterSpriteManifest[] = [
${exportList}
];
`;
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > 2 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

/**
 * Dev-only Vite middleware plugin enabling one-click save from the in-app 12 FPS Keyframe Workbench
 * directly back into `src/render/spriteManifests.ts`.
 */
export function studioSavePlugin(rootDir: string): Plugin {
  const targetFile = path.resolve(rootDir, 'src/render/spriteManifests.ts');

  return {
    name: 'kosr-studio-save-manifests',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__studio/save-manifests', async (req, res, next) => {
        if (req.method === 'GET') {
          sendJson(res, 200, { ok: true, devSaveAvailable: true, animFps: 12 });
          return;
        }
        if (req.method !== 'POST') {
          next();
          return;
        }
        try {
          const body = (await readJsonBody(req)) as { manifests?: SerializedManifest[] };
          const source = validateAndSerializeManifests(body?.manifests ?? []);
          const tmpFile = `${targetFile}.tmp`;
          await fs.writeFile(tmpFile, source, 'utf-8');
          await fs.rename(tmpFile, targetFile);
          sendJson(res, 200, { ok: true, file: 'src/render/spriteManifests.ts' });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          sendJson(res, 400, { ok: false, error: message });
        }
      });
    },
  };
}
