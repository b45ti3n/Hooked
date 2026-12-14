import type { ReactNode } from 'react';
import {
  Dialog,
  Heading,
  Modal as AriaModal,
  ModalOverlay,
  type ModalOverlayProps,
} from 'react-aria-components';

export interface ModalProps extends Omit<ModalOverlayProps, 'children'> {
  title: string;
  children: ReactNode | ((opts: { close: () => void }) => ReactNode);
}

/**
 * Accessible dialog: traps focus, closes on Escape, returns focus to the
 * trigger. Use it inside a <DialogTrigger> with a <Button>, or control it
 * with isOpen / onOpenChange.
 */
export function Modal({
  title,
  children,
  isDismissable = true,
  ...props
}: ModalProps) {
  return (
    <ModalOverlay
      {...props}
      isDismissable={isDismissable}
      className="fixed inset-0 z-40 flex items-center justify-center bg-scrim/60 p-4 data-[entering]:animate-scrim-in data-[exiting]:animate-scrim-out"
    >
      <AriaModal className="w-full max-w-md rounded-dialog border border-line bg-surface p-6 text-text shadow-xl shadow-scrim/30 data-[entering]:animate-dialog-in data-[exiting]:animate-dialog-out">
        <Dialog className="outline-none">
          {({ close }) => (
            <>
              <Heading slot="title" className="mb-2 text-xl font-extrabold">
                {title}
              </Heading>
              {typeof children === 'function' ? children({ close }) : children}
            </>
          )}
        </Dialog>
      </AriaModal>
    </ModalOverlay>
  );
}

/**
 * The body and buttons of a confirmation: what will happen, then Cancel and
 * the action, right-aligned with the action last.
 */
export function ConfirmBody({
  children,
  actions,
}: {
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <>
      <p className="mb-6 text-sm text-muted">{children}</p>
      <div className="flex flex-wrap justify-end gap-2">{actions}</div>
    </>
  );
}

export { DialogTrigger } from 'react-aria-components';
