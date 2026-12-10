'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, fanBody } = require('./_helpers');
const { maskContacts } = require('../src/forum');

// Relógio controlável (perto do real: a idade da conta usa fans.created_at).
async function setup() {
  const clock = { t: Date.now() };
  const t = await start({ now: () => clock.t });
  const tick = (s = 21) => { clock.t += s * 1000; };
  let n = 0;
  // Torcedor cadastrado pelo voto por cidade (cadastro completo); devolve o token.
  const fan = async (name = 'Fulano Sobrenomeforum') => {
    n++;
    const r = await t.req('/api/votos', { method: 'POST', body: { frente: 'esports', city: 'Campinas', uf: 'SP',
      fan: fanBody({ name, whatsapp: `(11) 9${String(1000 + n).padStart(4, '0')}-${String(2000 + n)}` }) } });
    assert.equal(r.status, 200, r.text);
    return r.json.fan_token;
  };
  const h = (tk) => ({ 'x-fan-token': tk });
  const topic = (tk, over = {}) => t.req('/api/forum/topics', { method: 'POST', headers: h(tk), body: { frente: 'esports', tag: 'jogo', title: 'Onde assistir sábado?', body: 'Alguém vai?', ...over } });
  const reply = (tk, id, body) => t.req(`/api/forum/topics/${id}/replies`, { method: 'POST', headers: h(tk), body: { body } });
  const cookie = await t.login();
  const settings = (b) => t.req('/api/admin/forum/settings', { method: 'PUT', cookie, body: b });
  return { t, clock, tick, fan, h, topic, reply, cookie, settings };
}

test('fórum: cria, lista, responde, curte/descurte, apaga o próprio e não o de outro', async () => {
  const { t, tick, fan, h, topic, reply } = await setup();
  try {
    const a = await fan('Ana Sobrenomeforum'), b = await fan('Bia Sobrenomeforum');
    const r = await topic(a);
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json.masked, false);
    const list = await t.req('/api/forum?frente=esports');
    assert.equal(list.json.topics[0].title, 'Onde assistir sábado?');
    assert.equal(list.json.topics[0].author.name, 'Ana');
    assert.equal((await t.req('/api/forum?frente=futebol')).json.topics.length, 0);
    assert.equal((await t.req('/api/forum?tag=resenha')).json.topics.length, 0);
    assert.equal((await t.req('/api/forum?tag=xx')).status, 400);
    const rp = await reply(b, r.json.id, 'Eu vou!\nLevo a camisa.');
    assert.equal(rp.status, 201, rp.text);
    const like = () => t.req('/api/forum/like', { method: 'POST', headers: h(b), body: { type: 'topic', id: r.json.id } });
    assert.deepEqual((await like()).json, { liked: true, likes_count: 1 });
    assert.deepEqual((await like()).json, { liked: false, likes_count: 0 });
    const g = await t.req(`/api/forum/topics/${r.json.id}`, { headers: h(b) });
    assert.equal(g.json.replies[0].body, 'Eu vou!\nLevo a camisa.');
    assert.equal(g.json.replies[0].mine, true);
    assert.equal(g.json.topic.replies_count, 1);
    // Sem cadastro não escreve.
    assert.equal((await t.req('/api/forum/topics', { method: 'POST', body: { frente: 'esports', tag: 'jogo', title: 'Sem cadastro', body: 'x' } })).status, 401);
    // Apagar: só o próprio.
    assert.equal((await t.req(`/api/forum/topics/${r.json.id}`, { method: 'DELETE', headers: h(b) })).status, 403);
    assert.equal((await t.req(`/api/forum/replies/${rp.json.id}`, { method: 'DELETE', headers: h(a) })).status, 403);
    assert.equal((await t.req(`/api/forum/topics/${r.json.id}`, { method: 'DELETE', headers: h(a) })).status, 200);
    const after = (await t.req('/api/forum')).json.topics[0];
    assert.equal(after.placeholder, 'autor', 'tópico com resposta de outra pessoa fica "Apagado pelo autor"');
    assert.equal(after.title, null);
    assert.equal(t.app.store.db.prepare('SELECT body FROM forum_topics WHERE id = ?').get(r.json.id).body, '');
    // Tópico apagado sem respostas some da lista.
    tick();
    const r2 = await topic(b, { title: 'Outro tópico aqui' });
    assert.equal(r2.status, 201, r2.text);
    await t.req(`/api/forum/topics/${r2.json.id}`, { method: 'DELETE', headers: h(b) });
    assert.ok(!(await t.req('/api/forum')).json.topics.some((x) => x.id === r2.json.id));
    // Validações: título curto, sem tag.
    tick();
    assert.equal((await topic(b, { title: 'oi' })).status, 400);
    assert.equal((await topic(b, { tag: undefined })).status, 400);
  } finally { await t.close(); }
});

