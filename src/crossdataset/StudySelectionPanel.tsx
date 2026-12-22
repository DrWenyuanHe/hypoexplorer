// The study filters both cross-dataset reports show: the category and quality
// cards, the individual-study picker and the count line, inside the collapsed
// "Study filters" disclosure. It renders a StudySelectionState (studySelection.ts)
// and holds no state of its own but whether it is open, which the history entry
// remembers (common/entryMemory.ts); only the count wording differs by report kind.
//
// Beside the disclosure's summary line is one fixed slot: "Reset" while the
// selection is narrowed, and the Undo offer once it has been reset. Neither
// takes a line of its own, so the results under the filters do not move when
// one appears or leaves.

import { useEffect } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { DatasetCategory } from '../data/datasetCategories';
import { useEntryMemory } from '../common/entryMemory';
import { useUndo } from '../common/UndoNotice';
import { QUALITY_BADGES } from '../data/datasetQualityR460';
import { ICONS } from '../common/toolIcons';
import { DatasetScopePanel, ScopeSummary } from './searchLanding';
import type { StudySelectionState } from './studySelection';

/** Every category appears once; selecting a card never supplies a term. */
export const STUDY_CATEGORY_CARDS: ReadonlyArray<{
  category: DatasetCategory; icon: string; tone: string;
}> = [
  { category: 'Primate atlas', icon: 'cells', tone: '#4C78A8' },
  { category: 'Diet-induced obesity', icon: 'contrast', tone: 'var(--color-obese)' },
  { category: 'Feeding & fasting', icon: 'cells', tone: '#9C755F' },
  { category: 'Leptin, insulin & energy signaling', icon: 'insulin', tone: '#D69E2E' },
  { category: 'Incretin & pharmacology', icon: 'leptin', tone: '#3182CE' },
  { category: 'Microbiome & gut–brain axis', icon: 'coexpression', tone: '#418577' },
  { category: 'Reproduction & development', icon: 'cells', tone: '#B76B8B' },
  { category: 'Developmental programming', icon: 'ko', tone: '#8B7355' },
  { category: 'Aging', icon: 'aging', tone: '#7B61A8' },
  { category: 'Circadian', icon: 'circadian', tone: '#558AA0' },
  { category: 'Stress, immune & disease', icon: 'inflammatory', tone: 'var(--color-obese)' },
];

function ScopeCard({ name, detail, icon, tone = 'var(--accent)', active, onClick, title }: {
  name: string; detail: string; icon: string; tone?: string; active: boolean;
  onClick: () => void; title?: string;
}) {
  return (
    <button type="button" className="qsearch-preset-tile" aria-pressed={active}
      style={{ '--tone': tone } as CSSProperties} title={title} onClick={onClick}>
      <span className="ico">{ICONS[icon]}</span>
      <span className="nm">{name}</span>
      <span className="term">{detail}</span>
    </button>
  );
}

function studyCount(count: number): string {
  return `${count} ${count === 1 ? 'study' : 'studies'}`;
}

/**
 * Going back to every study throws away the categories, ticks and filters the
 * reader set, so it acts at once and offers them back. One hook per report: the
 * "All studies" card, the summary line's "Reset" and an empty state's "Reset
 * study selection" share it, and its notice sits beside the summary line,
 * where it stays visible whether the disclosure is open or not.
 */
export interface StudyReset {
  run: () => void;
  notice: ReactNode;
}

export function useStudyReset(selection: StudySelectionState): StudyReset {
  const undo = useUndo();
  const { value, isDefault, reset, restore } = selection;
  // Any later change to the selection makes the snapshot stale: undoing would
  // throw that change away, so the offer is withdrawn.
  const { dismiss } = undo;
  useEffect(() => { if (!isDefault) dismiss(); }, [isDefault, dismiss]);
  const run = () => {
    if (isDefault) return;
    const prev = value;
    reset();
    undo.offer('Selected all studies', () => restore(prev));
  };
  return { run, notice: undo.notice };
}

