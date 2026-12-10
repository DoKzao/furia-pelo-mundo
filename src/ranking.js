'use strict';
// Ranking sempre derivado do ledger (lançamentos anulados não contam).
// Check-ins e confirmações em colunas separadas; ordem: check-ins, depois confirmações.
const { cityByIbge, popByUf, cityPath } = require('./geo');
const { fail, pubFanName } = require('./util');

const TABS = ['venues', 'cities', 'states', 'inviters'];
const PERIODS = ['match', 'championship', 'season', 'all'];
const round2 = (n) => Math.round(n * 100) / 100;

const FRONTS = ['esports', 'futebol'];
// Torcedor que se ocultou dos rankings públicos: sem nome (a página mostra o termo do torcedor + "anônimo").
const pubName = (f) => (f.show_in_rankings ? { name: pubFanName(f.name, f.nick), anonymous: false } : { name: null, anonymous: true });

// Temporada pedida (id) ou a aberta na frente. null = nenhuma.
function findSeason(db, { season, front } = {}) {
  if (season) return db.prepare('SELECT * FROM seasons WHERE id = ?').get(Number(season)) || fail(404, 'temporada não encontrada');
  return front ? db.prepare("SELECT * FROM seasons WHERE front = ? AND status = 'aberta'").get(front) || null : null;
}

// Filtro comum: lançamentos válidos, recorte por jogo/campeonato/temporada e frente (pela modalidade do jogo).
// Temporada = lançamentos com data (created_at) dentro do intervalo, só na frente dela.
function periodWhere(db, { period = 'all', match, championship, front, season } = {}) {
  if (!PERIODS.includes(period)) fail(400, 'período inválido');
  let where = 'l.voided_at IS NULL';
  const args = [];
  let s = null;
  if (period === 'season') {
    s = findSeason(db, { season, front }) || fail(404, 'sem temporada aberta nesta frente');
    if (front && front !== s.front) fail(400, 'temporada de outra frente');
    front = s.front;
    where += ' AND substr(l.created_at, 1, 10) BETWEEN ? AND ?'; args.push(s.start_date, s.end_date);
  }
  if (period === 'match') { if (!match) fail(400, 'informe o jogo'); where += ' AND m.id = ?'; args.push(Number(match)); }
  if (period === 'championship') { if (!championship) fail(400, 'informe o campeonato'); where += ' AND m.championship = ?'; args.push(String(championship)); }
  if (front) {
    if (!FRONTS.includes(front)) fail(400, 'frente inválida');
    where += ' AND m.modality_id IN (SELECT id FROM modalities WHERE front = ?)'; args.push(front);
  }
  return { where, args, season: s && { id: s.id, name: s.name, front: s.front, status: s.status } };
}

