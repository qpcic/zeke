import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakePoster, setup } from './helpers.ts';

const MIN = 60_000;
const rank = [{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'II', lp: 50, wins: 10, losses: 10 }];

test('props: CS/min, top damage, Dragon Soul, first tower: lines, odds, settling', async () => {
  const { mock, service, clock } = setup();
  const star = mock.addAccount('Star', 'EUW', 'EUW1', rank);
  const others = Array.from({ length: 9 }, (_, i) => mock.addAccount(`P${i}`, 'EUW', 'EUW1', rank));
  await service.addPlayer('g1', 'EUW', 'Star#EUW');
  mock.addAccount('Fan', 'EUW', 'EUW1', rank);
  await service.linkUser('f1', 'EUW', 'Fan#EUW');
  const { poster, msgs } = fakePoster();
  service.setLogPoster(poster);
  service.setBetChannel('g1', '777');
  // history: 7.0 CS/min (210 cs in 30 min), always top damage, soul in every game, first tower every game
  for (let g = 0; g < 6; g++) {
    clock.advance(40 * MIN);
    mock.play({
      players: [{ puuid: star.puuid, team: 100 }], winner: 100, durationSec: 1800, dragons: { 100: 4, 200: 1 }, firstTower: 100,
      stats: { totalMinionsKilled: 200, neutralMinionsKilled: 10, totalDamageDealtToChampions: 99_999 },
    });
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
  const opts = (round.reply.components![1] as any).components[0].options as { label: string; value: string }[];
  const label = (v: string) => opts.find((o) => o.value === v)?.label ?? '';
  assert.match(label('cspm:over'), /^CS\/min over 7 · 1\.9×$/);
  // always top damage in 6 games (pulled towards the 20% typical rate): 50/50 so far
  assert.match(label('topdmg:yes'), /^Top damage: yes · 2×$/);
  assert.match(label('topdmg:no'), /^Top damage: no · 2×$/);
  assert.match(label('soul:yes'), /^Dragon Soul: yes · 1\.\d+×$/);
  assert.match(label('ft:no'), /^First tower: no · [2-8](\.\d+)?×$/);
  assert.ok(opts.length <= 25);
  const parlayOpts = (round.reply.components![2] as any).components[0].options;
  assert.ok(parlayOpts.length <= 25 && parlayOpts.some((o: any) => o.value === 'soul:yes'));

  const odds = (v: string) => Number(label(v).match(/([\d.]+)×$/)![1]);
  service.bets.placeProp(id, 'f1', 'cspm', 'over', '100');    // 10 CS/min: hits
  service.bets.placeProp(id, 'f1', 'topdmg', 'yes', '100');   // hits
  service.bets.placeProp(id, 'f1', 'soul', 'no', '100');      // they get soul: misses
  service.bets.placeProp(id, 'f1', 'ft', 'no', '100');        // other team takes first tower: hits

  mock.endLive(star.puuid);
  mock.play({
    matchId: `EUW1_${game.gameId}`, players: [{ puuid: star.puuid, team: 100 }], winner: 100, durationSec: 1500,
    dragons: { 100: 4, 200: 0 }, firstTower: 200,
    stats: { totalMinionsKilled: 250, neutralMinionsKilled: 0, totalDamageDealtToChampions: 99_999 },
  });
  clock.advance(2 * MIN);
  await service.tick();
  assert.equal(service.bets.balance('g1', 'f1'), 600 + 190 + Math.round(100 * odds('topdmg:yes')) + Math.round(100 * odds('ft:no')));
  const props = round.reply.embed.fields!.find((f) => f.name.startsWith('🎯'))!.value;
  assert.match(props, /CS\/min over 7\*\* 1\.9× \(10\.0 \(over\)\)/);
  assert.match(props, /Top damage: yes\*\* [\d.]+× \(top damage\)/);
  assert.match(props, /Dragon Soul: no\*\* [\d.]+× \(soul!\): <@f1> 100 → lost/);
  assert.match(props, /First tower: no\*\* [\d.]+× \(no\)/);
});

test('props: Dragon Soul with both teams on 4+ dragons (elders) refunds', async () => {
  const { gotSoul } = await import('../src/core/bets.ts');
  const m = (a: number, b: number) => ({ info: { gameDuration: 1, participants: [], teams: [
    { teamId: 100, objectives: { dragon: { kills: a } } }, { teamId: 200, objectives: { dragon: { kills: b } } },
  ] } });
  assert.equal(gotSoul(m(4, 2), 100), true);
  assert.equal(gotSoul(m(4, 2), 200), false);
  assert.equal(gotSoul(m(4, 5), 100), null);
});
