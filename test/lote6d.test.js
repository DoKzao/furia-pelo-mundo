'use strict';
// Lote 6D: siglas dos jogos (chips que quebram linha), comunidade de WhatsApp × grupo, "Torcidas" → "Comunidades" (com 301),
// Toca Online/Offline, página de entrada em "/" (mapa em /mapa), mídia do admin com autorização, "Divulgar meu grupo" e "Criar/Trazer".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { start, venueBody } = require('./_helpers');
const WEB = path.join(__dirname, '..', 'web');
const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const T0 = Date.parse('2027-06-01T12:00:00Z'); // depois dos jogos do seed: só os jogos criados aqui contam para o "Online"
const day = 86400e3;

// 09/12/2026: o config real passou a ter a mídia do acervo; este arquivo testa a página SEM mídia, então usa um config vazio próprio
// (mesmos rodapé e textos do real, sem vídeo nem fotos). A mídia do config é testada em test/landing-midia.test.js.
const EMPTY_LANDING = path.join(require('node:os').tmpdir(), `landing-vazio-${process.pid}.json`);
require('node:fs').writeFileSync(EMPTY_LANDING, JSON.stringify({ ...JSON.parse(require('node:fs').readFileSync(path.join(__dirname, '..', 'config', 'landing.json'), 'utf8')), video_topo: null, fotos: [] }));

async function setup(opts = {}) {
  const t = await start({ now: () => T0, autoConfirmScreenings: false, rsvpLimit: 1000, torcidaSubmitLimit: 1000, groupSubmitLimit: 1000, landingConfig: EMPTY_LANDING, ...opts });
  const cookie = await t.login();
  const db = t.app.store.db;
  const admin = (p, method = 'GET', body) => t.req(p, { method, cookie, body: method === 'GET' ? undefined : body ?? {} });
  async function venue(name, over = {}) {
    const r = await t.req('/api/venues', { method: 'POST', body: venueBody({ name, ...over }) });
    assert.equal(r.status, 201, r.text);
    const id = db.prepare('SELECT id FROM venues WHERE slug = ?').get(r.json.slug).id;
    assert.equal((await admin('/api/admin/venues/' + id, 'PATCH', { status: 'aprovado' })).status, 200);
    return { id, slug: r.json.slug };
  }
  const match = async (opponent, offsetDays) => {
    const r = await admin('/api/admin/matches', 'POST', { modality_id: 'cs2', championship: 'Teste 6D', stage: 'Grupo', opponent, start_utc: new Date(T0 + offsetDays * day).toISOString() });
    assert.equal(r.status, 201, r.text);
    return r.json.id;
  };
  return { t, cookie, db, admin, venue, match };
}
async function loadFront(base, pathname = '/grupos') {
  const store = {};
  const ctx = {
    URLSearchParams, URL, console, setTimeout, clearTimeout, navigator: {}, history: { replaceState() {} },
    location: { search: '', pathname, hash: '', href: base + pathname },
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
// Regra CSS de um seletor exato em app.css (a última declaração vence, como no navegador).
const cssRule = (css, sel) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) => m[1].split(',').map((x) => x.trim()).includes(sel)).map((m) => m[2]).join(';');

