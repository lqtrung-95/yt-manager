'use strict';
// Ước tính quota YouTube Data API đã dùng trong ngày (quota reset lúc 0h giờ Thái Bình Dương).
const { readJson, writeJson, dataPath } = require('./store');

const FILE = dataPath('quota.json');

function ymd(d, timeZone) {
  // Luôn ra dạng YYYY-MM-DD (Intl 'en-CA' trên một số bản Node/Windows lại ra MM/DD/YYYY)
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(d)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function pacificDate() {
  return ymd(Date.now(), 'America/Los_Angeles');
}

// file cũ ghi ngày dạng MM/DD/YYYY → đổi sang YYYY-MM-DD để không mất số đã dùng hôm nay
function load() {
  const q = readJson(FILE, {});
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(q.day || '');
  if (m) q.day = `${m[3]}-${m[1]}-${m[2]}`;
  return q;
}

function add(units, bucket = 'units') {
  const day = pacificDate();
  const q = load();
  if (q.day !== day) {
    q.day = day;
    q.units = 0;
    q.uploads = 0;
  }
  q[bucket] = (q[bucket] || 0) + units;
  writeJson(FILE, q);
}

function today() {
  const q = load();
  const day = pacificDate();
  if (q.day !== day) return { day, units: 0, uploads: 0, unitsLimit: 10000, uploadsLimit: 100 };
  return { day, units: q.units || 0, uploads: q.uploads || 0, unitsLimit: 10000, uploadsLimit: 100 };
}

module.exports = { add, today };
