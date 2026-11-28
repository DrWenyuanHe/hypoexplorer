// One study's volcano, above the side-by-side tables, over the SHARED gene
// selection: a point clicked here is a row across every study below.
//
// The volcano component is the explorer's own, with its threshold controls
// and its "Add all" for the threshold-passing set. The shared selection is
// bound to the set's case-folded vocabulary, so a point clicked here (Pomc)
// enters it as the set's key (POMC) with no adapter. What the volcano still
// needs is the reverse: the highlighted points on a mouse volcano must be its
// Pomc, so the keys are resolved to this study's spelling below, and only the
// genes this study carries are highlighted.

import { useMemo } from 'react';
import { VolcanoPlot } from '../gene-explorer/VolcanoPlot';
import '../gene-explorer/volcanoToolbar.css';
import { Spinner } from '../common/Spinner';
import { resolveGeneCI } from '../compare/resolveGene';
import { useSymbolRenames } from '../data/useSymbolRenames';
import type { CompareColumn } from '../compare/compareColumns';
import type { VolcanoView } from '../explorer/explorerSession';
import type { BoundGeneSelection } from '../explorer/geneVocabulary';
import { COLOR_WARNING_TEXT, FONT_MONO } from '../styles/constants';
import type { CompareSetColumnState } from './useCompareSetColumns';

interface CompareSetVolcanoPanelProps {
  state: CompareSetColumnState;
  column: CompareColumn;
  /** The set's shared selection, bound to its case-folded vocabulary. */
  geneSelection: BoundGeneSelection;
  /** The set's shared metric + thresholds: a cutoff set on one study's volcano is the cutoff on the next. */
  volcano: VolcanoView;
  /** Hidden by the reader. Held by the view, so it survives picking another study. */
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
}

const PLOT_HEIGHT = 380;

export function CompareSetVolcanoPanel({ state, column, geneSelection, volcano, collapsed, onCollapsedChange }: CompareSetVolcanoPanelProps) {
  const { popData } = state;

  // The shared selection, as this study spells it and only where it has it,
  // renamed symbols included (Gm8773 here for a selected Fam237b).
  const renames = useSymbolRenames();
  const ownGenes = useMemo(
    () => geneSelection.genes
      .map((g) => resolveGeneCI(popData, g, renames)?.gene)
      .filter((g): g is string => typeof g === 'string'),
    [geneSelection.genes, popData, renames],
  );

  const title = `Volcano · ${column.label}`;

  return (
    <section aria-label={title} style={{ flexShrink: 0, borderBottom: '1px solid var(--border)', background: 'var(--bg-panel)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 12px', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--text-muted)' }}>
          Volcano
        </span>
        <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: column.color, flexShrink: 0 }} />
        <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-primary)' }}>{column.label}</span>
        {column.sublabel && (
          <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: FONT_MONO }}>{column.sublabel}</span>
        )}
        {/* The volcano toolbar's own button vocabulary (gene-explorer/volcanoToolbar.css). */}
        <button type="button" className="gx-btn" onClick={() => onCollapsedChange(!collapsed)} aria-expanded={!collapsed}
          style={{ marginLeft: 'auto' }}>
          {collapsed ? 'Show volcano' : 'Hide volcano'}
        </button>
      </div>
      {!collapsed && (
        <div className="compare-volcano-frame motion-reveal" style={{ height: PLOT_HEIGHT, padding: '0 8px 8px', display: 'flex', flexDirection: 'column' }}>
          {state.status === 'ready' && popData ? (
            <VolcanoPlot
              selectedGenes={ownGenes}
              volcano={volcano}
              onAddGene={geneSelection.add}
              onAddGenes={geneSelection.addMany}
              popData={popData}
            />
          ) : state.status === 'loading' ? (
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Spinner size={16} label={`Loading ${column.label}…`} />
            </div>
          ) : (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center', justifyContent: 'center', fontSize: 12, color: COLOR_WARNING_TEXT, textAlign: 'center', padding: '0 24px' }}>
              <span>
                {state.status === 'failed'
                  ? `${column.label} could not be loaded${state.error ? `: ${state.error}` : ''}.`
                  : `${column.label} names a track this dataset does not have.`}
              </span>
              {state.status === 'failed' && state.retry && (
                <button type="button" className="gx-btn" onClick={state.retry}>Try again</button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
