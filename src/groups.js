'use strict';
// Diretório de grupos de WhatsApp. O link de convite nunca sai em rota pública: só via /g/:slug (302).
const fs = require('node:fs');
const path = require('node:path');
const { findCity, UFS } = require('./geo');
const { fail, HttpError, normalizePhone, slugify, str, parseCsv, cleanEmail } = require('./util');
const { maskContacts } = require('./forum');
const { furiaCaps } = require('./torcidas');

// Lote 4C: itens do checklist do selo oficial (textos.json). O selo só sai com todos marcados.
const OFFICIAL_CHECKLIST = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'textos.json'), 'utf8')).group_official_checklist;
const OFFICIAL_ITEMS = Object.keys(OFFICIAL_CHECKLIST);
// 09/12/2026: lotação padrão de grupo novo por jogo (CS2 500; outros 1024, o máximo do WhatsApp).
const CAP = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'grupos.json'), 'utf8')).capacidade_padrao;

const intOrNull = (v, field) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 10000000) fail(400, `${field} inválido`);
  return n;
};
// Lotado = marcado à mão ou membros >= capacidade.
const FULL_SQL = (a) => `(${a}.full = 1 OR (${a}.capacity IS NOT NULL AND ${a}.members_count IS NOT NULL AND ${a}.members_count >= ${a}.capacity))`;

const TYPES = ['jogo', 'regiao', 'idioma', 'torcida', 'evento', 'toca', 'comunidade'];
const STATUS = ['pendente', 'aprovado', 'recusado', 'pausado'];
const BADGES = ['oficial', 'comunidade'];
const RANGES = ['ate_50', '50_200', '200_500', '500_1000', '1000_mais'];
const LANGS = ['pt', 'en', 'es'];
const TAGS_MAX = 5;
// Lote 6G: frente do grupo. Padrão = frente do jogo; sem jogo = esports. 'ambas' só por escolha (admin, torcida das duas frentes).
const GROUP_FRONTS = ['esports', 'futebol', 'ambas'];

// Lote 6C-2: grupos dentro de uma comunidade de WhatsApp, SÓ para exibir (nome e pessoas; nunca convite).
// Aceita lista [{nome, pessoas}], texto "Nome | 120" (um por linha, formulário do admin) ou "Nome:120;Nome2:91" (CSV).
const SUB_MAX = 50;
function subGroupsClean(v) {
  if (v === null || v === undefined || v === '') return null;
  let list = v;
  if (typeof v === 'string') {
    const t = v.trim();
    if (t.startsWith('[')) { try { list = JSON.parse(t); } catch { fail(400, 'grupos da comunidade inválidos'); } }
    else list = t.split(/\r?\n|;/).map((l) => l.trim()).filter(Boolean).map((l) => {
      const m = /^(.*?)\s*[|:]\s*([\d.]*)\s*$/.exec(l);
      return m ? { nome: m[1], pessoas: m[2].replace(/\./g, '') } : { nome: l, pessoas: null };
    });
  }
  if (!Array.isArray(list)) fail(400, 'grupos da comunidade inválidos');
  if (list.length > SUB_MAX) fail(400, `no máximo ${SUB_MAX} grupos na comunidade`);
  const out = list.map((x) => {
    const nome = furiaCaps(str(x && (x.nome ?? x.name), 81));
    if (nome.length < 2 || nome.length > 80) fail(400, 'nome de grupo da comunidade: de 2 a 80 caracteres');
    if (maskContacts(nome).masked || /https?:|www\.|chat\.whatsapp/i.test(nome)) fail(400, 'grupo da comunidade não pode ter telefone, e-mail ou link');
    const p = x.pessoas ?? x.members;
    return { nome, pessoas: p === null || p === undefined || p === '' ? null : intOrNull(p, 'pessoas do grupo da comunidade') };
  });
  return out.length ? JSON.stringify(out) : null;
}
const subGroupsOf = (s) => { try { return s ? JSON.parse(s) : []; } catch { return []; } };
const subGroupsCsv = (s) => subGroupsOf(s).map((x) => `${x.nome}${x.pessoas != null ? ':' + x.pessoas : ''}`).join(';');

// Lote 6B-1: família de grupos numerados ("FURIA CAMPEÃ CS2 #12", "#3 - Bonde SP"). "LOTADO - " no começo não conta.
function seriesOf(name) {
  const n = String(name || '').replace(/^\s*lotado\s*[-–—:|]\s*/i, '').trim();
  const m = /^(.*?)\s*#\s*(\d{1,4})\s*$/.exec(n) || /^#\s*(\d{1,4})\s*[-–—:|·]?\s*(.+)$/.exec(n);
  if (!m) return null;
  const [base, num] = /^#/.test(n) ? [m[2], m[1]] : [m[1], m[2]];
  const key = seriesKey(base);
  return key ? { key, order: Number(num), base: base.trim() } : null;
}
// Chave da série: '' = "o admin decidiu que não tem série" (não é sugerida de novo); null = ainda não definida.
const seriesKey = (v) => String(v ?? '').trim() ? slugify(String(v).slice(0, 80)).slice(0, 60) : '';
function tagsClean(tags) {
  const list = (Array.isArray(tags) ? tags : String(tags ?? '').split(',')).map((x) => furiaCaps(str(String(x).replace(/,/g, ' '), 40))).filter(Boolean);
  if (list.length > TAGS_MAX) fail(400, `no máximo ${TAGS_MAX} tags por grupo`);
  for (const t of list) {
    if (t.length < 2 || t.length > 20) fail(400, 'cada tag precisa de 2 a 20 caracteres');
    if (maskContacts(t).masked || /https?:|www\.|\.com\b/i.test(t)) fail(400, 'tag não pode ter telefone, e-mail ou link');
  }
  return [...new Set(list)];
}

// Só https://chat.whatsapp.com/<código> e https://whatsapp.com/channel/<id> (com ou sem www). Sem checagem por HTTP.
function inviteUrlOrFail(v) {
  let u;
  try { u = new URL(String(v || '').trim()); } catch { fail(400, 'link de convite inválido'); }
  const host = u.hostname.toLowerCase();
  const ok = u.protocol === 'https:' && !u.username && !u.password && !u.port && (
    (host === 'chat.whatsapp.com' && /^\/[A-Za-z0-9_-]+\/?$/.test(u.pathname)) ||
    ((host === 'whatsapp.com' || host === 'www.whatsapp.com') && /^\/channel\/[A-Za-z0-9_-]+\/?$/.test(u.pathname)));
  if (!ok) fail(400, 'aceitamos só links de chat.whatsapp.com ou whatsapp.com/channel');
  return `https://${host}${u.pathname.replace(/\/$/, '')}`;
}

