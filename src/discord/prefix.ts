import { amountValue } from '../core/bets.ts';
import { luckFor } from '../core/casino.ts';
import { parseRouletteBet, rouletteReturn, ROULETTE_RETURN } from '../core/roulette.ts';
import { cleanRiotText } from '../riot/riotId.ts';
import { AttachmentBuilder, PermissionFlagsBits, type Message } from 'discord.js';
import { UserError, type Reply, type Service } from '../core/service.ts';
import { runCommand, type CommandName, type CommandRequest } from './actions.ts';
import type { CommandLogger } from './commandLog.ts';
import { healthEmbed, parseStatsPeriod, statsEmbed } from './admin.ts';
import { parseMode } from '../core/inhouse.ts';
import { membersOf } from './members.ts';
import { parsePlatform, PLATFORM_LABEL, type Platform } from '../riot/regions.ts';
import { errorEmbed, payload } from './handlers.ts';
import { stageImport } from '../core/dbImport.ts';
import { config } from '../config.ts';
import { COLORS, type Embed } from '../render/embed.ts';
import { info } from './actions.ts';

/**
 * "$recent", "$graph flex 30 @friend", "$link EUW ferks kitten#retro", …
 * Only known command names trigger a reply, so "$50" or "$$$" in chat are ignored.
 */

const ALIASES: Record<string, CommandName> = {
  link: 'link', unlink: 'unlink', mode: 'mode', queue: 'mode',
  profile: 'profile', p: 'profile', pf: 'profile', me: 'profile',
  recent: 'recent', r: 'recent', rs: 'recent', last: 'recent',
  recap: 'recap', dailyrecap: 'recap',
  ladder: 'ladder', ranks: 'ladder', rankings: 'ladder',
  peak: 'peak', best: 'peak', highest: 'peak',
  duo: 'duo', together: 'duo',
  roles: 'roles', role: 'roles', positions: 'roles', pos: 'roles',
  mmr: 'mmr', lobby: 'mmr', lobbies: 'mmr', elo: 'mmr',
  rivals: 'rivals', rival: 'rivals', vs: 'rivals', h2h: 'rivals',
  champ: 'champ', c: 'champ', champion: 'champ',
  analyze: 'analyze', analyse: 'analyze', an: 'analyze', analysis: 'analyze', coach: 'analyze', review: 'analyze',
  log: 'log', gamelog: 'log',
  bets: 'bets', betting: 'bets',
  bet: 'betinfo', betinfo: 'betinfo', bethelp: 'betinfo',
  points: 'points', pts: 'points', bal: 'points', balance: 'points', wallet: 'points',
  lotto: 'lotto', lottery: 'lotto', lottos: 'lotto',
  coinflip: 'coinflip', cf: 'coinflip', flip: 'coinflip', coin: 'coinflip',
  roulette: 'roulette', rl: 'roulette', rou: 'roulette', wheel: 'roulette', spinwheel: 'roulette',
  casino: 'casino', gamble: 'casino', blackjack: 'casino', bj: 'casino', slots: 'casino', slot: 'casino',
  pay: 'pay', send: 'pay', tip: 'pay', transfer: 'pay',
  bethistory: 'bethistory', bh: 'bethistory', mybets: 'bethistory', betlog: 'bethistory',
  server: 'server', serverinfo: 'server', settings: 'server',
  live: 'live', lg: 'live', ingame: 'live', spectate: 'live', game: 'live',
  graph: 'graph', g: 'graph',
  daily: 'daily', d: 'daily', today: 'daily',
  weekly: 'weekly', w: 'weekly', week: 'weekly',
  leaderboard: 'leaderboard', lb: 'leaderboard', top: 'leaderboard',
  track: 'track',
  scout: 'scout', banfor: 'scout', ban: 'scout', bans: 'scout',
  help: 'help', commands: 'help',
  zeke: 'zeke', about: 'zeke', info: 'zeke', invite: 'zeke',
};

const QUEUE_WORDS: Record<string, number> = {
  solo: 420, soloq: 420, solo_duo: 420, soloduo: 420, duo: 420, sd: 420,
  flex: 440,
  // Ranked 5s: resolved to the real queue id by the service (FIVES pseudo id)
  '5s': 5, fives: 5, '5v5': 5, r5: 5, r5s: 5, premade: 5,
};
const WINDOW_24H = new Set(['24h', '24', 'last24', 'last24h', 'rolling', 'past24h']);
const KEYWORDS = new Set([...Object.keys(QUEUE_WORDS), ...WINDOW_24H, 'daily', 'weekly', 'week', 'w', 'today']);
// Region words don't end a name: the region is always the last word, so "eune čokl#woof" is one name.
const isKeyword = (w: string) => KEYWORDS.has(w.toLowerCase()) || /^\d+$/.test(w);

/**
 * Pull "Name With Spaces#TAG" out of free-form args: the token with '#' plus the
 * non-keyword tokens directly before it. Returns the riot id and remaining words.
 */
/** Champion names written as two words ("lee sin"), normalised; everything else is one word. */
const MULTI_WORD_CHAMPS = new Set(['leesin', 'missfortune', 'twistedfate', 'jarvaniv', 'masteryi', 'aurelionsol', 'tahmkench', 'xinzhao', 'drmundo', 'nunuwillump', 'renataglasc', 'kogmaw', 'reksai', 'chogath', 'kaisa', 'khazix', 'velkoz', 'belveth', 'ksante']);

