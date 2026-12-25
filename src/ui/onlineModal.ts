import { isShortRoomCode, normalizeRoomCode } from '@engine/netcode/pairingCode';
import type { INetTransport } from '@engine/types/netcode';
import { FIGHTER_LIST, getFighterDef } from '@game/data/roster';
import { getStageDef, STAGE_LIST } from '@game/data/stages';
import {
  checkSignalingServerHealth,
  normalizeSignalingServerUrl,
  type OnlineConnectionStatus,
  type OnlineMatchMeta,
  OnlinePeerSession,
  type OnlineTransportMode,
} from '@game/net/onlinePeer';

export interface OnlinePairingCallbacks {
  onMatchReady: (meta: OnlineMatchMeta, transport: INetTransport, inputDelay: number) => void;
  onRematch: (seed: number) => void;
  onDisconnect: (reason: string) => void;
  onStateChange: () => void;
}

type ModalTab = 'host' | 'join';

const STORAGE_SERVER_KEY = 'ksr_online_server_url';
const DEFAULT_ONLINE_SERVER_URL = 'https://ksr-signaling.windskyther.workers.dev';

function readDefaultServerUrl(): string {
  const envUrl = import.meta.env.VITE_ONLINE_SERVER_URL?.trim();
  return envUrl || DEFAULT_ONLINE_SERVER_URL;
}

function readInitialServerUrl(): string {
  try {
    const stored = window.localStorage.getItem(STORAGE_SERVER_KEY)?.trim();
    if (stored) return stored;
  } catch {
    // Ignore storage access errors
  }
  return readDefaultServerUrl();
}

