import { createFileRoute, Link, redirect } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { authErrorCode } from '../../auth';
import { useAuthErrorMessage } from '../../auth/useAuthErrorMessage';
import { AuthLayout } from '../../components/AuthLayout';
import { FormAlert } from '../../components/FormAlert';
import { linkClass } from '../../components/ui/fieldStyles';

export const Route = createFileRoute('/auth/callback')({
  validateSearch: (search: Record<string, unknown>) => ({
    code: typeof search.code === 'string' ? search.code : undefined,
    error: typeof search.error === 'string' ? search.error : undefined,
  }),
  loaderDeps: ({ search }) => ({ code: search.code, error: search.error }),
  loader: async ({ context, deps }) => {
    if (deps.error || !deps.code) return { code: deps.error ?? 'invalid_code' };
    try {
      await context.auth.completeProviderSignIn(deps.code);
    } catch (caught) {
      return { code: authErrorCode(caught) };
    }
    throw redirect({ to: '/' });
  },
  staleTime: Infinity,
  component: CallbackPage,
});

/**
 * Where the server sends the browser back after "Sign in with…":
 * <web>/auth/callback?code=… on success, ?error=<code> on failure
 * (docs/api.md, OIDC callback). The one-time code is swapped for tokens.
 */
function CallbackPage() {
  const { t } = useTranslation();
  const errorMessage = useAuthErrorMessage();
  const { code } = Route.useLoaderData();

  return (
    <AuthLayout title={t('auth.callback.failed')}>
      <FormAlert>{errorMessage(code)}</FormAlert>
      <Link to="/login" className={`self-start text-sm ${linkClass}`}>
        {t('auth.callback.backToLogin')}
      </Link>
    </AuthLayout>
  );
}
