'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, venueBody, fanBody } = require('./_helpers');
const { makeToken } = require('../src/checkin');

async function approve(t, cookie, slug, extra = {}) {
  const id = t.app.store.db.prepare('SELECT id FROM venues WHERE slug = ?').get(slug).id;
  const r = await t.req('/api/admin/venues/' + id, { method: 'PATCH', cookie, body: { status: 'aprovado', ...extra } });
  assert.equal(r.status, 200, r.text);
  return id;
}
async function newVenue(t, cookie, over = {}) {
  const c = await t.req('/api/venues', { method: 'POST', body: venueBody(over) });
  assert.equal(c.status, 201, c.text);
  await approve(t, cookie, c.json.slug);
  return c.json.slug;
}

test('frentes: termos por frente, ?frente= filtra jogos, locais e contadores; futebol começa vazio', async () => {
  const t = await start();
  try {
    const cookie = await t.login();
    const cfg = (await t.req('/api/config')).json;
    assert.equal(cfg.frentes.esports.unidade, 'Toca da Pantera');
    assert.equal(cfg.frentes.futebol.unidade, 'Toca do Tigre');
    assert.equal(cfg.frentes.futebol.nome, 'FURIA Novorizontino');
    assert.equal(cfg.termos.unidade, undefined, 'termos.json fica só com o comum');
    assert.ok(cfg.textos.calendar_soon);

    // Estado vazio do futebol: sem jogos, sem próximo, /perto sem jogo.
    const fut = (await t.req('/api/matches?frente=futebol')).json;
    assert.deepEqual([fut.next, fut.matches.length], [null, 0]);
    assert.equal((await t.req('/api/matches?frente=esports')).json.matches.length, 3);
    assert.deepEqual((await t.req('/api/modalities?frente=futebol')).json.map((m) => m.id), ['futebol']);
    assert.equal((await t.req('/api/perto?frente=futebol&lat=-23.55&lng=-46.63')).json.match, null);
    assert.equal((await t.req('/api/venues?frente=futebol')).json.length, 0, 'exemplos são só e-sports');

    // Local só de futebol + jogo de futebol criado pelo admin.
    const slug = await newVenue(t, cookie, { fronts: ['futebol'] });
    const mf = await t.req('/api/admin/matches', { method: 'POST', cookie, body: { modality_id: 'futebol', championship: 'Série B 2027', opponent: 'Rival FC', start_utc: '2027-04-10T22:00:00Z' } });
    assert.equal(mf.status, 201);
    assert.equal(mf.json.front, 'futebol');
    const futVenues = (await t.req('/api/venues?frente=futebol')).json.map((v) => v.slug);
    const espVenues = (await t.req('/api/venues?frente=esports')).json.map((v) => v.slug);
    assert.deepEqual(futVenues, [slug]);
    assert.ok(!espVenues.includes(slug), 'local de uma frente não aparece na outra');
    assert.ok(!(await t.req('/api/venues?frente=futebol&match=1')).json.length, 'jogo de e-sports não abre no local de futebol');
    assert.deepEqual((await t.req(`/api/venues?frente=futebol&match=${mf.json.id}`)).json.map((v) => v.slug), [slug]);
    assert.equal((await t.req(`/api/venues?frente=esports&match=${mf.json.id}`)).json.length, 0);
    const rsvp = await t.req('/api/rsvp', { method: 'POST', body: { venue: slug, match_id: mf.json.id, age_decl: 'maior', fan: fanBody() } });
    assert.equal(rsvp.status, 200, rsvp.text);
    assert.equal((await t.req('/api/stats?frente=futebol')).json.total, 1);
    assert.equal((await t.req('/api/stats?frente=esports')).json.total, 0);
    assert.equal((await t.req('/api/overlay?frente=futebol')).json.match.id, mf.json.id);
    assert.equal((await t.req('/api/overlay?frente=esports')).json.match.id, 1);
    const pub = (await t.req(`/api/venues/${slug}?frente=futebol`)).json;
    assert.deepEqual(pub.fronts, ['futebol']);
    assert.equal(pub.screenings.length, 1);
    // Frente inválida no cadastro.
    assert.equal((await t.req('/api/venues', { method: 'POST', body: venueBody({ name: 'Outro Bar', fronts: [] }) })).status, 400);
  } finally { await t.close(); }
});

