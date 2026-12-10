'use strict';
// Lote 6G: seletor "e-sports · Futebol", página de entrada do futebol, grupos por frente (groups.front), "N pessoas" no lugar de vagas,
// chips sem 0, total do topo e "Leve a FURIA pro seu bar" (/indicar-bar).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { start } = require('./_helpers');
const { openDb } = require('../src/db');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, 'web', ...p), 'utf8');
const T0 = Date.parse('2026-12-10T12:00:00Z');

async function setup(opts = {}) {
  const t = await start({ now: () => T0, ...opts });
  const cookie = await t.login();
  const db = t.app.store.db;
  const admin = (p, method = 'GET', body) => t.req(p, { method, cookie, body: method === 'GET' ? undefined : body ?? {} });
  const ins = (name, over = {}) => t.app.store.groups.insert({ name, type: 'regiao', invite_url: `https://chat.whatsapp.com/G6${name.replace(/\W/g, '')}`, status: 'aprovado', ...over });
  return { t, db, admin, ins };
}

async function loadFront(base, frente = 'esports') {
  const store = { mapa_frente: frente };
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

test('seletor: "Futebol" no lugar de "Novorizontino"; /?frente=futebol abre a entrada do futebol; sem jogo de futebol, "Calendário em breve"', async () => {
  const { t } = await setup();
  try {
    const cfg = (await t.req('/api/config')).json;
    assert.equal(cfg.frentes.futebol.curto, 'Futebol');
    assert.equal(cfg.frentes.futebol.nome, 'FURIA Novorizontino');
    assert.equal(cfg.frentes.futebol.unidade, 'Toca do Tigre');
    assert.doesNotMatch(JSON.stringify(cfg.frentes), /"curto":"Novorizontino"|Grêmio FURIA FC/);
    // O seletor desenha o nome curto (e-sports · Futebol).
    const M = await loadFront(t.base, 'futebol');
    const box = { innerHTML: '', querySelectorAll: () => [] };
    M.frenteSwitch(box);
    assert.match(box.innerHTML, /data-frente="esports"[^>]*>e-sports<\/button>/);
    assert.match(box.innerHTML, /data-frente="futebol" aria-pressed="true"[^>]*>Futebol<\/button>/);
    assert.doesNotMatch(box.innerHTML, />Novorizontino</);
    // /?frente=futebol é a página de entrada (não vai para /mapa); outros parâmetros continuam indo para /mapa.
    const home = await t.req('/?frente=futebol');
    assert.equal(home.status, 200);
    assert.match(home.text, /<body class="landing">/);
    assert.match(home.text, /id="frente-switch"/, 'seletor no topo da entrada');
    assert.equal((await t.req('/?toca=x')).status, 301);
    const js = read('js', 'landing.js');
    assert.match(js, /location\.pathname === '\/' && !new URLSearchParams\(location\.search\)\.get\('frente'\)/, 'quem chega por /?frente= não é desviado ao mapa');
    assert.match(js, /M\.onFrente = /, 'troca na hora, sem recarregar');
    // Sem jogo de futebol: "Calendário em breve" + "Me avisa quando tiver jogo" (abre o cadastro).
    const d = (await t.req('/api/landing?frente=futebol')).json;
    assert.equal(d.front, 'futebol');
    assert.equal(d.next, null);
    assert.deepEqual(d.media, { video: null, fotos: [] }, 'sem mídia do futebol: nunca reaproveita foto de CS');
    assert.deepEqual(d.mural, []);
    assert.deepEqual(d.numbers, { tocas_online: 0, grupos: 0, pessoas_grupos: 0 });
    assert.equal(M.tx('landing_fut_sem_jogo'), 'Calendário em breve');
    assert.equal(M.tx('landing_fut_avisa'), 'Me avisa quando tiver jogo');
    assert.equal(M.tx('landing_fut_lema'), 'Um só rugido.');
    assert.equal(M.fill(M.tx('landing_fut_sub')), 'Ache onde assistir o FURIA Novorizontino com a torcida e entre no grupo do Tigre.');
    assert.match(js, /: fut \? `<div class="l-next card" id="l-sem-jogo"><b class="display">\$\{esc\(M\.tx\('landing_fut_sem_jogo'\)\)\}<\/b>\s*<a class="btn ghost" href="\/eu\?frente=futebol">/);
    // O e-sports continua com a sua mídia e o seu lema.
    const e = (await t.req('/api/landing?frente=esports')).json;
    assert.equal(e.front, 'esports');
  } finally { await t.close(); }
});

test('grupo sem jogo não aparece no futebol; frente padrão = a do jogo; admin muda a frente; "ambas" aparece nas duas', async () => {
  const { t, db, admin, ins } = await setup();
  try {
    db.prepare('DELETE FROM groups WHERE is_demo = 1').run();
    const sem = ins('Comunidade FURIA Pelo Mundo', { type: 'comunidade' });
    ins('Tigre Campinas', { modality_id: 'futebol', uf: 'SP', city: 'Campinas', members_count: 80 });
    ins('FURIA CS2 #1', { type: 'jogo', modality_id: 'cs2', members_count: 300 });
    assert.deepEqual(db.prepare('SELECT name, front FROM groups ORDER BY id').all().map((g) => [g.name, g.front]),
      [['Comunidade FURIA Pelo Mundo', 'esports'], ['Tigre Campinas', 'futebol'], ['FURIA CS2 #1', 'esports']]);
    const names = async (f) => (await t.req('/api/groups?frente=' + f)).json.map((g) => g.name).sort();
    assert.deepEqual(await names('futebol'), ['Tigre Campinas']);
    assert.deepEqual(await names('esports'), ['Comunidade FURIA Pelo Mundo', 'FURIA CS2 #1']);
    // Chips do e-sports nunca no futebol (índices da frente).
    const ixF = (await t.req('/api/groups/indices?frente=futebol')).json;
    assert.deepEqual(ixF.jogos.map((x) => x.key), ['futebol']);
    // Admin muda a frente (e o log registra).
    assert.equal((await admin('/api/admin/groups/' + sem.id, 'PATCH', { front: 'ambas' })).status, 200);
    assert.deepEqual(await names('futebol'), ['Comunidade FURIA Pelo Mundo', 'Tigre Campinas']);
    assert.ok((await names('esports')).includes('Comunidade FURIA Pelo Mundo'));
    assert.equal((await admin('/api/admin/groups/' + sem.id, 'PATCH', { front: 'xadrez' })).status, 400);
    assert.match(db.prepare("SELECT details FROM audit_log WHERE action = 'group.update' ORDER BY id DESC LIMIT 1").get().details || '', /ambas/);
    // Em lote: frente direto; trocar o jogo leva a frente do jogo.
    await admin('/api/admin/groups/bulk', 'POST', { ids: [sem.id], set: { front: 'futebol' } });
    assert.equal(db.prepare('SELECT front FROM groups WHERE id = ?').get(sem.id).front, 'futebol');
    await admin('/api/admin/groups/bulk', 'POST', { ids: [sem.id], set: { modality_id: 'cs2' } });
    assert.equal(db.prepare('SELECT front FROM groups WHERE id = ?').get(sem.id).front, 'esports');
    // "Divulgar meu grupo": sem jogo, vale a frente escolhida; com jogo, a do jogo (mesmo se mandar outra).
    const sub = (name, extra) => t.req('/api/groups', { method: 'POST', body: { name, type: 'regiao', invite_url: `https://chat.whatsapp.com/Sub${name.replace(/\W/g, '')}`,
      admin_declared: true, rules_accepted: true, submitter: { name: 'Lu', whatsapp: '(11) 98888-1212', consent_data: true }, ...extra } });
    assert.equal((await sub('Sem jogo tigre', { front: 'futebol' })).status, 201);
    assert.equal((await sub('Com jogo cs', { modality_id: 'cs2', front: 'futebol' })).status, 201);
    assert.equal(db.prepare("SELECT front FROM groups WHERE name = 'Sem jogo tigre'").get().front, 'futebol');
    assert.equal(db.prepare("SELECT front FROM groups WHERE name = 'Com jogo cs'").get().front, 'esports');
    assert.match(read('js', 'grupo-divulgar.js'), /data-front-ask/);
    assert.match(read('js', 'admin.js'), /data-f="front"/);
  } finally { await t.close(); }
});

