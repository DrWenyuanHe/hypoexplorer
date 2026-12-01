import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type IndexGeneration, checkIndexGeneration, describeIndexProblem, isWriterTemporary, writeIndexGeneration,
  writeIndexProduct,
} from '../../scripts/lib/indexProducts.mjs';
import { uploadDecision } from '../data/dataOriginLayout';

const created: string[] = [];
async function directory(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hx-index-product-'));
  created.push(dir);
  return dir;
}
afterEach(async () => {
  for (const dir of created.splice(0)) {
    const resolved = path.resolve(dir);
    if (path.dirname(resolved) !== path.resolve(os.tmpdir()) || !path.basename(resolved).startsWith('hx-index-product-')) throw new Error('Unexpected test cleanup path');
    await rm(resolved, { recursive: true, force: true });
  }
});

describe('immutable index products', () => {
  it('leaves identical bytes and modification times untouched and refuses changed immutable content', async () => {
    const file = path.join(await directory(), 'generation', 'shard.js');
    await writeIndexProduct(file, 'original', { immutable: true });
    const before = (await stat(file)).mtimeMs;
    await writeIndexProduct(file, 'original', { immutable: true });
    expect((await stat(file)).mtimeMs).toBe(before);
    await expect(writeIndexProduct(file, 'changed', { immutable: true })).rejects.toThrow('immutable index object');
    expect(await readFile(file, 'utf8')).toBe('original');
  });

  it('uses atomic pointer replacement and leaves no temporary product after concurrent immutable writes', async () => {
    const dir = await directory();
    const file = path.join(dir, 'shard.js');
    await Promise.all([writeIndexProduct(file, 'same', { immutable: true }), writeIndexProduct(file, 'same', { immutable: true })]);
    const pointer = path.join(dir, 'manifest.js');
    await writeIndexProduct(pointer, 'old', { immutable: false });
    await writeIndexProduct(pointer, 'new', { immutable: false });
    expect(await readFile(pointer, 'utf8')).toBe('new');
    expect((await readdir(dir)).sort()).toEqual(['manifest.js', 'shard.js']);
  });

  it('checks current or missing files without writing or replacing anything', async () => {
    const dir = await directory();
    const file = path.join(dir, 'shard.js');
    await expect(writeIndexProduct(file, 'required', { immutable: true, check: true })).rejects.toThrow('missing or stale');
    expect(await readdir(dir)).toEqual([]);
    await writeFile(file, 'old', 'utf8');
    await expect(writeIndexProduct(file, 'required', { immutable: false, check: true })).rejects.toThrow('missing or stale');
    expect(await readFile(file, 'utf8')).toBe('old');
  });
});

