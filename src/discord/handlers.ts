import {
  AttachmentBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type Interaction,
} from 'discord.js';
import { UserError, type Reply, type Service } from '../core/service.ts';
import { COLORS } from '../render/embed.ts';
import { PLATFORM_LABEL } from '../riot/regions.ts';
import { info, PRIVATE, runCommand, tag, type CommandName, type CommandRequest } from './actions.ts';
import type { CommandLogger } from './commandLog.ts';
import { LINK_PREFIX, onLinkComponent } from './linkComponents.ts';
import { onRecapComponent } from './recapComponents.ts';
import { membersOf } from './members.ts';
import { BET_PREFIX } from '../core/bets.ts';
import { parseMode } from '../core/inhouse.ts';
import { INHOUSE_PREFIX } from '../core/inhouseAdmin.ts';
import { config } from '../config.ts';
import { onBetComponent } from './betComponents.ts';
import { onCasinoComponent } from './casinoComponents.ts';
import { CASINO_PREFIX } from '../core/casino.ts';
import { GLOG_PREFIX, RECAP_PREFIX } from './recapPanel.ts';
import { BUILD_PREFIX } from '../render/buildEmbed.ts';
import { onBuildComponent } from './buildComponents.ts';

/**
 * Discord rejects an embed past its limits outright (field value 1024, description 4096,
 * title 256, field name 256), so the whole reply fails. Trim instead of failing.
 */
const cut = (s: string | undefined, n: number) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s);
export const fitEmbed = (e: Reply['embed']): Reply['embed'] => ({
  ...e,
  ...(e.title !== undefined ? { title: cut(e.title, 256) } : {}),
  ...(e.description !== undefined ? { description: cut(e.description, 4096) } : {}),
  ...(e.fields ? { fields: e.fields.slice(0, 25).map((f) => ({ ...f, name: cut(f.name, 256)!, value: cut(f.value, 1024)! })) } : {}),
});

export const payload = (r: Reply) => ({
  ...(r.content !== undefined ? { content: r.content } : {}),
  embeds: [fitEmbed(r.embed)],
  files: r.files.map((f) => new AttachmentBuilder(f.data, { name: f.name })),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw API component JSON
  ...(r.components ? { components: r.components as any[] } : {}),
});

/**
 * For editing a message. discord.js turns `files: []` into "remove every attachment", so an
 * edit without new files leaves the key out and the images on the message stay; new files (or
 * clearAttachments) replace them.
 */
export const editPayload = (r: Reply) => {
  const { files, ...rest } = payload(r);
  return r.files.length || r.clearAttachments ? { ...rest, files, attachments: [] } : rest;
};

export const errorEmbed = (e: unknown) => {
  const user = e instanceof UserError;
  return info(user ? 'Hmm' : 'Something went wrong', user ? (e as Error).message : 'Riot or Discord had a hiccup. Try again in a minute.', COLORS.loss);
};

