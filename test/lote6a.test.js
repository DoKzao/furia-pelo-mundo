'use strict';
// Lote 6A: Toca é o lugar, {coletivo} é a gente.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { start, venueBody, fanBody } = require('./_helpers');
const { makeToken } = require('../src/checkin');
const { createStore } = require('../src/store');

const T0 = Date.parse('2026-12-11T12:30:00Z'); // durante o jogo 1 (check-in aberto)
const DAY = 86400e3;

async function setup(opts = {}) {
  const box = { clock: T0 };
  const t = await start({ now: () => box.clock, checkinSecret: 's', rsvpLimit: 1000, ...opts });
  const cookie = await t.login();
  const db = t.app.store.db;
  const admin = (p, method = 'GET', body) => t.req(p, { method, cookie, body: method === 'GET' ? undefined : body ?? {} });
  async function venue(name) {
    const r = await t.req('/api/venues', { method: 'POST', body: venueBody({ name }) });
    const id = db.prepare('SELECT id FROM venues WHERE slug = ?').get(r.json.slug).id;
    await admin('/api/admin/venues/' + id, 'PATCH', { status: 'aprovado' });
    return { id, slug: r.json.slug };
  }
  async function torcida(body) {
    const r = await admin('/api/admin/torcidas', 'POST', { city: 'Campinas', uf: 'SP', ...body });
    assert.equal(r.status, 201, r.text);
    return r.json;
  }
  const join = (slug, body, token) => t.req(`/api/torcidas/${slug}/entrar`, { method: 'POST', headers: token ? { 'x-fan-token': token } : {}, body });
  let n = 0;
  async function newFan(slug, oficial = true) {
    n++;
    const r = await join(slug, { oficial, age_decl: 'maior', fan: fanBody({ name: `Pessoa${n} Sobrenome`, whatsapp: `(11) 97000-${String(1000 + n)}` }) });
    assert.equal(r.status, 200, r.text);
    return r.json.fan_token;
  }
  const sid = (venueId, matchId) => db.prepare('SELECT id FROM screenings WHERE venue_id = ? AND match_id = ?').get(venueId, matchId).id;
  const checkin = (venueId, matchId, token) => t.req('/api/checkin', { method: 'POST', body: { token: makeToken('s', sid(venueId, matchId), box.clock).token, fan_token: token, age_decl: 'maior' } });
  const pub = async (slug) => (await t.req('/api/torcidas/' + slug)).json;
  return { t, box, cookie, db, admin, venue, torcida, join, newFan, checkin, sid, pub };
}

