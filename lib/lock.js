'use strict';
// Chống chạy đôi: hai máy (hoặc hai bản tool) cùng dữ liệu mà cùng tự upload / tự đăng bình luận sẽ đăng trùng.
// - Ghi khoá vào <thư mục Youtube>/.yt-manager-lock.json (đi theo ổ SSD rời giữa Windows và Mac), nhịp 60 giây.
// - Bản khác đang giữ khoá (hoặc bản cũ đang mở ở cổng 5177) → bản này chạy chế độ CHỈ XEM: tắt các việc tự động.
const fs = require('fs');
const os = require('os');
const path = require('path');
const config = require('./config');

const BEAT_MS = 60 * 1000;
const STALE_MS = 3 * 60 * 1000;
const me = { host: os.hostname(), pid: process.pid, platform: process.platform, startedAt: new Date().toISOString() };
let port = null;
let status = { readOnly: false, reason: null, other: null };
let timer = null;
let onChange = () => {};

const lockFile = () => path.join(config.get().youtubeRoot, '.yt-manager-lock.json');

function read() {
  try {
    return JSON.parse(fs.readFileSync(lockFile(), 'utf8'));
  } catch (e) {
    return null;
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function mine(l) {
  return l && l.host === me.host && l.pid === me.pid;
}

async function oldAppOpen() {
  // Bản yt-manager cũ (không biết khoá) đang mở ở cổng 5177 trên máy này?
  if (port === 5177) return false;
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 1500);
    const r = await fetch('http://127.0.0.1:5177/api/state', { signal: ctl.signal });
    clearTimeout(t);
    return r.ok;
  } catch (e) {
    return false;
  }
}

async function check() {
  const prev = JSON.stringify(status);
  const l = read();
  const fresh = l && Date.now() - new Date(l.beat).getTime() < STALE_MS;
  const otherHolds = l && !mine(l) && fresh && (l.host !== me.host || alive(l.pid));
  if (otherHolds) {
    status = { readOnly: true, reason: `Tool đang chạy trên ${l.host === me.host ? 'một cửa sổ khác của máy này' : `máy "${l.host}"`} (${l.platform === 'darwin' ? 'Mac' : l.platform === 'win32' ? 'Windows' : l.platform})`, other: l };
  } else if (await oldAppOpen()) {
    status = { readOnly: true, reason: 'Bản yt-manager cũ đang mở ở cổng 5177 trên máy này', other: { port: 5177 } };
  } else {
    status = { readOnly: false, reason: null, other: null };
    try {
      fs.writeFileSync(lockFile(), JSON.stringify({ ...me, port, beat: new Date().toISOString() }, null, 2));
    } catch (e) {
      /* ổ chỉ đọc → bỏ qua */
    }
  }
  if (JSON.stringify(status) !== prev) onChange(status);
  return status;
}

async function start(p, cb) {
  port = p;
  await check();
  onChange = cb || onChange; // chỉ báo các lần đổi sau lần kiểm tra đầu
  timer = setInterval(() => check().catch(() => {}), BEAT_MS);
  const release = () => {
    try {
      if (mine(read())) fs.unlinkSync(lockFile());
    } catch (e) {
      /* đã mất */
    }
  };
  process.on('exit', release);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(0));
  return status;
}

module.exports = { start, check, get: () => status, me };