test('front: frente ativa por ?frente= (vence o localStorage) e tema no <html>', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'web', 'js', 'common.js'), 'utf8');
  assert.match(src, /searchParams|URLSearchParams\(location\.search\)\.get\('frente'\)/);
  assert.match(src, /dataset\.frente = M\.frente/);
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'web', 'css', 'tokens.css'), 'utf8');
  // Lote 5A: tema futebol em amarelo #FFD200 com texto escuro sobre o destaque.
  assert.match(css, /html\[data-frente="futebol"\][^}]*--accent: #FFD200;/);
  assert.match(css, /html\[data-frente="futebol"\][^}]*--accent-ink: #0F0F0F;/);
});

test('ranking por Toca: só primeiro nome, oculto vira anônimo, pontos de outro local não entram', async () => {
  const clock = Date.parse('2026-12-11T12:30:00Z');
  const t = await start({ now: () => clock, checkinSecret: 's' });
  try {
    const cookie = await t.login();
    const a = await newVenue(t, cookie);
    const b = await newVenue(t, cookie, { name: 'Bar Vizinho' });
    const r1 = await t.req('/api/rsvp', { method: 'POST', body: { venue: a, match_id: 1, age_decl: 'maior', fan: fanBody() } });
    const r2 = await t.req('/api/rsvp', { method: 'POST', body: { venue: b, match_id: 1, age_decl: 'maior',
      fan: fanBody({ name: 'Joana Terceirosobrenome', whatsapp: '(31) 96655-4433', invite: r1.json.fan.invite_code }) } });
    const sid = t.app.store.db.prepare('SELECT s.id FROM screenings s JOIN venues v ON v.id = s.venue_id WHERE v.slug = ? AND s.match_id = 1').get(a).id;
    assert.equal((await t.req('/api/checkin', { method: 'POST', body: { token: makeToken('s', sid, clock).token, fan_token: r1.json.fan_token } })).status, 200);

    const rk = (await t.req(`/api/venues/${a}/ranking`)).json.rows;
    assert.equal(rk.length, 1, 'só quem pontuou neste local');
    assert.deepEqual([rk[0].name, rk[0].checkins, rk[0].points, rk[0].anonymous], ['Mariana', 1, 6, false]);
    assert.ok(!JSON.stringify(rk).includes('Sobrenomeunico'));
    assert.equal((await t.req(`/api/venues/${a}/ranking?period=match&match=1`)).json.rows.length, 1);
    assert.equal((await t.req(`/api/venues/${a}/ranking?period=match&match=2`)).json.rows.length, 0);
    assert.deepEqual((await t.req(`/api/venues/${b}/ranking`)).json.rows.map((r) => r.name), ['Joana']);

    // Posição do local na cidade/estado/país.
    const pos = (await t.req(`/api/venues/${a}?frente=esports`)).json.positions;
    assert.deepEqual([pos.city, pos.state, pos.country], [1, 1, 1]);
    assert.equal((await t.req(`/api/venues/${a}?frente=futebol`)).json.positions.country, null);

    // Oculto: some o nome no ranking por Toca e no de quem trouxe amigos.
    const off = await t.req('/api/me/rankings', { method: 'PUT', body: { visible: false }, headers: { 'x-fan-token': r1.json.fan_token } });
    assert.deepEqual(off.json, { show_in_rankings: false });
    assert.equal((await t.req('/api/me', { headers: { 'x-fan-token': r1.json.fan_token } })).json.show_in_rankings, false);
    const hidden = (await t.req(`/api/venues/${a}/ranking`)).json.rows[0];
    assert.deepEqual([hidden.name, hidden.anonymous], [null, true]);
    const inv = (await t.req('/api/ranking?tab=inviters&frente=esports')).json.rows;
    assert.deepEqual([inv[0].name, inv[0].anonymous, inv[0].city], [null, true, null]);
    assert.ok(!JSON.stringify(inv).includes('Mariana'));
    assert.ok(r2.json.fan_token);
    // Ranking geral filtra pela frente.
    assert.equal((await t.req('/api/ranking?tab=venues&frente=futebol')).json.rows.length, 0);
    assert.equal((await t.req('/api/ranking?tab=venues&frente=esports')).json.rows.length, 2);
  } finally { await t.close(); }
});

