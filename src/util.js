'use strict';
const crypto = require('node:crypto');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };

// Aceita "+55 11 98765-4321", "(11) 98765-4321", "5511987654321". Sem "+", 10-11 dígitos = Brasil.
function normalizePhone(raw) {
  const s = String(raw || '').trim();
  let digits = s.replace(/\D/g, '');
  if (!s.startsWith('+')) {
    if (digits.length === 10 || digits.length === 11) digits = '55' + digits;
    else if (digits.startsWith('00')) digits = digits.slice(2);
  }
  const e164 = '+' + digits;
  return /^\+[1-9]\d{9,14}$/.test(e164) ? e164 : null;
}

function slugify(s) {
  return String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/\[exemplo\]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'local';
}

const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const firstNameInitial = (name) => {
  const parts = String(name || '').trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0] || '';
};

// Lote 6E: nome público = "Primeiro nome (nick)" quando houver nick.
const pubFanName = (name, nick) => (nick ? `${firstName(name)} (${nick})` : firstName(name));
const furiaCaps = (s) => String(s).replace(/(?<![\p{L}\p{N}])f[uú]ria(?![\p{L}\p{N}])/giu, 'FURIA');
// E-mail: formato simples, minúsculas, até 120. Vazio = null.
function cleanEmail(v) {
  const e = str(v, 200).toLowerCase();
  if (!e) return null;
  if (e.length > 120 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$/.test(e)) fail(400, 'e-mail inválido');
  return e;
}

const randomToken = (bytes = 24) => crypto.randomBytes(bytes).toString('base64url');
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
function inviteCode() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.randomBytes(6), (b) => abc[b % abc.length]).join('');
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function csvCell(v) {
  let s = v == null ? '' : String(v);
  if (/^[=\-@\t\r]/.test(s) || /^\+(?!\d+$)/.test(s)) s = "'" + s; // evita injeção de fórmula
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const toCsv = (cols, rows) => [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n') + '\r\n';

function makeLimiter(max, windowMs, now = Date.now) {
  const hits = new Map();
  return {
    hit(key) {
      const t = now();
      const arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
      arr.push(t);
      hits.set(key, arr);
      if (hits.size > 10000) for (const [k, v] of hits) if (t - v[v.length - 1] >= windowMs) hits.delete(k);
      return arr.length <= max;
    },
    count(key) { const t = now(); return (hits.get(key) || []).filter((x) => t - x < windowMs).length; },
    reset(key) { hits.delete(key); },
  };
}

const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);

// CSV com aspas (RFC 4180), separador vírgula ou ponto e vírgula (detectado na 1ª linha). Devolve objetos pelo cabeçalho.
function parseCsv(text) {
  const src = String(text || '').replace(/^﻿/, '');
  const sep = (src.split(/\r?\n/)[0].match(/;/g) || []).length > (src.split(/\r?\n/)[0].match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head = [], ...body] = rows.filter((r) => r.some((x) => x.trim()));
  const cols = head.map((h) => h.trim().toLowerCase());
  return body.map((r) => Object.fromEntries(cols.map((c, i) => [c, (r[i] ?? '').replace(/^'(?=[=+\-@])/, '').trim()])));
}

// Lote 6F-2 (G): "confirmados" de uma watch party = "Eu vou" ∪ check-in presencial (a mesma pessoa conta uma vez).
const confirmedSql = (sid = 's.id') => `((SELECT COUNT(*) FROM rsvps r WHERE r.screening_id = ${sid} AND r.status = 'vou')
  + (SELECT COUNT(*) FROM checkins c0 WHERE c0.screening_id = ${sid} AND NOT EXISTS (SELECT 1 FROM rsvps r0 WHERE r0.fan_id = c0.fan_id AND r0.screening_id = ${sid} AND r0.status = 'vou')))`;

module.exports = { confirmedSql, HttpError, fail, normalizePhone, slugify, firstName, firstNameInitial, pubFanName, furiaCaps, cleanEmail, randomToken, hashToken, inviteCode, safeEqual, toCsv, parseCsv, makeLimiter, str };
