import type { PushEvent } from '../connector.types.js';

/**
 * Turns GitHub's webhook deliveries into flat `PushEvent`s, scoped by repository. Each
 * event's `data` holds the outputs of the Actions that listen to it.
 *
 * GitHub sends the events of every repository the Hooked GitHub App is installed on to one
 * URL (`POST /api/v1/webhooks/github`). The key is the delivery's id (`X-GitHub-Delivery`),
 * which a redelivery keeps: `hook_events` drops a delivery received twice.
 */

/** What comes with a delivery besides its body. */
export interface DeliveryContext {
  /** `X-GitHub-Delivery`: unique per delivery, the same when GitHub delivers it again. */
  deliveryId: string;
  /**
   * The Hooked App's slug. What Hooked itself did in a user's name (an issue, a comment…)
   * starts nothing, so a workflow can't start itself in a loop.
   */
  appSlug?: string;
}

/** The types of `PushEvent` GitHub produces, which the listeners subscribe to. */
export const GITHUB_EVENTS = {
  push: 'push',
  refCreated: 'ref_created',
  refDeleted: 'ref_deleted',
  pullRequestOpened: 'pull_request_opened',
  pullRequestClosed: 'pull_request_closed',
  pullRequestMerged: 'pull_request_merged',
  pullRequestUpdated: 'pull_request_updated',
  pullRequestLabeled: 'pull_request_labeled',
  reviewRequested: 'review_requested',
  reviewSubmitted: 'review_submitted',
  issueOpened: 'issue_opened',
  issueClosed: 'issue_closed',
  issueReopened: 'issue_reopened',
  issueAssigned: 'issue_assigned',
  issueLabeled: 'issue_labeled',
  commentCreated: 'comment_created',
  starred: 'starred',
  forked: 'forked',
  discussionCreated: 'discussion_created',
} as const;

interface User {
  login?: string;
}

interface Repository {
  full_name?: string;
  html_url?: string;
  stargazers_count?: number;
  forks_count?: number;
}

interface Label {
  name?: string;
}

/** Set on what a GitHub App made in a user's name. */
interface ViaApp {
  performed_via_github_app?: { slug?: string } | null;
}

interface Issue extends ViaApp {
  number: number;
  title?: string;
  body?: string | null;
  html_url?: string;
  user?: User;
  state?: string;
  state_reason?: string | null;
  labels?: Label[];
  pull_request?: unknown;
}

interface PullRequest extends ViaApp {
  number: number;
  title?: string;
  body?: string | null;
  html_url?: string;
  user?: User;
  state?: string;
  draft?: boolean;
  merged?: boolean;
  merged_by?: User | null;
  merge_commit_sha?: string | null;
  base?: { ref?: string };
  head?: { ref?: string; sha?: string };
}

interface Payload {
  action?: string;
  repository?: Repository;
  sender?: User;
  [key: string]: unknown;
}

const text = (value: unknown): string =>
  typeof value === 'string' ? value : '';
const login = (user: User | null | undefined): string => text(user?.login);
const lower = (value: unknown): string => text(value).toLowerCase();

/** A branch name from `refs/heads/main`, or `undefined` for another kind of ref. */
function branchOf(ref: string): string | undefined {
  return ref.startsWith('refs/heads/')
    ? ref.slice('refs/heads/'.length)
    : undefined;
}

function issueData(issue: Issue) {
  return {
    number: issue.number,
    title: text(issue.title),
    body: text(issue.body),
    url: text(issue.html_url),
    author: login(issue.user),
    state: text(issue.state),
    labels: (issue.labels ?? []).map((label) => text(label.name)).join(','),
  };
}

function pullRequestData(pr: PullRequest) {
  return {
    number: pr.number,
    title: text(pr.title),
    body: text(pr.body),
    url: text(pr.html_url),
    author: login(pr.user),
    baseBranch: text(pr.base?.ref),
    headBranch: text(pr.head?.ref),
    headSha: text(pr.head?.sha),
    draft: pr.draft === true,
  };
}

/** The type of event, and its own outputs, for a delivery; `undefined` when ignored. */
type Mapped = [type: string, data: Record<string, unknown>] | undefined;

/**
 * The events of one delivery: none for a delivery no Action listens to (a `ping`, an
 * installation change, an action like `edited` nothing needs) or outside a repository, at
 * most one otherwise.
 */
export function toGitHubPushEvents(
  name: string,
  payload: unknown,
  context: DeliveryContext,
): PushEvent[] {
  if (typeof payload !== 'object' || payload === null) return [];
  const body = payload as Payload;
  const repo = text(body.repository?.full_name);
  if (repo === '') return [];

  const mapped = map(name, body, context);
  if (!mapped) return [];
  const [type, data] = mapped;
  return [
    {
      type,
      key: `delivery:${context.deliveryId}`,
      scope: repo.toLowerCase(),
      data: {
        repo,
        repoUrl: text(body.repository?.html_url),
        sender: login(body.sender),
        ...data,
      },
    },
  ];
}

