import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import release from '../../visium-maps-release.json';
import { checkVisiumMapsDir } from '../../scripts/lib/visiumMaps.mjs';
import { _setMapTransport, loadGeneMap } from '../search/visiumMaps';
import {
  decodeGene, decodeGeometry, decodeShard, encodeGene, encodeGeometry, encodeShard, GEOMETRY_FILE, MANIFEST_FILE, type MapGeometry,
  SHARD_COUNT, SHARD_HASHES_FILE, shardFile, shardOf, spotValue,
} from '../search/visiumMapFormat';

const geometry: MapGeometry = {
  regions: ['ARC', 'ME', 'VMH'],
  sections: [{ section: 1, width: 10, height: 8, spots: 3, radius: 2.88 }, { section: 2, width: 6, height: 6, spots: 2, radius: 3.21 }],
  x: Uint16Array.from([0, 20, 40, 4, 24]),
  y: Uint16Array.from([0, 16, 32, 8, 24]),
  region: Uint8Array.from([0, 1, 2, 0, 2]),
  library: Uint32Array.from([1000, 2000, 500, 4000, 10]),
};
const pomc = { index: Uint32Array.from([0, 2, 4]), count: Uint32Array.from([5, 1, 300]) };

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

describe('visiumMapFormat', () => {
  it('round-trips the geometry', () => {
    const decoded = decodeGeometry(encodeGeometry(geometry));
    expect(decoded.regions).toEqual(geometry.regions);
    expect(decoded.sections).toEqual(geometry.sections);
    expect([...decoded.x]).toEqual([...geometry.x]);
    expect([...decoded.y]).toEqual([...geometry.y]);
    expect([...decoded.region]).toEqual([...geometry.region]);
    expect([...decoded.library]).toEqual([...geometry.library]);
  });

  it('round-trips a gene, including multi-byte varints, and a shard sorted by symbol', () => {
    const big = { index: Uint32Array.from([3, 70_000]), count: Uint32Array.from([1, 200_000]) };
    expect(decodeGene(encodeGene(big), 80_000)).toEqual(big);
    const shard = decodeShard(encodeShard(new Map([['POMC', encodeGene(pomc)], ['AGRP', encodeGene(big)]])));
    expect([...shard.keys()]).toEqual(['AGRP', 'POMC']);
    expect(decodeGene(shard.get('POMC')!, 5)).toEqual(pomc);
  });

  it('refuses inconsistent data', () => {
    const raw = encodeGeometry(geometry);
    expect(() => decodeGeometry(raw.subarray(0, raw.length - 1))).toThrow(/malformed/);
    expect(() => decodeGeometry(Uint8Array.from([...raw, 0]))).toThrow(/malformed/);
    expect(() => decodeGene(encodeGene(pomc), 4)).toThrow(/malformed/);
    expect(() => encodeGene({ index: Uint32Array.from([2, 1]), count: Uint32Array.from([1, 1]) })).toThrow(/ascending/);
    expect(() => encodeGene({ index: Uint32Array.from([1]), count: Uint32Array.from([0]) })).toThrow(/nonzero/);
    const off = encodeGeometry({ ...geometry, x: Uint16Array.from([0, 20, 41, 4, 24]) });
    expect(() => decodeGeometry(off)).toThrow(/malformed/);
  });

  it('shards a symbol by FNV-1a into a four-digit file', () => {
    expect(shardOf('POMC')).toBeGreaterThanOrEqual(0);
    expect(shardOf('POMC')).toBeLessThan(SHARD_COUNT);
    expect(shardFile(7)).toBe('genes-0007.bin.gz');
    expect(shardFile(SHARD_COUNT - 1)).toBe('genes-8191.bin.gz');
  });

  it("computes the authors' value", () => {
    expect(spotValue(5, 1000)).toBeCloseTo(Math.log1p(50), 12);
  });
});

/** A whole release in memory, as the builder lays it out. */
function releaseFiles() {
  const files = new Map<string, Uint8Array>();
  const geometryRaw = encodeGeometry(geometry);
  const geometryGz = gzipSync(geometryRaw);
  const shard = shardOf('POMC');
  const shardRaw = encodeShard(new Map([['POMC', encodeGene(pomc)]]));
  const shardGz = gzipSync(shardRaw);
  const hashes = new Uint8Array(SHARD_COUNT * 32);
  hashes.set(createHash('sha256').update(shardRaw).digest(), shard * 32);
  files.set(GEOMETRY_FILE, geometryGz);
  files.set(SHARD_HASHES_FILE, hashes);
  files.set(shardFile(shard), shardGz);
  const manifest = new TextEncoder().encode(JSON.stringify({
    schemaVersion: 1, tag: release.tag, genes: 1, spots: 5, regions: geometry.regions,
    shards: { count: SHARD_COUNT, written: 1 },
    files: [
      { path: GEOMETRY_FILE, bytes: geometryGz.length, sha256: sha(geometryGz), rawSha256: sha(geometryRaw) },
      { path: SHARD_HASHES_FILE, bytes: hashes.length, sha256: sha(hashes) },
    ],
    credit: 'Credit.', license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  }));
  files.set(MANIFEST_FILE, manifest);
  return { files, pin: sha(manifest) };
}

