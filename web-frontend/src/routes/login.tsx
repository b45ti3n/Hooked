import {
  createFileRoute,
  Link,
  redirect,
  useRouter,
} from '@tanstack/react-router';
import { useEffect, useState, type FormEvent } from 'react';
import { Form } from 'react-aria-components';
import { useTranslation } from 'react-i18next';
import { authErrorCode, type SignInProvider } from '../auth';
import { useAuthErrorMessage } from '../auth/useAuthErrorMessage';
import { AuthLayout } from '../components/AuthLayout';
import { FormAlert } from '../components/FormAlert';
import { Button } from '../components/ui/Button';
import { linkClass } from '../components/ui/fieldStyles';
import { TextField } from '../components/ui/TextField';
import { safeRedirect } from '../safeRedirect';

interface LoginSearch {
  redirect?: string;
}

export const Route = createFileRoute('/login')({
  validateSearch: (search: Record<string, unknown>): LoginSearch => ({
    redirect: typeof search.redirect === 'string' ? search.redirect : undefined,
  }),
  beforeLoad: async ({ context, search }) => {
    if (await context.auth.restore()) {
      throw redirect({ href: safeRedirect(search.redirect) });
    }
  },
  component: LoginPage,
});

function LoginPage() {
  const { t } = useTranslation();
  const errorMessage = useAuthErrorMessage();
  const { auth } = Route.useRouteContext();
  const search = Route.useSearch();
  const router = useRouter();
  const [isSubmitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [providers, setProviders] = useState<SignInProvider[]>([]);

  useEffect(() => {
    let active = true;
    auth.service
      .providers()
      .then((list) => active && setProviders(list))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [auth]);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSubmitting(true);
    setError(null);
    try {
      await auth.login(String(data.get('email')), String(data.get('password')));
      router.history.push(safeRedirect(search.redirect));
    } catch (caught) {
      setError(errorMessage(authErrorCode(caught)));
    } finally {
      setSubmitting(false);
    }
  };

  const signInWith = async (provider: SignInProvider) => {
    setError(null);
    try {
      window.location.assign(await auth.service.authorizeProvider(provider.id));
    } catch (caught) {
      setError(errorMessage(authErrorCode(caught)));
    }
  };

  return (
    <AuthLayout title={t('auth.login.title')}>
      {error && <FormAlert>{error}</FormAlert>}

      <Form onSubmit={onSubmit} className="flex flex-col gap-4">
        <TextField
          name="email"
          type="email"
          label={t('auth.login.email')}
          autoComplete="email"
          isRequired
          validate={(value) =>
            !value || value.includes('@') ? null : t('errors.fields.email')
          }
          errorMessage={(validation) =>
            validation.validationDetails.valueMissing
              ? t('errors.required')
              : validation.validationErrors.join(' ')
          }
        />
        <TextField
          name="password"
          type="password"
          label={t('auth.login.password')}
          autoComplete="current-password"
          isRequired
          errorMessage={t('errors.required')}
        />
        <Button type="submit" isDisabled={isSubmitting} className="mt-2">
          {t('auth.login.submit')}
        </Button>
      </Form>

      {providers.length > 0 && (
        <>
          <p className="flex items-center gap-3 text-sm text-muted before:h-px before:flex-1 before:bg-border/30 after:h-px after:flex-1 after:bg-border/30">
            {t('auth.login.or')}
          </p>
          <div className="flex flex-col gap-2">
            {providers.map((provider) => (
              <Button
                key={provider.id}
                variant="secondary"
                onPress={() => signInWith(provider)}
              >
                {t('auth.login.withProvider', { provider: provider.name })}
              </Button>
            ))}
          </div>
        </>
      )}

      <p className="mt-2 text-sm text-muted">
        {t('auth.login.noAccount')}{' '}
        <Link to="/register" className={linkClass}>
          {t('auth.login.register')}
        </Link>
      </p>
    </AuthLayout>
  );
}