// ---------- A. siglas ----------
test('siglas: short_name na API e editável pelo admin; chip = sigla + contagem com o nome longo no title; fileira quebra linha e cabe em 2 linhas a 360 px', async () => {
  const { t, db, admin } = await setup();
  try {
    const mods = (await t.req('/api/modalities')).json;
    const short = Object.fromEntries(mods.map((m) => [m.id, m.short_name]));
    assert.deepEqual(short, { cs2: 'CS2', valorant: 'VAL', lol: 'LoL', r6: 'R6', 'rocket-league': 'RL', pubg: 'PUBG', 'pubg-mobile': 'PUBG M', fortnite: 'FN', crossfire: 'CF', 'kings-league': 'KL', futebol: 'FUT' });
    assert.equal((await admin('/api/admin/modalities/lol', 'PATCH', { short_name: '' })).status, 400);
    assert.equal((await admin('/api/admin/modalities/lol', 'PATCH', { short_name: 'LOL' })).status, 200);
    assert.equal((await t.req('/api/modalities')).json.find((m) => m.id === 'lol').short_name, 'LOL');
    assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'modality.short_name' AND target = 'lol'").get(), 'vai para o log');
    await admin('/api/admin/modalities/lol', 'PATCH', { short_name: 'LoL' });

    const M = await loadFront(t.base);
    const es = (await t.req('/api/modalities?frente=esports')).json;
    const html = M.modChips(es, (id) => (id === 'cs2' ? 12 : 0), 'cs2');
    const chips = [...html.matchAll(/<button[^>]*title="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => ({ title: m[1], text: m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() }));
    assert.equal(chips.length, es.length);
    const lol = chips.find((c) => c.title === 'League of Legends');
    assert.equal(lol.text, 'LoL 0', 'sigla + contagem, sem o nome longo');
    assert.match(html, /aria-label="League of Legends: 0"/);
    assert.match(html, /data-jogo="cs2" aria-pressed="true"/);
    assert.ok(chips.every((c) => !c.text.includes(c.title) || c.title === c.text.split(' ')[0]), 'nome longo só no title');

    // A fileira quebra linha (sem rolagem lateral) e, a 360 px (328 px úteis), cabe em no máximo 2 linhas.
    const css = read('css', 'app.css');
    const row = cssRule(css, '.chip-row');
    assert.match(row, /flex-wrap:\s*wrap/);
    assert.doesNotMatch(row, /overflow-x:\s*auto|nowrap/);
    const chip = cssRule(css, '.chip-row .chip[data-jogo]');
    const pad = Number(/padding:\s*0\s+(\d+)px/.exec(chip)[1]), gap = Number(/gap:\s*(\d+)px/.exec(row)[1]), inner = Number(/gap:\s*(\d+)px/.exec(chip)[1]);
    assert.match(chip, /font-size:\s*\.8125rem/);
    // Largura de cada chip: 8,6 px por caractere a 13 px (medido no Chrome a 360 px: "CS2 0" = 56 px, "PUBG M 0" = 81 px), padding e a borda de 3 px.
    const widths = chips.map((c) => { const [s, n] = [c.text.split(' ').slice(0, -1).join(' '), c.text.split(' ').at(-1)];
      return Math.max(44, Math.ceil((s.length + n.length) * 8.6 + inner + 2 * pad + 3)); });
    let lines = 1, x = 0;
    for (const w of widths) { if (x && x + gap + w > 328) { lines++; x = w; } else x += (x ? gap : 0) + w; }
    assert.ok(widths.every((w) => w <= 328), 'nenhum chip mais largo que a tela');
    assert.ok(lines <= 2, `chips em ${lines} linhas a 360 px`);
    for (const f of ['grupos.js', 'torcidas.js', 'eventos.js', 'caravanas.js']) assert.match(read('js', f), /class="chip-row" id="games"/, f);
    assert.match(read('index.html'), /class="chip-row" id="f-mod-chips"/, 'mapa: filtro de jogos em chips');
    // Cadastros e /eu: caixa de jogo com a sigla e o nome longo no title e no aria-label.
    const gf = M.gamesField(es);
    assert.match(gf, /title="League of Legends"[^>]*>[\s\S]*?aria-label="League of Legends"[^>]*><span>LoL<\/span>/);
  } finally { await t.close(); }
});

// ---------- B. comunidade de WhatsApp × grupo ----------
test('comunidade de WhatsApp: selo e botão próprios, grupos de dentro ocultos até o admin marcar, nunca em série; grupo solo "Entrar no grupo"; sigla no cartão', async () => {
  const { t, db, admin } = await setup();
  try {
    const ins = (name, over) => t.app.store.groups.insert({ name, type: 'regiao', uf: 'SP', status: 'aprovado', invite_url: 'https://chat.whatsapp.com/' + name.replace(/\W/g, '') + 'X1', ...over });
    const c1 = ins('Comunidade Zona #1', { type: 'comunidade', sub_groups: JSON.stringify([{ nome: 'Zona Norte', pessoas: 10 }]) });
    ins('Comunidade Zona #2', { type: 'comunidade' });
    ins('Grupo Solo Seis D', { modality_id: 'lol' });
    ins('Grupo Sem Jogo', {});
    const list = (await t.req('/api/groups?uf=SP')).json.filter((g) => !g.is_demo);
    const coms = list.filter((g) => g.type === 'comunidade');
    assert.equal(coms.length, 2, 'comunidade não vira série');
    assert.ok(coms.every((g) => g.kind === 'grupo'));
    assert.equal(db.prepare('SELECT series FROM groups WHERE id = ?').get(c1.id).series, null);
    assert.deepEqual(coms.find((g) => g.name === 'Comunidade Zona #1').sub_groups, [], 'grupos de dentro ocultos por padrão');
    assert.equal((await admin('/api/admin/groups/' + c1.id, 'PATCH', { show_sub_groups: true })).status, 200);
    assert.deepEqual((await t.req('/api/groups?uf=SP')).json.find((g) => g.slug === c1.slug).sub_groups.map((x) => x.nome), ['Zona Norte']);
    await admin('/api/admin/groups/' + c1.id, 'PATCH', { show_sub_groups: false });

    const M = await loadFront(t.base);
    const now = (await t.req('/api/groups?uf=SP')).json.filter((g) => !g.is_demo);
    const com = now.find((g) => g.slug === c1.slug), solo = now.find((g) => g.name === 'Grupo Solo Seis D'), semJogo = now.find((g) => g.name === 'Grupo Sem Jogo');
    for (const html of [M.groupCard(com), M.groupTile(com)]) {
      assert.match(html, /class="tag community"[^>]*>[\s\S]*?Comunidade de WhatsApp<\/span>/);
      assert.match(html, /Entrar na comunidade/);
      assert.doesNotMatch(html, /Ver os grupos da comunidade|grupos dentro|Entrar no grupo/);
    }
    for (const html of [M.groupCard(solo), M.groupTile(solo)]) {
      assert.match(html, /<span class="tag">Grupo<\/span>/);
      assert.match(html, /Entrar no grupo/);
      assert.doesNotMatch(html, /Comunidade de WhatsApp|Entrar na comunidade/);
    }
    assert.match(M.groupCard(solo), /<span class="tag game-tag" title="League of Legends"[^>]*>LoL<\/span>/);
    assert.doesNotMatch(M.groupCard(solo), />League of Legends</, 'nome longo só no title');
    // Lote 6E (pedido do dono): "Vários" passou a ser "Variado".
    assert.match(M.groupCard(semJogo), /<span class="tag game-tag">Variado<\/span>/);
    assert.match(M.groupTile(semJogo), /<span title="">Variado<\/span>/);
  } finally { await t.close(); }
});

// ---------- C. Comunidades ----------
test('termos: "Comunidade(s)" nas telas e na barra; "Torcida Organizada" intacto; rotas antigas 301 para as novas (com os parâmetros)', async () => {
  const { t, admin } = await setup();
  try {
    const cfg = (await t.req('/api/config')).json;
    assert.equal(cfg.termos.coletivo, 'Comunidade');
    assert.equal(cfg.termos.coletivos, 'Comunidades');
    for (const [k, v] of Object.entries({ organizada: 'Torcida Organizada', braco: 'Sede', lider: 'Capitão', comandante: 'Comandante', toca_oficial: 'Toca oficial' })) assert.equal(cfg.termos[k], v, k);
    assert.equal(cfg.frentes.esports.unidade, 'Toca da Pantera');
    const nav = /const NAV = (\[.*\]);/.exec(read('js', 'common.js'))[1];
    assert.deepEqual([...nav.matchAll(/\['(\/[a-z]*)', '[a-z]+', (?:'([^']+)'|null, '([a-z]+)')\]/g)].map((m) => m[2] || `{${m[3]}}`),
      ['Início', 'Mapa', '{coletivos}', 'Grupos', '{forum}', 'Ranking', 'Eu'], 'Início · Mapa · Comunidades · Grupos · Fórum · Ranking · Eu (Início: pedido do dono em 10/12/2026)');
    const c = await admin('/api/admin/torcidas', 'POST', { name: 'Turma Seis D', city: 'Campinas', uf: 'SP', captain: { name: 'Gil X', whatsapp: '(11) 97111-0601' } });
    assert.equal(c.status, 201, c.text);
    await admin('/api/admin/torcidas/' + c.json.id, 'PATCH', { status: 'aprovado' });
    for (const [from, to] of [['/torcidas', '/comunidades'], ['/torcidas?jogo=cs2', '/comunidades?jogo=cs2'], ['/torcidas/jornada', '/comunidades/jornada'],
      ['/torcidas/criar', '/comunidades/criar'], [`/torcida/${c.json.slug}`, `/comunidade/${c.json.slug}`], ['/?toca=bar-x&jogo=2', '/mapa?toca=bar-x&jogo=2']]) {
      const r = await t.req(from);
      assert.equal(r.status, 301, from); assert.equal(r.headers.get('location'), to, from);
    }
    for (const p of ['/comunidades', '/comunidades/criar', '/comunidades/trazer', '/comunidades/jornada', `/comunidade/${c.json.slug}`, '/grupos/cadastrar', '/mapa', '/', '/inicio']) {
      assert.equal((await t.req(p)).status, 200, p);
    }
    assert.equal((await t.req('/comunidade/nao-existe')).status, 404);
    assert.equal((await t.req('/torcida/nao-existe')).status, 404, 'rota antiga de algo que não existe: 404, sem redirecionar');
    // Duas entradas claras em /comunidades e na página de entrada.
    for (const f of ['torcidas.js', 'landing.js']) {
      assert.match(read('js', f), /href="\/comunidades\/criar"[^>]*>[^<]*(?:<svg[\s\S]*?<\/svg>|\$\{[^}]+\})?\s*Criar minha comunidade/, f);
      assert.match(read('js', f), /href="\/comunidades\/trazer"[^>]*>[^<]*(?:\$\{[^}]+\})?\s*Trazer minha comunidade/, f);
    }
    // Telas: a palavra vem do termo (nada de "Torcidas" fixo em /comunidades).
    const M = await loadFront(t.base, '/comunidades');
    assert.equal(M.t('coletivos'), 'Comunidades');
    assert.equal(M.fill('Ver as {coletivos}'), 'Ver as Comunidades');
    assert.doesNotMatch(read('js', 'torcidas.js').replace(/^\s*\/\/.*$/gm, ''), /Torcidas|Cadastrar meu grupo/);
  } finally { await t.close(); }
});

test('criar/trazer: pedido de Sede no cadastro fica pendente (aceite da TO + admin + faixa mínima); trazer guarda pessoas e Discord; painel pede antecipado', async () => {
  const { t, db, admin } = await setup();
  try {
    const mae = await admin('/api/admin/torcidas', 'POST', { name: 'Organizada Mae Seis', city: 'Campinas', uf: 'SP', organizada: true, captain: { name: 'Mae Cap', whatsapp: '(11) 97111-0602' } });
    assert.equal(mae.status, 201, mae.text);
    await admin('/api/admin/torcidas/' + mae.json.id, 'PATCH', { status: 'aprovado', organizada: true });
    const comum = await admin('/api/admin/torcidas', 'POST', { name: 'Comum Seis', city: 'Campinas', uf: 'SP', captain: { name: 'Com Cap', whatsapp: '(11) 97111-0603' } });
    await admin('/api/admin/torcidas/' + comum.json.id, 'PATCH', { status: 'aprovado' });
    const body = (over = {}) => ({ name: 'Bonde Trazido', scope: 'estadual', uf: 'SP', games: ['cs2'], captain: { name: 'Rui Cap', whatsapp: '(11) 97111-0604', consent_data: true }, ...over });
    assert.equal((await t.req('/api/torcidas', { method: 'POST', body: body({ organizada_mae: comum.json.slug }) })).status, 400, 'só Torcida Organizada aprovada');
    assert.equal((await t.req('/api/torcidas', { method: 'POST', body: body({ discord_url: 'http://discord.gg/x' }) })).status, 400);
    const r = await t.req('/api/torcidas', { method: 'POST', body: body({ organizada_mae: mae.json.slug, origem: 'trazer', declared_members: 120, discord_url: 'https://discord.gg/bonde6d' }) });
    assert.equal(r.status, 201, r.text);
    assert.deepEqual(r.json.braco, { status: 'pendente', name: 'Organizada Mae Seis' });
    const row = db.prepare('SELECT id, declared_members, discord_url, parent_id, status FROM collectives WHERE slug = ?').get(r.json.slug);
    assert.deepEqual({ ...row, id: 0 }, { id: 0, declared_members: 120, discord_url: 'https://discord.gg/bonde6d', parent_id: null, status: 'pendente' });
    const req = db.prepare("SELECT * FROM collective_requests WHERE kind = 'braco' AND collective_id = ?").get(row.id);
    assert.equal(req.status, 'pendente');
    // Admin não aprova o vínculo antes: falta o aceite da TO, a comunidade aprovada e a faixa mínima de membros.
    assert.equal((await admin(`/api/admin/torcidas/solicitacoes/${req.id}`, 'PATCH', { status: 'aprovado' })).status, 409);
    db.prepare('UPDATE collective_requests SET payload = json_set(payload, \'$.parent_accepted_at\', ?) WHERE id = ?').run(new Date(T0).toISOString(), req.id);
    assert.equal((await admin(`/api/admin/torcidas/solicitacoes/${req.id}`, 'PATCH', { status: 'aprovado' })).status, 409, 'comunidade ainda pendente');
    await admin('/api/admin/torcidas/' + row.id, 'PATCH', { status: 'aprovado' });
    const miss = await admin(`/api/admin/torcidas/solicitacoes/${req.id}`, 'PATCH', { status: 'aprovado' });
    assert.equal(miss.status, 409); assert.match(miss.json.error, /^Faltam \d+ membros/, 'os membros mínimos continuam valendo para a Sede ativa');
    assert.equal(db.prepare('SELECT parent_id FROM collectives WHERE id = ?').get(row.id).parent_id, null);
    // Painel: com o pedido aberto, mostra a situação; sem pedido, dá para pedir antecipado (abaixo da faixa) e o normal segue 403.
    const link = await admin(`/api/admin/torcidas/capitaes/${db.prepare('SELECT id FROM captains WHERE collective_id = ?').get(comum.json.id).id}/link`, 'POST');
    const h = { 'x-host-token': new URL(link.json.url).hash.slice(3) };
    assert.equal((await t.req('/api/host/torcida/braco', { method: 'POST', headers: h, body: { mae: mae.json.slug } })).status, 403);
    assert.equal((await t.req('/api/host/torcida/braco', { method: 'POST', headers: h, body: { mae: mae.json.slug, antecipado: true } })).status, 201);
    assert.equal((await t.req('/api/host', { headers: h })).json.torcida.braco.request.parent, 'Organizada Mae Seis');
    assert.match(read('js', 'capitao.js'), /antecipado: true/);
    assert.match(read('js', 'grupo-cadastrar.js'), /organizada_mae: toOn\(\) \? mae : undefined/);
  } finally { await t.close(); }
});

test('divulgar meu grupo: cria só o grupo pendente (sem comunidade e sem Capitão), respeita "público: não"; final convida a virar comunidade', async () => {
  const { t, db } = await setup();
  try {
    const before = db.prepare('SELECT (SELECT COUNT(*) FROM collectives) AS c, (SELECT COUNT(*) FROM captains) AS k').get();
    const r = await t.req('/api/groups', { method: 'POST', body: { name: 'Galera Seis D', invite_url: 'https://chat.whatsapp.com/Divulga6D', modality_id: 'valorant', type: 'regiao', uf: 'SP',
      language: 'pt', listed: false, admin_declared: true, rules_accepted: true, submitter: { name: 'Lia Seis', whatsapp: '(11) 97111-0605', consent_data: true } } });
    assert.equal(r.status, 201, r.text);
    const g = db.prepare("SELECT status, collective_id, listed, modality_id FROM groups WHERE invite_url = 'https://chat.whatsapp.com/Divulga6D'").get();
    assert.deepEqual({ ...g }, { status: 'pendente', collective_id: null, listed: 0, modality_id: 'valorant' });
    assert.deepEqual({ ...db.prepare('SELECT (SELECT COUNT(*) FROM collectives) AS c, (SELECT COUNT(*) FROM captains) AS k').get() }, { ...before });
    const js = read('js', 'grupo-divulgar.js');
    assert.match(js, /M\.api\('\/api\/groups', \{ method: 'POST'/);
    assert.doesNotMatch(js, /\/api\/torcidas/);
    assert.match(js, /Quer transformar em comunidade\?/);
    assert.match(read('grupo-divulgar.html'), /\/js\/grupo-divulgar\.js/);
  } finally { await t.close(); }
});

// ---------- D. Online / Offline ----------
test('online/offline: jogo confirmado em até online_dias = Online (com o próximo jogo); sem = Offline; API do mapa, da Toca, perto e painel', async () => {
  const { t, db, admin, venue, match } = await setup();
  try {
    const near = await match('Spirit', 3), far = await match('NAVI', 20);
    const v = await venue('Bar Online Seis', { lat: -22.9, lng: -47.06 });
    const off = await venue('Bar Offline Seis', { lat: -22.91, lng: -47.07 });
    const get = async (slug) => (await t.req('/api/venues?frente=esports')).json.find((x) => x.slug === slug);
    assert.deepEqual([(await get(v.slug)).online, (await get(v.slug)).next], [false, null], 'aprovado sem jogo confirmado = Offline');
    await admin(`/api/admin/venues/${v.id}/games/${far}`, 'PUT', { open: true });
    assert.equal((await get(v.slug)).online, false, 'jogo confirmado depois de 14 dias não conta');
    await admin(`/api/admin/venues/${v.id}/games/${near}`, 'PUT', { open: true });
    const on = await get(v.slug);
    assert.equal(on.online, true);
    assert.deepEqual({ id: on.next.id, opponent: on.next.opponent, modality_short: on.next.modality_short }, { id: near, opponent: 'Spirit', modality_short: 'CS2' });
    assert.equal((await get(off.slug)).online, false);
    // Com jogo escolhido no mapa, continua expondo online/next.
    const withMatch = (await t.req(`/api/venues?match=${far}`)).json.find((x) => x.slug === v.slug);
    assert.deepEqual([withMatch.open, withMatch.online, withMatch.next.id], [true, true, near]);
    const page = (await t.req(`/api/venues/${v.slug}?frente=esports`)).json;
    assert.deepEqual([page.online, page.next.opponent], [true, 'Spirit']);
    assert.equal((await t.req(`/api/venues/${off.slug}`)).json.online, false);
    // online_dias (config na aba Pontos) muda a janela.
    await admin(`/api/admin/venues/${v.id}/games/${near}`, 'PUT', { open: false });
    assert.equal((await get(v.slug)).online, false);
    assert.equal((await admin('/api/admin/points-config', 'PUT', { online_dias: 30 })).status, 200);
    assert.equal((await admin('/api/admin/points-config')).json.online_dias, 30);
    assert.deepEqual([(await get(v.slug)).online, (await get(v.slug)).next.id], [true, far]);
    assert.equal((await admin('/api/admin/points-config', 'PUT', { online_dias: 0 })).status, 400);
    await admin('/api/admin/points-config', 'PUT', { online_dias: 14 });
    await admin(`/api/admin/venues/${v.id}/games/${near}`, 'PUT', { open: true });
    // Perto de mim (/perto): só quem abre no próximo jogo, e cada um diz se está Online.
    const perto = (await t.req('/api/perto?frente=esports&lat=-22.91&lng=-47.07')).json.venues.filter((x) => [v.slug, off.slug].includes(x.slug));
    assert.deepEqual(perto.map((x) => [x.slug, x.online]), [[v.slug, true]]);
    // /eu "Perto de você": Online primeiro, mesmo quando o Offline é da cidade da pessoa (a ordem antiga punha a cidade antes).
    await admin(`/api/admin/venues/${off.id}/games/${far}`, 'PUT', { open: true });
    db.prepare("UPDATE venues SET city = 'Santos' WHERE id = ?").run(v.id);
    const fan = await t.req('/api/fans', { method: 'POST', body: { name: 'Teo Perto', whatsapp: '(11) 97111-0608', city: 'Campinas', uf: 'SP', age_decl: 'maior', email: 'torcida@teste.com.br', consent_data: true } });
    const parties = (await t.req('/api/me?frente=esports', { headers: { 'x-fan-token': fan.json.fan_token } })).json.perto.parties.filter((x) => [v.slug, off.slug].includes(x.slug));
    // Uma linha por jogo confirmado: o jogo Online (próximos dias) primeiro; depois a ordem de antes (cidade da pessoa, data).
    assert.deepEqual(parties.map((x) => [x.slug, x.match_id, x.online, x.same_city]), [[v.slug, near, true, false], [off.slug, far, false, true], [v.slug, far, false, false]]);
    db.prepare("UPDATE venues SET city = 'Campinas' WHERE id = ?").run(v.id);
    // Painel do Capitão: aviso de Offline com o botão de confirmar.
    const link = await admin(`/api/admin/venues/${off.id}/host-link`, 'POST');
    const host = (await t.req('/api/host', { headers: { 'x-host-token': new URL(link.json.url).hash.slice(3) } })).json;
    assert.deepEqual([host.online.on, host.online.days], [false, 14]);
    const cap = read('js', 'capitao.js');
    assert.match(cap, /M\.tx\('offline_host'\)/);
    assert.match(cap, /id="confirm-next"/);
    assert.match((await t.req('/api/config')).json.textos.offline_host, /^Sua \{unidade\} está Offline: confirme os próximos jogos para aparecer Online\.$/);
    // Mapa: pino com estado, legenda e o chip "Só Online" (ligado quando há ao menos 1 Online).
    const map = read('js', 'map.js');
    assert.match(map, /v\.online \? ' online' : ' offline'/);
    assert.match(map, /if \(onlyOnline === null\) \{ onlyOnline = venues\.some\(\(v\) => v\.online\);/);
    assert.match(map, /const shown = onlyOnline \? venues\.filter\(\(v\) => v\.online\) : venues;/);
    assert.match(read('index.html'), /id="only-online" type="button" aria-pressed="false">Só Online<\/button>/);
    const css = read('css', 'app.css');
    assert.match(css, /\.pin\.online::before \{[^}]*background: var\(--online\)/);
    assert.match(css, /\.pin\.offline \{/);
    // Folha e página: "Online · próximo: ..." ou "Offline · ainda não confirmou os próximos jogos" (ponto + palavra, não só cor).
    const M = await loadFront(t.base, '/mapa');
    assert.match(M.onlineLine(on), /<span class="tag online"><span class="dot" aria-hidden="true"><\/span>Online<\/span> <span>próximo: <b>FURIA x Spirit<\/b>, \w{3} \d\d:\d\d<\/span>/);
    assert.match(M.onlineLine({ online: false }), /Offline<\/span> <span>ainda não confirmou os próximos jogos<\/span>/);
    for (const f of ['map.js', 'toca.js', 'perto.js', 'cidade.js']) assert.match(read('js', f), /M\.onlineLine\(v\)/, f);
    assert.match(read('js', 'eu.js'), /M\.onlineTag\(x\)/);
  } finally { await t.close(); }
});

// ---------- E1. página de entrada ----------
test('entrada: "/" serve a página de entrada; mapa em /mapa; números só do banco (sem exemplos); sem mídia a página não quebra', async () => {
  const { t, db, admin, venue, match } = await setup();
  try {
    const home = await t.req('/');
    assert.equal(home.status, 200);
    assert.match(home.text, /\/js\/landing\.js/);
    assert.doesNotMatch(home.text, /\/js\/map\.js/);
    assert.match((await t.req('/mapa')).text, /\/js\/map\.js/);
    assert.match((await t.req('/inicio')).text, /\/js\/landing\.js/);
    const r = await t.req('/?toca=bar-x');
    assert.equal(r.status, 301); assert.equal(r.headers.get('location'), '/mapa?toca=bar-x');
    const js = read('js', 'landing.js');
    assert.match(js, /if \(location\.hash\) return location\.replace\('\/mapa' \+ location\.hash\);/, 'hash antigo vai para o mapa');
    assert.match(js, /if \(M\.fan\.get\(\) \|\| localStorage\.getItem\(SEEN\)\) return location\.replace\('\/mapa'\);/, 'quem já tem cadastro ou já passou vai direto ao mapa');
    assert.match(js, /location\.pathname === '\/'/, '/inicio ("Como funciona") sempre mostra');
    assert.match(js, /\.filter\(\(\[n\]\) => n > 0\)/, 'número 0 some');
    assert.match(read('index.html'), /href="\/inicio" id="l-inicio"/, 'link "Como funciona" no mapa');

    // Banco só com exemplos: tudo zero (exemplos não contam).
    let d = (await t.req('/api/landing?frente=esports')).json;
    assert.deepEqual(d.numbers, { tocas_online: 0, comunidades: 0, pessoas_grupos: 0, cidades: 0 });
    assert.deepEqual(d.media, { video: null, fotos: [] });
    assert.deepEqual(d.mural, []);
    assert.equal(d.rodape.comunidade, 'https://comunidade.furia.gg');
    // Com dados reais.
    const m1 = await match('Spirit', 2);
    const v = await venue('Bar Entrada Seis', { city: 'Recife', uf: 'PE' });
    await admin(`/api/admin/venues/${v.id}/games/${m1}`, 'PUT', { open: true });
    await venue('Bar Entrada Offline', { city: 'Campinas', uf: 'SP' });
    const g = t.app.store.groups.insert({ name: 'Grupo Entrada', type: 'regiao', uf: 'SP', city: 'Campinas', status: 'aprovado', invite_url: 'https://chat.whatsapp.com/Entrada6D', members_count: 321 });
    t.app.store.groups.insert({ name: 'Grupo Oculto', type: 'regiao', uf: 'SP', status: 'aprovado', listed: 0, invite_url: 'https://chat.whatsapp.com/Oculto6D', members_count: 1000 });
    const c = await admin('/api/admin/torcidas', 'POST', { name: 'Turma Entrada', city: 'Natal', uf: 'RN', captain: { name: 'Gil X', whatsapp: '(11) 97111-0606' } });
    await admin('/api/admin/torcidas/' + c.json.id, 'PATCH', { status: 'aprovado' });
    d = (await t.req('/api/landing?frente=esports')).json;
    assert.deepEqual(d.numbers, { tocas_online: 1, comunidades: 1, pessoas_grupos: 321, cidades: 3 }, 'Recife, Campinas e Natal');
    assert.equal(d.next.id, m1);
    assert.ok(g.id);
    // Mural: só foto aprovada, sem quem enviou.
    const fan = db.prepare("INSERT INTO fans (name, whatsapp, invite_code, token_hash, consent_data_at) VALUES ('Nina Sobrenomemural', '+5511971110607', 'INV6D', 'hash6d', '2027-01-01') RETURNING id").get().id;
    db.prepare("INSERT INTO photos (venue_id, match_id, fan_id, file, status, consent_at, created_at) VALUES (?, ?, ?, 'aprovada6d.jpg', 'aprovada', 'x', '2027-06-01'), (?, ?, ?, 'pendente6d.jpg', 'pendente', 'x', '2027-06-01')")
      .run(v.id, m1, fan, v.id, m1, fan);
    const raw = (await t.req('/api/landing')).text;
    assert.deepEqual(JSON.parse(raw).mural, [{ url: '/foto/aprovada6d.jpg', venue: 'Bar Entrada Seis', slug: v.slug }]);
    assert.doesNotMatch(raw, /pendente6d|Nina|Sobrenomemural|971110607|chat\.whatsapp\.com|Entrada6D/);
  } finally { await t.close(); }
});

test('admin "Página inicial": envio exige autorização; foto JPG/WebP até 2 MB; vídeo MP4 até 15 MB (maior = 413), um só; ordenar, legenda e remover vão para o log', async () => {
  const { t, db, admin } = await setup();
  try {
    // JPEG mínimo com EXIF (a limpeza de metadados do mural vale aqui também).
    const seg = (m, body) => Buffer.concat([Buffer.from([0xff, m]), Buffer.from([(body.length + 2) >> 8, (body.length + 2) & 255]), body]);
    const jpgBuf = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')), seg(0xe1, Buffer.from('Exif\0\0GPS6DSECRETO')),
      seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])), Buffer.from('dadosdaimagem'), Buffer.from([0xff, 0xd9])]);
    const jpg = 'data:image/jpeg;base64,' + jpgBuf.toString('base64');
    const mp4 = (n) => 'data:video/mp4;base64,' + Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(Math.max(0, n - 12))]).toString('base64');
    assert.equal((await t.req('/api/admin/landing', { method: 'POST', body: { kind: 'foto', data: jpg, authorized: true } })).status, 401, 'só admin');
    const noAuth = await admin('/api/admin/landing', 'POST', { kind: 'foto', data: jpg });
    assert.equal(noAuth.status, 400); assert.match(noAuth.json.error, /Tenho autorização de uso de imagem das pessoas/);
    assert.equal((await admin('/api/admin/landing', 'POST', { kind: 'foto', data: 'data:image/png;base64,iVBORw0KGgo=', authorized: true })).status, 400, 'PNG não');
    const f1 = await admin('/api/admin/landing', 'POST', { kind: 'foto', data: jpg, caption: 'Watch party Recife', credit: 'Ana', authorized: true });
    assert.equal(f1.status, 201, f1.text);
    const f2 = await admin('/api/admin/landing', 'POST', { kind: 'foto', data: jpg, authorized: true });
    const big = await admin('/api/admin/landing', 'POST', { kind: 'video', data: mp4(15e6 + 1), authorized: true });
    assert.equal(big.status, 413); assert.match(big.json.error, /15 MB/);
    assert.equal((await admin('/api/admin/landing', 'POST', { kind: 'video', data: 'data:video/mp4;base64,' + Buffer.from('nao e mp4 de verdade').toString('base64'), authorized: true })).status, 400);
    const vd = await admin('/api/admin/landing', 'POST', { kind: 'video', data: mp4(2048), poster: jpg, authorized: true });
    assert.equal(vd.status, 201, vd.text);
    assert.equal((await admin('/api/admin/landing', 'POST', { kind: 'video', data: mp4(2048), authorized: true })).status, 409, 'um vídeo só');
    let pub = (await t.req('/api/landing')).json.media;
    const saved = await (await fetch(t.base + pub.fotos[0].url)).text();
    assert.ok(saved.includes('dadosdaimagem') && !saved.includes('GPS6DSECRETO'), 'EXIF removido');
    assert.deepEqual(pub.fotos.map((x) => x.id), [f1.json.id, f2.json.id]);
    assert.equal(pub.fotos[0].caption, 'Watch party Recife'); assert.equal(pub.fotos[0].credit, 'Ana');
    assert.match(pub.video.url, /^\/uploads\/landing\/[A-Za-z0-9_-]+\.mp4$/); assert.match(pub.video.poster, /\.jpg$/);
    // O vídeo sai com Range (iPhone).
    const res = await fetch(t.base + pub.video.url, { headers: { range: 'bytes=0-9' } });
    assert.equal(res.status, 206); assert.equal(res.headers.get('content-type'), 'video/mp4'); assert.equal((await res.arrayBuffer()).byteLength, 10);
    assert.equal((await admin('/api/admin/landing/order', 'PUT', { ids: [f2.json.id, f1.json.id] })).status, 200);
    assert.equal((await admin('/api/admin/landing/' + f2.json.id, 'PATCH', { caption: 'Nova legenda' })).status, 200);
    pub = (await t.req('/api/landing')).json.media;
    assert.deepEqual(pub.fotos.map((x) => [x.id, x.caption]), [[f2.json.id, 'Nova legenda'], [f1.json.id, 'Watch party Recife']]);
    assert.equal((await admin('/api/admin/landing/' + f1.json.id, 'DELETE')).status, 200);
    assert.equal((await t.req('/api/landing')).json.media.fotos.length, 1);
    const acts = db.prepare("SELECT action FROM audit_log WHERE action LIKE 'landing.%' ORDER BY id").all().map((x) => x.action);
    assert.deepEqual(acts, ['landing.upload', 'landing.upload', 'landing.upload', 'landing.order', 'landing.update', 'landing.remove']);
    assert.match(read('admin.html'), /data-tab="inicio">Página inicial</);
    assert.match(read('js', 'admin.js'), /Tenho autorização de uso de imagem das pessoas/);
    // Vídeo do topo: sem som, em loop, com capa; movimento reduzido mostra só a capa.
    const js = read('js', 'landing.js');
    assert.match(js, /<video class="l-media" autoplay muted playsinline loop/);
    assert.match(js, /prefers-reduced-motion: reduce/);
  } finally { await t.close(); }
});

