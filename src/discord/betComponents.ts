import { MessageFlags, type ButtonInteraction, type ModalSubmitInteraction, type StringSelectMenuInteraction } from 'discord.js';
import { BET_PREFIX, BetError, decodeLegs, encodeLegs, fmtOdds } from '../core/bets.ts';
import type { Service } from '../core/service.ts';
import type { CommandLogger } from './commandLog.ts';
import { editPayload, payload } from './handlers.ts';

/**
 * Bet buttons on a round post: Win / Lose open a modal for the amount, My points answers privately.
 * Custom ids: bet:w:<round> / bet:l:<round> / bet:p:<round>, modal bet:m:<w|l>:<round>.
 * Props: menu bet:prop:<round> (value <market>:<side>), modal bet:pm:<round>:<market>:<side>.
 * Parlays: multi-select bet:parlay:<round>, modal bet:qm:<round>:<menu positions joined by '.'>.
 */
export function propModal(roundId: number, market: string, side: string, label: string, odds: number, balance: number) {
  return {
    title: 'Prop bet',
    custom_id: `${BET_PREFIX}pm:${roundId}:${market}:${side}`,
    components: [{
      type: 1,
      components: [{
        type: 4, custom_id: 'amount', style: 1, required: true, max_length: 12,
        label: `Points (you have ${balance.toLocaleString('en-US')})`.slice(0, 45),
        placeholder: `${label} · pays ${fmtOdds(odds)}`.slice(0, 100),
        value: String(Math.min(100, Math.max(1, balance))),
      }],
    }],
  };
}
export function parlayModal(roundId: number, legs: string, labels: string[], odds: number, balance: number) {
  return {
    title: `Parlay · ${labels.length} picks · ${fmtOdds(odds)}`.slice(0, 45),
    custom_id: `${BET_PREFIX}qm:${roundId}:${legs}`,
    components: [{
      type: 1,
      components: [{
        type: 4, custom_id: 'amount', style: 1, required: true, max_length: 12,
        label: `Points (you have ${balance.toLocaleString('en-US')})`.slice(0, 45),
        placeholder: labels.join(' + ').slice(0, 100),
        value: String(Math.min(100, Math.max(1, balance))),
      }],
    }],
  };
}
export function betModal(side: 'w' | 'l', roundId: number, balance: number) {
  return {
    title: side === 'w' ? 'Bet on a win' : 'Bet on a loss',
    custom_id: `${BET_PREFIX}m:${side}:${roundId}`,
    components: [{
      type: 1,
      components: [{
        type: 4, custom_id: 'amount', style: 1, required: true, max_length: 12,
        label: `Points (you have ${balance.toLocaleString('en-US')})`,
        placeholder: '100, 50k, 2.5m, half or all',
        value: String(Math.min(100, Math.max(1, balance))),
      }],
    }],
  };
}

export async function onBetComponent(service: Service, i: ButtonInteraction | ModalSubmitInteraction | StringSelectMenuInteraction, log: (m: string) => void, cmdLog?: CommandLogger) {
  const parts = i.customId.slice(BET_PREFIX.length).split(':');
  const guildId = i.guildId;
  const started = Date.now();
  const audit = (text: string, ok = true, error?: string) => cmdLog?.({
    text, name: 'bet', style: 'panel', userId: i.user.id, userName: i.user.username,
    guildId, guildName: i.guild?.name, channelId: i.channelId, ok, error, ms: Date.now() - started,
  });
  if (!guildId) return;
  try {
    if (i.isStringSelectMenu() && parts[0] === 'parlay') {
      // bet:parlay:<round>, values <market>:<side> (2–5) → checked, then the amount box
      const id = Number(parts[1]);
      const info = service.bets.parlayInfo(id, i.values);
      await i.showModal(parlayModal(id, encodeLegs(service.bets.roundMarkets(id), i.values), info.labels, info.odds, service.bets.balance(guildId, i.user.id)));
      return;
    }
    if (i.isStringSelectMenu()) {
      // bet:prop:<round>, value <market>:<side> → amount box
      const id = Number(parts[1]);
      const [market, side] = (i.values[0] ?? '').split(':');
      const info = service.bets.propInfo(id, market!, side!);
      await i.showModal(propModal(id, market!, side!, info.label, info.odds, service.bets.balance(guildId, i.user.id)));
      return;
    }
    if (i.isButton()) {
      const [kind, id] = parts;
      if (kind === 'p') {
        await i.reply({ ...payload(service.bets.pointsReply(guildId, i.user.id)), flags: MessageFlags.Ephemeral });
        return;
      }
      if (kind === 'w' || kind === 'l') {
        await i.showModal(betModal(kind, Number(id), service.bets.balance(guildId, i.user.id)));
      }
      return;
    }
    if (parts[0] === 'qm') {
      // modal: bet:qm:<round>:<menu positions, "0.3.7">
      const id = parts[1];
      const legs = decodeLegs(service.bets.roundMarkets(Number(id)), parts[2] ?? '');
      const amount = i.fields.getTextInputValue('amount');
      const r = service.bets.placeParlay(Number(id), i.user.id, legs, amount);
      if (i.isFromMessage()) await i.update(editPayload(r.reply));
      else await i.deferUpdate();
      await i.followUp({ content: r.note, flags: MessageFlags.Ephemeral });
      audit(`parlay ${legs} ${amount} on round ${id}`);
      return;
    }
    if (parts[0] === 'pm') {
      // modal: bet:pm:<round>:<market>:<side>
      const [, id, market, side] = parts;
      const amount = i.fields.getTextInputValue('amount');
      const r = service.bets.placeProp(Number(id), i.user.id, market!, side!, amount);
      if (i.isFromMessage()) await i.update(editPayload(r.reply));
      else await i.deferUpdate();
      await i.followUp({ content: r.note, flags: MessageFlags.Ephemeral });
      audit(`prop ${market} ${side} ${amount} on round ${id}`);
      return;
    }
    // modal: bet:m:<w|l>:<round>
    const [, side, id] = parts;
    const amount = i.fields.getTextInputValue('amount');
    const r = service.bets.place(Number(id), i.user.id, side === 'w' ? 'win' : 'loss', amount);
    if (i.isFromMessage()) await i.update(editPayload(r.reply)); // keeps the draft image
    else await i.deferUpdate();
    await i.followUp({ content: r.note, flags: MessageFlags.Ephemeral });
    audit(`bet ${side === 'w' ? 'win' : 'loss'} ${amount} on round ${id}`);
  } catch (e) {
    const msg = e instanceof BetError ? e.message : 'Something went wrong placing that bet.';
    if (!(e instanceof BetError)) log(`bet failed: ${(e as Error).stack}`);
    audit(i.customId, false, (e as Error).message);
    const r = { content: msg, flags: MessageFlags.Ephemeral } as const;
    if (i.replied || i.deferred) await i.followUp(r).catch(() => {});
    else await i.reply(r).catch(() => {});
  }
}
