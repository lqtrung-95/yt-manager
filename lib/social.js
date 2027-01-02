'use strict';
// Đăng đa nền tảng: Facebook Page (Reels / video dài), Instagram (Reels), TikTok (nháp hoặc đăng thẳng), Bluesky (video + phụ đề).
// Nguồn video + chữ: chính các tập trong tab Upload (upload.json). Mỗi tập có thể ghi thêm khối "social" trong upload.json:
//   "social": { "video": "clip-khong-cta.mp4", "caption": "...", "tiktok": { "caption": "..." },
//               "instagram": { "caption": "..." }, "facebook": { "caption": "...", "title": "...", "kind": "reel|video" } }
// Tài khoản / token lưu ở data/social.json (KHÔNG chia sẻ thư mục data). Lịch đăng lưu ở data/social-posts.json.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { readJson, writeJson, dataPath } = require('./store');
const mediainfo = require('./mediainfo');

const GRAPH_VER = 'v25.0';
const GRAPH = `https://graph.facebook.com/${GRAPH_VER}`;
const TT = 'https://open.tiktokapis.com/v2';
const CFG_FILE = dataPath('social.json');
const POSTS_FILE = dataPath('social-posts.json');
const LOG_FILE = dataPath('social-log.json');
const PLATFORMS = ['facebook', 'instagram', 'tiktok', 'bluesky', 'threads'];
const THREADS = 'https://graph.threads.com';
// Threads bắt địa chỉ chuyển hướng HTTPS (kể cả localhost) → dùng địa chỉ cố định này; trình duyệt sẽ báo không mở được trang,
// bạn chép địa chỉ trên thanh địa chỉ (có ?code=...) dán vào tool.
const THREADS_REDIRECT = 'https://localhost/threads-callback';
const BSKY_VIDEO = 'https://video.bsky.app';
const META_SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'business_management', 'instagram_basic', 'instagram_content_publish'];
const TT_SCOPES = ['user.info.basic', 'video.upload', 'video.publish'];

let uploaderRef = null; // gắn từ server.js (tránh vòng require)
let running = false;
const live = new Map(); // postId -> { phase, progress }
const pendingStates = new Map(); // state OAuth -> { platform, at }

// ---------------- cấu hình ----------------
function load() {
  const c = readJson(CFG_FILE, {});
  c.meta = c.meta || {};
  c.tiktok = c.tiktok || {};
  c.bluesky = c.bluesky || {};
  c.bluesky.accounts = c.bluesky.accounts || [];
  c.threads = c.threads || {};
  c.threads.accounts = c.threads.accounts || [];
  c.links = c.links || {};
  if (!c.tiktok.mode) c.tiktok.mode = 'inbox';
  return c;
}
function save(c) {
  writeJson(CFG_FILE, c);
}
const mask = (s) => (s ? `${String(s).slice(0, 4)}…${String(s).slice(-3)}` : '');

function publicView(port) {
  const c = load();
  const base = `http://localhost:${port}`;
  return {
    redirect: { meta: `${base}/social/meta/callback`, tiktok: `${base}/social/tiktok/callback` },
    meta: {
      appId: c.meta.appId || '',
      configId: c.meta.configId || '',
      hasSecret: !!c.meta.appSecret,
      connected: !!(c.meta.pages && c.meta.pages.length),
      userName: c.meta.userName || null,
      userExpiresAt: c.meta.userExpiresAt || null,
      connectedAt: c.meta.connectedAt || null,
      pages: (c.meta.pages || []).map((p) => ({ id: p.id, name: p.name, picture: p.picture || null, ig: p.ig || null }))
    },
    tiktok: {
      clientKey: c.tiktok.clientKey ? mask(c.tiktok.clientKey) : '',
      hasKey: !!c.tiktok.clientKey,
      hasSecret: !!c.tiktok.clientSecret,
      mode: c.tiktok.mode,
      audited: !!c.tiktok.audited,
      accounts: (c.tiktok.accounts || []).map((a) => ({ openId: a.openId, name: a.name, avatar: a.avatar || null, refreshExpiresAt: a.refreshExpiresAt || null }))
    },
    bluesky: {
      accounts: c.bluesky.accounts.map((a) => ({ did: a.did, handle: a.handle, name: a.name || a.handle, avatar: a.avatar || null, connectedAt: a.connectedAt || null }))
    },
    threads: {
      appId: c.threads.appId || '',
      hasSecret: !!c.threads.appSecret,
      redirect: THREADS_REDIRECT,
      accounts: c.threads.accounts.map((a) => ({ userId: a.userId, username: a.username, name: a.name || a.username, expiresAt: a.expiresAt || null }))
    },
    links: c.links
  };
}

function updateConfig(body) {
  const c = load();
  if (body.meta) {
    if (typeof body.meta.appId === 'string') c.meta.appId = body.meta.appId.trim();
    if (typeof body.meta.appSecret === 'string' && body.meta.appSecret.trim()) c.meta.appSecret = body.meta.appSecret.trim();
    if (typeof body.meta.configId === 'string') c.meta.configId = body.meta.configId.trim();
  }
  if (body.threads) {
    if (typeof body.threads.appId === 'string') c.threads.appId = body.threads.appId.trim();
    if (typeof body.threads.appSecret === 'string' && body.threads.appSecret.trim()) c.threads.appSecret = body.threads.appSecret.trim();
  }
  if (body.tiktok) {
    if (typeof body.tiktok.clientKey === 'string' && body.tiktok.clientKey.trim()) c.tiktok.clientKey = body.tiktok.clientKey.trim();
    if (typeof body.tiktok.clientSecret === 'string' && body.tiktok.clientSecret.trim()) c.tiktok.clientSecret = body.tiktok.clientSecret.trim();
    if (['inbox', 'direct'].includes(body.tiktok.mode)) c.tiktok.mode = body.tiktok.mode;
    if (typeof body.tiktok.audited === 'boolean') c.tiktok.audited = body.tiktok.audited;
  }
  save(c);
}

// Gắn kênh YouTube → Page Facebook / tài khoản Instagram / TikTok
function setLink(channelId, patch) {
  if (!channelId) throw new Error('Thiếu kênh');
  const c = load();
  const cur = c.links[channelId] || {};
  for (const k of PLATFORMS) if (patch[k] !== undefined) cur[k] = patch[k] || null;
  c.links[channelId] = cur;
  save(c);
  return cur;
}

function disconnect(platform) {
  const c = load();
  if (platform === 'meta') c.meta = { appId: c.meta.appId, appSecret: c.meta.appSecret, configId: c.meta.configId };
  if (platform === 'tiktok') c.tiktok = { clientKey: c.tiktok.clientKey, clientSecret: c.tiktok.clientSecret, mode: c.tiktok.mode, audited: c.tiktok.audited };
  if (platform === 'bluesky') c.bluesky = { accounts: [] };
  if (platform === 'threads') c.threads = { appId: c.threads.appId, appSecret: c.threads.appSecret, accounts: [] };
  save(c);
}

// ---------------- HTTP ----------------
async function jfetch(url, opts = {}, what = 'API') {
  const res = await fetch(url, opts);
  const text = await res.text();
  let j = null;
  try {
    j = text ? JSON.parse(text) : {};
  } catch (e) {
    j = { raw: text };
  }
  const e = j && j.error;
  const isErr = !res.ok || (e && typeof e === 'object' && e.code !== undefined && e.code !== 'ok' && e.code !== 0) || typeof e === 'string';
  if (isErr) {
    const eo = e && typeof e === 'object' ? e : {};
    const dbg = j && j.debug_info && typeof j.debug_info === 'object' ? j.debug_info : {};
    const msg = eo.error_user_msg || eo.message || eo.description || j.error_description || (dbg.message ? `${dbg.type ? dbg.type + ': ' : ''}${dbg.message}` : '') || (typeof e === 'string' ? (j.message ? `${j.message} [${e}]` : e) : '') || j.raw || `HTTP ${res.status}`;
    const ex = new Error(`${what}: ${msg}${eo.code && eo.code !== 'ok' ? ` (${eo.code})` : ''}`);
    ex.status = res.status;
    ex.body = j;
    throw ex;
  }
  return j;
}
const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();

// ---------------- OAuth: Meta (Facebook Page + Instagram) ----------------
function newState(platform, extra = {}) {
  const s = crypto.randomBytes(12).toString('hex');
  pendingStates.set(s, { platform, at: Date.now(), ...extra });
  for (const [k, v] of pendingStates) if (Date.now() - v.at > 30 * 60 * 1000) pendingStates.delete(k);
  return s;
}
function checkState(s, platform) {
  const v = pendingStates.get(s);
  pendingStates.delete(s);
  if (!v || v.platform !== platform) throw new Error('Phiên đăng nhập hết hạn hoặc không khớp - bấm Kết nối lại');
  return v;
}

