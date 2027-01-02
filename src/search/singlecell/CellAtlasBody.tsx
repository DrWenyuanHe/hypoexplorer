import { type ReactNode, useMemo, useState } from 'react';
import { ExportButton } from '../../common/ExportButton';
import { HelpTip } from '../../common/HelpTip';
import { SwapLabel } from '../../common/SwapLabel';
import { useExportAction } from '../../utils/exportAction';
import { cellGroupTable, downloadAtlasTable } from './atlasTable';
import {
  CELL_EXPRESSION_UNIT, type CellAtlasReady, type CellGroup, type CellWords, formatCellMean, formatDetection,
  type RankField, rankCellGroups, TABLE_ROWS, unitGroupMetrics,
} from './model';
import './cells.css';

/**
 * One atlas level as the panel shows it: the groups ranked by % detected (or mean over
 * all cells), a group × unit dot matrix over the same rows, and the CSV of both. Shared
 * by the mouse, human and macaque panels; each passes only its words, its per-group
 * action and the unit size under which a dot is flagged.
 */

const count = new Intl.NumberFormat('en-US');
const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

export interface CellAtlasBodyProps {
  ready: CellAtlasReady;
  /** The page's symbol: the CSV names it beside the stored gene when a rename or alias answered. */
  symbol?: string;
  /** Whose numbers these are, when the gene is stored under another name: always visible. */
  stored?: ReactNode;
  /** What the groups and units are, and how to read the values: paragraphs behind the table's (?). */
  help?: ReactNode;
  /** A last column per group (the macaque "Open e9 in the explorer" link). */
  action?: (group: CellGroup) => ReactNode;
  /** A unit with fewer cells of a group than this draws a dashed dot. */
  minUnitCells?: number;
  /** Offer the CSV button (a view with its own download turns it off). */
  download?: boolean;
}

function Bar({ value }: { value: number | null }) {
  return (
    <span className="sc-bar-cell">
      <span className="sc-bar" aria-hidden="true"><i style={{ width: `${value ?? 0}%` }} /></span>
      <span className="sc-mono">{formatDetection(value)}</span>
    </span>
  );
}

