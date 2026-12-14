import { GITHUB_ICON } from '../catalog.icons.js';
import type {
  ActionDefinition,
  ReactionDefinition,
  ServiceDefinition,
} from '../catalog.types.js';

/**
 * GitHub, through the Hooked GitHub App (`libs/connectors/src/github`). The Actions are
 * pushed by GitHub's webhooks, for the repositories the App is installed on. The REAction
 * params are plain strings, without a pattern, so a template (`{{ trigger.repo }}`) fits;
 * the connector refuses any value GitHub wouldn't take. The trigger params are never
 * templated: those have patterns.
 */

const REPO_PATTERN = '^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$';

const repo = {
  type: 'string',
  title: 'Repository',
  description: 'owner/name',
  'x-options': 'repos',
};
const triggerRepo = { ...repo, pattern: REPO_PATTERN };
/** Any repository, not only those the App is installed on: no list to choose from. */
const anyRepo = {
  type: 'string',
  title: 'Repository',
  description: 'owner/name of any repository you can see',
};

/** A filter of a trigger: text compared case ignored, or empty for any. */
const textFilter = (title: string, description = 'Leave empty for any') => ({
  type: 'string',
  title,
  description,
});
const choice = (title: string, values: string[]) => ({
  type: 'string',
  title,
  enum: ['any', ...values],
  default: 'any',
});

const out = (type: string, description: string, format?: string) => ({
  type,
  description,
  ...(format ? { format } : {}),
});

/** What every Action gives. */
const common = {
  repo: out('string', 'The repository, owner/name'),
  repoUrl: out('string', 'Link to the repository', 'uri'),
  sender: out('string', 'Login of who did it'),
};
const commonExample = {
  repo: 'octo-org/website',
  repoUrl: 'https://github.com/octo-org/website',
  sender: 'octocat',
};

const pullRequestOutputs = {
  ...common,
  number: out('integer', 'Number of the pull request'),
  title: out('string', 'Its title'),
  body: out('string', 'Its description'),
  url: out('string', 'Link to the pull request', 'uri'),
  author: out('string', 'Login of its author'),
  baseBranch: out('string', 'Branch it merges into'),
  headBranch: out('string', 'Branch it merges from'),
  headSha: out('string', 'Last commit of the head branch'),
  draft: out('boolean', 'Whether it is a draft'),
};
const pullRequestExample = {
  ...commonExample,
  number: 42,
  title: 'Add a dark theme',
  body: 'Closes #40',
  url: 'https://github.com/octo-org/website/pull/42',
  author: 'octocat',
  baseBranch: 'main',
  headBranch: 'dark-theme',
  headSha: '6dcb09b5b57875f334f61aebed695e2e4193db5e',
  draft: false,
};

const issueOutputs = {
  ...common,
  number: out('integer', 'Number of the issue'),
  title: out('string', 'Its title'),
  body: out('string', 'Its text'),
  url: out('string', 'Link to the issue', 'uri'),
  author: out('string', 'Login of its author'),
  state: out('string', 'open or closed'),
  labels: out('string', 'Its labels, separated by commas'),
};
const issueExample = {
  ...commonExample,
  number: 40,
  title: 'The site is too bright at night',
  body: 'A dark theme would help.',
  url: 'https://github.com/octo-org/website/issues/40',
  author: 'octocat',
  state: 'open',
  labels: 'enhancement',
};

const refOutputs = {
  ...common,
  refType: out('string', 'branch or tag'),
  ref: out('string', 'Name of the branch or tag'),
};
const refExample = { ...commonExample, refType: 'branch', ref: 'dark-theme' };

const baseBranchFilter = textFilter(
  'Base branch',
  'Only pull requests into this branch. Leave empty for any',
);

/** An Action watching one repository, with more filters. */
function action(
  id: string,
  name: string,
  description: string,
  filters: Record<string, unknown>,
  outputs: Record<string, unknown>,
  example: Record<string, unknown>,
): ActionDefinition {
  return {
    id,
    name,
    description,
    detection: 'webhook',
    params: {
      type: 'object',
      properties: { repo: triggerRepo, ...filters },
      required: ['repo'],
    },
    outputs,
    example,
  };
}

