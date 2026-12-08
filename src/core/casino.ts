import type { AssetSource } from '../assets/ddragon.ts';
import type { CasinoRow, Repo } from '../db/repo.ts';
import { renderBlackjack } from '../render/image/blackjack.ts';
import { renderCoin } from '../render/image/coin.ts';
import { renderRoulette } from '../render/image/roulette.ts';
import { betCode, betLabel, colorOf, covers, parseRouletteBet, payMult, ROULETTE_RETURN, spinRoulette } from './roulette.ts';
import { renderSlots } from '../render/image/slots.ts';
import { FRACTURE_SPINS, FRACTURE_PAY, FRACTURE_ANVIL_SPINS, fractureAnvil, DUAL_MULT, type SpinResult, MIRAGE_COPIES, EVENT_BOOST, EVENT_GONE, ANVIL_BLOCK, ANVIL_PAY, ANVIL_SPINS, BLADE_LOCK, BLADE_SPINS, FULMINATION_STRIKES, evaluate, REELS, ROWS, type Grid, FREE_MULT, FREE_SPINS, JACKPOT_EVERY, TWILIGHT_MULT, JACKPOT_SCATTERS, lineName, MIN_BET, play, POT_SEED, POT_SHARE, RECIPE_PAY, SYM, SYMBOLS } from './slots.ts';
import { parseAmount, START_POINTS } from './bets.ts';
import type { LogPoster, Reply } from './service.ts';

/**
 * $casino: solo blackjack and League-item slots for bet points (the same wallet as bets).
 * Games are played in the open, in the channel; only the player can press their buttons.
 * Custom ids (CASINO_PREFIX):
 *   lobby  cas:bj / cas:sl / cas:bal          → amount modal cas:mbj / cas:msl
 *   hand   cas:h:<id> / cas:s:<id> / cas:d:<id> (hit, stand, double)
 *   again  cas:bja:<user>:<bet> / cas:sla:<user>:<bet> (same bet, same message)
 */
export const CASINO_PREFIX = 'cas:';
/** A hand nobody touched for this long stands on its own. */
export const BJ_IDLE_MS = 10 * 60_000;

export class CasinoError extends Error {}

// ---------------------------------------------------------------- blackjack

const RANKS = 'A23456789TJQK';
const SUITS = ['♠', '♥', '♦', '♣'];
/** Cards are "<rank><suit index>", e.g. "A0" = A♠, "T2" = 10♦. */
export const cardText = (c: string) => `${c[0] === 'T' ? '10' : c[0]}${SUITS[Number(c[1])]}`;
export function handValue(cards: string[]): { total: number; soft: boolean } {
  let total = 0, aces = 0;
  for (const c of cards) {
    const r = c[0]!;
    if (r === 'A') { total += 11; aces++; } else total += 'TJQK'.includes(r) ? 10 : Number(r);
  }
  while (total > 21 && aces > 0) { total -= 10; aces--; }
  return { total, soft: aces > 0 };
}
const isBlackjack = (cards: string[]) => cards.length === 2 && handValue(cards).total === 21;

export type BjResult = 'blackjack' | 'win' | 'dealer_bust' | 'push' | 'lose' | 'bust' | 'dealer_blackjack';
export interface BjState {
  p: string[]; d: string[]; doubled?: boolean; result?: BjResult; auto?: boolean;
  /** Dark Seal stacks when the hand was settled, and how they changed (+1 / −2 / 0) */
  seal?: number; sealChange?: number;
  /** the opening bet (a split or a double adds this much again) */
  base?: number;
  /** after a split: two hands played in turn (`active`), each with its own result */
  split?: { hands: string[][]; doubled: boolean[]; active: number; results?: BjResult[] };
}
/** Same rank, or both worth 10 (K + Q splits too). */
const splitRank = (c: string) => ('TJQK'.includes(c[0]!) ? 'T' : c[0]!);
export const canSplitPair = (cards: string[]) => cards.length === 2 && splitRank(cards[0]!) === splitRank(cards[1]!);
/** What a finished hand pays, as a multiple of the stake (the stake included). */
export const BJ_PAYS: Record<BjResult, number> = { blackjack: 2.5, win: 2, dealer_bust: 2, push: 1, lose: 0, bust: 0, dealer_blackjack: 0 };

/**
 * Dark Seal (blackjack): every win is a stack, any loss takes them all (a push changes nothing). Each stack adds SEAL_STEP to what a win makes (the winnings, not the stake), up to
 * SEAL_MAX stacks: ×2 winnings.
 */
export const SEAL_MAX = 10;
export const SEAL_STEP = 0.1;
/** Stacks a loss takes: all of them. */
export const SEAL_LOSS = SEAL_MAX;
/**
 * The house edge lives in the dealer's luck, not in the rules: when a card the dealer draws
 * (a hit, not the first two) would bust them, it's drawn again with this chance (once; the new
 * card can bust too). Standard rules otherwise (3:2, ties push, any dealer bust you win).
 * With the Dark Seal (a loss takes every stack) this returns ~90.0% of everything bet (exact,
 * infinite deck, best play per stack count; 0 luck = ~103.7%, 0.5 = ~95.7%, 1 = ~89.0%).
 */
export const DEALER_LUCK = 0.91;

/**
 * Admin luck ($admin luck @user 1.2): a per-user multiplier on what the casino pays back over
 * time. 1 = normal (unset), 1.2 = ~20% more back, 0.8 = ~20% less. It's turned into hidden luck
 * (−1…1) per game from the calibration tables below, clamped to what each game can do:
 * - Blackjack: luck > 0 lowers the dealer's luck to DEALER_LUCK × (1 − luck) and redraws the
 *   player's busting hit/double cards with chance `luck`; luck < 0 raises the dealer's luck towards
 *   1 and redraws the player's safe cards with chance |luck|.
 * - Slots: with chance |luck| the spin is played twice; luck > 0 keeps the better, < 0 the worse.
 * Stored in kv `casino_luck` as { userId: multiplier }.
 */
/** [luck, return] — blackjack exact (best play, lose-all Dark Seal), slots simulated (1M spins each). */
export const LUCK_TABLE: Record<'bj' | 'slots', [number, number][]> = {
  bj: [[-1, 0.7914], [-0.75, 0.809], [-0.5, 0.8334], [-0.25, 0.8639], [0, 0.9003], [0.25, 0.9682], [0.5, 1.0397], [0.75, 1.1131], [1, 1.1813]],
  slots: [[-1, 0.142], [-0.5, 0.488], [-0.25, 0.706], [0, 0.9], [0.1, 0.98], [0.25, 1.148], [0.5, 1.378], [0.85, 1.794], [1, 1.964]],
};
/** Hidden luck (−1…1) for a multiplier, and the return it really gives (clamped to the table). */
export function luckFor(game: 'bj' | 'slots', mult: number): { luck: number; ret: number; clamped: boolean } {
  const t = LUCK_TABLE[game];
  const base = t.find(([l]) => l === 0)![1];
  const want = base * mult;
  if (want <= t[0]![1]) return { luck: t[0]![0], ret: t[0]![1], clamped: want < t[0]![1] };
  const last = t[t.length - 1]!;
  if (want >= last[1]) return { luck: last[0], ret: last[1], clamped: want > last[1] };
  for (let i = 1; i < t.length; i++) {
    const [l0, r0] = t[i - 1]!, [l1, r1] = t[i]!;
    if (want <= r1) return { luck: l0 + ((want - r0) / (r1 - r0)) * (l1 - l0), ret: want, clamped: false };
  }
  return { luck: 0, ret: base, clamped: false };
}
/** How a hand that didn't bust ends against the dealer's final total. */
export function bjResult(me: number, dealer: number): BjResult {
  if (dealer > 21) return 'dealer_bust';
  return me > dealer ? 'win' : me === dealer ? 'push' : 'lose';
}
const WINS: BjResult[] = ['blackjack', 'win', 'dealer_bust'];
const LOSSES: BjResult[] = ['lose', 'bust', 'dealer_blackjack'];
/** What a settled hand pays (stake included) with this many Dark Seal stacks. */
export function bjPayout(bet: number, result: BjResult, stacks: number): number {
  const profit = bet * (BJ_PAYS[result] - 1);
  return profit > 0 ? bet + Math.floor(profit * (1 + SEAL_STEP * Math.min(stacks, SEAL_MAX))) : Math.floor(bet * BJ_PAYS[result]);
}

export class Casino {
  constructor(
    private readonly repo: Repo,
    private readonly now: () => number,
    private readonly log: (m: string) => void,
    private readonly assets: AssetSource | null,
    /** 0 ≤ x < 1; swapped in tests */
    private readonly rng: () => number = Math.random,
  ) {}

  private poster: LogPoster | null = null;
  setPoster(p: LogPoster | null) {
    this.poster = p;
  }

  balance(userId: string): number {
    return this.repo.wallet('', userId, START_POINTS);
  }

  private stake(userId: string, input: string): number {
    const points = this.balance(userId);
    if (points < 1) throw new CasinoError("You're out of points. Bet on a live game when you're broke and you get a 100 point bailout.");
    const amount = parseAmount(input, points);
    if (amount === null) throw new CasinoError(`Bet a whole number from 1 to ${points.toLocaleString('en-US')} (or 50k, 2.5m, "half", "all").`);
    return amount;
  }

