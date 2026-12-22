// The cross-study table the gene page and the pathway page share: one term's
// tracks grouped by research area, the areas with the most significant tracks
// first and each with its own tally. Every row names the comparison (its first
// group in bold, the group the change describes), the population and its
// source, a bar on one shared axis for size and sign, the change in words and
// figures (which opens the page's preview), the q-value and call, and the
// study's actions: the library record, the explorer at that track, and the
// compare set. The tracks at raw p < 0.05 lead: FDR survivors first, labelled
// FDR < 0.05, then the nominal ones, labelled p < 0.05 only and never counted
// as significant. The rest are one toggle away: the toggle sits at the head of
// the table, beside the listing choice, so pressing it never moves it.
//
// What differs between a gene and a pathway (the effect's name and words, the
// preview, the Open link's tab and the help text) comes in as props; what
// leads, the order and the counts come from statistics/crossStudyListing.

import { useId, useMemo } from 'react';
import type { ReactNode } from 'react';
import { datasetCategory, DATASET_CATEGORIES } from '../data/datasets';
import type { DatasetCategory } from '../data/datasets';
import { libraryHref } from '../utils/appLinks';
import { fmtFDR } from '../utils/format';
import { LOW_POWER_EXPLANATION } from '../utils/qcFlags';
import { directionTextColor } from '../statistics/direction';
import { noneLeads, leadingTracks } from '../statistics/listingWords';
import { DEFAULT_FDR_CUTOFF, NOMINAL_P_CUTOFF, type SignificanceTier } from '../statistics/policy';
import { listCrossStudy, type ListingKeys, type Listed } from '../statistics/crossStudyListing';
import { TierLabel } from '../statistics/TierLabel';
import { useListingMode, type ListingMode } from '../statistics/listingModeStore';
import { ListingModeToggle, QTerm } from '../statistics/ListingModeToggle';
import { CompareSetToggle } from '../compareset/CompareSetToggle';
import { toggleItem, useCompareSet } from '../compareset/compareSetStore';
import { useEntryMemory } from '../common/entryMemory';
import { LoadFailed } from '../common/LoadFailed';
import { SwapLabel } from '../common/SwapLabel';
import { FoldCaret } from '../common/FoldCaret';
import type { Dataset, Direction, ResolvedContrast } from '../types';
// The card, notes, verdict and screen-reader-only header styles live with the
// search portal cards; a page opened directly by its link loads them from here.
import '../search/search.css';

/** What the table needs of a track row (TrackRow, PathwayTrackRow). */
export interface AreaTableTrack {
  trackId: string;
  label: string;
  direction: Direction;
  tier: SignificanceTier;
  significant: boolean;
  lowPower?: boolean;
}

/** What the table needs of a study's group (DatasetGroup, PathwayDatasetGroup). */
export interface AreaTableGroup<R extends AreaTableTrack> {
  dataset: Dataset;
  contrast: ResolvedContrast | null;
  tracks: R[];
  /** No track of the study could be read. */
  error?: boolean;
  /** With `error` or `failedTracks`: false when asking again cannot change any failure. */
  retryable?: boolean;
  /** Tracks of the study that could not be read: a study with rows and failed tracks is partial. */
  failedTracks?: number;
}

/** The tallies the help text reads. */
export interface AreaTableCounts {
  significant: number;
  up: number;
  down: number;
  /** Tracks at raw p < 0.05 that fail FDR. */
  nominal: number;
  /** Research areas with at least one FDR survivor. */
  areasSignificant: number;
}

export interface StudyAreaTableProps<R extends AreaTableTrack, G extends AreaTableGroup<R>> {
  /** The page the table is on ("gene:POMC"): the history entry remembers what was opened on it. */
  page: string;
  groups: G[];
  keys: ListingKeys<R>;
  /** What a nominal result is not corrected for. */
  kind: 'gene' | 'pathway';
  /** The verdict's verb: "Significant", "Enriched". */
  verdictWord: string;
  /** The direction key's two ends, read "in the first group". */
  directionWords: { down: string; up: string };
  /** The change in words, coloured by direction: also each closed area's "Top". */
  phrase: (track: R, contrast: ResolvedContrast | null) => string;
  /** The change cell: the phrase and figures, inside the page's preview. */
  effectCell: (row: Listed<G, R>, phrase: ReactNode) => ReactNode;
  /** Marks after the population name (a renamed symbol, say). */
  populationMarks?: (row: Listed<G, R>) => ReactNode;
  /** The row's "Open →" link into the explorer. */
  openLink: (row: Listed<G, R>) => ReactNode;
  /** The listing choice's (?) content. */
  help: (counts: AreaTableCounts) => ReactNode;
  /** Said when no selected study measures the term. */
  notMeasured: ReactNode;
  /** Said under the failed studies' names: the term may be there. */
  failedDetail: ReactNode;
  /** Said when nothing could be found where the studies loaded: "the tracks that loaded" or "any selected study that loaded". */
  missingIn: (where: string) => ReactNode;
  /** How to read the bars, given the shared axis bound: behind the table's (?), after `help`. */
  axisNote: (bound: number) => ReactNode;
  /** Runs the report's query again, for the studies whose data did not load. */
  onRetry?: () => void;
}

