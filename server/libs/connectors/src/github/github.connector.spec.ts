import type { OwnerContext } from '../connector.types.js';
import { canAccessRepo, githubConnector } from './github.connector.js';

const context: OwnerContext = {
  accessToken: async () => 'user-token',
  signal: new AbortController().signal,
};
const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

describe('GitHub connector', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  describe('canAccessRepo', () => {
    const permissions = { pull: true, push: true, admin: false };

    it('reads the owner’s permissions on the repository with their token', async () => {
      fetchMock.mockResolvedValue(json(200, { permissions }));
      await expect(canAccessRepo('octo-org/website', context)).resolves.toBe(
        true,
      );
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://api.github.com/repos/octo-org/website');
      expect(init.headers).toMatchObject({
        Authorization: 'Bearer user-token',
      });
    });

    it('needs push for write and admin for admin', async () => {
      fetchMock.mockImplementation(async () => json(200, { permissions }));
      await expect(
        canAccessRepo('octo-org/website', context, 'write'),
      ).resolves.toBe(true);
      await expect(
        canAccessRepo('octo-org/website', context, 'admin'),
      ).resolves.toBe(false);
      await expect(
        canAccessRepo('octo-org/website', context, 'owner'),
      ).resolves.toBe(false);
    });

    it('says no for a repository the owner cannot see, and lets other failures through', async () => {
      fetchMock.mockResolvedValueOnce(json(404, { message: 'Not Found' }));
      await expect(canAccessRepo('octo-org/secret', context)).resolves.toBe(
        false,
      );
      fetchMock.mockResolvedValueOnce(json(503));
      await expect(canAccessRepo('octo-org/website', context)).rejects.toThrow(
        'GitHub answered 503',
      );
    });
  });

  describe('options', () => {
    const { repos, workflows } = githubConnector.options!;

    it('lists the repositories of every installation the owner can see, page by page', async () => {
      const page = (n: number, prefix: string) =>
        Array.from({ length: n }, (_, i) => ({ full_name: `${prefix}/r${i}` }));
      fetchMock.mockImplementation(async (url: string) => {
        if (url.startsWith('https://api.github.com/user/installations?')) {
          return json(200, { installations: [{ id: 1 }, { id: 2 }] });
        }
        if (
          url.includes('/user/installations/1/repositories') &&
          url.endsWith('page=1')
        ) {
          return json(200, { repositories: page(100, 'me') });
        }
        if (
          url.includes('/user/installations/1/repositories') &&
          url.endsWith('page=2')
        ) {
          return json(200, { repositories: [{ full_name: 'me/zz' }] });
        }
        if (url.includes('/user/installations/2/repositories')) {
          return json(200, {
            repositories: [{ full_name: 'octo-org/website' }],
          });
        }
        return json(404);
      });

      const options = await repos({}, context);
      expect(options).toHaveLength(102);
      expect(options[0]).toEqual({ value: 'me/r0', label: 'me/r0' });
      expect(options.map((o) => o.value)).toContain('octo-org/website');
      expect(options.at(-1)?.value).toBe('octo-org/website');
    });

    it('lists the workflows of a repository by file name, and needs the repository', async () => {
      fetchMock.mockResolvedValue(
        json(200, {
          workflows: [
            { name: 'Deploy', path: '.github/workflows/deploy.yml' },
            { name: 'CI', path: '.github/workflows/ci.yml' },
          ],
        }),
      );
      await expect(
        workflows({ repo: 'octo-org/website' }, context),
      ).resolves.toEqual([
        { value: 'ci.yml', label: 'CI' },
        { value: 'deploy.yml', label: 'Deploy' },
      ]);
      await expect(workflows({}, context)).rejects.toMatchObject({
        name: 'OptionsQueryError',
      });
    });
  });
});