test('fórum: entrada leve cria o cadastro e publica no mesmo envio (sem cidade)', async () => {
  const { t } = await setup();
  try {
    const r = await t.req('/api/forum/topics', { method: 'POST', body: { frente: 'futebol', tag: 'ideia', title: 'Ideia para o jogo', body: 'Bandeirão!', age_decl: 'maior',
      fan: { name: 'Leo Sobrenomeleve', whatsapp: '(11) 97654-3210', email: 'torcida@teste.com.br', consent_data: true } } });
    assert.equal(r.status, 201, r.text);
    assert.ok(r.json.fan_token);
    assert.equal(r.json.fan.first_name, 'Leo');
    const f = t.app.store.db.prepare("SELECT city, uf, age_decl FROM fans WHERE whatsapp = '+5511976543210'").get();
    assert.deepEqual({ ...f }, { city: null, uf: null, age_decl: 'maior' });
    assert.equal((await t.req('/api/forum?frente=futebol')).json.topics.length, 1);
    const me = await t.req('/api/me/forum', { headers: { 'x-fan-token': r.json.fan_token } });
    assert.equal(me.json[0].title, 'Ideia para o jogo');
    // Sem idade declarada, a entrada leve recusa.
    const no = await t.req('/api/forum/topics', { method: 'POST', body: { frente: 'futebol', tag: 'ideia', title: 'Ideia para o jogo', body: 'x', fan: { name: 'Zé', whatsapp: '(11) 97654-3299', email: 'torcida@teste.com.br', consent_data: true } } });
    assert.equal(no.status, 400);
  } finally { await t.close(); }
});

test('fórum: telefone, e-mail e links de WhatsApp viram [contato removido]', async () => {
  const { t, tick, fan, topic, reply } = await setup();
  try {
    assert.equal(maskContacts('placar 2 x 1, dia 12/12 às 20h').masked, false);
    const a = await fan(), b = await fan('Bruno Sobrenomeforum');
    const r = await topic(a, { title: 'Liga (11) 98877-6655', body: 'zap +55 11 98877 6655 ou 11988776655\nmail mari.teste@exemplo.com.br\nhttps://chat.whatsapp.com/AbCdEf123 e wa.me/5511988776655' });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json.masked, true);
    tick();
    const rp = await reply(b, r.json.id, 'me chama: 21.99876.5432 ou chat.whatsapp.com/XyZ987');
    assert.equal(rp.json.masked, true);
    const bodies = [(await t.req('/api/forum')).text, (await t.req(`/api/forum/topics/${r.json.id}`)).text, (await t.req('/api/forum?frente=esports')).text];
    for (const txt of bodies) {
      for (const bad of ['98877', '988776655', '99876', 'exemplo.com', 'chat.whatsapp.com', 'wa.me', 'mari.teste']) assert.ok(!txt.includes(bad), `vazou ${bad}`);
      assert.ok(txt.includes('[contato removido]'));
    }
    // A organização também passa pela máscara.
    const { cookie } = { cookie: await t.login() };
    const o = await t.req('/api/admin/forum/topics', { method: 'POST', cookie, body: { frente: 'esports', tag: 'encontro', title: 'Aviso oficial', body: 'Fale em org@furia.gg' } });
    assert.equal(o.json.masked, true);
  } finally { await t.close(); }
});

test('fórum: conta nova, intervalo entre posts e texto repetido', async () => {
  const { t, tick, fan, topic, reply, settings } = await setup();
  try {
    const a = await fan();
    assert.equal((await topic(a)).status, 201);
    const fast = await reply(a, 1, 'resposta rápida');
    assert.equal(fast.status, 429);
    assert.match(fast.json.error, /20 segundos/);
    tick();
    const second = await topic(a, { title: 'Segundo tópico do dia' });
    assert.equal(second.status, 429, 'conta nova: 1 tópico por dia');
    assert.match(second.json.error, /cadastro novo/);
    assert.equal((await reply(a, 1, 'mesmo texto')).status, 201);
    tick();
    const dup = await reply(a, 1, 'mesmo texto');
    assert.equal(dup.status, 409);
    tick(10 * 60);
    assert.equal((await reply(a, 1, 'mesmo texto')).status, 201, 'depois de 10 min pode repetir');
    // Depois de 24 h de cadastro: 5 tópicos por dia (o limite é editável no admin).
    tick(25 * 3600);
    assert.equal((await settings({ forum_interval_s: 0 })).status, 200);
    for (let i = 0; i < 5; i++) assert.equal((await topic(a, { title: 'Tópico número ' + i, body: 'texto ' + i })).status, 201);
    assert.equal((await topic(a, { title: 'Tópico número 6' })).status, 429);
    assert.equal((await settings({ forum_topics_day: -1 })).status, 400);
  } finally { await t.close(); }
});

