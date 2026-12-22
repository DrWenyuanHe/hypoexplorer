import { getGroupedValues } from '../utils/sampleValues';
import type { PopData, ResolvedContrast } from '../types';

/**
 * Why a comparison has no result for a gene, in the words the gene views show.
 *
 * Its results table has no row for the gene either way. Without a sample value
 * the gene was not detected; with some it was measured but left out of the
 * test (too few counts in these samples), which "not detected" would deny.
 */
export function noResultNote(popData: PopData, gene: string, contrast?: ResolvedContrast | null): 'not detected' | 'not tested' {
  return getGroupedValues(popData, gene, contrast).some((g) => g.n > 0) ? 'not tested' : 'not detected';
}
