'use strict';
const { openDb } = require('./db');
const { createGroups, inviteUrlOrFail } = require('./groups');
const { createApoios } = require('./apoios');
const { createIndicacoes } = require('./indicacoes');
const { createAtendimento } = require('./atendimento');
const { createEventos } = require('./eventos');
const { createContas, newAccessCode, codeHash, passwordHash } = require('./contas');
const parceiros = require('./parceiros');
const { createGame } = require('./game');
const { createForum } = require('./forum');
const { createTorcidas, TERMOS } = require('./torcidas');
const { findCity, fuzzPoint, distanceM, cityPath, cityBySlug, nearestCity, UFS } = require('./geo');
const { confirmedSql, fail, normalizePhone, slugify, firstName, firstNameInitial, pubFanName, furiaCaps, cleanEmail, randomToken, hashToken, inviteCode, str } = require('./util');
const { maskContacts } = require('./forum');

const VENUE_TYPES = ['bar', 'restaurante', 'espaco_evento', 'sede', 'outro'];
const VENUE_STATUS = ['pendente', 'aprovado', 'recusado', 'pausado'];
const BADGES = ['nenhum', 'verificado', 'oficial'];
const MATCH_STATUS = ['agendado', 'ao_vivo', 'encerrado', 'cancelado'];
const RSVP_STATUS = ['vou', 'talvez', 'desisti'];
const AGE_DECL = ['maior', 'menor_acompanhado'];
// Lote 6C: mensagem clara para número repetido (recuperação por código no WhatsApp fica para depois).
const FAN_EXISTS = 'Este número já tem cadastro. O cadastro fica guardado no aparelho em que foi feito: abra o site por ele. Recuperar em outro aparelho ainda não é possível.';
const OPEN_MATCH = "('agendado','ao_vivo')";
const FRONTS = ['esports', 'futebol'];
const frontOrNull = (f) => (FRONTS.includes(f) ? f : null);
// Local abre na frente: `fronts` é lista separada por vírgula.
const inFront = (alias = 'v') => `(',' || ${alias}.fronts || ',') LIKE ('%,' || ? || ',%')`;
function frontsOrFail(v) {
  const list = Array.isArray(v) ? v : String(v ?? '').split(',');
  const out = FRONTS.filter((f) => list.map((x) => String(x).trim()).includes(f));
  if (!out.length) fail(400, 'escolha pelo menos uma frente (esports ou futebol)');
  return out.join(',');
}

const nowIso = () => new Date().toISOString();
const isoOrFail = (v, field) => {
  const d = new Date(v);
  if (!v || Number.isNaN(d.getTime())) fail(400, `${field} inválido`);
  return d.toISOString();
};

