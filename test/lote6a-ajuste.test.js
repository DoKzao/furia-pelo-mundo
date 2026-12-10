'use strict';
// Lote 6A, ajuste: faixas de nível do dono, Discord como pedido na fila e braço de {organizada}.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { start, venueBody } = require('./_helpers');

const CFG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'torcidas.json'), 'utf8'));
const NIVEL = Object.fromEntries(CFG.niveis.map((n) => [n.id, n]));
const T0 = Date.parse('2026-12-11T12:30:00Z');

async function setup() {
  const t = await start({ now: () => T0, checkinSecret: 's', rsvpLimit: 1000 });
  const cookie = await t.login();
  const db = t.app.store.db;
  const admin = (p, method = 'GET', body) => t.req(p, { method, cookie, body: method === 'GET' ? undefined : body ?? {} });
  async function venue(name) {
    const r = await t.req('/api/venues', { method: 'POST', body: venueBody({ name }) });
    const id = db.prepare('SELECT id FROM venues WHERE slug = ?').get(r.json.slug).id;
    await admin('/api/admin/venues/' + id, 'PATCH', { status: 'aprovado' });
    return { id, slug: r.json.slug };
  }
  let capN = 0;
  async function torcida(body) {
    capN++;
    const r = await admin('/api/admin/torcidas', 'POST', { city: 'Campinas', uf: 'SP', captain: { name: `Capitao${capN} X`, whatsapp: `(11) 96${String(capN).padStart(3, '0')}-0001` }, ...body });
    assert.equal(r.status, 201, r.text);
    const capId = db.prepare('SELECT id FROM captains WHERE collective_id = ?').get(r.json.id).id;
    const link = await admin(`/api/admin/torcidas/capitaes/${capId}/link`, 'POST');
    return { ...r.json, h: { 'x-host-token': new URL(link.json.url).hash.slice(3) } };
  }
  // Efetivos: oficial + check-in válido na sede (jogo 1).
  const sid = (venueId) => db.prepare('SELECT id FROM screenings WHERE venue_id = ? AND match_id = 1').get(venueId).id;
  let fanN = 0;
  function addEff(cid, venueId, n) {
    const fan = db.prepare('INSERT INTO fans (name, whatsapp, invite_code, token_hash, consent_data_at) VALUES (?, ?, ?, ?, ?)');
    const mem = db.prepare("INSERT INTO collective_members (collective_id, fan_id, official, joined_at, official_at) VALUES (?, ?, 1, '2026-12-11T00:00:00Z', '2026-12-11T00:00:00Z')");
    const ck = db.prepare("INSERT INTO checkins (fan_id, screening_id, match_id, at, method) VALUES (?, ?, 1, '2026-12-11T12:30:00.000Z', 'qr')");
    for (let i = 0; i < n; i++) {
      fanN++;
      const id = fan.run(`Aj${fanN} X`, `+5511930${String(fanN).padStart(6, '0')}`, `AJ${fanN}`, `haj${fanN}`, 'x').lastInsertRowid;
      mem.run(cid, id); ck.run(id, sid(venueId));
    }
  }
  const pub = async (slug) => (await t.req('/api/torcidas/' + slug)).json;
  const host = async (h) => (await t.req('/api/host', { headers: h })).json.torcida;
  const audits = (action) => db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE action = ?').get(action).n;
  return { t, db, admin, venue, torcida, addEff, pub, host, audits };
}

test('níveis do dono: 0 e 1 = n1; 2 e 9 = n2; 10 = n3; 20 = n4; 40 = n5; 100 efetivos não viram {organizada} sozinhos', async () => {
  const s = await setup();
  try {
    assert.deepEqual(CFG.niveis.map((n) => [n.id, n.min]), [['n1', 0], ['n2', 2], ['n3', 10], ['n4', 20], ['n5', 40]]);
    assert.equal(CFG.organizada_min_efetivos, 100);
    assert.equal(CFG.discord_a_partir_de, 'n4');
    assert.equal(CFG.braco_a_partir_de, 'n4');
    const v = await s.venue('Bar Nivel');
    const a = await s.torcida({ name: 'Turma dos Niveis', seat: v.slug });
    let have = 0;
    for (const [n, id] of [[0, 'n1'], [1, 'n1'], [2, 'n2'], [9, 'n2'], [10, 'n3'], [20, 'n4'], [40, 'n5']]) {
      s.addEff(a.id, v.id, n - have); have = n;
      const p = await s.pub(a.slug);
      assert.equal(p.level.effective, n);
      assert.equal(p.level.id, id, `${n} efetivos`);
      assert.equal(p.level.nome, NIVEL[id].nome, 'nome vem do JSON');
    }
    // 100 efetivos + 2 Capitães + Comandante: requisitos cumpridos, mas nunca automática.
    s.addEff(a.id, v.id, 100 - have);
    await s.admin(`/api/admin/torcidas/${a.id}/capitaes`, 'POST', { name: 'Cap Dois', whatsapp: '(11) 95999-0002' });
    const row = (await s.admin('/api/admin/torcidas')).json.find((c) => c.id === a.id);
    assert.equal(row.requirements.all_done, true);
    assert.equal(row.organizada, false);
    assert.equal((await s.pub(a.slug)).organizada, false);
  } finally { await s.t.close(); }
});

