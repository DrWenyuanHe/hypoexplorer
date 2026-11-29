// The gene page's HYPOMAP Visium sections: a button on the Visium tile opening
// all nine sections in a modal, each as a pair: the authors' regional clusters
// (main nuclei labelled) and the gene. For the curated genes the gene images are
// precomputed (src/search/visiumSectionIndex.ts). With interactive maps enabled
// (VITE_VISIUM_MAPS, src/search/visiumMaps.ts), any other measured gene is drawn
// here on a canvas from its per-spot counts, in the same frames and colours.

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Modal } from '../common/Modal';
import { labelInk, loadSectionIndex, sectionImageUrl, type VisiumSectionFrame, type VisiumSectionIndex } from './visiumSectionIndex';
import { type GeneMap, loadGeneMap, visiumMapsEnabled } from './visiumMaps';
import { POSITION_SCALE } from './visiumMapFormat';

let indexRequest: Promise<VisiumSectionIndex | null> | null = null;
/** One index request per session; a failure is forgotten so a later visit retries. */
function sectionIndex(): Promise<VisiumSectionIndex | null> {
  indexRequest ??= loadSectionIndex().then((index) => {
    if (!index) indexRequest = null;
    return index;
  });
  return indexRequest;
}

/** Test seam. */
export function resetSectionIndex(): void { indexRequest = null; }

/** The value colours: the stops interpolated linearly in RGB into 256 levels, as the section images are drawn. */
export function valuePalette(stops: string[]): string[] {
  const rgb = stops.map((stop) => [1, 3, 5].map((at) => Number.parseInt(stop.slice(at, at + 2), 16)));
  return Array.from({ length: 256 }, (_, level) => {
    const t = (level / 255) * (rgb.length - 1);
    const at = Math.min(Math.floor(t), rgb.length - 2);
    const f = t - at;
    const channel = (c: number) => Math.round(rgb[at][c] + (rgb[at + 1][c] - rgb[at][c]) * f);
    return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
  });
}

/** The colour level of a value on the scale: 0 for zero, 255 at or above the top. */
export const valueLevel = (value: number, max: number): number => Math.max(0, Math.min(255, Math.round((Math.min(value, max) / max) * 255)));

/** Canvas pixels per image pixel, so discs stay round on high-density screens. */
const CANVAS_SCALE = 2;

function SpotCanvas({ map, frame, palette, max, label }: { map: GeneMap; frame: VisiumSectionFrame; palette: string[]; max: number; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = ref.current?.getContext('2d');
    if (!context) return;
    const { geometry, values } = map;
    const start = geometry.sections.slice(0, frame.section - 1).reduce((sum, s) => sum + s.spots, 0);
    const section = geometry.sections[frame.section - 1];
    const radius = section.radius * CANVAS_SCALE;
    const unit = CANVAS_SCALE / POSITION_SCALE;
    const buckets: number[][] = Array.from({ length: 256 }, () => []);
    for (let k = start; k < start + section.spots; k++) buckets[valueLevel(values[k], max)].push(k);
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, frame.width * CANVAS_SCALE, frame.height * CANVAS_SCALE);
    // Lowest level first, so a higher value is drawn over its neighbours, as in the section images.
    buckets.forEach((spots, level) => {
      if (!spots.length) return;
      context.fillStyle = palette[level];
      context.beginPath();
      for (const k of spots) {
        const x = geometry.x[k] * unit;
        const y = geometry.y[k] * unit;
        context.moveTo(x + radius, y);
        context.arc(x, y, radius, 0, 2 * Math.PI);
      }
      context.fill();
    });
  }, [map, frame, palette, max]);
  return <canvas ref={ref} width={frame.width * CANVAS_SCALE} height={frame.height * CANVAS_SCALE} role="img" aria-label={label} />;
}

function Sections({ gene, index, geneFigure, notes, credit }: {
  gene: string;
  index: VisiumSectionIndex;
  geneFigure: (frame: VisiumSectionFrame) => ReactNode;
  notes: string[];
  credit: { text: string; license: string; licenseUrl: string };
}) {
  const colour = new Map(index.regions.colours.map((entry) => [entry.key, entry.colour]));
  return (
    <div className="visium-sections">
      <div className="visium-sections-legend">
        <span className="visium-sections-scale" aria-hidden="true"
          style={{ background: `linear-gradient(to right, ${index.scale.stops.join(', ')})` }} />
        <span className="visium-sections-ticks" aria-hidden="true"><span>{index.scale.min}</span><span>{index.scale.max}+</span></span>
        <p className="portal-note">
          {gene}: {index.value}, from {index.scale.min} to {index.scale.max}; higher values are {index.scale.above}. {index.order}
        </p>
      </div>
      <ol className="visium-sections-grid">
        {index.sections.map((frame) => {
          const regions = index.regions.images[frame.section - 1];
          const labels = index.regions.labels.filter((label) => label.section === frame.section);
          return (
            <li key={frame.section}>
              <span className="visium-sections-label">{frame.label}</span>
              <div className="visium-sections-pair">
                <figure className="visium-sections-map">
                  <img src={sectionImageUrl(regions)} width={frame.width} height={frame.height} loading="lazy" decoding="async"
                    alt={`Regional clusters in ${frame.label} of 9${labels.length ? `, labelled ${labels.map((label) => label.region).join(', ')}` : ''}.`} />
                  {labels.map((label) => (
                    <span key={label.region} aria-hidden="true"
                      className={`visium-sections-tag visium-sections-tag--${labelInk(colour.get(label.region) ?? '#FFFFFF')}`}
                      style={{ left: `${(100 * label.x) / frame.width}%`, top: `${(100 * label.y) / frame.height}%` }}>
                      {label.region}
                    </span>
                  ))}
                  <figcaption>Regions</figcaption>
                </figure>
                <figure className="visium-sections-map">
                  {geneFigure(frame)}
                  <figcaption>{gene}</figcaption>
                </figure>
              </div>
            </li>
          );
        })}
      </ol>
      <ul className="visium-sections-key" aria-label="Regional cluster colours">
        {index.regions.colours.map((entry) => (
          <li key={entry.key}>
            <span className="visium-sections-swatch" style={{ background: entry.colour }} aria-hidden="true" />
            {entry.key}{entry.name && entry.name !== entry.key ? <span className="visium-sections-name"> {entry.name}</span> : null}
          </li>
        ))}
      </ul>
      {notes.map((note) => <p key={note} className="portal-note">{note}</p>)}
      <p className="portal-note portal-credit">
        {credit.text} <a href={credit.licenseUrl} target="_blank" rel="noreferrer">{credit.license}</a>.
      </p>
    </div>
  );
}

