'use strict';
// Đọc thư mục các studio trong D:\Youtube, tìm tập đã dựng xong, rút tiêu đề / mô tả / tag / thumbnail / phụ đề
// từ gói đăng, rồi tạo upload.json cạnh file video để tab Upload dùng.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const config = require('./config');
const google = require('./google');
const quota = require('./quota');
const { parsePackage, titleKey, fold } = require('./package-parser');
const { readJson, writeJson, dataPath } = require('./store');

const PROFILES_FILE = dataPath('studios.json');

// channel = alias mặc định; vào Cài đặt đặt đúng alias này cho kênh tương ứng (hoặc chọn kênh ở tab Studio)
const DEFAULT_PROFILES = [
  { id: 'tamlinh', name: 'Canh Ba Kể Chuyện (tâm linh)', channel: 'tamlinh', root: 'Tam-Linh', episodes: ['Tap-*'], videoDirs: ['04-xuat-ban'], language: 'vi', categoryId: '24', captions: false },
  { id: 'pov', name: 'POV - Bạn Chọn Gì', channel: 'pov', root: 'pov', episodes: ['video/*'], extraDirs: ['kich-ban/{name}', 'thumbnail/*'], language: 'vi', categoryId: '24', captions: false },
  { id: 'phatminh', name: 'Bạn Đã Phát Minh', channel: 'phatminh', root: 'phat-minh', episodes: ['projects/*'], language: 'vi', categoryId: '27', captions: false },
  { id: 'invent', name: 'You Just Invented', channel: 'invented', root: 'Invent', episodes: ['projects/*'], language: 'en', categoryId: '27', captions: false },
  { id: 'taichinh', name: 'Tiền Kể Chuyện', channel: 'tienkechuyen', root: 'Tien-ke-chuyen', episodes: ['2_VIDEO/*'], language: 'vi', categoryId: '27', captions: false },
  { id: 'squire', name: 'Pocket Legions', channel: 'pocketlegions', root: 'squirrel-explains', episodes: ['projects/*'], videoDirs: ['4-xuat-ban'], language: 'en', categoryId: '27', captions: false },
  { id: 'terrain', name: 'High Ground Files', channel: 'highground', root: 'terrain', episodes: ['h2-2d-studio/projects/*'], videoDirs: ['out'], extraDirs: ['*-{name}'], language: 'en', categoryId: '27', captions: false },
  { id: 'moneymultiverse', name: 'Money Multiverse', channel: 'moneymultiverse', root: 'what-if-v2/MoneyMultiverse', episodes: ['projects/*'], videoDirs: ['3-dang-youtube'], language: 'en', categoryId: '27', captions: true },
  { id: 'selfimprove', name: 'The Voice Inside (self-improvement)', channel: 'voiceinside', root: 'Self-Improvement', episodes: ['projects/*'], videoDirs: ['3-thanh-pham'], language: 'en', categoryId: '1', captions: false },
  { id: 'japanhealth', name: '60歳からの食べ方手帳', channel: 'jphealth', root: 'Japan-Health', episodes: ['1_DANG-YOUTUBE/*'], language: 'ja', categoryId: '27', captions: true },
  { id: 'flagfrenzy', name: 'Flag Frenzy (Shorts)', channel: 'flagfrenzy', root: 'flag-frenzy', episodes: ['01-cho-dang/*'], language: 'en', categoryId: '27', captions: false },
  { id: 'chineseglow', name: 'Chinese Glow', channel: 'chineseglow', root: 'Chinese-Glow', episodes: ['episodes/*', 'long/*'], videoDirs: ['04_video'], language: 'en', audioLanguage: 'zh-Hans', categoryId: '27', captions: true, captionsTop: true },
  { id: 'hanziviet', name: 'Gia đình chữ Hán', channel: 'hanziviet', root: 'Chinese-Glow/hanzi-viet', episodes: ['episodes/*'], videoDirs: ['04_video'], language: 'vi', categoryId: '27', captions: true },
  { id: 'anna', name: 'Truyện hoạt hình tiếng Trung', channel: 'anna', root: 'Anna-learn-chinese', episodes: ['episodes/*'], videoDirs: ['video'], language: 'en', audioLanguage: 'zh-Hans', categoryId: '27', captions: true, captionsTop: true },
  { id: 'learnjapanese', name: "Nam's Tokyo Share House", channel: 'learnjapanese', root: 'learn-japanese', episodes: ['episodes/*'], videoDirs: ['video'], language: 'en', audioLanguage: 'ja', categoryId: '27', captions: true, captionsTop: true }
];

