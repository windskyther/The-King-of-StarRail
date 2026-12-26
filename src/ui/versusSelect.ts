import type { SynthAudio } from '@audio/synthAudio';
import { fromFixed } from '@engine/math/fixed';
import type { ElementType, FighterDef, PathType } from '@engine/types/fighter';
import type { StageDef } from '@engine/types/stage';
import { FIGHTER_LIST } from '@game/data/roster';
import { STAGE_LIST } from '@game/data/stages';
import type { LobbySyncMessage } from '@game/net/onlinePeer';
import type { PlayMode } from '@game/session/gameSession';
import type { PlayerIndex } from '@engine/types/state';
import type { SpriteRegistry } from '@render/spriteRegistry';
import { keyIconHtml } from './keyPrompt';

type SelectPhase = 'character' | 'stage';

interface RosterSlot {
  kind: 'fighter' | 'random' | 'soon';
  id: string;
  label: string;
  sub: string;
  portraitUrl?: string;
  fighter?: FighterDef;
}

interface StageSlot {
  kind: 'stage' | 'random';
  id: string;
  name: string;
  subtitle: string;
  englishName: string;
  backgroundUrl?: string;
  platformCount?: number;
  bouncePadCount?: number;
  stageDef?: StageDef;
  accentColor: string;
}

export interface VersusSelectCallbacks {
  onConfirm: (p1Id: string, p2Id: string, stageId: string) => void;
  onClose: () => void;
  onOnlineMessage?: (msg: LobbySyncMessage) => void;
  onOnlineConfirm?: (p1Id: string, p2Id: string, stageId: string, seed: number) => void;
  onOnlineCancel?: () => void;
}

const ELEMENT_LABEL: Record<ElementType, { text: string; color: string }> = {
  fire: { text: '火', color: '#ff6b35' },
  wind: { text: '风', color: '#34d399' },
  physical: { text: '物理', color: '#cbd5e1' },
  ice: { text: '冰', color: '#60a5fa' },
  lightning: { text: '雷', color: '#c084fc' },
  quantum: { text: '量子', color: '#818cf8' },
  imaginary: { text: '虚数', color: '#fbbf24' },
};

const PATH_LABEL: Record<PathType, string> = {
  destruction: '毁灭',
  hunt: '巡猎',
  erudition: '智识',
  harmony: '同谐',
  nihility: '虚无',
  preservation: '存护',
  abundance: '丰饶',
  remembrance: '记忆',
  elation: '欢愉',
};

const FIGHTER_STYLE_META: Record<
  string,
  { atk: number; spd: number; tech: number; specialTip: string }
> = {
  firefly: {
    atk: 92,
    spd: 82,
    tech: 74,
    specialTip: '终结技展开赤红机甲光翼，强化战技发射青芯赤焰剑气波',
  },
  danheng: {
    atk: 80,
    spd: 90,
    tech: 84,
    specialTip: '中距离长枪牵制，疾雨多段穿刺衔接翡翠风刃与龙影光柱',
  },
  aglaea: {
    atk: 78,
    spd: 88,
    tech: 96,
    specialTip: '3点唤灵衣匠(500血霸体)，长按重击操偶、点按无敌换位穿刺',
  },
  feiying: {
    atk: 88,
    spd: 94,
    tech: 95,
    specialTip: '150ms见切弹反双倍爆斩，终结技唤出巨型粉红灵狐与漫天空间樱斩',
  },
  march7: {
    atk: 84,
    spd: 88,
    tech: 94,
    specialTip: '战技2点入夜/0点破晓，长夜月重击1点唤水母(耗忆质全图追踪引爆)',
  },
};

const MODE_BADGE: Record<PlayMode, string> = {
  '2p': '2P VERSUS · 双人对战',
  cpu: '1P vs CPU · 街机挑战',
  training: 'TRAINING · 自由练习',
  online: 'ONLINE P2P · 配对码联机',
};

/**
 * KOF / Bleach vs Naruto (拳皇 / 死神VS火影) inspired Arcade Character & Stage Select Screen:
 * - Phase 1 (CHARACTER SELECT): Dual live-animated 12 FPS pixel sprite showcases (P1 left, P2 right)
 *   flanking a shared portrait roster grid with simultaneous P1 (cyan) & P2 (crimson) cursors,
 *   Random slot, lock-in victory flourish, and keyboard + mouse support.
 * - Phase 2 (STAGE SELECT): Big 16:9 pixel-stage showcase with interactive platform-tier preview,
 *   P1 vs P2 matchup bar, bottom arcade filmstrip, and Random stage option.
 */
export class VersusSelectOverlay {
  private readonly root: HTMLElement;
  private readonly sprites: SpriteRegistry;
  private readonly audio: SynthAudio;
  private readonly callbacks: VersusSelectCallbacks;

  private openState = false;
  private phase: SelectPhase = 'character';
  private mode: PlayMode = '2p';
  private onlineLocalPlayer: PlayerIndex | null = null;

  private rosterSlots: RosterSlot[] = [];
  private stageSlots: StageSlot[] = [];

  private p1Cursor = 0;
  private p2Cursor = 1;
  private p1Locked = false;
  private p2Locked = false;
  private p1FighterId = 'firefly';
  private p2FighterId = 'danheng';

  private stageCursor = 0;
  private animTick = 0;
  private p1LockFlashTick = 0;
  private p2LockFlashTick = 0;
  private accumMs = 0;

  private p1Canvas: HTMLCanvasElement | null = null;
  private p2Canvas: HTMLCanvasElement | null = null;

  constructor(
    root: HTMLElement,
    sprites: SpriteRegistry,
    audio: SynthAudio,
    callbacks: VersusSelectCallbacks,
  ) {
    this.root = root;
    this.sprites = sprites;
    this.audio = audio;
    this.callbacks = callbacks;
    this.buildSlots();
  }

  private buildSlots(): void {
    const playable: RosterSlot[] = FIGHTER_LIST.map((f) => ({
      kind: 'fighter',
      id: f.id,
      label: f.name,
      sub: f.englishName,
      portraitUrl: `./assets/portraits/${f.id}.png`,
      fighter: f,
    }));

    this.rosterSlots = [
      ...playable,
      {
        kind: 'random',
        id: 'random',
        label: '随机',
        sub: 'RANDOM',
      },
      {
        kind: 'soon',
        id: 'soon_1',
        label: '敬请期待',
        sub: 'LOCKED',
      },
    ];

    this.stageSlots = [
      ...STAGE_LIST.map((s) => ({
        kind: 'stage' as const,
        id: s.id,
        name: s.name,
        subtitle: s.subtitle,
        englishName: s.englishName,
        backgroundUrl: s.backgroundUrl,
        platformCount: s.platforms.length,
        bouncePadCount: s.bouncePads.length,
        stageDef: s,
        accentColor: s.accentColor,
      })),
      {
        kind: 'random' as const,
        id: 'random_stage',
        name: '随机舞台 · RANDOM',
        subtitle: '进入战斗时随机抽取一个竞技舞台',
        englishName: 'RANDOM STAGE',
        accentColor: '#facc15',
      },
    ];
  }

