'use strict';
// Conferência antes de publicar (09/12/2026). A migração "apelido do local vira torcida" roda a cada reinício do servidor.
// O cadastro público de local já descarta o apelido (server.js), mas um banco antigo pode ter local pendente, recusado ou pausado
// com apelido, e o link antigo de responsável ainda grava apelido pela API. Local que não está aprovado não pode gerar torcida pública.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, venueBody } = require('./_helpers');

test('apelido só vira torcida pública se o local está aprovado; nos outros casos a torcida nasce pendente, na fila do admin', async () => {
  const t = await start({});
  try {
    const cookie = await t.login();
    const db = t.app.store.db;
    const before = (await t.req('/api/torcidas')).json.length;
    // 1. O público não grava apelido no local.
    const r = await t.req('/api/venues', { method: 'POST', body: venueBody({ name: 'Bar Sem Revisao', nickname: 'ApelidoPeloPublico' }) });
    assert.equal(r.status, 201, r.text);
    const v1 = db.prepare('SELECT id, status, nickname FROM venues WHERE slug = ?').get(r.json.slug);
    assert.equal(v1.status, 'pendente'); assert.equal(v1.nickname, null, 'apelido enviado pelo público é descartado');
    // 2. Banco antigo: local PENDENTE que já tinha apelido.
    db.prepare("UPDATE venues SET nickname = 'TextoNaoRevisado' WHERE id = ?").run(v1.id);
    t.app.store.torcidas.migrateNicknames(); // é o que acontece no próximo reinício
    const row = db.prepare("SELECT status FROM collectives WHERE name = 'TextoNaoRevisado'").get();
    assert.ok(row, 'a torcida é criada (nada se perde)');
    assert.equal(row.status, 'pendente', 'mas fica pendente');
    const pub = await t.req('/api/torcidas');
    assert.equal(pub.json.length, before, 'não entra na lista pública');
    assert.ok(!pub.text.includes('TextoNaoRevisado'));
    assert.equal((await t.req('/api/torcidas/textonaorevisado')).status, 404);
    assert.equal((await t.req('/torcida/textonaorevisado')).status, 404);
    const health = (await t.req('/api/admin/health', { cookie })).json.items.find((i) => i.key === 'torcidas_pending');
    assert.ok(health.sample.some((x) => x.includes('TextoNaoRevisado')), 'aparece para o admin revisar');
    // 3. Local PAUSADO com apelido: também pendente.
    const p = await t.req('/api/venues', { method: 'POST', body: venueBody({ name: 'Bar Pausado', host: { name: 'Pessoa Dois', whatsapp: '(21) 96655-0022', consent_data: true } }) });
    const pid = db.prepare('SELECT id FROM venues WHERE slug = ?').get(p.json.slug).id;
    db.prepare("UPDATE venues SET status = 'pausado', nickname = 'Turma Pausada' WHERE id = ?").run(pid);
    t.app.store.torcidas.migrateNicknames();
    assert.equal(db.prepare("SELECT status FROM collectives WHERE name = 'Turma Pausada'").get().status, 'pendente');
    // 4. Local APROVADO com apelido: continua virando torcida aprovada (o apelido já aparecia em público com o local).
    const ok = await t.req('/api/venues', { method: 'POST', body: venueBody({ name: 'Bar Revisado', host: { name: 'Pessoa Tres', whatsapp: '(21) 96655-0033', consent_data: true } }) });
    const vid = db.prepare('SELECT id FROM venues WHERE slug = ?').get(ok.json.slug).id;
    await t.req('/api/admin/venues/' + vid, { method: 'PATCH', cookie, body: { status: 'aprovado' } });
    db.prepare("UPDATE venues SET nickname = 'Turma Revisada' WHERE id = ?").run(vid);
    t.app.store.torcidas.migrateNicknames();
    assert.equal(db.prepare("SELECT status FROM collectives WHERE name = 'Turma Revisada'").get().status, 'aprovado');
    assert.ok((await t.req('/api/torcidas')).text.includes('Turma Revisada'));
    // 5. Rodar de novo não duplica.
    t.app.store.torcidas.migrateNicknames();
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM collectives WHERE name IN ('TextoNaoRevisado', 'Turma Pausada', 'Turma Revisada')").get().n, 3);
  } finally { await t.close(); }
});
