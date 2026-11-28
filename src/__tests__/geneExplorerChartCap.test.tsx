import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { makePopData, stubVolcanoView } from './fixtures';
import { useGeneSelection } from '../explorer/explorerSession';
import type { GeneDERecord } from '../types';

// The bar-chart pop-up draws the first 50 charts of a long selection, and the
// volcano's "Add all" offers an Undo. These pin two edges of that pass:
//   - Download PNG covers the WHOLE selection, not only the charts on screen;
//   - the Undo is withdrawn by any change to the selection, even a
//     replacement of the same length.
// The chart, the volcano and the html2canvas pass are stood in for: what is
// under test is which tiles the snapshot sees and when the offer goes.

const captured: number[] = [];

vi.mock('../gene-explorer/BarSEMChart', () => ({
  BarSEMChart: ({ gene }: { gene: string }) => <div data-testid="chart-tile" data-gene={gene} />,
  preloadBarSEMChart: () => Promise.resolve(),
}));

vi.mock('../gene-explorer/VolcanoPlot', () => ({
  VolcanoPlot: ({ onAddGenes, toolbarBelow }: { onAddGenes: (g: string[]) => void; toolbarBelow?: React.ReactNode }) => (
    <div>
      <button type="button" onClick={() => onAddGenes(['G60', 'G61'])}>Add all passing</button>
      {toolbarBelow}
    </div>
  ),
}));

vi.mock('../utils/lazyExport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/lazyExport')>();
  return {
    ...actual,
    withExportEvidence: <T,>(fn: () => T) => Promise.resolve(fn()),
    withHtml2Canvas: <T,>(fn: (h2c: unknown) => Promise<T>) => fn(async (el: HTMLElement) => {
      captured.push(el.querySelectorAll('[data-testid="chart-tile"]').length);
      return { toDataURL: () => 'data:image/png;base64,' } as unknown as HTMLCanvasElement;
    }),
  };
});

const { GeneExplorerTab } = await import('../gene-explorer/GeneExplorerTab');

const GENES = Array.from({ length: 62 }, (_, i) => `G${i}`);
const de: GeneDERecord[] = GENES.map((gene) => ({ gene, logFC: 1, PValue: 0.01, FDR: 0.05 }));
const popData = makePopData({ de, cpm: Object.fromEntries(GENES.map((g) => [g, [1, 2, 3, 4]])) });

function Harness({ initial }: { initial: string[] }) {
  const selection = useGeneSelection(initial);
  const [volcano] = useState(() => stubVolcanoView());
  return (
    <>
      <button type="button" onClick={() => selection.replace(GENES.slice(1, 1 + selection.genes.length))}>
        Replace same size
      </button>
      <GeneExplorerTab geneSelection={selection} volcano={volcano} popData={popData} />
    </>
  );
}

describe('GeneExplorerTab bar-chart cap', () => {
  it('downloads every selected gene as PNG while showing only the first 50', async () => {
    captured.length = 0;
    render(<Harness initial={GENES.slice(0, 60)} />);
    fireEvent.click(screen.getByRole('button', { name: /^bar charts$/i }));
    const dialog = await screen.findByRole('dialog', { name: /Bar charts/i });
    expect(dialog.querySelectorAll('[data-testid="chart-tile"]')).toHaveLength(50);

    const png = [...dialog.querySelectorAll('button')].find((b) => /download png/i.test(b.textContent || ''))!;
    await act(async () => { fireEvent.click(png); });
    await waitFor(() => expect(captured).toEqual([60]));
    // The on-screen cap is back once the snapshot is taken.
    await waitFor(() => expect(dialog.querySelectorAll('[data-testid="chart-tile"]')).toHaveLength(50));
  });
});

describe('GeneExplorerTab "Add all" undo', () => {
  it('withdraws the offer when the selection is replaced by a list of the same size', async () => {
    render(<Harness initial={['G0', 'G1']} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add all passing' }));
    expect(await screen.findByText('Added 2 genes')).toBeTruthy();

    // Four genes before, four after: only the identity of the list changed.
    fireEvent.click(screen.getByRole('button', { name: 'Replace same size' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull());
  });
});
