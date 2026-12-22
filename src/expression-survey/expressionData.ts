import { loadExistingExpression } from './existingExpression';
import { expressionJson, loadNeuroseqExpression, loadNeuroseqManifest, neuroseqSources } from './neuroseqExpression';
import type { ExpressionGeneResult, ExpressionSource } from './expressionTypes';
import { loadExternalExpression, loadExternalManifest } from './externalReference';
import { loadReferenceExpression, loadReferenceManifest } from './referenceExpression';
import type { SourceFamily } from './sourceJson';

/** One family's source records. Each list loads and fails on its own, so a view of one source never waits for another's. */
export async function loadFamilySources(family: SourceFamily): Promise<ExpressionSource[]> {
  if (family === 'neuroseq') return neuroseqSources(await loadNeuroseqManifest());
  if (family === 'oxt-reference') return (await loadReferenceManifest()).sources;
  return (await loadExternalManifest(family)).sources;
}

export { loadExternalManifest, loadExternalValidation } from './externalReference';

export function loadExpressionGenes(source: ExpressionSource, genes: string[]): Promise<ExpressionGeneResult[]> {
  if (source.collection === 'neuroseq') return loadNeuroseqExpression(source.id, genes);
  if (source.collection === 'reference') return loadReferenceExpression(source.id, genes);
  if (source.collection === 'external') return loadExternalExpression(source, genes);
  return loadExistingExpression(source.id, genes);
}

export interface ExpressionValidation {
  status: 'verified';
  geneCount: number;
  sampleCount: number;
  populationCount: number;
  sourceGroupCount: number;
  comparedValues: number;
  exactMatches: number;
  maxAbsoluteDifference: number;
  precision: string;
  checkpoints: Array<{ gene: string; sampleId: string; expected: number; actual: number; passed: boolean }>;
  sourceUrl: string;
  notes: string[];
}

/** The built report is validated before the UI is allowed to say verified. */
export async function loadExpressionValidation(): Promise<ExpressionValidation> {
  const manifest = await loadNeuroseqManifest();
  const report = await expressionJson<ExpressionValidation>(manifest.validationPath);
  if (report.status !== 'verified' || report.exactMatches !== manifest.geneCount * manifest.sampleCount ||
      report.comparedValues !== report.exactMatches || report.maxAbsoluteDifference !== 0 ||
      !report.checkpoints.length || report.checkpoints.some((point) => !point.passed || point.actual !== point.expected)) {
    throw new Error('The NeuroSeq validation report does not establish exact source agreement.');
  }
  return report;
}
