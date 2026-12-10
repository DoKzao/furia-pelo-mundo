'use strict';
// Lote 6A, ajuste 2: Toca oficial e Sede, Titular e Raiz, FURIA em maiúsculas, atuação da torcida e página própria da {organizada}.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { start, venueBody } = require('./_helpers');

const ROOT = path.join(__dirname, '..');
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'torcidas.json'), 'utf8'));
const T0 = Date.parse('2026-12-11T12:30:00Z');

async function setup() {
  const t = await start({ now: () => T0, checkinSecret: 's', rsvpLimit: 1000 });
  const cookie = await t.login();
  const db = t.app.store.db;
  const admin = (p, method = 'GET', body) => t.req(p, { method, cookie, body: method === 'GET' ? undefined : body ?? {} });
  async function venue(name, over = {}) {
    const r = await t.req('/api/venues', { method: 'POST', body: venueBody({ name, ...over }) });
    const id = db.prepare('SELECT id FROM venues WHERE slug = ?').get(r.json.slug).id;
    await admin('/api/admin/venues/' + id, 'PATCH', { status: 'aprovado' });
    return { id, slug: r.json.slug };
  }
  let capN = 0;
  async function torcida(body) {
    capN++;
    const r = await admin('/api/admin/torcidas', 'POST', { city: 'Campinas', uf: 'SP', captain: { name: `Capitao${capN} X`, whatsapp: `(11) 97${String(capN).padStart(3, '0')}-0001` }, ...body });
    assert.equal(r.status, 201, r.text);
    const capId = db.prepare('SELECT id FROM captains WHERE collective_id = ?').get(r.json.id).id;
    const link = await admin(`/api/admin/torcidas/capitaes/${capId}/link`, 'POST');
    return { ...r.json, capId, h: { 'x-host-token': new URL(link.json.url).hash.slice(3) } };
  }
  const sid = (venueId, match = 1) => db.prepare('SELECT id FROM screenings WHERE venue_id = ? AND match_id = ?').get(venueId, match).id;
  let fanN = 0;
  // Membros oficiais com check-in válido na Toca oficial nos jogos pedidos (cada item = um jogo).
  function addEff(cid, venueId, n, matches = [1]) {
    const fan = db.prepare('INSERT INTO fans (name, whatsapp, invite_code, token_hash, consent_data_at) VALUES (?, ?, ?, ?, ?)');
    const mem = db.prepare("INSERT INTO collective_members (collective_id, fan_id, official, joined_at, official_at) VALUES (?, ?, 1, '2026-12-11T00:00:00Z', '2026-12-11T00:00:00Z')");
    const ck = db.prepare("INSERT INTO checkins (fan_id, screening_id, match_id, at, method) VALUES (?, ?, ?, ?, 'qr')");
    for (let i = 0; i < n; i++) {
      fanN++;
      const id = fan.run(`Aj2n${fanN} X`, `+5511940${String(fanN).padStart(6, '0')}`, `AJB${fanN}`, `hajb${fanN}`, 'x').lastInsertRowid;
      mem.run(cid, id);
      for (const m of matches) ck.run(id, sid(venueId, m), m, `2026-12-${10 + m}T12:30:00.000Z`);
    }
  }
  const pub = async (slug, q = '') => (await t.req('/api/torcidas/' + slug + q)).json;
  const host = async (h) => (await t.req('/api/host', { headers: h })).json.torcida;
  const audits = (action) => db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE action = ?').get(action).n;
  return { t, db, admin, venue, torcida, addEff, pub, host, audits };
}

