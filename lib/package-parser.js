'use strict';
// Đọc "gói đăng" (05-PACKAGE / 05-TIEU-DE / UPLOAD-YOUTUBE / youtube_title_description / upload-info ...)
// của các studio và rút ra: tiêu đề nên dùng, mô tả, tag, playlist, bình luận ghim, giờ đăng.

function fold(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

// So khớp tiêu đề với tên file (tên file Windows không có ? : " ...)
function titleKey(s) {
  return fold(s).replace(/[^a-z0-9぀-ヿ一-鿿가-힯]+/g, '');
}

function isHeading(line) {
  const t = line.trim();
  if (!t) return null;
  let m = /^#{1,4}\s+(.+)$/.exec(t);
  if (m) return m[1];
  m = /^\d+\)\s+([A-Z][A-Z ]+.*)$/.exec(t); // "1) TITLE  (choose ONE...)"
  if (m) return m[1];
  // Dòng viết hoa toàn bộ (bỏ phần trong ngoặc): TITLE, DESCRIPTION, MÔ TẢ:, 15 TAG:, PINNED COMMENT (...)
  const core = t.replace(/\([^)]*\)/g, '').replace(/[:：]\s*$/, '').trim();
  if (/^[★⭐*]/.test(core) || /^\d+[.)]\s/.test(core)) return null;
  const letters = core.match(/\p{L}/gu) || [];
  const cased = letters.filter((ch) => ch !== ch.toLowerCase() || ch !== ch.toUpperCase());
  if (letters.length && cased.length / letters.length < 0.7) return null;
  if (
    core.length >= 3 &&
    core.length <= 70 &&
    !core.startsWith('#') &&
    core === core.toUpperCase() &&
    core !== core.toLowerCase() && // phải có chữ cái có hoa/thường (tránh dòng chữ Hán/Nhật)
    !/^[-=_*#]+$/.test(core)
  ) {
    if (/^(POST|NGÀY ĐĂNG)\b/.test(core) && /\d/.test(core)) return null;
    return core;
  }
  return null;
}

function classify(heading) {
  const h = fold(heading);
  if (/dich|translat/.test(h) && /tieu de|title/.test(h)) return 'translations';
  if (/dich|translat|thumbnail|thumb|anh bia|tiktok|reels|prompt|cai dat|phu de|subtitle|countries|note|ghi chu|chapters?$/.test(h)) {
    if (/ghim|pinned/.test(h)) return 'pinned';
    return 'other';
  }
  if (/tieu de|title/.test(h)) return 'title';
  if (/mo ta|description/.test(h)) return 'description';
  if (/\btags?\b/.test(h)) return 'tags';
  if (/playlist/.test(h)) return 'playlist';
  if (/ghim|pinned/.test(h)) return 'pinned';
  return 'other';
}

function splitSections(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const sections = [];
  let cur = { kind: 'preamble', heading: '', lines: [] };
  for (const line of lines) {
    const h = isHeading(line);
    if (h !== null) {
      sections.push(cur);
      cur = { kind: classify(h), heading: h, lines: [] };
    } else {
      cur.lines.push(line);
    }
  }
  sections.push(cur);
  return sections;
}

const REC = /khuyên dùng|khuyen dung|nên dùng|nen dung|recommended|★|⭐|←/i;

const VI = /[ăâđêôơưàáạảãằắặẳẵầấậẩẫèéẹẻẽềếệểễìíịỉĩòóọỏõồốộổỗờớợởỡùúụủũừứựửữỳýỵỷỹ]/i;
const RECW = '(?:nên dùng|khuyên dùng|khuyen dung|nen dung|recommended)';

