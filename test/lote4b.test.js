'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, venueBody, fanBody } = require('./_helpers');
const { makeToken } = require('../src/checkin');
const { validScore } = require('../src/game');

const T0 = Date.parse('2026-12-11T10:00:00Z'); // 2 h antes do jogo 1 (palpites abertos)
const T1 = Date.parse('2026-12-11T12:30:00Z'); // durante o jogo 1 (check-in aberto)

// Ambiente com relógio controlável, um local aprovado e funções de atalho.
async function setup() {
  let clock = T0;
  const t = await start({ now: () => clock, checkinSecret: 's' });
  const cookie = await t.login();
  const c = await t.req('/api/venues', { method: 'POST', body: venueBody() });
  const vid = (await t.req('/api/admin/venues?status=pendente', { cookie })).json[0].id;
  await t.req('/api/admin/venues/' + vid, { method: 'PATCH', body: { status: 'aprovado' }, cookie });
  const slug = c.json.slug;
  const db = t.app.store.db;
  const sid = (match = 1) => db.prepare('SELECT id FROM screenings WHERE venue_id = ? AND match_id = ?').get(vid, match).id;
  let n = 0;
  const phone = () => `(11) 9${String(7000000 + ++n).padStart(4, '0').slice(0, 4)}-${String(1000 + n).slice(-4)}`;
  const fan = async (name, extra = {}) => {
    const r = await t.req('/api/rsvp', { method: 'POST', body: { venue: slug, match_id: 1, age_decl: 'maior', fan: fanBody({ name, whatsapp: phone(), ...extra }) } });
    assert.equal(r.status, 200, r.text);
    return r.json;
  };
  const checkin = (fanToken, match = 1) => t.req('/api/checkin', { method: 'POST', body: { token: makeToken('s', sid(match), clock).token, fan_token: fanToken } });
  const checkinNew = (name, extra = {}) => t.req('/api/checkin', { method: 'POST', body: { token: makeToken('s', sid(), clock).token, age_decl: 'maior', fan: fanBody({ name, whatsapp: phone(), ...extra }) } });
  const fanId = (token) => t.app.store.db.prepare('SELECT id FROM fans WHERE token_hash = ?').get(require('../src/util').hashToken(token)).id;
  const active = (where, ...a) => db.prepare(`SELECT COUNT(*) AS n FROM points_ledger WHERE voided_at IS NULL AND ${where}`).get(...a).n;
  const voidLedger = async (where, ...a) => {
    const id = db.prepare(`SELECT id FROM points_ledger WHERE voided_at IS NULL AND ${where}`).get(...a).id;
    assert.equal((await t.req(`/api/admin/ledger/${id}/void`, { method: 'POST', body: { reason: 'teste' }, cookie })).status, 200);
  };
  return { t, cookie, slug, vid, db, sid, fan, checkin, checkinNew, fanId, active, voidLedger, setClock: (v) => { clock = v; } };
}