// ---------- privacidade das rotas novas ----------
test('privacidade: rotas novas sem telefone, sobrenome, token nem convite', async () => {
  const { t, db, admin, venue, match } = await setup();
  try {
    const m1 = await match('Spirit', 2);
    const v = await venue('Bar Privado Seis');
    await admin(`/api/admin/venues/${v.id}/games/${m1}`, 'PUT', { open: true });
    t.app.store.groups.insert({ name: 'Grupo Privado Seis', type: 'comunidade', uf: 'SP', status: 'aprovado', invite_url: 'https://chat.whatsapp.com/PRIVADO6Dconvite',
      sub_groups: JSON.stringify([{ nome: 'Dentro', pessoas: 3 }]), show_sub_groups: 1 });
    const c = await t.req('/api/torcidas', { method: 'POST', body: { name: 'Bonde Privado Seis', scope: 'estadual', uf: 'SP', games: ['cs2'], declared_members: 4242,
      group: { invite_url: 'https://chat.whatsapp.com/PRIVADO6Dbonde', public: true, admin_declared: true }, captain: { name: 'Rita Sobrenomeseis', whatsapp: '(11) 97111-0699', consent_data: true } } });
    assert.equal(c.status, 201);
    const id = db.prepare('SELECT id FROM collectives WHERE slug = ?').get(c.json.slug).id;
    await admin('/api/admin/torcidas/' + id, 'PATCH', { status: 'aprovado' });
    const routes = ['/', '/inicio', '/mapa', '/api/landing', '/api/landing?frente=esports', '/comunidades', '/comunidades/criar', '/comunidades/trazer', '/comunidades/jornada',
      `/comunidade/${c.json.slug}`, '/grupos/cadastrar', '/api/venues', `/api/venues/${v.slug}`, '/api/groups', '/api/modalities', '/api/torcidas', `/api/torcidas/${c.json.slug}`];
    for (const p of routes) {
      const r = await t.req(p);
      assert.ok(r.status < 400, `${p} -> ${r.status}`);
      assert.doesNotMatch(r.text, /Sobrenomeseis|971110699|\+5511|chat\.whatsapp\.com\/[A-Za-z0-9]|token_hash|"whatsapp"|4242/, p);
    }
  } finally { await t.close(); }
});
