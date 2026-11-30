// Client for the interactive HYPOMAP Visium section maps (published by
// scripts/build_visium_maps.mts and the R2 uploader under visium/<tag>/, with
// the tag and manifest pinned in visium-maps-release.json; format in
// visiumMapFormat.ts).
//
// The single place the maps become values: transport, gzip, SHA-256
// verification (the manifest against the pin, the hash table and the decoded
// geometry against the manifest, a decoded shard against the table), decoding
// and the per-spot value. Hashes cover decoded bytes, so a host that serves a
// .gz file with Content-Encoding: gzip (the browser then hands over decoded
// bytes) verifies the same way. Views never read the wire. The geometry and each shard are fetched
// once per session; a failed load is forgotten so a retry fetches again.

import release from '../../visium-maps-release.json';
import { BUNDLE_BASE } from '../data/bundleBase';
import {
  decodeGene, decodeGeometry, decodeShard, GEOMETRY_FILE, type GeneCounts, MANIFEST_FILE, type MapGeometry, SHARD_COUNT,
  SHARD_HASHES_FILE, shardFile, shardOf, spotValue,
} from './visiumMapFormat';

/** Whether this build offers interactive maps: the flag, and a pinned release to read. */
export const visiumMapsEnabled = (): boolean =>
  import.meta.env.VITE_VISIUM_MAPS === '1' && /^[a-f0-9]{64}$/.test(release.manifestSha256);

interface Manifest {
  schemaVersion: number;
  tag: string;
  genes: number;
  spots: number;
  regions: string[];
  shards: { count: number; written: number };
  files: Array<{ path: string; bytes: number; sha256: string; rawSha256?: string }>;
  credit: string;
  license: string;
  licenseUrl: string;
}

export interface GeneMap {
  geometry: MapGeometry;
  counts: GeneCounts;
  /** The authors' value per spot, in geometry order (0 where the gene has no count). */
  values: Float32Array;
  credit: { text: string; license: string; licenseUrl: string };
}

/** Fetches one file of the pinned release as the bytes served; rejects on a transport failure. */
export type MapTransport = (file: string) => Promise<Uint8Array<ArrayBuffer>>;

const fetchTransport: MapTransport = async (file) => {
  const response = await fetch(`${BUNDLE_BASE}/visium/${release.tag}/${file}`);
  if (!response.ok) throw new Error(`Visium map file returned HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
};

let transport = fetchTransport;
let pinnedManifest = release.manifestSha256;
const cache = new Map<string, Promise<unknown>>();
/** Each gene's map once it has loaded (null: the maps hold no such gene), for a view's first frame. */
const settledMaps = new Map<string, GeneMap | null>();

/** Test-only: install a transport and a pinned manifest hash, or restore fetch and the release pin. */
export function _setMapTransport(next: MapTransport | null, manifestSha256?: string): void {
  transport = next ?? fetchTransport;
  pinnedManifest = manifestSha256 ?? release.manifestSha256;
  cache.clear();
  settledMaps.clear();
}

/** A gene's map if it has already loaded, null if the maps are known to lack it, undefined if not yet known. */
export function peekGeneMap(gene: string): GeneMap | null | undefined {
  return settledMaps.get(gene);
}

function remember<T>(key: string, load: () => Promise<T>): Promise<T> {
  const cached = cache.get(key) as Promise<T> | undefined;
  if (cached) return cached;
  const pending = load();
  cache.set(key, pending);
  pending.catch(() => { if (cache.get(key) === pending) cache.delete(key); });
  return pending;
}

const hex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const sha256 = async (bytes: Uint8Array<ArrayBuffer>): Promise<string> => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));

async function verified(file: string, expected: string): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = await transport(file);
  if (await sha256(bytes) !== expected) throw new Error('Visium map file checksum mismatch');
  return bytes;
}

/** A gzip file's decoded bytes, whether the host sent the gzip bytes or already-decoded ones. */
async function decoded(file: string, expected: string): Promise<Uint8Array<ArrayBuffer>> {
  let bytes = await transport(file);
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = (new Response(bytes).body as ReadableStream<Uint8Array<ArrayBuffer>>).pipeThrough(new DecompressionStream('gzip'));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  if (await sha256(bytes) !== expected) throw new Error('Visium map file checksum mismatch');
  return bytes;
}

const manifest = () => remember('manifest', async (): Promise<Manifest> => {
  const parsed = JSON.parse(new TextDecoder().decode(await verified(MANIFEST_FILE, pinnedManifest))) as Manifest;
  if (parsed.schemaVersion !== 1 || parsed.tag !== release.tag || parsed.shards?.count !== SHARD_COUNT) {
    throw new Error('Visium maps manifest names another release');
  }
  return parsed;
});

const fileHash = (m: Manifest, file: string, key: 'sha256' | 'rawSha256'): string => {
  const hash = m.files.find((candidate) => candidate.path === file)?.[key];
  if (!hash) throw new Error(`Visium maps manifest lists no ${file}`);
  return hash;
};

const geometry = () => remember('geometry', async (): Promise<MapGeometry> => {
  const m = await manifest();
  const geo = decodeGeometry(await decoded(GEOMETRY_FILE, fileHash(m, GEOMETRY_FILE, 'rawSha256')));
  if (geo.x.length !== m.spots || geo.regions.join('\t') !== m.regions.join('\t')) throw new Error('Visium map geometry disagrees with its manifest');
  return geo;
});

const shardHashes = () => remember('hashes', async (): Promise<Uint8Array> => {
  const m = await manifest();
  const bytes = await verified(SHARD_HASHES_FILE, fileHash(m, SHARD_HASHES_FILE, 'sha256'));
  if (bytes.length !== SHARD_COUNT * 32) throw new Error('Visium shard hash table has the wrong length');
  return bytes;
});

const shard = (number: number) => remember(`shard:${number}`, async (): Promise<Map<string, Uint8Array>> => {
  const hash = (await shardHashes()).subarray(number * 32, number * 32 + 32);
  if (hash.every((byte) => byte === 0)) return new Map();
  return decodeShard(await decoded(shardFile(number), hex(hash)));
});

/** A gene's per-spot counts and values, or null when the maps hold no such gene. */
export async function loadGeneMap(gene: string): Promise<GeneMap | null> {
  const known = settledMaps.get(gene);
  if (known !== undefined) return known;
  const [m, geo, genes] = await Promise.all([manifest(), geometry(), shard(shardOf(gene))]);
  const payload = genes.get(gene);
  if (!payload) { settledMaps.set(gene, null); return null; }
  const counts = decodeGene(payload, geo.x.length);
  const values = new Float32Array(geo.x.length);
  for (let k = 0; k < counts.index.length; k++) {
    const spot = counts.index[k];
    values[spot] = spotValue(counts.count[k], geo.library[spot]);
  }
  const map = { geometry: geo, counts, values, credit: { text: m.credit, license: m.license, licenseUrl: m.licenseUrl } };
  settledMaps.set(gene, map);
  return map;
}
