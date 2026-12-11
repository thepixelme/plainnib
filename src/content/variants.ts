import { MAX_PAGE_VARIANTS, MAX_VARIANT_PAGES } from '../limits.ts';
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
import { inFolder } from './versions.ts';

/*
 * Variant folders. A folder named `[name]`, such as `guides/[framework]/`, makes each page inside it
 * once for each of its values: `guides/[framework]/install.mdx` is the page at `/guides/next/install/`
 * and at `/guides/astro/install/`, with `props.framework` set to `next` or `astro`. The values come
 * from `staticParams` in the folder's `_meta.json`, or in the page's own frontmatter, which then
 * replaces its folders' lists. `[name]` folders inside each other make every pair of values. A page
 * written for one value, `guides/astro/install.mdx`, replaces the page made for that value, in
 * every language. Borrowed from Fumadocs' path params: `[name]` folders, `staticParams` in folder
 * files and frontmatter, and written pages winning.
 */

/** A value as the title of its folder in the sidebar: `next` → `Next`. */
export const valueTitle = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

/** A count as readers write it: `20,000`. */
const counted = (count: number) => count.toLocaleString('en');

/** Words joined as a list: `a`, `a and b`, `a, b and c`. */
const joined = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : (words[0] ?? ''));

/**
 * Replaces each page in `[name]` folders with a page for each of its values, in the order of the
 * values, and lets a page written for one value replace the page made for it. Notes the folder each
 * value makes, for the sidebar. Stops the build when a `[name]` folder has no values, when a value
 * can't be part of an address, when a file would make more pages than a site can have, when two
 * pages would have the same address, or when a page outside `[name]` folders names a value in its
 * title or description.
 */
export function addVariantPages(content: Content): void {
  if (!content.pages.some((page) => page.baseFile.includes('['))) {
    checkWithoutValues(content.pages);
    return;
  }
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
  const originals = new Map(content.pages.flatMap((page) => (page.language === main && page.staticParams ? [[stem(page.baseFile), page]] : [])));
  const address = (language: string, basePath: string) => content.i18n?.address(language, basePath) ?? basePath;
  /**
   * Each `[name]` folder's values, by the folder, each with its place among them: the values its
   * `_meta.json` lists, in its order, then those only pages' frontmatter lists, in the order first met.
   */
  const order = new Map<string, Map<string, number>>();
  /** The title of the folder made for a value, as the sidebar gives it: from a written folder's `_meta` file, or else the value. */
  const folderTitle = (language: string, path: string, value: string) =>
    content.languageMetas?.get(language)?.get(path)?.title ?? content.metas.get(path)?.title ?? valueTitle(value);

  const made: Page[] = [];
  /** How many pages the files in `[name]` folders make, so far. */
  let total = 0;
  /** Stops the build before a file makes more pages than one file, or all of them, can. */
  const checkCount = (page: Page, count: number, why: string, fix: string) => {
    if (count > MAX_PAGE_VARIANTS) {
      throw new Error(`${page.file} would be made ${counted(count)} times, ${why}. One file can make at most ${counted(MAX_PAGE_VARIANTS)} pages. ${fix}`);
    }
    if (total + count > MAX_VARIANT_PAGES) {
      throw new Error(
        `${page.file} would be made ${counted(count)} times, ${why}, which would bring the pages made in [name] folders to ${counted(total + count)}. ` +
          `A site can make at most ${counted(MAX_VARIANT_PAGES)} pages in them, in all its languages. ${fix}`,
      );
    }
    total += count;
  };
  for (const page of content.pages) {
    const folders = variantFoldersOf(page.file, page.baseFile);
    if (folders.length === 0) {
      made.push(page);
      continue;
    }
    const parts = page.baseFile.split('/');
    const paths = folders.map(({ at }) => parts.slice(0, at + 1).join('/'));
    const listedIn = page.staticParams ? page : originals.get(stem(page.baseFile));
    let combos: Record<string, string>[];
    // The pages are counted before they are made, so values in folders inside each other stop the build before it runs out of memory.
    if (listedIn?.staticParams) {
      combos = listedIn.staticParams;
      const where = listedIn === page ? 'its frontmatter' : `the frontmatter of ${listedIn.file}`;
      const folder = paths.length > 1 ? `the folders ${joined(paths)}` : `the folder ${paths[0]}`;
      checkCount(page, combos.length, `once for each item of "staticParams" in ${where}, for ${folder}`, 'List fewer values.');
    } else {
      const values = folders.map(({ name }, i) => {
        const folder = paths[i] ?? '';
        const found = valuesOf(folder, name);
        if (found) return found;
        const meta = inFolder(content.version?.folder, content.i18n?.parser === 'dir' ? `${main}/${folder}/${META_FILE}` : `${folder}/${META_FILE}`);
        throw new Error(
          `${page.file}: the folder ${folder} has no values, so its pages can't be made. ` +
            `List them in ${meta}, such as { "staticParams": [{ "${name}": "one" }, { "${name}": "two" }] }, or in this page's frontmatter.`,
        );
      });
      const each = paths.map((path, i) => `${path} (${counted(values[i]?.length ?? 0)} value${values[i]?.length === 1 ? '' : 's'})`);
      const why = each.length > 1 ? `once for each set of values, one from each of the folders ${joined(each)}` : `once for each value of the folder ${each[0]}`;
      checkCount(page, values.reduce((product, list) => product * list.length, 1), why, 'Give the folders fewer values, or list the values this page needs in "staticParams" in its frontmatter.');
      combos = [{}];
      folders.forEach(({ name }, i) => {
        combos = combos.flatMap((combo) => (values[i] ?? []).map((value) => ({ ...combo, [name]: value })));
      });
    }
    folders.forEach(({ name }, i) => {
      const folder = paths[i] ?? '';
      let places = order.get(folder);
      if (!places) {
        places = new Map((valuesOf(folder, name) ?? []).map((value, index) => [value, index]));
        order.set(folder, places);
      }
      for (const combo of combos) {
        const value = combo[name] ?? '';
        if (!places.has(value)) places.set(value, places.size);
      }
    });
    combos.forEach((props, index) => made.push(pageFor(page, folders, props, index, address, folderTitle, content.version?.prefix)));
  }

  // A page written for one value replaces the page made for it. A page written in the default language does so in every
  // language: in another, its translation is shown there, or else a copy of it, made with the other untranslated pages.
  const placeOf = (page: Page) => stem(page.baseFile);
  /** The first page made at each place, by language and place. A second would be at the same address, which is checked below. */
  const firstMade = new Map<string, Page>();
  /** A page made at each place, in the default language if there is one, whose values a page written there takes. */
  const madeAt = new Map<string, Page>();
  for (const page of made) {
    if (!page.variant) continue;
    const place = placeOf(page);
    if (!firstMade.has(`${page.language}\n${place}`)) firstMade.set(`${page.language}\n${place}`, page);
    const earlier = madeAt.get(place);
    if (!earlier || (earlier.language !== main && page.language === main)) madeAt.set(place, page);
  }
  const replaced = new Set<Page>();
  const languages = content.i18n?.all ?? [main];
  for (const page of made) {
    if (page.variant) continue;
    const place = placeOf(page);
    // A translation takes the values its original does: those of the place, which every language shares.
    const values = firstMade.get(`${page.language}\n${place}`) ?? madeAt.get(place);
    if (!values) continue;
    for (const language of page.language === main ? languages : [page.language]) {
      const each = firstMade.get(`${language}\n${place}`);
      if (each) replaced.add(each);
    }
    page.props = values.props;
    page.variant = values.variant;
    page.title = withValues(page.title, page, 'title');
    page.description = withValues(page.description, page, 'description');
  }
  content.pages = made.filter((page) => !replaced.has(page));
  checkWithoutValues(content.pages);

  // The folder each value makes, with its place among the folder's values.
  const variants = new Map<string, ValueFolder>();
  for (const page of content.pages) {
    if (!page.variant) continue;
    const template = page.variant.file.split('/');
    const parts = page.baseFile.split('/');
    for (const { at, name } of variantFoldersOf(page.file, page.variant.file)) {
      const path = parts.slice(0, at + 1).join('/');
      if (variants.has(path)) continue;
      const folder = template.slice(0, at + 1).join('/');
      const value = page.props?.[name] ?? '';
      variants.set(path, { folder, name, value, index: order.get(folder)?.get(value) ?? 0 });
    }
  }
  if (variants.size > 0) content.variants = variants;

  for (const page of content.pages) if (page.variant) content.i18n?.checkPage(page);
  checkAddresses(content.pages, content.version?.prefix);
}

