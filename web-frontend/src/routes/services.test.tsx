import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServicesError, type ServicesApi } from '../services';
import { testCatalog } from '../test/fakeServicesApi';
import { renderApp } from '../test/renderApp';

const card = async (name: string) => screen.findByRole('article', { name });

const connectedGmail = [
  {
    id: 'gmail',
    subscribed: true,
    connection: {
      status: 'active' as const,
      accountLabel: 'ada@example.com',
      connectedAt: '2026-12-07T13:30:00Z',
    },
  },
  { id: 'timer', subscribed: true, connection: null },
];

describe('services page', () => {
  const assign = vi.fn<(url: string) => void>();
  const realLocation = window.location;

  afterEach(() => {
    Object.defineProperty(window, 'location', {
      value: realLocation,
      configurable: true,
    });
  });

  it('lists the services of the catalogue with their state', async () => {
    const { services } = renderApp('/services', { loggedIn: true });

    const gmail = await card('Gmail');
    expect(gmail).toHaveTextContent("Google's email service.");
    expect(gmail).toHaveTextContent('1 trigger · 1 reaction · Account needed');
    expect(gmail).toHaveTextContent('Not connected');
    expect(await card('Timer')).toHaveTextContent('No account needed');
    expect(services.catalog).toHaveBeenCalledWith('en');

    const rows = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(
      rows.map((row) => within(row).getByRole('heading').textContent),
    ).toEqual(testCatalog.services.map((service) => service.name));
    expect(gmail.querySelector('img')).toHaveAttribute(
      'src',
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(testCatalog.services[0]!.icon.svg)}`,
    );
  });

  it('opens the provider page to connect a service', async () => {
    Object.defineProperty(window, 'location', {
      value: { ...realLocation, assign },
      configurable: true,
    });
    const { services } = renderApp('/services', { loggedIn: true });

    await userEvent.click(
      within(await card('Gmail')).getByRole('button', {
        name: 'Connect Gmail',
      }),
    );

    expect(services.authorizeConnection).toHaveBeenCalledWith('gmail');
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('https://accounts.example/connect'),
    );
    expect(sessionStorage.getItem('hooked.handoff')).toBe('access-1');
  });

  it('shows the connected account and disconnects after confirming', async () => {
    const { services } = renderApp('/services', {
      loggedIn: true,
      services: {
        states: vi
          .fn<ServicesApi['states']>()
          .mockResolvedValueOnce(connectedGmail)
          .mockResolvedValue([
            { id: 'gmail', subscribed: true, connection: null },
            { id: 'timer', subscribed: true, connection: null },
          ]),
      },
    });

    const gmail = await card('Gmail');
    expect(gmail).toHaveTextContent('Connected as ada@example.com');
    await userEvent.click(
      within(gmail).getByRole('button', { name: 'Disconnect Gmail' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Disconnect Gmail?',
    });
    expect(dialog).toHaveTextContent('ada@example.com');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Disconnect' }),
    );

    expect(services.disconnect).toHaveBeenCalledWith('gmail');
    await waitFor(() =>
      expect(within(gmail).getByText('Not connected')).toBeInTheDocument(),
    );
  });

  it('keeps the connection when the confirmation is cancelled', async () => {
    const { services } = renderApp('/services', {
      loggedIn: true,
      services: {
        states: vi.fn<ServicesApi['states']>(async () => connectedGmail),
      },
    });

    await userEvent.click(
      within(await card('Gmail')).getByRole('button', {
        name: 'Disconnect Gmail',
      }),
    );
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Cancel',
      }),
    );

    expect(services.disconnect).not.toHaveBeenCalled();
  });

  it('offers to reconnect a connection the provider refused', async () => {
    renderApp('/services', {
      loggedIn: true,
      services: {
        states: vi.fn<ServicesApi['states']>(async () => [
          {
            id: 'gmail',
            subscribed: true,
            connection: {
              status: 'needs_reauth',
              accountLabel: 'ada@example.com',
              connectedAt: '2026-12-07T13:30:00Z',
            },
          },
        ]),
      },
    });

    const gmail = await card('Gmail');
    expect(gmail).toHaveTextContent('Reconnect needed');
    expect(
      within(gmail).getByRole('button', { name: 'Reconnect Gmail' }),
    ).toBeInTheDocument();
  });

  it('shows "Connected" when the server has no account name', async () => {
    renderApp('/services', {
      loggedIn: true,
      services: {
        states: vi.fn<ServicesApi['states']>(async () => [
          {
            id: 'gmail',
            subscribed: true,
            connection: {
              status: 'active',
              accountLabel: null,
              connectedAt: '2026-12-07T13:30:00Z',
            },
          },
        ]),
      },
    });

    expect(await card('Gmail')).toHaveTextContent('Connected');
    expect(await card('Gmail')).not.toHaveTextContent('Connected as');
  });

  it('shows a service without an account as ready, with no buttons', async () => {
    renderApp('/services', { loggedIn: true });

    const timer = await card('Timer');
    expect(timer).toHaveTextContent('Ready to use');
    expect(within(timer).queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows the result of a connection, then dismisses it', async () => {
    const { router } = renderApp('/services?service=gmail&status=connected', {
      loggedIn: true,
    });

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Gmail is connected.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });

  it('explains a failed connection', async () => {
    renderApp('/services?service=gmail&error=missing_scopes', {
      loggedIn: true,
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Hooked needs every permission it asked Gmail for.',
    );
  });

  it('offers to try again when the catalogue cannot be loaded', async () => {
    const { services } = renderApp('/services', {
      loggedIn: true,
      services: {
        catalog: vi
          .fn<ServicesApi['catalog']>()
          .mockRejectedValueOnce(new ServicesError('network'))
          .mockResolvedValue({
            version: '1.0.0',
            services: [],
            conditionOperators: [],
          }),
      },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Can't reach the server.",
    );
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByText('No services are available yet.'),
    ).toBeInTheDocument();
    expect(services.catalog).toHaveBeenCalledTimes(2);
  });
});
