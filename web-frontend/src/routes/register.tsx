import { createFileRoute, Link, redirect } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { Form } from 'react-aria-components';
import { useTranslation } from 'react-i18next';
import { AuthError, authErrorCode } from '../auth';
import { useAuthErrorMessage } from '../auth/useAuthErrorMessage';
import { AuthLayout } from '../components/AuthLayout';
import { FormAlert } from '../components/FormAlert';
import { Button } from '../components/ui/Button';
import { linkClass } from '../components/ui/fieldStyles';
import { TextField } from '../components/ui/TextField';

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

export const Route = createFileRoute('/register')({
  beforeLoad: async ({ context }) => {
    if (await context.auth.restore()) throw redirect({ to: '/' });
  },
  component: RegisterPage,
});

function RegisterPage() {
  const { t, i18n } = useTranslation();
  const errorMessage = useAuthErrorMessage();
  const { auth } = Route.useRouteContext();
  const [password, setPassword] = useState('');
  const [isSubmitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [registeredEmail, setRegisteredEmail] = useState<string | null>(null);

  const passwordProblem = (value: string) => {
    if (!value) return null;
    if (value.length < PASSWORD_MIN)
      return t('errors.fields.passwordTooShort', { min: PASSWORD_MIN });
    if (value.length > PASSWORD_MAX)
      return t('errors.fields.passwordTooLong', { max: PASSWORD_MAX });
    return null;
  };

  const toFieldErrors = (caught: AuthError) =>
    Object.fromEntries(
      caught.fieldErrors.map(({ path, code }) => {
        const field = path.replace(/^\//, '');
        if (code === 'too_short')
          return [
            field,
            t('errors.fields.passwordTooShort', { min: PASSWORD_MIN }),
          ];
        if (code === 'too_long')
          return [
            field,
            t('errors.fields.passwordTooLong', { max: PASSWORD_MAX }),
          ];
        return [
          field,
          field === 'email'
            ? t('errors.fields.email')
            : errorMessage('validation_failed'),
        ];
      }),
    );

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get('email'));
    setSubmitting(true);
    setError(null);
    setFieldErrors({});
    try {
      await auth.service.register({
        email,
        password: String(data.get('password')),
        locale: i18n.resolvedLanguage ?? 'en',
      });
      setRegisteredEmail(email);
    } catch (caught) {
      if (caught instanceof AuthError && caught.code === 'validation_failed') {
        setFieldErrors(toFieldErrors(caught));
      } else {
        setError(errorMessage(authErrorCode(caught)));
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (registeredEmail) {
    return (
      <AuthLayout title={t('auth.register.doneTitle')}>
        <FormAlert tone="success">
          {t('auth.register.doneBody', { email: registeredEmail })}
        </FormAlert>
        <Link to="/login" className={`self-start text-sm ${linkClass}`}>
          {t('auth.register.backToLogin')}
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={t('auth.register.title')}>
      {error && <FormAlert>{error}</FormAlert>}

      <Form
        onSubmit={onSubmit}
        validationErrors={fieldErrors}
        className="flex flex-col gap-4"
      >
        <TextField
          name="email"
          type="email"
          label={t('auth.register.email')}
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
          label={t('auth.register.password')}
          description={t('auth.register.passwordHint')}
          autoComplete="new-password"
          isRequired
          value={password}
          onChange={setPassword}
          validate={passwordProblem}
          errorMessage={(validation) =>
            validation.validationDetails.valueMissing
              ? t('errors.required')
              : validation.validationErrors.join(' ')
          }
        />
        <TextField
          name="confirmPassword"
          type="password"
          label={t('auth.register.confirmPassword')}
          autoComplete="new-password"
          isRequired
          validate={(value) =>
            !value || value === password
              ? null
              : t('errors.fields.passwordMismatch')
          }
          errorMessage={(validation) =>
            validation.validationDetails.valueMissing
              ? t('errors.required')
              : validation.validationErrors.join(' ')
          }
        />
        <Button type="submit" isDisabled={isSubmitting} className="mt-2">
          {t('auth.register.submit')}
        </Button>
      </Form>

      <p className="mt-2 text-sm text-muted">
        {t('auth.register.haveAccount')}{' '}
        <Link to="/login" className={linkClass}>
          {t('auth.register.login')}
        </Link>
      </p>
    </AuthLayout>
  );
}
