// Builds src/search/allenMniOutlines.json: outlines of the human hypothalamic
// nuclei in MNI152 2009b space, drawn behind the Allen samples-in-brain-space
// prototype (src/search/AllenSampleMap.tsx).
//
// Source: Neudorfer C, Germann J, Elias GJB, et al. A high-resolution in vivo
// magnetic resonance imaging atlas of the human hypothalamic region. Sci Data.
// 2020;7:305. doi:10.1038/s41597-020-00644-6. Zenodo record 3942115, file
// MNI152b_atlas_labels_0.5mm.nii.gz, CC BY 4.0. Download it (and
// Volumes_names-labels.csv) into
// data/expression/allen-human/mni-hypothalamus-atlas/source/ (gitignored); the
// script refuses a file whose SHA-256 differs from the pinned one.
//
// Each view is a projection, exactly as the sample dots are projected: the
// coronal view collapses y (anterior-posterior), the sagittal view collapses x
// (left-right). A nucleus's outline in a view is the boundary of its projected
// silhouette, traced by marching squares on the 0.5 mm grid, converted to MNI
// millimetres through the file's sform, and simplified (Ramer-Douglas-Peucker,
// 0.2 mm). In the sagittal view the left and right nuclei are merged.
//
// Usage: pnpm exec tsx scripts/build_allen_mni_outlines.mts [--check]

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const SOURCE_DIR = 'data/expression/allen-human/mni-hypothalamus-atlas/source';
const LABELS_FILE = `${SOURCE_DIR}/MNI152b_atlas_labels_0.5mm.nii.gz`;
const NAMES_FILE = `${SOURCE_DIR}/Volumes_names-labels.csv`;
const PINNED_SHA256 = '128ff46e2a996345c249456de7536eab03171a147c0a97d0bfe74f3d1953e5df';
const OUT = 'src/search/allenMniOutlines.json';
const TOLERANCE_MM = 0.35;

/** Every hypothalamic structure of the atlas: together they make the shaded hypothalamus region. */
const HYPOTHALAMUS = ['MPO', 'SC', 'SO', 'Pa', 'AHA', 'DPEH', 'Pe', 'VM', 'DM', 'AN', 'LH', 'TM', 'PH', 'MM'];
/** The nuclei outlined on their own (the rest only shade the region, so the drawing stays readable). */
const NUCLEI = ['MPO', 'SC', 'SO', 'Pa', 'VM', 'DM', 'AN', 'MM'];
/** Landmarks, drawn dashed. */
const LANDMARKS = ['AC', 'FX'];

/** Chaikin corner cutting on a closed loop: rounds the 0.5 mm voxel staircase. */
function smooth(loop: Point[], rounds: number): Point[] {
  let out = loop;
  for (let r = 0; r < rounds; r++) {
    out = out.flatMap((p, k) => {
      const q = out[(k + 1) % out.length];
      return [[0.75 * p[0] + 0.25 * q[0], 0.75 * p[1] + 0.25 * q[1]], [0.25 * p[0] + 0.75 * q[0], 0.25 * p[1] + 0.75 * q[1]]] as Point[];
    });
  }
  return out;
}

type Point = [number, number];

/**
 * The label grid and its voxel-to-MNI mapping. The file carries a qform (no
 * sform); only an unrotated qform is accepted, so each voxel axis is one MNI
 * axis: mni = offset + pixdim * index.
 */