test('migração: local com apelido vira torcida aprovada com sede e Capitão; rodar de novo não duplica; sem apelido não vira', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapa-6a-'));
  const file = path.join(dir, 'velho.sqlite');
  try {
    // Banco "antigo": sem as tabelas e colunas do Lote 6A.
    let s = createStore(file);
    s.db.exec(`DROP TABLE collective_events; DROP TABLE collective_posts; DROP TABLE collective_feats; DROP TABLE captain_links; DROP TABLE captains; DROP TABLE collective_requests; DROP TABLE collective_members; DROP TABLE collective_seats; DROP TABLE collectives;
      ALTER TABLE venues DROP COLUMN partner_open; ALTER TABLE venues DROP COLUMN sponsor_name; ALTER TABLE fans DROP COLUMN official_changes; ALTER TABLE fans DROP COLUMN last_official_id;`);
    const ins = s.db.prepare(`INSERT INTO venues (slug, name, nickname, type, address, city, uf, ibge, lat, lng, status, is_demo, not_residence_at, fronts)
      VALUES (?, ?, ?, 'bar', 'Rua X, 1', 'Campinas', 'SP', 3509502, -22.9, -47.06, 'aprovado', ?, '2026-01-01', 'esports,futebol')`);
    const a = ins.run('bar-a', 'Bar A', 'Turma do Bar A', 0).lastInsertRowid;
    ins.run('bar-b', 'Bar B', null, 0);
    const c = ins.run('bar-c', 'Bar C', 'Exemplo Turma', 1).lastInsertRowid;
    s.db.prepare("INSERT INTO hosts (venue_id, name, whatsapp, consent_data_at) VALUES (?, 'Carlos Primeiro', '+5511911112222', 'x'), (?, 'Bia Segunda', '+5511933334444', 'x')").run(a, a);
    s.close();

    s = createStore(file);
    const rows = s.db.prepare("SELECT * FROM collectives ORDER BY id").all();
    assert.equal(rows.length, 2, 'só os locais com apelido');
    const ta = rows.find((r) => r.name === 'Turma do Bar A');
    assert.equal(ta.status, 'aprovado'); assert.equal(ta.source, 'migracao'); assert.equal(ta.seat_venue_id, Number(a)); assert.equal(ta.is_demo, 0);
    assert.equal(ta.fronts, 'esports,futebol');
    const caps = s.db.prepare('SELECT * FROM captains WHERE collective_id = ?').all(ta.id);
    assert.deepEqual(caps.map((k) => k.name), ['Carlos Primeiro'], 'o primeiro responsável vira Capitão');
    assert.equal(ta.leader_captain_id, caps[0].id);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM collective_seats WHERE collective_id = ? AND until_at IS NULL').get(ta.id).n, 1);
    assert.equal(rows.find((r) => r.name === 'Exemplo Turma').is_demo, 1);
    assert.equal(s.db.prepare('SELECT seat_venue_id FROM collectives WHERE name = ?').get('Exemplo Turma').seat_venue_id, Number(c));
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM collective_members').get().n, 0, 'não cria membros');
    assert.equal(s.db.prepare('SELECT partner_open FROM venues WHERE id = ?').get(a).partner_open, 0, 'parceria fechada no banco antigo');
    s.close();

    s = createStore(file);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM collectives').get().n, 2, 'rodar de novo não duplica');
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM captains').get().n, 1, 'local sem responsável fica sem Capitão');
    s.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('seed: exemplos com apelido viram torcidas de exemplo; criar torcida fica pendente até o admin aprovar', async () => {
  const s = await setup();
  const { t, admin, venue } = s;
  try {
    const demo = (await t.req('/api/torcidas')).json;
    assert.deepEqual(demo.map((c) => c.name).sort(), ['Bonde do Recife', 'Furiosos de Minas', 'Pantera Paulista']);
    assert.ok(demo.every((c) => c.is_demo && c.seat));
    const v = await venue('Bar Sede');
    const body = { name: 'Bonde de Campinas', city: 'Campinas', uf: 'SP', fronts: ['esports'], seat: v.slug, captain: { name: 'Lia Capita', whatsapp: '(19) 98888-1111', consent_data: true } };
    assert.equal((await t.req('/api/torcidas', { method: 'POST', body: { ...body, name: 'AB' } })).status, 400, 'nome 3 a 60');
    assert.equal((await t.req('/api/torcidas', { method: 'POST', body: { ...body, captain: { ...body.captain, consent_data: false } } })).status, 400, 'aceite');
    assert.equal((await t.req('/api/torcidas', { method: 'POST', body: { ...body, seat: 'nao-existe' } })).status, 400, 'sede inválida');
    const r = await t.req('/api/torcidas', { method: 'POST', body });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json.status, 'pendente');
    assert.ok(!(await t.req('/api/torcidas')).json.some((c) => c.slug === r.json.slug), 'pendente fora da lista');
    assert.equal((await t.req('/api/torcidas/' + r.json.slug)).status, 404);
    assert.equal((await t.req('/torcida/' + r.json.slug)).status, 404);
    const id = (await admin('/api/admin/torcidas?status=pendente')).json.find((c) => c.slug === r.json.slug).id;
    assert.equal((await admin('/api/admin/torcidas/' + id, 'PATCH', { status: 'aprovado' })).status, 200);
    assert.ok((await t.req('/api/torcidas?frente=esports&uf=SP&q=campinas')).json.some((c) => c.slug === r.json.slug));
    assert.equal((await t.req('/api/torcidas?frente=futebol')).json.some((c) => c.slug === r.json.slug), false, 'filtra por frente');
    // Lote 6D: "Torcidas" virou "Comunidades"; a rota antiga responde 301 para a nova.
    assert.equal((await t.req('/comunidade/' + r.json.slug)).status, 200);
    const old = await t.req('/torcida/' + r.json.slug);
    assert.equal(old.status, 301); assert.equal(old.headers.get('location'), '/comunidade/' + r.json.slug);
    const one = await s.pub(r.json.slug);
    assert.equal(one.seat.slug, v.slug);
    assert.deepEqual(one.leaders, [{ name: 'Lia', role: 'lider' }]);
    assert.deepEqual((await t.req('/api/venues/' + v.slug)).json.torcidas, [{ slug: r.json.slug, name: 'Bonde de Campinas' }]);
    assert.ok((await t.req('/api/admin/log', { cookie: s.cookie })).json.some((l) => l.action === 'collective.update'));
  } finally { await s.t.close(); }
});

test('membros: participante e oficial; segunda oficial ao mesmo tempo é recusada; troca uma vez; a segunda dá 409; admin troca', async () => {
  const s = await setup();
  const { t, admin, torcida, join, newFan, db } = s;
  try {
    const [a, b, c] = [await torcida({ name: 'Torcida A' }), await torcida({ name: 'Torcida B' }), await torcida({ name: 'Torcida C' })];
    const tok = await newFan(a.slug, false);
    const h = { 'x-fan-token': tok };
    assert.equal((await s.pub(a.slug)).counts.participante, 1);
    assert.equal((await join(b.slug, { oficial: true }, tok)).json.status, 'aspirante');
    const dup = await join(a.slug, { oficial: true }, tok);
    assert.equal(dup.status, 409, 'segunda oficial ao mesmo tempo');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM collective_members WHERE official = 1').get().n, 1);
    const ch = await t.req('/api/me/torcida-oficial', { method: 'PUT', headers: h, body: { slug: a.slug } });
    assert.equal(ch.status, 200, ch.text);
    assert.equal(ch.json.official_changes, 1);
    const again = await t.req('/api/me/torcida-oficial', { method: 'PUT', headers: h, body: { slug: c.slug } });
    assert.equal(again.status, 409);
    assert.equal(again.json.error, 'Você já trocou de comunidade oficial uma vez. Para trocar de novo, fale com a organização.');
    const me = (await t.req('/api/me', { headers: h })).json.torcidas;
    assert.deepEqual(me.list.map((x) => [x.slug, x.official, x.status]), [[a.slug, true, 'aspirante'], [b.slug, false, 'participante']]);
    // Admin troca sem limite (vai para o log).
    const fid = db.prepare('SELECT fan_id FROM collective_members WHERE official = 1').get().fan_id;
    assert.equal((await admin(`/api/admin/torcidas/${c.id}/oficial`, 'PUT', { fan_id: fid })).status, 200);
    assert.equal(db.prepare('SELECT c.slug FROM collective_members m JOIN collectives c ON c.id = m.collective_id WHERE m.official = 1').get().slug, c.slug);
    assert.ok((await admin('/api/admin/log')).json.some((l) => l.action === 'collective.official'));
    const members = (await admin(`/api/admin/torcidas/${c.id}/membros`)).json;
    assert.equal(members[0].name, 'Pessoa1 Sobrenome');
    assert.match(members[0].phone, /•/, 'telefone mascarado no admin');
    // Sair da oficial e escolher outra depois conta como troca.
    const tok2 = await newFan(a.slug, true);
    assert.equal((await t.req(`/api/torcidas/${a.slug}/entrar`, { method: 'DELETE', headers: { 'x-fan-token': tok2 } })).status, 200);
    assert.equal((await join(b.slug, { oficial: true }, tok2)).status, 200);
    assert.equal((await t.req('/api/me/torcida-oficial', { method: 'PUT', headers: { 'x-fan-token': tok2 }, body: { slug: c.slug } })).status, 409);
    // Entrar não dá ponto.
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM points_ledger').get().n, 0);
  } finally { await s.t.close(); }
});

test('status e nível: efetivo só com check-in válido na sede da data; anulado não conta; assíduo com 3 e 90 dias; nível sobe', async () => {
  const s = await setup();
  const { t, admin, venue, torcida, newFan, checkin, db, box } = s;
  try {
    const sede = await venue('Bar Sede'), outro = await venue('Bar Outro');
    const tc = await torcida({ name: 'Torcida Status', seat: sede.slug });
    const tok = await newFan(tc.slug);
    const st = async () => (await t.req('/api/me', { headers: { 'x-fan-token': tok } })).json.torcidas.list[0].status;
    assert.equal(await st(), 'aspirante');
    // Check-in em local que não era sede na data não conta, nem depois que vira sede.
    const tok2 = await newFan(tc.slug);
    assert.equal((await checkin(outro.id, 1, tok2)).status, 200);
    assert.equal((await t.req('/api/me', { headers: { 'x-fan-token': tok2 } })).json.torcidas.list[0].status, 'aspirante');
    // Check-in na sede: efetivo. Anulado: volta a aspirante.
    assert.equal((await checkin(sede.id, 1, tok)).status, 200);
    assert.equal(await st(), 'efetivo');
    const cid = db.prepare('SELECT c.id FROM checkins c JOIN screenings s ON s.id = c.screening_id WHERE s.venue_id = ?').get(sede.id).id;
    const lid = db.prepare("SELECT id FROM points_ledger WHERE ref = ?").get(`checkin:${cid}`).id;
    assert.equal((await admin(`/api/admin/ledger/${lid}/void`, 'POST', { reason: 'teste' })).status, 200);
    assert.equal(await st(), 'aspirante');
    // Desfaz a anulação (direto no banco) e soma os jogos 2 e 3: três check-ins válidos, mas assíduo só com 90 dias de oficial.
    db.prepare("UPDATE points_ledger SET voided_at = NULL WHERE id = ?").run(lid);
    box.clock = Date.parse('2026-12-12T12:30:00Z'); assert.equal((await checkin(sede.id, 2, tok)).status, 200);
    box.clock = Date.parse('2026-12-13T12:30:00Z'); assert.equal((await checkin(sede.id, 3, tok)).status, 200);
    assert.equal(await st(), 'efetivo', '3 check-ins mas só 2 dias de oficial');
    box.clock = T0 + 91 * DAY;
    assert.equal(await st(), 'assiduo');
    // Troca de sede para o outro local: o check-in antigo do tok2 (feito antes de virar sede) segue sem contar.
    await admin(`/api/admin/torcidas/${tc.id}`, 'PATCH', { seat: outro.slug });
    assert.equal((await t.req('/api/me', { headers: { 'x-fan-token': tok2 } })).json.torcidas.list[0].status, 'aspirante');
    // Os check-ins do tok na sede antiga continuam valendo (era a sede na data).
    assert.equal(await st(), 'assiduo');
    // Nível sobe com os efetivos (faixas e nomes lidos do config/torcidas.json).
    const NV = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'torcidas.json'), 'utf8')).niveis;
    const nivel = (n) => NV.filter((x) => x.min <= n).pop();
    const p0 = await s.pub(tc.slug);
    assert.equal(p0.level.id, nivel(p0.counts.efetivo + p0.counts.assiduo).id);
    const fan = db.prepare('INSERT INTO fans (name, whatsapp, invite_code, token_hash, consent_data_at) VALUES (?, ?, ?, ?, ?)');
    const mem = db.prepare("INSERT INTO collective_members (collective_id, fan_id, official, joined_at, official_at) VALUES (?, ?, 1, '2026-12-11T00:00:00Z', '2026-12-11T00:00:00Z')");
    const ck = db.prepare("INSERT INTO checkins (fan_id, screening_id, match_id, at, method) VALUES (?, ?, 1, '2026-12-11T12:30:00.000Z', 'qr')");
    for (let i = 0; i < 9; i++) {
      const id = fan.run(`Extra${i} X`, `+55119500000${i}`, `EXT${i}`, `h${i}`, 'x').lastInsertRowid;
      mem.run(tc.id, id); ck.run(id, s.sid(sede.id, 1));
    }
    const p = await s.pub(tc.slug);
    assert.equal(p.counts.efetivo + p.counts.assiduo, 10);
    assert.equal(p.level.id, nivel(10).id);
    assert.equal(p.level.nome, nivel(10).nome);
    assert.notEqual(nivel(10).id, p0.level.id, 'o nível sobe');
  } finally { await s.t.close(); }
});

