'use strict';
// Đọc độ dài + khung hình của file MP4/MOV mà không cần ffprobe: chỉ đọc phần đầu các "hộp" (box) trong file,
// không nạp cả video vào bộ nhớ. Dùng để kiểm tra giới hạn của Facebook / Instagram / TikTok trước khi đăng.
const fs = require('fs');

const cache = new Map(); // path -> { key, info }

function readBox(fd, pos, end) {
  if (pos + 8 > end) return null;
  const h = Buffer.alloc(16);
  fs.readSync(fd, h, 0, 16, pos);
  let size = h.readUInt32BE(0);
  const type = h.toString('latin1', 4, 8);
  let header = 8;
  if (size === 1) {
    size = Number(h.readBigUInt64BE(8));
    header = 16;
  } else if (size === 0) {
    size = end - pos;
  }
  if (size < header || pos + size > end + 8) return null;
  return { type, start: pos, size, header, body: pos + header, end: Math.min(pos + size, end) };
}

function children(fd, start, end) {
  const out = [];
  let pos = start;
  while (pos < end) {
    const b = readBox(fd, pos, end);
    if (!b) break;
    out.push(b);
    pos += b.size;
  }
  return out;
}

function readAt(fd, pos, len) {
  const buf = Buffer.alloc(len);
  fs.readSync(fd, buf, 0, len, pos);
  return buf;
}

function parse(file) {
  const size = fs.statSync(file).size;
  const fd = fs.openSync(file, 'r');
  try {
    const moov = children(fd, 0, size).find((b) => b.type === 'moov');
    if (!moov) return { size, duration: null, width: null, height: null };
    const kids = children(fd, moov.body, moov.end);
    let duration = null;
    const mvhd = kids.find((b) => b.type === 'mvhd');
    if (mvhd) {
      const d = readAt(fd, mvhd.body, 32);
      const v = d.readUInt8(0);
      const scale = v === 1 ? d.readUInt32BE(20) : d.readUInt32BE(12);
      const dur = v === 1 ? Number(d.readBigUInt64BE(24)) : d.readUInt32BE(16);
      if (scale) duration = dur / scale;
    }
    let width = null;
    let height = null;
    for (const trak of kids.filter((b) => b.type === 'trak')) {
      const tkhd = children(fd, trak.body, trak.end).find((b) => b.type === 'tkhd');
      if (!tkhd) continue;
      const len = tkhd.end - tkhd.body;
      const d = readAt(fd, tkhd.body, len);
      // width / height: 2 số cố định 16.16 ở cuối hộp tkhd
      const w = d.readUInt32BE(len - 8) / 65536;
      const h = d.readUInt32BE(len - 4) / 65536;
      if (w > 0 && h > 0) {
        // video xoay 90° (ma trận trong tkhd) → đổi chiều
        const v = d.readUInt8(0);
        const mOff = v === 1 ? 52 : 40;
        const a = d.readInt32BE(mOff) / 65536;
        const rotated = Math.abs(a) < 0.5;
        width = Math.round(rotated ? h : w);
        height = Math.round(rotated ? w : h);
        break;
      }
    }
    return { size, duration, width, height };
  } finally {
    fs.closeSync(fd);
  }
}

// { size, duration (giây, hoặc null), width, height }
function info(file) {
  const st = fs.statSync(file);
  const key = `${st.size}:${st.mtimeMs}`;
  const hit = cache.get(file);
  if (hit && hit.key === key) return hit.info;
  let i;
  try {
    i = parse(file);
  } catch (e) {
    i = { size: st.size, duration: null, width: null, height: null };
  }
  cache.set(file, { key, info: i });
  return i;
}

function fmtDur(sec) {
  if (sec == null) return '?';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

module.exports = { info, fmtDur };
