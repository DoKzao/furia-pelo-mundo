'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { start, venueBody, fanBody } = require('./_helpers');
const { makeToken } = require('../src/checkin');
const { hashToken } = require('../src/util');

const T0 = Date.parse('2026-12-11T10:00:00Z'); // 2 h antes do jogo 1
const T1 = Date.parse('2026-12-11T12:30:00Z'); // durante o jogo 1 (check-in aberto, avaliação fechada)
const T2 = Date.parse('2026-12-11T14:30:00Z'); // 2h30 depois do início (avaliação aberta)

// JPEG mínimo com APP1 (EXIF), APP13 (IPTC) e comentário; PNG mínimo com tEXt.
function jpegWithExif() {
  const seg = (m, body) => Buffer.concat([Buffer.from([0xff, m]), Buffer.from([(body.length + 2) >> 8, (body.length + 2) & 255]), body]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')),
    seg(0xe1, Buffer.from('Exif\0\0GPSSECRETO-23.55,-46.63')), seg(0xed, Buffer.from('Photoshop 3.0\0IPTCSECRETO')), seg(0xfe, Buffer.from('COMSECRETO')),
    seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])), Buffer.from('dadosdaimagem'), Buffer.from([0xff, 0xd9])]);
}
function pngWithText() {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type, 'latin1'), data])) >>> 0);
    return Buffer.concat([len, Buffer.from(type, 'latin1'), data, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('tEXt', Buffer.from('Comment\0TEXTOSECRETO')),
    chunk('iTXt', Buffer.from('XML:com.adobe.xmp\0\0\0\0\0XMPSECRETO')), chunk('IDAT', zlib.deflateSync(Buffer.from([0, 0, 0, 0]))), chunk('IEND', Buffer.alloc(0))]);
}
const dataUrl = (buf, type = 'jpeg') => `data:image/${type};base64,${buf.toString('base64')}`;

async function setup(opts = {}) {
  let clock = T0;
  const t = await start({ now: () => clock, checkinSecret: 's', trustProxy: true, ...opts });
  const cookie = await t.login();
  const db = t.app.store.db;
  const approve = async (body) => {
    const c = await t.req('/api/venues', { method: 'POST', body });
    const vid = db.prepare('SELECT id FROM venues WHERE slug = ?').get(c.json.slug).id;
    await t.req('/api/admin/venues/' + vid, { method: 'PATCH', body: { status: 'aprovado' }, cookie });
    return { slug: c.json.slug, vid };
  };
  const hostToken = async (vid) => (await t.req(`/api/admin/venues/${vid}/host-link`, { method: 'POST', body: {}, cookie })).json.url.split('#t=')[1];
  const sid = (vid, match = 1) => db.prepare('SELECT id FROM screenings WHERE venue_id = ? AND match_id = ?').get(vid, match).id;
  let n = 0;
  const phone = () => `(11) 9${String(6000 + ++n)}-${String(1000 + n).slice(-4)}`;
  const fan = async (slug, name = 'Ana Silvaexemplo') => {
    const r = await t.req('/api/rsvp', { method: 'POST', body: { venue: slug, match_id: 1, age_decl: 'maior', fan: fanBody({ name, whatsapp: phone() }) } });
    assert.equal(r.status, 200, r.text);
    return r.json.fan_token;
  };
  const checkin = (vid, fanToken, match = 1) => t.req('/api/checkin', { method: 'POST', body: { token: makeToken('s', sid(vid, match), clock).token, fan_token: fanToken } });
  const fanId = (token) => db.prepare('SELECT id FROM fans WHERE token_hash = ?').get(hashToken(token)).id;
  return { t, cookie, db, approve, hostToken, sid, fan, checkin, fanId, setClock: (v) => { clock = v; } };
}

