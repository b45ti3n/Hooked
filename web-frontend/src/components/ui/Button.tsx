import {
  Button as AriaButton,
  type ButtonProps as AriaButtonProps,
  composeRenderProps,
} from 'react-aria-components';

/**
 * - `primary`: the one most likely action of a view: deep sea blue, or pale light in dark.
 * - `secondary`: any other action, on a card or panel.
 * - `danger`: confirms something that can't be undone; only in a dialog.
 * - `ghost`: a quiet action; takes the colour of the text around it.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

export interface ButtonProps extends AriaButtonProps {
  variant?: ButtonVariant;
}

const base =
  'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full px-5 py-2 text-sm font-bold transition-colors outline-none ' +
  'data-[focus-visible]:outline-3 data-[focus-visible]:outline-offset-2 data-[focus-visible]:outline-focus ' +
  'data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50';

const variants: Record<ButtonVariant, string> = {
  primary:
    'bg-primary text-primary-contrast data-[hovered]:bg-primary-hover data-[pressed]:bg-primary-hover',
  secondary:
    'border border-border bg-surface text-text data-[hovered]:border-text data-[hovered]:bg-subtle data-[pressed]:bg-subtle',
  danger:
    'bg-danger text-danger-contrast data-[hovered]:bg-danger-hover data-[pressed]:bg-danger-hover',
  ghost:
    'text-current data-[hovered]:bg-current/10 data-[pressed]:bg-current/15',
};

/** Accessible button: keyboard, focus ring and press states come from React Aria. */
export function Button({
  variant = 'primary',
  className,
  ...props
}: ButtonProps) {
  return (
    <AriaButton
      {...props}
      className={composeRenderProps(
        className,
        (custom) => `${base} ${variants[variant]} ${custom ?? ''}`,
      )}
    />
  );
}
