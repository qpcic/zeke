import { formatRank } from '../core/rank.ts';
import { linkedStatus, linkPanel, unlinkedStatus } from './linkPanel.ts';
import { logPanel, recapPanel } from './recapPanel.ts';
import { FIVES, FLEX, queueName, UserError, type Reply, type Service } from '../core/service.ts';
import { BetError } from '../core/bets.ts';
import { CasinoError } from '../core/casino.ts';
import type { PlayerRow } from '../db/repo.ts';
import { COLORS, type Embed } from '../render/embed.ts';
import { PLATFORM_LABEL } from '../riot/regions.ts';
import type { LeagueEntryDto } from '../riot/types.ts';

/**
 * Transport-agnostic command logic. Slash commands and $prefix messages both
 * parse into a CommandRequest and render the returned Reply.
 */
export type CommandName = 'zeke' | 'ladder' | 'champ' | 'analyze' | 'peak' | 'duo' | 'rivals' | 'roles' | 'bets' | 'points' | 'pay' | 'casino' | 'coinflip' | 'roulette' | 'lotto' | 'bethistory' | 'betinfo' | 'mmr' | 'link' | 'unlink' | 'mode' | 'profile' | 'recent' | 'live' | 'recap' | 'log' | 'server' | 'graph' | 'daily' | 'weekly' | 'leaderboard' | 'track' | 'scout' | 'help';

export interface CommandRequest {
  name: CommandName;
  callerId: string;
  /** Discord user whose linked account to show (defaults to caller). */
  targetUserId?: string;
  /** /pay: the target is a bot */
  targetIsBot?: boolean;
  /** /casino view: the lobby (default) or everyone's stats */
  casinoView?: 'stats';
  /** /coinflip: heads or tails (solo), and a duel open to anyone */
  coinSide?: 'heads' | 'tails';
  coinOpen?: boolean;
  /** /roulette: what the bet is on ("red", "17", "2nd", "col3"…) */
  rouletteBet?: string;
  /** Channel the command was typed in (the casino channel check). */
  inChannelId?: string | null;
  /** /pay amount: "500", "50k", "2.5m", "half", "all" */
  amount?: string;
  guildId: string | null;
  canManageGuild: boolean;
  /** How the user invokes commands, for help/usage text: "/" or "$". */
  style: '/' | string;
  region?: string;
  riotId?: string;
  period?: 'daily' | 'weekly';
  queue?: number;
  games?: number;
  sub?: 'add' | 'remove' | 'list';
  /** /daily window: today (default) or past 24h */
  window?: 'today' | '24h';
  /** track remove: puuid (slash autocomplete) or "Name#TAG" (prefix). */
  account?: string;
  /** /recap: channel to post in, or turn it off */
  channelId?: string;
  off?: boolean;
  /** For /server's title. */
  guildName?: string;
  /** Servers the bot is in, for /zeke. */
  serverCount?: number;
  /** /scout: several players (first one is also in riotId) */
  riotIds?: string[];
  /** /champ: champion name as typed */
  champion?: string;
  /**
   * /graph LP race: players to overlay. Entries are "me", "<@id>", "Name#TAG" or part of a known
   * name. With compareWithTarget (slash), the usual target (you / user / riot_id) is added first.
   */
  compare?: string[];
  compareWithTarget?: boolean;
  /** /graph LP race window in days */
  days?: number;
  /** /ladder: server members with linked accounts (resolved by the Discord layer) */
  members?: { id: string; name: string }[];
}

/** Replies that should only be visible to the caller where the transport supports it. */
export const PRIVATE: ReadonlySet<CommandName> = new Set(['link', 'unlink', 'mode', 'help', 'recap', 'log', 'bets']);

const QUEUE_NAME: Record<string, string> = { RANKED_SOLO_5x5: 'Solo/Duo', RANKED_FLEX_SR: 'Flex', RANKED_PREMADE_5x5: 'Ranked 5s' };
export const tag = (p: PlayerRow) => `${p.game_name}#${p.tag_line}`;
export const info = (title: string, description: string, color: number = COLORS.info): Embed => ({ title, description, color });
const only = (embed: Embed): Reply => ({ embed, files: [] });

