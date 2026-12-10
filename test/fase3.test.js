'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { start, fanBody } = require('./_helpers');
const { makeToken } = require('../src/checkin');
const { createSendflow } = require('../src/sendflow');

const SECRET = 's3';
const DURING_MATCH_1 = '2026-12-11T12:30:00Z';

async function startAt(iso, opts = {}) {
  const clock = { t: Date.parse(iso) };
  const t = await start({ now: () => clock.t, checkinSecret: SECRET, ...opts });
  const db = t.app.store.db;
  t.clock = clock;
  t.db = db;
  t.cookie = await t.login();
  t.venues = db.prepare('SELECT id, slug, city, uf FROM venues ORDER BY id').all();
  t.sid = (slug, match = 1) => db.prepare('SELECT s.id FROM screenings s JOIN venues v ON v.id = s.venue_id WHERE v.slug = ? AND s.match_id = ?').get(slug, match).id;
  t.admin = (p, method = 'GET', body) => t.req(p, { method, body: method === 'GET' ? undefined : (body ?? {}), cookie: t.cookie });
  return t;
}

// Proíbe rede durante o teste: qualquer fetch para fora do servidor local falha e é contado.
function guardNetwork() {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = (url, ...a) => {
    if (!String(url).startsWith('http://127.0.0.1:')) { calls.push(String(url)); return Promise.reject(new Error('rede proibida em teste')); }
    return real(url, ...a);
  };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

const groupBody = (over = {}) => ({
  name: 'Furiosos de Campinas', type: 'regiao', modality_id: 'cs2', language: 'pt', uf: 'SP', city: 'Campinas', members_range: '50_200',
  invite_url: 'https://chat.whatsapp.com/CampinasCodigo123', description: 'Grupo da torcida de Campinas',
  admin_declared: true, rules_accepted: true, submitter: { name: 'Lucas Indicadorsobrenome', whatsapp: '(19) 99887-7665', consent_data: true }, ...over,
});

test('overlay: só agregados, padrão no próximo jogo, top 5 cidades', async () => {
  const t = await startAt(DURING_MATCH_1);
  try {
    let i = 0;
    for (const v of t.venues) {
      for (let k = 0; k <= t.venues.indexOf(v); k++) {
        await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody({ name: `Pessoa${++i} Sobrenomeoverlay`, whatsapp: `1194444${String(i).padStart(4, '0')}` }) } });
      }
    }
    const tok = makeToken(SECRET, t.sid(t.venues[0].slug), t.clock.t).token;
    await t.req('/api/checkin', { method: 'POST', body: { token: tok, age_decl: 'maior', fan: fanBody({ name: 'Check Sobrenomeoverlay', whatsapp: '11944449999' }) } });

    const r = await t.req('/api/overlay?jogo=1');
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.json).sort(), ['match', 'points', 'top_cities', 'totals']);
    assert.deepEqual(r.json.totals, { confirmed: 15, checkins: 1, venues: 5, cities: 5 });
    assert.equal(r.json.points.length, 5);
    for (const p of r.json.points) assert.deepEqual(Object.keys(p).sort(), ['checkins', 'confirmed', 'lat', 'live', 'lng']);
    assert.equal(r.json.top_cities.length, 5);
    assert.deepEqual(r.json.top_cities.map((c) => c.confirmed), [5, 4, 3, 2, 1]);
    assert.doesNotMatch(r.text, /Pessoa|Check|Sobrenome|Exemplo|\+55|"name"/);

    assert.equal((await t.req('/api/overlay')).json.match.id, 1, 'padrão: próximo jogo');
    assert.equal((await t.req('/api/overlay?jogo=abc')).json.match.id, 1);
    const page = await t.req('/overlay?jogo=1&lado=esq');
    assert.equal(page.status, 200);
    assert.match(page.text, /\/js\/overlay\.js/);
    assert.doesNotMatch(page.text, /leaflet|tile/i, 'overlay sem tiles nem Leaflet');
    const geo = await t.req('/api/geo/br-ufs');
    assert.equal(geo.json.features.length, 27);
  } finally { await t.close(); }
});

