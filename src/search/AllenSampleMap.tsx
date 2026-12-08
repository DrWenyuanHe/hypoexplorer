// PROTOTYPE, parked behind VITE_ALLEN_SAMPLE_MAP: off in every build until after
// the paper and the initial release. The sample coordinates sit about 5 mm dorsal
// of their atlas nuclei, and the alleninf corrected coordinates do not close the
// gap (data/expression/allen-human/mni-hypothalamus-atlas/README.md).
//
// The Allen Human Brain Atlas hypothalamus samples in brain space: each of the
// 102 dissected tissue samples (six donors) as a dot at its MNI coordinates,
// coloured by the gene's log2 microarray signal for one probe, in two views of
// the same space: coronal (left-right against ventral-dorsal) and sagittal
// (posterior-anterior against ventral-dorsal). Each structure's acronym sits at
// the centre of its samples, for orientation, over MNI atlas outlines of the
// hypothalamic nuclei.
// The coordinates are already in the Allen reference manifest
// (public/expression/allen-human/manifest.json), so nothing new is fetched
// beyond the gene's value shard the Allen tile already reads.

import { useEffect, useId, useMemo, useState } from 'react';
import { LoadFailed } from '../common/LoadFailed';
import { Modal } from '../common/Modal';
import { loadExternalExpression, loadExternalManifest } from '../expression-survey/externalReference';
import type { ExpressionSource } from '../types';
import { valuePalette } from './VisiumSections';

export const allenSampleMapEnabled = (): boolean => import.meta.env.VITE_ALLEN_SAMPLE_MAP === '1';

export interface AllenSamplePoint {
  donor: string;
  acronym: string;
  structure: string;
  hemisphere: string;
  /** MNI coordinates, mm: x left (−) to right (+), y posterior (−) to anterior (+), z ventral (−) to dorsal (+). */
  x: number;
  y: number;
  z: number;
  /** log2 signal; null where the sample has no value. */
  value: number | null;
}

export interface AllenProbeSamples {
  probe: string;
  points: AllenSamplePoint[];
}

/**
 * Every probe's samples for a gene, each with its coordinates. Values come in
 * the source's column order within each donor group, which is how the
 * manifest's columns name their samples.
 */
export async function loadAllenSamples(source: ExpressionSource, gene: string): Promise<AllenProbeSamples[]> {
  const [manifest, results] = await Promise.all([loadExternalManifest('allen'), loadExternalExpression(source, [gene])]);
  const columns = manifest.columns[source.id] ?? [];
  const meta = new Map(manifest.samples.map((sample) => [sample.id, sample.metadata]));
  return results.filter((result) => result.status === 'available').map((result) => {
    const points: AllenSamplePoint[] = [];
    for (const group of result.groups) {
      const ids = columns.filter((column) => column.group === group.key).map((column) => column.sample);
      group.samples.forEach((sample, at) => {
        const m = ids[at] ? meta.get(ids[at]) : undefined;
        const [x, y, z] = [Number(m?.mniX), Number(m?.mniY), Number(m?.mniZ)];
        if (!m || ![x, y, z].every(Number.isFinite)) return;
        points.push({ donor: m.donor ?? '', acronym: m.acronym ?? '', structure: m.structure ?? '', hemisphere: m.hemisphere ?? '', x, y, z, value: sample.value });
      });
    }
    return { probe: result.probe ?? result.gene ?? gene, points };
  });
}

/**
 * The probe to open on: the one with the strongest signal (highest sample
 * value). For POMC that is A_23_P5875, where the arcuate nucleus stands out;
 * the first-listed probe is weak there.
 */
export function strongestProbe(probes: readonly AllenProbeSamples[]): number {
  let best = 0;
  let top = -Infinity;
  probes.forEach((entry, at) => {
    for (const point of entry.points) if (point.value != null && point.value > top) { top = point.value; best = at; }
  });
  return best;
}

/** The two views: which MNI axis runs across, and its ends. Up is always dorsal (z). */
const VIEWS = [
  { key: 'coronal', title: 'Coronal (seen from the front)', across: 'x', low: 'left', high: 'right' },
  { key: 'sagittal', title: 'Sagittal (seen from the side)', across: 'y', low: 'posterior', high: 'anterior' },
] as const;
type Across = (typeof VIEWS)[number]['across'];

