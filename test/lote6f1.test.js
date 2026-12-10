'use strict';
// Lote 6F-1: "Eu vou", check-in presencial, acompanhantes (+1), entrada rápida (guest), código de acesso, link do admin e juntar contas.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { start, venueBody, fanBody } = require('./_helpers');
const { makeToken } = require('../src/checkin');
const { createMailer } = require('../src/mailer');

const WEB = path.join(__dirname, '..', 'web');
const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const BEFORE = Date.parse('2026-12-11T11:30:00Z'); // jogo 1 começa 12:00; check-in já aberto (1 h antes)

async function setup(opts = {}) {
  const clock = { t: BEFORE };
  const t = await start({ now: () => clock.t, checkinSecret: 's', rsvpLimit: 1000, ...opts });
  const cookie = await t.login();
  const db = t.app.store.db;
  const admin = (p, method = 'GET', body) => t.req(p, { method, cookie, body: method === 'GET' ? undefined : body ?? {} });
  async function venue(name) {
    const r = await t.req('/api/venues', { method: 'POST', body: venueBody({ name }) });
    const id = db.prepare('SELECT id FROM venues WHERE slug = ?').get(r.json.slug).id;
    await admin('/api/admin/venues/' + id, 'PATCH', { status: 'aprovado' });
    const link = (await admin(`/api/admin/venues/${id}/host-link`, 'POST')).json.url;
    return { id, slug: r.json.slug, host: { 'x-host-token': new URL(link).hash.slice(3) } };
  }
  const qr = (slug, match = 1) => makeToken('s', db.prepare('SELECT s.id FROM screenings s JOIN venues v ON v.id = s.venue_id WHERE v.slug = ? AND s.match_id = ?').get(slug, match).id, clock.t).token;
  const fh = (tk) => ({ 'x-fan-token': tk });
  return { t, db, admin, venue, qr, clock, fh };
}

const comp = (name, over = {}) => ({ name, ...over });

test('rótulos: "Eu vou" e "Check-in presencial" nas telas; API antiga de presença igual', async () => {
  for (const f of fs.readdirSync(path.join(WEB, 'js')).map((x) => ['js', x]).concat(fs.readdirSync(WEB).filter((x) => x.endsWith('.html')).map((x) => [x]))) {
    const txt = read(...f);
    assert.doesNotMatch(txt, /Vou nessa/, `${f.join('/')} ainda tem "Vou nessa"`);
    assert.doesNotMatch(txt, /['">]\s*(\$\{[^}]*\}\s*)?Confirmar presença/, `${f.join('/')} ainda tem botão "Confirmar presença"`);
  }
  assert.match(read('js', 'common.js'), /Eu vou<\/button>/);
  assert.match(read('js', 'common.js'), /Não vou mais/);
  assert.match(read('js', 'toca.js'), /Eu vou<\/button>/);
  assert.match(read('js', 'toca.js'), /Check-in presencial feito · /);
  assert.match(read('js', 'toca.js'), /Fazer check-in presencial/);
  assert.match(read('js', 'checkin.js'), /<h1>Check-in presencial<\/h1>/);
  assert.match(read('js', 'capitao.js'), /Abrir QR de check-in presencial/);
  assert.match(read('js', 'capitao.js'), /acompanhantes presentes/);
  assert.match(read('js', 'eu.js'), /Já tenho cadastro/);
  assert.match(read('js', 'eu.js'), /Sair deste aparelho/);
  const { t, venue } = await setup();
  try {
    const v = await venue('Bar Rotulo');
    const r = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody() } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.status, 'vou'); assert.equal(r.json.confirmed, 1); assert.equal(r.json.fan.first_name, 'Mariana');
    assert.match(r.json.fan.access_code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/, 'código de acesso no fim do cadastro');
    assert.equal((await t.req('/checkin')).status, 200, 'leitor de QR');
  } finally { await t.close(); }
});

