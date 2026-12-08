import { createCanvas, ensureFonts, font } from './canvas.ts';
import { colorOf, WHEEL } from '../../core/roulette.ts';

/**
 * $roulette: the wheel as it stopped. The pocket that came up is turned to the top under the pointer,
 * with the ball in it, and its number is big in the middle in its colour. Glow in the result's colour.
 */

const W = 420, H = 320;
const FILL = { red: '#c62f3a', black: '#1d1f24', green: '#1f8a4c' } as const;

export async function renderRoulette(n: number, mood: 'win' | 'lose' | 'neutral', caption: string): Promise<Buffer> {
  ensureFonts();
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#16171a';
  ctx.fillRect(0, 0, W, H);
  const cx = W / 2, cy = 142, R = 122, inner = 78;
  const glow = ctx.createRadialGradient(cx, cy, 30, cx, cy, 200);
  glow.addColorStop(0, mood === 'win' ? '#3fb95055' : mood === 'lose' ? '#f8514944' : '#f5c54233');
  glow.addColorStop(1, '#00000000');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // wooden rim
  ctx.fillStyle = '#5a3a1c';
  ctx.beginPath();
  ctx.arc(cx, cy, R + 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#c99a1e';
  ctx.lineWidth = 3;
  ctx.stroke();

  // pockets: the winning one centred at the top (−90°)
  const step = (Math.PI * 2) / WHEEL.length;
  const at = WHEEL.indexOf(n as (typeof WHEEL)[number]);
  const start = -Math.PI / 2 - at * step - step / 2;
  WHEEL.forEach((num, i) => {
    const a0 = start + i * step, a1 = a0 + step;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a0) * inner, cy + Math.sin(a0) * inner);
    ctx.arc(cx, cy, R, a0, a1);
    ctx.arc(cx, cy, inner, a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = FILL[colorOf(num)];
    ctx.fill();
    ctx.strokeStyle = '#c99a1e88';
    ctx.lineWidth = 1;
    ctx.stroke();
    // the number, upright along the radius
    const mid = (a0 + a1) / 2;
    ctx.save();
    ctx.translate(cx + Math.cos(mid) * (R - 13), cy + Math.sin(mid) * (R - 13));
    ctx.rotate(mid + Math.PI / 2);
    ctx.fillStyle = '#f2f2f2';
    ctx.font = font(700, 11);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(num), 0, 0);
    ctx.restore();
  });
  // the winning pocket outlined
  ctx.beginPath();
  ctx.arc(cx, cy, R, -Math.PI / 2 - step / 2, -Math.PI / 2 + step / 2);
  ctx.arc(cx, cy, inner, -Math.PI / 2 + step / 2, -Math.PI / 2 - step / 2, true);
  ctx.closePath();
  ctx.strokeStyle = '#ffd75e';
  ctx.lineWidth = 3;
  ctx.stroke();
  // the ball in it
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(cx, cy - (inner + 18), 7, 0, Math.PI * 2);
  ctx.fill();
  // pointer above the rim
  ctx.fillStyle = '#ffd75e';
  ctx.beginPath();
  ctx.moveTo(cx - 10, cy - R - 22);
  ctx.lineTo(cx + 10, cy - R - 22);
  ctx.lineTo(cx, cy - R - 6);
  ctx.closePath();
  ctx.fill();

  // hub with the number
  ctx.fillStyle = '#26282d';
  ctx.beginPath();
  ctx.arc(cx, cy, inner - 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = FILL[colorOf(n)];
  ctx.beginPath();
  ctx.arc(cx, cy, inner - 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#c99a1e';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = font(700, 48);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(n), cx, cy + 2);

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.font = font(600, 16);
  ctx.fillText(caption, cx, H - 18);
  return canvas.toBuffer('image/png');
}