test('fórum: 3 denúncias de pessoas diferentes mandam para análise; Manter devolve', async () => {
  const { t, fan, h, topic, cookie } = await setup();
  try {
    const a = await fan(), rs = [await fan('R1 Sobrenomeforum'), await fan('R2 Sobrenomeforum'), await fan('R3 Sobrenomeforum')];
    const id = (await topic(a, { title: 'Tópico polêmico', body: 'Texto polêmico' })).json.id;
    const rep = (tk, reason = 'ofensa') => t.req('/api/forum/report', { method: 'POST', headers: h(tk), body: { type: 'topic', id, reason } });
    assert.equal((await rep(rs[0], 'nada')).status, 400, 'motivo obrigatório');
    assert.equal((await rep(rs[0])).status, 201);
    assert.equal((await rep(rs[0], 'spam')).status, 409, 'mesmo torcedor não denuncia 2 vezes');
    assert.equal((await rep(a)).status, 400, 'não denuncia o próprio');
    assert.equal((await rep(rs[1])).status, 201);
    assert.equal((await t.req('/api/forum')).json.topics.length, 1, 'com 2 denúncias continua no ar');
    assert.equal((await rep(rs[2])).json.hidden, true);
    assert.equal((await t.req('/api/forum')).json.topics.length, 0);
    const g = await t.req(`/api/forum/topics/${id}`);
    assert.equal(g.json.topic.placeholder, 'analise');
    assert.ok(!g.text.includes('polêmico'));
    const q = await t.req('/api/admin/forum', { cookie });
    const it = q.json.items.find((x) => x.type === 'topic' && x.id === id);
    assert.equal(it.reports, 3);
    assert.equal(it.author.name, 'Fulano Sobrenomeforum');
    assert.match(it.author.phone, /•/);
    const health = (await t.req('/api/admin/health', { cookie })).json.items.find((x) => x.key === 'forum_analysis');
    assert.equal(health.count, 1);
    assert.equal(health.tab, 'forum');
    assert.equal((await t.req(`/api/admin/forum/topics/${id}`, { method: 'PUT', cookie, body: { status: 'visivel' } })).status, 200);
    assert.equal((await t.req('/api/forum')).json.topics.length, 1, 'Manter devolve ao público');
    assert.ok(!(await t.req('/api/admin/forum', { cookie })).json.items.some((x) => x.id === id && x.type === 'topic'), 'sai da fila');
    assert.ok((await t.req('/api/admin/log', { cookie })).json.some((l) => l.action === 'forum.topic_update'));
  } finally { await t.close(); }
});

test('fórum: bloqueio silencioso por id opaco', async () => {
  const { t, tick, fan, h, topic, reply } = await setup();
  try {
    const a = await fan('Alice Sobrenomeforum'), b = await fan('Beto Sobrenomeforum');
    const ta = (await topic(a, { title: 'Tópico da Alice' })).json.id;
    const tb = (await topic(b, { title: 'Tópico do Beto' })).json.id;
    tick();
    await reply(b, ta, 'Resposta do Beto');
    const g = (await t.req(`/api/forum/topics/${ta}`, { headers: h(a) })).json;
    const authorB = g.replies[0].author.id;
    assert.match(authorB, /^[0-9a-f]{12}$/);
    assert.ok(!JSON.stringify(g).includes('fan_id'));
    assert.equal((await t.req('/api/forum/block', { method: 'POST', headers: h(a), body: { topic_id: ta, author: 'xxx' } })).status, 404);
    assert.equal((await t.req('/api/forum/block', { method: 'POST', headers: h(a), body: { topic_id: ta, author: authorB } })).status, 200);
    const forA = await t.req('/api/forum', { headers: h(a) });
    assert.deepEqual(forA.json.topics.map((x) => x.id), [ta]);
    assert.equal((await t.req(`/api/forum/topics/${ta}`, { headers: h(a) })).json.replies.length, 0);
    assert.equal((await t.req(`/api/forum/topics/${tb}`, { headers: h(a) })).status, 404);
    assert.equal((await t.req('/api/forum')).json.topics.length, 2, 'visitante continua vendo');
    assert.equal((await t.req('/api/forum', { headers: h(b) })).json.topics.length, 2, 'o bloqueado não percebe');
    assert.equal((await t.req(`/api/forum/topics/${ta}`, { headers: h(b) })).json.replies.length, 1);
  } finally { await t.close(); }
});

