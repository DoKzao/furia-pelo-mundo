'use strict';
// 09/12/2026: o dono tirou a trava de apostas do parceiro declarado. A trava continua disponível por config: se uma categoria voltar
// a ter "bloqueada": true ou um termo entrar em "parceiros_bloqueados", a recusa volta a valer (sem mexer em código).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CFG_PATH = path.join(__dirname, '..', 'config', 'apoios.json');

test('trava de parceiro por config: desligada hoje; religada só pelo config', () => {
  const cfg = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8'));
  assert.deepEqual(cfg.parceiros_bloqueados, [], 'decisão do dono: sem lista de termos bloqueados');
  assert.ok(!cfg.categorias.find((c) => c.id === 'apostas').bloqueada, 'decisão do dono: apostas não é bloqueada');
  assert.ok(cfg.categorias.find((c) => c.id === 'apostas').conferir_conflito, 'apostas continua com "conferir conflito" para o admin');
  // Religar pela config (cópia em memória do módulo, sem tocar no arquivo).
  const saved = fs.readFileSync(CFG_PATH, 'utf8');
  const tmp = JSON.parse(saved);
  tmp.parceiros_bloqueados = ['bet'];
  tmp.categorias.find((c) => c.id === 'apostas').bloqueada = true;
  const orig = fs.readFileSync;
  fs.readFileSync = (p, ...a) => (String(p) === CFG_PATH ? JSON.stringify(tmp) : orig(p, ...a));
  try {
    delete require.cache[require.resolve('../src/parceiros.js')];
    const P = require('../src/parceiros.js');
    assert.throws(() => P.declOrFail({ name: 'Loja', category: 'apostas' }), /apostas/);
    assert.throws(() => P.declOrFail({ name: 'XBet Brasil', category: 'outro' }), /apostas/);
    assert.equal(P.declOrFail({ name: 'Livraria Alfabeto', category: 'outro' }).name, 'Livraria Alfabeto');
  } finally {
    fs.readFileSync = orig;
    delete require.cache[require.resolve('../src/parceiros.js')];
  }
});
