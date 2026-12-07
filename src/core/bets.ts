import { championName, type AssetSource } from '../assets/ddragon.ts';
import type { BetRoundRow, BetRow, PropRow, Repo } from '../db/repo.ts';
import { absoluteLp, formatRank, type Rank } from './rank.ts';
import { rankAt } from '../render/image/lpGraph.ts';
import { QUEUE_LABEL } from '../riot/types.ts';
import type { PlayerRow } from '../db/repo.ts';
import type { CurrentGameInfo } from '../riot/types.ts';
import type { LiveSeen } from './tracker.ts';
import { assignRoles, roleCounts, type RoleCounts } from './liveRoles.ts';
import type { LogPoster, Reply } from './service.ts';

/**
 * Bets: when a tracked player is spotted in a ranked game, the server's bet channel gets a post
 * with Win / Lose buttons and prop bets. Win / Lose odds come from the ranks of the two teams;
 * props are over/under lines from the player's recent games. Bets close BET_WINDOW_MS after the
 * post; a remake refunds.
 * Points belong to the Discord user (shared by every server) and aren't real: everyone starts
 * with START_POINTS, and anyone who drops
 * below BAILOUT_BELOW gets topped back up to BAILOUT_TO before their next bet.
 */
export const START_POINTS = 1000;
export const BET_WINDOW_MS = 4 * 60_000;
export const BAILOUT_BELOW = 10;
export const BAILOUT_TO = 100;
/** Points for each logged game you play (to every Discord user linked to the account)... */
export const GAME_REWARD = 1000;
/** ...plus this much for each person who bet on that game. */
export const BETTOR_BONUS = 250;
/** Old rounds (before odds) and even matchups. */
export const PAYOUT = 2;
/** Win chance is kept within this range, so odds stay between ~1.3x and ~4x. */
const P_MIN = 0.25, P_MAX = 0.75;
/** Average-LP gap that makes a team a 76/24 favourite (Elo-style, 400 LP = one tier). */
const ODDS_SCALE = 800;
/** Over/under lines sit at the player's average, so both sides pay the same. */
const OVER_UNDER_ODDS = 1.9;
/** Game time over/under line (minutes), the same for every game. */
export const GAME_TIME_LINE = 34.5;
/** Share of ranked games that go past GAME_TIME_LINE, used until a player has enough history. */
const TIME_PRIOR = 0.25;
const TIME_PRIOR_GAMES = 5;
const PROP_SAMPLE = 20;
const RANK_FRESH_MS = 12 * 3_600_000;
const QUEUE_TYPE: Record<number, string> = { 420: 'RANKED_SOLO_5x5', 440: 'RANKED_FLEX_SR' };

/** 'fb' (first blood) isn't offered any more; old rounds that have it still settle. */
export type MarketKey = 'kills' | 'deaths' | 'time' | 'cspm' | 'topdmg' | 'soul' | 'ft' | 'fb' | 'triple' | 'quadra' | 'penta';
export interface Market { key: MarketKey; line?: number; odds: Record<string, number> }
/** multi: biggest multikill in the game (0, 3, 4 or 5); older rounds don't have it */
interface Outcome {
  kills: number; deaths: number; fb: boolean; minutes: number; multi?: number;
  /** newer rounds: CS per minute, top damage on their team, their team got Dragon Soul / first tower (null: can't tell) */
  cspm?: number; topDmg?: boolean; soul?: boolean | null; ft?: boolean | null;
}

/** Yes/no team and damage props: a typical rate, used until a player has enough history. */
const YES_NO_PRIOR = { topdmg: 0.2, soul: 0.35, ft: 0.5 } as const;
const YES_NO_PRIOR_GAMES = 10;

type Match = { info: { gameDuration: number; participants: { puuid: string; teamId: number; totalDamageDealtToChampions: number; totalMinionsKilled: number; neutralMinionsKilled: number }[]; teams: { teamId: number; objectives?: { dragon?: { kills: number }; tower?: { first?: boolean } } }[] } };
/** The player's team got Dragon Soul: 4+ dragons while the other team has fewer (both 4+: elders muddle it, can't tell). */
export function gotSoul(m: Match, team: number): boolean | null {
  const d = (t: number) => m.info.teams.find((x) => x.teamId === t)?.objectives?.dragon?.kills;
  const mine = d(team), theirs = d(team === 100 ? 200 : 100);
  if (mine === undefined || theirs === undefined) return null;
  if (mine >= 4 && theirs >= 4) return null;
  return mine >= 4;
}
export function gotFirstTower(m: Match, team: number): boolean | null {
  const f = m.info.teams.find((x) => x.teamId === team)?.objectives?.tower?.first;
  return f === undefined ? null : f;
}
export function topDamage(m: Match, puuid: string): boolean | null {
  const me = m.info.participants.find((x) => x.puuid === puuid);
  if (!me) return null;
  return me.totalDamageDealtToChampions >= Math.max(...m.info.participants.filter((x) => x.teamId === me.teamId).map((x) => x.totalDamageDealtToChampions));
}
export const csPerMin = (m: Match, puuid: string): number | null => {
  const me = m.info.participants.find((x) => x.puuid === puuid);
  return me && m.info.gameDuration > 0 ? (me.totalMinionsKilled + me.neutralMinionsKilled) / (m.info.gameDuration / 60) : null;
};

/**
 * Multikill props ("gets a triple kill or better" etc.): the chance is the player's own rate over
 * their recent games, pulled towards a typical rate so a short history doesn't give silly odds.
 */
const MULTI: { key: 'triple' | 'quadra' | 'penta'; size: number; prior: number; maxOdds: number }[] = [
  { key: 'triple', size: 3, prior: 0.15, maxOdds: 15 },
  { key: 'quadra', size: 4, prior: 0.03, maxOdds: 50 },
  { key: 'penta', size: 5, prior: 0.006, maxOdds: 150 },
];
const MULTI_PRIOR_GAMES = 10;

/** Odds in 0.05 steps, at least 1.05x. */
const odds = (p: number) => Math.max(1.05, Math.round((1 / p) * 20) / 20);
export const fmtOdds = (o: number) => `${Number(o.toFixed(2))}×`;
/** A round with no result this long after opening is refunded (game never showed up). */
export const ROUND_TTL_MS = 3 * 3_600_000;
export const BET_PREFIX = 'bet:';
/** Games already running longer than this when first seen get no round. */
export const LATE_MS = 8 * 60_000;

/**
 * Parlays (one game only): 2 or more picks from one bet post (Win / Lose and props), all must hit.
 * Stored as a prop row with market PARLAY and the picks in `side` ("main:win,kills:over").
 * Picks on one game tend to go together (a win and lots of kills), so the multiplied odds get
 * PARLAY_CUT taken off per extra pick. No cap: a long shot pays what it's worth.
 */