test('acompanhantes: +3 cria 3; limite; "Chegou" só depois do próprio check-in; não pontuam; lista do Capitão e CSV; "Quem esteve aqui" não mostra', async () => {
  const { t, db, venue, qr, fh, clock } = await setup();
  try {
    const v = await venue('Bar Acomp');
    const r = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody(),
      companions: [comp('Beto Primo', { nick: 'betinho' }), comp('Cris Prima', { whatsapp: '(11) 97000-1234', minor: true }), comp('Duda Amiga')] } });
    assert.equal(r.status, 200, r.text);
    const tk = r.json.fan_token;
    let mine = (await t.req(`/api/me/toca/${v.slug}`, { headers: fh(tk) })).json.games[0];
    assert.equal(mine.companions.length, 3);
    assert.deepEqual(mine.companions.map((k) => k.name), ['Beto Primo', 'Cris Prima', 'Duda Amiga']);
    assert.equal(mine.companions[1].minor, true);
    // Limite: 10 por titular por jogo.
    const eleven = Array.from({ length: 11 }, (_, i) => comp('Pessoa ' + (i + 1)));
    assert.equal((await t.req('/api/me/acompanhantes', { method: 'PUT', headers: fh(tk), body: { venue: v.slug, match_id: 1, items: eleven } })).status, 400);
    assert.equal((await t.req('/api/me/acompanhantes', { method: 'PUT', headers: fh(tk), body: { venue: v.slug, match_id: 1, items: [comp('x')] } })).status, 400, 'nome curto');
    // Editar: tira um, mantém dois.
    const keep = mine.companions.slice(0, 2).map((k) => ({ id: k.id, name: k.name, nick: k.nick, whatsapp: k.phone, minor: k.minor }));
    const ed = await t.req('/api/me/acompanhantes', { method: 'PUT', headers: fh(tk), body: { venue: v.slug, match_id: 1, items: [...keep, comp('Eva Vizinha')] } });
    assert.equal(ed.status, 200, ed.text);
    assert.deepEqual(ed.json.companions.map((k) => k.name), ['Beto Primo', 'Cris Prima', 'Eva Vizinha']);
    // "Chegou" antes do check-in presencial do titular: não.
    const k1 = ed.json.companions[0].id;
    assert.equal((await t.req('/api/me/acompanhantes/' + k1, { method: 'PUT', headers: fh(tk), body: { present: true } })).status, 409);
    const ck = await t.req('/api/checkin', { method: 'POST', body: { token: qr(v.slug), fan_token: tk } });
    assert.equal(ck.status, 200, ck.text);
    assert.ok(ck.json.at);
    const ok = await t.req('/api/me/acompanhantes/' + k1, { method: 'PUT', headers: fh(tk), body: { present: true } });
    assert.equal(ok.status, 200); assert.equal(ok.json.present, true);
    // Outro torcedor não marca os acompanhantes de ninguém.
    const other = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody({ name: 'Outro Fulano', whatsapp: '(11) 97000-9999', email: 'o@x.com.br' }) } });
    assert.equal((await t.req('/api/me/acompanhantes/' + k1, { method: 'PUT', headers: fh(other.json.fan_token), body: { present: false } })).status, 404);
    // Capitão marca pela lista.
    const k2 = ed.json.companions[1].id;
    assert.equal((await t.req('/api/host/acompanhantes/' + k2, { method: 'PUT', headers: v.host, body: { present: true } })).status, 200);
    // Pontos: só o titular (rsvp + check-in), nada de acompanhante.
    const fanId = db.prepare("SELECT id FROM fans WHERE whatsapp = '+5511988776655'").get().id;
    assert.deepEqual(db.prepare('SELECT reason FROM points_ledger WHERE fan_id = ? AND reason IN (\'rsvp\',\'checkin\') ORDER BY id').all(fanId).map((x) => x.reason), ['rsvp', 'checkin']);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM points_ledger WHERE fan_id IS NOT NULL AND fan_id != ? AND fan_id != ?').get(fanId, db.prepare("SELECT id FROM fans WHERE whatsapp = '+5511970009999'").get().id).n, 0);
    const venuePub = (await t.req(`/api/venues/${v.slug}`)).json;
    const s1 = venuePub.screenings.find((x) => x.id === 1);
    assert.equal(s1.confirmed, 2, 'acompanhantes não entram em confirmados');
    assert.equal(s1.companions, 3); assert.equal(s1.companions_present, 2);
    assert.equal(venuePub.level.checkins, 1, 'nível conta só o check-in do titular');
    // Ranking: acompanhantes não aparecem.
    assert.doesNotMatch((await t.req(`/api/venues/${v.slug}/ranking`)).text, /Beto|Cris|Eva/);
    // Lista do Capitão: acompanhantes abaixo do titular; CSV com "acompanhante_de"; totais antigos iguais.
    const l = await t.req('/api/host/games/1/presenca', { headers: v.host });
    assert.equal(l.status, 200);
    const tit = l.json.rows.find((x) => x.name === 'Mariana Sobrenomeunico');
    assert.deepEqual(tit.companions.map((k) => [k.name, k.present]), [['Beto Primo', true], ['Cris Prima', true], ['Eva Vizinha', false]]);
    assert.equal(tit.companions[1].whatsapp, '+5511970001234'); assert.equal(tit.companions[1].minor, true); assert.equal(tit.companions[0].nick, 'betinho');
    assert.deepEqual(l.json.companion_totals, { confirmed: 3, present: 2 });
    assert.equal(l.json.totals.confirmed, 2);
    const csv = await t.req('/api/host/games/1/presenca.csv', { headers: v.host });
    assert.match(csv.text.split('\r\n')[0], /,acompanhante_de$/);
    assert.match(csv.text, /Beto Primo,betinho,,,acompanhante,,sim,.*,Mariana Sobrenomeunico/);
    // Sorteio: só quem fez check-in (acompanhante não entra).
    const cookie = await t.login();
    const rf = await t.req('/api/admin/raffles', { method: 'POST', cookie, body: { match_id: 1, count: 5 } });
    assert.equal(rf.status, 201, rf.text);
    assert.equal(rf.json.participants, 1);
    // "Quem esteve aqui" (depois do início): o titular vê os torcedores, nunca os acompanhantes.
    clock.t = Date.parse('2026-12-11T12:30:00Z');
    const here = await t.req(`/api/venues/${v.slug}/presenca/1`, { headers: fh(tk) });
    assert.equal(here.json.can_see, true);
    assert.doesNotMatch(here.text, /Beto|Cris|Eva/);
    // Depois do início: edição travada (não remove), mas o +1 no check-in presencial ainda entra.
    const late = await t.req('/api/me/acompanhantes', { method: 'PUT', headers: fh(tk), body: { venue: v.slug, match_id: 1, items: [comp('Fabi Atrasada')] } });
    assert.equal(late.status, 200, late.text);
    assert.deepEqual(late.json.companions.map((k) => k.name), ['Beto Primo', 'Cris Prima', 'Eva Vizinha', 'Fabi Atrasada']);
    const noCk = await t.req('/api/me/acompanhantes', { method: 'PUT', headers: fh(other.json.fan_token), body: { venue: v.slug, match_id: 1, items: [comp('Gil Tarde')] } });
    assert.equal(noCk.status, 409, 'sem check-in presencial, depois do início não acrescenta');
  } finally { await t.close(); }
});