function cleanTitle(s) {
  let t = s
    .replace(/^\s*(\d+[.)]|[-*•])\s*/, '')
    .replace(/★|⭐/g, '')
    .replace(/\bRECOMMENDED\b/g, '')
    .replace(/←.*$/, '')
    .replace(new RegExp('\\([^)]*' + RECW + '[^)]*\\)', 'gi'), '')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(new RegExp('\\s*[—–-]\\s*' + RECW + '\\s*$', 'i'), '')
    .replace(new RegExp('\\s+' + RECW + '\\s*$', 'i'), '')
    .replace(/\s+/g, ' ')
    .trim();
  // Tiêu đề tiếng Anh kèm bản dịch tiếng Việt trong ngoặc ở cuối → bỏ bản dịch
  const m = /^(.*\S)\s*\(([^()]*)\)\s*$/.exec(t);
  if (m && VI.test(m[2]) && !VI.test(m[1])) t = m[1].trim();
  return t;
}

function parseTitles(lines) {
  const body = lines.map((l) => l.replace(/\s+$/, ''));
  const numbered = body.filter((l) => /^\s*(\d+[.)]|[-•])\s+\S/.test(l) && !/^\s*-{3,}/.test(l));
  let cands;
  if (numbered.length) cands = numbered;
  else
    cands = body.filter((l) => {
      const t = l.trim();
      return t && !t.startsWith('(') && !/^[-=]{3,}/.test(t) && !/^\*\*[^*]+\*\*$/.test(t) && !/^(nên dùng|khuyên|recommended:)/i.test(t);
    });
  const items = cands.map((l) => ({ raw: l, title: cleanTitle(l), rec: REC.test(l) })).filter((x) => x.title && x.title.length >= 3);
  // "Nên dùng **số 3** làm tiêu đề chính"
  let pick = null;
  const adv = body.find((l) => /(nên dùng|khuyên dùng)\s*\**\s*số\s*(\d+)/i.test(l));
  if (adv) {
    const n = Number(/số\s*(\d+)/i.exec(adv)[1]);
    if (numbered.length && items[n - 1]) pick = items[n - 1];
  }
  if (!pick) pick = items.find((x) => x.rec) || items[0] || null;
  return { options: items.map((x) => x.title), recommended: pick ? pick.title : '' };
}

function stripFences(lines) {
  return lines.filter((l) => !/^\s*```/.test(l));
}

function parseDescription(lines) {
  let body = lines;
  const start = body.findIndex((l) => /start copying|bắt đầu copy/i.test(l));
  if (start >= 0) {
    body = body.slice(start + 1);
    const end = body.findIndex((l) => /^\s*[-=]{5,}/.test(l) || /end copying|hết phần copy/i.test(l));
    if (end >= 0) body = body.slice(0, end);
  }
  body = stripFences(body).map((l) => l.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1'));
  // bỏ dòng phân cách đầu/cuối
  while (body.length && (!body[0].trim() || /^[-=]{3,}$/.test(body[0].trim()))) body.shift();
  while (body.length && (!body[body.length - 1].trim() || /^[-=]{3,}$/.test(body[body.length - 1].trim()))) body.pop();
  return body.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function parseTags(lines) {
  const out = [];
  for (const l of stripFences(lines)) {
    const t = l.trim();
    if (!t || t.startsWith('(') || /^[-=]{3,}/.test(t)) continue;
    for (let p of t.split(/[,，、]/)) {
      p = p.replace(/^[-*•]\s*/, '').replace(/^#/, '').replace(/[`"“”]/g, '').trim();
      if (p && p.length <= 100 && !out.some((x) => x.toLowerCase() === p.toLowerCase())) out.push(p);
    }
  }
  // giới hạn tổng 500 ký tự của YouTube (giữ dư một chút)
  const kept = [];
  let len = 0;
  for (const tg of out) {
    const add = tg.length + (tg.includes(' ') ? 2 : 0) + (kept.length ? 1 : 0);
    if (len + add > 480) break;
    kept.push(tg);
    len += add;
  }
  return kept;
}

function firstLine(lines) {
  return (stripFences(lines).map((l) => l.trim()).find((l) => l && !/^[-=]{3,}/.test(l)) || '').replace(/\*\*/g, '');
}

function parsePostTime(text) {
  const m = /POST:\s*\S*\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*(?:lúc|at)?\s*(\d{1,2})[:h](\d{2})/i.exec(text);
  if (!m) return null;
  return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')} ${m[4].padStart(2, '0')}:${m[5]}`;
}

