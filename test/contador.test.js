'use strict';
// Contador de membros dos grupos (pedido do Yuri em 09/12/2026). Escrito pelo orquestrador.
const test = require('node:test');
const assert = require('node:assert');
const { start } = require('./_helpers');

const csv = (rows) => ['name,type,modality_id,language,invite_url,status,members_count,full,sendflow_id', ...rows].join('\n');

test('contador de grupo: importa com número e data, mostra em público, atualiza em lote sem tocar no resto', async () => {
  const t = await start();
  try {
    const cookie = await t.login();
    const imp = (await t.req('/api/admin/groups/import', { method: 'POST', cookie, body: { csv: csv([
      'Grupo Contado,jogo,cs2,pt,https://chat.whatsapp.com/ContadoCodigo0001,aprovado,1091,0,sf-aaa',
      'Grupo Pendente,jogo,cs2,pt,https://chat.whatsapp.com/PendenteCodigo002,pendente,35,1,sf-bbb',
      'Grupo Sem Numero,jogo,cs2,pt,https://chat.whatsapp.com/SemNumeroCodigo03,aprovado,,0,',
      'Repetido No SendFlow,jogo,cs2,pt,https://chat.whatsapp.com/RepetidoCodigo004,aprovado,10,0,sf-aaa',
    ]) } })).json;
    assert.equal(imp.created, 3, JSON.stringify(imp));
    assert.equal(imp.errors.length, 1, 'mesmo sendflow_id não entra duas vezes');

    const pub = (await t.req('/api/groups')).json;
    const contado = pub.find((g) => g.name === 'Grupo Contado'), sem = pub.find((g) => g.name === 'Grupo Sem Numero');
    assert.equal(contado.members_count, 1091);
    assert.ok(contado.members_counted_at, 'data da contagem presente');
    assert.equal(sem.members_count, null);
    assert.equal(sem.members_counted_at, null);
    assert.ok(!pub.some((g) => g.name === 'Grupo Pendente'), 'pendente continua fora do público');
    const raw = JSON.stringify(pub);
    assert.ok(!/chat\.whatsapp\.com|sf-aaa|sendflow_id/.test(raw), 'convite e id do SendFlow nunca saem em público');

    // Atualização em lote: só o contador (e o "cheio" quando vem); status, selo e convite ficam como estavam.
    assert.equal((await t.req('/api/admin/groups/sync-counts', { method: 'POST', body: { items: [{ sendflow_id: 'sf-aaa', members_count: 1 }] } })).status, 401, 'sem login');
    const before = t.app.store.db.prepare("SELECT status, badge, invite_url FROM groups WHERE sendflow_id = 'sf-bbb'").get();
    const sync = await t.req('/api/admin/groups/sync-counts', { method: 'POST', cookie, body: { items: [
      { sendflow_id: 'sf-aaa', members_count: 1100, full: true }, { sendflow_id: 'sf-bbb', members_count: 40 }, { sendflow_id: 'sf-nao-existe', members_count: 5 }] } });
    assert.equal(sync.status, 200, sync.text);
    assert.equal(sync.json.updated, 2);
    assert.deepEqual(sync.json.unknown, ['sf-nao-existe'], 'grupo desconhecido não é criado');
    assert.equal(t.app.store.db.prepare('SELECT COUNT(*) AS n FROM groups WHERE is_demo = 0').get().n, 3);
    assert.deepEqual(t.app.store.db.prepare("SELECT status, badge, invite_url FROM groups WHERE sendflow_id = 'sf-bbb'").get(), before);
    const after = (await t.req('/api/groups')).json.find((g) => g.name === 'Grupo Contado');
    assert.equal(after.members_count, 1100);
    assert.equal(after.full, true, 'cheio no SendFlow: sem botão de entrar');
    assert.equal(after.link, null);
    // Grupo real lotado não manda ninguém para grupo de exemplo (há um exemplo aberto do mesmo tipo e modalidade no seed).
    const demoOpen = t.app.store.db.prepare("SELECT COUNT(*) AS n FROM groups WHERE is_demo = 1 AND status = 'aprovado' AND type = 'jogo' AND modality_id = 'cs2' AND full = 0").get().n;
    assert.ok(demoOpen >= 1, 'o seed tem um exemplo aberto que serviria de "próximo"');
    assert.equal(after.next_link, '/g/grupo-sem-numero', 'próximo = outro grupo real com vaga');
    // Sem nenhum outro grupo real com vaga: não aponta para o exemplo, e o endereço do grupo não redireciona.
    t.app.store.db.prepare("UPDATE groups SET full = 1 WHERE name = 'Grupo Sem Numero'").run();
    const alone = (await t.req('/api/groups')).json.find((g) => g.name === 'Grupo Contado');
    assert.equal(alone.next_link, null, 'sem próximo real, não aponta para exemplo');
    assert.equal((await t.req(`/g/${alone.slug}`)).status, 409, 'lotado e sem outro grupo real: não redireciona');
    t.app.store.db.prepare("UPDATE groups SET full = 0 WHERE name = 'Grupo Sem Numero'").run();
    assert.equal((await t.req('/api/admin/groups/sync-counts', { method: 'POST', cookie, body: { items: [{ sendflow_id: 'sf-aaa', members_count: -3 }] } })).status, 400);

    // Edição manual no admin: mudar o número renova a data; apagar o número apaga a data.
    const id = t.app.store.db.prepare("SELECT id FROM groups WHERE name = 'Grupo Sem Numero'").get().id;
    await t.req(`/api/admin/groups/${id}`, { method: 'PATCH', cookie, body: { members_count: 77 } });
    assert.ok(t.app.store.db.prepare('SELECT members_counted_at AS d FROM groups WHERE id = ?').get(id).d);
    await t.req(`/api/admin/groups/${id}`, { method: 'PATCH', cookie, body: { members_count: '' } });
    assert.equal(t.app.store.db.prepare('SELECT members_counted_at AS d FROM groups WHERE id = ?').get(id).d, null);
  } finally { await t.close(); }
});