function metaAuthUrl(port) {
  const c = load();
  if (!c.meta.appId || !c.meta.appSecret) throw new Error('Chưa nhập App ID / App Secret của Meta (tab Đa nền tảng → Cài đặt)');
  return `https://www.facebook.com/${GRAPH_VER}/dialog/oauth?${qs({
    client_id: c.meta.appId,
    redirect_uri: publicView(port).redirect.meta,
    state: newState('meta'),
    // Facebook Login for Business: nếu đã tạo "Configuration" thì dùng config_id, không thì xin quyền bằng scope
    ...(c.meta.configId ? { config_id: c.meta.configId, override_default_response_type: 'true' } : { scope: META_SCOPES.join(',') }),
    response_type: 'code'
  })}`;
}

async function metaCallback(params, port) {
  if (params.error) throw new Error(params.error_description || params.error);
  checkState(params.state, 'meta');
  const c = load();
  const redirect = publicView(port).redirect.meta;
  const short = await jfetch(`${GRAPH}/oauth/access_token?${qs({ client_id: c.meta.appId, client_secret: c.meta.appSecret, redirect_uri: redirect, code: params.code })}`, {}, 'Đổi mã đăng nhập');
  const long = await jfetch(`${GRAPH}/oauth/access_token?${qs({ grant_type: 'fb_exchange_token', client_id: c.meta.appId, client_secret: c.meta.appSecret, fb_exchange_token: short.access_token })}`, {}, 'Đổi token dài hạn');
  const me = await jfetch(`${GRAPH}/me?${qs({ fields: 'id,name', access_token: long.access_token })}`, {}, 'Đọc tài khoản');
  // Page token lấy từ user token dài hạn thì không hết hạn
  const pages = [];
  let url = `${GRAPH}/me/accounts?${qs({ fields: 'id,name,access_token,picture{url},instagram_business_account{id,username,profile_picture_url}', limit: 100, access_token: long.access_token })}`;
  while (url) {
    const r = await jfetch(url, {}, 'Đọc danh sách Page');
    for (const p of r.data || []) {
      const ig = p.instagram_business_account;
      pages.push({ id: p.id, name: p.name, token: p.access_token, picture: p.picture && p.picture.data ? p.picture.data.url : null, ig: ig ? { id: ig.id, username: ig.username || null, picture: ig.profile_picture_url || null } : null });
    }
    url = r.paging && r.paging.next;
  }
  if (!pages.length) throw new Error('Tài khoản này chưa quản lý Facebook Page nào (hoặc chưa tích chọn Page khi cấp quyền). Tạo Page trước rồi kết nối lại, nhớ chọn đủ Page.');
  c.meta.userToken = long.access_token;
  c.meta.userName = me.name;
  c.meta.userExpiresAt = long.expires_in ? new Date(Date.now() + long.expires_in * 1000).toISOString() : null;
  c.meta.pages = pages;
  c.meta.connectedAt = new Date().toISOString();
  save(c);
  return { name: me.name, pages: pages.length, ig: pages.filter((p) => p.ig).length };
}

// ---------------- OAuth: TikTok ----------------
function tiktokAuthUrl(port) {
  const c = load();
  if (!c.tiktok.clientKey || !c.tiktok.clientSecret) throw new Error('Chưa nhập Client key / Client secret của TikTok (tab Đa nền tảng → Cài đặt)');
  // App kiểu Desktop (redirect localhost) bắt buộc PKCE; TikTok tính code_challenge = SHA256(verifier) dạng hex
  const verifier = crypto.randomBytes(32).toString('base64url').replace(/[^A-Za-z0-9]/g, '').slice(0, 64);
  const challenge = crypto.createHash('sha256').update(verifier).digest('hex');
  return `https://www.tiktok.com/v2/auth/authorize/?${qs({
    client_key: c.tiktok.clientKey,
    // video.publish chỉ xin khi bật Đăng thẳng (app chưa bật Direct Post mà xin quyền này thì TikTok báo lỗi)
    scope: (c.tiktok.mode === 'direct' ? TT_SCOPES : TT_SCOPES.filter((x) => x !== 'video.publish')).join(','),
    response_type: 'code',
    redirect_uri: publicView(port).redirect.tiktok,
    state: newState('tiktok', { verifier }),
    code_challenge: challenge,
    code_challenge_method: 'S256'
  })}`;
}

async function tiktokToken(form) {
  const c = load();
  const r = await jfetch(`${TT}/oauth/token/`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: qs({ client_key: c.tiktok.clientKey, client_secret: c.tiktok.clientSecret, ...form }) }, 'TikTok token');
  if (!r.access_token) throw new Error(`TikTok token: ${r.error_description || r.error || 'không nhận được token'}`);
  return r;
}

async function tiktokCallback(params, port) {
  if (params.error) throw new Error(params.error_description || params.error);
  const st = checkState(params.state, 'tiktok');
  const t = await tiktokToken({ code: params.code, grant_type: 'authorization_code', redirect_uri: publicView(port).redirect.tiktok, code_verifier: st.verifier });
  const info = await jfetch(`${TT}/user/info/?fields=open_id,display_name,avatar_url`, { headers: { Authorization: `Bearer ${t.access_token}` } }, 'TikTok user');
  const u = (info.data && info.data.user) || {};
  const c = load();
  const acc = {
    openId: t.open_id || u.open_id,
    name: u.display_name || 'TikTok',
    avatar: u.avatar_url || null,
    accessToken: t.access_token,
    refreshToken: t.refresh_token,
    expiresAt: new Date(Date.now() + (t.expires_in || 86400) * 1000).toISOString(),
    refreshExpiresAt: new Date(Date.now() + (t.refresh_expires_in || 365 * 86400) * 1000).toISOString(),
    scope: t.scope || ''
  };
  c.tiktok.accounts = (c.tiktok.accounts || []).filter((a) => a.openId !== acc.openId).concat(acc);
  save(c);
  return { name: acc.name };
}

async function tiktokAccess(openId) {
  const c = load();
  const a = (c.tiktok.accounts || []).find((x) => x.openId === openId);
  if (!a) throw new Error('Tài khoản TikTok chưa kết nối');
  if (new Date(a.expiresAt).getTime() > Date.now() + 5 * 60 * 1000) return a.accessToken;
  if (a.refreshExpiresAt && new Date(a.refreshExpiresAt).getTime() < Date.now()) throw new Error('Token TikTok hết hạn - bấm Kết nối TikTok lại');
  const t = await tiktokToken({ grant_type: 'refresh_token', refresh_token: a.refreshToken });
  a.accessToken = t.access_token;
  a.refreshToken = t.refresh_token || a.refreshToken;
  a.expiresAt = new Date(Date.now() + (t.expires_in || 86400) * 1000).toISOString();
  if (t.refresh_expires_in) a.refreshExpiresAt = new Date(Date.now() + t.refresh_expires_in * 1000).toISOString();
  save(c);
  return a.accessToken;
}

// ---------------- chữ cho từng nền tảng ----------------
const YT_ONLY = /(youtube|youtu\.be|subscribe|đăng ký kênh|dang ky kenh|bấm chuông|nhấn chuông|chapters?:|chương:|^\s*\d{1,2}:\d{2}(:\d{2})?\s|playlist|cc\b|phụ đề|subtitles? in)/i;

function readSpec(job) {
  try {
    return JSON.parse(fs.readFileSync(job.file, 'utf8').replace(/^﻿/, ''));
  } catch (e) {
    return {};
  }
}

