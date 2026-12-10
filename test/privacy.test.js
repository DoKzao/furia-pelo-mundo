'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { start, venueBody, fanBody } = require('./_helpers');
const { makeToken } = require('../src/checkin');

const SURNAMES = ['Sobrenomeunico', 'Outrosobrenome', 'Terceirosobrenome', 'Quartosobrenome', 'Quintosobrenome', 'Sextosobrenome'];
const PHONE_FRAGMENTS = ['988776655', '98877-6655', '977665544', '97766-5544', '966554433', '955443322', '900000000', '944332211', '944332212', '944332219'];
// Fase 3: sinal ao vivo e links de convite nunca em rota pública.
const FIELD_NAMES = ['signal_url', 'signal_password', 'invite_url']; // código JS estático pode citar o nome do campo
const SECRETS = ['SINALSECRETO', 'SenhaDoSinal', 'ObsDoSinal', 'signal_url', 'signal_password', 'PENDENTEcodigo123', 'APROVADOcodigo456', 'invite_url', 'EXEMPLO000000', 'password_hash', 'SenhaDoTorcedor9'];

test('rotas públicas nunca expõem telefone nem sobrenome', async () => {
  const clock = Date.parse('2026-12-11T12:30:00Z'); // durante o jogo 1: check-in aberto
  const t = await start({ now: () => clock, checkinSecret: 's' });
  try {
    const cookie = await t.login();
    const c = await t.req('/api/venues', { method: 'POST', body: venueBody({ host: { ...venueBody().host, contact_public: true } }) });
    const id = (await t.req('/api/admin/venues?status=pendente', { cookie })).json[0].id;
    await t.req('/api/admin/venues/' + id, { method: 'PATCH', body: { status: 'aprovado', group_url: 'https://chat.whatsapp.com/xyz' }, cookie });
    const slug = c.json.slug;
    const r1 = await t.req('/api/rsvp', { method: 'POST', body: { venue: slug, match_id: 1, age_decl: 'maior', fan: fanBody() } });
    const r2 = await t.req('/api/rsvp', { method: 'POST', body: { venue: slug, match_id: 2, status: 'talvez', age_decl: 'maior',
      fan: fanBody({ name: 'Joana Terceirosobrenome', whatsapp: '+55 31 96655-4433', city: 'Belo Horizonte', uf: 'MG' }) } });
    assert.equal(r1.status, 200); assert.equal(r2.status, 200);
    const demo = (await t.req('/api/venues')).json.find((v) => v.is_demo).slug;
    // Fase 2: check-in, convite, pino visível e link do capitão.
    const sid = t.app.store.db.prepare('SELECT s.id FROM screenings s JOIN venues v ON v.id = s.venue_id WHERE v.slug = ? AND s.match_id = 1').get(slug).id;
    const qr = makeToken('s', sid, clock).token;
    const ck1 = await t.req('/api/checkin', { method: 'POST', body: { token: qr, fan_token: r1.json.fan_token } });
    const ck2 = await t.req('/api/checkin', { method: 'POST', body: { token: qr, age_decl: 'maior',
      fan: fanBody({ name: 'Pedro Quartosobrenome', whatsapp: '(41) 95544-3322', city: 'Curitiba', uf: 'PR', invite: r1.json.fan.invite_code, consent_map: true }) } });
    assert.equal(ck1.status, 200); assert.equal(ck2.status, 200);
    await t.req('/api/me/pin', { method: 'PUT', body: { visible: true }, headers: { 'x-fan-token': r1.json.fan_token } });
    const link = (await t.req(`/api/admin/venues/${id}/host-link`, { method: 'POST', body: {}, cookie })).json.url;
    assert.ok(link.includes('#t='));
    // Fase 3: sinal ao vivo, grupo pendente e grupo aprovado (convites e indicador nunca públicos).
    await t.req(`/api/admin/screenings/${sid}/signal`, { method: 'PATCH', cookie, body: { signal_type: 'vmix_call', signal_url: 'https://vmix.example/call/SINALSECRETO',
      signal_password: 'SenhaDoSinal', signal_tech: 'Tecnico Quintosobrenome', signal_test: 'ok', signal_notes: 'ObsDoSinal' } });
    const gp = (code, extra = {}) => ({ name: 'Grupo Zona ' + code[0], type: 'regiao', language: 'pt', uf: 'SP', invite_url: 'https://chat.whatsapp.com/' + code,
      admin_declared: true, rules_accepted: true, submitter: { name: 'Rita Sextosobrenome', whatsapp: '(11) 94433-2211', consent_data: true }, ...extra });
    assert.equal((await t.req('/api/groups', { method: 'POST', body: gp('PENDENTEcodigo123') })).status, 201);
    assert.equal((await t.req('/api/groups', { method: 'POST', body: gp('APROVADOcodigo456', { submitter: { name: 'Rita Sextosobrenome', whatsapp: '(11) 94433-2212', consent_data: true } }) })).status, 201);
    const gid = t.app.store.db.prepare("SELECT id FROM groups WHERE invite_url LIKE '%APROVADO%'").get().id;
    await t.req('/api/admin/groups/' + gid, { method: 'PATCH', cookie, body: { status: 'aprovado', venue_id: slug } });

    const routes = ['/', '/cadastrar', '/admin', '/healthz', `/toca/${slug}`, `/toca/${demo}`,
      '/api/config', '/api/modalities', '/api/matches', '/api/matches?modality=cs2', '/api/venues', '/api/venues?match=1', '/api/venues?match=2',
      `/api/venues/${slug}`, `/api/venues/${demo}`, '/api/stats', '/api/stats?match=1', '/api/municipios?q=sao', '/api/admin/session',
      '/ranking', '/eu', '/capitao', `/c/${qr}`, '/api/pins',
      '/grupos', '/overlay', '/overlay?jogo=1&lado=esq', '/api/overlay', '/api/overlay?jogo=1', '/api/overlay?jogo=2', '/api/groups',
      '/api/groups?tipo=regiao&uf=SP', '/api/groups?q=Grupo', '/api/groups?idioma=en', '/api/geo/br-ufs',
      // Lote 4A
      '/perto', '/cidade/sp/campinas', '/cidade/mg/belo-horizonte', '/api/cidade/sp/campinas', '/api/cidade/sp/campinas?frente=esports', '/api/cidade/mg/belo-horizonte?frente=futebol',
      '/api/perto?lat=-22.9&lng=-47.06', '/api/perto?frente=futebol&lat=-22.9&lng=-47.06', '/api/perto?city=Campinas&uf=SP',
      `/api/venues/${slug}/ranking`, `/api/venues/${slug}/ranking?period=match&match=1`, `/api/venues/${slug}?frente=esports`, `/api/venues/${slug}?frente=futebol`,
      '/api/venues?frente=esports', '/api/venues?frente=futebol&match=1', '/api/stats?frente=esports', '/api/matches?frente=futebol', '/api/modalities?frente=esports',
      '/api/groups?frente=esports', '/api/overlay?frente=futebol', '/overlay?qr=1&frente=esports', '/agenda/1.ics', `/agenda/1.ics?local=${slug}`, `/falar/${slug}`];
    for (const tab of ['venues', 'cities', 'states', 'inviters']) for (const mode of ['total', 'prop']) {
      routes.push(`/api/ranking?tab=${tab}&mode=${mode}`, `/api/ranking?tab=${tab}&mode=${mode}&period=match&match=1`,
        `/api/ranking?tab=${tab}&mode=${mode}&period=championship&championship=${encodeURIComponent('PGL Major Singapore 2026')}`);
    }
    // Lote 6F-2: telão e controle (cascas públicas; dados só com sessão do admin ou link do evento), celular de quem fez check-in, "Meus prêmios".
    routes.push(`/telao/${sid}`, `/telao/${sid}/controle`, `/api/telao/${sid}/tela`, `/api/telao/${sid}/controle`, `/api/telao/${sid}/eu`, '/api/me/premios');
    const responses = [];
    for (const p of routes) responses.push([p, await t.req(p)]);
    responses.push(['/api/telao/eu', await t.req(`/api/telao/${sid}/eu`, { headers: { 'x-fan-token': r1.json.fan_token } })]);
    responses.push(['/api/me/premios', await t.req('/api/me/premios', { headers: { 'x-fan-token': r1.json.fan_token } })]);
    responses.push(['/api/me', await t.req('/api/me', { headers: { 'x-fan-token': r1.json.fan_token } })]);
    responses.push(['/api/me 2', await t.req('/api/me', { headers: { 'x-fan-token': ck2.json.fan_token } })]);
    const vote = await t.req('/api/votos', { method: 'POST', body: { frente: 'esports', city: 'Campinas', uf: 'SP', fan: fanBody({ name: 'Lia Quintosobrenome', whatsapp: '(11) 94433-2219' }) } });
    assert.equal(vote.status, 200);
    responses.push(['POST /api/votos', vote], ['POST /api/votos 2', await t.req('/api/votos', { method: 'POST', body: { frente: 'futebol', city: 'Campinas', uf: 'SP', fan_token: r1.json.fan_token } })]);
    const report = await t.req(`/api/groups/${t.app.store.db.prepare("SELECT slug FROM groups WHERE invite_url LIKE '%APROVADO%'").get().slug}/report`, { method: 'POST', body: { reason: 'expirou' } });
    assert.equal(report.status, 201);
    responses.push(['POST report', report]);
    // Ranking por Toca com torcedor oculto: sem nome.
    await t.req('/api/me/rankings', { method: 'PUT', body: { visible: false }, headers: { 'x-fan-token': ck2.json.fan_token } });
    const toca = (await t.req(`/api/venues/${slug}/ranking`)).json.rows;
    assert.ok(toca.some((r) => r.anonymous && r.name === null) && toca.some((r) => r.name === 'Mariana'));
    responses.push(['ranking por Toca com oculto', await t.req(`/api/venues/${slug}/ranking`)]);
    // Lote 4B: missões, sorteio publicado, temporada encerrada (pódio), palpites agregados.
    const defs = (await t.req('/api/admin/missions?match=1', { cookie })).json.defaults;
    assert.equal((await t.req('/api/admin/missions', { method: 'POST', cookie, body: { match_id: 1, missions: defs } })).status, 201);
    const rf = await t.req('/api/admin/raffles', { method: 'POST', cookie, body: { match_id: 1, count: 5 } });
    assert.equal(rf.status, 201);
    await t.req(`/api/admin/raffles/${rf.json.id}`, { method: 'PATCH', cookie, body: { published: true } });
    for (const p of ['/api/ranking?tab=venues&period=season&frente=esports', '/api/ranking?tab=inviters&period=season&frente=esports',
      `/api/venues/${slug}/ranking?period=season&frente=esports`, '/api/missions?frente=esports', '/api/missions?match=1', '/api/predictions/1',
      `/api/raffles/${rf.json.id}`, `/sorteio/${rf.json.id}`]) responses.push([p, await t.req(p)]);
    responses.push(['/api/missions com token', await t.req('/api/missions?match=1', { headers: { 'x-fan-token': r1.json.fan_token } })]);
    assert.equal((await t.req('/api/admin/seasons/1/close', { method: 'POST', cookie, body: {} })).status, 200);
    for (const p of ['/temporadas', '/api/seasons', '/api/seasons?frente=esports', `/api/venues/${slug}`, '/api/cidade/sp/campinas?frente=esports',
      '/api/venues?frente=esports', '/api/ranking?tab=venues&frente=esports']) responses.push([p, await t.req(p)]);
    responses.push(['/api/me após temporada', await t.req('/api/me?frente=esports', { headers: { 'x-fan-token': r1.json.fan_token } })]);
    assert.ok((await t.req(`/api/raffles/${rf.json.id}`)).json.winners.some((w) => w.name === 'Mariana S.'));
    // /falar: o número só no Location.
    const falar = await t.req(`/falar/${slug}`);
    assert.equal(falar.status, 302);
    assert.match(falar.headers.get('location'), /^https:\/\/wa\.me\/5521977665544\?text=/);
    // Lote 4C: foto aprovada, caravana com contato, avaliações (5+, com comentário), oferta do parceiro aprovada.
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 8, 0x45, 0x78, 0x69, 0x66, 0, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 1, 2, 0xff, 0xd9]);
    const ph = await t.req('/api/photos', { method: 'POST', headers: { 'x-fan-token': r1.json.fan_token }, body: { venue: slug, match_id: 1, consent: true, data: 'data:image/jpeg;base64,' + jpg.toString('base64') } });
    assert.equal(ph.status, 201, ph.text);
    await t.req('/api/admin/photos/' + ph.json.id, { method: 'PATCH', cookie, body: { status: 'aprovada' } });
    const car = await t.req('/api/caravans', { method: 'POST', headers: { 'x-fan-token': r1.json.fan_token }, body: { frente: 'esports', match_id: 2, city: 'Campinas', uf: 'SP',
      departure_point: 'Praça Central', departure_at: '2026-12-12T08:00:00Z', destination: 'Bar do Teste', seats: 10, contact_public: true } });
    assert.equal(car.status, 201, car.text);
    await t.req('/api/admin/caravans/' + car.json.id, { method: 'PATCH', cookie, body: { status: 'aprovada' } });
    const db = t.app.store.db, fid = (tk) => db.prepare('SELECT id FROM fans WHERE token_hash = ?').get(require('../src/util').hashToken(tk)).id;
    const vrow = db.prepare('SELECT id FROM venues WHERE slug = ?').get(slug);
    for (const [tk, m] of [[r1, 1], [r1, 2], [r1, 3], [ck2, 1], [ck2, 2]]) {
      const sc = db.prepare('SELECT id FROM screenings WHERE venue_id = ? AND match_id = ?').get(vrow.id, m).id;
      db.prepare("INSERT INTO reviews (fan_id, screening_id, venue_id, match_id, rating, again, comment, created_at, updated_at) VALUES (?, ?, ?, ?, 4, 1, 'ComentarioSecreto', 'x', 'x')")
        .run(fid(tk.json.fan_token), sc, vrow.id, m);
    }
    db.prepare("UPDATE venues SET partner_offer = 'Combo', partner_offer_until = '2030-01-01', partner_status = 'aprovado' WHERE id = ?").run(vrow.id);
    const pubReview = (await t.req(`/api/venues/${slug}`)).json.reviews;
    assert.deepEqual(pubReview, { avg: 4, total: 5 });
    const lote4c = ['/caravanas', '/api/caravans', '/api/caravans?frente=esports&uf=SP', '/api/caravans?match=2', `/api/venues/${slug}/photos`, `/api/venues/${slug}/photos?offset=0`,
      `/api/venues/${slug}`, '/api/venues', '/api/venues?match=1', '/api/cidade/sp/campinas?frente=esports', `/kit/${slug}`, `/kit/${slug}/relatorio`, `/api/kit/${slug}`,
      `/api/kit/${slug}/relatorio`, (await t.req(`/api/venues/${slug}/photos`)).json.photos[0].url];
    for (const p of lote4c) responses.push([p, await t.req(p)]);
    responses.push(['POST /api/photos', ph], ['POST /api/caravans', car], ['POST photo report', await t.req(`/api/photos/${ph.json.id}/report`, { method: 'POST', body: {} })]);
    for (const p of lote4c) assert.ok(!(await t.req(p)).text.includes('ComentarioSecreto'), `${p} expõe comentário de avaliação`);
    assert.equal((await t.req('/api/caravans')).json[0].organizer, 'Mariana');
    const carGo = await t.req(`/caravana/${car.json.id}/falar`);
    assert.equal(carGo.status, 302);
    assert.match(carGo.headers.get('location'), /^https:\/\/wa\.me\/5511988776655\?text=/);
    // Lote 5B: fórum (tópico com telefone no texto, resposta, curtida, enquete da organização, denúncia, bloqueio).
    const fh = (tk) => ({ 'x-fan-token': tk.json.fan_token });
    const ft = await t.req('/api/forum/topics', { method: 'POST', headers: fh(r1), body: { frente: 'esports', tag: 'encontro', venue: slug, match_id: 1,
      title: 'Vamos juntos? 11 98877-6655', body: 'Chama no (11) 98877-6655 ou chat.whatsapp.com/APROVADOcodigo456' } });
    assert.equal(ft.status, 201, ft.text);
    const fr = await t.req(`/api/forum/topics/${ft.json.id}/replies`, { method: 'POST', headers: fh(ck2), body: { body: 'Bora! +55 41 95544-3322' } });
    assert.equal(fr.status, 201, fr.text);
    const fp = await t.req('/api/admin/forum/topics', { method: 'POST', cookie, body: { frente: 'esports', tag: 'ideia', kind: 'enquete', title: 'Enquete oficial', body: 'Vote', options: ['A', 'B'] } });
    await t.req(`/api/forum/topics/${fp.json.id}/vote`, { method: 'POST', headers: fh(r1), body: { option_id: (await t.req(`/api/forum/topics/${fp.json.id}`)).json.topic.poll.options[0].id } });
    const forumResp = [['POST /api/forum/topics', ft], ['POST replies', fr],
      ['POST like', await t.req('/api/forum/like', { method: 'POST', headers: fh(ck2), body: { type: 'topic', id: ft.json.id } })],
      ['POST report', await t.req('/api/forum/report', { method: 'POST', headers: fh(ck2), body: { type: 'topic', id: ft.json.id, reason: 'spam' } })]];
    for (const p of ['/forum', `/forum/t/${ft.json.id}`, '/api/forum', '/api/forum?frente=esports', `/api/forum?local=${slug}`, '/api/forum?jogo=1', '/api/forum?uf=SP&ibge=3509502',
      `/api/forum/topics/${ft.json.id}`, `/api/forum/topics/${fp.json.id}`]) forumResp.push([p, await t.req(p)]);
    for (const tk of [r1, ck2]) {
      forumResp.push([`/api/forum com token`, await t.req('/api/forum', { headers: fh(tk) })], ['/api/me/forum', await t.req('/api/me/forum', { headers: fh(tk) })],
        [`/api/forum/topics com token`, await t.req(`/api/forum/topics/${ft.json.id}`, { headers: fh(tk) })], ['enquete com token', await t.req(`/api/forum/topics/${fp.json.id}`, { headers: fh(tk) })]);
    }
    for (const [p, r] of forumResp) {
      assert.doesNotMatch(r.text, /"fan_id"|fan_token_hash|token_hash/, `${p} expõe id ou token do torcedor`);
      assert.ok(!r.text.includes(r1.json.fan_token) && !r.text.includes(ck2.json.fan_token), `${p} expõe token`);
    }
    assert.equal((await t.req(`/api/forum/topics/${ft.json.id}`)).json.topic.author.name, 'Mariana');
    responses.push(...forumResp);
    // Lote 6A: torcida criada (Capitão com sobrenome e telefone), aprovada, com membros, sede e solicitação de entrada na fila.
    const tcr = await t.req('/api/torcidas', { method: 'POST', body: { name: 'Bonde Privado', city: 'Campinas', uf: 'SP', fronts: ['esports'], seat: slug,
      captain: { name: 'Rita Sextosobrenome', whatsapp: '(11) 94433-2212', consent_data: true } } });
    assert.equal(tcr.status, 201, tcr.text);
    const tid = t.app.store.db.prepare('SELECT id FROM collectives WHERE slug = ?').get(tcr.json.slug).id;
    await t.req('/api/admin/torcidas/' + tid, { method: 'PATCH', cookie, body: { status: 'aprovado', organizada: true, tags: ['Zona Sul'], declared_members: 7777 } });
    const tj1 = await t.req(`/api/torcidas/${tcr.json.slug}/entrar`, { method: 'POST', headers: fh(r1), body: { oficial: true } });
    const tj2 = await t.req(`/api/torcidas/${tcr.json.slug}/entrar`, { method: 'POST', headers: fh(ck2), body: { oficial: false } });
    assert.equal(tj1.status, 200, tj1.text); assert.equal(tj2.status, 200, tj2.text);
    // Lote 6A, ajuste 2: página própria da {organizada} (lema, apresentação, redes, avisos com telefone, feito; um aviso oculto pelo admin).
    const capId = t.app.store.db.prepare('SELECT id FROM captains WHERE collective_id = ?').get(tid).id;
    const ch = { 'x-host-token': new URL((await t.req(`/api/admin/torcidas/capitaes/${capId}/link`, { method: 'POST', cookie, body: {} })).json.url).hash.slice(3) };
    const pgw = await t.req('/api/host/torcida/pagina', { method: 'PUT', headers: ch, body: { motto: 'Lema do Bonde', about: 'Fale no (11) 94433-2212 ou rita@bonde.com',
      socials: { instagram: 'https://instagram.com/bonde' } } });
    assert.equal(pgw.status, 200, pgw.text);
    assert.equal((await t.req('/api/host/torcida/avisos', { method: 'POST', headers: ch, body: { body: 'Chama no +55 11 94433-2212' } })).status, 201);
    const hid = await t.req('/api/host/torcida/avisos', { method: 'POST', headers: ch, body: { body: 'AvisoOcultoSecreto' } });
    await t.req(`/api/admin/torcidas/avisos/${hid.json.id}`, { method: 'PATCH', cookie, body: { status: 'oculto' } });
    assert.equal((await t.req('/api/host/torcida/feitos', { method: 'POST', headers: ch, body: { title: 'Campeões do bairro', month: '2026-11' } })).status, 201);
    const treq = await t.req('/api/torcidas/solicitacao', { method: 'POST', body: { name: 'Torcida Que Chega', city: 'Campinas', uf: 'SP', members: 7777, where: 'Bar Secretoda Esquina',
      message: 'MensagemSecreta', responsible: { name: 'Rita Sextosobrenome', whatsapp: '(11) 94433-2211', consent_data: true } } });
    assert.equal(treq.status, 201, treq.text);
    const tcResp = [['POST /api/torcidas', tcr], ['POST entrar', tj1], ['POST entrar 2', tj2], ['POST solicitacao', treq]];
    for (const p of ['/torcidas', '/torcidas/criar', `/torcida/${tcr.json.slug}`, '/api/torcidas', '/api/torcidas?organizada=1', '/api/torcidas?tag=Zona%20Sul',
      '/api/torcidas?frente=esports&uf=SP&q=bonde', `/api/torcidas/${tcr.json.slug}`, `/api/torcidas/${tcr.json.slug}?frente=esports`, `/api/venues/${slug}`, '/api/venues']) tcResp.push([p, await t.req(p)]);
    for (const tk of [r1, ck2]) tcResp.push(['torcida com token', await t.req(`/api/torcidas/${tcr.json.slug}`, { headers: fh(tk) })], ['/api/me com torcida', await t.req('/api/me', { headers: fh(tk) })]);
    for (const [p, r] of tcResp) {
      assert.doesNotMatch(r.text, /"fan_id"|token_hash|declared_members|7777|MensagemSecreta|Secretoda|"whatsapp"|captain_id|AvisoOcultoSecreto|rita@bonde/, `${p} expõe dado interno da torcida`);
      assert.ok(!r.text.includes(r1.json.fan_token) && !r.text.includes(ck2.json.fan_token), `${p} expõe token`);
    }
    assert.deepEqual((await t.req(`/api/torcidas/${tcr.json.slug}`)).json.leaders, [{ name: 'Rita', role: 'lider' }]);
    const tpage = (await t.req(`/api/torcidas/${tcr.json.slug}`)).json.page;
    assert.equal(tpage.motto, 'Lema do Bonde'); assert.equal(tpage.posts.length, 1); assert.equal(tpage.feats.length, 1);
    assert.deepEqual((await t.req(`/api/venues/${slug}`)).json.torcidas.map((x) => x.name), ['Bonde Privado']);
    responses.push(...tcResp);
    // Lote 6B-1: grupos com série, tags e torcida; sincronização; "quero apoiar" (negócio, responsável e telefone nunca em público).
    db.prepare("UPDATE groups SET series = 'zona', series_order = 1, tags = 'Zona Leste', collective_id = ? WHERE id = ?").run(tid, gid);
    const sec = t.app.store.groups.insert({ name: 'Grupo Zona #2', type: 'regiao', uf: 'SP', invite_url: 'https://chat.whatsapp.com/APROVADOcodigo456b', status: 'aprovado', sendflow_id: 'sf-priv-1' });
    db.prepare("UPDATE groups SET series = 'zona', series_order = 2, members_count = 77 WHERE id = ?").run(sec.id);
    assert.equal((await t.req('/api/admin/groups/sync', { method: 'POST', cookie, body: { complete: false, items: [{ sendflow_id: 'sf-priv-1', name: 'Grupo Zona #2', members_count: 80,
      invite_url: 'https://chat.whatsapp.com/APROVADOcodigo456c' }] } })).status, 200);
    const ap = await t.req('/api/apoios', { method: 'POST', body: { business: 'NegocioSecretoLtda', category: 'bebidas', city: 'Campinas', uf: 'SP', forms: ['desconto'],
      message: 'MensagemDoApoio', responsible: { name: 'Lia Quintosobrenome', whatsapp: '(11) 94433-2219' }, site: 'https://negocio.example', consent: true, torcida: tcr.json.slug } });
    assert.equal(ap.status, 201, ap.text);
    const apResp = [['POST /api/apoios', ap]];
    for (const p of ['/apoiar', `/apoiar?torcida=${tcr.json.slug}`, `/apoiar?toca=${slug}`, '/api/groups/indices', '/api/groups/indices?frente=esports', '/api/groups?jogo=cs2',
      '/api/groups?uf=SP', '/api/groups?cidade=Campinas&uf=SP', '/api/groups?idioma=pt', `/api/groups?torcida=${tcr.json.slug}`, '/api/groups?tag=Zona%20Leste', '/api/groups?tipo=evento',
      '/api/groups?partida=1', '/grupos?uf=SP', `/api/venues/${slug}`, `/api/torcidas/${tcr.json.slug}`, '/api/config', '/torcidas', '/eu', '/g/serie/zona']) apResp.push([p, await t.req(p)]);
    // O painel do Capitão vê o sinal do próprio local (fora da varredura geral), mas nunca o apoio.
    const hostResp = await t.req('/api/host', { headers: ch });
    for (const [p, r] of [...apResp, ['/api/host com apoio', hostResp]]) assert.doesNotMatch(r.text, /NegocioSecreto|MensagemDoApoio|negocio\.example|support_leads|responsible|Quintosobrenome|944332219/, `${p} expõe dado do apoio`);
    assert.ok((await t.req('/api/groups')).json.some((g) => g.kind === 'serie' && g.count === 2), 'série com 2 aprovados vira um cartão');
    responses.push(...apResp);
    // Lote 6C: cadastro no "Eu" (com "perto de você"), cadastrar meu grupo (com grupo fora do diretório), jornada e eventos.
    const f6 = await t.req('/api/fans', { method: 'POST', body: { name: 'Gabi Sextosobrenome', whatsapp: '(11) 90000-0000', city: 'Campinas', uf: 'SP', age_decl: 'maior',
      games: ['cs2'], email: 'torcida@teste.com.br', consent_data: true, consent_map: true } });
    assert.equal(f6.status, 201, f6.text);
    const g6 = await t.req('/api/torcidas', { method: 'POST', body: { name: 'Grupo Seis C', scope: 'estadual', uf: 'SP', games: ['cs2'],
      group: { invite_url: 'https://chat.whatsapp.com/PRIVADO6Ccodigo', public: false, admin_declared: true }, captain: { name: 'Rita Sextosobrenome', whatsapp: '(11) 94433-2211', consent_data: true } } });
    assert.equal(g6.status, 201, g6.text);
    const r6 = [['POST /api/fans', f6], ['POST /api/torcidas (6C)', g6]];
    for (const p of ['/api/eventos', '/api/eventos?uf=SP&jogo=cs2', '/api/eventos?origem=torcida&tipo=caravana', '/eventos', '/grupos/cadastrar', '/torcidas/criar', '/torcidas/jornada',
      '/api/torcidas?jogo=cs2', '/api/modalities', `/api/torcidas/${tcr.json.slug}`, `/api/venues/${slug}`,
      // Lote 6D: página de entrada, mapa em /mapa, Comunidades (rotas novas) e "Divulgar meu grupo".
      '/inicio', '/mapa', '/api/landing', '/api/landing?frente=esports', '/comunidades', '/comunidades/criar', '/comunidades/trazer', '/comunidades/jornada',
      `/comunidade/${tcr.json.slug}`, '/api/venues?frente=esports', '/api/perto?city=Campinas&uf=SP',
      // Lote 6E-2: atendimento (as mensagens só no admin; ver também test/lote6e2.test.js).
      '/ajuda', '/ajuda?assunto=toca',
      // Lote 6F-1: leitor de QR e "meus jogos nesta Toca" (sem token: vazio; ver também test/lote6f1.test.js).
      '/checkin', `/api/me/toca/${slug}`]) r6.push([p, await t.req(p)]);
    r6.push(['/api/me/toca com token', await t.req(`/api/me/toca/${slug}`, { headers: { 'x-fan-token': r1.json.fan_token } })]);
    // Lote 6F-3: senha (criar, entrar com telefone + senha, erro) nunca volta em resposta (ver também test/lote6f3.test.js).
    r6.push(['POST /api/me/senha', await t.req('/api/me/senha', { method: 'POST', headers: { 'x-fan-token': r1.json.fan_token }, body: { password: 'SenhaDoTorcedor9' } })]);
    r6.push(['POST /api/entrar/senha', await t.req('/api/entrar/senha', { method: 'POST', body: { whatsapp: fanBody().whatsapp, password: 'SenhaDoTorcedor9' } })]);
    r6.push(['POST /api/entrar/senha erro', await t.req('/api/entrar/senha', { method: 'POST', body: { whatsapp: fanBody().whatsapp, password: 'SenhaDoTorcedor9x' } })]);
    r6.push(['/api/me com senha', await t.req('/api/me', { headers: { 'x-fan-token': r1.json.fan_token } })]);
    for (const tk of [f6.json.fan_token, r1.json.fan_token]) r6.push(['/api/me com perto', await t.req('/api/me?frente=esports', { headers: { 'x-fan-token': tk } })]);
    assert.ok(r6.at(-1)[1].json.perto.fans_in_city >= 2, 'perto: só a contagem');
    // Lote 6G: "Leve a FURIA pro seu bar" (3 bares em Campinas: o agregado aparece, sem nome do bar nem quem indicou) e páginas do futebol.
    const r6g = [];
    for (const bar of ['BarSecretoUm', 'BarSecretoDois', 'BarSecretoTres']) {
      const rb = await t.req('/api/indicar-bar', { method: 'POST', body: { bar_name: bar, city: 'Campinas', uf: 'SP', link: '@perfilsecreto', regular: true,
        name: 'Duda Indicasobrenome', whatsapp: '(11) 94433-2288', consent: true, front: 'esports' } });
      assert.equal(rb.status, 201, rb.text);
      r6g.push(['POST /api/indicar-bar', rb]);
    }
    for (const p of ['/indicar-bar', '/api/indicar-bar/cidades', '/api/indicar-bar/cidades?frente=esports', '/?frente=futebol', '/api/landing?frente=futebol',
      '/api/groups?frente=futebol', '/api/groups/indices?frente=futebol', '/grupos?frente=futebol']) r6g.push([p, await t.req(p)]);
    assert.equal(r6g.find(([p]) => p === '/api/indicar-bar/cidades')[1].json[0].bares, 3);
    for (const [p, r] of r6g) assert.doesNotMatch(r.text, /BarSecreto|perfilsecreto|Indicasobrenome|944332288|tipster|bar_key|ip_hash/, `${p} expõe dado da indicação`);
    r6.push(...r6g);
    for (const [p, r] of r6) assert.doesNotMatch(r.text, /PRIVADO6C|Grupo Seis C|"whatsapp"|token_hash/, `${p} expõe dado do cadastro 6C`);
    responses.push(...r6);
    responses.push(['POST /api/rsvp', r1], ['POST /api/rsvp 2', r2], ['POST /api/venues', c], ['POST /api/checkin', ck1], ['POST /api/checkin 2', ck2]);
    const inviters = (await t.req('/api/ranking?tab=inviters')).json.rows;
    assert.deepEqual(inviters.map((r) => r.name), ['Mariana'], 'ranking de convites só com primeiro nome');
    assert.ok((await t.req('/api/pins')).json.every((p) => Object.keys(p).join() === 'lat,lng'));
    for (const f of fs.readdirSync(path.join(__dirname, '..', 'web', 'js'))) responses.push([f, await t.req('/js/' + f)]);
    // Lote 6E: "Quem esteve aqui" (sem token, com token de quem fez check-in, com token de quem não fez) e e-mail nunca em rota pública.
    for (const [lbl, h] of [['sem token', {}], ['check-in', { 'x-fan-token': r1.json.fan_token }], ['outro', { 'x-fan-token': f6.json.fan_token }]]) {
      responses.push([`/api/venues/${slug}/presenca/1 ${lbl}`, await t.req(`/api/venues/${slug}/presenca/1`, { headers: h })]);
    }

    for (const [p, r] of responses) {
      assert.ok(r.status < 500, `${p} -> ${r.status}`);
      for (const s of SURNAMES) assert.ok(!r.text.includes(s), `${p} expõe sobrenome ${s}`);
      for (const ph of PHONE_FRAGMENTS) assert.ok(!r.text.includes(ph), `${p} expõe telefone ${ph}`);
      assert.doesNotMatch(r.text, /\+\d{12,15}/, `${p} contém número E.164`);
      assert.doesNotMatch(r.text, /@teste\.com\.br/, `${p} expõe e-mail`);
      for (const s of SECRETS) if (!(p.endsWith('.js') && FIELD_NAMES.includes(s))) assert.ok(!r.text.includes(s), `${p} expõe ${s}`);
      assert.doesNotMatch(r.text, /chat\.whatsapp\.com\/[A-Za-z0-9]|whatsapp\.com\/channel\/[A-Za-z0-9]/, `${p} expõe link de convite`);
    }
    const pub = (await t.req(`/api/venues/${slug}`)).json;
    assert.deepEqual(pub.hosts, ['Carlos']);
    assert.match(pub.group_link, /^\/g\//);
    assert.equal((await t.req('/g/' + t.app.store.db.prepare("SELECT slug FROM groups WHERE invite_url LIKE '%PENDENTE%'").get().slug)).status, 404);
  } finally { await t.close(); }
});

test('vocabulário vem do JSON: sem termos fixos no front', () => {
  const dir = path.join(__dirname, '..', 'web');
  const read = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', f), 'utf8'));
  // Termos comuns + termos de cada frente (nome, unidade, unidades, tema).
  const termos = [...Object.values(read('termos.json')), ...Object.values(read('frentes.json')).flatMap((f) => Object.values(f)),
    // Lote 6A: nomes de nível e de status de membro da {coletivo} só no config/torcidas.json.
    ...read('torcidas.json').niveis.map((n) => n.nome), ...Object.values(read('torcidas.json').membro)];
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Palavra inteira, sensível a maiúsculas (rotas como /toca e /capitao não contam).
  const fixed = [...termos, 'Anfitrião', 'Anfitriões', 'Responsável', 'Responsáveis']
    .map((w) => [w, new RegExp(`(?<![\\p{L}])${esc(w)}(?![\\p{L}])`, 'u')]);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.html')).concat(fs.readdirSync(path.join(dir, 'js')).map((f) => 'js/' + f));
  for (const f of files) {
    const txt = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const [w, re] of fixed) assert.doesNotMatch(txt, re, `${f} tem o termo fixo "${w}"`);
  }
});
