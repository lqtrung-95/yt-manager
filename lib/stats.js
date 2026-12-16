'use strict';
// Kéo số liệu kênh: YouTube Data API (tổng quan, video) + YouTube Analytics API (28 ngày).
const google = require('./google');
const quota = require('./quota');
const { readJson, writeJson, dataPath } = require('./store');

const DATA_API = 'https://www.googleapis.com/youtube/v3';
const ANALYTICS_API = 'https://youtubeanalytics.googleapis.com/v2/reports';

const running = new Set();

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

function addDays(d, n) {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + n);
  return x;
}

function rowsToObjects(rep) {
  const cols = (rep.columnHeaders || []).map((h) => h.name);
  return (rep.rows || []).map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i]])));
}

function sum(rows, key) {
  return rows.reduce((s, r) => s + (Number(r[key]) || 0), 0);
}

function parseDuration(iso) {
  const m = /P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso || '');
  if (!m) return 0;
  return (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0);
}

async function analytics(id, query) {
  return google.api(id, ANALYTICS_API, { query: { ids: 'channel==MINE', ...query } });
}

async function videoDetails(id, ids) {
  if (!ids.length) return {};
  const out = {};
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const res = await google.api(id, `${DATA_API}/videos`, {
      query: { part: 'snippet,statistics,status,contentDetails', id: chunk.join(','), maxResults: 50 }
    });
    quota.add(1);
    for (const v of res.items || []) {
      out[v.id] = {
        id: v.id,
        title: v.snippet.title,
        publishedAt: v.snippet.publishedAt,
        thumbnail: ((v.snippet.thumbnails || {}).medium || (v.snippet.thumbnails || {}).default || {}).url || '',
        views: Number(v.statistics.viewCount || 0),
        likes: Number(v.statistics.likeCount || 0),
        comments: Number(v.statistics.commentCount || 0),
        privacy: v.status.privacyStatus,
        publishAt: v.status.publishAt || null,
        durationSec: parseDuration(v.contentDetails.duration)
      };
    }
  }
  return out;
}

