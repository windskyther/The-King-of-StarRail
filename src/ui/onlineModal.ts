import { isShortRoomCode } from '@engine/netcode/pairingCode';
import type { INetTransport } from '@engine/types/netcode';
import { FIGHTER_LIST, getFighterDef } from '@game/data/roster';
import { getStageDef, STAGE_LIST } from '@game/data/stages';
import {
  type OnlineConnectionStatus,
  type OnlineMatchMeta,
  OnlinePeerSession,
} from '@game/net/onlinePeer';

export interface OnlinePairingCallbacks {
  onMatchReady: (meta: OnlineMatchMeta, transport: INetTransport, inputDelay: number) => void;
  onRematch: (seed: number) => void;
  onDisconnect: (reason: string) => void;
  onStateChange: () => void;
}

type ModalTab = 'host' | 'join';

/**
 * In-game overlay for serverless P2P pairing-code multiplayer.
 * Supports:
 * - Cross-device / Internet P2P via compressed `KSR1:...` offer & answer codes
 * - Same-browser dual-tab quick pairing via 6-char room code (BroadcastChannel -> WebRTC)
 */
export class OnlinePairingOverlay {
  private readonly root: HTMLDivElement;
  private readonly callbacks: OnlinePairingCallbacks;
  private readonly peer: OnlinePeerSession;

  private openFlag = false;
  private tab: ModalTab = 'host';
  private selectedFighterId = FIGHTER_LIST[0]?.id ?? 'firefly';
  private selectedStageId = STAGE_LIST[0]?.id ?? 'penacony';
  private inputDelay = 1;

  private hostRoomCode = '';
  private hostOfferCode = '';
  private hostEncodedFighterId = '';
  private hostEncodedStageId = '';
  private hostAnswerDraft = '';

  private joinInputDraft = '';
  private guestAnswerCode = '';
  private guestEncodedFighterId = '';

  private statusText = '选择角色后创建房间或加入房间（纯前端 P2P 直连，无需服务器）';
  private statusKind: 'info' | 'ok' | 'warn' | 'err' = 'info';
  private busy = false;
  private rttMs: number | null = null;
  private connectedMeta: OnlineMatchMeta | null = null;

  private overlayEl: HTMLDivElement | null = null;

  constructor(root: HTMLDivElement, callbacks: OnlinePairingCallbacks) {
    this.root = root;
    this.callbacks = callbacks;
    this.peer = new OnlinePeerSession({
      onStatusChange: (status, detail) => this.handlePeerStatus(status, detail),
      onMatchReady: (meta, transport) => {
        this.connectedMeta = meta;
        this.busy = false;
        this.hostAnswerDraft = '';
        this.joinInputDraft = '';
        this.statusText = `已连接房间 ${meta.roomCode}！你是 ${meta.localPlayer === 0 ? 'P1 (房主 · 左侧)' : 'P2 (加入方 · 右侧)'}`;
        this.statusKind = 'ok';
        this.callbacks.onMatchReady(meta, transport, this.inputDelay);
        this.close();
        this.callbacks.onStateChange();
      },
      onRttUpdate: (rtt) => {
        this.rttMs = rtt;
        this.callbacks.onStateChange();
        if (this.openFlag && this.connectedMeta) {
          this.updateConnectedStats();
        }
      },
      onRematch: (seed) => {
        this.callbacks.onRematch(seed);
      },
      onDisconnect: (reason) => {
        this.connectedMeta = null;
        this.rttMs = null;
        this.busy = false;
        this.statusText = reason;
        this.statusKind = 'warn';
        this.callbacks.onDisconnect(reason);
        if (this.openFlag) this.render();
        this.callbacks.onStateChange();
      },
    });
  }

  isOpen(): boolean {
    return this.openFlag;
  }

  isConnected(): boolean {
    return this.connectedMeta !== null && this.peer.getStatus() === 'connected';
  }

