import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { SummaryTable } from '../gene-explorer/SummaryTable';
import { makePopData } from './fixtures';

// The gene summary's FDR column follows the one p/q display rule (fmtP/fmtFDR):
// a small q keeps its order of magnitude instead of rounding to 0.000, and an
// underflowed q shows the '< 1e-300' sentinel.
describe('SummaryTable FDR column', () => {
  it('formats q-values with the shared p/q display rule', () => {
    render(<SummaryTable selectedGenes={['SMALL', 'ZERO', 'LARGE']} onRemove={vi.fn()} popData={makePopData({
      de: [
        { gene: 'SMALL', logFC: 2, PValue: 0.00001, FDR: 0.00014 },
        { gene: 'ZERO', logFC: 3, PValue: 0, FDR: 0 },
        { gene: 'LARGE', logFC: 0.1, PValue: 0.2, FDR: 0.4 },
      ],
    })} />);
    const fdrCell = (gene: string) => within(screen.getByText(gene).closest('tr')!).getAllByRole('cell')[3].textContent;
    expect(fdrCell('SMALL')).toBe('1.4e-4');
    expect(fdrCell('ZERO')).toBe('< 1e-300');
    expect(fdrCell('LARGE')).toBe('0.400');
  });
});

// A gene the study did not detect used to read as a measured result: log₂FC
// 0.000, p 1.000 and two group means of 0.00.
describe('SummaryTable, genes without a result', () => {
  const popData = makePopData({
    de: [
      { gene: 'UP', logFC: 2, PValue: 0.001, FDR: 0.01 },
      { gene: 'DOWN', logFC: -1, PValue: 0.02, FDR: 0.04 },
      { gene: 'FLAT', logFC: 0, PValue: 1, FDR: 1 },
    ],
    cpm: { UP: [1, 1, 4, 4], DOWN: [4, 4, 2, 2], FLAT: [0, 0, 0, 0], UNTESTED: [1, 0, 0, 0] },
  });
  const cells = (gene: string) =>
    within(screen.getByText(gene).closest('tr')!).getAllByRole('cell').slice(0, 7).map((c) => c.textContent);
  const order = () => [...document.querySelectorAll('tbody tr td:first-child > span:first-child')].map((s) => s.textContent);

  it('says "not detected" in words and shows no figure at all', () => {
    render(<SummaryTable selectedGenes={['ABSENT']} onRemove={vi.fn()} popData={popData} />);
    expect(cells('ABSENT')).toEqual(['ABSENTnot detected', '–', '–', '–', '–', '–', '–']);
  });

  it('keeps a measured zero a zero', () => {
    render(<SummaryTable selectedGenes={['FLAT']} onRemove={vi.fn()} popData={popData} />);
    expect(cells('FLAT')).toEqual(['FLAT', '0.000', '1.000', '1.000', 'ns', '0.00', '0.00']);
  });

  it('tells a gene that was measured but not tested apart, with its means', () => {
    render(<SummaryTable selectedGenes={['UNTESTED']} onRemove={vi.fn()} popData={popData} />);
    expect(cells('UNTESTED')).toEqual(['UNTESTEDnot tested', '–', '–', '–', '–', '0.50', '0.00']);
  });

  it('sorts missing figures last in both directions', () => {
    render(<SummaryTable selectedGenes={['ABSENT', 'UP', 'FLAT', 'DOWN']} onRemove={vi.fn()} popData={popData} />);
    const header = screen.getByRole('button', { name: /log₂FC/ });
    fireEvent.click(header);
    expect(order()).toEqual(['DOWN', 'FLAT', 'UP', 'ABSENT']);
    fireEvent.click(header);
    expect(order()).toEqual(['UP', 'FLAT', 'DOWN', 'ABSENT']);
  });
});
