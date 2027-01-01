// Where a gene is expressed, in words, one species at a time: what a tile of the
// gene page's species row says where it has no bar (portalCards.tsx), and the lines
// under a gene match on the search page. Both read the same atlases through the same
// rules (./singlecell/where), so the two pages cannot disagree.
//
// Species are listed side by side and never compared: each atlas counts its own
// cells, so its percentages say nothing about another species.

import { Fragment, type ReactNode } from 'react';
import { LoadFailed } from '../common/LoadFailed';
import { useLoad } from '../common/useLoad';
import { counterpartOf, type PairedSpecies } from '../data/genePairs';
import { loadReferenceAtlases } from './searchSummaries';
import { AtlasFailed } from './singlecell/AtlasFailed';
import { atlasFailure, localPreview } from './singlecell/atlasFailure';
import { type CellAtlasMiss, type CellAtlasResult, type CellSource, candidateList, missText } from './singlecell/model';
import { storedSymbol, symbolKey } from './singlecell/releaseReader';
import { disabledCellSources, enabledCellSources } from './singlecell/sources';
import { requestViewer } from './singlecell/viewerRequest';
import { type Answer, cellTypeAnswer, humanRegionAnswer, humanRegionWhere, regionAnswer, type Where } from './singlecell/where';

/** The human regions' source, worded as the atlases' descriptors word theirs. */
export const HUMAN_REGIONS = { name: 'HYPOMAP Visium', credit: 'Tadross et al. 2025, Nature · CC BY 4.0 · aggregated by HypoExplorer' } as const;

/** What stands for a species on both pages: its atlas, or the human regions in a build without the human atlas. */
export type SpeciesEntry = CellSource | 'human-regions';

/** The species this build shows, in order. None without a single-cell atlas. */
export function speciesEntries(): readonly SpeciesEntry[] {
  const sources = enabledCellSources();
  if (!sources.length || sources.some((source) => source.species === 'Human')) return sources;
  const after = sources.findIndex((source) => source.species !== 'Mouse');
  const at = after < 0 ? sources.length : after;
  return [...sources.slice(0, at), 'human-regions', ...sources.slice(at)];
}

export const atlasesOf = (entries: readonly SpeciesEntry[]) => entries.filter((entry): entry is CellSource => entry !== 'human-regions');

/** ['mouse', 'human', 'macaque'] → 'mouse, human and macaque'. */
export function listWords(words: readonly string[]): string {
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0] ?? '';
}

/** What the answers name, for the species shown: the highest measured value, whatever the size of the group. */
export function answerNote(entries: readonly SpeciesEntry[], noun: 'tile' | 'line'): string {
  const species = atlasesOf(entries).map((source) => source.species.toLowerCase());
  const many = species.length > 1;
  const human = entries.includes('human-regions') ? `, the human ${noun} the region with the highest CPM`
    : species.includes('human') ? '; human regions are ranked by CPM' : '';
  return `The ${listWords(species)} ${noun}${many ? 's name' : ' names'} the cell type and region with the highest % detected${human}.`;
}

/** Each species' gene names: whose the atlas uses, and whose list its other names come from. Macaque genes carry human symbols. */
const NAMING: Record<CellSource['species'], { names: PairedSpecies; authority: string }> = {
  Mouse: { names: 'mouse', authority: 'MGI' },
  Human: { names: 'human', authority: 'HGNC' },
  Macaque: { names: 'human', authority: 'HGNC' },
};

/**
 * Whose numbers these are, when another name led to the gene: its counterpart in the other species, or a name the
 * authority lists for it. An alias can belong to another gene too, so that sentence says only what the list says.
 */
export function storedNote(source: CellSource, symbol: string, stored: string): string {
  const { names, authority } = NAMING[source.species];
  const counterpart = counterpartOf(names, symbol, stored);
  return counterpart ? `These numbers are for ${stored}, ${counterpart}.`
    : `These numbers are for ${stored}. ${authority} lists ${symbol} as another name of ${stored}.`;
}

/** One atlas's answer for one gene; `ready` false holds the read back. */
export function useCellAtlas(source: CellSource, symbol: string, ready = true) {
  return useLoad<CellAtlasResult>(ready ? `${source.id}\u0000${symbolKey(symbol)}` : null, () => source.load(symbol));
}

