// A study's record, as a page rather than a popup — after Attio's record view:
// identity and actions in a header, the key facts as a strip of chips, tabbed
// content on the left and the record's details in a panel on the right.
//
// It replaced a centred modal. A modal said "an aside, dismiss to get back to
// the real thing", but the record IS the thing a reader clicked through to, and
// at 560px it had to ration the design table, the results and the verification
// dossier into one scroller. As a page the design sits beside the results, and
// the dossier gets a tab of its own instead of a disclosure at the bottom.
//
// SELECTION IS STILL NOT COMMITMENT. Nothing here loads a bundle; only "Open in
// explorer" navigates, for the reasons in DatasetLibrary's header comment.

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AuthorValidationPanel, AuthorValidationSummary } from '../common/AuthorValidation';
import { StudyFactTable } from '../common/StudyMetadata';
import { ResultSummaryRows } from './ResultBars';
import { StudyVolcano } from './StudyVolcano';
import { listContrasts } from '../data/contrasts';
import type { DatasetCard } from '../data/datasetCatalog';
import { TRACKER_REVERSE_INDEX } from '../data/tracker/reverseIndex.generated.js';
import { DEFAULT_FDR_CUTOFF } from '../statistics/policy';
import { COLOR_WARNING_TEXT, FONT_HEADING, FONT_MONO } from '../styles/constants';
import { CompareSetToggle } from '../compareset/CompareSetToggle';
import type { CompareSetAddResult } from '../compareset/compareSetStore';
import { categoryColor, Icon, type IconName } from './LibraryToolbar';
import { isImeComposing } from '../utils/imeComposing';
import { useSelectionIndicator } from '../common/selectionIndicator';

export type StudyRecordTab = 'overview' | 'verification';
type TabId = StudyRecordTab;

interface StudyRecordProps {
  card: DatasetCard;
  /** Where this record sits in the list behind it, for the step arrows. */
  position: { index: number; total: number } | null;
  onStep: (delta: -1 | 1) => void;
  onBack: () => void;
  onOpen: () => void;
  onOpenTracker?: (acc: string) => void;
  inSet: boolean;
  /** The compare set is at its limit: the toggle says so before it is pressed. */
  setFull?: boolean;
  onToggleCompare: () => CompareSetAddResult;
  /** Volcanos are drawn only once the reader asks; the library remembers it. */
  volcanoWanted: boolean;
  onWantVolcano: () => void;
  /** "Hide volcano": the second press that takes the first one back. */
  onUnwantVolcano?: () => void;
  /**
   * The tab showing, when the library holds it (so it survives a trip to the
   * explorer and Back). Left out, the record keeps its own. Either way the tab
   * is kept while stepping Previous / Next: a reader comparing verification
   * across studies stays on Verification.
   */
  tab?: StudyRecordTab;
  onTabChange?: (tab: StudyRecordTab) => void;
}

/** "Mus musculus" → "Mm": the species, which is what tells two otherwise
 *  similar hypothalamus studies apart at a glance. */
function speciesInitials(organism: string): string {
  const [genus = '', species = ''] = organism.split(/\s+/);
  return `${genus.charAt(0).toUpperCase()}${species.charAt(0).toLowerCase()}` || '?';
}

const SR_ONLY = {
  position: 'absolute', width: 1, height: 1, overflow: 'hidden',
  clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap',
} as const;


function Fact({ icon, children, title }: { icon: IconName; children: ReactNode; title?: string }) {
  return (
    <span className="study-record-fact" title={title}>
      <Icon name={icon} size={12} color="var(--text-muted)" />
      {children}
    </span>
  );
}

function SectionHeading({ children }: { children: ReactNode }) {
  return <h3 className="study-record-section">{children}</h3>;
}