  /** $casino: the lobby with the game buttons; the server's biggest slots win is its picture. */
  async lobby(userId: string, prefix = '$', guildId: string | null = null): Promise<Reply> {
    const fmt = (n: number) => n.toLocaleString('en-US');
    const event = this.slotsEvent();
    const st = this.repo.casinoStats(userId);
    const top = guildId ? this.repo.casinoTopWin(guildId) : undefined;
    let record: { png: Buffer; line: string } | null = null;
    if (top) {
      try {
        const grid = (JSON.parse(top.state) as { grid?: Grid }).grid;
        // only 5×3 grids (anything older doesn't render)
        if (grid && grid.length === REELS && grid.every((c) => c.length === ROWS && c.every((k) => k in SYM))) {
          const won = (top.payout ?? 0) - top.bet;
          const png = await renderSlots(evaluate(grid), { text: `SERVER RECORD · +${fmt(won)}`, mood: 'jackpot' }, this.assets);
          record = { png, line: `🏆 Server record: <@${top.user_id}> won **${fmt(top.payout ?? 0)}** on a ${fmt(top.bet)} bet <t:${Math.floor(top.created_at / 1000)}:R>` };
        }
      } catch (e) {
        this.log(`casino: record image failed: ${(e as Error).message}`);
      }
    }
    return {
      embed: {
        title: '🎰 Zeke Casino',
        color: 0xf5c542,
        description: [
          `You have **${fmt(this.balance(userId))}** points (the same points as bets).`,
          st.games ? `Casino so far: ${st.games} game${st.games === 1 ? '' : 's'} · **${st.net >= 0 ? '+' : ''}${fmt(st.net)}** net${st.best > 0 ? ` · best +${fmt(st.best)}` : ''}` : '',
          'Pick a game, then your bet. Everyone in the channel sees how it goes.',
          record?.line ?? '',
        ].filter(Boolean).join('\n'),
        ...(record ? { image: { url: 'attachment://record.png' } } : {}),
        fields: [
          {
            name: '🪙 Coinflip',
            value: `Call **heads** or **tails** for **2×** with the 🪙 button. Duel someone: \`${prefix}coinflip @player 500\`, or let anyone take it: \`${prefix}coinflip open 500\` (winner takes both stakes).`,
            inline: false,
          },
          {
            name: '🎡 Roulette',
            value: `A European wheel, 0–36. Bet on a **number** (36×), a **dozen** \`1st\` \`2nd\` \`3rd\` or a **column** \`col1\`–\`col3\` (3×), or **red**/**black**, **odd**/**even**, **low** (1–18)/**high** (19–36) (2×). 0 only pays a bet on 0. \`${prefix}roulette 500 red\``,
            inline: false,
          },
          ...(event ? [{
            name: `🎉 Spatula Event · ends <t:${Math.floor(event.until / 1000)}:R>`,
            value: `For a limited time in slots: ${EVENT_GONE.map((k) => SYM[k].short).join(', ').replace(/, ([^,]*)$/, ' and $1')} are all **${SYM.GS.short}s** now · **${SYM.RF.short}** and **${SYM.RT.short}** come up ${EVENT_BOOST.RF}× as often, **${SYM.AN.short}s** ${EVENT_BOOST.AN}×.`,
            inline: false,
          }] : []),
          {
            name: '🃏 Blackjack',
            value: `Beat the dealer without going over 21. **Hit**, **Stand**, **Double** (one more card, twice the bet) or **Split** a pair into two hands (once; split aces get one card each). Blackjack pays **3:2**, a win **2×**, a tie gets your bet back. The dealer stands on soft 17.\n🩸 **Dark Seal**: every win is a stack, **one loss takes them all**. Each stack adds 10% to your winnings, up to ${SEAL_MAX} (×2). You have **${this.seal(userId)}**.`,
            inline: false,
          },
          {
            name: `🎰 Slots · jackpot pot ${fmt(this.pot())}`,
            value: [
              `5 reels, 10 lines; your bet is split over the lines (min ${MIN_BET}). 3, 4 or 5 of an item from the left pay (paytable below).`,
              `🎲 **${SYM.W.short}** is wild (reels 2–4)`,
              `🔨 **${SYM.BF.short} → ${SYM.PX.short} → ${SYM.CL.short}** on reels 1–3 of a line builds an **Infinity Edge**: ${RECIPE_PAY / 10}×`,
              `🎁 **${SYM.SC.short}** ×3 / ×4 / ×5 anywhere: ${FREE_SPINS[3]} / ${FREE_SPINS[4]} / ${FREE_SPINS[5]} free spins, wins ×${FREE_MULT}`,
              `💰 **${JACKPOT_SCATTERS}+ ${SYM.SC.short}** on your spin (not in free spins) wins the **jackpot pot** (every spin anywhere adds ${POT_SHARE * 100}%)`,
              `✨ Arena items with special effects: see **Slots specials** below`,
            ].join('\n'),
            inline: false,
          },
          {
            // 26 items don't fit with all three amounts: the 5-in-a-row prize, rarest first
            name: '💰 Paytable · 5 in a row (× bet)',
            value: SYMBOLS.filter((x) => x.pays && !(event && EVENT_GONE.includes(x.key))).reverse().map((x) => `${x.prismatic ? '🌈' : ''}${x.short} **${x.pays![2] / 10}**`).join(' · ').slice(0, 1024),
            inline: false,
          },
          {
            // kept short: every embed field must stay under 1024 characters or the lobby fails to post
            name: '✨ Slots specials',
            value: [
              `🌗 **${SYM.TE.short}** (1 in 56, reels 2–4): its reel turns wild, wins ×${TWILIGHT_MULT}`,
              `⚡ **${SYM.FU.short}** (1 in 50): ${FULMINATION_STRIKES} squares turn ${SYM.W.short}`,
              `🪞 **${SYM.MB.short}** (1 in 50): the most common item copies itself onto ${MIRAGE_COPIES} squares`,
              `🎭 **${SYM.PU.short}** (1 in 50): nudges the best reel a row`,
              `🗡️ **${SYM.GB.short}** (1 in 120): no win, then ${BLADE_SPINS} free spins with the middle of reels 3–5 wild`,
              `🌀 **${SYM.RF.short}** (1 in 200): no win, then ${FRACTURE_SPINS} free spins: squares only get rarer, last ${FRACTURE_ANVIL_SPINS} each lock an anvil wild`,
              `⚰️ **${SYM.RT.short}** (1 in 150): middle row wild, pick **Reap** (top) or **Sow** (bottom), wins ×${DUAL_MULT}`,
              `🔨 **${SYM.AN.short}** (1 in 740): no win, then a ${ANVIL_BLOCK}×3 block of anvils stays wild for ${ANVIL_SPINS} spins at that bet`,
            ].join('\n').slice(0, 1024),
            inline: false,
          },
        ],
        footer: { text: `Points aren't real · ${prefix}points · ${prefix}pay` },
      },
      files: record ? [{ name: 'record.png', data: record.png }] : [],
      components: [{
        type: 1,
        components: [
          { type: 2, style: 1, label: '🃏 Blackjack', custom_id: `${CASINO_PREFIX}bj` },
          { type: 2, style: 3, label: '🎰 Slots', custom_id: `${CASINO_PREFIX}sl` },
          { type: 2, style: 1, label: '🎡 Roulette', custom_id: `${CASINO_PREFIX}rl` },
          { type: 2, style: 2, label: '🪙 Coinflip', custom_id: `${CASINO_PREFIX}cf` },
        ],
      }, {
        type: 1,
        components: [
          { type: 2, style: 2, label: '💰 Balance', custom_id: `${CASINO_PREFIX}bal` },
          { type: 2, style: 2, label: '📊 Stats', custom_id: `${CASINO_PREFIX}stats` },
        ],
      }],
    };
  }