function readNifti(bytes: Buffer) {
  if (bytes.readInt32LE(0) !== 348) throw new Error('Not a little-endian NIfTI-1 file.');
  const dims = [1, 2, 3].map((at) => bytes.readInt16LE(40 + 2 * at));
  const datatype = bytes.readInt16LE(70);
  const voxOffset = Math.round(bytes.readFloatLE(108));
  const pixdim = [1, 2, 3].map((at) => bytes.readFloatLE(76 + 4 * at));
  const qfac = bytes.readFloatLE(76) < 0 ? -1 : 1;
  const sformCode = bytes.readInt16LE(254);
  const qformCode = bytes.readInt16LE(252);
  let scale: number[];
  let offset: number[];
  if (sformCode > 0) {
    const srow = [280, 296, 312].map((at) => [0, 1, 2, 3].map((k) => bytes.readFloatLE(at + 4 * k)));
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) if (r !== c && Math.abs(srow[r][c]) > 1e-6) throw new Error('The sform is not axis-aligned.');
    scale = [0, 1, 2].map((axis) => srow[axis][axis]);
    offset = [0, 1, 2].map((axis) => srow[axis][3]);
  } else if (qformCode > 0) {
    const quaternion = [256, 260, 264].map((at) => bytes.readFloatLE(at));
    if (quaternion.some((value) => Math.abs(value) > 1e-6)) throw new Error('The qform is rotated; only an unrotated grid is supported.');
    scale = [pixdim[0], pixdim[1], pixdim[2] * qfac];
    offset = [268, 272, 276].map((at) => bytes.readFloatLE(at));
  } else {
    throw new Error('The label file has neither an sform nor a qform.');
  }
  const width: Record<number, number> = { 2: 1, 4: 2, 8: 4, 16: 4, 64: 8, 512: 2 };
  const read: Record<number, (at: number) => number> = {
    2: (at) => bytes.readUInt8(voxOffset + at),
    4: (at) => bytes.readInt16LE(voxOffset + 2 * at),
    8: (at) => bytes.readInt32LE(voxOffset + 4 * at),
    16: (at) => bytes.readFloatLE(voxOffset + 4 * at),
    64: (at) => bytes.readDoubleLE(voxOffset + 8 * at),
    512: (at) => bytes.readUInt16LE(voxOffset + 2 * at),
  };
  const get = read[datatype];
  if (!get) throw new Error(`Unsupported NIfTI datatype ${datatype}.`);
  if (bytes.length < voxOffset + dims[0] * dims[1] * dims[2] * width[datatype]) throw new Error('The label file is truncated.');
  /** The label at voxel (i, j, k), read in place: the grid is too large to copy. */
  const label = (i: number, j: number, k: number) => Math.round(get(i + dims[0] * (j + dims[1] * k)));
  return { dims, scale, offset, label };
}

/** Marching squares on a binary grid (1 inside), returning closed loops in grid coordinates (cell corners). */
function trace(mask: Uint8Array, width: number, height: number): Point[][] {
  const at = (i: number, j: number) => (i >= 0 && j >= 0 && i < width && j < height ? mask[j * width + i] : 0);
  // Edges between an inside and an outside cell, as directed segments with the inside on the left.
  const next = new Map<string, Point>();
  const key = (p: Point) => `${p[0]},${p[1]}`;
  for (let j = -1; j <= height; j++) {
    for (let i = -1; i <= width; i++) {
      if (!at(i, j)) continue;
      if (!at(i, j - 1)) next.set(key([i, j]), [i + 1, j]);
      if (!at(i + 1, j)) next.set(key([i + 1, j]), [i + 1, j + 1]);
      if (!at(i, j + 1)) next.set(key([i + 1, j + 1]), [i, j + 1]);
      if (!at(i - 1, j)) next.set(key([i, j + 1]), [i, j]);
    }
  }
  const loops: Point[][] = [];
  while (next.size) {
    const [startKey, first] = next.entries().next().value as [string, Point];
    const start = startKey.split(',').map(Number) as Point;
    const loop: Point[] = [start];
    next.delete(startKey);
    let point = first;
    while (key(point) !== startKey) {
      loop.push(point);
      const k = key(point);
      const step = next.get(k);
      if (!step) break;
      next.delete(k);
      point = step;
    }
    if (loop.length >= 4) loops.push(loop);
  }
  return loops;
}

function simplify(points: Point[], tolerance: number): Point[] {
  if (points.length < 3) return points;
  const [a, b] = [points[0], points[points.length - 1]];
  let index = 0;
  let worst = 0;
  for (let k = 1; k < points.length - 1; k++) {
    const p = points[k];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const length = Math.hypot(dx, dy) || 1;
    const distance = Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / length;
    if (distance > worst) { worst = distance; index = k; }
  }
  if (worst <= tolerance) return [a, b];
  return [...simplify(points.slice(0, index + 1), tolerance).slice(0, -1), ...simplify(points.slice(index), tolerance)];
}

/** A closed loop simplified in two halves, so its start point is kept. */
function simplifyLoop(loop: Point[], tolerance: number): Point[] {
  const half = Math.floor(loop.length / 2);
  return [...simplify(loop.slice(0, half + 1), tolerance).slice(0, -1), ...simplify([...loop.slice(half), loop[0]], tolerance).slice(0, -1)];
}

const round = (value: number) => Math.round(value * 100) / 100;

