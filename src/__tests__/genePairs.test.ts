// Human and mouse genes that go by different names: the pair file, its reader, and the survey
// loader that reads a mouse or human source under the gene's other name.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import release from '../../hypomap-release.json';
import wire from '../data/genePairs.json';
import { currentName, geneLinks, loadOlderNames, PAIRED_MOUSE_RELEASE, readAs } from '../data/genePairs';
import { buildSymbolRenames, type SymbolRenames } from '../data/symbolRenames';
import type { ExpressionGeneResult, ExpressionSource } from '../types';

/** A rename table as public/nomenclature/renames.js ships it: [authority, current, ...retired]. */
const RENAMES = buildSymbolRenames({
  v: 1, authorities: ['HGNC', 'MGI'],
  groups: [[0, 'AARS1', 'AARS'], [1, 'Aars1', 'Aars'], [1, 'Trp53', 'P53m'], [0, 'ARMH3', 'C10orf76'], [0, 'PHF9', 'PHF9H'], [1, 'Phf9', 'Phf9m'], [1, 'Newb', 'Olda', 'Oldb']],
});
const table = vi.hoisted(() => ({ renames: null as SymbolRenames | null }));
vi.mock('../data/symbolRenames', async (original) => ({
  ...await original<typeof import('../data/symbolRenames')>(), loadSymbolRenames: async () => table.renames,
}));
beforeEach(() => { table.renames = RENAMES; });

/** Gene names each source holds; a name listed twice is two features of one symbol. */
const held = vi.hoisted(() => ({ names: {} as Record<string, string[]>, calls: [] as string[][] }));
vi.mock('../expression-survey/existingExpression', () => ({
  loadExistingExpression: async (sourceId: string, genes: string[]): Promise<ExpressionGeneResult[]> => {
    held.calls.push(genes);
    return genes.map((query) => {
      const found = held.names[sourceId].filter((name) => name.toUpperCase() === query.toUpperCase());
      const base = { sourceId, query, unit: 'CPM', groups: [] };
      if (found.length > 1) return { ...base, status: 'ambiguous' as const, candidates: found };
      return found.length ? { ...base, status: 'available' as const, gene: found[0] } : { ...base, status: 'not-retained' as const };
    });
  },
}));

const { loadExpressionGenes } = await import('../expression-survey/expressionData');