/** Pixels per millimetre in the drawings' own units; the SVGs scale to their box. */
const MM = 12;
const PAD = 2;
const MARGIN = { left: 40, right: 12, top: 12, bottom: 34 };

/** The same grey-to-green colours as the Visium section maps. */
const STOPS = ['#E9E9E9', '#B7D7CF', '#4FA593', '#16695C', '#06302A'];

interface Extent { min: number; max: number }

/** Every axis's range over the samples, padded, in whole millimetres, so both views share one scale. */
export function sampleExtents(points: readonly AllenSamplePoint[]): Record<'x' | 'y' | 'z', Extent> {
  const extent = (pick: (point: AllenSamplePoint) => number): Extent => {
    const values = points.map(pick);
    return { min: Math.floor(Math.min(...values) - PAD), max: Math.ceil(Math.max(...values) + PAD) };
  };
  return { x: extent((point) => point.x), y: extent((point) => point.y), z: extent((point) => point.z) };
}

/**
 * Outlines of the human hypothalamic nuclei in MNI152 2009b space (Neudorfer
 * et al. 2020, CC BY 4.0), as projected silhouettes for each view, built by
 * scripts/build_allen_mni_outlines.mts. Landmarks (anterior commissure,
 * fornix) are drawn fainter and do not widen the frame.
 */
export interface AtlasOutline {
  abbreviation: string;
  name: string;
  kind: 'region' | 'nucleus' | 'landmark';
  coronal: Array<Array<[number, number]>>;
  sagittal: Array<Array<[number, number]>>;
}

let outlineRequest: Promise<AtlasOutline[]> | null = null;
/** Loaded on first use, as its own chunk: only the prototype dialog needs it. */
function loadOutlines(): Promise<AtlasOutline[]> {
  outlineRequest ??= import('./allenMniOutlines.json').then((module) => module.default.structures as AtlasOutline[]);
  return outlineRequest;
}

/** The sample extents widened to hold every nucleus outline too (not the landmarks). */
export function withOutlines(extents: Record<'x' | 'y' | 'z', Extent>, outlines: readonly AtlasOutline[]): Record<'x' | 'y' | 'z', Extent> {
  const out = { x: { ...extents.x }, y: { ...extents.y }, z: { ...extents.z } };
  const grow = (axis: 'x' | 'y' | 'z', value: number) => {
    out[axis].min = Math.min(out[axis].min, Math.floor(value - PAD));
    out[axis].max = Math.max(out[axis].max, Math.ceil(value + PAD));
  };
  for (const outline of outlines) {
    if (outline.kind === 'landmark') continue;
    for (const [x, z] of outline.coronal.flat()) { grow('x', x); grow('z', z); }
    for (const [y, z] of outline.sagittal.flat()) { grow('y', y); grow('z', z); }
  }
  return out;
}

const ticks = ({ min, max }: Extent): number[] => {
  const out: number[] = [];
  for (let value = Math.ceil(min / 5) * 5; value <= max; value += 5) out.push(value);
  return out;
};

const fmt = (value: number): string => value.toFixed(2);