export const PARLAY = 'parlay';
const PARLAY_CUT = 0.9;
export interface Leg { market: string; side: string }
export const parseLegs = (s: string): Leg[] => s.split(',').filter(Boolean).map((x) => { const [market = '', side = ''] = x.split(':'); return { market, side }; });
export const legsKey = (legs: Leg[]) => legs.map((l) => `${l.market}:${l.side}`).join(',');
/** Every pick a round's parlay menu offers, in menu order ("main:win", "kills:over", …). */
export const parlayValues = (markets: Market[]) => ['main:win', 'main:loss', ...markets.flatMap((m) => Object.keys(m.odds).map((sd) => `${m.key}:${sd}`))];
/** Picks ↔ menu positions, so a big parlay fits in Discord's 100-character modal id ("0.3.7"). */
export function encodeLegs(markets: Market[], values: string[]): string {
  const all = parlayValues(markets);
  return values.map((v) => all.indexOf(v)).filter((i) => i >= 0).join('.');
}
export function decodeLegs(markets: Market[], code: string): string {
  const all = parlayValues(markets);
  return code.split('.').map((i) => all[Number(i)]).filter((v): v is string => !!v).join(',');
}

export function parlayOdds(each: number[]): number {
  if (each.length <= 1) return each[0] ?? 1;
  const raw = each.reduce((a, b) => a * b, 1) * PARLAY_CUT ** (each.length - 1);
  return Math.max(1.05, Math.round(raw * 20) / 20);
}

export class BetError extends Error {}

/** The draft image is attached once, when the round is posted; later edits keep it. */
export const DRAFT_FILE = 'draft.png';

interface Who { puuid: string; name: string; champion: string; icon?: string }

export class Bets {
  constructor(
    private readonly repo: Repo,
    private readonly now: () => number,
    private readonly log: (m: string) => void,
    private readonly assets: AssetSource | null,
    private readonly rankedQueues: () => number[],
    /** What /live shows for the game: the draft image and the "played with / against" lines. */
    private readonly draft?: (player: PlayerRow, game: CurrentGameInfo) => Promise<{ png: Buffer; history: string | null }>,
  ) {}

  private poster: LogPoster | null = null;
  setPoster(p: LogPoster | null) {
    this.poster = p;
  }

  /** Open a round per server (with a bet channel) for every ranked game first seen this tick. */
  async open(live: LiveSeen[]): Promise<void> {
    if (!this.poster || !live.length) return;
    const ranked = this.rankedQueues();
    const sd = this.assets ? await this.assets.staticData('').catch(() => null) : null;
    const drafts = new Map<number, Promise<{ png: Buffer; history: string | null } | null>>(); // one render per game, shared by servers
    let counts: RoleCounts | null = null; // champion role stats, loaded once per tick when needed
    for (const { player, game } of live) {
      const queueId = game.gameQueueConfigId ?? 0;
      if (!ranked.includes(queueId)) continue;
      // spotted late (idle players are checked less often): too late for fair bets
      if (game.gameStartTime && this.now() - game.gameStartTime > LATE_MS) continue;
      const matchId = `${game.platformId}_${game.gameId}`;
      if (!game.participants.some((p) => p.puuid === player.puuid)) continue;
      for (const guild of this.repo.guildsTracking(player.puuid)) {
        if (!guild.bet_channel_id) continue;
        const tracked = new Map(this.repo.trackedInGuild(guild.guild_id).map((p) => [p.puuid, p]));
        // a post for every tracked player in the game, whoever was spotted first (teammates and
        // opponents alike); posts already open for this game here are skipped
        for (const me of game.participants.filter((p) => p.puuid && tracked.has(p.puuid))) {
        const focus = tracked.get(me.puuid!)!;
        const who = (team: number): Who[] => game.participants
          .filter((p) => p.teamId === team && p.puuid && tracked.has(p.puuid))
          .map((p) => ({
            puuid: p.puuid!, name: tracked.get(p.puuid!)!.game_name, champion: championName(sd, p.championId, ''),
            icon: sd && this.assets ? this.assets.championUrl(sd, p.championId, '') : undefined,
          }));
        const players = who(me.teamId);
        const opponents = who(me.teamId === 100 ? 200 : 100);
        const id = this.repo.createBetRound({
          guild_id: guild.guild_id, match_id: matchId, puuid: focus.puuid, team_id: me.teamId, queue_id: queueId,
          players: JSON.stringify(players), opponents: JSON.stringify(opponents),
          participants: JSON.stringify(game.participants.map((p) => p.puuid).filter(Boolean)),
          channel_id: guild.bet_channel_id,
          opened_at: this.now(), closes_at: this.now() + BET_WINDOW_MS,
        });
        if (id === null) continue; // this player's post for the game is already up here
        try {
          if (!drafts.has(game.gameId)) {
            drafts.set(game.gameId, this.draft ? this.draft(player, game).catch((e) => {
              this.log(`bets: draft image failed for ${matchId}: ${(e as Error).message}`);
              return null;
            }) : Promise.resolve(null));
          }
          const d = await drafts.get(game.gameId)!;
          const png = d?.png ?? null;
          if (d?.history) this.repo.setBetRoundHistory(id, d.history);
          // the draft looked up everyone's rank, so the odds come from the rank cache
          const w = this.winChance(game, me.teamId, queueId);
          const avgText = (v: number | null) => (v === null ? '?' : formatRank(rankAt(Math.round(v)) as Rank));
          // supports: no kills or CS/min bets when this player is guessed to be the support
          counts ??= roleCounts(this.repo.championRoleCounts());
          const team = game.participants.filter((p) => p.teamId === me.teamId);
          const roles = assignRoles(team.map((p) => ({ championId: p.championId, spells: [p.spell1Id, p.spell2Id] })), counts);
          const support = roles[team.indexOf(me)] === 'UTILITY';
          this.repo.setBetRoundOdds(id, odds(w.p), odds(1 - w.p), JSON.stringify(this.markets(focus.puuid, { support })),
            JSON.stringify({ p: Math.round(w.p * 100), mine: avgText(w.mine), theirs: avgText(w.theirs) }));
          const reply = this.roundReply(this.repo.getBetRound(id)!);
          // the draft goes on the message as its own image: Discord shows it much bigger than inside the embed
          if (png) reply.files = [{ name: DRAFT_FILE, data: png }];
          const messageId = await this.poster.send(guild.bet_channel_id, reply);
          this.repo.setBetRoundMessage(id, messageId, !!png);
        } catch (e) {
          this.log(`bets: could not post round for ${matchId} in ${guild.guild_id}: ${(e as Error).message}`);
          this.repo.deleteBetRound(id);
        }
        }
      }
    }
  }

