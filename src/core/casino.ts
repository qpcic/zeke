import type { AssetSource } from '../assets/ddragon.ts';
import type { CasinoRow, Repo } from '../db/repo.ts';
import { renderSlots } from '../render/image/slots.ts';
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

// ---------------------------------------------------------------- slots

export interface SlotSymbol { id: number; name: string; short: string; weight: number; three: number; two: number }
/**
 * Reels: League items, common to rare. Three of a kind pays `three`×, a pair (any two) `two`×.
 * With these weights the machine pays back 95.5% over time (test/casino.test.ts works it out).
 */
export const SLOTS: SlotSymbol[] = [
  { id: 2003, name: 'Health Potion', short: 'Potion', weight: 30, three: 4, two: 1 },
  { id: 1055, name: "Doran's Blade", short: "Doran's", weight: 22, three: 6, two: 1 },
  { id: 1036, name: 'Long Sword', short: 'Long Sword', weight: 18, three: 10, two: 1.5 },
  { id: 1038, name: 'B. F. Sword', short: 'B. F. Sword', weight: 12, three: 20, two: 2 },
  { id: 3157, name: "Zhonya's Hourglass", short: "Zhonya's", weight: 8, three: 40, two: 3 },
  { id: 3031, name: 'Infinity Edge', short: 'Infinity Edge', weight: 6, three: 75, two: 4 },
  { id: 3089, name: "Rabadon's Deathcap", short: "Rabadon's", weight: 4, three: 250, two: 10 },
];
const SLOT_TOTAL = SLOTS.reduce((s, x) => s + x.weight, 0);

