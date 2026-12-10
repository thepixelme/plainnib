# Hover info

A constant, and a variable:

```ts twoslash
/** How we say hello. */
const greeting = "hi";
let count = 1;
```

A function, and a `^?`:

```ts twoslash title="add.ts" lineNumbers
/**
 * Adds two numbers.
 * @param a The first.
 */
function add(a: number, b: number): number {
  return a + b;
}
const sum = add(1, 2); // [!code highlight]
//    ^?
```

An interface field:

```ts twoslash
interface Options {
  /** The widget's name. */
  name?: string;
  count: number;
}
const options: Options = { count: 1 };
options.name;
```

An error the block expects:

```ts twoslash
// @errors: 2322
const total: number = "one";
```

Setup hidden by a cut:

```ts twoslash
const hidden = { size: 3 };
// ---cut---
const size = hidden.size;
//    ^?
```

From the site's own files, through `paths`:

```ts twoslash
import { greet } from '#lib/greet';
const message = greet('Ada');
```
