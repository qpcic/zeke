/**
 * $casino slots: 5 reels × 3 rows of League items, 10 paylines.
 *
 * - Line wins: 3, 4 or 5 of the same item from the leftmost reel along a payline (pays × line bet;
 *   the line bet is a tenth of the total bet).
 * - Wild: Guardian Angel (reels 2–4) stands in for any item.
 * - Recipe: B. F. Sword → Pickaxe → Cloak of Agility on reels 1–3 of a line builds an
 *   Infinity Edge (at most one Guardian Angel filling in).
 * - Scatter: 3 / 4 / 5+ Mejai's anywhere → 8 / 12 / 20 free spins, every win ×2; more Mejai's
 *   during free spins add spins.
 * - Jackpot: 5+ Mejai's on any spin wins the shared pot (every spin in every server adds 10% of its bet).
 *
 * Items run from components (Long Sword, Ruby Crystal…) up to Arena prismatics (Dragonheart, Demon
 * King's Crown and the Golden Spatula, whose 5 on a line pays 2,500× the bet).
 * With these weights and pays the machine returns ~93.5% (lines and recipe ~75%, free spins ~18%)
 * plus the 10% of every bet that feeds the pot (paid out in jackpots, so slots as a whole return ~103%). It's swingy: a win of more than the bet ~14% of spins, 100×+ about
 * one spin in 1,150, free spins one in ~78, the jackpot one in ~9,500 (simulated with 1.6M spins).
 */

export type SymKey = 'LS' | 'RC' | 'AT' | 'PX' | 'CL' | 'BF' | 'NR' | 'ZH' | 'IE' | 'RB' | 'DH' | 'DK' | 'GS' | 'W' | 'SC';
export interface SlotSymbol { key: SymKey; id: number; name: string; short: string; weight: number; pays?: [number, number, number]; prismatic?: boolean }

/** Common components up to Arena prismatics; pays are for 3 / 4 / 5 on a line, × the line bet. */
export const SYMBOLS: SlotSymbol[] = [
  { key: 'LS', id: 1036, name: 'Long Sword', short: 'Long Sword', weight: 22, pays: [7, 20, 60] },
  { key: 'RC', id: 1028, name: 'Ruby Crystal', short: 'Ruby Crystal', weight: 21, pays: [7, 20, 60] },
  { key: 'AT', id: 1052, name: 'Amplifying Tome', short: 'Amp Tome', weight: 19, pays: [7, 20, 60] },
  { key: 'PX', id: 1037, name: 'Pickaxe', short: 'Pickaxe', weight: 17, pays: [9, 25, 75] },
  { key: 'CL', id: 1018, name: 'Cloak of Agility', short: 'Cloak', weight: 15, pays: [12, 35, 100] },
  { key: 'BF', id: 1038, name: 'B. F. Sword', short: 'B. F. Sword', weight: 11, pays: [20, 70, 200] },
  { key: 'NR', id: 1058, name: 'Needlessly Large Rod', short: 'Large Rod', weight: 10, pays: [25, 90, 300] },
  { key: 'ZH', id: 3157, name: "Zhonya's Hourglass", short: "Zhonya's", weight: 7, pays: [60, 200, 900] },
  { key: 'IE', id: 3031, name: 'Infinity Edge', short: 'Infinity Edge', weight: 5, pays: [100, 450, 1500] },
  { key: 'RB', id: 3089, name: "Rabadon's Deathcap", short: "Rabadon's", weight: 4, pays: [150, 750, 3000] },
  { key: 'DH', id: 447106, name: 'Dragonheart', short: 'Dragonheart', weight: 3, pays: [300, 1500, 6000], prismatic: true },
  { key: 'DK', id: 443056, name: "Demon King's Crown", short: "Demon King's Crown", weight: 2, pays: [600, 3000, 12000], prismatic: true },
  { key: 'GS', id: 4403, name: 'The Golden Spatula', short: 'Golden Spatula', weight: 1, pays: [1000, 5000, 25000], prismatic: true },
  { key: 'W', id: 3026, name: 'Guardian Angel', short: 'Guardian Angel', weight: 10 },
  { key: 'SC', id: 3041, name: "Mejai's Soulstealer", short: "Mejai's", weight: 5 },
];
export const SYM = Object.fromEntries(SYMBOLS.map((s) => [s.key, s])) as Record<SymKey, SlotSymbol>;

