'use strict';
// Lote 6E: e-mail e nick no cadastro, idade sem repetição, lista de presença da watch party, "Divulgar meu grupo" e diretório de grupos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { start, venueBody, fanBody } = require('./_helpers');
const { makeToken } = require('../src/checkin');

const ROOT = path.join(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const T0 = Date.parse('2026-12-11T12:30:00Z'); // durante o jogo 1

async function setup() {
  const t = await start({ now: () => T0, checkinSecret: 's', rsvpLimit: 1000, torcidaSubmitLimit: 1000 });
  const cookie = await t.login();
  const db = t.app.store.db;
  const admin = (p, method = 'GET', body) => t.req(p, { method, cookie, body: method === 'GET' ? undefined : body ?? {} });
  async function venue(name, over = {}) {
    const r = await t.req('/api/venues', { method: 'POST', body: venueBody({ name, ...over }) });
    const id = db.prepare('SELECT id FROM venues WHERE slug = ?').get(r.json.slug).id;
    await admin('/api/admin/venues/' + id, 'PATCH', { status: 'aprovado' });
    const link = (await admin(`/api/admin/venues/${id}/host-link`, 'POST')).json.url;
    return { id, slug: r.json.slug, host: { 'x-host-token': new URL(link).hash.slice(3) } };
  }
  return { t, db, admin, venue };
}

async function loadFront(base) {
  const store = {};
  const ctx = {
    URLSearchParams, URL, console, setTimeout, clearTimeout, navigator: {}, history: { replaceState() {} },
    location: { search: '', pathname: '/grupos', hash: '', href: base + '/grupos' },
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    document: { body: null, documentElement: { dataset: {}, classList: { add() {} }, style: { setProperty() {} } }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} },
    fetch: (p, init) => fetch(base + p, init),
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('js', 'secoes.js'), ctx);
  vm.runInContext(read('js', 'common.js'), ctx);
  await ctx.M.config();
  return ctx.M;
}