  isOpen(): boolean {
    return this.openState;
  }

  getPhase(): SelectPhase {
    return this.phase;
  }

  open(currentP1Id: string, currentP2Id: string, currentStageId: string, mode: PlayMode): void {
    this.openState = true;
    this.phase = 'character';
    this.mode = mode;
    this.onlineLocalPlayer = null;
    this.p1Locked = false;
    this.p2Locked = false;
    this.p1LockFlashTick = 0;
    this.p2LockFlashTick = 0;

    const i1 = this.rosterSlots.findIndex((s) => s.kind === 'fighter' && s.id === currentP1Id);
    const i2 = this.rosterSlots.findIndex((s) => s.kind === 'fighter' && s.id === currentP2Id);
    this.p1Cursor = i1 >= 0 ? i1 : 0;
    this.p2Cursor = i2 >= 0 ? i2 : Math.min(1, FIGHTER_LIST.length - 1);
    this.p1FighterId = currentP1Id;
    this.p2FighterId = currentP2Id;

    const si = this.stageSlots.findIndex((s) => s.kind === 'stage' && s.id === currentStageId);
    this.stageCursor = si >= 0 ? si : 0;

    this.render();
  }

  /**
   * Open synchronized online Character & Stage Select.
   * Both peers control only their own character slot; once both lock in, Host picks the stage.
   */
  openOnline(
    localPlayer: PlayerIndex,
    defaultP1Id: string,
    defaultP2Id: string,
    defaultStageId: string,
  ): void {
    this.openState = true;
    this.phase = 'character';
    this.mode = 'online';
    this.onlineLocalPlayer = localPlayer;
    this.p1Locked = false;
    this.p2Locked = false;
    this.p1LockFlashTick = 0;
    this.p2LockFlashTick = 0;

    const i1 = this.rosterSlots.findIndex((s) => s.kind === 'fighter' && s.id === defaultP1Id);
    const i2 = this.rosterSlots.findIndex((s) => s.kind === 'fighter' && s.id === defaultP2Id);
    this.p1Cursor = i1 >= 0 ? i1 : 0;
    this.p2Cursor = i2 >= 0 ? i2 : Math.min(1, FIGHTER_LIST.length - 1);
    this.p1FighterId = this.rosterSlots[this.p1Cursor]?.id ?? FIGHTER_LIST[0]!.id;
    this.p2FighterId = this.rosterSlots[this.p2Cursor]?.id ?? FIGHTER_LIST[1]!.id;

    const si = this.stageSlots.findIndex((s) => s.kind === 'stage' && s.id === defaultStageId);
    this.stageCursor = si >= 0 ? si : 0;

    this.render();
  }

  /** Apply a synchronized lobby select event received from the remote peer. */
  applyRemoteMessage(msg: LobbySyncMessage): void {
    if (this.mode !== 'online' || !this.openState) return;
    if (msg.type === 'select_char') {
      const safeCursor = Math.max(0, Math.min(this.rosterSlots.length - 1, msg.cursor));
      if (msg.player === 0) {
        this.p1Cursor = safeCursor;
        this.p1FighterId = msg.fighterId;
        this.p1Locked = msg.locked;
        if (msg.locked) this.p1LockFlashTick = 0;
      } else {
        this.p2Cursor = safeCursor;
        this.p2FighterId = msg.fighterId;
        this.p2Locked = msg.locked;
        if (msg.locked) this.p2LockFlashTick = 0;
      }
      if (this.p1Locked && this.p2Locked) {
        this.phase = 'stage';
        this.audio.playUiConfirm();
      } else {
        this.audio.playUiMove();
      }
      this.render();
    } else if (msg.type === 'select_stage') {
      this.stageCursor = Math.max(0, Math.min(this.stageSlots.length - 1, msg.stageCursor));
      this.audio.playUiMove();
      this.render();
    } else if (msg.type === 'select_back_char') {
      this.phase = 'character';
      this.p1Locked = false;
      this.p2Locked = false;
      this.audio.playUiCancel();
      this.render();
    } else if (msg.type === 'select_confirm') {
      this.audio.playUiFight();
      this.openState = false;
      this.p1Canvas = null;
      this.p2Canvas = null;
      this.root.innerHTML = '';
      this.callbacks.onOnlineConfirm?.(msg.p1Id, msg.p2Id, msg.stageId, msg.seed >>> 0);
    }
  }

