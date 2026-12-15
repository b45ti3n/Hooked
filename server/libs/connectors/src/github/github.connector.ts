import type { Connector, OwnerContext } from '../connector.types.js';
import { type GitHubAccess, githubListeners } from './github.actions.js';
import { GitHubApiError, githubFetch, toRepo } from './github.api.js';
import { githubOptions } from './github.options.js';
import { githubReactions } from './github.reactions.js';

/**
 * GitHub, through the Hooked GitHub App. The user connects GitHub with OAuth (a user access
 * token of the App) and installs the App on the repositories Hooked may use. The Actions are
 * pushed: GitHub sends the webhooks of every installation to the API
 * (`POST /api/v1/webhooks/github`), never polled. The REActions act as the user.
 */

/** A GitHub App asks for no scopes: its permissions are set in its settings. */
export const GITHUB_SCOPES: string[] = [];

/** The permission each access needs, as `GET /repos/{owner}/{repo}` gives them. */
const PERMISSION: Record<GitHubAccess, 'pull' | 'push' | 'admin'> = {
  read: 'pull',
  write: 'push',
  admin: 'admin',
};

/**
 * Whether the owner has `access` to the repository, as their own token says. A repository
 * they can't see answers 404: no.
 */
export async function canAccessRepo(
  scope: string,
  context: OwnerContext,
  access: string = 'read',
): Promise<boolean> {
  const permission = PERMISSION[access as GitHubAccess];
  if (!permission) return false;
  const repo = toRepo('repo', scope);
  try {
    const found = await githubFetch<{
      permissions?: Partial<Record<'pull' | 'push' | 'admin', boolean>>;
    }>(repo.path, await context.accessToken(), { signal: context.signal });
    return found.permissions?.[permission] === true;
  } catch (error) {
    if (error instanceof GitHubApiError && error.status === 404) return false;
    throw error;
  }
}

export const githubConnector: Connector = {
  serviceId: 'github',
  auth: { provider: 'github', scopes: GITHUB_SCOPES },
  listeners: githubListeners,
  push: { kind: 'param', scopeParam: 'repo', canWatch: canAccessRepo },
  options: githubOptions,
  reactions: githubReactions,
};