const SKIP_DIRS = /^(node_modules|\.git|_ban-cu|_luu-tru|_cho-xoa|_chup|4-nhap|nhap|subs|subs-dich|input-voice|02-voice.*|voice.*|giong-doc|2-giong-doc|frames|build|cache|tmp|parts|scenes|shorts|5-shorts|06_shorts|xem-truoc|_opuscar|logs|_kiem-tra|tulieu.*|2-anh)$/i;
const BAD_VIDEO = /preview|xem-truoc|xem truoc|kokoro|style-test|short|silent|test|nhap|draft/i;
const PKG_NAME = /package|tieu-de|upload-youtube|youtube_title|upload-info|^youtube-.*\.txt$/i;
const LANG_NAMES = {
  en: 'English', vi: 'Tiếng Việt', ja: '日本語', 'zh-Hans': '中文（简体）', 'zh-Hant': '中文（繁體）', ko: '한국어', es: 'Español',
  fr: 'Français', id: 'Bahasa Indonesia', 'pt-BR': 'Português (Brasil)', th: 'ไทย', de: 'Deutsch', ru: 'Русский'
};

// ---------- Hồ sơ studio ----------
function listProfiles() {
  const saved = readJson(PROFILES_FILE, null);
  if (!saved) {
    writeJson(PROFILES_FILE, DEFAULT_PROFILES);
    return DEFAULT_PROFILES.map((p) => ({ enabled: true, privacy: 'private', ...p }));
  }
  // bổ sung studio mặc định mới (nếu có) mà file chưa có
  const ids = new Set(saved.map((p) => p.id));
  // trường mới của studio mặc định (vd captionsTop) áp vào studio đã lưu nếu bạn chưa chỉnh
  const defs = new Map(DEFAULT_PROFILES.map((p) => [p.id, p]));
  const merged = [...saved.map((p) => ({ ...(defs.get(p.id) || {}), ...p })), ...DEFAULT_PROFILES.filter((p) => !ids.has(p.id))];
  return merged.map((p) => ({ enabled: true, privacy: 'private', ...p }));
}

function updateProfile(id, patch) {
  const list = listProfiles();
  const i = list.findIndex((p) => p.id === id);
  if (i < 0) throw new Error('Không có studio này');
  const allowed = ['channel', 'privacy', 'captions', 'captionsTop', 'enabled', 'language', 'audioLanguage', 'categoryId', 'syntheticMedia', 'madeForKids'];
  for (const k of allowed) if (patch[k] !== undefined) list[i][k] = patch[k];
  // Ẩn / hiện từng tập: { hideEpisode: "<tên thư mục>" } hoặc { showEpisode: "<tên thư mục>" }
  const hidden = new Set(list[i].hiddenEpisodes || []);
  if (patch.hideEpisode) hidden.add(String(patch.hideEpisode));
  if (patch.showEpisode) hidden.delete(String(patch.showEpisode));
  list[i].hiddenEpisodes = [...hidden];
  // Đánh dấu đã đăng: { markPosted: { ep, videoId } } (videoId bỏ trống = đã đăng nhưng không chọn video)
  const posted = { ...(list[i].posted || {}) };
  if (patch.markPosted && patch.markPosted.ep) posted[patch.markPosted.ep] = patch.markPosted.videoId || true;
  if (patch.unmarkPosted) delete posted[patch.unmarkPosted];
  list[i].posted = posted;
  // Không phải video này: { rejectMatch: { ep, videoId } }
  const notMatch = { ...(list[i].notMatch || {}) };
  if (patch.rejectMatch && patch.rejectMatch.ep) {
    notMatch[patch.rejectMatch.ep] = [...new Set([...(notMatch[patch.rejectMatch.ep] || []), patch.rejectMatch.videoId])];
  }
  list[i].notMatch = notMatch;
  writeJson(PROFILES_FILE, list);
  return list[i];
}

