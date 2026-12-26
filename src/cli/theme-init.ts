import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { CONFIG_FILE } from '../config.ts';
import { AIRY_COLOURS, THEME_API } from '../theme/themes.ts';
import { THEME_FILE } from '../util.ts';
import { titleFromFolder } from './init.ts';

/** What `plainnib theme init` did. */
export interface ThemeInit {
  /** The theme's folder, as the `theme` setting names it: `./brand`. */
  setting: string;
  /** The files written, relative to the content folder. */
  files: string[];
  /** Whether the settings now name the theme, or already named another, which is kept. */
  settings: 'set' | 'kept';
}

/** A theme folder's name: letters, digits, `-` and `_`, not starting with `.`, so the content walk reads its parent. */
const NAME = /^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u;

/**
 * Writes a theme to start from into a new folder of the content folder: a `theme.json` with each of
 * Airy's colours and its fonts, a `theme.css` that lists the variables, and a README. Then names it
 * in the settings, unless they already name a theme. A folder that is there already is refused, as
 * `plainnib init` refuses a folder with files in it.
 */
export async function initTheme(folder: string, name = 'brand'): Promise<ThemeInit> {
  if (!NAME.test(name)) {
    throw new Error(`The theme's folder name must be letters, digits, "-" and "_", such as brand, not ${JSON.stringify(name)}.`);
  }
  const root = resolve(folder);
  const info = await stat(root).catch(() => undefined);
  if (!info?.isDirectory()) throw new Error(`${folder} isn't a folder. Give the content folder, the one that holds ${CONFIG_FILE}.`);
  const target = join(root, name);
  if (await stat(target).catch(() => undefined)) {
    throw new Error(`${name} is already in ${folder === '.' ? 'this folder' : folder}, so theme init would mix its files with what is there. Pick another name, as in: npx plainnib theme init my-theme`);
  }

  const settingsFile = join(root, CONFIG_FILE);
  // Without settings this may not be the docs, such as the project's folder above them, so nothing is written.
  const text = await readFile(settingsFile, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    throw new Error(
      `There is no ${CONFIG_FILE} in ${folder === '.' ? 'this folder' : folder}, so it may not be the docs, and theme init changed nothing. ` +
        `Give the content folder, as in: npx plainnib theme init ${name} docs-site. For docs with no settings yet, first make ${CONFIG_FILE} holding {}.`,
    );
  });
  let settings: Record<string, unknown>;
  try {
    settings = JSON.parse(text) as Record<string, unknown>;
  } catch (error) {
    throw new Error(`${CONFIG_FILE} isn't valid JSON, so theme init changed nothing: ${(error as Error).message}`);
  }
  if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) {
    throw new Error(`${CONFIG_FILE} must hold an object, so theme init changed nothing.`);
  }

  const setting = `./${name}`;
  const title = titleFromFolder(name);
  const files: [string, string][] = [
    [THEME_FILE, themeJson(title)],
    ['theme.css', themeCss(title)],
    ['README.md', readme(title, setting)],
  ];
  await mkdir(target);
  try {
    for (const [file, content] of files) await writeFile(join(target, file), content, { flag: 'wx' });
  } catch (error) {
    await rm(target, { recursive: true, force: true });
    throw new Error(`Could not write the theme, so nothing was changed: ${(error as Error).message}`);
  }
  const written = files.map(([file]) => `${name}/${file}`);

  // A theme the settings already name is kept. `{"accent": …}` alone names none: it is Airy with that accent.
  const current = settings.theme;
  const named = typeof current === 'string' || (typeof current === 'object' && current !== null && 'name' in current);
  if (named) return { setting, files: written, settings: 'kept' };
  settings.theme = typeof current === 'object' && current !== null && !Array.isArray(current) ? { name: setting, ...current } : setting;
  // Written beside the file, then put in its place, so a write that fails leaves it as it was.
  const temp = join(root, `.${CONFIG_FILE}-${randomUUID().slice(0, 8)}`);
  try {
    await writeFile(temp, `${JSON.stringify(settings, null, 2)}\n`);
    await rename(temp, settingsFile);
  } catch (error) {
    await rm(temp, { force: true });
    await rm(target, { recursive: true, force: true });
    throw new Error(`Could not write ${CONFIG_FILE}, so the theme was removed and nothing was changed: ${(error as Error).message}`);
  }
  return { setting, files: written, settings: 'set' };
}

function themeJson(title: string): string {
  const theme = {
    api: THEME_API,
    name: title,
    colours: { light: { ...AIRY_COLOURS.light }, dark: { ...AIRY_COLOURS.dark } },
    fonts: { text: 'inter', code: 'system' },
    styles: ['theme.css'],
  };
  return `${JSON.stringify(theme, null, 2)}\n`;
}

function themeCss(title: string): string {
  return `/*
 * ${title}: a plainnib theme. theme.json gives its colours and fonts; this file is for the rest.
 *
 * Pages load plainnib's CSS, then the layout's, then the theme's colours and fonts, then this
 * file, then the site's own "styles". A rule here wins over plainnib's own.
 *
 * The variables a theme can change. The colours can also go in theme.json, for each mode.
 *
 *   --bg            the page
 *   --bg-soft       soft backgrounds: the search box, a link under the pointer
 *   --fg            headings and text
 *   --muted         quieter text: the lead, the sidebar, dates
 *   --border        lines and outlines
 *   --accent        links, the page in the sidebar, filled buttons
 *   --accent-soft   the background of the page in the sidebar, and of other marks
 *                   (made from --accent unless the theme gives it)
 *   --on-accent     text on buttons filled with the accent (the page's colour unless given)
 *   --code-bg       code blocks
 *   --shadow        the shadow of menus and dialogs
 *   --font          text
 *   --font-heading  headings
 *   --mono          code
 *   --radius-sm     the corners of small marks, such as keys
 *   --radius        the corners of buttons and the sidebar's links
 *   --radius-lg     the corners of panels: code blocks, callouts, cards
 *   --header-h      the header's height
 *   --sidebar-w     the sidebar's width
 *   --toc-w         the width of the list of headings beside the page
 *   --content-max   the width of the page's text
 *
 * <html> has data-theme="light" or data-theme="dark" when a reader picks a mode, and
 * data-frame="notebook" and so on when the site uses another layout, for rules that apply to one.
 */

:root {
  /* --radius: 10px; */
}
`;
}

function readme(title: string, setting: string): string {
  return `# ${title}

A theme for this plainnib site. The settings name it with \`"theme": "${setting}"\`.

- \`theme.json\` gives the theme's colours, for light mode and dark mode, and its fonts.
- \`theme.css\` changes anything else: shapes, sizes, type.

Because this folder holds a \`theme.json\`, plainnib never reads it as pages of the docs. Run \`npx plainnib dev\` and save a file here: the preview reloads.

To share the theme, give this folder a \`package.json\` named \`plainnib-theme-<name>\` with the keyword \`plainnib-theme\`, and publish it to npm. The [themes guide](https://www.plainnib.com/guides/themes/) explains every field.
`;
}
