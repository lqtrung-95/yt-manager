'use strict';
// Quét thư mục tìm upload.json, kiểm tra, rồi upload lên YouTube bằng resumable upload (có thể chạy tiếp khi rớt mạng).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const google = require('./google');
const quota = require('./quota');
const qc = require('./qc');
const { readJson, writeJson, dataPath } = require('./store');

const STATE_FILE = dataPath('jobs-state.json');
const studiosLib = () => require('./studios');
const LOG_FILE = dataPath('upload-log.json');
const JOB_FILE_NAMES = ['upload.json'];
const VIDEO_EXT = ['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v'];

let jobs = []; // kết quả quét gần nhất
let lastScan = null;
let queue = [];
let active = null; // id job đang upload
const live = new Map(); // id -> { progress, bytesSent, total, speed, phase, cancel }

const platform = require('./platform');
const sha12 = (x) => crypto.createHash('sha1').update(x).digest('hex').slice(0, 12);

// Mã job theo đường dẫn tương đối với thư mục Youtube → giống nhau trên Windows và Mac, ổ nào cũng được
function jobId(file) {
  return sha12(platform.relKey(file, config.get().youtubeRoot));
}

// Mã job kiểu cũ (theo đường dẫn tuyệt đối trên máy Windows) - để chuyển trạng thái từ bản trước
function legacyIds(file) {
  const cfg = config.get();
  const rel = path.relative(cfg.youtubeRoot, file);
  const ids = [sha12(path.resolve(file).toLowerCase())];
  if (rel && !rel.startsWith('..')) {
    for (const r of [...platform.LEGACY_ROOTS, ...(platform.extraLegacyRoots || [])]) {
      const win = (r.replace(/[\\/]+$/, '') + '\\' + rel.replace(/\//g, '\\')).toLowerCase();
      ids.push(sha12(win), sha12(win.replace(/\\/g, '/')));
    }
  }
  return [...new Set(ids)];
}

function migrateState(files, state) {
  let moved = 0;
  for (const file of files) {
    const id = jobId(file);
    if (state[id]) continue;
    const old = legacyIds(file).find((o) => o !== id && state[o]);
    if (old) {
      state[id] = state[old];
      moved++;
    }
  }
  if (moved) {
    writeJson(STATE_FILE, state);
    console.log(`Đã chuyển trạng thái ${moved} tập sang mã mới (dùng chung Windows / Mac).`);
  }
  return state;
}

function loadState() {
  return readJson(STATE_FILE, {});
}

function saveState(id, patch) {
  const s = loadState();
  s[id] = { ...(s[id] || {}), ...patch, updatedAt: new Date().toISOString() };
  writeJson(STATE_FILE, s);
}

// ---------- Quét ----------
function walk(dir, depth, maxDepth, skip, found) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return;
  }
  for (const ent of entries) {
    if (ent.isFile() && JOB_FILE_NAMES.includes(ent.name.toLowerCase())) {
      found.push(path.join(dir, ent.name));
    }
  }
  if (depth >= maxDepth) return;
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    if (ent.name.startsWith('.') || skip.has(ent.name.toLowerCase())) continue;
    walk(path.join(dir, ent.name), depth + 1, maxDepth, skip, found);
  }
}

let scanning = null;
function scan() {
  if (!scanning) scanning = doScan().finally(() => (scanning = null));
  return scanning;
}

async function doScan() {
  const cfg = config.get();
  const skip = new Set((cfg.skipFolders || []).map((s) => s.toLowerCase()));
  const found = [];
  const missingFolders = [];
  for (const folder of cfg.watchFolders) {
    if (!fs.existsSync(folder)) {
      missingFolders.push(folder);
      continue;
    }
    walk(folder, 0, cfg.scanMaxDepth, skip, found);
  }
  const state = migrateState(found, loadState());
  jobs = found.map((file) => buildJob(file, state[jobId(file)] || {}));
  await checkChannel(jobs, state);
  // YouTube xử lý video sau khi API trả 200 (có thể báo lỗi "quá dài", bị từ chối, bị xoá):
  // đọc lại trạng thái thật để tab Upload/Lịch đăng không báo "đã lên kênh" sai.
  await refreshYtStatus(jobs).catch(() => {});
  jobs.sort((a, b) => (a.status === b.status ? a.folder.localeCompare(b.folder) : statusRank(a.status) - statusRank(b.status)));
  lastScan = { at: new Date().toISOString(), count: jobs.length, missingFolders };
  return { jobs: listJobs(), lastScan };
}

function statusRank(s) {
  return { uploading: 0, queued: 1, maybe: 2, ready: 3, error: 4, invalid: 5, waiting: 6, 'on-channel': 7, done: 8 }[s] ?? 9;
}

// Đối chiếu với video đã có trên kênh (cùng quy tắc với tab Studio)
async function checkChannel(list, state) {
  const st = studiosLib();
  const scanned = st.getLastScan();
  const byJson = new Map();
  if (scanned) for (const s of scanned.studios) for (const e of s.episodes || []) if (e.uploadJson) byJson.set(path.resolve(e.uploadJson).toLowerCase(), e);
  const cache = new Map();
  const pairs = [];
  for (const j of list) {
    if (['done', 'uploading', 'queued', 'waiting'].includes(j.status) || !j.channelId) continue;
    // 1) tab Studio đã biết tập này (kể cả bạn đánh dấu tay)
    const ep = byJson.get(path.resolve(j.file).toLowerCase());
    if (ep && ['on-channel', 'uploaded', 'maybe'].includes(ep.state) && ep.match) {
      setMatch(j, ep.state === 'maybe' ? 'maybe' : 'on-channel', ep.match);
      continue;
    }
    // 2) tự so tiêu đề với video trên kênh
    if (!cache.has(j.channelId)) {
      try {
        cache.set(j.channelId, await st.channelVideos(j.channelId));
      } catch (e) {
        cache.set(j.channelId, null);
      }
    }
    const videos = cache.get(j.channelId);
    if (!videos) {
      j.warnings.push('Chưa kiểm tra được trùng với video trên kênh');
      continue;
    }
    const rejected = new Set(((state[j.id] || {}).notMatch) || []);
    const names = [j.title, ...(j.altTitles || [])].filter(Boolean);
    for (const v of videos) {
      if (rejected.has(v.id)) continue;
      let sc = 0;
      for (const n of names) sc = Math.max(sc, st.similarity(n, v.title));
      if (sc >= 0.45) pairs.push({ j, v, score: sc });
    }
  }
  // ghép 1-1: mỗi video trên kênh chỉ ứng với 1 job (video đã có upload.result.json của job khác thì bỏ)
  const used = new Set(list.filter((x) => x.result && x.result.videoId).map((x) => x.result.videoId));
  for (const x of list) if (x.match && x.match.videoId) used.add(x.match.videoId);
  const done = new Set();
  pairs.sort((a, b) => b.score - a.score);
  for (const { j, v, score } of pairs) {
    if (done.has(j) || used.has(v.id) || j.match) continue;
    done.add(j);
    used.add(v.id);
    setMatch(j, score >= 0.75 ? 'on-channel' : 'maybe', {
      videoId: v.id,
      title: v.title,
      score: Math.round(score * 100),
      privacy: v.privacy,
      how: score >= 0.75 ? 'auto' : 'maybe'
    });
  }
}

function setMatch(j, status, match) {
  j.match = match;
  if (['ready', 'invalid', 'error'].includes(j.status)) j.status = status;
}

// ---------- Trạng thái thật của video trên YouTube ----------
// Upload xong, API trả 200 nhưng YouTube còn xử lý: video có thể bị đánh lỗi (quá dài khi kênh chưa
// xác minh, codec hỏng, bị từ chối vì bản quyền...) hoặc bị xoá. Phải đọc lại videos.list mới biết.
const YT_CHECK_TTL = 10 * 60 * 1000;
const YT_BAD = ['failed', 'rejected', 'deleted'];

function ytIssueOf(v) {
  if (!v) return { state: 'deleted', reason: 'Video không còn trên kênh (đã bị xoá hoặc YouTube không giữ lại)' };
  const st = v.status || {};
  const code = st.failureReason || st.rejectionReason || '';
  const hint = /length|long/i.test(code) ? ' - video dài quá hạn mức của kênh (kênh chưa xác minh chỉ được 15 phút)' : '';
  if (st.uploadStatus === 'failed') return { state: 'failed', reason: `YouTube xử lý thất bại${code ? ` (${code})` : ''}${hint}` };
  if (st.uploadStatus === 'rejected') return { state: 'rejected', reason: `YouTube từ chối video${code ? ` (${code})` : ''}${hint}` };
  if (st.uploadStatus === 'deleted') return { state: 'deleted', reason: 'Video đã bị xoá trên kênh' };
  const pd = v.processingDetails || {};
  if (pd.processingStatus === 'failed') {
    return { state: 'failed', reason: `YouTube xử lý thất bại${pd.processingFailureReason ? ` (${pd.processingFailureReason})` : ''}${hint}` };
  }
  if (st.uploadStatus === 'uploaded' || pd.processingStatus === 'processing') return { state: 'processing', reason: 'YouTube đang xử lý video' };
  return { state: 'ok', reason: '' };
}