test('convite do acompanhante: quem se cadastra pelo link e diz "Eu vou" no mesmo jogo vira torcedor e sai da lista', async () => {
  const { t, db, venue, fh } = await setup();
  try {
    const v = await venue('Bar Convite');
    const r = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody(), companions: [comp('Hugo Convidado'), comp('Iris Convidada')] } });
    const ks = (await t.req(`/api/me/toca/${v.slug}`, { headers: fh(r.json.fan_token) })).json.games[0].companions;
    const n = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', companion: ks[1].id,
      fan: fanBody({ name: 'Iris Novonome', whatsapp: '(11) 97000-2222', email: 'iris@x.com.br', invite: r.json.fan.invite_code }) } });
    assert.equal(n.status, 200, n.text);
    const iris = db.prepare("SELECT id FROM fans WHERE whatsapp = '+5511970002222'").get().id;
    assert.equal(db.prepare('SELECT invited_fan_id FROM companions WHERE id = ?').get(ks[1].id).invited_fan_id, iris);
    const after = (await t.req(`/api/me/toca/${v.slug}`, { headers: fh(r.json.fan_token) })).json.games[0].companions;
    assert.deepEqual(after.map((k) => k.name), ['Hugo Convidado']);
    assert.equal((await t.req(`/api/venues/${v.slug}`)).json.screenings.find((x) => x.id === 1).companions, 1);
    // Sem o id no link: casa pelo nome.
    const h = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior',
      guest: { name: 'Hugo Convidado', consent_data: true, invite: r.json.fan.invite_code } } });
    assert.equal(h.status, 200, h.text);
    assert.equal((await t.req(`/api/me/toca/${v.slug}`, { headers: fh(r.json.fan_token) })).json.games[0].companions.length, 0);
  } finally { await t.close(); }
});

