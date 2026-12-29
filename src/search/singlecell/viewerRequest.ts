import type { CellAtlasId } from './model';

/**
 * "Open this atlas's viewer" asked for on one page and answered on the next: the search
 * page's species lines set it as they open the gene page, whose expression section starts
 * with that viewer open. It answers one visit to one gene and is then forgotten, so a
 * later visit, or Back, opens the page as usual.
 */
let wanted: { gene: string; atlas: CellAtlasId } | null = null;

export function requestViewer(gene: string, atlas: CellAtlasId): void {
  wanted = { gene: gene.toUpperCase(), atlas };
}

/** The viewer asked for on this gene's page, without forgetting it (safe to read while rendering). */
export function requestedViewer(gene: string): CellAtlasId | null {
  return wanted?.gene === gene.toUpperCase() ? wanted.atlas : null;
}

export function forgetViewerRequest(): void {
  wanted = null;
}
