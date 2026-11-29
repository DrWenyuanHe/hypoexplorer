/**
 * Build the interactive HYPOMAP Visium section maps (src/search/visiumMapFormat.ts)
 * from the authors' Seurat object, for the R2 data origin under visium/<tag>/.
 *
 *   tsx scripts/build_visium_maps.mts --from <humanHYPOMAP_spatial.rds> [--record]
 *   tsx scripts/build_visium_maps.mts --export <dir> [--record]
 *
 *   --from <rds>     check the RDS against data/expression/visium/source-manifest.json,
 *                    then run scripts/export_visium_spots.R on it (HYPOEXPLORER_RSCRIPT
 *                    names Rscript; it needs Seurat, SeuratObject, Matrix and RANN)
 *   --export <dir>   reuse an earlier export of that script instead
 *   --work <dir>     where the export goes (default: the OS temp directory); it is
 *                    about 2.8 GB
 *   --record         pin the result in visium-maps-release.json; without it, any
 *                    change from the pinned release is refused
 *
 * Writes public/visium/<tag>/ (about 240 MB in about 7,300 files; not committed,
 * published by `pnpm run upload:bundles --visium-only`). Nothing is uploaded.
 *
 * Before writing, every value is checked against the tracked Visium extract:
 *   - each section's frame and spots against data/expression/visium/sections/frames.tsv;
 *   - each donor × section × region spot count against sections.tsv;
 *   - each spot's library against the sum of its counts over all genes;
 *   - each gene's counts, summed per donor × region, against counts.tsv.gz exactly,
 *     and each donor × region library against cells.tsv.
 *
 * The pin has two hashes: contentSha256 covers the decoded geometry and shards,
 * so it holds across zlib builds; manifestSha256 covers the manifest the app
 * verifies, which lists the stored geometry's size and SHA-256. A rebuild that
 * keeps the content but differs in gzip bytes is reported as such and needs
 * --record before an upload.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { VISIUM_TAG } from '../src/data/dataOriginLayout';
import {
  encodeGene, encodeGeometry, encodeShard, GEOMETRY_FILE, MANIFEST_FILE, MAP_FORMAT_VERSION, type MapGeometry, POSITION_SCALE,
  SHARD_COUNT, SHARD_HASHES_FILE, shardFile, shardOf,
} from '../src/search/visiumMapFormat';
import { checkVisiumMapsDir } from './lib/visiumMaps.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA = path.join(ROOT, 'data/expression/visium');
const EXPORTER = 'scripts/export_visium_spots.R';
const RELEASE_FILE = path.join(ROOT, 'visium-maps-release.json');
const OUT = path.join(ROOT, 'public/visium', VISIUM_TAG);
/** The authors' anterior-to-posterior order, shown as Section 1-9 (as in render_visium_sections.R). */
const SECTION_ORDER = ['slice5A', 'sliceC1A', 'slice6B', 'sliceB1B', 'slice2B', 'slice4B', 'slice7A', 'slice3A', 'slice8B'];

interface Release {
  tag: string;
  exporter: { script: string; sha256: string; runtime: string };
  contentSha256: string;
  manifestSha256: string;
  files: number;
  bytes: number;
  genes: number;
  spots: number;
  nonzero: number;
}

const argv = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const at = argv.indexOf(name);
  return at >= 0 ? argv[at + 1] : undefined;
};
const record = argv.includes('--record');
const from = option('--from');
const exported = option('--export');
assert.ok(Boolean(from) !== Boolean(exported), 'Pass exactly one of --from <rds> or --export <dir>.');

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const lines = (text: string): string[][] => text.trimEnd().split('\n').map((line) => line.split('\t'));
const rows = (text: string): Array<Record<string, string>> => {
  const [header, ...body] = lines(text);
  return body.map((cells) => Object.fromEntries(header.map((key, at) => [key, cells[at]])));
};
/** gzip level 9 with the OS byte fixed, so the stored bytes do not name the build platform. */
const gzip = (raw: Uint8Array): Buffer => {
  const out = gzipSync(raw, { level: 9 });
  out[9] = 255;
  return out;
};

