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
 * - Stat Anvil (one per grid, any reel): does nothing on the spin it lands on, then a 3×3 block of
 *   anvils around it (ANVIL_BLOCK reels × all 3 rows, the reels clamped to the grid) stays locked as wilds for the player's next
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
  | 'W' | 'SC' | 'TE' | 'FU' | 'AN' | 'SA' | 'MB' | 'PU' | 'RT' | 'RF' | 'HD' | 'XX';
export interface SlotSymbol { key: SymKey; id: number; name: string; short: string; weight: number; pays?: [number, number, number]; prismatic?: boolean; /** icon URL when it isn't a Data Dragon item */ icon?: string }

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
  { key: 'GB', id: 447101, name: "Gambler's Blade", short: "Gambler's Blade", weight: 0.0619, prismatic: true },
  { key: 'GS', id: 4403, name: 'The Golden Spatula', short: 'Golden Spatula', weight: 0.3146, pays: [400, 2000, 10000], prismatic: true },
  { key: 'DK', id: 443056, name: "Demon King's Crown", short: "Demon King's Crown", weight: 0.1704, pays: [1000, 5000, 25000], prismatic: true },
  // the wild: shown as Arena's random "Legendary Fighter Item" (220001), a mystery item that fits a
  // wildcard better than Wildcard did (2026-12-06; same odds and behaviour)
  { key: 'W', id: 220001, name: 'Wildcard', short: 'Wildcard', weight: 4.5 },
  { key: 'SC', id: 3041, name: "Mejai's Soulstealer", short: "Mejai's", weight: 2.99 },
  // special: at most one per grid; lightning strikes FULMINATION_STRIKES random squares into Wildcards
  { key: 'FU', id: 447119, name: 'Lightning Rod', short: 'Lightning Rod', weight: 0.1494, prismatic: true },
  // special: Mirage Blade, at most one per grid, as rare as Lightning Rod: the item most of the grid
  // shows makes MIRAGE_COPIES illusions of itself on random squares (see mirage())
  { key: 'MB', id: 447100, name: 'Mirage Blade', short: 'Mirage Blade', weight: 0.1494, prismatic: true },
  // special: Puppeteer, at most one per grid, as rare as Lightning Rod: pulls one reel up or down a
  // row (its items wrap round), whichever pays the most (see puppeteer())
  { key: 'PU', id: 447123, name: 'Puppeteer', short: 'Puppeteer', weight: 0.1494, prismatic: true },
  // special: Reaper's Toll (Arena prismatic, its passives are Reap and Sow), at most one per grid:
  // the middle row turns wild with the Toll (a wild too) in the centre, the player picks Reap (top
  // row) or Sow (bottom row) to play with it (the other doesn't count), wins ×DUAL_MULT. Each one is
  // worth ~22× the bet, so it's rare (~1 spin in 400): at Lightning Rod's 0.18 slots paid 141.6%.
  { key: 'RT', id: 443090, name: "Reaper's Toll", short: "Reaper's Toll", weight: 0.0495, prismatic: true },
  // special: Reality Fracture (Arena prismatic), at most one per grid, never in free / Blade / fracture
  // spins: the spin it lands on pays nothing, then the next FRACTURE_SPINS spins are free at that bet
  // and the grid carries over: a square only changes to a rarer item (wilds count as the rarest and
  // stay), and Gambler's Blade, Reaper's Toll, Lightning Rod and Twilight's Edge can't land
  { key: 'RF', id: 447102, name: 'Reality Fracture', short: 'Reality Fracture', weight: 0.0371, prismatic: true },
  // display only (never drawn): a face-down square while a Reaper's Toll row is being picked, and the
  // row that wasn't picked
  { key: 'HD', id: 0, name: '?', short: '?', weight: 0 },
  { key: 'XX', id: 0, name: '—', short: '—', weight: 0 },
  // special: Stat Anvil, any reel, at most one per grid. 'AN' = just landed (inert that spin);
  // 'SA' = locked on its square as a wild for the next ANVIL_SPINS spins (never drawn, weight 0)
  { key: 'AN', id: 220000, name: 'Stat Anvil', short: 'Stat Anvil', weight: 0.01, prismatic: true },
  { key: 'SA', id: 220000, name: 'Stat Anvil', short: 'Stat Anvil', weight: 0 },
  // special: lands on reels 2–4; its whole reel turns wild and every win that spin is ×2 (×4 with two…)
  { key: 'TE', id: 447121, name: "Twilight's Edge", short: "Twilight's Edge", weight: 0.2259, prismatic: true },
];
export const SYM = Object.fromEntries(SYMBOLS.map((s) => [s.key, s])) as Record<SymKey, SlotSymbol>;

