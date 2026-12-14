import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/nunito';
import './index.css';
import i18n from './i18n';
import { api } from './api/client';
import { createAuthMiddleware } from './api/authMiddleware';
import { createErrorMiddleware } from './api/errors';
import { auth } from './auth';
import { toastQueue } from './components/ui/toastQueue';
import { router } from './router';
import { initTheme } from './theme';

initTheme();

const PUBLIC_PATHS = ['/login', '/register', '/verify-email', '/auth/callback'];

api.use(
  createErrorMiddleware({
    onUnauthorized() {
      const { pathname, href } = router.state.location;
      if (PUBLIC_PATHS.includes(pathname)) return;
      void auth.logout();
      toastQueue.add(
        { title: i18n.t('errors.sessionExpired'), tone: 'info' },
        { timeout: 5000 },
      );
      void router.navigate({ to: '/login', search: { redirect: href } });
    },
    onError(response) {
      if (response && response.status < 500) return;
      const title = response
        ? i18n.t('errors.generic')
        : i18n.t('errors.network');
      toastQueue.add({ title, tone: 'error' }, { timeout: 5000 });
    },
    // The fields that list these choices say themselves why they have none;
    // a workflow on the canvas may ask for many of them at once.
    quietPaths: ['/services/{serviceId}/options/{optionsId}'],
  }),
);
api.use(createAuthMiddleware(auth));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
