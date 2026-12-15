import type { ServiceIcon } from './catalog.types.js';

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

/**
 * A brand's own logo, as a standalone SVG document, drawn as on the brand's app icon.
 *
 * @param color The colour of the brand's app icon, for the solid tile behind the logo.
 * @param viewBox The logo's drawing area.
 * @param shapes The SVG elements of the logo, their colours included.
 */
function logoIcon(color: string, viewBox: string, shapes: string): ServiceIcon {
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${shapes}</svg>`,
    color,
  };
}

/** Discord's logo (from Simple Icons, CC0), white on Discord's blurple. */
export const DISCORD_ICON = logoIcon(
  '#5865f2',
  '0 0 24 24',
  '<path fill="#ffffff" d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z"/>',
);

/** GitHub's mark (from Octicons, MIT), white on GitHub's near-black. */
export const GITHUB_ICON = logoIcon(
  '#24292f',
  '0 0 16 16',
  '<path fill="#ffffff" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/>',
);

/** Gmail's logo (the 2020 "M", from Wikimedia Commons), in its own colours on white. */
export const GMAIL_ICON = logoIcon(
  '#ffffff',
  '52 42 88 66',
  '<path fill="#4285f4" d="M58 108h14V74L52 59v43c0 3.32 2.69 6 6 6"/>' +
    '<path fill="#34a853" d="M120 108h14c3.32 0 6-2.69 6-6V59l-20 15"/>' +
    '<path fill="#fbbc04" d="M120 48v26l20-15v-8c0-7.42-8.47-11.65-14.4-7.2"/>' +
    '<path fill="#ea4335" d="M72 74V48l24 18 24-18v26L96 92"/>' +
    '<path fill="#c5221f" d="M52 51v8l20 15V48l-5.6-4.2c-5.94-4.45-14.4-.22-14.4 7.2"/>',
);

/** An envelope, white on Outlook's blue. */
export const OUTLOOK_MAIL_ICON = lineIcon(
  '#0078d4',
  '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
);
