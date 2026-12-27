import { useEffect, useState } from 'react';
import { bytes, dateTime } from '../format';
import { Banner } from '../components/ui';

async function call(method, url, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Lỗi HTTP ${res.status}`);
  return json;
}

function MatchInfo({ e, s, save }) {
  const m = e.match;
  const link = m && m.videoId ? `https://studio.youtube.com/video/${m.videoId}/edit` : null;
  const how = { auto: 'tự khớp theo tiêu đề', manual: 'bạn đã đánh dấu', tool: 'upload bằng tool' };
  if (e.state === 'uploaded' || e.state === 'on-channel') {
    return (
      <div className="match ok small">
        ✓ Đã lên kênh{m && m.title ? <> là “{link ? <a href={link} target="_blank" rel="noreferrer">{m.title}</a> : m.title}”</> : ''}
        {m && (
          <span className="muted">
            {' '}
            ({how[m.how] || ''}
            {m.score ? `, giống ${m.score}%` : ''}
            {m.privacy && m.privacy !== 'public' ? `, ${m.privacy === 'private' ? 'riêng tư' : 'không công khai'}` : ''})
          </span>
        )}
        {m && m.how === 'auto' && (
          <button className="link-btn small muted" onClick={() => save({ rejectMatch: { ep: e.relName, videoId: m.videoId } })}>
            Không phải video này
          </button>
        )}
        {m && m.how === 'manual' && (
          <button className="link-btn small muted" onClick={() => save({ unmarkPosted: e.relName })}>
            Bỏ đánh dấu
          </button>
        )}
      </div>
    );
  }
  if (e.state === 'maybe') {
    return (
      <div className="match maybe small">
        Có thể là video “{link ? <a href={link} target="_blank" rel="noreferrer">{m.title}</a> : m.title}” trên kênh (giống {m.score}%).{' '}
        <button className="btn small" onClick={() => save({ markPosted: { ep: e.relName, videoId: m.videoId } })}>
          Đúng, đã đăng
        </button>{' '}
        <button className="btn ghost small" onClick={() => save({ rejectMatch: { ep: e.relName, videoId: m.videoId } })}>
          Không phải
        </button>
      </div>
    );
  }
  if (!e.video || !['new', 'invalid', 'has-json'].includes(e.state)) return null;
  // chưa khớp: cho chọn tay video trên kênh
  return (
    <div className="match small">
      <span className="muted">Đã đăng tay rồi? </span>
      <select
        value=""
        onChange={(ev) => {
          if (!ev.target.value) return;
          save({ markPosted: { ep: e.relName, videoId: ev.target.value === '__none' ? null : ev.target.value } });
        }}
      >
        <option value="">Chọn video tương ứng trên kênh…</option>
        {(s.unmatchedVideos || []).map((v) => (
          <option key={v.id} value={v.id}>
            {v.title.slice(0, 90)}
            {v.privacy && v.privacy !== 'public' ? ' (riêng tư)' : ''}
          </option>
        ))}
        <option value="__none">— Đã đăng nhưng không có trong danh sách —</option>
      </select>
    </div>
  );
}

const STATE = {
  new: ['Chưa có upload.json', 'st-ready'],
  invalid: ['Cần sửa', 'st-invalid'],
  'has-json': ['Đã có upload.json', 'st-queued'],
  'on-channel': ['Đã có trên kênh', 'st-done'],
  maybe: ['Có thể đã đăng?', 'st-queued'],
  uploaded: ['Đã upload', 'st-done'],
  'no-video': ['Chưa dựng xong', '']
};

