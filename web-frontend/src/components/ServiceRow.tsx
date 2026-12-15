import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServiceDefinition, ServicesApi, ServiceState } from '../services';
import { useServicesErrorMessage } from '../services/useServicesErrorMessage';
import { FormAlert } from './FormAlert';
import { ServiceIcon } from './ServiceIcon';
import { Button } from './ui/Button';
import { AlertIcon } from './ui/icons';
import { ConfirmBody, DialogTrigger, Modal } from './ui/Modal';

type Status = { label: string; tone: 'ok' | 'danger' | 'muted' };

/** Plain text, no pill: only a connection to redo stands out. */
const statusTone: Record<Status['tone'], string> = {
  ok: 'text-text',
  danger: 'font-semibold text-danger',
  muted: 'text-muted',
};

/**
 * One row of the services list: a service of the catalogue, with its logo,
 * and the user's state for it. An OAuth 2.0
 * service can be connected, reconnected or disconnected; a service without an
 * account is ready to use and has no buttons.
 *
 * @param service The service, from the catalogue.
 * @param state The user's state for it.
 * @param api The services API to call.
 * @param openProvider Opens the provider's consent page at `url`.
 * @param onChanged Called after a change, to reload the states.
 */
export function ServiceRow({
  service,
  state,
  api,
  openProvider,
  onChanged,
}: {
  service: ServiceDefinition;
  state: ServiceState;
  api: ServicesApi;
  openProvider: (url: string) => void;
  onChanged: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const errorMessage = useServicesErrorMessage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = `service-${service.id}`;
  const usesAccount = service.auth.type === 'oauth2';
  const connection = state.connection;
  const isActive = connection?.status === 'active';

  const act = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  };

  const connect = () =>
    act(async () => openProvider(await api.authorizeConnection(service.id)));

  const disconnect = () =>
    act(async () => {
      await api.disconnect(service.id);
      await onChanged();
      setBusy(false);
    });

  let status: Status;
  if (!usesAccount) {
    status = { label: t('services.status.ready'), tone: 'ok' };
  } else if (isActive) {
    status = {
      label: connection.accountLabel
        ? t('services.status.connectedAs', { account: connection.accountLabel })
        : t('services.status.connected'),
      tone: 'ok',
    };
  } else if (connection) {
    status = { label: t('services.status.needsReauth'), tone: 'danger' };
  } else {
    status = { label: t('services.status.notConnected'), tone: 'muted' };
  }

  return (
    <article
      aria-labelledby={titleId}
      className="flex flex-col gap-3 rounded-card border border-line bg-surface px-5 py-4 text-text"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-4">
          <ServiceIcon icon={service.icon} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <h2 id={titleId} className="font-bold">
                {service.name}
              </h2>
              <p className="text-xs text-muted">
                {t('services.actions', { count: service.actions.length })}
                {' · '}
                {t('services.reactions', { count: service.reactions.length })}
                {' · '}
                {usesAccount
                  ? t('services.needsAccount')
                  : t('services.noAccount')}
              </p>
            </div>
            <p className="mt-0.5 text-sm text-muted">{service.description}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:shrink-0 sm:justify-end">
          <p
            className={`flex items-center gap-1.5 text-sm ${statusTone[status.tone]}`}
          >
            {status.tone === 'danger' && <AlertIcon />}
            {status.label}
          </p>
          {usesAccount && (
            <div className="flex flex-wrap gap-2">
              {!isActive && (
                <Button isDisabled={busy} onPress={connect}>
                  {connection
                    ? t('services.reconnect', { service: service.name })
                    : t('services.connect', { service: service.name })}
                </Button>
              )}
              {connection && (
                <DialogTrigger>
                  <Button variant="secondary" isDisabled={busy}>
                    {t('services.disconnect', { service: service.name })}
                  </Button>
                  <Modal
                    title={t('services.disconnectTitle', {
                      service: service.name,
                    })}
                  >
                    {({ close }) => (
                      <ConfirmBody
                        actions={
                          <>
                            <Button variant="secondary" onPress={close}>
                              {t('services.cancel')}
                            </Button>
                            <Button
                              variant="danger"
                              onPress={() => {
                                close();
                                void disconnect();
                              }}
                            >
                              {t('services.confirmDisconnect')}
                            </Button>
                          </>
                        }
                      >
                        {connection.accountLabel
                          ? t('services.disconnectBody', {
                              service: service.name,
                              account: connection.accountLabel,
                            })
                          : t('services.disconnectBodyNoAccount', {
                              service: service.name,
                            })}
                      </ConfirmBody>
                    )}
                  </Modal>
                </DialogTrigger>
              )}
            </div>
          )}
        </div>
      </div>

      {error && <FormAlert>{error}</FormAlert>}
    </article>
  );
}
