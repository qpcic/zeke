import { MessageFlags, type ButtonInteraction, type ModalSubmitInteraction } from 'discord.js';
import { CASINO_PREFIX, CasinoError } from '../core/casino.ts';
import type { Service } from '../core/service.ts';
import type { CommandLogger } from './commandLog.ts';
import { editPayload, payload } from './handlers.ts';

/** The bet box for a game picked in the lobby. */
export function casinoModal(game: 'bj' | 'sl', balance: number, opts: { customId?: string; value?: number } = {}) {
  return {
    title: game === 'bj' ? '🃏 Blackjack' : '🎰 Slots',
    custom_id: opts.customId ?? `${CASINO_PREFIX}m${game}`,
    components: [{
      type: 1,
      components: [{
        type: 4, custom_id: 'amount', style: 1, required: true, max_length: 12,
        label: `Bet (you have ${balance.toLocaleString('en-US')})`.slice(0, 45),
        placeholder: '100, 50k, 2.5m, half or all',
        value: String(opts.value ?? Math.min(100, Math.max(1, balance))),
      }],
    }],
  };
}

/** The coinflip bet box: amount and heads or tails. */
export function coinflipModal(balance: number) {
  return {
    title: '🪙 Coinflip',
    custom_id: `${CASINO_PREFIX}mcf`,
    components: [
      {
        type: 1,
        components: [{
          type: 4, custom_id: 'amount', style: 1, required: true, max_length: 12,
          label: `Bet (you have ${balance.toLocaleString('en-US')})`.slice(0, 45),
          placeholder: '100, 50k, 2.5m, half or all',
          value: String(Math.min(100, Math.max(1, balance))),
        }],
      },
      {
        type: 1,
        components: [{ type: 4, custom_id: 'side', style: 1, required: false, max_length: 5, label: 'Heads or tails?', placeholder: 'heads', value: 'heads' }],
      },
    ],
  };
}

/** The roulette bet box: amount and what to bet on. `customId` mrl = new message, mrc = change bet on the same one. */
export function rouletteModal(balance: number, opts: { customId?: string; value?: number; bet?: string } = {}) {
  return {
    title: '🎡 Roulette',
    custom_id: opts.customId ?? `${CASINO_PREFIX}mrl`,
    components: [
      {
        type: 1,
        components: [{
          type: 4, custom_id: 'amount', style: 1, required: true, max_length: 12,
          label: `Bet (you have ${balance.toLocaleString('en-US')})`.slice(0, 45),
          placeholder: '100, 50k, 2.5m, half or all',
          value: String(opts.value ?? Math.min(100, Math.max(1, balance))),
        }],
      },
      {
        type: 1,
        components: [{
          type: 4, custom_id: 'bet', style: 1, required: true, max_length: 10,
          label: 'On: 0–36, red, black, odd, even, low, high…',
          placeholder: 'red · 17 · odd · high · 2nd · col3',
          value: opts.bet ?? 'red',
        }],
      },
    ],
  };
}

