import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANVIL_BLOCK, ANVIL_SPINS, drawGrid, evaluate, play, SYM, type Grid } from '../src/core/slots.ts';
import { mulberry32 } from '../src/dev/mockRiot.ts';
import { setup } from './helpers.ts';

test('Fulmination is now Lightning Rod (same effect, new icon)', () => {
  assert.equal(SYM.FU.name, 'Lightning Rod');
  assert.equal(SYM.FU.id, 447119);
});

test('Stat Anvil: inert on the spin it lands, a wild on any reel once locked', () => {
  const g = (cols: string[][]): Grid => cols as Grid;
  // middle row: Anvil, then four Long Swords
  const landed = g([['DG', 'AN', 'AT'], ['DG', 'LS', 'AT'], ['SP', 'LS', 'PX'], ['SP', 'LS', 'PX'], ['CL', 'LS', 'BF']]);
  const inert = evaluate(landed);
  assert.equal(inert.wins.find((w) => w.line === 0), undefined, 'a fresh anvil blocks the line, it is not a wild yet');

  const locked = g([['DG', 'SA', 'AT'], ['DG', 'LS', 'AT'], ['SP', 'LS', 'PX'], ['SP', 'LS', 'PX'], ['CL', 'LS', 'BF']]);
  const win = evaluate(locked).wins.find((w) => w.line === 0)!;
  assert.deepEqual([win.key, win.count, win.pay], ['LS', 5, SYM.LS.pays![2]], 'a locked anvil on reel 1 is a wild');
});

test('Stat Anvil: locked squares are forced, at most one lands per grid, none in free spins', () => {
  const rng = mulberry32(9);
  for (let i = 0; i < 200; i++) {
    const grid = drawGrid(rng, { anvils: [[0, 0], [4, 2]] });
    assert.equal(grid[0]![0], 'SA');
    assert.equal(grid[4]![2], 'SA');
  }
  // every draw lands on the anvil: only one stays
  const total = (reel: number) => Object.values(SYM).filter((s) => s.weight > 0 && ((s.key !== 'W' && s.key !== 'TE') || (reel >= 1 && reel <= 3))).reduce((n, s) => n + s.weight, 0);
  const before = (reel: number) => {
    let acc = 0;
    for (const s of Object.values(SYM)) {
      if (!(s.weight > 0 && ((s.key !== 'W' && s.key !== 'TE') || (reel >= 1 && reel <= 3)))) continue;
      if (s.key === 'AN') return acc;
      acc += s.weight;
    }
    return acc;
  };
  const only = drawGrid(() => (before(0) + SYM.AN.weight / 2) / total(0));
  assert.equal(only.flat().filter((k) => k === 'AN').length, 1);
  const free = drawGrid(() => (before(0) + SYM.AN.weight / 2) / total(0), { blade: false, anvil: false });
  assert.equal(free.flat().filter((k) => k === 'AN').length, 0);

  // play() reports the anvils that landed (on the base grid)
  let found = false;
  const r2 = mulberry32(1);
  for (let i = 0; i < 20_000 && !found; i++) {
    const r = play(r2);
    if (r.anvils.length) {
      found = true;
      const [reel, row] = r.anvils[0]!;
      assert.equal(r.base.grid[reel]![row], r.base.twilight.includes(reel) ? 'W' : 'AN');
      // it fills a 3×3 block around it: ANVIL_BLOCK reels (centred on its reel, kept on the grid) × 3 rows
      assert.equal(r.anvilSpawned.length, ANVIL_BLOCK * 3 - 1);
      const first = Math.min(Math.max(reel - 1, 0), 2);
      for (const [x] of r.anvilSpawned) assert.ok(x >= first && x < first + ANVIL_BLOCK, 'inside the block');
      for (const [x, y] of r.anvilSpawned) assert.ok(!(x === reel && y === row), 'spawned on another square');
      assert.equal(new Set(r.anvilSpawned.map(([x, y]) => `${x},${y}`)).size, r.anvilSpawned.length, 'no two on one square');
    }
  }
  assert.ok(found, 'an anvil lands within 20k spins');
});

test('$casino slots: a locked Stat Anvil shows on your next spins and counts down', async () => {
  const { service } = setup();
  const casino = service.casino;
  service.casinoRng = mulberry32(42);
  service['repo'].setKv('anvil:u1', JSON.stringify([{ cell: [2, 1], left: ANVIL_SPINS }]));
  const r = await casino.spin('g1', 'c1', 'u1', '100');
  assert.match(r.embed.description!, new RegExp(`1 Stat Anvil wild on reel 3 \\(${ANVIL_SPINS - 1} left\\)`));
  assert.equal(casino.anvils('u1').find((a) => a.cell[0] === 2 && a.cell[1] === 1)!.left, ANVIL_SPINS - 1);
  for (let i = 0; i < ANVIL_SPINS - 1; i++) await casino.spin('g1', 'c1', 'u1', '10');
  assert.equal(casino.anvils('u1').some((a) => a.cell[0] === 2 && a.cell[1] === 1), false, 'gone after ANVIL_SPINS spins');
});

test('$casino slots: Stat Anvils lock the bet they landed on', async () => {
  const { service } = setup();
  const casino = service.casino;
  service.casinoRng = mulberry32(7);
  service['repo'].setKv('anvil:u1', JSON.stringify([{ cell: [2, 1], left: 3, bet: 50 }]));
  // asking for 500 still spins at the anvils' 50
  const r = await casino.spin('g1', 'c1', 'u1', '500');
  assert.match(r.embed.description!, /<@u1> bet \*\*50\*\*/);
  assert.equal(casino.anvils('u1')[0]!.bet, 50);
  // the again button is at 50 and Change bet is off while anvils are locked
  const row = r.components![0] as { components: { custom_id: string; disabled?: boolean }[] };
  assert.match(row.components[0]!.custom_id, /:50$/);
  assert.equal(row.components.find((c) => c.custom_id.includes('chg:'))!.disabled, true);
  // once they run out, the bet is free again
  await casino.spin('g1', 'c1', 'u1', '500');
  await casino.spin('g1', 'c1', 'u1', '500');
  if (!casino.anvils('u1').length) {
    const free = await casino.spin('g1', 'c1', 'u1', '100');
    assert.match(free.embed.description!, /<@u1> bet \*\*100\*\*/);
  }
});