export const REELS = 5, ROWS = 3, LINE_COUNT = 10;
/** Paylines: the row on each reel (0 top, 1 middle, 2 bottom). */
export const LINES: number[][] = [
  [1, 1, 1, 1, 1], [0, 0, 0, 0, 0], [2, 2, 2, 2, 2], [0, 1, 2, 1, 0], [2, 1, 0, 1, 2],
  [0, 0, 1, 2, 2], [2, 2, 1, 0, 0], [1, 0, 0, 0, 1], [1, 2, 2, 2, 1], [0, 1, 1, 1, 0],
];
/** Guardian Angel only lands on the middle three reels. */
const wildReel = (reel: number) => reel >= 1 && reel <= 3;
export const RECIPE: SymKey[] = ['BF', 'PX', 'CL'];
export const RECIPE_PAY = 20;
export const FREE_SPINS: Record<number, number> = { 3: 8, 4: 12, 5: 20 };
export const FREE_MULT = 2;
/** Safety stop for retriggers. */
const FREE_MAX = 100;
export const JACKPOT_SCATTERS = 5;
export const POT_SHARE = 0.1;
export const POT_SEED = 10_000;
/** About how many spins a jackpot takes on average (simulated). */
export const JACKPOT_EVERY = 9500;
export const MIN_BET = 10;

/** grid[reel][row] */
export type Grid = SymKey[][];

export function drawGrid(rng: () => number): Grid {
  return Array.from({ length: REELS }, (_, reel) => {
    const pool = SYMBOLS.filter((s) => s.key !== 'W' || wildReel(reel));
    const total = pool.reduce((n, s) => n + s.weight, 0);
    return Array.from({ length: ROWS }, () => {
      let x = rng() * total;
      for (const s of pool) {
        x -= s.weight;
        if (x < 0) return s.key;
      }
      return pool[pool.length - 1]!.key;
    });
  });
}

export interface LineWin { line: number; key: SymKey | 'recipe'; count: number; pay: number; cells: [number, number][] }
export interface SpinResult { grid: Grid; wins: LineWin[]; pay: number; scatters: number; scatterCells: [number, number][] }

/** Everything a grid pays, in line bets (before the free-spin multiplier). */
export function evaluate(grid: Grid): SpinResult {
  const wins: LineWin[] = [];
  LINES.forEach((rows, li) => {
    const cells = rows.map((row, reel) => grid[reel]![row]!);
    // line win: the first non-wild item, then everything matching (or wild) from reel 1
    const first = cells.find((c) => c !== 'W');
    let lineWin: LineWin | null = null;
    if (first && first !== 'SC') {
      let n = 0;
      for (const c of cells) {
        if (c === first || c === 'W') n++;
        else break;
      }
      if (n >= 3) lineWin = { line: li, key: first, count: n, pay: SYM[first].pays![n - 3]!, cells: rows.slice(0, n).map((r, reel) => [reel, r]) };
    } else if (!first) {
      // five Guardian Angels can't happen (wilds are on reels 2–4 only), but be safe
      lineWin = { line: li, key: 'RB', count: 5, pay: SYM.RB.pays![2], cells: rows.map((r, reel) => [reel, r]) };
    }
    // recipe on reels 1–3, in order, at most one wild
    const three = cells.slice(0, 3);
    const recipe = three.every((c, i) => c === RECIPE[i] || c === 'W') && three.filter((c) => c === 'W').length < 2;
    const recipeWin: LineWin | null = recipe ? { line: li, key: 'recipe', count: 3, pay: RECIPE_PAY, cells: rows.slice(0, 3).map((r, reel) => [reel, r]) } : null;
    const best = !lineWin ? recipeWin : !recipeWin ? lineWin : lineWin.pay >= recipeWin.pay ? lineWin : recipeWin;
    if (best) wins.push(best);
  });
  const scatterCells: [number, number][] = [];
  grid.forEach((col, reel) => col.forEach((k, row) => { if (k === 'SC') scatterCells.push([reel, row]); }));
  return { grid, wins, pay: wins.reduce((n, w) => n + w.pay, 0), scatters: scatterCells.length, scatterCells };
}

export interface PlayResult {
  base: SpinResult;
  /** Free spins played (0 if none), total won in them (line bets, ×2 included), the best one. */
  free: { spins: number; pay: number; best: SpinResult | null; bestPay: number };
  jackpot: boolean;
  /** Line bets won in total (base + free). */
  pay: number;
}

/** A paid spin and any free spins it triggers. */
export function play(rng: () => number): PlayResult {
  const base = evaluate(drawGrid(rng));
  let jackpot = base.scatters >= JACKPOT_SCATTERS;
  let left = base.scatters >= 3 ? FREE_SPINS[Math.min(base.scatters, 5)]! : 0;
  const free = { spins: 0, pay: 0, best: null as SpinResult | null, bestPay: 0 };
  while (left > 0 && free.spins < FREE_MAX) {
    left--;
    free.spins++;
    const s = evaluate(drawGrid(rng));
    const p = s.pay * FREE_MULT;
    free.pay += p;
    if (p > free.bestPay) { free.bestPay = p; free.best = s; }
    if (s.scatters >= 3) left += FREE_SPINS[Math.min(s.scatters, 5)]!;
    if (s.scatters >= JACKPOT_SCATTERS) jackpot = true;
  }
  return { base, free, jackpot, pay: base.pay + free.pay };
}

export const lineName = (w: LineWin) => (w.key === 'recipe' ? 'Infinity Edge recipe' : `${SYM[w.key].short} ×${w.count}`);