async function hashFile(file: string): Promise<{ bytes: number; md5: string; sha256: string }> {
  const md5 = createHash('md5');
  const sha = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(file)) {
    md5.update(chunk as Buffer);
    sha.update(chunk as Buffer);
    bytes += (chunk as Buffer).length;
  }
  return { bytes, md5: md5.digest('hex'), sha256: sha.digest('hex') };
}

const pinned = JSON.parse(await readFile(RELEASE_FILE, 'utf8')) as Release;
assert.equal(pinned.tag, VISIUM_TAG);
const sourceManifest = JSON.parse(await readFile(path.join(DATA, 'source-manifest.json'), 'utf8'));
const exporterSha = sha256(await readFile(path.join(ROOT, EXPORTER)));
let runtime = pinned.exporter.runtime;

// ── Export ─────────────────────────────────────────────────────────────────
let dir = exported as string;
if (from) {
  const original = await hashFile(from);
  assert.equal(original.bytes, sourceManifest.original.bytes, 'RDS size changed');
  assert.equal(original.md5, sourceManifest.original.md5, 'RDS MD5 differs from the repository record');
  assert.equal(original.sha256, sourceManifest.original.sha256, 'RDS bytes changed');
  dir = path.join(option('--work') ?? tmpdir(), 'hypoexplorer-visium-spots');
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const rscript = process.env.HYPOEXPLORER_RSCRIPT || 'Rscript';
  const run = spawnSync(rscript, [path.join(ROOT, EXPORTER), from, dir], { stdio: 'inherit', windowsHide: true });
  assert.equal(run.status, 0, 'export_visium_spots.R failed');
  const version = spawnSync(rscript, ['-e', 'cat(R.version.string, "; Seurat", as.character(packageVersion("Seurat")), "; SeuratObject", as.character(packageVersion("SeuratObject")), "; Matrix", as.character(packageVersion("Matrix")), "; RANN", as.character(packageVersion("RANN")))'], { encoding: 'utf8', windowsHide: true });
  runtime = version.stdout.trim();
}

// ── Geometry, checked against the tracked extract ─────────────────────────
const frames = rows(await readFile(path.join(dir, 'frames.tsv'), 'utf8'));
const imageFrames = rows(await readFile(path.join(DATA, 'sections/frames.tsv'), 'utf8'));
assert.equal(frames.length, SECTION_ORDER.length);
frames.forEach((frame, at) => {
  const image = imageFrames[at];
  assert.deepEqual([frame.section, frame.width, frame.height, frame.spots], [image.section, image.width, image.height, image.spots],
    `Section ${at + 1}'s frame differs from the section images`);
});
const spots = rows(await readFile(path.join(dir, 'spots.tsv'), 'utf8'));
const total = spots.length;
assert.equal(total, frames.reduce((sum, frame) => sum + Number(frame.spots), 0));
const labels = rows(await readFile(path.join(DATA, 'labels.tsv'), 'utf8'));
const regions = [...new Set(labels.map((row) => row.grouped))].sort();
const geometry: MapGeometry = {
  regions,
  sections: frames.map((frame) => ({ section: Number(frame.section), width: Number(frame.width), height: Number(frame.height), spots: Number(frame.spots), radius: Number(frame.radius) })),
  x: new Uint16Array(total), y: new Uint16Array(total), region: new Uint8Array(total), library: new Uint32Array(total),
};
const sectionOf = new Uint8Array(total);
spots.forEach((spot, k) => {
  const code = regions.indexOf(spot.region);
  assert.ok(code >= 0, `unknown region ${spot.region}`);
  geometry.x[k] = Number(spot.x4); geometry.y[k] = Number(spot.y4); geometry.region[k] = code;
  geometry.library[k] = Number(spot.library); sectionOf[k] = Number(spot.section);
  assert.ok(geometry.library[k] > 0, 'a spot has no counts');
  const frame = geometry.sections[sectionOf[k] - 1];
  assert.ok(geometry.x[k] <= frame.width * POSITION_SCALE && geometry.y[k] <= frame.height * POSITION_SCALE);
});
let at = 0;
for (const frame of geometry.sections) {
  assert.ok(sectionOf.subarray(at, at + frame.spots).every((s) => s === frame.section), 'spots are not in section order');
  at += frame.spots;
}

