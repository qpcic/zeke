import { MessageFlags, type ButtonInteraction } from 'discord.js';
import { UserError, type Service } from '../core/service.ts';
import { parseBuildId } from '../render/buildEmbed.ts';
import type { CommandLogger } from './commandLog.ts';
import { errorEmbed, payload } from './handlers.ts';

/** $live "Build vs this team" button: a reply only the clicker sees. */
export async function onBuildComponent(service: Service, i: ButtonInteraction, log: (m: string) => void, cmdLog?: CommandLogger): Promise<void> {
  const id = parseBuildId(i.customId);
  if (!id) return;
  const started = Date.now();
  const audit = (ok: boolean, error?: string) =>
    cmdLog?.({ text: '[live] build', name: 'build', style: 'button', userId: i.user.id, userName: i.user.username, guildId: i.guildId, guildName: i.guild?.name, channelId: i.channelId, ok, error, ms: Date.now() - started });
  try {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const mine = service.linkedAccounts(i.user.id).map((p) => p.puuid);
    await i.editReply(payload(await service.liveBuild(id.platform, id.puuid, mine)));
    audit(true);
  } catch (e) {
    audit(false, (e as Error).message);
    if (!(e instanceof UserError)) log(`live build failed: ${(e as Error).stack}`);
    await i.editReply({ embeds: [errorEmbed(e)] }).catch(() => {});
  }
}