function ranksText(entries: LeagueEntryDto[]): string {
  const rs = entries
    .filter((e) => QUEUE_NAME[e.queueType])
    .map((e) => `${QUEUE_NAME[e.queueType]}: **${formatRank({ tier: e.tier, division: e.rank, lp: e.leaguePoints })}** (${e.wins}W ${e.losses}L)`);
  return rs.join('\n') || 'Unranked';
}

const REPO = 'https://github.com/qpcic/zeke';
export const LINKS = {
  support: 'https://discord.gg/Zf6zYWEJNK',
  github: REPO,
  terms: `${REPO}/blob/main/docs/terms-of-service.md`,
  privacy: `${REPO}/blob/main/docs/privacy-policy.md`,
};

/** /zeke: what the bot is, how to start, and the useful links. */
export function zekeEmbed(p: string, s: { players: number; linkedUsers: number; servers?: number }, env = process.env): Embed {
  const c = (x: string) => `\`${p}${x}\``;
  const clientId = env.DISCORD_CLIENT_ID;
  const invite = clientId ? `https://discord.com/oauth2/authorize?client_id=${clientId}` : null;
  const sha = env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7);
  return {
    title: 'Zeke',
    url: LINKS.github,
    color: COLORS.info,
    description:
      'League of Legends stats in Discord. Link your Riot account and Zeke records every ranked game with its LP, ' +
      'so you get scoreboards, recaps, LP graphs, live games, server leaderboards and Scout reports, all as images.',
    fields: [
      {
        name: '🚀 Get started',
        value: [
          `**1.** ${c('link')} your Riot account (alts too)`,
          `**2.** Play a ranked game`,
          `**3.** ${c('recent')} · ${c('daily')} · ${c('graph')} · ${c('live')} · ${c('profile')}`,
        ].join('\n'),
      },
      {
        name: '🏠 For servers',
        value: `${c('track add')} accounts, then ${c('leaderboard')}. Mods can set up ${c('recap')} (nightly leaderboards) and ${c('log')} (every game in a channel).`,
      },
      {
        name: '🔗 Links',
        value: [
          `[Support server](${LINKS.support})`,
          invite ? `[Add Zeke to a server](${invite})` : null,
          `[GitHub](${LINKS.github})`,
          `[Terms](${LINKS.terms})`,
          `[Privacy](${LINKS.privacy})`,
        ].filter(Boolean).join(' · '),
      },
    ],
    footer: {
      text: [
        `${s.players} player${s.players === 1 ? '' : 's'} tracked`,
        `${s.linkedUsers} linked user${s.linkedUsers === 1 ? '' : 's'}`,
        s.servers !== undefined ? `${s.servers} server${s.servers === 1 ? '' : 's'}` : null,
        sha ? `version ${sha}` : null,
        `${p}help for all commands`,
      ].filter(Boolean).join(' · '),
    },
  };
}