// Đọc trạng thái của các video đã lên kênh (1 unit cho mỗi 50 video). Mặc định chỉ kiểm lại video
// chưa kiểm trong YT_CHECK_TTL để không tốn quota mỗi lần quét.
async function refreshYtStatus(list, { force = false, ids = null, ttl = YT_CHECK_TTL } = {}) {
  const now = Date.now();
  const targets = list.filter((j) => !j.hiddenReason && ['done', 'on-channel'].includes(j.status) && videoIdOf(j) && (!ids || ids.includes(j.id)));
  const stale = targets.filter((j) => force || !j.ytCheck || now - new Date(j.ytCheck.at).getTime() > ttl);
  if (!stale.length) return [];
  const byChannel = new Map();
  for (const j of stale) {
    if (!j.channelId) continue;
    if (!byChannel.has(j.channelId)) byChannel.set(j.channelId, []);
    byChannel.get(j.channelId).push(j);
  }
  const checks = [];
  const problems = [];
  for (const [channelId, group] of byChannel) {
    const found = new Map();
    let readable = true;
    for (let i = 0; i < group.length; i += 50) {
      const chunk = group.slice(i, i + 50);
      try {
        const res = await google.api(channelId, 'https://www.googleapis.com/youtube/v3/videos', {
          query: { part: 'status,processingDetails', id: chunk.map((j) => videoIdOf(j)).join(',') }
        });
        quota.add(1);
        for (const v of res.items || []) found.set(v.id, v);
      } catch (e) {
        readable = false; // lỗi mạng/quota: giữ trạng thái cũ, lần quét sau thử lại
        break;
      }
    }
    if (!readable) continue;
    for (const j of group) {
      const videoId = videoIdOf(j);
      const next = { at: new Date().toISOString(), videoId, ...ytIssueOf(found.get(videoId)) };
      checks.push({ id: j.id, check: next });
      j.ytCheck = next;
      if (YT_BAD.includes(next.state)) {
        problems.push({ id: j.id, videoId, state: next.state, reason: next.reason, title: j.title, channelTitle: j.channelTitle, folderName: j.folderName });
      }
    }
  }
  // đọc lại state ngay trước khi ghi: trong lúc gọi API có thể có upload khác vừa cập nhật
  if (checks.length) {
    const fresh = loadState();
    for (const c of checks) fresh[c.id] = { ...(fresh[c.id] || {}), ytCheck: c.check };
    writeJson(STATE_FILE, fresh);
  }
  return problems;
}

// Ghi upload.result.json cho job đã có trên kênh → không hiện trong "Chưa upload" nữa
function markDone(id, videoId) {
  const j = findJob(id);
  if (!j) throw new Error('Không có job này');
  const vid = videoId || (j.match && j.match.videoId);
  if (!vid) throw new Error('Chưa biết video nào trên kênh');
  // một video trên kênh chỉ thuộc về một tập
  const owner = jobs.find((x) => x.id !== id && x.result && x.result.videoId === vid);
  if (owner) throw new Error(`Video này đã được gán cho tập khác (${owner.folderName}) - kiểm tra lại`);
  const result = {
    videoId: vid,
    url: `https://youtu.be/${vid}`,
    studio: `https://studio.youtube.com/video/${vid}/edit`,
    channelId: j.channelId,
    channelTitle: j.channelTitle,
    title: (j.match && j.match.title) || j.title,
    markedAt: new Date().toISOString(),
    note: 'Đánh dấu đã có trên kênh (không upload bằng tool)'
  };
  writeJson(path.join(j.folder, 'upload.result.json'), result);
  j.status = 'done';
  j.result = result;
  return result;
}

function rejectMatch(id, videoId) {
  const s = loadState();
  const cur = (s[id] && s[id].notMatch) || [];
  saveState(id, { notMatch: [...new Set([...cur, videoId])] });
  const j = findJob(id);
  if (j && ['maybe', 'on-channel'].includes(j.status)) {
    j.status = j.problems.length ? 'invalid' : 'ready';
    j.match = null;
  }
}

// Upload lại: tập đã lên kênh nhưng video hỏng / bị xoá / sai nội dung → giữ file kết quả cũ lại
// (đổi tên để tra cứu), bỏ đánh dấu "đã xong" rồi cho upload lại thành MỘT VIDEO MỚI.
async function reupload(id, { start = true } = {}) {
  const j = findJob(id);
  if (!j) throw new Error('Không có job này');
  if (active === id || queue.includes(id)) throw new Error('Video này đang trong hàng upload');
  if (!j.videoPath || !fs.existsSync(j.videoPath)) throw new Error('Không thấy file video để upload lại - dựng lại rồi bấm Quét lại');
  const oldVideoId = videoIdOf(j);
  const saved = loadState();
  const s = saved[id] || {};
  // video cũ (nếu còn trên kênh) không được khớp lại vào tập này, nếu không sẽ bị chặn upload
  if (oldVideoId) s.notMatch = [...new Set([...(s.notMatch || []), oldVideoId])];
  s.result = null;
  s.sessionUri = null;
  s.ytCheck = null;
  s.status = 'ready';
  s.error = null;
  s.reuploads = [...(s.reuploads || []).slice(-9), { at: new Date().toISOString(), oldVideoId: oldVideoId || null }];
  saved[id] = s;
  writeJson(STATE_FILE, saved);

  const resultFile = path.join(j.folder, 'upload.result.json');
  if (fs.existsSync(resultFile)) {
    const stamp = new Date().toISOString().replace(/:/g, '-').replace(/\..*/, '');
    try {
      fs.renameSync(resultFile, path.join(j.folder, `upload.result.${stamp}.json`));
    } catch (e) {
      throw new Error(`Không đổi tên được upload.result.json để upload lại: ${e.message}`);
    }
  }

  Object.assign(j, buildJob(j.file, s));
  j.match = null;
  const started = start ? enqueue([id], { force: true }).includes(id) : false;
  return { job: listJobs().find((x) => x.id === id) || null, started, oldVideoId };
}

// Video lỗi / bị xoá mà bạn đã tự up lại trong Studio: tìm video mới trên kênh (so tiêu đề) và gắn vào tập này.
// Có videoId (link) thì dùng luôn. Chỉ có ứng viên chưa chắc → trả danh sách để bạn chọn.
async function linkNewVideo(id, { videoId = null } = {}) {
  const j = findJob(id);
  if (!j) throw new Error('Không có job này');
  if (!j.channelId) throw new Error('Tập này chưa nhận ra kênh');
  const oldVid = videoIdOf(j);
  let vid = videoId ? parseVideoId(videoId) : null;
  if (videoId && !vid) throw new Error('Link / ID video không hợp lệ');
  if (vid && vid === oldVid) throw new Error('Đây chính là video cũ bị lỗi');
  let picked = null;
  if (!vid) {
    const st = studiosLib();
    const videos = (await st.channelVideos(j.channelId, true)) || [];
    const owned = new Set(jobs.filter((x) => x.id !== id).map((x) => videoIdOf(x)).filter(Boolean));
    const names = [j.title, ...(j.altTitles || [])].filter(Boolean);
    const scored = videos
      .filter((v) => v.id !== oldVid && !owned.has(v.id))
      .map((v) => ({ ...v, score: Math.max(...names.map((n) => st.similarity(n, v.title))) }))
      .sort((a, b) => b.score - a.score);
    const best = scored[0];
    if (!best || best.score < 0.45) return { linked: false, candidates: [], message: 'Không thấy video nào trên kênh giống tiêu đề tập này - dán link video mới vào.' };
    if (best.score < 0.75 || (scored[1] && scored[1].score >= 0.75)) {
      return { linked: false, candidates: scored.filter((v) => v.score >= 0.45).slice(0, 5).map((v) => ({ id: v.id, title: v.title, publishedAt: v.publishedAt, privacy: v.privacy, score: Math.round(v.score * 100) })) };
    }
    vid = best.id;
    picked = best;
  }
  // cất kết quả cũ (đổi tên file) như "Upload lại", nhưng không upload - gắn video mới vào
  await reupload(id, { start: false });
  const result = markDone(id, vid);
  result.note = `Đã up lại tay, thay video lỗi ${oldVid || ''}`.trim();
  if (picked) result.title = picked.title;
  writeJson(path.join(j.folder, 'upload.result.json'), result);
  const job = findJob(id);
  job.result = result;
  await refreshYtStatus(jobs, { force: true, ids: [id] }).catch(() => []);
  appendLog({ id, ok: true, kind: 'relink', videoId: vid, oldVideoId: oldVid });
  return { linked: true, videoId: vid, title: result.title, ytCheck: job.ytCheck };
}

// Ẩn thông báo "video lỗi" (vd video cũ đã xoá, không cần theo dõi nữa). Lỗi của video khác vẫn báo.
function dismissBroken(id) {
  const j = findJob(id);
  if (!j) throw new Error('Không có job này');
  const vid = (j.ytCheck && j.ytCheck.videoId) || videoIdOf(j);
  saveState(id, { brokenDismissed: vid });
  j.brokenDismissed = vid;
  return { dismissed: vid };
}

// Kiểm tra lỗi phía YouTube cho các video đã lên kênh (dùng cho nút "Kiểm tra lỗi YouTube")
async function checkVideos({ ids = null, force = true } = {}) {
  if (!lastScan) await scan();
  const problems = await refreshYtStatus(jobs, { force, ids });
  return {
    at: new Date().toISOString(),
    checked: jobs.filter((j) => ['done', 'on-channel'].includes(j.status) && videoIdOf(j)).length,
    problems
  };
}

// Chuyển "2026-12-12 19:00" (không múi giờ) thành giờ Việt Nam
// Chuẩn hoá giờ hẹn viết tay: "2026-12-13 15:30", "13/12/2026 15:30", hoặc bị đảo ngày/tháng "2026-13-12 15:30".
// Trả về { value, note } - note khác rỗng khi tool đã phải tự đoán lại.
function normalizePublishAt(v) {
  let s = String(v).trim().replace(/\s+/g, ' ');
  let note = '';
  const vn = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ T](?:lúc )?(\d{1,2})[:h](\d{2}))?$/i.exec(s);
  if (vn) {
    s = `${vn[3]}-${vn[2].padStart(2, '0')}-${vn[1].padStart(2, '0')} ${(vn[4] || '00').padStart(2, '0')}:${vn[5] || '00'}`;
  }
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(.*)$/.exec(s);
  if (m) {
    let mo = +m[2], d = +m[3];
    if (mo > 12 && d <= 12) {
      [mo, d] = [d, mo];
      note = `publishAt "${v}" bị đảo ngày/tháng - tool hiểu là ngày ${d}/${mo}/${m[1]}`;
    }
    s = `${m[1]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}${m[4]}`;
  }
  return { value: s, note };
}