test('sede: pedido do Capitão aprovado fecha a anterior no histórico; uma Toca com duas torcidas', async () => {
  const s = await setup();
  const { t, admin, venue, torcida, db } = s;
  try {
    const v1 = await venue('Bar Um'), v2 = await venue('Bar Dois');
    const a = await torcida({ name: 'Torcida Um', seat: v1.slug, captain: { name: 'Caio Capitao', whatsapp: '(11) 96000-0001' } });
    await torcida({ name: 'Torcida Dois', seat: v2.slug });
    const capId = db.prepare('SELECT id FROM captains WHERE collective_id = ?').get(a.id).id;
    const tok = new URL((await admin(`/api/admin/torcidas/capitaes/${capId}/link`, 'POST')).json.url).hash.slice(3);
    const h = { 'x-host-token': tok };
    assert.equal((await t.req('/api/host/torcida/sede', { method: 'POST', headers: h, body: { venue: v1.slug } })).status, 409, 'já é a sede');
    assert.equal((await t.req('/api/host/torcida/sede', { method: 'POST', headers: h, body: { venue: v2.slug } })).status, 201);
    assert.equal((await t.req('/api/host', { headers: h })).json.torcida.seat_request.venue, 'Bar Dois');
    const reqs = (await admin('/api/admin/torcidas/solicitacoes')).json;
    assert.equal(reqs.length, 1); assert.equal(reqs[0].kind, 'sede');
    assert.ok((await admin('/api/admin/health')).json.items.find((i) => i.key === 'torcidas_pending').count >= 1);
    assert.equal((await admin(`/api/admin/torcidas/solicitacoes/${reqs[0].id}`, 'PATCH', { status: 'aprovado' })).status, 200);
    const hist = db.prepare('SELECT venue_id, until_at FROM collective_seats WHERE collective_id = ? ORDER BY id').all(a.id);
    assert.deepEqual(hist.map((x) => [x.venue_id, x.until_at === null]), [[v1.id, false], [v2.id, true]]);
    assert.deepEqual((await t.req('/api/venues/' + v2.slug)).json.torcidas.map((x) => x.name), ['Torcida Dois', 'Torcida Um']);
    assert.deepEqual((await t.req('/api/venues/' + v1.slug)).json.torcidas, []);
    assert.deepEqual((await t.req('/api/venues')).json.find((v) => v.slug === v2.slug).torcidas.length, 2, 'folha do mapa também');
  } finally { await s.t.close(); }
});

