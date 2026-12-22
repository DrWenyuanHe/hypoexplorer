/**
 * Place the region labels of the curated HYPOMAP Visium section images from the
 * published spot geometry of the interactive maps (visium/<tag>/geometry.bin.gz,
 * pinned by visium-maps-release.json), and pin them beside the images.
 *
 *   tsx scripts/place_visium_region_labels.mts [--from <geometry.bin.gz>] [--record]
 *
 *   --from <file>  read the geometry from disk instead of the data origin
 *                  (DATA_ORIGIN, default https://data.hypoexplorer.com)
 *   --record       write data/expression/visium/sections/region-anchors.tsv and pin
 *                  it in source-manifest.json; without it, any change is refused
 *
 * The geometry is checked against the release's manifest (its SHA-256 pinned in
 * visium-maps-release.json) before use. Its positions share the section images'
 * frames (render_visium_sections.R and export_visium_spots.R crop and scale each
 * section alike), so an anchor drawn over a regions image sits on its region.
 *
 * Every regional cluster except Unassigned that holds at least MIN_SPOTS spots of
 * a section gets up to ANCHORS candidate points there, best first. The page takes
 * the regions in the table's order (the main nuclei first, then the other
 * clusters, each group largest first) and labels each over one of its candidates,
 * moved about it to where the region's own colour fills the most of the label;
 * a region with no such place is left to the colour key (placeLabels in
 * src/search/visiumSectionIndex.ts).
 *
 * A candidate is one of the region's own spots (so the label always sits on its
 * colour): those at least DEPTH px from any other cluster's spot first, nearest
 * the region's median position first; in a region too thin for that, the
 * deepest spots. Later candidates are kept SPREAD px from earlier ones, so a
 * collision has somewhere else to go.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import release from '../visium-maps-release.json';
import { decodeGeometry, GEOMETRY_FILE, MANIFEST_FILE, type MapGeometry, POSITION_SCALE } from '../src/search/visiumMapFormat';

const ROOT = path.resolve(import.meta.dirname, '..');
const SOURCE = path.join(ROOT, 'data/expression/visium');
const OUT_FILE = 'region-anchors.tsv';
const SCRIPT = 'scripts/place_visium_region_labels.mts';
/** Fewer spots than this on a section are fragments, not a region of it: left unlabelled there. */
const MIN_SPOTS = 20;
const ANCHORS = 6;
/** Image px: deep enough that a label centred here sits on its own colour at the tile's sizes. */
const DEPTH = 24;
const SPREAD = 48;
const UNASSIGNED = 'Unassigned';
/** The nuclei the section images labelled first (render_visium_sections.R), placed before the other clusters. */
const NUCLEI = ['MPOA', 'SCN', 'SON', 'PVN', 'ARC', 'ME', 'VMH', 'DMH', 'TMN', 'MAM'];

const sha256 = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');

interface Anchor { section: number; region: string; spots: number; rank: number; x: number; y: number }

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Every section's anchors, in placement order. */
export function regionAnchors(geometry: MapGeometry): Anchor[] {
  const anchors: Anchor[] = [];
  let first = 0;
  for (const frame of geometry.sections) {
    const xs: number[] = [];
    const ys: number[] = [];
    const codes: number[] = [];
    for (let at = first; at < first + frame.spots; at++) {
      xs.push(geometry.x[at] / POSITION_SCALE);
      ys.push(geometry.y[at] / POSITION_SCALE);
      codes.push(geometry.region[at]);
    }
    first += frame.spots;
    // A grid of DEPTH-px cells, so "any other cluster's spot within DEPTH" reads a 3 x 3 block.
    const cell = (v: number) => Math.floor(v / DEPTH);
    const grid = new Map<string, number[]>();
    xs.forEach((x, at) => {
      const key = `${cell(x)},${cell(ys[at])}`;
      const list = grid.get(key);
      if (list) list.push(at); else grid.set(key, [at]);
    });
    /** Distance to the nearest spot of another cluster, capped at DEPTH. */
    const depth = (at: number): number => {
      let best = DEPTH;
      const cx = cell(xs[at]);
      const cy = cell(ys[at]);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const other of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (codes[other] === codes[at]) continue;
          best = Math.min(best, Math.hypot(xs[other] - xs[at], ys[other] - ys[at]));
        }
      }
      return best;
    };
    const regions: Array<{ region: string; own: number[] }> = [];
    geometry.regions.forEach((region, code) => {
      if (region === UNASSIGNED) return;
      const own = codes.flatMap((c, at) => (c === code ? [at] : []));
      if (own.length >= MIN_SPOTS) regions.push({ region, own });
    });
    const nucleus = (region: string) => NUCLEI.includes(region) ? 0 : 1;
    regions.sort((a, b) => nucleus(a.region) - nucleus(b.region) || b.own.length - a.own.length || (a.region < b.region ? -1 : 1));
    for (const { region, own } of regions) {
      const mx = median(own.map((at) => xs[at]));
      const my = median(own.map((at) => ys[at]));
      const ranked = own.map((at) => ({ at, depth: depth(at), centre: Math.hypot(xs[at] - mx, ys[at] - my) }))
        .sort((a, b) => b.depth - a.depth || a.centre - b.centre || a.at - b.at);
      const chosen: Array<{ x: number; y: number }> = [];
      for (const { at } of ranked) {
        const x = Math.min(frame.width, Math.max(1, Math.round(xs[at])));
        const y = Math.min(frame.height, Math.max(1, Math.round(ys[at])));
        if (chosen.some((point) => Math.hypot(point.x - x, point.y - y) < SPREAD)) continue;
        chosen.push({ x, y });
        anchors.push({ section: frame.section, region, spots: own.length, rank: chosen.length, x, y });
        if (chosen.length === ANCHORS) break;
      }
    }
  }
  return anchors;
}

