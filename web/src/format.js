const nf = new Intl.NumberFormat('vi-VN');

export function num(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '–';
  return nf.format(Math.round(n));
}

export function compact(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '–';
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(a >= 1e10 ? 0 : 1).replace('.', ',') + ' tỷ';
  if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace('.', ',') + ' tr';
  if (a >= 1e4) return (n / 1e3).toFixed(0) + 'K';
  return nf.format(Math.round(n));
}

export function hours(minutes) {
  if (minutes === null || minutes === undefined) return '–';
  return compact(minutes / 60) + ' giờ';
}

export function usd(n) {
  if (n === null || n === undefined) return '–';
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function delta(cur, prev) {
  if (prev === null || prev === undefined || cur === null || cur === undefined) return null;
  if (prev === 0) return cur > 0 ? 1 : 0;
  return (cur - prev) / prev;
}

export function pct(x, digits = 0) {
  if (x === null || x === undefined) return '–';
  return (x * 100).toFixed(digits).replace('.', ',') + '%';
}

export function bytes(b) {
  if (!b) return '–';
  if (b >= 1024 ** 3) return (b / 1024 ** 3).toFixed(2).replace('.', ',') + ' GB';
  return (b / 1024 ** 2).toFixed(1).replace('.', ',') + ' MB';
}

export function duration(sec) {
  if (!sec && sec !== 0) return '–';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export function dateTime(iso) {
  if (!iso) return '–';
  return new Date(iso).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function shortDate(iso) {
  if (!iso) return '–';
  const d = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso);
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
}

export function ago(iso) {
  if (!iso) return 'chưa có';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'vừa xong';
  if (s < 3600) return `${Math.floor(s / 60)} phút trước`;
  if (s < 86400) return `${Math.floor(s / 3600)} giờ trước`;
  return `${Math.floor(s / 86400)} ngày trước`;
}

export const TRAFFIC_LABELS = {
  YT_SEARCH: 'Tìm kiếm YouTube',
  SUBSCRIBER: 'Trang chủ / người đăng ký',
  RELATED_VIDEO: 'Video đề xuất',
  SHORTS: 'Shorts feed',
  BROWSE: 'Tính năng duyệt',
  EXT_URL: 'Bên ngoài',
  YT_CHANNEL: 'Trang kênh',
  PLAYLIST: 'Playlist',
  YT_PLAYLIST_PAGE: 'Trang playlist',
  NOTIFICATION: 'Thông báo',
  NO_LINK_OTHER: 'Trực tiếp / không rõ',
  END_SCREEN: 'Màn hình kết thúc',
  ANNOTATION: 'Thẻ',
  HASHTAGS: 'Hashtag',
  YT_OTHER_PAGE: 'Trang YouTube khác',
  CAMPAIGN_CARD: 'Chiến dịch',
  ADVERTISING: 'Quảng cáo',
  SOUND_PAGE: 'Trang âm thanh',
  LIVE_REDIRECT: 'Chuyển hướng live',
  VIDEO_REMIXES: 'Remix',
  PRODUCT_PAGE: 'Trang sản phẩm',
  IMMERSIVE_LIVE: 'Live'
};
