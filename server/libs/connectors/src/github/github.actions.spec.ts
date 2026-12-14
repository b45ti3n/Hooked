import type { PushEvent } from '../connector.types.js';
import { githubListeners } from './github.actions.js';
import { GITHUB_EVENTS } from './github.events.js';

const event = (type: string, data: Record<string, unknown>): PushEvent => ({
  type,
  key: 'delivery:1',
  scope: 'octo-org/website',
  data: { repo: 'Octo-Org/Website', ...data },
});
const matches = (
  action: string,
  params: Record<string, unknown>,
  pushed: PushEvent,
) =>
  githubListeners[action].match(
    { repo: 'octo-org/website', ...params },
    pushed,
  ) !== null;

describe('GitHub listeners', () => {
  it('listen to the event type of their own name, each to one', () => {
    for (const [id, listener] of Object.entries(githubListeners)) {
      expect(listener.events, id).toHaveLength(1);
    }
    expect(githubListeners.push.events).toEqual([GITHUB_EVENTS.push]);
  });

  it('keep events of the trigger’s repository only, case ignored', () => {
    const push = event(GITHUB_EVENTS.push, { branch: 'main' });
    expect(
      githubListeners.push.match({ repo: 'Octo-Org/Website' }, push),
    ).toEqual({
      key: 'delivery:1',
      payload: push.data,
    });
    expect(
      githubListeners.push.match({ repo: 'octo-org/other' }, push),
    ).toBeNull();
    expect(githubListeners.push.match({}, push)).toBeNull();
  });

  it('treat an empty filter, or any, as no filter', () => {
    const push = event(GITHUB_EVENTS.push, { branch: 'main' });
    expect(matches('push', { branch: '' }, push)).toBe(true);
    expect(matches('push', { branch: 'Main' }, push)).toBe(true);
    expect(matches('push', { branch: 'dev' }, push)).toBe(false);
    const tag = event(GITHUB_EVENTS.refCreated, { refType: 'tag' });
    expect(matches('ref_created', { refType: 'any' }, tag)).toBe(true);
    expect(matches('ref_created', { refType: 'branch' }, tag)).toBe(false);
  });

  it('filter pull requests by base branch, label and reviewer', () => {
    const pr = (type: string, data: Record<string, unknown> = {}) =>
      event(type, { baseBranch: 'main', ...data });
    expect(
      matches(
        'pull_request_merged',
        { baseBranch: 'main' },
        pr(GITHUB_EVENTS.pullRequestMerged),
      ),
    ).toBe(true);
    expect(
      matches(
        'pull_request_merged',
        { baseBranch: 'dev' },
        pr(GITHUB_EVENTS.pullRequestMerged),
      ),
    ).toBe(false);
    expect(
      matches(
        'pull_request_labeled',
        { label: 'UI' },
        pr(GITHUB_EVENTS.pullRequestLabeled, { label: 'ui' }),
      ),
    ).toBe(true);
    expect(
      matches(
        'review_requested',
        { reviewer: 'mona' },
        pr(GITHUB_EVENTS.reviewRequested, { reviewer: 'hubot' }),
      ),
    ).toBe(false);
    expect(
      matches(
        'review_submitted',
        { reviewState: 'approved' },
        pr(GITHUB_EVENTS.reviewSubmitted, { reviewState: 'approved' }),
      ),
    ).toBe(true);
    expect(
      matches(
        'review_submitted',
        { reviewState: 'commented' },
        pr(GITHUB_EVENTS.reviewSubmitted, { reviewState: 'approved' }),
      ),
    ).toBe(false);
  });

  it('filter comments by where they are and what they say', () => {
    const onPr = event(GITHUB_EVENTS.commentCreated, {
      isPullRequest: true,
      body: 'Please DEPLOY',
    });
    expect(
      matches('new_comment', { on: 'pull_request', keyword: 'deploy' }, onPr),
    ).toBe(true);
    expect(matches('new_comment', { on: 'issue' }, onPr)).toBe(false);
    expect(matches('new_comment', { keyword: 'ship' }, onPr)).toBe(false);
  });

  it('ask for the default access: seeing the repository', () => {
    for (const [id, listener] of Object.entries(githubListeners)) {
      expect(listener.access, id).toBeUndefined();
    }
  });

  it('filter discussions by category', () => {
    const discussion = event(GITHUB_EVENTS.discussionCreated, {
      category: 'Ideas',
    });
    expect(matches('discussion_created', { category: 'Q&A' }, discussion)).toBe(
      false,
    );
  });
});
