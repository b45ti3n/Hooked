import { GITHUB_EVENTS, toGitHubPushEvents } from './github.events.js';

const repository = {
  full_name: 'Octo-Org/Website',
  html_url: 'https://github.com/Octo-Org/Website',
  stargazers_count: 128,
  forks_count: 12,
};
const sender = { login: 'octocat' };
const context = { deliveryId: 'd-1', appSlug: 'area-app' };

const pullRequest = {
  number: 42,
  title: 'Add a dark theme',
  body: null,
  html_url: 'https://github.com/Octo-Org/Website/pull/42',
  user: { login: 'hubot' },
  state: 'open',
  draft: false,
  merged: false,
  base: { ref: 'main' },
  head: { ref: 'dark-theme', sha: 'abc' },
};
const issue = {
  number: 40,
  title: 'Too bright',
  body: 'Please',
  html_url: 'https://github.com/Octo-Org/Website/issues/40',
  user: { login: 'hubot' },
  state: 'open',
  labels: [{ name: 'bug' }, { name: 'ui' }],
};

const one = (name: string, payload: Record<string, unknown>) => {
  const events = toGitHubPushEvents(
    name,
    { repository, sender, ...payload },
    context,
  );
  expect(events).toHaveLength(1);
  return events[0];
};
const none = (name: string, payload: Record<string, unknown>) =>
  expect(
    toGitHubPushEvents(name, { repository, sender, ...payload }, context),
  ).toEqual([]);