test('kit e relatório: 401 sem token, 200 com o capitão e com o admin, relatório sem nomes', async () => {
  const s = await setup();
  const { t, cookie } = s;
  try {
    const { slug, vid } = await s.approve(venueBody());
    const other = await s.approve(venueBody({ name: 'Bar Vizinho', host: { name: 'Zé Vizinho', whatsapp: '(21) 91111-2222', consent_data: true } }));
    const tok = await s.hostToken(vid), tokOther = await s.hostToken(other.vid);
    for (const p of [`/api/kit/${slug}`, `/api/kit/${slug}/relatorio`]) {
      assert.equal((await t.req(p)).status, 401, p);
      assert.equal((await t.req(p, { headers: { 'x-host-token': tok } })).status, 200, p);
      assert.equal((await t.req(p, { cookie })).status, 200, p);
      assert.equal((await t.req(p, { headers: { 'x-host-token': tokOther } })).status, 403, p);
      assert.equal((await t.req(p, { headers: { 'x-host-token': 'falso' } })).status, 401, p);
    }
    const kit = (await t.req(`/api/kit/${slug}?frente=esports`, { headers: { 'x-host-token': tok } })).json;
    assert.equal(kit.front, 'esports');
    assert.equal(kit.next_id, 1, 'padrão: próximo jogo');
    assert.match(kit.url, new RegExp(`/toca/${slug}\\?frente=esports$`));
    assert.equal((await t.req(`/kit/${slug}`)).status, 200);
    assert.equal((await t.req(`/kit/${slug}/relatorio`)).status, 200);
    // Relatório: agregados, pico por hora, nenhum nome.
    const a = await s.fan(slug, 'Ana Silvaexemplo'), b = await s.fan(slug, 'Bruno Costaexemplo');
    s.setClock(T1);
    assert.equal((await s.checkin(vid, a)).status, 200);
    assert.equal((await s.checkin(vid, b)).status, 200);
    const rep = await t.req(`/api/kit/${slug}/relatorio`, { headers: { 'x-host-token': tok } });
    const g1 = rep.json.games.find((g) => g.id === 1);
    assert.equal(g1.confirmed, 2); assert.equal(g1.checkins, 2);
    assert.deepEqual(g1.peak, { hour: '2026-12-11T12:00:00Z', n: 2 });
    for (const nm of ['Ana', 'Bruno', 'Silvaexemplo', 'Carlos']) assert.ok(!rep.text.includes(nm), `relatório expõe ${nm}`);
  } finally { await s.t.close(); }
});

test('mural: check-in válido, limites, metadados removidos, moderação, denúncia e apagar cadastro', async () => {
  const s = await setup();
  const { t, cookie, db } = s;
  try {
    const { slug, vid } = await s.approve(venueBody());
    const a = await s.fan(slug), sem = await s.fan(slug, 'Bia Semcheckin');
    s.setClock(T1);
    await s.checkin(vid, a);
    const up = (tok, body) => t.req('/api/photos', { method: 'POST', headers: { 'x-fan-token': tok }, body: { venue: slug, match_id: 1, consent: true, data: dataUrl(jpegWithExif()), ...body } });
    assert.equal((await up(sem)).status, 403, 'sem check-in');
    assert.equal((await up(a, { consent: false })).status, 400, 'sem consentimento');
    assert.equal((await up(a, { data: dataUrl(Buffer.from('GIF89a-falso'), 'png') })).status, 400, 'bytes iniciais');
    const big = Buffer.alloc(5 * 1024 * 1024 + 1); big[0] = 0xff; big[1] = 0xd8; big[2] = 0xff;
    assert.equal((await up(a, { data: dataUrl(big) })).status, 413, 'maior que 5 MB');
    const r1 = await up(a);
    assert.equal(r1.status, 201, r1.text);
    const r2 = await up(a, { data: dataUrl(pngWithText(), 'png') });
    assert.equal(r2.status, 201, r2.text);
    assert.equal((await up(a)).status, 201);
    assert.equal((await up(a)).status, 409, 'limite de 3 por jogo');
    const files = db.prepare('SELECT id, file FROM photos ORDER BY id').all();
    const fileOf = (f) => path.join(t.app.uploadDir, 'mural', f);
    const jpg = fs.readFileSync(fileOf(files[0].file)), png = fs.readFileSync(fileOf(files[1].file));
    for (const sec of ['GPSSECRETO', 'IPTCSECRETO', 'COMSECRETO', 'Exif']) assert.ok(!jpg.includes(sec), `JPEG manteve ${sec}`);
    assert.ok(jpg.includes('JFIF') && jpg.includes('dadosdaimagem'));
    assert.deepEqual([...jpg.subarray(-2)], [0xff, 0xd9]);
    for (const sec of ['TEXTOSECRETO', 'XMPSECRETO', 'tEXt', 'iTXt']) assert.ok(!png.includes(sec), `PNG manteve ${sec}`);
    assert.ok(png.includes('IHDR') && png.includes('IDAT') && png.includes('IEND'));
    assert.match(files[0].file, /^[A-Za-z0-9_-]{24}\.jpg$/, 'nome aleatório');
    // Pendente fora do público (nem pelo endereço do arquivo, nem por /uploads/mural).
    assert.equal((await t.req(`/api/venues/${slug}/photos`)).json.total, 0);
    assert.equal((await t.req(`/foto/${files[0].file}`)).status, 404);
    assert.equal((await t.req(`/uploads/mural/${files[0].file}`)).status, 404);
    assert.equal((await t.req(`/foto/${files[0].file}`, { cookie })).status, 200, 'admin vê para moderar');
    assert.equal((await t.req('/api/admin/photos?status=pendente', { cookie })).json.length, 3);
    for (const f of files.slice(0, 2)) assert.equal((await t.req('/api/admin/photos/' + f.id, { method: 'PATCH', cookie, body: { status: 'aprovada' } })).status, 200);
    const g = await t.req(`/api/venues/${slug}/photos`);
    assert.equal(g.json.total, 2);
    assert.equal(g.json.photos[0].id, files[1].id, 'mais recentes primeiro');
    assert.ok(!g.text.includes('Ana') && !g.text.includes('fan'), 'galeria sem nome de quem enviou');
    assert.equal((await t.req(g.json.photos[0].url)).status, 200);
    // Denúncias: 1 por foto por IP por dia; com 3, volta para pendente.
    const rep = (ip) => t.req(`/api/photos/${files[0].id}/report`, { method: 'POST', body: {}, headers: { 'x-forwarded-for': ip } });
    assert.equal((await rep('10.0.0.1')).status, 201);
    assert.equal((await rep('10.0.0.1')).status, 429);
    assert.equal((await rep('10.0.0.2')).status, 201);
    assert.equal(db.prepare('SELECT status FROM photos WHERE id = ?').get(files[0].id).status, 'aprovada');
    assert.equal((await rep('10.0.0.3')).status, 201);
    assert.equal(db.prepare('SELECT status FROM photos WHERE id = ?').get(files[0].id).status, 'pendente');
    assert.equal((await t.req(`/api/venues/${slug}/photos`)).json.total, 1);
    // O torcedor apaga a própria foto; apagar o cadastro apaga as fotos e os arquivos.
    const mine = (await t.req('/api/me/photos', { headers: { 'x-fan-token': a } })).json;
    assert.equal(mine.length, 3);
    assert.equal((await t.req('/api/me/photos/' + files[2].id, { method: 'DELETE', headers: { 'x-fan-token': sem } })).status, 404, 'foto de outra pessoa');
    assert.equal((await t.req('/api/me/photos/' + files[2].id, { method: 'DELETE', headers: { 'x-fan-token': a } })).status, 200);
    assert.ok(!fs.existsSync(fileOf(files[2].file)));
    assert.equal((await t.req('/api/me', { method: 'DELETE', headers: { 'x-fan-token': a } })).status, 200);
    for (const f of files) assert.ok(!fs.existsSync(fileOf(f.file)), 'arquivo apagado com o cadastro');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM photos').get().n, 0);
    // Check-in anulado não vale para enviar.
    const b = await s.fan(slug, 'Caio Anuladoexemplo');
    await s.checkin(vid, b);
    const lid = db.prepare("SELECT id FROM points_ledger WHERE reason = 'checkin' AND fan_id = ?").get(s.fanId(b)).id;
    await t.req(`/api/admin/ledger/${lid}/void`, { method: 'POST', cookie, body: { reason: 'teste' } });
    assert.equal((await up(b)).status, 403);
  } finally { await s.t.close(); }
});