  /** Lock rounds past their window, settle ones whose game is in, refund ones that never finished. */
  async update(): Promise<void> {
    const now = this.now();
    for (const r of this.repo.unsettledBetRounds()) {
      // the focus player's row appears as soon as the game is detected (result known, LP maybe not)
      const row = this.repo.matchRows(r.match_id).find((x) => x.puuid === r.puuid);
      const match = row ? this.repo.getCachedMatch(r.match_id) : null;
      if (row && (match || !this.repo.propsFor(r.id).length || now - r.opened_at > ROUND_TTL_MS)) {
        const me = match?.info.participants.find((x) => x.puuid === r.puuid);
        const outcome: Outcome | null = match && me
          ? {
              kills: me.kills, deaths: me.deaths, fb: !!me.firstBloodKill, minutes: match.info.gameDuration / 60,
              multi: me.pentaKills > 0 ? 5 : me.quadraKills > 0 ? 4 : me.tripleKills > 0 ? 3 : 0,
              cspm: csPerMin(match, r.puuid) ?? undefined,
              topDmg: topDamage(match, r.puuid) ?? undefined,
              soul: gotSoul(match, me.teamId), ft: gotFirstTower(match, me.teamId),
            }
          : null;
        this.settle(r, row.remake ? 'remake' : row.win ? 'win' : 'loss', outcome);
      } else if (now - r.opened_at > ROUND_TTL_MS) {
        this.settle(r, null);
      } else if (r.status === 'open' && now >= r.closes_at) {
        this.repo.setBetRoundStatus(r.id, 'locked');
      } else {
        continue;
      }
      await this.edit(this.repo.getBetRound(r.id)!);
    }
  }

  private settle(r: BetRoundRow, result: BetRoundRow['result'], outcome: Outcome | null = null): void {
    const decided = result === 'win' || result === 'loss';
    const payouts = new Map<string, number>();
    for (const b of this.repo.betsFor(r.id)) {
      payouts.set(b.user_id, decided ? (b.side === result ? Math.round(b.amount * b.odds) : 0) : b.amount);
    }
    // props: settled from the game's stats; no stats (or a remake) = refund
    const markets = JSON.parse(r.markets) as Market[];
    const props = this.repo.propsFor(r.id).map((p) => {
      if (p.market === PARLAY) return { user_id: p.user_id, market: p.market, payout: decided ? this.parlayPayout(r, p, result, outcome) : p.amount };
      const won = decided && outcome ? propWon(markets.find((m) => m.key === p.market), p.side, outcome) : null;
      return { user_id: p.user_id, market: p.market, payout: won === null ? p.amount : won ? Math.round(p.amount * p.odds) : 0 };
    });
    this.repo.settleBetRound(r, payouts, decided ? 'settled' : 'void', result, props, outcome ? JSON.stringify(outcome) : null);
  }

  /** What a parlay pays: 0 if any pick missed; picks that can't be checked drop out (fewer picks, lower odds). */
  private parlayPayout(r: BetRoundRow, p: PropRow, result: BetRoundRow['result'], outcome: Outcome | null): number {
    const marks = this.legMarks(r, parseLegs(p.side), result, outcome);
    if (marks.some((m) => m.won === false)) return 0;
    const live = marks.filter((m) => m.won === true);
    if (!live.length) return p.amount;
    if (live.length === marks.length) return Math.round(p.amount * p.odds);
    return Math.round(p.amount * parlayOdds(live.map((m) => m.odds)));
  }

  /** Each pick of a parlay: its label, odds and whether it hit (null: unknown yet or can't tell). */
  legMarks(r: BetRoundRow, legs: Leg[], result: BetRoundRow['result'], outcome: Outcome | null) {
    const markets = JSON.parse(r.markets) as Market[];
    const decided = result === 'win' || result === 'loss';
    return legs.map((l) => {
      if (l.market === 'main') {
        return { label: l.side === 'win' ? 'Win' : 'Lose', odds: l.side === 'win' ? r.win_odds : r.loss_odds, won: decided ? l.side === result : null };
      }
      const m = markets.find((x) => x.key === l.market);
      return {
        label: m ? shortProp(m, l.side) : l.market,
        odds: m?.odds[l.side] ?? 1,
        won: decided && outcome ? propWon(m, l.side, outcome) : null,
      };
    });
  }

  /** The prop markets offered on a round (for encoding parlay picks). */
  roundMarkets(roundId: number): Market[] {
    const r = this.repo.getBetRound(roundId);
    if (!r) throw new BetError('That bet is gone.');
    return JSON.parse(r.markets) as Market[];
  }

  /** The picks ticked in the parlay menu, checked: label line and combined odds (for the amount box). */
  parlayInfo(roundId: number, values: string[]): { legs: Leg[]; labels: string[]; odds: number } {
    const r = this.repo.getBetRound(roundId);
    if (!r) throw new BetError('That bet is gone.');
    const legs = parseLegs(values.join(','));
    if (legs.length < 2) throw new BetError('A parlay needs at least 2 picks.');
    const markets = JSON.parse(r.markets) as Market[];
    const seen = new Set<string>();
    for (const l of legs) {
      const ok = l.market === 'main' ? l.side === 'win' || l.side === 'loss' : !!markets.find((m) => m.key === l.market && l.side in m.odds);
      if (!ok) throw new BetError("One of those picks isn't available on this game.");
      if (seen.has(l.market)) {
        throw new BetError(l.market === 'main' ? "Win and Lose can't both happen: pick one." : 'You picked both sides of the same prop: pick one.');
      }
      seen.add(l.market);
    }
    const marks = this.legMarks(r, legs, null, null);
    return { legs, labels: marks.map((m) => m.label), odds: parlayOdds(marks.map((m) => m.odds)) };
  }

  /** Place a parlay: one per person per game, on top of any normal bets. */
  placeParlay(roundId: number, userId: string, legsInput: string, amountInput: string): { reply: Reply; note: string } {
    const { r, points, note } = this.gate(roundId, userId);
    const info = this.parlayInfo(r.id, legsInput.split(','));
    if (this.repo.propsFor(r.id).some((p) => p.user_id === userId && p.market === PARLAY)) throw new BetError('You already have a parlay on this game.');
    const amount = parseAmount(amountInput, points);
    if (amount === null) throw new BetError(`Bet a whole number from 1 to ${points} (or "all").`);
    if (!this.repo.placeProp(r.guild_id, { round_id: r.id, user_id: userId, market: PARLAY, side: legsKey(info.legs), odds: info.odds, amount, placed_at: this.now() })) {
      throw new BetError('You already have a parlay on this game.');
    }
    return {
      reply: this.roundReply(this.repo.getBetRound(r.id)!),
      note: `Parlay **${amount}** on **${info.labels.join(' + ')}** at ${fmtOdds(info.odds)} (pays ${Math.round(amount * info.odds)}). Every pick has to hit. ${points - amount} points left.${note}`,
    };
  }

  private async edit(r: BetRoundRow): Promise<void> {
    if (!this.poster || !r.message_id) return;
    await this.poster.edit(r.channel_id, r.message_id, this.roundReply(r)).catch((e) =>
      this.log(`bets: could not edit round ${r.id}: ${(e as Error).message}`));
  }

