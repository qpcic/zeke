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

/**
 * Lowest LP that still makes Grandmaster / Challenger: the LP of the last player in that tier, but
 * never below Riot's floors (200 / 500). Riot moves players at the daily ladder update, so this is
 * where you'd have to be at the next update.
 */
export const APEX_FLOOR = { GRANDMASTER: 200, CHALLENGER: 500 } as const;
export function apexCutoff(tier: 'GRANDMASTER' | 'CHALLENGER', lps: number[]): number {
  return Math.max(APEX_FLOOR[tier], lps.length ? Math.min(...lps) : 0);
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
