import type { AssetSource } from '../../assets/ddragon.ts';
import { LINES, REELS, ROWS, SYM, type SpinResult, type SymKey } from '../../core/slots.ts';
import { C, createCanvas, decode, ensureFonts, fit, font, rounded, type Image } from './canvas.ts';

/**
 * $casino slots: the 5×3 grid of item icons. Winning lines are drawn across the grid, the items
 * that paid get a gold frame, Mejai's (free spins) a purple one; the rest are dimmed when
 * something won.
 */

const CELL = 108, GAP = 10, PAD = 18, BANNER = 44;
const W = PAD * 2 + REELS * CELL + (REELS - 1) * GAP;
const LINE_COLORS = ['#f5c542', '#4c8dff', '#ff5c6c', '#3fb950', '#b28dff', '#ff9f43', '#4dd0e1', '#f06292', '#aed581', '#90a4ae'];

const icons = new Map<string, Promise<Image | null>>();
/** A symbol's picture: its Data Dragon item, or its own icon URL; none for display-only squares. */
function itemIcon(sym: { id: number; icon?: string }, assets: AssetSource | null): Promise<Image | null> {
  if (!assets || (!sym.id && !sym.icon)) return Promise.resolve(null);
  const key = sym.icon ?? String(sym.id);
  if (!icons.has(key)) {
    icons.set(key, (async () => {
      if (sym.icon) return decode(await assets.image(sym.icon)).catch(() => null);
      const sd = await assets.staticData('').catch(() => null);
      return sd ? decode(await assets.image(assets.itemUrl(sd, sym.id))).catch(() => null) : null;
    })());
  }
  return icons.get(key)!;
}

