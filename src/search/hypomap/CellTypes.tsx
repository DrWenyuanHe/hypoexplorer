import { type CellType, EXPRESSION_UNIT, type ReadyAtlas, WHOLE } from './atlas';

const count = new Intl.NumberFormat('en-US');
const percent = (n: number | null) => (n === null ? '—' : `${n.toFixed(2)}%`);
const decimal = (n: number | null) => (n === null ? '—' : n.toFixed(2));

/** Most-detected first; a type with no measured cells sinks to the end; ties keep HypoMap's cluster order. */
export function rankCellTypes(types: readonly CellType[]): CellType[] {
  return types
    .map((type, order) => ({ type, order }))
    .sort((a, b) => (b.type.pooled.detection ?? -1) - (a.type.pooled.detection ?? -1) || a.order - b.order)
    .map(({ type }) => type);
}

/** The ranked list: one row per cell type, cells pooled over the contributing datasets. */
function RankedTable({ types, symbol }: { types: readonly CellType[]; symbol: string }) {
  return (
    <div className="hm-types-scroll">
      <table className="hm-types">
        <caption className="hm-sr-only">{symbol} detection by HypoMap cell type, most detected first</caption>
        <thead>
          <tr>
            <th scope="col">Cell type</th>
            <th scope="col" className="hm-class">Class</th>
            <th scope="col">% detected</th>
            <th scope="col" className="hm-num">Detected cells</th>
            <th scope="col" className="hm-num">Mean when detected<small className="hm-unit">{EXPRESSION_UNIT}</small></th>
          </tr>
        </thead>
        <tbody>
          {types.map(type => {
            const { pooled } = type;
            return (
              <tr key={type.label}>
                <th scope="row">{type.name}<span className="hm-cluster hm-mono">{type.cluster}</span></th>
                <td className="hm-class">{type.cellClass ?? '—'}</td>
                <td>
                  <span className="hm-bar-cell">
                    <span className="hm-bar" aria-hidden="true"><i style={{ width: `${pooled.detection ?? 0}%` }} /></span>
                    <span className="hm-mono">{percent(pooled.detection)}</span>
                  </span>
                </td>
                <td className="hm-num hm-mono">
                  {pooled.positive === null ? '—' : count.format(pooled.positive)}
                  <span className="hm-of">of {count.format(pooled.eligible)}</span>
                </td>
                <td className="hm-num hm-mono">{decimal(pooled.mean)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const LEFT = 118;
const TOP = 96;
const COLUMN = 22;
const ROW = 18;
const MAX_RADIUS = 8;
/** Room on the right for the last column's label, which leans right as it rises. */
const RIGHT = 72;
/** Dot area, not radius, is proportional to % detected, so a dot twice the area means twice the share. */
const radius = (detection: number) => Math.max(1.5, MAX_RADIUS * Math.sqrt(detection / 100));
const ZERO = '#b8b2aa';

/**
 * Cell types (rows, in the ranked order) against contributing datasets (columns, in
 * export order). Each dot is one study's cells of that type: area is % detected and
 * colour is the study's colour from By dataset. A ring is a type the study holds with
 * no detected cell; a blank is a type the study holds no cells of.
 */
function DotMatrix({ types, data, colors }: { types: readonly CellType[]; data: ReadyAtlas; colors: readonly string[] }) {
  const width = LEFT + data.datasets.length * COLUMN + RIGHT;
  const height = TOP + types.length * ROW + 6;
  const x = (i: number) => LEFT + i * COLUMN + COLUMN / 2;
  const y = (row: number) => TOP + row * ROW + ROW / 2;
  return (
    <div className="hm-matrix-scroll">
      <svg className="hm-matrix" viewBox={`0 0 ${width} ${height}`} role="img"
        aria-label={`${data.gene.symbol} % detected by cell type and contributing dataset; dot area is the percentage. Download the CSV for the values.`}>
        {data.datasets.map((study, i) => (
          <g key={study.id}>
            <circle cx={x(i)} cy={TOP - 6} r="3" fill={colors[i]} />
            <text className="hm-matrix-column" transform={`translate(${x(i) + 3} ${TOP - 13}) rotate(-55)`}>{study.label}</text>
          </g>
        ))}
        {types.map((type, row) => (
          <g key={type.label}>
            <line x1={LEFT - 4} x2={width - RIGHT + 4} y1={y(row)} y2={y(row)} className="hm-matrix-rule" />
            <text className="hm-matrix-row" x={LEFT - 8} y={y(row) + 3.5} textAnchor="end">{type.name}</text>
            {type.byDataset.map((cell, i) => {
              if (cell.eligible === 0 || cell.detection === null) return null;
              const title = `${cell.label} · ${type.name}: ${percent(cell.detection)} detected (${count.format(cell.positive ?? 0)} of ${count.format(cell.eligible)} cells)`;
              return cell.detection === 0
                ? <circle key={cell.id} cx={x(i)} cy={y(row)} r="2.5" fill="none" stroke={ZERO}><title>{title}</title></circle>
                : <circle key={cell.id} cx={x(i)} cy={y(row)} r={radius(cell.detection)} fill={colors[i]} fillOpacity="0.85"><title>{title}</title></circle>;
            })}
          </g>
        ))}
      </svg>
    </div>
  );
}

function MatrixLegend() {
  const references = [10, 50, 100];
  return (
    <div className="hm-matrix-legend">
      <span>Dot area = % detected</span>
      {references.map(n => (
        <span key={n} className="hm-legend-item">
          <svg width={MAX_RADIUS * 2 + 2} height={MAX_RADIUS * 2 + 2} aria-hidden="true">
            <circle cx={MAX_RADIUS + 1} cy={MAX_RADIUS + 1} r={radius(n)} fill="#7d7a74" />
          </svg>
          <span className="hm-mono">{n}%</span>
        </span>
      ))}
      <span className="hm-legend-item">
        <svg width="8" height="8" aria-hidden="true"><circle cx="4" cy="4" r="2.5" fill="none" stroke={ZERO} /></svg>
        cells, none detected
      </span>
      <span>Blank = study has no cells of this type</span>
    </div>
  );
}

/** The By cell type view: HypoMap's C25 cell types across the whole hypothalamus. */
export function CellTypes({ data, colors }: { data: ReadyAtlas; colors: readonly string[] }) {
  const ranked = rankCellTypes(data.cellTypes);
  return (
    <>
      <p className="portal-note">
        {WHOLE}, cells pooled across the {data.datasets.length} contributing datasets. Cell types are HypoMap's C25
        clusters and class is their C7 parent. Most detected first.
      </p>
      <section className="hm-card">
        <h5>Detection by cell type</h5>
        <RankedTable types={ranked} symbol={data.gene.symbol} />
      </section>
      <section className="hm-card hm-matrix-card">
        <h5>Cell type × dataset</h5>
        <small>Each dot is one study's cells of that type. Hover a dot for its counts.</small>
        <DotMatrix types={ranked} data={data} colors={colors} />
        <MatrixLegend />
      </section>
    </>
  );
}
