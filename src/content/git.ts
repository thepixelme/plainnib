import { execFile } from 'node:child_process';

export interface GitDates {
  /** The day each file was last committed (`2026-12-08`, in UTC), by its path in the content folder. */
  dates: Map<string, string>;
  /** Why the dates may be missing or wrong. */
  warning?: string;
}

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, maxBuffer: 256 * 1024 * 1024 }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });
}

/**
 * Reads when each file in the content folder was last committed, with one `git log`. Files not
 * committed yet get no date. Without git, or outside a repository, it returns no dates and says why.
 */
export async function gitDates(root: string): Promise<GitDates> {
  const dates = new Map<string, string>();
  let shallow: string;
  try {
    shallow = (await git(root, ['rev-parse', '--is-shallow-repository'])).trim();
  } catch {
    return {
      dates,
      warning: '"lastUpdated" needs the content folder to be in a git repository, with git installed, so no dates are shown.',
    };
  }
  // `--relative` gives paths from the content folder; each commit starts with a NUL and its time.
  const log = await git(root, [
    '-c',
    'core.quotePath=false',
    'log',
    '--relative',
    '--name-only',
    '--no-renames',
    '--format=format:%x00%ct',
    '--',
    '.',
  ]);
  for (const commit of log.split('\0')) {
    const [time, ...files] = commit.split('\n');
    const seconds = Number(time);
    if (!time || !Number.isFinite(seconds)) continue;
    const day = new Date(seconds * 1000).toISOString().slice(0, 10);
    for (const file of files) {
      if (file && !dates.has(file)) dates.set(file, day);
    }
  }
  return shallow === 'true'
    ? {
        dates,
        warning:
          'this is a shallow clone, with only part of the git history, so "Last updated" dates can be wrong. ' +
          'In GitHub Actions, set fetch-depth: 0 on actions/checkout.',
      }
    : { dates };
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** `2026-12-08` as `8 December 2026`. */
export function formatDay(day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  return `${date} ${MONTHS[(month ?? 1) - 1]} ${year}`;
}
