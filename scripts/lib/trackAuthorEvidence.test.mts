import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {test} from 'node:test';
import {readTrackAuthorEvidence, TRACK_COMPARISONS_PATH, TRACK_REVIEWS_PATH} from './trackAuthorEvidence.mjs';

// Reads the retained evidence overlay (data/author-validation/continued-sources); run locally with the caches present.
const root = process.cwd();
const generatedPath = resolve(root, TRACK_COMPARISONS_PATH);
const reviewsPath = resolve(root, TRACK_REVIEWS_PATH);
const read = (path: string) => readFileSync(path);
const withJson = (target: string, change: (doc: any) => void) => (path: string) => {
  if (path !== target) return read(path);
  const doc = JSON.parse(read(path).toString('utf8'));
  change(doc);
  return Buffer.from(JSON.stringify(doc));
};

test('loads the three reviewed astrocyte comparisons', () => {
  const entries = readTrackAuthorEvidence(root, read).get('gse262407')!;
  assert.deepEqual(entries.map(entry => `${entry.trackId}/${entry.contrastId}`),
    ['astrocytes/hfd_vs_chow_saline', 'astrocytes/glucose_vs_saline_chow', 'astrocytes/glucose_vs_saline_hfd']);
  for (const entry of entries) assert.equal(entry.comparability.registeredContrastIds[0], entry.contrastId);
});

test('rejects a changed measurement, a borrowed review and a missing review', () => {
  assert.throws(() => readTrackAuthorEvidence(root, withJson(generatedPath, doc => { doc.comparisons[0].comparison.metrics.pearsonLogFC = 0.999; })),
    /bound to a different measured result/);
  assert.throws(() => readTrackAuthorEvidence(root, withJson(reviewsPath, doc => { doc.reviews[0].contrastId = 'hfd_vs_chow_glucose'; })),
    /no review|bound to a different/);
  assert.throws(() => readTrackAuthorEvidence(root, withJson(reviewsPath, doc => { doc.reviews.pop(); })),
    /exactly one review/);
  assert.throws(() => readTrackAuthorEvidence(root, withJson(reviewsPath, doc => {
    doc.reviews[0].comparability.registeredContrastIds = ['glucose_vs_saline_chow'];
  })), /covers another comparison/);
});

test('rejects a review whose pinned evidence changed', () => {
  const doc = JSON.parse(read(reviewsPath).toString('utf8'));
  for (const pin of doc.reviews[0].evidence) {
    const target = resolve(root, pin.path);
    assert.throws(() => readTrackAuthorEvidence(root, path => path === target
      ? Buffer.concat([read(path), Buffer.from('changed')]) : read(path)), /pinned evidence changed/, pin.path);
  }
});
