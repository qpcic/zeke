import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakePoster, setup } from './helpers.ts';

const MIN = 60_000;
const rank = [{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'II', lp: 50, wins: 10, losses: 10 }];

test('bets: an idle player\'s first game of the session gets a post within a minute', async () => {
  const { mock, service, clock } = setup();
  const a = mock.addAccount('Sleeper', 'EUW', 'EUW1', rank);
  await service.addPlayer('g1', 'EUW', 'Sleeper#EUW');
  const { poster, msgs } = fakePoster();
  service.setLogPoster(poster);
  service.setBetChannel('g1', '777');
  // idle for hours: the regular poll backs off to every 10 minutes
  for (let i = 0; i < 6 * 6; i++) {
    clock.advance(10 * MIN);
    await service.tick();
  }
  const g = mock.startLive({ players: [{ puuid: a.puuid, team: 100, championId: 1 }] });
  clock.advance(1 * MIN);
  await service.tick();
  const round = [...msgs.values()].find((m) => m.channelId === '777');
  assert.ok(round, 'bet post on the first minute check');

  // while in game and after it, polled every tick: the result settles the round quickly
  mock.endLive(a.puuid);
  mock.play({ matchId: `EUW1_${g.gameId}`, players: [{ puuid: a.puuid, team: 100 }], winner: 100 });
  for (let i = 0; i < 3; i++) {
    clock.advance(1 * MIN);
    await service.tick();
  }
  assert.match(round!.reply.embed.title!, /won|lost|no result|remake/, round!.reply.embed.title);
});