  getConnectedMeta(): OnlineMatchMeta | null {
    return this.connectedMeta;
  }

  getRttMs(): number | null {
    return this.rttMs;
  }

  getInputDelay(): number {
    return this.inputDelay;
  }

  sendRematch(seed: number): void {
    this.peer.sendRematch(seed);
  }

  disconnect(notifyReason?: string): void {
    const wasConnected = this.connectedMeta !== null;
    this.peer.close();
    this.connectedMeta = null;
    this.hostRoomCode = '';
    this.hostOfferCode = '';
    this.hostEncodedFighterId = '';
    this.hostEncodedStageId = '';
    this.hostAnswerDraft = '';
    this.guestAnswerCode = '';
    this.guestEncodedFighterId = '';
    this.rttMs = null;
    this.busy = false;
    this.statusText = notifyReason ?? '已断开联机';
    this.statusKind = 'info';
    if (wasConnected && notifyReason) {
      this.callbacks.onDisconnect(notifyReason);
    }
    if (this.openFlag) this.render();
    this.callbacks.onStateChange();
  }

  open(defaultFighterId: string, defaultStageId: string): void {
    if (!this.connectedMeta && !this.hostOfferCode && !this.guestAnswerCode) {
      this.selectedFighterId = defaultFighterId;
      this.selectedStageId = defaultStageId;
    }
    this.openFlag = true;
    this.render();
    this.callbacks.onStateChange();
  }

  close(): void {
    this.openFlag = false;
    if (this.overlayEl) {
      this.overlayEl.remove();
      this.overlayEl = null;
    }
    this.callbacks.onStateChange();
  }

  handleKeyDown(e: KeyboardEvent): boolean {
    if (!this.openFlag) return false;
    if (e.code === 'Escape') {
      e.preventDefault();
      this.close();
      return true;
    }
    // Consume all keys while the modal is open so typing/pasting codes never triggers game hotkeys.
    return true;
  }

  private handlePeerStatus(status: OnlineConnectionStatus, detail?: string): void {
    if (detail) this.statusText = detail;
    if (status === 'connected') this.statusKind = 'ok';
    else if (status === 'error') this.statusKind = 'err';
    else if (status === 'disconnected') this.statusKind = 'warn';
    else this.statusKind = 'info';

    if (this.openFlag) {
      this.updateStatusBanner();
    }
    this.callbacks.onStateChange();
  }

  private render(): void {
    if (this.overlayEl) {
      this.overlayEl.remove();
    }

    const overlay = document.createElement('div');
    overlay.className = 'online-overlay';
    overlay.addEventListener('mousedown', (e) => {
      if (e.target === overlay && !this.busy) {
        this.close();
      }
    });

    const panel = document.createElement('div');
    panel.className = 'online-panel';

    // Header
    const header = document.createElement('div');
    header.className = 'online-header';
    const titleWrap = document.createElement('div');
    const kicker = document.createElement('div');
    kicker.className = 'online-kicker';
    kicker.textContent = 'WEBRTC P2P · ROLLBACK NETCODE';
    const title = document.createElement('h2');
    title.className = 'online-title';
    title.textContent = '🌐 配对码联机对战';
    titleWrap.append(kicker, title);

    const closeBtn = document.createElement('button');
    closeBtn.className = 'tool-btn';
    closeBtn.textContent = '关闭 (ESC)';
    closeBtn.addEventListener('click', () => this.close());
    header.append(titleWrap, closeBtn);
    panel.appendChild(header);

    // Status Banner
    const statusBar = document.createElement('div');
    statusBar.className = `online-status ${this.statusKind}`;
    statusBar.id = 'online-status-bar';
    statusBar.textContent = this.statusText;
    panel.appendChild(statusBar);

    if (this.connectedMeta) {
      this.renderConnectedBody(panel, this.connectedMeta);
    } else {
      this.renderLobbyBody(panel);
    }

    overlay.appendChild(panel);
    this.root.appendChild(overlay);
    this.overlayEl = overlay;
  }