  /** $casino stats: everyone's numbers, jackpots and how the current pot is coming along. */
  statsReply(prefix = '$'): Reply {
    const g = this.repo.casinoGlobal();
    const fmt = (n: number) => n.toLocaleString('en-US');
    const signed = (n: number) => `${n >= 0 ? '+' : '−'}${fmt(Math.abs(n))}`;
    const when = (ms: number) => `<t:${Math.floor(ms / 1000)}:R>`;
    const kind = (k: string) => (k === 'slots' || k === 'reaper' ? '🎰' : k === 'coinflip' ? '🪙' : k === 'roulette' ? '🎡' : '🃏');
    const slots = g.games.find((x) => x.kind === 'slots');
    const bj = g.games.find((x) => x.kind === 'blackjack');
    const cf = g.games.find((x) => x.kind === 'coinflip');
    const rl = g.games.find((x) => x.kind === 'roulette');
    const all = g.games.reduce((a, x) => ({ games: a.games + x.games, wagered: a.wagered + x.wagered, paid: a.paid + x.paid }), { games: 0, wagered: 0, paid: 0 });
    const house = all.wagered - all.paid;
    const line = (x: { games: number; wagered: number; paid: number } | undefined, label: string, extra: string) =>
      x ? `${label}: **${fmt(x.games)}** games · ${fmt(x.wagered)} bet · ${x.wagered ? Math.round((x.paid / x.wagered) * 100) : 0}% paid back${extra}` : `${label}: no games yet`;

    // pot progress: spins since the last jackpot against the typical wait (it can come any spin)
    const share = Math.min(1, g.spinsSince / JACKPOT_EVERY);
    const bar = `${'█'.repeat(Math.round(share * 12))}${'░'.repeat(12 - Math.round(share * 12))}`;
    const last = g.jackpots[0];
    const jackpotLines = [
      `Pot: **${fmt(this.pot())}** points · ${fmt(g.spinsSince)} spin${g.spinsSince === 1 ? '' : 's'} since the last jackpot`,
      `\`${bar}\` ${Math.round((g.spinsSince / JACKPOT_EVERY) * 100)}% of the usual wait (~${fmt(JACKPOT_EVERY)} spins; any spin can hit)`,
      g.jackpots.length
        ? `**${g.jackpots.length}** jackpot${g.jackpots.length === 1 ? '' : 's'} hit · ${fmt(g.jackpots.reduce((s, j) => s + j.amount, 0))} points paid · biggest ${fmt(Math.max(...g.jackpots.map((j) => j.amount)))}`
        : 'No jackpot hit yet.',
      ...g.jackpots.slice(0, 3).map((j) => `💰 <@${j.user_id}> won **${fmt(j.amount)}** ${when(j.at)}`),
    ];
    const medal = ['🥇', '🥈', '🥉', '4.', '5.'];
    return {
      embed: {
        title: '📊 Zeke Casino · all servers',
        color: 0xf5c542,
        description: all.games
          ? [
              `**${fmt(all.games)}** games by **${g.players}** player${g.players === 1 ? '' : 's'} · **${fmt(all.wagered)}** points bet`,
              `The house is ${house >= 0 ? 'up' : 'down'} **${fmt(Math.abs(house))}** (${all.wagered ? Math.round((all.paid / all.wagered) * 100) : 0}% paid back)`,
              line(slots, '🎰 Slots', g.freeSpins ? ` · ${fmt(g.freeSpins)} free spin rounds` : ''),
              line(bj, '🃏 Blackjack', g.blackjacks ? ` · ${fmt(g.blackjacks)} blackjacks` : ''),
              ...(cf ? [line(cf, '🪙 Coinflip', '')] : []),
              ...(rl ? [line(rl, '🎡 Roulette', '')] : []),
            ].join('\n')
          : `Nobody has played yet. Open the casino with \`${prefix}casino\`.`,
        fields: [
          { name: '💰 Jackpot', value: jackpotLines.join('\n').slice(0, 1024), inline: false },
          ...(g.biggest.length ? [{
            name: '💥 Biggest wins',
            value: g.biggest.map((b, i) => `${medal[i]} <@${b.user_id}> ${kind(b.kind)} **+${fmt(b.payout - b.bet)}** on ${fmt(b.bet)} ${when(b.at)}`).join('\n'),
            inline: false,
          }] : []),
          ...(g.winners.some((w) => w.net > 0) ? [{
            name: '📈 Up the most',
            value: g.winners.filter((w) => w.net > 0).map((w, i) => `${medal[i]} <@${w.user_id}> **${signed(w.net)}** · ${fmt(w.games)} games`).join('\n'),
            inline: true,
          }] : []),
          ...(g.losers.some((w) => w.net < 0) ? [{
            name: '📉 Down the most',
            value: g.losers.filter((w) => w.net < 0).map((w, i) => `${i + 1}. <@${w.user_id}> **${signed(w.net)}** · ${fmt(w.games)} games`).join('\n'),
            inline: true,
          }] : []),
        ],
        footer: { text: `Points aren't real · ${prefix}casino` },
      },
      files: [],
    };
  }

  // ---------------------------------------------------------------- slots

  /** $admin casino clear: refund open hands, delete all casino history and reset the pot. */
  clearAll(): { games: number; refunded: number } {
    const r = this.repo.casinoClear();
    this.repo.setKv('slots_pot', String(POT_SEED));
    return r;
  }

  /** The shared jackpot pot (all servers). */
  pot(): number {
    const v = Number(this.repo.getKv('slots_pot'));
    return Math.floor(Number.isFinite(v) && v > 0 ? v : POT_SEED);
  }

  /** One paid spin (plus any free spins): takes the bet, feeds the pot, pays out, renders the grid. */
  /** Boosted spins a Gambler's Blade left this player: how many, at what bet. */
  blade(userId: string): { bet: number; left: number } | null {
    try {
      const b = JSON.parse(this.repo.getKv(`blade:${userId}`) ?? 'null') as { bet: number; left: number } | null;
      return b && b.left > 0 && b.bet > 0 ? b : null;
    } catch {
      return null;
    }
  }

  /** Reality Fracture spins waiting for this player: at what bet, how many, the grid they carry over and the anvils locked so far. */
  fracture(userId: string): { bet: number; left: number; grid: Grid; anvils?: [number, number][] } | null {
    try {
      const f = JSON.parse(this.repo.getKv(`fracture:${userId}`) ?? 'null') as { bet: number; left: number; grid: Grid; anvils?: [number, number][] } | null;
      return f && f.left > 0 && f.bet > 0 && Array.isArray(f.grid) ? f : null;
    } catch {
      return null;
    }
  }

  /** Stat Anvils locked on this player's grid: square, spins left and the bet they locked to. */
  anvils(userId: string): { cell: [number, number]; left: number; bet?: number }[] {
    try {
      const a = JSON.parse(this.repo.getKv(`anvil:${userId}`) ?? '[]') as { cell: [number, number]; left: number; bet?: number }[];
      return Array.isArray(a) ? a.filter((x) => x.left > 0) : [];
    } catch {
      return [];
    }
  }