const actions: ActionDefinition[] = [
  action(
    'push',
    'Push to a branch',
    'Starts when commits are pushed to a branch of the repository, optionally one branch.',
    { branch: textFilter('Branch') },
    {
      ...common,
      ref: out('string', 'Full ref, such as refs/heads/main'),
      branch: out('string', 'The branch'),
      before: out('string', 'Commit the branch was at before'),
      after: out('string', 'Commit the branch is at now'),
      forced: out('boolean', 'Whether it was a force push'),
      commitCount: out('integer', 'How many commits were pushed'),
      headCommitId: out('string', 'Id of the last commit'),
      headCommitMessage: out('string', 'Message of the last commit'),
      headCommitUrl: out('string', 'Link to the last commit', 'uri'),
      headCommitAuthor: out('string', 'Author of the last commit'),
      pusher: out('string', 'Who pushed'),
      compareUrl: out('string', 'Link to the changes', 'uri'),
    },
    {
      ...commonExample,
      ref: 'refs/heads/main',
      branch: 'main',
      before: '9049f1265b7d61be4a8904a9a27120d2064dab3b',
      after: '6dcb09b5b57875f334f61aebed695e2e4193db5e',
      forced: false,
      commitCount: 2,
      headCommitId: '6dcb09b5b57875f334f61aebed695e2e4193db5e',
      headCommitMessage: 'Fix the footer',
      headCommitUrl:
        'https://github.com/octo-org/website/commit/6dcb09b5b57875f334f61aebed695e2e4193db5e',
      headCommitAuthor: 'Mona Lisa',
      pusher: 'octocat',
      compareUrl:
        'https://github.com/octo-org/website/compare/9049f1265b7d...6dcb09b5b578',
    },
  ),
  action(
    'ref_created',
    'Branch or tag created',
    'Starts when a branch or a tag is created. GitHub sends nothing when more than three tags are pushed at once.',
    { refType: choice('Kind', ['branch', 'tag']) },
    refOutputs,
    refExample,
  ),
  action(
    'ref_deleted',
    'Branch or tag deleted',
    'Starts when a branch or a tag is deleted.',
    { refType: choice('Kind', ['branch', 'tag']) },
    refOutputs,
    refExample,
  ),

  action(
    'pull_request_opened',
    'Pull request opened',
    'Starts when a pull request is opened.',
    { baseBranch: baseBranchFilter },
    pullRequestOutputs,
    pullRequestExample,
  ),
  action(
    'pull_request_closed',
    'Pull request closed without merging',
    'Starts when a pull request is closed and not merged.',
    { baseBranch: baseBranchFilter },
    pullRequestOutputs,
    pullRequestExample,
  ),
  action(
    'pull_request_merged',
    'Pull request merged',
    'Starts when a pull request is merged.',
    { baseBranch: baseBranchFilter },
    {
      ...pullRequestOutputs,
      mergedBy: out('string', 'Login of who merged it'),
      mergeCommitSha: out('string', 'The commit it was merged with'),
    },
    {
      ...pullRequestExample,
      mergedBy: 'octocat',
      mergeCommitSha: 'e5bd3914e2e596debea16f433f57875b5b90bcd6',
    },
  ),
  action(
    'pull_request_updated',
    'Pull request updated',
    'Starts when commits are pushed to a pull request, or its title or description is edited.',
    { baseBranch: baseBranchFilter },
    {
      ...pullRequestOutputs,
      change: out(
        'string',
        'commits (new commits) or edited (title or description)',
      ),
    },
    { ...pullRequestExample, change: 'commits' },
  ),
  action(
    'pull_request_labeled',
    'Label added to a pull request',
    'Starts when a label is added to a pull request, optionally one label.',
    { label: textFilter('Label') },
    { ...pullRequestOutputs, label: out('string', 'The label added') },
    { ...pullRequestExample, label: 'needs review' },
  ),
  action(
    'review_requested',
    'Review requested',
    'Starts when someone is asked to review a pull request, optionally one reviewer.',
    {
      reviewer: textFilter(
        'Reviewer',
        'A login, or a team slug. Leave empty for any',
      ),
    },
    {
      ...pullRequestOutputs,
      reviewer: out('string', 'Login of the reviewer, or slug of the team'),
      reviewerIsTeam: out('boolean', 'Whether a team was asked'),
    },
    { ...pullRequestExample, reviewer: 'hubot', reviewerIsTeam: false },
  ),
  action(
    'review_submitted',
    'Pull request review submitted',
    'Starts when a review of a pull request is submitted, optionally with one outcome.',
    {
      reviewState: choice('Outcome', [
        'approved',
        'changes_requested',
        'commented',
      ]),
    },
    {
      ...pullRequestOutputs,
      reviewer: out('string', 'Login of the reviewer'),
      reviewState: out('string', 'approved, changes_requested or commented'),
      reviewBody: out('string', 'Text of the review'),
      reviewUrl: out('string', 'Link to the review', 'uri'),
    },
    {
      ...pullRequestExample,
      reviewer: 'hubot',
      reviewState: 'approved',
      reviewBody: 'Looks good',
      reviewUrl:
        'https://github.com/octo-org/website/pull/42#pullrequestreview-80',
    },
  ),

  action(
    'issue_opened',
    'Issue opened',
    'Starts when an issue is opened.',
    {},
    issueOutputs,
    issueExample,
  ),
  action(
    'issue_closed',
    'Issue closed',
    'Starts when an issue is closed.',
    {},
    {
      ...issueOutputs,
      stateReason: out('string', 'completed, not_planned or duplicate'),
    },
    { ...issueExample, state: 'closed', stateReason: 'completed' },
  ),
  action(
    'issue_reopened',
    'Issue reopened',
    'Starts when a closed issue is reopened.',
    {},
    issueOutputs,
    issueExample,
  ),
  action(
    'issue_assigned',
    'Issue assigned',
    'Starts when someone is assigned to an issue, optionally one person.',
    { assignee: textFilter('Assignee', 'A login. Leave empty for any') },
    { ...issueOutputs, assignee: out('string', 'Login of the assignee') },
    { ...issueExample, assignee: 'hubot' },
  ),
  action(
    'issue_labeled',
    'Label added to an issue',
    'Starts when a label is added to an issue, optionally one label.',
    { label: textFilter('Label') },
    { ...issueOutputs, label: out('string', 'The label added') },
    { ...issueExample, label: 'bug' },
  ),

  action(
    'new_comment',
    'New comment',
    'Starts when someone comments on an issue or a pull request, optionally containing a text.',
    {
      on: {
        type: 'string',
        title: 'On',
        enum: ['any', 'issue', 'pull_request'],
        default: 'any',
      },
      keyword: textFilter(
        'Contains',
        'Only comments containing this text, case ignored',
      ),
    },
    {
      ...common,
      number: out('integer', 'Number of the issue or pull request'),
      title: out('string', 'Its title'),
      isPullRequest: out('boolean', 'Whether it is a pull request'),
      commentId: out('integer', 'Id of the comment'),
      body: out('string', 'Text of the comment'),
      url: out('string', 'Link to the comment', 'uri'),
      author: out('string', 'Login of its author'),
    },
    {
      ...commonExample,
      number: 40,
      title: 'The site is too bright at night',
      isPullRequest: false,
      commentId: 1362984521,
      body: '+1, my eyes hurt',
      url: 'https://github.com/octo-org/website/issues/40#issuecomment-1362984521',
      author: 'hubot',
    },
  ),

  action(
    'repo_starred',
    'Repository starred',
    'Starts when someone stars the repository.',
    {},
    {
      ...common,
      starredAt: out('string', 'When', 'date-time'),
      stars: out('integer', 'How many stars it has now'),
    },
    { ...commonExample, starredAt: '2026-12-07T08:00:00Z', stars: 128 },
  ),
  action(
    'repo_forked',
    'Repository forked',
    'Starts when someone forks the repository.',
    {},
    {
      ...common,
      fork: out('string', 'The fork, owner/name'),
      forkUrl: out('string', 'Link to the fork', 'uri'),
      forks: out('integer', 'How many forks it has now'),
    },
    {
      ...commonExample,
      fork: 'hubot/website',
      forkUrl: 'https://github.com/hubot/website',
      forks: 12,
    },
  ),

  action(
    'discussion_created',
    'Discussion created',
    'Starts when a discussion is created, optionally in one category.',
    { category: textFilter('Category') },
    {
      ...common,
      number: out('integer', 'Number of the discussion'),
      title: out('string', 'Its title'),
      body: out('string', 'Its text'),
      url: out('string', 'Link to the discussion', 'uri'),
      author: out('string', 'Login of its author'),
      category: out('string', 'Its category'),
    },
    {
      ...commonExample,
      number: 90,
      title: 'Ideas for the next version',
      body: 'What would you like to see?',
      url: 'https://github.com/octo-org/website/discussions/90',
      author: 'octocat',
      category: 'Ideas',
    },
  ),
];