test('checklist do capitão: marcar, desmarcar e só o capitão do local', async () => {
  const s = await setup();
  const { t, cookie } = s;
  try {
    const { vid } = await s.approve(venueBody());
    const other = await s.approve(venueBody({ name: 'Bar Vizinho', host: { name: 'Zé Vizinho', whatsapp: '(21) 91111-2222', consent_data: true } }));
    const tok = await s.hostToken(vid), tokOther = await s.hostToken(other.vid);
    const sid = s.sid(vid);
    const put = (tk, body) => t.req('/api/host/checklist/' + sid, { method: 'PUT', headers: tk ? { 'x-host-token': tk } : {}, body });
    assert.equal((await put(null, { item: 'tv_som', done: true })).status, 401);
    assert.equal((await put(tokOther, { item: 'tv_som', done: true })).status, 404, 'outro local');
    assert.equal((await put(tok, { item: 'inventado', done: true })).status, 400);
    assert.equal((await put(tok, { item: 'tv_som', done: true })).json.marks.length, 1);
    assert.equal((await put(tok, { item: 'sinal', done: true })).json.marks.length, 2);
    assert.deepEqual((await t.req('/api/host', { headers: { 'x-host-token': tok } })).json.extra.checklist[sid].sort(), ['sinal', 'tv_som']);
    assert.equal((await put(tok, { item: 'tv_som', done: false })).json.marks.length, 1);
    const sig = (await t.req('/api/admin/signals?match=1', { cookie })).json;
    assert.equal(sig.rows.find((r) => r.screening_id === sid).checklist, 1);
    assert.equal(sig.checklist_total, 6);
    assert.equal(t.app.store.db.prepare("SELECT COUNT(*) AS n FROM points_ledger WHERE reason LIKE '%check%list%'").get().n, 0, 'sem pontuação');
  } finally { await s.t.close(); }
});

