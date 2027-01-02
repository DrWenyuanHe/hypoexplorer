import { type GeneLink, geneLinks, type PairedSpecies, readAs } from '../data/genePairs';
import { loadSymbolRenames } from '../data/symbolRenames';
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

/** A gene's values in one source; `link` when the source holds the gene by another name than the one asked for. */
export type SurveyedGene = ExpressionGeneResult & { link?: GeneLink };

/**
 * Each gene's values in one source. A gene that a mouse or human source does not hold by the
 * name asked for is read by its other names in that species (TP53 as Trp53 in a mouse source,
 * CA2 as Car2 in an older one), and the result's `gene` and `link` say which. Where the source
 * holds several genes the name could mean, the result names them and carries no values. Other
 * species keep the name asked for: the lists say nothing of them.
 */
export async function loadExpressionGenes(source: ExpressionSource, genes: string[]): Promise<SurveyedGene[]> {
  const results = await loadByName(source, genes);
  const species = PAIRED[source.species];
  const missing = species ? results.filter((result) => result.status === 'not-retained') : [];
  if (!species || !missing.length) return results;
  const renames = await loadSymbolRenames();
  const links = new Map(missing.map((result) => [result.query, geneLinks(species, result.query, renames) ?? []]));
  const names = [...new Set([...links.values()].flatMap((found) => found.flatMap((link) => link.names)))];
  if (!names.length) return results;
  const byName = new Map<string, ExpressionGeneResult[]>();
  for (const result of await loadByName(source, names)) {
    if (result.status !== 'not-retained') byName.set(result.query, [...(byName.get(result.query) ?? []), result]);
  }
  return results.flatMap((result): SurveyedGene[] => {
    const held = (result.status === 'not-retained' ? links.get(result.query) ?? [] : [])
      .flatMap((link) => readAs(link, (name) => byName.has(name)).map((name) => ({ name, link })));
    if (!held.length) return [result];
    const [{ name, link }] = held;
    if (held.length > 1) return [{ ...result, status: 'ambiguous', candidates: held.map((one) => one.name), link }];
    return byName.get(name)!.map((found) => ({ ...found, query: result.query, link }));
  });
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