test('temporada: uma aberta por frente, ranking no intervalo, pódio e selo', async () => {
  const s = await setup();
  const { t, cookie, db } = s;
  try {
    const list = (await t.req('/api/admin/seasons', { cookie })).json;
    assert.equal(list.length, 1);
    assert.equal(list[0].name, 'Major Singapore 2026');
    assert.equal((await t.req('/api/seasons?frente=futebol')).json.open, null, 'futebol começa sem temporada');
    const dup = await t.req('/api/admin/seasons', { method: 'POST', cookie, body: { name: 'Outra', front: 'esports', start_date: '2026-12-01', end_date: '2026-12-31' } });
    assert.equal(dup.status, 409);
    assert.equal((await t.req('/api/admin/seasons', { method: 'POST', cookie, body: { name: 'Série B', front: 'futebol', start_date: '2027-01-01', end_date: '2027-06-30' } })).status, 201);
    assert.equal((await t.req('/api/admin/seasons', { method: 'POST', cookie, body: { name: 'Série C', front: 'futebol', start_date: '2027-01-01', end_date: '2027-06-30' } })).status, 409);

    const a = await s.fan('Ana Silvaexemplo');
    s.setClock(T1);
    await s.checkin(a.fan_token);
    await s.checkinNew('Bruno Costaexemplo', { invite: a.fan.invite_code });
    // Lançamentos dentro do intervalo; um check-in de outro local fica fora (janeiro de 2027).
    db.prepare("UPDATE points_ledger SET created_at = '2026-12-11T12:30:00.000Z'").run();
    const other = await t.req('/api/venues', { method: 'POST', body: venueBody({ name: 'Bar Fora', host: { name: 'Zé Ninguem', whatsapp: '(21) 91111-2222', consent_data: true } }) });
    const oid = db.prepare('SELECT id FROM venues WHERE slug = ?').get(other.json.slug).id;
    await t.req('/api/admin/venues/' + oid, { method: 'PATCH', body: { status: 'aprovado' }, cookie });
    const osid = db.prepare('SELECT id FROM screenings WHERE venue_id = ? AND match_id = 1').get(oid).id;
    await t.req('/api/checkin', { method: 'POST', body: { token: makeToken('s', osid, T1).token, age_decl: 'maior', fan: fanBody({ name: 'Caio Foraexemplo', whatsapp: '(11) 95555-1111' }) } });
    db.prepare("UPDATE points_ledger SET created_at = '2027-01-05T10:00:00.000Z' WHERE venue_id = ?").run(oid);

    const season = (await t.req('/api/ranking?tab=venues&period=season&frente=esports')).json;
    assert.equal(season.season.name, 'Major Singapore 2026');
    assert.deepEqual(season.rows.map((r) => r.slug), [s.slug], 'fora do intervalo não conta');
    assert.equal((await t.req('/api/ranking?tab=venues&frente=esports')).json.rows.length, 2, 'geral conta tudo');
    assert.equal((await t.req('/api/ranking?tab=venues&period=season&frente=futebol')).json.season.name, 'Série B', 'temporada da frente');
    assert.equal((await t.req('/api/cidade/sp/campinas?frente=esports')).json.period, 'season');

    const close = await t.req('/api/admin/seasons/1/close', { method: 'POST', cookie, body: {} });
    assert.equal(close.status, 200);
    assert.equal(close.json.podium.venue[0].slug, s.slug);
    assert.equal(close.json.podium.inviter[0].name, 'Ana');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM season_awards WHERE season_id = 1').get().n >= 4, true);
    assert.equal((await t.req('/api/admin/seasons/1/close', { method: 'POST', cookie, body: {} })).status, 409, 'não reabre nem encerra de novo');
    assert.equal((await t.req('/api/admin/seasons/1', { method: 'PATCH', cookie, body: { name: 'x' } })).status, 409);
    assert.ok(db.prepare('SELECT COUNT(*) AS n FROM points_ledger').get().n > 0, 'encerrar não apaga nada');

    const v = (await t.req(`/api/venues/${s.slug}?frente=esports`)).json;
    assert.deepEqual(v.awards.map((x) => [x.place, x.season]), [[1, 'Major Singapore 2026']]);
    assert.equal((await t.req('/api/cidade/sp/campinas?frente=esports')).json.awards[0].place, 1);
    assert.equal((await t.req('/api/me', { headers: { 'x-fan-token': a.fan_token } })).json.awards[0].place, 1);
    const pub = (await t.req('/api/seasons?frente=esports')).json;
    assert.equal(pub.open, null);
    assert.equal(pub.closed[0].podium.venue[0].label, 'Bar do Teste');
    // Torcedor oculto vira anônimo no pódio público.
    await t.req('/api/me/rankings', { method: 'PUT', body: { visible: false }, headers: { 'x-fan-token': a.fan_token } });
    const pod = (await t.req('/api/seasons?frente=esports')).json.closed[0].podium.inviter[0];
    assert.equal(pod.anonymous, true); assert.equal(pod.name, null);
    assert.equal((await t.req('/temporadas')).status, 200);
  } finally { await t.close(); }
});

