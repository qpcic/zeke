import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakePoster, setup } from './helpers.ts';

const MIN = 60_000;
const rank = [{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'II', lp: 50, wins: 10, losses: 10 }];

test('every logged game pays the linked Discord users +1000, once per game; remakes and unlogged games don\'t', async () => {
  const { mock, service, clock } = setup();
  const a = mock.addAccount('Grinder', 'EUW', 'EUW1', rank);
  const solo = mock.addAccount('Lurker', 'EUW', 'EUW1', rank);
  await service.addPlayer('g1', 'EUW', 'Grinder#EUW');
  await service.addPlayer('g2', 'EUW', 'Grinder#EUW'); // logged in two servers: still once
  await service.linkUser('u1', 'EUW', 'Grinder#EUW');
  await service.linkUser('u9', 'EUW', 'Lurker#EUW');   // linked, not tracked anywhere: not logged
  await service.tick();

  clock.advance(30 * MIN);
  mock.play({ players: [{ puuid: a.puuid, team: 100 }, { puuid: solo.puuid, team: 200 }], winner: 100 });
  for (let i = 0; i < 3; i++) { clock.advance(MIN); await service.tick(); }
  assert.equal(service.bets.balance('', 'u1'), 2000);
  assert.equal(service.bets.balance('', 'u9'), 1000, 'not logged anywhere: nothing');

  clock.advance(30 * MIN);
  mock.play({ players: [{ puuid: a.puuid, team: 100 }], winner: 200, remake: true });
  for (let i = 0; i < 3; i++) { clock.advance(MIN); await service.tick(); }
  assert.equal(service.bets.balance('', 'u1'), 2000, 'remake: nothing');

  clock.advance(30 * MIN);
  mock.play({ players: [{ puuid: a.puuid, team: 100 }], winner: 200 });
  for (let i = 0; i < 3; i++) { clock.advance(MIN); await service.tick(); }
  assert.equal(service.bets.balance('', 'u1'), 3000, 'a loss pays too');
});

test('+250 for each person who bet on the game (bets, props and parlays count once per person)', async () => {
  const { mock, service, clock } = setup();
  const star = mock.addAccount('Star', 'EUW', 'EUW1', rank);
  const others = Array.from({ length: 9 }, (_, i) => mock.addAccount(`P${i}`, 'EUW', 'EUW1', rank));
  await service.addPlayer('g1', 'EUW', 'Star#EUW');
  await service.linkUser('me', 'EUW', 'Star#EUW');
  for (const [u, n] of [['f1', 'Fan One'], ['f2', 'Fan Two'], ['f3', 'Fan Three']] as const) {
    mock.addAccount(n, 'EUW', 'EUW1', rank);
    await service.linkUser(u, 'EUW', `${n}#EUW`);
  }
  const { poster, msgs } = fakePoster();
  service.setLogPoster(poster);
  service.setBetChannel('g1', '777');
  for (let i = 0; i < 4; i++) {
    clock.advance(40 * MIN);
    mock.play({ players: [{ puuid: star.puuid, team: 100 }], winner: 100, durationSec: 1800 });
    await service.tick();
  }
  const before = service.bets.balance('', 'me'); // 4 games without bets: 1000 each
  assert.equal(before, 1000 + 4 * 1000);
  const game = mock.startLive({ players: [
    { puuid: star.puuid, team: 100, championId: 1 },
    ...others.map((p, i) => ({ puuid: p.puuid, team: (i < 4 ? 100 : 200) as 100 | 200, championId: 2 })),
  ] });
  clock.advance(2 * MIN);
  await service.tick();
  const round = [...msgs.values()].find((m) => m.channelId === '777')!;
  const id = Number(((round.reply.components![0] as any).components[0].custom_id as string).split(':')[2]);
  service.bets.place(id, 'f1', 'win', '100');
  service.bets.placeProp(id, 'f1', 'kills', 'over', '50'); // same person twice: counts once
  service.bets.placeProp(id, 'f2', 'deaths', 'under', '50');
  service.bets.placeParlay(id, 'f3', 'main:win,kills:over', '20');
  mock.endLive(star.puuid);
  mock.play({ matchId: `EUW1_${game.gameId}`, players: [{ puuid: star.puuid, team: 100 }], winner: 100, durationSec: 1800 });
  for (let i = 0; i < 3; i++) { clock.advance(MIN); await service.tick(); }
  assert.equal(service.bets.balance('', 'me'), before + 1000 + 3 * 250);
});
