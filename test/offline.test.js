// Regra do dono (09/12/2026): local cadastrado fica no mapa, mas offline em cada jogo até confirmar que vai passar.
// Aqui a regra roda de verdade (autoConfirmScreenings: false, que é o padrão em produção).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { start, venueBody, fanBody } = require('./_helpers');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', 'web', ...p), 'utf8');

async function setup() {
  const t = await start({ autoConfirmScreenings: false, now: () => Date.parse('2026-12-09T12:00:00Z') });
  try {
    const cookie = await t.login();
    const created = await t.req('/api/venues', { method: 'POST', body: venueBody() });
    assert.equal(created.status, 201, created.text);
    const db = t.app.store.db;
    const v = db.prepare('SELECT id, slug FROM venues WHERE is_demo = 0').get();
    const demo = (like) => db.prepare('SELECT slug FROM venues WHERE is_demo = 1 AND name LIKE ?').get(`%${like}%`).slug;
    return { t, cookie, db, v, demo };
  } catch (e) { await t.close(); throw e; } // sem isso o servidor fica aberto e o teste trava em vez de falhar
}
const inList = async (t, slug, q) => (await t.req('/api/venues' + q)).json.find((x) => x.slug === slug);

test('pendente não aparece; aprovado aparece no mapa, mas offline no jogo: sem presença, sem check-in, fora do /perto e da contagem', async () => {
  const { t, cookie, db, v, demo } = await setup();
  try {
    assert.equal(await inList(t, v.slug, ''), undefined, 'pendente fora do mapa');
    assert.equal((await t.req(`/api/admin/venues/${v.id}`, { method: 'PATCH', cookie, body: { status: 'aprovado' } })).status, 200);

    const general = await inList(t, v.slug, '');
    assert.ok(general, 'aprovado aparece no mapa geral');
    const inMatch = await inList(t, v.slug, '?match=1');
    assert.ok(inMatch, 'continua no mapa do jogo');
    assert.equal(inMatch.open, false, 'mas offline naquele jogo');
    assert.equal(inMatch.confirmed, 0);
    assert.equal((await inList(t, demo('Arquibancada'), '?match=1')).open, true, 'exemplo segue aberto');
    // ordem: quem confirmou primeiro
    const order = (await t.req('/api/venues?match=1')).json.map((x) => x.open);
    assert.deepEqual(order, [...order].sort((a, b) => b - a));

    const rsvp = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody() } });
    assert.equal(rsvp.status, 404);
    assert.match(rsvp.json.error, /ainda não confirmou/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fans').get().n, 0, 'presença recusada não cria cadastro');

    const page = (await t.req(`/api/venues/${v.slug}`)).json;
    assert.equal(page.screenings.length, 0);
    assert.deepEqual(page.unconfirmed.map((m) => m.id), [1, 2, 3]);

    const stats = (await t.req('/api/stats?match=1')).json;
    assert.equal(stats.venues, 5, 'contagem de locais do jogo não inclui quem não confirmou');
    const near = (await t.req('/api/perto?lat=-22.9&lng=-47.06')).json.venues.map((x) => x.slug);
    assert.ok(!near.includes(v.slug), '/perto só lista quem confirmou o próximo jogo');

    const health = Object.fromEntries((await t.req('/api/admin/health', { cookie })).json.items.map((i) => [i.key, i.count]));
    assert.equal(health.venues_unconfirmed, 1);
  } finally { await t.close(); }
});

test('capitão confirma um jogo: abre a presença só naquele jogo; desfazer volta a ficar offline', async () => {
  const { t, cookie, v } = await setup();
  try {
    await t.req(`/api/admin/venues/${v.id}`, { method: 'PATCH', cookie, body: { status: 'aprovado' } });
    const link = await t.req(`/api/admin/venues/${v.id}/host-link`, { method: 'POST', body: {}, cookie });
    const tok = link.json.token || decodeURIComponent(link.json.url.split(/[#=]/).pop());
    const h = (p, o = {}) => t.req(p, { ...o, headers: { 'x-host-token': tok } });
    const view = await h('/api/host');
    assert.equal(view.status, 200, view.text);
    assert.deepEqual(view.json.games.map((g) => g.open), [false, false, false], 'capitão vê os 3 jogos sem confirmar');

    assert.equal((await h('/api/host/games/1', { method: 'PUT', body: { open: true, opens_at: '08:00' } })).status, 200);
    assert.equal((await inList(t, v.slug, '?match=1')).open, true);
    assert.equal((await inList(t, v.slug, '?match=2')).open, false, 'os outros jogos seguem offline');
    const ok = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody() } });
    assert.equal(ok.status, 200, ok.text);
    const no = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 2, age_decl: 'maior', fan_token: ok.json.fan_token } });
    assert.equal(no.status, 404);
    const page = (await t.req(`/api/venues/${v.slug}`)).json;
    assert.deepEqual([page.screenings.map((s) => s.id), page.unconfirmed.map((m) => m.id)], [[1], [2, 3]]);

    assert.equal((await h('/api/host/games/1', { method: 'PUT', body: { open: false } })).status, 200);
    const back = await inList(t, v.slug, '?match=1');
    assert.equal(back.open, false);
    assert.equal(back.confirmed, 0, 'offline não mostra contagem');
    // capitão não liga "passa todos" sozinho
    await h('/api/host/venue', { method: 'PATCH', body: { always_open: true } });
    assert.equal(t.app.store.db.prepare('SELECT always_open FROM venues WHERE id = ?').get(v.id).always_open, 0);
  } finally { await t.close(); }
});

