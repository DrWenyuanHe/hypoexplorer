// The homepage's search box: one field for genes and pathways together.
//
// A thin wrapper over the shared UnifiedSearchBox. Submitting typed text opens
// the unified results page, which breaks results down into genes and pathways;
// picking a suggestion opens that gene's page or that pathway's report. It is
// the hub's only gene and pathway search; study filters live on each report.
//
// The autocomplete vocabulary is fetched the first time the field is focused,
// never on mount, so the homepage requests no data files until a visitor
// starts a search.

import { UnifiedSearchBox } from '../search/UnifiedSearchBox';

export function HubSearch({ onSearch, onOpenGene, onOpenPathway }: {
  /** Open the results page for a typed term. */
  onSearch: (query: string) => void;
  /** Open the gene page of a picked gene suggestion. */
  onOpenGene?: (symbol: string) => void;
  /** Open the report of a picked pathway suggestion. */
  onOpenPathway?: (pathwayId: string) => void;
}) {
  return <UnifiedSearchBox variant="hub" onSearch={onSearch} onPickGene={onOpenGene} onPickPathway={onOpenPathway} />;
}