function map(name: string, body: Payload, context: DeliveryContext): Mapped {
  const byAreaApp = (item: ViaApp | undefined): boolean =>
    context.appSlug !== undefined &&
    item?.performed_via_github_app?.slug === context.appSlug;
  const action = text(body.action);
  const E = GITHUB_EVENTS;

  switch (name) {
    case 'push': {
      const ref = text(body.ref);
      const branch = branchOf(ref);
      if (branch === undefined || body.deleted === true) return undefined;
      const head = body.head_commit as
        | {
            id?: string;
            message?: string;
            url?: string;
            author?: { name?: string };
          }
        | null
        | undefined;
      return [
        E.push,
        {
          ref,
          branch,
          before: text(body.before),
          after: text(body.after),
          forced: body.forced === true,
          commitCount: Array.isArray(body.commits) ? body.commits.length : 0,
          headCommitId: text(head?.id),
          headCommitMessage: text(head?.message),
          headCommitUrl: text(head?.url),
          headCommitAuthor: text(head?.author?.name),
          pusher: text((body.pusher as { name?: string } | undefined)?.name),
          compareUrl: text(body.compare),
        },
      ];
    }

    case 'create':
    case 'delete':
      return [
        name === 'create' ? E.refCreated : E.refDeleted,
        { refType: text(body.ref_type), ref: text(body.ref) },
      ];

    case 'pull_request': {
      const pr = body.pull_request as PullRequest | undefined;
      if (!pr || byAreaApp(pr)) return undefined;
      const data = pullRequestData(pr);
      switch (action) {
        case 'opened':
          return [E.pullRequestOpened, data];
        case 'closed':
          return pr.merged
            ? [
                E.pullRequestMerged,
                {
                  ...data,
                  mergedBy: login(pr.merged_by),
                  mergeCommitSha: text(pr.merge_commit_sha),
                },
              ]
            : [E.pullRequestClosed, data];
        case 'synchronize':
          return [E.pullRequestUpdated, { ...data, change: 'commits' }];
        case 'edited':
          return [E.pullRequestUpdated, { ...data, change: 'edited' }];
        case 'labeled':
          return [
            E.pullRequestLabeled,
            { ...data, label: text((body.label as Label | undefined)?.name) },
          ];
        case 'review_requested': {
          const team = body.requested_team as { slug?: string } | undefined;
          return [
            E.reviewRequested,
            {
              ...data,
              reviewer: team
                ? text(team.slug)
                : login(body.requested_reviewer as User | undefined),
              reviewerIsTeam: team !== undefined,
            },
          ];
        }
        default:
          return undefined;
      }
    }

    case 'pull_request_review': {
      const pr = body.pull_request as PullRequest | undefined;
      const review = body.review as
        | {
            user?: User;
            state?: string;
            body?: string | null;
            html_url?: string;
          }
        | undefined;
      if (action !== 'submitted' || !pr || !review) return undefined;
      return [
        E.reviewSubmitted,
        {
          ...pullRequestData(pr),
          reviewer: login(review.user),
          reviewState: lower(review.state),
          reviewBody: text(review.body),
          reviewUrl: text(review.html_url),
        },
      ];
    }

    case 'issues': {
      const issue = body.issue as Issue | undefined;
      if (!issue || byAreaApp(issue)) return undefined;
      const data = issueData(issue);
      switch (action) {
        case 'opened':
          return [E.issueOpened, data];
        case 'closed':
          return [
            E.issueClosed,
            { ...data, stateReason: text(issue.state_reason) },
          ];
        case 'reopened':
          return [E.issueReopened, data];
        case 'assigned':
          return [
            E.issueAssigned,
            { ...data, assignee: login(body.assignee as User | undefined) },
          ];
        case 'labeled':
          return [
            E.issueLabeled,
            { ...data, label: text((body.label as Label | undefined)?.name) },
          ];
        default:
          return undefined;
      }
    }

    case 'issue_comment': {
      const issue = body.issue as Issue | undefined;
      const comment = body.comment as
        | (ViaApp & {
            id?: number;
            body?: string;
            html_url?: string;
            user?: User;
          })
        | undefined;
      if (action !== 'created' || !issue || !comment || byAreaApp(comment)) {
        return undefined;
      }
      return [
        E.commentCreated,
        {
          number: issue.number,
          title: text(issue.title),
          isPullRequest: issue.pull_request !== undefined,
          commentId: comment.id ?? 0,
          body: text(comment.body),
          url: text(comment.html_url),
          author: login(comment.user),
        },
      ];
    }

    case 'star':
      if (action !== 'created') return undefined;
      return [
        E.starred,
        {
          starredAt: text(body.starred_at),
          stars: body.repository?.stargazers_count ?? 0,
        },
      ];

    case 'fork': {
      const fork = body.forkee as
        { full_name?: string; html_url?: string } | undefined;
      return [
        E.forked,
        {
          fork: text(fork?.full_name),
          forkUrl: text(fork?.html_url),
          forks: body.repository?.forks_count ?? 0,
        },
      ];
    }

    case 'discussion': {
      const discussion = body.discussion as
        | {
            number?: number;
            title?: string;
            body?: string | null;
            html_url?: string;
            user?: User;
            category?: { name?: string };
          }
        | undefined;
      if (action !== 'created' || !discussion) return undefined;
      return [
        E.discussionCreated,
        {
          number: discussion.number ?? 0,
          title: text(discussion.title),
          body: text(discussion.body),
          url: text(discussion.html_url),
          author: login(discussion.user),
          category: text(discussion.category?.name),
        },
      ];
    }

    default:
      return undefined;
  }
}
