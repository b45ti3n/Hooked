import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';

/** The Hooked hook. Drawn in the current text colour, hanging from the fishing line (`--hook-line`). */
export function HookIcon({
  className,
  style,
}: {
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      viewBox="0 0 40 64"
      fill="none"
      aria-hidden="true"
      className={className}
      style={style}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <g stroke="var(--hook-line)" strokeWidth="2.5">
        <rect x="14" y="2" width="12" height="4" rx="2" />
        <rect x="14" y="6.5" width="12" height="4" rx="2" />
        <rect x="14" y="11" width="12" height="4" rx="2" />
      </g>
      <g stroke="currentColor" strokeWidth="3.5">
        <circle cx="20" cy="22" r="4.5" />
        <path d="M20 26.5V49a9 9 0 0 1-18 0v-9l6 7" />
      </g>
    </svg>
  );
}

/** Icon and name, used in the sidebar and on the sign-in pages. */
export function Logo({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <span
      className={`inline-flex items-center gap-2 font-extrabold tracking-tight ${className ?? ''}`}
    >
      <HookIcon className="h-[1.6em] w-auto text-primary" />
      {t('app.name')}
    </span>
  );
}
