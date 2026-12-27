'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT, readJson, writeJson } = require('./store');
const platform = require('./platform');

const CONFIG_FILE = path.join(ROOT, 'config.json');

const DEFAULTS = {
  port: 5177,
  // Thư mục sẽ được quét tìm file upload.json (để trống = cả thư mục Youtube chứa tool)
  watchFolders: [],
  // Thư mục gốc chứa các studio. Để trống = tự lấy thư mục cha của tool (chạy được cả Windows lẫn Mac, ổ nào cũng được)
  youtubeRoot: '',
  // Đường dẫn ffmpeg để chuyển thumbnail > 2MB sang JPG (bỏ trống = tự tìm theo máy)
  ffmpegPath: '',
  // Các thư mục gốc đã từng dùng (tool tự ghi) - để đổi đường dẫn khi chuyển qua lại Windows / Mac
  knownRoots: [],
  scanMaxDepth: 6,
  // Tự làm mới số liệu mỗi N giờ khi tool đang chạy (0 = tắt)
  refreshHours: 6,
  // Tự quét + tự upload các job có "autoUpload": true (mỗi N phút, 0 = tắt)
  autoUploadMinutes: 0,
  // Tự đăng bình luận ghim khi video đã công khai (kiểm tra mỗi N phút, 0 = tắt)
  autoCommentMinutes: 10,
  // Nhắc "bấm Ghim" trong Lịch đăng (API không ghim được). Kênh nhỏ chưa có bình luận thì để false cho gọn
  pinCommentReminders: false,
  // Kích thước mỗi lần gửi khi upload (MB, bội số của 0.25)
  chunkMB: 16,
  // Bỏ qua các thư mục này khi quét
  skipFolders: ['node_modules', '.git', 'ffmpeg', 'ffmpeg-9.0.2-essentials_build', '.cache', 'dist', 'build', '_ban-cu', '_luu-tru', '_cho-xoa', 'frames', 'parts', 'scenes']
};

let current = null;

let stored = null; // đúng như trong config.json (không đổi theo máy)

// Từ cấu hình lưu → cấu hình dùng trên máy này
function effective(base) {
  const eff = { ...base };
  const known = [...new Set([...(base.knownRoots || []), base.youtubeRoot].filter(Boolean))];
  platform.extraLegacyRoots = known;
  const want = base.youtubeRoot ? platform.remapPath(base.youtubeRoot, platform.AUTO_ROOT) : '';
  eff.youtubeRoot = want && platform.exists(want) ? want : platform.AUTO_ROOT;
  const wf = (base.watchFolders || []).map((f) => platform.remapPath(f, eff.youtubeRoot)).filter((f) => platform.exists(f));
  eff.watchFolders = wf.length ? [...new Set(wf)] : [eff.youtubeRoot];
  eff.ffmpegPath = base.ffmpegPath && platform.exists(platform.remapPath(base.ffmpegPath, eff.youtubeRoot)) ? platform.remapPath(base.ffmpegPath, eff.youtubeRoot) : '';
  return eff;
}

function load() {
  const fromFile = readJson(CONFIG_FILE, null);
  stored = { ...DEFAULTS, ...(fromFile || {}) };
  // gộp thêm các thư mục bỏ qua mặc định mới
  stored.skipFolders = [...new Set([...(stored.skipFolders || []), ...DEFAULTS.skipFolders])];
  current = effective(stored);
  stored.knownRoots = [...new Set([...(stored.knownRoots || []), current.youtubeRoot])].slice(-8);
  if (!fromFile || JSON.stringify(fromFile) !== JSON.stringify(stored)) writeJson(CONFIG_FILE, stored);
  return current;
}

function get() {
  return current || load();
}

function update(patch) {
  const allowed = [
    'watchFolders',
    'scanMaxDepth',
    'refreshHours',
    'autoUploadMinutes',
    'autoCommentMinutes',
    'pinCommentReminders',
    'chunkMB',
    'skipFolders',
    'youtubeRoot',
    'ffmpegPath'
  ];
  get();
  const next = { ...stored };
  for (const key of allowed) {
    if (patch[key] !== undefined) next[key] = patch[key];
  }
  if (!Array.isArray(next.watchFolders)) next.watchFolders = [];
  next.watchFolders = next.watchFolders.map((s) => String(s).trim()).filter(Boolean);
  next.scanMaxDepth = clampInt(next.scanMaxDepth, 1, 12, DEFAULTS.scanMaxDepth);
  next.refreshHours = clampInt(next.refreshHours, 0, 168, DEFAULTS.refreshHours);
  next.autoUploadMinutes = clampInt(next.autoUploadMinutes, 0, 1440, 0);
  next.autoCommentMinutes = clampInt(next.autoCommentMinutes, 0, 1440, 10);
  next.pinCommentReminders = !!next.pinCommentReminders;
  next.chunkMB = Math.max(1, Math.min(256, Number(next.chunkMB) || DEFAULTS.chunkMB));
  stored = next;
  writeJson(CONFIG_FILE, stored);
  current = effective(stored);
  return current;
}

function clampInt(v, min, max, dflt) {
  const n = parseInt(v, 10);
  if (Number.isNaN(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}

// Tìm file client_secret*.json trong thư mục gốc của tool
function findClientSecret() {
  let files = [];
  try {
    files = fs.readdirSync(ROOT).filter((f) => /^client_secret.*\.json$/i.test(f));
  } catch (e) {
    return { ok: false, error: 'Không đọc được thư mục tool' };
  }
  if (!files.length) {
    return { ok: false, error: 'Chưa có file client_secret*.json trong thư mục yt-manager' };
  }
  const file = path.join(ROOT, files[0]);
  const json = readJson(file, null);
  const block = json && (json.installed || json.web);
  if (!block || !block.client_id || !block.client_secret) {
    return { ok: false, error: `File ${files[0]} không đúng định dạng OAuth client` };
  }
  return {
    ok: true,
    file: files[0],
    type: json.installed ? 'desktop' : 'web',
    clientId: block.client_id,
    clientSecret: block.client_secret,
    projectId: block.project_id || ''
  };
}

module.exports = { load, get, update, findClientSecret, DEFAULTS };