test('sinal ao vivo: admin preenche, capitão vê, nenhuma rota pública mostra', async () => {
  const t = await startAt(DURING_MATCH_1);
  try {
    const v = t.venues[0], sid = t.sid(v.slug);
    assert.equal((await t.admin(`/api/admin/screenings/${sid}/signal`, 'PATCH', { signal_type: 'rtmp', signal_url: 'srt://x:1' })).status, 400);
    assert.equal((await t.admin(`/api/admin/screenings/${sid}/signal`, 'PATCH', { signal_url: 'srt://x:1' })).status, 400, 'sem tipo');
    const ok = await t.admin(`/api/admin/screenings/${sid}/signal`, 'PATCH', {
      signal_type: 'srt', signal_url: 'srt://sinal-secreto.example:9000?streamid=abc', signal_password: 'SenhaSinal987',
      signal_tech: 'Tecnico Secretonome', signal_test: 'ok', signal_notes: 'NotaSinalPrivada' });
    assert.equal(ok.status, 200);
    const grid = (await t.admin('/api/admin/signals?match=1')).json;
    assert.equal(grid.rows.find((r) => r.screening_id === sid).signal_password, 'SenhaSinal987');
    assert.ok(!JSON.stringify(t.app.store.auditLog()).includes('SenhaSinal987'), 'senha não vai para o log');

    const link = (await t.admin(`/api/admin/venues/${v.id}/host-link`, 'POST')).json.url;
    const host = (await t.req('/api/host', { headers: { 'x-host-token': new URL(link).hash.slice(3) } })).json;
    assert.deepEqual(host.games[0].signal, { type: 'srt', url: 'srt://sinal-secreto.example:9000?streamid=abc', password: 'SenhaSinal987', test: 'ok' });

    const pub = ['/', '/overlay', '/api/overlay', '/api/overlay?jogo=1', `/api/venues/${v.slug}`, '/api/venues', '/api/venues?match=1', `/toca/${v.slug}`,
      '/api/stats?match=1', '/api/ranking', '/api/matches', '/api/groups', '/api/pins'];
    for (const p of pub) {
      const r = await t.req(p);
      for (const s of ['sinal-secreto', 'SenhaSinal987', 'Secretonome', 'NotaSinalPrivada', 'signal_']) assert.ok(!r.text.includes(s), `${p} expõe ${s}`);
    }
  } finally { await t.close(); }
});

test('SendFlow: mock por padrão; live sem chave falha sem chamar a rede', async () => {
  const saved = { m: process.env.SENDFLOW_MODE, k: process.env.SENDFLOW_API_KEY };
  delete process.env.SENDFLOW_MODE; delete process.env.SENDFLOW_API_KEY;
  const net = guardNetwork();
  try {
    const mock = createSendflow();
    assert.equal(mock.mode, 'mock');
    const g = await mock.createGroupForVenue({ name: 'Bar X' });
    assert.match(g.invite_url, /^https:\/\/chat\.whatsapp\.com\/MOCK/);
    assert.deepEqual(await mock.getGroup(g.id), g);
    assert.equal(await mock.getGroup('nao-existe'), null);

    assert.throws(() => createSendflow({ mode: 'real' }), /SENDFLOW_MODE inválido/);
    const noKey = createSendflow({ mode: 'live' });
    await assert.rejects(noKey.createGroupForVenue({ name: 'Bar X' }), /SENDFLOW_API_KEY/);
    await assert.rejects(noKey.getGroup('1'), /SENDFLOW_API_KEY/);

    const withKey = createSendflow({ mode: 'live', apiKey: 'chave-super-secreta', releaseId: 'rel1' });
    const err = await withKey.createGroupForVenue({ name: 'Bar X', nickname: 'Turma X' }).catch((e) => e);
    assert.equal(err.code, 'SENDFLOW_LIVE_DISABLED');
    assert.equal(err.request.url, 'https://sendapi.sendflow.pro/release-groups');
    assert.deepEqual(err.request.body, { releaseId: 'rel1', name: 'Turma X' });
    assert.ok(!JSON.stringify(err.request).includes('chave-super-secreta'), 'chave não aparece na requisição montada');
    assert.equal(net.calls.length, 0, 'nenhuma chamada de rede');

    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'sendflow.js'), 'utf8');
    assert.doesNotMatch(src, /fetch\(|require\('node:https?'\)|require\('https?'\)/, 'adaptador não tem código de rede');
  } finally {
    net.restore();
    if (saved.m !== undefined) process.env.SENDFLOW_MODE = saved.m;
    if (saved.k !== undefined) process.env.SENDFLOW_API_KEY = saved.k;
  }
});

