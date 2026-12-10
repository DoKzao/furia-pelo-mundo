'use strict';
// Lote 6C-2: comunidade de WhatsApp no diretório (selo, botão e subgrupos só para exibir) e parceiro do local / do evento
// declarado por quem cadastra, pelo painel ou no evento — só aparece em público depois da aprovação do admin.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { start, venueBody } = require('./_helpers');
const { openDb } = require('../src/db');

const WEB = path.join(__dirname, '..', 'web');
const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const T0 = Date.parse('2026-12-11T12:30:00Z');
const BLOCK = 'Marcas de apostas não entram nas Tocas: o público começa nos 13 anos.';

async function setup() {
  const t = await start({ now: () => T0, checkinSecret: 's', rsvpLimit: 1000, torcidaSubmitLimit: 1000 });
  const cookie = await t.login();
  const db = t.app.store.db;
  const admin = (p, method = 'GET', body) => t.req(p, { method, cookie, body: method === 'GET' ? undefined : body ?? {} });
  async function venue(name, over = {}) {
    const r = await t.req('/api/venues', { method: 'POST', body: venueBody({ name, ...over }) });
    assert.equal(r.status, 201, r.text);
    const id = db.prepare('SELECT id FROM venues WHERE slug = ?').get(r.json.slug).id;
    await admin('/api/admin/venues/' + id, 'PATCH', { status: 'aprovado' });
    return { id, slug: r.json.slug };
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

const CSV = `name,type,uf,invite_url,status,members_count,sub_groups
Aaa Grupo Campinas,regiao,SP,https://chat.whatsapp.com/GrupoAaa1,aprovado,80,
Comunidade FURIA SP,comunidade,SP,https://chat.whatsapp.com/ComunidadeSp1,aprovado,211,"FURIA SP Capital:120;FURIA Interior:91"`;

// ---------- A. comunidade ----------
test('comunidade: tipo novo, subgrupos sem convite, lotação 5000, comunidade antes de grupo na seção; mosaico e lista com selo e botão próprios', async () => {
  const s = await setup();
  const { t, db, admin } = s;
  try {
    const imp = await admin('/api/admin/groups/import', 'POST', { csv: CSV });
    assert.deepEqual([imp.json.created, imp.json.errors], [2, []], imp.text);
    const com = db.prepare("SELECT * FROM groups WHERE type = 'comunidade'").get();
    assert.equal(com.capacity, 5000, 'lotação padrão da comunidade (config)');
    assert.deepEqual(JSON.parse(com.sub_groups), [{ nome: 'FURIA SP Capital', pessoas: 120 }, { nome: 'FURIA Interior', pessoas: 91 }]);
    const list = (await t.req('/api/groups?uf=SP')).json.filter((g) => !g.is_demo);
    assert.deepEqual(list.map((g) => g.name), ['Comunidade FURIA SP', 'Aaa Grupo Campinas'], 'comunidade primeiro');
    assert.deepEqual(list[0].sub_groups.map((x) => x.nome), ['FURIA SP Capital', 'FURIA Interior']);
    assert.deepEqual(list[1].sub_groups, []);
    const raw = (await t.req('/api/groups')).text;
    assert.ok(!raw.includes('chat.whatsapp.com'), 'nenhum convite no diretório');
    // /g/<slug> da comunidade segue igual: 302 para o convite.
    const go = await t.req('/g/' + com.slug);
    assert.equal(go.status, 302); assert.equal(go.headers.get('location'), 'https://chat.whatsapp.com/ComunidadeSp1');
    // Filtro "Tipo".
    assert.deepEqual((await t.req('/api/groups?tipo=comunidade')).json.map((g) => g.name), ['Comunidade FURIA SP']);
    // Admin edita no formulário (um por linha "Nome | pessoas"); link no nome é recusado.
    assert.equal((await admin('/api/admin/groups/' + com.id, 'PATCH', { sub_groups: 'FURIA SP Capital | 130\nFURIA Litoral | 1.024' })).status, 200);
    assert.deepEqual(JSON.parse(db.prepare('SELECT sub_groups FROM groups WHERE id = ?').get(com.id).sub_groups), [{ nome: 'FURIA SP Capital', pessoas: 130 }, { nome: 'FURIA Litoral', pessoas: 1024 }]);
    assert.equal((await admin('/api/admin/groups/' + com.id, 'PATCH', { sub_groups: 'Entre https://chat.whatsapp.com/Xyz | 3' })).status, 400);
    // CSV de exportação no formato Nome:120;Nome2:91.
    assert.match((await admin('/api/admin/export/groups.csv')).text, /FURIA SP Capital:130;FURIA Litoral:1024/);
    // Grupo comum que vira comunidade passa da lotação padrão de grupo para a de comunidade.
    const g = db.prepare("SELECT id, capacity FROM groups WHERE type = 'regiao'").get();
    assert.equal(g.capacity, 1024);
    await admin('/api/admin/groups/' + g.id, 'PATCH', { type: 'comunidade' });
    assert.equal(db.prepare('SELECT capacity FROM groups WHERE id = ?').get(g.id).capacity, 5000);
    await admin('/api/admin/groups/' + g.id, 'PATCH', { type: 'regiao' });

    // Front: mosaico e lista.
    const M = await loadFront(t.base);
    const [c, gr] = (await t.req('/api/groups?uf=SP')).json.filter((x) => !x.is_demo);
    for (const html of [M.groupTile(c), M.groupCard(c)]) {
      assert.match(html, /class="tag community"[^>]*>[\s\S]*?Comunidade de WhatsApp<\/span>/);
      assert.match(html, /Entrar na comunidade/);
      assert.doesNotMatch(html, /Entrar no grupo/);
      assert.match(html, /2 grupos dentro<\/b> · escolha o seu ao entrar/);
      assert.match(html, /<details class="sub-groups"><summary class="small">Ver os grupos da comunidade<\/summary>[\s\S]*FURIA Litoral[\s\S]*1\.024 pessoas/);
      assert.match(html, new RegExp(`href="/g/${c.slug}"`));
    }
    for (const html of [M.groupTile(gr), M.groupCard(gr)]) {
      assert.doesNotMatch(html, /tag community|Entrar na comunidade|Ver os grupos da comunidade/);
      assert.match(html, /<span class="tag">Grupo<\/span>/);
    }
    assert.match(read('css', 'tokens.css'), /--community:/);
    assert.match(read('js', 'toca.js'), /v\.group_community \? 'Entrar na comunidade' : 'Entrar no grupo'/);
    assert.match(read('js', 'grupos.js'), /comunidade: M\.tx\('wa_comunidade'\)/);
  } finally { await t.close(); }
});

test('comunidade: banco antigo ganha o tipo e a coluna sem mexer no registro que já existe', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapa-6c2-'));
  try {
    const file = path.join(dir, 'a.sqlite');
    let db = openDb(file);
    // Volta a tabela de grupos ao formato do 6C (CHECK sem 'comunidade', sem sub_groups).
    const sql = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'groups'").get().sql
      .replace(/^CREATE TABLE "?groups"?/, 'CREATE TABLE g_old').replace("'toca','comunidade'", "'toca'").replace(/,\s*sub_groups TEXT/, '');
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(`BEGIN; ${sql}; DROP TABLE groups; ALTER TABLE g_old RENAME TO groups; COMMIT;`);
    db.prepare(`INSERT INTO groups (slug, name, type, invite_url, status, capacity) VALUES ('comunidade-furia-pelo-mundo', 'Comunidade FURIA Pelo Mundo', 'regiao',
      'https://chat.whatsapp.com/Comunidade1', 'aprovado', 5000)`).run();
    db.close();
    db = openDb(file);
    const g = db.prepare("SELECT * FROM groups WHERE slug = 'comunidade-furia-pelo-mundo'").get();
    assert.deepEqual([g.type, g.capacity, g.status, g.sub_groups], ['regiao', 5000, 'aprovado', null], 'registro intacto');
    db.prepare("UPDATE groups SET type = 'comunidade' WHERE id = ?").run(g.id); // o orquestrador troca o tipo depois
    db.close();
    db = openDb(file); // idempotente
    assert.equal(db.prepare('SELECT type FROM groups WHERE id = ?').get(g.id).type, 'comunidade');
    db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- B. parceiro declarado ----------
test('parceiro do local: declarado no cadastro fica pendente (fora do público); aprovado vira "Apresentada por" e oferta; recusado não aparece; apostas recusadas', async () => {
  const s = await setup();
  const { t, db, admin } = s;
  try {
    const partner = { name: 'Cervejaria Boa', category: 'bebidas', offer: '10% para quem for de camisa', site: 'https://cervejariaboa.com.br' };
    const v = await s.venue('Bar Com Parceiro', { partner });
    const row = db.prepare('SELECT * FROM venues WHERE id = ?').get(v.id);
    assert.deepEqual([row.partner_decl_status, row.partner_open, row.sponsor_name], ['pendente', 0, null], 'não toca em partner_open nem sponsor_name');
    assert.deepEqual(JSON.parse(row.partner_decl), { ...partner, site: 'https://cervejariaboa.com.br/' });
    const pub = async () => (await t.req('/api/venues/' + v.slug)).json;
    const publicText = async () => [(await t.req('/api/venues')).text, (await t.req('/api/venues/' + v.slug)).text, (await t.req('/toca/' + v.slug)).text,
      (await t.req('/api/eventos')).text, (await t.req('/api/cidade/sp/campinas')).text].join('\n');
    assert.equal((await pub()).sponsor, null);
    assert.ok(!(await publicText()).includes('Cervejaria Boa'), 'pendente fora do público');
    // Admin vê a declaração com a marca de conflito (bebidas) e a saúde conta.
    const av = (await admin('/api/admin/venues')).json.find((x) => x.id === v.id);
    assert.deepEqual([av.partner_decl.name, av.partner_decl.category_name, av.partner_decl.conflict, av.partner_decl.status], ['Cervejaria Boa', 'Bebidas', true, 'pendente']);
    const health = async () => (await admin('/api/admin/health')).json.items.find((i) => i.key === 'partner_decl_pending');
    assert.equal((await health()).count, 1);
    // Aprovar: abre a parceria, "Apresentada por" e a oferta aprovada (com o site).
    assert.equal((await admin(`/api/admin/venues/${v.id}/partner-decl`, 'PATCH', { status: 'aprovado' })).status, 200);
    const p = await pub();
    assert.equal(p.sponsor, 'Cervejaria Boa');
    assert.deepEqual(p.partner, { offer: '10% para quem for de camisa', until: null, site: 'https://cervejariaboa.com.br/' });
    assert.equal((await health()).count, 0);
    assert.ok((await admin('/api/admin/log')).json.some((l) => l.action === 'partner_decl.moderate' && /aprovado/.test(l.details)));
    // Recusado não aparece.
    const v2 = await s.venue('Bar Recusado', { partner: { name: 'Loja Recusada', category: 'moda' } });
    await admin(`/api/admin/venues/${v2.id}/partner-decl`, 'PATCH', { status: 'recusado' });
    assert.equal((await t.req('/api/venues/' + v2.slug)).json.sponsor, null);
    assert.ok(!(await t.req('/api/venues')).text.includes('Loja Recusada'));
    assert.ok((await admin('/api/admin/log')).json.some((l) => l.action === 'partner_decl.moderate' && /recusado/.test(l.details)));
    // 09/12/2026: o dono tirou a trava de apostas. Agora a categoria entra PENDENTE, com "conferir conflito", e nada aparece em público
    // antes da aprovação do admin. A trava por config continua funcionando (categoria com bloqueada=true é recusada; teste abaixo).
    for (const ok of [{ name: 'Loja Qualquer', category: 'apostas' }, { name: 'XBet Brasil', category: 'outro' }]) {
      const r = await t.req('/api/venues', { method: 'POST', body: venueBody({ name: 'Bar Bet ' + ok.name, partner: ok }) });
      assert.equal(r.status, 201, ok.name + ' ' + r.text);
      assert.ok(!(await t.req('/api/venues')).text.includes(ok.name), 'pendente fora do público');
    }
    assert.equal(db.prepare("SELECT partner_decl_status FROM venues WHERE name = 'Bar Bet Loja Qualquer'").get().partner_decl_status, 'pendente');
    assert.ok((await admin('/api/admin/venues')).json.find((x) => x.name === 'Bar Bet Loja Qualquer').partner_decl.conflict, 'apostas: conferir conflito');
    assert.ok(!(await t.req('/api/config')).json.apoios.categorias.find((c) => c.id === 'apostas').bloqueada);
    // Nome com termo no meio da palavra não é bloqueado; telefone na oferta é recusado.
    assert.equal((await t.req('/api/venues', { method: 'POST', body: venueBody({ name: 'Bar Alfabeto', partner: { name: 'Livraria Alfabeto', category: 'outro' } }) })).status, 201);
    const ph = await t.req('/api/venues', { method: 'POST', body: venueBody({ name: 'Bar Fone', partner: { name: 'Loja X', category: 'moda', offer: 'chama no 11 98888-7777' } }) });
    assert.equal(ph.status, 400); assert.match(ph.json.error, /telefone/);
    // "Quero apoiar" aceita apostas (vai só para o admin, com conferir conflito).
    const ap = await t.req('/api/apoios', { method: 'POST', body: { business: 'Casa X', category: 'apostas', forms: ['patrocinio'], city: 'Campinas', uf: 'SP',
      responsible: { name: 'Ana', whatsapp: '(11) 98877-1100' }, consent: true } });
    assert.equal(ap.status, 201, ap.text);
    assert.match(read('js', 'cadastrar.js'), /partner: M\.partnerFrom\(f\)/);
    assert.match(read('js', 'common.js'), /O parceiro aparece depois da revisão da organização \(conferimos conflito com os patrocinadores da FURIA\)\./);
  } finally { await t.close(); }
});

test('parceiro do local pelo painel: declara com partner_open = 0 (200 pendente), troca volta a pendente e tira o aprovado do público; apostas 400', async () => {
  const s = await setup();
  const { t, db, admin } = s;
  try {
    const v = await s.venue('Bar Painel');
    const tok = new URL((await admin(`/api/admin/venues/${v.id}/host-link`, 'POST')).json.url).hash.slice(3);
    const h = { 'x-host-token': tok };
    const put = (body) => t.req('/api/host/partner-decl', { method: 'PUT', headers: h, body });
    assert.equal((await t.req('/api/host', { headers: h })).json.extra.partner_decl, null);
    const r = await put({ name: 'Lanchonete Zé', category: 'bar_restaurante', offer: 'Rodada na vitória' });
    assert.equal(r.status, 200, r.text); assert.equal(r.json.partner_decl.status, 'pendente');
    assert.equal(db.prepare('SELECT partner_open FROM venues WHERE id = ?').get(v.id).partner_open, 0);
    const x = (await t.req('/api/host', { headers: h })).json.extra.partner_decl;
    assert.deepEqual([x.name, x.status, x.conflict], ['Lanchonete Zé', 'pendente', false]);
    // A oferta antiga continua exigindo a parceria aberta (testes do 4C/6A).
    assert.equal((await t.req('/api/host/partner', { method: 'PUT', headers: h, body: { offer: 'Combo' } })).status, 403);
    // Sem trava de apostas (09/12/2026): declarar fica pendente, fora do público.
    const bet = await put({ name: 'XBet Brasil', category: 'apostas' });
    assert.equal(bet.status, 200, bet.text); assert.equal(bet.json.partner_decl.status, 'pendente');
    assert.equal((await t.req('/api/venues/' + v.slug)).json.sponsor, null);
    await put({ name: 'Lanchonete Zé', category: 'bar_restaurante', offer: 'Rodada na vitória' });
    await admin(`/api/admin/venues/${v.id}/partner-decl`, 'PATCH', { status: 'aprovado' });
    assert.equal((await t.req('/api/venues/' + v.slug)).json.sponsor, 'Lanchonete Zé');
    assert.equal((await t.req('/api/venues/' + v.slug)).json.partner.offer, 'Rodada na vitória');
    // Troca: volta a pendente e o aprovado sai do público até a nova revisão.
    assert.equal((await put({ name: 'Padaria Nova', category: 'alimentos_suplementos' })).json.partner_decl.status, 'pendente');
    const p = (await t.req('/api/venues/' + v.slug)).json;
    assert.deepEqual([p.sponsor, p.partner], [null, null]);
    assert.ok((await admin('/api/admin/log')).json.some((l) => l.action === 'partner_decl.set'));
    // "Não" tira a declaração.
    assert.equal((await put({ name: '' })).json.partner_decl, null);
    assert.equal(db.prepare('SELECT partner_decl_status FROM venues WHERE id = ?').get(v.id).partner_decl_status, null);
    assert.match(read('js', 'capitao.js'), /<h2>Parceiro do local<\/h2>/);
  } finally { await t.close(); }
});

test('parceiro do evento: publicado sem "Apresentado por" até aprovar; recusado não aparece; apostas 400; nenhum contato do parceiro em público', async () => {
  const s = await setup();
  const { t, db, admin } = s;
  try {
    const v = await s.venue('Bar Evento Parceiro');
    const c = await admin('/api/admin/torcidas', 'POST', { name: 'Turma Parceira', city: 'Campinas', uf: 'SP', captain: { name: 'Edu Sobrenomeevento', whatsapp: '(11) 97222-0001' } });
    const fan = db.prepare('INSERT INTO fans (name, whatsapp, invite_code, token_hash, consent_data_at) VALUES (?, ?, ?, ?, ?)');
    const mem = db.prepare("INSERT INTO collective_members (collective_id, fan_id, official, joined_at, official_at) VALUES (?, ?, 1, '2026-12-11T00:00:00Z', '2026-12-11T00:00:00Z')");
    for (let i = 0; i < 5; i++) mem.run(c.json.id, fan.run(`Membro${i} Sobrenome`, `+55119510000${i}`, `L6C2${i}`, `h6c2${i}`, 'x').lastInsertRowid);
    const capId = db.prepare('SELECT id FROM captains WHERE collective_id = ?').get(c.json.id).id;
    const h = { 'x-host-token': new URL((await admin(`/api/admin/torcidas/capitaes/${capId}/link`, 'POST')).json.url).hash.slice(3) };
    const ev = (b) => t.req('/api/host/torcida/eventos', { method: 'POST', headers: h, body: { kind: 'watch_party', title: 'Final com Parceiro', starts_at: '2026-12-20T18:00:00Z', venue: v.slug, ...b } });
    // Sem trava de apostas (09/12/2026): o evento com parceiro de apostas publica, mas o parceiro fica pendente (cancelado logo abaixo
    // para não mudar a contagem do resto do teste).
    const bet = await ev({ title: 'Evento Bet', partner: { name: 'XBet Brasil', category: 'apostas' } });
    assert.equal(bet.status, 201, bet.text); assert.equal(bet.json.partner_status, 'pendente');
    assert.ok(!(await t.req('/api/eventos')).text.includes('XBet'), 'parceiro pendente fora do público');
    db.prepare('DELETE FROM collective_events WHERE id = ?').run(bet.json.id);
    const a = await ev({ partner: { name: 'Hamburgueria Top', category: 'bar_restaurante', offer: 'Batata grátis' } });
    assert.equal(a.status, 201, a.text);
    assert.deepEqual([a.json.status, a.json.partner_status], ['publicado', 'pendente'], 'publica pelas regras do 6C');
    const b = await ev({ title: 'Outro com Parceiro', partner: { name: 'Loja Recusada', category: 'moda' } });
    const pubEvents = async () => (await t.req('/api/eventos')).json.filter((e) => e.origin === 'torcida');
    let list = await pubEvents();
    assert.deepEqual(list.map((e) => e.sponsor), [null, null]);
    assert.ok(!(await t.req('/api/eventos')).text.includes('Hamburgueria Top'), 'pendente fora do público');
    assert.equal((await admin('/api/admin/health')).json.items.find((i) => i.key === 'partner_decl_pending').count, 2);
    const ae = (await admin('/api/admin/eventos')).json.find((e) => e.id === a.json.id);
    assert.deepEqual([ae.partner_decl.name, ae.partner_decl.status], ['Hamburgueria Top', 'pendente']);
    assert.equal((await admin(`/api/admin/eventos/${a.json.id}/partner`, 'PATCH', { status: 'aprovado' })).status, 200);
    assert.equal((await admin(`/api/admin/eventos/${b.json.id}/partner`, 'PATCH', { status: 'recusado' })).status, 200);
    list = await pubEvents();
    assert.equal(list.find((e) => e.id === a.json.id).sponsor, 'Hamburgueria Top');
    assert.equal(list.find((e) => e.id === b.json.id).sponsor, null);
    const slug = db.prepare('SELECT slug FROM collectives WHERE id = ?').get(c.json.id).slug;
    assert.equal((await t.req('/api/torcidas/' + slug)).json.events.find((e) => e.id === a.json.id).sponsor, 'Hamburgueria Top');
    assert.ok((await admin('/api/admin/log')).json.some((l) => l.action === 'event.partner'));
    // Público: nunca a declaração inteira (categoria, oferta do evento, status) nem contato; o painel vê o status.
    const all = [(await t.req('/api/eventos')).text, (await t.req('/api/torcidas/' + slug)).text, (await t.req('/api/venues/' + v.slug)).text].join('\n');
    assert.doesNotMatch(all, /partner_decl|Loja Recusada|Batata grátis|\+55|9722/);
    const hv = (await t.req('/api/host', { headers: h })).json.torcida.eventos.list.find((e) => e.id === a.json.id);
    assert.equal(hv.partner_decl.status, 'aprovado');
    // Telefone no nome do parceiro é recusado.
    assert.equal((await ev({ title: 'Com fone', partner: { name: 'Loja 11 98888-7777', category: 'moda' } })).status, 400);
    const M = await loadFront(t.base);
    assert.match(M.eventCard(list.find((e) => e.id === a.json.id)), /Apresentado por Hamburgueria Top/);
    assert.doesNotMatch(M.eventCard(list.find((e) => e.id === b.json.id)), /Apresentado por/);
  } finally { await t.close(); }
});