test('Capitão novo: link abre a sede (confirma jogo e abre QR); sem sede 409; link antigo do local segue igual', async () => {
  const s = await setup({ autoConfirmScreenings: false });
  const { t, admin, venue, torcida, db } = s;
  try {
    const v = await venue('Bar Sede');
    const a = await torcida({ name: 'Com Sede', seat: v.slug, captain: { name: 'Caio Capitao', whatsapp: '(11) 96000-0001' } });
    const b = await torcida({ name: 'Sem Sede', captain: { name: 'Bia Capita', whatsapp: '(11) 96000-0002' } });
    const link = async (cid) => new URL((await admin(`/api/admin/torcidas/capitaes/${db.prepare('SELECT id FROM captains WHERE collective_id = ?').get(cid).id}/link`, 'POST')).json.url).hash.slice(3);
    const ha = { 'x-host-token': await link(a.id) }, hb = { 'x-host-token': await link(b.id) };
    const va = (await t.req('/api/host', { headers: ha })).json;
    assert.equal(va.torcida.name, 'Com Sede'); assert.equal(va.venue.slug, v.slug);
    assert.equal((await t.req('/api/host/games/1', { method: 'PUT', headers: ha, body: { open: true } })).status, 200);
    const sid = s.sid(v.id, 1);
    assert.equal(db.prepare('SELECT host_confirmed FROM screenings WHERE id = ?').get(sid).host_confirmed, 1);
    const qr = await t.req('/api/host/qr?screening=' + sid, { headers: ha });
    assert.equal(qr.status, 200); assert.match(qr.json.url, /\/c\//);
    assert.equal((await t.req('/api/host/checklist/' + sid, { method: 'PUT', headers: ha, body: { item: 'tv_som', done: true } })).status, 200);
    assert.equal((await t.req('/api/kit/' + v.slug, { headers: ha })).status, 200);
    assert.ok((await admin('/api/admin/log')).json.some((l) => /^captain:/.test(l.actor) && l.action === 'screening.set'));
    // O que é do dono do local fica com o link do local.
    assert.equal((await t.req('/api/host/venue', { method: 'PATCH', headers: ha, body: { name: 'Outro nome' } })).status, 403);
    // Sem sede: painel abre com a torcida; o que é da sede responde 409.
    const vb = await t.req('/api/host', { headers: hb });
    assert.equal(vb.status, 200); assert.equal(vb.json.venue, null); assert.equal(vb.json.torcida.seat, null);
    for (const [p, m] of [['/api/host/games/1', 'PUT'], ['/api/host/qr?screening=' + sid, 'GET'], ['/api/host/checklist/' + sid, 'PUT']]) {
      const r = await t.req(p, { method: m, headers: hb, body: m === 'GET' ? undefined : { open: true, item: 'tv_som', done: true } });
      assert.equal(r.status, 409, p); assert.equal(r.json.error, 'Sua comunidade ainda não tem Toca oficial.');
    }
    // Link antigo do local: igual a antes, sem os blocos da torcida.
    const old = new URL((await admin(`/api/admin/venues/${v.id}/host-link`, 'POST')).json.url).hash.slice(3);
    const vo = (await t.req('/api/host', { headers: { 'x-host-token': old } })).json;
    assert.equal(vo.torcida, undefined); assert.equal(vo.venue.slug, v.slug);
    assert.equal((await t.req('/api/host/venue', { method: 'PATCH', headers: { 'x-host-token': old }, body: { capacity: 99 } })).status, 200);
    // Revogado: 401.
    await admin(`/api/admin/torcidas/capitaes/${db.prepare('SELECT id FROM captains WHERE collective_id = ?').get(a.id).id}/link`, 'DELETE');
    assert.equal((await t.req('/api/host', { headers: ha })).status, 401);
  } finally { await s.t.close(); }
});

test('cota de Capitães e título de Comandante só com outro Capitão', async () => {
  const s = await setup();
  const { admin, torcida, newFan } = s;
  try {
    const a = await torcida({ name: 'Torcida Cota', captain: { name: 'Lider Um', whatsapp: '(11) 96000-0001' } });
    assert.deepEqual((await s.pub(a.slug)).leaders, [{ name: 'Lider', role: 'lider' }], 'sozinho: {lider}');
    const add = (n) => admin(`/api/admin/torcidas/${a.id}/capitaes`, 'POST', { name: `Cap${n} Nome`, whatsapp: `(11) 96100-000${n}` });
    assert.equal((await add(2)).status, 201, 'o responsável não conta na cota');
    assert.deepEqual((await s.pub(a.slug)).leaders.map((l) => l.role), ['comandante', 'lider']);
    const full = await add(3);
    assert.equal(full.status, 409);
    assert.match(full.json.error, /Faltam 20 membros oficiais/);
    for (let i = 0; i < 20; i++) await newFan(a.slug, true);
    assert.equal((await add(3)).status, 201, 'com 20 oficiais cabe mais um');
    assert.equal((await add(4)).status, 409);
    const row = (await admin('/api/admin/torcidas')).json.find((c) => c.id === a.id);
    assert.deepEqual([row.quota.used, row.quota.max], [2, 2]);
    // Remover o responsável: o título some (ninguém aparece como comandante).
    await admin(`/api/admin/torcidas/capitaes/${row.captains[0].id}`, 'DELETE');
    assert.ok((await s.pub(a.slug)).leaders.every((l) => l.role === 'lider'));
    assert.ok((await admin('/api/admin/log')).json.some((l) => l.action === 'captain.remove'));
  } finally { await s.t.close(); }
});

test('organizada: nunca automática; admin cria direto; tags só dela, com máscara de contato; Discord só depois do admin', async () => {
  const s = await setup();
  const { t, admin, venue, torcida, db } = s;
  try {
    const v = await venue('Bar Sede');
    const a = await torcida({ name: 'Quase Organizada', seat: v.slug, captain: { name: 'Lider Um', whatsapp: '(11) 96000-0001' } });
    await admin(`/api/admin/torcidas/${a.id}/capitaes`, 'POST', { name: 'Cap Dois', whatsapp: '(11) 96000-0002' });
    // Efetivos no mínimo do config (check-in válido na sede): todos os requisitos cumpridos.
    const MIN = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'torcidas.json'), 'utf8')).organizada_min_efetivos;
    const fan = db.prepare('INSERT INTO fans (name, whatsapp, invite_code, token_hash, consent_data_at) VALUES (?, ?, ?, ?, ?)');
    const mem = db.prepare("INSERT INTO collective_members (collective_id, fan_id, official, joined_at, official_at) VALUES (?, ?, 1, '2026-12-11T00:00:00Z', '2026-12-11T00:00:00Z')");
    const ck = db.prepare("INSERT INTO checkins (fan_id, screening_id, match_id, at, method) VALUES (?, ?, 1, '2026-12-11T12:30:00.000Z', 'qr')");
    for (let i = 0; i < MIN; i++) { const id = fan.run(`Membro${i} X`, `+5511940${String(i).padStart(6, '0')}`, `M${i}`, `hm${i}`, 'x').lastInsertRowid; mem.run(a.id, id); ck.run(id, s.sid(v.id, 1)); }
    const row = (await admin('/api/admin/torcidas')).json.find((c) => c.id === a.id);
    assert.equal(row.requirements.all_done, true);
    assert.equal(row.organizada, false, 'nunca automática');
    assert.equal((await s.pub(a.slug)).organizada, false);
    const capId = row.captains[0].id;
    const h = { 'x-host-token': new URL((await admin(`/api/admin/torcidas/capitaes/${capId}/link`, 'POST')).json.url).hash.slice(3) };
    const hv = (await t.req('/api/host', { headers: h })).json.torcida;
    assert.equal(hv.requirements.all_done, true); assert.equal(hv.organizada, false);
    assert.equal(hv.discord_hint, true, 'nível alto: aviso do Discord');
    assert.equal(hv.me.role, 'comandante');
    assert.equal((await t.req('/api/host/torcida/tags', { method: 'PUT', headers: h, body: { tags: ['Zona Sul'] } })).status, 403, 'torcida comum não tem tags');
    // Admin liga; tags com máscara de contato e limite.
    await admin(`/api/admin/torcidas/${a.id}`, 'PATCH', { organizada: true });
    const put = (tags) => t.req('/api/host/torcida/tags', { method: 'PUT', headers: h, body: { tags } });
    assert.equal((await put(['Zona Sul', 'Raiz'])).status, 200);
    assert.equal((await put(['11988776655'])).status, 400, 'telefone');
    assert.equal((await put(['a@b.com'])).status, 400, 'e-mail');
    assert.equal((await put(['x'])).status, 400, 'curta');
    assert.equal((await put(['um', 'dois', 'tres', 'quatro'])).status, 400, 'no máximo 3');
    assert.deepEqual((await s.pub(a.slug)).tags, ['Zona Sul', 'Raiz']);
    assert.ok((await t.req('/api/torcidas?organizada=1')).json.some((c) => c.slug === a.slug));
    assert.ok((await t.req('/api/torcidas?tag=raiz')).json.some((c) => c.slug === a.slug));
    assert.equal((await admin(`/api/admin/torcidas/${a.id}`, 'PATCH', { tags: [] })).status, 200, 'admin apaga tags');
    assert.deepEqual((await s.pub(a.slug)).tags, []);
    // Admin cria direto como organizada, sem requisitos.
    const b = await torcida({ name: 'Chega Pronta', organizada: true, declared_members: 500 });
    const pb = await s.pub(b.slug);
    assert.equal(pb.organizada, true);
    assert.equal(pb.declared_members, undefined, 'declarados só no admin');
    // Discord: só https do Discord; público só depois do admin preencher.
    assert.equal((await s.pub(b.slug)).discord_url, null);
    assert.equal((await admin(`/api/admin/torcidas/${b.id}`, 'PATCH', { discord_url: 'https://exemplo.com/x' })).status, 400);
    assert.equal((await admin(`/api/admin/torcidas/${b.id}`, 'PATCH', { discord_url: 'https://discord.gg/abc123' })).status, 200);
    assert.equal((await s.pub(b.slug)).discord_url, 'https://discord.gg/abc123');
  } finally { await s.t.close(); }
});

