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
