'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { start, fanBody } = require('./_helpers');
const { makeToken } = require('../src/checkin');
const { openDb } = require('../src/db');

const SECRET = 'segredo-de-teste';
const light = (over = {}) => ({ name: 'Joana Sobrenomeleve', whatsapp: '(11) 97000-1234', email: 'torcida@teste.com.br', consent_data: true, ...over });

test('entrada leve (RSVP): sem cidade/UF, assume a cidade do local; com cidade, vale a informada', async () => {
  const t = await start();
  try {
    const db = t.app.store.db;
    const v = db.prepare('SELECT id, slug, city, uf, ibge FROM venues ORDER BY id').get();
    const r = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: light() } });
    assert.equal(r.status, 200, r.text);
    const f = db.prepare('SELECT city, uf, ibge, city_assumed FROM fans WHERE whatsapp = ?').get('+5511970001234');
    assert.deepEqual({ ...f }, { city: v.city, uf: v.uf, ibge: v.ibge, city_assumed: 1 });
    const me = (await t.req('/api/me', { headers: { 'x-fan-token': r.json.fan_token } })).json;
    assert.equal(me.city_assumed, true);
    assert.equal(me.pin_visible, false, 'aparecer no mapa continua desligado');

    // Quem informa cidade continua valendo.
    const r2 = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody({ city: 'Recife', uf: 'PE' }) } });
    assert.equal(r2.status, 200, r2.text);
    const f2 = db.prepare('SELECT city, uf, city_assumed FROM fans WHERE whatsapp = ?').get('+5511988776655');
    assert.deepEqual({ ...f2 }, { city: 'Recife', uf: 'PE', city_assumed: 0 });
    // Cidade inválida continua recusada; idade continua obrigatória no primeiro cadastro.
    assert.equal((await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: light({ whatsapp: '11970009999', city: 'Xyzópolis', uf: 'SP' }) } })).status, 400);
    assert.equal((await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, fan: light({ whatsapp: '11970008888' }) } })).status, 400);

    // Segunda vez (aparelho cadastrado): a idade já declarada vale sem reenviar.
    const again = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, status: 'talvez', fan_token: r.json.fan_token } });
    assert.equal(again.status, 200, again.text);
  } finally { await t.close(); }
});

test('entrada leve: local fora do Brasil deixa a cidade nula; /eu completa a cidade e libera o ponto no mapa', async () => {
  const t = await start();
  try {
    const db = t.app.store.db;
    const v = db.prepare('SELECT id, slug FROM venues ORDER BY id').get();
    db.prepare("UPDATE venues SET country = 'PT' WHERE id = ?").run(v.id);
    const r = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: light() } });
    assert.equal(r.status, 200, r.text);
    const tok = { 'x-fan-token': r.json.fan_token };
    const f = db.prepare('SELECT id, city, uf, ibge, city_assumed FROM fans').get();
    assert.deepEqual({ city: f.city, uf: f.uf, ibge: f.ibge, city_assumed: f.city_assumed }, { city: null, uf: null, ibge: null, city_assumed: 0 });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fan_pins WHERE fan_id = ?').get(f.id).n, 0, 'sem cidade, sem ponto');
    assert.equal((await t.req('/api/me/pin', { method: 'PUT', headers: tok, body: { visible: true } })).status, 409);

    assert.equal((await t.req('/api/me/city', { method: 'PUT', headers: tok, body: { city: 'Nada', uf: 'SP' } })).status, 400);
    const c = await t.req('/api/me/city', { method: 'PUT', headers: tok, body: { city: 'curitiba', uf: 'pr' } });
    assert.equal(c.status, 200, c.text);
    assert.deepEqual(c.json, { city: 'Curitiba', uf: 'PR' });
    assert.equal((await t.req('/api/me/pin', { method: 'PUT', headers: tok, body: { visible: true } })).status, 200);
    const me = (await t.req('/api/me', { headers: tok })).json;
    assert.equal(me.city, 'Curitiba');
    assert.equal(me.city_assumed, false);
    assert.equal(me.pin_visible, true);
    assert.equal((await t.req('/api/me/city', { method: 'PUT', headers: { 'x-fan-token': 'falso' }, body: { city: 'Curitiba', uf: 'PR' } })).status, 404);
    // Público continua só com primeiro nome (ranking) e pontos sem identificação.
    assert.doesNotMatch((await t.req('/api/pins')).text, /Sobrenomeleve|970001234/);
  } finally { await t.close(); }
});

test('entrada leve (check-in por QR): sem cadastro, assume a cidade do local', async () => {
  const clock = { t: Date.parse('2026-12-11T12:30:00Z') };
  const t = await start({ now: () => clock.t, checkinSecret: SECRET });
  try {
    const db = t.app.store.db;
    const v = db.prepare('SELECT id, slug, city, uf FROM venues ORDER BY id').get();
    const sid = db.prepare('SELECT id FROM screenings WHERE venue_id = ? AND match_id = 1').get(v.id).id;
    const token = makeToken(SECRET, sid, clock.t).token;
    assert.equal((await t.req('/api/checkin', { method: 'POST', body: { token, fan: light() } })).status, 400, 'idade obrigatória');
    const r = await t.req('/api/checkin', { method: 'POST', body: { token, age_decl: 'menor_acompanhado', fan: light() } });
    assert.equal(r.status, 200, r.text);
    const f = db.prepare('SELECT city, uf, city_assumed FROM fans').get();
    assert.deepEqual({ ...f }, { city: v.city, uf: v.uf, city_assumed: 1 });
  } finally { await t.close(); }
});

test('banco antigo: cidade do torcedor deixa de ser obrigatória sem perder dados', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapa-5a-'));
  const file = path.join(dir, 'old.sqlite');
  try {
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE fans (id INTEGER PRIMARY KEY, name TEXT NOT NULL, whatsapp TEXT NOT NULL UNIQUE, city TEXT NOT NULL, uf TEXT NOT NULL, ibge INTEGER,
      invite_code TEXT NOT NULL UNIQUE, invited_by INTEGER REFERENCES fans(id) ON DELETE SET NULL, token_hash TEXT NOT NULL UNIQUE, consent_data_at TEXT NOT NULL,
      consent_whatsapp_at TEXT, consent_map_at TEXT, age_decl TEXT, age_decl_at TEXT, created_at TEXT NOT NULL DEFAULT 'x');
      INSERT INTO fans (name, whatsapp, city, uf, invite_code, token_hash, consent_data_at) VALUES ('Ana Antiga', '+5511900000001', 'Recife', 'PE', 'AAAA1', 'h1', 't');`);
    old.close();
    const db = openDb(file);
    const cols = db.prepare("SELECT name, \"notnull\" AS nn FROM pragma_table_info('fans')").all();
    assert.equal(cols.find((c) => c.name === 'city').nn, 0);
    assert.equal(cols.find((c) => c.name === 'uf').nn, 0);
    assert.ok(cols.some((c) => c.name === 'city_assumed'));
    assert.equal(db.prepare('SELECT city FROM fans').get().city, 'Recife');
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
    db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
