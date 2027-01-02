'use strict';
// YouTube Manager - máy chủ chạy trên máy của bạn (chỉ nghe 127.0.0.1).
require('./lib/net').preferIPv4(); // tránh lỗi IPv6 nửa vời (UND_ERR_CONNECT_TIMEOUT)
const seedNotes = require('./lib/seed').seed(); // chạy trước khi đọc dữ liệu
const http = require('http');
const fs = require('fs');
const path = require('path');

const config = require('./lib/config');
const google = require('./lib/google');
const stats = require('./lib/stats');
const uploader = require('./lib/uploader');
const quota = require('./lib/quota');
const qc = require('./lib/qc');
const advice = require('./lib/advice');
const studios = require('./lib/studios');
const postingSchedule = require('./lib/schedule');
const { ROOT, ensureDir, dataPath } = require('./lib/store');
const platform = require('./lib/platform');
const lock = require('./lib/lock');
const social = require('./lib/social');
social.attach(uploader);

process.removeAllListeners('warning'); // ẩn cảnh báo "fetch is experimental" của Node 18

const cfg = config.load();
let PORT = cfg.port; // cổng thật (tự lùi sang cổng kế nếu cổng mặc định đang bận)
ensureDir(dataPath('tokens'));
const WEB = path.join(ROOT, 'web', 'dist');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json'
};

function send(res, code, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(code, {
    'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers
  });
  res.end(isObj ? JSON.stringify(body) : body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 1e6) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (e) {
        resolve({});
      }
    });
  });
}

function htmlPage(title, message, ok) {
  return `<!doctype html><meta charset="utf-8"><title>${title}</title>
<body style="font-family:system-ui,sans-serif;background:#f6f6f4;display:grid;place-items:center;height:100vh;margin:0">
<div style="background:#fff;padding:32px 40px;border-radius:12px;max-width:520px;box-shadow:0 2px 12px #0001">
<h2 style="margin:0 0 12px;color:${ok ? '#0a7a2f' : '#b42318'}">${title}</h2><p style="line-height:1.5">${message}</p>
<p><a href="/#/settings">Quay lại YouTube Manager</a></p></div>
${ok ? '<script>setTimeout(()=>location.href="/#/settings",2500)</script>' : ''}</body>`;
}

