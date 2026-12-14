import type { ReactNode } from 'react';
import { LanguageSwitcher } from './LanguageSwitcher';
import { Logo } from './Logo';
import { ThemeSwitcher } from './ThemeSwitcher';

/** Decorative waves at the bottom of the sign-in pages. */
function Waves() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 1440 320"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 w-full"
    >
      <path
        className="fill-wave/5"
        d="M0 160c120-40 240-60 360-40s240 80 360 80 240-60 360-80 240 0 360 40v160H0z"
      />
      <path
        className="fill-wave/10"
        d="M0 210c160-50 320-60 480-30s320 70 480 60 320-60 480-70v150H0z"
      />
      <path
        className="fill-wave/15"
        d="M0 260c200-30 400-40 600-10s400 40 560 20 200-30 280-30v80H0z"
      />
    </svg>
  );
}

/**
 * Frame of the pages shown outside the app (sign in, register, email
 * confirmation, provider callback, page not found): waves under a
 * card. The card stacks its children 16 px apart.
 */
export function AuthLayout({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-canvas px-4 pt-20 pb-16">
      <div className="absolute top-4 right-4 z-10 flex gap-2">
        <LanguageSwitcher className="w-36" />
        <ThemeSwitcher className="w-32" />
      </div>
      <Waves />
      <main className="relative z-10 w-full max-w-sm rounded-dialog border border-line bg-surface p-8 text-text">
        <Logo className="mb-6 text-2xl" />
        <h1 className="mb-4 text-2xl font-extrabold">{title}</h1>
        <div className="flex flex-col gap-4">{children}</div>
      </main>
    </div>
  );
}
