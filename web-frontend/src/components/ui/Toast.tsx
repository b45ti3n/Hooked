import { useTranslation } from 'react-i18next';
import {
  Button,
  Text,
  UNSTABLE_Toast as AriaToast,
  UNSTABLE_ToastContent as ToastContent,
  UNSTABLE_ToastRegion as AriaToastRegion,
} from 'react-aria-components';
import { CloseIcon } from './icons';
import { toastQueue, type ToastTone } from './toastQueue';

const toneClass: Record<ToastTone, string> = {
  info: 'bg-live',
  success: 'bg-success',
  error: 'bg-danger',
};

/** Renders the queued toasts. Mount it once, in the root route. */
export function ToastRegion() {
  const { t } = useTranslation();
  return (
    <AriaToastRegion
      queue={toastQueue}
      aria-label={t('common.notifications')}
      className="pointer-events-none fixed right-4 bottom-4 left-4 z-50 flex flex-col-reverse items-end gap-2 outline-none"
    >
      {({ toast }) => (
        <AriaToast
          toast={toast}
          className="pointer-events-auto relative flex w-full max-w-sm items-start gap-3 overflow-hidden rounded-card border border-line bg-surface py-3 pr-2 pl-5 text-text shadow-lg shadow-scrim/25 outline-none data-[focus-visible]:outline-3 data-[focus-visible]:outline-focus"
        >
          <span
            aria-hidden="true"
            className={`absolute inset-y-0 left-0 w-1.5 ${toneClass[toast.content.tone ?? 'info']}`}
          />
          <ToastContent className="flex flex-1 flex-col gap-0.5 py-1">
            <Text slot="title" className="text-sm font-bold">
              {toast.content.title}
            </Text>
            {toast.content.description && (
              <Text slot="description" className="text-sm text-muted">
                {toast.content.description}
              </Text>
            )}
          </ToastContent>
          <Button
            slot="close"
            aria-label={t('common.dismiss')}
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted outline-none data-[focus-visible]:outline-3 data-[focus-visible]:outline-focus data-[hovered]:bg-subtle data-[hovered]:text-text"
          >
            <CloseIcon />
          </Button>
        </AriaToast>
      )}
    </AriaToastRegion>
  );
}
