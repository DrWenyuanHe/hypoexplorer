import { counterparts, type PairedSpecies } from '../data/genePairs';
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

/** The genes as the source names them. */
function loadByName(source: ExpressionSource, genes: string[]): Promise<ExpressionGeneResult[]> {
  if (source.collection === 'neuroseq') return loadNeuroseqExpression(source.id, genes);
  if (source.collection === 'reference') return loadReferenceExpression(source.id, genes);
  if (source.collection === 'external') return loadExternalExpression(source, genes);
  return loadExistingExpression(source.id, genes);
}

const PAIRED: Partial<Record<string, PairedSpecies>> = { 'Mus musculus': 'mouse', 'Homo sapiens': 'human' };

/**
 * Each gene's values in one source. A gene that a mouse or human source does not hold by the
 * name asked for is read by its counterpart's name (TP53 as Trp53 in a mouse source), and the
 * result's `gene` names it. Where the source holds several counterparts, the result names them
 * and carries no values. Other species keep the name asked for: the pairs say nothing of them.
 */
export async function loadExpressionGenes(source: ExpressionSource, genes: string[]): Promise<ExpressionGeneResult[]> {
  const results = await loadByName(source, genes);
  const species = PAIRED[source.species];
  if (!species) return results;
  return (await Promise.all(results.map(async (result) => {
    const names = result.status === 'not-retained' ? counterparts(species, result.query) : null;
    if (!names?.length) return [result];
    const found = (await loadByName(source, [...names])).filter((other) => other.status !== 'not-retained');
    const held = [...new Set(found.map((other) => other.query))];
    if (held.length > 1) return [{ ...result, status: 'ambiguous' as const, candidates: held }];
    return found.length ? found.map((other) => ({ ...other, query: result.query })) : [result];
  }))).flat();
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
