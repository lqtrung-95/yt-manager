'use strict';
// "Nên dồn sức vào kênh nào": xếp hạng kênh bằng luật cố định trên số liệu đã lưu, không gọi API, không dùng AI.
const google = require('./google');
const stats = require('./stats');

const DAY = 86400000;
const RULES = {
  shortsMaxSec: 180, // video tới 3 phút tính là Shorts
  longPer1000Shorts: 8, // ước lượng: 1.000 view Shorts ngang khoảng 8 view video dài
  matureDays: 3, // video đăng dưới 3 ngày chưa tính
  quick: { videos: 8, days: 14 }, // đủ dữ liệu: 8 video và 14 ngày...
  slow: { videos: 5, days: 28 }, // ...hoặc 5 video và 28 ngày
  up: 0.2, // tăng / giảm từ 20% mới tính là có đà
  minViews: 50, // hai kỳ cộng lại dưới mức này thì không xét đà
  pushViews: 300, // dưới mức view 28 ngày này (đã quy ra view dài) thì không khuyên đẩy mạnh
  hitTimes: 3, // video vượt trội: gấp 3 lần mức thường
  hitViews: 200
};

const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const isShort = (v) => v.durationSec > 0 && v.durationSec <= RULES.shortsMaxSec;
const n = (x) => Math.round(x).toLocaleString('vi-VN');

function momentum(daily, ageDays) {
  if (!daily.length || ageDays < 16) return null;
  const win = ageDays >= 30 ? 14 : 7;
  const t = (d) => Date.parse(`${d}T00:00:00Z`);
  const last = Math.max(...daily.map((d) => t(d.day))); // YouTube trả số liệu chậm vài ngày
  let cur = 0;
  let prev = 0;
  for (const d of daily) {
    const back = Math.round((last - t(d.day)) / DAY);
    if (back < win) cur += d.views;
    else if (back < win * 2) prev += d.views;
  }
  if (cur + prev < RULES.minViews) return null;
  return { win, cur, prev, change: prev ? (cur - prev) / prev : null };
}

function measure(ch, s, now) {
  const all = (s.videos || s.recentVideos || []).filter((v) => v.privacy === 'public');
  const age = (v) => (now - Date.parse(v.publishedAt)) / DAY;
  const format = all.filter(isShort).length * 2 > all.length ? 'shorts' : 'long';
  const same = all.filter((v) => isShort(v) === (format === 'shorts'));
  const mature = same.filter((v) => age(v) >= RULES.matureDays);
  const hadBefore = s.prevTotals && s.prevTotals.views > 0;
  const ageDays = Math.max(0, hadBefore ? 29 : 0, ...all.map(age));
  const med = median(mature.map((v) => v.views));
  const posted28 = all.filter((v) => age(v) <= 28).length;
  const t = s.totals;
  const eq = (x) => (x === null ? null : format === 'shorts' ? (x * RULES.longPer1000Shorts) / 1000 : x);
  const pctRows = (s.topVideos || []).filter((v) => v.avgViewPercent && v.views28 >= 5 && v.durationSec && isShort(v) === (format === 'shorts'));
  const pctViews = pctRows.reduce((a, v) => a + v.views28, 0);
  return {
    id: ch.id, title: ch.title, thumbnail: ch.thumbnail, format, needsReconnect: !!ch.needsReconnect, fetchedAt: s.fetchedAt,
    ageDays: Math.floor(ageDays), videos: all.length, mature: mature.length, posted28,
    median: med, medianEq: eq(med), views28: t.views, viewsEq: eq(t.views), minutes28: t.minutes, net28: t.subsGained - t.subsLost, subscribers: s.channel.subscribers,
    minutesPerVideo: t.minutes / Math.max(1, posted28), subsPerVideo: (t.subsGained - t.subsLost) / Math.max(1, posted28),
    watchPercent: pctViews >= 20 ? pctRows.reduce((a, v) => a + v.avgViewPercent * v.views28, 0) / pctViews / 100 : null,
    momentum: momentum(s.daily || [], ageDays),
    enough: (mature.length >= RULES.quick.videos && ageDays >= RULES.quick.days) || (mature.length >= RULES.slow.videos && ageDays >= RULES.slow.days),
    early: ageDays < 28,
    hits: mature
      .filter((v) => med !== null && v.views >= RULES.hitViews && v.views >= Math.max(1, med) * RULES.hitTimes)
      .sort((a, b) => b.views - a.views).slice(0, 3)
      .map((v) => ({ id: v.id, title: v.title, thumbnail: v.thumbnail, views: v.views, times: v.views / Math.max(1, med) }))
  };
}

