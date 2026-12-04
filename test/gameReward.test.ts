import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup } from './helpers.ts';

const MIN = 60_000;
const rank = [{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'II', lp: 50, wins: 10, losses: 10 }];

test('every logged game pays the linked Discord users +100, once per game; remakes and unlogged games don\'t', async () => {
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
  assert.equal(service.bets.balance('', 'u1'), 1100);
  assert.equal(service.bets.balance('', 'u9'), 1000, 'not logged anywhere: nothing');

  clock.advance(30 * MIN);
  mock.play({ players: [{ puuid: a.puuid, team: 100 }], winner: 200, remake: true });
  for (let i = 0; i < 3; i++) { clock.advance(MIN); await service.tick(); }
  assert.equal(service.bets.balance('', 'u1'), 1100, 'remake: nothing');

  clock.advance(30 * MIN);
  mock.play({ players: [{ puuid: a.puuid, team: 100 }], winner: 200 });
  for (let i = 0; i < 3; i++) { clock.advance(MIN); await service.tick(); }
  assert.equal(service.bets.balance('', 'u1'), 1200, 'a loss pays too');
});