export type HumanRegions =
  | { state: 'loading' }
  | { state: 'failed'; retry: () => void }
  /** Visium lists no gene by this name, or the symbol matches several of its genes. */
  | { state: 'missing'; text: string }
  /** `gene` is the human gene the values are for, where it is spelled otherwise than the one searched. */
  | { state: 'ready'; answer: Answer; ranked: Where['ranked']; gene: string | null };

/** Said of a symbol HYPOMAP Visium does not list, here and on its own tile: the name is missing, which does not say the gene was not measured. */
export function visiumMiss(symbol: string): string {
  return `${HUMAN_REGIONS.name} lists no gene named ${symbol}. The human gene may have another symbol or may not have been measured.`;
}

/** The human regions of the gene in HYPOMAP Visium, from the load the human reference atlases share. */
export function useHumanRegions(symbol: string): HumanRegions {
  const load = useLoad(symbol, async () => {
    const visium = (await loadReferenceAtlases(symbol))?.visium;
    if (!visium || visium.status === 'unavailable') throw new Error('Not loaded');
    return visium;
  });
  if (load.state === 'failed') return { state: 'failed', retry: load.retry };
  if (load.state !== 'loaded') return { state: 'loading' };
  const visium = load.value;
  if (visium.status !== 'available') {
    return { state: 'missing', text: visium.status === 'ambiguous'
      ? `${symbol} matches more than one ${HUMAN_REGIONS.name} gene: ${candidateList(visium.candidates)}. Search one of them.` : visiumMiss(symbol) };
  }
  const where = humanRegionWhere(visium.rows[0]?.regions ?? []);
  const answer = humanRegionAnswer(where);
  // Values read for a human gene spelled otherwise say so, as the human row below does.
  const gene = symbolKey(visium.gene) === symbolKey(symbol) ? null : visium.gene;
  const other = gene && `for human ${gene}`;
  return { state: 'ready', answer: { ...answer, rest: [answer.rest, other].filter(Boolean).join(', ') || null }, ranked: where.ranked, gene };
}

/** Said of a symbol an atlas does not list. The gene may be there under another symbol, so its absence is not claimed. */
export function missAnswer(miss: CellAtlasMiss, symbol: string, source: CellSource): Answer {
  return miss.state === 'ambiguous'
    ? { lead: 'More than one match.', rest: missText(miss, symbol, source.name) }
    : {
        lead: 'No gene by this name.',
        rest: `${missText(miss, symbol, source.name)} The ${source.species.toLowerCase()} gene may have another symbol or may not be in the atlas.`,
      };
}

