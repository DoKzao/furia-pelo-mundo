'use strict';
// Lote 6F-2: confirmados (Eu vou ∪ check-in), check-in sem acompanhantes, telão por watch party, reações/recados, controle (admin e link do
// evento), "Hora do sorteio" com roleta (vencedor no servidor), prêmios com regra automática, trava de compliance, estoque e entrega.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { start, venueBody, fanBody } = require('./_helpers');
const { makeToken } = require('../src/checkin');
const { hashToken } = require('../src/util');
const { embedUrl, cpfOk } = require('../src/telao');
const Roleta = require('../web/js/roleta');

const WEB = path.join(__dirname, '..', 'web');
const read = (...p) => fs.readFileSync(path.join(WEB, ...p), 'utf8');
const BEFORE = Date.parse('2026-12-11T11:30:00Z'); // jogo 1 começa 12:00; check-in aberto (1 h antes)
const CPF = '52998224725';

async function setup(opts = {}) {
  const clock = { t: BEFORE };
  const t = await start({ now: () => clock.t, checkinSecret: 's', rsvpLimit: 1000, publicUrl: 'https://mapa.furia.example', ...opts });
  const cookie = await t.login();
  const db = t.app.store.db;
  const admin = (p, method = 'GET', body) => t.req(p, { method, cookie, body: method === 'GET' ? undefined : body ?? {} });
  async function venue(name, over = {}) {
    const r = await t.req('/api/venues', { method: 'POST', body: venueBody({ name, ...over }) });
    const id = db.prepare('SELECT id FROM venues WHERE slug = ?').get(r.json.slug).id;
    await admin('/api/admin/venues/' + id, 'PATCH', { status: 'aprovado' });
    const link = (await admin(`/api/admin/venues/${id}/host-link`, 'POST')).json.url;
    const sid = db.prepare('SELECT id FROM screenings WHERE venue_id = ? AND match_id = 1').get(id).id;
    return { id, slug: r.json.slug, sid, host: { 'x-host-token': new URL(link).hash.slice(3) } };
  }
  const qr = (sid) => makeToken('s', sid, clock.t).token;
  const fh = (tk) => ({ 'x-fan-token': tk });
  // Check-in presencial pela API (entrada rápida ou cadastro completo).
  async function checkin(v, name, over = {}) {
    const body = over.fan_token ? { token: qr(v.sid), fan_token: over.fan_token }
      : over.full ? { token: qr(v.sid), age_decl: 'maior', fan: fanBody(over.full) } : { token: qr(v.sid), age_decl: 'maior', guest: { name, nick: over.nick, consent_data: true } };
    const r = await t.req('/api/checkin', { method: 'POST', body });
    assert.equal(r.status, 200, r.text);
    return { token: r.json.fan_token || over.fan_token, id: db.prepare('SELECT fan_id FROM checkins WHERE screening_id = ? ORDER BY id DESC LIMIT 1').get(v.sid).fan_id };
  }
  // Muitos check-ins de uma vez (regra de N): direto no banco, como entrada rápida.
  function bulk(v, n, from = 0) {
    const ins = db.prepare("INSERT INTO fans (name, guest, token_hash, invite_code, created_at, consent_data_at) VALUES (?, 1, ?, ?, '2026-12-11T11:00:00Z', '2026-12-11T11:00:00Z')");
    const ck = db.prepare("INSERT INTO checkins (fan_id, screening_id, match_id, at, method) VALUES (?, ?, 1, '2026-12-11T11:40:00Z', 'qr')");
    for (let i = from; i < from + n; i++) ck.run(Number(ins.run(`Pessoa${i} Bulk`, hashToken(`tk-${v.sid}-${i}`), 'c' + v.sid + '-' + i).lastInsertRowid), v.sid);
  }
  // Token do aparelho de quem entrou pelo bulk (para ver o celular do ganhador).
  const bulkToken = (v, fanId) => { const m = /^Pessoa(\d+) /.exec(db.prepare('SELECT name FROM fans WHERE id = ?').get(fanId).name); return m ? `tk-${v.sid}-${m[1]}` : null; };
  const camisa = () => db.prepare("SELECT * FROM prizes WHERE name = 'Camisa oficial FURIA'").get();
  async function readyPrize(stock = 20) {
    const r = await admin('/api/admin/premios/' + camisa().id, 'PATCH', { stock, rules_reviewed: true });
    assert.equal(r.status, 200, r.text);
    return r.json;
  }
  return { t, db, admin, venue, qr, clock, fh, checkin, bulk, bulkToken, camisa, readyPrize, cookie };
}

