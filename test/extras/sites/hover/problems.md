# Problems

An error the block doesn't expect, below a line of marks:

```ts twoslash
// ---cut---
const fine = 1; // [!code highlight]
const wrong: string = fine;
```

An error listed that TypeScript doesn't raise:

```ts twoslash
// @errors: 2588
let label = 'bold';
label = 'plain';
```
