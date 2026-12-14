import type {
  ActionListener,
  PushEvent,
  TriggerEvent,
} from '../connector.types.js';
import { GITHUB_EVENTS as E } from './github.events.js';

/**
 * The Actions: each listens to one event type and keeps the events that pass the trigger's
 * filters. The repository (`repo`) is already checked by the dispatcher, which routes an
 * event only to the workflows of its repository; it is checked here again. An empty filter
 * is no filter: forms send `''` for a field left blank. Names (branches, labels, users) are
 * compared case ignored, as GitHub does for most of them.
 */

type Params = Record<string, unknown>;
type Data = Record<string, unknown>;

/** What the owner needs in the repository to watch an Action (`PushSource.canWatch`). */
export type GitHubAccess = 'read' | 'write' | 'admin';

/** A filter's value in lower case, or `undefined` when it is not set. */
function filter(params: Params, name: string): string | undefined {
  const value = params[name];
  return typeof value === 'string' && value.trim() !== ''
    ? value.trim().toLowerCase()
    : undefined;
}

/** True when the filter is not set, or equals `actual`, case ignored. */
function sameIfSet(params: Params, name: string, actual: unknown): boolean {
  const expected = filter(params, name);
  return (
    expected === undefined ||
    (typeof actual === 'string' && expected === actual.toLowerCase())
  );
}

/** True when the enum filter is unset or `any`, or equals `actual`. */
function choiceIfSet(params: Params, name: string, actual: unknown): boolean {
  const expected = filter(params, name);
  return expected === undefined || expected === 'any' || expected === actual;
}

/** A listener of `event` that keeps what passes `accept`, in the trigger's repository. */
function listener(
  event: string,
  accept: (params: Params, data: Data) => boolean = () => true,
  access?: GitHubAccess,
): ActionListener {
  return {
    events: [event],
    ...(access ? { access } : {}),
    match(params: Params, pushed: PushEvent): TriggerEvent | null {
      if (typeof params.repo !== 'string') return null;
      if (params.repo.trim().toLowerCase() !== pushed.scope) return null;
      if (!accept(params, pushed.data)) return null;
      return { key: pushed.key, payload: pushed.data };
    },
  };
}

const baseBranch = (params: Params, data: Data) =>
  sameIfSet(params, 'baseBranch', data.baseBranch);

export const githubListeners: Record<string, ActionListener> = {
  push: listener(E.push, (params, data) =>
    sameIfSet(params, 'branch', data.branch),
  ),
  ref_created: listener(E.refCreated, (params, data) =>
    choiceIfSet(params, 'refType', data.refType),
  ),
  ref_deleted: listener(E.refDeleted, (params, data) =>
    choiceIfSet(params, 'refType', data.refType),
  ),

  pull_request_opened: listener(E.pullRequestOpened, baseBranch),
  pull_request_closed: listener(E.pullRequestClosed, baseBranch),
  pull_request_merged: listener(E.pullRequestMerged, baseBranch),
  pull_request_updated: listener(E.pullRequestUpdated, baseBranch),
  pull_request_labeled: listener(E.pullRequestLabeled, (params, data) =>
    sameIfSet(params, 'label', data.label),
  ),
  review_requested: listener(E.reviewRequested, (params, data) =>
    sameIfSet(params, 'reviewer', data.reviewer),
  ),
  review_submitted: listener(E.reviewSubmitted, (params, data) =>
    choiceIfSet(params, 'reviewState', data.reviewState),
  ),

  issue_opened: listener(E.issueOpened),
  issue_closed: listener(E.issueClosed),
  issue_reopened: listener(E.issueReopened),
  issue_assigned: listener(E.issueAssigned, (params, data) =>
    sameIfSet(params, 'assignee', data.assignee),
  ),
  issue_labeled: listener(E.issueLabeled, (params, data) =>
    sameIfSet(params, 'label', data.label),
  ),

  new_comment: listener(E.commentCreated, (params, data) => {
    const on = filter(params, 'on');
    if (on === 'issue' && data.isPullRequest === true) return false;
    if (on === 'pull_request' && data.isPullRequest !== true) return false;
    const keyword = filter(params, 'keyword');
    return (
      keyword === undefined || String(data.body).toLowerCase().includes(keyword)
    );
  }),

  repo_starred: listener(E.starred),
  repo_forked: listener(E.forked),

  discussion_created: listener(E.discussionCreated, (params, data) =>
    sameIfSet(params, 'category', data.category),
  ),
};