function hashtagsOf(job) {
  const fromDesc = (job.description || '').match(/#[\p{L}\p{N}_]+/gu) || [];
  const fromTags = (job.tags || []).map((t) => '#' + String(t).replace(/[^\p{L}\p{N}_]/gu, '')).filter((t) => t.length > 2);
  const seen = new Set();
  return [...fromDesc, ...fromTags].filter((h) => {
    const k = h.toLowerCase();
    if (k === '#shorts' || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function cleanDescription(desc) {
  return String(desc || '')
    .split(/\r?\n/)
    .filter((l) => !YT_ONLY.test(l) && !/^\s*#[\p{L}\p{N}_]+(\s+#[\p{L}\p{N}_]+)*\s*$/u.test(l))
    .join('\n')
    .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function firstParagraph(s, max) {
  const p = (String(s).split(/\n\s*\n/)[0] || '').trim();
  return p.length > max ? p.slice(0, max - 1).trimEnd() + '…' : p;
}

function defaultCaptions(job) {
  const spec = readSpec(job);
  const soc = spec.social || {};
  const tags = hashtagsOf(job);
  const desc = cleanDescription(job.description);
  const title = (job.title || '').replace(/\s*#shorts\b/gi, '').trim();
  const base = soc.caption || null;
  const fb = (soc.facebook && soc.facebook.caption) || base || [title, desc, tags.slice(0, 5).join(' ')].filter(Boolean).join('\n\n');
  const ig = (soc.instagram && soc.instagram.caption) || base || [title, firstParagraph(desc, 400), tags.slice(0, 15).join(' ')].filter(Boolean).join('\n\n');
  const tt = (soc.tiktok && soc.tiktok.caption) || base || [title, tags.slice(0, 6).join(' ')].filter(Boolean).join('\n\n');
  // Bluesky: tối đa 300 ký tự (grapheme) → tiêu đề + 3 hashtag
  const bs = (soc.bluesky && soc.bluesky.caption) || base || [title, tags.slice(0, 3).join(' ')].filter(Boolean).join('\n\n');
  // Threads: bài chữ + link YouTube (link thêm lúc đăng, khi video đã có trên YouTube); 1 hashtag = chủ đề
  const th = (soc.threads && soc.threads.caption) || base || [title, firstParagraph(desc, 200)].filter(Boolean).join('\n\n');
  return {
    facebook: fb.slice(0, 5000),
    instagram: ig.slice(0, 2200),
    tiktok: tt.slice(0, 2200),
    bluesky: clipGraphemes(bs, 300),
    threads: clipThreads(th, 440),
    threadsTopic: (soc.threads && soc.threads.topic) || (tags[0] ? tags[0].replace(/^#/, '') : ''),
    fbTitle: (soc.facebook && soc.facebook.title) || title.slice(0, 250),
    fbKind: (soc.facebook && soc.facebook.kind) || (job.short ? 'reel' : 'video')
  };
}

function videoFor(job) {
  const spec = readSpec(job);
  const v = spec.social && spec.social.video ? path.resolve(job.folder, spec.social.video) : null;
  if (v && fs.existsSync(v)) return { path: v, clean: true };
  return { path: job.videoPath, clean: false };
}

// ---------------- giới hạn video từng nền tảng ----------------
// Kiểm tra TRƯỚC khi tải lên để không mất công tải cả file rồi mới bị từ chối.
// problems = chắc chắn bị từ chối (chặn đăng); warnings = có thể vẫn qua nhưng nên biết.
const MB = 1024 * 1024;
const TT_DEFAULT_MAX = 600; // TikTok: mỗi tài khoản 180-600 giây (creator_info); chưa biết thì tạm 10 phút

function tiktokMax(openId) {
  const a = ((load().tiktok.accounts || []).find((x) => x.openId === openId)) || {};
  return a.maxSec ? { sec: a.maxSec, known: true } : { sec: TT_DEFAULT_MAX, known: false };
}

function checkVideo(platform, file, { fbKind, ttOpenId, ttMode } = {}) {
  const problems = [];
  const warnings = [];
  if (platform === 'threads') return { problems, warnings: ['Threads đăng bài chữ + link YouTube (không tải video) - đăng khi video YouTube đã công khai'], info: null };
  let mi;
  try {
    mi = mediainfo.info(file);
  } catch (e) {
    return { problems: ['Không đọc được file video'], warnings, info: null };
  }
  const d = mi.duration;
  const dur = mediainfo.fmtDur(d);
  const vertical = mi.width && mi.height ? mi.height > mi.width : null;
  if (d == null) warnings.push('Không đọc được độ dài video - nền tảng có thể từ chối nếu quá dài');
  if (platform === 'facebook') {
    if (fbKind === 'reel') {
      if (d != null && (d < 3 || d > 90)) problems.push(`Facebook Reel chỉ nhận 3 giây - 90 giây (video dài ${dur}) - đổi sang "Video" để đăng bản dài`);
      if (vertical === false) warnings.push('Reel nên là video dọc 9:16');
    } else {
      if (d != null && d > 40 * 60) warnings.push(`Video dài ${dur}: Meta có thể từ chối video trên 40 phút`);
      if (mi.size > 10 * 1024 * MB) problems.push('Facebook không nhận file trên 10 GB');
    }
  } else if (platform === 'instagram') {
    if (d != null && (d < 3 || d > 15 * 60)) problems.push(`Instagram Reels chỉ nhận 3 giây - 15 phút (video dài ${dur}) - đăng một bản cắt ngắn`);
    if (mi.size > 300 * MB) problems.push(`Instagram chỉ nhận file tối đa 300 MB (file ${Math.round(mi.size / MB)} MB) - xuất lại nhẹ hơn`);
    if (vertical === false) warnings.push('Video ngang sẽ có viền trống trên Instagram - nên dùng bản dọc 9:16');
    if (d != null && d > 90) warnings.push('Reel dài hơn 90 giây không hiện trong mục Reels của Instagram');
  } else if (platform === 'bluesky') {
    if (mi.size > 300000000) problems.push(`Bluesky chỉ nhận file tối đa 300 MB (file ${Math.round(mi.size / MB)} MB) - xuất lại nhẹ hơn`);
    if (d != null && d > 600) problems.push(`Bluesky chỉ nhận video tối đa 10 phút (video dài ${dur}) - đăng một bản cắt ngắn`);
  } else if (platform === 'tiktok') {
    const max = tiktokMax(ttOpenId);
    if (mi.size > 4 * 1024 * MB) problems.push('TikTok không nhận file trên 4 GB');
    if (d != null && d < 3) problems.push('TikTok cần video ít nhất 3 giây');
    if (d != null && d > max.sec) {
      const msg = `TikTok: tài khoản này đăng tối đa ${mediainfo.fmtDur(max.sec)}${max.known ? '' : ' (ước tính)'}, video dài ${dur} - đăng một bản cắt ngắn`;
      // hộp thư (inbox): bạn còn sửa trong app trước khi đăng → chỉ cảnh báo; đăng thẳng thì chặn
      if (ttMode === 'direct' && max.known) problems.push(msg);
      else warnings.push(msg);
    }
    if (vertical === false) warnings.push('Video ngang sẽ có viền đen trên TikTok - nên dùng bản dọc 9:16');
  }
  return { problems, warnings, info: { duration: d, width: mi.width, height: mi.height, size: mi.size } };
}

// ---------------- danh sách tập + lịch đăng ----------------
function loadPosts() {
  return readJson(POSTS_FILE, []);
}
function savePosts(list) {
  writeJson(POSTS_FILE, list);
}
function patchPost(id, patch) {
  const list = loadPosts();
  const p = list.find((x) => x.id === id);
  if (p) Object.assign(p, patch, { updatedAt: new Date().toISOString() });
  savePosts(list);
  return p;
}
function appendLog(e) {
  const log = readJson(LOG_FILE, []);
  log.unshift({ at: new Date().toISOString(), ...e });
  writeJson(LOG_FILE, log.slice(0, 500));
}

function targetsFor(channelId) {
  const c = load();
  const l = c.links[channelId] || {};
  const pages = c.meta.pages || [];
  const fbPage = pages.find((p) => p.id === l.facebook) || null;
  const igPage = pages.find((p) => p.ig && p.ig.id === l.instagram) || null;
  const tt = (c.tiktok.accounts || []).find((a) => a.openId === l.tiktok) || null;
  const bs = c.bluesky.accounts.find((a) => a.did === l.bluesky) || null;
  const th = c.threads.accounts.find((a) => a.userId === l.threads) || null;
  return {
    threads: th ? { id: th.userId, name: '@' + th.username } : null,
    bluesky: bs ? { id: bs.did, name: '@' + bs.handle } : null,
    facebook: fbPage ? { id: fbPage.id, name: fbPage.name } : null,
    instagram: igPage ? { id: igPage.ig.id, name: '@' + (igPage.ig.username || igPage.name), pageId: igPage.id } : null,
    tiktok: tt ? { id: tt.openId, name: tt.name } : null
  };
}

function candidates() {
  if (!uploaderRef) return [];
  const posts = loadPosts();
  return uploaderRef
    .listJobs()
    .filter((j) => j.videoPath && !j.hiddenReason && j.channelId)
    // Anna / Nam: Shorts series cũ (thư mục EP..) đăng MXH không hiệu quả → chỉ hiện Shorts series hài mới (S01E..)
    .filter((j) => !(j.short && oldSeriesShort(j)))
    .map((j) => {
      const v = videoFor(j);
      return {
        id: j.id,
        title: j.title,
        channelId: j.channelId,
        channelTitle: j.channelTitle,
        folderName: j.folderName,
        short: !!j.short,
        ...episodeOrder(j, v.path),
        status: j.status,
        publishAt: j.publishAt,
        ytVideoId: j.result && j.result.videoId ? j.result.videoId : null,
        videoSize: j.videoSize,
        cleanVideo: v.clean,
        captions: defaultCaptions(j),
        targets: targetsFor(j.channelId),
        checks: checksFor(j, v.path),
        posts: posts.filter((p) => p.jobId === j.id).map((p) => ({ id: p.id, platform: p.platform, status: p.status, at: p.at, url: p.url || null, error: p.error || null }))
      };
    });
}

// Thứ tự trong danh sách: theo tập (S01E02 / EP07), trong tập thì video dài trước rồi Short theo số thứ tự
// (ShortN trong tên file, hoặc thư mục shorts/S03, hoặc tên file "S03 ...")
function episodeOrder(j, file) {
  const parts = String(j.folder || '').split(/[\\/]/);
  let episode = null;
  for (const x of parts) {
    const m = x.match(/^S(\d{1,2})E(\d{1,3})/i);
    if (m) {
      episode = `S${m[1].padStart(2, '0')}E${m[2].padStart(3, '0')}`;
      break;
    }
    const e = x.match(/^EP(\d{1,3})/i);
    if (e) {
      episode = `EP${e[1].padStart(3, '0')}`;
      break;
    }
  }
  let order = 0;
  if (j.short) {
    const name = path.basename(file || j.videoPath || '');
    const m = name.match(/short\s*-?(\d+)/i) || name.match(/^S(\d+)\b/i);
    const si = parts.findIndex((x) => /^shorts$/i.test(x));
    const f = si >= 0 && parts[si + 1] ? parts[si + 1].match(/^S(\d+)$/i) : null;
    order = m ? Number(m[1]) : f ? Number(f[1]) : 99;
  }
  return { episode, order };
}

// thư mục gốc của kênh Anna / Nam (khớp cả khi job không gắn studio)
const NEW_SERIES_ONLY = ['anna-learn-chinese', 'learn-japanese'];
function oldSeriesShort(j) {
  const parts = String(j.folder || '').split(/[\\/]/);
  if (!parts.some((x) => NEW_SERIES_ONLY.includes(x.toLowerCase()))) return false;
  if (parts.some((x) => /^S\d{2}E\d{2}/i.test(x))) return false;
  return parts.some((x) => /^EP\d+/i.test(x));
}

function checksFor(job, file, fbKindOverride) {
  if (!file || !fs.existsSync(file)) return null;
  const t = targetsFor(job.channelId);
  const c = load();
  const caps = defaultCaptions(job);
  const out = {};
  for (const pf of PLATFORMS) out[pf] = checkVideo(pf, file, { fbKind: fbKindOverride || caps.fbKind, ttOpenId: t.tiktok && t.tiktok.id, ttMode: c.tiktok.mode });
  // Facebook: kết quả cho cả 2 kiểu để giao diện đổi Reel / Video thường là thấy ngay
  out.facebookReel = checkVideo('facebook', file, { fbKind: 'reel' });
  out.facebookVideo = checkVideo('facebook', file, { fbKind: 'video' });
  return out;
}

// Tạo lịch đăng cho 1 tập. at = null → đăng ngay; 'youtube' → cùng giờ công chiếu YouTube.
function createPosts(body) {
  const job = uploaderRef && uploaderRef.findJob(body.jobId);
  if (!job) throw new Error('Không thấy tập này (bấm Quét lại ở tab Upload)');
  const caps = { ...defaultCaptions(job), ...(body.captions || {}) };
  const targets = targetsFor(job.channelId);
  let at = body.at === 'youtube' ? job.publishAt || null : body.at || null;
  if (at && Number.isNaN(new Date(at).getTime())) throw new Error('Giờ đăng không hợp lệ');
  if (at && new Date(at).getTime() < Date.now() + 60 * 1000) at = null;
  const list = loadPosts();
  const made = [];
  const skipped = [];
  for (const pf of body.platforms || []) {
    if (!PLATFORMS.includes(pf)) continue;
    const t = targets[pf];
    if (!t) {
      skipped.push(`${pf}: kênh này chưa gắn tài khoản`);
      continue;
    }
    const chk = checkVideo(pf, videoFor(job).path, { fbKind: body.fbKind || caps.fbKind, ttOpenId: t.id, ttMode: load().tiktok.mode });
    if (chk.problems.length) {
      skipped.push(`${pf}: ${chk.problems.join('; ')}`);
      continue;
    }
    if (list.some((p) => p.jobId === job.id && p.platform === pf && p.target === t.id && !['error', 'cancelled'].includes(p.status))) {
      skipped.push(`${pf}: đã có lịch / đã đăng`);
      continue;
    }
    const post = {
      id: crypto.randomBytes(6).toString('hex'),
      jobId: job.id,
      title: job.title,
      channelId: job.channelId,
      platform: pf,
      target: t.id,
      targetName: t.name,
      pageId: t.pageId || null,
      caption: pf === 'bluesky' ? clipGraphemes(caps.bluesky || '', 300) : pf === 'threads' ? clipThreads(caps.threads || '', 440) : caps[pf],
      topic: pf === 'threads' ? caps.threadsTopic || null : undefined,
      fbTitle: caps.fbTitle,
      fbKind: body.fbKind || caps.fbKind,
      warnings: chk.warnings.length ? chk.warnings : undefined,
      at,
      status: 'scheduled',
      createdAt: new Date().toISOString()
    };
    list.push(post);
    made.push(post);
  }
  savePosts(list);
  if (made.length) setTimeout(() => tick().catch(() => {}), 200);
  return { made: made.length, skipped };
}

function cancelPost(id) {
  const p = loadPosts().find((x) => x.id === id);
  if (!p) throw new Error('Không có bài này');
  if (!['scheduled', 'error'].includes(p.status)) throw new Error('Bài đang đăng hoặc đã đăng, không huỷ được ở đây');
  return patchPost(id, { status: 'cancelled' });
}

// Bạn đã tự đăng bài này bằng tay (app / web) → đánh dấu Đã đăng để tool thôi thử và ẩn khỏi danh sách cần đăng
function markManual(id) {
  const p = loadPosts().find((x) => x.id === id);
  if (!p) throw new Error('Không có bài này');
  if (p.status === 'posting') throw new Error('Bài đang được đăng, chờ xong rồi hãy đánh dấu');
  if (p.status === 'done') return p;
  return patchPost(id, { status: 'done', error: null, note: 'Đã đăng tay', manual: true, doneAt: new Date().toISOString() });
}

function retryPost(id) {
  const p = loadPosts().find((x) => x.id === id);
  if (!p) throw new Error('Không có bài này');
  if (!['error', 'cancelled'].includes(p.status)) throw new Error('Chỉ đăng lại được bài lỗi / đã huỷ');
  const r = patchPost(id, { status: 'scheduled', at: null, error: null });
  setTimeout(() => tick().catch(() => {}), 200);
  return r;
}

function listPosts() {
  return loadPosts()
    .filter((p) => p.status !== 'cancelled' || Date.now() - new Date(p.updatedAt || p.createdAt).getTime() < 3 * 86400 * 1000)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 300)
    .map((p) => ({ ...p, live: live.get(p.id) || null }));
}

// ---------------- đăng: Facebook ----------------
function pageToken(pageId) {
  const p = (load().meta.pages || []).find((x) => x.id === pageId);
  if (!p) throw new Error('Page Facebook chưa kết nối (bấm Kết nối Facebook/Instagram lại)');
  return p.token;
}

async function ruploadFile(url, token, file, extraHeaders = {}) {
  const buf = fs.readFileSync(file);
  return jfetch(url, { method: 'POST', headers: { Authorization: `OAuth ${token}`, offset: '0', file_size: String(buf.length), ...extraHeaders }, body: buf }, 'Tải video lên Meta');
}

async function postFacebook(post, file) {
  const token = pageToken(post.target);
  const at = post.at ? Math.floor(new Date(post.at).getTime() / 1000) : null;
  if (post.fbKind === 'reel') {
    live.set(post.id, { phase: 'Khởi tạo Reel' });
    const start = await jfetch(`${GRAPH}/${post.target}/video_reels?${qs({ upload_phase: 'start', access_token: token })}`, { method: 'POST' }, 'Facebook Reel');
    live.set(post.id, { phase: 'Đang tải video' });
    await ruploadFile(start.upload_url || `https://rupload.facebook.com/video-upload/${GRAPH_VER}/${start.video_id}`, token, file);
    live.set(post.id, { phase: 'Đăng Reel' });
    await jfetch(
      `${GRAPH}/${post.target}/video_reels?${qs({ upload_phase: 'finish', video_id: start.video_id, video_state: at ? 'SCHEDULED' : 'PUBLISHED', scheduled_publish_time: at || undefined, description: post.caption, access_token: token })}`,
      { method: 'POST' },
      'Facebook Reel'
    );
    return { remoteId: start.video_id, url: `https://www.facebook.com/reel/${start.video_id}`, nativeScheduled: !!at };
  }
  const c = load();
  if (c.meta.appId && c.meta.userToken) {
    const handle = await resumableUpload(post, file, c.meta.appId, c.meta.userToken);
    live.set(post.id, { phase: 'Đăng video lên Page' });
    const r = await jfetch(
      `${GRAPH}/${post.target}/videos`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: qs({
          access_token: token,
          title: post.fbTitle || post.title || '',
          description: post.caption || '',
          fbuploader_video_file_chunk: handle,
          published: at ? 'false' : undefined,
          scheduled_publish_time: at || undefined
        })
      },
      'Facebook video'
    );
    return { remoteId: r.id, url: `https://www.facebook.com/${post.target}/videos/${r.id}`, nativeScheduled: !!at };
  }
  // dự phòng (chưa có App ID / user token): gửi cả file một lần - chỉ hợp file nhỏ
  if (fs.statSync(file).size > 1024 * MB) throw new Error('Video trên 1 GB cần kết nối lại Facebook (để tool tải chia nhỏ được)');
  live.set(post.id, { phase: 'Đang tải video dài' });
  const form = new FormData();
  form.append('access_token', token);
  form.append('title', post.fbTitle || post.title || '');
  form.append('description', post.caption || '');
  if (at) {
    form.append('published', 'false');
    form.append('scheduled_publish_time', String(at));
  }
  form.append('source', new Blob([fs.readFileSync(file)], { type: 'video/mp4' }), path.basename(file));
  const r = await jfetch(`https://graph-video.facebook.com/${GRAPH_VER}/${post.target}/videos`, { method: 'POST', body: form }, 'Facebook video');
  return { remoteId: r.id, url: `https://www.facebook.com/${post.target}/videos/${r.id}`, nativeScheduled: !!at };
}

// Resumable Upload API của Meta: tải file theo luồng (không nạp cả video vào RAM), rớt mạng thì hỏi Meta đã nhận tới đâu rồi gửi tiếp.
async function resumableUpload(post, file, appId, userToken) {
  const size = fs.statSync(file).size;
  live.set(post.id, { phase: 'Mở phiên tải lên Meta' });
  const sess = await jfetch(
    `${GRAPH}/${appId}/uploads?${qs({ file_name: path.basename(file), file_length: size, file_type: 'video/mp4', access_token: userToken })}`,
    { method: 'POST' },
    'Mở phiên tải lên Meta'
  );
  const url = `${GRAPH}/${sess.id}`;
  const auth = { Authorization: `OAuth ${userToken}` };
  let offset = 0;
  let lastErr = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    if (attempt) {
      await sleep(3000 * attempt);
      try {
        const st = await jfetch(url, { headers: auth }, 'Hỏi tiến độ tải lên Meta');
        offset = Number(st.file_offset) || 0;
      } catch (e) {
        lastErr = e;
        continue;
      }
    }
    live.set(post.id, { phase: `Đang tải video lên Meta${offset ? ` (tiếp từ ${Math.round((offset / size) * 100)}%)` : ''}`, progress: offset / size });
    const { Readable } = require('stream');
    const stream = fs.createReadStream(file, { start: offset, highWaterMark: 4 * MB });
    let sent = offset;
    stream.on('data', (ch) => {
      sent += ch.length;
      live.set(post.id, { phase: `Đang tải video lên Meta (${Math.round((sent / size) * 100)}%)`, progress: sent / size });
    });
    try {
      const r = await jfetch(
        url,
        { method: 'POST', headers: { ...auth, file_offset: String(offset), 'Content-Length': String(size - offset) }, body: Readable.toWeb(stream), duplex: 'half' },
        'Tải video lên Meta'
      );
      if (r.h) return r.h;
      lastErr = new Error('Meta không trả về mã file sau khi tải');
    } catch (e) {
      stream.destroy();
      lastErr = e;
      if (e.status && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429) break; // lỗi quyền / tham số: thử lại cũng vậy
    }
  }
  throw lastErr || new Error('Tải video lên Meta thất bại');
}

// ---------------- đăng: Instagram ----------------
async function postInstagram(post, file) {
  const token = pageToken(post.pageId);
  live.set(post.id, { phase: 'Khởi tạo Reel Instagram' });
  // Meta hay trả HTTP 400 nếu tải file ngay sau khi vừa tạo khung Reel (khung chưa sẵn sàng).
  // Nên: đợi vài giây trước khi tải; lỗi thì đợi lâu dần rồi thử lại; 2 lần lỗi liền thì tạo khung mới.
  const newContainer = () => jfetch(`${GRAPH}/${post.target}/media?${qs({ media_type: 'REELS', upload_type: 'resumable', caption: post.caption, share_to_feed: 'true', access_token: token })}`, { method: 'POST' }, 'Instagram');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let cont = await newContainer();
  let lastErr = null;
  for (let attempt = 1; attempt <= 5; attempt++) {
    live.set(post.id, { phase: attempt === 1 ? 'Đang tải video' : `Đang tải video (thử lại lần ${attempt})` });
    await sleep(attempt === 1 ? 4000 : Math.min(60000, 8000 * attempt));
    try {
      await ruploadFile(cont.uri || `https://rupload.facebook.com/ig-api-upload/${GRAPH_VER}/${cont.id}`, token, file);
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
      // Meta chỉ báo chung chung "ProcessingFailedError" → hỏi trạng thái khung Reel để biết lý do thật
      try {
        const st = await jfetch(`${GRAPH}/${cont.id}?${qs({ fields: 'status_code,status', access_token: token })}`, {}, 'Instagram');
        if (st && (st.status || st.status_code)) e.message += ` · Instagram: ${[st.status_code, st.status].filter(Boolean).join(' - ')}`;
      } catch (e2) {
        e.message += ` · (không đọc được trạng thái: ${e2.message})`;
      }
      const retriable = !e.status || e.status >= 500 || e.status === 400 || e.status === 408 || e.status === 429;
      if (!retriable) throw e;
      if (attempt % 2 === 0 && attempt < 5) cont = await newContainer();
    }
  }
  if (lastErr) throw lastErr;
  // chờ Instagram xử lý video (thường 30 giây – vài phút)
  for (let i = 0; i < 90; i++) {
    const st = await jfetch(`${GRAPH}/${cont.id}?${qs({ fields: 'status_code,status', access_token: token })}`, {}, 'Instagram');
    live.set(post.id, { phase: `Instagram đang xử lý (${st.status_code || '…'})` });
    if (st.status_code === 'FINISHED') break;
    if (st.status_code === 'ERROR' || st.status_code === 'EXPIRED') throw new Error(`Instagram từ chối video: ${st.status || st.status_code}`);
    await sleep(10000);
    if (i === 89) throw new Error('Instagram xử lý quá 15 phút - thử đăng lại sau');
  }
  live.set(post.id, { phase: 'Đăng' });
  const pub = await jfetch(`${GRAPH}/${post.target}/media_publish?${qs({ creation_id: cont.id, access_token: token })}`, { method: 'POST' }, 'Instagram');
  let url = null;
  try {
    url = (await jfetch(`${GRAPH}/${pub.id}?${qs({ fields: 'permalink', access_token: token })}`, {}, 'Instagram')).permalink;
  } catch (e) {
    /* không có link cũng không sao */
  }
  return { remoteId: pub.id, url };
}

// ---------------- đăng: TikTok ----------------
// Chưa qua kiểm duyệt (audit): chế độ "inbox" gửi video vào hộp thư/nháp trong app TikTok để bạn bấm Đăng;
// chế độ "direct" đăng thẳng nhưng TikTok ép riêng tư (SELF_ONLY) cho tới khi app được duyệt.
async function postTiktok(post, file) {
  const c = load();
  const token = await tiktokAccess(post.target);
  const size = fs.statSync(file).size;
  const MB = 1024 * 1024;
  const chunk = size <= 64 * MB ? size : 10 * MB;
  const count = size <= 64 * MB ? 1 : Math.floor(size / chunk);
  const source_info = { source: 'FILE_UPLOAD', video_size: size, chunk_size: chunk, total_chunk_count: count };
  const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8' };
  let init;
  const direct = c.tiktok.mode === 'direct';
  live.set(post.id, { phase: direct ? 'Khởi tạo đăng TikTok' : 'Gửi vào hộp thư TikTok' });
  if (direct) {
    const ci = await jfetch(`${TT}/post/publish/creator_info/query/`, { method: 'POST', headers: H, body: '{}' }, 'TikTok');
    const opts = (ci.data && ci.data.privacy_level_options) || [];
    // nhớ độ dài tối đa của tài khoản (TikTok bắt app phải kiểm tra) và chặn nếu video dài hơn
    const maxSec = ci.data && ci.data.max_video_post_duration_sec;
    if (maxSec) {
      const cc = load();
      const acc = (cc.tiktok.accounts || []).find((a) => a.openId === post.target);
      if (acc && acc.maxSec !== maxSec) {
        acc.maxSec = maxSec;
        save(cc);
      }
      const d = mediainfo.info(file).duration;
      if (d != null && d > maxSec) throw new Error(`TikTok: tài khoản này chỉ đăng được tối đa ${mediainfo.fmtDur(maxSec)}, video dài ${mediainfo.fmtDur(d)}`);
    }
    const privacy = c.tiktok.audited && opts.includes('PUBLIC_TO_EVERYONE') ? 'PUBLIC_TO_EVERYONE' : 'SELF_ONLY';
    init = await jfetch(
      `${TT}/post/publish/video/init/`,
      { method: 'POST', headers: H, body: JSON.stringify({ post_info: { title: post.caption.slice(0, 2200), privacy_level: privacy, disable_comment: false, disable_duet: false, disable_stitch: false, video_cover_timestamp_ms: 1000 }, source_info }) },
      'TikTok'
    );
  } else {
    init = await jfetch(`${TT}/post/publish/inbox/video/init/`, { method: 'POST', headers: H, body: JSON.stringify({ source_info }) }, 'TikTok');
  }
  const { publish_id, upload_url } = init.data || {};
  if (!upload_url) throw new Error('TikTok không trả về đường tải lên');
  const fd = fs.openSync(file, 'r');
  try {
    for (let i = 0; i < count; i++) {
      const startB = i * chunk;
      const endB = i === count - 1 ? size - 1 : startB + chunk - 1;
      const buf = Buffer.alloc(endB - startB + 1);
      fs.readSync(fd, buf, 0, buf.length, startB);
      live.set(post.id, { phase: `Đang tải video (${i + 1}/${count})`, progress: (i + 1) / count });
      const r = await fetch(upload_url, { method: 'PUT', headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(buf.length), 'Content-Range': `bytes ${startB}-${endB}/${size}` }, body: buf });
      if (!r.ok && r.status !== 206) throw new Error(`TikTok tải lên lỗi HTTP ${r.status}`);
    }
  } finally {
    fs.closeSync(fd);
  }
  // theo dõi trạng thái
  let status = '';
  for (let i = 0; i < 60; i++) {
    const s = await jfetch(`${TT}/post/publish/status/fetch/`, { method: 'POST', headers: H, body: JSON.stringify({ publish_id }) }, 'TikTok');
    status = (s.data && s.data.status) || '';
    live.set(post.id, { phase: `TikTok: ${status || 'đang xử lý'}` });
    if (status === 'FAILED') throw new Error(`TikTok báo lỗi: ${(s.data && s.data.fail_reason) || 'không rõ'}`);
    if (status === 'PUBLISH_COMPLETE' || status === 'SEND_TO_USER_INBOX') break;
    await sleep(5000);
  }
  return {
    remoteId: publish_id,
    url: null,
    note: direct ? (c.tiktok.audited ? 'Đã đăng' : 'Đã đăng ở chế độ riêng tư (app TikTok chưa qua kiểm duyệt)') : 'Đã vào hộp thư TikTok - mở app TikTok → thông báo → hoàn tất đăng (dán caption đã chép)'
  };
}

// ---------------- hàng đợi ----------------
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function runOne(post) {
  const job = uploaderRef && uploaderRef.findJob(post.jobId);
  if (!job) throw new Error('Không còn thấy tập này trên máy');
  const v = videoFor(job);
  if (post.platform === 'threads') return postThreads(post, job); // bài chữ + link YouTube, không cần file video
  if (!v.path || !fs.existsSync(v.path)) throw new Error('Không thấy file video');
  // file có thể đã đổi từ lúc hẹn → kiểm tra lại trước khi tải
  const chk = checkVideo(post.platform, v.path, { fbKind: post.fbKind, ttOpenId: post.target, ttMode: load().tiktok.mode });
  if (chk.problems.length) throw new Error(chk.problems.join('; '));
  if (post.platform === 'facebook') return postFacebook(post, v.path);
  if (post.platform === 'instagram') return postInstagram(post, v.path);
  if (post.platform === 'tiktok') return postTiktok(post, v.path);
  if (post.platform === 'bluesky') return postBluesky(post, v.path, job);
  if (post.platform === 'threads') return postThreads(post, job);
  throw new Error('Nền tảng lạ');
}

// ---------------- Bluesky ----------------
// Đăng nhập bằng "App password" (Bluesky → Settings → Privacy and security → App passwords), không dùng mật khẩu chính.
// Video: lấy token dịch vụ từ PDS → tải lên video.bsky.app → chờ xử lý → tạo bài có video + phụ đề VTT.
function clipGraphemes(str, max) {
  const s = String(str || '');
  let parts;
  try {
    parts = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)].map((x) => x.segment);
  } catch (e) {
    parts = Array.from(s);
  }
  return parts.length > max ? parts.slice(0, max - 1).join('').trimEnd() + '…' : s;
}

async function bskySession(handleOrDid, appPassword, service = 'https://bsky.social') {
  const r = await jfetch(`${service}/xrpc/com.atproto.server.createSession`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: handleOrDid, password: appPassword }) }, 'Đăng nhập Bluesky');
  const svc = ((r.didDoc && r.didDoc.service) || []).find((x) => x.id === '#atproto_pds' || x.type === 'AtprotoPersonalDataServer');
  return { did: r.did, handle: r.handle, jwt: r.accessJwt, pds: (svc && svc.serviceEndpoint) || service };
}

async function connectBluesky({ handle, appPassword }) {
  const h = String(handle || '').trim().replace(/^@/, '');
  const pw = String(appPassword || '').trim();
  if (!h || !pw) throw new Error('Nhập handle (vd ten.bsky.social) và App password');
  if (!/^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/i.test(pw)) throw new Error('Hãy dùng App password (dạng xxxx-xxxx-xxxx-xxxx) tạo ở Bluesky → Settings → Privacy and security → App passwords, không dùng mật khẩu chính');
  const s = await bskySession(h, pw);
  let prof = {};
  try {
    prof = await jfetch(`${s.pds}/xrpc/app.bsky.actor.getProfile?${qs({ actor: s.did })}`, { headers: { Authorization: `Bearer ${s.jwt}` } }, 'Bluesky');
  } catch (e) {
    /* không bắt buộc */
  }
  const c = load();
  const acc = { did: s.did, handle: s.handle, name: prof.displayName || s.handle, avatar: prof.avatar || null, appPassword: pw, pds: s.pds, connectedAt: new Date().toISOString() };
  c.bluesky.accounts = c.bluesky.accounts.filter((a) => a.did !== acc.did).concat(acc);
  save(c);
  return { did: acc.did, handle: acc.handle, name: acc.name };
}

function removeBluesky(did) {
  const c = load();
  c.bluesky.accounts = c.bluesky.accounts.filter((a) => a.did !== did);
  for (const l of Object.values(c.links)) if (l.bluesky === did) l.bluesky = null;
  save(c);
}

function srtToVtt(text) {
  const lines = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  if (/^WEBVTT/.test(lines[0] || '')) return lines.join('\n');
  const out = ['WEBVTT', ''];
  for (const l of lines) {
    if (l.includes('-->')) {
      if (out.length && /^\d+$/.test(out[out.length - 1].trim())) out.pop();
      out.push(l.replace(/(\d),(\d{3})/g, '$1.$2').replace(/\s+X1:.*$/, ''));
    } else out.push(l);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

// Liên kết + hashtag trong chữ phải khai báo bằng vị trí byte (UTF-8) thì Bluesky mới bấm được
function bskyFacets(text) {
  const facets = [];
  const enc = (s) => Buffer.byteLength(s, 'utf8');
  const add = (start, str, feature) => {
    const byteStart = enc(text.slice(0, start));
    facets.push({ index: { byteStart, byteEnd: byteStart + enc(str) }, features: [feature] });
  };
  for (const m of text.matchAll(/https?:\/\/[^\s<>()]+[^\s<>().,!?;:'"]/g)) add(m.index, m[0], { $type: 'app.bsky.richtext.facet#link', uri: m[0] });
  for (const m of text.matchAll(/(^|\s)(#[^\s#.,!?;:'"()]+)/gu)) {
    const tag = m[2];
    if (/^#\d+$/.test(tag) || tag.length > 65) continue;
    add(m.index + m[1].length, tag, { $type: 'app.bsky.richtext.facet#tag', tag: tag.slice(1) });
  }
  return facets;
}

async function postBluesky(post, file, job) {
  const c = load();
  const acc = c.bluesky.accounts.find((a) => a.did === post.target);
  if (!acc) throw new Error('Tài khoản Bluesky đã bị ngắt - kết nối lại ở tab Đa nền tảng');
  live.set(post.id, { phase: 'Đăng nhập Bluesky' });
  // đăng nhập qua cổng chung (entryway) như app Bluesky; sau đó gọi thẳng máy chủ (PDS) của tài khoản
  const s = await bskySession(acc.did, acc.appPassword, acc.service || 'https://bsky.social');
  const auth = { Authorization: `Bearer ${s.jwt}` };
  const pdsHost = new URL(s.pds).host;
  // 1. token dịch vụ để video.bsky.app được ghi file vào kho của bạn
  const sa = await jfetch(
    `${s.pds}/xrpc/com.atproto.server.getServiceAuth?${qs({ aud: `did:web:${pdsHost}`, lxm: 'com.atproto.repo.uploadBlob', exp: Math.floor(Date.now() / 1000) + 1800 })}`,
    { headers: auth },
    'Bluesky (xin quyền tải video)'
  );
  // 2. tải video lên (theo luồng, không nạp cả file vào RAM)
  const size = fs.statSync(file).size;
  live.set(post.id, { phase: 'Đang tải video lên Bluesky', progress: 0 });
  const { Readable } = require('stream');
  const stream = fs.createReadStream(file, { highWaterMark: 4 * MB });
  let sent = 0;
  stream.on('data', (ch) => {
    sent += ch.length;
    live.set(post.id, { phase: `Đang tải video lên Bluesky (${Math.round((sent / size) * 100)}%)`, progress: sent / size });
  });
  let job0;
  try {
    job0 = await jfetch(
      `${BSKY_VIDEO}/xrpc/app.bsky.video.uploadVideo?${qs({ did: s.did, name: `${post.id}.mp4` })}`,
      { method: 'POST', headers: { Authorization: `Bearer ${sa.token}`, 'Content-Type': 'video/mp4', 'Content-Length': String(size) }, body: Readable.toWeb(stream), duplex: 'half' },
      'Tải video lên Bluesky'
    );
  } catch (e) {
    stream.destroy();
    // video này đã được tải trước đó → Bluesky trả lại mã việc cũ
    const b = e.body || {};
    job0 = b.jobId ? b : b.jobStatus ? b : null;
    if (!job0) throw e;
  }
  const st0 = job0.jobStatus || job0;
  let blob = st0.blob || null;
  const jobId = st0.jobId;
  // 3. chờ Bluesky xử lý video (tối đa ~15 phút)
  for (let i = 0; !blob && i < 450; i++) {
    await sleep(2000);
    const r = await jfetch(`${BSKY_VIDEO}/xrpc/app.bsky.video.getJobStatus?${qs({ jobId })}`, {}, 'Bluesky xử lý video');
    const js = r.jobStatus || r;
    if (js.state === 'JOB_STATE_FAILED') throw new Error(`Bluesky xử lý video lỗi: ${js.error || js.message || 'không rõ lý do'}`);
    live.set(post.id, { phase: `Bluesky đang xử lý video${js.progress != null ? ` (${js.progress}%)` : ''}` });
    if (js.blob) blob = js.blob;
  }
  if (!blob) throw new Error('Bluesky xử lý video quá lâu - thử lại sau');
  // 4. phụ đề: mỗi thứ tiếng 1 file VTT (tối đa 20 file, 20 KB mỗi file)
  const captions = [];
  const capNotes = [];
  for (const cap of (job && job.captions) || []) {
    if (captions.length >= 20) break;
    try {
      const vtt = Buffer.from(srtToVtt(fs.readFileSync(cap.path, 'utf8')), 'utf8');
      if (vtt.length > 20000) {
        capNotes.push(`${cap.language} (quá 20 KB)`);
        continue;
      }
      const up = await jfetch(`${s.pds}/xrpc/com.atproto.repo.uploadBlob`, { method: 'POST', headers: { ...auth, 'Content-Type': 'text/vtt' }, body: vtt }, `Bluesky phụ đề ${cap.language}`);
      captions.push({ lang: cap.language, file: up.blob });
    } catch (e) {
      capNotes.push(`${cap.language} (${e.message})`);
    }
  }
  // 5. tạo bài
  live.set(post.id, { phase: 'Tạo bài trên Bluesky' });
  const mi = mediainfo.info(file);
  const text = clipGraphemes(post.caption || post.title || '', 300);
  const embed = { $type: 'app.bsky.embed.video', video: blob };
  if (mi.width && mi.height) embed.aspectRatio = { width: mi.width, height: mi.height };
  if (captions.length) embed.captions = captions;
  const record = { $type: 'app.bsky.feed.post', text, createdAt: new Date().toISOString(), embed };
  const facets = bskyFacets(text);
  if (facets.length) record.facets = facets;
  const lang = job && job.language ? String(job.language).split('-')[0] : null;
  if (lang) record.langs = [lang];
  const r = await jfetch(
    `${s.pds}/xrpc/com.atproto.repo.createRecord`,
    { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ repo: s.did, collection: 'app.bsky.feed.post', record }) },
    'Bluesky tạo bài'
  );
  const rkey = String(r.uri || '').split('/').pop();
  return {
    remoteId: r.uri,
    url: `https://bsky.app/profile/${s.handle}/post/${rkey}`,
    note: `Đã đăng${captions.length ? ` kèm ${captions.length} phụ đề` : ''}${capNotes.length ? ` · bỏ qua phụ đề: ${capNotes.join(', ')}` : ''}`
  };
}

// ---------------- Threads ----------------
// Bài chữ + link YouTube (Threads tự hiện khung xem trước có thumbnail). Đăng nhập OAuth của Threads (app riêng, use case "Access the Threads API").
function threadsLen(str) {
  // Threads tính emoji theo số byte UTF-8, ký tự khác tính 1
  let n = 0;
  for (const ch of String(str)) n += /\p{Extended_Pictographic}/u.test(ch) ? Buffer.byteLength(ch) : 1;
  return n;
}
function clipThreads(str, max) {
  const s = String(str || '');
  if (threadsLen(s) <= max) return s;
  let out = '';
  for (const ch of s) {
    if (threadsLen(out + ch) > max - 1) break;
    out += ch;
  }
  return out.trimEnd() + '…';
}

function threadsAuthUrl() {
  const c = load();
  if (!c.threads.appId || !c.threads.appSecret) throw new Error('Chưa nhập Threads App ID / App secret (tab Đa nền tảng → Cài đặt khoá API)');
  return `https://threads.com/oauth/authorize?${qs({
    client_id: c.threads.appId,
    redirect_uri: THREADS_REDIRECT,
    scope: 'threads_basic,threads_content_publish',
    response_type: 'code',
    state: newState('threads')
  })}`;
}

// pasted: địa chỉ trang (https://localhost/threads-callback?code=...&state=...) hoặc chỉ mã code
async function threadsFinish(pasted) {
  const c = load();
  const raw = String(pasted || '').trim();
  if (!raw) throw new Error('Dán địa chỉ trang sau khi bấm Cho phép (bắt đầu bằng https://localhost/threads-callback?code=...)');
  let code = raw;
  let state = null;
  if (/^https?:\/\//i.test(raw) || raw.includes('code=')) {
    const u = new URL(/^https?:/i.test(raw) ? raw : `https://x/?${raw.replace(/^\?/, '')}`);
    if (u.searchParams.get('error_description') || u.searchParams.get('error_message')) throw new Error(`Threads từ chối: ${u.searchParams.get('error_description') || u.searchParams.get('error_message')}`);
    code = u.searchParams.get('code');
    state = u.searchParams.get('state');
  }
  if (!code) throw new Error('Không thấy mã code trong địa chỉ vừa dán');
  code = code.replace(/#_$/, '');
  if (state) checkState(state, 'threads');
  const short = await jfetch(`${THREADS}/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: qs({ client_id: c.threads.appId, client_secret: c.threads.appSecret, grant_type: 'authorization_code', redirect_uri: THREADS_REDIRECT, code })
  }, 'Threads token');
  const long = await jfetch(`${THREADS}/access_token?${qs({ grant_type: 'th_exchange_token', client_secret: c.threads.appSecret, access_token: short.access_token })}`, {}, 'Threads token dài hạn');
  const me = await jfetch(`${THREADS}/v1.0/me?${qs({ fields: 'id,username,name', access_token: long.access_token })}`, {}, 'Threads');
  const acc = {
    userId: String(me.id || short.user_id),
    username: me.username,
    name: me.name || me.username,
    token: long.access_token,
    expiresAt: new Date(Date.now() + (Number(long.expires_in) || 5184000) * 1000).toISOString(),
    refreshedAt: new Date().toISOString()
  };
  const cc = load();
  cc.threads.accounts = cc.threads.accounts.filter((a) => a.userId !== acc.userId).concat(acc);
  save(cc);
  return { username: acc.username, name: acc.name };
}

function removeThreads(userId) {
  const c = load();
  c.threads.accounts = c.threads.accounts.filter((a) => a.userId !== userId);
  for (const l of Object.values(c.links)) if (l.threads === userId) l.threads = null;
  save(c);
}

// token Threads sống 60 ngày; làm mới khi đã quá 1 ngày tuổi (mỗi lần làm mới lại được 60 ngày)
async function threadsToken(userId) {
  const c = load();
  const acc = c.threads.accounts.find((a) => a.userId === userId);
  if (!acc) throw new Error('Tài khoản Threads đã bị ngắt - kết nối lại ở tab Đa nền tảng');
  if (acc.expiresAt && new Date(acc.expiresAt) < new Date()) throw new Error('Token Threads đã hết hạn - bấm Kết nối Threads lại');
  if (Date.now() - new Date(acc.refreshedAt || 0).getTime() > 24 * 3600 * 1000) {
    try {
      const r = await jfetch(`${THREADS}/refresh_access_token?${qs({ grant_type: 'th_refresh_token', access_token: acc.token })}`, {}, 'Làm mới token Threads');
      acc.token = r.access_token;
      acc.expiresAt = new Date(Date.now() + (Number(r.expires_in) || 5184000) * 1000).toISOString();
      acc.refreshedAt = new Date().toISOString();
      save(c);
    } catch (e) {
      /* token cũ vẫn còn hạn thì dùng tiếp */
    }
  }
  return acc.token;
}

function retryLater(msg, at) {
  const e = new Error(msg);
  e.retryAt = at;
  return e;
}

async function postThreads(post, job) {
  const vid = job && job.result && job.result.videoId;
  // link phải xem được: chờ video lên YouTube và tới giờ công khai
  if (!vid) throw retryLater('Chờ video lên YouTube để có link', new Date(Date.now() + 15 * 60 * 1000).toISOString());
  const pub = job.result.publishAt || job.publishAt;
  if (pub && new Date(pub).getTime() > Date.now() + 60 * 1000) throw retryLater('Chờ video YouTube công khai', new Date(new Date(pub).getTime() + 2 * 60 * 1000).toISOString());
  const token = await threadsToken(post.target);
  const link = `https://youtu.be/${vid}`;
  let text = post.caption || post.title || '';
  if (!text.includes(link)) text = clipThreads(`${text}\n\n▶ ${link}`, 500);
  live.set(post.id, { phase: 'Tạo bài Threads' });
  const cont = await jfetch(`${THREADS}/v1.0/${post.target}/threads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: qs({ media_type: 'TEXT', text, link_attachment: link, topic_tag: post.topic ? String(post.topic).replace(/[.&]/g, '').slice(0, 50) : undefined, access_token: token })
  }, 'Threads');
  await sleep(5000);
  live.set(post.id, { phase: 'Đăng bài Threads' });
  let r;
  for (let i = 0; ; i++) {
    try {
      r = await jfetch(`${THREADS}/v1.0/${post.target}/threads_publish`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: qs({ creation_id: cont.id, access_token: token }) }, 'Threads');
      break;
    } catch (e) {
      if (i >= 4) throw e;
      await sleep(8000); // khung bài chưa sẵn sàng
    }
  }
  let url = null;
  try {
    const m = await jfetch(`${THREADS}/v1.0/${r.id}?${qs({ fields: 'permalink', access_token: token })}`, {}, 'Threads');
    url = m.permalink || null;
  } catch (e) {
    /* không bắt buộc */
  }
  return { remoteId: r.id, url, note: 'Đã đăng (chữ + link YouTube)' };
}

function due(p) {
  if (p.status !== 'scheduled') return false;
  if (!p.at) return true;
  const t = new Date(p.at).getTime();
  // Facebook tự hẹn giờ được (10 phút – 29 ngày): gửi sớm để máy tắt cũng vẫn đăng đúng giờ
  if (p.platform === 'facebook' && t - Date.now() > 20 * 60 * 1000 && t - Date.now() < 28 * 86400 * 1000) return true;
  return t <= Date.now() + 30 * 1000;
}

async function tick({ readOnly = false } = {}) {
  if (running || readOnly) return [];
  running = true;
  const done = [];
  try {
    for (;;) {
      const p = loadPosts().find(due);
      if (!p) break;
      // nếu Facebook gửi sớm mà giờ hẹn đã gần quá (< 20 phút) thì đăng ngay
      if (p.platform === 'facebook' && p.at && new Date(p.at).getTime() - Date.now() < 20 * 60 * 1000) p.at = null;
      patchPost(p.id, { status: 'posting', startedAt: new Date().toISOString(), at: p.at });
      try {
        const r = await runOne(p);
        patchPost(p.id, { status: r.nativeScheduled ? 'native-scheduled' : 'done', url: r.url || null, remoteId: r.remoteId || null, note: r.note || null, doneAt: new Date().toISOString(), error: null });
        appendLog({ post: p.id, platform: p.platform, title: p.title, ok: true, url: r.url || null, note: r.note || null });
        done.push({ id: p.id, ok: true });
      } catch (e) {
        if (e.retryAt) {
          // chưa tới lúc (vd video YouTube chưa công khai) → hẹn lại, không tính là lỗi
          patchPost(p.id, { status: 'scheduled', at: e.retryAt, note: e.message });
          continue;
        }
        patchPost(p.id, { status: 'error', error: e.message });
        appendLog({ post: p.id, platform: p.platform, title: p.title, ok: false, error: e.message });
        done.push({ id: p.id, ok: false, error: e.message });
      } finally {
        live.delete(p.id);
      }
    }
  } finally {
    running = false;
  }
  return done;
}

// Lần khởi động: bài đang "posting" từ phiên trước (tool bị tắt giữa chừng) → cho lỗi để bấm đăng lại
function recover() {
  const list = loadPosts();
  let n = 0;
  for (const p of list) if (p.status === 'posting') { p.status = 'error'; p.error = 'Tool bị tắt khi đang đăng - bấm Đăng lại'; n++; }
  if (n) savePosts(list);
}

function readLog() {
  return readJson(LOG_FILE, []).slice(0, 200);
}

function attach(uploader) {
  uploaderRef = uploader;
  recover();
}

module.exports = {
  threadsAuthUrl,
  threadsFinish,
  removeThreads,
  clipThreads,
  threadsLen,
  connectBluesky,
  removeBluesky,
  srtToVtt,
  bskyFacets,
  clipGraphemes,
  checkVideo,
  attach,
  publicView,
  updateConfig,
  setLink,
  disconnect,
  metaAuthUrl,
  metaCallback,
  tiktokAuthUrl,
  tiktokCallback,
  candidates,
  createPosts,
  cancelPost,
  retryPost,
  markManual,
  listPosts,
  readLog,
  tick,
  defaultCaptions,
  _test: { cleanDescription, hashtagsOf, firstParagraph }
};
