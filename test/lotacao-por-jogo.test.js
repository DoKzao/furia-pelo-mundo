'use strict';
// 09/12/2026, decisão do dono: "os grupos que não são CS2 pode deixar mais de 500 pessoas, lotar na lotação máxima mesmo".
// Grupo novo sem capacidade informada: CS2 = 500; outros jogos (ou sem jogo) = 1024. Capacidade informada vale como veio.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./_helpers');

test('lotação padrão por jogo: CS2 500, outros 1024, informada prevalece', async () => {
  const t = await start({});
  try {
    const G = t.app.store.groups, db = t.app.store.db;
    const cap = (id) => db.prepare('SELECT capacity FROM groups WHERE id = ?').get(id).capacity;
    const cs = G.insert({ name: 'FURIA CS2 #90', type: 'jogo', modality_id: 'cs2', invite_url: 'https://chat.whatsapp.com/LotacaoCSaaaaaaaaaaa1' });
    const val = G.insert({ name: 'FURIA Valorant #1', type: 'jogo', modality_id: 'valorant', invite_url: 'https://chat.whatsapp.com/LotacaoVALaaaaaaaaa2' });
    const sem = G.insert({ name: 'FURIA FEVER', type: 'evento', invite_url: 'https://chat.whatsapp.com/LotacaoSEMaaaaaaaaa3' });
    const inf = G.insert({ name: 'FURIA CS2 #91', type: 'jogo', modality_id: 'cs2', capacity: 300, invite_url: 'https://chat.whatsapp.com/LotacaoINFaaaaaaaaa4' });
    assert.equal(cap(cs.id), 500);
    assert.equal(cap(val.id), 1024);
    assert.equal(cap(sem.id), 1024);
    assert.equal(cap(inf.id), 300);
  } finally { await t.close(); }
});
