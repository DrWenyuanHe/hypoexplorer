import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpressionSurveyView } from '../expression-survey/ExpressionSurveyView';
import { GenePageSurvey } from '../expression-survey/GeneSurvey';
import { EXISTING_EXPRESSION_SOURCES } from '../expression-survey/existingCatalog';
import {
  loadExpressionGenes, loadExpressionSources, loadExternalSourceErrors, loadExternalValidation,
} from '../expression-survey/expressionData';
import type { ExpressionGeneResult, ExpressionSource } from '../types';
import { downloadFile } from '../utils/exportAction';

vi.mock('../expression-survey/expressionData', () => ({
  loadExpressionSources: vi.fn(), loadExpressionGenes: vi.fn(), loadExpressionValidation: vi.fn(),
  loadExternalSourceErrors: vi.fn(), loadExternalValidation: vi.fn(), loadExternalManifest: vi.fn(),
}));
vi.mock('../utils/exportAction', async (original) => ({
  ...await original<typeof import('../utils/exportAction')>(), downloadFile: vi.fn(),
}));

const existing = EXISTING_EXPRESSION_SOURCES[0];
const source: ExpressionSource = { ...existing, id: 'neuro-test', collection: 'neuroseq', label: 'Test ARC population' };
// Count studies store TMM-normalized CPM since the R 4.6.0 regeneration (rule C2,
// data/quality/regeneration-r460-2026-09-25/README.md); the bars are labelled with the source unit.
const UNIT = 'CPM (TMM-normalized)';

function result(query: string, sourceId = source.id): ExpressionGeneResult {
  return { sourceId, query, gene: query, geneId: 'ENSMUSG00000057722', unit: UNIT, status: 'available', groups: [
    { key: 'control', label: 'Fed', referenceEligible: true, samples: [{ id: 'fed-library', value: 11 }], mean: 11, n: 1, totalSamples: 1 },
    { key: 'case', label: 'Fasted', referenceEligible: false, samples: [{ id: 'fasted-library', value: 99 }], mean: 99, n: 1, totalSamples: 1 },
  ] };
}

beforeEach(() => {
  vi.mocked(loadExternalSourceErrors).mockResolvedValue({});
  vi.mocked(loadExternalValidation).mockRejectedValue(new Error('not under test'));
  vi.mocked(loadExpressionSources).mockResolvedValue([source, existing]);
  vi.mocked(loadExpressionGenes).mockImplementation(async (selected, genes) => genes.map((gene) => result(gene, selected.id)));
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); });

/** The survey page; a single symbol surveyed there opens its gene page through `onOpenGene`. */
function surveyPage(onOpenGene = vi.fn()): ReactElement {
  return <ExpressionSurveyView onHome={() => {}} onOpenGene={onOpenGene} />;
}

function submit(gene?: string) {
  const input = screen.getByRole('textbox', { name: 'Gene symbol or Ensembl ID' });
  if (gene !== undefined || !(input as HTMLInputElement).value) {
    fireEvent.change(input, { target: { value: gene ?? 'Lepr' } });
  }
  fireEvent.click(screen.getByRole('button', { name: 'Survey →' }));
}

