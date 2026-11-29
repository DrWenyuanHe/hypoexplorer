// The wire format of the interactive HYPOMAP Visium section maps: written by
// scripts/build_visium_maps.mts, published on the data origin under
// visium/<tag>/ (src/data/dataOriginLayout.ts) and read by visiumMaps.ts.
// Pure and DOM-free, so the builder and the browser share one encoder/decoder
// contract and the tests can round-trip it.
//
// Lossless: the browser draws the authors' per-spot value
// log1p(count / spot library × 10^4) from the stored integers.
//
//   geometry.bin.gz  gzip of: 'HXVG', u8 version, u8 sections, u8 regions, u8 0;
//                    each region key (u8 length + ASCII); each section's u16 width,
//                    u16 height, u32 spots and u16 disc radius × 100 (px); then,
//                    for every spot in geometry order (Section 1–9, array row,
//                    array column), column by column: u16 x and u16 y in quarter
//                    pixels of the section images' frame, u8 region code, u32
//                    library. All little-endian.
//   genes-NNNN.bin.gz
//                    gzip of: 'HXVS', u8 version, u8 0, u16 genes; per gene, by
//                    symbol: u8 length + ASCII symbol, u32 payload bytes, payload.
//                    Payload: varint nonzero spots, then per nonzero spot a varint
//                    gap (spot index − previous index − 1, from −1) and a varint
//                    count. A spot not listed has zero counts.
//   shard-hashes.bin SHA-256 of each shard's decoded (gunzipped) bytes, 32 bytes
//                    per shard in shard order; all zeros for a shard that holds
//                    no gene. Decoded, not stored, bytes, so a host that serves
//                    the files with Content-Encoding: gzip (the Vite dev server)
//                    still verifies, and the hashes do not depend on the zlib
//                    build. The manifest likewise lists the geometry's rawSha256.
//
// A gene's shard is FNV-1a (32-bit) of its symbol modulo SHARD_COUNT.

import { fnv1a } from '../data/queryWire';

export const MAP_FORMAT_VERSION = 1;
export const SHARD_COUNT = 8192;
export const SHARD_DIGITS = 4;
export const GEOMETRY_FILE = 'geometry.bin.gz';
export const SHARD_HASHES_FILE = 'shard-hashes.bin';
export const MANIFEST_FILE = 'manifest.json';
export const MAP_FIXED_FILES = [MANIFEST_FILE, GEOMETRY_FILE, SHARD_HASHES_FILE] as const;
export const SHARD_PREFIX = 'genes-';
export const SHARD_SUFFIX = '.bin.gz';
/** Positions are stored in quarter pixels. */
export const POSITION_SCALE = 4;

const GEOMETRY_MAGIC = 'HXVG';
const SHARD_MAGIC = 'HXVS';
const SYMBOL = /^[A-Za-z0-9._-]{1,64}$/;

export const shardOf = (symbol: string): number => fnv1a(symbol) % SHARD_COUNT;
export const shardFile = (shard: number): string => `${SHARD_PREFIX}${String(shard).padStart(SHARD_DIGITS, '0')}${SHARD_SUFFIX}`;

export interface MapSection {
  section: number;
  width: number;
  height: number;
  spots: number;
  /** Disc radius in image pixels. */
  radius: number;
}

export interface MapGeometry {
  regions: string[];
  sections: MapSection[];
  /** Per spot, in geometry order. Positions in quarter pixels of the section's frame. */
  x: Uint16Array;
  y: Uint16Array;
  region: Uint8Array;
  library: Uint32Array;
}

/** One gene's nonzero spots: geometry indices, ascending, and their counts. */
export interface GeneCounts {
  index: Uint32Array;
  count: Uint32Array;
}

function corrupt(what: string): never {
  throw new Error(`Visium map ${what} is malformed.`);
}

class Reader {
  private at = 0;
  private readonly view: DataView;
  constructor(private readonly bytes: Uint8Array, private readonly what: string) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  private need(n: number): number {
    if (this.at + n > this.bytes.length) corrupt(this.what);
    const start = this.at;
    this.at += n;
    return start;
  }
  u8(): number { return this.view.getUint8(this.need(1)); }
  u16(): number { return this.view.getUint16(this.need(2), true); }
  u32(): number { return this.view.getUint32(this.need(4), true); }
  ascii(n: number): string { const start = this.need(n); return String.fromCharCode(...this.bytes.subarray(start, start + n)); }
  slice(n: number): Uint8Array { const start = this.need(n); return this.bytes.subarray(start, start + n); }
  /** A little-endian typed column of n values, copied so it is aligned. */
  column<T extends Uint16Array | Uint32Array>(n: number, Type: new (n: number) => T): T {
    const width = Type === (Uint16Array as unknown) ? 2 : 4;
    const start = this.need(n * width);
    const out = new Type(n);
    for (let k = 0; k < n; k++) out[k] = width === 2 ? this.view.getUint16(start + 2 * k, true) : this.view.getUint32(start + 4 * k, true);
    return out;
  }
  done(): boolean { return this.at === this.bytes.length; }
}

