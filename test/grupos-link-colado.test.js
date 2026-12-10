'use strict';
// Conferência do Lote 6B-1 em navegador (09/12/2026): o link /grupos?jogo=cs2 abria VAZIO para quem tinha a frente Novorizontino
// guardada no navegador, porque a tela sempre manda a frente ativa e a API cruzava as duas ("cs2" E "frente futebol" = nada).
// Link colado num grupo de WhatsApp tem de mostrar a mesma lista para todo mundo: jogo e confronto explícitos vencem a frente.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./_helpers');

test('grupos: filtro explícito de jogo ou de confronto vence a frente ativa; sem filtro explícito a frente continua valendo', async () => {
  const t = await start({});
  try {
    const G = t.app.store.groups, db = t.app.store.db;
    const mk = (name, code, extra) => G.insert({ name, type: 'jogo', invite_url: 'https://chat.whatsapp.com/' + code, status: 'aprovado', ...extra });
    mk('Grupo Link CS', 'LinkColadoCs2aaaaaaaaa1', { modality_id: 'cs2' });
    mk('Grupo Link Tigre', 'LinkColadoFutaaaaaaaa2', { modality_id: 'futebol' });
    const conf = mk('Grupo Link Confronto', 'LinkColadoConfaaaaaaa3', { modality_id: 'cs2' });
    const matchId = db.prepare("SELECT id FROM matches WHERE modality_id = 'cs2' ORDER BY id LIMIT 1").get().id;
    db.prepare('UPDATE groups SET match_id = ? WHERE id = ?').run(matchId, conf.id);
    const names = async (p) => { const r = await t.req(p); assert.equal(r.status, 200, p + ' ' + r.text); assert.doesNotMatch(r.text, /chat\.whatsapp|invite_url/, p + ' traz convite'); return r.json.flatMap((g) => (g.kind === 'serie' ? g.groups.map((x) => x.name) : [g.name])); };

    // Jogo explícito: mesma lista com a frente que for.
    for (const fr of ['', '&frente=esports', '&frente=futebol']) {
      const got = await names('/api/groups?jogo=cs2' + fr);
      assert.ok(got.includes('Grupo Link CS'), `jogo=cs2${fr} não trouxe o grupo de CS2`);
      assert.ok(!got.includes('Grupo Link Tigre'), `jogo=cs2${fr} trouxe grupo de futebol`);
    }
    assert.ok((await names('/api/groups?jogo=futebol&frente=esports')).includes('Grupo Link Tigre'));
    // Confronto explícito: idem.
    for (const fr of ['', '&frente=esports', '&frente=futebol']) assert.deepEqual(await names(`/api/groups?partida=${matchId}${fr}`), ['Grupo Link Confronto'], 'partida' + fr);
    // Sem filtro explícito, a frente continua separando (grupo sem modalidade aparece nas duas: regra antiga).
    const fut = await names('/api/groups?frente=futebol');
    assert.ok(fut.includes('Grupo Link Tigre') && !fut.includes('Grupo Link CS'));
    const esp = await names('/api/groups?frente=esports');
    assert.ok(esp.includes('Grupo Link CS') && !esp.includes('Grupo Link Tigre'));
    // Filtro de estado, cidade ou idioma não é de frente: continua cruzando com a frente ativa.
    db.prepare("UPDATE groups SET uf = 'SP' WHERE name IN ('Grupo Link CS', 'Grupo Link Tigre')").run();
    const sp = await names('/api/groups?uf=SP&frente=futebol');
    assert.ok(sp.includes('Grupo Link Tigre') && !sp.includes('Grupo Link CS'));
  } finally { await t.close(); }
});

test('recortes: havendo grupo de verdade, grupo de exemplo não entra na contagem; só com exemplos, eles contam', async () => {
  const t = await start({});
  try {
    const G = t.app.store.groups;
    const antes = (await t.req('/api/groups/indices')).json;
    assert.ok(antes.idiomas.length > 0, 'só com exemplos, os recortes ainda aparecem');
    G.insert({ name: 'Grupo Real RJ', type: 'regiao', uf: 'RJ', invite_url: 'https://chat.whatsapp.com/RecorteRealaaaaaaaaa1', status: 'aprovado' });
    const ix = (await t.req('/api/groups/indices')).json;
    assert.deepEqual(ix.estados.map((x) => [x.key, x.groups]), [['RJ', 1]], 'o exemplo de SP sai da contagem');
    assert.deepEqual(ix.cidades, [], 'a cidade do grupo de exemplo não vira recorte');
  } finally { await t.close(); }
});
