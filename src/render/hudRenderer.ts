import {
  MAX_MEMORIA,
  ROUND_INTRO_FRAMES,
  ROUND_OVER_FRAMES,
  ROUNDS_TO_WIN,
  SIM_FPS,
  VIEWPORT_HEIGHT,
  VIEWPORT_WIDTH,
} from '@engine/core/constants';
import type { ElementType, FighterDef } from '@engine/types/fighter';
import type { FighterState, GameState, PlayerIndex } from '@engine/types/state';
import type { SpriteRegistry } from './spriteRegistry';
import { getKeyIconImage } from '../ui/keyPrompt';

export interface OnlineHudInfo {
  localPlayer: PlayerIndex;
  rttMs: number | null;
  stalled: boolean;
}

const UI_FONT = '"Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
const NUM_FONT = '"Segoe UI", "DIN Alternate", ui-sans-serif, system-ui, sans-serif';

const ELEMENT_META: Record<
  ElementType,
  { label: string; color: string; glowRgb: string; bright: string }
> = {
  fire: { label: '火', color: '#ff6b35', glowRgb: '255, 107, 53', bright: '#fed7aa' },
  wind: { label: '风', color: '#34d399', glowRgb: '52, 211, 153', bright: '#a7f3d0' },
  physical: { label: '物', color: '#cbd5e1', glowRgb: '203, 213, 225', bright: '#f8fafc' },
  ice: { label: '冰', color: '#60a5fa', glowRgb: '96, 165, 250', bright: '#bfdbfe' },
  lightning: { label: '雷', color: '#c084fc', glowRgb: '192, 132, 252', bright: '#e9d5ff' },
  quantum: { label: '量', color: '#818cf8', glowRgb: '129, 140, 248', bright: '#c7d2fe' },
  imaginary: { label: '虚', color: '#fbbf24', glowRgb: '251, 191, 36', bright: '#fef08a' },
};

/**
 * Renders the Honkai: Star Rail fighting HUD onto the native HiDPI `#hud-canvas` overlay.
 * Because this runs on a full-resolution anti-aliased canvas scaled from 640x360 virtual coordinates,
 * every Chinese/English label, HP counter, combo callout, and Ultimate banner is razor-sharp HD
 * while keeping the pixel-art character portraits crisp!
 */
export function getRoundOverBannerText(
  state: Readonly<GameState>,
  defs: readonly [FighterDef, FighterDef],
): { title: string; subtitle: string; color: string } {
  const isTimeOver =
    state.roundTimerFrames <= 0 && state.fighters[0].hp > 0 && state.fighters[1].hp > 0;
  const title = isTimeOver ? 'TIME OVER' : 'K.O.!';
  const color = isTimeOver ? '#fbbf24' : '#fb7185';
  const subtitle =
    state.pendingRoundWinner === 0
      ? `${defs[0].name} 拿下本回合胜利`
      : state.pendingRoundWinner === 1
        ? `${defs[1].name} 拿下本回合胜利`
        : isTimeOver
          ? '平局 · DRAW'
          : '双败平局 · DOUBLE K.O.';
  return { title, subtitle, color };
}

export class HudRenderer {
  private readonly delayedHp: [number, number] = [1000, 1000];
  /** Per-side combo counter pop animation (hits last seen + frame it changed). */
  private readonly comboPop: [{ hits: number; frame: number }, { hits: number; frame: number }] = [
    { hits: 0, frame: 0 },
    { hits: 0, frame: 0 },
  ];

  reset(p1MaxHp: number, p2MaxHp: number): void {
    this.delayedHp[0] = p1MaxHp;
    this.delayedHp[1] = p2MaxHp;
    this.comboPop[0] = { hits: 0, frame: 0 };
    this.comboPop[1] = { hits: 0, frame: 0 };
  }

