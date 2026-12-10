'use strict';
// Transmissão: sinal ao vivo por screening (só admin e capitão) e dados agregados do overlay (sem nome de pessoa).
const { fail, str } = require('./util');

const SIGNAL_TYPES = { vmix_call: /^https?:\/\/\S+$/i, srt: /^srt:\/\/\S+$/i, rtmp: /^rtmps?:\/\/\S+$/i };
const SIGNAL_TEST = ['nao_testado', 'ok', 'problema'];

function createBroadcast(store) {
  const q = (sql) => store.db.prepare(sql);

  function signalGrid(matchId) {
    const match = store.getMatch(matchId) || fail(404, 'jogo não encontrado');
    const rows = q(`SELECT s.id AS screening_id, v.id AS venue_id, v.slug, v.name, v.city, v.uf,
        s.signal_type, s.signal_url, s.signal_password, s.signal_tech, s.signal_test, s.signal_notes,
        (SELECT COUNT(*) FROM rsvps r WHERE r.screening_id = s.id AND r.status = 'vou') AS confirmed,
        (SELECT COUNT(*) FROM checkins c WHERE c.screening_id = s.id) AS checkins
      FROM screenings s JOIN venues v ON v.id = s.venue_id
      WHERE s.match_id = ? AND s.host_confirmed = 1 AND v.status = 'aprovado'
      ORDER BY (s.signal_test = 'ok') DESC, v.uf, v.city, v.name`).all(match.id);
    return { match, rows };
  }

  function setSignal(screeningId, b, actor) {
    const s = q('SELECT id FROM screenings WHERE id = ?').get(Number(screeningId)) || fail(404, 'screening não encontrado');
    const type = str(b.signal_type, 20) || null;
    if (type && !SIGNAL_TYPES[type]) fail(400, 'tipo de sinal inválido (vmix_call, srt, rtmp)');
    const url = str(b.signal_url, 500) || null;
    if (url && !type) fail(400, 'escolha o tipo do sinal');
    if (url && !SIGNAL_TYPES[type].test(url)) fail(400, `endereço não combina com o tipo ${type}`);
    const test = b.signal_test ?? 'nao_testado';
    if (!SIGNAL_TEST.includes(test)) fail(400, 'status do teste inválido');
    const row = { id: s.id, type, url, password: str(b.signal_password, 120) || null, tech: str(b.signal_tech, 120) || null, test, notes: str(b.signal_notes, 300) || null };
    q(`UPDATE screenings SET signal_type = :type, signal_url = :url, signal_password = :password, signal_tech = :tech,
      signal_test = :test, signal_notes = :notes WHERE id = :id`).run(row);
    store.audit(actor, 'signal.update', s.id, { type, test, url_set: !!url, password_set: !!row.password });
    return q('SELECT id, signal_type, signal_url, signal_password, signal_tech, signal_test, signal_notes FROM screenings WHERE id = ?').get(s.id);
  }

  // Overlay: um ponto por local com o jogo aberto, totais e top 5 cidades. Só números e lugares.
  function overlay(matchId, front) {
    const m = (matchId && store.getMatch(matchId)) || store.nextMatch(null, front);
    if (!m) return { match: null, totals: { confirmed: 0, checkins: 0, venues: 0, cities: 0 }, points: [], top_cities: [] };
    const rows = q(`SELECT round(v.lat, 3) AS lat, round(v.lng, 3) AS lng, v.city, v.uf,
        (SELECT COUNT(*) FROM rsvps r WHERE r.screening_id = s.id AND r.status = 'vou') AS confirmed,
        (SELECT COUNT(*) FROM checkins c WHERE c.screening_id = s.id) AS checkins
      FROM screenings s JOIN venues v ON v.id = s.venue_id
      WHERE s.match_id = ? AND s.host_confirmed = 1 AND v.status = 'aprovado'
        AND (',' || v.fronts || ',') LIKE ('%,' || (SELECT mo.front FROM matches mm JOIN modalities mo ON mo.id = mm.modality_id WHERE mm.id = s.match_id) || ',%')`).all(m.id);
    const cities = new Map();
    for (const r of rows) {
      const k = r.city + '|' + r.uf;
      const c = cities.get(k) || cities.set(k, { city: r.city, uf: r.uf, confirmed: 0, checkins: 0, venues: 0 }).get(k);
      c.confirmed += r.confirmed; c.checkins += r.checkins; c.venues++;
    }
    const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
    return {
      match: { id: m.id, front: m.front, modality: m.modality, championship: m.championship, stage: m.stage, opponent: m.opponent, best_of: m.best_of,
        start_utc: m.start_utc, status: m.status, tentative: m.tentative, result: m.result },
      totals: { confirmed: sum('confirmed'), checkins: sum('checkins'), venues: rows.length, cities: cities.size },
      points: rows.map(({ lat, lng, confirmed, checkins }) => ({ lat, lng, confirmed, checkins, live: m.status === 'ao_vivo' })),
      top_cities: [...cities.values()].sort((a, b) => b.confirmed - a.confirmed || b.checkins - a.checkins || a.city.localeCompare(b.city)).slice(0, 5),
    };
  }

  return { signalGrid, setSignal, overlay };
}

module.exports = { createBroadcast, SIGNAL_TYPES };