/**
 * Several Riot IDs in one line: each token containing "#" ends an ID, the words before it
 * (since the previous ID) are the rest of its name, so names may start with "eune" etc.
 * The region is only ever the last word. Commas are optional separators.
 */
export function parseRiotIdList(words: string[]): { riotIds: string[]; region?: string; rest: string[] } {
  const tokens = words.join(' ').replace(/,/g, ' ').split(/\s+/).filter(Boolean);
  let region: string | undefined;
  const riotIds: string[] = [];
  let buf: string[] = [];
  for (const t of tokens) {
    if (t.includes('#')) {
      riotIds.push([...buf, t].join(' '));
      buf = [];
    } else buf.push(t);
  }
  // leftovers after the last ID: a region (if one), anything else is unparsed
  const rest: string[] = [];
  for (const t of buf) {
    if (!region && parsePlatform(t)) region = t;
    else rest.push(t);
  }
  return { riotIds, region, rest };
}

export function extractRiotId(words: string[]): { riotId?: string; rest: string[] } {
  const k = words.findIndex((w) => w.includes('#'));
  if (k < 0) return { rest: words };
  let start = k;
  while (start > 0 && !isKeyword(words[start - 1]!)) start--;
  return { riotId: words.slice(start, k + 1).join(' '), rest: [...words.slice(0, start), ...words.slice(k + 1)] };
}