test('missões: crédito único, invite com check-in do convidado, anulação em cascata e progresso', async () => {
  const s = await setup();
  const { t, cookie, active } = s;
  try {
    const defs = (await t.req('/api/admin/missions?match=1', { cookie })).json.defaults;
    assert.deepEqual(defs.map((d) => [d.type, d.goal, d.points]), [['rsvp', 1, 1], ['checkin', 1, 1], ['invite', 2, 5], ['predict', 1, 1], ['predict_hit', 1, 3]]);
    const a = await s.fan('Ana Silvaexemplo');
    const created = await t.req('/api/admin/missions', { method: 'POST', cookie, body: { match_id: 1, missions: defs } });
    assert.equal(created.status, 201);
    const mid = Object.fromEntries(created.json.missions.map((m) => [m.type, m.id]));
    const A = s.fanId(a.fan_token);
    // A confirmação já existente é creditada ao criar a missão; repetir a confirmação não duplica.
    assert.equal(active("reason = 'mission' AND fan_id = ? AND ref = ?", A, `mission:${mid.rsvp}`), 1);
    await t.req('/api/rsvp', { method: 'POST', body: { venue: s.slug, match_id: 1, age_decl: 'maior', fan_token: a.fan_token } });
    assert.equal(active("reason = 'mission' AND fan_id = ? AND ref = ?", A, `mission:${mid.rsvp}`), 1);

    // Sem cadastro: lista sem progresso. Com: progresso do próprio torcedor.
    const anon = (await t.req('/api/missions?match=1')).json.missions;
    assert.equal(anon.length, 5); assert.ok(anon.every((m) => m.progress === undefined));
    await t.req('/api/predictions', { method: 'POST', body: { match_id: 1, furia: 2, opp: 1 }, headers: { 'x-fan-token': a.fan_token } });
    let mine = (await t.req('/api/missions?match=1', { headers: { 'x-fan-token': a.fan_token } })).json.missions;
    assert.deepEqual(mine.map((m) => [m.type, m.progress, m.done]), [['rsvp', 1, true], ['checkin', 0, false], ['invite', 0, false], ['predict', 1, true], ['predict_hit', 0, false]]);

    // Convidado que só confirmou não conta; dois com check-in completam a missão.
    const b = await s.fan('Bia Souzaexemplo', { invite: a.fan.invite_code });
    s.setClock(T1);
    await s.checkin(a.fan_token);
    assert.equal(active("reason = 'mission' AND fan_id = ? AND ref = ?", A, `mission:${mid.invite}`), 0);
    await s.checkin(b.fan_token);
    mine = (await t.req('/api/missions?match=1', { headers: { 'x-fan-token': a.fan_token } })).json.missions;
    assert.equal(mine.find((m) => m.type === 'invite').progress, 1);
    const c = await s.checkinNew('Caio Limaexemplo', { invite: a.fan.invite_code });
    assert.equal(c.status, 200);
    assert.equal(active("reason = 'mission' AND fan_id = ? AND ref = ?", A, `mission:${mid.invite}`), 1);
    assert.equal(active("reason = 'mission' AND fan_id = ? AND ref = ?", A, `mission:${mid.checkin}`), 1);
    // B (progresso próprio) completou rsvp e check-in, não o convite.
    const mb = (await t.req('/api/missions?match=1', { headers: { 'x-fan-token': b.fan_token } })).json.missions;
    assert.deepEqual(mb.filter((m) => m.done).map((m) => m.type), ['rsvp', 'checkin']);

    // Anular o check-in do convidado C: a missão de convite de A cai; a de check-in de C também.
    const C = s.fanId(c.json.fan_token);
    await s.voidLedger("reason = 'checkin' AND fan_id = ?", C);
    assert.equal(active("reason = 'mission' AND fan_id = ? AND ref = ?", A, `mission:${mid.invite}`), 0);
    assert.equal(active("reason = 'mission' AND fan_id = ?", C), 0);
    // Anular o palpite (antes do jogo) anula a missão de palpite.
    s.setClock(T0);
    assert.equal((await t.req('/api/predictions/1', { method: 'DELETE', headers: { 'x-fan-token': a.fan_token } })).status, 200);
    assert.equal(active("reason = 'mission' AND fan_id = ? AND ref = ?", A, `mission:${mid.predict}`), 0);
    // Missão desativada some da lista pública.
    await t.req('/api/admin/missions/' + mid.predict_hit, { method: 'PATCH', cookie, body: { active: false } });
    assert.equal((await t.req('/api/missions?match=1')).json.missions.length, 4);
    assert.equal(s.db.prepare("SELECT value FROM points_ledger WHERE reason = 'mission' AND ref = ? AND voided_at IS NULL").get(`mission:${mid.rsvp}`).value, 1);
  } finally { await s.t.close(); }
});

