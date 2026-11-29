/**
 * /live role order without extra API calls: Riot's live game data has no roles, so each team's
 * five are assigned the most likely way, from how often each champion is played in each role in
 * Zeke's stored games, plus Smite = jungle. One of each role per team.
 */

export const LIVE_ROLES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'] as const;
export type LiveRole = (typeof LIVE_ROLES)[number];
export type RoleCounts = Map<number, Record<string, number>>;

const SMITE = 11;
/** Pseudo-count per role, so a champion seen once doesn't decide everything. */
const SMOOTH = 0.5;

const PERMS: number[][] = (() => {
  const out: number[][] = [];
  const go = (rest: number[], acc: number[]) => {
    if (!rest.length) return void out.push(acc);
    rest.forEach((x, i) => go([...rest.slice(0, i), ...rest.slice(i + 1)], [...acc, x]));
  };
  go([0, 1, 2, 3, 4], []);
  return out;
})();

export function roleCounts(rows: { championId: number; role: string; n: number }[]): RoleCounts {
  const m: RoleCounts = new Map();
  for (const r of rows) {
    const c = m.get(r.championId) ?? {};
    c[r.role] = (c[r.role] ?? 0) + r.n;
    m.set(r.championId, c);
  }
  return m;
}

/** log-likelihood of a champion (with these spells) in a role */
function score(counts: RoleCounts, championId: number, spells: number[], role: LiveRole): number {
  const c = counts.get(championId) ?? {};
  const total = LIVE_ROLES.reduce((s, r) => s + (c[r] ?? 0), 0);
  let v = Math.log(((c[role] ?? 0) + SMOOTH) / (total + SMOOTH * LIVE_ROLES.length));
  const smite = spells.includes(SMITE);
  if (smite) v += role === 'JUNGLE' ? 6 : -6;
  else if (role === 'JUNGLE') v -= 3;
  return v;
}

/**
 * Roles for one team, in the given order. Teams that aren't exactly five (custom games, bots)
 * get null roles and keep their order.
 */
export function assignRoles(team: { championId: number; spells: number[] }[], counts: RoleCounts): (LiveRole | null)[] {
  if (team.length !== 5) return team.map(() => null);
  let best = -Infinity, pick = PERMS[0]!;
  for (const perm of PERMS) {
    const s = perm.reduce((acc, r, i) => acc + score(counts, team[i]!.championId, team[i]!.spells, LIVE_ROLES[r]!), 0);
    if (s > best) { best = s; pick = perm; }
  }
  return pick.map((r) => LIVE_ROLES[r]!);
}