  render(
    ctx: CanvasRenderingContext2D,
    state: Readonly<GameState>,
    defs: readonly [FighterDef, FighterDef],
    sprites: SpriteRegistry,
    onlineInfo?: OnlineHudInfo | null,
  ): void {
    const f0 = state.fighters[0];
    const f1 = state.fighters[1];

    for (let i = 0; i < 2; i++) {
      const f = state.fighters[i]!;
      if (this.delayedHp[i]! > f.hp) {
        this.delayedHp[i] = Math.max(
          f.hp,
          this.delayedHp[i]! - Math.max(2, (this.delayedHp[i]! - f.hp) * 0.085),
        );
      } else {
        this.delayedHp[i] = f.hp;
      }
    }

    this.drawTopFighterHud(
      ctx,
      f0,
      defs[0],
      sprites.getPortrait(defs[0].id),
      this.delayedHp[0],
      true,
      state.frame,
      onlineInfo?.localPlayer === 0,
    );
    this.drawTopFighterHud(
      ctx,
      f1,
      defs[1],
      sprites.getPortrait(defs[1].id),
      this.delayedHp[1],
      false,
      state.frame,
      onlineInfo?.localPlayer === 1,
    );
    this.drawCenterTimer(ctx, state, onlineInfo);
    this.drawBottomDeck(
      ctx,
      f0,
      defs[0],
      sprites.getUltimateIcon(defs[0].id),
      true,
      state.frame,
      onlineInfo ? onlineInfo.localPlayer === 0 : null,
    );
    this.drawBottomDeck(
      ctx,
      f1,
      defs[1],
      sprites.getUltimateIcon(defs[1].id),
      false,
      state.frame,
      onlineInfo ? onlineInfo.localPlayer === 1 : null,
    );

    // Combo callouts: combo *received* by the opponent is credited to the attacker's side.
    const comboSides = [
      { victim: f1, side: 0, x: 18, align: 'left' as const, color: defs[0].palette.uiColor },
      { victim: f0, side: 1, x: VIEWPORT_WIDTH - 18, align: 'right' as const, color: defs[1].palette.uiColor },
    ];
    for (const c of comboSides) {
      const pop = this.comboPop[c.side]!;
      if (c.victim.comboCount !== pop.hits) {
        pop.hits = c.victim.comboCount;
        pop.frame = state.frame;
      }
      if (c.victim.comboCount >= 2) {
        const popT = Math.max(0, 1 - (state.frame - pop.frame) / 8);
        this.drawComboCallout(ctx, c.x, 112, c.victim.comboCount, c.victim.comboDamage, c.color, c.align, popT);
      }
    }

    if (state.superFlashFrames > 0 && state.superFlashOwner !== -1) {
      const ownerDef = defs[state.superFlashOwner]!;
      this.drawSuperFlashCutIn(
        ctx,
        ownerDef,
        sprites.getPortrait(ownerDef.id),
        sprites.getUltimateIcon(ownerDef.id),
        state.superFlashMoveName,
        state.superFlashFrames,
        state.superFlashOwner === 0,
      );
    }

    this.drawPhaseBanner(ctx, state, defs, onlineInfo);
  }

