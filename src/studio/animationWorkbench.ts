import { ANIM_FPS, SIM_FPS, TICKS_PER_ANIM_FRAME } from '@engine/core/constants';
import { fromFixed } from '@engine/math/fixed';
import type { MoveDef } from '@engine/types/fighter';
import { FIGHTER_LIST, getFighterDef } from '@game/data/roster';
import {
  resolveFrameTicks,
  type SpriteFrameRect,
  type SpriteRegistry,
} from '@render/spriteRegistry';
import { keyIconHtml } from '../ui/keyPrompt';

interface EditableFrame {
  rect: SpriteFrameRect;
  /** Duration in pure 12 FPS beats (1 beat = 1/12s = 5 simulation ticks @ 60 Hz). */
  hold: number;
  enabled: boolean;
  note: string;
}

interface PersistedDraftsPayload {
  version: 2;
  animFps: 12;
  liveSync: boolean;
  drafts: Record<string, EditableFrame[]>;
}

interface ReopenHint {
  fighterId: string;
  clipKey: string;
  banner?: string;
}

interface ClipMeta {
  key: string;
  label: string;
  category: 'move' | 'aerial' | 'attack';
}

type AtlasClickMode = 'replace' | 'insert_after' | 'append';
type BgMode = 'dark' | 'checker' | 'stage' | 'light';

const STORAGE_KEY = 'kosr.workbench.drafts.v2_12fps';
const REOPEN_KEY = 'kosr.studioReopen.v1';
const CELL = 200;

const CLIP_CATALOG: readonly ClipMeta[] = [
  // 基础移动
  { key: 'idle', label: '待机 (Idle)', category: 'move' },
  { key: 'enhanced_idle', label: '强化待机 (Enhanced)', category: 'move' },
  { key: 'walk_f', label: '前进奔跑 (Run F)', category: 'move' },
  { key: 'walk_b', label: '后退步 (Walk B)', category: 'move' },
  { key: 'turn', label: '急停转身 (Turn)', category: 'move' },
  { key: 'dash_f', label: '地面冲刺 (Dash F)', category: 'move' },
  { key: 'dash_b', label: '后撤冲刺 (Dash B)', category: 'move' },
  { key: 'air_dash', label: '空中冲刺 (Air Dash)', category: 'move' },
  { key: 'crouch', label: '下蹲 (Crouch)', category: 'move' },
  // 跳跃与防御/受击
  { key: 'jump_squat', label: '起跳下蹲 (Jump Squat)', category: 'aerial' },
  { key: 'jump_up', label: '跳跃上升 (Jump Up)', category: 'aerial' },
  { key: 'jump_apex', label: '滞空顶点 (Jump Apex)', category: 'aerial' },
  { key: 'jump_fall', label: '跳跃下落 (Jump Fall)', category: 'aerial' },
  { key: 'landing', label: '落地缓冲 (Landing)', category: 'aerial' },
  { key: 'guard', label: '格挡 (Guard)', category: 'aerial' },
  { key: 'blockstun', label: '格挡受击 (Blockstun)', category: 'aerial' },
  { key: 'parry', label: '黄金弹反 (Parry)', category: 'aerial' },
  { key: 'hitstun', label: '受击硬直 (Hitstun)', category: 'aerial' },
  { key: 'weakness_broken', label: '弱点击破 (Break)', category: 'aerial' },
  { key: 'knockdown', label: '倒地 (Knockdown)', category: 'aerial' },
  { key: 'wakeup', label: '起身 (Wakeup)', category: 'aerial' },
  { key: 'ko', label: '死亡倒地 (Death/KO)', category: 'aerial' },
  { key: 'victory', label: '胜利演出 (Victory)', category: 'aerial' },
  // 攻击与技能
  { key: 'light_1', label: '轻攻一段 (Slash 1)', category: 'attack' },
  { key: 'light_2', label: '轻攻二段 (Slash 2)', category: 'attack' },
  { key: 'light_3', label: '轻攻三段 (Cross Slash)', category: 'attack' },
  { key: 'heavy', label: '重攻击 (Heavy)', category: 'attack' },
  { key: 'air_attack', label: '空中攻击 (Air Slash)', category: 'attack' },
  { key: 'skill', label: '战技 (Skill)', category: 'attack' },
  { key: 'enhanced_skill', label: '强化战技 (Enh Skill)', category: 'attack' },
  { key: 'ultimate', label: '终结技 (Ultimate)', category: 'attack' },
  { key: 'wing_overlay', label: '独立红翼层 (Wing VFX)', category: 'attack' },
  { key: 'sword_wave', label: '火焰剑气波 (Sword Wave)', category: 'attack' },
  { key: 'crimson_slash', label: '赤焰刀光层 (Slash VFX)', category: 'attack' },
  { key: 'ult_beam', label: '风压光柱层 (Ult Beam)', category: 'attack' },
  { key: 'wind_blade', label: '翡翠风刃波 (Wind Blade)', category: 'attack' },
  { key: 'puppet_hold', label: '提线操偶 (Puppet Hold)', category: 'attack' },
  { key: 'puppet_summon', label: '衣匠·登场 (Summon)', category: 'attack' },
  { key: 'puppet_idle', label: '衣匠·待机 (Idle)', category: 'attack' },
  { key: 'puppet_glide', label: '衣匠·滑行 (Glide)', category: 'attack' },
  { key: 'puppet_scissor', label: '衣匠·丝控剪击 (Scissor)', category: 'attack' },
  { key: 'puppet_coop', label: '衣匠·协同斩 (Co-op)', category: 'attack' },
  { key: 'puppet_ult', label: '衣匠·大招合击 (Ult)', category: 'attack' },
  { key: 'parry_counter', label: '见切·居合反斩 (Parry Iai)', category: 'attack' },
  { key: 'parry_flash', label: '见切十字爆闪 (Parry Flash)', category: 'attack' },
  { key: 'sakura_mark', label: '绯樱印记/爆斩 (Sakura Mark)', category: 'attack' },
  { key: 'ult_web', label: '空间斩线阵 (Ult Slash Web)', category: 'attack' },
  { key: 'ult_fox', label: '巨型粉红灵狐 (Fox Ult VFX)', category: 'attack' },
  { key: 'ev_idle', label: '长夜月·待机 (Ev Idle)', category: 'move' },
  { key: 'ev_walk_f', label: '长夜月·浮空滑行 (Ev Glide)', category: 'move' },
  { key: 'ev_jump_fall', label: '长夜月·撑伞缓降 (Ev Float)', category: 'aerial' },
  { key: 'ev_dash_f', label: '长夜月·残影冲刺 (Ev Dash)', category: 'move' },
  { key: 'ev_light_1', label: '长夜月·合伞突刺 (Ev L1)', category: 'attack' },
  { key: 'ev_light_2', label: '长夜月·旋伞横扫 (Ev L2)', category: 'attack' },
  { key: 'ev_light_3', label: '长夜月·暗红晶簇 (Ev L3)', category: 'attack' },
  { key: 'ev_air_attack', label: '长夜月·空中伞钻 (Ev Air)', category: 'attack' },
  { key: 'ev_heavy', label: '长夜月·召唤水母 (Ev Heavy)', category: 'attack' },
  { key: 'ev_skill', label: '昼夜反转·破晓 (Ev Switch)', category: 'attack' },
  { key: 'ice_arrow', label: '六相冰箭 (Ice Arrow VFX)', category: 'attack' },
  { key: 'jellyfish', label: '幻影水母 (Jellyfish VFX)', category: 'attack' },
  { key: 'jellyfish_detonate', label: '水母引爆 (Detonate VFX)', category: 'attack' },
  { key: 'ice_mark', label: '冰封留影印记 (Ice Mark VFX)', category: 'attack' },
  { key: 'shutter_switch', label: '快门碎镜 (Shutter Switch)', category: 'attack' },
];

