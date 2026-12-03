import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BJ_IDLE_MS, handValue, SLOTS, slotPayout } from '../src/core/casino.ts';
import { runCommand } from '../src/discord/actions.ts';
import { parsePrefix } from '../src/discord/prefix.ts';
import { fakePoster, setup } from './helpers.ts';

/** rng values that deal these cards in order ("A", "T", "7"…; suits don't matter). */
function deck(...ranks: string[]) {
  const vals = ranks.flatMap((r) => ['A23456789TJQK'.indexOf(r) / 13 + 0.01, 0.1]);
  let i = 0;
  return () => {
    if (i >= vals.length) throw new Error('deck ran out');
    return vals[i++]!;
  };
}

test('slots: paytable pays back ~95.5% and pairs/triples pay right', () => {
  const total = SLOTS.reduce((s, x) => s + x.weight, 0);
  let rtp = 0;
  for (let a = 0; a < SLOTS.length; a++) for (let b = 0; b < SLOTS.length; b++) for (let c = 0; c < SLOTS.length; c++) {
    rtp += (SLOTS[a]!.weight * SLOTS[b]!.weight * SLOTS[c]!.weight) / total ** 3 * slotPayout([a, b, c]).mult;
  }
  assert.ok(rtp > 0.95 && rtp < 0.96, `rtp ${rtp}`);
  assert.equal(slotPayout([6, 6, 6]).mult, 250);
  assert.deepEqual(slotPayout([3, 1, 3]), { mult: 2, hit: [0, 2], symbol: SLOTS[3] });
  assert.equal(slotPayout([0, 1, 2]).mult, 0);
});

test('blackjack: hand values', () => {
  assert.deepEqual(handValue(['A0', 'K1']), { total: 21, soft: true });
  assert.deepEqual(handValue(['A0', 'A1', '90']), { total: 21, soft: true });
  assert.deepEqual(handValue(['T0', '61', 'A2']), { total: 17, soft: false });
  assert.equal(handValue(['T0', '61', '82']).total, 24);
});

test('$casino: lobby, blackjack (stand, double, natural, bust, idle), slots', async () => {
  const { service, clock } = setup();
  const { poster, msgs } = fakePoster();
  service.setLogPoster(poster);
  const casino = service.casino;
  const ctx = { callerId: 'u1', guildId: 'g1', canManageGuild: false };
  assert.equal(parsePrefix('$casino', '$', ctx)!.name, 'casino');
  assert.equal(parsePrefix('$bj', '$', ctx)!.name, 'casino');
  const lobby = await runCommand(service, { ...ctx, style: '$', name: 'casino' });
  assert.match(lobby.embed.description!, /You have \*\*1,000\*\* points/);
  assert.deepEqual((lobby.components![0] as any).components.map((b: any) => b.custom_id), ['cas:bj', 'cas:sl', 'cas:bal']);
  assert.match(JSON.stringify(lobby.embed.fields), /Rabadon's\*\* ×3 → \*\*250×/);

  // stand on 17, dealer 16 draws a 5: dealer 21 wins
  service.casinoRng = deck('T', '7', '9', '7', '5');
  let h = casino.bjStart('g1', 'c1', 'u1', '100');
  assert.equal(casino.balance('u1'), 900);
  assert.match(JSON.stringify(h.reply.embed.fields), /`9♠` `\?\?`/, 'dealer hole card hidden');
  assert.throws(() => casino.bjAction(h.id, 'u2', 's'), /not your hand/);
  let r = casino.bjAction(h.id, 'u1', 's');
  assert.match(r.embed.description!, /Dealer wins: −100/);
  assert.equal(casino.balance('u1'), 900);
  assert.equal((r.components![0] as any).components[0].custom_id, 'cas:bja:u1:100');
  // a finished hand doesn't move
  assert.match(casino.bjAction(h.id, 'u1', 'h').embed.description!, /Dealer wins/);

  // double on 11, draw a 10; dealer 17 stands: win 2× the doubled 200
  service.casinoRng = deck('5', '6', 'T', '7', 'K');
  h = casino.bjStart('g1', 'c1', 'u1', '100');
  r = casino.bjAction(h.id, 'u1', 'd');
  assert.match(r.embed.title!, /doubled/);
  assert.match(r.embed.description!, /You win: \*\*\+200\*\*/);
  assert.equal(casino.balance('u1'), 900 - 200 + 400);

  // natural: 3:2
  service.casinoRng = deck('A', 'K', '9', '7');
  h = casino.bjStart('g1', 'c1', 'u1', '100');
  assert.match(h.reply.embed.description!, /Blackjack!\*\* Pays 3:2: \*\*\+150\*\*/);
  assert.equal(casino.balance('u1'), 1100 + 150);

  // hit to bust
  service.casinoRng = deck('T', '6', '9', '7', 'Q');
  h = casino.bjStart('g1', 'c1', 'u1', '50');
  r = casino.bjAction(h.id, 'u1', 'h');
  assert.match(r.embed.description!, /Bust: −50/);
  assert.equal(casino.balance('u1'), 1200);

  // a hand left alone stands after 10 minutes and its post is updated
  service.casinoRng = deck('T', '9', 'T', '7');
  h = casino.bjStart('g1', 'c1', 'u1', '100');
  const mid = await poster.send('c1', h.reply);
  casino.setMessage(h.id, 'c1', mid);
  clock.advance(BJ_IDLE_MS + 1000);
  await service.lpTick();
  const edited = [...msgs.values()].find((m) => m.channelId === 'c1')!;
  assert.match(edited.reply.embed.description!, /You win: \*\*\+100\*\* \*\(stood after 10 min idle\)\*/);
  assert.equal(casino.balance('u1'), 1300);

  // can't bet more than you have
  assert.throws(() => casino.bjStart('g1', 'c1', 'u1', '99999'), /from 1 to 1,300/);

  // slots: three Rabadon's
  service.casinoRng = () => 0.99;
  const s = await casino.spin('g1', 'c1', 'u1', '10');
  assert.match(s.embed.description!, /JACKPOT!\*\* Rabadon's ×3 pays \*\*250×\*\*: \*\*\+2,490\*\*/);
  assert.equal(casino.balance('u1'), 1300 + 2490);
  assert.equal(s.files[0]!.name, 'slots.png');
  assert.equal(s.embed.image!.url, 'attachment://slots.png');
  assert.equal((s.components![0] as any).components[0].custom_id, 'cas:sla:u1:10');
  // no match
  const seq = [0.1, 0.5, 0.95];
  let k = 0;
  service.casinoRng = () => seq[k++ % 3]!;
  const miss = await casino.spin('g1', 'c1', 'u1', '100');
  assert.match(miss.embed.description!, /No match: −100/);
  assert.equal(casino.balance('u1'), 3690);

  const lobby2 = casino.lobby('u1');
  assert.match(lobby2.embed.description!, /Casino so far: 7 games · \*\*\+2,690\*\* net · best \+2,490/);
});