test('vocabulário: Toca oficial e Sede no config; nada de "braço" em público nem nas mensagens de erro das torcidas', async () => {
  const s = await setup();
  const { t, admin } = s;
  try {
    const cfg = (await t.req('/api/config')).json;
    assert.equal(cfg.termos.toca_oficial, 'Toca oficial');
    assert.equal(cfg.termos.braco, 'Sede'); assert.equal(cfg.termos.bracos, 'Sedes');
    // Ajuda do pedido: o lugar é a {toca_oficial}; "sede" só pelo termo {braco}.
    assert.match(cfg.textos.torcida_braco_help, /\{toca_oficial\}/);
    assert.doesNotMatch(cfg.textos.torcida_braco_help, /sede|braço/i);
    for (const v of Object.values(cfg.textos)) assert.doesNotMatch(JSON.stringify(v), /braço/i);
    const v = await s.venue('Bar Vocab');
    const mae = await s.torcida({ name: 'Mae Vocab', organizada: true, seat: v.slug });
    const fil = await s.torcida({ name: 'Filha Vocab', seat: v.slug });
    const errs = [];
    const keep = async (r) => { errs.push(r.json?.error || ''); return r; };
    assert.equal((await keep(await t.req('/api/torcidas', { method: 'POST', body: { name: 'Sem Lugar', city: 'Campinas', uf: 'SP', seat: 'nao-existe',
      captain: { name: 'Ana X', whatsapp: '(11) 95555-0001', consent_data: true } } }))).status, 400);
    assert.match(errs.at(-1), /^Toca oficial inválida/);
    assert.equal((await keep(await t.req('/api/host/torcida/sede', { method: 'POST', headers: fil.h, body: { venue: v.slug } }))).status, 409);
    assert.match(errs.at(-1), /Toca oficial atual/);
    assert.equal((await keep(await t.req('/api/host/torcida/braco', { method: 'POST', headers: mae.h, body: { mae: mae.slug } }))).status, 400);
    assert.equal((await keep(await t.req('/api/host/torcida/braco', { method: 'POST', headers: fil.h, body: { mae: mae.slug } }))).status, 403);
    assert.equal((await keep(await t.req('/api/host/torcida/braco', { method: 'DELETE', headers: fil.h, body: {} }))).status, 404);
    assert.equal((await keep(await admin(`/api/admin/torcidas/${fil.id}`, 'PATCH', { parent: fil.slug }))).status, 400);
    assert.equal((await keep(await admin(`/api/admin/torcidas/${mae.id}`, 'PATCH', { parent: fil.slug }))).status, 400);
    const semSede = await s.torcida({ name: 'Sem Toca Vocab' });
    assert.equal((await keep(await t.req('/api/host/games/1', { method: 'PUT', headers: semSede.h, body: { open: true } }))).status, 409);
    assert.equal(errs.at(-1), 'Sua comunidade ainda não tem Toca oficial.'); // Lote 6D: {coletivo} = Comunidade
    for (const e of errs) { assert.ok(e, 'tem mensagem'); assert.doesNotMatch(e, /braço|Braço/, e); }
    for (const p of ['/api/torcidas', `/api/torcidas/${mae.slug}`, `/api/torcidas/${fil.slug}`, `/torcida/${mae.slug}`, '/torcidas', `/api/venues/${v.slug}`]) {
      assert.doesNotMatch((await t.req(p)).text, /braço|Braço/, p);
    }
  } finally { await s.t.close(); }
});

test('status: rótulos do JSON (Titular e Raiz) e mensagem de "falta" montada com eles', async () => {
  const s = await setup();
  const { t } = s;
  try {
    assert.deepEqual(CFG.membro, { participante: 'Participante', aspirante: 'Aspirante', efetivo: 'Titular', assiduo: 'Raiz' });
    assert.deepEqual((await t.req('/api/config')).json.torcidas.membro, CFG.membro);
    const v = await s.venue('Bar Status');
    const a = await s.torcida({ name: 'Turma Status', seat: v.slug });
    s.addEff(a.id, v.id, 19);
    const r = await t.req('/api/host/torcida/discord', { method: 'POST', headers: a.h, body: {} });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, `Falta 1 membro ${CFG.membro.efetivo} ou ${CFG.membro.assiduo} para pedir o canal.`);
    assert.doesNotMatch(r.json.error, /efetivo/i);
    const b = await s.torcida({ name: 'Turma Status Dois', seat: v.slug });
    s.addEff(b.id, v.id, 17);
    const r2 = await t.req('/api/host/torcida/braco', { method: 'POST', headers: b.h, body: {} });
    assert.equal(r2.json.error, `Faltam 3 membros ${CFG.membro.efetivo} ou ${CFG.membro.assiduo} para pedir para ser sede.`);
    // As chaves internas seguem as mesmas.
    const p = await s.pub(a.slug);
    assert.equal(p.counts.efetivo, 19); assert.equal(p.counts.assiduo, 0);
  } finally { await s.t.close(); }
});