test('entrada rápida: nome + nick + idade; check-in presencial vale presença e não pontua; completar cadastro pontua retroativo', async () => {
  const { t, db, venue, qr, fh } = await setup();
  try {
    const v = await venue('Bar Guest');
    assert.equal((await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, guest: { name: 'Juca', consent_data: true } } })).status, 400, 'sem idade');
    assert.equal((await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', guest: { name: 'Juca' } } })).status, 400, 'sem consentimento');
    const g = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', guest: { name: 'Juca Rapido', nick: 'jucão', consent_data: true }, companions: [comp('Kiko Junto')] } });
    assert.equal(g.status, 200, g.text);
    assert.equal(g.json.fan.guest, true); assert.equal(g.json.fan.access_code, undefined);
    const row = db.prepare('SELECT id, whatsapp, email, guest, nick FROM fans WHERE name = ?').get('Juca Rapido');
    assert.deepEqual({ ...row, id: 0 }, { id: 0, whatsapp: null, email: null, guest: 1, nick: 'jucão' });
    const ck = await t.req('/api/checkin', { method: 'POST', body: { token: qr(v.slug), fan_token: g.json.fan_token } });
    assert.equal(ck.status, 200, ck.text);
    assert.equal(ck.json.points, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM checkins WHERE fan_id = ?').get(row.id).n, 1, 'presença registrada');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM points_ledger WHERE fan_id = ?').get(row.id).n, 0, 'sem pontos');
    assert.equal((await t.req(`/api/venues/${v.slug}`)).json.level.checkins, 0, 'não sobe o nível');
    const me = (await t.req('/api/me', { headers: fh(g.json.fan_token) })).json;
    assert.equal(me.guest, true); assert.equal(me.points, 0); assert.equal(me.checkins.length, 1);
    // Na lista do Capitão aparece, sem contato.
    const l = (await t.req('/api/host/games/1/presenca', { headers: v.host })).json;
    const jr = l.rows.find((x) => x.name === 'Juca Rapido');
    assert.equal(jr.guest, true); assert.equal(jr.checked_in, true); assert.equal(jr.companions[0].name, 'Kiko Junto');
    // Vale para o sorteio (presença), mesmo sem pontos.
    const cookie = await t.login();
    assert.equal((await t.req('/api/admin/raffles', { method: 'POST', cookie, body: { match_id: 1, count: 1 } })).json.participants, 1);
    // Completar: WhatsApp e e-mail; número já usado = 409.
    await t.req('/api/fans', { method: 'POST', body: { ...fanBody({ whatsapp: '(11) 97000-3333', email: 'ja@x.com.br' }), age_decl: 'maior' } });
    assert.equal((await t.req('/api/me/completar', { method: 'POST', headers: fh(g.json.fan_token), body: { whatsapp: '(11) 97000-3333', email: 'j@x.com.br', consent_data: true } })).status, 409);
    assert.equal((await t.req('/api/me/completar', { method: 'POST', headers: fh(g.json.fan_token), body: { whatsapp: '(11) 97000-4444', consent_data: true } })).status, 400);
    const c = await t.req('/api/me/completar', { method: 'POST', headers: fh(g.json.fan_token), body: { whatsapp: '(11) 97000-4444', email: 'juca@x.com.br', consent_data: true } });
    assert.equal(c.status, 200, c.text);
    assert.match(c.json.access_code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.deepEqual(db.prepare("SELECT reason FROM points_ledger WHERE fan_id = ? AND reason IN ('rsvp','checkin') ORDER BY reason").all(row.id).map((x) => x.reason), ['checkin', 'rsvp']);
    const me2 = (await t.req('/api/me', { headers: fh(g.json.fan_token) })).json;
    assert.equal(me2.guest, false); assert.ok(me2.points >= 6);
    assert.equal((await t.req(`/api/venues/${v.slug}`)).json.level.checkins, 1, 'agora sobe o nível');
    assert.equal((await t.req('/api/me/completar', { method: 'POST', headers: fh(g.json.fan_token), body: { whatsapp: '(11) 97000-4444', email: 'juca@x.com.br', consent_data: true } })).status, 409, 'já completo');
    // Entrada rápida também no check-in presencial direto (sem "Eu vou").
    const g2 = await t.req('/api/checkin', { method: 'POST', body: { token: qr(v.slug), age_decl: 'menor_acompanhado', guest: { name: 'Lia Direto', consent_data: true } } });
    assert.equal(g2.status, 200, g2.text); assert.equal(g2.json.fan.guest, true); assert.equal(g2.json.points, 0);
  } finally { await t.close(); }
});