function View({ points, extents, across, title, low, high, colour, outlines }: {
  points: readonly AllenSamplePoint[];
  extents: Record<'x' | 'y' | 'z', Extent>;
  across: Across;
  title: string;
  low: string;
  high: string;
  colour: (value: number | null) => string;
  outlines: readonly AtlasOutline[];
}) {
  const clip = useId();
  const h = extents[across];
  const v = extents.z;
  const width = (h.max - h.min) * MM;
  const height = (v.max - v.min) * MM;
  const px = (mm: number) => MARGIN.left + (mm - h.min) * MM;
  const py = (mm: number) => MARGIN.top + (v.max - mm) * MM;
  // Highest values last, so they sit on top where samples overlap.
  const ordered = [...points].sort((a, b) => (a.value ?? -Infinity) - (b.value ?? -Infinity));
  const centres = useMemo(() => {
    const byAcronym = new Map<string, AllenSamplePoint[]>();
    for (const point of points) byAcronym.set(point.acronym, [...(byAcronym.get(point.acronym) ?? []), point]);
    return [...byAcronym].map(([acronym, group]) => ({
      acronym,
      a: group.reduce((sum, point) => sum + point[across], 0) / group.length,
      z: group.reduce((sum, point) => sum + point.z, 0) / group.length,
    }));
  }, [points, across]);
  return (
    <figure className="allen-map-view">
      <figcaption>{title}</figcaption>
      <svg viewBox={`0 0 ${MARGIN.left + width + MARGIN.right} ${MARGIN.top + height + MARGIN.bottom}`} role="img"
        aria-label={`${title}: ${points.length} samples by MNI ${across} and z, coloured by signal.`}>
        <rect x={MARGIN.left} y={MARGIN.top} width={width} height={height} className="allen-map-frame" />
        {ticks(h).map((tick) => (
          <g key={`h${tick}`}>
            <line x1={px(tick)} x2={px(tick)} y1={MARGIN.top} y2={MARGIN.top + height} className={tick === 0 && across === 'x' ? 'allen-map-midline' : 'allen-map-grid'} />
            <text x={px(tick)} y={MARGIN.top + height + 13} className="allen-map-tick" textAnchor="middle">{tick}</text>
          </g>
        ))}
        {ticks(v).map((tick) => (
          <g key={`v${tick}`}>
            <line x1={MARGIN.left} x2={MARGIN.left + width} y1={py(tick)} y2={py(tick)} className="allen-map-grid" />
            <text x={MARGIN.left - 6} y={py(tick) + 4} className="allen-map-tick" textAnchor="end">{tick}</text>
          </g>
        ))}
        <text x={MARGIN.left} y={MARGIN.top + height + 28} className="allen-map-axis">← {low}</text>
        <text x={MARGIN.left + width} y={MARGIN.top + height + 28} className="allen-map-axis" textAnchor="end">{high} →</text>
        <text x={MARGIN.left + width / 2} y={MARGIN.top + height + 28} className="allen-map-axis" textAnchor="middle">MNI {across} (mm)</text>
        <text transform={`translate(12 ${MARGIN.top + height / 2}) rotate(-90)`} className="allen-map-axis" textAnchor="middle">ventral ← z (mm) → dorsal</text>
        <clipPath id={clip}><rect x={MARGIN.left} y={MARGIN.top} width={width} height={height} /></clipPath>
        {/* The atlas nuclei, under the samples; landmarks fainter. One path per structure, its loops as subpaths. */}
        <g clipPath={`url(#${clip})`}>
          {outlines.map((outline) => {
            const loops = across === 'x' ? outline.coronal : outline.sagittal;
            const d = loops.map((loop) => `M${loop.map(([a, z]) => `${px(a).toFixed(1)},${py(z).toFixed(1)}`).join('L')}Z`).join('');
            return (
              <path key={outline.abbreviation} d={d} fillRule="evenodd"
                className={`allen-map-${outline.kind}`} data-outline={outline.abbreviation}>
                <title>{`${outline.name} (${outline.abbreviation}), atlas outline`}</title>
              </path>
            );
          })}
        </g>
        {ordered.map((point) => (
          <circle key={`${point.donor}:${point.acronym}:${point.x}:${point.y}:${point.z}`} cx={px(point[across])} cy={py(point.z)} r={6}
            fill={colour(point.value)} className="allen-map-dot">
            <title>{`${point.acronym} · ${point.structure} · donor ${point.donor} · ${point.value == null ? 'no value' : `${fmt(point.value)} log2`}`}</title>
          </circle>
        ))}
        {centres.map((centre) => (
          <text key={centre.acronym} x={px(centre.a)} y={py(centre.z) - 9} className="allen-map-label" textAnchor="middle">{centre.acronym}</text>
        ))}
      </svg>
    </figure>
  );
}

