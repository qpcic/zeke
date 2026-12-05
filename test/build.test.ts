import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeCompact, opggChampionKey, parseBuild, toolPayload, type OpggBuild, type OpggSource } from '../src/riot/opgg.ts';
import { damageOf, enemyProfile, kindOf, swaps, type BuildChamp } from '../src/core/build.ts';
import { buildId, parseBuildId } from '../src/render/buildEmbed.ts';
import { validateEmbed } from '../src/render/embed.ts';
import { runCommand } from '../src/discord/actions.ts';
import { bootstrap } from '../src/bootstrap.ts';
import { MockRiot, mulberry32 } from '../src/dev/mockRiot.ts';
import { FakeAssets } from '../src/dev/fakeAssets.ts';
import type { StaticData } from '../src/assets/ddragon.ts';
import { CaptureSink } from './helpers.ts';

const c = (id: string, ...tags: string[]): BuildChamp => ({ id, name: id, tags });

test('OP.GG champion keys', () => {
  assert.equal(opggChampionKey('Lee Sin'), 'LEE_SIN');
  assert.equal(opggChampionKey("Kai'Sa"), 'KAISA');
  assert.equal(opggChampionKey('Dr. Mundo'), 'DR_MUNDO');
  assert.equal(opggChampionKey('Nunu & Willump'), 'NUNU');
  assert.equal(opggChampionKey('Veigar'), 'VEIGAR');
});

test('OP.GG compact format decodes to objects', () => {
  const text = [
    'class Root: data',
    'class Data: summary,damage_type,core_items,boots,weak_counters',
    'class Summary: id,name',
    'class Build: ids,play,win',
    'class Counter: champion_id,my_win_rate,play',
    '',
    'Root(Data(Summary(45,"Veigar"),"AP",[Build([6655,3020,4645],900,480),Build([3089,4645,3157],1200,700)],[Build([3020],5000,2600)],[Counter(91,0.47,300)]))',
  ].join('\n');
  const tree = decodeCompact(text) as { data: { summary: { name: string }; damage_type: string } };
  assert.equal(tree.data.summary.name, 'Veigar');
  assert.equal(tree.data.damage_type, 'AP');
  assert.deepEqual(toolPayload({ content: [{ type: 'text', text }] }), tree);
  assert.deepEqual(toolPayload({ content: [{ type: 'text', text: '{"a":[1,2]}' }] }), { a: [1, 2] });

  const b = parseBuild(tree, 91);
  assert.equal(b.damageType, 'AP');
  assert.deepEqual(b.core, [3089, 4645, 3157], 'most played core');
  assert.deepEqual(b.boots, [3020]);
  assert.deepEqual(b.vs, { winRate: 0.47, games: 300 });
  assert.deepEqual(parseBuild(tree, 999).vs, null);
});

test('damage types and build kinds', () => {
  assert.equal(damageOf(c('Akali', 'Assassin')), 'AP');
  assert.equal(damageOf(c('Zed', 'Assassin')), 'AD');
  assert.equal(damageOf(c('Ezreal', 'Marksman', 'Mage')), 'AD');
  assert.equal(damageOf(c('Malphite', 'Tank', 'Fighter')), 'AP');
  assert.equal(damageOf(c('Ornn', 'Tank')), 'AP');
  assert.equal(damageOf(c('Poppy', 'Tank')), null);
  assert.equal(kindOf(c('Veigar', 'Mage'), null), 'ap');
  assert.equal(kindOf(c('Jinx', 'Marksman'), null), 'ad');
  assert.equal(kindOf(c('Leona', 'Tank', 'Support'), null), 'tank');
  assert.equal(kindOf(c('Lulu', 'Support', 'Mage'), null), 'enchanter');
  assert.equal(kindOf(c('Thresh', 'Support', 'Fighter'), null), 'tank');
  assert.equal(kindOf(c('Kayle', 'Fighter'), 'AP'), 'ap');
});

