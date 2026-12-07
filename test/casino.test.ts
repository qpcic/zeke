import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BJ_IDLE_MS, handValue } from '../src/core/casino.ts';
import { SYMBOLS } from '../src/core/slots.ts';

/** rng values that draw exactly this grid (3 rows of 5 symbol keys), reel by reel. */
function gridRng(...rows: string[]) {
  const cells = rows.map((r) => r.split(' '));
  const vals: number[] = [];
  for (let reel = 0; reel < 5; reel++) {
    const pool = SYMBOLS.filter((x) => (x.key !== 'W' && x.key !== 'TE') || (reel >= 1 && reel <= 3));
    const total = pool.reduce((n, x) => n + x.weight, 0);
    for (let row = 0; row < 3; row++) {
      let acc = 0;
      for (const x of pool) {
        if (x.key === cells[row]![reel]) { vals.push((acc + x.weight / 2) / total); break; }
        acc += x.weight;
      }
    }
  }
  let i = 0;
  return () => vals[i++ % vals.length]!;
}
// reels 1 and 2 share no item on any payline and there's no Mejai's: nothing pays
const LOSE = ['LS DG PX IE BF', 'CL SP IE LS PX', 'ZH AT LS PX CL'];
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
  assert.deepEqual((lobby.components![0] as any).components.map((b: any) => b.custom_id), ['cas:bj', 'cas:sl', 'cas:bal', 'cas:stats']);
  assert.match(lobby.embed.fields![2]!.value, /^🌈Demon King's Crown \*\*2500\*\* · 🌈Golden Spatula/, 'the Crown is the top prize');
  assert.match(lobby.embed.fields![1]!.name, /jackpot pot 10,000/);

  // stand on 17, dealer 16 draws a 5: dealer 21 wins
  service.casinoRng = deck('T', '7', '9', '7', '5');
  let h = await casino.bjStart('g1', 'c1', 'u1', '100');
  assert.equal(casino.balance('u1'), 900);
  assert.equal(h.reply.files[0]!.name, 'blackjack.png', 'the table is a picture');
  assert.equal(h.reply.embed.image!.url, 'attachment://blackjack.png');
  assert.match(h.reply.embed.description!, /Dark Seal \*\*0\/10\*\*: a win here pays \+0%/);
  await assert.rejects(casino.bjAction(h.id, 'u2', 's'), /not your hand/);
  let r = await casino.bjAction(h.id, 'u1', 's');
  assert.match(r.embed.description!, /Dealer wins: −100/);
  assert.equal(casino.balance('u1'), 900);
  assert.equal((r.components![0] as any).components[0].custom_id, 'cas:bja:u1:100');
  // a finished hand doesn't move
  assert.match((await casino.bjAction(h.id, 'u1', 'h')).embed.description!, /Dealer wins/);

  // double on 11, draw a 10; dealer 17 stands: win 2× the doubled 200 (no Dark Seal stacks yet)
  service.casinoRng = deck('5', '6', 'T', '7', 'K');
  h = await casino.bjStart('g1', 'c1', 'u1', '100');
  r = await casino.bjAction(h.id, 'u1', 'd');
  assert.match(r.embed.title!, /doubled/);
  assert.match(r.embed.description!, /You win: won \*\*400\*\*/);
  assert.match(r.embed.description!, /Dark Seal \+1 → \*\*1\/10\*\* stacks \(wins \+10%\)/);
  assert.equal(casino.balance('u1'), 900 - 200 + 400);
  assert.equal(casino.seal('u1'), 1);

  // natural: 6:5, and 1 Dark Seal stack makes the 120 winnings 132
  service.casinoRng = deck('A', 'K', '9', '7');
  h = await casino.bjStart('g1', 'c1', 'u1', '100');
  assert.match(h.reply.embed.description!, /Blackjack!\*\* Won \*\*232\*\* \(Dark Seal \+10%\)/);
  assert.equal(casino.balance('u1'), 1100 - 100 + 232);
  assert.equal(casino.seal('u1'), 2);

  // hit to bust: a loss takes every stack
  service.casinoRng = deck('T', '6', '9', '7', 'Q');
  h = await casino.bjStart('g1', 'c1', 'u1', '50');
  r = await casino.bjAction(h.id, 'u1', 'h');
  assert.match(r.embed.description!, /Bust: −50/);
  assert.match(r.embed.description!, /Dark Seal -2 → \*\*0\/10\*\*/);
  assert.equal(casino.balance('u1'), 1182);
  assert.equal(casino.seal('u1'), 0);

  // a hand left alone stands after 10 minutes and its post is updated
  service.casinoRng = deck('T', '9', 'T', '7');
  h = await casino.bjStart('g1', 'c1', 'u1', '100');
  const mid = await poster.send('c1', h.reply);
  casino.setMessage(h.id, 'c1', mid);
  clock.advance(BJ_IDLE_MS + 1000);
  await service.lpTick();
  const edited = [...msgs.values()].find((m) => m.channelId === 'c1')!;
  assert.match(edited.reply.embed.description!, /You win: won \*\*200\*\* \*\(stood after 10 min idle\)\*/);
  assert.equal(casino.balance('u1'), 1282);

  // can't bet more than you have
  await assert.rejects(casino.bjStart('g1', 'c1', 'u1', '99999'), /from 1 to 1,315/);

  // slots: Demon King's Crowns on reels 1 and 5, Guardian Angels between: 10 lines × 5 Crowns
  service.casinoRng = gridRng('DK W W W DK', 'DK W W W DK', 'DK W W W DK');
  await assert.rejects(casino.bjStart('g1', 'c1', 'u1', '0'), /whole number/);
  await assert.rejects(casino.spin('g1', 'c1', 'u1', '5'), /at least 10/);
  const s = await casino.spin('g1', 'c1', 'u1', '10');
  assert.match(s.embed.description!, /BIG WIN: 250,000/, s.embed.description);
  assert.equal(casino.balance('u1'), 1282 + 249_990);
  assert.equal(s.files[0]!.name, 'slots.png');
  assert.equal(s.embed.image!.url, 'attachment://slots.png');
  assert.equal((s.components![0] as any).components[0].custom_id, 'cas:sla:u1:10');
  const change = (s.components![0] as any).components[1];
  assert.equal(change.label, '✏️ Change bet');
  assert.equal(change.custom_id, 'cas:chg:u1:10');
  assert.equal(change.disabled, false);
  assert.equal(casino.pot(), 10_001, 'pot grew by 10% of the bet');
  // everything Long Sword pays 10 lines × 40 too; a grid of Mejai's is the jackpot (and free spins)
  let k = 0;
  service.casinoRng = () => (k++ < 15 ? 0.99 : 0.01); // base spin all Mejai's, free spins all Long Sword
  const jp = await casino.spin('g1', 'c1', 'u1', '100');
  assert.match(jp.embed.description!, /JACKPOT! 10,0\d\d points!/);
  assert.match(jp.embed.description!, /15 Mejai's!\*\* 25 free spins/);
  assert.equal(casino.pot(), 10_000, 'pot starts again');
  const after = casino.balance('u1');
  assert.ok(after > 251_305 + 10_000, `${after}`);

  const lobby2 = await casino.lobby('u1');
  assert.match(lobby2.embed.description!, /Casino so far: 7 games/);
});