test('G: confirmados = "Eu vou" ∪ check-in presencial (sem contar duas vezes); comparecimento = check-ins / esse total', async () => {
  const { t, venue, checkin, fh } = await setup();
  try {
    const v = await venue('Bar Uniao');
    const a = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody() } });
    await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody({ name: 'Bia Vou', whatsapp: '(11) 97000-1001', email: 'b@x.com.br' }) } });
    await checkin(v, null, { fan_token: a.json.fan_token }); // disse Eu vou e fez check-in: conta 1 vez
    await checkin(v, 'Caio Direto'); // check-in sem "Eu vou"
    await checkin(v, 'Duda Direta');
    const l = (await t.req('/api/host/games/1/presenca', { headers: v.host })).json;
    assert.equal(l.totals.confirmed, 4);
    assert.equal(l.totals.checkins, 3);
    assert.equal(l.totals.rate, 75);
    const pub = (await t.req(`/api/venues/${v.slug}`)).json.screenings.find((s) => s.match_id === 1 || s.id === 1);
    assert.equal(pub.confirmed, 4, 'página da Toca');
    const host = (await t.req('/api/host', { headers: v.host })).json.games.find((g) => g.id === 1);
    assert.equal(host.confirmed, 4, 'painel');
    assert.equal(host.attendees.length, 4, 'lista do painel inclui quem só fez check-in');
    // Só check-in, ninguém disse "Eu vou": nada de "0 confirmados" / "0%".
    const w = await venue('Bar So Checkin', { host: { name: 'Zeca Outro', whatsapp: '(21) 97766-0009', consent_data: true } });
    await checkin(w, 'Eva Sozinha');
    const l2 = (await t.req('/api/host/games/1/presenca', { headers: w.host })).json;
    assert.deepEqual([l2.totals.confirmed, l2.totals.rate], [1, 100]);
    assert.ok(fh);
  } finally { await t.close(); }
});

test('check-in presencial SEM bloco de acompanhantes; "Eu vou" continua com acompanhantes', async () => {
  assert.doesNotMatch(read('js', 'checkin.js'), /companionsEditor|bindCompanions|companionsFrom/);
  assert.match(read('js', 'common.js'), /companionsEditor/, 'o editor continua no "Eu vou"');
  const { t, venue, qr, db } = await setup();
  try {
    const v = await venue('Bar Sem Acomp');
    const r = await t.req('/api/checkin', { method: 'POST', body: { token: qr(v.sid), age_decl: 'maior', guest: { name: 'Gil Rapido', consent_data: true }, companions: [{ name: 'Ze Junto' }] } });
    assert.equal(r.status, 200, r.text);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM companions').get().n, 0, 'check-in ignora acompanhantes');
    const e = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody(), companions: [{ name: 'Ana Prima' }] } });
    assert.equal(e.status, 200, e.text);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM companions').get().n, 1, '"Eu vou" com acompanhante');
  } finally { await t.close(); }
});

test('transmissão: YouTube/Twitch/Kick → embed certo (Twitch com parent); sem https recusa; telão com e sem stream_url', async () => {
  const yt = 'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1&playsinline=1&rel=0';
  assert.equal(embedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'x.com'), yt);
  assert.equal(embedUrl('https://youtu.be/dQw4w9WgXcQ', 'x.com'), yt);
  assert.equal(embedUrl('https://www.youtube.com/live/dQw4w9WgXcQ?si=abc', 'x.com'), yt);
  assert.equal(embedUrl('https://www.youtube.com/embed/dQw4w9WgXcQ', 'x.com'), yt);
  assert.equal(embedUrl('https://www.twitch.tv/furiatv', 'mapa.furia.example'), 'https://player.twitch.tv/?channel=furiatv&parent=mapa.furia.example&autoplay=true');
  assert.equal(embedUrl('https://www.twitch.tv/videos/123456', 'mapa.furia.example'), 'https://player.twitch.tv/?video=123456&parent=mapa.furia.example&autoplay=true');
  assert.equal(embedUrl('https://kick.com/furia', 'x'), 'https://player.kick.com/furia');
  assert.equal(embedUrl('https://exemplo.org/player?id=9', 'x'), 'https://exemplo.org/player?id=9');
  assert.equal(embedUrl('http://exemplo.org/player', 'x'), null);
  assert.equal(embedUrl('javascript:alert(1)', 'x'), null);
  const { t, admin, venue } = await setup();
  try {
    const v = await venue('Bar Stream');
    let tela = (await admin(`/api/telao/${v.sid}/tela`)).json;
    assert.equal(tela.stream, null, 'sem URL: tela de espera');
    assert.match(tela.qr.url, /^https:\/\/mapa\.furia\.example\/c\//, 'QR do check-in presencial (token de 60 s)');
    assert.equal((await admin('/api/admin/matches/1/stream', 'PUT', { stream_url: 'http://inseguro.example' })).status, 400);
    assert.equal((await admin('/api/admin/matches/1/stream', 'PUT', { stream_url: 'https://www.twitch.tv/furiatv' })).status, 200);
    tela = (await admin(`/api/telao/${v.sid}/tela`)).json;
    assert.equal(tela.stream, 'https://player.twitch.tv/?channel=furiatv&parent=mapa.furia.example&autoplay=true');
    // Sobrescrita por evento (controle).
    const c = await admin(`/api/telao/${v.sid}/controle`, 'PUT', { stream_url: 'https://youtu.be/dQw4w9WgXcQ', frame: 'media' });
    assert.equal(c.status, 200, c.text);
    tela = (await admin(`/api/telao/${v.sid}/tela`)).json;
    assert.equal(tela.stream, yt); assert.equal(tela.frame, 'media');
    assert.equal((await admin(`/api/telao/${v.sid}/controle`, 'PUT', { frame: 'grossa' })).status, 400);
    // Página: só o telão libera iframe (frame-src https:); o resto do site segue sem iframe.
    const page = await t.req(`/telao/${v.sid}`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /frame-src https:/);
    assert.doesNotMatch((await t.req('/mapa')).headers.get('content-security-policy'), /frame-src/);
    assert.equal((await t.req('/telao/999999')).status, 404);
    assert.equal((await t.req(`/telao/${v.sid}/controle`)).status, 200);
  } finally { await t.close(); }
});

