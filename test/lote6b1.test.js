'use strict';
// Lote 6B-1: grupos de WhatsApp em evidência, sincronização com o SendFlow (lado do site) e "quero apoiar".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { start, venueBody } = require('./_helpers');
const { openDb } = require('../src/db');
const { seriesOf } = require('../src/groups');

const WEB = path.join(__dirname, '..', 'web');
const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const INVITE = /chat\.whatsapp\.com\/[A-Za-z0-9]|whatsapp\.com\/channel\/[A-Za-z0-9]|invite_url/;
const T0 = Date.parse('2026-12-10T12:00:00Z');

async function setup(opts = {}) {
  let clock = T0;
  const t = await start({ now: () => clock, ...opts });
  const cookie = await t.login();
  const db = t.app.store.db;
  const G = t.app.store.groups;
  // Grupo aprovado direto no banco (atalho de teste: o caminho público/admin já tem testes próprios).
  const group = (name, code, extra = {}) => G.insert({ name, type: 'regiao', invite_url: 'https://chat.whatsapp.com/' + code, status: 'aprovado', ...extra });
  const row = (id) => db.prepare('SELECT * FROM groups WHERE id = ?').get(id);
  const venue = async (over = {}) => {
    const c = await t.req('/api/venues', { method: 'POST', body: venueBody(over) });
    const vid = db.prepare('SELECT id FROM venues WHERE slug = ?').get(c.json.slug).id;
    await t.req('/api/admin/venues/' + vid, { method: 'PATCH', body: { status: 'aprovado' }, cookie });
    return { slug: c.json.slug, vid };
  };
  return { t, cookie, db, G, group, row, venue, setClock: (v) => { clock = v; } };
}