// Donor x section x region spot counts against the tracked section table.
const sectionRows = rows(await readFile(path.join(DATA, 'sections.tsv'), 'utf8'));
const donorOfSection = new Map<number, string>();
const spotCount = new Map<string, number>();
for (const row of sectionRows) {
  const section = SECTION_ORDER.indexOf(row.section) + 1;
  assert.ok(section > 0, `unknown section ${row.section}`);
  assert.ok(!donorOfSection.has(section) || donorOfSection.get(section) === row.donor, `${row.section} has two donors`);
  donorOfSection.set(section, row.donor);
  spotCount.set(`${section}\t${row.region}`, Number(row.spots));
}
const seen = new Map<string, number>();
for (let k = 0; k < total; k++) {
  const key = `${sectionOf[k]}\t${regions[geometry.region[k]]}`;
  seen.set(key, (seen.get(key) ?? 0) + 1);
}
assert.deepEqual(new Map([...seen].sort()), new Map([...spotCount].sort()), 'spots per section and region differ from sections.tsv');

// Donor x region cells: each spot's cell, from its section's donor and its region.
const cells = rows(await readFile(path.join(DATA, 'cells.tsv'), 'utf8'));
const cellIndex = new Map(cells.map((cell, k) => [`${cell.donor}\t${cell.region}`, k]));
const cellOf = new Int16Array(total);
const cellLibrary = new Float64Array(cells.length);
for (let k = 0; k < total; k++) {
  const cell = cellIndex.get(`${donorOfSection.get(sectionOf[k])}\t${regions[geometry.region[k]]}`);
  assert.ok(cell !== undefined, 'a spot has no donor x region cell');
  cellOf[k] = cell;
  cellLibrary[cell] += geometry.library[k];
}
cells.forEach((cell, k) => {
  assert.equal(cellLibrary[k], Number(cell.library), `${cell.cell}'s library differs from cells.tsv`);
});

// ── Genes ──────────────────────────────────────────────────────────────────
const genes = (await readFile(path.join(dir, 'genes.tsv'), 'utf8')).trimEnd().split('\n');
const retained = lines(gunzipSync(await readFile(path.join(DATA, 'counts.tsv.gz'))).toString('utf8')).slice(1);
assert.equal(retained.length, genes.length, 'gene count differs from counts.tsv.gz');
const pointers = new Int32Array(new Uint8Array(await readFile(path.join(dir, 'p.bin'))).buffer);
assert.equal(pointers.length, genes.length + 1);
const nonzero = pointers[genes.length];
const indexFile = await open(path.join(dir, 'i.bin'));
const countFile = await open(path.join(dir, 'x.bin'));

async function geneCounts(g: number): Promise<{ index: Uint32Array; count: Uint32Array }> {
  const n = pointers[g + 1] - pointers[g];
  const index = new Uint32Array(n);
  const count = new Uint32Array(n);
  if (n) {
    await indexFile.read(new Uint8Array(index.buffer), 0, n * 4, pointers[g] * 4);
    await countFile.read(new Uint8Array(count.buffer), 0, n * 4, pointers[g] * 4);
  }
  return { index, count };
}

const byShard = new Map<number, number[]>();
genes.forEach((symbol, g) => {
  assert.equal(retained[g][0], symbol, `gene ${g + 1} differs from counts.tsv.gz`);
  const shard = shardOf(symbol);
  byShard.set(shard, [...(byShard.get(shard) ?? []), g]);
});
assert.equal(new Set(genes).size, genes.length, 'duplicate gene symbols');

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
const content = createHash('sha256');
const geometryRaw = encodeGeometry(geometry);
content.update(geometryRaw);
const geometryGz = gzip(geometryRaw);
await writeFile(path.join(OUT, GEOMETRY_FILE), geometryGz);

