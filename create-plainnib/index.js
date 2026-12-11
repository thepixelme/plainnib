#!/usr/bin/env node
// `npm create plainnib [folder]` runs this file. It runs `plainnib init [folder]` from the
// plainnib it was released with, so both commands start the same site.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const manifest = import.meta.resolve('plainnib/package.json');
/** @type {{ bin: { plainnib: string } }} */
const { bin } = JSON.parse(readFileSync(new URL(manifest), 'utf8'));
const command = fileURLToPath(new URL(bin.plainnib, manifest));
const run = spawnSync(process.execPath, [command, 'init', ...process.argv.slice(2)], { stdio: 'inherit' });
if (run.error) throw run.error;
// Stopped by a signal, such as Ctrl+C: stop the same way, so npm and the shell see it.
if (run.signal) process.kill(process.pid, run.signal);
process.exitCode = run.status ?? 1;