test('navegação: ordem num array só (Mapa, coletivos, Grupos, fórum, Ranking, Eu); Ranking também por /eu e pela tela inicial', () => {
  const common = read('js', 'common.js');
  assert.equal(common.match(/const NAV = /g).length, 1, 'um único array');
  const nav = /const NAV = (\[.*\]);/.exec(common)[1];
  // Decisão do dono em 09/12/2026, depois do 6B-1: Ranking volta para a barra (6 itens); as colunas saem do tamanho do array.
  // Lote 6D: o mapa foi para /mapa ("/" é a página de entrada) e "Torcidas" virou "Comunidades" (/comunidades).
  // 10/12/2026 (pedido do dono): "Início" (/inicio) entra como 1º item; 7 itens.
  assert.deepEqual([...nav.matchAll(/\['(\/[a-z]*)'/g)].map((m) => m[1]), ['/inicio', '/mapa', '/comunidades', '/grupos', '/forum', '/ranking', '/eu']);
  assert.match(common, /setProperty\('--tabs', NAV\.length\)/);
  assert.match(read('css', 'app.css'), /grid-template-columns: repeat\(var\(--tabs, 5\)/);
  assert.match(common, /NAV\.map\(/, 'a barra é montada a partir do array');
  assert.match(read('js', 'eu.js'), /href="\/ranking"/, 'Ranking em /eu');
  assert.match(read('index.html'), /href="\/ranking"/, 'Ranking na folha de opções da tela inicial');
  assert.match(read('index.html'), /id="m-groups" href="\/grupos"/, 'Grupos no cartão do próximo jogo');
  assert.match(read('js', 'map.js'), /\/grupos\?partida=/);
  assert.match(read('js', 'eu.js'), /href="\/grupos"/);
  assert.match(read('js', 'torcidas.js'), /href="\/grupos"/, 'o link no fim de /torcidas continua');
  for (const f of ['torcidas.js', 'eu.js']) assert.match(read('js', f), /href="\/apoiar/, `${f} leva a /apoiar`);
  assert.match(read('js', 'torcida.js'), /\/apoiar\?torcida=/);
  assert.match(read('js', 'toca.js'), /\/apoiar\?toca=/);
});

test('série sugerida pelo nome: "#12" no fim ou no começo; "LOTADO - " é ignorado', () => {
  assert.deepEqual(seriesOf('FURIA CAMPEÃ CS2 #12'), { key: 'furia-campea-cs2', order: 12, base: 'FURIA CAMPEÃ CS2' });
  assert.equal(seriesOf('LOTADO - FURIA CAMPEÃ CS2 #3').key, 'furia-campea-cs2');
  assert.deepEqual(seriesOf('#4 - Bonde SP'), { key: 'bonde-sp', order: 4, base: 'Bonde SP' });
  assert.equal(seriesOf('Furiosos de Campinas'), null);
});

test('/api/groups: filtros novos, índices com grupos e pessoas, séries e nenhum convite em resposta pública', async () => {
  const s = await setup();
  const { t, cookie, db, group, venue } = s;
  try {
    s.G.deleteDemo(); // contagens exatas: sem os grupos de exemplo do seed
    const tc = await t.req('/api/torcidas', { method: 'POST', body: { name: 'Bonde de Campinas', city: 'Campinas', uf: 'SP', fronts: ['esports'],
      captain: { name: 'Zé Capitão', whatsapp: '(21) 93333-4499', consent_data: true } } });
    const tid = db.prepare('SELECT id FROM collectives WHERE slug = ?').get(tc.json.slug).id;
    await t.req('/api/admin/torcidas/' + tid, { method: 'PATCH', cookie, body: { status: 'aprovado' } });
    // capacity explícita: desde 09/12/2026 grupo CS2 sem capacidade lota em 500; o cenário deste teste é uma série com vaga.
    const a = group('FURIA CAMPEÃ CS2 #1', 'SerieA1', { modality_id: 'cs2', members_count: 1000, uf: 'SP', capacity: 1024 });
    const b = group('FURIA CAMPEÃ CS2 #2', 'SerieA2', { modality_id: 'cs2', members_count: 900, uf: 'SP', full: 1 });
    group('Furiosos de Campinas', 'Campinas1', { uf: 'SP', city: 'Campinas', members_count: 50, tags: 'Zona Norte,FURIA Raiz', collective_id: tid });
    group('FURIA Fans English', 'English1', { type: 'idioma', language: 'en', members_count: 30 });
    group('Bonde do Rio #1', 'Rio1', { uf: 'RJ', members_count: 10 }); // série com 1 aprovado: cartão normal
    group('Bonde do Rio #2', 'Rio2', { uf: 'RJ', status: 'pendente' });
    group('Major ao vivo', 'Evento1', { type: 'evento', match_id: 1, modality_id: 'cs2' });
    assert.equal(s.row(a.id).series, 'furia-campea-cs2', 'série sugerida na criação');

    const all = (await t.req('/api/groups')).json;
    const serie = all.find((g) => g.kind === 'serie');
    assert.ok(serie, 'série com 2 aprovados vira um item');
    assert.deepEqual([serie.name, serie.count, serie.members_count, serie.link, serie.groups.length], ['FURIA CAMPEÃ CS2', 2, 1900, '/g/serie/furia-campea-cs2', 2]);
    assert.ok(!all.some((g) => g.kind === 'grupo' && g.name.startsWith('FURIA CAMPEÃ')), 'os grupos da série não aparecem soltos');
    const rio = all.filter((g) => g.name.startsWith('Bonde do Rio'));
    assert.deepEqual(rio.map((g) => g.kind), ['grupo'], 'série com 1 aprovado não vira série');

    const names = async (qs) => (await t.req('/api/groups?' + qs)).json.map((g) => g.name).sort();
    assert.deepEqual(await names('jogo=cs2'), ['FURIA CAMPEÃ CS2', 'Major ao vivo']);
    assert.deepEqual(await names('uf=SP'), ['FURIA CAMPEÃ CS2', 'Furiosos de Campinas']);
    assert.deepEqual(await names('cidade=campinas&uf=SP'), ['Furiosos de Campinas']);
    assert.deepEqual(await names('idioma=en'), ['FURIA Fans English']);
    assert.deepEqual(await names(`torcida=${tc.json.slug}`), ['Furiosos de Campinas']);
    assert.deepEqual(await names('tag=zona%20norte'), ['Furiosos de Campinas']);
    assert.deepEqual(await names('tipo=evento'), ['Major ao vivo']);
    assert.deepEqual(await names('partida=1'), ['Major ao vivo']);
    assert.deepEqual(await names('tag=nada'), []);
    const camp = (await t.req('/api/groups?uf=SP')).json.find((g) => g.name === 'Furiosos de Campinas');
    assert.deepEqual(camp.tags, ['Zona Norte', 'FURIA Raiz']);
    assert.deepEqual(camp.torcida, { slug: tc.json.slug, name: 'Bonde de Campinas' });

    const ix = (await t.req('/api/groups/indices')).json;
    assert.deepEqual(ix.estados.map((x) => [x.key, x.groups, x.people]), [['SP', 3, 1950], ['RJ', 1, 10]], 'da maior para a menor');
    assert.deepEqual(ix.jogos.map((x) => [x.name, x.groups, x.people]), [['CS2', 3, 1900]]);
    assert.deepEqual(ix.cidades.map((x) => [x.name, x.groups, x.people]), [['Campinas/SP', 1, 50]]);
    assert.deepEqual(ix.idiomas.map((x) => x.key), ['pt', 'en']);
    assert.deepEqual(ix.torcidas.map((x) => x.name), ['Bonde de Campinas']);
    assert.deepEqual(ix.eventos.map((x) => x.name), ['Major ao vivo']);
    assert.deepEqual(ix.tags.map((x) => x.name).sort(), ['FURIA Raiz', 'Zona Norte']);
    assert.ok(!ix.estados.some((x) => x.key === 'MG'), 'recorte sem grupo aprovado não aparece');

    // Página do local: até 3 cartões (do local, da cidade, do estado).
    const v = await venue();
    group('Grupo do Bar', 'DoBar1', { type: 'toca', venue_id: v.vid, uf: 'SP', city: 'Campinas' });
    group('Furiosos SP', 'Estado1', { uf: 'SP' });
    const pub = (await t.req('/api/venues/' + v.slug)).json;
    assert.deepEqual(pub.groups.map((g) => g.name), ['Grupo do Bar', 'Furiosos de Campinas', 'FURIA CAMPEÃ CS2'], 'do estado: o com mais gente (a série conta pelo total)');
    // Página da torcida usa o grupo ligado a ela.
    assert.match((await t.req(`/api/torcidas/${tc.json.slug}`)).json.group_link, /^\/g\/furiosos-de-campinas$/);

    for (const p of ['/api/groups', '/api/groups?jogo=cs2', '/api/groups/indices', `/api/venues/${v.slug}`, `/api/torcidas/${tc.json.slug}`, '/grupos', '/grupos?uf=SP'])
      assert.doesNotMatch((await t.req(p)).text, INVITE, `${p} expõe convite`);
  } finally { await s.t.close(); }
});

test('/g/serie/<chave>: primeiro com vaga; todos lotados segue a regra de hoje; chave inexistente 404; exemplo nunca recebe série real', async () => {
  const s = await setup();
  const { t, db, group } = s;
  try {
    const one = group('Bonde SP #1', 'Bsp1', { uf: 'SP', full: 1 });
    const two = group('Bonde SP #2', 'Bsp2', { uf: 'SP' });
    group('Bonde SP #3', 'Bsp3', { uf: 'SP' });
    let r = await t.req('/g/serie/bonde-sp');
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), 'https://chat.whatsapp.com/Bsp2', 'primeiro não lotado na ordem do número');
    assert.equal((await t.req('/g/serie/nao-existe')).status, 404);
    // Todos lotados: só há um grupo de EXEMPLO parecido com vaga -> não leva para ele (409, como hoje).
    db.prepare("UPDATE groups SET full = 1 WHERE series = 'bonde-sp'").run();
    group('[EXEMPLO] Bonde SP', 'EXEMPLOBsp', { uf: 'SP', is_demo: 1 });
    r = await t.req('/g/serie/bonde-sp');
    assert.equal(r.status, 409);
    // Grupo real parecido com vaga: vai para ele (regra de hoje do lotado).
    const other = group('Furiosos Paulistas', 'OutroSp', { uf: 'SP' });
    r = await t.req('/g/serie/bonde-sp');
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), '/g/' + s.row(other.id).slug);
    assert.ok(one && two);
  } finally { await s.t.close(); }
});

