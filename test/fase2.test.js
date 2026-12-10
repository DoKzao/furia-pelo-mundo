'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, fanBody } = require('./_helpers');
const { makeToken, verifyToken, WINDOW_MS } = require('../src/checkin');
const { findCity, fuzzPoint, distanceM } = require('../src/geo');

const SECRET = 'segredo-de-teste';
const KICKOFF = Date.parse('2026-12-11T12:00:00Z'); // jogo 1 do seed

async function startAt(iso) {
  const clock = { t: Date.parse(iso) };
  const t = await start({ now: () => clock.t, checkinSecret: SECRET });
  const db = t.app.store.db;
  t.clock = clock;
  t.sid = (venueSlug, matchId = 1) => db.prepare('SELECT s.id FROM screenings s JOIN venues v ON v.id = s.venue_id WHERE v.slug = ? AND s.match_id = ?').get(venueSlug, matchId).id;
  t.venues = db.prepare('SELECT id, slug, city, uf FROM venues ORDER BY id').all();
  t.checkin = (body) => t.req('/api/checkin', { method: 'POST', body });
  t.newFan = (i, over = {}) => fanBody({ name: `Fã${i} Teste`, whatsapp: `1193333${String(i).padStart(4, '0')}`, ...over });
  t.ledger = (sql, ...a) => db.prepare(sql).all(...a).map((r) => ({ ...r }));
  return t;
}

test('token de check-in: janela, assinatura e formato', () => {
  const now = KICKOFF;
  const { token } = makeToken(SECRET, 7, now);
  assert.deepEqual(verifyToken(SECRET, token, now), { ok: true, screeningId: 7 });
  assert.equal(verifyToken(SECRET, token, now + WINDOW_MS).ok, true, 'janela anterior ainda vale');
  assert.equal(verifyToken(SECRET, token, now + 2 * WINDOW_MS).ok, false, 'duas janelas depois expira');
  assert.equal(verifyToken(SECRET, token, now - WINDOW_MS).ok, false, 'token do futuro não vale');
  assert.equal(verifyToken('outro-segredo', token, now).ok, false);
  const [, w, sig] = token.split('.');
  assert.equal(verifyToken(SECRET, `8.${w}.${sig}`, now).ok, false, 'trocar o screening (outro local) invalida');
  assert.equal(verifyToken(SECRET, 'lixo', now).ok, false);
});

test('check-in: janela de 1 h antes a 3 h depois, reuso, jogo errado e outro local', async () => {
  const t = await startAt('2026-12-11T10:30:00Z');
  try {
    const [a, b] = t.venues;
    const tokA = () => makeToken(SECRET, t.sid(a.slug), t.clock.t).token;
    const fan = t.newFan(1);

    let r = await t.checkin({ token: tokA(), age_decl: 'maior', fan });
    assert.equal(r.status, 409, 'antes de 1 h do início');
    assert.equal(t.ledger('SELECT * FROM fans').length, 0, 'nada gravado fora da janela');

    t.clock.t = KICKOFF + 3 * 3600e3 + 60e3;
    assert.equal((await t.checkin({ token: tokA(), age_decl: 'maior', fan })).status, 409, 'depois de 3 h');

    t.clock.t = KICKOFF - 3600e3 + 1000;
    r = await t.checkin({ token: tokA(), age_decl: 'maior', fan });
    assert.equal(r.status, 200);
    const ft = r.json.fan_token;
    assert.equal(r.json.points, 5);

    assert.equal((await t.checkin({ token: tokA(), fan_token: ft })).status, 409, 'reuso: um check-in por fã por jogo');
    const tokB = makeToken(SECRET, t.sid(b.slug), t.clock.t).token;
    assert.equal((await t.checkin({ token: tokB, fan_token: ft })).status, 409, 'nem em outro local no mesmo jogo');

    const tokMatch2 = makeToken(SECRET, t.sid(a.slug, 2), t.clock.t).token;
    assert.equal((await t.checkin({ token: tokMatch2, fan_token: ft })).status, 409, 'jogo errado: fora da janela do jogo 2');

    const [, w, sig] = tokA().split('.');
    const forged = `${t.sid(b.slug)}.${w}.${sig}`;
    assert.equal((await t.checkin({ token: forged, age_decl: 'maior', fan: t.newFan(2) })).status, 401, 'token de outro local');

    const old = makeToken(SECRET, t.sid(a.slug), t.clock.t - 3 * WINDOW_MS).token;
    assert.equal((await t.checkin({ token: old, age_decl: 'maior', fan: t.newFan(3) })).status, 401, 'QR velho');

    assert.equal(t.ledger('SELECT * FROM checkins').length, 1);
    assert.deepEqual(t.ledger("SELECT reason, value FROM points_ledger WHERE reason = 'checkin'"), [{ reason: 'checkin', value: 5 }]);
  } finally { await t.close(); }
});