test('SendFlow: fila uma por vez, intervalo mínimo, releitura e grupo oficial na Toca', async () => {
  const net = guardNetwork();
  const t = await startAt(DURING_MATCH_1, { sendflow: createSendflow({ mode: 'mock' }) });
  try {
    const [a, b] = t.venues;
    const q = t.app.sendflowQueue;
    assert.equal((await t.admin(`/api/admin/venues/${a.id}/sendflow`, 'POST')).status, 202);
    assert.equal((await t.admin(`/api/admin/venues/${a.id}/sendflow`, 'POST')).status, 409, 'uma ação por local na fila');
    assert.equal((await t.admin(`/api/admin/venues/${b.id}/sendflow`, 'POST')).status, 202);
    const pend = await t.req('/api/venues', { method: 'POST', body: require('./_helpers').venueBody() });
    const pendId = t.db.prepare('SELECT id FROM venues WHERE slug = ?').get(pend.json.slug).id;
    assert.equal((await t.admin(`/api/admin/venues/${pendId}/sendflow`, 'POST')).status, 409, 'só local aprovado');

    assert.equal((await q.tick()).status, 'ok');
    const second = await q.tick();
    assert.equal(second.ran, false);
    assert.equal(second.reason, 'intervalo');
    t.clock.t += 61e3;
    assert.equal((await q.tick()).status, 'ok');
    t.clock.t += 61e3;
    assert.equal((await q.tick()).reason, 'vazia');

    const g = t.db.prepare("SELECT * FROM groups WHERE source = 'sendflow' AND venue_id = ?").get(a.id);
    // Modo mock: o convite não existe de verdade, então o grupo nasce pausado, sem selo oficial e fora de toda rota pública.
    assert.equal(g.status, 'pausado');
    assert.equal(g.badge, 'comunidade');
    assert.match(g.name, /^\[SIMULAÇÃO\] /);
    const pub = (await t.req('/api/venues/' + a.slug)).json;
    assert.notEqual(pub.group_link, `/g/${g.slug}`, 'o botão da Toca nunca aponta para um grupo de simulação');
    assert.equal((await t.req('/g/' + g.slug)).status, 404);
    assert.equal((await t.req('/api/groups')).json.some((x) => x.slug === g.slug), false, 'simulação fora da lista pública');
    // Um adaptador live (aqui, um dublê local) gera grupo aprovado e oficial, com o botão na Toca.
    const liveSlug = t.app.store.groups.upsertSendflowGroup(t.db.prepare('SELECT * FROM venues WHERE id = ?').get(b.id), { id: 'real-1', name: 'Grupo Real', invite_url: 'https://chat.whatsapp.com/REALcodigo789' });
    const real = t.db.prepare('SELECT * FROM groups WHERE slug = ?').get(liveSlug);
    assert.equal(real.status, 'aprovado', 'grupo real substitui a simulação da mesma Toca');
    assert.equal(real.badge, 'oficial');
    assert.equal(real.name, 'Grupo Real');
    assert.equal((await t.req('/g/' + liveSlug)).headers.get('location'), 'https://chat.whatsapp.com/REALcodigo789');
    assert.equal((await t.req('/api/venues/' + b.slug)).json.group_link, `/g/${liveSlug}`);
    const jobs = (await t.admin('/api/admin/sendflow')).json;
    assert.equal(jobs.mode, 'mock');
    assert.deepEqual(jobs.jobs.map((j) => j.status), ['ok', 'ok']);
    assert.equal((await t.admin('/api/admin/sendflow', 'PUT', { min_interval_s: 0 })).status, 400);
    assert.equal(net.calls.length, 0);
  } finally { await t.close(); net.restore(); }

  // Live sem chave: a ação termina em erro claro, sem rede.
  const net2 = guardNetwork();
  const t2 = await startAt(DURING_MATCH_1, { sendflow: createSendflow({ mode: 'live', apiKey: '' }) });
  try {
    await t2.admin(`/api/admin/venues/${t2.venues[0].id}/sendflow`, 'POST');
    const r = await t2.app.sendflowQueue.tick();
    assert.equal(r.status, 'erro');
    assert.match(r.error, /SENDFLOW_API_KEY/);
    assert.equal(t2.db.prepare("SELECT COUNT(*) AS n FROM groups WHERE source = 'sendflow'").get().n, 0);
    assert.equal(net2.calls.length, 0);
  } finally { await t2.close(); net2.restore(); }
});

