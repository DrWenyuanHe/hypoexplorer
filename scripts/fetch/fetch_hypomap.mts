import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { readTar } from '../lib/tarball.mjs';

// Installs a pinned single-cell atlas release into public/<tree>/<tag>/ after checking the
// archive, its manifest and every member against the pin.
//
//   tsx scripts/fetch/fetch_hypomap.mts [--pin hypomap-release.json] [--tree hypomap] [<archive>]
//
// Without an archive it downloads the pinned asset from the hypoexplorer-data release.
// pnpm run fetch:hypomap, fetch:hypomap-human and fetch:macaque-atlas name the pin and tree.
const root = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2);
const option = (name: string, fallback: string) => {
  const at = args.indexOf(name);
  if (at < 0) return fallback;
  const value = args[at + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} needs a value`);
  return value;
};
const pinFile = option('--pin', 'hypomap-release.json');
const tree = option('--tree', 'hypomap');
if (!/^[\w-]+\.json$/.test(pinFile) || !/^[\w-]+$/.test(tree)) throw new Error('--pin names a root JSON file and --tree a directory name');
const source = args.find((arg, i) => !arg.startsWith('--') && !['--pin', '--tree'].includes(args[i - 1]));
const pin = JSON.parse(await readFile(path.join(root, pinFile), 'utf8'));
if (!pin.archiveSha256) {
  console.error(`${pinFile} pins no built release yet`);
  process.exit(1);
}
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const url = `https://github.com/DrWenyuanHe/hypoexplorer-data/releases/download/${pin.tag}/${pin.archive}`;
const bytes = source ? await readFile(source) : await (async () => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Atlas release returned HTTP ${response.status}: ${url}`);
  return Buffer.from(await response.arrayBuffer());
})();
if (sha(bytes) !== pin.archiveSha256) throw new Error('Atlas archive checksum mismatch');

const members = [...readTar(gunzipSync(bytes))];
const manifest = members.find(member => member.path === 'manifest.json');
if (!manifest || sha(manifest.bytes) !== pin.manifestSha256) throw new Error('Atlas manifest checksum mismatch');
const index = JSON.parse(manifest.bytes.toString('utf8')) as {
  files: { path: string; bytes: number; sha256: string }[];
};
const expected = new Map(index.files.map(file => [file.path, file]));
for (const member of members) {
  if (member === manifest) continue;
  const file = expected.get(member.path);
  if (!file || !/^(metadata|search-index|genes-\d{4})\.json\.gz$/.test(member.path)
    || file.bytes !== member.bytes.length || file.sha256 !== sha(member.bytes)) {
    throw new Error(`Invalid atlas release member: ${member.path}`);
  }
  expected.delete(member.path);
}
if (expected.size) throw new Error('Atlas archive is incomplete');

const publicRoot = path.join(root, 'public', tree);
const destination = path.join(publicRoot, pin.tag);
await mkdir(publicRoot, { recursive: true });
const temporary = await mkdtemp(path.join(publicRoot, '.install-'));
try {
  for (const member of members) await writeFile(path.join(temporary, member.path), member.bytes);
  await rename(temporary, destination);
} catch (error) {
  const existing = await readFile(path.join(destination, 'manifest.json')).catch(() => null);
  if (!existing || sha(existing) !== pin.manifestSha256) throw error;
  for (const member of members) {
    const file = await readFile(path.join(destination, member.path));
    if (sha(file) !== sha(member.bytes)) throw new Error(`Existing atlas file is invalid: ${member.path}`);
  }
} finally {
  await rm(temporary, { recursive: true, force: true });
}
console.log(`Verified ${members.length} atlas files at ${destination}`);
