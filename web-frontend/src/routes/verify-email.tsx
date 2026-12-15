import { createFileRoute, Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { authErrorCode } from '../auth';
import { useAuthErrorMessage } from '../auth/useAuthErrorMessage';
import { AuthLayout } from '../components/AuthLayout';
import { FormAlert } from '../components/FormAlert';
import { linkClass } from '../components/ui/fieldStyles';

export const Route = createFileRoute('/verify-email')({
  validateSearch: (search: Record<string, unknown>) => ({
    token: typeof search.token === 'string' ? search.token : undefined,
  }),
  loaderDeps: ({ search }) => ({ token: search.token }),
  loader: async ({ context, deps }) => {
    if (!deps.token) return { status: 'missing' as const };
    try {
      await context.auth.service.verifyEmail(deps.token);
      return { status: 'confirmed' as const };
    } catch (caught) {
      return { status: 'failed' as const, code: authErrorCode(caught) };
    }
  },
  staleTime: Infinity,
  component: VerifyEmailPage,
});

/**
 * Landing page of the confirmation email: <web>/verify-email?token=…
 * The token works once, so it is sent from the route loader (once per
 * visit), not from an effect that React may run twice.
 */
function VerifyEmailPage() {
  const { t } = useTranslation();
  const errorMessage = useAuthErrorMessage();
  const result = Route.useLoaderData();

  return (
    <AuthLayout title={t('auth.verify.title')}>
      {result.status === 'confirmed' && (
        <FormAlert tone="success">{t('auth.verify.success')}</FormAlert>
      )}
      {result.status === 'missing' && (
        <FormAlert>{t('auth.verify.missing')}</FormAlert>
      )}
      {result.status === 'failed' && (
        <FormAlert>{errorMessage(result.code)}</FormAlert>
      )}

      <div className="flex gap-4 text-sm">
        <Link to="/login" className={linkClass}>
          {t('auth.verify.login')}
        </Link>
        {result.status !== 'confirmed' && (
          <Link to="/register" className={linkClass}>
            {t('auth.verify.register')}
          </Link>
        )}
      </div>
    </AuthLayout>
  );
}