// ---------- Tiện ích file ----------
function safeDir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return [];
  }
}

function globToRe(seg) {
  return new RegExp('^' + seg.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i');
}

function globDirs(base, pattern) {
  let dirs = [base];
  for (const seg of pattern.split('/').filter(Boolean)) {
    const re = globToRe(seg);
    const next = [];
    for (const d of dirs) {
      for (const e of safeDir(d)) if (e.isDirectory() && re.test(e.name) && !e.name.startsWith('_')) next.push(path.join(d, e.name));
    }
    dirs = next;
  }
  return dirs;
}

function walkFiles(dir, depth, filter, out = []) {
  for (const e of safeDir(dir)) {
    const p = path.join(dir, e.name);
    if (e.isFile()) {
      if (filter(e.name, p)) out.push(p);
    } else if (e.isDirectory() && depth > 0 && !SKIP_DIRS.test(e.name)) {
      walkFiles(p, depth - 1, filter, out);
    }
  }
  return out;
}

function size(p) {
  try {
    return fs.statSync(p).size;
  } catch (e) {
    return 0;
  }
}

// ---------- Rút thông tin 1 tập ----------
function extraDirsFor(profile, rootAbs, name) {
  const out = [];
  for (const pat of profile.extraDirs || []) out.push(...globDirs(rootAbs, pat.replace('{name}', name)));
  return out;
}

function listVideos(profile, epDir) {
  const dirs = (profile.videoDirs || []).map((d) => path.join(epDir, d)).filter((d) => fs.existsSync(d));
  const searchIn = dirs.length ? dirs : [epDir];
  const files = [];
  for (const d of searchIn) walkFiles(d, dirs.length ? 0 : 2, (n) => /\.(mp4|mov|mkv|webm|m4v)$/i.test(n) && !BAD_VIDEO.test(n), files);
  return files;
}

// Ưu tiên video có tên trùng một tiêu đề trong gói đăng, rồi bản ElevenLabs, rồi file lớn nhất
function pickVideo(files, titles) {
  if (!files.length) return null;
  const keys = titles.map(titleKey);
  const named = (f) => {
    const k = titleKey(path.basename(f).replace(/\.[^.]+$/, ''));
    return k.length > 8 && keys.some((t) => t === k || t.startsWith(k)) ? 1 : 0;
  };
  return [...files].sort((a, b) => named(b) - named(a) || (/elevenlabs/i.test(b) ? 1 : 0) - (/elevenlabs/i.test(a) ? 1 : 0) || size(b) - size(a))[0];
}

function pickThumbnail(epDir, videoDir, extra, name) {
  const seen = new Set();
  const cands = [];
  const add = (p) => {
    if (!seen.has(p)) {
      seen.add(p);
      cands.push(p);
    }
  };
  const filter = (n) => /\.(png|jpe?g)$/i.test(n) && /thumb/i.test(n) && !/nhap|mau|prompt|goc|2560|-youtube\.jpg$/i.test(n);
  for (const d of [videoDir, epDir]) walkFiles(d, d === epDir ? 2 : 0, filter).forEach(add);
  for (const d of extra) walkFiles(d, 1, filter).forEach(add);
  if (!cands.length) return null;
  const nm = name.toLowerCase();
  const score = (p) => {
    const b = path.basename(p).toLowerCase();
    let s = 0;
    if (/^thumbnail\.(png|jpe?g)$/.test(b)) s += 100;
    if (b.includes(nm)) s += 60;
    if (/new|moi/.test(b)) s += 20;
    if (/-a[.-]|-a$/.test(b.replace(/\.(png|jpe?g)$/, ''))) s += 10;
    if (/v2/.test(b)) s += 8;
    if (path.dirname(p) === videoDir) s += 5;
    if (size(p) <= 2 * 1024 * 1024) s += 30; // không cần chuyển đổi
    return s;
  };
  cands.sort((a, b) => score(b) - score(a));
  return cands[0];
}

function pickCaptions(profile, epDir, videoDir) {
  if (!profile.captions) return [];
  const files = walkFiles(epDir, 2, (n) => /\.srt$/i.test(n));
  if (videoDir !== epDir) walkFiles(videoDir, 0, (n) => /\.srt$/i.test(n)).forEach((f) => files.includes(f) || files.push(f));
  const out = [];
  for (const f of files) {
    const m = /[_.-]([a-z]{2,3}(?:-[A-Za-z]{2,4})?)\.srt$/i.exec(path.basename(f));
    if (!m) continue;
    let lang = m[1];
    if (/^zh$/i.test(lang)) lang = 'zh-Hans';
    if (/^pt-br$/i.test(lang)) lang = 'pt-BR';
    if (out.some((c) => c.language === lang)) continue;
    out.push({ path: f, language: lang, name: LANG_NAMES[lang] || lang });
  }
  return out;
}

function readPackages(epDir, extra) {
  const files = walkFiles(epDir, 2, (n) => /\.(md|txt)$/i.test(n) && PKG_NAME.test(n));
  for (const d of extra) walkFiles(d, 0, (n) => /\.(md|txt)$/i.test(n) && PKG_NAME.test(n)).forEach((f) => files.push(f));
  const rank = (f) => {
    const b = path.basename(f).toLowerCase();
    return /package|upload-youtube|upload-info|youtube_title|^youtube-/.test(b) ? 0 : 1;
  };
  files.sort((a, b) => rank(a) - rank(b));
  const merged = { titles: [], title: '', description: '', tags: [], playlistName: '', pinnedComment: '', postTime: null, translations: {}, files: [] };
  for (const f of files) {
    let parsed;
    try {
      parsed = parsePackage(fs.readFileSync(f, 'utf8'));
    } catch (e) {
      continue;
    }
    merged.files.push(f);
    for (const k of ['title', 'description', 'playlistName', 'pinnedComment', 'postTime']) if (!merged[k] && parsed[k]) merged[k] = parsed[k];
    if (!merged.titles.length && parsed.titles.length) merged.titles = parsed.titles;
    if (!merged.tags.length && parsed.tags.length) merged.tags = parsed.tags;
    if (!Object.keys(merged.translations).length && parsed.translations && Object.keys(parsed.translations).length) merged.translations = parsed.translations;
  }
  return merged;
}

function folderPostTime(name) {
  const m = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})_/.exec(name);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` : null;
}

function inFuture(local, minutes = 20) {
  if (!local) return false;
  const d = new Date(local.replace(' ', 'T') + ':00+07:00');
  return d.getTime() > Date.now() + minutes * 60 * 1000;
}

function analyzeEpisode(profile, rootAbs, epDir, existing) {
  const name = path.basename(epDir);
  const extra = extraDirsFor(profile, rootAbs, name);
  const pkg = readPackages(epDir, extra);
  const video = pickVideo(listVideos(profile, epDir), pkg.titles);
  const ep = { id: `${profile.id}:${path.relative(rootAbs, epDir)}`, studio: profile.id, name, dir: epDir, video, problems: [], notes: [] };
  if (!video) {
    ep.state = 'no-video';
    return ep;
  }
  const videoDir = path.dirname(video);
  ep.uploadJson = path.join(videoDir, 'upload.json');
  ep.videoSize = size(video);
  ep.packages = pkg.files;
  const fileTitle = path.basename(video).replace(/\.[^.]+$/, '');

  // Tiêu đề: nếu tên file trùng một phương án trong gói → dùng phương án đó (đúng tiêu đề bạn đã chọn, có dấu câu)
  let title = pkg.title;
  const fk = titleKey(fileTitle);
  const match = pkg.titles.find((t) => titleKey(t) === fk || titleKey(t).startsWith(fk) && fk.length > 20);
  if (match) title = match;
  else if (!title && fileTitle.split(/\s+/).length >= 4) title = fileTitle;
  ep.title = title || '';
  // các lựa chọn tiêu đề cho giao diện: gói đăng + tên file
  ep.titleOptions = [...new Set([ep.title, ...pkg.titles, fileTitle.split(/\s+/).length >= 3 ? fileTitle : null].filter(Boolean))];
  ep.fileTitle = fileTitle;
  ep.description = pkg.description;
  ep.tags = pkg.tags;
  ep.playlistName = pkg.playlistName;
  ep.translations = pkg.translations || {};
  ep.pinnedComment = pkg.pinnedComment;
  const post = pkg.postTime || folderPostTime(name);
  ep.publishAt = inFuture(post) ? post : null;
  if (post && !ep.publishAt) ep.notes.push(`Giờ đăng dự kiến ${post} đã qua - không hẹn giờ`);
  ep.thumbnail = pickThumbnail(epDir, videoDir, extra, name);
  ep.captions = pickCaptions(profile, epDir, videoDir);

  if (!ep.title) ep.problems.push('Không tìm thấy tiêu đề trong gói đăng');
  if (ep.title.length > 100) ep.problems.push(`Tiêu đề dài ${ep.title.length} ký tự`);
  if (!pkg.files.length) ep.notes.push('Không thấy file gói đăng (PACKAGE / TIEU-DE)');
  if (!ep.description) ep.notes.push('Chưa có mô tả');
  if (!ep.thumbnail) ep.notes.push('Không thấy thumbnail');
  else if (size(ep.thumbnail) > 2 * 1024 * 1024) ep.notes.push('Thumbnail > 2MB - sẽ tự chuyển sang JPG khi tạo upload.json');

  // Trạng thái theo file trên máy (đối chiếu kênh làm sau, trong matchChannel)
  const result = readJson(path.join(videoDir, 'upload.result.json'), null);
  if (result && result.videoId) {
    ep.state = 'uploaded';
    ep.youtube = result.url;
    ep.match = { videoId: result.videoId, title: result.title, how: 'tool' };
  } else if (fs.existsSync(ep.uploadJson)) {
    ep.state = 'has-json';
  } else {
    ep.state = ep.problems.length ? 'invalid' : 'new';
  }
  return ep;
}

// ---------- Đối chiếu tập ↔ video trên kênh ----------
function words(s) {
  return fold(s)
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]+/g, ' ')
    .split(' ')
    .filter((w) => w.length >= 2 || /[\u3040-\u9fff]/.test(w));
}

function mainPart(s) {
  return String(s).split(/\s[|｜]\s?|\s[—–]\s|【|#/)[0];
}

function cjkBigrams(s) {
  const t = String(s).replace(/[^\u3040-\u30ff\u4e00-\u9fff]/g, '');
  const out = new Set();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
}

function dice(a, b) {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return (2 * n) / (a.size + b.size);
}

// 0..1 - mức giống nhau của hai tiêu đề
function similarity(a, b) {
  const ka = titleKey(a);
  const kb = titleKey(b);
  if (!ka || !kb) return 0;
  if (ka === kb) return 1;
  const ma = titleKey(mainPart(a));
  const mb = titleKey(mainPart(b));
  if (ma.length > 10 && ma === mb) return 0.95;
  const short = ka.length < kb.length ? ka : kb;
  const long = ka.length < kb.length ? kb : ka;
  // trùng phần đầu: chỉ tính khi phần trùng chiếm phần lớn tiêu đề (tránh "Brazil vs Argentina" khớp nhầm tập khác cùng series)
  if (short.length > 15 && long.startsWith(short) && short.length / long.length >= 0.7) return 0.9;
  const ms = ma.length < mb.length ? ma : mb;
  const ml = ma.length < mb.length ? mb : ma;
  if (ms.length > 15 && ml.startsWith(ms) && ms.length / ml.length >= 0.7) return 0.88;
  const wa = new Set(words(mainPart(a)));
  const wb = new Set(words(mainPart(b)));
  // chỉ so phần chính (trước dấu |), vì phần đuôi chung của kênh ("| Truyện Ma", "HSK 3"...) làm các tập trông giống nhau
  const cjk = dice(cjkBigrams(mainPart(a)), cjkBigrams(mainPart(b)));
  return Math.max(dice(wa, wb), cjk) * 0.85;
}

const AUTO = 0.75; // từ mức này coi là đã đăng
const MAYBE = 0.45; // từ mức này hỏi lại bạn

function matchChannel(profile, episodes, videos) {
  const posted = profile.posted || {};
  const notMatch = profile.notMatch || {};
  const byId = new Map((videos || []).map((v) => [v.id, v]));
  const used = new Set();

  // 1) đã upload bằng tool hoặc bạn đã đánh dấu tay
  for (const ep of episodes) {
    if (ep.match && ep.match.videoId) used.add(ep.match.videoId);
    const mark = posted[ep.relName];
    if (mark && ep.state !== 'uploaded') {
      const v = byId.get(mark);
      ep.state = 'on-channel';
      ep.match = { videoId: mark === true ? null : mark, title: v ? v.title : null, how: 'manual' };
      ep.youtube = mark === true ? null : `https://youtu.be/${mark}`;
      if (mark !== true) used.add(mark);
    }
  }
  if (!videos) {
    for (const ep of episodes) if (['new', 'invalid'].includes(ep.state)) ep.notes.push('Chưa kiểm tra trùng với video trên kênh');
    return [];
  }

  // 2) chấm điểm mọi cặp (tập, video), ghép 1-1 từ cặp giống nhất
  const pairs = [];
  for (const ep of episodes) {
    if (!ep.video || ['uploaded', 'on-channel'].includes(ep.state)) continue;
    // tên file dạng slug (hai-me-t1, video01a) không phải tiêu đề nên không đem ra so
    const fileName = ep.fileTitle && /\s/.test(ep.fileTitle) ? ep.fileTitle : null;
    const names = [...new Set([ep.title, ...(ep.titleOptions || []).filter((t) => t !== ep.fileTitle), fileName].filter((t) => t && t.length >= 4))];
    const rejected = new Set(notMatch[ep.relName] || []);
    for (const v of videos) {
      if (used.has(v.id) || rejected.has(v.id)) continue;
      let best = 0;
      for (const n of names) best = Math.max(best, similarity(n, v.title));
      if (best >= MAYBE) pairs.push({ ep, v, score: best });
    }
  }
  pairs.sort((a, b) => b.score - a.score);
  const done = new Set();
  for (const { ep, v, score } of pairs) {
    if (done.has(ep) || used.has(v.id)) continue;
    done.add(ep);
    used.add(v.id);
    ep.match = { videoId: v.id, title: v.title, score: Math.round(score * 100), how: score >= AUTO ? 'auto' : 'maybe', privacy: v.privacy, publishedAt: v.publishedAt };
    ep.youtube = `https://youtu.be/${v.id}`;
    ep.state = score >= AUTO ? 'on-channel' : 'maybe';
  }
  // video trên kênh chưa ghép với tập nào (để bạn chọn tay)
  return videos.filter((v) => !used.has(v.id));
}

