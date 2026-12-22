import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

import { UnifiedSearchBox } from '../search/UnifiedSearchBox';
import type { GeneHit, PathwayHit, SearchResults, SearchVocabulary } from '../search/searchTypes';

// The box is tested against the vocabulary module's contract, not its ranking:
// searchAll is a fixture keyed by query, and the hook reports whether the box
// has asked for the vocabulary yet.
const VOCAB: SearchVocabulary = { genes: [], pathways: [] };

const gene = (symbol: string, name: string, match: GeneHit['match'], matchedText = ''): GeneHit => ({
  entry: { symbol, name, otherNames: [], aliases: [], datasets: 3 },
  match, matchedText, score: 1,
});
const pathway = (id: string, title: string, db: PathwayHit['db'], dbLabel: string): PathwayHit => ({ id, db, dbLabel, title, score: 1 });

const INSULIN: SearchResults = {
  query: 'insulin',
  genes: [gene('INS', 'insulin', 'name', 'insulin'), gene('INSR', 'insulin receptor', 'name-prefix', 'insulin receptor')],
  pathways: [
    pathway('GOBP_INSULIN_SECRETION', 'Insulin secretion', 'GO_BP', 'GO BP'),
    pathway('REACTOME_INSULIN_RECEPTOR_SIGNALLING_CASCADE', 'Insulin receptor signalling cascade', 'REACTOME', 'Reactome'),
  ],
  best: null,
};

const { searchAll, useSearchVocabulary, loadSearchVocabulary } = vi.hoisted(() => ({
  searchAll: vi.fn(),
  loadSearchVocabulary: vi.fn(),
  useSearchVocabulary: vi.fn(),
}));
vi.mock('../search/searchVocabulary', () => ({
  searchAll,
  geneMatchLabel: (hit: GeneHit) => (hit.match === 'name' ? 'Gene name' : hit.match === 'alias' ? `Alias “${hit.matchedText}”` : 'Name starts with'),
  describePathway: () => ({ db: 'OTHER', dbLabel: '', title: '' }),
  loadSearchVocabulary,
}));
vi.mock('../search/useSearchVocabulary', () => ({ useSearchVocabulary }));

beforeEach(() => {
  useSearchVocabulary.mockReset().mockImplementation((enabled = true) => (enabled ? VOCAB : null));
  loadSearchVocabulary.mockReset().mockResolvedValue(VOCAB);
  searchAll.mockReset().mockImplementation((_vocab: SearchVocabulary, query: string): SearchResults => (
    query.trim().toLowerCase().startsWith('ins') ? { ...INSULIN, query } : { query, genes: [], pathways: [], best: null }
  ));
});

function renderBox(props: Partial<Parameters<typeof UnifiedSearchBox>[0]> = {}) {
  const onSearch = vi.fn();
  render(<UnifiedSearchBox variant="hub" onSearch={onSearch} {...props} />);
  const form = screen.getByRole('search', { name: 'Search genes and pathways' });
  const box = within(form).getByRole('combobox', { name: 'Search genes and pathways across all studies' });
  return { onSearch, form, box };
}

function typeInto(box: HTMLElement, value: string) {
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value } });
}