test('palpite: placares por formato, bloqueio, pontos, correção e agregado público', async () => {
  for (const [bo, ok, bad] of [
    ['MD1', [[1, 0], [0, 1]], [[1, 1], [2, 0], [0, 0]]],
    ['MD3', [[2, 0], [2, 1], [1, 2], [0, 2]], [[2, 2], [3, 0], [1, 1], [1, 0]]],
    ['MD5', [[3, 0], [3, 1], [3, 2], [2, 3], [1, 3], [0, 3]], [[3, 3], [4, 1], [2, 2], [2, 0]]],
    ['', [[0, 0], [9, 9], [3, 1]], [[10, 0], [-1, 2], [1.5, 0]]],
  ]) {
    for (const [f, o] of ok) assert.ok(validScore(bo, f, o), `${bo} ${f}-${o} válido`);
    for (const [f, o] of bad) assert.ok(!validScore(bo, f, o), `${bo} ${f}-${o} inválido`);
  }
  const s = await setup();
  const { t, cookie, active } = s;
  try {
    const a = await s.fan('Ana Silvaexemplo'), b = await s.fan('Bia Souzaexemplo'), c = await s.fan('Caio Limaexemplo');
    const put = (tok, furia, opp, match = 1) => t.req('/api/predictions', { method: 'POST', body: { match_id: match, furia, opp }, headers: { 'x-fan-token': tok } });
    assert.equal((await put(a.fan_token, 2, 2)).status, 400, 'MD3 não termina 2-2');
    assert.equal((await put(a.fan_token, 3, 0)).status, 400);
    assert.equal((await t.req('/api/predictions', { method: 'POST', body: { match_id: 1, furia: 2, opp: 0 } })).status, 401, 'sem cadastro');
    assert.equal((await put(a.fan_token, 2, 1)).status, 200);
    assert.equal((await put(a.fan_token, 2, 0)).status, 200, 'editável antes do jogo');
    assert.equal((await put(b.fan_token, 2, 1)).status, 200);
    assert.equal((await put(c.fan_token, 1, 2)).status, 200);
    assert.equal((await put(c.fan_token, 3, 1, 3)).status, 200, 'MD5 aceita 3-1');
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM predictions WHERE match_id = 1').get().n, 3, 'um por torcedor por jogo');

    const agg = await t.req('/api/predictions/1');
    assert.deepEqual({ total: agg.json.total, win_pct: agg.json.win_pct }, { total: 3, win_pct: 67 });
    assert.ok(agg.json.top.n >= 1);
    for (const nm of ['Ana', 'Bia', 'Caio', 'Silvaexemplo']) assert.ok(!agg.text.includes(nm), 'agregado sem nomes');

    s.setClock(Date.parse('2026-12-11T12:00:00Z'));
    assert.equal((await put(a.fan_token, 2, 1)).status, 409, 'bloqueado no início do jogo');
    assert.equal((await t.req('/api/predictions/1', { method: 'DELETE', headers: { 'x-fan-token': a.fan_token } })).status, 409);

    const A = s.fanId(a.fan_token), B = s.fanId(b.fan_token), C = s.fanId(c.fan_token);
    const pts = (id, reason) => active('fan_id = ? AND reason = ? AND match_id = 1', id, reason);
    assert.equal((await t.req('/api/admin/matches/1/result', { method: 'PUT', cookie, body: { score_furia: 2, score_opp: 2 } })).status, 400);
    const r1 = await t.req('/api/admin/matches/1/result', { method: 'PUT', cookie, body: { score_furia: 2, score_opp: 0 } });
    assert.equal(r1.status, 200);
    assert.deepEqual([pts(A, 'prediction_winner'), pts(A, 'prediction_exact'), pts(B, 'prediction_winner'), pts(B, 'prediction_exact'), pts(C, 'prediction_winner')], [1, 1, 1, 0, 0]);
    assert.equal(s.db.prepare("SELECT value FROM points_ledger WHERE fan_id = ? AND reason = 'prediction_exact'").get(A).value, 3);
    assert.equal(s.db.prepare("SELECT value FROM points_ledger WHERE fan_id = ? AND reason = 'prediction_winner'").get(A).value, 1);
    // Correção: 2-1. Os lançamentos antigos são anulados e os novos creditados.
    const r2 = await t.req('/api/admin/matches/1/result', { method: 'PUT', cookie, body: { score_furia: 2, score_opp: 1 } });
    assert.equal(r2.json.voided, 3);
    assert.deepEqual([pts(A, 'prediction_winner'), pts(A, 'prediction_exact'), pts(B, 'prediction_winner'), pts(B, 'prediction_exact'), pts(C, 'prediction_winner')], [1, 0, 1, 1, 0]);
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM points_ledger WHERE reason LIKE 'prediction_%' AND voided_at IS NOT NULL").get().n, 3);
    const m = (await t.req('/api/matches')).json.matches.find((x) => x.id === 1);
    assert.deepEqual([m.status, m.score_furia, m.score_opp], ['encerrado', 2, 1]);
    assert.ok(s.db.prepare("SELECT 1 FROM audit_log WHERE action = 'match.result'").get());
  } finally { await s.t.close(); }
});

