import { delta, num, pct } from '../format';

export function Delta({ cur, prev, invert = false }) {
  const d = delta(cur, prev);
  if (d === null) return null;
  const up = d >= 0;
  const good = invert ? !up : up;
  // Tăng hơn 10 lần thì hiện "1.338×" cho dễ đọc hơn "133773%"
  const big = Math.abs(d) >= 10;
  return (
    <span className={`delta ${good ? 'good' : 'bad'}`} title={`So với 28 ngày trước đó: ${up ? '+' : '−'}${pct(Math.abs(d))}`}>
      {up ? '▲' : '▼'} {big ? `${num(Math.abs(d))}×` : pct(Math.abs(d))}
    </span>
  );
}

export function Kpi({ label, value, sub, children }) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      <div className="kpi-sub">
        {children}
        {sub && <span>{sub}</span>}
      </div>
    </div>
  );
}

export function Avatar({ src, title, size = 40 }) {
  if (!src) return <div className="avatar ph" style={{ width: size, height: size }}>{(title || '?')[0]}</div>;
  return <img className="avatar" src={src} alt="" width={size} height={size} referrerPolicy="no-referrer" />;
}

const STATUS = {
  ready: ['Sẵn sàng', 'st-ready'],
  queued: ['Đang chờ', 'st-queued'],
  uploading: ['Đang upload', 'st-uploading'],
  done: ['Đã lên kênh', 'st-done'],
  error: ['Lỗi', 'st-error'],
  invalid: ['Cần sửa', 'st-invalid'],
  'on-channel': ['Đã có trên kênh', 'st-done'],
  maybe: ['Có thể đã đăng?', 'st-queued'],
  waiting: ['Chờ dựng video', '']
};

export function StatusBadge({ status }) {
  const [label, cls] = STATUS[status] || [status, ''];
  return <span className={`badge ${cls}`}>{label}</span>;
}

export function Banner({ kind = 'info', children }) {
  return <div className={`banner ${kind}`}>{children}</div>;
}