function parsePublishAt(v, out) {
  if (!v) return null;
  const n = normalizePublishAt(v);
  let s = n.value.replace(' ', 'T');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s += 'T00:00';
  if (/^\d{4}-\d{2}-\d{2}T\d{1,2}:\d{2}$/.test(s)) s = s.replace(/T(\d):/, 'T0$1:') + ':00';
  if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) s += '+07:00';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return 'invalid';
  // Chặn ngày không tồn tại (31/02 bị JS lặng lẽ đẩy sang tháng sau)
  const ymd = /^(\d{4})-(\d{2})-(\d{2})T/.exec(s);
  if (ymd && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(String(v).trim())) {
    const local = new Date(d.getTime() + 7 * 3600 * 1000);
    if (local.getUTCMonth() + 1 !== +ymd[2] || local.getUTCDate() !== +ymd[3]) return 'invalid';
  }
  if (out && n.note) out.push(n.note);
  return d.toISOString();
}

function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
}

function buildJob(file, saved) {
  const folder = path.dirname(file);
  const id = jobId(file);
  const problems = [];
  const warnings = [];
  let spec = {};
  try {
    spec = JSON.parse(readText(file));
  } catch (e) {
    problems.push(`upload.json lỗi cú pháp: ${e.message}`);
  }
  const rel = (p) => (p ? path.resolve(folder, String(p)) : null);

  // Video: tìm đúng tên; không có thì tìm file cùng tên nhưng khác dấu câu
  // (Windows không cho ? : " trong tên file, nên "Tiêu đề?.mp4" thực tế là "Tiêu đề.mp4");
  // vẫn không có thì lấy file video thành phẩm duy nhất trong thư mục; không có video nào → chờ dựng
  const vids = safeList(folder).filter((f) => VIDEO_EXT.includes(path.extname(f).toLowerCase()) && !/preview|xem-truoc|kokoro|test|nhap|silent/i.test(f));
  let videoPath = rel(spec.video);
  let waitingVideo = false;
  if (!videoPath || !fs.existsSync(videoPath)) {
    const want = spec.video ? nameKey(path.basename(String(spec.video))) : null;
    const same = want ? vids.find((f) => nameKey(f) === want) : null;
    if (same) videoPath = path.join(folder, same);
    else if (vids.length === 1) {
      if (spec.video) warnings.push(`Không có "${path.basename(String(spec.video))}" - dùng file ${vids[0]}`);
      videoPath = path.join(folder, vids[0]);
    } else if (vids.length > 1) {
      problems.push(spec.video ? `Không thấy "${path.basename(String(spec.video))}" trong ${vids.length} file video của thư mục` : `Có ${vids.length} file video trong thư mục - hãy ghi rõ "video"`);
      videoPath = null;
    } else {
      waitingVideo = true; // chưa dựng xong
      videoPath = null;
    }
  }
  let videoSize = 0;
  if (videoPath) {
    try {
      videoSize = fs.statSync(videoPath).size;
    } catch (e) {
      problems.push(`Không đọc được file video: ${path.basename(videoPath)}`);
    }
  }

  let description = spec.description || '';
  if (!description && spec.descriptionFile) {
    try {
      description = readText(rel(spec.descriptionFile));
    } catch (e) {
      problems.push(`Không đọc được descriptionFile: ${spec.descriptionFile}`);
    }
  }
  let title = (spec.title || '').trim();
  if (!title && spec.titleFile) {
    try {
      title = readText(rel(spec.titleFile)).split(/\r?\n/).find((l) => l.trim()) || '';
      title = title.trim();
    } catch (e) {
      problems.push(`Không đọc được titleFile: ${spec.titleFile}`);
    }
  }
  if (!title) problems.push('Thiếu tiêu đề (title)');
  if (title.length > 100) problems.push(`Tiêu đề dài ${title.length} ký tự (tối đa 100)`);
  if (/[<>]/.test(title)) problems.push('Tiêu đề không được chứa ký tự < hoặc >');
  if (Buffer.byteLength(description, 'utf8') > 5000) problems.push('Mô tả vượt 5000 byte');
  if (/[<>]/.test(description)) warnings.push('Mô tả có ký tự < > - YouTube sẽ từ chối, hãy bỏ đi');

  let tags = spec.tags || [];
  if (typeof tags === 'string') tags = tags.split(',');
  tags = tags.map((t) => String(t).trim()).filter(Boolean);
  const tagLen = tags.reduce((s, t) => s + t.length + (t.includes(' ') ? 2 : 0), 0) + Math.max(0, tags.length - 1);
  if (tagLen > 500) problems.push(`Tag tổng ${tagLen} ký tự (tối đa 500)`);

  let channel = google.resolveChannel(spec.channel);
  if (!channel && spec.channel) {
    // upload.json tạo từ tab Studio ghi alias gợi ý (vd "tamlinh") - dùng kênh bạn đã chọn cho studio đó
    const st = studiosLib();
    const prof = st.listProfiles().find(
      (p) => p.id === spec._studio || p.id === spec.channel || (st.DEFAULT_PROFILES.find((d) => d.id === p.id) || {}).channel === spec.channel
    );
    if (prof) channel = google.resolveChannel(prof.channel);
  }
  if (!spec.channel) problems.push('Thiếu "channel" (alias, ID hoặc tên kênh)');
  else if (!channel) problems.push(`Chưa kết nối kênh "${spec.channel}"`);
  else if (channel.needsReconnect) problems.push(`Kênh ${channel.title} cần kết nối lại`);

  let privacy = (spec.privacy || 'private').toLowerCase();
  if (!['private', 'unlisted', 'public'].includes(privacy)) {
    problems.push(`privacy phải là private / unlisted / public`);
    privacy = 'private';
  }
  const publishAt = parsePublishAt(spec.publishAt, warnings);
  if (publishAt === 'invalid') problems.push(`publishAt không hợp lệ: ${spec.publishAt}`);
  else if (publishAt) {
    if (isLate(publishAt)) warnings.push('Giờ hẹn đã qua (hoặc còn dưới 15 phút) - bấm "Upload ngay" để đăng công khai luôn, bỏ giờ hẹn');
    else if (privacy !== 'private') warnings.push('Có publishAt nên video sẽ được đặt "private" và tự công khai đúng giờ');
  }

  const thumbnail = rel(spec.thumbnail);
  if (thumbnail && !fs.existsSync(thumbnail)) problems.push(`Không thấy thumbnail: ${spec.thumbnail}`);
  else if (thumbnail && fs.statSync(thumbnail).size > 2 * 1024 * 1024) problems.push('Thumbnail vượt 2MB');

  const captions = (spec.captions || []).map((c) => ({ ...c, path: rel(c.file) }));
  for (const c of captions) {
    if (!c.path || !fs.existsSync(c.path)) problems.push(`Không thấy file phụ đề: ${c.file}`);
    if (!c.language) problems.push(`Phụ đề ${c.file} thiếu "language"`);
  }

  // Đã upload chưa?
  const resultFile = path.join(folder, 'upload.result.json');
  const result = readJson(resultFile, null);

  let status = problems.length ? 'invalid' : 'ready';
  if (saved.status === 'error') status = problems.length ? 'invalid' : 'error';
  if (waitingVideo) status = 'waiting';
  if (queue.includes(id)) status = 'queued';
  if (active === id) status = 'uploading';
  if (result && result.videoId) status = 'done';

  // Ẩn khỏi tab Upload: studio đã ẩn, tập đã ẩn ở tab Studio, hoặc kênh chưa / không còn kết nối
  let hiddenReason = null;
  let hiddenCode = null;
  const studio = studioOf(folder);
  if (studio) {
    if (studio.profile.enabled === false) {
      hiddenReason = `Studio "${studio.profile.name}" đã ẩn`;
      hiddenCode = 'studio-hidden';
    } else if ((studio.profile.hiddenEpisodes || []).some((h) => isInside(folder, path.join(studio.rootAbs, h)))) {
      hiddenReason = 'Tập đã ẩn ở tab Studio';
      hiddenCode = 'episode-hidden';
    }
  }
  if (!hiddenReason && !channel) {
    hiddenReason = spec.channel ? `Kênh "${spec.channel}" chưa kết nối` : 'Chưa ghi kênh';
    // lỗi cấu hình, không phải ẩn có chủ ý: tab Lịch đăng phải báo ra
    hiddenCode = spec.channel ? 'channel-unresolved' : 'no-channel';
  }

  return {
    id,
    hiddenReason,
    hiddenCode,
    studioId: studio ? studio.profile.id : spec._studio || null,
    // Phụ đề CC hiện ở phía trên video (không che phụ đề cứng): "captionsTop" trong upload.json, hoặc bật ở studio
    brokenDismissed: saved.brokenDismissed || null,
    captionsTop: spec.captionsTop !== undefined ? !!spec.captionsTop : !!(studio && studio.profile.captionsTop),
    altTitles: Array.isArray(spec._tieuDeKhac) ? spec._tieuDeKhac : [],
    match: null,
    // chỉ giữ trạng thái YouTube nếu nó thuộc đúng video đang gắn với tập này
    ytCheck: result && result.videoId ? (saved.ytCheck && saved.ytCheck.videoId === result.videoId ? saved.ytCheck : null) : saved.ytCheck || null,
    file,
    folder,
    folderName: folder.split(/[\\/]/).slice(-2).join(' / '),
    status,
    problems,
    warnings,
    error: saved.status === 'error' ? saved.error : null,
    resumable: !!saved.sessionUri && saved.status !== 'done',
    result,
    autoUpload: !!spec.autoUpload,
    channelRef: spec.channel || '',
    channelId: channel ? channel.id : null,
    channelTitle: channel ? channel.title : null,
    videoPath,
    videoSize,
    title,
    description,
    tags,
    thumbnail,
    captions,
    privacy: publishAt && publishAt !== 'invalid' ? 'private' : privacy,
    publishAt: publishAt === 'invalid' ? null : publishAt,
    overdue: !!(publishAt && publishAt !== 'invalid' && isLate(publishAt)),
    playlist: spec.playlist || null,
    playlistName: spec.playlistName || null,
    pinnedComment: spec.pinnedComment || null,
    // Short → video dài: chọn trong tab Upload (lưu ở jobs-state) hoặc ghi "relatedVideo" (ID / link) trong upload.json
    related: saved.related !== undefined ? saved.related : parseVideoId(spec.relatedVideo) ? { videoId: parseVideoId(spec.relatedVideo), from: 'upload.json' } : null,
    localizations: cleanLocalizations(spec.localizations, warnings),
    audioLanguage: spec.audioLanguage || spec.language || null,
    categoryId: String(spec.categoryId || '22'),
    language: spec.language || null,
    madeForKids: !!spec.madeForKids,
    syntheticMedia: spec.syntheticMedia === undefined ? null : !!spec.syntheticMedia,
    notifySubscribers: spec.notifySubscribers === undefined ? true : !!spec.notifySubscribers
  };
}