describe('UnifiedSearchBox', () => {
  it('suggests genes and pathways together, in two labelled groups', () => {
    const { form, box } = renderBox();
    typeInto(box, 'insulin');
    const list = within(form).getByRole('listbox', { name: 'Search suggestions' });
    const genes = within(list).getByRole('group', { name: 'Genes' });
    const pathways = within(list).getByRole('group', { name: 'Pathways' });
    expect(within(genes).getAllByRole('option')).toHaveLength(2);
    expect(within(pathways).getAllByRole('option').map((o) => o.querySelector('.ptitle')?.textContent))
      .toEqual(['Insulin secretion', 'Insulin receptor signalling cascade']);
    expect(within(pathways).getByText('Reactome')).toBeTruthy();
    expect(box).toHaveAttribute('aria-expanded', 'true');
    expect(searchAll).toHaveBeenLastCalledWith(VOCAB, 'insulin', { geneLimit: 6, pathwayLimit: 6 });
  });

  it('says how a gene matched unless it matched by symbol', () => {
    searchAll.mockImplementation((_v: SearchVocabulary, query: string) => ({
      query, genes: [gene('OXT', 'oxytocin', 'name', 'oxytocin'), gene('OXTR', 'oxytocin receptor', 'symbol-prefix')], pathways: [], best: null,
    }));
    const { form, box } = renderBox();
    typeInto(box, 'oxt');
    const [oxt, oxtr] = within(form).getAllByRole('option');
    expect(oxt.textContent).toContain('Gene name');
    expect(oxtr.querySelector('.why')).toBeNull();
  });

  it('says nothing beside a name that shows the typed words, and says why when it does not', () => {
    searchAll.mockImplementation((_v: SearchVocabulary, query: string) => ({
      query,
      genes: [
        gene('IGFBP3', 'insulin like growth factor binding protein 3', 'name-prefix', query),
        gene('GHR', 'growth hormone receptor', 'name-word', query),
        // Matched by another authority's name, which the row does not show.
        gene('IGFALS', 'acid labile subunit', 'name-prefix', query),
      ],
      pathways: [], best: null,
    }));
    const { form, box } = renderBox();
    typeInto(box, 'growth');
    const why = () => within(form).getAllByRole('option').map((o) => o.querySelector('.why') !== null);
    expect(why()).toEqual([false, false, true]);
    typeInto(box, 'insulin-like gro');
    expect(why()).toEqual([false, true, true]);
  });

  it('asks for a second character instead of searching for one', () => {
    const { onSearch, form, box } = renderBox();
    box.focus();
    typeInto(box, 'p');
    expect(within(form).getByRole('status').textContent).toBe('Type at least 2 characters to search.');
    fireEvent.submit(form);
    expect(onSearch).not.toHaveBeenCalled();
    expect(box).toHaveFocus();
    expect(within(form).getByRole('status')).toBeTruthy();
    fireEvent.change(box, { target: { value: 'pp' } });
    fireEvent.submit(form);
    expect(onSearch).toHaveBeenCalledWith('pp');
  });

  it('says the names did not load, never "No suggestions", and asks for them again on focus', () => {
    useSearchVocabulary.mockImplementation((enabled = true) => (enabled ? { ...VOCAB, missing: ['genes', 'pathways'] } : null));
    const { form, box } = renderBox({ variant: 'page' });
    expect(loadSearchVocabulary).not.toHaveBeenCalled();
    typeInto(box, 'zzz');
    expect(loadSearchVocabulary).toHaveBeenCalledTimes(1);
    expect(within(form).getByRole('status').textContent).toBe('Could not load all suggestions. Press Enter to search for “zzz”.');
  });

  it('caps the open list at the room left below the field', () => {
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 300 } as DOMRect);
    const height = window.innerHeight;
    try {
      window.innerHeight = 560;
      const { form, box } = renderBox();
      typeInto(box, 'insulin');
      const list = within(form).getByRole('listbox');
      expect(list.style.getPropertyValue('--suggest-room')).toBe('248px');
      // An on-screen keyboard, or a shorter window: never less than three rows.
      window.innerHeight = 380;
      fireEvent(window, new Event('resize'));
      expect(list.style.getPropertyValue('--suggest-room')).toBe('132px');
    } finally {
      window.innerHeight = height;
      rect.mockRestore();
    }
  });

  it('cycles the arrow keys across both groups and back to the typed text', () => {
    const { form, box } = renderBox();
    typeInto(box, 'insulin');
    const options = within(form).getAllByRole('option');
    for (let i = 0; i < 3; i++) fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(options[2]).toHaveAttribute('aria-selected', 'true');
    expect(box).toHaveAttribute('aria-activedescendant', options[2].id);
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    // Past the last pathway: back to the typed text.
    expect(box).not.toHaveAttribute('aria-activedescendant');
    fireEvent.keyDown(box, { key: 'ArrowUp' });
    expect(box).toHaveAttribute('aria-activedescendant', options[3].id);
  });

  // One rule everywhere the box is used: a pick names one gene or one pathway
  // and opens it directly; typed text goes to the results page.
  it('opens a picked gene\'s page directly, by its symbol', () => {
    const onPickGene = vi.fn();
    const { onSearch, form, box } = renderBox({ onPickGene });
    typeInto(box, 'insulin');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.submit(form);
    expect(onPickGene).toHaveBeenCalledWith('INS');
    expect(onSearch).not.toHaveBeenCalled();
    expect(box).toHaveValue('INS');
    expect(box).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens a picked pathway\'s report directly, by its id', () => {
    const onPickPathway = vi.fn();
    const { onSearch, form, box } = renderBox({ onPickPathway });
    typeInto(box, 'insulin');
    const list = within(form).getByRole('listbox');
    fireEvent.click(within(within(list).getByRole('group', { name: 'Pathways' })).getAllByRole('option')[0]);
    expect(onPickPathway).toHaveBeenCalledWith('GOBP_INSULIN_SECRETION');
    expect(onSearch).not.toHaveBeenCalled();
  });

  it('sends typed text to the results page even when it spells a suggestion', () => {
    const onPickGene = vi.fn();
    const { onSearch, form, box } = renderBox({ onPickGene });
    typeInto(box, 'ins');
    fireEvent.submit(form);
    expect(onSearch).toHaveBeenCalledWith('ins');
    expect(onPickGene).not.toHaveBeenCalled();
  });

  it('searches a pick like typed text where no page handler is given', () => {
    const { onSearch, form, box } = renderBox();
    typeInto(box, 'insulin');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.submit(form);
    expect(onSearch).toHaveBeenCalledWith('INS');
  });

  it('says "No suggestions" only once the whole vocabulary has loaded', () => {
    // The partial stage (the names file) has landed; the pathway names have not.
    useSearchVocabulary.mockImplementation((enabled = true, options?: { partial?: boolean }) => (enabled && options?.partial ? VOCAB : null));
    const { form, box } = renderBox();
    typeInto(box, 'zzz');
    expect(within(form).getByRole('status').textContent).toBe('Loading suggestions…');
    useSearchVocabulary.mockImplementation((enabled = true) => (enabled ? VOCAB : null));
    fireEvent.change(box, { target: { value: 'zzzz' } });
    expect(within(form).getByRole('status').textContent).toBe('No suggestions. Press Enter to search all studies for “zzzz”.');
  });

  it('drops the highlight when a later stage of the vocabulary replaces the list', () => {
    const { rerender } = render(<UnifiedSearchBox variant="hub" onSearch={() => {}} />);
    const box = screen.getByRole('combobox');
    typeInto(box, 'insulin');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(box).toHaveAttribute('aria-activedescendant');
    // The full vocabulary lands: a new object, and a list that may be ordered differently.
    const full: SearchVocabulary = { genes: [], pathways: [] };
    useSearchVocabulary.mockImplementation((enabled = true) => (enabled ? full : null));
    rerender(<UnifiedSearchBox variant="hub" onSearch={() => {}} />);
    expect(screen.getAllByRole('option').length).toBeGreaterThan(0);
    expect(box).not.toHaveAttribute('aria-activedescendant');
  });

  it('is the same box in a report header: compact, and its text selected on focus', () => {
    const { form, box } = renderBox({ variant: 'report', initialQuery: 'POMC' });
    expect(form).toHaveClass('usearch--report');
    expect(box).toHaveValue('POMC');
    // Loads as the hub does: on the first reach, not on mount.
    expect(useSearchVocabulary.mock.calls.every(([enabled]) => enabled === false)).toBe(true);
    const input = box as HTMLInputElement;
    input.setSelectionRange(0, 0);
    fireEvent.focus(box);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 4]);
  });

  it('submits typed text trimmed, in the case it was typed', () => {
    const { onSearch, form, box } = renderBox();
    typeInto(box, '  Insulin Secretion ');
    fireEvent.click(within(form).getByRole('button', { name: 'Search' }));
    expect(onSearch).toHaveBeenCalledWith('Insulin Secretion');
  });

  it('focuses the field instead of searching for nothing', () => {
    const { onSearch, form, box } = renderBox();
    fireEvent.change(box, { target: { value: '   ' } });
    box.blur();
    fireEvent.submit(form);
    expect(onSearch).not.toHaveBeenCalled();
    expect(box).toHaveFocus();
  });

  it('leaves the arrows and Escape to an IME that is composing', () => {
    const { box } = renderBox();
    typeInto(box, 'insulin');
    fireEvent.keyDown(box, { key: 'ArrowDown', isComposing: true });
    expect(box).not.toHaveAttribute('aria-activedescendant');
    fireEvent.keyDown(box, { key: 'Escape', keyCode: 229 });
    expect(box).toHaveAttribute('aria-expanded', 'true');
  });

  it('closes the list on Escape and reopens it on typing', () => {
    const { form, box } = renderBox();
    typeInto(box, 'insulin');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(box).toHaveAttribute('aria-expanded', 'false');
    fireEvent.change(box, { target: { value: 'insuli' } });
    expect(box).toHaveAttribute('aria-expanded', 'true');
    expect(within(form).getAllByRole('option')).toHaveLength(4);
  });

  it('keeps the list open when the surface around the field is pressed', () => {
    const { form, box } = renderBox();
    box.focus();
    typeInto(box, 'insulin');
    const label = within(form).getByRole('listbox').querySelector('.hub-search-group-label') as HTMLElement;
    // A cancelled mousedown keeps focus in the field, so blur never closes the list.
    expect(fireEvent.mouseDown(label)).toBe(false);
    expect(fireEvent.mouseDown(within(form).getByRole('button', { name: 'Search' }))).toBe(false);
    expect(box).toHaveFocus();
    expect(fireEvent.mouseDown(box)).toBe(true);
  });

  it('reopens the list when the focused field is clicked after Escape', () => {
    const { box } = renderBox();
    typeInto(box, 'insulin');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(box).toHaveAttribute('aria-expanded', 'false');
    fireEvent.mouseDown(box);
    expect(box).toHaveAttribute('aria-expanded', 'true');
  });

  it('clears the field and keeps focus there', () => {
    const { form, box } = renderBox();
    expect(within(form).queryByRole('button', { name: 'Clear search' })).toBeNull();
    typeInto(box, 'insulin');
    fireEvent.click(within(form).getByRole('button', { name: 'Clear search' }));
    expect(box).toHaveValue('');
    expect(box).toHaveFocus();
    expect(box).toHaveAttribute('aria-expanded', 'false');
  });

  it('sets the typed part of a symbol apart from its completion', () => {
    searchAll.mockImplementation((_v: SearchVocabulary, query: string) => ({
      query, genes: [gene('POMC', 'proopiomelanocortin', 'symbol'), gene('POMCA', 'proopiomelanocortin a', 'symbol-prefix')], pathways: [], best: null,
    }));
    const { form, box } = renderBox();
    typeInto(box, 'pomc');
    const [pomc, pomca] = within(form).getAllByRole('option').map((o) => o.querySelector('.sym') as HTMLElement);
    expect(pomca.querySelector('.typed')?.textContent).toBe('POMC');
    expect(pomca.textContent).toBe('POMCA');
    expect(pomc.querySelector('.typed')?.textContent).toBe('POMC');
  });

  it('asks for the vocabulary on the hub only once the field is focused', () => {
    const { box } = renderBox();
    expect(useSearchVocabulary).toHaveBeenCalled();
    expect(useSearchVocabulary.mock.calls.every(([enabled]) => enabled === false)).toBe(true);
    fireEvent.focus(box);
    // Suggestions follow the partial stages rather than waiting for every source.
    expect(useSearchVocabulary).toHaveBeenCalledWith(true, { partial: true });
  });

  it('starts the hub load when a pointer reaches the box, before focus', () => {
    const { form } = renderBox();
    expect(useSearchVocabulary.mock.calls.every(([enabled]) => enabled === false)).toBe(true);
    fireEvent.pointerEnter(form.querySelector('.hub-search-box') as HTMLElement);
    expect(useSearchVocabulary).toHaveBeenCalledWith(true, { partial: true });
  });

  it('gives one example line on the hub and the results page, and a short prompt in a report header', () => {
    const { box } = renderBox();
    expect(box).toHaveAttribute('placeholder', 'Search a gene or pathway, e.g. insulin, oxytocin, POMC');
    const report = render(<UnifiedSearchBox variant="report" onSearch={() => {}} />);
    expect(within(report.container).getByRole('combobox')).toHaveAttribute('placeholder', 'Search a gene or pathway');
  });

  it('loads the vocabulary at once on the results page, prefilled with the query', () => {
    const { box } = renderBox({ variant: 'page', initialQuery: 'oxytocin' });
    expect(useSearchVocabulary.mock.calls[0][0]).toBe(true);
    expect(box).toHaveValue('oxytocin');
    expect(screen.queryByText(/to search/)).toBeNull();
  });

  it('jumps to the hub box on "/" unless the visitor is typing elsewhere', () => {
    const { box } = renderBox();
    fireEvent.keyDown(document.body, { key: '/' });
    expect(box).toHaveFocus();
    box.blur();
    const other = document.createElement('input');
    document.body.appendChild(other);
    other.focus();
    fireEvent.keyDown(other, { key: '/' });
    expect(other).toHaveFocus();
    other.remove();
  });
});
