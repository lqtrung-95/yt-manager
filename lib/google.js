'use strict';
// OAuth 2.0 (loopback + PKCE) và gọi API Google bằng fetch có sẵn của Node 18 - không cần thư viện ngoài.
const crypto = require('crypto');
const fs = require('fs');
const config = require('./config');
const { readJson, writeJson, dataPath } = require('./store');

const SCOPES = [
  'https://www.googleapis.com/auth/youtube',
  'https://www.googleapis.com/auth/youtube.upload',
  // bắt buộc cho phụ đề (captions.insert/list) - thiếu thì báo insufficientPermissions
  'https://www.googleapis.com/auth/youtube.force-ssl',
  'https://www.googleapis.com/auth/yt-analytics.readonly',
  'https://www.googleapis.com/auth/yt-analytics-monetary.readonly'
];

const CHANNELS_FILE = dataPath('channels.json');
const pending = new Map(); // state -> { verifier, createdAt }
const tokenCache = new Map(); // channelId -> { accessToken, expiresAt }

// ---------- Danh sách kênh đã kết nối ----------
function listChannels() {
  // kèm danh sách quyền còn thiếu (kênh kết nối từ bản cũ chưa có quyền phụ đề)
  return readJson(CHANNELS_FILE, []).map((c) => {
    const tok = readJson(dataPath('tokens', `${c.id}.json`), null);
    const granted = String((tok && tok.scope) || '').split(/\s+/);
    const missing = SCOPES.filter((sc) => !granted.includes(sc) && !sc.includes('monetary'));
    return { ...c, missingScopes: tok && tok.scope ? missing : [] };
  });
}

function saveChannels(list) {
  writeJson(CHANNELS_FILE, list.map(({ missingScopes, ...c }) => c));
}

function getChannel(id) {
  return listChannels().find((c) => c.id === id) || null;
}

function upsertChannel(ch) {
  const list = listChannels();
  const i = list.findIndex((c) => c.id === ch.id);
  if (i >= 0) list[i] = { ...list[i], ...ch };
  else list.push(ch);
  saveChannels(list);
  return list.find((c) => c.id === ch.id);
}

function removeChannel(id) {
  saveChannels(listChannels().filter((c) => c.id !== id));
  tokenCache.delete(id);
  try {
    fs.unlinkSync(dataPath('tokens', `${id}.json`));
  } catch (e) {
    /* đã xoá */
  }
}

// Tìm kênh theo id, alias hoặc tên kênh
function resolveChannel(ref) {
  if (!ref) return null;
  const key = String(ref).trim().toLowerCase();
  const list = listChannels();
  return (
    list.find((c) => c.id.toLowerCase() === key) ||
    list.find((c) => (c.alias || '').toLowerCase() === key) ||
    list.find((c) => (c.customUrl || '').toLowerCase().replace(/^@/, '') === key.replace(/^@/, '')) ||
    list.find((c) => (c.title || '').toLowerCase() === key) ||
    null
  );
}

// ---------- OAuth ----------
function redirectUri() {
  return `http://127.0.0.1:${config.get().port}/oauth/callback`;
}

function b64url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function buildAuthUrl() {
  const secret = config.findClientSecret();
  if (!secret.ok) throw new Error(secret.error);
  const state = b64url(crypto.randomBytes(16));
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  pending.set(state, { verifier, createdAt: Date.now() });
  for (const [k, v] of pending) if (Date.now() - v.createdAt > 30 * 60 * 1000) pending.delete(k);
  const params = new URLSearchParams({
    client_id: secret.clientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent select_account',
    include_granted_scopes: 'true',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256'
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

async function tokenRequest(body) {
  const secret = config.findClientSecret();
  if (!secret.ok) throw new Error(secret.error);
  const res = await netFetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: secret.clientId, client_secret: secret.clientSecret, ...body })
  }, { retry: body.grant_type === 'refresh_token' ? 3 : 1 });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error_description || json.error || `Lỗi token HTTP ${res.status}`);
    err.code = json.error;
    throw err;
  }
  return json;
}

async function handleCallback(query) {
  if (query.error) throw new Error(`Google từ chối: ${query.error}`);
  const p = pending.get(query.state);
  if (!p) throw new Error('Phiên đăng nhập hết hạn hoặc không hợp lệ. Hãy bấm "Kết nối kênh" lại.');
  pending.delete(query.state);
  const tok = await tokenRequest({
    grant_type: 'authorization_code',
    code: query.code,
    redirect_uri: redirectUri(),
    code_verifier: p.verifier
  });
  // Lấy thông tin kênh vừa được cấp quyền
  const res = await netFetch('https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails&mine=true', {
    headers: { Authorization: `Bearer ${tok.access_token}` }
  });
  const json = await res.json();
  if (!res.ok) throw new Error(apiErrorMessage(json, res.status));
  if (!json.items || !json.items.length) {
    throw new Error('Tài khoản này chưa có kênh YouTube. Khi đăng nhập, hãy chọn đúng kênh (Brand Account) trong danh sách.');
  }
  const item = json.items[0];
  const id = item.id;
  const old = readJson(dataPath('tokens', `${id}.json`), {});
  writeJson(dataPath('tokens', `${id}.json`), {
    refresh_token: tok.refresh_token || old.refresh_token,
    scope: tok.scope,
    savedAt: new Date().toISOString()
  });
  tokenCache.set(id, { accessToken: tok.access_token, expiresAt: Date.now() + (tok.expires_in - 60) * 1000 });
  const existing = getChannel(id);
  return upsertChannel({
    id,
    title: item.snippet.title,
    customUrl: item.snippet.customUrl || '',
    thumbnail: (item.snippet.thumbnails && (item.snippet.thumbnails.medium || item.snippet.thumbnails.default) || {}).url || '',
    uploadsPlaylist: item.contentDetails.relatedPlaylists.uploads,
    alias: existing ? existing.alias : defaultAlias(item.snippet),
    connectedAt: existing ? existing.connectedAt : new Date().toISOString(),
    reconnectedAt: existing ? new Date().toISOString() : undefined,
    needsReconnect: false,
    lastError: null
  });
}

