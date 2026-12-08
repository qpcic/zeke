/**
 * $casino slots: 5 reels × 3 rows of League items, 10 paylines.
 *
 * - Line wins: 3, 4 or 5 of the same item from the leftmost reel along a payline (pays × line bet;
 *   the line bet is a tenth of the total bet). 2 of a kind from reel 1 pays a small slice (TWO_PAY),
 *   and 2 Mejai's anywhere pay a little too: lots of small wins.
 * - Wild: Wildcard (reels 2–4) stands in for any item.
 * - Recipe: B. F. Sword → Pickaxe → Cloak of Agility on reels 1–3 of a line builds an
 *   Infinity Edge (at most one Wildcard filling in).
 * - Scatter: 3 / 4 / 5+ Mejai's anywhere → 10 / 15 / 25 free spins, every win ×2; 3+ Mejai's
 *   during free spins add FREE_RETRIGGER more (a fixed number, so rounds can't snowball).
 * - Gambler's Blade (Arena prismatic, the rarest symbol, one per grid): that spin pays nothing,
 *   then the next 5 spins are free at that bet with the middle row of reels 3–5 locked to Guardian
 *   Angels.
 * - Lightning Rod (Arena prismatic, one per grid): lightning turns 3 random squares into Guardian
 *   Angels for that spin.
 * - Stat Anvil (one per grid, any reel): does nothing on the spin it lands on, then it and the extra
 *   anvils it spawns on random squares (ANVIL_COPIES in all) stay locked as wilds for the player's next
 *   ANVIL_SPINS spins, at the bet it landed on (paid or Gambler's Blade
 *   spins; free spin rounds don't use or count it).
 * - Twilight's Edge (Arena prismatic, reels 2–4): its whole reel turns wild and that spin's wins
 *   are doubled (two Edges ×4, three ×8).
 * - Jackpot: 5+ Mejai's on the paid spin (not free spins) wins the shared pot (every spin in every
 *   server adds 10% of its bet).
 *
 * 19 items, from components (Long Sword, Dagger…) through legendaries (Black Cleaver … Rabadon's) to
 * Arena prismatics; Demon King's Crown is the rarest item and the top prize (5 on a line: 2,500× the
 * bet).
 * Gambler's Blade lands about one spin in 115 (rarer than the Crown, at most one a grid); its 5
 * boosted spins are worth ~19× the bet. Fulmination lands about one spin in ~45 (~5× the bet).
 * All in (2026-12-07): ~90% back on average, after TWO_PAY 0.37 → 0.308. Before that: ~98% back on average (Blade ~17%); the rare items and specials were made ~30–37% rarer
 * to get there. Since 2026-12-06 the Stat Anvil (3 locked wilds) lands about one spin in 740 and
 * locks for 5 spins, and the Wildcard weight went 5.34 → 4.5 to pay for it: ~98% back on
 * average (simulated, 4 × 2M spins: 97.3 / 98.5 / 98.1 / 98.5; without the cut it was ~156% at one
 * in 115 and 10 spins). Some win on ~60% of spins (mostly small), Twilight's Edge one in ~56, free spins
 * one in ~145, the jackpot one in ~25,000 (simulated, 3M spins).
 */

export type SymKey =
  | 'LS' | 'AT' | 'PX' | 'CL' | 'DG' | 'SP' | 'BF' | 'NR'
  | 'ZH' | 'IE' | 'RB' | 'BC' | 'DD'
  | 'DH' | 'HH' | 'OB' | 'GB' | 'GS' | 'DK'
  | 'W' | 'SC' | 'TE' | 'FU' | 'AN' | 'SA' | 'MB' | 'PU';
export interface SlotSymbol { key: SymKey; id: number; name: string; short: string; weight: number; pays?: [number, number, number]; prismatic?: boolean }