/** Multiplier for a spin (reel indexes into SLOTS) and which reels made it. */
export function slotPayout(reels: number[]): { mult: number; hit: number[]; symbol: SlotSymbol | null } {
  const [a, b, c] = reels as [number, number, number];
  if (a === b && b === c) return { mult: SLOTS[a]!.three, hit: [0, 1, 2], symbol: SLOTS[a]! };
  const pair = a === b ? [0, 1] : a === c ? [0, 2] : b === c ? [1, 2] : null;
  if (pair) { const s = SLOTS[reels[pair[0]!]!]!; return { mult: s.two, hit: pair, symbol: s }; }
  return { mult: 0, hit: [], symbol: null };
}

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
export interface BjState { p: string[]; d: string[]; doubled?: boolean; result?: BjResult; auto?: boolean }
/** What a finished hand pays, as a multiple of the stake (the stake included). */
export const BJ_PAYS: Record<BjResult, number> = { blackjack: 2.5, win: 2, dealer_bust: 2, push: 1, lose: 0, bust: 0, dealer_blackjack: 0 };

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
    if (amount === null) throw new CasinoError(`Bet a whole number from 1 to ${points.toLocaleString('en-US')} (or "half" / "all").`);
    return amount;
  }

  /** $casino: the lobby with the game buttons. */
  lobby(userId: string, prefix = '$'): Reply {
    const fmt = (n: number) => n.toLocaleString('en-US');
    const st = this.repo.casinoStats(userId);
    return {
      embed: {
        title: '🎰 Zeke Casino',
        color: 0xf5c542,
        description: [
          `You have **${fmt(this.balance(userId))}** points (the same points as bets).`,
          st.games ? `Casino so far: ${st.games} game${st.games === 1 ? '' : 's'} · **${st.net >= 0 ? '+' : ''}${fmt(st.net)}** net${st.best > 0 ? ` · best +${fmt(st.best)}` : ''}` : '',
          'Pick a game, then your bet. Everyone in the channel sees how it goes.',
        ].filter(Boolean).join('\n'),
        fields: [
          {
            name: '🃏 Blackjack',
            value: 'Beat the dealer without going over 21. **Hit**, **Stand** or **Double** (one more card, twice the bet). Blackjack pays **3:2**, a win **2×**, a tie gets your bet back. The dealer stands on soft 17.',
            inline: false,
          },
          {
            name: '🎰 Slots',
            value: [
              ...[...SLOTS].reverse().map((s) => `**${s.short}** ×3 → **${s.three}×** · ×2 → ${s.two}×`),
            ].join('\n'),
            inline: false,
          },
        ],
        footer: { text: `Points aren't real · ${prefix}points · ${prefix}pay` },
      },
      files: [],
      components: [{
        type: 1,
        components: [
          { type: 2, style: 1, label: '🃏 Blackjack', custom_id: `${CASINO_PREFIX}bj` },
          { type: 2, style: 3, label: '🎰 Slots', custom_id: `${CASINO_PREFIX}sl` },
          { type: 2, style: 2, label: '💰 Balance', custom_id: `${CASINO_PREFIX}bal` },
        ],
      }],
    };
  }

  // ---------------------------------------------------------------- slots

  private reel(): number {
    let x = this.rng() * SLOT_TOTAL;
    for (let i = 0; i < SLOTS.length; i++) {
      x -= SLOTS[i]!.weight;
      if (x < 0) return i;
    }
    return SLOTS.length - 1;
  }

  /** One spin: takes the bet, pays out, renders the reels. */
  async spin(guildId: string | null, channelId: string | null, userId: string, amountInput: string): Promise<Reply> {
    const bet = this.stake(userId, amountInput);
    const reels = [this.reel(), this.reel(), this.reel()];
    const { mult, hit, symbol } = slotPayout(reels);
    const payout = Math.floor(bet * mult);
    const id = this.repo.casinoStart({ kind: 'slots', guild_id: guildId, channel_id: channelId, user_id: userId, bet, state: JSON.stringify(reels), payout }, START_POINTS, this.now());
    if (id === null) throw new CasinoError("You don't have that many points.");
    const png = await renderSlots(reels.map((r) => SLOTS[r]!), hit, mult >= 10 ? 'jackpot' : mult > 1 ? 'win' : mult === 1 ? 'push' : 'lose', this.assets).catch((e) => {
      this.log(`casino: slots image failed: ${(e as Error).message}`);
      return null;
    });
    const net = payout - bet;
    const fmt = (n: number) => n.toLocaleString('en-US');
    const line = reels.map((r) => SLOTS[r]!.short).join(' · ');
    const result =
      mult >= 10 ? `💥 **JACKPOT!** ${symbol!.short} ${hit.length === 3 ? '×3' : '×2'} pays **${mult}×**: **+${fmt(net)}**`
      : mult > 1 ? `✅ ${symbol!.short} ${hit.length === 3 ? '×3' : '×2'} pays ${mult}×: **+${fmt(net)}**`
      : mult === 1 ? `↩️ ${symbol!.short} ×2: your ${fmt(bet)} back`
      : `❌ No match: −${fmt(bet)}`;
    return {
      embed: {
        title: '🎰 Slots',
        color: mult > 1 ? 0x3fb950 : mult === 1 ? 0x8b949e : 0xf85149,
        description: `<@${userId}> bet **${fmt(bet)}**\n${png ? '' : `${line}\n`}${result}\n-# ${fmt(this.balance(userId))} points left`,
        ...(png ? { image: { url: 'attachment://slots.png' } } : {}),
      },
      files: png ? [{ name: 'slots.png', data: png }] : [],
      clearAttachments: true,
      components: [this.againRow('sla', userId, bet, '🎰 Spin again')],
    };
  }

  private againRow(kind: 'sla' | 'bja', userId: string, bet: number, label: string) {
    const can = this.balance(userId) >= bet;
    return {
      type: 1,
      components: [
        { type: 2, style: kind === 'sla' ? 3 : 1, label: `${label} · ${bet.toLocaleString('en-US')}`, custom_id: `${CASINO_PREFIX}${kind}:${userId}:${bet}`, disabled: !can },
        { type: 2, style: 2, label: kind === 'sla' ? '🃏 Blackjack' : '🎰 Slots', custom_id: `${CASINO_PREFIX}${kind === 'sla' ? 'bj' : 'sl'}` },
      ],
    };
  }

  // ---------------------------------------------------------------- blackjack

  private card(): string {
    return `${RANKS[Math.floor(this.rng() * 13)]}${Math.floor(this.rng() * 4)}`;
  }

  /** Deal a hand. Naturals settle at once (the dealer peeks). Returns the game id and the post. */
  bjStart(guildId: string | null, channelId: string | null, userId: string, amountInput: string): { id: number; reply: Reply } {
    const bet = this.stake(userId, amountInput);
    const s: BjState = { p: [this.card(), this.card()], d: [this.card(), this.card()] };
    const id = this.repo.casinoStart({ kind: 'blackjack', guild_id: guildId, channel_id: channelId, user_id: userId, bet, state: JSON.stringify(s) }, START_POINTS, this.now());
    if (id === null) throw new CasinoError("You don't have that many points.");
    if (isBlackjack(s.p) || isBlackjack(s.d)) {
      s.result = isBlackjack(s.p) && isBlackjack(s.d) ? 'push' : isBlackjack(s.p) ? 'blackjack' : 'dealer_blackjack';
      this.repo.casinoSettle(id, JSON.stringify(s), Math.floor(bet * BJ_PAYS[s.result]), this.now());
    }
    return { id, reply: this.bjReply(this.repo.casinoGet(id)!) };
  }

  /** Hit, stand or double. Only the player can; finished hands don't move. */
  bjAction(id: number, userId: string, action: 'h' | 's' | 'd'): Reply {
    const g = this.repo.casinoGet(id);
    if (!g || g.kind !== 'blackjack') throw new CasinoError('That hand is gone.');
    if (g.user_id !== userId) throw new CasinoError("That's not your hand. Open your own with `$casino`.");
    if (g.status !== 'playing') return this.bjReply(g);
    const s = JSON.parse(g.state) as BjState;
    if (action === 'd') {
      if (s.p.length !== 2 || s.doubled) throw new CasinoError('You can only double on your first two cards.');
      s.p.push(this.card());
      s.doubled = true;
      if (!this.repo.casinoRaise(id, userId, g.bet, JSON.stringify(s), this.now())) throw new CasinoError(`Doubling needs another ${g.bet.toLocaleString('en-US')} points.`);
      this.finish(id, s);
    } else if (action === 'h') {
      s.p.push(this.card());
      if (handValue(s.p).total >= 21) this.finish(id, s);
      else this.repo.casinoUpdate(id, JSON.stringify(s), this.now());
    } else {
      this.finish(id, s);
    }
    return this.bjReply(this.repo.casinoGet(id)!);
  }

  /** The dealer plays (unless the player bust), then the hand is paid. */
  private finish(id: number, s: BjState): void {
    const me = handValue(s.p).total;
    if (me > 21) s.result = 'bust';
    else {
      while (handValue(s.d).total < 17) s.d.push(this.card()); // stands on soft 17
      const dealer = handValue(s.d).total;
      s.result = dealer > 21 ? 'dealer_bust' : me > dealer ? 'win' : me === dealer ? 'push' : 'lose';
    }
    const bet = this.repo.casinoGet(id)!.bet;
    this.repo.casinoSettle(id, JSON.stringify(s), Math.floor(bet * BJ_PAYS[s.result]), this.now());
  }

  bjReply(g: CasinoRow): Reply {
    const s = JSON.parse(g.state) as BjState;
    const done = g.status === 'done';
    const fmt = (n: number) => n.toLocaleString('en-US');
    const show = (cards: string[]) => cards.map((c) => `\`${cardText(c)}\``).join(' ');
    const val = (cards: string[]) => { const v = handValue(cards); return `**${v.total}**${v.soft && v.total < 21 ? ' (soft)' : ''}`; };
    const dealer = done ? `${show(s.d)} · ${val(s.d)}` : `${show(s.d.slice(0, 1))} \`??\``;
    const net = (g.payout ?? 0) - g.bet;
    const result: Record<BjResult, string> = {
      blackjack: `🂡 **Blackjack!** Pays 3:2: **+${fmt(net)}**`,
      win: `✅ You win: **+${fmt(net)}**`,
      dealer_bust: `✅ Dealer busts: **+${fmt(net)}**`,
      push: `↩️ Push: your ${fmt(g.bet)} back`,
      lose: `❌ Dealer wins: −${fmt(g.bet)}`,
      bust: `💥 Bust: −${fmt(g.bet)}`,
      dealer_blackjack: `❌ Dealer has blackjack: −${fmt(g.bet)}`,
    };
    const canDouble = !done && s.p.length === 2 && !s.doubled && this.balance(g.user_id) >= g.bet;
    return {
      embed: {
        title: `🃏 Blackjack${s.doubled ? ' · doubled' : ''}`,
        color: !done ? 0x5865f2 : (g.payout ?? 0) > g.bet ? 0x3fb950 : g.payout === g.bet ? 0x8b949e : 0xf85149,
        description: [
          `<@${g.user_id}> bet **${fmt(g.bet)}**`,
          done && s.result ? `${result[s.result]}${s.auto ? ' *(stood after 10 min idle)*' : ''}` : '',
          done ? `-# ${fmt(this.balance(g.user_id))} points left` : '',
        ].filter(Boolean).join('\n'),
        fields: [
          { name: 'Dealer', value: dealer, inline: true },
          { name: 'You', value: `${show(s.p)} · ${val(s.p)}`, inline: true },
        ],
        footer: { text: done ? "Points aren't real" : 'Dealer stands on soft 17 · blackjack pays 3:2' },
      },
      files: [],
      components: done
        ? [this.againRow('bja', g.user_id, Math.round(s.doubled ? g.bet / 2 : g.bet), '🃏 Deal again')]
        : [{
            type: 1,
            components: [
              { type: 2, style: 1, label: 'Hit', custom_id: `${CASINO_PREFIX}h:${g.id}` },
              { type: 2, style: 2, label: 'Stand', custom_id: `${CASINO_PREFIX}s:${g.id}` },
              { type: 2, style: 3, label: `Double · ${fmt(g.bet)}`, custom_id: `${CASINO_PREFIX}d:${g.id}`, disabled: !canDouble },
            ],
          }],
    };
  }

  setMessage(id: number, channelId: string | null, messageId: string) {
    this.repo.casinoSetMessage(id, channelId, messageId);
  }

  /** Hands left alone for BJ_IDLE_MS stand on their own (so the stake isn't stuck), and the post is updated. */
  async sweep(): Promise<void> {
    for (const g of this.repo.casinoStale(this.now() - BJ_IDLE_MS)) {
      if (g.kind !== 'blackjack') continue;
      const s = JSON.parse(g.state) as BjState;
      s.auto = true;
      this.finish(g.id, s);
      if (this.poster && g.channel_id && g.message_id) {
        await this.poster.edit(g.channel_id, g.message_id, this.bjReply(this.repo.casinoGet(g.id)!)).catch((e) =>
          this.log(`casino: could not update hand ${g.id}: ${(e as Error).message}`));
      }
    }
  }
}