function socialPage(title, message, ok) {
  return htmlPage(title, message, ok).replace(/\/#\/settings/g, '/#/social').replace('Quay lại YouTube Manager', 'Quay lại tab Đa nền tảng');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function channelSummary(ch) {
  const s = stats.readStats(ch.id);
  return {
    ...ch,
    refreshing: stats.isRunning(ch.id),
    stats: s
      ? {
          fetchedAt: s.fetchedAt,
          failedAt: s.failedAt || null,
          range: s.range,
          channel: s.channel,
          totals: s.totals,
          prevTotals: s.prevTotals,
          daily: s.daily,
          errors: s.errors,
          lastVideo: (s.recentVideos || [])[0] || null
        }
      : null
  };
}

// Chặn trang web lạ gọi vào tool (CSRF) và tấn công DNS rebinding:
// - Host phải là 127.0.0.1 / localhost
// - Yêu cầu thay đổi dữ liệu (POST/DELETE) phải gửi từ chính giao diện tool (Origin đúng) và là JSON
function allowed(req) {
  const okHosts = [`127.0.0.1:${PORT}`, `localhost:${PORT}`];
  if (!okHosts.includes(String(req.headers.host || '').toLowerCase())) return 'Host không hợp lệ';
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const origin = req.headers.origin;
    const okOrigins = okHosts.map((h) => `http://${h}`);
    if (process.env.YTM_DEV) okOrigins.push('http://localhost:5173', 'http://127.0.0.1:5173'); // npm run dev trong web/
    if (origin && !okOrigins.includes(origin.toLowerCase())) return 'Origin không hợp lệ';
    if (!origin && req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') return 'Yêu cầu từ trang khác';
    const ct = String(req.headers['content-type'] || '');
    if (req.url.startsWith('/api/') && !ct.startsWith('application/json')) return 'Thiếu Content-Type JSON';
  }
  return null;
}

async function route(req, res) {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = url.pathname;
  const m = req.method;
  const bad = allowed(req);
  if (bad) return send(res, 403, { error: `Từ chối: ${bad}` });

  // ---------- Đa nền tảng: đăng nhập Meta / TikTok ----------
  if (p === '/social/meta/start' || p === '/social/tiktok/start') {
    try {
      const target = p.includes('meta') ? social.metaAuthUrl(PORT) : social.tiktokAuthUrl(PORT);
      return send(res, 302, '', { Location: target });
    } catch (e) {
      return send(res, 400, socialPage('Chưa kết nối được', escapeHtml(e.message), false), { 'Content-Type': 'text/html; charset=utf-8' });
    }
  }
  if (p === '/social/meta/callback' || p === '/social/tiktok/callback') {
    try {
      const params = Object.fromEntries(url.searchParams);
      if (p.includes('meta')) {
        const r = await social.metaCallback(params, PORT);
        return send(res, 200, socialPage('Đã kết nối Facebook / Instagram', `Tài khoản ${escapeHtml(r.name)}: ${r.pages} Page, ${r.ig} tài khoản Instagram Business. Giờ gắn Page / Instagram cho từng kênh ở tab Đa nền tảng.`, true), { 'Content-Type': 'text/html; charset=utf-8' });
      }
      const r = await social.tiktokCallback(params, PORT);
      return send(res, 200, socialPage('Đã kết nối TikTok', `Tài khoản ${escapeHtml(r.name)}. Giờ gắn tài khoản này cho kênh ở tab Đa nền tảng.`, true), { 'Content-Type': 'text/html; charset=utf-8' });
    } catch (e) {
      return send(res, 400, socialPage('Kết nối thất bại', escapeHtml(e.message), false), { 'Content-Type': 'text/html; charset=utf-8' });
    }
  }

  // ---------- OAuth ----------
  if (p === '/auth/start') {
    try {
      return send(res, 302, '', { Location: google.buildAuthUrl() });
    } catch (e) {
      return send(res, 400, htmlPage('Chưa kết nối được', escapeHtml(e.message), false), { 'Content-Type': 'text/html; charset=utf-8' });
    }
  }
  if (p === '/oauth/callback') {
    try {
      const ch = await google.handleCallback(Object.fromEntries(url.searchParams));
      stats.refreshChannel(ch.id).catch(() => {});
      return send(
        res,
        200,
        htmlPage('Đã kết nối kênh', `Kênh <b>${escapeHtml(ch.title)}</b> đã được kết nối. Đang tải số liệu...`, true),
        { 'Content-Type': 'text/html; charset=utf-8' }
      );
    } catch (e) {
      return send(res, 400, htmlPage('Kết nối thất bại', escapeHtml(e.message), false), { 'Content-Type': 'text/html; charset=utf-8' });
    }
  }

  // ---------- API ----------
  if (p === '/api/netcheck' && m === 'GET') {
    return send(res, 200, await require('./lib/net').diagnose());
  }
  if (p === '/api/state' && m === 'GET') {
    const secret = config.findClientSecret();
    return send(res, 200, {
      config: config.get(),
      clientSecret: secret.ok ? { ok: true, file: secret.file, type: secret.type, projectId: secret.projectId } : secret,
      redirectUri: `http://127.0.0.1:${PORT}/oauth/callback`,
      quota: quota.today(),
      channels: google.listChannels().length,
      uploaderBusy: uploader.isBusy(),
      instance: { ...lock.get(), port: PORT, platform: process.platform, host: lock.me.host, youtubeRoot: config.get().youtubeRoot }
    });
  }
  if (p === '/api/config' && m === 'POST') {
    const body = await readBody(req);
    const next = config.update(body);
    schedule();
    return send(res, 200, next);
  }
  if (p === '/api/channels' && m === 'GET') {
    return send(res, 200, google.listChannels().map(channelSummary));
  }
  if (p === '/api/advice' && m === 'GET') return send(res, 200, advice.build());
  if (p === '/api/refresh-all' && m === 'POST') {
    const results = await stats.refreshAll();
    return send(res, 200, results);
  }
  let mm = p.match(/^\/api\/channels\/([\w-]+)$/);
  if (mm) {
    const id = mm[1];
    const ch = google.getChannel(id);
    if (!ch) return send(res, 404, { error: 'Không có kênh này' });
    if (m === 'GET') {
      return send(res, 200, { ...ch, refreshing: stats.isRunning(id), stats: stats.readStats(id), history: stats.readHistory(id) });
    }
    if (m === 'POST') {
      const body = await readBody(req);
      const patch = { id };
      if (typeof body.alias === 'string') {
        const alias = body.alias.trim().toLowerCase();
        const clash = google.listChannels().find((c) => c.id !== id && (c.alias || '').toLowerCase() === alias);
        if (clash && alias) return send(res, 400, { error: `Alias "${alias}" đang dùng cho kênh ${clash.title}` });
        patch.alias = alias;
      }
      if (typeof body.note === 'string') patch.note = body.note;
      return send(res, 200, google.upsertChannel(patch));
    }
    if (m === 'DELETE') {
      google.removeChannel(id);
      return send(res, 200, { ok: true });
    }
  }
  mm = p.match(/^\/api\/channels\/([\w-]+)\/refresh$/);
  if (mm && m === 'POST') {
    try {
      return send(res, 200, await stats.refreshChannel(mm[1]));
    } catch (e) {
      return send(res, 500, { error: e.message });
    }
  }

  if (p === '/api/uploads' && m === 'GET') {
    if (!uploader.getLastScan()) await uploader.scan();
    return send(res, 200, { jobs: uploader.listJobs(), lastScan: uploader.getLastScan(), quota: quota.today() });
  }
  if (p === '/api/uploads/scan' && m === 'POST') {
    // quét studio trước (nếu chưa) để dùng chung kết quả đối chiếu kênh, kể cả đánh dấu tay
    if (!studios.getLastScan()) await studios.scanAll().catch(() => {});
    return send(res, 200, await uploader.scan());
  }
  if (p === '/api/uploads/start' && m === 'POST') {
    const body = await readBody(req);
    const blocked = [];
    const added = uploader.enqueue(body.ids || [], { force: body.force === true, blocked });
    return send(res, 200, { added, blocked });
  }
  if (p === '/api/uploads/qc' && m === 'POST') {
    const body = await readBody(req);
    return send(res, 200, { added: qc.enqueue((body.ids || []).map((id) => uploader.findJob(id))) });
  }
  if (p === '/api/uploads/check-videos' && m === 'POST') {
    // đọc lại trạng thái thật trên YouTube (video có thể bị lỗi/bị xoá sau khi API upload trả 200)
    const body = await readBody(req);
    try {
      return send(res, 200, await uploader.checkVideos({ ids: body.ids || null, force: body.force !== false }));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  mm = p.match(/^\/api\/uploads\/(\w+)\/qc-report$/);
  if (mm && m === 'GET') {
    const f = qc.reportFile(mm[1]);
    if (!uploader.findJob(mm[1]) || !fs.existsSync(f)) return send(res, 404, 'Chưa có báo cáo soát');
    return send(res, 200, fs.readFileSync(f), { 'Content-Type': 'text/html; charset=utf-8' });
  }
  if (p === '/api/uploads/log' && m === 'GET') {
    return send(res, 200, uploader.readLog());
  }
  mm = p.match(/^\/api\/uploads\/(\w+)\/mark-done$/);
  if (mm && m === 'POST') {
    try {
      const body = await readBody(req);
      return send(res, 200, uploader.markDone(mm[1], body.videoId));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  mm = p.match(/^\/api\/uploads\/(\w+)\/link-new$/);
  if (mm && m === 'POST') {
    try {
      const body = await readBody(req);
      return send(res, 200, await uploader.linkNewVideo(mm[1], { videoId: body.videoId || null }));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  mm = p.match(/^\/api\/uploads\/(\w+)\/dismiss-broken$/);
  if (mm && m === 'POST') {
    try {
      return send(res, 200, uploader.dismissBroken(mm[1]));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  mm = p.match(/^\/api\/uploads\/(\w+)\/reupload$/);
  if (mm && m === 'POST') {
    try {
      const body = await readBody(req);
      return send(res, 200, await uploader.reupload(mm[1], { start: body.start !== false }));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  mm = p.match(/^\/api\/uploads\/(\w+)\/related$/);
  if (mm && m === 'GET') {
    try {
      return send(res, 200, await uploader.relatedOptions(mm[1]));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (mm && m === 'POST') {
    try {
      const body = await readBody(req);
      return send(res, 200, uploader.setRelated(mm[1], body.clear ? null : body));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  mm = p.match(/^\/api\/uploads\/(\w+)\/related-sync$/);
  if (mm && m === 'POST') {
    try {
      return send(res, 200, (await uploader.syncRelated(mm[1])) || {});
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  mm = p.match(/^\/api\/uploads\/(\w+)\/related-attached$/);
  if (mm && m === 'POST') {
    try {
      const body = await readBody(req);
      return send(res, 200, uploader.markRelatedAttached(mm[1], body.attached !== false));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  mm = p.match(/^\/api\/uploads\/(\w+)\/comment$/);
  if (mm && m === 'POST') {
    try {
      return send(res, 200, await uploader.postComment(mm[1]));
    } catch (e) {
      return send(res, 400, { error: e.message, notYet: !!e.notYet });
    }
  }
  mm = p.match(/^\/api\/uploads\/(\w+)\/pinned$/);
  if (mm && m === 'POST') {
    try {
      return send(res, 200, uploader.markPinned(mm[1]));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  mm = p.match(/^\/api\/uploads\/(\w+)\/captions-top-export$/);
  if (mm && m === 'POST') {
    try {
      return send(res, 200, uploader.exportTopVtt(mm[1]));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  mm = p.match(/^\/api\/uploads\/(\w+)\/captions-top-manual$/);
  if (mm && m === 'POST') {
    try {
      return send(res, 200, uploader.markCaptionsTopManual(mm[1]));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  mm = p.match(/^\/api\/uploads\/(\w+)\/thumbnail-set$/);
  if (mm && m === 'POST') {
    try {
      return send(res, 200, await uploader.replaceThumbnail(mm[1]));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  mm = p.match(/^\/api\/uploads\/(\w+)\/captions-top$/);
  if (mm && m === 'POST') {
    try {
      return send(res, 200, await uploader.captionsToTop(mm[1]));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  mm = p.match(/^\/api\/uploads\/(\w+)\/push-extras$/);
  if (mm && m === 'POST') {
    try {
      const body = await readBody(req);
      return send(res, 200, await uploader.pushExtras(mm[1], body));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  mm = p.match(/^\/api\/uploads\/(\w+)\/reject-match$/);
  if (mm && m === 'POST') {
    const body = await readBody(req);
    uploader.rejectMatch(mm[1], body.videoId);
    return send(res, 200, { ok: true });
  }
  mm = p.match(/^\/api\/uploads\/(\w+)\/cancel$/);
  if (mm && m === 'POST') return send(res, 200, { ok: uploader.cancel(mm[1]) });
  mm = p.match(/^\/api\/uploads\/(\w+)\/thumb$/);
  if (mm && m === 'GET') {
    const j = uploader.findJob(mm[1]);
    if (!j || !j.thumbnail || !fs.existsSync(j.thumbnail)) return send(res, 404, 'no thumb');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(j.thumbnail).toLowerCase()] || 'image/jpeg', 'Cache-Control': 'no-store' });
    return fs.createReadStream(j.thumbnail).pipe(res);
  }
  mm = p.match(/^\/api\/uploads\/(\w+)\/open$/);
  if (mm && m === 'POST') {
    const j = uploader.findJob(mm[1]);
    if (j) platform.openFolder(j.folder);
    return send(res, 200, { ok: !!j });
  }

  // ---------- Lịch đăng ----------
  if (p === '/api/schedule' && m === 'GET') {
    try {
      return send(res, 200, await postingSchedule.get({ force: url.searchParams.get('force') === '1' }));
    } catch (e) {
      return send(res, 500, { error: e.message });
    }
  }

  // ---------- Studio ----------
  if (p === '/api/studios' && m === 'GET') {
    return send(res, 200, studios.getLastScan() || { at: null, studios: [] });
  }
  if (p === '/api/studios/scan' && m === 'POST') {
    try {
      return send(res, 200, await studios.scanAll({ force: true }));
    } catch (e) {
      return send(res, 500, { error: e.message });
    }
  }
  if (p === '/api/studios/generate' && m === 'POST') {
    const body = await readBody(req);
    const results = await studios.generate(body.ids || [], { overwrite: !!body.overwrite, titles: body.titles || {} });
    const scan = await studios.scanAll();
    await uploader.scan();
    return send(res, 200, { results, scan });
  }
  mm = p.match(/^\/api\/studios\/([\w-]+)$/);
  if (mm && m === 'POST') {
    try {
      const body = await readBody(req);
      return send(res, 200, studios.updateProfile(mm[1], body));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  mm = p.match(/^\/api\/studios\/thumb$/);
  if (mm && m === 'GET') {
    const f = url.searchParams.get('path') || '';
    const root = path.resolve(config.get().youtubeRoot);
    const abs = path.resolve(f);
    if (!abs.startsWith(root) || !/\.(png|jpe?g)$/i.test(abs) || !fs.existsSync(abs)) return send(res, 404, 'no');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(abs).toLowerCase()] || 'image/png', 'Cache-Control': 'max-age=300' });
    return fs.createReadStream(abs).pipe(res);
  }

  // ---------- Đa nền tảng ----------
  if (p === '/api/social' && m === 'GET') {
    if (!uploader.getLastScan()) await uploader.scan();
    return send(res, 200, { config: social.publicView(PORT), items: social.candidates(), posts: social.listPosts(), log: social.readLog().slice(0, 50) });
  }
  if (p === '/api/social/config' && m === 'POST') {
    social.updateConfig(await readBody(req));
    return send(res, 200, social.publicView(PORT));
  }
  if (p === '/api/social/link' && m === 'POST') {
    const body = await readBody(req);
    try {
      return send(res, 200, social.setLink(body.channelId, body));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (p === '/social/threads/start') {
    try {
      return send(res, 302, '', { Location: social.threadsAuthUrl() });
    } catch (e) {
      return send(res, 400, socialPage('Chưa kết nối được', escapeHtml(e.message), false), { 'Content-Type': 'text/html; charset=utf-8' });
    }
  }
  if (p === '/api/social/threads/finish' && m === 'POST') {
    try {
      return send(res, 200, await social.threadsFinish((await readBody(req)).url));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (p === '/api/social/threads/remove' && m === 'POST') {
    social.removeThreads((await readBody(req)).userId);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/social/bluesky/connect' && m === 'POST') {
    try {
      return send(res, 200, await social.connectBluesky(await readBody(req)));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (p === '/api/social/bluesky/remove' && m === 'POST') {
    social.removeBluesky((await readBody(req)).did);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/social/disconnect' && m === 'POST') {
    social.disconnect((await readBody(req)).platform);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/social/post' && m === 'POST') {
    const body = await readBody(req);
    try {
      if (lock.get().readOnly) throw new Error('Đang ở chế độ chỉ xem (tool mở ở nơi khác) - không đăng để tránh trùng');
      const jobs = body.jobIds || [body.jobId];
      const out = { made: 0, skipped: [] };
      for (const jobId of jobs) {
        const r = social.createPosts({ ...body, jobId, captions: jobs.length > 1 ? undefined : body.captions });
        out.made += r.made;
        out.skipped.push(...r.skipped);
      }
      return send(res, 200, out);
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  mm = p.match(/^\/api\/social\/posts\/(\w+)\/(cancel|retry|manual)$/);
  if (mm && m === 'POST') {
    try {
      return send(res, 200, mm[2] === 'cancel' ? social.cancelPost(mm[1]) : mm[2] === 'manual' ? social.markManual(mm[1]) : social.retryPost(mm[1]));
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }

  if (p.startsWith('/api/')) return send(res, 404, { error: 'Không có API này' });

  // ---------- Giao diện ----------
  let file = path.join(WEB, decodeURIComponent(p));
  if (!file.startsWith(WEB + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(WEB, 'index.html');
  if (!fs.existsSync(file)) return send(res, 500, 'Thiếu thư mục web/dist');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

// ---------- Lịch tự động ----------
let refreshTimer = null;
let autoTimer = null;
let commentTimer = null;
let socialTimer = null;
function schedule() {
  const c = config.get();
  clearInterval(refreshTimer);
  clearInterval(autoTimer);
  clearInterval(commentTimer);
  clearInterval(socialTimer);
  if (lock.get().readOnly) {
    // chế độ chỉ xem: không tự upload / tự đăng bình luận để khỏi đăng trùng với máy kia
    if (c.refreshHours > 0) refreshTimer = setInterval(() => stats.refreshAll().catch(() => {}), c.refreshHours * 3600 * 1000);
    return;
  }
  if (c.autoCommentMinutes > 0) {
    commentTimer = setInterval(() => {
      uploader
        .commentTick()
        .then((r) => r.filter((x) => x.ok).length && console.log(`Da dang ${r.filter((x) => x.ok).length} binh luan ghim`))
        .catch(() => {});
    }, c.autoCommentMinutes * 60 * 1000);
  }
  if (c.refreshHours > 0) {
    refreshTimer = setInterval(() => stats.refreshAll().catch(() => {}), c.refreshHours * 3600 * 1000);
  }
  // Đa nền tảng: đăng các bài đến giờ (mỗi phút)
  socialTimer = setInterval(() => {
    social
      .tick({ readOnly: lock.get().readOnly })
      .then((r) => r.length && console.log(`Da nen tang: ${r.filter((x) => x.ok).length} bai da dang, ${r.filter((x) => !x.ok).length} loi`))
      .catch((e) => console.error('Dang da nen tang loi:', e.message));
  }, 60 * 1000);
  if (c.autoUploadMinutes > 0) {
    autoTimer = setInterval(() => {
      try {
        uploader.autoTick().catch((e) => console.error('Tự upload lỗi:', e.message));
      } catch (e) {
        console.error('Tự upload lỗi:', e.message);
      }
    }, c.autoUploadMinutes * 60 * 1000);
  }
}

function staleChannels() {
  const hours = config.get().refreshHours || 6;
  return google.listChannels().filter((ch) => {
    const s = stats.readStats(ch.id);
    return !s || !s.fetchedAt || Date.now() - new Date(s.fetchedAt).getTime() > hours * 3600 * 1000;
  });
}

const server = http.createServer((req, res) => {
  route(req, res).catch((e) => {
    console.error(e);
    if (!res.headersSent) send(res, 500, { error: e.message });
  });
});

let tries = 0;
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE' && tries < 8) {
    // Cổng bận (thường là bản tool khác đang mở) → thử cổng kế tiếp
    tries++;
    PORT = cfg.port + tries;
    server.listen(PORT, '127.0.0.1');
  } else {
    console.error(e.code === 'EADDRINUSE' ? `Các cổng ${cfg.port}-${PORT} đều bận.` : e);
    setTimeout(() => process.exit(1), 3000);
  }
});

server.on('listening', async () => {
  const url = `http://127.0.0.1:${PORT}`;
  console.log('==============================================');
  console.log(' YouTube Manager dang chay tai ' + url);
  console.log(` May: ${lock.me.host} (${process.platform === 'darwin' ? 'Mac' : process.platform === 'win32' ? 'Windows' : process.platform})`);
  console.log(' Thu muc Youtube: ' + config.get().youtubeRoot);
  console.log(' Giu cua so nay mo trong luc dung tool.');
  console.log('==============================================');
  for (const n of seedNotes) console.log(n);
  if (PORT !== cfg.port) console.log(`(Cong ${cfg.port} dang ban nen dung cong ${PORT}.)`);
  const secret = config.findClientSecret();
  if (!secret.ok) console.log('CANH BAO: ' + secret.error);
  const st = await lock.start(PORT, (s) => {
    console.log(s.readOnly ? `CHE DO CHI XEM: ${s.reason}. Tat tu upload / tu dang binh luan.` : 'Het che do chi xem - bat lai cac viec tu dong.');
    schedule();
  });
  if (st.readOnly) console.log(`CHE DO CHI XEM: ${st.reason}. Tat tu upload / tu dang binh luan.`);
  schedule();
  uploader.scan().catch(() => {});
  const stale = staleChannels();
  if (stale.length) {
    console.log(`Dang lam moi so lieu ${stale.length} kenh...`);
    (async () => {
      for (const ch of stale) await stats.refreshChannel(ch.id).catch((e) => console.log(`  ${ch.title}: ${e.message}`));
      console.log('Lam moi xong.');
    })();
  }
  // lần đầu kiểm tra bình luận ghim sau khi khởi động 1 phút
  if (config.get().autoCommentMinutes > 0) setTimeout(() => !lock.get().readOnly && uploader.commentTick().catch(() => {}), 60 * 1000);
  if (process.argv.includes('--open')) platform.openUrl(url);
});

server.listen(PORT, '127.0.0.1');