test('FURIA: nome e tags gravam "FURIA" em qualquer grafia (palavra inteira); varredura de web/ e config/', async () => {
  const s = await setup();
  const { t, admin, db } = s;
  try {
    const name = (slug) => db.prepare('SELECT name FROM collectives WHERE slug = ?').get(slug).name;
    const pubc = await t.req('/api/torcidas', { method: 'POST', body: { name: 'Fúria Jovem', city: 'Campinas', uf: 'SP',
      captain: { name: 'Ana X', whatsapp: '(11) 95555-0002', consent_data: true } } });
    assert.equal(pubc.status, 201, pubc.text);
    assert.equal(name(pubc.json.slug), 'FURIA Jovem');
    // Só a palavra "furia" muda; o resto do nome fica como foi escrito.
    const adm = await s.torcida({ name: 'furia jovem' });
    assert.equal(name(adm.slug), 'FURIA jovem');
    const adm2 = await s.torcida({ name: 'furia Jovem' });
    assert.equal(name(adm2.slug), 'FURIA Jovem');
    const req = await t.req('/api/torcidas/solicitacao', { method: 'POST', body: { name: 'FÚRIA Jovem', city: 'Campinas', uf: 'SP', members: 10, where: 'Bar da Praça',
      responsible: { name: 'Bia X', whatsapp: '(11) 95555-0003', consent_data: true } } });
    assert.equal(req.status, 201, req.text);
    const rq = (await admin('/api/admin/torcidas/solicitacoes')).json.find((r) => r.kind === 'entrada');
    assert.equal(rq.payload.name, 'FURIA Jovem');
    const dec = await admin(`/api/admin/torcidas/solicitacoes/${rq.id}`, 'PATCH', { status: 'aprovado' });
    assert.equal(name(dec.json.created.slug), 'FURIA Jovem');
    const furiosos = await s.torcida({ name: 'Furiosos da Zona' });
    assert.equal(name(furiosos.slug), 'Furiosos da Zona', 'só a palavra inteira');
    // Edição pelo admin e tags (admin e Capitão).
    assert.equal((await admin(`/api/admin/torcidas/${furiosos.id}`, 'PATCH', { name: 'Fúria da Zona', organizada: true, tags: ['fúria sul', 'Furiosas'] })).status, 200);
    assert.equal(name(furiosos.slug), 'FURIA da Zona');
    assert.deepEqual(db.prepare('SELECT tags FROM collectives WHERE id = ?').get(furiosos.id).tags, 'FURIA sul,Furiosas');
    const tg = await t.req('/api/host/torcida/tags', { method: 'PUT', headers: furiosos.h, body: { tags: ['Furia Leste'] } });
    assert.deepEqual(tg.json.tags, ['FURIA Leste']);
  } finally { await s.t.close(); }
  // Texto do site: a marca só como "FURIA" (nomes de arquivo e endereços em minúsculas não contam).
  const bad = /(?<![\p{L}\p{N}])(Fúria|fúria|FÚRIA|Furia)(?![\p{L}\p{N}])/u;
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const files = [...walk(path.join(ROOT, 'web')), ...walk(path.join(ROOT, 'config'))].filter((f) => /\.(html|js|css|json|svg|txt|md)$/.test(f));
  assert.ok(files.length > 10);
  for (const f of files) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), bad, path.relative(ROOT, f));
});