test('link mágico do capitão: gerar, usar, revogar', async () => {
  const t = await startAt('2026-12-11T12:10:00Z');
  try {
    const cookie = await t.login();
    const v = t.venues[0];
    const gen = async () => {
      const r = await t.req(`/api/admin/venues/${v.id}/host-link`, { method: 'POST', body: {}, cookie });
      assert.equal(r.status, 201);
      return new URL(r.json.url).hash.slice(3);
    };
    const host = (tok, p = '/api/host', o = {}) => t.req(p, { ...o, headers: { 'x-host-token': tok } });

    const tok1 = await gen();
    assert.equal(t.ledger('SELECT * FROM host_links WHERE token_hash = ?', tok1).length, 0, 'só o hash no banco');
    assert.equal((await host(tok1)).status, 200);
    assert.equal((await host(undefined)).status, 401);

    const tok2 = await gen();
    assert.equal((await host(tok1)).status, 401, 'link antigo revogado ao gerar outro');
    assert.equal((await host(tok2)).status, 200);

    // Capitão: apelido, confirmados com primeiro nome + inicial, QR válido.
    await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody() } });
    assert.equal((await host(tok2, '/api/host/venue', { method: 'PATCH', body: { nickname: 'Bonde da Pantera', status: 'aprovado', badge: 'oficial' } })).status, 200);
    const view = (await host(tok2)).json;
    assert.equal(view.venue.nickname, 'Bonde da Pantera');
    assert.equal(t.ledger('SELECT badge FROM venues WHERE id = ?', v.id)[0].badge, 'nenhum', 'capitão não muda selo');
    assert.deepEqual(view.games[0].attendees, [{ name: 'Mariana S.', checked_in: false }]);
    const qr = await host(tok2, '/api/host/qr?screening=' + view.games[0].screening_id);
    assert.equal(qr.status, 200);
    assert.equal(verifyToken(SECRET, qr.json.token, t.clock.t).screeningId, view.games[0].screening_id);
    const other = t.sid(t.venues[1].slug);
    assert.equal((await host(tok2, '/api/host/qr?screening=' + other)).status, 404, 'QR de outro local não');

    // Fechar um jogo deixa o local no mapa, mas offline naquele jogo (regra de 09/12/2026): sem presença até reabrir.
    assert.equal((await host(tok2, '/api/host/games/2', { method: 'PUT', body: { open: false } })).status, 200);
    assert.equal((await t.req('/api/venues?match=2')).json.find((x) => x.id === v.id).open, false);
    assert.equal((await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 2, age_decl: 'maior', fan: fanBody({ whatsapp: '11955550000' }) } })).status, 404);
    await host(tok2, '/api/host/games/2', { method: 'PUT', body: { open: true, opens_at: '19:30' } });
    assert.equal((await t.req('/api/venues?match=2')).json.find((x) => x.id === v.id).open, true);

    assert.equal((await t.req(`/api/admin/venues/${v.id}/host-link`, { method: 'DELETE', body: {}, cookie })).status, 200);
    assert.equal((await host(tok2)).status, 401, 'revogado não entra');

    const p = await t.req('/api/venues', { method: 'POST', body: require('./_helpers').venueBody() });
    const pend = t.ledger('SELECT id FROM venues WHERE slug = ?', p.json.slug)[0].id;
    assert.equal((await t.req(`/api/admin/venues/${pend}/host-link`, { method: 'POST', body: {}, cookie })).status, 409, 'pendente não recebe link');
    const actions = t.app.store.auditLog().map((l) => l.actor + ':' + l.action);
    assert.ok(actions.includes(`host:${v.id}:screening.set`) && actions.includes('admin:host_link.revoke'));
  } finally { await t.close(); }
});

