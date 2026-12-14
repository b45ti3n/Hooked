export const labelClass = 'text-sm font-bold text-text';
export const descriptionClass = 'text-sm text-muted';
export const errorClass =
  'flex items-start gap-1.5 text-sm font-semibold text-danger';
export const controlClass =
  'min-h-11 w-full rounded-control border border-border bg-surface px-3 py-2 text-sm text-text outline-none transition-colors placeholder:text-muted ' +
  'data-[hovered]:border-text data-[focused]:border-accent data-[focus-visible]:outline-3 data-[focus-visible]:outline-offset-1 data-[focus-visible]:outline-focus ' +
  'data-[invalid]:border-danger data-[disabled]:opacity-50';

/** The floating panel of a dropdown or menu. */
export const popoverClass =
  'rounded-control border border-line bg-surface text-text shadow-lg shadow-scrim/20';
/** One choice of a dropdown or menu. */
export const listItemClass =
  'cursor-pointer rounded-lg px-3 py-2 text-sm outline-none data-[disabled]:cursor-not-allowed data-[focused]:bg-subtle data-[selected]:font-bold';

/** A text link: orange and underlined, like every link of the app. */
export const linkClass =
  'rounded-sm font-bold text-accent underline underline-offset-2 outline-none hover:text-accent-hover hover:decoration-2 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-focus';
