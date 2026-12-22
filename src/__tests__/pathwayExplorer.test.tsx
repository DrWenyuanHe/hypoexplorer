import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { PathwayExplorerTab } from '../pathway-explorer/PathwayExplorerTab';
import { buildPopData } from '../data/buildPopData';
import { POP_E9_FIXTURE, MACAQUE_DATASET, MACAQUE_CONTRAST } from './fixtures';
import type { PathwayRecordWithDb } from '../types';
import type { PathwayStatus } from '../data/explorerStore';
import { DOWN_TEXT_COLOR, NEUTRAL_TEXT_COLOR, UP_TEXT_COLOR } from '../styles/constants';
import { usePathwayView } from '../explorer/explorerSession';

// PathwayExplorerTab is a controlled component (search/DB/FDR/sort live in App).
// A small stateful harness lets us drive the filter + sort controls and observe
// the rendered table. The POP_E9 fixture has 8 pathways across the 4 DBs, with
// GOBP_NEURON_DIFFERENTIATION the strongest by |NES| and lowest by padj.
const popData = buildPopData(POP_E9_FIXTURE, MACAQUE_DATASET, MACAQUE_CONTRAST)!;

function Harness({ data = popData, status = 'ready', onRetry = () => {} }: {
  data?: typeof popData; status?: PathwayStatus; onRetry?: () => void;
}) {
  // The REAL slice, not a stub — its defaults (all DBs on, FDR 1.0, sort 'nes')
  // are the ones App opens with, so the harness cannot drift from production.
  const pathway = usePathwayView<PathwayRecordWithDb>();
  return <PathwayExplorerTab pathway={pathway} popData={data} pathwayStatus={status} onRetryPathways={onRetry} />;
}

const firstRow = (container: HTMLElement) => container.querySelector('tbody tr')?.textContent ?? '';

describe('PathwayExplorerTab — filters', () => {
  it('drops a database\'s pathways when its toggle is unchecked', () => {
    render(<Harness />);
    expect(screen.getByText('(8 total)')).toBeTruthy();
    // HALLMARK contributes 2 pathways.
    fireEvent.click(screen.getByRole('checkbox', { name: 'HALLMARK' }));
    expect(screen.getByText('(6 total)')).toBeTruthy();
  });

  it('filters by the FDR (padj) threshold slider', () => {
    const { container } = render(<Harness />);
    expect(screen.getByText('(8 total)')).toBeTruthy();
    const slider = container.querySelector('input[type="range"]')!;
    fireEvent.change(slider, { target: { value: '0.1' } });
    // padj ≤ 0.10 keeps GOBP_NEURON_DIFFERENTIATION (0.05), HALLMARK_INFLAMMATORY (0.06), KEGG_INSULIN (0.10).
    expect(screen.getByText('(3 total)')).toBeTruthy();
  });
});

describe('PathwayExplorerTab — sorting', () => {
  it('reorders rows by the column headers, its only sort control', () => {
    const { container } = render(<Harness />);
    // Default sort = By Magnitude (|NES| desc).
    expect(firstRow(container)).toMatch(/GOBP_NEURON_DIFFERENTIATION/);
    expect(screen.queryByRole('group', { name: 'Sort pathways' })).toBeNull();

    const thead = container.querySelector('thead')!;
    fireEvent.click(within(thead).getByText('Pathway'));
    expect(firstRow(container)).toMatch(/GOBP_APOPTOSIS/);

    // Clicking the FDR column header sorts by padj ascending.
    fireEvent.click(within(thead).getByText('FDR'));
    expect(firstRow(container)).toMatch(/GOBP_NEURON_DIFFERENTIATION/);
  });
});

describe('PathwayExplorerTab — no rows to show', () => {
  const none = { ...popData, allPathways: [] };
  const ABSENT = 'No pathway enrichment results for this track.';

  it('says the results are loading while the file is on its way', () => {
    render(<Harness data={none} status="loading" />);
    expect(screen.getByRole('status').textContent).toBe('Loading the pathway results…');
    expect(screen.queryByText(ABSENT)).toBeNull();
    // Nothing was counted, so there is no count.
    expect(screen.queryByText(/total\)/)).toBeNull();
  });

  it('says the results could not be loaded, with a Try again that asks again', () => {
    const onRetry = vi.fn();
    const { rerender } = render(<Harness data={none} status="failed" onRetry={onRetry} />);
    expect(screen.getByRole('alert').textContent).toMatch(/^Could not load the pathway results\./);
    expect(screen.queryByText(ABSENT)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    rerender(<Harness data={none} status="retrying" onRetry={onRetry} />);
    // The second try is under way: the message stays, and pressing again asks nothing more.
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('offers no Try again for a file that arrived unreadable', () => {
    render(<Harness data={none} status="unreadable" />);
    expect(within(screen.getByRole('alert')).queryByRole('button')).toBeNull();
  });

  it('says there are no results only when there are none', () => {
    render(<Harness data={none} />);
    expect(screen.getByText(ABSENT)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('PathwayExplorerTab — rows', () => {
  const row = (over: Partial<PathwayRecordWithDb>): PathwayRecordWithDb =>
    ({ db: 'GO_BP', pathway: 'x', NES: 1, pval: 0.01, padj: 0.01, size: 10, leadingEdge: [], ...over });

  it('colours the NES of a pathway that passes the FDR call, and no other', () => {
    render(<Harness data={{ ...popData, allPathways: [
      row({ pathway: 'up', NES: 2.4 }), row({ pathway: 'down', NES: -2.3 }), row({ pathway: 'nominal', NES: -2.2, padj: 0.2 }),
    ] }} />);
    const probe = document.createElement('span');
    const css = (color: string) => { probe.style.color = color; return probe.style.color; };
    const nesOf = (name: string) => (screen.getByText(name).closest('tr')!.children[2] as HTMLElement);
    expect(nesOf('up').style.color).toBe(css(UP_TEXT_COLOR));
    expect(nesOf('down').style.color).toBe(css(DOWN_TEXT_COLOR));
    expect(nesOf('nominal').style.color).toBe(css(NEUTRAL_TEXT_COLOR));
    // The sign still says which way.
    expect(nesOf('nominal').textContent).toMatch(/^[−-]2\.200$/);
  });

  it('prints a long name whole and leaves the cut to the column', () => {
    const name = 'negative regulation of transcription from RNA polymerase II promoter in response to stress';
    render(<Harness data={{ ...popData, allPathways: [row({ pathway: name })] }} />);
    expect(screen.getByText(name)).toBeTruthy();
  });
});