test('avaliação: check-in válido, janela de 2 h, uma por torcedor, média pública só com 5+, comentário nunca público', async () => {
  const s = await setup();
  const { t, cookie, db } = s;
  try {
    const { slug, vid } = await s.approve(venueBody());
    const tok = await s.hostToken(vid);
    const fans = [];
    for (let i = 0; i < 5; i++) fans.push(await s.fan(slug, `Fã${i} Avaliadorexemplo`));
    const sem = await s.fan(slug, 'Bia Semcheckin');
    s.setClock(T1);
    for (const f of fans) await s.checkin(vid, f);
    const sid = s.sid(vid);
    const rev = (tk, body = {}) => t.req('/api/reviews', { method: 'POST', headers: { 'x-fan-token': tk }, body: { screening_id: sid, rating: 4, again: true, comment: 'ComentarioSecreto', ...body } });
    assert.equal((await rev(fans[0])).status, 409, 'antes de 2 h');
    assert.equal((await t.req('/api/me/reviews', { headers: { 'x-fan-token': fans[0] } })).json[0].open, false);
    s.setClock(T2);
    assert.equal((await rev(sem)).status, 403, 'sem check-in');
    assert.equal((await rev(fans[0], { rating: 6 })).status, 400);
    assert.equal((await rev(fans[0], { comment: 'x'.repeat(300) })).status, 200);
    assert.equal(db.prepare('SELECT length(comment) AS n FROM reviews').get().n, 280, 'comentário cortado em 280');
    const ed = await rev(fans[0], { rating: 5 });
    assert.equal(ed.json.updated, true);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reviews').get().n, 1, 'uma por torcedor');
    for (const f of fans.slice(1, 4)) assert.equal((await rev(f, { rating: 3, again: false })).status, 200);
    assert.equal((await t.req(`/api/venues/${slug}`)).json.reviews, null, '4 respostas: nada público');
    assert.deepEqual((await t.req('/api/host', { headers: { 'x-host-token': tok } })).json.extra.reviews, { avg: 3.5, total: 4 });
    assert.equal((await rev(fans[4], { rating: 3 })).status, 200);
    const pub = await t.req(`/api/venues/${slug}`);
    assert.deepEqual(pub.json.reviews, { avg: 3.4, total: 5 });
    assert.ok(!pub.text.includes('ComentarioSecreto') && !pub.text.includes('Avaliadorexemplo'));
    assert.ok(!(await t.req('/api/host', { headers: { 'x-host-token': tok } })).text.includes('ComentarioSecreto'), 'capitão sem comentário');
    assert.ok(!(await t.req(`/api/kit/${slug}/relatorio`, { headers: { 'x-host-token': tok } })).text.includes('ComentarioSecreto'));
    const adm = await t.req('/api/admin/reviews', { cookie });
    assert.equal(adm.json.length, 5);
    assert.ok(adm.text.includes('ComentarioSecreto'));
    assert.equal((await t.req('/api/admin/reviews.csv', { cookie })).status, 200);
    assert.equal((await t.req('/api/admin/reviews')).status, 401);
    // Editável por 7 dias.
    s.setClock(T2 + 8 * 86400e3);
    assert.equal((await rev(fans[1], { rating: 1 })).status, 409);
  } finally { await s.t.close(); }
});

test('parceiro: pendente fora do público, aprovada aparece, vencida some, só https', async () => {
  const s = await setup();
  const { t, cookie } = s;
  try {
    const { slug, vid } = await s.approve(venueBody());
    const tok = await s.hostToken(vid);
    // Lote 6A: parceria fechada por padrão; este teste cobre o local com a parceria aberta pelo admin.
    assert.equal((await t.req('/api/admin/venues/' + vid, { method: 'PATCH', cookie, body: { partner_open: true } })).status, 200);
    const put = (body) => t.req('/api/host/partner', { method: 'PUT', headers: { 'x-host-token': tok }, body });
    assert.equal((await put({ offer: 'Combo do torcedor', site: 'http://bar.example.com' })).status, 400);
    assert.equal((await put({ offer: 'Combo do torcedor', site: 'javascript:alert(1)' })).status, 400);
    assert.equal((await put({ offer: 'Combo do torcedor', until: '2026-12-31', site: 'https://bar.example.com/combo' })).status, 200);
    const pubOf = async () => ({ one: (await t.req(`/api/venues/${slug}`)).json.partner, list: (await t.req('/api/venues')).json.find((v) => v.slug === slug).partner });
    assert.deepEqual(await pubOf(), { one: null, list: null }, 'pendente fora do público');
    assert.ok(!(await t.req(`/api/venues/${slug}`)).text.includes('Combo'));
    assert.equal((await t.req(`/api/admin/venues/${vid}/partner`, { method: 'PATCH', cookie, body: { status: 'aprovado' } })).status, 200);
    const ok = await pubOf();
    assert.deepEqual(ok.one, { offer: 'Combo do torcedor', until: '2026-12-31', site: 'https://bar.example.com/combo' });
    assert.deepEqual(ok.list, ok.one, 'cartão do mapa também');
    // Nova proposta volta para pendente; vencida some mesmo aprovada.
    await put({ offer: 'Combo antigo', until: '2026-12-01' });
    assert.equal((await pubOf()).one, null);
    await t.req(`/api/admin/venues/${vid}/partner`, { method: 'PATCH', cookie, body: { status: 'aprovado' } });
    assert.equal((await pubOf()).one, null, 'vencida');
    assert.equal((await t.req('/api/host', { headers: { 'x-host-token': tok } })).json.extra.partner.status, 'aprovado');
  } finally { await s.t.close(); }
});

