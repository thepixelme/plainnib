import type { LightDark } from '../config.ts';
import { CONFIG_FILE } from '../config.ts';

/** The page backgrounds of the default theme, Airy, which an accent colour must stand out from. */
const BACKGROUNDS: LightDark = { light: '#ffffff', dark: '#101412' };
/** The web accessibility guidelines' minimum contrast for ordinary text. */
export const MIN_CONTRAST = 4.5;

/** How light a `#rgb` or `#rrggbb` colour looks, from 0 (black) to 1 (white), as WCAG measures it. */
function luminance(hex: string): number {
  const digits = hex.length === 4 ? [...hex.slice(1)].map((d) => d + d).join('') : hex.slice(1);
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map((i) => {
    const value = Number.parseInt(digits.slice(i, i + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast between two colours, from 1 (the same) to 21 (black on white). */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

/** Warns when the accent colour would be hard to read on the page's background, in either mode: Airy's, or the theme's. */
export function accentWarnings(accent: LightDark | undefined, backgrounds: LightDark = BACKGROUNDS): string[] {
  if (!accent) return [];
  const single = accent.light === accent.dark;
  const warnings: string[] = [];
  for (const mode of ['light', 'dark'] as const) {
    const ratio = contrast(accent[mode], backgrounds[mode]);
    if (ratio < MIN_CONTRAST) {
      warnings.push(
        `${CONFIG_FILE}: the accent colour ${accent[mode]} is hard to read on the ${mode} background: ` +
          `its contrast is ${ratio.toFixed(1)} to 1, and text needs at least ${MIN_CONTRAST} to 1.` +
          (single ? ' Give each mode its own colour: "accent": {"light": "…", "dark": "…"}.' : ''),
      );
    }
  }
  return warnings;
}