function createStore(file, { now = Date.now, autoConfirm = false, mailer = null } = {}) {
  // Sem confirmação, o local aparece no mapa mas não abre o jogo (sem presença, sem check-in). `autoConfirm` é o comportamento antigo
  // (todo local aprovado abre todos os jogos), mantido só para os testes escritos antes da regra.
  const OPEN_FLAG = autoConfirm ? '1' : 'v.always_open';
  const db = openDb(file);
  const q = (sql) => db.prepare(sql);
  // Reentrante (Lote 6C): uma regra que já usa tx pode ser chamada de dentro de outra transação.
  let txDepth = 0;
  const tx = (fn) => {
    if (txDepth) return fn();
    txDepth++;
    db.exec('BEGIN');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } finally { txDepth--; }
  };

  function audit(actor, action, target, details) {
    q('INSERT INTO audit_log (actor, action, target, details) VALUES (?, ?, ?, ?)')
      .run(actor, action, target == null ? null : String(target), details == null ? null : JSON.stringify(details));
  }

  const groups = createGroups({ db, tx, audit, now });

  // ---------- jogos ----------
  const MATCH_COLS = 'm.id, m.modality_id, mo.name AS modality, COALESCE(mo.short_name, mo.name) AS modality_short, mo.front, m.championship, m.stage, m.opponent, m.best_of, m.start_utc, m.status, m.tentative, m.result, m.score_furia, m.score_opp';
  const listMatches = ({ modality, front } = {}) => q(`SELECT ${MATCH_COLS} FROM matches m JOIN modalities mo ON mo.id = m.modality_id
    WHERE (? IS NULL OR m.modality_id = ?) AND (? IS NULL OR mo.front = ?) ORDER BY m.start_utc, m.id`).all(modality || null, modality || null, front || null, front || null);
  const getMatch = (id) => q(`SELECT ${MATCH_COLS} FROM matches m JOIN modalities mo ON mo.id = m.modality_id WHERE m.id = ?`).get(Number(id));
  // "Próximo jogo" olha o relógio: o status só muda quando o admin lança o placar, então um jogo que começou há mais de
  // match_window_hours (padrão 6) deixa de ser o próximo assim que existir outro em aberto. Sem outro, ele ainda volta
  // (o mais recente primeiro), para a tela inicial não ficar sem jogo.
  const nextMatch = (modality, front) => {
    const cutoff = new Date(now() - settingInt('match_window_hours', 6) * 3600e3).toISOString();
    return q(`SELECT ${MATCH_COLS} FROM matches m JOIN modalities mo ON mo.id = m.modality_id
      WHERE m.status IN ${OPEN_MATCH} AND (?1 IS NULL OR m.modality_id = ?1) AND (?2 IS NULL OR mo.front = ?2)
      ORDER BY (m.start_utc >= ?3) DESC,
        CASE WHEN m.start_utc >= ?3 THEN (m.status = 'ao_vivo') END DESC,
        CASE WHEN m.start_utc >= ?3 THEN m.start_utc END,
        m.start_utc DESC LIMIT 1`).get(modality || null, front || null, cutoff);
  };
  // Lote 6C: ordem fixa (CS2 primeiro) e só as ativas; `open_matches` = jogos em aberto (o filtro mostra a modalidade mesmo com 0).
  const listModalities = (front) => q(`SELECT mo.id, mo.name, COALESCE(mo.short_name, mo.name) AS short_name, mo.front,
      (SELECT COUNT(*) FROM matches m WHERE m.modality_id = mo.id AND m.status IN ${OPEN_MATCH}) AS open_matches
    FROM modalities mo WHERE mo.active = 1 AND (? IS NULL OR mo.front = ?) ORDER BY mo.sort_order, mo.id`).all(front || null, front || null);
  // Jogos que a pessoa acompanha / da torcida: lista de ids de modalidades ativas (sem repetição, na ordem do filtro).
  function gamesOrFail(v, { min = 0, max = 20 } = {}) {
    if (v == null || v === '') { if (min) fail(400, 'escolha ao menos um jogo'); return []; }
    const list = (Array.isArray(v) ? v : String(v).split(',')).map((x) => String(x).trim()).filter(Boolean);
    const all = listModalities().map((m) => m.id);
    for (const g of list) if (!all.includes(g)) fail(400, 'jogo inválido');
    const out = all.filter((g) => list.includes(g));
    if (out.length < min) fail(400, 'escolha ao menos um jogo');
    if (out.length > max) fail(400, 'jogos demais');
    return out;
  }

  function matchFields(b, base = {}) {
    const m = { ...base };
    if (b.modality_id !== undefined) {
      if (!q('SELECT 1 FROM modalities WHERE id = ?').get(String(b.modality_id))) fail(400, 'modalidade inválida');
      m.modality_id = String(b.modality_id);
    }
    for (const k of ['championship', 'stage', 'opponent', 'best_of']) if (b[k] !== undefined) m[k] = str(b[k], 120);
    if (b.start_utc !== undefined) m.start_utc = isoOrFail(b.start_utc, 'início');
    if (b.status !== undefined) { if (!MATCH_STATUS.includes(b.status)) fail(400, 'status inválido'); m.status = b.status; }
    if (b.tentative !== undefined) m.tentative = b.tentative ? 1 : 0;
    if (b.result !== undefined) m.result = str(b.result, 60) || null;
    if (!m.modality_id || !m.championship || !m.start_utc) fail(400, 'modalidade, campeonato e início são obrigatórios');
    return m;
  }

  function createMatch(b, actor = 'system') {
    const m = matchFields(b, { stage: '', opponent: 'a definir', best_of: '', status: 'agendado', tentative: 0, result: null });
    return tx(() => {
      const { lastInsertRowid: id } = q(`INSERT INTO matches (modality_id, championship, stage, opponent, best_of, start_utc, status, tentative, result)
        VALUES (:modality_id, :championship, :stage, :opponent, :best_of, :start_utc, :status, :tentative, :result)`).run(m);
      q(`INSERT OR IGNORE INTO screenings (venue_id, match_id, host_confirmed) SELECT v.id, ?, ${OPEN_FLAG} FROM venues v
        WHERE v.status = 'aprovado' AND ${inFront()}`).run(id, q('SELECT front FROM modalities WHERE id = ?').get(m.modality_id).front);
      audit(actor, 'match.create', id, m);
      return getMatch(id);
    });
  }

  function updateMatch(id, b, actor) {
    const cur = q('SELECT * FROM matches WHERE id = ?').get(Number(id)) || fail(404, 'jogo não encontrado');
    const { created_at, score_furia, score_opp, stream_url, ...m } = matchFields(b, cur); // stream_url (6F-2) tem rota própria
    q(`UPDATE matches SET modality_id=:modality_id, championship=:championship, stage=:stage, opponent=:opponent, best_of=:best_of,
      start_utc=:start_utc, status=:status, tentative=:tentative, result=:result WHERE id=:id`).run({ ...m, id: cur.id });
    audit(actor, 'match.update', cur.id, b);
    return getMatch(cur.id);
  }

  function deleteMatch(id, actor) {
    const r = q('DELETE FROM matches WHERE id = ?').run(Number(id));
    if (!r.changes) fail(404, 'jogo não encontrado');
    audit(actor, 'match.delete', id);
  }

  // ---------- locais ----------
  function uniqueSlug(base) {
    let slug = base, i = 2;
    while (q('SELECT 1 FROM venues WHERE slug = ?').get(slug)) slug = `${base}-${i++}`;
    return slug;
  }

  function createVenue(b, { photo = null, isDemo = false, status = 'pendente', actor = 'public' } = {}) {
    const name = str(b.name, 120), address = str(b.address, 200);
    if (name.length < 2) fail(400, 'nome do local é obrigatório');
    if (!VENUE_TYPES.includes(b.type)) fail(400, 'tipo de local inválido (residência não é aceita)');
    if (b.not_residence !== true) fail(400, 'confirme que o local é estabelecimento ou espaço de evento, não residência');
    if (address.length < 5) fail(400, 'endereço é obrigatório');
    const country = (str(b.country, 2) || 'BR').toUpperCase();
    let city = str(b.city, 80), uf = str(b.uf, 2).toUpperCase(), ibge = null;
    if (country === 'BR') {
      const c = findCity(city, uf) || fail(400, 'cidade/UF não encontrada');
      ({ nome: city, uf, ibge } = c);
    } else if (!city) fail(400, 'cidade é obrigatória');
    const lat = Number(b.lat), lng = Number(b.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) fail(400, 'posição no mapa inválida');
    const capacity = b.capacity == null || b.capacity === '' ? null : Math.max(0, Math.min(100000, parseInt(b.capacity, 10) || 0));
    const h = b.host || {};
    const hostName = str(h.name, 80), hostPhone = normalizePhone(h.whatsapp);
    if (hostName.length < 2) fail(400, 'nome do responsável é obrigatório');
    if (!hostPhone) fail(400, 'WhatsApp do responsável inválido');
    if (h.consent_data !== true) fail(400, 'é preciso aceitar o uso dos dados');
    const email = str(h.email, 120) || null;
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, 'e-mail inválido');
    const fronts = b.fronts === undefined ? 'esports' : frontsOrFail(b.fronts);
    // Lote 6C-2: parceiro declarado no cadastro (opcional). Fica pendente; só o admin abre a parceria.
    const decl = parceiros.declOrFail(b.partner);
    const t = nowIso();
    return tx(() => {
      const slug = uniqueSlug(slugify(`${name} ${city}`));
      const { lastInsertRowid: id } = q(`INSERT INTO venues (slug, name, nickname, type, address, city, uf, country, ibge, lat, lng, capacity, photo, notes, status, is_demo, not_residence_at, fronts)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(slug, name, str(b.nickname, 60) || null, b.type, address, city, uf, country, ibge, lat, lng, capacity, photo, str(b.notes, 500) || null, status, isDemo ? 1 : 0, t, fronts);
      q('INSERT INTO hosts (venue_id, name, whatsapp, email, consent_data_at, contact_public) VALUES (?, ?, ?, ?, ?, ?)').run(id, hostName, hostPhone, email, t, h.contact_public === true ? 1 : 0);
      if (decl) q("UPDATE venues SET partner_decl = ?, partner_decl_status = 'pendente', partner_decl_at = ? WHERE id = ?").run(JSON.stringify(decl), t, id);
      if (isDemo) q('UPDATE venues SET always_open = 1 WHERE id = ?').run(id); // exemplos seguem abertos, para a demonstração ter jogo
      if (status === 'aprovado') { addScreenings(id); grantVenueFounder(id); }
      audit(actor, 'venue.create', id, { slug, status, ...(decl ? { partner_decl: decl.name } : {}) });
      return { id: Number(id), slug, status };
    });
  }

  // Abre os jogos em aberto das frentes do local.
  const addScreenings = (venueId) =>
    q(`INSERT OR IGNORE INTO screenings (venue_id, match_id, host_confirmed) SELECT v.id, m.id, ${OPEN_FLAG} FROM venues v, matches m JOIN modalities mo ON mo.id = m.modality_id
      WHERE v.id = ? AND m.status IN ${OPEN_MATCH} AND ${inFront().replace('?', 'mo.front')}`).run(venueId);

  // Selo de fundador: os primeiros N locais aprovados (sem exemplos). Fica gravado.
  function grantVenueFounder(id) {
    const n = settingInt('founder_venues', 50);
    if (q('SELECT COUNT(*) AS n FROM venues WHERE founder = 1').get().n < n)
      q('UPDATE venues SET founder = 1 WHERE id = ? AND is_demo = 0 AND status = \'aprovado\'').run(id);
  }

  // Nunca expõe o link de convite: só o caminho /g/:slug, que redireciona. Nem o número do capitão: só host_contact.
  // Lote 4C: oferta do parceiro só aprovada e dentro da validade (data AAAA-MM-DD, inclusiva).
  // Lote 6A: parceria fechada até o admin abrir o local (partner_open); patrocinador só com o local aberto e nome preenchido.
  const partnerOf = (r) => (r.p_open && r.p_status === 'aprovado' && r.p_offer && (!r.p_until || r.p_until >= new Date(now()).toISOString().slice(0, 10))
    ? { offer: r.p_offer, until: r.p_until || null, site: r.p_site || null } : null);
  const pubVenue = ({ group_slug, group_type, p_open, p_status, p_offer, p_until, p_site, p_sponsor, ...r }) => ({ ...r, partner: partnerOf({ p_open, p_status, p_offer, p_until, p_site }),
    sponsor: p_open && p_sponsor ? p_sponsor : null, is_demo: !!r.is_demo, founder: !!r.founder, host_contact: !!r.host_contact, fronts: String(r.fronts).split(','),
    city_path: r.country === 'BR' ? cityPath(r.city, r.uf) : null, group_link: group_slug ? `/g/${group_slug}` : null, group_community: group_type === 'comunidade' });
  const PUBLIC_VENUE_COLS = `v.id, v.slug, v.name, v.type, v.city, v.uf, v.country, v.lat, v.lng, v.capacity, v.photo, v.badge, v.is_demo,
    v.fronts, v.founder, v.partner_open AS p_open, v.sponsor_name AS p_sponsor, v.partner_status AS p_status, v.partner_offer AS p_offer, v.partner_offer_until AS p_until, v.partner_site AS p_site, EXISTS (SELECT 1 FROM hosts h WHERE h.venue_id = v.id AND h.contact_public = 1) AS host_contact, ${groups.venueGroupSlug} AS group_slug, ${groups.venueGroupType} AS group_type`;

  // Lote 6D: Toca Online = confirmou (host_confirmed = 1) pelo menos um jogo em aberto da frente nos próximos `online_dias` dias
  // (settings, padrão 14). Jogo ao vivo, ou que começou dentro da janela do "próximo jogo", ainda conta. Devolve venue_id -> próximo jogo.
  function onlineNext(front) {
    front = frontOrNull(front);
    const t = now();
    const from = new Date(t - settingInt('match_window_hours', 6) * 3600e3).toISOString(), to = new Date(t + settingInt('online_dias', 14) * 86400e3).toISOString();
    const rows = q(`SELECT s.venue_id, m.id, m.opponent, m.stage, m.start_utc, m.status, m.tentative, mo.front, mo.name AS modality, COALESCE(mo.short_name, mo.name) AS modality_short
      FROM screenings s JOIN matches m ON m.id = s.match_id JOIN modalities mo ON mo.id = m.modality_id JOIN venues v ON v.id = s.venue_id
      WHERE s.host_confirmed = 1 AND v.status = 'aprovado' AND m.status IN ${OPEN_MATCH} AND (m.status = 'ao_vivo' OR m.start_utc >= ?) AND m.start_utc <= ?
        AND (? IS NULL OR mo.front = ?) AND (',' || v.fronts || ',') LIKE ('%,' || mo.front || ',%')
      ORDER BY (m.status = 'ao_vivo') DESC, m.start_utc, m.id`).all(from, to, front, front);
    const out = new Map();
    for (const { venue_id, ...m } of rows) if (!out.has(venue_id)) out.set(venue_id, { ...m, tentative: !!m.tentative });
    return out;
  }

  // Só locais aprovados aparecem publicamente. Com frente, só os que abrem nela (e só jogos dela).
  // Com jogo: TODO local aprovado da frente continua no mapa; `open` diz se ele confirmou que vai passar aquele jogo.
  function listPublicVenues(matchId, front) {
    front = frontOrNull(front);
    const fw = front ? `AND ${inFront()}` : '', fa = front ? [front] : [];
    // Com jogo, vale a frente do jogo: só entram locais que abrem nela. Jogo inexistente ou de outra frente = lista vazia.
    const mf = matchId ? q('SELECT mo.front FROM matches m JOIN modalities mo ON mo.id = m.modality_id WHERE m.id = ?').get(Number(matchId))?.front : null;
    if (matchId && (!mf || (front && mf !== front))) return [];
    const rows = matchId
      ? q(`SELECT ${PUBLIC_VENUE_COLS}, s.id AS screening_id, m.status AS match_status, (s.id IS NOT NULL) AS open,
          ${confirmedSql()} AS confirmed
          FROM venues v LEFT JOIN screenings s ON s.venue_id = v.id AND s.match_id = ? AND s.host_confirmed = 1
          LEFT JOIN matches m ON m.id = s.match_id
          WHERE v.status = 'aprovado' AND ${inFront()} ORDER BY open DESC, confirmed DESC, v.name`).all(Number(matchId), mf)
      : q(`SELECT ${PUBLIC_VENUE_COLS}, NULL AS screening_id, NULL AS match_status,
          (SELECT COUNT(*) FROM rsvps r JOIN screenings s ON s.id = r.screening_id JOIN matches m ON m.id = s.match_id JOIN modalities mo ON mo.id = m.modality_id
            WHERE s.venue_id = v.id AND r.status = 'vou' ${front ? 'AND mo.front = ?' : ''}) AS confirmed
          FROM venues v WHERE v.status = 'aprovado' ${fw} ORDER BY confirmed DESC, v.name`).all(...fa, ...fa);
    const lvl = game.levelMap(front), seated = torcidas.seatedMap(), on = onlineNext(front || mf);
    return rows.map(({ open, ...r }) => ({ ...pubVenue(r), live: r.match_status === 'ao_vivo', level: lvl(r.id), torcidas: seated(r.id), ...(matchId ? { open: !!open } : {}),
      online: on.has(r.id), next: on.get(r.id) || null }));
  }

  // Lote 6F-1: acompanhantes contam só como "+N" (de quem disse "Eu vou" ou fez check-in presencial no local).
  const COMPANIONS_N = `(SELECT COUNT(*) FROM companions k WHERE k.screening_id = s.id AND k.invited_fan_id IS NULL
    AND (EXISTS (SELECT 1 FROM rsvps r2 WHERE r2.fan_id = k.fan_id AND r2.screening_id = s.id AND r2.status = 'vou')
      OR EXISTS (SELECT 1 FROM checkins c2 WHERE c2.fan_id = k.fan_id AND c2.screening_id = s.id)))`;
  function getPublicVenue(slug, front) {
    front = frontOrNull(front);
    const v = q(`SELECT ${PUBLIC_VENUE_COLS}, v.address, v.notes FROM venues v WHERE v.slug = ? AND v.status = 'aprovado'`).get(String(slug));
    if (!v) return null;
    const screenings = q(`SELECT s.id AS screening_id, s.opens_at, ${MATCH_COLS},
        ${confirmedSql()} AS confirmed,
        (SELECT COUNT(*) FROM rsvps r WHERE r.screening_id = s.id AND r.status = 'talvez') AS maybe,
        ${COMPANIONS_N} AS companions, ${COMPANIONS_N.replace('WHERE', 'WHERE k.present = 1 AND')} AS companions_present
      FROM screenings s JOIN matches m ON m.id = s.match_id JOIN modalities mo ON mo.id = m.modality_id
      WHERE s.venue_id = ? AND s.host_confirmed = 1 AND m.status != 'cancelado' AND (? IS NULL OR mo.front = ?)
        AND ${inFront().replace('?', 'mo.front').replace('v.fronts', '(SELECT fronts FROM venues WHERE id = s.venue_id)')}
      ORDER BY m.start_utc`).all(v.id, front, front);
    // Jogos em aberto da frente que o local ainda não confirmou: a página avisa, sem botão de presença.
    const unconfirmed = q(`SELECT ${MATCH_COLS} FROM matches m JOIN modalities mo ON mo.id = m.modality_id
      WHERE m.status IN ${OPEN_MATCH} AND (? IS NULL OR mo.front = ?) AND (',' || ? || ',') LIKE ('%,' || mo.front || ',%')
        AND NOT EXISTS (SELECT 1 FROM screenings s WHERE s.venue_id = ? AND s.match_id = m.id AND s.host_confirmed = 1)
      ORDER BY m.start_utc`).all(front, front, v.fronts, v.id);
    const hosts = q('SELECT name FROM hosts WHERE venue_id = ? ORDER BY id').all(v.id).map((h) => firstName(h.name));
    const lvFront = front || String(v.fronts).split(',')[0];
    const nx = onlineNext(front).get(v.id) || null;
    return { ...pubVenue(v), screenings, unconfirmed, hosts, torcidas: torcidas.seatedAt(v.id), level: { front: lvFront, ...game.venueLevel(v.id, lvFront) }, awards: game.venueAwards(v.id),
      online: !!nx, next: nx };
  }

  // Contadores agregados (confirmados "vou") por local, cidade e UF para um jogo (e/ou frente).
  function stats(matchId, front) {
    front = frontOrNull(front);
    let where = matchId ? 'AND s.match_id = ?' : '';
    const args = matchId ? [Number(matchId)] : [];
    if (front) { where += ` AND ${inFront()} AND s.match_id IN (SELECT m.id FROM matches m JOIN modalities mo ON mo.id = m.modality_id WHERE mo.front = ?)`; args.push(front, front); }
    const base = `FROM rsvps r JOIN screenings s ON s.id = r.screening_id JOIN venues v ON v.id = s.venue_id
      WHERE r.status = 'vou' AND v.status = 'aprovado' ${where}`;
    return {
      match_id: matchId ? Number(matchId) : null,
      total: q(`SELECT COUNT(*) AS n ${base}`).get(...args).n,
      venues: q(`SELECT COUNT(DISTINCT v.id) AS n FROM venues v ${matchId ? 'JOIN screenings s ON s.venue_id = v.id' : ''} WHERE v.status = 'aprovado' ${matchId ? 'AND s.match_id = ? AND s.host_confirmed = 1' : ''} ${front ? `AND ${inFront()}` : ''}`)
        .get(...(matchId ? [Number(matchId)] : []), ...(front ? [front] : [])).n,
      by_venue: q(`SELECT v.slug, v.name, v.city, v.uf, COUNT(*) AS n ${base} GROUP BY v.id ORDER BY n DESC, v.name LIMIT 50`).all(...args),
      by_city: q(`SELECT v.city, v.uf, COUNT(*) AS n ${base} GROUP BY v.city, v.uf ORDER BY n DESC, v.city LIMIT 50`).all(...args),
      by_uf: q(`SELECT v.uf, COUNT(*) AS n ${base} GROUP BY v.uf ORDER BY n DESC, v.uf`).all(...args),
    };
  }

  // ---------- torcedores e presença ----------
  // Lote 6F-1: o token pode ser o do cadastro ou o de outro aparelho em que a pessoa entrou (fan_devices).
  const fanByToken = (token) => (token ? q(`SELECT * FROM fans WHERE token_hash = ?1
    OR id = (SELECT fan_id FROM fan_devices WHERE token_hash = ?1)`).get(hashToken(token)) : null);

  // Cidade do local (venueId): usada quando o cadastro leve não traz cidade/UF. Local fora do Brasil ou sem município válido: nula.
  const venueCity = (venueId) => {
    const v = venueId ? q('SELECT city, uf, country FROM venues WHERE id = ?').get(venueId) : null;
    return v && v.country === 'BR' ? findCity(v.city, v.uf) : null;
  };

  // Lote 6E: nick opcional (2 a 24), sem telefone, e-mail ou link; FURIA em maiúsculas. Vazio = null.
  function cleanNick(v) {
    const n = str(v, 60).replace(/\s+/g, ' ');
    if (!n) return null;
    if (n.length < 2 || n.length > 24) fail(400, 'o nick precisa ter de 2 a 24 caracteres');
    if (maskContacts(n).masked || /https?:|www\.|\.com\b|@/i.test(n)) fail(400, 'o nick não pode ter telefone, e-mail ou link');
    return furiaCaps(n);
  }

  // optionalCity (Lote 5B, fórum): sem local e sem cidade, o cadastro fica com a cidade vazia.
  function registerFan(f, venueId = null, optionalCity = false) {
    const name = str(f.name, 80), phone = normalizePhone(f.whatsapp);
    if (name.length < 2) fail(400, 'nome é obrigatório');
    if (!phone) fail(400, 'WhatsApp inválido');
    // Lote 5A (entrada leve): sem cidade e UF no cadastro, assume a cidade do local em que a pessoa está confirmando.
    let c = null, assumed = 0;
    // Lote 6C: fora do Brasil, só o país (sem cidade nem ponto no mapa).
    const country = str(f.country, 2).toUpperCase();
    if (country && country !== 'BR') {
      if (!/^[A-Z]{2}$/.test(country)) fail(400, 'país inválido');
    } else if (str(f.city, 80) || str(f.uf, 2)) {
      const uf = str(f.uf, 2).toUpperCase();
      if (!UFS.includes(uf)) fail(400, 'UF inválida');
      c = findCity(f.city, uf) || fail(400, 'cidade não encontrada');
    } else if (venueId) {
      c = venueCity(venueId);
      assumed = c ? 1 : 0;
    } else if (!optionalCity) fail(400, 'cidade é obrigatória');
    if (f.consent_data !== true) fail(400, 'é preciso aceitar o uso dos dados');
    if (q('SELECT 1 FROM fans WHERE whatsapp = ?').get(phone)) fail(409, FAN_EXISTS);
    // Lote 6E: e-mail obrigatório em cadastro novo; nick opcional.
    const email = cleanEmail(f.email) || fail(400, 'e-mail é obrigatório');
    const nick = cleanNick(f.nick);
    // Lote 6F-3: "Crie uma senha" no cadastro completo (a tela exige; a API aceita sem, como os clientes antigos). Se vier, 4+ caracteres.
    const pass = f.password === undefined || f.password === null || f.password === '' ? null : passwordHash(f.password);
    const inviter = f.invite ? q('SELECT id FROM fans WHERE invite_code = ?').get(str(f.invite, 12).toUpperCase()) : null;
    const t = nowIso(), token = randomToken();
    let code;
    do code = inviteCode(); while (q('SELECT 1 FROM fans WHERE invite_code = ?').get(code));
    const founder = q('SELECT COUNT(*) AS n FROM fans WHERE founder = 1').get().n < settingInt('founder_fans', 500) ? 1 : 0;
    const { lastInsertRowid: id } = q(`INSERT INTO fans (name, whatsapp, city, uf, ibge, city_assumed, invite_code, invited_by, token_hash, consent_data_at, consent_whatsapp_at, consent_map_at, founder, country)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(name, phone, c?.nome ?? null, c?.uf ?? null, c?.ibge ?? null, assumed, code, inviter?.id ?? null, hashToken(token), t, f.consent_whatsapp === true ? t : null, f.consent_map === true && c ? t : null, founder,
        country && country !== 'BR' ? country : null);
    // Lote 6F-1: código de acesso (8 caracteres, só o hash) para entrar em outro aparelho; mostrado uma vez na resposta.
    const accessCode = newAccessCode();
    q('UPDATE fans SET email = ?, nick = ?, consent_version = 2, access_code_hash = ?, password_hash = ? WHERE id = ?').run(email, nick, codeHash(accessCode), pass, id);
    if (c) {
      const pin = fuzzPoint(c.lat, c.lng);
      q('INSERT INTO fan_pins (fan_id, lat, lng, visible) VALUES (?, ?, ?, ?)').run(id, pin.lat, pin.lng, f.consent_map === true ? 1 : 0);
    }
    return { fan: q('SELECT * FROM fans WHERE id = ?').get(id), token, accessCode };
  }
  // Lote 6F-1: entrada rápida (no "Eu vou" e no check-in presencial): nome, nick e idade. Sem WhatsApp nem e-mail; não pontua até completar.
  function registerGuest(g) {
    const name = str(g.name, 80);
    if (name.length < 2) fail(400, 'nome é obrigatório');
    const nick = cleanNick(g.nick);
    if (g.consent_data !== true) fail(400, 'é preciso aceitar o uso dos dados');
    const t = nowIso(), token = randomToken();
    let code;
    do code = inviteCode(); while (q('SELECT 1 FROM fans WHERE invite_code = ?').get(code));
    const inviter = g.invite ? q('SELECT id FROM fans WHERE invite_code = ?').get(str(g.invite, 12).toUpperCase()) : null;
    const { lastInsertRowid: id } = q(`INSERT INTO fans (name, whatsapp, invite_code, invited_by, token_hash, consent_data_at, nick, guest, consent_version)
      VALUES (?, NULL, ?, ?, ?, ?, ?, 1, 2)`).run(name, code, inviter?.id ?? null, hashToken(token), t, nick);
    audit('public', 'fan.guest', id);
    return { fan: q('SELECT * FROM fans WHERE id = ?').get(id), token };
  }
  const fanOut = (fan, accessCode) => ({ first_name: firstName(fan.name), nick: fan.nick || null, invite_code: fan.invite_code, guest: !!fan.guest, ...(accessCode ? { access_code: accessCode } : {}) });

  // Lote 6C: cadastro no "Eu" sem confirmar presença. Cidade + UF (ou país, fora do Brasil), idade (13+), jogos e consentimentos.
  function createFan(b) {
    const f = b || {};
    const country = str(f.country, 2).toUpperCase();
    if ((!country || country === 'BR') && (!str(f.city, 80) || !str(f.uf, 2))) fail(400, 'cidade e UF são obrigatórias (ou o país, se você mora fora do Brasil)');
    if (!AGE_DECL.includes(f.age_decl)) fail(400, 'Responda a pergunta da idade.');
    const games = gamesOrFail(f.games);
    return tx(() => {
      const { fan, token, accessCode } = registerFan({ ...f, invite: f.invite });
      q('UPDATE fans SET age_decl = ?, age_decl_at = ?, games = ? WHERE id = ?').run(f.age_decl, nowIso(), games.length ? JSON.stringify(games) : null, fan.id);
      audit('public', 'fan.create', fan.id, { games: games.length, country: country || 'BR' });
      return { ok: true, fan_token: token, fan: { first_name: firstName(fan.name), invite_code: fan.invite_code, age_decl: f.age_decl, access_code: accessCode } };
    });
  }
  // "Editar meus dados": nome, cidade/UF ou país, jogos, contato por WhatsApp e ponto no mapa. Só o que veio no corpo muda.
  function updateMe(token, b) {
    const fan = fanByToken(token) || fail(404, 'cadastro não encontrado');
    const t = nowIso();
    tx(() => {
      if (b.name !== undefined) {
        const name = str(b.name, 80);
        if (name.length < 2) fail(400, 'nome é obrigatório');
        q('UPDATE fans SET name = ? WHERE id = ?').run(name, fan.id);
      }
      // E-mail não volta para a tela (como o telefone): vazio = mantém o atual.
      if (str(b.email)) q('UPDATE fans SET email = ? WHERE id = ?').run(cleanEmail(b.email), fan.id);
      if (b.nick !== undefined) q('UPDATE fans SET nick = ? WHERE id = ?').run(cleanNick(b.nick), fan.id);
      const country = b.country === undefined ? undefined : str(b.country, 2).toUpperCase();
      if (country && country !== 'BR') {
        if (!/^[A-Z]{2}$/.test(country)) fail(400, 'país inválido');
        q('UPDATE fans SET country = ?, city = NULL, uf = NULL, ibge = NULL, city_assumed = 0 WHERE id = ?').run(country, fan.id);
        q('DELETE FROM fan_pins WHERE fan_id = ?').run(fan.id);
      } else if (b.city !== undefined || b.uf !== undefined) {
        setFanCity(token, b);
        q('UPDATE fans SET country = NULL WHERE id = ?').run(fan.id);
      }
      if (b.games !== undefined) { const g = gamesOrFail(b.games); q('UPDATE fans SET games = ? WHERE id = ?').run(g.length ? JSON.stringify(g) : null, fan.id); }
      if (b.consent_whatsapp !== undefined) q('UPDATE fans SET consent_whatsapp_at = ? WHERE id = ?').run(b.consent_whatsapp === true ? t : null, fan.id);
      if (b.consent_map !== undefined) {
        const has = q('SELECT 1 FROM fan_pins WHERE fan_id = ?').get(fan.id);
        if (b.consent_map === true && !has) fail(409, 'informe a cidade onde você mora para aparecer no mapa');
        if (has) setPinVisible(token, b.consent_map === true);
      }
    });
    audit('fan', 'fan.update_self', fan.id, { fields: Object.keys(b || {}).filter((k) => !['name', 'email', 'nick'].includes(k)) });
    return me(token);
  }
  const gamesOf = (raw) => { try { return JSON.parse(raw || '[]') || []; } catch { return []; } };
  // "Perto de você" (/eu): só agregados e listas públicas. Torcedores da cidade: SÓ a contagem (nunca nome, foto ou contato).
  function nearMe(fan, front) {
    if (!fan.uf && !fan.country) return null;
    const now0 = new Date(now() - 3 * 3600e3).toISOString(), onlineUntil = new Date(now() + settingInt('online_dias', 14) * 86400e3).toISOString();
    const parties = fan.uf ? q(`SELECT v.slug, v.name, v.city, v.uf, m.id AS match_id, mo.name AS modality, COALESCE(mo.short_name, mo.name) AS modality_short, m.stage, m.opponent, m.start_utc, m.tentative, m.status,
        (v.city = ? COLLATE NOCASE) AS same_city
      FROM screenings s JOIN venues v ON v.id = s.venue_id JOIN matches m ON m.id = s.match_id JOIN modalities mo ON mo.id = m.modality_id
      WHERE v.status = 'aprovado' AND s.host_confirmed = 1 AND m.status IN ${OPEN_MATCH} AND m.start_utc >= ? AND v.uf = ? AND (? IS NULL OR mo.front = ?)
      ORDER BY same_city DESC, m.start_utc, v.name LIMIT 12`).all(fan.city || '', now0, fan.uf, front, front)
      .map(({ same_city, ...x }) => ({ ...x, same_city: !!same_city, online: x.status === 'ao_vivo' || x.start_utc <= onlineUntil }))
      .sort((a, b) => b.online - a.online) : []; // Lote 6D: Online primeiro (sort estável: mantém cidade e data)
    const torcidasNear = torcidas.listPublic({ front, uf: fan.uf || undefined }).filter((c) => (fan.uf ? true : c.country === fan.country)).slice(0, 8);
    const groupsNear = fan.uf ? groups.listPublic({ front, uf: fan.uf }).slice(0, 8) : [];
    const fansInCity = fan.ibge ? q('SELECT COUNT(*) AS n FROM fans WHERE ibge = ?').get(fan.ibge).n : 0;
    return { city: fan.city, uf: fan.uf, country: fan.country, parties, torcidas: torcidasNear, groups: groupsNear, fans_in_city: fansInCity,
      events: eventos.publicList({ uf: fan.uf || undefined, country: fan.uf ? undefined : fan.country, front }).slice(0, 8) };
  }

  // /eu "Complete seu perfil": cidade onde mora. Move o ponto aproximado para a cidade nova (a visibilidade não muda).
  function setFanCity(token, b) {
    const fan = fanByToken(token) || fail(404, 'cadastro não encontrado');
    const uf = str(b.uf, 2).toUpperCase();
    if (!UFS.includes(uf)) fail(400, 'UF inválida');
    const c = findCity(b.city, uf) || fail(400, 'cidade não encontrada');
    const pin = fuzzPoint(c.lat, c.lng);
    tx(() => {
      q('UPDATE fans SET city = ?, uf = ?, ibge = ?, city_assumed = 0 WHERE id = ?').run(c.nome, c.uf, c.ibge, fan.id);
      q(`INSERT INTO fan_pins (fan_id, lat, lng, visible) VALUES (?, ?, ?, 0)
        ON CONFLICT (fan_id) DO UPDATE SET lat = excluded.lat, lng = excluded.lng`).run(fan.id, pin.lat, pin.lng);
    });
    return { city: c.nome, uf: c.uf };
  }

  // Uma confirmação por torcedor por jogo; trocar de local atualiza a mesma linha.
  function rsvp(b) {
    const status = b.status || 'vou';
    if (!RSVP_STATUS.includes(status)) fail(400, 'status inválido');
    const s = q(`SELECT s.id, s.match_id, s.venue_id, v.type, m.status AS match_status FROM screenings s JOIN venues v ON v.id = s.venue_id JOIN matches m ON m.id = s.match_id
      WHERE v.slug = ? AND s.match_id = ? AND v.status = 'aprovado' AND s.host_confirmed = 1`).get(str(b.venue, 80), Number(b.match_id));
    if (!s) fail(404, 'este local ainda não confirmou que vai passar este jogo');
    if (!['agendado', 'ao_vivo'].includes(s.match_status)) fail(409, 'jogo encerrado ou cancelado');
    const age = b.age_decl ?? null;
    if (age != null && !AGE_DECL.includes(age)) fail(400, 'declaração de idade inválida');
    const known = fanByToken(b.fan_token);
    // Aparelho já cadastrado: vale a declaração de idade que a pessoa já fez (Lote 5A). Continua obrigatória.
    if (status !== 'desisti' && !AGE_DECL.includes(age ?? known?.age_decl)) fail(400, 'Responda a pergunta da idade.');
    return tx(() => {
      let fan = known, token = null, accessCode = null;
      if (b.fan_token && !fan) fail(401, 'cadastro não encontrado neste aparelho');
      if (!fan && b.guest && !b.fan) ({ fan, token } = registerGuest(b.guest));
      else if (!fan) ({ fan, token, accessCode } = registerFan(b.fan || {}, s.venue_id));
      if (age) q('UPDATE fans SET age_decl = ?, age_decl_at = ? WHERE id = ?').run(age, nowIso(), fan.id);
      // Lote 6F-1: trocar de local no mesmo jogo leva os acompanhantes junto.
      q('UPDATE companions SET screening_id = ? WHERE fan_id = ? AND screening_id IN (SELECT id FROM screenings WHERE match_id = ?)').run(s.id, fan.id, s.match_id);
      // Lote 6E: a confirmação mostra o texto novo (o anfitrião vê o contato de quem confirma): consent_version = 2 na confirmação.
      q(`INSERT INTO rsvps (fan_id, screening_id, match_id, status, age_decl, consent_version) VALUES (?, ?, ?, ?, ?, 2)
        ON CONFLICT (fan_id, match_id) DO UPDATE SET screening_id = excluded.screening_id, status = excluded.status, consent_version = 2,
          age_decl = COALESCE(excluded.age_decl, rsvps.age_decl), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`)
        .run(fan.id, s.id, s.match_id, status, age);
      const ref = `rsvp:${s.match_id}`;
      const active = q("SELECT id FROM points_ledger WHERE fan_id = ? AND reason = 'rsvp' AND ref = ? AND voided_at IS NULL").get(fan.id, ref);
      // Lote 6F-1: entrada rápida (guest) não pontua; ao completar o cadastro, contas.creditActivity credita o que ficou para trás.
      if (fan.guest) { /* sem pontos */ }
      else if (status === 'vou' && active) q('UPDATE points_ledger SET venue_id = ? WHERE id = ?').run(s.venue_id, active.id);
      else if (status === 'vou') addPoints({ fanId: fan.id, reason: 'rsvp', ref, matchId: s.match_id, venueId: s.venue_id });
      else if (active) q("UPDATE points_ledger SET voided_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(active.id);
      if (!fan.guest) game.syncFan(fan.id, s.match_id);
      if (status === 'vou') contas.claimCompanion(fan, s.match_id, b.companion);
      if (status !== 'desisti' && Array.isArray(b.companions)) contas.setCompanions(fan, s, b.companions);
      const confirmed = q(`SELECT ${confirmedSql('?1')} AS n`).get(s.id).n;
      return { ok: true, status, confirmed, fan_token: token, fan: fanOut(fan, accessCode) };
    });
  }

  function deleteFan(token) {
    const fan = fanByToken(token) || fail(404, 'cadastro não encontrado');
    tx(() => {
      forum.onFanDelete(fan.id);
      q('DELETE FROM fans WHERE id = ?').run(fan.id);
    });
    audit('fan', 'fan.delete_self', fan.id);
  }

  // Área do torcedor (/eu): só dados da própria pessoa, sem telefone.
  function me(token, front = null) {
    const fan = fanByToken(token) || fail(404, 'cadastro não encontrado');
    const matchLabel = "m.stage, m.opponent, m.start_utc, m.tentative";
    return {
      first_name: firstName(fan.name), nick: fan.nick || null, public_name: pubFanName(fan.name, fan.nick), has_email: !!fan.email,
      guest: !!fan.guest, has_access_code: !!fan.access_code_hash, has_password: !!fan.password_hash,
      city: fan.city, uf: fan.uf, ibge: fan.ibge, city_assumed: !!fan.city_assumed, invite_code: fan.invite_code, age_decl: fan.age_decl,
      country: fan.country || 'BR', games: gamesOf(fan.games), consent_whatsapp: !!fan.consent_whatsapp_at, perto: nearMe(fan, frontOrNull(front)),
      founder: !!fan.founder, show_in_rankings: !!fan.show_in_rankings,
      points: q('SELECT COALESCE(SUM(value), 0) AS n FROM points_ledger WHERE fan_id = ? AND voided_at IS NULL').get(fan.id).n,
      pin_visible: !!q('SELECT visible FROM fan_pins WHERE fan_id = ?').get(fan.id)?.visible,
      friends: q('SELECT COUNT(*) AS n FROM fans WHERE invited_by = ?').get(fan.id).n,
      friends_checked_in: q("SELECT COUNT(*) AS n FROM points_ledger WHERE fan_id = ? AND reason = 'invite_checkin' AND voided_at IS NULL").get(fan.id).n,
      rsvps: q(`SELECT r.match_id, r.status, v.slug, v.name AS venue, ${matchLabel} FROM rsvps r JOIN screenings s ON s.id = r.screening_id
        JOIN venues v ON v.id = s.venue_id JOIN matches m ON m.id = r.match_id WHERE r.fan_id = ? ORDER BY m.start_utc`).all(fan.id),
      checkins: q(`SELECT c.match_id, c.at, v.slug, v.name AS venue, ${matchLabel} FROM checkins c JOIN screenings s ON s.id = c.screening_id
        JOIN venues v ON v.id = s.venue_id JOIN matches m ON m.id = c.match_id WHERE c.fan_id = ? ORDER BY m.start_utc`).all(fan.id),
      ledger: q('SELECT reason, value, voided_at IS NOT NULL AS voided, created_at FROM points_ledger WHERE fan_id = ? ORDER BY id DESC LIMIT 50').all(fan.id),
      ...game.meExtra(fan, frontOrNull(front)),
      torcidas: torcidas.mine(fan.id),
    };
  }

  function setPinVisible(token, visible) {
    const fan = fanByToken(token) || fail(404, 'cadastro não encontrado');
    if (!q('SELECT 1 FROM fan_pins WHERE fan_id = ?').get(fan.id)) fail(409, 'informe a cidade onde você mora para aparecer no mapa');
    q('UPDATE fan_pins SET visible = ? WHERE fan_id = ?').run(visible ? 1 : 0, fan.id);
    q('UPDATE fans SET consent_map_at = ? WHERE id = ?').run(visible ? new Date(now()).toISOString() : null, fan.id);
    return { pin_visible: !!visible };
  }

  function setRankingVisible(token, visible) {
    const fan = fanByToken(token) || fail(404, 'cadastro não encontrado');
    q('UPDATE fans SET show_in_rankings = ? WHERE id = ?').run(visible ? 1 : 0, fan.id);
    return { show_in_rankings: !!visible };
  }

  // Pinos públicos: só visible = 1, só coordenadas (já deslocadas), sem identificador.
  const publicPins = () => q('SELECT round(lat, 4) AS lat, round(lng, 4) AS lng FROM fan_pins WHERE visible = 1 LIMIT 50000').all();

  // ---------- pontos ----------
  const pointValue = (reason) => q('SELECT value FROM points_config WHERE reason = ?').get(reason)?.value ?? 0;
  function addPoints({ fanId = null, hostId = null, reason, ref, matchId = null, venueId = null, value }) {
    q('INSERT INTO points_ledger (fan_id, host_id, reason, ref, value, match_id, venue_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(fanId, hostId, reason, ref, value ?? pointValue(reason), matchId, venueId);
  }
  const getSetting = (k) => q('SELECT value FROM settings WHERE key = ?').get(k)?.value;
  const settingInt = (k, def) => Number(getSetting(k) ?? def);
  // Ajustes numéricos editados pelo admin junto com os pontos.
  const INT_SETTINGS = { ranking_min_checkins: 5, founder_fans: 500, founder_venues: 50, group_report_threshold: 5, level_bronze: 10, level_silver: 50, level_gold: 150, group_review_days: 60, sendflow_sync_stale_hours: 3, online_dias: 14 };
  const pointsConfig = () => ({
    points: Object.fromEntries(q('SELECT reason, value FROM points_config ORDER BY reason').all().map((r) => [r.reason, r.value])),
    ...Object.fromEntries(Object.entries(INT_SETTINGS).map(([k, d]) => [k, settingInt(k, d)])),
  });
  function setPointsConfig(b, actor) {
    tx(() => {
      for (const [k, v] of Object.entries(b.points || {})) {
        const n = Number(v);
        if (!Number.isInteger(n) || n < 0 || n > 1000) fail(400, 'valor de pontos inválido');
        if (!q('UPDATE points_config SET value = ? WHERE reason = ?').run(n, k).changes) fail(400, 'motivo desconhecido');
      }
      for (const k of Object.keys(INT_SETTINGS)) {
        if (b[k] === undefined) continue;
        const n = Number(b[k]);
        if (!Number.isInteger(n) || n < (k === 'group_report_threshold' || k === 'group_review_days' || k === 'sendflow_sync_stale_hours' || k === 'online_dias' || k.startsWith('level_') ? 1 : 0) || n > 100000) fail(400, `${k} inválido`);
        q('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(k, String(n));
      }
      const lv = ['level_bronze', 'level_silver', 'level_gold'].map((k) => settingInt(k, INT_SETTINGS[k]));
      if (!(lv[0] < lv[1] && lv[1] < lv[2])) fail(400, 'os níveis precisam crescer: bronze < prata < ouro');
      audit(actor, 'points.config', null, b);
    });
    return pointsConfig();
  }
  const listLedger = (limit = 200) => q(`SELECT l.id, l.reason, l.ref, l.value, l.voided_at, l.created_at, l.match_id, v.name AS venue,
      f.name AS fan_name, h.name AS host_name
    FROM points_ledger l LEFT JOIN fans f ON f.id = l.fan_id LEFT JOIN hosts h ON h.id = l.host_id LEFT JOIN venues v ON v.id = l.venue_id
    ORDER BY l.id DESC LIMIT ?`).all(Math.min(2000, Number(limit) || 200));
  function voidLedger(id, reason, actor) {
    const l = q('SELECT * FROM points_ledger WHERE id = ?').get(Number(id)) || fail(404, 'lançamento não encontrado');
    if (l.voided_at) fail(409, 'lançamento já anulado');
    tx(() => {
      q('UPDATE points_ledger SET voided_at = ? WHERE id = ?').run(new Date(now()).toISOString(), l.id);
      game.onVoid(l);
    });
    audit(actor, 'ledger.void', l.id, { reason: str(reason, 200), fan_id: l.fan_id, host_id: l.host_id, motivo: l.reason, value: l.value });
  }
  const exportPoints = () => q(`SELECT f.id AS fan_id, f.name, f.whatsapp, f.city, f.uf, SUM(l.value) AS points,
      SUM(l.reason = 'checkin') AS checkins, SUM(l.reason = 'rsvp') AS confirmations, SUM(l.reason = 'invite_checkin') AS friends_checkins
    FROM points_ledger l JOIN fans f ON f.id = l.fan_id WHERE l.voided_at IS NULL GROUP BY f.id ORDER BY points DESC`).all();

  // ---------- check-in ----------
  const HOST_MIN_CHECKINS = 5;
  const checkinTarget = (screeningId) => q(`SELECT s.id, s.venue_id, s.match_id, s.host_confirmed, m.start_utc, m.status AS match_status, v.status AS venue_status
    FROM screenings s JOIN matches m ON m.id = s.match_id JOIN venues v ON v.id = s.venue_id WHERE s.id = ?`).get(Number(screeningId));

  // Vale de 1 h antes a 3 h depois do início do jogo.
  function assertCheckinOpen(s) {
    if (!s || s.venue_status !== 'aprovado' || !s.host_confirmed) fail(404, 'este local não está exibindo este jogo');
    if (s.match_status === 'cancelado') fail(409, 'jogo cancelado');
    const start = Date.parse(s.start_utc), t = now();
    if (t < start - 3600e3) fail(409, 'o check-in abre 1 h antes do jogo');
    if (t > start + 3 * 3600e3) fail(409, 'o check-in fechou (3 h depois do início)');
  }

  function checkin({ screeningId, fan_token, fan: fanData, guest, age_decl, companion, method = 'qr' }) {
    const s = checkinTarget(screeningId);
    assertCheckinOpen(s);
    return tx(() => {
      let fan = fanByToken(fan_token), token = null, accessCode = null;
      if (fan_token && !fan) fail(401, 'cadastro não encontrado neste aparelho');
      if (!fan && guest && !fanData) ({ fan, token } = registerGuest(guest));
      else if (!fan) ({ fan, token, accessCode } = registerFan(fanData || {}, s.venue_id));
      if (age_decl != null && !AGE_DECL.includes(age_decl)) fail(400, 'declaração de idade inválida');
      if (!AGE_DECL.includes(age_decl ?? fan.age_decl)) fail(400, 'Responda a pergunta da idade.');
      if (age_decl) q('UPDATE fans SET age_decl = ?, age_decl_at = ? WHERE id = ?').run(age_decl, new Date(now()).toISOString(), fan.id);
      if (q('SELECT 1 FROM checkins WHERE fan_id = ? AND match_id = ?').get(fan.id, s.match_id)) fail(409, 'você já fez check-in neste jogo');
      const { lastInsertRowid: cid } = q('INSERT INTO checkins (fan_id, screening_id, match_id, at, method) VALUES (?, ?, ?, ?, ?)')
        .run(fan.id, s.id, s.match_id, new Date(now()).toISOString(), method);
      // Lote 6F-1: guest vale presença (e sorteio), mas não pontua até completar o cadastro.
      if (!fan.guest) creditCheckin(fan, { id: Number(cid), match_id: s.match_id, venue_id: s.venue_id });
      // Acompanhantes ficam no mesmo local do check-in.
      q('UPDATE companions SET screening_id = ? WHERE fan_id = ? AND screening_id IN (SELECT id FROM screenings WHERE match_id = ?)').run(s.id, fan.id, s.match_id);
      contas.claimCompanion(fan, s.match_id, companion);
      const n = q('SELECT COUNT(*) AS n FROM checkins WHERE screening_id = ?').get(s.id).n;
      if (n >= HOST_MIN_CHECKINS && !q("SELECT 1 FROM points_ledger WHERE reason = 'host_screening' AND ref = ?").get(`screening:${s.id}`)) {
        const h = q('SELECT id FROM hosts WHERE venue_id = ? ORDER BY id LIMIT 1').get(s.venue_id);
        if (h) addPoints({ hostId: h.id, reason: 'host_screening', ref: `screening:${s.id}`, matchId: s.match_id, venueId: s.venue_id });
      }
      return { ok: true, fan_token: token, fan: fanOut(fan, accessCode), points: fan.guest ? 0 : pointValue('checkin'), checkins: n,
        at: q('SELECT at FROM checkins WHERE id = ?').get(cid).at };
    });
  }
  // Pontos do check-in (dele e de quem o convidou), card e missões. Usado no check-in e, para o guest, ao completar o cadastro.
  function creditCheckin(fan, c) {
    const ctx = { ref: `checkin:${c.id}`, matchId: c.match_id, venueId: c.venue_id };
    addPoints({ fanId: fan.id, reason: 'checkin', ...ctx });
    if (fan.invited_by) addPoints({ fanId: fan.invited_by, reason: 'invite_checkin', ...ctx });
    game.onCheckin({ fanId: fan.id, matchId: c.match_id, venueId: c.venue_id, checkinId: c.id });
  }

  // ---------- capitão (link mágico) ----------
  function createHostLink(venueId, actor) {
    const v = q('SELECT id, status FROM venues WHERE id = ?').get(Number(venueId)) || fail(404, 'local não encontrado');
    if (v.status !== 'aprovado') fail(409, 'só locais aprovados recebem link');
    const token = randomToken(32);
    tx(() => {
      q("UPDATE host_links SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE venue_id = ? AND revoked_at IS NULL").run(v.id);
      q('INSERT INTO host_links (venue_id, token_hash) VALUES (?, ?)').run(v.id, hashToken(token));
      audit(actor, 'host_link.create', v.id);
    });
    return token;
  }
  function revokeHostLinks(venueId, actor) {
    const r = q("UPDATE host_links SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE venue_id = ? AND revoked_at IS NULL").run(Number(venueId));
    audit(actor, 'host_link.revoke', venueId, { revoked: r.changes });
    return r.changes;
  }
  // Dois tipos de link: o antigo (responsável pelo LOCAL, host_links) e o do Capitão da {coletivo} (Lote 6A), que vale para a SEDE atual.
  // `actor` vai para o log. venueOnly: ações que são do dono do local (dados, contato, parceria), não do Capitão da torcida.
  function hostVenue(token, { venueOnly = false } = {}) {
    if (!token) fail(401, 'link necessário');
    const v = q(`SELECT v.* FROM host_links l JOIN venues v ON v.id = l.venue_id
      WHERE l.token_hash = ? AND l.revoked_at IS NULL AND v.status IN ('aprovado','pausado')`).get(hashToken(token));
    if (v) return { ...v, actor: `host:${v.id}` };
    const cap = torcidas.captainByToken(token) || fail(401, 'link inválido ou revogado');
    if (venueOnly) fail(403, 'Isso é com o responsável pelo local.');
    const seat = cap.collective.seat_venue_id && q("SELECT * FROM venues WHERE id = ? AND status IN ('aprovado','pausado')").get(cap.collective.seat_venue_id);
    if (!seat) fail(409, `Sua ${TERMOS.coletivo.toLowerCase()} ainda não tem ${TERMOS.toca_oficial}.`);
    return { ...seat, actor: `captain:${cap.captain.id}`, captain_id: cap.captain.id };
  }
  function hostView(token) {
    const v = hostVenue(token);
    const games = q(`SELECT ${MATCH_COLS}, s.id AS screening_id, COALESCE(s.host_confirmed, 0) AS open, s.opens_at,
        s.signal_type, s.signal_url, s.signal_password, s.signal_test,
        ${confirmedSql()} AS confirmed,
        (SELECT COUNT(*) FROM checkins c WHERE c.screening_id = s.id) AS checkins,
        ${COMPANIONS_N} AS companions, ${COMPANIONS_N.replace('WHERE', 'WHERE k.present = 1 AND')} AS companions_present
      FROM matches m JOIN modalities mo ON mo.id = m.modality_id LEFT JOIN screenings s ON s.match_id = m.id AND s.venue_id = ?
      WHERE m.status != 'cancelado' AND (',' || ? || ',') LIKE ('%,' || mo.front || ',%') ORDER BY m.start_utc`).all(v.id, v.fronts);
    const people = q(`SELECT f.name, c.id IS NOT NULL AS checked_in FROM fans f LEFT JOIN rsvps r ON r.fan_id = f.id AND r.screening_id = ?1
      LEFT JOIN checkins c ON c.fan_id = f.id AND c.screening_id = ?1
      WHERE r.status = 'vou' OR c.id IS NOT NULL ORDER BY f.name`);
    const { id, slug, name, nickname, type, address, city, uf, lat, lng, capacity, photo, notes, status, group_url, always_open } = v;
    const contact = !!q('SELECT contact_public FROM hosts WHERE venue_id = ? ORDER BY id LIMIT 1').get(v.id)?.contact_public;
    const nx = v.status === 'aprovado' ? onlineNext(null).get(v.id) || null : null;
    return {
      online: { on: !!nx, next: nx, days: settingInt('online_dias', 14) }, // Lote 6D: aviso "sua Toca está Offline" no painel
      levels: v.fronts.split(',').map((f) => ({ front: f, ...game.venueLevel(v.id, f) })),
      raffles: game.hostRaffles(v.id),
      venue: { id, slug, name, nickname, type, address, city, uf, lat, lng, capacity, photo, notes, status, group_url, fronts: v.fronts.split(','), contact_public: contact, always_open: !!always_open },
      games: games.map(({ signal_type, signal_url, signal_password, signal_test, ...g }) => ({ ...g, open: !!g.open,
        signal: signal_url ? { type: signal_type, url: signal_url, password: signal_password, test: signal_test } : null, attendees: g.screening_id ? people.all(g.screening_id).map((p) => ({ name: firstNameInitial(p.name), checked_in: !!p.checked_in })) : [] })),
    };
  }
  // ---------- Lote 6E: lista de presença da watch party ----------
  // Gerada na hora de rsvps + checkins. Do jogo confirmado até 30 dias depois. Telefone/e-mail só de quem aceitou o texto novo
  // (consent_version 2 no cadastro ou na confirmação desta watch party). Cada visualização/download vai para o log.
  const LIST_DAYS = 30;
  const STATUS_ORDER = { vou: 1, talvez: 2, desisti: 3 };
  function attendanceList(venueId, matchId, actor, format = 'view') {
    const s = q(`SELECT s.id AS screening_id, s.host_confirmed, v.always_open, v.name AS venue, v.slug, ${MATCH_COLS} FROM screenings s JOIN venues v ON v.id = s.venue_id
      JOIN matches m ON m.id = s.match_id JOIN modalities mo ON mo.id = m.modality_id WHERE s.venue_id = ? AND s.match_id = ?`).get(Number(venueId), Number(matchId))
      || fail(404, 'esta Toca não tem este jogo');
    if (!s.host_confirmed && !s.always_open) fail(409, 'a lista abre quando o jogo for confirmado na Toca');
    if (Date.parse(s.start_utc) + LIST_DAYS * 86400e3 < now()) fail(410, `a lista fica disponível até ${LIST_DAYS} dias depois do jogo`);
    const comps = q(`SELECT id, fan_id, name, nick, whatsapp, minor, present, present_at FROM companions WHERE screening_id = ? AND invited_fan_id IS NULL ORDER BY id`)
      .all(s.screening_id);
    const rows = q(`SELECT f.id, f.name, f.nick, f.whatsapp, f.email, f.guest, f.consent_version AS fcv, r.consent_version AS rcv, r.status, r.created_at AS confirmed_at,
        COALESCE(r.age_decl, f.age_decl) AS age_decl, c.at AS checkin_at,
        (SELECT co.name FROM collective_members cm JOIN collectives co ON co.id = cm.collective_id WHERE cm.fan_id = f.id AND cm.official = 1) AS community,
        NOT EXISTS (SELECT 1 FROM checkins c2 JOIN screenings s2 ON s2.id = c2.screening_id JOIN matches m2 ON m2.id = c2.match_id
          WHERE c2.fan_id = f.id AND s2.venue_id = ? AND c2.screening_id != ? AND m2.start_utc < ?) AS first_time
      FROM fans f LEFT JOIN rsvps r ON r.fan_id = f.id AND r.screening_id = ? LEFT JOIN checkins c ON c.fan_id = f.id AND c.screening_id = ?
      WHERE r.id IS NOT NULL OR c.id IS NOT NULL`).all(Number(venueId), s.screening_id, s.start_utc, s.screening_id, s.screening_id)
      .map((x) => {
        const contact = x.fcv >= 2 || x.rcv >= 2;
        // Lote 6F-1: entrada rápida não tem contato; acompanhantes vêm logo abaixo do titular (só na lista do {lider}/admin).
        return { name: x.name, nick: x.nick || '', whatsapp: contact ? x.whatsapp || '' : null, email: contact ? x.email || '' : null, contact_hidden: !contact, guest: !!x.guest,
          status: x.status || '', confirmed_at: x.confirmed_at || '', checked_in: !!x.checkin_at, checkin_at: x.checkin_at || '',
          minor: x.age_decl === 'menor_acompanhado', first_time: !!x.first_time, community: x.community || '',
          companions: comps.filter((k) => k.fan_id === x.id).map((k) => ({ id: k.id, name: k.name, nick: k.nick || '', whatsapp: k.whatsapp || '', minor: !!k.minor, present: !!k.present, present_at: k.present_at || '' })) };
      })
      .sort((a, b) => (b.checked_in - a.checked_in) || ((STATUS_ORDER[a.status] || 4) - (STATUS_ORDER[b.status] || 4)) || a.name.localeCompare(b.name, 'pt-BR'));
    // Lote 6F-2 (G): confirmados = "Eu vou" ∪ check-in presencial; comparecimento = check-ins / esse total.
    const confirmed = rows.filter((x) => x.status === 'vou' || x.checked_in).length, checkins = rows.filter((x) => x.checked_in).length;
    const totals = { confirmed, maybe: rows.filter((x) => x.status === 'talvez' && !x.checked_in).length, checkins,
      rate: confirmed ? Math.round((100 * checkins) / confirmed) : 0,
      minors: rows.filter((x) => x.minor).length, first_time: rows.filter((x) => x.checked_in && x.first_time).length };
    // Lote 6F-1: "+N acompanhantes" à parte (os totais antigos não mudam).
    const companion_totals = { confirmed: rows.reduce((n, x) => n + (x.status === 'vou' || x.checked_in ? x.companions.length : 0), 0),
      present: rows.reduce((n, x) => n + x.companions.filter((k) => k.present).length, 0) };
    audit(actor, format === 'csv' ? 'attendance.csv' : 'attendance.view', s.screening_id, { match: Number(matchId), venue: Number(venueId), rows: rows.length });
    const { screening_id, host_confirmed, always_open, ...match } = s;
    return { match, totals, companion_totals, rows, until: new Date(Date.parse(s.start_utc) + LIST_DAYS * 86400e3).toISOString() };
  }
  const hostAttendance = (token, matchId, format) => { const v = hostVenue(token); return attendanceList(v.id, matchId, v.actor, format); };
  const ATT_CSV = ['nome', 'nick', 'whatsapp', 'email', 'status', 'confirmou_em', 'checkin', 'checkin_em', 'menor_acompanhado', 'primeira_vez', 'comunidade', 'acompanhante_de'];
  const attendanceCsvRows = (l) => l.rows.flatMap((x) => [{ nome: x.name, nick: x.nick, whatsapp: x.whatsapp ?? '(sem aceite)', email: x.email ?? '(sem aceite)', status: x.status,
    confirmou_em: x.confirmed_at, checkin: x.checked_in ? 'sim' : 'não', checkin_em: x.checkin_at, menor_acompanhado: x.minor ? 'sim' : '', primeira_vez: x.first_time ? 'sim' : 'não', comunidade: x.community, acompanhante_de: '' },
  ...x.companions.map((k) => ({ nome: k.name, nick: k.nick, whatsapp: k.whatsapp, email: '', status: 'acompanhante', confirmou_em: '', checkin: k.present ? 'sim' : 'não', checkin_em: k.present_at,
    menor_acompanhado: k.minor ? 'sim' : '', primeira_vez: '', comunidade: '', acompanhante_de: x.name }))]);

  // "Quem esteve aqui" (página da Toca): nomes só para quem fez check-in nessa watch party ou é membro da comunidade cuja Toca oficial é essa.
  // Sem isso, só a contagem. Quem ocultou o nome dos rankings vira "Torcedor" (nome vem do config, no front: anonymous).
  function venueWhoWasHere(slug, matchId, fanToken) {
    const s = q(`SELECT s.id, s.venue_id, m.start_utc, m.status FROM screenings s JOIN venues v ON v.id = s.venue_id JOIN matches m ON m.id = s.match_id
      WHERE v.slug = ? AND s.match_id = ? AND v.status = 'aprovado'`).get(str(slug, 80), Number(matchId)) || fail(404, 'jogo não encontrado nesta Toca');
    const started = s.status === 'ao_vivo' || s.status === 'encerrado' || Date.parse(s.start_utc) <= now();
    const count = started ? q('SELECT COUNT(*) AS n FROM checkins WHERE screening_id = ?').get(s.id).n : 0;
    const fan = fanByToken(fanToken);
    const allowed = !!fan && started && !!(q('SELECT 1 FROM checkins WHERE screening_id = ? AND fan_id = ?').get(s.id, fan.id)
      || q('SELECT 1 FROM collective_members cm JOIN collectives c ON c.id = cm.collective_id WHERE cm.fan_id = ? AND c.seat_venue_id = ?').get(fan.id, s.venue_id));
    if (!allowed) return { started, count, can_see: false };
    const people = q(`SELECT f.name, f.nick, f.show_in_rankings FROM checkins c JOIN fans f ON f.id = c.fan_id WHERE c.screening_id = ? ORDER BY c.at`).all(s.id)
      .map((f) => (f.show_in_rankings ? { name: pubFanName(f.name, f.nick), anonymous: false } : { name: null, anonymous: true }));
    return { started, count, can_see: true, people };
  }

  function hostUpdateVenue(token, b) {
    const v = hostVenue(token, { venueOnly: true });
    const allowed = {};
    for (const k of ['name', 'nickname', 'type', 'address', 'capacity', 'notes', 'lat', 'lng', 'fronts']) if (b[k] !== undefined) allowed[k] = b[k];
    adminUpdateVenue(v.id, allowed, v.actor);
    return hostView(token).venue;
  }
  // Chave "torcedores podem me chamar no WhatsApp": vale para o capitão principal (o mais antigo) do local.
  function hostSetContact(token, on) {
    const v = hostVenue(token, { venueOnly: true });
    const h = q('SELECT id FROM hosts WHERE venue_id = ? ORDER BY id LIMIT 1').get(v.id) || fail(404, 'sem capitão neste local');
    q('UPDATE hosts SET contact_public = ? WHERE id = ?').run(on ? 1 : 0, h.id);
    audit(v.actor, 'host.contact_public', h.id, { on: !!on });
    return hostView(token);
  }
  // Admin vê e só pode desligar.
  function adminHostContactOff(hostId, actor) {
    const r = q('UPDATE hosts SET contact_public = 0 WHERE id = ?').run(Number(hostId));
    if (!r.changes) fail(404, 'capitão não encontrado');
    audit(actor, 'host.contact_public', hostId, { on: false });
    return { ok: true };
  }
  // /falar/:slug: capitão que aceitou (o mais antigo) de local aprovado. O número só sai no Location.
  function hostContactTarget(slug) {
    return q(`SELECT v.name, h.whatsapp FROM venues v JOIN hosts h ON h.venue_id = v.id
      WHERE v.slug = ? AND v.status = 'aprovado' AND h.contact_public = 1 ORDER BY h.id LIMIT 1`).get(String(slug)) || null;
  }
  function hostSetGame(token, matchId, b) {
    const v = hostVenue(token);
    const m = q('SELECT id, status FROM matches WHERE id = ?').get(Number(matchId)) || fail(404, 'jogo não encontrado');
    if (!['agendado', 'ao_vivo'].includes(m.status)) fail(409, 'jogo encerrado ou cancelado');
    const opensAt = str(b.opens_at, 5) || null;
    if (opensAt && !/^([01]\d|2[0-3]):[0-5]\d$/.test(opensAt)) fail(400, 'horário de abertura inválido (HH:MM)');
    q(`INSERT INTO screenings (venue_id, match_id, host_confirmed, opens_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (venue_id, match_id) DO UPDATE SET host_confirmed = excluded.host_confirmed, opens_at = excluded.opens_at`)
      .run(v.id, m.id, b.open ? 1 : 0, opensAt);
    audit(v.actor, 'screening.set', m.id, { venue_id: v.id, open: !!b.open, opens_at: opensAt });
    return hostView(token);
  }
  // Para o QR: confere que o screening é deste local e está na janela de check-in.
  function hostCheckinScreening(token, screeningId) {
    const v = hostVenue(token);
    const s = checkinTarget(screeningId);
    if (!s || s.venue_id !== v.id) fail(404, 'jogo não encontrado neste local');
    assertCheckinOpen(s);
    return { screening_id: s.id, checkins: q('SELECT COUNT(*) AS n FROM checkins WHERE screening_id = ?').get(s.id).n };
  }

  // ---------- admin ----------
  function adminListVenues(status) {
    const rows = q(`SELECT v.*, (SELECT COUNT(*) FROM rsvps r JOIN screenings s ON s.id = r.screening_id WHERE s.venue_id = v.id AND r.status = 'vou') AS confirmed
      FROM venues v WHERE (? IS NULL OR v.status = ?) ORDER BY (v.status = 'pendente') DESC, v.created_at DESC`).all(status || null, status || null);
    const hosts = q('SELECT id, venue_id, name, whatsapp, email, contact_public FROM hosts WHERE venue_id = ? ORDER BY id');
    const link = q('SELECT created_at FROM host_links WHERE venue_id = ? AND revoked_at IS NULL');
    // Jogos em aberto das frentes do local, com a confirmação de cada um (o admin também pode confirmar pelo local).
    const lists = q(`SELECT m.id, m.stage, m.opponent, m.tentative, m.start_utc FROM screenings s JOIN venues v ON v.id = s.venue_id JOIN matches m ON m.id = s.match_id
      WHERE s.venue_id = ? AND (s.host_confirmed = 1 OR v.always_open = 1) AND m.status != 'cancelado' AND m.start_utc >= ? ORDER BY m.start_utc`);
    const games = q(`SELECT m.id, m.stage, m.opponent, m.tentative, m.start_utc, COALESCE(s.host_confirmed, 0) AS open
      FROM matches m JOIN modalities mo ON mo.id = m.modality_id LEFT JOIN screenings s ON s.match_id = m.id AND s.venue_id = ?
      WHERE m.status IN ${OPEN_MATCH} AND (',' || ? || ',') LIKE ('%,' || mo.front || ',%') ORDER BY m.start_utc`);
    return rows.map((v) => ({ ...v, partner_decl: parceiros.view(v.partner_decl, v.partner_decl_status, v.partner_decl_at), hosts: hosts.all(v.id), host_link_at: link.get(v.id)?.created_at || null,
      games: v.status === 'aprovado' ? games.all(v.id, v.fronts).map((g) => ({ ...g, open: !!g.open })) : [],
      // Lote 6E: jogos com lista de presença disponível (confirmados, até 30 dias depois).
      lists: lists.all(v.id, new Date(now() - 30 * 86400e3).toISOString()) }));
  }
  // Admin confirma (ou desfaz) um jogo de um local, no lugar do capitão.
  function adminSetGame(venueId, matchId, open, actor) {
    const v = q("SELECT id FROM venues WHERE id = ? AND status = 'aprovado'").get(Number(venueId)) || fail(404, 'local aprovado não encontrado');
    const m = q('SELECT id, status FROM matches WHERE id = ?').get(Number(matchId)) || fail(404, 'jogo não encontrado');
    if (!['agendado', 'ao_vivo'].includes(m.status)) fail(409, 'jogo encerrado ou cancelado');
    q(`INSERT INTO screenings (venue_id, match_id, host_confirmed) VALUES (?, ?, ?)
      ON CONFLICT (venue_id, match_id) DO UPDATE SET host_confirmed = excluded.host_confirmed`).run(v.id, m.id, open ? 1 : 0);
    audit(actor, 'screening.set', m.id, { venue_id: v.id, open: !!open });
    return { ok: true, open: !!open };
  }

  function adminUpdateVenue(id, b, actor) {
    const v = q('SELECT * FROM venues WHERE id = ?').get(Number(id)) || fail(404, 'local não encontrado');
    const u = {};
    if (b.status !== undefined) { if (!VENUE_STATUS.includes(b.status)) fail(400, 'status inválido'); u.status = b.status; }
    if (b.badge !== undefined) { if (!BADGES.includes(b.badge)) fail(400, 'selo inválido'); u.badge = b.badge; }
    if (b.group_url !== undefined) u.group_url = str(b.group_url, 500) ? inviteUrlOrFail(b.group_url) : null;
    if (b.type !== undefined) { if (!VENUE_TYPES.includes(b.type)) fail(400, 'tipo inválido'); u.type = b.type; }
    for (const k of ['name', 'nickname', 'address', 'notes']) if (b[k] !== undefined) u[k] = str(b[k], k === 'notes' ? 500 : 200) || (k === 'name' || k === 'address' ? v[k] : null);
    if (b.capacity !== undefined) u.capacity = b.capacity === '' || b.capacity == null ? null : Math.max(0, parseInt(b.capacity, 10) || 0);
    for (const k of ['lat', 'lng']) if (b[k] !== undefined) { const n = Number(b[k]); if (!Number.isFinite(n)) fail(400, 'posição inválida'); u[k] = n; }
    if (b.fronts !== undefined) u.fronts = frontsOrFail(b.fronts);
    if (b.always_open !== undefined) u.always_open = b.always_open ? 1 : 0;
    if (b.partner_open !== undefined) u.partner_open = b.partner_open ? 1 : 0;
    if (b.sponsor_name !== undefined) u.sponsor_name = str(b.sponsor_name, 80) || null;
    const keys = Object.keys(u);
    if (!keys.length) return v;
    tx(() => {
      q(`UPDATE venues SET ${keys.map((k) => `${k} = :${k}`).join(', ')}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = :id`).run({ ...u, id: v.id });
      if ((u.status ?? v.status) === 'aprovado' && (u.status || u.fronts)) addScreenings(v.id);
      // "Passamos todos os jogos" ligado: confirma de uma vez os jogos em aberto das frentes do local.
      if (u.always_open === 1 && (u.status ?? v.status) === 'aprovado') {
        addScreenings(v.id);
        q(`UPDATE screenings SET host_confirmed = 1 WHERE venue_id = ? AND match_id IN (SELECT m.id FROM matches m JOIN modalities mo ON mo.id = m.modality_id
          WHERE m.status IN ${OPEN_MATCH} AND (',' || ? || ',') LIKE ('%,' || mo.front || ',%'))`).run(v.id, u.fronts ?? v.fronts);
      }
      if (u.status === 'aprovado' && !v.founder) grantVenueFounder(v.id);
      if (u.group_url !== undefined) groups.syncVenueGroup({ ...v, ...u }, u.group_url);
      audit(actor, 'venue.update', v.id, u);
    });
    return q('SELECT * FROM venues WHERE id = ?').get(v.id);
  }

  function deleteDemoVenues(actor) {
    const t = torcidas.deleteDemo();
    const r = q('DELETE FROM venues WHERE is_demo = 1').run();
    const g = groups.deleteDemo();
    audit(actor, 'venue.delete_demo', null, { removed: r.changes, groups: g, torcidas: t });
    return { venues: r.changes, groups: g };
  }

  function adminNumbers() {
    const one = (sql) => q(sql).get().n;
    return {
      venues_by_status: q('SELECT status, COUNT(*) AS n FROM venues GROUP BY status').all(),
      fans: one('SELECT COUNT(*) AS n FROM fans'),
      fans_whatsapp_optin: one('SELECT COUNT(*) AS n FROM fans WHERE consent_whatsapp_at IS NOT NULL'),
      rsvps_by_match: q(`SELECT m.id, m.stage, m.opponent, m.start_utc,
          SUM(r.status = 'vou') AS vou, SUM(r.status = 'talvez') AS talvez, SUM(r.status = 'desisti') AS desisti
        FROM matches m LEFT JOIN rsvps r ON r.match_id = m.id GROUP BY m.id ORDER BY m.start_utc`).all(),
      recruit: recruitList().slice(0, 50),
    };
  }

  // ---------- "quero um local na minha cidade" ----------
  // Cidades com votos e sem local aprovado naquela frente ("onde recrutar").
  const recruitList = () => q(`SELECT cv.front, cv.ibge, cv.city, cv.uf, COUNT(*) AS votes FROM city_votes cv
    WHERE NOT EXISTS (SELECT 1 FROM venues v WHERE v.ibge = cv.ibge AND v.status = 'aprovado' AND ${inFront().replace('?', 'cv.front')})
    GROUP BY cv.front, cv.ibge ORDER BY votes DESC, cv.city`).all();
  const cityVotes = (ibge, front) => q('SELECT COUNT(*) AS n FROM city_votes WHERE ibge = ? AND front = ?').get(Number(ibge), front).n;

  // Um voto por torcedor, cidade e frente; votar exige o cadastro (o mesmo da confirmação).
  function vote(b) {
    const front = frontOrNull(b.frente) || fail(400, 'frente inválida');
    const c = findCity(b.city, b.uf) || fail(400, 'cidade não encontrada');
    return tx(() => {
      let fan = fanByToken(b.fan_token), token = null;
      if (b.fan_token && !fan) fail(401, 'cadastro não encontrado neste aparelho');
      if (!fan) ({ fan, token } = registerFan(b.fan || {}));
      const r = q('INSERT OR IGNORE INTO city_votes (fan_id, ibge, city, uf, front) VALUES (?, ?, ?, ?, ?)').run(fan.id, c.ibge, c.nome, c.uf, front);
      return { ok: true, already: !r.changes, votes: cityVotes(c.ibge, front), city: c.nome, uf: c.uf, fan_token: token, fan: { first_name: firstName(fan.name), invite_code: fan.invite_code } };
    });
  }

  // ---------- /perto: 5 locais mais próximos que abrem no próximo jogo da frente (até 100 km) ----------
  const NEAR_KM = 100;
  function nearby({ lat, lng, front }) {
    front = frontOrNull(front) || 'esports';
    lat = Number(lat); lng = Number(lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) fail(400, 'posição inválida');
    const match = nextMatch(null, front) || null;
    const c = nearestCity(lat, lng);
    const city = c && { ibge: c.ibge, nome: c.nome, uf: c.uf, path: cityPath(c.nome, c.uf), votes: cityVotes(c.ibge, front) };
    const venues = match ? listPublicVenues(match.id, front).filter((v) => v.open) // só quem confirmou o próximo jogo
      .map(({ id, lat: vlat, lng: vlng, ...v }) => ({ ...v, distance_km: Math.round(distanceM({ lat, lng }, { lat: vlat, lng: vlng }) / 100) / 10 }))
      .filter((v) => v.distance_km <= NEAR_KM).sort((a, b) => b.online - a.online || a.distance_km - b.distance_km).slice(0, 5) : []; // Lote 6D: Online primeiro
    return { front, max_km: NEAR_KM, match, city, venues };
  }

  // ---------- página da cidade ----------
  function cityPage(uf, slug, front) {
    front = frontOrNull(front) || 'esports';
    const c = cityBySlug(uf, slug);
    if (!c) return null;
    const venues = listPublicVenues(null, front).filter((v) => v.city === c.nome && v.uf === c.uf)
      .sort((a, b) => b.online - a.online).map(({ id, ...v }) => v); // Lote 6D: Online primeiro
    const hosts = q(`SELECT h.name FROM hosts h JOIN venues v ON v.id = h.venue_id WHERE v.ibge = ? AND v.status = 'aprovado' AND ${inFront()} ORDER BY h.id`)
      .all(c.ibge, front).map((h) => firstName(h.name));
    const upcoming = listMatches({ front }).filter((m) => ['agendado', 'ao_vivo'].includes(m.status)).slice(0, 5);
    return { front, city: { ibge: c.ibge, nome: c.nome, uf: c.uf, pop: c.pop, path: cityPath(c.nome, c.uf) }, venues, hosts: [...new Set(hosts)],
      groups: groups.listPublic({ uf: c.uf, front }).filter((g) => g.city === c.nome), votes: cityVotes(c.ibge, front), upcoming };
  }

  const exportRsvps = () => q(`SELECT m.id AS match_id, m.stage, m.opponent, v.slug AS venue, v.city AS venue_city, v.uf AS venue_uf,
      f.name, f.nick, f.whatsapp, f.email, f.city AS fan_city, f.uf AS fan_uf, r.status, r.age_decl,
      f.consent_whatsapp_at, r.created_at, r.updated_at
    FROM rsvps r JOIN fans f ON f.id = r.fan_id JOIN screenings s ON s.id = r.screening_id JOIN venues v ON v.id = s.venue_id JOIN matches m ON m.id = r.match_id
    ORDER BY m.start_utc, v.slug, r.created_at`).all();
  const exportVenues = () => q(`SELECT v.id, v.slug, v.name, v.nickname, v.type, v.address, v.city, v.uf, v.country, v.lat, v.lng, v.capacity,
      v.status, v.badge, v.group_url, v.is_demo, v.fronts, v.founder, v.created_at,
      (SELECT group_concat(h.name || ' ' || h.whatsapp, ' | ') FROM hosts h WHERE h.venue_id = v.id) AS hosts
    FROM venues v ORDER BY v.created_at`).all();
  // Lote 4B (temporadas, missões, palpites, níveis, sorteios, conversão, cards). Ganchos em rsvp/check-in/anulação.
  const game = createGame({ db, tx, audit, now, addPoints, settingInt, fanByToken, getMatch, nextMatch });
  // Lote 5B: fórum (não dá ponto).
  const forum = createForum({ db, tx, audit, now, fanByToken, registerFan, settingInt, game });
  // Lote 6A: {coletivo} (gente) separada da Toca (lugar). Banco antigo: locais com apelido viram torcidas (uma vez só).
  const torcidas = createTorcidas({ db, tx, audit, now, fanByToken, registerFan, groups, gamesOrFail });
  torcidas.migrateNicknames();
  // Lote 6B-1: "quero apoiar" (só admin).
  const apoios = createApoios({ db, audit, now });
  const indicacoes = createIndicacoes({ db, audit, now }); // Lote 6G
  // Lote 6E-2: atendimento (/ajuda), só admin.
  const atendimento = createAtendimento({ db, audit, now, fanByToken });
  // Lote 6C: eventos das torcidas (Capitão cria; com Toca aprovada publica direto, com lugar livre fica pendente para o admin).
  const eventos = createEventos({ db, tx, audit, now, torcidas, MATCH_COLS, OPEN_MATCH });

  // Lote 6F-1: acompanhantes, entrada rápida, código de acesso, outros aparelhos e juntar contas.
  const contas = createContas({ db, tx, audit, now, fanByToken, cleanNick, cleanEmail, normalizePhone, firstName, addPoints, creditCheckin, game, forum, settingInt, mailer });

  const auditLog = (limit = 200) => q('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(Math.min(1000, Number(limit) || 200));

  return {
    db, tx, now, audit, groups, game, forum, torcidas, apoios, indicacoes, atendimento, eventos, contas, close: () => db.close(),
    listModalities, gamesOrFail, createFan, updateMe, listMatches, getMatch, nextMatch, createMatch, updateMatch, deleteMatch,
    createVenue, listPublicVenues, getPublicVenue, stats,
    rsvp, deleteFan, me, setPinVisible, setFanCity, setRankingVisible, publicPins,
    pointsConfig, setPointsConfig, settingInt, listLedger, voidLedger, exportPoints, checkin,
    hostVenue, checkinTarget, fanByToken, MATCH_COLS, inFront,
    attendanceList, hostAttendance, attendanceCsvRows, ATT_CSV, venueWhoWasHere,
    createHostLink, revokeHostLinks, hostView, hostUpdateVenue, hostSetGame, hostCheckinScreening, hostSetContact, adminHostContactOff, hostContactTarget,
    adminListVenues, adminUpdateVenue, adminSetGame, deleteDemoVenues, adminNumbers, exportRsvps, exportVenues, auditLog,
    vote, recruitList, nearby, cityPage, onlineNext,
  };
}

module.exports = { createStore, VENUE_TYPES, FRONTS, frontOrNull };