test('sincronização: nome, convite, suspensão, ausência, reaparecer, classificações do site, resumo, Saúde e sync-counts antigo', async () => {
  const s = await setup();
  const { t, cookie, db, group, row } = s;
  try {
    const sync = (body) => t.req('/api/admin/groups/sync', { method: 'POST', cookie, body });
    const a = group('Grupo Antigo', 'SfA1', { sendflow_id: 'sf-a', uf: 'SP', city: 'Campinas', modality_id: 'cs2', language: 'pt', tags: 'Zona Norte' });
    const b = group('Grupo B', 'SfB1', { sendflow_id: 'sf-b' });
    const c = group('Grupo C', 'SfC1', { sendflow_id: 'sf-c' });
    db.prepare("UPDATE groups SET series = 'familia', series_order = 7 WHERE id = ?").run(a.id);
    const slugA = row(a.id).slug;
    assert.equal((await sync({ items: [] })).status, 200, 'lista vazia parcial não faz nada');
    assert.equal((await t.req('/api/admin/groups/sync', { method: 'POST', body: { items: [] } })).status, 401);

    // Parcial: nome e convite novos, contador, suspensão. Ninguém é marcado como ausente.
    let r = await sync({ complete: false, items: [
      { sendflow_id: 'sf-a', name: 'Grupo Renomeado', members_count: 321, full: false, suspended: false, invite_url: 'https://chat.whatsapp.com/SfA2Novo' },
      { sendflow_id: 'sf-b', name: 'Grupo B', members_count: 10, full: true, suspended: true },
      { sendflow_id: 'sf-novo', name: 'Grupo Novo do SendFlow', members_count: 5, full: false, suspended: false }] });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json.unknown, [{ sendflow_id: 'sf-novo', name: 'Grupo Novo do SendFlow' }]);
    assert.doesNotMatch(r.text, /SfA2Novo/);
    const A = row(a.id);
    assert.deepEqual([A.name, A.slug, A.invite_url, A.members_count, A.status], ['Grupo Renomeado', slugA, 'https://chat.whatsapp.com/SfA2Novo', 321, 'aprovado']);
    assert.deepEqual([A.uf, A.city, A.modality_id, A.language, A.series, A.series_order, A.tags], ['SP', 'Campinas', 'cs2', 'pt', 'familia', 7, 'Zona Norte'], 'classificações do site sobrevivem');
    assert.ok(A.sf_synced_at && A.members_counted_at);
    assert.equal((await t.req('/g/' + slugA)).headers.get('location'), 'https://chat.whatsapp.com/SfA2Novo', 'o convite novo vale');
    const B = row(b.id);
    assert.deepEqual([B.status, B.sf_suspended, B.full], ['pausado', 1, 1], 'suspenso pausa');
    assert.equal(row(c.id).sf_missing_at, null, 'complete: false não marca ninguém');
    const log = db.prepare("SELECT action, details FROM audit_log WHERE action LIKE 'group.sf_%' OR action = 'group.sync'").all();
    assert.ok(log.some((l) => l.action === 'group.sf_rename') && log.some((l) => l.action === 'group.sf_invite'));
    assert.ok(log.every((l) => !String(l.details).includes('whatsapp.com')), 'convite nunca vai para o log');
    // Suspenso não volta sozinho.
    await sync({ complete: false, items: [{ sendflow_id: 'sf-b', suspended: false }] });
    assert.equal(row(b.id).status, 'pausado');

    // Completa: C não veio -> marca e pausa.
    r = await sync({ complete: true, items: [{ sendflow_id: 'sf-a', members_count: 330 }, { sendflow_id: 'sf-b', members_count: 11 }] });
    assert.equal(r.json.marked_missing, 1);
    let C = row(c.id);
    assert.ok(C.sf_missing_at); assert.equal(C.status, 'pausado');
    const at1 = C.sf_missing_at;
    s.setClock(T0 + 60e3);
    await sync({ complete: true, items: [{ sendflow_id: 'sf-a' }, { sendflow_id: 'sf-b' }] });
    assert.equal(row(c.id).sf_missing_at, at1, 'marca uma vez');
    // Reaparece: limpa a marca, mas continua pausado.
    await sync({ complete: true, items: [{ sendflow_id: 'sf-a' }, { sendflow_id: 'sf-b' }, { sendflow_id: 'sf-c', members_count: 3 }] });
    C = row(c.id);
    assert.equal(C.sf_missing_at, null); assert.equal(C.status, 'pausado', 'reaparecer não reaprova');

    // Resumo e Saúde.
    const sum = (await t.req('/api/admin/groups/sync', { cookie })).json.last;
    assert.deepEqual([sum.total, sum.new, sum.missing, sum.complete], [3, 0, 0, true]);
    const health = async () => Object.fromEntries((await t.req('/api/admin/health', { cookie })).json.items.map((i) => [i.key, i.count]));
    assert.equal((await health()).sendflow_sync_stale, 0);
    s.setClock(T0 + 4 * 3600e3);
    assert.equal((await health()).sendflow_sync_stale, 1, 'mais de 3 h sem sincronizar');
    await t.req('/api/admin/points-config', { method: 'PUT', cookie, body: { sendflow_sync_stale_hours: 6 } });
    assert.equal((await health()).sendflow_sync_stale, 0, 'limite vem de settings');
    await sync({ complete: true, items: [{ sendflow_id: 'sf-a' }, { sendflow_id: 'sf-b' }] });
    const imp = await t.req('/api/admin/groups/import', { method: 'POST', cookie, body: { csv: 'name,type,invite_url,sendflow_id\nGrupo Novo do SendFlow #3,regiao,https://chat.whatsapp.com/SfNovo,sf-novo' } });
    assert.equal(imp.json.created, 1);
    const h = await health();
    assert.equal(h.groups_sf_missing, 1, 'C sumiu de novo');
    assert.equal(h.groups_sf_new, 1, 'importado do SendFlow aguardando revisão');
    assert.equal(db.prepare("SELECT series FROM groups WHERE sendflow_id = 'sf-novo'").get().series, 'grupo-novo-do-sendflow', 'série sugerida na importação');

    // sync-counts antigo continua valendo.
    r = await t.req('/api/admin/groups/sync-counts', { method: 'POST', cookie, body: { items: [{ sendflow_id: 'sf-a', members_count: 999, full: true }] } });
    assert.equal(r.status, 200);
    assert.deepEqual([row(a.id).members_count, row(a.id).full], [999, 1]);
  } finally { await s.t.close(); }
});