// vị trí 0..1 so với các kênh khác (bằng nhau thì chia đôi)
function rank(c, peers, key) {
  const o = peers.filter((p) => p.id !== c.id);
  if (!o.length) return null;
  return o.reduce((a, p) => a + (c[key] > p[key] ? 1 : c[key] === p[key] ? 0.5 : 0), 0) / o.length;
}

function judge(c, ok) {
  const why = [];
  const m = c.momentum;
  const up = m && (m.change === null || m.change >= RULES.up);
  const down = m && m.change !== null && m.change <= -RULES.up;
  if (m) {
    why.push(m.change === null ? `${n(m.cur)} view trong ${m.win} ngày gần nhất, ${m.win} ngày trước đó chưa có view` : `View ${m.win} ngày gần nhất ${m.change > 3 ? `gấp ${n(m.cur / m.prev)} lần` : `${m.change >= 0 ? 'tăng' : 'giảm'} ${n(Math.abs(m.change) * 100)}%`} (${n(m.prev)} → ${n(m.cur)})`);
  }
  if (c.median !== null) why.push(`Video thường được ${n(c.median)} view (${c.mature} video đã đăng từ ${RULES.matureDays} ngày)`);
  if (!c.enough) {
    const a = `${c.mature} video đủ ${RULES.matureDays} ngày, kênh mới chạy ${c.ageDays} ngày`;
    return { verdict: 'wait', score: null, why: [a, ...(c.mature ? why.slice(-1) : [])], tip: `Đăng đều tới khi có ${RULES.quick.videos} video và ${RULES.quick.days} ngày rồi hãy xét.` };
  }
  const parts = [rank(c, ok, 'medianEq'), rank(c, ok, 'minutesPerVideo'), rank(c, ok, 'subsPerVideo')].filter((x) => x !== null);
  const score = parts.length ? parts.reduce((a, b) => a + b, 0) / parts.length : 0.5;
  why.push(`Mỗi video đăng trong 28 ngày đem về ${n(c.minutesPerVideo)} phút xem, ${c.subsPerVideo.toFixed(1).replace('.', ',')} sub`);
  let verdict = 'change';
  if (score >= 0.5 && up && c.viewsEq >= RULES.pushViews) verdict = 'push';
  else if (score >= 0.5 || (up && c.viewsEq >= RULES.pushViews)) verdict = 'keep';
  else if (!c.early && c.mature >= 10 && score <= 0.25 && !up) verdict = 'pause';
  let tip;
  if (c.hits.length) tip = `Làm thêm đề tài gần với “${c.hits[0].title}”, video này gấp ${n(c.hits[0].times)} lần mức thường.`;
  else if (c.format === 'long' && c.watchPercent !== null && c.watchPercent < 0.25) tip = `Người xem chỉ xem ${n(c.watchPercent * 100)}% video: sửa phần mở đầu trước.`;
  else if (c.format === 'shorts' && c.watchPercent !== null && c.watchPercent < 0.6) tip = `Người xem chỉ xem ${n(c.watchPercent * 100)}% Short: rút ngắn và vào chuyện ngay giây đầu.`;
  else if (verdict === 'pause') tip = 'Dừng sản xuất tập mới, giữ video cũ. Xem lại sau 28 ngày.';
  else if (verdict === 'change') tip = 'Giữ lịch đăng nhưng thử 3 video với đề tài hoặc thumbnail khác hẳn.';
  else if (down) tip = 'Đà đang giảm: so video gần đây với video mạnh nhất để tìm khác biệt.';
  else tip = 'Giữ nhịp đăng hiện tại.';
  return { verdict, score: Math.round(score * 100), why, tip };
}

function build(now = Date.now()) {
  const list = [];
  const missing = [];
  for (const ch of google.listChannels()) {
    const s = stats.readStats(ch.id);
    if (s && s.totals && s.channel) list.push(measure(ch, s, now));
    else missing.push(ch.title);
  }
  const ok = list.filter((c) => c.enough);
  const order = { push: 0, keep: 1, change: 2, pause: 3, wait: 4 };
  const channels = list.map((c) => ({ ...c, ...judge(c, ok) }));
  channels.sort((a, b) => order[a.verdict] - order[b.verdict] || (b.score || 0) - (a.score || 0) || b.viewsEq - a.viewsEq);
  return { channels, missing, compared: ok.length, rules: RULES };
}

module.exports = { build, measure, judge, RULES };
