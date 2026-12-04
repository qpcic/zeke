import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { MIGRATIONS, openDb } from '../src/db/db.ts';

test('migration 27: bet posts become one per player per match, keeping every round, bet and prop', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'zeke-m27-')), 'zeke.db');
  // a database as it was before (version 26) with an open round, a bet and a prop on it
  const old = new DatabaseSync(file);
  old.exec('PRAGMA foreign_keys = ON');
  for (let v = 0; v < 26; v++) old.exec(MIGRATIONS[v]!);
  old.exec('PRAGMA user_version = 26');
  old.exec(`INSERT INTO bet_rounds (id, guild_id, match_id, puuid, team_id, queue_id, players, opponents, channel_id, opened_at, closes_at, win_odds, markets, matchup)
    VALUES (7, 'g1', 'EUW1_1', 'p1', 100, 420, '[]', '[]', 'c1', 1, 2, 1.8, '[{"key":"kills"}]', '{"p":55}')`);
  old.exec("INSERT INTO bets (round_id, user_id, side, amount, placed_at, odds) VALUES (7, 'u1', 'win', 100, 1, 1.8)");
  old.exec("INSERT INTO bet_props (round_id, user_id, market, side, odds, amount, placed_at) VALUES (7, 'u2', 'kills', 'over', 1.9, 50, 1)");
  assert.throws(() => old.exec(`INSERT INTO bet_rounds (guild_id, match_id, puuid, team_id, queue_id, players, opponents, channel_id, opened_at, closes_at)
    VALUES ('g1', 'EUW1_1', 'p2', 100, 420, '[]', '[]', 'c1', 1, 2)`), /UNIQUE/, 'before: one round per game per server');
  old.close();

  const db = openDb(file);
  assert.equal((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, MIGRATIONS.length);
  const r = db.prepare('SELECT * FROM bet_rounds WHERE id = 7').get() as Record<string, unknown>;
  assert.equal(r.win_odds, 1.8);
  assert.equal(r.matchup, '{"p":55}');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM bets WHERE round_id = 7').get() as { n: number }).n, 1, 'bets kept');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM bet_props WHERE round_id = 7').get() as { n: number }).n, 1, 'props kept');
  // now a teammate gets their own round for the same game; the same player twice still can't
  db.exec(`INSERT INTO bet_rounds (guild_id, match_id, puuid, team_id, queue_id, players, opponents, channel_id, opened_at, closes_at)
    VALUES ('g1', 'EUW1_1', 'p2', 100, 420, '[]', '[]', 'c1', 1, 2)`);
  assert.throws(() => db.exec(`INSERT INTO bet_rounds (guild_id, match_id, puuid, team_id, queue_id, players, opponents, channel_id, opened_at, closes_at)
    VALUES ('g1', 'EUW1_1', 'p1', 100, 420, '[]', '[]', 'c1', 1, 2)`), /UNIQUE/);
  // foreign keys are back on: deleting a round still takes its bets with it
  assert.equal((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys, 1);
  db.exec('DELETE FROM bet_rounds WHERE id = 7');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM bets').get() as { n: number }).n, 0);
});