/** Components → legendaries → Arena prismatics. Pays are for 3 / 4 / 5 on a line, × the line bet. */
export const SYMBOLS: SlotSymbol[] = [
  // components
  { key: 'LS', id: 1036, name: 'Long Sword', short: 'Long Sword', weight: 14, pays: [3, 10, 25] },
  { key: 'AT', id: 1052, name: 'Amplifying Tome', short: 'Amp Tome', weight: 13, pays: [3, 10, 25] },
  { key: 'DG', id: 1042, name: 'Dagger', short: 'Dagger', weight: 13, pays: [3, 10, 25] },
  { key: 'SP', id: 1027, name: 'Sapphire Crystal', short: 'Sapphire', weight: 12, pays: [4, 12, 30] },
  { key: 'PX', id: 1037, name: 'Pickaxe', short: 'Pickaxe', weight: 12, pays: [4, 12, 30] },
  { key: 'CL', id: 1018, name: 'Cloak of Agility', short: 'Cloak', weight: 11, pays: [5, 15, 40] },
  { key: 'BF', id: 1038, name: 'B. F. Sword', short: 'B. F. Sword', weight: 8, pays: [10, 30, 100] },
  { key: 'NR', id: 1058, name: 'Needlessly Large Rod', short: 'Large Rod', weight: 7, pays: [12, 40, 120] },
  // legendaries
  { key: 'BC', id: 3071, name: 'Black Cleaver', short: 'Black Cleaver', weight: 3.105, pays: [25, 90, 350] },
  { key: 'ZH', id: 3157, name: "Zhonya's Hourglass", short: "Zhonya's", weight: 2.76, pays: [30, 120, 500] },
  { key: 'DD', id: 6333, name: "Death's Dance", short: "Death's Dance", weight: 2.76, pays: [30, 120, 500] },
  { key: 'IE', id: 3031, name: 'Infinity Edge', short: 'Infinity Edge', weight: 2.07, pays: [40, 180, 600] },
  { key: 'RB', id: 3089, name: "Rabadon's Deathcap", short: "Rabadon's", weight: 1.725, pays: [60, 300, 1200] },
  // Arena prismatics, rarest last: Demon King's Crown is the rarest item and the top prize
  { key: 'DH', id: 447106, name: 'Dragonheart', short: 'Dragonheart', weight: 0.6286, pays: [120, 600, 2500], prismatic: true },
  { key: 'HH', id: 447103, name: "Hemomancer's Helm", short: "Hemomancer's Helm", weight: 0.5389, pays: [150, 750, 3000], prismatic: true },
  { key: 'OB', id: 447111, name: "Overlord's Bloodmail", short: "Overlord's Bloodmail", weight: 0.5389, pays: [150, 750, 3000], prismatic: true },
  // special (no line pays): at most one per grid; the spin it lands on pays nothing, the next
  // BLADE_SPINS spins are free at that bet with BLADE_LOCK squares locked to Wildcards
  { key: 'GB', id: 447101, name: "Gambler's Blade", short: "Gambler's Blade", weight: 0.065, prismatic: true },
  { key: 'GS', id: 4403, name: 'The Golden Spatula', short: 'Golden Spatula', weight: 0.3146, pays: [400, 2000, 10000], prismatic: true },
  { key: 'DK', id: 443056, name: "Demon King's Crown", short: "Demon King's Crown", weight: 0.1704, pays: [1000, 5000, 25000], prismatic: true },
  // the wild: shown as Arena's random "Legendary Fighter Item" (220001), a mystery item that fits a
  // wildcard better than Wildcard did (2026-12-06; same odds and behaviour)
  { key: 'W', id: 220001, name: 'Wildcard', short: 'Wildcard', weight: 4.5 },
  { key: 'SC', id: 3041, name: "Mejai's Soulstealer", short: "Mejai's", weight: 2.99 },
  // special: at most one per grid; lightning strikes FULMINATION_STRIKES random squares into Wildcards
  { key: 'FU', id: 447119, name: 'Lightning Rod', short: 'Lightning Rod', weight: 0.18, prismatic: true },
  // special: Mirage Blade, at most one per grid, as rare as Lightning Rod: the item most of the grid
  // shows makes MIRAGE_COPIES illusions of itself on random squares (see mirage())
  { key: 'MB', id: 447100, name: 'Mirage Blade', short: 'Mirage Blade', weight: 0.18, prismatic: true },
  // special: Puppeteer, at most one per grid, as rare as Lightning Rod: pulls one reel up or down a
  // row (its items wrap round), whichever pays the most (see puppeteer())
  { key: 'PU', id: 447123, name: 'Puppeteer', short: 'Puppeteer', weight: 0.18, prismatic: true },
  // special: Stat Anvil, any reel, at most one per grid. 'AN' = just landed (inert that spin);
  // 'SA' = locked on its square as a wild for the next ANVIL_SPINS spins (never drawn, weight 0)
  { key: 'AN', id: 220000, name: 'Stat Anvil', short: 'Stat Anvil', weight: 0.01, prismatic: true },
  { key: 'SA', id: 220000, name: 'Stat Anvil', short: 'Stat Anvil', weight: 0 },
  // special: lands on reels 2–4; its whole reel turns wild and every win that spin is ×2 (×4 with two…)
  { key: 'TE', id: 447121, name: "Twilight's Edge", short: "Twilight's Edge", weight: 0.2268, prismatic: true },
];
export const SYM = Object.fromEntries(SYMBOLS.map((s) => [s.key, s])) as Record<SymKey, SlotSymbol>;

