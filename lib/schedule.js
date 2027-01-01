'use strict';
// Lịch đăng của tất cả kênh + "hôm nay nên đăng gì".
// Nguồn: video trên kênh (đã đăng / hẹn giờ trên YouTube) + upload.json có publishAt (kế hoạch trên máy)
// + nhịp đăng thường ngày của từng kênh (khoảng cách trung vị giữa các video công khai gần đây).
const google = require('./google');
const quota = require('./quota');
const uploader = require('./uploader');
const studios = require('./studios');
const config = require('./config');

const TZ = 'Asia/Bangkok';
const DAY = 24 * 3600 * 1000;

function ymd(d, timeZone) {
  // Luôn ra dạng YYYY-MM-DD (Intl 'en-CA' trên một số bản Node/Windows lại ra MM/DD/YYYY)
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(d)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function dayKey(d) {
  return ymd(d, TZ);
}

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Gom các upload.json không nhận ra kênh (hiddenCode channel-unresolved / no-channel) thành việc cần xử lý.
// Gom theo channelRef để một alias gõ sai nhiều lần chỉ hiện 1 dòng kèm số file.
function unlinkedTasks(all) {
  const groups = new Map();
  for (const j of all) {
    if (!['channel-unresolved', 'no-channel'].includes(j.hiddenCode)) continue;
    if (['done', 'on-channel', 'uploading', 'queued'].includes(j.status)) continue;
    const ref = String(j.channelRef || '').trim();
    const key = ref.toLowerCase() || '__none';
    if (!groups.has(key)) groups.set(key, { ref, jobs: [] });
    groups.get(key).jobs.push(j);
  }
  const out = [];
  for (const g of groups.values()) {
    g.jobs.sort((a, b) => String(a.publishAt || '').localeCompare(String(b.publishAt || '')));
    const n = g.jobs.length;
    out.push({
      kind: 'unlinked',
      level: 'high',
      channel: g.ref || 'upload.json',
      channelId: null,
      jobId: g.jobs[0].id,
      text: g.ref
        ? `Có ${n} upload.json ghi kênh này chưa kết nối - video không lên lịch và không upload được`
        : `Có ${n} upload.json thiếu "channel" - video không lên lịch và không upload được`,
      files: g.jobs.slice(0, 5).map((j) => ({
        id: j.id,
        title: j.title || '(chưa có tiêu đề)',
        folder: j.folderName,
        publishAt: j.publishAt || null,
        status: j.status
      })),
      moreFiles: Math.max(0, n - 5),
      hint: g.ref
        ? `Sửa "channel" trong upload.json thành alias / ID / tên kênh đã kết nối, hoặc đặt alias "${g.ref}" cho kênh đó trong Cài đặt.`
        : 'Thêm "channel" (alias, ID UC… hoặc tên kênh đã kết nối) vào upload.json.'
    });
  }
  out.sort((a, b) => String(a.channel).localeCompare(String(b.channel)));
  return out;
}

// Video đã upload nhưng YouTube báo lỗi sau đó (quá dài, bị từ chối, đã bị xoá) → phải upload lại
function brokenTasks(all) {
  const out = [];
  for (const j of all) {
    if (!['done', 'on-channel'].includes(j.status)) continue;
    if (!j.ytCheck || !['failed', 'rejected', 'deleted'].includes(j.ytCheck.state)) continue;
    if (j.brokenDismissed && j.brokenDismissed === j.ytCheck.videoId) continue; // bạn đã bấm Ẩn
    out.push({
      kind: 'broken',
      level: 'high',
      channel: j.channelTitle || 'YouTube',
      channelId: j.channelId || null,
      jobId: j.id,
      title: j.title,
      videoId: j.ytCheck.videoId || null,
      text: `${j.ytCheck.reason} - bấm Upload lại để tạo video mới`,
      hint: j.ytCheck.at ? `Kiểm tra lúc ${new Date(j.ytCheck.at).toLocaleString('vi-VN')}` : undefined
    });
  }
  return out;
}

// Chi tiết video (giờ công khai thật, giờ hẹn) - cache 10 phút
const detailCache = new Map();
async function channelDetails(channelId, force) {
  const c = detailCache.get(channelId);
  if (!force && c && Date.now() - c.at < 10 * 60 * 1000) return c.list;
  const items = (await studios.channelVideos(channelId, force)) || [];
  const out = [];
  for (let i = 0; i < items.length && i < 200; i += 50) {
    const ids = items.slice(i, i + 50).map((v) => v.id);
    const res = await google.api(channelId, 'https://www.googleapis.com/youtube/v3/videos', {
      query: { part: 'snippet,status,contentDetails', id: ids.join(','), maxResults: 50 }
    });
    quota.add(1);
    for (const v of res.items || []) {
      const dur = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(v.contentDetails.duration || '') || [];
      const sec = (+dur[1] || 0) * 3600 + (+dur[2] || 0) * 60 + (+dur[3] || 0);
      out.push({
        id: v.id,
        title: v.snippet.title,
        publishedAt: v.snippet.publishedAt,
        privacy: v.status.privacyStatus,
        publishAt: v.status.publishAt || null,
        short: sec > 0 && sec <= 180
      });
    }
  }
  detailCache.set(channelId, { at: Date.now(), list: out });
  return out;
}

async function build({ force = false } = {}) {
  const now = Date.now();
  const today = dayKey(now);
  const tomorrow = dayKey(now + DAY);
  // Làm mới: quét lại thư mục (tập mới tạo sau khi bật tool) rồi mới dựng lịch
  if (force) {
    await studios.scanAll({ force: true }).catch(() => {});
    await uploader.scan();
  } else if (!uploader.getLastScan()) await uploader.scan();
  const jobs = uploader.listJobs().filter((j) => !j.hiddenReason);
  const scan = studios.getLastScan();

  const channels = [];
  const events = []; // { day, time, channelId, kind, title, ... }
  const tasks = [];

  // upload.json ghi kênh chưa kết nối (hoặc thiếu "channel") đang bị ẩn khỏi tab Upload.
  // Đây là lỗi cấu hình chứ không phải ẩn có chủ ý, nên phải hiện thành việc cần xử lý ở đây.
  for (const t of unlinkedTasks(uploader.listJobs())) tasks.push(t);
  // video đã lên kênh nhưng YouTube báo lỗi / bị xoá: tool cũng không được im lặng
  for (const t of brokenTasks(uploader.listJobs())) tasks.push(t);

  for (const ch of google.listChannels()) {
    const row = { id: ch.id, title: ch.title, thumbnail: ch.thumbnail, needsReconnect: !!ch.needsReconnect };
    let videos = [];
    if (!ch.needsReconnect) {
      try {
        videos = await channelDetails(ch.id, force);
      } catch (e) {
        row.error = e.message;
      }
    }
    // Đã đăng (công khai) và đang hẹn giờ trên YouTube
    const published = videos.filter((v) => v.privacy === 'public').sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
    const scheduledYT = videos.filter((v) => v.privacy === 'private' && v.publishAt && new Date(v.publishAt) > now);
    for (const v of published) if (now - new Date(v.publishedAt) < 30 * DAY) events.push({ day: dayKey(v.publishedAt), at: v.publishedAt, channelId: ch.id, kind: 'published', title: v.title, videoId: v.id });
    for (const v of scheduledYT) events.push({ day: dayKey(v.publishAt), at: v.publishAt, channelId: ch.id, kind: 'scheduled', title: v.title, videoId: v.id });

    // Kế hoạch trên máy: upload.json có publishAt, chưa lên kênh
    const planned = jobs.filter((j) => j.channelId === ch.id && j.publishAt && !['done', 'on-channel'].includes(j.status));
    for (const j of planned) {
      events.push({ day: dayKey(j.publishAt), at: j.publishAt, channelId: ch.id, kind: j.status === 'waiting' ? 'plan-waiting' : 'plan', title: j.title, jobId: j.id, status: j.status });
    }

    // Đã upload từ máy nhưng YouTube chưa cho công khai (vd video bị khoá riêng tư vì project API chưa audit)
    const byId = new Map(videos.map((v) => [v.id, v]));
    const stuck = [];
    for (const j of jobs.filter((x) => x.channelId === ch.id && ['done', 'on-channel'].includes(x.status) && x.publishAt)) {
      const vid = (j.result && j.result.videoId) || (j.match && j.match.videoId);
      if (!vid) continue;
      const v = byId.get(vid);
      if (v && v.privacy === 'public') continue; // đã có ô "Đã đăng"
      if (v && v.privacy === 'private' && v.publishAt && new Date(v.publishAt) > now) continue; // đã có ô "Đã hẹn trên YouTube"
      const past = new Date(j.publishAt) < now;
      const isStuck = past && !!v; // chỉ báo kẹt khi đọc được trạng thái thật trên kênh
      const broken = j.ytCheck && ['failed', 'rejected', 'deleted'].includes(j.ytCheck.state);
      events.push({
        day: dayKey(j.publishAt),
        at: j.publishAt,
        channelId: ch.id,
        kind: broken ? 'broken' : isStuck ? 'stuck' : 'uploaded',
        title: j.title,
        videoId: vid,
        jobId: j.id
      });
      if (broken) continue; // đã có việc "video lỗi" riêng, đừng báo kẹt riêng tư nữa
      // bạn đã bấm "Ẩn" (cố ý để riêng tư / video lỗi) hoặc đã ẩn tập → thôi nhắc
      if (isStuck && !j.hiddenReason && j.brokenDismissed !== vid && now - new Date(j.publishAt) < 30 * DAY) stuck.push({ j, v, vid });
    }
    // Nhịp đăng: khoảng cách trung vị giữa 10 video công khai gần nhất (tính riêng Shorts nếu kênh toàn Shorts)
    const dates = published.slice(0, 11).map((v) => new Date(v.publishedAt).getTime());
    const gaps = [];
    for (let i = 0; i < dates.length - 1; i++) gaps.push((dates[i] - dates[i + 1]) / DAY);
    const cadence = median(gaps.filter((g) => g > 0.02));
    row.cadenceDays = cadence ? Math.max(0.3, Math.round(cadence * 10) / 10) : null;
    row.lastPublished = published[0] ? published[0].publishedAt : null;
    row.lastTitle = published[0] ? published[0].title : null;
    row.daysSince = row.lastPublished ? Math.floor((now - new Date(row.lastPublished)) / DAY) : null;
    const nextAt = [...scheduledYT.map((v) => v.publishAt), ...planned.map((j) => j.publishAt)].filter((t) => new Date(t) > now).sort()[0] || null;
    row.next = nextAt;
    row.scheduledCount = scheduledYT.length;
    row.plannedCount = planned.length;
    row.stuckCount = stuck.length;
    row.readyCount = jobs.filter((j) => j.channelId === ch.id && ['ready', 'error'].includes(j.status)).length;
    row.waitingCount = jobs.filter((j) => j.channelId === ch.id && j.status === 'waiting').length;
    // tập chưa có upload.json bên tab Studio
    let studioNew = 0;
    if (scan) for (const s of scan.studios) if (s.channelId === ch.id) studioNew += s.episodes.filter((e) => e.state === 'new' && !e.hidden).length;
    row.studioNew = studioNew;

    // Tới lượt đăng chưa?
    if (row.cadenceDays && row.lastPublished) {
      const due = new Date(row.lastPublished).getTime() + row.cadenceDays * DAY;
      row.dueAt = new Date(due).toISOString();
      const hasPlanSoon = nextAt && new Date(nextAt).getTime() <= Math.max(due, now) + DAY;
      row.overdueDays = Math.floor((now - due) / DAY);
      if (!hasPlanSoon && dayKey(due) <= today) {
        const pick = jobs.find((j) => j.channelId === ch.id && ['ready', 'error'].includes(j.status));
        tasks.push({
          kind: 'due',
          level: row.overdueDays >= 3 ? 'high' : 'mid',
          channelId: ch.id,
          channel: ch.title,
          text:
            row.overdueDays >= 1
              ? `Đã ${row.daysSince} ngày chưa đăng (nhịp thường ${fmtDays(row.cadenceDays)}) - trễ ${row.overdueDays} ngày`
              : `Tới lượt đăng hôm nay (nhịp ${fmtDays(row.cadenceDays)}, lần cuối ${row.daysSince} ngày trước)`,
          suggest: pick ? { jobId: pick.id, title: pick.title } : null,
          hint: pick ? null : row.studioNew ? `Có ${row.studioNew} tập mới ở tab Studio chưa tạo upload.json` : row.waitingCount ? `${row.waitingCount} tập đang chờ dựng video` : 'Chưa có tập nào sẵn sàng'
        });
      }
    } else if (!row.lastPublished && !nextAt && (row.readyCount || row.studioNew)) {
      tasks.push({ kind: 'due', level: 'mid', channelId: ch.id, channel: ch.title, text: 'Kênh chưa có video công khai nào', hint: `${row.readyCount} tập sẵn sàng upload` });
    }

    // Kế hoạch hôm nay / ngày mai / đã trễ mà chưa upload
    for (const j of planned) {
      const d = dayKey(j.publishAt);
      const time = new Date(j.publishAt).toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
      if (new Date(j.publishAt) < now) {
        tasks.push({ kind: 'late', level: 'high', channelId: ch.id, channel: ch.title, jobId: j.id, title: j.title, text: `Lịch ${d.slice(8)}/${d.slice(5, 7)} ${time} đã qua mà chưa upload - bấm Upload ngay để công khai luôn`, status: j.status });
      } else if (d === today || d === tomorrow) {
        const when = `${d === today ? 'Hôm nay' : 'Ngày mai'} ${time}`;
        tasks.push({
          kind: j.status === 'waiting' ? 'render' : 'upload',
          level: d === today ? 'high' : 'mid',
          channelId: ch.id,
          channel: ch.title,
          jobId: j.id,
          title: j.title,
          text: j.status === 'waiting' ? `${when}: chưa dựng video - dựng gấp` : `${when}: cần upload trước giờ đăng`,
          status: j.status
        });
      }
    }
    for (const { j, v, vid } of stuck) {
      const d = dayKey(j.publishAt);
      tasks.push({
        kind: 'stuck',
        level: 'high',
        channelId: ch.id,
        channel: ch.title,
        title: j.title,
        videoId: vid,
        jobId: j.id,
        studioUrl: `https://studio.youtube.com/video/${vid}/edit`,
        text: `Hẹn ${d.slice(8)}/${d.slice(5, 7)} nhưng video vẫn "${v.privacy === 'private' ? 'riêng tư' : v.privacy}" - YouTube khoá video upload qua API khi project chưa audit, hãy mở Studio công khai tay`
      });
    }
    // Bình luận đã tự đăng nhưng chưa ghim (API không ghim được) - chỉ nhắc khi bật trong Cài đặt
    // Short đã lên kênh, có video dài liên kết nhưng chưa gắn "Video liên quan" trong Studio (API không gắn được)
    for (const j of uploader.listJobs().filter((x) => x.channelId === ch.id && !x.hiddenReason && x.status === 'done' && x.relatedVideoId && x.result && x.result.videoId)) {
      const r = j.result.related;
      if (r && r.attached && r.videoId === j.relatedVideoId) continue;
      if (now - new Date(j.result.uploadedAt || j.result.markedAt || now) > 14 * DAY) continue;
      tasks.push({
        kind: 'related',
        level: 'mid',
        channelId: ch.id,
        channel: ch.title,
        jobId: j.id,
        title: j.title,
        text: 'Short chưa gắn "Video liên quan" - mở Studio chọn video dài rồi Lưu',
        relatedUrl: `https://studio.youtube.com/video/${j.result.videoId}/edit`
      });
    }
    if (config.get().pinCommentReminders) {
      for (const j of uploader.listJobs().filter((x) => x.channelId === ch.id && !x.hiddenReason)) {
        const c = j.result && j.result.comment;
        if (c && !c.pinned && now - new Date(c.postedAt) < 7 * DAY) {
          tasks.push({ kind: 'pin', level: 'mid', channelId: ch.id, channel: ch.title, jobId: j.id, title: j.title, text: 'Đã đăng bình luận - bấm Ghim', pinUrl: c.pinUrl });
        }
      }
    }
    // Hẹn giờ trên YouTube hôm nay (chỉ để biết)
    for (const v of scheduledYT) {
      if (dayKey(v.publishAt) === today) {
        const time = new Date(v.publishAt).toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
        tasks.push({ kind: 'auto', level: 'info', channelId: ch.id, channel: ch.title, title: v.title, videoId: v.id, text: `Tự lên sóng lúc ${time} (đã hẹn trên YouTube)` });
      }
    }
    channels.push(row);
  }

  const order = { high: 0, mid: 1, info: 2 };
  tasks.sort((a, b) => order[a.level] - order[b.level]);
  events.sort((a, b) => new Date(a.at) - new Date(b.at));
  return { at: new Date().toISOString(), today, channels, events, tasks };
}

function fmtDays(d) {
  if (d < 1) return `${Math.round(d * 24)} giờ/video`;
  return `${d} ngày/video`;
}

let cache = null;
async function get({ force = false } = {}) {
  if (!force && cache && Date.now() - new Date(cache.at).getTime() < 5 * 60 * 1000) return cache;
  cache = await build({ force });
  return cache;
}

module.exports = { get, dayKey, channelDetails };
