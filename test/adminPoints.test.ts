import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup } from './helpers.ts';

test('admin points: adjust floors at 0, set, add/reset all, wipe', () => {
  const { service } = setup();
  const repo = service.repoForAdmin();
  const bets = service.bets;
  assert.equal(bets.balance('g1', 'u1'), 1000);
  assert.equal(repo.walletAdjust('u1', 500, 1000), 1500);
  assert.equal(repo.walletAdjust('u1', -9999, 1000), 0);
  assert.equal(repo.walletAdjust('u2', 250, 1000), 1250); // new wallet starts at 1000 first
  repo.walletPut('u1', 4321);
  assert.equal(bets.balance('other-guild', 'u1'), 4321); // shared across servers
  assert.equal(repo.walletsAddAll(100), 2);
  assert.equal(bets.balance('', 'u2'), 1350);
  assert.equal(repo.walletsAddAll(-5000), 2);
  assert.equal(bets.balance('', 'u1'), 0);
  assert.equal(repo.walletsResetAll(1000), 2);
  assert.deepEqual(repo.walletCount(), { n: 2, total: 2000 });
  const w = repo.wipeBets();
  assert.equal(w.wallets, 2);
  assert.deepEqual(repo.walletCount(), { n: 0, total: 0 });
  assert.equal(bets.balance('', 'u1'), 1000);
});