test('grupos: indicação pendente fora da lista, domínios aceitos, convite nunca público', async () => {
  const t = await startAt(DURING_MATCH_1, { groupSubmitLimit: 100 });
  try {
    const list = async (qs = '') => (await t.req('/api/groups' + qs)).json;
    assert.equal((await list()).length, 4, '4 exemplos do seed');

    for (const bad of ['https://wa.me/5511999999999', 'http://chat.whatsapp.com/AbcDef123', 'https://chat.whatsapp.com.evil.com/AbcDef123',
      'https://evil.com/chat.whatsapp.com/AbcDef123', 'https://whatsapp.com/AbcDef123', 'https://user@chat.whatsapp.com/AbcDef123',
      'https://t.me/furia', 'javascript:alert(1)', 'chat.whatsapp.com/AbcDef123']) {
      assert.equal((await t.req('/api/groups', { method: 'POST', body: groupBody({ invite_url: bad }) })).status, 400, bad);
    }
    assert.equal((await t.req('/api/groups', { method: 'POST', body: groupBody({ admin_declared: false }) })).status, 400);
    assert.equal((await t.req('/api/groups', { method: 'POST', body: groupBody({ rules_accepted: undefined }) })).status, 400);
    assert.equal((await t.req('/api/groups', { method: 'POST', body: groupBody({ type: 'toca' }) })).status, 400);

    const r = await t.req('/api/groups', { method: 'POST', body: groupBody({ status: 'aprovado', badge: 'oficial' }) });
    assert.equal(r.status, 201);
    assert.deepEqual(r.json, { ok: true, status: 'pendente' });
    assert.equal((await t.req('/api/groups', { method: 'POST', body: groupBody() })).status, 409, 'link repetido');
    const ch = await t.req('/api/groups', { method: 'POST', body: groupBody({ name: 'Canal Furioso', type: 'torcida', invite_url: 'https://www.whatsapp.com/channel/CanalCodigo999' }) });
    assert.equal(ch.status, 201);

    const g = t.db.prepare("SELECT * FROM groups WHERE name = 'Furiosos de Campinas'").get();
    assert.equal(g.status, 'pendente');
    assert.equal(g.badge, 'comunidade', 'quem indica não escolhe selo');
    assert.ok(g.admin_declared_at && g.rules_accepted_at && g.submitter_consent_at);
    assert.equal(g.submitter_whatsapp, '+5519998877665');
    assert.ok(!(await list()).some((x) => x.slug === g.slug), 'pendente fora da lista');
    assert.equal((await t.req('/g/' + g.slug)).status, 404, 'não aprovado = 404');

    assert.equal((await t.admin('/api/admin/groups/' + g.id, 'PATCH', { status: 'aprovado', venue_id: t.venues[1].slug })).status, 200);
    const pub = await t.req('/api/groups?q=Campinas');
    assert.equal(pub.json.length, 1);
    assert.equal(pub.json[0].link, '/g/' + g.slug);
    assert.equal(pub.json[0].venue_slug, t.venues[1].slug);
    for (const k of ['invite_url', 'submitter_name', 'submitter_whatsapp', 'id']) assert.ok(!(k in pub.json[0]), k);
    assert.ok(!pub.text.includes('CampinasCodigo123') && !pub.text.includes('Indicadorsobrenome'));
    const go = await t.req('/g/' + g.slug);
    assert.equal(go.status, 302);
    assert.equal(go.headers.get('location'), 'https://chat.whatsapp.com/CampinasCodigo123');
    assert.equal(go.text, '');

    assert.deepEqual((await list('?tipo=idioma')).map((x) => x.language), ['en']);
    assert.ok((await list('?uf=SP')).every((x) => x.uf === 'SP'));
    assert.equal((await t.req('/api/venues/' + t.venues[1].slug)).json.group_link, '/g/' + g.slug, 'Toca usa /g/:slug');
    const demoSp = t.venues.find((v) => v.uf === 'SP');
    assert.match((await t.req('/api/venues/' + demoSp.slug)).json.group_link, /^\/g\/grupo-da-pantera-paulista/);

    await t.admin('/api/admin/groups/' + g.id, 'PATCH', { status: 'pausado' });
    assert.equal((await t.req('/g/' + g.slug)).status, 404, 'pausado = 404');

    // Importação e exportação CSV (admin).
    const csv = 'name;type;language;uf;city;invite_url;status;badge\n' +
      'Furiosos do Sul;regiao;pt;RS;Porto Alegre;https://chat.whatsapp.com/SulCodigo111;aprovado;comunidade\n' +
      '"Fans; Europe";idioma;en;;;https://whatsapp.com/channel/EuroCanal222;pendente;comunidade\n' +
      'Golpe;regiao;pt;SP;;https://bit.ly/golpe;aprovado;oficial\n';
    const imp = (await t.admin('/api/admin/groups/import', 'POST', { csv })).json;
    assert.equal(imp.created, 2);
    assert.deepEqual(imp.errors.map((e) => e.line), [4]);
    assert.ok((await list()).some((x) => x.name === 'Furiosos do Sul'));
    const exp = await t.admin('/api/admin/export/groups.csv');
    assert.match(exp.text, /SulCodigo111/);
    assert.match(exp.text, /Fans; Europe/);

    // Botão de exemplos apaga os grupos de exemplo também.
    const del = (await t.admin('/api/admin/demo', 'DELETE')).json;
    assert.equal(del.groups_removed, 4);
    assert.ok(!(await list()).some((x) => x.name.startsWith('[EXEMPLO]')));
  } finally { await t.close(); }
});

