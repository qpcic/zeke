import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LOTTO_PER_GAME } from '../src/core/service.ts';
import { setup } from './helpers.ts';

const MIN = 60_000;
const rank = [{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'II', lp: 50, wins: 10, losses: 10 }];

async function server() {
  const t = setup();
  const { mock, service } = t;
  const a = mock.addAccount('Alpha', 'EUW', 'EUW1', rank);
  const b = mock.addAccount('Bravo', 'EUW', 'EUW1', rank);
  const c = mock.addAccount('Charlie', 'EUW', 'EUW1', rank);
  for (const n of ['Alpha', 'Bravo', 'Charlie']) await service.addPlayer('g1', 'EUW', `${n}#EUW`);
  await service.linkUser('ua', 'EUW', 'Alpha#EUW');
  await service.linkUser('ub', 'EUW', 'Bravo#EUW'); // Charlie isn't linked: tickets, but can't win
  await service.tick();
  return { ...t, a, b, c };
}

async function games(t: Awaited<ReturnType<typeof server>>, puuid: string, n: number, remake = false) {
  for (let i = 0; i < n; i++) {
    t.clock.advance(40 * MIN);
    t.mock.play({ players: [{ puuid, team: 100 }], winner: 100, remake });
    for (let k = 0; k < 3; k++) { t.clock.advance(MIN); await t.service.tick(); }
  }
}

const allDay = (t: { clock: { now(): number } }, key = '2099-01-01') => ({ from: 0, to: t.clock.now() + 1, key, label: 'Test day' });

test('lotto: a ticket per recap game (no remakes), 4444 per game, only linked players can win', async () => {
  const t = await server();
  await games(t, t.a.puuid, 3);
  await games(t, t.b.puuid, 1);
  await games(t, t.c.puuid, 2);
  await games(t, t.a.puuid, 1, true); // a remake: no ticket
  const entries = await t.service.lottoEntries('g1', allDay(t));
  assert.deepEqual(entries.map((e) => [e.player.game_name, e.tickets, e.users.length > 0]), [['Alpha', 3, true], ['Charlie', 2, false], ['Bravo', 1, true]]);

  // the draw: Alpha and Bravo share 4 winnable tickets; rng 0.1 lands on Alpha
  t.service.casinoRng = () => 0.1;
  const before = t.service.bets.balance('', 'ua');
  const r = await t.service.drawLotto('g1', allDay(t));
  assert.ok(r);
  const pot = 6 * LOTTO_PER_GAME;
  assert.match(r!.embed.description!, new RegExp(`<@ua> wins \\*\\*${pot.toLocaleString('en-US')}\\*\\* with \\*\\*Alpha\\*\\*: 3 of 4 tickets \\(75%\\)`));
  assert.equal(t.service.bets.balance('', 'ua'), before + pot);
  assert.equal(r!.files[0]!.name, 'lotto.png');
  // the same day is never drawn twice
  assert.equal(await t.service.drawLotto('g1', allDay(t)), null);
  assert.equal(t.service.bets.balance('', 'ua'), before + pot);
});

test('lotto: nobody linked rolls the pot over to the next draw; $lotto shows the pot and chances', async () => {
  const t = await server();
  await games(t, t.c.puuid, 2); // only Charlie (not linked) played
  const r = await t.service.drawLotto('g1', allDay(t, '2099-01-01'));
  assert.match(r!.embed.description!, /rolls over to tomorrow/);
  assert.equal(t.service.lottoRollover('g1'), 2 * LOTTO_PER_GAME);

  // next day: Bravo plays once and wins the day's pot plus the rollover
  const from = t.clock.now();
  await games(t, t.b.puuid, 1);
  const state = await t.service.lottoReply('g1');
  assert.match(state.embed.description!, /Pot: \*\*/);
  assert.equal(state.files[0]!.name, 'lotto.png');
  t.service.casinoRng = () => 0.5;
  const before = t.service.bets.balance('', 'ub');
  const r2 = await t.service.drawLotto('g1', { from, to: t.clock.now() + 1, key: '2099-01-02', label: 'Day 2' });
  assert.match(r2!.embed.description!, /<@ub> wins/);
  assert.equal(t.service.bets.balance('', 'ub'), before + 3 * LOTTO_PER_GAME);
  assert.equal(t.service.lottoRollover('g1'), 0);
});
