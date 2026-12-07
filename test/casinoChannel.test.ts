import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runCommand } from '../src/discord/actions.ts';
import { parsePrefix } from '../src/discord/prefix.ts';
import { setup } from './helpers.ts';

const RANKS = 'A23456789TJQK';
/** casinoRng that deals these ranks in order (each card takes a rank draw, then a suit draw). */
function deck(...ranks: string[]): () => number {
  const vals = ranks.flatMap((r) => [(RANKS.indexOf(r) + 0.5) / 13, 0]);
  let i = 0;
  return () => vals[i++ % vals.length]!;
}

test('blackjack: ties push (21s too), a dealer 22 pushes, 6:5 naturals, one loss empties the Dark Seal', async () => {
  const { service } = setup();
  const casino = service.casino;
  // you: T 6, hit 5 = 21 · dealer: 9 7, draws 5 = 21
  service.casinoRng = deck('T', '6', '9', '7', '5', '5');
  let h = await casino.bjStart('g1', 'c1', 'u1', '100');
  let r = await casino.bjAction(h.id, 'u1', 'h');
  assert.match(r.embed.description!, /Push: your 100 back/);

  // 20 vs 20 is a push
  service.casinoRng = deck('T', 'Q', 'K', 'J');
  h = await casino.bjStart('g1', 'c1', 'u1', '100');
  r = await casino.bjAction(h.id, 'u1', 's');
  assert.match(r.embed.description!, /Push: your 100 back/);

  // you stand on 20; dealer 9 7 draws a 6 = 22: a push, not a dealer bust
  service.casinoRng = deck('T', 'K', '9', '7', '6');
  h = await casino.bjStart('g1', 'c1', 'u1', '100');
  r = await casino.bjAction(h.id, 'u1', 's');
  assert.match(r.embed.description!, /Dealer 22 is a push: your 100 back/);
  // dealer 9 7 draws a 7 = 23: you win
  service.casinoRng = deck('T', 'K', '9', '7', '7');
  h = await casino.bjStart('g1', 'c1', 'u1', '100');
  r = await casino.bjAction(h.id, 'u1', 's');
  assert.match(r.embed.description!, /Dealer busts: won \*\*200\*\*/);

  // 6:5 natural; build stacks, then one loss takes them all
  service.casinoRng = deck('A', 'K', '9', '7');
  h = await casino.bjStart('g1', 'c1', 'u5', '100');
  assert.match(h.reply.embed.description!, /Blackjack!\*\* Won \*\*220\*\*/);
  assert.equal(casino.seal('u5'), 1);
  service.casinoRng = deck('T', '9', 'T', '7');
  await casino.bjAction((await casino.bjStart('g1', 'c1', 'u5', '10')).id, 'u5', 's');
  assert.equal(casino.seal('u5'), 2);
  service.casinoRng = deck('T', '7', 'T', '9');
  await casino.bjAction((await casino.bjStart('g1', 'c1', 'u5', '10')).id, 'u5', 's');
  assert.equal(casino.seal('u5'), 0);
});

test('$casino #channel: games only start there; Manage Server to set; anywhere undoes it', async () => {
  const { service } = setup();
  const casino = service.casino;
  const ctx = { callerId: 'u1', guildId: 'g1', canManageGuild: false };

  // parsing
  const set = parsePrefix('$casino <#555>', '$', { ...ctx, mentionedChannelId: '555' })!;
  assert.deepEqual([set.name, set.channelId, set.off], ['casino', '555', undefined]);
  assert.equal(parsePrefix('$casino anywhere', '$', ctx)!.off, true);
  assert.equal(parsePrefix('$casino stats', '$', ctx)!.channelId, undefined);

  // needs Manage Server
  await assert.rejects(runCommand(service, { ...ctx, style: '$', name: 'casino', channelId: '555' }), /Manage Server/);
  const ok = await runCommand(service, { ...ctx, canManageGuild: true, style: '$', name: 'casino', channelId: '555' });
  assert.match(ok.embed.description!, /only work in <#555>/);
  assert.equal(service.casinoChannel('g1'), '555');

  // lobby, blackjack and slots elsewhere are refused; in the casino channel they work
  await assert.rejects(runCommand(service, { ...ctx, style: '$', name: 'casino', inChannelId: '999' }), /only open in <#555>/);
  await assert.rejects(casino.bjStart('g1', '999', 'u1', '100'), /only open in <#555>/);
  await assert.rejects(casino.spin('g1', '999', 'u1', '100'), /only open in <#555>/);
  const lobby = await runCommand(service, { ...ctx, style: '$', name: 'casino', inChannelId: '555' });
  assert.match(lobby.embed.description!, /points/);
  service.casinoRng = deck('T', '7', '9', '8', '5');
  const h = await casino.bjStart('g1', '555', 'u1', '100');
  // stats work anywhere
  await runCommand(service, { ...ctx, style: '$', name: 'casino', casinoView: 'stats', inChannelId: '999' });

  // a hand started before a channel change can still be finished
  await runCommand(service, { ...ctx, canManageGuild: true, style: '$', name: 'casino', channelId: '777' });
  const r = await casino.bjAction(h.id, 'u1', 's');
  assert.match(r.embed.description!, /Dealer wins|You win|Push|Dealer busts/);

  // anywhere: open again
  const any = await runCommand(service, { ...ctx, canManageGuild: true, style: '$', name: 'casino', off: true });
  assert.match(any.embed.title!, /open everywhere/);
  assert.equal(service.casinoChannel('g1'), null);
  await casino.bjStart('g1', '999', 'u1', '10');
});
