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

import { useCallback, useMemo } from 'react';
import { VolcanoPlot } from '../gene-explorer/VolcanoPlot';
import '../gene-explorer/volcanoToolbar.css';
import { Spinner } from '../common/Spinner';
import { LoadFailed } from '../common/LoadFailed';
import { SwapLabel } from '../common/SwapLabel';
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

// The plot gives up some of its height on a short window, so the charts under
// it begin on screen; below 300px its labels would start to collide.
const PLOT_HEIGHT = 'clamp(300px, 42dvh, 380px)';

export function CompareSetVolcanoPanel({ state, column, geneSelection, volcano, collapsed, onCollapsedChange }: CompareSetVolcanoPanelProps) {
  const { popData } = state;

  // The shared selection, as this study spells it and only where it has it,
  // renamed symbols included (Gm8773 here for a selected Fam237b).
  const renames = useSymbolRenames();
  // This study's spelling of each selected key, so a click on a marked point
  // can take the right key back out of the shared selection.
  const ownToKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const key of geneSelection.genes) {
      const own = resolveGeneCI(popData, key, renames)?.gene;
      if (own) map.set(own, key);
    }
    return map;
  }, [geneSelection.genes, popData, renames]);
  const ownGenes = useMemo(() => [...ownToKey.keys()], [ownToKey]);
  const { remove, vocabulary } = geneSelection;
  const removeGene = useCallback(
    (gene: string) => remove(ownToKey.get(gene) ?? vocabulary.keyOf(gene)),
    [remove, ownToKey, vocabulary],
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
          {/* Both labels in one cell: the button keeps its width as it flips. */}
          <SwapLabel on={collapsed} onLabel="Show volcano" offLabel="Hide volcano" />
        </button>
      </div>
      {!collapsed && (
        <div className="compare-volcano-frame motion-reveal" style={{ height: PLOT_HEIGHT, padding: '0 8px 8px', display: 'flex', flexDirection: 'column' }}>
          {state.status === 'ready' && popData ? (
            // Keyed by study: picking another one fades its plot in, in place.
            <div key={state.key} className="motion-fade" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
              <VolcanoPlot
                selectedGenes={ownGenes}
                volcano={volcano}
                onAddGene={geneSelection.add}
                onRemoveGene={removeGene}
                onAddGenes={geneSelection.addMany}
                popData={popData}
              />
            </div>
          ) : state.status === 'loading' ? (
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <span className="motion-delayed"><Spinner size={16} label={`Loading ${column.label}…`} /></span>
            </div>
          ) : (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center', justifyContent: 'center', fontSize: 12, textAlign: 'center', padding: '0 24px' }}>
              {state.status === 'failed'
                ? <LoadFailed what={column.label} detail={state.error ?? undefined} onRetry={state.retry ?? undefined} variant="block" />
                : <span style={{ color: COLOR_WARNING_TEXT }}>{column.label} names a track this study does not have.</span>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
