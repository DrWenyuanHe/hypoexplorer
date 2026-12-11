/**
 * Which repository record backs each row of geo_replication/config/upstream_processing.tsv.
 *
 * The records are GEO family SOFT files, series matrices and ArrayExpress IDFs. Copies of them
 * sit in many places in a maintainer's checkout, and which copies exist depends on which
 * retained evidence has been laid over it. The choice must not depend on that, so:
 *
 *   1. An override's evidence_path wins (upstream_processing.overrides.json).
 *   2. Otherwise the committed row's evidence_path is the pin: the builder rereads that file and
 *      never swaps it for another copy that happens to be on disk.
 *   A missing override or pinned file is an error, not a reason to pick something else.
 *   3. Only an accession without a pin, or one named by --rediscover, is chosen from the files
 *      on disk, ranked by rankEvidence.
 *
 * Review trees (data/author-validation/) hold copies of source records fetched while checking
 * an author's own analysis. They are evidence of that review, never a source for this table,
 * so they are not candidates at all.
 */

const SOFT = /(?:^|\/)(GSE\d+)_(?:family|gsm_brief)\.soft(?:\.gz)?$/;
const MATRIX = /(?:^|\/)(GSE\d+)(?:-GPL\d+)?_series_matrix\.txt(?:\.gz)?$/;
const IDF = /(?:^|\/)(E-MTAB-\d+)\.idf\.txt$/;
const REVIEW_COPIES = [/^data\/author-validation\//];
const LOCATION_RANK = [/^data\/upstream-processing\//, /^geo_replication\/datasets\//, /^data\/internal-qc\//];

export type EvidenceKind = 'soft' | 'matrix' | 'idf' | 'other';

export function evidenceKind(path: string): EvidenceKind {
  return SOFT.test(path) ? 'soft' : MATRIX.test(path) ? 'matrix' : IDF.test(path) ? 'idf' : 'other';
}

/** The accession a repository record describes, or undefined for any other file and for review copies. */
export function candidateAccession(path: string): string | undefined {
  if (REVIEW_COPIES.some((pattern) => pattern.test(path))) return undefined;
  return SOFT.exec(path)?.[1] ?? MATRIX.exec(path)?.[1] ?? IDF.exec(path)?.[1];
}

/** Group repository-relative paths into candidate records for the registered accessions. */
export function evidenceCandidates(paths: Iterable<string>, accessions: ReadonlySet<string>): Map<string, string[]> {
  const candidates = new Map<string, string[]>();
  for (const path of paths) {
    const accession = candidateAccession(path);
    if (accession && accessions.has(accession)) candidates.set(accession, [...(candidates.get(accession) ?? []), path]);
  }
  return candidates;
}

/** accession -> evidence_path from the committed table, NA rows left out. */
export function pinnedEvidence(tsv: string): Map<string, string> {
  const [header, ...lines] = tsv.replace(/\r\n/g, '\n').trimEnd().split('\n');
  const columns = header?.split('\t') ?? [];
  const accession = columns.indexOf('accession');
  const path = columns.indexOf('evidence_path');
  const pins = new Map<string, string>();
  if (accession < 0 || path < 0) return pins;
  for (const line of lines) {
    const cells = line.split('\t');
    if (cells[path] && cells[path] !== 'NA') pins.set(cells[accession], cells[path]);
  }
  return pins;
}

export interface RankableEvidence {
  path: string;
  kind: EvidenceKind;
  processing: string[];
}

/** Best first: records that state processing, a SOFT over a matrix, then location, then path. */
export function rankEvidence<T extends RankableEvidence>(loaded: readonly T[]): T[] {
  const kindRank = (e: T) => (e.processing.length ? 0 : 2) + (e.kind === 'matrix' ? 1 : 0);
  const locationRank = (path: string) => {
    const index = LOCATION_RANK.findIndex((pattern) => pattern.test(path));
    return index < 0 ? LOCATION_RANK.length : index;
  };
  return [...loaded].sort((a, b) => kindRank(a) - kindRank(b)
    || locationRank(a.path) - locationRank(b.path) || a.path.localeCompare(b.path));
}

export interface EvidenceSelection<T> {
  evidence: T | null;
  /** The override's or pin's path, when it is honored but not on disk. */
  missing?: string;
}

export function selectEvidence<T extends RankableEvidence>(accession: string, options: {
  forced?: string;
  pin?: string;
  rediscover: boolean;
  candidates: readonly string[];
  exists: (path: string) => boolean;
  load: (path: string) => T;
}): EvidenceSelection<T> {
  const { forced, pin, rediscover, candidates, exists, load } = options;
  const fixed = (path: string): EvidenceSelection<T> => (exists(path) ? { evidence: load(path) } : { evidence: null, missing: path });
  if (forced && forced !== 'NA') return fixed(forced);
  // A pin that no longer names this accession's record (say, a former override's file) is not
  // honored: the accession is chosen afresh.
  if (pin && !rediscover && candidateAccession(pin) === accession) return fixed(pin);
  return { evidence: rankEvidence(candidates.map(load))[0] ?? null };
}
