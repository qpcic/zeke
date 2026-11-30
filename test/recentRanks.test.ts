import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.ts';

test('/recent: team average ranks, looked up at most 10 at a time, then cached', async () => {
  const { mock, service, clock } = setup();
  const r = (tier: string) => [{ queueType: 'RANKED_SOLO_5x5', tier, rank: 'II', lp: 40, wins: 10, losses: 10 }];
  const me = mock.addAccount('Mainacc', 'EUW', 'EUW1', r('EMERALD'));
  const blue = [0, 1, 2, 3].map((i) => mock.addAccount(`Blue${i}`, 'EUW', 'EUW1', r('PLATINUM')));
  const red = [0, 1, 2].map((i) => mock.addAccount(`Reds${i}`, 'EUW', 'EUW1', r('DIAMOND')));
  await service.linkUser('u1', 'EUW', 'Mainacc#EUW');
  clock.advance(40 * 60_000);
  mock.play({ players: [{ puuid: me.puuid, team: 100 }, ...blue.map((b) => ({ puuid: b.puuid, team: 100 as const })), ...red.map((x) => ({ puuid: x.puuid, team: 200 as const }))], winner: 100 });
  const before = mock.calls.length;
  const rep = await service.recent(service.linkedOrThrow('u1', true));
  const lookups = mock.calls.slice(before).filter((c) => c.includes('/league/')).length;
  assert.ok(lookups <= 10 && lookups >= 8, `lookups ${lookups}`);
  assert.equal(rep.files[0]!.name, 'scoreboard.png');
  if (process.env.WRITE_PNG) writeFileSync('/tmp/recent.png', rep.files[0]!.data);
  const again = mock.calls.length;
  await service.recent(service.linkedOrThrow('u1', true));
  assert.equal(mock.calls.slice(again).filter((c) => c.includes('/league/')).length, 0, 'second time: ranks cached');
});
