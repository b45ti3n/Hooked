import type {
  Option,
  OptionsProvider,
  OwnerContext,
} from '../connector.types.js';
import { githubFetch } from './github.api.js';

/** At most this many pages of 100 are read: 1000 repositories. */
const MAX_PAGES = 10;

/** Every item of a paginated list, `pick` taking the items out of a page. */
async function allPages<P, T>(
  path: string,
  context: OwnerContext,
  pick: (page: P) => T[],
): Promise<T[]> {
  const token = await context.accessToken();
  const items: T[] = [];
  const separator = path.includes('?') ? '&' : '?';
  for (let page = 1; page <= MAX_PAGES; page++) {
    const batch = pick(
      await githubFetch<P>(
        `${path}${separator}per_page=100&page=${page}`,
        token,
        {
          signal: context.signal,
        },
      ),
    );
    items.push(...batch);
    if (batch.length < 100) break;
  }
  return items;
}

/** The choices of the `x-options` params of the GitHub Actions and REActions. */
export const githubOptions: Record<string, OptionsProvider> = {
  /**
   * The repositories the Hooked App is installed on that the owner can see: the only ones
   * whose events reach Hooked, and where the REActions can act.
   */
  repos: async (_query, context): Promise<Option[]> => {
    const installations = await allPages(
      '/user/installations',
      context,
      (page: { installations: { id: number }[] }) => page.installations,
    );
    const names = new Set<string>();
    for (const installation of installations) {
      const repos = await allPages(
        `/user/installations/${installation.id}/repositories`,
        context,
        (page: { repositories: { full_name: string }[] }) => page.repositories,
      );
      for (const repo of repos) names.add(repo.full_name);
    }
    return [...names]
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({ value: name, label: name }));
  },
};
