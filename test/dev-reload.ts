// Waiting for `plainnib dev` to rebuild after a change, as the browser does, for the tests that
// change files under `startDev`. Not a test file itself: tests import it.

import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

/** How long a change may take to be built and reach the browser. */
const DEADLINE_MS = 20_000;
/** How long to wait for a reload before making the change again. */
const AGAIN_MS = 200;
const RELOAD = 'event: reload';

export interface LiveReload {
  /**
   * Makes a change, and waits until the browser is told to reload and `shows` says the site has
   * the change. The change is made again every 200 ms until a reload comes: the folder watcher
   * starts a moment after `startDev` returns (on macOS, a few milliseconds later), and a change
   * made before then is lost, which happens when other tests write many files at once. A reload
   * can also come from an earlier change, which is why `shows` is asked after each one. Fails
   * after 20 s, or when the stream ends.
   */
  after(change: () => Promise<unknown>, shows: () => Promise<boolean>): Promise<void>;
  close(): Promise<void>;
}

/** Opens the dev server's live-reload stream, `_plainnib/live`, as the browser does. */
export async function liveReload(siteUrl: string): Promise<LiveReload> {
  const events = await fetch(`${siteUrl}_plainnib/live`);
  assert.ok(events.body, 'the live-reload stream has a body');
  const reader = events.body.getReader();
  const decoder = new TextDecoder();
  const first = await reader.read();
  assert.ok(!first.done && decoder.decode(first.value).startsWith(': connected'), 'the live-reload stream starts with ": connected"');
  /** A read that is still waiting, kept for the next one, since a read can't be taken back. */
  let pending: ReturnType<typeof reader.read> | undefined;

  return {
    async after(change, shows) {
      const deadline = Date.now() + DEADLINE_MS;
      let seen = '';
      let reloads = 0;
      await change();
      for (;;) {
        const left = deadline - Date.now();
        if (left <= 0) {
          assert.fail(
            reloads === 0
              ? `No reload came within ${DEADLINE_MS / 1000} s of the change.`
              : `${reloads} reloads came within ${DEADLINE_MS / 1000} s of the change, but the site didn't show it.`,
          );
        }
        pending ??= reader.read();
        const next = await Promise.race([pending, sleep(Math.min(AGAIN_MS, left), undefined, { ref: false })]);
        if (next === undefined) {
          await change();
          continue;
        }
        pending = undefined;
        if (next.done) assert.fail(`The live-reload stream ended before a reload showed the change (${reloads} came).`);
        seen += decoder.decode(next.value, { stream: true });
        const at = seen.lastIndexOf(RELOAD);
        if (at === -1) continue;
        seen = seen.slice(at + RELOAD.length);
        reloads++;
        if (await shows()) return;
      }
    },
    async close() {
      await reader.cancel();
    },
  };
}