test('importação e exportação com uf, city, series, series_order, tags e collective', async () => {
  const s = await setup();
  const { t, cookie, db } = s;
  try {
    const tc = await t.req('/api/torcidas', { method: 'POST', body: { name: 'Bonde Import', city: 'Campinas', uf: 'SP', captain: { name: 'Zé Capitão', whatsapp: '(21) 93333-4488', consent_data: true } } });
    const csv = 'name,type,invite_url,uf,city,series,series_order,tags,collective\n'
      + `Grupo Importado,regiao,https://chat.whatsapp.com/Imp1,SP,Campinas,minha-serie,3,"Zona Sul,furia raiz",${tc.json.slug}`;
    const r = await t.req('/api/admin/groups/import', { method: 'POST', cookie, body: { csv } });
    assert.equal(r.json.created, 1, JSON.stringify(r.json));
    const g = db.prepare("SELECT * FROM groups WHERE name = 'Grupo Importado'").get();
    assert.deepEqual([g.uf, g.city, g.series, g.series_order, g.tags], ['SP', 'Campinas', 'minha-serie', 3, 'Zona Sul,FURIA raiz']);
    const out = (await t.req('/api/admin/export/groups.csv', { cookie })).text;
    assert.match(out.split('\n')[0], /series,series_order,tags,collective/);
    assert.match(out, new RegExp(tc.json.slug));
  } finally { await s.t.close(); }
});

