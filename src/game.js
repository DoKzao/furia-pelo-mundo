'use strict';
// Lote 4B: temporadas, missões, palpites, níveis de local, sorteios, conversão em FURIA Cash e cards.
// Tudo derivado do ledger e das tabelas existentes; nada sai do sistema (sem integração externa).
const crypto = require('node:crypto');
const { ranking, findSeason } = require('./ranking');
const { fail, firstName, firstNameInitial, pubFanName, str } = require('./util');

const FRONTS = ['esports', 'futebol'];
const MISSION_TYPES = ['rsvp', 'checkin', 'invite', 'predict', 'predict_hit'];
const DEFAULT_MISSIONS = [
  { type: 'rsvp', goal: 1, points: 1 }, { type: 'checkin', goal: 1, points: 1 }, { type: 'invite', goal: 2, points: 5 },
  { type: 'predict', goal: 1, points: 1 }, { type: 'predict_hit', goal: 1, points: 3 },
];
const LEVELS = [['ouro', 'level_gold', 150], ['prata', 'level_silver', 50], ['bronze', 'level_bronze', 10]];
const AWARD_CATEGORIES = ['venue', 'city_total', 'city_prop', 'state', 'inviter'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Check-in válido = o lançamento de check-in dele não foi anulado.
const VALID_CHECKIN = "NOT EXISTS (SELECT 1 FROM points_ledger vl WHERE vl.reason = 'checkin' AND vl.ref = 'checkin:' || c.id AND vl.voided_at IS NOT NULL)";
const pubName = (f) => (f && f.show_in_rankings ? { name: pubFanName(f.name, f.nick), anonymous: false } : { name: null, anonymous: true });

const dateOrFail = (v, field) => {
  const s = str(v, 10);
  if (!DATE_RE.test(s) || Number.isNaN(Date.parse(s + 'T00:00:00Z'))) fail(400, `${field} inválida (AAAA-MM-DD)`);
  return s;
};
const intOrFail = (v, field, min, max) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) fail(400, `${field} inválido`);
  return n;
};

// Placar possível pelo formato do jogo: MDn = alguém chega a ceil(n/2) mapas; sem MD (futebol) = 0 a 9 gols.
function validScore(bestOf, furia, opp) {
  const f = Number(furia), o = Number(opp);
  if (!Number.isInteger(f) || !Number.isInteger(o) || f < 0 || o < 0) return false;
  const md = /^MD\s*(\d+)$/i.exec(String(bestOf || '').trim());
  if (!md) return f <= 9 && o <= 9;
  const n = Number(md[1]);
  if (n < 1 || n % 2 === 0) return f <= 9 && o <= 9;
  const win = (n + 1) / 2;
  return (f === win && o < win) || (o === win && f < win);
}
const outcome = (f, o) => Math.sign(f - o);