function toRequest(i: ChatInputCommandInteraction): CommandRequest {
  const o = i.options;
  const sub = i.commandName === 'track' ? (o.getSubcommand() as CommandRequest['sub']) : undefined;
  return {
    name: i.commandName as CommandName,
    callerId: i.user.id,
    targetUserId: o.getUser('user')?.id,
    targetIsBot: o.getUser('user')?.bot ?? false,
    amount: i.commandName === 'pay' || i.commandName === 'coinflip' || i.commandName === 'roulette' ? o.getString('amount') ?? undefined : undefined,
    rouletteBet: i.commandName === 'roulette' ? o.getString('bet') ?? undefined : undefined,
    ...(i.commandName === 'coinflip' ? {
      targetUserId: o.getUser('player')?.id,
      targetIsBot: o.getUser('player')?.bot ?? false,
      coinOpen: o.getBoolean('open') ?? false,
      coinSide: (o.getString('side') ?? undefined) as 'heads' | 'tails' | undefined,
    } : {}),
    casinoView: i.commandName === 'casino' && o.getString('view') === 'stats' ? 'stats' : undefined,
    guildId: i.guildId,
    guildName: i.guild?.name,
    serverCount: i.client.guilds.cache.size,
    champion: i.commandName === 'champ' ? o.getString('champion') ?? undefined : undefined,
    riotIds: i.commandName === 'scout'
      ? [o.getString('riot_id'), o.getString('player_2'), o.getString('player_3'), o.getString('player_4'), o.getString('player_5')].filter((x): x is string => !!x)
      : undefined,
    // Discord enforces default_member_permissions (Manage Server) on /track itself; /casino is for
    // everyone, so its channel setting checks the member's permissions here.
    canManageGuild: i.commandName === 'casino' ? !!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild) : true,
    inChannelId: i.channelId,
    style: '/',
    region: o.getString('region') ?? undefined,
    riotId: o.getString('riot_id') ?? undefined,
    period: o.getString('period') === 'weekly' ? 'weekly' : o.getString('period') ? 'daily' : undefined,
    queue: o.getString('queue') ? Number(o.getString('queue')) : undefined,
    games: o.getInteger('games') ?? undefined,
    window: o.getString('window') === '24h' ? '24h' : o.getString('window') === 'today' ? 'today' : undefined,
    sub,
    account: sub === 'remove' || i.commandName === 'unlink' ? o.getString('account') ?? undefined : undefined,
    compare: i.commandName === 'graph' && o.getString('compare')
      ? o.getString('compare')!.replace(/(<@!?\d+>)/g, ',$1,').split(',').map((x) => x.trim()).filter(Boolean)
      : undefined,
    compareWithTarget: i.commandName === 'graph' ? true : undefined,
    days: i.commandName === 'graph' ? o.getInteger('days') ?? undefined : undefined,
    channelId: ['recap', 'log', 'bets', 'casino'].includes(i.commandName) ? o.getChannel('channel')?.id : undefined,
    off: ['recap', 'log', 'bets'].includes(i.commandName) ? o.getBoolean('off') ?? undefined
      : i.commandName === 'casino' && o.getBoolean('anywhere') ? true : undefined,
  };
}