test('moldura fora da área do iframe: a transmissão tem a própria área; QR, contador, recados e reações ficam na moldura', () => {
  const html = read('telao.html');
  const stage = /<section class="tv-stream"[\s\S]*?<\/section>/.exec(html)[0];
  assert.match(stage, /<iframe|id="tv-frame-slot"/);
  for (const id of ['tv-qr', 'tv-count', 'tv-ticker', 'tv-reactions', 'tv-faltam']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
    assert.doesNotMatch(stage, new RegExp(`id="${id}"`), `${id} não pode ficar dentro da área da transmissão`);
  }
  const css = read('css', 'telao.css');
  assert.match(css, /\.tv\[data-frame="fina"\][^{]*\{[^}]*--bar:\s*6vh/, 'fina: barra de baixo 6% da altura');
  assert.match(css, /overflow:\s*hidden/, 'sem rolagem');
  assert.match(read('js', 'telao.js'), /requestFullscreen/);
  assert.match(read('js', 'telao.js'), /key === 'f'|key\.toLowerCase\(\) === 'f'/);
});

test('reações e recados: só com check-in presencial nesta watch party; limites; recado pendente até aprovar; nada sem token', async () => {
  const { t, admin, venue, checkin, clock, fh } = await setup();
  try {
    const v = await venue('Bar Reacao');
    const outra = await venue('Bar Outra Reacao', { host: { name: 'Lu Outra', whatsapp: '(21) 97766-0008', consent_data: true } });
    const rs = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody(), companions: [{ name: 'Acomp Junto' }] } });
    // Sem token / sem check-in / check-in em outra Toca: não.
    assert.equal((await t.req(`/api/telao/${v.sid}/reacao`, { method: 'POST', body: { emoji: '🔥' } })).status, 401);
    assert.equal((await t.req(`/api/telao/${v.sid}/eu`, { headers: fh(rs.json.fan_token) })).json.checked_in, false);
    assert.equal((await t.req(`/api/telao/${v.sid}/reacao`, { method: 'POST', headers: fh(rs.json.fan_token), body: { emoji: '🔥' } })).status, 403, 'só "Eu vou" não basta');
    const fora = await checkin(outra, 'Fora Daqui');
    assert.equal((await t.req(`/api/telao/${v.sid}/recado`, { method: 'POST', headers: fh(fora.token), body: { text: 'Vamo FURIA' } })).status, 403);
    const g = await checkin(v, 'Rafa Rapido', { nick: 'rafinha' });
    const eu = (await t.req(`/api/telao/${v.sid}/eu`, { headers: fh(g.token) })).json;
    assert.equal(eu.checked_in, true); assert.equal(eu.emojis.length, 6);
    // Reação: 1 a cada 3 s; emoji fora da lista = 400.
    assert.equal((await t.req(`/api/telao/${v.sid}/reacao`, { method: 'POST', headers: fh(g.token), body: { emoji: '🔥' } })).status, 200);
    assert.equal((await t.req(`/api/telao/${v.sid}/reacao`, { method: 'POST', headers: fh(g.token), body: { emoji: '🔥' } })).status, 429);
    clock.t += 3100;
    assert.equal((await t.req(`/api/telao/${v.sid}/reacao`, { method: 'POST', headers: fh(g.token), body: { emoji: '💩' } })).status, 400);
    assert.equal((await t.req(`/api/telao/${v.sid}/reacao`, { method: 'POST', headers: fh(g.token), body: { emoji: '👏' } })).status, 200);
    // Telão agrega (só na moldura): "🔥 x1", "👏 x1".
    const tela = (await admin(`/api/telao/${v.sid}/tela?since=1`)).json;
    assert.ok(tela.reactions.last >= 2);
    assert.deepEqual(tela.reactions.items.map((x) => x.emoji).sort(), ['👏']);
    // Recados: até 120, sem telefone/link/palavrão; pendente até aprovar.
    const rec = (text, tk = g.token) => t.req(`/api/telao/${v.sid}/recado`, { method: 'POST', headers: fh(tk), body: { text } });
    assert.equal((await rec('x'.repeat(121))).status, 400);
    assert.equal((await rec('me chama 11 98877-6655')).status, 400);
    assert.equal((await rec('vem em www.site.com')).status, 400);
    assert.equal((await rec('que porra é essa')).status, 400);
    const ok = await rec('Vamo FURIA, bora pra cima!');
    assert.equal(ok.status, 201, ok.text); assert.equal(ok.json.status, 'pendente');
    assert.equal((await rec('outro já')).status, 429, 'um recado a cada 30 s');
    assert.equal((await admin(`/api/telao/${v.sid}/tela`)).json.messages.length, 0, 'pendente não aparece no telão');
    const ctl = (await admin(`/api/telao/${v.sid}/controle`)).json;
    assert.equal(ctl.pending.length, 1); assert.equal(ctl.pending[0].name, 'Rafa (rafinha)');
    assert.equal((await admin(`/api/telao/${v.sid}/recados/${ctl.pending[0].id}`, 'PUT', { status: 'aprovado' })).status, 200);
    const msgs = (await admin(`/api/telao/${v.sid}/tela`)).json.messages;
    assert.deepEqual(msgs.map((m) => [m.name, m.text]), [['Rafa (rafinha)', 'Vamo FURIA, bora pra cima!']]);
    // Aprovar automaticamente.
    await admin(`/api/telao/${v.sid}/controle`, 'PUT', { auto_approve: true });
    clock.t += 31e3;
    assert.equal((await rec('Segundo recado')).json.status, 'aprovado');
    // Reações desligadas.
    await admin(`/api/telao/${v.sid}/controle`, 'PUT', { reactions_on: false });
    assert.equal((await t.req(`/api/telao/${v.sid}/reacao`, { method: 'POST', headers: fh(g.token), body: { emoji: '🔥' } })).status, 409);
    // Sem token nada do telão/controle sai (o QR do check-in só com acesso).
    for (const p of ['tela', 'controle']) assert.equal((await t.req(`/api/telao/${v.sid}/${p}`)).status, 401, p);
  } finally { await t.close(); }
});