const SHEET_LABELS: Record<string, string> = {
  default: 'base (32f)',
  s03: 's03 移动',
  s04: 's04 冲刺/受击',
  s05: 's05 普攻/重击',
  s06: 's06 弹反/残影/KO',
  s07: 's07 战技/胜利',
  s08: 's08 终结技/光环',
  v2_01: '01 移动/待机',
  v2_02: '02 跳跃/冲刺/弹反',
  v2_03: '03 轻攻1&2/受击',
  v2_04: '04 轻攻3/空攻',
  v2_05: '05 重击/倒地',
  v2_06: '06 战技/大招',
  v2_07: '07 强化战技',
  v2_08: '08 独立红翼/剑气VFX',
  dh_01: '01 移动/待机',
  dh_02: '02 跳跃/冲刺/弹反',
  dh_03: '03 轻攻1&2/受击',
  dh_04: '04 轻攻3/空攻',
  dh_05: '05 重击/倒地',
  dh_06: '06 战技疾雨/大招',
  dh_07: '07 风压光柱/风刃VFX',
  ag_01: '01 移动/待机',
  ag_02: '02 跳跃/滑步/弹反',
  ag_03: '03 轻攻1&2/受击',
  ag_04: '04 轻攻3/空攻',
  ag_05: '05 操偶/换位/倒地',
  ag_06: '06 唤灵/终结技',
  ag_07: '07 衣匠·登场/滑行',
  ag_08: '08 衣匠·剪击/合击',
  fy_01: '01 移动/待机/转向',
  fy_02: '02 跳跃/冲刺/受击格挡',
  fy_03: '03 居合普攻三连',
  fy_04: '04 空攻/弹反/居合一闪',
  fy_05: '05 瞬步战技/见切/胜利',
  fy_06: '06 倒地起身/终结技本体',
  fy_07: '07 见切闪光/樱印/斩线VFX',
  fy_08: '08 巨型粉红灵狐VFX',
  fy_09: '09 空中翻斩/平滑下落',
  fy_10: '10 全腿丝袜奔跑',
  fy_11: '11 360°连贯空翻斩',
  m7_01: '01 三月七·待机/跑步/转向',
  m7_02: '02 三月七·跳跃/冲刺/交替腿',
  m7_03: '03 三月七·弓箭三连/受击',
  m7_04: '04 三月七·空射/蓄力/冰盾',
  m7_05: '05 倒地/快门/双形态切换',
  ev_06: '06 长夜月·待机/浮空/伞降',
  ev_07: '07 长夜月·阳伞三连',
  ev_08: '08 长夜月·空钻/召唤/伞盾',
  ev_09: '09 长夜月·终结技/胜利/格挡',
  m7_10: '10 冰箭/水母/印记/快门VFX',
};

const SPEED_PRESETS = [0.25, 0.5, 1.0, 1.5, 2.0] as const;
const QUICK_NOTE_TAGS = ['需重绘', '动作不连贯', '比例偏大', '位置偏了', '建议删掉', '需加快', '需放慢'] as const;

function cloneFrames(frames: EditableFrame[]): EditableFrame[] {
  return frames.map((f) => ({
    rect: { ...f.rect },
    hold: f.hold,
    enabled: f.enabled,
    note: f.note,
  }));
}

function frameToHoldBeats(rect: SpriteFrameRect, clipTicksPerFrame: number): number {
  if (rect.hold !== undefined) return Math.max(1, Math.round(rect.hold));
  const ticks = resolveFrameTicks(rect, clipTicksPerFrame);
  return Math.max(1, Math.round(ticks / TICKS_PER_ANIM_FRAME));
}

/**
 * Pure 12 FPS Interactive Keyframe Debug Workbench (`动作关键帧调试工作台 · 12 FPS 标准`).
 *
 * - Native 12 FPS beat grid (`1 拍 = 1/12 秒 = 5 逻辑 Tick @ 60 Hz`)
 * - Free add / insert / duplicate / delete / reorder / replace keyframes across all 128 cells
 * - Live real-time apply directly into SpriteRegistry + `localStorage` persistence
 * - One-click atomic write back into `src/render/spriteManifests.ts` via Vite dev middleware
 */
export class AnimationWorkbench {
  private readonly root: HTMLElement;
  private readonly sprites: SpriteRegistry;
  private readonly onClose: () => void;

  private open = false;
  private fighterId = 'danheng';
  private clipKey = 'light_1';
  private activeSheetTab = 's05';
  private atlasClickMode: AtlasClickMode = 'replace';

  // Live sync + save state
  private liveSync = true;
  private statusBanner = '';
  private statusTone: 'ok' | 'warn' | 'err' = 'ok';
  private statusTimer: number | null = null;
  private savingSource = false;

  // Playback state (cursor in 60 Hz sim ticks; 1.0x advances 12 keyframes/sec = 60 ticks/sec)
  private playing = true;
  private loopPlayback = true;
  private speed = 1.0;
  private tickPos = 0;
  private selectedFrameIdx = 0;

  // Visual inspection options
  private zoom = 3;
  private facing: 1 | -1 = 1;
  private bgMode: BgMode = 'dark';
  private showGuides = true;
  private showOnionSkin = true;
  private showHitboxes = true;

  // Working drafts & undo history
  private readonly drafts = new Map<string, EditableFrame[]>();
  private readonly undoStack: Array<{ key: string; frames: EditableFrame[]; selectedIdx: number }> = [];

  // Cached DOM references inside the open modal
  private stageCanvas: HTMLCanvasElement | null = null;
  private stageCtx: CanvasRenderingContext2D | null = null;
  private readoutEl: HTMLElement | null = null;
  private phaseBadgeEl: HTMLElement | null = null;
  private frameCards: HTMLElement[] = [];
  private lastHighlightedIdx = -1;

  constructor(root: HTMLElement, sprites: SpriteRegistry, onClose: () => void) {
    this.root = root;
    this.sprites = sprites;
    this.onClose = onClose;
  }

