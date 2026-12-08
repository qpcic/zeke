import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawGrid, EVENT_GONE, SYM, weightOf } from '../src/core/slots.ts';
import { setup } from './helpers.ts';

test('Spatula Event weights: RF and RT ×3, anvils ×2, the three rare items become Spatulas', () => {
  assert.equal(weightOf(SYM.RF, true), SYM.RF.weight * 3);
  assert.equal(weightOf(SYM.RT, true), SYM.RT.weight * 3);
  assert.equal(weightOf(SYM.AN, true), SYM.AN.weight * 2);
  for (const k of EVENT_GONE) assert.equal(weightOf(SYM[k], true), 0);
  assert.ok(Math.abs(weightOf(SYM.GS, true) - (SYM.GS.weight + SYM.DH.weight + SYM.HH.weight + SYM.OB.weight)) < 1e-9);
  assert.equal(weightOf(SYM.DK, true), SYM.DK.weight);
  assert.equal(weightOf(SYM.DH, false), SYM.DH.weight);
  // no Dragonheart / Hemomancer's / Overlord's on event grids
  let a = 7;
  const rng = () => ((a = (a * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let i = 0; i < 2000; i++) assert.ok(!drawGrid(rng, { event: true }).flat().some((k) => EVENT_GONE.includes(k)));
});

test('Spatula Event: on for a while, shown in the lobby, off again', async () => {
  const { service } = setup();
  const casino = service.casino;
  assert.equal(casino.slotsEvent(), null);
  casino.setSlotsEvent(3_600_000);
  assert.ok(casino.slotsEvent());
  const lobby = await casino.lobby('u1');
  assert.ok(lobby.embed.fields!.some((f) => /Spatula Event/.test(f.name)));
  assert.ok(!lobby.embed.fields!.find((f) => /Paytable/.test(f.name))!.value.includes(SYM.DH.short));
  const spin = await casino.spin('g1', 'c1', 'u1', '100');
  assert.match(spin.embed.description!, /Spatula Event/);
  casino.setSlotsEvent(null);
  assert.equal(casino.slotsEvent(), null);
});
