import {
  getActiveHitboxes,
  getFighterHurtbox,
  getFighterPushbox,
  getProjectileHitbox,
  getPuppetHurtbox,
} from '@engine/core/collision';
import { type AABB, fromFixed } from '@engine/math/fixed';
import type { FighterDef } from '@engine/types/fighter';
import type { RollbackStats } from '@engine/types/netcode';
import { getPlatformPositionAtFrame, type StageDef } from '@engine/types/stage';
import type { GameState } from '@engine/types/state';

function drawWorldBox(
  ctx: CanvasRenderingContext2D,
  box: AABB,
  floorImageY: number,
  camX: number,
  camY: number,
  stroke: string,
  fill: string,
): void {
  const sx = Math.round(fromFixed(box.x) - camX);
  const sy = Math.round(floorImageY - fromFixed(box.y + box.h) - camY);
  const sw = Math.round(fromFixed(box.w));
  const sh = Math.round(fromFixed(box.h));

  ctx.fillStyle = fill;
  ctx.fillRect(sx, sy, sw, sh);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1;
  ctx.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sh - 1);
}

/**
 * Pixel-space collision geometry drawn onto `#game-canvas`:
 * Pushboxes (yellow), Hurtboxes (cyan), Active Hitboxes (red), Projectiles (magenta),
 * and exact One-Way Platform Surfaces (green dashed lines).
 */
export function renderDebugBoxes(
  ctx: CanvasRenderingContext2D,
  state: Readonly<GameState>,
  defs: readonly [FighterDef, FighterDef],
  stage: StageDef,
  camX: number,
  camY: number,
): void {
  const floorY = stage.floorImageY;

  ctx.save();
  ctx.strokeStyle = '#22c55e';
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 3]);
  for (const plat of stage.platforms) {
    const px = Math.round(fromFixed(getPlatformPositionAtFrame(plat, state.frame).x) - camX);
    const py = Math.round(floorY - fromFixed(plat.y) - camY);
    const pw = Math.round(fromFixed(plat.width));
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px + pw, py);
    ctx.stroke();
  }
  // Draw exact piecewise-linear walkable ground contour polyline!
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(34, 197, 94, 0.85)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (stage.groundProfile.length >= 2) {
    for (let i = 0; i < stage.groundProfile.length; i++) {
      const pt = stage.groundProfile[i]!;
      const gx = Math.round(fromFixed(pt.x) - camX);
      const gy = Math.round(floorY - fromFixed(pt.y) - camY);
      if (i === 0) ctx.moveTo(gx, gy);
      else ctx.lineTo(gx, gy);
    }
  } else {
    ctx.moveTo(0, Math.round(floorY - camY));
    ctx.lineTo(640, Math.round(floorY - camY));
  }
  ctx.stroke();

  // Draw interactive Bounce Pad trigger zones in bright cyan-gold!
  for (const pad of stage.bouncePads) {
    const bx = Math.round(fromFixed(pad.x - pad.halfWidth) - camX);
    const by = Math.round(floorY - fromFixed(pad.y) - 22 - camY);
    const bw = Math.round(fromFixed(pad.halfWidth * 2));
    ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
    ctx.fillRect(bx, by, bw, 24);
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, 23);
  }
  ctx.restore();

  for (let i = 0; i < 2; i++) {
    const f = state.fighters[i]!;
    const def = defs[i]!;
    drawWorldBox(ctx, getFighterPushbox(f, def), floorY, camX, camY, '#facc15', 'rgba(250,204,21,0.12)');
    drawWorldBox(ctx, getFighterHurtbox(f, def), floorY, camX, camY, '#38bdf8', 'rgba(56,189,248,0.14)');
    for (const hb of getActiveHitboxes(f, def)) {
      drawWorldBox(ctx, hb, floorY, camX, camY, '#f43f5e', 'rgba(244,63,94,0.28)');
    }
    if (f.puppet?.active && f.puppet.hp > 0) {
      drawWorldBox(
        ctx,
        getPuppetHurtbox(f.puppet),
        floorY,
        camX,
        camY,
        '#fbbf24',
        'rgba(251,191,36,0.18)',
      );
    }
  }

  for (const proj of state.projectiles) {
    drawWorldBox(ctx, getProjectileHitbox(proj), floorY, camX, camY, '#e879f9', 'rgba(232,121,249,0.28)');
  }
}