test('lote do admin: só os campos enviados mudam; série inteira; mais de 500 dá 413; sem sessão 401', async () => {
  const s = await setup();
  const { t, cookie, db, G, row } = s;
  try {
    const ids = [1, 2, 3].map((n) => G.insert({ name: `FURIA CAMPEÃ CS2 #${n}`, type: 'regiao', invite_url: 'https://chat.whatsapp.com/Lote' + n, source: 'import', sendflow_id: 'l' + n, description: 'desc' + n }).id);
    const bulk = (body, c = cookie) => t.req('/api/admin/groups/bulk', { method: 'POST', cookie: c, body });
    assert.equal((await t.req('/api/admin/groups/bulk', { method: 'POST', body: { ids, set: { uf: 'SP' } } })).status, 401);
    assert.equal((await bulk({ ids: Array.from({ length: 501 }, (_, i) => i + 1), set: { uf: 'SP' } })).status, 413);
    assert.equal((await bulk({ ids, set: {} })).status, 400);
    assert.equal((await bulk({ ids, set: { tags: 'a,b,c,d,e,f' } })).status, 400, 'no máximo 5 tags');
    assert.equal((await bulk({ ids, set: { tags: 'liga 11987654321' } })).status, 400, 'tag sem telefone');
    const before = row(ids[0]);
    const r = await bulk({ ids, set: { uf: 'SP', city: 'Campinas', modality_id: 'cs2', tags: 'furia campinas' } });
    assert.equal(r.status, 200, r.text);
    for (const id of ids) {
      const g = row(id);
      assert.deepEqual([g.uf, g.city, g.modality_id, g.tags], ['SP', 'Campinas', 'cs2', 'FURIA campinas']);
      assert.deepEqual([g.status, g.badge, g.type, g.language, g.series], ['pendente', 'comunidade', 'regiao', 'pt', 'furia-campea-cs2'], 'o resto fica como estava');
    }
    assert.equal(row(ids[0]).description, before.description);
    const log = db.prepare("SELECT details FROM audit_log WHERE action = 'group.bulk'").all();
    assert.equal(log.length, 1, 'uma linha no log por lote');
    assert.deepEqual(JSON.parse(log[0].details).ids, ids);
    // "Aprovar a série inteira" = lote com os ids da série.
    assert.equal((await bulk({ ids, set: { status: 'aprovado' } })).status, 200);
    const pub = (await t.req('/api/groups')).json.find((g) => g.kind === 'serie');
    assert.equal(pub.count, 3);
    // Selo oficial em lote respeita o checklist (tudo ou nada).
    assert.equal((await bulk({ ids, set: { badge: 'oficial' } })).status, 409);
    assert.ok(ids.every((id) => row(id).badge === 'comunidade'));
    // Modalidade nova pelo admin.
    assert.equal((await t.req('/api/admin/modalities', { method: 'POST', cookie, body: { id: 'tft', name: 'Teamfight Tactics', front: 'esports' } })).status, 201);
    assert.equal((await t.req('/api/admin/modalities', { method: 'POST', cookie, body: { id: 'tft', name: 'Teamfight Tactics', front: 'esports' } })).status, 409);
    assert.equal((await bulk({ ids: [ids[0]], set: { modality_id: 'tft' } })).status, 200);
  } finally { await s.t.close(); }
});

