import { useMemo } from 'react';
import { VersionBadge } from '../pwa/VersionBadge';
import '../common/siteChrome.css';
import { DATA_REPO_URL, SOURCE_REPO_URL } from '../data/siteInfo';
import { BRAND } from '../common/brand';
import { DataOriginStatus } from './DataOriginStatus';
import { HubSearch } from './HubSearch';
import { datasetHref } from '../utils/appLinks';
import { COMPARE_TRACK } from '../explorer/explorerPosition';
import { CompareSetButton } from '../compareset/CompareSetButton';
import type { CompareSetItem } from '../compareset/compareSetStore';
import type { DatasetCategory } from '../data/datasets';
import type { Dataset } from '../types';
import type { MissingLink } from '../routeLanding';

// The landing hub is search-first: the logo, one search box for genes and
// pathways, and two quiet entry rows: the library and the macaque single-nucleus
// atlas. A gene's expression survey is on its gene page, reached by search. Every other tool keeps a route in the top nav
// or the footer. The hub owns navigation only; App wires the destinations.

/**
 * The study the hub links to directly: the primate single-nucleus atlas, whose
 * cell-population comparison is its signature view. Only the id is written
 * down; the card's copy is read off the registry entry.
 */
export const HUB_ATLAS_ID = 'macaque_snrna';

type HubStatus = 'live' | 'beta';

interface HubItem {
  name: string;
  desc: string;
  icon: string;
  status: HubStatus;
  go: () => void;
}

interface HubSection {
  id: string;
  title: string;
  items: HubItem[];
  /**
   * The slice of the corpus this section is about, as a library scope.
   *
   * Present means the heading is a link into the library; `[]` means the whole
   * library. Absent means it is not — 'Start here' indexes TOOLS rather than
   * studies, so a dataset filter for it would be a link that promises a
   * selection it cannot make.
   */
  browse?: readonly DatasetCategory[];
}

interface HubHandlers {
  onOpenTracker: () => void;
  onOpenLibrary: (categories?: readonly DatasetCategory[]) => void;
}

/**
 * Two main tools and one supporting tool, with their navigation callbacks.
 * Gene and pathway search is not listed: it is the hub's own search box.
 */
export function hubSections(
  { onOpenTracker, onOpenLibrary }: HubHandlers,
  { nDatasets }: { nDatasets: number },
): HubSection[] {
  return [
    {
      id: 'start', title: 'Start here',
      items: [
        { name: 'Dataset library', desc: `Browse ${nDatasets} studies by brain region, experimental condition or assay. Each record includes the study design and replicate counts.`, icon: 'library', status: 'live', go: () => onOpenLibrary() },
      ],
    },
    {
      id: 'more', title: 'More tools',
      browse: [],
      items: [
        { name: 'Dataset tracker', desc: 'Review screened hypothalamus studies, including those outside the library. Check data availability, replicate counts and sources.', icon: 'tracker', status: 'live', go: () => onOpenTracker() },
      ],
    },
  ];
}

interface LandingHubProps {
  onHome?: () => void;
  datasets?: Dataset[];
  /** What the link that opened the hub asked for, when this release does not have it. */
  missingLink?: MissingLink | null;
  onEnterTool: (tool: string) => void;
  /**
   * Submit the hub's search box to the unified results page: typed text as typed.
   */
  onSearch: (query: string) => void;
  /** A gene suggestion picked in the search box: open that gene's page. */
  onOpenGene?: (symbol: string) => void;
  /** A pathway suggestion picked in the search box: open that pathway's report. */
  onOpenPathway?: (pathwayId: string) => void;
  onOpenTracker: () => void;
  onOpenLibrary: (categories?: readonly DatasetCategory[]) => void;
  onOpenMethodology: () => void;
  onOpenVerification?: () => void;
  onOpenNomenclature: () => void;
  onChangelog: () => void;
  /** Open the compare-set view on the set's columns (the header indicator). */
  onCompareSet: (items: readonly CompareSetItem[]) => void;
}

/**
 * One line above the logo for a reader whose link led nowhere: what was not
 * found, and where to look instead. It sits in the space over the hero
 * (.hub-missing), so the page is the same with it and without it.
 */
function MissingLinkNotice({ missing, onOpenLibrary }: { missing: MissingLink; onOpenLibrary: () => void }) {
  return (
    <div className="hub-missing" role="status">
      <p>
        {missing.kind === 'study' ? (
          <>Study <span className="hub-missing-id" title={missing.id}>{missing.id}</span> was not found.</>
        ) : 'That link does not lead to a page here.'}
        {' '}Search below or browse the{' '}
        <button type="button" className="text-action" onClick={onOpenLibrary}>dataset library</button>.
      </p>
    </div>
  );
}