/** Exported for tests: turn message text into a request (without Discord objects). */
export function parsePrefix(
  content: string,
  prefix: string,
  ctx: { callerId: string; guildId: string | null; canManageGuild: boolean; mentionedUserId?: string; mentionedUserIds?: string[]; mentionedChannelId?: string },
): CommandRequest | null {
  if (!prefix || !content.startsWith(prefix)) return null;
  // drop user mentions from the argument text; they arrive via ctx.mentionedUserId
  // and clean pasted Riot IDs (invisible marks, "Name #TAG")
  const body = cleanRiotText(content.slice(prefix.length).replace(/<@!?\d+>/g, ' ')).trim();
  const [head = '', ...rest] = body.split(/\s+/);
  const name = ALIASES[head.toLowerCase()];
  if (!name) return null;

  const req: CommandRequest = {
    name,
    callerId: ctx.callerId,
    targetUserId: ctx.mentionedUserId,
    guildId: ctx.guildId,
    canManageGuild: ctx.canManageGuild,
    style: prefix,
  };
  let words = rest.filter(Boolean);

  // "$casino stats" (also "$casino jackpot", "$casino top")
  // "$casino #channel" locks it to a channel, "$casino anywhere" undoes that (Manage Server)
  // "$coinflip 500 tails", "$coinflip @player 500", "$coinflip open 500"
  if (name === 'coinflip') {
    req.targetUserId = /<@!?(\d+)>/.exec(content)?.[1];
    for (const w of words) {
      if (/^(heads?|h)$/i.test(w)) req.coinSide = 'heads';
      else if (/^(tails?|t)$/i.test(w)) req.coinSide = 'tails';
      else if (/^(open|anyone|everyone)$/i.test(w)) req.coinOpen = true;
      else if (!req.amount) req.amount = w; // "500", "50k", "2.5m", "all", "half"
    }
    return req;
  }

  // "$roulette 500 red", "$roulette red 500", "$roulette 1k 17" (the first word is the amount unless it's a bet word)
  if (name === 'roulette') {
    const [x, y] = words;
    if (x && y && parseRouletteBet(x) && !/^\d/.test(x)) { req.rouletteBet = x; req.amount = y; }
    else { req.amount = x; req.rouletteBet = words.slice(1).join(''); }
    return req;
  }

  if (name === 'casino') {
    if (/^(stats?|jackpots?|jp|top|leaderboard|lb)$/i.test(words[0] ?? '')) req.casinoView = 'stats';
    const ch = ctx.mentionedChannelId ?? /^<#(\d+)>$/.exec(words[0] ?? '')?.[1];
    if (ch) req.channelId = ch;
    else if (/^(anywhere|everywhere|all|unlock|off)$/i.test(words[0] ?? '')) req.off = true;
    return req;
  }

  // "$pay @user 500": the first mention typed in the message (not a reply's author), then the amount
  if (name === 'pay') {
    req.targetUserId = /<@!?(\d+)>/.exec(content)?.[1];
    req.amount = words[0];
    return req;
  }

  // Queue is always the LAST argument ("$daily @friend flex", "$lb week flex"); default Solo/Duo.
  if (name === 'recent' || name === 'graph' || name === 'daily' || name === 'weekly' || name === 'leaderboard' || name === 'mode' || name === 'ladder' || name === 'champ' || name === 'roles' || name === 'mmr' || name === 'analyze') {
    const last = words[words.length - 1]?.toLowerCase();
    if (last && last in QUEUE_WORDS) {
      req.queue = QUEUE_WORDS[last];
      words = words.slice(0, -1);
    }
  }

  // "$champ lee sin ferks kitten#retro eune flex": champion first (1-2 words), then the usual target
  if (name === 'champ' && words.length && !words[0]!.includes('#')) {
    const two = words.length > 1 && !words[1]!.includes('#') && MULTI_WORD_CHAMPS.has(`${words[0]}${words[1]}`.toLowerCase().replace(/[^a-z]/g, ''));
    req.champion = two ? `${words[0]} ${words[1]}` : words[0];
    words = words.slice(two ? 2 : 1);
  }

  // "$scout fram#polar Mapet#MR10 ferks kitten#retro eune": every "<name>#<tag>" counts, names may
  // have spaces (a tag never does), commas optional, region always the last word.
  if (name === 'scout') {
    const ids = parseRiotIdList(words);
    req.riotId = ids.riotIds[0] ?? (ids.rest.length ? ids.rest.join(' ') : undefined);
    if (ids.riotIds.length > 1) req.riotIds = ids.riotIds;
    if (ids.region) req.region = ids.region;
  }

  // LP race: "$graph @a @b", "$graph kitten, mapet, @c 30d", "$graph vs @a" (vs / me = you too)
  if (name === 'graph') {
    const mentions = ctx.mentionedUserIds ?? (ctx.mentionedUserId ? [ctx.mentionedUserId] : []);
    const vs = words.some((w) => /^(vs|me)$/i.test(w.replace(/,$/, '')));
    if (mentions.length >= 2 || words.join(' ').includes(',') || (vs && (mentions.length > 0 || words.length > 1))) {
      const daysW = words.find((w) => /^\d+d?$/i.test(w));
      if (daysW) req.days = parseInt(daysW, 10);
      const names = words.filter((w) => w !== daysW && !/^(vs|me),?$/i.test(w)).join(' ')
        .split(',').map((x) => x.trim()).filter(Boolean);
      req.compare = [...(vs ? ['me'] : []), ...mentions.map((id) => `<@${id}>`), ...names];
      req.targetUserId = undefined;
      words = [];
    }
  }

  // Target lookups: "$graph ferks kitten#retro eune flex 30"
  if (name === 'recent' || name === 'live' || name === 'graph' || name === 'daily' || name === 'weekly' || name === 'profile' || name === 'champ' || name === 'peak' || name === 'duo' || name === 'rivals' || name === 'roles' || name === 'mmr' || name === 'analyze') {
    const ex = extractRiotId(words);
    if (ex.riotId) {
      req.riotId = ex.riotId;
      const region = ex.rest.find((w) => parsePlatform(w));
      if (region) req.region = region;
      words = ex.rest.filter((w) => w !== region);
    } else {
      // No "#": the leftover words are part of a known account's name ("$r kitten" → ferks kitten#retro).
      // Numbers ($graph 30) and window words ($daily 24h) are options, not name parts.
      const isOpt = (w: string) => /^\d+$/.test(w) || WINDOW_24H.has(w.toLowerCase()) || w.toLowerCase() === 'today';
      const region = words.length > 1 ? words.find((w) => parsePlatform(w)) : undefined;
      const nameWords = words.filter((w) => w !== region && !isOpt(w));
      if (nameWords.length) {
        req.riotId = nameWords.join(' ');
        if (region) req.region = region;
        words = words.filter((w) => isOpt(w));
      }
    }
  }

  // "$daily 24h" / "$daily today": window option (before the queue, which is last)
  if (name === 'daily') {
    const w = words.find((x) => WINDOW_24H.has(x.toLowerCase()) || x.toLowerCase() === 'today');
    if (w) {
      req.window = w.toLowerCase() === 'today' ? 'today' : '24h';
      words = words.filter((x) => x !== w);
    }
  }

  switch (name) {
    case 'link': {
      // "$link euw Name#TAG" (region first; game names can contain spaces) or "$link Name#TAG" for known accounts
      if (words.length && parsePlatform(words[0]!) && words.length > 1) {
        req.region = words[0];
        req.riotId = words.slice(1).join(' ');
      } else {
        req.riotId = words.join(' ') || undefined;
      }
      break;
    }
    case 'log':
    case 'bets':
    case 'recap': {
      // "$recap #channel" (channel mention) or "$recap off"
      const ch = ctx.mentionedChannelId ?? /^<#(\d+)>$/.exec(words[0] ?? '')?.[1];
      if (ch) req.channelId = ch;
      else if (/^(off|stop|disable|none)$/i.test(words[0] ?? '')) req.off = true;
      break;
    }
    case 'unlink':
      req.account = words.join(' ') || undefined;
      break;
    case 'graph':
    case 'mmr': {
      const n = words.find((w) => /^\d+$/.test(w));
      if (n) req.games = Number(n);
      break;
    }
    case 'leaderboard': {
      const w = words[0]?.toLowerCase();
      req.period = w && ['weekly', 'week', 'w'].includes(w) ? 'weekly' : 'daily';
      break;
    }
    case 'track': {
      const sub = words[0]?.toLowerCase();
      if (sub === 'add') {
        req.sub = 'add';
        req.region = words[1];
        req.riotId = words.slice(2).join(' ') || undefined;
      } else if (sub === 'remove' || sub === 'rm' || sub === 'del') {
        req.sub = 'remove';
        req.account = words.slice(1).join(' ') || undefined;
      } else {
        req.sub = 'list';
      }
      break;
    }
  }
  return req;
}

const COOLDOWN_MS = 2500;