test('/falar/:slug: 404 sem aceite, 302 com aceite, limite por IP, número nunca público', async () => {
  const t = await start({ hostContactLimit: 4 }); // 404 também conta no limite
  try {
    const cookie = await t.login();
    const no = await newVenue(t, cookie);
    assert.equal((await t.req(`/falar/${no}`)).status, 404);
    assert.equal((await t.req(`/api/venues/${no}`)).json.host_contact, false);
    const yes = await newVenue(t, cookie, { name: 'Bar Contato', host: { name: 'Carlos Outrosobrenome', whatsapp: '(21) 97766-5544', consent_data: true, contact_public: true } });
    const r = await t.req(`/falar/${yes}`);
    assert.equal(r.status, 302);
    const loc = new URL(r.headers.get('location'));
    assert.equal(loc.origin + loc.pathname, 'https://wa.me/5521977665544');
    assert.match(loc.searchParams.get('text'), /Bar Contato/);
    assert.equal(r.text, '');
    assert.equal((await t.req('/falar/nao-existe')).status, 404);
    assert.equal((await t.req(`/falar/${yes}`)).status, 302);
    assert.equal((await t.req(`/falar/${yes}`)).status, 429, 'limite por IP');

    for (const p of ['/api/venues', `/api/venues/${yes}`, `/api/venues/${yes}?frente=esports`, `/toca/${yes}`, '/api/cidade/sp/campinas', '/cidade/sp/campinas',
      '/api/perto?lat=-22.9&lng=-47.06', '/perto', '/js/toca.js', '/js/map.js']) {
      const x = await t.req(p);
      assert.equal(x.status, 200, p);
      assert.ok(!/97766|977665544|5521977/.test(x.text), `${p} expõe o número`);
    }
    assert.equal((await t.req(`/api/venues/${yes}`)).json.host_contact, true);

    // Admin vê e desliga; capitão liga de novo pelo painel.
    const host = (await t.req('/api/admin/venues', { cookie })).json.find((v) => v.slug === yes).hosts[0];
    assert.equal(host.contact_public, 1);
    assert.equal((await t.req(`/api/admin/hosts/${host.id}`, { method: 'PATCH', cookie, body: { contact_public: true } })).status, 400);
    assert.equal((await t.req(`/api/admin/hosts/${host.id}`, { method: 'PATCH', cookie, body: { contact_public: false } })).status, 200);
    assert.equal((await t.req(`/api/venues/${yes}`)).json.host_contact, false);
    const vid = t.app.store.db.prepare('SELECT id FROM venues WHERE slug = ?').get(yes).id;
    const link = (await t.req(`/api/admin/venues/${vid}/host-link`, { method: 'POST', cookie, body: {} })).json.url;
    const ht = { 'x-host-token': link.split('#t=')[1] };
    const on = await t.req('/api/host/contact', { method: 'PUT', headers: ht, body: { contact_public: true } });
    assert.equal(on.json.venue.contact_public, true);
    assert.equal((await t.req(`/api/venues/${yes}`)).json.host_contact, true);
    assert.ok(t.app.store.auditLog().some((l) => l.action === 'host.contact_public'));
  } finally { await t.close(); }
});

test('fundador: fronteira do N, exemplos não contam, selo fica se N diminuir', async () => {
  const t = await start();
  try {
    const cookie = await t.login();
    assert.equal((await t.req('/api/admin/points-config', { method: 'PUT', cookie, body: { founder_fans: 2, founder_venues: 1 } })).status, 200);
    const tokens = [];
    for (const [i, ph] of ['(11) 90000-0001', '(11) 90000-0002', '(11) 90000-0003'].entries()) {
      const r = await t.req('/api/rsvp', { method: 'POST', body: { venue: (await t.req('/api/venues')).json[0].slug, match_id: 1, age_decl: 'maior', fan: fanBody({ name: 'Fã' + i, whatsapp: ph }) } });
      tokens.push(r.json.fan_token);
    }
    const founder = async (tok) => (await t.req('/api/me', { headers: { 'x-fan-token': tok } })).json.founder;
    assert.deepEqual([await founder(tokens[0]), await founder(tokens[1]), await founder(tokens[2])], [true, true, false]);
    // Exemplos (aprovados no seed) não contam.
    assert.ok((await t.req('/api/venues')).json.every((v) => v.founder === false));
    const a = await newVenue(t, cookie);
    const b = await newVenue(t, cookie, { name: 'Bar Segundo' });
    assert.equal((await t.req(`/api/venues/${a}`)).json.founder, true);
    assert.equal((await t.req(`/api/venues/${b}`)).json.founder, false);
    // N diminui: ninguém perde o selo.
    await t.req('/api/admin/points-config', { method: 'PUT', cookie, body: { founder_fans: 0, founder_venues: 0 } });
    assert.deepEqual([await founder(tokens[0]), await founder(tokens[1])], [true, true]);
    assert.equal((await t.req(`/api/venues/${a}`)).json.founder, true);
    const cfg = (await t.req('/api/admin/points-config', { cookie })).json;
    assert.deepEqual([cfg.founder_fans, cfg.founder_venues, cfg.group_report_threshold], [0, 0, 5]);
  } finally { await t.close(); }
});