test('atuação: Capitão troca (só futebol, só e-sports, as duas); vazia 400; filtro por frente; log; Toca oficial sem a frente avisa', async () => {
  const s = await setup();
  const { t } = s;
  try {
    const v = await s.venue('Bar Atuacao'); // local de e-sports (padrão)
    const a = await s.torcida({ name: 'Turma Atuacao', seat: v.slug, fronts: ['esports'] });
    const put = (fronts) => t.req('/api/host/torcida/atuacao', { method: 'PUT', headers: a.h, body: { fronts } });
    const listed = async (f) => (await t.req('/api/torcidas?frente=' + f)).json.some((c) => c.slug === a.slug);
    assert.ok((await s.pub(a.slug, '?frente=esports')).next_game, 'Toca oficial de e-sports mostra o próximo jogo');
    assert.deepEqual((await put(['futebol'])).json.fronts, ['futebol']);
    assert.deepEqual([await listed('esports'), await listed('futebol')], [false, true]);
    assert.deepEqual((await s.host(a.h)).fronts, ['futebol']);
    // A troca não é bloqueada pela Toca oficial; a página avisa e não mostra próximo jogo.
    let p = await s.pub(a.slug, '?frente=esports');
    assert.deepEqual(p.fronts, ['futebol']); assert.equal(p.seat_serves, false); assert.equal(p.next_game, null);
    assert.deepEqual((await put(['esports'])).json.fronts, ['esports']);
    assert.deepEqual([await listed('esports'), await listed('futebol')], [true, false]);
    assert.deepEqual((await put(['esports', 'futebol'])).json.fronts, ['esports', 'futebol']);
    assert.deepEqual([await listed('esports'), await listed('futebol')], [true, true]);
    p = await s.pub(a.slug, '?frente=esports');
    assert.equal(p.seat_serves, true); assert.ok(p.next_game);
    assert.equal((await put([])).status, 400);
    assert.equal((await put(['basquete'])).status, 400);
    assert.equal((await t.req('/api/host/torcida/atuacao', { method: 'PUT', headers: a.h, body: {} })).status, 400);
    assert.equal(s.audits('collective.fronts'), 3);
    assert.equal((await t.req('/api/host/torcida/atuacao', { method: 'PUT', body: { fronts: ['esports'] } })).status, 401);
    // Torcida de qualquer nível (sem Toca oficial também).
    const b = await s.torcida({ name: 'Turma Sem Toca' });
    assert.equal((await t.req('/api/host/torcida/atuacao', { method: 'PUT', headers: b.h, body: { fronts: ['futebol'] } })).status, 200);
    assert.equal((await s.pub(b.slug)).seat_serves, null);
  } finally { await s.t.close(); }
});

