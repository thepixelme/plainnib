/*
 * Limits on what a page shows from a data file, such as an OpenAPI file or a tool list, so that a
 * broken or hostile file can't stop a build or swell its pages: how deeply nested a value or a
 * schema is followed, how long a printed example may be, how large and how deeply nested the
 * files a page includes may be, and how much a page can include in all. Also how many pages
 * `[name]` folders can make, and how large math can grow.
 */

/**
 * The largest data file read, in bytes: an OpenAPI, AsyncAPI or GraphQL file, a file a `$ref`
 * reaches, or a data file a page shows. The largest real API files are around 10 MB, such as
 * GitHub's own; a file far past that is a mistake, or would stall the build parsing it.
 */
export const MAX_DATA_FILE_BYTES = 50 * 1024 * 1024;
/** The largest file a page can include, in bytes. */
export const MAX_INCLUDE_BYTES = 1024 * 1024;
/** How deeply includes can nest: a page including a file that includes another counts 2. */
export const MAX_INCLUDE_DEPTH = 10;
/**
 * How many includes one page can have in all, counting each time a file is included, through
 * other files too. Without it, a few files that each include the next several times could make a
 * page of millions of copies.
 */
export const MAX_INCLUDES = 1000;
/** How much text, in bytes, one page can include in all, counting a file again each time it is included. */
export const MAX_INCLUDED_BYTES = 5 * 1024 * 1024;

/**
 * How many pages one file in `[name]` folders can make: one for each value, or each set of values
 * of the folders inside each other. Without it, a few folders of ten values each, inside each
 * other, would make millions of pages from one file and run the build out of memory.
 */
export const MAX_PAGE_VARIANTS = 1000;
/** How many pages the files in `[name]` folders can make in all, in every language. */
export const MAX_VARIANT_PAGES = 20_000;

/*
 * Math, drawn by Temml (see `src/markdown/math.ts`). Temml expands a formula's macros before
 * drawing it, and a few lines of TeX can copy a long macro, or a macro's long argument, many
 * times: a formula of 1.6 KB made 13.5 MB of MathML and took 860 MB of memory, using only 31
 * expansions. Counting expansions can't stop that, so formulas are drawn in a thread whose memory
 * is limited, and what they draw is limited too.
 */

/** The longest formula drawn, in characters of TeX. Real formulas stay within a few thousand. */
export const MAX_MATH_TEX = 10_000;
/**
 * How many times one formula can expand a macro, Temml's `maxExpand`: Temml's own default, set
 * here so that a new version can't raise it. Commands such as `\dots` and `\neq` are macros, so
 * a long formula needs many: 2,000 characters of them needed 720.
 */
export const MAX_MATH_EXPANSIONS = 1000;
/** The most MathML one formula can draw, in characters. A dense formula of 10,000 characters draws about 450,000. */
export const MAX_MATH_HTML = 500_000;
/** The most MathML one page can hold, in characters, counting all its formulas. */
export const MAX_PAGE_MATH_HTML = 5_000_000;
/**
 * The memory the thread that draws math can use, in MB. Temml takes about 7 MB, and a dense
 * formula of 10,000 characters about 10 MB more. A formula that needs more is shown as code.
 */
export const MATH_MEMORY_MB = 32;

/** How many levels deep a value or a schema from a file is followed. Real files stay far below it. */
export const MAX_NESTING = 64;
/** How many characters of a printed example or sample request are shown before it is cut short. */
export const MAX_PRINTED = 20_000;
/** How many values a copy of an example may hold. */
const MAX_COPY = 10_000;

/*
 * The examples plainnib makes for GraphQL operations (see `src/graphql/examples.ts`). A made
 * request selects a type's fields two levels deep, and its variables fill in every required input
 * field, so a valid schema of a few kilobytes could make a request of a hundred thousand lines, or
 * variables of millions of values: a type of hundreds of fields, each of a type of hundreds more,
 * or input types that each require two fields of the next. What is past these is left out.
 */

/** How many fields a made GraphQL request selects, `__typename` included. */
export const MAX_MADE_FIELDS = 300;
/** How many values the variables of a GraphQL example plainnib makes up hold, objects and lists included. */
export const MAX_MADE_VALUES = 300;
/** How many levels deep those variables go, the variable itself being level 0, so they print short enough to show whole. */
export const MAX_MADE_DEPTH = 8;

/** Hears what was cut from a value: parts nested too deeply, or text too long. */
export interface Cut {
  deep?: boolean;
  long?: boolean;
}

/** Stands in for what is nested too deeply to show. */
export const TOO_DEEP = '…';

/**
 * A JSON-safe copy of a value from a file: what isn't JSON becomes `null`, a value that holds
 * itself (YAML can do that) stops there, what is nested past `MAX_NESTING` becomes `…`, and a
 * very large one is cut short.
 */
export function plain(value: unknown, cut: Cut = {}): unknown {
  let budget = MAX_COPY;
  const seen = new Set<object>();
  const copy = (item: unknown, depth: number): unknown => {
    if (--budget < 0) return null;
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return item;
    if (typeof item === 'number') return Number.isFinite(item) ? item : null;
    if (typeof item === 'bigint') return item.toString();
    if (item instanceof Date) return Number.isNaN(item.getTime()) ? null : item.toISOString();
    if (typeof item !== 'object' || seen.has(item)) return null;
    if (depth >= MAX_NESTING) {
      cut.deep = true;
      return TOO_DEEP;
    }
    seen.add(item);
    try {
      if (Array.isArray(item)) return item.map((inner) => copy(inner, depth + 1));
      // fromEntries makes a key such as `__proto__` an ordinary key.
      return Object.fromEntries(Object.entries(item).map(([key, inner]) => [key, copy(inner, depth + 1)]));
    } finally {
      seen.delete(item);
    }
  };
  return copy(value, 0);
}

/** A value from a file as indented JSON, through `plain`, cut short past `MAX_PRINTED` characters. */
export function printed(value: unknown, cut: Cut = {}): string {
  return cutShort(JSON.stringify(plain(value, cut), null, 2) ?? 'null', cut);
}

/** Text cut short past `MAX_PRINTED` characters, at the end of a line when there is one near, with `…` after it. */
export function cutShort(text: string, cut: Cut = {}): string {
  if (text.length <= MAX_PRINTED) return text;
  cut.long = true;
  const line = text.lastIndexOf('\n', MAX_PRINTED - 2);
  return `${text.slice(0, line > MAX_PRINTED / 2 ? line : MAX_PRINTED - 2)}\n…`;
}

/** The note shown under a value that was cut, or `undefined` when nothing was. */
export function cutNote(cut: Cut): string | undefined {
  if (cut.deep) return 'Cut short: this value is nested too deeply to show in full.';
  if (cut.long) return 'Cut short: this value is too long to show in full.';
  return undefined;
}
