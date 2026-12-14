import type { ReactionContext, ReactionHandler } from '../connector.types.js';
import {
  optionalText,
  requiredText,
  toBoolean,
  toInteger,
  toList,
} from '../params.js';
import {
  defaultBranch,
  encodeSegments,
  GitHubApiError,
  githubFetch,
  optionalLogin,
  optionalRefName,
  type Repo,
  toFilePath,
  toLogin,
  toRefName,
  toRepo,
} from './github.api.js';

/**
 * The REActions. Each acts as the workflow's owner, with their GitHub App user access
 * token: GitHub only lets it do what both the owner and the App may do, in the
 * repositories the App is installed on (public ones can still be read and starred).
 */

type Params = Record<string, unknown>;

/** Longest issue, pull request or comment text GitHub takes. */
const MAX_BODY = 65_536;
/** Longest title. */
const MAX_TITLE = 256;
/** A file of at most 1 MB: the Contents API's limit for one request. */
const MAX_FILE_BYTES = 1024 * 1024;

const ISSUE_NUMBER = { min: 1, max: 2_147_483_647 };

function call<T>(
  path: string,
  context: ReactionContext,
  init: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
  } = {},
): Promise<T> {
  return context
    .accessToken()
    .then((token) =>
      githubFetch<T>(path, token, { ...init, signal: context.signal }),
    );
}

function repoOf(params: Params): Repo {
  return toRepo('repo', params.repo);
}

/** `/repos/o/r/issues/12`: an issue or a pull request, which share their numbers. */
function issuePath(params: Params): string {
  const number = toInteger('number', params.number, ISSUE_NUMBER);
  return `${repoOf(params).path}/issues/${number}`;
}

interface Issue {
  number: number;
  html_url: string;
  state: string;
}

const issueOutputs = (issue: Issue) => ({
  number: issue.number,
  url: issue.html_url,
  state: issue.state,
});

const names = (list: { name: string }[]) =>
  list.map((item) => item.name).join(',');

