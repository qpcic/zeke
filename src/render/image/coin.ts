import { createCanvas, ensureFonts, font } from './canvas.ts';

/**
 * $casino coinflip: the coin as it landed. A gold coin with a ridged rim, HEADS (a crown) or TAILS
 * (a sword) drawn as shapes, on a dark background with a soft glow in the winner's colour.
 */

const W = 420, H = 300;

export async function renderCoin(face: 'heads' | 'tails', mood: 'win' | 'lose' | 'neutral', caption: string): Promise<Buffer> {
  ensureFonts();
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#16171a';
  ctx.fillRect(0, 0, W, H);
  const glowColor = mood === 'win' ? '#3fb95055' : mood === 'lose' ? '#f8514944' : '#f5c54233';
  const glow = ctx.createRadialGradient(W / 2, 128, 20, W / 2, 128, 190);
  glow.addColorStop(0, glowColor);
  glow.addColorStop(1, '#00000000');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  const cx = W / 2, cy = 128, r = 96;
  // edge (a little depth below the face)
  ctx.fillStyle = '#8a6a12';
  ctx.beginPath();
  ctx.ellipse(cx, cy + 7, r, r, 0, 0, Math.PI * 2);
  ctx.fill();
  // face
  const face1 = ctx.createRadialGradient(cx - 30, cy - 34, 10, cx, cy, r);
  face1.addColorStop(0, '#ffe58a');
  face1.addColorStop(0.6, '#f5c542');
  face1.addColorStop(1, '#c99a1e');
  ctx.fillStyle = face1;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  // ridged rim
  ctx.strokeStyle = '#b8891a';
  ctx.lineWidth = 2;
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (r - 9), cy + Math.sin(a) * (r - 9));
    ctx.lineTo(cx + Math.cos(a) * (r - 2), cy + Math.sin(a) * (r - 2));
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r - 14, 0, Math.PI * 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#c99a1e';
  ctx.stroke();

  ctx.fillStyle = '#7a5a0e';
  if (face === 'heads') {
    // a crown
    ctx.beginPath();
    ctx.moveTo(cx - 42, cy + 22);
    ctx.lineTo(cx - 46, cy - 26);
    ctx.lineTo(cx - 22, cy - 2);
    ctx.lineTo(cx, cy - 36);
    ctx.lineTo(cx + 22, cy - 2);
    ctx.lineTo(cx + 46, cy - 26);
    ctx.lineTo(cx + 42, cy + 22);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(cx - 42, cy + 28, 84, 10);
  } else {
    // a sword, point up
    ctx.beginPath();
    ctx.moveTo(cx, cy - 52);
    ctx.lineTo(cx + 9, cy - 38);
    ctx.lineTo(cx + 9, cy + 16);
    ctx.lineTo(cx - 9, cy + 16);
    ctx.lineTo(cx - 9, cy - 38);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(cx - 30, cy + 16, 60, 9); // guard
    ctx.fillRect(cx - 5, cy + 25, 10, 22); // grip
    ctx.beginPath();
    ctx.arc(cx, cy + 52, 8, 0, Math.PI * 2); // pommel
    ctx.fill();
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = '#f5c542';
  ctx.font = font(700, 26);
  ctx.fillText(face === 'heads' ? 'HEADS' : 'TAILS', cx, 262);
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.font = font(600, 16);
  ctx.fillText(caption, cx, 286);
  return canvas.toBuffer('image/png');
}