describe('expression survey user flows', () => {
  it('surveys the OXT reference separately and respects its ineligible reference cohorts', async () => {
    const reference: ExpressionSource = {
      ...source, id: 'oxt-reference', collection: 'reference', label: 'Magnocellular OXT cells',
      unit: 'estimated mRNA molecules per cell',
      replicateUnit: 'Individual cells, not independent animal replicates',
    };
    vi.mocked(loadExpressionSources).mockResolvedValue([source, reference, existing]);
    vi.mocked(loadExpressionGenes).mockImplementation(async (selected, genes) => genes.map((gene) => ({
      ...result(gene, selected.id), unit: selected.unit,
      groups: [{ key: 'M3', label: 'M3 cells', referenceEligible: false,
        samples: [{ id: 'cell-1', value: 11 }], mean: 11, n: 1, totalSamples: 1 }],
    })));
    render(<GenePageSurvey symbol="Oxt" />);
    await screen.findByText('1 source records selected');
    fireEvent.change(screen.getByRole('combobox', { name: 'Source collection' }), { target: { value: 'reference' } });
    await screen.findByRole('img', { name: '11 estimated mRNA molecules per cell' });
    expect(loadExpressionGenes).toHaveBeenCalledWith(reference, ['Oxt']);
    expect(screen.getByText(/Individual cells, not independent animal replicates/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fed / reference cohorts only' }));
    expect(screen.queryByRole('img', { name: '11 estimated mRNA molecules per cell' })).not.toBeInTheDocument();
  });

  it('shows published summaries as stated and names the cross-species match', async () => {
    const atlas: ExpressionSource = {
      ...source, id: 'hpa-human-clusters', collection: 'external', label: 'Human clusters · HPA',
      species: 'Homo sapiens', unit: 'nCPM', valueKind: 'summary', summaryStatistic: 'HPA cluster nCPM',
      provider: { name: 'Human Protein Atlas', release: 'HPA version 25', license: 'CC BY 4.0',
        licenseUrl: 'https://www.proteinatlas.org/about/licence', attribution: 'Data from the Human Protein Atlas.' },
    };
    vi.mocked(loadExpressionSources).mockResolvedValue([source, atlas, existing]);
    vi.mocked(loadExpressionGenes).mockImplementation(async (selected, genes) => genes.map((gene) => ({
      sourceId: selected.id, query: gene, status: 'available', gene: 'POMC', geneId: 'ENSG00000115138', unit: 'nCPM',
      groups: [
        { key: 'c-1', label: 'c-1 · splatter', referenceEligible: false, samples: [], mean: null, n: 0, totalSamples: 0, summary: 27.4 },
        { key: 'c-2', label: 'c-2 · mammillary body', referenceEligible: false, samples: [], mean: null, n: 0, totalSamples: 0, summary: 4.1 },
      ],
    })));
    render(<GenePageSurvey symbol="Pomc" />);
    await screen.findByText('1 source records selected');
    fireEvent.change(screen.getByRole('combobox', { name: 'Source collection' }), { target: { value: 'external' } });
    await screen.findByRole('img', { name: '27.4 nCPM' });
    const panel = screen.getByRole('img', { name: '27.4 nCPM' }).closest('section')!;
    expect(panel).toHaveTextContent('Published value · nCPM');
    expect(panel).toHaveTextContent('Pomc → POMC (ENSG00000115138) in Homo sapiens');
    expect(panel).toHaveTextContent('HPA cluster nCPM as stated by the provider; no mean is computed.');
    expect(panel).toHaveTextContent('Data from the Human Protein Atlas. CC BY 4.0');
    expect(panel.querySelector('td[title="Published summary; no sample values"]')).toHaveTextContent('—');
  });

  it('renders each probe of a microarray gene as its own bar and matrix value', async () => {
    const array: ExpressionSource = {
      ...source, id: 'allen-array', collection: 'external', label: 'Human hypothalamus · Allen microarray',
      species: 'Homo sapiens', unit: 'log2 normalized intensity', featureLevel: 'probe',
    };
    vi.mocked(loadExpressionSources).mockResolvedValue([source, array, existing]);
    vi.mocked(loadExpressionGenes).mockImplementation(async (selected, genes) => genes.flatMap((gene) =>
      [['A_23_P1', 9.5], ['CUST_2', 4.25]].map(([probe, value]) => ({
        sourceId: selected.id, query: gene, status: 'available' as const, gene: 'POMC', geneId: String(probe), probe: String(probe),
        unit: selected.unit, groups: [{ key: 'donor-1', label: 'H0351.2001', referenceEligible: false,
          samples: [{ id: 'well', value: Number(value) }], mean: Number(value), n: 1, totalSamples: 1 }],
      }))));
    render(<GenePageSurvey symbol="Pomc" />);
    await screen.findByText('1 source records selected');
    fireEvent.change(screen.getByRole('combobox', { name: 'Source collection' }), { target: { value: 'external' } });
    await screen.findByRole('img', { name: '9.5 log2 normalized intensity' });
    const panel = screen.getByRole('img', { name: '9.5 log2 normalized intensity' }).closest('section')!;
    expect(panel).toHaveTextContent('H0351.2001 · probe A_23_P1');
    expect(panel).toHaveTextContent('H0351.2001 · probe CUST_2');
    expect(screen.getByRole('img', { name: '4.25 log2 normalized intensity' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Gene matrix' }));
    expect(await screen.findByText('9.5 · 4.25')).toBeInTheDocument();
  });

  it('keeps the landing bounded and hands a single gene to its gene page with the chosen scope', async () => {
    const onOpenGene = vi.fn();
    render(surveyPage(onOpenGene));
    await screen.findByText('1 source records selected');
    expect(screen.getByRole('textbox', { name: 'Gene symbol or Ensembl ID' })).toHaveValue('');
    expect(screen.getByText('Populations', { selector: 'summary' }).closest('details')).not.toHaveAttribute('open');
    expect(screen.queryByRole('button', { name: 'Agrp' })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Result display' })).not.toBeInTheDocument();
    expect(screen.getByText(/Choose your sources, then enter one gene/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download CSV' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Tissue & bulk' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Population catalog' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Gene survey' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tissue & bulk' }));
    fireEvent.click(screen.getByRole('button', { name: /Arcuate nucleus/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Populations' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Source collection' }), { target: { value: 'existing' } });
    submit('Agrp');
    expect(onOpenGene).toHaveBeenCalledWith('Agrp', expect.objectContaining({
      mode: 'populations', collection: 'existing', tissueKind: 'arc', referenceOnly: false,
    }));
    expect(loadExpressionGenes).not.toHaveBeenCalled();
  });

  it('surveys an Ensembl gene ID in place, since the gene page is keyed on symbols', async () => {
    const onOpenGene = vi.fn();
    render(surveyPage(onOpenGene));
    await screen.findByText('1 source records selected');
    submit('ENSMUSG00000057722');
    await screen.findByRole('columnheader', { name: 'ENSMUSG00000057722 · mean' });
    expect(onOpenGene).not.toHaveBeenCalled();
    expect(loadExpressionGenes).toHaveBeenCalledWith(source, ['ENSMUSG00000057722']);
  });

  it('opens a handed-over scope on the gene page', async () => {
    render(<GenePageSurvey symbol="Agrp" initialScope={{
      mode: 'populations', collection: 'existing', region: 'all', includeSfo: false, selectedIds: null, tissueKind: 'whole', referenceOnly: true,
    }} />);
    await screen.findByRole('columnheader', { name: 'Agrp · mean' });
    expect(loadExpressionGenes).toHaveBeenCalledWith(existing, ['Agrp']);
    expect(screen.getByRole('combobox', { name: 'Source collection' })).toHaveValue('existing');
    expect(screen.getByRole('checkbox', { name: 'Fed / reference cohorts only' })).toBeChecked();
    expect(screen.queryByRole('textbox', { name: 'Gene symbol or Ensembl ID' })).not.toBeInTheDocument();
  });

  it('requires input and retains population selection when opening a multi-gene survey', async () => {
    render(surveyPage());
    await screen.findByText('1 source records selected');
    fireEvent.click(screen.getByRole('button', { name: 'Survey →' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter at least one gene');
    expect(loadExpressionGenes).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Populations', { selector: 'summary' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    submit('Lepr, Agrp');
    expect(await screen.findByText('Select a population or another source collection to begin.')).toBeInTheDocument();
    expect(loadExpressionGenes).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
    await waitFor(() => expect(loadExpressionGenes).toHaveBeenCalledWith(source, ['Lepr', 'Agrp']));
    expect(screen.getByRole('button', { name: 'Gene matrix' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Download CSV' })).toBeEnabled());
  });

  it('keeps unknown genes distinct from measured zero and removes old bars', async () => {
    const { rerender } = render(<GenePageSurvey symbol="Lepr" />);
    await screen.findByRole('img', { name: `11 ${UNIT}` });
    vi.mocked(loadExpressionGenes).mockResolvedValue([{ sourceId: source.id, query: 'unknown', status: 'not-retained', unit: UNIT, groups: [] }]);
    rerender(<GenePageSurvey symbol="unknown" />);
    await screen.findByText(/Not retained in this source/);
    expect(screen.queryByRole('img', { name: `11 ${UNIT}` })).not.toBeInTheDocument();
  });

  it('blocks an incomplete export when a selected source fails, and retries that source alone', async () => {
    let unavailable = true;
    vi.mocked(loadExpressionSources).mockResolvedValue([source, { ...source, id: 'failed-source' }]);
    vi.mocked(loadExpressionGenes).mockImplementation(async (selected, genes) => {
      if (selected.id === 'failed-source' && unavailable) throw new Error('Source unavailable');
      return genes.map((gene) => result(gene, selected.id));
    });
    render(<GenePageSurvey symbol="Lepr" />);
    await screen.findByText(/Source unavailable/);
    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeDisabled();
    expect(downloadFile).not.toHaveBeenCalled();
    expect(loadExpressionGenes).toHaveBeenCalledTimes(2);
    unavailable = false;
    fireEvent.click(screen.getByRole('button', { name: /^Try loading .* again$/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Download CSV' })).toBeEnabled());
    expect(screen.queryByText('Source unavailable')).not.toBeInTheDocument();
    // Retrying a source re-requests that source alone, not the catalog or the other sources.
    expect(loadExpressionGenes).toHaveBeenCalledTimes(3);
    expect(vi.mocked(loadExpressionGenes).mock.calls[2][0].id).toBe('failed-source');
    expect(loadExpressionSources).toHaveBeenCalledTimes(1);
    expect(loadExternalSourceErrors).toHaveBeenCalledTimes(1);
  });

  it('exports only eligible selected cohorts and retains stable gene and cohort IDs', async () => {
    let exported: Blob | null = null;
    vi.stubGlobal('URL', { createObjectURL: (blob: Blob) => { exported = blob; return 'blob:test'; }, revokeObjectURL: vi.fn() });
    render(<GenePageSurvey symbol="Lepr" />);
    await screen.findByRole('img', { name: `11 ${UNIT}` });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fed / reference cohorts only' }));
    expect(screen.queryByRole('img', { name: `99 ${UNIT}` })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalled());
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(exported!);
    });
    expect(text).toContain('gene_id');
    expect(text).toContain('cohort_key');
    expect(text).toContain('ENSMUSG00000057722');
    expect(text).toContain('fed-library');
    expect(text).not.toContain('fasted-library');
  });

  it("shows the values a survey already loaded in a catalog source's details", async () => {
    render(surveyPage());
    await screen.findByText('1 source records selected');
    submit('Lepr, Agrp');
    await waitFor(() => expect(loadExpressionGenes).toHaveBeenCalledWith(source, ['Lepr', 'Agrp']));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Download CSV' })).toBeEnabled());
    fireEvent.click(screen.getByRole('tab', { name: 'Population catalog' }));
    fireEvent.click(screen.getAllByRole('button', { name: source.populationLabel })[0]);
    expect((await screen.findAllByText('fed-library')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Survey this source to load expression values.')).not.toBeInTheDocument();
  });

  it("hands the study library to the tile's host, which releases the tile's source filter", async () => {
    vi.mocked(loadExpressionSources).mockRejectedValue(new Error('NeuroSeq unavailable'));
    const onUseLibrary = vi.fn();
    render(<GenePageSurvey symbol="Lepr" focus={{ include: (s) => s.id === 'gtex-only' }} onUseLibrary={onUseLibrary} />);
    await screen.findByText(/NeuroSeq unavailable/);
    fireEvent.click(screen.getByRole('button', { name: 'Use study library' }));
    expect(onUseLibrary).toHaveBeenCalledWith(expect.objectContaining({ mode: 'populations', collection: 'existing' }));
  });

  it('releases the source filter itself when no host takes the study library', async () => {
    vi.mocked(loadExpressionSources).mockRejectedValue(new Error('NeuroSeq unavailable'));
    render(<GenePageSurvey symbol="Lepr" focus={{ include: (s) => s.id === 'gtex-only' }} />);
    await screen.findByText(/NeuroSeq unavailable/);
    expect(loadExpressionGenes).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Use study library' }));
    await waitFor(() => expect(loadExpressionGenes).toHaveBeenCalledWith(expect.objectContaining({ collection: 'existing' }), ['Lepr']));
  });

  it('retries the catalog on its own and can recover to existing studies when NeuroSeq metadata is unavailable', async () => {
    vi.mocked(loadExpressionSources).mockRejectedValue(new Error('NeuroSeq unavailable'));
    render(surveyPage());
    await screen.findByText(/NeuroSeq unavailable/);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(loadExpressionSources).toHaveBeenCalledTimes(2));
    expect(loadExternalSourceErrors).toHaveBeenCalledTimes(2);
    await screen.findByText(/NeuroSeq unavailable/);
    fireEvent.click(screen.getByRole('tab', { name: 'Population catalog' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use study library' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Gene survey' })).toHaveAttribute('aria-selected', 'true'));
    expect(screen.getByRole('combobox', { name: 'Source collection' })).toHaveValue('existing');
  });
});