// Bản dịch tiêu đề + mô tả cho YouTube (localizations)
const LANG_BY_NAME = {
  'tieng viet': 'vi', vietnamese: 'vi', espanol: 'es', spanish: 'es', 'portugues (brasil)': 'pt-BR', portugues: 'pt-BR', portuguese: 'pt-BR',
  'bahasa indonesia': 'id', indonesian: 'id', francais: 'fr', french: 'fr', '日本語': 'ja', japanese: 'ja', '한국어': 'ko', korean: 'ko',
  '中文': 'zh-Hans', '简体中文': 'zh-Hans', '中文（简体）': 'zh-Hans', chinese: 'zh-Hans', 'ไทย': 'th', thai: 'th', deutsch: 'de', german: 'de', english: 'en'
};
const LANG_CODE = /^(vi|en|es|fr|de|id|ja|ko|th|ru|it|pt|pt-BR|zh|zh-Hans|zh-Hant)$/i;

function langCode(s) {
  const t = String(s).replace(/\*\*/g, '').trim();
  if (LANG_CODE.test(t)) return t === 'zh' ? 'zh-Hans' : t.replace(/^pt-br$/i, 'pt-BR');
  return LANG_BY_NAME[fold(t)] || LANG_BY_NAME[t] || null;
}

function parseTranslations(lines) {
  const out = {};
  // Dạng bảng: | vi | Tiêu đề | Mô tả |
  for (const l of lines) {
    const cells = l.split('|').map((c) => c.trim());
    if (cells.length >= 4 && !/^-+$/.test(cells[1])) {
      const code = langCode(cells[1]);
      if (code && cells[2]) out[code] = { title: cells[2].replace(/\*\*/g, ''), description: cells[3] || '' };
    }
  }
  if (Object.keys(out).length) return out;
  // Dạng khối: **Tiếng Việt** ⏎ tiêu đề ⏎ mô tả...
  let cur = null;
  for (const l of lines) {
    const t = l.trim();
    const m = /^\*\*(.+?)\*\*$/.exec(t);
    if (m && langCode(m[1])) {
      cur = { code: langCode(m[1]), lines: [] };
      out[cur.code] = cur;
      continue;
    }
    if (cur) cur.lines.push(l);
  }
  for (const [k, v] of Object.entries(out)) {
    if (!v.lines) continue;
    const body = v.lines.map((x) => x.trim());
    while (body.length && !body[0]) body.shift();
    const title = (body.shift() || '').replace(/\*\*/g, '');
    out[k] = { title, description: body.join('\n').trim() };
  }
  for (const k of Object.keys(out)) if (!out[k].title) delete out[k];
  return out;
}

function hashtags(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^#{1,4}\s/.test(line)) continue;
    for (const m of line.matchAll(/(^|\s)#([\p{L}\p{N}_]{2,40})/gu)) if (!/^shorts?$/i.test(m[2]) && !out.includes(m[2])) out.push(m[2]);
  }
  return out.slice(0, 15);
}

function parsePackage(text) {
  const sections = splitSections(text);
  const res = { titles: [], title: '', description: '', tags: [], playlistName: '', pinnedComment: '', postTime: parsePostTime(text), translations: {} };
  for (const s of sections) {
    if (s.kind === 'title' && !res.title) {
      const t = parseTitles(s.lines);
      if (t.recommended) {
        res.title = t.recommended;
        res.titles = t.options;
      }
    } else if (s.kind === 'description' && !res.description) {
      res.description = parseDescription(s.lines);
    } else if (s.kind === 'tags' && !res.tags.length) {
      res.tags = parseTags(s.lines);
    } else if (s.kind === 'translations' && !Object.keys(res.translations).length) {
      res.translations = parseTranslations(s.lines);
    } else if (s.kind === 'playlist' && !res.playlistName) {
      res.playlistName = firstLine(s.lines);
    } else if (s.kind === 'pinned' && !res.pinnedComment) {
      res.pinnedComment = parseDescription(s.lines).split(/\n{2,}/)[0];
    }
  }
  if (!res.tags.length) res.tags = hashtags(text);
  return res;
}

module.exports = { parsePackage, titleKey, fold };
