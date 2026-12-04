import type { AssetSource } from '../assets/ddragon.ts';
import type { CasinoRow, Repo } from '../db/repo.ts';
import { renderSlots } from '../render/image/slots.ts';
import { evaluate, REELS, ROWS, type Grid, FREE_MULT, FREE_SPINS, JACKPOT_EVERY, TWILIGHT_MULT, JACKPOT_SCATTERS, lineName, MIN_BET, play, POT_SEED, POT_SHARE, RECIPE_PAY, SYM, SYMBOLS } from './slots.ts';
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

  /** $casino: the lobby with the game buttons; the server's biggest slots win is its picture. */
  async lobby(userId: string, prefix = '$', guildId: string | null = null): Promise<Reply> {
    const fmt = (n: number) => n.toLocaleString('en-US');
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
            name: '🃏 Blackjack',
            value: 'Beat the dealer without going over 21. **Hit**, **Stand** or **Double** (one more card, twice the bet). Blackjack pays **3:2**, a win **2×**, a tie gets your bet back. The dealer stands on soft 17.',
            inline: false,
          },
          {
            name: `🎰 Slots · jackpot pot ${fmt(this.pot())}`,
            value: [
              `5 reels, 10 lines; your bet is split over the lines (min ${MIN_BET}). 3, 4 or 5 of an item from the left pay (paytable below).`,
              `🛡️ **${SYM.W.short}** is wild (reels 2–4)`,
              `🌗 **${SYM.TE.short}** (rare, reels 2–4): its whole reel turns wild and that spin's wins are **×${TWILIGHT_MULT}**`,
              `🔨 **${SYM.BF.short} → ${SYM.PX.short} → ${SYM.CL.short}** on reels 1–3 of a line builds an **Infinity Edge**: ${RECIPE_PAY / 10}×`,
              `🎁 **${SYM.SC.short}** ×3 / ×4 / ×5 anywhere: ${FREE_SPINS[3]} / ${FREE_SPINS[4]} / ${FREE_SPINS[5]} free spins, wins ×${FREE_MULT}`,
              `💰 **${JACKPOT_SCATTERS}+ ${SYM.SC.short}** on your spin (not in free spins) wins the **jackpot pot** (every spin anywhere adds ${POT_SHARE * 100}%)`,
            ].join('\n'),
            inline: false,
          },
          {
            // 26 items don't fit with all three amounts: the 5-in-a-row prize, rarest first
            name: '💰 Paytable · 5 in a row (× bet)',
            value: SYMBOLS.filter((x) => x.pays).reverse().map((x) => `${x.prismatic ? '🌈' : ''}${x.short} **${x.pays![2] / 10}**`).join(' · ').slice(0, 1024),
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
    const kind = (k: string) => (k === 'slots' ? '🎰' : '🃏');
    const slots = g.games.find((x) => x.kind === 'slots');
    const bj = g.games.find((x) => x.kind === 'blackjack');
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
  async spin(guildId: string | null, channelId: string | null, userId: string, amountInput: string): Promise<Reply> {
    const bet = this.stake(userId, amountInput);
    if (bet < MIN_BET) throw new CasinoError(`Slots need at least ${MIN_BET} points (the bet is split over 10 lines).`);
    const r = play(this.rng);
    // the pot grows by a share of every spin; a jackpot takes it and it starts again from the seed
    const stored = Number(this.repo.getKv('slots_pot'));
    const potBefore = (Number.isFinite(stored) && stored > 0 ? stored : POT_SEED) + bet * POT_SHARE;
    const jackpot = r.jackpot ? Math.floor(potBefore) : 0;
    const payout = Math.floor((r.pay * bet) / 10) + jackpot;
    const id = this.repo.casinoStart({
      kind: 'slots', guild_id: guildId, channel_id: channelId, user_id: userId, bet, payout,
      state: JSON.stringify({ grid: r.base.grid, base: r.base.pay, free: r.free.spins, freePay: r.free.pay, jackpot }),
    }, START_POINTS, this.now());
    if (id === null) throw new CasinoError("You don't have that many points.");
    this.repo.setKv('slots_pot', String(r.jackpot ? POT_SEED : potBefore));

    const fmt = (n: number) => n.toLocaleString('en-US');
    const pts = (lineBets: number) => Math.floor((lineBets * bet) / 10);
    const net = payout - bet;
    const freeLine = r.free.spins
      ? `🎁 **${r.base.scatters} ${SYM.SC.short}!** ${r.free.spins} free spins at ${FREE_MULT}×: won **${fmt(pts(r.free.pay))}**${r.free.bestPay ? ` (best spin ${fmt(pts(r.free.bestPay))})` : ''}`
      : '';
    const lines = [...r.base.wins].sort((a, b) => b.pay - a.pay).slice(0, 4).map((w) => `${w.key === 'recipe' ? '🔨' : '•'} ${lineName(w)} → ${fmt(pts(w.pay))}`);
    const twilightLine = r.base.twilight.length
      ? `🌗 **${SYM.TE.short}!** Reel${r.base.twilight.length > 1 ? 's' : ''} ${r.base.twilight.map((x) => x + 1).join(' & ')} turned wild, wins ×${r.base.mult}`
      : '';
    const more = r.base.wins.length > 4 ? ` · ${r.base.wins.length - 4} more line${r.base.wins.length - 4 === 1 ? '' : 's'}` : '';
    const headline =
      jackpot ? `💰 **JACKPOT! ${fmt(jackpot)} points!**`
      : r.free.spins ? '🎁 **FREE SPINS!**'
      : net >= bet * 9 ? `💥 **BIG WIN: ${fmt(payout)}**`
      : payout > bet ? `✅ Won **${fmt(payout)}**`
      : payout > 0 ? `↩️ Won **${fmt(payout)}**`
      : `❌ No win: −${fmt(bet)}`;
    const banner =
      jackpot ? { text: `JACKPOT · ${fmt(jackpot)}`, mood: 'jackpot' as const }
      : r.free.spins ? { text: `${r.free.spins} FREE SPINS`, mood: 'free' as const }
      : net >= bet * 9 ? { text: `BIG WIN · ${Math.round(payout / bet)}×`, mood: 'win' as const }
      : r.base.twilight.length ? { text: `TWILIGHT'S EDGE · ×${r.base.mult}`, mood: 'free' as const }
      : null;
    const png = await renderSlots(r.base, banner, this.assets).catch((e) => {
      this.log(`casino: slots image failed: ${(e as Error).message}`);
      return null;
    });
    return {
      embed: {
        title: '🎰 Slots',
        color: jackpot ? 0xf5c542 : r.free.spins ? 0xb28dff : payout > bet ? 0x3fb950 : payout > 0 ? 0x8b949e : 0xf85149,
        description: [
          `<@${userId}> bet **${fmt(bet)}**: ${headline}`,
          twilightLine,
          lines.length ? `${lines.join('\n')}${more}` : '',
          freeLine,
          jackpot || r.free.spins ? `Total won: **${fmt(payout)}**` : '',
          `-# ${fmt(this.balance(userId))} points left · jackpot pot ${fmt(this.pot())}`,
        ].filter(Boolean).join('\n'),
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