  hydrateFromStorage(): ReopenHint | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedDraftsPayload>;
        if (parsed && parsed.version === 2 && parsed.drafts && typeof parsed.drafts === 'object') {
          this.liveSync = parsed.liveSync !== false;
          for (const [k, list] of Object.entries(parsed.drafts)) {
            if (Array.isArray(list) && list.length > 0) {
              this.drafts.set(k, cloneFrames(list));
            }
          }
          if (this.liveSync) {
            this.applyAllDraftsToRegistry();
          }
        }
      }
    } catch {
      // Ignore corrupt storage gracefully
    }

    try {
      const reopenRaw = sessionStorage.getItem(REOPEN_KEY);
      if (reopenRaw) {
        sessionStorage.removeItem(REOPEN_KEY);
        const hint = JSON.parse(reopenRaw) as ReopenHint;
        if (hint && hint.fighterId && hint.clipKey) {
          return hint;
        }
      }
    } catch {
      // Ignore storage errors
    }
    return null;
  }

  isOpen(): boolean {
    return this.open;
  }

  show(initialFighterId?: string, initialClipKey?: string, banner?: string): void {
    if (initialFighterId) {
      this.fighterId = initialFighterId;
    }
    if (initialClipKey && this.sprites.getManifest(this.fighterId)?.clips[initialClipKey]) {
      this.clipKey = initialClipKey;
    }
    this.open = true;
    this.tickPos = 0;
    this.selectedFrameIdx = 0;
    this.lastHighlightedIdx = -1;
    this.syncDefaultSheetTab();
    if (banner) {
      this.setBanner(banner, 'ok');
    }
    this.renderUI();
  }

  hide(): void {
    if (!this.open) return;
    this.open = false;
    this.root.innerHTML = '';
    this.stageCanvas = null;
    this.stageCtx = null;
    this.readoutEl = null;
    this.phaseBadgeEl = null;
    this.frameCards = [];
    this.onClose();
  }

  toggle(initialFighterId?: string): void {
    if (this.open) this.hide();
    else this.show(initialFighterId);
  }

  handleKeyDown(e: KeyboardEvent): boolean {
    if (!this.open) return false;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      if (e.code === 'Escape') {
        (e.target as HTMLElement).blur();
      }
      return true;
    }

    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
      e.preventDefault();
      this.undo();
      return true;
    }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') {
      e.preventDefault();
      void this.saveToSource();
      return true;
    }
    if (e.code === 'Escape' || e.code === 'F2') {
      e.preventDefault();
      this.hide();
      return true;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      this.playing = !this.playing;
      this.updateTransportButtons();
      return true;
    }
    if (e.code === 'Delete' || e.code === 'Backspace') {
      e.preventDefault();
      this.deleteFrameAt(this.selectedFrameIdx);
      return true;
    }
    if (e.code === 'ArrowLeft' || e.code === 'Comma') {
      e.preventDefault();
      this.stepFrame(-1);
      return true;
    }
    if (e.code === 'ArrowRight' || e.code === 'Period') {
      e.preventDefault();
      this.stepFrame(1);
      return true;
    }
    if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
      e.preventDefault();
      this.cycleClip(e.code === 'ArrowDown' ? 1 : -1);
      return true;
    }
    return true;
  }

  updateAndRender(deltaMs: number): void {
    if (!this.open || !this.stageCtx || !this.stageCanvas) return;

    const frames = this.getDraftFrames(this.fighterId, this.clipKey);
    const activeEntries = frames
      .map((f, idx) => ({ f, idx }))
      .filter((entry) => entry.f.enabled);

    const totalBeats = activeEntries.reduce((sum, e) => sum + Math.max(1, e.f.hold), 0);
    const totalTicks = totalBeats * TICKS_PER_ANIM_FRAME;

    if (this.playing && totalTicks > 0) {
      const clampedDelta = Math.min(deltaMs, 64);
      this.tickPos += (clampedDelta / (1000 / SIM_FPS)) * this.speed;
      if (this.tickPos >= totalTicks) {
        if (this.loopPlayback) {
          this.tickPos %= totalTicks;
        } else {
          this.tickPos = Math.max(0, totalTicks - 0.001);
          this.playing = false;
          this.updateTransportButtons();
        }
      }
    }

    let curIdx = Math.min(this.selectedFrameIdx, Math.max(0, frames.length - 1));
    let prevIdx = -1;

    if (activeEntries.length > 0 && totalTicks > 0) {
      const t = Math.min(totalTicks - 0.0001, Math.max(0, this.tickPos));
      let acc = 0;
      let activePos = 0;
      for (let i = 0; i < activeEntries.length; i++) {
        const durTicks = Math.max(1, activeEntries[i]!.f.hold) * TICKS_PER_ANIM_FRAME;
        if (t < acc + durTicks || i === activeEntries.length - 1) {
          activePos = i;
          break;
        }
        acc += durTicks;
      }
      curIdx = activeEntries[activePos]!.idx;
      if (activeEntries.length > 1) {
        const prevPos = (activePos - 1 + activeEntries.length) % activeEntries.length;
        prevIdx = activeEntries[prevPos]!.idx;
      }
      if (this.playing) {
        this.selectedFrameIdx = curIdx;
      }
    }

    this.drawStage(frames, curIdx, prevIdx, Math.floor(this.tickPos), totalBeats, totalTicks);
    this.syncTimelineHighlight(curIdx);
  }

  private setBanner(text: string, tone: 'ok' | 'warn' | 'err' = 'ok', autoClearMs = 3600): void {
    this.statusBanner = text;
    this.statusTone = tone;
    const el = this.root.querySelector<HTMLElement>('#wb-status-banner');
    if (el) {
      el.textContent = text;
      el.className = `wb-status-banner show ${tone}`;
    }
    if (this.statusTimer) window.clearTimeout(this.statusTimer);
    if (autoClearMs > 0) {
      this.statusTimer = window.setTimeout(() => {
        this.statusBanner = '';
        const target = this.root.querySelector<HTMLElement>('#wb-status-banner');
        if (target) target.className = 'wb-status-banner';
      }, autoClearMs);
    }
  }

  private getDraftKey(fighterId: string, clipKey: string): string {
    return `${fighterId}:${clipKey}`;
  }

  private getDraftFrames(fighterId: string, clipKey: string): EditableFrame[] {
    const k = this.getDraftKey(fighterId, clipKey);
    const existing = this.drafts.get(k);
    if (existing) return existing;

    const origClip =
      this.sprites.getOriginalClip(fighterId, clipKey) ??
      this.sprites.getManifest(fighterId)?.clips[clipKey];
    if (!origClip) return [];

    const cloned: EditableFrame[] = origClip.frames.map((rect) => ({
      rect: { ...rect },
      hold: frameToHoldBeats(rect, origClip.ticksPerFrame),
      enabled: true,
      note: '',
    }));
    this.drafts.set(k, cloned);
    return cloned;
  }

  private pushUndoSnapshot(): void {
    const key = this.getDraftKey(this.fighterId, this.clipKey);
    const cur = this.getDraftFrames(this.fighterId, this.clipKey);
    this.undoStack.push({
      key,
      frames: cloneFrames(cur),
      selectedIdx: this.selectedFrameIdx,
    });
    if (this.undoStack.length > 35) {
      this.undoStack.shift();
    }
  }

  private undo(): void {
    const snap = this.undoStack.pop();
    if (!snap) {
      this.setBanner('没有可撤销的操作', 'warn', 1800);
      return;
    }
    const [fid, ck] = snap.key.split(':') as [string, string];
    this.drafts.set(snap.key, snap.frames);
    this.fighterId = fid;
    this.clipKey = ck;
    this.selectedFrameIdx = Math.min(snap.selectedIdx, Math.max(0, snap.frames.length - 1));
    this.persistAndSyncClip(fid, ck);
    this.renderUI();
    this.setBanner('已撤销上一步操作', 'ok', 1800);
  }

  private persistDraftsToStorage(): void {
    try {
      const obj: Record<string, EditableFrame[]> = {};
      for (const [k, frames] of this.drafts.entries()) {
        const [fid, ck] = k.split(':') as [string, string];
        if (this.hasUnsavedEdits(fid, ck)) {
          obj[k] = frames;
        }
      }
      const payload: PersistedDraftsPayload = {
        version: 2,
        animFps: 12,
        liveSync: this.liveSync,
        drafts: obj,
      };
      if (Object.keys(obj).length === 0) {
        localStorage.removeItem(STORAGE_KEY);
      } else {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      }
    } catch {
      // Ignore quota / privacy errors
    }
  }

  private applyClipDraftToRegistry(fighterId: string, clipKey: string): void {
    const frames = this.getDraftFrames(fighterId, clipKey);
    const active = frames.filter((f) => f.enabled);
    const effective = active.length > 0 ? active : frames;
    if (effective.length === 0) return;

    const rects: SpriteFrameRect[] = effective.map((f) => {
      const next: SpriteFrameRect = {
        x: f.rect.x,
        y: f.rect.y,
        w: f.rect.w,
        h: f.rect.h,
        ...(f.rect.sheetKey ? { sheetKey: f.rect.sheetKey } : {}),
        ...(f.hold !== 1 ? { hold: Math.max(1, f.hold) } : {}),
        anchorX: f.rect.anchorX ?? 100,
        anchorY: f.rect.anchorY ?? 192,
      };
      return next;
    });
    this.sprites.updateClipFrames(fighterId, clipKey, rects, TICKS_PER_ANIM_FRAME);
  }

  private applyAllDraftsToRegistry(): void {
    for (const key of this.drafts.keys()) {
      const [fid, ck] = key.split(':') as [string, string];
      this.applyClipDraftToRegistry(fid, ck);
    }
  }

  private persistAndSyncClip(fighterId: string, clipKey: string): void {
    this.persistDraftsToStorage();
    if (this.liveSync) {
      this.applyClipDraftToRegistry(fighterId, clipKey);
    }
    this.refreshDirtyIndicators();
  }

  private countModifiedClips(): number {
    let count = 0;
    for (const f of FIGHTER_LIST) {
      for (const c of CLIP_CATALOG) {
        if (this.hasUnsavedEdits(f.id, c.key)) count++;
      }
    }
    return count;
  }

  private refreshDirtyIndicators(): void {
    const dirtyCount = this.countModifiedClips();
    const saveBtn = this.root.querySelector<HTMLButtonElement>('#wb-btn-save-source');
    if (saveBtn && !this.savingSource) {
      saveBtn.textContent = dirtyCount > 0 ? `💾 保存到源码 (${dirtyCount})` : '💾 保存到源码';
      saveBtn.classList.toggle('accent', dirtyCount > 0);
    }
    const curBtn = this.root.querySelector<HTMLButtonElement>(
      `.wb-clip-btn[data-clip="${this.clipKey}"] .wb-clip-meta`,
    );
    if (curBtn) {
      const df = this.getDraftFrames(this.fighterId, this.clipKey);
      const hasEdit = this.hasUnsavedEdits(this.fighterId, this.clipKey);
      curBtn.textContent = `${hasEdit ? '● ' : ''}${df.length}f`;
    }
  }

  private resetCurrentClipDraft(): void {
    this.pushUndoSnapshot();
    const key = this.getDraftKey(this.fighterId, this.clipKey);
    this.drafts.delete(key);
    this.sprites.resetClip(this.fighterId, this.clipKey);
    this.persistDraftsToStorage();
    this.tickPos = 0;
    this.selectedFrameIdx = 0;
    this.lastHighlightedIdx = -1;
    this.renderUI();
    this.setBanner('已还原当前动作到源码版本', 'ok', 2200);
  }

  private deleteFrameAt(idx: number): void {
    const frames = this.getDraftFrames(this.fighterId, this.clipKey);
    if (frames.length <= 1) {
      this.setBanner('每个动作至少需要保留 1 个关键帧', 'warn', 2200);
      return;
    }
    if (idx < 0 || idx >= frames.length) return;
    this.pushUndoSnapshot();
    frames.splice(idx, 1);
    this.selectedFrameIdx = Math.min(idx, frames.length - 1);
    this.persistAndSyncClip(this.fighterId, this.clipKey);
    this.renderFilmstrip(frames);
    this.jumpToFrame(this.selectedFrameIdx, true);
    this.setBanner(`已删除第 #${idx + 1} 帧（可按 Ctrl+Z 撤销）`, 'ok', 2000);
  }

  private duplicateFrameAt(idx: number, atEnd = false): void {
    const frames = this.getDraftFrames(this.fighterId, this.clipKey);
    const src = frames[idx] ?? frames[frames.length - 1];
    if (!src) return;
    this.pushUndoSnapshot();
    const copy: EditableFrame = {
      rect: { ...src.rect },
      hold: src.hold,
      enabled: true,
      note: '',
    };
    const insertIdx = atEnd ? frames.length : idx + 1;
    frames.splice(insertIdx, 0, copy);
    this.selectedFrameIdx = insertIdx;
    this.persistAndSyncClip(this.fighterId, this.clipKey);
    this.renderFilmstrip(frames);
    this.jumpToFrame(insertIdx, true);
  }

  private moveFrame(idx: number, dir: -1 | 1): void {
    const frames = this.getDraftFrames(this.fighterId, this.clipKey);
    const target = idx + dir;
    if (target < 0 || target >= frames.length) return;
    this.pushUndoSnapshot();
    const [item] = frames.splice(idx, 1);
    if (!item) return;
    frames.splice(target, 0, item);
    this.selectedFrameIdx = target;
    this.persistAndSyncClip(this.fighterId, this.clipKey);
    this.renderFilmstrip(frames);
    this.jumpToFrame(target, true);
  }

  private applyAtlasCellPick(rect: SpriteFrameRect, forceAppend: boolean): void {
    const frames = this.getDraftFrames(this.fighterId, this.clipKey);
    this.pushUndoSnapshot();

    const mode: AtlasClickMode = forceAppend ? 'append' : this.atlasClickMode;
    const defaultHold = 1;

    if (mode === 'append' || frames.length === 0) {
      frames.push({ rect: { ...rect }, hold: defaultHold, enabled: true, note: '' });
      this.selectedFrameIdx = frames.length - 1;
    } else if (mode === 'insert_after') {
      const insertAt = Math.min(frames.length, this.selectedFrameIdx + 1);
      frames.splice(insertAt, 0, { rect: { ...rect }, hold: defaultHold, enabled: true, note: '' });
      this.selectedFrameIdx = insertAt;
    } else {
      frames[this.selectedFrameIdx]!.rect = { ...rect };
    }

    this.persistAndSyncClip(this.fighterId, this.clipKey);
    this.renderFilmstrip(frames);
    this.jumpToFrame(this.selectedFrameIdx, true);
  }

  private async saveToSource(): Promise<void> {
    if (this.savingSource) return;
    this.savingSource = true;
    const saveBtn = this.root.querySelector<HTMLButtonElement>('#wb-btn-save-source');
    if (saveBtn) saveBtn.textContent = '⏳ 写入源码中...';

    this.applyAllDraftsToRegistry();

    const manifestsPayload = FIGHTER_LIST.map((fighter) => {
      const manifest = this.sprites.getManifest(fighter.id);
      if (!manifest) throw new Error(`Missing manifest for ${fighter.id}`);

      const clipsOut: Record<
        string,
        {
          ticksPerFrame: number;
          loop: boolean;
          frames: Array<{
            col: number;
            row: number;
            sheetKey?: string;
            hold?: number;
            anchorX?: number;
            anchorY?: number;
          }>;
        }
      > = {};

      for (const [ck, liveClip] of Object.entries(manifest.clips)) {
        const draftKey = this.getDraftKey(fighter.id, ck);
        const draft = this.drafts.get(draftKey);
        const rawFrames: EditableFrame[] = draft
          ? draft
          : liveClip.frames.map((r) => ({
              rect: r,
              hold: frameToHoldBeats(r, liveClip.ticksPerFrame),
              enabled: true,
              note: '',
            }));
        const active = rawFrames.filter((f) => f.enabled);
        const finalFrames = active.length > 0 ? active : rawFrames;

        clipsOut[ck] = {
          ticksPerFrame: TICKS_PER_ANIM_FRAME,
          loop: liveClip.loop,
          frames: finalFrames.map((f) => ({
            col: Math.round(f.rect.x / CELL),
            row: Math.round(f.rect.y / CELL),
            ...(f.rect.sheetKey && f.rect.sheetKey !== 'default' ? { sheetKey: f.rect.sheetKey } : {}),
            ...(f.hold !== 1 ? { hold: Math.max(1, Math.round(f.hold)) } : {}),
            anchorX: f.rect.anchorX ?? 100,
            anchorY: f.rect.anchorY ?? 192,
          })),
        };
      }

      return {
        fighterId: fighter.id,
        sheets: manifest.sheets ?? { default: manifest.sheetUrl ?? '' },
        portraitUrl: manifest.portraitUrl,
        scale: manifest.scale ?? 1,
        hasNativeKnockdown: manifest.hasNativeKnockdown !== false,
        clips: clipsOut,
      };
    });

    try {
      const reopenHint: ReopenHint = {
        fighterId: this.fighterId,
        clipKey: this.clipKey,
        banner: '✓ 已按 12 FPS 标准写入项目源码 src/render/spriteManifests.ts！',
      };
      try {
        sessionStorage.setItem(REOPEN_KEY, JSON.stringify(reopenHint));
      } catch {
        // Ignore
      }

      const res = await fetch('/__studio/save-manifests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ manifests: manifestsPayload }),
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;

      if (!res.ok || !json?.ok) {
        try {
          sessionStorage.removeItem(REOPEN_KEY);
        } catch {
          // Ignore
        }
        throw new Error(json?.error ?? `HTTP ${res.status}`);
      }

      localStorage.removeItem(STORAGE_KEY);
      this.drafts.clear();
      this.setBanner('✓ 已按 12 FPS 标准写入项目源码 src/render/spriteManifests.ts！', 'ok', 4200);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setBanner(
        `写入源码失败（仅本地 npm run dev 支持写文件：${msg}）；修改已保留在浏览器缓存与当前对局中`,
        'warn',
        5500,
      );
    } finally {
      this.savingSource = false;
      this.refreshDirtyIndicators();
    }
  }

  private syncDefaultSheetTab(): void {
    const frames = this.getDraftFrames(this.fighterId, this.clipKey);
    const firstKey = frames[0]?.rect.sheetKey ?? 'default';
    this.activeSheetTab = firstKey;
  }

  private getAvailableClips(): ClipMeta[] {
    const manifest = this.sprites.getManifest(this.fighterId);
    if (!manifest) return [];
    return CLIP_CATALOG.filter((c) => Boolean(manifest.clips[c.key]));
  }

  private cycleClip(dir: 1 | -1): void {
    const clips = this.getAvailableClips();
    if (clips.length === 0) return;
    const idx = clips.findIndex((c) => c.key === this.clipKey);
    const next = clips[(idx + dir + clips.length) % clips.length]!;
    this.selectClip(next.key);
  }

  private selectClip(clipKey: string): void {
    this.clipKey = clipKey;
    this.tickPos = 0;
    this.selectedFrameIdx = 0;
    this.lastHighlightedIdx = -1;
    this.syncDefaultSheetTab();
    this.renderUI();
  }

  private jumpToFrame(frameIdx: number, pause = true): void {
    const frames = this.getDraftFrames(this.fighterId, this.clipKey);
    if (frameIdx < 0 || frameIdx >= frames.length) return;
    this.selectedFrameIdx = frameIdx;
    if (pause) this.playing = false;

    let accTicks = 0;
    for (let i = 0; i < frameIdx; i++) {
      if (frames[i]!.enabled) accTicks += Math.max(1, frames[i]!.hold) * TICKS_PER_ANIM_FRAME;
    }
    this.tickPos = accTicks + 0.01;
    this.lastHighlightedIdx = -1;
    this.updateTransportButtons();
    this.frameCards.forEach((c, i) => c.classList.toggle('selected', i === frameIdx));
    this.renderSelectedInspector();
  }

  private stepFrame(delta: 1 | -1): void {
    const frames = this.getDraftFrames(this.fighterId, this.clipKey);
    if (frames.length === 0) return;
    const nextIdx = (this.selectedFrameIdx + delta + frames.length) % frames.length;
    this.jumpToFrame(nextIdx, true);
  }

  private formatCellTag(rect: SpriteFrameRect): string {
    const sk = rect.sheetKey ?? 'default';
    const shortKey = sk === 'default' ? 'base' : sk;
    const col = Math.round(rect.x / rect.w);
    const row = Math.round(rect.y / rect.h);
    return `${shortKey} (${col},${row})`;
  }

  private getMoveDef(): MoveDef | null {
    const def = getFighterDef(this.fighterId);
    return (def.moves as Record<string, MoveDef | undefined>)[this.clipKey] ?? null;
  }

  private drawStage(
    frames: EditableFrame[],
    curIdx: number,
    prevIdx: number,
    curTick: number,
    totalBeats: number,
    totalTicks: number,
  ): void {
    const ctx = this.stageCtx;
    const canvas = this.stageCanvas;
    if (!ctx || !canvas) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (this.bgMode === 'light') {
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(0, 0, w, h);
    } else if (this.bgMode === 'checker') {
      const sz = 16;
      for (let y = 0; y < h; y += sz) {
        for (let x = 0; x < w; x += sz) {
          ctx.fillStyle = ((x / sz + y / sz) & 1) === 0 ? '#1e293b' : '#334155';
          ctx.fillRect(x, y, sz, sz);
        }
      }
    } else if (this.bgMode === 'stage') {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#131b36');
      grad.addColorStop(0.75, '#2b2440');
      grad.addColorStop(1, '#101424');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    } else {
      ctx.fillStyle = '#0c1222';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 1;
      const step = 10 * this.zoom;
      for (let x = (w / 2) % step; x < w; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = h - 42; y > 0; y -= step) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
    }

    const originX = Math.round(w / 2);
    const originY = Math.round(h - 42);
    const targetH = this.fighterId === 'danheng' ? 86 : 84;

    if (this.showGuides) {
      ctx.strokeStyle = 'rgba(248, 113, 113, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, originY + 0.5);
      ctx.lineTo(w, originY + 0.5);
      ctx.stroke();

      const headLineY = originY - targetH * this.zoom;
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.78)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, headLineY + 0.5);
      ctx.lineTo(w, headLineY + 0.5);
      ctx.stroke();
      ctx.restore();

      ctx.strokeStyle = 'rgba(78, 242, 200, 0.6)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(originX + 0.5, 0);
      ctx.lineTo(originX + 0.5, h);
      ctx.stroke();

      ctx.fillStyle = 'rgba(4, 8, 18, 0.48)';
      ctx.beginPath();
      ctx.ellipse(originX, originY + 2, 22 * this.zoom, 4 * this.zoom, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = '600 11px ui-monospace, SFMono-Regular, monospace';
      ctx.fillStyle = this.bgMode === 'light' ? '#334155' : 'rgba(250, 204, 21, 0.9)';
      ctx.fillText(`基准身高线 ${targetH}px`, 10, Math.max(16, headLineY - 6));
      ctx.fillStyle = this.bgMode === 'light' ? '#b91c1c' : 'rgba(248, 113, 113, 0.9)';
      ctx.fillText('脚底基线 y=192', 10, originY - 6);
    }

    const drawSpriteFrame = (frame: EditableFrame | undefined, alpha: number) => {
      if (!frame) return;
      const sk = frame.rect.sheetKey ?? 'default';
      const img = this.sprites.getSheetImage(this.fighterId, sk);
      if (!img) return;

      const ax = frame.rect.anchorX ?? frame.rect.w / 2;
      const ay = frame.rect.anchorY ?? frame.rect.h - 8;
      // Center-anchored VFX layers (wings, sword wave, flame slashes) float at chest height in preview!
      const isCenteredVfx = ay <= 120;
      const drawY = isCenteredVfx ? originY - Math.round((targetH * 0.52) * this.zoom) : originY;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(originX, drawY);
      ctx.scale(this.facing * this.zoom, this.zoom);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(
        img,
        frame.rect.x,
        frame.rect.y,
        frame.rect.w,
        frame.rect.h,
        -ax,
        -ay,
        frame.rect.w,
        frame.rect.h,
      );
      ctx.restore();
    };

    if (this.showOnionSkin && prevIdx >= 0 && prevIdx !== curIdx) {
      drawSpriteFrame(frames[prevIdx], 0.28);
    }

    drawSpriteFrame(frames[curIdx], 1);

    const move = this.getMoveDef();
    if (this.showHitboxes) {
      const def = getFighterDef(this.fighterId);
      const hb = this.clipKey === 'crouch' ? def.crouchingHurtbox : def.standingHurtbox;
      const drawWorldBox = (
        box: { offsetX: number; offsetY: number; width: number; height: number },
        stroke: string,
        fill: string,
      ) => {
        const bx = fromFixed(box.offsetX);
        const by = fromFixed(box.offsetY);
        const bw = fromFixed(box.width);
        const bh = fromFixed(box.height);
        const rx = this.facing === 1 ? originX + bx * this.zoom : originX - (bx + bw) * this.zoom;
        const ry = originY - (by + bh) * this.zoom;
        ctx.fillStyle = fill;
        ctx.fillRect(rx, ry, bw * this.zoom, bh * this.zoom);
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(rx + 0.5, ry + 0.5, bw * this.zoom, bh * this.zoom);
      };

      drawWorldBox(hb, 'rgba(56, 189, 248, 0.7)', 'rgba(56, 189, 248, 0.1)');

      if (move) {
        const simFrame = curTick + 1;
        for (const hbox of move.hitboxes) {
          if (simFrame >= hbox.startFrame && simFrame <= hbox.endFrame) {
            drawWorldBox(hbox.box, 'rgba(244, 63, 94, 0.95)', 'rgba(244, 63, 94, 0.22)');
          }
        }
      }
    }

    if (this.readoutEl) {
      const curFrame = frames[curIdx];
      const tag = curFrame ? this.formatCellTag(curFrame.rect) : '-';
      const holdBeats = curFrame ? curFrame.hold : 1;
      const effFps = (ANIM_FPS * this.speed).toFixed(1);
      const moveBudget = move ? ` / 招式预算 ${move.totalFrames / TICKS_PER_ANIM_FRAME}拍` : '';
      this.readoutEl.textContent =
        `12 FPS 帧 #${curIdx + 1}/${frames.length} [${tag}] · 停留 ${holdBeats}拍 (${holdBeats * TICKS_PER_ANIM_FRAME}t) · 总长 ${totalBeats}拍 (${totalTicks}t${moveBudget}) · 速度 ${this.speed.toFixed(2)}× (${effFps} FPS)`;
    }

    if (this.phaseBadgeEl) {
      if (move) {
        const simFrame = curTick + 1;
        const beat = Math.floor(curTick / TICKS_PER_ANIM_FRAME) + 1;
        const totalMoveBeats = Math.round(move.totalFrames / TICKS_PER_ANIM_FRAME);
        const firstHit = move.hitboxes[0];
        const inActive = move.hitboxes.some((h) => simFrame >= h.startFrame && simFrame <= h.endFrame);
        if (inActive) {
          this.phaseBadgeEl.textContent = `● 判定帧 ACTIVE (第 ${beat}/${totalMoveBeats} 拍 · t${simFrame})`;
          this.phaseBadgeEl.className = 'wb-phase-badge active';
        } else if (firstHit && simFrame < firstHit.startFrame) {
          this.phaseBadgeEl.textContent = `○ 前摇 STARTUP (第 ${beat}/${totalMoveBeats} 拍 · t${simFrame})`;
          this.phaseBadgeEl.className = 'wb-phase-badge startup';
        } else {
          this.phaseBadgeEl.textContent = `◌ 收招 RECOVERY (第 ${beat}/${totalMoveBeats} 拍 · t${simFrame})`;
          this.phaseBadgeEl.className = 'wb-phase-badge recovery';
        }
      } else {
        this.phaseBadgeEl.textContent = `12 FPS 循环 · ${this.clipKey}`;
        this.phaseBadgeEl.className = 'wb-phase-badge neutral';
      }
    }
  }

  private syncTimelineHighlight(curIdx: number): void {
    if (curIdx === this.lastHighlightedIdx) return;
    if (this.lastHighlightedIdx >= 0 && this.frameCards[this.lastHighlightedIdx]) {
      this.frameCards[this.lastHighlightedIdx]!.classList.remove('playing-now');
    }
    if (this.frameCards[curIdx]) {
      this.frameCards[curIdx]!.classList.add('playing-now');
    }
    this.lastHighlightedIdx = curIdx;
  }

  private updateTransportButtons(): void {
    const playBtn = this.root.querySelector<HTMLButtonElement>('#wb-btn-play');
    if (playBtn) {
      playBtn.textContent = this.playing ? '⏸ 暂停 (Space)' : '▶ 播放 (Space)';
      playBtn.classList.toggle('active', this.playing);
    }
  }

  private hasUnsavedEdits(fighterId: string, clipKey: string): boolean {
    const draft = this.drafts.get(this.getDraftKey(fighterId, clipKey));
    const orig = this.sprites.getOriginalClip(fighterId, clipKey);
    if (!draft || !orig) return false;
    if (draft.length !== orig.frames.length) return true;
    for (let i = 0; i < draft.length; i++) {
      const f = draft[i]!;
      const o = orig.frames[i]!;
      if (!f.enabled || f.note.trim()) return true;
      if (f.hold !== frameToHoldBeats(o, orig.ticksPerFrame)) return true;
      if (this.formatCellTag(f.rect) !== this.formatCellTag(o)) return true;
    }
    return false;
  }

  private buildFeedbackReport(): string {
    const lines: string[] = [];
    lines.push('【12 FPS 动作关键帧调试反馈】（1 拍 = 1/12 秒 = 5 逻辑 Tick）');
    let changeCount = 0;

    for (const fighter of FIGHTER_LIST) {
      const fighterNotes: string[] = [];
      for (const meta of CLIP_CATALOG) {
        const draftKey = this.getDraftKey(fighter.id, meta.key);
        const draft = this.drafts.get(draftKey);
        const origClip = this.sprites.getOriginalClip(fighter.id, meta.key);
        if (!draft || !origClip) continue;

        if (!this.hasUnsavedEdits(fighter.id, meta.key)) continue;

        const enabledFrames = draft.filter((f) => f.enabled);
        const seqText = enabledFrames
          .map((f) => `${this.formatCellTag(f.rect)}${f.hold > 1 ? `×${f.hold}拍` : ''}`)
          .join(' -> ');

        const clipIssues: string[] = [`  序列 (${enabledFrames.length} 关键帧): ${seqText}`];
        draft.forEach((frame, idx) => {
          const orig = origClip.frames[idx];
          const tag = this.formatCellTag(frame.rect);
          const origHold = orig ? frameToHoldBeats(orig, origClip.ticksPerFrame) : frame.hold;
          const origTag = orig ? this.formatCellTag(orig) : null;
          const parts: string[] = [];
          if (!frame.enabled) parts.push('跳过/建议删除');
          if (!origTag) parts.push('新增帧');
          else if (origTag !== tag) parts.push(`替换为 ${tag} (原 ${origTag})`);
          if (origTag && frame.hold !== origHold) parts.push(`停留 ${origHold}拍 -> ${frame.hold}拍`);
          if (frame.note.trim()) parts.push(`备注: ${frame.note.trim()}`);
          if (parts.length > 0) {
            clipIssues.push(`  - 第 #${idx + 1} 帧 [${tag}]: ${parts.join('；')}`);
          }
        });
        if (draft.length < origClip.frames.length) {
          clipIssues.push(`  - 关键帧数从 ${origClip.frames.length} 调整至 ${draft.length}`);
        }

        fighterNotes.push(`▸ ${meta.label} (${meta.key}):\n${clipIssues.join('\n')}`);
        changeCount++;
      }

      if (fighterNotes.length > 0) {
        lines.push(`\n## ${fighter.name} (${fighter.id})`);
        lines.push(...fighterNotes);
      }
    }

    if (changeCount === 0) {
      const frames = this.getDraftFrames(this.fighterId, this.clipKey);
      const cur = frames[this.selectedFrameIdx];
      const fName = getFighterDef(this.fighterId).name;
      lines.push(
        `\n当前定位：${fName} · ${this.clipKey} · 第 #${this.selectedFrameIdx + 1} 帧 [${cur ? this.formatCellTag(cur.rect) : '-'}] (${cur?.hold ?? 1}拍)`,
      );
    }

    return lines.join('\n');
  }

  private renderUI(): void {
    const manifest = this.sprites.getManifest(this.fighterId);
    const clips = this.getAvailableClips();
    const frames = this.getDraftFrames(this.fighterId, this.clipKey);
    const sheetKeys = manifest?.sheets ? Object.keys(manifest.sheets) : ['default'];
    const dirtyCount = this.countModifiedClips();

    const renderClipButtons = (cat: ClipMeta['category'], heading: string) => {
      const items = clips.filter((c) => c.category === cat);
      if (items.length === 0) return '';
      return `
        <div class="wb-cat-label">${heading}</div>
        <div class="wb-clip-list">
          ${items
            .map((c) => {
              const df = this.getDraftFrames(this.fighterId, c.key);
              const hasEdit = this.hasUnsavedEdits(this.fighterId, c.key);
              return `
                <button class="wb-clip-btn ${c.key === this.clipKey ? 'active' : ''}" data-clip="${c.key}">
                  <span class="wb-clip-name">${c.label}</span>
                  <span class="wb-clip-meta">${hasEdit ? '● ' : ''}${df.length}f</span>
                </button>`;
            })
            .join('')}
        </div>`;
    };

    const speedPresetHtml = SPEED_PRESETS.map(
      (s) => `
        <button class="wb-mini-btn ${Math.abs(this.speed - s) < 0.01 ? 'active' : ''}" data-speed="${s}">
          ${s}× (${Math.round(ANIM_FPS * s)}fps)
        </button>`,
    ).join('');

    const zoomHtml = [1, 2, 3, 4]
      .map(
        (z) => `<button class="wb-mini-btn ${this.zoom === z ? 'active' : ''}" data-zoom="${z}">${z}×</button>`,
      )
      .join('');

    const bgHtml: { id: BgMode; label: string }[] = [
      { id: 'dark', label: '暗格' },
      { id: 'checker', label: '透明格' },
      { id: 'stage', label: '夜空' },
      { id: 'light', label: '浅底' },
    ];

    const atlasModes: { id: AtlasClickMode; label: string }[] = [
      { id: 'replace', label: '替换当前帧' },
      { id: 'insert_after', label: '插到后面' },
      { id: 'append', label: '追加末尾' },
    ];

    this.root.innerHTML = `
      <div class="wb-backdrop">
        <div class="wb-shell">
          <div class="wb-topbar">
            <div class="wb-title-group">
              <span class="wb-badge">KEYFRAME STUDIO · 12 FPS</span>
              <h2>动作关键帧调试工作台</h2>
              <span class="wb-hint">${keyIconHtml('space', 'Space', 'sm')} 播放 · ${keyIconHtml('arrow_left', '←', 'sm')}${keyIconHtml('arrow_right', '→', 'sm')} 步进 · ${keyIconHtml('delete', 'Del', 'sm')} 删帧 · ${keyIconHtml('ctrl', 'Ctrl', 'sm')}+${keyIconHtml('z', 'Z', 'sm')} 撤销 · ${keyIconHtml('ctrl', 'Ctrl', 'sm')}+${keyIconHtml('s', 'S', 'sm')} 写源码</span>
            </div>
            <div class="wb-top-actions">
              <button class="tool-btn ${this.liveSync ? 'active' : ''}" id="wb-btn-live-sync" title="开启后每次修改立即生效于对战并自动缓存在浏览器">
                ⚡ 实时应用对战: ${this.liveSync ? '开' : '关'}
              </button>
              <button class="tool-btn" id="wb-btn-undo" title="撤销上一步关键帧编辑 (Ctrl+Z)">⟲ 撤销</button>
              <button class="tool-btn" id="wb-btn-reset-clip" title="还原当前动作到磁盘源码版本">↺ 还原当前</button>
              <button class="tool-btn gold-outline" id="wb-btn-copy-feedback">📋 复制反馈</button>
              <button class="tool-btn ${dirtyCount > 0 ? 'accent' : 'gold-outline'}" id="wb-btn-save-source" title="直接按 12 FPS 标准写入 src/render/spriteManifests.ts (Ctrl+S)">
                ${dirtyCount > 0 ? `💾 保存到源码 (${dirtyCount})` : '💾 保存到源码'}
              </button>
              <button class="tool-btn" id="wb-btn-close">✕ 返回对战 ${keyIconHtml('escape', 'ESC', 'xs')}</button>
            </div>
          </div>

          <div id="wb-status-banner" class="wb-status-banner ${this.statusBanner ? `show ${this.statusTone}` : ''}">${this.statusBanner}</div>

          <div class="wb-body">
            <!-- LEFT: Fighter + Action Catalog -->
            <aside class="wb-sidebar">
              <div class="wb-fighter-tabs">
                ${FIGHTER_LIST.map(
                  (f) => `
                    <button class="wb-fighter-tab ${f.id === this.fighterId ? 'active' : ''}" data-fighter="${f.id}">
                      <img src="./assets/portraits/${f.id}.png" alt="${f.name}" />
                      <div>
                        <strong>${f.name}</strong>
                        <span>${f.englishName}</span>
                      </div>
                    </button>`,
                ).join('')}
              </div>
              <div class="wb-catalog-scroll">
                ${renderClipButtons('attack', '✦ 攻击与技能')}
                ${renderClipButtons('move', '✦ 移动与待机')}
                ${renderClipButtons('aerial', '✦ 跳跃 / 防御 / 受击')}
              </div>
            </aside>

            <!-- CENTER: Stage Preview + Transport + Filmstrip -->
            <section class="wb-main">
              <div class="wb-stage-wrap">
                <div class="wb-stage-hud-top">
                  <span id="wb-phase-badge" class="wb-phase-badge neutral">加载中...</span>
                  <div class="wb-view-toggles">
                    <span class="wb-group-lbl">缩放</span>${zoomHtml}
                    <span class="wb-sep"></span>
                    <span class="wb-group-lbl">背景</span>
                    ${bgHtml
                      .map(
                        (b) =>
                          `<button class="wb-mini-btn ${this.bgMode === b.id ? 'active' : ''}" data-bg="${b.id}">${b.label}</button>`,
                      )
                      .join('')}
                    <span class="wb-sep"></span>
                    <button class="wb-mini-btn ${this.showGuides ? 'active' : ''}" id="wb-tog-guides">标尺</button>
                    <button class="wb-mini-btn ${this.showOnionSkin ? 'active' : ''}" id="wb-tog-onion">洋葱皮</button>
                    <button class="wb-mini-btn ${this.showHitboxes ? 'active' : ''}" id="wb-tog-hitboxes">判定框</button>
                    <button class="wb-mini-btn" id="wb-tog-facing">朝向: ${this.facing === 1 ? '右 →' : '← 左'}</button>
                  </div>
                </div>

                <canvas id="wb-stage-canvas" width="540" height="330"></canvas>
                <div id="wb-readout" class="wb-readout">准备就绪</div>
              </div>

              <!-- Playback Transport + Speed Bar -->
              <div class="wb-transport">
                <div class="wb-transport-left">
                  <button class="tool-btn ${this.playing ? 'active' : ''}" id="wb-btn-play">
                    ${this.playing ? '⏸ 暂停 (Space)' : '▶ 播放 (Space)'}
                  </button>
                  <button class="tool-btn" id="wb-btn-prev" title="上一关键帧 (←)">⏮ 上一帧</button>
                  <button class="tool-btn" id="wb-btn-next" title="下一关键帧 (→)">⏭ 下一帧</button>
                  <button class="tool-btn ${this.loopPlayback ? 'active' : ''}" id="wb-btn-loop">
                    🔁 循环: ${this.loopPlayback ? '开' : '关'}
                  </button>
                </div>
                <div class="wb-speed-controls">
                  <span class="wb-group-lbl">播放速率</span>
                  ${speedPresetHtml}
                  <input id="wb-speed-slider" type="range" min="0.1" max="2.5" step="0.05" value="${this.speed}" />
                  <span id="wb-speed-val" class="wb-speed-val">${(ANIM_FPS * this.speed).toFixed(1)} FPS</span>
                </div>
              </div>

              <!-- Bottom Interactive Keyframe Filmstrip -->
              <div class="wb-filmstrip-section">
                <div class="wb-filmstrip-header">
                  <span>✦ 12 FPS 关键帧时间轴（每 1 拍 = 1/12 秒 = 5 逻辑 Tick，支持自由增删、调序与拍数微调）</span>
                  <div class="wb-filmstrip-tools">
                    <span id="wb-selected-inspector" class="wb-inspector-inline"></span>
                    <button class="wb-mini-btn active" id="wb-btn-append-frame" title="复制当前帧追加到末尾">＋ 追加新帧</button>
                  </div>
                </div>
                <div id="wb-filmstrip" class="wb-filmstrip"></div>
              </div>
            </section>

            <!-- RIGHT: Selected Frame Notes + 128-Frame Atlas Picker -->
            <aside class="wb-inspector-panel">
              <div class="wb-panel-block">
                <div class="wb-panel-title">✦ 当前帧标记 / 反馈备注</div>
                <div id="wb-note-box" class="wb-note-box"></div>
              </div>

              <div class="wb-panel-block wb-atlas-block">
                <div class="wb-panel-title">✦ 全图集素材库</div>
                <div class="wb-atlas-mode-row">
                  <span class="wb-group-lbl">点击行为</span>
                  ${atlasModes
                    .map(
                      (m) =>
                        `<button class="wb-mini-btn ${this.atlasClickMode === m.id ? 'active' : ''}" data-atlas-mode="${m.id}">${m.label}</button>`,
                    )
                    .join('')}
                </div>
                <div class="wb-sheet-tabs">
                  ${sheetKeys
                    .map(
                      (sk) =>
                        `<button class="wb-mini-btn ${sk === this.activeSheetTab ? 'active' : ''}" data-sheet="${sk}">${SHEET_LABELS[sk] ?? sk}</button>`,
                    )
                    .join('')}
                </div>
                <div id="wb-atlas-grid" class="wb-atlas-grid"></div>
              </div>
            </aside>
          </div>
        </div>
      </div>
    `;

    this.stageCanvas = this.root.querySelector<HTMLCanvasElement>('#wb-stage-canvas');
    this.stageCtx = this.stageCanvas?.getContext('2d') ?? null;
    this.readoutEl = this.root.querySelector<HTMLElement>('#wb-readout');
    this.phaseBadgeEl = this.root.querySelector<HTMLElement>('#wb-phase-badge');

    this.bindEvents();
    this.renderFilmstrip(frames);
    this.renderSelectedInspector();
    this.renderAtlasGrid();
  }

  private bindEvents(): void {
    this.root.querySelector('#wb-btn-close')?.addEventListener('click', () => this.hide());
    this.root.querySelector('#wb-btn-undo')?.addEventListener('click', () => this.undo());
    this.root.querySelector('#wb-btn-reset-clip')?.addEventListener('click', () => this.resetCurrentClipDraft());
    this.root.querySelector('#wb-btn-save-source')?.addEventListener('click', () => void this.saveToSource());

    this.root.querySelector('#wb-btn-live-sync')?.addEventListener('click', () => {
      this.liveSync = !this.liveSync;
      if (this.liveSync) {
        this.applyAllDraftsToRegistry();
        this.setBanner('已开启实时应用：关闭工作台后对战将直接使用你调整后的 12 FPS 关键帧', 'ok', 2800);
      } else {
        for (const f of FIGHTER_LIST) this.sprites.resetAllClips(f.id);
        this.setBanner('已关闭实时应用：对战恢复使用磁盘源码版本（工作台内草稿仍保留）', 'warn', 2800);
      }
      this.persistDraftsToStorage();
      this.renderUI();
    });

    this.root.querySelector('#wb-btn-copy-feedback')?.addEventListener('click', async () => {
      const report = this.buildFeedbackReport();
      try {
        await navigator.clipboard.writeText(report);
        this.setBanner('✓ 12 FPS 调试反馈已复制到剪贴板，可直接粘贴发给我', 'ok', 2800);
      } catch {
        window.prompt('复制以下调试反馈发给我即可：', report);
      }
    });

    this.root.querySelector('#wb-btn-append-frame')?.addEventListener('click', () => {
      this.duplicateFrameAt(this.selectedFrameIdx, true);
    });

    this.root.querySelectorAll<HTMLButtonElement>('.wb-fighter-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.fighter ?? 'firefly';
        if (id === this.fighterId) return;
        this.fighterId = id;
        this.tickPos = 0;
        this.selectedFrameIdx = 0;
        this.lastHighlightedIdx = -1;
        this.syncDefaultSheetTab();
        this.renderUI();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('.wb-clip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.clip;
        if (key) this.selectClip(key);
      });
    });

    this.root.querySelector('#wb-btn-play')?.addEventListener('click', () => {
      this.playing = !this.playing;
      this.updateTransportButtons();
    });
    this.root.querySelector('#wb-btn-prev')?.addEventListener('click', () => this.stepFrame(-1));
    this.root.querySelector('#wb-btn-next')?.addEventListener('click', () => this.stepFrame(1));
    this.root.querySelector('#wb-btn-loop')?.addEventListener('click', () => {
      this.loopPlayback = !this.loopPlayback;
      this.renderUI();
    });

    const speedSlider = this.root.querySelector<HTMLInputElement>('#wb-speed-slider');
    const speedVal = this.root.querySelector<HTMLElement>('#wb-speed-val');
    speedSlider?.addEventListener('input', () => {
      this.speed = Number(speedSlider.value);
      if (speedVal) speedVal.textContent = `${(ANIM_FPS * this.speed).toFixed(1)} FPS`;
      this.root.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) => {
        b.classList.toggle('active', Math.abs(Number(b.dataset.speed) - this.speed) < 0.01);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.speed = Number(btn.dataset.speed ?? 1);
        if (speedSlider) speedSlider.value = String(this.speed);
        if (speedVal) speedVal.textContent = `${(ANIM_FPS * this.speed).toFixed(1)} FPS`;
        this.root.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-zoom]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.zoom = Number(btn.dataset.zoom ?? 3);
        this.renderUI();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-bg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.bgMode = (btn.dataset.bg as BgMode) ?? 'dark';
        this.renderUI();
      });
    });

    this.root.querySelector('#wb-tog-guides')?.addEventListener('click', () => {
      this.showGuides = !this.showGuides;
      this.renderUI();
    });
    this.root.querySelector('#wb-tog-onion')?.addEventListener('click', () => {
      this.showOnionSkin = !this.showOnionSkin;
      this.renderUI();
    });
    this.root.querySelector('#wb-tog-hitboxes')?.addEventListener('click', () => {
      this.showHitboxes = !this.showHitboxes;
      this.renderUI();
    });
    this.root.querySelector('#wb-tog-facing')?.addEventListener('click', () => {
      this.facing = this.facing === 1 ? -1 : 1;
      this.renderUI();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-atlas-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.atlasClickMode = (btn.dataset.atlasMode as AtlasClickMode) ?? 'replace';
        this.root.querySelectorAll<HTMLButtonElement>('[data-atlas-mode]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-sheet]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeSheetTab = btn.dataset.sheet ?? 'default';
        this.root.querySelectorAll<HTMLButtonElement>('[data-sheet]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        this.renderAtlasGrid();
      });
    });
  }

  private drawThumbnail(canvas: HTMLCanvasElement, rect: SpriteFrameRect): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const img = this.sprites.getSheetImage(this.fighterId, rect.sheetKey ?? 'default');
    if (!img) {
      window.setTimeout(() => this.drawThumbnail(canvas, rect), 180);
      return;
    }
    const isCenteredVfx = (rect.anchorY ?? 192) <= 120;
    const sx = rect.x + 40;
    const sy = isCenteredVfx ? rect.y + 40 : rect.y + 78;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, sx, sy, 120, 120, 0, 0, canvas.width, canvas.height);
  }

  private renderFilmstrip(frames: EditableFrame[]): void {
    const strip = this.root.querySelector<HTMLElement>('#wb-filmstrip');
    if (!strip) return;
    strip.innerHTML = '';
    this.frameCards = [];
    this.lastHighlightedIdx = -1;

    frames.forEach((frame, idx) => {
      const card = document.createElement('div');
      card.className = `wb-frame-card ${!frame.enabled ? 'disabled' : ''} ${idx === this.selectedFrameIdx ? 'selected' : ''} ${frame.note.trim() ? 'has-note' : ''}`;

      const tag = this.formatCellTag(frame.rect);
      const canDelete = frames.length > 1;
      card.innerHTML = `
        <div class="wb-frame-top">
          <span class="wb-frame-num">#${idx + 1}</span>
          <div class="wb-frame-top-btns">
            <button class="wb-frame-skip" title="${frame.enabled ? '临时跳过此帧' : '恢复启用此帧'}">${frame.enabled ? '👁' : '🚫'}</button>
            <button class="wb-frame-del" ${canDelete ? '' : 'disabled'} title="删除此关键帧 (Delete)">🗑</button>
          </div>
        </div>
        <canvas class="wb-thumb" width="72" height="72"></canvas>
        <div class="wb-frame-tag">${tag}</div>
        <div class="wb-frame-order">
          <button class="wb-ord-left" ${idx === 0 ? 'disabled' : ''} title="左移一位">◀</button>
          <button class="wb-ord-dup" title="复制并插入到后面">＋</button>
          <button class="wb-ord-right" ${idx === frames.length - 1 ? 'disabled' : ''} title="右移一位">▶</button>
        </div>
        <div class="wb-frame-ticks">
          <button class="wb-tick-dec" title="减少 1 拍 (5 ticks)">-</button>
          <span>${frame.hold}拍</span>
          <button class="wb-tick-inc" title="增加 1 拍 (5 ticks)">+</button>
        </div>
      `;

      const thumb = card.querySelector<HTMLCanvasElement>('.wb-thumb')!;
      this.drawThumbnail(thumb, frame.rect);

      card.addEventListener('click', (ev) => {
        const t = ev.target as HTMLElement;
        if (t.closest('button')) return;
        this.jumpToFrame(idx, true);
      });

      card.querySelector('.wb-frame-skip')?.addEventListener('click', () => {
        this.pushUndoSnapshot();
        frame.enabled = !frame.enabled;
        this.persistAndSyncClip(this.fighterId, this.clipKey);
        this.renderFilmstrip(frames);
        this.renderSelectedInspector();
      });

      card.querySelector('.wb-frame-del')?.addEventListener('click', () => {
        this.deleteFrameAt(idx);
      });

      card.querySelector('.wb-ord-left')?.addEventListener('click', () => {
        this.moveFrame(idx, -1);
      });

      card.querySelector('.wb-ord-right')?.addEventListener('click', () => {
        this.moveFrame(idx, 1);
      });

      card.querySelector('.wb-ord-dup')?.addEventListener('click', () => {
        this.duplicateFrameAt(idx, false);
      });

      card.querySelector('.wb-tick-dec')?.addEventListener('click', () => {
        this.pushUndoSnapshot();
        frame.hold = Math.max(1, frame.hold - 1);
        this.persistAndSyncClip(this.fighterId, this.clipKey);
        this.renderFilmstrip(frames);
        this.renderSelectedInspector();
      });

      card.querySelector('.wb-tick-inc')?.addEventListener('click', () => {
        this.pushUndoSnapshot();
        frame.hold = Math.min(24, frame.hold + 1);
        this.persistAndSyncClip(this.fighterId, this.clipKey);
        this.renderFilmstrip(frames);
        this.renderSelectedInspector();
      });

      strip.appendChild(card);
      this.frameCards.push(card);
    });
  }

  private renderSelectedInspector(): void {
    const frames = this.getDraftFrames(this.fighterId, this.clipKey);
    const frame = frames[this.selectedFrameIdx];
    const inline = this.root.querySelector<HTMLElement>('#wb-selected-inspector');
    const noteBox = this.root.querySelector<HTMLElement>('#wb-note-box');

    if (!frame) {
      if (inline) inline.textContent = '';
      if (noteBox) noteBox.innerHTML = '<div class="wb-empty">无关键帧</div>';
      return;
    }

    const tag = this.formatCellTag(frame.rect);
    if (inline) {
      inline.textContent = `选中：#${this.selectedFrameIdx + 1}/${frames.length} [${tag}] · ${frame.hold}拍 (${frame.hold * TICKS_PER_ANIM_FRAME}t)`;
    }

    if (!noteBox) return;
    noteBox.innerHTML = `
      <div class="wb-note-meta">
        <strong>第 #${this.selectedFrameIdx + 1} 帧</strong>
        <code>${tag}</code>
        <span>${frame.hold}拍 (${frame.hold * TICKS_PER_ANIM_FRAME}t)</span>
      </div>
      <div class="wb-quick-tags">
        ${QUICK_NOTE_TAGS.map((t) => `<button class="wb-tag-pill" data-tag="${t}">+ ${t}</button>`).join('')}
      </div>
      <textarea id="wb-note-input" rows="2" placeholder="输入对这一帧的微调意见（如：剑光偏左 / 头偏大 / 建议重绘）...">${frame.note}</textarea>
    `;

    const textarea = noteBox.querySelector<HTMLTextAreaElement>('#wb-note-input');
    textarea?.addEventListener('input', () => {
      frame.note = textarea.value;
      this.persistDraftsToStorage();
      this.frameCards[this.selectedFrameIdx]?.classList.toggle('has-note', Boolean(frame.note.trim()));
      this.refreshDirtyIndicators();
    });

    noteBox.querySelectorAll<HTMLButtonElement>('.wb-tag-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = btn.dataset.tag ?? '';
        if (!t) return;
        frame.note = frame.note.trim() ? `${frame.note.trim()}，${t}` : t;
        if (textarea) textarea.value = frame.note;
        this.persistDraftsToStorage();
        this.frameCards[this.selectedFrameIdx]?.classList.toggle('has-note', true);
        this.refreshDirtyIndicators();
      });
    });
  }

  private renderAtlasGrid(): void {
    const grid = this.root.querySelector<HTMLElement>('#wb-atlas-grid');
    if (!grid) return;
    grid.innerHTML = '';

    const sk = this.activeSheetTab;
    const loadedImg = this.sprites.getSheetImage(this.fighterId, sk);
    const cols = loadedImg
      ? Math.max(4, Math.round(loadedImg.naturalWidth / CELL))
      : sk === 'default'
        ? 8
        : 4;
    const rows = loadedImg ? Math.max(4, Math.round(loadedImg.naturalHeight / CELL)) : 4;
    grid.style.gridTemplateColumns = 'repeat(4, 1fr)';

    const isVfxSheet = sk === 'v2_08';
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const rect: SpriteFrameRect = {
          x: c * CELL,
          y: r * CELL,
          w: CELL,
          h: CELL,
          ...(sk === 'default' ? {} : { sheetKey: sk }),
          anchorX: 100,
          anchorY: isVfxSheet ? 100 : 192,
        };
        const btn = document.createElement('button');
        btn.className = 'wb-atlas-cell';
        const shortTag = `${sk === 'default' ? 'base' : sk} (${c},${r})`;
        btn.title = `${shortTag} — 按上方“点击行为”替换/插入/追加（Shift+点击强制追加到末尾）`;
        btn.innerHTML = `
          <canvas width="64" height="64"></canvas>
          <span>(${c},${r})</span>
        `;
        const cvs = btn.querySelector<HTMLCanvasElement>('canvas')!;
        this.drawThumbnail(cvs, rect);

        btn.addEventListener('click', (ev) => {
          this.applyAtlasCellPick(rect, ev.shiftKey);
        });

        grid.appendChild(btn);
      }
    }
  }
}