  /**
   * Place a bet. Needs a linked account; anyone playing in the game can't bet on it.
   * Returns the refreshed round post and a short confirmation for the bettor.
   */
  place(roundId: number, userId: string, side: 'win' | 'loss', amountInput: string): { reply: Reply; note: string } {
    // Betting needs a linked account, so Zeke can tell who is playing; players sit their own game out.
    const { r, points, note } = this.gate(roundId, userId);
    if (this.repo.getBet(r.id, userId)) throw new BetError('You already bet on this game.');
    const amount = parseAmount(amountInput, points);
    if (amount === null) throw new BetError(`Bet a whole number from 1 to ${points} (or "all").`);
    const o = side === 'win' ? r.win_odds : r.loss_odds;
    if (!this.repo.placeBet(r.guild_id, r.id, userId, side, amount, this.now(), o)) throw new BetError('You already bet on this game.');
    return {
      reply: this.roundReply(this.repo.getBetRound(r.id)!),
      note: `Bet **${amount}** on **${side === 'win' ? 'Win' : 'Lose'}** at ${fmtOdds(o)} (pays ${Math.round(amount * o)}). ${points - amount} points left.${note}`,
    };
  }

  /** Who may bet, and their balance (bailout applied). Shared by Win/Lose and props. */
  private gate(roundId: number, userId: string): { r: BetRoundRow; points: number; note: string } {
    const r = this.repo.getBetRound(roundId);
    if (!r) throw new BetError('That bet is gone.');
    if (r.status !== 'open' || this.now() >= r.closes_at) throw new BetError('Betting on this game is closed.');
    const linked = this.repo.linkedPlayers(userId).map((p) => p.puuid);
    if (!linked.length) throw new BetError('Link your League account first (`/link`) to bet: that way nobody can bet on their own game.');
    const inGame = new Set([
      ...(JSON.parse(r.participants) as string[]),
      ...[...(JSON.parse(r.players) as Who[]), ...(JSON.parse(r.opponents) as Who[])].map((w) => w.puuid),
    ]);
    if (linked.some((p) => inGame.has(p))) throw new BetError("You're in this game, so you can't bet on it.");
    // one player per match: every tracked player has a post, but you pick one of them
    const other = this.repo.userRoundsInMatch(r.match_id, userId).find((x) => x.puuid !== r.puuid);
    if (other) {
      const name = (JSON.parse(other.players) as Who[]).find((w) => w.puuid === other.puuid)?.name ?? 'another player';
      throw new BetError(`You already bet on **${name}** in this game: one player per match.`);
    }
    let points = this.repo.wallet(r.guild_id, userId, START_POINTS);
    let note = '';
    if (points < BAILOUT_BELOW) {
      this.repo.setWallet(r.guild_id, userId, BAILOUT_TO);
      points = BAILOUT_TO;
      note = ` You were broke, so you got a ${BAILOUT_TO} point bailout.`;
    }
    return { r, points, note };
  }

  /** The prop picked in the menu, for the amount box: label and odds. */
  propInfo(roundId: number, market: string, side: string): { label: string; odds: number } {
    const r = this.repo.getBetRound(roundId);
    if (!r) throw new BetError('That bet is gone.');
    const m = (JSON.parse(r.markets) as Market[]).find((x) => x.key === market);
    if (!m || !(side in m.odds)) throw new BetError("That prop isn't available on this game.");
    return { label: propLabel(m, side, this.focusName(r)), odds: m.odds[side]! };
  }

  /** A prop bet (one per prop per person; you can take several props). */
  placeProp(roundId: number, userId: string, market: string, side: string, amountInput: string): { reply: Reply; note: string } {
    const { r, points, note } = this.gate(roundId, userId);
    const m = (JSON.parse(r.markets) as Market[]).find((x) => x.key === market);
    if (!m || !(side in m.odds)) throw new BetError("That prop isn't available on this game.");
    if (this.repo.propsFor(r.id).some((p) => p.user_id === userId && p.market === market)) throw new BetError('You already took that prop.');
    const amount = parseAmount(amountInput, points);
    if (amount === null) throw new BetError(`Bet a whole number from 1 to ${points} (or "all").`);
    const o = m.odds[side]!;
    if (!this.repo.placeProp(r.guild_id, { round_id: r.id, user_id: userId, market, side, odds: o, amount, placed_at: this.now() })) {
      throw new BetError('You already took that prop.');
    }
    return {
      reply: this.roundReply(this.repo.getBetRound(r.id)!),
      note: `Bet **${amount}** on **${propLabel(m, side, this.focusName(r))}** at ${fmtOdds(o)} (pays ${Math.round(amount * o)}). ${points - amount} points left.${note}`,
    };
  }

  private focusName(r: BetRoundRow): string {
    const ws = JSON.parse(r.players) as Who[];
    return (ws.find((w) => w.puuid === r.puuid) ?? ws[0])?.name ?? 'They';
  }

  /** Chance the focus team wins, from both teams' average rank (unranked count as the lobby median). */
  private winChance(game: CurrentGameInfo, team: number, queueId: number): { p: number; mine: number | null; theirs: number | null } {
    const qt = QUEUE_TYPE[queueId] ?? 'RANKED_PREMADE_5x5';
    const ps = game.participants.filter((p) => p.puuid && !p.bot);
    const cached = this.repo.rankCache(ps.map((p) => p.puuid!), qt, this.now() - RANK_FRESH_MS);
    const value = (puuid: string): number | null => {
      const s = this.repo.getPlayer(puuid) ? this.repo.getSnapshot(puuid, qt) : undefined;
      const r = s && s.tier !== 'UNRANKED' ? s : cached.get(puuid);
      if (!r || r.tier === 'UNRANKED') return null;
      try { return absoluteLp({ tier: r.tier, division: r.division, lp: r.lp } as Rank); } catch { return null; }
    };
    const vals = ps.map((p) => ({ team: p.teamId, v: value(p.puuid!) }));
    const known = vals.map((x) => x.v).filter((v): v is number => v !== null).sort((a, b) => a - b);
    // shown averages: ranked players only (like /live)
    const shown = (t: number) => { const xs = vals.filter((x) => x.team === t && x.v !== null).map((x) => x.v!); return xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : null; };
    const other = team === 100 ? 200 : 100;
    if (known.length < 4) return { p: 0.5, mine: shown(team), theirs: shown(other) };
    const median = known[Math.floor(known.length / 2)]!;
    const avg = (t: number) => { const xs = vals.filter((x) => x.team === t).map((x) => x.v ?? median); return xs.reduce((s, v) => s + v, 0) / Math.max(1, xs.length); };
    const diff = avg(team) - avg(other);
    const p = 1 / (1 + 10 ** (-diff / ODDS_SCALE));
    return { p: Math.min(P_MAX, Math.max(P_MIN, p)), mine: shown(team), theirs: shown(other) };
  }

  /**
   * Game time is a fixed line (GAME_TIME_LINE), so its odds come from how often this player's
   * games go past it, pulled towards a typical rate so a short history doesn't give silly odds.
   */
  private timeOdds(minutes: number[]): Record<string, number> {
    const over = minutes.filter((m) => m > GAME_TIME_LINE).length;
    const p = (over + TIME_PRIOR * TIME_PRIOR_GAMES) / (minutes.length + TIME_PRIOR_GAMES);
    const clamp = (o: number) => Math.min(6, Math.max(1.1, o));
    return { over: clamp(odds(p)), under: clamp(odds(1 - p)) };
  }