  private renderConnectedBody(panel: HTMLDivElement, meta: OnlineMatchMeta): void {
    const body = document.createElement('div');
    body.className = 'online-body';

    const p1 = getFighterDef(meta.p1Id);
    const p2 = getFighterDef(meta.p2Id);
    const stage = getStageDef(meta.stageId);

    const card = document.createElement('div');
    card.className = 'online-connected-card';
    appendKvRow(card, '房间码', meta.roomCode);
    appendKvRow(card, '你的身份', meta.localPlayer === 0 ? 'P1 (房主 · 左侧)' : 'P2 (加入方 · 右侧)');
    appendKvRow(card, '对局阵容', `${p1.name} vs ${p2.name}`);
    appendKvRow(card, '对战舞台', stage.name.split(' · ')[0] ?? stage.name);
    appendKvRow(card, '本地输入延迟', `${this.inputDelay} 帧`);
    appendKvRow(
      card,
      '网络延迟 RTT',
      this.rttMs !== null ? `${this.rttMs} ms` : '测量中...',
      'online-rtt-val',
    );
    body.appendChild(card);

    const actions = document.createElement('div');
    actions.className = 'online-actions';

    const backBtn = document.createElement('button');
    backBtn.className = 'tool-btn gold-outline';
    backBtn.textContent = '返回对局';
    backBtn.addEventListener('click', () => this.close());

    const rematchBtn = document.createElement('button');
    rematchBtn.className = 'tool-btn accent';
    rematchBtn.textContent = '同步重开对局 (R)';
    rematchBtn.addEventListener('click', () => {
      const seed = ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 0x57a44a11;
      this.peer.sendRematch(seed);
      this.callbacks.onRematch(seed);
      this.close();
    });

    const disconnectBtn = document.createElement('button');
    disconnectBtn.className = 'tool-btn online-danger';
    disconnectBtn.textContent = '断开连接';
    disconnectBtn.addEventListener('click', () => {
      this.disconnect('已主动断开联机');
    });

    actions.append(backBtn, rematchBtn, disconnectBtn);
    body.appendChild(actions);
    panel.appendChild(body);
  }