const text = (title: string, description?: string) => ({
  type: 'string',
  title,
  ...(description ? { description } : {}),
});
const multiline = (title: string, description?: string) => ({
  ...text(title, description),
  'x-multiline': true,
});
const flag = (title: string, value: boolean, description?: string) => ({
  type: 'boolean',
  title,
  default: value,
  ...(description ? { description } : {}),
});
const number = text('Number', 'Number of the issue or pull request');
const list = (title: string, what: string) =>
  text(title, `${what}, separated by commas`);

const issueResult = {
  number: out('integer', 'Number of the issue or pull request'),
  url: out('string', 'Link to it', 'uri'),
  state: out('string', 'open or closed'),
};

/** A REAction acting in a repository: `repo` comes first and is required. */
function reaction(
  id: string,
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[],
  outputs: Record<string, unknown>,
  { inRepo = true }: { inRepo?: boolean } = {},
): ReactionDefinition {
  return {
    id,
    name,
    description,
    params: {
      type: 'object',
      properties: inRepo ? { repo, ...properties } : properties,
      required: inRepo ? ['repo', ...required] : required,
    },
    outputs,
  };
}

const reactions: ReactionDefinition[] = [
  reaction(
    'create_issue',
    'Create an issue',
    'Opens an issue in the repository.',
    {
      title: text('Title'),
      body: multiline('Text'),
      labels: list('Labels', 'Label names'),
      assignees: list('Assignees', 'Logins'),
    },
    ['title'],
    issueResult,
  ),
  reaction(
    'comment',
    'Comment on an issue or pull request',
    'Posts a comment on an issue or a pull request.',
    { number, body: multiline('Comment') },
    ['number', 'body'],
    {
      commentId: out('integer', 'Id of the comment'),
      url: out('string', 'Link to the comment', 'uri'),
    },
  ),
  reaction(
    'close_issue',
    'Close an issue',
    'Closes an issue or a pull request.',
    {
      number,
      reason: {
        type: 'string',
        title: 'Reason',
        enum: ['completed', 'not_planned'],
        default: 'completed',
      },
    },
    ['number'],
    issueResult,
  ),
  reaction(
    'reopen_issue',
    'Reopen an issue',
    'Reopens a closed issue or pull request.',
    { number },
    ['number'],
    issueResult,
  ),
  reaction(
    'add_labels',
    'Add labels',
    'Adds labels to an issue or a pull request. A label that does not exist is created.',
    { number, labels: list('Labels', 'Label names') },
    ['number', 'labels'],
    { labels: out('string', 'All its labels now, separated by commas') },
  ),
  reaction(
    'remove_label',
    'Remove a label',
    'Removes a label from an issue or a pull request.',
    { number, label: text('Label') },
    ['number', 'label'],
    { labels: out('string', 'The labels left, separated by commas') },
  ),
  reaction(
    'assign',
    'Assign',
    'Assigns people to an issue or a pull request.',
    { number, assignees: list('Assignees', 'Logins') },
    ['number', 'assignees'],
    { assignees: out('string', 'All its assignees now, separated by commas') },
  ),
  reaction(
    'create_pull_request',
    'Create a pull request',
    'Opens a pull request from one branch into another.',
    {
      title: text('Title'),
      head: text('From branch'),
      base: text('Into branch', 'Leave empty for the default branch'),
      body: multiline('Description'),
      draft: flag('Draft', false),
    },
    ['title', 'head'],
    issueResult,
  ),
  reaction(
    'merge_pull_request',
    'Merge a pull request',
    'Merges a pull request, if GitHub allows it.',
    {
      number,
      method: {
        type: 'string',
        title: 'Method',
        enum: ['merge', 'squash', 'rebase'],
        default: 'merge',
      },
      commitTitle: text('Commit title', 'Leave empty for the default'),
    },
    ['number'],
    {
      sha: out('string', 'The merge commit'),
      merged: out('boolean', 'Whether it was merged'),
    },
  ),
  reaction(
    'request_review',
    'Request a review',
    'Asks people or teams to review a pull request.',
    {
      number,
      reviewers: list('Reviewers', 'Logins'),
      teamReviewers: list('Team reviewers', 'Team slugs'),
    },
    ['number'],
    {
      url: out('string', 'Link to the pull request', 'uri'),
      reviewers: out(
        'string',
        'Logins asked to review now, separated by commas',
      ),
    },
  ),
  reaction(
    'create_branch',
    'Create a branch',
    'Creates a branch at the last commit of another one.',
    {
      branch: text('New branch'),
      from: text('From branch', 'Leave empty for the default branch'),
    },
    ['branch'],
    {
      branch: out('string', 'The new branch'),
      sha: out('string', 'The commit it points to'),
      url: out('string', 'Link to the branch', 'uri'),
    },
  ),
  reaction(
    'create_or_update_file',
    'Create or update a file',
    'Writes a text file in one commit: creates it, or replaces its content.',
    {
      path: text('Path', 'Such as docs/notes.md'),
      content: multiline('Content'),
      message: text('Commit message'),
      branch: text('Branch', 'Leave empty for the default branch'),
    },
    ['path', 'content', 'message'],
    {
      created: out('boolean', 'Whether the file is new'),
      commitSha: out('string', 'The commit'),
      url: out('string', 'Link to the file', 'uri'),
    },
  ),
  reaction(
    'create_repo',
    'Create a repository',
    'Creates a repository in your account, or in an organization.',
    {
      name: text('Name'),
      description: text('Description'),
      org: text('Organization', 'Leave empty for your account'),
      private: flag('Private', true),
      autoInit: flag('Start with a README', true),
    },
    ['name'],
    {
      repo: out('string', 'The repository, owner/name'),
      url: out('string', 'Link to it', 'uri'),
      cloneUrl: out('string', 'URL to clone it', 'uri'),
    },
    { inRepo: false },
  ),
  reaction(
    'star_repo',
    'Star a repository',
    'Stars a repository with your account.',
    { repo: anyRepo },
    [],
    { repo: out('string', 'The repository starred') },
  ),
  reaction(
    'add_collaborator',
    'Add a collaborator',
    'Invites someone to the repository. They become a collaborator once they accept.',
    {
      username: text('Login'),
      permission: {
        type: 'string',
        title: 'Permission',
        enum: ['pull', 'triage', 'push', 'maintain', 'admin'],
        default: 'push',
      },
    },
    ['username'],
    {
      invited: out(
        'boolean',
        'Whether an invitation was sent: false when they already had access',
      ),
      invitationUrl: out('string', 'Link to the invitation'),
    },
  ),
];

export const GITHUB_SERVICE: ServiceDefinition = {
  id: 'github',
  name: 'GitHub',
  description:
    'Reacts to what happens in your repositories, and acts on GitHub in your name.',
  icon: GITHUB_ICON,
  auth: { type: 'oauth2', provider: 'github' },
  actions,
  reactions,
};
