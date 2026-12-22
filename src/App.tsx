import { useState, useCallback, useEffect } from 'react';
import { useAppRouter } from './appRouter';
import { landHash, type MissingLink } from './routeLanding';
import { useViewScroll } from './common/viewScroll';
import { getDefaultDataset, getDataset, listDatasets } from './data/datasets';
import { ErrorBoundary } from './ErrorBoundary';
import { UpdateModal } from './pwa/UpdateModal';
import { LandingHub } from './hub/LandingHub';
import type { NavigationIntent } from './explorer/explorerPosition';
import { useExplorer } from './explorer/useExplorer';
import { ExplorerShell } from './explorer/ExplorerShell';
import { preloadBarSEMChart } from './gene-explorer/BarSEMChart';
import { ShareAnalysisButton } from './common/ShareAnalysisButton';
import { CompareSetButton } from './compareset/CompareSetButton';
import { compareSetKey, removeItem, type CompareSetItem } from './compareset/compareSetStore';
import { Modal } from './common/Modal';
import {
  ChangelogTab, CompareSetView, CompareTab, DatasetInfoPanel, DatasetLibrary, DatasetTrackerView, DatasetVerificationContext,
  GeneExplorerTab, GeneReport, MethodologyView, NomenclatureView, PathwayExplorerTab, PathwayReport,
  QCTab, SearchPage, VerificationView,
} from './appViews';
import { preloadWhenIdle } from './common/lazyView';
import { ExportFailureFallback } from './common/ExportFailure';
import { MissingLinkFallback } from './common/MissingLinkNotice';
import { SkipLink, useViewArrival } from './common/SkipLink';
import { SwapLabel } from './common/SwapLabel';
import { OriginExplanation } from './common/OriginExplanation';
import { SITE_NAME } from './data/siteInfo';

const DEFAULT_DATASET = getDefaultDataset();
/** index.html's own title, for the home page: the one search engines read. */
const HOME_TITLE = typeof document === 'undefined' ? '' : document.title;

/**
 * The study the explorer starts on. A link that opens a study names it, and
 * the registry answers at once, so the first frame is already that study:
 * starting on the default one and moving a frame later painted the atlas's
 * name, its rail and its populations under every other study's link, and
 * fetched the atlas's metadata for nothing. The router still lands the route
 * (its track, tab, comparison and saved analysis) as before; this only
 * decides where the explorer stands while it does.
 */
function bootDataset() {
  if (typeof window === 'undefined' || !window.location.hash) return DEFAULT_DATASET;
  const landing = landHash(window.location.hash);
  if (landing.kind === 'verify') return landing.dataset;
  if (landing.kind === 'explorer') return getDataset(landing.intent.datasetId) ?? DEFAULT_DATASET;
  return DEFAULT_DATASET;
}

/** Which chunks a hub control leads to, by the words on it (see the effect in AppViews). */
const HUB_INTENT: ReadonlyArray<readonly [RegExp, ReadonlyArray<{ preload(): Promise<unknown> }>]> = [
  [/library/i, [DatasetLibrary]],
  [/tracker/i, [DatasetTrackerView]],
  [/methods & statistics/i, [MethodologyView]],
  [/data verification/i, [VerificationView]],
  [/nomenclature/i, [NomenclatureView]],
  [/atlas/i, [GeneExplorerTab]],
  [/quality control/i, [QCTab]],
  [/^compare cell/i, [CompareTab]],
  [/changelog/i, [ChangelogTab]],
];

interface AppProps {
  initialView?: string;
}

/**
 * A link that was refused, why, and the ways on. Where only the study's
 * information failed to load, the main one is another try, which works from
 * wherever the link was followed and keeps the page (and the button that was
 * pressed) until there is an answer.
 */
