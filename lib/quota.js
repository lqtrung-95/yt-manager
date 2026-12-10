'use strict';
// Ước tính quota YouTube Data API đã dùng trong ngày (quota reset lúc 0h giờ Thái Bình Dương).
const { readJson, writeJson, dataPath } = require('./store');

const FILE = dataPath('quota.json');

function pacificDate() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
}

function add(units, bucket = 'units') {
  const day = pacificDate();
  const q = readJson(FILE, {});
  if (q.day !== day) {
    q.day = day;
    q.units = 0;
    q.uploads = 0;
  }
  q[bucket] = (q[bucket] || 0) + units;
  writeJson(FILE, q);
}

function today() {
  const q = readJson(FILE, {});
  const day = pacificDate();
  if (q.day !== day) return { day, units: 0, uploads: 0, unitsLimit: 10000, uploadsLimit: 100 };
  return { day, units: q.units || 0, uploads: q.uploads || 0, unitsLimit: 10000, uploadsLimit: 100 };
}

module.exports = { add, today };