test('níveis: fronteiras, check-in anulado não conta e "faltam N"', async () => {
  const s = await setup();
  const { t, cookie } = s;
  try {
    const g = t.app.store.game;
    assert.deepEqual(g.levelOf(9), { level: null, checkins: 9, next: 'bronze', missing: 1, season: null });
    assert.equal(g.levelOf(10).level, 'bronze');
    assert.deepEqual([g.levelOf(49).level, g.levelOf(49).next, g.levelOf(49).missing], ['bronze', 'prata', 1]);
    assert.equal(g.levelOf(50).level, 'prata');
    assert.deepEqual([g.levelOf(149).level, g.levelOf(149).missing], ['prata', 1]);
    assert.deepEqual([g.levelOf(150).level, g.levelOf(150).next, g.levelOf(150).missing], ['ouro', null, 0]);
    assert.equal((await t.req('/api/admin/points-config', { method: 'PUT', cookie, body: { level_bronze: 5, level_silver: 3 } })).status, 400, 'níveis crescentes');
    assert.equal((await t.req('/api/admin/points-config', { method: 'PUT', cookie, body: { level_bronze: 2, level_silver: 3, level_gold: 5 } })).status, 200);
    s.setClock(T1);
    const r1 = await s.checkinNew('Ana Silvaexemplo');
    let lv = (await t.req(`/api/venues/${s.slug}?frente=esports`)).json.level;
    assert.deepEqual([lv.level, lv.checkins, lv.next, lv.missing, lv.season.name], [null, 1, 'bronze', 1, 'Major Singapore 2026']);
    await s.checkinNew('Bia Souzaexemplo');
    lv = (await t.req(`/api/venues/${s.slug}?frente=esports`)).json.level;
    assert.deepEqual([lv.level, lv.next, lv.missing], ['bronze', 'prata', 1]);
    await s.voidLedger("reason = 'checkin' AND fan_id = ?", s.fanId(r1.json.fan_token));
    lv = (await t.req(`/api/venues/${s.slug}?frente=esports`)).json.level;
    assert.deepEqual([lv.level, lv.checkins], [null, 1], 'anulado não conta');
    const card = (await t.req('/api/venues?frente=esports')).json.find((v) => v.slug === s.slug);
    assert.equal(card.level.checkins, 1);
    const rk = (await t.req('/api/ranking?tab=venues&frente=esports')).json.rows.find((v) => v.slug === s.slug);
    assert.equal(rk.level.missing, 1);
    assert.equal((await t.req('/api/cidade/sp/campinas?frente=esports')).json.venues[0].level.checkins, 1);
  } finally { await s.t.close(); }
});

