import { useState } from 'react';
import { money } from './ui';

/**
 * Hand-drawn SVG charts. One hue per job, thin marks, light gridlines, and a tooltip on hover or
 * keyboard focus. Every chart has an accessible table of its figures, so nothing depends on colour.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthName = (month: string, long = false) => {
  const [y, m] = month.split('-').map(Number);
  return long ? new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : MONTHS[m - 1];
};

/** A round step for the axis: 1, 2 or 5 times a power of ten, giving about four gridlines. */
function niceMax(value: number) {
  if (value <= 0) return 1;
  const rough = value / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((f) => f * power).find((s) => s >= rough)!;
  return { step, max: Math.ceil(value / step) * step };
}
const short = (n: number) => (n >= 1000 ? `RM${(n / 1000).toFixed(n % 1000 ? 1 : 0)}k` : `RM${n}`);

export function TrendBars({ data, selected, onSelect }: { data: Array<{ month: string; invoiced: string; checks: number }>; selected: string; onSelect?: (month: string) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 560, H = 220, left = 48, bottom = 26, top = 14;
  const values = data.map((d) => Number(d.invoiced));
  const { step, max } = niceMax(Math.max(...values)) as { step: number; max: number };
  const band = (W - left) / data.length;
  const bar = Math.min(24, band * 0.5);
  const y = (v: number) => top + (H - top - bottom) * (1 - v / max);
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Invoiced per month, ${monthName(data[0].month, true)} to ${monthName(data[data.length - 1].month, true)}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={left} x2={W} y1={y(t)} y2={y(t)} className={t === 0 ? 'base' : 'grid'} />
            <text x={left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="tick">{short(t)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const v = values[i];
          const cx = left + band * i + band / 2;
          const h = H - bottom - y(v);
          const r = Math.min(4, h);
          const x0 = cx - bar / 2;
          const on = d.month === selected;
          return (
            <g key={d.month} className={`bar${on ? ' on' : ''}${hover === i ? ' hover' : ''}`} tabIndex={0} role="button"
              aria-label={`${monthName(d.month, true)}: ${money(d.invoiced)} invoiced, ${d.checks} ${d.checks === 1 ? 'check' : 'checks'}`}
              onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
              onClick={() => onSelect?.(d.month)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect?.(d.month); } }}>
              <rect x={left + band * i} y={top} width={band} height={H - top - bottom} className="hit" />
              {v > 0 && <path d={`M${x0},${H - bottom} V${H - bottom - h + r} Q${x0},${H - bottom - h} ${x0 + r},${H - bottom - h} H${x0 + bar - r} Q${x0 + bar},${H - bottom - h} ${x0 + bar},${H - bottom - h + r} V${H - bottom} Z`} />}
              <text x={cx} y={H - 8} textAnchor="middle" className={`tick${on ? ' strong' : ''}`}>{monthName(d.month)}</text>
              {on && v > 0 && <text x={cx} y={H - bottom - h - 7} textAnchor="middle" className="value">{short(Math.round(v))}</text>}
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div className="tip" style={{ left: `${((left + band * hover + band / 2) / W) * 100}%` }}>
          <b>{monthName(data[hover].month, true)}</b>{money(data[hover].invoiced)} invoiced<span>{data[hover].checks} {data[hover].checks === 1 ? 'check' : 'checks'}</span>
        </div>
      )}
      <table className="sr-only"><caption>Invoiced per month</caption><thead><tr><th>Month</th><th>Invoiced</th><th>Checks</th></tr></thead>
        <tbody>{data.map((d) => <tr key={d.month}><td>{monthName(d.month, true)}</td><td>{money(d.invoiced)}</td><td>{d.checks}</td></tr>)}</tbody></table>
    </figure>
  );
}

export interface Slice { key: string; label: string; amount: string; color: string }