export const REELS = 5, ROWS = 3, LINE_COUNT = 10;
/** Paylines: the row on each reel (0 top, 1 middle, 2 bottom). */
export const LINES: number[][] = [
  [1, 1, 1, 1, 1], [0, 0, 0, 0, 0], [2, 2, 2, 2, 2], [0, 1, 2, 1, 0], [2, 1, 0, 1, 2],
  [0, 0, 1, 2, 2], [2, 2, 1, 0, 0], [1, 0, 0, 0, 1], [1, 2, 2, 2, 1], [0, 1, 1, 1, 0],
];
/** Wildcard only lands on the middle three reels. */
const wildReel = (reel: number) => reel >= 1 && reel <= 3;
const isWild = (k: SymKey) => k === 'W' || k === 'TE' || k === 'SA';
/** Stat Anvil: spins a landed anvil stays locked as a wild. */
export const ANVIL_SPINS = 5;
/** Stat Anvil: how many locked wilds one landing anvil gives (its own square + random others). */
export const ANVIL_COPIES = 3;
/** Twilight's Edge: each one that lands doubles that spin's wins. */
export const TWILIGHT_MULT = 2;
export const RECIPE: SymKey[] = ['BF', 'PX', 'CL'];
export const RECIPE_PAY = 20;
/** 2 of a kind from reel 1 pays this share of the item's 3-of-a-kind prize (0: off). */
// 0.37 → 0.308 on 2026-12-07 for a ~90% return (each 0.01 is ~1.3% of return; 2 × 3.8M spins: 98.1% at 0.37);
// → 0.291 on 2026-12-08 after Mirage Blade (2.9M spins: 92.2% at 0.308); → 0.271 after Puppeteer (2.4M spins: 92.7% at 0.291)
export const TWO_PAY = 0.271;
/** Mejai's anywhere that aren't enough for free spins still pay (line bets, by count). */
export const SCATTER_PAYS: Record<number, number> = { 2: 2 };
export const FREE_SPINS: Record<number, number> = { 3: 10, 4: 15, 5: 25 };
export const FREE_MULT = 2;
/** 3+ Mejai's during free spins add this many more (a fixed number, so rounds don't snowball). */
export const FREE_RETRIGGER = 3;
/** Safety stop for retriggers. */
const FREE_MAX = 500;
export const JACKPOT_SCATTERS = 5;
export const POT_SHARE = 0.1;
export const POT_SEED = 10_000;
/** About how many spins a jackpot takes on average (simulated). */
export const JACKPOT_EVERY = 25_000;
export const MIN_BET = 10;

/** grid[reel][row] */
export type Grid = SymKey[][];

/** Gambler's Blade: free spins after it, and the squares locked to Wildcards for them (reel, row). */
export const BLADE_SPINS = 5;
export const BLADE_LOCK: [number, number][] = [[2, 1], [3, 1], [4, 1]]; // middle row of reels 3–5

/**
 * Draw a grid. `blade: false` leaves Gambler's Blade out (free spins, the Blade's own boosted spins);
 * otherwise at most one lands. `locked` forces BLADE_LOCK to Wildcards.
 */
