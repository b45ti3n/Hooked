import {
  createFileRoute,
  Outlet,
  redirect,
  useMatches,
} from '@tanstack/react-router';
import { AppSidebar } from '../components/AppSidebar';

export const Route = createFileRoute('/_authenticated')({
  beforeLoad: async ({ context, location }) => {
    if (!(await context.auth.restore())) {
      throw redirect({ to: '/login', search: { redirect: location.href } });
    }
  },
  component: AppShell,
});

/**
 * Layout route for every page that needs a session. Child routes live in
 * src/routes/_authenticated/. Signed-out visitors are sent to /login, with
 * the page they asked for kept in ?redirect= so they come back after login.
 * A child route with `staticData: { fullBleed: true }` gets the whole content
 * area instead of the centered column (the workflow editor's canvas).
 */
function AppShell() {
  const fullBleed = useMatches({
    select: (matches) => matches.some((match) => match.staticData.fullBleed),
  });
  if (fullBleed) {
    return (
      <div className="flex h-screen flex-col md:flex-row">
        <AppSidebar />
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-canvas text-on-canvas lg:overflow-hidden">
          <Outlet />
        </main>
      </div>
    );
  }
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <AppSidebar />
      <main className="isolate flex-1 bg-canvas px-4 py-8 text-on-canvas md:px-10 md:py-10">
        <div className="mx-auto w-full max-w-6xl">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