test('/perto: ordem por distância, só quem abre no próximo jogo, nada a mais de 100 km', async () => {
  const t = await start();
  try {
    const cookie = await t.login();
    const campinas = await newVenue(t, cookie); // ~85 km do centro de SP
    const santos = await newVenue(t, cookie, { name: 'Bar Praia', city: 'Santos', uf: 'SP', lat: -23.96, lng: -46.33 });
    const fechado = await newVenue(t, cookie, { name: 'Bar Fechado', city: 'Guarulhos', uf: 'SP', lat: -23.46, lng: -46.53 });
    const vid = t.app.store.db.prepare('SELECT id FROM venues WHERE slug = ?').get(fechado).id;
    const link = (await t.req(`/api/admin/venues/${vid}/host-link`, { method: 'POST', cookie, body: {} })).json.url;
    assert.equal((await t.req('/api/host/games/1', { method: 'PUT', headers: { 'x-host-token': link.split('#t=')[1] }, body: { open: false } })).status, 200);

    const r = (await t.req('/api/perto?frente=esports&lat=-23.5505&lng=-46.6333')).json;
    assert.equal(r.match.id, 1);
    const slugs = r.venues.map((v) => v.slug);
    assert.ok(!slugs.includes(fechado), 'não abre no próximo jogo');
    assert.ok(slugs.includes(campinas) && slugs.includes(santos));
    assert.ok(r.venues.every((v) => v.distance_km <= 100));
    assert.ok(!r.venues.some((v) => v.city === 'Rio de Janeiro'), 'Rio fica a mais de 100 km');
    const d = r.venues.map((v) => v.distance_km);
    assert.deepEqual(d, [...d].sort((x, y) => x - y));
    assert.equal(r.venues[0].city, 'São Paulo', 'exemplo de SP é o mais perto');
    assert.equal(r.city.nome, 'São Paulo');
    assert.equal(r.city.path, '/cidade/sp/sao-paulo');
    assert.ok(r.venues.every((v) => !('lat' in v) && !('id' in v)));
    // Longe de tudo: lista vazia (a página oferece voto e cadastro).
    const far = (await t.req('/api/perto?frente=esports&lat=-3.1&lng=-60.02')).json;
    assert.equal(far.venues.length, 0);
    assert.equal(far.city.nome, 'Manaus');
    assert.equal((await t.req('/api/perto?frente=esports&city=Santos&uf=SP')).json.venues[0].slug, santos);
    assert.equal((await t.req('/api/perto?lat=x&lng=1')).status, 400);
  } finally { await t.close(); }
});