export function StudyRecord({
  card, position, onStep, onBack, onOpen, onOpenTracker, inSet, setFull = false, onToggleCompare, volcanoWanted, onWantVolcano,
  onUnwantVolcano, tab: heldTab, onTabChange,
}: StudyRecordProps) {
  const tabIndicator = useSelectionIndicator<HTMLDivElement>();
  const d = card.dataset;
  const trackerAcc = (TRACKER_REVERSE_INDEX as Record<string, string>)[d.id];
  const contrasts = listContrasts(d);
  const [ownTab, setOwnTab] = useState<TabId>('overview');
  const tab = heldTab ?? ownTab;
  const setTab = useCallback((next: TabId) => { setOwnTab(next); onTabChange?.(next); }, [onTabChange]);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const tabRefs = { overview: useRef<HTMLButtonElement>(null), verification: useRef<HTMLButtonElement>(null) };
  const titleId = `study-record-${d.id}`;

  // Which swap this is. A tab change fades its section in; a step to another
  // study swaps at once, because Previous / Next is pressed again and again
  // and a fade on each press would trail behind the reader. Decided once per
  // section (its key), so a later re-render never restarts or adds a fade.
  const panelKey = `${d.id}:${tab}`;
  const lastPanel = useRef({ id: d.id, key: panelKey, fade: true });
  if (lastPanel.current.key !== panelKey) {
    lastPanel.current = { id: d.id, key: panelKey, fade: lastPanel.current.id === d.id };
  }
  const fadePanel = lastPanel.current.fade;

  // A new study takes focus on its name, so a screen reader announces which
  // record it is now looking at. Stepping with Previous / Next keeps focus on
  // that button, so the next press is one key away; the live line below
  // announces the new study instead. The tab is kept across a step.
  const stepperRef = useRef<HTMLSpanElement>(null);
  const [stepped, setStepped] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: d.id is the trigger — a new study moves focus
  useEffect(() => {
    const onStepper = !!stepperRef.current?.contains(document.activeElement);
    setStepped(onStepper);
    if (!onStepper) titleRef.current?.focus();
    // The last (or first) study disables the button just pressed: move to the other.
    else if ((document.activeElement as HTMLButtonElement | null)?.disabled) {
      stepperRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    }
  }, [d.id]);

  // The summary strip's link into the dossier: switch to its tab and put focus
  // on the tab, which is the control that now says "selected".
  const openReport = useCallback(() => {
    setTab('verification');
    requestAnimationFrame(() => tabRefs.verification.current?.focus());
  }, [setTab, tabRefs.verification]);

  // Escape leaves the record, as it left the modal. A quality checklist marks its
  // own Escape handled, so the first press closes that and a second one this.
  // A field with text in it owns its Escape too (the browser clears a search
  // field on it), and so does an IME mid-composition: the first press clears or
  // cancels, and only a press on an empty field leaves the record.
  const onKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented || isImeComposing(e)) return;
    const target = e.target;
    if ((target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && target.value) return;
    e.stopPropagation();
    onBack();
  }, [onBack]);

  const onTabKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const next: TabId = tab === 'overview' ? 'verification' : 'overview';
    setTab(next);
    tabRefs[next].current?.focus();
  };

  const n = card.nBaseline != null && card.nCase != null && card.baselineGroup && card.caseGroup
    ? { text: `${card.nBaseline} vs ${card.nCase}`, title: `${card.nBaseline} ${card.baselineGroup.label} vs ${card.nCase} ${card.caseGroup.label}` }
    : null;
  const disc = card.discoveries;

  return (
    // Escape anywhere inside the record returns to the list, as the modal's did.
    <article className="study-record motion-fade" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      {/* ── Header ──────────────────────────────────────────────────── */}
      <div className="study-record-header">
        <div className="study-record-identity">
          <span aria-hidden="true" className="study-record-tile"
            style={{ background: `color-mix(in srgb, ${categoryColor(d.category)} 16%, var(--bg-panel))`, color: categoryColor(d.category) }}>
            {speciesInitials(d.organism)}
          </span>
          <div style={{ minWidth: 0 }}>
            <h2 id={titleId} ref={titleRef} tabIndex={-1} className="study-record-title" style={{ fontFamily: FONT_HEADING }}>
              {d.name}
            </h2>
            <div className="study-record-subtitle">
              <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: '50%', background: categoryColor(d.category), flexShrink: 0 }} />
              {d.category}
            </div>
          </div>
        </div>

        {/* The row is pinned to the right, and the one control only some
            studies have (Dataset tracker) comes first, at its open end: so
            Back, Previous / Next, Compare and Open keep their places from
            study to study. (On a phone the row runs from the left instead,
            and the tracker button goes to its end: responsive.css.) */}
        <div className="study-record-actions">
          {onOpenTracker && trackerAcc && (
            <button type="button" onClick={() => onOpenTracker(trackerAcc)} className="btn study-record-action study-record-tracker">
              <Icon name="layers" color="var(--text-muted)" />
              Dataset tracker
            </button>
          )}
          {/* The shared .btn (hover, press, focus); the record's larger size is study-record-action. */}
          <button type="button" onClick={onBack} className="btn study-record-action">
            <span aria-hidden="true">←</span>
            Dataset library
          </button>
          {position && position.total > 1 && (
            <span className="study-record-stepper" ref={stepperRef}>
              <button type="button" aria-label="Previous study" onClick={() => onStep(-1)} disabled={position.index === 0}>
                <Icon name="back" size={14} />
              </button>
              {/* As wide as its widest reading ("162 / 162"), so the arrows do not shift as the count gains a digit. */}
              <span style={{
                fontFamily: FONT_MONO, fontSize: 11.5, color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums',
                minWidth: `${String(position.total).length * 2 + 3}ch`, textAlign: 'center', boxSizing: 'content-box',
              }}>
                {position.index + 1} / {position.total}
              </span>
              <button type="button" aria-label="Next study" onClick={() => onStep(1)} disabled={position.index === position.total - 1}>
                <span style={{ display: 'flex', transform: 'scaleX(-1)' }}><Icon name="back" size={14} /></span>
              </button>
              <span aria-live="polite" style={SR_ONLY}>
                {stepped ? `${d.name}, study ${position.index + 1} of ${position.total}` : ''}
              </span>
            </span>
          )}
          <CompareSetToggle size="md" inSet={inSet} full={setFull} name={d.name} onToggle={onToggleCompare} />
          <button type="button" onClick={onOpen} className="btn btn--primary study-record-action" style={{ fontWeight: 600 }}>
            Open in explorer →
          </button>
        </div>
      </div>

      {/* ── Fact strip ──────────────────────────────────────────────── */}
      <div className="study-record-strip">
        {d.geo && <Fact icon="link"><span style={{ fontFamily: FONT_MONO }}>{d.geo}</span></Fact>}
        <Fact icon="category"><span style={{ fontStyle: 'italic' }}>{d.organism}</span></Fact>
        <Fact icon="region">{d.region}</Fact>
        {n && (
          <Fact icon="power" title={n.title}>
            <span style={{ fontFamily: FONT_MONO }}>{n.text}</span>
            {card.nVaries && (
              <span style={{ color: COLOR_WARNING_TEXT }} title={`Counts vary across this study's ${d.trackNoun || 'track'}s`}>
                <span aria-hidden="true">*</span>
                {/* The asterisk in words, for a reader who cannot hover it. */}
                <span className="visually-hidden"> (counts vary across this study's {d.trackNoun || 'track'}s)</span>
              </span>
            )}
          </Fact>
        )}
        {disc && (
          <Fact icon="hash" title={`Significant genes and pathways, FDR < ${DEFAULT_FDR_CUTOFF}`}>
            <span style={{ fontFamily: FONT_MONO }}>{disc.genes.toLocaleString()}</span> genes
            <span style={{ color: 'var(--border-dark)' }}>·</span>
            <span style={{ fontFamily: FONT_MONO }}>
              {disc.paths == null
                ? <><span aria-hidden="true">–</span><span className="visually-hidden">not available</span></>
                : disc.paths.toLocaleString()}
            </span> pathways
            {/* Said, not only hovered: bare "491 genes" read as genes measured. */}
            <span style={{ color: 'var(--text-muted)' }}>FDR &lt; {DEFAULT_FDR_CUTOFF}</span>
          </Fact>
        )}
      </div>

      {/* ── Body: tabs | details ────────────────────────────────────── */}
      <div className="study-record-body">
        <div className="study-record-main">
          <div role="tablist" aria-label="Study record sections" className="study-record-tabs motion-indicator" ref={tabIndicator} onKeyDown={onTabKey}>
            {(['overview', 'verification'] as const).map((id) => (
              <button key={id} ref={tabRefs[id]} type="button" role="tab" id={`${titleId}-tab-${id}`}
                aria-selected={tab === id} aria-controls={`${titleId}-panel-${id}`} tabIndex={tab === id ? 0 : -1}
                onClick={() => setTab(id)}>
                <Icon name={id === 'overview' ? 'table' : 'shield'} size={13} />
                {/* The bold label's width is reserved, so selecting never nudges the other tab. */}
                <span className="bold-stable" data-text={id === 'overview' ? 'Overview' : 'Verification'}>
                  {id === 'overview' ? 'Overview' : 'Verification'}
                </span>
              </button>
            ))}
          </div>

          {/* Keyed by study and tab, so each swap starts its section from the
              top. A tab change fades the new section in; a step to another
              study (Previous / Next) swaps at once. */}
          <div key={panelKey} role="tabpanel" id={`${titleId}-panel-${tab}`} aria-labelledby={`${titleId}-tab-${tab}`}
            className={fadePanel ? 'study-record-panel motion-fade' : 'study-record-panel'}>
            {tab === 'overview' ? (
              <>
                {/* Verification first, and never behind a click: what a reader
                    must not miss is stated here as text, and the tab holds the
                    dossier behind it. */}
                <AuthorValidationSummary record={card.validation} onOpenReport={openReport} />

                {/* The result itself, drawn: the volcano replaces the card's
                    result bars, which were a stand-in for it. The exact counts
                    stay below, since the bars' tooltips carried them. */}
                <SectionHeading>Result</SectionHeading>
                <StudyVolcano key={d.id} card={card} onOpen={onOpen} wanted={volcanoWanted} onWant={onWantVolcano}
                  onUnwant={onUnwantVolcano} />
                {disc && <>
                  <SectionHeading>Significant, FDR &lt; {DEFAULT_FDR_CUTOFF}</SectionHeading>
                  <ResultSummaryRows discoveries={disc} />
                </>}
              </>
            ) : (
              <AuthorValidationPanel record={card.validation} />
            )}
          </div>
        </div>

        {/* Keyed by study too: the details swap with the record, at once, and start at the top. */}
        <aside key={d.id} className="study-record-details" aria-label="Study details">
          <div className="study-record-details-head">
            <Icon name="view" size={13} color="var(--text-muted)" />
            Details
          </div>
          {/* Contrasts are passed even though Replicates already names the arms:
              on a multi-contrast dataset the arms show only the DEFAULT pair, and
              a record that omitted the others would understate the study. */}
          <StudyFactTable
            dataset={d}
            facts={card}
            baselineGroup={card.baselineGroup}
            caseGroup={card.caseGroup}
            contrasts={contrasts}
            showLinks
          />
        </aside>
      </div>
    </article>
  );
}