/**
 * Razor-sharp HD debug telemetry panel rendered onto `#hud-canvas` (zero pixelated font blur!).
 */
export function renderDebugTelemetryHD(
  ctx: CanvasRenderingContext2D,
  state: Readonly<GameState>,
  stage: StageDef,
  stats: RollbackStats,
  peerChecksum: number | null,
): void {
  const px = 10;
  const py = 62;
  const pw = 310;
  const ph = peerChecksum !== null ? 84 : 70;

  ctx.save();
  ctx.fillStyle = 'rgba(7, 11, 22, 0.86)';
  ctx.fillRect(px, py, pw, ph);
  ctx.strokeStyle = 'rgba(103, 232, 249, 0.45)';
  ctx.lineWidth = 1;
  ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);

  ctx.font = '600 8.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.textAlign = 'left';

  const f0 = state.fighters[0];
  const f1 = state.fighters[1];
  const hashHex = `0x${stats.localChecksum.toString(16).padStart(8, '0')}`;

  ctx.fillStyle = '#67e8f9';
  ctx.fillText(
    `FRAME:${state.frame}  HASH:${hashHex}  STOP:${state.hitstopFrames}  STAGE:${stage.id}`,
    px + 7,
    py + 13,
  );

  ctx.fillStyle = '#f1f5f9';
  ctx.fillText(
    `P1:${f0.action}(${f0.actionFrame}) ${f0.facing > 0 ? '→' : '←'} ${f0.currentMove ?? '-'} Y:${Math.round(fromFixed(f0.y))} ${f0.standingPlatformId ? 'PLAT' : f0.grounded ? 'GND' : 'AIR'} ADV:${f0.lastFrameAdvantage >= 0 ? '+' : ''}${f0.lastFrameAdvantage}f`,
    px + 7,
    py + 26,
  );
  ctx.fillText(
    `P2:${f1.action}(${f1.actionFrame}) ${f1.facing > 0 ? '→' : '←'} ${f1.currentMove ?? '-'} Y:${Math.round(fromFixed(f1.y))} ${f1.standingPlatformId ? 'PLAT' : f1.grounded ? 'GND' : 'AIR'} ADV:${f1.lastFrameAdvantage >= 0 ? '+' : ''}${f1.lastFrameAdvantage}f`,
    px + 7,
    py + 39,
  );

  ctx.fillStyle = stats.desyncDetected ? '#fb7185' : '#4ade80';
  ctx.fillText(
    `ROLLBACKS:${stats.totalRollbacks}  LAST:${stats.lastRollbackDepth}f  MAX:${stats.maxObservedRollback}f  PRED:${stats.predictedFrames}f`,
    px + 7,
    py + 52,
  );

  ctx.fillStyle = '#94a3b8';
  ctx.fillText('BOX: [GRN]Platform [YEL]Push [CYN]Hurt [RED]Hit [MAG]Proj', px + 7, py + 64);

  if (peerChecksum !== null) {
    const peerHex = `0x${peerChecksum.toString(16).padStart(8, '0')}`;
    ctx.fillStyle = stats.desyncDetected ? '#f87171' : '#fde047';
    ctx.fillText(
      `NET SIM PEER-B:${peerHex}  ${stats.desyncDetected ? 'DESYNC!' : 'DETERMINISTIC OK'}`,
      px + 7,
      py + 77,
    );
  }

  ctx.restore();
}