test('controle: admin e link do evento (outro evento 403; expirado 401); Capitão da Toca gera link; log de geração e uso', async () => {
  const { t, db, admin, venue, clock } = await setup();
  try {
    const v = await venue('Bar Controle');
    const w = await venue('Bar Outro Controle', { host: { name: 'Bia Outra', whatsapp: '(21) 97766-0007', consent_data: true } });
    assert.equal((await t.req('/api/host/telao/link', { method: 'POST', body: { match_id: 1 } })).status, 401, 'sem link do Capitão');
    const l = await t.req('/api/host/telao/link', { method: 'POST', headers: v.host, body: { match_id: 1 } });
    assert.equal(l.status, 201, l.text);
    assert.equal(l.json.screening_id, v.sid);
    assert.match(l.json.url, new RegExp(`/telao/${v.sid}/controle#k=`));
    const k = { 'x-telao-token': l.json.token };
    assert.equal((await t.req(`/api/telao/${v.sid}/controle`, { headers: k })).status, 200);
    assert.equal((await t.req(`/api/telao/${w.sid}/controle`, { headers: k })).status, 403, 'outro evento');
    assert.equal((await t.req(`/api/telao/${v.sid}/controle`, { headers: { 'x-telao-token': 'falso' } })).status, 401);
    assert.equal((await t.req(`/api/telao/${v.sid}/controle`, { method: 'PUT', headers: { ...k, 'content-type': 'text/plain' } })).status, 415);
    // Admin também gera ("Dar acesso a outra pessoa").
    assert.equal((await admin(`/api/admin/telao/${v.sid}/link`, 'POST')).status, 201);
    assert.ok((await admin('/api/admin/telao')).json.some((x) => x.id === v.sid));
    const log = db.prepare("SELECT actor, action FROM audit_log WHERE action LIKE 'telao.link%' ORDER BY id").all();
    assert.deepEqual(log.map((x) => x.action), ['telao.link', 'telao.link_use', 'telao.link']);
    assert.equal(log[0].actor, `host:${v.id}`);
    // Expira 24 h depois do jogo (fim = início + 3 h).
    clock.t = Date.parse('2026-12-11T12:00:00Z') + 27 * 3600e3 + 1000;
    assert.equal((await t.req(`/api/telao/${v.sid}/controle`, { headers: k })).status, 401, 'expirado');
  } finally { await t.close(); }
});

test('controle: o Capitão da comunidade que criou o evento gera o link; outra comunidade não', async () => {
  const { t, db, admin, venue } = await setup();
  try {
    const v = await venue('Bar Evento Telao');
    const cap = async (name, phone) => {
      const c = (await admin('/api/admin/torcidas', 'POST', { name, city: 'Campinas', uf: 'SP', captain: { name: 'Gil Capitao', whatsapp: phone } })).json;
      const capId = db.prepare('SELECT id FROM captains WHERE collective_id = ?').get(c.id).id;
      const link = await admin(`/api/admin/torcidas/capitaes/${capId}/link`, 'POST');
      return { c, capId, h: { 'x-host-token': new URL(link.json.url).hash.slice(3) } };
    };
    const a = await cap('Turma Do Telao', '(11) 97222-1001'), b = await cap('Turma Vizinha', '(11) 97222-1002');
    const ev = db.prepare(`INSERT INTO collective_events (collective_id, kind, title, starts_at, venue_id, match_id, status, captain_id, created_at, updated_at, city, uf)
      VALUES (?, 'watch_party', 'Jogo na Toca', '2026-12-11T12:00:00Z', ?, 1, 'publicado', ?, '2026-12-10T10:00:00Z', '2026-12-10T10:00:00Z', 'Campinas', 'SP')`).run(a.c.id, v.id, a.capId).lastInsertRowid;
    const ok = await t.req('/api/host/telao/link', { method: 'POST', headers: a.h, body: { event_id: Number(ev) } });
    assert.equal(ok.status, 201, ok.text); assert.equal(ok.json.screening_id, v.sid);
    assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'telao.link' AND actor = ?").get(`captain:${a.capId}`));
    assert.equal((await t.req('/api/host/telao/link', { method: 'POST', headers: b.h, body: { event_id: Number(ev) } })).status, 404);
  } finally { await t.close(); }
});

