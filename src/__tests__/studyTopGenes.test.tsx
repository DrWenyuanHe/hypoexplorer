import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import { useState, type ComponentProps } from 'react';
import { StudyVolcano, TopGenes } from '../library/StudyVolcano';
import { getDataset } from '../data/datasets';
import type { VolcanoView } from '../explorer/explorerSession';
import { NEUTRAL_TEXT_COLOR, UP_TEXT_COLOR } from '../styles/constants';
import type { PopData, VolcanoPoint } from '../types';

const downloadFile = vi.hoisted(() => vi.fn());
vi.mock('../utils/exportAction', async (importOriginal) => ({ ...(await importOriginal<object>()), downloadFile }));

// The study record's top-gene panel: the lists, the gene search and the pass
// list's download. The record's volcano needs a track bundle, which jsdom never
// receives, so the panel is exercised here on a small hand-made table.

const pt = (gene: string, logfc: number, fdr: number, pval = fdr / 10): VolcanoPoint => ({
  gene, logfc, pval, fdr, yPval: -Math.log10(pval), yFdr: -Math.log10(fdr),
});

const POINTS: VolcanoPoint[] = [
  pt('Nr6a1', 2.3, 0.0005),
  pt('Hsph1', 2.0, 0.0006),
  pt('Aldh3a1', -7.4, 0.00005),
  pt('Gapdh', -0.9, 0.091),
];

const popData = {
  volcanoPts: POINTS,
  geneNames: POINTS.map((p) => p.gene),
  meta: { code: 'arcuate' }, groups: [], groupSamples: {},
  deByGene: Object.fromEntries(POINTS.map((p) => [p.gene, { gene: p.gene, logFC: p.logfc, PValue: p.pval, FDR: p.fdr }])),
} as unknown as PopData;

const fdr05: VolcanoView = {
  metric: 'fdr', selectMetric: vi.fn(),
  logFCThresh: 0, setLogFCThresh: vi.fn(),
  sigThresh: -Math.log10(0.05), setSigThresh: vi.fn(),
};

function renderPanel() {
  const onSelect = vi.fn();
  const onToggle = vi.fn();
  render(
    <TopGenes popData={popData} volcano={fdr05} caseLabel="Palmitate"
      selected={[]} onToggle={onToggle} onSelect={onSelect} />,
  );
  return { panel: within(screen.getByRole('complementary', { name: 'Top genes' })), onSelect, onToggle };
}

describe('Study record top genes', () => {
  it('lists the passing genes each way, and only those', () => {
    const { panel } = renderPanel();
    expect(panel.getByText('Up in Palmitate')).toBeTruthy();
    expect(panel.getByRole('button', { name: /^Nr6a1/ })).toBeTruthy();
    expect(panel.getByRole('button', { name: /^Aldh3a1/ })).toBeTruthy();
    // FDR 0.091 fails the cutoff, so it is not a top gene.
    expect(panel.queryByRole('button', { name: /^Gapdh/ })).toBeNull();
    expect(panel.getByText('3 passing')).toBeTruthy();
    expect(panel.getByRole('button', { name: /^Download/ })).not.toBeDisabled();
  });

  it('names the download after the study, not only its track', async () => {
    render(<TopGenes popData={{ ...popData, dataset: getDataset('mouse_arc_hfd_gse225038') } as PopData} volcano={fdr05}
      caseLabel="Palmitate" selected={[]} onToggle={vi.fn()} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /^Download/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /^CSV/ }));
    await vi.waitFor(() => expect(downloadFile).toHaveBeenCalled());
    expect(downloadFile.mock.calls[0][0]).toMatch(/^mouse_arc_hfd_gse225038_arcuate_.*passing_genes\.csv$/);
  });

  it('finds a gene case-insensitively and says whether it passes', () => {
    const { panel, onSelect } = renderPanel();
    const input = panel.getByRole('searchbox', { name: 'Find a gene in this study' });
    fireEvent.change(input, { target: { value: 'nr6a1' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    expect(onSelect).toHaveBeenCalledWith('Nr6a1');
    expect(panel.getByText(/Up/, { selector: 'span' })).toBeTruthy();
    expect(panel.getByText(/in Palmitate at FDR/)).toBeTruthy();
  });

  it('tells "tested but not passing" apart from "not tested"', () => {
    const { panel, onSelect } = renderPanel();
    const input = panel.getByRole('searchbox', { name: 'Find a gene in this study' });

    fireEvent.change(input, { target: { value: 'GAPDH' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    expect(panel.getByText(/Tested, but does not pass/)).toBeTruthy();
    expect(onSelect).toHaveBeenLastCalledWith('Gapdh');

    fireEvent.change(input, { target: { value: 'Pomc' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    // Absent from the table is not "not significant": there is no statistic.
    expect(panel.getByText(/is not in this track's results/)).toBeTruthy();
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('colours a fold change only when the gene passes FDR', () => {
    const { panel } = renderPanel();
    expect(within(panel.getByRole('button', { name: /^Nr6a1/ })).getByText('+2.30')).toHaveStyle({ color: UP_TEXT_COLOR });
    expect(panel.getByText('↑')).toHaveStyle({ color: UP_TEXT_COLOR });
    const input = panel.getByRole('searchbox', { name: 'Find a gene in this study' });
    fireEvent.change(input, { target: { value: 'Gapdh' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    expect(panel.getByText(/0\.90/)).toHaveStyle({ color: NEUTRAL_TEXT_COLOR });
  });

  it('suggests symbols as the reader types', () => {
    const { panel, onSelect } = renderPanel();
    fireEvent.change(panel.getByRole('searchbox', { name: 'Find a gene in this study' }), { target: { value: 'hs' } });
    fireEvent.click(panel.getByRole('button', { name: 'Hsph1' }));
    expect(onSelect).toHaveBeenCalledWith('Hsph1');
  });
});

describe('Study record volcano', () => {
  it('keeps the keyboard in its place when Show or Hide takes itself away', async () => {
    const card = { dataset: getDataset('mouse_arc_hfd_gse225038') } as ComponentProps<typeof StudyVolcano>['card'];
    function Record() {
      const [wanted, setWanted] = useState(false);
      return <StudyVolcano card={card} onOpen={vi.fn()} wanted={wanted} onWant={() => setWanted(true)} onUnwant={() => setWanted(false)} />;
    }
    render(<Record />);
    const section = screen.getByRole('region', { name: 'Volcano plot' });
    for (const name of ['Show volcano plot', 'Hide volcano']) {
      const button = screen.getByRole('button', { name });
      button.focus();
      await act(async () => { fireEvent.click(button); });
      expect(button.isConnected).toBe(false);
      expect(section.contains(document.activeElement)).toBe(true);
    }
  });
});