test('$casino stats: totals, house, biggest wins, jackpots and pot progress', async () => {
  const { service } = setup();
  const casino = service.casino;
  const ctx = { callerId: 'u1', guildId: 'g1', canManageGuild: false };
  assert.equal(parsePrefix('$casino stats', '$', ctx)!.casinoView, 'stats');
  assert.equal(parsePrefix('$casino jackpot', '$', ctx)!.casinoView, 'stats');
  assert.equal(parsePrefix('$casino', '$', ctx)!.casinoView, undefined);
  let r = await runCommand(service, { ...ctx, style: '$', name: 'casino', casinoView: 'stats' });
  assert.match(r.embed.description!, /Nobody has played yet/);
  assert.match(r.embed.fields![0]!.value, /Pot: \*\*10,000\*\* points · 0 spins since/);
  assert.match(r.embed.fields![0]!.value, /No jackpot hit yet/);

  // u1: a losing spin, then a jackpot; u2: a blackjack; u3: a losing spin
  service.casinoRng = gridRng(...LOSE);
  await casino.spin('g1', 'c1', 'u1', '100');
  let k = 0;
  service.casinoRng = () => (k++ < 15 ? 0.99 : 0.01);
  await casino.spin('g1', 'c1', 'u1', '100');
  service.casinoRng = deck('A', 'K', '9', '7');
  await casino.bjStart('g1', 'c1', 'u2', '200');
  service.casinoRng = gridRng(...LOSE);
  await casino.spin('g1', 'c1', 'u3', '50');

  r = casino.statsReply();
  assert.match(r.embed.description!, /\*\*4\*\* games by \*\*3\*\* players · \*\*450\*\* points bet/);
  assert.match(r.embed.description!, /The house is down/);
  assert.match(r.embed.description!, /🎰 Slots: \*\*3\*\* games .* · 1 free spin rounds/);
  assert.match(r.embed.description!, /🃏 Blackjack: \*\*1\*\* games .* · 1 blackjacks/);
  const jp = r.embed.fields!.find((f) => f.name === '💰 Jackpot')!.value;
  assert.match(jp, /\*\*1\*\* jackpot hit · 10,0\d\d points paid/);
  assert.match(jp, /<@u1> won \*\*10,0\d\d\*\*/);
  assert.match(jp, /1 spin since the last jackpot/);
  assert.match(jp, /`░{12}` 0% of the usual wait/);
  const big = r.embed.fields!.find((f) => f.name === '💥 Biggest wins')!.value;
  assert.match(big.split('\n')[0]!, /🥇 <@u1> 🎰/);
  assert.match(big, /<@u2> 🃏 \*\*\+300\*\* on 200/);
  assert.match(r.embed.fields!.find((f) => f.name === '📈 Up the most')!.value, /🥇 <@u1>/);
  assert.match(r.embed.fields!.find((f) => f.name === '📉 Down the most')!.value, /<@u3> \*\*−50\*\*/);
});