test('código de acesso: entra em outro aparelho com WhatsApp + código; erro, limite e log; gerar outro; sair deste aparelho', async () => {
  const { t, db, venue, fh } = await setup();
  try {
    const v = await venue('Bar Codigo');
    const r = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody() } });
    const code = r.json.fan.access_code;
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fans WHERE access_code_hash IS NOT NULL').get().n, 1);
    assert.equal((await t.req('/api/entrar', { method: 'POST', body: { whatsapp: '(11) 98877-6655', code: 'AAAA-AAAA' } })).status, 401);
    const ok = await t.req('/api/entrar', { method: 'POST', body: { whatsapp: '11988776655', code: code.toLowerCase().replace('-', ' ') } });
    assert.equal(ok.status, 200, ok.text);
    assert.notEqual(ok.json.fan_token, r.json.fan_token);
    assert.equal(ok.json.fan.first_name, 'Mariana');
    // Os dois aparelhos valem.
    assert.equal((await t.req('/api/me', { headers: fh(ok.json.fan_token) })).json.first_name, 'Mariana');
    assert.equal((await t.req('/api/me', { headers: fh(r.json.fan_token) })).status, 200);
    // Gerar outro: o antigo deixa de valer.
    const nc = await t.req('/api/me/codigo', { method: 'POST', headers: fh(ok.json.fan_token), body: {} });
    assert.equal(nc.status, 200);
    assert.equal((await t.req('/api/entrar', { method: 'POST', body: { whatsapp: '(11) 98877-6655', code } })).status, 401);
    // Limite: 5 por WhatsApp por hora (3 já gastos acima).
    for (let i = 0; i < 2; i++) await t.req('/api/entrar', { method: 'POST', body: { whatsapp: '(11) 98877-6655', code: 'ZZZZ-ZZZZ' } });
    assert.equal((await t.req('/api/entrar', { method: 'POST', body: { whatsapp: '(11) 98877-6655', code: nc.json.access_code } })).status, 429);
    const log = db.prepare("SELECT action FROM audit_log WHERE action LIKE 'fan.login%'").all().map((x) => x.action);
    assert.ok(log.includes('fan.login') && log.includes('fan.login_fail') && log.includes('fan.login_limit'));
    // Sair deste aparelho: só este token cai.
    assert.equal((await t.req('/api/me/sair', { method: 'POST', headers: fh(ok.json.fan_token), body: {} })).status, 200);
    assert.equal((await t.req('/api/me', { headers: fh(ok.json.fan_token) })).status, 404);
    assert.equal((await t.req('/api/me', { headers: fh(r.json.fan_token) })).status, 200);
    // E-mail: sem remetente, a opção não aparece e a rota não envia.
    assert.equal((await t.req('/api/config')).json.contas.email_login, false);
    assert.equal((await t.req('/api/entrar/email', { method: 'POST', body: { email: 'mariana@teste.com.br' } })).status, 404);
  } finally { await t.close(); }
});

