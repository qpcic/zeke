export const TIERS = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'] as const;
export type Tier = (typeof TIERS)[number];
const DIVISIONS = ['IV', 'III', 'II', 'I'] as const;
const APEX_BASE = 7 * 400; // IRON..DIAMOND, 4 divisions * 100 LP each

export interface Rank {
  tier: string;
  division: string;
  lp: number;
}

export const isApex = (tier: string) => tier === 'MASTER' || tier === 'GRANDMASTER' || tier === 'CHALLENGER';

/**
 * Map a rank onto one continuous LP axis so promotions/demotions diff correctly.
 * IRON IV 0 = 0, DIAMOND I 99 = 2799, MASTER+ share one ladder starting at 2800
 * (GM/Challenger are LP cutoffs inside Master, not separate ladders).
 */
export function absoluteLp(r: Rank): number {
  if (isApex(r.tier)) return APEX_BASE + r.lp;
  const t = TIERS.indexOf(r.tier as Tier);
  const d = DIVISIONS.indexOf(r.division as (typeof DIVISIONS)[number]);
  if (t < 0 || d < 0) throw new Error(`Unknown rank ${r.tier} ${r.division}`);
  return t * 400 + d * 100 + r.lp;
}

/** -1 / 0 / 1 comparing tier+division only (ignores LP). */
export function compareDivision(a: Rank, b: Rank): number {
  const key = (r: Rank) => TIERS.indexOf(r.tier as Tier) * 10 + (isApex(r.tier) ? 0 : DIVISIONS.indexOf(r.division as never));
  return Math.sign(key(a) - key(b));
}

const titleCase = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

export function formatRank(r: Rank | null | undefined): string {
  if (!r) return 'Unranked';
  return isApex(r.tier) ? `${titleCase(r.tier)} ${r.lp} LP` : `${titleCase(r.tier)} ${r.division} ${r.lp} LP`;
}

export function formatTierDiv(r: Rank): string {
  return isApex(r.tier) ? titleCase(r.tier) : `${titleCase(r.tier)} ${r.division}`;
}

export const formatLpDelta = (d: number | null | undefined): string =>
  d === null || d === undefined ? '? LP' : d > 0 ? `+${d} LP` : d < 0 ? `−${Math.abs(d)} LP` : '±0 LP';

const DIVS = ['IV', 'III', 'II', 'I'];
const TIER_ORDER = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
/** The division a promotion leads to: Gold II -> Gold I, Gold I -> Platinum IV, Diamond I -> Master. Null for apex. */
export function nextDivision(r: { tier: string; division: string }): { tier: string; division: string } | null {
  if (isApex(r.tier)) return null;
  const d = DIVS.indexOf(r.division);
  if (d >= 0 && d < 3) return { tier: r.tier, division: DIVS[d + 1]! };
  const t = TIER_ORDER[TIER_ORDER.indexOf(r.tier) + 1];
  return t ? { tier: t, division: isApex(t) ? 'I' : 'IV' } : null;
}

/** Riot's LP minimums for Grandmaster / Challenger (support article, Dec 2026). */
export const APEX_FLOOR = { GRANDMASTER: 400, CHALLENGER: 800 } as const;
/**
 * Grandmaster / Challenger spots per region and queue (Riot support: "Maximum Number of Players by
 * Tier"). Unknown regions get the common 500 / 200 (solo) and 100 / 50 (flex).
 */
const APEX_SLOTS: Record<string, { solo: [number, number]; flex: [number, number] }> = {
  // [Grandmaster, Challenger]
  BR1: { solo: [500, 200], flex: [500, 200] },
  EUN1: { solo: [500, 200], flex: [100, 50] },
  EUW1: { solo: [700, 300], flex: [500, 200] },
  JP1: { solo: [100, 50], flex: [100, 50] },
  KR: { solo: [700, 300], flex: [500, 200] },
  LA1: { solo: [500, 200], flex: [100, 50] },
  LA2: { solo: [500, 200], flex: [100, 50] },
  NA1: { solo: [700, 300], flex: [100, 50] },
  OC1: { solo: [100, 50], flex: [100, 50] },
  RU: { solo: [100, 50], flex: [100, 50] },
  TR1: { solo: [500, 200], flex: [100, 50] },
  SG2: { solo: [700, 300], flex: [100, 50] },
  TW2: { solo: [700, 300], flex: [100, 50] },
  VN2: { solo: [700, 300], flex: [100, 50] },
};
export function apexSlots(platform: string, queueType: string): { gm: number; chall: number } | null {
  const q = queueType === 'RANKED_SOLO_5x5' ? 'solo' : queueType === 'RANKED_FLEX_SR' ? 'flex' : null;
  if (!q) return null;
  const [gm, chall] = (APEX_SLOTS[platform] ?? { solo: [500, 200], flex: [100, 50] })[q];
  return { gm, chall };
}
/**
 * LP you need to pass for Grandmaster / Challenger at the next daily update: Challenger is the top
 * `chall` players of the whole Master+ ladder, Grandmaster the next `gm`, so the cutoff is the LP of
 * the last player inside those spots (never below Riot's minimums). Using the lowest *current*
 * Challenger instead is wrong: they've often dropped since the last update.
 */
export function apexCutoffs(lpsDesc: number[], slots: { gm: number; chall: number }): { GRANDMASTER: number; CHALLENGER: number } {
  const at = (n: number) => lpsDesc[n - 1] ?? 0; // fewer players than spots: only the minimum counts
  return {
    CHALLENGER: Math.max(APEX_FLOOR.CHALLENGER, at(slots.chall)),
    GRANDMASTER: Math.max(APEX_FLOOR.GRANDMASTER, at(slots.chall + slots.gm)),
  };
}

/**
 * Master → Grandmaster, Grandmaster → Challenger: wins to pass the next tier's cutoff (one LP
 * above it), from average LP per win. `wins: 0` = already past it (moves up at the next update).
 */
export function winsToApex(r: { tier: string; lp: number }, cutoffs: { GRANDMASTER: number | null; CHALLENGER: number | null }, lpPerWin: number[]): { wins: number; next: 'GRANDMASTER' | 'CHALLENGER'; cutoff: number } | null {
  const next = r.tier === 'MASTER' ? 'GRANDMASTER' : r.tier === 'GRANDMASTER' ? 'CHALLENGER' : null;
  const cutoff = next ? cutoffs[next] : null;
  if (!next || cutoff === null || lpPerWin.length < 2) return null;
  const avg = lpPerWin.reduce((a, b) => a + b, 0) / lpPerWin.length;
  if (avg <= 0) return null;
  const need = cutoff + 1 - r.lp;
  return { wins: need <= 0 ? 0 : Math.ceil(need / avg), next, cutoff };
}

/** "~3 wins to Diamond IV" from average LP per win; null without enough recorded wins. */
export function winsToNext(r: { tier: string; division: string; lp: number }, lpPerWin: number[]): { wins: number; next: { tier: string; division: string } } | null {
  const next = nextDivision(r);
  if (!next || lpPerWin.length < 2) return null;
  const avg = lpPerWin.reduce((a, b) => a + b, 0) / lpPerWin.length;
  if (avg <= 0) return null;
  return { wins: Math.max(1, Math.ceil((100 - r.lp) / avg)), next };
}