export const githubReactions: Record<string, ReactionHandler> = {
  create_issue: async (params, context) => {
    const repo = repoOf(params);
    const issue = await call<Issue>(`${repo.path}/issues`, context, {
      method: 'POST',
      body: {
        title: requiredText('title', params.title, MAX_TITLE),
        body: optionalText('body', params.body, MAX_BODY),
        labels: toList('labels', params.labels, 100),
        assignees: toList('assignees', params.assignees, 10).map((a) =>
          toLogin('assignees', a),
        ),
      },
    });
    return issueOutputs(issue);
  },

  /** Comments on an issue or a pull request: they share their numbers. */
  comment: async (params, context) => {
    const comment = await call<{ id: number; html_url: string }>(
      `${issuePath(params)}/comments`,
      context,
      {
        method: 'POST',
        body: { body: requiredText('body', params.body, MAX_BODY) },
      },
    );
    return { commentId: comment.id, url: comment.html_url };
  },

  close_issue: async (params, context) => {
    const reason = optionalText('reason', params.reason, 20) ?? 'completed';
    if (reason !== 'completed' && reason !== 'not_planned') {
      throw new Error('reason must be completed or not_planned');
    }
    const issue = await call<Issue>(issuePath(params), context, {
      method: 'PATCH',
      body: { state: 'closed', state_reason: reason },
    });
    return issueOutputs(issue);
  },

  reopen_issue: async (params, context) => {
    const issue = await call<Issue>(issuePath(params), context, {
      method: 'PATCH',
      body: { state: 'open' },
    });
    return issueOutputs(issue);
  },

  add_labels: async (params, context) => {
    const labels = toList('labels', params.labels, 100);
    if (labels.length === 0) throw new Error('labels must name a label');
    const all = await call<{ name: string }[]>(
      `${issuePath(params)}/labels`,
      context,
      { method: 'POST', body: { labels } },
    );
    return { labels: names(all) };
  },

  remove_label: async (params, context) => {
    const label = requiredText('label', params.label, 50).trim();
    const left = await call<{ name: string }[]>(
      `${issuePath(params)}/labels/${encodeURIComponent(label)}`,
      context,
      { method: 'DELETE' },
    );
    return { labels: names(left) };
  },

  assign: async (params, context) => {
    const assignees = toList('assignees', params.assignees, 10).map((a) =>
      toLogin('assignees', a),
    );
    if (assignees.length === 0) throw new Error('assignees must name a user');
    const issue = await call<{ assignees: { login: string }[] }>(
      `${issuePath(params)}/assignees`,
      context,
      { method: 'POST', body: { assignees } },
    );
    return { assignees: issue.assignees.map((a) => a.login).join(',') };
  },

  create_pull_request: async (params, context) => {
    const repo = repoOf(params);
    const token = await context.accessToken();
    const base =
      optionalRefName('base', params.base) ??
      (await defaultBranch(repo, token, context.signal));
    const pr = await githubFetch<Issue>(`${repo.path}/pulls`, token, {
      method: 'POST',
      body: {
        title: requiredText('title', params.title, MAX_TITLE),
        head: toRefName('head', params.head),
        base,
        body: optionalText('body', params.body, MAX_BODY),
        draft: toBoolean('draft', params.draft, false),
      },
      signal: context.signal,
    });
    return issueOutputs(pr);
  },

  merge_pull_request: async (params, context) => {
    const repo = repoOf(params);
    const number = toInteger('number', params.number, ISSUE_NUMBER);
    const method = optionalText('method', params.method, 10) ?? 'merge';
    if (!['merge', 'squash', 'rebase'].includes(method)) {
      throw new Error('method must be merge, squash or rebase');
    }
    const merged = await call<{ sha: string; merged: boolean }>(
      `${repo.path}/pulls/${number}/merge`,
      context,
      {
        method: 'PUT',
        body: {
          merge_method: method,
          commit_title: optionalText(
            'commitTitle',
            params.commitTitle,
            MAX_TITLE,
          ),
        },
      },
    );
    return { sha: merged.sha, merged: merged.merged };
  },

  request_review: async (params, context) => {
    const repo = repoOf(params);
    const number = toInteger('number', params.number, ISSUE_NUMBER);
    const reviewers = toList('reviewers', params.reviewers, 15).map((r) =>
      toLogin('reviewers', r),
    );
    const teams = toList('teamReviewers', params.teamReviewers, 15);
    if (reviewers.length === 0 && teams.length === 0) {
      throw new Error('Name at least one reviewer or team');
    }
    const pr = await call<{
      requested_reviewers?: { login: string }[];
      html_url: string;
    }>(`${repo.path}/pulls/${number}/requested_reviewers`, context, {
      method: 'POST',
      body: { reviewers, team_reviewers: teams },
    });
    return {
      url: pr.html_url,
      reviewers: (pr.requested_reviewers ?? []).map((r) => r.login).join(','),
    };
  },

  /** A branch from the head of another one, the default branch when none is named. */
  create_branch: async (params, context) => {
    const repo = repoOf(params);
    const branch = toRefName('branch', params.branch);
    const token = await context.accessToken();
    const from =
      optionalRefName('from', params.from) ??
      (await defaultBranch(repo, token, context.signal));
    const base = await githubFetch<{ object: { sha: string } }>(
      `${repo.path}/git/ref/heads/${encodeSegments(from)}`,
      token,
      { signal: context.signal },
    );
    await githubFetch(`${repo.path}/git/refs`, token, {
      method: 'POST',
      body: { ref: `refs/heads/${branch}`, sha: base.object.sha },
      signal: context.signal,
    });
    return {
      branch,
      sha: base.object.sha,
      url: `https://github.com/${repo.owner}/${repo.name}/tree/${encodeSegments(branch)}`,
    };
  },

  /** Writes a whole file: creates it, or replaces its content when it exists. */
  create_or_update_file: async (params, context) => {
    const repo = repoOf(params);
    const path = toFilePath('path', params.path);
    const content =
      typeof params.content === 'string' ? params.content : undefined;
    if (content === undefined) throw new Error('content must be a string');
    if (Buffer.byteLength(content) > MAX_FILE_BYTES) {
      throw new Error('content must be at most 1 MB');
    }
    const message = requiredText('message', params.message, 1000);
    const branch = optionalRefName('branch', params.branch);
    const token = await context.accessToken();
    const filePath = `${repo.path}/contents/${encodeSegments(path)}`;

    let sha: string | undefined;
    try {
      const existing = await githubFetch<
        { type?: string; sha?: string } | unknown[]
      >(
        branch ? `${filePath}?ref=${encodeURIComponent(branch)}` : filePath,
        token,
        { signal: context.signal },
      );
      if (Array.isArray(existing) || existing.type !== 'file') {
        throw new Error(`${path} is a folder, not a file`);
      }
      sha = existing.sha;
    } catch (error) {
      if (!(error instanceof GitHubApiError && error.status === 404))
        throw error;
    }

    const written = await githubFetch<{
      content: { html_url: string };
      commit: { sha: string };
    }>(filePath, token, {
      method: 'PUT',
      body: {
        message,
        content: Buffer.from(content).toString('base64'),
        ...(branch ? { branch } : {}),
        ...(sha ? { sha } : {}),
      },
      signal: context.signal,
    });
    return {
      created: sha === undefined,
      commitSha: written.commit.sha,
      url: written.content.html_url,
    };
  },

  create_repo: async (params, context) => {
    const name = requiredText('name', params.name, 100).trim();
    if (
      !/^[A-Za-z0-9._-]{1,100}$/.test(name) ||
      name === '.' ||
      name === '..'
    ) {
      throw new Error('name may only hold letters, digits, ., - and _');
    }
    const org = optionalLogin('org', params.org);
    const repo = await call<{
      full_name: string;
      html_url: string;
      clone_url: string;
    }>(
      org ? `/orgs/${encodeURIComponent(org)}/repos` : '/user/repos',
      context,
      {
        method: 'POST',
        body: {
          name,
          description: optionalText('description', params.description, 350),
          private: toBoolean('private', params.private, true),
          auto_init: toBoolean('autoInit', params.autoInit, true),
        },
      },
    );
    return {
      repo: repo.full_name,
      url: repo.html_url,
      cloneUrl: repo.clone_url,
    };
  },

  star_repo: async (params, context) => {
    const repo = repoOf(params);
    await call(
      `/user/starred/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`,
      context,
      { method: 'PUT' },
    );
    return { repo: `${repo.owner}/${repo.name}` };
  },

  /** Invites a user: they become a collaborator when they accept. */
  add_collaborator: async (params, context) => {
    const repo = repoOf(params);
    const username = toLogin('username', params.username);
    const permission =
      optionalText('permission', params.permission, 10) ?? 'push';
    if (!['pull', 'triage', 'push', 'maintain', 'admin'].includes(permission)) {
      throw new Error(
        'permission must be pull, triage, push, maintain or admin',
      );
    }
    const invitation = await call<{ id: number; html_url: string } | undefined>(
      `${repo.path}/collaborators/${encodeURIComponent(username)}`,
      context,
      { method: 'PUT', body: { permission } },
    );
    return {
      invited: invitation !== undefined,
      invitationUrl: invitation?.html_url ?? '',
    };
  },
};