test('convite pontua só quando o convidado faz check-in', async () => {
  const t = await startAt('2026-12-11T12:30:00Z');
  try {
    const v = t.venues[0];
    const a = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: t.newFan(1) } });
    const code = a.json.fan.invite_code;
    const b = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: t.newFan(2, { invite: code }) } });
    assert.equal(b.status, 200);
    const inviterPts = () => t.ledger("SELECT value FROM points_ledger l JOIN fans f ON f.id = l.fan_id WHERE f.invite_code = ? AND l.reason = 'invite_checkin'", code);
    assert.equal(inviterPts().length, 0, 'confirmação do convidado não pontua quem convidou');
    const meA = async () => (await t.req('/api/me', { headers: { 'x-fan-token': a.json.fan_token } })).json;
    assert.equal((await meA()).points, 1);
    assert.equal((await meA()).friends, 1);

    await t.checkin({ token: makeToken(SECRET, t.sid(v.slug), t.clock.t).token, fan_token: b.json.fan_token });
    assert.deepEqual(inviterPts(), [{ value: 3 }]);
    assert.equal((await meA()).points, 4);
    assert.equal((await meA()).friends_checked_in, 1);

    // Trocar para "desisti" anula o ponto de confirmação.
    await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, status: 'desisti', fan_token: a.json.fan_token } });
    assert.equal((await meA()).points, 3);
  } finally { await t.close(); }
});