describe('index generations', () => {
  async function generation(): Promise<IndexGeneration> {
    const root = await directory();
    const dir = path.join(root, 'build1');
    return {
      dir,
      products: new Map([[path.join(dir, 'a', 'one.js'), 'one'], [path.join(dir, 'two.js'), 'two']]),
      pointers: [[path.join(root, 'evidence.json'), 'evidence'], [path.join(root, 'pointer.js'), 'build1']],
    };
  }

  it('writes every product, then the pointers, and checks clean afterwards', async () => {
    const gen = await generation();
    expect(await checkIndexGeneration(gen)).toHaveLength(4);
    expect((await writeIndexGeneration(gen)).map(([file, bytes]) => [path.relative(path.dirname(gen.dir), file), bytes]))
      .toEqual([[path.join('build1', 'a', 'one.js'), 3], [path.join('build1', 'two.js'), 3], ['evidence.json', 8], ['pointer.js', 6]]);
    for (const [file, body] of [...gen.products, ...gen.pointers]) expect(await readFile(file, 'utf8')).toBe(body);
    expect(await checkIndexGeneration(gen)).toEqual([]);
  });

  it('produces a lazily given product once per write or check, and not for a missing file', async () => {
    const gen = await generation();
    let calls = 0;
    const file = path.join(gen.dir, 'lazy.js');
    const lazy: IndexGeneration = { ...gen, products: new Map([[file, () => { calls++; return 'lazy'; }]]), pointers: [] };
    expect(await checkIndexGeneration(lazy)).toEqual([{ file, kind: 'missing' }]);
    expect(calls).toBe(0);
    await writeIndexGeneration(lazy);
    expect(await readFile(file, 'utf8')).toBe('lazy');
    expect(await checkIndexGeneration(lazy)).toEqual([]);
    expect(calls).toBe(2);
  });

  // A label holding U+FFFD decodes the same as an invalid byte in its place,
  // so only a byte comparison sees the damage.
  it('compares bytes, so an invalid byte that decodes like the expected U+FFFD is stale', async () => {
    const root = await directory();
    const dir = path.join(root, 'build1');
    const file = path.join(dir, 'label.js');
    const gen: IndexGeneration = { dir, products: new Map([[file, 'a�b']]), pointers: [] };
    await writeIndexGeneration(gen);
    expect(await checkIndexGeneration(gen)).toEqual([]);
    await writeFile(file, Buffer.from([0x61, 0xff, 0x62]));
    expect((await checkIndexGeneration(gen)).map((problem) => describeIndexProblem(problem, dir)))
      .toEqual(['label.js differs from a rebuild (at byte 1: found ff62, expected efbfbd62)']);
    await expect(writeIndexProduct(file, 'a�b', { immutable: false, check: true })).rejects.toThrow(/missing or stale/);
  });

  it('names a missing product, a stale pointer and a stray file under the generation, and writes nothing', async () => {
    const gen = await generation();
    await writeIndexGeneration(gen);
    const root = path.dirname(gen.dir);
    await rm(path.join(gen.dir, 'two.js'));
    await writeFile(path.join(root, 'pointer.js'), 'build0', 'utf8');
    await writeFile(path.join(gen.dir, 'a', 'three.js'), 'three', 'utf8');
    const problems = await checkIndexGeneration(gen);
    expect(problems.map((problem) => describeIndexProblem(problem, root))).toEqual([
      'build1/two.js is missing',
      'pointer.js differs from a rebuild (at character 5: found "build0", expected "build1")',
      'build1/a/three.js is not a product of this generation',
    ]);
    expect(await readFile(path.join(root, 'pointer.js'), 'utf8')).toBe('build0');
  });

  it('accepts a staging copy an interrupted write left behind once a later run completed the generation', async () => {
    const gen = await generation();
    // As if a run was killed after staging two.js: the copy is left, the product is not.
    await mkdir(gen.dir, { recursive: true });
    const leftover = path.join(gen.dir, `two.js.tmp-${randomUUID()}`);
    await writeFile(leftover, 'tw', 'utf8');
    expect(isWriterTemporary(leftover)).toBe(true);
    expect(isWriterTemporary(path.join(gen.dir, 'two.js.tmp-notauuid'))).toBe(false);
    expect(isWriterTemporary(`${leftover}.js`)).toBe(false);
    // Why ignoring it is safe: the uploader never publishes such a file.
    expect(uploadDecision(`query/build1/${path.basename(leftover)}`, null)).not.toBe('selected');
    expect(uploadDecision(`datasets/x/${path.basename(leftover)}`, null)).toBe('refused');
    await writeIndexGeneration(gen);
    expect(await checkIndexGeneration(gen)).toEqual([]);
  });

  it('counts a pointer placed inside the generation directory as its own file', async () => {
    const gen = await generation();
    const inside: IndexGeneration = { ...gen, pointers: [[path.join(gen.dir, 'validation.json'), 'evidence'], ...gen.pointers.slice(1)] };
    await writeIndexGeneration(inside);
    expect(await checkIndexGeneration(inside)).toEqual([]);
  });

  it('refuses a product outside its generation directory before touching the disk', async () => {
    const gen = await generation();
    const outside: IndexGeneration = { ...gen, products: new Map([[path.join(path.dirname(gen.dir), 'loose.js'), 'x']]) };
    await expect(writeIndexGeneration(outside)).rejects.toThrow('outside its generation directory');
    await expect(checkIndexGeneration(outside)).rejects.toThrow('outside its generation directory');
    expect(await readdir(path.dirname(gen.dir))).toEqual([]);
  });

  it('publishes nothing when producing a later product throws', async () => {
    const gen = await generation();
    const root = path.dirname(gen.dir);
    await writeFile(path.join(root, 'pointer.js'), 'build0', 'utf8');
    const failing: IndexGeneration = {
      ...gen,
      products: new Map<string, string | (() => string)>([
        [path.join(gen.dir, 'first.js'), 'first'],
        [path.join(gen.dir, 'second.js'), () => { throw new Error('payload failed'); }],
      ]),
    };
    await expect(writeIndexGeneration(failing)).rejects.toThrow('payload failed');
    expect(await readFile(path.join(gen.dir, 'first.js'), 'utf8')).toBe('first');
    expect(await readFile(path.join(root, 'pointer.js'), 'utf8')).toBe('build0');
    expect((await readdir(root)).sort()).toEqual(['build1', 'pointer.js']);
  });

  it('refuses to alter a product an earlier write left with other bytes, and leaves the pointer alone', async () => {
    const gen = await generation();
    await writeIndexGeneration(gen);
    const root = path.dirname(gen.dir);
    const altered: IndexGeneration = {
      ...gen,
      products: new Map([...gen.products].map(([file]) => [file, 'changed'])),
      pointers: [[path.join(root, 'pointer.js'), 'build2']],
    };
    await expect(writeIndexGeneration(altered)).rejects.toThrow('immutable index object');
    expect(await readFile(path.join(root, 'pointer.js'), 'utf8')).toBe('build1');
  });
});