/**
 * Spatula Event (limited time, switched on by the owner with `$admin event`): Reality Fracture and
 * Reaper's Toll come up EVENT_BOOST× as often and Stat Anvils 2×; Dragonheart, Hemomancer's Helm and
 * Overlord's Bloodmail are gone, their share of the reels goes to The Golden Spatula (so the only rare
 * paying items are the Spatula and Demon King's Crown).
 */
export const EVENT_BOOST: Partial<Record<SymKey, number>> = { RF: 3, RT: 3, AN: 2 };
export const EVENT_GONE: SymKey[] = ['DH', 'HH', 'OB'];
/** A symbol's weight on the reels, with or without the event. */
export function weightOf(s: SlotSymbol, event = false): number {
  if (!event) return s.weight;
  if (EVENT_GONE.includes(s.key)) return 0;
  if (s.key === 'GS') return s.weight + EVENT_GONE.reduce((n, k) => n + SYM[k].weight, 0);
  return s.weight * (EVENT_BOOST[s.key] ?? 1);
}

export const REELS = 5, ROWS = 3, LINE_COUNT = 10;
/** Paylines: the row on each reel (0 top, 1 middle, 2 bottom). */
export const LINES: number[][] = [
  [1, 1, 1, 1, 1], [0, 0, 0, 0, 0], [2, 2, 2, 2, 2], [0, 1, 2, 1, 0], [2, 1, 0, 1, 2],
  [0, 0, 1, 2, 2], [2, 2, 1, 0, 0], [1, 0, 0, 0, 1], [1, 2, 2, 2, 1], [0, 1, 1, 1, 0],
];
/** Wildcard only lands on the middle three reels. */
const wildReel = (reel: number) => reel >= 1 && reel <= 3;
const isWild = (k: SymKey) => k === 'W' || k === 'TE' || k === 'SA' || k === 'RT';
/** Reaper's Toll: that spin's wins are multiplied by this. */
export const DUAL_MULT = 2;
/** Reaper's Toll: a payline that's all wilds (the middle row) pays this many line bets (before ×DUAL_MULT). */
export const DUAL_WILD_LINE = 20;
/** Stat Anvil: spins a landed anvil stays locked as a wild. */
export const ANVIL_SPINS = 5;
/** Stat Anvil: a landing anvil locks a block this many reels wide (centred on its reel, kept on the grid) × all 3 rows. */
export const ANVIL_BLOCK = 3;
/** Twilight's Edge: each one that lands doubles that spin's wins. */
export const TWILIGHT_MULT = 2;
export const RECIPE: SymKey[] = ['BF', 'PX', 'CL'];
export const RECIPE_PAY = 20;
/** 2 of a kind from reel 1 pays this share of the item's 3-of-a-kind prize (0: off). */
// 0.37 → 0.308 on 2026-12-07 for a ~90% return (each 0.01 is ~1.3% of return; 2 × 3.8M spins: 98.1% at 0.37);
// → 0.291 on 2026-12-08 after Mirage Blade (2.9M spins: 92.2% at 0.308); → 0.271 after Puppeteer (2.4M spins: 92.7% at 0.291);
// → 0.209 after Mejai's free spins went ×2 → ×4 (2.4M spins: 99.2% at 0.271; now ~1.48 points per 0.01);
// → 0.172 after Reaper's Toll (2.4M spins: 95.6% at 0.209)
export const TWO_PAY = 0.079;
/** Mejai's anywhere that aren't enough for free spins still pay (line bets, by count). */
export const SCATTER_PAYS: Record<number, number> = { 2: 2 };
export const FREE_SPINS: Record<number, number> = { 3: 10, 4: 15, 5: 25 };
// Mejai's free spins: every win ×4 (was ×2 until 2026-12-08)
export const FREE_MULT = 4;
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
export function drawGrid(rng: () => number, opts: {
  blade?: boolean; locked?: boolean; anvils?: [number, number][]; anvil?: boolean; force?: 'AN' | 'GB';
  /** the Spatula Event is on (weightOf) */
  event?: boolean;
  /** Reality Fracture spins: last spin's grid; squares only change to rarer items */
  fracture?: Grid;
  /** filled with the grid before the locked squares go on top (what a fracture carries over), and the squares that got rarer */
  out?: { raw?: Grid; upgraded?: [number, number][] };
} = {}): Grid {
  let blades = opts.blade === false ? 1 : 0; // one already "used" → no more
  let fulminations = 0, mirages = 0, puppets = 0, duals = 0, fractures = 0, anvils = opts.anvil === false ? 1 : 0; // free spins: no Stat Anvils
  const banned = new Set<SymKey>(opts.fracture ? FRACTURE_BANNED : []);
  if (opts.blade === false || opts.fracture) banned.add('RF'); // no Reality Fracture in free / Blade / fracture spins
  const grid = Array.from({ length: REELS }, (_, reel) => {
    const pool = SYMBOLS.map((s) => ({ ...s, weight: weightOf(s, opts.event) })).filter((s) => s.weight > 0 && !banned.has(s.key) && ((s.key !== 'W' && s.key !== 'TE') || wildReel(reel)));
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
      if (k === 'RT' && duals++ > 0) k = pick(pool.filter((s) => s.key !== 'RT' && s.key !== 'PU' && s.key !== 'MB' && s.key !== 'FU' && s.key !== 'GB'));
      if (k === 'AN' && anvils++ > 0) k = pick(pool.filter((s) => s.key !== 'AN' && s.key !== 'FU' && s.key !== 'GB'));
      if (k === 'RF' && fractures++ > 0) k = pick(pool.filter((s) => s.key !== 'RF' && s.key !== 'AN' && s.key !== 'FU' && s.key !== 'GB'));
      return k;
    });
  });
  // Reality Fracture: keep last spin's square unless the new draw is rarer
  const upgraded: [number, number][] = [];
  if (opts.fracture) {
    grid.forEach((col, reel) => col.forEach((k, row) => {
      const old = opts.fracture![reel]![row]!;
      const keep = fractureKeep(old, k);
      if (keep !== old && (SYM[keep].pays || isWild(keep))) upgraded.push([reel, row]);
      col[row] = keep;
    }));
  }
  // multikill rewards: a guaranteed Stat Anvil / Gambler's Blade on a random free square (if none landed)
  if (opts.force && !grid.some((col) => col.includes(opts.force!))) {
    const taken = (r: number, w: number) => (opts.locked && BLADE_LOCK.some(([x, y]) => x === r && y === w)) || (opts.anvils ?? []).some(([x, y]) => x === r && y === w);
    const open: [number, number][] = [];
    grid.forEach((col, r) => col.forEach((k, w) => { if (!taken(r, w) && k !== 'GB' && k !== 'AN') open.push([r, w]); }));
    const cell = open[Math.floor(rng() * open.length)];
    if (cell) grid[cell[0]]![cell[1]] = opts.force;
  }
  if (opts.out) {
    // what a Reality Fracture carries into its next spin: wild specials become plain Wildcards
    opts.out.raw = grid.map((col) => col.map((k) => (k === 'TE' || k === 'RT' ? 'W' : k)));
    opts.out.upgraded = upgraded;
  }
  if (opts.locked) for (const [reel, row] of BLADE_LOCK) grid[reel]![row] = 'W';
  // locked Stat Anvils sit on top of whatever was drawn there
  for (const [reel, row] of opts.anvils ?? []) grid[reel]![row] = 'SA';
  return grid;
}

