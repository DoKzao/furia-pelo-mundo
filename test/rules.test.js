'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, venueBody, fanBody } = require('./_helpers');
const { normalizePhone, toCsv } = require('../src/util');

const firstDemo = async (t) => (await t.req('/api/venues?match=1')).json[0];

test('normaliza WhatsApp para E.164', () => {
  assert.equal(normalizePhone('(11) 98765-4321'), '+5511987654321');
  assert.equal(normalizePhone('+55 11 98765-4321'), '+5511987654321');
  assert.equal(normalizePhone('+1 415 555 0100'), '+14155550100');
  assert.equal(normalizePhone('123'), null);
  assert.equal(normalizePhone(''), null);
});

test('CSV neutraliza fórmulas mas mantém telefone', () => {
  const csv = toCsv(['a', 'b'], [{ a: '=HYPERLINK("x")', b: '+5511987654321' }]);
  assert.match(csv, /'=HYPERLINK/);
  assert.match(csv, /,\+5511987654321/);
});

test('seed: jogos do Major e 5 exemplos', async () => {
  const t = await start();
  try {
    const { json } = await t.req('/api/matches');
    assert.equal(json.matches.length, 3);
    assert.deepEqual(json.matches.map((m) => m.tentative), [0, 1, 1]);
    assert.equal(json.matches[0].opponent, 'Team Spirit');
    assert.equal(json.matches[0].start_utc, '2026-12-11T12:00:00.000Z');
    const venues = (await t.req('/api/venues')).json;
    assert.equal(venues.length, 5);
    assert.ok(venues.every((v) => v.name.startsWith('[EXEMPLO]') && v.is_demo));
    assert.deepEqual(new Set(venues.map((v) => v.uf)), new Set(['SP', 'RJ', 'MG', 'RS', 'PE']));
  } finally { await t.close(); }
});

test('local pendente não aparece no mapa público até ser aprovado', async () => {
  const t = await start();
  try {
    const c = await t.req('/api/venues', { method: 'POST', body: venueBody() });
    assert.equal(c.status, 201);
    assert.equal(c.json.status, 'pendente');
    const slug = c.json.slug;
    assert.ok(!(await t.req('/api/venues')).json.some((v) => v.slug === slug));
    assert.ok(!(await t.req('/api/venues?match=1')).json.some((v) => v.slug === slug));
    assert.equal((await t.req('/api/venues/' + slug)).status, 404);
    assert.equal((await t.req('/toca/' + slug)).status, 404);
    const r = await t.req('/api/rsvp', { method: 'POST', body: { venue: slug, match_id: 1, age_decl: 'maior', fan: fanBody() } });
    assert.equal(r.status, 404);

    const cookie = await t.login();
    const pend = (await t.req('/api/admin/venues?status=pendente', { cookie })).json;
    assert.equal(pend.length, 1);
    assert.equal((await t.req('/api/admin/venues/' + pend[0].id, { method: 'PATCH', body: { status: 'aprovado' }, cookie })).status, 200);
    const pub = (await t.req('/api/venues?match=1')).json.find((v) => v.slug === slug);
    assert.ok(pub, 'aprovado aparece e ganha screening');
    assert.equal((await t.req('/toca/' + slug)).status, 200);

    await t.req('/api/admin/venues/' + pend[0].id, { method: 'PATCH', body: { status: 'pausado' }, cookie });
    assert.ok(!(await t.req('/api/venues')).json.some((v) => v.slug === slug));
  } finally { await t.close(); }
});

test('residência não pode ser local', async () => {
  const t = await start();
  try {
    assert.equal((await t.req('/api/venues', { method: 'POST', body: venueBody({ type: 'residencia' }) })).status, 400);
    assert.equal((await t.req('/api/venues', { method: 'POST', body: venueBody({ not_residence: false }) })).status, 400);
    assert.equal((await t.req('/api/venues', { method: 'POST', body: venueBody({ city: 'Cidade Inventada' }) })).status, 400);
    assert.equal((await t.req('/api/venues', { method: 'POST', body: venueBody({ host: { name: 'X Y', whatsapp: '1', consent_data: true } }) })).status, 400);
  } finally { await t.close(); }
});

test('confirmação exige consentimento e declaração de idade', async () => {
  const t = await start();
  try {
    const v = await firstDemo(t);
    const base = { venue: v.slug, match_id: 1 };
    assert.equal((await t.req('/api/rsvp', { method: 'POST', body: { ...base, age_decl: 'maior', fan: fanBody({ consent_data: false }) } })).status, 400);
    assert.equal((await t.req('/api/rsvp', { method: 'POST', body: { ...base, fan: fanBody() } })).status, 400);
    assert.equal((await t.req('/api/rsvp', { method: 'POST', body: { ...base, age_decl: 'talvez', fan: fanBody() } })).status, 400);
    const ok = await t.req('/api/rsvp', { method: 'POST', body: { ...base, age_decl: 'menor_acompanhado', fan: fanBody() } });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.confirmed, 1);
    assert.ok(ok.json.fan_token);
    const fan = t.app.store.db.prepare('SELECT * FROM fans').get();
    assert.equal(fan.whatsapp, '+5511988776655');
    assert.equal(fan.age_decl, 'menor_acompanhado');
    assert.ok(fan.consent_data_at);
    assert.equal(fan.consent_whatsapp_at, null);
  } finally { await t.close(); }
});