export async function renderSlots(
  spin: SpinResult,
  banner: { text: string; mood: 'jackpot' | 'free' | 'win' | 'lose' } | null,
  assets: AssetSource | null,
  /** Gambler's Blade: squares locked to Wildcards (boosted spins), or the Blade itself to frame */
  extra: {
    locked?: [number, number][]; blade?: boolean; /** Reaper's Toll: the row that wasn't picked, greyed out */ dimRow?: number;
    /** Reality Fracture landed (frame it); squares a fracture spin made rarer */ fracture?: boolean; upgraded?: [number, number][];
  } = {},
): Promise<Buffer> {
  ensureFonts();
  const keys = [...new Set(spin.grid.flat())] as SymKey[];
  const imgs = new Map<SymKey, Image | null>(await Promise.all(keys.map(async (k) => [k, await itemIcon(SYM[k], assets)] as const)));
  const top = banner ? BANNER : 0;
  const H = PAD * 2 + top + ROWS * CELL + (ROWS - 1) * GAP;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);

  const won = new Set(spin.wins.flatMap((w) => w.cells.map(([r, row]) => `${r}:${row}`)));
  const scatter = spin.scatters >= 3 ? new Set(spin.scatterCells.map(([r, row]) => `${r}:${row}`)) : new Set<string>();
  const anything = won.size > 0 || scatter.size > 0;
  const at = (reel: number, row: number) => ({ x: PAD + reel * (CELL + GAP), y: PAD + top + row * (CELL + GAP) });

  if (banner) {
    const color = banner.mood === 'jackpot' ? C.gold : banner.mood === 'free' ? C.purple : banner.mood === 'win' ? C.win : C.sub;
    if (banner.mood === 'jackpot' || banner.mood === 'free') {
      const g = ctx.createLinearGradient(0, 0, W, 0);
      g.addColorStop(0, '#00000000'); g.addColorStop(0.5, `${color}44`); g.addColorStop(1, '#00000000');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, PAD + BANNER - 6);
    }
    ctx.fillStyle = color;
    ctx.font = font(700, 24);
    ctx.textAlign = 'center';
    ctx.fillText(fit(ctx, banner.text, W - 2 * PAD), W / 2, PAD + 26);
    ctx.textAlign = 'left';
  }

  // Puppeteer: a violet glow behind the reel it pulled
  if (spin.pulled) {
    const { x, y } = at(spin.pulled.reel, 0);
    rounded(ctx, x - 6, y - 6, CELL + 12, ROWS * CELL + (ROWS - 1) * GAP + 12, 16);
    ctx.fillStyle = '#9b59ff55';
    ctx.fill();
  }
  // Twilight's Edge reels: a dusk glow behind the whole (now wild) reel
  for (const reel of spin.twilight) {
    const { x, y } = at(reel, 0);
    const g = ctx.createLinearGradient(x, y, x, y + ROWS * CELL + (ROWS - 1) * GAP);
    g.addColorStop(0, '#ff9f4377'); g.addColorStop(0.5, '#b28dff77'); g.addColorStop(1, '#4c8dff77');
    rounded(ctx, x - 6, y - 6, CELL + 12, ROWS * CELL + (ROWS - 1) * GAP + 12, 16);
    ctx.fillStyle = g;
    ctx.fill();
  }
  for (let reel = 0; reel < REELS; reel++) {
    for (let row = 0; row < ROWS; row++) {
      const { x, y } = at(reel, row);
      const k = spin.grid[reel]![row]!;
      const id = `${reel}:${row}`;
      rounded(ctx, x, y, CELL, CELL, 12);
      ctx.fillStyle = C.panel;
      ctx.fill();
      const img = imgs.get(k);
      const inset = 12, size = CELL - inset * 2;
      if (img) {
        ctx.save();
        rounded(ctx, x + inset, y + inset, size, size, 8);
        ctx.clip();
        ctx.drawImage(img, x + inset, y + inset, size, size);
        ctx.restore();
      } else {
        ctx.fillStyle = C.text;
        ctx.font = font(700, 15);
        ctx.textAlign = 'center';
        ctx.fillText(fit(ctx, SYM[k].short, CELL - 10), x + CELL / 2, y + CELL / 2 + 5);
        ctx.textAlign = 'left';
      }
      const hit = won.has(id), sc = scatter.has(id);
      const locked = extra.locked?.some(([r, w]) => r === reel && w === row) ?? false;
      const struck = spin.struck?.some(([r, w]) => r === reel && w === row) ?? false;
      const illusion = spin.mirage?.cells.some(([r, w]) => r === reel && w === row) ?? false; // Mirage Blade copies
      const blade = (extra.blade && k === 'GB') || (extra.fracture && k === 'RF');
      const upgraded = extra.upgraded?.some(([r, w]) => r === reel && w === row) ?? false; // Reality Fracture
      const anvil = k === 'SA' || k === 'AN'; // Stat Anvil: just landed, or locked as a wild
      if (SYM[k].prismatic) {
        // Arena prismatic items: a rainbow ring
        const g = ctx.createLinearGradient(x, y, x + CELL, y + CELL);
        ['#ff5c6c', '#f5c542', '#3fb950', '#4c8dff', '#b28dff'].forEach((c, i) => g.addColorStop(i / 4, c));
        rounded(ctx, x + 3, y + 3, CELL - 6, CELL - 6, 10);
        ctx.lineWidth = 3;
        ctx.strokeStyle = g;
        ctx.stroke();
      }
      if (row === extra.dimRow) {
        ctx.fillStyle = 'rgba(22,23,26,0.8)';
        rounded(ctx, x, y, CELL, CELL, 12);
        ctx.fill();
      } else if ((anything || extra.blade || extra.fracture) && !hit && !sc && !blade && !locked && !struck && !anvil && !illusion && !upgraded) {
        ctx.fillStyle = 'rgba(22,23,26,0.55)';
        rounded(ctx, x, y, CELL, CELL, 12);
        ctx.fill();
      }
      rounded(ctx, x, y, CELL, CELL, 12);
      ctx.lineWidth = hit || sc || blade || locked || struck || anvil || illusion || upgraded ? 4 : 2;
      ctx.strokeStyle = blade ? C.purple : sc ? C.purple : hit ? C.gold : struck ? '#4dd0e1' : illusion ? '#ff79c6' : upgraded ? '#00e5a8' : locked ? '#c0c6d0' : anvil ? '#ff9f43' : '#2c2e35';
      ctx.stroke();
    }
  }

  // winning paylines on top
  for (const w of spin.wins) {
    if (w.count < 3) continue; // 2-of-a-kind wins are framed, not drawn (they're on most spins)
    const rows = LINES[w.line]!;
    ctx.strokeStyle = LINE_COLORS[w.line % LINE_COLORS.length]!;
    ctx.lineWidth = 4;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    rows.slice(0, w.count).forEach((row, reel) => {
      const { x, y } = at(reel, row);
      if (reel === 0) ctx.moveTo(x + CELL / 2, y + CELL / 2);
      else ctx.lineTo(x + CELL / 2, y + CELL / 2);
    });
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  return canvas.toBuffer('image/png');
}