function main() {
  const check = process.argv.includes('--check');
  const raw = readFileSync(LABELS_FILE);
  const sha = createHash('sha256').update(raw).digest('hex');
  if (sha !== PINNED_SHA256) throw new Error(`${LABELS_FILE} SHA-256 ${sha} differs from the pinned ${PINNED_SHA256}.`);
  const names = new Map<string, string>();
  for (const line of readFileSync(NAMES_FILE, 'utf8').trim().split(/\r?\n/).slice(1)) {
    const [label, name, , abbreviation] = line.split(',');
    names.set(abbreviation.trim(), `${label.trim()}|${name.trim()}`);
  }
  const labelOf = (abbreviation: string) => Number(names.get(abbreviation)?.split('|')[0]);
  const nameOf = (abbreviation: string) => (abbreviation === 'HYP' ? 'hypothalamus (all atlas nuclei)' : names.get(`L_${abbreviation}`)?.split('|')[1] ?? abbreviation);
  const { dims, scale, offset, label } = readNifti(gunzipSync(raw));
  const [nx, ny, nz] = dims;
  const mm = (axis: number, index: number) => offset[axis] + scale[axis] * index;

  // One pass over the grid builds every structure's two projected silhouettes,
  // and those of the whole hypothalamus (slot 0).
  const wanted = [
    { abbreviation: 'HYP', kind: 'region' as const },
    ...NUCLEI.map((abbreviation) => ({ abbreviation, kind: 'nucleus' as const })),
    ...LANDMARKS.map((abbreviation) => ({ abbreviation, kind: 'landmark' as const })),
  ];
  const idsOf = (abbreviation: string) => {
    const ids = [labelOf(`L_${abbreviation}`), labelOf(`R_${abbreviation}`)].filter(Number.isFinite);
    if (!ids.length) throw new Error(`No label for ${abbreviation}.`);
    return ids;
  };
  const slotOf = new Map<number, number>();
  wanted.forEach(({ abbreviation }, slot) => { if (slot > 0) for (const id of idsOf(abbreviation)) slotOf.set(id, slot); });
  const inHypothalamus = new Set(HYPOTHALAMUS.flatMap(idsOf));
  const coronal = wanted.map(() => new Uint8Array(nx * nz));
  const sagittal = wanted.map(() => new Uint8Array(ny * nz));
  const mark = (slot: number, i: number, j: number, k: number) => { coronal[slot][k * nx + i] = 1; sagittal[slot][k * ny + j] = 1; };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const value = label(i, j, k);
    if (!value) continue;
    if (inHypothalamus.has(value)) mark(0, i, j, k);
    const slot = slotOf.get(value);
    if (slot !== undefined) mark(slot, i, j, k);
  }
  // Grid corner (i, k) sits at voxel-centre coordinate i - 0.5.
  const toMm = (axis: number) => (point: Point): Point => [mm(axis, point[0] - 0.5), mm(2, point[1] - 0.5)];
  const loops = (mask: Uint8Array, width: number, axis: number) =>
    trace(mask, width, nz)
      .map((loop) => smooth(simplifyLoop(loop.map(toMm(axis)), TOLERANCE_MM), 2).map(([a, b]): Point => [round(a), round(b)]))
      .filter((loop) => loop.length >= 3);
  const structure = ({ abbreviation, kind }: (typeof wanted)[number], slot: number) => ({
    abbreviation, name: nameOf(abbreviation), kind,
    coronal: loops(coronal[slot], nx, 0), sagittal: loops(sagittal[slot], ny, 1),
  });

  const output = {
    source: {
      citation: 'Neudorfer C, Germann J, Elias GJB, et al. A high-resolution in vivo magnetic resonance imaging atlas of the human hypothalamic region. Sci Data. 2020;7:305.',
      doi: '10.1038/s41597-020-00644-6',
      record: 'https://zenodo.org/records/3942115',
      file: 'MNI152b_atlas_labels_0.5mm.nii.gz',
      sha256: PINNED_SHA256,
      license: 'CC BY 4.0',
      space: 'MNI152 2009b',
      derivation: 'Projected silhouettes (coronal: collapsed y; sagittal: collapsed x, both hemispheres) of the whole hypothalamus (HYP), eight nuclei and two landmarks, traced at 0.5 mm, simplified at 0.35 mm and smoothed (two Chaikin rounds), by scripts/build_allen_mni_outlines.mts.',
    },
    structures: wanted.map(structure),
  };
  const text = `${JSON.stringify(output)}\n`;
  if (check) {
    if (readFileSync(OUT, 'utf8') !== text) { console.error(`${OUT} is out of date; rebuild it.`); process.exit(1); }
    console.log(`${OUT} matches the atlas.`);
    return;
  }
  writeFileSync(OUT, text);
  console.log(`Wrote ${OUT}: ${output.structures.length} structures, ${(text.length / 1024).toFixed(1)} KB.`);
}

main();