test('quero apoiar: grava e cai na fila; validações; limite por IP; nada em rota pública nem para o Capitão', async () => {
  const s = await setup({ trustProxy: true });
  const { t, cookie, db, venue } = s;
  try {
    const v = await venue();
    const body = (over = {}) => ({ business: 'Padaria Secreta', category: 'bebidas', city: 'Campinas', uf: 'SP', forms: ['desconto', 'brindes'], message: 'Quero ajudar',
      responsible: { name: 'Joana Apoiadora', whatsapp: '(11) 97777-1234' }, site: 'https://padaria.example', consent: true, toca: v.slug, ...over });
    const send = (b, ip = '10.0.0.1') => t.req('/api/apoios', { method: 'POST', body: b, headers: { 'x-forwarded-for': ip } });
    assert.equal((await send(body({ consent: false }))).status, 400, 'sem consentimento');
    assert.equal((await send(body({ site: 'http://padaria.example' }))).status, 400, 'site com http://');
    // 09/12/2026: "apostas" passou a ser categoria real (Lote 6C-2, sem trava); o teste segue verificando categoria inexistente.
    assert.equal((await send(body({ category: 'categoria-que-nao-existe' }))).status, 400, 'categoria inexistente');
    assert.equal((await send(body({ forms: [] }))).status, 400);
    assert.equal((await send(body({ message: 'x'.repeat(301) }))).status, 400);
    assert.equal((await send(body())).status, 201);
    assert.equal((await send(body())).status, 409, 'envio repetido igual');
    for (let i = 2; i <= 5; i++) assert.equal((await send(body({ business: 'Negócio ' + i }))).status, 201);
    assert.equal((await send(body({ business: 'Negócio 6' }))).status, 429, '6º envio do mesmo IP no dia');
    assert.equal((await send(body({ business: 'Negócio 6' }), '10.0.0.2')).status, 201, 'outro IP passa');
    s.setClock(T0 + 25 * 3600e3);
    assert.equal((await send(body({ business: 'Negócio 7' }))).status, 201, 'no dia seguinte libera');

    const list = (await t.req('/api/admin/apoios?status=novo', { cookie })).json;
    const lead = list.find((x) => x.business === 'Padaria Secreta');
    assert.deepEqual([lead.venue_slug, lead.check_conflict, lead.forms, lead.status], [v.slug, true, ['desconto', 'brindes'], 'novo']);
    assert.equal((await t.req('/api/admin/apoios', {})).status, 401);
    const up = await t.req('/api/admin/apoios/' + lead.id, { method: 'PATCH', cookie, body: { status: 'em_conversa', note: 'ligar sexta' } });
    assert.deepEqual([up.json.status, up.json.note], ['em_conversa', 'ligar sexta']);
    assert.match((await t.req('/api/admin/apoios.csv', { cookie })).text, /Padaria Secreta/);
    assert.ok(db.prepare("SELECT details FROM audit_log WHERE action LIKE 'support.%'").all().every((l) => !/97777|1234|Joana/.test(String(l.details))), 'log sem telefone');
    const h = (await t.req('/api/admin/health', { cookie })).json.items.find((i) => i.key === 'support_new');
    assert.ok(h.count >= 1);

    // Nenhuma rota pública nem a do Capitão (/api/host) contém negócio, responsável ou telefone.
    const tok = (await t.req(`/api/admin/venues/${v.vid}/host-link`, { method: 'POST', body: {}, cookie })).json.url.split('#t=')[1];
    for (const [p, h2] of [['/api/host', { 'x-host-token': tok }], [`/api/venues/${v.slug}`, {}], ['/api/config', {}], ['/apoiar', {}], [`/apoiar?toca=${v.slug}`, {}],
      [`/api/kit/${v.slug}`, { 'x-host-token': tok }], ['/api/venues', {}]]) {
      const r = await t.req(p, { headers: h2 });
      assert.ok(r.status < 400, `${p} ${r.status}`);
      assert.doesNotMatch(r.text, /Padaria Secreta|Joana|Apoiadora|97777|padaria\.example|Quero ajudar/, `${p} expõe apoio`);
    }
  } finally { await s.t.close(); }
});

