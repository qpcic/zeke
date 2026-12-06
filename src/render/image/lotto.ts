import { C, createCanvas, ensureFonts, fit, font, rounded, type SKRSContext2D } from './canvas.ts';

/**
 * Daily lotto: the pot as a big gold number, then a row per player with their tickets and a bar
 * for their share of the draw. After the draw the winner's row is gold; players without a linked
 * Discord account are grey (they can't be paid, so they can't win).
 */

export interface LottoEntryView { name: string; tickets: number; linked: boolean; winner?: boolean }
export interface LottoView {
  title: string;          // "DAILY LOTTO · Sun 6 Dec"
  pot: number;
  subtitle: string;       // "12 tickets · draws at 00:10 (in 3h 12m)"
  entries: LottoEntryView[];
  banner?: string;        // after the draw: "WINNER: Kitten · +53,328"
  footer?: string;        // e.g. last winner
}

const W = 640, PAD = 24, ROW = 40, MAX_ROWS = 12;
const fmt = (n: number) => n.toLocaleString('en-US');

function ticket(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, color: string) {
  // a ticket: a rounded rectangle with a notch bitten out of each side
  ctx.save();
  ctx.fillStyle = color;
  rounded(ctx, x, y, w, h, 6);
  ctx.fill();
  ctx.fillStyle = C.bg; // the notches show the background
  for (const cx of [x, x + w]) {
    ctx.beginPath();
    ctx.arc(cx, y + h / 2, h * 0.22, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(x + w * 0.68, y + 4);
  ctx.lineTo(x + w * 0.68, y + h - 4);
  ctx.stroke();
  ctx.setLineDash([]);
}

export async function renderLotto(v: LottoView): Promise<Buffer> {
  ensureFonts();
  const rows = v.entries.slice(0, MAX_ROWS);
  const more = v.entries.length - rows.length;
  const H = PAD + 112 + (v.banner ? 50 : 0) + Math.max(1, rows.length) * ROW + (more > 0 ? 26 : 0) + (v.footer ? 34 : 8) + PAD;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.25, 40, 10, W * 0.25, 40, W * 0.7);
  glow.addColorStop(0, '#f5c54233');
  glow.addColorStop(1, '#00000000');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // header: a ticket, the title, the pot
  ticket(ctx, PAD, PAD + 6, 64, 40, C.gold);
  ctx.textAlign = 'left';
  ctx.fillStyle = C.sub;
  ctx.font = font(700, 15);
  ctx.fillText(v.title.toUpperCase(), PAD + 80, PAD + 18);
  ctx.fillStyle = C.gold;
  ctx.font = font(700, 44);
  ctx.fillText(fmt(v.pot), PAD + 78, PAD + 62);
  const potW = ctx.measureText(fmt(v.pot)).width;
  ctx.fillStyle = C.sub;
  ctx.font = font(600, 16);
  ctx.fillText('points in the pot', PAD + 86 + potW, PAD + 60);
  ctx.fillStyle = C.text;
  ctx.font = font(600, 15);
  ctx.fillText(fit(ctx, v.subtitle, W - 2 * PAD), PAD, PAD + 96);
  let y = PAD + 112;

  if (v.banner) {
    rounded(ctx, PAD, y, W - 2 * PAD, 38, 10);
    ctx.fillStyle = '#f5c54226';
    ctx.fill();
    ctx.strokeStyle = C.gold;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = C.gold;
    ctx.font = font(700, 20);
    ctx.textAlign = 'center';
    ctx.fillText(fit(ctx, v.banner, W - 4 * PAD), W / 2, y + 26);
    ctx.textAlign = 'left';
    y += 50;
  }

  const winnable = v.entries.filter((e) => e.linked).reduce((n, e) => n + e.tickets, 0);
  if (!rows.length) {
    ctx.fillStyle = C.sub;
    ctx.font = font(600, 17);
    ctx.fillText('No tickets yet: every game played today is a ticket.', PAD, y + 26);
    y += ROW;
  }
  const nameW = 170, barX = PAD + nameW + 12, barW = W - PAD - barX - 140;
  for (const e of rows) {
    const share = e.linked && winnable ? e.tickets / winnable : 0;
    const color = e.winner ? C.gold : e.linked ? '#b28dff' : '#4a4d55';
    if (e.winner) {
      rounded(ctx, PAD - 8, y + 2, W - 2 * PAD + 16, ROW - 4, 8);
      ctx.fillStyle = '#f5c5421f';
      ctx.fill();
    }
    ctx.fillStyle = e.linked ? C.text : C.sub;
    ctx.font = font(700, 17);
    ctx.fillText(fit(ctx, e.name, nameW), PAD, y + 26);
    // the bar: share of the winnable tickets
    rounded(ctx, barX, y + 12, barW, 16, 8);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fill();
    if (share > 0) {
      rounded(ctx, barX, y + 12, Math.max(16, barW * share), 16, 8);
      ctx.fillStyle = color;
      ctx.fill();
    }
    ctx.textAlign = 'right';
    ctx.fillStyle = e.linked ? C.text : C.sub;
    ctx.font = font(700, 16);
    ctx.fillText(e.linked ? `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%` : 'not linked', W - PAD - 54, y + 26);
    ctx.fillStyle = C.sub;
    ctx.font = font(600, 15);
    ctx.fillText(`×${e.tickets}`, W - PAD, y + 26);
    ctx.textAlign = 'left';
    y += ROW;
  }
  if (more > 0) {
    ctx.fillStyle = C.sub;
    ctx.font = font(600, 14);
    ctx.fillText(`+ ${more} more player${more === 1 ? '' : 's'}`, PAD, y + 16);
    y += 26;
  }
  if (v.footer) {
    ctx.fillStyle = C.sub;
    ctx.font = font(600, 14);
    ctx.fillText(fit(ctx, v.footer, W - 2 * PAD), PAD, y + 24);
  }
  return canvas.toBuffer('image/png');
}