// Giờ hẹn đã qua hoặc còn dưới 15 phút: YouTube không nhận giờ hẹn như vậy → đăng ngay
function isLate(publishAt) {
  return !!publishAt && new Date(publishAt).getTime() < Date.now() + 15 * 60 * 1000;
}

// Chế độ thực tế khi gửi lên YouTube (tính tại lúc upload, vì giờ hẹn có thể vừa trôi qua)
function effectiveStatus(job) {
  if (job.publishAt && isLate(job.publishAt)) return { privacyStatus: 'public', publishAt: null, now: true };
  if (job.publishAt) return { privacyStatus: 'private', publishAt: job.publishAt, now: false };
  return { privacyStatus: job.privacy, publishAt: null, now: false };
}

function isInside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// Thư mục thuộc studio nào (studio có thư mục gốc dài nhất chứa nó, vd Chinese-Glow/hanzi-viet trước Chinese-Glow)
function studioOf(folder) {
  const root = config.get().youtubeRoot;
  let best = null;
  for (const p of studiosLib().listProfiles()) {
    const rootAbs = path.join(root, p.root);
    if (isInside(folder, rootAbs) && (!best || rootAbs.length > best.rootAbs.length)) best = { profile: p, rootAbs };
  }
  return best;
}

function nameKey(f) {
  return String(f)
    .replace(/\.[^.]+$/, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function safeList(dir) {
  try {
    return fs.readdirSync(dir);
  } catch (e) {
    return [];
  }
}

function listJobs() {
  return jobs.map((j) => ({ ...j, thumbDue: thumbDue(j), captionsTopDue: captionsTopDue(j), captionsTopCost: captionsTopCost(j), short: isShortJob(j), relatedVideoId: relatedVideoId(j), relatedPending: !!(j.related && !relatedVideoId(j)), commentDue: commentDue(j), live: live.get(j.id) || null, pushing: pushing.get(j.id) || null, status: currentStatus(j), qc: j.videoPath && !['done', 'on-channel'].includes(j.status) ? qc.statusOf(j) : null }));
}

function currentStatus(j) {
  if (active === j.id) return 'uploading';
  if (queue.includes(j.id)) return 'queued';
  return j.status;
}

function findJob(id) {
  return jobs.find((j) => j.id === id);
}

// ---------- Hàng đợi ----------
// Video soát ra CẦN SỬA thì bị chặn, trừ khi bấm "Vẫn upload" (force)
function enqueue(ids, { force = false, blocked = [] } = {}) {
  const added = [];
  for (const id of ids) {
    const j = findJob(id);
    if (!j) continue;
    // đọc lại upload.json để lấy bản mới nhất
    const keep = j.match;
    const fresh = buildJob(j.file, loadState()[id] || {});
    Object.assign(j, fresh);
    if (keep && ['ready', 'error'].includes(j.status)) {
      j.match = keep;
      j.status = keep.how === 'maybe' ? 'maybe' : 'on-channel';
    }
    // "maybe" vẫn cho upload nếu bạn bấm Upload (vd tập khác nhưng tiêu đề na ná); "on-channel" thì chặn
    if (!['ready', 'error', 'maybe'].includes(j.status)) continue;
    if (queue.includes(id) || active === id) continue;
    if (!force && qc.statusOf(j).state === 'loi') {
      blocked.push(id);
      continue;
    }
    queue.push(id);
    added.push(id);
  }
  runQueue();
  return added;
}

function cancel(id) {
  const q = queue.indexOf(id);
  if (q >= 0) {
    queue.splice(q, 1);
    return true;
  }
  if (active === id) {
    const l = live.get(id);
    if (l) l.cancel = true;
    return true;
  }
  return false;
}

async function runQueue() {
  if (active) return;
  const id = queue.shift();
  if (!id) return;
  active = id;
  const job = findJob(id);
  try {
    await uploadJob(job);
  } catch (e) {
    saveState(id, { status: 'error', error: e.message });
    job.status = 'error';
    job.error = e.message;
    appendLog({ id, title: job.title, channel: job.channelTitle, ok: false, error: e.message });
  } finally {
    live.delete(id);
    active = null;
    setImmediate(runQueue);
  }
}

function appendLog(entry) {
  const log = readJson(LOG_FILE, []);
  log.unshift({ at: new Date().toISOString(), ...entry });
  writeJson(LOG_FILE, log.slice(0, 500));
}

// ---------- Upload ----------
async function uploadJob(job) {
  if (!job.channelId) throw new Error('Chưa xác định được kênh');
  const state = { progress: 0, bytesSent: 0, total: job.videoSize, speed: 0, phase: 'Khởi tạo', cancel: false };
  live.set(job.id, state);
  saveState(job.id, { status: 'uploading', error: null });

  const saved = loadState()[job.id] || {};
  const mtime = fs.statSync(job.videoPath).mtimeMs;
  // chỉ chạy tiếp phiên cũ nếu file video không đổi (cùng dung lượng và giờ sửa)
  let sessionUri = saved.sessionUri && saved.videoSize === job.videoSize && saved.videoMtime === mtime ? saved.sessionUri : null;
  let offset = 0;

  if (sessionUri) {
    state.phase = 'Kiểm tra phiên upload cũ';
    const r = await queryOffset(job.channelId, sessionUri, job.videoSize);
    if (r.done) return finish(job, r.video, state);
    if (r.offset === null) sessionUri = null;
    else offset = r.offset;
  }

  if (!sessionUri) {
    sessionUri = await startSession(job);
    saveState(job.id, { sessionUri, videoSize: job.videoSize, videoMtime: mtime });
    offset = 0;
  }

  const chunk = Math.max(256 * 1024, Math.floor((config.get().chunkMB * 1024 * 1024) / (256 * 1024)) * 256 * 1024);
  const fd = fs.openSync(job.videoPath, 'r');
  let video = null;
  let retries = 0;
  try {
    while (!video) {
      if (state.cancel) {
        saveState(job.id, { status: 'cancelled' });
        throw new Error('Đã huỷ (có thể chạy tiếp từ chỗ dừng)');
      }
      const len = Math.min(chunk, job.videoSize - offset);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, offset);
      state.phase = 'Đang tải lên';
      const t0 = Date.now();
      let res;
      try {
        const token = await google.getAccessToken(job.channelId);
        res = await fetch(sessionUri, {
          method: 'PUT',
          redirect: 'manual',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Length': String(len),
            'Content-Range': `bytes ${offset}-${offset + len - 1}/${job.videoSize}`
          },
          body: buf
        });
      } catch (e) {
        res = { status: 0, netError: e };
      }

      if (res.status === 308) {
        const range = res.headers.get('range');
        offset = range ? Number(range.split('-')[1]) + 1 : 0;
        retries = 0;
      } else if (res.status === 200 || res.status === 201) {
        video = await res.json();
        offset = job.videoSize;
      } else if (res.status === 0 || res.status >= 500 || res.status === 429) {
        retries += 1;
        if (retries > 8) throw new Error(`Upload lỗi mạng / máy chủ quá nhiều lần (${res.status || res.netError.message})`);
        state.phase = `Mất kết nối, thử lại lần ${retries}...`;
        await sleep(Math.min(60000, 2000 * 2 ** (retries - 1)));
        const r = await queryOffset(job.channelId, sessionUri, job.videoSize);
        if (r.done) video = r.video;
        else if (r.offset !== null) offset = r.offset;
        continue;
      } else if (res.status === 404 || res.status === 410) {
        saveState(job.id, { sessionUri: null });
        throw new Error('Phiên upload đã hết hạn - bấm Upload lại để bắt đầu từ đầu');
      } else {
        const j = await res.json().catch(() => ({}));
        throw new Error(google.apiErrorMessage(j, res.status));
      }
      const dt = (Date.now() - t0) / 1000;
      state.speed = dt > 0 ? len / dt : 0;
      state.bytesSent = offset;
      state.progress = job.videoSize ? offset / job.videoSize : 1;
    }
  } finally {
    fs.closeSync(fd);
  }
  return finish(job, video, state);
}