// withIds: uso interno (pódio da temporada); nunca em rota pública.
function ranking(store, { tab = 'venues', period = 'all', match, championship, mode = 'total', front, season: seasonId, all = false, withIds = false } = {}) {
  if (!TABS.includes(tab)) fail(400, 'aba inválida');
  if (!['total', 'prop'].includes(mode)) fail(400, 'modo inválido');
  const db = store.db;
  const { where, args, season } = periodWhere(db, { period, match, championship, front, season: seasonId });
  const minCheckins = store.pointsConfig().ranking_min_checkins;
  const fromVenue = `FROM points_ledger l JOIN matches m ON m.id = l.match_id JOIN venues v ON v.id = l.venue_id
    WHERE ${where} AND l.fan_id IS NOT NULL AND v.status = 'aprovado'`;
  const cols = "SUM(l.reason = 'checkin') AS checkins, SUM(l.reason = 'rsvp') AS confirmations";
  let rows;

  if (tab === 'venues') {
    rows = db.prepare(`SELECT v.slug, v.name, v.city, v.uf, ${cols} ${fromVenue} GROUP BY v.id`).all(...args);
  } else if (tab === 'cities') {
    rows = db.prepare(`SELECT v.ibge, v.city, v.uf, v.country, ${cols} ${fromVenue} GROUP BY v.ibge, v.city, v.uf`).all(...args)
      .map(({ ibge, country, ...r }) => ({ ...r, pop: (ibge && cityByIbge(ibge)?.pop) || null, path: country === 'BR' ? cityPath(r.city, r.uf) : null }));
  } else if (tab === 'states') {
    rows = db.prepare(`SELECT v.uf, ${cols} ${fromVenue} GROUP BY v.uf`).all(...args).map((r) => ({ ...r, pop: popByUf(r.uf) }));
  } else {
    // Quem mais trouxe amigos: check-ins dos convidados (pontos de convite) e confirmações dos convidados.
    const byInviter = new Map();
    const get = (id) => byInviter.get(id) || byInviter.set(id, { id, checkins: 0, confirmations: 0 }).get(id);
    for (const r of db.prepare(`SELECT l.fan_id AS id, COUNT(*) AS n FROM points_ledger l JOIN matches m ON m.id = l.match_id
        WHERE ${where} AND l.reason = 'invite_checkin' GROUP BY l.fan_id`).all(...args)) get(r.id).checkins = r.n;
    for (const r of db.prepare(`SELECT f.invited_by AS id, COUNT(*) AS n FROM points_ledger l JOIN matches m ON m.id = l.match_id
        JOIN fans f ON f.id = l.fan_id WHERE ${where} AND l.reason = 'rsvp' AND f.invited_by IS NOT NULL GROUP BY f.invited_by`).all(...args)) get(r.id).confirmations = r.n;
    const fan = db.prepare('SELECT name, nick, city, uf, show_in_rankings FROM fans WHERE id = ?');
    rows = [...byInviter.values()].map(({ id, ...r }) => {
      const f = fan.get(id);
      if (!f) return null;
      const n = pubName(f), ids = withIds ? { fan_id: id } : {};
      return n.anonymous ? { ...n, city: null, uf: null, ...ids, ...r } : { ...n, city: f.city, uf: f.uf, ...ids, ...r };
    }).filter(Boolean);
  }

  const proportional = mode === 'prop' && (tab === 'cities' || tab === 'states');
  if (proportional) {
    // Por 100 mil habitantes; precisa de população conhecida e do mínimo de check-ins.
    rows = rows.filter((r) => r.pop && r.checkins >= minCheckins)
      .map((r) => ({ ...r, checkins_per_100k: round2((r.checkins * 1e5) / r.pop), confirmations_per_100k: round2((r.confirmations * 1e5) / r.pop) }))
      .sort((a, b) => b.checkins_per_100k - a.checkins_per_100k || b.confirmations_per_100k - a.confirmations_per_100k);
  } else {
    rows = rows.filter((r) => r.checkins || r.confirmations)
      .sort((a, b) => b.checkins - a.checkins || b.confirmations - a.confirmations || String(a.name || a.city || a.uf).localeCompare(String(b.name || b.city || b.uf)));
  }
  return { tab, period, season, front: season?.front || front || null, mode: proportional ? 'prop' : 'total', min_checkins: minCheckins, rows: (all ? rows : rows.slice(0, 100)).map((r, i) => ({ rank: i + 1, ...r })) };
}

// Ranking por Toca: torcedores que mais pontuaram NAQUELE local (ledger com venue_id do local). Top 20, só primeiro nome.
function venueFans(store, slug, { period = 'all', match, championship, front, season: seasonId } = {}) {
  const db = store.db;
  const v = db.prepare("SELECT id FROM venues WHERE slug = ? AND status = 'aprovado'").get(String(slug)) || fail(404, 'local não encontrado');
  const { where, args, season } = periodWhere(db, { period, match, championship, front, season: seasonId });
  const rows = db.prepare(`SELECT f.name, f.nick, f.show_in_rankings, f.founder, SUM(l.reason = 'checkin') AS checkins, SUM(l.value) AS points
    FROM points_ledger l JOIN matches m ON m.id = l.match_id JOIN fans f ON f.id = l.fan_id
    WHERE ${where} AND l.venue_id = ? GROUP BY f.id HAVING points > 0
    ORDER BY points DESC, checkins DESC, f.id LIMIT 20`).all(...args, v.id);
  return { period, season, rows: rows.map((f, i) => ({ rank: i + 1, ...pubName(f), founder: !!f.founder, checkins: f.checkins, points: f.points })) };
}

// Posição do local na cidade, no estado e no país (ranking de locais, geral, na frente). null = ainda sem pontos.
function venuePositions(store, slug, front) {
  const rows = ranking(store, { tab: 'venues', front, all: true }).rows;
  const me = rows.find((r) => r.slug === slug);
  if (!me) return { city: null, state: null, country: null, front: front || null };
  const pos = (list) => list.findIndex((r) => r.slug === slug) + 1;
  return { front: front || null, country: me.rank, state: pos(rows.filter((r) => r.uf === me.uf)), city: pos(rows.filter((r) => r.uf === me.uf && r.city === me.city)) };
}

// Posição da cidade no ranking de cidades (total e proporcional), na frente.
function cityPositions(store, city, uf, front, period = 'all') {
  const find = (mode) => ranking(store, { tab: 'cities', mode, front, period, all: true }).rows.find((r) => r.city === city && r.uf === uf)?.rank ?? null;
  return { total: find('total'), prop: find('prop') };
}

module.exports = { ranking, venueFans, venuePositions, cityPositions, findSeason };
