import {
  createFileRoute,
  useNavigate,
  useRouter,
  type ErrorComponentProps,
} from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { FormAlert } from '../../components/FormAlert';
import { LoadErrorCard, PageHeader } from '../../components/PageHeader';
import { ServiceRow } from '../../components/ServiceRow';
import { Button } from '../../components/ui/Button';
import i18n from '../../i18n';
import { useReloadOnLanguageChange } from '../../i18n/useReloadOnLanguageChange';
import { servicesErrorCode } from '../../services';

const CALLBACK_ERRORS = [
  'access_denied',
  'flow_expired',
  'missing_scopes',
  'provider_error',
] as const;

interface ServicesSearch {
  service?: string;
  status?: 'connected';
  error?: string;
}

export const Route = createFileRoute('/_authenticated/services')({
  validateSearch: (search: Record<string, unknown>): ServicesSearch => ({
    service: typeof search.service === 'string' ? search.service : undefined,
    status: search.status === 'connected' ? 'connected' : undefined,
    error: typeof search.error === 'string' ? search.error : undefined,
  }),
  loader: async ({ context }) => {
    const [catalog, states] = await Promise.all([
      context.services.catalog(i18n.resolvedLanguage ?? 'en'),
      context.services.states(),
    ]);
    return { catalog, states };
  },
  component: ServicesPage,
  errorComponent: ServicesLoadError,
});

/**
 * The services of the catalogue that use an account, with the user's
 * connections. Built-in services (`auth.type` is `none`) are left out. The server sends the
 * browser back here after a connection, with `?service=…&status=connected`
 * or `?service=…&error=<code>` (docs/api.md, connection callback).
 */
function ServicesPage() {
  const { t } = useTranslation();
  const { catalog, states } = Route.useLoaderData();
  const { auth, services } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const router = useRouter();
  useReloadOnLanguageChange();

  // Built-in services, such as the timer, need no account: nothing to do here.
  const connectable = catalog.services.filter(
    (service) => service.auth.type !== 'none',
  );
  const nameOf = (id: string) =>
    catalog.services.find((service) => service.id === id)?.name ?? id;
  const callbackError = (code: string) =>
    (CALLBACK_ERRORS as readonly string[]).includes(code)
      ? t(`services.callback.${code as (typeof CALLBACK_ERRORS)[number]}`, {
          service: nameOf(search.service ?? ''),
        })
      : t('services.callback.unknown', {
          service: nameOf(search.service ?? ''),
        });
  const openProvider = (url: string) => {
    auth.keepForRedirect();
    window.location.assign(url);
  };
  const dismiss = () => void navigate({ to: '/services', search: {} });

  return (
    <>
      <PageHeader title={t('services.title')}>{t('services.intro')}</PageHeader>

      {search.service && (search.status || search.error) && (
        <FormAlert
          tone={search.status === 'connected' ? 'success' : 'error'}
          className="mb-4"
          action={
            <Button variant="ghost" onPress={dismiss} className="!text-text">
              {t('services.dismiss')}
            </Button>
          }
        >
          {search.status === 'connected'
            ? t('services.callback.connected', {
                service: nameOf(search.service),
              })
            : callbackError(search.error ?? '')}
        </FormAlert>
      )}

      {connectable.length === 0 ? (
        <p className="text-on-canvas-muted">{t('services.empty')}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {connectable.map((service) => (
            <li key={service.id}>
              <ServiceRow
                service={service}
                state={
                  states.find((state) => state.id === service.id) ?? {
                    id: service.id,
                    subscribed: false,
                    connection: null,
                  }
                }
                api={services}
                openProvider={openProvider}
                onChanged={() => router.invalidate()}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * Shown when the catalogue can't be loaded, with a button to try again.
 *
 * @param error What the loader threw.
 */
function ServicesLoadError({ error }: ErrorComponentProps) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <>
      <PageHeader title={t('services.title')} />
      <LoadErrorCard>
        <FormAlert className="self-stretch">
          {servicesErrorCode(error) === 'network'
            ? t('services.errors.network')
            : t('services.loadFailed')}
        </FormAlert>
        <Button onPress={() => void router.invalidate()}>
          {t('services.retry')}
        </Button>
      </LoadErrorCard>
    </>
  );
}