test('regra automática: 15 → 1 liberado; 150 → 10; 165 → ainda 10; sem "Regras revisadas" não libera (Toca de exemplo testa)', async () => {
  const { t, admin, venue, bulk, camisa, db } = await setup();
  try {
    const v = await venue('Bar Regra');
    const p = camisa();
    assert.deepEqual([p.rule_every, p.rule_max, p.delivery, p.origin], [15, 10, 'correio', 'furia'], 'padrão do dono');
    await admin('/api/admin/premios/' + p.id, 'PATCH', { stock: 50 });
    bulk(v, 15);
    const lib = async () => (await admin(`/api/telao/${v.sid}/controle`)).json.prizes.find((x) => x.id === p.id);
    let x = await lib();
    assert.equal(x.released, 0, 'sem "Regras revisadas" não libera'); assert.equal(x.locked, true);
    assert.equal((await admin(`/api/telao/${v.sid}/sorteio`, 'POST', { prize_id: p.id })).status, 409);
    assert.equal((await admin(`/api/telao/${v.sid}/tela`)).json.faltam, null, 'sem promessa enquanto travado');
    // Toca de exemplo: dá para testar sem a trava.
    db.prepare('UPDATE venues SET is_demo = 1 WHERE id = ?').run(v.id);
    assert.equal((await lib()).released, 1);
    db.prepare('UPDATE venues SET is_demo = 0 WHERE id = ?').run(v.id);
    const rv = await admin('/api/admin/premios/' + p.id, 'PATCH', { rules_reviewed: true });
    assert.equal(rv.json.rules_reviewed, true);
    assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action = 'prize.rules_reviewed'").get());
    x = await lib();
    assert.deepEqual([x.released, x.available, x.next_in], [1, 1, 15]);
    assert.equal((await admin(`/api/telao/${v.sid}/tela`)).json.faltam, 'Faltam 15 check-ins para a próxima camisa oficial FURIA');
    bulk(v, 135, 15);
    x = await lib();
    assert.deepEqual([x.released, x.next_in], [10, null]);
    assert.equal((await admin(`/api/telao/${v.sid}/tela`)).json.faltam, null, 'no máximo, a faixa some');
    bulk(v, 15, 150);
    assert.equal((await lib()).released, 10, '165 → ainda 10');
  } finally { await t.close(); }
});

