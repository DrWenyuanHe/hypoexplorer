// The explorer screen: the topbar, the load-error banner, the study line, the
// track sidebar, the hero with its contrast selector, the tabs and Compare, the
// loading overlay and the dataset-info panel.
//
// It draws from the explorer's `screen` (useExplorer.ts) and moves the explorer
// only through `onNavigate`, which App has already paired with the router's
// `supersede`: every control here is a user's own move, so it retires any link
// still landing first. The screen never sees the raw `navigate`.
//
// App mounts this only while the explorer is on screen, so its own state (the
// dataset-info panel) starts closed on each visit. The changelog and the
// "Study details & verification" disclosure are App's: the changelog closes
// when a visit ends, and the disclosure stays open as a reviewer steps from
// study to study through the library. The changelog opens in the same Modal
// the hub uses, over the explorer rather than in place of it.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, Dispatch, KeyboardEvent, SetStateAction } from 'react';
import { trackColor } from '../data/datasetMeta';
import { FONT_MONO, FONT_SANS } from '../styles/constants';
import { popDataFor } from '../data/trackData';
import { OriginExplanation } from '../common/OriginExplanation';
import { listDatasets } from '../data/datasets';
import { nomenclatureAuthorityForStoredDatasetSymbols } from '../data/nomenclature';
import { contrastArmCounts, contrastLabel, getActiveContrast, trackArmCounts } from '../data/contrasts';
import { sampleOrigin } from '../common/studyWording';
import { getCellSubname } from '../utils/format';
import { ErrorBoundary } from '../ErrorBoundary';
import { PopWarningBadge } from '../common/PopWarningBadge';
import { VersionBadge } from '../pwa/VersionBadge';
import { LoadingOverlay } from '../common/LoadingOverlay';
import { Modal } from '../common/Modal';
import { Spinner } from '../common/Spinner';
import { Skeleton } from '../common/Skeleton';
import { EmptyState } from '../common/EmptyState';
import { HandoffButton } from '../common/focusHandoff';
import { LoadFailed } from '../common/LoadFailed';
import { BrandLink } from '../common/BrandLink';
import { CellNavigator, trackNouns } from './CellNavigator';
import { EXPLORER_TABS, explorerTabAvailable } from './explorerTabs';
import type { NavigationIntent } from './explorerPosition';
import type { ExplorerScreen } from './useExplorer';
import { comparePair, openCompareView } from '../compare/compareView';
import type { CompareViewState } from '../utils/analysisState';
import { ArmPills, ArmVariesBadge, factsFromMeta } from '../common/StudyMetadata';
import { datasetExternalLinks } from '../utils/datasetLinks';
import { ShareAnalysisButton } from '../common/ShareAnalysisButton';
import { CompareSetButton } from '../compareset/CompareSetButton';
import { CompareSetToggle } from '../compareset/CompareSetToggle';
import { toggleItem, useCompareSet, type CompareSetItem } from '../compareset/compareSetStore';
import type { CompareSetRouteItem } from '../utils/appLinks';
import type { PopData } from '../types';
import type { VolcanoTableQuery } from '../gene-explorer/VolcanoTable';
import type { ContrastSlice } from '../gene-explorer/ContrastMatrix';
import type { GeneArrival } from '../gene-explorer/GeneExplorerTab';
import {
  ChangelogTab, CircadianTab, CompareTab, DatasetInfoPanel, DatasetVerificationContext, GeneExplorerTab,
  PathwayExplorerTab, QCTab,
} from '../appViews';
import '../common/headerControl.css';
import { useSelectionIndicator } from '../common/selectionIndicator';

// The hero's provenance controls (the paper link and Dataset info): one
// neutral bordered treatment, so neither reads as the view's one accent.
const HERO_LINK_STYLE: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 4, boxSizing: 'border-box', height: 22, padding: '0 8px',
  borderRadius: 6, fontSize: 11, fontWeight: 600, fontFamily: FONT_SANS, lineHeight: 1,
  textDecoration: 'none', whiteSpace: 'nowrap', cursor: 'pointer',
  border: '1px solid var(--border-dark)', background: 'var(--bg-panel)', color: 'var(--text-mono)',
};

/** What a track tab draws from: one track's data, under the dataset it belongs to. */
interface TrackBody {
  datasetId: string;
  trackId: string;
  popData: PopData;
  contrastSlices: ContrastSlice[];
}

export interface ExplorerShellProps {
  screen: ExplorerScreen;
  /** A user's own move: App retires any link still landing, then navigates. */
  onNavigate: (intent: NavigationIntent) => void;
  onHome: () => void;
  onOpenLibrary: (entry?: { datasetId?: string | null }) => void;
  onOpenCompareSet: (items: readonly CompareSetRouteItem[]) => void;
  onOpenMethodology: () => void;
  onOpenTracker: (acc?: string | null) => void;
  changelogOpen: boolean;
  setChangelogOpen: Dispatch<SetStateAction<boolean>>;
  studyDetailsOpen: boolean;
  setStudyDetailsOpen: Dispatch<SetStateAction<boolean>>;
}

