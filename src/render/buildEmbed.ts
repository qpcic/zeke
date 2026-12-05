import type { BuildChamp, EnemyProfile, Kind, Swap } from '../core/build.ts';
import type { OpggBuild } from '../riot/opgg.ts';
import { parsePlatform, type Platform } from '../riot/regions.ts';
import { COLORS, type Embed } from './embed.ts';

/** customId of the $live Build button: "bld:<platform>:<puuid>" (puuids are 78 chars, under Discord's 100). */
export const BUILD_PREFIX = 'bld:';
export const buildId = (platform: Platform, puuid: string) => `${BUILD_PREFIX}${platform}:${puuid}`;
export function parseBuildId(id: string): { platform: Platform; puuid: string } | null {
  if (!id.startsWith(BUILD_PREFIX)) return null;
  const rest = id.slice(BUILD_PREFIX.length);
  const k = rest.indexOf(':');
  const platform = k > 0 ? parsePlatform(rest.slice(0, k)) : null;
  return platform && rest.slice(k + 1) ? { platform, puuid: rest.slice(k + 1) } : null;
}
export const buildButtonRow = (platform: Platform, puuid: string): object => ({
  type: 1,
  components: [{ type: 2, style: 1, label: 'Build vs this team', emoji: { name: '🛠️' }, custom_id: buildId(platform, puuid) }],
});

const ROLE: Record<string, string> = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'Bot', UTILITY: 'Support' };
const KIND: Record<Kind, string> = { ap: 'AP', ad: 'AD', tank: 'tank', enchanter: 'enchanter' };
const TIER: Record<string, string> = { gold_plus: 'Gold+', emerald_plus: 'Emerald+', diamond_plus: 'Diamond+', all: 'all ranks' };

export function buildLiveBuildEmbed(o: {
  player: string | null;
  champion: BuildChamp;
  role: string | null;
  kind: Kind;
  build: OpggBuild | null;
  profile: EnemyProfile;
  swaps: Swap[];
  laneOpponent: BuildChamp | null;
  itemName: (id: number) => string;
  tier: string | null;
  thumbnail?: string;
}): Embed {
  const b = o.build;
  const list = (ids: number[]) => ids.map(o.itemName).join(' → ');
  const core = b && (b.core.length || b.boots.length)
    ? [
        b.starter.length ? `**Start:** ${b.starter.map(o.itemName).join(' + ')}` : null,
        b.core.length ? `**Core:** ${list(b.core)}` : null,
        b.boots.length ? `**Boots:** ${o.itemName(b.boots[0]!)}` : null,
        b.extra.length ? `**Then:** ${b.extra.map(o.itemName).join(', ')}` : null,
        b.skills.length ? `**Skills:** ${b.skills.slice(0, 18).join(' ')}` : null,
      ].filter(Boolean).join('\n')
    : o.role
      ? "OP.GG didn't answer right now, so only the swaps for this game are below."
      : "Couldn't tell your role, so there's no usual build; the swaps below still apply.";

  const p = o.profile;
  const enemy = [
    p.ad.length ? `**AD:** ${p.ad.map((c) => c.name).join(', ')}` : null,
    p.ap.length ? `**AP:** ${p.ap.map((c) => c.name).join(', ')}` : null,
    p.tanks.length ? `**Tanks:** ${p.tanks.map((c) => c.name).join(', ')}` : null,
    p.healers.length ? `**Healing:** ${p.healers.map((c) => c.name).join(', ')}` : null,
    p.hardCc.length || p.suppress.length ? `**Hard CC:** ${[...p.suppress, ...p.hardCc].map((c) => c.name).filter((n, i, a) => a.indexOf(n) === i).join(', ')}` : null,
  ].filter(Boolean).join(' · ');

  const lane = o.laneOpponent
    ? `Lane vs **${o.laneOpponent.name}**${b?.vs ? `: ${Math.round(b.vs.winRate * 1000) / 10}% win rate on OP.GG (${b.vs.games.toLocaleString('en-US')} games)` : ''}`
    : null;

  return {
    title: `🛠️ ${o.champion.name}${o.role ? ` ${ROLE[o.role]}` : ''} · build vs this team`,
    color: COLORS.info,
    ...(o.thumbnail ? { thumbnail: { url: o.thumbnail } } : {}),
    description: [o.player ? `For **${o.player}** (${KIND[o.kind]} build)` : `${KIND[o.kind]} build`, lane].filter(Boolean).join('\n'),
    fields: [
      { name: `📦 Usual build${b && o.tier ? ` (OP.GG, ${TIER[o.tier] ?? o.tier})` : ''}`, value: core.slice(0, 1024), inline: false },
      {
        name: '🔁 Swaps for this game',
        value: (o.swaps.length ? o.swaps.slice(0, 6).map((s) => `• **${s.items}**\n  ↳ ${s.why}`) : ['Nothing special: the usual build is fine against this team.']).join('\n').slice(0, 1024),
        inline: false,
      },
      ...(enemy ? [{ name: '👀 Enemy team', value: enemy.slice(0, 1024), inline: false }] : []),
    ],
    footer: { text: 'Roles are guessed from champions and spells · only you can see this' },
  };
}
