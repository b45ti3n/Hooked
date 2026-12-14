import { PermissionFlagsBits } from 'discord-api-types/v10';
import {
  type OwnerContext,
  PermissionDeniedError,
} from '../connector.types.js';
import { discordFetch } from './discord.api.js';

/**
 * Who may make the bot act where. The bot is shared by every Hooked user: it is in many
 * servers. A workflow may only act in, or watch, a server its owner manages, as read with
 * the owner's own token (`GET /users/@me/guilds`). Without this, naming another server's
 * channel in a workflow would make the bot act there.
 */

/** What a permission is called in Discord's settings, for error messages. */
const NAMES = new Map<bigint, string>([
  [PermissionFlagsBits.ManageGuild, 'Manage Server'],
  [PermissionFlagsBits.KickMembers, 'Kick Members'],
  [PermissionFlagsBits.BanMembers, 'Ban Members'],
  [PermissionFlagsBits.ModerateMembers, 'Timeout Members'],
]);

/** A server the owner is in, as `GET /users/@me/guilds` gives it. */
export interface OwnerGuild {
  id: string;
  name: string;
  owner: boolean;
  permissions: bigint;
}

/** The servers the owner of the token is in, by id. */
export async function ownerGuilds(
  context: OwnerContext,
): Promise<Map<string, OwnerGuild>> {
  const guilds = await discordFetch<
    { id: string; name: string; owner?: boolean; permissions?: string }[]
  >(
    '/users/@me/guilds',
    { bearer: await context.accessToken() },
    { signal: context.signal },
  );
  return new Map(
    guilds.map((guild) => [
      guild.id,
      {
        id: guild.id,
        name: guild.name,
        owner: guild.owner === true,
        permissions: BigInt(guild.permissions ?? '0'),
      },
    ]),
  );
}

/** The server's owner and administrators may do anything; others need `permission`. */
export function can(
  guild: OwnerGuild | undefined,
  permission: bigint,
): boolean {
  if (!guild) return false;
  if (guild.owner) return true;
  if (guild.permissions & PermissionFlagsBits.Administrator) return true;
  return (
    (guild.permissions & PermissionFlagsBits.ManageGuild) !== 0n &&
    (guild.permissions & permission) === permission
  );
}

/**
 * Throws unless the owner manages the server and has `permission` in it. `Manage Server`
 * is always needed: it is what adding a bot to a server takes.
 */
export async function assertOwnerCan(
  context: OwnerContext,
  guildId: string,
  permission: bigint = PermissionFlagsBits.ManageGuild,
): Promise<void> {
  const guild = (await ownerGuilds(context)).get(guildId);
  if (!can(guild, permission)) {
    const name = NAMES.get(permission) ?? 'the needed';
    throw new PermissionDeniedError(
      permission === PermissionFlagsBits.ManageGuild
        ? `You must have the Manage Server permission in the Discord server ${guildId}`
        : `You must have the Manage Server and ${name} permissions in the Discord server ${guildId}`,
    );
  }
}
