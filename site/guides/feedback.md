---
title: Feedback
description: Ask readers whether a page helped them, and hear why.
---

With the `feedback` setting, each page ends with "Was this page helpful?" and two buttons, Yes and No. After either one, the reader can add a comment, then send the answer to an address of yours, or take it to a new issue in your GitHub repository.

## Send answers to an address

```json
{ "feedback": { "url": "https://example.com/docs-feedback" } }
```

Send posts the answer to that address as JSON:

```json
{
  "page": "Install",
  "url": "https://example.com/docs/guides/install/",
  "helpful": false,
  "comment": "The steps for Windows are missing."
}
```

| Key | What it holds |
|---|---|
| `page` | The page's title |
| `url` | The page's full address. Without `url` in the settings, its path, such as `/guides/install/` |
| `helpful` | `true` for Yes, `false` for No |
| `comment` | What the reader wrote, without spaces at either end, up to 2,000 characters. `""` when they wrote nothing |

What happens next is up to you: a form service, a function on your host or a small server of your own can keep the answers or pass them on. The reader sees a thank-you when the address answers with a 2xx status, such as `200` or `204`, within 10 seconds. Otherwise they see that their answer wasn't sent, and can press Send again.

The address must start with `https://`. For testing on your own computer, `http://localhost` and `http://127.0.0.1` work too, on any port. Anything else stops the build.

### Allow the docs site's address

A browser lets a page send JSON to another site only when that site says so (this is called CORS). Unless the address is on the same site as your docs, it must allow requests from your docs site's address:

- Before the answer, the browser asks with an `OPTIONS` request. Answer it with these headers:
  - `Access-Control-Allow-Origin`: your docs site's address, with no path, such as `https://example.com`;
  - `Access-Control-Allow-Methods: POST`;
  - `Access-Control-Allow-Headers: Content-Type`.
- Answer the `POST` with the same `Access-Control-Allow-Origin` header.

If the address doesn't allow it, the browser sends nothing, and the reader sees that their answer wasn't sent.

CORS only binds browsers. Anyone can post to the address with other tools, so treat what arrives as text from strangers.

Here is a receiver written as a plain Node server, with no packages. It prints each answer; change that part to keep them where you like.

```js title="receiver.mjs"
import { createServer } from 'node:http';

// Your docs site's address, with no path.
const DOCS = 'https://example.com';
const CORS = {
  'Access-Control-Allow-Origin': DOCS,
  'Access-Control-Allow-Methods': 'POST',
  'Access-Control-Allow-Headers': 'Content-Type',
};

createServer((request, response) => {
  // The browser's check before it sends.
  if (request.method === 'OPTIONS') return response.writeHead(204, CORS).end();
  if (request.method !== 'POST') return response.writeHead(405, CORS).end();
  let body = '';
  request.setEncoding('utf8');
  request.on('data', (chunk) => {
    body += chunk;
    // An answer is never this long.
    if (body.length > 10_000) request.destroy();
  });
  request.on('end', () => {
    try {
      const { page, url, helpful, comment } = JSON.parse(body);
      console.log(helpful ? 'Yes' : 'No', page, url, comment);
      response.writeHead(204, CORS).end();
    } catch {
      response.writeHead(400, CORS).end();
    }
  });
}).listen(8787);
```

Run it with `node receiver.mjs`. To try it while you write, set `"url": "http://localhost:8787"` in the settings and `DOCS` to `http://localhost:4180`, where `npx plainnib dev docs-site` shows the site.

## Or open a GitHub issue

```json
{
  "github": { "repo": "owner/name" },
  "feedback": { "github": true }
}
```

Instead of Send, the reader gets a link that opens a new issue in the repository the `github` setting names, in a new tab. The issue is filled in with the page's title and address, Yes or No, and the comment. The reader sees it on GitHub first, can change it or add more, and submits it there from their GitHub account. Nothing is sent until they do.

The comment travels in the address of GitHub's issue form, which has to stay short, so the comment box takes up to 500 characters here.

`"github": true` needs the `github` setting to name a `repo`. Without one, the build stops and says what to add.

## Leave it off a page

```yaml
---
feedback: false
---
```

Home pages (`layout: home`) never have it. Changelog pages have it, like other pages.

## What readers share

- Nothing is stored in the reader's browser: no cookies and no saved answers.
- The answer is sent without cookies. Beyond the answer, the address learns only what any web request shows, such as the reader's IP address.
- The buttons need JavaScript. Without it, they don't show, and the page reads as before.
