import {
  DISCORD_LOGO,
  GITHUB_LOGO,
  GMAIL_LOGO,
  OUTLOOK_LOGO,
} from './catalog.logos.js';
import type { ServiceIcon } from './catalog.types.js';

/*
 * The brands' logos are the real ones, generated into `catalog.logos.ts` from selfh.st/icons
 * by `catalog.logos.spec.ts` (`pnpm icons:generate`): a new service adds its logo there,
 * never by hand. Only the colour of the tile behind each one is chosen here.
 */

/**
 * A 24×24 white line icon, as a standalone SVG document: the clients show it as an
 * image (`<img src="data:image/svg+xml,…">`), so it can't rely on CSS around it.
 *
 * @param color The colour of the solid tile behind the icon.
 * @param shapes The SVG elements inside the icon.
 */
function lineIcon(color: string, shapes: string): ServiceIcon {
  return {
    svg:
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" ` +
      `stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
      `${shapes}</svg>`,
    color,
  };
}

/** A clock, white on orange. */
export const TIMER_ICON = lineIcon(
  '#f97316',
  '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
);

/** Discord's logo in white, on Discord's blurple. */
export const DISCORD_ICON: ServiceIcon = {
  svg: DISCORD_LOGO,
  color: '#5865f2',
};

/** GitHub's mark in white, on GitHub's near-black. */
export const GITHUB_ICON: ServiceIcon = { svg: GITHUB_LOGO, color: '#24292f' };

/** Gmail's logo, in its own colours on white. */
export const GMAIL_ICON: ServiceIcon = { svg: GMAIL_LOGO, color: '#ffffff' };

/** Outlook's logo, in its own colours on white. */
export const OUTLOOK_ICON: ServiceIcon = {
  svg: OUTLOOK_LOGO,
  color: '#ffffff',
};
