import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { CellAtlasId } from '../search/singlecell/model';
import type { ReleaseTransport } from '../search/singlecell/releaseReader';

// A small schema-3 single-cell release in the layout scripts/hypomap/cell_atlas_wire.py
// writes (manifest, metadata, search index, gene shards), served to a release reader
// through its in-memory transport. The human and macaque client tests build on it.

type UnitPair = [positive: number[], logSum: number[]] | null;

export interface CellAtlasSpec {
  atlas: CellAtlasId;
  units: { id: string; label: string; group: string | null; [field: string]: unknown }[];
  groups: { key: string; code: string; name: string; parent: string | null; [field: string]: unknown }[];
  /** [unit][group]. */
  eligible: number[][];
  genes: [id: string, symbol: string, name: string][];
  /** Per gene position, per unit: [positives, log sums] by group, or null (the unit lacks the feature). Zeros by default. */
  records?: Record<number, UnitPair[]>;
  aliases?: Record<string, number[]>;
  extra?: Record<string, unknown>;
  shardSize?: number;
  cohort?: string;
  cellNoun?: 'cells' | 'nuclei';
  atlasCells?: number;
  level?: string;
  /** The manifest's schema (3 unless a test breaks it). */
  schemaVersion?: number;
  /** The manifest's atlas name (the spec's atlas unless a test breaks it). */
  manifestAtlas?: string;
  /** 'identity' serves decoded JSON, as a host that applied Content-Encoding would. */
  encoding?: 'gzip' | 'identity';
}

export type CellAtlasFiles = Record<string, Uint8Array<ArrayBuffer>>;

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const utf8 = (wire: unknown) => new Uint8Array(Buffer.from(JSON.stringify(wire)));
const gzip = (wire: unknown) => new Uint8Array(gzipSync(Buffer.from(JSON.stringify(wire))));

/** The release's files and the manifest SHA-256 to pin. */
export function cellAtlasFiles(spec: CellAtlasSpec): { files: CellAtlasFiles; manifestSha256: string } {
  const shardSize = spec.shardSize ?? 2;
  const zeros = () => spec.units.map((): UnitPair => [spec.groups.map(() => 0), spec.groups.map(() => 0)]);
  const current: Record<string, number[]> = {};
  spec.genes.forEach(([id, symbol], i) => {
    for (const key of new Set([symbol.toLowerCase(), id.toLowerCase()])) current[key] = [...(current[key] ?? []), i];
  });
  const wire: Record<string, unknown> = {
    'metadata.json.gz': {
      atlas: spec.atlas,
      cohort: spec.cohort ?? 'fixture cohort',
      cell_noun: spec.cellNoun ?? 'nuclei',
      atlas_cells: spec.atlasCells ?? spec.eligible.flat().reduce((sum, n) => sum + n, 0),
      level: spec.level ?? 'C4',
      units: spec.units,
      groups: spec.groups,
      eligible: spec.eligible,
      extra: spec.extra ?? {},
    },
    'search-index.json.gz': { genes: spec.genes, current_symbols: current, aliases: spec.aliases ?? {}, outside_export_candidates: {} },
  };
  for (let start = 0; start < spec.genes.length; start += shardSize) {
    wire[`genes-${String(start / shardSize).padStart(4, '0')}.json.gz`] = spec.genes.slice(start, start + shardSize)
      .map((_, offset) => [start + offset, spec.records?.[start + offset] ?? zeros()]);
  }
  const files: CellAtlasFiles = {};
  const entries: { path: string; bytes: number; sha256: string }[] = [];
  for (const [path, value] of Object.entries(wire)) {
    const stored = gzip(value);
    entries.push({ path, bytes: stored.length, sha256: sha256(stored) });
    files[path] = spec.encoding === 'identity' ? utf8(value) : stored;
  }
  const manifest = utf8({
    atlas: spec.manifestAtlas ?? spec.atlas, schema_version: spec.schemaVersion ?? 3, generated_at: '2026-12-11T00:00:00+00:00',
    gene_count: spec.genes.length, shard_size: shardSize, files: entries,
  });
  files['manifest.json'] = manifest;
  return { files, manifestSha256: sha256(manifest) };
}

/** Serves `files` by name, recording each request; `fail` names files whose next request fails once. */
export function cellMemoryTransport(files: CellAtlasFiles, fail: Set<string> = new Set()) {
  const requests: string[] = [];
  const transport: ReleaseTransport = async file => {
    requests.push(file);
    if (fail.delete(file)) throw new Error(`Transport failed for ${file}`);
    const bytes = files[file];
    if (!bytes) throw new Error('Atlas file returned HTTP 404');
    return bytes.slice();
  };
  return { transport, requests };
}
