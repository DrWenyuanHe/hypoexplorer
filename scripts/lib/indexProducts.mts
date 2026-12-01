// How an index builder publishes a generation, and how --check proves one.
//
// A generation is content-addressed: its products live under their own
// directory and are never altered once written, and a mutable pointer written
// after all of them is what makes the generation live. Writing and checking
// take the same IndexGeneration, so a check cannot leave out a file the
// writer publishes. It also cannot accept a file the writer would not
// publish: anything else under the generation's directory is reported as a
// stray. The query index (scripts/build_query_index.mts) and the lossless
// expression index (scripts/build_expression_index.mts) both emit through
// this.

import { randomUUID } from 'node:crypto';
import { link, mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** One generation of an index: its immutable products, then the files that publish it. */
export interface IndexGeneration {
  /**
   * The generation's own directory. Every product lies under it; in check mode
   * nothing else may, apart from a pointer placed there and a staging copy an
   * interrupted write left behind.
   */
  dir: string;
  /** Immutable products by path, written in this order. */
  products: ReadonlyMap<string, IndexProductBody>;
  /** Files replaced in place once every product exists, in order. The last one publishes the generation. */
  pointers: ReadonlyArray<readonly [file: string, body: string]>;
}

/**
 * A product's text, or a function that produces it. A function is called
 * once, when its file is written or compared, and the text is dropped after:
 * the query index's products come to ~450 MB, which a build should not hold
 * all at once on top of the index it pivoted.
 */
export type IndexProductBody = string | (() => string);

const textOf = (body: IndexProductBody): string => (typeof body === 'string' ? body : body());

/** A file a check found out of step with its generation. */
export interface IndexProblem {
  file: string;
  /** missing: not on disk. stale: other bytes. stray: under the generation's directory but not one of its products. */
  kind: 'missing' | 'stale' | 'stray';
  /** For a stale file, where its bytes first differ. */
  detail?: string;
}

function assertProductsInside(generation: IndexGeneration): void {
  for (const file of generation.products.keys()) {
    const rel = path.relative(generation.dir, file);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error(`Index product ${file} is outside its generation directory ${generation.dir}`);
    }
  }
}

/**
 * Write every product (refusing to alter one already written), then the
 * pointers in order. Returns each file's size in bytes, in write order.
 */
export async function writeIndexGeneration(generation: IndexGeneration): Promise<Array<[file: string, bytes: number]>> {
  assertProductsInside(generation);
  const sizes: Array<[string, number]> = [];
  const write = async (file: string, text: string, immutable: boolean) => {
    await writeIndexProduct(file, text, { immutable });
    sizes.push([file, Buffer.byteLength(text)]);
  };
  for (const [file, body] of generation.products) await write(file, textOf(body), true);
  for (const [file, body] of generation.pointers) await write(file, body, false);
  return sizes;
}

/**
 * Compare a generation with the disk, writing nothing: every product and
 * pointer byte for byte, and no other file under the generation's directory.
 * An empty list means the disk holds exactly this generation.
 */
export async function checkIndexGeneration(generation: IndexGeneration): Promise<IndexProblem[]> {
  assertProductsInside(generation);
  const problems: IndexProblem[] = [];
  for (const [file, body] of [...generation.products, ...generation.pointers]) {
    const found = await readOptional(file);
    if (found === null) { problems.push({ file, kind: 'missing' }); continue; }
    // Compared as bytes: decoding first would let an invalid byte read as the
    // U+FFFD an expected label happens to contain. Text is only for the report.
    const expected = Buffer.from(textOf(body), 'utf8');
    if (!found.equals(expected)) problems.push({ file, kind: 'stale', detail: firstDifference(found, expected) });
  }
  // A pointer the caller placed inside the directory (evidence written next to
  // the products) is the generation's own file too.
  const wanted = new Set([...generation.products.keys(), ...generation.pointers.map(([file]) => file)]
    .map((file) => path.resolve(file)));
  for (const file of await filesUnder(generation.dir)) {
    if (!wanted.has(file) && !isWriterTemporary(file)) problems.push({ file, kind: 'stray' });
  }
  return problems;
}

