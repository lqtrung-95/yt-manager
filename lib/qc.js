'use strict';
// Soát video trước khi upload (qc/qc.js): cảnh lặp, đứng hình, màn đen, âm lượng, thumbnail.
// Chạy từng video một, ngầm. Kết quả nằm ở data/qc/<id>.json + .html.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { ROOT, readJson, writeJson, ensureDir, dataPath } = require('./store');

const SCRIPT = path.join(ROOT, 'qc', 'qc.js');
const DIR = dataPath('qc');
const queue = []; // { id, videoPath, thumbnail }
let active = null; // { id, progress }
const cache = new Map();

const resultFile = (id) => path.join(DIR, `${id}.json`);
const reportFile = (id) => path.join(DIR, `${id}.html`);

// Dấu nhận dạng: dựng lại video / đổi thumbnail thì kết quả cũ hết giá trị
function stamp(job) {
  const one = (f) => {
    try {
      const s = fs.statSync(f);
      return `${f}|${s.size}|${Math.round(s.mtimeMs)}`;
    } catch (e) {
      return '';
    }
  };
  return `${one(job.videoPath)}#${job.thumbnail ? one(job.thumbnail) : ''}`;
}

function readResult(id) {
  if (!cache.has(id)) cache.set(id, readJson(resultFile(id), null));
  return cache.get(id);
}

// state: none | queued | running | stale | failed | dat | xem | loi
function statusOf(job) {
  if (active && active.id === job.id) return { state: 'running', progress: active.progress };
  if (queue.some((q) => q.id === job.id)) return { state: 'queued' };
  const r = readResult(job.id);
  if (!r) return { state: 'none' };
  if (r.stamp !== stamp(job)) return { state: 'stale' };
  if (r.failed) return { state: 'failed', error: r.failed };
  return { state: r.verdict, errors: r.errors, warnings: r.warnings, items: r.items, at: r.at };
}

function enqueue(jobs) {
  const added = [];
  for (const j of jobs) {
    if (!j || !j.videoPath || ['queued', 'running'].includes(statusOf(j).state)) continue;
    queue.push({ id: j.id, videoPath: j.videoPath, thumbnail: j.thumbnail });
    added.push(j.id);
  }
  next();
  return added;
}

function next() {
  if (active || !queue.length) return;
  const job = queue.shift();
  active = { id: job.id, progress: 0 };
  const st = stamp(job);
  const tmp = path.join(DIR, `${job.id}.tmp.json`);
  let err = '';
  let finished = false;
  const done = (failed) => {
    if (finished) return;
    finished = true;
    const r = failed ? null : readJson(tmp, null);
    const value = r ? { ...r, stamp: st, at: new Date().toISOString() } : { failed: failed || 'Không đọc được kết quả soát', stamp: st, at: new Date().toISOString() };
    try {
      writeJson(resultFile(job.id), value);
    } catch (e) {
      console.error('Không ghi được kết quả soát:', e.message);
    }
    cache.set(job.id, value);
    active = null;
    setImmediate(next);
  };
  try {
    ensureDir(DIR);
    fs.writeFileSync(tmp, ''); // xoá kết quả cũ
    const args = [SCRIPT, job.videoPath];
    if (job.thumbnail && fs.existsSync(job.thumbnail)) args.push(job.thumbnail);
    const p = spawn(process.execPath, [...args, '--json', tmp, '--html', reportFile(job.id)], { windowsHide: true });
    p.stdout.on('data', (d) => {
      const m = [...String(d).matchAll(/PROGRESS ([\d.]+)/g)].pop();
      if (m && active) active.progress = Number(m[1]);
    });
    p.stderr.on('data', (d) => (err = (err + d).slice(-500)));
    p.on('error', (e) => done(e.message));
    p.on('close', () => done(readJson(tmp, null) ? null : err.trim() || 'Bộ soát dừng giữa chừng'));
  } catch (e) {
    done(e.message);
  }
}

module.exports = { statusOf, enqueue, reportFile };