function SampleMap({ source, gene }: { source: ExpressionSource; gene: string }) {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'failed' } | { status: 'ready'; probes: AllenProbeSamples[] }>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [probe, setProbe] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt is the retry trigger, not read inside.
  useEffect(() => {
    let live = true;
    setState({ status: 'loading' });
    loadAllenSamples(source, gene).then(
      (probes) => { if (live) { setState({ status: 'ready', probes }); setProbe(strongestProbe(probes)); } },
      () => { if (live) setState({ status: 'failed' }); },
    );
    return () => { live = false; };
  }, [source, gene, attempt]);
  // The atlas outlines are a background: without them the samples still show.
  const [outlines, setOutlines] = useState<AtlasOutline[]>([]);
  useEffect(() => {
    let live = true;
    loadOutlines().then((loaded) => { if (live) setOutlines(loaded); }, () => {});
    return () => { live = false; };
  }, []);
  const palette = useMemo(() => valuePalette(STOPS), []);
  if (state.status === 'loading') return <p className="portal-note" role="status">Loading the {gene} samples…</p>;
  if (state.status === 'failed') return <LoadFailed variant="block" what={`the ${gene} samples`} onRetry={() => setAttempt((n) => n + 1)} />;
  const current = state.probes[Math.min(probe, state.probes.length - 1)];
  if (!current?.points.length) return <p className="portal-note">No {gene} sample has coordinates.</p>;
  const values = current.points.flatMap((point) => (point.value == null ? [] : [point.value]));
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const colour = (value: number | null) => (value == null ? 'transparent'
    : palette[Math.round(((value - lo) / Math.max(hi - lo, 1e-9)) * 255)]);
  const extents = withOutlines(sampleExtents(state.probes.flatMap((entry) => entry.points)), outlines);
  const donors = new Set(current.points.map((point) => point.donor)).size;
  return (
    <div className="allen-map">
      <div className="allen-map-head">
        {state.probes.length > 1 && (
          <label className="allen-map-probe">
            Probe{' '}
            <select value={probe} onChange={(event) => setProbe(Number(event.target.value))}>
              {state.probes.map((entry, at) => <option key={entry.probe} value={at}>{entry.probe}</option>)}
            </select>
          </label>
        )}
        <span className="allen-map-scale" aria-hidden="true" style={{ background: `linear-gradient(to right, ${STOPS.join(', ')})` }} />
        <span className="allen-map-scale-note">{gene} log2 signal, {fmt(lo)} to {fmt(hi)} (this probe's own range)</span>
      </div>
      <div className="allen-map-views">
        {VIEWS.map((view) => (
          <View key={view.key} points={current.points} extents={extents} across={view.across} title={view.title} low={view.low} high={view.high} colour={colour} outlines={outlines} />
        ))}
      </div>
      <p className="portal-note">
        Prototype. Each dot is the centre of one dissected tissue sample at its MNI coordinates ({current.points.length} samples from {donors} donors,
        most from the left hemisphere), not a cell; the acronym marks the centre of each structure's samples. Point at a dot for its structure,
        donor and value, or at an outline for its nucleus. The outlines are the silhouettes of a population-average atlas of the hypothalamic
        nuclei (the whole hypothalamus shaded, eight nuclei outlined), projected like the dots (both hemispheres overlap in the side view), with
        the anterior commissure and fornix dashed. The Allen coordinates come from the original release's registration of six individual brains,
        and sit about 5 mm dorsal of the matching atlas nuclei (median over nine structures), so read the outlines as context, not as the
        nucleus each sample came from.
        The colours span this probe's range, so they do not compare across genes.
      </p>
      <p className="portal-note portal-credit">
        Allen Human Brain Atlas, Allen Institute for Brain Science (<a className="site-reference-link" href="https://human.brain-map.org" target="_blank" rel="noreferrer">human.brain-map.org</a>);
        Hawrylycz et al. 2012, <a className="site-reference-link" href="https://doi.org/10.1038/nature11405" target="_blank" rel="noreferrer">Nature</a>. Used under the Allen Institute's terms of use.
        Nucleus outlines: Neudorfer et al. 2020, <a className="site-reference-link" href="https://doi.org/10.1038/s41597-020-00644-6" target="_blank" rel="noreferrer">Sci Data</a>,
        MNI152 2009b labels (<a className="site-reference-link" href="https://zenodo.org/records/3942115" target="_blank" rel="noreferrer">Zenodo 3942115</a>),{' '}
        <a className="site-reference-link" href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>, traced into outlines by HypoExplorer.
      </p>
    </div>
  );
}

export function AllenSampleMapButton({ source, gene }: { source: ExpressionSource; gene: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="portal-secondary allen-map-open" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {gene} samples in brain space
      </button>
      {open && (
        <Modal title={`${gene} · Allen samples in brain space (prototype)`} onClose={() => setOpen(false)} width="min(1100px, 96vw)" height="auto">
          <SampleMap source={source} gene={gene} />
        </Modal>
      )}
    </>
  );
}
