import { GatewayIntentBits, PermissionFlagsBits } from 'discord-api-types/v10';
import { botAuth, discordFetch } from './discord.api.js';

/**
 * What the worker's Gateway connection needs from Discord, besides the events: answering
 * interactions and declaring the slash commands.
 */

/**
 * The Gateway events the Actions need. Server Members and Message Content are privileged:
 * they must be switched on in the Developer Portal (Bot page), or Discord closes the
 * connection with 4014.
 */
export const DISCORD_INTENTS =
  GatewayIntentBits.Guilds |
  GatewayIntentBits.GuildMembers |
  GatewayIntentBits.GuildVoiceStates |
  GatewayIntentBits.GuildMessages |
  GatewayIntentBits.GuildMessageReactions |
  GatewayIntentBits.MessageContent;

/** What the bot asks for when a user adds it to a server: what the REActions do. */
export const DISCORD_BOT_PERMISSIONS =
  PermissionFlagsBits.ViewChannel |
  PermissionFlagsBits.SendMessages |
  PermissionFlagsBits.EmbedLinks |
  PermissionFlagsBits.ReadMessageHistory |
  PermissionFlagsBits.AddReactions |
  PermissionFlagsBits.ManageMessages |
  PermissionFlagsBits.PinMessages |
  PermissionFlagsBits.KickMembers |
  PermissionFlagsBits.BanMembers |
  PermissionFlagsBits.ModerateMembers;

/** A slash command of a server: its name, a description, and one optional `text` option. */
export interface SlashCommand {
  name: string;
  description: string;
}

/** A valid slash command name, lower case, as Discord requires. */
export const SLASH_COMMAND_NAME = /^[-_a-z0-9]{1,32}$/;

/** Replaces every command the bot has in the server with `commands`. */
export async function overwriteGuildCommands(
  botToken: string | undefined,
  applicationId: string,
  guildId: string,
  commands: SlashCommand[],
  signal: AbortSignal,
): Promise<void> {
  await discordFetch(
    `/applications/${applicationId}/guilds/${guildId}/commands`,
    botAuth(botToken),
    {
      method: 'PUT',
      body: commands.map((command) => ({
        name: command.name,
        description:
          command.description.slice(0, 100) || 'Starts a Hooked workflow',
        // CHAT_INPUT (1), with an optional STRING (3) option.
        type: 1,
        options: [
          {
            type: 3,
            name: 'text',
            description: 'Passed to the workflow',
            required: false,
          },
        ],
      })),
      signal,
    },
  );
}

/** How the bot answers an interaction within Discord's 3 seconds. */
export type InteractionAnswer =
  /** A message only the user sees. */
  | { kind: 'ephemeral'; content: string }
  /** For a button: nothing visible changes. */
  | { kind: 'acknowledge' };

/**
 * Answers an interaction. The interaction's token in the path is the credential: no bot
 * token needed.
 */
export async function answerInteraction(
  interactionId: string,
  interactionToken: string,
  answer: InteractionAnswer,
  signal: AbortSignal,
): Promise<void> {
  const body =
    answer.kind === 'ephemeral'
      ? // CHANNEL_MESSAGE_WITH_SOURCE (4), EPHEMERAL (64).
        { type: 4, data: { content: answer.content.slice(0, 2000), flags: 64 } }
      : // DEFERRED_UPDATE_MESSAGE (6).
        { type: 6 };
  const response = await fetch(
    `https://discord.com/api/v10/interactions/${encodeURIComponent(interactionId)}/${encodeURIComponent(interactionToken)}/callback`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    },
  );
  if (!response.ok) {
    throw new Error(`Discord answered ${response.status} to the interaction`);
  }
}