interface AreaGroup<G, R> {
  category: DatasetCategory;
  /** The rows the table shows for this area, in the listing's order. */
  rows: Listed<G, R>[];
  significant: number;
  /** Tracks at raw p < 0.05 that fail FDR: labelled, never counted as significant. */
  nominal: number;
  up: number;
  down: number;
}

/**
 * The research areas, each its own cross-study listing over the area's
 * studies. `showRest`: list every measured track; otherwise only the tracks
 * that lead in the mode, and an area with none is left out.
 */
function areaGroups<R extends AreaTableTrack, G extends AreaTableGroup<R>>(
  groups: G[], keys: ListingKeys<R>, mode: ListingMode, showRest: boolean,
): AreaGroup<G, R>[] {
  const byArea = new Map<DatasetCategory, G[]>();
  for (const group of groups) {
    const category = datasetCategory(group.dataset.id);
    byArea.set(category, [...(byArea.get(category) ?? []), group]);
  }
  return [...byArea].flatMap(([category, inArea]): AreaGroup<G, R>[] => {
    const { lead, rest, tracks, nominal } = listCrossStudy(inArea, mode, keys, 'significance');
    const rows = showRest ? [...lead, ...rest] : lead;
    if (rows.length === 0) return [];
    return [{ category, rows, significant: tracks.fdr, nominal: nominal?.tracks ?? 0, up: tracks.up, down: tracks.down }];
    // The areas that lead keep one order whether or not the rest is listed
    // (their row counts differ between the two, and must not reshuffle them);
    // the areas with nothing leading follow, the most measured first.
  }).sort((a, b) => b.significant - a.significant || b.nominal - a.nominal
    || (a.significant + a.nominal === 0 ? b.rows.length - a.rows.length : 0)
    || DATASET_CATEGORIES.indexOf(a.category) - DATASET_CATEGORIES.indexOf(b.category));
}

/** The comparison, first group in bold: the group the change describes. */
function Comparison({ contrast }: { contrast: ResolvedContrast | null }) {
  if (!contrast) return <>–</>;
  return <><b className="report-de-first">{contrast.caseGroup.label}</b> vs {contrast.baseline.label}</>;
}

/** Where the shared axis stops growing, so one extreme change does not flatten every other bar. */
const AXIS_MAX = 8;

/** How many study names a failure's sentence gives before the rest fold away under it. */
const NAMED_STUDIES = 3;

/**
 * Studies that did not load, or not whole. The sentence counts them and names
 * a few; a long list (every study, when the data host is out of reach) waits
 * behind a disclosure instead of filling the page. One name past the limit is
 * simply given: "and 1 more" would take its room.
 */
