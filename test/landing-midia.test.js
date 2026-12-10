'use strict';
// 09/12/2026: mídia da página de entrada vinda do config (acervo FURIA): vídeo horizontal, leve e vertical, fotos com versão grande.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLanding } = require('../src/landing');

test('landing: config com vídeo vertical/leve e fotos com versão grande; upload do admin continua tendo prioridade', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmid-'));
  const cfg = path.join(dir, 'landing.json');
  fs.writeFileSync(cfg, JSON.stringify({
    video_topo: { url: '/uploads/landing-fpm/h.mp4', url_leve: '/uploads/landing-fpm/h-sm.mp4', poster: '/uploads/landing-fpm/h.jpg',
      url_vertical: '/uploads/landing-fpm/v.mp4', poster_vertical: '/uploads/landing-fpm/v.jpg', legenda: 'Torcida', credito: 'Acervo FURIA' },
    fotos: [{ url: '/uploads/landing-fpm/a-sm.webp', url_grande: '/uploads/landing-fpm/a.webp', legenda: 'Watch party', credito: 'Acervo FURIA' }],
    rodape: {},
  }));
  const rows = [];
  const fakeDb = { prepare: (sql) => ({ all: () => (/landing_media/.test(sql) ? rows : []), get: () => ({ n: 0, m: 0 }), run: () => ({}) }) };
  const store = { db: fakeDb, now: () => Date.now(), onlineNext: () => new Map(), nextMatch: () => null, audit() {}, tx: (f) => f() };
  const L = createLanding({ store, uploadDir: dir, configFile: cfg, strip: { jpeg: (b) => b, webp: (b) => b } });
  const m = L.publicData('esports').media;
  assert.equal(m.video.url_vertical, '/uploads/landing-fpm/v.mp4');
  assert.equal(m.video.poster_vertical, '/uploads/landing-fpm/v.jpg');
  assert.equal(m.video.url_leve, '/uploads/landing-fpm/h-sm.mp4');
  assert.equal(m.fotos[0].url_grande, '/uploads/landing-fpm/a.webp');
  assert.equal(m.fotos[0].credit, 'Acervo FURIA');
  // upload do admin (landing_media) vale primeiro
  rows.push({ id: 1, kind: 'foto', file: 'x.jpg', poster: null, caption: 'Admin', credit: null, sort_order: 1 });
  const m2 = L.publicData('esports').media;
  assert.equal(m2.video, null);
  assert.equal(m2.fotos[0].caption, 'Admin');
  const js = fs.readFileSync(path.join(__dirname, '..', 'web', 'js', 'landing.js'), 'utf8');
  assert.match(js, /orientation: portrait/);
  assert.match(js, /url_vertical/);
});
