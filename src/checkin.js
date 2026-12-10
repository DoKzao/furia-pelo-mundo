'use strict';
// Token de check-in: HMAC(segredo, screening + janela de 60 s). O QR troca a cada janela;
// aceitamos a janela atual e a anterior para quem escaneou na virada.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const WINDOW_MS = 60e3;
const TOKEN_RE = /^(\d{1,10})\.([0-9a-z]{1,12})\.([A-Za-z0-9_-]{22})$/;

const sign = (secret, screeningId, w) =>
  crypto.createHmac('sha256', secret).update(`checkin.${screeningId}.${w}`).digest('base64url').slice(0, 22);

function makeToken(secret, screeningId, now = Date.now()) {
  const w = Math.floor(now / WINDOW_MS);
  return { token: `${screeningId}.${w.toString(36)}.${sign(secret, screeningId, w)}`, expires_in: Math.ceil(((w + 1) * WINDOW_MS - now) / 1000) };
}

function verifyToken(secret, token, now = Date.now()) {
  const m = TOKEN_RE.exec(String(token || ''));
  if (!m) return { ok: false, reason: 'código inválido' };
  const screeningId = Number(m[1]), w = parseInt(m[2], 36), cur = Math.floor(now / WINDOW_MS);
  const good = Buffer.from(sign(secret, screeningId, w)), got = Buffer.from(m[3]);
  if (good.length !== got.length || !crypto.timingSafeEqual(good, got)) return { ok: false, reason: 'código inválido' };
  if (w > cur || cur - w > 1) return { ok: false, reason: 'código expirado; escaneie o QR de novo' };
  return { ok: true, screeningId };
}

// CHECKIN_SECRET do ambiente; senão, gera um e guarda em data/checkin.secret.
function loadSecret(dbPath) {
  if (process.env.CHECKIN_SECRET) return process.env.CHECKIN_SECRET;
  if (!dbPath || dbPath === ':memory:') return crypto.randomBytes(32).toString('hex');
  const file = path.join(path.dirname(dbPath), 'checkin.secret');
  try { return fs.readFileSync(file, 'utf8').trim(); } catch {}
  const s = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, s, { mode: 0o600 });
  return s;
}

module.exports = { makeToken, verifyToken, loadSecret, TOKEN_RE, WINDOW_MS };
