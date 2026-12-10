'use strict';
// Conferência do Lote 6B-1 em navegador (09/12/2026): a aba Grupos do admin não abria.
// O lote tirava as siglas de UF do HTML de M.ufOptions() com um regex que procurava value="SP"; a função escreve <option>SP</option>,
// o regex não casava nada, .match() devolvia null e .map() derrubava a aba inteira ("Cannot read properties of null (reading 'map')").
// Os 120 testes passavam porque nenhum executa o JavaScript das telas.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const JS = path.join(__dirname, '..', 'web', 'js');
const files = fs.readdirSync(JS).filter((f) => f.endsWith('.js'));
const read = (f) => fs.readFileSync(path.join(JS, f), 'utf8');

test('UFs: a lista de siglas vem de M.UFS; nenhuma tela extrai sigla do HTML de M.ufOptions()', () => {
  const common = read('common.js');
  assert.match(common, /M\.UFS = \[/, 'common.js expõe a lista de UFs');
  assert.match(common, /M\.ufOptions = \(\) => M\.UFS\.map/, 'as opções saem da mesma lista');
  for (const f of files) assert.doesNotMatch(read(f), /ufOptions\(\)\s*\.(match|split|replace|slice)\(/, `${f} trata o HTML de M.ufOptions() como dado`);
  // As 27 siglas, sem repetição: é o que o seletor de UF do lote no admin mostra.
  const ufs = JSON.parse(/M\.UFS = (\[[^\]]+\])/.exec(common)[1].replace(/'/g, '"'));
  assert.equal(ufs.length, 27);
  assert.equal(new Set(ufs).size, 27);
  assert.ok(ufs.every((u) => /^[A-Z]{2}$/.test(u)));
});

test('telas: nenhum .match() encadeado direto com .map/.forEach/.filter (match sem resultado devolve null e derruba a tela)', () => {
  for (const f of files) {
    const hits = read(f).split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /\.match\((?:[^()]|\([^()]*\))*\)\s*\.(map|forEach|filter|join|slice)\(/.test(l));
    assert.deepEqual(hits.map(([n]) => n), [], `${f}: use (x.match(...) || []) nas linhas ${hits.map(([n]) => n).join(', ')}`);
  }
});
