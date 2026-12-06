import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BLADE_LOCK, drawGrid, evaluate, fulminate, play, SYM, SYMBOLS, type Grid, type SymKey } from '../src/core/slots.ts';

/** Build a grid from 3 row strings of 5 keys each, e.g. ['LS LS LS PX CL', ...]. */
const g = (...rows: string[]): Grid => {
  const r = rows.map((x) => x.split(/\s+/) as SymKey[]);
  return [0, 1, 2, 3, 4].map((reel) => [r[0]![reel]!, r[1]![reel]!, r[2]![reel]!]);
};
const FILL = 'LS PX CL ZH IE';

test("slots: Demon King's Crown is the rarest item and the top prize", () => {
  const paying = SYMBOLS.filter((x) => x.pays);
  const crown = paying.find((x) => x.key === 'DK')!;
  // every other drawn symbol is more common; Gambler's Blade and Stat Anvil are specials (no line
  // pays) and rarer; 'SA' (an Anvil locked in place) is never drawn
  const specials = ['DK', 'GB', 'AN'];
  for (const x of SYMBOLS.filter((y) => !specials.includes(y.key) && y.weight > 0)) assert.ok(x.weight > crown.weight, `${x.key} is rarer than the Crown`);
  // Gambler's Blade is the rarest symbol apart from the Stat Anvil, which is rarer still
  assert.ok(SYMBOLS.every((x) => x.weight === 0 || x.key === 'AN' || x.weight >= SYM.GB.weight), "Gambler's Blade is the rarest symbol");
  assert.ok(SYM.AN.weight > 0 && SYM.AN.weight < SYM.GB.weight, 'Stat Anvil is rarer than Gambler\'s Blade');
  for (const x of paying.filter((y) => y.key !== 'DK')) assert.ok(x.pays![2] < crown.pays![2], `${x.key} pays more than the Crown`);
  assert.equal(paying.length, 18, "Gambler's Blade is special, it has no line pays");
});

test('slots: line wins, wilds, recipe, scatters', () => {
  // middle row: 4 B. F. Swords (one Guardian Angel) → 45 line bets
  let s = evaluate(g('PX CL LS ZH LS', 'BF W BF BF ZH', 'CL LS PX IE PX'));
  const mid = s.wins.find((w) => w.line === 0)!;
  assert.equal(mid.key, 'BF');
  assert.equal(mid.count, 4);
  assert.equal(mid.pay, 30);
  // the recipe on the top row: B. F. → Pickaxe → Cloak
  s = evaluate(g('BF PX CL LS ZH', 'LS CL ZH IE PX', 'ZH LS IE PX CL'));
  const rec = s.wins.find((w) => w.line === 1)!;
  assert.equal(rec.key, 'recipe');
  assert.equal(rec.pay, 20);
  // wrong order doesn't build
  s = evaluate(g('PX BF CL LS ZH', 'LS CL ZH IE PX', 'ZH LS IE PX CL'));
  assert.ok(!s.wins.some((w) => w.key === 'recipe'));
  // 2 of a kind from reel 1 pays a slice of the 3-of-a-kind prize; scatters counted anywhere
  s = evaluate(g('IE IE LS SC ZH', 'LS SC PX CL ZH', 'SC CL ZH IE PX'));
  const two = s.wins.find((w) => w.line === 1)!;
  assert.equal(two.key, 'IE');
  assert.equal(two.count, 2);
  assert.equal(two.pay, 14.8, 'Infinity Edge ×2: 37% of 40');
  assert.equal(s.scatters, 3);
  assert.equal(s.scatterPay, 0, '3 Mejai\'s give free spins, not the pair prize');
  // a pair of Mejai's anywhere pays 2 line bets
  s = evaluate(g('ZH IE LS SC PX', 'CL ZH IE LS PX', 'ZH SC LS PX CL'));
  assert.equal(s.scatterPay, 2);
  // 5 Rabadon's on the bottom row
  s = evaluate(g(FILL, 'PX LS CL IE ZH', 'RB RB RB RB RB'));
  assert.equal(s.wins.find((w) => w.line === 2)!.pay, 1200);
  // 5 Golden Spatulas: 10,000 line bets = 1,000× the bet; 5 Demon King's Crowns: 2,500×
  s = evaluate(g(FILL, 'GS GS GS GS GS', 'PX LS CL IE ZH'));
  assert.equal(s.wins.find((w) => w.line === 0)!.pay, 10_000);
  assert.equal(evaluate(g(FILL, 'DK DK DK DK DK', 'PX LS CL IE ZH')).wins.find((w) => w.line === 0)!.pay, 25_000);
  // Twilight's Edge on reel 3: that reel turns wild and the spin's wins are ×2
  s = evaluate(g('ZH ZH PX AT LS', 'LS DG TE CL PX', 'IE IE RB SC AT'));
  assert.deepEqual(s.twilight, [2]);
  assert.equal(s.mult, 2);
  assert.deepEqual(s.grid[2], ['W', 'TE', 'W'], 'the reel shows wilds');
  assert.deepEqual(evaluate(g(FILL, 'LS DG TE CL PX', 'IE IE SC RB AT')).grid[2], ['W', 'TE', 'SC'], "Mejai's on it stays");
  assert.equal(s.wins.find((w) => w.line === 1)!.pay, 60, "Zhonya's ×3 top row: 30 × 2");
  assert.equal(s.wins.find((w) => w.line === 1)!.key, 'ZH');
  assert.equal(s.wins.find((w) => w.line === 2)!.pay, 80, 'Infinity Edge ×3 bottom row: 40 × 2');
});

