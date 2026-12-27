import { useEffect, useState } from 'react';
import { api } from '../api';
import { ago } from '../format';
import { Avatar, Banner } from '../components/ui';

function NetCheck() {
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState(null);
  const [err, setErr] = useState('');
  async function run() {
    setBusy(true);
    setErr('');
    try {
      setR(await api.netcheck());
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }
  const cell = (x) => (!x ? '–' : !x.dns ? `DNS lỗi (${x.error})` : x.ok ? `✓ ${x.ms} ms` : `✗ ${x.error}`);
  return (
    <div className="card">
      <h2>Kết nối tới Google</h2>
      <p className="muted small">Làm mới số liệu / upload báo "fetch failed" hoặc "UND_ERR_CONNECT_TIMEOUT"? Bấm kiểm tra để biết hỏng ở đâu (IPv4, IPv6, DNS, VPN).</p>
      <button className="btn" disabled={busy} onClick={run}>
        {busy ? 'Đang kiểm tra (tối đa ~30 giây)…' : 'Kiểm tra kết nối Google'}
      </button>
      {err && <Banner kind="error">{err}</Banner>}
      {r && (
        <div style={{ marginTop: 12 }}>
          <Banner kind={r.fetch && r.fetch.ok ? 'ok' : 'error'}>{r.verdict}</Banner>
          <table className="table small" style={{ marginTop: 8 }}>
            <thead>
              <tr>
                <th>Máy chủ</th>
                <th>IPv4</th>
                <th>IPv6</th>
              </tr>
            </thead>
            <tbody>
              {r.hosts.map((h) => (
                <tr key={h.host}>
                  <td>{h.host}</td>
                  <td>{cell(h.ipv4)}</td>
                  <td>{cell(h.ipv6)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="muted small">
            Gọi thử API: {r.fetch.ok ? `✓ HTTP ${r.fetch.status}, ${r.fetch.ms} ms` : `✗ ${r.fetch.error}`}
            {r.proxy ? ` · đang qua proxy ${r.proxy}` : ''}
          </div>
        </div>
      )}
    </div>
  );
}

export default function Settings({ state, channels, reload }) {
  const [folders, setFolders] = useState(state.config.watchFolders.join('\n'));
  const [refreshHours, setRefreshHours] = useState(state.config.refreshHours);
  const [autoMin, setAutoMin] = useState(state.config.autoUploadMinutes);
  const [commentMin, setCommentMin] = useState(state.config.autoCommentMinutes ?? 10);
  const [pinReminders, setPinReminders] = useState(!!state.config.pinCommentReminders);
  const [depth, setDepth] = useState(state.config.scanMaxDepth);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    setFolders(state.config.watchFolders.join('\n'));
  }, [state.config.watchFolders.join('|')]);

  async function save() {
    setErr('');
    try {
      await api.saveConfig({
        watchFolders: folders.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
        refreshHours: Number(refreshHours),
        autoUploadMinutes: Number(autoMin),
        autoCommentMinutes: Number(commentMin),
        pinCommentReminders: pinReminders,
        scanMaxDepth: Number(depth)
      });
      setMsg('Đã lưu cài đặt');
      setTimeout(() => setMsg(''), 2500);
      reload();
    } catch (e) {
      setErr(e.message);
    }
  }

  const secret = state.clientSecret;
  return (
    <div className="page">
      <h1>Cài đặt</h1>
      {err && <Banner kind="error">{err}</Banner>}
      {msg && <Banner kind="ok">{msg}</Banner>}

      <div className="card">
        <div className="card-head">
          <h2>Kênh đã kết nối ({channels.length})</h2>
          <a className="btn" href="/auth/start">
            + Kết nối kênh
          </a>
        </div>
        {!secret.ok ? (
          <Banner kind="error">{secret.error}</Banner>
        ) : (
          <p className="muted small">
            OAuth client: <code>{secret.file}</code> ({secret.type === 'desktop' ? 'Desktop' : 'Web'}, project {secret.projectId}). Bấm “Kết nối kênh”, đăng nhập đúng
            Gmail và <b>chọn đúng kênh</b> (Brand Account hiện như một tài khoản riêng). Nếu Google báo “ứng dụng chưa được xác minh”, bấm <i>Nâng cao → Đi tới …</i> và
            tích đủ các quyền.
          </p>
        )}
        {channels.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Kênh</th>
                  <th>Alias (dùng trong upload.json)</th>
                  <th>Kết nối</th>
                  <th>Trạng thái</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {channels.map((c) => (
                  <ChannelRow key={c.id} c={c} reload={reload} setErr={setErr} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h2>Thư mục theo dõi upload</h2>
        <p className="muted small">Mỗi dòng một thư mục. Tool quét tìm file upload.json trong các thư mục này (sâu tối đa {depth} cấp).</p>
        <textarea rows={4} value={folders} onChange={(e) => setFolders(e.target.value)} spellCheck={false} />
        <div className="form-row">
          <label>
            Độ sâu quét
            <input type="number" min={1} max={12} value={depth} onChange={(e) => setDepth(e.target.value)} />
          </label>
          <label>
            Tự làm mới số liệu mỗi (giờ, 0 = tắt)
            <input type="number" min={0} max={168} value={refreshHours} onChange={(e) => setRefreshHours(e.target.value)} />
          </label>
          <label>
            Tự upload job có "autoUpload": true mỗi (phút, 0 = tắt)
            <input type="number" min={0} max={1440} value={autoMin} onChange={(e) => setAutoMin(e.target.value)} />
          </label>
          <label>
            Tự đăng bình luận ghim khi video công khai, kiểm tra mỗi (phút, 0 = tắt)
            <input type="number" min={0} max={1440} value={commentMin} onChange={(e) => setCommentMin(e.target.value)} />
          </label>
          <label>
            Nhắc ghim bình luận trong Lịch đăng
            <span className="row" style={{ gap: 8 }}>
              <input type="checkbox" checked={pinReminders} onChange={(e) => setPinReminders(e.target.checked)} />
              <span className="muted">API không ghim được. Tắt cho gọn nếu kênh chưa có bình luận.</span>
            </span>
          </label>
        </div>
        <button className="btn" onClick={save}>
          Lưu cài đặt
        </button>
      </div>

      <NetCheck />

      <div className="card">
        <h2>Quota hôm nay (theo giờ Mỹ, reset khoảng 14–15h giờ VN)</h2>
        <p>
          Upload: <b>{state.quota.uploads}</b> / {state.quota.uploadsLimit} lượt · Các API khác: ~<b>{state.quota.units}</b> / {state.quota.unitsLimit} unit (ước tính từ
          tool này).
        </p>
        <p className="muted small">
          Thumbnail 50 unit, thêm playlist 50 unit, mỗi file phụ đề 400 unit, làm mới số liệu khoảng 3 unit / kênh. Số chính xác xem ở Google Cloud Console → APIs &
          Services → YouTube Data API v3 → Quotas.
        </p>
      </div>
    </div>
  );
}

function ChannelRow({ c, reload, setErr }) {
  const [alias, setAlias] = useState(c.alias || '');
  const dirty = alias !== (c.alias || '');
  async function saveAlias() {
    try {
      await api.updateChannel(c.id, { alias });
      reload();
    } catch (e) {
      setErr(e.message);
    }
  }
  async function remove() {
    if (!window.confirm(`Ngắt kết nối kênh ${c.title}? Token của kênh này sẽ bị xoá khỏi tool (kênh trên YouTube không bị ảnh hưởng).`)) return;
    await api.removeChannel(c.id);
    reload();
  }
  return (
    <tr>
      <td>
        <div className="ch-head">
          <Avatar src={c.thumbnail} title={c.title} size={32} />
          <div>
            <div>{c.title}</div>
            <div className="muted small">{c.id}</div>
          </div>
        </div>
      </td>
      <td>
        <div className="row">
          <input value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="vd: pov" className="alias" />
          {dirty && (
            <button className="btn small" onClick={saveAlias}>
              Lưu
            </button>
          )}
        </div>
      </td>
      <td className="small">{ago(c.reconnectedAt || c.connectedAt)}</td>
      <td>
        {c.missingScopes && c.missingScopes.length && !c.needsReconnect ? (
          <a className="badge st-queued" href="/auth/start" title="Kênh này kết nối từ bản cũ, chưa có quyền tải phụ đề. Bấm để kết nối lại và tích đủ quyền.">
            Kết nối lại để thêm quyền phụ đề
          </a>
        ) : c.needsReconnect ? (
          <a className="badge st-error" href="/auth/start" title={c.lastError}>
            Cần kết nối lại
          </a>
        ) : (
          <span className="badge st-done">Hoạt động</span>
        )}
      </td>
      <td className="r">
        <button className="btn ghost small" onClick={remove}>
          Ngắt kết nối
        </button>
      </td>
    </tr>
  );
}