export function LandingHub({
  datasets = [],
  missingLink = null,
  onEnterTool,
  onSearch,
  onOpenGene,
  onOpenPathway,
  onOpenTracker,
  onOpenLibrary,
  onOpenMethodology,
  onOpenVerification,
  onOpenNomenclature,
  onChangelog,
  onCompareSet,
}: LandingHubProps) {
  const [primary, secondary] = useMemo(
    () => hubSections(
      { onOpenTracker, onOpenLibrary },
      { nDatasets: datasets.length },
    ),
    [onOpenTracker, onOpenLibrary, datasets.length],
  );
  const tool = (name: string) => [...primary.items, ...secondary.items].find((item) => item.name === name);

  // Counted off the registry rather than written down, so a dataset added
  // tomorrow moves the copy instead of dating it.
  const nStudies = datasets.length;
  const nSpecies = new Set(datasets.map((d) => d.organism)).size;
  const corpus = `${nStudies} ${nStudies === 1 ? 'study' : 'studies'} · ${nSpecies} species`;

  // The entry rows under the search box: one quiet list rather than a grid of
  // icon cards, so each title stays on one line and the corpus count reads as
  // a figure. `figures` sets a detail that is a count in the mono face.
  const ENTRIES = [
    { item: tool('Dataset library'), title: 'Browse the dataset library', detail: corpus, figures: true },
  ];

  // The atlas row: the whole row opens the study, and a second control at its
  // end opens the population-vs-population Compare view. Two sibling buttons
  // rather than one nested in the other, so each has its own name and focus
  // stop. Absent from the registry → no row, rather than a dead link.
  const atlas = datasets.find((d) => d.id === HUB_ATLAS_ID);
  const atlasDetail = atlas
    ? [atlas.modality, atlas.groups.map((g) => g.label).join(' vs ')].filter(Boolean).join(' · ')
    : '';
  const atlasNoun = atlas?.trackNoun ?? 'population';

  return (
    <div className="hub">
      <div className="hub-ribbon" />

      <header className="hub-bar">
        <nav className="hub-nav" aria-label="Sections">
          <button type="button" onClick={() => onOpenLibrary()}>Library</button>
          <button type="button" onClick={onOpenMethodology}>Methods &amp; statistics</button>
        </nav>
        <div className="hub-bar-end">
          <CompareSetButton onCompare={onCompareSet} onOpenLibrary={() => onOpenLibrary()} />
        </div>
      </header>

      <main className="hub-main">
        {missingLink && <MissingLinkNotice missing={missingLink} onOpenLibrary={() => onOpenLibrary()} />}
        <div className="hub-hero">
          <h1 className="hub-mark">
            <img src={BRAND.logo} width={320} height={72} alt="HypoExplorer" />
          </h1>
          <HubSearch onSearch={onSearch} onOpenGene={onOpenGene} onOpenPathway={onOpenPathway} />
          <ul className="hub-entries">
            {ENTRIES.map(({ item, title, detail, figures }) => item && (
              <li key={item.name} className="hub-entry">
                <button type="button" className="hub-entry-main" onClick={item.go}>
                  <strong>{title}</strong>
                  <span className={figures ? 'hub-entry-detail hub-entry-figures' : 'hub-entry-detail'}>{detail}</span>
                </button>
                <span className="hub-entry-go" aria-hidden="true">→</span>
              </li>
            ))}
            {atlas && (
              <li className="hub-entry hub-entry--split">
                <button
                  type="button"
                  className="hub-entry-main"
                  title={`${atlas.name} · ${atlas.citation}`}
                  onClick={() => { window.location.hash = datasetHref(atlas.id); }}
                >
                  <strong>Explore the macaque atlas</strong>
                  <span className="hub-entry-detail">{atlasDetail}</span>
                </button>
                <button
                  type="button"
                  className="hub-entry-sub"
                  onClick={() => { window.location.hash = datasetHref(atlas.id, COMPARE_TRACK); }}
                >
                  Compare cell {atlasNoun}s <span aria-hidden="true">→</span>
                </button>
              </li>
            )}
          </ul>
        </div>
      </main>

      <footer className="hub-foot">
        <div className="hub-foot-meta">
          <span className="hub-foot-corpus">{corpus}</span>
          {/* Both answer "is what I am looking at current and working?": the
              light for the data origin, the badge for the app shell. */}
          <DataOriginStatus />
          <VersionBadge />
          <button type="button" className="hub-foot-link" onClick={onChangelog}>Changelog</button>
        </div>
        <nav className="hub-util" aria-label="Reference">
          <div className="hub-util-row">
            <span className="hub-util-label">Explore</span>
            <div className="hub-util-links">
              <button type="button" onClick={() => onOpenLibrary()}>Dataset library</button>
              <a className="site-reference-link" href="/studies/">Study pages</a>
              {secondary.items.map((item) => (
                <button key={item.name} type="button" onClick={item.go}>{item.name}</button>
              ))}
            </div>
          </div>
          <div className="hub-util-row">
            <span className="hub-util-label">Analysis</span>
            <div className="hub-util-links">
              <button type="button" onClick={() => onEnterTool('qc')}>Quality control</button>
              <button type="button" onClick={onOpenVerification ?? (() => { window.location.hash = '#/verification'; })}>Data verification</button>
              <button type="button" onClick={onOpenNomenclature}>Gene nomenclature</button>
              <button type="button" onClick={onOpenMethodology}>Methods &amp; statistics</button>
            </div>
          </div>
          <div className="hub-util-row">
            <span className="hub-util-label">Reference</span>
            <div className="hub-util-links">
              {/* The static public page, not the in-app "Methods & statistics" above. */}
              <a className="site-reference-link" href="/methods/">Public methods guide</a>
              <a className="site-reference-link" href="/how-to-cite/">How to cite</a>
              <a className="site-reference-link" href="/about/">About</a>
              <a className="site-reference-link" href={SOURCE_REPO_URL} target="_blank" rel="noopener noreferrer">Source code on GitHub</a>
              <a className="site-reference-link" href={DATA_REPO_URL} target="_blank" rel="noopener noreferrer">Data repository on GitHub</a>
            </div>
          </div>
        </nav>
      </footer>
    </div>
  );
}