/** 'Region: 0/30,098 nuclei' as a labeled pair; the two rows line up. */
export function WhereFacts({ rows }: { rows: readonly (readonly [label: string, value: Answer | ReactNode])[] }) {
  return (
    <dl className="where-facts">
      {rows.map(([label, value]) => (
        <Fragment key={label}>
          <dt>{label}</dt>
          <dd>{isAnswer(value) ? <><b>{value.lead}</b>{value.rest && <span className="where-rest"> {value.rest}</span>}</> : value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

function isAnswer(value: Answer | ReactNode): value is Answer {
  return typeof value === 'object' && value !== null && 'lead' in value;
}

// ── The search page's lines ────────────────────────────────────────────────

/** One species' line: what it says, and the button that opens its viewer on the gene page. */
function Line({ species, children, open, label }: { species: string; children: ReactNode; open?: () => void; label?: string }) {
  return (
    <li className="search-where-line">
      <span className="search-where-species">{species}</span>
      <span className="search-where-answer">{children}</span>
      {open && <button type="button" className="search-where-open" onClick={open} aria-label={label}>Open viewer <span aria-hidden="true">→</span></button>}
    </li>
  );
}

const Waiting = () => <span className="search-row-note motion-delayed">Loading…</span>;

function join(...answers: (Answer | null)[]): ReactNode {
  return answers.filter((answer): answer is Answer => answer !== null).map((answer, i) => (
    <Fragment key={`${answer.lead}:${answer.rest}`}>{i > 0 && <span aria-hidden="true"> · </span>}<b>{answer.lead}</b>{answer.rest && <span className="where-rest"> {answer.rest}</span>}</Fragment>
  ));
}

function AtlasLine({ source, symbol, onOpenGene, human }: {
  source: CellSource;
  symbol: string;
  onOpenGene: (symbol: string) => void;
  human?: HumanRegions;
}) {
  const load = useCellAtlas(source, symbol);
  const region = human?.state === 'ready' ? human.answer : null;
  const open = () => { requestViewer(symbol, source.id); onOpenGene(symbol); };
  // The name starts with the words on the button, for a reader who speaks them.
  const label = `Open viewer for ${symbol} in the ${source.species.toLowerCase()} atlas`;
  if (load.state === 'failed') {
    // A viewer that would fail the same way is not offered.
    return <Line species={source.species} open={atlasFailure(load.error).retry ? open : undefined} label={label}><AtlasFailed what={`the ${source.species.toLowerCase()} atlas`} load={load} /></Line>;
  }
  if (load.state !== 'loaded') return <Line species={source.species}><Waiting /></Line>;
  const result = load.value;
  if (result.state !== 'ready') {
    return <Line species={source.species}>{join(missAnswer(result, symbol, source), region)}</Line>;
  }
  // Another name can reach another gene, whose numbers these are: the line names it, as the gene page's tile does.
  const stored = storedSymbol(result.gene, symbol);
  return (
    <Line species={source.species} open={open} label={label}>
      {join(cellTypeAnswer(result, symbol), human ? region : regionAnswer(result))}
      {stored && <span className="search-where-stored">{storedNote(source, symbol, stored)}</span>}
      {human?.state === 'failed' && <> <LoadFailed what="the human regions" onRetry={human.retry} /></>}
    </Line>
  );
}

function HumanRegionLine({ human }: { human: HumanRegions }) {
  return (
    <Line species="Human">
      {human.state === 'loading' ? <Waiting />
        : human.state === 'failed' ? <LoadFailed what="the human regions" onRetry={human.retry} />
          : human.state === 'missing' ? <span className="where-rest">{human.text}</span>
            : join(human.answer)}
    </Line>
  );
}

/**
 * Which viewers a local preview was built without, so their absence is not mistaken for a gene
 * that no atlas holds. The hosted site says nothing about an atlas it does not carry.
 */
export function ViewersOffNote() {
  const off = localPreview() ? disabledCellSources().map((source) => source.species.toLowerCase()) : [];
  if (!off.length) return null;
  return <p className="portal-note" data-note="viewers-off">This local preview is built without the {listWords(off)} single-cell {off.length > 1 ? 'viewers' : 'viewer'}.</p>;
}

/** Where a matched gene is expressed, under its row on the search page. Absent in a hosted build without a single-cell atlas. */
export function GeneWhereLines({ symbol, onOpenGene }: { symbol: string; onOpenGene: (symbol: string) => void }) {
  const entries = speciesEntries();
  return entries.length ? <Lines symbol={symbol} entries={entries} onOpenGene={onOpenGene} /> : <ViewersOffNote />;
}

function Lines({ symbol, entries, onOpenGene }: { symbol: string; entries: readonly SpeciesEntry[]; onOpenGene: (symbol: string) => void }) {
  const human = useHumanRegions(symbol);
  const credits = atlasesOf(entries).map((source) => `${source.species}: ${source.name} · ${source.credit}.`);
  // Human regions come from Visium with or without the human atlas.
  if (entries.some((entry) => entry === 'human-regions' || entry.species === 'Human')) credits.push(`Human regions: ${HUMAN_REGIONS.name} · ${HUMAN_REGIONS.credit}.`);
  return (
    <section className="search-where" aria-label={`Where ${symbol} is expressed`}>
      <h3 className="search-where-title">Where it is expressed in the hypothalamus</h3>
      <p className="search-where-note">{answerNote(entries, 'line')}</p>
      <ul>
        {entries.map((entry) => (entry === 'human-regions' ? <HumanRegionLine key={entry} human={human} /> : (
          <AtlasLine key={entry.id} source={entry} symbol={symbol} onOpenGene={onOpenGene} human={entry.species === 'Human' ? human : undefined} />
        )))}
      </ul>
      <p className="search-where-note search-where-credit">{credits.join(' ')}</p>
      <ViewersOffNote />
    </section>
  );
}
