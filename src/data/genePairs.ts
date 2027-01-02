import wire from './genePairs.json';
import type { NomenclatureAuthority } from './nomenclatureWire';
import { loadSymbolRenames, renameGroupOf, type SymbolRenames } from './symbolRenames';

/**
 * The names a gene goes by in mice and in humans: TP53 is Trp53 in mice, TAC3 is Tac2.
 *
 * genePairs.json is written by scripts/hypomap/gene_pairs.py in hypoexplorer-analysis from
 * HGNC's and the Alliance of Genome Resources' pairs. Each entry is a human gene and its
 * mouse counterparts, a gene's names joined by | with the current one first. A gene of one
 * name in both species is listed only where its name could lead to another gene. The rename
 * table (./symbolRenames.ts) adds the older symbols the site's studies still store.
 */

export type PairedSpecies = 'mouse' | 'human';

/** One gene a symbol can mean in a species, for a source that does not hold it by that symbol. */
export interface GeneLink {
  /** What the species calls the gene, its current name first. */
  names: readonly string[];
  /** Whether the symbol is the other species' name of the gene (TP53 for Trp53), not another name in this one. */
  counterpart: boolean;
  /** The gene, said of the symbol: "the mouse counterpart of TP53", "another name of CA2". */
  relation: string;
}

interface Gene { names: readonly string[]; counterparts: Gene[] }

const AUTHORITY: Record<PairedSpecies, NomenclatureAuthority> = { mouse: 'MGI', human: 'HGNC' };
const OTHER: Record<PairedSpecies, PairedSpecies> = { mouse: 'human', human: 'mouse' };

const key = (symbol: string) => symbol.trim().toUpperCase();
const spelled = (names: readonly string[], symbol: string) => names.find((name) => key(name) === key(symbol)) ?? symbol.trim();

/** Every listed gene by each of its names, UPPERCASE. */
const genes: Record<PairedSpecies, Map<string, Gene>> = { mouse: new Map(), human: new Map() };

function listed(species: PairedSpecies, entry: string): Gene {
  const names = entry.split('|');
  const known = genes[species].get(key(names[0]));
  if (known) return known;
  const gene = { names, counterparts: [] };
  for (const name of names) genes[species].set(key(name), gene);
  return gene;
}
for (const [human, ...mice] of wire.genes) {
  const person = human ? listed('human', human) : null;
  for (const mouse of mice.map((entry) => listed('mouse', entry))) {
    if (!person) continue;
    person.counterparts.push(mouse);
    mouse.counterparts.push(person);
  }
}

/**
 * Human genes that the human sources hold and no list above names, each in a name a mouse gene
 * has or had. That mouse gene's counterpart is another human gene: Rsph10b2 is now Rsph10b, the
 * counterpart of RSPH10B, and humans have an RSPH10B2 too. genePairs.test.ts checks the sources.
 */
const HUMAN_ONLY = new Set(`
  CD163L1 CEACAM3 EFCAB13 FAM183B HIST1H2AB HIST1H2BM HIST1H3C HIST1H3F HIST1H4A HIST1H4B HIST1H4C
  HIST1H4F IGHV3-6 IGLC1 KRTAP4-16 KRTAP19-2 LCE3A MAGEA5 MIR1193 PCDHB17 PCDHB18 PRH1 RSPH10B2 SPRR2G
  SSX9 TMPRSS11BNL TRAV2 TRAV8-2 TRAV11 TRAV16 TRBV12-1 TRBV12-2 TRBV14 TRBV16 TRBV17 TRBV26 TRDJ2
  TRGV7
`.trim().split(/\s+/));

/** The release whose gene names the mouse side uses; a new HypoMap pin needs the file rebuilt. */
export const PAIRED_MOUSE_RELEASE = wire.mouseNames;

/**
 * The rename table for geneLinks. It fails where loadSymbolRenames answers null, because an
 * answer worked out without the table can name another gene, and the callers keep their answers.
 */
export async function loadOlderNames(): Promise<SymbolRenames> {
  const renames = await loadSymbolRenames();
  if (!renames) throw new Error('Failed to load the list of older gene names.');
  return renames;
}

/** A gene's names and the older symbols of it that the site's studies store. */
function withOlder(species: PairedSpecies, names: readonly string[], renames: SymbolRenames | null): string[] {
  const all = new Map(names.map((name) => [key(name), name]));
  for (const name of names) {
    for (const member of renameGroupOf(renames, name, AUTHORITY[species])?.members ?? []) {
      if (!all.has(key(member))) all.set(key(member), member);
    }
  }
  return [...all.values()];
}

/**
 * The genes `symbol` can mean in `species`: none for a gene known to have no counterpart
 * there, null when nothing is known about the symbol.
 *
 * A symbol that is a gene of the species itself means that gene alone: mice have a Gstm3, so
 * GSTM3 never stands for Gstm5, which the lists pair with the human GSTM3.
 */
export function geneLinks(species: PairedSpecies, symbol: string, renames: SymbolRenames | null): readonly GeneLink[] | null {
  const other = OTHER[species];
  const own = (names: readonly string[]): GeneLink[] =>
    [{ names: withOlder(species, names, renames), counterpart: false, relation: `another name of ${spelled(names, symbol)}` }];
  const across = (found: ReadonlyArray<readonly string[]>, from: readonly string[]): GeneLink[] => found.map((names) => ({
    names: withOlder(species, names, renames), counterpart: true,
    relation: `${found.length > 1 ? 'a' : 'the'} ${species} counterpart of ${spelled(from, symbol)}`,
  }));

  const here = genes[species].get(key(symbol));
  if (here) return own(here.names);
  if (species === 'human' && HUMAN_ONLY.has(key(symbol))) return own([symbol.trim()]);
  const there = genes[other].get(key(symbol));
  // The other species' gene of this name today comes before an older name here (human PIGY; mouse Pigy is now Pyurf).
  const renamed = there && key(there.names[0]) === key(symbol) ? null : renameGroupOf(renames, symbol, AUTHORITY[species]);
  if (renamed) return own(renamed.members);
  if (there) return across(there.counterparts.map((gene) => gene.names), there.names);
  // An older symbol of the other species, whose current one the two may share (C10orf76, now ARMH3, is Armh3 in mice).
  const older = renameGroupOf(renames, symbol, AUTHORITY[other]);
  if (!older || key(older.current) === key(symbol)) return null;
  const current = genes[other].get(key(older.current));
  if (current) return across(current.counterparts.map((gene) => gene.names), older.members);
  return across([[renameGroupOf(renames, older.current, AUTHORITY[species])?.current ?? older.current]], older.members);
}

/** What `species` calls the gene stored as `name` today, or null when no list has the name. */
export function currentName(species: PairedSpecies, name: string, renames: SymbolRenames | null): string | null {
  return genes[species].get(key(name))?.names[0] ?? renameGroupOf(renames, name, AUTHORITY[species])?.current ?? null;
}

/**
 * The names to read a linked gene by in a source that holds `held` of them: its current name
 * where the source has it, else each of the older ones (two older names of one gene in one
 * source are two features, as src/data/symbolRenames.ts says of the studies' results).
 */
export function readAs(link: GeneLink, held: (name: string) => boolean): string[] {
  const found = link.names.filter(held);
  return found[0] === link.names[0] ? found.slice(0, 1) : found;
}