test('Discord: abaixo de 20 efetivos 403; com 20 cria o pedido; segundo 409; link só sai em público depois de o admin concluir', async () => {
  const s = await setup();
  const { t, admin } = s;
  try {
    const v = await s.venue('Bar Discord');
    const a = await s.torcida({ name: 'Turma do Canal', seat: v.slug });
    s.addEff(a.id, v.id, 19);
    let hv = await s.host(a.h);
    assert.equal(hv.discord.eligible, false); assert.equal(hv.discord.missing, 1);
    const ask = () => t.req('/api/host/torcida/discord', { method: 'POST', headers: a.h, body: {} });
    const r403 = await ask();
    assert.equal(r403.status, 403); assert.match(r403.json.error, new RegExp(`^Falta 1 membro ${CFG.membro.efetivo} ou ${CFG.membro.assiduo} para`));
    s.addEff(a.id, v.id, 1);
    assert.equal((await ask()).status, 201);
    assert.equal((await ask()).status, 409, 'um pedido aberto por torcida');
    assert.equal(s.audits('collective.discord_request'), 1);
    hv = await s.host(a.h);
    assert.equal(hv.discord.requested, true); assert.equal(hv.discord.url, null);
    // Fila do admin e Saúde.
    const reqs = (await admin('/api/admin/torcidas/solicitacoes')).json.filter((r) => r.kind === 'discord');
    assert.equal(reqs.length, 1); assert.equal(reqs[0].collective_name, 'Turma do Canal');
    const health = (await admin('/api/admin/health')).json.items.find((i) => i.key === 'torcidas_pending');
    assert.ok(health.sample.some((x) => x.includes('Turma do Canal')));
    // Nada em público até concluir; o pedido nunca aparece em rota pública.
    for (const p of [`/api/torcidas/${a.slug}`, '/api/torcidas', `/api/venues/${v.slug}`, `/torcida/${a.slug}`]) {
      const txt = (await t.req(p)).text;
      assert.doesNotMatch(txt, /discord_request|"requested"|"kind"/, p);
    }
    assert.equal((await s.pub(a.slug)).discord_url, null);
    // Concluir exige o link do canal (https do Discord).
    const decide = (body) => admin(`/api/admin/torcidas/solicitacoes/${reqs[0].id}`, 'PATCH', body);
    assert.equal((await decide({ status: 'aprovado' })).status, 400);
    assert.equal((await decide({ status: 'aprovado', discord_url: 'https://exemplo.com/x' })).status, 400);
    assert.equal((await s.pub(a.slug)).discord_url, null);
    assert.equal((await decide({ status: 'aprovado', discord_url: 'https://discord.gg/canal1' })).status, 200);
    assert.equal((await s.pub(a.slug)).discord_url, 'https://discord.gg/canal1');
    assert.equal((await ask()).status, 409, 'já tem canal');
    // Recusar fecha sem link.
    const b = await s.torcida({ name: 'Turma Recusada', seat: v.slug });
    s.addEff(b.id, v.id, 20);
    assert.equal((await t.req('/api/host/torcida/discord', { method: 'POST', headers: b.h, body: {} })).status, 201);
    const rb = (await admin('/api/admin/torcidas/solicitacoes')).json.find((r) => r.kind === 'discord');
    assert.equal((await admin(`/api/admin/torcidas/solicitacoes/${rb.id}`, 'PATCH', { status: 'recusado' })).status, 200);
    assert.equal((await s.pub(b.slug)).discord_url, null);
    // {organizada} pede sem olhar o nível.
    const o = await s.torcida({ name: 'Organizada Pequena', organizada: true });
    assert.equal((await t.req('/api/host/torcida/discord', { method: 'POST', headers: o.h, body: {} })).status, 201);
  } finally { await s.t.close(); }
});