export function drawGrid(rng: () => number, opts: { blade?: boolean; locked?: boolean; anvils?: [number, number][]; anvil?: boolean; force?: 'AN' | 'GB' } = {}): Grid {
  let blades = opts.blade === false ? 1 : 0; // one already "used" → no more
  let fulminations = 0, mirages = 0, puppets = 0, anvils = opts.anvil === false ? 1 : 0; // free spins: no Stat Anvils
  const grid = Array.from({ length: REELS }, (_, reel) => {
    const pool = SYMBOLS.filter((s) => s.weight > 0 && ((s.key !== 'W' && s.key !== 'TE') || wildReel(reel)));
    const pick = (p: SlotSymbol[]): SymKey => {
      const total = p.reduce((n, s) => n + s.weight, 0);
      let x = rng() * total;
      for (const s of p) {
        x -= s.weight;
        if (x < 0) return s.key;
      }
      return p[p.length - 1]!.key;
    };
    return Array.from({ length: ROWS }, () => {
      let k = pick(pool);
      if (k === 'GB' && blades++ > 0) k = pick(pool.filter((s) => s.key !== 'GB'));
      if (k === 'FU' && fulminations++ > 0) k = pick(pool.filter((s) => s.key !== 'FU' && s.key !== 'GB'));
      if (k === 'MB' && mirages++ > 0) k = pick(pool.filter((s) => s.key !== 'MB' && s.key !== 'FU' && s.key !== 'GB'));
      if (k === 'PU' && puppets++ > 0) k = pick(pool.filter((s) => s.key !== 'PU' && s.key !== 'MB' && s.key !== 'FU' && s.key !== 'GB'));
      if (k === 'AN' && anvils++ > 0) k = pick(pool.filter((s) => s.key !== 'AN' && s.key !== 'FU' && s.key !== 'GB'));
      return k;
    });
  });
  // multikill rewards: a guaranteed Stat Anvil / Gambler's Blade on a random free square (if none landed)
  if (opts.force && !grid.some((col) => col.includes(opts.force!))) {
    const taken = (r: number, w: number) => (opts.locked && BLADE_LOCK.some(([x, y]) => x === r && y === w)) || (opts.anvils ?? []).some(([x, y]) => x === r && y === w);
    const open: [number, number][] = [];
    grid.forEach((col, r) => col.forEach((k, w) => { if (!taken(r, w) && k !== 'GB' && k !== 'AN') open.push([r, w]); }));
    const cell = open[Math.floor(rng() * open.length)];
    if (cell) grid[cell[0]]![cell[1]] = opts.force;
  }
  if (opts.locked) for (const [reel, row] of BLADE_LOCK) grid[reel]![row] = 'W';
  // locked Stat Anvils sit on top of whatever was drawn there
  for (const [reel, row] of opts.anvils ?? []) grid[reel]![row] = 'SA';
  return grid;
}

/** Fulmination: how many squares its lightning turns into Wildcards. */
export const FULMINATION_STRIKES = 3;
/**
 * Fulmination's lightning: with one on the grid, FULMINATION_STRIKES random squares (not specials
 * or wilds) become Wildcards. Changes the grid; returns the squares it struck.
 */
export function fulminate(grid: Grid, rng: () => number): [number, number][] {
  if (!grid.some((col) => col.includes('FU'))) return [];
  const open: [number, number][] = [];
  grid.forEach((col, reel) => col.forEach((k, row) => { if (SYM[k].pays) open.push([reel, row]); }));
  const struck: [number, number][] = [];
  for (let i = 0; i < FULMINATION_STRIKES && open.length; i++) {
    const [cell] = open.splice(Math.floor(rng() * open.length), 1);
    struck.push(cell!);
    grid[cell![0]]![cell![1]] = 'W';
  }
  return struck;
}

/** Mirage Blade: how many illusions the grid's most common item makes of itself. */
export const MIRAGE_COPIES = 3;
/**
 * Mirage Blade: with one on the grid, the paying item that shows up most (ties: the one that pays
 * more) copies itself onto MIRAGE_COPIES random squares that show other paying items. Changes the
 * grid; returns the item and the squares.
 */
export function mirage(grid: Grid, rng: () => number): { key: SymKey | null; cells: [number, number][] } {
  if (!grid.some((col) => col.includes('MB'))) return { key: null, cells: [] };
  const count = new Map<SymKey, number>();
  for (const col of grid) for (const k of col) if (SYM[k].pays) count.set(k, (count.get(k) ?? 0) + 1);
  const key = [...count.entries()].sort((a, b) => b[1] - a[1] || SYM[b[0]].pays![0] - SYM[a[0]].pays![0])[0]?.[0] ?? null;
  if (!key) return { key: null, cells: [] };
  const open: [number, number][] = [];
  grid.forEach((col, reel) => col.forEach((k, row) => { if (SYM[k].pays && k !== key) open.push([reel, row]); }));
  const cells: [number, number][] = [];
  for (let i = 0; i < MIRAGE_COPIES && open.length; i++) {
    const [cell] = open.splice(Math.floor(rng() * open.length), 1);
    cells.push(cell!);
    grid[cell![0]]![cell![1]] = key;
  }
  return { key, cells };
}

