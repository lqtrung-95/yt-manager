'use strict';
// Lần đầu chạy bản này: nếu chưa có dữ liệu, chép từ bản yt-manager bên cạnh (kênh đã kết nối, studio, trạng thái tập).
// Bản cũ không bị đụng tới - chỉ đọc.
const fs = require('fs');
const path = require('path');

const APP = path.resolve(__dirname, '..');
const DATA = path.join(APP, 'data');

function seed() {
  const out = [];
  if (fs.existsSync(path.join(DATA, 'channels.json'))) return out;
  const parent = path.dirname(APP);
  let src = null;
  try {
    src = fs
      .readdirSync(parent)
      .filter((n) => /^yt-manager/i.test(n) && path.join(parent, n) !== APP)
      .map((n) => path.join(parent, n))
      .find((d) => fs.existsSync(path.join(d, 'data', 'channels.json')));
  } catch (e) {
    return out;
  }
  if (!src) return out;
  fs.mkdirSync(DATA, { recursive: true });
  for (const name of fs.readdirSync(path.join(src, 'data'))) {
    if (/\.(bundle|tmp|lock)$/i.test(name)) continue;
    fs.cpSync(path.join(src, 'data', name), path.join(DATA, name), { recursive: true, force: false, errorOnExist: false });
  }
  for (const name of fs.readdirSync(src)) {
    if ((/^client_secret.*\.json$/i.test(name) || name === 'config.json') && !fs.existsSync(path.join(APP, name))) {
      fs.copyFileSync(path.join(src, name), path.join(APP, name));
    }
  }
  out.push(`Đã chép dữ liệu (kênh, studio, trạng thái tập, cài đặt) từ ${path.basename(src)} sang bản này. Bản kia không bị đụng tới.`);
  return out;
}

module.exports = { seed };