  /**
   * One spin (plus any free spins). With Gambler's Blade spins waiting, the spin is one of those:
   * free, at the Blade's bet, with the middle row of reels 3–5 locked to Wildcards.
   * Otherwise it takes the bet, feeds the pot, pays out; a Blade landing pays nothing and sets up
   * the boosted spins. Renders the grid.
   */
  async spin(guildId: string | null, channelId: string | null, userId: string, amountInput: string): Promise<Reply> {
    this.checkChannel(guildId, channelId);
    // Reality Fracture spins come first (free, the grid carries over), then Gambler's Blade spins
    const frac = this.fracture(userId);
    const boost = frac ? null : this.blade(userId);
    const freeSpin = !!frac || !!boost;
    const locks = this.anvils(userId);
    // Stat Anvils lock the bet they landed on (like the Blade), so it can't be raised mid-run
    const anvilBet = locks.find((a) => a.bet && a.bet > 0)?.bet;
    const bet = frac ? frac.bet : boost ? boost.bet : anvilBet ?? this.stake(userId, amountInput);
    if (!freeSpin && bet < MIN_BET) throw new CasinoError(`Slots need at least ${MIN_BET} points (the bet is split over 10 lines).`);
    // Reality Fracture: on the last FRACTURE_ANVIL_SPINS spins one more random square becomes a locked anvil wild each spin
    const fracAnvils: [number, number][] = frac ? [...(frac.anvils ?? [])] : [];
    if (frac && frac.left <= FRACTURE_ANVIL_SPINS) {
      const cell = fractureAnvil(this.rng, [...fracAnvils, ...locks.map((a) => a.cell)]);
      if (cell) fracAnvils.push(cell);
    }
    const lockedCells = [...locks.map((a) => a.cell), ...fracAnvils];
    const ev = this.slotsEvent();
    let r = play(this.rng, { boosted: !!boost, anvils: lockedCells, dual: 'ask', fracture: frac?.grid, event: !!ev });
    // admin luck: sometimes the spin is played twice; the better (lucky) or worse (unlucky) one is kept
    // (a Gambler's Blade counts as ~19× the bet)
    const luck = this.luckOf(userId, 'slots');
    if (luck !== 0 && this.rng() < Math.abs(luck)) {
      const again = play(this.rng, { boosted: !!boost, anvils: lockedCells, dual: 'ask', fracture: frac?.grid, event: !!ev });
      // a Reaper's Toll still to be picked counts as the average of its two rows
      const value = (x: typeof r) => x.pay + (x.blade ? 190 : 0) + (x.fractured ? 250 : 0) + (x.dual ? (x.dual.top.pay + x.dual.bottom.pay) / 2 : 0);
      if (luck > 0 ? value(again) > value(r) : value(again) < value(r)) r = again;
    }
    // a paid spin feeds the pot; a jackpot takes it and it starts again from the seed
    const stored = Number(this.repo.getKv('slots_pot'));
    const potBefore = (Number.isFinite(stored) && stored > 0 ? stored : POT_SEED) + (freeSpin ? 0 : bet * POT_SHARE);
    const jackpot = r.jackpot ? Math.floor(potBefore) : 0;
    const payout = Math.floor((r.pay * bet) / 10) + jackpot;
    const id = this.repo.casinoStart({
      kind: 'slots', guild_id: guildId, channel_id: channelId, user_id: userId, bet: freeSpin ? 0 : bet, payout,
      state: JSON.stringify({ grid: r.base.grid, base: r.base.pay, free: r.free.spins, freePay: r.free.pay, jackpot, blade: r.blade, boosted: !!boost, bladeBet: boost ? bet : undefined, fractured: r.fractured, fracture: !!frac }),
    }, START_POINTS, this.now());
    if (id === null) throw new CasinoError("You don't have that many points.");
    this.repo.setKv('slots_pot', String(r.jackpot ? POT_SEED : potBefore));
    // Reaper's Toll: the row's win waits for the pick, as its own (stake-free) game
    const reaperId = r.dual
      ? this.repo.casinoStart({ kind: 'reaper', guild_id: guildId, channel_id: channelId, user_id: userId, bet: 0, state: JSON.stringify({ top: r.dual.top, bottom: r.dual.bottom, bet }) }, START_POINTS, this.now())
      : null;
    const left = boost ? boost.left - 1 : r.blade ? BLADE_SPINS : 0;
    if (boost || r.blade) this.repo.setKv(`blade:${userId}`, JSON.stringify({ bet, left }));
    // Reality Fracture: start (landing) or count down, carrying the grid into the next spin
    const fracLeft = frac ? frac.left - 1 : r.fractured ? FRACTURE_SPINS : 0;
    if (frac || r.fractured) this.repo.setKv(`fracture:${userId}`, JSON.stringify({ bet, left: fracLeft, grid: r.fracture?.grid ?? frac?.grid, anvils: frac ? fracAnvils : [] }));
    // Stat Anvils: the locked ones used up a spin; new ones lock from the next spin
    const anvilsNext = [
      ...locks.map((a) => ({ ...a, left: a.left - 1, bet })).filter((a) => a.left > 0 && !r.anvils.some(([x, y]) => x === a.cell[0] && y === a.cell[1])),
      ...[...r.anvils, ...r.anvilSpawned].map((cell) => ({ cell, left: ANVIL_SPINS, bet })),
    ];
    if (locks.length || r.anvils.length) this.repo.setKv(`anvil:${userId}`, JSON.stringify(anvilsNext));

    const fmt = (n: number) => n.toLocaleString('en-US');
    const pts = (lineBets: number) => Math.floor((lineBets * bet) / 10);
    const net = payout - (freeSpin ? 0 : bet);
    const fractureLine = r.fractured
      ? `🌀 **${SYM.RF.short}!** This spin pays nothing... but your next **${FRACTURE_SPINS} spins are free** at ${fmt(bet)}, and the grid stays: a square only changes to a **rarer item**, wilds stay put, and ${SYM.GB.short}, ${SYM.RT.short}, ${SYM.FU.short} and ${SYM.TE.short} can't land.`
      : frac ? `🌀 Free ${SYM.RF.short} spin at ${fmt(bet)} (wins ×${FRACTURE_PAY}) · ${r.fracture?.upgraded.length ?? 0} square${r.fracture?.upgraded.length === 1 ? '' : 's'} got rarer${fracAnvils.length ? ` · 🔨 ${fracAnvils.length} anvil wild${fracAnvils.length === 1 ? '' : 's'} locked` : ''} · ${fracLeft ? `**${fracLeft}** left` : '**that was the last one**'}`
      : '';
    const bladeLine = r.blade
      ? `🗡️ **${SYM.GB.short}!** This spin pays nothing... but your next **${BLADE_SPINS} spins are free** at ${fmt(bet)}, with the middle row of reels 3–5 locked to **${SYM.W.short}s**.`
      : boost ? `🗡️ Free ${SYM.GB.short} spin at ${fmt(bet)} · ${left ? `**${left}** left` : '**that was the last one**'}` : '';
    const freeLine = r.free.spins
      ? `🎁 **${r.base.scatters} ${SYM.SC.short}!** ${r.free.spins} free spins at ${FREE_MULT}×: won **${fmt(pts(r.free.pay))}**${r.free.bestPay ? ` (best spin ${fmt(pts(r.free.bestPay))})` : ''}`
      : '';
    const lines = [...r.base.wins].sort((a, b) => b.pay - a.pay).slice(0, 4).map((w) => `${w.key === 'recipe' ? '🔨' : '•'} ${lineName(w)} → ${fmt(pts(w.pay))}`);
    const twilightLine = r.base.twilight.length
      ? `🌗 **${SYM.TE.short}!** Reel${r.base.twilight.length > 1 ? 's' : ''} ${r.base.twilight.map((x) => x + 1).join(' & ')} turned wild, wins ×${r.base.mult}`
      : '';
    const reelSpan = (cells: [number, number][]) => {
      const reels = [...new Set(cells.map(([x]) => x + 1))].sort((a, b) => a - b);
      return reels.length === 1 ? `reel ${reels[0]}` : reels.every((x, k) => k === 0 || x === reels[k - 1]! + 1) ? `reels ${reels[0]}–${reels[reels.length - 1]}` : `reels ${reels.join(', ')}`;
    };
    const anvilLine = [
      ...(r.anvils.length
        ? [`🔨 **${SYM.AN.short}!** ${r.anvils.length + r.anvilSpawned.length} anvils lock on ${reelSpan([...r.anvils, ...r.anvilSpawned])} as wilds for your next **${ANVIL_SPINS} spins** at ${fmt(bet)} (wins ×${ANVIL_PAY})`]
        : []),
      // locked anvils, grouped by spins left: "9 Stat Anvil wilds on reels 2–4 (3 left)"
      ...(locks.length ? [`🔨 ${[...new Set(locks.map((a) => a.left))].sort((x, y) => y - x).map((left) => {
        const g = locks.filter((a) => a.left === left);
        return `${g.length} ${SYM.AN.short} wild${g.length > 1 ? 's' : ''} on ${reelSpan(g.map((a) => a.cell))} (${left - 1 ? `${left - 1} left` : 'last spin'})`;
      }).join(' · ')} · wins ×${frac ? FRACTURE_PAY : ANVIL_PAY}`] : []),
    ].join('\n');
    const mirageLine = r.base.mirage?.key && r.base.mirage.cells.length
      ? `🪞 **${SYM.MB.short}!** ${SYM[r.base.mirage.key].short} made ${r.base.mirage.cells.length} illusion${r.base.mirage.cells.length === 1 ? '' : 's'} of itself`
      : '';
    const pulledLine = r.base.pulled
      ? `🎭 **${SYM.PU.short}!** Pulled reel ${r.base.pulled.reel + 1} ${r.base.pulled.dir === 1 ? 'down' : 'up'} a row`
      : '';
    const fulminationLine = r.base.struck.length
      ? `⚡ **${SYM.FU.short}!** Lightning turned ${r.base.struck.length} square${r.base.struck.length === 1 ? '' : 's'} into ${SYM.W.short}s`
      : '';
    const more = r.base.wins.length > 4 ? ` · ${r.base.wins.length - 4} more line${r.base.wins.length - 4 === 1 ? '' : 's'}` : '';
    const headline =
      r.dual ? `⚰️ **${SYM.RT.short}!** Pick **Reap** (top row) or **Sow** (bottom row)`
      : r.blade ? '🗡️ **GAMBLER\'S BLADE**'
      : r.fractured ? '🌀 **REALITY FRACTURE**'
      : freeSpin && payout === 0 ? '❌ No win (free spin)'
      : freeSpin ? `✅ Won **${fmt(payout)}** (free spin)`
      : jackpot ? `💰 **JACKPOT! ${fmt(jackpot)} points!**`
      : r.free.spins ? '🎁 **FREE SPINS!**'
      : net >= bet * 9 ? `💥 **BIG WIN: ${fmt(payout)}**`
      : payout > bet ? `✅ Won **${fmt(payout)}**`
      : payout > 0 ? `↩️ Won **${fmt(payout)}**`
      : `❌ No win: −${fmt(bet)}`;
    const banner =
      r.dual ? { text: "REAPER'S TOLL · PICK A ROW", mood: 'free' as const }
      : r.fractured ? { text: `REALITY FRACTURE · ${FRACTURE_SPINS} FREE SPINS`, mood: 'free' as const }
      : r.blade ? { text: `GAMBLER'S BLADE · ${BLADE_SPINS} FREE SPINS`, mood: 'free' as const }
      : jackpot ? { text: `JACKPOT · ${fmt(jackpot)}`, mood: 'jackpot' as const }
      : r.free.spins ? { text: `${r.free.spins} FREE SPINS`, mood: 'free' as const }
      : net >= bet * 9 ? { text: `BIG WIN · ${Math.round(payout / bet)}×`, mood: 'win' as const }
      : r.base.twilight.length ? { text: `TWILIGHT'S EDGE · ×${r.base.mult}`, mood: 'free' as const }
      : r.base.struck.length ? { text: 'LIGHTNING ROD', mood: 'free' as const }
      : r.base.mirage?.cells.length ? { text: 'MIRAGE BLADE', mood: 'free' as const }
      : r.base.pulled ? { text: 'PUPPETEER', mood: 'free' as const }
      : r.anvils.length ? { text: `STAT ANVIL · ${ANVIL_SPINS} WILD SPINS`, mood: 'free' as const }
      : frac ? { text: `REALITY FRACTURE · ${fracLeft ? `${fracLeft} LEFT` : 'LAST SPIN'}`, mood: 'free' as const }
      : null;
    // a Blade spin pays nothing, so nothing is drawn as won; boosted spins show the locked squares
    const shown = r.blade || r.fractured ? { ...r.base, wins: [], scatters: 0, twilight: [], struck: [], mirage: undefined, pulled: null } : r.base;
    const png = await renderSlots(shown, banner, this.assets, { locked: boost ? BLADE_LOCK : [], blade: r.blade, fracture: r.fractured, upgraded: frac ? r.fracture?.upgraded.filter(([x, y]) => !fracAnvils.some(([u, v]) => u === x && v === y)) : undefined }).catch((e) => {
      this.log(`casino: slots image failed: ${(e as Error).message}`);
      return null;
    });
    return {
      embed: {
        title: '🎰 Slots',
        color: r.blade ? 0xb28dff : jackpot ? 0xf5c542 : r.free.spins ? 0xb28dff : payout > (freeSpin ? 0 : bet) ? 0x3fb950 : payout > 0 ? 0x8b949e : 0xf85149,
        description: [
          `<@${userId}> ${freeSpin ? 'free spin at' : 'bet'} **${fmt(bet)}**: ${headline}`,
          ev ? `🎉 **Spatula Event** · ends <t:${Math.floor(ev.until / 1000)}:R>` : '',
          bladeLine,
          fractureLine,
          r.blade || r.fractured ? '' : twilightLine,
          r.blade || r.fractured ? '' : fulminationLine,
          r.blade || r.fractured ? '' : mirageLine,
          r.blade || r.fractured ? '' : pulledLine,
          anvilLine,
          r.dual ? `The middle row is wild and wins are **×${DUAL_MULT}**. Only the row you pick plays: the other one is cut down.` : '',
          r.blade || r.fractured ? '' : lines.length ? `${lines.join('\n')}${more}` : '',
          r.blade || r.fractured ? '' : freeLine,
          jackpot || r.free.spins ? `Total won: **${fmt(payout)}**` : '',
          `-# ${fmt(this.balance(userId))} points left · jackpot pot ${fmt(this.pot())}`,
        ].filter(Boolean).join('\n'),
        ...(png ? { image: { url: 'attachment://slots.png' } } : {}),
      },
      files: png ? [{ name: 'slots.png', data: png }] : [],
      clearAttachments: true,
      components: [
        ...(reaperId ? [{
          type: 1,
          components: [
            { type: 2, style: 1, label: 'Reap · top row', emoji: { name: '⬆️' }, custom_id: `${CASINO_PREFIX}rt:${reaperId}:t` },
            { type: 2, style: 1, label: 'Sow · bottom row', emoji: { name: '⬇️' }, custom_id: `${CASINO_PREFIX}rt:${reaperId}:b` },
          ],
        }] : []),
        this.againRow('sla', userId, bet, '🎰 Spin again'),
      ],
    };
  }