test('cadastro: e-mail obrigatório, nick opcional e limpo; "Primeiro nome (nick)" no ranking; e-mail nunca em rota pública, só no CSV do admin', async () => {
  const { t, admin, venue } = await setup();
  try {
    const body = (over = {}) => ({ name: 'Rafa Sobrenomeseis', whatsapp: '(19) 98222-0001', city: 'Campinas', uf: 'SP', age_decl: 'maior', email: 'Rafa@Teste.com.br', consent_data: true, ...over });
    assert.equal((await t.req('/api/fans', { method: 'POST', body: body({ email: undefined }) })).status, 400, 'sem e-mail');
    assert.equal((await t.req('/api/fans', { method: 'POST', body: body({ email: 'rafa@' }) })).status, 400, 'e-mail inválido');
    assert.equal((await t.req('/api/fans', { method: 'POST', body: body({ nick: 'zap 11 98765-4321' }) })).status, 400, 'nick com telefone');
    assert.equal((await t.req('/api/fans', { method: 'POST', body: body({ nick: 'x' }) })).status, 400, 'nick curto');
    const ok = await t.req('/api/fans', { method: 'POST', body: body({ nick: 'fã da furia' }) });
    assert.equal(ok.status, 201, ok.text);
    const row = t.app.store.db.prepare("SELECT email, nick, consent_version FROM fans WHERE whatsapp = '+5519982220001'").get();
    assert.deepEqual({ ...row }, { email: 'rafa@teste.com.br', nick: 'fã da FURIA', consent_version: 2 });
    const sem = await t.req('/api/fans', { method: 'POST', body: body({ whatsapp: '(19) 98222-0002' }) });
    assert.equal(sem.status, 201, 'nick é opcional');
    const me = await t.req('/api/me', { headers: { 'x-fan-token': ok.json.fan_token } });
    assert.equal(me.json.public_name, 'Rafa (fã da FURIA)');
    assert.equal(me.json.has_email, true);
    assert.doesNotMatch(me.text, /teste\.com\.br/, '/api/me não devolve o e-mail');
    // Editar: nick novo; e-mail vazio mantém o atual.
    const up = await t.req('/api/me', { method: 'PATCH', headers: { 'x-fan-token': ok.json.fan_token }, body: { nick: 'Rafinha', email: '' } });
    assert.equal(up.status, 200, up.text);
    assert.equal(t.app.store.db.prepare("SELECT email FROM fans WHERE whatsapp = '+5519982220001'").get().email, 'rafa@teste.com.br');
    // Ranking: "Primeiro nome (nick)".
    const v = await venue('Bar Nick');
    const r = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, fan_token: ok.json.fan_token } });
    assert.equal(r.status, 200, r.text);
    const rk = await t.req('/api/ranking?tab=fans');
    const vr = await t.req(`/api/venues/${v.slug}/ranking`);
    assert.ok([...(rk.json.rows || []), ...(vr.json.rows || [])].some((x) => x.name === 'Rafa (Rafinha)'), 'nick no ranking');
    for (const p of ['/api/ranking?tab=fans', `/api/venues/${v.slug}/ranking`, `/api/venues/${v.slug}`, '/api/venues', `/toca/${v.slug}`]) {
      assert.doesNotMatch((await t.req(p)).text, /teste\.com\.br|Sobrenomeseis/, `${p} expõe e-mail ou sobrenome`);
    }
    const csv = await admin('/api/admin/export/rsvps.csv');
    assert.match(csv.text.split('\r\n')[0], /\bnick\b.*\bemail\b/);
    assert.match(csv.text, /rafa@teste\.com\.br/);
    // Entrada leve (confirmar presença sem cadastro) também exige e-mail.
    const light = { name: 'Leo Sobrenomeleve', whatsapp: '(11) 97654-0001', consent_data: true };
    assert.equal((await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: light } })).status, 400);
    assert.equal((await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: { ...light, email: 'leo@teste.com.br' } } })).status, 200);
    // Formulários: e-mail e nick no cadastro do Eu, na entrada leve e no "Editar meus dados"; aviso para quem não tem e-mail.
    const common = read('js', 'common.js'), eu = read('js', 'eu.js');
    assert.match(common, /M\.lightFields = \(\) => `[\s\S]*?M\.emailNickFields\(\)/);
    assert.match(common, /name="email" type="email" required/);
    assert.match(common, /name="nick"/);
    assert.match(eu, /M\.emailNickFields\(\)/);
    assert.match(eu, /<input name="nick"/);
    assert.match(eu, /M\.tx\('email_missing'\)/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'textos.json'), 'utf8')).email_missing, 'Complete seu cadastro: falta o e-mail.');
  } finally { await t.close(); }
});

test('consentimento: texto novo cita e-mail e quem cuida da Toca; Capitão/anfitrião/divulgar grupo com e-mail opcional', async () => {
  const { t, db } = await setup();
  try {
    const tx = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'textos.json'), 'utf8'));
    for (const k of ['consent_data', 'consent_data_short']) { assert.match(tx[k], /e-mail/); assert.match(tx[k], /nick/); assert.match(tx[k], /\{unidade\}/); }
    assert.match(read('js', 'grupo-divulgar.js'), /name="semail" type="email"/);
    assert.match(read('js', 'grupo-cadastrar.js'), /name="cemail" type="email"/);
    const g = await t.req('/api/groups', { method: 'POST', body: { name: 'Grupo Email', invite_url: 'https://chat.whatsapp.com/Email6E', type: 'regiao', uf: 'SP', language: 'pt',
      admin_declared: true, rules_accepted: true, submitter: { name: 'Lia Sobrenomeseis', whatsapp: '(11) 97111-0661', email: 'lia@teste.com.br', consent_data: true } } });
    assert.equal(g.status, 201, g.text);
    assert.equal(db.prepare("SELECT submitter_email FROM groups WHERE invite_url = 'https://chat.whatsapp.com/Email6E'").get().submitter_email, 'lia@teste.com.br');
    const g2 = await t.req('/api/groups', { method: 'POST', body: { name: 'Grupo Sem Email', invite_url: 'https://chat.whatsapp.com/Email6F', type: 'regiao', uf: 'SP', language: 'pt',
      admin_declared: true, rules_accepted: true, submitter: { name: 'Lia Sobrenomeseis', whatsapp: '(11) 97111-0661', consent_data: true } } });
    assert.equal(g2.status, 201, 'e-mail opcional para quem divulga');
    const c = await t.req('/api/torcidas', { method: 'POST', body: { name: 'Bonde Email', scope: 'estadual', uf: 'SP', city: 'Campinas', games: ['cs2'],
      captain: { name: 'Rui Sobrenomeseis', whatsapp: '(11) 97111-0662', email: 'rui@teste.com.br', consent_data: true } } });
    assert.equal(c.status, 201, c.text);
    assert.equal(db.prepare("SELECT email FROM captains WHERE whatsapp = '+5511971110662'").get().email, 'rui@teste.com.br');
  } finally { await t.close(); }
});

test('idade: nenhuma tela fala em "13 anos" (só a pergunta frequente e os termos); sem resposta continua 400 com a mensagem curta', async () => {
  const { t, venue } = await setup();
  try {
    for (const dir of ['js', '.']) for (const f of fs.readdirSync(path.join(WEB, dir)).filter((x) => /\.(js|html)$/.test(x))) {
      assert.doesNotMatch(read(dir, f), /13 anos|a partir de 13/i, `${f} repete a idade mínima`);
    }
    const tx = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'textos.json'), 'utf8'));
    const where = Object.entries(tx).filter(([, v]) => /13 anos/.test(JSON.stringify(v))).map(([k]) => k);
    assert.deepEqual(where.sort(), ['faq', 'terms_age']);
    assert.match(read('js', 'common.js'), /'Responda a pergunta da idade\.'/);
    assert.doesNotMatch(read('js', 'common.js') + read('js', 'eu.js'), /Escolha uma das opções de idade/);
    // Quem já declarou não vê os chips de novo.
    assert.match(read('js', 'common.js'), /fan\.age_decl \? '' : M\.ageChips\(\)/);
    assert.match(read('js', 'checkin.js'), /fan\.age_decl \? '' : M\.ageChips\(fan\)/);
    const r = await t.req('/api/fans', { method: 'POST', body: fanBody({ whatsapp: '(19) 98222-0101' }) });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'Responda a pergunta da idade.');
    const v = await venue('Bar Idade');
    const rs = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, fan: fanBody({ whatsapp: '(19) 98222-0102' }) } });
    assert.equal(rs.status, 400);
    assert.doesNotMatch(rs.json.error, /13/);
  } finally { await t.close(); }
});

test('lista de presença: Capitão vê nome, nick, WhatsApp, e-mail, status e check-in; CSV; outro link e sem link não veem; log; admin vê a mesma', async () => {
  const { t, db, admin, venue } = await setup();
  try {
    const v = await venue('Bar Lista'), outro = await venue('Bar Outro', { host: { name: 'Ze Outro', whatsapp: '(21) 97766-0002', consent_data: true } });
    const rsvp = (fan, status = 'vou') => t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, status, age_decl: 'maior', fan } });
    const a = await rsvp(fanBody({ name: 'Ana Sobrenomelista', whatsapp: '(11) 97000-6001', email: 'ana@teste.com.br', nick: 'aninha' }));
    const b = await rsvp(fanBody({ name: 'Bia Sobrenomelista', whatsapp: '(11) 97000-6002', email: 'bia@teste.com.br' }), 'talvez');
    const c = await rsvp(fanBody({ name: 'Caio Sobrenomelista', whatsapp: '(11) 97000-6003', email: 'caio@teste.com.br' }));
    const d = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, status: 'vou', age_decl: 'menor_acompanhado',
      fan: fanBody({ name: 'Duda Sobrenomelista', whatsapp: '(11) 97000-6004', email: 'duda@teste.com.br' }) } });
    for (const x of [a, b, c, d]) assert.equal(x.status, 200, x.text);
    // Caio: cadastro antigo (texto v1) e a confirmação também de antes da mudança → sem telefone/e-mail na lista.
    db.prepare("UPDATE fans SET consent_version = 1 WHERE whatsapp = '+5511970006003'").run();
    db.prepare("UPDATE rsvps SET consent_version = 1 WHERE fan_id = (SELECT id FROM fans WHERE whatsapp = '+5511970006003')").run();
    const sid = db.prepare('SELECT id FROM screenings WHERE venue_id = ? AND match_id = 1').get(v.id).id;
    const qr = makeToken('s', sid, T0).token;
    assert.equal((await t.req('/api/checkin', { method: 'POST', body: { token: qr, fan_token: a.json.fan_token } })).status, 200);

    assert.equal((await t.req('/api/host/games/1/presenca')).status, 401, 'sem link');
    assert.equal((await t.req('/api/host/games/1/presenca', { headers: { 'x-host-token': 'invalido' } })).status, 401, 'link inválido');
    const l = await t.req('/api/host/games/1/presenca', { headers: v.host });
    assert.equal(l.status, 200, l.text);
    assert.deepEqual(l.json.rows.map((x) => x.name), ['Ana Sobrenomelista', 'Caio Sobrenomelista', 'Duda Sobrenomelista', 'Bia Sobrenomelista'], 'check-in, Vou, Talvez');
    const ana = l.json.rows[0];
    assert.equal(ana.nick, 'aninha'); assert.equal(ana.whatsapp, '+5511970006001'); assert.equal(ana.email, 'ana@teste.com.br');
    assert.equal(ana.status, 'vou'); assert.equal(ana.checked_in, true); assert.ok(ana.checkin_at); assert.equal(ana.first_time, true);
    assert.equal(l.json.rows[1].whatsapp, null, 'sem aceite do texto novo: sem telefone');
    assert.equal(l.json.rows[1].email, null);
    assert.equal(l.json.rows[2].minor, true);
    assert.deepEqual(l.json.totals, { confirmed: 3, maybe: 1, checkins: 1, rate: 33, minors: 1, first_time: 1 });
    assert.equal(l.json.match.venue, 'Bar Lista');
    // Outro Capitão: o link dele só abre a lista da Toca dele (sem ninguém daqui).
    const o = await t.req('/api/host/games/1/presenca', { headers: outro.host });
    assert.equal(o.status, 200);
    assert.doesNotMatch(o.text, /Sobrenomelista|teste\.com\.br/);
    const csv = await t.req('/api/host/games/1/presenca.csv', { headers: v.host });
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-type'), /text\/csv/);
    assert.equal(csv.text.replace(/^﻿/, '').split('\r\n')[0], 'nome,nick,whatsapp,email,status,confirmou_em,checkin,checkin_em,menor_acompanhado,primeira_vez,comunidade,acompanhante_de'); // Lote 6F-1: coluna nova a pedido do dono
    assert.match(csv.text, /Ana Sobrenomelista,aninha,\+5511970006001,ana@teste\.com\.br,vou,/);
    assert.equal((await t.req('/api/host/games/1/presenca.csv')).status, 401);
    const log = db.prepare("SELECT action, actor FROM audit_log WHERE action LIKE 'attendance.%' ORDER BY id").all().map((x) => `${x.action} ${x.actor}`);
    assert.deepEqual(log, [`attendance.view host:${v.id}`, `attendance.view host:${outro.id}`, `attendance.csv host:${v.id}`]);
    // Admin: mesma lista pela aba de Tocas; 30 dias depois do jogo, fecha.
    const ad = await admin(`/api/admin/venues/${v.id}/games/1/presenca`);
    assert.equal(ad.status, 200);
    assert.equal(ad.json.rows.length, 4);
    assert.equal((await t.req(`/api/admin/venues/${v.id}/games/1/presenca`)).status, 401, 'admin sem sessão');
    assert.ok((await admin('/api/admin/venues')).json.find((x) => x.id === v.id).lists.some((g) => g.id === 1));
    db.prepare("UPDATE matches SET start_utc = '2026-11-01T12:00:00Z' WHERE id = 1").run();
    assert.equal((await t.req('/api/host/games/1/presenca', { headers: v.host })).status, 410);
    // Telas: botão no painel e no admin, CSV e impressão.
    assert.match(read('js', 'capitao.js'), /Lista de presença/);
    assert.match(read('js', 'admin.js'), /\/presenca`/);
    assert.match(read('js', 'common.js'), /Baixar CSV[\s\S]*Imprimir/);
  } finally { await t.close(); }
});