export default function Studios({ channels }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState({});
  const [selected, setSelected] = useState(new Set());
  const [titles, setTitles] = useState({});
  const [overwrite, setOverwrite] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [showHiddenEps, setShowHiddenEps] = useState(false);

  async function scan() {
    setBusy(true);
    setErr('');
    try {
      setData(await call('POST', '/api/studios/scan'));
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    call('GET', '/api/studios').then((d) => (d.at ? setData(d) : scan())).catch((e) => setErr(e.message));
  }, []);

  async function saveProfile(id, patch) {
    try {
      await call('POST', `/api/studios/${id}`, patch);
      await scan();
    } catch (e) {
      setErr(e.message);
    }
  }

  async function generate() {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const ids = [...selected];
      const r = await call('POST', '/api/studios/generate', { ids, overwrite, titles });
      const ok = r.results.filter((x) => x.ok).length;
      const bad = r.results.filter((x) => !x.ok);
      setMsg(`Đã tạo ${ok} file upload.json. Vào tab Upload để kiểm tra và upload.`);
      if (bad.length) setErr(bad.map((b) => `${b.id.split(':')[1]}: ${b.error}`).join(' · '));
      setData(r.scan);
      setSelected(new Set());
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  function toggle(id) {
    const n = new Set(selected);
    n.has(id) ? n.delete(id) : n.add(id);
    setSelected(n);
  }

  const selectable = (e) => (e.state === 'new' || (e.state === 'invalid' && titles[e.id]) || (overwrite && e.state === 'has-json')) && e.video;

  if (!data) return <div className="page">{err ? <Banner kind="error">{err}</Banner> : 'Đang đọc các thư mục studio…'}</div>;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Studio → upload.json</h1>
          <div className="muted">
            Đọc gói đăng (PACKAGE / TIEU-DE / UPLOAD-YOUTUBE…) của từng studio trong D:\Youtube, lấy tiêu đề nên dùng, mô tả, tag, thumbnail, phụ đề rồi tạo upload.json
            cạnh video. Lần quét cuối: {data.at ? dateTime(data.at) : '–'}
          </div>
        </div>
        <div className="right row">
          <label className="small row nowrap">
            <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} /> Ghi đè upload.json cũ
          </label>
          <button className="btn ghost" onClick={scan} disabled={busy}>
            {busy ? 'Đang quét…' : 'Quét lại'}
          </button>
          <button className="btn" onClick={generate} disabled={busy || !selected.size}>
            Tạo upload.json ({selected.size})
          </button>
        </div>
      </div>
      {err && <Banner kind="error">{err}</Banner>}
      {msg && (
        <Banner kind="ok">
          {msg} <a href="#/uploads">Mở tab Upload →</a>
        </Banner>
      )}
      <Banner>
        Tập nào có tiêu đề trùng một video đã có trên kênh sẽ được đánh dấu <b>Đã có trên kênh</b> và không tạo upload.json, để tránh đăng trùng. Muốn kiểm tra được
        việc này thì studio phải gắn với một kênh đã kết nối.
      </Banner>
      <div className="row" style={{ marginBottom: 12, gap: 20 }}>
        <label className="small row">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Hiện cả tập đã có trên kênh / chưa dựng xong
        </label>
        <label className="small row">
          <input type="checkbox" checked={showHiddenEps} onChange={(e) => setShowHiddenEps(e.target.checked)} /> Hiện tập đã ẩn
        </label>
      </div>

      {data.studios.filter((s) => !s.hidden).map((s) => {
        const visible = s.episodes.filter((e) => !e.hidden);
        const hiddenCount = s.episodes.length - visible.length;
        const counts = visible.reduce((m, e) => ({ ...m, [e.state]: (m[e.state] || 0) + 1 }), {});
        const eps = s.episodes.filter((e) => (showHiddenEps || !e.hidden) && (showDone || e.hidden || !['on-channel', 'uploaded', 'no-video'].includes(e.state)));
        const posted = (counts['on-channel'] || 0) + (counts.uploaded || 0);
        const isOpen = open[s.id] ?? ((counts.new || 0) > 0 || (counts.maybe || 0) > 0);
        const ready = visible.filter((e) => e.state === 'new');
        return (
          <div key={s.id} className="card">
            <div className="studio-head">
              <button className="link-btn" onClick={() => setOpen({ ...open, [s.id]: !isOpen })}>
                {isOpen ? '▾' : '▸'} <b>{s.name}</b>
              </button>
              <span className="muted small">{s.root}</span>
              <span className="small">
                {counts.maybe ? <span className="badge st-queued">{counts.maybe} cần xác nhận</span> : null}{' '}
                {counts.new ? <span className="badge st-ready">{counts.new} mới</span> : null} {counts['has-json'] ? <span className="badge st-queued">{counts['has-json']} có json</span> : null}{' '}
                {counts.invalid ? <span className="badge st-invalid">{counts.invalid} cần sửa</span> : null}{' '}
                {posted ? <span className="badge st-done">{posted} đã lên kênh</span> : null}{' '}
                {counts['no-video'] ? <span className="badge">{counts['no-video']} chưa dựng</span> : null}{' '}
                {hiddenCount ? <span className="badge">{hiddenCount} tập ẩn</span> : null}
              </span>
              <div className="studio-cfg">
                <label className="small">
                  Kênh
                  <select value={s.channel} onChange={(e) => saveProfile(s.id, { channel: e.target.value })}>
                    {!channels.some((c) => (c.alias || c.id) === s.channel) && <option value={s.channel}>{s.channel} (chưa kết nối)</option>}
                    {channels.map((c) => (
                      <option key={c.id} value={c.alias || c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="small">
                  Chế độ
                  <select value={s.privacy} onChange={(e) => saveProfile(s.id, { privacy: e.target.value })}>
                    <option value="private">Riêng tư</option>
                    <option value="unlisted">Không công khai</option>
                    <option value="public">Công khai</option>
                  </select>
                </label>
                <label className="small row">
                  <input type="checkbox" checked={!!s.captions} onChange={(e) => saveProfile(s.id, { captions: e.target.checked })} /> Phụ đề (.srt)
                </label>
                {s.captions && (
                  <label className="small row" title="Phụ đề CC hiện ở phía trên video để không che phụ đề cứng (tool đổi .srt sang .vtt có vị trí khi upload)">
                    <input type="checkbox" checked={!!s.captionsTop} onChange={(e) => saveProfile(s.id, { captionsTop: e.target.checked })} /> CC lên trên
                  </label>
                )}
                <button className="btn ghost small" title="Ẩn cả studio này khỏi danh sách (không xoá gì trên ổ đĩa)" onClick={() => saveProfile(s.id, { enabled: false })}>
                  Ẩn studio
                </button>
              </div>
            </div>
            {!s.channelId && (
              <div className="warn-text small">
                Chưa gắn kênh đã kết nối: đặt alias <code>{s.channel}</code> cho kênh trong Cài đặt, hoặc chọn kênh ở trên. Chưa gắn kênh thì chưa kiểm tra được trùng.
              </div>
            )}
            {s.channelError && <div className="err small">Không đọc được danh sách video của kênh: {s.channelError}</div>}
            {s.channelVideoCount !== null && s.channelVideoCount !== undefined && (
              <div className="muted small">
                Kênh {s.channelTitle} có {s.channelVideoCount} video (kể cả riêng tư / hẹn giờ) · {posted} tập đã ghép với video trên kênh
                {s.unmatchedVideos && s.unmatchedVideos.length ? ` · ${s.unmatchedVideos.length} video trên kênh không thuộc tập nào trong thư mục` : ''}
              </div>
            )}
            {isOpen && (
              <div className="eps">
                {ready.length > 0 && (
                  <button className="chip" onClick={() => setSelected(new Set([...selected, ...ready.map((e) => e.id)]))}>
                    Chọn {ready.length} tập mới
                  </button>
                )}
                {!eps.length && <div className="muted small">Không có tập nào cần tạo.</div>}
                {eps.map((e) => {
                  const [label, cls] = STATE[e.state] || [e.state, ''];
                  const title = titles[e.id] ?? e.title ?? '';
                  return (
                    <div key={e.id} className={`ep ${e.state} ${e.hidden ? 'is-hidden' : ''}`}>
                      <input type="checkbox" disabled={!selectable(e)} checked={selected.has(e.id)} onChange={() => toggle(e.id)} aria-label="Chọn" />
                      <div className="ep-thumb">{e.thumbnail ? <img src={`/api/studios/thumb?path=${encodeURIComponent(e.thumbnail)}`} alt="" loading="lazy" /> : <span>–</span>}</div>
                      <div className="ep-main">
                        <div className="row">
                          <b className="small">{e.name}</b> <span className={`badge ${cls}`}>{label}</span>
                          {e.hidden && <span className="badge">Đã ẩn</span>}
                          <button
                            className="link-btn small muted"
                            title={e.hidden ? 'Hiện lại tập này' : 'Ẩn tập này khỏi danh sách (không xoá file)'}
                            onClick={() => saveProfile(s.id, e.hidden ? { showEpisode: e.relName } : { hideEpisode: e.relName })}
                          >
                            {e.hidden ? 'Hiện lại' : 'Ẩn tập'}
                          </button>
                          {e.youtube && (
                            <a className="small" href={e.youtube} target="_blank" rel="noreferrer">
                              {e.youtube}
                            </a>
                          )}
                        </div>
                        {e.video && (
                          <>
                            <div className="row">
                              <input
                                className={`title-input ${title.length > 100 ? 'bad' : ''}`}
                                list={`opts-${e.id}`}
                                value={title}
                                placeholder="Nhập tiêu đề"
                                onChange={(ev) => setTitles({ ...titles, [e.id]: ev.target.value })}
                              />
                              <span className={`small ${title.length > 100 ? 'err' : 'muted'}`}>{title.length}/100</span>
                              <datalist id={`opts-${e.id}`}>
                                {(e.titleOptions || []).map((t) => (
                                  <option key={t} value={t} />
                                ))}
                              </datalist>
                            </div>
                            <div className="muted small">
                              {e.video.split(/[\\/]/).pop()} · {bytes(e.videoSize)} · mô tả {(e.description || '').length} ký tự · {e.tags.length} tag
                              {e.captions.length ? ` · phụ đề ${e.captions.map((c) => c.language).join(', ')}` : ''}
                              {e.playlistName ? ` · playlist “${e.playlistName}”` : ''}
                              {e.publishAt ? ` · hẹn ${e.publishAt}` : ''}
                            </div>
                          </>
                        )}
                        <MatchInfo e={e} s={s} save={(patch) => saveProfile(s.id, patch)} />
                        {[...(e.problems || []), ...(e.notes || [])].length > 0 && !['on-channel', 'uploaded', 'maybe'].includes(e.state) && (
                          <div className={`small ${e.problems.length ? 'err' : 'warn-text'}`}>{[...e.problems, ...e.notes].join(' · ')}</div>
                        )}
                        {e.description && (
                          <details className="small">
                            <summary>Xem mô tả & tag</summary>
                            <pre className="desc">{e.description}</pre>
                            <div className="muted">Tag: {e.tags.join(', ') || '–'}</div>
                          </details>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}

      {data.studios.some((s) => s.hidden) && (
        <div className="card">
          <h2>Studio đã ẩn</h2>
          <p className="muted small">Không quét các studio này. Thư mục trên ổ đĩa vẫn giữ nguyên.</p>
          <div className="hidden-studios">
            {data.studios
              .filter((s) => s.hidden)
              .map((s) => (
                <div key={s.id} className="row">
                  <span>{s.name}</span>
                  <span className="muted small">{s.root}</span>
                  <button className="btn ghost small" onClick={() => saveProfile(s.id, { enabled: true })}>
                    Hiện lại
                  </button>
                </div>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}
