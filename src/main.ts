import './style.css';

import { SynthAudio } from '@audio/synthAudio';
import type { INetTransport } from '@engine/types/netcode';
import { getFighterDef } from '@game/data/roster';
import { getStageDef, STAGE_LIST } from '@game/data/stages';
import type { OnlineMatchMeta } from '@game/net/onlinePeer';
import { GameSession, type PlayMode } from '@game/session/gameSession';
import { LocalInputManager } from '@input/keyboardInput';
import { CanvasRenderer } from '@render/canvasRenderer';
import { AnimationWorkbench } from './studio/animationWorkbench';
import { OnlinePairingOverlay } from './ui/onlineModal';
import { keyIconHtml } from './ui/keyPrompt';
import { VersusSelectOverlay } from './ui/versusSelect';

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as T;
}

function bootstrap(): void {
  const canvas = requireEl<HTMLCanvasElement>('game-canvas');
  const hudCanvas = requireEl<HTMLCanvasElement>('hud-canvas');
  const overlayRoot = requireEl<HTMLDivElement>('overlay-root');
  const btnSelectModal = requireEl<HTMLButtonElement>('btn-select-modal');
  const btnStage = requireEl<HTMLButtonElement>('btn-stage');
  const btnMode2p = requireEl<HTMLButtonElement>('btn-mode-2p');
  const btnModeCpu = requireEl<HTMLButtonElement>('btn-mode-cpu');
  const btnModeTraining = requireEl<HTMLButtonElement>('btn-mode-training');
  const btnOnline = requireEl<HTMLButtonElement>('btn-online');
  const btnDebug = requireEl<HTMLButtonElement>('btn-debug');
  const btnWorkbench = requireEl<HTMLButtonElement>('btn-workbench');
  const btnRollbackSim = requireEl<HTMLButtonElement>('btn-rollback-sim');
  const btnMute = requireEl<HTMLButtonElement>('btn-mute');
  const btnRestart = requireEl<HTMLButtonElement>('btn-restart');
  const workbenchRoot = requireEl<HTMLDivElement>('workbench-root');

  const input = new LocalInputManager();
  const audio = new SynthAudio();
  const renderer = new CanvasRenderer(canvas, hudCanvas);

  const session = new GameSession({
    p1Id: 'firefly',
    p2Id: 'danheng',
    stageId: 'penacony',
    mode: '2p',
    rollbackSimLatencyFrames: 0,
  });

  const syncRendererReset = () => {
    const p1Def = getFighterDef(session.getP1Id());
    const p2Def = getFighterDef(session.getP2Id());
    renderer.reset(p1Def.maxHp, p2Def.maxHp, getStageDef(session.getStageId()));
  };
  syncRendererReset();

  const workbench = new AnimationWorkbench(workbenchRoot, renderer.sprites, () => {
    updateToolbarState();
  });
  const reopenHint = workbench.hydrateFromStorage();

  // Synchronized online session state: connect -> select -> fight -> mutual rematch -> re-select!
  type OnlineFlowPhase = 'none' | 'select' | 'fighting' | 'rematch';
  let activeOnlineConn: {
    meta: OnlineMatchMeta;
    transport: INetTransport;
    inputDelay: number;
  } | null = null;
  let onlinePhase: OnlineFlowPhase = 'none';
  let localRematchReady = false;
  let remoteRematchReady = false;
  let rematchBarEl: HTMLDivElement | null = null;

  const hideRematchBar = () => {
    if (rematchBarEl) {
      rematchBarEl.remove();
      rematchBarEl = null;
    }
  };

  const renderRematchBar = () => {
    if (
      onlinePhase !== 'rematch' ||
      !activeOnlineConn ||
      onlineModal.isOpen() ||
      versusSelect.isOpen()
    ) {
      hideRematchBar();
      return;
    }
    const me = activeOnlineConn.meta.localPlayer;
    const p1Ready = me === 0 ? localRematchReady : remoteRematchReady;
    const p2Ready = me === 1 ? localRematchReady : remoteRematchReady;

    if (!rematchBarEl) {
      rematchBarEl = document.createElement('div');
      rematchBarEl.className = 'online-rematch-bar';
      overlayRoot.appendChild(rematchBarEl);
    }

    rematchBarEl.innerHTML = `
      <div class="online-rematch-status">
        <span class="online-rematch-pill ${p1Ready ? 'ready' : ''}">P1 ${p1Ready ? '已准备 ✓' : '等待中'}</span>
        <span class="online-rematch-pill ${p2Ready ? 'ready' : ''}">P2 ${p2Ready ? '已准备 ✓' : '等待中'}</span>
      </div>
      <div class="online-rematch-actions">
        <button class="tool-btn accent" id="btn-online-rematch" ${localRematchReady ? 'disabled' : ''}>
          ${localRematchReady ? '已同意 · 等待对手...' : '再来一局（重选角色与舞台） [R]'}
        </button>
        <button class="tool-btn online-danger" id="btn-online-leave">退出联机</button>
      </div>
    `;
    rematchBarEl.querySelector('#btn-online-rematch')?.addEventListener('click', () => {
      requestOnlineRematchVote();
    });
    rematchBarEl.querySelector('#btn-online-leave')?.addEventListener('click', () => {
      onlineModal.disconnect('已主动退出联机');
    });
  };

  const enterOnlineSelect = () => {
    if (!activeOnlineConn) return;
    hideRematchBar();
    localRematchReady = false;
    remoteRematchReady = false;
    onlinePhase = 'select';
    input.clearHeld();
    if (onlineModal.isOpen()) {
      onlineModal.close();
    }
    versusSelect.openOnline(
      activeOnlineConn.meta.localPlayer,
      session.getP1Id(),
      session.getP2Id(),
      session.getStageId(),
    );
    updateToolbarState();
  };

  const requestOnlineRematchVote = () => {
    if (!activeOnlineConn || onlinePhase !== 'rematch' || localRematchReady) return;
    audio.playUiConfirm();
    localRematchReady = true;
    onlineModal.sendLobbyMessage({ type: 'rematch_vote', ready: true });
    if (remoteRematchReady) {
      enterOnlineSelect();
    } else {
      renderRematchBar();
    }
  };

  const startOnlineBattle = (p1Id: string, p2Id: string, stageId: string, seed: number) => {
    if (!activeOnlineConn) return;
    hideRematchBar();
    localRematchReady = false;
    remoteRematchReady = false;
    onlinePhase = 'fighting';
    activeOnlineConn.meta = {
      ...activeOnlineConn.meta,
      p1Id,
      p2Id,
      stageId,
      seed,
    };
    onlineModal.updateConnectedSelection(p1Id, p2Id, stageId);
    input.clearHeld();
    session.startOnlineMatch({
      localPlayer: activeOnlineConn.meta.localPlayer,
      p1Id,
      p2Id,
      stageId,
      seed,
      transport: activeOnlineConn.transport,
      inputDelay: activeOnlineConn.inputDelay,
    });
    syncRendererReset();
    updateToolbarState();
  };

  const versusSelect = new VersusSelectOverlay(overlayRoot, renderer.sprites, audio, {
    onConfirm: (p1Id, p2Id, stageId) => {
      audio.unlock();
      if (onlineModal.isConnected()) {
        onlineModal.disconnect();
      }
      session.setFighters(p1Id, p2Id);
      session.setStage(stageId);
      syncRendererReset();
      updateToolbarState();
    },
    onClose: () => {
      updateToolbarState();
      renderRematchBar();
    },
    onOnlineMessage: (msg) => {
      onlineModal.sendLobbyMessage(msg);
    },
    onOnlineConfirm: (p1Id, p2Id, stageId, seed) => {
      audio.unlock();
      startOnlineBattle(p1Id, p2Id, stageId, seed);
    },
    onOnlineCancel: () => {
      onlineModal.disconnect('已退出联机房间');
    },
  });

  const onlineModal = new OnlinePairingOverlay(overlayRoot, {
    onMatchReady: (meta, transport, inputDelay) => {
      audio.unlock();
      activeOnlineConn = { meta, transport, inputDelay };
      enterOnlineSelect();
    },
    onRematch: () => {
      audio.unlock();
      if (activeOnlineConn) {
        enterOnlineSelect();
      }
    },
    onLobbyMessage: (msg) => {
      if (msg.type === 'select_open') {
        enterOnlineSelect();
      } else if (msg.type === 'rematch_vote') {
        remoteRematchReady = msg.ready;
        if (onlinePhase === 'rematch' && localRematchReady && remoteRematchReady) {
          enterOnlineSelect();
        } else {
          renderRematchBar();
        }
      } else {
        versusSelect.applyRemoteMessage(msg);
      }
    },
    onRequestReselect: () => {
      if (!activeOnlineConn) return;
      onlineModal.sendLobbyMessage({ type: 'select_open' });
      enterOnlineSelect();
    },
    onDisconnect: () => {
      activeOnlineConn = null;
      onlinePhase = 'none';
      localRematchReady = false;
      remoteRematchReady = false;
      hideRematchBar();
      if (versusSelect.isOpen()) {
        versusSelect.close();
      }
      if (session.getMode() === 'online') {
        session.leaveOnlineMatch('2p');
        syncRendererReset();
      }
      updateToolbarState();
    },
    onStateChange: () => {
      updateToolbarState();
      renderRematchBar();
    },
  });

  const setBtnLabel = (btn: HTMLButtonElement, text: string) => {
    const label = btn.querySelector<HTMLElement>('.btn-label');
    if (label) label.textContent = text;
    else btn.textContent = text;
  };

  const ONLINE_ICO = `<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></svg>`;

  const updateToolbarState = () => {
    const mode = session.getMode();
    const stageDef = getStageDef(session.getStageId());
    setBtnLabel(btnStage, `舞台: ${stageDef.name.split(' · ')[0]}`);
    btnMode2p.classList.toggle('active', mode === '2p');
    btnModeCpu.classList.toggle('active', mode === 'cpu');
    btnModeTraining.classList.toggle('active', mode === 'training');
    const onlineConnected = onlineModal.isConnected();
    const rtt = onlineModal.getRttMs();
    const modeTag = onlineModal.getTransportMode() === 'relay' ? '中继' : 'P2P';
    btnOnline.classList.toggle('active', onlineModal.isOpen() || onlineConnected);
    btnOnline.innerHTML = onlineConnected
      ? `${ONLINE_ICO}<span class="btn-label">已联机 · ${modeTag}${rtt !== null ? ` (${rtt}ms)` : ''}</span>`
      : `${ONLINE_ICO}<span class="btn-label">联机</span>${keyIconHtml('o', 'O', 'xs')}`;
    btnDebug.classList.toggle('active', renderer.showDebug);
    btnWorkbench.classList.toggle('active', workbench.isOpen());
    btnSelectModal.classList.toggle('active', versusSelect.isOpen());

    const simFrames = session.getRollbackSimLatency();
    btnRollbackSim.classList.toggle('active', simFrames > 0);
    setBtnLabel(btnRollbackSim, simFrames > 0 ? `回滚: ${simFrames}f` : '回滚: 关');

    setBtnLabel(btnMute, audio.isMuted() ? '音效: 关' : '音效: 开');
    btnMute.classList.toggle('active', !audio.isMuted());
  };

  const toggleOnlineModal = () => {
    audio.unlock();
    if (onlineModal.isOpen()) {
      audio.playUiCancel();
      onlineModal.close();
    } else {
      if (versusSelect.isOpen()) {
        versusSelect.close();
      }
      input.clearHeld();
      audio.playUiMove();
      const localPlayer = session.getOnlineLocalPlayer();
      const defaultFighter =
        localPlayer === 1 ? session.getP2Id() : session.getP1Id();
      onlineModal.open(defaultFighter, session.getStageId());
      updateToolbarState();
    }
  };

  const toggleSelectModal = () => {
    audio.unlock();
    if (activeOnlineConn && onlineModal.isConnected()) {
      if (onlinePhase === 'rematch') {
        requestOnlineRematchVote();
      } else if (onlinePhase === 'fighting') {
        onlineModal.sendLobbyMessage({ type: 'select_open' });
        enterOnlineSelect();
      }
      return;
    }
    if (onlineModal.isOpen()) {
      onlineModal.close();
    }
    if (versusSelect.isOpen()) {
      audio.playUiCancel();
      versusSelect.close();
    } else {
      audio.playUiMove();
      versusSelect.open(
        session.getP1Id(),
        session.getP2Id(),
        session.getStageId(),
        session.getMode(),
      );
      updateToolbarState();
    }
  };

  const cycleStage = () => {
    audio.unlock();
    if (onlineModal.isConnected()) {
      onlineModal.disconnect();
    }
    const idx = STAGE_LIST.findIndex((s) => s.id === session.getStageId());
    const next = STAGE_LIST[(idx + 1) % STAGE_LIST.length]!;
    session.setStage(next.id);
    syncRendererReset();
    updateToolbarState();
  };

  const switchMode = (mode: PlayMode) => {
    audio.unlock();
    if (onlineModal.isConnected() && mode !== 'online') {
      onlineModal.disconnect();
    }
    session.setMode(mode);
    if (mode === 'training') {
      renderer.showDebug = true;
    }
    syncRendererReset();
    updateToolbarState();
  };

  btnSelectModal.addEventListener('click', toggleSelectModal);
  btnStage.addEventListener('click', cycleStage);
  btnMode2p.addEventListener('click', () => switchMode('2p'));
  btnModeCpu.addEventListener('click', () => switchMode('cpu'));
  btnModeTraining.addEventListener('click', () => switchMode('training'));
  btnOnline.addEventListener('click', toggleOnlineModal);

  btnDebug.addEventListener('click', () => {
    renderer.showDebug = !renderer.showDebug;
    updateToolbarState();
  });

  btnWorkbench.addEventListener('click', () => {
    if (versusSelect.isOpen()) {
      versusSelect.close();
    }
    workbench.toggle(session.getP1Id());
    updateToolbarState();
  });

  btnRollbackSim.addEventListener('click', () => {
    if (onlineModal.isConnected()) {
      onlineModal.disconnect();
      session.leaveOnlineMatch('2p');
    }
    const nextLatency = session.getRollbackSimLatency() > 0 ? 0 : 4;
    session.setRollbackSimLatency(nextLatency);
    if (nextLatency > 0) {
      renderer.showDebug = true;
    }
    syncRendererReset();
    updateToolbarState();
  });

  btnMute.addEventListener('click', () => {
    audio.setMuted(!audio.isMuted());
    if (!audio.isMuted()) audio.unlock();
    updateToolbarState();
  });

  btnRestart.addEventListener('click', () => {
    audio.unlock();
    if (activeOnlineConn && onlineModal.isConnected()) {
      if (onlinePhase === 'rematch') {
        requestOnlineRematchVote();
      } else {
        onlineModal.sendLobbyMessage({ type: 'select_open' });
        enterOnlineSelect();
      }
      return;
    }
    session.reset();
    syncRendererReset();
  });

  window.addEventListener('keydown', (e: KeyboardEvent) => {
    audio.unlock();
    if (onlineModal.isOpen()) {
      if (onlineModal.handleKeyDown(e)) return;
    }
    if (workbench.isOpen()) {
      if (workbench.handleKeyDown(e)) return;
    }
    if (e.code === 'F2') {
      e.preventDefault();
      if (versusSelect.isOpen()) {
        versusSelect.close();
      }
      workbench.toggle(session.getP1Id());
      updateToolbarState();
      return;
    }
    if (e.code === 'KeyO' && !e.ctrlKey && !e.metaKey && !versusSelect.isOpen()) {
      e.preventDefault();
      toggleOnlineModal();
      return;
    }
    if (e.code === 'Tab') {
      e.preventDefault();
      toggleSelectModal();
      return;
    }
    if (versusSelect.isOpen()) {
      if (versusSelect.handleKeyDown(e)) return;
    }
    if (e.code === 'F1') {
      e.preventDefault();
      renderer.showDebug = !renderer.showDebug;
      updateToolbarState();
    } else if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey && !versusSelect.isOpen()) {
      if (activeOnlineConn && onlineModal.isConnected()) {
        if (onlinePhase === 'rematch') {
          requestOnlineRematchVote();
        } else {
          onlineModal.sendLobbyMessage({ type: 'select_open' });
          enterOnlineSelect();
        }
        return;
      }
      session.reset();
      syncRendererReset();
    } else if (e.code === 'KeyM' && !e.ctrlKey && !e.metaKey && !versusSelect.isOpen()) {
      audio.setMuted(!audio.isMuted());
      updateToolbarState();
    }
  });

  updateToolbarState();

  // Reopen right back into the exact clip after Vite saves spriteManifests.ts, or via ?studio=1 / #studio
  if (reopenHint) {
    workbench.show(reopenHint.fighterId, reopenHint.clipKey, reopenHint.banner);
    updateToolbarState();
  } else if (
    new URLSearchParams(window.location.search).has('studio') ||
    window.location.hash === '#studio'
  ) {
    workbench.show(session.getP1Id());
    updateToolbarState();
  } else {
    onlineModal.applyUrlInviteIfPresent(session.getP1Id(), session.getStageId());
  }

  let lastTimestamp = performance.now();

  // Keep online rollback packets ticking at ~60 Hz even when this tab is occluded (e.g. testing
  // 6-char room codes across two tabs of the same browser window, where rAF pauses in hidden tabs
  // while active WebRTC connections remain exempt from 1 Hz background timer throttling).
  window.setInterval(() => {
    if (
      !document.hidden ||
      onlinePhase !== 'fighting' ||
      session.getMode() !== 'online' ||
      !onlineModal.isConnected()
    ) {
      return;
    }
    const now = performance.now();
    const deltaMs = now - lastTimestamp;
    lastTimestamp = now;
    const activeStage = getStageDef(session.getStageId());
    session.update(
      deltaMs,
      () => 0,
      () => 0,
      (events) => {
        renderer.handleEvents(events, activeStage);
      },
    );
  }, 16);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      lastTimestamp = performance.now();
    }
  });

  const loop = (now: number) => {
    const deltaMs = now - lastTimestamp;
    lastTimestamp = now;

    if (workbench.isOpen()) {
      workbench.updateAndRender(deltaMs);
      requestAnimationFrame(loop);
      return;
    }

    if (versusSelect.isOpen()) {
      // Drain stale previous-match packets while picking characters (stop before stage confirm!).
      if (
        onlinePhase === 'select' &&
        activeOnlineConn &&
        versusSelect.getPhase() === 'character'
      ) {
        activeOnlineConn.transport.poll();
      }
      versusSelect.updateAndRender(deltaMs);
    } else if (
      onlinePhase !== 'select' &&
      (!onlineModal.isOpen() || session.getMode() === 'online')
    ) {
      const activeStage = getStageDef(session.getStageId());
      const isOnline = session.getMode() === 'online';
      session.update(
        deltaMs,
        () =>
          onlineModal.isOpen()
            ? 0
            : isOnline
              ? input.sampleAnyLocal()
              : input.samplePlayer(0),
        () =>
          onlineModal.isOpen()
            ? 0
            : isOnline
              ? input.sampleAnyLocal()
              : input.samplePlayer(1),
        (events) => {
          renderer.handleEvents(events, activeStage);
          audio.handleEvents(events);
        },
      );
      if (onlinePhase === 'fighting' && session.getState().phase === 'match_over') {
        onlinePhase = 'rematch';
        localRematchReady = false;
        renderRematchBar();
      }
    }

    const state = session.getState();
    const defs = [
      getFighterDef(state.fighters[0].fighterId),
      getFighterDef(state.fighters[1].fighterId),
    ] as const;
    const stage = getStageDef(state.stageId);
    const localOnlinePlayer = session.getOnlineLocalPlayer();
    const onlineHud =
      localOnlinePlayer !== null && onlineModal.isConnected()
        ? {
            localPlayer: localOnlinePlayer,
            rttMs: onlineModal.getRttMs(),
            stalled: session.isOnlineStalled(),
          }
        : null;

    renderer.render(
      state,
      defs,
      stage,
      session.getRollbackStats(),
      session.getPeerChecksum(),
      onlineHud,
    );
    requestAnimationFrame(loop);
  };

  requestAnimationFrame(loop);
}

bootstrap();