/**
 * In-game overlay for online multiplayer.
 * Supports:
 * - Cross-device 6-char room codes via Cloudflare Worker signaling (Trickle ICE P2P + auto WebSocket Relay)
 * - Serverless copy-pasteable `KSR1:...` pairing codes (manual fallback)
 * - Same-browser dual-tab quick pairing via BroadcastChannel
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

  private serverUrl = readInitialServerUrl();
  private serverDraft = this.serverUrl;
  private serverHealthText = '';
  private serverHealthKind: 'info' | 'ok' | 'err' = 'info';
  private testingServer = false;

  private onlineRoomActive = false;
  private hostRoomCode = '';
  private hostOfferCode = '';
  private hostEncodedFighterId = '';
  private hostEncodedStageId = '';
  private hostAnswerDraft = '';

  private joinInputDraft = '';
  private guestAnswerCode = '';
  private guestEncodedFighterId = '';

  private statusText = '选择角色后创建房间或输入 6 位房间号加入';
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
        const modeLabel =
          this.peer.getTransportMode() === 'relay' ? 'WebSocket 自动中继' : 'WebRTC P2P 直连';
        this.statusText = `已连接房间 ${meta.roomCode}（${modeLabel}）！你是 ${meta.localPlayer === 0 ? 'P1 (房主 · 左侧)' : 'P2 (加入方 · 右侧)'}`;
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
        this.onlineRoomActive = false;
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

  getTransportMode(): OnlineTransportMode {
    return this.peer.getTransportMode();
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

  /**
   * If opened via an invite link (`?room=ABCDEF` and optional `&server=...`),
   * persist the server URL (if valid), pre-fill the Join tab, and open the modal.
   */
  applyUrlInviteIfPresent(defaultFighterId: string, defaultStageId: string): void {
    try {
      const params = new URLSearchParams(window.location.search);
      const rawServer = params.get('server')?.trim();
      if (rawServer && normalizeSignalingServerUrl(rawServer)) {
        this.saveServerUrl(rawServer);
      }
      const rawRoom = params.get('room')?.trim();
      if (rawRoom) {
        const room = normalizeRoomCode(rawRoom);
        if (room.length === 6) {
          this.tab = 'join';
          this.joinInputDraft = room;
          this.statusKind = 'info';
          this.statusText = `已填入邀请房间号 ${room}，选好角色后点击「加入房间」即可开战`;
          this.open(defaultFighterId, defaultStageId);
        }
      }
    } catch {
      // Ignore malformed URL params
    }
  }

  disconnect(notifyReason?: string): void {
    const wasConnected = this.connectedMeta !== null;
    this.peer.close();
    this.connectedMeta = null;
    this.onlineRoomActive = false;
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
    if (!this.connectedMeta && !this.hostOfferCode && !this.guestAnswerCode && !this.onlineRoomActive) {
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

  private saveServerUrl(raw: string): boolean {
    const trimmed = raw.trim();
    if (!trimmed) {
      this.serverUrl = '';
      this.serverDraft = '';
      try {
        window.localStorage.removeItem(STORAGE_SERVER_KEY);
      } catch {
        // Ignore
      }
      return true;
    }
    const norm = normalizeSignalingServerUrl(trimmed);
    if (!norm) return false;
    this.serverUrl = norm.httpBase;
    this.serverDraft = norm.httpBase;
    try {
      window.localStorage.setItem(STORAGE_SERVER_KEY, norm.httpBase);
    } catch {
      // Ignore
    }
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
      this.updateIceDiag();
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
    kicker.textContent = 'TRICKLE ICE P2P · AUTO RELAY · ROLLBACK NETCODE';
    const title = document.createElement('h2');
    title.className = 'online-title';
    title.textContent = '跨设备联机对战';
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
    const modeLabel =
      this.peer.getTransportMode() === 'relay' ? 'WebSocket 自动中继' : 'WebRTC P2P 直连';

    const card = document.createElement('div');
    card.className = 'online-connected-card';
    appendKvRow(card, '房间号', meta.roomCode);
    appendKvRow(card, '连接方式', modeLabel);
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

    const iceDiag = document.createElement('div');
    iceDiag.className = 'online-ice-diag';
    iceDiag.id = 'online-ice-diag';
    iceDiag.textContent = this.peer.getIceSummary();
    if (iceDiag.textContent) body.appendChild(iceDiag);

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

    // ICE candidate diagnostic line
    const iceDiag = document.createElement('div');
    iceDiag.className = 'online-ice-diag';
    iceDiag.id = 'online-ice-diag';
    iceDiag.textContent = this.peer.getIceSummary();
    if (iceDiag.textContent) body.appendChild(iceDiag);

    // Server settings section (auto-expanded when not yet configured)
    this.renderServerSettings(body);

    const tips = document.createElement('div');
    tips.className = 'online-tips';
    tips.innerHTML = this.serverUrl
      ? `
        <div>• <strong>跨设备 6 位房间号</strong>：房主创建后报 6 位短码或复制邀请链接，优先 <strong>Trickle ICE P2P 直连</strong>，受限网络自动切 <strong>WebSocket 中继</strong>。</div>
        <div>• <strong>本机双标签页</strong>：同浏览器打开新标签页输 6 位短码同样可连接。</div>
      `
      : `
        <div>• <strong>跨设备 6 位房间号</strong>：需在上方「联机服务器设置」填入你的免费 Cloudflare Worker 地址（详见 <code>workers/signaling/README.md</code>）。</div>
        <div>• <strong>未配服务器时</strong>：仍可使用 <code>KSR1:...</code> 手动配对码或同浏览器双标签页 6 位短码。</div>
      `;
    body.appendChild(tips);

    panel.appendChild(body);
  }

  private renderServerSettings(body: HTMLDivElement): void {
    const details = document.createElement('details');
    details.className = 'online-details';
    if (!this.serverUrl) details.open = true;

    const summary = document.createElement('summary');
    summary.textContent = this.serverUrl
      ? `联机服务器设置（已配置：${this.serverUrl}）`
      : '联机服务器设置（未配置 — 填入 Cloudflare Worker 地址以开启 6 位房间号秒连）';
    details.appendChild(summary);

    const row = document.createElement('div');
    row.className = 'online-server-row';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'online-input';
    input.placeholder = 'https://ksr-signaling.<子域>.workers.dev';
    input.value = this.serverDraft;
    input.addEventListener('input', () => {
      this.serverDraft = input.value;
    });

    const testBtn = document.createElement('button');
    testBtn.className = 'tool-btn';
    testBtn.disabled = this.testingServer;
    testBtn.textContent = this.testingServer ? '测试中...' : '测试连接';
    testBtn.addEventListener('click', () => {
      const target = input.value.trim();
      if (!target) {
        this.serverHealthKind = 'err';
        this.serverHealthText = '请先输入服务器地址';
        this.render();
        return;
      }
      this.testingServer = true;
      this.serverDraft = target;
      this.render();
      void checkSignalingServerHealth(target)
        .then((res) => {
          if (res.ok) {
            this.serverHealthKind = 'ok';
            this.serverHealthText = `连接正常 · ${res.latencyMs} ms · ${res.turnConfigured ? '已启用 TURN' : 'WebSocket 中继就绪'}`;
          } else {
            this.serverHealthKind = 'err';
            this.serverHealthText = `连接失败：${res.error ?? '未知错误'}`;
          }
        })
        .finally(() => {
          this.testingServer = false;
          if (this.openFlag) this.render();
        });
    });

    const saveBtn = document.createElement('button');
    saveBtn.className = 'tool-btn gold-outline';
    saveBtn.textContent = '保存';
    saveBtn.addEventListener('click', () => {
      const ok = this.saveServerUrl(input.value);
      if (!ok) {
        this.serverHealthKind = 'err';
        this.serverHealthText = '地址格式无效，请输入 https://...workers.dev';
      } else {
        this.serverHealthKind = 'ok';
        this.serverHealthText = this.serverUrl ? `已保存：${this.serverUrl}` : '已清除服务器地址';
      }
      this.render();
    });

    const clearBtn = document.createElement('button');
    clearBtn.className = 'tool-btn';
    clearBtn.textContent = '恢复默认';
    clearBtn.addEventListener('click', () => {
      try {
        window.localStorage.removeItem(STORAGE_SERVER_KEY);
      } catch {
        // Ignore
      }
      const fallbackUrl = readDefaultServerUrl();
      this.serverUrl = fallbackUrl;
      this.serverDraft = fallbackUrl;
      this.serverHealthKind = 'info';
      this.serverHealthText = `已恢复默认服务器：${fallbackUrl}`;
      this.render();
    });

    row.append(input, testBtn, saveBtn, clearBtn);
    details.appendChild(row);

    if (this.serverHealthText) {
      const hint = document.createElement('div');
      hint.className = `online-server-hint ${this.serverHealthKind}`;
      hint.textContent = this.serverHealthText;
      details.appendChild(hint);
    }

    body.appendChild(details);
  }

  private notifySelectionChangedIfEncoded(): void {
    const hostChanged =
      this.tab === 'host' &&
      (this.hostOfferCode || this.onlineRoomActive) &&
      (this.selectedFighterId !== this.hostEncodedFighterId ||
        this.selectedStageId !== this.hostEncodedStageId);
    if (hostChanged) {
      this.statusKind = 'warn';
      this.statusText = '角色或舞台已变更，请重新创建房间以同步最新选择';
      this.updateStatusBanner();
    } else if (
      this.tab === 'join' &&
      this.guestAnswerCode &&
      this.selectedFighterId !== this.guestEncodedFighterId
    ) {
      this.guestAnswerCode = '';
      this.statusKind = 'warn';
      this.statusText = '已切换角色，请重新点击「加入房间 / 生成应答码」';
      this.render();
    }
  }

  private buildInviteLink(roomCode: string): string {
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomCode);
    if (this.serverUrl) {
      url.searchParams.set('server', this.serverUrl);
    }
    return url.toString();
  }

  private renderHostTab(body: HTMLDivElement): void {
    if (this.serverUrl) {
      const createOnlineBtn = document.createElement('button');
      createOnlineBtn.className = 'tool-btn accent online-primary-btn';
      createOnlineBtn.disabled = this.busy;
      createOnlineBtn.textContent =
        this.busy && !this.onlineRoomActive
          ? '正在连接信令服务器...'
          : this.onlineRoomActive
            ? '重新创建 6 位联机房间'
            : '① 创建 6 位联机房间（跨设备秒连）';
      createOnlineBtn.addEventListener('click', () => {
        if (this.busy) return;
        this.busy = true;
        this.hostOfferCode = '';
        this.hostAnswerDraft = '';
        this.render();
        const fighterId = this.selectedFighterId;
        const stageId = this.selectedStageId;
        void this.peer
          .createOnlineRoom(this.serverUrl, fighterId, stageId)
          .then(({ roomCode }) => {
            this.onlineRoomActive = true;
            this.hostRoomCode = roomCode;
            this.hostEncodedFighterId = fighterId;
            this.hostEncodedStageId = stageId;
          })
          .catch((err: unknown) => {
            this.onlineRoomActive = false;
            this.statusKind = 'err';
            this.statusText = err instanceof Error ? err.message : String(err);
          })
          .finally(() => {
            this.busy = false;
            if (this.openFlag) this.render();
          });
      });
      body.appendChild(createOnlineBtn);

      if (this.onlineRoomActive && this.hostRoomCode) {
        const hero = document.createElement('div');
        hero.className = 'online-room-hero';

        const metaCol = document.createElement('div');
        metaCol.className = 'online-room-hero-meta';
        const lbl = document.createElement('span');
        lbl.className = 'online-label';
        lbl.textContent = '把此 6 位房间号（或邀请链接）发给好友即可开战：';
        const codeEl = document.createElement('strong');
        codeEl.className = 'online-short-code';
        codeEl.textContent = this.hostRoomCode;
        metaCol.append(lbl, codeEl);

        const btnCol = document.createElement('div');
        btnCol.className = 'online-actions';
        const copyCodeBtn = document.createElement('button');
        copyCodeBtn.className = 'tool-btn gold-outline';
        copyCodeBtn.textContent = '复制房间号';
        copyCodeBtn.addEventListener('click', () => void this.copyText(this.hostRoomCode, copyCodeBtn));

        const copyLinkBtn = document.createElement('button');
        copyLinkBtn.className = 'tool-btn accent';
        copyLinkBtn.textContent = '复制邀请链接';
        copyLinkBtn.addEventListener(
          'click',
          () => void this.copyText(this.buildInviteLink(this.hostRoomCode), copyLinkBtn),
        );

        btnCol.append(copyCodeBtn, copyLinkBtn);
        hero.append(metaCol, btnCol);
        body.appendChild(hero);
      }

      // Collapsible manual KSR1 fallback
      const fallback = document.createElement('details');
      fallback.className = 'online-details';
      if (this.hostOfferCode) fallback.open = true;
      const fSummary = document.createElement('summary');
      fSummary.textContent = '备用：无服务器 KSR1 手动配对码';
      fallback.appendChild(fSummary);
      const inner = document.createElement('div');
      inner.className = 'online-details-body';
      this.appendManualHostControls(inner);
      fallback.appendChild(inner);
      body.appendChild(fallback);
    } else {
      this.appendManualHostControls(body);
    }
  }

  private appendManualHostControls(container: HTMLDivElement): void {
    const createBtn = document.createElement('button');
    createBtn.className = this.serverUrl
      ? 'tool-btn online-primary-btn'
      : 'tool-btn accent online-primary-btn';
    createBtn.disabled = this.busy;
    createBtn.textContent =
      this.busy && !this.hostOfferCode
        ? '正在收集网络节点...'
        : this.hostOfferCode
          ? '重新生成 KSR1 配对码'
          : '生成无服务器房间与 KSR1 邀请码';
    createBtn.addEventListener('click', () => {
      if (this.busy) return;
      this.busy = true;
      this.onlineRoomActive = false;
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
    container.appendChild(createBtn);

    if (this.hostRoomCode && this.hostOfferCode && !this.onlineRoomActive) {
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

      container.appendChild(codeCard);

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
      answerInput.placeholder = '在此粘贴对方发回的 KSR1:... 应答码';
      answerInput.addEventListener('input', () => {
        this.hostAnswerDraft = answerInput.value;
      });
      pasteBtn.addEventListener('click', () =>
        void this.pasteInto(answerInput, (val) => {
          this.hostAnswerDraft = val;
        }),
      );
      ansLabelRow.append(ansSpan, pasteBtn);
      answerCard.append(ansLabelRow, answerInput);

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
      container.appendChild(answerCard);
    }
  }

  private renderJoinTab(body: HTMLDivElement): void {
    const joinCard = document.createElement('div');
    joinCard.className = 'online-code-card';

    const labelRow = document.createElement('div');
    labelRow.className = 'online-label-row';
    const labelSpan = document.createElement('span');
    labelSpan.className = 'online-label';
    labelSpan.textContent = this.serverUrl
      ? '① 输入 6 位房间号（跨设备秒连）或粘贴 KSR1:... 邀请码：'
      : '① 输入 6 位短码（同浏览器）或粘贴 KSR1:... 邀请码（跨设备）：';

    const pasteBtn = document.createElement('button');
    pasteBtn.className = 'tool-btn';
    pasteBtn.textContent = '从剪贴板粘贴';
    const offerInput = document.createElement('textarea');
    offerInput.className = 'online-textarea';
    offerInput.value = this.joinInputDraft;
    offerInput.placeholder = this.serverUrl
      ? '输入房主发来的 6 位房间号（例如 AB3K7P），或 KSR1:... 邀请码'
      : '例如 6 位短码 AB3K7P，或房主发来的 KSR1:... 完整邀请码';
    offerInput.addEventListener('input', () => {
      this.joinInputDraft = offerInput.value;
    });
    pasteBtn.addEventListener('click', () =>
      void this.pasteInto(offerInput, (val) => {
        this.joinInputDraft = val;
      }),
    );
    labelRow.append(labelSpan, pasteBtn);
    joinCard.append(labelRow, offerInput);

    const submitJoin = () => {
      if (this.busy) return;
      const raw = offerInput.value.trim();
      this.joinInputDraft = raw;
      if (!raw) {
        this.statusKind = 'warn';
        this.statusText = '请输入 6 位房间号或粘贴 KSR1:... 邀请码';
        this.updateStatusBanner();
        return;
      }
      this.busy = true;
      this.guestAnswerCode = '';
      this.onlineRoomActive = false;
      this.render();

      const fighterId = this.selectedFighterId;
      if (isShortRoomCode(raw)) {
        const joinPromise = this.serverUrl
          ? this.peer.joinOnlineRoom(this.serverUrl, raw, fighterId)
          : this.peer.joinByRoomCode(raw, fighterId);
        void joinPromise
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
    joinBtn.textContent = this.busy
      ? '正在连接房间...'
      : this.serverUrl
        ? '加入房间并自动连接'
        : '加入房间 / 生成应答码';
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

  private updateIceDiag(): void {
    const el = document.getElementById('online-ice-diag');
    if (!el) return;
    el.textContent = this.peer.getIceSummary();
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