// Danh sách video đã có trên kênh (kể cả riêng tư / hẹn giờ)
const existingCache = new Map();
async function channelVideos(channelId, force) {
  const c = existingCache.get(channelId);
  if (!force && c && Date.now() - c.at < 10 * 60 * 1000) return c.list;
  const ch = google.getChannel(channelId);
  if (!ch || !ch.uploadsPlaylist) return null;
  const list = [];
  let pageToken;
  for (let i = 0; i < 20; i++) {
    const res = await google.api(channelId, 'https://www.googleapis.com/youtube/v3/playlistItems', {
      query: { part: 'snippet,status', playlistId: ch.uploadsPlaylist, maxResults: 50, pageToken }
    });
    quota.add(1);
    for (const it of res.items || []) {
      list.push({
        id: it.snippet.resourceId.videoId,
        title: it.snippet.title,
        publishedAt: it.snippet.publishedAt,
        privacy: it.status && it.status.privacyStatus
      });
    }
    pageToken = res.nextPageToken;
    if (!pageToken) break;
  }
  existingCache.set(channelId, { at: Date.now(), list });
  return list;
}

function autoChannel(p) {
  let ch = google.resolveChannel(p.channel);
  if (ch) return ch;
  // thử khớp theo tên studio ↔ tên kênh (vd "Flag Frenzy (Shorts)" ↔ "Flag Frenzy")
  const nm = titleKey(String(p.name).replace(/\(.*?\)/g, ''));
  ch = google.listChannels().find((c) => {
    const t = titleKey(c.title);
    return t.length >= 5 && (t === nm || nm.includes(t) || t.includes(nm));
  });
  if (ch) updateProfile(p.id, { channel: ch.alias || ch.id });
  return ch || null;
}