test('banco antigo: colunas e tabela novas aparecem sem perder grupo', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapa-6b1-'));
  const file = path.join(dir, 'old.sqlite');
  try {
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE modalities (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE groups (id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, type TEXT NOT NULL, modality_id TEXT, country TEXT NOT NULL DEFAULT 'BR',
        uf TEXT, city TEXT, language TEXT NOT NULL DEFAULT 'pt', invite_url TEXT NOT NULL UNIQUE, members_range TEXT, description TEXT,
        status TEXT NOT NULL DEFAULT 'pendente', badge TEXT NOT NULL DEFAULT 'comunidade', venue_id INTEGER, is_demo INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL DEFAULT 'indicacao', sendflow_id TEXT, submitter_name TEXT, submitter_whatsapp TEXT, submitter_consent_at TEXT, admin_declared_at TEXT,
        rules_accepted_at TEXT, created_at TEXT NOT NULL DEFAULT 'x', updated_at TEXT NOT NULL DEFAULT 'x');
      INSERT INTO groups (slug, name, type, invite_url, status, sendflow_id) VALUES ('antigo', 'Grupo Antigo #4', 'regiao', 'https://chat.whatsapp.com/Antigo', 'aprovado', 'sf-old');`);
    old.close();
    const db = openDb(file);
    const cols = db.prepare("SELECT name FROM pragma_table_info('groups')").all().map((c) => c.name);
    for (const c of ['series', 'series_order', 'tags', 'collective_id', 'match_id', 'sf_missing_at', 'sf_suspended', 'sf_synced_at', 'capacity', 'members_count']) assert.ok(cols.includes(c), c);
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'support_leads'").get());
    const g = db.prepare('SELECT * FROM groups').all();
    assert.deepEqual(g.map((x) => [x.slug, x.status, x.sf_suspended, x.series]), [['antigo', 'aprovado', 0, null]]);
    db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