// Ban dich tieu de + mo ta: { "vi": { "title": "...", "description": "..." }, ... }
function cleanLocalizations(loc, warnings) {
  if (!loc || typeof loc !== 'object') return null;
  const out = {};
  for (const [lang, v] of Object.entries(loc)) {
    if (!v || !v.title) continue;
    let title = String(v.title).replace(/[<>]/g, '').slice(0, 100);
    let description = String(v.description || '').replace(/[<>]/g, '');
    while (Buffer.byteLength(description, 'utf8') > 5000) description = description.slice(0, -50);
    out[lang] = { title, description };
  }
  if (Object.keys(out).length && warnings) warnings.push(`Có bản dịch tiêu đề/mô tả: ${Object.keys(out).join(', ')}`);
  return Object.keys(out).length ? out : null;
}

async function startSession(job) {
  const snippet = {
    title: job.title,
    description: job.description,
    tags: job.tags,
    categoryId: job.categoryId
  };
  if (job.language) snippet.defaultLanguage = job.language;
  if (job.audioLanguage) snippet.defaultAudioLanguage = job.audioLanguage;
  const status = {
    privacyStatus: (job.sentStatus = effectiveStatus(job)).privacyStatus,
    selfDeclaredMadeForKids: job.madeForKids,
    embeddable: true
  };
  if (job.sentStatus.publishAt) status.publishAt = job.sentStatus.publishAt;
  if (job.syntheticMedia !== null) status.containsSyntheticMedia = job.syntheticMedia;

  const res = await google.api(job.channelId, 'https://www.googleapis.com/upload/youtube/v3/videos', {
    method: 'POST',
    raw: true,
    query: { uploadType: 'resumable', part: job.localizations ? 'snippet,status,localizations' : 'snippet,status', notifySubscribers: String(job.notifySubscribers) },
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(job.videoSize),
      'X-Upload-Content-Type': 'video/*'
    },
    body: JSON.stringify(job.localizations ? { snippet, status, localizations: job.localizations } : { snippet, status })
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(google.apiErrorMessage(j, res.status));
  }
  quota.add(1, 'uploads');
  const loc = res.headers.get('location');
  if (!loc) throw new Error('YouTube không trả về địa chỉ phiên upload');
  return loc;
}

async function queryOffset(channelId, sessionUri, total) {
  try {
    const token = await google.getAccessToken(channelId);
    const res = await fetch(sessionUri, {
      method: 'PUT',
      redirect: 'manual',
      headers: { Authorization: `Bearer ${token}`, 'Content-Length': '0', 'Content-Range': `bytes */${total}` }
    });
    if (res.status === 200 || res.status === 201) return { done: true, video: await res.json() };
    if (res.status === 308) {
      const range = res.headers.get('range');
      return { done: false, offset: range ? Number(range.split('-')[1]) + 1 : 0 };
    }
    return { done: false, offset: null };
  } catch (e) {
    return { done: false, offset: null };
  }
}

async function finish(job, video, state) {
  const warnings = [];
  const videoId = video.id;
  state.progress = 1;
  state.bytesSent = job.videoSize;

  // Thumbnail
  let thumbSet = null;
  if (job.thumbnail) {
    state.phase = 'Đặt thumbnail';
    try {
      thumbSet = await putThumbnail(job, videoId);
    } catch (e) {
      warnings.push(`Thumbnail: ${e.message}`);
    }
  }

  // Playlist (theo ID, hoặc theo tên playlist có sẵn trên kênh)
  if (job.playlist || job.playlistName) {
    state.phase = 'Thêm vào playlist';
    try {
      const playlistId = job.playlist || (await findPlaylist(job.channelId, job.playlistName));
      if (!playlistId) throw new Error(`Không thấy playlist "${job.playlistName}" trên kênh - tạo playlist này trong YouTube Studio rồi thêm video vào`);
      await google.api(job.channelId, 'https://www.googleapis.com/youtube/v3/playlistItems', {
        method: 'POST',
        query: { part: 'snippet' },
        body: { snippet: { playlistId, resourceId: { kind: 'youtube#video', videoId } } }
      });
      quota.add(50);
    } catch (e) {
      warnings.push(`Playlist: ${e.message}`);
    }
  }
  if (job.pinnedComment) warnings.push(`Nhớ ghim bình luận: ${job.pinnedComment.slice(0, 120)}`);

  // Phụ đề
  for (const c of job.captions || []) {
    state.phase = `Tải phụ đề ${c.language}`;
    try {
      await insertCaption(job.channelId, videoId, c, job.captionsTop);
      quota.add(400);
    } catch (e) {
      warnings.push(`Phụ đề ${c.language}: ${e.message}`);
    }
  }

  // Kiểm tra trạng thái thật sau upload (bị khoá riêng tư nếu project chưa audit)
  let finalPrivacy = video.status && video.status.privacyStatus;
  const sent = job.sentStatus || effectiveStatus(job);
  const wanted = sent.privacyStatus;
  if (finalPrivacy && finalPrivacy !== wanted) {
    warnings.push(
      `YouTube đặt video ở chế độ "${finalPrivacy}" thay vì "${wanted}" - project API chưa qua audit nên video bị khoá riêng tư`
    );
  }

  const result = {
    videoId,
    url: `https://youtu.be/${videoId}`,
    studio: `https://studio.youtube.com/video/${videoId}/edit`,
    channelId: job.channelId,
    channelTitle: job.channelTitle,
    title: job.title,
    privacy: finalPrivacy,
    publishAt: sent.publishAt,
    publishedNow: sent.now || undefined,
    uploadedAt: new Date().toISOString(),
    ...(thumbSet || {}),
    // phụ đề tải thành công + bản dịch tiêu đề đã gửi kèm video
    captionsPushed: (job.captions || []).map((c) => c.language).filter((l) => !warnings.some((w) => w.startsWith(`Phụ đề ${l}:`))),
    ...(job.captionsTop && (job.captions || []).length && !warnings.some((w) => w.startsWith('Phụ đề ')) ? { captionsTopAt: new Date().toISOString() } : {}),
    localizationsPushed: job.localizations ? Object.keys(job.localizations) : undefined,
    warnings
  };
  try {
    writeJson(path.join(job.folder, 'upload.result.json'), result);
  } catch (e) {
    warnings.push(`Không ghi được upload.result.json: ${e.message}`);
  }
  saveState(job.id, { status: 'done', sessionUri: null, error: null, ytCheck: null, result });
  appendLog({ id: job.id, ok: true, ...result });
  job.status = 'done';
  job.result = result;
  job.ytCheck = null;
  job.error = null;
  if (job.related) setTimeout(() => syncRelated(job.id).catch(() => {}), 5000);
  return result;
}

const playlistCache = new Map();
async function findPlaylist(channelId, name) {
  if (!name) return null;
  let list = playlistCache.get(channelId);
  if (!list) {
    list = [];
    let pageToken;
    for (let i = 0; i < 5; i++) {
      const res = await google.api(channelId, 'https://www.googleapis.com/youtube/v3/playlists', {
        query: { part: 'snippet', mine: 'true', maxResults: 50, pageToken }
      });
      quota.add(1);
      for (const p of res.items || []) list.push({ id: p.id, title: p.snippet.title });
      pageToken = res.nextPageToken;
      if (!pageToken) break;
    }
    playlistCache.set(channelId, list);
  }
  const norm = (s) => String(s).toLowerCase().replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  const want = norm(name);
  const hit = list.find((p) => norm(p.title) === want) || list.find((p) => norm(p.title).startsWith(want) || want.startsWith(norm(p.title)));
  return hit ? hit.id : null;
}