test('$casino: the server\'s biggest slots win is the panel picture; $admin casino clear wipes it all', async () => {
  const { service } = setup();
  const casino = service.casino;
  let lobby = await casino.lobby('u1', '$', 'g1');
  assert.equal(lobby.files.length, 0, 'no record yet');
  // a small win and a big one in g1, a win in g2
  service.casinoRng = gridRng('LS LS LS PX CL', 'CL ZH IE LS PX', 'ZH IE LS PX CL');
  await casino.spin('g1', 'c1', 'u1', '100');
  service.casinoRng = gridRng('DK W W W DK', 'CL ZH IE LS PX', 'ZH IE LS PX CL');
  await casino.spin('g1', 'c1', 'u2', '10');
  service.casinoRng = gridRng('IE IE IE PX CL', 'CL ZH IE LS PX', 'ZH IE LS PX CL');
  await casino.spin('g2', 'c2', 'u3', '100');
  lobby = await casino.lobby('u1', '$', 'g1');
  assert.equal(lobby.files[0]!.name, 'record.png');
  assert.equal(lobby.embed.image!.url, 'attachment://record.png');
  assert.match(lobby.embed.description!, /🏆 Server record: <@u2> won \*\*25,\d{3}\*\* on a 10 bet/);
  const g2 = await casino.lobby('u1', '$', 'g2');
  assert.match(g2.embed.description!, /Server record: <@u3>/, 'each server has its own record');

  // an open blackjack hand gets its bet back; everything else is gone
  service.casinoRng = deck('T', '7', '9', '7');
  await casino.bjStart('g1', 'c1', 'u4', '300');
  assert.equal(casino.balance('u4'), 700);
  const r = casino.clearAll();
  assert.deepEqual(r, { games: 4, refunded: 1 });
  assert.equal(casino.balance('u4'), 1000);
  assert.ok(casino.balance('u2') > 1000 - 10 + 25_000, 'balances stay');
  assert.equal(casino.pot(), 10_000);
  assert.match(casino.statsReply().embed.description!, /Nobody has played yet/);
  assert.equal((await casino.lobby('u1', '$', 'g1')).files.length, 0);
});

