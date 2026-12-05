import type { MatchDto, ParticipantDto } from '../riot/types.ts';

/**
 * $analyze: strengths, weaknesses and team / enemy compositions over a player's recent games.
 *
 * Everything here comes from match-v5 data:
 *  - "lane opponent" = the enemy with the same teamPosition; per-game diffs against them
 *    (CS, gold, damage, vision, deaths) say where the player wins or loses their matchup.
 *  - team shares (kill participation, damage share) say how much they matter to their team.
 *  - compositions use Data Dragon's main champion class (Assassin, Fighter, Mage, Marksman,
 *    Support, Tank) and the real physical / magic damage split each team dealt.
 * Buckets only count when they have MIN_BUCKET+ games and differ from the overall winrate
 * by BUCKET_EDGE+, so a 2-game fluke never shows up as a "weakness".
 */

export const CLASSES = ['Assassin', 'Fighter', 'Mage', 'Marksman', 'Support', 'Tank'] as const;
export type ChampClass = (typeof CLASSES)[number];
/** Main class of a champion, or null when unknown (no static data). */
export type ClassOf = (championId: number) => ChampClass | null;

export interface AnalyzeGame { m: MatchDto; me: ParticipantDto }
export interface Bucket { label: string; games: number; wins: number }
export interface Finding { text: string; weight: number }
export interface ChampLine { name: string; games: number; wins: number; kda: number }

export interface Analysis {
  sample: number;
  wins: number;
  mainRole: string | null;
  avg: { k: number; d: number; a: number; kda: number; csPerMin: number; dmgPerMin: number; visionPerMin: number; kp: number | null; dmgShare: number; deathsInWins: number; deathsInLosses: number };
  /** Averages of (you - lane opponent), over games where one was found. */
  lane: { games: number; csPerMin: number; goldPerMin: number; dmgPerMin: number; visionPerMin: number; deaths: number; cs10: number | null };
  roles: Bucket[];
  champions: ChampLine[];
  length: Bucket[];
  strengths: Finding[];
  weaknesses: Finding[];
  /** Every comp bucket with enough games (sorted by how far it is from the overall winrate). */
  enemyComp: Bucket[];
  teamComp: Bucket[];
  laneVsClass: Bucket[];
  /** Enemy champions faced MIN_FACED+ times, worst record first. */
  toughest: Bucket[];
  /** True when class data was available for most picks. */
  hasClasses: boolean;
  /** True when physical / magic damage was available. */
  hasDamageTypes: boolean;
}

export const MIN_BUCKET = 5;
export const BUCKET_EDGE = 0.12;
export const MIN_FACED = 3;
export const MIN_CHAMP = 4;

const ROLE_NAME: Record<string, string> = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'Bot', UTILITY: 'Support' };
export const roleLabel = (r: string) => ROLE_NAME[r] ?? r;
const plural = (c: string) => (c === 'Assassin' ? 'Assassins' : `${c}s`);

export const wr = (b: { games: number; wins: number }) => (b.games ? b.wins / b.games : 0);
export const pct = (x: number) => `${Math.round(x * 100)}%`;
export const rec = (b: { games: number; wins: number }) => `${b.wins}W ${b.games - b.wins}L (${pct(wr(b))})`;
const fx = (x: number, d = 1) => (x >= 0 ? '+' : '') + x.toFixed(d);
const mean = (xs: number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : 0);

/** Physical share of a team's champion damage, or null when Riot didn't send the split. */
export function physicalShare(ps: ParticipantDto[]): number | null {
  let phys = 0, magic = 0;
  for (const p of ps) {
    if (p.physicalDamageDealtToChampions === undefined || p.magicDamageDealtToChampions === undefined) return null;
    phys += p.physicalDamageDealtToChampions;
    magic += p.magicDamageDealtToChampions;
  }
  return phys + magic > 0 ? phys / (phys + magic) : null;
}
/** AD-heavy / AP-heavy / mixed from the physical share. */
export const damageProfile = (share: number | null): 'AD-heavy' | 'AP-heavy' | 'mixed' | null =>
  share === null ? null : share >= 0.7 ? 'AD-heavy' : share <= 0.4 ? 'AP-heavy' : 'mixed';

/** Per-game facts used by the comp buckets and the AI notes. */
export interface GameFacts {
  win: boolean;
  minutes: number;
  role: string;
  champion: string;
  laneOpp: ParticipantDto | null;
  allies: ParticipantDto[]; // your team, you included
  enemies: ParticipantDto[];
  allyClasses: Record<ChampClass, number>;
  enemyClasses: Record<ChampClass, number>;
  allyDamage: ReturnType<typeof damageProfile>;
  enemyDamage: ReturnType<typeof damageProfile>;
}

