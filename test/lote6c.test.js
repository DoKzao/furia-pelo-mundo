'use strict';
// Lote 6C: jogos da FURIA no filtro, /grupos em mosaico e lista separados por estado, popup de apoio, cadastro no "Eu",
// "Cadastrar meu grupo", jornada até {organizada} e eventos da torcida criados pelo Capitão.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { DatabaseSync } = require('node:sqlite');
const { start, venueBody, fanBody } = require('./_helpers');
const { openDb } = require('../src/db');
const MS = require('../web/js/secoes.js');

const ROOT = path.join(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'torcidas.json'), 'utf8'));
const T0 = Date.parse('2026-12-11T12:30:00Z');
const ESPORTS = ['cs2', 'valorant', 'lol', 'r6', 'rocket-league', 'pubg', 'pubg-mobile', 'fortnite', 'crossfire', 'kings-league'];

async function setup(opts = {}) {
  const t = await start({ now: () => T0, checkinSecret: 's', rsvpLimit: 1000, torcidaSubmitLimit: 1000, ...opts });
  const cookie = await t.login();
  const db = t.app.store.db;
  const admin = (p, method = 'GET', body) => t.req(p, { method, cookie, body: method === 'GET' ? undefined : body ?? {} });
  async function venue(name, over = {}) {
    const r = await t.req('/api/venues', { method: 'POST', body: venueBody({ name, ...over }) });
    const id = db.prepare('SELECT id FROM venues WHERE slug = ?').get(r.json.slug).id;
    await admin('/api/admin/venues/' + id, 'PATCH', { status: 'aprovado' });
    return { id, slug: r.json.slug };
  }
  async function capLink(collectiveId) {
    const capId = db.prepare('SELECT id FROM captains WHERE collective_id = ?').get(collectiveId).id;
    const link = await admin(`/api/admin/torcidas/capitaes/${capId}/link`, 'POST');
    return { 'x-host-token': new URL(link.json.url).hash.slice(3) };
  }
  let fanN = 0;
  function addOfficials(cid, n) {
    const fan = db.prepare('INSERT INTO fans (name, whatsapp, invite_code, token_hash, consent_data_at) VALUES (?, ?, ?, ?, ?)');
    const mem = db.prepare("INSERT INTO collective_members (collective_id, fan_id, official, joined_at, official_at) VALUES (?, ?, 1, '2026-12-11T00:00:00Z', '2026-12-11T00:00:00Z')");
    for (let i = 0; i < n; i++) { fanN++; mem.run(cid, fan.run(`Membro${fanN} Sobrenomeoculto`, `+5511950${String(fanN).padStart(6, '0')}`, `L6C${fanN}`, `h6c${fanN}`, 'x').lastInsertRowid); }
  }
  return { t, db, cookie, admin, venue, capLink, addOfficials };
}

const grupoBody = (over = {}) => ({ name: 'Bonde Valorant SP', scope: 'estadual', uf: 'SP', city: 'Campinas', games: ['valorant'],
  captain: { name: 'Lia Sobrenomecap', whatsapp: '(11) 96655-1100', consent_data: true }, ...over });