test('/g/:slug tem limite por IP', async () => {
  const t = await startAt(DURING_MATCH_1, { groupRedirectLimit: 3 });
  try {
    const slug = (await t.req('/api/groups')).json[0].slug;
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await t.req('/g/' + slug)).status);
    assert.deepEqual(codes, [302, 302, 302, 429]);
  } finally { await t.close(); }
});

test('tela inicial mostra o nome do produto em texto, com um logo só', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'web', 'index.html'), 'utf8');
  assert.match(html, /data-t="produto"[^>]*><\/span><\/a>/);
  assert.equal((html.match(/<img /g) || []).length, 1);
  // Lote 5A: barra de navegação montada pelo common.js em todas as páginas públicas. Lote 6A (decisão do dono): o 2º item passa a ser
  // {coletivos}; Grupos de WhatsApp continua a um toque, pelo link fixo no fim de /torcidas.
  // 10/12/2026 (pedido do dono): "Início" antes do Mapa; o resto da ordem segue igual.
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'web', 'js', 'common.js'), 'utf8'), /const NAV = \[\['\/inicio', 'home', 'Início'\], \['\/mapa', 'map', 'Mapa'\], \['\/comunidades', 'group', null, 'coletivos'\],/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'web', 'js', 'torcidas.js'), 'utf8'), /href="\/grupos"/);
});