test('slots: free spins and payback over many spins (seeded)', () => {
  // mulberry32: a plain LCG is too streaky for 15 draws a grid and skews the numbers
  let a = 12345;
  const rng = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let paid = 0, back = 0, fs = 0;
  const N = 60_000;
  for (let i = 0; i < N; i++) {
    const r = play(rng);
    paid += 10;
    back += r.pay;
    if (r.free.spins) fs++;
  }
  const rtp = back / paid;
  assert.ok(rtp > 0.5 && rtp < 1.3, `rtp ${rtp}`); // ~84% without the Blade's free spins (~101% with); big prizes swing
  assert.ok(fs > N / 250 && fs < N / 100, `free spins ${fs}`); // about 1 in 145
});

test("slots: Gambler's Blade lands at most once, pays nothing; boosted spins lock the middle of reels 3–5", () => {
  const pool = SYMBOLS.filter((x) => x.key !== 'W' && x.key !== 'TE');
  const total = pool.reduce((a, x) => a + x.weight, 0);
  let acc = 0;
  for (const x of pool) { if (x.key === 'GB') break; acc += x.weight; }
  const gbVal = (acc + SYM.GB.weight / 2) / total; // the middle of the Blade's slice
  // every draw lands on the Blade: only the first stays, the rest are drawn again without it
  const onlyBlade = drawGrid(() => gbVal);
  assert.equal(onlyBlade.flat().filter((x) => x === 'GB').length, 1);
  // a Blade on the board voids an otherwise winning spin
  let k = 0;
  const r = play(() => (k++ === 0 ? gbVal : 0.01)); // reel 1 top: the Blade, the rest Long Swords
  assert.equal(r.blade, true);
  assert.equal(r.pay, 0, 'the Blade spin pays nothing, even with Long Swords everywhere');
  // boosted: the locked squares are Guardian Angels, no Blade can land
  for (let i = 0; i < 50; i++) {
    const b = play(Math.random, { boosted: true });
    assert.equal(b.blade, false);
    for (const [reel, row] of BLADE_LOCK) assert.equal(b.base.grid[reel]![row], 'W');
  }
});

test('slots: Fulmination strikes 3 paying squares into Guardian Angels, at most one per grid', () => {
  const grid = g('FU LS PX SC CL', 'ZH IE TE AT DG', 'BF NR SP RB GB');
  const before = grid.map((c) => [...c]);
  let k = 0;
  const struck = fulminate(grid, () => [0.1, 0.5, 0.9][k++ % 3]!);
  assert.equal(struck.length, 3);
  for (const [reel, row] of struck) {
    assert.equal(grid[reel]![row], 'W');
    assert.ok(SYM[before[reel]![row]!].pays, 'only squares with paying items get struck');
  }
  for (const key of ['FU', 'SC', 'TE', 'GB'] as const) assert.ok(grid.flat().includes(key), `${key} untouched`);
  assert.deepEqual(evaluate(grid, struck).struck, struck);
  // no Fulmination, no lightning
  const plain = g('LS PX CL ZH IE', 'DG SP AT BF NR', 'RB CL PX LS DG');
  assert.deepEqual(fulminate(plain, Math.random), []);
  // every draw lands on Fulmination: only one stays
  const pool = SYMBOLS.filter((x) => x.key !== 'W' && x.key !== 'TE');
  const total = pool.reduce((a, x) => a + x.weight, 0);
  let acc = 0;
  for (const x of pool) { if (x.key === 'FU') break; acc += x.weight; }
  const only = drawGrid(() => (acc + SYM.FU.weight / 2) / total);
  assert.equal(only.flat().filter((x) => x === 'FU').length, 1);
});
