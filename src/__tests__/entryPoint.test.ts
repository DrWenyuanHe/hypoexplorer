import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { isEntryPoint } from '../../scripts/lib/entryPoint.mjs';

// The query and expression index builders run their command line (and so
// their --check) only when invoked directly. A checkout reached through a
// junction or symlink must still count as invoked, or the check would
// silently do nothing and read as a pass.

const created: string[] = [];
afterEach(async () => {
  for (const dir of created.splice(0)) {
    const resolved = path.resolve(dir);
    if (path.dirname(resolved) !== path.resolve(os.tmpdir()) || !path.basename(resolved).startsWith('hx-entry-point-')) throw new Error('Unexpected test cleanup path');
    await rm(resolved, { recursive: true, force: true });
  }
});

async function script(): Promise<{ dir: string; file: string; url: string }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hx-entry-point-'));
  created.push(dir);
  const file = path.join(dir, 'real', 'build.mts');
  await import('node:fs/promises').then((fs) => fs.mkdir(path.dirname(file)));
  await writeFile(file, '', 'utf8');
  return { dir, file, url: pathToFileURL(file).href };
}

describe('isEntryPoint', () => {
  it('matches the invoked file, relative or absolute, and nothing else', async () => {
    const { dir, file, url } = await script();
    expect(isEntryPoint(url, file)).toBe(true);
    expect(isEntryPoint(url, path.relative(process.cwd(), file))).toBe(true);
    expect(isEntryPoint(url, path.join(dir, 'other.mts'))).toBe(false);
    expect(isEntryPoint(url, undefined)).toBe(false);
    expect(isEntryPoint('data:text/javascript,', file)).toBe(false);
  });

  it('matches the file invoked through a directory junction or symlink', async () => {
    const { dir, url } = await script();
    const linked = path.join(dir, 'linked');
    await symlink(path.join(dir, 'real'), linked, 'junction');
    expect(isEntryPoint(url, path.join(linked, 'build.mts'))).toBe(true);
  });
});
