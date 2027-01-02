import { type GeneLink, geneLinks, loadOlderNames, type PairedSpecies, readAs } from '../../data/genePairs';
import { atlasUrl } from '../atlasUrl';
import { AtlasReadError } from './atlasFailure';
import { type CellAtlasMiss, isPinnedRelease } from './model';

/**
 * The verified reader of one pinned single-cell atlas release, shared by the mouse,
 * human and macaque clients (adapted from src/search/hypomap/atlas.ts).
 *
 * A release is a manifest (pinned by its SHA-256), gzip JSON files the manifest lists
 * with their own SHA-256, a search index and gene shards `genes-NNNN.json.gz`. The
 * reader resolves `<tree>/<tag>/<file>` through atlasUrl, verifies the manifest
 * against the pin and a gzip-encoded file against the manifest (a host that applied
 * Content-Encoding hands fetch the decoded bytes, which the installer verified before
 * publishing), decodes it and keeps one value per file. A failed read is forgotten,
 * so Retry fetches again. Nothing is read while the pin names no built release.
 */

/** Fetches one file of the pinned release as the bytes served; rejects on a transport failure. */
export type ReleaseTransport = (file: string) => Promise<Uint8Array<ArrayBuffer>>;
/** What a release pin (hypomap-release.json and its siblings) carries that the reader reads. */
export interface ReleasePin { tag: string; manifestSha256: string }
export interface ReleaseManifest {
  schema_version: number;
  gene_count: number;
  shard_size: number;
  files: { path: string; bytes?: number; sha256: string }[];
  /** Schema 3 names its atlas; the mouse schema-2 export does not. */
  atlas?: string;
}
export interface SearchIndex<G> {
  genes: G[];
  current_symbols: Record<string, number[]>;
  aliases: Record<string, number[]>;
  outside_export_candidates: Record<string, { canonical_symbol: string }[]>;
}

const MANIFEST = 'manifest.json';

/** One pending value per key; a rejection is forgotten so the next call tries again. */
export function remember<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  const cached = cache.get(key);
  if (cached) return cached;
  const pending = load();
  cache.set(key, pending);
  pending.catch(() => { if (cache.get(key) === pending) cache.delete(key); });
  return pending;
}

/** The key a symbol is looked up by: case and surrounding space ignored. */
export const symbolKey = (symbol: string) => symbol.trim().toLowerCase();

/**
 * The symbol an atlas stores the gene under, when the page's symbol reached it by another
 * name (the gene's counterpart in the other species, an older or newer symbol, an alias in
 * the search index); null for a case-only difference or a search by the gene's own feature id.
 */
export function storedSymbol(gene: { id: string; symbol: string }, symbol: string): string | null {
  const key = symbolKey(symbol);
  return key === symbolKey(gene.symbol) || key === symbolKey(gene.id) ? null : gene.symbol;
}

