import {
  ApplicationIntegrationType,
  InteractionContextType,
  ChannelType, PermissionFlagsBits,
  SlashCommandBuilder,
  type RESTPostAPIChatInputApplicationCommandsJSONBody,
  type SlashCommandOptionsOnlyBuilder,
} from 'discord.js';
import { PLATFORM_LABEL, PLATFORMS } from '../riot/regions.ts';

/**
 * Personal commands work everywhere (server, bot DM, group DMs) when the app is
 * user-installed. Server commands need the bot installed in that server.
 */
const EVERYWHERE = {
  integrations: [ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall],
  contexts: [InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel],
};
const SERVER_ONLY = {
  integrations: [ApplicationIntegrationType.GuildInstall],
  contexts: [InteractionContextType.Guild],
};

const regionChoices = PLATFORMS.map((p) => ({ name: PLATFORM_LABEL[p], value: p }));

/** Who to show: a Discord user's linked account, or any Riot ID (+region if the bot hasn't seen it). */
/** Queue option: always added LAST so it's the final argument in every command. */
const queueOpt = (b: SlashCommandOptionsOnlyBuilder) =>
  b.addStringOption((o) => o.setName('queue').setDescription('Queue (default: your /mode, else Solo/Duo)')
    .addChoices({ name: 'Solo/Duo', value: '420' }, { name: 'Flex', value: '440' }, { name: 'Ranked 5s', value: '5' }));

const userOpt = (b: SlashCommandOptionsOnlyBuilder) =>
  b
    .addUserOption((o) => o.setName('user').setDescription('Show a Discord user (their /link-ed account)'))
    .addStringOption((o) => o.setName('riot_id').setDescription('Or any Riot ID, e.g. Faker#KR1').setMinLength(5).setMaxLength(22))
    .addStringOption((o) => o.setName('region').setDescription('Region, only needed for accounts the bot has never seen').addChoices(...regionChoices));