test('um cadastro por número e uma confirmação por torcedor por jogo', async () => {
  const t = await start();
  try {
    const [a, b] = (await t.req('/api/venues?match=1')).json;
    const r1 = await t.req('/api/rsvp', { method: 'POST', body: { venue: a.slug, match_id: 1, age_decl: 'maior', fan: fanBody() } });
    const token = r1.json.fan_token;
    const dup = await t.req('/api/rsvp', { method: 'POST', body: { venue: b.slug, match_id: 1, age_decl: 'maior', fan: fanBody({ name: 'Outra Pessoa', whatsapp: '+5511988776655' }) } });
    assert.equal(dup.status, 409);

    const r2 = await t.req('/api/rsvp', { method: 'POST', body: { venue: b.slug, match_id: 1, age_decl: 'maior', fan_token: token } });
    assert.equal(r2.status, 200);
    const rows = t.app.store.db.prepare('SELECT * FROM rsvps').all();
    assert.equal(rows.length, 1);
    const st = (await t.req('/api/stats?match=1')).json;
    assert.equal(st.total, 1);
    assert.equal(st.by_venue[0].slug, b.slug);

    await t.req('/api/rsvp', { method: 'POST', body: { venue: b.slug, match_id: 2, age_decl: 'maior', fan_token: token } });
    assert.equal(t.app.store.db.prepare('SELECT COUNT(*) AS n FROM rsvps').get().n, 2);
    assert.equal((await t.req('/api/rsvp', { method: 'POST', body: { venue: b.slug, match_id: 1, age_decl: 'maior', fan_token: 'falso' } })).status, 401);
  } finally { await t.close(); }
});

test('contadores por local, cidade e UF', async () => {
  const t = await start();
  try {
    const vs = (await t.req('/api/venues?match=1')).json;
    const sp = vs.find((v) => v.uf === 'SP'), rj = vs.find((v) => v.uf === 'RJ');
    const phones = ['11911110001', '11911110002', '11911110003'];
    for (const [i, ph] of phones.entries()) {
      await t.req('/api/rsvp', { method: 'POST', body: { venue: i < 2 ? sp.slug : rj.slug, match_id: 1, age_decl: 'maior', fan: fanBody({ whatsapp: ph }) } });
    }
    await t.req('/api/rsvp', { method: 'POST', body: { venue: sp.slug, match_id: 1, status: 'talvez', age_decl: 'maior', fan: fanBody({ whatsapp: '11911110004' }) } });
    const st = (await t.req('/api/stats?match=1')).json;
    assert.equal(st.total, 3);
    assert.deepEqual(st.by_uf, [{ uf: 'SP', n: 2 }, { uf: 'RJ', n: 1 }]);
    assert.deepEqual(st.by_city[0], { city: 'São Paulo', uf: 'SP', n: 2 });
    assert.equal((await t.req('/api/venues?match=1')).json.find((v) => v.slug === sp.slug).confirmed, 2);
    assert.equal((await t.req('/api/venues/' + sp.slug)).json.screenings[0].maybe, 1);
  } finally { await t.close(); }
});