test('sorteio: só check-in válido, sem repetição, exclusão, 404 sem publicar e sem dados completos', async () => {
  const s = await setup();
  const { t, cookie } = s;
  try {
    s.setClock(T1);
    const toks = [];
    for (const nm of ['Ana Silvaexemplo', 'Bia Souzaexemplo', 'Caio Limaexemplo', 'Duda Ramosexemplo']) toks.push((await s.checkinNew(nm)).json.fan_token);
    await s.voidLedger("reason = 'checkin' AND fan_id = ?", s.fanId(toks[3]));
    const raffle = (body) => t.req('/api/admin/raffles', { method: 'POST', cookie, body: { match_id: 1, ...body } });
    const r1 = await raffle({ count: 10 });
    assert.equal(r1.status, 201);
    assert.equal(r1.json.participants, 3, 'anulado fica de fora');
    const names = r1.json.winners.map((w) => w.name);
    assert.equal(new Set(names).size, 3, 'sem repetição');
    assert.ok(!names.includes('Duda Ramosexemplo'));
    assert.ok(r1.json.winners[0].whatsapp.startsWith('+55'), 'admin vê o WhatsApp');
    const r2 = await raffle({ count: 1, exclude_previous: true });
    assert.equal(r2.status, 409, 'todos já ganharam na temporada');
    const r3 = await raffle({ count: 1, venue_id: s.vid });
    assert.equal(r3.json.participants, 3);
    assert.equal((await t.req(`/sorteio/${r1.json.id}`)).status, 404);
    assert.equal((await t.req(`/api/raffles/${r1.json.id}`)).status, 404);
    assert.equal((await t.req(`/api/admin/raffles/${r1.json.id}.csv`)).status, 401, 'CSV só com login');
    const csv = await t.req(`/api/admin/raffles/${r1.json.id}.csv`, { cookie });
    assert.equal(csv.status, 200); assert.match(csv.text, /Silvaexemplo/);
    await t.req(`/api/admin/raffles/${r1.json.id}`, { method: 'PATCH', cookie, body: { published: true } });
    const pub = await t.req(`/api/raffles/${r1.json.id}`);
    assert.equal(pub.status, 200);
    assert.ok(pub.json.winners.some((w) => w.name === 'Ana S.' && w.city === 'São Paulo'));
    for (const bad of ['Silvaexemplo', 'Souzaexemplo', 'Limaexemplo', '+55', 'whatsapp']) assert.ok(!pub.text.includes(bad), `público sem ${bad}`);
    assert.equal((await t.req(`/sorteio/${r1.json.id}`)).status, 200);
    // Capitão vê os ganhadores do local (primeiro nome e inicial).
    const link = (await t.req(`/api/admin/venues/${s.vid}/host-link`, { method: 'POST', body: {}, cookie })).json.url.split('#t=')[1];
    const host = (await t.req('/api/host', { headers: { 'x-host-token': link } })).json;
    assert.ok(host.raffles.some((w) => w.name === 'Ana S.'));
    assert.ok(t.app.store.db.prepare("SELECT 1 FROM audit_log WHERE action = 'raffle.create'").get());
  } finally { await s.t.close(); }
});