export const commands: RESTPostAPIChatInputApplicationCommandsJSONBody[] = [
  userOpt(new SlashCommandBuilder().setName('duo').setDescription('Your record playing together with someone, and your best champion pairs'))
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  queueOpt(userOpt(new SlashCommandBuilder().setName('mmr').setDescription('Average rank of your recent lobbies: is your MMR above or below your rank?')))
    .addIntegerOption((o) => o.setName('games').setDescription('How many recent games (default 10)').setMinValue(3).setMaxValue(20))
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  queueOpt(userOpt(new SlashCommandBuilder().setName('roles').setDescription('Winrate, KDA and best champions per position')))
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  userOpt(new SlashCommandBuilder().setName('rivals').setDescription('Your head-to-head record against someone'))
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  userOpt(new SlashCommandBuilder().setName('peak').setDescription('Highest rank in each queue since tracking started'))
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  queueOpt(new SlashCommandBuilder().setName('ladder').setDescription('Everyone in this server by current rank: tracked accounts and members\' linked accounts'))
    .setIntegrationTypes(SERVER_ONLY.integrations).setContexts(SERVER_ONLY.contexts).toJSON(),

  queueOpt(userOpt(new SlashCommandBuilder().setName('champ').setDescription('Your games on a champion, from your last 50 ranked games')
    .addStringOption((o) => o.setName('champion').setDescription('Champion (default: your most played)').setAutocomplete(true))))
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  queueOpt(userOpt(new SlashCommandBuilder().setName('analyze').setDescription('Last 50 Solo/Duo games: strengths, weaknesses, team and enemy comps')))
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  new SlashCommandBuilder().setName('zeke').setDescription('What Zeke is, how to get started, and useful links')
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  new SlashCommandBuilder().setName('help').setDescription('All Zeke commands')
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  new SlashCommandBuilder().setName('link').setDescription('Your linked Riot accounts: add, remove, pick a main')
    .addStringOption((o) => o.setName('riot_id').setDescription('Add this account right away, e.g. Faker#KR1').setMinLength(3).setMaxLength(30))
    .addStringOption((o) => o.setName('region').setDescription('Server the account plays on (not needed for accounts the bot knows)').addChoices(...regionChoices))
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  new SlashCommandBuilder().setName('unlink').setDescription('Remove one of your linked Riot accounts')
    .addStringOption((o) => o.setName('account').setDescription('Which account (leave empty to pick from a list)').setAutocomplete(true))
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  queueOpt(new SlashCommandBuilder().setName('mode').setDescription('Your default queue for stats commands (Solo/Duo, Flex or Ranked 5s); leave empty to see it'))
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  userOpt(new SlashCommandBuilder().setName('profile').setDescription('Rank, W/L, ladder position and top champions'))
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  userOpt(new SlashCommandBuilder().setName('live').setDescription('Live game right now: both teams, ranks and runes'))
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  queueOpt(userOpt(new SlashCommandBuilder().setName('recent').setDescription('Latest ranked game (any queue unless you pick one)')))
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  queueOpt(userOpt(new SlashCommandBuilder().setName('graph').setDescription('LP graph over recorded games'))
    .addIntegerOption((o) => o.setName('games').setDescription('How many recent games (default 50)').setMinValue(5).setMaxValue(200))
    .addStringOption((o) => o.setName('compare').setDescription('LP race: overlay others, e.g. @friend, kitten, Name#TAG (comma-separated)').setMaxLength(200))
    .addIntegerOption((o) => o.setName('days').setDescription('LP race window in days (default 14)').setMinValue(1).setMaxValue(90)))
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  queueOpt(userOpt(new SlashCommandBuilder().setName('daily').setDescription("Today's games and LP (or the past 24 hours)"))
    .addStringOption((o) => o.setName('window').setDescription('Time window (default Today)')
      .addChoices({ name: 'Today', value: 'today' }, { name: 'Past 24 hours', value: '24h' })))
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  queueOpt(userOpt(new SlashCommandBuilder().setName('weekly').setDescription('Games and LP from the past 7 days')))
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  new SlashCommandBuilder().setName('scout').setDescription('Scout the enemy team: roles, best champs, bans. One player = their premade, more = each one')
    .addStringOption((o) => o.setName('riot_id').setDescription('Enemy player, e.g. Faker#KR1 (alone: scouts their usual team)').setRequired(true).setMinLength(5).setMaxLength(22))
    .addStringOption((o) => o.setName('region').setDescription('Region for everyone (needed if the bot has never seen them)').addChoices(...regionChoices))
    .addStringOption((o) => o.setName('player_2').setDescription('Another enemy player (optional)').setMinLength(5).setMaxLength(22))
    .addStringOption((o) => o.setName('player_3').setDescription('Another enemy player (optional)').setMinLength(5).setMaxLength(22))
    .addStringOption((o) => o.setName('player_4').setDescription('Another enemy player (optional)').setMinLength(5).setMaxLength(22))
    .addStringOption((o) => o.setName('player_5').setDescription('Another enemy player (optional)').setMinLength(5).setMaxLength(22))
    .setIntegrationTypes(EVERYWHERE.integrations).setContexts(EVERYWHERE.contexts).toJSON(),

  new SlashCommandBuilder().setName('recap').setDescription('Daily recap: leaderboards every midnight, weekly on Mondays')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setIntegrationTypes(SERVER_ONLY.integrations).setContexts(SERVER_ONLY.contexts)
    .addChannelOption((o) => o.setName('channel').setDescription('Channel to post in (leave empty to open the settings)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    .addBooleanOption((o) => o.setName('off').setDescription('Turn the daily recap off'))
    .toJSON(),

  new SlashCommandBuilder().setName('log').setDescription('Game log: post every new game of the tracked accounts to a channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setIntegrationTypes(SERVER_ONLY.integrations).setContexts(SERVER_ONLY.contexts)
    .addChannelOption((o) => o.setName('channel').setDescription('Channel to post in (leave empty to open the settings)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    .addBooleanOption((o) => o.setName('off').setDescription('Turn the game log off'))
    .toJSON(),

  new SlashCommandBuilder().setName('bets').setDescription('Bets: post tracked players\' ranked games so people can bet points on them')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setIntegrationTypes(SERVER_ONLY.integrations).setContexts(SERVER_ONLY.contexts)
    .addChannelOption((o) => o.setName('channel').setDescription('Channel to post bets in').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    .addBooleanOption((o) => o.setName('off').setDescription('Turn bets off'))
    .toJSON(),

  new SlashCommandBuilder().setName('betinfo').setDescription('How bets work: odds, prop bets, rules and points')
    .setIntegrationTypes(SERVER_ONLY.integrations).setContexts(SERVER_ONLY.contexts)
    .toJSON(),

  new SlashCommandBuilder().setName('bethistory').setDescription('Your last bets, hit rate, net points and who you back most')
    .setIntegrationTypes(SERVER_ONLY.integrations).setContexts(SERVER_ONLY.contexts)
    .addUserOption((o) => o.setName('user').setDescription("Someone else's bets"))
    .toJSON(),

  new SlashCommandBuilder().setName('points').setDescription('Your bet points and the richest in this server')
    .setIntegrationTypes(SERVER_ONLY.integrations).setContexts(SERVER_ONLY.contexts)
    .addUserOption((o) => o.setName('user').setDescription("Someone else's points"))
    .toJSON(),

  new SlashCommandBuilder().setName('casino').setDescription('Blackjack, League item slots and roulette for your bet points')
    .setIntegrationTypes(SERVER_ONLY.integrations).setContexts(SERVER_ONLY.contexts)
    .addStringOption((o) => o.setName('view').setDescription('Open the casino, or see everyone\'s stats and the jackpot').addChoices({ name: 'Stats and jackpot', value: 'stats' }))
    .addChannelOption((o) => o.setName('channel').setDescription('Manage Server: only allow the casino games in this channel').addChannelTypes(ChannelType.GuildText))
    .addBooleanOption((o) => o.setName('anywhere').setDescription('Manage Server: allow the casino in every channel again'))
    .toJSON(),

  new SlashCommandBuilder().setName('lotto').setDescription("Today's lotto: the pot, everyone's tickets and chances, and when it's drawn")
    .setIntegrationTypes(SERVER_ONLY.integrations).setContexts(SERVER_ONLY.contexts)
    .toJSON(),

  new SlashCommandBuilder().setName('coinflip').setDescription('Flip a coin for points: solo, against a player, or open to anyone')
    .setIntegrationTypes(SERVER_ONLY.integrations).setContexts(SERVER_ONLY.contexts)
    .addStringOption((o) => o.setName('amount').setDescription('How many: 500, 50k, 2.5m, half or all').setRequired(true).setMaxLength(12))
    .addUserOption((o) => o.setName('player').setDescription('Duel this player (winner takes both stakes)'))
    .addBooleanOption((o) => o.setName('open').setDescription('Anyone can take the duel'))
    .addStringOption((o) => o.setName('side').setDescription('Solo: your call').addChoices({ name: 'Heads', value: 'heads' }, { name: 'Tails', value: 'tails' }))
    .toJSON(),

  new SlashCommandBuilder().setName('roulette').setDescription('Spin the roulette wheel for points: a number, a colour, odd/even, a dozen…')
    .setIntegrationTypes(SERVER_ONLY.integrations).setContexts(SERVER_ONLY.contexts)
    .addStringOption((o) => o.setName('amount').setDescription('How many: 500, 50k, 2.5m, half or all').setRequired(true).setMaxLength(12))
    .addStringOption((o) => o.setName('bet').setDescription('0–36 (36×), 1st/2nd/3rd or col1–col3 (3×), red/black/odd/even/low/high (2×)').setRequired(true).setMaxLength(10))
    .toJSON(),

  new SlashCommandBuilder().setName('pay').setDescription('Send some of your bet points to someone')
    .setIntegrationTypes(SERVER_ONLY.integrations).setContexts(SERVER_ONLY.contexts)
    .addUserOption((o) => o.setName('user').setDescription('Who gets the points').setRequired(true))
    .addStringOption((o) => o.setName('amount').setDescription('How many: 500, 50k, 2.5m, half or all').setRequired(true).setMaxLength(12))
    .toJSON(),

  new SlashCommandBuilder().setName('server').setDescription("This server's tracked accounts, recap and game log channels")
    .setIntegrationTypes(SERVER_ONLY.integrations).setContexts(SERVER_ONLY.contexts)
    .toJSON(),

  new SlashCommandBuilder().setName('track').setDescription('Manage accounts tracked in this server')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setIntegrationTypes(SERVER_ONLY.integrations).setContexts(SERVER_ONLY.contexts)
    .addSubcommand((s) =>
      s.setName('add').setDescription('Track an account in this server')
        .addStringOption((o) => o.setName('region').setDescription('Server the account plays on').setRequired(true).addChoices(...regionChoices))
        .addStringOption((o) => o.setName('riot_id').setDescription('Riot ID, e.g. Faker#KR1').setRequired(true).setMinLength(5).setMaxLength(22)))
    .addSubcommand((s) =>
      s.setName('remove').setDescription('Stop tracking an account')
        .addStringOption((o) => o.setName('account').setDescription('Tracked account').setRequired(true).setAutocomplete(true)))
    .addSubcommand((s) => s.setName('list').setDescription('List tracked accounts'))
    .toJSON(),

  queueOpt(new SlashCommandBuilder().setName('leaderboard').setDescription('LP leaderboard for accounts tracked in this server')
    .addStringOption((o) => o.setName('period').setDescription('Time window').setRequired(true)
      .addChoices({ name: 'Past 24 hours', value: 'daily' }, { name: 'Past 7 days', value: 'weekly' })))
    .setIntegrationTypes(SERVER_ONLY.integrations).setContexts(SERVER_ONLY.contexts)
    .toJSON(),
];

/** Guild-scoped registration only supports guild install; strip user-install bits for --guild dev mode. */
export function asGuildCommands(): RESTPostAPIChatInputApplicationCommandsJSONBody[] {
  return commands.map(({ integration_types: _i, contexts: _c, ...rest }) => rest);
}