  /** Reaper's Toll: settle a pick (once). Returns the row that played. */
  private reaperSettle(id: number, row: 0 | 2): 0 | 2 {
    const g = this.repo.casinoGet(id)!;
    const s = JSON.parse(g.state) as { top: SpinResult; bottom: SpinResult; bet: number; picked?: 0 | 2 };
    if (g.status === 'done') return s.picked ?? row;
    const chosen = row === 0 ? s.top : s.bottom;
    this.repo.casinoSettle(id, JSON.stringify({ ...s, picked: row }), Math.floor((chosen.pay * s.bet) / 10), this.now());
    return row;
  }

  /** Reaper's Toll button: the player picks Reap (top) or Sow (bottom); the post shows how it went. */
  async reaperPick(id: number, userId: string, row: 0 | 2): Promise<Reply> {
    const g = this.repo.casinoGet(id);
    if (!g || g.kind !== 'reaper') throw new CasinoError("That Reaper's Toll is gone.");
    if (g.user_id !== userId) throw new CasinoError("That's not your spin. Open your own with `$casino`.");
    const picked = this.reaperSettle(id, row);
    const s = JSON.parse(this.repo.casinoGet(id)!.state) as { top: SpinResult; bottom: SpinResult; bet: number };
    const chosen = picked === 0 ? s.top : s.bottom, other = picked === 0 ? s.bottom : s.top;
    const fmt = (n: number) => n.toLocaleString('en-US');
    const pts = (lineBets: number) => Math.floor((lineBets * s.bet) / 10);
    // both outer rows revealed: the picked one plays, the other is greyed out
    const grid = chosen.grid.map((col, reel) => col.map((k, r) => (r === 2 - picked ? other.grid[reel]![2 - picked === 0 ? 0 : 2]! : k)));
    const won = pts(chosen.pay);
    const lines = [...chosen.wins].sort((a, b) => b.pay - a.pay).slice(0, 4).map((w) => `• ${lineName(w)} → ${fmt(pts(w.pay))}`);
    const png = await renderSlots({ ...chosen, grid }, { text: `${picked === 0 ? 'REAP' : 'SOW'} · ×${DUAL_MULT}`, mood: won > 0 ? 'win' : 'lose' }, this.assets, { dimRow: 2 - picked }).catch((e) => {
      this.log(`casino: slots image failed: ${(e as Error).message}`);
      return null;
    });
    return {
      embed: {
        title: "🎰 Slots · Reaper's Toll",
        color: won > 0 ? 0x3fb950 : 0x8b949e,
        description: [
          `<@${userId}> picked **${picked === 0 ? 'Reap (top row)' : 'Sow (bottom row)'}**: ${won > 0 ? `won **${fmt(won)}**` : 'no win'} (wins ×${DUAL_MULT})`,
          lines.join('\n'),
          `-# ${picked === 0 ? 'Sow' : 'Reap'} would have paid ${fmt(pts(other.pay))} · ${fmt(this.balance(userId))} points left`,
        ].filter(Boolean).join('\n'),
        ...(png ? { image: { url: 'attachment://slots.png' } } : {}),
      },
      files: png ? [{ name: 'slots.png', data: png }] : [],
      clearAttachments: true,
      components: [this.againRow('sla', userId, s.bet, '🎰 Spin again')],
    };
  }

  private againRow(kind: 'sla' | 'bja', userId: string, bet: number, label: string) {
    // Gambler's Blade spins waiting: the button plays those (free)
    // free spins waiting (Reality Fracture first, then Gambler's Blade): the button plays those
    const frac = kind === 'sla' ? this.fracture(userId) : null;
    const boost = kind === 'sla' ? frac ?? this.blade(userId) : null;
    // Stat Anvils locked: the bet is set until they run out
    const anvilBet = kind === 'sla' && !boost ? this.anvils(userId).find((a) => a.bet && a.bet > 0)?.bet : undefined;
    if (anvilBet) bet = anvilBet;
    const can = boost !== null || this.balance(userId) >= bet;
    const text = boost ? `${frac ? '🌀' : '🗡️'} Free spin · ${boost.left} left` : `${label} · ${bet.toLocaleString('en-US')}`;
    return {
      type: 1,
      components: [
        { type: 2, style: boost ? 1 : kind === 'sla' ? 3 : 1, label: text, custom_id: `${CASINO_PREFIX}${kind}:${userId}:${boost?.bet ?? bet}`, disabled: !can },
        // slots: spin again at another amount (not while Gambler's Blade spins are waiting: those have a set bet)
        ...(kind === 'sla' ? [{ type: 2, style: 2, label: '✏️ Change bet', custom_id: `${CASINO_PREFIX}chg:${userId}:${bet}`, disabled: boost !== null || anvilBet !== undefined }] : []),
        { type: 2, style: 2, label: kind === 'sla' ? '🃏 Blackjack' : '🎰 Slots', custom_id: `${CASINO_PREFIX}${kind === 'sla' ? 'bj' : 'sl'}` },
      ],
    };
  }

  /**
   * A server's casino channel: new games (and the lobby) only there. Hands already being
   * played can still be finished wherever they are.
   */
  casinoChannel(guildId: string | null): string | null {
    return guildId ? this.repo.getGuild(guildId)?.casino_channel_id ?? null : null;
  }
  checkChannel(guildId: string | null, channelId: string | null): void {
    const only = this.casinoChannel(guildId);
    if (only && channelId !== only) throw new CasinoError(`The casino is only open in <#${only}>.`);
  }

  // ---------------------------------------------------------------- blackjack

  /** Admin luck multipliers for every user that has one (1 = normal, not stored). */
  luckList(): Record<string, number> {
    try {
      const m = JSON.parse(this.repo.getKv('casino_luck') ?? '{}') as Record<string, number>;
      return m && typeof m === 'object' ? m : {};
    } catch {
      return {};
    }
  }
  /** The Spatula Event, while it's on (kv `slots_event` = { until }), else null. */
  slotsEvent(): { until: number } | null {
    try {
      const e = JSON.parse(this.repo.getKv('slots_event') ?? 'null') as { until?: number } | null;
      return e && typeof e.until === 'number' && e.until > this.now() ? { until: e.until } : null;
    } catch {
      return null;
    }
  }
  /** Start the Spatula Event for `ms` from now, or end it (null). */
  setSlotsEvent(ms: number | null): void {
    this.repo.setKv('slots_event', JSON.stringify(ms && ms > 0 ? { until: this.now() + ms } : null));
  }
  /** A user's multiplier (1 when unset). */
  luckMultiplier(userId: string): number {
    const v = this.luckList()[userId];
    return typeof v === 'number' && v > 0 ? v : 1;
  }
  /** Hidden luck (−1…1) for this user in this game. */
  luckOf(userId: string, game: 'bj' | 'slots'): number {
    const m = this.luckMultiplier(userId);
    return m === 1 ? 0 : luckFor(game, m).luck;
  }
  /** Set a user's multiplier; 1 (or null) clears it. */
  setLuck(userId: string, mult: number | null): void {
    const m = this.luckList();
    if (mult && mult > 0 && mult !== 1) m[userId] = mult;
    else delete m[userId];
    this.repo.setKv('casino_luck', JSON.stringify(m));
  }

  /** A dealer hit: a card that would bust them is drawn again (DEALER_LUCK, adjusted by the player's luck). */
  private dealerCard(hand: string[], userId?: string): string {
    const c = this.card();
    const l = userId ? this.luckOf(userId, 'bj') : 0;
    const chance = l >= 0 ? DEALER_LUCK * (1 - l) : DEALER_LUCK + (1 - DEALER_LUCK) * -l;
    return handValue([...hand, c]).total > 21 && this.rng() < chance ? this.card() : c;
  }
  /** A player hit / double: lucky players get busting cards redrawn, unlucky ones safe cards. */
  private playerCard(hand: string[], userId: string): string {
    const c = this.card();
    const l = this.luckOf(userId, 'bj');
    if (l === 0) return c;
    const busts = handValue([...hand, c]).total > 21;
    return (l > 0 ? busts : !busts) && this.rng() < Math.abs(l) ? this.card() : c;
  }

  private card(): string {
    return `${RANKS[Math.floor(this.rng() * 13)]}${Math.floor(this.rng() * 4)}`;
  }

  /** Deal a hand. Naturals settle at once (the dealer peeks). Returns the game id and the post. */
  /** A player's Dark Seal stacks (0–SEAL_MAX). */
  seal(userId: string): number {
    const n = Number(this.repo.getKv(`darkseal:${userId}`));
    return Number.isFinite(n) ? Math.max(0, Math.min(SEAL_MAX, Math.floor(n))) : 0;
  }