/** Own-property lookup, so a symbol such as "constructor" never reads the prototype. */
function own<T>(record: Record<string, T>, key: string): T | undefined {
  // biome-ignore lint/suspicious/noPrototypeBuiltins: Object.hasOwn requires ES2022; the app targets ES2020.
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

/** A gene of any export: its identifier first, then its symbol (the wire order every schema keeps). */
type IndexedGene = readonly [id: string, symbol: string, ...rest: unknown[]];

/**
 * A current symbol first, then the gene's other names in the atlas's species (`links`,
 * src/data/genePairs.ts), then an alias of the symbol, or else of the gene's other names; a
 * symbol that also names a feature outside the export is ambiguous. A symbol the lists pair, or know to have no counterpart, never
 * reaches an alias, which can lead to another gene: MGI lists TP63 as an alias of Tcp1, and
 * human TP63 is Trp63 in mice. Ambiguity candidates are deduplicated, and candidates that share
 * a symbol (human Y_RNA names 134 features) are each named with their identifier, which
 * the index also resolves, so a reader can search one of them.
 */
export function resolveSymbol<G extends IndexedGene>(
  index: SearchIndex<G>, symbol: string, links: readonly GeneLink[] | null = null,
): { state: 'found'; position: number; link?: GeneLink } | CellAtlasMiss {
  const at = (name: string) => own(index.current_symbols, symbolKey(name));
  const aliasOf = (name: string) => own(index.aliases, symbolKey(name)) ?? [];
  const exact = at(symbol);
  const linked = new Map<number, GeneLink>();
  if (!exact) {
    for (const link of links ?? []) {
      for (const position of readAs(link, name => at(name) !== undefined).flatMap(name => at(name) ?? [])) linked.set(position, link);
    }
  }
  let named = exact ?? [...linked.keys()];
  // Two features can share a gene's current name (Atp5po); the release's alias says which one an older name meant.
  const meant = named.length > 1 && !exact && new Set(linked.values()).size === 1 ? aliasOf(symbol) : undefined;
  if (meant?.length === 1 && linked.has(meant[0])) named = meant;
  const aliased = !named.length && !links?.every(link => link.counterpart);
  const outside = (aliased && own(index.outside_export_candidates, symbolKey(symbol))) || [];
  let matches = aliased ? aliasOf(symbol) : named;
  // The macaque atlas stores C19orf70 as MIC13 and lists only its current name, MICOS13, as an alias.
  if (!matches.length && !outside.length) matches = [...new Set(links?.flatMap(link => link.counterpart ? [] : link.names.flatMap(aliasOf)))];
  if (matches.length + outside.length > 1) {
    const inside = matches.map(i => ({ id: index.genes[i][0], symbol: index.genes[i][1] }));
    const symbols = [...inside.map(gene => gene.symbol), ...outside.map(gene => gene.canonical_symbol)];
    const shared = (name: string) => symbols.filter(other => other === name).length > 1;
    const candidates = [
      ...inside.map(gene => (shared(gene.symbol) ? `${gene.symbol} (${gene.id})` : gene.symbol)),
      ...outside.map(gene => gene.canonical_symbol),
    ];
    return { state: 'ambiguous', candidates: [...new Set(candidates)] };
  }
  if (!matches.length) return { state: 'missing' };
  const link = linked.get(matches[0]);
  return { state: 'found', position: matches[0], ...(link && { link }) };
}

/** resolveSymbol with the symbol's other names in the species whose symbols the release uses, read only when it is needed. */
export async function findGene<G extends IndexedGene>(index: SearchIndex<G>, symbol: string, species: PairedSpecies) {
  const held = own(index.current_symbols, symbolKey(symbol)) !== undefined;
  return resolveSymbol(index, symbol, held ? null : geneLinks(species, symbol, await loadOlderNames()));
}

export interface ReleaseReader {
  /** One verified, decoded file, shaped once by `parse` (each file is read in one place). */
  read<T, W = T>(file: string, parse?: (wire: W) => T): Promise<T>;
  /** The gene record at `position`, from its shard; its first field must be that position. */
  record<R extends readonly unknown[]>(position: number): Promise<R>;
  /** A per-release value cache (genes by symbol) that `reset` clears with the files. */
  cache<T>(): Map<string, Promise<T>>;
  /** Test-only: install a transport (an in-memory release), or restore fetch with null. */
  setTransport(next: ReleaseTransport | null): void;
  /** Test-only: forget every file and every cached value. */
  reset(): void;
}

async function sha256(bytes: Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

let asking: Promise<boolean> | null = null;
/**
 * Whether the host answers at all. The browser hides a refused read as if nothing had answered;
 * a no-cors request, whose answer the page cannot read, still tells the two apart. Reads that
 * fail together share one question.
 */
function hostAnswers(url: string): Promise<boolean> {
  asking ??= fetch(url, { method: 'HEAD', mode: 'no-cors' }).then(() => true, () => false).finally(() => { asking = null; });
  return asking;
}

async function fetchFile(url: string): Promise<Uint8Array<ArrayBuffer>> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch (error) {
    throw await hostAnswers(url) ? new AtlasReadError('refused', 'The data host refused the atlas file')
      : new AtlasReadError('silent', error instanceof Error ? error.message : 'The data host did not answer');
  }
  // A preview server answers an unknown path with the app's own page, not a 404.
  if ([403, 404].includes(response.status) || response.headers.get('content-type')?.includes('text/html')) {
    throw new AtlasReadError('absent', `Atlas file returned HTTP ${response.status}`);
  }
  if (!response.ok) throw new Error(`Atlas file returned HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** The reader of the release `pin` names under `tree`. The pin is read at each read, never copied. */
export function createReleaseReader({ tree, pin }: { tree: string; pin: ReleasePin }): ReleaseReader {
  const fetchTransport: ReleaseTransport = file => fetchFile(atlasUrl(`${tree}/${pin.tag}/${file}`));
  let transport = fetchTransport;
  const files = new Map<string, Promise<unknown>>();
  const caches = new Set<Map<string, Promise<unknown>>>();

  function read<T, W = T>(file: string, parse: (wire: W) => T = wire => wire as unknown as T): Promise<T> {
    return remember(files, file, async () => {
      if (!isPinnedRelease(pin)) throw new Error('No atlas release is pinned');
      const bytes = await transport(file);
      const gzip = bytes[0] === 0x1f && bytes[1] === 0x8b;
      // A host may supply Content-Encoding and expose decompressed bytes to fetch.
      // The installer verifies the original compressed bytes before publishing.
      if (file === MANIFEST || gzip) {
        const expected = file === MANIFEST ? pin.manifestSha256
          : (await read<ReleaseManifest>(MANIFEST)).files.find(entry => entry.path === file)?.sha256;
        if (await sha256(bytes) !== expected) throw new Error('Atlas file checksum mismatch');
      }
      const wire = gzip
        ? await new Response((new Response(bytes).body as ReadableStream<Uint8Array<ArrayBuffer>>).pipeThrough(new DecompressionStream('gzip'))).json()
        : JSON.parse(new TextDecoder().decode(bytes));
      return parse(wire as W);
    }) as Promise<T>;
  }

  async function record<R extends readonly unknown[]>(position: number): Promise<R> {
    const manifest = await read<ReleaseManifest>(MANIFEST);
    const shard = String(Math.floor(position / manifest.shard_size)).padStart(4, '0');
    const records = await read<R[]>(`genes-${shard}.json.gz`);
    const found = records[position % manifest.shard_size];
    if (found?.[0] !== position) throw new Error('Atlas gene identity mismatch');
    return found;
  }

  return {
    read,
    record,
    cache<T>() {
      const map = new Map<string, Promise<T>>();
      caches.add(map as Map<string, Promise<unknown>>);
      return map;
    },
    setTransport(next) { transport = next ?? fetchTransport; },
    reset() {
      files.clear();
      for (const map of caches) map.clear();
    },
  };
}
