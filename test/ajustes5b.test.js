// Ajustes feitos na conferência do Lote 5B (fórum) em navegador.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { start } = require('./_helpers');
const { maskContacts } = require('../src/forum');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', 'web', ...p), 'utf8');

test('máscara: placar, data e valor não são telefone; telefone, e-mail e link de grupo continuam mascarados', () => {
  const keep = ['Foi 16-14 16-12 13-11 no mapa 3', 'Mirage 13-9, Inferno 11-13, Nuke 13-10 e 19-17 no OT', 'Encontro dia 11.12.2026 19.30 no bar',
    'Jogo em 2026-12-11 12:00', 'Dia 11/12 às 09:00, FURIA 2-0', 'Rua tal, 1200, CEP 30130-000', 'Ingresso R$ 1.250,00 ou 2 x 625,00', 'K/D 1.35 com 24-11-5 e ADR 98.4 em 30 rounds'];
  for (const t of keep) assert.deepEqual(maskContacts(t), { text: t, masked: false }, t);
  const hide = ['me chama 11988776655', '(11) 98877-6655', '+55 41 95544-3322', '1 1 9 8 8 7 7 6 6 5 5', '11.98877.6655', '(31) 3333-4444',
    'fala em joao.silva@gmail.com', 'entra: https://chat.whatsapp.com/AbCdEf123', 'wa.me/5511988776655', 'dia 11.12.2026 me liga 31 98888-7777'];
  for (const t of hide) {
    const r = maskContacts(t);
    assert.equal(r.masked, true, t);
    assert.doesNotMatch(r.text.replace(/11\.12\.2026/, ''), /\d{4,}|@|whatsapp\.com|wa\.me/, `sobrou contato em: ${r.text}`);
  }
});

test('escrever no fórum sem cadastro conta no limite de cadastros por endereço; com cadastro, não', async () => {
  const t = await start({ rsvpLimit: 2 });
  try {
    const fan = (n) => ({ name: `Teste Numero${n}`, whatsapp: `(11) 95555-10${String(n).padStart(2, '0')}`, email: 'torcida@teste.com.br', consent_data: true });
    const post = (n, headers) => t.req('/api/forum/topics', { method: 'POST', headers, body: { frente: 'esports', tag: 'ideia', title: `Tópico número ${n}`, body: `texto ${n}`,
      ...(headers ? {} : { fan: fan(n), age_decl: 'maior' }) } });
    const a = await post(1), b = await post(2), c = await post(3);
    assert.deepEqual([a.status, b.status, c.status], [201, 201, 429], c.text);
    assert.match(c.json.error, /cadastros deste endereço/);
    // quem já tem cadastro não consome esse limite (curtida: escrita com token, sem a regra de 20 s entre posts)
    const again = await t.req('/api/forum/like', { method: 'POST', headers: { 'x-fan-token': a.json.fan_token }, body: { type: 'topic', id: b.json.id } });
    assert.equal(again.status, 200, again.text);
    assert.equal(again.json.liked, true);
  } finally { await t.close(); }
});

test('página do tópico: menu abre um por vez, tópico em análise não mostra contagem de respostas, enquete não repete as opções', () => {
  const src = read('js', 'topico.js');
  assert.match(src, /\.f-menu\[open\]'\)\.forEach\(\(o\) => \{ if \(o !== d\) o\.open = false; \}\)/);
  assert.match(src, /t\.status === 'analise' \? '' : `<h2>/);
  assert.match(src, /<details class="f-revote"><summary class="btn ghost">Trocar voto<\/summary>/);
});

test('caixa de resposta: a folga de rolagem é gravada no <html> (no <body> o menu "…" abria atrás da caixa)', () => {
  assert.match(read('js', 'topico.js'), /document\.documentElement\.style\.setProperty\('--reply-h'/);
  assert.match(read('css', 'app.css'), /html:has\(body\.forum-thread\) \{ scroll-padding-bottom: calc\(72px \+ var\(--reply-h/);
});

test('pódio: só com check-in no recorte, singular quando é 1, degraus com a mesma base', () => {
  const src = read('js', 'ranking.js');
  assert.match(src, /r\.rows\.length >= 3 && r\.rows\[0\]\.checkins > 0/);
  assert.match(src, /x\.checkins === 1 \? 'check\\u2011in' : 'check\\u2011ins'/);
  const css = read('css', 'app.css');
  assert.match(css, /\.rank-podium \{[^}]*align-items: stretch/);
  assert.doesNotMatch(css, /\.rank-podium \.p[123] \{[^}]*min-height/);
});
