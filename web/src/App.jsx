import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import Overview from './pages/Overview';
import ChannelDetail from './pages/ChannelDetail';
import Uploads from './pages/Uploads';
import Settings from './pages/Settings';
import Studios from './pages/Studios';
import Schedule from './pages/Schedule';
import Focus from './pages/Focus';
import Social from './pages/Social';
import { Banner } from './components/ui';

function useHash() {
  const [hash, setHash] = useState(window.location.hash || '#/');
  useEffect(() => {
    const on = () => setHash(window.location.hash || '#/');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

export default function App() {
  const hash = useHash();
  const [state, setState] = useState(null);
  const [channels, setChannels] = useState([]);
  const [err, setErr] = useState('');
  const [todoCount, setTodoCount] = useState(0);

  // số việc cần làm hôm nay (hiện trên menu "Lịch đăng")
  useEffect(() => {
    const tick = () =>
      fetch('/api/schedule')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d && setTodoCount(d.tasks.filter((t) => t.level !== 'info').length))
        .catch(() => {});
    tick();
    const t = setInterval(tick, 5 * 60 * 1000);
    return () => clearInterval(t);
  }, []);

  const reload = useCallback(async () => {
    try {
      const [s, c] = await Promise.all([api.state(), api.channels()]);
      setState(s);
      setChannels(c);
      setErr('');
    } catch (e) {
      setErr('Không kết nối được máy chủ YouTube Manager. Hãy chạy START.bat (Windows) hoặc START.command (Mac) rồi tải lại trang.');
    }
  }, []);

  useEffect(() => {
    reload();
    const t = setInterval(reload, 15000);
    return () => clearInterval(t);
  }, [reload]);

  const go = (h) => {
    window.location.hash = h;
  };

  const route = hash.replace(/^#/, '').split('?')[0];
  let page;
  if (!state) page = <div className="page">{err ? <Banner kind="error">{err}</Banner> : 'Đang tải…'}</div>;
  else if (route.startsWith('/channel/')) page = <ChannelDetail id={route.split('/')[2]} />;
  else if (route === '/focus') page = <Focus />;
  else if (route === '/uploads') page = <Uploads state={state} channels={channels} />;
  else if (route === '/schedule') page = <Schedule />;
  else if (route === '/social') page = <Social channels={channels} />;
  else if (route === '/studios') page = <Studios channels={channels} />;
  else if (route === '/settings') page = <Settings state={state} channels={channels} reload={reload} />;
  else page = <Overview channels={channels} reload={reload} go={go} />;

  const nav = [
    ['#/', 'Tổng quan', route === '/' || route.startsWith('/channel/')],
    ['#/focus', 'Dồn sức vào đâu', route === '/focus'],
    ['#/schedule', 'Lịch đăng', route === '/schedule', todoCount],
    ['#/studios', 'Studio → upload', route === '/studios'],
    ['#/uploads', 'Upload', route === '/uploads'],
    ['#/social', 'Đa nền tảng', route === '/social'],
    ['#/settings', 'Cài đặt', route === '/settings']
  ];

  return (
    <div className="app">
      <aside className="side">
        <div className="brand">
          <span className="logo">▶</span> YouTube Manager
        </div>
        <nav>
          {nav.map(([h, l, on, badge]) => (
            <a key={h} href={h} className={on ? 'on' : ''}>
              {l}
              {badge ? <span className="nav-badge">{badge}</span> : null}
            </a>
          ))}
        </nav>
        {channels.length > 0 && (
          <div className="side-channels">
            <div className="side-label">Kênh</div>
            {channels.map((c) => (
              <a key={c.id} href={`#/channel/${c.id}`} className={route === `/channel/${c.id}` ? 'on' : ''}>
                <span className={`dot-status ${c.needsReconnect ? 'bad' : ''}`} />
                <span className="ellipsis">{c.title}</span>
              </a>
            ))}
          </div>
        )}
        {err && state && <div className="err small side-err">Mất kết nối máy chủ</div>}
        {state && state.instance && (
          <div className="side-machine small muted" title={state.instance.youtubeRoot}>
            {state.instance.platform === 'darwin' ? 'Mac' : state.instance.platform === 'win32' ? 'Windows' : state.instance.platform} · {state.instance.host}
          </div>
        )}
      </aside>
      <main>
        {state && state.instance && state.instance.readOnly && (
          <div className="page" style={{ paddingBottom: 0 }}>
            <Banner kind="warn">
              <b>Chế độ chỉ xem:</b> {state.instance.reason}. Bản này đã tắt tự upload và tự đăng bình luận để không đăng trùng. Tắt tool ở bên kia thì
              sau khoảng 1–3 phút bản này tự bật lại.
            </Banner>
          </div>
        )}
        {page}
      </main>
    </div>
  );
}
