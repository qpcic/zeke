import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAmount } from '../src/core/bets.ts';
import { runCommand } from '../src/discord/actions.ts';
import { editPayload } from '../src/discord/handlers.ts';
import { parsePrefix } from '../src/discord/prefix.ts';
import { fakePoster, setup } from './helpers.ts';

const MIN = 60_000;
const ranks = [{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'II', lp: 50, wins: 10, losses: 10 }];

test('bets: round opens when a tracked player is in a ranked game, locks, pays 2x on the result', async () => {
  const { mock, service, clock } = setup();
  const a = mock.addAccount('Kitten', 'EUW', 'EUW1', ranks);
  const b = mock.addAccount('Mapet', 'EUW', 'EUW1', ranks);
  await service.addPlayer('g1', 'EUW', 'Kitten#EUW');
  await service.addPlayer('g1', 'EUW', 'Mapet#EUW');
  await service.linkUser('owner', 'EUW', 'Kitten#EUW');
  for (const [u, n] of [['u2', 'Watch Two'], ['u3', 'Watch Three'], ['u4', 'Watch Four']] as const) {
    mock.addAccount(n, 'EUW', 'EUW1', ranks);
    await service.linkUser(u, 'EUW', `${n}#EUW`);
  }
  const { poster, msgs } = fakePoster();
  service.setLogPoster(poster);
  const base = { guildId: 'g1', canManageGuild: true, style: '$' } as const;
  await assert.rejects(runCommand(service, { ...base, callerId: 'x', canManageGuild: false, name: 'bets', channelId: '777' }), /Manage Server/);
  await runCommand(service, { ...base, callerId: 'admin', name: 'bets', channelId: '777' });
  await service.tick();
  // they've played together before: the post says so, like /live
  clock.advance(40 * MIN);
  mock.play({ players: [{ puuid: a.puuid, team: 100 }, { puuid: b.puuid, team: 100 }], winner: 100 });
  await service.tick();
  clock.advance(20 * MIN);

  // both tracked players in the same game, same team: a post for each
  const g = mock.startLive({ players: [{ puuid: a.puuid, team: 100, championId: 103 }, { puuid: b.puuid, team: 100, championId: 64 }] });
  clock.advance(2 * MIN);
  await service.tick();
  const posts = [...msgs.values()].filter((m) => m.channelId === '777');
  assert.equal(posts.length, 2, 'a post for every tracked player in the game');
  const round = posts.find((m) => /^🎲 Kitten/.test(m.reply.embed.title!))!;
  const mapet = posts.find((m) => /^🎲 Mapet/.test(m.reply.embed.title!))!;
  assert.ok(mapet, "Mapet's own post");
  assert.match(mapet.reply.embed.description!, /with \*\*Kitten\*\*/);
  const mapetId = Number((mapet.reply.components![0] as any).components[0].custom_id.split(':')[2]);
  assert.match(round.reply.embed.title!, /^🎲 Kitten/);
  assert.match(round.reply.embed.description!, /with \*\*Mapet\*\*/);
  assert.match(round.reply.embed.description!, /No bets yet · closes/);
  assert.equal(round.reply.embed.fields, undefined, 'no empty pots');
  assert.match(round.reply.embed.description!, /🤝 Played with \*\*Mapet\*\* 1× \(1W 0L\)/);
  const roundId = Number((round.reply.components![0] as any).components[0].custom_id.split(':')[2]);
  assert.equal(round.reply.files[0]?.name, 'draft.png', 'draft image like /live');
  assert.equal(round.reply.embed.image, undefined, 'the draft sits on the message, not in the embed');
  if (process.env.WRITE_PNG) (await import('node:fs')).writeFileSync('/tmp/draft.png', round.reply.files[0]!.data);

  assert.throws(() => service.bets.place(roundId, 'owner', 'loss', '100'), /in this game, so you can't bet/);
  assert.throws(() => service.bets.place(roundId, 'owner', 'win', '100'), /in this game, so you can't bet/);
  assert.throws(() => service.bets.place(roundId, 'nolink', 'win', '100'), /Link your League account first/);
  service.bets.place(roundId, 'u4', 'win', '200');
  service.bets.place(roundId, 'u2', 'loss', 'half');
  // one player per match: u2 backed Kitten, so not Mapet too (bets, props or parlays)
  assert.throws(() => service.bets.place(mapetId, 'u2', 'win', '10'), /already bet on \*\*Kitten\*\* in this game/);
  assert.throws(() => service.bets.placeProp(mapetId, 'u2', 'kills', 'over', '10'), /one player per match/);
  const r3 = service.bets.place(roundId, 'u3', 'win', 'all');
  assert.match(r3.note, /Bet \*\*1000\*\* on \*\*Win\*\* at 2× \(pays 2000\)\. 0 points left/);
  assert.throws(() => service.bets.place(roundId, 'u2', 'win', '5'), /already bet/);
  assert.match(JSON.stringify(r3.reply.embed.fields), /Win 2× · 1200 pts.*Lose 2× · 500 pts/);
  assert.equal('files' in editPayload(r3.reply), false, 'button update leaves attachments alone');
  assert.equal(service.bets.balance('g1', 'owner'), 2000, 'blocked bets cost nothing (1000 + 1000 for an earlier logged game)');

  // window closes: locked, buttons gone
  clock.advance(6 * MIN);
  await service.lpTick();
  assert.match(round.reply.embed.title!, /game in progress/);
  assert.equal(editPayload(round.reply).files, undefined, 'edit keeps the image on the message');
  assert.deepEqual(round.reply.components, []);
  assert.throws(() => service.bets.place(roundId, 'u3', 'win', '10'), /closed/);

  // game ends: Kitten's team wins
  mock.endLive(a.puuid); mock.endLive(b.puuid);
  mock.play({ matchId: `EUW1_${g.gameId}`, players: [{ puuid: a.puuid, team: 100 }, { puuid: b.puuid, team: 100 }], winner: 100, lp: { [a.puuid]: 20, [b.puuid]: 20 } });
  clock.advance(2 * MIN);
  await service.tick();
  assert.match(round.reply.embed.title!, /Kitten won/);
  assert.equal(round.reply.embed.image, undefined, 'game over: draft gone');
  assert.deepEqual(editPayload(round.reply).attachments, [], 'and removed from the message');
  assert.equal(service.bets.balance('g1', 'u4'), 1200);
  assert.equal(service.bets.balance('g1', 'u2'), 500);
  assert.equal(service.bets.balance('g1', 'u3'), 2000);

  // broke: bailout before the next bet
  const p = service.bets.pointsReply('g1', 'u3');
  assert.match(p.embed.description!, /\*\*2,000\*\* points · 1W 0L in bets · \+1,000 net/);
  assert.match(p.embed.fields![0]!.value, /🥇 <@u3> · 2,000/);
  assert.equal(parsePrefix('$pts', '$', { callerId: 'u1', guildId: 'g1', canManageGuild: false })!.name, 'points');
});

test('bets: remakes refund; normals and no bet channel open nothing', async () => {
  const { mock, service, clock } = setup();
  const a = mock.addAccount('Solo', 'EUW', 'EUW1', ranks);
  await service.addPlayer('g1', 'EUW', 'Solo#EUW');
  const { poster, msgs } = fakePoster();
  service.setLogPoster(poster);
  await service.tick();
  mock.startLive({ players: [{ puuid: a.puuid, team: 200, championId: 1 }] });
  clock.advance(2 * MIN);
  await service.tick();
  assert.equal(msgs.size, 0, 'no bet channel: nothing');

  service.setBetChannel('g1', '777');
  mock.endLive(a.puuid);
  mock.startLive({ players: [{ puuid: a.puuid, team: 200, championId: 1 }], queueId: 400 });
  clock.advance(2 * MIN);
  await service.tick();
  assert.equal(msgs.size, 0, 'normal draft: no bets');

  mock.endLive(a.puuid);
  const g = mock.startLive({ players: [{ puuid: a.puuid, team: 200, championId: 1 }] });
  clock.advance(2 * MIN);
  await service.tick();
  const round = [...msgs.values()][0]!;
  const roundId = Number((round.reply.components![0] as any).components[0].custom_id.split(':')[2]);
  mock.addAccount('Fan', 'EUW', 'EUW1', ranks);
  await service.linkUser('u1', 'EUW', 'Fan#EUW');
  service.bets.place(roundId, 'u1', 'loss', '300');
  mock.endLive(a.puuid);
  mock.play({ matchId: `EUW1_${g.gameId}`, players: [{ puuid: a.puuid, team: 200 }], winner: 100, remake: true });
  clock.advance(2 * MIN);
  await service.tick();
  assert.match(round.reply.embed.title!, /remake/);
  assert.equal(service.bets.balance('g1', 'u1'), 1000);
});

test('bets: amount parsing', () => {
  assert.equal(parseAmount('250', 1000), 250);
  assert.equal(parseAmount('1,000', 1000), 1000);
  assert.equal(parseAmount('1k', 5000), 1000);
  assert.equal(parseAmount('all', 640), 640);
  assert.equal(parseAmount('half', 641), 320);
  assert.equal(parseAmount('0', 100), null);
  assert.equal(parseAmount('2000', 1000), null);
  assert.equal(parseAmount('abc', 1000), null);
});

test('bets: an untracked linked account in the game counts too', async () => {
  const { mock, service, clock } = setup();
  const a = mock.addAccount('Star', 'EUW', 'EUW1', ranks);
  const enemy = mock.addAccount('Enemy Alt', 'EUW', 'EUW1', ranks);
  await service.addPlayer('g1', 'EUW', 'Star#EUW');
  await service.linkUser('sneaky', 'EUW', 'Enemy Alt#EUW');
  const { poster, msgs } = fakePoster();
  service.setLogPoster(poster);
  service.setBetChannel('g1', '777');
  await service.tick();
  mock.startLive({ players: [{ puuid: a.puuid, team: 100, championId: 1 }, { puuid: enemy.puuid, team: 200, championId: 2 }] });
  clock.advance(2 * MIN);
  await service.tick();
  const round = [...msgs.values()][0]!;
  const roundId = Number((round.reply.components![0] as any).components[0].custom_id.split(':')[2]);
  assert.throws(() => service.bets.place(roundId, 'sneaky', 'loss', '100'), /in this game/);
});

test('bets: games spotted late get no round', async () => {
  const { mock, service, clock } = setup();
  const a = mock.addAccount('Late', 'EUW', 'EUW1', ranks);
  await service.addPlayer('g1', 'EUW', 'Late#EUW');
  const { poster, msgs } = fakePoster();
  service.setLogPoster(poster);
  service.setBetChannel('g1', '777');
  await service.tick();
  mock.startLive({ players: [{ puuid: a.puuid, team: 100, championId: 1 }], startedAt: clock.now() - 15 * MIN });
  clock.advance(2 * MIN);
  await service.tick();
  assert.equal(msgs.size, 0);
});

test('bets: odds from the teams\' ranks; props settle from the game; history and fans', async () => {
  const { mock, service, clock } = setup();
  const rank = (tier: string) => [{ queueType: 'RANKED_SOLO_5x5', tier, rank: 'II', lp: 50, wins: 10, losses: 10 }];
  const star = mock.addAccount('Star', 'EUW', 'EUW1', rank('GOLD'));
  const mates = [0, 1, 2, 3].map((i) => mock.addAccount(`Mate${i}`, 'EUW', 'EUW1', rank('GOLD')));
  const foes = [0, 1, 2, 3, 4].map((i) => mock.addAccount(`Foe${i}`, 'EUW', 'EUW1', rank('DIAMOND')));
  await service.addPlayer('g1', 'EUW', 'Star#EUW');
  for (const [u, n] of [['f1', 'Fan One'], ['f2', 'Fan Two']] as const) {
    mock.addAccount(n, 'EUW', 'EUW1', rank('GOLD'));
    await service.linkUser(u, 'EUW', `${n}#EUW`);
  }
  const { poster, msgs } = fakePoster();
  service.setLogPoster(poster);
  service.setBetChannel('g1', '777');
  // a few past games: prop lines come from Star's averages (8 kills, 3 deaths)
  for (let g = 0; g < 4; g++) {
    clock.advance(40 * MIN);
    mock.play({ players: [{ puuid: star.puuid, team: 100 }], winner: 100, durationSec: 1800, stats: { kills: 8, deaths: 3 } });
    await service.tick();
  }

  const game = mock.startLive({ players: [
    { puuid: star.puuid, team: 100, championId: 1 }, ...mates.map((m) => ({ puuid: m.puuid, team: 100 as const, championId: 2 })),
    ...foes.map((f) => ({ puuid: f.puuid, team: 200 as const, championId: 3 })),
  ] });
  clock.advance(2 * MIN);
  await service.tick();
  const round = [...msgs.values()].find((m) => m.channelId === '777')!;
  const buttons = (round.reply.components![0] as any).components as { label: string; custom_id: string }[];
  // Gold vs Diamond: Star's team is the underdog
  assert.match(buttons[0]!.label, /^Bet Win (3\.\d+|4)×$/);
  assert.match(buttons[1]!.label, /^Bet Lose 1\.\d+×$/);
  assert.match(round.reply.embed.description!, /\*\*25%\*\* to win · Gold II \d+ LP vs Diamond II \d+ LP/);
  const id = Number(buttons[0]!.custom_id.split(':')[2]);
  const menu = (round.reply.components![1] as any).components[0] as { custom_id: string; options: { label: string; value: string }[] };
  assert.equal(menu.custom_id, `bet:prop:${id}`);
  assert.ok(menu.options.some((o) => o.value === 'kills:over' && /Kills over 8\.5 · 1\.9×/.test(o.label)), JSON.stringify(menu.options));
  assert.ok(menu.options.some((o) => o.value === 'deaths:under' && /Deaths under 3\.5/.test(o.label)));

  service.bets.place(id, 'f1', 'win', '100');
  const p1 = service.bets.placeProp(id, 'f1', 'kills', 'over', '100');
  assert.match(p1.note, /Star over 8\.5 kills\*\* at 1\.9× \(pays 190\)/);
  assert.ok(!menu.options.some((o) => o.value.startsWith('fb:')), 'no first blood bets');
  // game time: fixed 34.5 min line; Star's games are 30 min, so "under" is the safe side and pays little
  const timeUnder = menu.options.find((o) => o.value === 'time:under')!;
  assert.match(timeUnder.label, /^Game under 34\.5 min · 1\.\d+×$/);
  assert.match(menu.options.find((o) => o.value === 'time:over')!.label, /^Game over 34\.5 min · [3-6](\.\d+)?×$/);
  const underOdds = Number(timeUnder.label.match(/([\d.]+)×/)![1]);
  service.bets.placeProp(id, 'f2', 'time', 'under', '200');
  // multikills: odds from Star's history (no multikills yet → typical rates)
  const opt = (v: string) => menu.options.find((o) => o.value === v)!;
  assert.match(opt('triple:yes').label, /^Triple kill · \d+×$/);
  assert.match(opt('penta:yes').label, /^Penta kill · \d+×$/);
  const tripleOdds = Number(opt('triple:yes').label.match(/(\d+)×/)![1]);
  assert.ok(Number(opt('penta:yes').label.match(/(\d+)×/)![1]) > Number(opt('quadra:yes').label.match(/(\d+)×/)![1]));
  service.bets.placeProp(id, 'f2', 'triple', 'yes', '100');
  service.bets.placeProp(id, 'f2', 'penta', 'yes', '10');
  assert.throws(() => service.bets.placeProp(id, 'f1', 'kills', 'under', '10'), /already took that prop/);

  // Star goes 11/2 in a 25 minute win
  mock.endLive(star.puuid);
  mock.play({
    matchId: `EUW1_${game.gameId}`, players: [{ puuid: star.puuid, team: 100 }], winner: 100, durationSec: 1500,
    stats: { kills: 11, deaths: 2, firstBloodKill: true, quadraKills: 1 },
  });
  clock.advance(2 * MIN);
  await service.tick();
  const winOdds = Number(buttons[0]!.label.match(/([\d.]+)×/)![1]);
  // f1: 1000 − 100 − 100 + 100·odds + 190
  assert.equal(service.bets.balance('g1', 'f1'), 1000 - 200 + Math.round(100 * winOdds) + 190);
  // quadra: the triple-or-better prop wins, the penta doesn't
  assert.equal(service.bets.balance('g1', 'f2'), 1000 - 200 + Math.round(200 * underOdds) - 110 + 100 * tripleOdds);
  assert.match(round.reply.embed.fields![2]!.value, /Triple kill\*\* \d+× \(yes!\)/);
  assert.match(round.reply.embed.fields![2]!.value, /Penta kill\*\* \d+× \(no\): <@f2> 10 → lost/);
  assert.match(round.reply.embed.description!, /11\/2 · 25 min · quadra kill/);
  assert.match(round.reply.embed.fields![2]!.value, /Kills over 8\.5\*\* 1\.9× \(11 \(over\)\): <@f1> 100 → \*\*\+90\*\*/);

  const h = service.bets.historyReply('g1', 'f1');
  assert.match(h.embed.description!, /\*\*2\/2\*\* bets won \(100%\)/);
  assert.match(h.embed.fields![0]!.value, /✅ \*\*\+90\*\* · Star over 8\.5 kills · 100 @ 1\.9×/);
  assert.match(h.embed.description!, /Backs \*\*Star\*\* most \(1 bets\)/);
});

test('bets: points belong to the Discord user, the same in every server', async () => {
  const { mock, service, clock } = setup();
  const a = mock.addAccount('Roamer', 'EUW', 'EUW1', ranks);
  await service.addPlayer('g1', 'EUW', 'Roamer#EUW');
  await service.addPlayer('g2', 'EUW', 'Roamer#EUW');
  mock.addAccount('Fan', 'EUW', 'EUW1', ranks);
  await service.linkUser('u1', 'EUW', 'Fan#EUW');
  const { poster, msgs } = fakePoster();
  service.setLogPoster(poster);
  service.setBetChannel('g1', '701');
  service.setBetChannel('g2', '702');
  await service.tick();
  mock.startLive({ players: [{ puuid: a.puuid, team: 100, championId: 1 }] });
  clock.advance(2 * MIN);
  await service.tick();
  const ids = [...msgs.values()].map((m) => Number((m.reply.components![0] as any).components[0].custom_id.split(':')[2]));
  assert.equal(ids.length, 2, 'a post in each server');
  service.bets.place(ids[0]!, 'u1', 'win', '300');
  assert.equal(service.bets.balance('g2', 'u1'), 700, 'spent in g1, gone in g2 too');
  service.bets.place(ids[1]!, 'u1', 'loss', '200');
  assert.equal(service.bets.balance('g1', 'u1'), 500);
  assert.match(service.bets.pointsReply('g2', 'u1').embed.description!, /\*\*500\*\* points/);
});

test('$bet: how bets work, with this server\'s channel and your balance', async () => {
  const { service } = setup();
  const ctx = { callerId: 'u1', guildId: 'g1', canManageGuild: false };
  assert.equal(parsePrefix('$bet', '$', ctx)!.name, 'betinfo');
  let r = await runCommand(service, { ...ctx, style: '$', name: 'betinfo' });
  assert.match(r.embed.description!, /Bets are off in this server.*`\$bets #channel`/);
  service.setBetChannel('g1', '777');
  r = await runCommand(service, { ...ctx, style: '$', name: 'betinfo' });
  assert.match(r.embed.description!, /posts it in <#777>/);
  assert.match(r.embed.description!, /You have \*\*1,000\*\* points/);
  const text = JSON.stringify(r.embed.fields);
  assert.match(text, /closes \*\*4 minutes\*\* after the post/);
  assert.match(text, /Triple \/ quadra \/ penta/);
});
