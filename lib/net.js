'use strict';
// Kết nối tới Google từ Node.
// Nhiều mạng ở VN có IPv6 "nửa vời": trình duyệt tự lùi về IPv4 nên vẫn vào được, còn Node 18 thử IPv6 tới khi hết giờ
// (UND_ERR_CONNECT_TIMEOUT). → Ưu tiên IPv4 cho toàn bộ tool, và có hàm chẩn đoán từng đường.
const dns = require('dns');
const net = require('net');
const tls = require('tls');

function preferIPv4() {
  try {
    dns.setDefaultResultOrder('ipv4first');
  } catch (e) {
    /* Node quá cũ */
  }
  try {
    if (net.setDefaultAutoSelectFamily) net.setDefaultAutoSelectFamily(true); // Node 18.18+/20: tự lùi IPv6 → IPv4
  } catch (e) {
    /* không có */
  }
}

function lookupAll(host, family) {
  return new Promise((resolve) => dns.lookup(host, { all: true, family }, (err, list) => resolve(err ? { error: err.code || err.message } : { addrs: list.map((x) => x.address) })));
}

function tryTls(host, address, timeout = 6000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const sock = tls.connect({ host: address, port: 443, servername: host, timeout });
    const done = (r) => {
      sock.destroy();
      resolve({ ...r, ms: Date.now() - t0 });
    };
    sock.once('secureConnect', () => done({ ok: true }));
    sock.once('timeout', () => done({ ok: false, error: 'hết thời gian chờ' }));
    sock.once('error', (e) => done({ ok: false, error: e.code || e.message }));
  });
}

// Chẩn đoán: DNS + bắt tay TLS tới Google qua IPv4 và IPv6, và một yêu cầu HTTPS thật
async function diagnose() {
  const hosts = ['oauth2.googleapis.com', 'www.googleapis.com'];
  const out = { at: new Date().toISOString(), proxy: process.env.HTTPS_PROXY || process.env.https_proxy || null, hosts: [] };
  for (const host of hosts) {
    const row = { host };
    for (const fam of [4, 6]) {
      const r = await lookupAll(host, fam);
      const key = `ipv${fam}`;
      if (r.error) row[key] = { dns: false, error: r.error };
      else row[key] = { dns: true, address: r.addrs[0], ...(await tryTls(host, r.addrs[0])) };
    }
    out.hosts.push(row);
  }
  try {
    const t0 = Date.now();
    const res = await fetch('https://www.googleapis.com/discovery/v1/apis?name=youtube&preferred=true');
    out.fetch = { ok: res.ok, status: res.status, ms: Date.now() - t0 };
  } catch (e) {
    out.fetch = { ok: false, error: (e.cause && (e.cause.code || e.cause.message)) || e.message };
  }
  const v4 = out.hosts.every((h) => h.ipv4 && h.ipv4.ok);
  const v6 = out.hosts.every((h) => h.ipv6 && h.ipv6.ok);
  if (out.fetch.ok) out.verdict = 'Kết nối tới Google bình thường.';
  else if (v4 && !v6) out.verdict = 'IPv4 tới Google chạy, IPv6 hỏng - tool đã ưu tiên IPv4; nếu vẫn lỗi hãy mở lại START.bat.';
  else if (!v4 && !v6) out.verdict = 'Máy không kết nối được Google cả IPv4 lẫn IPv6 từ Node - kiểm tra VPN / tường lửa / phần mềm diệt virus (cho phép node.exe ra mạng), hoặc đổi mạng thử.';
  else out.verdict = 'Kết nối chập chờn - thử lại sau ít phút hoặc đổi mạng.';
  return out;
}

module.exports = { preferIPv4, diagnose };
