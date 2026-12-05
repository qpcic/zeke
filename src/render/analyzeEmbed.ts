import { pct, rec, standout, wr, type Analysis, type Bucket } from '../core/analyze.ts';
import { COLORS, embedSize, type Embed } from './embed.ts';

const line = (b: Bucket, overall: number) => {
  const diff = wr(b) - overall;
  return `${diff >= 0 ? '🟢' : '🔴'} ${b.label}: ${rec(b)}`;
};
const field = (name: string, rows: string[], empty: string) => ({ name, value: (rows.length ? rows : [empty]).join('\n').slice(0, 1024), inline: false });

export function buildAnalyzeEmbed(o: { player: string; queue: string; analysis: Analysis; notes: string | null; notesNote?: string; fetched?: number }): Embed {
  const a = o.analysis;
  const overall = a.sample ? a.wins / a.sample : 0;
  const avg = a.avg;
  const head = [
    `**${a.sample} games** · ${rec({ games: a.sample, wins: a.wins })} · ${avg.k.toFixed(1)}/${avg.d.toFixed(1)}/${avg.a.toFixed(1)} (**${avg.kda.toFixed(2)}** KDA)`,
    `${avg.csPerMin.toFixed(1)} CS/min · ${Math.round(avg.dmgPerMin)} dmg/min · ${avg.visionPerMin.toFixed(2)} vision/min${avg.kp !== null ? ` · ${pct(avg.kp)} KP` : ''}`,
    a.roles.length ? `Roles: ${a.roles.slice(0, 3).map((r) => `${r.label} ${r.games} (${pct(wr(r))})`).join(' · ')}` : '',
  ].filter(Boolean).join('\n');

  const enemy = standout(a.enemyComp, overall).slice(0, 5).map((b) => line(b, overall));
  const team = standout(a.teamComp, overall).slice(0, 4).map((b) => line(b, overall));
  const lane = [
    ...standout(a.laneVsClass, overall).slice(0, 3).map((b) => line(b, overall)),
    ...(a.toughest.length ? [`Toughest enemies: ${a.toughest.slice(0, 4).map((b) => `**${b.label}** ${b.wins}W ${b.games - b.wins}L`).join(' · ')}`] : []),
  ];
  const noComp = a.hasClasses || a.hasDamageTypes ? 'Nothing stands out: your winrate is about the same against every comp.' : 'No champion class data available right now.';

  const embed: Embed = {
    title: `Analysis · ${o.player}`,
    color: COLORS.info,
    description: [head, o.notes ? `\n${o.notes}` : ''].join('\n').trim(),
    fields: [
      field('💪 Strengths', a.strengths.slice(0, 4).map((f) => `• ${f.text}`), 'Nothing clearly above your lane opponents yet.'),
      field('⚠️ Weaknesses', a.weaknesses.slice(0, 4).map((f) => `• ${f.text}`), 'Nothing clearly below your lane opponents. Nice.'),
      field('🧙 Champion pool', a.champions.slice(0, 5).map((c) => `**${c.name}** · ${c.games} games · ${rec(c)} · ${c.kda.toFixed(2)} KDA`), 'No games.'),
      field('🛡️ Enemy comps', enemy, noComp),
      field('🤝 Your team comps', team, noComp),
      field('⚔️ Lane matchups', lane, 'No matchup stands out.'),
    ],
    footer: {
      text: [
        `${o.queue} · last ${a.sample} games`,
        a.lane.games ? `lane = same-position opponent (${a.lane.games} games)` : null,
        `comps need ${5}+ games`,
        o.notesNote ?? null,
        o.fetched && o.fetched >= 10 ? `fetched ${o.fetched} games from Riot, next time is faster` : null,
      ].filter(Boolean).join(' · '),
    },
  };
  // Stay inside Discord's 6000-character embed limit: AI notes are trimmed first.
  const over = embedSize(embed) - 5900;
  if (over > 0 && embed.description) embed.description = embed.description.slice(0, Math.max(head.length, embed.description.length - over - 1)).trimEnd() + '…';
  if ((embed.description?.length ?? 0) > 4096) embed.description = embed.description!.slice(0, 4095) + '…';
  return embed;
}
