'use strict';
// Lote 5B: fórum aberto da torcida (tópicos, respostas, curtidas, denúncias, bloqueio silencioso, enquetes da organização).
// Ler é público; escrever exige o cadastro do torcedor. Público só vê o primeiro nome e um id de autor opaco por tópico.
const fs = require('node:fs');
const path = require('node:path');
const { findCity, cityByIbge, cityPath } = require('./geo');
const { fail, firstName, pubFanName, hashToken, randomToken, str } = require('./util');

const ROOT = path.join(__dirname, '..');
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'forum.json'), 'utf8'));
const TERMOS = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'termos.json'), 'utf8'));
const TAGS = CFG.tags.map((t) => t.id);
const REASONS = CFG.report_reasons.map((r) => r.id);
const STATUS = ['visivel', 'analise', 'oculto', 'apagado'];
const FRONTS = ['esports', 'futebol'];
const AGE_DECL = ['maior', 'menor_acompanhado'];
const PAGE = 20;
const REPLY_PAGE = 50;
const MASK = '[contato removido]';
// Limites editáveis na aba Fórum do admin (chave: [padrão, mínimo, máximo]).
const SETTINGS = {
  forum_new_account_hours: [24, 0, 720], forum_new_topics_day: [1, 0, 1000], forum_new_replies_day: [5, 0, 1000],
  forum_topics_day: [5, 0, 1000], forum_replies_day: [60, 0, 10000], forum_interval_s: [20, 0, 3600], forum_dup_minutes: [10, 0, 1440],
  forum_reports_to_hide: [3, 1, 100], forum_minors_can_post: [1, 0, 1],
};

