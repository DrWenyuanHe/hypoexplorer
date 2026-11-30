import { useState, type ComponentProps } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PathwayReport, rankPathways } from '../crossdataset/PathwayReport';
import { DEFAULT_STUDY_SELECTION } from '../crossdataset/studySelectionLink';

/** The report over a selection held outside it, as the router holds it. */
function Report(props: Omit<ComponentProps<typeof PathwayReport>, 'pathway' | 'selection' | 'onSelectionChange'>) {
  const [selection, setSelection] = useState(DEFAULT_STUDY_SELECTION);
  return <PathwayReport pathway="HALLMARK_ADIPOGENESIS" selection={selection} onSelectionChange={setSelection} {...props} />;
}

// The report's study filters: category cards narrow the report in place, and
// the per-dataset picker starts closed. Neither starts a new search.
describe('PathwayReport — study filters', () => {
  it('selects category cards without starting a new search', () => {
    const onSearchPathway = vi.fn();
    render(<Report onHome={() => {}} onSearchPathway={onSearchPathway} />);
    fireEvent.click(screen.getByRole('button', { name: /^Aging / }));
    fireEvent.click(screen.getByRole('button', { name: /^Circadian / }));
    expect(screen.getByRole('button', { name: /^Aging / })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /^Circadian / })).toHaveAttribute('aria-pressed', 'true');
    expect(onSearchPathway).not.toHaveBeenCalled();
  });

  it('offers the study picker, closed, over the pathway-capable datasets', () => {
    render(<Report onHome={() => {}} onSearchPathway={() => {}} />);
    const toggle = screen.getByRole('button', { name: /^Datasets/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});

// ─── Pathway search ranking ─────────────────────────────────────────────────────
describe('rankPathways', () => {
  const index = ['GOBP_RESPONSE_TO_INSULIN', 'HALLMARK_ADIPOGENESIS', 'INSULIN', 'INSULIN_SECRETION', 'KEGG_INSULIN_SIGNALING'];
  it('lists the exact name first, then names starting with it, then names containing it', () => {
    expect(rankPathways(index, 'insulin')).toEqual(['INSULIN', 'INSULIN_SECRETION', 'GOBP_RESPONSE_TO_INSULIN', 'KEGG_INSULIN_SIGNALING']);
  });
  it('asks for two characters and caps the list', () => {
    expect(rankPathways(index, 'i')).toEqual([]);
    expect(rankPathways(index, 'in', 2)).toHaveLength(2);
  });
});

// ─── PathwayReport chrome (data path verified live in the preview) ──────────────
describe('PathwayReport', () => {
  it('renders the view chrome for the requested pathway', () => {
    render(<Report onHome={() => {}} onSearchPathway={() => {}} />);
    expect(screen.getByText('Pathway report')).toBeTruthy();
    expect(screen.getAllByText('HALLMARK_ADIPOGENESIS').length).toBeGreaterThan(0);
  });

  it('fires onHome from the nav', () => {
    const onHome = vi.fn();
    render(<Report onHome={onHome} onSearchPathway={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /^Home$/ }));
    expect(onHome).toHaveBeenCalled();
  });
});