test('conversão: lançamento nunca em duas rodadas, mínimo e teto, rodada imutável, CSV com login', async () => {
  const s = await setup();
  const { t, cookie, db } = s;
  try {
    const a = await s.fan('Ana Silvaexemplo'); // rsvp 1
    s.setClock(T1);
    await s.checkin(a.fan_token); // checkin 5
    await s.checkinNew('Bia Souzaexemplo'); // checkin 5
    db.prepare("UPDATE points_ledger SET created_at = '2026-12-11T12:30:00.000Z'").run();
    const base = { front: 'esports', start_date: '2026-12-01', end_date: '2026-12-31', rate: 2 };
    const prev = (await t.req('/api/admin/cash/preview', { method: 'POST', cookie, body: base })).json;
    assert.deepEqual(prev.rows.map((r) => [r.name, r.points, r.value]), [['Ana Silvaexemplo', 6, 3], ['Bia Souzaexemplo', 5, 2]]);
    const minimo = (await t.req('/api/admin/cash/preview', { method: 'POST', cookie, body: { ...base, min_points: 6 } })).json;
    assert.deepEqual(minimo.rows.map((r) => r.name), ['Ana Silvaexemplo']);
    // Teto: entram os lançamentos mais antigos que cabem (Ana: rsvp 1 cabe, check-in 5 não).
    const teto = (await t.req('/api/admin/cash/preview', { method: 'POST', cookie, body: { ...base, rate: 1, cap: 5 } })).json;
    assert.deepEqual(teto.rows.map((r) => [r.name, r.points]), [['Bia Souzaexemplo', 5], ['Ana Silvaexemplo', 1]], 'teto por torcedor');
    assert.equal((await t.req('/api/admin/cash', { method: 'POST', cookie, body: base })).status, 400, 'aprovar exige confirmação');
    const ok = await t.req('/api/admin/cash', { method: 'POST', cookie, body: { ...base, rate: 1, cap: 5, confirm: true } });
    assert.equal(ok.status, 201);
    assert.equal(ok.json.total_points, 6);
    // O check-in de Ana ficou fora pelo teto e entra numa próxima rodada; o resto não volta.
    const next = (await t.req('/api/admin/cash/preview', { method: 'POST', cookie, body: { ...base, rate: 1 } })).json;
    assert.deepEqual(next.rows.map((r) => [r.name, r.points]), [['Ana Silvaexemplo', 5]]);
    await t.req('/api/admin/cash', { method: 'POST', cookie, body: { ...base, rate: 1, confirm: true } });
    assert.equal((await t.req('/api/admin/cash', { method: 'POST', cookie, body: { ...base, rate: 1, confirm: true } })).status, 409, 'nada sobrou');
    const used = db.prepare('SELECT cash_round_id, COUNT(*) AS n FROM points_ledger WHERE cash_round_id IS NOT NULL GROUP BY cash_round_id').all();
    assert.deepEqual(used.map((u) => u.n), [2, 1]);
    // Converter não tira pontos do ranking nem do total do torcedor.
    const me = (await t.req('/api/me', { headers: { 'x-fan-token': a.fan_token } })).json;
    assert.equal(me.points, 6);
    assert.deepEqual(me.cash.map((c) => [c.points, c.value]), [[5, 5], [1, 1]]);
    assert.equal((await t.req('/api/ranking?tab=venues&frente=esports')).json.rows.find((r) => r.slug === s.slug).checkins, 2);
    assert.equal((await t.req('/api/admin/cash/1', { method: 'PATCH', cookie, body: { rate: 1 } })).status, 409, 'aprovada é imutável');
    assert.equal((await t.req('/api/admin/cash/1', { method: 'PATCH', cookie, body: { status: 'lancada' } })).json.status, 'lancada');
    assert.equal((await t.req('/api/admin/cash/1', { method: 'PATCH', cookie, body: { status: 'lancada' } })).status, 409);
    assert.equal((await t.req('/api/admin/cash/1.csv')).status, 401);
    const csv = await t.req('/api/admin/cash/1.csv', { cookie });
    assert.match(csv.text, /^﻿?nome,whatsapp,pontos,valor/);
    assert.match(csv.text, /Bia Souzaexemplo/);
  } finally { await s.t.close(); }
});

test('card: criado no check-in, removido na anulação, entrega em lote', async () => {
  const s = await setup();
  const { t, cookie, db } = s;
  try {
    s.setClock(T1);
    const a = await s.checkinNew('Ana Silvaexemplo'), b = await s.checkinNew('Bia Souzaexemplo');
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM card_grants WHERE status = 'pendente'").get().n, 2);
    const me = (await t.req('/api/me', { headers: { 'x-fan-token': a.json.fan_token } })).json;
    assert.deepEqual(me.cards.map((c) => [c.match_id, c.status]), [[1, 'pendente']]);
    await s.voidLedger("reason = 'checkin' AND fan_id = ?", s.fanId(b.json.fan_token));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM card_grants').get().n, 1);
    assert.equal((await t.req('/api/admin/cards.csv')).status, 401);
    const csv = await t.req('/api/admin/cards.csv?match=1', { cookie });
    assert.match(csv.text, /Ana Silvaexemplo/); assert.doesNotMatch(csv.text, /Bia Souzaexemplo/);
    assert.equal((await t.req('/api/admin/cards/deliver', { method: 'POST', cookie, body: { match_id: 1 } })).json.delivered, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM card_grants WHERE status = 'entregue'").get().n, 1);
    assert.equal((await t.req('/api/admin/cards')).status, 401);
  } finally { await s.t.close(); }
});