function createGame(ctx) {
  const { db, tx, audit, now, addPoints, settingInt, fanByToken, getMatch, nextMatch } = ctx;
  const q = (sql) => db.prepare(sql);
  const nowIso = () => new Date(now()).toISOString();
  const today = () => nowIso().slice(0, 10);
  const voidEntry = (id) => q('UPDATE points_ledger SET voided_at = ? WHERE id = ?').run(nowIso(), id);
  const frontOf = (matchId) => q('SELECT mo.front FROM matches m JOIN modalities mo ON mo.id = m.modality_id WHERE m.id = ?').get(Number(matchId))?.front;

  // ================= 1. temporadas =================
  const openSeason = (front) => findSeason(db, { front });
  const pubSeason = (s) => s && { id: s.id, name: s.name, front: s.front, start_date: s.start_date, end_date: s.end_date, status: s.status, closed_at: s.closed_at };
  const listSeasons = (front) => q(`SELECT * FROM seasons WHERE (? IS NULL OR front = ?) ORDER BY start_date DESC, id DESC`).all(front || null, front || null).map(pubSeason);

  function seasonFields(b, cur = {}) {
    const s = { ...cur };
    if (b.name !== undefined) s.name = str(b.name, 80);
    if (b.front !== undefined) { if (!FRONTS.includes(b.front)) fail(400, 'frente inválida'); s.front = b.front; }
    if (b.start_date !== undefined) s.start_date = dateOrFail(b.start_date, 'data de início');
    if (b.end_date !== undefined) s.end_date = dateOrFail(b.end_date, 'data de fim');
    if (!s.name || s.name.length < 2) fail(400, 'nome da temporada é obrigatório');
    if (!s.front || !s.start_date || !s.end_date) fail(400, 'frente, início e fim são obrigatórios');
    if (s.end_date < s.start_date) fail(400, 'o fim vem antes do início');
    return s;
  }
  function createSeason(b, actor) {
    const s = seasonFields(b);
    if (openSeason(s.front)) fail(409, 'já existe uma temporada aberta nesta frente; encerre-a antes');
    const { lastInsertRowid: id } = q('INSERT INTO seasons (name, front, start_date, end_date) VALUES (?, ?, ?, ?)').run(s.name, s.front, s.start_date, s.end_date);
    audit(actor, 'season.create', id, s);
    return pubSeason(q('SELECT * FROM seasons WHERE id = ?').get(id));
  }
  function updateSeason(id, b, actor) {
    const cur = q('SELECT * FROM seasons WHERE id = ?').get(Number(id)) || fail(404, 'temporada não encontrada');
    if (cur.status !== 'aberta') fail(409, 'temporada encerrada não pode ser editada');
    if (b.status !== undefined && b.status !== 'aberta') fail(400, 'para encerrar use o botão Encerrar');
    const s = seasonFields(b, cur);
    if (s.front !== cur.front && openSeason(s.front)) fail(409, 'já existe uma temporada aberta nesta frente');
    q('UPDATE seasons SET name = ?, front = ?, start_date = ?, end_date = ? WHERE id = ?').run(s.name, s.front, s.start_date, s.end_date, cur.id);
    audit(actor, 'season.update', cur.id, b);
    return pubSeason(q('SELECT * FROM seasons WHERE id = ?').get(cur.id));
  }
  // Encerrar grava o pódio (1º a 3º) de cada categoria e não apaga nada. Não há reabertura.
  function closeSeason(id, actor) {
    const s = q('SELECT * FROM seasons WHERE id = ?').get(Number(id)) || fail(404, 'temporada não encontrada');
    if (s.status !== 'aberta') fail(409, 'temporada já encerrada');
    const store = { db, pointsConfig: () => ({ ranking_min_checkins: settingInt('ranking_min_checkins', 5) }) };
    const top = (tab, mode = 'total') => ranking(store, { tab, mode, period: 'season', season: s.id, all: true, withIds: true }).rows.slice(0, 3);
    const venueId = q('SELECT id FROM venues WHERE slug = ?');
    const ins = q(`INSERT INTO season_awards (season_id, category, place, venue_id, fan_id, label, city, uf, score) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    return tx(() => {
      top('venues').forEach((r, i) => ins.run(s.id, 'venue', i + 1, venueId.get(r.slug)?.id ?? null, null, r.name, r.city, r.uf, r.checkins));
      top('cities').forEach((r, i) => ins.run(s.id, 'city_total', i + 1, null, null, r.city, r.city, r.uf, r.checkins));
      top('cities', 'prop').forEach((r, i) => ins.run(s.id, 'city_prop', i + 1, null, null, r.city, r.city, r.uf, r.checkins_per_100k));
      top('states').forEach((r, i) => ins.run(s.id, 'state', i + 1, null, null, r.uf, null, r.uf, r.checkins));
      top('inviters').forEach((r, i) => ins.run(s.id, 'inviter', i + 1, null, r.fan_id, null, null, null, r.checkins));
      q("UPDATE seasons SET status = 'encerrada', closed_at = ? WHERE id = ?").run(nowIso(), s.id);
      audit(actor, 'season.close', s.id, { awards: q('SELECT COUNT(*) AS n FROM season_awards WHERE season_id = ?').get(s.id).n });
      return { ...pubSeason(q('SELECT * FROM seasons WHERE id = ?').get(s.id)), podium: podium(s.id) };
    });
  }
  // Pódio público: torcedor só com primeiro nome (ou anônimo); local com slug para o link.
  function podium(seasonId) {
    const rows = q(`SELECT a.category, a.place, a.label, a.city, a.uf, a.score, v.slug, f.name AS fan_name, f.nick AS fan_nick, f.show_in_rankings
      FROM season_awards a LEFT JOIN venues v ON v.id = a.venue_id LEFT JOIN fans f ON f.id = a.fan_id
      WHERE a.season_id = ? ORDER BY a.category, a.place`).all(Number(seasonId));
    const out = Object.fromEntries(AWARD_CATEGORIES.map((c) => [c, []]));
    for (const { fan_name, fan_nick, show_in_rankings, ...r } of rows) {
      out[r.category].push(r.category === 'inviter' ? { ...r, ...pubName(fan_name ? { name: fan_name, nick: fan_nick, show_in_rankings } : null), city: null, uf: null } : r);
    }
    return out;
  }
  const publicSeasons = (front) => ({
    open: pubSeason(front ? openSeason(front) : null),
    closed: q(`SELECT * FROM seasons WHERE status = 'encerrada' AND (? IS NULL OR front = ?) ORDER BY end_date DESC, id DESC`)
      .all(front || null, front || null).map((s) => ({ ...pubSeason(s), podium: podium(s.id) })),
  });
  // Selos de troféu: local, cidade (total ou proporcional) e torcedor.
  const AWARD_SQL = `SELECT a.category, a.place, s.id AS season_id, s.name AS season, s.front FROM season_awards a JOIN seasons s ON s.id = a.season_id`;
  const venueAwards = (venueId) => q(`${AWARD_SQL} WHERE a.category = 'venue' AND a.venue_id = ? ORDER BY s.end_date DESC, a.place`).all(Number(venueId));
  const cityAwards = (city, uf) => q(`${AWARD_SQL} WHERE a.category IN ('city_total','city_prop') AND a.city = ? AND a.uf = ? ORDER BY s.end_date DESC, a.place`).all(city, uf);
  const fanAwards = (fanId) => q(`${AWARD_SQL} WHERE a.category = 'inviter' AND a.fan_id = ? ORDER BY s.end_date DESC, a.place`).all(Number(fanId));

  // ================= 2. missões =================
  const listMissions = (matchId, { activeOnly = false } = {}) => q(`SELECT id, match_id, type, goal, points, active FROM missions
    WHERE match_id = ? ${activeOnly ? 'AND active = 1' : ''} ORDER BY id`).all(Number(matchId)).map((m) => ({ ...m, active: !!m.active }));

  function missionFields(b, cur = {}) {
    const m = { ...cur };
    if (b.type !== undefined) { if (!MISSION_TYPES.includes(b.type)) fail(400, 'tipo de missão inválido'); m.type = b.type; }
    if (b.goal !== undefined) m.goal = intOrFail(b.goal, 'meta', 1, 100);
    if (b.points !== undefined) m.points = intOrFail(b.points, 'pontos', 0, 1000);
    if (b.active !== undefined) m.active = b.active ? 1 : 0;
    if (!m.type || m.points === undefined) fail(400, 'tipo e pontos são obrigatórios');
    if (m.type !== 'invite') m.goal = 1;
    return { goal: 1, active: 1, ...m };
  }
  function createMissions(matchId, list, actor) {
    const match = getMatch(matchId) || fail(404, 'jogo não encontrado');
    if (!Array.isArray(list) || !list.length) fail(400, 'informe ao menos uma missão');
    const out = tx(() => list.map((b) => {
      const m = missionFields(b);
      const { lastInsertRowid: id } = q('INSERT INTO missions (match_id, type, goal, points, active) VALUES (?, ?, ?, ?, ?)').run(match.id, m.type, m.goal, m.points, m.active);
      audit(actor, 'mission.create', id, { match_id: match.id, ...m });
      return id;
    }));
    syncMatch(match.id);
    return { created: out.length, missions: listMissions(match.id) };
  }
  function updateMission(id, b, actor) {
    const cur = q('SELECT * FROM missions WHERE id = ?').get(Number(id)) || fail(404, 'missão não encontrada');
    const m = missionFields(b, cur);
    q('UPDATE missions SET type = ?, goal = ?, points = ?, active = ? WHERE id = ?').run(m.type, m.goal, m.points, m.active, cur.id);
    audit(actor, 'mission.update', cur.id, b);
    syncMatch(cur.match_id);
    return listMissions(cur.match_id).find((x) => x.id === cur.id);
  }

  // Progresso calculado dos dados existentes (confirmação ativa, check-in válido, palpite, convidados com check-in).
  function progress(fanId, m) {
    const one = (sql, ...a) => (q(sql).get(...a) ? 1 : 0);
    switch (m.type) {
      case 'rsvp': return one("SELECT 1 FROM points_ledger WHERE fan_id = ? AND reason = 'rsvp' AND ref = ? AND voided_at IS NULL", fanId, `rsvp:${m.match_id}`);
      case 'checkin': return one(`SELECT 1 FROM checkins c WHERE c.fan_id = ? AND c.match_id = ? AND ${VALID_CHECKIN}`, fanId, m.match_id);
      case 'invite': return q(`SELECT COUNT(*) AS n FROM checkins c JOIN fans f ON f.id = c.fan_id WHERE f.invited_by = ? AND c.match_id = ? AND ${VALID_CHECKIN}`).get(fanId, m.match_id).n;
      case 'predict': return one('SELECT 1 FROM predictions WHERE fan_id = ? AND match_id = ?', fanId, m.match_id);
      case 'predict_hit': return one(`SELECT 1 FROM predictions p JOIN matches mt ON mt.id = p.match_id
        WHERE p.fan_id = ? AND p.match_id = ? AND mt.score_furia = p.furia AND mt.score_opp = p.opp`, fanId, m.match_id);
      default: return 0;
    }
  }
  // Credita uma vez (ref mission:<id> por torcedor); se o que sustentava sumiu, anula o lançamento.
  function syncFan(fanId, matchId) {
    if (!fanId || !matchId) return;
    for (const m of listMissions(matchId, { activeOnly: true })) {
      const done = progress(fanId, m) >= m.goal;
      const ref = `mission:${m.id}`;
      const active = q("SELECT id FROM points_ledger WHERE fan_id = ? AND reason = 'mission' AND ref = ? AND voided_at IS NULL").get(fanId, ref);
      if (done && !active) {
        const venue = q(`SELECT s.venue_id FROM checkins c JOIN screenings s ON s.id = c.screening_id WHERE c.fan_id = ? AND c.match_id = ?
          UNION ALL SELECT s.venue_id FROM rsvps r JOIN screenings s ON s.id = r.screening_id WHERE r.fan_id = ? AND r.match_id = ? LIMIT 1`).get(fanId, matchId, fanId, matchId);
        addPoints({ fanId, reason: 'mission', ref, matchId: Number(matchId), venueId: venue?.venue_id ?? null, value: m.points });
      } else if (!done && active) voidEntry(active.id);
    }
  }
  // Torcedor e quem o convidou (a missão "invite" do convidador depende do check-in do convidado).
  function syncFanAndInviter(fanId, matchId) {
    syncFan(fanId, matchId);
    const inv = q('SELECT invited_by FROM fans WHERE id = ?').get(fanId)?.invited_by;
    if (inv) syncFan(inv, matchId);
  }
  function syncMatch(matchId) {
    const ids = q(`SELECT fan_id FROM rsvps WHERE match_id = ? UNION SELECT fan_id FROM checkins WHERE match_id = ?
      UNION SELECT f.invited_by FROM checkins c JOIN fans f ON f.id = c.fan_id WHERE c.match_id = ? AND f.invited_by IS NOT NULL
      UNION SELECT fan_id FROM predictions WHERE match_id = ? UNION SELECT fan_id FROM points_ledger WHERE reason = 'mission' AND match_id = ?`)
      .all(matchId, matchId, matchId, matchId, matchId).map((r) => r.fan_id);
    tx(() => { for (const id of ids) syncFan(id, matchId); });
  }
  // Missões do jogo (padrão: próximo da frente). Com torcedor: progresso; sem: só a lista.
  function publicMissions({ matchId, front, token }) {
    const match = matchId ? getMatch(matchId) : nextMatch(null, front);
    if (!match) return { match: null, missions: [] };
    const fan = token ? fanByToken(token) : null;
    if (fan) return missionsFor(fan.id, match);
    return { match, missions: listMissions(match.id, { activeOnly: true }).map(({ active, match_id, ...m }) => m) };
  }

  // ================= 3. palpites =================
  const locked = (m) => m.status !== 'agendado' || now() >= Date.parse(m.start_utc);
  function predict(token, b) {
    const fan = fanByToken(token) || fail(401, 'faça seu cadastro (diga "Eu vou" num jogo) para dar palpite');
    const m = getMatch(b.match_id) || fail(404, 'jogo não encontrado');
    if (locked(m)) fail(409, 'palpites fechados: o jogo já começou');
    if (!validScore(m.best_of, b.furia, b.opp)) fail(400, 'placar impossível para este jogo');
    const t = nowIso();
    tx(() => {
      q(`INSERT INTO predictions (fan_id, match_id, furia, opp, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (fan_id, match_id) DO UPDATE SET furia = excluded.furia, opp = excluded.opp, updated_at = excluded.updated_at`)
        .run(fan.id, m.id, Number(b.furia), Number(b.opp), t, t);
      syncFan(fan.id, m.id);
    });
    return { ok: true, prediction: { match_id: m.id, furia: Number(b.furia), opp: Number(b.opp) }, aggregate: aggregate(m.id) };
  }
  // Anular o palpite (só antes do jogo): a missão "dar palpite" é anulada em cascata.
  function deletePrediction(token, matchId) {
    const fan = fanByToken(token) || fail(401, 'cadastro não encontrado');
    const m = getMatch(matchId) || fail(404, 'jogo não encontrado');
    if (locked(m)) fail(409, 'palpites fechados: o jogo já começou');
    tx(() => { q('DELETE FROM predictions WHERE fan_id = ? AND match_id = ?').run(fan.id, m.id); syncFan(fan.id, m.id); });
    return { ok: true };
  }
  // Público: só agregado (percentual em vitória da FURIA e placar mais votado). Nunca quem palpitou o quê.
  function aggregate(matchId) {
    const m = getMatch(matchId) || fail(404, 'jogo não encontrado');
    const total = q('SELECT COUNT(*) AS n FROM predictions WHERE match_id = ?').get(m.id).n;
    const wins = q('SELECT COUNT(*) AS n FROM predictions WHERE match_id = ? AND furia > opp').get(m.id).n;
    const top = q('SELECT furia, opp, COUNT(*) AS n FROM predictions WHERE match_id = ? GROUP BY furia, opp ORDER BY n DESC, furia DESC, opp LIMIT 1').get(m.id);
    return { match_id: m.id, best_of: m.best_of, locked: locked(m), total, win_pct: total ? Math.round((wins * 100) / total) : null, top: top || null,
      result: m.score_furia == null ? null : { furia: m.score_furia, opp: m.score_opp } };
  }
  // Resultado do jogo: refaz os lançamentos de palpite (anula os antigos, credita os novos) e as missões de acerto.
  function setResult(matchId, b, actor) {
    const m = q('SELECT * FROM matches WHERE id = ?').get(Number(matchId)) || fail(404, 'jogo não encontrado');
    if (!validScore(m.best_of, b.score_furia, b.score_opp)) fail(400, 'placar impossível para este jogo');
    const f = Number(b.score_furia), o = Number(b.score_opp);
    return tx(() => {
      q("UPDATE matches SET score_furia = ?, score_opp = ?, status = 'encerrado', result = ? WHERE id = ?").run(f, o, `${f}-${o}`, m.id);
      const old = q(`UPDATE points_ledger SET voided_at = ? WHERE match_id = ? AND reason IN ('prediction_winner','prediction_exact') AND voided_at IS NULL`).run(nowIso(), m.id).changes;
      let winners = 0, exact = 0;
      for (const p of q('SELECT * FROM predictions WHERE match_id = ?').all(m.id)) {
        if (outcome(p.furia, p.opp) !== outcome(f, o)) continue;
        addPoints({ fanId: p.fan_id, reason: 'prediction_winner', ref: `pred:${p.id}`, matchId: m.id }); winners++;
        if (p.furia === f && p.opp === o) { addPoints({ fanId: p.fan_id, reason: 'prediction_exact', ref: `pred:${p.id}`, matchId: m.id }); exact++; }
      }
      for (const p of q('SELECT fan_id FROM predictions WHERE match_id = ?').all(m.id)) syncFan(p.fan_id, m.id);
      audit(actor, 'match.result', m.id, { score_furia: f, score_opp: o, voided: old, winners, exact });
      return { ok: true, match_id: m.id, score_furia: f, score_opp: o, voided: old, winners, exact };
    });
  }

  // ================= 4. níveis de local =================
  // Check-ins válidos do local na temporada aberta da frente (ou no geral, sem temporada). Sem frente: geral, todas.
  // Lote 6F-1: check-in de entrada rápida (guest) não sobe o nível até a pessoa completar o cadastro.
  function levelCounts(front, venueId = null) {
    const season = front ? openSeason(front) : null;
    const rows = q(`SELECT s.venue_id, COUNT(*) AS n FROM checkins c JOIN screenings s ON s.id = c.screening_id
      JOIN matches m ON m.id = c.match_id JOIN modalities mo ON mo.id = m.modality_id
      WHERE ${VALID_CHECKIN} AND (? IS NULL OR mo.front = ?) AND (? IS NULL OR substr(c.at, 1, 10) BETWEEN ? AND ?) AND (? IS NULL OR s.venue_id = ?)
        AND NOT EXISTS (SELECT 1 FROM fans gf WHERE gf.id = c.fan_id AND gf.guest = 1)
      GROUP BY s.venue_id`).all(front || null, front || null, season?.start_date ?? null, season?.start_date ?? null, season?.end_date ?? null, venueId, venueId);
    return { season, counts: new Map(rows.map((r) => [r.venue_id, r.n])) };
  }
  const thresholds = () => LEVELS.map(([key, setting, def]) => ({ key, min: settingInt(setting, def) }));
  function levelOf(n, season = null) {
    const th = thresholds();
    const cur = th.find((l) => n >= l.min) || null;
    const next = [...th].reverse().find((l) => l.min > n) || null;
    return { level: cur?.key ?? null, checkins: n, next: next?.key ?? null, missing: next ? next.min - n : 0, season: season ? { id: season.id, name: season.name } : null };
  }
  function venueLevel(venueId, front) {
    const { season, counts } = levelCounts(front, venueId);
    return levelOf(counts.get(Number(venueId)) || 0, season);
  }
  // Para listas (mapa, cidade, ranking): função id -> nível com uma consulta só.
  function levelMap(front) {
    const { season, counts } = levelCounts(front);
    return (venueId) => levelOf(counts.get(venueId) || 0, season);
  }

  // ================= 5. sorteios =================
  function seasonOfMatch(m) {
    return q('SELECT * FROM seasons WHERE front = ? AND ? BETWEEN start_date AND end_date ORDER BY id DESC LIMIT 1').get(m.front, m.start_utc.slice(0, 10)) || null;
  }
  function createRaffle(b, actor) {
    const m = getMatch(b.match_id) || fail(404, 'jogo não encontrado');
    const count = intOrFail(b.count, 'quantidade de ganhadores', 1, 100);
    const venue = b.venue_id ? q('SELECT id FROM venues WHERE id = ?').get(Number(b.venue_id)) || fail(404, 'local não encontrado') : null;
    let pool = q(`SELECT DISTINCT c.fan_id FROM checkins c JOIN screenings s ON s.id = c.screening_id
      WHERE c.match_id = ? AND (? IS NULL OR s.venue_id = ?) AND ${VALID_CHECKIN} ORDER BY c.fan_id`).all(m.id, venue?.id ?? null, venue?.id ?? null).map((r) => r.fan_id);
    if (b.exclude_previous) {
      // Quem já ganhou sorteio na temporada do jogo (sem temporada: em qualquer sorteio da frente).
      const s = seasonOfMatch(m);
      const prev = new Set(q(`SELECT w.fan_id FROM raffle_winners w JOIN raffles r ON r.id = w.raffle_id JOIN matches mt ON mt.id = r.match_id
        JOIN modalities mo ON mo.id = mt.modality_id WHERE mo.front = ? AND (? IS NULL OR substr(mt.start_utc, 1, 10) BETWEEN ? AND ?)`)
        .all(m.front, s?.start_date ?? null, s?.start_date ?? null, s?.end_date ?? null).map((r) => r.fan_id));
      pool = pool.filter((id) => !prev.has(id));
    }
    if (!pool.length) fail(409, 'ninguém para sortear neste recorte');
    const participants = pool.length, winners = [];
    while (winners.length < count && pool.length) winners.push(pool.splice(crypto.randomInt(pool.length), 1)[0]);
    return tx(() => {
      const { lastInsertRowid: id } = q('INSERT INTO raffles (match_id, venue_id, winners_count, exclude_previous, participants, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(m.id, venue?.id ?? null, count, b.exclude_previous ? 1 : 0, participants, nowIso());
      winners.forEach((fanId, i) => q('INSERT INTO raffle_winners (raffle_id, fan_id, place) VALUES (?, ?, ?)').run(id, fanId, i + 1));
      audit(actor, 'raffle.create', id, { match_id: m.id, venue_id: venue?.id ?? null, count, exclude_previous: !!b.exclude_previous, participants, winners });
      return adminRaffle(id);
    });
  }
  const RAFFLE_COLS = `r.id, r.match_id, r.venue_id, r.winners_count, r.exclude_previous, r.participants, r.published, r.created_at,
    m.stage, m.opponent, m.start_utc, m.tentative, v.name AS venue`;
  const winnersOf = (id) => q(`SELECT w.place, f.id AS fan_id, f.name, f.whatsapp, f.city, f.uf, f.show_in_rankings,
      (SELECT v.name FROM checkins c JOIN screenings s ON s.id = c.screening_id JOIN venues v ON v.id = s.venue_id WHERE c.fan_id = f.id AND c.match_id = r.match_id) AS checkin_venue
    FROM raffle_winners w JOIN fans f ON f.id = w.fan_id JOIN raffles r ON r.id = w.raffle_id WHERE w.raffle_id = ? ORDER BY w.place`).all(Number(id));
  function adminRaffle(id) {
    const r = q(`SELECT ${RAFFLE_COLS} FROM raffles r LEFT JOIN matches m ON m.id = r.match_id LEFT JOIN venues v ON v.id = r.venue_id WHERE r.id = ?`).get(Number(id)) || fail(404, 'sorteio não encontrado');
    return { ...r, published: !!r.published, exclude_previous: !!r.exclude_previous, winners: winnersOf(r.id).map(({ show_in_rankings, ...w }) => w) };
  }
  const adminRaffles = () => q('SELECT id FROM raffles ORDER BY id DESC LIMIT 200').all().map((r) => adminRaffle(r.id));
  function publishRaffle(id, published, actor) {
    const r = q('UPDATE raffles SET published = ? WHERE id = ?').run(published ? 1 : 0, Number(id));
    if (!r.changes) fail(404, 'sorteio não encontrado');
    audit(actor, published ? 'raffle.publish' : 'raffle.unpublish', id);
    return adminRaffle(id);
  }
  const raffleCsv = (id) => adminRaffle(id).winners.map((w) => ({ posicao: w.place, nome: w.name, whatsapp: w.whatsapp, cidade: w.city, uf: w.uf, local_checkin: w.checkin_venue }));
  // Público (só publicado): primeiro nome + inicial do sobrenome e cidade. Oculto dos rankings = anônimo, sem cidade.
  function publicRaffle(id) {
    const r = q(`SELECT ${RAFFLE_COLS} FROM raffles r LEFT JOIN matches m ON m.id = r.match_id LEFT JOIN venues v ON v.id = r.venue_id WHERE r.id = ? AND r.published = 1`).get(Number(id));
    if (!r) return null;
    const { venue_id, published, exclude_previous, ...pub } = r;
    return { ...pub, winners: winnersOf(r.id).map((w) => (w.show_in_rankings
      ? { place: w.place, name: firstNameInitial(w.name), anonymous: false, city: w.city, uf: w.uf }
      : { place: w.place, name: null, anonymous: true, city: null, uf: null })) };
  }
  // Painel do Capitão: ganhadores que fizeram check-in no local dele (primeiro nome e inicial).
  const hostRaffles = (venueId) => q(`SELECT r.id, r.created_at, m.stage, m.opponent, m.start_utc, w.place, f.name
    FROM raffle_winners w JOIN raffles r ON r.id = w.raffle_id JOIN fans f ON f.id = w.fan_id LEFT JOIN matches m ON m.id = r.match_id
    WHERE EXISTS (SELECT 1 FROM checkins c JOIN screenings s ON s.id = c.screening_id WHERE c.fan_id = w.fan_id AND c.match_id = r.match_id AND s.venue_id = ?)
    ORDER BY r.id DESC, w.place LIMIT 100`).all(Number(venueId)).map(({ name, ...x }) => ({ ...x, name: firstNameInitial(name) }));

  // ================= 6. conversão em FURIA Cash (só planilha) =================
  function cashParams(b) {
    let front = b.front, start = b.start_date, end = b.end_date, seasonId = null;
    if (b.season_id) {
      const s = q('SELECT * FROM seasons WHERE id = ?').get(Number(b.season_id)) || fail(404, 'temporada não encontrada');
      ({ front, start_date: start, end_date: end } = s); seasonId = s.id;
    }
    if (!FRONTS.includes(front)) fail(400, 'frente inválida');
    start = dateOrFail(start, 'data de início'); end = dateOrFail(end, 'data de fim');
    if (end < start) fail(400, 'o fim vem antes do início');
    return { front, season_id: seasonId, start_date: start, end_date: end, rate: intOrFail(b.rate, 'taxa', 1, 1e6),
      min_points: intOrFail(b.min_points ?? 0, 'mínimo', 0, 1e7), cap: intOrFail(b.cap ?? 0, 'teto', 0, 1e7) };
  }
  // Lançamentos não anulados, ainda não usados, no intervalo e na frente. Teto: entram os mais antigos até caber.
  function cashCompute(p) {
    const entries = q(`SELECT l.id, l.fan_id, l.value, f.name, f.whatsapp FROM points_ledger l JOIN fans f ON f.id = l.fan_id
      JOIN matches m ON m.id = l.match_id JOIN modalities mo ON mo.id = m.modality_id
      WHERE l.voided_at IS NULL AND l.cash_round_id IS NULL AND l.value > 0 AND mo.front = ? AND substr(l.created_at, 1, 10) BETWEEN ? AND ?
      ORDER BY l.fan_id, l.id`).all(p.front, p.start_date, p.end_date);
    const byFan = new Map();
    for (const e of entries) {
      const f = byFan.get(e.fan_id) || byFan.set(e.fan_id, { fan_id: e.fan_id, name: e.name, whatsapp: e.whatsapp, points: 0, ids: [] }).get(e.fan_id);
      if (p.cap && f.points + e.value > p.cap) continue;
      f.points += e.value; f.ids.push(e.id);
    }
    const rows = [...byFan.values()].filter((f) => f.points >= p.min_points && f.points > 0)
      .map((f) => ({ ...f, value: Math.floor(f.points / p.rate) })).filter((f) => f.value > 0)
      .sort((a, b) => b.points - a.points || a.fan_id - b.fan_id);
    return { params: p, rows, total_points: rows.reduce((s, r) => s + r.points, 0), total_value: rows.reduce((s, r) => s + r.value, 0) };
  }
  function cashPreview(b) {
    const r = cashCompute(cashParams(b));
    return { ...r, rows: r.rows.map(({ ids, ...x }) => x) };
  }
  // Aprovar exige confirm: true. Marca os lançamentos (um lançamento nunca entra em duas rodadas).
  function cashApprove(b, actor) {
    if (b.confirm !== true) fail(400, 'confirme a aprovação da rodada');
    const p = cashParams(b);
    return tx(() => {
      const r = cashCompute(p);
      if (!r.rows.length) fail(409, 'nenhum torcedor elegível nesta rodada');
      const { lastInsertRowid: id } = q(`INSERT INTO cash_rounds (front, season_id, start_date, end_date, rate, min_points, cap, total_points, total_value, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(p.front, p.season_id, p.start_date, p.end_date, p.rate, p.min_points, p.cap, r.total_points, r.total_value, nowIso());
      const mark = q('UPDATE points_ledger SET cash_round_id = ? WHERE id = ? AND cash_round_id IS NULL');
      for (const f of r.rows) {
        q('INSERT INTO cash_round_items (round_id, fan_id, points, value) VALUES (?, ?, ?, ?)').run(id, f.fan_id, f.points, f.value);
        for (const lid of f.ids) if (!mark.run(id, lid).changes) fail(409, 'lançamento já usado em outra rodada');
      }
      audit(actor, 'cash.approve', id, { ...p, fans: r.rows.length, total_points: r.total_points, total_value: r.total_value });
      return cashRound(id);
    });
  }
  const cashRound = (id) => q('SELECT * FROM cash_rounds WHERE id = ?').get(Number(id)) || fail(404, 'rodada não encontrada');
  const cashRounds = () => q('SELECT r.*, (SELECT COUNT(*) FROM cash_round_items i WHERE i.round_id = r.id) AS fans FROM cash_rounds r ORDER BY r.id DESC').all();
  // Rodada aprovada é imutável: só pode ser marcada como "lançada".
  function cashUpdate(id, b, actor) {
    const r = cashRound(id);
    const keys = Object.keys(b || {});
    if (keys.some((k) => k !== 'status') || b.status !== 'lancada') fail(409, 'rodada aprovada não pode ser editada; só marcar como lançada');
    if (r.status === 'lancada') fail(409, 'rodada já marcada como lançada');
    q("UPDATE cash_rounds SET status = 'lancada', launched_at = ? WHERE id = ?").run(nowIso(), r.id);
    audit(actor, 'cash.launched', r.id);
    return cashRound(r.id);
  }
  const cashCsv = (id) => { cashRound(id); return q(`SELECT f.name AS nome, f.whatsapp, i.points AS pontos, i.value AS valor FROM cash_round_items i
    JOIN fans f ON f.id = i.fan_id WHERE i.round_id = ? ORDER BY i.points DESC`).all(Number(id)); };

  // ================= 7. cards do jogo =================
  const grantCard = ({ fanId, matchId, venueId, checkinId }) =>
    q('INSERT OR IGNORE INTO card_grants (fan_id, match_id, venue_id, checkin_id, created_at) VALUES (?, ?, ?, ?, ?)').run(fanId, matchId, venueId, checkinId, nowIso());
  const cardsCsv = (matchId) => q(`SELECT g.id, g.match_id, m.stage, m.opponent, v.name AS local, f.name AS nome, f.whatsapp, g.created_at, g.status
    FROM card_grants g JOIN fans f ON f.id = g.fan_id JOIN matches m ON m.id = g.match_id LEFT JOIN venues v ON v.id = g.venue_id
    WHERE g.status = 'pendente' AND (? IS NULL OR g.match_id = ?) ORDER BY g.match_id, g.id`).all(matchId ? Number(matchId) : null, matchId ? Number(matchId) : null);
  const cardsSummary = () => q(`SELECT g.match_id, m.stage, m.opponent, m.start_utc, SUM(g.status = 'pendente') AS pendentes, SUM(g.status = 'entregue') AS entregues
    FROM card_grants g JOIN matches m ON m.id = g.match_id GROUP BY g.match_id ORDER BY m.start_utc`).all();
  function deliverCards(matchId, actor) {
    const m = getMatch(matchId) || fail(404, 'jogo não encontrado');
    const r = q("UPDATE card_grants SET status = 'entregue', delivered_at = ? WHERE match_id = ? AND status = 'pendente'").run(nowIso(), m.id);
    audit(actor, 'cards.deliver', m.id, { delivered: r.changes });
    return { delivered: r.changes };
  }

  // ================= ganchos chamados pelo store =================
  function onCheckin({ fanId, matchId, venueId, checkinId }) {
    grantCard({ fanId, matchId, venueId, checkinId });
    syncFanAndInviter(fanId, matchId);
  }
  // Anulação de lançamento: check-in anulado tira o card pendente e refaz missões (dele e de quem o convidou).
  function onVoid(l) {
    if (l.reason === 'checkin' && /^checkin:\d+$/.test(l.ref || '')) {
      q("DELETE FROM card_grants WHERE checkin_id = ? AND status = 'pendente'").run(Number(l.ref.slice(8)));
      syncFanAndInviter(l.fan_id, l.match_id);
    } else if (l.reason === 'rsvp' && l.fan_id) syncFan(l.fan_id, l.match_id);
  }

  // Área do torcedor: troféus, palpites, missões do próximo jogo, conversões e cards.
  function meExtra(fan, front) {
    const next = nextMatch(null, front || null);
    return {
      awards: fanAwards(fan.id),
      predictions: q(`SELECT p.match_id, p.furia, p.opp, m.score_furia, m.score_opp FROM predictions p JOIN matches m ON m.id = p.match_id
        WHERE p.fan_id = ? ORDER BY m.start_utc`).all(fan.id),
      missions: next ? missionsFor(fan.id, next) : { match: null, missions: [] },
      cash: q(`SELECT r.created_at, r.status, i.points, i.value FROM cash_round_items i JOIN cash_rounds r ON r.id = i.round_id
        WHERE i.fan_id = ? ORDER BY r.id DESC`).all(fan.id),
      cards: q(`SELECT g.match_id, g.status, m.stage, m.opponent, m.start_utc, m.tentative FROM card_grants g JOIN matches m ON m.id = g.match_id
        WHERE g.fan_id = ? ORDER BY m.start_utc`).all(fan.id),
    };
  }
  function missionsFor(fanId, match) {
    return { match, missions: listMissions(match.id, { activeOnly: true }).map(({ active, match_id, ...m }) => ({ ...m,
      progress: Math.min(progress(fanId, { ...m, match_id }), m.goal),
      done: !!q("SELECT 1 FROM points_ledger WHERE fan_id = ? AND reason = 'mission' AND ref = ? AND voided_at IS NULL").get(fanId, `mission:${m.id}`) })) };
  }

  return {
    DEFAULT_MISSIONS, validScore,
    openSeason, listSeasons, createSeason, updateSeason, closeSeason, podium, publicSeasons, venueAwards, cityAwards, fanAwards,
    listMissions, createMissions, updateMission, syncFan, syncMatch, publicMissions, missionsFor,
    predict, deletePrediction, aggregate, setResult,
    venueLevel, levelMap, levelOf,
    createRaffle, adminRaffle, adminRaffles, publishRaffle, raffleCsv, publicRaffle, hostRaffles,
    cashPreview, cashApprove, cashRounds, cashRound, cashUpdate, cashCsv,
    cardsCsv, cardsSummary, deliverCards,
    onCheckin, onVoid, meExtra, today,
  };
}

module.exports = { createGame, validScore, MISSION_TYPES, DEFAULT_MISSIONS };