async function readGeometry(from: string | null): Promise<{ geometry: MapGeometry; rawSha256: string }> {
  const origin = (process.env.DATA_ORIGIN ?? 'https://data.hypoexplorer.com').replace(/\/+$/, '');
  const get = async (file: string): Promise<Buffer> => {
    const response = await fetch(`${origin}/visium/${release.tag}/${file}`, { signal: AbortSignal.timeout(120_000) });
    assert.ok(response.ok, `${file} download failed (${response.status})`);
    return Buffer.from(await response.arrayBuffer());
  };
  const manifestBytes = await get(MANIFEST_FILE);
  assert.equal(sha256(manifestBytes), release.manifestSha256, 'The Visium maps manifest differs from visium-maps-release.json');
  const manifest = JSON.parse(manifestBytes.toString('utf8')) as { files: Array<{ path: string; rawSha256?: string }> };
  const pinned = manifest.files.find((file) => file.path === GEOMETRY_FILE)?.rawSha256;
  assert.ok(pinned, 'The Visium maps manifest lists no geometry');
  const raw = gunzipSync(from ? await readFile(from) : await get(GEOMETRY_FILE));
  assert.equal(sha256(raw), pinned, 'The geometry differs from the Visium maps manifest');
  return { geometry: decodeGeometry(raw), rawSha256: pinned };
}

async function main(): Promise<void> {
  const record = process.argv.includes('--record');
  const fromIndex = process.argv.indexOf('--from');
  const from = fromIndex > 0 ? process.argv[fromIndex + 1] : null;
  const { geometry, rawSha256 } = await readGeometry(from);
  const anchors = regionAnchors(geometry);
  const text = `${['section\tregion\tspots\trank\tx\ty', ...anchors.map((a) => `${a.section}\t${a.region}\t${a.spots}\t${a.rank}\t${a.x}\t${a.y}`)].join('\n')}\n`;
  const manifestPath = path.join(SOURCE, 'source-manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const script = sha256((await readFile(path.join(ROOT, SCRIPT), 'utf8')).replace(/\r\n/g, '\n'));
  const pin = { placer: { script: SCRIPT, sha256: script }, geometry: { tag: release.tag, rawSha256 }, bytes: Buffer.byteLength(text), sha256: sha256(text) };
  const regions = new Set(anchors.map((a) => `${a.section}/${a.region}`)).size;
  if (record) {
    await writeFile(path.join(SOURCE, 'sections', OUT_FILE), text, 'utf8');
    manifest.sectionLabels = pin;
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(`Recorded ${anchors.length} anchors for ${regions} section regions in sections/${OUT_FILE}.`);
    return;
  }
  assert.deepEqual(manifest.sectionLabels, pin, `sections/${OUT_FILE} would change; use --record deliberately`);
  console.log(`sections/${OUT_FILE} is current: ${anchors.length} anchors for ${regions} section regions.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) await main();