  private renderLobbyBody(panel: HTMLDivElement): void {
    const tabs = document.createElement('div');
    tabs.className = 'online-tabs';

    const hostTab = document.createElement('button');
    hostTab.className = `online-tab ${this.tab === 'host' ? 'active' : ''}`;
    hostTab.disabled = this.busy;
    hostTab.textContent = '创建房间 (P1 房主)';
    hostTab.addEventListener('click', () => {
      if (this.tab === 'host') return;
      this.tab = 'host';
      this.render();
    });

    const joinTab = document.createElement('button');
    joinTab.className = `online-tab ${this.tab === 'join' ? 'active' : ''}`;
    joinTab.disabled = this.busy;
    joinTab.textContent = '加入房间 (P2 加入)';
    joinTab.addEventListener('click', () => {
      if (this.tab === 'join') return;
      this.tab = 'join';
      this.render();
    });

    tabs.append(hostTab, joinTab);
    panel.appendChild(tabs);

    const body = document.createElement('div');
    body.className = 'online-body';

    // Shared picker row
    const picker = document.createElement('div');
    picker.className = 'online-picker-row';

    const fighterGroup = document.createElement('label');
    fighterGroup.className = 'online-field';
    const fighterLabel = document.createElement('span');
    fighterLabel.textContent = '选择你的角色';
    fighterGroup.appendChild(fighterLabel);

    const fighterSelect = document.createElement('select');
    fighterSelect.className = 'online-select';
    fighterSelect.disabled = this.busy;
    for (const f of FIGHTER_LIST) {
      const opt = document.createElement('option');
      opt.value = f.id;
      opt.textContent = `${f.name} (${f.englishName})`;
      if (f.id === this.selectedFighterId) opt.selected = true;
      fighterSelect.appendChild(opt);
    }
    fighterSelect.addEventListener('change', () => {
      this.selectedFighterId = fighterSelect.value;
      this.notifySelectionChangedIfEncoded();
    });
    fighterGroup.appendChild(fighterSelect);
    picker.appendChild(fighterGroup);

    if (this.tab === 'host') {
      const stageGroup = document.createElement('label');
      stageGroup.className = 'online-field';
      const stageLabel = document.createElement('span');
      stageLabel.textContent = '选择舞台';
      stageGroup.appendChild(stageLabel);

      const stageSelect = document.createElement('select');
      stageSelect.className = 'online-select';
      stageSelect.disabled = this.busy;
      for (const s of STAGE_LIST) {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.name.split(' · ')[0] ?? s.name;
        if (s.id === this.selectedStageId) opt.selected = true;
        stageSelect.appendChild(opt);
      }
      stageSelect.addEventListener('change', () => {
        this.selectedStageId = stageSelect.value;
        this.notifySelectionChangedIfEncoded();
      });
      stageGroup.appendChild(stageSelect);
      picker.appendChild(stageGroup);
    }

    const delayGroup = document.createElement('label');
    delayGroup.className = 'online-field';
    const delayLabel = document.createElement('span');
    delayLabel.textContent = '输入延迟 (回滚缓冲)';
    delayGroup.appendChild(delayLabel);

    const delaySelect = document.createElement('select');
    delaySelect.className = 'online-select';
    delaySelect.disabled = this.busy;
    const delayOptions: Array<{ value: number; label: string }> = [
      { value: 1, label: '1 帧 (推荐 <60ms)' },
      { value: 2, label: '2 帧 (跨网 60~120ms)' },
      { value: 3, label: '3 帧 (高延迟 >120ms)' },
    ];
    for (const d of delayOptions) {
      const opt = document.createElement('option');
      opt.value = String(d.value);
      opt.textContent = d.label;
      if (d.value === this.inputDelay) opt.selected = true;
      delaySelect.appendChild(opt);
    }
    delaySelect.addEventListener('change', () => {
      this.inputDelay = Number(delaySelect.value) || 1;
    });
    delayGroup.appendChild(delaySelect);
    picker.appendChild(delayGroup);

    body.appendChild(picker);

    if (this.tab === 'host') {
      this.renderHostTab(body);
    } else {
      this.renderJoinTab(body);
    }

    const tips = document.createElement('div');
    tips.className = 'online-tips';
    tips.innerHTML = `
      <div>• <strong>跨设备联机</strong>：房主复制 <code>KSR1:...</code> 邀请码发给好友 → 好友粘贴生成应答码发回 → 房主粘贴确认即可开战。</div>
      <div>• <strong>本机双标签页秒连</strong>：同浏览器新开一个标签页，在“加入房间”直接输入 <strong>6 位短码</strong> 自动配对。</div>
      <div>• 联机时双方均可自由使用 <strong>WASD + J/K/L/U/I</strong>、<strong>方向键 + 1~5</strong> 或手柄操作自己角色。</div>
    `;
    body.appendChild(tips);

    panel.appendChild(body);
  }

  private notifySelectionChangedIfEncoded(): void {
    if (
      this.tab === 'host' &&
      this.hostOfferCode &&
      (this.selectedFighterId !== this.hostEncodedFighterId ||
        this.selectedStageId !== this.hostEncodedStageId)
    ) {
      this.statusKind = 'warn';
      this.statusText = '角色或舞台已变更，请点击“重新生成房间与配对码”以更新邀请码';
      this.updateStatusBanner();
    } else if (
      this.tab === 'join' &&
      this.guestAnswerCode &&
      this.selectedFighterId !== this.guestEncodedFighterId
    ) {
      this.guestAnswerCode = '';
      this.statusKind = 'warn';
      this.statusText = '已切换角色，请重新点击“加入房间 / 生成应答码”';
      this.render();
    }
  }

