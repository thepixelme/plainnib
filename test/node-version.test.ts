import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { NEEDED_NODE, tooOldNode } from '../src/cli/node-version.ts';

test('an older Node.js gets a plain message naming the version needed, and a new enough one none', async () => {
  assert.equal(tooOldNode('20.12.2'), 'plainnib needs Node.js 24 or newer, and this is Node.js 20.12.2. Install a newer one from https://nodejs.org.');
  assert.ok(tooOldNode('22.18.0'));
  assert.equal(tooOldNode('24.0.0'), undefined);
  assert.equal(tooOldNode('26.14.0'), undefined);
  const { engines } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { engines: { node: string } };
  assert.equal(engines.node, `>=${NEEDED_NODE}`, 'the check and package.json agree');
});
