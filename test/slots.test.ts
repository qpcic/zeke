import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluate, play, type Grid, type SymKey } from '../src/core/slots.ts';

/** Build a grid from 3 row strings of 5 keys each, e.g. ['LS LS LS PX CL', ...]. */
const g = (...rows: string[]): Grid => {
  const r = rows.map((x) => x.split(/\s+/) as SymKey[]);
  return [0, 1, 2, 3, 4].map((reel) => [r[0]![reel]!, r[1]![reel]!, r[2]![reel]!]);
};
const FILL = 'LS PX CL ZH IE';

test('slots: line wins, wilds, recipe, scatters', () => {
  // middle row: 4 B. F. Swords (one Guardian Angel) → 45 line bets
  let s = evaluate(g('PX CL LS ZH LS', 'BF W BF BF ZH', 'CL LS PX IE PX'));
  const mid = s.wins.find((w) => w.line === 0)!;
  assert.equal(mid.key, 'BF');
  assert.equal(mid.count, 4);
  assert.equal(mid.pay, 45);
  // the recipe on the top row: B. F. → Pickaxe → Cloak
  s = evaluate(g('BF PX CL LS ZH', 'LS CL ZH IE PX', 'ZH LS IE PX CL'));
  const rec = s.wins.find((w) => w.line === 1)!;
  assert.equal(rec.key, 'recipe');
  assert.equal(rec.pay, 20);
  // wrong order doesn't build
  s = evaluate(g('PX BF CL LS ZH', 'LS CL ZH IE PX', 'ZH LS IE PX CL'));
  assert.ok(!s.wins.some((w) => w.key === 'recipe'));
  // 2 of a kind pays nothing; scatters counted anywhere
  s = evaluate(g('IE IE LS SC ZH', 'LS SC PX CL ZH', 'SC CL ZH IE PX'));
  assert.equal(s.pay, 0);
  assert.equal(s.scatters, 3);
  // 5 Rabadon's on the bottom row
  s = evaluate(g(FILL, 'PX LS CL IE ZH', 'RB RB RB RB RB'));
  assert.equal(s.wins.find((w) => w.line === 2)!.pay, 2000);
});

test('slots: free spins and payback over many spins (seeded)', () => {
  let seed = 12345;
  const rng = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  let paid = 0, back = 0, fs = 0;
  const N = 40_000;
  for (let i = 0; i < N; i++) {
    const r = play(rng);
    paid += 10;
    back += r.pay;
    if (r.free.spins) fs++;
  }
  const rtp = back / paid;
  assert.ok(rtp > 0.85 && rtp < 1.03, `rtp ${rtp}`);
  assert.ok(fs > N / 120 && fs < N / 35, `free spins ${fs}`);
});
