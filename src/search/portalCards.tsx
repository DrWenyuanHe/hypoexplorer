// The gene page's cards: first, where the build carries single-cell atlases,
// where the gene is expressed in each species (one tile per atlas registered in
// ./singlecell/sources, each opening its viewer); then its expression in sorted
// mouse hypothalamic populations, the study library's populations and tissue,
// and its values in the human reference atlases (GTEx, HPA, Allen), each opening
// its full survey; then the pathways enriched in the conditions where it changes
// and HypoMap co-expression. A card whose data this build lacks is left out, not
// held open as "coming soon".
//
// Everything here reads cheap sources only: the query index (plus one small
// track-pathways file per followed condition), the same-origin NeuroSeq files,
// the expression index and the same-origin external reference shards. See
// ./searchSummaries.

import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useEntryMemory } from '../common/entryMemory';
import { FoldCaret } from '../common/FoldCaret';
import { HelpTip } from '../common/HelpTip';
import { lazyView, ViewLoading } from '../common/lazyView';
import { LoadFailed } from '../common/LoadFailed';
import { usePresence } from '../common/motion';
import { scrollToSection } from '../common/scrollToSection';
import { SwapLabel } from '../common/SwapLabel';
import { SPECIES_ICONS } from '../common/toolIcons';
import { useLoad } from '../common/useLoad';
import { barGeometry, type SurveyScope } from '../expression-survey/expressionSurvey';
import { directionTextColor } from '../statistics/direction';
import { DEFAULT_FDR_CUTOFF } from '../statistics/policy';
import { DOWN_TEXT_COLOR, UP_TEXT_COLOR } from '../styles/constants';
import { fmtCpm, fmtFDR, fmtP, fmtSigned, plural } from '../utils/format';
import { DbBadge } from './DbBadge';
import {
  prefetchVisiumSections, scrollContainer, useVisiumSectionsExpected, VisiumCarousel, VisiumCarouselFrame, VisiumSectionsButton, VisiumSectionsButtonFrame,
} from './VisiumSections';
import { describePathway } from './searchVocabulary';
import {
  loadBaselineTeaser, loadConditionPathways, loadFamilyTeaser, loadReferenceAtlases, REFERENCE_ATLAS_SOURCES,
  type BaselineTeaser, type ConditionPathway, type ConditionRef, type FamilyTeaser, type ReferenceAtlas, type ReferenceAtlases, type ReferenceAtlasKey, type ReferenceRegion,
  type ReferenceLevel, type SourceFamily,
} from './searchSummaries';
import type { SurveyFocus } from '../expression-survey/GeneSurvey';
import type { Dataset, ExpressionSource } from '../types';
import './search.css';
import { Coexpression } from './hypomap/Coexpression';
import {
  CELL_EXPRESSION_UNIT, candidateList, type CellAtlasId, type CellAtlasReady, type CellGroup, type CellMetrics, type CellSource, detectedGroups, formatCellMean, formatDetection, teaserGroups,
} from './singlecell/model';
import { AtlasFailed } from './singlecell/AtlasFailed';
import { atlasFailure } from './singlecell/atlasFailure';
import { cellSource, isCellSource } from './singlecell/sources';
import { forgetViewerRequest, requestedViewer } from './singlecell/viewerRequest';
import { type CellPlace, cellTypeAnswer, classLabel, humanRegionWords, namedForGene, regionAnswer, regionWhere, sentenceCase, storedNote } from './singlecell/where';
import {
  answerNote, atlasesOf, HUMAN_REGIONS, type HumanRegions, listWords, missAnswer, speciesEntries, useCellAtlas, useHumanRegions, ViewersOffNote, visiumMiss, WhereFacts,
} from './speciesWhere';

// ── Formatting ─────────────────────────────────────────────────────────────

/** Thousands grouped, as every count and value of four digits or more is written. */
const count = new Intl.NumberFormat('en-US');

/** A summary loader's null (a read that failed, which its cache forgets) as a failure, so the card offers Try again. */
function orFail<T>(value: T | null): T {
  if (value === null) throw new Error('Not loaded');
  return value;
}

// ── Condition pathways ─────────────────────────────────────────────────────
//
// A matrix: one column per condition the gene is followed into, split by the
// way the gene moved there (lower in the comparison's first group, then
// higher), and one row per pathway, most specific to these conditions first.
// A filled cell is a pathway enriched in that condition (FDR < 0.05), red for
// NES above 0 and blue below, darker for larger |NES|, with the NES printed.
// A condition without a pathway analysis keeps its column, marked, so an empty
// column is never mistaken for "not enriched".

/** Pathway rows shown before "Show more", and the most "Show more" reveals. */
const CONDITION_PATHWAYS_TOP = 10;
const CONDITION_PATHWAYS_MAX = 50;

const PLACEHOLDER_TITLE = 'Pathways changing in these conditions';

/** Enrichment over the corpus base rate, e.g. ×3.4 or ×12. */
function fmtEnrichment(ratio: number): string {
  return `×${ratio >= 10 ? ratio.toFixed(0) : ratio.toFixed(1)}`;
}

function specificityTitle(p: ConditionPathway): string | undefined {
  const s = p.specificity;
  if (!s || !p.corpus) return undefined;
  return `Enriched in ${p.hits.length} of ${s.draws} conditions here; at its rate across the corpus `
    + `(${p.corpus.significant} of ${p.corpus.tested} tracks) ${s.expected.toFixed(1)} were expected. `
    + `Hypergeometric tail ${fmtP(s.tail)}, used for ranking only.`;
}

function conditionStatus(c: ConditionRef): string {
  if (c.status === 'no-analysis') return 'no pathway analysis';
  if (c.status === 'unreadable') return 'could not be read';
  return plural(c.pathways, 'pathway');
}

/** The condition's column heading: the comparison's first group, the group the gene's change describes. */
function conditionLabel(c: ConditionRef): string {
  return c.contrast?.caseGroup.label ?? (c.track.label || c.track.trackId);
}

function conditionTitle(c: ConditionRef, symbol: string): string {
  const comparison = c.contrast?.label ? `: ${c.contrast.label}` : '';
  return `${c.dataset.name} · ${c.track.label || c.track.trackId}${comparison}. ${symbol} log₂FC `
    + `${fmtSigned(c.track.logFC, 2)}, FDR ${fmtFDR(c.track.fdr)}. ${conditionStatus(c)}.`;
}

/**
 * Cell fill: the direction's colour, stronger for larger |NES| (1.3 to 2.4 spans
 * the range). It stops at 0.8, where the figure in ink still has 4.5:1 on either
 * colour; white has less than that on both, at any strength.
 */
function cellFill(nes: number): { background: string } {
  const alpha = 0.3 + 0.5 * Math.min(1, Math.max(0, (Math.abs(nes) - 1.3) / 1.1));
  return { background: nes > 0 ? `rgba(228, 87, 86, ${alpha.toFixed(2)})` : `rgba(76, 120, 168, ${alpha.toFixed(2)})` };
}

/** What the page's memory calls this list (common/entryMemory). */
const ALL_PATHWAYS = 'condition-pathways';