const zeroClasses = () => Object.fromEntries(CLASSES.map((c) => [c, 0])) as Record<ChampClass, number>;

export function gameFacts(g: AnalyzeGame, classOf: ClassOf): GameFacts {
  const ps = g.m.info.participants;
  const allies = ps.filter((p) => p.teamId === g.me.teamId);
  const enemies = ps.filter((p) => p.teamId !== g.me.teamId);
  const count = (team: ParticipantDto[]) => {
    const c = zeroClasses();
    for (const p of team) {
      const k = classOf(p.championId);
      if (k) c[k]++;
    }
    return c;
  };
  return {
    win: g.me.win,
    minutes: Math.max(1, g.m.info.gameDuration / 60),
    role: g.me.teamPosition,
    champion: g.me.championName,
    laneOpp: g.me.teamPosition ? enemies.find((p) => p.teamPosition === g.me.teamPosition) ?? null : null,
    allies,
    enemies,
    allyClasses: count(allies),
    enemyClasses: count(enemies),
    allyDamage: damageProfile(physicalShare(allies)),
    enemyDamage: damageProfile(physicalShare(enemies)),
  };
}

function bucketOf(label: string, facts: GameFacts[], pred: (f: GameFacts) => boolean): Bucket {
  const gs = facts.filter(pred);
  return { label, games: gs.length, wins: gs.filter((f) => f.win).length };
}

/** Buckets with enough games, furthest from the overall winrate first (sample-size weighted). */
export function notable(buckets: Bucket[], overall: number, minGames = MIN_BUCKET): Bucket[] {
  return buckets
    .filter((b) => b.games >= minGames)
    .sort((a, b) => Math.abs(wr(b) - overall) * Math.sqrt(b.games) - Math.abs(wr(a) - overall) * Math.sqrt(a.games));
}
/** Only the buckets that stand out (BUCKET_EDGE+ from the overall winrate). */
export const standout = (buckets: Bucket[], overall: number) => buckets.filter((b) => Math.abs(wr(b) - overall) >= BUCKET_EDGE);