export async function onCasinoComponent(service: Service, i: ButtonInteraction | ModalSubmitInteraction, log: (m: string) => void, cmdLog?: CommandLogger) {
  const parts = i.customId.slice(CASINO_PREFIX.length).split(':');
  const casino = service.casino;
  const started = Date.now();
  const audit = (text: string, ok = true, error?: string) => cmdLog?.({
    text, name: 'casino', style: 'panel', userId: i.user.id, userName: i.user.username,
    guildId: i.guildId, guildName: i.guild?.name, channelId: i.channelId, ok, error, ms: Date.now() - started,
  });
  try {
    const [kind, a, b] = parts;
    if (i.isModalSubmit()) {
      const amount = i.fields.getTextInputValue('amount');
      if (kind === 'mbj') {
        // the table is drawn first, so answer right away and fill the message in after
        await i.deferReply();
        const { id, reply } = await casino.bjStart(i.guildId, i.channelId, i.user.id, amount);
        const m = await i.editReply({ ...payload(reply), allowedMentions: { parse: [] } });
        casino.setMessage(id, i.channelId, m.id);
        audit(`blackjack ${amount}`);
      } else if (kind === 'mcf') {
        const side = /^t/i.test(i.fields.getTextInputValue('side') ?? '') ? 'tails' : 'heads';
        await i.deferReply();
        const r = await casino.coinflipSolo(i.guildId, i.channelId, i.user.id, amount, side);
        await i.editReply({ ...payload(r), allowedMentions: { parse: [] } });
        audit(`coinflip ${amount} ${side}`);
      } else if (kind === 'mrl') {
        const bet = i.fields.getTextInputValue('bet');
        await i.deferReply();
        const r = await casino.roulette(i.guildId, i.channelId, i.user.id, amount, bet);
        await i.editReply({ ...payload(r), allowedMentions: { parse: [] } });
        audit(`roulette ${amount} ${bet}`);
      } else if (kind === 'mrc' && i.isFromMessage()) {
        // "Change bet" on a roulette result: spin with the new amount / bet on the same message
        const bet = i.fields.getTextInputValue('bet');
        await i.deferUpdate();
        await i.editReply(editPayload(await casino.roulette(i.guildId, i.channelId, i.user.id, amount, bet)));
        audit(`roulette change ${amount} ${bet}`);
      } else if (kind === 'msu' && i.isFromMessage()) {
        // "Change bet" on a slots result: spin at the new amount on the same message
        await i.deferUpdate();
        await i.editReply(editPayload(await casino.spin(i.guildId, i.channelId, i.user.id, amount)));
        audit(`slots change bet ${amount}`);
      } else if (kind === 'msl') {
        await i.deferReply();
        const r = await casino.spin(i.guildId, i.channelId, i.user.id, amount);
        await i.editReply({ ...payload(r), allowedMentions: { parse: [] } });
        audit(`slots ${amount}`);
      }
      return;
    }
    // buttons
    if (kind === 'bj' || kind === 'sl') {
      await i.showModal(casinoModal(kind, casino.balance(i.user.id)));
      return;
    }
    if (kind === 'cf') {
      await i.showModal(coinflipModal(casino.balance(i.user.id)));
      return;
    }
    if (kind === 'rl') {
      await i.showModal(rouletteModal(casino.balance(i.user.id)));
      return;
    }
    if (kind === 'rla') {
      // roulette again (same or red / black) at the same amount, on the same message; only that player
      if (a !== i.user.id) throw new CasinoError('Spin your own with `$roulette` or the casino panel.');
      const bet = parts[3] ?? 'red';
      await i.deferUpdate();
      await i.editReply(editPayload(await casino.roulette(i.guildId, i.channelId, i.user.id, b!, bet)));
      audit(`roulette again ${b} ${bet}`);
      return;
    }
    if (kind === 'rlc') {
      if (a !== i.user.id) throw new CasinoError('Spin your own with `$roulette` or the casino panel.');
      const balance = casino.balance(i.user.id);
      await i.showModal(rouletteModal(balance, { customId: `${CASINO_PREFIX}mrc`, value: Number(b) > 0 ? Math.max(1, Math.min(Number(b), balance)) : undefined, bet: parts[3] }));
      return;
    }
    if (kind === 'cfh' || kind === 'cft') {
      // flip again (heads / tails) at the same bet, on the same message; only that player
      if (a !== i.user.id) throw new CasinoError('Flip your own with `$coinflip` or the casino panel.');
      await i.deferUpdate();
      await i.editReply(editPayload(await casino.coinflipSolo(i.guildId, i.channelId, i.user.id, b!, kind === 'cfh' ? 'heads' : 'tails')));
      audit(`coinflip again ${b}`);
      return;
    }
    if (kind === 'cfa' || kind === 'cfx') {
      // accept, or decline / cancel, a coinflip duel
      await i.deferUpdate();
      const r = kind === 'cfa' ? await casino.coinflipAccept(Number(a), i.user.id) : await casino.coinflipCancel(Number(a), i.user.id);
      await i.editReply({ ...editPayload(r), allowedMentions: { parse: [] } });
      audit(`coinflip ${kind === 'cfa' ? 'accept' : 'cancel'} ${a}`);
      return;
    }
    if (kind === 'chg') {
      // only the player whose result it is; the box starts at their last bet
      if (a !== i.user.id) throw new CasinoError('Open your own game with `$casino`.');
      const balance = casino.balance(i.user.id);
      await i.showModal(casinoModal('sl', balance, { customId: `${CASINO_PREFIX}msu`, value: Number(b) > 0 ? Math.max(1, Math.min(Number(b), balance)) : undefined }));
      return;
    }
    if (kind === 'stats') {
      await i.reply({ ...payload(casino.statsReply()), flags: MessageFlags.Ephemeral });
      return;
    }
    if (kind === 'bal') {
      await i.reply({ ...payload(service.bets.pointsReply(i.guildId ?? '', i.user.id)), flags: MessageFlags.Ephemeral });
      return;
    }
    if (kind === 'rt') {
      // Reaper's Toll: Reap (top row) or Sow (bottom row)
      await i.deferUpdate();
      await i.editReply(editPayload(await casino.reaperPick(Number(a), i.user.id, b === 't' ? 0 : 2)));
      audit(`slots reaper ${b === 't' ? 'reap' : 'sow'}`);
      return;
    }
    if (kind === 'h' || kind === 's' || kind === 'd' || kind === 'p') {
      await i.deferUpdate();
      await i.editReply(editPayload(await casino.bjAction(Number(a), i.user.id, kind)));
      return;
    }
    if (kind === 'bja' || kind === 'sla') {
      // same bet again, on the same message; only the player who played it
      if (a !== i.user.id) throw new CasinoError('Open your own game with `$casino`.');
      if (kind === 'bja') {
        await i.deferUpdate();
        const { id, reply } = await casino.bjStart(i.guildId, i.channelId, i.user.id, b!);
        await i.editReply(editPayload(reply));
        casino.setMessage(id, i.channelId, i.message.id);
        audit(`blackjack again ${b}`);
      } else {
        await i.deferUpdate();
        await i.editReply(editPayload(await casino.spin(i.guildId, i.channelId, i.user.id, b!)));
        audit(`slots again ${b}`);
      }
    }
  } catch (e) {
    const msg = e instanceof CasinoError ? e.message : 'Something went wrong at the casino.';
    if (!(e instanceof CasinoError)) log(`casino failed: ${(e as Error).stack}`);
    audit(i.customId, false, (e as Error).message);
    const r = { content: msg, flags: MessageFlags.Ephemeral } as const;
    // a new game (bet box) answered with "thinking…" first: take that placeholder down again
    if (i.isModalSubmit() && i.deferred && (parts[0] === 'mbj' || parts[0] === 'msl' || parts[0] === 'mcf' || parts[0] === 'mrl')) await i.deleteReply().catch(() => {});
    if (i.replied || i.deferred) await i.followUp(r).catch(() => {});
    else await i.reply(r).catch(() => {});
  }
}
