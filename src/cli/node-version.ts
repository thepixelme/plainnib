/** The oldest Node.js major version plainnib runs on, as `engines` in package.json says. */
export const NEEDED_NODE = 24;

/** The message for a Node.js version older than plainnib needs, or nothing when it's new enough. */
export function tooOldNode(version: string): string | undefined {
  const major = Number.parseInt(version, 10);
  if (major >= NEEDED_NODE) return undefined;
  return `plainnib needs Node.js ${NEEDED_NODE} or newer, and this is Node.js ${version}. Install a newer one from https://nodejs.org.`;
}

// npm only warns when `engines` doesn't match, and an older Node fails later with a message that
// says nothing about its version. The command imports this module first, so this runs before the others.
const problem = tooOldNode(process.versions.node);
if (problem) {
  console.error(problem);
  process.exit(1);
}