function RankedTable({ ready, rows, field, action }: {
  ready: CellAtlasReady;
  rows: readonly CellGroup[];
  field: RankField;
  action?: (group: CellGroup) => ReactNode;
}) {
  const { words } = ready;
  const unitGroups = [...new Set(ready.units.flatMap(unit => (unit.group === null ? [] : [unit.group])))];
  const order = field === 'detection' ? 'most detected first' : `highest mean over all ${words.cells} first`;
  return (
    <div className="sc-types-scroll">
      <table className="sc-types">
        <caption className="sc-sr-only">{ready.gene.symbol} detection by {ready.source.name} {words.group}, {order}</caption>
        <thead>
          <tr>
            <th scope="col">{cap(words.group)}</th>
            <th scope="col" className="sc-class">{cap(words.parent)}</th>
            <th scope="col">% detected</th>
            <th scope="col" className="sc-num">Detected {words.cells}</th>
            {unitGroups.map(name => <th key={name} scope="col" className="sc-num">% detected, {name}</th>)}
            <th scope="col" className="sc-num">Mean when detected<small className="sc-unit">{CELL_EXPRESSION_UNIT}</small></th>
            <th scope="col" className="sc-num">Mean over all {words.cells}<small className="sc-unit">{CELL_EXPRESSION_UNIT}</small></th>
            {action && <th scope="col"><span className="sc-sr-only">Open</span></th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(group => {
            const { pooled } = group;
            const byGroup = unitGroupMetrics(ready, group);
            return (
              <tr key={group.key}>
                <th scope="row">
                  {group.name}<span className="sc-cluster sc-mono">{group.code}</span>
                  {group.detail && <span className="sc-detail">{group.detail}</span>}
                  {group.note && <span className="sc-note">{group.note}</span>}
                </th>
                <td className="sc-class">{group.parent ?? '—'}</td>
                <td><Bar value={pooled.detection} /></td>
                <td className="sc-num sc-mono">
                  {pooled.positive === null || pooled.eligible === 0 ? '—' : (
                    <>{count.format(pooled.positive)} <span className="sc-of">of {count.format(pooled.eligible)}</span></>
                  )}
                </td>
                {byGroup.map(({ group: name, metrics }) => (
                  <td key={name} className="sc-num sc-mono"
                    title={metrics.positive === null || metrics.eligible === 0 ? undefined
                      : `${name}: ${count.format(metrics.positive)} of ${count.format(metrics.eligible)} ${words.cells} detected`}>
                    {formatDetection(metrics.detection)}
                    {metrics.positive !== null && metrics.eligible > 0 && (
                      <span className="sc-of sc-count"> {count.format(metrics.positive)}/{count.format(metrics.eligible)}</span>
                    )}
                  </td>
                ))}
                <td className="sc-num sc-mono">{formatCellMean(pooled.mean)}</td>
                <td className="sc-num sc-mono">{formatCellMean(pooled.meanAll)}</td>
                {action && <td className="sc-action">{action(group)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const TOP = 96;
const COLUMN = 22;
const ROW = 18;
const MAX_RADIUS = 8;
/** Room on the right for the last column's label, which leans right as it rises. */
const RIGHT = 72;
/** A row label longer than this is cut, with the whole name in its tooltip. */
const LABEL_CHARS = 40;
/** Dot area, not radius, is proportional to % detected, so a dot twice the area means twice the share. */
const radius = (detection: number) => MAX_RADIUS * Math.sqrt(detection / 100);
const ZERO = '#b8b2aa';
const cut = (name: string) => (name.length > LABEL_CHARS ? `${name.slice(0, LABEL_CHARS - 1)}…` : name);

/**
 * Groups (rows, in the ranked order) against units (columns, in the atlas's order).
 * Each dot is one unit's cells of that group: area is % detected and colour is the
 * unit's. A ring is a group the unit holds with no detected cell; a blank is a group
 * the unit holds no cells of (or a unit without the feature); a dashed outline is a
 * unit with fewer than `minUnitCells` cells of the group.
 */
function DotMatrix({ ready, rows, minUnitCells }: { ready: CellAtlasReady; rows: readonly CellGroup[]; minUnitCells?: number }) {
  const { words, units } = ready;
  const longest = Math.max(0, ...rows.map(group => cut(group.name).length));
  const left = Math.round(Math.min(260, Math.max(118, 14 + 5.6 * longest)));
  const width = left + units.length * COLUMN + RIGHT;
  const height = TOP + rows.length * ROW + 6;
  const x = (i: number) => left + i * COLUMN + COLUMN / 2;
  const y = (row: number) => TOP + row * ROW + ROW / 2;
  return (
    <div className="sc-matrix-scroll">
      <svg className="sc-matrix" viewBox={`0 0 ${width} ${height}`} role="img"
        aria-label={`${ready.gene.symbol} % detected by ${words.group} and contributing ${words.unit}; dot area is the percentage. Download the CSV for the values.`}>
        {units.map((unit, i) => (
          <g key={unit.id}>
            <circle cx={x(i)} cy={TOP - 6} r="3" fill={unit.color} />
            <text className="sc-matrix-column" transform={`translate(${x(i) + 3} ${TOP - 13}) rotate(-55)`}>{unit.label}</text>
          </g>
        ))}
        {rows.map((group, row) => (
          <g key={group.key}>
            <line x1={left - 4} x2={width - RIGHT + 4} y1={y(row)} y2={y(row)} className="sc-matrix-rule" />
            <text className="sc-matrix-row" x={left - 8} y={y(row) + 3.5} textAnchor="end">
              {cut(group.name)}
              {group.name.length > LABEL_CHARS && <title>{group.name}</title>}
            </text>
            {group.byUnit.map((cell, i) => {
              const unit = units[i];
              if (!unit || cell.eligible === 0 || cell.detection === null || cell.positive === null) return null;
              const few = minUnitCells !== undefined && cell.eligible < minUnitCells;
              const title = `${unit.label} · ${group.name}: ${formatDetection(cell.detection)} detected (${count.format(cell.positive)} of ${count.format(cell.eligible)} ${words.cells})`
                + (few ? ` · fewer than ${minUnitCells} ${words.cells}` : '');
              const dash = few ? '2 1.5' : undefined;
              if (cell.detection === 0) {
                return <circle key={unit.id} cx={x(i)} cy={y(row)} r="2.5" fill="none" stroke={ZERO} strokeDasharray={dash}
                  pointerEvents="all" data-few={few || undefined}><title>{title}</title></circle>;
              }
              // An invisible stroke keeps the tooltip reachable even for a subpixel dot.
              // The macaque DE marker uses its own visible dashed outline.
              const r = radius(cell.detection);
              return <circle key={unit.id} cx={x(i)} cy={y(row)} r={r} fill={unit.color} fillOpacity={few ? 0.3 : 0.85}
                stroke={few ? unit.color : 'transparent'} strokeWidth={few ? undefined : 2 * (MAX_RADIUS - r)}
                pointerEvents="all" strokeDasharray={dash} data-few={few || undefined}><title>{title}</title></circle>;
            })}
          </g>
        ))}
      </svg>
    </div>
  );
}

function MatrixLegend({ words, minUnitCells }: { words: CellWords; minUnitCells?: number }) {
  return (
    <div className="sc-matrix-legend">
      <span>Dot area = % detected</span>
      {[10, 50, 100].map(n => (
        <span key={n} className="sc-legend-item">
          <svg width={MAX_RADIUS * 2 + 2} height={MAX_RADIUS * 2 + 2} aria-hidden="true">
            <circle cx={MAX_RADIUS + 1} cy={MAX_RADIUS + 1} r={radius(n)} fill="#7d7a74" />
          </svg>
          <span className="sc-mono">{n}%</span>
        </span>
      ))}
      <span className="sc-legend-item">
        <svg width="8" height="8" aria-hidden="true"><circle cx="4" cy="4" r="2.5" fill="none" stroke={ZERO} /></svg>
        {words.cells}, none detected
      </span>
      {minUnitCells !== undefined && (
        <span className="sc-legend-item">
          <svg width="12" height="12" aria-hidden="true"><circle cx="6" cy="6" r="4.5" fill="#7d7a74" fillOpacity="0.3" stroke="#7d7a74" strokeDasharray="2 1.5" /></svg>
          fewer than {minUnitCells} {words.cells}
        </span>
      )}
      <span>Blank = no eligible {words.cells} or no measurement in this {words.unit}</span>
    </div>
  );
}

export function CellAtlasBody({ ready: initial, symbol, stored, help, action, minUnitCells, download = true }: CellAtlasBodyProps) {
  const [field, setField] = useState<RankField>('detection');
  const [level, setLevel] = useState(initial.level);
  const [all, setAll] = useState(false);
  const exportAction = useExportAction();
  const levels = initial.levels ?? [];
  // Another level is built once per choice, from the same loaded gene.
  const ready = useMemo(
    () => (level === initial.level ? initial : initial.levels?.find(entry => entry.id === level)?.at() ?? initial),
    [initial, level],
  );
  const ranked = useMemo(() => rankCellGroups(ready.groups, field), [ready, field]);
  const rows = all ? ranked : ranked.slice(0, TABLE_ROWS);
  const { words } = ready;
  return (
    <div className="sc-body">
      {stored && <p className="portal-note">{stored}</p>}
      <div className="sc-controls">
        <fieldset className="sc-choice">
          <legend className="sc-choice-label">Rank by</legend>
          <button type="button" className="portal-secondary" aria-pressed={field === 'detection'} onClick={() => setField('detection')}>% detected</button>
          <button type="button" className="portal-secondary" aria-pressed={field === 'meanAll'} onClick={() => setField('meanAll')}>
            Mean over all {words.cells}
          </button>
        </fieldset>
        {levels.length >= 2 && (
          <fieldset className="sc-choice">
            <legend className="sc-choice-label">Level</legend>
            {levels.map(entry => (
              <button key={entry.id} type="button" className="portal-secondary" aria-pressed={level === entry.id} onClick={() => setLevel(entry.id)}>
                {entry.label}
              </button>
            ))}
          </fieldset>
        )}
        {download && (
          <ExportButton className="portal-secondary sc-download" busy={exportAction.busy} done={exportAction.done} busyLabel="Preparing…"
            title={`Every ${words.group}, pooled and per ${words.unit}: ${words.cells}, % detected and both means`}
            onClick={() => exportAction.run(() => downloadAtlasTable(cellGroupTable(ready, {}, symbol)))}>
            Download CSV
          </ExportButton>
        )}
      </div>
      <section className="sc-card">
        <div className="sc-card-head">
          <h5>Detection by {words.group}</h5>
          {help && <HelpTip label={`About detection by ${words.group}`} width={340}>{help}</HelpTip>}
        </div>
        <RankedTable ready={ready} rows={rows} field={field} action={action} />
        {ranked.length > TABLE_ROWS && (
          <button type="button" className="search-more" aria-expanded={all} onClick={() => setAll(value => !value)}>
            <SwapLabel on={all} onLabel={`Show top ${TABLE_ROWS}`} offLabel={`Show all ${ranked.length} ${words.group}s`} />
          </button>
        )}
      </section>
      <section className="sc-card sc-matrix-card">
        <h5>{cap(words.group)} × {words.unit}</h5>
        <small>Each dot is one {words.unit}'s {words.cells} of that {words.group}. Hover a dot for its counts.</small>
        <DotMatrix ready={ready} rows={rows} minUnitCells={minUnitCells} />
        <MatrixLegend words={words} minUnitCells={minUnitCells} />
      </section>
    </div>
  );
}