test('caravanas: pendente fora do público, contato só com aceite e por redirecionamento, limite por IP', async () => {
  const s = await setup({ hostContactLimit: 3 });
  const { t, cookie } = s;
  try {
    const { slug } = await s.approve(venueBody());
    const a = await s.fan(slug, 'Ana Caravanaexemplo');
    const body = (extra = {}) => ({ frente: 'esports', match_id: 1, city: 'Campinas', uf: 'SP', departure_point: 'Praça Central', departure_at: '2026-12-11T11:00:00Z',
      destination: 'Bar do Teste', seats: 20, ...extra });
    assert.equal((await t.req('/api/caravans', { method: 'POST', body: body() })).status, 401, 'só cadastrado');
    const post = (extra) => t.req('/api/caravans', { method: 'POST', headers: { 'x-fan-token': a }, body: body(extra) });
    assert.equal((await post({ departure_at: '2026-12-01T08:00:00Z' })).status, 400, 'saída no passado');
    assert.equal((await post({ frente: 'futebol' })).status, 400, 'jogo de outra frente');
    const c1 = await post();
    assert.equal(c1.status, 201); assert.equal(c1.json.status, 'pendente');
    const c2 = await post({ contact_public: true, uf: 'SP' });
    assert.equal((await t.req('/api/caravans')).json.length, 0, 'pendente fora do público');
    assert.equal((await t.req(`/caravana/${c2.json.id}/falar`)).status, 404);
    for (const c of [c1, c2]) assert.equal((await t.req('/api/admin/caravans/' + c.json.id, { method: 'PATCH', cookie, body: { status: 'aprovada' } })).status, 200);
    const list = await t.req('/api/caravans?frente=esports&uf=SP&match=1');
    assert.equal(list.json.length, 2);
    assert.equal(list.json[0].organizer, 'Ana');
    assert.ok(!list.text.includes('Caravanaexemplo') && !/whatsapp|9600\d/.test(list.text));
    assert.equal(list.json.find((k) => k.id === c1.json.id).contact_link, null);
    assert.equal((await t.req('/api/caravans?uf=RJ')).json.length, 0);
    assert.equal((await t.req('/api/caravans?frente=futebol')).json.length, 0);
    assert.equal((await t.req('/api/cidade/sp/campinas?frente=esports')).json.caravans.length, 2, 'bloco na página da cidade');
    assert.equal((await t.req(`/caravana/${c1.json.id}/falar`)).status, 404, 'sem aceite');
    const go = await t.req(`/caravana/${c2.json.id}/falar`);
    assert.equal(go.status, 302);
    assert.match(go.headers.get('location'), /^https:\/\/wa\.me\/55119\d+\?text=/);
    assert.equal((await t.req(`/caravana/${c2.json.id}/falar`)).status, 429, 'limite por IP (3 acessos por hora neste teste)');
    assert.equal((await t.req('/caravanas')).status, 200);
    assert.equal((await t.req('/api/admin/caravans')).status, 401);
  } finally { await s.t.close(); }
});