// Video đã đăng tay trong Studio: đẩy phụ đề + bản dịch tiêu đề/mô tả bằng API
// (không bị giới hạn audit như upload video). Bỏ qua thứ tiếng video đã có phụ đề.
const pushing = new Map(); // id -> { done, total, phase }
// từ lúc này tool upload phụ đề dạng "lên trên" (line:0%) cho studio bật CC lên trên
const TOP_SINCE = '2026-12-27T15:00:00Z';
async function pushExtras(id, { captions = true, localizations = true } = {}) {
  const j = findJob(id);
  if (!j) throw new Error('Không có job này');
  const videoId = (j.result && j.result.videoId) || (j.match && j.match.videoId);
  if (!videoId) throw new Error('Chưa biết video nào trên kênh - đăng video và bấm Quét lại trước');
  if (!j.channelId) throw new Error('Chưa xác định được kênh');
  if (pushing.has(id)) throw new Error('Đang đẩy phụ đề cho tập này');
  const report = { videoId, added: [], skipped: [], failed: [], localized: [] };
  const prog = { done: 0, total: 0, phase: 'Đọc phụ đề hiện có' };
  pushing.set(id, prog);
  try {
    if (captions && j.captions && j.captions.length) {
      const have = new Set();
      try {
        const res = await google.api(j.channelId, 'https://www.googleapis.com/youtube/v3/captions', { query: { part: 'snippet', videoId } });
        quota.add(50);
        for (const it of res.items || []) if (it.snippet.trackKind !== 'asr') have.add(String(it.snippet.language).toLowerCase());
      } catch (e) {
        report.failed.push(`Đọc phụ đề hiện có: ${e.message}`);
      }
      const todo = j.captions.filter((c) => {
        if (have.has(String(c.language).toLowerCase())) {
          report.skipped.push(c.language);
          return false;
        }
        return true;
      });
      prog.total = todo.length;
      for (const c of todo) {
        prog.phase = `Tải phụ đề ${c.language}`;
        try {
          await insertCaption(j.channelId, videoId, c, j.captionsTop);
          quota.add(400);
          report.added.push(c.language);
        } catch (e) {
          report.failed.push(`${c.language}: ${e.message}`);
        }
        prog.done += 1;
      }
    }
    if (localizations && j.localizations) {
      prog.phase = 'Thêm bản dịch tiêu đề/mô tả';
      try {
        const cur = await google.api(j.channelId, 'https://www.googleapis.com/youtube/v3/videos', { query: { part: 'snippet,localizations', id: videoId } });
        quota.add(1);
        const v = (cur.items || [])[0];
        if (!v) throw new Error('Không thấy video');
        const sn = v.snippet;
        const snippet = { title: sn.title, description: sn.description, tags: sn.tags, categoryId: sn.categoryId, defaultLanguage: sn.defaultLanguage || j.language || 'en' };
        if (sn.defaultAudioLanguage || j.audioLanguage) snippet.defaultAudioLanguage = sn.defaultAudioLanguage || j.audioLanguage;
        const loc = { ...(v.localizations || {}), ...j.localizations };
        delete loc[snippet.defaultLanguage];
        await google.api(j.channelId, 'https://www.googleapis.com/youtube/v3/videos', {
          method: 'PUT',
          query: { part: 'snippet,localizations' },
          body: { id: videoId, snippet, localizations: loc }
        });
        quota.add(50);
        report.localized = Object.keys(j.localizations);
      } catch (e) {
        report.failed.push(`Bản dịch tiêu đề/mô tả: ${e.message}`);
      }
    }
    // ghi lại vào upload.result.json
    const resultFile = path.join(j.folder, 'upload.result.json');
    const result = readJson(resultFile, null) || { videoId, url: `https://youtu.be/${videoId}`, channelId: j.channelId, title: j.title, markedAt: new Date().toISOString() };
    // lúc upload bị lỗi thêm vào playlist (vd hết quota) → thêm lại
    if ((result.warnings || []).some((w) => /^Playlist:/.test(w)) && (j.playlist || j.playlistName)) {
      prog.phase = 'Thêm vào playlist';
      try {
        const playlistId = j.playlist || (await findPlaylist(j.channelId, j.playlistName));
        if (!playlistId) throw new Error(`Không thấy playlist "${j.playlistName}" trên kênh`);
        await google.api(j.channelId, 'https://www.googleapis.com/youtube/v3/playlistItems', {
          method: 'POST',
          query: { part: 'snippet' },
          body: { snippet: { playlistId, resourceId: { kind: 'youtube#video', videoId } } }
        });
        quota.add(50);
        result.warnings = result.warnings.filter((w) => !/^Playlist:/.test(w));
        report.playlist = true;
      } catch (e) {
        report.failed.push(`Playlist: ${e.message}`);
      }
    }
    result.captionsPushed = [...new Set([...(result.captionsPushed || []), ...report.added, ...report.skipped])];
    // bỏ các dòng lỗi phụ đề của thứ tiếng nay đã có
    if (result.warnings) result.warnings = result.warnings.filter((w) => !result.captionsPushed.some((l) => w.startsWith(`Phụ đề ${l}:`)));
    // đủ phụ đề, đều là bản "lên trên" (thêm bây giờ, hoặc lúc upload sau khi tool đã dùng line:0%) → không nhắc đưa lên trên nữa
    const allIn = (j.captions || []).every((c) => result.captionsPushed.includes(c.language));
    const skippedTop = !report.skipped.length || new Date(result.uploadedAt || 0) >= new Date(TOP_SINCE);
    if (j.captionsTop && allIn && skippedTop && !report.failed.some((f) => f.startsWith('Phụ đề'))) result.captionsTopAt = result.captionsTopAt || new Date().toISOString();
    if (report.localized.length) result.localizationsPushed = report.localized;
    result.extrasAt = new Date().toISOString();
    writeJson(resultFile, result);
    j.result = result;
    if (['on-channel', 'maybe'].includes(j.status)) j.status = 'done';
    appendLog({ id, ok: !report.failed.length, kind: 'extras', ...report });
    return report;
  } finally {
    pushing.delete(id);
  }
}

