// Human and mouse genes that go by different names: the pair file, its reader, and the survey
// loader that reads a mouse or human source under the gene's other name.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import release from '../../hypomap-release.json';
import wire from '../data/genePairs.json';
import { counterpartOf, counterparts, PAIRED_MOUSE_RELEASE } from '../data/genePairs';
import type { ExpressionGeneResult, ExpressionSource } from '../types';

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

  it('list each human gene once, and never a gene of one name in both species', () => {
    const humans = wire.pairs.map(([human]) => human.toUpperCase());
    expect(new Set(humans).size).toBe(humans.length);
    for (const [human, ...mice] of wire.pairs) {
      expect(mice.length, human).toBeGreaterThan(0);
      expect(mice.map((mouse) => mouse.toUpperCase()), human).not.toContain(human.toUpperCase());
    }
  });

  it('lead from either species to the other, whatever the case', () => {
    expect(counterparts('mouse', 'TP53')).toEqual(['Trp53']);
    expect(counterparts('mouse', ' tp63 ')).toEqual(['Trp63']);
    expect(counterparts('mouse', 'TAC3')).toEqual(['Tac2']);
    expect(counterparts('human', 'TAC2')).toEqual(['TAC3']);
    expect(counterparts('human', 'Trp53')).toEqual(['TP53']);
  });

  it('give every counterpart a list names, and both meanings of a name MGI has replaced', () => {
    expect(counterparts('mouse', 'AGTR1')).toEqual(['Agtr1a', 'Agtr1b']);
    expect(counterparts('human', 'AGTR1B')).toEqual(['AGTR1']);
    // Some mouse studies store Pigy for what is now Pyurf; human PIGY pairs with Pigyl.
    expect(counterparts('mouse', 'PIGY')).toEqual(['Pigyl', 'Pyurf']);
  });

  it('tell a gene known to have no counterpart from a name they do not know', () => {
    // MGI lists ICAM3 as an alias of Icam5, the mouse gene of human ICAM5.
    expect(counterparts('mouse', 'ICAM3')).toEqual([]);
    expect(counterparts('mouse', 'POMC')).toBeNull();
    expect(counterparts('human', 'constructor')).toBeNull();
  });

  it('say whose numbers a paired gene shows, and nothing of a gene reached another way', () => {
    expect(counterpartOf('mouse', 'TP53', 'Trp53')).toBe('the mouse counterpart of human TP53');
    expect(counterpartOf('human', 'TAC2', 'TAC3')).toBe('the human counterpart of mouse Tac2');
    expect(counterpartOf('mouse', 'TP53', 'Tcp1')).toBeNull();
    // Reached by a name MGI has replaced, not as the counterpart.
    expect(counterpartOf('mouse', 'PIGY', 'Pyurf')).toBeNull();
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
