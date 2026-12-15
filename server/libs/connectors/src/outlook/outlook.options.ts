import type { Option, OptionsProvider } from '../connector.types.js';
import { graphFetch } from './outlook.api.js';

/** The choices of the Outlook params that name something in the owner's mailbox. */

interface MailFolder {
  id: string;
  displayName?: string;
}

/** Graph gives a folder list in pages of `$top`, with `@odata.nextLink` for the next. */
const PAGE = 100;
/** At most this many folders are listed. */
const MAX_FOLDERS = 500;

/**
 * The mailbox's top-level folders (Inbox, Archive, the user's own…), by name. Their ids are
 * the values: what `move_email` takes, as well as a well-known name (`archive`).
 */
const folders: OptionsProvider = async (_query, context) => {
  const options: Option[] = [];
  for (let skip = 0; skip < MAX_FOLDERS; skip += PAGE) {
    const page = await graphFetch<{
      value?: MailFolder[];
      '@odata.nextLink'?: string;
    }>(
      `/me/mailFolders?$select=id,displayName&$top=${PAGE}&$skip=${skip}`,
      context,
    );
    for (const folder of page.value ?? []) {
      options.push({
        value: folder.id,
        label: folder.displayName ?? folder.id,
      });
    }
    if (!page['@odata.nextLink']) break;
  }
  return options.sort((a, b) => a.label.localeCompare(b.label));
};

export const outlookOptions: Record<string, OptionsProvider> = { folders };
