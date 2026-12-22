import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GenePageSurvey } from '../expression-survey/GeneSurvey';
import { PopulationCatalog, SurveySourcesValidation } from '../expression-survey/SurveyReference';
import { EXISTING_EXPRESSION_SOURCES } from '../expression-survey/existingCatalog';
import {
  loadExpressionGenes, loadExpressionValidation, loadExternalValidation, loadFamilySources,
} from '../expression-survey/expressionData';
import { SOURCE_FAMILIES } from '../expression-survey/sourceJson';
import type { SourceFamily } from '../expression-survey/sourceJson';
import type { ExpressionGeneResult, ExpressionSource } from '../types';
import { downloadFile } from '../utils/exportAction';

vi.mock('../expression-survey/expressionData', () => ({
  loadFamilySources: vi.fn(), loadExpressionGenes: vi.fn(), loadExpressionValidation: vi.fn(),
  loadExternalValidation: vi.fn(), loadExternalManifest: vi.fn(),
}));
// The dataset library ships with the app; one of its sources is enough here.
vi.mock('../expression-survey/existingCatalog', async (original) => ({
  EXISTING_EXPRESSION_SOURCES: (await original<typeof import('../expression-survey/existingCatalog')>()).EXISTING_EXPRESSION_SOURCES.slice(0, 1),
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

/** Each family's list, holding its own of `sources`; a family in `answers` answers as told instead. */
function serve(sources: ExpressionSource[], answers: Partial<Record<SourceFamily, () => Promise<ExpressionSource[]>>> = {}) {
  const collection = (family: SourceFamily) => (family === 'neuroseq' ? 'neuroseq' : family === 'oxt-reference' ? 'reference' : family === 'hpa' ? 'external' : null);
  vi.mocked(loadFamilySources).mockImplementation((family) =>
    answers[family]?.() ?? Promise.resolve(sources.filter((entry) => entry.collection === collection(family))));
}
const refused = () => Promise.reject(new Error('NeuroSeq unavailable'));

beforeEach(() => {
  vi.mocked(loadExternalValidation).mockRejectedValue(new Error('not under test'));
  serve([source]);
  vi.mocked(loadExpressionGenes).mockImplementation(async (selected, genes) => genes.map((gene) => result(gene, selected.id)));
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); });

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

describe('expression survey user flows', () => {
  it('surveys the OXT reference separately and respects its ineligible reference cohorts', async () => {
    const reference: ExpressionSource = {
      ...source, id: 'oxt-reference', collection: 'reference', label: 'Magnocellular OXT cells',
      unit: 'estimated mRNA molecules per cell',
      replicateUnit: 'Individual cells, not independent animal replicates',
    };
    serve([source, reference]);
    vi.mocked(loadExpressionGenes).mockImplementation(async (selected, genes) => genes.map((gene) => ({
      ...result(gene, selected.id), unit: selected.unit,
      groups: [{ key: 'M3', label: 'M3 cells', referenceEligible: false,
        samples: [{ id: 'cell-1', value: 11 }], mean: 11, n: 1, totalSamples: 1 }],
    })));
    render(<GenePageSurvey symbol="Oxt" />);
    await screen.findByText('1 source record selected');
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
    serve([source, atlas]);
    vi.mocked(loadExpressionGenes).mockImplementation(async (selected, genes) => genes.map((gene) => ({
      sourceId: selected.id, query: gene, status: 'available', gene: 'POMC', geneId: 'ENSG00000115138', unit: 'nCPM',
      groups: [
        { key: 'c-1', label: 'c-1 · splatter', referenceEligible: false, samples: [], mean: null, n: 0, totalSamples: 0, summary: 27.4 },
        { key: 'c-2', label: 'c-2 · mammillary body', referenceEligible: false, samples: [], mean: null, n: 0, totalSamples: 0, summary: 4.1 },
      ],
    })));
    render(<GenePageSurvey symbol="Pomc" />);
    await screen.findByText('1 source record selected');
    fireEvent.change(screen.getByRole('combobox', { name: 'Source collection' }), { target: { value: 'external' } });
    await screen.findByRole('img', { name: '27.4 nCPM' });
    const panel = screen.getByRole('img', { name: '27.4 nCPM' }).closest('section')!;
    expect(panel).toHaveTextContent('Published value · nCPM');
    expect(panel).toHaveTextContent('Pomc → POMC (ENSG00000115138) in Homo sapiens');
    expect(panel).toHaveTextContent('HPA cluster nCPM as stated by the provider; no mean is computed.');
    expect(panel).toHaveTextContent('Data from the Human Protein Atlas. CC BY 4.0');
    expect(panel.querySelector('td[title="Published summary; no sample values"]')).toHaveTextContent('—');
  });

  it('renders each probe of a microarray gene as its own bar', async () => {
    const array: ExpressionSource = {
      ...source, id: 'allen-array', collection: 'external', label: 'Human hypothalamus · Allen microarray',
      species: 'Homo sapiens', unit: 'log2 normalized intensity', featureLevel: 'probe',
    };
    serve([source, array]);
    vi.mocked(loadExpressionGenes).mockImplementation(async (selected, genes) => genes.flatMap((gene) =>
      [['A_23_P1', 9.5], ['CUST_2', 4.25]].map(([probe, value]) => ({
        sourceId: selected.id, query: gene, status: 'available' as const, gene: 'POMC', geneId: String(probe), probe: String(probe),
        unit: selected.unit, groups: [{ key: 'donor-1', label: 'H0351.2001', referenceEligible: false,
          samples: [{ id: 'well', value: Number(value) }], mean: Number(value), n: 1, totalSamples: 1 }],
      }))));
    render(<GenePageSurvey symbol="Pomc" />);
    await screen.findByText('1 source record selected');
    fireEvent.change(screen.getByRole('combobox', { name: 'Source collection' }), { target: { value: 'external' } });
    await screen.findByRole('img', { name: '9.5 log2 normalized intensity' });
    const panel = screen.getByRole('img', { name: '9.5 log2 normalized intensity' }).closest('section')!;
    expect(panel).toHaveTextContent('H0351.2001 · probe A_23_P1');
    expect(panel).toHaveTextContent('H0351.2001 · probe CUST_2');
    expect(screen.getByRole('img', { name: '4.25 log2 normalized intensity' })).toBeInTheDocument();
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
    serve([source, { ...source, id: 'failed-source' }]);
    vi.mocked(loadExpressionGenes).mockImplementation(async (selected, genes) => {
      if (selected.id === 'failed-source' && unavailable) throw new Error('Source unavailable');
      return genes.map((gene) => result(gene, selected.id));
    });
    render(<GenePageSurvey symbol="Lepr" />);
    // The reader is told what failed and why in the app's words; the thrown text stays out of the page.
    const failed = await screen.findByText(/Could not load Test ARC population\./);
    expect(failed).toHaveTextContent("The stored values for this source did not pass the app's consistency check.");
    expect(screen.queryByText(/Source unavailable/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeDisabled();
    expect(downloadFile).not.toHaveBeenCalled();
    expect(loadExpressionGenes).toHaveBeenCalledTimes(2);
    unavailable = false;
    fireEvent.click(screen.getByRole('button', { name: /^Try loading .* again$/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Download CSV' })).toBeEnabled());
    expect(screen.queryByText(/Could not load Test ARC population/)).not.toBeInTheDocument();
    // Retrying a source re-requests that source alone, not the catalog or the other sources.
    expect(loadExpressionGenes).toHaveBeenCalledTimes(3);
    expect(vi.mocked(loadExpressionGenes).mock.calls[2][0].id).toBe('failed-source');
    expect(loadFamilySources).toHaveBeenCalledTimes(SOURCE_FAMILIES.length);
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

  it("hands the dataset library to the tile's host, which releases the tile's source filter", async () => {
    serve([], { neuroseq: refused });
    const onUseLibrary = vi.fn();
    render(<GenePageSurvey symbol="Lepr" focus={{ include: (s) => s.id === 'gtex-only' }} onUseLibrary={onUseLibrary} />);
    await screen.findByText(/Could not load the NeuroSeq catalog/);
    expect(screen.queryByText(/NeuroSeq unavailable/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use dataset library' }));
    expect(onUseLibrary).toHaveBeenCalledWith(expect.objectContaining({ mode: 'populations', collection: 'existing' }));
  });

  it('releases the source filter itself when no host takes the dataset library', async () => {
    serve([], { neuroseq: refused });
    render(<GenePageSurvey symbol="Lepr" focus={{ include: (s) => s.id === 'gtex-only' }} />);
    await screen.findByText(/Could not load the NeuroSeq catalog/);
    expect(loadExpressionGenes).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Use dataset library' }));
    await waitFor(() => expect(loadExpressionGenes).toHaveBeenCalledWith(expect.objectContaining({ collection: 'existing' }), ['Lepr']));
  });

  describe("a tile's panel and the source lists", () => {
    const allen: ExpressionSource = { ...source, id: 'allen-array', collection: 'external', scope: 'tissue', label: 'Allen microarray' };
    const panel = {
      initialScope: {
        mode: 'tissue', collection: 'neuroseq', region: 'all', includeSfo: false, selectedIds: null, tissueKind: 'external', referenceOnly: false,
      },
      focus: { include: (s: ExpressionSource) => s.id === allen.id, families: ['allen'] },
    } satisfies Partial<ComponentProps<typeof GenePageSurvey>>;
    const never = () => new Promise<ExpressionSource[]>(() => {});
    const instruction = /Select a population/;

    it("opens on its own list, whatever another source's list does", async () => {
      serve([], { neuroseq: refused, 'oxt-reference': never, gtex: refused, allen: async () => [allen] });
      render(<GenePageSurvey symbol="Lepr" {...panel} />);
      await screen.findByRole('img', { name: `11 ${UNIT}` });
      expect(screen.queryByText(/Could not load/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Loading source expression/)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Download CSV' })).toBeEnabled();
    });

    it('says it is loading, not what to select, until its list is in', async () => {
      const gate = deferred<ExpressionSource[]>();
      serve([source], { allen: () => gate.promise });
      render(<GenePageSurvey symbol="Lepr" {...panel} />);
      expect(await screen.findByText(/Loading source expression/)).toBeInTheDocument();
      expect(screen.queryByText(instruction)).not.toBeInTheDocument();
      expect(screen.queryByText(/0 (selected )?source records/)).not.toBeInTheDocument();
      await act(async () => { gate.resolve([allen]); });
      await screen.findByRole('img', { name: `11 ${UNIT}` });
      expect(screen.getByText('1 source record selected')).toBeInTheDocument();
    });

    it('names its own list when that one fails, and keeps the keyboard place when it is asked for again', async () => {
      const again = deferred<ExpressionSource[]>();
      const answers = [refused, () => again.promise];
      serve([source], { neuroseq: refused, allen: () => answers.shift()!() });
      render(<GenePageSurvey symbol="Lepr" {...panel} />);
      expect(await screen.findByText(/Could not load the reference atlas data \(ALLEN\)/)).toBeInTheDocument();
      expect(screen.queryByText(/Could not load the NeuroSeq catalog/)).not.toBeInTheDocument();
      // Nothing here can be selected, so nothing asks for it.
      expect(screen.queryByText(instruction)).not.toBeInTheDocument();
      const retry = screen.getByRole('button', { name: 'Try again' });
      retry.focus();
      fireEvent.click(retry);
      await waitFor(() => expect(retry).not.toBeInTheDocument());
      expect(document.activeElement).not.toBe(document.body);
      expect(await screen.findByText(/Loading source expression/)).toBeInTheDocument();
      await act(async () => { again.resolve([allen]); });
      await screen.findByRole('img', { name: `11 ${UNIT}` });
    });

    it('asks for a population only when the reader cleared them all', async () => {
      render(<GenePageSurvey symbol="Lepr" focus={{ families: ['neuroseq'] }} />);
      await screen.findByRole('img', { name: `11 ${UNIT}` });
      fireEvent.click(screen.getByText('Populations', { selector: 'summary' }));
      fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
      // The panel is held to its source: it offers no other collection.
      expect(screen.getByText('Select a population to begin.')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Select all populations' }));
      expect(await screen.findByRole('img', { name: `11 ${UNIT}` })).toBeInTheDocument();
    });
  });

  it('shows the populations of the lists that are in, and names the one that failed', async () => {
    serve([source], { 'oxt-reference': refused });
    render(<GenePageSurvey symbol="Lepr" />);
    await screen.findByRole('img', { name: `11 ${UNIT}` });
    expect(screen.getByText('Could not load the OXT cell reference.')).toBeInTheDocument();
    expect(screen.queryByText(/NeuroSeq catalog/)).not.toBeInTheDocument();
  });

  it('keeps the loaded panels on screen while a wider selection loads, and loads nothing when one is removed', async () => {
    const second: ExpressionSource = { ...source, id: 'neuro-second', populationLabel: 'Second population' };
    serve([source, second]);
    render(<GenePageSurvey symbol="Lepr" />);
    await waitFor(() => expect(screen.getAllByRole('img', { name: `11 ${UNIT}` })).toHaveLength(2));
    expect(loadExpressionGenes).toHaveBeenCalledTimes(2);

    // Removing a population: its rows go, the other's stay, and nothing is requested or blanked.
    fireEvent.click(screen.getByText('Populations', { selector: 'summary' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Second population/ }));
    expect(screen.getAllByRole('img', { name: `11 ${UNIT}` })).toHaveLength(1);
    expect(loadExpressionGenes).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeEnabled();

    // The returning population loaded before, so ticking it again shows it at once.
    fireEvent.click(screen.getByRole('checkbox', { name: /Second population/ }));
    expect(screen.getAllByRole('img', { name: `11 ${UNIT}` })).toHaveLength(2);
    expect(loadExpressionGenes).toHaveBeenCalledTimes(2);

  });

  it('holds the export and marks the results busy until a newly added source has settled', async () => {
    const gate = deferred<ExpressionGeneResult[]>();
    vi.mocked(loadExpressionGenes).mockImplementation(async (selected, genes) => (
      selected.id === existing.id ? gate.promise : genes.map((gene) => result(gene, selected.id))));
    render(<GenePageSurvey symbol="Lepr" />);
    const bar = await screen.findByRole('img', { name: `11 ${UNIT}` });
    fireEvent.change(screen.getByRole('combobox', { name: 'Source collection' }), { target: { value: 'all' } });
    await waitFor(() => expect(loadExpressionGenes).toHaveBeenCalledTimes(2));
    // The same panel element is still there: it was kept, not rebuilt.
    expect(screen.getByRole('img', { name: `11 ${UNIT}` })).toBe(bar);
    expect(bar.closest('[aria-busy="true"]')).not.toBeNull();
    expect(screen.getByText(/Loading source expression/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeDisabled();
    await act(async () => { gate.resolve([result('Lepr', existing.id)]); });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Download CSV' })).toBeEnabled());
    expect(screen.getAllByRole('img', { name: `11 ${UNIT}` })).toHaveLength(2);
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('lists the sources that hold nothing for the gene once, after the panels, instead of a panel each', async () => {
    const atlas: ExpressionSource = { ...source, id: 'atlas-a', collection: 'external', label: 'Atlas A', absentLabel: 'Not in this probe panel' };
    serve([source, atlas]);
    vi.mocked(loadExpressionGenes).mockImplementation(async (selected, genes) => genes.map((gene) => (
      selected.id === source.id
        ? result(gene, selected.id)
        : { sourceId: selected.id, query: gene, status: 'not-retained' as const, unit: UNIT, groups: [] })));
    render(<GenePageSurvey symbol="Lepr" />);
    await screen.findByRole('img', { name: `11 ${UNIT}` });
    fireEvent.change(screen.getByRole('combobox', { name: 'Source collection' }), { target: { value: 'all' } });
    const block = (await screen.findByRole('heading', { name: 'Not measured in 2 of 3 selected sources' })).closest('section')!;
    expect(within(block).getAllByRole('listitem')).toHaveLength(2);
    expect(within(block).getByRole('button', { name: 'Atlas A' }).closest('li')).toHaveTextContent('Not in this probe panel');
    // One panel, for the source that has the gene; no empty panel, no "Axis 0–0".
    expect(document.querySelectorAll('.ex-result-panel')).toHaveLength(1);
    expect(screen.queryByText(/Axis 0–0/)).not.toBeInTheDocument();
    expect(screen.queryByText('No expression value is available for this selection.')).not.toBeInTheDocument();
  });

  it('says in one line when no selected source holds the gene', async () => {
    vi.mocked(loadExpressionGenes).mockImplementation(async (selected, genes) => genes.map((gene) => (
      { sourceId: selected.id, query: gene, status: 'not-retained' as const, unit: UNIT, groups: [] })));
    render(<GenePageSurvey symbol="Nope" />);
    expect(await screen.findByText('The selected source holds no value for Nope.')).toHaveClass('ex-empty');
    expect(document.querySelectorAll('.ex-result-panel')).toHaveLength(0);
    expect(screen.queryByRole('heading', { name: /Not measured in/ })).not.toBeInTheDocument();
    expect(screen.getByText('Not retained in this source')).toBeInTheDocument();
  });

  it('keeps the reference-only message on its own panel', async () => {
    vi.mocked(loadExpressionGenes).mockImplementation(async (selected, genes) => genes.map((gene) => ({
      ...result(gene, selected.id), groups: result(gene).groups.filter((group) => !group.referenceEligible),
    })));
    render(<GenePageSurvey symbol="Lepr" initialScope={{
      mode: 'populations', collection: 'neuroseq', region: 'all', includeSfo: false, selectedIds: null, tissueKind: 'whole', referenceOnly: true,
    }} />);
    const message = await screen.findByText(/No explicitly eligible reference cohort in this selection/);
    expect(message.closest('.ex-result-panel')).not.toBeNull();
  });

});

// The population catalog and the sources with their validation, as sections of
// Methods & statistics (they were tabs of the retired #/expression page).
describe('expression survey reference on Methods & statistics', () => {
  it('lists, filters and downloads the catalog, and opens a record without loading values', async () => {
    render(<PopulationCatalog />);
    const table = await screen.findByRole('table');
    expect(within(table).getByRole('button', { name: source.populationLabel })).toBeInTheDocument();
    // No row offers a survey: a gene's values are on its gene page.
    expect(screen.queryByRole('button', { name: 'Survey →' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search catalog' }), { target: { value: 'no such population' } });
    expect(await screen.findByText(/No matching population records/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download JSON' })).toBeDisabled();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search catalog' }), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Download JSON' }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalled());
    fireEvent.click(within(screen.getByRole('table')).getByRole('button', { name: source.populationLabel }));
    expect(await screen.findByText('Search a gene to see its values for this source on the gene page.')).toBeInTheDocument();
    expect(loadExpressionGenes).not.toHaveBeenCalled();
  });

  it('reports a catalog failure with a retry and no survey-only action', async () => {
    serve([], { neuroseq: refused });
    render(<PopulationCatalog />);
    await screen.findByText(/Could not load the NeuroSeq catalog/);
    expect(screen.queryByText(/NeuroSeq unavailable/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use dataset library' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    // Only the list that failed is asked for again.
    await waitFor(() => expect(loadFamilySources).toHaveBeenCalledTimes(SOURCE_FAMILIES.length + 1));
    expect(vi.mocked(loadFamilySources).mock.lastCall).toEqual(['neuroseq']);
  });

  it('shows the NeuroSeq agreement report and lists the existing study sources', async () => {
    vi.mocked(loadExpressionValidation).mockResolvedValue({
      status: 'verified', geneCount: 2, sampleCount: 3, populationCount: 1, sourceGroupCount: 1, comparedValues: 6,
      exactMatches: 6, maxAbsoluteDifference: 0, precision: 'Two decimals', sourceUrl: 'https://example.org',
      checkpoints: [{ gene: 'Agrp', sampleId: 'lib-1', expected: 5, actual: 5, passed: true }], notes: ['Checked.'],
    });
    render(<SurveySourcesValidation />);
    expect(await screen.findByText('Report available')).toBeInTheDocument();
    expect(screen.getByText('Matches display')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: existing.populationLabel })).toBeInTheDocument();
    expect(loadExpressionGenes).not.toHaveBeenCalled();
  });
});
