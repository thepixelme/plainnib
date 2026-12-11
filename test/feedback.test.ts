import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite, type SiteBuild } from '../src/build.ts';
import { loadConfig } from '../src/config.ts';
import { BUILT_IN_FRONTMATTER } from '../src/content/frontmatter.ts';
import { FEEDBACK_COMMENT_MAX, FEEDBACK_ISSUE_COMMENT_MAX } from '../src/theme/page.ts';
import { within } from './time.ts';

/** The only port these tests start a server on; it moves up from here if another test has it. */
const PORT = 4181;
const APP_JS = new URL('../assets/app.js', import.meta.url);

let scratch: string;

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'plainnib-feedback-'));
});
after(() => rm(scratch, { recursive: true, force: true }));

/** Writes a site, its settings and its pages into a new folder. */
async function siteOf(settings: object, pages: Record<string, string> = {}): Promise<string> {
  const dir = await mkdtemp(join(scratch, 'site-'));
  await writeFile(join(dir, 'plainnib.json'), JSON.stringify(settings));
  for (const [path, data] of Object.entries(pages)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data);
  }
  return dir;
}

const configOf = async (settings: object) => loadConfig(await siteOf(settings));

/** The feedback block of a built page, or nothing. */
function feedbackOf(build: SiteBuild, page: string): string | undefined {
  const html = String(build.files.get(page)?.data ?? '');
  assert.ok(html, `${page} was built`);
  return /<form class="feedback"[\s\S]*?<\/form>/.exec(html)?.[0];
}

const PAGES: Record<string, string> = {
  'index.md': '---\nlayout: home\n---\n# Home\n\nWelcome.',
  'guides/install.md': '# Install\n\nRun the installer.',
  'guides/quiet.md': '---\nfeedback: false\n---\n# Quiet\n\nNo feedback here.',
  'guides/loud.md': '---\nfeedback: true\n---\n# Loud "page" <b>\n\nFeedback here.',
  'changelog.md': '---\nlayout: changelog\n---\n# Changelog\n\n## Version 1\n\nFirst.',
};

test('the feedback setting is off by default, and takes {"url": …} or {"github": true}', async () => {
  assert.equal((await configOf({})).feedback, undefined);
  assert.deepEqual((await configOf({ feedback: { url: 'https://example.com/docs-feedback' } })).feedback, { url: 'https://example.com/docs-feedback' });
  assert.deepEqual((await configOf({ feedback: { url: ' https://example.com ' } })).feedback, { url: 'https://example.com/' }, 'the address is tidied');
  // Plain http:// only to this computer, on any port, for testing.
  for (const url of ['http://localhost/feedback', 'http://localhost:8787', 'http://127.0.0.1:4181/x']) {
    assert.deepEqual((await configOf({ feedback: { url } })).feedback, { url: new URL(url).href }, url);
  }
  assert.deepEqual(
    (await configOf({ github: { repo: 'thepixelme/plainnib' }, feedback: { github: true } })).feedback,
    { repo: 'thepixelme/plainnib' },
    'the issues go to the repository the github setting names',
  );
});