export function helpEmbed(p: string): Embed {
  const c = (s: string) => `\`${p}${s}\``;
  const slash = p === '/';
  // Prefix users get the short aliases; slash users see the plain names.
  const a = (...names: string[]) => (slash ? '' : ` · ${names.map((n) => `\`${p}${n}\``).join(' ')}`);
  return {
    title: 'Zeke commands',
    color: COLORS.info,
    description: [
      `Every command works as \`/name\` or \`$name\`.`,
      `With nothing after it, a command uses **your main account**. Add \`@user\` or \`Name#TAG\` to see someone else. Accounts Zeke already knows work with part of the name: \`${p}r kitten\`.`,
      `New here? ${c('zeke')} has a quick intro and links.`,
    ].join('\n'),
    fields: [
      {
        name: '🔗 Accounts',
        value: [
          `${c('link')} add, remove or pick your main account`,
          `${c('unlink [Name#TAG]')} remove a linked account`,
          `${c('mode solo|flex|5s')} your default queue`,
        ].join('\n'),
      },
      {
        name: '📊 Stats',
        value: [
          `${c('profile')} rank, ladder spot, top champions${a('p')}`,
          `${c('recent')} latest game, across all your accounts${a('rs')}`,
          `${c('live')} the game you're in right now: teams, ranks, runes, and a build vs the enemy team${a('lg')}`,
          `${c('daily [24h]')} today, or the past 24 hours${a('d')}`,
          `${c('weekly')} the past 7 days${a('w')}`,
          `${c('graph [games]')} LP graph${a('g')} · ${c('graph @a @b')} or ${c('graph kitten, mapet')} LP race on one chart`,
          `${c('champ [champion]')} your games on a champion (last 50 ranked)${a('c')}`,
          `${c('peak')} highest rank in each queue since tracking started`,
          `${c('duo @friend')} your record together · ${c('rivals @friend')} head-to-head`,
          `${c('roles')} winrate, KDA and best champs per position`,
          `${c('mmr [games]')} average rank of your recent lobbies: is your MMR above or below your rank?`,
          `${c('analyze @user')} last 50 Solo/Duo games: strengths, weaknesses, team and enemy comps${a('an')}`,
        ].join('\n'),
      },
      {
        name: '🛡️ Scout',
        value: `${c('scout Name#TAG [region]')} a premade's roles, best champs and bans${a('ban')}\n${c('scout A#1 B#2 C#3 [region]')} up to 5 players, each from their own games`,
      },
      {
        name: '🏆 Server',
        value: [
          `${c('leaderboard [daily|weekly]')} server LP leaderboard${a('lb')}`,
          `${c('ladder')} everyone in the server by current rank`,
          `${c('track add|remove|list')} accounts on the leaderboard (Manage Server)`,
          `${c('recap')} daily leaderboards every midnight, weekly on Mondays (Manage Server)`,
          `${c('log')} post every new game of the tracked accounts to a channel (Manage Server)`,
          `${c('bet')} how bets work · ${c('bets #channel')} turn them on (Manage Server) · ${c('points')} your balance · ${c('pay @user 500')} send points · ${c('casino')} blackjack, slots and roulette (${c('roulette 500 red')}; ${c('casino #channel')} locks it to one channel, Manage Server) · ${c('bethistory')} your bets`,
          `${c('server')} tracked accounts and this server's recap / game log channels`,
        ].join('\n'),
      },
      {
        name: '💡 Queues',
        value: `Put \`solo\`, \`flex\` or \`5s\` last, e.g. ${c('daily flex')}. Without one, your ${c('mode')} is used (Solo/Duo by default).`,
      },
    ],
    footer: { text: `Regions: ${Object.values(PLATFORM_LABEL).join(' · ')}` },
  };
}

