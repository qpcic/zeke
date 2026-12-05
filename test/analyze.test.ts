import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyze, damageProfile, gameLine, physicalShare, standout, type ChampClass, type ClassOf } from '../src/core/analyze.ts';
import { CoachBudget, coachPrompt, type Coach, type CoachInput } from '../src/core/coach.ts';
import { buildAnalyzeEmbed } from '../src/render/analyzeEmbed.ts';
import { validateEmbed } from '../src/render/embed.ts';
import { parsePrefix } from '../src/discord/prefix.ts';
import { runCommand } from '../src/discord/actions.ts';
import { bootstrap } from '../src/bootstrap.ts';
import { MockRiot, mockChampionId, mulberry32 } from '../src/dev/mockRiot.ts';
import { FakeAssets } from '../src/dev/fakeAssets.ts';
import type { StaticData } from '../src/assets/ddragon.ts';
import type { MatchDto, ParticipantDto } from '../src/riot/types.ts';
import { CaptureSink } from './helpers.ts';

// ---- hand-built games ----

const CLASS: Record<string, ChampClass> = {
  Veigar: 'Mage', Syndra: 'Mage', Talon: 'Assassin', LeBlanc: 'Assassin', Xerath: 'Mage',
  Malphite: 'Tank', Leona: 'Tank', Vi: 'Fighter', Jinx: 'Marksman', Garen: 'Fighter',
  Zed: 'Assassin', Kayn: 'Assassin', Caitlyn: 'Marksman', Lux: 'Mage', Darius: 'Fighter', Ornn: 'Tank',
};
const ids = Object.keys(CLASS);
const idOf = (n: string) => ids.indexOf(n) + 1;
const classOf: ClassOf = (id) => CLASS[ids[id - 1]!] ?? null;
const ROLES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

function p(o: Partial<ParticipantDto> & { championName: string; teamId: 100 | 200; teamPosition: string; win: boolean }): ParticipantDto {
  return {
    puuid: o.puuid ?? `${o.teamId}-${o.teamPosition}`,
    championId: idOf(o.championName), champLevel: 16, individualPosition: o.teamPosition,
    kills: 5, deaths: 5, assists: 5, totalMinionsKilled: 180, neutralMinionsKilled: 0, goldEarned: 11000,
    totalDamageDealtToChampions: 20000, physicalDamageDealtToChampions: 10000, magicDamageDealtToChampions: 10000,
    visionScore: 20, item0: 0, item1: 0, item2: 0, item3: 0, item4: 0, item5: 0, item6: 0, summoner1Id: 4, summoner2Id: 14,
    gameEndedInEarlySurrender: false, gameEndedInSurrender: false, pentaKills: 0, quadraKills: 0, tripleKills: 0, doubleKills: 0,
    ...o,
  };
}

let seq = 0;
/** One game: me on mid (team 100). `enemy` / `allies` are the other champions (TOP, JG, MID, BOT, SUP; mine is skipped). */
function game(o: { me: string; win: boolean; enemy: string[]; allies?: string[]; minutes?: number; myStats?: Partial<ParticipantDto>; enemyPhys?: number }): { m: MatchDto; me: ParticipantDto } {
  const allies = o.allies ?? ['Garen', 'Vi', o.me, 'Jinx', 'Leona'];
  const ps: ParticipantDto[] = [];
  allies.forEach((c, i) => ps.push(p({ championName: c, teamId: 100, teamPosition: ROLES[i]!, win: o.win, ...(i === 2 ? { puuid: 'ME', championName: o.me, ...o.myStats } : {}) })));
  o.enemy.forEach((c, i) => ps.push(p({
    championName: c, teamId: 200, teamPosition: ROLES[i]!, win: !o.win,
    ...(o.enemyPhys !== undefined ? { physicalDamageDealtToChampions: 20000 * o.enemyPhys, magicDamageDealtToChampions: 20000 * (1 - o.enemyPhys) } : {}),
  })));
  const m: MatchDto = {
    metadata: { matchId: `T_${++seq}`, participants: ps.map((x) => x.puuid) },
    info: {
      gameCreation: seq * 1e6, gameStartTimestamp: seq * 1e6, gameDuration: (o.minutes ?? 28) * 60, gameMode: 'CLASSIC', gameVersion: '15.1.1',
      queueId: 420, platformId: 'EUW1', participants: ps, teams: [{ teamId: 100, win: o.win }, { teamId: 200, win: !o.win }],
    },
  };
  return { m, me: ps.find((x) => x.puuid === 'ME')! };
}