test('fórum: enquete só da organização, um voto, troca, resultado escondido e fechada', async () => {
  const { t, tick, fan, h, cookie } = await setup();
  try {
    const a = await fan('Ana Sobrenomeforum'), b = await fan('Bia Sobrenomeforum');
    const fanPoll = await t.req('/api/forum/topics', { method: 'POST', headers: h(a), body: { frente: 'esports', tag: 'ideia', kind: 'enquete', title: 'Enquete minha', body: 'x', options: ['a', 'b'] } });
    assert.equal(fanPoll.status, 403);
    assert.equal((await t.req('/api/admin/forum/topics', { method: 'POST', cookie, body: { frente: 'esports', tag: 'ideia', kind: 'enquete', title: 'Qual camisa?', body: 'Vote', options: ['Só uma'] } })).status, 400);
    const p = await t.req('/api/admin/forum/topics', { method: 'POST', cookie, body: { frente: 'esports', tag: 'ideia', kind: 'enquete', title: 'Qual camisa?', body: 'Vote e sugira',
      options: ['Preta', 'Branca', 'Dourada'], pinned: true } });
    assert.equal(p.status, 201, p.text);
    const poll = async (tk) => (await t.req(`/api/forum/topics/${p.json.id}`, { headers: tk ? h(tk) : {} })).json.topic.poll;
    const [o1, o2] = (await poll()).options;
    assert.equal(o1.votes, undefined);
    const vote = (tk, oid) => t.req(`/api/forum/topics/${p.json.id}/vote`, { method: 'POST', headers: h(tk), body: { option_id: oid } });
    assert.equal((await vote(a, o1.id)).status, 200);
    const va = await poll(a);
    assert.equal(va.show_results, true);
    assert.equal(va.options[0].pct, 100);
    assert.equal(va.my_vote, o1.id);
    const vb = await poll(b);
    assert.equal(vb.show_results, false, 'quem não votou não vê o resultado');
    assert.equal(vb.total, null);
    assert.ok(vb.options.every((o) => o.votes === undefined));
    assert.equal((await vote(a, o2.id)).json.poll.my_vote, o2.id, 'troca de voto');
    assert.equal((await poll(a)).total, 1, 'um voto por torcedor');
    // Respostas continuam abertas e o tópico fixado vem primeiro.
    assert.equal((await t.req(`/api/forum/topics/${p.json.id}/replies`, { method: 'POST', headers: h(b), body: { body: 'Sugiro azul' } })).status, 201);
    assert.equal((await t.req('/api/forum')).json.topics[0].pinned, true);
    // Enquete fechada: não aceita voto e mostra o resultado a todos.
    const c = await t.req('/api/admin/forum/topics', { method: 'POST', cookie, body: { frente: 'esports', tag: 'ideia', kind: 'enquete', title: 'Fecha logo', body: 'x',
      options: ['Sim', 'Não'], closes_at: new Date(Date.now() + 3600e3).toISOString() } });
    const opt = (await t.req(`/api/forum/topics/${c.json.id}`)).json.topic.poll.options[0].id;
    assert.equal((await t.req(`/api/forum/topics/${c.json.id}/vote`, { method: 'POST', headers: h(a), body: { option_id: opt } })).status, 200);
    tick(2 * 3600);
    assert.equal((await t.req(`/api/forum/topics/${c.json.id}/vote`, { method: 'POST', headers: h(b), body: { option_id: opt } })).status, 409);
    const closed = (await t.req(`/api/forum/topics/${c.json.id}`)).json.topic.poll;
    assert.equal(closed.closed, true);
    assert.equal(closed.options[0].votes, 1);
  } finally { await t.close(); }
});