/**
 * Puppeteer: with one on the grid, one reel is pulled a row up or down (its three items wrap round),
 * whichever reel and direction pays the most; nothing moves if no pull helps. Reels holding locked
 * squares (Stat Anvils, the Gambler's Blade row) don't move. Changes the grid; returns the move.
 */
export function puppeteer(grid: Grid, opts: { boosted?: boolean } = {}): { reel: number; dir: 1 | -1 } | null {
  if (!grid.some((col) => col.includes('PU'))) return null;
  const base = evaluate(grid).pay;
  let best: { reel: number; dir: 1 | -1; pay: number } | null = null;
  for (let reel = 0; reel < REELS; reel++) {
    if (grid[reel]!.includes('SA') || (opts.boosted && BLADE_LOCK.some(([r]) => r === reel))) continue;
    for (const dir of [1, -1] as const) {
      const col = grid[reel]!;
      const moved = dir === 1 ? [col[2]!, col[0]!, col[1]!] : [col[1]!, col[2]!, col[0]!];
      const pay = evaluate(grid.map((c, r) => (r === reel ? moved : c))).pay;
      if (pay > base && (!best || pay > best.pay)) best = { reel, dir, pay };
    }
  }
  if (!best) return null;
  const col = grid[best.reel]!;
  grid[best.reel] = best.dir === 1 ? [col[2]!, col[0]!, col[1]!] : [col[1]!, col[2]!, col[0]!];
  return { reel: best.reel, dir: best.dir };
}

export interface LineWin { line: number; key: SymKey | 'recipe'; count: number; pay: number; cells: [number, number][] }
export interface SpinResult {
  /** The grid as played: a Twilight's Edge reel shows the Edge and Wildcards around it. */
  grid: Grid; wins: LineWin[]; pay: number; scatters: number; scatterCells: [number, number][];
  /** Reels a Twilight's Edge turned wild, and the multiplier they give (1 without). */
  twilight: number[]; mult: number;
  /** What the Mejai's alone paid (line bets), e.g. a pair of them. */
  scatterPay: number;
  /** Mirage Blade: the item that copied itself and the squares it copied onto. */
  mirage?: { key: SymKey | null; cells: [number, number][] };
  /** Puppeteer: the reel it pulled and which way (1 = down, −1 = up). */
  pulled?: { reel: number; dir: 1 | -1 } | null;
  /** Squares Fulmination's lightning turned into Wildcards. */
  struck: [number, number][];
}