// ---------- Phụ đề CC lên trên ----------
// YouTube giữ vị trí của file WebVTT ("line:0%" = sát mép trên; kiểu số dòng "line:0" YouTube có thể bỏ qua); .srt thì không có vị trí → luôn nằm dưới, che phụ đề cứng.
function toTopVtt(text) {
  const lines = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const out = ['WEBVTT', ''];
  let i = /^WEBVTT/.test(lines[0] || '') ? 1 : 0;
  // bỏ phần đầu (STYLE / NOTE / header) của VTT gốc cho tới cue đầu tiên
  if (i) while (i < lines.length && !lines[i].includes('-->')) i++;
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (l.includes('-->')) {
      const m = /^\s*([\d:.,]+)\s*-->\s*([\d:.,]+)/.exec(l);
      if (!m) continue;
      const fix = (t) => {
        let x = t.replace(',', '.');
        if (/^\d{1,2}:\d{2}\.\d+$/.test(x)) x = `00:${x}`; // mm:ss.mmm → hh:mm:ss.mmm
        return x.replace(/^(\d):/, '0$1:');
      };
      // bỏ số thứ tự SRT ngay trước dòng thời gian (VTT cho phép nhưng không cần)
      if (out.length && /^\d+$/.test(out[out.length - 1].trim())) out.pop();
      out.push(`${fix(m[1])} --> ${fix(m[2])} line:0%`);
    } else {
      out.push(l);
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

function captionMedia(c, top) {
  const raw = fs.readFileSync(c.path);
  if (!top) return raw;
  return Buffer.from(toTopVtt(raw.toString('utf8')), 'utf8');
}

function multipart(meta, media) {
  const boundary = `ytm${crypto.randomBytes(8).toString('hex')}`;
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`),
    media,
    Buffer.from(`\r\n--${boundary}--\r\n`)
  ]);
  return { body, headers: { 'Content-Type': `multipart/related; boundary=${boundary}` } };
}

async function insertCaption(channelId, videoId, c, top = false) {
  const { body, headers } = multipart({ snippet: { videoId, language: c.language, name: c.name || '', isDraft: false } }, captionMedia(c, top));
  await google.api(channelId, 'https://www.googleapis.com/upload/youtube/v3/captions', {
    method: 'POST',
    query: { part: 'snippet', uploadType: 'multipart' },
    headers,
    body
  });
}

async function updateCaption(channelId, trackId, c, top) {
  const { body, headers } = multipart({ id: trackId, snippet: { isDraft: false } }, captionMedia(c, top));
  await google.api(channelId, 'https://www.googleapis.com/upload/youtube/v3/captions', {
    method: 'PUT',
    query: { part: 'snippet', uploadType: 'multipart' },
    headers,
    body
  });
}

function captionsTopDue(j) {
  if (!(j.captionsTop && j.status === 'done' && j.result && j.result.videoId && j.captions && j.captions.length && !j.result.captionsTopAt)) return false;
  // còn thứ tiếng chưa lên kênh thì để nút "Đẩy N phụ đề" lo (tool đẩy bản lên trên)
  return j.captions.every((c) => (j.result.captionsPushed || []).includes(c.language));
}

const captionsTopCost = (j) => 50 + (j.captions || []).length * 450;

// ---------- Thumbnail ----------
// Đặt thumbnail và ghi lại dấu vết file (thời gian sửa + dung lượng) để biết sau này file trên máy có đổi không.
async function putThumbnail(job, videoId) {
  const file = job.thumbnail;
  const st = fs.statSync(file);
  if (st.size > 2 * 1024 * 1024) throw new Error('Thumbnail vượt 2MB - bấm Quét lại để tool chuyển sang JPG, hoặc nén nhỏ lại');
  const ext = path.extname(file).toLowerCase();
  try {
    await google.api(job.channelId, 'https://www.googleapis.com/upload/youtube/v3/thumbnails/set', {
      method: 'POST',
      query: { videoId, uploadType: 'media' },
      headers: { 'Content-Type': ext === '.png' ? 'image/png' : 'image/jpeg' },
      body: fs.readFileSync(file)
    });
  } catch (e) {
    if (e.status === 403 && !/quota/i.test(e.message)) e.message += ' (kênh cần xác minh số điện thoại để dùng thumbnail tuỳ chỉnh: youtube.com/verify)';
    throw e;
  }
  quota.add(50);
  return { thumbnailSetAt: new Date().toISOString(), thumbnailMtime: Math.round(st.mtimeMs), thumbnailSize: st.size };
}

// Thumbnail trên máy khác bản đã đặt trên YouTube (file mới sửa sau khi up, hoặc lần đặt trước bị lỗi)?
function thumbDue(j) {
  if (j.status !== 'done' || !j.thumbnail || !j.result || !j.result.videoId) return false;
  let st;
  try {
    st = fs.statSync(j.thumbnail);
  } catch (e) {
    return false;
  }
  const r = j.result;
  if (r.thumbnailMtime) return Math.round(st.mtimeMs) !== r.thumbnailMtime || st.size !== r.thumbnailSize;
  if ((r.warnings || []).some((w) => /^Thumbnail/i.test(w))) return true;
  const ref = r.uploadedAt || r.markedAt;
  return !!ref && st.mtimeMs > new Date(ref).getTime() + 60 * 1000;
}

async function replaceThumbnail(id) {
  const j = findJob(id);
  if (!j) throw new Error('Không có job này');
  if (!j.result || !j.result.videoId) throw new Error('Video chưa lên kênh');
  if (!j.thumbnail || !fs.existsSync(j.thumbnail)) throw new Error('Không thấy file thumbnail trên máy');
  const set = await putThumbnail(j, j.result.videoId);
  const resultFile = path.join(j.folder, 'upload.result.json');
  const result = { ...(readJson(resultFile, null) || j.result), ...set };
  if (result.warnings) result.warnings = result.warnings.filter((w) => !/^Thumbnail/i.test(w));
  writeJson(resultFile, result);
  j.result = result;
  appendLog({ id, ok: true, kind: 'thumbnail', videoId: result.videoId });
  return set;
}

// Làm tay trong YouTube Studio (0 quota): tạo sẵn file .vtt "lên trên" vào <thư mục tập>/cc-tren/
function exportTopVtt(id) {
  const j = findJob(id);
  if (!j) throw new Error('Không có job này');
  if (!j.captions || !j.captions.length) throw new Error('Tập này không có file phụ đề trên máy');
  const dir = path.join(j.folder, 'cc-tren');
  fs.mkdirSync(dir, { recursive: true });
  const files = [];
  for (const c of j.captions) {
    if (!c.path || !fs.existsSync(c.path)) continue;
    const name = `${c.language}${c.name ? `-${String(c.name).replace(/[^\w.-]+/g, '_')}` : ''}.vtt`;
    fs.writeFileSync(path.join(dir, name), toTopVtt(fs.readFileSync(c.path, 'utf8')));
    files.push(name);
  }
  return { dir, files };
}

// Bạn đã tự up các file .vtt trong Studio → không nhắc nữa
function markCaptionsTopManual(id) {
  const j = findJob(id);
  if (!j || !j.result || !j.result.videoId) throw new Error('Video chưa lên kênh');
  const resultFile = path.join(j.folder, 'upload.result.json');
  const result = readJson(resultFile, null) || j.result;
  result.captionsTopAt = new Date().toISOString();
  result.captionsTopManual = true;
  writeJson(resultFile, result);
  j.result = result;
  return { ok: true };
}

// Video đã đăng: thay nội dung các track phụ đề bằng bản "lên trên" (giữ nguyên track, người xem không mất gì)
async function captionsToTop(id) {
  const j = findJob(id);
  if (!j) throw new Error('Không có job này');
  const videoId = j.result && j.result.videoId;
  if (!videoId) throw new Error('Video chưa lên kênh');
  if (!j.captions || !j.captions.length) throw new Error('Tập này không có file phụ đề trên máy');
  if (pushing.has(id)) throw new Error('Đang xử lý phụ đề tập này');
  const q = quota.today();
  const need = captionsTopCost(j);
  if (q.units + need > q.unitsLimit) throw new Error(`Không đủ quota hôm nay (cần ~${need}, còn ~${Math.max(0, q.unitsLimit - q.units)}). Mai làm tiếp.`);
  const report = { videoId, updated: [], added: [], failed: [] };
  const prog = { done: 0, total: j.captions.length, phase: 'Đọc phụ đề trên kênh' };
  pushing.set(id, prog);
  try {
    const res = await google.api(j.channelId, 'https://www.googleapis.com/youtube/v3/captions', { query: { part: 'snippet', videoId } });
    quota.add(50);
    const tracks = (res.items || []).filter((it) => it.snippet.trackKind !== 'asr');
    for (const c of j.captions) {
      prog.phase = `Phụ đề ${c.language}`;
      const lang = String(c.language).toLowerCase();
      const t = tracks.find((it) => String(it.snippet.language).toLowerCase() === lang && (it.snippet.name || '') === (c.name || '')) || tracks.find((it) => String(it.snippet.language).toLowerCase() === lang);
      try {
        if (t) {
          await updateCaption(j.channelId, t.id, c, true);
          quota.add(450);
          report.updated.push(c.language);
        } else {
          await insertCaption(j.channelId, videoId, c, true);
          quota.add(400);
          report.added.push(c.language);
        }
      } catch (e) {
        report.failed.push(`${c.language}: ${e.message}`);
        if (/quota/i.test(e.message)) break;
      }
      prog.done += 1;
    }
    const resultFile = path.join(j.folder, 'upload.result.json');
    const result = readJson(resultFile, null) || j.result;
    if (!report.failed.length) result.captionsTopAt = new Date().toISOString();
    result.captionsPushed = [...new Set([...(result.captionsPushed || []), ...report.updated, ...report.added])];
    writeJson(resultFile, result);
    j.result = result;
    appendLog({ id, ok: !report.failed.length, kind: 'captions-top', ...report });
    return report;
  } finally {
    pushing.delete(id);
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function readLog() {
  return readJson(LOG_FILE, []);
}

// Tự upload các job có "autoUpload": true
async function autoTick() {
  await scan();
  const list = jobs.filter((j) => j.autoUpload && j.status === 'ready' && !j.hiddenReason);
  // Chưa soát thì soát trước, lượt sau mới upload. Cần sửa / soát lỗi thì giữ lại chờ bạn xem.
  qc.enqueue(list.filter((j) => ['none', 'stale'].includes(qc.statusOf(j).state)));
  const ids = list.filter((j) => ['dat', 'xem'].includes(qc.statusOf(j).state)).map((j) => j.id);
  if (ids.length) enqueue(ids);
}

// ---------- Bình luận ghim ----------
// API của YouTube cho đăng bình luận (commentThreads.insert, cần quyền youtube.force-ssl) nhưng KHÔNG có
// lệnh ghim: tool đăng bình luận khi video đã công khai, rồi đưa link để bạn bấm Ghim (1 lần bấm).
const commenting = new Set();
const notYetAt = new Map(); // id -> lần kiểm tra gần nhất video chưa công khai (giảm gọi API)

function videoIdOf(j) {
  return (j.result && j.result.videoId) || (j.match && j.match.videoId) || null;
}

function commentDue(j) {
  if (!j.pinnedComment || !videoIdOf(j) || !j.channelId) return false;
  if (j.result && j.result.comment) return false;
  if (!['done', 'on-channel'].includes(j.status)) return false;
  const at = (j.result && j.result.publishAt) || j.publishAt;
  // Short đã chọn video dài nhưng tập dài chưa lên kênh: chờ tối đa 2 ngày để bình luận có link
  const since = at || (j.result && (j.result.uploadedAt || j.result.markedAt));
  if (j.related && !relatedVideoId(j) && since && Date.now() - new Date(since).getTime() < 2 * 24 * 3600 * 1000) return false;
  return !at || new Date(at).getTime() <= Date.now() + 60 * 1000;
}

async function postComment(id, { auto = false } = {}) {
  const j = findJob(id);
  if (!j) throw new Error('Không có job này');
  const videoId = videoIdOf(j);
  if (!videoId) throw new Error('Chưa biết video nào trên kênh');
  if (!j.pinnedComment) throw new Error('upload.json không có pinnedComment');
  if (commenting.has(id)) throw new Error('Đang đăng bình luận cho tập này');
  commenting.add(id);
  try {
    // 1) video phải công khai thì người xem mới thấy bình luận
    const v = await google.api(j.channelId, 'https://www.googleapis.com/youtube/v3/videos', { query: { part: 'status', id: videoId } });
    quota.add(1);
    const st = v.items && v.items[0] && v.items[0].status;
    if (!st) throw new Error('Không thấy video trên kênh');
    if (st.privacyStatus !== 'public') {
      const err = new Error(
        st.publishAt ? `Video chưa công khai (hẹn ${new Date(st.publishAt).toLocaleString('vi-VN')}) - tool sẽ tự đăng sau giờ đó` : `Video đang ở chế độ "${st.privacyStatus}" - công khai video rồi bấm lại`
      );
      err.notYet = true;
      notYetAt.set(id, Date.now());
      throw err;
    }
    // 2) đã có bình luận này của kênh chưa (tránh đăng trùng, vd bạn đã đăng tay)
    let text = String(j.pinnedComment).trim();
    const rl = relatedLine(j);
    if (rl && !text.includes(rl.split(' ').pop())) text += `\n\n${rl}`;
    let existing = null;
    try {
      const list = await google.api(j.channelId, 'https://www.googleapis.com/youtube/v3/commentThreads', {
        query: { part: 'snippet', videoId, maxResults: 50, order: 'time', textFormat: 'plainText' }
      });
      quota.add(1);
      const head = text.slice(0, 40).replace(/\s+/g, ' ');
      existing = (list.items || []).find((t) => {
        const c = t.snippet.topLevelComment.snippet;
        return c.authorChannelId && c.authorChannelId.value === j.channelId && String(c.textOriginal || c.textDisplay || '').replace(/\s+/g, ' ').startsWith(head);
      });
    } catch (e) {
      /* tắt bình luận hoặc lỗi đọc - vẫn thử đăng */
    }
    let commentId;
    if (existing) commentId = existing.id;
    else {
      const res = await google.api(j.channelId, 'https://www.googleapis.com/youtube/v3/commentThreads', {
        method: 'POST',
        query: { part: 'snippet' },
        body: { snippet: { videoId, topLevelComment: { snippet: { textOriginal: text } } } }
      });
      quota.add(50);
      commentId = res.id;
    }
    const resultFile = path.join(j.folder, 'upload.result.json');
    const result = readJson(resultFile, null) || { videoId, url: `https://youtu.be/${videoId}`, channelId: j.channelId, title: j.title, markedAt: new Date().toISOString() };
    result.comment = {
      id: commentId,
      postedAt: new Date().toISOString(),
      already: !!existing || undefined,
      auto: auto || undefined,
      // mở video với bình luận được tô sáng → bấm ⋮ → Ghim
      pinUrl: `https://www.youtube.com/watch?v=${videoId}&lc=${commentId}`,
      studioUrl: `https://studio.youtube.com/video/${videoId}/comments`,
      pinned: false
    };
    writeJson(resultFile, result);
    j.result = result;
    appendLog({ id, ok: true, kind: 'comment', videoId, commentId, auto });
    return result.comment;
  } catch (e) {
    if (e.reason === 'commentsDisabled') e.message = 'Video đang tắt bình luận';
    if (!e.notYet) appendLog({ id, ok: false, kind: 'comment', error: e.message });
    throw e;
  } finally {
    commenting.delete(id);
  }
}

function markPinned(id) {
  const j = findJob(id);
  if (!j || !j.result || !j.result.comment) throw new Error('Chưa đăng bình luận');
  j.result.comment.pinned = true;
  j.result.comment.pinnedAt = new Date().toISOString();
  writeJson(path.join(j.folder, 'upload.result.json'), j.result);
  return j.result.comment;
}

// Chạy định kỳ: tự đăng bình luận cho video đã tới giờ công khai
async function commentTick() {
  if (!lastScan) await scan();
  await relatedTick().catch(() => {});
  // video vẫn chưa công khai thì 1 giờ mới kiểm tra lại (video bị khoá riêng tư sẽ không tốn quota mãi)
  const due = jobs.filter((j) => !j.hiddenReason && commentDue(j) && !(Date.now() - (notYetAt.get(j.id) || 0) < 60 * 60 * 1000));
  const out = [];
  for (const j of due.slice(0, 10)) {
    try {
      await postComment(j.id, { auto: true });
      out.push({ id: j.id, ok: true });
    } catch (e) {
      out.push({ id: j.id, ok: false, error: e.message });
    }
  }
  return out;
}

// ---------- Short → video dài ----------
// API không gắn được "Video liên quan" của Shorts → tool chèn link vào mô tả + bình luận ghim, rồi nhắc bạn gắn trong Studio.
const SHORT_STUDIOS = ['pov', 'phatminh', 'invent', 'flagfrenzy'];
const RELATED_LABEL = { vi: '▶ Xem bản đầy đủ:', ja: '▶ フル動画はこちら:', zh: '▶ 完整版:', ko: '▶ 전체 영상:', es: '▶ Video completo:', pt: '▶ Vídeo completo:' };
const syncing = new Set();

function parseVideoId(v) {
  const str = String(v || '').trim();
  if (!str) return null;
  const m = /(?:youtu\.be\/|[?&]v=|\/shorts\/|\/video\/|\/live\/)([\w-]{11})/.exec(str);
  if (m) return m[1];
  return /^[\w-]{11}$/.test(str) ? str : null;
}

function isShortJob(j) {
  if (j.studioId && SHORT_STUDIOS.includes(j.studioId)) return true;
  return /#shorts?\b/i.test(`${j.title || ''} ${j.description || ''} ${(j.tags || []).join(' ')}`);
}

function relatedVideoId(j) {
  const r = j.related;
  if (!r) return null;
  if (r.videoId) return r.videoId;
  if (r.jobId) {
    const t = findJob(r.jobId);
    return t ? videoIdOf(t) : null;
  }
  return null;
}

function relatedLabel(lang) {
  return RELATED_LABEL[String(lang || '').toLowerCase().split('-')[0]] || '▶ Watch the full video:';
}

function relatedLine(j) {
  const vid = relatedVideoId(j);
  return vid ? `${relatedLabel(j.language)} https://youtu.be/${vid}` : null;
}

function relatedTitle(r) {
  if (!r) return null;
  if (r.jobId) {
    const t = findJob(r.jobId);
    if (t) return t.title;
  }
  return r.title || null;
}

// Danh sách video dài để chọn: video trên kênh (không phải Short) + tập dài trên máy chưa upload
async function relatedOptions(id) {
  const j = findJob(id);
  if (!j) throw new Error('Không có job này');
  if (!j.channelId) throw new Error('Tập này chưa nhận ra kênh');
  let videos = [];
  let error = null;
  try {
    const list = await require('./schedule').channelDetails(j.channelId);
    videos = list
      .filter((v) => !v.short && v.id !== videoIdOf(j))
      .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt))
      .slice(0, 80)
      .map((v) => ({ id: v.id, title: v.title, publishedAt: v.publishedAt, privacy: v.privacy, publishAt: v.publishAt }));
  } catch (e) {
    error = e.message;
  }
  const planned = jobs
    .filter((x) => x.id !== j.id && x.channelId === j.channelId && !x.hiddenReason && !isShortJob(x) && !videoIdOf(x))
    .sort((a, b) => String(a.publishAt || '9').localeCompare(String(b.publishAt || '9')))
    .slice(0, 80)
    .map((x) => ({ id: x.id, title: x.title, publishAt: x.publishAt, status: x.status }));
  return { videos, planned, error, current: j.related ? { ...j.related, title: relatedTitle(j.related), videoId: relatedVideoId(j) } : null };
}