// Telefone (10 ou mais dígitos, com ou sem pontuação), e-mail e links de grupo/conversa do WhatsApp viram [contato removido].
// Não é telefone: lista de placares ("16-14 16-12 13-11") nem data com hora ("11.12.2026 19.30", "2026-12-11 12:00").
const SCORE_LIST = /^\d{1,2}-\d{1,2}(?:[ ,]+\d{1,2}-\d{1,2})*$/;
const DATES = /\b\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b|\b(?:0?[1-9]|[12]\d|3[01])[.-](?:0?[1-9]|1[0-2])[.-](?:19|20)\d{2}\b/g;
const looksLikePhone = (m) => {
  if (SCORE_LIST.test(m.trim())) return false;
  return m.replace(DATES, ' ').replace(/\D/g, '').length >= 10;
};
function maskContacts(s) {
  let masked = false;
  const rep = () => { masked = true; return MASK; };
  const text = String(s)
    .replace(/(?:https?:\/\/)?(?:www\.)?chat\.whatsapp\.com\/\S*/gi, rep)
    .replace(/(?:https?:\/\/)?(?:api\.)?wa\.me\/\S*/gi, rep)
    .replace(/[\w.%+-]+@[\w-]+(?:\.[\w-]+)+/g, rep)
    .replace(/\+?\(?\d[\d ().-]{7,}\d/g, (m) => (looksLikePhone(m) ? rep() : m));
  return { text, masked };
}
const norm = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const hasBlockedTerm = (...texts) => (CFG.blocked_terms || []).some((w) => w && texts.some((t) => norm(t).includes(norm(w))));

function createForum({ db, tx, audit, now, fanByToken, registerFan, settingInt, game }) {
  const q = (sql) => db.prepare(sql);
  const iso = (t = now()) => new Date(t).toISOString();
  q("INSERT OR IGNORE INTO settings (key, value) VALUES ('forum_salt', ?)").run(randomToken(16));
  const salt = q("SELECT value FROM settings WHERE key = 'forum_salt'").get().value;
  const opaque = (topicId, fanId) => hashToken(`${salt}|${topicId}|${fanId}`).slice(0, 12);
  const setting = (k) => settingInt(k, SETTINGS[k][0]);
  const ddmm = (t) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });

  // ---------- quem escreve ----------
  const viewerOf = (token) => (token ? fanByToken(token) : null);
  const fanOrFail = (token) => fanByToken(token) || fail(401, token ? 'cadastro não encontrado neste aparelho' : 'faça seu cadastro para participar');
  function activeBan(fanId) {
    return q('SELECT until FROM forum_bans WHERE fan_id = ? AND until > ? ORDER BY until DESC LIMIT 1').get(fanId, iso());
  }
  function assertNotBanned(fan) {
    const b = activeBan(fan.id);
    if (b) fail(403, `Você não pode escrever no ${TERMOS.forum} até ${ddmm(b.until)}.`);
  }
  // Entrada leve: sem cadastro, o mesmo envio traz nome, WhatsApp, idade e aceite. Sem local, a cidade fica vazia.
  function writer(token, b, venueId) {
    if (token) return { fan: fanOrFail(token), fan_token: null };
    if (!b.fan) fail(401, 'faça seu cadastro para participar');
    if (!AGE_DECL.includes(b.age_decl)) fail(400, 'Responda a pergunta da idade.');
    const { fan, token: fanToken } = registerFan(b.fan, venueId, true);
    q('UPDATE fans SET age_decl = ?, age_decl_at = ? WHERE id = ?').run(b.age_decl, iso(), fan.id);
    return { fan: { ...fan, age_decl: b.age_decl }, fan_token: fanToken };
  }
  function assertCanPost(fan, kind, body) {
    assertNotBanned(fan);
    if (fan.age_decl === 'menor_acompanhado' && !setting('forum_minors_can_post')) fail(403, `Por enquanto, quem é menor de idade só lê o ${TERMOS.forum}.`);
    const t = now();
    const isNew = t - Date.parse(fan.created_at.endsWith('Z') ? fan.created_at : fan.created_at + 'Z') < setting('forum_new_account_hours') * 3600e3;
    const day = iso(t - 86400e3);
    const count = kind === 'topic'
      ? q('SELECT COUNT(*) AS n FROM forum_topics WHERE fan_id = ? AND created_at > ?').get(fan.id, day).n
      : q('SELECT COUNT(*) AS n FROM forum_replies WHERE fan_id = ? AND created_at > ?').get(fan.id, day).n;
    const max = setting(kind === 'topic' ? (isNew ? 'forum_new_topics_day' : 'forum_topics_day') : (isNew ? 'forum_new_replies_day' : 'forum_replies_day'));
    if (count >= max) {
      const what = kind === 'topic' ? (max === 1 ? '1 tópico' : `${max} tópicos`) : (max === 1 ? '1 resposta' : `${max} respostas`);
      fail(429, `Limite do dia: ${what}${isNew ? ' para cadastro novo' : ''}. Volte amanhã.`);
    }
    const last = q(`SELECT MAX(c) AS c FROM (SELECT MAX(created_at) AS c FROM forum_topics WHERE fan_id = ?
      UNION ALL SELECT MAX(created_at) FROM forum_replies WHERE fan_id = ?)`).get(fan.id, fan.id).c;
    const gap = setting('forum_interval_s');
    if (last && t - Date.parse(last) < gap * 1000) fail(429, `Espere ${gap} segundos entre um post e outro.`);
    const since = iso(t - setting('forum_dup_minutes') * 60e3);
    const dup = q(`SELECT 1 FROM forum_topics WHERE fan_id = ? AND created_at > ? AND body = ?
      UNION ALL SELECT 1 FROM forum_replies WHERE fan_id = ? AND created_at > ? AND body = ? LIMIT 1`).get(fan.id, since, body, fan.id, since, body);
    if (dup) fail(409, 'Você acabou de publicar este mesmo texto.');
  }

  // ---------- apresentação ----------
  const AUTHOR_COLS = 'f.name AS fan_name, f.nick AS fan_nick, f.founder AS fan_founder';
  function authorOf(row, topicId) {
    if (row.by_org) return { id: 'org', name: 'Organização', org: true };
    if (row.author_removed || !row.fan_id) return { id: null, name: null, removed: true };
    return { id: opaque(topicId, row.fan_id), name: pubFanName(row.fan_name, row.fan_nick), founder: !!row.fan_founder,
      awards: game.fanAwards(row.fan_id).map(({ place, season }) => ({ place, season })) };
  }
  const placeholder = (row) => (row.author_removed ? 'removido' : row.status === 'apagado' ? row.deleted_by || 'autor' : row.status === 'analise' ? 'analise' : null);
  function anchorsOf(t) {
    const v = t.venue_id ? q("SELECT slug, name FROM venues WHERE id = ? AND status = 'aprovado'").get(t.venue_id) : null;
    const c = t.ibge ? cityByIbge(t.ibge) : null;
    const m = t.match_id ? q('SELECT id, stage, opponent, start_utc, tentative FROM matches WHERE id = ?').get(t.match_id) : null;
    return { venue: v ? { slug: v.slug, name: v.name } : null, city: c ? { nome: c.nome, uf: c.uf, ibge: c.ibge, path: cityPath(c.nome, c.uf) } : null, match: m || null };
  }
  const likedSet = (viewer, type, ids) => {
    if (!viewer || !ids.length) return new Set();
    return new Set(q(`SELECT target_id FROM forum_likes WHERE fan_id = ? AND target_type = ? AND target_id IN (${ids.map(() => '?').join(',')})`)
      .all(viewer.id, type, ...ids).map((r) => r.target_id));
  };
  function topicOut(t, viewer, liked, full = false) {
    const ph = placeholder(t);
    const hide = ph && ph !== null;
    const firstLine = String(t.body).split('\n').find((l) => l.trim()) || '';
    return {
      id: t.id, front: t.front, tag: t.tag, kind: t.kind, pinned: !!t.pinned, locked: !!t.locked, status: t.status, placeholder: ph,
      title: hide ? null : t.title, excerpt: hide ? null : firstLine.slice(0, 120), ...(full ? { body: hide ? null : t.body } : {}),
      author: authorOf(t, t.id), anchors: anchorsOf(t), replies_count: t.replies_count, likes_count: t.likes_count,
      last_activity_at: t.last_activity_at, created_at: t.created_at,
      ...(viewer ? { liked: liked.has(t.id), mine: t.fan_id === viewer.id && !t.by_org } : {}),
    };
  }
  const blockFilter = (alias) => `AND (${alias}.fan_id IS NULL OR ${alias}.fan_id NOT IN (SELECT blocked_fan_id FROM forum_blocks WHERE fan_id = ?))`;

  // ---------- lista ----------
  const encCursor = (t) => Buffer.from(`${t.pinned}|${t.last_activity_at}|${t.id}`).toString('base64url');
  function decCursor(c) {
    const [p, at, id] = Buffer.from(String(c), 'base64url').toString().split('|');
    if (!/^[01]$/.test(p) || !at || !/^\d+$/.test(id || '')) fail(400, 'cursor inválido');
    return [Number(p), at, Number(id)];
  }
  function list({ front, tag, local, uf, ibge, jogo, cursor, token }) {
    const viewer = viewerOf(token);
    const where = [], args = [];
    if (front) { where.push('t.front = ?'); args.push(front); }
    if (tag) { if (!TAGS.includes(tag)) fail(400, 'tag inválida'); where.push('t.tag = ?'); args.push(tag); }
    if (local) { where.push('t.venue_id = (SELECT id FROM venues WHERE slug = ?)'); args.push(String(local)); }
    if (ibge) { where.push('t.ibge = ?'); args.push(Number(ibge)); } else if (uf) { where.push('t.uf = ?'); args.push(String(uf).toUpperCase()); }
    if (jogo) { where.push('t.match_id = ?'); args.push(Number(jogo)); }
    if (cursor) { where.push('(t.pinned, t.last_activity_at, t.id) < (?, ?, ?)'); args.push(...decCursor(cursor)); }
    const rows = q(`SELECT t.*, ${AUTHOR_COLS} FROM forum_topics t LEFT JOIN fans f ON f.id = t.fan_id
      WHERE (t.status = 'visivel' OR (t.status = 'apagado' AND t.replies_count > 0)) ${where.map((w) => 'AND ' + w).join(' ')} ${blockFilter('t')}
      ORDER BY t.pinned DESC, t.last_activity_at DESC, t.id DESC LIMIT ?`).all(...args, viewer?.id ?? -1, PAGE + 1);
    const page = rows.slice(0, PAGE);
    const liked = likedSet(viewer, 'topic', page.map((t) => t.id));
    return { topics: page.map((t) => topicOut(t, viewer, liked)), next_cursor: rows.length > PAGE ? encCursor(page[page.length - 1]) : null };
  }

  // ---------- tópico com respostas ----------
  function pollOf(t, viewer) {
    if (t.kind !== 'enquete') return null;
    const closed = !!t.closes_at && t.closes_at <= iso();
    const mine = viewer ? q('SELECT option_id FROM forum_poll_votes WHERE topic_id = ? AND fan_id = ?').get(t.id, viewer.id)?.option_id ?? null : null;
    const show = closed || mine != null;
    const opts = q(`SELECT o.id, o.label, (SELECT COUNT(*) FROM forum_poll_votes v WHERE v.option_id = o.id) AS n
      FROM forum_poll_options o WHERE o.topic_id = ? ORDER BY o.position`).all(t.id);
    const total = opts.reduce((s, o) => s + o.n, 0);
    return { closes_at: t.closes_at, closed, my_vote: mine, show_results: show, total: show ? total : null,
      options: opts.map((o) => ({ id: o.id, label: o.label, ...(show ? { votes: o.n, pct: total ? Math.round((o.n / total) * 100) : 0 } : {}) })) };
  }
  const topicRow = (id) => q(`SELECT t.*, ${AUTHOR_COLS} FROM forum_topics t LEFT JOIN fans f ON f.id = t.fan_id WHERE t.id = ?`).get(Number(id));
  function getTopic(id, { token, cursor } = {}) {
    const viewer = viewerOf(token);
    const t = topicRow(id);
    if (!t || t.status === 'oculto' || (viewer && t.fan_id && q('SELECT 1 FROM forum_blocks WHERE fan_id = ? AND blocked_fan_id = ?').get(viewer.id, t.fan_id))) fail(404, 'tópico não encontrado');
    const after = cursor ? Number(cursor) || 0 : 0;
    const rows = t.status === 'analise' ? [] : q(`SELECT r.*, ${AUTHOR_COLS} FROM forum_replies r LEFT JOIN fans f ON f.id = r.fan_id
      WHERE r.topic_id = ? AND r.status != 'oculto' AND r.id > ? ${blockFilter('r')} ORDER BY r.id LIMIT ?`).all(t.id, after, viewer?.id ?? -1, REPLY_PAGE + 1);
    const page = rows.slice(0, REPLY_PAGE);
    const likedT = likedSet(viewer, 'topic', [t.id]), likedR = likedSet(viewer, 'reply', page.map((r) => r.id));
    return {
      topic: { ...topicOut(t, viewer, likedT, true), poll: t.status === 'analise' ? null : pollOf(t, viewer) },
      replies: page.map((r) => {
        const ph = placeholder(r);
        return { id: r.id, status: r.status, placeholder: ph, body: ph ? null : r.body, author: authorOf(r, t.id), likes_count: r.likes_count, created_at: r.created_at,
          ...(viewer ? { liked: likedR.has(r.id), mine: r.fan_id === viewer.id && !r.by_org } : {}) };
      }),
      next_cursor: rows.length > REPLY_PAGE ? String(page[page.length - 1].id) : null,
    };
  }

  // ---------- escrever ----------
  function cleanText(v, min, max, field) {
    const raw = String(v ?? '').replace(/\r\n?/g, '\n').trim();
    if (raw.length < min || raw.length > max) fail(400, `${field}: de ${min} a ${max} caracteres`);
    return maskContacts(raw);
  }
  function anchorsFrom(b) {
    let venue = null, city = null, match = null;
    if (b.venue) venue = q("SELECT id, city, uf, country, ibge FROM venues WHERE slug = ? AND status = 'aprovado'").get(String(b.venue)) || fail(400, 'local não encontrado');
    if (b.match_id != null && b.match_id !== '') match = q('SELECT id FROM matches WHERE id = ?').get(Number(b.match_id)) || fail(400, 'jogo não encontrado');
    if (b.ibge) city = cityByIbge(b.ibge) || fail(400, 'cidade não encontrada');
    else if (b.city) city = findCity(b.city, b.uf) || fail(400, 'cidade não encontrada');
    else if (venue && venue.country === 'BR' && venue.ibge) city = cityByIbge(venue.ibge);
    return { venue_id: venue?.id ?? null, uf: city?.uf ?? null, ibge: city?.ibge ?? null, match_id: match?.id ?? null };
  }
  function insertTopic({ front, tag, title, body, fanId, byOrg, anchors, kind = 'topico', closesAt = null, pinned = 0, locked = 0, status }) {
    const t = iso();
    const { lastInsertRowid: id } = q(`INSERT INTO forum_topics (front, tag, title, body, fan_id, by_org, venue_id, uf, ibge, match_id, kind, closes_at, pinned, locked, status, last_activity_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(front, tag, title, body, fanId, byOrg ? 1 : 0, anchors.venue_id, anchors.uf, anchors.ibge, anchors.match_id, kind, closesAt, pinned ? 1 : 0, locked ? 1 : 0, status, t, t);
    return Number(id);
  }
  function topicFields(b) {
    if (!FRONTS.includes(b.frente)) fail(400, 'frente inválida (esports ou futebol)');
    if (!TAGS.includes(b.tag)) fail(400, 'escolha uma tag');
    const title = cleanText(b.title, 5, 90, 'título'), body = cleanText(b.body, 1, 2000, 'texto');
    return { front: b.frente, tag: b.tag, title, body, anchors: anchorsFrom(b) };
  }
  function createTopic(token, b) {
    if (b.kind === 'enquete') fail(403, 'só a organização cria enquete');
    const f = topicFields(b);
    return tx(() => {
      const { fan, fan_token } = writer(token, b, f.anchors.venue_id);
      assertCanPost(fan, 'topic', f.body.text);
      const status = hasBlockedTerm(f.title.text, f.body.text) ? 'analise' : 'visivel';
      const id = insertTopic({ ...f, title: f.title.text, body: f.body.text, fanId: fan.id, byOrg: false, status });
      return { ok: true, id, status, masked: f.title.masked || f.body.masked, fan_token, fan: fan_token ? { first_name: firstName(fan.name), invite_code: fan.invite_code, age_decl: fan.age_decl } : undefined };
    });
  }
  function refreshTopic(id) {
    q(`UPDATE forum_topics SET replies_count = (SELECT COUNT(*) FROM forum_replies WHERE topic_id = ?1 AND status = 'visivel'),
      likes_count = (SELECT COUNT(*) FROM forum_likes WHERE target_type = 'topic' AND target_id = ?1) WHERE id = ?1`).run(Number(id));
  }
  function reply(token, topicId, b) {
    const body = cleanText(b.body, 1, 1500, 'resposta');
    const t = q('SELECT * FROM forum_topics WHERE id = ?').get(Number(topicId));
    if (!t || !['visivel'].includes(t.status)) fail(404, 'tópico não encontrado');
    if (t.locked) fail(409, 'Este tópico está trancado: não aceita respostas.');
    return tx(() => {
      const { fan, fan_token } = writer(token, b, t.venue_id);
      assertCanPost(fan, 'reply', body.text);
      const status = hasBlockedTerm(body.text) ? 'analise' : 'visivel';
      const { lastInsertRowid: id } = q('INSERT INTO forum_replies (topic_id, fan_id, body, status, created_at) VALUES (?, ?, ?, ?, ?)').run(t.id, fan.id, body.text, status, iso());
      if (status === 'visivel') q('UPDATE forum_topics SET last_activity_at = ? WHERE id = ?').run(iso(), t.id);
      refreshTopic(t.id);
      return { ok: true, id: Number(id), status, masked: body.masked, fan_token, fan: fan_token ? { first_name: firstName(fan.name), invite_code: fan.invite_code, age_decl: fan.age_decl } : undefined };
    });
  }

  const TYPES = { topic: 'forum_topics', reply: 'forum_replies' };
  const targetOrFail = (type, id) => {
    if (!TYPES[type]) fail(400, 'tipo inválido (topic ou reply)');
    return q(`SELECT * FROM ${TYPES[type]} WHERE id = ?`).get(Number(id)) || fail(404, 'item não encontrado');
  };
  function like(token, b) {
    const fan = fanOrFail(token);
    assertNotBanned(fan);
    const it = targetOrFail(b.type, b.id);
    if (it.status !== 'visivel') fail(404, 'item não encontrado');
    const has = q('SELECT 1 FROM forum_likes WHERE fan_id = ? AND target_type = ? AND target_id = ?').get(fan.id, b.type, it.id);
    if (has) q('DELETE FROM forum_likes WHERE fan_id = ? AND target_type = ? AND target_id = ?').run(fan.id, b.type, it.id);
    else q('INSERT INTO forum_likes (fan_id, target_type, target_id, created_at) VALUES (?, ?, ?, ?)').run(fan.id, b.type, it.id, iso());
    const n = q('SELECT COUNT(*) AS n FROM forum_likes WHERE target_type = ? AND target_id = ?').get(b.type, it.id).n;
    q(`UPDATE ${TYPES[b.type]} SET likes_count = ? WHERE id = ?`).run(n, it.id);
    return { liked: !has, likes_count: n };
  }
  function report(token, b) {
    const fan = fanOrFail(token);
    const it = targetOrFail(b.type, b.id);
    if (!REASONS.includes(b.reason)) fail(400, 'escolha o motivo da denúncia');
    if (it.status !== 'visivel') fail(404, 'item não encontrado');
    if (it.by_org) fail(400, 'posts da organização não podem ser denunciados aqui');
    if (it.fan_id === fan.id) fail(400, 'você não pode denunciar o próprio post');
    return tx(() => {
      const r = q('INSERT OR IGNORE INTO forum_reports (fan_id, target_type, target_id, reason, created_at) VALUES (?, ?, ?, ?, ?)').run(fan.id, b.type, it.id, b.reason, iso());
      if (!r.changes) fail(409, 'Você já denunciou este item.');
      const n = q('SELECT COUNT(DISTINCT fan_id) AS n FROM forum_reports WHERE target_type = ? AND target_id = ? AND resolved_at IS NULL').get(b.type, it.id).n;
      const hidden = n >= setting('forum_reports_to_hide');
      if (hidden) {
        q(`UPDATE ${TYPES[b.type]} SET status = 'analise' WHERE id = ?`).run(it.id);
        if (b.type === 'reply') refreshTopic(it.topic_id);
      }
      return { ok: true, hidden };
    });
  }
  // Bloqueio silencioso: o alvo é o id opaco do autor dentro do tópico (nunca o fan_id).
  function block(token, b) {
    const fan = fanOrFail(token);
    const t = q('SELECT id, fan_id FROM forum_topics WHERE id = ?').get(Number(b.topic_id)) || fail(404, 'tópico não encontrado');
    const ids = new Set([t.fan_id, ...q('SELECT DISTINCT fan_id FROM forum_replies WHERE topic_id = ?').all(t.id).map((r) => r.fan_id)].filter(Boolean));
    const target = [...ids].find((id) => opaque(t.id, id) === String(b.author || '')) || fail(404, 'autor não encontrado');
    if (target === fan.id) fail(400, 'você não pode bloquear a si mesmo');
    q('INSERT OR IGNORE INTO forum_blocks (fan_id, blocked_fan_id, created_at) VALUES (?, ?, ?)').run(fan.id, target, iso());
    return { ok: true };
  }
  // Voto: um por torcedor, pode trocar até fechar. Aceita a entrada leve (mesma folha do tópico).
  function vote(token, topicId, b) {
    const t = q("SELECT * FROM forum_topics WHERE id = ? AND kind = 'enquete' AND status = 'visivel'").get(Number(topicId)) || fail(404, 'enquete não encontrada');
    if (t.closes_at && t.closes_at <= iso()) fail(409, 'Esta enquete já fechou.');
    const o = q('SELECT id FROM forum_poll_options WHERE id = ? AND topic_id = ?').get(Number(b.option_id), t.id) || fail(400, 'opção inválida');
    return tx(() => {
      const { fan, fan_token } = writer(token, b, null);
      assertNotBanned(fan);
      q(`INSERT INTO forum_poll_votes (topic_id, fan_id, option_id, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (topic_id, fan_id) DO UPDATE SET option_id = excluded.option_id, updated_at = excluded.updated_at`).run(t.id, fan.id, o.id, iso());
      return { ok: true, poll: pollOf(t, fan), fan_token, fan: fan_token ? { first_name: firstName(fan.name), invite_code: fan.invite_code, age_decl: fan.age_decl } : undefined };
    });
  }
  function removeOwn(token, type, id) {
    const fan = fanOrFail(token);
    const it = targetOrFail(type, id);
    if (it.fan_id !== fan.id || it.by_org) fail(403, 'só quem escreveu pode apagar');
    if (it.status === 'apagado') return { ok: true };
    tx(() => {
      if (type === 'topic') q("UPDATE forum_topics SET status = 'apagado', deleted_by = 'autor', title = '', body = '' WHERE id = ?").run(it.id);
      else { q("UPDATE forum_replies SET status = 'apagado', deleted_by = 'autor', body = '' WHERE id = ?").run(it.id); refreshTopic(it.topic_id); }
    });
    return { ok: true };
  }
  function mine(token) {
    const fan = fanOrFail(token);
    return q(`SELECT id, front, title, replies_count, status, last_activity_at FROM forum_topics WHERE fan_id = ? AND status != 'apagado'
      ORDER BY last_activity_at DESC LIMIT 100`).all(fan.id).map((t) => ({ ...t, title: t.status === 'visivel' ? t.title : null }));
  }
  // Cadastro apagado: some o texto do banco; os itens ficam como "Autor removido".
  function onFanDelete(fanId) {
    const topics = q('SELECT DISTINCT topic_id AS id FROM forum_replies WHERE fan_id = ?').all(fanId).map((r) => r.id);
    const liked = q("SELECT target_type, target_id FROM forum_likes WHERE fan_id = ?").all(fanId);
    q("UPDATE forum_topics SET title = '', body = '', author_removed = 1, status = 'apagado', deleted_by = 'removido', fan_id = NULL WHERE fan_id = ?").run(fanId);
    q("UPDATE forum_replies SET body = '', author_removed = 1, status = 'apagado', deleted_by = 'removido', fan_id = NULL WHERE fan_id = ?").run(fanId);
    q('DELETE FROM forum_likes WHERE fan_id = ?').run(fanId);
    for (const l of liked) {
      if (l.target_type === 'topic') topics.push(l.target_id);
      else q("UPDATE forum_replies SET likes_count = (SELECT COUNT(*) FROM forum_likes WHERE target_type = 'reply' AND target_id = ?1) WHERE id = ?1").run(l.target_id);
    }
    for (const id of new Set(topics)) refreshTopic(id);
  }

  // ---------- admin ----------
  const maskPhone = (p) => (p ? `${p.slice(0, 5)}•••••${p.slice(-4)}` : null);
  function adminQueue() {
    const items = [];
    for (const [type, table] of Object.entries(TYPES)) {
      const rows = q(`SELECT x.*, f.name AS fan_name, f.whatsapp AS fan_phone ${type === 'reply' ? ', t.title AS topic_title' : ''}
        FROM ${table} x LEFT JOIN fans f ON f.id = x.fan_id ${type === 'reply' ? 'JOIN forum_topics t ON t.id = x.topic_id' : ''}
        WHERE x.status = 'analise' OR EXISTS (SELECT 1 FROM forum_reports r WHERE r.target_type = ? AND r.target_id = x.id AND r.resolved_at IS NULL)
        ORDER BY x.id DESC LIMIT 200`).all(type);
      for (const r of rows) {
        const reasons = q(`SELECT reason, COUNT(*) AS n FROM forum_reports WHERE target_type = ? AND target_id = ? AND resolved_at IS NULL GROUP BY reason ORDER BY n DESC`).all(type, r.id);
        items.push({ type, id: r.id, topic_id: type === 'topic' ? r.id : r.topic_id, topic_title: type === 'topic' ? r.title : r.topic_title,
          title: type === 'topic' ? r.title : null, body: r.body, status: r.status, created_at: r.created_at, by_org: !!r.by_org,
          author: r.fan_id ? { fan_id: r.fan_id, name: r.fan_name, phone: maskPhone(r.fan_phone) } : null,
          reports: reasons.reduce((s, x) => s + x.n, 0), reasons });
      }
    }
    const bans = q(`SELECT b.id, b.fan_id, b.until, b.reason, b.created_at, f.name FROM forum_bans b JOIN fans f ON f.id = b.fan_id WHERE b.until > ? ORDER BY b.until`).all(iso());
    return { items, bans, settings: settings(), tags: CFG.tags, report_reasons: CFG.report_reasons };
  }
  const settings = () => Object.fromEntries(Object.keys(SETTINGS).map((k) => [k, setting(k)]));
  function setSettings(b, actor) {
    tx(() => {
      for (const [k, [, min, max]] of Object.entries(SETTINGS)) {
        if (b[k] === undefined) continue;
        const n = Number(b[k]);
        if (!Number.isInteger(n) || n < min || n > max) fail(400, `${k} inválido (${min} a ${max})`);
        q('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(k, String(n));
      }
      audit(actor, 'forum.settings', null, b);
    });
    return settings();
  }
  function adminCreateTopic(b, actor) {
    const f = topicFields(b);
    const kind = b.kind === 'enquete' ? 'enquete' : 'topico';
    let options = [], closesAt = null;
    if (kind === 'enquete') {
      options = (Array.isArray(b.options) ? b.options : []).map((o) => str(o, 80)).filter(Boolean);
      if (options.length < 2 || options.length > 8) fail(400, 'a enquete precisa de 2 a 8 opções');
      if (b.closes_at) { const d = new Date(b.closes_at); if (Number.isNaN(d.getTime())) fail(400, 'data de fechamento inválida'); closesAt = d.toISOString(); }
    }
    return tx(() => {
      const id = insertTopic({ ...f, title: f.title.text, body: f.body.text, fanId: null, byOrg: true, kind, closesAt, pinned: b.pinned === true, locked: b.locked === true, status: 'visivel' });
      options.forEach((label, i) => q('INSERT INTO forum_poll_options (topic_id, label, position) VALUES (?, ?, ?)').run(id, label, i));
      audit(actor, 'forum.topic_create', id, { kind, tag: f.tag, pinned: b.pinned === true, locked: b.locked === true, options: options.length });
      return { ok: true, id, masked: f.title.masked || f.body.masked };
    });
  }
  function adminUpdate(type, id, b, actor) {
    const it = targetOrFail(type, id);
    const u = {};
    if (b.status !== undefined) { if (!STATUS.includes(b.status)) fail(400, 'status inválido'); u.status = b.status; }
    if (type === 'topic') for (const k of ['pinned', 'locked']) if (b[k] !== undefined) u[k] = b[k] ? 1 : 0;
    if (!Object.keys(u).length) fail(400, 'nada para mudar');
    tx(() => {
      if (u.status === 'apagado' && it.status !== 'apagado') Object.assign(u, { deleted_by: 'org', body: '', ...(type === 'topic' ? { title: '' } : {}) });
      q(`UPDATE ${TYPES[type]} SET ${Object.keys(u).map((k) => `${k} = :${k}`).join(', ')} WHERE id = :id`).run({ ...u, id: it.id });
      // Decidido pelo admin: as denúncias abertas deste item são encerradas (Manter, Ocultar ou Apagar).
      if (u.status && u.status !== 'analise') q('UPDATE forum_reports SET resolved_at = ? WHERE target_type = ? AND target_id = ? AND resolved_at IS NULL').run(iso(), type, it.id);
      if (type === 'reply') refreshTopic(it.topic_id);
      audit(actor, `forum.${type}_update`, it.id, { status: b.status, pinned: b.pinned, locked: b.locked });
    });
    return { ok: true };
  }
  function addBan(b, actor) {
    const fan = q('SELECT id FROM fans WHERE id = ?').get(Number(b.fan_id)) || fail(404, 'torcedor não encontrado');
    const days = b.days == null ? 7 : Number(b.days);
    if (!Number.isInteger(days) || days < 1 || days > 365) fail(400, 'dias inválidos (1 a 365)');
    const until = iso(now() + days * 86400e3);
    const { lastInsertRowid: id } = q('INSERT INTO forum_bans (fan_id, until, reason, created_at) VALUES (?, ?, ?, ?)').run(fan.id, until, str(b.reason, 200) || null, iso());
    audit(actor, 'forum.ban', fan.id, { days, until, reason: str(b.reason, 200) || null });
    return { ok: true, id: Number(id), until };
  }
  function removeBan(id, actor) {
    const r = q('DELETE FROM forum_bans WHERE id = ?').run(Number(id));
    if (!r.changes) fail(404, 'suspensão não encontrada');
    audit(actor, 'forum.unban', id);
    return { ok: true };
  }
  const analysisCount = () => q("SELECT (SELECT COUNT(*) FROM forum_topics WHERE status = 'analise') + (SELECT COUNT(*) FROM forum_replies WHERE status = 'analise') AS n").get().n;

  return {
    TAGS, publicConfig: { tags: CFG.tags, report_reasons: CFG.report_reasons },
    list, getTopic, createTopic, reply, like, report, block, vote, removeOwn, mine, onFanDelete,
    adminQueue, adminCreateTopic, adminUpdate, addBan, removeBan, setSettings, settings, analysisCount,
  };
}

module.exports = { createForum, maskContacts, hasBlockedTerm, MASK };
