import type { ResultsSummary, SourceMode } from '../types';
import type { ArenaThemeCombo } from './arenaThemes';

export interface ShareCardInput {
  results: ResultsSummary;
  sourceLabel: string;
  bpm?: number;
  isNewBest?: boolean;
  isFirstClear?: boolean;
  scoreDelta?: number;
  theme?: ArenaThemeCombo;
  siteUrl?: string;
}

const CARD_WIDTH = 1200;
const CARD_HEIGHT = 680;

const GRADE_GRADIENTS: Record<ResultsSummary['grade'], readonly [string, string, string]> = {
  S: ['#ffd166', '#ff8c42', '#ff3d71'],
  A: ['#2ef2ff', '#3b82f6', '#6366f1'],
  B: ['#34d399', '#0ea5e9', '#3b82f6'],
  C: ['#94a3b8', '#64748b', '#475569'],
};

const SOURCE_ACCENT_LABELS: Record<SourceMode, string> = {
  builtin: '内置示范曲',
  auto: '本地音频分析',
  noteflow_hybrid: 'NoteFlow 谱面',
  midi: 'MIDI 曲谱',
  random_practice: '随机节奏练枪',
};

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let trimmed = text;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
}

function formatDateLabel(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}.${m}.${d} ${hh}:${mm}`;
}

function drawEmblem(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, primary: string, secondary: string): void {
  ctx.save();
  const ringGrad = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  ringGrad.addColorStop(0, primary);
  ringGrad.addColorStop(0.55, '#6366f1');
  ringGrad.addColorStop(1, secondary);

  drawRoundedRect(ctx, cx - r, cy - r, r * 2, r * 2, r * 0.5);
  ctx.fillStyle = '#09132b';
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = ringGrad;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.64, 0, Math.PI * 2);
  ctx.strokeStyle = ringGrad;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.strokeStyle = primary;
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  const tickIn = r * 0.52;
  const tickOut = r * 0.8;
  ctx.beginPath();
  ctx.moveTo(cx, cy - tickOut);
  ctx.lineTo(cx, cy - tickIn);
  ctx.moveTo(cx, cy + tickIn);
  ctx.lineTo(cx, cy + tickOut);
  ctx.moveTo(cx - tickOut, cy);
  ctx.lineTo(cx - tickIn, cy);
  ctx.moveTo(cx + tickIn, cy);
  ctx.lineTo(cx + tickOut, cy);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.22, 0, Math.PI * 2);
  ctx.fillStyle = primary;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.1, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();
}

export function renderShareCardCanvas(input: ShareCardInput): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('无法初始化战绩卡片画布');
  }

  const { results } = input;
  const primary = input.theme?.palette.ui.accentPrimary ?? '#00e5ff';
  const secondary = input.theme?.palette.ui.accentSecondary ?? '#ff3d71';
  const siteUrl = input.siteUrl ?? 'noteshot.zxssssbfl.top';
  const fontSans = '"Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';

  // 1. Deep space background gradient
  const bgGrad = ctx.createLinearGradient(0, 0, CARD_WIDTH, CARD_HEIGHT);
  bgGrad.addColorStop(0, '#060c1c');
  bgGrad.addColorStop(0.52, '#0a1430');
  bgGrad.addColorStop(1, '#110926');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  // Ambient neon glows
  const glowA = ctx.createRadialGradient(CARD_WIDTH * 0.84, CARD_HEIGHT * 0.22, 20, CARD_WIDTH * 0.84, CARD_HEIGHT * 0.22, 420);
  glowA.addColorStop(0, `${primary}44`);
  glowA.addColorStop(1, `${primary}00`);
  ctx.fillStyle = glowA;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  const glowB = ctx.createRadialGradient(CARD_WIDTH * 0.14, CARD_HEIGHT * 0.85, 20, CARD_WIDTH * 0.14, CARD_HEIGHT * 0.85, 380);
  glowB.addColorStop(0, `${secondary}33`);
  glowB.addColorStop(1, `${secondary}00`);
  ctx.fillStyle = glowB;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  // Subtle perspective grid at bottom
  ctx.save();
  ctx.strokeStyle = `${primary}1c`;
  ctx.lineWidth = 1.2;
  const horizonY = 515;
  for (let y = horizonY; y <= CARD_HEIGHT; y += 34) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(CARD_WIDTH, y);
    ctx.stroke();
  }
  for (let i = -5; i <= 5; i++) {
    ctx.beginPath();
    ctx.moveTo(CARD_WIDTH / 2 + i * 75, horizonY);
    ctx.lineTo(CARD_WIDTH / 2 + i * 240, CARD_HEIGHT);
    ctx.stroke();
  }
  ctx.restore();

  // Outer glass card frame
  const pad = 34;
  const frameW = CARD_WIDTH - pad * 2;
  const frameH = CARD_HEIGHT - pad * 2;
  const borderGrad = ctx.createLinearGradient(pad, pad, pad + frameW, pad + frameH);
  borderGrad.addColorStop(0, `${primary}99`);
  borderGrad.addColorStop(0.5, '#6366f166');
  borderGrad.addColorStop(1, `${secondary}99`);

  drawRoundedRect(ctx, pad, pad, frameW, frameH, 26);
  ctx.fillStyle = 'rgba(8, 16, 36, 0.78)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = borderGrad;
  ctx.stroke();

  // Top accent bar inside frame
  const topBarGrad = ctx.createLinearGradient(pad + 28, pad, pad + frameW - 28, pad);
  topBarGrad.addColorStop(0, primary);
  topBarGrad.addColorStop(0.55, '#6366f1');
  topBarGrad.addColorStop(1, secondary);
  drawRoundedRect(ctx, pad + 32, pad + 1, frameW - 64, 4, 2);
  ctx.fillStyle = topBarGrad;
  ctx.fill();

  // 2. Header row: Brand on left, mode & timestamp on right
  const innerX = pad + 42;
  const innerRight = CARD_WIDTH - pad - 42;
  const innerW = innerRight - innerX;

  drawEmblem(ctx, innerX + 24, pad + 56, 24, primary, secondary);

  ctx.font = `900 28px ${fontSans}`;
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  ctx.fillText('NOTE', innerX + 60, pad + 48);
  const noteWidth = ctx.measureText('NOTE').width;
  ctx.fillStyle = primary;
  ctx.fillText('SHOT', innerX + 60 + noteWidth, pad + 48);

  ctx.font = `700 12px ${fontSans}`;
  ctx.fillStyle = '#8faad4';
  ctx.fillText('3D RHYTHM FPS · PRECISION RANGE', innerX + 60, pad + 72);

  // Right header pills
  const modeLabel = input.sourceLabel || SOURCE_ACCENT_LABELS[results.sourceMode];
  const dateText = formatDateLabel();
  ctx.font = `600 14px ${fontSans}`;
  ctx.textAlign = 'right';
  ctx.fillStyle = '#8faad4';
  ctx.fillText(dateText, innerRight, pad + 70);

  ctx.font = `700 13px ${fontSans}`;
  const modePillW = ctx.measureText(modeLabel).width + 28;
  drawRoundedRect(ctx, innerRight - modePillW, pad + 30, modePillW, 28, 14);
  ctx.fillStyle = `${primary}22`;
  ctx.fill();
  ctx.strokeStyle = `${primary}77`;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = '#d9f8ff';
  ctx.textAlign = 'center';
  ctx.fillText(modeLabel, innerRight - modePillW / 2, pad + 44);
  ctx.textAlign = 'left';

  // Divider
  ctx.strokeStyle = 'rgba(148, 178, 230, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(innerX, pad + 102);
  ctx.lineTo(innerRight, pad + 102);
  ctx.stroke();

  // 3. Track Title + Hero Score + Grade Badge
  const hasBpmInTitle = /\bbpm\b/i.test(results.title);
  const displayTitle =
    input.bpm && input.bpm > 0 && !hasBpmInTitle
      ? `${results.title} · ${Math.round(input.bpm)} BPM`
      : results.title;

  ctx.font = `800 32px ${fontSans}`;
  ctx.fillStyle = '#f8fbff';
  ctx.textBaseline = 'top';
  ctx.fillText(truncateText(ctx, displayTitle, innerW - 180), innerX, pad + 122);

  const judgeLine = `CRIT ${results.critPerfects}  ·  PERFECT ${results.perfects}  ·  GREAT ${results.greats}  ·  GOOD ${results.goods}  ·  MISS ${results.misses}`;
  ctx.font = `600 15px ${fontSans}`;
  ctx.fillStyle = '#92acd4';
  ctx.fillText(judgeLine, innerX, pad + 165);

  // Score block
  ctx.font = `700 14px ${fontSans}`;
  ctx.fillStyle = '#7f9bc8';
  ctx.fillText('TOTAL SCORE', innerX, pad + 206);

  const scoreText = Math.round(results.score).toLocaleString('en-US');
  ctx.font = `900 72px ${fontSans}`;
  const scoreGrad = ctx.createLinearGradient(innerX, pad + 224, innerX, pad + 296);
  scoreGrad.addColorStop(0, '#ffffff');
  scoreGrad.addColorStop(1, '#bfefff');
  ctx.fillStyle = scoreGrad;
  ctx.fillText(scoreText, innerX, pad + 222);

  const scoreW = ctx.measureText(scoreText).width;
  if (input.isNewBest) {
    const badgeLabel = input.isFirstClear
      ? '首次纪录'
      : input.scoreDelta && input.scoreDelta > 0
        ? `NEW BEST  +${Math.round(input.scoreDelta).toLocaleString('en-US')}`
        : 'NEW BEST';
    ctx.font = `900 15px ${fontSans}`;
    const bw = ctx.measureText(badgeLabel).width + 26;
    const bx = innerX + scoreW + 18;
    const by = pad + 242;
    drawRoundedRect(ctx, bx, by, bw, 32, 16);
    const nbGrad = ctx.createLinearGradient(bx, by, bx + bw, by + 32);
    nbGrad.addColorStop(0, '#ffd166');
    nbGrad.addColorStop(1, '#ff3d71');
    ctx.fillStyle = nbGrad;
    ctx.fill();
    ctx.fillStyle = '#091020';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeLabel, bx + 13, by + 16);
    ctx.textBaseline = 'top';
  }

  // Right-side Grade Badge
  const gradeColors = GRADE_GRADIENTS[results.grade];
  const badgeSize = 136;
  const badgeX = innerRight - badgeSize;
  const badgeY = pad + 134;

  ctx.save();
  const gradeGlow = ctx.createRadialGradient(
    badgeX + badgeSize / 2,
    badgeY + badgeSize / 2,
    20,
    badgeX + badgeSize / 2,
    badgeY + badgeSize / 2,
    115,
  );
  gradeGlow.addColorStop(0, `${gradeColors[0]}55`);
  gradeGlow.addColorStop(1, `${gradeColors[2]}00`);
  ctx.fillStyle = gradeGlow;
  ctx.fillRect(badgeX - 50, badgeY - 50, badgeSize + 100, badgeSize + 100);

  drawRoundedRect(ctx, badgeX, badgeY, badgeSize, badgeSize, 30);
  const gGrad = ctx.createLinearGradient(badgeX, badgeY, badgeX + badgeSize, badgeY + badgeSize);
  gGrad.addColorStop(0, gradeColors[0]);
  gGrad.addColorStop(0.55, gradeColors[1]);
  gGrad.addColorStop(1, gradeColors[2]);
  ctx.fillStyle = gGrad;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.stroke();

  ctx.font = `900 80px ${fontSans}`;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 12;
  ctx.fillText(results.grade, badgeX + badgeSize / 2, badgeY + badgeSize / 2 + 4);
  ctx.restore();

  // 4. Metric Cards Row (4 cards)
  const cardsY = pad + 320;
  const cardGap = 16;
  const cardW = (innerW - cardGap * 3) / 4;
  const cardH = 104;

  const metrics: Array<{ label: string; value: string; accent: string }> = [
    { label: '命中率', value: `${results.accuracyPct.toFixed(1)}%`, accent: primary },
    { label: '靶心精准率', value: `${results.bullseyePct.toFixed(1)}%`, accent: '#ffd166' },
    { label: '最大连击', value: `${results.maxCombo}x`, accent: secondary },
    {
      label: '平均反应',
      value: results.hits > 0 && results.avgReactionMs > 0 ? `${Math.round(results.avgReactionMs)} ms` : '--',
      accent: '#7eeeff',
    },
  ];

  metrics.forEach((m, idx) => {
    const cx = innerX + idx * (cardW + cardGap);
    drawRoundedRect(ctx, cx, cardsY, cardW, cardH, 16);
    ctx.fillStyle = 'rgba(13, 25, 52, 0.85)';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(148, 184, 240, 0.18)';
    ctx.stroke();

    // Small top accent bar
    drawRoundedRect(ctx, cx + 18, cardsY + 14, 28, 3.5, 2);
    ctx.fillStyle = m.accent;
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `600 14px ${fontSans}`;
    ctx.fillStyle = '#8da8d4';
    ctx.fillText(m.label, cx + 18, cardsY + 28);

    ctx.font = `800 32px ${fontSans}`;
    ctx.fillStyle = '#f8fbff';
    ctx.fillText(m.value, cx + 18, cardsY + 52);
  });

  // 5. Timing Distribution Bar
  const timingY = pad + 444;
  const timingH = 88;
  drawRoundedRect(ctx, innerX, timingY, innerW, timingH, 16);
  ctx.fillStyle = 'rgba(13, 25, 52, 0.82)';
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = 'rgba(148, 184, 240, 0.16)';
  ctx.stroke();

  ctx.font = `600 14px ${fontSans}`;
  ctx.fillStyle = '#8da8d4';
  ctx.textBaseline = 'top';
  ctx.fillText('节奏偏差分布（Early / Perfect / Late）', innerX + 20, timingY + 14);

  const barX = innerX + 20;
  const barY = timingY + 40;
  const barW = innerW - 40;
  const barH = 12;

  ctx.save();
  drawRoundedRect(ctx, barX, barY, barW, barH, 6);
  ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(barX, barY, barW, barH);

  const totalPct = results.earlyPct + results.perfectPct + results.latePct;
  const earlyW = totalPct > 0 ? (results.earlyPct / totalPct) * barW : 0;
  const perfW = totalPct > 0 ? (results.perfectPct / totalPct) * barW : 0;
  const lateW = totalPct > 0 ? Math.max(0, barW - earlyW - perfW) : 0;

  if (earlyW > 0) {
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(barX, barY, earlyW, barH);
  }
  if (perfW > 0) {
    ctx.fillStyle = '#00e5ff';
    ctx.fillRect(barX + earlyW, barY, perfW, barH);
  }
  if (lateW > 0) {
    ctx.fillStyle = '#ff3d71';
    ctx.fillRect(barX + earlyW + perfW, barY, lateW, barH);
  }
  ctx.restore();

  ctx.font = `600 13px ${fontSans}`;
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#fbbf24';
  ctx.textAlign = 'left';
  ctx.fillText(`Early ${results.earlyPct.toFixed(1)}%`, barX, timingY + 60);

  ctx.fillStyle = '#5eeeff';
  ctx.textAlign = 'center';
  ctx.fillText(`Perfect ${results.perfectPct.toFixed(1)}%`, barX + barW / 2, timingY + 60);

  ctx.fillStyle = '#ff7296';
  ctx.textAlign = 'right';
  ctx.fillText(`Late ${results.latePct.toFixed(1)}%`, barX + barW, timingY + 60);
  ctx.textAlign = 'left';

  // 6. Footer Row
  const footerY = pad + frameH - 36;
  ctx.font = `600 15px ${fontSans}`;
  ctx.fillStyle = '#9fb6db';
  ctx.textBaseline = 'middle';
  const themeTag = input.theme ? ` · 靶场：${input.theme.shortLabel}` : '';
  ctx.fillText(`踩准每一拍，一枪锁定发光靶心${themeTag}`, innerX, footerY);

  ctx.font = `700 15px ${fontSans}`;
  ctx.textAlign = 'right';
  ctx.fillStyle = primary;
  ctx.fillText(siteUrl, innerRight, footerY);

  return canvas;
}

export function renderShareCardBlob(input: ShareCardInput): Promise<Blob> {
  const canvas = renderShareCardCanvas(input);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('生成战绩图片失败'));
    }, 'image/png');
  });
}

export async function copyImageBlobToClipboard(blob: Blob): Promise<boolean> {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
    return false;
  }
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