test('a feedback setting that is wrong stops the build, saying what to write', async () => {
  const wrong = (settings: object, message: RegExp) => assert.rejects(configOf(settings), message);
  const example = /: \{"url": "https:\/\/example\.com\/docs-feedback"\} or \{"github": true\}\.$/;
  await wrong({ feedback: true }, /"feedback" must be an object/);
  await wrong({ feedback: 'https://example.com/docs-feedback' }, example);
  await wrong({ feedback: {} }, /"feedback" needs "url" or "github"/);
  await wrong({ feedback: { url: 'https://example.com', github: true }, github: { repo: 'a/b' } }, /"feedback" takes "url" or "github", not both/);
  await wrong({ feedback: { url: 'https://example.com', method: 'PUT' } }, /"feedback" has "method", which isn't one of its settings: "url", "github"\./);
  await wrong({ feedback: { github: false } }, /"feedback\.github" can only be true\. To turn feedback off, leave "feedback" out\./);
  await wrong({ feedback: { github: 'a/b' } }, /"feedback\.github" can only be true/);
  for (const url of ['http://example.com/feedback', 'http://localhost.example.com/', 'http://[::2]/', 'ftp://example.com/', 'javascript:alert(1)', '/feedback', 'example.com', '', 42, null]) {
    await wrong({ feedback: { url } }, /"feedback\.url" must be a full https:\/\/ address, such as "https:\/\/example\.com\/docs-feedback", or http:\/\/localhost for testing, not /);
  }
  await wrong({ feedback: { url: 'https://user:secret@example.com/' } }, /"feedback\.url" has a user name or password in it/);
});

test('{"github": true} without a repository in the github setting stops the build, saying what to add', async () => {
  const missing = /"feedback": \{"github": true\} opens new issues in the project's GitHub repository, so the "github" setting must name it\. Add "github": \{"repo": "owner\/name"\}\./;
  await assert.rejects(configOf({ feedback: { github: true } }), missing);
  // The string form is only the header link: it names no repository.
  await assert.rejects(configOf({ github: 'https://github.com/thepixelme/plainnib', feedback: { github: true } }), missing);
});

test('with "url", docs and changelog pages ask "Was this page helpful?", hidden until the script shows it', async () => {
  const build = await buildSite(await siteOf({ title: 'T', url: 'https://example.com/docs/', feedback: { url: 'https://feedback.example.com/in' } }, PAGES));
  assert.deepEqual(build.warnings, []);
  const form = feedbackOf(build, 'guides/install/index.html');
  assert.ok(form);
  assert.match(form, /^<form class="feedback" data-receiver="https:\/\/feedback\.example\.com\/in" data-title="Install" data-address="https:\/\/example\.com\/docs\/guides\/install\/" hidden>/);
  assert.match(form, /<fieldset class="feedback-ask"><legend>Was this page helpful\?<\/legend>/);
  assert.match(form, /<button type="button" class="feedback-choice" data-helpful="yes" aria-pressed="false">Yes<\/button>/);
  assert.match(form, /<button type="button" class="feedback-choice" data-helpful="no" aria-pressed="false">No<\/button>/);
  // The comment box and Send wait for Yes or No.
  assert.match(form, /<div class="feedback-more" hidden><label><span>Anything to add\? <span class="feedback-optional">\(optional\)<\/span><\/span><textarea name="comment" rows="3" maxlength="2000"><\/textarea><\/label>/);
  assert.match(form, /<button type="submit" class="feedback-send">Send<\/button>/);
  assert.match(form, /<p class="feedback-status" role="status" aria-live="polite"><\/p><\/form>$/);
  assert.doesNotMatch(form, /<script|github\.com/, 'settings are in data attributes, not script text');

  assert.equal(feedbackOf(build, 'guides/quiet/index.html'), undefined, 'feedback: false leaves it off');
  assert.equal(feedbackOf(build, 'index.html'), undefined, 'home pages have none');
  assert.ok(feedbackOf(build, 'changelog/index.html'), 'a changelog page has it, as it has the page-meta row');
  assert.match(feedbackOf(build, 'guides/loud/index.html') ?? '', / data-title="Loud &quot;page&quot; &lt;b&gt;" /, 'the title is escaped');
  assert.equal(feedbackOf(build, '404.html'), undefined, 'the "not found" page has none');

  // It sits under the page's content, before the page-meta row and the history.
  const page = String(build.files.get('guides/install/index.html')?.data);
  assert.ok(page.indexOf('<div class="prose">') < page.indexOf('<form class="feedback"'));
  assert.ok(page.indexOf('<form class="feedback"') < page.indexOf('</article>'));
});

test('with {"github": true}, a link opens the issue form in a new tab, and the comment box takes 500 characters', async () => {
  const build = await buildSite(await siteOf({ title: 'T', github: { repo: 'owner/docs' }, feedback: { github: true } }, PAGES));
  const form = feedbackOf(build, 'guides/install/index.html');
  assert.ok(form);
  // Without "url", the address is the page's path.
  assert.match(form, /^<form class="feedback" data-github="owner\/docs" data-title="Install" data-address="\/guides\/install\/" hidden>/);
  assert.match(form, /maxlength="500"/);
  assert.match(form, /<a class="feedback-send" href="https:\/\/github\.com\/owner\/docs\/issues\/new" target="_blank" rel="noopener">Open an issue on GitHub<span class="sr-only"> \(opens in a new tab\)<\/span><\/a>/);
  assert.match(form, /Nothing is sent until you submit it on GitHub\./);
  assert.doesNotMatch(form, /data-receiver|type="submit"/);
  assert.equal(feedbackOf(build, 'index.html'), undefined);
});

test('without the setting, pages are as before', async () => {
  const build = await buildSite(await siteOf({ title: 'T' }, PAGES));
  for (const [path, file] of build.files) {
    if (path.endsWith('.html')) assert.doesNotMatch(String(file.data), /class="feedback|data-helpful|Was this page helpful/, path);
  }
});

test('"feedback" in the frontmatter is true or false, and a frontmatter schema knows it', async () => {
  const bad = siteOf({ feedback: { url: 'https://example.com/' } }, { 'index.md': '---\ntitle: Bad\nfeedback: "no"\n---\n' });
  await assert.rejects(buildSite(await bad), /^Error: index\.md:3: "feedback" in the frontmatter must be true or false\.$/);
  assert.ok(BUILT_IN_FRONTMATTER.includes('feedback'));
  const schema = { feedback: { url: 'https://example.com/' }, frontmatter: { properties: { audience: { type: 'string' } } } };
  const build = await buildSite(await siteOf(schema, { 'index.md': '---\nfeedback: false\naudience: everyone\n---\n# Home\n' }));
  assert.deepEqual(build.warnings, []);
  assert.equal(feedbackOf(build, 'index.html'), undefined);
});

interface Feedback {
  page: string;
  url: string;
  helpful: boolean;
  comment: string;
}

interface Browser {
  cutComment(text: string, max: number): string;
  postFeedback(send: typeof fetch, receiver: string, feedback: Feedback, timeout?: number): Promise<boolean>;
  issueAddress(repo: string, feedback: Feedback): string;
  MAX_COMMENT: number;
  MAX_ISSUE_COMMENT: number;
  FEEDBACK_TIMEOUT: number;
}

/** The browser's own feedback functions, taken from assets/app.js as written. */
function browser(): Browser {
  const source = readFileSync(APP_JS, 'utf8');
  const constants = ['MAX_COMMENT', 'MAX_ISSUE_COMMENT', 'FEEDBACK_TIMEOUT'].map((name) => {
    const line = new RegExp(`^const ${name} = [\\d_]+;$`, 'm').exec(source)?.[0];
    assert.ok(line, `app.js has ${name}`);
    return line;
  });
  const functions = ['cutComment', 'postFeedback', 'issueAddress'].map((name) => {
    const start = source.search(new RegExp(`\\n(?:async )?function ${name}\\(`));
    assert.notEqual(start, -1, `app.js has a function ${name}`);
    // A function at the top level of app.js ends at the first line that is only "}".
    return source.slice(start, source.indexOf('\n}\n', start) + 2);
  });
  const names = 'cutComment, postFeedback, issueAddress, MAX_COMMENT, MAX_ISSUE_COMMENT, FEEDBACK_TIMEOUT';
  return new Function(`${constants.join('\n')}\n${functions.join('\n')}\nreturn { ${names} };`)();
}

test('the browser cuts comments to what the comment box takes', () => {
  const { cutComment, MAX_COMMENT, MAX_ISSUE_COMMENT, FEEDBACK_TIMEOUT } = browser();
  assert.equal(MAX_COMMENT, FEEDBACK_COMMENT_MAX);
  assert.equal(MAX_ISSUE_COMMENT, FEEDBACK_ISSUE_COMMENT_MAX);
  assert.ok(FEEDBACK_TIMEOUT > 0);
  assert.equal(cutComment('  Hello\nthere \n', 2000), 'Hello\nthere');
  assert.equal(cutComment('   \n ', 2000), '');
  assert.equal(cutComment(`${'a'.repeat(9)}  b`, 10), 'a'.repeat(9), 'no space is left at the end of a cut');
  // An emoji is two of the box's characters: one that doesn't fit whole is left out.
  assert.equal(cutComment(`${'a'.repeat(9)}😀`, 10), 'a'.repeat(9));
  assert.equal(cutComment(`${'a'.repeat(8)}😀`, 10), `${'a'.repeat(8)}😀`);
  assert.equal(cutComment('a\uD800b', 10), 'a�b', 'half an emoji on its own is replaced, so the address can be written');
});

test('the GitHub address names the repository and fills in the title and the body', () => {
  const { issueAddress } = browser();
  const answer: Feedback = {
    page: 'Install & set up',
    url: 'https://example.com/docs/guides/install/',
    helpful: false,
    comment: '  Step #2 fails?\nTry a=b&c+d e  ',
  };
  const address = issueAddress('owner/docs.site', answer);
  assert.ok(address.startsWith('https://github.com/owner/docs.site/issues/new?title='));
  assert.doesNotMatch(address, /\+/, 'spaces are written as %20, never as +');
  const url = new URL(address);
  assert.deepEqual([...url.searchParams.keys()], ['title', 'body']);
  assert.equal(url.searchParams.get('title'), 'Feedback on "Install & set up": not helpful');
  assert.equal(
    url.searchParams.get('body'),
    'Page: Install & set up\nAddress: https://example.com/docs/guides/install/\nWas this page helpful? No\n\nStep #2 fails?\nTry a=b&c+d e',
  );

  const yes = new URL(issueAddress('o/r', { page: 'Guides', url: '/guides/', helpful: true, comment: ' \n ' }));
  assert.equal(yes.searchParams.get('title'), 'Feedback on "Guides": helpful');
  assert.equal(yes.searchParams.get('body'), 'Page: Guides\nAddress: /guides/\nWas this page helpful? Yes', 'no comment, no empty paragraph');

  const long = new URL(issueAddress('o/r', { ...answer, comment: `${'x'.repeat(499)}yz` }));
  assert.equal(long.searchParams.get('body')?.split('\n\n')[1], `${'x'.repeat(499)}y`, 'the comment is cut at 500 characters');
});

/** What the test receiver got. */
interface Received {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
}

/** The docs site's address that the test receiver allows. */
const DOCS = 'http://localhost:4180';
const CORS = {
  'access-control-allow-origin': DOCS,
  'access-control-allow-methods': 'POST',
  'access-control-allow-headers': 'Content-Type',
};

/** Listens on 4181, or the next free port if another test has it, on this computer only. */
async function listen(server: Server): Promise<number> {
  for (let port = PORT; port < PORT + 20; port++) {
    const listening = await new Promise<boolean>((resolve, reject) => {
      const failed = (error: NodeJS.ErrnoException) => (error.code === 'EADDRINUSE' ? resolve(false) : reject(error));
      server.once('error', failed);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', failed);
        resolve(true);
      });
    });
    if (listening) return port;
  }
  throw new Error(`No free port from ${PORT} to ${PORT + 19}.`);
}