test('fórum: suspensão, tópico trancado e menor recusam escrita com mensagem clara', async () => {
  const { t, tick, fan, h, topic, reply, cookie, settings } = await setup();
  try {
    const a = await fan(), b = await fan('Bia Sobrenomeforum');
    const id = (await topic(a)).json.id;
    const fanId = t.app.store.db.prepare('SELECT fan_id FROM forum_topics WHERE id = ?').get(id).fan_id;
    const ban = await t.req('/api/admin/forum/bans', { method: 'POST', cookie, body: { fan_id: fanId, days: 7 } });
    assert.equal(ban.status, 201);
    tick();
    const r = await reply(a, id, 'posso?');
    assert.equal(r.status, 403);
    assert.match(r.json.error, /^Você não pode escrever no Fórum até \d{2}\/\d{2}\.$/);
    assert.equal((await t.req('/api/forum')).json.topics.length, 1, 'suspenso continua lendo');
    assert.equal((await t.req(`/api/admin/forum/bans/${ban.json.id}`, { method: 'DELETE', cookie, body: {} })).status, 200);
    assert.equal((await reply(a, id, 'agora posso')).status, 201);
    // Trancado.
    assert.equal((await t.req(`/api/admin/forum/topics/${id}`, { method: 'PUT', cookie, body: { locked: true } })).status, 200);
    const lk = await reply(b, id, 'oi');
    assert.equal(lk.status, 409);
    assert.match(lk.json.error, /trancado/);
    // Menor com forum_minors_can_post = 0.
    await settings({ forum_minors_can_post: 0 });
    const m = await t.req('/api/forum/topics', { method: 'POST', body: { frente: 'esports', tag: 'duvida', title: 'Sou menor', body: 'oi', age_decl: 'menor_acompanhado',
      fan: { name: 'Teo Sobrenomemenor', whatsapp: '(11) 97777-1111', email: 'torcida@teste.com.br', consent_data: true } } });
    assert.equal(m.status, 403);
    assert.match(m.json.error, /menor de idade/);
    assert.equal(t.app.store.db.prepare("SELECT COUNT(*) AS n FROM fans WHERE whatsapp = '+5511977771111'").get().n, 0, 'nada fica gravado');
    await settings({ forum_minors_can_post: 1 });
    assert.equal((await t.req('/api/forum/topics', { method: 'POST', body: { frente: 'esports', tag: 'duvida', title: 'Sou menor', body: 'oi', age_decl: 'menor_acompanhado',
      fan: { name: 'Teo Sobrenomemenor', whatsapp: '(11) 97777-1111', email: 'torcida@teste.com.br', consent_data: true } } })).status, 201);
    assert.ok((await t.req('/api/admin/log', { cookie })).json.some((l) => l.action === 'forum.ban'));
  } finally { await t.close(); }
});

test('fórum: apagar o cadastro apaga os textos e deixa "Autor removido"', async () => {
  const { t, tick, fan, h, topic, reply } = await setup();
  try {
    const a = await fan('Ana Sobrenomeforum'), b = await fan('Bia Sobrenomeforum');
    const ta = (await topic(a, { title: 'Texto da Ana aqui', body: 'CorpoDaAna' })).json.id;
    const tb = (await topic(b, { title: 'Tópico da Bia' })).json.id;
    tick();
    await reply(b, ta, 'Resposta da Bia');
    tick();
    await reply(a, tb, 'RespostaDaAna');
    await t.req('/api/forum/like', { method: 'POST', headers: h(a), body: { type: 'topic', id: tb } });
    assert.equal((await t.req('/api/me', { method: 'DELETE', headers: h(a) })).status, 200);
    const db = t.app.store.db;
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM forum_topics WHERE body LIKE '%Ana%' OR title LIKE '%Ana%'").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM forum_replies WHERE body LIKE '%Ana%'").get().n, 0);
    const g = (await t.req(`/api/forum/topics/${ta}`)).json;
    assert.equal(g.topic.placeholder, 'removido');
    assert.equal(g.topic.author.removed, true);
    const gb = (await t.req(`/api/forum/topics/${tb}`)).json;
    assert.equal(gb.replies[0].placeholder, 'removido');
    assert.equal(gb.topic.likes_count, 0);
    assert.equal(gb.topic.replies_count, 0);
  } finally { await t.close(); }
});

test('fórum: páginas e paginação por cursor', async () => {
  const { t, fan, topic, settings } = await setup();
  try {
    assert.equal((await t.req('/forum')).status, 200);
    assert.equal((await t.req('/forum/t/999')).status, 404);
    await settings({ forum_interval_s: 0, forum_new_topics_day: 30 });
    const a = await fan();
    for (let i = 0; i < 22; i++) assert.equal((await topic(a, { title: 'Tópico paginado ' + i, body: 'b' + i })).status, 201);
    assert.equal((await t.req('/forum/t/1')).status, 200);
    const p1 = (await t.req('/api/forum')).json;
    assert.equal(p1.topics.length, 20);
    const p2 = (await t.req('/api/forum?cursor=' + p1.next_cursor)).json;
    assert.equal(p2.topics.length, 2);
    assert.equal(p2.next_cursor, null);
    assert.equal(new Set([...p1.topics, ...p2.topics].map((x) => x.id)).size, 22);
    assert.equal((await t.req('/api/forum?cursor=lixo')).status, 400);
  } finally { await t.close(); }
});
