import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PAY_BAILOUT_LOCK_MS } from '../src/core/bets.ts';
import { runCommand } from '../src/discord/actions.ts';
import { parsePrefix } from '../src/discord/prefix.ts';
import { setup } from './helpers.ts';

const ranks = [{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'II', lp: 50, wins: 10, losses: 10 }];

test('$pay / /pay: send points, checks, bailout lock', async () => {
  const { mock, service, clock } = setup();
  mock.addAccount('Payer', 'EUW', 'EUW1', ranks);
  await service.linkUser('u1', 'EUW', 'Payer#EUW');
  const ctx = { callerId: 'u1', guildId: 'g1', canManageGuild: false };

  // parsing: mention + amount; the typed mention wins, not a replied-to user
  const req = parsePrefix('$pay <@222> 1k', '$', { ...ctx, mentionedUserId: '999' })!;
  assert.equal(req.name, 'pay');
  assert.equal(req.targetUserId, '222');
  assert.equal(req.amount, '1k');
  assert.equal(parsePrefix('$send <@222> half', '$', ctx)!.amount, 'half');

  const run = (to: string | undefined, amount: string | undefined, callerId = 'u1', extra = {}) =>
    runCommand(service, { ...ctx, callerId, style: '$', name: 'pay', targetUserId: to, amount, ...extra });

  const r = await run('u2', '300');
  assert.match(r.embed.description!, /<@u1> paid <@u2> \*\*300\*\* points/);
  assert.equal(service.bets.balance('g1', 'u1'), 700);
  assert.equal(service.bets.balance('other', 'u2'), 1300, 'new wallet: 1000 start + 300');
  await run('u2', 'half');
  assert.equal(service.bets.balance('', 'u1'), 350);

  await assert.rejects(run('u1', '10'), /can't pay yourself/);
  await assert.rejects(run('u2', '10', 'u1', { targetIsBot: true }), /Bots/);
  await assert.rejects(run(undefined, '10'), /Usage: `\$pay @user <amount>`/);
  await assert.rejects(run('u2', '351'), /from 1 to 350/);
  await assert.rejects(run('u2', '-5'), /from 1 to 350/);
  await assert.rejects(run('u1', '10', 'u2'), /Link your League account/); // u2 has no link

  // a bailout locks sending for a day
  service.repoForAdmin().setKv('bailout:u1', String(clock.now()));
  await assert.rejects(run('u2', '10'), /got a bailout/);
  clock.advance(PAY_BAILOUT_LOCK_MS + 1);
  await run('u2', 'all');
  assert.equal(service.bets.balance('', 'u1'), 0);
  await assert.rejects(run('u2', '1'), /don't have any points/);
});
