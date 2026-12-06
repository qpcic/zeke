import { C, createCanvas, ensureFonts, font, rounded, type SKRSContext2D } from './canvas.ts';

/**
 * $casino blackjack: the table as a picture. Dealer on top, the player below, real-looking cards
 * (suits drawn as shapes, so no font needs the ♠♥♦♣ glyphs), the hole card face down while the hand
 * is played, an optional result banner and the Dark Seal stacks as a row of pips.
 */

const W = 640, CARD_W = 84, CARD_H = 118, GAP = 14, PAD = 22;
const RED = '#d64545', INK = '#1f2328';

export interface BlackjackView {
  dealer: string[];       // "A0", "T2"… (rank + suit index ♠♥♦♣)
  player: string[];
  hideHole: boolean;      // dealer's second card face down (hand still being played)
  dealerLabel: string;    // e.g. "DEALER · 17" or "DEALER"
  playerLabel: string;    // e.g. "YOU · 20 SOFT"
  /** After a split: both hands (instead of `player`), the one being played marked */
  hands?: { cards: string[]; label: string; active: boolean }[];
  banner: { text: string; mood: 'win' | 'push' | 'lose' | 'blackjack' } | null;
  seal: { stacks: number; max: number; change: number | null };
}

function suit(ctx: SKRSContext2D, s: number, cx: number, cy: number, size: number) {
  const r = size / 2;
  ctx.fillStyle = s === 1 || s === 2 ? RED : INK;
  ctx.beginPath();
  if (s === 2) {
    // diamond
    ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r * 0.72, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r * 0.72, cy); ctx.closePath();
    ctx.fill();
    return;
  }
  if (s === 1) {
    // heart
    ctx.moveTo(cx, cy + r);
    ctx.bezierCurveTo(cx - r * 1.3, cy - r * 0.1, cx - r * 0.7, cy - r * 1.15, cx, cy - r * 0.45);
    ctx.bezierCurveTo(cx + r * 0.7, cy - r * 1.15, cx + r * 1.3, cy - r * 0.1, cx, cy + r);
    ctx.fill();
    return;
  }
  if (s === 0) {
    // spade: an upside-down heart and a stem
    ctx.moveTo(cx, cy - r);
    ctx.bezierCurveTo(cx - r * 1.3, cy + r * 0.05, cx - r * 0.7, cy + r * 0.95, cx, cy + r * 0.35);
    ctx.bezierCurveTo(cx + r * 0.7, cy + r * 0.95, cx + r * 1.3, cy + r * 0.05, cx, cy - r);
    ctx.fill();
  } else {
    // club: three leaves
    const lr = r * 0.42;
    for (const [dx, dy] of [[0, -0.42], [-0.45, 0.12], [0.45, 0.12]] as const) {
      ctx.beginPath();
      ctx.arc(cx + dx * r, cy + dy * r, lr, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // stem (spade and club)
  ctx.beginPath();
  ctx.moveTo(cx, cy + r * 0.2); ctx.lineTo(cx + r * 0.35, cy + r); ctx.lineTo(cx - r * 0.35, cy + r); ctx.closePath();
  ctx.fill();
}

function card(ctx: SKRSContext2D, c: string | null, x: number, y: number) {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;
  rounded(ctx, x, y, CARD_W, CARD_H, 9);
  ctx.fillStyle = c ? '#f7f5ef' : '#3b3f8f';
  ctx.fill();
  ctx.restore();
  if (!c) {
    // card back: a diamond lattice
    ctx.save();
    rounded(ctx, x + 6, y + 6, CARD_W - 12, CARD_H - 12, 6);
    ctx.clip();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 2;
    for (let i = -CARD_H; i < CARD_W + CARD_H; i += 12) {
      ctx.beginPath(); ctx.moveTo(x + i, y); ctx.lineTo(x + i + CARD_H, y + CARD_H); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x + i, y + CARD_H); ctx.lineTo(x + i + CARD_H, y); ctx.stroke();
    }
    ctx.restore();
    rounded(ctx, x + 6, y + 6, CARD_W - 12, CARD_H - 12, 6);
    ctx.strokeStyle = '#c9b458';
    ctx.lineWidth = 2;
    ctx.stroke();
    return;
  }
  const rank = c[0] === 'T' ? '10' : c[0]!;
  const s = Number(c[1]);
  ctx.fillStyle = s === 1 || s === 2 ? RED : INK;
  ctx.font = font(700, 24);
  ctx.textAlign = 'left';
  ctx.fillText(rank, x + 9, y + 28);
  suit(ctx, s, x + 9 + (rank.length > 1 ? 13 : 8), y + 44, 14);
  suit(ctx, s, x + CARD_W / 2 + 6, y + CARD_H / 2 + 12, 40);
}

function row(ctx: SKRSContext2D, cards: (string | null)[], y: number) {
  // cards overlap once a hand gets long, so up to ~9 cards fit
  const step = Math.min(CARD_W + GAP, (W - 2 * PAD - CARD_W) / Math.max(1, cards.length - 1));
  cards.forEach((c, i) => card(ctx, c, PAD + i * step, y));
}

export async function renderBlackjack(v: BlackjackView): Promise<Buffer> {
  ensureFonts();
  const bannerH = v.banner ? 46 : 0;
  const hands = v.hands ?? [{ cards: v.player, label: v.playerLabel, active: false }];
  const H = PAD + bannerH + 26 + CARD_H + hands.length * (26 + 26 + CARD_H) + 22 + 30 + PAD;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  // table: dark felt with a soft spotlight
  ctx.fillStyle = '#0f3b2c';
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, W * 0.75);
  glow.addColorStop(0, '#1b6b4f');
  glow.addColorStop(1, '#0a2a1f');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  let y = PAD;
  if (v.banner) {
    const color = v.banner.mood === 'blackjack' ? C.gold : v.banner.mood === 'win' ? '#5be38f' : v.banner.mood === 'push' ? '#d0d4da' : '#ff7a7a';
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    rounded(ctx, PAD, y, W - 2 * PAD, 36, 10);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.font = font(700, 22);
    ctx.textAlign = 'center';
    ctx.fillText(v.banner.text, W / 2, y + 26);
    y += bannerH;
  }
  const label = (text: string, ly: number, active = false) => {
    ctx.fillStyle = active ? C.gold : 'rgba(255,255,255,0.85)';
    ctx.font = font(700, 17);
    ctx.textAlign = 'left';
    let x = PAD;
    if (active) {
      // a drawn arrow (the font may not have ▶)
      ctx.beginPath();
      ctx.moveTo(x, ly - 13); ctx.lineTo(x + 11, ly - 6.5); ctx.lineTo(x, ly);
      ctx.closePath();
      ctx.fill();
      x += 18;
    }
    ctx.fillText(text, x, ly);
  };
  label(v.dealerLabel, y + 18);
  y += 26;
  row(ctx, v.dealer.map((c, i) => (v.hideHole && i === 1 ? null : c)), y);
  y += CARD_H;
  for (const h of hands) {
    y += 26;
    label(h.label, y + 18, h.active);
    y += 26;
    if (h.active) {
      // a soft gold glow behind the hand being played
      ctx.fillStyle = 'rgba(245,197,66,0.12)';
      rounded(ctx, PAD - 8, y - 8, W - 2 * PAD + 16, CARD_H + 16, 12);
      ctx.fill();
    }
    row(ctx, h.cards, y);
    y += CARD_H;
  }
  y += 22;

  // Dark Seal: one pip per stack
  ctx.font = font(700, 16);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#e8c9ff';
  const title = `DARK SEAL ${v.seal.stacks}/${v.seal.max} · wins +${v.seal.stacks * 10}%`;
  ctx.fillText(title, PAD, y + 20);
  const pipsX = PAD + ctx.measureText(title).width + 14;
  for (let i = 0; i < v.seal.max; i++) {
    ctx.beginPath();
    ctx.arc(pipsX + i * 20 + 7, y + 14, 7, 0, Math.PI * 2);
    ctx.fillStyle = i < v.seal.stacks ? '#b05cff' : 'rgba(255,255,255,0.15)';
    ctx.fill();
  }
  if (v.seal.change) {
    ctx.fillStyle = v.seal.change > 0 ? '#5be38f' : '#ff7a7a';
    ctx.textAlign = 'right';
    ctx.fillText(v.seal.change > 0 ? `+${v.seal.change}` : `${v.seal.change}`, W - PAD, y + 20);
  }
  return canvas.toBuffer('image/png');
}
