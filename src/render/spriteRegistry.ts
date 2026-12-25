import { TICKS_PER_ANIM_FRAME } from '@engine/core/constants';

/**
 * Data-driven Multi-Sheet Sprite Registry running on the Pure 12 FPS Animation Standard
 * (`ANIM_FPS = 12`, `TICKS_PER_ANIM_FRAME = 5` sim ticks @ 60 Hz) across modular 200px PNG sheets.
 */
export interface SpriteFrameRect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Optional key inside `manifest.sheets` (defaults to 'default'). */
  sheetKey?: string;
  /** Foot anchor relative to frame top-left in source pixels. Defaults to bottom-center. */
  anchorX?: number;
  anchorY?: number;
  /**
   * Hold duration in pure 12 FPS animation frames (default 1 = 5 sim ticks = 83.33ms).
   * Preferred unit under the 12 FPS animation standard.
   */
  hold?: number;
  /** Optional raw 60 Hz simulation ticks override (takes precedence over `hold` if set). */
  ticks?: number;
}

export interface SpriteClipDef {
  frames: SpriteFrameRect[];
  /** Simulation ticks (at 60 Hz) per 1 animation frame (defaults to TICKS_PER_ANIM_FRAME = 5 -> 12 FPS). */
  ticksPerFrame: number;
  loop: boolean;
}

/** Resolve exact 60 Hz simulation ticks a keyframe holds for under the 12 FPS animation standard. */
export function resolveFrameTicks(frame: SpriteFrameRect, clipTicksPerFrame = TICKS_PER_ANIM_FRAME): number {
  if (frame.ticks !== undefined) {
    return Math.max(1, Math.round(frame.ticks));
  }
  const base = Math.max(1, clipTicksPerFrame || TICKS_PER_ANIM_FRAME);
  return Math.max(1, Math.round((frame.hold ?? 1) * base));
}

/** Compute total clip duration in 60 Hz simulation ticks. */
export function computeClipTotalTicks(clip: SpriteClipDef): number {
  let total = 0;
  for (const f of clip.frames) {
    total += resolveFrameTicks(f, clip.ticksPerFrame);
  }
  return total;
}

export interface CharacterSpriteManifest {
  fighterId: string;
  /** Single-sheet shorthand URL (mapped to sheetKey 'default'). */
  sheetUrl?: string;
  /** Modular multi-sheet map (e.g. { move: '...', combat: '...', skill: '...' }). */
  sheets?: Record<string, string>;
  enhancedSheetUrl?: string;
  portraitUrl?: string;
  ultimateIconUrl?: string;
  /** Logical canvas draw scale (default 1). */
  scale?: number;
  /** True when `knockdown` and `ko` clips contain native hand-drawn horizontal ground poses (skip procedural -75° rotation). */
  hasNativeKnockdown?: boolean;
  clips: Record<string, SpriteClipDef>;
}

export interface ResolvedSpriteFrame {
  image: HTMLImageElement;
  rect: SpriteFrameRect;
  scale: number;
}

interface LoadedManifest {
  manifest: CharacterSpriteManifest;
  originalClips: Record<string, SpriteClipDef>;
  sheets: Map<string, HTMLImageElement>;
  enhancedSheet: HTMLImageElement | null;
  portrait: HTMLImageElement | null;
  ultimateIcon: HTMLImageElement | null;
}

function cloneClipDef(clip: SpriteClipDef): SpriteClipDef {
  return {
    ticksPerFrame: clip.ticksPerFrame,
    loop: clip.loop,
    frames: clip.frames.map((f) => ({ ...f })),
  };
}

function cloneClipsRecord(clips: Record<string, SpriteClipDef>): Record<string, SpriteClipDef> {
  const out: Record<string, SpriteClipDef> = {};
  for (const [k, v] of Object.entries(clips)) {
    out[k] = cloneClipDef(v);
  }
  return out;
}

export class SpriteRegistry {
  private readonly entries = new Map<string, LoadedManifest>();

  registerManifest(manifest: CharacterSpriteManifest): void {
    const originalClips = cloneClipsRecord(manifest.clips);
    const liveManifest: CharacterSpriteManifest = {
      ...manifest,
      clips: cloneClipsRecord(manifest.clips),
    };
    const record: LoadedManifest = {
      manifest: liveManifest,
      originalClips,
      sheets: new Map(),
      enhancedSheet: null,
      portrait: null,
      ultimateIcon: null,
    };
    this.entries.set(manifest.fighterId, record);

    const sheetMap: Record<string, string> = {};
    if (manifest.sheetUrl) {
      sheetMap['default'] = manifest.sheetUrl;
    }
    if (manifest.sheets) {
      Object.assign(sheetMap, manifest.sheets);
    }

    for (const [key, url] of Object.entries(sheetMap)) {
      const img = new Image();
      img.onload = () => {
        record.sheets.set(key, img);
      };
      img.src = url;
    }

    if (manifest.enhancedSheetUrl) {
      const enhImg = new Image();
      enhImg.onload = () => {
        record.enhancedSheet = enhImg;
      };
      enhImg.src = manifest.enhancedSheetUrl;
    }

    if (manifest.portraitUrl) {
      const portImg = new Image();
      portImg.onload = () => {
        record.portrait = portImg;
      };
      portImg.src = manifest.portraitUrl;
    }

    if (manifest.ultimateIconUrl) {
      const ultImg = new Image();
      ultImg.onload = () => {
        record.ultimateIcon = ultImg;
      };
      ultImg.src = manifest.ultimateIconUrl;
    }
  }