  private drawTopFighterHud(
    ctx: CanvasRenderingContext2D,
    f: FighterState,
    def: FighterDef,
    portrait: HTMLImageElement | null,
    delayedHp: number,
    isLeft: boolean,
    frame: number,
    isOnlineLocal = false,
  ): void {
    const portSize = 44;
    const portX = isLeft ? 10 : VIEWPORT_WIDTH - 10 - portSize;
    const portY = 8;

    const barW = 222;
    const barH = 14;
    const barX = isLeft ? portX + portSize + 6 : portX - 6 - barW;
    const barY = 23;

    const enhanced = f.enhancedFrames > 0;
    const hitFlash = f.action === 'hitstun' && f.actionFrame < 6;
    const elem = ELEMENT_META[def.element];

    // --- 1. Chamfered Portrait Frame (pixel-crisp portrait inside HD metallic border) ---
    ctx.save();
    drawChamferRect(ctx, portX - 2, portY - 2, portSize + 4, portSize + 4, 6);
    ctx.fillStyle = '#091020';
    ctx.fill();
    ctx.strokeStyle = hitFlash ? '#fb7185' : enhanced ? '#ff7a1f' : '#e6c27a';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.save();
    drawChamferRect(ctx, portX, portY, portSize, portSize, 5);
    ctx.clip();
    if (portrait) {
      ctx.imageSmoothingEnabled = false;
      if (isLeft) {
        ctx.drawImage(portrait, portX, portY, portSize, portSize);
      } else {
        ctx.translate(portX + portSize, portY);
        ctx.scale(-1, 1);
        ctx.drawImage(portrait, 0, 0, portSize, portSize);
      }
      ctx.imageSmoothingEnabled = true;
    } else {
      ctx.fillStyle = '#15223d';
      ctx.fillRect(portX, portY, portSize, portSize);
    }
    if (hitFlash) {
      ctx.fillStyle = 'rgba(244, 63, 94, 0.35)';
      ctx.fillRect(0, 0, VIEWPORT_WIDTH, VIEWPORT_HEIGHT);
    }
    ctx.restore();

    // Crisp HD Element Crest
    const badgeX = isLeft ? portX + portSize - 2 : portX + 2;
    const badgeY = portY + portSize - 2;
    ctx.fillStyle = '#091020';
    ctx.beginPath();
    ctx.arc(badgeX, badgeY, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = elem.color;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.font = `700 8.5px ${UI_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = elem.color;
    ctx.fillText(elem.label, badgeX, badgeY + 0.5);
    ctx.textBaseline = 'alphabetic';
    ctx.restore();

    // --- 2. Crisp HD Nameplate & Round Win Diamonds ---
    ctx.save();
    ctx.font = `700 10.5px ${UI_FONT}`;
    ctx.textAlign = isLeft ? 'left' : 'right';
    const nameX = isLeft ? barX + 2 : barX + barW - 2;
    const baseName = `${def.name}  ${def.englishName}`;
    drawCrispText(ctx, baseName, nameX, barY - 5, enhanced ? '#fdba74' : '#f8fafc');
    if (isOnlineLocal) {
      const nameW = ctx.measureText(baseName).width;
      ctx.font = `800 8.5px ${UI_FONT}`;
      const tagX = isLeft ? nameX + nameW + 6 : nameX - nameW - 6;
      drawCrispText(ctx, '★你', tagX, barY - 5.5, '#4ef2c8');
    }

    for (let r = 0; r < ROUNDS_TO_WIN; r++) {
      const pipX = isLeft ? barX + barW - 8 - r * 13 : barX + 8 + r * 13;
      const pipY = barY - 9;
      const won = r < f.roundsWon;
      ctx.fillStyle = won ? '#fbbf24' : '#1e293b';
      ctx.strokeStyle = won ? '#fef08a' : '#64748b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pipX, pipY - 4);
      ctx.lineTo(pipX + 4, pipY);
      ctx.lineTo(pipX, pipY + 4);
      ctx.lineTo(pipX - 4, pipY);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // --- 3. Skewed Chamfered HP Bar ---
    const skew = isLeft ? -6 : 6;
    drawSkewBar(ctx, barX - 2, barY - 2, barW + 4, barH + 4, skew);
    ctx.fillStyle = '#070c18';
    ctx.fill();
    ctx.strokeStyle = enhanced ? '#ff7a1f' : '#c9a66b';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.save();
    drawSkewBar(ctx, barX, barY, barW, barH, skew);
    ctx.clip();

    const emptyGrad = ctx.createLinearGradient(0, barY, 0, barY + barH);
    emptyGrad.addColorStop(0, '#0d1528');
    emptyGrad.addColorStop(1, '#1a2742');
    ctx.fillStyle = emptyGrad;
    ctx.fillRect(barX - 8, barY, barW + 16, barH);

    const delayRatio = Math.max(0, Math.min(1, delayedHp / f.maxHp));
    const hpRatio = Math.max(0, Math.min(1, f.hp / f.maxHp));
    const delayW = barW * delayRatio;
    const hpW = barW * hpRatio;
    // Arcade convention: bars are anchored at the portrait side and drain toward the center timer.
    // The skew overhang (±6px) is included at the anchored edge so a full bar fills the slanted shape.
    const fillRect = (w: number) => {
      if (w <= 0) return;
      if (isLeft) ctx.fillRect(barX - 8, barY, w + 8, barH);
      else ctx.fillRect(barX + barW - w, barY, w + 8, barH);
    };

    // Damage chip: flashes white right after the hit, then a pale rose trail (distinct from the low-HP red fill).
    const chipFresh = delayedHp - f.hp > f.maxHp * 0.04;
    ctx.fillStyle = hitFlash && chipFresh ? '#fff1f2' : 'rgba(253, 164, 175, 0.85)';
    fillRect(delayW);

    const hpGrad = ctx.createLinearGradient(barX, barY, barX + barW, barY);
    if (hpRatio < 0.25) {
      hpGrad.addColorStop(0, '#dc2626');
      hpGrad.addColorStop(1, '#fb923c');
    } else if (isLeft) {
      hpGrad.addColorStop(0, '#0284c7');
      hpGrad.addColorStop(0.55, def.palette.uiColor);
      hpGrad.addColorStop(1, '#a7f3d0');
    } else {
      hpGrad.addColorStop(0, '#a7f3d0');
      hpGrad.addColorStop(0.45, def.palette.uiColor);
      hpGrad.addColorStop(1, '#0284c7');
    }
    ctx.fillStyle = hpGrad;
    fillRect(hpW);

    // Low-HP danger pulse.
    if (hpRatio > 0 && hpRatio < 0.25) {
      ctx.fillStyle = `rgba(255, 255, 255, ${(0.1 + 0.12 * Math.sin(frame * 0.22)).toFixed(3)})`;
      fillRect(hpW);
    }

    // Leading-edge highlight at the HP tip.
    if (hpW > 1 && hpW < barW) {
      const tipX = isLeft ? barX + hpW : barX + barW - hpW;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.fillRect(tipX - 0.75, barY, 1.5, barH);
    }

    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(barX - 6, barY, barW + 12, 3);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
    ctx.fillRect(barX - 6, barY + barH - 3, barW + 12, 3);
    ctx.fillStyle = 'rgba(7, 12, 24, 0.26)';
    for (let s = 1; s < 5; s++) {
      ctx.fillRect(barX + (barW * s) / 5, barY, 1, barH);
    }
    ctx.restore();

    // Crisp HD HP Number
    ctx.font = `700 9.5px ${NUM_FONT}`;
    ctx.textAlign = isLeft ? 'left' : 'right';
    const hpTextX = isLeft ? barX + 5 : barX + barW - 5;
    drawCrispText(ctx, `${f.hp} / ${f.maxHp}`, hpTextX, barY + 10.5, '#ffffff');

    // --- 4. Crystal Toughness Bar (韧性条) ---
    const ty = barY + barH + 4;
    const th = 4;
    ctx.fillStyle = 'rgba(7, 12, 24, 0.9)';
    ctx.fillRect(barX - 1, ty - 1, barW + 2, th + 2);
    ctx.fillStyle = '#1a2540';
    ctx.fillRect(barX, ty, barW, th);

    const toughRatio = Math.max(0, Math.min(1, f.toughness / f.maxToughness));
    const toughW = barW * toughRatio;
    if (f.action === 'weakness_broken') {
      ctx.fillStyle = frame % 8 < 4 ? '#fde047' : '#ef4444';
      ctx.fillRect(barX, ty, barW, th);
      ctx.font = `800 9px ${UI_FONT}`;
      ctx.textAlign = isLeft ? 'left' : 'right';
      drawCrispText(ctx, '◆ 弱点击破 WEAKNESS BROKEN ◆', isLeft ? barX : barX + barW, ty + 15, '#fde047');
    } else {
      const toughGrad = ctx.createLinearGradient(0, ty, 0, ty + th);
      toughGrad.addColorStop(0, '#f8fafc');
      toughGrad.addColorStop(1, toughRatio < 0.3 ? '#fca5a5' : '#93c5fd');
      ctx.fillStyle = toughGrad;
      if (isLeft) {
        ctx.fillRect(barX, ty, toughW, th);
      } else {
        ctx.fillRect(barX + barW - toughW, ty, toughW, th);
      }
      ctx.fillStyle = '#0b1326';
      for (let t = 1; t < 4; t++) {
        ctx.fillRect(barX + (barW * t) / 4, ty, 1, th);
      }
    }

    // --- 5. Enhanced Install Bar (Firefly Complete Combustion SAM) ---
    if (enhanced) {
      const ey = ty + 8;
      const ew = (barW * Math.min(600, f.enhancedFrames)) / 600;
      ctx.fillStyle = '#2d0e05';
      ctx.fillRect(barX, ey, barW, 4);
      ctx.fillStyle = frame % 6 < 3 ? '#ff7a1f' : '#fde047';
      ctx.fillRect(isLeft ? barX : barX + barW - ew, ey, ew, 4);
      ctx.font = `700 9px ${UI_FONT}`;
      ctx.textAlign = isLeft ? 'left' : 'right';
      drawCrispText(ctx, `✦ ${def.enhancedFormName ?? '强化形态'}`, isLeft ? barX : barX + barW, ey + 14, '#fdba74');
    }

    // --- 5b. Dual-Form 「忆质」 Meter (March 7th ↔ Evernight) ---
    if (def.hasDualForm) {
      const my = ty + 8;
      const mw = (barW * Math.max(0, Math.min(MAX_MEMORIA, f.memoria))) / MAX_MEMORIA;
      ctx.fillStyle = f.evernightForm ? '#260814' : '#082032';
      ctx.fillRect(barX, my, barW, 4);
      ctx.fillStyle = f.evernightForm ? '#fb7185' : '#67e8f9';
      ctx.fillRect(isLeft ? barX : barX + barW - mw, my, mw, 4);
      ctx.font = `700 8.5px ${UI_FONT}`;
      ctx.textAlign = isLeft ? 'left' : 'right';
      const formLabel = f.evernightForm
        ? `◈ 长夜月 · 忆质 ${f.memoria}/${MAX_MEMORIA}`
        : `❄ 三月七 · 忆质 ${f.memoria}/${MAX_MEMORIA}`;
      drawCrispText(
        ctx,
        formLabel,
        isLeft ? barX : barX + barW,
        my + 13,
        f.evernightForm ? '#fda4af' : '#bae6fd',
      );
    }

    // --- 5c. Active 「冰封留影」 Debuff Badge ---
    if (f.iceMarkTimer > 0 && f.action !== 'weakness_broken') {
      const iy = def.hasDualForm ? ty + 24 : enhanced ? ty + 24 : ty + 14;
      ctx.font = `700 8.5px ${UI_FONT}`;
      ctx.textAlign = isLeft ? 'left' : 'right';
      drawCrispText(ctx, '❄ 冰封留影', isLeft ? barX : barX + barW, iy, '#67e8f9');
    }

    ctx.restore();
  }

  private drawCenterTimer(
    ctx: CanvasRenderingContext2D,
    state: Readonly<GameState>,
    onlineInfo?: OnlineHudInfo | null,
  ): void {
    const cx = VIEWPORT_WIDTH / 2;
    const y = 7;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx - 21, y);
    ctx.lineTo(cx + 21, y);
    ctx.lineTo(cx + 28, y + 7);
    ctx.lineTo(cx + 28, y + 30);
    ctx.lineTo(cx + 21, y + 37);
    ctx.lineTo(cx - 21, y + 37);
    ctx.lineTo(cx - 28, y + 30);
    ctx.lineTo(cx - 28, y + 7);
    ctx.closePath();
    const seconds = Math.ceil(state.roundTimerFrames / SIM_FPS);
    const lowTime = seconds <= 15 && !state.trainingMode;
    const timerGrad = ctx.createLinearGradient(0, y, 0, y + 37);
    timerGrad.addColorStop(0, 'rgba(22, 32, 58, 0.95)');
    timerGrad.addColorStop(1, 'rgba(6, 10, 22, 0.95)');
    ctx.fillStyle = timerGrad;
    ctx.fill();
    ctx.strokeStyle = lowTime ? '#fb7185' : '#e6c27a';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.font = `800 19px ${NUM_FONT}`;
    ctx.textAlign = 'center';
    const timeStr = state.trainingMode ? '∞' : String(seconds).padStart(2, '0');
    // Heartbeat pulse in the last 10 seconds of a live round.
    const pulse =
      lowTime && seconds <= 10 && state.phase === 'fighting'
        ? 1 + 0.12 * Math.max(0, 1 - (state.roundTimerFrames % SIM_FPS) / 12)
        : 1;
    ctx.save();
    ctx.translate(cx, y + 18);
    ctx.scale(pulse, pulse);
    drawCrispText(ctx, timeStr, 0, 7, lowTime ? '#fb7185' : '#fef3c7');
    ctx.restore();

    ctx.fillStyle = 'rgba(10, 17, 34, 0.88)';
    ctx.fillRect(cx - 28, y + 39, 56, 12);
    ctx.font = `700 8px ${UI_FONT}`;
    ctx.fillStyle = '#e6c27a';
    ctx.fillText(state.trainingMode ? '练习模式' : `ROUND ${state.roundNumber}`, cx, y + 48);

    if (onlineInfo) {
      const pillW = onlineInfo.stalled ? 72 : 62;
      ctx.fillStyle = 'rgba(7, 12, 24, 0.9)';
      ctx.fillRect(cx - pillW / 2, y + 52, pillW, 11);
      ctx.font = `700 7.5px ${UI_FONT}`;
      if (onlineInfo.stalled) {
        ctx.fillStyle = '#fde047';
        ctx.fillText('⟳ 等待对手同步', cx, y + 60);
      } else {
        const rtt = onlineInfo.rttMs;
        ctx.fillStyle = rtt === null ? '#94a3b8' : rtt < 65 ? '#4ef2c8' : rtt < 130 ? '#fde047' : '#fb7185';
        ctx.fillText(rtt !== null ? `P2P · ${rtt}ms` : 'P2P · 已直连', cx, y + 60);
      }
    }
    ctx.restore();
  }

  private drawBottomDeck(
    ctx: CanvasRenderingContext2D,
    f: FighterState,
    def: FighterDef,
    ultIcon: HTMLImageElement | null,
    isLeft: boolean,
    frame: number,
    isOnlineLocal: boolean | null = null,
  ): void {
    const elem = ELEMENT_META[def.element];
    const ultReady = f.energy >= f.maxEnergy;
    const orbR = 20;
    const orbX = isLeft ? 28 : VIEWPORT_WIDTH - 28;
    const orbY = VIEWPORT_HEIGHT - 25;

    ctx.save();

    if (ultReady) {
      const glowR = orbR + 3 + Math.sin(frame * 0.2) * 2;
      ctx.strokeStyle = `rgba(${elem.glowRgb}, 0.85)`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(orbX, orbY, glowR, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(8, 13, 28, 0.94)';
    ctx.beginPath();
    ctx.arc(orbX, orbY, orbR, 0, Math.PI * 2);
    ctx.fill();

    // Liquid fill rising inside the orb + official StarRailRes Ultimate icon.
    const energyRatio = Math.max(0, Math.min(1, f.energy / f.maxEnergy));
    ctx.save();
    ctx.beginPath();
    ctx.arc(orbX, orbY, orbR - 3.5, 0, Math.PI * 2);
    ctx.clip();

    if (energyRatio > 0) {
      const liquidTop = orbY + (orbR - 3.5) - (orbR - 3.5) * 2 * energyRatio;
      const wave = ultReady ? 0 : Math.sin(frame * 0.15) * 1.2;
      ctx.globalAlpha = ultReady ? 0.44 : 0.28;
      ctx.fillStyle = elem.color;
      ctx.fillRect(orbX - orbR, liquidTop + wave, orbR * 2, orbR * 2);
    }

    if (ultIcon) {
      if (ultReady) {
        const rad = ctx.createRadialGradient(orbX, orbY, 2, orbX, orbY, orbR);
        rad.addColorStop(0, `rgba(${elem.glowRgb}, 0.62)`);
        rad.addColorStop(1, `rgba(${elem.glowRgb}, 0)`);
        ctx.globalAlpha = 1;
        ctx.fillStyle = rad;
        ctx.fillRect(orbX - orbR, orbY - orbR, orbR * 2, orbR * 2);
      }
      const pulseScale = ultReady ? 1 + Math.sin(frame * 0.16) * 0.04 : 1;
      const iconSize = (orbR - 3) * 1.85 * pulseScale;
      ctx.globalAlpha = ultReady ? 1 : 0.42 + energyRatio * 0.38;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(ultIcon, orbX - iconSize / 2, orbY - iconSize / 2, iconSize, iconSize);
    }
    ctx.restore();

    const startAng = -Math.PI / 2;
    const endAng = startAng + (Math.PI * 2 * f.energy) / f.maxEnergy;
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(orbX, orbY, orbR - 2.5, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = ultReady ? elem.bright : elem.color;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(orbX, orbY, orbR - 2.5, startAng, endAng);
    ctx.stroke();

    ctx.textAlign = 'center';
    if (ultReady) {
      if (!ultIcon) {
        ctx.font = `800 8.5px ${UI_FONT}`;
        drawCrispText(ctx, '终结技', orbX, orbY + 2, elem.bright);
      }
      const keyX = isLeft ? orbX + orbR - 4 : orbX - orbR + 4;
      const keyY = orbY + orbR - 4;
      ctx.fillStyle = '#070c18';
      ctx.beginPath();
      ctx.arc(keyX, keyY, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = elem.color;
      ctx.lineWidth = 1.25;
      ctx.stroke();

      const keyId = isOnlineLocal === null ? (isLeft ? 'u' : '4') : isOnlineLocal ? 'u' : null;
      const keyImg = keyId ? getKeyIconImage(keyId) : null;
      if (keyImg) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(keyImg, keyX - 6.5, keyY - 6.5, 13, 13);
      } else {
        ctx.font = `800 ${keyId ? '8px' : '5.5px'} ${NUM_FONT}`;
        drawCrispText(ctx, keyId ? keyId.toUpperCase() : 'MAX', keyX, keyY + 2.5, elem.bright);
      }
    } else if (ultIcon) {
      const badgeW = 24;
      const badgeH = 10;
      const badgeY = orbY + orbR - 7;
      drawChamferRect(ctx, orbX - badgeW / 2, badgeY, badgeW, badgeH, 3);
      ctx.fillStyle = 'rgba(7, 12, 24, 0.92)';
      ctx.fill();
      ctx.strokeStyle = `rgba(${elem.glowRgb}, 0.65)`;
      ctx.lineWidth = 0.85;
      ctx.stroke();
      ctx.font = `700 7.5px ${NUM_FONT}`;
      drawCrispText(ctx, `${Math.floor(energyRatio * 100)}%`, orbX, badgeY + 7.5, '#f8fafc');
    } else {
      ctx.font = `600 6.5px ${UI_FONT}`;
      drawCrispText(ctx, '能量', orbX, orbY - 4, '#94a3b8');
      ctx.font = `700 10px ${NUM_FONT}`;
      drawCrispText(ctx, `${Math.floor(energyRatio * 100)}%`, orbX, orbY + 7, '#f8fafc');
    }

    // Skill Points (战技点 SP) Chamfered Pill Deck
    const deckW = 142;
    const deckH = 22;
    const deckX = isLeft ? orbX + orbR + 8 : orbX - orbR - 8 - deckW;
    const deckY = VIEWPORT_HEIGHT - 34;

    drawChamferRect(ctx, deckX, deckY, deckW, deckH, 5);
    ctx.fillStyle = 'rgba(8, 14, 28, 0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(230, 194, 122, 0.58)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = `700 9px ${UI_FONT}`;
    ctx.textAlign = isLeft ? 'left' : 'right';
    drawCrispText(ctx, '战技点', isLeft ? deckX + 7 : deckX + deckW - 7, deckY + 14.5, '#e6c27a');

    for (let i = 0; i < f.maxSp; i++) {
      const sx = isLeft ? deckX + 46 + i * 19 : deckX + deckW - 46 - i * 19;
      const sy = deckY + 11;
      const filled = i < f.sp;
      drawFourPointStar(ctx, sx, sy, filled ? 6.5 : 5, filled ? '#fde047' : '#1e293b', filled ? '#fef9c3' : '#475569');
    }

    // Air Mobility Bars (Double Jump & Air Dash indicators)
    const mobY = deckY - 6;
    const mobX = isLeft ? deckX + 4 : deckX + deckW - 44;
    ctx.fillStyle = f.airJumpsRemaining > 0 ? '#67e8f9' : '#334155';
    ctx.fillRect(mobX, mobY, 17, 3);
    ctx.fillStyle = f.airDashesRemaining > 0 ? '#4ef2c8' : '#334155';
    ctx.fillRect(mobX + 21, mobY, 17, 3);

    ctx.restore();
  }

  private drawComboCallout(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    hits: number,
    damage: number,
    color: string,
    align: 'left' | 'right',
    popT: number,
  ): void {
    ctx.save();
    const dir = align === 'left' ? 1 : -1;

    // Slanted backing plate fading out toward the stage.
    const plateW = 118;
    const plateX = align === 'left' ? x - 18 : x + 18 - plateW;
    const plateGrad = ctx.createLinearGradient(plateX, 0, plateX + plateW, 0);
    const solid = 'rgba(7, 11, 22, 0.72)';
    const clear = 'rgba(7, 11, 22, 0)';
    plateGrad.addColorStop(0, align === 'left' ? solid : clear);
    plateGrad.addColorStop(1, align === 'left' ? clear : solid);
    ctx.fillStyle = plateGrad;
    drawSkewBar(ctx, plateX, y - 22, plateW, 42, -8 * dir);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.fillRect(align === 'left' ? x - 18 : x + 15, y - 22, 3, 42);

    // Big hit counter pops on every new hit.
    const scale = 1 + 0.35 * popT * popT;
    ctx.textAlign = align;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.font = `italic 900 24px ${NUM_FONT}`;
    drawCrispText(ctx, String(hits), 0, 0, popT > 0.6 ? '#ffffff' : color);
    const numW = ctx.measureText(String(hits)).width;
    ctx.font = `italic 800 11px ${NUM_FONT}`;
    drawCrispText(ctx, 'HITS', dir * (numW + 4), 0, '#f8fafc');
    ctx.restore();

    ctx.font = `700 9.5px ${NUM_FONT}`;
    drawCrispText(ctx, `${damage} DMG`, x, y + 14, '#fef08a');
    ctx.restore();
  }

  private drawSuperFlashCutIn(
    ctx: CanvasRenderingContext2D,
    def: FighterDef,
    portrait: HTMLImageElement | null,
    ultIcon: HTMLImageElement | null,
    moveName: string,
    remainingFrames: number,
    fromLeft: boolean,
  ): void {
    const elem = ELEMENT_META[def.element];
    const cy = VIEWPORT_HEIGHT * 0.48;
    const slide = Math.min(1, (28 - remainingFrames) / 6);
    const bandH = 80 * slide;

    ctx.save();
    ctx.fillStyle = 'rgba(6, 10, 22, 0.9)';
    ctx.fillRect(0, cy - bandH / 2, VIEWPORT_WIDTH, bandH);

    ctx.fillStyle = elem.color;
    ctx.fillRect(0, cy - bandH / 2, VIEWPORT_WIDTH, 3);
    ctx.fillStyle = elem.bright;
    ctx.fillRect(0, cy + bandH / 2 - 3, VIEWPORT_WIDTH, 3);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    for (let i = 0; i < 6; i++) {
      const ly = cy - bandH / 2 + 10 + i * 11;
      ctx.fillRect(((remainingFrames * 28 + i * 97) % VIEWPORT_WIDTH) - 80, ly, 110, 2);
    }

    if (slide >= 0.65) {
      const pSize = 72;
      const slideOffset = (1 - slide) * 80;
      const px = fromLeft ? 48 - slideOffset : VIEWPORT_WIDTH - 48 - pSize + slideOffset;
      const py = cy - pSize / 2;

      if (portrait) {
        ctx.save();
        drawChamferRect(ctx, px, py, pSize, pSize, 8);
        ctx.clip();
        ctx.imageSmoothingEnabled = false;
        if (fromLeft) {
          ctx.drawImage(portrait, px, py, pSize, pSize);
        } else {
          ctx.translate(px + pSize, py);
          ctx.scale(-1, 1);
          ctx.drawImage(portrait, 0, 0, pSize, pSize);
        }
        ctx.imageSmoothingEnabled = true;
        ctx.restore();

        drawChamferRect(ctx, px, py, pSize, pSize, 8);
        ctx.strokeStyle = elem.color;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      const textX = fromLeft ? 136 : VIEWPORT_WIDTH - 136;
      ctx.textAlign = fromLeft ? 'left' : 'right';
      ctx.font = `700 10.5px ${UI_FONT}`;
      drawCrispText(ctx, `ULTIMATE // ${def.name} · ${def.englishName}`, textX, cy - 12, elem.color);

      let titleX = textX;
      if (ultIcon) {
        const iconR = 14;
        const iconCx = fromLeft ? textX + iconR : textX - iconR;
        const iconCy = cy + 9;
        ctx.save();
        ctx.fillStyle = `rgba(${elem.glowRgb}, 0.28)`;
        ctx.beginPath();
        ctx.arc(iconCx, iconCy, iconR + 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = elem.bright;
        ctx.lineWidth = 1.25;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(iconCx, iconCy, iconR - 1, 0, Math.PI * 2);
        ctx.clip();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(ultIcon, iconCx - iconR, iconCy - iconR, iconR * 2, iconR * 2);
        ctx.restore();
        titleX = fromLeft ? textX + iconR * 2 + 8 : textX - iconR * 2 - 8;
      }

      ctx.font = `900 22px ${UI_FONT}`;
      drawCrispText(ctx, moveName, titleX, cy + 16, elem.bright);
    }

    ctx.restore();
  }

  private drawPhaseBanner(
    ctx: CanvasRenderingContext2D,
    state: Readonly<GameState>,
    defs: readonly [FighterDef, FighterDef],
    onlineInfo?: OnlineHudInfo | null,
  ): void {
    let title = '';
    let subtitle = '';
    let color = '#fef08a';
    /** 0 → 1 entrance progress of the banner. */
    let enter = 1;

    if (state.phase === 'intro') {
      if (state.phaseTimer > 20) {
        title = `ROUND ${state.roundNumber}`;
        subtitle = '星穹对决 · 准备开始';
        color = '#e6c27a';
        enter = (ROUND_INTRO_FRAMES - state.phaseTimer) / 10;
      } else {
        title = 'FIGHT!';
        subtitle = '星穹对决开始';
        color = '#4ef2c8';
        enter = (20 - state.phaseTimer) / 5;
      }
    } else if (state.phase === 'round_over') {
      enter = (ROUND_OVER_FRAMES - state.phaseTimer) / 10;
      const banner = getRoundOverBannerText(state, defs);
      title = banner.title;
      subtitle = banner.subtitle;
      color = banner.color;
    } else if (state.phase === 'match_over') {
      const winnerDef = state.winner === 0 ? defs[0] : defs[1];
      title = `${winnerDef.name} WINS!`;
      subtitle = onlineInfo
        ? '双方同意「再来一局」后将重新选择角色与舞台'
        : '按 [R] 立即重开 · 按 [TAB] 切换角色与舞台';
      color = '#fde047';
    }

    if (!title) return;

    const cx = VIEWPORT_WIDTH / 2;
    const cy = VIEWPORT_HEIGHT * 0.47;
    const t = Math.max(0, Math.min(1, enter));
    const ease = 1 - (1 - t) * (1 - t) * (1 - t);
    const bandH = 58 * ease;
    if (bandH < 1) return;

    ctx.save();
    // Full-width cinematic ribbon that fades out at the screen edges (keeps the stage visible).
    const ribbon = ctx.createLinearGradient(0, 0, VIEWPORT_WIDTH, 0);
    ribbon.addColorStop(0, 'rgba(7, 11, 22, 0)');
    ribbon.addColorStop(0.22, 'rgba(7, 11, 22, 0.82)');
    ribbon.addColorStop(0.78, 'rgba(7, 11, 22, 0.82)');
    ribbon.addColorStop(1, 'rgba(7, 11, 22, 0)');
    ctx.fillStyle = ribbon;
    ctx.fillRect(0, cy - bandH / 2, VIEWPORT_WIDTH, bandH);

    const edge = ctx.createLinearGradient(0, 0, VIEWPORT_WIDTH, 0);
    edge.addColorStop(0, 'rgba(0,0,0,0)');
    edge.addColorStop(0.5, color);
    edge.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = edge;
    const lineW = VIEWPORT_WIDTH * ease;
    ctx.fillRect(cx - lineW / 2, cy - bandH / 2, lineW, 1.5);
    ctx.fillRect(cx - lineW / 2, cy + bandH / 2 - 1.5, lineW, 1.5);

    // Title slams in from slightly oversized.
    ctx.globalAlpha = t;
    ctx.textAlign = 'center';
    const titleScale = 1 + 0.4 * (1 - ease);
    ctx.save();
    ctx.translate(cx, cy + 3);
    ctx.scale(titleScale, titleScale);
    ctx.font = `italic 900 26px ${UI_FONT}`;
    drawCrispText(ctx, title, 0, 0, color);
    ctx.restore();

    ctx.font = `600 10px ${UI_FONT}`;
    drawCrispText(ctx, subtitle, cx, cy + 20, '#e2e8f0');
    ctx.restore();
  }
}

function drawCrispText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fill: string,
): void {
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = 'rgba(5, 9, 18, 0.92)';
  ctx.lineJoin = 'round';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

function drawChamferRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  cut: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + cut, y);
  ctx.lineTo(x + w - cut, y);
  ctx.lineTo(x + w, y + cut);
  ctx.lineTo(x + w, y + h - cut);
  ctx.lineTo(x + w - cut, y + h);
  ctx.lineTo(x + cut, y + h);
  ctx.lineTo(x, y + h - cut);
  ctx.lineTo(x, y + cut);
  ctx.closePath();
}

function drawSkewBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  skew: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + skew, y);
  ctx.lineTo(x + w + skew, y);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
}

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  fill: string,
  stroke: string,
): void {
  const inner = r * 0.38;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const rad = i % 2 === 0 ? r : inner;
    const ang = (i * Math.PI) / 4 - Math.PI / 2;
    const px = cx + Math.cos(ang) * rad;
    const py = cy + Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 0.9;
  ctx.stroke();
}