/** Decodes the raw (gunzipped) geometry, refusing any inconsistency. */
export function decodeGeometry(raw: Uint8Array): MapGeometry {
  const r = new Reader(raw, 'geometry');
  if (r.ascii(4) !== GEOMETRY_MAGIC || r.u8() !== MAP_FORMAT_VERSION) corrupt('geometry');
  const sectionCount = r.u8();
  const regionCount = r.u8();
  r.u8();
  if (!sectionCount || !regionCount) corrupt('geometry');
  const regions: string[] = [];
  for (let k = 0; k < regionCount; k++) {
    const key = r.ascii(r.u8());
    if (!key || regions.includes(key)) corrupt('geometry');
    regions.push(key);
  }
  const sections: MapSection[] = [];
  for (let k = 0; k < sectionCount; k++) {
    const section = { section: k + 1, width: r.u16(), height: r.u16(), spots: r.u32(), radius: r.u16() / 100 };
    if (!section.width || !section.height || !section.spots || !section.radius) corrupt('geometry');
    sections.push(section);
  }
  const total = sections.reduce((sum, s) => sum + s.spots, 0);
  const x = r.column(total, Uint16Array);
  const y = r.column(total, Uint16Array);
  const region = r.slice(total).slice();
  const library = r.column(total, Uint32Array);
  if (!r.done()) corrupt('geometry');
  let at = 0;
  for (const s of sections) {
    for (let k = at; k < at + s.spots; k++) {
      if (x[k] > s.width * POSITION_SCALE || y[k] > s.height * POSITION_SCALE || region[k] >= regionCount || !library[k]) corrupt('geometry');
    }
    at += s.spots;
  }
  return { regions, sections, x, y, region, library };
}

function varint(bytes: Uint8Array, state: { at: number }, what: string): number {
  let value = 0;
  let shift = 0;
  for (;;) {
    if (state.at >= bytes.length || shift > 28) corrupt(what);
    const byte = bytes[state.at++];
    value += (byte & 0x7f) * 2 ** shift;
    if (!(byte & 0x80)) return value;
    shift += 7;
  }
}

/** Decodes one gene's payload against a geometry of `spots` spots. */
export function decodeGene(payload: Uint8Array, spots: number): GeneCounts {
  const state = { at: 0 };
  const n = varint(payload, state, 'gene');
  if (n > spots) corrupt('gene');
  const index = new Uint32Array(n);
  const count = new Uint32Array(n);
  let previous = -1;
  for (let k = 0; k < n; k++) {
    previous += varint(payload, state, 'gene') + 1;
    const c = varint(payload, state, 'gene');
    if (previous >= spots || !c) corrupt('gene');
    index[k] = previous;
    count[k] = c;
  }
  if (state.at !== payload.length) corrupt('gene');
  return { index, count };
}

/** The raw (gunzipped) shard's genes, as symbol → payload, refusing any inconsistency. */
export function decodeShard(raw: Uint8Array): Map<string, Uint8Array> {
  const r = new Reader(raw, 'shard');
  if (r.ascii(4) !== SHARD_MAGIC || r.u8() !== MAP_FORMAT_VERSION) corrupt('shard');
  r.u8();
  const genes = new Map<string, Uint8Array>();
  const n = r.u16();
  let previous = '';
  for (let k = 0; k < n; k++) {
    const symbol = r.ascii(r.u8());
    if (!SYMBOL.test(symbol) || symbol <= previous) corrupt('shard');
    previous = symbol;
    genes.set(symbol, r.slice(r.u32()));
  }
  if (!r.done() || !n) corrupt('shard');
  return genes;
}

// ── Encoding (the builder and the tests) ──────────────────────────────────