const TEMPORARY = /\.tmp-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The name writeIndexProduct stages a file under before linking or renaming it into place. */
function temporaryFor(file: string): string {
  return `${file}.tmp-${randomUUID()}`;
}

/**
 * Whether a file is one of writeIndexProduct's staging copies. One survives
 * only when a write was killed between staging and clean-up. It is not a
 * product: the uploader leaves it out (the data host's path rule would refuse
 * it), so the check does not fail a generation that a later run completed.
 */
export function isWriterTemporary(file: string): boolean {
  return TEMPORARY.test(file);
}

/** One line for a problem, naming the file relative to `root`. */
export function describeIndexProblem(problem: IndexProblem, root: string): string {
  const name = path.relative(root, problem.file).split(path.sep).join('/');
  switch (problem.kind) {
    case 'missing': return `${name} is missing`;
    case 'stale': return `${name} differs from a rebuild (${problem.detail})`;
    case 'stray': return `${name} is not a product of this generation`;
  }
}

async function readOptional(file: string): Promise<Buffer | null> {
  try { return await readFile(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Every file below `dir`, as resolved paths; none when it does not exist. */
async function filesUnder(dir: string): Promise<string[]> {
  let entries: import('node:fs').Dirent[];
  try { entries = await readdir(dir, { withFileTypes: true }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.resolve(dir, entry.name);
    if (entry.isDirectory()) files.push(...await filesUnder(full));
    else files.push(full);
  }
  return files;
}

/**
 * Where two files first part, with a little of each side: as text, or by byte
 * offset when the bytes differ but decode to the same text (an invalid byte
 * read as the U+FFFD the expected text holds).
 */
function firstDifference(foundBytes: Buffer, expectedBytes: Buffer): string {
  const found = foundBytes.toString('utf8');
  const expected = expectedBytes.toString('utf8');
  if (found === expected) {
    let b = 0;
    while (b < foundBytes.length && b < expectedBytes.length && foundBytes[b] === expectedBytes[b]) b++;
    const hex = (bytes: Buffer) => bytes.subarray(b, b + 8).toString('hex') || '(end of file)';
    return `at byte ${b}: found ${hex(foundBytes)}, expected ${hex(expectedBytes)}`;
  }
  let i = 0;
  while (i < found.length && i < expected.length && found[i] === expected[i]) i++;
  const around = (text: string) => JSON.stringify(text.slice(Math.max(0, i - 20), i + 40));
  return `at character ${i}: found ${around(found)}, expected ${around(expected)}`;
}

/** Keep identical bytes untouched and never overwrite an immutable generation. */
export async function writeIndexProduct(file: string, content: string, options: { immutable: boolean; check?: boolean }): Promise<void> {
  let previous: Buffer | null = null;
  try { previous = await readFile(file); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  // Bytes, not decoded text, so a damaged file is never mistaken for identical.
  if (previous?.equals(Buffer.from(content, 'utf8'))) return;
  if (options.check) throw new Error(`Index product is missing or stale: ${file}`);
  if (options.immutable && previous !== null) throw new Error(`Refusing to alter an immutable index object: ${file}`);
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = temporaryFor(file);
  await writeFile(temporary, content, { encoding: 'utf8', flag: 'wx' });
  let failure: unknown;
  try {
    if (options.immutable) {
      // Creating the final link is atomic and refuses an existing path, including
      // one another builder created after the read above. The temporary lives on
      // the same filesystem. Readers can only observe the complete file.
      try { await link(temporary, file); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        if (!(await readFile(file)).equals(Buffer.from(content, 'utf8'))) throw new Error(`Conflicting concurrent immutable index object: ${file}`);
      }
    } else {
      await rename(temporary, file);
    }
  } catch (error) {
    failure = error;
  }
  try { await unlink(temporary); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') failure ??= error; }
  if (failure) throw failure;
}