export function createInteractionHandler(service: Service, log: (m: string) => void, cmdLog?: CommandLogger) {
  async function onAutocomplete(i: AutocompleteInteraction) {
    if (i.commandName === 'champ') {
      const q = i.options.getFocused().toLowerCase().replace(/[^a-z0-9]/g, '');
      const names = await service.championNames();
      return i.respond(names.filter((n) => n.toLowerCase().replace(/[^a-z0-9]/g, '').includes(q)).slice(0, 25).map((n) => ({ name: n, value: n })));
    }
    if (i.commandName === 'unlink') {
      const q = i.options.getFocused().toLowerCase();
      return i.respond(service.linkedAccounts(i.user.id)
        .filter((p) => tag(p).toLowerCase().includes(q))
        .slice(0, 25)
        .map((p) => ({ name: `${tag(p)} (${PLATFORM_LABEL[p.platform]})${p.is_main ? ' · main' : ''}`, value: p.puuid.slice(0, 100) })));
    }
    if (i.commandName !== 'track' || !i.guildId) return i.respond([]);
    const q = i.options.getFocused().toLowerCase();
    const choices = service.listPlayers(i.guildId)
      .map((r) => r.player)
      .filter((p) => tag(p).toLowerCase().includes(q))
      .slice(0, 25)
      .map((p) => ({ name: `${tag(p)} (${PLATFORM_LABEL[p.platform]})`, value: p.puuid.slice(0, 100) }));
    await i.respond(choices);
  }

  return async function handle(i: Interaction) {
    if (i.isAutocomplete()) {
      await onAutocomplete(i).catch((e) => log(`autocomplete failed: ${(e as Error).message}`));
      return;
    }
    if (i.isButton() && i.customId.startsWith(BUILD_PREFIX)) {
      await onBuildComponent(service, i, log, cmdLog);
      return;
    }
    if ((i.isButton() || i.isStringSelectMenu() || i.isModalSubmit()) && i.customId.startsWith(LINK_PREFIX)) {
      await onLinkComponent(service, i, log, cmdLog);
      return;
    }
    if ((i.isButton() || i.isChannelSelectMenu()) && (i.customId.startsWith(RECAP_PREFIX) || i.customId.startsWith(GLOG_PREFIX))) {
      await onRecapComponent(service, i, log, cmdLog);
      return;
    }
    if ((i.isButton() || i.isStringSelectMenu()) && i.customId.startsWith(INHOUSE_PREFIX)) {
      // 5v5: owner console only, like $admin
      if (!config.ownerId || i.user.id !== config.ownerId || i.channelId !== config.adminChannelId) {
        await i.reply({ content: 'Only the bot owner can run 5v5s.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      const [kind, a, b] = i.customId.slice(INHOUSE_PREFIX.length).split(':');
      const ih = service.inhouse;
      try {
        if (i.isStringSelectMenu() && kind === 'pool') {
          await i.update(editPayload(ih.setPoolFromMenu(Number(a), i.values)));
        } else if (i.isStringSelectMenu() && kind === 'fp') {
          await i.update(editPayload(ih.forcePanel(i.values[0])));
        } else if (i.isStringSelectMenu() && kind === 'fr') {
          await i.update(editPayload(ih.setForce(a!, i.values)));
        } else if (kind === 'fclear') {
          await i.update(editPayload(ih.clearForces()));
        } else if (kind === 'force') {
          // from the pool panel: the force panel as a new message
          await i.reply(payload(ih.forcePanel()));
        } else if (kind === 'balpool') {
          await i.update(editPayload(ih.toggleBalancePanel()));
        } else if (kind === 'clear') {
          ih.clear();
          await i.update(editPayload(ih.pool('Pool cleared.')));
        } else if (kind === 'new') {
          // from the pool panel or a finished game: teams in a new message
          await i.deferReply();
          await i.editReply(payload(await ih.generate(parseMode(a) ?? 'tryhard')));
        } else {
          await i.deferUpdate();
          const r = kind === 'win' ? await ih.setWinner(Number(a), b === 'red' ? 'red' : 'blue')
            : kind === 'bal' ? await ih.toggleBalance(Number(a))
            : kind === 'undo' ? await ih.undo(Number(a))
            : await ih.generate(parseMode(kind) ?? 'tryhard'); // reroll in place
          await i.editReply(editPayload(r));
        }
      } catch (e) {
        if (!(e instanceof UserError)) log(`5v5 ${i.customId} failed: ${(e as Error).stack}`);
        const r = { embeds: [errorEmbed(e)], flags: MessageFlags.Ephemeral } as const;
        if (i.deferred || i.replied) await i.followUp(r).catch(() => {});
        else await i.reply(r).catch(() => {});
      }
      return;
    }
    if ((i.isButton() || i.isModalSubmit()) && i.customId.startsWith(CASINO_PREFIX)) {
      await onCasinoComponent(service, i, log, cmdLog);
      return;
    }
    if ((i.isButton() || i.isModalSubmit() || i.isStringSelectMenu()) && i.customId.startsWith(BET_PREFIX)) {
      await onBetComponent(service, i, log, cmdLog);
      return;
    }
    if (!i.isChatInputCommand()) return;
    const req = toRequest(i);
    const started = Date.now();
    const audit = (ok: boolean, error?: string) =>
      cmdLog?.({
        text: i.toString(),
        name: i.commandName,
        style: '/',
        userId: i.user.id,
        userName: i.user.username,
        guildId: i.guildId,
        guildName: i.guild?.name,
        channelId: i.channelId,
        ok,
        error,
        ms: Date.now() - started,
      });
    try {
      // Defer first: Riot calls + rendering can exceed Discord's 3s reply window.
      await i.deferReply(PRIVATE.has(req.name) ? { flags: MessageFlags.Ephemeral } : {});
      if (req.name === 'ladder' && i.guild) req.members = await membersOf(i.guild, service.linkedUserIds());
      const reply = await runCommand(service, req);
      await i.editReply(payload(reply));
      // LP not in yet: edit this reply when it is (interaction tokens last 15 min).
      if (reply.watch) service.watchRecent(reply.watch, (r) => i.editReply({ ...payload(r), attachments: [] }), 14 * 60_000);
      audit(true);
    } catch (e) {
      audit(false, (e as Error).message);
      if (!(e instanceof UserError)) log(`/${i.commandName} failed: ${(e as Error).stack}`);
      try {
        if (i.deferred || i.replied) await i.editReply({ embeds: [errorEmbed(e)], files: [] });
        else await i.reply({ embeds: [errorEmbed(e)], flags: MessageFlags.Ephemeral });
      } catch {
        /* interaction expired */
      }
    }
  };
}
