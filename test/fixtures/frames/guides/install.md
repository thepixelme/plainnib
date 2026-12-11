---
title: Install
description: Put it on your computer.
---

Install the package:

```bash title="Terminal"
npm i -D frames-site
```

Then start it:

```js
import { start } from 'frames-site';

await start({ port: 4180 });
```

| Setting | Default |
|---|---|
| `port` | `4180` |
| `open` | `false` |
