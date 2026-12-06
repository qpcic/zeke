import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BJ_IDLE_MS } from '../src/core/casino.ts';
import { parsePrefix } from '../src/discord/prefix.ts';
import { setup } from './helpers.ts';

// the coin: rng < 0.5 is heads
const HEADS = () => 0.1;
const TAILS = () => 0.9;

test('$coinflip parsing: solo with a call, a duel, open to anyone', () => {
  const ctx = { callerId: 'u1', guildId: 'g1', canManageGuild: false };
  const solo = parsePrefix('$coinflip 500 tails', '$', ctx)!;
  assert.equal(solo.name, 'coinflip');
  assert.equal(solo.amount, '500');
  assert.equal(solo.coinSide, 'tails');
  const duel = parsePrefix('$cf <@222222222222222222> 1k', '$', ctx)!;
  assert.equal(duel.targetUserId, '222222222222222222');
  assert.equal(duel.amount, '1k');
  const open = parsePrefix('$flip open 300', '$', ctx)!;
  assert.equal(open.coinOpen, true);
  assert.equal(open.amount, '300');
});

test('coinflip solo: call it right for 2×, wrong loses the bet; flip again buttons', async () => {
  const { service } = setup();
  const casino = service.casino;
  service.casinoRng = HEADS;
  const win = await casino.coinflipSolo('g1', 'c1', 'u1', '100', 'heads');
  assert.match(win.embed.description!, /called \*\*heads\*\* for \*\*100\*\*: it's \*\*heads\*\*!/);
  assert.match(win.embed.description!, /Won \*\*200\*\*/);
  assert.equal(casino.balance('u1'), 1100);
  assert.equal(win.files[0]!.name, 'coin.png');
  const again = (win.components![0] as any).components;
  assert.deepEqual(again.map((b: any) => b.custom_id), ['cas:cfh:u1:100', 'cas:cft:u1:100']);
  const lose = await casino.coinflipSolo('g1', 'c1', 'u1', '100', 'tails');
  assert.match(lose.embed.description!, /Lost −100/);
  assert.equal(casino.balance('u1'), 1000);
});

test('coinflip duel: only the challenged player accepts; the winner takes both stakes', async () => {
  const { service } = setup();
  const casino = service.casino;
  const post = casino.coinflipChallenge('g1', 'c1', 'u1', '200', 'u2');
  assert.equal(post.content, '<@u2>', 'the duel pings the player');
  assert.match(post.embed.description!, /<@u1> challenges <@u2> to a coinflip for \*\*200\*\*/);
  assert.equal(casino.balance('u1'), 800, 'the stake is in');
  const id = Number((post.components![0] as any).components[0].custom_id.split(':')[2]);
  await assert.rejects(casino.coinflipAccept(id, 'u3'), /for someone else/);
  await assert.rejects(casino.coinflipAccept(id, 'u1'), /can't accept your own/);
  service.casinoRng = TAILS; // u2 is tails
  const done = await casino.coinflipAccept(id, 'u2');
  assert.match(done.embed.description!, /it's \*\*tails\*\*!/);
  assert.match(done.embed.description!, /🏆 <@u2> wins \*\*400\*\* · <@u1> −200/);
  assert.equal(done.content, '', 'the result doesn\'t ping again');
  assert.equal(casino.balance('u2'), 1200);
  assert.equal(casino.balance('u1'), 800);
  // clicking it again changes nothing
  await casino.coinflipAccept(id, 'u2');
  assert.equal(casino.balance('u2'), 1200);
  assert.throws(() => casino.coinflipChallenge('g1', 'c1', 'u1', '10', 'u1'), /against yourself/);
});

test('coinflip open: anyone but the challenger; decline, cancel and expiry refund', async () => {
  const { service, clock } = setup();
  const casino = service.casino;
  const open = casino.coinflipChallenge('g1', 'c1', 'u1', '100', null);
  assert.equal(open.content, undefined, 'nobody to ping');
  const id = Number((open.components![0] as any).components[0].custom_id.split(':')[2]);
  service.casinoRng = HEADS; // the challenger is heads
  await casino.coinflipAccept(id, 'u3');
  assert.equal(casino.balance('u1'), 1100);
  assert.equal(casino.balance('u3'), 900);

  // declined by the challenged player
  const duel = casino.coinflipChallenge('g1', 'c1', 'u1', '300', 'u2');
  const did = Number((duel.components![0] as any).components[0].custom_id.split(':')[2]);
  await assert.rejects(casino.coinflipCancel(did, 'u9'), /Only the two players/);
  const declined = await casino.coinflipCancel(did, 'u2');
  assert.match(declined.embed.description!, /<@u2> declined: <@u1> gets the \*\*300\*\* back/);
  assert.equal(casino.balance('u1'), 1100);

  // nobody takes it: refunded by the sweep, and a late click just shows it's off
  const late = casino.coinflipChallenge('g1', 'c1', 'u1', '500', null);
  const lid = Number((late.components![0] as any).components[0].custom_id.split(':')[2]);
  assert.equal(casino.balance('u1'), 600);
  clock.advance(BJ_IDLE_MS + 1000);
  await service.lpTick();
  assert.equal(casino.balance('u1'), 1100);
  const after = await casino.coinflipAccept(lid, 'u3');
  assert.match(after.embed.description!, /Nobody took it in time/);
  assert.equal(casino.balance('u3'), 900, 'no stake taken for an expired flip');
});
