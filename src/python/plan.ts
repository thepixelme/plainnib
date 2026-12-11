import { createSlugger } from '../util.ts';
import type { PyAlias, PyClass, PyDump, PyMember, PyModule, PyObject } from './model.ts';

/*
 * Which pages a dump makes, what each shows, and where every object shown is, so that names can
 * link to it. One page per module and one per class, each module's and class's page in the
 * folder of the module or class it is in: `geometry/shapes/point` for `geometry.shapes.Point`,
 * with `geometry/shapes/index` as the module's own page once it has pages inside it. Functions,
 * attributes and type aliases are shown on their module's or class's page, under a heading whose
 * id is their dotted path, such as `geometry.shapes.Point.moved`, as Python's own tools link them.
 *
 * What is shown:
 * - A name starting with `_` is private, and is left out with what is inside it, unless the entry
 *   says `"private": true`. Special names, which start and end with two underscores, such as
 *   `__init__` and `__call__`, are part of how a class is used, so they are shown; `__all__`
 *   itself never is, since the page follows it instead.
 * - A module that lists `__all__` shows only those names, and in that order; its submodules are
 *   shown whether it lists them or not, since they are imported by their own names. Elsewhere,
 *   members are shown in the order of their lines, and names a module imports are left out.
 * - A name a module imports and lists in `__all__` links to where it is defined. When that place
 *   isn't shown, such as a class kept in a private module, the object is shown in full where it is
 *   imported instead, at the first place found, the outermost modules first.
 */

/** A module or class with a page of its own. */
export interface PageNode {
  object: PyModule | PyClass;
  /** The name it is shown by: for a class shown where it is imported, the name it is imported as. */
  name: string;
  /** The dotted path it is shown at, such as `geometry.Unit` for a class kept in `geometry._units`. */
  path: string;
  parent?: PageNode;
  /** Its address inside the entry's folder, such as `geometry/shapes/index`. */
  slug: string;
  /** What it shows, in order. */
  members: Shown[];
  /** For a module, its submodules that are shown. */
  modules: PageNode[];
  /** The modules and classes with pages inside it, in the sidebar's order. */
  children: PageNode[];
}

/** A member a page shows: an object, in full or as a link to where it is, or a name imported from outside the package. */
export interface Shown {
  /** The name it is shown by. */
  name: string;
  /** The object, when it is in the dump: for an imported name, what it imports. */
  object?: PyObject;
  /** The imported name, when it is one. */
  alias?: PyAlias;
  /** For a class shown here, its page. */
  page?: PageNode;
}

/** Where an object is shown: its own page, or a heading on its module's or class's page. */
export interface Home {
  page: PageNode;
  /** The heading's id, for an object shown on another's page. */
  anchor?: string;
  /** The dotted path it is shown at. */
  path: string;
}

export interface Plan {
  /** The packages at the top of the dump that are shown. */
  roots: PageNode[];
  /** Every page, in the sidebar's order: each module or class, then the pages inside it. */
  pages: PageNode[];
  /** Where each object shown is. */
  homes: Map<PyObject, Home>;
  /**
   * What a name in an expression stands for, read where `scope` is: a name defined or imported in
   * its class or module, or a dotted path from the top of the dump. `inside` reads it among the
   * members of `scope` itself first, as a docstring's list of a class's attributes does.
   */
  resolve(name: string, scope: PyObject, inside?: boolean): PyObject | undefined;
}

/** How many imported names in a row are followed to what they import, so a loop of them ends. */
const MAX_HOPS = 64;

/** Whether a name is private: it starts with `_`, and isn't a special name such as `__init__`. */
export function isPrivateName(name: string): boolean {
  return name.startsWith('_') && !(name.length > 4 && name.startsWith('__') && name.endsWith('__'));
}

