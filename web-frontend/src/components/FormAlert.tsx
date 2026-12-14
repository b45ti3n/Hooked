import type { ReactNode } from 'react';
import { AlertIcon } from './ui/icons';

/**
 * A message above a form or in a panel. Errors are announced to screen
 * readers right away. It has no outer margin: the layout around it spaces it.
 *
 * @param action A button on the right, such as Dismiss.
 */
export function FormAlert({
  tone = 'error',
  action,
  className,
  children,
}: {
  tone?: 'error' | 'info' | 'success';
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const toneClass = {
    error: 'border-danger text-danger',
    info: 'border-live text-text',
    success: 'border-success text-success',
  }[tone];
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex items-start gap-3 rounded-control border-l-4 bg-subtle py-2 pr-2 pl-3 text-sm ${toneClass} ${className ?? ''}`}
    >
      {tone === 'error' && <AlertIcon className="mt-1 size-4" />}
      <div className="min-w-0 flex-1 py-0.5">{children}</div>
      {action}
    </div>
  );
}