test('sorteio: Hora do sorteio muda telão e celular; vencedor no servidor antes da animação; sem acompanhantes; quem ganhou sai; ausente re-sorteia e pode voltar', async () => {
  const { t, db, admin, venue, checkin, bulk, bulkToken, readyPrize, clock, fh, camisa } = await setup();
  try {
    const v = await venue('Bar Roleta');
    await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody(), companions: [{ name: 'Acompanhante Nuncaganha' }] } });
    const mari = db.prepare("SELECT token_hash FROM fans WHERE whatsapp = '+5511988776655'").get();
    assert.ok(mari);
    const a = await checkin(v, 'Ana Rapida', { nick: 'aninha' });
    const b = await checkin(v, 'Beto Rapido');
    bulk(v, 13); // 15 check-ins → 1 camisa liberada
    const p = await readyPrize(5);
    assert.equal((await admin(`/api/telao/${v.sid}/sorteio/girar`, 'POST')).status, 409, 'girar antes da Hora do sorteio');
    // Sem sorteio: celular de quem fez check-in não vê nada.
    assert.equal((await t.req(`/api/telao/${v.sid}/eu`, { headers: fh(a.token) })).json.raffle_hour, null);
    const h = await admin(`/api/telao/${v.sid}/sorteio`, 'POST', { prize_id: p.id });
    assert.equal(h.status, 201, h.text);
    assert.equal(h.json.status, 'roleta'); assert.equal(h.json.winners.length, 0);
    assert.equal((await admin(`/api/telao/${v.sid}/sorteio`, 'POST', { prize_id: p.id })).status, 409, 'um sorteio por vez');
    let tela = (await admin(`/api/telao/${v.sid}/tela`)).json;
    assert.equal(tela.raffle.status, 'roleta'); assert.equal(tela.raffle.poolCount, 15);
    assert.ok(tela.raffle.pool.includes('Ana (aninha)'));
    assert.ok(!tela.raffle.pool.some((n) => /Acompanhante/.test(n)), 'acompanhante não entra');
    assert.ok(!tela.raffle.pool.some((n) => /Rapida|Rapido|Bulk/.test(n)), 'só primeiro nome + nick');
    assert.equal(Roleta.raffleWheel(tela.raffle, Date.parse(tela.now)).phase, 'hype');
    assert.deepEqual((await t.req(`/api/telao/${v.sid}/eu`, { headers: fh(a.token) })).json.raffle_hour, { prize: 'Camisa oficial FURIA' });
    // Girar: ganhador já gravado no banco antes de o telão terminar a animação.
    const g = await admin(`/api/telao/${v.sid}/sorteio/girar`, 'POST');
    assert.equal(g.status, 200, g.text);
    const d1 = db.prepare('SELECT * FROM prize_draws WHERE id = ?').get(g.json.id);
    assert.equal(d1.status, 'sorteado'); assert.ok(d1.fan_id); assert.ok(d1.drawn_by === 'admin');
    assert.equal(camisa().stock, 4, 'estoque desconta ao sortear');
    assert.equal(g.json.winner.name.split(' ').length >= 1, true, 'controle vê nome completo');
    assert.ok('whatsapp' in g.json.winner);
    tela = (await admin(`/api/telao/${v.sid}/tela`)).json;
    assert.equal(tela.raffle.winners.length, 1);
    assert.equal(tela.raffle.pool[tela.raffle.winners[0].slot], tela.raffle.winners[0].name);
    const now0 = Date.parse(tela.now);
    assert.equal(Roleta.raffleWheel(tela.raffle, now0 + 1000).phase, 'countdown');
    assert.equal(Roleta.raffleWheel(tela.raffle, now0 + 6000).phase, 'spin');
    const stop = Roleta.raffleWheel(tela.raffle, now0 + 13000);
    assert.equal(stop.phase, 'celebrate'); assert.equal(stop.pointer, tela.raffle.winners[0].name, 'a roleta para no vencedor do servidor');
    // Ausente: re-sorteia na hora; o ausente não conta como ganhador e pode voltar em outra rodada.
    const absentId = d1.fan_id;
    const re = await admin(`/api/telao/${v.sid}/sorteio/ausente`, 'POST');
    assert.equal(re.status, 200, re.text);
    const d2 = db.prepare('SELECT * FROM prize_draws WHERE id = ?').get(re.json.id);
    assert.notEqual(d2.fan_id, absentId, 'quem não estava não sai de novo nesta rodada');
    assert.equal(db.prepare('SELECT status FROM prize_draws WHERE id = ?').get(d1.id).status, 'ausente');
    assert.equal(db.prepare('SELECT fan_id FROM prize_draw_absences WHERE draw_id = ?').get(d1.id).fan_id, absentId);
    assert.equal(camisa().stock, 4, 'ausente devolve, novo sorteio desconta');
    // Celular: "Você ganhou!" só para o ganhador e só depois da animação.
    const tokOf = (id) => [a, b].find((x) => x.id === id)?.token || bulkToken(v, id);
    assert.equal((await t.req(`/api/telao/${v.sid}/eu`, { headers: fh(tokOf(d2.fan_id)) })).json.won, null, 'antes do fim da animação, nada no celular');
    clock.t += 13000;
    assert.equal((await t.req(`/api/telao/${v.sid}/eu`, { headers: fh(tokOf(d2.fan_id)) })).json.won.prize, 'Camisa oficial FURIA');
    const loser = [a, b].find((x) => x.id !== d2.fan_id);
    assert.equal((await t.req(`/api/telao/${v.sid}/eu`, { headers: fh(loser.token) })).json.won, null);
    await admin(`/api/telao/${v.sid}/sorteio/fechar`, 'POST');
    assert.equal((await admin(`/api/telao/${v.sid}/tela`)).json.raffle, null, 'volta à transmissão');
    // Próxima rodada: quem ganhou sai; o ausente volta.
    bulk(v, 15, 100); // 30 check-ins → 2 liberados
    const h2 = await admin(`/api/telao/${v.sid}/sorteio`, 'POST', { prize_id: p.id });
    assert.equal(h2.status, 201, h2.text);
    const pool = JSON.parse(db.prepare('SELECT pool FROM prize_draws WHERE id = ?').get(h2.json.id).pool).map((x) => x.id);
    assert.ok(!pool.includes(d2.fan_id), 'ganhador da noite sai da roleta');
    assert.ok(pool.includes(absentId), 'ausente pode voltar');
    // Muitas rodadas: nunca o mesmo ganhador duas vezes na mesma watch party.
    await admin(`/api/telao/${v.sid}/sorteio/girar`, 'POST');
    const winners = db.prepare("SELECT fan_id FROM prize_draws WHERE screening_id = ? AND status = 'sorteado'").all(v.sid).map((x) => x.fan_id);
    assert.equal(new Set(winners).size, winners.length);
    assert.equal((await admin(`/api/telao/${v.sid}/sorteio`, 'POST', { prize_id: p.id })).status, 409, 'liberados usados (2 de 2)');
    // Log.
    for (const act of ['telao.hora_sorteio', 'prize.draw', 'prize.absent']) assert.ok(db.prepare('SELECT 1 FROM audit_log WHERE action = ?').get(act), act);
    assert.ok(mari);
  } finally { await t.close(); }
});

