import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup } from './helpers.ts';

const MIN = 60_000;
const solo = [{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'II', lp: 40, wins: 10, losses: 10 }];

test('renames: picked up from new games for free; older games cannot undo them; links keep working', async () => {
  const { mock, service, clock, repo } = setup();
  const a = mock.addAccount('Old Name', 'EUW', 'EUW1', solo);
  await service.linkUser('u1', 'EUW', 'Old Name#EUW');
  await service.tick();

  clock.advance(40 * MIN);
  const older = mock.play({ players: [{ puuid: a.puuid, team: 100 }], winner: 100 });
  clock.advance(40 * MIN);
  const newer = mock.play({ players: [{ puuid: a.puuid, team: 100 }], winner: 200 });
  for (const m of [newer]) {
    const p = m.info.participants.find((x) => x.puuid === a.puuid)!;
    p.riotIdGameName = 'New Name'; p.riotIdTagline = 'NEW';
  }
  await service.tick();
  assert.equal(`${repo.getPlayer(a.puuid)!.game_name}#${repo.getPlayer(a.puuid)!.tag_line}`, 'New Name#NEW');

  // an old game fetched later (scout, /recent…) still says "Old Name": ignored
  repo.cacheMatch(older);
  assert.equal(repo.getPlayer(a.puuid)!.game_name, 'New Name');

  // the link is by PUUID: still the same account, now found by the new name
  assert.equal(service.linkedOrThrow('u1', true).puuid, a.puuid);
  assert.equal(service.findKnown('new name').puuid, a.puuid);
});

test('renames: daily account-v1 check remembers when it last ran (deploys no longer reset it)', async () => {
  const { mock, service, clock, repo } = setup();
  const a = mock.addAccount('Quiet', 'EUW', 'EUW1', solo);
  await service.linkUser('u1', 'EUW', 'Quiet#EUW');
  assert.equal(await service.refreshNamesIfDue(), 0, 'first run: due');
  assert.equal(await service.refreshNamesIfDue(), null, 'not again within a day');
  mock.renameAccount(a.puuid, 'Loud', 'EUW');
  clock.advance(25 * 3600_000);
  assert.equal(await service.refreshNamesIfDue(), 1);
  assert.equal(repo.getPlayer(a.puuid)!.game_name, 'Loud');
});