describe('toGitHubPushEvents', () => {
  it('scopes by repository in lower case, keyed by the delivery', () => {
    const event = one('star', {
      action: 'created',
      starred_at: '2026-12-07T08:00:00Z',
    });
    expect(event).toEqual({
      type: GITHUB_EVENTS.starred,
      key: 'delivery:d-1',
      scope: 'octo-org/website',
      data: {
        repo: 'Octo-Org/Website',
        repoUrl: 'https://github.com/Octo-Org/Website',
        sender: 'octocat',
        starredAt: '2026-12-07T08:00:00Z',
        stars: 128,
      },
    });
  });

  it('ignores what is outside a repository, a ping, and what is not an object', () => {
    expect(toGitHubPushEvents('star', { action: 'created' }, context)).toEqual(
      [],
    );
    expect(
      toGitHubPushEvents('ping', { repository, zen: 'Hi' }, context),
    ).toEqual([]);
    expect(toGitHubPushEvents('push', null, context)).toEqual([]);
  });

  it('gives a push to a branch, not a tag push nor a deleted branch', () => {
    const event = one('push', {
      ref: 'refs/heads/feature/login',
      before: 'a',
      after: 'b',
      commits: [{}, {}],
      head_commit: {
        id: 'b',
        message: 'Fix',
        url: 'u',
        author: { name: 'Mona' },
      },
      pusher: { name: 'octocat' },
      compare: 'c',
    });
    expect(event.type).toBe(GITHUB_EVENTS.push);
    expect(event.data).toMatchObject({
      branch: 'feature/login',
      commitCount: 2,
      headCommitMessage: 'Fix',
      headCommitAuthor: 'Mona',
      forced: false,
    });
    none('push', { ref: 'refs/tags/v1' });
    none('push', { ref: 'refs/heads/old', deleted: true, head_commit: null });
  });

  it('tells branches and tags created or deleted', () => {
    expect(one('create', { ref: 'v1.0', ref_type: 'tag' })).toMatchObject({
      type: GITHUB_EVENTS.refCreated,
      data: { refType: 'tag', ref: 'v1.0' },
    });
    expect(one('delete', { ref: 'old', ref_type: 'branch' }).type).toBe(
      GITHUB_EVENTS.refDeleted,
    );
  });

  it('tells a merged pull request from one closed without merging', () => {
    const closed = one('pull_request', {
      action: 'closed',
      pull_request: pullRequest,
    });
    expect(closed.type).toBe(GITHUB_EVENTS.pullRequestClosed);
    expect(closed.data).toMatchObject({
      number: 42,
      body: '',
      baseBranch: 'main',
    });

    const merged = one('pull_request', {
      action: 'closed',
      pull_request: {
        ...pullRequest,
        merged: true,
        merged_by: { login: 'octocat' },
        merge_commit_sha: 'm',
      },
    });
    expect(merged.type).toBe(GITHUB_EVENTS.pullRequestMerged);
    expect(merged.data).toMatchObject({
      mergedBy: 'octocat',
      mergeCommitSha: 'm',
    });
  });

  it('maps the other pull request activities, and ignores the rest', () => {
    const type = (payload: Record<string, unknown>) =>
      one('pull_request', { pull_request: pullRequest, ...payload });
    expect(type({ action: 'opened' }).type).toBe(
      GITHUB_EVENTS.pullRequestOpened,
    );
    expect(type({ action: 'synchronize' }).data.change).toBe('commits');
    expect(type({ action: 'edited' }).data.change).toBe('edited');
    expect(type({ action: 'labeled', label: { name: 'ui' } }).data.label).toBe(
      'ui',
    );
    expect(
      type({
        action: 'review_requested',
        requested_reviewer: { login: 'hubot' },
      }).data,
    ).toMatchObject({ reviewer: 'hubot', reviewerIsTeam: false });
    expect(
      type({ action: 'review_requested', requested_team: { slug: 'core' } })
        .data,
    ).toMatchObject({ reviewer: 'core', reviewerIsTeam: true });
    none('pull_request', { action: 'assigned', pull_request: pullRequest });
  });

  it('gives a submitted review with its outcome in lower case', () => {
    const event = one('pull_request_review', {
      action: 'submitted',
      pull_request: pullRequest,
      review: {
        user: { login: 'hubot' },
        state: 'APPROVED',
        body: 'ok',
        html_url: 'r',
      },
    });
    expect(event.type).toBe(GITHUB_EVENTS.reviewSubmitted);
    expect(event.data).toMatchObject({
      reviewer: 'hubot',
      reviewState: 'approved',
    });
    none('pull_request_review', {
      action: 'dismissed',
      pull_request: pullRequest,
      review: {},
    });
  });

  it('maps the issue activities, with the labels as a list', () => {
    const opened = one('issues', { action: 'opened', issue });
    expect(opened.type).toBe(GITHUB_EVENTS.issueOpened);
    expect(opened.data.labels).toBe('bug,ui');
    expect(
      one('issues', {
        action: 'closed',
        issue: { ...issue, state_reason: 'not_planned' },
      }).data.stateReason,
    ).toBe('not_planned');
    expect(one('issues', { action: 'reopened', issue }).type).toBe(
      GITHUB_EVENTS.issueReopened,
    );
    expect(
      one('issues', { action: 'assigned', issue, assignee: { login: 'mona' } })
        .data.assignee,
    ).toBe('mona');
    expect(
      one('issues', { action: 'labeled', issue, label: { name: 'bug' } }).data
        .label,
    ).toBe('bug');
  });

  it('tells a comment on a pull request from one on an issue', () => {
    const comment = {
      id: 7,
      body: 'Nice',
      html_url: 'c',
      user: { login: 'mona' },
    };
    expect(
      one('issue_comment', { action: 'created', issue, comment }).data,
    ).toMatchObject({
      isPullRequest: false,
      body: 'Nice',
      author: 'mona',
      commentId: 7,
    });
    expect(
      one('issue_comment', {
        action: 'created',
        issue: { ...issue, pull_request: { url: 'x' } },
        comment,
      }).data.isPullRequest,
    ).toBe(true);
    none('issue_comment', { action: 'edited', issue, comment });
  });

  it('starts nothing for what the Hooked App did in a user’s name, so no loops', () => {
    const viaArea = { performed_via_github_app: { slug: 'area-app' } };
    none('issues', { action: 'opened', issue: { ...issue, ...viaArea } });
    none('issue_comment', {
      action: 'created',
      issue,
      comment: { id: 1, body: 'x', ...viaArea },
    });
    none('pull_request', {
      action: 'opened',
      pull_request: { ...pullRequest, ...viaArea },
    });
    // Another App's issue still counts.
    one('issues', {
      action: 'opened',
      issue: { ...issue, performed_via_github_app: { slug: 'other' } },
    });
  });

  it('gives a completed workflow run with its file name', () => {
    const event = one('workflow_run', {
      action: 'completed',
      workflow_run: {
        id: 1,
        name: 'CI',
        path: '.github/workflows/ci.yml',
        run_number: 5,
        conclusion: 'failure',
        head_branch: 'main',
        head_sha: 's',
        event: 'push',
        html_url: 'u',
        actor: { login: 'octocat' },
      },
    });
    expect(event.data).toMatchObject({
      workflow: 'CI',
      workflowFile: 'ci.yml',
      conclusion: 'failure',
      branch: 'main',
    });
    none('workflow_run', { action: 'requested', workflow_run: {} });
  });

  it('maps releases, forks and deployment statuses', () => {
    expect(
      one('release', {
        action: 'published',
        release: {
          tag_name: 'v1',
          name: null,
          prerelease: true,
          author: sender,
        },
      }).data,
    ).toMatchObject({ tag: 'v1', name: '', prerelease: true });
    none('release', { action: 'created', release: { tag_name: 'v1' } });
    expect(
      one('fork', { forkee: { full_name: 'hubot/website', html_url: 'f' } })
        .data,
    ).toMatchObject({ fork: 'hubot/website', forks: 12 });
    expect(
      one('deployment_status', {
        deployment_status: {
          state: 'success',
          environment: 'production',
          target_url: 't',
        },
        deployment: { id: 3, ref: 'main', sha: 's' },
      }).data,
    ).toMatchObject({
      state: 'success',
      environment: 'production',
      url: 't',
      deploymentId: 3,
    });
  });

  it('maps the three kinds of alerts when created, never with a secret', () => {
    expect(
      one('dependabot_alert', {
        action: 'created',
        alert: {
          number: 1,
          security_advisory: { severity: 'HIGH', summary: 's' },
          dependency: { package: { name: 'lodash', ecosystem: 'npm' } },
        },
      }).data,
    ).toMatchObject({ severity: 'high', package: 'lodash' });
    expect(
      one('code_scanning_alert', {
        action: 'created',
        alert: {
          number: 2,
          rule: { id: 'js/xss', severity: 'error' },
          tool: { name: 'CodeQL' },
        },
      }).data,
    ).toMatchObject({ severity: 'error', rule: 'js/xss' });
    const secret = one('secret_scanning_alert', {
      action: 'created',
      alert: { number: 3, secret_type: 'github_pat', secret: 'ghp_shh' },
    });
    expect(JSON.stringify(secret)).not.toContain('ghp_shh');
    none('dependabot_alert', { action: 'fixed', alert: {} });
  });

  it('gives a created discussion with its category', () => {
    expect(
      one('discussion', {
        action: 'created',
        discussion: {
          number: 9,
          title: 't',
          category: { name: 'Ideas' },
          user: sender,
        },
      }).data,
    ).toMatchObject({ number: 9, category: 'Ideas', author: 'octocat' });
  });
});
