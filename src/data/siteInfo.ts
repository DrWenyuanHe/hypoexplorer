/** Public identity shared by the application and its crawlable study pages. */
export const SITE_URL = 'https://hypoexplorer.com';
export const SITE_NAME = 'HypoExplorer';
export const AUTHOR_NAME = 'Wenyuan He';
export const AUTHOR_EMAIL = 'wenyuan.he@mail.utoronto.ca';
/** @public Used by the crawlable-page builders in scripts/lib/seo*.mts. */
export const AUTHOR_BIO = 'Wenyuan He created HypoExplorer and holds a PhD from the University of Toronto.';
/**
 * People credited alongside the author, on the About page and in CITATION.cff.
 *
 * @public Used by scripts/lib/seoPages.mts and seoGuides.mts.
 */
export const CONTRIBUTOR_NAMES: readonly string[] = ['Helene Li'];
/** Application source code, linked from the landing footer and crawlable pages. */
export const SOURCE_REPO_URL = 'https://github.com/DrWenyuanHe/hypoexplorer';
/** Release repository for the processed data bundles (see data-release.json). */
export const DATA_REPO_URL = 'https://github.com/DrWenyuanHe/hypoexplorer-data';
/**
 * Zenodo DOI of the full-dataset agent export (`pnpm run build:agent-export`),
 * e.g. '10.5281/zenodo.1234567'. Null until the archive is deposited; the
 * methods page then says the download is not yet published. See
 * docs/runbooks/AGENT_EXPORT.md.
 *
 * @public Used by scripts/lib/seoGuides.mts.
 */
export const DATA_EXPORT_DOI: string | null = null;

/**
 * The peer-reviewed article describing HypoExplorer, as a full citation string
 * with its DOI, e.g. 'He W, Li H, et al. Title. Journal. 2027;1:1–10.
 * doi:10.xxxx/xxxx'. Null until it is published; How to cite then shows a
 * placeholder and asks readers to cite the web application.
 *
 * @public Used by scripts/lib/seoGuides.mts.
 */
export const PUBLICATION_CITATION: string | null = null;

/**
 * The Belsham Lab, University of Toronto, shown on the About page. Address and
 * phone from the lab's team page (zapetite.com/team, checked 2026-12-01); the
 * company email listed there is deliberately not used.
 *
 * @public Used by scripts/lib/seoPages.mts.
 */
export const LAB_CONTACT = {
  name: 'Belsham Lab',
  lead: 'Denise Belsham, PhD, Professor of Physiology and Medicine',
  institution: 'University of Toronto',
  address: '1 King’s College Circle, Toronto, ON M5S 1A8, Canada',
  phone: '(416) 946-7646',
  phoneHref: 'tel:+14169467646',
} as const;

export function studyPageHref(datasetId: string): string {
  return `/studies/${encodeURIComponent(datasetId)}/`;
}
