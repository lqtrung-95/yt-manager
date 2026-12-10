import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import Overview from './pages/Overview';
import ChannelDetail from './pages/ChannelDetail';
import Uploads from './pages/Uploads';
import Settings from './pages/Settings';
import Studios from './pages/Studios';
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

  const reload = useCallback(async () => {
    try {
      const [s, c] = await Promise.all([api.state(), api.channels()]);
      setState(s);
      setChannels(c);
      setErr('');
    } catch (e) {
      setErr('Không kết nối được máy chủ YouTube Manager. Hãy chạy START.bat rồi tải lại trang.');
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
  else if (route === '/uploads') page = <Uploads state={state} />;
  else if (route === '/studios') page = <Studios channels={channels} />;
  else if (route === '/settings') page = <Settings state={state} channels={channels} reload={reload} />;
  else page = <Overview channels={channels} reload={reload} go={go} />;

  const nav = [
    ['#/', 'Tổng quan', route === '/' || route.startsWith('/channel/')],
    ['#/studios', 'Studio → upload', route === '/studios'],
    ['#/uploads', 'Upload', route === '/uploads'],
    ['#/settings', 'Cài đặt', route === '/settings']
  ];

  return (
    <div className="app">
      <aside className="side">
        <div className="brand">
          <span className="logo">▶</span> YouTube Manager
        </div>
        <nav>
          {nav.map(([h, l, on]) => (
            <a key={h} href={h} className={on ? 'on' : ''}>
              {l}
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
      </aside>
      <main>{page}</main>
    </div>
  );
}