function defaultAlias(snippet) {
  const base = (snippet.customUrl || snippet.title || 'kenh').replace(/^@/, '');
  return base
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 30);
}

async function getAccessToken(channelId) {
  const cached = tokenCache.get(channelId);
  if (cached && cached.expiresAt > Date.now()) return cached.accessToken;
  const stored = readJson(dataPath('tokens', `${channelId}.json`), null);
  if (!stored || !stored.refresh_token) {
    markReconnect(channelId, 'Chưa có refresh token');
    throw new Error('Kênh cần kết nối lại (không có refresh token)');
  }
  try {
    const tok = await tokenRequest({ grant_type: 'refresh_token', refresh_token: stored.refresh_token });
    tokenCache.set(channelId, { accessToken: tok.access_token, expiresAt: Date.now() + (tok.expires_in - 60) * 1000 });
    return tok.access_token;
  } catch (e) {
    if (e.code === 'invalid_grant') {
      markReconnect(channelId, 'Token hết hạn hoặc bị thu hồi');
      throw new Error('Token hết hạn hoặc bị thu hồi - hãy kết nối lại kênh này');
    }
    throw e;
  }
}

function markReconnect(channelId, reason) {
  const ch = getChannel(channelId);
  if (ch) upsertChannel({ id: channelId, needsReconnect: true, lastError: reason });
}

function apiErrorMessage(json, status) {
  const e = json && json.error;
  if (!e) return `HTTP ${status}`;
  const reason = e.errors && e.errors[0] && e.errors[0].reason;
  let msg = e.message || `HTTP ${status}`;
  if (reason === 'quotaExceeded') msg = 'Hết quota API hôm nay (reset lúc 14:00-15:00 giờ VN)';
  if (reason === 'uploadLimitExceeded') msg = 'Kênh đã chạm giới hạn số video upload trong ngày của YouTube';
  if (reason === 'insufficientPermissions') msg = 'Kênh chưa cấp đủ quyền - vào Cài đặt bấm "Kết nối lại" cho kênh này rồi tích đủ các ô quyền';
  return reason ? `${msg} [${reason}]` : msg;
}

// Gọi API JSON có kèm token của kênh
// fetch có thử lại khi lỗi mạng ("fetch failed": rớt mạng, DNS, VPN, Google ngắt kết nối).
// Chỉ thử lại yêu cầu an toàn (GET, lấy token) để không tạo trùng dữ liệu; lỗi thì báo rõ nguyên nhân.
async function netFetch(url, init = {}, { retry } = {}) {
  const method = (init.method || 'GET').toUpperCase();
  const tries = retry !== undefined ? retry : method === 'GET' ? 3 : 1;
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      return await fetch(url, init);
    } catch (e) {
      last = e;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 1000 * (i * 2 + 1)));
    }
  }
  const c = last && last.cause;
  const code = (c && (c.code || c.name)) || (last && last.name) || '';
  const host = (() => {
    try {
      return new URL(url).host;
    } catch (e) {
      return 'Google';
    }
  })();
  const err = new Error(`Không kết nối được ${host}${code ? ` (${code})` : ''} - kiểm tra mạng / VPN / tường lửa rồi thử lại`);
  err.network = true;
  throw err;
}

async function api(channelId, url, { method = 'GET', query, body, headers = {}, raw = false } = {}) {
  const token = await getAccessToken(channelId);
  const u = new URL(url);
  if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) u.searchParams.set(k, v);
  const init = { method, headers: { Authorization: `Bearer ${token}`, ...headers } };
  if (body !== undefined) {
    if (Buffer.isBuffer(body) || typeof body === 'string') init.body = body;
    else {
      init.body = JSON.stringify(body);
      init.headers['Content-Type'] = 'application/json; charset=UTF-8';
    }
  }
  const res = await netFetch(u, init);
  if (raw) return res;
  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch (e) {
    json = { raw: text };
  }
  if (!res.ok) {
    if (res.status === 401) tokenCache.delete(channelId);
    const err = new Error(apiErrorMessage(json, res.status));
    err.status = res.status;
    err.reason = json.error && json.error.errors && json.error.errors[0] && json.error.errors[0].reason;
    throw err;
  }
  return json;
}

module.exports = {
  SCOPES,
  listChannels,
  getChannel,
  upsertChannel,
  removeChannel,
  resolveChannel,
  buildAuthUrl,
  handleCallback,
  getAccessToken,
  apiErrorMessage,
  api
};