async function refreshChannel(id) {
  if (running.has(id)) return readStats(id);
  running.add(id);
  const errors = [];
  try {
    // 1) Thông tin kênh
    const chRes = await google.api(id, `${DATA_API}/channels`, {
      query: { part: 'snippet,statistics,contentDetails,status', id }
    });
    quota.add(1);
    const item = (chRes.items || [])[0];
    if (!item) throw new Error('Không tìm thấy kênh');
    const st = item.statistics || {};
    const channel = {
      id,
      title: item.snippet.title,
      customUrl: item.snippet.customUrl || '',
      thumbnail: ((item.snippet.thumbnails || {}).medium || (item.snippet.thumbnails || {}).default || {}).url || '',
      country: item.snippet.country || '',
      subscribers: Number(st.subscriberCount || 0),
      hiddenSubscribers: !!st.hiddenSubscriberCount,
      totalViews: Number(st.viewCount || 0),
      videoCount: Number(st.videoCount || 0),
      uploadsPlaylist: item.contentDetails.relatedPlaylists.uploads
    };
    google.upsertChannel({
      id,
      title: channel.title,
      customUrl: channel.customUrl,
      thumbnail: channel.thumbnail,
      uploadsPlaylist: channel.uploadsPlaylist,
      needsReconnect: false,
      lastError: null
    });

    // 2) Analytics 28 ngày (đến hôm qua) + 28 ngày trước đó để so sánh
    const end = addDays(new Date(), -1);
    const start = addDays(end, -27);
    const prevEnd = addDays(start, -1);
    const prevStart = addDays(prevEnd, -27);
    const metrics = 'views,estimatedMinutesWatched,averageViewDuration,subscribersGained,subscribersLost,likes,comments,shares';
    let daily = [];
    let prev = null;
    try {
      const rep = await analytics(id, { startDate: isoDate(start), endDate: isoDate(end), metrics, dimensions: 'day', sort: 'day' });
      daily = rowsToObjects(rep);
      const p = await analytics(id, { startDate: isoDate(prevStart), endDate: isoDate(prevEnd), metrics });
      prev = rowsToObjects(p)[0] || null;
    } catch (e) {
      errors.push(`Analytics: ${e.message}`);
    }

    // Doanh thu (chỉ có với kênh đã bật kiếm tiền)
    let revenueDaily = null;
    try {
      const rep = await analytics(id, {
        startDate: isoDate(start),
        endDate: isoDate(end),
        metrics: 'estimatedRevenue',
        dimensions: 'day',
        sort: 'day'
      });
      revenueDaily = rowsToObjects(rep);
    } catch (e) {
      revenueDaily = null; // kênh chưa kiếm tiền hoặc không có quyền
    }

    // Nguồn traffic 28 ngày
    let traffic = [];
    try {
      const rep = await analytics(id, {
        startDate: isoDate(start),
        endDate: isoDate(end),
        metrics: 'views',
        dimensions: 'insightTrafficSourceType',
        sort: '-views'
      });
      traffic = rowsToObjects(rep).map((r) => ({ source: r.insightTrafficSourceType, views: r.views }));
    } catch (e) {
      /* bỏ qua */
    }

    // 3) Top video 28 ngày
    let topVideos = [];
    try {
      const rep = await analytics(id, {
        startDate: isoDate(start),
        endDate: isoDate(end),
        metrics: 'views,estimatedMinutesWatched,averageViewPercentage,subscribersGained',
        dimensions: 'video',
        sort: '-views',
        maxResults: 10
      });
      topVideos = rowsToObjects(rep);
    } catch (e) {
      errors.push(`Top video: ${e.message}`);
    }

    // 4) Video mới nhất
    let recentIds = [];
    try {
      const pl = await google.api(id, `${DATA_API}/playlistItems`, {
        query: { part: 'contentDetails', playlistId: channel.uploadsPlaylist, maxResults: 50 }
      });
      quota.add(1);
      recentIds = (pl.items || []).map((i) => i.contentDetails.videoId);
    } catch (e) {
      if (e.status !== 404) errors.push(`Video mới: ${e.message}`);
    }

    const details = await videoDetails(id, [...new Set([...recentIds, ...topVideos.map((v) => v.video)])]);
    const videos = recentIds.map((vid) => details[vid]).filter(Boolean); // tối đa 50, dùng cho tab Dồn sức
    const recentVideos = videos.slice(0, 15);
    topVideos = topVideos.map((r) => ({
      ...(details[r.video] || { id: r.video, title: r.video }),
      views28: r.views,
      minutes28: r.estimatedMinutesWatched,
      avgViewPercent: r.averageViewPercentage,
      subsGained28: r.subscribersGained
    }));

    const totals = {
      views: sum(daily, 'views'),
      minutes: sum(daily, 'estimatedMinutesWatched'),
      subsGained: sum(daily, 'subscribersGained'),
      subsLost: sum(daily, 'subscribersLost'),
      likes: sum(daily, 'likes'),
      comments: sum(daily, 'comments'),
      shares: sum(daily, 'shares'),
      revenue: revenueDaily ? sum(revenueDaily, 'estimatedRevenue') : null,
      avgViewDuration: daily.length ? sum(daily, 'averageViewDuration') / daily.length : 0
    };
    const prevTotals = prev
      ? {
          views: Number(prev.views || 0),
          minutes: Number(prev.estimatedMinutesWatched || 0),
          subsGained: Number(prev.subscribersGained || 0),
          subsLost: Number(prev.subscribersLost || 0)
        }
      : null;

    const revByDay = Object.fromEntries((revenueDaily || []).map((r) => [r.day, r.estimatedRevenue]));
    const stats = {
      fetchedAt: new Date().toISOString(),
      range: { start: isoDate(start), end: isoDate(end) },
      channel,
      totals,
      prevTotals,
      daily: daily.map((d) => ({
        day: d.day,
        views: d.views,
        minutes: d.estimatedMinutesWatched,
        subsGained: d.subscribersGained,
        subsLost: d.subscribersLost,
        revenue: revenueDaily ? revByDay[d.day] || 0 : null
      })),
      traffic,
      topVideos,
      recentVideos,
      videos: videos.map(({ id: vid, title, publishedAt, thumbnail, views, privacy, durationSec }) => ({ id: vid, title, publishedAt, thumbnail, views, privacy, durationSec })),
      errors
    };
    writeJson(dataPath('stats', `${id}.json`), stats);

    // Lịch sử theo ngày (để xem tăng trưởng sub lâu dài)
    const histFile = dataPath('history', `${id}.json`);
    const hist = readJson(histFile, {});
    hist[isoDate(new Date())] = { subscribers: channel.subscribers, totalViews: channel.totalViews, videoCount: channel.videoCount };
    writeJson(histFile, hist);
    return stats;
  } catch (e) {
    google.upsertChannel({ id, lastError: e.message });
    const old = readStats(id) || {};
    old.errors = [`Làm mới thất bại: ${e.message}`];
    old.failedAt = new Date().toISOString();
    writeJson(dataPath('stats', `${id}.json`), old);
    throw e;
  } finally {
    running.delete(id);
  }
}

function readStats(id) {
  return readJson(dataPath('stats', `${id}.json`), null);
}

function readHistory(id) {
  return readJson(dataPath('history', `${id}.json`), {});
}

async function refreshAll() {
  const results = [];
  for (const ch of google.listChannels()) {
    try {
      await refreshChannel(ch.id);
      results.push({ id: ch.id, ok: true });
    } catch (e) {
      results.push({ id: ch.id, ok: false, error: e.message });
    }
  }
  return results;
}

function isRunning(id) {
  return running.has(id);
}

module.exports = { refreshChannel, refreshAll, readStats, readHistory, isRunning };