  /** Prop lines from the player's recent stored games (their averages, so both sides are fair). */
  private markets(puuid: string, opts: { support?: boolean } = {}): Market[] {
    const games = this.repo.cachedMatchesWith(puuid)
      .filter((m) => m.info.gameDuration > 600)
      .sort((a, b) => (b.info.gameEndTimestamp ?? 0) - (a.info.gameEndTimestamp ?? 0))
      .slice(0, PROP_SAMPLE);
    const mine = games.map((m) => ({ me: m.info.participants.find((x) => x.puuid === puuid)!, min: m.info.gameDuration / 60 })).filter((x) => x.me);
    const avg = (f: (x: (typeof mine)[number]) => number, fallback: number) => (mine.length >= 3 ? mine.reduce((s, x) => s + f(x), 0) / mine.length : fallback);
    const line = (v: number) => Math.max(0.5, Math.floor(v) + 0.5);
    const ou = { over: OVER_UNDER_ODDS, under: OVER_UNDER_ODDS };
    // yes/no from how often it happened in their games (unknowns skipped), pulled towards a typical rate
    const yesNo = (key: keyof typeof YES_NO_PRIOR, f: (m: (typeof games)[number], team: number) => boolean | null): Market => {
      const seen = games.map((m) => {
        const t = m.info.participants.find((x) => x.puuid === puuid)?.teamId;
        return t === undefined ? null : f(m, t);
      }).filter((x): x is boolean => x !== null);
      const p = (seen.filter(Boolean).length + YES_NO_PRIOR[key] * YES_NO_PRIOR_GAMES) / (seen.length + YES_NO_PRIOR_GAMES);
      const clamp = (o: number) => Math.min(8, Math.max(1.1, o));
      return { key, odds: { yes: clamp(odds(p)), no: clamp(odds(1 - p)) } };
    };
    const cs = games.map((m) => csPerMin(m, puuid)).filter((x): x is number => x !== null);
    return [
      // supports: no kills or CS/min bets
      ...(opts.support ? [] : [{ key: 'kills', line: line(avg((x) => x.me.kills, 5)), odds: ou } as Market]),
      { key: 'deaths', line: line(avg((x) => x.me.deaths, 5)), odds: ou },
      { key: 'time', line: GAME_TIME_LINE, odds: this.timeOdds(mine.map((x) => x.min)) },
      // CS/min: the line is their average to one decimal (a tie is near impossible)
      ...(opts.support ? [] : [{ key: 'cspm', line: Math.max(0.5, Math.round((cs.length >= 3 ? cs.reduce((s, v) => s + v, 0) / cs.length : 6) * 10) / 10), odds: ou } as Market]),
      yesNo('topdmg', (m) => topDamage(m, puuid)),
      yesNo('soul', (m, t) => gotSoul(m, t)),
      yesNo('ft', (m, t) => gotFirstTower(m, t)),
      ...MULTI.map((x) => {
        const hits = mine.filter((g) => (g.me.pentaKills > 0 ? 5 : g.me.quadraKills > 0 ? 4 : g.me.tripleKills > 0 ? 3 : 0) >= x.size).length;
        const p = (hits + x.prior * MULTI_PRIOR_GAMES) / (mine.length + MULTI_PRIOR_GAMES);
        return { key: x.key, odds: { yes: Math.min(x.maxOdds, Math.max(1.5, Math.round(1 / p))) } } as Market;
      }),
    ];
  }

  /** /pay: send some of your points to someone. Needs a linked account (like betting). */
  pay(guildId: string | null, from: string, to: string | undefined, amountInput: string | undefined, toIsBot = false, prefix = '/'): Reply {
    const usage = `Usage: \`${prefix}pay @user <amount>\` (100, 50k, 2.5m, half or all)`;
    if (!to) throw new BetError(usage);
    if (to === from) throw new BetError("You can't pay yourself.");
    if (toIsBot) throw new BetError("Bots don't need points.");
    if (!this.repo.linkedPlayers(from).length) throw new BetError('Link your League account first (`/link`) to send points.');
    const points = this.repo.wallet(guildId ?? '', from, START_POINTS);
    if (!amountInput) throw new BetError(usage);
    if (points < 1) throw new BetError("You don't have any points to send.");
    const amount = parseAmount(amountInput, points);
    if (amount === null) throw new BetError(`Send a whole number from 1 to ${points.toLocaleString('en-US')} (or 50k, 2.5m, "half", "all").`);
    if (!this.repo.transferPoints(guildId, from, to, amount, START_POINTS, this.now())) throw new BetError("You don't have that many points.");
    const fmt = (n: number) => n.toLocaleString('en-US');
    return {
      embed: {
        title: '💸 Points sent',
        color: 0x3fb950,
        description: `<@${from}> paid <@${to}> **${fmt(amount)}** points.`,
        fields: [
          { name: 'Sender', value: `<@${from}> · ${fmt(this.balance('', from))}`, inline: true },
          { name: 'Receiver', value: `<@${to}> · ${fmt(this.balance('', to))}`, inline: true },
        ],
        footer: { text: "Points aren't real · /points" },
      },
      files: [],
    };
  }

  balance(guildId: string, userId: string): number {
    return this.repo.wallet(guildId, userId, START_POINTS);
  }

