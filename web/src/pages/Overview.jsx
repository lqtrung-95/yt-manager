import { useState } from 'react';
import { api } from '../api';
import { ago, compact, hours, num, usd } from '../format';
import { Sparkline } from '../components/Charts';
import { Avatar, Banner, Delta, Kpi } from '../components/ui';

export default function Overview({ channels, reload, go }) {
  const [busy, setBusy] = useState(false);
  const [sort, setSort] = useState('views');

  async function refreshAll() {
    setBusy(true);
    try {
      await api.refreshAll();
    } finally {
      setBusy(false);
      reload();
    }
  }

  if (!channels.length) {
    return (
      <div className="page">
        <h1>Tổng quan</h1>
        <Banner>
          Chưa có kênh nào được kết nối. Vào <a href="#/settings">Cài đặt</a> và bấm <b>Kết nối kênh</b> cho từng kênh YouTube.
        </Banner>
      </div>
    );
  }

  const withStats = channels.filter((c) => c.stats && c.stats.totals);
  const sumOf = (fn) => withStats.reduce((s, c) => s + (fn(c) || 0), 0);
  const total = {
    subs: sumOf((c) => c.stats.channel.subscribers),
    views: sumOf((c) => c.stats.totals.views),
    prevViews: sumOf((c) => c.stats.prevTotals && c.stats.prevTotals.views),
    minutes: sumOf((c) => c.stats.totals.minutes),
    prevMinutes: sumOf((c) => c.stats.prevTotals && c.stats.prevTotals.minutes),
    net: sumOf((c) => c.stats.totals.subsGained - c.stats.totals.subsLost),
    revenue: withStats.some((c) => c.stats.totals.revenue !== null) ? sumOf((c) => c.stats.totals.revenue) : null
  };

  const sorters = {
    views: (c) => (c.stats && c.stats.totals ? c.stats.totals.views : -1),
    subs: (c) => (c.stats && c.stats.channel ? c.stats.channel.subscribers : -1),
    growth: (c) => (c.stats && c.stats.totals ? c.stats.totals.subsGained - c.stats.totals.subsLost : -1e9),
    name: (c) => c.title
  };
  const sorted = [...channels].sort((a, b) =>
    sort === 'name' ? a.title.localeCompare(b.title) : sorters[sort](b) - sorters[sort](a)
  );
  const range = withStats[0] && withStats[0].stats.range;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Tổng quan {channels.length} kênh</h1>
          {range && (
            <div className="muted">
              28 ngày: {range.start} → {range.end}
            </div>
          )}
        </div>
        <button className="btn" onClick={refreshAll} disabled={busy}>
          {busy ? 'Đang làm mới…' : 'Làm mới tất cả'}
        </button>
      </div>

      <div className="kpis">
        <Kpi label="Tổng người đăng ký" value={compact(total.subs)} sub={`${total.net >= 0 ? '+' : ''}${num(total.net)} trong 28 ngày`} />
        <Kpi label="Lượt xem 28 ngày" value={compact(total.views)}>
          <Delta cur={total.views} prev={total.prevViews || null} />
        </Kpi>
        <Kpi label="Giờ xem 28 ngày" value={hours(total.minutes)}>
          <Delta cur={total.minutes} prev={total.prevMinutes || null} />
        </Kpi>
        <Kpi label="Doanh thu ước tính 28 ngày" value={total.revenue === null ? '–' : usd(total.revenue)} sub={total.revenue === null ? 'Chưa có kênh bật kiếm tiền' : ''} />
      </div>

      <div className="toolbar">
        <span className="muted">Sắp xếp:</span>
        {[
          ['views', 'Lượt xem 28 ngày'],
          ['subs', 'Người đăng ký'],
          ['growth', 'Sub tăng'],
          ['name', 'Tên']
        ].map(([k, l]) => (
          <button key={k} className={`chip ${sort === k ? 'on' : ''}`} onClick={() => setSort(k)}>
            {l}
          </button>
        ))}
      </div>

      <div className="cards">
        {sorted.map((c) => {
          const s = c.stats;
          const t = s && s.totals;
          return (
            <button key={c.id} className="card ch-card" onClick={() => go(`#/channel/${c.id}`)}>
              <div className="ch-head">
                <Avatar src={c.thumbnail} title={c.title} />
                <div className="ch-name">
                  <div className="ch-title">{c.title}</div>
                  <div className="muted small">
                    {c.alias ? <code>{c.alias}</code> : null} {c.customUrl}
                  </div>
                </div>
                {c.needsReconnect && <span className="badge st-error">Cần kết nối lại</span>}
                {c.refreshing && <span className="badge st-queued">Đang tải</span>}
              </div>
              {t ? (
                <>
                  <div className="ch-stats">
                    <div>
                      <div className="ch-num">{compact(s.channel.subscribers)}</div>
                      <div className="muted small">
                        sub · {t.subsGained - t.subsLost >= 0 ? '+' : ''}
                        {num(t.subsGained - t.subsLost)}
                      </div>
                    </div>
                    <div>
                      <div className="ch-num">{compact(t.views)}</div>
                      <div className="muted small">
                        view 28N <Delta cur={t.views} prev={s.prevTotals && s.prevTotals.views} />
                      </div>
                    </div>
                    <div>
                      <div className="ch-num">{hours(t.minutes)}</div>
                      <div className="muted small">giờ xem</div>
                    </div>
                  </div>
                  <Sparkline values={(s.daily || []).map((d) => d.views)} width={280} height={40} />
                  <div className="ch-foot muted small">
                    {s.lastVideo ? <span className="ellipsis">Mới nhất: {s.lastVideo.title}</span> : <span>Chưa có video</span>}
                    <span>Cập nhật {ago(s.fetchedAt)}</span>
                  </div>
                  {s.errors && s.errors.length > 0 && <div className="err small">{s.errors[0]}</div>}
                </>
              ) : (
                <div className="muted">{c.lastError ? <span className="err">{c.lastError}</span> : 'Đang chờ tải số liệu…'}</div>
              )}
            </button>
          );
        })}
      </div>

      <h2>Bảng so sánh</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Kênh</th>
              <th className="r">Sub</th>
              <th className="r">Sub thực tăng 28N</th>
              <th className="r">View 28N</th>
              <th className="r">So với kỳ trước</th>
              <th className="r">Giờ xem 28N</th>
              <th className="r">Doanh thu 28N</th>
              <th className="r">Tổng video</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((c) => {
              const s = c.stats;
              const t = s && s.totals;
              return (
                <tr key={c.id} className="click" onClick={() => go(`#/channel/${c.id}`)}>
                  <td>{c.title}</td>
                  <td className="r">{t ? num(s.channel.subscribers) : '–'}</td>
                  <td className="r">{t ? num(t.subsGained - t.subsLost) : '–'}</td>
                  <td className="r">{t ? num(t.views) : '–'}</td>
                  <td className="r">{t ? <Delta cur={t.views} prev={s.prevTotals && s.prevTotals.views} /> : '–'}</td>
                  <td className="r">{t ? hours(t.minutes) : '–'}</td>
                  <td className="r">{t && t.revenue !== null ? usd(t.revenue) : '–'}</td>
                  <td className="r">{t ? num(s.channel.videoCount) : '–'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
