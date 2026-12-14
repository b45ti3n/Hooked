import type { ReactNode } from 'react';

/** Title and one line of intro at the top of a page of the app, on the sea. */
export function PageHeader({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <header className="mb-8 flex flex-col gap-1">
      <h1 className="text-3xl font-extrabold tracking-tight">{title}</h1>
      {children && <p className="text-on-canvas-muted">{children}</p>}
    </header>
  );
}

/** The card shown in place of a page whose data couldn't be loaded. */
export function LoadErrorCard({ children }: { children: ReactNode }) {
  return (
    <div className="flex max-w-xl flex-col items-start gap-4 rounded-card border border-line bg-surface p-5 text-text">
      {children}
    </div>
  );
}
