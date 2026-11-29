import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignRoles, roleCounts } from '../src/core/liveRoles.ts';
import { setup } from './helpers.ts';

test('/live roles: champion habits + Smite, one of each role per team', () => {
  // Ahri 103 mid, Thresh 412 support, Jinx 222 bot, Darius 122 top, Lee Sin 64 jungle (and sometimes top)
  const counts = roleCounts([
    { championId: 103, role: 'MIDDLE', n: 50 }, { championId: 412, role: 'UTILITY', n: 40 },
    { championId: 222, role: 'BOTTOM', n: 60 }, { championId: 122, role: 'TOP', n: 30 },
    { championId: 64, role: 'JUNGLE', n: 20 }, { championId: 64, role: 'TOP', n: 5 },
  ]);
  const team = [
    { championId: 412, spells: [4, 3] }, { championId: 103, spells: [4, 14] }, { championId: 64, spells: [4, 11] },
    { championId: 222, spells: [4, 7] }, { championId: 122, spells: [4, 12] },
  ];
  assert.deepEqual(assignRoles(team, counts), ['UTILITY', 'MIDDLE', 'JUNGLE', 'BOTTOM', 'TOP']);
  // an unknown champion with Smite is the jungler; two "mid" champions: one goes elsewhere
  const odd = [
    { championId: 9999, spells: [4, 11] }, { championId: 103, spells: [4, 14] }, { championId: 103, spells: [4, 12] },
    { championId: 222, spells: [4, 7] }, { championId: 412, spells: [4, 3] },
  ];
  const r = assignRoles(odd, counts);
  assert.equal(r[0], 'JUNGLE');
  assert.equal(new Set(r).size, 5);
  assert.deepEqual(assignRoles(team.slice(0, 3), counts), [null, null, null], 'not five: unchanged');
});

test('/live roles: counts come from stored games, no API calls', async () => {
  const { mock, service, clock, repo } = setup();
  const a = mock.addAccount('Mid Main', 'EUW', 'EUW1', []);
  await service.linkUser('u1', 'EUW', 'Mid Main#EUW');
  clock.advance(40 * 60_000);
  mock.play({ players: [{ puuid: a.puuid, team: 100, role: 'MIDDLE', champion: 'Ahri' }], winner: 100 });
  await service.tick();
  const rows = repo.championRoleCounts();
  assert.ok(rows.some((r) => r.role === 'MIDDLE' && r.n >= 1));
  assert.ok(rows.every((r) => ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'].includes(r.role)));
});