test('limite de confirmações por IP', async () => {
  const t = await start({ rsvpLimit: 2 });
  try {
    const v = await firstDemo(t);
    const codes = [];
    for (let i = 0; i < 3; i++) {
      codes.push((await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody({ whatsapp: '1192222000' + i }) } })).status);
    }
    assert.deepEqual(codes, [200, 200, 429]);
  } finally { await t.close(); }
});

test('torcedor apaga o próprio cadastro', async () => {
  const t = await start();
  try {
    const v = await firstDemo(t);
    const { json } = await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody() } });
    const me = await t.req('/api/me', { headers: { 'x-fan-token': json.fan_token } });
    assert.equal(me.json.first_name, 'Mariana');
    assert.equal((await t.req('/api/me', { method: 'DELETE', headers: { 'x-fan-token': json.fan_token } })).status, 200);
    assert.equal(t.app.store.db.prepare('SELECT COUNT(*) AS n FROM fans').get().n, 0);
    assert.equal(t.app.store.db.prepare('SELECT COUNT(*) AS n FROM rsvps').get().n, 0);
    assert.equal((await t.req('/api/me', { method: 'DELETE', headers: { 'x-fan-token': json.fan_token } })).status, 404);
  } finally { await t.close(); }
});

test('admin: sessão, limite de tentativas e log', async () => {
  const t = await start({ loginLimit: 3 });
  try {
    assert.equal((await t.req('/api/admin/venues')).status, 401);
    assert.equal((await t.req('/api/admin/export/rsvps.csv')).status, 401);
    for (let i = 0; i < 3; i++) assert.equal((await t.req('/api/admin/login', { method: 'POST', body: { password: 'errada' } })).status, 401);
    assert.equal((await t.req('/api/admin/login', { method: 'POST', body: { password: 'senha-de-teste' } })).status, 429);
    const log = t.app.store.auditLog();
    assert.equal(log.filter((l) => l.action === 'admin.login_fail').length, 3);
  } finally { await t.close(); }

  const t2 = await start();
  try {
    const r = await t2.req('/api/admin/login', { method: 'POST', body: { password: 'senha-de-teste' } });
    assert.match(r.headers.get('set-cookie'), /HttpOnly/);
    assert.match(r.headers.get('set-cookie'), /SameSite=Strict/);
    const cookie = r.headers.get('set-cookie').split(';')[0];
    const noJson = await fetch(t2.base + '/api/admin/demo', { method: 'DELETE', headers: { cookie } });
    assert.equal(noJson.status, 415);
  } finally { await t2.close(); }
});