function createGroups({ db, tx, audit, now }) {
  const q = (sql) => db.prepare(sql);
  const iso = () => new Date(now()).toISOString();

  function uniqueSlug(base) {
    let slug = base, i = 2;
    while (q('SELECT 1 FROM groups WHERE slug = ?').get(slug)) slug = `${base}-${i++}`;
    return slug;
  }

  // Campos comuns (indicação, edição do admin, importação).
  function fields(b, base = {}) {
    const g = { ...base };
    if (b.name !== undefined) g.name = str(b.name, 100);
    if (b.type !== undefined) { if (!TYPES.includes(b.type)) fail(400, 'tipo de grupo inválido'); g.type = b.type; }
    if (b.modality_id !== undefined) {
      const m = str(b.modality_id, 20) || null;
      if (m && !q('SELECT 1 FROM modalities WHERE id = ?').get(m)) fail(400, 'modalidade inválida');
      g.modality_id = m;
      // Jogo trocado (ou definido) sem frente escolhida: a frente acompanha o jogo.
      if (m && (b.front === undefined || b.front === null || b.front === '')) g.front = q('SELECT front FROM modalities WHERE id = ?').get(m).front;
    }
    if (b.front !== undefined && b.front !== null && b.front !== '') {
      if (!GROUP_FRONTS.includes(b.front)) fail(400, 'frente do grupo inválida (esports, futebol ou ambas)');
      g.front = b.front;
    }
    if (b.country !== undefined) g.country = (str(b.country, 2) || 'BR').toUpperCase();
    if (b.uf !== undefined) { const uf = str(b.uf, 2).toUpperCase() || null; if (uf && !UFS.includes(uf)) fail(400, 'UF inválida'); g.uf = uf; }
    if (b.city !== undefined) g.city = str(b.city, 80) || null;
    if (b.language !== undefined) { const l = str(b.language, 5).toLowerCase() || 'pt'; if (!LANGS.includes(l)) fail(400, 'idioma inválido'); g.language = l; }
    if (b.invite_url !== undefined) g.invite_url = inviteUrlOrFail(b.invite_url);
    if (b.members_range !== undefined) { const r = str(b.members_range, 20) || null; if (r && !RANGES.includes(r)) fail(400, 'faixa de membros inválida'); g.members_range = r; }
    if (b.description !== undefined) g.description = str(b.description, 280) || null;
    if (b.status !== undefined) { if (!STATUS.includes(b.status)) fail(400, 'status inválido'); g.status = b.status; }
    if (b.badge !== undefined) { if (!BADGES.includes(b.badge)) fail(400, 'selo inválido'); g.badge = b.badge; }
    if (b.capacity !== undefined) g.capacity = intOrNull(b.capacity, 'capacidade');
    if (b.members_count !== undefined) g.members_count = intOrNull(b.members_count, 'número de membros');
    if (b.series !== undefined) g.series = b.series === null ? null : seriesKey(b.series);
    if (b.series_order !== undefined) g.series_order = intOrNull(b.series_order, 'ordem na série');
    if (b.tags !== undefined) g.tags = tagsClean(b.tags).join(',') || null;
    if (b.sub_groups !== undefined) g.sub_groups = subGroupsClean(b.sub_groups);
    for (const k of ['collective', 'collective_id']) if (b[k] !== undefined) {
      const v = b[k];
      g.collective_id = v === null || v === '' ? null
        : (q('SELECT id FROM collectives WHERE id = ? OR slug = ?').get(Number(v) || -1, String(v)) || fail(400, 'torcida não encontrada')).id;
    }
    if (b.match_id !== undefined) {
      g.match_id = b.match_id === null || b.match_id === '' ? null : Number(b.match_id);
      if (g.match_id !== null && !q('SELECT 1 FROM matches WHERE id = ?').get(g.match_id)) fail(400, 'jogo não encontrado');
    }
    // Lote 6C: listed = 0 é grupo aprovado mas fora do diretório (o Capitão escolheu não deixar público).
    if (b.show_sub_groups !== undefined) g.show_sub_groups = b.show_sub_groups === true || b.show_sub_groups === 1 || ['1', 'sim', 'true'].includes(String(b.show_sub_groups).trim().toLowerCase()) ? 1 : 0;
    if (b.listed !== undefined) g.listed = b.listed === true || b.listed === 1 || ['1', 'sim', 'true'].includes(String(b.listed).trim().toLowerCase()) ? 1 : 0;
    if (b.full !== undefined) g.full = b.full === true || b.full === 1 || ['1', 'sim', 'true'].includes(String(b.full).trim().toLowerCase()) ? 1 : 0;
    if (g.city && g.uf && (g.country || 'BR') === 'BR') {
      const c = findCity(g.city, g.uf) || fail(400, 'cidade/UF não encontrada');
      g.city = c.nome;
    }
    if (!g.name || g.name.length < 3) fail(400, 'nome do grupo é obrigatório');
    if (!g.type) fail(400, 'tipo do grupo é obrigatório');
    if (!g.invite_url) fail(400, 'link de convite é obrigatório');
    return g;
  }

  const COLS = ['slug', 'name', 'type', 'modality_id', 'country', 'uf', 'city', 'language', 'invite_url', 'members_range', 'description',
    'status', 'badge', 'venue_id', 'is_demo', 'source', 'sendflow_id', 'submitter_name', 'submitter_whatsapp', 'submitter_email', 'submitter_consent_at',
    'admin_declared_at', 'rules_accepted_at', 'capacity', 'members_count', 'full', 'members_counted_at', 'series', 'series_order', 'tags', 'collective_id', 'match_id', 'listed', 'sub_groups', 'show_sub_groups', 'front'];
  function insert(g) {
    if (q('SELECT 1 FROM groups WHERE invite_url = ?').get(g.invite_url)) fail(409, 'este grupo já foi indicado');
    const row = Object.fromEntries(COLS.map((c) => [c, g[c] ?? null]));
    row.slug = uniqueSlug(slugify(g.name));
    if (row.members_count != null) row.members_counted_at ??= iso();
    if (row.sendflow_id && q('SELECT 1 FROM groups WHERE sendflow_id = ?').get(String(row.sendflow_id))) fail(409, 'este grupo do SendFlow já está cadastrado');
    // Série sugerida pelo nome quando ninguém definiu (null). '' = sem série por decisão do admin.
    if (row.series == null && row.type !== 'comunidade') { const sg = seriesOf(row.name); if (sg) { row.series = sg.key; row.series_order ??= sg.order; } }
    row.front ??= (row.modality_id && q('SELECT front FROM modalities WHERE id = ?').get(row.modality_id)?.front) || 'esports';
    row.full ??= 0; row.listed ??= 1; row.show_sub_groups ??= 0; row.country ??= 'BR'; row.language ??= 'pt'; row.status ??= 'pendente'; row.badge ??= 'comunidade'; row.is_demo ??= 0; row.source ??= 'indicacao';
    // Lotação padrão por jogo (config/grupos.json): CS2 = 500, os outros = 1024 (máximo do WhatsApp). Exemplo fica sem lotação.
    // Lote 6C-2: comunidade de WhatsApp lota em 5000 (config).
    if (row.capacity == null && !row.is_demo) row.capacity = row.type === 'comunidade' ? CAP.comunidade : row.modality_id === 'cs2' ? CAP.cs2 : CAP.outros;
    const { lastInsertRowid: id } = q(`INSERT INTO groups (${COLS.join(', ')}) VALUES (${COLS.map((c) => ':' + c).join(', ')})`).run(row);
    if (row.badge === 'oficial') markAllChecks(Number(id), row.source);
    return { id: Number(id), slug: row.slug, status: row.status };
  }

  // ---------- checklist do selo oficial (Lote 4C) ----------
  const checksOf = (id) => q('SELECT item, actor, at FROM group_checks WHERE group_id = ?').all(Number(id));
  const missingChecks = (id) => { const have = new Set(checksOf(id).map((c) => c.item)); return OFFICIAL_ITEMS.filter((k) => !have.has(k)); };
  function markAllChecks(id, actor) {
    const t = iso();
    for (const k of OFFICIAL_ITEMS) q('INSERT INTO group_checks (group_id, item, actor, at) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET actor = excluded.actor, at = excluded.at').run(id, k, actor, t);
    q('UPDATE groups SET reviewed_at = ? WHERE id = ?').run(t, id);
  }
  // Marcar "revisão feita" renova groups.reviewed_at. Desmarcar não tira o selo (o selo não cai sozinho).
  function setCheck(id, item, done, actor) {
    const g = q('SELECT id FROM groups WHERE id = ?').get(Number(id)) || fail(404, 'grupo não encontrado');
    if (!OFFICIAL_ITEMS.includes(item)) fail(400, 'item do checklist inválido');
    const t = iso();
    if (done) {
      q('INSERT INTO group_checks (group_id, item, actor, at) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET actor = excluded.actor, at = excluded.at').run(g.id, item, actor, t);
      if (item === 'revisao') q('UPDATE groups SET reviewed_at = ? WHERE id = ?').run(t, g.id);
    } else q('DELETE FROM group_checks WHERE group_id = ? AND item = ?').run(g.id, item);
    audit(actor, 'group.check', g.id, { item, done: !!done });
    return { checks: checksOf(g.id), missing: missingChecks(g.id) };
  }
  function assertOfficialReady(id) {
    const missing = missingChecks(id);
    if (missing.length) throw Object.assign(new HttpError(409, 'selo oficial exige o checklist completo; falta: ' + missing.map((k) => OFFICIAL_CHECKLIST[k]).join(', ')), { extra: { missing } });
  }
  // Para o painel de saúde: oficiais aprovados com revisão vencida e lotados sem próximo grupo.
  const reviewExpired = (days) => q(`SELECT id, name FROM groups WHERE status = 'aprovado' AND badge = 'oficial' AND is_demo = 0
    AND (reviewed_at IS NULL OR reviewed_at < ?)`).all(new Date(now() - days * 86400e3).toISOString());
  const fullWithoutNext = () => q(`SELECT g.* FROM groups g WHERE g.status = 'aprovado' AND ${FULL_SQL('g')}`).all().filter((g) => !nextOpen(g)).map((g) => ({ id: g.id, name: g.name }));

  // "Indicar meu grupo" (público): entra pendente.
  function submit(b) {
    if (b.admin_declared !== true) fail(400, 'é preciso declarar que você é admin do grupo');
    if (b.rules_accepted !== true) fail(400, 'é preciso aceitar as regras do diretório');
    const s = b.submitter || {};
    const name = str(s.name, 80), phone = normalizePhone(s.whatsapp), email = cleanEmail(s.email);
    if (name.length < 2) fail(400, 'seu nome é obrigatório');
    if (!phone) fail(400, 'seu WhatsApp é inválido');
    if (s.consent_data !== true) fail(400, 'é preciso aceitar o uso dos dados');
    // Quem indica não escolhe status, selo, lotação nem as classificações do site (série, tags, vínculos).
    const { status, badge, capacity, members_count, full, series, series_order, tags, collective, collective_id, match_id, sub_groups, show_sub_groups, ...pub } = b;
    // Lote 6G: o jogo define a frente; sem jogo, vale a frente que a pessoa escolheu (padrão esports).
    const g = fields(pub.modality_id ? { ...pub, front: undefined } : pub);
    if (g.type === 'toca') fail(400, 'grupos de local são vinculados pela organização');
    const t = iso();
    const r = insert({ ...g, status: 'pendente', badge: 'comunidade', source: 'indicacao', submitter_name: name, submitter_whatsapp: phone, submitter_email: email,
      submitter_consent_at: t, admin_declared_at: t, rules_accepted_at: t });
    audit('public', 'group.submit', r.id);
    return r;
  }

  const PUBLIC_COLS = `g.id, g.slug, g.name, g.type, g.front, g.modality_id, mo.name AS modality, COALESCE(mo.short_name, mo.name) AS modality_short, g.country, g.uf, g.city, g.language, g.members_range,
    g.members_count, g.capacity, g.members_counted_at, g.description, g.badge, v.slug AS venue_slug, v.name AS venue_name, ${FULL_SQL('g')} AS full,
    g.tags, g.series, g.series_order, g.match_id, g.is_demo, c.slug AS torcida_slug, c.name AS torcida_name, g.sub_groups, g.show_sub_groups`;
  const PUBLIC_FROM = `FROM groups g LEFT JOIN modalities mo ON mo.id = g.modality_id
      LEFT JOIN venues v ON v.id = g.venue_id AND v.status = 'aprovado'
      LEFT JOIN collectives c ON c.id = g.collective_id AND c.status = 'aprovado'`;
  // Próximo grupo aprovado e não lotado do mesmo tipo, modalidade e UF (ou sem UF).
  // Grupo de verdade nunca aponta para grupo de exemplo (e vice-versa): o convite do exemplo é fictício.
  const nextOpen = (g) => q(`SELECT g.slug FROM groups g WHERE g.status = 'aprovado' AND NOT ${FULL_SQL('g')} AND g.id != ?
      AND g.type = ? AND g.modality_id IS ? AND (g.uf IS NULL OR g.uf IS ?) AND g.listed = 1
      AND g.is_demo = (SELECT is_demo FROM groups WHERE id = ?)
    ORDER BY (g.id > ?) DESC, g.id LIMIT 1`).get(g.id, g.type, g.modality_id, g.uf, g.id, g.id)?.slug || null;

  // Filtros públicos (Lote 6B-1): jogo (= modalidade), uf, cidade (+uf), idioma, torcida (slug), tag, tipo, partida (confronto) e busca.
  function publicWhere({ type, modality, uf, city, lang, torcida, tag, match, q: text, front } = {}) {
    const where = ["g.status = 'aprovado'", 'g.listed = 1'], args = [];
    // Jogo (modalidade) ou confronto explícitos vencem a frente ativa: um link colado (/grupos?jogo=cs2) tem de mostrar a mesma lista
    // para todo mundo, mesmo para quem tem a outra frente guardada no navegador. Sem filtro explícito, a frente continua separando.
    // Lote 6G: a frente é a do grupo (groups.front); grupo sem jogo não aparece mais nas duas, só se for 'ambas'.
    if (front && !modality && !match) { where.push("(g.front = ? OR g.front = 'ambas')"); args.push(String(front)); }
    if (type) { where.push('g.type = ?'); args.push(String(type)); }
    if (modality) { where.push('g.modality_id = ?'); args.push(String(modality)); }
    if (uf) { where.push('g.uf = ?'); args.push(String(uf).toUpperCase().slice(0, 2)); }
    if (city) {
      const c = uf ? findCity(String(city), String(uf).toUpperCase()) : null;
      where.push('g.city = ? COLLATE NOCASE'); args.push(c ? c.nome : String(city).slice(0, 80));
    }
    if (lang) { where.push('g.language = ?'); args.push(String(lang)); }
    if (torcida) { where.push('c.slug = ?'); args.push(String(torcida)); }
    if (tag) { where.push("(',' || COALESCE(g.tags, '') || ',') LIKE ? ESCAPE '\\'"); args.push('%,' + String(tag).trim().slice(0, 20).replace(/[\\%_]/g, '\\$&') + ',%'); }
    if (match) { where.push('g.match_id = ?'); args.push(Number(match) || -1); }
    if (text) {
      where.push("(g.name LIKE ? ESCAPE '\\' OR g.city LIKE ? ESCAPE '\\' OR g.description LIKE ? ESCAPE '\\' OR g.tags LIKE ? ESCAPE '\\')");
      const like = '%' + String(text).slice(0, 60).replace(/[\\%_]/g, '\\$&') + '%'; args.push(like, like, like, like);
    }
    return { where: where.join(' AND '), args };
  }
  const publicRows = (f) => { const { where, args } = publicWhere(f); return q(`SELECT ${PUBLIC_COLS} ${PUBLIC_FROM} WHERE ${where} ORDER BY (g.type = 'comunidade') DESC, (g.badge = 'oficial') DESC, g.name LIMIT 2000`).all(...args); };
  // Lote 6D: os grupos de dentro da comunidade só saem se o admin marcar show_sub_groups (padrão: não lista).
  function card({ id, full, tags, series, series_order, is_demo, torcida_slug, torcida_name, match_id, sub_groups, show_sub_groups, ...g }) {
    const base = { kind: 'grupo', ...g, sub_groups: g.type === 'comunidade' && show_sub_groups ? subGroupsOf(sub_groups) : [], tags: tags ? tags.split(',') : [], is_demo: !!is_demo, torcida: torcida_slug ? { slug: torcida_slug, name: torcida_name } : null };
    if (!full) return { ...base, full: false, link: `/g/${g.slug}`, next_link: null };
    const next = nextOpen({ id, ...g, is_demo });
    return { ...base, full: true, link: null, next_link: next ? `/g/${next}` : null };
  }
  // Série: 2 ou mais grupos aprovados (dentro do filtro) com a mesma chave viram UM cartão com totais e um "Entrar" só.
  function listPublic(f = {}) {
    const rows = publicRows(f), bySeries = new Map();
    // Lote 6D: comunidade de WhatsApp nunca entra em série (é um cartão próprio).
    const inSeries = (r) => r.series && r.type !== 'comunidade';
    for (const r of rows) if (inSeries(r)) bySeries.set(r.series, [...(bySeries.get(r.series) || []), r]);
    const out = [], done = new Set();
    for (const r of rows) {
      const fam = inSeries(r) ? bySeries.get(r.series) : null;
      if (!fam || fam.length < 2) { out.push(card(r)); continue; }
      if (done.has(r.series)) continue;
      done.add(r.series);
      fam.sort((a, b) => (a.series_order ?? 1e9) - (b.series_order ?? 1e9) || a.id - b.id);
      const cards = fam.map((x) => ({ ...card(x), n: x.series_order ?? seriesOf(x.name)?.order ?? null })), first = fam[0];
      const counted = cards.map((x) => x.members_counted_at).filter(Boolean).sort();
      out.push({ kind: 'serie', series: r.series, slug: null, name: seriesOf(first.name)?.base || first.name, type: first.type, modality_id: first.modality_id,
        modality: first.modality, modality_short: first.modality_short, country: first.country, uf: first.uf, city: first.city, language: first.language, badge: cards.some((x) => x.badge === 'oficial') ? 'oficial' : 'comunidade',
        description: first.description, tags: [...new Set(cards.flatMap((x) => x.tags))].slice(0, TAGS_MAX), is_demo: cards.every((x) => x.is_demo),
        torcida: cards.find((x) => x.torcida)?.torcida || null, count: cards.length, members_count: cards.reduce((n, x) => n + (x.members_count || 0), 0),
        members_counted_at: counted[counted.length - 1] || null, full: cards.every((x) => x.full), link: `/g/serie/${r.series}`, next_link: null,
        // Lote 6E: cada grupo da série com número, pessoas e lotação, para a grade com um "Entrar" por grupo.
        groups: cards.map((x) => ({ slug: x.slug, name: x.name, n: x.n, members_count: x.members_count, capacity: x.capacity, full: x.full, link: x.link, next_link: x.next_link })) });
    }
    return out.slice(0, 500);
  }
  // Índices dos recortes: "<nome> · N grupos · M pessoas", da maior para a menor (conta cada grupo de WhatsApp, não o cartão).
  function indices(f = {}) {
    // Havendo grupo de verdade, os de exemplo não entram na contagem dos recortes (um exemplo vazio não vira "São Paulo/SP · 1 grupo · 0 pessoas").
    // Só com exemplos no ar (demonstração), eles continuam contando, para os recortes aparecerem.
    const every = publicRows({ front: f.front });
    const rows = every.some((r) => !r.is_demo) ? every.filter((r) => !r.is_demo) : every;
    const tally = (keyOf) => {
      const m = new Map();
      for (const r of rows) for (const [key, name] of keyOf(r)) {
        const x = m.get(key) || { key, name, groups: 0, people: 0 };
        x.groups++; x.people += r.members_count || 0; m.set(key, x);
      }
      return [...m.values()].sort((a, b) => b.people - a.people || b.groups - a.groups || a.name.localeCompare(b.name, 'pt-BR'));
    };
    const LANG_NAMES = { pt: 'Português', en: 'English', es: 'Español' };
    return {
      // Lote 6G: topo de /grupos ("N pessoas em M grupos"), da frente; mesma base dos recortes (cada grupo de WhatsApp conta uma vez).
      total: { groups: rows.length, people: rows.reduce((n, r) => n + (r.members_count || 0), 0) },
      jogos: tally((r) => (r.modality_id ? [[r.modality_id, r.modality]] : [])),
      estados: tally((r) => (r.uf ? [[r.uf, r.uf]] : [])),
      cidades: tally((r) => (r.city && r.uf ? [[`${r.city}|${r.uf}`, `${r.city}/${r.uf}`]] : [])).map((x) => ({ ...x, city: x.key.split('|')[0], uf: x.key.split('|')[1] })),
      idiomas: tally((r) => [[r.language, LANG_NAMES[r.language] || r.language]]),
      torcidas: tally((r) => (r.torcida_slug ? [[r.torcida_slug, r.torcida_name]] : [])),
      eventos: tally((r) => (r.type === 'evento' ? [[r.slug, r.name]] : [])),
      tags: tally((r) => (r.tags ? r.tags.split(',').map((t) => [t.toLowerCase(), t]) : [])),
    };
  }
  // Página do local: até 3 cartões — do local, da cidade e do estado, nessa ordem.
  function forVenue(v, front) {
    // Em cada nível, o com vaga e mais gente primeiro (a série conta pelo total).
    const all = listPublic({ front }).sort((a, b) => a.full - b.full || (b.members_count || 0) - (a.members_count || 0));
    const pick = (fn) => all.find(fn) || null;
    const out = [];
    for (const g of [pick((g) => g.venue_slug === v.slug), pick((g) => g.city && g.city === v.city && g.uf === v.uf && g.venue_slug !== v.slug),
      pick((g) => g.uf === v.uf && !g.city && g.type !== 'toca')]) if (g && !out.includes(g)) out.push(g);
    return out.slice(0, 3);
  }

  const inviteFor = (slug) => q("SELECT invite_url FROM groups WHERE slug = ? AND status = 'aprovado'").get(String(slug))?.invite_url || null;
  // Destino de /g/:slug: convite, próximo grupo (se lotado) ou nada.
  function target(slug) {
    const g = q(`SELECT g.*, ${FULL_SQL('g')} AS is_full FROM groups g WHERE g.slug = ? AND g.status = 'aprovado'`).get(String(slug));
    if (!g) return null;
    if (!g.is_full) return { invite: g.invite_url };
    return { full: true, next: nextOpen(g) };
  }
  // /g/serie/<chave>: primeiro aprovado e não lotado (ordem do número). Todos lotados: a regra de hoje (próximo parecido, ou nada).
  // Série real nunca leva para grupo de exemplo: se houver grupo real na série, só os reais contam.
  function seriesTarget(key) {
    let fam = q(`SELECT g.*, ${FULL_SQL('g')} AS is_full FROM groups g WHERE g.series = ? AND g.series != '' AND g.status = 'aprovado' AND g.listed = 1 AND g.type != 'comunidade'
      ORDER BY COALESCE(g.series_order, 1000000000), g.id`).all(String(key));
    if (!fam.length) return null;
    if (fam.some((g) => !g.is_demo)) fam = fam.filter((g) => !g.is_demo);
    const open = fam.find((g) => !g.is_full);
    if (open) return { invite: open.invite_url };
    return { full: true, next: nextOpen(fam[0]) };
  }

  // "O link não funciona": 1 por grupo por IP por dia, 10 por IP por hora. No limiar, o grupo pausa sozinho.
  function report(slug, { reason, ipHash }) {
    const g = q("SELECT id, status FROM groups WHERE slug = ? AND status = 'aprovado'").get(String(slug)) || fail(404, 'grupo não encontrado');
    const t = now();
    const since = (ms) => new Date(t - ms).toISOString();
    if (q('SELECT 1 FROM group_reports WHERE group_id = ? AND ip_hash = ? AND created_at > ?').get(g.id, ipHash, since(86400e3))) fail(429, 'você já avisou sobre este grupo hoje');
    if (q('SELECT COUNT(*) AS n FROM group_reports WHERE ip_hash = ? AND created_at > ?').get(ipHash, since(3600e3)).n >= 10) fail(429, 'muitos avisos deste endereço; tente mais tarde');
    return tx(() => {
      q('INSERT INTO group_reports (group_id, reason, ip_hash, created_at) VALUES (?, ?, ?, ?)').run(g.id, str(reason, 140) || null, ipHash, iso());
      const open = q('SELECT COUNT(*) AS n FROM group_reports WHERE group_id = ? AND reviewed_at IS NULL').get(g.id).n;
      const limit = Number(q("SELECT value FROM settings WHERE key = 'group_report_threshold'").get()?.value ?? 5);
      let paused = false;
      if (open >= limit) {
        q("UPDATE groups SET status = 'pausado', updated_at = ? WHERE id = ?").run(iso(), g.id);
        audit('system', 'group.auto_pause', g.id, { reports: open, threshold: limit });
        paused = true;
      }
      return { ok: true, paused };
    });
  }
  function clearReports(id, actor) {
    const r = q('UPDATE group_reports SET reviewed_at = ? WHERE group_id = ? AND reviewed_at IS NULL').run(iso(), Number(id));
    audit(actor, 'group.reports_reviewed', id, { cleared: r.changes });
    return { cleared: r.changes };
  }

  // Grupo público de um local: o oficial primeiro.
  const venueGroupSlug = `(SELECT g.slug FROM groups g WHERE g.venue_id = v.id AND g.status = 'aprovado' ORDER BY (g.badge = 'oficial') DESC, g.id DESC LIMIT 1)`;
  // Lote 6C-2: o mesmo grupo, para saber se é comunidade ("Entrar na comunidade").
  const venueGroupType = venueGroupSlug.replace('SELECT g.slug', 'SELECT g.type');

  // Lote 6C: grupo de WhatsApp de uma torcida (cadastrar meu grupo / painel do Capitão). Entra PENDENTE; até 3 tags livres.
  // Não público = listed 0: o admin aprova, mas o grupo fica fora do diretório e da página da torcida.
  function submitForCollective(c, b, submitter, actor) {
    const tags = tagsClean(b.tags ?? []);
    if (tags.length > 3) fail(400, 'no máximo 3 tags por grupo');
    const own = q('SELECT COUNT(*) AS n, MAX(series_order) AS mx FROM groups WHERE collective_id = ?').get(c.id);
    const g = fields({ name: b.name, type: 'torcida', invite_url: b.invite_url, modality_id: b.modality_id ?? null,
      country: b.country ?? 'BR', uf: b.uf ?? null, city: b.city ?? null, language: b.country && b.country !== 'BR' ? (b.language || 'pt') : 'pt',
      // Lote 6G: sem jogo, o grupo vai para a(s) frente(s) da torcida.
      front: b.modality_id ? undefined : String(c.fronts || 'esports').split(',').length > 1 ? 'ambas' : String(c.fronts || 'esports') });
    const t = iso();
    const r = insert({ ...g, status: 'pendente', badge: 'comunidade', source: 'indicacao', collective_id: c.id, listed: b.listed === false ? 0 : 1,
      tags: tags.join(',') || null, series: seriesKey(c.slug), series_order: b.series_order ?? ((own.mx ?? own.n) + 1),
      submitter_name: submitter.name, submitter_whatsapp: submitter.whatsapp, submitter_consent_at: t, admin_declared_at: t, rules_accepted_at: t });
    audit(actor, 'group.submit', r.id, { collective_id: c.id, listed: b.listed !== false });
    return r;
  }
  // Grupos ligados a uma torcida. Para o Capitão: todos (com status e "fora do diretório"), sem convite.
  const ofCollective = (cid) => q(`SELECT g.id, g.slug, g.name, g.status, g.listed, g.members_count, ${FULL_SQL('g')} AS full, g.tags, g.series_order
    FROM groups g WHERE g.collective_id = ? ORDER BY COALESCE(g.series_order, 1000000000), g.id`).all(cid)
    .map((g) => ({ ...g, listed: !!g.listed, full: !!g.full, tags: g.tags ? g.tags.split(',') : [] }));

  // ---------- admin ----------
  const adminList = (status) => q(`SELECT g.*, v.slug AS venue_slug, v.name AS venue_name, c.slug AS collective_slug, ${FULL_SQL('g')} AS is_full,
      (SELECT COUNT(*) FROM group_reports r WHERE r.group_id = g.id AND r.reviewed_at IS NULL) AS reports_open
    FROM groups g LEFT JOIN venues v ON v.id = g.venue_id LEFT JOIN collectives c ON c.id = g.collective_id
    WHERE (? IS NULL OR g.status = ?) ORDER BY (g.status = 'pendente') DESC, g.created_at DESC`).all(status || null, status || null)
    .map((g) => ({ ...g, checks: checksOf(g.id) }));

  function venueIdFrom(v) {
    if (v === null || v === '') return null;
    const row = q('SELECT id FROM venues WHERE id = ? OR slug = ?').get(Number(v) || -1, String(v)) || fail(400, 'local não encontrado');
    return row.id;
  }

  function adminUpdate(id, b, actor) {
    const cur = q('SELECT * FROM groups WHERE id = ?').get(Number(id)) || fail(404, 'grupo não encontrado');
    const g = fields(b, cur);
    if (b.venue_id !== undefined) g.venue_id = venueIdFrom(b.venue_id);
    if (g.invite_url !== cur.invite_url && q('SELECT 1 FROM groups WHERE invite_url = ? AND id != ?').get(g.invite_url, cur.id)) fail(409, 'link já usado por outro grupo');
    if (g.badge === 'oficial' && cur.badge !== 'oficial') assertOfficialReady(cur.id);
    // Lote 6C-2: virou comunidade sem lotação informada e com a lotação padrão de grupo: passa para a de comunidade (5000).
    if (g.type === 'comunidade' && cur.type !== 'comunidade' && b.capacity === undefined && (cur.capacity == null || [CAP.cs2, CAP.outros].includes(cur.capacity))) g.capacity = CAP.comunidade;
    const keys = ['name', 'type', 'modality_id', 'country', 'uf', 'city', 'language', 'invite_url', 'members_range', 'description', 'status', 'badge', 'venue_id', 'capacity', 'members_count', 'full',
      'series', 'series_order', 'tags', 'collective_id', 'match_id', 'listed', 'sub_groups', 'show_sub_groups', 'front'];
    q(`UPDATE groups SET ${keys.map((k) => `${k} = :${k}`).join(', ')}, updated_at = :t WHERE id = :id`)
      .run({ ...Object.fromEntries(keys.map((k) => [k, g[k] ?? null])), t: iso(), id: cur.id });
    // Nome trocado pelo admin passa a ser do site: a sincronização com o SendFlow não desfaz (o nome de lá vai para sf_name).
    if (b.name !== undefined && g.name !== cur.name) q('UPDATE groups SET name_custom = 1, sf_name = COALESCE(sf_name, ?) WHERE id = ?').run(cur.sendflow_id ? cur.name : null, cur.id);
    // Contador de membros: a data acompanha o número (mudou o número, mudou a data da contagem).
    if ((g.members_count ?? null) !== (cur.members_count ?? null)) q('UPDATE groups SET members_counted_at = ? WHERE id = ?').run(g.members_count == null ? null : iso(), cur.id);
    const { invite_url, ...logged } = b;
    audit(actor, 'group.update', cur.id, { ...logged, invite_url_changed: invite_url !== undefined && g.invite_url !== cur.invite_url });
    return q('SELECT * FROM groups WHERE id = ?').get(cur.id);
  }

  // Importação CSV (admin): cada linha válida entra; erros voltam por linha.
  function importCsv(text, actor) {
    const rows = parseCsv(text);
    if (!rows.length) fail(400, 'CSV vazio');
    if (rows.length > 2000) fail(413, 'máximo de 2000 linhas por importação');
    const out = { created: 0, errors: [] };
    rows.forEach((r, i) => {
      try {
        tx(() => {
          // Lote 6B-1: também uf, city, series, series_order, tags e collective (slug). Série vazia = sugerida pelo nome.
          const { series, series_order, tags, collective, sub_groups, ...rest } = r;
          const g = fields({ ...rest, status: r.status || 'pendente', badge: r.badge || 'comunidade',
            ...(series ? { series } : {}), ...(series_order ? { series_order } : {}), ...(tags ? { tags } : {}), ...(collective ? { collective } : {}), ...(sub_groups ? { sub_groups } : {}),
            // Lote 6D: no CSV do admin, a coluna sub_groups preenchida conta como "mostrar os grupos de dentro" (salvo coluna show_sub_groups).
            ...(sub_groups && (rest.show_sub_groups ?? '') === '' ? { show_sub_groups: 1 } : {}) });
          if (g.badge === 'oficial') fail(409, 'selo oficial só depois do checklist completo (importe como comunidade)');
          const venue_id = r.venue_slug ? venueIdFrom(r.venue_slug) : null;
          const sendflow_id = r.sendflow_id ? str(r.sendflow_id, 80) : null; // identificador do grupo no SendFlow, para atualizar o contador depois
          insert({ ...g, venue_id, sendflow_id, source: 'import' });
        });
        out.created++;
      } catch (e) { out.errors.push({ line: i + 2, error: e.message }); }
    });
    audit(actor, 'group.import', null, { created: out.created, errors: out.errors.length });
    return out;
  }

  const exportRows = () => q(`SELECT g.id, g.slug, g.name, g.type, g.modality_id, g.country, g.uf, g.city, g.language, g.invite_url,
      g.members_range, g.capacity, g.members_count, g.full, g.description, g.status, g.badge, v.slug AS venue_slug, g.source, g.is_demo, g.submitter_name, g.submitter_whatsapp, g.submitter_email,
      g.sendflow_id, g.series, g.series_order, g.tags, c.slug AS collective, g.match_id, g.sf_suspended, g.sf_missing_at, g.sf_synced_at,
      g.sub_groups, g.front, g.created_at FROM groups g LEFT JOIN venues v ON v.id = g.venue_id LEFT JOIN collectives c ON c.id = g.collective_id ORDER BY g.id`).all()
    .map((g) => ({ ...g, sub_groups: subGroupsCsv(g.sub_groups) }));

  // Link manual do grupo de um local (campo do admin na Fase 1) vira um grupo "toca" oficial vinculado.
  function syncVenueGroup(venue, url) {
    const cur = q("SELECT id FROM groups WHERE venue_id = ? AND source = 'manual'").get(venue.id);
    if (!url) { if (cur) q('DELETE FROM groups WHERE id = ?').run(cur.id); return; }
    const clash = q('SELECT id FROM groups WHERE invite_url = ?').get(url);
    if (clash && clash.id !== cur?.id) fail(409, 'este link já está no diretório de grupos');
    if (cur) return void q('UPDATE groups SET invite_url = ?, updated_at = ? WHERE id = ?').run(url, iso(), cur.id);
    insert({ name: venue.nickname || venue.name, type: 'toca', uf: venue.uf, city: venue.city, country: venue.country, invite_url: url,
      status: 'aprovado', badge: 'oficial', venue_id: venue.id, is_demo: venue.is_demo, source: 'manual' });
  }

  // Grupo criado via SendFlow (já relido do adaptador).
  // `simulated` = veio do adaptador em modo mock: o convite não existe de verdade, então o grupo nunca fica público.
  function upsertSendflowGroup(venue, remote, { simulated = false } = {}) {
    const url = inviteUrlOrFail(remote.invite_url);
    const name = remote.name || venue.nickname || venue.name;
    const cur = q("SELECT id, sendflow_id FROM groups WHERE venue_id = ? AND source = 'sendflow'").get(venue.id);
    if (cur) {
      // Grupo real no lugar de um registro de simulação: passa a valer de verdade. Grupo real já existente: mantém o status que o admin deixou.
      const wasSimulated = String(cur.sendflow_id || '').startsWith('mock-');
      if (!simulated && wasSimulated) {
        q("UPDATE groups SET name = ?, status = 'aprovado', badge = 'oficial', invite_url = ?, sendflow_id = ?, updated_at = ? WHERE id = ?").run(name, url, String(remote.id), iso(), cur.id);
        markAllChecks(cur.id, 'sendflow');
      }
      else q('UPDATE groups SET invite_url = ?, sendflow_id = ?, updated_at = ? WHERE id = ?').run(url, String(remote.id), iso(), cur.id);
      return q('SELECT slug FROM groups WHERE id = ?').get(cur.id).slug;
    }
    return insert({ name: simulated ? `[SIMULAÇÃO] ${name}` : name, type: 'toca', uf: venue.uf, city: venue.city, country: venue.country,
      invite_url: url, status: simulated ? 'pausado' : 'aprovado', badge: simulated ? 'comunidade' : 'oficial', venue_id: venue.id,
      is_demo: venue.is_demo, source: 'sendflow', sendflow_id: String(remote.id) }).slug;
  }

  const deleteDemo = () => q('DELETE FROM groups WHERE is_demo = 1').run().changes;

  // Atualização em lote do contador de membros, a partir de uma leitura do SendFlow feita fora do servidor.
  // Só mexe em grupos já cadastrados (achados pelo sendflow_id); nunca cria, nunca muda status, selo ou convite.
  function syncCounts(items, actor) {
    if (!Array.isArray(items) || !items.length) fail(400, 'lista vazia');
    if (items.length > 2000) fail(413, 'máximo de 2000 grupos por atualização');
    const out = { updated: 0, unknown: [] };
    const at = iso();
    tx(() => {
      for (const it of items) {
        const sid = str(it && it.sendflow_id, 80);
        const n = Number(it && it.members_count);
        if (!sid || !Number.isInteger(n) || n < 0 || n > 100000) fail(400, 'item inválido: informe sendflow_id e members_count');
        const cur = q('SELECT id FROM groups WHERE sendflow_id = ?').get(sid);
        if (!cur) { out.unknown.push(sid); continue; }
        q('UPDATE groups SET members_count = ?, members_counted_at = ?, updated_at = ? WHERE id = ?').run(n, at, at, cur.id);
        if (typeof it.full === 'boolean') q('UPDATE groups SET full = ? WHERE id = ?').run(it.full ? 1 : 0, cur.id);
        out.updated++;
      }
    });
    audit(actor, 'group.sync_counts', null, { updated: out.updated, unknown: out.unknown.length });
    return { ...out, at };
  }

  // ---------- Lote 6B-1: sincronização com o SendFlow (LEITURA feita fora do servidor e entregue aqui) ----------
  // Só mexe em contador, lotação, nome, convite e estado da sincronização. Classificações do site (jogo, cidade, UF, idioma,
  // série já definida, tags, torcida) nunca são apagadas nem sobrescritas. Nada aqui chama o SendFlow.
  const SYNC_KEY = 'sendflow_last_sync';
  const lastSync = () => { try { return JSON.parse(q('SELECT value FROM settings WHERE key = ?').get(SYNC_KEY)?.value || 'null'); } catch { return null; } };
  const REAL_SF = "sendflow_id IS NOT NULL AND sendflow_id != '' AND sendflow_id NOT LIKE 'mock-%'";
  function sync(b, actor) {
    const items = b && b.items;
    if (!Array.isArray(items)) fail(400, 'informe items');
    if (items.length > 5000) fail(413, 'máximo de 5000 grupos por sincronização');
    const complete = b.complete === true;
    if (complete && !items.length) fail(400, 'lista vazia com complete: true (nada foi marcado)');
    const clean = items.map((it) => {
      const sid = str(it && it.sendflow_id, 80);
      if (!sid) fail(400, 'item inválido: informe sendflow_id');
      const n = it.members_count;
      if (n !== undefined && n !== null && (!Number.isInteger(n) || n < 0 || n > 100000)) fail(400, `members_count inválido em ${sid}`);
      return { sid, name: it.name == null ? null : str(it.name, 100), n: n ?? null, full: typeof it.full === 'boolean' ? it.full : null,
        suspended: typeof it.suspended === 'boolean' ? it.suspended : null, invite: it.invite_url ? String(it.invite_url) : null };
    });
    const at = iso(), out = { updated: 0, renamed: 0, invites: 0, paused: 0, marked_missing: 0, reappeared: 0, unknown: [], errors: [] };
    tx(() => {
      const seen = new Set();
      for (const it of clean) {
        const cur = q('SELECT * FROM groups WHERE sendflow_id = ?').get(it.sid);
        if (!cur) { out.unknown.push({ sendflow_id: it.sid, name: it.name }); continue; }
        seen.add(cur.id);
        const set = { sf_synced_at: at, updated_at: at };
        if (it.n !== null) { set.members_count = it.n; set.members_counted_at = at; }
        if (it.full !== null) set.full = it.full ? 1 : 0;
        if (it.name && it.name.length >= 3) set.sf_name = it.name;
        if (it.name && it.name.length >= 3 && it.name !== cur.name && !cur.name_custom) {
          set.name = it.name; out.renamed++;
          audit(actor, 'group.sf_rename', cur.id, { from: cur.name, to: it.name }); // o slug não muda
        }
        if (cur.series == null && cur.type !== 'comunidade') { const sg = seriesOf(set.name || cur.name); if (sg) { set.series = sg.key; set.series_order = cur.series_order ?? sg.order; } }
        if (it.invite) {
          let url = null;
          try { url = inviteUrlOrFail(it.invite); } catch { out.errors.push({ sendflow_id: it.sid, error: 'convite inválido (mantido o anterior)' }); }
          if (url && url !== cur.invite_url) {
            if (q('SELECT 1 FROM groups WHERE invite_url = ? AND id != ?').get(url, cur.id)) out.errors.push({ sendflow_id: it.sid, error: 'convite já usado por outro grupo (mantido o anterior)' });
            else { set.invite_url = url; out.invites++; audit(actor, 'group.sf_invite', cur.id, { invite_url_changed: true }); } // o convite nunca vai para o log
          }
        }
        if (it.suspended !== null) set.sf_suspended = it.suspended ? 1 : 0;
        if (it.suspended && cur.status === 'aprovado') { set.status = 'pausado'; out.paused++; audit(actor, 'group.sf_pause', cur.id, { reason: 'suspenso no SendFlow' }); }
        if (cur.sf_missing_at) { set.sf_missing_at = null; out.reappeared++; audit(actor, 'group.sf_back', cur.id, { status: cur.status }); } // continua pausado
        q(`UPDATE groups SET ${Object.keys(set).map((k) => `${k} = :${k}`).join(', ')} WHERE id = :id`).run({ ...set, id: cur.id });
        out.updated++;
      }
      if (complete) {
        for (const g of q(`SELECT id, status FROM groups WHERE ${REAL_SF} AND sf_missing_at IS NULL`).all()) {
          if (seen.has(g.id)) continue;
          q('UPDATE groups SET sf_missing_at = ?, updated_at = ? WHERE id = ?').run(at, at, g.id);
          if (g.status === 'aprovado') { q("UPDATE groups SET status = 'pausado' WHERE id = ?").run(g.id); out.paused++; }
          audit(actor, 'group.sf_missing', g.id, { paused: g.status === 'aprovado' });
          out.marked_missing++;
        }
      }
      const summary = { at, complete, total: clean.length, updated: out.updated, new: out.unknown.length,
        missing: q(`SELECT COUNT(*) AS n FROM groups WHERE ${REAL_SF} AND sf_missing_at IS NOT NULL`).get().n,
        suspended: clean.filter((x) => x.suspended).length, renamed: out.renamed, invites: out.invites, paused: out.paused };
      q('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(SYNC_KEY, JSON.stringify(summary));
      audit(actor, 'group.sync', null, summary);
      out.summary = summary;
    });
    return { ...out, at };
  }
  const hasRealSendflow = () => !!q(`SELECT 1 FROM groups WHERE ${REAL_SF} LIMIT 1`).get();
  const sfMissing = () => q(`SELECT id, name FROM groups WHERE ${REAL_SF} AND sf_missing_at IS NOT NULL`).all();
  const sfNewPending = () => q(`SELECT id, name FROM groups WHERE ${REAL_SF} AND status = 'pendente' AND source = 'import'`).all();

  // ---------- Lote 6B-1: classificar e aprovar em lote (admin) ----------
  // Só os campos enviados mudam. Tudo ou nada (uma transação). Uma linha no log por lote, com os ids.
  const BULK_KEYS = ['type', 'modality_id', 'uf', 'city', 'language', 'series', 'tags', 'collective', 'collective_id', 'badge', 'status', 'match_id', 'front'];
  function bulk(b, actor) {
    const ids = Array.isArray(b && b.ids) ? [...new Set(b.ids.map(Number))] : fail(400, 'informe ids');
    if (ids.length > 500) fail(413, 'máximo de 500 grupos por lote');
    if (!ids.length || ids.some((i) => !Number.isInteger(i) || i <= 0)) fail(400, 'ids inválidos');
    const set = Object.fromEntries(Object.entries((b && b.set) || {}).filter(([k, v]) => BULK_KEYS.includes(k) && v !== undefined));
    if (!Object.keys(set).length) fail(400, 'nenhum campo para alterar');
    const cols = new Set(Object.keys(set).map((k) => (k === 'collective' ? 'collective_id' : k)));
    if (cols.has('series')) cols.add('series_order');
    if (cols.has('modality_id')) cols.add('front'); // a frente acompanha o jogo (Lote 6G)
    tx(() => {
      for (const id of ids) {
        const cur = q('SELECT * FROM groups WHERE id = ?').get(id) || fail(404, `grupo ${id} não encontrado`);
        const g = fields(set, cur);
        if (cols.has('series')) g.series_order = g.series ? (seriesOf(cur.name)?.order ?? cur.series_order) : cur.series_order;
        if (g.badge === 'oficial' && cur.badge !== 'oficial') assertOfficialReady(cur.id);
        q(`UPDATE groups SET ${[...cols].map((k) => `${k} = :${k}`).join(', ')}, updated_at = :t WHERE id = :id`)
          .run({ ...Object.fromEntries([...cols].map((k) => [k, g[k] ?? null])), t: iso(), id });
      }
      audit(actor, 'group.bulk', null, { ids, set });
    });
    return { updated: ids.length };
  }

  return { submitForCollective, ofCollective, seriesKey, sync, lastSync, hasRealSendflow, sfMissing, sfNewPending, bulk, indices, forVenue, seriesTarget, setCheck, checksOf, missingChecks, reviewExpired, fullWithoutNext, OFFICIAL_ITEMS, submit, listPublic, inviteFor, target, report, clearReports, venueGroupSlug, venueGroupType, adminList, adminUpdate, importCsv, syncCounts, exportRows, syncVenueGroup, upsertSendflowGroup, deleteDemo, insert, inviteUrlOrFail };
}

module.exports = { createGroups, inviteUrlOrFail, seriesOf, subGroupsClean, TYPES, RANGES, LANGS };
