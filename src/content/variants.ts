import { missingValue, PROP_IN_TEXT } from '../markdown/show.ts';
import { humanize } from '../util.ts';
import {
  checkAddresses,
  checkParams,
  DEFAULT_LANGUAGE,
  isGroupFolder,
  META_FILE,
  PAGE_FILE,
  variantFoldersOf,
  type Content,
  type Page,
  type ValueFolder,
} from './load.ts';

/*
 * Variant folders. A folder named `[name]`, such as `guides/[framework]/`, makes each page inside it
 * once for each of its values: `guides/[framework]/install.mdx` is the page at `/guides/next/install/`
 * and at `/guides/astro/install/`, with `props.framework` set to `next` or `astro`. The values come
 * from `staticParams` in the folder's `_meta.json`, or in the page's own frontmatter, which then
 * replaces its folders' lists. `[name]` folders inside each other make every pair of values. A page
 * written for one value, `guides/astro/install.mdx`, replaces the page made for that value.
 * Borrowed from Fumadocs' path params: `[name]` folders, `staticParams` in folder files and
 * frontmatter, and written pages winning.
 */

/** A value as the title of its folder in the sidebar: `next` → `Next`. */
export const valueTitle = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

/**
 * Replaces each page in `[name]` folders with a page for each of its values, in the order of the
 * values, and lets a page written for one value replace the page made for it. Notes the folder each
 * value makes, for the sidebar. Stops the build when a `[name]` folder has no values, when a value
 * can't be part of an address, or when two pages would have the same address.
 */
export function addVariantPages(content: Content): void {
  if (!content.pages.some((page) => page.baseFile.includes('['))) return;
  const main = content.i18n?.default ?? DEFAULT_LANGUAGE;
  const stem = (file: string) => file.replace(PAGE_FILE, '');
  /** Each `[name]` folder's values, from its `_meta.json`, checked once. */
  const lists = new Map<string, string[] | undefined>();
  const valuesOf = (folder: string, name: string): string[] | undefined => {
    if (!lists.has(folder)) {
      const meta = content.metas.get(folder);
      const file = meta?.file ?? `${folder}/${META_FILE}`;
      lists.set(folder, meta?.staticParams && checkParams(meta.staticParams, [name], () => file, 'folder').map((values) => values[name] ?? ''));
    }
    return lists.get(folder);
  };
  // A translation is made for the values its original is made for, unless its own frontmatter lists others.
  const ownLists = new Map(content.pages.flatMap((page) => (page.language === main && page.staticParams ? [[stem(page.baseFile), page.staticParams]] : [])));
  const address = (language: string, basePath: string) => content.i18n?.address(language, basePath) ?? basePath;

  const made: Page[] = [];
  for (const page of content.pages) {
    const folders = variantFoldersOf(page.file, page.baseFile);
    if (folders.length === 0) {
      made.push(page);
      continue;
    }
    let combos = page.staticParams ?? ownLists.get(stem(page.baseFile));
    if (!combos) {
      const parts = page.baseFile.split('/');
      combos = [{}];
      for (const { at, name } of folders) {
        const folder = parts.slice(0, at + 1).join('/');
        const values = valuesOf(folder, name);
        if (!values) {
          const meta = content.i18n?.parser === 'dir' ? `${main}/${folder}/${META_FILE}` : `${folder}/${META_FILE}`;
          throw new Error(
            `${page.file}: the folder ${folder} has no values, so its pages can't be made. ` +
              `List them in ${meta}, such as { "staticParams": [{ "${name}": "one" }, { "${name}": "two" }] }, or in this page's frontmatter.`,
          );
        }
        combos = combos.flatMap((combo) => values.map((value) => ({ ...combo, [name]: value })));
      }
    }
    combos.forEach((props, index) => made.push(pageFor(page, folders, props, index, address)));
  }

  // A page written for one value replaces the page made for it, and takes its values.
  const key = (page: Page) => `${page.language}\n${stem(page.baseFile)}`;
  const written = new Map(made.filter((page) => !page.variant).map((page) => [key(page), page]));
  content.pages = made.filter((page) => {
    const own = page.variant && written.get(key(page));
    // A page written for one value replaces only one page; a second would be at the same address, which is checked below.
    if (!own || own.variant || !page.props) return true;
    own.props = page.props;
    own.variant = page.variant;
    own.title = withValues(own.title, own, 'title');
    own.description = withValues(own.description, own, 'description');
    return false;
  });

  // The folder each value makes, in the order of the values.
  const variants = new Map<string, ValueFolder>();
  const counts = new Map<string, number>();
  const ordered = content.pages.filter((page) => page.variant).sort((a, b) => (a.variant?.index ?? 0) - (b.variant?.index ?? 0));
  for (const page of ordered) {
    const template = (page.variant?.file ?? '').split('/');
    const parts = page.baseFile.split('/');
    for (const { at, name } of variantFoldersOf(page.file, page.variant?.file ?? '')) {
      const path = parts.slice(0, at + 1).join('/');
      if (variants.has(path)) continue;
      const folder = template.slice(0, at + 1).join('/');
      const index = counts.get(folder) ?? 0;
      counts.set(folder, index + 1);
      variants.set(path, { folder, name, value: page.props?.[name] ?? '', index });
    }
  }
  if (variants.size > 0) content.variants = variants;

  for (const page of content.pages) if (page.variant) content.i18n?.checkPage(page);
  checkAddresses(content.pages);
}

/** The page a file in `[name]` folders makes for one set of values. */
function pageFor(
  page: Page,
  folders: { at: number; name: string }[],
  props: Record<string, string>,
  index: number,
  address: (language: string, basePath: string) => string,
): Page {
  const parts = page.baseFile.split('/');
  for (const { at, name } of folders) parts[at] = props[name] ?? '';
  // The address has the file's folders, less the groups in brackets, and each `[name]` folder's part becomes its value.
  const path = page.basePath.split('/');
  let part = 0;
  page.baseFile.split('/').slice(0, -1).forEach((segment, at) => {
    if (isGroupFolder(segment)) return;
    const folder = folders.find((each) => each.at === at);
    if (folder) path[part] = props[folder.name] ?? '';
    part++;
  });
  const basePath = path.join('/');
  const { staticParams: _, ...rest } = page;
  const made: Page = { ...rest, baseFile: parts.join('/'), basePath, path: address(page.language, basePath), props, variant: { file: page.baseFile, index } };
  // An index page without a title is named after its folder: for a `[name]` folder, the value.
  const last = page.baseFile.split('/').at(-2) ?? '';
  const isIndex = /^index\.mdx?$/i.test(page.baseFile.split('/').at(-1) ?? '');
  const own = folders.find((each) => each.at === parts.length - 2);
  made.title = isIndex && own && page.title === humanize(last) ? valueTitle(props[own.name] ?? '') : withValues(page.title, made, 'title');
  made.description = withValues(page.description, made, 'description');
  return made;
}

/** A page's title or description with each `{props.name}` in it replaced by the page's value. */
function withValues(text: string, page: Page, key: 'title' | 'description'): string {
  const props = page.props ?? {};
  return text.replace(PROP_IN_TEXT, (whole, name: string) => {
    if (Object.hasOwn(props, name)) return props[name] ?? '';
    // Checked already in pages inside `[name]` folders; a page written for one value is checked here.
    throw new Error(`${page.file}: ${missingValue(`${whole} in the ${key}`, name, Object.keys(props))}`);
  });
}