function LinkRefused({ why, onRetry, onHome, onBack }: {
  why: string; onRetry: (() => Promise<void>) | null; onHome: () => void; onBack: (() => void) | null;
}) {
  const [retrying, setRetrying] = useState(false);
  const retry = async () => {
    setRetrying(true);
    await onRetry?.();
    setRetrying(false);
  };
  return (
    <main className="motion-fade" style={{ maxWidth: 640, margin: '64px auto', padding: 24, lineHeight: 1.6 }}>
      <h1 className="type-heading" style={{ fontSize: 22, marginBottom: 12 }}>Analysis link unavailable</h1>
      <div role="alert" style={{ marginBottom: 20 }}>
        <p>{why}</p>
        <OriginExplanation active={onRetry !== null} />
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {onRetry && (
          <button type="button" className="btn btn--primary" onClick={retrying ? undefined : () => { void retry(); }} aria-disabled={retrying || undefined}>
            <SwapLabel on={!retrying} onLabel="Try again" offLabel="Retrying…" />
          </button>
        )}
        <button type="button" className={onRetry ? 'btn' : 'btn btn--primary'} onClick={onHome}>Return home</button>
        {onBack && <button type="button" className="btn" onClick={onBack}>Go back</button>}
      </div>
    </main>
  );
}

// The new-version prompt is mounted here, once, above the view switch, so every
// route shows it (the full-page views and the route-error page included) and it
// keeps its countdown across navigation instead of remounting with each view.
// The skip link is here for the same reason: first in every view's Tab order.
// So is the notice for a link that led nowhere, which any view can be under.
export default function App(props: AppProps = {}) {
  const [missing, setMissing] = useState<MissingLink | null>(null);
  return (
    <>
      <SkipLink />
      <UpdateModal />
      <ExportFailureFallback />
      <MissingLinkFallback missing={missing} />
      <AppViews {...props} onMissingLink={setMissing} />
    </>
  );
}

