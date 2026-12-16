import { useEffect, useState } from 'react';
import { api } from '../api';
import { ago, compact, hours, num } from '../format';
import { Avatar, Banner } from '../components/ui';

const VERDICT = {
  push: ['Đẩy mạnh', 'st-done'],
  keep: ['Giữ nhịp', 'st-ready'],
  change: ['Đổi cách làm', 'st-queued'],
  pause: ['Tạm dừng', 'st-error'],
  wait: ['Chưa đủ dữ liệu', '']
};

export default function Focus() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => api.advice().then(setData).catch((e) => setErr(e.message));
  useEffect(() => {
    load();
  }, []);

  async function refresh() {
    setBusy(true);
    setErr('');
    try {
      const failed = (await api.refreshAll()).filter((r) => !r.ok);
      if (failed.length) setErr(`${failed.length} kênh không làm mới được, đang dùng số liệu cũ. Xem trang Cài đặt.`);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
      load();
    }
  }

  if (!data) return <div className="page">{err ? <Banner kind="error">{err}</Banner> : 'Đang tính…'}</div>;
  const oldest = data.channels.map((c) => c.fetchedAt).filter(Boolean).sort()[0];
  const hits = data.channels
    .flatMap((c) => c.hits.map((h) => ({ ...h, channel: c.title })))
    .sort((a, b) => b.times - a.times)
    .slice(0, 8);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Nên dồn sức vào kênh nào</h1>
          <div className="muted">
            So {data.compared} kênh đủ dữ liệu với nhau · số liệu cũ nhất lấy {ago(oldest)}
          </div>
        </div>
        <button className="btn" onClick={refresh} disabled={busy}>
          {busy ? 'Đang làm mới…' : 'Làm mới số liệu'}
        </button>
      </div>
      {err && <Banner kind="error">{err}</Banner>}
      {data.missing.length > 0 && <Banner kind="warn">Chưa có số liệu: {data.missing.join(', ')}.</Banner>}
      {!data.channels.length && <div className="empty card">Chưa có kênh nào có số liệu. Kết nối kênh trong Cài đặt rồi bấm Làm mới số liệu.</div>}

      <div className="jobs">
        {data.channels.map((c) => (
          <div key={c.id} className="card focus-card">
            <Avatar src={c.thumbnail} title={c.title} size={44} />
            <div className="focus-main">
              <div className="focus-title">
                <a href={`#/channel/${c.id}`}>{c.title}</a>
                <span className={`badge ${VERDICT[c.verdict][1]}`}>{VERDICT[c.verdict][0]}</span>
                {c.enough && c.early && <span className="muted small">kết luận sớm, kênh mới {c.ageDays} ngày</span>}
                {c.needsReconnect && <span className="err small">cần kết nối lại, số liệu có thể cũ</span>}
              </div>
              <div>{c.tip}</div>
              <ul className="muted small">
                {c.why.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
            <dl className="focus-nums small">
              <dt>{c.format === 'shorts' ? 'Shorts' : 'Video dài'}</dt>
              <dd>{c.score === null ? 'chưa chấm' : `${c.score}/100 điểm`}</dd>
              <dt>View 28 ngày</dt>
              <dd>{compact(c.views28)}</dd>
              {c.format === 'shorts' && (
                <>
                  <dt>Quy ra view dài</dt>
                  <dd>~{compact(c.viewsEq)}</dd>
                </>
              )}
              <dt>Giờ xem</dt>
              <dd>{hours(c.minutes28)}</dd>
              <dt>Sub</dt>
              <dd>
                {c.net28 >= 0 ? '+' : ''}
                {num(c.net28)}
              </dd>
            </dl>
          </div>
        ))}
      </div>

      {hits.length > 0 && (
        <>
          <h2>Video vượt trội, nên làm thêm đề tài tương tự</h2>
          <div className="card focus-hits">
            {hits.map((h) => (
              <a key={h.id} href={`https://www.youtube.com/watch?v=${h.id}`} target="_blank" rel="noreferrer">
                <img src={h.thumbnail} alt="" />
                <span>
                  <b>{h.title}</b>
                  <span className="muted small">
                    {h.channel} · {num(h.views)} view, gấp {num(h.times)} lần mức thường của kênh
                  </span>
                </span>
              </a>
            ))}
          </div>
        </>
      )}
      <p className="muted small">
        Điểm là vị trí so với các kênh khác của bạn: view trung vị, phút xem mỗi video, sub mỗi video. 1.000 view Shorts được tính ngang {data.rules.longPer1000Shorts} view video dài (ước lượng, sửa trong lib/advice.js). Điểm cao không có nghĩa là kênh đã tốt so với
        thị trường. Tool không có số liệu CTR, và video cũ có nhiều thời gian gom view hơn video mới.
      </p>
    </div>
  );
}
