import { describe, expect, it, vi } from 'vitest';
import { createFakeAuthService } from '../test/fakeAuthService';
import { AuthError, type AuthService } from './service';
import { createSession } from './session';

describe('session', () => {
  it('keeps the access token in memory after login, not in storage', async () => {
    const session = createSession(createFakeAuthService());
    await session.login('ada@example.com', 'correct horse battery');

    expect(session.isAuthenticated()).toBe(true);
    expect(session.getAccessToken()).toBe('access-1');
    expect(
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    ).not.toContain('access-1');
  });

  it('restores the session with the refresh cookie, once per page load', async () => {
    const service = createFakeAuthService();
    const session = createSession(service);

    const [first, second] = await Promise.all([
      session.restore(),
      session.restore(),
    ]);
    expect(first).toBe(true);
    expect(second).toBe(true);
    expect(service.refresh).toHaveBeenCalledOnce();
  });

  it('stays signed out when there is no refresh cookie, without retrying', async () => {
    const service = createFakeAuthService({
      refresh: vi.fn<AuthService['refresh']>(() =>
        Promise.reject(new AuthError('invalid_refresh_token')),
      ),
    });
    const session = createSession(service);

    expect(await session.restore()).toBe(false);
    expect(await session.restore()).toBe(false);
    expect(service.refresh).toHaveBeenCalledOnce();
  });

  it('shares one refresh between concurrent callers', async () => {
    const service = createFakeAuthService();
    const session = createSession(service);
    await Promise.all([
      session.refresh(),
      session.refresh(),
      session.refresh(),
    ]);
    expect(service.refresh).toHaveBeenCalledOnce();
  });

  it('refreshes inside the cross-tab lock', async () => {
    const service = createFakeAuthService();
    const order: string[] = [];
    service.refresh.mockImplementation(() => {
      order.push('refresh');
      return Promise.resolve({ accessToken: 'access-1', expiresIn: 900 });
    });
    const runExclusive = async <T>(task: () => Promise<T>) => {
      order.push('lock');
      const result = await task();
      order.push('unlock');
      return result;
    };
    const session = createSession(service, sessionStorage, runExclusive);

    expect(await session.restore()).toBe(true);
    expect(order).toEqual(['lock', 'refresh', 'unlock']);
  });

  it('waits for another tab to finish its refresh before starting', async () => {
    let releaseOtherTab!: () => void;
    let held = Promise.resolve();
    const runExclusive = async <T>(task: () => Promise<T>) => {
      const previous = held;
      let release!: () => void;
      held = new Promise((resolve) => (release = resolve));
      await previous;
      try {
        return await task();
      } finally {
        release();
      }
    };
    void runExclusive(
      () => new Promise<void>((resolve) => (releaseOtherTab = resolve)),
    );
    const service = createFakeAuthService();
    const session = createSession(service, sessionStorage, runExclusive);

    const restored = session.restore();
    await Promise.resolve();
    expect(service.refresh).not.toHaveBeenCalled();

    releaseOtherTab();
    expect(await restored).toBe(true);
    expect(service.refresh).toHaveBeenCalledOnce();
  });

  it.each(['network', 'not_connected', 'unknown'] as const)(
    'tries the cookie again after a %s failure',
    async (code) => {
      const service = createFakeAuthService();
      service.refresh.mockRejectedValueOnce(new AuthError(code));
      const session = createSession(service);

      expect(await session.restore()).toBe(false);
      expect(await session.restore()).toBe(true);
      expect(service.refresh).toHaveBeenCalledTimes(2);
    },
  );

  it('is signed out after a failed refresh', async () => {
    const service = createFakeAuthService({
      refresh: vi.fn<AuthService['refresh']>(() =>
        Promise.reject(new AuthError('invalid_refresh_token')),
      ),
    });
    const session = createSession(service);
    await session.login('ada@example.com', 'correct horse battery');

    expect(await session.refresh()).toBe(false);
    expect(session.isAuthenticated()).toBe(false);
    expect(await session.restore()).toBe(false);
  });

  it('logs out locally even if the server call fails', async () => {
    const service = createFakeAuthService({
      logout: vi.fn<AuthService['logout']>(() =>
        Promise.reject(new Error('offline')),
      ),
    });
    const session = createSession(service);
    await session.login('ada@example.com', 'correct horse battery');
    await session.logout();
    expect(session.isAuthenticated()).toBe(false);
  });

  it('signs in with a provider code', async () => {
    const service = createFakeAuthService();
    const session = createSession(service);
    await session.completeProviderSignIn('one-time');
    expect(service.exchangeCode).toHaveBeenCalledWith('one-time');
    expect(session.isAuthenticated()).toBe(true);
  });

  it('keeps the access token across the redirect to a provider, once', async () => {
    const storage = new Map<string, string>();
    const fakeStorage = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
      removeItem: (key: string) => void storage.delete(key),
    } as Storage;
    const before = createSession(createFakeAuthService(), fakeStorage);
    await before.login('ada@example.com', 'correct horse battery');
    before.keepForRedirect();

    const service = createFakeAuthService();
    const after = createSession(service, fakeStorage);
    expect(await after.restore()).toBe(true);
    expect(after.getAccessToken()).toBe('access-1');
    expect(service.refresh).not.toHaveBeenCalled();
    expect(storage.size).toBe(0);

    const later = createSession(service, fakeStorage);
    await later.restore();
    expect(service.refresh).toHaveBeenCalledOnce();
  });
});
