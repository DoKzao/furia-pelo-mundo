'use strict';
// Lote 6C: eventos da torcida criados pelo Capitão (watch party, caravana, encontro, jogar junto), além dos jogos e telões oficiais do admin.
// Regras: torcida aprovada com N ou mais membros oficiais (config `eventos_min_membros`); até M eventos futuros (config `eventos_max_futuros`).
// Com Toca aprovada publica direto; com lugar livre fica pendente para o admin. Admin oculta qualquer um. Sem check-in neste lote.
// Público: só título, data, lugar (nome da Toca ou "bar/praça + bairro + cidade"), cidade/UF, jogo e a torcida. Nunca o Capitão nem contato.
const fs = require('node:fs');
const path = require('node:path');
const { maskContacts } = require('./forum');
const { findCity, UFS } = require('./geo');
const { fail, str } = require('./util');
const { furiaCaps } = require('./torcidas');
const parceiros = require('./parceiros');

const CFG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'torcidas.json'), 'utf8'));
const KINDS = ['watch_party', 'caravana', 'encontro', 'jogar_junto'];
const STATUS = ['publicado', 'pendente', 'oculto', 'cancelado'];
const LINK_RE = /https?:|www\.|\b[\w-]+\.(com|net|org|gg|me|io|tv|ly|app|br)\b/i;
// Endereço completo não entra: rua/avenida com número, CEP.
const ADDRESS_RE = /(^|[^\p{L}])(rua|r\.|av\.?|avenida|alameda|al\.|travessa|tv\.|rodovia|estrada)(?![\p{L}]).*\d|\b\d{5}-?\d{3}\b|\bn[ºo°]\s*\d+/iu;