  private renderHostTab(body: HTMLDivElement): void {
    const createBtn = document.createElement('button');
    createBtn.className = 'tool-btn accent online-primary-btn';
    createBtn.disabled = this.busy;
    createBtn.textContent = this.busy && !this.hostOfferCode
      ? '正在收集网络节点...'
      : this.hostOfferCode
        ? '重新生成房间与配对码'
        : '① 生成房间与邀请码';
    createBtn.addEventListener('click', () => {
      if (this.busy) return;
      this.busy = true;
      this.hostAnswerDraft = '';
      this.render();
      const fighterId = this.selectedFighterId;
      const stageId = this.selectedStageId;
      void this.peer
        .createHost(fighterId, stageId)
        .then(({ roomCode, offerCode }) => {
          this.hostRoomCode = roomCode;
          this.hostOfferCode = offerCode;
          this.hostEncodedFighterId = fighterId;
          this.hostEncodedStageId = stageId;
        })
        .catch((err: unknown) => {
          this.statusKind = 'err';
          this.statusText = err instanceof Error ? err.message : String(err);
        })
        .finally(() => {
          this.busy = false;
          if (this.openFlag) this.render();
        });
    });
    body.appendChild(createBtn);

    if (this.hostRoomCode && this.hostOfferCode) {
      const codeCard = document.createElement('div');
      codeCard.className = 'online-code-card';

      const shortRow = document.createElement('div');
      shortRow.className = 'online-short-code-row';
      const shortLabel = document.createElement('span');
      shortLabel.className = 'online-label';
      shortLabel.textContent = '本机双标签页 6 位短码：';
      const shortCodeEl = document.createElement('strong');
      shortCodeEl.className = 'online-short-code';
      shortCodeEl.textContent = this.hostRoomCode;
      const copyShortBtn = document.createElement('button');
      copyShortBtn.className = 'tool-btn gold-outline';
      copyShortBtn.textContent = '复制短码';
      copyShortBtn.addEventListener('click', () => void this.copyText(this.hostRoomCode, copyShortBtn));
      shortRow.append(shortLabel, shortCodeEl, copyShortBtn);
      codeCard.appendChild(shortRow);

      const offerLabel = document.createElement('div');
      offerLabel.className = 'online-label-row';
      const offerSpan = document.createElement('span');
      offerSpan.className = 'online-label';
      offerSpan.textContent = '跨设备完整邀请码 (发给对方)：';
      const copyOfferBtn = document.createElement('button');
      copyOfferBtn.className = 'tool-btn gold-outline';
      copyOfferBtn.textContent = '复制邀请码';
      copyOfferBtn.addEventListener('click', () => void this.copyText(this.hostOfferCode, copyOfferBtn));
      offerLabel.append(offerSpan, copyOfferBtn);
      codeCard.appendChild(offerLabel);

      const offerArea = document.createElement('textarea');
      offerArea.className = 'online-textarea';
      offerArea.readOnly = true;
      offerArea.value = this.hostOfferCode;
      offerArea.addEventListener('focus', () => offerArea.select());
      codeCard.appendChild(offerArea);

      body.appendChild(codeCard);

      // Step 2: paste answer
      const answerCard = document.createElement('div');
      answerCard.className = 'online-code-card';
      const ansLabelRow = document.createElement('div');
      ansLabelRow.className = 'online-label-row';
      const ansSpan = document.createElement('span');
      ansSpan.className = 'online-label';
      ansSpan.textContent = '② 粘贴对方发回的应答码 (KSR1:...)：';

      const pasteBtn = document.createElement('button');
      pasteBtn.className = 'tool-btn';
      pasteBtn.textContent = '从剪贴板粘贴';
      const answerInput = document.createElement('textarea');
      answerInput.className = 'online-textarea';
      answerInput.value = this.hostAnswerDraft;
      answerInput.placeholder = '在此粘贴对方发回的 KSR1:... 应答码（同浏览器用 6 位短码会自动连接，无需粘贴）';
      answerInput.addEventListener('input', () => {
        this.hostAnswerDraft = answerInput.value;
      });
      pasteBtn.addEventListener('click', () =>
        void this.pasteInto(answerInput, (val) => {
          this.hostAnswerDraft = val;
        }),
      );
      ansLabelRow.append(ansSpan, pasteBtn);
      answerCard.appendChild(ansLabelRow);
      answerCard.appendChild(answerInput);

      const submitAnswer = () => {
        if (this.busy) return;
        const raw = answerInput.value.trim();
        this.hostAnswerDraft = raw;
        if (!raw) {
          this.statusKind = 'warn';
          this.statusText = '请先粘贴对方的应答码';
          this.updateStatusBanner();
          return;
        }
        this.busy = true;
        connectBtn.disabled = true;
        this.updateStatusBanner();
        void this.peer
          .acceptAnswer(raw)
          .catch((err: unknown) => {
            this.statusKind = 'err';
            this.statusText = err instanceof Error ? err.message : String(err);
          })
          .finally(() => {
            this.busy = false;
            connectBtn.disabled = false;
            if (this.openFlag) this.updateStatusBanner();
          });
      };

      answerInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          submitAnswer();
        }
      });

      const connectBtn = document.createElement('button');
      connectBtn.className = 'tool-btn accent online-primary-btn';
      connectBtn.disabled = this.busy;
      connectBtn.textContent = '确认连接并开始对战';
      connectBtn.addEventListener('click', submitAnswer);
      answerCard.appendChild(connectBtn);
      body.appendChild(answerCard);
    }
  }

  private renderJoinTab(body: HTMLDivElement): void {
    const joinCard = document.createElement('div');
    joinCard.className = 'online-code-card';

    const labelRow = document.createElement('div');
    labelRow.className = 'online-label-row';
    const labelSpan = document.createElement('span');
    labelSpan.className = 'online-label';
    labelSpan.textContent = '① 输入 6 位短码（同浏览器）或粘贴 KSR1:... 邀请码（跨设备）：';

    const pasteBtn = document.createElement('button');
    pasteBtn.className = 'tool-btn';
    pasteBtn.textContent = '从剪贴板粘贴';
    const offerInput = document.createElement('textarea');
    offerInput.className = 'online-textarea';
    offerInput.value = this.joinInputDraft;
    offerInput.placeholder = '例如 6 位短码 AB3K7P，或房主发来的 KSR1:... 完整邀请码';
    offerInput.addEventListener('input', () => {
      this.joinInputDraft = offerInput.value;
    });
    pasteBtn.addEventListener('click', () =>
      void this.pasteInto(offerInput, (val) => {
        this.joinInputDraft = val;
      }),
    );
    labelRow.append(labelSpan, pasteBtn);
    joinCard.appendChild(labelRow);
    joinCard.appendChild(offerInput);

    const submitJoin = () => {
      if (this.busy) return;
      const raw = offerInput.value.trim();
      this.joinInputDraft = raw;
      if (!raw) {
        this.statusKind = 'warn';
        this.statusText = '请输入 6 位短码或粘贴 KSR1:... 邀请码';
        this.updateStatusBanner();
        return;
      }
      this.busy = true;
      this.guestAnswerCode = '';
      this.render();

      const fighterId = this.selectedFighterId;
      if (isShortRoomCode(raw)) {
        void this.peer
          .joinByRoomCode(raw, fighterId)
          .catch((err: unknown) => {
            this.statusKind = 'err';
            this.statusText = err instanceof Error ? err.message : String(err);
          })
          .finally(() => {
            this.busy = false;
            if (this.openFlag) this.render();
          });
      } else {
        void this.peer
          .joinWithOffer(raw, fighterId)
          .then(({ answerCode }) => {
            this.guestAnswerCode = answerCode;
            this.guestEncodedFighterId = fighterId;
          })
          .catch((err: unknown) => {
            this.statusKind = 'err';
            this.statusText = err instanceof Error ? err.message : String(err);
          })
          .finally(() => {
            this.busy = false;
            if (this.openFlag) this.render();
          });
      }
    };

    offerInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        submitJoin();
      }
    });

    const joinBtn = document.createElement('button');
    joinBtn.className = 'tool-btn accent online-primary-btn';
    joinBtn.disabled = this.busy;
    joinBtn.textContent = this.busy ? '正在配对并生成节点...' : '加入房间 / 生成应答码';
    joinBtn.addEventListener('click', submitJoin);
    joinCard.appendChild(joinBtn);
    body.appendChild(joinCard);

    if (this.guestAnswerCode) {
      const ansCard = document.createElement('div');
      ansCard.className = 'online-code-card';
      const ansLabelRow = document.createElement('div');
      ansLabelRow.className = 'online-label-row';
      const ansSpan = document.createElement('span');
      ansSpan.className = 'online-label';
      ansSpan.textContent = '② 把下方应答码发回给房主，等待房主确认即可开战：';
      const copyAnsBtn = document.createElement('button');
      copyAnsBtn.className = 'tool-btn gold-outline';
      copyAnsBtn.textContent = '复制应答码';
      copyAnsBtn.addEventListener('click', () => void this.copyText(this.guestAnswerCode, copyAnsBtn));
      ansLabelRow.append(ansSpan, copyAnsBtn);
      ansCard.appendChild(ansLabelRow);

      const ansArea = document.createElement('textarea');
      ansArea.className = 'online-textarea';
      ansArea.readOnly = true;
      ansArea.value = this.guestAnswerCode;
      ansArea.addEventListener('focus', () => ansArea.select());
      ansCard.appendChild(ansArea);
      body.appendChild(ansCard);
    }
  }

  private updateStatusBanner(): void {
    const bar = document.getElementById('online-status-bar');
    if (!bar) return;
    bar.className = `online-status ${this.statusKind}`;
    bar.textContent = this.statusText;
  }

  private updateConnectedStats(): void {
    const el = document.getElementById('online-rtt-val');
    if (!el) return;
    el.textContent = this.rttMs !== null ? `${this.rttMs} ms` : '测量中...';
  }

  private async copyText(text: string, btn: HTMLButtonElement): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      const prev = btn.textContent;
      btn.textContent = '已复制 ✓';
      window.setTimeout(() => {
        btn.textContent = prev;
      }, 1200);
    } catch {
      this.statusKind = 'warn';
      this.statusText = '浏览器未授权剪贴板，请点击文本框手动 Ctrl+C 复制';
      this.updateStatusBanner();
    }
  }

  private async pasteInto(
    target: HTMLTextAreaElement,
    onValue: (value: string) => void,
  ): Promise<void> {
    try {
      const value = (await navigator.clipboard.readText()).trim();
      target.value = value;
      onValue(value);
    } catch {
      target.focus();
      this.statusKind = 'warn';
      this.statusText = '无法直接读取剪贴板，请按 Ctrl+V 粘贴';
      this.updateStatusBanner();
    }
  }
}

function appendKvRow(
  parent: HTMLElement,
  label: string,
  value: string,
  valueId?: string,
): void {
  const row = document.createElement('div');
  row.className = 'online-kv';
  const span = document.createElement('span');
  span.textContent = label;
  const strong = document.createElement('strong');
  strong.textContent = value;
  if (valueId) strong.id = valueId;
  row.append(span, strong);
  parent.appendChild(row);
}
