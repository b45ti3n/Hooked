/**
 * Calls to GitHub's REST API with the workflow owner's token (a GitHub App user access
 * token), and checks of the values that go into them. Values come from users and
 * templates: a repository, a branch or a path goes into a URL, so each is checked, then
 * encoded segment by segment.
 */

export const GITHUB_API = 'https://api.github.com';
/** The REST API version the calls are written for. */
const API_VERSION = '2022-11-28';

export interface GitHubRequest {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal: AbortSignal;
}

/** GitHub answered with an error. Its message is GitHub's, never a token. */
export class GitHubApiError extends Error {
  constructor(
    readonly status: number,
    detail: string | undefined,
  ) {
    super(
      detail
        ? `GitHub answered ${status}: ${detail}`
        : `GitHub answered ${status}`,
    );
    this.name = 'GitHubApiError';
  }
}

/**
 * One request to GitHub. Resolves with the JSON body, or `undefined` when there is none
 * (`204`). Throws `GitHubApiError` on any answer that isn't a success.
 */
export async function githubFetch<T>(
  path: string,
  token: string,
  request: GitHubRequest,
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': API_VERSION,
    // GitHub refuses requests without one.
    'User-Agent': 'Hooked',
  };
  if (request.body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${GITHUB_API}${path}`, {
    method: request.method ?? 'GET',
    headers,
    body: request.body === undefined ? undefined : JSON.stringify(request.body),
    signal: request.signal,
  });
  const text = await response.text().catch(() => '');
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  if (!response.ok) {
    throw new GitHubApiError(response.status, errorDetail(response, body));
  }
  return body as T;
}

function errorDetail(response: Response, body: unknown): string | undefined {
  if (response.status === 401) return 'the access token was refused';
  if (
    response.status === 429 ||
    (response.status === 403 &&
      response.headers.get('x-ratelimit-remaining') === '0')
  ) {
    return 'rate limited, try again later';
  }
  const { message, errors } = (body ?? {}) as {
    message?: unknown;
    errors?: { message?: unknown; code?: unknown }[];
  };
  // A 422 explains itself in `errors`: "A pull request already exists"…
  const first = Array.isArray(errors) ? errors[0] : undefined;
  const reason =
    typeof first?.message === 'string'
      ? first.message
      : typeof first?.code === 'string'
        ? first.code
        : undefined;
  const parts = [message, reason].filter(
    (part): part is string => typeof part === 'string' && part !== '',
  );
  return parts.length > 0 ? parts.join(': ').slice(0, 300) : undefined;
}

/** A repository as `owner/name`, with the path that names it in the API. */
export interface Repo {
  owner: string;
  name: string;
  /** `/repos/owner/name`, encoded. */
  path: string;
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;

/** A repository written `owner/name`, as GitHub shows it. */
export function toRepo(name: string, value: unknown): Repo {
  const text = typeof value === 'string' ? value.trim() : undefined;
  const [owner, repo, ...rest] = text?.split('/') ?? [];
  if (
    owner === undefined ||
    repo === undefined ||
    rest.length > 0 ||
    !OWNER.test(owner) ||
    !REPO_NAME.test(repo) ||
    repo === '.' ||
    repo === '..'
  ) {
    throw new Error(`${name} must be a repository written owner/name`);
  }
  return {
    owner,
    name: repo,
    path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
  };
}

/** A user or organization login. */
export function toLogin(name: string, value: unknown): string {
  const login = typeof value === 'string' ? value.trim() : '';
  if (!OWNER.test(login)) throw new Error(`${name} must be a GitHub username`);
  return login;
}

/** A login, or `undefined` when absent or empty. */
export function optionalLogin(
  name: string,
  value: unknown,
): string | undefined {
  return value === undefined || value === '' ? undefined : toLogin(name, value);
}

/** Whether the text holds a control character (a line break, a NUL…), or DEL. */
function hasControlCharacter(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * A branch or tag name, as git allows it: no spaces, no control characters, none of
 * `~^:?*[\`, no `..` and no `@{`. It may hold `/` (`feature/login`).
 */
export function toRefName(name: string, value: unknown): string {
  const ref = typeof value === 'string' ? value.trim() : '';
  if (
    ref === '' ||
    ref.length > 255 ||
    hasControlCharacter(ref) ||
    /[ ~^:?*[\\]/.test(ref) ||
    ref.includes('..') ||
    ref.includes('@{') ||
    ref.includes('//') ||
    ref.startsWith('/') ||
    ref.startsWith('-') ||
    ref.endsWith('/') ||
    ref.endsWith('.') ||
    ref.endsWith('.lock')
  ) {
    throw new Error(`${name} must be a valid branch or tag name`);
  }
  return ref;
}

/** A branch or tag name, or `undefined` when absent or empty. */
export function optionalRefName(
  name: string,
  value: unknown,
): string | undefined {
  return value === undefined || value === ''
    ? undefined
    : toRefName(name, value);
}

/** Each `/`-separated segment encoded: a ref or a path keeps its slashes in a URL. */
export function encodeSegments(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

/** A path in a repository, such as `docs/notes.md`: relative, no `.` or `..` segment. */
export function toFilePath(name: string, value: unknown): string {
  const path = typeof value === 'string' ? value.trim() : '';
  const segments = path.split('/');
  if (
    path === '' ||
    path.length > 1024 ||
    hasControlCharacter(path) ||
    path.includes('\\') ||
    segments.some((s) => s === '' || s === '.' || s === '..')
  ) {
    throw new Error(
      `${name} must be a path in the repository, such as docs/a.md`,
    );
  }
  return path;
}

/** A GitHub Actions workflow: its file name (`ci.yml`) or its numeric id. */
export function toWorkflow(name: string, value: unknown): string {
  const workflow =
    typeof value === 'string'
      ? value.trim()
      : typeof value === 'number'
        ? String(value)
        : '';
  if (
    !/^\d{1,20}$/.test(workflow) &&
    !/^[\w.-]{1,200}\.ya?ml$/.test(workflow)
  ) {
    throw new Error(`${name} must be a workflow file name, such as ci.yml`);
  }
  return workflow;
}

/** The repository's default branch, read from GitHub. */
export async function defaultBranch(
  repo: Repo,
  token: string,
  signal: AbortSignal,
): Promise<string> {
  const { default_branch } = await githubFetch<{ default_branch: string }>(
    repo.path,
    token,
    { signal },
  );
  return default_branch;
}
