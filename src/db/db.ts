import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { applyPendingImport } from '../core/dbImport.ts';

export const MIGRATIONS: string[] = [
  /* 1 */ `
  CREATE TABLE guilds (
    guild_id        TEXT PRIMARY KEY,
    log_channel_id  TEXT,
    timezone        TEXT NOT NULL,
    created_at      INTEGER NOT NULL
  );

  -- One row per Riot account, shared by all guilds tracking it (poll once, fan out).
  CREATE TABLE players (
    puuid            TEXT PRIMARY KEY,
    platform         TEXT NOT NULL,
    game_name        TEXT NOT NULL,
    tag_line         TEXT NOT NULL,
    last_match_check INTEGER NOT NULL,   -- epoch seconds, passed as match-v5 startTime
    last_rank_check  INTEGER NOT NULL DEFAULT 0, -- epoch ms
    created_at       INTEGER NOT NULL
  );

  CREATE TABLE tracked (
    guild_id   TEXT NOT NULL REFERENCES guilds(guild_id) ON DELETE CASCADE,
    puuid      TEXT NOT NULL REFERENCES players(puuid) ON DELETE CASCADE,
    added_by   TEXT,
    added_at   INTEGER NOT NULL,
    PRIMARY KEY (guild_id, puuid)
  );
  CREATE INDEX tracked_puuid ON tracked(puuid);

  -- Latest known rank per queue; the "before" side of every LP diff.
  CREATE TABLE rank_snapshots (
    puuid      TEXT NOT NULL REFERENCES players(puuid) ON DELETE CASCADE,
    queue_type TEXT NOT NULL,
    tier       TEXT NOT NULL,
    division   TEXT NOT NULL,
    lp         INTEGER NOT NULL,
    wins       INTEGER NOT NULL,
    losses     INTEGER NOT NULL,
    taken_at   INTEGER NOT NULL,
    PRIMARY KEY (puuid, queue_type)
  );

  -- Raw match payloads, shared when several tracked players are in one game.
  CREATE TABLE match_cache (
    match_id   TEXT PRIMARY KEY,
    json       TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
  );

  -- Per (match, player). status: pending -> done | ignored
  CREATE TABLE player_matches (
    match_id     TEXT NOT NULL,
    puuid        TEXT NOT NULL REFERENCES players(puuid) ON DELETE CASCADE,
    queue_id     INTEGER NOT NULL,
    status       TEXT NOT NULL,
    win          INTEGER NOT NULL,
    remake       INTEGER NOT NULL,
    game_end     INTEGER NOT NULL,     -- epoch ms
    first_seen   INTEGER NOT NULL,     -- epoch ms
    lp_delta     INTEGER,              -- null = unknown / batched / placement
    note         TEXT,                 -- promoted | demoted | placement | batched | unknown | remake | unranked
    tier_after   TEXT,
    div_after    TEXT,
    lp_after     INTEGER,
    finalized_at INTEGER,
    PRIMARY KEY (match_id, puuid)
  );
  CREATE INDEX pm_status ON player_matches(puuid, status);
  CREATE INDEX pm_end ON player_matches(game_end);

  -- Every LP movement, game-attributed or not (dodges, decay). Digest sums this.
  CREATE TABLE lp_events (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    puuid      TEXT NOT NULL REFERENCES players(puuid) ON DELETE CASCADE,
    queue_type TEXT NOT NULL,
    delta      INTEGER NOT NULL,
    kind       TEXT NOT NULL,          -- game | adjustment
    match_id   TEXT,
    at         INTEGER NOT NULL        -- epoch ms
  );
  CREATE INDEX lp_events_at ON lp_events(puuid, at);

  -- Which guild already got which game posted (idempotent fan-out).
  CREATE TABLE posts (
    guild_id  TEXT NOT NULL,
    match_id  TEXT NOT NULL,
    puuid     TEXT NOT NULL,
    posted_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, match_id, puuid)
  );

  -- Last digest run per guild+kind, so a restart near midnight doesn't double-post.
  CREATE TABLE digest_runs (
    guild_id    TEXT NOT NULL,
    kind        TEXT NOT NULL,         -- daily | weekly
    period_key  TEXT NOT NULL,         -- e.g. 2026-11-10 or 2026-W46
    ran_at      INTEGER NOT NULL,
    PRIMARY KEY (guild_id, kind, period_key)
  );
  `,
  /* 2 */ `
  -- Discord user <-> Riot account (one per user). Linked players are polled like tracked ones.
  CREATE TABLE links (
    discord_user_id TEXT PRIMARY KEY,
    puuid           TEXT NOT NULL REFERENCES players(puuid) ON DELETE CASCADE,
    linked_at       INTEGER NOT NULL
  );
  CREATE INDEX links_puuid ON links(puuid);
  `,
  /* 3 */ `
  -- Players are global and never dropped; polling frequency adapts to activity.
  ALTER TABLE players ADD COLUMN next_poll_at INTEGER NOT NULL DEFAULT 0;   -- epoch ms
  ALTER TABLE players ADD COLUMN last_game_at INTEGER NOT NULL DEFAULT 0;   -- epoch ms of newest seen game
  UPDATE players SET last_game_at = COALESCE((SELECT MAX(game_end) FROM player_matches pm WHERE pm.puuid = players.puuid), 0);
  `,
  /* 4 */ `
  -- Small key/value store for discovered facts (e.g. the Ranked 5s queue id).
  CREATE TABLE kv (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  `,
  /* 5 */ `
  -- Per-Discord-user preferences (default queue for stats commands).
  CREATE TABLE user_prefs (
    discord_user_id TEXT PRIMARY KEY,
    default_queue   INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
  );
  `,
  /* 6 */ `
  -- Several Riot accounts per Discord user; exactly one is_main (used for @mentions and stats).
  CREATE TABLE links_v6 (
    discord_user_id TEXT NOT NULL,
    puuid           TEXT NOT NULL REFERENCES players(puuid) ON DELETE CASCADE,
    is_main         INTEGER NOT NULL DEFAULT 0,
    linked_at       INTEGER NOT NULL,
    PRIMARY KEY (discord_user_id, puuid)
  );
  INSERT INTO links_v6 (discord_user_id, puuid, is_main, linked_at) SELECT discord_user_id, puuid, 1, linked_at FROM links;
  DROP TABLE links;
  ALTER TABLE links_v6 RENAME TO links;
  CREATE INDEX links_puuid ON links(puuid);
  `,
  /* 7 */ `
  -- Daily recap: the day's leaderboard posted to this channel after local midnight.
  ALTER TABLE guilds ADD COLUMN recap_channel_id TEXT;
  -- End (local midnight, epoch ms) of the last day posted, so each day goes out once.
  ALTER TABLE guilds ADD COLUMN recap_posted_to INTEGER NOT NULL DEFAULT 0;
  `,
  /* 8 */ `
  -- log_channel_id is now the /log game-log channel; clear values left from the old sink design.
  UPDATE guilds SET log_channel_id = NULL;
  `,
  /* 9 */ `
  -- One row per command run, for \`$admin stats\`.
  CREATE TABLE command_usage (
    at       INTEGER NOT NULL,
    name     TEXT NOT NULL,
    style    TEXT NOT NULL,          -- '/', '$', 'panel'
    user_id  TEXT NOT NULL,
    guild_id TEXT,
    ok       INTEGER NOT NULL,
    ms       INTEGER NOT NULL
  );
  CREATE INDEX command_usage_at ON command_usage(at);
  `,
  /* 10 */ `
  -- Game log posts go out when a game is spotted and are edited once LP is in.
  ALTER TABLE posts ADD COLUMN channel_id TEXT;
  ALTER TABLE posts ADD COLUMN message_id TEXT;
  ALTER TABLE posts ADD COLUMN final INTEGER NOT NULL DEFAULT 1;
  `,
  /* 11 */ `
  -- Bets: a round opens when a tracked player is seen in a ranked game; points are per server.
  ALTER TABLE guilds ADD COLUMN bet_channel_id TEXT;
  CREATE TABLE bet_rounds (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id   TEXT NOT NULL,
    match_id   TEXT NOT NULL,              -- <platformId>_<gameId>, same as match-v5
    puuid      TEXT NOT NULL,              -- focus player: their team's result decides
    team_id    INTEGER NOT NULL,
    queue_id   INTEGER NOT NULL,
    players    TEXT NOT NULL,              -- JSON [{puuid, name, champion}] tracked on the focus team
    opponents  TEXT NOT NULL,              -- JSON, tracked on the other team
    channel_id TEXT NOT NULL,
    message_id TEXT,
    opened_at  INTEGER NOT NULL,
    closes_at  INTEGER NOT NULL,
    status     TEXT NOT NULL DEFAULT 'open', -- open | locked | settled | void
    result     TEXT,                         -- win | loss | remake
    UNIQUE (guild_id, match_id)
  );
  CREATE INDEX bet_rounds_status ON bet_rounds(status);
  CREATE TABLE bets (
    round_id  INTEGER NOT NULL REFERENCES bet_rounds(id) ON DELETE CASCADE,
    user_id   TEXT NOT NULL,
    side      TEXT NOT NULL,               -- win | loss
    amount    INTEGER NOT NULL,
    payout    INTEGER,                     -- after settling: what came back (0 = lost)
    placed_at INTEGER NOT NULL,
    PRIMARY KEY (round_id, user_id)
  );
  CREATE TABLE wallets (
    guild_id TEXT NOT NULL,
    user_id  TEXT NOT NULL,
    points   INTEGER NOT NULL,
    PRIMARY KEY (guild_id, user_id)
  );
  `,
  /* 12 */ `
  -- the round post carries the /live draft image (later edits keep referring to it)
  ALTER TABLE bet_rounds ADD COLUMN has_draft INTEGER NOT NULL DEFAULT 0;
  `,
  /* 13 */ `
  -- everyone in the game (JSON puuids): players can't bet on their own game
  ALTER TABLE bet_rounds ADD COLUMN participants TEXT NOT NULL DEFAULT '[]';
  `,
  /* 14 */ `
  -- in-house 5v5s (owner console): everyone who can play, and tonight's pool
  CREATE TABLE inhouse_players (
    puuid     TEXT PRIMARY KEY,
    main_role TEXT NOT NULL,   -- TOP | JUNGLE | MIDDLE | BOTTOM | UTILITY
    added_at  INTEGER NOT NULL
  );
  CREATE TABLE inhouse_pool (
    puuid    TEXT PRIMARY KEY,
    added_at INTEGER NOT NULL
  );
  `,
  /* 15 */ `
  -- in-house rating (everyone starts at 1000) and the games it comes from
  ALTER TABLE inhouse_players ADD COLUMN rating INTEGER NOT NULL DEFAULT 1000;
  ALTER TABLE inhouse_players ADD COLUMN wins INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE inhouse_players ADD COLUMN losses INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE inhouse_matches (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at INTEGER NOT NULL,
    mode       TEXT NOT NULL,
    blue       TEXT NOT NULL,   -- JSON [{puuid, role}] in role order
    red        TEXT NOT NULL,
    winner     TEXT,            -- blue | red, null until set
    deltas     TEXT,            -- JSON {puuid: rating change} once decided
    decided_at INTEGER
  );
  `,
  /* 16 */ `
  -- roles someone in the pool must play (comma list; empty = any); leaving the pool drops it
  ALTER TABLE inhouse_pool ADD COLUMN forced_roles TEXT NOT NULL DEFAULT '';
  `,
  /* 17 */ `
  -- forced roles belong to the player (kept between nights), not the pool
  ALTER TABLE inhouse_players ADD COLUMN forced_roles TEXT NOT NULL DEFAULT '';
  UPDATE inhouse_players SET forced_roles = COALESCE((SELECT q.forced_roles FROM inhouse_pool q WHERE q.puuid = inhouse_players.puuid), '');
  `,
  /* 18 */ `
  -- ranks of anyone (not just tracked players): /live, bets and $mmr look them up; tier UNRANKED = none
  CREATE TABLE rank_cache (
    puuid      TEXT NOT NULL,
    queue_type TEXT NOT NULL,
    tier       TEXT NOT NULL,
    division   TEXT NOT NULL,
    lp         INTEGER NOT NULL,
    fetched_at INTEGER NOT NULL,
    PRIMARY KEY (puuid, queue_type)
  );
  -- the bet post's "played with / against" lines (shown while the game runs)
  ALTER TABLE bet_rounds ADD COLUMN history TEXT;
  `,
  /* 19 */ `
  -- when the stored Riot ID was last confirmed (a game or account-v1): older games can't undo a rename
  ALTER TABLE players ADD COLUMN name_seen_at INTEGER NOT NULL DEFAULT 0;
  `,
  /* 20 */ `
  -- what a 5v5 game's teams were balanced on: rank or rating
  ALTER TABLE inhouse_matches ADD COLUMN balance TEXT NOT NULL DEFAULT 'rank';
  `,
  /* 21 */ `
  -- bets: odds from the matchup (instead of a flat 2x), and prop bets (kills, deaths, game time, first blood)
  ALTER TABLE bet_rounds ADD COLUMN win_odds REAL NOT NULL DEFAULT 2;
  ALTER TABLE bet_rounds ADD COLUMN loss_odds REAL NOT NULL DEFAULT 2;
  ALTER TABLE bet_rounds ADD COLUMN markets TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE bet_rounds ADD COLUMN outcome TEXT;  -- JSON: the focus player's kills / deaths / first blood, game minutes
  ALTER TABLE bets ADD COLUMN odds REAL NOT NULL DEFAULT 2;
  CREATE TABLE bet_props (
    round_id  INTEGER NOT NULL REFERENCES bet_rounds(id) ON DELETE CASCADE,
    user_id   TEXT NOT NULL,
    market    TEXT NOT NULL,   -- kills | deaths | time | fb
    side      TEXT NOT NULL,   -- over | under | yes | no
    odds      REAL NOT NULL,
    amount    INTEGER NOT NULL,
    payout    INTEGER,
    placed_at INTEGER NOT NULL,
    PRIMARY KEY (round_id, user_id, market)
  );
  `,
  /* 22 */ `
  -- bet points follow the Discord user across servers: one wallet each, keeping what they won or
  -- lost everywhere (1000 start + the net of every server's wallet, never below 0)
  INSERT INTO wallets (guild_id, user_id, points)
    SELECT '*', user_id, MAX(0, 1000 + SUM(points - 1000)) FROM wallets WHERE guild_id <> '*' GROUP BY user_id;
  DELETE FROM wallets WHERE guild_id <> '*';
  `,
  /* 23 */ `
  -- bet post header: the focus team's win chance and both teams' average rank
  ALTER TABLE bet_rounds ADD COLUMN matchup TEXT;
  `,
  /* 24 */ `
  -- /pay: points sent between users
  CREATE TABLE point_transfers (
    id        INTEGER PRIMARY KEY,
    guild_id  TEXT,
    from_user TEXT NOT NULL,
    to_user   TEXT NOT NULL,
    amount    INTEGER NOT NULL,
    at        INTEGER NOT NULL
  );
  CREATE INDEX point_transfers_from ON point_transfers(from_user, at);
  `,
  /* 25 */ `
  -- $casino: blackjack hands (kept while playing, so a redeploy doesn't lose them) and slot spins
  CREATE TABLE casino_games (
    id         INTEGER PRIMARY KEY,
    kind       TEXT NOT NULL,      -- blackjack | slots
    guild_id   TEXT,
    channel_id TEXT,
    message_id TEXT,
    user_id    TEXT NOT NULL,
    bet        INTEGER NOT NULL,   -- total stake (a doubled hand has twice the opening bet)
    payout     INTEGER,            -- null while playing
    state      TEXT NOT NULL,      -- JSON: cards, or the slot reels
    status     TEXT NOT NULL,      -- playing | done
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX casino_games_playing ON casino_games(status, updated_at);
  CREATE INDEX casino_games_user ON casino_games(user_id, kind);
  `,
  /* 26 */ `
  -- +100 bet points to the Discord users linked to a player, once per logged game
  CREATE TABLE game_rewards (
    match_id TEXT NOT NULL,
    user_id  TEXT NOT NULL,
    points   INTEGER NOT NULL,
    at       INTEGER NOT NULL,
    PRIMARY KEY (match_id, user_id)
  );
  `,
  /* 27 */ `-- foreign_keys=off
  -- a bet post for every tracked player in a game (was one per game per server): the unique key
  -- becomes (server, match, player). SQLite can't drop a UNIQUE, so the table is rebuilt (bets and
  -- props point at it by name and keep their rows: foreign keys are off for this step)
  CREATE TABLE bet_rounds_new (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id   TEXT NOT NULL,
    match_id   TEXT NOT NULL,
    puuid      TEXT NOT NULL,
    team_id    INTEGER NOT NULL,
    queue_id   INTEGER NOT NULL,
    players    TEXT NOT NULL,
    opponents  TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    message_id TEXT,
    opened_at  INTEGER NOT NULL,
    closes_at  INTEGER NOT NULL,
    status     TEXT NOT NULL DEFAULT 'open',
    result     TEXT,
    has_draft  INTEGER NOT NULL DEFAULT 0,
    participants TEXT NOT NULL DEFAULT '[]',
    history    TEXT,
    win_odds   REAL NOT NULL DEFAULT 2,
    loss_odds  REAL NOT NULL DEFAULT 2,
    markets    TEXT NOT NULL DEFAULT '[]',
    outcome    TEXT,
    matchup    TEXT,
    UNIQUE (guild_id, match_id, puuid)
  );
  INSERT INTO bet_rounds_new (id, guild_id, match_id, puuid, team_id, queue_id, players, opponents, channel_id, message_id,
    opened_at, closes_at, status, result, has_draft, participants, history, win_odds, loss_odds, markets, outcome, matchup)
  SELECT id, guild_id, match_id, puuid, team_id, queue_id, players, opponents, channel_id, message_id,
    opened_at, closes_at, status, result, has_draft, participants, history, win_odds, loss_odds, markets, outcome, matchup
  FROM bet_rounds;
  DROP TABLE bet_rounds;
  ALTER TABLE bet_rounds_new RENAME TO bet_rounds;
  CREATE INDEX bet_rounds_status ON bet_rounds(status);
  CREATE INDEX bet_rounds_match ON bet_rounds(match_id);
  `,
  /* 28 */ `
  -- $casino: games only start in this channel when set (NULL = anywhere)
  ALTER TABLE guilds ADD COLUMN casino_channel_id TEXT;
  `,
  /* 29 */ `
  -- daily lotto: one draw per server per local day (tickets = the recap's games played)
  CREATE TABLE lotto_draws (
    guild_id      TEXT NOT NULL,
    day_key       TEXT NOT NULL,
    pot           INTEGER NOT NULL,
    total_tickets INTEGER NOT NULL,
    winner_puuid  TEXT,              -- null: nobody linked to win it, the pot rolls over
    winner_users  TEXT NOT NULL DEFAULT '[]',
    entries       TEXT NOT NULL,     -- JSON [{puuid, name, tickets, linked}]
    at            INTEGER NOT NULL,
    PRIMARY KEY (guild_id, day_key)
  );
  `,
];

export type DB = DatabaseSync;

export function openDb(path: string): DB {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
    applyPendingImport(path);
  }
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

function migrate(db: DB): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let v = row.user_version; v < MIGRATIONS.length; v++) {
    // a table rebuild (drop + rename) runs with foreign keys off, or dropping the old table would
    // cascade-delete the rows pointing at it; checked before committing (SQLite's documented way)
    const noFk = MIGRATIONS[v]!.startsWith('-- foreign_keys=off');
    if (noFk) db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]!);
      if (noFk) {
        const bad = db.prepare('PRAGMA foreign_key_check').all();
        if (bad.length) throw new Error(`migration ${v + 1}: ${bad.length} broken foreign keys`);
      }
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    } finally {
      if (noFk) db.exec('PRAGMA foreign_keys = ON');
    }
  }
}

export function tx<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