test('admin confirma pelo local: jogo a jogo, e "passa todos" confirma os em aberto e os jogos criados depois', async () => {
  const { t, cookie, db, v } = await setup();
  try {
    await t.req(`/api/admin/venues/${v.id}`, { method: 'PATCH', cookie, body: { status: 'aprovado' } });
    const row = async () => (await t.req('/api/admin/venues', { cookie })).json.find((x) => x.id === v.id);
    assert.deepEqual((await row()).games.map((g) => [g.id, g.open]), [[1, false], [2, false], [3, false]]);

    assert.equal((await t.req(`/api/admin/venues/${v.id}/games/2`, { method: 'PUT', cookie, body: { open: true } })).status, 200);
    assert.deepEqual((await row()).games.map((g) => g.open), [false, true, false]);
    assert.equal((await t.req(`/api/admin/venues/${v.id}/games/2`, { method: 'PUT', body: { open: true } })).status, 401, 'sem login não confirma');
    assert.equal((await t.req(`/api/admin/venues/${v.id}/games/999`, { method: 'PUT', cookie, body: { open: true } })).status, 404);

    assert.equal((await t.req(`/api/admin/venues/${v.id}`, { method: 'PATCH', cookie, body: { always_open: true } })).status, 200);
    assert.deepEqual((await row()).games.map((g) => g.open), [true, true, true]);
    const m = await t.req('/api/admin/matches', { method: 'POST', cookie, body: { modality_id: 'cs2', championship: 'Teste', stage: 'Extra', opponent: 'Vitality', start_utc: '2026-12-20T12:00:00Z' } });
    assert.equal(m.status, 201, m.text);
    assert.equal((await inList(t, v.slug, `?match=${m.json.id}`)).open, true, 'jogo novo já nasce confirmado para quem passa todos');

    // local sem "passa todos": jogo novo nasce offline
    await t.req('/api/venues', { method: 'POST', body: venueBody({ name: 'Bar Dois', host: { name: 'Ana Outrosobrenome', whatsapp: '(21) 96655-4433', consent_data: true } }) });
    const v2 = db.prepare("SELECT id, slug FROM venues WHERE name = 'Bar Dois'").get();
    await t.req(`/api/admin/venues/${v2.id}`, { method: 'PATCH', cookie, body: { status: 'aprovado' } });
    const m2 = await t.req('/api/admin/matches', { method: 'POST', cookie, body: { modality_id: 'cs2', championship: 'Teste', stage: 'Extra 2', opponent: 'NAVI', start_utc: '2026-12-21T12:00:00Z' } });
    assert.equal((await inList(t, v2.slug, `?match=${m2.json.id}`)).open, false);
    assert.equal((await inList(t, v.slug, `?match=${m2.json.id}`)).open, true);
  } finally { await t.close(); }
});

test('banco antigo (sem a coluna): exemplos seguem abertos, presenças existentes ficam, local real aprovado depois nasce offline', async () => {
  const os = require('node:os');
  const { DatabaseSync } = require('node:sqlite');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapa-off-'));
  const file = path.join(dir, 'antigo.sqlite');
  let t = null;
  try {
    // 1) banco criado e populado, depois "envelhecido": remove a coluna nova, como um banco de antes da regra
    t = await start({ dbPath: file, autoConfirmScreenings: true });
    const arena = t.app.store.db.prepare("SELECT slug FROM venues WHERE is_demo = 1 AND name LIKE '%Arena BH%'").get().slug;
    const r = await t.req('/api/rsvp', { method: 'POST', body: { venue: arena, match_id: 1, age_decl: 'maior', fan: fanBody() } });
    assert.equal(r.status, 200, r.text);
    await t.close(); t = null;
    const raw = new DatabaseSync(file);
    raw.exec('ALTER TABLE venues DROP COLUMN always_open');
    assert.ok(!raw.prepare("SELECT name FROM pragma_table_info('venues')").all().some((c) => c.name === 'always_open'));
    raw.close();
    // 2) sobe com o código novo e a regra ligada
    t = await start({ dbPath: file, autoConfirmScreenings: false });
    const db = t.app.store.db;
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM venues WHERE is_demo = 1 AND always_open = 1').get().n, 5);
    const list = (await t.req('/api/venues?match=1')).json;
    assert.equal(list.length, 5);
    assert.ok(list.every((x) => x.open === true), 'exemplos seguem abertos');
    assert.equal(list.find((x) => x.slug === arena).confirmed, 1, 'presença antiga preservada');
    const cookie = await t.login();
    await t.req('/api/venues', { method: 'POST', body: venueBody() });
    const v = db.prepare('SELECT id, slug FROM venues WHERE is_demo = 0').get();
    await t.req(`/api/admin/venues/${v.id}`, { method: 'PATCH', cookie, body: { status: 'aprovado' } });
    assert.equal((await inList(t, v.slug, '?match=1')).open, false);
  } finally { if (t) await t.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('telas: marcador vazado e folha sem botão de presença para local offline; capitão e admin têm a confirmação', () => {
  const map = read('js', 'map.js');
  assert.match(map, /const off = current && v\.open === false;/);
  assert.match(map, /\$\{current && !off \? `<p class="primary-row"/);
  assert.match(map, /Sem confirmação para este jogo/);
  assert.match(read('css', 'app.css'), /\.pin\.off \{/);
  assert.match(read('js', 'toca.js'), /Jogos sem confirmação/);
  assert.match(read('js', 'capitao.js'), /Vamos passar este jogo/);
  const adm = read('js', 'admin.js');
  assert.match(adm, /data-game="\$\{g\.id\}"/);
  assert.match(adm, /\/games\/\$\{c\.dataset\.game\}/);
});
