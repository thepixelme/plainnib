---
title: TypeScript
---

A component, in TypeScript and in JavaScript:

```tsx ts2js title="src/greeting.tsx"
import type { ReactNode } from 'react';
import { format } from './format';

export enum Tone {
  Warm,
  Cool = 'cool',
}

interface Props {
  name: string;
  tone?: Tone;
  children?: ReactNode;
}

export function Greeting({ name, tone = Tone.Warm, children }: Props) {
  const message: string = format(`Hello, ${name}`); // [!code highlight]

  return (
    <p className={tone === Tone.Warm ? 'warm' : 'cool'}>
      {message} {children}
    </p>
  );
}
```

Plain TypeScript, with its lines numbered:

```ts ts2js lineNumbers
const sizes: Record<string, number> = { small: 1, large: 3 };

export function size(name: string): number {
  return sizes[name] ?? 0;
}
```

- In a list:

  ```ts ts2js
  export const twice = (n: number): number => n * 2;
  ```

A script, and a blank line TypeScript can't keep in its place:

```ts ts2js
console.log(
  'one',

  'two' as string,
);
```

A block TypeScript can't read:

```ts ts2js
const fine = 1;
// [!code focus]
const broken: number = (1 + ;
```

A block without `ts2js` stays one block:

```ts
const alone: boolean = true;
```

A header comment, kept above code, and types alone, which give no JavaScript:

```ts ts2js
// The header.

import type { Options } from './options';
import { make } from './make';

export const made = make({ count: 1 } satisfies Options);
```

```ts ts2js
export interface Point {
  x: number;
}
```
