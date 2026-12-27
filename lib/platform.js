'use strict';
// Mọi khác biệt Windows / macOS gom về một chỗ: thư mục gốc, mở thư mục, mở trình duyệt, tìm ffmpeg.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const APP_DIR = path.resolve(__dirname, '..');
// Tool nằm ở <Youtube>/yt-manager… → thư mục gốc là thư mục cha. Ổ D:\, E:\ hay /Volumes/… đều được.
const AUTO_ROOT = path.dirname(APP_DIR);
// Gốc cũ trên máy Windows, dùng để chuyển dữ liệu từ bản trước
const LEGACY_ROOTS = ['D:\\Youtube'];

function exists(p) {
  try {
    return !!p && fs.existsSync(p);
  } catch (e) {
    return false;
  }
}

// Đổi một đường dẫn ghi ở máy khác (D:\Youtube\Tam-Linh) sang máy này (…/Youtube/Tam-Linh)
function remapPath(p, root) {
  if (!p) return p;
  const s = String(p);
  if (exists(s)) return s;
  for (const old of [...LEGACY_ROOTS, ...(module.exports.extraLegacyRoots || [])]) {
    const norm = (x) => x.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();
    const ns = norm(s);
    const no = norm(old);
    if (ns === no) return root;
    if (ns.startsWith(no + '/')) return path.join(root, ...s.replace(/[\\/]+/g, '/').slice(no.length + 1).split('/'));
  }
  return s;
}

// Khoá trạng thái theo đường dẫn tương đối, dùng "/" và chữ thường → giống nhau trên Windows và Mac
function relKey(file, root) {
  const rel = path.relative(root, file);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return path.resolve(file).replace(/\\/g, '/').toLowerCase();
  return rel.replace(/\\/g, '/').toLowerCase();
}

function openFolder(dir) {
  if (IS_WIN) execFile('explorer.exe', [dir], () => {});
  else if (IS_MAC) execFile('open', [dir], () => {});
  else execFile('xdg-open', [dir], () => {});
}

function openUrl(url) {
  if (IS_WIN) spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  else if (IS_MAC) execFile('open', [url], () => {});
  else execFile('xdg-open', [url], () => {});
}

// Tìm ffmpeg / ffprobe: cấu hình → các thư mục quen thuộc theo từng máy → PATH
function findTool(name, { configured, root } = {}) {
  const exe = IS_WIN ? `${name}.exe` : name;
  const cands = [];
  if (configured) {
    const c = remapPath(configured, root || AUTO_ROOT);
    cands.push(c, path.join(path.dirname(c), exe));
  }
  const r = root || AUTO_ROOT;
  if (IS_WIN) {
    cands.push(
      path.join(r, 'squirrel-explains', 'projects', '_chung', 'ffmpeg', exe),
      path.join(r, 'squirrel-explains', 'ffmpeg-9.0.2-essentials_build', 'bin', exe)
    );
  } else {
    cands.push(path.join(r, '_tools', 'mac', exe), `/opt/homebrew/bin/${exe}`, `/usr/local/bin/${exe}`, `/usr/bin/${exe}`);
  }
  const hit = cands.find((p) => exists(p) && path.basename(p).toLowerCase() === exe.toLowerCase());
  return hit || exe; // để PATH quyết định
}

function machine() {
  return { host: os.hostname(), platform: process.platform, pid: process.pid };
}

module.exports = { IS_WIN, IS_MAC, APP_DIR, AUTO_ROOT, LEGACY_ROOTS, remapPath, relKey, openFolder, openUrl, findTool, machine, exists };