function createEventos({ db, tx, audit, now, torcidas, MATCH_COLS, OPEN_MATCH }) {
  const q = (sql) => db.prepare(sql);
  const iso = (t = now()) => new Date(t).toISOString();
  const minMembers = () => Number(CFG.eventos_min_membros ?? 5);
  const maxFuture = () => Number(CFG.eventos_max_futuros ?? 4);

  function textOrFail(v, min, max, field, required = true) {
    const t = furiaCaps(str(v, max + 1));
    if (!t) { if (required) fail(400, `${field} é obrigatório`); return null; }
    if (t.length < min || t.length > max) fail(400, `${field}: de ${min} a ${max} caracteres`);
    if (maskContacts(t).masked || LINK_RE.test(t)) fail(400, `${field} não pode ter telefone, e-mail ou link`);
    return t;
  }
  const futureCount = (cid) => q(`SELECT COUNT(*) AS n FROM collective_events WHERE collective_id = ? AND status IN ('publicado','pendente') AND starts_at > ?`).get(cid, iso()).n;
  function eligibility(c) {
    const officials = torcidas.officialCount(c.id), future = futureCount(c.id);
    const missing = Math.max(0, minMembers() - officials);
    return { min: minMembers(), officials, missing, max_future: maxFuture(), future, approved: c.status === 'aprovado',
      can_create: c.status === 'aprovado' && !missing && future < maxFuture() };
  }
  const capOrFail = (token) => torcidas.captainByToken(token) || fail(401, 'link inválido ou revogado');

  function placeFrom(b) {
    const country = (str(b.country, 2) || 'BR').toUpperCase();
    if (country !== 'BR') {
      if (!/^[A-Z]{2}$/.test(country)) fail(400, 'país inválido');
      return { city: textOrFail(b.city, 2, 80, 'cidade', false), uf: null, country };
    }
    const uf = str(b.uf, 2).toUpperCase();
    if (!UFS.includes(uf)) fail(400, 'escolha o estado do evento');
    if (!str(b.city, 80)) return { city: null, uf, country };
    const c = findCity(b.city, uf) || fail(400, 'cidade/UF não encontrada');
    return { city: c.nome, uf: c.uf, country };
  }

  function hostCreate(token, b) {
    const { captain, collective: c } = capOrFail(token);
    const el = eligibility(c);
    if (!el.approved) fail(409, 'a torcida precisa estar aprovada para criar eventos');
    if (el.missing) fail(403, `${el.missing === 1 ? 'Falta' : 'Faltam'} ${el.missing} ${el.missing === 1 ? 'membro oficial' : 'membros oficiais'} para criar eventos.`);
    if (el.future >= el.max_future) fail(409, `limite de ${el.max_future} eventos futuros por torcida; cancele um antes`);
    if (!KINDS.includes(b.kind)) fail(400, 'tipo de evento inválido');
    const title = textOrFail(b.title, 3, 80, 'título');
    const t = Date.parse(b.starts_at);
    if (!Number.isFinite(t) || t <= now() || t > now() + 366 * 86400e3) fail(400, 'data e hora do evento inválidas (no futuro, até um ano)');
    const caravana = b.kind === 'caravana';
    let venue = null;
    if (!caravana && b.venue) {
      venue = q("SELECT id, city, uf, country FROM venues WHERE slug = ? AND status = 'aprovado'").get(String(b.venue)) || fail(400, 'escolha um local aprovado no mapa');
    }
    const placeText = textOrFail(b.place_text, 3, 140, caravana ? 'ponto de saída' : 'lugar', !venue);
    if (placeText && ADDRESS_RE.test(placeText)) fail(400, 'sem endereço completo: só o nome do lugar, o bairro e a cidade');
    const destination = caravana ? textOrFail(b.destination, 3, 140, 'destino') : null;
    let seats = null;
    if (b.seats != null && b.seats !== '') {
      seats = Number(b.seats);
      if (!Number.isInteger(seats) || seats < 1 || seats > 10000) fail(400, 'vagas inválidas');
    } else if (caravana) fail(400, 'informe as vagas da caravana');
    let matchId = null;
    if (b.match_id != null && b.match_id !== '') {
      matchId = Number(b.match_id);
      if (!q('SELECT 1 FROM matches WHERE id = ?').get(matchId)) fail(400, 'jogo não encontrado');
    }
    const notes = textOrFail(b.notes, 0, 280, 'observação', false);
    // Lote 6C-2: parceiro do evento (opcional; sem site). O evento publica pelas regras do 6C; "Apresentado por" só depois do admin aprovar.
    const decl = parceiros.declOrFail(b.partner, { withSite: false });
    const place = venue ? { city: venue.city, uf: venue.uf, country: venue.country || 'BR' } : placeFrom(b);
    const status = venue ? 'publicado' : 'pendente';
    return tx(() => {
      const id = Number(q(`INSERT INTO collective_events (collective_id, kind, title, starts_at, venue_id, place_text, destination, city, uf, country, match_id, seats, notes,
          status, captain_id, created_at, updated_at, partner_decl, partner_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(c.id, b.kind, title, new Date(t).toISOString(), venue?.id ?? null, placeText, destination, place.city, place.uf, place.country, matchId, seats, notes,
          status, captain.id, iso(), iso(), decl ? JSON.stringify(decl) : null, decl ? 'pendente' : null).lastInsertRowid);
      audit(`captain:${captain.id}`, 'event.create', id, { collective_id: c.id, kind: b.kind, status, ...(decl ? { partner_decl: decl.name } : {}) });
      return { id, status, partner_status: decl ? 'pendente' : null };
    });
  }
  function hostCancel(token, id) {
    const { captain, collective: c } = capOrFail(token);
    const e = q('SELECT * FROM collective_events WHERE id = ? AND collective_id = ?').get(Number(id), c.id) || fail(404, 'evento não encontrado');
    if (e.status === 'oculto') fail(409, 'evento oculto pela organização');
    q("UPDATE collective_events SET status = 'cancelado', updated_at = ? WHERE id = ?").run(iso(), e.id);
    audit(`captain:${captain.id}`, 'event.cancel', e.id, {});
    return { ok: true };
  }
  function hostSummary(c) {
    const list = q(`SELECT e.id, e.kind, e.title, e.starts_at, e.place_text, e.destination, e.city, e.uf, e.country, e.seats, e.status, v.slug AS venue_slug, v.name AS venue_name, e.match_id,
        e.partner_decl, e.partner_status
      FROM collective_events e LEFT JOIN venues v ON v.id = e.venue_id WHERE e.collective_id = ? AND e.starts_at > ? ORDER BY e.starts_at LIMIT 50`).all(c.id, iso(now() - 86400e3))
      .map(({ partner_decl, partner_status, ...e }) => ({ ...e, partner_decl: parceiros.view(partner_decl, partner_status) }));
    return { ...eligibility(c), list };
  }

  // ---------- público ----------
  const FROM = `FROM collective_events e JOIN collectives c ON c.id = e.collective_id AND c.status = 'aprovado'
    LEFT JOIN venues v ON v.id = e.venue_id AND v.status = 'aprovado' LEFT JOIN matches m ON m.id = e.match_id LEFT JOIN modalities mo ON mo.id = m.modality_id`;
  function publicList({ uf, country, jogo, front, collective, venueId, kind } = {}) {
    const where = ["e.status = 'publicado'", 'e.starts_at >= ?'], args = [iso(now() - 3 * 3600e3)];
    if (uf) { where.push('e.uf = ?'); args.push(String(uf).toUpperCase().slice(0, 2)); }
    if (country) { where.push('e.country = ?'); args.push(String(country).toUpperCase().slice(0, 2)); }
    if (front) { where.push("(',' || c.fronts || ',') LIKE ?"); args.push(`%,${front},%`); }
    if (collective) { where.push('c.slug = ?'); args.push(String(collective)); }
    if (venueId) { where.push('e.venue_id = ?'); args.push(Number(venueId)); }
    if (kind) { where.push('e.kind = ?'); args.push(String(kind)); }
    return q(`SELECT e.id, e.kind, e.title, e.starts_at, e.place_text, e.destination, e.city, e.uf, e.country, e.seats, e.notes, v.slug AS venue_slug, v.name AS venue_name,
        c.slug AS c_slug, c.name AS c_name, c.games AS c_games, m.id AS match_id, m.modality_id, mo.name AS modality, m.stage, m.opponent, m.start_utc, m.tentative,
        CASE WHEN e.partner_status = 'aprovado' THEN json_extract(e.partner_decl, '$.name') END AS sponsor
      ${FROM} WHERE ${where.join(' AND ')} ORDER BY e.starts_at, e.id LIMIT 300`).all(...args)
      .map(({ venue_slug, venue_name, c_slug, c_name, c_games, match_id, modality_id, modality, stage, opponent, start_utc, tentative, sponsor, ...e }) => {
        let games = [];
        try { games = JSON.parse(c_games || '[]') || []; } catch {}
        return { origin: 'torcida', ...e, sponsor: sponsor || null, venue: venue_slug ? { slug: venue_slug, name: venue_name } : null, torcida: { slug: c_slug, name: c_name },
          match: match_id ? { id: match_id, modality, stage, opponent, start_utc, tentative } : null, modality_id: modality_id || null, games: modality_id ? [modality_id] : games };
      }).filter((e) => !jogo || e.games.includes(String(jogo)));
  }
  // Oficiais: jogos que o admin cadastrou, nas Tocas aprovadas que confirmaram passar (telões).
  function officialList({ uf, jogo, front } = {}) {
    const where = ["v.status = 'aprovado'", 's.host_confirmed = 1', `m.status IN ${OPEN_MATCH}`, 'm.start_utc >= ?'], args = [iso(now() - 3 * 3600e3)];
    if (uf) { where.push('v.uf = ?'); args.push(String(uf).toUpperCase().slice(0, 2)); }
    if (jogo) { where.push('m.modality_id = ?'); args.push(String(jogo)); }
    if (front) { where.push('mo.front = ?'); args.push(String(front)); }
    return q(`SELECT v.slug AS venue_slug, v.name AS venue_name, v.city, v.uf, v.country, ${MATCH_COLS}
      FROM screenings s JOIN venues v ON v.id = s.venue_id JOIN matches m ON m.id = s.match_id JOIN modalities mo ON mo.id = m.modality_id
      WHERE ${where.join(' AND ')} ORDER BY m.start_utc, v.name LIMIT 300`).all(...args)
      .map((r) => ({ origin: 'oficial', kind: 'watch_party', title: r.venue_name, starts_at: r.start_utc, city: r.city, uf: r.uf, country: r.country || 'BR',
        venue: { slug: r.venue_slug, name: r.venue_name }, modality_id: r.modality_id,
        match: { id: r.id, modality: r.modality, stage: r.stage, opponent: r.opponent, start_utc: r.start_utc, tentative: r.tentative } }));
  }
  function allPublic(f = {}) {
    const list = f.origem === 'torcida' ? publicList(f) : f.origem === 'oficial' ? officialList(f)
      : [...officialList(f), ...publicList(f)];
    return list.sort((a, b) => a.starts_at.localeCompare(b.starts_at)).slice(0, 400);
  }

  // ---------- admin ----------
  const adminList = (status) => q(`SELECT e.*, c.slug AS collective_slug, c.name AS collective_name, v.slug AS venue_slug, v.name AS venue_name, k.name AS captain_name
    FROM collective_events e JOIN collectives c ON c.id = e.collective_id LEFT JOIN venues v ON v.id = e.venue_id LEFT JOIN captains k ON k.id = e.captain_id
    WHERE (? IS NULL OR e.status = ?) ORDER BY (e.status = 'pendente') DESC, e.starts_at DESC LIMIT 500`).all(status || null, status || null)
    .map((e) => ({ ...e, partner_decl: parceiros.view(e.partner_decl, e.partner_status) }));
  // Lote 6C-2: aprovar ou recusar o parceiro declarado no evento.
  function adminPartner(id, status, actor) {
    if (!['aprovado', 'recusado'].includes(status)) fail(400, 'status inválido (aprovado ou recusado)');
    const e = q('SELECT id, partner_decl FROM collective_events WHERE id = ?').get(Number(id)) || fail(404, 'evento não encontrado');
    const d = parceiros.parse(e.partner_decl) || fail(409, 'este evento não tem parceiro declarado');
    q('UPDATE collective_events SET partner_status = ?, updated_at = ? WHERE id = ?').run(status, iso(), e.id);
    audit(actor, 'event.partner', e.id, { status, name: d.name, category: d.category });
    return { ok: true, status };
  }
  function adminSetStatus(id, status, actor) {
    if (!STATUS.includes(status)) fail(400, 'status inválido');
    const r = q('UPDATE collective_events SET status = ?, updated_at = ? WHERE id = ?').run(status, iso(), Number(id));
    if (!r.changes) fail(404, 'evento não encontrado');
    audit(actor, 'event.status', id, { status });
    return { ok: true, status };
  }
  const pendingCount = () => q("SELECT COUNT(*) AS n FROM collective_events WHERE status = 'pendente'").get().n;

  return { KINDS, eligibility, hostCreate, hostCancel, hostSummary, publicList, officialList, allPublic, adminList, adminSetStatus, adminPartner, pendingCount };
}

module.exports = { createEventos, EVENT_KINDS: KINDS };