test("$casino: Gambler's Blade gives 5 free spins at that bet, then it's back to paying", async () => {
  const { service } = setup();
  const casino = service.casino;
  // reel 1 top is the Blade, everything else Long Sword: that spin pays nothing
  service.casinoRng = gridRng('GB LS LS LS LS', 'LS LS LS LS LS', 'LS LS LS LS LS');
  const hit = await casino.spin('g1', 'c1', 'u1', '200');
  assert.match(hit.embed.description!, /GAMBLER'S BLADE/);
  assert.match(hit.embed.description!, /next \*\*5 spins are free\*\* at 200/);
  assert.equal(casino.balance('u1'), 800, 'the bet is gone, nothing paid');
  assert.deepEqual(casino.blade('u1'), { bet: 200, left: 5 });
  assert.equal((hit.components![0] as any).components[0].label, '🗡️ Free spin · 5 left');
  assert.equal((hit.components![0] as any).components[1].disabled, true, 'no changing the bet during Blade spins');
  // the 5 free spins: no cost, paid at 200 whatever amount is asked for; a losing grid stays losing
  service.casinoRng = gridRng(...LOSE);
  for (let i = 4; i >= 0; i--) {
    const r = await casino.spin('g1', 'c1', 'u1', '50000');
    assert.match(r.embed.description!, /free spin at \*\*200\*\*/);
    assert.match(r.embed.description!, i ? new RegExp(`\\*\\*${i}\\*\\* left`) : /that was the last one/);
  }
  assert.equal(casino.blade('u1'), null);
  assert.ok(casino.balance('u1') >= 800, 'free spins never cost anything');
  // back to normal: a losing 100 spin costs 100
  const before = casino.balance('u1');
  const normal = await casino.spin('g1', 'c1', 'u1', '100');
  assert.equal(casino.balance('u1'), before - 100);
  assert.match(normal.embed.description!, /<@u1> bet \*\*100\*\*/);
});

test('blackjack split: two hands played in turn, paid on their own, Dark Seal per hand', async () => {
  const { service } = setup();
  const casino = service.casino;
  // 8 8 vs dealer 10 7: split; hand 1 gets a 3 (11) and doubles into a 10 (21); hand 2 gets a 10 (18), stands
  service.casinoRng = deck('8', '8', 'T', '7', '3', 'T', 'T');
  const h = await casino.bjStart('g1', 'c1', 'u1', '100');
  const buttons = (h.reply.components![0] as any).components;
  assert.deepEqual(buttons.map((b: any) => b.label), ['Hit', 'Stand', 'Double · 100', 'Split · 100']);
  assert.equal(buttons[3].disabled, false);
  let r = await casino.bjAction(h.id, 'u1', 'p');
  assert.equal(casino.balance('u1'), 800, 'the split costs another 100');
  assert.match(r.embed.title!, /split/);
  assert.match(r.embed.description!, /Playing hand 1 of 2/);
  assert.equal((r.components![0] as any).components.length, 3, 'no second split');
  r = await casino.bjAction(h.id, 'u1', 'd'); // hand 1: 8 3 + 10 = 21, doubled
  assert.match(r.embed.description!, /Playing hand 2 of 2/);
  assert.equal(casino.balance('u1'), 700);
  r = await casino.bjAction(h.id, 'u1', 's'); // hand 2: 18; dealer 17 stands
  assert.match(r.embed.description!, /Hand 1: ✅ won \*\*400\*\*/);
  assert.match(r.embed.description!, /Hand 2: ✅ won \*\*200\*\*/);
  assert.match(r.embed.description!, /Total: won \*\*600\*\*/);
  assert.equal(casino.balance('u1'), 700 + 600);
  assert.equal(casino.seal('u1'), 2, 'two winning hands: +2');
  assert.equal((r.components![0] as any).components[0].custom_id, 'cas:bja:u1:100', 'deal again at the opening bet');

  // split aces: one card each, both stand at once; 21 after a split is a plain win, not 3:2
  service.casinoRng = deck('A', 'A', '9', '7', 'K', '5', '2');
  const a = await casino.bjStart('g1', 'c1', 'u2', '100');
  r = await casino.bjAction(a.id, 'u2', 'p'); // A K = 21, A 5 = 16; dealer 16 draws a 2: 18
  assert.match(r.embed.description!, /Hand 1: ✅ won \*\*200\*\*/);
  assert.match(r.embed.description!, /Hand 2: ❌ lost −100/);
  assert.match(r.embed.description!, /Total: won \*\*200\*\*/);
  assert.equal(casino.balance('u2'), 1000);
  assert.equal(casino.seal('u2'), 0, 'a losing hand takes every stack, even next to a win');

  // K + Q splits (both worth 10); 10 + 9 doesn't
  service.casinoRng = deck('K', 'Q', '9', '7');
  const kq = await casino.bjStart('g1', 'c1', 'u3', '50');
  assert.equal((kq.reply.components![0] as any).components[3].disabled, false);
  service.casinoRng = deck('T', '9', '9', '7');
  const no = await casino.bjStart('g1', 'c1', 'u4', '50');
  assert.equal((no.reply.components![0] as any).components[3].disabled, true);
  await assert.rejects(casino.bjAction(no.id, 'u4', 'p'), /only split two cards of the same rank/);
});

test('$casino lobby fits Discord embed limits (a field over 1024 chars breaks $slots / $bj)', async () => {
  const { service } = setup();
  const r = await service.casino.lobby('u1', '$', 'g1');
  for (const f of r.embed.fields ?? []) assert.ok(f.value.length <= 1024, `${f.name}: ${f.value.length} chars`);
  assert.ok((r.embed.description ?? '').length <= 4096);
});
