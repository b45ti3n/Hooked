import { Link, useNavigate, useRouteContext } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogTrigger,
  Modal,
  ModalOverlay,
} from 'react-aria-components';
import { LanguageSwitcher } from './LanguageSwitcher';
import { Logo } from './Logo';
import { ThemeSwitcher } from './ThemeSwitcher';
import { Button } from './ui/Button';
import {
  CloseIcon,
  LogOutIcon,
  MenuIcon,
  PlugIcon,
  WorkflowIcon,
} from './ui/icons';

const focusRing =
  'outline-none focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-focus';

/**
 * One entry of the main nav. The current page gets a filled row, a heavier
 * weight and an orange icon, so it doesn't rely on colour alone.
 */
function NavLink({
  to,
  icon,
  children,
  onNavigate,
}: {
  to: '/workflows' | '/services';
  icon: ReactNode;
  children: ReactNode;
  onNavigate?: () => void;
}) {
  return (
    <Link
      to={to}
      onClick={onNavigate}
      className={`flex min-h-11 items-center gap-3 rounded-control px-3 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/5 hover:text-text ${focusRing}`}
      activeProps={{
        className: '!bg-sidebar-active !font-extrabold !text-text',
      }}
    >
      <span className="flex in-aria-[current=page]:text-accent">{icon}</span>
      {children}
    </Link>
  );
}

/** Logo, main nav and account controls. Shared by the desktop sidebar and the mobile drawer. */
function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const { auth } = useRouteContext({ from: '__root__' });
  const navigate = useNavigate();

  const logout = async () => {
    onNavigate?.();
    await auth.logout();
    void navigate({ to: '/login' });
  };

  return (
    <div className="flex h-full flex-col gap-8 p-4">
      <Link
        to="/"
        onClick={onNavigate}
        className={`self-start rounded-md px-1 text-xl text-text ${focusRing}`}
      >
        <Logo />
      </Link>

      <nav aria-label={t('nav.label')} className="flex flex-col gap-1">
        <NavLink
          to="/workflows"
          icon={<WorkflowIcon />}
          onNavigate={onNavigate}
        >
          {t('nav.workflows')}
        </NavLink>
        <NavLink to="/services" icon={<PlugIcon />} onNavigate={onNavigate}>
          {t('nav.services')}
        </NavLink>
      </nav>

      <div className="mt-auto flex flex-col gap-2 border-t border-line pt-4">
        <LanguageSwitcher />
        <ThemeSwitcher />
        <Button
          variant="ghost"
          onPress={logout}
          className="!justify-start !px-3"
        >
          <LogOutIcon />
          {t('auth.logout')}
        </Button>
      </div>
    </div>
  );
}

/**
 * Navigation of the app shell: a sidebar on wide screens, a top bar with a
 * menu button that opens the same content in a drawer on small screens.
 */
export function AppSidebar() {
  const { t } = useTranslation();

  return (
    <>
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 border-r border-line bg-sidebar text-text md:block">
        <SidebarContent />
      </aside>

      <div className="flex items-center justify-between border-b border-line bg-sidebar px-4 py-2 text-text md:hidden">
        <Link to="/" className={`rounded-md text-lg text-text ${focusRing}`}>
          <Logo />
        </Link>
        <DialogTrigger>
          <Button
            variant="ghost"
            aria-label={t('nav.openMenu')}
            className="size-11 !px-0"
          >
            <MenuIcon className="size-5" />
          </Button>
          <ModalOverlay
            isDismissable
            className="fixed inset-0 z-40 bg-scrim/60 data-[entering]:animate-scrim-in data-[exiting]:animate-scrim-out"
          >
            <Modal className="fixed inset-y-0 left-0 w-72 max-w-[85vw] bg-sidebar text-text shadow-xl shadow-scrim/30">
              <Dialog
                aria-label={t('nav.label')}
                className="h-full outline-none"
              >
                {({ close }) => (
                  <div className="relative h-full">
                    <Button
                      variant="ghost"
                      aria-label={t('nav.closeMenu')}
                      onPress={close}
                      className="absolute top-3 right-3 size-11 !px-0"
                    >
                      <CloseIcon className="size-5" />
                    </Button>
                    <SidebarContent onNavigate={close} />
                  </div>
                )}
              </Dialog>
            </Modal>
          </ModalOverlay>
        </DialogTrigger>
      </div>
    </>
  );
}