  getPortrait(fighterId: string): HTMLImageElement | null {
    return this.entries.get(fighterId)?.portrait ?? null;
  }

  getUltimateIcon(fighterId: string): HTMLImageElement | null {
    return this.entries.get(fighterId)?.ultimateIcon ?? null;
  }

  getManifest(fighterId: string): CharacterSpriteManifest | null {
    return this.entries.get(fighterId)?.manifest ?? null;
  }

  getOriginalClip(fighterId: string, clipKey: string): SpriteClipDef | null {
    const clip = this.entries.get(fighterId)?.originalClips[clipKey];
    return clip ? cloneClipDef(clip) : null;
  }

  /**
   * Live-update a clip's keyframes & timing in memory (immediately reflected in live gameplay).
   */
  updateClipFrames(
    fighterId: string,
    clipKey: string,
    frames: SpriteFrameRect[],
    ticksPerFrame?: number,
    loop?: boolean,
  ): void {
    const record = this.entries.get(fighterId);
    if (!record || frames.length === 0) return;
    const prev = record.manifest.clips[clipKey] ?? record.originalClips[clipKey];
    record.manifest.clips[clipKey] = {
      frames: frames.map((f) => ({ ...f })),
      ticksPerFrame: Math.max(1, ticksPerFrame ?? prev?.ticksPerFrame ?? TICKS_PER_ANIM_FRAME),
      loop: loop ?? prev?.loop ?? false,
    };
  }

  /** Restore a single clip back to the compiled manifest from disk. */
  resetClip(fighterId: string, clipKey: string): void {
    const record = this.entries.get(fighterId);
    const orig = record?.originalClips[clipKey];
    if (record && orig) {
      record.manifest.clips[clipKey] = cloneClipDef(orig);
    }
  }

  /** Restore every clip of a fighter back to the compiled manifest from disk. */
  resetAllClips(fighterId: string): void {
    const record = this.entries.get(fighterId);
    if (!record) return;
    record.manifest.clips = cloneClipsRecord(record.originalClips);
  }

  getSheetImage(fighterId: string, sheetKey = 'default'): HTMLImageElement | null {
    return this.entries.get(fighterId)?.sheets.get(sheetKey) ?? null;
  }

  hasClip(fighterId: string, clipKey: string): boolean {
    return Boolean(this.entries.get(fighterId)?.manifest.clips[clipKey]);
  }

  hasNativeKnockdown(fighterId: string): boolean {
    return Boolean(this.entries.get(fighterId)?.manifest.hasNativeKnockdown);
  }

  resolveFrame(
    fighterId: string,
    clipKey: string,
    actionFrame: number,
    enhanced: boolean,
  ): ResolvedSpriteFrame | null {
    const record = this.entries.get(fighterId);
    if (!record || record.sheets.size === 0) return null;

    const clip = record.manifest.clips[clipKey] ?? record.manifest.clips['idle'];
    if (!clip || clip.frames.length === 0) return null;

    const defaultTicks = Math.max(1, clip.ticksPerFrame || TICKS_PER_ANIM_FRAME);
    let totalDuration = 0;
    for (const f of clip.frames) {
      totalDuration += resolveFrameTicks(f, defaultTicks);
    }
    const clampedTick = Math.max(0, actionFrame);
    const localTick = clip.loop ? clampedTick % totalDuration : Math.min(totalDuration - 1, clampedTick);
    let acc = 0;
    let rect = clip.frames[clip.frames.length - 1];
    for (const f of clip.frames) {
      acc += resolveFrameTicks(f, defaultTicks);
      if (localTick < acc) {
        rect = f;
        break;
      }
    }
    if (!rect) return null;

    const key = rect.sheetKey ?? 'default';
    let image =
      enhanced && record.enhancedSheet && key === 'default'
        ? record.enhancedSheet
        : record.sheets.get(key);

    // Graceful fallback while an auxiliary sheet finishes network load
    if (!image) {
      const fallbackClip = record.manifest.clips['idle'];
      const fallbackRect = fallbackClip?.frames[0];
      if (!fallbackRect) return null;
      const fallbackImg = record.sheets.get(fallbackRect.sheetKey ?? 'default');
      if (!fallbackImg) return null;
      return {
        image: fallbackImg,
        rect: fallbackRect,
        scale: record.manifest.scale ?? 1,
      };
    }

    return {
      image,
      rect,
      scale: record.manifest.scale ?? 1,
    };
  }
}