// Carrega secoes.js + common.js num contexto com o mínimo de navegador, com fetch apontando para o servidor de teste.
async function loadFront(base) {
  const store = {};
  const ctx = {
    URLSearchParams, URL, console, setTimeout, clearTimeout, navigator: {}, history: { replaceState() {} },
    location: { search: '', pathname: '/admin', hash: '', href: base + '/admin' },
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

// ---------- A. jogos da FURIA no filtro ----------
test('modalidades: os jogos da FURIA ativos na frente esports, na ordem (CS2 primeiro), idempotentes; sem jogos criados; filtro mostra modalidade com 0', async () => {
  const s = await setup();
  const { t, db } = s;
  try {
    const es = (await t.req('/api/modalities?frente=esports')).json;
    assert.deepEqual(es.map((m) => m.id), ESPORTS);
    assert.deepEqual(es.map((m) => m.name).slice(1), ['VALORANT', 'League of Legends', 'Rainbow Six', 'Rocket League', 'PUBG', 'PUBG MOBILE', 'Fortnite', 'CrossFire', 'Kings League']);
    assert.deepEqual((await t.req('/api/modalities?frente=futebol')).json.map((m) => m.id), ['futebol']);
    assert.deepEqual((await t.req('/api/modalities')).json.map((m) => m.id), [...ESPORTS, 'futebol']);
    // Sem jogos (matches) para as novas; o filtro mostra todas com o número (0).
    for (const m of es.slice(1)) assert.equal(m.open_matches, 0, m.id);
    assert.ok(es[0].open_matches > 0);
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM matches WHERE modality_id != 'cs2'`).get().n, 0);
    // CS Inclusive é CS2; RedRAM fica de fora.
    assert.ok(!es.some((m) => /inclusive|redram/i.test(m.id + m.name)));
    // Índice de grupos não lista jogo sem grupo, mas o filtro (chips) usa a lista de /api/modalities.
    assert.ok(!(await t.req('/api/groups/indices?frente=esports')).json.jogos.some((x) => x.key === 'valorant'));
    for (const f of ['grupos.js', 'torcidas.js', 'caravanas.js', 'eventos.js']) {
      const src = read('js', f);
      assert.match(src, /\/api\/modalities/, `${f} lê as modalidades da API`);
      assert.match(src, /M\.modChips\(mods,/, `${f} desenha os chips de todas as modalidades`);
      assert.doesNotMatch(src, /'valorant'|'kings-league'|VALORANT/, `${f} sem lista fixa de jogos`);
    }
    assert.match(read('js', 'map.js'), /m\.open_matches \?\? 0/);
  } finally { await s.t.close(); }
  // Idempotente: abrir de novo não duplica; banco antigo (sem ordem nem ativação) ganha as colunas e as modalidades.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapa-6c-'));
  try {
    const file = path.join(dir, 'a.sqlite');
    const old = new DatabaseSync(file);
    old.exec("CREATE TABLE modalities (id TEXT PRIMARY KEY, name TEXT NOT NULL); INSERT INTO modalities VALUES ('cs2', 'CS2'), ('futebol', 'Futebol');");
    old.close();
    for (let i = 0; i < 2; i++) {
      const db = openDb(file);
      const rows = db.prepare('SELECT id, front, active FROM modalities ORDER BY sort_order, id').all();
      assert.equal(rows.length, 11);
      assert.deepEqual(rows.filter((r) => r.front === 'esports').map((r) => r.id), ESPORTS);
      assert.ok(rows.every((r) => r.active === 1));
      db.close();
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- B. /grupos em mosaico e lista, separados por estado ----------
test('seções por estado: Nacional → UFs em ordem alfabética do nome → Internacional; sem UF e sem país = Nacional', () => {
  const list = [{ n: 1, uf: 'SP' }, { n: 2 }, { n: 3, country: 'PT' }, { n: 4, uf: 'AC' }, { n: 5, uf: 'RJ' }, { n: 6, uf: 'SP' }, { n: 7, country: 'BR' },
    { n: 8, uf: 'ES' }, { n: 9, scope: 'nacional', uf: null }, { n: 10, scope: 'internacional', country: 'US' }];
  const secs = MS.sections(list);
  assert.deepEqual(secs.map((x) => x.key), ['nacional', 'uf:AC', 'uf:ES', 'uf:RJ', 'uf:SP', 'internacional']);
  assert.deepEqual(secs.map((x) => x.title), ['Nacional', 'Acre · AC', 'Espírito Santo · ES', 'Rio de Janeiro · RJ', 'São Paulo · SP', 'Internacional']);
  assert.deepEqual(secs[0].items.map((x) => x.n), [2, 7, 9]);
  assert.deepEqual(secs[4].items.map((x) => x.n), [1, 6], 'a ordem dentro da seção é a da lista');
  assert.deepEqual(secs[5].items.map((x) => x.n), [3, 10]);
  assert.equal(secs.reduce((n, x) => n + x.items.length, 0), list.length, 'nenhum item some');
  // Ordem alfabética do NOME (não da sigla): Espírito Santo (ES) vem antes de Goiás (GO) e Rio de Janeiro (RJ) antes de Rondônia (RO).
  assert.deepEqual(MS.sections([{ uf: 'RO' }, { uf: 'GO' }, { uf: 'RJ' }, { uf: 'MS' }, { uf: 'MT' }]).map((x) => x.key), ['uf:GO', 'uf:MT', 'uf:MS', 'uf:RJ', 'uf:RO']);
});

test('/grupos: mosaico e lista com o mesmo conjunto e as mesmas seções; escolha guardada; nenhum convite no HTML nem no JSON', async () => {
  const s = await setup();
  const { t, db, admin } = s;
  try {
    const ins = (name, over) => t.app.store.groups.insert({ name, type: 'regiao', invite_url: `https://chat.whatsapp.com/CONVITE${name.replace(/\W/g, '')}`, status: 'aprovado', ...over });
    ins('Grupo SP', { uf: 'SP', modality_id: 'valorant', members_count: 30 });
    ins('Grupo Nacional', { modality_id: 'cs2' });
    ins('Grupo Lisboa', { country: 'PT', language: 'pt', modality_id: 'cs2' });
    ins('Grupo Acre', { uf: 'AC', modality_id: 'lol' });
    ins('Serie RJ #1', { uf: 'RJ', modality_id: 'cs2' }); ins('Serie RJ #2', { uf: 'RJ', modality_id: 'cs2', members_count: 5 });
    db.prepare('DELETE FROM groups WHERE is_demo = 1').run();
    const r = await t.req('/api/groups?frente=esports');
    assert.equal(r.status, 200);
    assert.doesNotMatch(r.text, /CONVITE|chat\.whatsapp\.com|invite_url/);
    const M = await loadFront(t.base);
    const list = r.json;
    // Os dois modos: mesmo conjunto, mesma ordem e mesmas seções; só muda o desenho de cada item.
    const mosaic = M.bySections(list, (items) => items.map(M.groupTile).join(''));
    const lista = M.bySections(list, (items) => items.map(M.groupCard).join(''));
    const order = (html) => [...html.matchAll(/<h3>([^<]+)</g)].map((m) => m[1].trim());
    const secs = (html) => [...html.matchAll(/data-secao="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(order(mosaic), order(lista));
    assert.deepEqual(secs(mosaic), ['nacional', 'uf:AC', 'uf:RJ', 'uf:SP', 'internacional']);
    assert.deepEqual(secs(mosaic), secs(lista));
    assert.match(mosaic, /São Paulo · SP/);
    for (const html of [mosaic, lista]) assert.doesNotMatch(html, /CONVITE|chat\.whatsapp\.com/);
    // Série = um bloco com "N grupos" e um "Entrar" (para o 1º com vaga).
    assert.match(mosaic, /Serie RJ<\/h3>[\s\S]*?2 grupos[\s\S]*?href="\/g\/serie\//);
    assert.match(mosaic, /class="tile"[^>]*--game:var\(--game-2\)/, 'faixa com a cor do jogo');
    assert.match(mosaic, /<svg class="game-icon"[\s\S]*?<text[^>]*>VAL<\/text>/, 'ícone desenhado (iniciais), sem logo de terceiros');
    // Chips: todas as modalidades, com 0 apagado.
    const mods = (await t.req('/api/modalities?frente=esports')).json;
    const chips = M.modChips(mods, (id) => (id === 'cs2' ? 3 : 0), 'cs2');
    assert.equal((chips.match(/data-jogo=/g) || []).length, ESPORTS.length);
    assert.equal((chips.match(/chip zero/g) || []).length, ESPORTS.length - 1);
    assert.match(chips, /data-jogo="cs2" aria-pressed="true"/);
    // A tela: alternância Mosaico | Lista guardada no aparelho, o mesmo `last` nos dois e o mesmo M.bySections.
    const g = read('js', 'grupos.js');
    assert.match(g, /localStorage\.setItem\(VIEW_KEY, view\)/);
    assert.match(g, /localStorage\.getItem\(VIEW_KEY\) === 'lista' \? 'lista' : 'mosaico'/, 'mosaico é o padrão');
    assert.match(g, /M\.bySections\(last, renderItems\)/);
    assert.match(g, /view === 'mosaico' \? `<div class="mosaic">\$\{items\.map\(M\.groupTile\)/);
    assert.match(g, /href="\/grupos\/cadastrar"/);
    assert.match(read('grupos.html'), /\/js\/secoes\.js[\s\S]*\/js\/common\.js/);
    const css = read('css', 'app.css');
    assert.match(css, /\.mosaic \{ display: grid; grid-template-columns: repeat\(2,/);
    assert.match(css, /min-width: 600px\) \{ \.mosaic \{ grid-template-columns: repeat\(3,/);
    assert.match(css, /min-width: 960px\) \{ \.mosaic \{ grid-template-columns: repeat\(4,/);
    // /torcidas também separa por estado (a torcida nacional não tem UF).
    assert.match(read('js', 'torcidas.js'), /M\.bySections\(list,/);
    const nac = await t.req('/api/torcidas', { method: 'POST', body: grupoBody({ name: 'Uma Nacional', scope: 'nacional' }) });
    const nid = db.prepare('SELECT id FROM collectives WHERE slug = ?').get(nac.json.slug).id;
    await admin('/api/admin/torcidas/' + nid, 'PATCH', { status: 'aprovado' });
    const card = (await t.req('/api/torcidas')).json.find((c) => c.slug === nac.json.slug);
    assert.equal(card.scope, 'nacional'); assert.equal(MS.keyOf(card), 'nacional');
  } finally { await s.t.close(); }
});

// ---------- C. popup de apoio ----------
test('apoio: popup <dialog> com o MESMO formulário de /apoiar (foco preso, Esc, fechar com rótulo); envia e fecha; /apoiar continua', async () => {
  const s = await setup();
  const { t } = s;
  try {
    const common = read('js', 'common.js');
    assert.match(common, /document\.createElement\('dialog'\)/);
    assert.match(common, /dlg\.showModal\(\)/, 'modal de verdade (o resto da página fica inerte)');
    assert.match(common, /<button class="btn close" type="button" aria-label="Fechar">/);
    assert.match(common, /if \(e\.key !== 'Tab'\) return;/, 'Tab dá a volta dentro do popup');
    assert.match(common, /dlg\.addEventListener\('close', \(\) => \{ if \(opener && opener\.focus\) opener\.focus\(\); \}/, 'o foco volta a quem abriu');
    assert.match(common, /M\.SUPPORT_TITLE = 'Tem um negócio e quer apoiar uma watch party\?'/);
    // Enviar troca o formulário pela confirmação com "Fechar" (que fecha o dialog).
    assert.match(common, /M\.bindSupportForm\(dlg\.querySelector\('form'\), origin, \(\) => \{[\s\S]*?data-close[\s\S]*?addEventListener\('click', close\)/);
    // /apoiar usa o mesmo formulário (extraído para common.js).
    const ap = read('js', 'apoiar.js');
    assert.match(ap, /M\.supportFields\(\)/); assert.match(ap, /M\.bindSupportForm\(/);
    assert.doesNotMatch(ap, /name="business"/, 'nada de formulário duplicado');
    // Onde abre: /grupos (rodapé), /torcidas, página da torcida, página da Toca, /eu e mapa (folha "Mais"). Leva a origem.
    for (const f of ['grupos.js', 'torcidas.js', 'torcida.js', 'toca.js', 'eu.js', 'map.js']) assert.match(read('js', f), /M\.bindSupport\(/, f);
    assert.match(read('js', 'torcida.js'), /data-apoiar data-torcida=/);
    assert.match(read('js', 'toca.js'), /data-apoiar data-toca=/);
    assert.match(read('index.html'), /id="l-apoiar" data-apoiar/);
    // O formulário renderizado é o mesmo nos dois lugares; envio com origem.
    const M = await loadFront(t.base);
    const html = M.supportFields();
    for (const n of ['business', 'category', 'city', 'uf', 'forms', 'message', 'rname', 'rwhatsapp', 'site', 'consent']) assert.match(html, new RegExp(`name="${n}"`), n);
    const v = await s.venue('Bar Apoio');
    const r = await t.req('/api/apoios', { method: 'POST', body: { business: 'Loja Boa', category: 'bar_restaurante', city: 'Campinas', uf: 'SP', forms: ['desconto'],
      responsible: { name: 'Rui Sobrenomeapoio', whatsapp: '(11) 95544-0001' }, consent: true, toca: v.slug } });
    assert.equal(r.status, 201, r.text);
    assert.equal(t.app.store.db.prepare('SELECT venue_id FROM support_leads').get().venue_id, v.id);
    assert.equal((await t.req('/apoiar')).status, 200);
    assert.equal((await t.req('/js/apoiar.js')).status, 200);
  } finally { await s.t.close(); }
});

// ---------- D. cadastro no "Eu" ----------
test('POST /api/fans: cria sem confirmar presença; recusa sem idade, sem consentimento e número repetido; editar dados; "perto" só com agregados', async () => {
  const s = await setup();
  const { t, db, admin } = s;
  try {
    const body = (over = {}) => ({ name: 'Ana Sobrenomeperto', whatsapp: '(19) 98111-0001', city: 'Campinas', uf: 'SP', age_decl: 'maior', games: ['valorant', 'cs2'],
      email: 'torcida@teste.com.br', consent_data: true, consent_whatsapp: true, consent_map: true, ...over });
    assert.equal((await t.req('/api/fans', { method: 'POST', body: body({ age_decl: undefined }) })).status, 400);
    assert.equal((await t.req('/api/fans', { method: 'POST', body: body({ age_decl: 'crianca' }) })).status, 400);
    assert.equal((await t.req('/api/fans', { method: 'POST', body: body({ consent_data: false }) })).status, 400);
    assert.equal((await t.req('/api/fans', { method: 'POST', body: body({ city: '', uf: '' }) })).status, 400, 'cidade e UF obrigatórias no Brasil');
    assert.equal((await t.req('/api/fans', { method: 'POST', body: body({ games: ['nao-existe'] }) })).status, 400);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fans').get().n, 0, 'nada gravado nas recusas');
    const a = await t.req('/api/fans', { method: 'POST', body: body() });
    assert.equal(a.status, 201, a.text);
    assert.ok(a.json.fan_token);
    assert.equal(a.json.fan.first_name, 'Ana');
    const dup = await t.req('/api/fans', { method: 'POST', body: body({ name: 'Outra Pessoa' }) });
    assert.equal(dup.status, 409);
    assert.match(dup.json.error, /já tem cadastro/); assert.match(dup.json.error, /aparelho em que foi feito/);
    // Fora do Brasil: só o país.
    const pt = await t.req('/api/fans', { method: 'POST', body: body({ whatsapp: '+351 912 345 678', city: undefined, uf: undefined, country: 'PT', consent_map: false }) });
    assert.equal(pt.status, 201, pt.text);
    assert.equal((await t.req('/api/me', { headers: { 'x-fan-token': pt.json.fan_token } })).json.country, 'PT');
    // Gravou jogos, idade e consentimentos; ponto aproximado visível.
    const row = db.prepare('SELECT * FROM fans WHERE id = (SELECT MIN(id) FROM fans)').get();
    assert.deepEqual(JSON.parse(row.games), ['cs2', 'valorant']);
    assert.equal(row.age_decl, 'maior'); assert.ok(row.consent_whatsapp_at); assert.ok(row.consent_map_at);
    // Outro torcedor da mesma cidade (pelo RSVP) e uma Toca com jogo confirmado.
    const v = await s.venue('Bar Perto', { city: 'Campinas', uf: 'SP' });
    const other = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior',
      fan: fanBody({ name: 'Bruno Sobrenomevizinho', whatsapp: '(19) 98111-0002', city: 'Campinas', uf: 'SP', consent_map: true }) } });
    assert.equal(other.status, 200, other.text);
    const h = { 'x-fan-token': a.json.fan_token };
    const me = await t.req('/api/me?frente=esports', { headers: h });
    assert.equal(me.status, 200);
    const p = me.json.perto;
    assert.equal(p.fans_in_city, 2);
    assert.ok(p.parties.some((x) => x.slug === v.slug && x.match_id === 1));
    assert.deepEqual(me.json.games, ['cs2', 'valorant']);
    // Nunca lista de pessoas: nada do outro torcedor (nome, sobrenome, telefone) nem do próprio telefone.
    assert.doesNotMatch(me.text, /Bruno|Sobrenomevizinho|981110002|98111-0002|Sobrenomeperto|"whatsapp"/);
    // Editar meus dados.
    const up = await t.req('/api/me', { method: 'PATCH', headers: h, body: { name: 'Ana Maria', city: 'Belo Horizonte', uf: 'MG', games: ['lol'], consent_whatsapp: false, consent_map: false } });
    assert.equal(up.status, 200, up.text);
    assert.equal(up.json.first_name, 'Ana'); assert.equal(up.json.city, 'Belo Horizonte'); assert.deepEqual(up.json.games, ['lol']);
    assert.equal(up.json.consent_whatsapp, false); assert.equal(up.json.pin_visible, false);
    assert.equal((await t.req('/api/me', { method: 'PATCH', headers: h, body: { games: ['xx'] } })).status, 400);
    assert.equal((await t.req('/api/me', { method: 'PATCH', body: { name: 'Sem Token' } })).status, 404);
    // Limite por IP como o RSVP.
    const lim = await start({ rsvpLimit: 1 });
    try {
      assert.equal((await lim.req('/api/fans', { method: 'POST', body: body({ whatsapp: '(19) 98111-0009' }) })).status, 201);
      assert.equal((await lim.req('/api/fans', { method: 'POST', body: body({ whatsapp: '(19) 98111-0008' }) })).status, 429);
    } finally { await lim.close(); }
    // A tela: sem cadastro, o formulário "Criar meu cadastro" + atalhos; com cadastro, "Perto de você" e "Editar meus dados".
    const eu = read('js', 'eu.js');
    assert.match(eu, /Criar meu cadastro/); assert.match(eu, /'\/api\/fans'/); assert.match(eu, /Perto de você/); assert.match(eu, /Editar meus dados/);
    assert.doesNotMatch(eu, /Escolha um local no mapa para começar/);
    void admin;
  } finally { await s.t.close(); }
});

// ---------- E. cadastrar meu grupo ----------
test('cadastrar meu grupo: abrangência obrigatória; jogos derivam a atuação; link cria grupo pendente ligado; não público fica fora do diretório', async () => {
  const s = await setup();
  const { t, db, admin, capLink } = s;
  try {
    const post = (b, h = {}) => t.req('/api/torcidas', { method: 'POST', body: b, headers: h });
    assert.equal((await post(grupoBody({ scope: undefined, uf: 'SP', games: undefined, fronts: ['esports'] }))).status, 201, 'formato antigo continua');
    assert.equal((await post(grupoBody({ name: 'Sem Abrangencia', scope: 'qualquer' }))).status, 400);
    assert.equal((await post(grupoBody({ name: 'Estadual Sem UF', uf: '' }))).status, 400);
    assert.equal((await post(grupoBody({ name: 'Inter Sem Pais', scope: 'internacional', country: '' }))).status, 400);
    assert.equal((await post(grupoBody({ name: 'Inter Brasil', scope: 'internacional', country: 'BR' }))).status, 400);
    assert.equal((await post(grupoBody({ name: 'Sem Jogos', games: [] }))).status, 400);
    assert.equal((await post(grupoBody({ name: 'Link Sem Declaracao', group: { invite_url: 'https://chat.whatsapp.com/SemDecl' } }))).status, 400);
    // Nacional: sem UF nem cidade (mesmo que venham). Jogos de e-sports e futebol → as duas frentes.
    const nac = await post(grupoBody({ name: 'Bonde Nacional', scope: 'nacional', games: ['futebol', 'valorant'] }));
    assert.equal(nac.status, 201, nac.text);
    const cn = db.prepare('SELECT * FROM collectives WHERE slug = ?').get(nac.json.slug);
    assert.deepEqual([cn.scope, cn.uf, cn.city, cn.country, cn.fronts, cn.status], ['nacional', null, null, 'BR', 'esports,futebol', 'pendente']);
    assert.deepEqual(JSON.parse(cn.games), ['valorant', 'futebol']);
    // Internacional com país.
    const intl = await post(grupoBody({ name: 'FURIA Lisboa', scope: 'internacional', country: 'PT', city: 'Lisboa', games: ['cs2'] }));
    assert.equal(intl.status, 201, intl.text);
    assert.deepEqual(Object.values(db.prepare('SELECT scope, country, uf, city FROM collectives WHERE slug = ?').get(intl.json.slug)), ['internacional', 'PT', null, 'Lisboa']);
    // Estadual com link: grupo PENDENTE ligado, uf da abrangência, 1ª modalidade, série = slug da torcida, nome com "#1" se terá vários.
    const pub = await post(grupoBody({ name: 'Bonde Publico', games: ['valorant', 'cs2'],
      group: { invite_url: 'https://chat.whatsapp.com/PublicoAbc', public: true, tags: ['Zona Sul'], multiple: true, admin_declared: true } }));
    assert.equal(pub.status, 201, pub.text);
    assert.deepEqual(pub.json.group, { status: 'pendente', listed: true });
    const cp = db.prepare('SELECT * FROM collectives WHERE slug = ?').get(pub.json.slug);
    const gp = db.prepare('SELECT * FROM groups WHERE collective_id = ?').get(cp.id);
    assert.deepEqual([gp.name, gp.status, gp.listed, gp.uf, gp.city, gp.modality_id, gp.series, gp.series_order, gp.tags, gp.type],
      ['Bonde Publico #1', 'pendente', 1, 'SP', 'Campinas', 'cs2', pub.json.slug, 1, 'Zona Sul', 'torcida']);
    assert.equal((await post(grupoBody({ name: 'Tags Demais', group: { invite_url: 'https://chat.whatsapp.com/TagsX', tags: ['aa', 'bb', 'cc', 'dd'], admin_declared: true } }))).status, 400);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM collectives WHERE name = 'Tags Demais'").get().n, 0, 'tudo ou nada');
    // Não público: aprovado pelo admin, mas fora do diretório.
    const priv = await post(grupoBody({ name: 'Bonde Privado', uf: 'RJ', city: '', group: { invite_url: 'https://chat.whatsapp.com/PrivadoXyz', public: false, admin_declared: true } }));
    assert.equal(priv.status, 201, priv.text);
    const cv = db.prepare('SELECT * FROM collectives WHERE slug = ?').get(priv.json.slug);
    // Aprovar a torcida pergunta se aprova os grupos junto (aqui: sim).
    const list = (await admin('/api/admin/torcidas')).json;
    assert.equal(list.find((c) => c.id === cv.id).groups_pending, 1);
    assert.equal(list.find((c) => c.id === cv.id).scope, 'estadual');
    for (const c of [cp, cv]) assert.equal((await admin('/api/admin/torcidas/' + c.id, 'PATCH', { status: 'aprovado', approve_groups: true })).status, 200);
    assert.deepEqual({ ...db.prepare('SELECT status, listed FROM groups WHERE collective_id = ?').get(cv.id) }, { status: 'aprovado', listed: 0 });
    const dir = await t.req('/api/groups');
    assert.ok(dir.json.some((g) => g.name === 'Bonde Publico #1'));
    assert.ok(!dir.json.some((g) => g.name === 'Bonde Privado'), 'não público fica fora do diretório');
    assert.ok(!(await t.req('/api/groups?uf=RJ')).json.some((g) => g.name === 'Bonde Privado'));
    assert.ok(!(await t.req('/api/groups/indices')).text.includes('Bonde Privado'));
    const pageV = (await t.req('/api/torcidas/' + cv.slug)).json;
    assert.equal(pageV.groups.length, 0); assert.equal(pageV.group_link, null);
    // Aprovar sem "junto": o grupo continua pendente.
    const solo = await post(grupoBody({ name: 'Bonde Depois', group: { invite_url: 'https://chat.whatsapp.com/DepoisAbc', admin_declared: true } }));
    const cs = db.prepare('SELECT id FROM collectives WHERE slug = ?').get(solo.json.slug).id;
    await admin('/api/admin/torcidas/' + cs, 'PATCH', { status: 'aprovado' });
    assert.equal(db.prepare('SELECT status FROM groups WHERE collective_id = ?').get(cs).status, 'pendente');
    // Vários grupos por torcida: painel do Capitão ("<torcida> #N"), pendente para o admin; página mostra todos os públicos (série = 1 bloco).
    const h = await capLink(cp.id);
    const hv = (await t.req('/api/host', { headers: h })).json.torcida;
    assert.equal(hv.next_group_name, 'Bonde Publico #2');
    assert.deepEqual(hv.groups.map((g) => [g.name, g.status, g.listed]), [['Bonde Publico #1', 'aprovado', true]]);
    assert.doesNotMatch(JSON.stringify(hv.groups), /chat\.whatsapp|invite/);
    assert.equal((await t.req('/api/host/torcida/grupos', { method: 'POST', headers: h, body: { invite_url: 'https://chat.whatsapp.com/Segundo', admin_declared: true } })).status, 201);
    assert.equal((await t.req('/api/host/torcida/grupos', { method: 'POST', headers: h, body: { invite_url: 'https://chat.whatsapp.com/Sem' } })).status, 400);
    const g2 = db.prepare("SELECT * FROM groups WHERE name = 'Bonde Publico #2'").get();
    assert.deepEqual([g2.status, g2.collective_id, g2.series, g2.series_order], ['pendente', cp.id, cp.slug, 2]);
    await admin('/api/admin/groups/' + g2.id, 'PATCH', { status: 'aprovado', members_count: 12 });
    db.prepare("UPDATE groups SET members_count = 30 WHERE name = 'Bonde Publico #1'").run();
    const pageP = (await t.req('/api/torcidas/' + cp.slug)).json;
    assert.equal(pageP.groups.length, 1); assert.equal(pageP.groups[0].kind, 'serie'); assert.equal(pageP.groups[0].count, 2);
    assert.equal(pageP.groups[0].link, `/g/serie/${cp.slug}`);
    assert.equal(pageP.group_people, 42);
    assert.equal(pageP.counts.total, 0, '"pessoas nos grupos" separado de "membros da torcida"');
    // Com cadastro no aparelho: nome do cadastro e sem pedir WhatsApp.
    const fan = await t.req('/api/fans', { method: 'POST', body: { name: 'Caio Sobrenomefan', whatsapp: '(11) 93333-0101', city: 'Campinas', uf: 'SP', age_decl: 'maior', email: 'torcida@teste.com.br', consent_data: true } });
    const viaFan = await post(grupoBody({ name: 'Bonde do Caio', captain: { name: 'Caio', consent_data: true } }), { 'x-fan-token': fan.json.fan_token });
    assert.equal(viaFan.status, 201, viaFan.text);
    assert.equal(db.prepare('SELECT k.whatsapp FROM captains k JOIN collectives c ON c.id = k.collective_id WHERE c.slug = ?').get(viaFan.json.slug).whatsapp, '+5511933330101');
    // Rotas: /torcidas/criar redireciona; a página nova existe; o botão principal de /grupos e /torcidas é "Cadastrar meu grupo".
    // Lote 6D (pedido do dono): "Torcidas" virou "Comunidades" (301) e o cadastro se dividiu em "Divulgar meu grupo" (/grupos/cadastrar)
    // e "Criar minha {coletivo}" (/comunidades/criar), que é o fluxo deste teste.
    const red = await t.req('/torcidas/criar');
    assert.equal(red.status, 301); assert.equal(red.headers.get('location'), '/comunidades/criar');
    assert.equal((await t.req('/grupos/cadastrar')).status, 200);
    assert.equal((await t.req('/comunidades/criar')).status, 200);
    assert.match(read('js', 'grupos.js'), /<a class="btn primary" href="\/grupos\/cadastrar">\$\{icon\('plus'\)\} Divulgar meu grupo<\/a>/, 'grupos.js');
    assert.match(read('js', 'torcidas.js'), /<a class="btn primary" href="\/comunidades\/criar">\$\{icon\('plus'\)\} Criar minha comunidade<\/a>/, 'torcidas.js');
    assert.match(read('js', 'grupo-cadastrar.js'), /\/comunidades\/jornada/, 'sucesso linka a jornada');
  } finally { await s.t.close(); }
});

// ---------- F. jornada ----------
test('jornada: passos, números e benefícios saem do config; "em análise" nunca sem a etiqueta; progresso real no painel do Capitão', async () => {
  const s = await setup();
  const { t, admin, capLink } = s;
  try {
    const B = CFG.beneficios;
    for (const k of ['grupo', ...CFG.niveis.map((n) => n.id), 'organizada']) {
      assert.ok(Array.isArray(B[k]), k);
      for (const b of B[k]) {
        assert.ok(['ativo', 'em análise'].includes(b.status), `${k}: ${b.status}`);
        assert.doesNotMatch(b.texto, /análise|em breve|garantid|grátis/i, 'o texto não promete; o status vai na etiqueta');
      }
    }
    assert.equal(CFG.eventos_min_membros, 5);
    const M = await loadFront(t.base);
    const html = M.jornadaHtml(null);
    // Passos: grupo cadastrado, níveis do config (com os mínimos do config) e {organizada}.
    const heads = [...html.matchAll(/<span class="step-n">(\d+)<\/span> <b>([^<]+)<\/b>/g)].map((m) => [Number(m[1]), m[2]]);
    assert.deepEqual(heads, [[0, CFG.jornada.grupo.nome], ...CFG.niveis.map((n, i) => [i + 1, n.nome]), [CFG.niveis.length + 1, 'Torcida Organizada']]);
    for (const n of CFG.niveis.filter((x) => x.min)) assert.match(html, new RegExp(`>${n.min} membros ${CFG.membro.efetivo} ou ${CFG.membro.assiduo}<`));
    assert.match(html, new RegExp(`${CFG.organizada_min_efetivos} membros .*${CFG.organizada_min_capitaes} Capitães e aprovação da organização`));
    // Toda ocorrência de "em análise" está dentro da etiqueta; quantas no config, tantas etiquetas.
    const pend = Object.values(B).flat().filter((b) => b.status === 'em análise').length;
    assert.ok(pend >= 4);
    assert.equal((html.match(/em análise/g) || []).length, pend);
    assert.equal((html.match(/<span class="tag analise">em análise<\/span>/g) || []).length, pend);
    // Front sem números fixos da jornada: tudo vem do config.
    for (const f of ['jornada.js', 'common.js', 'capitao.js', 'torcidas.js']) {
      const src = read('js', f);
      assert.doesNotMatch(src, /\b(Solo|Lobby|Arquibancada|Caldeirão)\b/, f);
      assert.doesNotMatch(src, /Destaque no diretório|Kit de bandeira/, `${f}: benefícios só no config`);
    }
    assert.match(read('js', 'torcidas.js'), /M\.jornadaResumo\(\)/, 'bloco resumido no topo de /torcidas');
    assert.equal((await t.req('/comunidades/jornada')).status, 200);
    assert.equal((await t.req('/torcidas/jornada')).headers.get('location'), '/comunidades/jornada'); // Lote 6D: rota antiga, 301
    // Progresso real: torcida aprovada com 3 efetivos → passo atual destacado e "o que falta" em números.
    const v = await s.venue('Bar Jornada');
    const c = await admin('/api/admin/torcidas', 'POST', { name: 'Turma Jornada', city: 'Campinas', uf: 'SP', seat: v.slug, captain: { name: 'Gil X', whatsapp: '(11) 97111-0001' } });
    const db = t.app.store.db;
    const fan = db.prepare('INSERT INTO fans (name, whatsapp, invite_code, token_hash, consent_data_at) VALUES (?, ?, ?, ?, ?)');
    const sid = db.prepare('SELECT id FROM screenings WHERE venue_id = ? AND match_id = 1').get(v.id).id;
    for (let i = 0; i < 3; i++) {
      const id = fan.run(`J${i} X`, `+55119888800${i}`, `JJ${i}`, `hj${i}`, 'x').lastInsertRowid;
      db.prepare("INSERT INTO collective_members (collective_id, fan_id, official, joined_at, official_at) VALUES (?, ?, 1, '2026-12-11T00:00:00Z', '2026-12-11T00:00:00Z')").run(c.json.id, id);
      db.prepare("INSERT INTO checkins (fan_id, screening_id, match_id, at, method) VALUES (?, ?, 1, '2026-12-11T12:30:00.000Z', 'qr')").run(id, sid);
    }
    const tc = (await t.req('/api/host', { headers: await capLink(c.json.id) })).json.torcida;
    assert.deepEqual(tc.jornada, { approved: true, organizada: false, level: 'n2', effective: 3, captains: 1, officials: 3 });
    const mine = M.jornadaHtml(tc.jornada);
    assert.match(mine, /class="step current" aria-current="step">[\s\S]*?<b>Lobby<\/b>/);
    const next = CFG.niveis.find((n) => n.id === 'n3');
    assert.match(mine, new RegExp(`Faltam ${next.min - 3} membros ${CFG.membro.efetivo} ou ${CFG.membro.assiduo}`));
    assert.equal(M.jornadaCurrent({ approved: false }), 'grupo');
    assert.match(read('js', 'capitao.js'), /M\.jornadaHtml\(tc\.jornada\)/);
  } finally { await s.t.close(); }
});

// ---------- G. eventos da torcida ----------
test('eventos: 4 membros não cria, 5 cria; Toca aprovada publica direto; lugar livre fica pendente; admin aprova e oculta; limite de futuros', async () => {
  const s = await setup();
  const { t, db, admin, capLink, addOfficials } = s;
  try {
    const v = await s.venue('Bar Evento');
    const c = await admin('/api/admin/torcidas', 'POST', { name: 'Turma Evento', city: 'Campinas', uf: 'SP', captain: { name: 'Edu Sobrenomeevento', whatsapp: '(11) 97222-0001' } });
    const h = await capLink(c.json.id);
    const ev = (b) => t.req('/api/host/torcida/eventos', { method: 'POST', headers: h, body: { kind: 'watch_party', title: 'Final na Toca', starts_at: '2026-12-20T18:00:00Z', ...b } });
    addOfficials(c.json.id, 4);
    let hv = (await t.req('/api/host', { headers: h })).json.torcida.eventos;
    assert.deepEqual([hv.officials, hv.missing, hv.can_create, hv.min], [4, 1, false, 5]);
    const no = await ev({ venue: v.slug });
    assert.equal(no.status, 403); assert.match(no.json.error, /Falta 1 membro oficial/);
    addOfficials(c.json.id, 1);
    hv = (await t.req('/api/host', { headers: h })).json.torcida.eventos;
    assert.equal(hv.can_create, true);
    // Toca aprovada: publica direto e aparece na torcida, na Toca, em /eventos e no "perto" do /eu.
    const a = await ev({ venue: v.slug, match_id: 2, notes: 'Telão grande' });
    assert.equal(a.status, 201, a.text); assert.equal(a.json.status, 'publicado');
    // Lugar livre: pendente para o admin.
    const b = await ev({ kind: 'encontro', title: 'Encontro na praça', place_text: 'Praça do Coco, Cambuí', city: 'Campinas', uf: 'SP' });
    assert.equal(b.status, 201, b.text); assert.equal(b.json.status, 'pendente');
    // Validações: sem lugar, endereço completo, contato, data passada, caravana sem destino/vagas.
    assert.equal((await ev({ title: 'Sem lugar', uf: 'SP' })).status, 400);
    assert.equal((await ev({ place_text: 'Rua das Flores, 123, Centro', uf: 'SP' })).status, 400);
    assert.equal((await ev({ place_text: 'Bar do Zé', uf: 'SP', notes: 'chama no 11 98888-7777' })).status, 400);
    assert.equal((await ev({ venue: v.slug, starts_at: '2026-12-01T18:00:00Z' })).status, 400);
    assert.equal((await ev({ kind: 'caravana', title: 'Caravana pro Major', place_text: 'Metrô Tatuapé', uf: 'SP' })).status, 400);
    const car = await ev({ kind: 'caravana', title: 'Caravana pro Major', place_text: 'Metrô Tatuapé, São Paulo', destination: 'Arena do Major', seats: 40, uf: 'SP', city: 'São Paulo' });
    assert.equal(car.status, 201, car.text); assert.equal(car.json.status, 'pendente');
    const slug = db.prepare('SELECT slug FROM collectives WHERE id = ?').get(c.json.id).slug;
    let pub = (await t.req('/api/torcidas/' + slug)).json.events;
    assert.deepEqual(pub.map((e) => e.title), ['Final na Toca'], 'pendente fora do público');
    assert.deepEqual((await t.req('/api/venues/' + v.slug)).json.events.map((e) => e.title), ['Final na Toca']);
    const all = (await t.req('/api/eventos?uf=SP')).json;
    assert.ok(all.some((e) => e.origin === 'oficial'), 'oficiais (telões) também em /eventos');
    const mineEv = all.find((e) => e.origin === 'torcida');
    assert.deepEqual([mineEv.title, mineEv.torcida.name, mineEv.venue.slug, mineEv.modality_id], ['Final na Toca', 'Turma Evento', v.slug, 'cs2']);
    assert.ok((await t.req('/api/eventos?jogo=valorant')).json.every((e) => e.origin !== 'torcida'));
    // Admin publica o pendente e oculta o publicado.
    const ids = Object.fromEntries((await admin('/api/admin/eventos')).json.map((e) => [e.title, e.id]));
    assert.equal((await admin('/api/admin/eventos/' + ids['Encontro na praça'], 'PATCH', { status: 'publicado' })).status, 200);
    assert.equal((await admin('/api/admin/eventos/' + ids['Final na Toca'], 'PATCH', { status: 'oculto' })).status, 200);
    assert.equal((await admin('/api/admin/eventos/' + ids['Final na Toca'], 'PATCH', { status: 'qualquer' })).status, 400);
    assert.equal((await t.req('/api/admin/eventos')).status, 401);
    pub = (await t.req('/api/torcidas/' + slug)).json.events;
    assert.deepEqual(pub.map((e) => e.title), ['Encontro na praça']);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action IN ('event.create', 'event.status')").get().n, 5);
    // Capitão não mexe no oculto; cancela o próprio.
    assert.equal((await t.req('/api/host/torcida/eventos/' + ids['Final na Toca'], { method: 'DELETE', headers: h, body: {} })).status, 409);
    // Limite de futuros (publicados + pendentes): 2 até aqui (o oculto não conta) → mais 2 e o próximo é recusado.
    assert.equal((await ev({ venue: v.slug, title: 'Quarto' })).status, 201);
    assert.equal((await ev({ venue: v.slug, title: 'Quinto' })).status, 201);
    const lim = await ev({ venue: v.slug, title: 'Sexto' });
    assert.equal(lim.status, 409); assert.match(lim.json.error, new RegExp(`limite de ${CFG.eventos_max_futuros}`));
    // Caravana da torcida entra em /caravanas (lista de hoje + eventos caravana). O formulário antigo continua.
    await admin('/api/admin/eventos/' + ids['Caravana pro Major'], 'PATCH', { status: 'publicado' });
    assert.ok((await t.req('/api/eventos?origem=torcida&tipo=caravana')).json.some((e) => e.destination === 'Arena do Major' && e.seats === 40));
    assert.match(read('js', 'caravanas.js'), /\/api\/eventos\?origem=torcida&tipo=caravana/);
    assert.match(read('js', 'caravanas.js'), /\/api\/caravans', \{ method: 'POST'/);
    // Público: nunca o Capitão (nome, sobrenome ou telefone).
    for (const p of ['/api/eventos', `/api/torcidas/${slug}`, `/api/venues/${v.slug}`, '/eventos']) assert.doesNotMatch((await t.req(p)).text, /Sobrenomeevento|972220001|captain/, p);
    // Fila do admin na Saúde (item de torcidas).
    assert.ok((await admin('/api/admin/health')).json.items.find((i) => i.key === 'torcidas_pending').count >= 0);
    // Botão desabilitado com "faltam N membros" abaixo do mínimo.
    assert.match(read('js', 'capitao.js'), /<button class="btn ghost" type="button" disabled aria-describedby="ev-why">/);
  } finally { await s.t.close(); }
});
