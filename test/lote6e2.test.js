'use strict';
// Lote 6E-2: atendimento (/ajuda) e caixa de mensagens do admin; "Não é sobre o site" vai para o WhatsApp do Yuri e não grava nada.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { start, fanBody } = require('./_helpers');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const T0 = Date.parse('2026-12-11T12:30:00Z');
const msg = (over = {}) => ({ topic: 'site', name: 'Bia Atendsobrenome', whatsapp: '(21) 97111-2233', message: 'Como confirmo presença? veja https://x.example/a',
  page: '/eu', consent: true, device: 'aparelho-1', ...over });

async function setup() {
  let now = T0;
  const t = await start({ now: () => now, checkinSecret: 's' });
  const cookie = await t.login();
  const admin = (p, method = 'GET', body) => t.req(p, { method, cookie, body: method === 'GET' ? undefined : body ?? {} });
  return { t, admin, db: t.app.store.db, tick: (ms) => { now += ms; } };
}

test('atendimento: grava, aparece no admin; sem contato 400; > 1000 caracteres 400; "nao_site" e parceria não gravam', async () => {
  const { t, admin, db } = await setup();
  try {
    const ok = await t.req('/api/atendimento', { method: 'POST', body: msg({ context: 'Sou Capitão de Bonde X' }) });
    assert.equal(ok.status, 201, ok.text);
    assert.deepEqual(ok.json, { ok: true }, 'a resposta não devolve dado nenhum');
    const list = (await admin('/api/admin/atendimento')).json;
    assert.equal(list.length, 1);
    assert.equal(list[0].status, 'nova');
    assert.equal(list[0].whatsapp, '+5521971112233');
    assert.equal(list[0].page, '/eu');
    assert.equal(list[0].context, 'Sou Capitão de Bonde X');
    assert.match(list[0].message, /https:\/\/x\.example\/a/, 'guarda como veio (o admin mostra em texto puro)');
    assert.equal((await t.req('/api/atendimento', { method: 'POST', body: msg({ whatsapp: '', email: '', device: 'd2' }) })).status, 400);
    assert.equal((await t.req('/api/atendimento', { method: 'POST', body: msg({ message: 'x'.repeat(1001), device: 'd3' }) })).status, 400);
    assert.equal((await t.req('/api/atendimento', { method: 'POST', body: msg({ message: 'y'.repeat(1000), whatsapp: '', email: 'bia@teste.com.br', device: 'd3' }) })).status, 201);
    assert.equal((await t.req('/api/atendimento', { method: 'POST', body: msg({ consent: false, device: 'd4' }) })).status, 400);
    for (const topic of ['nao_site', 'parceria', 'qualquer']) assert.equal((await t.req('/api/atendimento', { method: 'POST', body: msg({ topic, device: 'd5' }) })).status, 400, topic);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM support_messages').get().n, 2);
    // Filtros do admin.
    assert.equal((await admin('/api/admin/atendimento?assunto=toca')).json.length, 0);
    assert.equal((await admin('/api/admin/atendimento?status=nova&assunto=site')).json.length, 2);
    assert.equal((await admin('/api/admin/atendimento?status=xx')).status, 400);
    // Quem tem cadastro no aparelho responde pelo contato do cadastro (sem digitar; o telefone não volta).
    const f = await t.req('/api/fans', { method: 'POST', body: { ...fanBody({ name: 'Caio Fansobrenome', whatsapp: '(31) 98111-0000' }), email: 'caio@teste.com.br', age_decl: 'maior', games: ['cs2'] } });
    assert.equal(f.status, 201, f.text);
    const viaFan = await t.req('/api/atendimento', { method: 'POST', headers: { 'x-fan-token': f.json.fan_token }, body: msg({ topic: 'toca', name: '', whatsapp: null, use_fan_contact: true }) });
    assert.equal(viaFan.status, 201, viaFan.text);
    const last = (await admin('/api/admin/atendimento?assunto=toca')).json[0];
    assert.equal(last.name, 'Caio Fansobrenome');
    assert.equal(last.whatsapp, '+5531981110000');
    assert.equal(last.email, 'caio@teste.com.br');
    // Saúde e contador da aba.
    const h = (await admin('/api/admin/health')).json;
    assert.equal(h.items.find((i) => i.key === 'atendimento_new').count, 3);
    assert.equal(h.tabs.atendimento, 3);
  } finally { await t.close(); }
});

test('atendimento: 3 por aparelho por hora e 5 por IP por dia (429)', async () => {
  const { t, tick } = await setup();
  try {
    for (let i = 0; i < 3; i++) assert.equal((await t.req('/api/atendimento', { method: 'POST', body: msg({ device: 'mesmo' }) })).status, 201);
    assert.equal((await t.req('/api/atendimento', { method: 'POST', body: msg({ device: 'mesmo' }) })).status, 429, 'aparelho');
    tick(3601e3);
    assert.equal((await t.req('/api/atendimento', { method: 'POST', body: msg({ device: 'mesmo' }) })).status, 201, 'passou uma hora');
    tick(86401e3);
    for (let i = 0; i < 5; i++) assert.equal((await t.req('/api/atendimento', { method: 'POST', body: msg({ device: 'ap' + i }) })).status, 201);
    assert.equal((await t.req('/api/atendimento', { method: 'POST', body: msg({ device: 'outro' }) })).status, 429, 'IP');
  } finally { await t.close(); }
});