  close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.onlineLocalPlayer = null;
    this.p1Canvas = null;
    this.p2Canvas = null;
    this.root.innerHTML = '';
    this.callbacks.onClose();
  }

  private emitOnlineCharState(player: 0 | 1): void {
    if (this.mode !== 'online') return;
    this.callbacks.onOnlineMessage?.({
      type: 'select_char',
      player,
      cursor: player === 0 ? this.p1Cursor : this.p2Cursor,
      fighterId: player === 0 ? this.p1FighterId : this.p2FighterId,
      locked: player === 0 ? this.p1Locked : this.p2Locked,
    });
  }

  private getActiveMouseSlot(): 0 | 1 {
    if (this.mode === 'online' && this.onlineLocalPlayer !== null) {
      return this.onlineLocalPlayer;
    }
    if (!this.p1Locked) return 0;
    return 1;
  }

  private resolvePreviewFighter(slotIdx: number, fallbackId: string): FighterDef {
    const slot = this.rosterSlots[slotIdx];
    if (slot?.kind === 'fighter' && slot.fighter) return slot.fighter;
    if (slot?.kind === 'random') {
      const cycle = Math.floor(this.animTick / 16) % FIGHTER_LIST.length;
      return FIGHTER_LIST[cycle]!;
    }
    return FIGHTER_LIST.find((f) => f.id === fallbackId) ?? FIGHTER_LIST[0]!;
  }

  private pickFighterForCursor(cursorIdx: number): FighterDef | null {
    const slot = this.rosterSlots[cursorIdx];
    if (!slot || slot.kind === 'soon') return null;
    if (slot.kind === 'fighter' && slot.fighter) return slot.fighter;
    const randIdx = Math.floor(Math.random() * FIGHTER_LIST.length);
    return FIGHTER_LIST[randIdx]!;
  }

  private moveCharacterCursor(player: 0 | 1, delta: number): void {
    const selectableIndices = this.rosterSlots
      .map((s, idx) => (s.kind !== 'soon' ? idx : -1))
      .filter((idx) => idx >= 0);
    if (selectableIndices.length === 0) return;

    const current = player === 0 ? this.p1Cursor : this.p2Cursor;
    const pos = Math.max(0, selectableIndices.indexOf(current));
    const nextPos = (pos + delta + selectableIndices.length) % selectableIndices.length;
    const nextIdx = selectableIndices[nextPos]!;

    if (player === 0) {
      if (this.p1Locked) return;
      this.p1Cursor = nextIdx;
      const slot = this.rosterSlots[nextIdx];
      if (slot?.kind === 'fighter') this.p1FighterId = slot.id;
    } else {
      if (this.p2Locked) return;
      this.p2Cursor = nextIdx;
      const slot = this.rosterSlots[nextIdx];
      if (slot?.kind === 'fighter') this.p2FighterId = slot.id;
    }
    this.audio.playUiMove();
    if (this.mode === 'online' && player === this.onlineLocalPlayer) {
      this.emitOnlineCharState(player);
    }
    this.render();
  }

  private lockPlayer(player: 0 | 1): void {
    if (this.mode === 'online' && player !== this.onlineLocalPlayer) return;
    const cursor = player === 0 ? this.p1Cursor : this.p2Cursor;
    const chosen = this.pickFighterForCursor(cursor);
    if (!chosen) {
      this.audio.playUiCancel();
      return;
    }
    if (player === 0) {
      this.p1FighterId = chosen.id;
      const resolvedIdx = this.rosterSlots.findIndex((s) => s.id === chosen.id);
      if (resolvedIdx >= 0) this.p1Cursor = resolvedIdx;
      this.p1Locked = true;
      this.p1LockFlashTick = 0;
    } else {
      this.p2FighterId = chosen.id;
      const resolvedIdx = this.rosterSlots.findIndex((s) => s.id === chosen.id);
      if (resolvedIdx >= 0) this.p2Cursor = resolvedIdx;
      this.p2Locked = true;
      this.p2LockFlashTick = 0;
    }
    this.audio.playUiConfirm();

    // Auto-advance to Stage Select once BOTH players are locked!
    if (this.p1Locked && this.p2Locked) {
      this.phase = 'stage';
    }
    if (this.mode === 'online' && player === this.onlineLocalPlayer) {
      this.emitOnlineCharState(player);
    }
    this.render();
  }

  private unlockPlayer(player: 0 | 1): void {
    if (this.mode === 'online' && player !== this.onlineLocalPlayer) return;
    if (player === 0 && this.p1Locked) {
      this.p1Locked = false;
      this.audio.playUiCancel();
      if (this.mode === 'online') this.emitOnlineCharState(0);
      this.render();
    } else if (player === 1 && this.p2Locked) {
      this.p2Locked = false;
      this.audio.playUiCancel();
      if (this.mode === 'online') this.emitOnlineCharState(1);
      this.render();
    }
  }

  private moveStageCursor(delta: number): void {
    if (this.mode === 'online' && this.onlineLocalPlayer !== 0) return;
    const len = this.stageSlots.length;
    this.stageCursor = (this.stageCursor + delta + len) % len;
    this.audio.playUiMove();
    if (this.mode === 'online') {
      this.callbacks.onOnlineMessage?.({ type: 'select_stage', stageCursor: this.stageCursor });
    }
    this.render();
  }

  private backToCharacterPhaseOnline(): void {
    this.phase = 'character';
    this.p1Locked = false;
    this.p2Locked = false;
    this.audio.playUiCancel();
    this.callbacks.onOnlineMessage?.({ type: 'select_back_char' });
    this.render();
  }

  private confirmMatch(): void {
    if (this.mode === 'online' && this.onlineLocalPlayer !== 0) return;
    const chosenP1 = this.p1Locked
      ? this.p1FighterId
      : (this.pickFighterForCursor(this.p1Cursor)?.id ?? FIGHTER_LIST[0]!.id);
    const chosenP2 = this.p2Locked
      ? this.p2FighterId
      : (this.pickFighterForCursor(this.p2Cursor)?.id ?? FIGHTER_LIST[1]!.id);

    const stageSlot = this.stageSlots[this.stageCursor];
    const chosenStageId =
      stageSlot?.kind === 'stage'
        ? stageSlot.id
        : STAGE_LIST[Math.floor(Math.random() * STAGE_LIST.length)]!.id;

    this.audio.playUiFight();
    this.openState = false;
    this.p1Canvas = null;
    this.p2Canvas = null;
    this.root.innerHTML = '';

    if (this.mode === 'online') {
      const seed = ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 0x57a44a11;
      this.callbacks.onOnlineMessage?.({
        type: 'select_confirm',
        p1Id: chosenP1,
        p2Id: chosenP2,
        stageId: chosenStageId,
        seed,
      });
      this.callbacks.onOnlineConfirm?.(chosenP1, chosenP2, chosenStageId, seed);
    } else {
      this.callbacks.onConfirm(chosenP1, chosenP2, chosenStageId);
    }
  }

  handleKeyDown(e: KeyboardEvent): boolean {
    if (!this.openState) return false;

    if (e.code === 'Escape') {
      e.preventDefault();
      if (this.phase === 'stage') {
        if (this.mode === 'online') {
          this.backToCharacterPhaseOnline();
        } else {
          this.phase = 'character';
          this.p2Locked = false;
          this.audio.playUiCancel();
          this.render();
        }
      } else if (this.mode === 'online') {
        this.audio.playUiCancel();
        this.callbacks.onOnlineCancel?.();
      } else {
        this.audio.playUiCancel();
        this.close();
      }
      return true;
    }

    if (this.phase === 'stage') {
      if (e.code === 'KeyA' || e.code === 'ArrowLeft') {
        e.preventDefault();
        this.moveStageCursor(-1);
        return true;
      }
      if (e.code === 'KeyD' || e.code === 'ArrowRight') {
        e.preventDefault();
        this.moveStageCursor(1);
        return true;
      }
      if (
        e.code === 'KeyJ' ||
        e.code === 'Enter' ||
        e.code === 'Space' ||
        e.code === 'Digit1' ||
        e.code === 'Comma'
      ) {
        e.preventDefault();
        this.confirmMatch();
        return true;
      }
      if (e.code === 'KeyK' || e.code === 'Backspace' || e.code === 'Digit2' || e.code === 'Period') {
        e.preventDefault();
        if (this.mode === 'online') {
          this.backToCharacterPhaseOnline();
        } else {
          this.phase = 'character';
          this.p2Locked = false;
          this.audio.playUiCancel();
          this.render();
        }
        return true;
      }
      return false;
    }

    // --- PHASE 1: ONLINE CHARACTER SELECT (each peer controls only their own slot using any key) ---
    if (this.mode === 'online' && this.onlineLocalPlayer !== null) {
      const me = this.onlineLocalPlayer;
      const myLocked = me === 0 ? this.p1Locked : this.p2Locked;
      if (e.code === 'KeyA' || e.code === 'KeyW' || e.code === 'ArrowLeft' || e.code === 'ArrowUp') {
        e.preventDefault();
        if (!myLocked) this.moveCharacterCursor(me, -1);
        return true;
      }
      if (e.code === 'KeyD' || e.code === 'KeyS' || e.code === 'ArrowRight' || e.code === 'ArrowDown') {
        e.preventDefault();
        if (!myLocked) this.moveCharacterCursor(me, 1);
        return true;
      }
      if (
        e.code === 'KeyJ' ||
        e.code === 'Space' ||
        e.code === 'Enter' ||
        e.code === 'Digit1' ||
        e.code === 'Comma' ||
        e.code === 'Numpad1'
      ) {
        e.preventDefault();
        if (!myLocked) this.lockPlayer(me);
        return true;
      }
      if (
        e.code === 'KeyK' ||
        e.code === 'Backspace' ||
        e.code === 'Digit2' ||
        e.code === 'Period' ||
        e.code === 'Numpad2'
      ) {
        e.preventDefault();
        if (myLocked) this.unlockPlayer(me);
        return true;
      }
      return true;
    }

    // --- PHASE 1: CHARACTER SELECT KEYBOARD CONTROLS ---
    // Single-player convenience (BVN style): in 1P vs CPU / Training, once P1 locks in,
    // WASD + J smoothly picks the opponent (P2) too!
    const singleHandP2 = this.mode !== '2p' && this.p1Locked && !this.p2Locked;

    if (e.code === 'KeyA') {
      e.preventDefault();
      this.moveCharacterCursor(singleHandP2 ? 1 : 0, -1);
      return true;
    }
    if (e.code === 'KeyD') {
      e.preventDefault();
      this.moveCharacterCursor(singleHandP2 ? 1 : 0, 1);
      return true;
    }
    if (e.code === 'KeyW') {
      e.preventDefault();
      this.moveCharacterCursor(singleHandP2 ? 1 : 0, -1);
      return true;
    }
    if (e.code === 'KeyS') {
      e.preventDefault();
      this.moveCharacterCursor(singleHandP2 ? 1 : 0, 1);
      return true;
    }
    if (e.code === 'KeyJ' || e.code === 'Space') {
      e.preventDefault();
      if (!this.p1Locked) this.lockPlayer(0);
      else if (!this.p2Locked) this.lockPlayer(1);
      else {
        this.phase = 'stage';
        this.audio.playUiConfirm();
        this.render();
      }
      return true;
    }
    if (e.code === 'KeyK' || e.code === 'Backspace') {
      e.preventDefault();
      if (this.p2Locked && this.mode !== '2p') this.unlockPlayer(1);
      else if (this.p1Locked) this.unlockPlayer(0);
      return true;
    }

    // P2 Dedicated Controls (Arrows + 1/Comma/Enter to lock, 2/Period to cancel)
    if (e.code === 'ArrowLeft' || e.code === 'ArrowUp') {
      e.preventDefault();
      this.moveCharacterCursor(1, -1);
      return true;
    }
    if (e.code === 'ArrowRight' || e.code === 'ArrowDown') {
      e.preventDefault();
      this.moveCharacterCursor(1, 1);
      return true;
    }
    if (e.code === 'Digit1' || e.code === 'Comma' || e.code === 'Numpad1') {
      e.preventDefault();
      if (!this.p2Locked) this.lockPlayer(1);
      return true;
    }
    if (e.code === 'Digit2' || e.code === 'Period' || e.code === 'Numpad2') {
      e.preventDefault();
      this.unlockPlayer(1);
      return true;
    }
    if (e.code === 'Enter') {
      e.preventDefault();
      if (!this.p1Locked) this.lockPlayer(0);
      else if (!this.p2Locked) this.lockPlayer(1);
      else {
        this.phase = 'stage';
        this.audio.playUiConfirm();
        this.render();
      }
      return true;
    }

    return false;
  }

  /** Called every animation frame while open to animate the live 12 FPS pixel sprites! */
  updateAndRender(deltaMs: number): void {
    if (!this.openState) return;
    this.accumMs += Math.min(deltaMs, 64);
    const stepMs = 1000 / 60;
    while (this.accumMs >= stepMs) {
      this.accumMs -= stepMs;
      this.animTick += 1;
      if (this.p1Locked) this.p1LockFlashTick += 1;
      if (this.p2Locked) this.p2LockFlashTick += 1;
    }

    if (this.phase === 'character') {
      if (this.p1Canvas) {
        const f1 = this.resolvePreviewFighter(this.p1Cursor, this.p1FighterId);
        this.drawLiveFighterPreview(this.p1Canvas, f1, 1, this.p1Locked, this.p1LockFlashTick);
      }
      if (this.p2Canvas) {
        const f2 = this.resolvePreviewFighter(this.p2Cursor, this.p2FighterId);
        this.drawLiveFighterPreview(this.p2Canvas, f2, -1, this.p2Locked, this.p2LockFlashTick);
      }
    }
  }

  private drawLiveFighterPreview(
    canvas: HTMLCanvasElement,
    fighter: FighterDef,
    facing: 1 | -1,
    locked: boolean,
    lockTick: number,
  ): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = false;

    const floorY = Math.round(h * 0.86);
    const centerX = Math.round(w * 0.5);

    // Pedestal neon glow ellipse + crisp HSR concentric 1px tech rings beneath fighter's boots
    ctx.save();
    const glow = ctx.createRadialGradient(centerX, floorY, 4, centerX, floorY, 58);
    glow.addColorStop(0, `${fighter.palette.uiColor}52`);
    glow.addColorStop(0.6, `${fighter.palette.uiColor}1a`);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.ellipse(centerX, floorY + 2, 58, 13, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(230, 202, 143, 0.58)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(centerX, floorY + 2, 46, 9, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.beginPath();
    ctx.ellipse(centerX, floorY + 2, 32, 6, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // If Aglaea is previewed, also subtly show Garmentmaker hovering beside her!
    if (fighter.id === 'aglaea' && this.sprites.hasClip('aglaea', 'puppet_idle')) {
      const pSprite = this.sprites.resolveFrame('aglaea', 'puppet_idle', this.animTick, true);
      if (pSprite) {
        const pScale = 1.45;
        const bob = Math.round(Math.sin(this.animTick * 0.14) * 3);
        const px = centerX - facing * 42;
        const py = floorY - 12 + bob;
        const ax = (pSprite.rect.anchorX ?? pSprite.rect.w / 2) * pScale;
        const ay = (pSprite.rect.anchorY ?? pSprite.rect.h) * pScale;
        ctx.save();
        ctx.globalAlpha = 0.88;
        ctx.translate(px, py);
        ctx.scale(facing, 1);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(
          pSprite.image,
          pSprite.rect.x,
          pSprite.rect.y,
          pSprite.rect.w,
          pSprite.rect.h,
          Math.round(-ax),
          Math.round(-ay),
          Math.round(pSprite.rect.w * pScale),
          Math.round(pSprite.rect.h * pScale),
        );
        ctx.restore();
      }
    }

    // Play fighter's Victory flourish upon Lock-In, otherwise smooth 12 FPS Idle!
    const clipKey = locked && this.sprites.hasClip(fighter.id, 'victory') ? 'victory' : 'idle';
    const frameCounter = locked ? lockTick : this.animTick;
    const sprite = this.sprites.resolveFrame(fighter.id, clipKey, frameCounter, false);
    if (!sprite) return;

    const drawScale = 1.75;
    const ax = (sprite.rect.anchorX ?? sprite.rect.w / 2) * drawScale;
    const ay = (sprite.rect.anchorY ?? sprite.rect.h) * drawScale;

    ctx.save();
    ctx.translate(centerX, floorY);
    ctx.scale(facing, 1);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      sprite.image,
      sprite.rect.x,
      sprite.rect.y,
      sprite.rect.w,
      sprite.rect.h,
      Math.round(-ax),
      Math.round(-ay),
      Math.round(sprite.rect.w * drawScale),
      Math.round(sprite.rect.h * drawScale),
    );
    ctx.restore();
  }

  private renderFighterShowcase(side: 0 | 1): string {
    const isP1 = side === 0;
    const cursor = isP1 ? this.p1Cursor : this.p2Cursor;
    const locked = isP1 ? this.p1Locked : this.p2Locked;
    const fallbackId = isP1 ? this.p1FighterId : this.p2FighterId;
    const slot = this.rosterSlots[cursor];
    const isRandomHover = slot?.kind === 'random' && !locked;
    const f = this.resolvePreviewFighter(cursor, fallbackId);
    const elem = ELEMENT_LABEL[f.element];
    const pathName = PATH_LABEL[f.path];
    const meta = FIGHTER_STYLE_META[f.id] ?? {
      atk: 84,
      spd: 84,
      tech: 84,
      specialTip: f.ultimateTitle,
    };
    const isOnline = this.mode === 'online' && this.onlineLocalPlayer !== null;
    const isMySide = isOnline && this.onlineLocalPlayer === side;
    const canUnlock = locked && (!isOnline || isMySide);
    const roleTag = isOnline
      ? isP1
        ? isMySide
          ? 'P1 · 你'
          : 'P1 · 对手'
        : isMySide
          ? 'P2 · 你'
          : 'P2 · 对手'
      : isP1
        ? 'P1 SELECT'
        : this.mode === '2p'
          ? 'P2 SELECT'
          : 'CPU SELECT';

    return `
      <section class="kof-showcase ${isP1 ? 'p1' : 'p2'} ${locked ? 'is-locked' : ''}" style="--fighter-accent: ${f.palette.uiColor}">
        <div class="kof-watermark" style="background-image: url('./assets/portraits/${f.id}.png')"></div>
        <div class="kof-showcase-top">
          <span class="kof-player-pill ${isP1 ? 'p1' : 'p2'}">${roleTag}</span>
          <span class="kof-elem-pill" style="--elem-color: ${elem.color}">
            <i class="kof-elem-dot"></i>${elem.text} · ${pathName}
          </span>
          ${
            canUnlock
              ? `<button class="kof-unlock-btn" data-unlock="${side}" title="取消锁定重新选择">✕ 重选</button>`
              : ''
          }
        </div>

        <div class="kof-sprite-stage">
          <canvas class="kof-sprite-canvas" id="kof-canvas-${side}" width="220" height="190"></canvas>
          ${locked ? `<div class="kof-ready-stamp"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" width="12" height="12"><polyline points="20 6 9 17 4 12" /></svg><span>READY · 已锁定</span></div>` : ''}
        </div>

        <div class="kof-fighter-info">
          <div class="kof-name-row">
            <strong class="kof-name">${isRandomHover ? '??? 随机角色' : f.name}</strong>
            <span class="kof-en">${isRandomHover ? 'RANDOM' : f.englishName}</span>
          </div>
          <div class="kof-stats">
            <div class="kof-stat"><span>爆发</span><i><b style="width:${meta.atk}%"></b></i><em>${meta.atk}</em></div>
            <div class="kof-stat"><span>机动</span><i><b style="width:${meta.spd}%"></b></i><em>${meta.spd}</em></div>
            <div class="kof-stat"><span>技巧</span><i><b style="width:${meta.tech}%"></b></i><em>${meta.tech}</em></div>
          </div>
          <div class="kof-tip">${meta.specialTip}</div>
          ${
            isRandomHover
              ? ''
              : `<div class="kof-ult-row" style="--ult-color: ${elem.color}">
                  <img class="kof-ult-icon" src="./assets/icons/ultimates/${f.id}.png" alt="${f.ultimateTitle}" draggable="false" />
                  <span class="kof-ult-name">终结技 · ${f.ultimateTitle}</span>
                </div>`
          }
        </div>
      </section>
    `;
  }

  private renderCharacterPhase(): string {
    const activeMouseSlot = this.getActiveMouseSlot();
    const isOnline = this.mode === 'online' && this.onlineLocalPlayer !== null;
    const myOnlineLocked = isOnline && (this.onlineLocalPlayer === 0 ? this.p1Locked : this.p2Locked);
    const p2Tag = isOnline ? '2P' : this.mode === '2p' ? '2P' : 'CPU';

    const gridTiles = this.rosterSlots
      .map((slot, idx) => {
        const isP1 = this.p1Cursor === idx;
        const isP2 = this.p2Cursor === idx;
        const isBoth = isP1 && isP2;
        const classes = [
          'kof-tile',
          slot.kind === 'random' ? 'is-random' : '',
          slot.kind === 'soon' ? 'is-soon' : '',
          isP1 ? 'cursor-p1' : '',
          isP2 ? 'cursor-p2' : '',
          isBoth ? 'cursor-both' : '',
          isP1 && this.p1Locked ? 'locked-p1' : '',
          isP2 && this.p2Locked ? 'locked-p2' : '',
        ]
          .filter(Boolean)
          .join(' ');

        const body =
          slot.kind === 'random'
            ? `<div class="kof-random-glyph">?</div>`
            : slot.kind === 'soon'
              ? `<div class="kof-soon-glyph"><span>⚔</span><small>LOCKED</small></div>`
              : `<img src="${slot.portraitUrl}" alt="${slot.label}" />`;

        return `
          <button
            class="${classes}"
            data-roster-idx="${idx}"
            data-fighter="${slot.id}"
            ${slot.kind === 'soon' ? 'disabled' : ''}
            title="${slot.kind === 'soon' ? '敬请期待' : `${slot.label} (${slot.sub})`}"
          >
            ${body}
            <span class="kof-tile-name">${slot.label}</span>
            ${slot.kind === 'soon' ? `<span class="kof-soon-tag">SOON</span>` : ''}
            ${isP1 ? `<span class="kof-cursor-tag p1">1P</span>` : ''}
            ${isP2 ? `<span class="kof-cursor-tag p2">${p2Tag}</span>` : ''}
          </button>
        `;
      })
      .join('');

    const hintText = isOnline
      ? myOnlineLocked
        ? `你已锁定角色，正在等待对手锁定...（按 ${keyIconHtml('k', 'K', 'sm')} 可重选）`
        : `联机选人 · 你是 <b class="${this.onlineLocalPlayer === 0 ? 'c-p1' : 'c-p2'}">${this.onlineLocalPlayer === 0 ? '1P (房主)' : '2P (加入方)'}</b> · 方向键/点击选择，${keyIconHtml('j', 'J', 'sm')}/${keyIconHtml('enter', 'Enter', 'sm')} 锁定`
      : !this.p1Locked
        ? `正在选择 <b class="c-p1">1P 角色</b> · 键盘 ${keyIconHtml('a', 'A', 'sm')}${keyIconHtml('d', 'D', 'sm')} 选人 / ${keyIconHtml('j', 'J', 'sm')} 锁定，或直接点击头像`
        : !this.p2Locked
          ? `正在选择 <b class="c-p2">${p2Tag} 角色</b> · 键盘 ${keyIconHtml('arrow_left', '←', 'sm')}${keyIconHtml('arrow_right', '→', 'sm')}${this.mode !== '2p' ? ` / ${keyIconHtml('a', 'A', 'sm')}${keyIconHtml('d', 'D', 'sm')}` : ''} 选人，${keyIconHtml('1', '1', 'sm')}/${keyIconHtml('j', 'J', 'sm')} 锁定`
          : `双方角色已就绪 · 按 ${keyIconHtml('enter', 'Enter', 'sm')} 进入舞台选择`;

    return `
      <div class="kof-body-char">
        ${this.renderFighterShowcase(0)}

        <section class="kof-center-column">
          <div class="kof-vs-crest">
            <span class="kof-vs-line"></span>
            <strong>VS</strong>
            <span class="kof-vs-line"></span>
          </div>

          <div class="kof-slot-indicator">
            <button class="kof-slot-tab ${activeMouseSlot === 0 ? 'active p1' : ''}" data-focus-slot="0">1P 选择</button>
            <button class="kof-slot-tab ${activeMouseSlot === 1 ? 'active p2' : ''}" data-focus-slot="1">${p2Tag} 选择</button>
          </div>

          <div class="kof-roster-grid">${gridTiles}</div>
        </section>

        ${this.renderFighterShowcase(1)}
      </div>

      <div class="kof-action-bar">
        <button class="kof-capsule-btn" id="kof-random-pick" title="为当前未锁定玩家随机抽选角色">
          <svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <polyline points="16 3 21 3 21 8" />
            <line x1="4" y1="20" x2="21" y2="3" />
            <polyline points="21 16 21 21 16 21" />
            <line x1="15" y1="15" x2="21" y2="21" />
            <line x1="4" y1="4" x2="9" y2="9" />
          </svg>
          <span>随机</span>
        </button>
        <button class="kof-capsule-primary" id="kof-go-stage" ${isOnline && myOnlineLocked ? 'disabled' : ''}>
          <svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true">
            <polyline points="20 6 9 17 4 12" />
          </svg>
          <span>${isOnline ? (myOnlineLocked ? '等待对手锁定...' : '锁定角色') : '确定 · 下一步'}</span>
        </button>
        <button class="kof-capsule-btn" id="kof-cancel-select">
          <svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <line x1="19" y1="12" x2="5" y2="12" />
            <polyline points="12 19 5 12 12 5" />
          </svg>
          <span>${isOnline ? '退出联机' : '返回'}</span>
        </button>
      </div>

      <footer class="kof-footer-hints">
        <span>${hintText}</span>
        <span>${keyIconHtml('k', 'K', 'sm')} 取消锁定 · ${keyIconHtml('escape', 'ESC', 'sm')} 返回游戏</span>
      </footer>
    `;
  }

  private renderTerrainBlueprintSvg(stage: StageDef): string {
    const W = 280;
    const H = 68;
    const worldW = Math.max(1, fromFixed(stage.width));
    const maxAlt = 285;
    const toX = (wx: number) => ((wx / worldW) * (W - 12) + 6).toFixed(1);
    const toY = (wy: number) => (H - 8 - (wy / maxAlt) * (H - 18)).toFixed(1);

    const groundPts = [
      `${toX(0)},${H - 4}`,
      ...stage.groundProfile.map((p) => `${toX(fromFixed(p.x))},${toY(fromFixed(p.y))}`),
      `${toX(worldW)},${H - 4}`,
    ].join(' ');

    const platRects = stage.platforms
      .map((p) => {
        const px = Number(toX(fromFixed(p.x)));
        const pw = Math.max(8, (fromFixed(p.width) / worldW) * (W - 12));
        const py = Number(toY(fromFixed(p.y)));
        return `<rect x="${px.toFixed(1)}" y="${py.toFixed(1)}" width="${pw.toFixed(1)}" height="3" rx="1" fill="${stage.secondaryColor}" />`;
      })
      .join('');

    const padDots = stage.bouncePads
      .map((pad) => {
        const cx = toX(fromFixed(pad.x));
        const cy = (Number(toY(fromFixed(pad.y))) - 3).toFixed(1);
        const col = pad.kind === 'dream_bubble' ? '#f0abfc' : '#38bdf8';
        return `<circle cx="${cx}" cy="${cy}" r="3.4" fill="${col}" stroke="#ffffff" stroke-width="0.9" />`;
      })
      .join('');

    const zoneDiv1 = toX(worldW / 3);
    const zoneDiv2 = toX((worldW * 2) / 3);

    return `
      <div class="kof-stage-blueprint" title="3× 全景立体地形轮廓示意图">
        <div class="kof-bp-header">
          <span>3× 地形轮廓 · 2160px</span>
          <span>西区 / 中区 / 东区</span>
        </div>
        <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" preserveAspectRatio="none">
          <line x1="${zoneDiv1}" y1="6" x2="${zoneDiv1}" y2="${H - 4}" stroke="rgba(148,163,184,0.28)" stroke-dasharray="2 2" />
          <line x1="${zoneDiv2}" y1="6" x2="${zoneDiv2}" y2="${H - 4}" stroke="rgba(148,163,184,0.28)" stroke-dasharray="2 2" />
          <polygon points="${groundPts}" fill="rgba(148,163,184,0.22)" stroke="${stage.accentColor}" stroke-width="1.6" />
          ${platRects}
          ${padDots}
        </svg>
      </div>
    `;
  }

  private renderStagePhase(): string {
    const f1 = FIGHTER_LIST.find((f) => f.id === this.p1FighterId) ?? FIGHTER_LIST[0]!;
    const f2 = FIGHTER_LIST.find((f) => f.id === this.p2FighterId) ?? FIGHTER_LIST[1]!;
    const curStage = this.stageSlots[this.stageCursor] ?? this.stageSlots[0]!;
    const isOnline = this.mode === 'online' && this.onlineLocalPlayer !== null;
    const isGuestStage = isOnline && this.onlineLocalPlayer === 1;
    const p2Tag = isOnline ? '2P' : this.mode === '2p' ? '2P' : 'CPU';

    const previewContent =
      curStage.kind === 'random'
        ? `
          <div class="kof-stage-random-preview">
            <div class="kof-stage-random-q">?</div>
            <strong>RANDOM ARENA · 随机舞台</strong>
            <span>进入战斗时将在全部舞台中随机抽取</span>
          </div>
        `
        : `
          <img class="kof-stage-hero-img" src="${curStage.backgroundUrl}" alt="${curStage.name}" />
          <div class="kof-stage-hero-scrim"></div>
          ${curStage.stageDef && curStage.stageDef.renderMode !== 'illustrated' ? this.renderTerrainBlueprintSvg(curStage.stageDef) : ''}
          <div class="kof-stage-hero-meta">
            <small>${curStage.englishName}</small>
            <strong>${curStage.name}</strong>
          </div>
        `;

    const strip = this.stageSlots
      .map((s, idx) => {
        const selected = idx === this.stageCursor;
        return `
          <button class="kof-stage-card ${selected ? 'selected' : ''} ${s.kind === 'random' ? 'is-random' : ''}" data-stage-idx="${idx}" data-stage="${s.id}">
            ${
              s.kind === 'random'
                ? `<div class="kof-stage-thumb-random">?</div>`
                : `<img src="${s.backgroundUrl}" alt="${s.name}" />`
            }
            <div class="kof-stage-card-label">
              <strong>${s.name.split(' · ')[0]}</strong>
            </div>
          </button>
        `;
      })
      .join('');

    return `
      <div class="kof-body-stage">
        <div class="kof-matchup-ribbon">
          <div class="kof-ribbon-fighter p1">
            <img src="./assets/portraits/${f1.id}.png" alt="${f1.name}" />
            <div><small>1P</small><strong>${f1.name}</strong></div>
          </div>
          <div class="kof-ribbon-vs">VS</div>
          <div class="kof-ribbon-fighter p2">
            <div><small>${p2Tag}</small><strong>${f2.name}</strong></div>
            <img src="./assets/portraits/${f2.id}.png" alt="${f2.name}" />
          </div>
        </div>

        <div class="kof-stage-hero" style="--stage-accent: ${curStage.accentColor}">
          ${previewContent}
        </div>

        <div class="kof-stage-strip">${strip}</div>

        <div class="kof-stage-actions">
          <button class="kof-capsule-btn" id="kof-back-char">
            <svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <line x1="19" y1="12" x2="5" y2="12" />
              <polyline points="12 19 5 12 12 5" />
            </svg>
            <span>返回重选</span>
            ${keyIconHtml('k', 'K', 'xs')}
          </button>
          <button class="kof-capsule-primary" id="kof-confirm-fight" ${isGuestStage ? 'disabled' : ''}>
            <svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true">
              <polyline points="20 6 9 17 4 12" />
            </svg>
            <span>${isGuestStage ? '等待房主选定舞台并开战...' : '开始对决 · CONFIRM'}</span>
            ${isGuestStage ? '' : `${keyIconHtml('j', 'J', 'xs')}${keyIconHtml('enter', 'Enter', 'xs')}`}
          </button>
        </div>
      </div>

      <footer class="kof-footer-hints">
        <span>${isGuestStage ? '房主正在选择舞台，同步预览中' : `${keyIconHtml('a', 'A', 'sm')}${keyIconHtml('d', 'D', 'sm')} / ${keyIconHtml('arrow_left', '←', 'sm')}${keyIconHtml('arrow_right', '→', 'sm')} 切换舞台 · ${keyIconHtml('j', 'J', 'sm')} / ${keyIconHtml('enter', 'Enter', 'sm')} 开战`}</span>
        <span>${keyIconHtml('k', 'K', 'sm')} 返回重选 · ${keyIconHtml('escape', 'ESC', 'sm')} 返回</span>
      </footer>
    `;
  }

  private render(): void {
    if (!this.openState) return;

    this.root.innerHTML = `
      <div class="kof-overlay" id="select-backdrop">
        <div class="kof-shell">
          <header class="kof-header">
            <div class="kof-header-left">
              <span class="kof-header-kicker">THE KING OF STARRAIL · SYSTEM</span>
              <h2 class="kof-header-title">
                <span class="kof-bracket">[</span>
                ${this.phase === 'character' ? 'CHARACTER SELECT / 角色选择' : 'STAGE SELECT / 舞台选择'}
                <span class="kof-bracket">]</span>
              </h2>
            </div>

            <div class="kof-steps">
              <button class="kof-step ${this.phase === 'character' ? 'active' : 'done'}" data-phase="character">
                ${this.phase === 'stage' ? '✓ ' : '01 '}角色选择
              </button>
              <span class="kof-step-line"></span>
              <button class="kof-step ${this.phase === 'stage' ? 'active' : ''}" data-phase="stage">
                02 舞台选择
              </button>
            </div>

            <div class="kof-header-right">
              <span class="kof-mode-badge">${MODE_BADGE[this.mode]}</span>
              <button class="kof-close-btn" id="btn-close-select">
                <span>返回</span>
                ${keyIconHtml('escape', 'ESC', 'xs')}
              </button>
            </div>
          </header>

          ${this.phase === 'character' ? this.renderCharacterPhase() : this.renderStagePhase()}
        </div>
      </div>
    `;

    this.p1Canvas = this.root.querySelector<HTMLCanvasElement>('#kof-canvas-0');
    this.p2Canvas = this.root.querySelector<HTMLCanvasElement>('#kof-canvas-1');

    // Immediately paint 1 frame of both live canvases so there's zero blank flash!
    if (this.phase === 'character') {
      if (this.p1Canvas) {
        const f1 = this.resolvePreviewFighter(this.p1Cursor, this.p1FighterId);
        this.drawLiveFighterPreview(this.p1Canvas, f1, 1, this.p1Locked, this.p1LockFlashTick);
      }
      if (this.p2Canvas) {
        const f2 = this.resolvePreviewFighter(this.p2Cursor, this.p2FighterId);
        this.drawLiveFighterPreview(this.p2Canvas, f2, -1, this.p2Locked, this.p2LockFlashTick);
      }
    }

    this.bindEvents();
  }

  private bindEvents(): void {
    this.root.querySelector('#btn-close-select')?.addEventListener('click', () => {
      this.audio.playUiCancel();
      if (this.mode === 'online') {
        this.callbacks.onOnlineCancel?.();
      } else {
        this.close();
      }
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-phase]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.mode === 'online') return;
        const target = btn.dataset.phase as SelectPhase;
        if (target === this.phase) return;
        if (target === 'stage') {
          if (!this.p1Locked) {
            this.p1FighterId = this.pickFighterForCursor(this.p1Cursor)?.id ?? this.p1FighterId;
            this.p1Locked = true;
          }
          if (!this.p2Locked) {
            this.p2FighterId = this.pickFighterForCursor(this.p2Cursor)?.id ?? this.p2FighterId;
            this.p2Locked = true;
          }
        } else {
          this.p2Locked = false;
        }
        this.phase = target;
        this.audio.playUiMove();
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-unlock]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slot = Number(btn.dataset.unlock) as 0 | 1;
        this.unlockPlayer(slot);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-focus-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.mode === 'online') return;
        const slot = Number(btn.dataset.focusSlot) as 0 | 1;
        if (slot === 0) this.p1Locked = false;
        else {
          this.p1Locked = true;
          this.p2Locked = false;
        }
        this.audio.playUiMove();
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-roster-idx]').forEach((btn) => {
      const idx = Number(btn.dataset.rosterIdx);
      const slot = this.rosterSlots[idx];
      if (!slot || slot.kind === 'soon') return;

      btn.addEventListener('mouseenter', () => {
        const active = this.getActiveMouseSlot();
        if (active === 0 && !this.p1Locked && this.p1Cursor !== idx) {
          this.p1Cursor = idx;
          if (slot.kind === 'fighter') this.p1FighterId = slot.id;
          this.audio.playUiMove();
          if (this.mode === 'online' && this.onlineLocalPlayer === 0) {
            this.emitOnlineCharState(0);
          }
          this.render();
        } else if (active === 1 && !this.p2Locked && this.p2Cursor !== idx) {
          this.p2Cursor = idx;
          if (slot.kind === 'fighter') this.p2FighterId = slot.id;
          this.audio.playUiMove();
          if (this.mode === 'online' && this.onlineLocalPlayer === 1) {
            this.emitOnlineCharState(1);
          }
          this.render();
        }
      });

      btn.addEventListener('click', () => {
        const active = this.getActiveMouseSlot();
        if (active === 0 && !this.p1Locked) {
          this.p1Cursor = idx;
          this.lockPlayer(0);
        } else if (active === 1 && !this.p2Locked) {
          this.p2Cursor = idx;
          this.lockPlayer(1);
        }
      });
    });

    this.root.querySelector('#kof-random-pick')?.addEventListener('click', () => {
      if (this.mode === 'online' && this.onlineLocalPlayer !== null) {
        const me = this.onlineLocalPlayer;
        if ((me === 0 && this.p1Locked) || (me === 1 && this.p2Locked)) return;
        const randFighter = FIGHTER_LIST[Math.floor(Math.random() * FIGHTER_LIST.length)]!;
        const resolvedIdx = this.rosterSlots.findIndex((s) => s.id === randFighter.id);
        if (me === 0) {
          this.p1FighterId = randFighter.id;
          if (resolvedIdx >= 0) this.p1Cursor = resolvedIdx;
        } else {
          this.p2FighterId = randFighter.id;
          if (resolvedIdx >= 0) this.p2Cursor = resolvedIdx;
        }
        this.audio.playUiMove();
        this.emitOnlineCharState(me);
        this.render();
        return;
      }
      const targetSlot: 0 | 1 = !this.p1Locked ? 0 : !this.p2Locked ? 1 : 0;
      const randFighter = FIGHTER_LIST[Math.floor(Math.random() * FIGHTER_LIST.length)]!;
      const resolvedIdx = this.rosterSlots.findIndex((s) => s.id === randFighter.id);
      if (targetSlot === 0) {
        this.p1Locked = false;
        this.p1FighterId = randFighter.id;
        if (resolvedIdx >= 0) this.p1Cursor = resolvedIdx;
      } else {
        this.p2Locked = false;
        this.p2FighterId = randFighter.id;
        if (resolvedIdx >= 0) this.p2Cursor = resolvedIdx;
      }
      this.audio.playUiMove();
      this.render();
    });

    this.root.querySelector('#kof-cancel-select')?.addEventListener('click', () => {
      this.audio.playUiCancel();
      if (this.mode === 'online') {
        this.callbacks.onOnlineCancel?.();
      } else {
        this.close();
      }
    });

    this.root.querySelector('#kof-go-stage')?.addEventListener('click', () => {
      if (this.mode === 'online' && this.onlineLocalPlayer !== null) {
        this.lockPlayer(this.onlineLocalPlayer);
        return;
      }
      if (!this.p1Locked) {
        this.p1FighterId = this.pickFighterForCursor(this.p1Cursor)?.id ?? this.p1FighterId;
        this.p1Locked = true;
      }
      if (!this.p2Locked) {
        this.p2FighterId = this.pickFighterForCursor(this.p2Cursor)?.id ?? this.p2FighterId;
        this.p2Locked = true;
      }
      this.phase = 'stage';
      this.audio.playUiConfirm();
      this.render();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-stage-idx]').forEach((btn) => {
      const idx = Number(btn.dataset.stageIdx);
      btn.addEventListener('click', () => {
        if (this.mode === 'online' && this.onlineLocalPlayer !== 0) return;
        if (this.stageCursor === idx) {
          this.confirmMatch();
          return;
        }
        this.stageCursor = idx;
        this.audio.playUiMove();
        if (this.mode === 'online') {
          this.callbacks.onOnlineMessage?.({ type: 'select_stage', stageCursor: idx });
        }
        this.render();
      });
    });

    this.root.querySelector('#kof-back-char')?.addEventListener('click', () => {
      if (this.mode === 'online') {
        this.backToCharacterPhaseOnline();
        return;
      }
      this.phase = 'character';
      this.p2Locked = false;
      this.audio.playUiCancel();
      this.render();
    });

    this.root.querySelector('#kof-confirm-fight')?.addEventListener('click', () => {
      this.confirmMatch();
    });
  }
}