test('"Quem esteve aqui": sem token só a contagem; quem fez check-in ou é da comunidade da Toca oficial vê "Primeiro nome (nick)"; oculto vira anônimo', async () => {
  const { t, db, admin, venue } = await setup();
  try {
    const v = await venue('Bar Presenca');
    const sid = db.prepare('SELECT id FROM screenings WHERE venue_id = ? AND match_id = 1').get(v.id).id;
    const qr = makeToken('s', sid, T0).token;
    const ck = (fan) => t.req('/api/checkin', { method: 'POST', body: { token: qr, age_decl: 'maior', fan } });
    const a = await ck(fanBody({ name: 'Ana Sobrenomeaqui', whatsapp: '(11) 97000-7001', email: 'ana7@teste.com.br', nick: 'aninha' }));
    const b = await ck(fanBody({ name: 'Bia Sobrenomeaqui', whatsapp: '(11) 97000-7002', email: 'bia7@teste.com.br' }));
    assert.equal(a.status, 200, a.text); assert.equal(b.status, 200, b.text);
    await t.req('/api/me/rankings', { method: 'PUT', body: { visible: false }, headers: { 'x-fan-token': b.json.fan_token } });
    const fora = await t.req('/api/fans', { method: 'POST', body: fanBody({ whatsapp: '(11) 97000-7003', email: 'fora@teste.com.br', age_decl: 'maior' }) });
    const membro = await t.req('/api/fans', { method: 'POST', body: fanBody({ name: 'Caio Membro', whatsapp: '(11) 97000-7004', email: 'caio7@teste.com.br', age_decl: 'maior' }) });
    const p = `/api/venues/${v.slug}/presenca/1`;
    const anon = await t.req(p);
    assert.deepEqual(anon.json, { started: true, count: 2, can_see: false });
    assert.deepEqual((await t.req(p, { headers: { 'x-fan-token': fora.json.fan_token } })).json, { started: true, count: 2, can_see: false });
    const seen = await t.req(p, { headers: { 'x-fan-token': a.json.fan_token } });
    assert.deepEqual(seen.json.people, [{ name: 'Ana (aninha)', anonymous: false }, { name: null, anonymous: true }]);
    assert.doesNotMatch(seen.text, /Sobrenomeaqui|teste\.com\.br|\+55/);
    // Membro da comunidade cuja Toca oficial é esta: vê sem ter feito check-in.
    const c = await admin('/api/admin/torcidas', 'POST', { name: 'Turma Presenca', city: 'Campinas', uf: 'SP', seat: v.slug, captain: { name: 'Gil X', whatsapp: '(11) 97111-0771' } });
    assert.equal(c.status, 201, c.text);
    db.prepare("INSERT INTO collective_members (collective_id, fan_id, official, joined_at) VALUES (?, (SELECT id FROM fans WHERE whatsapp = '+5511970007004'), 0, '2026-12-11T00:00:00Z')").run(c.json.id);
    assert.equal((await t.req(p, { headers: { 'x-fan-token': membro.json.fan_token } })).json.can_see, true);
    // Jogo que ainda não começou: nada.
    assert.deepEqual((await t.req(`/api/venues/${v.slug}/presenca/2`, { headers: { 'x-fan-token': a.json.fan_token } })).json, { started: false, count: 0, can_see: false });
    const toca = read('js', 'toca.js');
    assert.match(toca, /Quem esteve aqui/);
    assert.match(toca, /M\.tx\('presenca_anon'\)/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'textos.json'), 'utf8')).presenca_anon, 'Torcedor');
  } finally { await t.close(); }
});