test('página da {organizada}: 403 na comum; lema, apresentação e redes; máscara; limites; ocultar; feitos automáticos; mural; perder a marca', async () => {
  const s = await setup();
  const { t, admin, db } = s;
  try {
    const v = await s.venue('Bar Pagina'), outro = await s.venue('Bar Outro');
    const comum = await s.torcida({ name: 'Turma Comum', seat: v.slug });
    for (const [p, m, body] of [['/api/host/torcida/pagina', 'PUT', { motto: 'Oi' }], ['/api/host/torcida/avisos', 'POST', { body: 'Oi' }],
      ['/api/host/torcida/feitos', 'POST', { title: 'Feito', month: '2026-11' }], ['/api/host/torcida/avisos/1', 'DELETE', {}]]) {
      const r = await t.req(p, { method: m, headers: comum.h, body });
      assert.equal(r.status, 403, p); assert.equal(r.json.error, 'Página própria é da Torcida Organizada.');
    }
    assert.equal((await s.pub(comum.slug)).page, undefined);
    assert.equal((await s.host(comum.h)).page, null);

    const o = await s.torcida({ name: 'Organizada Pagina', organizada: true, seat: v.slug });
    const page = (body) => t.req('/api/host/torcida/pagina', { method: 'PUT', headers: o.h, body });
    const ok = await page({ motto: 'Pra cima deles', about: 'Somos a torcida do bairro.\nDesde sempre.', socials: { instagram: 'https://www.instagram.com/org', x: 'https://twitter.com/org', youtube: 'https://youtu.be/abc' } });
    assert.equal(ok.status, 200, ok.text);
    for (const so of [{ instagram: 'https://evil.com/org' }, { instagram: 'http://instagram.com/org' }, { instagram: 'https://wa.me/5511999999999' },
      { x: 'https://discord.gg/abc' }, { instagram: 'https://instagram.com.evil.com/x' }, { whatsapp: 'https://chat.whatsapp.com/abc' }, { tiktok: 'tiktok.com/@org' }]) {
      assert.equal((await page({ socials: so })).status, 400, JSON.stringify(so));
    }
    assert.equal((await page({ motto: 'x'.repeat(81) })).status, 400);
    assert.equal((await page({ about: 'x'.repeat(601) })).status, 400);
    // Telefone, e-mail e link viram [contato removido].
    const masked = await page({ about: 'Chama no (11) 98888-1234 ou org@bonde.com ou https://site.com/x' });
    assert.doesNotMatch(masked.json.about, /98888|bonde\.com|site\.com/);
    assert.equal((masked.json.about.match(/\[contato removido\]/g) || []).length, 3);
    await page({ about: 'Somos a torcida do bairro.\nDesde sempre.' });
    let p = (await s.pub(o.slug)).page;
    assert.equal(p.motto, 'Pra cima deles');
    assert.deepEqual(p.socials, { instagram: 'https://www.instagram.com/org', x: 'https://twitter.com/org', youtube: 'https://youtu.be/abc' });
    assert.ok(s.audits('collective.page') >= 3);

    // Avisos: máscara, até 20 visíveis, público mostra os 5 mais novos.
    const post = (body) => t.req('/api/host/torcida/avisos', { method: 'POST', headers: o.h, body: { body } });
    const first = await post('Encontro às 19h, chama no (11) 97777-6655');
    assert.equal(first.status, 201, first.text);
    assert.match(first.json.body, /\[contato removido\]/); assert.doesNotMatch(first.json.body, /97777/);
    assert.equal((await post('')).status, 400);
    assert.equal((await post('x'.repeat(281))).status, 400);
    for (let i = 2; i <= 20; i++) assert.equal((await post(`Aviso ${i}`)).status, 201);
    assert.equal((await post('Aviso 21')).status, 409, 'limite de 20');
    p = (await s.pub(o.slug)).page;
    assert.equal(p.posts.length, 5);
    assert.deepEqual(p.posts.map((x) => x.body), ['Aviso 20', 'Aviso 19', 'Aviso 18', 'Aviso 17', 'Aviso 16']);
    // Admin oculta: some do público, o Capitão não reexibe nem apaga; abre vaga no limite.
    const hp = (await s.host(o.h)).page;
    const a20 = hp.posts.find((x) => x.body === 'Aviso 20');
    assert.equal((await admin(`/api/admin/torcidas/avisos/${a20.id}`, 'PATCH', { status: 'oculto' })).status, 200);
    assert.equal((await admin(`/api/admin/torcidas/avisos/${a20.id}`, 'PATCH', { status: 'sumido' })).status, 400);
    const pubTxt = (await t.req('/api/torcidas/' + o.slug)).text;
    assert.ok(!pubTxt.includes('Aviso 20'));
    assert.equal((await t.req(`/api/host/torcida/avisos/${a20.id}`, { method: 'DELETE', headers: o.h, body: {} })).status, 409);
    assert.equal(db.prepare('SELECT status FROM collective_posts WHERE id = ?').get(a20.id).status, 'oculto');
    assert.equal((await s.host(o.h)).page.posts.find((x) => x.id === a20.id).status, 'oculto');
    assert.equal((await post('Aviso novo')).status, 201, 'oculto não conta no limite');
    const a19 = hp.posts.find((x) => x.body === 'Aviso 19');
    assert.equal((await t.req(`/api/host/torcida/avisos/${a19.id}`, { method: 'DELETE', headers: o.h, body: {} })).status, 200);
    assert.equal((await t.req('/api/host/torcida/avisos/999999', { method: 'DELETE', headers: o.h, body: {} })).status, 404);

    // Feitos: mês não futuro, até 12 visíveis.
    const feat = (title, month) => t.req('/api/host/torcida/feitos', { method: 'POST', headers: o.h, body: { title, month } });
    assert.equal((await feat('Caravana histórica', '2027-01')).status, 400, 'mês futuro');
    assert.equal((await feat('Caravana histórica', '2026-13')).status, 400);
    assert.equal((await feat('Oi', '2026-11')).status, 400, 'título curto');
    assert.equal((await feat('Mosaico na final', '2026-12')).status, 201);
    for (let i = 2; i <= 12; i++) assert.equal((await feat(`Feito ${i}`, '2025-0' + ((i % 9) + 1))).status, 201);
    assert.equal((await feat('Feito 13', '2025-01')).status, 409, 'limite de 12');
    const f2 = (await s.host(o.h)).page.feats.find((x) => x.title === 'Feito 2');
    assert.equal((await admin(`/api/admin/torcidas/feitos/${f2.id}`, 'PATCH', { status: 'oculto' })).status, 200);
    p = (await s.pub(o.slug)).page;
    assert.equal(p.feats.length, 11); assert.equal(p.feats[0].title, 'Mosaico na final');
    assert.ok(!p.feats.some((x) => x.title === 'Feito 2'));

    // Feitos automáticos: desde, jogos com presença (membros oficiais na Toca oficial), maior público; zero não aparece.
    assert.deepEqual(p.feats_auto.map((x) => x.key), ['desde']);
    assert.equal(p.feats_auto[0].month, '2026-12');
    s.addEff(o.id, v.id, 3, [1]);
    s.addEff(o.id, v.id, 1, [1, 2]);
    s.addEff(o.id, outro.id, 5, [1]); // check-in em outro local não conta
    p = (await s.pub(o.slug)).page;
    const auto = Object.fromEntries(p.feats_auto.map((x) => [x.key, x]));
    assert.equal(auto.jogos.n, 2);
    assert.equal(auto.publico.n, 4); assert.ok(auto.publico.match.opponent);
    assert.equal(auto.sedes, undefined);

    // Mural: só foto APROVADA da Toca oficial atual.
    const ph = db.prepare("INSERT INTO photos (venue_id, match_id, fan_id, file, status, consent_at, created_at) VALUES (?, 1, ?, ?, ?, 'x', ?)");
    const fid = db.prepare('SELECT id FROM fans LIMIT 1').get().id;
    ph.run(v.id, fid, 'ok1.jpg', 'aprovada', '2026-12-11T10:00:00Z');
    ph.run(v.id, fid, 'ok2.jpg', 'aprovada', '2026-12-11T11:00:00Z');
    ph.run(v.id, fid, 'pend.jpg', 'pendente', '2026-12-11T11:30:00Z');
    ph.run(outro.id, fid, 'outro.jpg', 'aprovada', '2026-12-11T11:40:00Z');
    p = (await s.pub(o.slug)).page;
    assert.deepEqual(p.mural.map((x) => x.url), ['/foto/ok2.jpg', '/foto/ok1.jpg']);

    // Privacidade: nada de captain_id, fan_id, item oculto ou telefone.
    const txt = (await t.req('/api/torcidas/' + o.slug)).text;
    assert.doesNotMatch(txt, /captain_id|"fan_id"|"status":"oculto"|Feito 2|97777|98888/);

    // Admin: lê tudo (com ocultos), edita e apaga lema/apresentação/redes.
    const ap = (await admin(`/api/admin/torcidas/${o.id}/pagina`)).json;
    assert.ok(ap.posts.some((x) => x.status === 'oculto')); assert.ok(ap.feats.some((x) => x.status === 'oculto'));
    const ae = await admin(`/api/admin/torcidas/${o.id}/pagina`, 'PATCH', { motto: '', socials: { instagram: 'https://instagram.com/org' } });
    assert.equal(ae.status, 200, ae.text); assert.equal(ae.json.motto, null);
    assert.equal((await admin(`/api/admin/torcidas/${o.id}/pagina`, 'PATCH', { socials: { instagram: 'https://evil.com' } })).status, 400);
    assert.equal((await s.pub(o.slug)).page.motto, null);
    await page({ motto: 'Pra cima deles' });

    // Perde a marca: page some do público (conteúdo guardado); volta ao recuperar.
    assert.equal((await admin(`/api/admin/torcidas/${o.id}`, 'PATCH', { organizada: false })).status, 200);
    assert.equal((await s.pub(o.slug)).page, undefined);
    assert.doesNotMatch((await t.req('/api/torcidas/' + o.slug)).text, /Pra cima deles|Mosaico/);
    assert.equal((await page({ motto: 'Outro' })).status, 403);
    assert.ok(db.prepare('SELECT COUNT(*) AS n FROM collective_posts WHERE collective_id = ?').get(o.id).n > 0);
    assert.equal((await admin(`/api/admin/torcidas/${o.id}`, 'PATCH', { organizada: true })).status, 200);
    p = (await s.pub(o.slug)).page;
    assert.equal(p.motto, 'Pra cima deles'); assert.equal(p.posts.length, 5);
  } finally { await s.t.close(); }
});

test('página da {organizada}: banco antigo ganha as colunas e tabelas novas', async () => {
  const { openDb } = require('../src/db');
  const { DatabaseSync } = require('node:sqlite');
  const os = require('node:os');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aj2-')), 'old.db');
  openDb(file).close();
  const raw = new DatabaseSync(file);
  raw.exec('DROP TABLE collective_posts; DROP TABLE collective_feats; ALTER TABLE collectives DROP COLUMN motto; ALTER TABLE collectives DROP COLUMN about; ALTER TABLE collectives DROP COLUMN socials;');
  raw.close();
  const db = openDb(file);
  const cols = db.prepare("SELECT name FROM pragma_table_info('collectives')").all().map((c) => c.name);
  for (const c of ['motto', 'about', 'socials']) assert.ok(cols.includes(c), c);
  for (const tb of ['collective_posts', 'collective_feats']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(tb), tb);
  db.close();
});
