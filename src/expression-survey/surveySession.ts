// What the expression survey page remembers for the browser tab, and the gene
// a gene page hands it.
//
// The page's genes, scope and section live in component state, so leaving the
// page (Back, Home, a reload) used to lose them. They are kept in
// sessionStorage for the tab and checked field by field on the way back in;
// a new visit in a new tab starts clean. The route does not carry them.
//
// A gene page's "Compare with other genes" offers its gene here just before
// it opens the survey; the page takes the offer once, as the start of its
// gene field. This file imports nothing but types, so the gene page can use
// it without pulling the survey's code into its chunk.

import type { Collection, SurveyMode, SurveyScope, SurveySection, TissueKind } from './expressionSurvey';

const KEY = 'hx-expression-survey';

/** The most genes one survey compares (the page's own limit). */
export const MAX_SURVEY_GENES = 12;
/** A stable Ensembl gene ID; the gene page is keyed on symbols, so an ID is surveyed on the survey page. */
export const STABLE_GENE_ID = /^ENS[A-Z]*G\d{6,}(\.\d+)?$/i;

export interface SavedSurvey {
  section: SurveySection;
  scope: SurveyScope;
  /** The gene field as typed. */
  input: string;
  /** The genes whose values are on show. */
  genes: string[];
}

const SECTIONS: readonly SurveySection[] = ['survey', 'catalog', 'sources'];
const MODES: readonly SurveyMode[] = ['populations', 'tissue'];
const COLLECTIONS: readonly Collection[] = ['neuroseq', 'existing', 'reference', 'external', 'all', 'agrp'];
const TISSUE_KINDS: readonly TissueKind[] = ['whole', 'arc', 'isolated', 'external', 'all'];

const oneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value);
const strings = (value: unknown, max: number): value is string[] =>
  Array.isArray(value) && value.length <= max && value.every((item) => typeof item === 'string' && item.length > 0 && item.length <= 200);

function readScope(value: unknown): SurveyScope | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  if (!oneOf(MODES, v.mode) || !oneOf(COLLECTIONS, v.collection) || !oneOf(TISSUE_KINDS, v.tissueKind)) return undefined;
  if (typeof v.region !== 'string' || v.region.length > 200) return undefined;
  if (typeof v.includeSfo !== 'boolean' || typeof v.referenceOnly !== 'boolean') return undefined;
  if (v.selectedIds !== null && !strings(v.selectedIds, 2000)) return undefined;
  return {
    mode: v.mode, collection: v.collection, region: v.region, includeSfo: v.includeSfo,
    selectedIds: v.selectedIds === null ? null : [...v.selectedIds], tissueKind: v.tissueKind, referenceOnly: v.referenceOnly,
  };
}

/** The saved survey, each field checked; anything malformed is dropped, not trusted. */
export function readSurveySession(): Partial<SavedSurvey> {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return {};
    const saved = JSON.parse(raw) as Record<string, unknown> | null;
    if (!saved || typeof saved !== 'object') return {};
    const out: Partial<SavedSurvey> = {};
    if (oneOf(SECTIONS, saved.section)) out.section = saved.section;
    const scope = readScope(saved.scope);
    if (scope) out.scope = scope;
    if (typeof saved.input === 'string' && saved.input.length <= 2000) out.input = saved.input;
    // Genes as the page's own search would have set them: distinct tokens, at
    // most twelve, and never one plain symbol (that opens its gene page).
    if (strings(saved.genes, MAX_SURVEY_GENES)) {
      const genes = saved.genes;
      const tokens = genes.every((gene) => !/[\s,;]/.test(gene)) && new Set(genes).size === genes.length;
      if (tokens && (genes.length !== 1 || STABLE_GENE_ID.test(genes[0]))) out.genes = [...genes];
    }
    return out;
  } catch {
    return {};
  }
}

export function writeSurveySession(state: SavedSurvey): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Storage full or blocked: the survey still works, it just forgets.
  }
}

let offered: { symbol: string; at: number } | null = null;
/** An offer belongs to the navigation that made it; one the survey never took (its page failed to open) lapses. */
const OFFER_LIFETIME_MS = 60_000;

/** A gene page offers its gene to the survey it is about to open. */
export function offerSurveyGene(symbol: string): void {
  const gene = symbol.trim();
  offered = gene ? { symbol: gene, at: Date.now() } : null;
}

/** The offered gene, if any; it stays until `clearSurveyGene`, so a repeated render reads the same answer. */
export function offeredSurveyGene(): string | null {
  return offered && Date.now() - offered.at < OFFER_LIFETIME_MS ? offered.symbol : null;
}

export function clearSurveyGene(): void {
  offered = null;
}