test('swaps react to the enemy team and say why', () => {
  const healers = enemyProfile([c('Aatrox', 'Fighter'), c('Soraka', 'Support', 'Mage'), c('Zed', 'Assassin'), c('Draven', 'Marksman'), c('Talon', 'Assassin')]);
  const mage = swaps('ap', healers, false);
  assert.match(mage[0]!.items, /Morellonomicon/);
  assert.match(mage[0]!.why, /Aatrox, Soraka/);
  assert.ok(mage.some((s) => /Zhonya/.test(s.items) && /AD threats/.test(s.why)));
  assert.ok(mage.some((s) => /Assassins: Zed, Talon/.test(s.why)));
  assert.match(swaps('ad', healers, true)[0]!.items, /Mortal Reminder/);

  const tanks = enemyProfile([c('Ornn', 'Tank'), c('Sejuani', 'Tank', 'Fighter'), c('Malzahar', 'Mage'), c('Lux', 'Mage', 'Support'), c('Lulu', 'Support', 'Mage')]);
  const adc = swaps('ad', tanks, true);
  assert.ok(adc.some((s) => /Lord Dominik/.test(s.items)));
  assert.ok(adc.some((s) => /Mercurial Scimitar/.test(s.items) && /Malzahar/.test(s.why)));
  assert.ok(adc.some((s) => /Serpent's Fang/.test(s.items)));
  assert.ok(swaps('tank', tanks, false).some((s) => /Force of Nature/.test(s.items)));

  assert.deepEqual(swaps('ap', enemyProfile([c('Garen', 'Fighter'), c('Ahri', 'Mage'), c('Poppy', 'Tank'), c('Jinx', 'Marksman'), c('Bard', 'Support')]), false), []);
});

test('build button id round trip', () => {
  const id = buildId('EUW1', 'x'.repeat(78));
  assert.ok(id.length <= 100);
  assert.deepEqual(parseBuildId(id), { platform: 'EUW1', puuid: 'x'.repeat(78) });
  assert.equal(parseBuildId('bld:NOPE:abc'), null);
  assert.equal(parseBuildId('link:x'), null);
});

class BuildAssets extends FakeAssets {
  private readonly data: StaticData;
  constructor() {
    super();
    const champs: [number, string, string, string[]][] = [
      [45, 'Veigar', 'Veigar', ['Mage']], [91, 'Talon', 'Talon', ['Assassin']], [238, 'Zed', 'Zed', ['Assassin']],
      [266, 'Aatrox', 'Aatrox', ['Fighter']], [16, 'Soraka', 'Soraka', ['Support', 'Mage']],
    ];
    this.data = {
      version: '0.0.1',
      champions: new Map(champs.map(([key, id, name, tags]) => [key, { id, key, name, image: `${id}.png`, tags }])),
      championsById: new Map(), spells: new Map(), perks: new Map(),
      items: new Map([[3089, "Rabadon's Deathcap"], [4645, 'Shadowflame'], [3157, "Zhonya's Hourglass"], [3020, "Sorcerer's Shoes"]]),
    };
  }
  override async staticData() { return this.data; }
}

test('$live gets a Build button; the clicker gets their own champion\'s build vs the enemy team', async () => {
  let t = Date.UTC(2026, 11, 5, 20);
  const clock = { now: () => t, advance: (ms: number) => { t += ms; } };
  const mock = new MockRiot(clock, mulberry32(3));
  const app = bootstrap({ dbPath: ':memory:', now: clock.now, sink: new CaptureSink(), assets: new BuildAssets(), riot: { apiKey: 'test', fetch: mock.fetch, baseUrl: (h) => `http://mock/${h}` } });
  const me = mock.addAccount('Veigar Main', 'EUW', 'EUW1');
  const friend = mock.addAccount('Duo Pal', 'EUW', 'EUW1');
  await app.service.linkUser('u1', 'EUW', 'Veigar Main#EUW');
  await app.service.linkUser('u2', 'EUW', 'Duo Pal#EUW');
  // me mid (3rd slot), the enemy fills in with Zed, Talon, Aatrox, Soraka
  const g = mock.startLive({ players: [{ puuid: friend.puuid, team: 100, championId: 266 }, { puuid: me.puuid, team: 100, championId: 45 }], startedAt: clock.now() - 60_000 });
  const enemy = g.participants.filter((p) => p.teamId === 200);
  [238, 91, 266, 16, 16].forEach((id, i) => { enemy[i]!.championId = id; });

  const calls: [string, string, number | null][] = [];
  const fake: OpggSource = {
    async build(champ, pos, opp): Promise<OpggBuild> {
      calls.push([champ, pos, opp]);
      return { damageType: 'AP', starter: [], boots: [3020], core: [3089, 4645], extra: [], skills: [], vs: null };
    },
  };
  app.service.opgg = fake;

  const live = await runCommand(app.service, { name: 'live', callerId: 'u2', guildId: 'g1', canManageGuild: false, style: '$' });
  const btn = (live.components![1] as { components: { custom_id: string; label: string }[] }).components[0]!;
  assert.equal(btn.label, 'Build vs this team');
  const id = parseBuildId(btn.custom_id)!;
  assert.equal(id.puuid, friend.puuid, 'button points at the player $live was run on');

  // u1 clicks: they're in the game, so it's their Veigar
  const r = await app.service.liveBuild(id.platform, id.puuid, app.service.linkedAccounts('u1').map((p) => p.puuid));
  assert.deepEqual(validateEmbed(r.embed), []);
  assert.match(r.embed.title!, /Veigar/);
  assert.equal(calls[0]![0], 'Veigar');
  assert.match(r.embed.fields![0]!.value, /Rabadon's Deathcap → Shadowflame/);
  assert.match(r.embed.fields![0]!.value, /Sorcerer's Shoes/);
  const sw = r.embed.fields![1]!.value;
  assert.match(sw, /Morellonomicon/);
  assert.match(sw, /Assassins: Zed, Talon/);

  // someone not in the game gets the $live player's champion; OP.GG down = swaps only
  app.service.opgg = { async build() { return null; } };
  const other = await app.service.liveBuild(id.platform, id.puuid, []);
  assert.match(other.embed.title!, /Aatrox/);
  assert.match(other.embed.fields![0]!.value, /OP.GG didn't answer|Couldn't tell your role/);

  mock.endLive(friend.puuid);
  await assert.rejects(app.service.liveBuild(id.platform, id.puuid, []), /That game is over/);
});