function setRelated(id, body) {
  const j = findJob(id);
  if (!j) throw new Error('Không có job này');
  let rel = null;
  if (body && body.jobId) {
    const t = findJob(body.jobId);
    if (!t || t.id === j.id) throw new Error('Không thấy tập dài đã chọn');
    if (t.channelId !== j.channelId) throw new Error('Tập dài phải cùng kênh với Short');
    rel = { jobId: t.id, title: t.title };
  } else if (body && (body.videoId || body.url)) {
    const vid = parseVideoId(body.videoId || body.url);
    if (!vid) throw new Error('Link / ID video không hợp lệ');
    if (vid === videoIdOf(j)) throw new Error('Không thể liên kết Short với chính nó');
    rel = { videoId: vid, title: body.title || null };
  }
  saveState(id, { related: rel });
  j.related = rel;
  if (rel && relatedVideoId(j) && videoIdOf(j)) syncRelated(id).catch(() => {});
  return { related: rel, relatedVideoId: relatedVideoId(j) };
}

// Chèn (hoặc đổi) dòng link video dài ở đầu mô tả của Short đã lên kênh
async function syncRelated(id) {
  const j = findJob(id);
  if (!j || j.status !== 'done' || !j.result || !j.result.videoId || !j.channelId) return null;
  const vid = relatedVideoId(j);
  if (!vid) return null;
  const prev = j.result.related || {};
  if (prev.videoId === vid && prev.descDone) return prev;
  if (syncing.has(id)) return null;
  syncing.add(id);
  try {
    const shortId = j.result.videoId;
    const res = await google.api(j.channelId, 'https://www.googleapis.com/youtube/v3/videos', { query: { part: 'snippet', id: shortId } });
    quota.add(1);
    const item = res.items && res.items[0];
    if (!item) throw new Error('Không thấy Short trên kênh');
    const sn = item.snippet;
    let desc = String(sn.description || '');
    if (!desc.includes(`youtu.be/${vid}`)) {
      if (prev.videoId && prev.videoId !== vid) desc = desc.split('\n').filter((l) => !l.includes(`youtu.be/${prev.videoId}`)).join('\n').replace(/^\n+/, '');
      desc = `${relatedLabel(j.language)} https://youtu.be/${vid}\n\n${desc}`;
      if (desc.length > 5000) throw new Error('Mô tả vượt 5000 ký tự nếu thêm link');
      const snippet = { title: sn.title, description: desc, categoryId: sn.categoryId };
      if (sn.tags) snippet.tags = sn.tags;
      if (sn.defaultLanguage) snippet.defaultLanguage = sn.defaultLanguage;
      if (sn.defaultAudioLanguage) snippet.defaultAudioLanguage = sn.defaultAudioLanguage;
      await google.api(j.channelId, 'https://www.googleapis.com/youtube/v3/videos', { method: 'PUT', query: { part: 'snippet' }, body: { id: shortId, snippet } });
      quota.add(50);
    }
    const resultFile = path.join(j.folder, 'upload.result.json');
    const result = readJson(resultFile, null) || j.result;
    result.related = {
      videoId: vid,
      descDone: true,
      descAt: new Date().toISOString(),
      attached: prev.videoId === vid ? !!prev.attached : false,
      attachedAt: prev.videoId === vid ? prev.attachedAt : undefined,
      studioUrl: `https://studio.youtube.com/video/${shortId}/edit`
    };
    writeJson(resultFile, result);
    j.result = result;
    appendLog({ id, ok: true, kind: 'related', videoId: shortId, related: vid });
    return result.related;
  } catch (e) {
    appendLog({ id, ok: false, kind: 'related', error: e.message });
    throw e;
  } finally {
    syncing.delete(id);
  }
}

function markRelatedAttached(id, attached = true) {
  const j = findJob(id);
  if (!j || !j.result || !j.result.videoId) throw new Error('Short chưa lên kênh');
  const vid = relatedVideoId(j);
  if (!vid) throw new Error('Chưa chọn video dài');
  const resultFile = path.join(j.folder, 'upload.result.json');
  const result = readJson(resultFile, null) || j.result;
  result.related = { ...(result.related || { videoId: vid, studioUrl: `https://studio.youtube.com/video/${j.result.videoId}/edit` }), attached: !!attached, attachedAt: attached ? new Date().toISOString() : undefined };
  writeJson(resultFile, result);
  j.result = result;
  return result.related;
}

async function relatedTick() {
  const due = jobs.filter((j) => !j.hiddenReason && j.related && j.status === 'done' && j.result && j.result.videoId && relatedVideoId(j) && !(j.result.related && j.result.related.videoId === relatedVideoId(j) && j.result.related.descDone));
  for (const j of due.slice(0, 10)) await syncRelated(j.id).catch(() => {});
}

module.exports = {
  scan,
  postComment,
  markPinned,
  commentTick,
  commentDue,
  relatedOptions,
  captionsToTop,
  replaceThumbnail,
  exportTopVtt,
  markCaptionsTopManual,
  linkNewVideo,
  dismissBroken,
  toTopVtt,
  setRelated,
  syncRelated,
  markRelatedAttached,
  pushExtras,
  markDone,
  rejectMatch,
  reupload,
  checkVideos,
  listJobs,
  findJob,
  enqueue,
  cancel,
  readLog,
  autoTick,
  getLastScan: () => lastScan,
  isBusy: () => !!active || queue.length > 0
};