export function ExplorerShell({
  screen, onNavigate: navigateByUser, onHome: goHome, onOpenLibrary: openLibrary, onOpenCompareSet: openCompareSet,
  onOpenMethodology: openMethodology, onOpenTracker: openTracker,
  changelogOpen: showChangelog, setChangelogOpen: setShowChangelog,
  studyDetailsOpen: showStudyDetails, setStudyDetailsOpen: setShowStudyDetails,
}: ExplorerShellProps) {
  const tabIndicator = useSelectionIndicator<HTMLDivElement>();
  const {
    dataset, contrast, contrasts: datasetContrasts, trackId: activeTrackId, tab: activeTab, isCompare,
    store, session, compare: compareView,
  } = screen;
  const {
    meta: datasetMeta, metaStatus, qc: datasetQC, qcStatus, getTrack, loadingTrack, loadingProgress, loadError, retry: retryLoad,
    pathwayStatus, retryPathways,
  } = store;
  const { genes: geneSelection, volcano, volcanoDisplay, pathway, cellSearch, setCellSearch } = session;
  const isQC = !isCompare && activeTab === 'qc';
  const compareViewHere = compareView.link;
  const openLibraryPlain = useCallback(() => openLibrary(), [openLibrary]);

  // The dataset-metadata panel (the hero's ⓘ button) — dataset-level provenance.
  const [showDatasetInfo, setShowDatasetInfo] = useState(false);
  // The volcano table's search, filter and sort. The Gene Explorer tab
  // remounts on every track switch; the reader's query should not.
  const volcanoTableMemory = useRef<VolcanoTableQuery | null>(null);

  // Selector rows bucketed by their authored `group` (adjacent runs preserve
  // manifest order; `null` = ungrouped, rendered as flat options).
  const contrastOptGroups = useMemo(() => {
    const out: Array<{ group: string | null; contrasts: typeof datasetContrasts }> = [];
    for (const c of datasetContrasts) {
      const g = c.group ?? null;
      const last = out[out.length - 1];
      if (last && last.group === g) last.contrasts.push(c);
      else out.push({ group: g, contrasts: [c] });
    }
    return out;
  }, [datasetContrasts]);

  // Build popData for the current track. Pass dataset + contrast so buildPopData
  // can expose resolved groups / groupSamples / sampleOrder. `getTrack`'s
  // identity changes with the cache, so this re-reads when a pathway sibling
  // hydrates after first paint.
  const popData = useMemo(
    () => popDataFor(getTrack(activeTrackId), dataset, contrast),
    [getTrack, activeTrackId, dataset, contrast],
  );

  // One popData slice per declared contrast (multi-contrast datasets only) —
  // the Gene Explorer's "Across comparisons" matrix reads a selected gene from
  // every angle of a factorial design at once. Cheap: the raw track is already
  // loaded, popCache memoizes per (raw, contrast), and the [] for
  // single-contrast datasets skips the transform entirely.
  const contrastSlices = useMemo(() => {
    if (datasetContrasts.length < 2) return [];
    const raw = getTrack(activeTrackId);
    if (!raw) return [];
    const out = [];
    for (const c of datasetContrasts) {
      const pd = popDataFor(raw, dataset, c);
      if (pd) out.push({ contrast: c, popData: pd });
    }
    return out;
  }, [datasetContrasts, getTrack, activeTrackId, dataset]);

  // A move to a track, a tab, a contrast or out of Compare is a request to SEE
  // it, so it closes the changelog that would otherwise keep covering it.
  const navigate = useCallback((intent: NavigationIntent) => {
    setShowChangelog(false);
    navigateByUser(intent);
  }, [navigateByUser, setShowChangelog]);
  const selectTrack = useCallback((trackId: string) => navigate({ type: 'track', trackId }), [navigate]);
  const selectTab = useCallback((tab: string) => navigate({ type: 'tab', tab }), [navigate]);
  const leaveCompare = useCallback(() => navigate({ type: 'leaveCompare' }), [navigate]);

  // Cross-tab action: merge a list of genes into the Gene Explorer selection
  // and switch to the Gene Explorer tab. Used by Pathway Explorer's
  // "Send leading-edge genes →" button. One press can add a whole leading
  // edge, so the selection as it was is handed to the Gene Explorer, which
  // offers it back (Undo) where the reader lands.
  const { addMany: addGenes } = geneSelection;
  const [geneArrival, setGeneArrival] = useState<GeneArrival | null>(null);
  const arrivalId = useRef(0);
  // Read through a ref so the callback keeps one identity as the selection changes.
  const genesNow = useRef(geneSelection.genes);
  genesNow.current = geneSelection.genes;
  const sendGenesToGeneExplorer = useCallback((genes: string[]) => {
    if (!genes?.length) return;
    const previous = [...genesNow.current];
    const have = new Set(previous);
    const added = new Set(genes.filter((g) => !have.has(g))).size;
    addGenes(genes);
    if (added > 0) {
      arrivalId.current += 1;
      setGeneArrival({ id: arrivalId.current, previous, added, onShown: () => setGeneArrival(null) });
    }
    navigateByUser({ type: 'tab', tab: 'gene' });
  }, [addGenes, navigateByUser]);

  // The track body on screen. While a switched-to track downloads, the body of
  // the track just left stays under the loading veil (inert, see the tab panel)
  // instead of the view blanking to a placeholder: the veil then reads as a
  // refresh of what is there. Only within one dataset; a new dataset starts
  // from the placeholder. The ref is written after each commit, so a render
  // that has no data yet still finds the last body that had some.
  const lastBody = useRef<TrackBody | null>(null);
  const liveBody = useMemo<TrackBody | null>(
    () => (popData ? { datasetId: dataset.id, trackId: activeTrackId, popData, contrastSlices } : null),
    [popData, dataset.id, activeTrackId, contrastSlices],
  );
  useEffect(() => { if (liveBody) lastBody.current = liveBody; }, [liveBody]);

  // The compare set, for the topbar's toggle — subscribed here so the toggle
  // follows a change made from any other surface. The toggle names the ACTIVE
  // track, which is how a single macaque population gets into the set.
  const compareSet = useCompareSet();
  const topbarItem = useMemo<CompareSetItem>(
    () => ({ datasetId: dataset.id, trackId: activeTrackId }),
    [dataset.id, activeTrackId],
  );
  const topbarInSet = compareSet.some((it) => it.datasetId === topbarItem.datasetId && it.trackId === topbarItem.trackId);
  // The set holds a study and a track, always in the study's default
  // comparison. With another one on screen the toggle says which it adds.
  const defaultContrast = useMemo(() => getActiveContrast(dataset), [dataset]);
  const onDefaultContrast = contrast?.id === defaultContrast?.id;

  const currentMeta = isCompare ? null : popData?.meta;
  const currentQC   = isCompare ? null : popData?.qc;

  const populations = datasetMeta?.populations || [];
  // The pair Compare opens on, from this dataset's own populations.
  const comparePops = useMemo(
    () => comparePair(dataset, datasetMeta?.populations ?? []),
    [dataset, datasetMeta],
  );
  // The populations Compare is showing, for the navigator to mark. Compare
  // reports its view (defaults left out) on mount and on every change; until
  // the first report of a visit, it is the view Compare opens on.
  const [reportedPops, setReportedPops] = useState<string[] | null>(null);
  const reportView = compareView.report;
  const reportCompareView = useCallback((link: CompareViewState) => {
    setReportedPops(link.pops ?? comparePops);
    reportView(link);
  }, [reportView, comparePops]);
  useEffect(() => { if (!isCompare) setReportedPops(null); }, [isCompare]);
  // Only the seed's track decides the pair (its genes do not), and the seed is
  // a fresh object on every render: the memo keys on the track id.
  const hasSeed = Boolean(compareView.seed);
  const seedTrack = compareView.seed?.trackId;
  const comparedTracks = useMemo(
    () => (isCompare
      ? reportedPops ?? openCompareView(
        compareViewHere, comparePops, hasSeed ? { trackId: seedTrack } : undefined, datasetMeta?.populations ?? [],
      ).pops
      : undefined),
    [isCompare, reportedPops, compareViewHere, comparePops, hasSeed, seedTrack, datasetMeta],
  );
  // Guard: getActiveContrast returns null for a (hypothetical) dataset authored
  // with no contrasts. Every registered dataset has one, so this never fires
  // today — but degrade gracefully (skip the hero chips) instead of crashing.
  const baselineGroup = contrast?.baseline;
  const caseGroup = contrast?.caseGroup;

  // Hero replicate counts follow the ACTIVE contrast's arms. The loaded track's
  // groupSamples (∩ samplesKept) is authoritative for factorial cells. While
  // the track downloads, an arm the metadata does not count for THIS track is a
  // dash, never the default track's number (the same rule as the QC table).
  // Compare draws no counts here. The tooltips name samples, so they need the
  // loaded track.
  const { nBaseline, nCase } = trackArmCounts(
    dataset, contrast, datasetMeta, activeTrackId, isCompare ? null : getTrack(activeTrackId),
  );
  const { baselineTitle, caseTitle } = contrastArmCounts(
    contrast, isCompare ? null : popData, datasetMeta, activeTrackId,
  );
  // The metadata counts genes for the default comparison only. Any other one
  // tests its own list, so its count is the one the plot shows, once loaded.
  const genesDetected = onDefaultContrast
    ? currentMeta?.nGenes || datasetMeta?.nGenes?.[activeTrackId]
    : popData?.de.length || undefined;

  const activeTrackColor = trackColor(datasetMeta, activeTrackId);

  // Dataset-level facts for the study bar, derived from the meta this shell has
  // already loaded. The library reads the same facts from the precomputed
  // catalog instead; factsFromMeta exists so both report identical numbers.
  const datasetFacts = useMemo(() => factsFromMeta(dataset, datasetMeta), [dataset, datasetMeta]);

  // Dataset-level external links (GEO/ArrayExpress · DOI · PubMed). The hero shows
  // the primary one inline; the full set lives in the DatasetInfoPanel.
  const datasetLinks = useMemo(() => datasetExternalLinks(dataset), [dataset]);
  const primaryLink = datasetLinks.find((l) => l.kind === 'repository') ?? datasetLinks[0] ?? null;

  const { singular: trackNoun, plural: trackPlural } = trackNouns(dataset);
  // The selected track failed and nothing is retrying it: the body says so and
  // offers the retry itself, rather than a placeholder that waits forever.
  const trackFailed = Boolean(loadError) && !popData && !loadingTrack && !isCompare && !isQC;
  // The QC tab says its own summary failed, and carries that retry itself.
  const qcFailedHere = isQC && qcStatus === 'failed';
  const heldBody = !liveBody && !trackFailed && lastBody.current?.datasetId === dataset.id ? lastBody.current : null;
  const body = liveBody ? { ...liveBody, held: false } : heldBody ? { ...heldBody, held: true } : null;
  // What the loading veil covers is the track's own content. The track's name,
  // its comparison and the tabs stay above it, readable and pressable, and
  // Quality control does not draw from the track file, so it gets no veil.
  const veiled = loadingTrack !== null && !isQC;
  const aboveVeil: CSSProperties | undefined = veiled ? { position: 'relative', zIndex: 51 } : undefined;

  // The tab bar is one tablist: arrows move between tabs, Home/End to the ends,
  // and Enter or Space opens the focused one (manual activation, because
  // opening a tab can load data).
  const visibleTabs = EXPLORER_TABS.filter(([id]) => explorerTabAvailable(dataset, activeTrackId, id));
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = visibleTabs.length - 1;
    const next = e.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : e.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
        : e.key === 'Home' ? 0 : e.key === 'End' ? last : null;
    if (next == null) return;
    e.preventDefault();
    tabRefs.current[visibleTabs[next][0]]?.focus();
  };

  return (
    <div className="explorer-shell" style={{ display: 'flex', flexDirection: 'column', background: 'var(--bg-app)', overflow: 'hidden' }}>
      {/* Slim topbar: logo and utilities on one row. The dataset, population
          and tab are named once each below it (study line, hero, active tab),
          so the topbar repeats none of them. */}
      <header className="site-header">
        <div className="site-header-row" style={{
          flexShrink: 0, background: 'var(--bg-panel)', borderBottom: '1px solid var(--border)',
          padding: '8px var(--site-header-padding)', display: 'flex', alignItems: 'center', minHeight: 44, gap: '8px 16px',
        }}>
          <BrandLink onHome={goHome} />
          <div className="site-header-controls" style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
            {/* Puts the ACTIVE track into the compare set — the way a single
                population joins a set of whole studies. The Compare pseudo-track
                is not a track, so it has no toggle. */}
            {!isCompare ? (
              <CompareSetToggle
                size="header"
                inSet={topbarInSet}
                name={activeTrackId === dataset.defaultTrack ? dataset.name : `${dataset.name} ${activeTrackId}`}
                comparison={onDefaultContrast ? undefined : contrastLabel(defaultContrast)}
                onToggle={() => toggleItem(topbarItem)}
              />
            ) : (
              // The toggle's place, kept: on a phone these controls are a 3 × 2
              // grid, and without it the other five would each move one cell
              // on the way into Compare. Takes no room on a wider header.
              <span className="explorer-header-slot" aria-hidden="true" />
            )}
            <CompareSetButton onCompare={openCompareSet} onOpenLibrary={openLibraryPlain} />
            <ShareAnalysisButton />
            <VersionBadge />
            <a href="#/methodology" className="header-control">
              Methods
            </a>
            <button type="button" onClick={() => setShowChangelog((c) => !c)} aria-pressed={showChangelog}
              className={showChangelog ? 'header-control header-control--on header-control--strong' : 'header-control'}>
              Changelog
            </button>
          </div>
        </div>
      </header>

      {/* Load error (pinned above body-row so it appears even on initial load failure) */}
      {loadError && (
        <div role="alert" style={{ padding: '8px 16px', background: 'var(--danger-bg)', borderBottom: '1px solid var(--danger-border)', fontSize: 12, display: 'flex', gap: 8, alignItems: 'flex-start', flexShrink: 0 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <span style={{ color: 'var(--danger-text)' }}>{loadError}</span>
            <OriginExplanation active />
          </div>
          {/* When the body already carries the retry (the selected track
              failed), the banner explains and the body acts: one button. */}
          {!trackFailed && !qcFailedHere && (
            <HandoffButton className="inline-action" onClick={retryLoad}>
              Try again
            </HandoffButton>
          )}
        </div>
      )}

      {/* Study line — the dataset's identity, on screen at every tab and in
          Compare mode, in ONE line: name, organism, modality and the design's
          arms. Region, preparation and the dataset's verification record sit
          behind the "Study details & verification" disclosure, so they stay one
          click away without stacking above the data on every view.
          Full width rather than inside the main column, because it describes the
          dataset and the sidebar beside it describes tracks within that dataset. */}
      <div className="explorer-study" style={{ flexShrink: 0, background: 'var(--bg-panel)', borderBottom: '1px solid var(--border)' }}>
      <div className="explorer-study-bar" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
        {/* The dataset name. With more than one dataset registered it is the
            way back into the library — the surface that can show a study's
            design and replicate counts before you commit to it. A
            single-dataset build has nothing to browse, so it stays text. */}
        {listDatasets().length > 1 ? (
          <button
            type="button"
            className="explorer-study-dataset"
            aria-label={`Active dataset: ${dataset.name}. Open it in the Dataset library to switch study`}
            title="Open this study in the Dataset library; every other study is one step back"
            onClick={() => openLibrary({ datasetId: dataset.id })}
          >
            <span className="explorer-study-dataset-name">{dataset.name}</span>
            <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
              style={{ flexShrink: 0 }}>
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
        ) : (
          <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-primary)' }}>{dataset.name}</span>
        )}
        {/* The hairline between groups belongs to the group after it
            (.explorer-study-group), so a group that wraps takes it along and
            the bar clips it at the row start: no hairline is left dangling. */}
        <span className="explorer-study-group">
          <span style={{ fontStyle: 'italic' }}>{dataset.organism}</span>
          <span>{dataset.modality}</span>
        </span>
        {/* Outside Compare this shows the DESIGN only: the hero below already
            carries N for the selected track, and a second dataset-level N beside
            it would read as a contradiction on any dataset whose tracks disagree
            — the macaque atlas is 3v3 on 55 populations and drops to an arm of 2
            on five.
            Compare mode has no hero pills, so there the count has nowhere else
            to live and this shows it. */}
        {baselineGroup && caseGroup && (
          <span className="explorer-study-group">
            <ArmPills
              size="sm"
              variant={isCompare ? 'counts' : 'design'}
              baseline={baselineGroup} caseGroup={caseGroup}
              nBaseline={datasetFacts.nBaseline} nCase={datasetFacts.nCase}
              nVaries={isCompare && datasetFacts.nVaries}
              trackNoun={dataset.trackNoun || 'track'}
            />
            {/* A contrast authored `exploratory` is one the source paper never
                ran — a re-analysis whose meaning does not follow from its arm
                names. That warning belongs beside the volcano the user is
                reading, not only inside the Dataset info modal, so it rides
                here, outside the disclosure: a scientific caveat is never
                folded away. Gated on the flag, NOT on description presence: a
                description can also annotate a faithful re-fit of the paper's
                own axis (e.g. the GSE135639 maturation contrasts), which must
                not be branded exploratory. */}
            {contrast?.description && contrast.exploratory && (
              // A <button>, not a <span title>: a title attribute on a
              // non-focusable element is unreachable by keyboard and by touch,
              // which would leave the actual explanation available only to a
              // mouse user hovering. This opens the full dataset record, where
              // the contrast row carries the same text as readable content.
              <button
                type="button"
                className="explorer-study-caveat"
                onClick={() => setShowDatasetInfo(true)}
                title={contrast.description}
                aria-label={`Exploratory comparison. ${contrast.description} Open the full dataset record.`}
              >
                exploratory comparison
              </button>
            )}
            {!isCompare && datasetFacts.nVaries && (
              <ArmVariesBadge
                trackNoun={dataset.trackNoun || 'track'}
                fontSize={10}
                title={`Replicate counts differ across this study's ${trackNoun}s. The counts beside the ${trackNoun} name are for the selected one.`}
              />
            )}
          </span>
        )}
        <span className="explorer-study-actions" style={{ marginLeft: 'auto', paddingLeft: 12, display: 'flex', alignItems: 'center', gap: 12 }}>
          <button type="button" className="explorer-study-toggle"
            aria-expanded={showStudyDetails} aria-controls="explorer-study-details"
            onClick={() => setShowStudyDetails((open) => !open)}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 4,
              fontSize: 11.5, fontWeight: 600, color: 'var(--text-mono)', background: 'none',
              border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit',
            }}>
            Study details &amp; verification
            <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
              className="motion-chevron" style={{ flexShrink: 0 }}>
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
        </span>
      </div>

      {/* Mounted only while open, so the collapsed line costs no layout. The
          verification record is the same component the explorer always showed. */}
      {showStudyDetails && (
        <div id="explorer-study-details" className="explorer-study-details motion-reveal" style={{ borderTop: '1px solid var(--border)' }}>
          <dl className="explorer-study-facts" style={{
            margin: 0, padding: '7px 24px', display: 'flex', flexWrap: 'wrap', gap: '4px 18px',
            fontSize: 11.5, color: 'var(--text-primary)',
          }}>
            {([
              ['Organism', dataset.organism],
              ['Modality', dataset.modality],
              ['Region', sampleOrigin(dataset, datasetFacts.trackLabel).place],
              ['Preparation', dataset.preparation],
            ] as const).filter(([, value]) => Boolean(value)).map(([term, value]) => (
              <div key={term} style={{ display: 'flex', gap: 5 }}>
                <dt style={{ color: 'var(--text-muted)' }}>{term}</dt>
                <dd style={{ margin: 0, fontStyle: term === 'Organism' ? 'italic' : undefined }}>{value}</dd>
              </div>
            ))}
          </dl>
          <DatasetVerificationContext key={dataset.id} datasetId={dataset.id} contrastId={contrast?.id} trackId={activeTrackId} />
        </div>
      )}
      </div>

      {/* Body row — sidebar + main */}
      <div className="explorer-body" style={{ flex: 1, display: 'flex', minHeight: 0, position: 'relative' }}>
        {/* Sidebar — cell navigator */}
        <CellNavigator
          dataset={dataset}
          meta={datasetMeta}
          failed={metaStatus === 'failed'}
          onRetry={retryLoad}
          populations={populations}
          activeTrackId={activeTrackId}
          isCompare={isCompare}
          comparedTracks={comparedTracks}
          search={cellSearch}
          onSearchChange={setCellSearch}
          onSelectTrack={selectTrack}
          onLeaveCompare={leaveCompare}
        />

        {/* Main column, and the skip link's target */}
        <main className="explorer-content" style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, position: 'relative' }}>
          {/* Accent strip: the active track's colour. Compare has no single
              track, so it has no strip. */}
          {!isCompare && (
            <div aria-hidden="true" style={{ height: 4, flexShrink: 0, background: activeTrackColor, ...aboveVeil }} />
          )}

          {/* Hero. Single-track mode carries the track, its arms, the contrast
              selector and the detected-gene count; Compare mode is one slim
              line, because the populations it compares are chosen right below. */}
          <div className={isCompare ? 'explorer-hero explorer-hero--compare' : 'explorer-hero'} style={{
            flexShrink: 0, background: 'var(--bg-panel)', borderBottom: '1px solid var(--border)',
            padding: isCompare ? '5px 20px' : '8px 20px', display: 'flex', alignItems: 'center',
            gap: isCompare ? 12 : '8px 18px', flexWrap: 'wrap', ...aboveVeil,
          }}>
            {isCompare ? (
              <h1 style={{
                margin: 0, fontFamily: FONT_SANS, fontSize: 11, fontWeight: 700, letterSpacing: '0.08em',
                textTransform: 'uppercase', color: 'var(--text-mono)',
              }}>
                Compare {trackPlural}
              </h1>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <span aria-hidden="true" style={{
                  width: 11, height: 11, borderRadius: '50%',
                  background: activeTrackColor,
                  boxShadow: `0 0 0 3px ${activeTrackColor}20`,
                  flexShrink: 0,
                }} />
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '0 10px', flexWrap: 'wrap', minWidth: 0 }}>
                  <h1 style={{
                    margin: 0, fontFamily: FONT_MONO, fontSize: 20, fontWeight: 700,
                    lineHeight: 1.15, color: 'var(--text-primary)', letterSpacing: '-0.02em',
                  }}>
                    {activeTrackId}
                  </h1>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {[getCellSubname(activeTrackId, datasetMeta?.labels), datasetMeta?.types?.[activeTrackId]].filter(Boolean).join(' · ')}
                  </div>
                </div>
              </div>
            )}

            {!isCompare && baselineGroup && caseGroup && (
              <>
                {/* Comparison selector — only when the dataset declares >1
                    comparison. Single-comparison datasets render nothing here
                    (unchanged UX). It comes BEFORE the arm pills: the pills
                    are its consequence (they name the arms of the comparison
                    it selects), so the cause reads first.
                    Comparisons sharing an authored `group` (the axes of a
                    factorial design — diet effect vs maturation) render under
                    one <optgroup>, so the 2×2's structure is visible in the
                    selector itself; ungrouped ones stay flat. */}
                {datasetContrasts.length > 1 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{
                      fontSize: 10, fontWeight: 700, letterSpacing: '0.1em',
                      textTransform: 'uppercase', color: 'var(--text-muted)',
                    }}>
                      Comparison
                    </span>
                    <select
                      aria-label="Active comparison"
                      className="explorer-field"
                      value={contrast?.id ?? ''}
                      onChange={(e) => navigate({ type: 'contrast', contrastId: e.target.value })}
                      style={{
                        fontSize: 12, fontFamily: FONT_MONO,
                        color: 'var(--text-primary)', background: 'var(--bg-panel)',
                        borderWidth: 1, borderStyle: 'solid', borderRadius: 6,
                        padding: '3px 8px', cursor: 'pointer',
                      }}>
                      {contrastOptGroups.map((og) => og.group === null
                        ? og.contrasts.map((c) => (
                          <option key={c.id} value={c.id} title={c.description}>{c.label}</option>
                        ))
                        : (
                          <optgroup key={og.group} label={og.group}>
                            {og.contrasts.map((c) => (
                              <option key={c.id} value={c.id} title={c.description}>{c.label}</option>
                            ))}
                          </optgroup>
                        ))}
                    </select>
                  </div>
                )}
                {/* Low-power warning judged on the ACTIVE comparison's arm
                    counts (a factorial cell comparison can be 3v4 while the
                    pooled track is 8v9, and vice versa). The badge itself
                    stays silent when both arms have ≥3 replicates. */}
                <ArmPills
                  size="lg"
                  baseline={baselineGroup} caseGroup={caseGroup}
                  nBaseline={nBaseline} nCase={nCase}
                  baselineTitle={baselineTitle} caseTitle={caseTitle}
                  after={currentQC && (
                    <PopWarningBadge
                      nNormal={nBaseline ?? undefined}
                      nObese={nCase ?? undefined}
                      samplesKept={currentQC.samplesKept}
                    />
                  )}
                />
                {/* The count is a figure (ink, mono); the words around it are
                    prose (muted, sans). Not Signal Orange: that marks the one
                    active element, and this is a readout. */}
                <div style={{ fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                  <strong style={{ fontFamily: FONT_MONO, color: 'var(--text-primary)', fontWeight: 600, fontSize: 13 }}>
                    {/* "–" while the count is unknown: a 0 would claim an empty track. */}
                    {genesDetected?.toLocaleString() ?? '–'}
                  </strong>
                  {' '}{dataset.featureLabel?.toLowerCase() || 'gene'}s detected
                </div>
              </>
            )}

            {/* Dataset provenance, in both modes as compact controls: the
                primary external link inline, and the ⓘ button for the full
                DatasetInfoPanel. Organism and modality live in the study line
                above, which is on screen at every tab. */}
            <div className="explorer-hero-links" style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {primaryLink && (
                <a href={primaryLink.href} target="_blank" rel="noopener noreferrer" title={primaryLink.title}
                  className="explorer-hero-link" style={HERO_LINK_STYLE}>
                  {primaryLink.label}
                  <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8" /></svg>
                </a>
              )}
              <button type="button" onClick={() => setShowDatasetInfo(true)}
                className="explorer-hero-link" style={HERO_LINK_STYLE}>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><circle cx="12" cy="7.5" r="0.6" fill="currentColor" /></svg>
                Dataset info
              </button>
            </div>
          </div>

          {/* Content */}
          {isCompare ? (
            <div className="explorer-compare" style={{ flex: 1, overflow: 'hidden' }}>
              <ErrorBoundary key={`compare-${dataset.id}`}>
                {/* Compare loads its populations itself, as track columns (see
                    ../data/trackColumns): each has its own loading / failed /
                    Retry state, and none drives the global overlay.
                    It waits for THIS dataset's meta: a `/compare` link lands in
                    the same render as the dataset switch, when the store's meta
                    is still null, and CompareTab takes its starting selection
                    once — mounting early chose populations the dataset lacks. */}
                {datasetMeta ? (
                  <CompareTab key={compareView.epoch} meta={datasetMeta} dataset={dataset} contrast={contrast}
                    defaultPops={comparePops}
                    initialView={compareViewHere} seed={compareView.seed} onViewChange={reportCompareView} />
                ) : metaStatus === 'failed' ? (
                  <div style={{ padding: '12px 24px' }}><LoadFailed variant="block" what={`the ${trackPlural}`} onRetry={retryLoad} /></div>
                ) : (
                  <div role="status" className="motion-delayed" style={{ padding: 24 }}><Spinner size={14} label={`Loading ${trackPlural}…`} /></div>
                )}
              </ErrorBoundary>
            </div>
          ) : (
            <>
              {/* The tab bar is there for every track view, loaded or not: a
                  switch to a track that still has to download keeps the bar
                  (and the reader's place in it) and only the panel below it
                  waits. */}
              <div className="explorer-tabs motion-indicator" ref={tabIndicator} role="tablist" aria-label="Explorer views" style={{
                flexShrink: 0, background: 'var(--bg-panel)', borderBottom: '1px solid var(--border)',
                display: 'flex', padding: '0 16px', ...aboveVeil,
              }}>
                {/* Which tabs this dataset/track can answer is now one rule in
                    explorerTabs — shared with the router, so a `.../<tab>` deep
                    link can never open a tab this bar would not have rendered
                    (a Pathway Explorer with no enrichment behind it, a Circadian
                    tab for a track with no time course). */}
                {visibleTabs.map(([id, label], index) => (
                  <button type="button" key={id} role="tab" id={`explorer-tab-${id}`}
                    ref={(el) => { tabRefs.current[id] = el; }}
                    aria-selected={activeTab === id} aria-controls="explorer-tabpanel"
                    tabIndex={activeTab === id ? 0 : -1}
                    onClick={() => selectTab(id)}
                    onKeyDown={(e) => onTabKeyDown(e, index)}
                    className={activeTab === id ? 'tab-btn tab-btn--active' : 'tab-btn'}>
                    <span className="bold-stable" data-text={label}>{label}</span>
                  </button>
                ))}
              </div>

              {/* Keyed by tab, so a new tab fades in. A new track does not:
                  walking the track list (often with the arrow keys) would
                  blank the plot to nothing and fade it back on every step,
                  and the volcano redraws in place by design (DESIGN.md §7).
                  The tab bodies below are still keyed by track. */}
              <div className="motion-fade explorer-tab-content" key={activeTab}
                id="explorer-tabpanel" role="tabpanel" aria-labelledby={`explorer-tab-${activeTab}`}
                // A body held from the track just left is a picture of it, not
                // a control surface: nothing in it takes focus or a press.
                inert={(activeTab !== 'qc' && body?.held) || undefined}
                style={{ flex: 1, overflow: 'hidden' }}>
                {activeTab === 'qc' ? (
                  <ErrorBoundary key={`qc-${dataset.id}`}>
                    <QCTab onSelectTrack={selectTrack} qcData={datasetQC} qcStatus={qcStatus} onRetry={retryLoad}
                      meta={datasetMeta} metaStatus={metaStatus} dataset={dataset} contrast={contrast} getTrack={getTrack} />
                  </ErrorBoundary>
                ) : !body ? (
                  trackFailed ? (
                    <EmptyState
                      style={{ height: '100%', boxSizing: 'border-box' }}
                      title={`Could not load this ${trackNoun}.`}
                      hint={`The ${trackNoun}'s data did not arrive. The message above says why, when it is known.`}
                      action={(
                        <HandoffButton className="btn" onClick={retryLoad}
                          style={{ fontSize: 12, padding: '5px 14px' }}>
                          Try again
                        </HandoffButton>
                      )}
                    />
                  ) : (
                    // The placeholder holds the content's shape; the loading overlay
                    // above it carries the one spinner and the progress, so the two
                    // never stack. Its name is still announced.
                    <div role="status" aria-label={`Loading ${trackNoun} data…`} className="motion-delayed"
                      style={{ height: '100%', minHeight: 200, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 'var(--sp-3)', padding: 'var(--sp-4)', position: 'relative' }}>
                      <div style={{ display: 'flex', gap: 'var(--sp-2)', alignItems: 'center' }}>
                        <Skeleton width={300} height={32} radius="var(--r-md)" />
                        <Skeleton width={90} height={24} radius="var(--r-md)" />
                      </div>
                      <Skeleton height="auto" style={{ flex: 1, minHeight: 120 }} />
                    </div>
                  )
                ) : activeTab === 'gene' ? (
                  <ErrorBoundary key={`gene-${dataset.id}-${body.trackId}`}>
                    <GeneExplorerTab
                      geneSelection={geneSelection}
                      volcano={volcano}
                      volcanoDisplay={volcanoDisplay}
                      popData={body.popData}
                      contrastSlices={body.contrastSlices}
                      nomenclatureAuthority={nomenclatureAuthorityForStoredDatasetSymbols(dataset)}
                      volcanoTableMemory={volcanoTableMemory}
                      arrival={geneArrival}
                    />
                  </ErrorBoundary>
                ) : activeTab === 'circadian' ? (
                  <ErrorBoundary key={`circadian-${dataset.id}-${body.trackId}`}>
                    <CircadianTab
                      dataset={dataset}
                      trackId={body.trackId}
                      initialGene={geneSelection.genes[0]}
                    />
                  </ErrorBoundary>
                ) : (
                  <ErrorBoundary key={`pathway-${body.trackId}`}>
                    <PathwayExplorerTab
                      pathway={pathway}
                      popData={body.popData}
                      pathwayStatus={pathwayStatus}
                      onRetryPathways={retryPathways}
                      contrastSlices={body.contrastSlices}
                      onSendGenesToGeneExplorer={sendGenesToGeneExplorer}
                    />
                  </ErrorBoundary>
                )}
              </div>
            </>
          )}

          {/* Loading overlay: covers the content only. The track list beside
              it, the hero and the tabs above it stay live, so a misclicked
              multi-megabyte track can be left for another without waiting for
              it. It sits here, not in the tab panel: a held body makes that
              panel inert, which would silence the loading message. */}
          {veiled && (
            <LoadingOverlay
              message={`Loading ${datasetMeta?.labels?.[loadingTrack] || loadingTrack}…`}
              progress={loadingProgress}
            />
          )}
        </main>
      </div>

      {showChangelog && (
        <Modal title="Changelog" onClose={() => setShowChangelog(false)} width="min(760px, 94vw)">
          <ErrorBoundary scope="page"><ChangelogTab /></ErrorBoundary>
        </Modal>
      )}

      {showDatasetInfo && (
        <DatasetInfoPanel
          dataset={dataset}
          meta={datasetMeta}
          contrasts={datasetContrasts}
          activeContrast={contrast}
          onClose={() => setShowDatasetInfo(false)}
          onOpenMethods={() => { setShowDatasetInfo(false); openMethodology(); }}
          onOpenTracker={(acc) => { setShowDatasetInfo(false); openTracker(acc ?? null); }}
        />
      )}
    </div>
  );
}