  /** Pay out a finished hand with the player's Dark Seal bonus, then move their stacks. */
  private settleHand(id: number, s: BjState): void {
    const g = this.repo.casinoGet(id)!;
    const before = this.seal(g.user_id);
    const after = WINS.includes(s.result!) ? Math.min(SEAL_MAX, before + 1) : LOSSES.includes(s.result!) ? 0 : before;
    s.seal = before;
    s.sealChange = after - before;
    if (this.repo.casinoSettle(id, JSON.stringify(s), bjPayout(g.bet, s.result!, before), this.now())) {
      this.repo.setKv(`darkseal:${g.user_id}`, String(after));
    }
  }

  async bjStart(guildId: string | null, channelId: string | null, userId: string, amountInput: string): Promise<{ id: number; reply: Reply }> {
    this.checkChannel(guildId, channelId);
    const bet = this.stake(userId, amountInput);
    const s: BjState = { p: [this.card(), this.card()], d: [this.card(), this.card()], base: bet };
    const id = this.repo.casinoStart({ kind: 'blackjack', guild_id: guildId, channel_id: channelId, user_id: userId, bet, state: JSON.stringify(s) }, START_POINTS, this.now());
    if (id === null) throw new CasinoError("You don't have that many points.");
    if (isBlackjack(s.p) || isBlackjack(s.d)) {
      s.result = isBlackjack(s.p) && isBlackjack(s.d) ? 'push' : isBlackjack(s.p) ? 'blackjack' : 'dealer_blackjack';
      this.settleHand(id, s);
    }
    return { id, reply: await this.bjReply(this.repo.casinoGet(id)!) };
  }

  /** Hit, stand, double or split. Only the player can; finished hands don't move. */
  async bjAction(id: number, userId: string, action: 'h' | 's' | 'd' | 'p'): Promise<Reply> {
    const g = this.repo.casinoGet(id);
    if (!g || g.kind !== 'blackjack') throw new CasinoError('That hand is gone.');
    if (g.user_id !== userId) throw new CasinoError("That's not your hand. Open your own with `$casino`.");
    if (g.status !== 'playing') return this.bjReply(g);
    const s = JSON.parse(g.state) as BjState;
    s.base ??= s.doubled ? g.bet / 2 : g.bet;
    const base = s.base;
    if (action === 'p') {
      // split: two hands from the pair, a card each, another opening bet on the second
      if (s.split || s.doubled || !canSplitPair(s.p)) throw new CasinoError('You can only split two cards of the same rank (or two worth 10), once.');
      s.split = { hands: [[s.p[0]!, this.card()], [s.p[1]!, this.card()]], doubled: [false, false], active: 0 };
      if (!this.repo.casinoRaise(id, userId, base, JSON.stringify(s), this.now())) throw new CasinoError(`Splitting needs another ${base.toLocaleString('en-US')} points.`);
      if (s.p[0]![0] === 'A') s.split.active = 2; // split aces: one card each, both stand
      this.advanceSplit(id, s);
    } else if (s.split) {
      const sp = s.split;
      const hand = sp.hands[sp.active]!;
      if (action === 'd') {
        if (hand.length !== 2 || sp.doubled[sp.active]) throw new CasinoError('You can only double on the first two cards of a hand.');
        hand.push(this.playerCard(hand, userId));
        sp.doubled[sp.active] = true;
        if (!this.repo.casinoRaise(id, userId, base, JSON.stringify(s), this.now())) throw new CasinoError(`Doubling needs another ${base.toLocaleString('en-US')} points.`);
        sp.active++;
      } else if (action === 'h') {
        hand.push(this.playerCard(hand, userId));
        if (handValue(hand).total >= 21) sp.active++;
      } else {
        sp.active++;
      }
      this.advanceSplit(id, s);
    } else if (action === 'd') {
      if (s.p.length !== 2 || s.doubled) throw new CasinoError('You can only double on your first two cards.');
      s.p.push(this.playerCard(s.p, userId));
      s.doubled = true;
      if (!this.repo.casinoRaise(id, userId, g.bet, JSON.stringify(s), this.now())) throw new CasinoError(`Doubling needs another ${g.bet.toLocaleString('en-US')} points.`);
      this.finish(id, s);
    } else if (action === 'h') {
      s.p.push(this.playerCard(s.p, userId));
      if (handValue(s.p).total >= 21) this.finish(id, s);
      else this.repo.casinoUpdate(id, JSON.stringify(s), this.now());
    } else {
      this.finish(id, s);
    }
    return await this.bjReply(this.repo.casinoGet(id)!);
  }

  /** After a split move: skip hands already on 21, finish when both are played, else save. */
  private advanceSplit(id: number, s: BjState): void {
    const sp = s.split!;
    while (sp.active < 2 && handValue(sp.hands[sp.active]!).total >= 21) sp.active++;
    if (sp.active >= 2) this.finishSplit(id, s);
    else this.repo.casinoUpdate(id, JSON.stringify(s), this.now());
  }

  /**
   * Both split hands played: the dealer draws (unless both bust), each hand is paid on its own
   * (21 after a split is a normal win, not a blackjack), and every hand moves the Dark Seal.
   */
  private finishSplit(id: number, s: BjState): void {
    const sp = s.split!;
    const g = this.repo.casinoGet(id)!;
    const base = s.base ?? g.bet / 2;
    if (!sp.hands.every((h) => handValue(h).total > 21)) {
      while (handValue(s.d).total < 17) s.d.push(this.dealerCard(s.d, g.user_id));
    }
    const dealer = handValue(s.d).total;
    sp.results = sp.hands.map((h): BjResult => {
      const me = handValue(h).total;
      if (me > 21) return 'bust';
      return bjResult(me, dealer);
    });
    sp.active = 2;
    const before = this.seal(g.user_id);
    const payout = sp.results.reduce((n, r, i) => n + bjPayout(base * (sp.doubled[i] ? 2 : 1), r, before), 0);
    // any losing hand takes every stack; otherwise each winning hand adds one
    const after = sp.results.some((r) => LOSSES.includes(r)) ? 0 : Math.min(SEAL_MAX, before + sp.results.filter((r) => WINS.includes(r)).length);
    s.result = payout > g.bet ? 'win' : payout === g.bet ? 'push' : 'lose';
    s.seal = before;
    s.sealChange = after - before;
    if (this.repo.casinoSettle(id, JSON.stringify(s), payout, this.now())) this.repo.setKv(`darkseal:${g.user_id}`, String(after));
  }

  /** The dealer plays (unless the player bust), then the hand is paid. */
  private finish(id: number, s: BjState): void {
    if (s.split) return this.finishSplit(id, s); // idle split hands: whatever is left stands
    const me = handValue(s.p).total;
    if (me > 21) s.result = 'bust';
    else {
      const userId = this.repo.casinoGet(id)?.user_id;
      while (handValue(s.d).total < 17) s.d.push(this.dealerCard(s.d, userId)); // stands on soft 17
      const dealer = handValue(s.d).total;
      s.result = bjResult(me, dealer);
    }
    this.settleHand(id, s);
  }