test('cidade e votos: um voto por torcedor/cidade/frente; cidade com local aprovado sai de "onde recrutar"', async () => {
  const t = await start();
  try {
    const cookie = await t.login();
    assert.equal((await t.req('/cidade/sp/campinas')).status, 200);
    assert.equal((await t.req('/cidade/sp/nao-existe')).status, 404);
    assert.equal((await t.req('/api/cidade/zz/campinas')).status, 404);
    const v1 = await t.req('/api/votos', { method: 'POST', body: { frente: 'esports', city: 'Campinas', uf: 'SP', fan: fanBody() } });
    assert.equal(v1.status, 200, v1.text);
    assert.deepEqual([v1.json.votes, v1.json.already], [1, false]);
    const tok = v1.json.fan_token;
    const again = await t.req('/api/votos', { method: 'POST', body: { frente: 'esports', city: 'Campinas', uf: 'SP', fan_token: tok } });
    assert.deepEqual([again.json.votes, again.json.already], [1, true]);
    const fut = await t.req('/api/votos', { method: 'POST', body: { frente: 'futebol', city: 'Campinas', uf: 'SP', fan_token: tok } });
    assert.deepEqual([fut.json.votes, fut.json.already], [1, false]);
    await t.req('/api/votos', { method: 'POST', body: { frente: 'esports', city: 'Campinas', uf: 'SP', fan: fanBody({ whatsapp: '(11) 90000-1111' }) } });
    assert.equal((await t.req('/api/votos', { method: 'POST', body: { frente: 'x', city: 'Campinas', uf: 'SP', fan_token: tok } })).status, 400);
    assert.equal((await t.req('/api/votos', { method: 'POST', body: { frente: 'esports', city: 'Campinas', uf: 'SP' } })).status, 400, 'votar exige cadastro');

    const city = (await t.req('/api/cidade/sp/campinas?frente=esports')).json;
    assert.deepEqual([city.city.nome, city.votes, city.venues.length], ['Campinas', 2, 0]);
    let rec = (await t.req('/api/admin/numbers', { cookie })).json.recruit;
    assert.deepEqual(rec.map((r) => `${r.front}:${r.city}:${r.votes}`), ['esports:Campinas:2', 'futebol:Campinas:1']);

    const slug = await newVenue(t, cookie); // Campinas, e-sports
    rec = (await t.req('/api/admin/numbers', { cookie })).json.recruit;
    assert.deepEqual(rec.map((r) => `${r.front}:${r.city}`), ['futebol:Campinas'], 'só sai da frente em que o local abre');
    const csv = await t.req('/api/admin/export/recruit.csv', { cookie });
    assert.match(csv.text, /futebol,\d+,Campinas,SP,1/);
    const page = (await t.req('/api/cidade/sp/campinas?frente=esports')).json;
    assert.deepEqual(page.venues.map((v) => v.slug), [slug]);
    assert.deepEqual(page.hosts, ['Carlos']);
    assert.equal(page.upcoming.length, 3);
    assert.equal((await t.req(`/api/venues/${slug}`)).json.city_path, '/cidade/sp/campinas');
  } finally { await t.close(); }
});

test('.ics: datas em UTC, 3 h, alarme, endereço só com local, 404 para jogo inexistente', async () => {
  const t = await start();
  try {
    const cookie = await t.login();
    const slug = await newVenue(t, cookie);
    const r = await t.req('/agenda/1.ics');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /^text\/calendar/);
    assert.match(r.text, /DTSTART:20261211T120000Z\r\n/);
    assert.match(r.text, /DTEND:20261211T150000Z\r\n/);
    assert.match(r.text, /BEGIN:VALARM[\s\S]*TRIGGER:-PT1H[\s\S]*END:VALARM/);
    assert.doesNotMatch(r.text, /LOCATION/);
    assert.doesNotMatch(r.text, /a confirmar/);
    assert.match((await t.req('/agenda/2.ics')).text, /SUMMARY:.*\(a confirmar\)/);
    const l = await t.req(`/agenda/1.ics?local=${slug}`);
    assert.match(l.text, /LOCATION:Bar do Teste\\, Rua dos Testes\\, 123\\, Campinas\/SP/);
    assert.match(l.text, new RegExp(`/toca/${slug}`));
    assert.equal((await t.req('/agenda/999.ics')).status, 404);
    assert.equal((await t.req('/agenda/1.ics?local=nao-existe')).status, 404);
  } finally { await t.close(); }
});

