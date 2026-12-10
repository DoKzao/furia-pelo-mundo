// Ajustes feitos na conferência do Lote 5A (em navegador). Testes estáticos, no padrão dos demais testes de front.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', 'web', ...p), 'utf8');

test('página do local segue a frente do local quando a pessoa veio da outra frente', () => {
  const src = read('js', 'toca.js');
  // sem isso, quem estava em Novorizontino abria um local de e-sports sem jogos e sem "Confirmar presença"
  assert.match(src, /!v\.fronts\.includes\(M\.frente\)[^\n]*!new URLSearchParams\(location\.search\)\.has\('frente'\)/);
  assert.match(src, /searchParams\.set\('frente', v\.fronts\[0\]\)/);
});

test('navegação fixa não cobre campo ou botão que recebe foco', () => {
  assert.match(read('css', 'app.css'), /html\.has-tabbar\s*\{\s*scroll-padding-bottom:/);
  assert.match(read('js', 'common.js'), /document\.documentElement\.classList\.add\('has-tabbar'\)/);
});

test('overlay usa singular quando o número é 1', () => {
  const src = read('js', 'overlay.js');
  assert.match(src, /confirmed === 1 \? 'confirmado' : 'confirmados'/);
  assert.match(src, /checkins === 1 \? 'check-in' : 'check-ins'/);
});

test('folha de presença apaga o erro antigo quando a pessoa mexe no formulário', () => {
  assert.match(read('js', 'common.js'), /\['input', 'change'\]\.forEach\(\(ev\) => form\.addEventListener\(ev, \(\) => \{ err\.hidden = true; \}\)\)/);
});
