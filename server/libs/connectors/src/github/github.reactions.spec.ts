import type { ReactionContext } from '../connector.types.js';
import { githubConnector } from './github.connector.js';

const API = 'https://api.github.com';
const REPO = `${API}/repos/octo-org/website`;

const context: ReactionContext = {
  accessToken: async () => 'user-token',
  signal: new AbortController().signal,
};
const run = (id: string, params: Record<string, unknown>) =>
  githubConnector.reactions[id](
    { repo: 'octo-org/website', ...params },
    context,
  );

type Call = [string, RequestInit];
const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

describe('GitHub reactions', () => {
  const fetchMock = vi.fn();
  const calls = () =>
    (fetchMock.mock.calls as Call[]).map(([url, init]) => [
      init.method ?? 'GET',
      url,
    ]);
  const sent = (index: number) =>
    JSON.parse(
      (fetchMock.mock.calls as Call[])[index][1].body as string,
    ) as Record<string, unknown>;

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('creates an issue as the user, with labels and assignees from comma lists', async () => {
    fetchMock.mockResolvedValue(
      json(201, {
        number: 7,
        html_url: 'https://github.com/o/i/7',
        state: 'open',
      }),
    );
    await expect(
      run('create_issue', {
        title: 'Deploy failed',
        body: 'See the run',
        labels: 'bug, ci',
        assignees: 'octocat',
      }),
    ).resolves.toEqual({
      number: 7,
      url: 'https://github.com/o/i/7',
      state: 'open',
    });

    const [url, init] = fetchMock.mock.calls[0] as Call;
    expect(url).toBe(`${REPO}/issues`);
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer user-token',
      Accept: 'application/vnd.github+json',
    });
    expect(sent(0)).toEqual({
      title: 'Deploy failed',
      body: 'See the run',
      labels: ['bug', 'ci'],
      assignees: ['octocat'],
    });
  });

  it('comments on an issue or a pull request, its number templated as text', async () => {
    fetchMock.mockResolvedValue(json(201, { id: 3, html_url: 'c' }));
    await expect(
      run('comment', { number: '42', body: 'Thanks!' }),
    ).resolves.toEqual({
      commentId: 3,
      url: 'c',
    });
    expect(calls()).toEqual([['POST', `${REPO}/issues/42/comments`]]);
  });

  it('refuses a repository, a number or a label GitHub would not take, before calling', async () => {
    await expect(
      run('comment', { repo: '../../user', number: 1, body: 'x' }),
    ).rejects.toThrow('repo must be a repository written owner/name');
    await expect(run('comment', { number: 'one', body: 'x' })).rejects.toThrow(
      'number must be an integer',
    );
    await expect(
      run('close_issue', { number: 1, reason: 'bored' }),
    ).rejects.toThrow('reason must be completed or not_planned');
    await expect(run('create_branch', { branch: 'a..b' })).rejects.toThrow(
      'branch must be a valid branch or tag name',
    );
    await expect(
      run('create_or_update_file', {
        path: '../secrets',
        content: 'x',
        message: 'm',
      }),
    ).rejects.toThrow('path must be a path in the repository');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('closes with a reason, reopens, and encodes a label in the path', async () => {
    fetchMock.mockImplementation(async () =>
      json(200, { number: 1, html_url: 'u', state: 'closed' }),
    );
    await run('close_issue', { number: 1, reason: 'not_planned' });
    expect(sent(0)).toEqual({ state: 'closed', state_reason: 'not_planned' });
    await run('reopen_issue', { number: 1 });
    expect(sent(1)).toEqual({ state: 'open' });

    fetchMock.mockResolvedValue(json(200, [{ name: 'bug' }]));
    await expect(
      run('remove_label', { number: 1, label: 'needs review' }),
    ).resolves.toEqual({
      labels: 'bug',
    });
    expect(calls()[2]).toEqual([
      'DELETE',
      `${REPO}/issues/1/labels/needs%20review`,
    ]);
  });

  it('opens a pull request into the default branch when no base is given', async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, { default_branch: 'trunk' }))
      .mockResolvedValueOnce(
        json(201, { number: 8, html_url: 'p', state: 'open' }),
      );
    await run('create_pull_request', {
      title: 'Bump',
      head: 'bump',
      draft: 'true',
    });
    expect(calls()).toEqual([
      ['GET', REPO],
      ['POST', `${REPO}/pulls`],
    ]);
    expect(sent(1)).toEqual({
      title: 'Bump',
      head: 'bump',
      base: 'trunk',
      draft: true,
    });
  });

  it("passes GitHub's reason on when it refuses", async () => {
    fetchMock.mockResolvedValue(
      json(405, { message: 'Pull Request is not mergeable' }),
    );
    await expect(run('merge_pull_request', { number: 8 })).rejects.toThrow(
      'GitHub answered 405: Pull Request is not mergeable',
    );
    fetchMock.mockResolvedValue(
      json(422, {
        message: 'Validation Failed',
        errors: [{ message: 'A pull request already exists for o:bump.' }],
      }),
    );
    await expect(
      run('create_pull_request', { title: 't', head: 'bump', base: 'main' }),
    ).rejects.toThrow(
      'Validation Failed: A pull request already exists for o:bump.',
    );
  });

  it('never puts the token in an error', async () => {
    fetchMock.mockResolvedValue(json(401, { message: 'Bad credentials' }));
    const error = (await run('star_repo', {}).catch(
      (e: unknown) => e,
    )) as Error;
    expect(error.message).toBe(
      'GitHub answered 401: the access token was refused',
    );
    expect(error.message).not.toContain('user-token');
  });

  it('creates a branch from the head of another one', async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, { object: { sha: 'abc' } }))
      .mockResolvedValueOnce(json(201, {}));
    await expect(
      run('create_branch', { branch: 'feature/x', from: 'release/1' }),
    ).resolves.toEqual({
      branch: 'feature/x',
      sha: 'abc',
      url: 'https://github.com/octo-org/website/tree/feature/x',
    });
    expect(calls()).toEqual([
      ['GET', `${REPO}/git/ref/heads/release/1`],
      ['POST', `${REPO}/git/refs`],
    ]);
    expect(sent(1)).toEqual({ ref: 'refs/heads/feature/x', sha: 'abc' });
  });

  it('creates a file that does not exist yet', async () => {
    fetchMock
      .mockResolvedValueOnce(json(404, { message: 'Not Found' }))
      .mockResolvedValueOnce(
        json(201, { content: { html_url: 'f' }, commit: { sha: 'c1' } }),
      );
    await expect(
      run('create_or_update_file', {
        path: 'docs/a b.md',
        content: 'héllo',
        message: 'Add',
      }),
    ).resolves.toEqual({ created: true, commitSha: 'c1', url: 'f' });
    expect(calls()).toEqual([
      ['GET', `${REPO}/contents/docs/a%20b.md`],
      ['PUT', `${REPO}/contents/docs/a%20b.md`],
    ]);
    expect(sent(1)).toEqual({
      message: 'Add',
      content: Buffer.from('héllo').toString('base64'),
    });
  });

  it('replaces a file that exists, on the branch given', async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, { type: 'file', sha: 'old' }))
      .mockResolvedValueOnce(
        json(200, { content: { html_url: 'f' }, commit: { sha: 'c2' } }),
      );
    await expect(
      run('create_or_update_file', {
        path: 'a.md',
        content: 'x',
        message: 'm',
        branch: 'dev',
      }),
    ).resolves.toMatchObject({ created: false });
    expect(calls()[0]).toEqual(['GET', `${REPO}/contents/a.md?ref=dev`]);
    expect(sent(1)).toMatchObject({ branch: 'dev', sha: 'old' });
  });

  it('starts a workflow with JSON inputs, and refuses inputs that are not an object', async () => {
    fetchMock.mockResolvedValue(json(204));
    await expect(
      run('dispatch_workflow', {
        workflow: 'deploy.yml',
        ref: 'main',
        inputs: '{"environment": "prod"}',
      }),
    ).resolves.toEqual({ workflow: 'deploy.yml', ref: 'main' });
    expect(calls()).toEqual([
      ['POST', `${REPO}/actions/workflows/deploy.yml/dispatches`],
    ]);
    expect(sent(0)).toEqual({ ref: 'main', inputs: { environment: 'prod' } });

    await expect(
      run('dispatch_workflow', {
        workflow: 'deploy.yml',
        ref: 'main',
        inputs: '[1]',
      }),
    ).rejects.toThrow('inputs must be a JSON object');
    await expect(
      run('dispatch_workflow', { workflow: '../x' }),
    ).rejects.toThrow('workflow must be a workflow file name');
  });

  it('sends a repository dispatch with its payload', async () => {
    fetchMock.mockResolvedValue(json(204));
    await run('repository_dispatch', {
      eventType: 'deploy',
      payload: '{"sha":"abc"}',
    });
    expect(sent(0)).toEqual({
      event_type: 'deploy',
      client_payload: { sha: 'abc' },
    });
  });

  it('creates a private repository with a README by default, in an organization when named', async () => {
    fetchMock.mockResolvedValue(
      json(201, { full_name: 'octo-org/new', html_url: 'h', clone_url: 'c' }),
    );
    await expect(
      run('create_repo', { repo: undefined, name: 'new', org: 'octo-org' }),
    ).resolves.toEqual({
      repo: 'octo-org/new',
      url: 'h',
      cloneUrl: 'c',
    });
    expect(calls()).toEqual([['POST', `${API}/orgs/octo-org/repos`]]);
    expect(sent(0)).toEqual({ name: 'new', private: true, auto_init: true });
  });

  it('creates a secret gist by default', async () => {
    fetchMock.mockResolvedValue(json(201, { id: 'g1', html_url: 'g' }));
    await run('create_gist', { filename: 'notes.md', content: '# Notes' });
    expect(calls()).toEqual([['POST', `${API}/gists`]]);
    expect(sent(0)).toEqual({
      public: false,
      files: { 'notes.md': { content: '# Notes' } },
    });
  });

  it('forks and stars any repository', async () => {
    fetchMock.mockResolvedValueOnce(
      json(202, { full_name: 'me/website', html_url: 'f' }),
    );
    await expect(run('fork_repo', {})).resolves.toEqual({
      repo: 'me/website',
      url: 'f',
    });
    fetchMock.mockResolvedValueOnce(json(204));
    await expect(run('star_repo', {})).resolves.toEqual({
      repo: 'octo-org/website',
    });
    expect(calls()).toEqual([
      ['POST', `${REPO}/forks`],
      ['PUT', `${API}/user/starred/octo-org/website`],
    ]);
  });

  it('invites a collaborator, and tells when they already had access', async () => {
    fetchMock.mockResolvedValueOnce(json(201, { id: 1, html_url: 'i' }));
    await expect(
      run('add_collaborator', { username: 'hubot' }),
    ).resolves.toEqual({
      invited: true,
      invitationUrl: 'i',
    });
    expect(sent(0)).toEqual({ permission: 'push' });
    fetchMock.mockResolvedValueOnce(json(204));
    await expect(
      run('add_collaborator', { username: 'hubot', permission: 'admin' }),
    ).resolves.toEqual({ invited: false, invitationUrl: '' });
    await expect(
      run('add_collaborator', { username: 'hubot', permission: 'owner' }),
    ).rejects.toThrow('permission must be');
  });

  it('requests reviews from people and teams, and needs at least one', async () => {
    fetchMock.mockResolvedValue(
      json(201, { html_url: 'p', requested_reviewers: [{ login: 'hubot' }] }),
    );
    await expect(
      run('request_review', {
        number: 3,
        reviewers: 'hubot',
        teamReviewers: 'core',
      }),
    ).resolves.toEqual({ url: 'p', reviewers: 'hubot' });
    expect(sent(0)).toEqual({ reviewers: ['hubot'], team_reviewers: ['core'] });
    await expect(run('request_review', { number: 3 })).rejects.toThrow(
      'Name at least one reviewer or team',
    );
  });
});
