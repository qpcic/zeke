import assert from 'node:assert/strict';
import { test } from 'node:test';
import { covers, parseRouletteBet, payMult, rouletteReturn, spinRoulette } from '../src/core/roulette.ts';
import { parsePrefix } from '../src/discord/prefix.ts';
import { setup } from './helpers.ts';

/** rng that hands out these values in order (then 0.99 forever) */
const seq = (...v: number[]) => () => (v.length ? v.shift()! : 0.99);
/** the rng value that lands on pocket n */
const pocket = (n: number) => (n + 0.5) / 37;

test('roulette bets parse', () => {
  assert.deepEqual(parseRouletteBet('Red'), { kind: 'red' });
  assert.deepEqual(parseRouletteBet('b'), { kind: 'black' });
  assert.deepEqual(parseRouletteBet('0'), { kind: 'number', n: 0 });
  assert.deepEqual(parseRouletteBet('36'), { kind: 'number', n: 36 });
  assert.equal(parseRouletteBet('37'), null);
  assert.deepEqual(parseRouletteBet('2nd'), { kind: 'dozen', n: 2 });
  assert.deepEqual(parseRouletteBet('1st 12'), { kind: 'dozen', n: 1 });
  assert.deepEqual(parseRouletteBet('25-36'), { kind: 'dozen', n: 3 });
  assert.deepEqual(parseRouletteBet('col 3'), { kind: 'column', n: 3 });
  assert.deepEqual(parseRouletteBet('19-36'), { kind: 'high' });
  assert.equal(parseRouletteBet('purple'), null);
});

test('roulette: what each bet covers and pays', () => {
  assert.ok(covers({ kind: 'red' }, 1) && !covers({ kind: 'red' }, 2) && !covers({ kind: 'red' }, 0));
  assert.ok(covers({ kind: 'even' }, 2) && !covers({ kind: 'even' }, 0));
  assert.ok(covers({ kind: 'column', n: 1 }, 34) && covers({ kind: 'column', n: 3 }, 36));
  assert.ok(covers({ kind: 'dozen', n: 2 }, 13) && covers({ kind: 'dozen', n: 2 }, 24) && !covers({ kind: 'dozen', n: 2 }, 25));
  assert.ok(covers({ kind: 'number', n: 0 }, 0));
  assert.equal(payMult({ kind: 'number', n: 7 }), 36);
  assert.equal(payMult({ kind: 'dozen', n: 1 }), 3);
  assert.equal(payMult({ kind: 'black' }), 2);
});

test('roulette gives back ~90% on every bet at normal luck, more with admin luck', () => {
  for (const bet of [{ kind: 'red' }, { kind: 'number', n: 17 }, { kind: 'dozen', n: 2 }] as const) {
    assert.ok(Math.abs(rouletteReturn(bet, 0.9) - 0.9) < 1e-9);
    assert.ok(Math.abs(rouletteReturn(bet, 1.0) - 1.0) < 1e-9);
  }
  // simulated: red at normal luck
  let a = 12345;
  const rng = () => ((a = (a * 1103515245 + 12345) % 2147483648) / 2147483648);
  let paid = 0;
  const N = 200_000;
  for (let i = 0; i < N; i++) if (covers({ kind: 'red' }, spinRoulette(rng, { kind: 'red' }).n)) paid += 2;
  assert.ok(Math.abs(paid / N - 0.9) < 0.01, `red returned ${paid / N}`);
});

test('$roulette parsing: amount then bet, or bet then amount', () => {
  const ctx = { callerId: 'u1', guildId: 'g1', canManageGuild: false };
  const a = parsePrefix('$roulette 500 red', '$', ctx)!;
  assert.equal(a.name, 'roulette');
  assert.equal(a.amount, '500');
  assert.equal(a.rouletteBet, 'red');
  const b = parsePrefix('$rl black 1k', '$', ctx)!;
  assert.equal(b.amount, '1k');
  assert.equal(b.rouletteBet, 'black');
  const c = parsePrefix('$wheel 100 17', '$', ctx)!;
  assert.equal(c.amount, '100');
  assert.equal(c.rouletteBet, '17');
});

test('roulette spin: a win pays 36× on a number, a loss takes the bet; again buttons', async () => {
  const { service } = setup();
  const casino = service.casino;
  // lands on 17, no respin roll needed to keep it (0.99 > respin chance)
  service.casinoRng = seq(pocket(17), 0.99);
  const win = await casino.roulette('g1', 'c1', 'u1', '10', '17');
  assert.match(win.embed.description!, /lands on ⚫ \*\*17\*\*/);
  assert.match(win.embed.description!, /Won \*\*360\*\* \(36×\)/);
  assert.equal(casino.balance('u1'), 1350);
  assert.equal(win.files[0]!.name, 'roulette.png');
  const ids = (win.components![0] as any).components.map((b: any) => b.custom_id);
  assert.deepEqual(ids, ['cas:rla:u1:10:17', 'cas:rla:u1:10:red', 'cas:rla:u1:10:black', 'cas:rlc:u1:10:17']);
  service.casinoRng = seq(pocket(0));
  const lose = await casino.roulette('g1', 'c1', 'u1', '100', 'red');
  assert.match(lose.embed.description!, /🟢 \*\*0\*\*/);
  assert.match(lose.embed.description!, /Lost −100/);
  assert.equal(casino.balance('u1'), 1250);
  await assert.rejects(casino.roulette('g1', 'c1', 'u1', '100', 'purple'), /Pick a bet/);
});