test('solicitação de entrada: cai na fila, fora do público; aprovar cria a torcida', async () => {
  const s = await setup();
  const { t, admin } = s;
  try {
    const body = { name: 'Furia Norte', city: 'Belém', uf: 'PA', members: 150, where: 'Bar do Porto', social: 'https://instagram.com/furianorte',
      message: 'Somos 150', responsible: { name: 'Davi Norte', whatsapp: '(91) 98888-7777', consent_data: true } };
    assert.equal((await t.req('/api/torcidas/solicitacao', { method: 'POST', body: { ...body, social: 'http://x.com' } })).status, 400);
    assert.equal((await t.req('/api/torcidas/solicitacao', { method: 'POST', body: { ...body, message: 'x'.repeat(501) } })).status, 201, 'mensagem cortada em 500');
    assert.equal((await t.req('/api/torcidas/solicitacao', { method: 'POST', body })).status, 201);
    assert.ok(!(await t.req('/api/torcidas')).text.includes('FURIA Norte'));
    const reqs = (await admin('/api/admin/torcidas/solicitacoes')).json;
    assert.equal(reqs.length, 2);
    assert.equal(reqs[0].payload.message, 'Somos 150');
    assert.equal((await admin(`/api/admin/torcidas/solicitacoes/${reqs[1].id}`, 'PATCH', { status: 'recusado' })).status, 200);
    assert.equal((await admin(`/api/admin/torcidas/solicitacoes/${reqs[0].id}`, 'PATCH', { status: 'aprovado', organizada: true })).status, 200);
    assert.equal((await admin(`/api/admin/torcidas/solicitacoes/${reqs[0].id}`, 'PATCH', { status: 'aprovado' })).status, 409, 'já decidida');
    const pub = (await t.req('/api/torcidas')).json.find((c) => c.name === 'FURIA Norte');
    assert.ok(pub); assert.equal(pub.organizada, true); assert.equal(pub.seat, null);
    const row = (await admin('/api/admin/torcidas')).json.find((c) => c.name === 'FURIA Norte');
    assert.equal(row.source, 'solicitacao'); assert.equal(row.declared_members, 150);
    assert.equal(row.captains[0].name, 'Davi Norte');
    assert.equal((await admin('/api/admin/torcidas/solicitacoes')).json.length, 0);
  } finally { await s.t.close(); }
});