export async function runCommand(service: Service, req: CommandRequest): Promise<Reply> {
  const p = req.style;
  let newNote = '';
  const target = async () => {
    if (req.riotId) {
      const r = await service.lookup(req.riotId, req.region, { callerId: req.callerId, guildId: req.guildId });
      if (r.isNew) newNote = `Started tracking **${tag(r.player)}**; their games are recorded from now on.`;
      return r.player;
    }
    const id = req.targetUserId ?? req.callerId;
    return service.linkedOrThrow(id, id === req.callerId, p);
  };
  /** First lookup of a new account: mention that tracking started (graphs/recaps fill from now). */
  const withNote = (r: Reply): Reply => {
    if (newNote) r.embed.description = [r.embed.description, `_${newNote}_`].filter(Boolean).join('\n');
    return r;
  };
  const needGuild = () => {
    if (!req.guildId) throw new UserError('This command only works in a server.');
    return req.guildId;
  };
  const need = (v: string | undefined, usage: string) => {
    if (!v) throw new UserError(`Usage: \`${p}${usage}\``);
    return v;
  };

  // Explicit queue, else the caller's /mode, else Solo/Duo. Ranked 5s is resolved per command (needs a player).
  const queue = service.queueFor(req.callerId, req.queue);

  switch (req.name) {
    case 'mode': {
      if (req.queue === undefined) {
        return only(info(`Default mode: ${queueName(queue)}`, `Stats commands use **${queueName(queue)}** unless you add a queue.\nChange it with \`${p}mode solo\`, \`${p}mode flex\` or \`${p}mode 5s\`.`));
      }
      service.setDefaultQueue(req.callerId, req.queue);
      return only(info(`Default mode set to ${queueName(req.queue)}`, `\`${p}daily\`, \`${p}weekly\`, \`${p}graph\` and \`${p}leaderboard\` now use **${queueName(req.queue)}** when you don't name a queue (\`${p}recent\` always shows the latest ranked game). Add \`${req.queue === FLEX || req.queue === FIVES ? 'solo' : 'flex'}\` at the end to override once.`, COLORS.win));
    }

    case 'help':
      return only(helpEmbed(p));

    case 'zeke':
      return only(zekeEmbed(p, { ...service.stats(), servers: req.serverCount }));

    case 'link': {
      // No Riot ID: just the panel (accounts + Add / Remove / Set main buttons).
      if (!req.riotId) return linkPanel(service, req.callerId, p);
      const r = await service.linkUser(req.callerId, req.region, req.riotId);
      return linkPanel(service, req.callerId, p, { status: linkedStatus(r) });
    }

    case 'unlink': {
      // Several accounts and none named: open the panel's remove picker.
      if (!req.account && service.linkedAccounts(req.callerId).length > 1) return linkPanel(service, req.callerId, p, { mode: 'remove' });
      const r = service.unlinkUser(req.callerId, req.account);
      return linkPanel(service, req.callerId, p, { status: unlinkedStatus(r) });
    }

    case 'profile':
      return withNote(await service.profile(await target()));

    case 'mmr':
      return withNote(await service.mmr(await target(), req.queue, req.games));

    case 'roles':
      // like /champ: all ranked queues unless one is named
      return withNote(await service.roles(await target(), req.queue));

    case 'duo':
    case 'rivals': {
      // you (all linked accounts) vs an @user (all theirs) or one Riot ID
      const mine = service.linkedAllOrThrow(req.callerId, true, p);
      if (!req.targetUserId && !req.riotId) throw new UserError(`Usage: \`${p}${req.name} @friend\` or \`${p}${req.name} Name#TAG\``);
      const theirs = req.targetUserId ? service.linkedAllOrThrow(req.targetUserId, false, p) : [await target()];
      const nm = (ps: { game_name: string }[]) => ps[0]!.game_name;
      return req.name === 'duo' ? service.duo(mine, theirs, nm(mine), nm(theirs)) : service.rivals(mine, theirs, nm(mine), nm(theirs));
    }

    case 'peak':
      return service.peak(await target());

    case 'ladder':
      return service.ladder(needGuild(), req.members ?? [], queue);

    case 'analyze':
      // Solo/Duo unless a queue is named (not the /mode default: the analysis is about solo queue)
      return withNote(await service.analyze(await target(), req.queue));

    case 'champ':
      // Queue only if one was named: by default all ranked queues count.
      return withNote(await service.champ(await target(), req.champion, req.queue));

    case 'recap': {
      const g = needGuild();
      if (!req.canManageGuild) throw new UserError('You need the **Manage Server** permission to set up the daily recap.');
      if (req.off) {
        service.setRecapChannel(g, null);
        return recapPanel(service, g, { status: 'Daily recap turned off.' });
      }
      if (req.channelId) {
        service.setRecapChannel(g, req.channelId);
        return recapPanel(service, g, { status: `Daily recap will be posted in <#${req.channelId}>.` });
      }
      return recapPanel(service, g);
    }

    case 'log': {
      const g = needGuild();
      if (!req.canManageGuild) throw new UserError('You need the **Manage Server** permission to set up the game log.');
      if (req.off) {
        service.setLogChannel(g, null);
        return logPanel(service, g, { status: 'Game log turned off.' });
      }
      if (req.channelId) {
        service.setLogChannel(g, req.channelId);
        return logPanel(service, g, { status: `New games will be logged in <#${req.channelId}>.` });
      }
      return logPanel(service, g);
    }

    case 'bets': {
      const g = needGuild();
      const cur = service.betChannel(g);
      const c = (x: string) => `\`${p}${x}\``;
      if (!req.channelId && !req.off) {
        return only(info('🎲 Bets', cur
          ? `Bets are posted in <#${cur}> when a tracked player starts a ranked game.\nChange it with ${c('bets #channel')} or turn it off with ${c('bets off')}.`
          : `Bets are off. Turn them on with ${c('bets #channel')}: when a tracked player starts a ranked game, Zeke posts it there and people bet points (not real) on Win or Lose.`));
      }
      if (!req.canManageGuild) throw new UserError('You need the **Manage Server** permission to set up bets.');
      if (req.off) {
        service.setBetChannel(g, null);
        return only(info('🎲 Bets', 'Bets turned off. Open rounds still pay out.'));
      }
      service.setBetChannel(g, req.channelId!);
      return only(info('🎲 Bets', `Bets will be posted in <#${req.channelId}> when a tracked player starts a ranked game. Everyone starts with 1000 points; a win pays 2x.`));
    }

    case 'casino': {
      if (req.casinoView === 'stats') return service.casino.statsReply(p);
      const g = needGuild();
      // set / clear the casino channel (Manage Server)
      if (req.channelId || req.off) {
        if (!req.canManageGuild) throw new UserError('You need the **Manage Server** permission to pick the casino channel.');
        service.setCasinoChannel(g, req.off ? null : req.channelId!);
        const undo = p === '/' ? '/casino anywhere:True' : `${p}casino anywhere`;
        return only(info(
          req.off ? 'Casino open everywhere' : 'Casino channel set',
          req.off ? `Blackjack and slots now work in any channel. Lock them to one with \`${p}casino #channel\`.`
            : `Blackjack and slots now only work in <#${req.channelId}>. Hands already being played elsewhere can still be finished. Undo with \`${undo}\`.`,
          COLORS.win));
      }
      const casinoCh = service.casinoChannel(g);
      if (casinoCh && req.inChannelId && req.inChannelId !== casinoCh) throw new UserError(`The casino is only open in <#${casinoCh}>.`);
      return service.casino.lobby(req.callerId, p, req.guildId);
    }
    case 'lotto':
      return service.lottoReply(needGuild());
    case 'coinflip': {
      // solo (no player), a duel (a player) or open to anyone
      const g = needGuild();
      const casinoCh = service.casinoChannel(g);
      if (casinoCh && req.inChannelId && req.inChannelId !== casinoCh) throw new UserError(`The casino is only open in <#${casinoCh}>.`);
      if (!req.amount) throw new UserError(`Usage: \`${p}coinflip <amount> [heads|tails]\`, \`${p}coinflip @player <amount>\` or \`${p}coinflip open <amount>\``);
      try {
        if (req.targetUserId || req.coinOpen) {
          return service.casino.coinflipChallenge(g, req.inChannelId ?? null, req.callerId, req.amount, req.targetUserId ?? null, req.targetIsBot);
        }
        return await service.casino.coinflipSolo(g, req.inChannelId ?? null, req.callerId, req.amount, req.coinSide ?? 'heads');
      } catch (e) {
        if (e instanceof CasinoError) throw new UserError(e.message);
        throw e;
      }
    }
    case 'roulette': {
      const g = needGuild();
      const casinoCh = service.casinoChannel(g);
      if (casinoCh && req.inChannelId && req.inChannelId !== casinoCh) throw new UserError(`The casino is only open in <#${casinoCh}>.`);
      if (!req.amount || !req.rouletteBet) throw new UserError(`Usage: \`${p}roulette <amount> <bet>\`, e.g. \`${p}roulette 500 red\`. Bets: a number 0–36, red/black, odd/even, low/high, 1st/2nd/3rd (dozens), col1/col2/col3.`);
      try {
        return await service.casino.roulette(g, req.inChannelId ?? null, req.callerId, req.amount, req.rouletteBet);
      } catch (e) {
        if (e instanceof CasinoError) throw new UserError(e.message);
        throw e;
      }
    }
    case 'pay':
      try {
        return service.bets.pay(needGuild(), req.callerId, req.targetUserId, req.amount, req.targetIsBot, p);
      } catch (e) {
        if (e instanceof BetError) throw new UserError(e.message);
        throw e;
      }
    case 'points':
      return service.bets.pointsReply(needGuild(), req.callerId, req.targetUserId ?? req.callerId);

    case 'betinfo':
      return service.bets.infoReply(req.guildId, req.callerId, req.guildId ? service.betChannel(req.guildId) : null, p);

    case 'bethistory':
      return service.bets.historyReply(needGuild(), req.callerId, req.targetUserId ?? req.callerId);

    case 'server':
      return service.serverInfo(needGuild(), req.guildName);

    case 'live':
      // A Discord user (self or @mention): whichever linked account is in a game, main first.
      if (!req.riotId) {
        const id = req.targetUserId ?? req.callerId;
        return service.liveAcross(service.linkedAllOrThrow(id, id === req.callerId, p));
      }
      return service.live(await target());

    case 'recent':
      // A Discord user (self or @mention): newest game across all their linked accounts.
      if (!req.riotId) {
        const id = req.targetUserId ?? req.callerId;
        return service.recentAcross(service.linkedAllOrThrow(id, id === req.callerId, p), req.queue);
      }
      // No queue given: newest ranked game of any queue; /mode deliberately doesn't apply.
      return withNote(await service.recent(await target(), req.queue));

    case 'graph': {
      if (req.compare?.length) {
        const ctx = { callerId: req.callerId, guildId: req.guildId };
        const resolve = async (e: string) => {
          const m = /^<@!?(\d+)>$/.exec(e.trim());
          if (m || /^me$/i.test(e.trim())) {
            const id = m ? m[1]! : req.callerId;
            return service.linkedOrThrow(id, id === req.callerId, p);
          }
          return (await service.lookup(e, req.region, ctx)).player;
        };
        const players = [
          ...(req.compareWithTarget ? [await target()] : []),
          ...(await Promise.all(req.compare.map(resolve))),
        ];
        const days = Math.min(90, Math.max(1, req.days ?? 14));
        return service.graphCompare(players, await service.resolveQueue(queue, players[0]), days);
      }
      const pl = await target();
      try {
        return withNote(await service.graph(pl, await service.resolveQueue(queue, pl), Math.min(200, Math.max(5, req.games ?? 50))));
      } catch (e) {
        if (newNote && e instanceof UserError) throw new UserError(`${newNote} The graph fills up as they play.`);
        throw e;
      }
    }

    case 'daily':
    case 'weekly':
    {
      const pl = await target();
      return withNote(await service.personalRecap(pl, req.name, await service.resolveQueue(queue, pl), req.window ?? 'today'));
    }

    case 'scout': {
      // One player: their usual team. Several (comma-separated / player_2..5): each one individually.
      const raw = req.riotIds?.length ? req.riotIds : [need(req.riotId, 'scout <Name#TAG>[, Name#TAG …] [region]')];
      // names without a tag: known accounts by part of the name ("$scout kitten")
      const known = (q: string) => {
        const pl = service.findKnown(q, { callerId: req.callerId, guildId: req.guildId, region: req.region });
        return `${pl.game_name}#${pl.tag_line}`;
      };
      let ids: string[];
      try {
        ids = raw.map((id) => (id.includes('#') ? id : known(id)));
      } catch (e) {
        // "$scout kitten mapet fram": no tags at all → one known name per word
        const words = raw.length === 1 && !raw[0]!.includes('#') ? raw[0]!.split(/[\s,]+/).filter(Boolean) : [];
        if (words.length < 2) throw e;
        ids = words.map(known);
      }
      return service.scoutMany(ids, req.region);
    }

    case 'leaderboard':
      return service.leaderboard(needGuild(), req.period ?? 'daily', await service.resolveQueue(queue));

    case 'track': {
      const guildId = needGuild();
      const sub = req.sub ?? 'list';
      if (sub !== 'list' && !req.canManageGuild) throw new UserError('You need the **Manage Server** permission to change tracked accounts.');
      if (sub === 'add') {
        const usage = 'track add <region> <Name#TAG>';
        const r = await service.addPlayer(guildId, need(req.region, usage), need(req.riotId, usage), req.callerId);
        const title = r.alreadyTracked ? `Already tracking ${tag(r.player)}` : `Now tracking ${tag(r.player)} · ${PLATFORM_LABEL[r.player.platform]}`;
        return only(info(title, ranksText(r.entries), r.alreadyTracked ? COLORS.info : COLORS.win));
      }
      if (sub === 'remove') {
        const acc = need(req.account, 'track remove <Name#TAG>');
        const pl = acc.includes('#') ? service.removePlayer(guildId, acc) : service.removeTracked(guildId, acc);
        return only(info('Removed from this server', `**${tag(pl)}** is off this server's leaderboard. Their history is kept and they're still tracked globally.`));
      }
      const rows = service.listPlayers(guildId);
      const body = rows.length
        ? rows.map((r) => `**${tag(r.player)}** · ${PLATFORM_LABEL[r.player.platform]} — ${r.ranks.filter((x) => QUEUE_NAME[x.queue]).map((x) => `${QUEUE_NAME[x.queue]}: ${x.rank}`).join(' · ') || 'Unranked'}`).join('\n')
        : `Nothing tracked yet. Use \`${p}track add\`.`;
      return only(info(`Tracked accounts (${rows.length})`, body.slice(0, 4000)));
    }
  }
}