  /** /points: your balance and record, plus the server's top 10. */
  pointsReply(guildId: string, userId: string, targetId = userId): Reply {
    const pts = this.balance(guildId, targetId);
    const rec = this.repo.betRecord(guildId, targetId);
    const top = this.repo.walletTop(guildId, 10);

    const medal = ['🥇', '🥈', '🥉'];
    const you = targetId === userId;
    return {
      embed: {
        title: '🎲 Points',
        color: 0xf5c542,
        description: `${you ? 'You have' : `<@${targetId}> has`} **${pts.toLocaleString('en-US')}** points` +
          (rec.won + rec.lost ? ` · ${rec.won}W ${rec.lost}L in bets · ${rec.net >= 0 ? '+' : ''}${rec.net.toLocaleString('en-US')} net` : ' · no bets settled yet'),
        fields: [
          ...(top.length ? [{ name: 'Richest bettors in this server', value: top.map((t, i) => `${medal[i] ?? `\`${i + 1}.\``} <@${t.user_id}> · ${t.points.toLocaleString('en-US')}`).join('\n'), inline: false }] : []),
        ],
        footer: { text: `Your points are the same in every server · everyone starts with ${START_POINTS} · /pay to send some · /bethistory` },
      },
      files: [],
    };
  }

  /**
   * The round post. Header: who, champion, queue, win chance and the two teams' average rank.
   * Empty pots and unbet props are left out (the buttons and the props menu already show the odds);
   * the draft image sits on the message itself, under the embed, until the game is decided.
   */
  roundReply(r: BetRoundRow): Reply {
    const players = JSON.parse(r.players) as Who[];
    const opponents = JSON.parse(r.opponents) as Who[];
    const focusWho = players.find((w) => w.puuid === r.puuid) ?? players[0];
    const focus = this.focusName(r);
    const champ = focusWho?.champion ? ` · ${focusWho.champion}` : '';
    const bets = this.repo.betsFor(r.id);
    const props = this.repo.propsFor(r.id);
    const markets = JSON.parse(r.markets) as Market[];
    const outcome = r.outcome ? (JSON.parse(r.outcome) as Outcome) : null;
    const matchup = r.matchup ? (JSON.parse(r.matchup) as { p: number; mine: string; theirs: string }) : null;
    const settled = r.status === 'settled';
    const live = r.status === 'open' || r.status === 'locked';
    const queue = (QUEUE_LABEL[r.queue_id] ?? 'Ranked').replace(/^Ranked /, '');
    const side = (s: 'win' | 'loss') => bets.filter((b) => b.side === s);
    const sum = (bs: { amount: number }[]) => bs.reduce((n, b) => n + b.amount, 0);
    const paid = (b: { amount: number; payout: number | null }) =>
      b.payout !== null && settled ? (b.payout ? ` → **+${b.payout - b.amount}**` : ' → lost') : '';
    const list = (bs: BetRow[]) => (bs.length ? bs.map((b) => `<@${b.user_id}> ${b.amount}${paid(b)}`).join('\n').slice(0, 1000) : '—');

    const title =
      settled ? `${r.result === 'win' ? '✅' : '❌'} ${focus} ${r.result === 'win' ? 'won' : 'lost'}${champ}`
      : r.status === 'void' ? `↩️ ${focus}${champ} · ${r.result === 'remake' ? 'remake' : 'no result'}, bets refunded`
      : r.status === 'locked' ? `🔒 ${focus}${champ} · ${queue} · game in progress`
      : `🎲 ${focus}${champ} · ${queue}`;

    // line 1: win chance and averages; line 2: teammates / opponents worth knowing; then state
    const chance = matchup
      ? `**${matchup.p}%** to win · ${matchup.mine} vs ${matchup.theirs}`
      : r.win_odds === r.loss_odds ? 'Even matchup' : '';
    const withThem = players.filter((w) => w.puuid !== r.puuid);
    const people = [
      withThem.length ? `with ${withThem.map((w) => `**${w.name}**${w.champion ? ` (${w.champion})` : ''}`).join(', ')}` : '',
      opponents.length ? `against ${opponents.map((w) => `**${w.name}**${w.champion ? ` (${w.champion})` : ''}`).join(', ')}` : '',
    ].filter(Boolean).join(' · ');
    const all = [...bets, ...props];
    const state =
      r.status === 'open' ? `${all.length ? '' : 'No bets yet · '}closes <t:${Math.floor(r.closes_at / 1000)}:R>`
      : r.status === 'locked' ? (all.length ? 'Bets closed · waiting for the result' : 'Nobody bet on this one')
      : settled ? `${all.filter((b) => b.payout).length} of ${all.length} bet${all.length === 1 ? '' : 's'} paid out${outcome ? ` · ${outcome.kills}/${outcome.deaths} · ${Math.round(outcome.minutes)} min${outcome.multi ? ` · ${['', '', '', 'triple', 'quadra', 'PENTA'][outcome.multi]} kill` : ''}` : ''}`
      : 'Everyone got their points back';
    const fans = live ? this.fanLine(r) : '';
    const description = [
      live && chance ? chance : '',
      people,
      state,
      fans,
      live && r.history ? `\n${r.history}` : '',
    ].filter(Boolean).join('\n');

    // props: only the ones somebody took, short labels
    const singles = props.filter((p) => p.market !== PARLAY);
    const parlays = props.filter((p) => p.market === PARLAY);
    const tick = (w: boolean | null) => (w === true ? '✅' : w === false ? '❌' : '');
    const parlayLines = parlays.map((p) => {
      const marks = this.legMarks(r, parseLegs(p.side), settled ? r.result : null, outcome);
      return `<@${p.user_id}> ${p.amount} @ **${fmtOdds(p.odds)}**${paid(p)}: ${marks.map((m) => `${m.label}${tick(m.won)}`).join(' + ')}`;
    });
    const propLines = markets.flatMap((m) => Object.keys(m.odds).flatMap((sd) => {
      const xs = singles.filter((p) => p.market === m.key && p.side === sd);
      if (!xs.length) return [];
      const res = settled && outcome ? ` (${propResult(m, outcome)})` : '';
      return [`**${shortProp(m, sd)}** ${fmtOdds(m.odds[sd]!)}${res}: ${xs.map((p: PropRow) => `<@${p.user_id}> ${p.amount}${paid(p)}`).join(', ')}`];
    }));
    const fields = [
      ...(bets.length ? [
        { name: `🟩 Win ${fmtOdds(r.win_odds)} · ${sum(side('win'))} pts`, value: list(side('win')), inline: true },
        { name: `🟥 Lose ${fmtOdds(r.loss_odds)} · ${sum(side('loss'))} pts`, value: list(side('loss')), inline: true },
      ] : []),
      ...(propLines.length ? [{ name: `🎯 Props · ${sum(singles)} pts`, value: propLines.join('\n').slice(0, 1020), inline: false }] : []),
      ...(parlayLines.length ? [{ name: `🧾 Parlays · ${sum(parlays)} pts`, value: parlayLines.join('\n').slice(0, 1020), inline: false }] : []),
    ];
    return {
      embed: {
        title,
        color: settled ? (r.result === 'win' ? 0x3fb950 : 0xf85149) : r.status === 'void' ? 0x8b949e : 0xf5c542,
        description,
        ...(fields.length ? { fields } : {}),
        ...(focusWho?.icon ? { thumbnail: { url: focusWho.icon } } : {}),
        footer: { text: `Points aren't real · /points · /bethistory` },
      },
      // the draft image (on the message) goes once the game is decided
      ...(r.has_draft && !live ? { clearAttachments: true } : {}),
      files: [],
      components: r.status === 'open'
        ? [
            {
              type: 1,
              components: [
                { type: 2, style: 3, label: `Bet Win ${fmtOdds(r.win_odds)}`, custom_id: `${BET_PREFIX}w:${r.id}` },
                { type: 2, style: 4, label: `Bet Lose ${fmtOdds(r.loss_odds)}`, custom_id: `${BET_PREFIX}l:${r.id}` },
                { type: 2, style: 2, label: '💰 Balance', custom_id: `${BET_PREFIX}p:${r.id}` },
              ],
            },
            ...(markets.length ? [{
              type: 1,
              components: [{
                type: 3, custom_id: `${BET_PREFIX}prop:${r.id}`, placeholder: '🎯 Prop bets…', min_values: 1, max_values: 1,
                options: markets.flatMap((m) => Object.keys(m.odds).map((sd) => ({
                  label: `${shortProp(m, sd)} · ${fmtOdds(m.odds[sd]!)}`.slice(0, 100),
                  value: `${m.key}:${sd}`,
                  description: `${propLabel(m, sd, focus)}`.slice(0, 100),
                }))),
              }],
            }] : []),
            ...(markets.length ? [{
              type: 1,
              components: [{
                type: 3, custom_id: `${BET_PREFIX}parlay:${r.id}`, placeholder: '🧾 Parlay: tick 2 or more picks, all must hit…',
                min_values: 2, max_values: Math.min(25, parlayValues(markets).length),
                options: [
                  { label: `Win · ${fmtOdds(r.win_odds)}`, value: 'main:win', description: `${focus}'s team wins` },
                  { label: `Lose · ${fmtOdds(r.loss_odds)}`, value: 'main:loss', description: `${focus}'s team loses` },
                  ...markets.flatMap((m) => Object.keys(m.odds).map((sd) => ({
                    label: `${shortProp(m, sd)} · ${fmtOdds(m.odds[sd]!)}`.slice(0, 100),
                    value: `${m.key}:${sd}`,
                    description: `${propLabel(m, sd, focus)}`.slice(0, 100),
                  }))),
                ].slice(0, 25),
              }],
            }] : []),
          ]
        : [],
    };
  }

  /** "📣 Biggest fan: @a (7) · 🙃 Biggest hater: @b (4)" for the focus player, from past bets here. */
  private fanLine(r: BetRoundRow): string {
    const rows = this.repo.fanStats(r.guild_id, r.puuid);
    const top = (s: 'win' | 'loss') => rows.filter((x) => x.side === s && x.n >= 2)[0];
    const fan = top('win'), hater = top('loss');
    return [
      fan ? `📣 Biggest fan: <@${fan.user_id}> (${fan.n} bets)` : '',
      hater ? `🙃 Biggest hater: <@${hater.user_id}> (${hater.n} bets)` : '',
    ].filter(Boolean).join(' · ');
  }

  /** $bet / /betinfo: how bets work, with this server's bet channel and the caller's balance. */
  infoReply(guildId: string | null, userId: string, channelId: string | null, prefix = '/'): Reply {
    const c = (x: string) => `\`${prefix}${x}\``;
    const pts = guildId ? this.balance(guildId, userId) : null;
    return {
      embed: {
        title: '🎲 Bets: how it works',
        color: 0xf5c542,
        description: [
          channelId
            ? `When a tracked player starts a ranked game, Zeke posts it in <#${channelId}> with the draft and betting buttons.`
            : `Bets are off in this server. Someone with **Manage Server** can turn them on with ${c('bets #channel')}.`,
          pts !== null ? `You have **${pts.toLocaleString('en-US')}** points.` : '',
        ].filter(Boolean).join('\n'),
        fields: [
          {
            name: '🟩 Win / 🟥 Lose',
            value: [
              'Bet on the player\'s team to win or lose. The odds come from both teams\' average rank: the underdog pays more.',
              `Odds are set when the post goes up and stay the same; you get your bet × the odds.`,
            ].join('\n'),
            inline: false,
          },
          {
            name: '🎯 Prop bets',
            value: [
              '**Kills / deaths** over or under a line (the player\'s own average), 1.9×',
              `**Game time** over or under ${GAME_TIME_LINE} min: odds from how often their games go that long`,
              '**CS per minute** over or under their average, 1.9×',
              '**Top damage** on their team, **Dragon Soul** and **first tower** for their team: yes or no, odds from their recent games',
              '**Triple / quadra / penta kill** (or better): odds from how often the player gets one',
              'One bet per prop, and you can take several props plus Win / Lose on the same game.',
            ].join('\n'),
            inline: false,
          },
          {
            name: '🧾 Parlays',
            value: [
              `Tick 2 or more picks from one game in the parlay menu (Win / Lose and props). **Every pick has to hit**; one miss and it's lost.`,
              `The odds multiply, minus ${Math.round((1 - PARLAY_CUT) * 100)}% per extra pick (picks on one game tend to go together), with no cap. One parlay per game.`,
            ].join('\n'),
            inline: false,
          },
          {
            name: '⏱️ Rules',
            value: [
              `Betting closes **${BET_WINDOW_MS / 60_000} minutes** after the post. Games spotted more than ${LATE_MS / 60_000} minutes in get no post.`,
              'You need a linked account (`/link`) to bet, and you can\'t bet on a game you\'re playing in.',
              'Remakes and games with no result refund everyone.',
            ].join('\n'),
            inline: false,
          },
          {
            name: '💰 Points',
            value: [
              `Points aren't real. Everyone starts with **${START_POINTS}**, and they're the same in every server with Zeke.`,
              `Broke? Your next bet tops you up to **${BAILOUT_TO}**.`,
              `Every game of yours Zeke logs gives you **+${GAME_REWARD}**, plus **+${BETTOR_BONUS}** for each person who bet on it (link your account with \`/link\`).`,
            ].join('\n'),
            inline: false,
          },
          {
            name: 'Commands',
            value: [
              `${c('points')} your balance and the richest bettors here`,
              `${c('bethistory')} your last bets, hit rate and who you back most`,
              `${c('pay @user 500')} send someone your points`,
              `${c('casino')} blackjack and slots with your points`,
              `${c('bets #channel')} / ${c('bets off')} turn bets on or off *(Manage Server)*`,
            ].join('\n'),
            inline: false,
          },
        ],
        footer: { text: 'Amounts: 250, 50k, 2.5m, half or all' },
      },
      files: [],
    };
  }

  /** /bethistory: your last bets with results, hit rate, net, best and worst, who you back. */
  historyReply(guildId: string, userId: string, targetId = userId): Reply {
    const rows = this.repo.betHistory(guildId, targetId, 200);
    const you = targetId === userId;
    if (!rows.length) {
      return { embed: { title: '🎲 Bet history', color: 0xf5c542, description: `${you ? "You haven't" : `<@${targetId}> hasn't`} bet on anything yet.` }, files: [] };
    }
    const done = rows.filter((x) => x.status === 'settled' && x.payout !== null);
    const won = done.filter((x) => x.payout! > x.amount);
    const net = done.reduce((s, x) => s + x.payout! - x.amount, 0);
    const best = [...done].sort((a, b) => (b.payout! - b.amount) - (a.payout! - a.amount))[0];
    const worst = [...done].sort((a, b) => (a.payout! - a.amount) - (b.payout! - b.amount))[0];
    const describe = (x: (typeof rows)[number]) => {
      const ws = JSON.parse(x.players) as Who[];
      const name = ws[0]?.name ?? 'someone';
      if (x.market === 'main') return `${x.side === 'win' ? 'Win' : 'Lose'} on ${name}`;
      if (x.market === PARLAY) {
        const ms = JSON.parse(x.markets) as Market[];
        const legs = parseLegs(x.side).map((l) => {
          if (l.market === 'main') return l.side === 'win' ? 'Win' : 'Lose';
          const m = ms.find((k) => k.key === l.market);
          return m ? shortProp(m, l.side) : l.market;
        });
        return `Parlay on ${name}: ${legs.join(' + ')}`;
      }
      const m = (JSON.parse(x.markets) as Market[]).find((k) => k.key === x.market);
      return m ? propLabel(m, x.side, name) : x.market;
    };
    const result = (x: (typeof rows)[number]) =>
      x.status === 'open' || x.status === 'locked' ? '⏳ pending'
      : x.status === 'void' || x.payout === null ? '↩️ refunded'
      : x.payout > x.amount ? `✅ **+${x.payout - x.amount}**` : `❌ −${x.amount}`;
    const lines = rows.slice(0, 10).map((x) => `${result(x)} · ${describe(x)} · ${x.amount} @ ${fmtOdds(x.odds)} · <t:${Math.floor(x.placed_at / 1000)}:R>`);

    // who they back / bet against most
    const fanOf = this.repo.userFanOf(guildId, targetId);
    const nameOf = (puuid: string) => this.repo.getPlayer(puuid)?.game_name ?? 'someone';
    const backs = fanOf.find((x) => x.side === 'win'), fades = fanOf.find((x) => x.side === 'loss');
    return {
      embed: {
        title: `🎲 Bet history${you ? '' : ''}`,
        color: net >= 0 ? 0x3fb950 : 0xf85149,
        description: [
          `${you ? 'You' : `<@${targetId}>`}: **${won.length}/${done.length}** bets won${done.length ? ` (${Math.round((won.length / done.length) * 100)}%)` : ''} · **${net >= 0 ? '+' : ''}${net.toLocaleString('en-US')}** net`,
          best && best.payout! > best.amount ? `Best: +${best.payout! - best.amount} (${describe(best)})` : '',
          worst && worst.payout === 0 ? `Worst: −${worst.amount} (${describe(worst)})` : '',
          backs ? `📣 Backs **${nameOf(backs.puuid)}** most (${backs.n} bets)` : '',
          fades ? `🙃 Bets against **${nameOf(fades.puuid)}** most (${fades.n} bets)` : '',
        ].filter(Boolean).join('\n'),
        fields: [{ name: `Last ${Math.min(10, rows.length)} bets`, value: lines.join('\n').slice(0, 1020), inline: false }],
      },
      files: [],
    };
  }
}

/** "250", "1,000", "50k", "2.5m", "1b" → a number of points (not checked against a balance), or NaN. */
export function amountValue(input: string): number {
  const s = input.trim().toLowerCase().replace(/[,\s_]/g, '');
  const m = /^(\d+(?:\.\d+)?)([kmb]?)$/.exec(s);
  if (!m) return NaN;
  const n = Number(m[1]) * ({ '': 1, k: 1e3, m: 1e6, b: 1e9 } as Record<string, number>)[m[2]!]!;
  return Number.isInteger(Math.round(n * 1e6) / 1e6) ? Math.round(n) : NaN; // "1.5k" yes, "1.2345k" no
}
/** Words / suffixes that read as an amount: "500", "50k", "2.5m", "all", "half", "max". */
export const isAmountWord = (w: string) => /^(all|allin|all-in|max|half)$/i.test(w) || !Number.isNaN(amountValue(w));
/** "250", "1,000", "50k", "2.5m", "all", "half" → a stake within the balance, or null. */
export function parseAmount(input: string, balance: number): number | null {
  const s = input.trim().toLowerCase().replace(/[,\s_]/g, '');
  const n = s === 'all' || s === 'allin' || s === 'all-in' || s === 'max' ? balance : s === 'half' ? Math.floor(balance / 2) : amountValue(s);
  return Number.isInteger(n) && n >= 1 && n <= balance ? n : null;
}

/** Did a prop win? null = can't tell (refund). */
export function propWon(m: Market | undefined, side: string, o: Outcome): boolean | null {
  if (!m) return null;
  if (m.key === 'fb') return side === 'yes' ? o.fb : !o.fb;
  if (m.key === 'topdmg' || m.key === 'soul' || m.key === 'ft') {
    const v = m.key === 'topdmg' ? o.topDmg : o[m.key];
    return v === undefined || v === null ? null : side === 'yes' ? v : !v;
  }
  if (m.key === 'cspm') return o.cspm === undefined || m.line === undefined ? null : side === 'over' ? o.cspm > m.line : o.cspm < m.line;
  const size = MULTI.find((x) => x.key === m.key)?.size;
  if (size) return o.multi === undefined ? null : side === 'yes' ? o.multi >= size : o.multi < size;
  const v = m.key === 'kills' ? o.kills : m.key === 'deaths' ? o.deaths : o.minutes;
  if (m.line === undefined) return null;
  return side === 'over' ? v > m.line : v < m.line;
}

/** "9 (over)", "yes", "31 min (over)" */
export function propResult(m: Market, o: Outcome): string {
  if (m.key === 'fb') return o.fb ? 'got it' : 'no';
  if (m.key === 'topdmg') return o.topDmg === undefined ? '?' : o.topDmg ? 'top damage' : 'not top';
  if (m.key === 'soul') return o.soul === undefined || o.soul === null ? '?' : o.soul ? 'soul!' : 'no soul';
  if (m.key === 'ft') return o.ft === undefined || o.ft === null ? '?' : o.ft ? 'got it' : 'no';
  if (m.key === 'cspm') return o.cspm === undefined ? '?' : `${o.cspm.toFixed(1)} (${m.line !== undefined && o.cspm > m.line ? 'over' : 'under'})`;
  const size = MULTI.find((x) => x.key === m.key)?.size;
  if (size) return (o.multi ?? 0) >= size ? 'yes!' : 'no';
  const v = m.key === 'kills' ? o.kills : m.key === 'deaths' ? o.deaths : Math.round(o.minutes);
  return `${v}${m.key === 'time' ? ' min' : ''} (${m.line !== undefined && (m.key === 'time' ? o.minutes : v) > m.line ? 'over' : 'under'})`;
}

/** "Kills over 6.5", "Game under 30.5 min", "First blood: yes" */
export function shortProp(m: Market, side: string): string {
  if (m.key === 'fb') return `First blood: ${side}`;
  if (m.key === 'topdmg') return `Top damage: ${side}`;
  if (m.key === 'soul') return `Dragon Soul: ${side}`;
  if (m.key === 'ft') return `First tower: ${side}`;
  if (m.key === 'cspm') return `CS/min ${side} ${m.line}`;
  if (m.key === 'triple' || m.key === 'quadra' || m.key === 'penta') return `${m.key.charAt(0).toUpperCase()}${m.key.slice(1)} kill`;
  if (m.key === 'time') return `Game ${side} ${m.line} min`;
  return `${m.key === 'kills' ? 'Kills' : 'Deaths'} ${side} ${m.line}`;
}

export function propLabel(m: Market, side: string, name: string): string {
  if (m.key === 'fb') return `${name} ${side === 'yes' ? 'gets' : "doesn't get"} first blood`;
  if (m.key === 'topdmg') return `${name} ${side === 'yes' ? 'is' : "isn't"} top damage on their team`;
  if (m.key === 'soul') return `${name}'s team ${side === 'yes' ? 'gets' : "doesn't get"} Dragon Soul`;
  if (m.key === 'ft') return `${name}'s team ${side === 'yes' ? 'takes' : "doesn't take"} first tower`;
  if (m.key === 'cspm') return `${name} ${side} ${m.line} CS per minute`;
  if (m.key === 'triple') return `${name} gets a triple kill (or better)`;
  if (m.key === 'quadra') return `${name} gets a quadra kill (or a penta)`;
  if (m.key === 'penta') return `${name} gets a PENTAKILL`;
  if (m.key === 'time') return `Game ${side} ${m.line} min`;
  return `${name} ${side} ${m.line} ${m.key}`;
}