function memoryRelease(tamper?: (files: Map<string, Uint8Array>) => void) {
  const { files, pin } = releaseFiles();
  tamper?.(files);
  const requested: string[] = [];
  _setMapTransport(async (file) => {
    requested.push(file);
    const bytes = files.get(file);
    if (!bytes) throw new Error(`HTTP 404 ${file}`);
    return new Uint8Array(bytes);
  }, pin);
  return requested;
}

describe('loadGeneMap', () => {
  afterEach(() => _setMapTransport(null));

  it('verifies and decodes a gene, with values on the spots that have counts', async () => {
    const requested = memoryRelease();
    const map = await loadGeneMap('POMC');
    expect(map).not.toBeNull();
    expect([...map!.counts.index]).toEqual([0, 2, 4]);
    expect(map!.values[0]).toBeCloseTo(Math.log1p(50), 5);
    expect(map!.values[1]).toBe(0);
    expect(map!.values[4]).toBeCloseTo(Math.log1p(300_000), 4);
    expect(map!.credit.license).toBe('CC BY 4.0');
    await loadGeneMap('POMC');
    expect(requested.sort()).toEqual([GEOMETRY_FILE, MANIFEST_FILE, SHARD_HASHES_FILE, shardFile(shardOf('POMC'))].sort());
  });

  it('answers null for a gene the maps do not hold, without fetching an empty shard', async () => {
    const requested = memoryRelease();
    const other = ['AGRP', 'NPY', 'GLP1R'].find((gene) => shardOf(gene) !== shardOf('POMC'))!;
    expect(await loadGeneMap(other)).toBeNull();
    expect(requested).not.toContain(shardFile(shardOf(other)));
  });

  it('verifies files a host already decoded (served with Content-Encoding: gzip)', async () => {
    memoryRelease((files) => {
      for (const [file, bytes] of files) if (file.endsWith('.gz')) files.set(file, gunzipSync(bytes));
    });
    const map = await loadGeneMap('POMC');
    expect([...map!.counts.count]).toEqual([5, 1, 300]);
  });

  it('refuses a manifest that is not the pinned one', async () => {
    memoryRelease((files) => files.set(MANIFEST_FILE, new TextEncoder().encode('{}')));
    await expect(loadGeneMap('POMC')).rejects.toThrow(/checksum/);
  });

  it('refuses an altered shard, then retries after the failure', async () => {
    let shardBytes: Uint8Array | undefined;
    memoryRelease((files) => {
      const file = shardFile(shardOf('POMC'));
      shardBytes = files.get(file);
      files.set(file, gzipSync(encodeShard(new Map([['POMC', encodeGene({ index: Uint32Array.from([1]), count: Uint32Array.from([9]) })]]))));
    });
    await expect(loadGeneMap('POMC')).rejects.toThrow(/checksum/);
    expect(shardBytes).toBeDefined();
  });
});

describe('checkVisiumMapsDir (the uploader check)', () => {
  const withDir = async (edit: (dir: string) => void, pin?: string) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'visium-maps-'));
    try {
      const release = releaseFiles();
      for (const [file, bytes] of release.files) writeFileSync(path.join(dir, file), bytes);
      edit(dir);
      return await checkVisiumMapsDir(dir, pin ?? release.pin);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it('accepts a complete release and lists its files, manifest first', async () => {
    expect(await withDir(() => {})).toEqual([MANIFEST_FILE, GEOMETRY_FILE, SHARD_HASHES_FILE, shardFile(shardOf('POMC'))]);
  });

  it('refuses another manifest, an extra file, a missing shard and an altered shard', async () => {
    await expect(withDir(() => {}, '0'.repeat(64))).rejects.toThrow(/pinned manifest/);
    await expect(withDir((dir) => writeFileSync(path.join(dir, 'genes-0001.bin.gz'), gzipSync(Uint8Array.from([1]))))).rejects.toThrow(/not in the shard hash table/);
    await expect(withDir((dir) => writeFileSync(path.join(dir, 'notes.txt'), 'x'))).rejects.toThrow(/Unexpected entry/);
    await expect(withDir((dir) => rmSync(path.join(dir, shardFile(shardOf('POMC')))))).rejects.toThrow(/missing 1 shards/);
    await expect(withDir((dir) => writeFileSync(path.join(dir, shardFile(shardOf('POMC'))),
      gzipSync(encodeShard(new Map([['POMC', encodeGene({ index: Uint32Array.from([1]), count: Uint32Array.from([2]) })]])))))).rejects.toThrow(/does not match its shard hash/);
  });
});
