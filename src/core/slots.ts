/**
 * $casino slots: 5 reels × 3 rows of League items, 10 paylines.
 *
 * - Line wins: 3, 4 or 5 of the same item from the leftmost reel along a payline (pays × line bet;
 *   the line bet is a tenth of the total bet).
 * - Wild: Guardian Angel (reels 2–4) stands in for any item.
 * - Recipe: B. F. Sword → Pickaxe → Cloak of Agility on reels 1–3 of a line builds an
 *   Infinity Edge (at most one Guardian Angel filling in).
 * - Scatter: 3 / 4 / 5+ Mejai's anywhere → 20 / 30 / 50 free spins, every win ×2; 3+ Mejai's
 *   during free spins add FREE_RETRIGGER more (a fixed number, so rounds can't snowball).
 * - Twilight's Edge (Arena prismatic, reels 2–4): its whole reel turns wild and that spin's wins
 *   are doubled (two Edges ×4, three ×8).
 * - Jackpot: 5+ Mejai's on the paid spin (not free spins) wins the shared pot (every spin in every
 *   server adds 10% of its bet).
 *
 * 26 items, from components (Long Sword, Dagger…) through legendaries (Thornmail … Rabadon's) to
 * Arena prismatics; Demon King's Crown is the rarest item and the top prize (5 on a line: 2,500× the
 * bet). Guardian Angel is common so lines still land.
 * Deliberately generous: ~217% back on average (base game ~115% incl. Twilight's Edge, free spins
 * ~102%) plus the pot. Some win on ~30% of spins, more than the bet on ~16%, free spins about one
 * spin in 52, Twilight's Edge one in ~45, 100×+ one in ~300, the jackpot one in ~5,000 (simulated,
 * 750k spins).
 */

export type SymKey =
  | 'LS' | 'RC' | 'AT' | 'PX' | 'CL' | 'DG' | 'CA' | 'SP' | 'BW' | 'RV' | 'BF' | 'NR'
  | 'ZH' | 'IE' | 'RB' | 'BC' | 'NT' | 'HS' | 'DD' | 'TM'
  | 'DH' | 'HH' | 'OB' | 'GB' | 'GS' | 'DK'
  | 'W' | 'SC' | 'TE';
export interface SlotSymbol { key: SymKey; id: number; name: string; short: string; weight: number; pays?: [number, number, number]; prismatic?: boolean }