function AppViews({ initialView = 'hub', onMissingLink }: AppProps & { onMissingLink: (missing: MissingLink | null) => void }) {
  // ── The explorer ────────────────────────────────────────────────────
  // Where it is, what the user configured in it, what it has loaded, and how
  // one navigation intent moves all three (explorer/useExplorer.ts). Held here,
  // above the view switch, because the router delivers intents while the
  // explorer is off screen and its position and session survive a trip to a
  // report and back. App reads none of it: `nav` and `at` go to the router,
  // `screen` to ExplorerShell.
  const [initialDataset] = useState(bootDataset);
  const explorer = useExplorer(initialDataset);
  const { showActiveTrack } = explorer;

  // Held here, not in the explorer screen, so they can be set from outside it:
  // the hub opens the changelog and then enters. The study-details disclosure
  // outlives a visit, so it stays open as a reviewer steps from study to study
  // through the library; the changelog does not (see the effect below).
  const [showChangelog, setShowChangelog] = useState(false);
  const [hubChangelog, setHubChangelog] = useState(false);
  const [showStudyDetails, setShowStudyDetails] = useState(false);

  // ── Navigation ──────────────────────────────────────────────────────
  // Where the user is lives in the router; how an explorer route lands is the
  // explorer position's. `explorer.nav` is the seam between the two: the router
  // hands over one whole intent and never sets a position field itself, and
  // reads back `explorer.at` to put it in the URL.
  const {
    view, routeError, retryRoute, leaveRefusal, missingLink, name, reportGene, reportPathway, trackerSelectedAcc,
    goHome, enterTool,
    searchGene: searchGeneFromHub,
    searchPathway: searchPathwayFromHub,
    openTracker, openInExplorer, openLink, openMethodology, openVerification, openNomenclature,
    openLibrary, setLibraryDataset, setLibraryCategories, setTrackerSelected, libraryDatasetId, libraryCategories,
    compareSetItems, compareSetGenes, openCompareSet, setCompareSetItems, setCompareSetGenes,
    geneStudySelection, pathwayStudySelection, setGeneStudySelection, setPathwayStudySelection,
    searchQuery, searchFilter, search, setSearchFilter, supersede, routePending,
  } = useAppRouter(initialView, explorer.nav, explorer.at);

  // A view the reader opens starts at its top; Back and Forward return to
  // where it was left, and so does Go back from a refused link. A tab or a
  // filter inside a view keeps its scroll.
  const viewKey = `${view}|${reportGene ?? ''}|${reportPathway ?? ''}|${searchQuery ?? ''}|${libraryDatasetId ?? ''}`;
  useViewScroll(viewKey, { covered: routeError !== null, pending: routePending });

  // The view's name, for the tab, the browser's history and bookmarks, and a
  // screen reader arriving on it. Declared after the router: the title a
  // history entry keeps is the one set while it is current, so the new address
  // has to be written first.
  const heading = routeError ? ['Analysis link unavailable'] : name;
  const title = heading.length ? [...heading, SITE_NAME].join(' | ') : HOME_TITLE;
  useEffect(() => { document.title = title; }, [title]);
  useViewArrival(`${viewKey}|${routeError ?? ''}`, heading.join(', ') || 'Home');

  // The home page has its own place for a link that led nowhere, over its logo.
  const atHome = view === 'hub' || (view === 'report' && !reportGene) || (view === 'pathway-report' && !reportPathway);
  useEffect(() => { onMissingLink(atHome ? null : missingLink); }, [atHome, missingLink, onMissingLink]);

  // The changelog opens in a dialog over the explorer, and it belongs to one
  // visit: leaving the explorer closes it, so entering again (a hub tool link,
  // a report row, Back) shows the explorer rather than release notes opened on
  // an earlier visit. A refused link ends a visit too: its error page covers
  // the explorer while the view stays on it, so `routeError` closes it as well.
  // The hub's Changelog link sets it in the same update that enters, so it is
  // never cleared on its way in.
  useEffect(() => {
    if (view !== 'explorer' || routeError) setShowChangelog(false);
  }, [view, routeError]);

  // The explorer screen's own controls are user-originated changes the router
  // does not make itself, so each retires any link still landing before it
  // moves the explorer; otherwise that link's metadata check could resolve
  // afterwards and drag the shell back. This is the one place both halves
  // meet: the screen gets only this, and intents the router delivers go
  // through `explorer.nav` untouched (a landing must not cancel itself).
  const { navigate } = explorer.nav;
  const navigateByUser = useCallback((intent: NavigationIntent) => {
    supersede();
    navigate(intent);
  }, [supersede, navigate]);

  // A column removed inside the compare-set view leaves the ROUTE and the set
  // in step: whatever the view dropped comes out of the set too, if it was
  // there. Columns a shared link named that were never in the set are not
  // touched, since they were never in it.
  const changeCompareSetItems = useCallback((next: readonly CompareSetItem[]) => {
    const keep = new Set(next.map(compareSetKey));
    for (const item of compareSetItems) if (!keep.has(compareSetKey(item))) removeItem(item);
    setCompareSetItems(next);
  }, [compareSetItems, setCompareSetItems]);
  const openLibraryPlain = useCallback(() => openLibrary(), [openLibrary]);

  // The hub's search box submits to the unified results page.
  const searchFromHub = useCallback((query: string) => search(query), [search]);

  // Load the active track whenever the explorer is on screen.
  //
  // This is what replaced index.html's eager <script> tags. Before, the default
  // track arrived synchronously as a window global and trackCache was seeded from
  // it in useState — so no code path ever had to ask for it. Every other entry
  // point assumes that seed still happens: a tab intent on the current track
  // loads nothing, and re-selecting the active track is effect-free (which it is
  // on mount — the position starts at the dataset's defaultTrack). Without this
  // effect, hub → "Gene Explorer" would render the loading skeleton forever.
  // src/__tests__/setup.ts seeds those same globals, so most App tests keep the
  // synchronous seed; explorerTrackLoad.test.tsx runs without it.
  //
  // It stays here, declared after the router, rather than in ExplorerShell: a
  // child's effects run before its parent's, and this one must run after the
  // router's boot effect has landed a link (the overlay a deep link shows
  // depends on which load is started last). Skipped on the hub so the landing
  // page still touches no bundle; `showActiveTrack` skips Compare, which has no
  // bundle of its own (CompareTab lazy-loads the populations the user selects).
  //
  // Held while a route is still landing (`routePending`): the explorer is not
  // where the link puts it yet. It starts on the default dataset, so loading
  // its active track meanwhile fetched the macaque default track (409 KB
  // compressed, plus its 192 KB pathway sibling) on every cold link to another
  // study, or to another macaque track, and never showed it. When the landing
  // settles, the landing's own intent loads its track and this runs again; a
  // refused link moves nothing, so the explorer it leaves behind is the one
  // the app started with. A link refused only after its check leaves the view
  // on the explorer behind the error page (`routeError`); nothing is shown
  // there, so nothing loads until the user leaves the error page.
  useEffect(() => {
    if (view !== 'explorer' || routePending || routeError) return;
    // Warm the recharts chunk alongside the track. Both are needed to draw a
    // gene's bars, and neither is needed on the hub — starting the download here
    // overlaps it with the user picking a gene instead of stalling once they
    // have. No-op after the first call, and never reached from the hub.
    // Swallow the rejection: this is fire-and-forget, so a failed chunk fetch
    // (offline, or a deploy that rotated the hashed filename under a long-open
    // tab) would otherwise surface as an unhandled promise rejection outside any
    // React error boundary. The chart's own Suspense boundary handles the real
    // failure when one actually mounts.
    preloadBarSEMChart().catch(() => { /* chart chunk warms on demand instead */ });
    showActiveTrack();
  }, [view, routePending, routeError, showActiveTrack]);

  // Warm the view a visitor most likely opens next, once the current one has
  // painted and the main thread is idle: the hub's search box submits to the
  // results page, and a results row opens the gene report. Every view still
  // loads on demand if this has not run (or failed).
  useEffect(() => {
    if (view === 'hub') return preloadWhenIdle(SearchPage);
    if (view === 'search') return preloadWhenIdle(GeneReport, PathwayReport);
    // In the explorer: the other tabs, the Dataset info dialog and the study
    // line's verification body, so the first press on each opens it rather
    // than starting a download.
    if (view === 'explorer') return preloadWhenIdle(DatasetInfoPanel, DatasetVerificationContext, PathwayExplorerTab, QCTab, CompareTab);
    return undefined;
  }, [view]);

  // On the hub, a view starts downloading when the reader shows where they are
  // going: the pointer arriving on one of its links, or the keyboard focus.
  // Delegated from here so the hub (in the entry bundle) imports no view; a
  // control is matched by its own words (HUB_INTENT), and one that matches
  // nothing simply loads on the press, as before.
  useEffect(() => {
    if (view !== 'hub' || typeof document === 'undefined') return undefined;
    const seen = new WeakSet<Element>();
    const onIntent = (event: Event) => {
      const control = event.target instanceof Element ? event.target.closest('.hub button') : null;
      if (!control || seen.has(control)) return;
      seen.add(control);
      const words = control.textContent ?? '';
      for (const [pattern, views] of HUB_INTENT) {
        if (pattern.test(words)) for (const lazy of views) lazy.preload().catch(() => { /* retried on mount */ });
      }
    };
    document.addEventListener('pointerover', onIntent, { passive: true });
    document.addEventListener('focusin', onIntent);
    return () => {
      document.removeEventListener('pointerover', onIntent);
      document.removeEventListener('focusin', onIntent);
    };
  }, [view]);

  // ── Full-page views outside the explorer shell ──
  // A refused link applies nothing, so the view it was followed from is still
  // set; the error page goes ahead of every view, or that view would hide it.
  if (routeError) return <LinkRefused why={routeError} onRetry={retryRoute} onHome={goHome} onBack={leaveRefusal} />;

  // Cross-dataset gene report (#/gene/<symbol>), opened from search results.
  const geneReport = (gene: string) => (
    // Keyed on the term alone, as the pathway report is: a study-selection
    // change re-queries in place and keeps the report's own state (the typed
    // search text, the open Study filters, the loaded expression cards); a new
    // gene starts a fresh report.
    <ErrorBoundary scope="page" onHome={goHome} key={`report-${gene}`}>
      <GeneReport
        gene={gene}
        selection={geneStudySelection}
        onSelectionChange={setGeneStudySelection}
        onHome={goHome}
        onSearch={searchFromHub}
        onSearchGene={searchGeneFromHub}
        onOpenDataset={openInExplorer}
        onOpenPathway={(pathwayId) => searchPathwayFromHub(pathwayId)}
        headerRight={<><ShareAnalysisButton /><CompareSetButton onCompare={openCompareSet} onOpenLibrary={openLibraryPlain} /></>}
      />
    </ErrorBoundary>
  );
  const pathwayReport = (pathway: string) => (
    <ErrorBoundary scope="page" onHome={goHome} key={`pathway-${pathway}`}>
      <PathwayReport
        pathway={pathway}
        selection={pathwayStudySelection}
        onSelectionChange={setPathwayStudySelection}
        onHome={goHome}
        onSearch={searchFromHub}
        onSearchPathway={searchPathwayFromHub}
        onOpenGene={(symbol) => searchGeneFromHub(symbol)}
        headerRight={<><ShareAnalysisButton /><CompareSetButton onCompare={openCompareSet} onOpenLibrary={openLibraryPlain} /></>}
      />
    </ErrorBoundary>
  );

  // A report always names its term. The router never opens one without it; a
  // term-less report state is shown as the hub rather than the explorer shell.
  if (view === 'report' && reportGene) return geneReport(reportGene);
  if (view === 'pathway-report' && reportPathway) return pathwayReport(reportPathway);

  // ── Unified search results (the hub box's destination) ──────────────
  // One page for every query: the search box stays mounted (and keeps focus)
  // when the reader searches again. The page keys its own results by the
  // query, so a new search still starts them fresh.
  if (view === 'search') {
    return (
      <ErrorBoundary scope="page" onHome={goHome} key="search">
        <SearchPage
          query={searchQuery}
          filter={searchFilter}
          onSearch={search}
          onFilterChange={setSearchFilter}
          onHome={goHome}
          onOpenGene={(symbol) => searchGeneFromHub(symbol)}
          onOpenPathway={(pathwayId) => searchPathwayFromHub(pathwayId)}
          headerRight={<><ShareAnalysisButton /><CompareSetButton onCompare={openCompareSet} onOpenLibrary={openLibraryPlain} /></>}
        />
      </ErrorBoundary>
    );
  }

  // ── Dataset Tracker (cross-dataset coverage view; read-only on the public
  //    site, review-editable under the dev server) ──────────────────────
  if (view === 'tracker') {
    return (
      <ErrorBoundary scope="page" onHome={goHome} key="tracker">
        <DatasetTrackerView onHome={goHome} onOpenInExplorer={openInExplorer} initialSelectedAcc={trackerSelectedAcc}
          onSelectedAccChange={setTrackerSelected} />
      </ErrorBoundary>
    );
  }


  if (view === 'methodology') {
    return (
      <ErrorBoundary scope="page" onHome={goHome} key="methodology">
        <MethodologyView onHome={goHome} />
      </ErrorBoundary>
    );
  }

  if (view === 'verification') {
    return (
      <ErrorBoundary scope="page" onHome={goHome} key="verification">
        <VerificationView onHome={goHome} />
      </ErrorBoundary>
    );
  }

  // ── Gene nomenclature reference (dataset-agnostic reference page) ────
  if (view === 'nomenclature') {
    return (
      <ErrorBoundary scope="page" onHome={goHome} key="nomenclature">
        <NomenclatureView onHome={goHome} onSearchGene={searchGeneFromHub} />
      </ErrorBoundary>
    );
  }

  // ── Compare set (studies and populations side by side) ──────────────
  // Keyed by the view alone, not by its columns: removing a column must not
  // remount the view and drop the gene selection — the loader hook takes the
  // new list and keeps every column it already has.
  if (view === 'compare-set') {
    return (
      <ErrorBoundary scope="page" onHome={goHome} key="compare-set">
        <CompareSetView
          items={compareSetItems}
          onItemsChange={changeCompareSetItems}
          genes={compareSetGenes}
          onGenesChange={setCompareSetGenes}
          onHome={goHome}
          onOpenDataset={openInExplorer}
          onOpenLibrary={openLibraryPlain}
          headerRight={<><ShareAnalysisButton /><CompareSetButton onCompare={openCompareSet} onOpenLibrary={openLibraryPlain} /></>}
        />
      </ErrorBoundary>
    );
  }

  // ── Dataset library (browse the corpus) ─────────────────────────────
  // `openInExplorer` is the only way out of here into a dataset, so the library
  // crosses the same explorer-session seam as the reports, the tracker and the
  // deep links — it does not reimplement any part of the explorer position.
  if (view === 'library') {
    return (
      <ErrorBoundary scope="page" onHome={goHome} key="library">
        <DatasetLibrary
          onHome={goHome}
          // The default track is passed EXPLICITLY: the library opens a study
          // at its front door. An open naming no track keeps the current track
          // when the dataset is already active (the explorer position's rule),
          // which suits a report row but not a fresh look at a study record.
          onOpenInExplorer={(id) => openInExplorer(id, getDataset(id)?.defaultTrack)}
          onOpenTracker={(acc) => openTracker(acc)}
          onCompareSet={openCompareSet}
          initialSelectedId={libraryDatasetId}
          initialCategories={libraryCategories}
          // Keep the URL pointing at what is actually on screen. Both are
          // updates from INSIDE the library, so each leaves the other alone —
          // picking a study must not drop the scope you arrived with.
          onSelectedIdChange={setLibraryDataset}
          onCategoriesChange={setLibraryCategories}
        />
      </ErrorBoundary>
    );
  }

  // ── Landing hub (default view) ──────────────────────────────────────
  if (atHome) {
    return (
      <>
      <LandingHub
        onHome={goHome}
        datasets={listDatasets()}
        missingLink={missingLink}
        onEnterTool={enterTool}
        onSearch={searchFromHub}
        onOpenGene={(symbol) => searchGeneFromHub(symbol)}
        onOpenPathway={(pathwayId) => searchPathwayFromHub(pathwayId)}
        onOpenTracker={openTracker}
        onOpenLibrary={(categories) => openLibrary({ categories })}
        onOpenMethodology={openMethodology}
        onOpenVerification={openVerification}
        onOpenNomenclature={openNomenclature}
        onOpenLink={openLink}
        // Release notes open over the hub, where the link was pressed: no
        // detour into the explorer (and its default study's download), and
        // closing them leaves the reader where they were.
        onChangelog={() => setHubChangelog(true)}
        onCompareSet={openCompareSet}
      />
      {hubChangelog && (
        <Modal title="Changelog" onClose={() => setHubChangelog(false)} width="min(760px, 94vw)">
          <ErrorBoundary scope="page"><ChangelogTab /></ErrorBoundary>
        </Modal>
      )}
      </>
    );
  }

  // ── The explorer screen ─────────────────────────────────────────────
  // Every other view has its boundary; so does this one, so a throw in the
  // sidebar, the hero or the study line no longer blanks the page.
  return (
    <ErrorBoundary scope="page" onHome={goHome} key="explorer">
      <ExplorerShell
        screen={explorer.screen}
        onNavigate={navigateByUser}
        onHome={goHome}
        onOpenLibrary={openLibrary}
        onOpenCompareSet={openCompareSet}
        onOpenMethodology={openMethodology}
        onOpenTracker={openTracker}
        changelogOpen={showChangelog}
        setChangelogOpen={setShowChangelog}
        studyDetailsOpen={showStudyDetails}
        setStudyDetailsOpen={setShowStudyDetails}
      />
    </ErrorBoundary>
  );
}