test('damage profile from the physical / magic split', () => {
  assert.equal(damageProfile(physicalShare([p({ championName: 'Jinx', teamId: 100, teamPosition: 'BOTTOM', win: true, physicalDamageDealtToChampions: 9000, magicDamageDealtToChampions: 1000 })])), 'AD-heavy');
  assert.equal(damageProfile(0.3), 'AP-heavy');
  assert.equal(damageProfile(0.55), 'mixed');
  assert.equal(physicalShare([p({ championName: 'Jinx', teamId: 100, teamPosition: 'BOTTOM', win: true, physicalDamageDealtToChampions: undefined })]), null);
});

test('analyze: lane diffs, champion pool and comp buckets', () => {
  const games = [
    // Veigar: farms well, beats tanky / melee teams, loses to assassins
    ...Array.from({ length: 8 }, (_, i) => game({ me: 'Veigar', win: i < 7, enemy: ['Darius', 'Vi', 'Syndra', 'Caitlyn', 'Ornn'], myStats: { totalMinionsKilled: 230, deaths: 3 } })),
    ...Array.from({ length: 7 }, (_, i) => game({ me: 'Veigar', win: i < 1, enemy: ['Garen', 'Kayn', 'Talon', 'Jinx', 'Leona'], myStats: { totalMinionsKilled: 200, deaths: 9 }, enemyPhys: 0.85 })),
    // Syndra: short sample
    ...Array.from({ length: 5 }, (_, i) => game({ me: 'Syndra', win: i < 2, enemy: ['Malphite', 'Zed', 'LeBlanc', 'Caitlyn', 'Lux'], myStats: { totalMinionsKilled: 210 } })),
  ];
  const a = analyze(games, classOf);
  assert.equal(a.sample, 20);
  assert.equal(a.wins, 10);
  assert.equal(a.mainRole, 'MIDDLE');
  assert.equal(a.lane.games, 20);
  assert.ok(a.lane.csPerMin > 0.6, 'mid opponents farm 180, me 200-230');
  assert.ok(a.strengths.some((f) => /Out-farm/.test(f.text)), a.strengths.map((f) => f.text).join(' | '));
  assert.ok(a.weaknesses.some((f) => /Losses come with deaths/.test(f.text)), a.weaknesses.map((f) => f.text).join(' | '));
  assert.deepEqual(a.champions.map((c) => [c.name, c.games, c.wins]), [['Veigar', 15, 8], ['Syndra', 5, 2]]);
  assert.ok(a.hasClasses && a.hasDamageTypes);

  // assassin-heavy enemy comps (Kayn + Talon, Zed + LeBlanc) are the losing ones
  const sa = standout(a.enemyComp, 0.5);
  const assassins = sa.find((b) => b.label === 'Enemy has 2+ Assassins')!;
  assert.deepEqual([assassins.games, assassins.wins], [12, 3]);
  const ad = a.enemyComp.find((b) => b.label === 'Enemy damage AD-heavy')!;
  assert.deepEqual([ad.games, ad.wins], [7, 1]);
  assert.ok(a.laneVsClass.some((b) => b.label === 'Lane vs Assassins' && b.games === 12 && b.wins === 3));
  assert.ok(a.toughest.some((b) => b.label === 'Talon'));

  const line = gameLine(games[8]!, classOf);
  assert.match(line, /^W 28m Mid Veigar 5\/9\/5 7\.1cs\/m \| vs Talon\(Assassin\)/);
  assert.match(line, /enemy: Garen\(Fighter\), Kayn\(Assassin\), Talon\(Assassin\), Jinx\(Marksman\), Leona\(Tank\) \[AD-heavy\]/);

  const embed = buildAnalyzeEmbed({ player: 'Me#EUW', queue: 'Solo/Duo', analysis: a, notes: 'x'.repeat(3000), notesNote: 'notes by Claude' });
  assert.deepEqual(validateEmbed(embed), []);
  assert.match(embed.fields!.find((f) => f.name.includes('Enemy comps'))!.value, /🔴 Enemy has 2\+ Assassins: 3W 9L/);

  const prompt = coachPrompt({ player: 'Me#EUW', queue: 'Solo/Duo', analysis: a, games: games.map((g) => gameLine(g, classOf)) });
  assert.match(prompt, /"enemyComps":\[/);
  assert.equal(prompt.split('\n').filter((l) => /^[WL] \d+m/.test(l)).length, 20);
});

test('analyze: without class data the comp sections say so instead of guessing', () => {
  const games = Array.from({ length: 6 }, (_, i) => game({ me: 'Veigar', win: i % 2 === 0, enemy: ['Darius', 'Vi', 'Syndra', 'Caitlyn', 'Ornn'] }));
  for (const g of games) for (const x of g.m.info.participants) { delete x.physicalDamageDealtToChampions; delete x.magicDamageDealtToChampions; }
  const a = analyze(games, () => null);
  assert.equal(a.hasClasses, false);
  assert.equal(a.hasDamageTypes, false);
  const e = buildAnalyzeEmbed({ player: 'Me#EUW', queue: 'Solo/Duo', analysis: a, notes: null });
  assert.match(e.fields!.find((f) => f.name.includes('Enemy comps'))!.value, /No champion class data/);
});

test('coach budget: daily cap and cache', () => {
  let t = Date.UTC(2026, 11, 5, 10);
  const b = new CoachBudget(2, () => t);
  assert.equal(b.take(), true);
  assert.equal(b.take(), true);
  assert.equal(b.take(), false);
  b.store('k', 'notes');
  assert.equal(b.cached('k'), 'notes');
  t += 24 * 3_600_000;
  assert.equal(b.take(), true, 'resets the next UTC day');
});

test('$analyze parses a mention, a Riot ID and a queue', () => {
  const ctx = { callerId: 'u1', guildId: 'g1', canManageGuild: false };
  const a = parsePrefix('$analyze <@42>', '$', { ...ctx, mentionedUserId: '42' })!;
  assert.deepEqual([a.name, a.targetUserId, a.queue], ['analyze', '42', undefined]);
  const b = parsePrefix('$an ferks kitten#retro eune flex', '$', ctx)!;
  assert.deepEqual([b.name, b.riotId, b.region, b.queue], ['analyze', 'ferks kitten#retro', 'eune', 440]);
});

// ---- end to end through the mock Riot API ----

class TaggedAssets extends FakeAssets {
  private readonly tagged: StaticData;
  constructor(names: Record<string, ChampClass>) {
    super();
    const champions = new Map(Object.entries(names).map(([n, c]) => [mockChampionId(n), { id: n, key: mockChampionId(n), name: n, image: `${n}.png`, tags: [c] }]));
    this.tagged = { version: '0.0.1', champions, championsById: new Map(), spells: new Map(), perks: new Map() };
  }
  override async staticData() { return this.tagged; }
}

test('$analyze end to end: last 50 Solo/Duo games, AI notes once per set of games', async () => {
  let t = Date.UTC(2026, 10, 10, 12);
  const clock = { now: () => t, advance: (ms: number) => { t += ms; } };
  const mock = new MockRiot(clock, mulberry32(7));
  const app = bootstrap({
    dbPath: ':memory:', now: clock.now, sink: new CaptureSink(),
    assets: new TaggedAssets({ Ahri: 'Mage', LeeSin: 'Fighter', Jinx: 'Marksman', Thresh: 'Support', Darius: 'Fighter', Lux: 'Mage', Yasuo: 'Fighter', Kaisa: 'Marksman', Nautilus: 'Tank', Viego: 'Assassin', Orianna: 'Mage', Ezreal: 'Marksman', Leona: 'Tank', Garen: 'Fighter', Sylas: 'Mage', Vi: 'Fighter', Caitlyn: 'Marksman', Lulu: 'Support', Aatrox: 'Fighter', Syndra: 'Mage' }),
    riot: { apiKey: 'test', fetch: mock.fetch, baseUrl: (h) => `http://mock/${h}` },
  });
  const me = mock.addAccount('Mid Main', 'EUW', 'EUW1', [{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'II', lp: 40, wins: 60, losses: 55 }]);
  await app.service.linkUser('u1', 'EUW', 'Mid Main#EUW');
  for (let i = 0; i < 30; i++) {
    clock.advance(40 * 60_000);
    mock.play({ players: [{ puuid: me.puuid, team: 100, champion: i % 3 ? 'Ahri' : 'Syndra', role: 'MIDDLE' }], winner: i % 5 < 3 ? 100 : 200 });
  }
  clock.advance(40 * 60_000);
  mock.play({ players: [{ puuid: me.puuid, team: 100, champion: 'Ahri', role: 'MIDDLE' }], winner: 100, queueId: 440 }); // Flex: not counted

  const calls: CoachInput[] = [];
  const coach: Coach = { async notes(i) { calls.push(i); return '**Strengths**\n- farms well'; } };
  app.service.coach = coach;

  const req = parsePrefix('$analyze', '$', { callerId: 'u1', guildId: 'g1', canManageGuild: false })!;
  const r = await runCommand(app.service, req);
  assert.deepEqual(validateEmbed(r.embed), []);
  assert.equal(r.embed.title, 'Analysis · Mid Main#EUW');
  assert.match(r.embed.description!, /\*\*30 games\*\* · 18W 12L/);
  assert.match(r.embed.description!, /farms well/);
  assert.match(r.embed.footer!.text, /Solo\/Duo · last 30 games/);
  assert.match(r.embed.fields!.find((f) => f.name.includes('Champion pool'))!.value, /\*\*Ahri\*\* · 20 games/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.games.length, 30);
  assert.match(calls[0]!.games[0]!, /Mid (Ahri|Syndra)/);

  // same games again: cached notes, no new AI call
  await runCommand(app.service, req);
  assert.equal(calls.length, 1);

  // a new game: new notes
  clock.advance(40 * 60_000);
  mock.play({ players: [{ puuid: me.puuid, team: 100, champion: 'Ahri', role: 'MIDDLE' }], winner: 100 });
  await runCommand(app.service, req);
  assert.equal(calls.length, 2);

  // no coach: stats only
  app.service.coach = null;
  const plain = await runCommand(app.service, req);
  assert.doesNotMatch(plain.embed.description!, /farms well/);
});

test('$analyze needs a few games', async () => {
  let t = Date.UTC(2026, 10, 10, 12);
  const clock = { now: () => t, advance: (ms: number) => { t += ms; } };
  const mock = new MockRiot(clock, mulberry32(1));
  const app = bootstrap({ dbPath: ':memory:', now: clock.now, sink: new CaptureSink(), assets: new FakeAssets(), riot: { apiKey: 'test', fetch: mock.fetch, baseUrl: (h) => `http://mock/${h}` } });
  mock.addAccount('New Guy', 'EUW', 'EUW1');
  await app.service.linkUser('u1', 'EUW', 'New Guy#EUW');
  const req = parsePrefix('$analyze', '$', { callerId: 'u1', guildId: 'g1', canManageGuild: false })!;
  await assert.rejects(runCommand(app.service, req), /only 0 recent Solo\/Duo games/);
});