function SuggestedStudies({ selection, reset }: { selection: StudySelectionState; reset: () => void }) {
  const { cards, eligibleCards, activeCategories, value: { filters, datasetIds }, toggleCategory, setFilters } = selection;
  return (
    <fieldset className="qsearch-presets">
      <legend className="lbl">Study presets</legend>
      <div className="qsearch-preset-grid">
        <ScopeCard name="All studies" detail={`${cards.length} studies`} icon="library"
          active={activeCategories === null && !filters.minSamples && filters.requiredChecks.length === 0 && datasetIds === null}
          onClick={reset} />
        {STUDY_CATEGORY_CARDS.map(({ category, icon, tone }) => (
          <ScopeCard key={category} name={category}
            detail={studyCount(eligibleCards.filter((card) => card.dataset.category === category).length)}
            icon={icon} tone={tone} active={!!activeCategories?.has(category)}
            onClick={() => toggleCategory(category)} />
        ))}
      </div>
      <div className="qsearch-quality-grid">
        <ScopeCard name="Larger groups" detail="At least 5 samples per group" icon="cells"
          title="Measured sample counts for the default population and comparison; counts can differ in other populations."
          active={filters.minSamples > 0}
          onClick={() => setFilters({ ...filters, minSamples: filters.minSamples ? 0 : 5 })} />
        {QUALITY_BADGES.map(({ key, label, description }) => (
          <ScopeCard key={key} name={label} detail="Passed" icon="tracker"
            title={description} active={filters.requiredChecks.includes(key)}
            onClick={() => setFilters({
              ...filters,
              requiredChecks: filters.requiredChecks.includes(key)
                ? filters.requiredChecks.filter((check) => check !== key)
                : [...filters.requiredChecks, key],
            })} />
        ))}
      </div>
    </fieldset>
  );
}

/**
 * The collapsed "Study filters" disclosure a report places beside the results
 * it narrows. `reset` is the report's own useStudyReset, when its empty states
 * offer the same reset; without one the panel keeps its own. `page` names the
 * report it is on ("gene:POMC").
 */
export function StudySelectionPanel({ page, selection, reset }: { page: string; selection: StudySelectionState; reset?: StudyReset }) {
  const { kind, cards, availableDatasets, selectedDatasets, awaitingCounts, isDefault, value: { filters, datasetIds }, setDatasetIds } = selection;
  const [opened, setOpened] = useEntryMemory(page);
  const own = useStudyReset(selection);
  const studyReset = reset ?? own;
  const population = kind === 'pathway' ? 'pathway-capable studies' : 'studies';
  return (
    <div className="report-filters-wrap">
    <details className="report-filters" open={opened.filters ?? false} onToggle={(e) => setOpened('filters', e.currentTarget.open)}>
      <summary>
        <span aria-hidden="true" className="report-filters-chevron motion-chevron motion-chevron--side">▾</span>
        Study filters <span className="report-filters-count">{awaitingCounts
        ? 'Loading sample counts…'
        : `${selectedDatasets.length} of ${cards.length} studies`}</span></summary>
      <div>
        <SuggestedStudies selection={selection} reset={studyReset.run} />
        <DatasetScopePanel datasets={availableDatasets} selected={datasetIds} onChange={setDatasetIds} allowEmpty />
        <ScopeSummary>
          <span role="status">{awaitingCounts ? 'Loading sample counts…' : `${selectedDatasets.length} of ${cards.length} ${population} selected`}</span>
          {filters.minSamples > 0 && <span className="qsearch-filter-note">Sample counts apply to the default population and comparison; other populations may differ. Unknown counts are excluded.</span>}
          {filters.requiredChecks.length > 0 && <span className="qsearch-filter-note">Only studies passing each selected quality check are included.</span>}
          {!awaitingCounts && selectedDatasets.length === 0 && <span className="qsearch-filter-note">No studies match. Change the filters or choose All studies.</span>}
        </ScopeSummary>
      </div>
    </details>
    {/* Outside the summary (a control inside it would toggle the disclosure) and
        beside it: the way back while the selection is narrowed, then the Undo offer. */}
    <div className="report-filters-slot">
      {studyReset.notice ?? (!isDefault && !awaitingCounts && (
        // Reset removes itself: focus goes to the disclosure's own line, not to the page.
        <button type="button" className="inline-action" aria-label="Reset the study filters to all studies"
          onClick={(event) => {
            const summary = event.currentTarget.closest('.report-filters-wrap')?.querySelector<HTMLElement>('summary');
            studyReset.run();
            summary?.focus();
          }}>Reset</button>
      ))}
    </div>
    </div>
  );
}
