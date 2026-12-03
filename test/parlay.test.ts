import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeLegs, encodeLegs, parlayOdds } from '../src/core/bets.ts';
import { fakePoster, setup } from './helpers.ts';

const MIN = 60_000;

async function liveRound() {
  const t = setup();
  const { mock, service, clock } = t;
  const rank = [{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'II', lp: 50, wins: 10, losses: 10 }];
  const star = mock.addAccount('Star', 'EUW', 'EUW1', rank);
  const others = Array.from({ length: 9 }, (_, i) => mock.addAccount(`P${i}`, 'EUW', 'EUW1', rank));
  await service.addPlayer('g1', 'EUW', 'Star#EUW');
  for (const [u, n] of [['f1', 'Fan One'], ['f2', 'Fan Two'], ['f3', 'Fan Three']] as const) {
    mock.addAccount(n, 'EUW', 'EUW1', rank);
    await service.linkUser(u, 'EUW', `${n}#EUW`);
  }
  const { poster, msgs } = fakePoster();
  service.setLogPoster(poster);
  service.setBetChannel('g1', '777');
  for (let g = 0; g < 4; g++) {
    clock.advance(40 * MIN);
    mock.play({ players: [{ puuid: star.puuid, team: 100 }], winner: 100, durationSec: 1800, stats: { kills: 8, deaths: 3 } });
    await service.tick();
  }
  const game = mock.startLive({ players: [
    { puuid: star.puuid, team: 100, championId: 1 },
    ...others.map((p, i) => ({ puuid: p.puuid, team: (i < 4 ? 100 : 200) as 100 | 200, championId: 2 })),
  ] });
  clock.advance(2 * MIN);
  await service.tick();
  const round = [...msgs.values()].find((m) => m.channelId === '777')!;
  const id = Number(((round.reply.components![0] as any).components[0].custom_id as string).split(':')[2]);
  return { ...t, star, game, round, id };
}

test('parlay odds: multiplied, 10% off per extra pick, no cap', () => {
  assert.equal(parlayOdds([2, 2]), 3.6);
  assert.equal(parlayOdds([1.9, 1.9, 1.9]), 5.55);
  assert.equal(parlayOdds([2, 150]), 270);
  assert.equal(parlayOdds([2, 1.9, 150]), 461.7);
});

test('parlays: one game, menu, checks, all picks must hit, ticks on the post, history', async () => {
  const { mock, service, clock, star, game, round, id } = await liveRound();
  const menu = (round.reply.components![2] as any).components[0];
  assert.equal(menu.custom_id, `bet:parlay:${id}`);
  assert.equal(menu.min_values, 2);
  assert.equal(menu.max_values, menu.options.length, 'no limit on picks');
  // every pick at once still fits Discord's 100-character modal id
  const markets = service.bets.roundMarkets(id);
  const everything = menu.options.map((o: any) => o.value).filter((v: string) => !v.endsWith(':loss') && !v.endsWith(':under') && !v.endsWith(':no'));
  const code = encodeLegs(markets, everything);
  assert.ok(`bet:qm:${id}:${code}`.length <= 100);
  assert.equal(decodeLegs(markets, code), everything.join(','));
  const big = service.bets.parlayInfo(id, everything);
  assert.equal(big.labels.length, everything.length);
  assert.ok(menu.options.some((o: any) => o.value === 'main:win'));

  assert.throws(() => service.bets.parlayInfo(id, ['main:win']), /at least 2/);
  assert.throws(() => service.bets.parlayInfo(id, ['main:win', 'main:loss']), /Win and Lose/);
  assert.throws(() => service.bets.parlayInfo(id, ['kills:over', 'kills:under']), /both sides/);
  const info = service.bets.parlayInfo(id, ['main:win', 'kills:over']);
  assert.deepEqual(info.labels, ['Win', 'Kills over 8.5']);
  const winOdds = Number(menu.options.find((o: any) => o.value === 'main:win').label.match(/([\d.]+)×/)[1]);
  assert.equal(info.odds, parlayOdds([winOdds, 1.9]));
  const pays = Math.round(100 * info.odds);

  const a = service.bets.placeParlay(id, 'f1', 'main:win,kills:over', '100'); // hits
  assert.match(a.note, /Parlay \*\*100\*\* on \*\*Win \+ Kills over 8\.5\*\* at [\d.]+× \(pays \d+\)/);
  assert.throws(() => service.bets.placeParlay(id, 'f1', 'main:loss,time:over', '10'), /already have a parlay/);
  service.bets.placeParlay(id, 'f2', 'main:win,deaths:over', '100'); // deaths miss
  service.bets.place(id, 'f2', 'win', '50'); // a normal bet still works next to it
  service.bets.placeParlay(id, 'f3', 'main:win,kills:over,time:over', '100'); // 25 min game: time misses
  assert.equal(service.bets.balance('g1', 'f1'), 900);
  const live = service.bets.roundReply(service.repoForAdmin().getBetRound(id)!);
  assert.match(live.embed.fields!.at(-1)!.name, /🧾 Parlays · 300 pts/);

  mock.endLive(star.puuid);
  mock.play({ matchId: `EUW1_${game.gameId}`, players: [{ puuid: star.puuid, team: 100 }], winner: 100, durationSec: 1500, stats: { kills: 11, deaths: 2 } });
  clock.advance(2 * MIN);
  await service.tick();
  assert.equal(service.bets.balance('g1', 'f1'), 900 + pays);
  assert.equal(service.bets.balance('g1', 'f2'), 850 + Math.round(50 * winOdds));
  assert.equal(service.bets.balance('g1', 'f3'), 900);
  const f = round.reply.embed.fields!.find((x) => x.name.startsWith('🧾'))!;
  assert.match(f.value, new RegExp(`<@f1> 100 @ \\*\\*[\\d.]+×\\*\\* → \\*\\*\\+${pays - 100}\\*\\*: Win✅ \\+ Kills over 8\\.5✅`));
  assert.match(f.value, /<@f2> 100 @ \*\*[\d.]+×\*\* → lost: Win✅ \+ Deaths over 3\.5❌/);
  const h = service.bets.historyReply('g1', 'f1');
  assert.match(h.embed.fields![0]!.value, new RegExp(`✅ \\*\\*\\+${pays - 100}\\*\\* · Parlay on Star: Win \\+ Kills over 8\\.5`));
});

test('parlays: a remake refunds them', async () => {
  const { mock, service, clock, star, game, id } = await liveRound();
  service.bets.placeParlay(id, 'f1', 'main:loss,time:over', '300');
  mock.endLive(star.puuid);
  mock.play({ matchId: `EUW1_${game.gameId}`, players: [{ puuid: star.puuid, team: 100 }], winner: 100, remake: true });
  clock.advance(2 * MIN);
  await service.tick();
  assert.equal(service.bets.balance('g1', 'f1'), 1000);
});