test('parceiro: fechado por padrão (painel, rota e público); aberto pelo admin volta; patrocinador só com nome', async () => {
  const s = await setup();
  const { t, admin, venue, db } = s;
  try {
    const v = await venue('Bar Parceiro');
    const tok = new URL((await admin(`/api/admin/venues/${v.id}/host-link`, 'POST')).json.url).hash.slice(3);
    const h = { 'x-host-token': tok };
    assert.equal((await t.req('/api/host', { headers: h })).json.extra.partner_open, false);
    const put = await t.req('/api/host/partner', { method: 'PUT', headers: h, body: { offer: 'Combo' } });
    assert.equal(put.status, 403); assert.equal(put.json.error, 'Parcerias neste local dependem da organização.');
    db.prepare("UPDATE venues SET partner_offer = 'Combo Antigo', partner_status = 'aprovado', sponsor_name = 'Cervejaria X' WHERE id = ?").run(v.id);
    const pubOf = async () => (await t.req('/api/venues/' + v.slug)).json;
    assert.equal((await pubOf()).partner, null, 'aprovada mas fechada: fora do público');
    assert.equal((await pubOf()).sponsor, null);
    assert.ok(!(await t.req('/api/venues')).text.includes('Combo Antigo'));
    assert.equal((await admin('/api/admin/venues/' + v.id, 'PATCH', { partner_open: true, sponsor_name: '' })).status, 200);
    assert.equal((await pubOf()).partner.offer, 'Combo Antigo');
    assert.equal((await pubOf()).sponsor, null, 'sem nome, sem "Apresentada por"');
    assert.equal((await t.req('/api/host/partner', { method: 'PUT', headers: h, body: { offer: 'Combo Novo' } })).status, 200);
    await admin('/api/admin/venues/' + v.id, 'PATCH', { sponsor_name: 'Cervejaria X' });
    assert.equal((await pubOf()).sponsor, 'Cervejaria X');
    assert.ok((await admin('/api/admin/log')).json.some((l) => l.action === 'venue.update' && /partner_open/.test(l.details)));
  } finally { await s.t.close(); }
});