test('admin: jogos, link do grupo, exemplos e CSV', async () => {
  const t = await start();
  try {
    const cookie = await t.login();
    const up = await t.req('/api/admin/matches/2', { method: 'PATCH', body: { opponent: 'Vitality', tentative: false, start_utc: '2026-12-12T09:30:00Z' }, cookie });
    assert.equal(up.status, 200);
    assert.equal(up.json.tentative, 0);
    assert.equal(up.json.opponent, 'Vitality');
    assert.equal(up.json.start_utc, '2026-12-12T09:30:00.000Z');

    const nm = await t.req('/api/admin/matches', { method: 'POST', body: { modality_id: 'cs2', championship: 'Teste', stage: 'Show', start_utc: '2027-01-10T20:00:00Z' }, cookie });
    assert.equal(nm.status, 201);
    assert.equal((await t.req('/api/venues?match=' + nm.json.id)).json.length, 5, 'novo jogo ganha screenings nos locais aprovados');

    const venues = (await t.req('/api/admin/venues', { cookie })).json;
    const id = venues[0].id;
    assert.equal((await t.req('/api/admin/venues/' + id, { method: 'PATCH', body: { group_url: 'javascript:alert(1)' }, cookie })).status, 400);
    assert.equal((await t.req('/api/admin/venues/' + id, { method: 'PATCH', body: { group_url: 'https://chat.whatsapp.com/abc123', badge: 'oficial' }, cookie })).status, 200);
    const pub = (await t.req('/api/venues')).json.find((v) => v.id === id);
    // Fase 3: o convite não sai no JSON público; o botão usa /g/:slug, que redireciona.
    assert.equal(pub.group_url, undefined);
    assert.match(pub.group_link, /^\/g\/[a-z0-9-]+$/);
    const go = await t.req(pub.group_link);
    assert.equal(go.status, 302);
    assert.equal(go.headers.get('location'), 'https://chat.whatsapp.com/abc123');
    assert.equal(pub.badge, 'oficial');

    const v = await firstDemo(t);
    await t.req('/api/rsvp', { method: 'POST', body: { venue: v.slug, match_id: 1, age_decl: 'maior', fan: fanBody() } });
    const csv = await t.req('/api/admin/export/rsvps.csv', { cookie });
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-type'), /text\/csv/);
    assert.match(csv.text, /\+5511988776655/);
    assert.match(csv.text, /Mariana Sobrenomeunico/);
    assert.equal((await t.req('/api/admin/export/venues.csv', { cookie })).status, 200);

    const del = await t.req('/api/admin/demo', { method: 'DELETE', body: {}, cookie });
    assert.equal(del.json.removed, 5);
    assert.equal((await t.req('/api/venues')).json.length, 0);
    assert.equal(t.app.store.db.prepare('SELECT COUNT(*) AS n FROM rsvps').get().n, 0);
    const actions = t.app.store.auditLog().map((l) => l.action);
    for (const a of ['match.update', 'match.create', 'venue.update', 'export.csv', 'venue.delete_demo']) assert.ok(actions.includes(a), a);
  } finally { await t.close(); }
});

test('foto: aceita PNG válido e recusa conteúdo falso', async () => {
  const t = await start();
  try {
    // PNG 1x1 válido, montado aqui (o exemplo antigo em hexadecimal era um arquivo corrompido, que só passava porque o
    // servidor conferia apenas os 4 primeiros bytes; agora a foto do local passa pela limpeza de metadados, que lê o arquivo todo).
    const zlib = require('node:zlib');
    const chunk = (type, data) => {
      const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
      const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type, 'latin1'), data])) >>> 0);
      return Buffer.concat([len, Buffer.from(type, 'latin1'), data, crc]);
    };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 6;
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
      chunk('tEXt', Buffer.from('Comment\0LOCALSECRETO')), chunk('IDAT', zlib.deflateSync(Buffer.from([0, 255, 255, 255, 255]))), chunk('IEND', Buffer.alloc(0))]);
    const ok = await t.req('/api/venues', { method: 'POST', body: venueBody({ photo: 'data:image/png;base64,' + png.toString('base64') }) });
    assert.equal(ok.status, 201, ok.text);
    // A foto gravada é imagem válida e saiu sem o texto embutido.
    const saved = t.app.store.db.prepare('SELECT photo FROM venues ORDER BY id DESC').get().photo;
    const onDisk = require('node:fs').readFileSync(require('node:path').join(t.app.uploadDir, saved.replace('/uploads/', '')));
    assert.ok(onDisk.includes('IDAT') && !onDisk.includes('LOCALSECRETO') && !onDisk.includes('tEXt'));
    const bad = await t.req('/api/venues', { method: 'POST', body: venueBody({ name: 'Outro Bar', photo: 'data:image/png;base64,' + Buffer.from('<script>').toString('base64') }) });
    assert.equal(bad.status, 400);
    // Só os bytes iniciais certos não bastam: arquivo cortado é recusado.
    const cut = await t.req('/api/venues', { method: 'POST', body: venueBody({ name: 'Outro Bar', photo: 'data:image/png;base64,' + png.subarray(0, 40).toString('base64') }) });
    assert.equal(cut.status, 400);
    assert.equal(t.app.store.db.prepare("SELECT COUNT(*) AS n FROM venues WHERE name = 'Outro Bar'").get().n, 0);
  } finally { await t.close(); }
});