const indexCredit = (index: VisiumSectionIndex) => ({ text: index.credit, license: index.license, licenseUrl: index.licenseUrl });

function CuratedSections({ gene, index, images }: { gene: string; index: VisiumSectionIndex; images: VisiumSectionIndex['genes'][number]['images'] }) {
  return (
    <Sections gene={gene} index={index} notes={index.notes} credit={indexCredit(index)} geneFigure={(frame) => (
      <img src={sectionImageUrl(images[frame.section - 1])} width={frame.width} height={frame.height} loading="lazy" decoding="async"
        alt={`${gene} in ${frame.label} of 9 (${frame.spots.toLocaleString('en-US')} spots), coloured by log-normalised expression.`} />
    )} />
  );
}

type MapState = { state: 'loading' } | { state: 'ready'; map: GeneMap } | { state: 'missing' } | { state: 'failed' };

function DrawnSections({ gene, index }: { gene: string; index: VisiumSectionIndex }) {
  const [map, setMap] = useState<MapState>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt is the retry trigger, not read inside.
  useEffect(() => {
    let live = true;
    setMap({ state: 'loading' });
    loadGeneMap(gene).then(
      (loaded) => { if (live) setMap(loaded ? { state: 'ready', map: loaded } : { state: 'missing' }); },
      () => { if (live) setMap({ state: 'failed' }); },
    );
    return () => { live = false; };
  }, [gene, attempt]);
  if (map.state === 'loading') return <p className="portal-note" role="status">Loading the {gene} spot map…</p>;
  if (map.state === 'missing') return <p className="portal-note">The Visium maps hold no {gene} spots.</p>;
  if (map.state === 'failed') {
    return (
      <p className="portal-note" role="alert">
        The {gene} spot map could not be loaded.{' '}
        <button type="button" className="visium-sections-retry" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
      </p>
    );
  }
  const palette = valuePalette(index.scale.stops);
  const withCounts = map.map.counts.index.length;
  const notes = [
    `Drawn in your browser from the authors' per-spot counts: ${withCounts.toLocaleString('en-US')} of ${map.map.geometry.x.length.toLocaleString('en-US')} spots have a ${gene} count. Each disc is one 55 µm spot, drawn to touch its neighbours; a spot with no count is light grey.`,
    ...index.notes.slice(1),
  ];
  return (
    <Sections gene={gene} index={index} notes={notes} credit={map.map.credit} geneFigure={(frame) => (
      <SpotCanvas map={map.map} frame={frame} palette={palette} max={index.scale.max}
        label={`${gene} in ${frame.label} of 9 (${frame.spots.toLocaleString('en-US')} spots), coloured by log-normalised expression.`} />
    )} />
  );
}

export function VisiumSectionsButton({ gene }: { gene: string }) {
  const [index, setIndex] = useState<VisiumSectionIndex | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    void sectionIndex().then((loaded) => { if (live) setIndex(loaded); });
    return () => { live = false; };
  }, []);
  const entry = index?.genes.find((candidate) => candidate.symbol === gene);
  if (!index) return null;
  const drawn = !entry && visiumMapsEnabled();
  if (!entry && !drawn) {
    return (
      <p className="portal-note visium-sections-note">
        Section images are precomputed for {index.genes.length} marker genes: {index.genes.map((candidate) => candidate.symbol).join(', ')}.
      </p>
    );
  }
  return (
    <>
      <button type="button" className="visium-sections-open" onClick={() => setOpen(true)} aria-haspopup="dialog">
        {gene} on all {index.sections.length} sections
      </button>
      {open && (
        <Modal title={`${gene} · HYPOMAP Visium sections`} onClose={() => setOpen(false)} width="min(1200px, 96vw)" height="auto">
          {entry ? <CuratedSections gene={gene} index={index} images={entry.images} /> : <DrawnSections gene={gene} index={index} />}
        </Modal>
      )}
    </>
  );
}