test('"Divulgar meu grupo": tela final "Recebemos seu grupo" com resumo, 3 passos e "Divulgar outro grupo" como ação principal', () => {
  const js = read('js', 'grupo-divulgar.js');
  assert.match(js, /Recebemos seu grupo/);
  assert.match(js, /<dl class="card sent-summary">[\s\S]*Nome[\s\S]*Jogo[\s\S]*Abrangência[\s\S]*No diretório/);
  assert.match(js, /O que acontece agora[\s\S]*A organização revisa[\s\S]*confirmação no WhatsApp[\s\S]*aparece no diretório/);
  assert.match(js, /<a class="btn primary" href="\/grupos\/cadastrar">[^<]*\$\{icon\('plus'\)\} Divulgar outro grupo<\/a>/);
  assert.match(js, /<a class="btn ghost" href="\/comunidades\/trazer">[\s\S]*Transformar em comunidade/);
  assert.match(js, /Voltar ao início/);
  assert.doesNotMatch(js, /Grupo enviado!|>Ver os grupos</);
  assert.match(js, />Variado</);
  const eu = read('js', 'eu.js');
  assert.match(eu, /<h2>Meus grupos<\/h2>/);
  assert.doesNotMatch(eu, /Grupos de WhatsApp<\/span><a class="btn ghost" href="\/grupos">Ver grupos/);
  assert.match(eu, /Abrir no WhatsApp/);
  assert.match(eu, /Grupos do seu estado/);
  assert.match(eu, /me\.games/);
});