const spotLibrary = new Float64Array(total);
const hashes = Buffer.alloc(SHARD_COUNT * 32);
let shardBytes = 0;
let written = 0;
const sums = new Float64Array(cells.length);
for (let shard = 0; shard < SHARD_COUNT; shard++) {
  const members = byShard.get(shard);
  if (!members) continue;
  const payloads = new Map<string, Uint8Array>();
  for (const g of members) {
    const counts = await geneCounts(g);
    sums.fill(0);
    for (let k = 0; k < counts.index.length; k++) {
      const spot = counts.index[k];
      assert.ok(spot < total && (k === 0 || spot > counts.index[k - 1]) && counts.count[k] > 0, `${genes[g]}'s counts are not ascending nonzero spots`);
      sums[cellOf[spot]] += counts.count[k];
      spotLibrary[spot] += counts.count[k];
    }
    const expected = retained[g];
    for (let c = 0; c < cells.length; c++) {
      if (sums[c] !== Number(expected[c + 1])) throw new Error(`${genes[g]} in ${cells[c].cell}: ${sums[c]} spot counts, ${expected[c + 1]} in counts.tsv.gz`);
    }
    payloads.set(genes[g], encodeGene(counts));
  }
  const raw = encodeShard(payloads);
  content.update(raw);
  const stored = gzip(raw);
  await writeFile(path.join(OUT, shardFile(shard)), stored);
  // The table holds the decoded shard's hash (visiumMapFormat.ts).
  createHash('sha256').update(raw).digest().copy(hashes, shard * 32);
  shardBytes += stored.length;
  written += 1;
}
await indexFile.close();
await countFile.close();
for (let k = 0; k < total; k++) assert.equal(spotLibrary[k], geometry.library[k], 'a spot library differs from the sum of its counts');
await writeFile(path.join(OUT, SHARD_HASHES_FILE), hashes);

const contentSha256 = content.digest('hex');
const manifest = {
  schemaVersion: 1,
  tag: VISIUM_TAG,
  formatVersion: MAP_FORMAT_VERSION,
  title: 'HYPOMAP Visium section maps',
  value: "log1p(count / spot library × 10^4), the authors' per-spot log-normalised value, computed in the browser from stored counts",
  genes: genes.length,
  spots: total,
  nonzero,
  sections: geometry.sections,
  regions,
  shards: { count: SHARD_COUNT, written, hash: `FNV-1a (32-bit) of the gene symbol, modulo ${SHARD_COUNT}` },
  files: [
    { path: GEOMETRY_FILE, bytes: geometryGz.length, sha256: sha256(geometryGz), rawSha256: sha256(geometryRaw) },
    { path: SHARD_HASHES_FILE, bytes: hashes.length, sha256: sha256(hashes) },
  ],
  credit: 'Tadross JA, Steuernagel L, Dowsett GKC, et al. A comprehensive spatio-cellular map of the human hypothalamus. Nature 2025;639(8055):708–716, doi:10.1038/s41586-024-08504-8. '
    + 'Visium data from the University of Cambridge repository, doi:10.17863/CAM.111988, under CC BY 4.0. Transformed by HypoExplorer: per-spot counts re-encoded for display.',
  license: sourceManifest.original.license,
  licenseUrl: sourceManifest.original.licenseUrl,
};
const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
await writeFile(path.join(OUT, MANIFEST_FILE), manifestBytes);
const manifestSha256 = sha256(manifestBytes);
const files = 3 + written;
const bytes = manifestBytes.length + geometryGz.length + hashes.length + shardBytes;
const result: Release = {
  tag: VISIUM_TAG, exporter: { script: EXPORTER, sha256: exporterSha, runtime }, contentSha256, manifestSha256,
  files, bytes, genes: genes.length, spots: total, nonzero,
};
await checkVisiumMapsDir(OUT, manifestSha256);

const summary = `${genes.length} genes × ${total} spots (${nonzero} nonzero counts), every gene checked against counts.tsv.gz; ${files} files, ${(bytes / 1e6).toFixed(1)} MB in public/visium/${VISIUM_TAG}/`;
if (record) {
  await writeFile(RELEASE_FILE, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`Recorded HYPOMAP Visium maps: ${summary}.`);
} else {
  assert.equal(exporterSha, pinned.exporter.sha256, 'export_visium_spots.R changed; rerun with --record');
  assert.equal(contentSha256, pinned.contentSha256, 'the decoded maps differ from visium-maps-release.json; rerun with --record');
  assert.equal(manifestSha256, pinned.manifestSha256,
    'the maps decode to the pinned content, but the stored gzip bytes differ (another zlib build?); rerun with --record before an upload');
  console.log(`Rebuilt HYPOMAP Visium maps, identical to the pin: ${summary}.`);
}