describe('the gene pairs', () => {
  it('are spelled as the pinned HypoMap release spells them', () => {
    expect(PAIRED_MOUSE_RELEASE).toBe(release.tag);
  });

  it('give each name to one gene of its species', () => {
    const names = (entries: string[]) => entries.flatMap((entry) => entry.toUpperCase().split('|'));
    const humans = names(wire.genes.flatMap(([human]) => (human ? [human] : [])));
    const mice = names([...new Set(wire.genes.flatMap(([, ...found]) => found))]);
    expect(new Set(humans).size).toBe(humans.length);
    expect(new Set(mice).size).toBe(mice.length);
  });

  const means = (species: 'mouse' | 'human', symbol: string, renames = RENAMES) =>
    geneLinks(species, symbol, renames)?.map(({ names, relation }) => [names.join('|'), relation]) ?? null;

  it('lead from either species to the other, whatever the case, and say how', () => {
    expect(means('mouse', 'TP53', null)).toEqual([['Trp53', 'the mouse counterpart of TP53']]);
    expect(means('mouse', ' tp63 ')).toEqual([['Trp63', 'the mouse counterpart of TP63']]);
    expect(means('human', 'TAC2')).toEqual([['TAC3', 'the human counterpart of Tac2']]);
    expect(means('human', 'TRP53')?.[0]).toEqual(['TP53', 'the human counterpart of Trp53']);
  });

  it('give every counterpart a list names', () => {
    expect(means('mouse', 'AGTR1')).toEqual([
      ['Agtr1a', 'a mouse counterpart of AGTR1'], ['Agtr1b', 'a mouse counterpart of AGTR1'],
    ]);
    expect(means('human', 'AGTR1B')).toEqual([['AGTR1', 'the human counterpart of Agtr1b']]);
  });

  it('never swap a gene of the species itself for a counterpart', () => {
    // The lists pair human GSTM3 with Gstm5, and mice have a Gstm3 too.
    expect(means('mouse', 'GSTM3')).toEqual([['Gstm3', 'another name of Gstm3']]);
    // Mouse Ca2 was Car2, which older studies still store.
    expect(means('mouse', 'CA2', null)).toEqual([['Ca2|Car2', 'another name of Ca2']]);
    // VCF2 is a human gene, and the mouse Vcf2 is the counterpart of human FAM156A and FAM156B.
    expect(means('human', 'VCF2')).toEqual([['VCF2', 'another name of VCF2']]);
  });

  it('add the older symbols the studies store, of a listed gene and of one that is not', () => {
    expect(means('mouse', 'TP53')).toEqual([['Trp53|P53m', 'the mouse counterpart of TP53']]);
    expect(means('mouse', 'AARS1')).toEqual([['Aars1|Aars', 'another name of Aars1']]);
    expect(means('mouse', 'aars')).toEqual([['Aars1|Aars', 'another name of Aars']]);
    // An older human symbol: mice call the gene by its current one.
    expect(means('mouse', 'C10ORF76')).toEqual([['ARMH3', 'the mouse counterpart of C10orf76']]);
    expect(means('human', 'PHF9M')).toEqual([['PHF9|PHF9H', 'the human counterpart of Phf9m']]);
  });

  it('tell a gene known to have no counterpart from a name they do not know', () => {
    // MGI lists ICAM3 as an alias of Icam5, the mouse gene of human ICAM5.
    expect(geneLinks('mouse', 'ICAM3', RENAMES)).toEqual([]);
    expect(geneLinks('mouse', 'POMC', RENAMES)).toBeNull();
    expect(geneLinks('human', 'constructor', RENAMES)).toBeNull();
  });

  it('give one current name to a gene under each of its names', () => {
    expect(['Trp53', 'p53M', 'Car2', 'Aars', 'Nosuch'].map((name) => currentName('mouse', name, RENAMES))).toEqual(['Trp53', 'Trp53', 'Ca2', 'Aars1', null]);
  });

  it('read a source by the current name, or by each older one it holds without it', () => {
    const [link] = geneLinks('mouse', 'NEWB', RENAMES)!;
    const held = (...names: string[]) => readAs(link, (name) => names.includes(name));
    expect([held('Oldb'), held('Newb', 'Oldb'), held('Olda', 'Oldb'), held()]).toEqual([['Oldb'], ['Newb'], ['Olda', 'Oldb'], []]);
  });
});

describe('the genes the human sources hold', () => {
  const at = (...path: string[]) => join(process.cwd(), 'public', ...path);
  const parse = (text: string) => JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));

  it('never stand for another gene a source lists beside them', () => {
    const renames = buildSymbolRenames(parse(readFileSync(at('nomenclature', 'renames.js'), 'utf8')))!;
    /** Per symbol, UPPERCASE: the sources that hold it, and its Ensembl IDs there. */
    const human = new Map<string, { sources: Set<string>; ids: Set<string> }>();
    for (const provider of ['gtex', 'hpa', 'allen-human', 'visium']) {
      const { sources } = parse(readFileSync(at('expression', provider, 'manifest.json'), 'utf8'));
      const dir = at('expression', provider, 'lookup');
      for (const file of readdirSync(dir)) {
        for (const [source, , symbol, id] of Object.values<[number, string, string, string][]>(parse(readFileSync(join(dir, file), 'utf8')).keys).flat()) {
          if (sources[source].species !== 'Homo sapiens' || !symbol) continue;
          const gene = human.get(symbol.toUpperCase()) ?? { sources: new Set(), ids: new Set() };
          human.set(symbol.toUpperCase(), gene);
          gene.sources.add(sources[source].id);
          if (id) gene.ids.add(id);
        }
      }
    }
    expect(human.size).toBeGreaterThan(60_000);

    const swapped = [...human].filter(([symbol, gene]) => {
      const links = geneLinks('human', symbol, renames) ?? [];
      if (!links[0]?.counterpart) return false;
      const others = links.flatMap(({ names }) => names.map((name) => name.toUpperCase())).filter((name) => name !== symbol).flatMap((name) => human.get(name) ?? []);
      const ids = new Set(others.flatMap((other) => [...other.ids]));
      if (gene.ids.size && ids.size) return ![...gene.ids].some((id) => ids.has(id));
      return others.some((other) => [...other.sources].some((source) => gene.sources.has(source)));
    });
    // The Allen atlas lists these four older names beside the names HGNC replaced them with.
    expect(swapped.map(([symbol]) => symbol).sort()).toEqual(['ACSM2', 'LSMD1', 'RUNDC2A', 'YSK4']);
  });

  it('show nothing where a source lacks them, and keep their mouse gene', () => {
    expect(geneLinks('human', 'RSPH10B2', RENAMES)).toMatchObject([{ names: ['RSPH10B2'], counterpart: false }]);
    expect(geneLinks('human', 'hist1h3c', RENAMES)).toMatchObject([{ names: ['hist1h3c'], counterpart: false }]);
    expect(geneLinks('mouse', 'TRGV7', RENAMES)?.[0].names).toContain('Trgv7');
  });
});

