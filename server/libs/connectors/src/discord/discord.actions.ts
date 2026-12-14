import type {
  ActionListener,
  PushEvent,
  TriggerEvent,
} from '../connector.types.js';
import { DISCORD_EVENTS as E } from './discord.events.js';
import { toEmoji } from './discord.reactions.js';

/**
 * The Actions: each listens to some event types and keeps the events that pass the
 * trigger's filters. The server (`guildId`) is already checked by the dispatcher, which
 * routes an event only to the workflows of its server; it is checked here again. An empty
 * filter is no filter: forms send `''` for a field left blank.
 */

type Params = Record<string, unknown>;

/** A filter's value, or `undefined` when it is not set. */
function filter(params: Params, name: string): string | undefined {
  const value = params[name];
  return typeof value === 'string' && value.trim() !== ''
    ? value.trim()
    : undefined;
}

function sameIfSet(params: Params, name: string, actual: unknown): boolean {
  const expected = filter(params, name);
  return expected === undefined || expected === actual;
}

/** A listener of `events` that keeps what passes `accept`, in the trigger's server. */
function listener(
  events: string[],
  accept: (params: Params, data: Record<string, unknown>) => boolean = () =>
    true,
): ActionListener {
  return {
    events,
    match(params: Params, event: PushEvent): TriggerEvent | null {
      if (params.guildId !== event.scope) return null;
      if (!accept(params, event.data)) return null;
      return { key: event.key, payload: event.data };
    },
  };
}

/** The filters of the message Actions. Bots are left out unless `ignoreBots` is false. */
function messageFilters(
  params: Params,
  data: Record<string, unknown>,
): boolean {
  if (!sameIfSet(params, 'channelId', data.channelId)) return false;
  if (!sameIfSet(params, 'authorId', data.authorId)) return false;
  if (params.ignoreBots !== false && data.authorIsBot === true) return false;
  const keyword = filter(params, 'keyword');
  return (
    keyword === undefined ||
    String(data.content).toLowerCase().includes(keyword.toLowerCase())
  );
}

function reactionFilters(
  params: Params,
  data: Record<string, unknown>,
): boolean {
  if (!sameIfSet(params, 'channelId', data.channelId)) return false;
  const emoji = filter(params, 'emoji');
  if (emoji === undefined) return true;
  try {
    return toEmoji(emoji) === data.emoji;
  } catch {
    return false;
  }
}

export const discordListeners: Record<string, ActionListener> = {
  new_message: listener([E.messageCreate], messageFilters),
  message_edited: listener([E.messageUpdate], messageFilters),
  message_deleted: listener([E.messageDelete], (params, data) =>
    sameIfSet(params, 'channelId', data.channelId),
  ),
  reaction_added: listener([E.reactionAdd], reactionFilters),
  reaction_removed: listener([E.reactionRemove], reactionFilters),
  member_joined: listener([E.memberAdd]),
  member_left: listener([E.memberRemove]),
  slash_command: listener(
    [E.slashCommand],
    (params, data) => filter(params, 'command')?.toLowerCase() === data.command,
  ),
  button_clicked: listener(
    [E.buttonClick],
    (params, data) => filter(params, 'buttonId') === data.buttonId,
  ),
  voice_joined: listener([E.voiceJoin], (params, data) =>
    sameIfSet(params, 'voiceChannelId', data.channelId),
  ),
  voice_left: listener([E.voiceLeave], (params, data) =>
    sameIfSet(params, 'voiceChannelId', data.channelId),
  ),
};