  async bjReply(g: CasinoRow): Promise<Reply> {
    const s = JSON.parse(g.state) as BjState;
    const done = g.status === 'done';
    const fmt = (n: number) => n.toLocaleString('en-US');
    const valText = (cards: string[]) => { const v = handValue(cards); return `${v.total}${v.soft && v.total < 21 ? ' SOFT' : ''}`; };
    const net = (g.payout ?? 0) - g.bet;
    const bonus = done && net > 0 && (s.seal ?? 0) > 0 ? ` (Dark Seal +${(s.seal ?? 0) * 10}%)` : '';
    const result: Record<BjResult, string> = {
      blackjack: `🂡 **Blackjack!** Won **${fmt(g.payout ?? 0)}**${bonus}`,
      win: `✅ You win: won **${fmt(g.payout ?? 0)}**${bonus}`,
      dealer_bust: `✅ Dealer busts: won **${fmt(g.payout ?? 0)}**${bonus}`,
      push: `↩️ Push: your ${fmt(g.bet)} back`,
      lose: `❌ Dealer wins: −${fmt(g.bet)}`,
      bust: `💥 Bust: −${fmt(g.bet)}`,
      dealer_blackjack: `❌ Dealer has blackjack: −${fmt(g.bet)}`,
    };
    const banner: Record<BjResult, { text: string; mood: 'win' | 'push' | 'lose' | 'blackjack' }> = {
      blackjack: { text: `BLACKJACK · +${fmt(net)}`, mood: 'blackjack' },
      win: { text: `YOU WIN · +${fmt(net)}`, mood: 'win' },
      dealer_bust: { text: `DEALER BUSTS · +${fmt(net)}`, mood: 'win' },
      push: { text: 'PUSH', mood: 'push' },
      lose: { text: 'DEALER WINS', mood: 'lose' },
      bust: { text: 'BUST', mood: 'lose' },
      dealer_blackjack: { text: 'DEALER BLACKJACK', mood: 'lose' },
    };
    // Dark Seal: what the hand was played with, and (when done) how it moved
    const stacksNow = this.seal(g.user_id);
    const seal = done ? { stacks: (s.seal ?? 0) + (s.sealChange ?? 0), max: SEAL_MAX, change: s.sealChange ?? 0 } : { stacks: stacksNow, max: SEAL_MAX, change: null };
    const sp = s.split;
    const base = s.base ?? (s.doubled ? g.bet / 2 : g.bet);
    const handWord: Partial<Record<BjResult, string>> = { win: 'WIN', dealer_bust: 'WIN', push: 'PUSH', lose: 'LOSE', bust: 'BUST' };
    const splitBanner = done && sp
      ? net > 0 ? { text: `SPLIT · +${fmt(net)}`, mood: 'win' as const } : net === 0 ? { text: 'SPLIT · PUSH', mood: 'push' as const } : { text: `SPLIT · −${fmt(-net)}`, mood: 'lose' as const }
      : null;
    const png = await renderBlackjack({
      dealer: s.d,
      player: s.p,
      hideHole: !done,
      dealerLabel: done ? `DEALER · ${valText(s.d)}` : 'DEALER',
      playerLabel: `YOU · ${valText(s.p)}${s.doubled ? ' · DOUBLED' : ''}`,
      ...(sp ? {
        hands: sp.hands.map((h, i) => ({
          cards: h,
          label: `HAND ${i + 1} · ${valText(h)}${sp.doubled[i] ? ' · DOUBLED' : ''}${done && sp.results ? ` · ${handWord[sp.results[i]!] ?? ''}` : ''}`,
          active: !done && sp.active === i,
        })),
      } : {}),
      banner: splitBanner ?? (done && s.result ? banner[s.result] : null),
      seal,
    }).catch((e) => {
      this.log(`casino: blackjack image failed: ${(e as Error).message}`);
      return null;
    });
    // text fallback only when the picture fails
    const show = (cards: string[]) => cards.map((c) => `\`${cardText(c)}\``).join(' ');
    const textHands = png ? '' : `Dealer: ${done ? show(s.d) : `${show(s.d.slice(0, 1))} \`??\``} · You: ${show(s.p)} (${valText(s.p)})`;
    const sealLine = done && s.sealChange
      ? `🩸 Dark Seal ${s.sealChange > 0 ? `+${s.sealChange}` : s.sealChange} → **${seal.stacks}/${SEAL_MAX}** stacks (wins +${seal.stacks * 10}%)`
      : !done ? `🩸 Dark Seal **${stacksNow}/${SEAL_MAX}**: a win here pays +${stacksNow * 10}%` : '';
    const active = sp && !done ? sp.hands[sp.active] : null;
    const canDouble = !done && this.balance(g.user_id) >= base && (sp ? !!active && active.length === 2 && !sp.doubled[sp.active] : s.p.length === 2 && !s.doubled);
    const canSplit = !done && !sp && !s.doubled && canSplitPair(s.p) && this.balance(g.user_id) >= base;
    // after a split: a line per hand
    const splitLines = done && sp?.results
      ? sp.results.map((r, i) => {
          const stake = base * (sp.doubled[i] ? 2 : 1);
          const paid = bjPayout(stake, r, s.seal ?? 0);
          return `Hand ${i + 1}: ${r === 'push' ? `↩️ push, ${fmt(stake)} back` : paid > 0 ? `✅ won **${fmt(paid)}**` : `${r === 'bust' ? '💥 bust' : '❌ lost'} −${fmt(stake)}`}`;
        }).concat(`Total: ${net >= 0 ? `won **${fmt(g.payout ?? 0)}**` : `−${fmt(-net)}`}${net > 0 && (s.seal ?? 0) > 0 ? ` (Dark Seal +${(s.seal ?? 0) * 10}%)` : ''}`).join('\n')
      : sp && !done ? `Playing hand ${sp.active + 1} of 2` : '';
    return {
      embed: {
        title: `🃏 Blackjack${sp ? ' · split' : s.doubled ? ' · doubled' : ''}`,
        color: !done ? 0x5865f2 : (g.payout ?? 0) > g.bet ? 0x3fb950 : g.payout === g.bet ? 0x8b949e : 0xf85149,
        description: [
          `<@${g.user_id}> bet **${fmt(g.bet)}**`,
          done && s.result && !sp ? `${result[s.result]}${s.auto ? ' *(stood after 10 min idle)*' : ''}` : '',
          splitLines ? `${splitLines}${done && s.auto ? ' *(stood after 10 min idle)*' : ''}` : '',
          textHands,
          sealLine,
          done ? `-# ${fmt(this.balance(g.user_id))} points left` : '',
        ].filter(Boolean).join('\n'),
        ...(png ? { image: { url: 'attachment://blackjack.png' } } : {}),
        footer: { text: done ? "Points aren't real" : 'Dealer stands on soft 17 · blackjack pays 3:2 · Dark Seal: win +1, a loss takes all' },
      },
      files: png ? [{ name: 'blackjack.png', data: png }] : [],
      clearAttachments: true,
      components: done
        ? [this.againRow('bja', g.user_id, Math.round(base), '🃏 Deal again')]
        : [{
            type: 1,
            components: [
              { type: 2, style: 1, label: 'Hit', custom_id: `${CASINO_PREFIX}h:${g.id}` },
              { type: 2, style: 2, label: 'Stand', custom_id: `${CASINO_PREFIX}s:${g.id}` },
              { type: 2, style: 3, label: `Double · ${fmt(base)}`, custom_id: `${CASINO_PREFIX}d:${g.id}`, disabled: !canDouble },
              ...(sp ? [] : [{ type: 2, style: 1, label: `Split · ${fmt(base)}`, custom_id: `${CASINO_PREFIX}p:${g.id}`, disabled: !canSplit }]),
            ],
          }],
    };
  }

  // ---------------------------------------------------------------- roulette

  /**
   * One roulette spin: the bet ("red", "17", "2nd", "col3"…) at this amount. A win pays 36× / 3× / 2×
   * (stake included); the house edge and admin luck work through spinRoulette() (~90% back normally).
   */
  async roulette(guildId: string | null, channelId: string | null, userId: string, amountInput: string, betInput: string): Promise<Reply> {
    this.checkChannel(guildId, channelId);
    const bet = parseRouletteBet(betInput);
    if (!bet) throw new CasinoError('Pick a bet: a number **0–36**, **red**/**black**, **odd**/**even**, **low**/**high**, a dozen **1st**/**2nd**/**3rd** or a column **col1**/**col2**/**col3**.');
    const stake = this.stake(userId, amountInput);
    const { n } = spinRoulette(this.rng, bet, ROULETTE_RETURN * this.luckMultiplier(userId));
    const won = covers(bet, n);
    const payout = won ? stake * payMult(bet) : 0;
    const id = this.repo.casinoStart({
      kind: 'roulette', guild_id: guildId, channel_id: channelId, user_id: userId, bet: stake, payout,
      state: JSON.stringify({ bet: betCode(bet), n }),
    }, START_POINTS, this.now());
    if (id === null) throw new CasinoError("You don't have that many points.");
    const fmt = (n: number) => n.toLocaleString('en-US');
    const dot = { red: '🔴', black: '⚫', green: '🟢' }[colorOf(n)];
    const plain = betLabel(bet).replace(/\*/g, '');
    const png = await renderRoulette(n, won ? 'win' : 'lose', `You bet ${plain}`).catch((e) => {
      this.log(`casino: roulette image failed: ${(e as Error).message}`);
      return null;
    });
    const balance = this.balance(userId);
    const code = betCode(bet);
    return {
      embed: {
        title: '🎡 Roulette',
        color: won ? 0x3fb950 : 0xf85149,
        description: [
          `<@${userId}> bet **${fmt(stake)}** on ${betLabel(bet)}: the ball lands on ${dot} **${n}**!`,
          won ? `✅ Won **${fmt(payout)}** (${payMult(bet)}×)` : `❌ Lost −${fmt(stake)}`,
          `-# ${fmt(balance)} points left`,
        ].join('\n'),
        ...(png ? { image: { url: 'attachment://roulette.png' } } : {}),
      },
      files: png ? [{ name: 'roulette.png', data: png }] : [],
      clearAttachments: true,
      components: [{
        type: 1,
        components: [
          { type: 2, style: 3, label: `🎡 ${plain} again · ${fmt(stake)}`.slice(0, 80), custom_id: `${CASINO_PREFIX}rla:${userId}:${stake}:${code}`, disabled: balance < stake },
          ...(code !== 'red' ? [{ type: 2, style: 4, label: `🔴 Red · ${fmt(stake)}`, custom_id: `${CASINO_PREFIX}rla:${userId}:${stake}:red`, disabled: balance < stake }] : []),
          ...(code !== 'black' ? [{ type: 2, style: 2, label: `⚫ Black · ${fmt(stake)}`, custom_id: `${CASINO_PREFIX}rla:${userId}:${stake}:black`, disabled: balance < stake }] : []),
          { type: 2, style: 2, label: '✏️ Change bet', custom_id: `${CASINO_PREFIX}rlc:${userId}:${stake}:${code}` },
        ],
      }],
    };
  }

  // ---------------------------------------------------------------- coinflip

  private flip(): 'heads' | 'tails' {
    return this.rng() < 0.5 ? 'heads' : 'tails';
  }

  private async coinPicture(face: 'heads' | 'tails', mood: 'win' | 'lose' | 'neutral', caption: string) {
    return renderCoin(face, mood, caption).catch((e) => {
      this.log(`casino: coin image failed: ${(e as Error).message}`);
      return null;
    });
  }

  /** Solo coinflip against the house: call it right and get 2×. */
  async coinflipSolo(guildId: string | null, channelId: string | null, userId: string, amountInput: string, call: 'heads' | 'tails' = 'heads'): Promise<Reply> {
    this.checkChannel(guildId, channelId);
    const bet = this.stake(userId, amountInput);
    const face = this.flip();
    const won = face === call;
    const id = this.repo.casinoStart({
      kind: 'coinflip', guild_id: guildId, channel_id: channelId, user_id: userId, bet, payout: won ? bet * 2 : 0,
      state: JSON.stringify({ mode: 'solo', call, face }),
    }, START_POINTS, this.now());
    if (id === null) throw new CasinoError("You don't have that many points.");
    const fmt = (n: number) => n.toLocaleString('en-US');
    const png = await this.coinPicture(face, won ? 'win' : 'lose', `You called ${call}`);
    return {
      embed: {
        title: '🪙 Coinflip',
        color: won ? 0x3fb950 : 0xf85149,
        description: [
          `<@${userId}> called **${call}** for **${fmt(bet)}**: it's **${face}**!`,
          won ? `✅ Won **${fmt(bet * 2)}**` : `❌ Lost −${fmt(bet)}`,
          `-# ${fmt(this.balance(userId))} points left`,
        ].join('\n'),
        ...(png ? { image: { url: 'attachment://coin.png' } } : {}),
      },
      files: png ? [{ name: 'coin.png', data: png }] : [],
      clearAttachments: true,
      components: [{
        type: 1,
        components: [
          { type: 2, style: 3, label: `🪙 Heads · ${fmt(bet)}`, custom_id: `${CASINO_PREFIX}cfh:${userId}:${bet}`, disabled: this.balance(userId) < bet },
          { type: 2, style: 1, label: `🪙 Tails · ${fmt(bet)}`, custom_id: `${CASINO_PREFIX}cft:${userId}:${bet}`, disabled: this.balance(userId) < bet },
        ],
      }],
    };
  }

  /**
   * A coinflip challenge: the stake is taken now; `target` (a player) or anyone (open) can accept
   * with the same stake, and the winner takes both. Unanswered after BJ_IDLE_MS it's refunded.
   */
  coinflipChallenge(guildId: string | null, channelId: string | null, userId: string, amountInput: string, target: string | null, targetIsBot = false): Reply {
    this.checkChannel(guildId, channelId);
    if (target === userId) throw new CasinoError("You can't flip against yourself. Leave the player out for a solo flip.");
    if (targetIsBot) throw new CasinoError('Bots don\'t flip coins.');
    const bet = this.stake(userId, amountInput);
    const id = this.repo.casinoStart({
      kind: 'coinflip', guild_id: guildId, channel_id: channelId, user_id: userId, bet,
      state: JSON.stringify({ mode: 'versus', target }),
    }, START_POINTS, this.now());
    if (id === null) throw new CasinoError("You don't have that many points.");
    return this.challengeReply(this.repo.casinoGet(id)!);
  }

  private challengeReply(g: CasinoRow, note = ''): Reply {
    const st = JSON.parse(g.state) as { target: string | null };
    const fmt = (n: number) => n.toLocaleString('en-US');
    const expires = Math.floor((g.created_at + BJ_IDLE_MS) / 1000);
    return {
      // a duel pings the player it's for (the embed's mention alone doesn't)
      ...(st.target ? { content: `<@${st.target}>` } : {}),
      embed: {
        title: st.target ? '⚔️ Coinflip duel' : '🎯 Open coinflip',
        color: 0xf5c542,
        description: [
          st.target
            ? `<@${g.user_id}> challenges <@${st.target}> to a coinflip for **${fmt(g.bet)}**!`
            : `<@${g.user_id}> flips a coin for **${fmt(g.bet)}**: anyone can take it!`,
          `Accept to put in **${fmt(g.bet)}** too. The winner takes **${fmt(g.bet * 2)}**. <@${g.user_id}> is heads.`,
          `-# Expires <t:${expires}:R> (the stake goes back)`,
          note,
        ].filter(Boolean).join('\n'),
      },
      files: [],
      clearAttachments: true,
      components: [{
        type: 1,
        components: [
          { type: 2, style: 3, label: `Accept · ${fmt(g.bet)}`, custom_id: `${CASINO_PREFIX}cfa:${g.id}` },
          { type: 2, style: 4, label: st.target ? 'Decline' : 'Cancel', custom_id: `${CASINO_PREFIX}cfx:${g.id}` },
        ],
      }],
    };
  }

  /** Accept a coinflip challenge: the stake is taken, the coin flipped, the winner paid. */
  async coinflipAccept(id: number, userId: string): Promise<Reply> {
    const g = this.repo.casinoGet(id);
    if (!g || g.kind !== 'coinflip') throw new CasinoError('That coinflip is gone.');
    const st = JSON.parse(g.state) as { mode: string; target: string | null };
    if (g.status !== 'playing') return this.coinflipDoneReply(g);
    if (this.now() - g.created_at > BJ_IDLE_MS) {
      this.expireCoinflip(g);
      return this.coinflipDoneReply(this.repo.casinoGet(id)!);
    }
    if (userId === g.user_id) throw new CasinoError("You can't accept your own coinflip. Cancel it if you changed your mind.");
    if (st.target && st.target !== userId) throw new CasinoError('This duel is for someone else. Start your own with `$coinflip`.');
    const face = this.flip();
    const challengerWins = face === 'heads';
    // the opponent's stake goes in (and is paid out) as its own game, the challenger's is settled
    const theirs = this.repo.casinoStart({
      kind: 'coinflip', guild_id: g.guild_id, channel_id: g.channel_id, user_id: userId, bet: g.bet, payout: challengerWins ? 0 : g.bet * 2,
      state: JSON.stringify({ mode: 'versus', vs: g.id, face }),
    }, START_POINTS, this.now());
    if (theirs === null) throw new CasinoError(`Accepting needs ${g.bet.toLocaleString('en-US')} points.`);
    this.repo.casinoSettle(id, JSON.stringify({ ...st, opponent: userId, face }), challengerWins ? g.bet * 2 : 0, this.now());
    return this.coinflipDoneReply(this.repo.casinoGet(id)!);
  }

  /** Decline (the target) or cancel (the challenger): the stake goes back. */
  async coinflipCancel(id: number, userId: string): Promise<Reply> {
    const g = this.repo.casinoGet(id);
    if (!g || g.kind !== 'coinflip') throw new CasinoError('That coinflip is gone.');
    const st = JSON.parse(g.state) as { target: string | null };
    if (g.status !== 'playing') return this.coinflipDoneReply(g);
    if (userId !== g.user_id && userId !== st.target) throw new CasinoError('Only the two players can cancel this.');
    this.repo.casinoSettle(id, JSON.stringify({ ...st, cancelled: userId }), g.bet, this.now());
    return this.coinflipDoneReply(this.repo.casinoGet(id)!);
  }

  private expireCoinflip(g: CasinoRow) {
    const st = JSON.parse(g.state) as Record<string, unknown>;
    this.repo.casinoSettle(g.id, JSON.stringify({ ...st, expired: true }), g.bet, this.now());
  }

  /** A finished challenge: the result, or that it was cancelled / declined / expired. */
  private async coinflipDoneReply(g: CasinoRow): Promise<Reply> {
    const st = JSON.parse(g.state) as { target: string | null; opponent?: string; face?: 'heads' | 'tails'; cancelled?: string; expired?: boolean };
    const fmt = (n: number) => n.toLocaleString('en-US');
    if (!st.face) {
      const why = st.expired ? 'Nobody took it in time' : st.cancelled === g.user_id ? `<@${g.user_id}> cancelled it` : `<@${st.cancelled}> declined`;
      return {
        content: '',
        embed: { title: '🪙 Coinflip called off', color: 0x8b949e, description: `${why}: <@${g.user_id}> gets the **${fmt(g.bet)}** back.` },
        files: [],
        clearAttachments: true,
        components: [],
      };
    }
    const winner = st.face === 'heads' ? g.user_id : st.opponent!;
    const loser = winner === g.user_id ? st.opponent! : g.user_id;
    const png = await this.coinPicture(st.face, 'win', `${st.face === 'heads' ? 'Heads' : 'Tails'} wins`);
    return {
      content: '',
      embed: {
        title: '🪙 Coinflip duel',
        color: 0xf5c542,
        description: [
          `<@${g.user_id}> (heads) vs <@${st.opponent}> (tails) for **${fmt(g.bet)}** each: it's **${st.face}**!`,
          `🏆 <@${winner}> wins **${fmt(g.bet * 2)}** · <@${loser}> −${fmt(g.bet)}`,
        ].join('\n'),
        ...(png ? { image: { url: 'attachment://coin.png' } } : {}),
      },
      files: png ? [{ name: 'coin.png', data: png }] : [],
      clearAttachments: true,
      components: [],
    };
  }

  setMessage(id: number, channelId: string | null, messageId: string) {
    this.repo.casinoSetMessage(id, channelId, messageId);
  }

  /** Hands left alone for BJ_IDLE_MS stand on their own (so the stake isn't stuck), and the post is updated. */
  async sweep(): Promise<void> {
    for (const g of this.repo.casinoStale(this.now() - BJ_IDLE_MS)) {
      if (g.kind === 'coinflip') {
        // nobody took the challenge: the stake goes back (the post updates when someone clicks it)
        this.expireCoinflip(g);
        continue;
      }
      if (g.kind === 'reaper') {
        // nobody picked: a row is picked at random (the post updates if they click later)
        this.reaperSettle(g.id, this.rng() < 0.5 ? 0 : 2);
        continue;
      }
      if (g.kind !== 'blackjack') continue;
      const s = JSON.parse(g.state) as BjState;
      s.auto = true;
      this.finish(g.id, s);
      if (this.poster && g.channel_id && g.message_id) {
        await this.poster.edit(g.channel_id, g.message_id, await this.bjReply(this.repo.casinoGet(g.id)!)).catch((e) =>
          this.log(`casino: could not update hand ${g.id}: ${(e as Error).message}`));
      }
    }
  }
}