/** The page a file in `[name]` folders makes for one set of values. */
function pageFor(
  page: Page,
  folders: { at: number; name: string }[],
  props: Record<string, string>,
  index: number,
  address: (language: string, basePath: string) => string,
  folderTitle: (language: string, path: string, value: string) => string,
  prefix: string | undefined,
): Page {
  const parts = page.baseFile.split('/');
  for (const { at, name } of folders) parts[at] = props[name] ?? '';
  // The address has the file's folders, less the groups in brackets, and each `[name]` folder's part becomes its value.
  // In a version, it starts with the version's name, which is one part.
  const path = page.basePath.split('/');
  let part = prefix ? 1 : 0;
  page.baseFile.split('/').slice(0, -1).forEach((segment, at) => {
    if (isGroupFolder(segment)) return;
    const folder = folders.find((each) => each.at === at);
    if (folder) path[part] = props[folder.name] ?? '';
    part++;
  });
  const basePath = path.join('/');
  const { staticParams: _, ...rest } = page;
  const made: Page = { ...rest, baseFile: parts.join('/'), basePath, path: address(page.language, basePath), props, variant: { file: page.baseFile, index } };
  // An index page without a title is named as its folder is: for a `[name]` folder, the value's folder's title.
  const last = page.baseFile.split('/').at(-2) ?? '';
  const isIndex = /^index\.mdx?$/i.test(page.baseFile.split('/').at(-1) ?? '');
  const own = folders.find((each) => each.at === parts.length - 2);
  made.title =
    isIndex && own && page.title === humanize(last)
      ? folderTitle(page.language, parts.slice(0, -1).join('/'), props[own.name] ?? '')
      : withValues(page.title, made, 'title');
  made.description = withValues(page.description, made, 'description');
  return made;
}

/** A page's title or description with each `{props.name}` in it replaced by the page's value. */
function withValues(text: string, page: Page, key: 'title' | 'description'): string {
  const props = page.props ?? {};
  return text.replace(PROP_IN_TEXT, (whole, name: string) => {
    if (Object.hasOwn(props, name)) return props[name] ?? '';
    // Checked already in pages inside `[name]` folders; a page written for one value, or outside them, is checked here.
    throw new Error(`${page.file}: ${missingValue(`${whole} in the ${key}`, name, Object.keys(props))}`);
  });
}

/** Stops the build when a page without values, outside `[name]` folders, names one in its title or description. */
function checkWithoutValues(pages: Page[]): void {
  for (const page of pages) {
    if (page.props) continue;
    withValues(page.title, page, 'title');
    withValues(page.description, page, 'description');
  }
}