test('selo oficial: 409 com item faltando; SendFlow real nasce com checklist; revisão vencida na saúde', async () => {
  const s = await setup();
  const { t, cookie, db } = s;
  try {
    const r = await t.req('/api/groups', { method: 'POST', body: { name: 'Furiosos de Campinas', type: 'regiao', language: 'pt', uf: 'SP', invite_url: 'https://chat.whatsapp.com/CampinasCodigo1',
      admin_declared: true, rules_accepted: true, submitter: { name: 'Rita Indicaexemplo', whatsapp: '(11) 94433-2299', consent_data: true } } });
    assert.equal(r.status, 201);
    const gid = db.prepare("SELECT id FROM groups WHERE name = 'Furiosos de Campinas'").get().id;
    const patch = (body) => t.req('/api/admin/groups/' + gid, { method: 'PATCH', cookie, body });
    const check = (item, done = true) => t.req(`/api/admin/groups/${gid}/checks`, { method: 'PUT', cookie, body: { item, done } });
    let p = await patch({ status: 'aprovado', badge: 'oficial' });
    assert.equal(p.status, 409);
    assert.equal(p.json.missing.length, 5);
    for (const k of ['admin_org', 'regras', 'descricao_imagem', 'convite']) assert.equal((await check(k)).status, 200);
    assert.equal((await check('inventado')).status, 400);
    p = await patch({ status: 'aprovado', badge: 'oficial' });
    assert.equal(p.status, 409);
    assert.deepEqual(p.json.missing, ['revisao']);
    assert.match(p.json.error, /Revisão feita/);
    assert.equal((await check('revisao')).status, 200);
    assert.equal((await patch({ status: 'aprovado', badge: 'oficial' })).status, 200);
    assert.ok(db.prepare('SELECT reviewed_at FROM groups WHERE id = ?').get(gid).reviewed_at);
    // Desmarcar não derruba o selo.
    await check('regras', false);
    assert.equal(db.prepare('SELECT badge FROM groups WHERE id = ?').get(gid).badge, 'oficial');
    const health = async () => (await t.req('/api/admin/health', { cookie })).json.items.find((i) => i.key === 'groups_review_expired').count;
    assert.equal(await health(), 0);
    db.prepare("UPDATE groups SET reviewed_at = '2026-09-01T00:00:00Z' WHERE id = ?").run(gid);
    assert.equal(await health(), 1, 'revisão vencida (60 dias)');
    assert.equal((await t.req('/api/admin/points-config', { method: 'PUT', cookie, body: { group_review_days: 120 } })).status, 200);
    assert.equal(await health(), 0, 'prazo configurável');
    assert.equal(db.prepare('SELECT badge FROM groups WHERE id = ?').get(gid).badge, 'oficial', 'o selo não cai sozinho');
    // Importação não dá selo oficial sem checklist.
    const imp = (await t.req('/api/admin/groups/import', { method: 'POST', cookie, body: { csv: 'name;type;language;invite_url;status;badge\nImportado Oficial;regiao;pt;https://chat.whatsapp.com/ImpCodigo2;aprovado;oficial\n' } })).json;
    assert.equal(imp.created, 0);
    // SendFlow em modo real: grupo oficial com o checklist marcado pelo ator sendflow.
    const { vid } = await s.approve(venueBody());
    const venue = db.prepare('SELECT * FROM venues WHERE id = ?').get(vid);
    t.app.store.groups.upsertSendflowGroup(venue, { id: 'sf-1', invite_url: 'https://chat.whatsapp.com/SendflowReal1' });
    const sf = db.prepare("SELECT id, badge, reviewed_at FROM groups WHERE source = 'sendflow'").get();
    assert.equal(sf.badge, 'oficial');
    assert.ok(sf.reviewed_at);
    assert.deepEqual(db.prepare('SELECT DISTINCT actor FROM group_checks WHERE group_id = ?').all(sf.id).map((x) => x.actor), ['sendflow']);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM group_checks WHERE group_id = ?').get(sf.id).n, 5);
  } finally { await s.t.close(); }
});

