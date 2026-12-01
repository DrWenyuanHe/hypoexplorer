// Whether a module is the script Node was asked to run.
//
// A script that is also imported (its builder exported for tests) runs its
// command line only when invoked directly. Comparing path SPELLINGS is not
// enough: a checkout reached through a Windows junction, a symlink or a
// differently cased drive letter spells argv[1] differently from the module's
// resolved URL, and a `--check` that silently skipped would read as a pass.
// Both sides are therefore compared as canonical file identities.

import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function canonical(file: string): string {
  try { return realpathSync.native(file); }
  catch { return path.resolve(file); }
}

/**
 * True when `moduleUrl` (pass `import.meta.url`) names the file Node was asked
 * to run, however either path is spelled.
 * @public
 */
export function isEntryPoint(moduleUrl: string, invoked: string | undefined = process.argv[1]): boolean {
  if (!invoked || !moduleUrl.startsWith('file:')) return false;
  return canonical(path.resolve(invoked)) === canonical(fileURLToPath(moduleUrl));
}