class Writer {
  private chunks: Uint8Array[] = [];
  private buffer = new Uint8Array(1 << 16);
  private at = 0;
  private room(n: number): void {
    if (this.at + n <= this.buffer.length) return;
    this.chunks.push(this.buffer.subarray(0, this.at));
    this.buffer = new Uint8Array(Math.max(1 << 16, n));
    this.at = 0;
  }
  u8(v: number): void { this.room(1); this.buffer[this.at++] = v; }
  u16(v: number): void { this.room(2); this.buffer[this.at++] = v & 0xff; this.buffer[this.at++] = (v >>> 8) & 0xff; }
  u32(v: number): void { this.room(4); for (let k = 0; k < 4; k++) this.buffer[this.at++] = (v >>> (8 * k)) & 0xff; }
  ascii(s: string): void { for (let k = 0; k < s.length; k++) this.u8(s.charCodeAt(k)); }
  bytes(b: Uint8Array): void { this.room(b.length); this.buffer.set(b, this.at); this.at += b.length; }
  varint(v: number): void {
    if (!Number.isInteger(v) || v < 0 || v >= 2 ** 35) throw new Error(`varint out of range: ${v}`);
    while (v >= 0x80) { this.u8((v % 0x80) | 0x80); v = Math.floor(v / 0x80); }
    this.u8(v);
  }
  finish(): Uint8Array {
    this.chunks.push(this.buffer.subarray(0, this.at));
    const total = this.chunks.reduce((sum, c) => sum + c.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of this.chunks) { out.set(c, at); at += c.length; }
    this.chunks = [];
    return out;
  }
}

const checkU = (v: number, max: number, what: string) => {
  if (!Number.isInteger(v) || v < 0 || v > max) throw new Error(`${what} out of range: ${v}`);
};

export function encodeGeometry(geometry: MapGeometry): Uint8Array {
  const w = new Writer();
  const { regions, sections } = geometry;
  checkU(sections.length, 255, 'section count');
  checkU(regions.length, 255, 'region count');
  w.ascii(GEOMETRY_MAGIC);
  w.u8(MAP_FORMAT_VERSION); w.u8(sections.length); w.u8(regions.length); w.u8(0);
  for (const key of regions) {
    if (!/^[\x20-\x7e]{1,255}$/.test(key)) throw new Error(`region key ${key}`);
    w.u8(key.length); w.ascii(key);
  }
  for (const s of sections) {
    checkU(s.width, 0xffff, 'width'); checkU(s.height, 0xffff, 'height'); checkU(s.spots, 0xffffffff, 'spots');
    const radius = Math.round(s.radius * 100);
    checkU(radius, 0xffff, 'radius');
    w.u16(s.width); w.u16(s.height); w.u32(s.spots); w.u16(radius);
  }
  const total = geometry.x.length;
  if (geometry.y.length !== total || geometry.region.length !== total || geometry.library.length !== total
    || sections.reduce((sum, s) => sum + s.spots, 0) !== total) throw new Error('geometry columns disagree');
  for (const v of geometry.x) w.u16(v);
  for (const v of geometry.y) w.u16(v);
  w.bytes(geometry.region);
  for (const v of geometry.library) w.u32(v);
  return w.finish();
}

export function encodeGene(counts: GeneCounts): Uint8Array {
  const w = new Writer();
  w.varint(counts.index.length);
  let previous = -1;
  for (let k = 0; k < counts.index.length; k++) {
    const index = counts.index[k];
    if (index <= previous || !counts.count[k]) throw new Error('gene counts must be ascending and nonzero');
    w.varint(index - previous - 1);
    w.varint(counts.count[k]);
    previous = index;
  }
  return w.finish();
}

/** One shard: genes sorted by symbol. */
export function encodeShard(genes: Map<string, Uint8Array>): Uint8Array {
  const symbols = [...genes.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  checkU(symbols.length, 0xffff, 'genes per shard');
  if (!symbols.length) throw new Error('empty shard');
  const w = new Writer();
  w.ascii(SHARD_MAGIC); w.u8(MAP_FORMAT_VERSION); w.u8(0); w.u16(symbols.length);
  for (const symbol of symbols) {
    if (!SYMBOL.test(symbol)) throw new Error(`symbol ${symbol}`);
    const payload = genes.get(symbol) as Uint8Array;
    w.u8(symbol.length); w.ascii(symbol); w.u32(payload.length); w.bytes(payload);
  }
  return w.finish();
}

/** The authors' per-spot value. */
export const spotValue = (count: number, library: number): number => Math.log1p((count / library) * 1e4);