function UnreadStudies({ what, studies, detail, onRetry, retryLabel }: {
  /** The count, before the names: "3 selected studies". */
  what: string;
  studies: readonly Dataset[];
  detail: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  const names = studies.map((d) => d.name);
  const folded = names.length > NAMED_STUDIES + 1;
  const named = folded ? `${names.slice(0, NAMED_STUDIES).join(', ')} and ${names.length - NAMED_STUDIES} more` : names.join(', ');
  return (
    <div className="portal-note">
      <LoadFailed what={<>{what} ({named})</>} detail={detail} onRetry={onRetry} retryLabel={retryLabel} />
      {folded && (
        <details className="report-de-unread">
          <summary className="disclosure-summary">
            <span className="motion-chevron motion-chevron--side" aria-hidden="true">▾</span> Name all {names.length} studies
          </summary>
          <ul>{studies.map((d) => <li key={d.id}>{d.name}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

export function StudyAreaTable<R extends AreaTableTrack, G extends AreaTableGroup<R>>({
  page, groups, keys, kind, verdictWord, directionWords, phrase, effectCell, populationMarks, openLink,
  help, notMeasured, failedDetail, missingIn, axisNote, onRetry,
}: StudyAreaTableProps<R, G>) {
  const mode = useListingMode();
  const nominalMode = mode === 'nominal';
  // What the table leads with: the FDR survivors and, in the p < 0.05 listing,
  // the nominal tracks after them, labelled.
  const { lead, tracks, datasets, nominal: nominalCounts } = useMemo(
    () => listCrossStudy(groups, mode, keys, 'significance'),
    [groups, mode, keys],
  );
  const nominal = nominalCounts?.tracks ?? 0;
  const measured = groups.filter((g) => g.tracks.length > 0);
  // A study whose data did not load says nothing about the term, so it is
  // named rather than counted as not measuring it.
  const failed = groups.filter((g) => g.error);
  // A partial study (some tracks read, some not) keeps its rows and names the
  // rest, so a partial answer never reads as the whole study's.
  const partial = groups.filter((g) => !g.error && g.failedTracks);
  // Try again only where asking again could change something: a refused or
  // cached-unusable table reads the same on every retry.
  const retryFor = (list: G[]) => (list.some((g) => g.retryable !== false) ? onRetry : undefined);
  const failedNote = failed.length > 0 && (
    <UnreadStudies
      what={`${failed.length} selected ${failed.length === 1 ? 'study' : 'studies'}`}
      studies={failed.map((g) => g.dataset)}
      detail={failedDetail}
      onRetry={retryFor(failed)} />
  );
  const unreadTracks = partial.reduce((n, g) => n + (g.failedTracks ?? 0), 0);
  const partialNote = partial.length > 0 && (
    <UnreadStudies
      what={`${unreadTracks} ${unreadTracks === 1 ? 'track' : 'tracks'} of ${partial.length === 1 ? 'a selected study' : `${partial.length} selected studies`}`}
      studies={partial.map((g) => g.dataset)}
      // "The rows below" only when there are rows: with none, the empty state stands alone.
      detail={<>{failedDetail}{measured.length > 0 ? ' The rows below are from the tracks that loaded.' : ''}</>}
      onRetry={retryFor(partial)}
      retryLabel={failed.length > 0 ? 'Try loading the missing tracks again' : undefined} />
  );
  const significantCount = tracks.fdr;
  const studiesSignificant = datasets.fdr;
  const { up, down } = tracks;
  const areasSignificant = new Set(lead.filter((r) => r.track.tier === 'fdr').map((r) => datasetCategory(r.group.dataset.id))).size;
  // "Show all" and the folds are still there when Back returns to this page.
  const [opened, setOpened] = useEntryMemory(page);
  const showAll = opened.all ?? false;
  // With nothing to lead with, the measured tracks are the table.
  const showRest = showAll || lead.length === 0;
  const areas = useMemo(() => areaGroups(groups, keys, mode, showRest), [groups, keys, mode, showRest]);
  // The rows "Show all" adds, so they can fade in together under the lead.
  const leadKeys = useMemo(() => new Set(lead.map((r) => `${r.group.dataset.id}:${r.track.trackId}`)), [lead]);
  const appended = showAll && lead.length > 0;
  // Areas measured here with nothing to lead with, named in one line instead of drawn empty.
  const quietAreas = useMemo(() => {
    if (showRest) return [];
    const shown = new Set(areas.map((a) => a.category));
    return [...new Set(measured.map((g) => datasetCategory(g.dataset.id)))]
      .filter((c) => !shown.has(c))
      .sort((a, b) => DATASET_CATEGORIES.indexOf(a) - DATASET_CATEGORIES.indexOf(b));
  }, [showRest, areas, measured]);
  // One axis for every bar on the page: |effect| rounded up, 1 to 8. Taken over
  // every measured track of the selection, listed or not, so choosing a listing
  // or "Show all" never rescales the bars already on screen.
  const bound = useMemo(() => {
    let largest = 0;
    for (const g of groups) for (const t of g.tracks) largest = Math.max(largest, Math.abs(keys.effect(t)) || 0);
    return Math.min(AXIS_MAX, Math.max(1, Math.ceil(largest)));
  }, [groups, keys]);
  const isCut = (track: R) => Math.abs(keys.effect(track)) > bound;
  const anyCut = areas.some((a) => a.rows.some((r) => isCut(r.track)));
  const anyLowPower = areas.some((a) => a.rows.some((r) => r.track.lowPower));
  const compareSet = useCompareSet();
  // Each area folds. An area with a track the table leads with starts open; one
  // without (listed by "Show all") starts closed, unless nothing leads at all.
  const areaKey = (area: AreaGroup<G, R>) => `area:${area.category}`;
  const isOpen = (area: AreaGroup<G, R>) => opened[areaKey(area)] ?? (area.significant + area.nominal > 0 || lead.length === 0);
  const toggleArea = (area: AreaGroup<G, R>) => setOpened(areaKey(area), !isOpen(area));
  const areasId = useId();

  if (measured.length === 0) {
    if (failed.length === 0 && partial.length === 0) return <p className="portal-note">{notMeasured}</p>;
    // Something could not be read: no track is not evidence that the term is absent there.
    return (
      <>
        {failed.length < groups.length && (
          <p className="portal-note">{missingIn(partial.length > 0 ? 'the tracks that loaded' : 'any selected study that loaded')}</p>
        )}
        {failedNote}
        {partialNote}
      </>
    );
  }

  return (
    <>
      {failedNote}
      {partialNote}
      {/* One line: the verdict, the direction key, then "Show all" beside the
          listing switch. The tallies the area headers repeat and how to read a
          row sit behind the switch's (?). */}
      <div className="report-de-head">
        <p className="portal-verdict">
          {verdictWord} in <b>{studiesSignificant}</b> of <b>{measured.length}</b> studies
          <span className="portal-cutoff"> (FDR &lt; {DEFAULT_FDR_CUTOFF})</span>
        </p>
        {/* The spaces keep the words apart for a screen reader; the flex gap spaces them on screen. */}
        <span className="report-de-key">
          <span style={{ color: directionTextColor('down', 'fdr') }}>◀ {directionWords.down}</span>{' '}
          <span aria-hidden="true" className="report-de-key-rule" />{' '}
          <span style={{ color: directionTextColor('up', 'fdr') }}>{directionWords.up} ▶</span>{' '}
          <span>in the first group</span>
        </span>
        <div className="report-de-mode">
          {/* At the head of the table, so the rows it adds or removes are all below it and the control stays under the pointer. */}
          {lead.length > 0 && tracks.measured > lead.length && (
            <button type="button" className="search-more" aria-expanded={showAll} onClick={() => setOpened('all', !showAll)}>
              <SwapLabel on={showAll} onLabel={`Show only the ${leadingTracks(mode, lead.length)}`} offLabel={`Show all ${tracks.measured} measured tracks`} />
            </button>
          )}
          {/* How to read the bars goes with how to read the rows: behind the one (?), not under the table. */}
          <ListingModeToggle kind={kind} helpLabel="About this table"
            help={<>{help({ significant: significantCount, up, down, nominal, areasSignificant })}<p className="report-de-axis">{axisNote(bound)}</p></>} />
        </div>
      </div>
      {nominal === 0 && significantCount === 0 && (
        nominalMode
          ? <p className="portal-note">No track reaches p &lt; {NOMINAL_P_CUTOFF}. Every measured track is listed, lowest p first.</p>
          : <p className="portal-note">No track reaches FDR &lt; {DEFAULT_FDR_CUTOFF}. Every measured track is listed, lowest FDR first.</p>
      )}

      <div className="report-de-areas">
        {areas.map((area, areaIndex) => {
          const open = isOpen(area);
          const bodyId = `${areasId}-${areaIndex}`;
          const top = area.rows[0];
          return (
          <div key={area.category} className="report-de-area portal-table-wrap" data-open={open || undefined}>
            <table className="report-de-table" data-area={area.category}>
              <caption>
                <button type="button" className="report-de-caption" aria-expanded={open} aria-controls={bodyId}
                  onClick={() => toggleArea(area)}>
                  <FoldCaret className="report-de-chevron" />
                  <span className="report-de-area-name">{area.category}</span>
                  <span className="report-de-area-count">
                    {area.significant > 0 ? <><b>{area.significant}</b> significant</> : area.nominal > 0 ? 'none significant' : `${area.rows.length} measured, none significant`}
                    {area.nominal > 0 && <> · <b>{area.nominal}</b> at p &lt; {NOMINAL_P_CUTOFF} only</>}
                  </span>
                  {/* Closed, the area still says what leads it. */}
                  {!open && top && (
                    <span className="report-de-area-lead">
                      Top: <span style={{ color: directionTextColor(top.track.direction, top.track.tier) }}>{phrase(top.track, top.group.contrast)}</span>
                    </span>
                  )}
                  {area.significant > 0 && (
                    <span className="report-de-area-dirs">
                      <span style={{ color: directionTextColor('up', 'fdr') }}>{area.up} up</span> · <span style={{ color: directionTextColor('down', 'fdr') }}>{area.down} down</span>
                    </span>
                  )}
                </button>
              </caption>
              <colgroup>
                <col className="report-de-col-comparison" />
                <col />
                <col className="report-de-col-bar" />
                <col className="report-de-col-effect" />
                <col className="report-de-col-q" />
                <col className="report-de-col-actions" />
              </colgroup>
              <thead className="portal-sr" hidden={!open}>
                <tr>
                  <th scope="col">Comparison</th>
                  <th scope="col">Population and source</th>
                  <th scope="col">Effect bar</th>
                  <th scope="col">Change</th>
                  <th scope="col">FDR and call</th>
                  <th scope="col">Study actions</th>
                </tr>
              </thead>
              {/* motion-reveal replays each time the body is shown: `hidden` takes
                  it out of rendering, and coming back starts the animation over. */}
              <tbody id={bodyId} hidden={!open} className="motion-reveal">
                {area.rows.map((row) => {
                  const { group, track } = row;
                  const { dataset, contrast } = group;
                  const item = { datasetId: dataset.id, trackId: track.trackId };
                  const inSet = compareSet.some((entry) => entry.datasetId === item.datasetId && entry.trackId === item.trackId);
                  const color = directionTextColor(track.direction, track.tier);
                  const effect = keys.effect(track) || 0;
                  const half = (Math.min(Math.abs(effect), bound) / bound) * 50;
                  const { tier } = track;
                  return (
                    <tr key={`${dataset.id}:${track.trackId}`} data-significant={track.significant || undefined} data-tier={tier}
                      className={appended && !leadKeys.has(`${dataset.id}:${track.trackId}`) ? 'motion-fade' : undefined}>
                      <td className="report-de-comparison"><Comparison contrast={contrast} /></td>
                      {/* The population, then where it comes from. The study's full name
                          (which mostly restates the comparison) is the cell's title and
                          the Info link's label. */}
                      <td className="report-de-study" title={dataset.name}>
                        <span className="report-de-population">{track.label || track.trackId}</span>
                        {track.lowPower && (
                          <span className="portal-lowpower" title={LOW_POWER_EXPLANATION}>low power</span>
                        )}
                        {populationMarks?.(row)}
                        <span className="report-de-source">
                          <i>{dataset.organism}</i> · {dataset.preparation}
                          {dataset.geo && <> · <span className="report-de-acc">{dataset.geo}</span></>}
                        </span>
                      </td>
                      <td className="report-de-bar-cell" aria-hidden="true">
                        <span className="report-de-bar">
                          <span className="report-de-bar-zero" />
                          <span className="report-de-bar-fill" data-cut={isCut(track) ? track.direction : undefined} style={{ left: `${effect > 0 ? 50 : 50 - half}%`, width: `${half}%`, background: color }} />
                        </span>
                      </td>
                      <td className="report-de-effect">
                        {effectCell(row, <span className="report-de-phrase" style={{ color }}>{phrase(track, contrast)}</span>)}
                      </td>
                      <td className="report-de-q num mono">
                        {/* Named in the cell: the column headers are for screen readers only, and a bare
                            number above "p < 0.05 only" reads as the p-value. */}
                        {/* Hover-only per row: one tab stop per row would bury the actions.
                            The listing choice's (?) is the keyboard-reachable copy. */}
                        <span className="report-de-qlabel"><QTerm focusable={false}>FDR</QTerm></span> {fmtFDR(keys.q(track))}
                        {/* The change cell already says "n.s." for the untiered rows. */}
                        {tier !== 'none' && <TierLabel tier={tier} className="report-de-tier" />}
                      </td>
                      <td className="report-de-actions">
                        <a href={libraryHref(dataset.id)} aria-label={`More information about ${dataset.name}`}>Info</a>
                        {openLink(row)}
                        <CompareSetToggle inSet={inSet} name={`${dataset.name}, ${track.label || track.trackId}`} onToggle={() => toggleItem(item)} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          );
        })}
      </div>

      {quietAreas.length > 0 && (
        <div className="report-de-quiet">
          <span className="report-de-quiet-label">{noneLeads(mode)}</span>
          <span>{quietAreas.join(' · ')}</span>
        </div>
      )}
      {/* Said once in the open, and only when a row carries the mark, for a reader who cannot hover it. */}
      {anyCut && (
        <p className="portal-note">A bar with an arrow runs past the shared ±{bound} axis; the exact value is beside the bar.</p>
      )}
      {anyLowPower && (
        <p className="portal-note"><span className="portal-lowpower report-de-lowpower-key">low power</span> {LOW_POWER_EXPLANATION}</p>
      )}
    </>
  );
}