/** Reality Fracture: free spins after it lands. */
export const FRACTURE_SPINS = 9;
/**
 * Reality Fracture spins pay this share of their wins (lines, scatters and any Mejai's free spins they
 * trigger). Without it a fracture (7 spins, rare items piling up, anvils at the end) was worth ~95× the
 * bet, ~48 points of return at 1 in 200; at 9 spins with anvils on the last 3 ~240× (×0.25 → ~61×, 31 points).
 */
export const FRACTURE_PAY = 0.1;
/**
 * Spins with Stat Anvils locked (the 3×3 block, ANVIL_SPINS spins) pay this share of their wins. Nine
 * locked wilds made each landing anvil worth ~245× the bet (~33 points of return at 1 in 740).
 */
export const ANVIL_PAY = 0.12;
const scaled = (s: SpinResult, m: number): SpinResult => ({ ...s, wins: s.wins.map((w) => ({ ...w, pay: w.pay * m })), pay: s.pay * m, scatterPay: s.scatterPay * m });
/** On the last FRACTURE_ANVIL_SPINS Reality Fracture spins, one more random square locks as a Stat Anvil wild each spin. */
export const FRACTURE_ANVIL_SPINS = 3;
/** A random square for the next fracture anvil, not one in `taken`; null if none is left. */
export function fractureAnvil(rng: () => number, taken: [number, number][]): [number, number] | null {
  const open: [number, number][] = [];
  for (let r = 0; r < REELS; r++) for (let w = 0; w < ROWS; w++) if (!taken.some(([x, y]) => x === r && y === w)) open.push([r, w]);
  return open.length ? open[Math.floor(rng() * open.length)]! : null;
}
/** Reality Fracture spins: these can't land. */
export const FRACTURE_BANNED: SymKey[] = ['GB', 'RT', 'FU', 'TE'];
/** Rarity for Reality Fracture: wilds are the rarest, items by their 5-of-a-kind prize, specials −1. */
export const rarity = (k: SymKey): number => (isWild(k) ? Infinity : SYM[k].pays ? SYM[k].pays![2] : -1);
/**
 * Reality Fracture: which symbol a square shows after a new draw. Wilds stay; a special (Mejai's,
 * Mirage Blade…) always lands on a square that isn't wild but doesn't stick; otherwise the rarer one.
 */
