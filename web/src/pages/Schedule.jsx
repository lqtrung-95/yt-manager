import { useEffect, useState } from 'react';
import { ago, dateTime } from '../format';
import { Avatar, Banner } from '../components/ui';
import { api } from '../api';

const ICON = { late: '⏰', upload: '⬆️', render: '🎬', due: '📅', auto: '✅', pin: '📌', stuck: '🔒', unlinked: '⚠️', broken: '🔴', related: '🔗' };
const KIND = {
  published: 'Đã đăng',
  scheduled: 'Đã hẹn trên YouTube',
  plan: 'Kế hoạch (upload.json)',
  'plan-waiting': 'Kế hoạch - chưa dựng video',
  uploaded: 'Đã upload (chờ YouTube)',
  stuck: 'Qua giờ hẹn mà chưa công khai',
  broken: 'Video lỗi, cần upload lại'
};
const TZ = 'Asia/Bangkok';

function ymd(d, timeZone) {
  // Luôn ra dạng YYYY-MM-DD (Intl 'en-CA' trên một số bản Node/Windows lại ra MM/DD/YYYY)
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(d)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function dayKey(d) {
  return ymd(d, TZ);
}

function timeOf(iso) {
  return new Date(iso).toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
}

function cadenceText(d) {
  if (!d) return '–';
  if (d < 1) return `${Math.round(d * 24)} giờ`;
  return `${String(d).replace('.', ',')} ngày`;
}

// Video lỗi mà bạn đã tự up lại trong Studio: gắn video mới vào tập (tool tự tìm theo tiêu đề), hoặc ẩn thông báo
function BrokenFix({ t, remove, setErr }) {
  const [busy, setBusy] = useState(false);
  const [cands, setCands] = useState(null);
  const [msg, setMsg] = useState('');
  const [url, setUrl] = useState('');
  async function link(videoId) {
    setBusy(true);
    setErr('');
    try {
      const r = await api.linkNew(t.jobId, videoId || null);
      if (r.linked) remove();
      else {
        setCands(r.candidates || []);
        setMsg(r.message || 'Không chắc video nào là bản up lại - chọn đúng video:');
      }
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function dismiss() {
    setBusy(true);
    try {
      await api.dismissBroken(t.jobId);
      remove();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button className="btn small" disabled={busy} title="Bạn đã up lại video này bằng tay: tool tìm video mới trên kênh và gắn vào tập" onClick={() => link()}>
        {busy ? 'Đang tìm…' : 'Đã up lại tay'}
      </button>
      <button className="btn ghost small" disabled={busy} title="Ẩn thông báo này (không đổi gì trên kênh)" onClick={dismiss}>
        Ẩn
      </button>
      {cands && (
        <div className="small" style={{ flexBasis: '100%', marginTop: 6 }}>
          <div className="muted">{msg}</div>
          {cands.map((v) => (
            <div key={v.id} className="row" style={{ gap: 6, marginTop: 4 }}>
              <button className="btn small" disabled={busy} onClick={() => link(v.id)}>
                Chọn
              </button>
              <a href={`https://youtu.be/${v.id}`} target="_blank" rel="noreferrer" className="ellipsis" style={{ maxWidth: 420 }}>
                {v.title}
              </a>
              <span className="muted">
                {v.privacy} · giống {v.score}%
              </span>
            </div>
          ))}
          <div className="row" style={{ gap: 6, marginTop: 4 }}>
            <input placeholder="hoặc dán link video mới" value={url} onChange={(e) => setUrl(e.target.value)} style={{ width: 260 }} />
            <button className="btn small" disabled={busy || !url} onClick={() => link(url)}>
              Gắn
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export default function Schedule() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState({});
  const [range, setRange] = useState(14);

  async function load(force) {
    setBusy(true);
    setErr('');
    try {
      const res = await fetch(`/api/schedule${force ? '?force=1' : ''}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Lỗi tải lịch');
      setData(json);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    load(false);
  }, []);

  if (!data) return <div className="page">{err ? <Banner kind="error">{err}</Banner> : 'Đang đọc lịch của các kênh…'}</div>;

  // Lịch: 3 ngày trước → range ngày tới
  const days = [];
  for (let i = -3; i < range; i++) days.push(dayKey(Date.now() + i * 86400000));
  const byCell = new Map();
  for (const e of data.events) {
    const k = `${e.channelId}|${e.day}`;
    if (!byCell.has(k)) byCell.set(k, []);
    byCell.get(k).push(e);
  }
  const todayLabel = new Date().toLocaleDateString('vi-VN', { timeZone: TZ, weekday: 'long', day: '2-digit', month: '2-digit' });
  const todo = data.tasks.filter((t) => t.level !== 'info');

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Lịch đăng</h1>
          <div className="muted">
            Gộp video đã đăng / đang hẹn giờ trên YouTube và kế hoạch trong upload.json (có publishAt). Cập nhật {ago(data.at)}.
          </div>
        </div>
        <button className="btn" onClick={() => load(true)} disabled={busy}>
          {busy ? 'Đang tải…' : 'Làm mới'}
        </button>
      </div>
      {err && <Banner kind="error">{err}</Banner>}

      <div className="card">
        <h2>
          Hôm nay - {todayLabel} {todo.length ? <span className="badge st-error">{todo.length} việc</span> : <span className="badge st-done">Không có việc gấp</span>}
        </h2>
        {!data.tasks.length ? (
          <div className="muted">Mọi kênh đều đúng nhịp, không có tập nào cần upload gấp.</div>
        ) : (
          <div className="tasks">
            {data.tasks.map((t, i) => (
              <div key={i} className={`task ${t.level}`}>
                <span className="task-icon">{ICON[t.kind] || '•'}</span>
                <div>
                  <div>
                    <b>{t.channel}</b> · {t.text}
                  </div>
                  {t.kind === 'unlinked' ? (
                    <>
                      {(t.files || []).map((f) => (
                        <div className="task-title small" key={f.id}>
                          {f.title} <span className="muted">· {f.folder}</span>
                          {f.publishAt ? <span className="muted"> · hẹn {dateTime(f.publishAt)}</span> : null}
                        </div>
                      ))}
                      {t.moreFiles > 0 && <div className="muted small">… và {t.moreFiles} file nữa</div>}
                    </>
                  ) : (
                    <>
                      {t.title && <div className="task-title small">{t.title}</div>}
                      {t.suggest && (
                        <div className="small">
                          Gợi ý đăng: <b>{t.suggest.title}</b> (đã sẵn sàng ở tab Upload)
                        </div>
                      )}
                    </>
                  )}
                  {t.hint && <div className="muted small">{t.hint}</div>}
                </div>
                <div>
                  {t.kind === 'unlinked' && (
                    <>
                      <a className="btn small" href="#/uploads?hidden=1">
                        Tab Upload
                      </a>{' '}
                      <button className="btn ghost small" onClick={() => api.openFolder(t.jobId)}>
                        Mở thư mục
                      </button>
                    </>
                  )}
                  {t.pinUrl && (
                    <a className="btn ghost small" href={t.pinUrl} target="_blank" rel="noreferrer">
                      Mở để ghim ↗
                    </a>
                  )}
                  {t.relatedUrl && (
                    <>
                      <a className="btn small" href={t.relatedUrl} target="_blank" rel="noreferrer">
                        Gắn video liên quan ↗
                      </a>
                      <button className="btn ghost small" onClick={() => api.markRelatedAttached(t.jobId).then(() => setData((d) => ({ ...d, tasks: d.tasks.filter((x) => x !== t) }))).catch((e) => setErr(e.message))}>
                        Đã gắn
                      </button>
                    </>
                  )}
                  {t.kind === 'late' && t.jobId && (
                    <button
                      className="btn small"
                      disabled={!!sending[t.jobId]}
                      onClick={async () => {
                        if (!window.confirm(`Đăng ngay (công khai) video này?\n\n${t.title || ''}`)) return;
                        setSending((m) => ({ ...m, [t.jobId]: true }));
                        try {
                          const r = await api.startUploads([t.jobId], true);
                          if (r && r.blocked && r.blocked.length) throw new Error('Không đưa vào hàng upload được: ' + JSON.stringify(r.blocked));
                          setErr('');
                        } catch (e) {
                          setErr(e.message);
                          setSending((m) => ({ ...m, [t.jobId]: false }));
                        }
                      }}
                    >
                      {sending[t.jobId] ? 'Đang đưa vào hàng upload…' : 'Đăng ngay'}
                    </button>
                  )}
                  {t.kind === 'broken' && t.jobId && (
                    <button
                      className="btn small"
                      disabled={!!sending[t.jobId]}
                      onClick={async () => {
                        if (
                          !window.confirm(
                            `Upload lại video này?\n\nTool sẽ tạo MỘT VIDEO MỚI trên kênh (tốn ~1600 unit quota).\nVideo cũ còn trên kênh thì xoá trong Studio trước, nếu không sẽ có 2 video trùng.\n\n${t.title || ''}`
                          )
                        )
                          return;
                        setSending((m) => ({ ...m, [t.jobId]: true }));
                        try {
                          await api.reupload(t.jobId);
                          setErr('');
                          load(true);
                        } catch (e) {
                          setErr(e.message);
                        } finally {
                          setSending((m) => ({ ...m, [t.jobId]: false }));
                        }
                      }}
                    >
                      {sending[t.jobId] ? 'Đang đưa vào hàng upload…' : 'Upload lại'}
                    </button>
                  )}
                  {t.kind === 'stuck' && t.jobId && (
                    <button
                      className="btn small"
                      title="Bạn cố ý để video này riêng tư (vd video lỗi đã ẩn) - thôi nhắc"
                      onClick={async () => {
                        try {
                          await api.dismissBroken(t.jobId);
                          setData((d) => ({ ...d, tasks: d.tasks.filter((x) => x !== t) }));
                        } catch (e) {
                          setErr(e.message);
                        }
                      }}
                    >
                      Ẩn
                    </button>
                  )}
                  {t.kind === 'broken' && t.jobId && <BrokenFix t={t} setErr={setErr} remove={() => setData((d) => ({ ...d, tasks: d.tasks.filter((x) => x !== t) }))} />}
                  {!['unlinked', 'broken', 'related', 'stuck'].includes(t.kind) && (t.jobId || t.suggest) && !t.pinUrl && (
                    <a
                      className="btn small"
                      href={`#/uploads?channel=${encodeURIComponent(t.channelId || '')}${t.jobId || (t.suggest && t.suggest.jobId) ? `&job=${t.jobId || t.suggest.jobId}` : ''}`}
                    >
                      {t.kind === 'render' ? 'Xem' : t.kind === 'late' ? 'Upload ngay' : 'Upload'}
                    </a>
                  )}
                  {t.videoId && (
                    <a className="btn ghost small" href={`https://studio.youtube.com/video/${t.videoId}/edit`} target="_blank" rel="noreferrer">
                      Studio ↗
                    </a>
                  )}
                  {t.kind === 'due' && !t.suggest && (
                    <a className="btn ghost small" href="#/studios">
                      Tab Studio
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <h2>Nhịp đăng từng kênh</h2>
        <div className="table-wrap">
          <table className="tbl-channels">
            <thead>
              <tr>
                <th>Kênh</th>
                <th>Nhịp thường</th>
                <th>Lần đăng cuối</th>
                <th>Lịch tiếp theo</th>
                <th className="r">Hẹn YT</th>
                <th className="r">Kế hoạch</th>
                <th className="r">Sẵn sàng</th>
                <th className="r">Chờ dựng</th>
                <th>Tình trạng</th>
              </tr>
            </thead>
            <tbody>
              {data.channels.map((c) => {
                let st = <span className="badge st-done">Đúng nhịp</span>;
                if (c.error) st = <span className="badge st-error" title={c.error}>Lỗi đọc kênh</span>;
                else if (c.needsReconnect) st = <span className="badge st-error">Cần kết nối lại</span>;
                else if (c.stuckCount) st = <span className="badge st-error">{c.stuckCount} video kẹt riêng tư</span>;
                else if (c.next) st = <span className="badge st-ready">Đã có lịch</span>;
                else if (c.overdueDays >= 1) st = <span className="badge st-error">Trễ {c.overdueDays} ngày</span>;
                else if (c.overdueDays === 0) st = <span className="badge st-queued">Tới lượt hôm nay</span>;
                else if (!c.lastPublished) st = <span className="badge">Chưa đăng video nào</span>;
                return (
                  <tr key={c.id}>
                    <td>
                      <div className="ch-head">
                        <Avatar src={c.thumbnail} title={c.title} size={28} />
                        <a href={`#/channel/${c.id}`}>{c.title}</a>
                      </div>
                    </td>
                    <td className="nowrap">{cadenceText(c.cadenceDays)}</td>
                    <td className="small">
                      {c.lastPublished ? (
                        <>
                          {c.daysSince === 0 ? 'hôm nay' : `${c.daysSince} ngày trước`}
                          <div className="muted ellipsis" style={{ maxWidth: 320 }} title={c.lastTitle}>
                            {c.lastTitle}
                          </div>
                        </>
                      ) : (
                        '–'
                      )}
                    </td>
                    <td className="nowrap small">{c.next ? dateTime(c.next) : '–'}</td>
                    <td className="r">{c.scheduledCount || '–'}</td>
                    <td className="r">{c.plannedCount || '–'}</td>
                    <td className="r">{c.readyCount || '–'}</td>
                    <td className="r">{c.waitingCount || '–'}</td>
                    <td>{st}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted small">
          Nhịp thường = khoảng cách trung vị giữa 10 video công khai gần nhất. "Tới lượt" khi đã qua lần cuối + nhịp mà chưa có video nào được hẹn hoặc lên kế hoạch.
        </p>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Lịch {range + 3} ngày</h2>
          <div className="seg">
            {[7, 14, 30].map((n) => (
              <button key={n} className={range === n ? 'on' : ''} onClick={() => setRange(n)}>
                {n} ngày tới
              </button>
            ))}
          </div>
        </div>
        <div className="legend">
          {Object.entries(KIND).map(([k, l]) => (
            <span key={k}>
              <span className={`ev ${k}`}>{l}</span>
            </span>
          ))}
        </div>
        <div className="cal-wrap">
          <table className="cal">
            <thead>
              <tr>
                <th />
                {days.map((d) => {
                  const dt = new Date(d + 'T12:00:00+07:00');
                  const wd = dt.getUTCDay();
                  return (
                    <th key={d} className={`${d === data.today ? 'today' : ''} ${wd === 0 || wd === 6 ? 'weekend' : ''}`}>
                      {['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][wd]}
                      <br />
                      {d.slice(8)}/{d.slice(5, 7)}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {data.channels.map((c) => (
                <tr key={c.id}>
                  <td className="ch">{c.title}</td>
                  {days.map((d) => (
                    <td key={d} className={`cell ${d === data.today ? 'today' : ''}`}>
                      {(byCell.get(`${c.id}|${d}`) || []).map((e, i) => (
                        <a
                          key={i}
                          className={`ev ${e.kind}`}
                          title={`${KIND[e.kind]} · ${timeOf(e.at)}\n${e.title}`}
                          href={e.videoId ? `https://studio.youtube.com/video/${e.videoId}/edit` : `#/uploads?channel=${encodeURIComponent(e.channelId)}&job=${e.jobId || ''}`}
                          target={e.videoId ? '_blank' : undefined}
                          rel="noreferrer"
                        >
                          {timeOf(e.at)} {e.title}
                        </a>
                      ))}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