test('lotação: lotado sem botão de entrar, /g/ leva ao próximo, 409 sem próximo', async () => {
  const t = await start();
  try {
    const cookie = await t.login();
    const g = t.app.store.groups;
    const base = { type: 'regiao', modality_id: 'cs2', uf: 'SP', status: 'aprovado', source: 'manual' };
    const a = g.insert({ ...base, name: 'Zona Sul A', invite_url: 'https://chat.whatsapp.com/AAAA', capacity: 10, members_count: 10 });
    const b = g.insert({ ...base, name: 'Zona Sul B', invite_url: 'https://chat.whatsapp.com/BBBB', capacity: 10, members_count: 3 });
    g.insert({ ...base, name: 'Outra UF', uf: 'RJ', invite_url: 'https://chat.whatsapp.com/CCCC' });
    const list = (await t.req('/api/groups?tipo=regiao')).json;
    const ga = list.find((x) => x.slug === a.slug), gb = list.find((x) => x.slug === b.slug);
    assert.deepEqual([ga.full, ga.link, ga.next_link], [true, null, `/g/${b.slug}`]);
    assert.deepEqual([gb.full, gb.link], [false, `/g/${b.slug}`]);
    assert.ok(list.every((x) => !/lotado/i.test(x.name)), 'nunca escreve "lotado" no nome');
    const r = await t.req(`/g/${a.slug}`);
    assert.deepEqual([r.status, r.headers.get('location')], [302, `/g/${b.slug}`]);
    assert.equal((await t.req(`/g/${b.slug}`)).headers.get('location'), 'https://chat.whatsapp.com/BBBB');
    // B marcado lotado à mão: A fica sem próximo.
    assert.equal((await t.req(`/api/admin/groups/${b.id}`, { method: 'PATCH', cookie, body: { full: true } })).status, 200);
    assert.equal((await t.req(`/g/${a.slug}`)).status, 409);
    assert.equal((await t.req('/api/groups?tipo=regiao')).json.find((x) => x.slug === a.slug).next_link, null);
    // Importação CSV aceita capacidade e membros.
    const imp = await t.req('/api/admin/groups/import', { method: 'POST', cookie, body: { csv: 'name,type,invite_url,status,capacity,members_count\nGrupo Cheio,torcida,https://chat.whatsapp.com/DDDD,aprovado,5,7\n' } });
    assert.equal(imp.json.created, 1);
    assert.equal((await t.req('/api/groups?tipo=torcida')).json.find((x) => x.name === 'Grupo Cheio').full, true);
  } finally { await t.close(); }
});

test('"o link não funciona": 1 por grupo por IP por dia, 10 por IP por hora, pausa no limiar', async () => {
  const t = await start({ trustProxy: true });
  try {
    const cookie = await t.login();
    await t.req('/api/admin/points-config', { method: 'PUT', cookie, body: { group_report_threshold: 3 } });
    const g = t.app.store.groups;
    const mk = (i) => g.insert({ name: 'Grupo Teste ' + i, type: 'torcida', status: 'aprovado', source: 'manual', invite_url: 'https://chat.whatsapp.com/R' + i });
    const groups = Array.from({ length: 12 }, (_, i) => mk(i));
    const rep = (slug, ip, reason) => t.req(`/api/groups/${slug}/report`, { method: 'POST', headers: { 'x-forwarded-for': ip }, body: { reason } });
    const target = groups[0];
    assert.equal((await rep(target.slug, '10.0.0.1', 'expirou')).status, 201);
    assert.equal((await rep(target.slug, '10.0.0.1')).status, 429, 'mesmo IP, mesmo grupo, mesmo dia');
    assert.equal((await rep(target.slug, '10.0.0.2')).json.paused, false);
    const third = await rep(target.slug, '10.0.0.3');
    assert.equal(third.json.paused, true);
    assert.equal(t.app.store.db.prepare('SELECT status FROM groups WHERE id = ?').get(target.id).status, 'pausado');
    assert.ok(t.app.store.auditLog().some((l) => l.action === 'group.auto_pause' && l.target === String(target.id)));
    assert.equal((await t.req(`/g/${target.slug}`)).status, 404);
    // 10 por IP por hora.
    for (let i = 1; i <= 10; i++) assert.equal((await rep(groups[i].slug, '10.0.0.9')).status, 201);
    assert.equal((await rep(groups[11].slug, '10.0.0.9')).status, 429);
    // Admin vê a contagem e zera.
    const row = (await t.req('/api/admin/groups', { cookie })).json.find((x) => x.id === target.id);
    assert.equal(row.reports_open, 3);
    assert.equal((await t.req(`/api/admin/groups/${target.id}/reports`, { method: 'DELETE', cookie, body: {} })).json.cleared, 3);
    assert.equal((await t.req('/api/admin/groups', { cookie })).json.find((x) => x.id === target.id).reports_open, 0);
    assert.ok(!t.app.store.db.prepare('SELECT ip_hash FROM group_reports').all().some((r) => r.ip_hash.includes('10.0.0')), 'só o hash do IP');
    assert.equal((await t.req('/api/groups/nao-existe/report', { method: 'POST', body: {} })).status, 404);
  } finally { await t.close(); }
});
