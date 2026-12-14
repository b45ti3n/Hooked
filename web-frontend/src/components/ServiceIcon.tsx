import type { ServiceIcon as Icon } from '../services';

const sizes = {
  sm: { tile: 'size-8', image: 'size-4' },
  md: { tile: 'size-10', image: 'size-5' },
};

/**
 * A service's logo on a solid tile of its colour, both from the catalogue, like
 * the brand's own app icon. A faint inner ring keeps a dark tile (GitHub's)
 * apart from the dark theme.
 * The SVG is shown as an image, never inlined, so markup from the server can't
 * run anything.
 *
 * @param icon The service's `icon`, from the catalogue.
 * @param size `sm` on the workflow canvas, `md` in lists.
 */
export function ServiceIcon({
  icon,
  size = 'md',
}: {
  icon: Icon;
  size?: keyof typeof sizes;
}) {
  return (
    <span
      aria-hidden="true"
      className={`flex ${sizes[size].tile} shrink-0 items-center justify-center rounded-control ring-1 ring-white/10 ring-inset`}
      style={{ backgroundColor: icon.color }}
    >
      <img
        alt=""
        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(icon.svg)}`}
        className={sizes[size].image}
        draggable={false}
      />
    </span>
  );
}