export function createPrefixHandler(
  service: Service,
  prefix: string,
  botUserId: () => string | undefined,
  log: (m: string) => void,
  cmdLog?: CommandLogger,
) {
  const audit = (msg: Message, started: number, ok: boolean, error?: string, name?: string) =>
    cmdLog?.({
      text: msg.content,
      name: name ?? 'unknown',
      style: '$',
      userId: msg.author.id,
      userName: msg.author.username,
      guildId: msg.guildId,
      guildName: msg.guild?.name,
      channelId: msg.channelId,
      ok,
      error,
      ms: Date.now() - started,
    });
  const lastUse = new Map<string, number>();

  /** Owner-only: replace the database with an attached export (npm run export-db), then restart. */
  async function handleImport(msg: Message): Promise<void> {
    const reply = (title: string, desc: string, color: number = COLORS.info) => msg.reply({ embeds: [info(title, desc, color)], allowedMentions: { repliedUser: false } });
    if (!config.ownerId) return void (await reply('Import disabled', 'Set `OWNER_ID` (your Discord user ID) in the bot\'s environment to enable `$import`.', COLORS.loss));
    if (msg.author.id !== config.ownerId) return; // silently ignore everyone else
    const file = msg.attachments.find((a) => /\.db(\.gz)?$/i.test(a.name));
    if (!file) return void (await reply('Attach the export', 'Run `npm run export-db` on your PC and send the `.db.gz` file with the message `$import`.', COLORS.loss));
    if (file.size > 50 * 1024 * 1024) return void (await reply('Too big', 'Export is over 50 MB.', COLORS.loss));
    try {
      const res = await fetch(file.url);
      if (!res.ok) throw new Error(`download failed (${res.status})`);
      const s = stageImport(config.dbPath, Buffer.from(await res.arrayBuffer()));
      await reply('Import staged ✔', `${s.players} players · ${s.links} links · ${s.tracked} server tracks · ${s.games} recorded games\nRestarting to apply. The current database is backed up first. Back in a few seconds.`, COLORS.win);
      log(`import staged by owner: ${JSON.stringify(s)}; exiting so the host restarts us`);
      setTimeout(() => process.exit(1), 1500); // non-zero: Railway / docker restart policies bring us back
    } catch (e) {
      await reply('Import failed', (e as Error).message, COLORS.loss);
    }
  }

  /**
   * Owner console: `$admin ...` only in ADMIN_CHANNEL_ID and only from OWNER_ID.
   * Anyone/anywhere else gets no reply at all.
   */
  async function handleAdmin(msg: Message, args: string[]): Promise<void> {
    if (!config.ownerId || !config.adminChannelId) return;
    if (msg.author.id !== config.ownerId || msg.channelId !== config.adminChannelId) return;
    const send = (embed: Embed, files: Reply['files'] = []) =>
      msg.reply({ embeds: [embed], files: files.map((f) => new AttachmentBuilder(f.data, { name: f.name })), allowedMentions: { parse: [], repliedUser: false } });
    const sub = (args[0] ?? '').toLowerCase();
    const rest = args.slice(1);
    const page = Number(rest.find((w) => /^\d+$/.test(w)) ?? 1);
    try {
      switch (sub) {
        case 'list': {
          const r = service.adminPlayers(page);
          const lines = r.rows.map((p) => `**${p.game_name}#${p.tag_line}** · ${PLATFORM_LABEL[p.platform as Platform] ?? p.platform} · ${p.games} games · ${p.links} link${p.links === 1 ? '' : 's'} · ${p.servers} server${p.servers === 1 ? '' : 's'}`);
          await send({ title: `Known accounts (${r.total})`, description: lines.join('\n') || 'None yet.', color: COLORS.info, footer: { text: `Page ${r.page}/${r.pages}${r.page < r.pages ? ` · ${prefix}admin list ${r.page + 1}` : ''}` } });
          return;
        }
        case 'links': {
          const r = service.adminLinks(page);
          const lines = r.rows.map((l) => `<@${l.discord_user_id}> → ${l.is_main ? '⭐ ' : ''}**${l.game_name}#${l.tag_line}** · ${PLATFORM_LABEL[l.platform as Platform] ?? l.platform} · <t:${Math.floor(l.linked_at / 1000)}:d>`);
          await send({ title: `Links (${r.total})`, description: lines.join('\n') || 'No links yet.', color: COLORS.info, footer: { text: `Page ${r.page}/${r.pages}${r.page < r.pages ? ` · ${prefix}admin links ${r.page + 1}` : ''}` } });
          return;
        }
        case 'remove':
        case 'purge': {
          const confirm = rest[rest.length - 1]?.toLowerCase() === 'confirm';
          const idWords = confirm ? rest.slice(0, -1) : rest;
          if (!idWords.length) throw new UserError(`Usage: \`${prefix}admin remove <Name#TAG> [confirm]\``);
          const r = service.adminRemove(idWords.join(' '), confirm);
          const c = r.counts;
          const what = `${c.games} recorded games · ${c.lpEvents} LP entries · ${c.links} Discord link${c.links === 1 ? '' : 's'} · ${c.servers} server track${c.servers === 1 ? '' : 's'}`;
          if (!r.done) {
            await send({ title: `Remove ${r.player.game_name}#${r.player.tag_line}?`, description: `This permanently deletes:\n${what}\nand stops tracking the account.\n\nRun \`${prefix}admin remove ${r.player.game_name}#${r.player.tag_line} confirm\` to do it.`, color: COLORS.loss });
          } else {
            log(`admin: purged ${r.player.game_name}#${r.player.tag_line} (${what})`);
            await send({ title: `Removed ${r.player.game_name}#${r.player.tag_line}`, description: `Deleted ${what}. The account is no longer tracked.`, color: COLORS.win });
          }
          return;
        }
        case 'luck': {
          // $admin luck · $admin luck @user <multiplier> (1 = normal, clears it)
          const casino = service.casino;
          const target = /^<@!?(\d+)>$|^(\d{15,21})$/.exec(rest[0] ?? '');
          const id = target?.[1] ?? target?.[2];
          const pct = (v: number) => `${Math.round(v * 100)}%`;
          const effect = (m: number) => {
            const bj = luckFor('bj', m), sl = luckFor('slots', m);
            const rl = rouletteReturn({ kind: 'red' }, ROULETTE_RETURN * m);
            return `blackjack ~${pct(bj.ret)}${bj.clamped ? ' (max)' : ''} · slots ~${pct(sl.ret)}${sl.clamped ? ' (max)' : ''} · roulette ~${pct(rl)} on red`;
          };
          const usage = `\`${prefix}admin luck @user <multiplier>\`: 1 = normal, 1.2 = ~20% more back, 0.8 = ~20% less. \`1\` or \`off\` resets.`;
          if (!id) {
            const list = Object.entries(casino.luckList());
            await send({
              title: '🍀 Casino luck',
              description: (list.length ? list.map(([u, m]) => `<@${u}> · **×${m}** · ${effect(m)}`).join('\n') : 'Nobody has luck set (everyone ×1).') + `\n\n${usage}`,
              color: COLORS.info,
              footer: { text: `Normal: ${effect(1)}. Blackjack can do ×0.88–×1.31, slots ×0.16–×2.18.` },
            });
            return;
          }
          const word = (rest[1] ?? '').toLowerCase().replace(/^x|x$/, '').replace(',', '.');
          const m = /^(off|reset|none|clear|normal)$/.test(word) ? 1 : /^\d+(\.\d+)?$/.test(word) ? Number(word) : NaN;
          if (!(m > 0 && m <= 10)) {
            await send({ title: 'Luck', description: usage, color: COLORS.loss });
            return;
          }
          casino.setLuck(id, m);
          await send({
            title: '🍀 Casino luck',
            description: m === 1 ? `<@${id}> is back to normal luck (×1).` : `<@${id}> now has **×${m}** luck: ${effect(m)} back (normal is ~90%).`,
            color: COLORS.win,
          });
          return;
        }
        case 'points':
        case 'pts':
        case 'wallet':
        case 'wallets': {
          const sub = (rest[0] ?? 'help').toLowerCase();
          const userOf = (s: string | undefined) => /^<@!?(\d+)>$/.exec(s ?? '')?.[1] ?? (/^\d{15,21}$/.test(s ?? '') ? s : undefined);
          const amountOf = (s: string | undefined) => (s ? (s.startsWith('-') ? -amountValue(s.slice(1)) : amountValue(s)) : NaN);
          const fmt = (n: number) => n.toLocaleString('en-US');
          const done = (title: string, d: string, color: number = COLORS.info) => send({ title: `💰 ${title}`, description: d, color });
          const bets = service.bets;
          const repo = service.repoForAdmin();
          if (sub === 'add' || sub === 'give' || sub === 'remove' || sub === 'take' || sub === 'set') {
            const who = rest[1]?.toLowerCase() === 'all' ? 'all' : userOf(rest[1]);
            const n = amountOf(rest[2]);
            if (!who || !Number.isFinite(n) || n < 0) {
              await done('Points', `Usage: \`${prefix}admin points ${sub} <@user | all> <amount>\``, COLORS.loss);
              return;
            }
            if (who === 'all') {
              if (sub === 'set') {
                await done('Points', `To put everyone on the same balance use \`${prefix}admin points resetall <amount> confirm\`.`, COLORS.loss);
                return;
              }
              const delta = sub === 'add' || sub === 'give' ? n : -n;
              const c = repo.walletsAddAll(delta);
              await done('Points', `${delta >= 0 ? 'Gave' : 'Took'} **${fmt(Math.abs(delta))}** ${delta >= 0 ? 'to' : 'from'} all ${c} wallet${c === 1 ? '' : 's'}.`);
              return;
            }
            const before = bets.balance('', who);
            const after = sub === 'set' ? (repo.walletPut(who, n), n) : repo.walletAdjust(who, sub === 'add' || sub === 'give' ? n : -n, 1000);
            await done('Points', `<@${who}>: ${fmt(before)} → **${fmt(after)}** (${after - before >= 0 ? '+' : ''}${fmt(after - before)})`);
            return;
          }
          if (sub === 'reset') {
            const who = userOf(rest[1]);
            if (!who) {
              await done('Points', `Usage: \`${prefix}admin points reset <@user>\` (back to 1,000)`, COLORS.loss);
              return;
            }
            const before = bets.balance('', who);
            repo.walletPut(who, 1000);
            await done('Points', `<@${who}>: ${fmt(before)} → **1,000** (reset)`);
            return;
          }
          if (sub === 'show' || sub === 'check' || sub === 'bal') {
            const who = userOf(rest[1]);
            if (!who) {
              await done('Points', `Usage: \`${prefix}admin points show <@user>\``, COLORS.loss);
              return;
            }
            await msg.reply({ ...payload(bets.historyReply('', who, who)), allowedMentions: { parse: [], repliedUser: false } });
            return;
          }
          if (sub === 'top') {
            const top = repo.walletTopGlobal(20);
            const { n, total } = repo.walletCount();
            await done('Points · richest everywhere', top.length
              ? `${top.map((t, i) => `\`${String(i + 1).padStart(2)}.\` <@${t.user_id}> · ${fmt(t.points)}`).join('\n')}\n\n-# ${n} wallets · ${fmt(total)} points in total`
              : 'Nobody has a wallet yet.');
            return;
          }
          if (sub === 'resetall') {
            const n = Number.isFinite(amountOf(rest[1])) ? amountOf(rest[1]) : 1000;
            if (!rest.some((w) => w.toLowerCase() === 'confirm')) {
              const { n: c } = repo.walletCount();
              await done('Points', `This puts **all ${c} wallets** on ${fmt(n)} points. Bet history stays.\nRun \`${prefix}admin points resetall ${n === 1000 ? '' : `${n} `}confirm\` to do it.`, COLORS.loss);
              return;
            }
            const c = repo.walletsResetAll(n);
            await done('Points', `All ${c} wallet${c === 1 ? '' : 's'} set to **${fmt(n)}**.`);
            return;
          }
          if (sub === 'wipe') {
            if (!rest.some((w) => w.toLowerCase() === 'confirm')) {
              await done('Points', `This deletes **every bet, prop, bet post record and wallet** (a fresh start: everyone back to 1,000, history and fan stats gone; open bet posts stop working).\nRun \`${prefix}admin points wipe confirm\` to do it.`, COLORS.loss);
              return;
            }
            const r = repo.wipeBets();
            await done('Points', `Wiped ${r.rounds} bet post${r.rounds === 1 ? '' : 's'}, ${r.bets} bet${r.bets === 1 ? '' : 's'} and ${r.wallets} wallet${r.wallets === 1 ? '' : 's'}. Everyone starts again at 1,000.`);
            return;
          }
          await send({
            title: '💰 Points (owner)',
            color: COLORS.info,
            description: [
              `\`${prefix}admin points add <@user> <amount>\` give points (\`1k\` works)`,
              `\`${prefix}admin points remove <@user> <amount>\` take points (never below 0)`,
              `\`${prefix}admin points set <@user> <amount>\` set an exact balance`,
              `\`${prefix}admin points reset <@user>\` back to 1,000`,
              `\`${prefix}admin points show <@user>\` their balance, record and last bets`,
              `\`${prefix}admin points add all <amount>\` / \`remove all <amount>\` everyone with a wallet`,
              `\`${prefix}admin points top\` richest everywhere, plus totals`,
              `\`${prefix}admin points resetall [amount] confirm\` everyone on the same balance (default 1,000), history kept`,
              `\`${prefix}admin points wipe confirm\` delete all bets, history and wallets: a fresh start`,
              '',
              '-# Points are per Discord user, shared by every server. A user id works instead of a mention.',
            ].join('\n'),
          });
          return;
        }
        case 'event': {
          // $admin event · $admin event on [30m|2h|3d] (default 24h) · $admin event off
          const casino = service.casino;
          const word = (rest[0] ?? '').toLowerCase();
          const what = 'Slots: Reality Fracture and Reaper\'s Toll ×3 as common, Stat Anvils ×2, Dragonheart / Hemomancer\'s Helm / Overlord\'s Bloodmail become Golden Spatulas. Slots pay back about **209%** while it\'s on (normal ~90%).';
          if (word === 'off' || word === 'stop' || word === 'end') {
            casino.setSlotsEvent(null);
            await send({ title: '🎉 Spatula Event', description: 'The event is over. Slots are back to normal.', color: COLORS.win });
            return;
          }
          if (word === 'on' || word === 'start' || /^\d/.test(word)) {
            const d = /^(\d+(?:\.\d+)?)(m|min|h|d)?$/.exec(word === 'on' || word === 'start' ? (rest[1] ?? '24h').toLowerCase() : word);
            const ms = d ? Number(d[1]) * ({ m: 60_000, min: 60_000, h: 3_600_000, d: 86_400_000 }[d[2] ?? 'h'] ?? 3_600_000) : NaN;
            if (!(ms > 0 && ms <= 30 * 86_400_000)) {
              await send({ title: '🎉 Spatula Event', description: `\`${prefix}admin event on [30m|2h|3d]\` (default 24h, max 30d) · \`${prefix}admin event off\``, color: COLORS.loss });
              return;
            }
            casino.setSlotsEvent(ms);
            const until = Math.floor(casino.slotsEvent()!.until / 1000);
            await send({ title: '🎉 Spatula Event is on', description: `Ends <t:${until}:f> (<t:${until}:R>).\n${what}`, color: COLORS.win });
            return;
          }
          const ev = casino.slotsEvent();
          await send({
            title: '🎉 Spatula Event',
            description: `${ev ? `**On**, ends <t:${Math.floor(ev.until / 1000)}:R>.` : '**Off.**'}\n${what}\n\n\`${prefix}admin event on [30m|2h|3d]\` (default 24h) · \`${prefix}admin event off\``,
            color: COLORS.info,
          });
          return;
        }
        case 'casino': {
          const sub = (rest[0] ?? 'help').toLowerCase();
          if (sub === 'clear' || sub === 'reset' || sub === 'wipe') {
            if (!rest.some((w) => w.toLowerCase() === 'confirm')) {
              await send({ title: '🎰 Casino', color: COLORS.loss, description: `This deletes **all casino history** in every server: every slots spin and blackjack hand, the stats, jackpot history and server records, and resets the jackpot pot to 10,000. Hands still being played get their bet back. Balances stay.\nRun \`${prefix}admin casino clear confirm\` to do it.` });
              return;
            }
            const r = service.casino.clearAll();
            await send({ title: '🎰 Casino cleared', color: COLORS.win, description: `Deleted ${r.games} game${r.games === 1 ? '' : 's'}${r.refunded ? ` and refunded ${r.refunded} open hand${r.refunded === 1 ? '' : 's'}` : ''}. The jackpot pot is back to 10,000.` });
            return;
          }
          await send({
            title: '🎰 Casino (owner)',
            color: COLORS.info,
            description: [
              `\`${prefix}admin casino clear confirm\` delete all slots and blackjack history everywhere (stats, jackpots, records), reset the pot; open hands are refunded, balances stay`,
            ].join('\n'),
          });
          return;
        }
        case 'names':
        case 'renames': {
          const n = await service.refreshNames();
          await send({ title: 'Riot IDs refreshed', color: COLORS.info, description: n ? `${n} account${n === 1 ? '' : 's'} renamed.` : 'No name changes.' });
          return;
        }
        case 'health':
        case 'status': {
          await send(healthEmbed(service, msg.client, { dbPath: config.dbPath, pollIntervalSec: config.pollIntervalSec }));
          return;
        }
        case 'stats':
        case 'usage': {
          await send(statsEmbed(service, msg.client, parseStatsPeriod(rest)));
          return;
        }
        case 'globalladder':
        case 'gladder':
        case 'gl': {
          const words = rest.map((w) => w.toLowerCase());
          const q = words.includes('flex') ? 440 : words.some((w) => QUEUE_WORDS[w] === 5) ? 5 : 420;
          const page = Number(words.find((w) => /^\d+$/.test(w)) ?? 1);
          const r = await service.globalLadder(q, page);
          await send(r.embed, r.files);
          return;
        }
        case '5v5':
        case 'inhouse':
        case 'ih': {
          const action = (rest[0] ?? '').toLowerCase();
          const text = rest.slice(1).join(' ');
          const ih = service.inhouse;
          const r =
            action === 'generate' || action === 'gen' || action === 'g' ? await ih.generate(parseMode(rest[1]) ?? 'tryhard')
            : action === 'add' ? await ih.add(text)
            : action === 'remove' || action === 'rm' || action === 'kick' ? await ih.remove(text)
            : action === 'unlist' || action === 'delete' ? await ih.unlist(text)
            : action === 'list' || action === 'all' ? ih.list()
            : action === 'top' || action === 'rating' || action === 'ratings' || action === 'lb' ? ih.top()
            : action === 'force' || action === 'lock' || action === 'roles' ? ih.forcePanel()
            : action === 'clear' || action === 'reset' ? ih.clear()
            : action === 'pool' || action === '' ? ih.pool()
            : null;
          if (r) {
            await msg.reply({ ...payload(r), allowedMentions: { parse: [], repliedUser: false } });
            return;
          }
          await send({
            title: '5v5',
            color: COLORS.info,
            description: [
              `\`${prefix}admin 5v5 add <name> [role], …\` put people in the pool (a role the first time puts them on the list; on someone listed it changes their main)`,
              `\`${prefix}admin 5v5 pool\` who's playing now (max 10): pick from the list in menus, generate from there`,
              `\`${prefix}admin 5v5 remove <name>, …\` take people out of the pool`,
              `\`${prefix}admin 5v5 clear\` empty the pool`,
              `\`${prefix}admin 5v5 list\` everyone on the list: main role and rank (Solo/Duo, with Flex and 5s counting half)`,
              `\`${prefix}admin 5v5 unlist <name>\` take someone off the list`,
              `\`${prefix}admin 5v5 generate [tryhard|random|offrole]\` two teams from the pool, then **Blue won** / **Red won** for rating`,
              `\`${prefix}admin 5v5 force\` lock someone to certain roles (pick a player, tick roles); it stays until changed`,
              `\`${prefix}admin 5v5 top\` rating table (everyone starts at 1000; ±25 for even teams, half on your main role)`,
              '',
              '**tryhard** as many people on their main role as possible, then the closest average rank',
              '**random** random teams and roles',
              '**offrole** nobody on their main role if it can be helped, then the closest average rank',
              '',
              'Names: part of a name works for people on the list; also `@user`, `Name#TAG` or `Name#TAG eune`. Roles: top, jungle/jg, mid, adc/bot, support/sup.',
            ].join('\n'),
          });
          return;
        }
        case 'globallb':
        case 'glb': {
          const words = rest.map((w) => w.toLowerCase());
          const kind = words.some((w) => ['weekly', 'week', 'w'].includes(w)) ? 'weekly' : 'daily';
          const q = words.includes('flex') ? 440 : words.some((w) => QUEUE_WORDS[w] === 5) ? await service.resolveQueue(5) : 420;
          const r = await service.globalLeaderboard(kind, q);
          await send(r.embed, r.files);
          return;
        }
        default:
          await send({
            title: 'Admin console',
            description: [
              `\`${prefix}admin health\` uptime, polling, Riot API errors / rate limits, database, recent errors`,
              `\`${prefix}admin stats [24h|7d|30d|all]\` command usage, top servers / users, growth`,
              `\`${prefix}admin globalladder [solo|flex|5s] [page]\` every known account by current rank`,
              `\`${prefix}admin list [page]\` all known accounts`,
              `\`${prefix}admin luck [@user <multiplier>]\` casino luck for chosen players (1 = normal)`,
              `\`${prefix}admin event [on 24h|off]\` the limited-time slots Spatula Event`,
              `\`${prefix}admin links [page]\` Discord → Riot links (10 per page)`,
              `\`${prefix}admin globallb [daily|weekly] [solo|flex|5s]\` leaderboard of every account`,
              `\`${prefix}admin remove <Name#TAG> [confirm]\` delete an account's games and links`,
              `\`${prefix}admin points\` bet points: add, remove, set, reset, mass reset or wipe`,
              `\`${prefix}admin casino\` casino: clear all slots and blackjack history`,
              `\`${prefix}admin names\` check every linked/tracked account for a new Riot ID now (renames are also picked up from games)`,
              `\`${prefix}admin 5v5\` in-house 5v5s: list, pool, team generator (tryhard / random / offrole)`,
            ].join('\n'),
            color: COLORS.info,
          });
      }
    } catch (e) {
      if (!(e instanceof UserError)) log(`admin ${sub} failed: ${(e as Error).stack}`);
      await send(errorEmbed(e));
    }
  }

  return async function onMessage(msg: Message) {
    if (msg.author.bot || !msg.content.startsWith(prefix)) return;
    {
      const [head, ...args] = msg.content.slice(prefix.length).trim().split(/\s+/);
      if (head?.toLowerCase() === 'admin') {
        // Only the owner in the admin channel gets a reply; log just those (others are ignored silently).
        if (config.ownerId && msg.author.id === config.ownerId && msg.channelId === config.adminChannelId) {
          const t = Date.now();
          await handleAdmin(msg, args);
          audit(msg, t, true, undefined, `admin ${(args[0] ?? '').toLowerCase()}`.trim());
        }
        return;
      }
    }
    if (msg.content.slice(prefix.length).trim().toLowerCase() === 'import') {
      if (msg.author.id === config.ownerId) audit(msg, Date.now(), true, undefined, 'import');
      return void (await handleImport(msg));
    }
    const mentioned = msg.mentions.users.find((u) => u.id !== botUserId());
    const req = parsePrefix(msg.content, prefix, {
      callerId: msg.author.id,
      guildId: msg.guildId,
      canManageGuild: !!msg.member?.permissions.has(PermissionFlagsBits.ManageGuild),
      mentionedUserId: mentioned?.id,
      mentionedUserIds: [...msg.mentions.users.filter((u) => u.id !== botUserId()).keys()],
      mentionedChannelId: msg.mentions.channels.first()?.id,
    });
    if (!req) return;
    if ((req.name === 'pay' || req.name === 'coinflip') && req.targetUserId) req.targetIsBot = msg.mentions.users.get(req.targetUserId)?.bot ?? false;
    req.guildName = msg.guild?.name;
    req.inChannelId = msg.channelId;
    req.serverCount = msg.client.guilds.cache.size;

    const now = Date.now();
    if (now - (lastUse.get(msg.author.id) ?? 0) < COOLDOWN_MS) return;
    lastUse.set(msg.author.id, now);
    if (lastUse.size > 5000) lastUse.clear();

    // Typing indicator lasts ~10s; keep it alive for slow commands ($scout on a cold cache).
    const typing = () => ('sendTyping' in msg.channel ? msg.channel.sendTyping().catch(() => {}) : undefined);
    void typing();
    const keepTyping = setInterval(typing, 8000);
    try {
      if (req.name === 'ladder' && msg.guild) req.members = await membersOf(msg.guild, service.linkedUserIds());
      const reply = await runCommand(service, req);
      const sent = await msg.reply({ ...payload(reply), allowedMentions: { repliedUser: false } });
      // LP not in yet: edit this reply when it is.
      if (reply.watch) service.watchRecent(reply.watch, (r) => sent.edit({ ...payload(r), attachments: [] }), 30 * 60_000);
      audit(msg, now, true, undefined, req.name);
    } catch (e) {
      audit(msg, now, false, (e as Error).message, req.name);
      if (!(e instanceof UserError)) log(`${prefix}${req.name} failed: ${(e as Error).stack}`);
      await msg.reply({ embeds: [errorEmbed(e)], allowedMentions: { repliedUser: false } }).catch(() => {});
    } finally {
      clearInterval(keepTyping);
    }
  };
}