test('limite por IP: 20 tentativas por hora', async () => {
  const { t } = await setup();
  try {
    for (let i = 0; i < 20; i++) await t.req('/api/entrar', { method: 'POST', body: { whatsapp: `(11) 9700${String(i).padStart(2, '0')}-0000`, code: 'AAAA-AAAA' } });
    assert.equal((await t.req('/api/entrar', { method: 'POST', body: { whatsapp: '(11) 97099-0000', code: 'AAAA-AAAA' } })).status, 429);
  } finally { await t.close(); }
});

test('código por e-mail com remetente falso; link de acesso do admin (uso único)', async () => {
  const sent = [];
  const mailer = createMailer({ from: 'naoresponda@exemplo.org', transport: { send: async (m) => { sent.push(m); } } });
  const { t, admin, venue, db } = await setup({ mailer });
  try {
    const v = await venue('Bar Mail');
    await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody() } });
    assert.equal((await t.req('/api/config')).json.contas.email_login, true);
    assert.equal((await t.req('/api/entrar/email', { method: 'POST', body: { email: 'ninguem@x.com.br' } })).status, 200, 'mesma resposta sem conta');
    assert.equal(sent.length, 0);
    assert.equal((await t.req('/api/entrar/email', { method: 'POST', body: { email: 'Mariana@teste.com.br' } })).status, 200);
    assert.equal(sent.length, 1); assert.equal(sent[0].to, 'mariana@teste.com.br'); assert.equal(sent[0].from, 'naoresponda@exemplo.org');
    const code = /(\d{6})/.exec(sent[0].text)[1];
    assert.equal((await t.req('/api/entrar/email/codigo', { method: 'POST', body: { email: 'mariana@teste.com.br', code: code === '000000' ? '111111' : '000000' } })).status, 401);
    const ok = await t.req('/api/entrar/email/codigo', { method: 'POST', body: { email: 'mariana@teste.com.br', code } });
    assert.equal(ok.status, 200, ok.text);
    assert.equal((await t.req('/api/entrar/email/codigo', { method: 'POST', body: { email: 'mariana@teste.com.br', code } })).status, 401, 'uso único');
    // Admin: aba Torcedores e link de acesso.
    const list = await admin('/api/admin/fans?q=Mariana');
    assert.equal(list.status, 200); assert.equal(list.json[0].whatsapp, '+5511988776655');
    assert.equal((await t.req('/api/admin/fans')).status, 401, 'sem sessão');
    const l = await admin(`/api/admin/fans/${list.json[0].id}/access-link`, 'POST');
    assert.equal(l.status, 201);
    const tok = /#acesso=(.+)$/.exec(l.json.url)[1];
    const use = await t.req('/api/entrar/link', { method: 'POST', body: { token: tok } });
    assert.equal(use.status, 200, use.text); assert.equal(use.json.fan.first_name, 'Mariana');
    assert.equal((await t.req('/api/entrar/link', { method: 'POST', body: { token: tok } })).status, 401, 'uso único');
    assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'fan.access_link' AND actor = 'admin'").get());
  } finally { await t.close(); }
});