/** Plans the pages of a dump. With `showPrivate`, private names are shown too. */
export function planPages(dump: PyDump, showPrivate: boolean): Plan {
  const homes = new Map<PyObject, Home>();
  const hidden = (name: string) => !showPrivate && isPrivateName(name);
  const byLine = (a: [string, PyMember], b: [string, PyMember]) => (a[1].lineno ?? 0) - (b[1].lineno ?? 0) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

  /** What a path stands for, following imported names to what they import. */
  const lookup = (path: string, hops = 0): PyObject | undefined => {
    const [first, ...rest] = path.split('.');
    const top = dump.packages.find((module) => module.name === first);
    return top && walk(top, rest, hops);
  };
  /** The member of `start` reached by `names`, one after another. */
  const walk = (start: PyMember, names: string[], hops: number): PyObject | undefined => {
    let current: PyMember | undefined = start;
    for (const name of ['', ...names]) {
      if (name !== '') current = current && 'members' in current ? current.members.get(name) : undefined;
      if (current?.kind === 'alias') current = hops >= MAX_HOPS ? undefined : lookup(current.target, hops + 1);
      if (!current) return undefined;
    }
    return current as PyObject;
  };
  const resolve = (name: string, scope: PyObject, inside = false): PyObject | undefined => {
    const [first = '', ...rest] = name.split('.');
    let container: PyModule | PyClass | undefined = scope.kind === 'module' || (inside && scope.kind === 'class') ? scope : scope.parent;
    while (container) {
      const found = container.members.get(first);
      if (found) return walk(found, rest, 0);
      if (container.kind === 'module') {
        const imported = container.imports.get(first);
        if (imported !== undefined) {
          const target = lookup(imported);
          return target && walk(target, rest, 0);
        }
        // A module's names end at the module.
        break;
      }
      container = container.parent;
    }
    const top = dump.packages.find((module) => module.name === first);
    return top && walk(top, rest, 0);
  };

  const node = (object: PyModule | PyClass, name: string, path: string, parent: PageNode | undefined): PageNode => {
    const made: PageNode = { object, name, path, slug: '', members: [], modules: [], children: [] };
    if (parent) made.parent = parent;
    return made;
  };

  /** Shows an object defined on a page: a class with a page of its own, anything else under a heading there. */
  const place = (page: PageNode, name: string, object: PyObject): Shown => {
    const path = `${page.path}.${name}`;
    if (object.kind === 'class') {
      const own = classPage(object, name, path, page);
      if (!homes.has(object)) homes.set(object, { page: own, path });
      return { name, object, page: own };
    }
    if (!homes.has(object)) homes.set(object, { page, anchor: path, path });
    return { name, object };
  };

  const classPage = (object: PyClass, name: string, path: string, parent: PageNode): PageNode => {
    const page = node(object, name, path, parent);
    const members = [...object.members].filter(([key, member]) => member.kind !== 'alias' && member.kind !== 'module' && !hidden(key)).sort(byLine);
    for (const [key, member] of members) page.members.push(place(page, key, member as PyObject));
    return page;
  };

  /** A module's members that its page shows, besides its submodules. */
  const moduleMembers = (module: PyModule): [string, PyMember][] => {
    if (module.exports) {
      const seen = new Set<string>();
      return module.exports.flatMap((name): [string, PyMember][] => {
        const member = module.members.get(name);
        if (!member || member.kind === 'module' || name === '__all__' || seen.has(name)) return [];
        seen.add(name);
        return [[name, member]];
      });
    }
    return [...module.members].filter(([name, member]) => member.kind !== 'module' && member.kind !== 'alias' && name !== '__all__' && !hidden(name)).sort(byLine);
  };

  // First, every module that is shown, the outermost first, and what is defined in each.
  const roots = dump.packages.filter((module) => !hidden(module.name)).map((module) => node(module, module.name, module.path, undefined));
  const queue = [...roots];
  const imported: { page: PageNode; shown: Shown; alias: PyAlias }[] = [];
  for (let page = queue.shift(); page; page = queue.shift()) {
    const module = page.object as PyModule;
    homes.set(module, { page, path: page.path });
    for (const [name, member] of moduleMembers(module)) {
      if (member.kind === 'alias') {
        const shown: Shown = { name, alias: member };
        page.members.push(shown);
        imported.push({ page, shown, alias: member });
      } else {
        page.members.push(place(page, name, member));
      }
    }
    for (const [name, member] of module.members) {
      if (member.kind !== 'module' || hidden(name)) continue;
      const child = node(member, name, `${page.path}.${name}`, page);
      page.modules.push(child);
      queue.push(child);
    }
  }
  // Then the names modules import, now that every place that shows its own objects is known.
  for (const { page, shown, alias } of imported) {
    const target = lookup(alias.target);
    if (!target) continue;
    shown.object = target;
    if (homes.has(target) || target.kind === 'module') continue;
    Object.assign(shown, place(page, shown.name, target));
  }

  // Each page's address, in the folder of the page it is in.
  const pages: PageNode[] = [];
  const address = (page: PageNode, folder: string, slug: (text: string) => string) => {
    const here = folder ? `${folder}/${slug(page.name)}` : slug(page.name);
    page.children = [...page.members.flatMap((shown) => (shown.page?.parent === page ? [shown.page] : [])), ...page.modules];
    page.slug = page.children.length > 0 ? `${here}/index` : here;
    pages.push(page);
    const inner = folderSlugger();
    for (const child of page.children) address(child, here, inner);
  };
  const top = folderSlugger();
  for (const root of roots) address(root, '', top);

  return { roots, pages, homes, resolve };
}

/** The slugger for the pages of one folder, whose own page is `index`. */
function folderSlugger(): (text: string) => string {
  const slug = createSlugger();
  slug('index');
  return slug;
}
