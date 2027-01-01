import wire from './genePairs.json';

/**
 * Human and mouse genes that go by different names: TP53 is Trp53 in mice, TAC3 is Tac2.
 *
 * genePairs.json is written by scripts/hypomap/gene_pairs.py in hypoexplorer-analysis from
 * HGNC's and the Alliance of Genome Resources' pairs. A gene that either list gives several
 * counterparts has them all (AGTR1: Agtr1a and Agtr1b), and a reader of the pairs names them
 * rather than choose. Genes of one name in both species are not listed: a source finds those
 * by the name itself, which is always tried first.
 */

export type PairedSpecies = 'mouse' | 'human';

const key = (symbol: string) => symbol.trim().toUpperCase();

/** UPPERCASE symbol of one species → its spelling there and the other species' names. */
type Names = Map<string, { from: string; names: string[] }>;
const byHuman: Names = new Map();
const byMouse: Names = new Map();

function add(map: Names, from: string, names: readonly string[]) {
  const entry = map.get(key(from));
  if (entry) entry.names.push(...names);
  else map.set(key(from), { from, names: [...names] });
}
for (const [human, ...mice] of wire.pairs) {
  add(byHuman, human, mice);
  for (const mouse of mice) add(byMouse, mouse, [human]);
}

/** What else a name could mean in mice: a symbol MGI has since replaced, stored by some of the library's mouse studies. */
const former = new Map(Object.entries(wire.former));
/** Human genes without a mouse counterpart whose name is an alias of another mouse gene. */
const unpaired = new Set(wire.unpaired);

/** The release whose gene names the mouse side uses; a new HypoMap pin needs the file rebuilt. */
export const PAIRED_MOUSE_RELEASE = wire.mouseNames;

/**
 * What `species` calls the gene, for a symbol the source does not hold: its other names, none
 * for a gene known to have no counterpart, or null when nothing is known about the symbol.
 */
export function counterparts(species: PairedSpecies, symbol: string): readonly string[] | null {
  if (species === 'human') return byMouse.get(key(symbol))?.names ?? null;
  const entry = byHuman.get(key(symbol));
  if (entry) return [...entry.names, ...(former.get(entry.from) ?? [])];
  return unpaired.has(key(symbol)) ? [] : null;
}

/** "the mouse counterpart of human TP53", when `stored` was reached from `symbol` through a pair; else null. */
export function counterpartOf(species: PairedSpecies, symbol: string, stored: string): string | null {
  const entry = (species === 'mouse' ? byHuman : byMouse).get(key(symbol));
  if (!entry?.names.some((name) => key(name) === key(stored))) return null;
  return `the ${species} counterpart of ${species === 'mouse' ? 'human' : 'mouse'} ${entry.from}`;
}
