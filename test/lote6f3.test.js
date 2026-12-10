'use strict';
// Lote 6F-3: login simples com telefone + senha (sem 2FA). Senha com scrypt e sal por pessoa; limites por telefone e por IP.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { start, venueBody, fanBody } = require('./_helpers');

const WEB = path.join(__dirname, '..', 'web');
const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const PASS = 'FuriaSenha77';
const fh = (tk) => ({ 'x-fan-token': tk });

async function setup(opts = {}) {
  const t = await start({ rsvpLimit: 1000, ...opts });
  const cookie = await t.login();
  const admin = (p, method = 'GET', body) => t.req(p, { method, cookie, body: method === 'GET' ? undefined : body ?? {} });
  const create = (over = {}) => t.req('/api/fans', { method: 'POST', body: fanBody({ age_decl: 'maior', ...over }) });
  const login = (whatsapp, password) => t.req('/api/entrar/senha', { method: 'POST', body: { whatsapp, password } });
  return { t, db: t.app.store.db, admin, create, login };
}

test('cadastro com senha; senha curta = 400; entrar com telefone + senha cria token novo no aparelho', async () => {
  const { t, db, create, login } = await setup();
  try {
    assert.equal((await create({ password: 'abc' })).status, 400, 'senha com menos de 4');
    const r = await create({ password: PASS });
    assert.equal(r.status, 201, r.text);
    const fan = db.prepare("SELECT * FROM fans WHERE whatsapp = '+5511988776655'").get();
    assert.match(fan.password_hash, /^s1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    assert.ok(!fan.password_hash.includes(PASS));
    assert.equal((await t.req('/api/me', { headers: fh(r.json.fan_token) })).json.has_password, true);
    const ok = await login('11988776655', PASS);
    assert.equal(ok.status, 200, ok.text);
    assert.ok(ok.json.fan_token && ok.json.fan_token !== r.json.fan_token, 'token novo');
    assert.equal(ok.json.fan.first_name, 'Mariana');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fan_devices WHERE fan_id = ?').get(fan.id).n, 1);
    assert.equal((await t.req('/api/me', { headers: fh(ok.json.fan_token) })).status, 200, 'aparelho novo entra');
    assert.equal((await t.req('/api/me', { headers: fh(r.json.fan_token) })).status, 200, 'o antigo continua');
    assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'fan.login' AND details LIKE '%senha%'").get(), 'log de sucesso');
    // Sair deste aparelho: só o token deste aparelho deixa de valer.
    await t.req('/api/me/sair', { method: 'POST', headers: fh(ok.json.fan_token), body: {} });
    assert.equal((await t.req('/api/me', { headers: fh(ok.json.fan_token) })).status, 404);
    // Cadastro sem senha continua aceito pela API (a tela pede); quem não tem senha não entra por senha.
    const n = await create({ name: 'Bia Semsenha', whatsapp: '(21) 99888-1111', email: 'bia@x.com.br' });
    assert.equal(n.status, 201);
    assert.equal((await t.req('/api/me', { headers: fh(n.json.fan_token) })).json.has_password, false);
    const nf = await login('(21) 99888-1111', 'qualquer');
    assert.equal(nf.status, 401); assert.equal(nf.json.error, 'Telefone ou senha não conferem.');
  } finally { await t.close(); }
});

test('senha errada = 401 com mensagem única; limite por telefone (10) e por IP (30) = 429; falhas no log sem a senha', async () => {
  const { t, db, create, login } = await setup();
  try {
    await create({ password: PASS });
    const bad = await login('(11) 98877-6655', 'errada1');
    assert.equal(bad.status, 401); assert.equal(bad.json.error, 'Telefone ou senha não conferem.');
    const none = await login('(11) 90000-0000', PASS);
    assert.equal(none.status, 401); assert.equal(none.json.error, bad.json.error, 'mesma mensagem sem cadastro');
    for (let i = 0; i < 9; i++) await login('(11) 98877-6655', 'errada' + i); // 10 falhas
    assert.equal((await login('(11) 98877-6655', PASS)).status, 429, '11ª tentativa do telefone, mesmo com a senha certa');
    assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'fan.login_fail' AND details LIKE '%senha%'").get(), 'log de falha');
    assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'fan.login_limit'").get());
    // Por IP: 30 por hora somando telefones diferentes.
    const { t: t2, create: c2, login: l2 } = await setup();
    try {
      await c2({ password: PASS });
      for (let i = 0; i < 29; i++) await l2(`(11) 9701${String(i).padStart(2, '0')}-0000`, 'xxxx');
      assert.equal((await l2('(11) 98877-6655', PASS)).status, 200, '30ª tentativa do IP ainda vale');
      assert.equal((await l2('(11) 98877-6655', PASS)).status, 429, '31ª do IP');
    } finally { await t2.close(); }
    const logs = db.prepare('SELECT details FROM audit_log').all().map((x) => x.details || '').join('\n');
    for (const s of [PASS, 'errada1', 'errada7']) assert.ok(!logs.includes(s), `log tem a senha ${s}`);
  } finally { await t.close(); }
});

test('trocar senha logado; senha nunca em resposta, log, CSV ou rota pública; sal por pessoa', async () => {
  const { t, db, admin, create, login } = await setup();
  try {
    const a = await create({ password: PASS });
    const b = await create({ name: 'Rui Mesmasenha', whatsapp: '(31) 97777-2222', email: 'rui@x.com.br', password: PASS });
    const [ha, hb] = ['+5511988776655', '+5531977772222'].map((w) => db.prepare('SELECT password_hash FROM fans WHERE whatsapp = ?').get(w).password_hash);
    assert.notEqual(ha, hb, 'mesma senha, hashes diferentes');
    assert.notEqual(ha.split('$')[1], hb.split('$')[1], 'sal diferente');
    // Trocar: logado no aparelho vale direto; senha atual (se vier) precisa conferir; nova curta = 400; entrada rápida = 409.
    assert.equal((await t.req('/api/me/senha', { method: 'POST', body: { password: 'nova1234' } })).status, 401, 'sem aparelho');
    assert.equal((await t.req('/api/me/senha', { method: 'POST', headers: fh(a.json.fan_token), body: { password: '12' } })).status, 400);
    assert.equal((await t.req('/api/me/senha', { method: 'POST', headers: fh(a.json.fan_token), body: { current: 'naoeessa', password: 'nova1234' } })).status, 401);
    const ch = await t.req('/api/me/senha', { method: 'POST', headers: fh(a.json.fan_token), body: { password: 'nova1234' } });
    assert.equal(ch.status, 200, ch.text);
    assert.equal((await login('(11) 98877-6655', PASS)).status, 401, 'a antiga não vale mais');
    assert.equal((await login('(11) 98877-6655', 'nova1234')).status, 200);
    assert.equal((await t.req('/api/me/senha', { method: 'POST', headers: fh(a.json.fan_token), body: { current: 'nova1234', password: PASS } })).status, 200, 'com a atual certa');
    assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'fan.password_change'").get());
    const g = await t.req('/api/venues', { method: 'POST', body: venueBody() });
    assert.equal(g.status, 201);
    // Nenhuma resposta, log ou CSV contém a senha ou o hash.
    const outs = [a, b, ch, await login('(11) 98877-6655', PASS), await t.req('/api/me', { headers: fh(a.json.fan_token) }),
      await admin('/api/admin/fans?q=Mariana'), await admin('/api/admin/log'), await t.req('/eu'), await t.req('/api/stats'), await t.req('/api/ranking'),
      await t.req('/api/pins'), await t.req('/api/venues')];
    for (const kind of ['rsvps', 'venues', 'points', 'groups', 'recruit']) outs.push(await admin(`/api/admin/export/${kind}.csv`));
    for (const r of outs) {
      assert.ok(r.status < 500, r.text);
      for (const s of [PASS, 'nova1234', ha.split('$')[2], hb.split('$')[2], 'password_hash']) assert.ok(!r.text.includes(s), `resposta expõe ${s}`);
    }
    const fans = (await admin('/api/admin/fans?q=Mariana')).json;
    assert.equal(fans[0].has_password, true);
    const logs = db.prepare('SELECT details FROM audit_log').all().map((x) => x.details || '').join('\n');
    for (const s of [PASS, 'nova1234']) assert.ok(!logs.includes(s));
  } finally { await t.close(); }
});

test('entrada rápida → completar cadastro com senha; link do admin permite criar senha nova', async () => {
  const { t, db, admin, create, login } = await setup();
  try {
    // Completar: senha curta = 400; com senha válida, entra por telefone + senha.
    const v = await t.req('/api/venues', { method: 'POST', body: venueBody({ name: 'Bar Senha' }) });
    const vid = db.prepare('SELECT id FROM venues WHERE slug = ?').get(v.json.slug).id;
    await admin('/api/admin/venues/' + vid, 'PATCH', { status: 'aprovado' });
    db.prepare('UPDATE screenings SET host_confirmed = 1').run();
    const g = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.json.slug, match_id: 1, age_decl: 'maior', guest: { name: 'Juca Rapido', consent_data: true } } });
    assert.equal(g.status, 200, g.text);
    assert.equal((await t.req('/api/me/senha', { method: 'POST', headers: fh(g.json.fan_token), body: { password: PASS } })).status, 409, 'entrada rápida completa antes');
    const body = { whatsapp: '(11) 97000-4444', email: 'juca@x.com.br', consent_data: true };
    assert.equal((await t.req('/api/me/completar', { method: 'POST', headers: fh(g.json.fan_token), body: { ...body, password: '123' } })).status, 400);
    const c = await t.req('/api/me/completar', { method: 'POST', headers: fh(g.json.fan_token), body: { ...body, password: PASS } });
    assert.equal(c.status, 200, c.text);
    assert.ok(!c.text.includes(PASS));
    assert.equal((await login('(11) 97000-4444', PASS)).status, 200);
    // Esqueci a senha: admin gera o link de uso único; quem entra por ele cria uma senha nova sem a antiga.
    await create({ password: PASS });
    const id = db.prepare("SELECT id FROM fans WHERE whatsapp = '+5511988776655'").get().id;
    const l = await admin(`/api/admin/fans/${id}/access-link`, 'POST');
    const use = await t.req('/api/entrar/link', { method: 'POST', body: { token: /#acesso=(.+)$/.exec(l.json.url)[1] } });
    assert.equal(use.status, 200, use.text);
    assert.equal(use.json.set_password, true);
    const ns = await t.req('/api/me/senha', { method: 'POST', headers: fh(use.json.fan_token), body: { password: 'outra99' } });
    assert.equal(ns.status, 200, ns.text);
    assert.equal((await login('(11) 98877-6655', PASS)).status, 401);
    assert.equal((await login('(11) 98877-6655', 'outra99')).status, 200);
    // O código de acesso do 6F-1 continua funcionando como alternativa.
    const code = (await t.req('/api/me/codigo', { method: 'POST', headers: fh(use.json.fan_token), body: {} })).json.access_code;
    assert.equal((await t.req('/api/entrar', { method: 'POST', body: { whatsapp: '(11) 98877-6655', code } })).status, 200);
  } finally { await t.close(); }
});

test('telas: Entrar com telefone + senha, código como alternativa, "Esqueci a senha" abre /ajuda, campo "Crie uma senha"', () => {
  const eu = read('js', 'eu.js'), common = read('js', 'common.js');
  assert.match(eu, /<h2>Entrar<\/h2>/);
  assert.match(eu, /\/api\/entrar\/senha/);
  assert.match(eu, /Entrar com código de acesso/);
  assert.match(eu, /Esqueci a senha/);
  assert.match(eu, /assunto=site&msg=\$\{encodeURIComponent\('Esqueci minha senha'\)\}/);
  assert.match(eu, /Crie uma senha para entrar em outro celular/);
  assert.match(eu, /Trocar minha senha/);
  assert.match(eu, /\/api\/me\/senha/);
  assert.match(common, /Crie uma senha/);
  assert.match(common, /Use algo que você lembre/);
  assert.match(common, /href="\/eu#entrar">Entrar<\/a>/);
  assert.match(read('js', 'ajuda.js'), /qs\.get\('msg'\)/);
  // A senha vem logo depois do WhatsApp nos formulários de cadastro completo.
  assert.match(common, /name="whatsapp" required inputmode="tel" autocomplete="tel" placeholder="\(11\) 98765-4321"><\/label>\n\s*\$\{M\.passField\(\)\}/);
  assert.match(eu, /name="whatsapp" required inputmode="tel" autocomplete="tel" placeholder="\(11\) 98765-4321"><\/label>\n\s*\$\{M\.passField\(\)\}/);
});
