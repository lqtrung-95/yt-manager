import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { bytes, dateTime, pct } from '../format';
import { Banner, StatusBadge } from '../components/ui';

const EXAMPLE = `{
  "channel": "pov",
  "video": "final.mp4",
  "title": "Tiêu đề video",
  "descriptionFile": "mo-ta.txt",
  "tags": ["tag 1", "tag 2"],
  "thumbnail": "thumbnail.jpg",
  "privacy": "private",
  "publishAt": "2026-12-12 19:00",
  "playlist": "PLxxxxxxxx",
  "language": "vi",
  "categoryId": "24",
  "madeForKids": false,
  "syntheticMedia": true,
  "captions": [{ "file": "sub.en.srt", "language": "en", "name": "English" }],
  "autoUpload": false
}`;

function CommentRow({ j, reload }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const c = j.result && j.result.comment;
  const at = (j.result && j.result.publishAt) || j.publishAt;
  async function post() {
    setBusy(true);
    setMsg('');
    try {
      await api.postComment(j.id);
      reload();
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  }
  if (c) {
    return (
      <div className={`small match ${c.pinned ? 'ok' : 'maybe'}`}>
        {c.pinned ? (
          <>📌 Đã đăng và ghim bình luận</>
        ) : (
          <>
            ✓ Đã {c.auto ? 'tự ' : ''}đăng bình luận{c.already ? ' (đã có sẵn trên video)' : ''} · YouTube không cho ghim bằng API:
            <a className="btn small" href={c.pinUrl} target="_blank" rel="noreferrer">
              Mở để ghim ↗
            </a>
            <span className="muted">(bấm ⋮ cạnh bình luận → Ghim)</span>
            <button className="btn ghost small" onClick={() => api.markPinned(j.id).then(reload)}>
              Đã ghim
            </button>
          </>
        )}
      </div>
    );
  }
  return (
    <div className="small match">
      <span className="muted">Bình luận ghim:</span> <span className="ellipsis" style={{ maxWidth: 420 }} title={j.pinnedComment}>“{j.pinnedComment}”</span>
      {!j.commentDue && at && <span className="muted">· tự đăng sau {dateTime(at)} khi video công khai</span>}
      <button className="btn small" disabled={busy} onClick={post}>
        {busy ? 'Đang đăng…' : j.commentDue ? 'Đăng bình luận' : 'Thử đăng ngay'}
      </button>
      {msg && <span className="warn-text">{msg}</span>}
    </div>
  );
}

function RelatedRow({ j, reload }) {
  const [open, setOpen] = useState(false);
  const [opts, setOpts] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [url, setUrl] = useState('');
  const r = (j.result && j.result.related) || null;
  const uploaded = !!(j.result && j.result.videoId);
  const current = j.related;

  async function load() {
    setOpen(true);
    setMsg('');
    try {
      setOpts(await api.relatedOptions(j.id));
    } catch (e) {
      setMsg(e.message);
    }
  }
  async function choose(body) {
    setBusy(true);
    setMsg('');
    try {
      await api.setRelated(j.id, body);
      setOpen(false);
      setUrl('');
      reload();
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function act(fn) {
    setBusy(true);
    setMsg('');
    try {
      await fn();
      reload();
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  }

  const name = current ? current.title || (j.relatedVideoId ? `youtu.be/${j.relatedVideoId}` : 'tập dài') : null;
  return (
    <div className={`small match ${r && r.attached ? 'ok' : uploaded && j.relatedVideoId ? 'maybe' : ''}`}>
      <span className="muted">🔗 Video dài liên kết:</span>
      {current ? (
        <>
          {j.relatedVideoId ? (
            <a href={`https://youtu.be/${j.relatedVideoId}`} target="_blank" rel="noreferrer" className="ellipsis" style={{ maxWidth: 360 }} title={name}>
              {name}
            </a>
          ) : (
            <span className="ellipsis" style={{ maxWidth: 360 }} title={name}>
              {name}
            </span>
          )}
          {j.relatedPending && <span className="muted">· chờ tập dài lên kênh rồi tự chèn link</span>}
          {uploaded && j.relatedVideoId && (
            <>
              {r && r.descDone ? (
                <span className="muted">· ✓ đã chèn link vào mô tả</span>
              ) : (
                <button className="btn ghost small" disabled={busy} onClick={() => act(() => api.syncRelated(j.id))}>
                  Chèn link vào mô tả
                </button>
              )}
              {r && r.attached ? (
                <span>· ✓ Đã gắn "Video liên quan"</span>
              ) : (
                <>
                  <a className="btn small" href={`https://studio.youtube.com/video/${j.result.videoId}/edit`} target="_blank" rel="noreferrer">
                    Gắn video liên quan ↗
                  </a>
                  <span className="muted">(mục "Video liên quan" → chọn video → Lưu)</span>
                  <button className="btn ghost small" disabled={busy} onClick={() => act(() => api.markRelatedAttached(j.id))}>
                    Đã gắn
                  </button>
                </>
              )}
            </>
          )}
          {!open && (
            <button className="btn ghost small" onClick={load}>
              Đổi
            </button>
          )}
          {!open && (
            <button className="btn ghost small" disabled={busy} onClick={() => choose({ clear: true })}>
              Bỏ
            </button>
          )}
        </>
      ) : (
        !open && (
          <button className="btn small" onClick={load}>
            Chọn video dài
          </button>
        )
      )}
      {open && (
        <>
          {!opts && !msg && <span className="muted">Đang đọc video của kênh…</span>}
          {opts && (
            <select
              disabled={busy}
              defaultValue=""
              onChange={(e) => {
                const v = e.target.value;
                if (!v) return;
                const [kind, id] = v.split(':');
                const title = e.target.selectedOptions[0].dataset.title;
                choose(kind === 'job' ? { jobId: id } : { videoId: id, title });
              }}
            >
              <option value="">— chọn video dài —</option>
              {opts.videos.length > 0 && (
                <optgroup label="Trên kênh">
                  {opts.videos.map((v) => (
                    <option key={v.id} value={`yt:${v.id}`} data-title={v.title}>
                      {v.title}
                      {v.privacy !== 'public' ? (v.publishAt ? ` (hẹn ${dateTime(v.publishAt)})` : ` (${v.privacy})`) : ''}
                    </option>
                  ))}
                </optgroup>
              )}
              {opts.planned.length > 0 && (
                <optgroup label="Trên máy, chưa upload">
                  {opts.planned.map((x) => (
                    <option key={x.id} value={`job:${x.id}`}>
                      {x.title}
                      {x.publishAt ? ` (${dateTime(x.publishAt)})` : ''}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          )}
          <input placeholder="hoặc dán link / ID video" value={url} onChange={(e) => setUrl(e.target.value)} style={{ width: 200 }} />
          {url && (
            <button className="btn small" disabled={busy} onClick={() => choose({ url })}>
              Dùng link này
            </button>
          )}
          <button className="btn ghost small" onClick={() => setOpen(false)}>
            Huỷ
          </button>
          {opts && opts.error && <span className="warn-text">Không đọc được video trên kênh: {opts.error}</span>}
        </>
      )}
      {msg && <span className="warn-text">{msg}</span>}
    </div>
  );
}

function ThumbRow({ j, reload, setErr }) {
  const [busy, setBusy] = useState(false);
  if (!j.thumbDue) return null;
  return (
    <div className="small match maybe">
      <span>Thumbnail trên máy khác bản đang dùng trên YouTube.</span>
      <button
        className="btn small"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await api.replaceThumbnail(j.id);
            reload();
          } catch (e) {
            setErr(`${j.folderName}: ${e.message}`);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? 'Đang thay…' : 'Thay thumbnail (50 unit)'}
      </button>
    </div>
  );
}

function CaptionsTopRow({ j, reload, setErr }) {
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState(null);
  const [exp, setExp] = useState(null);
  if (!j.captionsTop || !j.result || !j.result.videoId || !j.captions.length) return null;
  // còn thứ tiếng chưa lên kênh → dòng "Đẩy N phụ đề" lo (tool tự đẩy bản lên trên), chưa cần nhắc ở đây
  if (j.captions.some((c) => !(j.result.captionsPushed || []).includes(c.language))) return null;
  if (j.result.captionsTopAt && !report) return <div className="small match ok">✓ Phụ đề CC đã ở phía trên video{j.result.captionsTopManual ? ' (up tay)' : ''}</div>;
  async function act(fn, after) {
    setBusy(true);
    try {
      const r = await fn();
      if (after) after(r);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="small match maybe">
      <span>Phụ đề CC đang nằm dưới, che phụ đề cứng.</span>
      <button className="btn small" disabled={busy} title="Tạo file .vtt có vị trí phía trên trong thư mục cc-tren của tập - không tốn quota" onClick={() => act(() => api.captionsTopExport(j.id), (r) => { setExp(r); api.openFolder(j.id).catch(() => {}); })}>
        Tạo file .vtt để up tay (0 quota)
      </button>
      <button className="btn ghost small" disabled={busy} onClick={() => act(() => api.captionsTop(j.id), (r) => { setReport(r); reload(); })}>
        {busy && j.pushing ? `${j.pushing.phase} (${j.pushing.done}/${j.pushing.total})` : `Để tool tự làm (~${j.captionsTopCost.toLocaleString('vi-VN')} unit)`}
      </button>
      {exp && (
        <div style={{ flexBasis: '100%', marginTop: 6 }}>
          Đã tạo {exp.files.length} file trong <code>{exp.dir}</code> (đã mở thư mục). Trong Studio: <b>Phụ đề</b> → mỗi ngôn ngữ bấm <b>Chỉnh sửa</b> → <b>⋮</b> → <b>Tải tệp lên</b> → <b>Có định thời gian</b> → chọn file cùng tên → <b>Xuất bản</b>.{' '}
          <a href={`https://studio.youtube.com/video/${j.result.videoId}/translations`} target="_blank" rel="noreferrer">
            Mở phụ đề trong Studio ↗
          </a>{' '}
          <button className="btn small" disabled={busy} onClick={() => act(() => api.captionsTopManual(j.id), () => reload())}>
            Đã up tay xong
          </button>
        </div>
      )}
      {report && (
        <span className={report.failed.length ? 'err' : 'warn-text'}>
          Đã thay: {report.updated.join(', ') || '–'}
          {report.added.length ? ` · thêm mới: ${report.added.join(', ')}` : ''}
          {report.failed.length ? ` · lỗi: ${report.failed.join(' | ')}` : ''}
        </span>
      )}
    </div>
  );
}

function ExtrasRow({ j, reload, setErr }) {
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState(null);
  const pushed = (j.result && j.result.captionsPushed) || [];
  const missing = j.captions.filter((c) => !pushed.includes(c.language));
  const locN = j.localizations ? Object.keys(j.localizations).length : 0;
  const locDone = j.result && j.result.localizationsPushed;
  if (!missing.length && (!locN || locDone) && !report) {
    return (
      <div className="small match ok">
        ✓ Đã có phụ đề {pushed.join(', ')}
        {locDone ? ` · bản dịch tiêu đề ${locDone.length} thứ tiếng` : ''}
      </div>
    );
  }
  async function run() {
    setBusy(true);
    try {
      setReport(await api.pushExtras(j.id));
      reload();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="small match">
      <button className="btn small" disabled={busy} onClick={run}>
        {busy ? (j.pushing ? `${j.pushing.phase} (${j.pushing.done}/${j.pushing.total})` : 'Đang đẩy…') : `Đẩy ${missing.length} phụ đề${locN && !locDone ? ` + bản dịch tiêu đề (${locN})` : ''}`}
      </button>
      <span className="muted">
        vào video trên kênh ({missing.map((c) => c.language).join(', ') || 'phụ đề đã đủ'}) · ~{missing.length * 400 + (locN ? 51 : 0) + 50} unit quota
      </span>
      {report && (
        <span className={report.failed.length ? 'err' : 'warn-text'}>
          Đã thêm: {report.added.join(', ') || '–'}
          {report.skipped.length ? ` · bỏ qua (đã có): ${report.skipped.join(', ')}` : ''}
          {report.localized.length ? ` · bản dịch: ${report.localized.join(', ')}` : ''}
          {report.failed.length ? ` · lỗi: ${report.failed.join(' | ')}` : ''}
        </span>
      )}
    </div>
  );
}

const QC_LABEL = { dat: ['✓ Soát: đăng được', 'ok'], xem: ['Soát: nên xem lại', 'warn-text'], loi: ['Soát: cần sửa', 'err'] };

function QcRow({ j, run }) {
  const q = j.qc;
  if (!q || !['ready', 'error', 'maybe', 'invalid'].includes(j.status)) return null;
  if (q.state === 'queued') return <div className="muted small">Chờ soát video…</div>;
  if (q.state === 'running') return <div className="muted small">Đang soát video {pct(q.progress, 0)}</div>;
  const label = QC_LABEL[q.state];
  return (
    <div className={`small match ${label && label[1] === 'ok' ? 'ok' : ''}`} onClick={(e) => e.stopPropagation()}>
      {label ? (
        <>
          <b className={label[1]}>{label[0]}</b>
          {q.items.length > 0 && (
            <span className="muted">
              {q.items.slice(0, 2).map((i) => i.msg).join(' · ')}
              {q.items.length > 2 ? ` · và ${q.items.length - 2} mục nữa` : ''}
            </span>
          )}
          <a href={`/api/uploads/${j.id}/qc-report`} target="_blank" rel="noreferrer">
            Xem báo cáo
          </a>
        </>
      ) : (
        <span className={q.state === 'failed' ? 'err' : 'muted'}>
          {q.state === 'failed' ? `Không soát được: ${q.error}` : q.state === 'stale' ? 'Video hoặc thumbnail đã đổi, cần soát lại' : 'Chưa soát video'}
        </span>
      )}
      <button className="btn ghost small" onClick={() => run([j.id])}>
        {q.state === 'none' ? 'Soát video' : 'Soát lại'}
      </button>
    </div>
  );
}

function CopyBtn({ label, text }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      className="btn ghost small"
      disabled={!text}
      onClick={() =>
        navigator.clipboard.writeText(text || '').then(() => {
          setOk(true);
          setTimeout(() => setOk(false), 1200);
        })
      }
    >
      {ok ? 'Đã chép ✓' : label}
    </button>
  );
}

export default function Uploads({ state, channels = [] }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [filter, setFilter] = useState('todo');
  const [selected, setSelected] = useState(new Set());
  const [open, setOpen] = useState(null);
  const [showHelp, setShowHelp] = useState(false);
  const [chFilter, setChFilter] = useState(() => localStorage.getItem('ytm-upload-channel') || 'all');
  const [collapsed, setCollapsed] = useState({});
  const [showHidden, setShowHidden] = useState(false);
  const [extrasBusy, setExtrasBusy] = useState('');
  const [topBusy, setTopBusy] = useState('');
  const [thumbBusy, setThumbBusy] = useState('');
  const [focusJob, setFocusJob] = useState(null);

  // Link từ trang Lịch đăng: #/uploads?channel=UC...&job=abc → lọc đúng kênh, mở và cuộn tới tập đó
  useEffect(() => {
    const apply = () => {
      const q = new URLSearchParams((window.location.hash.split('?')[1] || ''));
      const ch = q.get('channel');
      const job = q.get('job');
      if (q.get('hidden') === '1') setShowHidden(true);
      if (ch) setChFilter(ch);
      if (job) {
        setFocusJob(job);
        setOpen(job);
        setFilter('all');
      }
    };
    apply();
    window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
  }, []);

  useEffect(() => {
    if (!focusJob || !data) return;
    const el = document.getElementById(`job-${focusJob}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setFocusJob(null);
    }
  }, [focusJob, data]);
  const timer = useRef(null);

  function pickChannel(k) {
    setChFilter(k);
    try {
      localStorage.setItem('ytm-upload-channel', k);
    } catch (e) {
      /* bỏ qua */
    }
  }

  async function load() {
    try {
      setData(await api.uploads());
    } catch (e) {
      setErr(e.message);
    }
  }
  useEffect(() => {
    load();
    timer.current = setInterval(load, 2000);
    return () => clearInterval(timer.current);
  }, []);

  // Đọc lại trạng thái thật của video đã lên kênh: YouTube xử lý SAU khi upload API trả 200 nên video
  // có thể bị lỗi ("quá dài" khi kênh chưa xác minh...) hoặc bị xoá. Server bỏ qua video vừa kiểm
  // trong 10 phút nên mở lại tab này không tốn thêm quota.
  useEffect(() => {
    api
      .checkVideos(null, false)
      .then(() => load())
      .catch(() => {});
  }, []);

  async function scan() {
    setErr('');
    try {
      await api.scan();
      load();
    } catch (e) {
      setErr(e.message);
    }
  }
  async function runQc(ids) {
    setErr('');
    try {
      await api.qc(ids);
      load();
    } catch (e) {
      setErr(e.message);
    }
  }
  async function start(ids, force = false) {
    setErr('');
    try {
      const r = await api.startUploads(ids, force);
      if (r.blocked.length) setErr(`${r.blocked.length} video soát ra cần sửa nên chưa upload. Xem báo cáo, hoặc bấm "Vẫn upload" ở từng video.`);
      else if (!r.added.length) setErr('Không có job nào hợp lệ để upload');
      setSelected(new Set());
      load();
    } catch (e) {
      setErr(e.message);
    }
  }

  // Upload lại: video đã lên kênh nhưng hỏng / bị xoá / sai nội dung → tạo video mới
  async function reuploadJob(j) {
    const msg =
      `Upload lại "${j.title || j.folderName}"?\n\n` +
      'Tool sẽ tạo MỘT VIDEO MỚI trên kênh (tốn ~1600 unit quota, thời gian tải lên như lần đầu).\n' +
      'File kết quả cũ được đổi tên để tra cứu, không mất.\n' +
      (j.result && j.result.videoId ? 'Video cũ còn trên kênh thì xoá trong YouTube Studio trước, nếu không kênh sẽ có 2 video trùng nội dung.' : '');
    if (!window.confirm(msg)) return;
    setErr('');
    try {
      const r = await api.reupload(j.id);
      if (!r.started) setErr('Đã bỏ đánh dấu xong nhưng chưa đưa vào hàng upload được - bấm Upload lại lần nữa.');
      load();
    } catch (e) {
      setErr(e.message);
    }
  }

  if (!data) return <div className="page">Đang quét thư mục…</div>;
  const allJobs = data.jobs;
  const hiddenJobs = allJobs.filter((j) => j.hiddenReason && !['uploading', 'queued'].includes(j.status));
  // Ẩn vì kênh trong upload.json không nhận ra = lỗi cấu hình, phải báo rõ (khác ẩn có chủ ý)
  const unlinkedJobs = hiddenJobs.filter((j) => ['channel-unresolved', 'no-channel'].includes(j.hiddenCode));
  const hiddenByChoice = hiddenJobs.length - unlinkedJobs.length;
  const jobs = showHidden ? allJobs : allJobs.filter((j) => !hiddenJobs.includes(j));
  const counts = jobs.reduce((m, j) => ({ ...m, [j.status]: (m[j.status] || 0) + 1 }), {});
  const isPosted = (j) => j.status === 'done' || j.status === 'on-channel';
  const ytBad = (j) => !!(j.ytCheck && ['failed', 'rejected', 'deleted'].includes(j.ytCheck.state));
  const brokenJobs = jobs.filter(ytBad);
  const postedCount = jobs.filter(isPosted).length;
  const shown = jobs.filter((j) =>
    filter === 'all' ? true : filter === 'done' ? isPosted(j) : filter === 'waiting' ? j.status === 'waiting' : !isPosted(j) && j.status !== 'waiting'
  );
  // Nhóm theo kênh
  const chKey = (j) => j.channelId || '__none';
  const chTitle = (j) => j.channelTitle || (j.channelRef ? `Chưa nhận ra kênh "${j.channelRef}"` : 'Chưa ghi kênh');
  const chCounts = new Map();
  // Kênh đã kết nối luôn có chip, kể cả khi không có tập nào trong bộ lọc đang xem,
  // để không có chuyện "kênh biến mất khỏi tab Upload" khó hiểu.
  for (const c of channels) chCounts.set(c.id, { key: c.id, title: c.title, n: 0 });
  for (const j of shown) {
    const k = chKey(j);
    if (!chCounts.has(k)) chCounts.set(k, { key: k, title: chTitle(j), n: 0 });
    chCounts.get(k).n += 1;
  }
  const chList = [...chCounts.values()].sort((a, b) => a.title.localeCompare(b.title));
  const activeCh = chFilter !== 'all' && !chCounts.has(chFilter) ? 'all' : chFilter;
  const visible = shown.filter((j) => activeCh === 'all' || chKey(j) === activeCh);
  const FILTER_LABEL = { todo: 'Chưa upload', waiting: 'Chờ dựng video', done: 'Đã lên kênh', all: 'Tất cả' };
  // Lý do trống: nói rõ kênh này có gì, đang bị bộ lọc nào giấu, để không tưởng là tool bỏ sót
  const emptyText = (() => {
    if (!jobs.length) return 'Chưa thấy file upload.json nào trong các thư mục theo dõi. Bấm “Cách tạo upload.json”.';
    if (activeCh === 'all') return `Không có mục nào trong bộ lọc “${FILTER_LABEL[filter]}”.`;
    const name = (chList.find((c) => c.key === activeCh) || {}).title || 'Kênh này';
    const mine = jobs.filter((j) => chKey(j) === activeCh);
    const posted = mine.filter(isPosted).length;
    const pending = mine.filter((j) => !isPosted(j) && j.status !== 'waiting').length;
    const waiting = mine.filter((j) => j.status === 'waiting').length;
    const hidden = hiddenJobs.filter((j) => chKey(j) === activeCh).length;
    const parts = [`Kênh ${name} chưa có tập nào trong bộ lọc “${FILTER_LABEL[filter]}”.`];
    if (posted && filter !== 'done') parts.push(`${posted} tập đã lên kênh (chip “Đã lên kênh”).`);
    if (pending && filter !== 'todo') parts.push(`${pending} tập chưa upload (chip “Chưa upload”).`);
    if (waiting && filter !== 'waiting') parts.push(`${waiting} tập chờ dựng video.`);
    if (!mine.length && hidden) parts.push(`${hidden} tập đang ẩn (studio đã ẩn / tập đã ẩn / kênh chưa kết nối).`);
    if (!mine.length && !hidden) parts.push('Kênh này chưa có upload.json nào — tạo ở tab Studio → upload.');
    return parts.join(' ');
  })();
  const groupMap = new Map();
  for (const j of visible) {
    const k = chKey(j);
    if (!groupMap.has(k)) groupMap.set(k, { key: k, title: chTitle(j), jobs: [] });
    groupMap.get(k).jobs.push(j);
  }
  const byTime = (a, b) => (a.publishAt || '9999').localeCompare(b.publishAt || '9999') || a.folderName.localeCompare(b.folderName);
  const groups = [...groupMap.values()]
    .map((g) => {
      g.jobs.sort(byTime);
      g.ready = g.jobs.filter((j) => ['ready', 'error'].includes(j.status)).map((j) => j.id);
      g.next = g.jobs.map((j) => j.publishAt).filter((t) => t && new Date(t) > new Date()).sort()[0] || null;
      return g;
    })
    .sort((a, b) => (a.next || '9999').localeCompare(b.next || '9999') || a.title.localeCompare(b.title));
  const readyIds = visible.filter((j) => ['ready', 'error'].includes(j.status)).map((j) => j.id);
  const qcIds = visible.filter((j) => ['ready', 'error', 'maybe'].includes(j.status) && j.qc && ['none', 'stale', 'failed'].includes(j.qc.state)).map((j) => j.id);
  const onChannel = jobs.filter((j) => j.status === 'on-channel');
  // video đã lên kênh nhưng còn thiếu phụ đề / bản dịch tiêu đề
  const needExtras = jobs.filter((j) => {
    if (!(j.status === 'done' || (j.status === 'on-channel' && j.match))) return false;
    const pushed = (j.result && j.result.captionsPushed) || [];
    const capMissing = j.captions.some((c) => !pushed.includes(c.language));
    const locMissing = j.localizations && !(j.result && j.result.localizationsPushed);
    return capMissing || locMissing;
  });
  const extrasUnits = needExtras.reduce((n, j) => {
    const pushed = (j.result && j.result.captionsPushed) || [];
    return n + j.captions.filter((c) => !pushed.includes(c.language)).length * 400 + 101;
  }, 0);
  const needTop = jobs.filter((j) => j.captionsTopDue && !j.hiddenReason);
  const topUnits = needTop.reduce((n, j) => n + j.captionsTopCost, 0);
  const needThumb = jobs.filter((j) => j.thumbDue && !j.hiddenReason);
  const thumbByChannel = [...new Set(needThumb.map((j) => j.channelId))].map((cid) => {
    const list = needThumb.filter((j) => j.channelId === cid);
    return { cid, title: list[0].channelTitle || list[0].folderName.split(' / ')[0], list };
  });
  async function replaceThumbs(list) {
    setErr('');
    const fails = [];
    for (const [i, j] of list.entries()) {
      setThumbBusy(`Đang thay ${i + 1}/${list.length}…`);
      try {
        await api.replaceThumbnail(j.id);
      } catch (e) {
        fails.push(`${j.folderName}: ${e.message}`);
        if (/quota|xác minh/i.test(e.message)) break;
      }
    }
    setThumbBusy('');
    if (fails.length) setErr(fails.join(' · '));
    load();
  }
  async function exportAllTop() {
    setErr('');
    let n = 0;
    for (const j of needTop) {
      try {
        n += (await api.captionsTopExport(j.id)).files.length;
      } catch (e) {
        setErr(`${j.folderName}: ${e.message}`);
      }
    }
    setTopBusy(`Đã tạo ${n} file .vtt trong thư mục cc-tren của ${needTop.length} tập - mở từng video bên dưới để up tay`);
  }
  async function allCaptionsTop() {
    setErr('');
    const fails = [];
    for (const [i, j] of needTop.entries()) {
      setTopBusy(`Đang đưa lên ${i + 1}/${needTop.length}: ${j.title.slice(0, 50)}…`);
      try {
        const r = await api.captionsTop(j.id);
        if (r.failed.length) fails.push(`${j.folderName}: ${r.failed.join(' | ')}`);
        if (r.failed.some((f) => /quota/i.test(f))) break;
      } catch (e) {
        fails.push(`${j.folderName}: ${e.message}`);
        if (/quota/i.test(e.message)) break;
      }
    }
    setTopBusy('');
    if (fails.length) setErr(fails.join(' · '));
    load();
  }
  async function pushAllExtras() {
    setErr('');
    const fails = [];
    for (const [i, j] of needExtras.entries()) {
      setExtrasBusy(`Đang bổ sung ${i + 1}/${needExtras.length}: ${j.title.slice(0, 50)}…`);
      try {
        const r = await api.pushExtras(j.id);
        if (r.failed.length) fails.push(`${j.folderName}: ${r.failed.join(' | ')}`);
        if (r.failed.some((f) => /quota/i.test(f))) break;
      } catch (e) {
        fails.push(`${j.folderName}: ${e.message}`);
      }
    }
    setExtrasBusy('');
    if (fails.length) setErr(fails.join(' · '));
    load();
  }

  async function markAll() {
    setErr('');
    try {
      for (const j of onChannel) await api.markDone(j.id);
      await api.scan();
      load();
    } catch (e) {
      setErr(e.message);
    }
  }
  const q = data.quota;

  function toggle(id) {
    const n = new Set(selected);
    n.has(id) ? n.delete(id) : n.add(id);
    setSelected(n);
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Upload</h1>
          <div className="muted">
            Quét {state.config.watchFolders.join(', ') || '(chưa có thư mục)'} · lần cuối {data.lastScan ? dateTime(data.lastScan.at) : '–'} · quota hôm nay:{' '}
            {q.uploads}/{q.uploadsLimit} lượt upload, ~{q.units}/{q.unitsLimit} unit
          </div>
        </div>
        <div className="right row">
          <button className="btn ghost" onClick={() => setShowHelp(!showHelp)}>
            Cách tạo upload.json
          </button>
          <button className="btn ghost" onClick={scan}>
            Quét lại
          </button>
          <button className="btn" disabled={!selected.size} onClick={() => start([...selected])}>
            Upload {selected.size || ''} đã chọn
          </button>
        </div>
      </div>

      <Banner kind="warn">
        Project API chưa qua audit của YouTube: video upload bằng API sẽ bị <b>khoá ở chế độ riêng tư</b>, kể cả khi đặt public hoặc hẹn giờ. Hiện tại nên dùng để
        upload nháp. Sau khi audit được duyệt thì đăng công khai và hẹn giờ mới hoạt động.
      </Banner>
      {data.lastScan && data.lastScan.missingFolders && data.lastScan.missingFolders.length > 0 && (
        <Banner kind="error">Không thấy thư mục: {data.lastScan.missingFolders.join(', ')} - sửa trong Cài đặt.</Banner>
      )}
      {err && <Banner kind="error">{err}</Banner>}

      {showHelp && (
        <div className="card help">
          <h2>Tạo file upload.json trong thư mục tập</h2>
          <p>
            Đặt file <code>upload.json</code> cạnh file video (đường dẫn trong file tính từ thư mục đó). Tool tự quét các thư mục theo dõi, kiểm tra lỗi, rồi upload
            khi bạn bấm. Upload xong sẽ ghi <code>upload.result.json</code> bên cạnh để không upload trùng.
          </p>
          <pre>{EXAMPLE}</pre>
          <ul className="small">
            <li>
              <b>channel</b>: alias kênh (xem trong Cài đặt), ID kênh <code>UC…</code> hoặc tên kênh.
            </li>
            <li>
              <b>video</b>: bỏ trống nếu thư mục chỉ có 1 file video. <b>title</b> tối đa 100 ký tự, không có &lt; &gt;. Có thể dùng <b>titleFile</b> (lấy dòng đầu)
              / <b>descriptionFile</b> thay cho chữ trực tiếp.
            </li>
            <li>
              <b>publishAt</b>: giờ Việt Nam nếu không ghi múi giờ; video sẽ ở chế độ riêng tư rồi tự công khai đúng giờ (cần project đã audit).
            </li>
            <li>
              <b>syntheticMedia</b>: khai báo nội dung tạo bằng AI/chỉnh sửa giống thật. <b>categoryId</b>: 22 Con người & blog, 24 Giải trí, 27 Giáo dục, 1 Phim &
              hoạt hình.
            </li>
            <li>
              <b>captions</b>: mỗi file phụ đề tốn 400 unit quota. <b>autoUpload</b>: true để tool tự upload khi bật “Tự upload” trong Cài đặt.
            </li>
          </ul>
        </div>
      )}

      <div className="toolbar">
        <div className="toolbar-group">
          {[
            ['todo', `Chưa upload (${jobs.filter((j) => !isPosted(j) && j.status !== 'waiting').length})`],
            ['waiting', `Chờ dựng video (${counts.waiting || 0})`],
            ['done', `Đã lên kênh (${jobs.filter(isPosted).length})`],
            ['all', `Tất cả (${jobs.length})`]
          ].map(([k, l]) => (
            <button key={k} className={`chip ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>
              {l}
            </button>
          ))}
        </div>
        <div className="toolbar-actions">
          {onChannel.length > 0 && (
            <button className="btn ghost small" title="Ghi upload.result.json cạnh các video này để chúng không hiện là chưa upload nữa" onClick={markAll}>
              Đánh dấu {onChannel.length} video đã có trên kênh
            </button>
          )}
          {qcIds.length > 0 && (
            <button className="btn ghost small" onClick={() => runQc(qcIds)}>
              Soát {qcIds.length} video
            </button>
          )}
          {readyIds.length > 0 && (
            <button className="btn ghost small" onClick={() => setSelected(new Set(readyIds))}>
              Chọn {readyIds.length} tập sẵn sàng
            </button>
          )}
          {postedCount > 0 && (
            <button
              className="btn ghost small"
              title="Đọc lại trạng thái thật của các video đã lên kênh (YouTube xử lý sau khi upload nên có thể lỗi hoặc đã bị xoá). Tốn 1 unit cho mỗi 50 video."
              onClick={async () => {
                setErr('');
                try {
                  await api.checkVideos(null, true);
                  load();
                } catch (e) {
                  setErr(e.message);
                }
              }}
            >
              Kiểm tra lỗi YouTube ({postedCount})
            </button>
          )}
        </div>
      </div>

      {needExtras.length > 0 && (
        <Banner kind="info">
          <b>{needExtras.length} video đã lên kênh còn thiếu phụ đề / bản dịch tiêu đề:</b> {needExtras.map((j) => j.folderName.split(' / ')[0]).join(', ')}.{' '}
          <button className="btn small" disabled={!!extrasBusy} onClick={pushAllExtras}>
            {extrasBusy || 'Đẩy bổ sung tất cả'}
          </button>{' '}
          <span className="muted small">
            ~{extrasUnits.toLocaleString('vi-VN')} unit quota (hôm nay đã dùng ~{q.units}/{q.unitsLimit}). Hết quota thì tool dừng, mai bấm tiếp.
          </span>
        </Banner>
      )}

      {needThumb.length > 0 && (
        <Banner kind="info">
          <b>{needThumb.length} video đã đăng có thumbnail trên máy mới hơn bản trên YouTube.</b> Thay theo kênh (mỗi video 50 unit):{' '}
          {thumbByChannel.map((g) => (
            <button key={g.cid} className="btn small" style={{ marginRight: 6 }} disabled={!!thumbBusy} onClick={() => replaceThumbs(g.list)}>
              {g.title} ({g.list.length})
            </button>
          ))}
          {thumbBusy && <span className="small">{thumbBusy}</span>}
        </Banner>
      )}

      {needTop.length > 0 && (
        <Banner kind="info">
          <b>{needTop.length} video đã đăng có phụ đề CC nằm dưới, che phụ đề cứng:</b>{' '}
          {[...new Set(needTop.map((j) => j.channelTitle || j.folderName.split(' / ')[0]))].join(', ')}.{' '}
          <button className="btn small" disabled={!!topBusy} onClick={allCaptionsTop}>
            {topBusy && topBusy.startsWith('Đang') ? topBusy : 'Để tool tự làm tất cả'}
          </button>{' '}
          <button className="btn ghost small" disabled={!!topBusy && topBusy.startsWith('Đang')} onClick={exportAllTop}>
            Tạo file .vtt cho tất cả để up tay (0 quota)
          </button>{' '}
          {topBusy && !topBusy.startsWith('Đang') && <span className="small">{topBusy}</span>}
          <span className="muted small">
            ~{topUnits.toLocaleString('vi-VN')} unit quota (hôm nay đã dùng ~{q.units}/{q.unitsLimit}) - khoảng {Math.max(1, Math.floor(9000 / Math.max(1, topUnits / needTop.length)))} video/ngày. Hết quota thì tool dừng, mai bấm tiếp.
          </span>
        </Banner>
      )}

      {brokenJobs.length > 0 && (
        <Banner kind="error">
          <b>{brokenJobs.length} video đã upload nhưng YouTube báo lỗi hoặc không còn trên kênh:</b>{' '}
          {brokenJobs
            .slice(0, 3)
            .map((j) => j.title || j.folderName)
            .join(' · ')}
          {brokenJobs.length > 3 ? ` … +${brokenJobs.length - 3}` : ''}. Bấm <b>Upload lại</b> ở từng video hoặc{' '}
          <button className="link-btn small" style={{ color: 'var(--accent)' }} onClick={() => setFilter('done')}>
            xem trong mục “Đã lên kênh”
          </button>
          .
        </Banner>
      )}

      {unlinkedJobs.length > 0 && !showHidden && (
        <Banner kind="warn">
          <b>{unlinkedJobs.length} upload.json chưa gắn được kênh nên đang bị ẩn:</b>{' '}
          {[...new Set(unlinkedJobs.map((j) => j.channelRef || 'thiếu "channel"'))].join(', ')}. Sửa mục <code>channel</code> trong file cho đúng alias/ID kênh, hoặc đặt alias
          đó cho kênh trong Cài đặt.{' '}
          <button
            className="link-btn small"
            style={{ color: 'var(--accent)' }}
            onClick={() => {
              setShowHidden(true);
              setFilter('all');
            }}
          >
            Xem các tập này
          </button>
        </Banner>
      )}

      {hiddenByChoice > 0 && (
        <div className="muted small" style={{ marginBottom: 8 }}>
          Đang ẩn {hiddenByChoice} tập của studio đã ẩn / tập đã ẩn.{' '}
          <button className="link-btn small" style={{ color: 'var(--accent)' }} onClick={() => setShowHidden(!showHidden)}>
            {showHidden ? 'Ẩn lại' : 'Hiện ra'}
          </button>
        </div>
      )}

      {chList.length > 1 && (
        <div className="toolbar ch-chips">
          <span className="muted small">Kênh:</span>
          <button className={`chip ${activeCh === 'all' ? 'on' : ''}`} onClick={() => pickChannel('all')}>
            Tất cả kênh ({shown.length})
          </button>
          {chList.map((c) => (
            <button
              key={c.key}
              className={`chip ${activeCh === c.key ? 'on' : ''}`}
              title={c.n ? undefined : `Không có tập nào trong bộ lọc “${FILTER_LABEL[filter]}”`}
              onClick={() => pickChannel(c.key)}
            >
              {c.title} ({c.n})
            </button>
          ))}
        </div>
      )}

      {!visible.length ? (
        <div className="empty card">
          {emptyText}
          {activeCh !== 'all' && (
            <>
              {' '}
              <button className="link-btn small" style={{ color: 'var(--accent)' }} onClick={() => pickChannel('all')}>
                Xem tất cả kênh
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="jobs">
          {groups.map((g) => (
            <section key={g.key} className="ch-group">
              <div className="group-head">
                <button className="link-btn" onClick={() => setCollapsed({ ...collapsed, [g.key]: !collapsed[g.key] })}>
                  {collapsed[g.key] ? '▸' : '▾'} <b>{g.title}</b>
                </button>
                <span className="muted small">{g.jobs.length} tập</span>
                {g.next && <span className="muted small">· lịch gần nhất {dateTime(g.next)}</span>}
                {g.ready.length > 0 && (
                  <button className="chip" onClick={() => setSelected(new Set([...selected, ...g.ready]))}>
                    Chọn {g.ready.length} tập sẵn sàng
                  </button>
                )}
              </div>
              {!collapsed[g.key] &&
                g.jobs.map((j) => (
            <div key={j.id} id={`job-${j.id}`} className={`card job ${open === j.id ? 'open' : ''}`}>
              <div className="job-row">
                <input
                  type="checkbox"
                  disabled={!['ready', 'error'].includes(j.status)}
                  checked={selected.has(j.id)}
                  onChange={() => toggle(j.id)}
                  aria-label="Chọn"
                />
                <div className="job-thumb">{j.thumbnail ? <img src={`/api/uploads/${j.id}/thumb`} alt="" /> : <span>Không có thumbnail</span>}</div>
                <div className="job-main" onClick={() => setOpen(open === j.id ? null : j.id)}>
                  <div className="job-title">{j.title || <i className="muted">(chưa có tiêu đề)</i>}</div>
                  <div className="muted small">
                    {j.channelTitle || <span className="err">{j.channelRef || 'chưa ghi kênh'}</span>} · {j.folderName} · {bytes(j.videoSize)} ·{' '}
                    {j.publishAt ? (j.overdue ? `hẹn ${dateTime(j.publishAt)} - đã qua, sẽ công khai ngay khi upload` : `hẹn ${dateTime(j.publishAt)}`) : { public: 'công khai', unlisted: 'không công khai', private: 'riêng tư' }[j.privacy]}
                    {j.autoUpload ? ' · tự upload' : ''}
                  </div>
                  {j.status === 'uploading' && j.live && (
                    <div className="progress">
                      <div className="progress-bar" style={{ width: pct(j.live.progress, 1) }} />
                      <span>
                        {j.live.phase} · {pct(j.live.progress, 1)} · {bytes(j.live.bytesSent)}/{bytes(j.live.total)}
                        {j.live.speed ? ` · ${(j.live.speed / 1024 / 1024).toFixed(1)} MB/s` : ''}
                      </span>
                    </div>
                  )}
                  <QcRow j={j} run={runQc} />
                  {j.hiddenReason && <div className="muted small">Đang ẩn: {j.hiddenReason}</div>}
                  {j.status === 'waiting' && (
                    <div className="muted small">Thư mục chưa có file video thành phẩm. Dựng xong (file .mp4 nằm cạnh upload.json) rồi bấm Quét lại là sẵn sàng upload.</div>
                  )}
                  {j.problems.length > 0 && <div className="err small">{j.problems.join(' · ')}</div>}
                  {j.warnings.length > 0 && open !== j.id && <div className="warn-text small">{j.warnings.filter((w) => w.startsWith('Không có "')).join(' · ')}</div>}
                  {j.error && <div className="err small">Lỗi: {j.error}{j.resumable ? ' (upload lại sẽ chạy tiếp từ chỗ dừng)' : ''}</div>}
                  {ytBad(j) && (
                    <div className="err small">
                      🔴 YouTube báo: {j.ytCheck.reason}
                      {j.ytCheck.at ? <span className="muted"> · kiểm tra {dateTime(j.ytCheck.at)}</span> : null}
                    </div>
                  )}
                  {j.ytCheck && j.ytCheck.state === 'processing' && <div className="muted small">YouTube đang xử lý video…</div>}
                  {j.match && ['on-channel', 'maybe'].includes(j.status) && (
                    <div className={`match small ${j.status === 'maybe' ? 'maybe' : 'ok'}`}>
                      {j.status === 'maybe' ? 'Có thể đã đăng là' : '✓ Đã có trên kênh:'} “
                      <a href={`https://studio.youtube.com/video/${j.match.videoId}/edit`} target="_blank" rel="noreferrer">
                        {j.match.title}
                      </a>
                      ”{j.match.score ? <span className="muted"> (giống {j.match.score}%)</span> : <span className="muted"> (theo tab Studio)</span>}
                      <button className="btn small" onClick={() => api.markDone(j.id, j.match.videoId).then(load)}>
                        {j.status === 'maybe' ? 'Đúng, đã đăng' : 'Đánh dấu xong'}
                      </button>
                      <button className="btn ghost small" onClick={() => api.rejectMatch(j.id, j.match.videoId).then(() => api.scan()).then(load)}>
                        Không phải
                      </button>
                    </div>
                  )}
                  {(j.short || j.related) && !['on-channel', 'maybe'].includes(j.status) && <RelatedRow j={j} reload={load} />}
                  {(j.result || (j.match && j.status === 'on-channel')) && j.pinnedComment && <CommentRow j={j} reload={load} />}
                  {(j.result || (j.match && j.status === 'on-channel')) && (j.captions.length > 0 || j.localizations) && (
                    <>
                      <ExtrasRow j={j} reload={load} setErr={setErr} />
                      <ThumbRow j={j} reload={load} setErr={setErr} />
                      <CaptionsTopRow j={j} reload={load} setErr={setErr} />
                    </>
                  )}
                  {j.result && (
                    <div className="small">
                      <a href={j.result.url} target="_blank" rel="noreferrer">
                        {j.result.url}
                      </a>{' '}
                      ·{' '}
                      <a href={j.result.studio} target="_blank" rel="noreferrer">
                        Studio ↗
                      </a>{' '}
                      · {dateTime(j.result.uploadedAt || j.result.markedAt)}{j.result.markedAt ? ' (đánh dấu tay)' : ''}
                      {j.result.warnings && j.result.warnings.map((w) => <div key={w} className="warn-text">{w}</div>)}
                    </div>
                  )}
                </div>
                <div className="job-actions">
                  <StatusBadge status={j.status} />
                  {j.overdue && ['ready', 'error', 'maybe', 'invalid'].includes(j.status) && <span className="badge st-error">Trễ giờ hẹn</span>}
                  {['ready', 'error', 'maybe'].includes(j.status) && (
                    <button
                      className={`btn small ${j.qc && j.qc.state === 'loi' ? 'ghost' : ''}`}
                      title={j.overdue ? 'Giờ hẹn đã qua: upload và công khai ngay, bỏ giờ hẹn' : undefined}
                      onClick={() => {
                        if (j.overdue && !window.confirm(`Giờ hẹn ${dateTime(j.publishAt)} đã qua.\nUpload và CÔNG KHAI NGAY "${j.title}"?`)) return;
                        start([j.id], !!j.qc && j.qc.state === 'loi');
                      }}
                    >
                      {j.qc && j.qc.state === 'loi' ? 'Vẫn upload' : j.overdue ? 'Upload ngay' : 'Upload'}
                    </button>
                  )}
                  {['queued', 'uploading'].includes(j.status) && (
                    <button className="btn ghost small" onClick={() => api.cancelUpload(j.id).then(load)}>
                      Huỷ
                    </button>
                  )}
                  {['done', 'on-channel'].includes(j.status) && (
                    <button
                      className={`btn small ${ytBad(j) ? '' : 'ghost'}`}
                      title="Tạo video mới từ file này (dùng khi video cũ hỏng, bị xoá hoặc sai nội dung)"
                      onClick={() => reuploadJob(j)}
                    >
                      Upload lại
                    </button>
                  )}
                  <button className="btn ghost small" onClick={() => api.openFolder(j.id)} title={j.folder}>
                    Mở thư mục
                  </button>
                </div>
              </div>
              {open === j.id && (
                <div className="job-detail small">
                  <div className="row copy-row">
                    <span className="muted">Đăng tay trong YouTube Studio? Sao chép:</span>
                    <CopyBtn label="Tiêu đề" text={j.title} />
                    <CopyBtn label="Mô tả" text={j.description} />
                    <CopyBtn label="Tag" text={j.tags.join(', ')} />
                    {j.publishAt && <CopyBtn label={`Giờ hẹn ${dateTime(j.publishAt)}`} text={dateTime(j.publishAt)} />}
                  </div>
                  <div>
                    <b>File:</b> {j.videoPath}
                  </div>
                  <div>
                    <b>Tag:</b> {j.tags.join(', ') || '–'}
                  </div>
                  <div>
                    <b>Playlist:</b> {j.playlist || '–'} · <b>Danh mục:</b> {j.categoryId} · <b>Ngôn ngữ:</b> {j.language || '–'} · <b>Cho trẻ em:</b>{' '}
                    {j.madeForKids ? 'có' : 'không'} · <b>Nội dung AI:</b> {j.syntheticMedia === null ? 'không khai báo' : j.syntheticMedia ? 'có' : 'không'}
                  </div>
                  {j.captions.length > 0 && (
                    <div>
                      <b>Phụ đề:</b> {j.captions.map((c) => `${c.language} (${c.file})`).join(', ')}
                    </div>
                  )}
                  {(j.playlistName || j.playlist) && (
                    <div>
                      <b>Playlist:</b> {j.playlistName || j.playlist}
                    </div>
                  )}
                  {j.pinnedComment && (
                    <div>
                      <b>Bình luận ghim (tự đăng tay):</b> {j.pinnedComment}
                    </div>
                  )}
                  {j.warnings.length > 0 && <div className="warn-text">{j.warnings.join(' · ')}</div>}
                  <pre className="desc">{j.description || '(không có mô tả)'}</pre>
                </div>
              )}
            </div>
                ))}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