test('braço: 403 abaixo de 20; mãe não-{organizada} 400; só o aceite da mãe não vincula; mãe + admin vincula; contagem separada; filtros; desfazer', async () => {
  const s = await setup();
  const { t, admin, db } = s;
  try {
    const vm = await s.venue('Bar Mae'), vb = await s.venue('Bar Braco'), vx = await s.venue('Bar Comum');
    const mae = await s.torcida({ name: 'Organizada Mae', organizada: true, seat: vm.slug });
    await admin(`/api/admin/torcidas/${mae.id}`, 'PATCH', { tags: ['Zona Leste'] });
    s.addEff(mae.id, vm.id, 3);
    const comum = await s.torcida({ name: 'Turma Comum', seat: vx.slug });
    const br = await s.torcida({ name: 'Turma Filial', seat: vb.slug });
    s.addEff(br.id, vb.id, 19);
    const ask = (body) => t.req('/api/host/torcida/braco', { method: 'POST', headers: br.h, body });
    const SECRET = 'MENSAGEM-SECRETA-DO-PEDIDO';
    const r403 = await ask({ mae: mae.slug, message: SECRET });
    assert.equal(r403.status, 403); assert.match(r403.json.error, new RegExp(`^Falta 1 membro ${CFG.membro.efetivo} ou ${CFG.membro.assiduo} para`));
    s.addEff(br.id, vb.id, 1);
    assert.equal((await ask({ mae: comum.slug })).status, 400, 'mãe precisa ser {organizada}');
    assert.equal((await t.req('/api/host/torcida/braco', { method: 'POST', headers: mae.h, body: { mae: mae.slug } })).status, 400, '{organizada} não vira braço');
    assert.equal((await ask({ mae: mae.slug, message: SECRET })).status, 201);
    assert.equal((await ask({ mae: mae.slug })).status, 409, 'um pedido aberto por torcida');
    const req = (await admin('/api/admin/torcidas/solicitacoes')).json.find((r) => r.kind === 'braco');
    assert.equal(req.payload.message, SECRET);
    // Admin não aprova antes da mãe.
    assert.equal((await admin(`/api/admin/torcidas/solicitacoes/${req.id}`, 'PATCH', { status: 'aprovado' })).status, 409);
    // A mãe vê o pedido e aceita: ainda não vincula.
    const hm = await s.host(mae.h);
    assert.equal(hm.branch_requests.length, 1); assert.equal(hm.branch_requests[0].name, 'Turma Filial');
    assert.equal((await t.req(`/api/host/torcida/bracos/pedidos/${req.id}`, { method: 'PATCH', headers: comum.h, body: { status: 'aceito' } })).status, 404, 'só quem responde pela mãe');
    assert.equal((await t.req(`/api/host/torcida/bracos/pedidos/${req.id}`, { method: 'PATCH', headers: mae.h, body: { status: 'aceito' } })).status, 200);
    assert.equal((await s.pub(br.slug)).parent, null, 'só o aceite da mãe não vincula');
    assert.equal((await s.host(br.h)).braco.request.accepted, true);
    // Privacidade: pedido e mensagem fora das rotas públicas.
    for (const p of ['/api/torcidas', '/api/torcidas?organizada=1', '/api/torcidas?tag=Zona%20Leste', `/api/torcidas/${br.slug}`, `/api/torcidas/${mae.slug}`,
      `/torcida/${br.slug}`, `/api/venues/${vb.slug}`, '/api/venues', '/torcidas']) {
      const txt = (await t.req(p)).text;
      assert.ok(!txt.includes(SECRET), p);
      assert.doesNotMatch(txt, /branch_requests|parent_accepted/, p);
    }
    const before = await s.pub(mae.slug);
    // Admin aprova: vínculo vale.
    assert.equal((await admin(`/api/admin/torcidas/solicitacoes/${req.id}`, 'PATCH', { status: 'aprovado' })).status, 200);
    const pb = await s.pub(br.slug);
    assert.deepEqual({ slug: pb.parent.slug, tags: pb.parent.tags }, { slug: mae.slug, tags: ['Zona Leste'] });
    assert.equal(pb.organizada, false);
    const pm = await s.pub(mae.slug);
    assert.deepEqual(pm.branches.map((b) => [b.slug, b.seat.slug, b.level.id]), [[br.slug, vb.slug, 'n4']]);
    // Membros do braço não somam nos efetivos da mãe; aparecem à parte.
    assert.equal(pm.level.effective, 3); assert.equal(pm.level.id, before.level.id);
    assert.deepEqual([pm.counts.total, pm.counts.efetivo + pm.counts.assiduo], [before.counts.total, 3]);
    assert.equal(pm.counts.branches, 20);
    // Filtros e mapa.
    const org = (await t.req('/api/torcidas?organizada=1')).json;
    assert.ok(org.find((c) => c.slug === br.slug)?.parent, 'filtro de {organizada} traz o braço, marcado');
    assert.ok(!org.some((c) => c.slug === comum.slug));
    assert.ok((await t.req('/api/torcidas?tag=zona%20leste')).json.some((c) => c.slug === br.slug), 'tag da mãe traz o braço');
    assert.deepEqual((await t.req(`/api/venues/${vb.slug}`)).json.torcidas, [{ slug: br.slug, name: 'Turma Filial', parent: { slug: mae.slug, name: 'Organizada Mae' } }]);
    assert.ok((await t.req('/api/venues')).json.find((v) => v.slug === vb.slug));
    assert.equal(s.audits('collective.branch_link'), 1);
    // Virar {organizada} exige desfazer antes (não é automático).
    assert.equal((await admin(`/api/admin/torcidas/${br.id}`, 'PATCH', { organizada: true })).status, 409);
    // Desfazer pelo braço: volta a ser torcida comum, sem perder membros nem sede.
    assert.equal((await t.req('/api/host/torcida/braco', { method: 'DELETE', headers: br.h, body: {} })).status, 200);
    const back = await s.pub(br.slug);
    assert.equal(back.parent, null); assert.equal(back.members, 20); assert.equal(back.seat.slug, vb.slug);
    assert.ok(!(await t.req('/api/torcidas?organizada=1')).json.some((c) => c.slug === br.slug));
    assert.deepEqual((await s.pub(mae.slug)).branches, []);
    // Admin vincula direto (e recusa mãe comum); a mãe desfaz pelo painel dela.
    assert.equal((await admin(`/api/admin/torcidas/${br.id}`, 'PATCH', { parent: comum.slug })).status, 400);
    assert.equal((await admin(`/api/admin/torcidas/${br.id}`, 'PATCH', { parent: mae.slug })).status, 200);
    assert.equal((await s.pub(br.slug)).parent.slug, mae.slug);
    assert.equal((await admin(`/api/admin/torcidas/${mae.id}`, 'PATCH', { organizada: false })).status, 409, 'mãe com braço não perde a marca');
    assert.equal((await t.req(`/api/host/torcida/bracos/${br.slug}`, { method: 'DELETE', headers: comum.h, body: {} })).status, 404);
    assert.equal((await t.req(`/api/host/torcida/bracos/${br.slug}`, { method: 'DELETE', headers: mae.h, body: {} })).status, 200);
    assert.equal((await s.pub(br.slug)).parent, null);
    // Admin desvincula direto.
    await admin(`/api/admin/torcidas/${br.id}`, 'PATCH', { parent: mae.slug });
    assert.equal((await admin(`/api/admin/torcidas/${br.id}`, 'PATCH', { parent: '' })).status, 200);
    assert.equal((await s.pub(br.slug)).parent, null);
    assert.equal(s.audits('collective.branch_end'), 3);
    // Mãe recusa: pedido fecha sem vínculo.
    assert.equal((await ask({ mae: mae.slug })).status, 201);
    const r2 = (await admin('/api/admin/torcidas/solicitacoes')).json.find((r) => r.kind === 'braco');
    assert.equal((await t.req(`/api/host/torcida/bracos/pedidos/${r2.id}`, { method: 'PATCH', headers: mae.h, body: { status: 'recusado' } })).status, 200);
    assert.equal(db.prepare('SELECT status FROM collective_requests WHERE id = ?').get(r2.id).status, 'recusado');
    assert.equal((await s.pub(br.slug)).parent, null);
  } finally { await s.t.close(); }
});

test('banco antigo: collective_requests aceita os kinds novos e collectives ganha parent_id', () => {
  const os = require('node:os');
  const { createStore } = require('../src/store');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapa-6aj-'));
  const file = path.join(dir, 'velho.sqlite');
  try {
    let st = createStore(file);
    st.db.exec(`DROP TABLE collective_requests; CREATE TABLE collective_requests (id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('entrada','sede')),
      status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','aprovado','recusado')), collective_id INTEGER REFERENCES collectives(id) ON DELETE CASCADE,
      payload TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), decided_at TEXT, decided_by TEXT);
      INSERT INTO collective_requests (kind, payload) VALUES ('entrada', '{"name":"Velha"}');
      DROP INDEX collectives_parent; ALTER TABLE collectives DROP COLUMN parent_id;`);
    st.close();
    st = createStore(file);
    assert.ok(st.db.prepare("SELECT name FROM pragma_table_info('collectives')").all().some((c) => c.name === 'parent_id'));
    assert.equal(st.db.prepare('SELECT COUNT(*) AS n FROM collective_requests').get().n, 1, 'pedido antigo preservado');
    st.db.prepare("INSERT INTO collective_requests (kind, payload) VALUES ('discord', '{}'), ('braco', '{}')").run();
    st.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