let lastScan = null;

let scanningAll = null;
function scanAll(opts = {}) {
  if (!scanningAll) scanningAll = doScanAll(opts).finally(() => (scanningAll = null));
  return scanningAll;
}

async function doScanAll({ force = false } = {}) {
  const root = config.get().youtubeRoot;
  const out = [];
  for (const p0 of listProfiles()) {
    const rootAbs = path.join(root, p0.root);
    if (!p0.enabled) {
      // studio đã ẩn: không quét, chỉ trả về để giao diện cho phép hiện lại
      out.push({ ...p0, rootAbs, hidden: true, episodes: [] });
      continue;
    }
    const ch = autoChannel(p0);
    const p = listProfiles().find((x) => x.id === p0.id);
    let videos = null;
    let channelError = null;
    if (ch && !ch.needsReconnect) {
      try {
        videos = await channelVideos(ch.id, force);
      } catch (e) {
        channelError = e.message;
      }
    }
    const dirs = [...new Set(p.episodes.flatMap((pat) => globDirs(rootAbs, pat)))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const hiddenEps = new Set(p.hiddenEpisodes || []);
    const episodes = dirs.map((d) => {
      const ep = analyzeEpisode(p, rootAbs, d);
      ep.relName = path.relative(rootAbs, d).split(path.sep).join('/');
      ep.hidden = hiddenEps.has(ep.relName) || hiddenEps.has(ep.name);
      return ep;
    });
    const unmatched = matchChannel(p, episodes, videos);
    out.push({
      ...p,
      rootAbs,
      rootExists: fs.existsSync(rootAbs),
      channelId: ch ? ch.id : null,
      channelTitle: ch ? ch.title : null,
      channelError,
      channelVideoCount: videos ? videos.length : null,
      unmatchedVideos: unmatched,
      episodes
    });
  }
  lastScan = { at: new Date().toISOString(), studios: out };
  return lastScan;
}

function getLastScan() {
  return lastScan;
}

// ---------- Tạo upload.json ----------
// Bản dịch tiêu đề/mô tả: mô tả dịch + phần chương/từ vựng/hashtag của mô tả gốc (giữ nguyên)
function buildLocalizations(ep, p) {
  const tr = ep.translations || {};
  const keys = Object.keys(tr).filter((k) => k !== p.language);
  if (!keys.length) return undefined;
  const desc = ep.description || '';
  const lines = desc.split('\n');
  const cut = lines.findIndex((l) => /chapters|⏱|^0:00\b|📚|vocabulary/i.test(l));
  const tail = cut > 0 ? lines.slice(cut).join('\n').trim() : '';
  const out = {};
  for (const k of keys) {
    let d = tr[k].description || '';
    if (tail && !d.includes(tail.slice(0, 30))) d = `${d}\n\n${tail}`;
    while (Buffer.byteLength(d, 'utf8') > 5000) d = d.slice(0, -50);
    out[k] = { title: String(tr[k].title).slice(0, 100), description: d };
  }
  return out;
}

function ffmpegPath() {
  const cands = [config.get().ffmpegPath, path.join(config.get().youtubeRoot, 'squirrel-explains', 'projects', '_chung', 'ffmpeg', 'ffmpeg.exe'), path.join(config.get().youtubeRoot, 'squirrel-explains', 'ffmpeg-9.0.2-essentials_build', 'bin', 'ffmpeg.exe')].filter(Boolean);
  return cands.find((p) => fs.existsSync(p)) || 'ffmpeg';
}

function toJpeg(src) {
  const dst = src.replace(/\.(png|jpe?g)$/i, '') + '-youtube.jpg';
  return new Promise((resolve, reject) => {
    const run = (q) =>
      execFile(ffmpegPath(), ['-y', '-loglevel', 'error', '-i', src, '-vf', "scale='min(1280,iw)':-2", '-q:v', String(q), dst], (err) => {
        if (err) return reject(new Error(`Không chuyển được thumbnail sang JPG (cần ffmpeg): ${err.message}`));
        if (size(dst) > 2 * 1024 * 1024 && q < 12) return run(q + 3);
        resolve(dst);
      });
    run(3);
  });
}

async function generate(ids, { overwrite = false, titles = {} } = {}) {
  if (!lastScan) await scanAll();
  const profiles = Object.fromEntries(listProfiles().map((p) => [p.id, p]));
  const results = [];
  for (const id of ids) {
    const studio = lastScan.studios.find((s) => s.episodes.some((e) => e.id === id));
    const ep = studio && studio.episodes.find((e) => e.id === id);
    if (!ep) {
      results.push({ id, ok: false, error: 'Không tìm thấy tập (hãy quét lại)' });
      continue;
    }
    if (!ep.video || !(titles[id] || ep.title)) {
      results.push({ id, ok: false, error: 'Thiếu video hoặc tiêu đề' });
      continue;
    }
    if (['uploaded', 'on-channel', 'maybe'].includes(ep.state)) {
      results.push({ id, ok: false, error: ep.state === 'maybe' ? 'Có thể đã đăng - hãy xác nhận trước' : 'Tập này đã có trên kênh' });
      continue;
    }
    if (fs.existsSync(ep.uploadJson) && !overwrite) {
      results.push({ id, ok: false, error: 'Đã có upload.json (bật ghi đè nếu muốn tạo lại)' });
      continue;
    }
    const p = profiles[ep.studio];
    if (titles[id]) ep.title = String(titles[id]).trim();
    if (ep.title.length > 100) {
      results.push({ id, ok: false, error: `Tiêu đề dài ${ep.title.length} ký tự (tối đa 100)` });
      continue;
    }
    const dir = path.dirname(ep.video);
    const rel = (f) => path.relative(dir, f);
    try {
      let thumb = ep.thumbnail;
      if (thumb && size(thumb) > 2 * 1024 * 1024) thumb = await toJpeg(thumb);
      const job = {
        channel: p.channel,
        video: path.basename(ep.video),
        title: ep.title,
        description: ep.description || '',
        tags: ep.tags || [],
        thumbnail: thumb ? rel(thumb) : undefined,
        privacy: p.privacy || 'private',
        publishAt: ep.publishAt || undefined,
        playlistName: ep.playlistName || undefined,
        language: p.language,
        audioLanguage: p.audioLanguage || p.language,
        categoryId: p.categoryId || '22',
        madeForKids: !!p.madeForKids,
        syntheticMedia: p.syntheticMedia === undefined ? false : !!p.syntheticMedia,
        notifySubscribers: true,
        captions: (ep.captions || []).map((c) => ({ file: rel(c.path), language: c.language, name: c.name })),
        localizations: buildLocalizations(ep, p),
        pinnedComment: ep.pinnedComment || undefined,
        autoUpload: false,
        _studio: p.id,
        _taoBoi: `YouTube Manager - studio ${p.id}`,
        _goiDang: (ep.packages || []).map(rel),
        _tieuDeKhac: (ep.titleOptions || []).filter((t) => t !== ep.title).slice(0, 9)
      };
      writeJson(ep.uploadJson, JSON.parse(JSON.stringify(job)));
      ep.state = 'has-json';
      results.push({ id, ok: true, file: ep.uploadJson });
    } catch (e) {
      results.push({ id, ok: false, error: e.message });
    }
  }
  return results;
}

module.exports = { listProfiles, updateProfile, scanAll, getLastScan, generate, analyzeEpisode, similarity, matchChannel, channelVideos, DEFAULT_PROFILES };
