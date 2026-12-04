// The links the browser smoke opens. Plain data, with no Playwright or app
// imports, so src/__tests__/smokeViewLinks.test.ts can check it against the
// app's own route and tab declarations.

/** The bulk study the result-table smoke also reads. */
export const BULK_STUDY = 'mouse_arc_hfd_gse225038';

/** The bulk study's Pathway Explorer, on its one track. */
export const BULK_PATHWAYS = `#/dataset/${BULK_STUDY}/arcuate/pathway`;

/** A second bulk study, set beside BULK_STUDY in the compare set. */
export const SECOND_BULK_STUDY = 'mouse_arc_hfd_gse284408';

/** The many-population study Compare is smoked on, and two of its populations. */
export const COMPARE_STUDY = 'macaque_snrna';
export const COMPARE_POPULATIONS = ['e9', 'i23'] as const;

/** A bulk study with every tab: it has enrichment results and a time course.
 *  Its Circadian tab is under development and left out of hosted builds. */
export const FOUR_TAB_STUDY = '#/dataset/mouse_scn_hfd_gse157077/scn';

/** One link per application view. */
export const VIEW_LINKS = {
  hub: '',
  library: '#/library',
  explorer: `#/dataset/${BULK_STUDY}`,
  report: '#/gene/POMC',
  'pathway-report': '#/pathway/HALLMARK_ADIPOGENESIS',
  'compare-set': `#/compare-set/${BULK_STUDY},${SECOND_BULK_STUDY}`,
  tracker: '#/tracker',
  methodology: '#/methodology',
  verification: '#/verification',
  nomenclature: '#/nomenclature',
  expression: '#/expression',
  search: '#/search/POMC',
};

/** The explorer tabs the smoke clicks, in order, starting from the Gene Explorer.
 *  Circadian is not among them: hosted builds leave it out while it is under development. */
export const TAB_ORDER = ['pathway', 'qc', 'gene'] as const;
