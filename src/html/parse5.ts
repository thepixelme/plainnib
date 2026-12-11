import { findExtra, importExtra, PARSE5 } from '../extras.ts';

/*
 * The `parse5` package, which reads HTML as browsers do: unclosed tags, misnested ones and the
 * like are read into the tree a browser would build. A site installs it only for the `html`
 * setting. Only its tree is used, never its serializer: plainnib writes the page out again itself
 * (see src/html/convert.ts). The parts used are described by types of our own, so plainnib builds
 * and type-checks without it.
 */

/** One node of the tree parse5 builds, with the few fields plainnib reads. */
export interface HtmlNode {
  /** A tag's name in lower case, such as `p`, or `#text`, `#comment`, `#document` or `#documentType`. */
  nodeName: string;
  /** For an element, its tag's name in lower case. */
  tagName?: string;
  /** For an element, its namespace: HTML's, or SVG's and MathML's for what is inside `<svg>` and `<math>`. */
  namespaceURI?: string;
  /** For an element, its attributes, with their names in lower case. */
  attrs?: { name: string; value: string }[];
  childNodes?: HtmlNode[];
  /** For a text node, its text, with character references read. */
  value?: string;
  /** Where the node starts in the file, when parse5 read it from there rather than adding it itself. */
  sourceCodeLocation?: { startLine: number } | null;
}

/** The parts of the package plainnib uses. */
export interface Parse5 {
  version: string;
  /** Reads a whole HTML file into a document, as a browser would. */
  parse(html: string): HtmlNode;
}

/** The namespace of HTML's own elements. Elements inside `<svg>` and `<math>` have others. */
export const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

/** Each package loaded, by the file it was loaded from, so a build loads it once. */
const loaded = new Map<string, Parse5>();

/**
 * Finds `parse5` for a site with the `html` setting, from the site's project (see src/extras.ts),
 * and loads it. Without it, or with a version plainnib doesn't work with, the build stops and says
 * how to install it. `folders` are the setting's folders, which the message names.
 */
export async function loadParse5(folder: string, folders: string[]): Promise<Parse5> {
  const found = findExtra(PARSE5, { feature: 'HTML pages', setting: `"html": ${JSON.stringify(folders)}`, folder });
  const ready = loaded.get(found.entry);
  if (ready) return ready;
  let module: unknown;
  try {
    module = await importExtra(found);
  } catch (error) {
    throw new Error(`parse5 ${found.version} in ${found.folder} couldn't be loaded (${(error as Error).message}). Install it again, or another version.`);
  }
  const parse = (module as Record<string, unknown> | null)?.parse;
  if (typeof parse !== 'function') {
    throw new Error(`parse5 ${found.version} in ${found.folder} has no parse, which plainnib uses to read HTML pages. Install it again, or another version.`);
  }
  const parse5: Parse5 = {
    version: found.version,
    // Lines are kept, so messages can name them.
    parse: (html) => parse(html, { sourceCodeLocationInfo: true }) as HtmlNode,
  };
  loaded.set(found.entry, parse5);
  return parse5;
}