describe('loadOlderNames', () => {
  it('fails where the rename table did not load, so no answer worked out without it is kept', async () => {
    expect(await loadOlderNames()).toBe(RENAMES);
    table.renames = null;
    await expect(loadOlderNames()).rejects.toThrow('Failed to load the list of older gene names.');
  });
});

describe('loadExpressionGenes', () => {
  const source = (species: string) => ({ id: 's', collection: 'existing', species }) as ExpressionSource;
  const load = async (species: string, names: string[], genes: string[]) => {
    held.names = { s: names };
    return (await loadExpressionGenes(source(species), genes))
      .map(({ query, status, gene, candidates }) => [query, status, gene ?? candidates ?? null]);
  };
  beforeEach(() => { held.calls.length = 0; });

  it('reads a gene by an older name of it the source stores, and says whose values they are', async () => {
    held.names = { s: ['Car2', 'Trp53'] };
    expect((await loadExpressionGenes(source('Mus musculus'), ['CA2', 'TP53'])).map(({ gene, link }) => [gene, link?.relation, link?.counterpart])).toEqual([
      ['Car2', 'another name of Ca2', false], ['Trp53', 'the mouse counterpart of TP53', true],
    ]);
    // Two older names of one gene are two features, and no value is picked.
    expect(await load('Mus musculus', ['Olda', 'Oldb'], ['NEWB'])).toEqual([['NEWB', 'ambiguous', ['Olda', 'Oldb']]]);
  });

  it('reads a gene under its counterpart\'s name where the source has none of its own, keeping the order asked for', async () => {
    expect(await load('Mus musculus', ['Pomc', 'Trp53', 'Agrp'], ['POMC', 'TP53', 'AGRP'])).toEqual([
      ['POMC', 'available', 'Pomc'], ['TP53', 'available', 'Trp53'], ['AGRP', 'available', 'Agrp'],
    ]);
    expect(await load('Homo sapiens', ['TP53'], ['TRP53'])).toEqual([['TRP53', 'available', 'TP53']]);
  });

  it('keeps the gene of the name asked for, without looking further', async () => {
    expect(await load('Homo sapiens', ['TAC2', 'TAC3'], ['TAC2'])).toEqual([['TAC2', 'available', 'TAC2']]);
    expect(held.calls).toEqual([['TAC2']]);
  });

  it('names several counterparts instead of choosing, and reads the only one the source holds', async () => {
    expect(await load('Mus musculus', ['Agtr1a', 'Agtr1b'], ['AGTR1'])).toEqual([['AGTR1', 'ambiguous', ['Agtr1a', 'Agtr1b']]]);
    expect(await load('Mus musculus', ['Agtr1a'], ['AGTR1'])).toEqual([['AGTR1', 'available', 'Agtr1a']]);
    expect(await load('Mus musculus', ['Trp53', 'Trp53'], ['TP53'])).toEqual([['TP53', 'ambiguous', ['Trp53', 'Trp53']]]);
  });

  it('reports a gene the source lacks under every name by the name asked for', async () => {
    expect(await load('Mus musculus', ['Pomc'], ['TP53', 'ICAM3', 'NOSUCH'])).toEqual([
      ['TP53', 'not-retained', null], ['ICAM3', 'not-retained', null], ['NOSUCH', 'not-retained', null],
    ]);
  });

  it('pairs no gene in a species the lists do not cover', async () => {
    expect(await load('Rattus norvegicus', ['Trp53'], ['TP53'])).toEqual([['TP53', 'not-retained', null]]);
    expect(await load('Sus scrofa', ['TP53'], ['TRP53'])).toEqual([['TRP53', 'not-retained', null]]);
  });
});
