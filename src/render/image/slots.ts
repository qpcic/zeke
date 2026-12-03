import type { AssetSource } from '../../assets/ddragon.ts';
import type { SlotSymbol } from '../../core/casino.ts';
import { C, createCanvas, decode, ensureFonts, fit, font, rounded, type Image } from './canvas.ts';

/** $casino slots: three reels of League item icons; the reels that paid are framed in gold. */

const REEL = 150, GAP = 18, PAD = 22, TOP = 18;
const W = PAD * 2 + REEL * 3 + GAP * 2;
const H = TOP + REEL + 46 + PAD - 6;

const icons = new Map<number, Promise<Image | null>>();
function itemIcon(id: number, assets: AssetSource | null): Promise<Image | null> {
  if (!assets) return Promise.resolve(null);
  if (!icons.has(id)) {
    icons.set(id, (async () => {
      const sd = await assets.staticData('').catch(() => null);
      return sd ? decode(await assets.image(assets.itemUrl(sd, id))).catch(() => null) : null;
    })());
  }
  return icons.get(id)!;
}

export async function renderSlots(reels: SlotSymbol[], hit: number[], mood: 'jackpot' | 'win' | 'push' | 'lose', assets: AssetSource | null): Promise<Buffer> {
  ensureFonts();
  const imgs = await Promise.all(reels.map((s) => itemIcon(s.id, assets)));
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  if (mood === 'jackpot' || mood === 'win') {
    const g = ctx.createRadialGradient(W / 2, H / 2, 10, W / 2, H / 2, W / 1.4);
    g.addColorStop(0, mood === 'jackpot' ? '#f5c54255' : '#3fb95033');
    g.addColorStop(1, '#00000000');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  reels.forEach((s, i) => {
    const x = PAD + i * (REEL + GAP), y = TOP;
    const won = hit.includes(i);
    rounded(ctx, x, y, REEL, REEL, 14);
    ctx.fillStyle = C.panel;
    ctx.fill();
    ctx.lineWidth = won ? 5 : 2;
    ctx.strokeStyle = won ? (mood === 'push' ? C.sub : C.gold) : '#2c2e35';
    ctx.stroke();
    const img = imgs[i];
    const size = REEL - 34;
    if (img) {
      ctx.save();
      rounded(ctx, x + 17, y + 17, size, size, 10);
      ctx.clip();
      ctx.drawImage(img, x + 17, y + 17, size, size);
      ctx.restore();
      if (!won && hit.length) {
        ctx.fillStyle = 'rgba(22,23,26,0.45)'; // dim the reel that didn't match
        rounded(ctx, x + 17, y + 17, size, size, 10);
        ctx.fill();
      }
    } else {
      ctx.fillStyle = C.text;
      ctx.font = font(700, 22);
      ctx.textAlign = 'center';
      ctx.fillText(fit(ctx, s.short, REEL - 20), x + REEL / 2, y + REEL / 2 + 8);
      ctx.textAlign = 'left';
    }
    ctx.fillStyle = won ? C.text : C.sub;
    ctx.font = font(600, 17);
    ctx.textAlign = 'center';
    ctx.fillText(fit(ctx, s.short, REEL + GAP - 4), x + REEL / 2, y + REEL + 30);
    ctx.textAlign = 'left';
  });
  return canvas.toBuffer('image/png');
}
