import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { ago } from '../format';
import { Banner } from '../components/ui';

const PF = {
  facebook: { label: 'Facebook', icon: 'f', color: '#1877f2' },
  instagram: { label: 'Instagram', icon: '◎', color: '#d62976' },
  tiktok: { label: 'TikTok', icon: '♪', color: '#111' },
  bluesky: { label: 'Bluesky', icon: '🦋', color: '#1185fe' },
  threads: { label: 'Threads', icon: '@', color: '#000' }
};
// Bluesky / Threads tạm ẩn (code vẫn giữ) - bật lại: đổi SHOW_EXTRA thành true
const SHOW_EXTRA = false;
const PFS = ['facebook', 'instagram', 'tiktok', ...(SHOW_EXTRA ? ['bluesky', 'threads'] : [])];

const POST_ST = {
  scheduled: ['Đã hẹn', 'st-queued'],
  posting: ['Đang đăng', 'st-uploading'],
  done: ['Đã đăng', 'st-done'],
  'native-scheduled': ['Đã hẹn trên Facebook', 'st-done'],
  error: ['Lỗi', 'st-error'],
  cancelled: ['Đã huỷ', '']
};

function fmtDur(sec) {
  if (sec == null) return '?';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

function fmtTime(iso) {
  if (!iso) return 'Ngay';
  const d = new Date(iso);
  return d.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
}

function localInput(iso) {
  const d = iso ? new Date(iso) : new Date(Date.now() + 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function PfDot({ pf, on = true }) {
  return (
    <span className="pf-dot" style={{ background: on ? PF[pf].color : '#c9c9c9' }} title={PF[pf].label}>
      {PF[pf].icon}
    </span>
  );
}

// ---------- Cài đặt + kết nối ----------
function Setup({ cfg, channels, reload }) {
  const [appId, setAppId] = useState(cfg.meta.appId);
  const [appSecret, setAppSecret] = useState('');
  const [configId, setConfigId] = useState(cfg.meta.configId || '');
  const [ttKey, setTtKey] = useState('');
  const [ttSecret, setTtSecret] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [thId, setThId] = useState('');
  const [thSecret, setThSecret] = useState('');
  const [thUrl, setThUrl] = useState('');
  const [thStarted, setThStarted] = useState(false);
  const [bsHandle, setBsHandle] = useState('');
  const [bsPass, setBsPass] = useState('');
  const [bsBusy, setBsBusy] = useState(false);
  const [open, setOpen] = useState(!cfg.meta.connected && !cfg.tiktok.accounts.length);

  async function saveKeys() {
    setErr('');
    setMsg('');
    try {
      await api.socialConfig({ meta: { appId, appSecret, configId }, tiktok: { clientKey: ttKey, clientSecret: ttSecret } });
      setAppSecret('');
      setTtKey('');
      setTtSecret('');
      setMsg('Đã lưu.');
      reload();
    } catch (e) {
      setErr(e.message);
    }
  }
  async function setMode(patch) {
    await api.socialConfig({ tiktok: patch });
    reload();
  }
  async function link(channelId, pf, value) {
    try {
      await api.socialLink({ channelId, [pf]: value });
      reload();
    } catch (e) {
      setErr(e.message);
    }
  }
  async function threadsKeys() {
    setErr('');
    try {
      await api.socialConfig({ threads: { appId: thId, appSecret: thSecret } });
      setThSecret('');
      setMsg('Đã lưu khoá Threads.');
      reload();
    } catch (e) {
      setErr(e.message);
    }
  }
  async function threadsFinish() {
    setErr('');
    setMsg('');
    try {
      const r = await api.threadsFinish(thUrl);
      setThUrl('');
      setThStarted(false);
      setMsg(`Đã kết nối Threads @${r.username}.`);
      reload();
    } catch (e) {
      setErr(e.message);
    }
  }
  async function bskyConnect() {
    setErr('');
    setMsg('');
    setBsBusy(true);
    try {
      const r = await api.blueskyConnect({ handle: bsHandle, appPassword: bsPass });
      setBsPass('');
      setBsHandle('');
      setMsg(`Đã kết nối Bluesky @${r.handle}.`);
      reload();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBsBusy(false);
    }
  }
  async function disconnect(platform) {
    if (!window.confirm('Ngắt kết nối? Token đã lưu sẽ bị xoá (App ID / key vẫn giữ).')) return;
    await api.socialDisconnect(platform);
    reload();
  }

  const pages = cfg.meta.pages || [];
  const igs = pages.filter((p) => p.ig);
  const tts = cfg.tiktok.accounts || [];
  const bsks = (cfg.bluesky && cfg.bluesky.accounts) || [];
  const thr = cfg.threads || { accounts: [] };
  const ths = thr.accounts || [];

  return (
    <>
      <div className="card">
        <div className="card-head">
          <h2>Tài khoản</h2>
          <button className="btn ghost small" onClick={() => setOpen(!open)}>
            {open ? 'Ẩn cài đặt khoá' : 'Cài đặt khoá API'}
          </button>
        </div>
        <div className="social-acc">
          <div>
            <div className="row">
              <PfDot pf="facebook" on={cfg.meta.connected} />
              <PfDot pf="instagram" on={igs.length > 0} />
              <b>Facebook + Instagram</b>
            </div>
            {cfg.meta.connected ? (
              <div className="small muted">
                {cfg.meta.userName} · {pages.length} Page · {igs.length} Instagram
                {cfg.meta.userExpiresAt ? ` · token đăng nhập hết hạn ${fmtTime(cfg.meta.userExpiresAt)} (token Page không hết hạn)` : ''}
              </div>
            ) : (
              <div className="small muted">Chưa kết nối</div>
            )}
            <div className="row" style={{ marginTop: 6 }}>
              <a className="btn small" href="/social/meta/start">
                {cfg.meta.connected ? 'Kết nối lại' : 'Kết nối Facebook / Instagram'}
              </a>
              {cfg.meta.connected && (
                <button className="btn ghost small" onClick={() => disconnect('meta')}>
                  Ngắt
                </button>
              )}
            </div>
          </div>
          <div>
            <div className="row">
              <PfDot pf="tiktok" on={tts.length > 0} />
              <b>TikTok</b>
            </div>
            <div className="small muted">{tts.length ? tts.map((a) => a.name).join(', ') : 'Chưa kết nối'}</div>
            <div className="row" style={{ marginTop: 6 }}>
              <a className="btn small" href="/social/tiktok/start">
                {tts.length ? '+ Thêm / kết nối lại' : 'Kết nối TikTok'}
              </a>
              {tts.length > 0 && (
                <button className="btn ghost small" onClick={() => disconnect('tiktok')}>
                  Ngắt
                </button>
              )}
            </div>
            <div className="small" style={{ marginTop: 6 }}>
              Cách đăng TikTok:{' '}
              <span className="seg">
                <button className={cfg.tiktok.mode === 'inbox' ? 'on' : ''} onClick={() => setMode({ mode: 'inbox' })}>
                  Vào hộp thư (bạn bấm Đăng trong app)
                </button>
                <button className={cfg.tiktok.mode === 'direct' ? 'on' : ''} onClick={() => setMode({ mode: 'direct' })}>
                  Đăng thẳng
                </button>
              </span>
              {cfg.tiktok.mode === 'direct' && (
                <label className="small" style={{ marginLeft: 8 }}>
                  <input type="checkbox" checked={cfg.tiktok.audited} onChange={(e) => setMode({ audited: e.target.checked })} /> App đã qua kiểm duyệt (đăng công khai)
                </label>
              )}
            </div>
            {cfg.tiktok.mode === 'direct' && !cfg.tiktok.audited && (
              <div className="warn-text small">App TikTok chưa được duyệt thì bài đăng thẳng luôn ở chế độ riêng tư (chỉ mình bạn xem) và không tự công khai sau khi duyệt.</div>
            )}
          </div>
        </div>
        {SHOW_EXTRA && (
          <>
        <div style={{ marginTop: 14 }}>
          <div className="row">
            <PfDot pf="threads" on={ths.length > 0} />
            <b>Threads</b>
            <span className="small muted">{ths.length ? ths.map((a) => '@' + a.username).join(', ') : 'Chưa kết nối'}</span>
            {ths.map((a) => (
              <button
                key={a.userId}
                className="btn ghost small"
                onClick={async () => {
                  if (!window.confirm(`Ngắt @${a.username}?`)) return;
                  await api.threadsRemove(a.userId);
                  reload();
                }}
              >
                Ngắt @{a.username}
              </button>
            ))}
          </div>
          {(!thr.appId || !thr.hasSecret) && (
            <div className="row small" style={{ marginTop: 6, flexWrap: 'wrap', gap: 6 }}>
              <input placeholder="Threads App ID" value={thId} onChange={(e) => setThId(e.target.value)} style={{ width: 200 }} />
              <input type="password" placeholder="Threads App secret" value={thSecret} onChange={(e) => setThSecret(e.target.value)} style={{ width: 220 }} />
              <button className="btn small" disabled={!thId || !thSecret} onClick={threadsKeys}>
                Lưu khoá Threads
              </button>
            </div>
          )}
          {thr.appId && thr.hasSecret && (
            <div className="small" style={{ marginTop: 6 }}>
              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                <span>1.</span>
                <a className="btn small" href="/social/threads/start" target="_blank" rel="noreferrer" onClick={() => setThStarted(true)}>
                  {ths.length ? '+ Thêm / kết nối lại Threads' : 'Mở trang đăng nhập Threads'}
                </a>
                <span className="muted">→ đăng nhập, bấm Cho phép. Trình duyệt sẽ báo "không kết nối được localhost" - bình thường.</span>
              </div>
              {(thStarted || thUrl) && (
                <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                  <span>2.</span>
                  <input placeholder="Dán địa chỉ trên thanh địa chỉ: https://localhost/threads-callback?code=..." value={thUrl} onChange={(e) => setThUrl(e.target.value)} style={{ width: 480 }} />
                  <button className="btn small" disabled={!thUrl} onClick={threadsFinish}>
                    Hoàn tất
                  </button>
                </div>
              )}
            </div>
          )}
          <div className="small muted" style={{ marginTop: 4 }}>
            Đăng bài chữ + link YouTube (Threads tự hiện khung xem trước có thumbnail) khi video YouTube đã công khai. Cần app riêng ở developers.facebook.com với use case <b>Access the Threads API</b>, Redirect Callback URL:{' '}
            <code>{thr.redirect}</code>.
          </div>
        </div>
        <div style={{ marginTop: 14 }}>
          <div className="row">
            <PfDot pf="bluesky" on={bsks.length > 0} />
            <b>Bluesky</b>
            <span className="small muted">{bsks.length ? bsks.map((a) => '@' + a.handle).join(', ') : 'Chưa kết nối'}</span>
            {bsks.map((a) => (
              <button
                key={a.did}
                className="btn ghost small"
                onClick={async () => {
                  if (!window.confirm(`Ngắt @${a.handle}?`)) return;
                  await api.blueskyRemove(a.did);
                  reload();
                }}
              >
                Ngắt @{a.handle}
              </button>
            ))}
          </div>
          <div className="row small" style={{ marginTop: 6, flexWrap: 'wrap', gap: 6 }}>
            <input placeholder="handle, vd learnjapanese.bsky.social" value={bsHandle} onChange={(e) => setBsHandle(e.target.value)} style={{ width: 260 }} />
            <input type="password" placeholder="App password xxxx-xxxx-xxxx-xxxx" value={bsPass} onChange={(e) => setBsPass(e.target.value)} style={{ width: 240 }} />
            <button className="btn small" disabled={bsBusy || !bsHandle || !bsPass} onClick={bskyConnect}>
              {bsBusy ? 'Đang kết nối…' : bsks.length ? '+ Thêm tài khoản' : 'Kết nối Bluesky'}
            </button>
          </div>
          <div className="small muted" style={{ marginTop: 4 }}>
            Dùng <b>App password</b> (Bluesky → Settings → Privacy and security → App passwords → Add), không dùng mật khẩu chính. Video tối đa 10 phút / 300 MB, kèm phụ đề các thứ tiếng của tập.
          </div>
        </div>
          </>
        )}
        {open && (
          <div className="social-keys">
            <p className="small muted">
              Khoá lấy từ app bạn tạo ở developers.facebook.com và developers.tiktok.com. Thêm đúng các địa chỉ chuyển hướng dưới đây vào app (Facebook Login → Valid OAuth Redirect URIs; TikTok Login Kit → Redirect URI):
            </p>
            <div className="small">
              <code>{cfg.redirect.meta}</code>
              <br />
              <code>{cfg.redirect.tiktok}</code>
            </div>
            <div className="grid-keys">
              <label>
                Meta App ID
                <input value={appId} onChange={(e) => setAppId(e.target.value)} placeholder="1234567890" />
              </label>
              <label>
                Meta App Secret {cfg.meta.hasSecret && <span className="muted small">(đã lưu - để trống nếu giữ nguyên)</span>}
                <input type="password" value={appSecret} onChange={(e) => setAppSecret(e.target.value)} />
              </label>
              <label>
                Meta Configuration ID <span className="muted small">(không bắt buộc - chỉ điền nếu Kết nối báo lỗi quyền)</span>
                <input value={configId} onChange={(e) => setConfigId(e.target.value)} placeholder="Facebook Login for Business → Configurations" />
              </label>
              <span />
              <label>
                TikTok Client key {cfg.tiktok.hasKey && <span className="muted small">(đã lưu {cfg.tiktok.clientKey})</span>}
                <input value={ttKey} onChange={(e) => setTtKey(e.target.value)} />
              </label>
              <label>
                TikTok Client secret {cfg.tiktok.hasSecret && <span className="muted small">(đã lưu)</span>}
                <input type="password" value={ttSecret} onChange={(e) => setTtSecret(e.target.value)} />
              </label>
            </div>
            <button className="btn small" onClick={saveKeys}>
              Lưu khoá
            </button>
            {msg && <span className="small muted"> {msg}</span>}
          </div>
        )}
        {err && <Banner kind="error">{err}</Banner>}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Kênh YouTube → tài khoản đăng kèm</h2>
        </div>
        <div className="table-wrap">
          <table className="table small">
            <thead>
              <tr>
                <th>Kênh</th>
                <th>Facebook Page</th>
                <th>Instagram</th>
                {SHOW_EXTRA && <th>Bluesky</th>}
                {SHOW_EXTRA && <th>Threads</th>}
                <th>TikTok</th>
              </tr>
            </thead>
            <tbody>
              {channels.map((ch) => {
                const l = cfg.links[ch.id] || {};
                return (
                  <tr key={ch.id}>
                    <td>{ch.title}</td>
                    <td>
                      <select value={l.facebook || ''} onChange={(e) => link(ch.id, 'facebook', e.target.value)} disabled={!pages.length}>
                        <option value="">—</option>
                        {pages.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <select value={l.instagram || ''} onChange={(e) => link(ch.id, 'instagram', e.target.value)} disabled={!igs.length}>
                        <option value="">—</option>
                        {igs.map((p) => (
                          <option key={p.ig.id} value={p.ig.id}>
                            @{p.ig.username || p.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    {SHOW_EXTRA && (
                      <>
                    <td>
                      <select value={l.bluesky || ''} onChange={(e) => link(ch.id, 'bluesky', e.target.value)} disabled={!bsks.length}>
                        <option value="">—</option>
                        {bsks.map((a) => (
                          <option key={a.did} value={a.did}>
                            @{a.handle}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <select value={l.threads || ''} onChange={(e) => link(ch.id, 'threads', e.target.value)} disabled={!ths.length}>
                        <option value="">—</option>
                        {ths.map((a) => (
                          <option key={a.userId} value={a.userId}>
                            @{a.username}
                          </option>
                        ))}
                      </select>
                    </td>
                      </>
                    )}
                    <td>
                      <select value={l.tiktok || ''} onChange={(e) => link(ch.id, 'tiktok', e.target.value)} disabled={!tts.length}>
                        <option value="">—</option>
                        {tts.map((a) => (
                          <option key={a.openId} value={a.openId}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="small muted">Instagram chỉ hiện khi tài khoản đã chuyển sang Business/Creator và liên kết với một Facebook Page bạn quản lý.</p>
      </div>
    </>
  );
}

// ---------- Một tập: chọn nền tảng, sửa chữ, đăng ----------
function ItemEditor({ item, onDone, onClose }) {
  const avail = PFS.filter((pf) => item.targets[pf]);
  const already = new Set(item.posts.filter((p) => !['error', 'cancelled'].includes(p.status)).map((p) => p.platform));
  const ck = item.checks || {};
  const [fbKind, setFbKind] = useState(item.captions.fbKind);
  // kết quả kiểm tra độ dài / dung lượng theo nền tảng (Facebook đổi theo kiểu Reel / Video thường)
  const checkOf = (pf, kind = fbKind) => (pf === 'facebook' ? (kind === 'reel' ? ck.facebookReel : ck.facebookVideo) || ck.facebook : ck[pf]) || { problems: [], warnings: [] };
  const blocked = (pf) => checkOf(pf).problems.length > 0;
  const [sel, setSel] = useState(avail.filter((pf) => !already.has(pf) && !(checkOf(pf, item.captions.fbKind).problems.length > 0)));
  const [caps, setCaps] = useState({ facebook: item.captions.facebook, instagram: item.captions.instagram, tiktok: item.captions.tiktok, bluesky: item.captions.bluesky || '', threads: item.captions.threads || '', threadsTopic: item.captions.threadsTopic || '', fbTitle: item.captions.fbTitle });
  const [when, setWhen] = useState(item.publishAt && new Date(item.publishAt) > new Date() ? 'youtube' : 'now');
  const [at, setAt] = useState(localInput(item.publishAt));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function go() {
    setBusy(true);
    setErr('');
    try {
      const r = await api.socialPost({
        jobId: item.id,
        platforms: sel,
        captions: caps,
        fbKind,
        at: when === 'now' ? null : when === 'youtube' ? 'youtube' : new Date(at).toISOString()
      });
      if (r.skipped.length) setErr(r.skipped.join(' · '));
      if (r.made) onDone();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="social-editor">
      <div className="row" style={{ gap: 14, flexWrap: 'wrap' }}>
        {PFS.map((pf) => (
          <label key={pf} className={`small ${item.targets[pf] ? '' : 'muted'}`}>
            <input
              type="checkbox"
              disabled={!item.targets[pf] || already.has(pf) || blocked(pf)}
              checked={sel.includes(pf)}
              onChange={(e) => setSel(e.target.checked ? [...sel, pf] : sel.filter((x) => x !== pf))}
            />{' '}
            <PfDot pf={pf} on={!!item.targets[pf]} /> {item.targets[pf] ? item.targets[pf].name : `${PF[pf].label} (chưa gắn)`}
            {already.has(pf) && <span className="muted"> · đã có</span>}
          </label>
        ))}
      </div>
      {ck.instagram && ck.instagram.info && (
        <div className="muted small" style={{ marginTop: 4 }}>
          Video: {fmtDur(ck.instagram.info.duration)}
          {ck.instagram.info.width ? ` · ${ck.instagram.info.width}×${ck.instagram.info.height}${ck.instagram.info.height > ck.instagram.info.width ? ' (dọc)' : ' (ngang)'}` : ''} · {Math.round(ck.instagram.info.size / 1048576)} MB
        </div>
      )}
      {avail.map((pf) => {
        const c = checkOf(pf);
        if (!c.problems.length && !c.warnings.length) return null;
        return (
          <div key={pf} className="small" style={{ marginTop: 4 }}>
            <PfDot pf={pf} />{' '}
            {c.problems.map((m) => (
              <span key={m} className="err">
                ✗ {m}.{' '}
              </span>
            ))}
            {c.warnings.map((m) => (
              <span key={m} className="warn-text">
                ⚠ {m}.{' '}
              </span>
            ))}
          </div>
        );
      })}
      {!item.cleanVideo && (
        <div className="warn-text small" style={{ marginTop: 6 }}>
          Đang dùng file video của YouTube. Nếu clip có chữ "Subscribe"/logo YouTube, hãy xuất bản sạch rồi ghi <code>"social": {'{'} "video": "ten-file.mp4" {'}'}</code> trong upload.json.
        </div>
      )}
      {sel.includes('facebook') && (
        <div className="row small" style={{ marginTop: 8 }}>
          Facebook đăng dạng:{' '}
          <span className="seg">
            <button className={fbKind === 'reel' ? 'on' : ''} onClick={() => { setFbKind('reel'); if (checkOf('facebook', 'reel').problems.length) setErr('Video dài hơn 90 giây không đăng Reel được - để "Video thường".'); }}>
              Reel (dọc, ≤ 90 giây)
            </button>
            <button className={fbKind === 'video' ? 'on' : ''} onClick={() => setFbKind('video')}>
              Video thường
            </button>
          </span>
        </div>
      )}
      <div className="social-caps">
        {sel.map((pf) => (
          <label key={pf} className="small">
            <span>
              <PfDot pf={pf} /> Chữ cho {PF[pf].label} <span className="muted">({caps[pf].length} ký tự)</span>
              {pf === 'tiktok' && (
                <button type="button" className="link-btn small" onClick={() => navigator.clipboard && navigator.clipboard.writeText(caps.tiktok)}>
                  Chép
                </button>
              )}
            </span>
            {pf === 'facebook' && fbKind === 'video' && <input value={caps.fbTitle} onChange={(e) => setCaps({ ...caps, fbTitle: e.target.value })} placeholder="Tiêu đề video Facebook" />}
            {pf === 'threads' && (
              <span className="muted small">
                Link YouTube tự thêm cuối bài lúc đăng. Chủ đề:{' '}
                <input value={caps.threadsTopic} onChange={(e) => setCaps({ ...caps, threadsTopic: e.target.value })} placeholder="vd LearnChinese" style={{ width: 160 }} />
              </span>
            )}
            <textarea rows={pf === 'tiktok' ? 3 : 5} value={caps[pf]} onChange={(e) => setCaps({ ...caps, [pf]: e.target.value })} />
          </label>
        ))}
      </div>
      <div className="row small" style={{ gap: 12, flexWrap: 'wrap', marginTop: 8 }}>
        <label>
          <input type="radio" checked={when === 'now'} onChange={() => setWhen('now')} /> Đăng ngay
        </label>
        {item.publishAt && (
          <label>
            <input type="radio" checked={when === 'youtube'} onChange={() => setWhen('youtube')} /> Cùng giờ YouTube ({fmtTime(item.publishAt)})
          </label>
        )}
        <label>
          <input type="radio" checked={when === 'custom'} onChange={() => setWhen('custom')} /> Hẹn giờ{' '}
          <input type="datetime-local" value={at} onChange={(e) => { setAt(e.target.value); setWhen('custom'); }} />
        </label>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn" disabled={busy || !sel.length || sel.some(blocked)} onClick={go}>
          {busy ? 'Đang tạo…' : when === 'now' ? `Đăng lên ${sel.length} nền tảng` : `Hẹn đăng ${sel.length} nền tảng`}
        </button>
        <button className="btn ghost" onClick={onClose}>
          Đóng
        </button>
      </div>
      {err && <div className="err small">{err}</div>}
      {(when !== 'now' && sel.some((p) => p !== 'facebook')) && (
        <div className="muted small">Instagram / TikTok không cho hẹn giờ qua API nên tool đăng đúng giờ khi đang mở. Facebook hẹn thẳng trên Facebook (tắt máy vẫn đăng).</div>
      )}
    </div>
  );
}

export default function Social({ channels }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [openId, setOpenId] = useState(null);
  const [filter, setFilter] = useState('shorts');
  const [chFilter, setChFilter] = useState('');
  const [showPosted, setShowPosted] = useState(false);
  const [picked, setPicked] = useState([]);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await api.social());
      setErr('');
    } catch (e) {
      setErr(e.message);
    }
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [load]);

  // đã đăng xong = mọi nền tảng đang gắn với kênh đều có bài "Đã đăng" (hoặc Facebook đã hẹn sẵn)
  const isPosted = (i) => {
    const pfs = PFS.filter((pf) => i.targets[pf]);
    if (!pfs.length) return false;
    return pfs.every((pf) => {
      const p = i.posts.filter((x) => x.platform === pf && x.status !== 'cancelled').slice(-1)[0];
      return p && (p.status === 'done' || p.status === 'native-scheduled');
    });
  };
  const base = useMemo(() => {
    if (!data) return [];
    return data.items
      .filter((i) => (filter === 'shorts' ? i.short : filter === 'long' ? !i.short : true))
      .filter((i) => !chFilter || i.channelId === chFilter);
  }, [data, filter, chFilter]);
  const postedCount = base.filter(isPosted).length;
  // theo kênh → theo tập (S01E02…) → trong tập: video dài, rồi Short 1, 2, 3… → giờ YouTube
  const items = useMemo(
    () =>
      base
        .filter((i) => showPosted || !isPosted(i))
        .sort(
          (a, b) =>
            String(a.channelTitle || '').localeCompare(String(b.channelTitle || '')) ||
            (a.episode ? 0 : 1) - (b.episode ? 0 : 1) ||
            String(a.episode || '').localeCompare(String(b.episode || '')) ||
            (a.order || 0) - (b.order || 0) ||
            String(a.publishAt || '').localeCompare(String(b.publishAt || ''))
        ),
    [base, showPosted]
  );

  if (!data) return <div className="page">{err ? <Banner kind="error">{err}</Banner> : 'Đang tải…'}</div>;
  const cfg = data.config;
  const linkedChannels = new Set(Object.entries(cfg.links).filter(([, l]) => l.facebook || l.instagram || l.tiktok || (SHOW_EXTRA && (l.bluesky || l.threads))).map(([k]) => k));

  // 1 click: mọi tập đã chọn → mọi nền tảng đã gắn, cùng giờ YouTube (hoặc ngay nếu đã qua)
  async function oneClick() {
    setMsg('');
    try {
      const r = await api.socialPost({ jobIds: picked, platforms: PFS, at: 'youtube' });
      setMsg(`Đã tạo ${r.made} bài.${r.skipped.length ? ` Bỏ qua: ${[...new Set(r.skipped)].join(' · ')}` : ''}`);
      setPicked([]);
      load();
    } catch (e) {
      setMsg(e.message);
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>Đa nền tảng</h1>
        <span className="muted">Đăng Shorts / video lên Facebook, Instagram, TikTok từ chính các tập trong tab Upload</span>
      </div>
      <Setup cfg={cfg} channels={channels} reload={load} />

      <div className="card">
        <div className="card-head">
          <h2>Video để đăng</h2>
          <div className="row">
            <span className="seg">
              {[
                ['shorts', 'Shorts'],
                ['long', 'Video dài'],
                ['all', 'Tất cả']
              ].map(([k, l]) => (
                <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>
                  {l}
                </button>
              ))}
            </span>
            <label className="row small" style={{ gap: 4 }}>
              <input type="checkbox" checked={showPosted} onChange={(e) => setShowPosted(e.target.checked)} />
              Hiện video đã đăng{postedCount ? ` (${postedCount})` : ''}
            </label>
            <select value={chFilter} onChange={(e) => setChFilter(e.target.value)}>
              <option value="">Mọi kênh đã gắn</option>
              {channels.filter((c) => linkedChannels.has(c.id)).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </div>
        </div>
        {picked.length > 0 && (
          <div className="row" style={{ marginBottom: 8 }}>
            <button className="btn" onClick={oneClick}>
              Đăng {picked.length} video lên mọi nền tảng đã gắn (cùng giờ YouTube)
            </button>
            <button className="btn ghost small" onClick={() => setPicked([])}>
              Bỏ chọn
            </button>
          </div>
        )}
        {msg && <Banner kind="info">{msg}</Banner>}
        {!linkedChannels.size && <Banner kind="warn">Chưa gắn kênh nào với Facebook / Instagram / TikTok - kết nối tài khoản rồi chọn ở bảng trên.</Banner>}
        <div className="table-wrap">
          <table className="table small">
            <thead>
              <tr>
                <th />
                <th>Video</th>
                <th>Kênh</th>
                <th>Giờ YouTube</th>
                <th>Đa nền tảng</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items
                .filter((i) => !linkedChannels.size || linkedChannels.has(i.channelId))
                .map((i) => {
                  const posted = (pf) => i.posts.filter((p) => p.platform === pf && p.status !== 'cancelled').slice(-1)[0];
                  const anyTarget = PFS.some((pf) => i.targets[pf]);
                  return [
                    <tr key={i.id}>
                      <td>
                        <input type="checkbox" disabled={!anyTarget} checked={picked.includes(i.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, i.id] : picked.filter((x) => x !== i.id))} />
                      </td>
                      <td>
                        <div className="ellipsis" style={{ maxWidth: 380 }} title={i.title}>
                          {i.title}
                        </div>
                        <div className="muted">{i.folderName}</div>
                      </td>
                      <td className="ellipsis" style={{ maxWidth: 160 }}>
                        {i.channelTitle}
                      </td>
                      <td>{i.publishAt ? fmtTime(i.publishAt) : i.ytVideoId ? 'Đã đăng' : '—'}</td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          {PFS.map((pf) => {
                            const p = posted(pf);
                            const [l, cls] = p ? POST_ST[p.status] || [p.status, ''] : [i.targets[pf] ? 'Chưa' : '—', ''];
                            return (
                              <span key={pf} className="row" style={{ gap: 3 }} title={p && p.error ? p.error : ''}>
                                <PfDot pf={pf} on={!!i.targets[pf]} />
                                {p && p.url ? (
                                  <a href={p.url} target="_blank" rel="noreferrer" className={`badge ${cls}`}>
                                    {l}
                                  </a>
                                ) : (
                                  <span className={`badge ${cls}`}>{p && p.status === 'scheduled' && p.at ? fmtTime(p.at) : l}</span>
                                )}
                              </span>
                            );
                          })}
                        </div>
                      </td>
                      <td className="r">
                        <button className="btn ghost small" disabled={!anyTarget} onClick={() => setOpenId(openId === i.id ? null : i.id)}>
                          {openId === i.id ? 'Đóng' : 'Đăng…'}
                        </button>
                      </td>
                    </tr>,
                    openId === i.id ? (
                      <tr key={i.id + '-ed'}>
                        <td colSpan={6}>
                          <ItemEditor
                            item={i}
                            onClose={() => setOpenId(null)}
                            onDone={() => {
                              setOpenId(null);
                              load();
                            }}
                          />
                        </td>
                      </tr>
                    ) : null
                  ];
                })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Lịch & kết quả</h2>
        </div>
        {!data.posts.length ? (
          <p className="muted small">Chưa có bài nào.</p>
        ) : (
          <div className="table-wrap">
            <table className="table small">
              <thead>
                <tr>
                  <th>Nền tảng</th>
                  <th>Video</th>
                  <th>Giờ</th>
                  <th>Trạng thái</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.posts.map((p) => {
                  const [l, cls] = POST_ST[p.status] || [p.status, ''];
                  return (
                    <tr key={p.id}>
                      <td className="row" style={{ gap: 4 }}>
                        <PfDot pf={p.platform} /> {p.targetName}
                      </td>
                      <td className="ellipsis" style={{ maxWidth: 320 }} title={p.title}>
                        {p.title}
                      </td>
                      <td>{fmtTime(p.at)}</td>
                      <td>
                        <span className={`badge ${cls}`}>{l}</span>
                        {p.live && <span className="muted"> {p.live.phase}</span>}
                        {p.error && <div className="err small">{p.error}</div>}
                        {p.note && <div className="muted small">{p.note}</div>}
                        {p.doneAt && <div className="muted small">{ago(p.doneAt)}</div>}
                      </td>
                      <td className="r">
                        {p.url && (
                          <a className="btn ghost small" href={p.url} target="_blank" rel="noreferrer">
                            Mở ↗
                          </a>
                        )}
                        {['error', 'cancelled'].includes(p.status) && (
                          <button className="btn ghost small" onClick={() => api.socialRetry(p.id).then(load)}>
                            Đăng lại
                          </button>
                        )}
                        {['scheduled', 'error', 'cancelled'].includes(p.status) && (
                          <button className="btn ghost small" title="Bạn đã tự đăng bài này trên app / web: đánh dấu Đã đăng để tool thôi thử" onClick={() => api.socialManual(p.id).then(load)}>
                            Đã đăng tay
                          </button>
                        )}
                        {['scheduled', 'error'].includes(p.status) && (
                          <button className="btn ghost small" onClick={() => api.socialCancel(p.id).then(load)}>
                            Huỷ
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