export function ConditionPathwaysSection({ symbol, studies, onOpenPathway }: {
  symbol: string;
  /** Follow only these studies' conditions; omitted, every indexed study. null while still being decided. */
  studies?: readonly Dataset[] | null;
  onOpenPathway: (pathwayId: string) => void;
}) {
  // A study selection still being decided loads nothing yet (idle) and shows as loading.
  const key = studies === null ? null : `${symbol}\u0000${studies ? studies.map((d) => d.id).sort().join(',') : '*'}`;
  const load = useLoad(key, () => loadConditionPathways(symbol, studies ?? undefined));
  // Back finds the list as long as the reader left it. The page is the gene page's (GeneReport).
  const [opened, setOpened] = useEntryMemory(`gene:${symbol}`);
  const expanded = opened[ALL_PATHWAYS] ?? false;
  const data = load.state === 'loaded' ? load.value : null;

  // An index without the track-pathways family, or one that cannot answer for
  // these studies, has nothing to offer here, so the card is left out rather
  // than holding a promise it cannot keep. A read that failed says so and
  // offers the retry.
  if (load.state === 'loaded' && !data) return null;
  if (load.state === 'failed') {
    return (
      <section className="portal-card portal-card--wide" data-section="condition-pathways" aria-labelledby="portal-cp-title">
        <h3 id="portal-cp-title" className="portal-card-title">{PLACEHOLDER_TITLE}</h3>
        <LoadFailed variant="block" what="the pathways for these conditions" onRetry={load.retry} />
      </section>
    );
  }

  // Until the read lands there is no card: a frame that showed "loading" and
  // then left (an index that cannot answer) would be a card for nothing. The
  // wait is still announced, in a line that takes no room.
  if (!data) {
    return (
      <section data-section="condition-pathways" aria-label={PLACEHOLDER_TITLE}>
        <p className="visually-hidden" role="status">Reading the pathway results of these conditions…</p>
      </section>
    );
  }

  const listed = Math.min(data.pathways.length, CONDITION_PATHWAYS_MAX);
  const shown = data.pathways.slice(0, expanded ? CONDITION_PATHWAYS_MAX : CONDITION_PATHWAYS_TOP);
  const recurring = data.pathways.filter((p) => p.hits.length > 1).length;
  // The strongest conditions only (CONDITION_LIMIT): then every sentence says how many of how many.
  const capped = data.conditionsTotal > data.conditions.length;
  // Columns: where the gene went down, then where it went up, each in followed (FDR) order.
  const indexed = data.conditions.map((c, index) => ({ c, index }));
  const groups = [
    { key: 'down', label: `${symbol} lower in the first group`, color: DOWN_TEXT_COLOR, columns: indexed.filter(({ c }) => c.track.direction === 'down') },
    { key: 'up', label: `${symbol} higher in the first group`, color: UP_TEXT_COLOR, columns: indexed.filter(({ c }) => c.track.direction !== 'down') },
  ].filter((g) => g.columns.length > 0);
  const columns = groups.flatMap((g) => g.columns.map((col, i) => ({ ...col, group: g.key, first: i === 0 })));
  return (
    <section className="portal-card portal-card--wide motion-fade" data-section="condition-pathways" aria-labelledby="portal-cp-title">
      <h3 id="portal-cp-title" className="portal-card-title">{PLACEHOLDER_TITLE}</h3>
      {data.conditionsTotal === 0 ? (
        <p className="portal-note">
          {symbol} is not significant (FDR &lt; {DEFAULT_FDR_CUTOFF}) in any track{studies ? ' of the selected studies' : ''}, so
          there are no conditions to follow.
        </p>
      ) : (
        <>
          <div className="cp-top">
          <p className="portal-verdict">
            {data.read === 0 ? (
              <>None of the {capped && `${data.conditions.length} followed `}conditions where {symbol} changes has a pathway analysis.</>
            ) : (
              <>
                {capped
                  ? <>In <b>{data.read}</b> of the <b>{data.conditionsTotal}</b> conditions where {symbol} changes</>
                  : <>In the <b>{data.read}</b> {data.read === 1 ? 'condition' : 'conditions'} where {symbol} changes with a pathway analysis</>}
                , <b>{count.format(data.pathways.length)}</b> {data.pathways.length === 1 ? 'pathway is' : 'pathways are'} enriched
                {data.read > 1 && <>; <b>{count.format(recurring)}</b> in two or more</>}
                <span className="portal-cutoff"> (FDR &lt; {DEFAULT_FDR_CUTOFF})</span>
              </>
            )}
          </p>
          {/* One control for both directions, above the table it lengthens: it stays under the
              pointer either way, and keeps its width as the label swaps. */}
          {listed > CONDITION_PATHWAYS_TOP && (
            <button type="button" className="search-more" aria-expanded={expanded} onClick={() => setOpened(ALL_PATHWAYS, !expanded)}>
              <SwapLabel on={expanded} onLabel={`Show top ${CONDITION_PATHWAYS_TOP}`} offLabel={`Show ${listed - CONDITION_PATHWAYS_TOP} more`} />
            </button>
          )}
          </div>
          {capped && (
            <p className="portal-note">
              Following the {data.conditions.length} conditions where {symbol} changes most significantly,
              of {data.conditionsTotal}.
            </p>
          )}
          {data.pathways.length > 0 && (
            <>
              <div className="portal-table-wrap">
                <table className="cp-matrix">
                  <caption className="portal-sr">
                    Pathway enrichment (NES) in each condition where {symbol} changes, most specific pathways first
                  </caption>
                  <thead>
                    <tr className="cp-groups">
                      <td />
                      {groups.map((g) => (
                        <th key={g.key} scope="colgroup" colSpan={g.columns.length} className="cp-group" data-group={g.key}
                          style={{ color: g.color, borderBottomColor: g.color }}>
                          {g.label}
                        </th>
                      ))}
                      <td />
                    </tr>
                    <tr className="cp-heads">
                      <th scope="col" className="cp-pathway-head">Pathway</th>
                      {columns.map(({ c, index, group, first }) => (
                        <th key={index} scope="col" className="cp-cond" data-status={c.status}
                          data-first={first && group === 'up' ? true : undefined} title={conditionTitle(c, symbol)}>
                          <span className="cp-cond-label">{conditionLabel(c)}</span>
                          {/* Every condition column is an FDR result (searchSummaries.ts). */}
                          <span className="cp-cond-fc" style={{ color: directionTextColor(c.track.direction, 'fdr') }}>
                            {fmtSigned(c.track.logFC, 2)}
                          </span>
                        </th>
                      ))}
                      <th scope="col" className="cp-count-head">Conditions · enrichment ratio</th>
                    </tr>
                  </thead>
                  {/* Two row groups: the first ten, then what "Show more" appended,
                      which fades in as one group rather than row by row. */}
                  {[shown.slice(0, CONDITION_PATHWAYS_TOP), shown.slice(CONDITION_PATHWAYS_TOP)].map((part, partIndex) => part.length > 0 && (
                  <tbody key={partIndex === 0 ? 'top' : 'more'} className={partIndex === 0 ? undefined : 'motion-fade'}>
                    {part.map((p) => {
                      const described = describePathway(p.id);
                      const byCondition = new Map(p.hits.map((h) => [h.condition, h]));
                      return (
                        <tr key={p.id}>
                          <th scope="row" className="cp-pathway">
                            <button type="button" className="portal-link" onClick={() => onOpenPathway(p.id)}>{described.title}</button>
                            <DbBadge db={described.db} label={described.dbLabel} />
                          </th>
                          {columns.map(({ c, index, group, first }) => {
                            const hit = byCondition.get(index);
                            const label = conditionLabel(c);
                            const firstUp = first && group === 'up' ? true : undefined;
                            if (c.status !== 'read') {
                              return <td key={index} className="cp-cell cp-cell--na" data-first={firstUp} title={`${label}: ${conditionStatus(c)}`}><span className="portal-sr">{conditionStatus(c)}</span></td>;
                            }
                            if (!hit) {
                              return <td key={index} className="cp-cell" data-first={firstUp} title={`${described.title}: not enriched in ${label}`}><span className="portal-sr">not enriched</span></td>;
                            }
                            return (
                              <td key={index} className="cp-cell" data-first={firstUp} data-nes={hit.NES > 0 ? 'up' : 'down'}
                                title={`${described.title} in ${label}: NES ${fmtSigned(hit.NES, 2)}, FDR ${fmtFDR(hit.padj)}`}>
                                <span className="cp-fill" style={cellFill(hit.NES)}>{hit.NES.toFixed(1)}</span>
                              </td>
                            );
                          })}
                          <td className="cp-count">
                            <span><b className="mono">{p.hits.length}</b> of {data.read}</span>
                            {p.specificity && p.corpus && (
                              <span title={specificityTitle(p)}> · <b className="mono">{fmtEnrichment(p.specificity.enrichment)}</b></span>
                            )}
                            <button type="button" className="portal-link portal-link--quiet" aria-label={`Open full pathway report for ${described.title}`}
                              onClick={() => onOpenPathway(p.id)}>
                              Open report →
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  ))}
                </table>
              </div>
              <div className="cp-legend">
                <span className="cp-key"><span className="cp-swatch" style={{ background: 'rgba(228, 87, 86, 0.75)' }} />NES above 0</span>
                <span className="cp-key"><span className="cp-swatch" style={{ background: 'rgba(76, 120, 168, 0.75)' }} />NES below 0</span>
                <span className="cp-key"><span className="cp-swatch cp-swatch--empty" />not enriched</span>
                <span>
                  Darker is a larger |NES|. Enrichment ratio (×): how many times more often the pathway is enriched in these
                  conditions than across all {data.corpusTracks} tracks with a pathway analysis.
                </span>
              </div>
              {data.pathways.length > shown.length && expanded && (
                <p className="portal-note">
                  Showing the top {shown.length} of {count.format(data.pathways.length)}. Open a pathway for its result in every study.
                </p>
              )}
              <details className="cp-how">
                <summary className="disclosure-summary">
                  <FoldCaret />
                  How is this ranked?
                </summary>
                <p className="portal-note">
                  Ranked by how specific each pathway is to these conditions: how often it is enriched here against
                  how often it is enriched across all {data.corpusTracks} tracks with a pathway analysis (a one-sided
                  hypergeometric tail). Sets enriched almost everywhere, such as ribosome or oxidative phosphorylation,
                  rank low however often they recur. Conditions is the raw recurrence; the enrichment ratio is that recurrence
                  divided by the count the corpus rate predicts. The tail only orders the list. It is not a
                  significance test, because tracks of one study share animals and these conditions were chosen by
                  the gene. Ties fall back to studies, then conditions, direction agreement and FDR.
                </p>
              </details>
            </>
          )}
        </>
      )}
    </section>
  );
}

// ── Where the gene is expressed: one tile per source ───────────────────────
//
// Each source shows its headline values in its own unit; its "Every …" button
// opens that source's full survey (every cohort, sample and export) under its
// row. Animal and human sources sit in separate rows and are never pooled.

const BASELINE_TOP = 3;
const FAMILY_TOP = 3;
const REFERENCE_LEVELS_TOP = 3;
const CLUSTERS_TOP = 3;

function fmtTpm(tpm: number): string {
  if (tpm >= 100) return count.format(Math.round(tpm));
  if (tpm >= 10) return tpm.toFixed(1);
  return tpm.toFixed(2);
}

/**
 * One source inside the expression section: its name and method, then, at the
 * tile's top right, the unit its values are in and a (?) with how to read them.
 * Both sit beside the heading, not in it: the heading names the tile's section,
 * and that name stays the source's.
 */
function SourceTitle({ id, icon, name, method, unit, unitTitle, help, helpLabel, focusable }: {
  id: string;
  /** Beside a name it only repeats: the species of a tile. */
  icon?: ReactNode;
  name: string;
  method: string;
  /** The values' unit, short ('CPM'); the full unit is its title. */
  unit?: string;
  unitTitle?: string;
  /** How to read the tile: shown behind the (?), from the first paint. */
  help?: ReactNode;
  helpLabel?: string;
  /** Another part of the page moves focus here. */
  focusable?: boolean;
}) {
  return (
    <div className="portal-source-head">
      <h4 id={id} className="portal-source-title" tabIndex={focusable ? -1 : undefined}>
        {icon && <span className="portal-source-icon" aria-hidden="true">{icon}</span>}
        {name} <span className="portal-card-sub">{method}</span>
      </h4>
      {unit && <span className="portal-source-unit" title={unitTitle ?? unit}>{unit}</span>}
      {help && <HelpTip label={helpLabel ?? `About the ${name} values`} width={320}>{help}</HelpTip>}
    </div>
  );
}

/**
 * A free-text unit's short form for a tile header. Only a trailing note that changes nothing about the scale
 * goes: a normalization ('CPM (TMM-normalized)' → 'CPM') or an abbreviation of the unit ('… (VST)'). A transform,
 * such as 'log2 RMA (GeneSpring median-baselined)', whose values go below zero, stays.
 */
export function shortUnit(unit: string): string {
  return unit.replace(/\s+\((?:[\w-]*normali[sz]ed|[\w-]+)\)$/, '');
}

/** The sources a tile can open: a survey source, or a single-cell atlas (its own panel). */
export type SourceDrillId = 'neuroseq' | 'studies' | 'tissue' | 'gtex' | 'allen' | 'subregions' | 'clusters' | 'visium' | CellAtlasId;
/** The tiles of each row, in the order they are set; the species row orders its own (./singlecell/sources). */
const MOUSE_DRILLS: readonly SourceDrillId[] = ['neuroseq', 'studies', 'tissue'];
/** In tile order. The wide Visium tile is a row of its own above the other four, at place -1. */
const HUMAN_DRILLS: readonly SourceDrillId[] = ['visium', 'gtex', 'allen', 'subregions', 'clusters'];

/** The box that scrolls `el`: its nearest scrolling ancestor, else the page. */
function scrollerOf(el: Element): Element {
  for (let parent = el.parentElement; parent; parent = parent.parentElement) {
    if (parent.scrollHeight <= parent.clientHeight + 1) continue;
    const overflow = getComputedStyle(parent).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return parent;
  }
  return document.scrollingElement ?? document.documentElement;
}

/** A tile's way into its source: the button that opens (or closes) the source's full survey. */
interface TileOpen {
  open: SourceDrillId | null;
  onOpen?: (id: SourceDrillId) => void;
  panelId: string;
}

/**
 * What a tile's source says about the gene: 'pending' until it has answered,
 * 'lacks' when the source does not hold the gene at all. A tile offers its
 * "Every …" survey only for a source that has something to open.
 */
type TileSourceState = 'pending' | 'has' | 'lacks';
const TileSource = createContext<(state: TileSourceState) => void>(() => {});

/** A source tells its tile what it holds, before the tile paints. */
function useTileSource(state: TileSourceState): void {
  const report = useContext(TileSource);
  useLayoutEffect(() => { report(state); }, [report, state]);
}

function Tile({ id, label, nav, wide, order, viewer, children }: {
  id: SourceDrillId;
  label?: string;
  nav?: TileOpen;
  /** The tile opens a single-cell viewer (`label` names it): a button of its own, at the tile's foot. */
  viewer?: boolean;
  /** Spans the whole row (the regional Visium tile). */
  wide?: boolean;
  /** The tile's place in its row, so an open survey can be set directly after its row (search.css). */
  order?: number;
  children: ReactNode;
}) {
  const open = nav?.open === id;
  // A tile whose content reports nothing (the atlas tile) always has its survey.
  const [source, setSource] = useState<TileSourceState>('has');
  return (
    <div className={`gene-tile${wide ? ' gene-tile--wide' : ''}${open ? ' gene-tile--open' : ''}`} data-tile={id} data-source={source}
      style={order === undefined ? undefined : { order: order * 10 }}>
      <TileSource.Provider value={setSource}>{children}</TileSource.Provider>
      {nav?.onOpen && label && source === 'has' && (
        <button
          type="button"
          className={viewer ? 'gene-tile-open portal-secondary gene-tile-viewer motion-fade' : 'gene-tile-open motion-fade'}
          aria-expanded={open}
          aria-controls={open ? nav.panelId : undefined}
          onClick={() => nav.onOpen?.(id)}
        >
          {viewer ? <SwapLabel on={open} onLabel={`Close the ${label}`} offLabel={`Open the ${label}`} /> : label}{' '}
          <span className="motion-chevron" aria-hidden="true">▾</span>
        </button>
      )}
      {/* The wide tile's button keeps its place while the source answers, so the tile does not grow when it
          arrives; the other tiles hold their settled height with a reserved minimum (search.css). */}
      {wide && nav?.onOpen && label && source === 'pending' && (
        <span className="gene-tile-open place-frame" aria-hidden="true">{label} <span className="motion-chevron">▾</span></span>
      )}
    </div>
  );
}

function LevelBars({ levels, top, unit, gene }: { levels: ReferenceLevel[]; top: number; unit: string; gene: string }) {
  const max = levels[0]?.value ?? 0;
  return (
    <ul className="portal-bars" aria-label={`Highest published ${unit} of ${gene}`}>
      {levels.slice(0, top).map((level) => (
        <li key={level.key}>
          <span className="portal-bar-label" title={level.label}>{level.label}</span>
          <span className="portal-bar-track" aria-hidden="true">
            <span className="portal-bar" style={{ width: `${max > 0 ? Math.max(1, (level.value / max) * 100) : 0}%` }} />
          </span>
          {/* As published (HPA gives one decimal), thousands grouped; padding would claim precision. */}
          <span className="portal-bar-value">{level.value.toLocaleString('en-US', { maximumFractionDigits: 20 })}</span>
        </li>
      ))}
    </ul>
  );
}

export function BaselineSection({ symbol }: { symbol: string }) {
  // A null teaser is a read that failed (searchSummaries forgets it), so it fails here and offers the retry.
  const load = useLoad<BaselineTeaser>(symbol, () => loadBaselineTeaser(symbol).then(orFail));
  const teaser = load.state === 'loaded' ? load.value : null;
  // A read that failed may still open: the survey reads the source itself.
  useTileSource(load.state === 'failed' ? 'has' : !teaser ? 'pending' : teaser.status === 'available' ? 'has' : 'lacks');
  return (
    <section className="portal-source" data-section="baseline-expression" aria-labelledby="portal-baseline-title">
      <SourceTitle id="portal-baseline-title" name="NeuroSeq" method="sorted populations" unit="TPM"
        help={(
          <p>
            Mean TPM of each source group's sorted-neuron libraries
            {teaser?.status === 'available'
              ? <>; top {Math.min(BASELINE_TOP, teaser.groups.length)} of {teaser.groups.length} source groups in {teaser.populationCount} populations</>
              : null}
            . Subfornical organ (SFO) boundary records are left out.
          </p>
        )} />
      {load.state === 'failed' ? (
        <LoadFailed what="population expression" onRetry={load.retry} />
      ) : !teaser ? (
        <p className="portal-note portal-pending motion-delayed" role="status">Loading population expression…</p>
      ) : teaser.status === 'absent' ? (
        <p className="portal-note motion-fade">{symbol} is not in the NeuroSeq gene list.</p>
      ) : teaser.status === 'ambiguous' ? (
        <p className="portal-note motion-fade">{symbol} matches more than one NeuroSeq gene ({candidateList(teaser.candidates)}). Search one of them.</p>
      ) : (
        // The readout fades in where the loading line was (the tile holds its height, search.css).
        <div className="motion-fade">
          <ul className="portal-bars" aria-label={`Highest mean expression of ${teaser.gene}, TPM`}>
            {teaser.groups.slice(0, BASELINE_TOP).map((g) => (
              <li key={g.id}>
                <span className="portal-bar-label" title={g.group ? `${g.label}, source group ${g.group}` : g.label}>
                  {g.label}
                  {/* A population with several source groups gets a row per group, named as the survey names it. */}
                  {g.group && <span className="portal-card-sub portal-bar-sub" title={g.group}>{g.group}</span>}
                </span>
                <span className="portal-bar-track" aria-hidden="true">
                  <span className="portal-bar" style={{ width: `${teaser.max > 0 ? Math.max(1, (g.meanTpm / teaser.max) * 100) : 0}%` }} />
                </span>
                <span className="portal-bar-value">{fmtTpm(g.meanTpm)}</span>
              </li>
            ))}
          </ul>
          {teaser.relation && <p className="portal-note">Values are for {teaser.gene}, {teaser.relation}.</p>}
        </div>
      )}
    </section>
  );
}

// Each study-library source is one population (GSE210311 has two), so the
// tile counts populations, not studies.
const FAMILY_TEXT: Record<SourceFamily, { name: string; method: string; noun: string; each: string; drill: string }> = {
  studies: { name: 'Dataset library', method: 'sorted and tagged populations', noun: 'populations', each: 'population', drill: 'Every study population' },
  tissue: { name: 'Tissue & bulk', method: 'animal tissue', noun: 'sources', each: 'source', drill: 'Every tissue source' },
};

const COMMON_NAME: Record<string, string> = { 'Mus musculus': 'mouse', 'Rattus norvegicus': 'rat', 'Sus scrofa': 'pig' };

/** 'mouse, rat and pig': the species a family covers, by common name where one is set. */
export function speciesPhrase(species: readonly string[]): string {
  const names = species.map((name) => COMMON_NAME[name] ?? name);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] ?? '';
}

/** The study-library populations, or the animal tissue sources: each source's highest cohort mean. */
export function FamilySection({ symbol, family }: { symbol: string; family: SourceFamily }) {
  const load = useLoad<FamilyTeaser>(`${family}:${symbol}`, () => loadFamilyTeaser(symbol, family).then(orFail));
  const teaser = load.state === 'loaded' ? load.value : null;
  const text = FAMILY_TEXT[family];
  const titleId = `portal-family-${family}`;
  // The tissue tile names the species its sources come from, not a fixed list.
  const method = family === 'tissue' && teaser?.species.length ? speciesPhrase(teaser.species) : text.method;
  const read = teaser ? teaser.total - teaser.unread : 0;
  const unreadNote = teaser && teaser.unread > 0
    ? ` ${teaser.unread} of the ${teaser.total} ${text.noun} could not be read, so ${symbol} may be measured there.`
    : '';
  // One signed axis for the shown bars: a measured zero draws nothing, and a
  // negative value (the median-baselined rat tissue) is drawn left of zero.
  const shown = teaser?.levels.slice(0, FAMILY_TOP) ?? [];
  const maximum = Math.max(0, ...shown.map((level) => level.mean));
  const minimum = Math.min(0, ...shown.map((level) => level.mean));
  const axis = { minimum, maximum, range: maximum - minimum || 1 };
  // Several mouse genes answer to the symbol, so the mouse sources show no values.
  const choice = teaser?.candidates.length ? `${symbol} matches more than one mouse gene (${candidateList(teaser.candidates)}). Search one of them.` : null;
  useTileSource(load.state === 'failed' ? 'has' : !teaser ? 'pending' : teaser.levels.length ? 'has' : 'lacks');
  return (
    <section className="portal-source" data-section={family === 'studies' ? 'study-populations' : 'tissue'} aria-labelledby={titleId}>
      <SourceTitle id={titleId} name={text.name} method={method}
        unit={teaser?.levels.length ? shortUnit(teaser.unit) : undefined} unitTitle={teaser?.unit}
        help={teaser?.levels.length ? (
          <p>
            Each {text.each}'s highest cohort mean, in {teaser.unit}. {teaser.inUnit} of the {teaser.measured} {text.noun} with {symbol} use
            this unit{teaser.measured > teaser.inUnit ? <>; {text.drill} lists the rest in their own units</> : null}.
          </p>
        ) : <p>Each {text.each}'s highest cohort mean, in the unit most of them publish.</p>} />
      {load.state === 'failed' ? (
        <LoadFailed what={`these ${text.noun}`} onRetry={load.retry} />
      ) : !teaser ? (
        <p className="portal-note portal-pending motion-delayed" role="status">Loading {text.noun}…</p>
      ) : !teaser.levels.length ? (
        <p className="portal-note motion-fade">
          {choice ? <>{choice}{unreadNote}</> : teaser.unread > 0
            ? <>{symbol} is not among the genes the {read} {text.noun} that loaded retained.{unreadNote}</>
            : <>{symbol} is not among the genes these {teaser.total} {text.noun} retained.</>}
        </p>
      ) : (
        <div className="motion-fade">
          <ul className="portal-bars" aria-label={`Highest cohort mean of ${symbol} per source, ${teaser.unit}`}>
            {shown.map((level) => {
              const bar = barGeometry(level.mean, axis);
              // A source that names the gene otherwise than the page and the note below says so, as the study results do.
              const stored = [symbol, teaser.counterpart?.gene].every((name) => name?.toUpperCase() !== level.gene.toUpperCase()) ? `as ${level.gene} · ` : '';
              return (
              <li key={level.sourceId}>
                <span className="portal-bar-label" title={`${level.label}, ${level.study}, ${level.cohort}, n = ${level.n}${stored && `, stored as ${level.gene}`}`}>
                  {level.label}
                  <span className="portal-card-sub portal-bar-sub" title={`${level.study} · ${stored}${level.cohort}`}>{level.study} · {stored}{level.cohort}</span>
                </span>
                <span className="portal-bar-track portal-bar-track--signed" aria-hidden="true">
                  {minimum < 0 && <span className="portal-bar-zero" style={{ left: `${bar.zero}%` }} />}
                  <span className="portal-bar" style={{ marginLeft: `${bar.left}%`, width: `${bar.width}%` }} />
                </span>
                <span className="portal-bar-value">{fmtTpm(level.mean)}</span>
              </li>
              );
            })}
          </ul>
          {/* A partial read is a status, not a note on reading: it stays in the open. Sources in another unit are
              not: nearly every gene has some, so their count is with the unit, behind the (?). */}
          {unreadNote && <p className="portal-note">{unreadNote.trim()}</p>}
          {choice ? <p className="portal-note">{choice}</p>
            : teaser.counterpart && <p className="portal-note">Mouse values are for {teaser.counterpart.gene}, {teaser.counterpart.relation}.</p>}
        </div>
      )}
    </section>
  );
}

// ── Where it is expressed, by species ─────────────────────────────────────
//
// The section's first row: one tile per species, headed by the species, that shows
// which cell type and region have the highest measured values (./singlecell/where):
// the top cell types and the top region by the share of cells with at least one
// count, pooled over the atlas's units (datasets, donors, animals), on a fixed
// 0–100% axis, each with its cell counts. It opens the atlas's viewer. What the
// numbers are, and whose, is behind the (?). Species are never pooled or compared. The row is
// absent while no atlas is enabled; without the human atlas the Human tile still
// answers by region, from the Visium values the human row reads anyway.

/** One row of a species tile: the name, the cells behind the value, a bar on the 0–100% scale and the value. */
function DetectionRow({ name, sub, pooled, cells, title }: {
  name: string;
  sub?: string | null;
  pooled: CellMetrics;
  cells: string;
  title: string;
}) {
  return (
    <li title={title}>
      <span className="portal-bar-label">{name}{sub && <> <small className="portal-card-sub">{sub}</small></>}</span>
      <span className="where-count">{count.format(pooled.positive ?? 0)}/{count.format(pooled.eligible)}<span className="portal-sr"> {cells}</span></span>
      <span className="portal-bar-track" aria-hidden="true">
        <span className="portal-bar" style={{ width: `${pooled.detection ?? 0}%` }} />
      </span>
      <span className="portal-bar-value">{formatDetection(pooled.detection)}</span>
    </li>
  );
}

/** What a row's title adds: the cells in words and the means, which the viewer lists too. */
function metricsTitle(name: string, { positive, eligible, mean, meanAll }: CellMetrics, cells: string): string {
  return `${name} · ${count.format(positive ?? 0)} of ${count.format(eligible)} ${cells} · mean when detected ${formatCellMean(mean)}, `
    + `mean over all ${cells} ${formatCellMean(meanAll)} ${CELL_EXPRESSION_UNIT}`;
}

/** An atlas's top cell types, then its top region where it records one: one scale, one set of columns. */
function CellBars({ ready, top, region }: { ready: CellAtlasReady; top: readonly CellGroup[]; region: CellPlace | null }) {
  const { words, gene } = ready;
  // A class the listed types all share is named once, in the first row.
  const shared = top.every((group) => group.parent === top[0].parent);
  return (
    <div className="where-bars">
      <p className="where-group" aria-hidden="true">{sentenceCase(words.group)}</p>
      <ul className="portal-bars" aria-label={`${gene.symbol}: % of ${words.cells} detected, by ${words.group}`}>
        {top.map((group, i) => {
          const context = group.detail ?? group.parent;
          return (
            <DetectionRow key={group.key} name={group.name} sub={shared && i > 0 ? null : classLabel(group)} pooled={group.pooled} cells={words.cells}
              title={metricsTitle(`${group.code} ${group.name}${context ? ` · ${context}` : ''}`, group.pooled, words.cells)} />
          );
        })}
      </ul>
      {region && (
        <>
          <p className="where-group" aria-hidden="true">Region</p>
          <ul className="portal-bars" aria-label={`${gene.symbol}: region with the highest % of ${words.cells} detected`}>
            <DetectionRow name={region.key} pooled={region.pooled} cells={words.cells} title={metricsTitle(region.key, region.pooled, words.cells)} />
          </ul>
        </>
      )}
    </div>
  );
}

/** How to read a species tile, and whose data it is, behind its (?). */
function CellHelp({ ready, symbol, source, top }: { ready: CellAtlasReady | null; symbol: string; source: CellSource; top: readonly CellGroup[] }) {
  const cells = ready?.words.cells ?? 'cells or nuclei';
  // The finer cluster the atlas names after the gene, inside the leading type.
  const named = ready && top.length > 0 ? namedForGene(top[0], symbol) ?? namedForGene(top[0], ready.gene.symbol) : null;
  return (
    <>
      <p>
        Bars: % of {cells} with at least one count, on a fixed 0–100% scale. Beside each: {cells} with a count / {cells} measured.
      </p>
      {ready && top.length > 0 && (
        <p>
          Pooled over {plural(ready.units.length, ready.words.unit)}. Showing the top {top.length} of{' '}
          {detectedGroups(ready.groups).length} {ready.level} {ready.words.group}s where {symbol} is detected.
          {named && <> {top[0].name} includes the finer cluster {named}.</>}
        </p>
      )}
      {source.species === 'Mouse' && <p>Region: the highest %, among the cells HypoMap gives a region; about half have none.</p>}
      {source.species === 'Human' && <p>Region: pooled CPM in HYPOMAP Visium, a separate tissue dataset shown below.</p>}
      {ready && source.species === 'Macaque' && !ready.regions && <p>This atlas records no regions.</p>}
      <p>
        A very abundant gene can leave stray counts in cells that do not express it; the viewer also gives the mean, which is
        steadier.
      </p>
      <p className="portal-credit">{source.credit}</p>
    </>
  );
}

/** The human region fact, whichever way its own load went; it does not wait for the single-cell atlas. */
function humanRegionFact(regions: HumanRegions) {
  if (regions.state === 'loading') return <span className="where-rest motion-delayed">Loading…</span>;
  if (regions.state === 'failed') return <LoadFailed what="the regions" onRetry={regions.retry} />;
  // The single-cell atlas above it found the human gene by this symbol or another of its names, or has said itself why it may not have.
  if (regions.state === 'missing') return <span className="where-rest">{regions.text}</span>;
  return regions.answer;
}

/** One species' tile body. It loads when the tile nears the viewport, so a page that never scrolls there reads nothing. */
function SpeciesAtlas({ source, symbol, regions }: { source: CellSource; symbol: string; regions?: HumanRegions }) {
  const ref = useRef<HTMLElement>(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const element = ref.current;
    if (near || !element) return;
    // The gene page scrolls inside <main>, which clips before a margin on the viewport
    // applies: observed from that container, the 400px reaches below what is shown.
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setNear(true);
    }, { root: scrollContainer(element), rootMargin: '400px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [near]);
  const load = useCellAtlas(source, symbol, near);
  const result = load.state === 'loaded' ? load.value : null;
  const ready = result?.state === 'ready' ? result : null;
  // A read that failed may still open, as the viewer reads the atlas itself, unless it would fail the same way.
  useTileSource(load.state === 'failed' ? (atlasFailure(load.error).retry ? 'has' : 'lacks') : !result ? 'pending' : ready ? 'has' : 'lacks');
  const titleId = `cells-${source.id}-title`;
  const stored = ready && storedNote(source, symbol, ready.gene);
  const top = ready ? teaserGroups(ready.groups) : [];
  const miss = result && result.state !== 'ready' ? missAnswer(result, symbol, source) : null;
  // The region as a row under the cell types. The human regions are CPM from another source, so they stay words, and
  // so does an atlas's answer without a leading region (no count anywhere, or no region with a value).
  const where = ready && !regions ? regionWhere(ready) : null;
  const bar = top.length > 0 && where?.state === 'highest' ? where.ranked[0] : null;
  const region = regions ? humanRegionFact(regions) : ready && !bar ? regionAnswer(ready) : null;
  const facts = ready ? [
    ...(top.length ? [] : [['Cell type', cellTypeAnswer(ready, symbol)] as const]),
    ...(region ? [['Region', region] as const] : []),
  ] : [];
  const cells = ready?.words.cells ?? (source.method.includes('nuclei') ? 'nuclei' : 'cells');
  return (
    <section ref={ref} className="portal-source" data-section={`cells-${source.id}`} aria-labelledby={titleId}>
      <SourceTitle id={titleId} icon={SPECIES_ICONS[source.species]} name={source.species} method={`${source.name} · ${source.method}`}
        unit={miss ? undefined : `% of ${cells}`} unitTitle={`% of ${cells} with at least one count`}
        helpLabel={`About the ${source.species.toLowerCase()} values`}
        help={<CellHelp ready={ready} symbol={symbol} source={source} top={top} />} />
      {load.state === 'failed' ? (
        <>
          <AtlasFailed what={`the ${source.name} cell types`} load={load} />
          {regions && <WhereFacts rows={[['Region', region]]} />}
        </>
      ) : miss ? (
        <div className="motion-fade">
          <p className="portal-note"><b>{miss.lead}</b> {miss.rest}</p>
          {regions && <WhereFacts rows={[['Region', region]]} />}
        </div>
      ) : !ready ? (
        <p className="portal-note portal-pending motion-delayed" aria-hidden="true">Loading…</p>
      ) : (
        <div className="motion-fade">
          {top.length > 0 && <CellBars ready={ready} top={top} region={bar} />}
          {facts.length > 0 && <WhereFacts rows={facts} />}
          {stored && <p className="portal-note">{stored}</p>}
        </div>
      )}
    </section>
  );
}

/** The Human tile of a build without the human single-cell atlas: the regions alone, and the way to their maps below. */
function HumanRegionTile({ symbol, regions, order, onShow }: { symbol: string; regions: HumanRegions; order: number; onShow: () => void }) {
  const ranked = regions.state === 'ready' ? regions.ranked.filter((region) => region.value > 0).slice(0, VISIUM_TOP) : [];
  const max = ranked[0]?.value ?? 0;
  return (
    <div className="gene-tile" data-tile="human-regions" data-source={regions.state === 'missing' ? 'lacks' : undefined} style={{ order: order * 10 }}>
      <section className="portal-source" data-section="human-regions" aria-labelledby="human-regions-title">
        <SourceTitle id="human-regions-title" icon={SPECIES_ICONS.Human} name="Human" method={`${HUMAN_REGIONS.name} · tissue sections`}
          unit={regions.state === 'missing' ? undefined : 'CPM'} unitTitle="Pooled CPM of each region" helpLabel="About the human values"
          help={(
            <>
              <p>
                Pooled CPM of each region of the sections, scaled to the highest. A 55 µm spot mixes several cells, so these are
                tissue values, not cell types.
                {regions.state === 'ready' && ranked.length > 0 && <> Showing the top {ranked.length} of {regions.ranked.length} regions; unassigned spots are not ranked.</>}
              </p>
              <p className="portal-credit">{HUMAN_REGIONS.credit}</p>
            </>
          )} />
        {regions.state === 'ready' && ranked.length > 0 ? (
          <div className="motion-fade">
            <div className="where-bars where-bars--plain">
              <p className="where-group" aria-hidden="true">Region</p>
              <ul className="portal-bars" aria-label={`Regions with the highest pooled ${symbol}, CPM`}>
                {ranked.map((region) => (
                  <li key={region.key}>
                    <span className="portal-bar-label">{sentenceCase(humanRegionWords(region.key))}</span>
                    <span className="portal-bar-track" aria-hidden="true"><span className="portal-bar" style={{ width: `${(region.value / max) * 100}%` }} /></span>
                    <span className="portal-bar-value">{fmtCpm(region.value)}</span>
                  </li>
                ))}
              </ul>
            </div>
            {regions.gene && <p className="portal-note">Values for human {regions.gene}.</p>}
          </div>
        ) : regions.state === 'missing' ? <p className="portal-note motion-fade">{regions.text}{regions.hint && ` ${regions.hint}`}</p>
          : <WhereFacts rows={[['Region', humanRegionFact(regions)]]} />}
      </section>
      {/* Only where the maps are, or may still come: after a failed read there is nothing to show. */}
      {(regions.state === 'ready' || regions.state === 'loading') && (
        <button type="button" className="portal-secondary gene-tile-viewer" onClick={onShow}>See the human tissue maps <span aria-hidden="true">↓</span></button>
      )}
    </div>
  );
}

/** The species row: a tile per species, and the open atlas's viewer directly after its tile's row. */
function SpeciesRow({ symbol, nav, drill, onShowRegions }: { symbol: string; nav: TileOpen; drill?: ReactNode; onShowRegions: () => void }) {
  const regions = useHumanRegions(symbol);
  const tiles = speciesEntries();
  return (
    <section className="gene-expr-row" data-section="species" aria-labelledby="gene-expr-species-title">
      {/* The tiles are headed by their species, so the row's name is for the outline alone. */}
      <h3 id="gene-expr-species-title" className="visually-hidden">By species</h3>
      <div className="gene-expr-tiles" data-count={tiles.length}>
        {tiles.map((source, i) => (source === 'human-regions' ? (
          <HumanRegionTile key={source} symbol={symbol} regions={regions} order={i} onShow={onShowRegions} />
        ) : (
          <Tile key={source.id} id={source.id} label={`${source.species.toLowerCase()} viewer`} nav={nav} order={i} viewer>
            <SpeciesAtlas source={source} symbol={symbol} regions={source.species === 'Human' ? regions : undefined} />
          </Tile>
        )))}
        {drill}
      </div>
    </section>
  );
}

// ── Human reference atlases ────────────────────────────────────────────────
//
// GTEx, HPA, Allen and HYPOMAP Visium values for the human gene of this
// symbol, each in its own unit. Nothing is converted, ranked across atlases or pooled with mouse
// data; a symbol that differs from the human gene's is shown as a match.

function fmtLog2(value: number): string {
  return value.toFixed(2);
}

/** Why an atlas has no values for this gene, or null when it has them. */
/** The reference-atlas section's retry, for the one atlas in it that failed. */
const AtlasRetry = createContext<(() => void) | undefined>(undefined);

function AtlasLoadFailed() {
  return <LoadFailed what="this atlas" onRetry={useContext(AtlasRetry)} />;
}

/** What an atlas tells its tile: pending until the atlases load; a gene it does not carry, or a symbol of several genes, has no survey to open. */
function atlasSource(atlas: ReferenceAtlas | null): TileSourceState {
  return !atlas ? 'pending' : atlas.status === 'not-retained' || atlas.status === 'ambiguous' ? 'lacks' : 'has';
}

/** A tile's body while the atlases load. The row's one status line (ReferenceAtlasSection) announces the wait. */
function AtlasPending() {
  return <p className="portal-note portal-pending motion-delayed" aria-hidden="true">Loading…</p>;
}

function atlasGap(atlas: ReferenceAtlas | null, symbol: string): ReactNode {
  if (!atlas) return null;
  // The other atlases of the same load answered, so a retry here would return the same answer.
  // A partial answer is not cached (loadReferenceAtlases), so the section's
  // retry reads the failed atlas again.
  if (atlas.status === 'unavailable') return <AtlasLoadFailed />;
  if (atlas.status === 'not-retained') {
    if (atlas.source.id !== REFERENCE_ATLAS_SOURCES.visium) return `${symbol} is not in this atlas.`;
    const miss = visiumMiss(symbol);
    return `${miss.text} ${miss.hint}`;
  }
  if (atlas.status === 'ambiguous') return `${symbol} matches more than one gene (${candidateList(atlas.candidates)}). Search one of them.`;
  return null;
}

function GtexAtlas({ atlas, symbol }: { atlas: ReferenceAtlas | null; symbol: string }) {
  const gap = atlasGap(atlas, symbol);
  const spread = atlas?.status === 'available' ? atlas.rows[0]?.spread : null;
  useTileSource(atlasSource(atlas));
  return (
    <section className="portal-source" data-atlas="gtex" aria-labelledby="portal-gtex-title">
      <SourceTitle id="portal-gtex-title" name="GTEx v10" method="bulk RNA-seq" unit="TPM"
        help={spread ? (
          <p>
            Median and interquartile range (25th–75th percentile) of {spread.donors} donors' TPM. The donor mean,{' '}
            {fmtTpm(spread.mean)} TPM, is what the full survey (Every donor) ranks.
          </p>
        ) : <p>Median TPM across the GTEx v10 hypothalamus donors.</p>} />
      {!atlas ? <AtlasPending /> : gap ? <p className="portal-note motion-fade">{gap}</p> : !spread ? <p className="portal-note motion-fade">No donor has a value.</p> : (
        <div className="motion-fade">
          {/* "median" stays in the open: Every donor ranks the donor mean, a different number. */}
          <p className="portal-ref-value"><b className="mono">{fmtTpm(spread.median)}</b> median</p>
          <p className="portal-note">
            <abbr title="Interquartile range (25th–75th percentile)">IQR</abbr> <span className="mono">{fmtTpm(spread.low)}–{fmtTpm(spread.high)}</span>
          </p>
        </div>
      )}
    </section>
  );
}

function SubregionAtlas({ atlas, symbol }: { atlas: ReferenceAtlas | null; symbol: string }) {
  const gap = atlasGap(atlas, symbol);
  const levels = atlas?.status === 'available' ? atlas.rows[0]?.levels ?? [] : [];
  useTileSource(atlasSource(atlas));
  return (
    <section className="portal-source" data-atlas="subregions" aria-labelledby="portal-subregions-title">
      <SourceTitle id="portal-subregions-title" name="Human Protein Atlas" method="subregions" unit="nTPM"
        helpLabel="About the HPA subregion values"
        help={<p>Published HPA nTPM, one value per hypothalamic subregion{levels.length ? <>; top {Math.min(REFERENCE_LEVELS_TOP, levels.length)} of {levels.length} subregions</> : null}.</p>} />
      {!atlas ? <AtlasPending /> : gap ? <p className="portal-note motion-fade">{gap}</p> : (
        <div className="motion-fade">
          <LevelBars levels={levels} top={REFERENCE_LEVELS_TOP} unit="nTPM" gene={atlas.status === 'available' ? atlas.gene : symbol} />
        </div>
      )}
    </section>
  );
}

/** Human single-cell: the HPA hypothalamus snRNA-seq clusters' published nCPM. */
function ClustersAtlas({ atlas, symbol }: { atlas: ReferenceAtlas | null; symbol: string }) {
  const gap = atlasGap(atlas, symbol);
  const levels = atlas?.status === 'available' ? atlas.rows[0]?.levels ?? [] : [];
  useTileSource(atlasSource(atlas));
  return (
    <section className="portal-source" data-section="single-cell-human" aria-labelledby="portal-clusters-title">
      <SourceTitle id="portal-clusters-title" name="Human Protein Atlas" method="snRNA-seq clusters" unit="nCPM"
        helpLabel="About the HPA cluster values"
        help={<p>Published HPA nCPM, one value per snRNA-seq cluster{levels.length ? <>; top {Math.min(CLUSTERS_TOP, levels.length)} of {levels.length} clusters</> : null}.</p>} />
      {!atlas ? <AtlasPending /> : gap ? <p className="portal-note motion-fade">{gap}</p> : (
        <div className="motion-fade">
          <LevelBars levels={levels} top={CLUSTERS_TOP} unit="nCPM" gene={atlas.status === 'available' ? atlas.gene : symbol} />
        </div>
      )}
    </section>
  );
}

/** Most genes have three probes or fewer; SLC17A6 has 34. The tile lists the first three, its survey all of them. */
const ALLEN_TOP = 3;

function AllenAtlas({ atlas, symbol }: { atlas: ReferenceAtlas | null; symbol: string }) {
  const gap = atlasGap(atlas, symbol);
  const rows = atlas?.status === 'available' ? atlas.rows.flatMap((row) => (row.spread ? [{ probe: row.probe ?? '', spread: row.spread }] : [])) : [];
  const first = rows[0]?.spread;
  useTileSource(atlasSource(atlas));
  return (
    <section className="portal-source" data-atlas="allen" aria-labelledby="portal-allen-title">
      <SourceTitle id="portal-allen-title" name="Allen Human Brain Atlas" method="microarray" unit="log2" unitTitle="log2 intensity"
        helpLabel="About the Allen values"
        help={(
          <p>
            One row per probe{first ? <> for {atlas?.status === 'available' ? atlas.gene : symbol}</> : null}: the median and range of each donor's mean
            log2 signal over their hypothalamic samples{first ? <> ({first.samples} across {first.donors} donors)</> : null}. Microarray
            intensity, not comparable with TPM.
            {rows.length > ALLEN_TOP && <> Showing the first {ALLEN_TOP} of {rows.length} probes, in the atlas's order; Every probe and donor lists them all.</>}
          </p>
        )} />
      {!atlas ? <AtlasPending /> : gap ? <p className="portal-note motion-fade">{gap}</p> : !first ? <p className="portal-note motion-fade">No probe has a value.</p> : (
        <div className="motion-fade">
          <table className="portal-probes">
            <caption className="portal-sr">Signal per microarray probe, log2 intensity</caption>
            <thead>
              <tr>
                <th scope="col" className="portal-probe-col">Probe{rows.length > ALLEN_TOP && ` · ${ALLEN_TOP} of ${rows.length}`}</th>
                <th scope="col" className="portal-probe-col portal-probe-num">Median</th>
                <th scope="col" className="portal-probe-col portal-probe-num">Donor range</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, ALLEN_TOP).map(({ probe, spread }) => (
                <tr key={probe}>
                  <th scope="row" className="portal-probe-cell portal-probe mono" title={probe}>{probe}</th>
                  <td className="portal-probe-cell portal-probe-num"><b className="mono">{fmtLog2(spread.median)}</b></td>
                  <td className="portal-probe-cell portal-probe-num portal-probe-range mono">{fmtLog2(spread.low)}–{fmtLog2(spread.high)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const VISIUM_TOP = 3;

/**
 * One region: a bar at its pooled value, and a dot at each donor's own value on the same scale. Dots can hide one
 * another, so a region measured in fewer than all the atlas's donors says in how many.
 */
function RegionBar({ region, max, donors }: { region: ReferenceRegion; max: number; donors: number }) {
  const at = (value: number) => `${max > 0 ? (value / max) * 100 : 0}%`;
  return (
    <li>
      <span className="portal-bar-label" title={`${region.label}: ${plural(region.donors.length, 'donor')}`}>
        {region.key}{region.donors.length < donors && <small className="portal-card-sub"> · {plural(region.donors.length, 'donor')}</small>}
      </span>
      <span className="portal-bar-track portal-bar-track--dots" aria-hidden="true">
        <span className="portal-bar" style={{ width: max > 0 && region.value > 0 ? `max(2px, ${at(region.value)})` : 0 }} />
        {region.donors.map((donor) => (
          <span key={`${region.key}:${donor.donor}`} className="portal-bar-dot" style={{ left: at(donor.value) }} title={`${donor.donor}: ${fmtCpm(donor.value)}`} />
        ))}
      </span>
      <span className="portal-bar-value">{fmtCpm(region.value)}</span>
      <span className="portal-sr">
        {region.label}: pooled {fmtCpm(region.value)} CPM; {region.donors.map((donor) => `${donor.donor} ${fmtCpm(donor.value)}`).join(', ')}.
      </span>
    </li>
  );
}

/**
 * The Visium readout's place while the atlases load: the bars' unit, three bar rows and the sections button
 * in the readout's own classes and words, hidden, so the tile is its settled height at every width
 * from the first paint. The wait shows in the first row's place; the row's status line announces it.
 */
function VisiumReadoutFrame({ symbol, button }: { symbol: string; button: boolean }) {
  return (
    <div className="visium-tile-readout place-frame" aria-hidden="true">
      <div className="visium-tile-regions">
        <p className="where-group">CPM by region</p>
        <ul className="portal-bars portal-bars--regions">
          {[0, 1, 2].map((at) => (
            <li key={at}>
              <span className={at ? 'portal-bar-label' : 'portal-bar-label place-frame-wait motion-delayed'}>{at ? '\u00a0' : 'Loading…'}</span>
              <span className="portal-bar-track" />
              <span className="portal-bar-value">{'\u00a0'}</span>
            </li>
          ))}
        </ul>
      </div>
      {button && <VisiumSectionsButtonFrame gene={symbol} />}
    </div>
  );
}

/**
 * HYPOMAP Visium by region. Its groups are the authors' regional clusters and
 * its samples donors. It ranks regional clusters by their pooled value (every
 * spot summed, as the authors summarise regions) and draws each donor as a dot,
 * never summarizing regions as if they were donors. As in the authors' region
 * assignment, Unassigned spots are not ranked as a region.
 */
function VisiumAtlas({ atlas, symbol }: { atlas: ReferenceAtlas | null; symbol: string }) {
  const gap = atlasGap(atlas, symbol);
  const row = atlas?.status === 'available' ? atlas.rows[0] : null;
  useTileSource(atlasSource(atlas));
  const ranked = (row?.regions ?? []).filter((region) => !region.unassigned);
  const shown = ranked.slice(0, VISIUM_TOP);
  const max = Math.max(0, ...shown.flatMap((region) => [region.value, ...region.donors.map((donor) => donor.value)]));
  const gene = atlas?.status === 'available' ? atlas.gene : symbol;
  // Whether sections will follow, as far as is known before the atlases answer: the frames below are drawn only
  // then, so a build without interactive maps does not hold a carousel's place for a gene that will have none.
  const sections = useVisiumSectionsExpected(gene);
  return (
    <section className="portal-source" data-atlas="visium" aria-labelledby="portal-visium-title">
      <SourceTitle id="portal-visium-title" name="HYPOMAP Visium" method="spatial, by region" focusable helpLabel="About the Visium region values"
        help={(
          <>
            <p>
              The bars: FFPE Visium probe counts, summed per donor and region and converted to CPM by HypoExplorer; not
              comparable with TPM or nCPM. A bar pools every spot of one of the authors' regional clusters; a dot is one
              donor{row ? <> ({row.donors} donors in all; a region measured in fewer says so)</> : null}.
              {shown.length ? <> Top {shown.length} of {ranked.length} regions; unassigned spots are not ranked.</> : <> Unassigned spots are not ranked.</>}
            </p>
            <p>A 55 µm spot mixes several cells, so values are tissue averages, not cell types.</p>
            <p className="portal-credit">
              Tadross et al. 2025, <a className="site-reference-link" href="https://doi.org/10.1038/s41586-024-08504-8" target="_blank" rel="noreferrer">Nature</a>{' '}
              · <a className="site-reference-link" href="https://doi.org/10.17863/CAM.111988" target="_blank" rel="noreferrer">Data</a>,{' '}
              <a className="site-reference-link" href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>
              {' '}· aggregated by HypoExplorer
            </p>
          </>
        )} />
      {gap ? <p className="portal-note motion-fade">{gap}</p> : atlas && !shown.length ? <p className="portal-note motion-fade">No region has a value.</p> : (
        // One body from the first paint: the sections' frame, then the bars' place, each at its settled size
        // (search.css), so the cards below do not move as the atlases and the sections land.
        <div className="visium-tile-body">
          {/* The sections lead, across the tile; the bars under them give each region's value and its donors. */}
          {atlas ? <VisiumCarousel gene={gene} regions={ranked.map((region) => region.key)} /> : sections ? <VisiumCarouselFrame /> : null}
          <div className="visium-tile-aside">
            {!atlas ? <VisiumReadoutFrame symbol={symbol} button={sections} /> : (
              <div className="motion-fade visium-tile-readout">
                <div className="visium-tile-regions">
                  <p className="where-group" aria-hidden="true">CPM by region</p>
                  <ul className="portal-bars portal-bars--regions" aria-label={`Regional clusters with the highest pooled ${gene}, FFPE Visium probe-count CPM`}>
                    {shown.map((region) => <RegionBar key={region.key} region={region} max={max} donors={row?.donors ?? 0} />)}
                  </ul>
                </div>
                <VisiumSectionsButton gene={gene} />
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/** The atlases' names in the line that says which gene they hold. */
const ATLAS_NAMES: Record<ReferenceAtlasKey, string> = {
  visium: 'HYPOMAP Visium', gtex: 'GTEx', allen: 'Allen Human Brain Atlas',
  subregions: 'Human Protein Atlas subregions', clusters: 'Human Protein Atlas clusters',
};

/** The human genes the atlases' values are for where they are spelled differently from the query, each with its atlases. */
function matchedGenes(atlases: ReferenceAtlases | null, symbol: string): { gene: string; relation: string; where: string }[] {
  if (!atlases) return [];
  const read = (Object.entries(atlases) as [ReferenceAtlasKey, ReferenceAtlas][]).flatMap(([key, atlas]) => (atlas.status === 'available'
    ? [{ key, gene: atlas.gene, relation: atlas.relation ?? 'the human gene of the same symbol' }] : []));
  return [...new Map(read.map((atlas) => [atlas.gene, atlas])).values()].filter(({ gene }) => gene !== symbol).map(({ gene, relation }) => {
    const held = read.filter((atlas) => atlas.gene === gene);
    return { gene, relation, where: held.length === read.length ? '' : ` in ${listWords(held.map(({ key }) => ATLAS_NAMES[key]))}` };
  });
}

/**
 * The human row of the expression section: GTEx and Allen whole-tissue
 * readouts, then the HPA subregions and snRNA-seq clusters, one tile each, and
 * HYPOMAP Visium by region across the row. One
 * load serves every atlas; a provider that fails leaves only its own tile empty.
 */
export function ReferenceAtlasSection({ symbol, nav, drill, drillId }: {
  symbol: string;
  nav?: TileOpen;
  /** The open human source's survey, set in the tile grid directly after its row. */
  drill?: ReactNode;
  /** Which tile's survey `drill` is (kept while it closes), so the Visium survey follows its tile in the DOM too. */
  drillId?: SourceDrillId;
}) {
  // Visium's row is first on screen, so its survey sits right after it in the
  // DOM as well: the next Tab from its opener lands in the survey, not in GTEx.
  const visiumDrill = drillId === 'visium';
  const load = useLoad<ReferenceAtlases>(symbol, () => loadReferenceAtlases(symbol).then(orFail));
  const atlases = load.state === 'loaded' ? load.value : null;
  // The Visium tile's section index loads beside the atlases, so its button arrives with the tile.
  useEffect(() => { prefetchVisiumSections(); }, []);
  const human = matchedGenes(atlases, symbol);
  return (
    <section className="gene-expr-row" data-section="reference-atlases" aria-labelledby="portal-ref-title">
      <h3 id="portal-ref-title" className="gene-expr-lane-title" tabIndex={-1}>Human hypothalamus</h3>
      {load.state === 'failed' ? (
        <>
          <LoadFailed variant="block" what="the reference atlases" onRetry={load.retry} />
          {drill}
        </>
      ) : (
        <>
          {/* Every tile's frame is on screen from the first paint, at about its
              settled height (search.css), so the cards below never move as the
              atlases land. The wait is announced once, in a line that takes no room. */}
          {!atlases && <p className="visually-hidden" role="status">Loading the reference atlases…</p>}
          {human.map(({ gene, relation, where }) => (
            <p key={gene} className="portal-verdict motion-fade">
              {symbol} → <b>{gene}</b>{where}, {relation}.
            </p>
          ))}
          <AtlasRetry.Provider value={load.state === 'loaded' ? load.retry : undefined}>
          <div className="gene-expr-tiles">
            {/* The spatial sections lead, in a row of their own above the four atlas tiles. */}
            <Tile id="visium" label="Every region and donor" nav={nav} wide order={-1}><VisiumAtlas atlas={atlases?.visium ?? null} symbol={symbol} /></Tile>
            {visiumDrill && drill}
            <Tile id="gtex" label="Every donor" nav={nav} order={0}><GtexAtlas atlas={atlases?.gtex ?? null} symbol={symbol} /></Tile>
            <Tile id="allen" label="Every probe and donor" nav={nav} order={1}><AllenAtlas atlas={atlases?.allen ?? null} symbol={symbol} /></Tile>
            <Tile id="subregions" label="Every subregion" nav={nav} order={2}><SubregionAtlas atlas={atlases?.subregions ?? null} symbol={symbol} /></Tile>
            <Tile id="clusters" label="Every cluster" nav={nav} order={3}><ClustersAtlas atlas={atlases?.clusters ?? null} symbol={symbol} /></Tile>
            {!visiumDrill && drill}
          </div>
          </AtlasRetry.Provider>
        </>
      )}
    </section>
  );
}

// ── Gene page groups ───────────────────────────────────────────────────────

// A source's full survey, in its own chunk: the search page imports this
// module, and its first paint should not pay for the survey's tables and exports.
const GenePageSurvey = lazyView(
  () => import('../expression-survey/GeneSurvey').then((module) => module.GenePageSurvey),
  <ViewLoading label="Loading every cohort…" />,
);

const isNonHuman = (source: ExpressionSource) => source.species !== 'Homo sapiens';
const onlySource = (id: string) => (source: ExpressionSource) => source.id === id;
const POPULATIONS: SurveyScope = {
  mode: 'populations', collection: 'neuroseq', region: 'all', includeSfo: false, selectedIds: null, tissueKind: 'whole', referenceOnly: false,
};
const TISSUE: SurveyScope = { ...POPULATIONS, mode: 'tissue', tissueKind: 'all' };
const REFERENCES: SurveyScope = { ...POPULATIONS, mode: 'tissue', tissueKind: 'external' };

/** What each survey tile opens: a title, the survey scope, the sources it is held to and the lists that name them. */
const DRILLS: Record<Exclude<SourceDrillId, CellAtlasId>, { title: string; scope: SurveyScope; focus: SurveyFocus }> = {
  neuroseq: { title: 'NeuroSeq sorted populations', scope: POPULATIONS, focus: { families: ['neuroseq'] } },
  studies: { title: 'Dataset library populations', scope: { ...POPULATIONS, collection: 'existing' }, focus: { families: [] } },
  // The studies' own tissue, and the mouse and pig hypothalamus of the Human Protein Atlas.
  tissue: { title: 'Animal tissue', scope: TISSUE, focus: { include: isNonHuman, families: ['hpa'] } },
  gtex: { title: 'GTEx v10 hypothalamus', scope: REFERENCES, focus: { include: onlySource(REFERENCE_ATLAS_SOURCES.gtex), families: ['gtex'] } },
  allen: { title: 'Allen Human Brain Atlas', scope: REFERENCES, focus: { include: onlySource(REFERENCE_ATLAS_SOURCES.allen), families: ['allen'] } },
  subregions: { title: 'Human Protein Atlas subregions', scope: REFERENCES, focus: { include: onlySource(REFERENCE_ATLAS_SOURCES.subregions), families: ['hpa'] } },
  visium: { title: 'HYPOMAP Visium regions', scope: REFERENCES, focus: { include: onlySource(REFERENCE_ATLAS_SOURCES.visium), families: ['visium'] } },
  clusters: {
    title: 'Human Protein Atlas snRNA-seq clusters',
    scope: { ...POPULATIONS, collection: 'external' },
    focus: { include: onlySource(REFERENCE_ATLAS_SOURCES.clusters), families: ['hpa'] },
  },
};

/**
 * The survey a tile opened, under its row. A tile's survey is held to its
 * source; "All sources and filters" releases it. A single-cell atlas tile opens
 * that atlas's own panel instead.
 */
function SourceDrill({ id, drill, symbol, surveySymbol, panelId, after, closing, onClose }: {
  id: SourceDrillId;
  drill: { title: string; scope?: SurveyScope; focus?: SurveyFocus };
  symbol: string;
  /** The term the survey queries and names its downloads by: the address's own spelling. */
  surveySymbol: string;
  panelId: string;
  /** The place of the tile that opened it; the panel is set after that tile's row (search.css). */
  after?: number;
  /** The panel is leaving: it plays its exit (search.css) before it unmounts. */
  closing: boolean;
  onClose: () => void;
}) {
  const [wide, setWide] = useState(false);
  // The scope "Use study library" reopened the survey on, with the tile released.
  const [libraryScope, setLibraryScope] = useState<SurveyScope | null>(null);
  const ref = useRef<HTMLElement>(null);
  // The panel opens below the tiles: bring it into view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls once, when the panel opens.
  useEffect(() => {
    // A glide shows where the panel opened; under reduced motion it jumps.
    scrollToSection(ref.current, { block: 'nearest' });
  }, []);
  const cell = isCellSource(id) ? cellSource(id) : null;
  // An atlas panel opens inside the species row, among h4 tiles under the row's h3, so its title is an h4.
  const Title = cell ? 'h4' : 'h3';
  const focused = Boolean(drill.focus) && !wide;
  // The row ends at a different tile in each layout: one, two or four tiles across.
  const place = after === undefined ? undefined : {
    '--drill-order-1': after * 10 + 5, '--drill-order-2': (after | 1) * 10 + 5, '--drill-order-4': (after | 3) * 10 + 5,
  } as CSSProperties;
  return (
    <section ref={ref} id={panelId} className="gene-expr-drill motion-reveal" data-section="expression-survey" data-drill={id}
      data-closing={closing || undefined} aria-labelledby={`${panelId}-title`} style={place}>
      <div className="gene-expr-drill-head">
        <Title id={`${panelId}-title`} className="gene-expr-lane-title">
          {cell || focused ? drill.title : 'Every source and sample'}{' '}
          <span className="portal-card-sub">
            {cell
              ? `${symbol} by cell type: % of cells or nuclei detected and mean when detected, ${CELL_EXPRESSION_UNIT}`
              : `${symbol} in each cohort and sample, in the source's own unit`}
          </span>
        </Title>
        <div className="gene-expr-drill-actions">
          {!cell && drill.focus && (
            <button type="button" className="portal-secondary" aria-pressed={wide} onClick={() => { setLibraryScope(null); setWide((value) => !value); }}>
              {/* Both labels share one cell, so the button keeps its width as they swap. */}
              <span className="motion-swap">
                <span data-on={!wide || undefined} aria-hidden={wide || undefined}>All sources and filters</span>
                <span data-on={wide || undefined} aria-hidden={!wide || undefined}>Only {drill.title}</span>
              </span>
            </button>
          )}
          <button type="button" className="gene-expr-close" aria-label={`Close ${drill.title}`} onClick={onClose}>×</button>
        </div>
      </div>
      {cell
        ? <cell.Panel key={surveySymbol} symbol={surveySymbol} />
        : <GenePageSurvey key={`${id}:${wide}`} symbol={surveySymbol} initialScope={wide && libraryScope ? libraryScope : drill.scope}
            focus={focused ? drill.focus : undefined}
            onUseLibrary={(scope) => { setLibraryScope(scope); setWide(true); }} />}
    </section>
  );
}

/**
 * Where the gene is expressed, as one section: a species row that ranks cell types and regions,
 * then an animal row and a human row of sources, each tile in its own unit. A tile opens that source's full survey
 * (every cohort, sample and export) under its row.
 */
export function GeneExpressionCards({ symbol, surveySymbol = symbol }: {
  symbol: string;
  /**
   * The gene as the address spelled it, for the survey a tile opens. The
   * survey writes its query into its downloads (file name and cells), so it
   * keeps the reader's spelling while the page titles itself by `symbol`.
   */
  surveySymbol?: string;
}) {
  // A viewer asked for on the search page is open from the start.
  const [open, setOpen] = useState<SourceDrillId | null>(() => {
    const asked = requestedViewer(symbol);
    return asked && cellSource(asked).enabled() ? asked : null;
  });
  useEffect(forgetViewerRequest, []);
  // The panel last opened stays on screen while it plays its exit.
  const [last, setLast] = useState(open);
  if (open && open !== last) setLast(open);
  const presence = usePresence(open !== null);
  const current = open ?? (presence.mounted ? last : null);
  const panelId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  // The pressed tile stays where it is on screen. Opening one tile's survey
  // closes another's at once, and a panel that closes ABOVE the pressed tile
  // would otherwise pull the tile out from under the pointer.
  const held = useRef<{ tile: HTMLElement; top: number } | null>(null);
  // Where the page stood when the open panel was opened, for its × to return to.
  const openedAt = useRef<{ scroller: Element; top: number } | null>(null);
  const toggle = (id: SourceDrillId) => {
    const tile = sectionRef.current?.querySelector<HTMLElement>(`[data-tile="${id}"]`);
    held.current = tile ? { tile, top: tile.getBoundingClientRect().top } : null;
    setOpen((now) => (now === id ? null : id));
  };
  useLayoutEffect(() => {
    const press = held.current;
    held.current = null;
    if (!press) return;
    const scroller = scrollerOf(press.tile);
    const moved = press.tile.getBoundingClientRect().top - press.top;
    if (moved !== 0) scroller.scrollTop += moved;
    openedAt.current = open ? { scroller, top: scroller.scrollTop } : null;
  }, [open]);
  // The panel's × leaves focus on the tile that opened it (or the section heading), not on the page,
  // and returns the page to where it stood when that tile was pressed.
  const close = () => {
    const from = open;
    const back = openedAt.current;
    openedAt.current = null;
    setOpen(null);
    const section = sectionRef.current;
    const tile = from ? section?.querySelector<HTMLElement>(`[data-tile="${from}"] .gene-tile-open`) : null;
    (tile ?? section?.querySelector<HTMLElement>('#gene-expr-title'))?.focus({ preventScroll: Boolean(tile && back) });
    if (tile && back) back.scroller.scrollTop = back.top;
  };
  const nav: TileOpen = { open, onOpen: toggle, panelId };
  const drill = (id: SourceDrillId) => (isCellSource(id) ? { title: cellSource(id).drillTitle } : DRILLS[id]);
  // Each tile grid holds its own open panel: the species, animal and human rows.
  type Row = 'species' | 'animal' | 'human';
  const rowOf = (id: SourceDrillId): Row => (isCellSource(id) ? 'species' : MOUSE_DRILLS.includes(id) ? 'animal' : 'human');
  const tiles = speciesEntries();
  const panel = (where: Row) => {
    if (!current || rowOf(current) !== where) return null;
    // A tile's place in its grid; the human grid starts with the wide Visium row at -1.
    const after = isCellSource(current)
      ? tiles.findIndex((tile) => tile !== 'human-regions' && tile.id === current)
      : where === 'animal' ? MOUSE_DRILLS.indexOf(current) : HUMAN_DRILLS.indexOf(current) - 1;
    return <SourceDrill key={current} id={current} drill={drill(current)} symbol={symbol} surveySymbol={surveySymbol} panelId={panelId} after={after} closing={presence.closing} onClose={close} />;
  };
  // The Human tile's way to the maps: the Visium tile of the human row or, where that row failed, the row with
  // its Try again. Focus goes to a title, which opens nothing: the tile's first control is its (?), whose panel
  // would cover the maps.
  const showRegions = () => {
    const row = sectionRef.current?.querySelector<HTMLElement>('[data-section="reference-atlases"]') ?? null;
    const tile = row?.querySelector<HTMLElement>('[data-tile="visium"]');
    scrollToSection(tile ?? row);
    row?.querySelector<HTMLElement>(tile ? '#portal-visium-title' : '#portal-ref-title')?.focus({ preventScroll: true });
  };
  return (
    <section ref={sectionRef} className="portal-card gene-expr" data-cards="expression" aria-labelledby="gene-expr-title">
      <div className="gene-expr-head">
        <h2 id="gene-expr-title" className="portal-card-title" tabIndex={-1}>Where {symbol} is expressed</h2>
        {/* How to read every tile, once; each tile's own (?) says what its numbers are. */}
        <HelpTip label="About these sources" width={340}>
          <p>
            Each source keeps its own published unit, shown at the top right of its tile (on the Visium tile, under
            each map and above its bars), and its bars are scaled to its own highest value. Choose Every … under a tile for every cohort, sample and export.
          </p>
          {tiles.length > 0 && (
            <p>
              {answerNote(tiles, 'tile')} {listWords(atlasesOf(tiles).map((source) => source.species))}: % of cells or nuclei with at
              least one count, on a fixed 0–100% scale.{' '}
              {atlasesOf(tiles).length > 1 ? 'The percentages of two atlases are not on one scale.'
                : tiles.length > 1 ? 'Percentages and CPM cannot be compared.' : null}
            </p>
          )}
          <p>
            The human atlases are postmortem adult tissue. Animal and human values are shown apart and never pooled.
            Each source is searched for the symbol itself. If a mouse or human source has no gene by that name, it is searched
            for the gene's other names there, or for its counterpart (TP53 is Trp53 in mice; pairs from HGNC and the Alliance of Genome Resources, 2022).
          </p>
        </HelpTip>
      </div>
      {tiles.length > 0 && <SpeciesRow symbol={symbol} nav={nav} drill={panel('species')} onShowRegions={showRegions} />}
      <ViewersOffNote />
      <section className="gene-expr-row" data-species="mouse" aria-labelledby="gene-expr-mouse-title">
        <h3 id="gene-expr-mouse-title" className="gene-expr-lane-title">Animal hypothalamus</h3>
        {/* The row is as many tiles wide as it has tiles, so no empty fourth place. */}
        <div className="gene-expr-tiles" data-count={3}>
          <Tile id="neuroseq" label="Every source group" nav={nav} order={0}><BaselineSection symbol={symbol} /></Tile>
          <Tile id="studies" label="Every study population" nav={nav} order={1}><FamilySection symbol={symbol} family="studies" /></Tile>
          <Tile id="tissue" label="Every tissue source" nav={nav} order={2}><FamilySection symbol={symbol} family="tissue" /></Tile>
          {/* Inside the tile grid, so the survey opens directly after its tile's row (under the tile itself on a phone). */}
          {panel('animal')}
        </div>
      </section>
      <ReferenceAtlasSection symbol={symbol} nav={nav} drill={panel('human')} drillId={current ?? undefined} />
    </section>
  );
}

/** What changes with the gene: pathways in its conditions, then co-expression where the build has it. */
export function GeneContextCards({ symbol, studies, onOpenPathway }: {
  symbol: string;
  studies?: readonly Dataset[] | null;
  onOpenPathway: (pathwayId: string) => void;
}) {
  return (
    <div className="portal-grid" data-cards="context">
      <ConditionPathwaysSection key={symbol} symbol={symbol} studies={studies} onOpenPathway={onOpenPathway} />
      {import.meta.env.VITE_HYPOMAP_COEXPRESSION === '1' && <Coexpression key={`coexpression-${symbol}`} symbol={symbol} />}
    </div>
  );
}