test('the browser posts the answer as JSON, without cookies, to a receiver that allows the docs site', async () => {
  const { postFeedback } = browser();
  const received: Received[] = [];
  const server = createServer((request, response) => {
    // The browser's check before it posts JSON to another site.
    if (request.method === 'OPTIONS') {
      response.writeHead(204, CORS).end();
      return;
    }
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      body += chunk;
    });
    request.on('end', () => {
      received.push({ method: request.method ?? '', path: request.url ?? '', headers: request.headers, body });
      if (request.url === '/slow') return; // never answers
      response.writeHead(request.url === '/broken' ? 500 : 204, CORS).end();
    });
  });
  try {
    const port = await listen(server);
    const receiver = `http://127.0.0.1:${port}/feedback`;

    // The receiver answers the browser's check as a browser needs.
    const check = await fetch(receiver, {
      method: 'OPTIONS',
      headers: { origin: DOCS, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' },
    });
    assert.equal(check.status, 204);
    assert.equal(check.headers.get('access-control-allow-origin'), DOCS);
    assert.equal(check.headers.get('access-control-allow-methods'), 'POST');
    assert.match(check.headers.get('access-control-allow-headers') ?? '', /content-type/i);

    // app.js passes the browser's fetch; this one notes how it was called, then sends for real.
    const calls: RequestInit[] = [];
    const send: typeof fetch = (input, init) => {
      calls.push(init ?? {});
      return fetch(input, init);
    };
    const yes: Feedback = { page: 'Install', url: 'https://example.com/docs/guides/install/', helpful: true, comment: `  ${'é'.repeat(2100)}  ` };
    assert.equal(await postFeedback(send, receiver, yes), true);
    const [call] = calls;
    assert.ok(call);
    assert.equal(call.method, 'POST');
    assert.equal(call.mode, 'cors');
    assert.equal(call.credentials, 'omit', 'the browser sends no cookies');
    assert.equal(call.referrerPolicy, 'strict-origin-when-cross-origin');
    assert.ok(call.signal instanceof AbortSignal, 'the request has a timeout');
    const got = received.at(-1);
    assert.ok(got);
    assert.equal(got.method, 'POST');
    assert.equal(got.path, '/feedback');
    assert.equal(got.headers['content-type'], 'application/json');
    assert.equal(got.headers.cookie, undefined);
    assert.equal(got.headers.authorization, undefined);
    assert.deepEqual(JSON.parse(got.body), { page: 'Install', url: yes.url, helpful: true, comment: 'é'.repeat(2000) });

    // No, with nothing written.
    assert.equal(await postFeedback(send, receiver, { ...yes, helpful: false, comment: ' ' }), true);
    assert.deepEqual(JSON.parse(received.at(-1)?.body ?? ''), { page: 'Install', url: yes.url, helpful: false, comment: '' });

    // Anything but a 2xx answer in time counts as not sent, so the reader can try again.
    assert.equal(await postFeedback(fetch, `http://127.0.0.1:${port}/broken`, yes), false);
    const started = Date.now();
    assert.equal(await postFeedback(fetch, `http://127.0.0.1:${port}/slow`, yes, 200), false);
    assert.ok(Date.now() - started < within(5000), 'it stops waiting');
    assert.equal(received.length, 4);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