/** Part-to-whole ring with a 2 px gap between parts; the legend beside it carries names, amounts and shares. */
export function Donut({ slices, centre }: { slices: Slice[]; centre: { label: string; value: string } }) {
  const [hover, setHover] = useState<string | null>(null);
  const total = slices.reduce((s, x) => s + Number(x.amount), 0);
  const R = 70, r = 48, C = 90;
  let angle = -Math.PI / 2;
  const gap = total > 0 && slices.filter((s) => Number(s.amount) > 0).length > 1 ? 2 / R : 0;
  const arcs = slices.map((s) => {
    const share = total ? Number(s.amount) / total : 0;
    const start = angle, end = angle + share * Math.PI * 2;
    angle = end;
    if (share <= 0) return { s, d: '', share };
    if (share >= 0.9999) return { s, share, d: `M${C - R},${C} a${R},${R} 0 1,0 ${2 * R},0 a${R},${R} 0 1,0 ${-2 * R},0 M${C - r},${C} a${r},${r} 0 1,1 ${2 * r},0 a${r},${r} 0 1,1 ${-2 * r},0` };
    const a0 = start + gap / 2, a1 = end - gap / 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (rad: number, a: number) => `${C + rad * Math.cos(a)},${C + rad * Math.sin(a)}`;
    return { s, share, d: `M${p(R, a0)} A${R},${R} 0 ${large},1 ${p(R, a1)} L${p(r, a1)} A${r},${r} 0 ${large},0 ${p(r, a0)} Z` };
  });
  const pct = (share: number) => `${Math.round(share * 100)}%`;
  return (
    <div className="donut">
      <svg viewBox="0 0 180 180" role="img" aria-label={`${centre.label} ${centre.value}: ${slices.map((s) => `${s.label} ${money(s.amount)}`).join(', ')}`}>
        {total === 0 && <circle cx={C} cy={C} r={(R + r) / 2} className="empty-ring" strokeWidth={R - r} />}
        {arcs.map(({ s, d }) => d && <path key={s.key} d={d} fill={s.color} fillRule="evenodd" className={hover && hover !== s.key ? 'dim' : ''}
          onMouseEnter={() => setHover(s.key)} onMouseLeave={() => setHover(null)} />)}
        <text x={C} y={C - 6} textAnchor="middle" className="c-label">{centre.label}</text>
        <text x={C} y={C + 16} textAnchor="middle" className="c-value">{centre.value}</text>
      </svg>
      <ul className="legend">
        {arcs.map(({ s, share }) => (
          <li key={s.key} className={hover === s.key ? 'on' : ''} onMouseEnter={() => setHover(s.key)} onMouseLeave={() => setHover(null)}>
            <i style={{ background: s.color }} /><span>{s.label}</span><b>{money(s.amount)}</b><small>{total ? pct(share) : '—'}</small>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Series colours, in fixed order, validated together (dataviz validator, all pairs). */
export const SERIES = ['#3E48C2', '#00A88A', '#E0732B', '#A33D8F'];

export interface Series { name: string; points: Array<{ month: string; value: number }> }

/** Unit price per month, one line per series, named at the line ends; a crosshair shows every series for a month. */
export function PriceLines({ months, series, unit }: { months: string[]; series: Series[]; unit: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 600, H = 250, left = 52, right = 104, bottom = 26, top = 14;
  const values = series.flatMap((s) => s.points.map((p) => p.value));
  const lo = Math.min(...values), hi = Math.max(...values);
  // Round steps (1, 2 or 5 times a power of ten) around the data, about four gridlines.
  const span = Math.max(hi - lo, hi * 0.08, 1);
  const raw = span / 3;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((f) => f * power).find((v) => v >= raw)!;
  const min = Math.max(0, Math.floor(lo / step) * step - step), max = Math.ceil(hi / step) * step + step;
  const x = (i: number) => left + (months.length === 1 ? (W - left - right) / 2 : (i * (W - left - right)) / (months.length - 1));
  const y = (v: number) => top + (H - top - bottom) * (1 - (v - min) / (max - min));
  const at = (s: Series, m: string) => s.points.find((p) => p.month === m)?.value;
  // End labels, nudged apart so they never overlap.
  const ends = series.map((s, i) => { const last = s.points[s.points.length - 1]; return { i, y: y(last.value), value: last.value }; }).sort((a, b) => a.y - b.y);
  ends.forEach((e, k) => { if (k > 0 && e.y - ends[k - 1].y < 16) e.y = ends[k - 1].y + 16; });
  return (
    <figure className="chart lines">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Approved unit price per ${unit} by month: ${series.map((s) => s.name).join(', ')}`}
        onMouseLeave={() => setHover(null)}>
        {Array.from({ length: Math.round((max - min) / step) + 1 }, (_, k) => min + k * step).map((t) => (
          <g key={t}><line x1={left} x2={W - right + 8} y1={y(t)} y2={y(t)} className={t === min ? 'base' : 'grid'} />
            <text x={left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="tick">RM{Number.isInteger(t) ? t : t.toFixed(1)}</text></g>
        ))}
        {months.map((m, i) => <text key={m} x={x(i)} y={H - 8} textAnchor="middle" className={`tick${hover === i ? ' strong' : ''}`}>{monthName(m)}</text>)}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={top} y2={H - bottom} className="cross" />}
        {series.map((s, si) => {
          const pts = months.map((m, i) => ({ i, v: at(s, m) })).filter((p) => p.v !== undefined) as Array<{ i: number; v: number }>;
          return (
            <g key={s.name} style={{ color: SERIES[si] }}>
              <path d={pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.i)},${y(p.v)}`).join(' ')} className="line" />
              {pts.map((p) => <circle key={p.i} cx={x(p.i)} cy={y(p.v)} r={hover === p.i ? 5.5 : 4} className="dot" />)}
            </g>
          );
        })}
        {ends.map((e) => <text key={e.i} x={W - right + 14} y={e.y} dy="0.32em" className="end">{series[e.i].name}</text>)}
        {months.map((m, i) => <rect key={m} x={x(i) - (W - left - right) / Math.max(1, months.length - 1) / 2} y={top} width={(W - left - right) / Math.max(1, months.length - 1)} height={H - top - bottom}
          className="hit" onMouseEnter={() => setHover(i)} />)}
      </svg>
      {hover !== null && (
        <div className="tip" style={{ left: `${(x(hover) / W) * 100}%` }}>
          <b>{monthName(months[hover], true)}</b>
          {series.map((s, si) => { const v = at(s, months[hover]); return v === undefined ? null : <span key={s.name} className="row"><i style={{ background: SERIES[si] }} />{s.name} {money(v.toFixed(2))}</span>; })}
        </div>
      )}
      {series.length > 1 && <ul className="key">{series.map((s, si) => <li key={s.name}><i style={{ background: SERIES[si] }} />{s.name}</li>)}</ul>}
      <table className="sr-only"><caption>Approved unit price per {unit}</caption><thead><tr><th>Month</th>{series.map((s) => <th key={s.name}>{s.name}</th>)}</tr></thead>
        <tbody>{months.map((m) => <tr key={m}><td>{monthName(m, true)}</td>{series.map((s) => { const v = at(s, m); return <td key={s.name}>{v === undefined ? '—' : money(v.toFixed(2))}</td>; })}</tr>)}</tbody></table>
    </figure>
  );
}
