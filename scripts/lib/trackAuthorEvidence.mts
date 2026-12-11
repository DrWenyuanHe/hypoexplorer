import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import type { AuthorValidationScopedComparison } from '../../src/data/authorValidation';
import { validateComparisonReview, type ComparisonReview } from '../../src/data/authorComparability';

/**
 * Population-scoped (track) author comparisons for multi-population datasets.
 *
 * scripts/compare_author_results.mts measures each spec in track-comparison-specs.json
 * against the registered output of one track and contrast and writes
 * track-comparisons.generated.json. This reader binds each measured result to exactly
 * one scientific review in track-comparability-reviews.json, by the SHA-256 of the
 * complete generated comparison, and re-verifies the review's pinned evidence. It
 * refuses an unreviewed result, a stale or borrowed review, or a review that covers
 * another contrast. The records never replace a dataset's own comparison: the app
 * uses them only when a track and a contrast are both selected.
 */
export const TRACK_COMPARISONS_PATH = 'data/author-validation/track-comparisons.generated.json';
export const TRACK_REVIEWS_PATH = 'data/author-validation/track-comparability-reviews.json';

type Pin = { path: string; sha256: string; bytes: number };
type Generated = {
  datasetId: string; trackId: string; contrastId: string; configId: string; localReference: Pin;
  comparison: { contrast: string; comparisonType: AuthorValidationScopedComparison['comparison']['type']; interpretation: string;
    localMethod?: string; authorMethod?: string; orientation?: string; note?: string; paperFilterDefinition?: string;
    metrics: AuthorValidationScopedComparison['comparison']['metrics'] };
};
type Review = { datasetId: string; trackId: string; contrastId: string; evidenceFingerprint: string; evidence: Pin[]; comparability: ComparisonReview };

const need = (ok: unknown, note: string): void => { if (!ok) throw new Error(`Track author evidence: ${note}`); };
const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

export function readTrackAuthorEvidence(root: string, read: (path: string) => Buffer = readFileSync): Map<string, AuthorValidationScopedComparison[]> {
  const result = new Map<string, AuthorValidationScopedComparison[]>();
  const generatedPath = resolve(root, TRACK_COMPARISONS_PATH);
  const reviewsPath = resolve(root, TRACK_REVIEWS_PATH);
  if (!existsSync(generatedPath) && !existsSync(reviewsPath)) return result;
  need(existsSync(generatedPath) && existsSync(reviewsPath), 'measured results and their reviews must be present together');
  const generated = JSON.parse(read(generatedPath).toString('utf8')) as { schemaVersion: number; comparisons: Generated[] };
  const reviews = JSON.parse(read(reviewsPath).toString('utf8')) as { schemaVersion: number; reviews: Review[] };
  need(generated.schemaVersion === 1 && Array.isArray(generated.comparisons), 'unsupported measured-result schema');
  need(reviews.schemaVersion === 1 && Array.isArray(reviews.reviews), 'unsupported review schema');
  const key = (row: { datasetId: string; trackId: string; contrastId: string }) => `${row.datasetId}/${row.trackId}/${row.contrastId}`;
  need(new Set(generated.comparisons.map(key)).size === generated.comparisons.length, 'duplicated measured result');
  need(new Set(reviews.reviews.map(key)).size === reviews.reviews.length, 'duplicated review');
  need(reviews.reviews.length === generated.comparisons.length, 'every measured result needs exactly one review, and every review a measured result');
  const evidence = (pin: Pin): void => {
    need(typeof pin?.path === 'string' && !isAbsolute(pin.path) && !pin.path.includes('\\'), 'invalid evidence path');
    const absolute = resolve(root, pin.path);
    const rel = relative(root, absolute);
    need(rel && !rel.startsWith('..') && !isAbsolute(rel), 'evidence leaves the workspace');
    need(existsSync(absolute), `pinned evidence is missing: ${pin.path}`);
    const bytes = read(absolute);
    need(bytes.length === pin.bytes && sha256(bytes) === pin.sha256, `pinned evidence changed: ${pin.path}`);
  };
  for (const row of generated.comparisons) {
    const matches = reviews.reviews.filter(review => key(review) === key(row));
    need(matches.length === 1, `no review for ${key(row)}`);
    const [review] = matches;
    const fingerprint = sha256(Buffer.from(JSON.stringify(row.comparison)));
    need(review.evidenceFingerprint === fingerprint, `the review of ${key(row)} is bound to a different measured result`);
    need(row.comparison.contrast === row.contrastId, `${key(row)} measured another contrast`);
    validateComparisonReview(review.comparability);
    need(review.comparability.target === 'registered_output'
      && review.comparability.registeredContrastIds.length === 1 && review.comparability.registeredContrastIds[0] === row.contrastId,
      `the review of ${key(row)} covers another comparison`);
    need(Array.isArray(review.evidence) && review.evidence.length > 0, `the review of ${key(row)} cites no evidence`);
    review.evidence.forEach(evidence);
    const comparison = row.comparison;
    const entry: AuthorValidationScopedComparison = {
      datasetId: row.datasetId, trackId: row.trackId, contrastId: row.contrastId, configId: row.configId,
      localReference: row.localReference,
      comparison: {
        evidenceFingerprint: fingerprint, contrast: comparison.contrast, type: comparison.comparisonType,
        interpretation: comparison.interpretation, localMethod: comparison.localMethod, authorMethod: comparison.authorMethod,
        orientation: comparison.orientation, note: comparison.note,
        ...(comparison.paperFilterDefinition ? { paperFilterDefinition: comparison.paperFilterDefinition } : {}),
        metrics: comparison.metrics,
      },
      comparability: review.comparability,
    };
    result.set(row.datasetId, [...(result.get(row.datasetId) ?? []), entry]);
  }
  return result;
}
