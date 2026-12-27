// QC-VIDEO: node qc.js video.mp4 [thumbnail.png] [video2.mp4 ...]
// Chay ngam (yt-manager goi): them --json ket-qua.json --html bao-cao.html
const fs = require('fs'), path = require('path'), { spawn, spawnSync } = require('child_process');
const CFG = JSON.parse(fs.readFileSync(path.join(__dirname, 'cau-hinh.json'), 'utf8').replace(/^\uFEFF/, ''));
const ARGV = process.argv.slice(2), opt = n => { const i = ARGV.indexOf(n); return i < 0 ? null : ARGV.splice(i, 2)[1]; };
const JSON_OUT = opt('--json'), HTML_OUT = opt('--html');
const EXE = process.platform === 'win32' ? '.exe' : '';
function tool(n) {
  // thu muc tuong doi tinh tu thu muc Youtube (cha cua yt-manager) → dung chung Windows / Mac
  const YT = path.resolve(__dirname, '..', '..');
  const dirs = [__dirname, ...CFG.ffmpeg_dirs.map(d => path.isAbsolute(d) || /^[A-Za-z]:[\\/]/.test(d) ? d : path.join(YT, d)), '/opt/homebrew/bin', '/usr/local/bin'];
  for (const d of dirs) { const p = path.join(d, n + EXE); if (fs.existsSync(p)) return p; }
  if (!spawnSync(n, ['-version']).error) return n;
  console.error(`Khong tim thay ${n}. Them thu muc chua ${n}${EXE} vao "ffmpeg_dirs" trong cau-hinh.json`); process.exit(2);
}
const FF = tool('ffmpeg'), FP = tool('ffprobe');
const W = 160, H = 90, FPS = 2, DW = 32, DH = 14, DN = DW * DH, TOP = 70; // bo 22% duoi: vung phu de
const t2 = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const probe = f => { const r = spawnSync(FP, ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', f], { encoding: 'utf8', maxBuffer: 1e8, windowsHide: true }); if (r.status) throw Error('Khong doc duoc file: ' + (r.stderr || '').trim()); return JSON.parse(r.stdout); };
const shot = (f, s) => { const r = spawnSync(FF, ['-v', 'error', '-ss', String(Math.max(0, s)), '-i', f, '-frames:v', '1', '-vf', 'scale=320:-2', '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '5', '-'], { maxBuffer: 1e8, windowsHide: true }); return r.stdout && r.stdout.length ? 'data:image/jpeg;base64,' + r.stdout.toString('base64') : ''; };

function scan(f, c, hasA, dur) {
  return new Promise((ok, bad) => {
    const a = ['-hide_banner', '-nostats', '-i', f, '-map', '0:v:0', '-an', '-vf', `fps=${FPS},scale=${W}:${H}:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1'];
    if (hasA) a.push('-map', '0:a:0', '-vn', '-af', `silencedetect=n=${c.im_lang_db}dB:d=${c.im_lang_giay},ebur128=peak=true`, '-f', 'null', '-');
    const p = spawn(FF, a, { windowsHide: true }), S = W * H, buf = Buffer.alloc(S); let fill = 0, n = 0, log = '', last = 0;
    const desc = [], black = [], freeze = []; let anchor = null, aStart = 0;
    const endFreeze = () => { if (anchor && (n - aStart) / FPS >= c.dung_hinh_giay) freeze.push([aStart / FPS, n / FPS]); };
    function frame() {
      let mx = 0; for (let i = 0; i < S; i++) if (buf[i] > mx) mx = buf[i];
      black.push(mx < 40);
      let moved = 0; if (anchor) for (let i = 0; i < W * TOP; i++) { const d = buf[i] - anchor[i]; if (d > 8 || d < -8) moved++; }
      if (!anchor || moved > 4) { endFreeze(); anchor = Buffer.from(buf); aStart = n; }
      const v = new Float32Array(DN); let m = 0;
      for (let y = 0; y < TOP; y++) for (let x = 0; x < W; x++) v[(y / 5 | 0) * DW + (x / 5 | 0)] += buf[y * W + x] / 25;
      for (const q of v) m += q / DN; let sd = 0; for (let i = 0; i < DN; i++) { v[i] -= m; sd += v[i] * v[i]; }
      sd = Math.sqrt(sd); if (sd / Math.sqrt(DN) < 2.5) v.fill(0); else for (let i = 0; i < DN; i++) v[i] /= sd; // khung tron: bo qua
      desc.push(v); n++;
      if (Date.now() - last > 1000) { last = Date.now(); process.stdout.write(JSON_OUT ? `PROGRESS ${Math.min(1, n / FPS / dur).toFixed(3)}\n` : `\r  Dang quet ${t2(n / FPS)} / ${t2(dur)}   `); }
    }
    p.stdout.on('data', d => { let o = 0; while (o < d.length) { const k = Math.min(S - fill, d.length - o); d.copy(buf, fill, o, o + k); fill += k; o += k; if (fill === S) { frame(); fill = 0; } } });
    p.stderr.on('data', d => log += d); p.on('error', bad);
    p.on('close', code => { endFreeze(); process.stdout.write('\r' + ' '.repeat(50) + '\r'); code ? bad(Error('ffmpeg loi: ' + log.slice(-600))) : ok({ desc, black, freeze, log }); });
  });
}
const dot = (a, b) => { let s = 0; for (let i = 0; i < DN; i++) s += a[i] * b[i]; return s; };
function repeats(D, c) {
  const N = D.length, runs = [], need = Math.ceil(c.lap_giay * FPS);
  for (let L = 2 * FPS; L < N - need; L++) {
    let st = -1, miss = 0;
    for (let i = 0; i + L <= N; i++) {
      const hit = i + L < N && dot(D[i], D[i + L]) >= c.lap_do_giong;
      if (hit) { if (st < 0) st = i; miss = 0; }
      else if (st >= 0 && (++miss > 1 || i + L === N)) {
        const len = i - miss + 1 - st;
        if (len >= need) { // phai roi canh roi moi quay lai, khong tinh canh troi cham
          let lo = 1; for (let k = st + 1; k < st + L; k++) lo = Math.min(lo, dot(D[st], D[k]));
          if (lo < 0.93) runs.push([st, st + L, len]);
        }
        st = -1; miss = 0;
      }
    }
  }
  runs.sort((a, b) => b[2] - a[2] || a[1] - b[1]);
  const used = new Uint8Array(N), out = [];
  for (const [a, b, l] of runs) { let u = 0; for (let k = b; k < b + l; k++) u += used[k]; if (u > l * 0.4) continue; used.fill(1, b, b + l); out.push([a / FPS, b / FPS, l / FPS]); }
  return out;
}
function checkThumb(f) {
  const s = probe(f).streams[0], R = [], w = s.width, h = s.height;
  const r = spawnSync(FF, ['-v', 'error', '-i', f, '-frames:v', '1', '-vf', 'scale=168:94:flags=area,format=rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 1e8, windowsHide: true }).stdout;
  const Y = []; let sat = 0; for (let i = 0; i < r.length; i += 3) { const [a, b, c] = [r[i], r[i + 1], r[i + 2]]; Y.push(.2126 * a + .7152 * b + .0722 * c); sat += Math.max(a, b, c) - Math.min(a, b, c); }
  sat /= Y.length; const mean = Y.reduce((a, b) => a + b) / Y.length; Y.sort((a, b) => a - b);
  const con = Y[Y.length * .95 | 0] - Y[Y.length * .05 | 0];
  if (w < 1280) R.push(['loi', `Thumbnail chỉ ${w}×${h}, nên từ 1280×720`]);
  if (Math.abs(w / h - 16 / 9) > .03 && w > h) R.push(['xem', `Thumbnail ${w}×${h} không đúng tỉ lệ 16:9`]);
  if (!JSON_OUT && fs.statSync(f).size > 2 * 1024 * 1024) R.push(['xem', 'Thumbnail nặng hơn 2 MB, có thể bị YouTube từ chối']);
  if (mean < 35) R.push(['xem', `Thumbnail rất tối (độ sáng ${mean.toFixed(0)}/255)`]);
  if (con < 90) R.push(['loi', `Thumbnail tương phản thấp (${con.toFixed(0)}/255, nên từ 130)`]); else if (con < 130) R.push(['xem', `Thumbnail tương phản hơi thấp (${con.toFixed(0)}/255, nên từ 130)`]);
  if (sat < 18) R.push(['xem', 'Thumbnail nhạt màu']);
  const j = spawnSync(FF, ['-v', 'error', '-i', f, '-frames:v', '1', '-vf', 'scale=336:-2', '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '3', '-'], { maxBuffer: 1e8, windowsHide: true }).stdout;
  return { R, img: 'data:image/jpeg;base64,' + j.toString('base64'), info: `${w}×${h} · sáng ${mean.toFixed(0)} · tương phản ${con.toFixed(0)}` };
}
async function run(f, thumb) {
  console.log('\n> ' + path.basename(f));
  const low = f.toLowerCase().split(/[\\/]/), key = Object.keys(CFG.kenh).find(k => low.includes(k.toLowerCase()));
  const c = { ...CFG.mac_dinh, ...(key ? CFG.kenh[key] : {}) }, P = probe(f), v = P.streams.find(s => s.codec_type === 'video'), a = P.streams.find(s => s.codec_type === 'audio'), dur = +P.format.duration;
  if (!v) throw Error('File khong co hinh');
  const F = [], add = (lv, at, msg, shots = []) => F.push({ lv, at, msg, shots });
  if (dur < c.phut_toi_thieu * 60 && v.width >= v.height) add('loi', null, `Video dài ${t2(dur)}, ngắn hơn mức ${c.phut_toi_thieu} phút của kênh`);
  if (Math.min(v.width, v.height) < 1080) add('xem', null, `Độ phân giải ${v.width}×${v.height}, thấp hơn 1080p`);
  if (!a) add('loi', null, 'Video không có tiếng');
  else if (v.duration && a.duration && Math.abs(v.duration - a.duration) > 2) add('loi', Math.min(v.duration, a.duration), `Hình dài ${t2(v.duration)} nhưng tiếng dài ${t2(a.duration)}`);
  const r = await scan(f, c, !!a, dur); let lufs = null, pk = null;
  if (a) {
    const sum = r.log.slice(r.log.lastIndexOf('Summary:')); lufs = parseFloat((sum.match(/I:\s+(\S+) LUFS/) || [])[1]); pk = parseFloat((sum.match(/Peak:\s+(\S+) dBFS/) || [])[1]);
    const d = lufs - c.lufs;
    if (!(lufs > -69)) add('loi', null, 'Tiếng gần như im lặng cả video');
    else if (Math.abs(d) > c.lufs_lech_canh_bao) add(Math.abs(d) > c.lufs_lech_loi ? 'loi' : 'xem', null, `Tiếng quá ${d > 0 ? 'to' : 'nhỏ'}: ${lufs} LUFS, đích ${c.lufs}`);
    if (pk > -0.1) add('xem', null, `Đỉnh âm ${pk} dBFS, có thể bị rè`);
    const st = [...r.log.matchAll(/silence_start: (\S+)/g)].map(m => Math.max(0, +m[1])), en = [...r.log.matchAll(/silence_end: (\S+)/g)].map(m => +m[1]);
    st.forEach((s, i) => { const e = en[i] ?? dur; add('xem', s, `Im lặng ${(e - s).toFixed(1)} giây (${t2(s)}–${t2(e)})`, [s + .5]); });
  }
  const blk = []; let b0 = -1; for (let i = 0; i <= r.black.length; i++) { if (r.black[i]) { if (b0 < 0) b0 = i; } else if (b0 >= 0) { if ((i - b0) / FPS >= c.man_den_giay) blk.push([b0 / FPS, i / FPS]); b0 = -1; } }
  for (const [s, e] of blk) add(e - s >= 4 ? 'loi' : 'xem', s, `Màn hình đen ${(e - s).toFixed(1)} giây (${t2(s)}–${t2(e)})`, [(s + e) / 2]);
  for (const [s, e] of r.freeze) if (!blk.some(b => b[0] <= s + 1 && b[1] >= e - 1)) add(e - s >= 2 * c.dung_hinh_giay ? 'loi' : 'xem', s, `Đứng hình ${(e - s).toFixed(1)} giây (${t2(s)}–${t2(e)})`, [s + .3, e - .7]);
  if (c.soat_lap) { process.stdout.write('  Dang so canh lap...\r'); for (const [x, y, l] of repeats(r.desc, c)) add(l >= c.lap_loi_giay ? 'loi' : 'xem', y, `Cảnh ${t2(y)}–${t2(y + l)} lặp lại cảnh ${t2(x)}–${t2(x + l)} (${l.toFixed(0)} giây)`, [x + l / 2, y + l / 2]); }
  let T = null; if (thumb) { T = checkThumb(thumb); T.R.forEach(([lv, m]) => add(lv, null, m)); }
  F.sort((x, y) => (x.lv === y.lv ? (x.at ?? -1) - (y.at ?? -1) : x.lv === 'loi' ? -1 : 1));
  const nl = F.filter(x => x.lv === 'loi').length, nx = F.length - nl, K = nl ? ['CẦN SỬA', '#c62828'] : nx ? ['XEM LẠI RỒI ĐĂNG', '#a15c00'] : ['ĐĂNG ĐƯỢC', '#1b7f3b'];
  const rows = F.map((x, i) => `<li class="${x.lv}"><b>${x.lv === 'loi' ? 'SỬA' : 'XEM'}</b><div><p>${esc(x.msg)}</p>${i < 40 ? x.shots.map(s => `<figure><img src="${shot(f, Math.min(s, dur - .2))}" alt=""><figcaption>${t2(s)}</figcaption></figure>`).join('') : ''}</div></li>`).join('');
  const tb = T ? `<h2>Thumbnail ở cỡ điện thoại</h2><p class="m">${T.info}. Ở bản đen trắng, nếu chữ chìm vào nền thì cần đổi màu chữ.</p><div class="t"><span><img src="${T.img}" alt="Thumbnail"><i>${t2(dur)}</i></span><span class="d"><img src="${T.img}" alt="Thumbnail nền tối"><i>${t2(dur)}</i></span><span><img class="g" src="${T.img}" alt="Thumbnail đen trắng"></span></div>` : '<p class="m">Chưa có thumbnail để soát.</p>';
  const html = `<!DOCTYPE html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>QC ${esc(path.basename(f))}</title><style>body{font:16px/1.5 "Segoe UI",system-ui,sans-serif;max-width:860px;margin:32px auto;padding:0 16px;color:#1c1c1c;background:#fff}h1{font-size:20px;overflow-wrap:anywhere}h2{font-size:18px;margin-top:32px}.k{background:${K[1]};color:#fff;font-size:28px;font-weight:700;padding:14px 18px;border-radius:8px}.m{color:#555}ul{list-style:none;padding:0}li{display:flex;gap:14px;padding:14px 0;border-top:1px solid #ddd}li>b{width:48px;flex:none}.loi>b{color:#c62828}.xem>b{color:#a15c00}li p{margin:0 0 6px}figure{display:inline-block;margin:0 8px 0 0}figure img{width:220px;max-width:40vw;display:block}figcaption{font-size:13px;color:#555}.t{display:flex;flex-wrap:wrap;gap:12px}.t span{position:relative;padding:10px;border:1px solid #ddd}.t .d{background:#0f0f0f}.t img{width:168px;display:block}.t i{position:absolute;right:14px;bottom:14px;background:#000c;color:#fff;font:12px sans-serif;padding:1px 4px}.g{filter:grayscale(1)}</style><h1>${esc(path.basename(f))}</h1><div class="k">${K[0]}</div><p class="m">${nl} lỗi cần sửa, ${nx} chỗ nên xem. Dài ${t2(dur)} · ${v.width}×${v.height}${lufs != null ? ` · ${lufs} LUFS` : ''} · cấu hình: ${key || 'mặc định'}${c.soat_lap ? '' : ' (không soát cảnh lặp)'}</p><ul>${rows}</ul>${tb}</html>`;
  const out = HTML_OUT || path.join(path.dirname(f), path.basename(f, path.extname(f)) + '-QC.html'); fs.writeFileSync(out, html);
  console.log(`  ${nl ? 'CAN SUA' : nx ? 'XEM LAI ROI DANG' : 'DANG DUOC'}: ${nl} loi, ${nx} canh bao\n  Bao cao: ${out}`);
  if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ verdict: nl ? 'loi' : nx ? 'xem' : 'dat', errors: nl, warnings: nx, duration: dur, lufs, items: F.map(x => ({ lv: x.lv, at: x.at, msg: x.msg })) }));
  else if (process.platform === 'win32') spawn('explorer.exe', [out], { detached: true, stdio: 'ignore' }).unref();
  else if (process.platform === 'darwin') spawn('open', [out], { detached: true, stdio: 'ignore' }).unref();
  return nl;
}
(async () => {
  const A = ARGV.map(x => path.resolve(x)), V = A.filter(x => /\.(mp4|mov|mkv|webm)$/i.test(x)), I = A.filter(x => /\.(png|jpe?g|webp)$/i.test(x));
  if (!V.length) { console.log('Keo tha file video (va thumbnail neu co) vao SOAT-VIDEO.bat (Windows) / SOAT-VIDEO.command (Mac)'); process.exit(2); }
  if (V.length > 1 && I.length) console.log('Nhieu video: bo qua thumbnail. Muon soat thumbnail thi keo tung video.');
  let bad = 0; for (const f of V) try { bad += await run(f, V.length === 1 ? I[0] : null); } catch (e) { bad++; console.error('  LOI: ' + e.message); }
  process.exitCode = bad ? 1 : 0;
})();
