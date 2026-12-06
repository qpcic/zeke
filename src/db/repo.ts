import type { DB } from './db.ts';
import type { Platform } from '../riot/regions.ts';
import type { MatchDto } from '../riot/types.ts';

export interface GuildRow {
  guild_id: string; log_channel_id: string | null; timezone: string; created_at: number;
  recap_channel_id: string | null; recap_posted_to: number; bet_channel_id?: string | null;
  casino_channel_id?: string | null;
}
export interface BetRoundRow {
  id: number; guild_id: string; match_id: string; puuid: string; team_id: number; queue_id: number;
  players: string; opponents: string; channel_id: string; message_id: string | null;
  opened_at: number; closes_at: number; status: 'open' | 'locked' | 'settled' | 'void'; result: 'win' | 'loss' | 'remake' | null; has_draft: number; participants: string; history?: string | null;
  win_odds: number; loss_odds: number; markets: string; outcome?: string | null; matchup?: string | null;
}
/** Wallets are per Discord user, kept under one key (the column used to be a server id). */
export const GLOBAL_WALLET = '*';
export interface BetRow { round_id: number; user_id: string; side: 'win' | 'loss'; amount: number; payout: number | null; placed_at: number; odds: number }
export interface LottoDrawRow {
  guild_id: string; day_key: string; pot: number; total_tickets: number;
  winner_puuid: string | null; winner_users: string; entries: string; at: number;
}
export interface CasinoRow {
  id: number; kind: string; guild_id: string | null; channel_id: string | null; message_id: string | null; user_id: string;
  bet: number; payout: number | null; state: string; status: 'playing' | 'done'; created_at: number; updated_at: number;
}
export interface PropRow { round_id: number; user_id: string; market: string; side: string; odds: number; amount: number; payout: number | null; placed_at: number }
export interface PlayerRow {
  puuid: string; platform: Platform; game_name: string; tag_line: string;
  last_match_check: number; last_rank_check: number; created_at: number;
  next_poll_at: number; last_game_at: number;
}
export interface SnapshotRow {
  puuid: string; queue_type: string; tier: string; division: string; lp: number; wins: number; losses: number; taken_at: number;
}
export type MatchStatus = 'pending' | 'done' | 'ignored';
export interface PlayerMatchRow {
  match_id: string; puuid: string; queue_id: number; status: MatchStatus; win: number; remake: number;
  game_end: number; first_seen: number; lp_delta: number | null; note: string | null;
  tier_after: string | null; div_after: string | null; lp_after: number | null; finalized_at: number | null;
}

/** Thin typed wrapper over prepared statements. */
export class Repo {
  constructor(readonly db: DB, private readonly now: () => number = Date.now) {}

  // ---- guilds ----
  ensureGuild(guildId: string, timezone: string): GuildRow {
    this.db.prepare('INSERT OR IGNORE INTO guilds (guild_id, timezone, created_at) VALUES (?, ?, ?)').run(guildId, timezone, this.now());
    return this.getGuild(guildId)!;
  }
  getGuild(guildId: string) {
    return this.db.prepare('SELECT * FROM guilds WHERE guild_id = ?').get(guildId) as GuildRow | undefined;
  }
  listGuilds() {
    return this.db.prepare('SELECT * FROM guilds').all() as unknown as GuildRow[];
  }
  setGuildChannel(guildId: string, channelId: string | null) {
    this.db.prepare('UPDATE guilds SET log_channel_id = ? WHERE guild_id = ?').run(channelId, guildId);
  }
  setBetChannel(guildId: string, channelId: string | null) {
    this.db.prepare('UPDATE guilds SET bet_channel_id = ? WHERE guild_id = ?').run(channelId, guildId);
  }
  setCasinoChannel(guildId: string, channelId: string | null) {
    this.db.prepare('UPDATE guilds SET casino_channel_id = ? WHERE guild_id = ?').run(channelId, guildId);
  }