/** Everything a grid pays, in line bets (before the free-spin multiplier). */
export function evaluate(drawn: Grid, struck: [number, number][] = []): SpinResult {
  // Twilight's Edge: the reel it lands on turns wild (Mejai's on it stay, so free spins still count)
  const twilight = drawn.map((col, reel) => (col.includes('TE') ? reel : -1)).filter((r) => r >= 0);
  const grid: Grid = drawn.map((col, reel) => (twilight.includes(reel) ? col.map((k) => (k === 'TE' || k === 'SC' || k === 'SA' ? k : 'W')) : col));
  const mult = TWILIGHT_MULT ** twilight.length;
  const wins: LineWin[] = [];
  LINES.forEach((rows, li) => {
    const cells = rows.map((row, reel) => grid[reel]![row]!);
    // line win: the first non-wild item, then everything matching (or wild) from reel 1
    const run = (cs: SymKey[], reels: number[]): LineWin | null => {
      const first = cs.find((c) => !isWild(c));
      if (!first || !SYM[first].pays) return null;
      let n = 0;
      for (const c of cs) {
        if (c === first || isWild(c)) n++;
        else break;
      }
      if (n === 2 && TWO_PAY > 0) {
        // a short win: 2 of a kind from reel 1 pays a slice of the 3-of-a-kind prize
        const pay = Math.round(SYM[first].pays![0]! * TWO_PAY * 100) / 100;
        return { line: li, key: first, count: 2, pay, cells: reels.slice(0, 2).map((reel) => [reel, rows[reel]!]) };
      }
      return n >= 3 ? { line: li, key: first, count: n, pay: SYM[first].pays![n - 3]!, cells: reels.slice(0, n).map((reel) => [reel, rows[reel]!]) } : null;
    };
    const first = cells.find((c) => !isWild(c));
    let lineWin: LineWin | null = run(cells, [0, 1, 2, 3, 4]);
    if (!lineWin && !first && !cells.some((c) => c === 'SC' || c === 'GB')) {
      // five Wildcards can't happen (wilds are on reels 2–4 only), but be safe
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
  const scatterPay = (SCATTER_PAYS[scatterCells.length] ?? 0) * mult;
  return { grid, wins, pay: wins.reduce((n, w) => n + w.pay, 0) + scatterPay, scatterPay, scatters: scatterCells.length, scatterCells, twilight, mult, struck };
}

export interface PlayResult {
  base: SpinResult;
  /** Free spins played (0 if none), total won in them (line bets, ×2 included), the best one. */
  free: { spins: number; pay: number; best: SpinResult | null; bestPay: number };
  jackpot: boolean;
  /** Line bets won in total (base + free). */
  pay: number;
  /** A Gambler's Blade landed: this spin pays nothing and the next BLADE_SPINS are boosted. */
  blade: boolean;
  /** Stat Anvils that landed this spin (they lock from the next spin on). */
  anvils: [number, number][];
  /** The extra anvils each landing one spawns: random other squares, locked the same way. */
  anvilSpawned: [number, number][];
}

/** A paid spin and any free spins it triggers. */
export function play(rng: () => number, opts: { boosted?: boolean; anvils?: [number, number][]; force?: 'AN' | 'GB' } = {}): PlayResult {
  const drawn = drawGrid(rng, { ...(opts.boosted ? { blade: false, locked: true } : {}), anvils: opts.anvils, force: opts.boosted && opts.force === 'GB' ? undefined : opts.force });
  const anvils: [number, number][] = [];
  drawn.forEach((col, reel) => col.forEach((k, row) => { if (k === 'AN') anvils.push([reel, row]); }));
  // each landing Stat Anvil spawns ANVIL_COPIES - 1 more on random squares (not its own, not one already
  // locked); both lock as wilds from the next spin, the same way
  const anvilSpawned: [number, number][] = [];
  const taken = (r: number, w: number) =>
    [...anvils, ...anvilSpawned, ...(opts.anvils ?? [])].some(([x, y]) => x === r && y === w);
  for (let i = 0; i < anvils.length * ANVIL_COPIES - anvils.length; i++) {
    const open: [number, number][] = [];
    for (let r = 0; r < REELS; r++) for (let w = 0; w < ROWS; w++) if (!taken(r, w)) open.push([r, w]);
    if (open.length) anvilSpawned.push(open[Math.floor(rng() * open.length)]!);
  }
  const mirrored = mirage(drawn, rng);
  const pulled = puppeteer(drawn, { boosted: opts.boosted });
  const base = { ...evaluate(drawn, fulminate(drawn, rng)), mirage: mirrored, pulled };
  const free = { spins: 0, pay: 0, best: null as SpinResult | null, bestPay: 0 };
  // Gambler's Blade: this spin pays nothing (no lines, free spins or jackpot); the boost comes next
  if (base.grid.some((col) => col.includes('GB'))) return { base, free, jackpot: false, pay: 0, blade: true, anvils, anvilSpawned };
  // only a paid spin (the grid the post shows) can win the jackpot; free and boosted spins can't
  const jackpot = !opts.boosted && base.scatters >= JACKPOT_SCATTERS;
  let left = base.scatters >= 3 ? FREE_SPINS[Math.min(base.scatters, 5)]! : 0;
  while (left > 0 && free.spins < FREE_MAX) {
    left--;
    free.spins++;
    const g = drawGrid(rng, { blade: false, anvil: false });
    const mg = mirage(g, rng);
    const pl = puppeteer(g);
    const s = { ...evaluate(g, fulminate(g, rng)), mirage: mg, pulled: pl };
    const p = s.pay * FREE_MULT;
    free.pay += p;
    if (p > free.bestPay) { free.bestPay = p; free.best = s; }
    if (s.scatters >= 3) left += FREE_RETRIGGER;
  }
  return { base, free, jackpot, pay: base.pay + free.pay, blade: false, anvils, anvilSpawned };
}

export const lineName = (w: LineWin) => (w.key === 'recipe' ? 'Infinity Edge recipe' : `${SYM[w.key].short} ×${w.count}`);