test('juntar contas: move Eu vou, check-ins e acompanhantes do guest sem duplicar jogo; guest apagado; pontos creditados', async () => {
  const { t, db, venue, qr, fh } = await setup();
  try {
    const v = await venue('Bar Juntar');
    const acc = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 2, age_decl: 'maior', fan: fanBody() } });
    const g = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', guest: { name: 'Mari Rapida', consent_data: true }, companions: [comp('Nina Junto')] } });
    await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 2, fan_token: g.json.fan_token } });
    await t.req('/api/checkin', { method: 'POST', body: { token: qr(v.slug), fan_token: g.json.fan_token } });
    const gid = db.prepare("SELECT id FROM fans WHERE name = 'Mari Rapida'").get().id;
    const login = await t.req('/api/entrar', { method: 'POST', body: { whatsapp: '(11) 98877-6655', code: acc.json.fan.access_code } });
    assert.equal((await t.req('/api/me/juntar', { method: 'POST', headers: fh(g.json.fan_token), body: { guest_token: login.json.fan_token } })).status, 409, 'ao contrário não');
    const m = await t.req('/api/me/juntar', { method: 'POST', headers: fh(login.json.fan_token), body: { guest_token: g.json.fan_token } });
    assert.equal(m.status, 200, m.text);
    assert.deepEqual(m.json.moved, { rsvps: 1, checkins: 1, companions: 1 });
    const fid = db.prepare("SELECT id FROM fans WHERE whatsapp = '+5511988776655'").get().id;
    assert.deepEqual(db.prepare('SELECT match_id FROM rsvps WHERE fan_id = ? ORDER BY match_id').all(fid).map((x) => x.match_id), [1, 2], 'jogo 2 não duplicou');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM checkins WHERE fan_id = ?').get(fid).n, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM companions WHERE fan_id = ?').get(fid).n, 1);
    assert.equal(db.prepare('SELECT 1 FROM fans WHERE id = ?').get(gid), undefined, 'guest apagado');
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM points_ledger WHERE fan_id = ? AND reason = 'checkin'").get(fid).n, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM points_ledger WHERE fan_id = ? AND reason = 'rsvp' AND voided_at IS NULL").get(fid).n, 2);
    assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'fan.merge'").get());
    assert.equal((await t.req('/api/me', { headers: fh(g.json.fan_token) })).status, 404);
  } finally { await t.close(); }
});

test('privacidade 6F-1: nenhuma rota pública com telefone, e-mail, código de acesso ou dados de acompanhante', async () => {
  const { t, venue, qr, fh, clock } = await setup();
  try {
    const v = await venue('Bar Privado');
    const r = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody(),
      companions: [comp('Otto Segredosobrenome', { nick: 'nickSecreto', whatsapp: '(11) 96111-2233' })] } });
    await t.req('/api/checkin', { method: 'POST', body: { token: qr(v.slug), fan_token: r.json.fan_token } });
    const g = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', guest: { name: 'Pia Guestsobrenome', consent_data: true } } });
    clock.t = Date.parse('2026-12-11T12:30:00Z');
    const code = r.json.fan.access_code;
    const routes = ['/', '/mapa', '/checkin', `/toca/${v.slug}`, '/eu', '/api/config', '/api/venues', '/api/venues?match=1', `/api/venues/${v.slug}`,
      `/api/venues/${v.slug}/ranking`, `/api/venues/${v.slug}/presenca/1`, `/api/me/toca/${v.slug}`, '/api/stats?match=1', '/api/overlay?jogo=1', '/api/ranking?tab=inviters'];
    const out = [];
    for (const p of routes) out.push([p, await t.req(p)]);
    out.push(['presenca com token', await t.req(`/api/venues/${v.slug}/presenca/1`, { headers: fh(r.json.fan_token) })]);
    out.push(['presenca guest', await t.req(`/api/venues/${v.slug}/presenca/1`, { headers: fh(g.json.fan_token) })]);
    out.push(['/api/me', await t.req('/api/me', { headers: fh(r.json.fan_token) })]);
    for (const [p, x] of out) {
      assert.ok(x.status < 500, `${p} -> ${x.status}`);
      assert.doesNotMatch(x.text, /Segredosobrenome|nickSecreto|961112233|Guestsobrenome|Sobrenomeunico|988776655|@teste\.com\.br|access_code_hash/, `${p} vaza dado`);
      assert.ok(!x.text.includes(code), `${p} vaza o código de acesso`);
    }
  } finally { await t.close(); }
});
