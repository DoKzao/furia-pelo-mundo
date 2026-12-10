// Auditoria de 09/12/2026: a tela inicial ficava presa num jogo já iniciado até o admin lançar o placar,
// porque "próximo jogo" não olhava o relógio. Agora o jogo sai da frente 6 h depois do início, se houver outro em aberto.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./_helpers');

const H = 3600e3;
const T0 = Date.parse('2026-12-09T12:00:00Z');
const iso = (t) => new Date(t).toISOString();

async function setup() {
  const clock = { t: T0 };
  const t = await start({ now: () => clock.t });
  const db = t.app.store.db;
  db.prepare("UPDATE matches SET status = 'cancelado'").run(); // tira os jogos de exemplo do caminho
  const add = (opponent, startMs, status = 'agendado') => t.app.store.createMatch(
    { modality_id: 'cs2', championship: 'Teste', stage: 'Fase', opponent, best_of: 3, start_utc: iso(startMs), status }, 'teste').id;
  const next = async () => (await t.req('/api/matches')).json.next?.opponent ?? null;
  return { t, db, clock, add, next };
}

test('jogo que começou há mais de 6 h deixa de ser o próximo quando existe outro em aberto', async () => {
  const s = await setup();
  try {
    s.add('Antigo', T0 + 1 * H);
    s.add('Seguinte', T0 + 48 * H);
    assert.equal(await s.next(), 'Antigo', 'antes de começar');
    s.clock.t = T0 + 3 * H;
    assert.equal(await s.next(), 'Antigo', 'em andamento (2 h de jogo) continua na frente');
    s.clock.t = T0 + 8 * H;
    assert.equal(await s.next(), 'Seguinte', '7 h depois do início, sem placar lançado');
    s.clock.t = T0 + 10 * 24 * H;
    assert.equal(await s.next(), 'Seguinte', 'sem jogo futuro, volta o mais recente em aberto');
  } finally { await s.t.close(); }
});

test('ao vivo dentro da janela vem antes de agendado; ao vivo esquecido há dias não segura a tela', async () => {
  const s = await setup();
  try {
    s.add('Agendado cedo', T0 + 1 * H);
    const live = s.add('Ao vivo', T0 + 2 * H, 'ao_vivo');
    assert.ok(live);
    assert.equal(await s.next(), 'Ao vivo');
    s.add('Futuro', T0 + 5 * 24 * H);
    s.clock.t = T0 + 3 * 24 * H;
    assert.equal(await s.next(), 'Futuro');
  } finally { await s.t.close(); }
});

test('janela configurável e aviso na Saúde do admin', async () => {
  const s = await setup();
  try {
    const cookie = await s.t.login();
    const stale = async () => (await s.t.req('/api/admin/health', { cookie })).json.items.find((i) => i.key === 'matches_stale');
    s.add('Antigo', T0 + 1 * H);
    s.add('Seguinte', T0 + 48 * H);
    assert.equal((await stale()).count, 0);
    s.clock.t = T0 + 4 * H; // 3 h de jogo
    assert.equal(await s.next(), 'Antigo');
    s.db.prepare("INSERT INTO settings (key, value) VALUES ('match_window_hours', '2') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
    assert.equal(await s.next(), 'Seguinte', 'janela de 2 h');
    const item = await stale();
    assert.equal(item.count, 1);
    assert.equal(item.tab, 'jogos');
  } finally { await s.t.close(); }
});
