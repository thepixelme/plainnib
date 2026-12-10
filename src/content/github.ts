import type { GitHubSetting } from '../config.ts';
import { encodePath } from '../util.ts';
import { gitBranch, gitFolder } from './git.ts';

/**
 * With `"edit": true` in `github`, returns what makes a content file's address in GitHub's
 * editor: `https://github.com/<repo>/edit/<branch>/<folder>/<file>`, each part encoded. The branch
 * and folder the settings leave out are read from git, without the network. When git can't tell
 * where the content folder is, pages get no edit links, and `warn` says how to set it.
 */
export async function editLinks(
  root: string,
  github: GitHubSetting | undefined,
  warn: (message: string) => void,
): Promise<((file: string) => string) | undefined> {
  if (!github?.edit || !github.repo) return undefined;
  const branch = github.branch ?? (await gitBranch(root));
  const folder = github.folder ?? (await gitFolder(root));
  if (folder === undefined) {
    warn(
      '"edit" in "github" needs to know where the content folder is in the repository, and git can\'t tell ' +
        '(the folder isn\'t in a git repository, or git isn\'t installed), so pages have no edit links. ' +
        'Set "folder" in "github", such as "docs", or "" for the top of the repository.',
    );
    return undefined;
  }
  const start = `https://github.com/${github.repo}/edit/${encodePath(branch)}/${folder ? `${encodePath(folder)}/` : ''}`;
  return (file) => start + encodePath(file);
}