test('saúde: 401 sem login; cada contagem zerada e depois positiva', async () => {
  const s = await setup();
  const { t, cookie, db } = s;
  try {
    assert.equal((await t.req('/api/admin/health')).status, 401);
    const h = async () => Object.fromEntries((await t.req('/api/admin/health', { cookie })).json.items.map((i) => [i.key, i.count]));
    const keys = ['venues_pending', 'groups_pending', 'venues_no_host_link', 'checklist_empty', 'signal_untested', 'matches_no_score', 'groups_reported',
      'groups_review_expired', 'groups_full_no_next', 'photos_pending', 'photos_reported', 'caravans_pending', 'partner_pending', 'sendflow_errors', 'cash_unlaunched', 'cards_pending',
      'forum_analysis', // Lote 5B (a contagem positiva é testada em lote5b.test.js)
      'venues_unconfirmed', // local aprovado sem confirmar jogo em aberto
      'torcidas_pending', // Lote 6A: torcidas e solicitações aguardando revisão
      'sendflow_sync_stale', 'groups_sf_missing', 'groups_sf_new', 'support_new', // Lote 6B-1 (contagens positivas em lote6b1.test.js)
      'partner_decl_pending', // Lote 6C-2: parceiros declarados (contagem positiva em lote6c2.test.js)
      'atendimento_new', // Lote 6E-2: mensagens de atendimento novas (contagem positiva em lote6e2.test.js)
      'bar_tips_new', // Lote 6G: bares indicados novos (contagem positiva em lote6g.test.js)
      'matches_stale']; // jogo que já começou e segue em aberto (a contagem com relógio é testada em proximo-jogo.test.js)
    const zero = await h();
    assert.deepEqual(Object.keys(zero).sort(), [...keys].sort());
    for (const k of keys) assert.equal(zero[k], 0, `${k} começa zerado`);

    const old = '2026-12-01T00:00:00.000Z';
    await t.req('/api/venues', { method: 'POST', body: venueBody({ name: 'Bar Pendente', host: { name: 'Zé Pendente', whatsapp: '(21) 93333-4444', consent_data: true } }) });
    // Pendente há menos de 24 h ainda não conta.
    db.prepare("UPDATE venues SET created_at = '2026-12-11T09:00:00.000Z' WHERE status = 'pendente'").run();
    assert.equal((await h()).venues_pending, 0);
    db.prepare("UPDATE venues SET created_at = ? WHERE status = 'pendente'").run(old);
    const gp = (name, code, extra = {}) => t.req('/api/groups', { method: 'POST', body: { name, type: 'regiao', language: 'pt', uf: 'SP', invite_url: 'https://chat.whatsapp.com/' + code,
      admin_declared: true, rules_accepted: true, submitter: { name: 'Rita Indicaexemplo', whatsapp: '(11) 94433-2299', consent_data: true }, ...extra } });
    await gp('Grupo Pendente', 'PendCodigo1');
    db.prepare("UPDATE groups SET created_at = ? WHERE status = 'pendente'").run(old);
    // Local aprovado sem link, com jogo em até 48 h, sem checklist e com sinal não testado.
    const { slug, vid } = await s.approve(venueBody());
    await t.req('/api/admin/matches/3', { method: 'PATCH', cookie, body: { status: 'encerrado' } });
    const demoGroup = db.prepare("SELECT slug FROM groups WHERE is_demo = 1 AND status = 'aprovado' ORDER BY id LIMIT 1").get().slug;
    assert.equal((await t.req(`/api/groups/${demoGroup}/report`, { method: 'POST', body: { reason: 'expirou' } })).status, 201);
    await gp('Grupo Oficial Velho', 'OficialCodigo2');
    await gp('Grupo Lotado', 'LotadoCodigo3', { type: 'evento' });
    for (const [name, body] of [['Grupo Oficial Velho', { status: 'aprovado' }], ['Grupo Lotado', { status: 'aprovado', full: true }]]) {
      const id = db.prepare('SELECT id FROM groups WHERE name = ?').get(name).id;
      assert.equal((await t.req('/api/admin/groups/' + id, { method: 'PATCH', cookie, body })).status, 200);
    }
    db.prepare("UPDATE groups SET badge = 'oficial', reviewed_at = ? WHERE name = 'Grupo Oficial Velho'").run('2026-01-01T00:00:00Z');
    const a = await s.fan(slug);
    const fid = s.fanId(a);
    const ph = db.prepare("INSERT INTO photos (venue_id, match_id, fan_id, file, status, consent_at, created_at) VALUES (?, 1, ?, ?, ?, ?, ?)");
    ph.run(vid, fid, 'aaaaaaaaaaaaaaaaaaaaaaaa.jpg', 'pendente', old, old);
    const rid = ph.run(vid, fid, 'bbbbbbbbbbbbbbbbbbbbbbbb.jpg', 'aprovada', old, old).lastInsertRowid;
    db.prepare('INSERT INTO photo_reports (photo_id, ip_hash, created_at) VALUES (?, ?, ?)').run(rid, 'x', old);
    assert.equal((await t.req('/api/caravans', { method: 'POST', headers: { 'x-fan-token': a }, body: { frente: 'esports', city: 'Campinas', uf: 'SP', departure_point: 'Praça',
      departure_at: '2026-12-12T08:00:00Z', destination: 'Bar' } })).status, 201);
    db.prepare("UPDATE venues SET partner_offer = 'Combo', partner_status = 'pendente' WHERE id = ?").run(vid);
    db.prepare(`UPDATE venues SET partner_decl = '{"name":"Loja X","category":"moda"}', partner_decl_status = 'pendente' WHERE id = ?`).run(vid); // Lote 6C-2
    db.prepare("INSERT INTO sendflow_jobs (venue_id, status, error) VALUES (?, 'erro', 'falhou')").run(vid);
    db.prepare("INSERT INTO cash_rounds (front, start_date, end_date, rate, status, created_at) VALUES ('esports', '2026-11-01', '2026-11-30', 10, 'aprovada', ?)").run(old);
    db.prepare("INSERT INTO card_grants (fan_id, match_id, venue_id, created_at) VALUES (?, 3, ?, ?)").run(fid, vid, old);
    db.prepare("INSERT INTO forum_topics (front, tag, title, body, fan_id, status, last_activity_at, created_at) VALUES ('esports', 'jogo', 'Tópico', 'x', ?, 'analise', ?, ?)").run(fid, old, old);
    // Local aprovado que não confirmou nenhum jogo (sem exibição cadastrada).
    db.prepare(`INSERT INTO venues (slug, name, type, address, city, uf, lat, lng, status, not_residence_at)
      VALUES ('bar-sem-confirmar', 'Bar Sem Confirmar', 'bar', 'Rua dos Testes, 9', 'Campinas', 'SP', -22.9, -47.06, 'aprovado', ?)`).run(old);
    // Lote 6A: torcida criada pelo público (pendente).
    assert.equal((await t.req('/api/torcidas', { method: 'POST', body: { name: 'Torcida Pendente', city: 'Campinas', uf: 'SP',
      captain: { name: 'Zé Capitão', whatsapp: '(21) 93333-4499', consent_data: true } } })).status, 201);
    // Jogo iniciado há dias e nunca encerrado.
    db.prepare("INSERT INTO matches (modality_id, championship, stage, opponent, start_utc, status) VALUES ('cs2', 'Teste', 'Esquecido', 'Time Velho', ?, 'agendado')").run(old);
    // Lote 6B-1: grupo do SendFlow importado (pendente, nunca sincronizado), grupo que sumiu do SendFlow e apoio novo.
    assert.equal((await t.req('/api/admin/groups/import', { method: 'POST', cookie, body: { csv: 'name,type,invite_url,sendflow_id\nGrupo SF Novo,regiao,https://chat.whatsapp.com/SfNovo1,sf-novo-1\nGrupo SF Sumiu,regiao,https://chat.whatsapp.com/SfSumiu1,sf-sumiu-1' } })).json.created, 2);
    db.prepare("UPDATE groups SET sf_missing_at = ?, status = 'pausado' WHERE sendflow_id = 'sf-sumiu-1'").run(old);
    assert.equal((await t.req('/api/apoios', { method: 'POST', body: { business: 'Loja Teste', category: 'outro', city: 'Campinas', uf: 'SP', forms: ['brindes'],
      responsible: { name: 'Zé Apoio', whatsapp: '(21) 93333-4498' }, consent: true } })).status, 201);
    // Lote 6E-2: mensagem de atendimento nova.
    assert.equal((await t.req('/api/atendimento', { method: 'POST', body: { topic: 'site', name: 'Zé Dúvida', email: 'ze@exemplo.com', message: 'Como funciona?', consent: true } })).status, 201);
    // Lote 6G: bar indicado novo.
    assert.equal((await t.req('/api/indicar-bar', { method: 'POST', body: { bar_name: 'Bar Saúde', city: 'Campinas', uf: 'SP' } })).status, 201);

    const pos = await h();
    for (const k of keys) assert.ok(pos[k] >= 1, `${k} positivo (${pos[k]})`);
    db.prepare("DELETE FROM matches WHERE opponent = 'Time Velho'").run();
    assert.equal((await h()).matches_stale, 0, 'matches_stale resolvido');
    const full = (await t.req('/api/admin/health', { cookie })).json;
    assert.equal(full.tabs.fotos, 2);
    assert.ok(full.items.every((i) => i.tab && i.label));
    // O local extra só existia para a contagem de "sem confirmar"; removido, o item volta a zero e não polui os demais.
    db.prepare("DELETE FROM venues WHERE slug = 'bar-sem-confirmar'").run();
    assert.equal((await h()).venues_unconfirmed, 0, 'venues_unconfirmed resolvido');

    // Resolvidos, voltam a zero.
    const tok = await s.hostToken(vid);
    for (const m of [1, 2]) { // os dois jogos em até 48 h
      await t.req('/api/host/checklist/' + s.sid(vid, m), { method: 'PUT', headers: { 'x-host-token': tok }, body: { item: 'tv_som', done: true } });
      await t.req(`/api/admin/screenings/${s.sid(vid, m)}/signal`, { method: 'PATCH', cookie, body: { signal_test: 'ok' } });
    }
    await t.req('/api/admin/matches/3/result', { method: 'PUT', cookie, body: { score_furia: 3, score_opp: 1 } });
    db.prepare("INSERT INTO sendflow_jobs (venue_id, status) VALUES (?, 'ok')").run(vid);
    await t.req(`/api/admin/venues/${vid}/partner`, { method: 'PATCH', cookie, body: { status: 'aprovado' } });
    const after = await h();
    for (const k of ['venues_no_host_link', 'checklist_empty', 'signal_untested', 'matches_no_score', 'sendflow_errors', 'partner_pending']) assert.equal(after[k], 0, `${k} resolvido`);
  } finally { await s.t.close(); }
});
