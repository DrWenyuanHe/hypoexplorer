// The control behind listingModeStore, and the FDR explanation the result tables
// attach to their FDR columns.
//
// Rendered above the search portal's results and in the gene and pathway
// reports; the pick lives in the store, so every copy shows the same state and
// one click relists every view.

import { useId, type CSSProperties, type ReactNode } from 'react';
import { DEFAULT_FDR_CUTOFF, NOMINAL_P_CUTOFF } from './policy';
import { setListingMode, useListingMode, type ListingMode } from './listingModeStore';
import { nominalCaveat } from './listingWords';
import { HelpTip } from '../common/HelpTip';
import { useSelectionIndicator } from '../common/selectionIndicator';
import './listingMode.css';

/**
 * What the FDR column holds, in one tooltip. Shared by every FDR column so the
 * explanation cannot drift between views. The interface says FDR throughout;
 * q and padj are named once here, as the labels other tables use. Every value
 * is from the site's own pipeline (Methods, Differential expression), not from
 * the paper, and the text says so: a reader compares it with the paper's.
 */
export const Q_EXPLANATION =
  'FDR (called q or padj in some tables) is the FDR-adjusted p-value: p-values after Benjamini–Hochberg correction within one comparison '
  + '(across its genes, or across the gene sets of one pathway collection). It is the lowest '
  + 'false-discovery rate at which this result would count as a hit, so FDR < '
  + `${DEFAULT_FDR_CUTOFF} keeps the expected share of false hits below ${+(DEFAULT_FDR_CUTOFF * 100).toFixed(2)}%. The values come from `
  + 'HypoExplorer\'s own reanalysis of each study, so they can differ from the published ones. No FDR is computed across studies.';

/**
 * An FDR label that explains itself. Where it may hold a control (a
 * table header) the explanation sits behind the shared (?) HelpTip, which
 * hover, focus and a tap all open; a title alone reached neither a touch
 * screen nor a keyboard. Pass `focusable={false}` inside an element that is
 * already interactive (a row that is a button), where a nested control would
 * be invalid: the term then carries the explanation as its title.
 */
export function QTerm({ children = 'FDR', focusable = true }: { children?: ReactNode; focusable?: boolean }) {
  const term = <abbr className="q-term" title={Q_EXPLANATION}>{children}</abbr>;
  if (!focusable) return term;
  return (
    <span className="q-term-wrap">
      {term}
      <HelpTip label={`About ${typeof children === 'string' ? children : 'FDR'}`} width={320}>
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

export function ListingModeToggle({ style, kind, disabledReason, help, helpLabel }: {
  style?: CSSProperties;
  kind?: 'gene' | 'pathway';
  /**
   * Why the choice changes nothing where the control is shown. The control
   * then keeps showing the pick but does not answer, and gives this reason:
   * on hover, to a screen reader, and at the top of its (?) for touch and keys.
   */
  disabledReason?: string;
  /**
   * A view's own explanation (how to read its rows, symbols it stores), shown
   * behind the same (?) before the FDR / p explanation, so the view needs no
   * paragraph of its own; `helpLabel` then names that (?) for what it now covers.
   */
  help?: ReactNode;
  helpLabel?: string;
}) {
  const mode = useListingMode();
  const reasonId = useId();
  // The pick's fill slides between the two options (motion.css .motion-indicator--fill).
  const indicator = useSelectionIndicator<HTMLFieldSetElement>();
  return (
    <div className="listing-mode" style={style} data-disabled={disabledReason ? '' : undefined}>
      <span className="listing-mode-label" aria-hidden="true">List</span>
      <fieldset className="listing-mode-options motion-indicator motion-indicator--fill" ref={indicator}
        aria-describedby={disabledReason ? reasonId : undefined}>
        {/* Visually hidden: names the group for a screen reader without taking space. */}
        <legend className="listing-mode-legend">Tracks to list</legend>
        {OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={mode === option.value}
            aria-disabled={disabledReason ? true : undefined}
            title={disabledReason ?? option.title}
            onClick={disabledReason ? undefined : () => setListingMode(option.value)}
          >
            {/* Always rendered, shown only when pressed, so the buttons keep their width.
                With the fill, the state never rests on colour alone. */}
            <span className="listing-mode-check" aria-hidden="true">✓</span>
            {option.label}
          </button>
        ))}
      </fieldset>
      {disabledReason && <span id={reasonId} className="visually-hidden">{disabledReason}</span>}
      <HelpTip label={helpLabel ?? `About FDR and p < ${NOMINAL_P_CUTOFF}`} width={help ? 380 : undefined}>
        {disabledReason && <p><b>Not used on this tab.</b> {disabledReason}</p>}
        {help}
        <SignificanceHelp kind={kind} />
      </HelpTip>
    </div>
  );
}