export function analyze(games: AnalyzeGame[], classOf: ClassOf): Analysis {
  const n = games.length;
  const facts = games.map((g) => gameFacts(g, classOf));
  const wins = games.filter((g) => g.me.win).length;
  const overall = n ? wins / n : 0;
  const mins = (g: AnalyzeGame) => Math.max(1, g.m.info.gameDuration / 60);
  const cs = (p: ParticipantDto) => p.totalMinionsKilled + p.neutralMinionsKilled;
  const teamOf = (g: AnalyzeGame) => g.m.info.participants.filter((p) => p.teamId === g.me.teamId);

  // ---- averages ----
  const k = mean(games.map((g) => g.me.kills)), d = mean(games.map((g) => g.me.deaths)), a = mean(games.map((g) => g.me.assists));
  const kps = games.map((g) => {
    if (typeof g.me.challenges?.killParticipation === 'number') return g.me.challenges.killParticipation;
    const tk = teamOf(g).reduce((s, p) => s + p.kills, 0);
    return tk ? (g.me.kills + g.me.assists) / tk : null;
  }).filter((v): v is number => v !== null);
  const dmgShares = games.map((g) => g.me.totalDamageDealtToChampions / Math.max(1, teamOf(g).reduce((s, p) => s + p.totalDamageDealtToChampions, 0)));
  const avg = {
    k, d, a,
    kda: d ? (k + a) / d : k + a,
    csPerMin: mean(games.map((g) => cs(g.me) / mins(g))),
    dmgPerMin: mean(games.map((g) => g.me.totalDamageDealtToChampions / mins(g))),
    visionPerMin: mean(games.map((g) => g.me.visionScore / mins(g))),
    kp: kps.length ? mean(kps) : null,
    dmgShare: mean(dmgShares),
    deathsInWins: mean(games.filter((g) => g.me.win).map((g) => g.me.deaths)),
    deathsInLosses: mean(games.filter((g) => !g.me.win).map((g) => g.me.deaths)),
  };

  // ---- lane opponent diffs ----
  const laned = games.map((g, i) => ({ g, o: facts[i]!.laneOpp })).filter((x): x is { g: AnalyzeGame; o: ParticipantDto } => !!x.o);
  const cs10 = laned.filter((x) => typeof x.g.me.challenges?.laneMinionsFirst10Minutes === 'number' && typeof x.o.challenges?.laneMinionsFirst10Minutes === 'number');
  const lane = {
    games: laned.length,
    csPerMin: mean(laned.map(({ g, o }) => (cs(g.me) - cs(o)) / mins(g))),
    goldPerMin: mean(laned.map(({ g, o }) => (g.me.goldEarned - o.goldEarned) / mins(g))),
    dmgPerMin: mean(laned.map(({ g, o }) => (g.me.totalDamageDealtToChampions - o.totalDamageDealtToChampions) / mins(g))),
    visionPerMin: mean(laned.map(({ g, o }) => (g.me.visionScore - o.visionScore) / mins(g))),
    deaths: mean(laned.map(({ g, o }) => g.me.deaths - o.deaths)),
    cs10: cs10.length >= n / 2 ? mean(cs10.map(({ g, o }) => g.me.challenges!.laneMinionsFirst10Minutes! - o.challenges!.laneMinionsFirst10Minutes!)) : null,
  };

  // ---- roles, champions, game length ----
  const roleCounts = new Map<string, Bucket>();
  for (const f of facts) {
    if (!f.role) continue;
    const b = roleCounts.get(f.role) ?? { label: roleLabel(f.role), games: 0, wins: 0 };
    b.games++;
    if (f.win) b.wins++;
    roleCounts.set(f.role, b);
  }
  const roleList = [...roleCounts.entries()].sort((x, y) => y[1].games - x[1].games);
  const mainRole = roleList[0]?.[0] ?? null;

  const champMap = new Map<string, { games: number; wins: number; k: number; d: number; a: number }>();
  for (const g of games) {
    const c = champMap.get(g.me.championName) ?? { games: 0, wins: 0, k: 0, d: 0, a: 0 };
    c.games++;
    if (g.me.win) c.wins++;
    c.k += g.me.kills; c.d += g.me.deaths; c.a += g.me.assists;
    champMap.set(g.me.championName, c);
  }
  const champions: ChampLine[] = [...champMap.entries()]
    .map(([name, c]) => ({ name, games: c.games, wins: c.wins, kda: c.d ? (c.k + c.a) / c.d : c.k + c.a }))
    .sort((x, y) => y.games - x.games || y.wins - x.wins);

  const length = [
    bucketOf('Under 25 min', facts, (f) => f.minutes < 25),
    bucketOf('25–32 min', facts, (f) => f.minutes >= 25 && f.minutes < 32),
    bucketOf('32+ min', facts, (f) => f.minutes >= 32),
  ];

  // ---- compositions ----
  const known = facts.reduce((s, f) => s + Object.values(f.enemyClasses).reduce((x, y) => x + y, 0), 0);
  const hasClasses = n > 0 && known >= n * 5 * 0.6;
  const hasDamageTypes = facts.some((f) => f.enemyDamage !== null);

  const enemyBuckets: Bucket[] = [];
  const teamBuckets: Bucket[] = [];
  const laneBuckets: Bucket[] = [];
  if (hasClasses) {
    for (const c of CLASSES) {
      enemyBuckets.push(bucketOf(`Enemy has 2+ ${plural(c)}`, facts, (f) => f.enemyClasses[c] >= 2));
      teamBuckets.push(bucketOf(`Your team has 2+ ${plural(c)}`, facts, (f) => f.allyClasses[c] >= 2));
      laneBuckets.push(bucketOf(`Lane vs ${plural(c)}`, facts, (f) => !!f.laneOpp && classOf(f.laneOpp.championId) === c));
    }
    enemyBuckets.push(bucketOf('Enemy has no Tank', facts, (f) => f.enemyClasses.Tank === 0));
    teamBuckets.push(bucketOf('Your team has no Tank', facts, (f) => f.allyClasses.Tank === 0));
    // squishy = Assassin / Mage / Marksman
    const squishy = (r: Record<ChampClass, number>) => r.Assassin + r.Mage + r.Marksman;
    enemyBuckets.push(bucketOf('Enemy has 4+ squishies', facts, (f) => squishy(f.enemyClasses) >= 4));
    teamBuckets.push(bucketOf('Your team has 4+ squishies', facts, (f) => squishy(f.allyClasses) >= 4));
  }
  if (hasDamageTypes) {
    for (const prof of ['AD-heavy', 'AP-heavy', 'mixed'] as const) {
      enemyBuckets.push(bucketOf(`Enemy damage ${prof}`, facts, (f) => f.enemyDamage === prof));
      teamBuckets.push(bucketOf(`Your team's damage ${prof}`, facts, (f) => f.allyDamage === prof));
    }
  }

  // ---- toughest enemy champions ----
  const faced = new Map<string, Bucket>();
  for (const f of facts) {
    for (const e of f.enemies) {
      const b = faced.get(e.championName) ?? { label: e.championName, games: 0, wins: 0 };
      b.games++;
      if (f.win) b.wins++;
      faced.set(e.championName, b);
    }
  }
  const toughest = [...faced.values()].filter((b) => b.games >= MIN_FACED && wr(b) < overall).sort((x, y) => wr(x) - wr(y) || y.games - x.games);

  const enemyComp = notable(enemyBuckets, overall);
  const teamComp = notable(teamBuckets, overall);
  const laneVsClass = notable(laneBuckets, overall, MIN_FACED);

  const strengths: Finding[] = [];
  const weaknesses: Finding[] = [];
  const add = (good: boolean, text: string, weight: number) => (good ? strengths : weaknesses).push({ text, weight });

  const support = mainRole === 'UTILITY';
  const carry = mainRole === 'TOP' || mainRole === 'MIDDLE' || mainRole === 'BOTTOM';
  if (lane.games >= MIN_BUCKET) {
    if (!support && Math.abs(lane.csPerMin) >= 0.6) add(lane.csPerMin > 0, `${lane.csPerMin > 0 ? 'Out-farm' : 'Get out-farmed by'} your lane opponent: **${fx(lane.csPerMin)} CS/min**`, Math.abs(lane.csPerMin) / 0.6);
    if (lane.cs10 !== null && !support && Math.abs(lane.cs10) >= 6) add(lane.cs10 > 0, `Laning phase: **${fx(lane.cs10, 0)} CS at 10 min** vs your opponent`, Math.abs(lane.cs10) / 6);
    if (Math.abs(lane.goldPerMin) >= 25) add(lane.goldPerMin > 0, `${lane.goldPerMin > 0 ? 'Out-earn' : 'Fall behind'} your lane opponent: **${fx(lane.goldPerMin, 0)} gold/min**`, Math.abs(lane.goldPerMin) / 25);
    if (Math.abs(lane.deaths) >= 1) add(lane.deaths < 0, lane.deaths < 0 ? `Die less than your lane opponent: **${fx(lane.deaths)} deaths/game**` : `Die more than your lane opponent: **${fx(lane.deaths)} deaths/game**`, Math.abs(lane.deaths));
    const visionRef = avg.visionPerMin - lane.visionPerMin;
    if (visionRef > 0 && Math.abs(lane.visionPerMin) / visionRef >= 0.2) add(lane.visionPerMin > 0, `Vision ${lane.visionPerMin > 0 ? 'above' : 'below'} your lane opponent: **${fx(lane.visionPerMin, 2)} vision/min**`, Math.abs(lane.visionPerMin) / visionRef / 0.2);
    const dmgRef = avg.dmgPerMin - lane.dmgPerMin;
    if (!support && dmgRef > 0 && Math.abs(lane.dmgPerMin) / dmgRef >= 0.15) add(lane.dmgPerMin > 0, `${lane.dmgPerMin > 0 ? 'More' : 'Less'} champion damage than your lane opponent: **${fx(lane.dmgPerMin, 0)}/min**`, Math.abs(lane.dmgPerMin) / dmgRef / 0.15);
  }
  if (avg.kp !== null) {
    const hi = support || mainRole === 'JUNGLE' ? 0.65 : 0.6, lo = support || mainRole === 'JUNGLE' ? 0.5 : 0.42;
    if (avg.kp >= hi) add(true, `High kill participation: **${pct(avg.kp)}**`, (avg.kp - hi) / 0.05 + 1);
    if (avg.kp <= lo) add(false, `Low kill participation: **${pct(avg.kp)}**, often away from fights`, (lo - avg.kp) / 0.05 + 1);
  }
  if (carry) {
    if (avg.dmgShare >= 0.28) add(true, `Carry your team's damage: **${pct(avg.dmgShare)}** of it`, (avg.dmgShare - 0.28) / 0.03 + 1);
    if (avg.dmgShare <= 0.19) add(false, `Low share of your team's damage: **${pct(avg.dmgShare)}**`, (0.19 - avg.dmgShare) / 0.03 + 1);
  }
  const winsN = wins, lossN = n - wins;
  if (winsN >= 3 && lossN >= 3 && avg.deathsInLosses - avg.deathsInWins >= 3 && avg.deathsInLosses >= 6) {
    add(false, `Losses come with deaths: **${avg.deathsInLosses.toFixed(1)}** per loss vs **${avg.deathsInWins.toFixed(1)}** per win`, (avg.deathsInLosses - avg.deathsInWins) / 3);
  }
  const short = length[0]!, long = length[2]!;
  if (short.games >= MIN_BUCKET && long.games >= MIN_BUCKET && Math.abs(wr(long) - wr(short)) >= 0.15) {
    const lateBetter = wr(long) > wr(short);
    add(lateBetter, `${lateBetter ? 'Strong late game' : 'Fade in long games'}: **${pct(wr(long))}** in 32+ min games vs **${pct(wr(short))}** under 25`, Math.abs(wr(long) - wr(short)) / 0.15);
  }
  const solo = games.map((g) => g.me.challenges?.soloKills).filter((v): v is number => typeof v === 'number');
  if (solo.length >= n / 2 && mean(solo) >= 1 && !support) add(true, `Win fights alone: **${mean(solo).toFixed(1)} solo kills/game**`, mean(solo));

  // champion pool
  const best = champions.filter((c) => c.games >= MIN_CHAMP && wr(c) >= Math.max(0.6, overall + 0.1)).sort((x, y) => wr(y) - wr(x));
  const worst = champions.filter((c) => c.games >= MIN_CHAMP && wr(c) <= Math.min(0.4, overall - 0.1)).sort((x, y) => wr(x) - wr(y));
  if (best[0]) add(true, `**${best[0].name}** is your best pick: ${rec(best[0])}`, (wr(best[0]) - overall) / 0.1 + best[0].games / 10);
  if (worst[0]) add(false, `**${worst[0].name}** is losing you games: ${rec(worst[0])}`, (overall - wr(worst[0])) / 0.1 + worst[0].games / 10);
  const top3 = champions.slice(0, 3).reduce((s, c) => s + c.games, 0);
  if (n >= 20 && top3 / n < 0.4) add(false, `Wide champion pool: **${champions.length}** champions, top 3 are only ${pct(top3 / n)} of games`, 1);
  if (n >= 20 && champions[0] && champions[0].games / n >= 0.5 && wr(champions[0]) >= overall) add(true, `Mastery on **${champions[0].name}**: ${pct(champions[0].games / n)} of your games`, 1);

  // off-role
  const main = roleCounts.get(mainRole ?? '');
  const off = main ? { games: n - main.games, wins: wins - main.wins } : null;
  if (main && off && off.games >= MIN_BUCKET && wr(main) - wr(off) >= 0.15) add(false, `Off-role games hurt: **${pct(wr(off))}** off-role vs **${pct(wr(main))}** on ${roleLabel(mainRole!)}`, (wr(main) - wr(off)) / 0.15);

  strengths.sort((x, y) => y.weight - x.weight);
  weaknesses.sort((x, y) => y.weight - x.weight);

  return {
    sample: n, wins, mainRole, avg, lane,
    roles: roleList.map(([, b]) => b),
    champions, length, strengths, weaknesses,
    enemyComp, teamComp, laneVsClass, toughest,
    hasClasses, hasDamageTypes,
  };
}

/** One short line per game for the AI notes: result, pick, KDA, lane opponent, both comps. */
export function gameLine(g: AnalyzeGame, classOf: ClassOf): string {
  const f = gameFacts(g, classOf);
  const c = (p: ParticipantDto) => `${p.championName}${classOf(p.championId) ? `(${classOf(p.championId)})` : ''}`;
  const cs = (g.me.totalMinionsKilled + g.me.neutralMinionsKilled) / f.minutes;
  return [
    `${f.win ? 'W' : 'L'} ${Math.round(f.minutes)}m ${roleLabel(f.role) || '?'} ${g.me.championName} ${g.me.kills}/${g.me.deaths}/${g.me.assists} ${cs.toFixed(1)}cs/m`,
    f.laneOpp ? `vs ${c(f.laneOpp)} ${f.laneOpp.kills}/${f.laneOpp.deaths}/${f.laneOpp.assists}` : 'no lane opp',
    `team: ${f.allies.filter((p) => p !== g.me).map(c).join(', ')}${f.allyDamage ? ` [${f.allyDamage}]` : ''}`,
    `enemy: ${f.enemies.map(c).join(', ')}${f.enemyDamage ? ` [${f.enemyDamage}]` : ''}`,
  ].join(' | ');
}