  // ---- bets ----
  createBetRound(r: Omit<BetRoundRow, 'id' | 'message_id' | 'status' | 'result' | 'has_draft' | 'win_odds' | 'loss_odds' | 'markets' | 'outcome' | 'matchup'>): number | null {
    const res = this.db.prepare(`INSERT OR IGNORE INTO bet_rounds (guild_id, match_id, puuid, team_id, queue_id, players, opponents, participants, channel_id, opened_at, closes_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(r.guild_id, r.match_id, r.puuid, r.team_id, r.queue_id, r.players, r.opponents, r.participants, r.channel_id, r.opened_at, r.closes_at);
    return res.changes ? Number(res.lastInsertRowid) : null;
  }
  /** Rounds (any server) where this user has a bet, prop or parlay on this match. */
  userRoundsInMatch(matchId: string, userId: string) {
    return this.db.prepare(`SELECT DISTINCT r.* FROM bet_rounds r JOIN (
        SELECT round_id, user_id FROM bets UNION SELECT round_id, user_id FROM bet_props
      ) x ON x.round_id = r.id WHERE r.match_id = ? AND x.user_id = ?`).all(matchId, userId) as unknown as BetRoundRow[];
  }
  getBetRound(id: number) {
    return this.db.prepare('SELECT * FROM bet_rounds WHERE id = ?').get(id) as BetRoundRow | undefined;
  }
  setBetRoundMessage(id: number, messageId: string, hasDraft = false) {
    this.db.prepare('UPDATE bet_rounds SET message_id = ?, has_draft = ? WHERE id = ?').run(messageId, hasDraft ? 1 : 0, id);
  }
  deleteBetRound(id: number) {
    this.db.prepare('DELETE FROM bet_rounds WHERE id = ?').run(id);
  }
  /** Rounds not settled yet, optionally only for some matches. */
  unsettledBetRounds(matchIds?: string[]) {
    const rows = this.db.prepare("SELECT * FROM bet_rounds WHERE status IN ('open', 'locked') ORDER BY id").all() as unknown as BetRoundRow[];
    return matchIds ? rows.filter((r) => matchIds.includes(r.match_id)) : rows;
  }
  setBetRoundStatus(id: number, status: BetRoundRow['status'], result: BetRoundRow['result'] = null) {
    this.db.prepare('UPDATE bet_rounds SET status = ?, result = COALESCE(?, result) WHERE id = ?').run(status, result, id);
  }
  betsFor(roundId: number) {
    return this.db.prepare('SELECT * FROM bets WHERE round_id = ? ORDER BY placed_at').all(roundId) as unknown as BetRow[];
  }
  getBet(roundId: number, userId: string) {
    return this.db.prepare('SELECT * FROM bets WHERE round_id = ? AND user_id = ?').get(roundId, userId) as BetRow | undefined;
  }
  /** Take the stake and record the bet in one go. False if they already bet on this round. */
  placeBet(guildId: string, roundId: number, userId: string, side: 'win' | 'loss', amount: number, at: number, odds = 2): boolean {
    this.db.exec('BEGIN');
    try {
      const res = this.db.prepare('INSERT OR IGNORE INTO bets (round_id, user_id, side, amount, placed_at, odds) VALUES (?, ?, ?, ?, ?, ?)').run(roundId, userId, side, amount, at, odds);
      if (!res.changes) { this.db.exec('ROLLBACK'); return false; }
      this.db.prepare('UPDATE wallets SET points = points - ? WHERE guild_id = ? AND user_id = ?').run(amount, GLOBAL_WALLET, userId);
      this.db.exec('COMMIT');
      return true;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  /** Pay out a round: each bet's payout is credited and recorded; the round gets its final status. */
  settleBetRound(round: BetRoundRow, payouts: Map<string, number>, status: 'settled' | 'void', result: BetRoundRow['result'], props: { user_id: string; market: string; payout: number }[] = [], outcome: string | null = null) {
    this.db.exec('BEGIN');
    try {
      for (const [userId, payout] of payouts) {
        this.db.prepare('UPDATE bets SET payout = ? WHERE round_id = ? AND user_id = ?').run(payout, round.id, userId);
        if (payout) this.db.prepare('UPDATE wallets SET points = points + ? WHERE guild_id = ? AND user_id = ?').run(payout, GLOBAL_WALLET, userId);
      }
      for (const p of props) {
        this.db.prepare('UPDATE bet_props SET payout = ? WHERE round_id = ? AND user_id = ? AND market = ?').run(p.payout, round.id, p.user_id, p.market);
        if (p.payout) this.db.prepare('UPDATE wallets SET points = points + ? WHERE guild_id = ? AND user_id = ?').run(p.payout, GLOBAL_WALLET, p.user_id);
      }
      this.db.prepare('UPDATE bet_rounds SET status = ?, result = ?, outcome = ? WHERE id = ?').run(status, result, outcome, round.id);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  setBetRoundOdds(id: number, winOdds: number, lossOdds: number, markets: string, matchup: string | null = null) {
    this.db.prepare('UPDATE bet_rounds SET win_odds = ?, loss_odds = ?, markets = ?, matchup = ? WHERE id = ?').run(winOdds, lossOdds, markets, matchup, id);
  }
  propsFor(roundId: number) {
    return this.db.prepare('SELECT * FROM bet_props WHERE round_id = ? ORDER BY placed_at').all(roundId) as unknown as PropRow[];
  }
  /** Take the stake and record a prop bet. False if they already bet on this market. */
  placeProp(guildId: string, p: Omit<PropRow, 'payout'>): boolean {
    this.db.exec('BEGIN');
    try {
      const res = this.db.prepare('INSERT OR IGNORE INTO bet_props (round_id, user_id, market, side, odds, amount, placed_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(p.round_id, p.user_id, p.market, p.side, p.odds, p.amount, p.placed_at);
      if (!res.changes) { this.db.exec('ROLLBACK'); return false; }
      this.db.prepare('UPDATE wallets SET points = points - ? WHERE guild_id = ? AND user_id = ?').run(p.amount, GLOBAL_WALLET, p.user_id);
      this.db.exec('COMMIT');
      return true;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  /** One user's bets in a server, newest first: main bets and props, with their round. */
  betHistory(guildId: string, userId: string, limit: number) {
    return this.db.prepare(`
      SELECT * FROM (
        SELECT b.round_id, 'main' AS market, b.side, b.odds, b.amount, b.payout, b.placed_at, r.status, r.result, r.players, r.markets, r.outcome
        FROM bets b JOIN bet_rounds r ON r.id = b.round_id WHERE b.user_id = ?
        UNION ALL
        SELECT p.round_id, p.market, p.side, p.odds, p.amount, p.payout, p.placed_at, r.status, r.result, r.players, r.markets, r.outcome
        FROM bet_props p JOIN bet_rounds r ON r.id = p.round_id WHERE p.user_id = ?
      ) ORDER BY placed_at DESC LIMIT ?
    `).all(userId, userId, limit) as {
      round_id: number; market: string; side: string; odds: number; amount: number; payout: number | null; placed_at: number;
      status: string; result: string | null; players: string; markets: string; outcome: string | null;
    }[];
  }
  /** Who bet on (win) and against (loss) a player's games most, in one server (main bets). */
  fanStats(guildId: string, puuid: string) {
    return this.db.prepare(`
      SELECT b.user_id, b.side, COUNT(*) AS n, SUM(b.amount) AS pts
      FROM bets b JOIN bet_rounds r ON r.id = b.round_id
      WHERE r.guild_id = ? AND r.puuid = ?
      GROUP BY b.user_id, b.side ORDER BY n DESC, pts DESC
    `).all(guildId, puuid) as { user_id: string; side: 'win' | 'loss'; n: number; pts: number }[];
  }
  /** A user's favourite players to bet on / against (by focus player of the round). */
  userFanOf(guildId: string, userId: string) {
    return this.db.prepare(`
      SELECT r.puuid, b.side, COUNT(*) AS n
      FROM bets b JOIN bet_rounds r ON r.id = b.round_id
      WHERE b.user_id = ?
      GROUP BY r.puuid, b.side ORDER BY n DESC
    `).all(userId) as { puuid: string; side: 'win' | 'loss'; n: number }[];
  }
  /** A wallet, created with `start` points on first use. */
  wallet(guildId: string, userId: string, start: number): number {
    void guildId; // points are per Discord user, shared across servers
    this.db.prepare('INSERT OR IGNORE INTO wallets (guild_id, user_id, points) VALUES (?, ?, ?)').run(GLOBAL_WALLET, userId, start);
    return (this.db.prepare('SELECT points FROM wallets WHERE guild_id = ? AND user_id = ?').get(GLOBAL_WALLET, userId) as { points: number }).points;
  }
  setWallet(guildId: string, userId: string, points: number) {
    void guildId;
    this.db.prepare('UPDATE wallets SET points = ? WHERE guild_id = ? AND user_id = ?').run(points, GLOBAL_WALLET, userId);
  }
  walletTop(guildId: string, limit: number) {
    // everyone who has bet in this server, by their (shared) balance
    return this.db.prepare(`
      SELECT w.user_id, w.points FROM wallets w
      WHERE w.guild_id = ? AND w.user_id IN (
        SELECT b.user_id FROM bets b JOIN bet_rounds r ON r.id = b.round_id WHERE r.guild_id = ?
        UNION SELECT p.user_id FROM bet_props p JOIN bet_rounds r ON r.id = p.round_id WHERE r.guild_id = ?
      )
      ORDER BY w.points DESC, w.user_id LIMIT ?
    `).all(GLOBAL_WALLET, guildId, guildId, limit) as { user_id: string; points: number }[];
  }
  /**
   * Move points from one user to another in one go. False (nothing moves) if the sender
   * doesn't have that many. The recipient gets a wallet (start points) first if they have none.
   */
  transferPoints(guildId: string | null, from: string, to: string, amount: number, start: number, at: number): boolean {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const res = this.db.prepare('UPDATE wallets SET points = points - ? WHERE guild_id = ? AND user_id = ? AND points >= ?').run(amount, GLOBAL_WALLET, from, amount);
      if (!res.changes) { this.db.exec('ROLLBACK'); return false; }
      this.db.prepare('INSERT OR IGNORE INTO wallets (guild_id, user_id, points) VALUES (?, ?, ?)').run(GLOBAL_WALLET, to, start);
      this.db.prepare('UPDATE wallets SET points = points + ? WHERE guild_id = ? AND user_id = ?').run(amount, GLOBAL_WALLET, to);
      this.db.prepare('INSERT INTO point_transfers (guild_id, from_user, to_user, amount, at) VALUES (?, ?, ?, ?, ?)').run(guildId, from, to, amount, at);
      this.db.exec('COMMIT');
      return true;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  // ---- casino ----
  /**
   * Take the stake and record a game in one go; with a payout (slots) it's settled right away.
   * Null if they don't have that many points.
   */
  casinoStart(g: { kind: string; guild_id: string | null; channel_id: string | null; user_id: string; bet: number; state: string; payout?: number | null }, start: number, at: number): number | null {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT OR IGNORE INTO wallets (guild_id, user_id, points) VALUES (?, ?, ?)').run(GLOBAL_WALLET, g.user_id, start);
      const res = this.db.prepare('UPDATE wallets SET points = points - ? WHERE guild_id = ? AND user_id = ? AND points >= ?').run(g.bet, GLOBAL_WALLET, g.user_id, g.bet);
      if (!res.changes) { this.db.exec('ROLLBACK'); return null; }
      const done = g.payout !== undefined && g.payout !== null;
      const id = Number(this.db.prepare(`INSERT INTO casino_games (kind, guild_id, channel_id, user_id, bet, payout, state, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(g.kind, g.guild_id, g.channel_id, g.user_id, g.bet, done ? g.payout! : null, g.state, done ? 'done' : 'playing', at, at).lastInsertRowid);
      if (done && g.payout) this.db.prepare('UPDATE wallets SET points = points + ? WHERE guild_id = ? AND user_id = ?').run(g.payout, GLOBAL_WALLET, g.user_id);
      this.db.exec('COMMIT');
      return id;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  casinoGet(id: number) {
    return this.db.prepare('SELECT * FROM casino_games WHERE id = ?').get(id) as CasinoRow | undefined;
  }
  casinoSetMessage(id: number, channelId: string | null, messageId: string) {
    this.db.prepare('UPDATE casino_games SET channel_id = COALESCE(?, channel_id), message_id = ? WHERE id = ?').run(channelId, messageId, id);
  }
  /** A move in a hand still being played (only while status is playing). */
  casinoUpdate(id: number, state: string, at: number): boolean {
    return !!this.db.prepare("UPDATE casino_games SET state = ?, updated_at = ? WHERE id = ? AND status = 'playing'").run(state, at, id).changes;
  }
  /** Double down: take the extra stake. False if they can't cover it. */
  casinoRaise(id: number, userId: string, extra: number, state: string, at: number): boolean {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const res = this.db.prepare('UPDATE wallets SET points = points - ? WHERE guild_id = ? AND user_id = ? AND points >= ?').run(extra, GLOBAL_WALLET, userId, extra);
      if (!res.changes) { this.db.exec('ROLLBACK'); return false; }
      this.db.prepare("UPDATE casino_games SET bet = bet + ?, state = ?, updated_at = ? WHERE id = ? AND status = 'playing'").run(extra, state, at, id);
      this.db.exec('COMMIT');
      return true;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  /** Finish a hand and pay it out (once). */
  casinoSettle(id: number, state: string, payout: number, at: number): boolean {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db.prepare("SELECT user_id FROM casino_games WHERE id = ? AND status = 'playing'").get(id) as { user_id: string } | undefined;
      if (!row) { this.db.exec('ROLLBACK'); return false; }
      this.db.prepare("UPDATE casino_games SET state = ?, payout = ?, status = 'done', updated_at = ? WHERE id = ?").run(state, payout, at, id);
      if (payout) this.db.prepare('UPDATE wallets SET points = points + ? WHERE guild_id = ? AND user_id = ?').run(payout, GLOBAL_WALLET, row.user_id);
      this.db.exec('COMMIT');
      return true;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  /** Hands left mid-play since before this time. */
  casinoStale(beforeMs: number) {
    return this.db.prepare("SELECT * FROM casino_games WHERE status = 'playing' AND updated_at < ?").all(beforeMs) as unknown as CasinoRow[];
  }
  /** The biggest slots win in one server (for the $casino panel), or none. */
  casinoTopWin(guildId: string) {
    return this.db.prepare(`SELECT * FROM casino_games WHERE kind = 'slots' AND guild_id = ? AND status = 'done' AND payout > bet
      ORDER BY payout - bet DESC, id LIMIT 1`).get(guildId) as CasinoRow | undefined;
  }
  /**
   * Owner reset: refund every hand still being played, then delete all casino games (every server).
   * Balances otherwise stay as they are.
   */
  casinoClear(): { games: number; refunded: number } {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const open = this.db.prepare("SELECT user_id, bet FROM casino_games WHERE status = 'playing'").all() as { user_id: string; bet: number }[];
      for (const g of open) this.db.prepare('UPDATE wallets SET points = points + ? WHERE guild_id = ? AND user_id = ?').run(g.bet, GLOBAL_WALLET, g.user_id);
      const games = Number(this.db.prepare('DELETE FROM casino_games').run().changes);
      this.db.prepare("DELETE FROM kv WHERE key LIKE 'blade:%' OR key LIKE 'darkseal:%'").run(); // Blade spins waiting, Dark Seal stacks
      this.db.exec('COMMIT');
      return { games, refunded: open.length };
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  /** Everyone's casino numbers, for $casino stats. */
  casinoGlobal() {
    const n = (v: unknown) => Number(v ?? 0);
    const games = (this.db.prepare(`SELECT kind, COUNT(*) AS games, SUM(bet) AS wagered, SUM(payout) AS paid, COUNT(DISTINCT user_id) AS players
      FROM casino_games WHERE status = 'done' GROUP BY kind`).all() as { kind: string; games: number; wagered: number; paid: number; players: number }[])
      .map((r) => ({ kind: r.kind, games: n(r.games), wagered: n(r.wagered), paid: n(r.paid), players: n(r.players) }));
    const players = n((this.db.prepare("SELECT COUNT(DISTINCT user_id) AS c FROM casino_games WHERE status = 'done'").get() as { c: number }).c);
    const jackpots = (this.db.prepare(`SELECT id, user_id, CAST(json_extract(state, '$.jackpot') AS INTEGER) AS amount, created_at
      FROM casino_games WHERE kind = 'slots' AND json_extract(state, '$.jackpot') > 0 ORDER BY id DESC`).all() as { id: number; user_id: string; amount: number; created_at: number }[])
      .map((r) => ({ id: n(r.id), user_id: r.user_id, amount: n(r.amount), at: n(r.created_at) }));
    const spinsSince = n((this.db.prepare("SELECT COUNT(*) AS c FROM casino_games WHERE kind = 'slots' AND id > ?").get(jackpots[0]?.id ?? 0) as { c: number }).c);
    const freeSpins = n((this.db.prepare("SELECT COUNT(*) AS c FROM casino_games WHERE kind = 'slots' AND json_extract(state, '$.free') > 0").get() as { c: number }).c);
    const blackjacks = n((this.db.prepare("SELECT COUNT(*) AS c FROM casino_games WHERE kind = 'blackjack' AND json_extract(state, '$.result') = 'blackjack'").get() as { c: number }).c);
    const biggest = (this.db.prepare(`SELECT user_id, kind, bet, payout, created_at FROM casino_games
      WHERE status = 'done' AND payout > bet ORDER BY payout - bet DESC, id LIMIT 5`).all() as { user_id: string; kind: string; bet: number; payout: number; created_at: number }[])
      .map((r) => ({ user_id: r.user_id, kind: r.kind, bet: n(r.bet), payout: n(r.payout), at: n(r.created_at) }));
    const byNet = (dir: 'DESC' | 'ASC') => (this.db.prepare(`SELECT user_id, SUM(payout - bet) AS net, COUNT(*) AS games FROM casino_games
      WHERE status = 'done' GROUP BY user_id ORDER BY net ${dir}, user_id LIMIT 5`).all() as { user_id: string; net: number; games: number }[])
      .map((r) => ({ user_id: r.user_id, net: n(r.net), games: n(r.games) }));
    return { games, players, jackpots, spinsSince, freeSpins, blackjacks, biggest, winners: byNet('DESC'), losers: byNet('ASC') };
  }
  /** One user's casino record: games, net, biggest win. */
  casinoStats(userId: string) {
    const r = this.db.prepare(`SELECT COUNT(*) AS games, COALESCE(SUM(payout - bet), 0) AS net, COALESCE(MAX(payout - bet), 0) AS best
      FROM casino_games WHERE user_id = ? AND status = 'done'`).get(userId) as { games: number; net: number; best: number };
    return { games: Number(r.games), net: Number(r.net), best: Number(r.best) };
  }

  /**
   * How many different people bet on a player's game (any server): bets, props or parlays on
   * that player's own bet post for the game.
   */
  bettorsOn(matchId: string, puuid: string): number {
    const r = this.db.prepare(`
      SELECT COUNT(DISTINCT x.user_id) AS n FROM (
        SELECT user_id, round_id FROM bets UNION SELECT user_id, round_id FROM bet_props
      ) x JOIN bet_rounds r ON r.id = x.round_id
      WHERE r.match_id = ? AND r.puuid = ?
    `).get(matchId, puuid) as { n: number };
    return Number(r.n);
  }

  /** Pay a user for playing a logged game, once per game. False if they already got it. */
  rewardGame(matchId: string, userId: string, points: number, start: number, at: number): boolean {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const res = this.db.prepare('INSERT OR IGNORE INTO game_rewards (match_id, user_id, points, at) VALUES (?, ?, ?, ?)').run(matchId, userId, points, at);
      if (!res.changes) { this.db.exec('ROLLBACK'); return false; }
      this.db.prepare('INSERT OR IGNORE INTO wallets (guild_id, user_id, points) VALUES (?, ?, ?)').run(GLOBAL_WALLET, userId, start);
      this.db.prepare('UPDATE wallets SET points = points + ? WHERE guild_id = ? AND user_id = ?').run(points, GLOBAL_WALLET, userId);
      this.db.exec('COMMIT');
      return true;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  // ---- owner tools ($admin points) ----
  /** Add (or take, with a negative delta) points; never below 0. Returns the new balance. */
  walletAdjust(userId: string, delta: number, start: number): number {
    this.db.prepare('INSERT OR IGNORE INTO wallets (guild_id, user_id, points) VALUES (?, ?, ?)').run(GLOBAL_WALLET, userId, start);
    this.db.prepare('UPDATE wallets SET points = MAX(0, points + ?) WHERE guild_id = ? AND user_id = ?').run(delta, GLOBAL_WALLET, userId);
    return (this.db.prepare('SELECT points FROM wallets WHERE guild_id = ? AND user_id = ?').get(GLOBAL_WALLET, userId) as { points: number }).points;
  }
  walletPut(userId: string, points: number) {
    this.db.prepare(`INSERT INTO wallets (guild_id, user_id, points) VALUES (?, ?, ?)
      ON CONFLICT(guild_id, user_id) DO UPDATE SET points = excluded.points`).run(GLOBAL_WALLET, userId, points);
  }
  /** Everyone's balance to `points`. Returns how many wallets. */
  walletsResetAll(points: number): number {
    return Number(this.db.prepare('UPDATE wallets SET points = ?').run(points).changes);
  }
  /** Give everyone with a wallet `delta` (negative takes, never below 0). */
  walletsAddAll(delta: number): number {
    return Number(this.db.prepare('UPDATE wallets SET points = MAX(0, points + ?)').run(delta).changes);
  }
  /** Delete every bet, prop and round (history, fans, open posts) and every wallet. */
  wipeBets(): { rounds: number; bets: number; wallets: number } {
    const n = (t: string) => (this.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
    const out = { rounds: n('bet_rounds'), bets: n('bets') + n('bet_props'), wallets: n('wallets') };
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.exec('DELETE FROM bet_props; DELETE FROM bets; DELETE FROM bet_rounds; DELETE FROM wallets; DELETE FROM point_transfers; DELETE FROM casino_games; DELETE FROM game_rewards;');
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return out;
  }
  walletCount(): { n: number; total: number } {
    const r = this.db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(points), 0) AS total FROM wallets').get() as { n: number; total: number };
    return { n: Number(r.n), total: Number(r.total) };
  }

  /** Richest anywhere (shared balances). */
  walletTopGlobal(limit: number) {
    return this.db.prepare('SELECT user_id, points FROM wallets WHERE guild_id = ? ORDER BY points DESC, user_id LIMIT ?').all(GLOBAL_WALLET, limit) as { user_id: string; points: number }[];
  }
  /** Settled bets of one user in one server: won, lost and net. */
  betRecord(guildId: string, userId: string) {
    return this.db.prepare(`
      SELECT COUNT(*) FILTER (WHERE x.payout > x.amount) AS won,
             COUNT(*) FILTER (WHERE x.payout = 0) AS lost,
             COALESCE(SUM(x.payout - x.amount), 0) AS net
      FROM (
        SELECT b.payout, b.amount, b.round_id FROM bets b WHERE b.user_id = ?
        UNION ALL
        SELECT p.payout, p.amount, p.round_id FROM bet_props p WHERE p.user_id = ?
      ) x JOIN bet_rounds r ON r.id = x.round_id
      WHERE r.status = 'settled' AND x.payout IS NOT NULL
    `).get(userId, userId) as { won: number; lost: number; net: number };
  }
  // ---- in-house 5v5 ----
  /** The 5v5 list (with player info), pool members flagged. */
  inhouseList() {
    return this.db.prepare(`
      SELECT p.*, i.main_role, i.rating, i.wins, i.losses, i.forced_roles,
        (SELECT 1 FROM inhouse_pool q WHERE q.puuid = i.puuid) IS NOT NULL AS in_pool
      FROM inhouse_players i JOIN players p ON p.puuid = i.puuid
      ORDER BY p.game_name COLLATE NOCASE
    `).all() as unknown as (PlayerRow & { main_role: string; in_pool: number; rating: number; wins: number; losses: number; forced_roles: string })[];
  }
  inhouseMatchCreate(m: { mode: string; blue: string; red: string; balance?: string }, at: number): number {
    return Number(this.db.prepare('INSERT INTO inhouse_matches (created_at, mode, blue, red, balance) VALUES (?, ?, ?, ?, ?)').run(at, m.mode, m.blue, m.red, m.balance ?? 'rank').lastInsertRowid);
  }
  inhouseMatch(id: number) {
    return this.db.prepare('SELECT * FROM inhouse_matches WHERE id = ?').get(id) as
      { id: number; created_at: number; mode: string; blue: string; red: string; winner: 'blue' | 'red' | null; deltas: string | null; decided_at: number | null; balance: string } | undefined;
  }
  /**
   * Set (winner) or clear (null) a game's result, applying the rating changes and W/L in one go.
   * `apply` is +1 to add them, -1 to take them back (undo).
   */
  inhouseResult(id: number, winner: 'blue' | 'red' | null, changes: { puuid: string; delta: number; won: boolean }[], apply: 1 | -1, at: number) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const c of changes) {
        this.db.prepare('UPDATE inhouse_players SET rating = rating + ?, wins = wins + ?, losses = losses + ? WHERE puuid = ?')
          .run(apply * c.delta, c.won ? apply : 0, c.won ? 0 : apply, c.puuid);
      }
      const deltas = Object.fromEntries(changes.map((c) => [c.puuid, c.delta]));
      this.db.prepare('UPDATE inhouse_matches SET winner = ?, deltas = ?, decided_at = ? WHERE id = ?')
        .run(winner, winner ? JSON.stringify(deltas) : null, winner ? at : null, id);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  /** Forced roles for someone on the list ('' = any); kept until changed. False if not listed. */
  inhouseForce(puuid: string, roles: string[]): boolean {
    return this.db.prepare('UPDATE inhouse_players SET forced_roles = ? WHERE puuid = ?').run(roles.join(','), puuid).changes > 0;
  }
  /** Clear forced roles for these people (default: everyone on the list). */
  inhouseForceClear(puuids?: string[]) {
    if (!puuids) return void this.db.prepare("UPDATE inhouse_players SET forced_roles = ''").run();
    for (const p of puuids) this.db.prepare("UPDATE inhouse_players SET forced_roles = '' WHERE puuid = ?").run(p);
  }
  /** The pool becomes exactly these people. */
  inhousePoolSet(puuids: string[], at: number) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const keep = puuids.map((p) => `'${p.replace(/'/g, "''")}'`).join(',');
      this.db.prepare(`DELETE FROM inhouse_pool${puuids.length ? ` WHERE puuid NOT IN (${keep})` : ''}`).run();
      for (const p of puuids) this.db.prepare('INSERT OR IGNORE INTO inhouse_pool (puuid, added_at) VALUES (?, ?)').run(p, at);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  inhouseSet(puuid: string, mainRole: string, at: number) {
    this.db.prepare(`INSERT INTO inhouse_players (puuid, main_role, added_at) VALUES (?, ?, ?)
      ON CONFLICT(puuid) DO UPDATE SET main_role = excluded.main_role`).run(puuid, mainRole, at);
  }
  inhouseUnlist(puuid: string): boolean {
    this.db.prepare('DELETE FROM inhouse_pool WHERE puuid = ?').run(puuid);
    return this.db.prepare('DELETE FROM inhouse_players WHERE puuid = ?').run(puuid).changes > 0;
  }
  /** False if already in the pool. */
  inhousePoolAdd(puuid: string, at: number): boolean {
    return this.db.prepare('INSERT OR IGNORE INTO inhouse_pool (puuid, added_at) VALUES (?, ?)').run(puuid, at).changes > 0;
  }
  inhousePoolRemove(puuid: string): boolean {
    return this.db.prepare('DELETE FROM inhouse_pool WHERE puuid = ?').run(puuid).changes > 0;
  }
  inhousePoolClear(): number {
    return Number(this.db.prepare('DELETE FROM inhouse_pool').run().changes);
  }

  /** Discord users linked to an account. */
  /** Record a lotto draw (once per server and day). False if that day was already drawn. */
  saveLottoDraw(d: LottoDrawRow): boolean {
    return !!this.db.prepare(`INSERT OR IGNORE INTO lotto_draws (guild_id, day_key, pot, total_tickets, winner_puuid, winner_users, entries, at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(d.guild_id, d.day_key, d.pot, d.total_tickets, d.winner_puuid, d.winner_users, d.entries, d.at).changes;
  }
  lastLottoDraw(guildId: string) {
    return this.db.prepare('SELECT * FROM lotto_draws WHERE guild_id = ? ORDER BY day_key DESC LIMIT 1').get(guildId) as LottoDrawRow | undefined;
  }
  usersLinkedTo(puuid: string): string[] {
    return (this.db.prepare('SELECT discord_user_id AS id FROM links WHERE puuid = ?').all(puuid) as { id: string }[]).map((r) => r.id);
  }

  setGuildTimezone(guildId: string, tz: string) {
    this.db.prepare('UPDATE guilds SET timezone = ? WHERE guild_id = ?').run(tz, guildId);
  }

  // ---- players / tracking ----
  upsertPlayer(p: { puuid: string; platform: Platform; gameName: string; tagLine: string; lastMatchCheck: number }) {
    this.db.prepare(`
      INSERT INTO players (puuid, platform, game_name, tag_line, last_match_check, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(puuid) DO UPDATE SET platform = excluded.platform, game_name = excluded.game_name, tag_line = excluded.tag_line
    `).run(p.puuid, p.platform, p.gameName, p.tagLine, p.lastMatchCheck, this.now());
    this.db.prepare('UPDATE players SET name_seen_at = ? WHERE puuid = ?').run(this.now(), p.puuid); // account-v1 is current
  }
  getPlayer(puuid: string) {
    return this.db.prepare('SELECT * FROM players WHERE puuid = ?').get(puuid) as PlayerRow | undefined;
  }
  /** Case-insensitive Riot ID lookup; Riot IDs are globally unique, platform only narrows it. */
  findPlayerByRiotId(gameName: string, tagLine: string, platform?: string) {
    return this.db.prepare(`
      SELECT * FROM players WHERE lower(game_name) = lower(?) AND lower(tag_line) = lower(?) AND (? IS NULL OR platform = ?)
      ORDER BY created_at LIMIT 1
    `).get(gameName, tagLine, platform ?? null, platform ?? null) as PlayerRow | undefined;
  }
  /** Every known player. Players are global: once added (any server, link or lookup) they stay tracked. */
  // ---- usage stats ($admin stats / health) ----
  recordCommand(c: { at: number; name: string; style: string; userId: string; guildId: string | null; ok: boolean; ms: number }) {
    this.db.prepare('INSERT INTO command_usage (at, name, style, user_id, guild_id, ok, ms) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(c.at, c.name, c.style, c.userId, c.guildId, c.ok ? 1 : 0, Math.round(c.ms));
    // keep a year of history
    if (Math.random() < 0.01) this.db.prepare('DELETE FROM command_usage WHERE at < ?').run(c.at - 365 * 86_400_000);
  }

  usageSince(since: number) {
    const one = <T>(sql: string, ...a: (number | string)[]) => this.db.prepare(sql).get(...a) as T;
    const all = <T>(sql: string, ...a: (number | string)[]) => this.db.prepare(sql).all(...a) as unknown as T[];
    return {
      totals: one<{ n: number; users: number; guilds: number; errors: number; avg_ms: number | null }>(
        'SELECT COUNT(*) AS n, COUNT(DISTINCT user_id) AS users, COUNT(DISTINCT guild_id) AS guilds, SUM(ok = 0) AS errors, AVG(ms) AS avg_ms FROM command_usage WHERE at >= ?', since),
      byName: all<{ name: string; n: number; errors: number }>('SELECT name, COUNT(*) AS n, SUM(ok = 0) AS errors FROM command_usage WHERE at >= ? GROUP BY name ORDER BY n DESC LIMIT 12', since),
      byStyle: all<{ style: string; n: number }>('SELECT style, COUNT(*) AS n FROM command_usage WHERE at >= ? GROUP BY style ORDER BY n DESC', since),
      byGuild: all<{ guild_id: string | null; n: number; users: number }>('SELECT guild_id, COUNT(*) AS n, COUNT(DISTINCT user_id) AS users FROM command_usage WHERE at >= ? GROUP BY guild_id ORDER BY n DESC LIMIT 6', since),
      byUser: all<{ user_id: string; n: number }>('SELECT user_id, COUNT(*) AS n FROM command_usage WHERE at >= ? GROUP BY user_id ORDER BY n DESC LIMIT 5', since),
      byDay: all<{ day: string; n: number }>("SELECT date(at / 1000, 'unixepoch') AS day, COUNT(*) AS n FROM command_usage WHERE at >= ? GROUP BY day ORDER BY day", since),
      newLinks: one<{ n: number }>('SELECT COUNT(*) AS n FROM links WHERE linked_at >= ?', since).n,
      newPlayers: one<{ n: number }>('SELECT COUNT(*) AS n FROM players WHERE created_at >= ?', since).n,
      games: one<{ n: number; players: number }>("SELECT COUNT(DISTINCT match_id) AS n, COUNT(DISTINCT puuid) AS players FROM player_matches WHERE status = 'done' AND game_end >= ?", since),
    };
  }

  /** Row counts for `$admin health`. */
  tableCounts() {
    const n = (t: string) => (this.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
    return {
      players: n('players'),
      links: n('links'),
      linkedUsers: this.linkedUserCount(),
      tracked: n('tracked'),
      guilds: n('guilds'),
      matches: n('player_matches'),
      pending: (this.db.prepare("SELECT COUNT(*) AS n FROM player_matches WHERE status = 'pending'").get() as { n: number }).n,
      cachedMatches: n('match_cache'),
      lpEvents: n('lp_events'),
      recapGuilds: (this.db.prepare('SELECT COUNT(*) AS n FROM guilds WHERE recap_channel_id IS NOT NULL').get() as { n: number }).n,
      logGuilds: (this.db.prepare('SELECT COUNT(*) AS n FROM guilds WHERE log_channel_id IS NOT NULL').get() as { n: number }).n,
    };
  }

  /** Poll queue: players due now and how late the oldest one is. */
  pollBacklog(now: number): { due: number; oldestDueAt: number | null } {
    const r = this.db.prepare('SELECT COUNT(*) AS n, MIN(next_poll_at) AS oldest FROM players WHERE next_poll_at <= ?').get(now) as { n: number; oldest: number | null };
    return { due: r.n, oldestDueAt: r.oldest };
  }

  linkedPuuids(): Set<string> {
    return new Set((this.db.prepare('SELECT DISTINCT puuid FROM links').all() as { puuid: string }[]).map((r) => r.puuid));
  }

  linkedUserIds(): string[] {
    return (this.db.prepare('SELECT DISTINCT discord_user_id AS id FROM links').all() as { id: string }[]).map((r) => r.id);
  }

  /** Discord users with at least one linked account. */
  linkedUserCount(): number {
    return (this.db.prepare('SELECT COUNT(DISTINCT discord_user_id) AS n FROM links').get() as { n: number }).n;
  }
  activePlayers() {
    return this.db.prepare('SELECT * FROM players ORDER BY created_at').all() as unknown as PlayerRow[];
  }
  /** Players whose next poll is due. */
  duePlayers(nowMs: number) {
    return this.db.prepare('SELECT * FROM players WHERE next_poll_at <= ? ORDER BY next_poll_at, created_at').all(nowMs) as unknown as PlayerRow[];
  }
  /** Players tracked in a server with bets on that aren't due for a poll (idle): their game starts are watched every tick. */
  betWatchPlayers(nowMs: number) {
    return this.db.prepare(`
      SELECT DISTINCT p.* FROM players p
      JOIN tracked t ON t.puuid = p.puuid JOIN guilds g ON g.guild_id = t.guild_id
      WHERE g.bet_channel_id IS NOT NULL AND p.next_poll_at > ?
    `).all(nowMs) as unknown as PlayerRow[];
  }
  /** Linked by someone or on a server leaderboard. */
  isAnchored(puuid: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM tracked WHERE puuid = ? UNION SELECT 1 FROM links WHERE puuid = ? LIMIT 1').get(puuid, puuid);
  }
  setNextPoll(puuid: string, ms: number) {
    this.db.prepare('UPDATE players SET next_poll_at = ? WHERE puuid = ?').run(ms, puuid);
  }
  bumpLastGame(puuid: string, gameEndMs: number) {
    this.db.prepare('UPDATE players SET last_game_at = MAX(last_game_at, ?) WHERE puuid = ?').run(gameEndMs, puuid);
  }
  renamePlayer(puuid: string, gameName: string, tagLine: string) {
    this.db.prepare('UPDATE players SET game_name = ?, tag_line = ?, name_seen_at = ? WHERE puuid = ?').run(gameName, tagLine, this.now(), puuid);
  }
  setLastMatchCheck(puuid: string, epochSec: number) {
    this.db.prepare('UPDATE players SET last_match_check = ? WHERE puuid = ?').run(epochSec, puuid);
  }
  setLastRankCheck(puuid: string, ms: number) {
    this.db.prepare('UPDATE players SET last_rank_check = ? WHERE puuid = ?').run(ms, puuid);
  }

  track(guildId: string, puuid: string, addedBy?: string): boolean {
    const r = this.db.prepare('INSERT OR IGNORE INTO tracked (guild_id, puuid, added_by, added_at) VALUES (?, ?, ?, ?)')
      .run(guildId, puuid, addedBy ?? null, this.now());
    return r.changes > 0;
  }
  /** Removes the account from this server's leaderboard only; the player and their history stay. */
  untrack(guildId: string, puuid: string): boolean {
    const r = this.db.prepare('DELETE FROM tracked WHERE guild_id = ? AND puuid = ?').run(guildId, puuid);
    return r.changes > 0;
  }

  // ---- links (several accounts per Discord user, one main) ----
  /** Link an account. The first one becomes main. */
  link(discordUserId: string, puuid: string): { added: boolean; isMain: boolean } {
    const existing = this.db.prepare('SELECT is_main FROM links WHERE discord_user_id = ? AND puuid = ?').get(discordUserId, puuid) as { is_main: number } | undefined;
    if (existing) return { added: false, isMain: !!existing.is_main };
    const isMain = !this.getLink(discordUserId);
    this.db.prepare('INSERT INTO links (discord_user_id, puuid, is_main, linked_at) VALUES (?, ?, ?, ?)').run(discordUserId, puuid, isMain ? 1 : 0, this.now());
    return { added: true, isMain };
  }
  /** Remove one link. If it was the main, the oldest remaining account becomes main. */
  unlink(discordUserId: string, puuid: string): { player: PlayerRow; newMain: PlayerRow | null } | null {
    const row = this.db.prepare('SELECT is_main FROM links WHERE discord_user_id = ? AND puuid = ?').get(discordUserId, puuid) as { is_main: number } | undefined;
    if (!row) return null;
    const player = this.getPlayer(puuid)!;
    this.db.prepare('DELETE FROM links WHERE discord_user_id = ? AND puuid = ?').run(discordUserId, puuid);
    let newMain: PlayerRow | null = null;
    if (row.is_main) {
      const next = this.db.prepare('SELECT puuid FROM links WHERE discord_user_id = ? ORDER BY linked_at, rowid LIMIT 1').get(discordUserId) as { puuid: string } | undefined;
      if (next) {
        this.setMainLink(discordUserId, next.puuid);
        newMain = this.getPlayer(next.puuid) ?? null;
      }
    }
    return { player, newMain };
  }
  setMainLink(discordUserId: string, puuid: string): boolean {
    if (!this.db.prepare('SELECT 1 FROM links WHERE discord_user_id = ? AND puuid = ?').get(discordUserId, puuid)) return false;
    this.db.prepare('UPDATE links SET is_main = CASE WHEN puuid = ? THEN 1 ELSE 0 END WHERE discord_user_id = ?').run(puuid, discordUserId);
    return true;
  }
  /** The main link (falls back to the oldest if none is flagged). */
  getLink(discordUserId: string) {
    return this.db.prepare('SELECT * FROM links WHERE discord_user_id = ? ORDER BY is_main DESC, linked_at, rowid LIMIT 1').get(discordUserId) as
      { discord_user_id: string; puuid: string; is_main: number; linked_at: number } | undefined;
  }
  /** Main linked account: used for @mentions and stats commands. */
  linkedPlayer(discordUserId: string): PlayerRow | undefined {
    const l = this.getLink(discordUserId);
    return l ? this.getPlayer(l.puuid) : undefined;
  }
  /** All linked accounts, main first, then in the order they were added. */
  linkedPlayers(discordUserId: string): (PlayerRow & { is_main: number; linked_at: number })[] {
    return this.db.prepare(`
      SELECT p.*, l.is_main, l.linked_at FROM players p JOIN links l ON l.puuid = p.puuid
      WHERE l.discord_user_id = ? ORDER BY l.is_main DESC, l.linked_at, l.rowid
    `).all(discordUserId) as unknown as (PlayerRow & { is_main: number; linked_at: number })[];
  }
  trackedInGuild(guildId: string) {
    return this.db.prepare('SELECT p.* FROM players p JOIN tracked t ON t.puuid = p.puuid WHERE t.guild_id = ? ORDER BY p.game_name COLLATE NOCASE')
      .all(guildId) as unknown as PlayerRow[];
  }
  /** Set (or clear with null) the daily recap channel; postedTo marks days already covered. */
  setRecapChannel(guildId: string, channelId: string | null, postedTo: number) {
    this.db.prepare('UPDATE guilds SET recap_channel_id = ?, recap_posted_to = ? WHERE guild_id = ?').run(channelId, postedTo, guildId);
  }
  markRecapPosted(guildId: string, to: number) {
    this.db.prepare('UPDATE guilds SET recap_posted_to = ? WHERE guild_id = ?').run(to, guildId);
  }
  recapGuilds(): GuildRow[] {
    return this.db.prepare('SELECT * FROM guilds WHERE recap_channel_id IS NOT NULL').all() as unknown as GuildRow[];
  }

  guildsTracking(puuid: string) {
    return this.db.prepare('SELECT g.* FROM guilds g JOIN tracked t ON t.guild_id = g.guild_id WHERE t.puuid = ?')
      .all(puuid) as unknown as GuildRow[];
  }

  // ---- rank snapshots ----
  getSnapshot(puuid: string, queueType: string) {
    return this.db.prepare('SELECT * FROM rank_snapshots WHERE puuid = ? AND queue_type = ?').get(puuid, queueType) as SnapshotRow | undefined;
  }
  getSnapshots(puuid: string) {
    return this.db.prepare('SELECT * FROM rank_snapshots WHERE puuid = ?').all(puuid) as unknown as SnapshotRow[];
  }
  deleteSnapshots(queueType: string) {
    this.db.prepare('DELETE FROM rank_snapshots WHERE queue_type = ?').run(queueType);
  }
  /** Cached ranks (any account) newer than `since`, by puuid. */
  rankCache(puuids: string[], queueType: string, since: number) {
    const out = new Map<string, { tier: string; division: string; lp: number }>();
    const st = this.db.prepare('SELECT tier, division, lp FROM rank_cache WHERE puuid = ? AND queue_type = ? AND fetched_at >= ?');
    for (const p of puuids) {
      const r = st.get(p, queueType, since) as { tier: string; division: string; lp: number } | undefined;
      if (r) out.set(p, r);
    }
    return out;
  }
  putRankCache(puuid: string, queueType: string, r: { tier: string; division: string; lp: number } | null, at: number) {
    this.db.prepare(`INSERT INTO rank_cache (puuid, queue_type, tier, division, lp, fetched_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(puuid, queue_type) DO UPDATE SET tier = excluded.tier, division = excluded.division, lp = excluded.lp, fetched_at = excluded.fetched_at`)
      .run(puuid, queueType, r?.tier ?? 'UNRANKED', r?.division ?? '', r?.lp ?? 0, at);
  }
  setBetRoundHistory(id: number, history: string | null) {
    this.db.prepare('UPDATE bet_rounds SET history = ? WHERE id = ?').run(history, id);
  }

  putSnapshot(s: SnapshotRow) {
    this.db.prepare(`
      INSERT INTO rank_snapshots (puuid, queue_type, tier, division, lp, wins, losses, taken_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(puuid, queue_type) DO UPDATE SET tier = excluded.tier, division = excluded.division, lp = excluded.lp,
        wins = excluded.wins, losses = excluded.losses, taken_at = excluded.taken_at
    `).run(s.puuid, s.queue_type, s.tier, s.division, s.lp, s.wins, s.losses, s.taken_at);
  }

  // ---- matches ----
  getCachedMatch(matchId: string): MatchDto | null {
    const r = this.db.prepare('SELECT json FROM match_cache WHERE match_id = ?').get(matchId) as { json: string } | undefined;
    return r ? (JSON.parse(r.json) as MatchDto) : null;
  }
  cacheMatch(m: MatchDto) {
    this.db.prepare('INSERT INTO match_cache (match_id, json, fetched_at) VALUES (?, ?, ?) ON CONFLICT(match_id) DO UPDATE SET json = excluded.json, fetched_at = excluded.fetched_at')
      .run(m.metadata.matchId, JSON.stringify(m), this.now());
    this.namesFromMatch(m);
  }
  /**
   * Renames for free: every game carries each player's Riot ID at the time. Known players
   * take the name from the newest game seen, so an old game fetched later can't undo a rename.
   */
  namesFromMatch(m: MatchDto): { puuid: string; from: string; to: string }[] {
    const at = m.info.gameEndTimestamp ?? m.info.gameStartTimestamp ?? 0;
    const out: { puuid: string; from: string; to: string }[] = [];
    for (const p of m.info.participants) {
      if (!p.puuid || !p.riotIdGameName || !p.riotIdTagline) continue;
      const row = this.db.prepare('SELECT game_name, tag_line, name_seen_at FROM players WHERE puuid = ?').get(p.puuid) as { game_name: string; tag_line: string; name_seen_at: number } | undefined;
      if (!row || at <= row.name_seen_at) continue;
      const changed = row.game_name !== p.riotIdGameName || row.tag_line !== p.riotIdTagline;
      this.db.prepare('UPDATE players SET game_name = ?, tag_line = ?, name_seen_at = ? WHERE puuid = ?').run(p.riotIdGameName, p.riotIdTagline, at, p.puuid);
      if (changed) out.push({ puuid: p.puuid, from: `${row.game_name}#${row.tag_line}`, to: `${p.riotIdGameName}#${p.riotIdTagline}` });
    }
    return out;
  }
  /** Linked or tracked accounts (the ones worth an account-v1 name check). */
  anchoredPlayers() {
    return this.db.prepare('SELECT * FROM players WHERE puuid IN (SELECT puuid FROM tracked UNION SELECT puuid FROM links) ORDER BY created_at').all() as unknown as PlayerRow[];
  }
  /** How often each champion was played in each role, over every stored game (for /live role order). */
  championRoleCounts(): { championId: number; role: string; n: number }[] {
    return this.db.prepare(`
      SELECT json_extract(p.value, '$.championId') AS championId, json_extract(p.value, '$.teamPosition') AS role, COUNT(*) AS n
      FROM match_cache m, json_each(m.json, '$.info.participants') p
      WHERE json_extract(p.value, '$.teamPosition') IN ('TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY')
      GROUP BY championId, role
    `).all() as { championId: number; role: string; n: number }[];
  }
  /** Cached match only if fetched at/after `since` (older copies carry PUUIDs from a previous API key). */
  getCachedMatchSince(matchId: string, since: number): MatchDto | null {
    const r = this.db.prepare('SELECT json FROM match_cache WHERE match_id = ? AND fetched_at >= ?').get(matchId, since) as { json: string } | undefined;
    return r ? (JSON.parse(r.json) as MatchDto) : null;
  }

  /**
   * Move everything from an old PUUID to a new one (API key changed, so Riot re-encrypted it).
   * Works whether or not a row for the new PUUID already exists (then they're merged).
   */
  rekeyPlayer(oldPuuid: string, newPuuid: string) {
    if (oldPuuid === newPuuid) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare(`
        INSERT OR IGNORE INTO players (puuid, platform, game_name, tag_line, last_match_check, last_rank_check, created_at, next_poll_at, last_game_at)
        SELECT ?, platform, game_name, tag_line, last_match_check, last_rank_check, created_at, 0, last_game_at FROM players WHERE puuid = ?
      `).run(newPuuid, oldPuuid);
      for (const t of ['tracked', 'links', 'rank_snapshots', 'player_matches', 'lp_events', 'posts', 'inhouse_players', 'inhouse_pool']) {
        this.db.prepare(`UPDATE OR IGNORE ${t} SET puuid = ? WHERE puuid = ?`).run(newPuuid, oldPuuid);
        this.db.prepare(`DELETE FROM ${t} WHERE puuid = ?`).run(oldPuuid); // leftovers that collided with existing rows
      }
      // cached matches: point this player's participant entry at the new id
      this.db.prepare("UPDATE match_cache SET json = replace(json, ?, ?) WHERE instr(json, ?) > 0").run(oldPuuid, newPuuid, oldPuuid);
      this.db.prepare('DELETE FROM players WHERE puuid = ?').run(oldPuuid);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  knownMatchIds(puuid: string, ids: string[]): Set<string> {
    if (!ids.length) return new Set();
    const ph = ids.map(() => '?').join(',');
    const rows = this.db.prepare(`SELECT match_id FROM player_matches WHERE puuid = ? AND match_id IN (${ph})`)
      .all(puuid, ...ids) as { match_id: string }[];
    return new Set(rows.map((r) => r.match_id));
  }
  insertPlayerMatch(r: Pick<PlayerMatchRow, 'match_id' | 'puuid' | 'queue_id' | 'status' | 'win' | 'remake' | 'game_end'>) {
    this.db.prepare(`
      INSERT OR IGNORE INTO player_matches (match_id, puuid, queue_id, status, win, remake, game_end, first_seen)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(r.match_id, r.puuid, r.queue_id, r.status, r.win, r.remake, r.game_end, this.now());
  }
  /** Accounts with at least one game waiting for LP. */
  playersWithPending(): PlayerRow[] {
    return this.db.prepare("SELECT * FROM players WHERE puuid IN (SELECT DISTINCT puuid FROM player_matches WHERE status = 'pending')").all() as unknown as PlayerRow[];
  }

  pendingMatches(puuid: string) {
    return this.db.prepare("SELECT * FROM player_matches WHERE puuid = ? AND status = 'pending' ORDER BY game_end")
      .all(puuid) as unknown as PlayerMatchRow[];
  }
  finalizeMatch(matchId: string, puuid: string, f: { lpDelta: number | null; note: string | null; tier?: string; division?: string; lp?: number }) {
    this.db.prepare(`
      UPDATE player_matches SET status = 'done', lp_delta = ?, note = ?, tier_after = ?, div_after = ?, lp_after = ?, finalized_at = ?
      WHERE match_id = ? AND puuid = ?
    `).run(f.lpDelta, f.note, f.tier ?? null, f.division ?? null, f.lp ?? null, this.now(), matchId, puuid);
  }
  getPlayerMatch(matchId: string, puuid: string) {
    return this.db.prepare('SELECT * FROM player_matches WHERE match_id = ? AND puuid = ?').get(matchId, puuid) as PlayerMatchRow | undefined;
  }
  /** Resolved games with a known post-game rank for one queue, oldest first (last `limit`). */
  lpHistory(puuid: string, queueId: number, limit: number) {
    return (this.db.prepare(`
      SELECT * FROM player_matches
      WHERE puuid = ? AND queue_id = ? AND status = 'done' AND remake = 0
      ORDER BY game_end DESC LIMIT ?
    `).all(puuid, queueId, limit) as unknown as PlayerMatchRow[]).reverse();
  }
  /** Done, non-remake games of one queue since a time (oldest first): the LP race graph. */
  lpHistorySince(puuid: string, queueId: number, sinceMs: number) {
    return this.db.prepare(`
      SELECT * FROM player_matches
      WHERE puuid = ? AND queue_id = ? AND status = 'done' AND remake = 0 AND game_end >= ?
      ORDER BY game_end
    `).all(puuid, queueId, sinceMs) as unknown as PlayerMatchRow[];
  }
  latestDoneMatches(puuid: string, limit: number) {
    return this.db.prepare("SELECT * FROM player_matches WHERE puuid = ? AND status = 'done' ORDER BY game_end DESC LIMIT ?")
      .all(puuid, limit) as unknown as PlayerMatchRow[];
  }
  doneMatchesBetween(puuid: string, fromMs: number, toMs: number) {
    return this.db.prepare("SELECT * FROM player_matches WHERE puuid = ? AND status = 'done' AND game_end >= ? AND game_end < ? ORDER BY game_end")
      .all(puuid, fromMs, toMs) as unknown as PlayerMatchRow[];
  }

  // ---- lp events ----
  addLpEvent(e: { puuid: string; queueType: string; delta: number; kind: 'game' | 'adjustment'; matchId?: string | null; at: number }) {
    this.db.prepare('INSERT INTO lp_events (puuid, queue_type, delta, kind, match_id, at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(e.puuid, e.queueType, e.delta, e.kind, e.matchId ?? null, e.at);
  }
  lpEventsBetween(puuid: string, fromMs: number, toMs: number) {
    return this.db.prepare('SELECT * FROM lp_events WHERE puuid = ? AND at >= ? AND at < ? ORDER BY at')
      .all(puuid, fromMs, toMs) as unknown as { queue_type: string; delta: number; kind: string; match_id: string | null; at: number }[];
  }

  // ---- admin ----
  /** Every player with how many Discord links, servers and recorded games they have. */
  playerOverview() {
    return this.db.prepare(`
      SELECT p.puuid, p.game_name, p.tag_line, p.platform, p.created_at, p.last_game_at,
        (SELECT COUNT(*) FROM links l WHERE l.puuid = p.puuid) AS links,
        (SELECT COUNT(*) FROM tracked t WHERE t.puuid = p.puuid) AS servers,
        (SELECT COUNT(*) FROM player_matches m WHERE m.puuid = p.puuid AND m.status = 'done') AS games
      FROM players p ORDER BY games DESC, p.game_name COLLATE NOCASE
    `).all() as unknown as { puuid: string; game_name: string; tag_line: string; platform: string; created_at: number; last_game_at: number; links: number; servers: number; games: number }[];
  }
  allLinks() {
    return this.db.prepare(`
      SELECT l.discord_user_id, l.linked_at, l.is_main, p.game_name, p.tag_line, p.platform
      FROM links l JOIN players p ON p.puuid = l.puuid ORDER BY l.linked_at
    `).all() as unknown as { discord_user_id: string; linked_at: number; is_main: number; game_name: string; tag_line: string; platform: string }[];
  }
  /** Rows that purgePlayer would delete. */
  playerFootprint(puuid: string) {
    const n = (sql: string) => (this.db.prepare(sql).get(puuid) as { n: number }).n;
    return {
      games: n("SELECT COUNT(*) AS n FROM player_matches WHERE puuid = ?"),
      lpEvents: n('SELECT COUNT(*) AS n FROM lp_events WHERE puuid = ?'),
      links: n('SELECT COUNT(*) AS n FROM links WHERE puuid = ?'),
      servers: n('SELECT COUNT(*) AS n FROM tracked WHERE puuid = ?'),
    };
  }
  /** Delete a player completely: games, LP history, ranks, links, server tracks; polling stops. */
  purgePlayer(puuid: string) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const t of ['player_matches', 'lp_events', 'rank_snapshots', 'links', 'tracked', 'posts', 'inhouse_players', 'inhouse_pool']) {
        this.db.prepare(`DELETE FROM ${t} WHERE puuid = ?`).run(puuid);
      }
      this.db.prepare('DELETE FROM players WHERE puuid = ?').run(puuid);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  // ---- user prefs ----
  getDefaultQueue(discordUserId: string): number | null {
    return (this.db.prepare('SELECT default_queue FROM user_prefs WHERE discord_user_id = ?').get(discordUserId) as { default_queue: number } | undefined)?.default_queue ?? null;
  }
  setDefaultQueue(discordUserId: string, queueId: number) {
    this.db.prepare(`
      INSERT INTO user_prefs (discord_user_id, default_queue, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(discord_user_id) DO UPDATE SET default_queue = excluded.default_queue, updated_at = excluded.updated_at
    `).run(discordUserId, queueId, this.now());
  }

  // ---- kv ----
  getKv(key: string): string | null {
    return (this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null;
  }
  setKv(key: string, value: string) {
    this.db.prepare('INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
      .run(key, value, this.now());
  }

  // ---- posts / digests ----
  /** A game-log post (one per log key + match). */
  getLogPost(key: string, matchId: string): { channel_id: string | null; message_id: string | null; final: number } | undefined {
    return this.db.prepare("SELECT channel_id, message_id, final FROM posts WHERE guild_id = ? AND match_id = ? AND puuid = ''").get(key, matchId) as
      { channel_id: string | null; message_id: string | null; final: number } | undefined;
  }
  saveLogPost(key: string, matchId: string, channelId: string | null, messageId: string | null, final: boolean) {
    this.db.prepare(`
      INSERT INTO posts (guild_id, match_id, puuid, posted_at, channel_id, message_id, final) VALUES (?, ?, '', ?, ?, ?, ?)
      ON CONFLICT (guild_id, match_id, puuid) DO UPDATE SET channel_id = excluded.channel_id, message_id = excluded.message_id, final = excluded.final
    `).run(key, matchId, this.now(), channelId, messageId, final ? 1 : 0);
  }
  /** Rank after the last recorded game before `t` in one of these queues (for recap rank changes). */
  rankBefore(puuid: string, queueIds: number[], t: number): { tier: string; division: string; lp: number } | null {
    if (!queueIds.length) return null;
    const r = this.db.prepare(`
      SELECT tier_after AS tier, div_after AS division, lp_after AS lp FROM player_matches
      WHERE puuid = ? AND status = 'done' AND tier_after IS NOT NULL AND game_end < ? AND queue_id IN (${queueIds.map(() => '?').join(',')})
      ORDER BY game_end DESC LIMIT 1
    `).get(puuid, t, ...queueIds) as { tier: string; division: string | null; lp: number | null } | undefined;
    return r ? { tier: r.tier, division: r.division ?? 'I', lp: r.lp ?? 0 } : null;
  }

  /** Every recorded post-game rank (for /peak). */
  rankHistory(puuid: string): { queue_id: number; tier: string; division: string; lp: number; at: number }[] {
    return this.db.prepare(`
      SELECT queue_id, tier_after AS tier, COALESCE(div_after, 'I') AS division, COALESCE(lp_after, 0) AS lp, game_end AS at
      FROM player_matches WHERE puuid = ? AND status = 'done' AND tier_after IS NOT NULL ORDER BY game_end
    `).all(puuid) as unknown as { queue_id: number; tier: string; division: string; lp: number; at: number }[];
  }

  /** Every cached match a player is in (for /live lobby history). */
  cachedMatchesWith(puuid: string): MatchDto[] {
    return (this.db.prepare('SELECT json FROM match_cache WHERE json LIKE ?').all(`%${puuid}%`) as { json: string }[])
      .map((r) => JSON.parse(r.json) as MatchDto);
  }

  /** Tracked rows of one match (every known account that played it). */
  matchRows(matchId: string): PlayerMatchRow[] {
    return this.db.prepare("SELECT * FROM player_matches WHERE match_id = ? AND status != 'ignored' ORDER BY first_seen, puuid").all(matchId) as unknown as PlayerMatchRow[];
  }

  isPosted(guildId: string, matchId: string, puuid: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM posts WHERE guild_id = ? AND match_id = ? AND puuid = ?').get(guildId, matchId, puuid);
  }
  markPosted(guildId: string, matchId: string, puuid: string): boolean {
    const r = this.db.prepare('INSERT OR IGNORE INTO posts (guild_id, match_id, puuid, posted_at) VALUES (?, ?, ?, ?)').run(guildId, matchId, puuid, this.now());
    return r.changes > 0;
  }
  markDigestRun(guildId: string, kind: 'daily' | 'weekly', periodKey: string): boolean {
    const r = this.db.prepare('INSERT OR IGNORE INTO digest_runs (guild_id, kind, period_key, ran_at) VALUES (?, ?, ?, ?)').run(guildId, kind, periodKey, this.now());
    return r.changes > 0;
  }
}
