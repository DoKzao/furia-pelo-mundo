'use strict';
// 09/12/2026: o Yuri mandou pôr todos os grupos no diretório com nomes novos. O nome do site passa a ser do admin:
// depois que o admin renomeia, a sincronização com o SendFlow não desfaz (guarda o nome de lá em sf_name, só para consulta).
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./_helpers');

test('nome no site: renomeado pelo admin, a sincronização não volta o nome do SendFlow; sem renomear, segue o SendFlow', async () => {
  const t = await start({});
  try {
    const cookie = await t.login();
    const db = t.app.store.db, G = t.app.store.groups;
    const a = G.insert({ name: 'FURIA CAMPEÃ CS2 #17', type: 'jogo', invite_url: 'https://chat.whatsapp.com/NomeSiteaaaaaaaaaaa1', status: 'pendente', sendflow_id: 'sf-nome-1' });
    const b = G.insert({ name: 'LOTADO - Grupo 1', type: 'jogo', invite_url: 'https://chat.whatsapp.com/NomeSiteaaaaaaaaaaa2', status: 'pendente', sendflow_id: 'sf-nome-2' });
    const r = await t.req('/api/admin/groups/' + a.id, { method: 'PATCH', cookie, body: { name: 'FURIA · Mirage #1', series: 'furia-mirage', status: 'aprovado' } });
    assert.equal(r.status, 200, r.text);
    const sync = await t.req('/api/admin/groups/sync', { method: 'POST', cookie, body: { complete: false, items: [
      { sendflow_id: 'sf-nome-1', name: 'FURIA CAMPEÃ CS2 #17', members_count: 130 },
      { sendflow_id: 'sf-nome-2', name: 'Grupo 1 renomeado no SendFlow', members_count: 10 }] } });
    assert.equal(sync.status, 200, sync.text);
    const ra = db.prepare('SELECT name, sf_name, name_custom, members_count, series FROM groups WHERE id = ?').get(a.id);
    assert.equal(ra.name, 'FURIA · Mirage #1', 'o nome dado pelo admin fica');
    assert.equal(ra.sf_name, 'FURIA CAMPEÃ CS2 #17', 'o nome do SendFlow fica guardado para consulta');
    assert.equal(ra.name_custom, 1);
    assert.equal(ra.members_count, 130, 'o contador continua sincronizando');
    assert.equal(ra.series, 'furia-mirage', 'a série dada pelo admin fica');
    const rb = db.prepare('SELECT name, name_custom FROM groups WHERE id = ?').get(b.id);
    assert.equal(rb.name, 'Grupo 1 renomeado no SendFlow', 'sem nome do admin, o site segue o SendFlow');
    assert.equal(rb.name_custom, 0);
    assert.equal(sync.json.renamed, 1);
    // Lote do admin não mexe no nome; o PATCH sem "name" não marca o nome como do admin.
    await t.req('/api/admin/groups/' + b.id, { method: 'PATCH', cookie, body: { tags: 'Teste' } });
    assert.equal(db.prepare('SELECT name_custom FROM groups WHERE id = ?').get(b.id).name_custom, 0);
    // A lista do admin mostra o nome do SendFlow ao lado.
    const list = (await t.req('/api/admin/groups', { cookie })).json;
    assert.equal(list.find((g) => g.id === a.id).sf_name, 'FURIA CAMPEÃ CS2 #17');
    // Em público, nunca o nome do SendFlow de um grupo renomeado.
    assert.doesNotMatch((await t.req('/api/groups')).text, /CAMPEÃ CS2 #17/);
  } finally { await t.close(); }
});