test('admin: muda status, nota e responsável (no log); arquivar não apaga; sem login 401', async () => {
  const { t, admin, db } = await setup();
  try {
    await t.req('/api/atendimento', { method: 'POST', body: msg() });
    const id = (await admin('/api/admin/atendimento')).json[0].id;
    assert.equal((await t.req('/api/admin/atendimento')).status, 401);
    assert.equal((await t.req('/api/admin/atendimento/' + id, { method: 'PATCH', body: { status: 'respondida' } })).status, 401);
    const up = await admin('/api/admin/atendimento/' + id, 'PATCH', { status: 'andamento', note: 'liguei', assignee: 'Yuri' });
    assert.equal(up.status, 200, up.text);
    assert.equal(up.json.note, 'liguei');
    assert.equal(up.json.assignee, 'Yuri');
    assert.equal((await admin('/api/admin/atendimento/' + id, 'PATCH', { status: 'apagada' })).status, 400);
    assert.equal((await admin('/api/admin/atendimento/' + id, 'PATCH', { status: 'arquivada' })).json.status, 'arquivada');
    assert.ok(db.prepare('SELECT archived_at FROM support_messages WHERE id = ?').get(id).archived_at, 'arquivada guarda a data (retenção)');
    const log = db.prepare("SELECT details FROM audit_log WHERE action = 'atendimento.update'").all();
    assert.equal(log.length, 2);
    assert.match(log[0].details, /"note_changed":true/);
    assert.ok(db.prepare("SELECT details FROM audit_log WHERE action LIKE 'atendimento.%'").all().every((l) => !/97111|Atendsobrenome|confirmo/.test(String(l.details))), 'log sem contato nem texto');
    assert.equal((await admin('/api/admin/health')).json.tabs.atendimento || 0, 0);
  } finally { await t.close(); }
});

test('privacidade: nenhuma rota pública expõe as mensagens de atendimento', async () => {
  const { t } = await setup();
  try {
    const post = await t.req('/api/atendimento', { method: 'POST', body: msg({ message: 'MensagemSecretaAtendimento', email: 'priv@teste.com.br', context: 'ContextoSecreto' }) });
    const out = [['POST /api/atendimento', post]];
    for (const p of ['/ajuda', '/ajuda?assunto=site', '/api/config', '/api/stats', '/api/venues', '/api/landing', '/api/groups', '/api/forum', '/eu', '/mapa', '/', '/js/ajuda.js', '/js/admin.js']) {
      out.push([p, await t.req(p)]);
    }
    for (const [p, r] of out) {
      assert.ok(r.status < 500, `${p} -> ${r.status}`);
      assert.doesNotMatch(r.text, /MensagemSecreta|ContextoSecreto|Atendsobrenome|97111|priv@teste|support_messages|device_hash/, `${p} expõe atendimento`);
    }
  } finally { await t.close(); }
});

test('/ajuda: página, cartões de assunto, botão do Yuri com o número do config, "Ajuda" no menu e nos rodapés', async () => {
  const { t } = await setup();
  try {
    const textos = JSON.parse(read('config', 'textos.json'));
    // Versão pública (GitHub): o número do botão vem vazio e é configurado por quem publica; o texto não cita pessoa.
    assert.equal(textos.atendimento_whatsapp_numero, '');
    assert.match(textos.atendimento_whatsapp_texto, /^Olá! Vim pelo FURIA Pelo Mundo e queria falar sobre: $/);
    assert.deepEqual(textos.atendimento_assuntos.map((a) => a.id), ['site', 'toca', 'comunidade', 'grupos', 'parceria', 'nao_site']);
    const page = await t.req('/ajuda');
    assert.equal(page.status, 200);
    assert.match(page.text, /\/js\/ajuda\.js/);
    assert.match(page.text, /name="viewport" content="width=device-width, initial-scale=1"/);
    const js = read('web', 'js', 'ajuda.js');
    assert.match(js, /https:\/\/wa\.me\/\$\{encodeURIComponent\(M\.tx\('atendimento_whatsapp_numero'\)\)\}\?text=\$\{encodeURIComponent\(M\.tx\('atendimento_whatsapp_texto'\)\)\}/, 'wa.me com número e texto do config');
    assert.match(js, /Falar no WhatsApp/);
    assert.match(js, /M\.tx\('atendimento_whatsapp_numero'\) \?/, 'sem número configurado, o botão não aparece');
    assert.match(js, /M\.openSupport/, 'parceria abre o popup de apoio');
    // O número fica só no config (o link do botão é montado a partir dele): nenhum arquivo do front escreve o número.
    for (const f of fs.readdirSync(path.join(ROOT, 'web')).filter((x) => x.endsWith('.html')).map((x) => x).concat(fs.readdirSync(path.join(ROOT, 'web', 'js')).map((x) => 'js/' + x))) {
      assert.doesNotMatch(read('web', f), /wa\.me\/\d{8,}/, `${f} escreve um número de WhatsApp fixo`);
    }
    // Entradas: menu "Mais" do mapa, rodapé de todas as páginas (common.js), rodapé da entrada, /eu e painel do Capitão.
    assert.match(read('web', 'index.html'), /href="\/ajuda[^"]*" id="l-ajuda"/);
    assert.match(read('web', 'js', 'map.js'), /#l-ajuda'\)\.innerHTML = `\$\{icon\('chat'\)\} Ajuda`/);
    assert.match(read('web', 'js', 'common.js'), /footer\.foot[\s\S]{0,300}\/ajuda\?de=[\s\S]{0,120}>Ajuda<\/a>/);
    assert.match(read('web', 'js', 'landing.js'), /href="\/ajuda[^"]*"[^>]*>Ajuda</);
    assert.match(read('web', 'js', 'eu.js'), /M\.helpLink\(\)/);
    assert.match(read('web', 'js', 'capitao.js'), /M\.helpLink\(helpCtx\(tc, v\)\)/);
    assert.match(read('web', 'js', 'common.js'), /Falar com a organização/);
    assert.match(read('web', 'admin.html'), /data-tab="atendimento">Atendimento</);
  } finally { await t.close(); }
});