/** Components → legendaries → Arena prismatics. Pays are for 3 / 4 / 5 on a line, × the line bet. */
export const SYMBOLS: SlotSymbol[] = [
  // components
  { key: 'LS', id: 1036, name: 'Long Sword', short: 'Long Sword', weight: 14, pays: [3, 10, 25] },
  { key: 'RC', id: 1028, name: 'Ruby Crystal', short: 'Ruby Crystal', weight: 14, pays: [3, 10, 25] },
  { key: 'AT', id: 1052, name: 'Amplifying Tome', short: 'Amp Tome', weight: 13, pays: [3, 10, 25] },
  { key: 'DG', id: 1042, name: 'Dagger', short: 'Dagger', weight: 13, pays: [3, 10, 25] },
  { key: 'CA', id: 1029, name: 'Cloth Armor', short: 'Cloth Armor', weight: 12, pays: [4, 12, 30] },
  { key: 'SP', id: 1027, name: 'Sapphire Crystal', short: 'Sapphire', weight: 12, pays: [4, 12, 30] },
  { key: 'PX', id: 1037, name: 'Pickaxe', short: 'Pickaxe', weight: 12, pays: [4, 12, 30] },
  { key: 'CL', id: 1018, name: 'Cloak of Agility', short: 'Cloak', weight: 11, pays: [5, 15, 40] },
  { key: 'BW', id: 1026, name: 'Blasting Wand', short: 'Blasting Wand', weight: 10, pays: [5, 15, 40] },
  { key: 'RV', id: 1043, name: 'Recurve Bow', short: 'Recurve Bow', weight: 10, pays: [5, 15, 40] },
  { key: 'BF', id: 1038, name: 'B. F. Sword', short: 'B. F. Sword', weight: 8, pays: [10, 30, 100] },
  { key: 'NR', id: 1058, name: 'Needlessly Large Rod', short: 'Large Rod', weight: 7, pays: [12, 40, 120] },
  // legendaries
  { key: 'TM', id: 3075, name: 'Thornmail', short: 'Thornmail', weight: 5, pays: [20, 60, 250] },
  { key: 'HS', id: 3084, name: 'Heartsteel', short: 'Heartsteel', weight: 5, pays: [20, 60, 250] },
  { key: 'BC', id: 3071, name: 'Black Cleaver', short: 'Black Cleaver', weight: 4.5, pays: [25, 90, 350] },
  { key: 'NT', id: 3115, name: "Nashor's Tooth", short: "Nashor's Tooth", weight: 4.5, pays: [25, 90, 350] },
  { key: 'ZH', id: 3157, name: "Zhonya's Hourglass", short: "Zhonya's", weight: 4, pays: [30, 120, 500] },
  { key: 'DD', id: 6333, name: "Death's Dance", short: "Death's Dance", weight: 4, pays: [30, 120, 500] },
  { key: 'IE', id: 3031, name: 'Infinity Edge', short: 'Infinity Edge', weight: 3, pays: [40, 180, 600] },
  { key: 'RB', id: 3089, name: "Rabadon's Deathcap", short: "Rabadon's", weight: 2.5, pays: [60, 300, 1200] },
  // Arena prismatics, rarest last: Demon King's Crown is the rarest item and the top prize
  { key: 'DH', id: 447106, name: 'Dragonheart', short: 'Dragonheart', weight: 1.4, pays: [120, 600, 2500], prismatic: true },
  { key: 'HH', id: 447103, name: "Hemomancer's Helm", short: "Hemomancer's Helm", weight: 1.2, pays: [150, 750, 3000], prismatic: true },
  { key: 'OB', id: 447111, name: "Overlord's Bloodmail", short: "Overlord's Bloodmail", weight: 1.2, pays: [150, 750, 3000], prismatic: true },
  { key: 'GB', id: 447101, name: "Gambler's Blade", short: "Gambler's Blade", weight: 1, pays: [200, 900, 4000], prismatic: true },
  { key: 'GS', id: 4403, name: 'The Golden Spatula', short: 'Golden Spatula', weight: 0.7, pays: [400, 2000, 10000], prismatic: true },
  { key: 'DK', id: 443056, name: "Demon King's Crown", short: "Demon King's Crown", weight: 0.4, pays: [1000, 5000, 25000], prismatic: true },
  { key: 'W', id: 3026, name: 'Guardian Angel', short: 'Guardian Angel', weight: 38 },
  { key: 'SC', id: 3041, name: "Mejai's Soulstealer", short: "Mejai's", weight: 8 },
  // special: lands on reels 2–4; its whole reel turns wild and every win that spin is ×2 (×4 with two…)
  { key: 'TE', id: 447121, name: "Twilight's Edge", short: "Twilight's Edge", weight: 0.55, prismatic: true },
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
const isWild = (k: SymKey) => k === 'W' || k === 'TE';
/** Twilight's Edge: each one that lands doubles that spin's wins. */
export const TWILIGHT_MULT = 2;
export const RECIPE: SymKey[] = ['BF', 'PX', 'CL'];
export const RECIPE_PAY = 20;
export const FREE_SPINS: Record<number, number> = { 3: 20, 4: 30, 5: 50 };
export const FREE_MULT = 2;
/** 3+ Mejai's during free spins add this many more (a fixed number, so rounds don't snowball). */
export const FREE_RETRIGGER = 5;
/** Safety stop for retriggers. */
const FREE_MAX = 500;
export const JACKPOT_SCATTERS = 5;
export const POT_SHARE = 0.1;
export const POT_SEED = 10_000;
/** About how many spins a jackpot takes on average (simulated). */
export const JACKPOT_EVERY = 5000;
export const MIN_BET = 10;

/** grid[reel][row] */
export type Grid = SymKey[][];

export function drawGrid(rng: () => number): Grid {
  return Array.from({ length: REELS }, (_, reel) => {
    const pool = SYMBOLS.filter((s) => (s.key !== 'W' && s.key !== 'TE') || wildReel(reel));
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
export interface SpinResult {
  /** The grid as played: a Twilight's Edge reel shows the Edge and Guardian Angels around it. */
  grid: Grid; wins: LineWin[]; pay: number; scatters: number; scatterCells: [number, number][];
  /** Reels a Twilight's Edge turned wild, and the multiplier they give (1 without). */
  twilight: number[]; mult: number;
}

/** Everything a grid pays, in line bets (before the free-spin multiplier). */
export function evaluate(drawn: Grid): SpinResult {
  // Twilight's Edge: the reel it lands on turns wild (Mejai's on it stay, so free spins still count)
  const twilight = drawn.map((col, reel) => (col.includes('TE') ? reel : -1)).filter((r) => r >= 0);
  const grid: Grid = drawn.map((col, reel) => (twilight.includes(reel) ? col.map((k) => (k === 'TE' || k === 'SC' ? k : 'W')) : col));
  const mult = TWILIGHT_MULT ** twilight.length;
  const wins: LineWin[] = [];
  LINES.forEach((rows, li) => {
    const cells = rows.map((row, reel) => grid[reel]![row]!);
    // line win: the first non-wild item, then everything matching (or wild) from reel 1
    const first = cells.find((c) => !isWild(c));
    let lineWin: LineWin | null = null;
    if (first && first !== 'SC') {
      let n = 0;
      for (const c of cells) {
        if (c === first || isWild(c)) n++;
        else break;
      }
      if (n >= 3) lineWin = { line: li, key: first, count: n, pay: SYM[first].pays![n - 3]!, cells: rows.slice(0, n).map((r, reel) => [reel, r]) };
    } else if (!first) {
      // five Guardian Angels can't happen (wilds are on reels 2–4 only), but be safe
      lineWin = { line: li, key: 'RB', count: 5, pay: SYM.RB.pays![2], cells: rows.map((r, reel) => [reel, r]) };
    }
    // recipe on reels 1–3, in order, at most one wild
    const three = cells.slice(0, 3);
    const recipe = three.every((c, i) => c === RECIPE[i] || isWild(c)) && three.filter(isWild).length < 2;
    const recipeWin: LineWin | null = recipe ? { line: li, key: 'recipe', count: 3, pay: RECIPE_PAY, cells: rows.slice(0, 3).map((r, reel) => [reel, r]) } : null;
    const best = !lineWin ? recipeWin : !recipeWin ? lineWin : lineWin.pay >= recipeWin.pay ? lineWin : recipeWin;
    if (best) wins.push({ ...best, pay: best.pay * mult });
  });
  const scatterCells: [number, number][] = [];
  grid.forEach((col, reel) => col.forEach((k, row) => { if (k === 'SC') scatterCells.push([reel, row]); }));
  return { grid, wins, pay: wins.reduce((n, w) => n + w.pay, 0), scatters: scatterCells.length, scatterCells, twilight, mult };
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
  // only the paid spin (the grid the post shows) can win the jackpot; free spins can't
  const jackpot = base.scatters >= JACKPOT_SCATTERS;
  let left = base.scatters >= 3 ? FREE_SPINS[Math.min(base.scatters, 5)]! : 0;
  const free = { spins: 0, pay: 0, best: null as SpinResult | null, bestPay: 0 };
  while (left > 0 && free.spins < FREE_MAX) {
    left--;
    free.spins++;
    const s = evaluate(drawGrid(rng));
    const p = s.pay * FREE_MULT;
    free.pay += p;
    if (p > free.bestPay) { free.bestPay = p; free.best = s; }
    if (s.scatters >= 3) left += FREE_RETRIGGER;
  }
  return { base, free, jackpot, pay: base.pay + free.pay };
}

export const lineName = (w: LineWin) => (w.key === 'recipe' ? 'Infinity Edge recipe' : `${SYM[w.key].short} ×${w.count}`);
