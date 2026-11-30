// The control behind listingModeStore, and the q explanation the result tables
// attach to their q / FDR / padj columns.
//
// Rendered above the search portal's results and in the gene and pathway
// reports; the pick lives in the store, so every copy shows the same state and
// one click relists every view.

import type { CSSProperties, ReactNode } from 'react';
import { DEFAULT_FDR_CUTOFF, NOMINAL_P_CUTOFF } from './policy';
import { setListingMode, useListingMode, type ListingMode } from './listingModeStore';
import { nominalCaveat } from './listingWords';
import { HelpTip } from '../common/HelpTip';
import { useSelectionIndicator } from '../common/selectionIndicator';
import './listingMode.css';

/**
 * What q is, in one tooltip. Shared by every q / FDR / padj column so the
 * explanation cannot drift between views.
 */
export const Q_EXPLANATION =
  'q (labelled FDR or padj in some tables) is the FDR-adjusted p-value: p-values after Benjamini–Hochberg correction within one comparison '
  + '(across its genes, or across the gene sets of one pathway collection). It is the lowest '
  + 'false-discovery rate at which this result would count as a hit, so q < '
  + `${DEFAULT_FDR_CUTOFF} keeps the expected share of false hits below ${+(DEFAULT_FDR_CUTOFF * 100).toFixed(2)}%. HypoExplorer shows the value `
  + 'each study\'s own analysis produced; it computes no q of its own.';

/**
 * A q / FDR / padj label that explains itself. Where it may hold a control (a
 * table header) the explanation sits behind the shared (?) HelpTip, which
 * hover, focus and a tap all open; a title alone reached neither a touch
 * screen nor a keyboard. Pass `focusable={false}` inside an element that is
 * already interactive (a row that is a button), where a nested control would
 * be invalid: the term then carries the explanation as its title.
 */
export function QTerm({ children = 'q', focusable = true }: { children?: ReactNode; focusable?: boolean }) {
  const term = <abbr className="q-term" title={Q_EXPLANATION}>{children}</abbr>;
  if (!focusable) return term;
  return (
    <span className="q-term-wrap">
      {term}
      <HelpTip label={`About ${typeof children === 'string' ? children : 'q'}`} width={320}>
        <p>{Q_EXPLANATION}</p>
      </HelpTip>
    </span>
  );
}

const OPTIONS: ReadonlyArray<{ value: ListingMode; label: string; title: string }> = [
  {
    value: 'fdr',
    label: `FDR < ${DEFAULT_FDR_CUTOFF}`,
    title: `List only the tracks that pass FDR < ${DEFAULT_FDR_CUTOFF}.`,
  },
  {
    value: 'nominal',
    label: `p < ${NOMINAL_P_CUTOFF}`,
    title: `Also list tracks with raw p < ${NOMINAL_P_CUTOFF} that miss FDR, labelled "p < ${NOMINAL_P_CUTOFF} only". `
      + `They are ${nominalCaveat()} Counts stay on FDR.`,
  },
];

/**
 * What the two listings mean, behind the toggle's (?) so the reports need no
 * paragraph about it. `kind` names what a nominal result is not corrected for.
 */
export function SignificanceHelp({ kind }: { kind?: 'gene' | 'pathway' }) {
  return (
    <>
      <p>
        <b>FDR &lt; {DEFAULT_FDR_CUTOFF}</b> lists only the tracks that pass the false-discovery-rate cutoff.
        {' '}{Q_EXPLANATION}
      </p>
      <p>
        <b>p &lt; {NOMINAL_P_CUTOFF}</b> also lists tracks whose raw p-value is below {NOMINAL_P_CUTOFF} but
        that do not pass FDR. They follow the FDR results, marked <i>p &lt; {NOMINAL_P_CUTOFF} only</i>, and
        are {nominalCaveat(kind)}
      </p>
      <p>Counts of significant tracks always use FDR, whichever listing is shown.</p>
    </>
  );
}

/**
 * `help`: a view's own explanation (how to read its rows, symbols it stores),
 * shown first behind the same (?) so the view needs no paragraph of its own;
 * `helpLabel` then names that (?) for what it now covers.
 */
export function ListingModeToggle({ style, kind, help, helpLabel }: {
  style?: CSSProperties;
  kind?: 'gene' | 'pathway';
  help?: ReactNode;
  helpLabel?: string;
}) {
  const mode = useListingMode();
  // The pick's fill slides between the two options (motion.css .motion-indicator--fill).
  const indicator = useSelectionIndicator<HTMLFieldSetElement>();
  return (
    <div className="listing-mode" style={style}>
      <span className="listing-mode-label" aria-hidden="true">List</span>
      <fieldset className="listing-mode-options motion-indicator motion-indicator--fill" ref={indicator}>
        {/* Visually hidden: names the group for a screen reader without taking space. */}
        <legend className="listing-mode-legend">Tracks to list</legend>
        {OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={mode === option.value}
            title={option.title}
            onClick={() => setListingMode(option.value)}
          >
            {/* Always rendered, shown only when pressed, so the buttons keep their width.
                With the fill, the state never rests on colour alone. */}
            <span className="listing-mode-check" aria-hidden="true">✓</span>
            {option.label}
          </button>
        ))}
      </fieldset>
      <HelpTip label={helpLabel ?? `About FDR and p < ${NOMINAL_P_CUTOFF}`} width={help ? 380 : undefined}>
        {help}
        <SignificanceHelp kind={kind} />
      </HelpTip>
    </div>
  );
}
