import { useEffect, useState } from 'react';
import { api } from '../api';
import { ago, compact, dateTime, duration, hours, num, pct, TRAFFIC_LABELS, usd } from '../format';
import { LineChart, NetBars } from '../components/Charts';
import { Avatar, Banner, Delta, Kpi } from '../components/ui';

export default function ChannelDetail({ id }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [metric, setMetric] = useState('views');

  async function load() {
    try {
      setData(await api.channel(id));
    } catch (e) {
      setErr(e.message);
    }
  }
  useEffect(() => {
    load();
  }, [id]);

  async function refresh() {
    setBusy(true);
    setErr('');
    try {
      await api.refresh(id);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
      load();
    }
  }

  if (!data) return <div className="page">{err ? <Banner kind="error">{err}</Banner> : 'Đang tải…'}</div>;
  const s = data.stats;
  const t = s && s.totals;
  const p = s && s.prevTotals;
  const hasRevenue = t && t.revenue !== null;
  const metrics = {
    views: { label: 'Lượt xem', key: 'views', fmt: (v) => compact(v) },
    minutes: { label: 'Phút xem', key: 'minutes', fmt: (v) => compact(v) },
    ...(hasRevenue ? { revenue: { label: 'Doanh thu (USD)', key: 'revenue', fmt: (v) => '$' + (v >= 100 ? Math.round(v) : v.toFixed(2)) } } : {})
  };
  const m = metrics[metric] || metrics.views;
  const trafficTotal = s && s.traffic ? s.traffic.reduce((a, b) => a + b.views, 0) : 0;

  return (
    <div className="page">
      <a className="back" href="#/">← Tổng quan</a>
      <div className="page-head">
        <div className="ch-head big">
          <Avatar src={data.thumbnail} title={data.title} size={56} />
          <div>
            <h1>{data.title}</h1>
            <div className="muted">
              {data.customUrl} · alias <code>{data.alias || '–'}</code> ·{' '}
              <a href={`https://studio.youtube.com/channel/${data.id}`} target="_blank" rel="noreferrer">
                Mở YouTube Studio ↗
              </a>
            </div>
          </div>
        </div>
        <div className="right">
          <div className="muted small">Cập nhật {s ? ago(s.fetchedAt) : 'chưa có'}</div>
          <button className="btn" onClick={refresh} disabled={busy}>
            {busy ? 'Đang làm mới…' : 'Làm mới'}
          </button>
        </div>
      </div>

      {err && <Banner kind="error">{err}</Banner>}
      {data.needsReconnect && (
        <Banner kind="error">
          Kênh cần kết nối lại ({data.lastError}). <a href="/auth/start">Kết nối lại</a>
        </Banner>
      )}
      {s && s.errors && s.errors.map((e) => <Banner key={e} kind="warn">{e}</Banner>)}

      {!t ? (
        <Banner>Chưa có số liệu. Bấm “Làm mới”.</Banner>
      ) : (
        <>
          <div className="kpis">
            <Kpi label="Người đăng ký" value={num(s.channel.subscribers)} sub={`${t.subsGained - t.subsLost >= 0 ? '+' : ''}${num(t.subsGained - t.subsLost)} trong 28 ngày`} />
            <Kpi label="Lượt xem 28 ngày" value={num(t.views)}>
              <Delta cur={t.views} prev={p && p.views} />
            </Kpi>
            <Kpi label="Giờ xem 28 ngày" value={hours(t.minutes)}>
              <Delta cur={t.minutes} prev={p && p.minutes} />
            </Kpi>
            <Kpi label="Thời lượng xem TB" value={duration(t.avgViewDuration)} sub={`${num(t.likes)} like · ${num(t.comments)} bình luận`} />
            <Kpi label="Doanh thu ước tính" value={hasRevenue ? usd(t.revenue) : '–'} sub={hasRevenue ? '28 ngày' : 'Kênh chưa bật kiếm tiền'} />
            <Kpi label="Tổng view kênh" value={compact(s.channel.totalViews)} sub={`${num(s.channel.videoCount)} video`} />
          </div>

          <div className="card">
            <div className="card-head">
              <h2>{m.label} theo ngày</h2>
              <div className="seg">
                {Object.entries(metrics).map(([k, v]) => (
                  <button key={k} className={metric === k ? 'on' : ''} onClick={() => setMetric(k)}>
                    {v.label}
                  </button>
                ))}
              </div>
            </div>
            <LineChart data={s.daily} valueKey={m.key} label={m.label} format={m.fmt} />
          </div>

          <div className="grid2">
            <div className="card">
              <h2>Người đăng ký thực tăng theo ngày</h2>
              <NetBars data={s.daily} />
            </div>
            <div className="card">
              <h2>Nguồn lượt xem (28 ngày)</h2>
              {s.traffic && s.traffic.length ? (
                <div className="hbars">
                  {s.traffic.slice(0, 8).map((r) => (
                    <div key={r.source} className="hbar" title={`${num(r.views)} lượt xem`}>
                      <span className="hbar-label">{TRAFFIC_LABELS[r.source] || r.source}</span>
                      <span className="hbar-track">
                        <span className="hbar-fill" style={{ width: `${(r.views / s.traffic[0].views) * 100}%` }} />
                      </span>
                      <span className="hbar-val">{pct(r.views / trafficTotal)}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty">Chưa có số liệu</div>
              )}
            </div>
          </div>

          <div className="card">
            <h2>Top video 28 ngày</h2>
            <VideoTable
              rows={s.topVideos}
              cols={[
                ['Lượt xem 28N', (v) => num(v.views28)],
                ['Giờ xem', (v) => hours(v.minutes28)],
                ['% xem TB', (v) => (v.avgViewPercent ? v.avgViewPercent.toFixed(0) + '%' : '–')],
                ['Sub', (v) => num(v.subsGained28)]
              ]}
            />
          </div>

          <div className="card">
            <h2>Video mới đăng</h2>
            <VideoTable
              rows={s.recentVideos}
              cols={[
                ['Ngày đăng', (v) => (v.publishAt && v.privacy === 'private' ? 'Hẹn ' + dateTime(v.publishAt) : dateTime(v.publishedAt))],
                ['Chế độ', (v) => ({ public: 'Công khai', unlisted: 'Không công khai', private: 'Riêng tư' }[v.privacy] || v.privacy)],
                ['Thời lượng', (v) => duration(v.durationSec)],
                ['View', (v) => num(v.views)],
                ['Like', (v) => num(v.likes)],
                ['Bình luận', (v) => num(v.comments)]
              ]}
            />
          </div>
        </>
      )}
    </div>
  );
}

function VideoTable({ rows, cols }) {
  if (!rows || !rows.length) return <div className="empty">Chưa có video</div>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Video</th>
            {cols.map(([h]) => (
              <th key={h} className="r">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((v) => (
            <tr key={v.id}>
              <td>
                <a className="vid" href={`https://studio.youtube.com/video/${v.id}/analytics`} target="_blank" rel="noreferrer">
                  {v.thumbnail && <img src={v.thumbnail} alt="" referrerPolicy="no-referrer" />}
                  <span>{v.title}</span>
                </a>
              </td>
              {cols.map(([h, f]) => (
                <td key={h} className="r nowrap">
                  {f(v)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
