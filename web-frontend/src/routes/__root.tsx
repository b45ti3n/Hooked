import {
  createRootRouteWithContext,
  Link,
  Outlet,
} from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { Session } from '../auth';
import type { ServicesApi } from '../services';
import type { WorkflowsApi } from '../workflows';
import { AuthLayout } from '../components/AuthLayout';
import { linkClass } from '../components/ui/fieldStyles';
import { ToastRegion } from '../components/ui/Toast';

export interface RouterContext {
  auth: Session;
  services: ServicesApi;
  workflows: WorkflowsApi;
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: NotFound,
});

function RootLayout() {
  return (
    <>
      <Outlet />
      <ToastRegion />
    </>
  );
}

function NotFound() {
  const { t } = useTranslation();
  return (
    <AuthLayout title={t('errors.notFound')}>
      <Link to="/" className={`self-start text-sm ${linkClass}`}>
        {t('errors.backHome')}
      </Link>
    </AuthLayout>
  );
}