test('migração: grupos atuais sem jogo vão para esports; com jogo, a frente do jogo', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mig6g-')), 'm.db');
  let db = openDb(file);
  const add = (slug, mod) => db.prepare("INSERT INTO groups (slug, name, type, modality_id, invite_url, status) VALUES (?, ?, 'regiao', ?, ?, 'aprovado')").run(slug, slug, mod, 'https://chat.whatsapp.com/M' + slug);
  add('sem-jogo', null); add('tigre', 'futebol'); add('cs', 'cs2');
  // Banco "de antes": sem a coluna.
  db.exec('ALTER TABLE groups DROP COLUMN front');
  db.close();
  db = openDb(file);
  assert.deepEqual(db.prepare('SELECT slug, front FROM groups ORDER BY id').all().map((g) => [g.slug, g.front]), [['sem-jogo', 'esports'], ['tigre', 'futebol'], ['cs', 'esports']]);
  db.close();
});

test('grupos: cartão mostra "N pessoas" (sem vagas), lotado "Lotado · N pessoas" sem botão, "atualizado há"; chips com 0 somem; total do topo bate com a soma', async () => {
  const { t, db, ins } = await setup();
  try {
    db.prepare('DELETE FROM groups WHERE is_demo = 1').run();
    ins('Grupo Aberto', { modality_id: 'cs2', capacity: 500, members_count: 226 });
    ins('Grupo Cheio', { modality_id: 'cs2', capacity: 500, members_count: 500 });
    ins('Variado', { members_count: 40 });
    for (let i = 1; i <= 3; i++) ins(`FURIA CS2 #${i}`, { type: 'jogo', modality_id: 'cs2', capacity: 500, members_count: i === 1 ? 500 : 100 * i });
    ins('Tigre', { modality_id: 'futebol', members_count: 1000 }); // outra frente: não entra no total do e-sports
    const list = (await t.req('/api/groups?frente=esports')).json;
    const M = await loadFront(t.base);
    const open = list.find((g) => g.name === 'Grupo Aberto'), full = list.find((g) => g.name === 'Grupo Cheio');
    for (const html of [M.groupCard(open), M.groupTile(open)]) {
      assert.match(html, /<b class="g-n">226<\/b> pessoas/);
      assert.match(html, /<p class="small dim g-ago">atualizado há /);
      assert.doesNotMatch(html, /\bvagas?\b/);
      assert.match(html, /data-join=/);
    }
    for (const html of [M.groupCard(full), M.groupTile(full)]) {
      assert.match(html, /Lotado<\/span> · <b class="g-n">500<\/b> pessoas/);
      assert.doesNotMatch(html, /data-join=|Entrar no grupo/, 'o botão some');
    }
    // "atualizado há X min" / "mais de 3 h".
    const now = Date.parse('2026-12-10T12:00:00Z');
    assert.equal(M.updatedAgo('2026-12-10T11:48:00Z', now), 'atualizado há 12 min');
    assert.equal(M.updatedAgo('2026-12-10T10:00:00Z', now), 'atualizado há 2 h');
    assert.equal(M.updatedAgo('2026-12-10T08:30:00Z', now), 'atualizado há mais de 3 h');
    // Série: "FURIA CS2 · N pessoas em M grupos", "#N" com pessoas, com vaga primeiro e depois pelo número.
    const s = list.find((g) => g.kind === 'serie');
    const sec = M.serieSection(s, { all: true });
    assert.match(sec, /FURIA CS2 <span class="dim">· 1\.000 pessoas em 3 grupos<\/span>/);
    assert.match(sec, /Entrar no próximo com vaga/);
    assert.deepEqual([...sec.matchAll(/sg-n">#(\d+)</g)].map((m) => Number(m[1])), [2, 3, 1]);
    assert.match(sec, /#2<\/span>\s*<b class="sg-pc">200<\/b>/);
    assert.doesNotMatch(sec, /\d vagas?\b/);
    // Topo: total da frente = soma dos grupos da frente.
    const ix = (await t.req('/api/groups/indices?frente=esports')).json;
    const rows = db.prepare("SELECT members_count FROM groups WHERE status = 'aprovado' AND listed = 1 AND front IN ('esports', 'ambas')").all();
    assert.deepEqual(ix.total, { groups: rows.length, people: rows.reduce((n, r) => n + (r.members_count || 0), 0) });
    assert.deepEqual(ix.total, { groups: 6, people: 226 + 500 + 40 + 500 + 200 + 300 });
    assert.deepEqual((await t.req('/api/groups/indices?frente=futebol')).json.total, { groups: 1, people: 1000 });
    const g = read('js', 'grupos.js');
    assert.match(g, /mods = allMods\.filter\(\(m\) => n\(m\.id\) > 0 \|\| st\.jogo === m\.id\)/, 'chip com 0 some');
    assert.match(g, /M\.modChips\(mods, n, st\.jogo\)/);
    assert.match(g, /\$\('#total'\)\.innerHTML = T\.groups \? `<b>\$\{esc\(M\.pessoas\(T\.people\)\)\}<\/b> em/);
    assert.match(g, /M\.tx\('grupos_fut_vazio'\)/);
    assert.equal(M.tx('grupos_fut_vazio'), 'Ainda não tem grupo do Tigre aqui.');
    assert.match(g, /href="\/grupos\?frente=\$\{other\}"/, 'atalho para a outra frente');
    assert.doesNotMatch((await t.req('/api/groups?frente=esports')).text, /chat\.whatsapp\.com|invite_url/);
  } finally { await t.close(); }
});

test('/indicar-bar: grava, soma o mesmo bar (nome + cidade normalizados), limite de 5 por IP por dia, público só vê o agregado com 3+', async () => {
  const { t, db, admin } = await setup();
  try {
    const page = await t.req('/indicar-bar');
    assert.equal(page.status, 200);
    assert.match(page.text, /\/js\/indicar-bar\.js/);
    const send = (body) => t.req('/api/indicar-bar', { method: 'POST', body: { city: 'Campinas', uf: 'SP', front: 'esports', ...body } });
    assert.equal((await send({ bar_name: 'Bar do Zé', regular: true, name: 'Ana Indicasobrenome', whatsapp: '(11) 97777-1234', consent: true, link: '@bardoze' })).status, 201);
    const again = await send({ bar_name: '  BAR DO ZE!! ', city: 'campinas' });
    assert.equal(again.status, 201);
    assert.equal(again.json.total, 2, 'mesmo bar: as indicações somam');
    assert.equal((await send({ bar_name: 'Outro Bar', whatsapp: '(11) 97777-9999' })).status, 400, 'WhatsApp sem a autorização');
    assert.equal((await send({ bar_name: 'Bar Dois' })).status, 201);
    // Com 2 bares na cidade, nada público.
    assert.deepEqual((await t.req('/api/indicar-bar/cidades')).json, []);
    assert.equal((await send({ bar_name: 'Bar Três' })).status, 201);
    const pub = await t.req('/api/indicar-bar/cidades');
    assert.deepEqual(pub.json.map(({ city, uf, bares }) => ({ city, uf, bares })), [{ city: 'Campinas', uf: 'SP', bares: 3 }]);
    assert.doesNotMatch(pub.text, /Zé|Ze|Dois|Três|Ana|97777|bardoze|instagram/i);
    assert.deepEqual((await t.req('/api/indicar-bar/cidades?frente=futebol')).json, [], 'agregado por frente');
    // Limite: 5 por IP por dia (4 gravadas + 1 recusada por validação não conta).
    assert.equal((await send({ bar_name: 'Bar Quatro' })).status, 201);
    assert.equal((await send({ bar_name: 'Bar Cinco' })).status, 429);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bar_tips').get().n, 5);
    assert.ok(db.prepare('SELECT ip_hash FROM bar_tips LIMIT 1').get().ip_hash, 'só o hash do IP');
    // Admin: um item por bar, com a soma e quem indicou; status e nota valem para o bar; descartar tira do agregado.
    assert.equal((await t.req('/api/admin/indicacoes')).status, 401);
    const list = (await admin('/api/admin/indicacoes')).json.items;
    const ze = list.find((x) => x.count === 2);
    assert.equal(ze.bar_name, 'Bar do Zé');
    assert.equal(ze.regulars, 1);
    assert.deepEqual(ze.links, ['https://instagram.com/bardoze']);
    assert.deepEqual(ze.tipsters.map((x) => x.whatsapp), ['+5511977771234']);
    const up = await admin('/api/admin/indicacoes', 'PATCH', { key: ze.key, status: 'descartado', note: 'fechou' });
    assert.equal(up.status, 200);
    assert.equal(up.json.status, 'descartado');
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM bar_tips WHERE status = 'descartado'").get().n, 2);
    assert.equal((await admin('/api/admin/indicacoes', 'PATCH', { key: ze.key, status: 'xx' })).status, 400);
    assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'bar_tip.update'").get());
    assert.deepEqual((await t.req('/api/indicar-bar/cidades')).json.map((c) => c.bares), [3], 'Bar Dois, Três e Quatro');
    // Links para a página: entrada, mapa (menu "Mais" e sem Toca perto) e aba do admin.
    assert.match(read('js', 'landing.js'), /href="\/indicar-bar"/);
    assert.match(read('index.html'), /href="\/indicar-bar" id="l-indicar"/);
    assert.match(read('js', 'map.js'), /nearNone\(\)/);
    assert.match(read('admin.html'), /data-tab="indicacoes">Indicações</);
    assert.match(read('js', 'indicar-bar.js'), /Sou o dono e quero cadastrar/);
  } finally { await t.close(); }
});
