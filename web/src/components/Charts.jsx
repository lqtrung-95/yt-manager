import { useEffect, useMemo, useRef, useState } from 'react';

// Đo chiều rộng thật để chữ trục luôn đúng cỡ (không bị phóng to/thu nhỏ theo viewBox)
function useWidth(fallback = 720) {
  const ref = useRef(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}
import { shortDate } from '../format';

// Chỉ hiện nhãn trục ngang cách đều, không để nhãn thường đè lên nhãn ngày cuối
function showTick(i, n, width) {
  const step = Math.max(1, Math.ceil(n / Math.max(3, Math.floor(width / 90))));
  if (i === n - 1) return true;
  return i % step === 0 && n - 1 - i >= step * 0.7;
}

// Vạch trục dọc là số nguyên đẹp (tránh "1, 1, 0" khi giá trị nhỏ)
function yTicks(max) {
  if (max <= 2) return [0, max];
  if (max <= 4) return [0, max / 2, max].filter((t) => Number.isInteger(t)).length === 3 ? [0, max / 2, max] : [0, max];
  return [0, max / 2, max];
}

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return step * p;
}

export function Sparkline({ values, width = 120, height = 32 }) {
  if (!values || values.length < 2) return <div className="spark-empty" style={{ width, height }} />;
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * width, height - 2 - (v / max) * (height - 4)]);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
  return (
    <svg width={width} height={height} className="spark" aria-hidden="true">
      <path d={`${d}L${width},${height}L0,${height}Z`} className="spark-area" />
      <path d={d} className="spark-line" />
    </svg>
  );
}

// Biểu đồ đường theo ngày, có đường dóng + tooltip khi rê chuột
export function LineChart({ data, valueKey, label, format = (v) => v, height = 220 }) {
  const ref = useRef(null);
  const [box, W] = useWidth();
  const [hover, setHover] = useState(null);
  const H = height;
  const pad = { l: 48, r: 12, t: 12, b: 28 };
  const values = data.map((d) => Number(d[valueKey]) || 0);
  const max = niceMax(Math.max(...values, 0));
  const x = (i) => pad.l + (data.length <= 1 ? 0 : (i / (data.length - 1)) * (W - pad.l - pad.r));
  const y = (v) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
  const path = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const ticks = yTicks(max);

  function onMove(e) {
    const rect = ref.current.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const i = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (data.length - 1));
    setHover(Math.max(0, Math.min(data.length - 1, i)));
  }

  if (!data.length) return <div className="empty">Chưa có số liệu</div>;
  return (
    <div className="chart" ref={box} onMouseLeave={() => setHover(null)}>
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} onMouseMove={onMove} role="img" aria-label={label}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="grid" />
            <text x={pad.l - 8} y={y(t) + 4} className="axis" textAnchor="end">
              {format(t)}
            </text>
          </g>
        ))}
        {data.map((d, i) =>
          showTick(i, data.length, W) ? (
            <text key={d.day} x={x(i)} y={H - 8} className="axis" textAnchor={i === data.length - 1 ? 'end' : i === 0 ? 'start' : 'middle'}>
              {shortDate(d.day)}
            </text>
          ) : null
        )}
        <path d={`${path}L${x(values.length - 1)},${y(0)}L${x(0)},${y(0)}Z`} className="area" />
        <path d={path} className="line" />
        {hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} className="crosshair" />
            <circle cx={x(hover)} cy={y(values[hover])} r={4.5} className="dot" />
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className="tooltip" style={{ left: `${(x(hover) / W) * 100}%` }}>
          <div className="tooltip-date">{shortDate(data[hover].day)}</div>
          <div>
            {label}: <b>{format(values[hover])}</b>
          </div>
        </div>
      )}
    </div>
  );
}

// Cột sub tăng / giảm theo ngày (một hệ quy chiếu, gốc 0 ở giữa)
export function NetBars({ data, height = 160 }) {
  const [box, W] = useWidth();
  const [hover, setHover] = useState(null);
  const H = height;
  const pad = { l: 48, r: 12, t: 10, b: 24 };
  const rows = useMemo(() => data.map((d) => ({ day: d.day, g: d.subsGained || 0, l: d.subsLost || 0, net: (d.subsGained || 0) - (d.subsLost || 0) })), [data]);
  const maxAbs = niceMax(Math.max(1, ...rows.map((r) => Math.abs(r.net))));
  const hasNeg = rows.some((r) => r.net < 0);
  const lo = hasNeg ? -maxAbs : 0;
  const y = (v) => pad.t + ((maxAbs - v) / (maxAbs - lo)) * (H - pad.t - pad.b);
  const bw = (W - pad.l - pad.r) / Math.max(rows.length, 1);
  if (!rows.length) return <div className="empty">Chưa có số liệu</div>;
  return (
    <div className="chart" ref={box} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Người đăng ký thực tăng theo ngày">
        {[lo, 0, maxAbs].filter((v, i, a) => a.indexOf(v) === i).map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className={t === 0 ? 'baseline' : 'grid'} />
            <text x={pad.l - 8} y={y(t) + 4} className="axis" textAnchor="end">
              {t > 0 ? '+' + t : t}
            </text>
          </g>
        ))}
        {rows.map((r, i) => {
          const x0 = pad.l + i * bw + 1;
          const top = Math.min(y(r.net), y(0));
          const h = Math.max(1, Math.abs(y(r.net) - y(0)));
          return (
            <g key={r.day} onMouseEnter={() => setHover(i)}>
              <rect x={pad.l + i * bw} y={pad.t} width={bw} height={H - pad.t - pad.b} fill="transparent" />
              <rect x={x0} y={top} width={Math.max(1, bw - 2)} height={h} rx={2} className={r.net < 0 ? 'bar neg' : 'bar'} opacity={hover === null || hover === i ? 1 : 0.55} />
            </g>
          );
        })}
        {rows.map((r, i) =>
          showTick(i, rows.length, W) ? (
            <text key={r.day} x={pad.l + i * bw + bw / 2} y={H - 6} className="axis" textAnchor={i === rows.length - 1 ? 'end' : 'middle'}>
              {shortDate(r.day)}
            </text>
          ) : null
        )}
      </svg>
      {hover !== null && (
        <div className="tooltip" style={{ left: `${((pad.l + hover * bw + bw / 2) / W) * 100}%` }}>
          <div className="tooltip-date">{shortDate(rows[hover].day)}</div>
          <div>
            Tăng <b>+{rows[hover].g}</b> · Mất <b>−{rows[hover].l}</b>
          </div>
          <div>
            Thực tăng <b>{rows[hover].net >= 0 ? '+' : ''}{rows[hover].net}</b>
          </div>
        </div>
      )}
    </div>
  );
}