test('grupos: série vira seção com um bloco e um "Entrar" por grupo; lotado sem botão; atalho do próximo com vaga; "Entrei" no aparelho; "Variado"; sem convite no HTML', async () => {
  const { t, db } = await setup();
  try {
    const ins = (name, over) => t.app.store.groups.insert({ name, type: 'jogo', modality_id: 'cs2', invite_url: `https://chat.whatsapp.com/CONV${name.replace(/\W/g, '')}`, status: 'aprovado', ...over });
    for (let i = 1; i <= 14; i++) ins(`FURIA CS2 #${i}`, { capacity: 2000, members_count: i === 2 ? 2000 : 100 * i });
    ins('Avulso Sem Jogo', { modality_id: null, type: 'regiao' });
    db.prepare('DELETE FROM groups WHERE is_demo = 1').run();
    const r = await t.req('/api/groups?frente=esports');
    assert.doesNotMatch(r.text, /CONV|chat\.whatsapp\.com|invite_url/);
    const serie = r.json.find((g) => g.kind === 'serie');
    assert.equal(serie.count, 14);
    assert.deepEqual(serie.groups.slice(0, 3).map((x) => [x.n, x.capacity, x.full]), [[1, 2000, false], [2, 2000, true], [3, 2000, false]]);
    const M = await loadFront(t.base);
    const all = M.serieSection(serie, { all: true });
    assert.equal((all.match(/class="sg[ "]/g) || []).length, 14, 'um bloco por grupo');
    for (const x of serie.groups.filter((g) => !g.full)) assert.match(all, new RegExp(`href="/g/${x.slug}"[^>]*data-join="${x.slug}"`), `Entrar do ${x.name}`);
    // Lote 6G (pedido do dono): no lugar de vagas, pessoas; lotado = "Lotado · N pessoas", ainda sem botão.
    assert.match(all, /<div class="sg full"[^>]*>\s*<span class="sg-n">#2<\/span>[\s\S]*?Lotado · 2\.000 pessoas<\/span>\s*<\/div>/, 'lotado sem botão');
    assert.match(all, /href="\/g\/serie\/[^"]+"[^>]*>[\s\S]*?Entrar no próximo com vaga/);
    assert.match(all, /data-sfree/);
    assert.match(all, /FURIA CS2 <span class="dim">· 12\.300 pessoas em 14 grupos/);
    assert.match(all, /<span class="sg-n">#5<\/span>\s*<b class="sg-pc">500<\/b>/);
    assert.doesNotMatch(all, /\d vagas?\b/, 'sem "N vagas" sobrando');
    // Mais de 12: os 12 primeiros com vaga e "Ver todos os 14".
    const short = M.serieSection(serie, {});
    assert.equal((short.match(/class="sg[ "]/g) || []).length, 12);
    assert.doesNotMatch(short, /sg-n">#2</);
    assert.match(short, /Ver todos os 14/);
    // Só com vaga.
    assert.doesNotMatch(M.serieSection(serie, { free: true, all: true }), /class="sg full"/);
    // Modo lista: linhas "#N · pessoas · Entrar".
    assert.match(M.serieSection(serie, { all: true }, 'lista'), /<li class="row small sg-row"[^>]*><span[^>]*><b>#1<\/b> · 100 pessoas<\/span>[\s\S]*?Entrar<\/a>/);
    // "Entrei": guardado no aparelho, com "desmarcar".
    const s1 = serie.groups[0].slug;
    M.joined.add(s1, 'FURIA CS2 #1');
    assert.match(M.serieSection(serie, { all: true }), new RegExp(`Entrei<\\/span><button[^>]*data-unjoin="${s1}">desmarcar`));
    M.joined.del(s1);
    assert.doesNotMatch(M.serieSection(serie, { all: true }), /Entrei/);
    // Etiqueta "Variado" no grupo sem jogo.
    const solo = r.json.find((g) => g.name === 'Avulso Sem Jogo');
    assert.match(M.groupCard(solo), /<span class="tag game-tag">Variado<\/span>/);
    assert.match(M.groupCard(solo), /data-join="avulso-sem-jogo"/);
    // Sem UF em nenhum grupo: nada de "Nacional" sozinho.
    const secs = M.bySections(r.json, () => 'x');
    assert.doesNotMatch(secs, /Nacional/);
    assert.match(secs, /data-secao="todos"/);
    const g = read('js', 'grupos.js');
    assert.match(g, /Entre em quantos grupos quiser: por jogo, pela sua cidade e pelos eventos\./);
    assert.match(g, /M\.serieSection\(g, serieSt\.get\(g\.series\) \|\| \{\}, view\)/);
    assert.match(g, /renderGrid\(com\) \+ series\.map/);
    assert.match(read('css', 'app.css'), /\.serie-grid \{ display: grid; grid-template-columns: repeat\(3,/);
    assert.match(read('css', 'app.css'), /\.serie-grid \{ grid-template-columns: repeat\(6,/);
  } finally { await t.close(); }
});