test('entrega: correio pede endereço (CPF/CEP validados), entrada rápida completa antes; voucher em "Meus prêmios"; "não retirado" devolve estoque; endereço nunca público nem para o Capitão', async () => {
  assert.equal(cpfOk(CPF), true); assert.equal(cpfOk('11111111111'), false); assert.equal(cpfOk('52998224724'), false);
  const { t, db, admin, venue, checkin, bulk, readyPrize, clock, fh, camisa } = await setup();
  try {
    const v = await venue('Bar Entrega');
    const g = await checkin(v, 'Lia Rapida', { nick: 'lia' });
    const p = await readyPrize(3);
    bulk(v, 14);
    // Força a vitória da Lia: os outros 14 já ganharam outro prêmio nesta watch party (saem da roleta).
    const other = (await admin('/api/admin/premios', 'POST', { name: 'Adesivo', stock: 99, delivery: 'voucher' })).json;
    db.prepare(`INSERT INTO prize_draws (prize_id, screening_id, fan_id, status, opened_by, shown_at, spin_at)
      SELECT ?, ?, fan_id, 'concluido', 'x', '2026-12-11T11:45:00.000Z', '2026-12-11T11:45:00.000Z' FROM checkins WHERE screening_id = ? AND fan_id != ?`).run(other.id, v.sid, v.sid, g.id);
    await admin(`/api/telao/${v.sid}/sorteio`, 'POST', { prize_id: p.id });
    const d = (await admin(`/api/telao/${v.sid}/sorteio/girar`, 'POST')).json;
    assert.equal(db.prepare('SELECT fan_id FROM prize_draws WHERE id = ?').get(d.id).fan_id, g.id);
    clock.t += 13000;
    let mine = (await t.req('/api/me/premios', { headers: fh(g.token) })).json;
    assert.equal(mine.length, 1);
    assert.deepEqual([mine[0].needs_address, mine[0].needs_complete], [true, true]);
    const addr = { full_name: 'Lia Rapida Silva', cpf: CPF, cep: '13010-000', street: 'Rua Um', number: '10', district: 'Centro', city: 'Campinas', uf: 'SP', whatsapp: '(19) 99876-1234', size: 'M' };
    const send = (b, tk = g.token) => t.req(`/api/me/premios/${d.id}/endereco`, { method: 'POST', headers: fh(tk), body: b });
    assert.equal((await send(addr)).status, 409, 'entrada rápida: completar cadastro antes');
    const c = await t.req('/api/me/completar', { method: 'POST', headers: fh(g.token), body: { whatsapp: '(19) 99876-1234', email: 'lia@x.com.br', consent_data: true } });
    assert.equal(c.status, 200, c.text);
    assert.equal((await send({ ...addr, cpf: '12345678900' })).status, 400, 'CPF');
    assert.equal((await send({ ...addr, cep: '123' })).status, 400, 'CEP');
    assert.equal((await send({ ...addr, size: undefined })).status, 400, 'tamanho da camisa');
    assert.equal((await send({ ...addr, uf: 'XX' })).status, 400);
    const ok = await send(addr);
    assert.equal(ok.status, 200, ok.text);
    assert.equal((await send(addr)).status, 409, 'uma vez');
    // Capitão: vê "dados recebidos: sim", nunca endereço/CPF.
    const k = { 'x-telao-token': (await t.req('/api/host/telao/link', { method: 'POST', headers: v.host, body: { match_id: 1 } })).json.token };
    const ctl = await t.req(`/api/telao/${v.sid}/controle`, { headers: k });
    assert.equal(ctl.json.winners.find((x) => x.id === d.id).winner.data_received, true);
    assert.doesNotMatch(ctl.text, /52998224725|529\.982|13010|Rua Um|Lia Rapida Silva/);
    // Admin: relatório e CSV com endereço; status com rastreio.
    const rep = (await admin(`/api/admin/premios/sorteios?venue=${v.slug}`)).json;
    assert.equal(rep[0].status, 'dados_recebidos'); assert.equal(rep[0].data_received, true);
    const csv = await admin('/api/admin/premios/sorteios.csv');
    assert.match(csv.text, /52998224725/); assert.match(csv.text, /Rua Um/);
    assert.equal((await t.req('/api/admin/premios/sorteios.csv')).status, 401);
    assert.equal((await admin(`/api/admin/premios/sorteios/${d.id}`, 'PATCH', { status: 'concluido' })).status, 409, 'fluxo');
    assert.equal((await admin(`/api/admin/premios/sorteios/${d.id}`, 'PATCH', { status: 'enviado', tracking: 'BR123' })).json.status, 'enviado');
    mine = (await t.req('/api/me/premios', { headers: fh(g.token) })).json;
    assert.equal(mine[0].tracking, 'BR123');
    // Voucher: o admin gera/cola o código; o ganhador vê em "Meus prêmios".
    const vch = (await admin('/api/admin/premios', 'POST', { name: 'Voucher Loja', stock: 2, delivery: 'voucher', rule_every: 15, rule_max: 1 })).json;
    await admin('/api/admin/premios/' + vch.id, 'PATCH', { rules_reviewed: true });
    const fan2 = await checkin(v, null, { full: { name: 'Nina Cadastro', whatsapp: '(11) 97000-5005', email: 'nina@x.com.br' } });
    await admin(`/api/telao/${v.sid}/sorteio/fechar`, 'POST');
    assert.equal((await admin(`/api/telao/${v.sid}/sorteio`, 'POST', { prize_id: vch.id })).status, 201);
    const dv = (await admin(`/api/telao/${v.sid}/sorteio/girar`, 'POST')).json;
    assert.equal(db.prepare('SELECT fan_id FROM prize_draws WHERE id = ?').get(dv.id).fan_id, fan2.id, 'Lia já ganhou: sai da roleta');
    clock.t += 13000;
    assert.equal((await admin(`/api/admin/premios/sorteios/${dv.id}`, 'PATCH', { status: 'voucher_entregue' })).status, 409, 'sem código');
    const gen = await admin(`/api/admin/premios/sorteios/${dv.id}`, 'PATCH', { voucher_code: 'gerar' });
    assert.ok(gen.json.voucher_code);
    assert.equal((await t.req(`/api/me/premios/${dv.id}/endereco`, { method: 'POST', headers: fh(fan2.token), body: addr })).status, 409, 'voucher não pede endereço');
    const mv = (await t.req('/api/me/premios', { headers: fh(fan2.token) })).json[0];
    assert.equal(mv.voucher_code, gen.json.voucher_code); assert.equal(mv.needs_address, false);
    // "Não retirado": prazo de 7 dias sem endereço devolve o estoque.
    const before = camisa().stock;
    const d3 = db.prepare("INSERT INTO prize_draws (prize_id, screening_id, fan_id, status, opened_by, shown_at, spin_at) VALUES (?, ?, ?, 'sorteado', 'x', 'x', ?)")
      .run(p.id, v.sid, fan2.id, new Date(clock.t).toISOString()).lastInsertRowid;
    clock.t += 8 * 86400e3;
    await admin('/api/admin/premios/sorteios');
    assert.equal(db.prepare('SELECT status FROM prize_draws WHERE id = ?').get(d3).status, 'nao_retirado');
    assert.equal(camisa().stock, before + 1, '"não retirado" devolve');
    // Nada disso em rota pública.
    for (const pth of ['/api/venues/' + v.slug, '/api/config', `/toca/${v.slug}`, `/telao/${v.sid}`, `/telao/${v.sid}/controle`, `/api/telao/${v.sid}/tela`, `/api/telao/${v.sid}/eu`, '/api/me/premios']) {
      const r = await t.req(pth);
      assert.ok(r.status < 500, pth);
      assert.doesNotMatch(r.text, /52998224725|13010000|Rua Um|Lia Rapida Silva|99876/, `${pth} vaza endereço`);
    }
  } finally { await t.close(); }
});