test('ranking: colunas separadas, proporcional com mínimo, anulação e pontos do capitão', async () => {
  const t = await startAt('2026-12-11T12:30:00Z');
  try {
    const sp = t.venues.find((v) => v.uf === 'SP'), pe = t.venues.find((v) => v.uf === 'PE');
    let i = 0;
    const doCheckin = (v) => t.checkin({ token: makeToken(SECRET, t.sid(v.slug), t.clock.t).token, age_decl: 'maior', fan: t.newFan(++i) });
    for (let k = 0; k < 5; k++) assert.equal((await doCheckin(sp)).status, 200);
    await doCheckin(pe);
    await t.req('/api/rsvp', { method: 'POST', body: { venue: pe.slug, match_id: 1, age_decl: 'maior', fan: t.newFan(99) } });
    await t.req('/api/rsvp', { method: 'POST', body: { venue: pe.slug, match_id: 1, age_decl: 'maior', fan: t.newFan(98) } });

    const venues = (await t.req('/api/ranking?tab=venues&period=match&match=1')).json.rows;
    assert.deepEqual(venues.map((r) => [r.slug, r.checkins, r.confirmations]), [[sp.slug, 5, 0], [pe.slug, 1, 2]]);

    const total = (await t.req('/api/ranking?tab=cities')).json.rows;
    assert.equal(total[0].city, 'São Paulo');
    let prop = (await t.req('/api/ranking?tab=cities&mode=prop')).json;
    assert.equal(prop.min_checkins, 5);
    assert.deepEqual(prop.rows.map((r) => r.city), ['São Paulo'], 'Recife fica fora com 1 check-in');
    const spPop = findCity('São Paulo', 'SP').pop;
    assert.equal(prop.rows[0].checkins_per_100k, Math.round((5e5 / spPop) * 100) / 100);

    const cookie = await t.login();
    await t.req('/api/admin/points-config', { method: 'PUT', body: { ranking_min_checkins: 1 }, cookie });
    prop = (await t.req('/api/ranking?tab=cities&mode=prop')).json;
    assert.deepEqual(prop.rows.map((r) => r.city), ['Recife', 'São Paulo'], 'cidade menor ganha no proporcional');
    const states = (await t.req('/api/ranking?tab=states&mode=prop')).json.rows;
    assert.deepEqual(states.map((s) => s.uf).sort(), ['PE', 'SP']);
    assert.ok(states[0].checkins_per_100k >= states[1].checkins_per_100k);
    assert.equal((await t.req('/api/ranking?tab=venues&period=match')).status, 400);

    // Capitão ganha 10 quando o jogo exibido chega a 5 check-ins (uma vez só).
    assert.deepEqual(t.ledger("SELECT value, venue_id FROM points_ledger WHERE reason = 'host_screening'"), [{ value: 10, venue_id: sp.id }]);

    // Anular um check-in tira do ranking e vai para o log.
    const entry = t.ledger("SELECT id FROM points_ledger WHERE reason = 'checkin' AND venue_id = ? LIMIT 1", sp.id)[0];
    assert.equal((await t.req(`/api/admin/ledger/${entry.id}/void`, { method: 'POST', body: { reason: 'fraude' }, cookie })).status, 200);
    assert.equal((await t.req(`/api/admin/ledger/${entry.id}/void`, { method: 'POST', body: {}, cookie })).status, 409);
    const after = (await t.req('/api/ranking?tab=venues')).json.rows.find((r) => r.slug === sp.slug);
    assert.equal(after.checkins, 4);
    assert.ok(t.app.store.auditLog().some((l) => l.action === 'ledger.void' && l.details.includes('fraude')));
    const csv = await t.req('/api/admin/export/points.csv', { cookie });
    assert.equal(csv.status, 200);
    assert.match(csv.text, /fan_id,name,whatsapp/);
  } finally { await t.close(); }
});

test('pino do torcedor: 1 a 3 km do centróide, nunca exato, só com visible=1', async () => {
  for (let k = 0; k < 2000; k++) {
    const p = fuzzPoint(-23.5329, -46.6395);
    const d = distanceM({ lat: -23.5329, lng: -46.6395 }, p);
    assert.ok(d >= 990 && d <= 3010, `distância ${d}`);
  }
  const t = await startAt('2026-12-09T12:00:00Z');
  try {
    const v = t.venues[0];
    const r = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody() } });
    const c = findCity('São Paulo', 'SP');
    const pin = t.ledger('SELECT * FROM fan_pins')[0];
    assert.equal(pin.visible, 0, 'padrão invisível');
    assert.ok(pin.lat !== c.lat || pin.lng !== c.lng);
    const d = distanceM(c, pin);
    assert.ok(d >= 990 && d <= 3010);
    assert.deepEqual((await t.req('/api/pins')).json, []);

    const h = { 'x-fan-token': r.json.fan_token };
    await t.req('/api/me/pin', { method: 'PUT', body: { visible: true }, headers: h });
    const pins = (await t.req('/api/pins')).json;
    assert.equal(pins.length, 1);
    assert.deepEqual(Object.keys(pins[0]), ['lat', 'lng']);
    assert.ok(distanceM(c, pins[0]) >= 980);
    assert.equal((await t.req('/api/me', { headers: h })).json.pin_visible, true);
    await t.req('/api/me/pin', { method: 'PUT', body: { visible: false }, headers: h });
    assert.deepEqual((await t.req('/api/pins')).json, []);

    // Consentimento "aparecer no mapa" no cadastro liga o pino.
    await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: t.newFan(5, { consent_map: true }) } });
    assert.equal((await t.req('/api/pins')).json.length, 1);
    assert.equal(t.ledger('SELECT COUNT(*) AS n FROM fan_pins WHERE visible = 1')[0].n, 1);
  } finally { await t.close(); }
});