export function fractureKeep(old: SymKey, drawn: SymKey): SymKey {
  if (isWild(old)) return old;
  if (!SYM[drawn].pays && !isWild(drawn)) return drawn;
  return rarity(drawn) > rarity(old) ? drawn : old;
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

/**
 * Reaper's Toll: with one on the grid, the middle row turns wild and the centre square becomes the
 * Toll (where it landed gets a fresh item). Changes the grid; true if it happened.
 */
export function dualWield(grid: Grid, rng: () => number): boolean {
  if (!grid.some((col) => col.includes('RT'))) return false;
  const items = SYMBOLS.filter((s) => s.pays && s.weight > 0);
  const total = items.reduce((n, s) => n + s.weight, 0);
  const fresh = (): SymKey => {
    let x = rng() * total;
    for (const s of items) { x -= s.weight; if (x < 0) return s.key; }
    return items[0]!.key;
  };
  grid.forEach((col, reel) => col.forEach((k, row) => { if (k === 'RT') col[row] = fresh(); }));
  for (let reel = 0; reel < REELS; reel++) grid[reel]![1] = reel === 2 ? 'RT' : 'W';
  return true;
}
/** Reaper's Toll: the grid as played with the top (0) or bottom (2) row; the other row doesn't count. */
export function dualRow(grid: Grid, row: 0 | 2): Grid {
  return grid.map((col) => col.map((k, r) => (r === 2 - row ? 'XX' : k)));
}
/** A spin result with every win ×m (Reaper's Toll). */
const times = (s: SpinResult, m: number): SpinResult => ({ ...s, wins: s.wins.map((w) => ({ ...w, pay: w.pay * m })), pay: s.pay * m, scatterPay: s.scatterPay * m, mult: s.mult * m });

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
    if (!lineWin && !first && cells.includes('RT')) {
      // Reaper's Toll's all-wild middle row
      lineWin = { line: li, key: 'RT', count: 5, pay: DUAL_WILD_LINE, cells: rows.map((r, reel) => [reel, r]) };
    } else if (!lineWin && !first && !cells.some((c) => c === 'SC' || c === 'GB')) {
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
  /**
   * Reaper's Toll landed and the player picks (dual: 'ask'): the spin as played with the top or the
   * bottom row (×DUAL_MULT already in). `base` then shows those rows face down and pays nothing
   * yet; `pay` is the free spins only.
   */
  dual?: { top: SpinResult; bottom: SpinResult };
  /** Reaper's Toll picked at random (free spins, simulations): which row played. */
  dualPick?: 0 | 2;
  /** A Reality Fracture landed: this spin pays nothing, the next FRACTURE_SPINS carry the grid over. */
  fractured?: boolean;
  /** The grid the next Reality Fracture spin starts from (landing spin or fracture spin), and the squares that got rarer. */
  fracture?: { grid: Grid; upgraded: [number, number][] };
}

/** A paid spin and any free spins it triggers. */
export function play(rng: () => number, opts: { boosted?: boolean; anvils?: [number, number][]; force?: 'AN' | 'GB'; dual?: 'ask' | 'random'; /** a Reality Fracture spin: last spin's grid */ fracture?: Grid; /** the Spatula Event is on */ event?: boolean } = {}): PlayResult {
  const out: { raw?: Grid; upgraded?: [number, number][] } = {};
  const drawn = drawGrid(rng, {
    ...(opts.boosted ? { blade: false, locked: true } : {}),
    anvils: opts.anvils,
    force: (opts.boosted || opts.fracture) && opts.force === 'GB' ? undefined : opts.force,
    fracture: opts.fracture,
    event: opts.event,
    out,
  });
  const fracture = out.raw ? { grid: out.raw, upgraded: out.upgraded ?? [] } : undefined;
  const landedRF = drawn.some((col) => col.includes('RF'));
  const anvils: [number, number][] = [];
  drawn.forEach((col, reel) => col.forEach((k, row) => { if (k === 'AN') anvils.push([reel, row]); }));
  // each landing Stat Anvil fills a 3×3 block around it with anvils (ANVIL_BLOCK reels centred on its
  // reel, moved in to stay on the grid, × all rows; not squares already locked); all lock as wilds from
  // the next spin
  const anvilSpawned: [number, number][] = [];
  const taken = (r: number, w: number) =>
    [...anvils, ...anvilSpawned, ...(opts.anvils ?? [])].some(([x, y]) => x === r && y === w);
  for (const [reel] of anvils) {
    const first = Math.min(Math.max(reel - Math.floor(ANVIL_BLOCK / 2), 0), REELS - ANVIL_BLOCK);
    for (let r = first; r < first + ANVIL_BLOCK; r++) for (let w = 0; w < ROWS; w++) if (!taken(r, w)) anvilSpawned.push([r, w]);
  }
  const mirrored = mirage(drawn, rng);
  const pulled = puppeteer(drawn, { boosted: opts.boosted });
  const struck = fulminate(drawn, rng);
  const dualed = !drawn.some((col) => col.includes('GB')) && !landedRF && dualWield(drawn, rng);
  const full = { ...evaluate(drawn, struck), mirage: mirrored, pulled };
  let base: SpinResult = full;
  let dual: PlayResult['dual'];
  let dualPick: PlayResult['dualPick'];
  if (dualed) {
    // Reaper's Toll: the spin is played with one of the outer rows; free spins / jackpot use the whole grid
    const as = (row: 0 | 2) => times({ ...evaluate(dualRow(drawn, row), struck), mirage: mirrored, pulled, scatters: full.scatters, scatterCells: full.scatterCells }, DUAL_MULT);
    const top = as(0), bottom = as(2);
    if (opts.dual === 'ask') {
      dual = { top, bottom };
      base = { ...full, grid: drawn.map((col) => col.map((k, r) => (r === 1 ? k : 'HD'))), wins: [], pay: 0, scatterPay: 0 };
    } else {
      dualPick = rng() < 0.5 ? 0 : 2;
      base = dualPick === 0 ? top : bottom;
    }
  }
  // Reality Fracture spins and spins with locked Stat Anvils pay a share of their wins
  const share = opts.fracture ? FRACTURE_PAY : opts.anvils?.length ? ANVIL_PAY : 1;
  if (share !== 1) base = scaled(base, share);
  const free = { spins: 0, pay: 0, best: null as SpinResult | null, bestPay: 0 };
  // Gambler's Blade: this spin pays nothing (no lines, free spins or jackpot); the boost comes next
  if (base.grid.some((col) => col.includes('GB'))) return { base, free, jackpot: false, pay: 0, blade: true, anvils, anvilSpawned };
  // Reality Fracture landed: this spin pays nothing; its grid is where the fracture spins start
  if (landedRF) return { base, free, jackpot: false, pay: 0, blade: false, anvils, anvilSpawned, fractured: true, fracture };
  // only a paid spin (the grid the post shows) can win the jackpot; free, boosted and fracture spins can't
  const jackpot = !opts.boosted && !opts.fracture && base.scatters >= JACKPOT_SCATTERS;
  let left = base.scatters >= 3 ? FREE_SPINS[Math.min(base.scatters, 5)]! : 0;
  while (left > 0 && free.spins < FREE_MAX) {
    left--;
    free.spins++;
    const g = drawGrid(rng, { blade: false, anvil: false, event: opts.event });
    const mg = mirage(g, rng);
    const pl = puppeteer(g);
    const st = fulminate(g, rng);
    // free spins: a Reaper's Toll row is picked at random
    const s = dualWield(g, rng)
      ? times({ ...evaluate(dualRow(g, rng() < 0.5 ? 0 : 2), st), mirage: mg, pulled: pl }, DUAL_MULT)
      : { ...evaluate(g, st), mirage: mg, pulled: pl };
    const p = s.pay * FREE_MULT * share;
    free.pay += p;
    if (p > free.bestPay) { free.bestPay = p; free.best = s; }
    if (s.scatters >= 3) left += FREE_RETRIGGER;
  }
  return { base, free, jackpot, pay: base.pay + free.pay, blade: false, anvils, anvilSpawned, dual, dualPick, fracture };
}

export const lineName = (w: LineWin) => (w.key === 'recipe' ? 'Infinity Edge recipe' : w.key === 'RT' ? "Reaper's Toll wild row" : `${SYM[w.key].short} ×${w.count}`);