test('prêmio de parceiro: só nas Tocas daquele parceiro aprovado; "Oferecimento" na roleta', async () => {
  const { t, db, admin, venue } = await setup();
  try {
    const a = await venue('Bar Parceiro');
    const b = await venue('Bar Sem Parceiro', { host: { name: 'Rui Sem', whatsapp: '(21) 97766-0006', consent_data: true } });
    assert.equal((await admin('/api/admin/premios', 'POST', { name: 'Balde de pipoca', origin: 'parceiro', partner_name: 'Pipoca do Zé', stock: 3 })).status, 400, 'parceiro sem aprovação');
    db.prepare("UPDATE venues SET partner_decl = ?, partner_decl_status = 'aprovado' WHERE id = ?").run(JSON.stringify({ name: 'Pipoca do Zé', category: 'alimentacao' }), a.id);
    const r = await admin('/api/admin/premios', 'POST', { name: 'Balde de pipoca', origin: 'parceiro', partner_name: 'pipoca do zé', stock: 3, rule_every: 10, rule_max: 2, delivery: 'voucher' });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json.scope, 'parceiro');
    const names = async (v) => (await admin(`/api/telao/${v.sid}/controle`)).json.prizes.map((x) => [x.name, x.sponsor]);
    assert.deepEqual((await names(a)).find((x) => x[0] === 'Balde de pipoca'), ['Balde de pipoca', 'pipoca do zé']);
    assert.equal((await names(b)).find((x) => x[0] === 'Balde de pipoca'), undefined, 'outra Toca não vê');
    assert.equal((await admin(`/api/telao/${b.sid}/sorteio`, 'POST', { prize_id: r.json.id })).status, 404);
  } finally { await t.close(); }
});

test('roleta (copiada do Manicas): pool com até 60 fatias e o ganhador dentro; para na fatia do ganhador; mesma cena em qualquer tela', () => {
  const people = Array.from({ length: 200 }, (_, i) => ({ id: i + 1, name: 'P' + i }));
  const pool = Roleta.pickWheelPool(people, [137], 'seed');
  assert.equal(pool.length, 60);
  assert.ok(pool.some((p) => p.id === 137));
  assert.deepEqual(Roleta.pickWheelPool(people, [137], 'seed'), pool, 'ordem estável');
  assert.equal(Roleta.wheelEase(0), 0); assert.equal(Roleta.wheelEase(1), 1);
  assert.ok(Math.abs(Roleta.wheelEase(0.999) - 1) < 1e-6);
  const names = pool.map((p) => p.name), slot = pool.findIndex((p) => p.id === 137);
  const raffle = { pool: names, winners: [{ name: names[slot], slot }], shownAt: '2026-12-11T12:00:00.000Z', spinAt: '2026-12-11T12:00:10.000Z', count: 1 };
  const t0 = Date.parse(raffle.spinAt);
  assert.equal(Roleta.raffleWheel(raffle, t0 - 1).phase, 'hype');
  assert.equal(Roleta.raffleWheel(raffle, t0 + 500).number, 3);
  const end = Roleta.raffleWheel(raffle, t0 + 3000 + 9600 + 10);
  assert.equal(end.phase, 'celebrate'); assert.equal(end.pointer, names[slot]);
  assert.deepEqual(Roleta.raffleWheel(raffle, t0 + 7000), Roleta.raffleWheel(raffle, t0 + 7000), 'F5 = mesma cena');
  assert.equal(Roleta.raffleWheel(raffle, t0 + 30000).phase, 'board');
});

test('telas: controle com "Hora do sorteio" e a dica fixa; telão com roleta e logo oficial; celular com aba Telão; Meus prêmios; admin com Prêmios', () => {
  const ctl = read('js', 'telao-controle.js');
  assert.match(ctl, /Hora do sorteio/); assert.match(ctl, /dica_controle/); assert.match(ctl, /Ganhador não está aqui/);
  assert.match(ctl, /Mostrar QR grande/); assert.match(ctl, /Abrir o telão/);
  assert.match(read('js', 'telao.js'), /Roleta\.raffleWheel/);
  assert.match(read('telao.html'), /furia-icon\.png/);
  assert.match(read('js', 'toca.js'), /api\/telao\//);
  assert.match(read('js', 'eu.js'), /Meus prêmios/);
  assert.match(read('js', 'admin.js'), /Regras revisadas/);
  assert.match(read('js', 'capitao.js'), /Abrir controle do telão/);
  assert.match(read('js', 'capitao.js'), /Dar acesso a outra pessoa/);
});
