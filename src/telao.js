'use strict';
// Lote 6F-2: telão da watch party (transmissão oficial em iframe + moldura), interação do público (reações e recados de quem fez
// check-in presencial), controle (admin ou link do evento), "Hora do sorteio" com roleta e prêmios (regra automática, estoque, entrega).
// Sorteio: ideia e estrutura do drawManicasRaffle (aniversário do Manicas): Fisher–Yates parcial com crypto.randomInt, ganhador decidido
// e gravado ANTES da animação, histórico da noite para excluir quem já ganhou. A roleta é só a figura (web/js/roleta.js).
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { fail, str, hashToken, randomToken, firstName, normalizePhone } = require('./util');
const { maskContacts, hasBlockedTerm } = require('./forum');
const { UFS } = require('./geo');
const Roleta = require('../web/js/roleta');

const CFG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'telao.json'), 'utf8'));
const FRAMES = ['fina', 'media', 'sem'];
const LINK_RE = /https?:|www\.|\b[\w-]+\.(com|net|org|gg|me|io|tv|ly|app|br)\b/i;
// Quem tem prêmio: "sorteado" em diante. "ausente" (não estava lá) e "cancelado" não contam como ganhador.
const WON = ['sorteado', 'dados_recebidos', 'enviado', 'voucher_entregue', 'concluido', 'nao_retirado'];
const WON_SQL = `(${WON.map((s) => `'${s}'`).join(',')})`;
const NEXT_STATUS = {
  sorteado: ['dados_recebidos', 'voucher_entregue', 'nao_retirado'], dados_recebidos: ['enviado', 'nao_retirado'],
  enviado: ['concluido'], voucher_entregue: ['concluido'], concluido: [], nao_retirado: [],
};
// Fim da animação no telão (3·2·1 + giro) e quanto o quadro final fica antes de voltar à transmissão.
const REVEAL_MS = Roleta.WHEEL_COUNT_MS + Roleta.WHEEL_FIRST_SPIN_MS;
const BOARD_MS = 8000;
const fold = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const BAD_WORDS = (CFG.palavroes || []).map((w) => new RegExp(`(^|[^a-z0-9])${fold(w)}($|[^a-z0-9])`));
const hasBadWord = (t) => BAD_WORDS.some((re) => re.test(fold(t))) || hasBlockedTerm(t);

// URL colada pelo admin → endereço do player. YouTube (watch/live/embed/youtu.be) → embed; Twitch (canal/vídeo) → player.twitch.tv com
// parent=<host do site>; Kick → player.kick.com; qualquer outro https:// vai direto no iframe. Não-https = null.
function embedUrl(raw, parentHost) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  const h = u.hostname.replace(/^(www\.|m\.)/, ''), parts = u.pathname.split('/').filter(Boolean);
  const yt = (id) => (/^[A-Za-z0-9_-]{6,20}$/.test(id || '') ? `https://www.youtube.com/embed/${id}?autoplay=1&playsinline=1&rel=0` : null);
  if (h === 'youtube.com' || h === 'youtube-nocookie.com') {
    const id = parts[0] === 'watch' ? u.searchParams.get('v') : ['live', 'embed', 'shorts'].includes(parts[0]) ? parts[1] : null;
    if (yt(id)) return yt(id);
  }
  if (h === 'youtu.be' && yt(parts[0])) return yt(parts[0]);
  const parent = `parent=${encodeURIComponent(parentHost || 'localhost')}`;
  if (h === 'twitch.tv' || h === 'player.twitch.tv') {
    const video = h === 'twitch.tv' ? (parts[0] === 'videos' ? parts[1] : null) : u.searchParams.get('video');
    const channel = h === 'twitch.tv' ? (parts[0] !== 'videos' ? parts[0] : null) : u.searchParams.get('channel');
    if (video && /^v?\d{1,15}$/.test(video)) return `https://player.twitch.tv/?video=${video.replace(/^v/, '')}&${parent}&autoplay=true`;
    if (channel && /^[A-Za-z0-9_]{2,30}$/.test(channel)) return `https://player.twitch.tv/?channel=${channel}&${parent}&autoplay=true`;
  }
  if (h === 'kick.com' && /^[A-Za-z0-9_-]{2,40}$/.test(parts[0] || '')) return `https://player.kick.com/${parts[0]}`;
  return u.href;
}
function streamOrFail(v) {
  const s = str(v, 500);
  if (!s) return null;
  if (!embedUrl(s)) fail(400, 'endereço da transmissão inválido (use https://)');
  return s;
}
// CPF com os dois dígitos verificadores.
function cpfOk(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  for (const k of [9, 10]) {
    let s = 0;
    for (let i = 0; i < k; i++) s += Number(d[i]) * (k + 1 - i);
    if (((s * 10) % 11) % 10 !== Number(d[k])) return false;
  }
  return true;
}
const label = (f) => `${firstName(f.name)}${f.nick ? ` (${f.nick})` : ''}`;

function createTelao({ store, publicUrl, checkinUrl }) {
  const { db, tx, audit, now, MATCH_COLS } = store;
  const q = (sql) => db.prepare(sql);
  const iso = (t = now()) => new Date(t).toISOString();
  const parentHost = (() => { try { return new URL(publicUrl).hostname; } catch { return 'localhost'; } })();

  // Prêmio padrão (regra do dono): Camisa oficial FURIA, 1 sorteio a cada 15 check-ins, até 10 por evento. Nasce sem estoque e sem
  // "Regras revisadas": o admin completa na aba Prêmios.
  if (!q('SELECT 1 FROM prizes LIMIT 1').get()) {
    const d = CFG.premio_padrao;
    q("INSERT INTO prizes (name, stock, origin, scope, delivery, rule_every, rule_max, created_at) VALUES (?, 0, 'furia', 'todas', ?, ?, ?, ?)")
      .run(d.name, d.delivery, d.rule_every, d.rule_max, iso());
  }

  // ---------- watch party ----------
  function screening(sid) {
    // MATCH_COLS primeiro: o `id` que vale é o da watch party (no node:sqlite, nome repetido = o último).
    return q(`SELECT ${MATCH_COLS}, s.id, s.venue_id, s.match_id, s.stream_url AS s_stream, m.stream_url AS m_stream, v.name AS venue, v.slug, v.is_demo,
        v.partner_decl, v.partner_decl_status
      FROM screenings s JOIN venues v ON v.id = s.venue_id JOIN matches m ON m.id = s.match_id JOIN modalities mo ON mo.id = m.modality_id
      WHERE s.id = ?`).get(Number(sid)) || fail(404, 'watch party não encontrada');
  }
  function state(sid) {
    q('INSERT OR IGNORE INTO telao_state (screening_id) VALUES (?)').run(sid);
    return q('SELECT * FROM telao_state WHERE screening_id = ?').get(sid);
  }
  const setState = (sid, fields) => {
    const keys = Object.keys(fields);
    q(`UPDATE telao_state SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE screening_id = ?`).run(...keys.map((k) => fields[k]), iso(), sid);
  };
  const checkins = (sid) => q('SELECT COUNT(*) AS n FROM checkins WHERE screening_id = ?').get(sid).n;
  const matchOut = (s) => ({ id: s.match_id, modality: s.modality, modality_short: s.modality_short, front: s.front, championship: s.championship, stage: s.stage,
    opponent: s.opponent, start_utc: s.start_utc, status: s.status, tentative: s.tentative, score_furia: s.score_furia, score_opp: s.score_opp });

  // ---------- acesso ao controle: admin (sessão) ou link do evento (token só daquele screening) ----------
  function control(sid, { admin, token }) {
    const s = screening(sid);
    if (admin) return { s, actor: 'admin' };
    if (!token) fail(401, 'link de acesso necessário');
    const l = q('SELECT * FROM telao_links WHERE token_hash = ?').get(hashToken(String(token))) || fail(401, 'link de acesso inválido');
    if (l.screening_id !== s.id) fail(403, 'este link é de outra watch party');
    if (l.expires_at < iso()) fail(401, 'link de acesso expirado');
    if (!l.used_at) {
      q('UPDATE telao_links SET used_at = ? WHERE id = ?').run(iso(), l.id);
      audit(`telao:${l.id}`, 'telao.link_use', s.id);
    }
    return { s, actor: `telao:${l.id}` };
  }
  // Link do evento: vale até 24 h (config) depois do jogo (fim = início + 3 h, a mesma janela do check-in).
  function createLink(sid, actor) {
    const s = screening(sid);
    const expires = Date.parse(s.start_utc) + (3 + Number(CFG.link_horas_depois || 24)) * 3600e3;
    if (expires < now()) fail(409, 'esta watch party já terminou');
    const token = randomToken(24);
    q('INSERT INTO telao_links (screening_id, token_hash, created_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?)').run(s.id, hashToken(token), actor, iso(expires), iso());
    audit(actor, 'telao.link', s.id, { expires_at: iso(expires) });
    return { screening_id: s.id, token, url: `${publicUrl}/telao/${s.id}/controle#k=${token}`, telao_url: `${publicUrl}/telao/${s.id}#k=${token}`, expires_at: iso(expires) };
  }
  // Quem gera pelo painel: o {lider}/anfitrião da Toca (jogo da Toca) ou o {lider} da comunidade que criou o evento (event_id).
  function hostLink(hostToken, b) {
    if (b.event_id) {
      const cap = store.torcidas.captainByToken(hostToken) || fail(401, 'link inválido ou revogado');
      const e = q("SELECT * FROM collective_events WHERE id = ? AND collective_id = ? AND status = 'publicado'").get(Number(b.event_id), cap.collective.id) || fail(404, 'evento não encontrado');
      if (!e.venue_id || !e.match_id) fail(409, 'o telão é para evento numa Toca, com jogo');
      const s = q('SELECT id FROM screenings WHERE venue_id = ? AND match_id = ?').get(e.venue_id, e.match_id) || fail(409, 'esta Toca não tem este jogo');
      return createLink(s.id, `captain:${cap.captain.id}`);
    }
    const v = store.hostVenue(hostToken);
    const s = q('SELECT id FROM screenings WHERE venue_id = ? AND match_id = ?').get(v.id, Number(b.match_id)) || fail(404, 'esta Toca não tem este jogo');
    return createLink(s.id, v.actor);
  }

  // ---------- prêmios liberados ----------
  const partnerOf = (s) => {
    if (s.partner_decl_status !== 'aprovado') return null;
    try { return JSON.parse(s.partner_decl).name || null; } catch { return null; }
  };
  function applies(p, s) {
    if (!p.active) return false;
    if (p.scope === 'lista') return String(p.venue_ids || '').split(',').map(Number).includes(s.venue_id);
    if (p.scope === 'parceiro') return !!partnerOf(s) && fold(partnerOf(s)) === fold(p.partner_name);
    return true;
  }
  // Regra automática: a cada N check-ins presenciais, 1 sorteio, até o máximo. Trava de compliance: em evento real só depois de "Regras
  // revisadas"; em Toca de exemplo (is_demo) dá para testar sem a trava.
  const released = (p, s, n) => (!p.rule_every || (!p.rules_reviewed_at && !s.is_demo) ? 0 : Math.min(p.rule_max ?? Infinity, Math.floor(n / p.rule_every)));
  const usedOf = (pid, sid) => q(`SELECT COUNT(*) AS n FROM prize_draws WHERE prize_id = ? AND screening_id = ? AND status IN ${WON_SQL}`).get(pid, sid).n;
  function prizesFor(s, n = checkins(s.id)) {
    return q('SELECT * FROM prizes WHERE active = 1 ORDER BY (origin = \'parceiro\') DESC, id').all().filter((p) => applies(p, s)).map((p) => {
      const rel = released(p, s, n), used = usedOf(p.id, s.id), locked = !!p.rule_every && !p.rules_reviewed_at && !s.is_demo;
      const atMax = p.rule_every && p.rule_max != null && Math.floor(n / p.rule_every) >= p.rule_max;
      return { id: p.id, name: p.name, photo: p.photo, delivery: p.delivery, sponsor: p.origin === 'parceiro' ? p.partner_name : null, stock: p.stock,
        every: p.rule_every, max: p.rule_max, released: rel, used, available: p.stock > 0 ? Math.max(0, rel - used) : 0, locked,
        next_in: p.rule_every && !atMax ? p.rule_every - (n % p.rule_every) : null };
    });
  }
  // "Faltam X check-ins para a próxima camisa": o prêmio da FURIA com regra; some no máximo, sem estoque ou com a trava.
  function faltam(s, n) {
    const p = prizesFor(s, n).find((x) => !x.sponsor && x.every && !x.locked && x.stock > 0 && x.next_in != null);
    if (!p) return null;
    return CFG.textos.faltam.replace('{n}', p.next_in).replace('{premio}', p.name.charAt(0).toLowerCase() + p.name.slice(1));
  }

  // ---------- sorteio ----------
  const drawRow = (id) => (id ? q('SELECT * FROM prize_draws WHERE id = ?').get(id) : null);
  const visible = (d) => !!d && !d.closed_at && (d.status === 'roleta' || (d.spin_at && now() < Date.parse(d.spin_at) + REVEAL_MS + Roleta.WHEEL_CELEBRATE_MS + BOARD_MS));
  // Elegíveis: check-in presencial NESTA watch party (inclui entrada rápida; acompanhante não tem check-in), menos quem já ganhou
  // qualquer prêmio nesta watch party (sempre) e menos quem foi marcado ausente nesta rodada (nas próximas rodadas pode voltar).
  function eligible(sid, exclude = []) {
    const out = q(`SELECT f.id, f.name, f.nick FROM checkins c JOIN fans f ON f.id = c.fan_id WHERE c.screening_id = ?1
      AND NOT EXISTS (SELECT 1 FROM prize_draws d WHERE d.screening_id = ?1 AND d.fan_id = f.id AND d.status IN ${WON_SQL}) ORDER BY c.id`).all(sid);
    return out.filter((f) => !exclude.includes(f.id));
  }
  function absentChain(d) {
    const ids = [];
    for (let x = d; x; x = drawRow(x.redraw_of)) for (const a of q('SELECT fan_id FROM prize_draw_absences WHERE draw_id = ?').all(x.id)) ids.push(a.fan_id);
    return ids;
  }
  function openDraw(auth, b) {
    const { s, actor } = auth;
    const st = state(s.id);
    if (visible(drawRow(st.draw_id))) fail(409, 'já tem um sorteio no telão');
    const p = prizesFor(s).find((x) => x.id === Number(b.prize_id)) || fail(404, 'este prêmio não vale nesta watch party');
    if (p.stock < 1) fail(409, 'prêmio sem estoque');
    if (p.available < 1) fail(409, p.locked ? 'prêmio aguardando "Regras revisadas" do admin' : 'nenhum sorteio liberado deste prêmio ainda');
    const people = eligible(s.id);
    if (!people.length) fail(409, 'ninguém elegível: só quem fez check-in presencial e ainda não ganhou nesta watch party');
    const pool = Roleta.pickWheelPool(people, [], `hype:${s.id}:${now()}`).map((f) => ({ id: f.id, label: label(f) }));
    return tx(() => {
      const { lastInsertRowid: id } = q(`INSERT INTO prize_draws (prize_id, screening_id, status, pool, eligible, opened_by, shown_at, updated_at)
        VALUES (?, ?, 'roleta', ?, ?, ?, ?, ?)`).run(p.id, s.id, JSON.stringify(pool), people.length, actor, iso(), iso());
      setState(s.id, { draw_id: Number(id) });
      audit(actor, 'telao.hora_sorteio', s.id, { draw: Number(id), prize: p.id, eligible: people.length });
      return drawOut(drawRow(Number(id)), true);
    });
  }
  // "Girar": o ganhador sai AQUI (crypto.randomInt) e é gravado antes de o telão mostrar a animação.
  function spin(auth) {
    const { s, actor } = auth;
    const d = drawRow(state(s.id).draw_id);
    if (!d || d.closed_at || d.status !== 'roleta') fail(409, 'aperte "Hora do sorteio" antes de girar');
    const prize = q('SELECT * FROM prizes WHERE id = ?').get(d.prize_id);
    if (prize.stock < 1) fail(409, 'prêmio sem estoque');
    const people = eligible(s.id, absentChain(d));
    if (!people.length) fail(409, 'ninguém elegível para esta rodada');
    const bag = people.slice(), n = 1;
    for (let i = 0; i < n; i++) { const j = i + crypto.randomInt(bag.length - i); [bag[i], bag[j]] = [bag[j], bag[i]]; }
    const winner = bag[0];
    const wheel = Roleta.pickWheelPool(people, [winner.id], `draw:${d.id}`).map((f) => ({ id: f.id, label: label(f) }));
    return tx(() => {
      q(`UPDATE prize_draws SET fan_id = ?, status = 'sorteado', pool = ?, slot = ?, eligible = ?, drawn_by = ?, spin_at = ?, updated_at = ? WHERE id = ?`)
        .run(winner.id, JSON.stringify(wheel), wheel.findIndex((x) => x.id === winner.id), people.length, actor, iso(), iso(), d.id);
      q('UPDATE prizes SET stock = stock - 1 WHERE id = ?').run(prize.id);
      audit(actor, 'prize.draw', d.id, { screening: s.id, prize: prize.id, fan: winner.id, eligible: people.length });
      return drawOut(drawRow(d.id), true);
    });
  }
  // "Ganhador não está aqui → sortear de novo": registra a ausência (não conta como ganhador; o estoque volta) e sorteia na hora.
  function absent(auth) {
    const { s, actor } = auth;
    const d = drawRow(state(s.id).draw_id);
    if (!d || d.status !== 'sorteado' || !d.spin_at) fail(409, 'não há ganhador para marcar como ausente');
    return tx(() => {
      q('INSERT INTO prize_draw_absences (draw_id, fan_id, at, by) VALUES (?, ?, ?, ?)').run(d.id, d.fan_id, iso(), actor);
      q("UPDATE prize_draws SET status = 'ausente', closed_at = ?, updated_at = ? WHERE id = ?").run(iso(), iso(), d.id);
      q('UPDATE prizes SET stock = stock + 1 WHERE id = ?').run(d.prize_id);
      audit(actor, 'prize.absent', d.id, { screening: s.id, fan: d.fan_id });
      const { lastInsertRowid: id } = q(`INSERT INTO prize_draws (prize_id, screening_id, status, pool, eligible, redraw_of, opened_by, shown_at, updated_at)
        VALUES (?, ?, 'roleta', ?, ?, ?, ?, ?, ?)`).run(d.prize_id, s.id, d.pool, d.eligible, d.id, actor, iso(), iso());
      setState(s.id, { draw_id: Number(id) });
      return spin(auth);
    });
  }
  // "Voltar à transmissão": tira a roleta do telão (sem girar = cancelado; nada muda no estoque).
  function closeDraw(auth) {
    const { s, actor } = auth;
    const d = drawRow(state(s.id).draw_id);
    if (!d || d.closed_at) return { ok: true };
    q(`UPDATE prize_draws SET closed_at = ?, status = CASE status WHEN 'roleta' THEN 'cancelado' ELSE status END, updated_at = ? WHERE id = ?`).run(iso(), iso(), d.id);
    audit(actor, 'telao.sorteio_fechar', s.id, { draw: d.id });
    return { ok: true };
  }
  // Roleta no telão: só primeiro nome + nick. O controle (full) vê nome completo e WhatsApp para avisar; endereço nunca.
  function drawOut(d, full = false) {
    if (!d) return null;
    const p = q('SELECT name, origin, partner_name FROM prizes WHERE id = ?').get(d.prize_id);
    const pool = JSON.parse(d.pool || '[]');
    const out = { id: d.id, status: d.status, prize: p.name, sponsor: p.origin === 'parceiro' ? p.partner_name : null, pool: pool.map((x) => x.label), poolCount: d.eligible ?? pool.length,
      count: 1, shownAt: d.shown_at, spinAt: d.spin_at, winners: d.spin_at && d.fan_id && pool[d.slot] ? [{ name: pool[d.slot].label, slot: d.slot }] : [], visible: visible(d), closed: !!d.closed_at };
    if (full && d.fan_id && d.spin_at) {
      const f = q('SELECT name, nick, whatsapp, guest FROM fans WHERE id = ?').get(d.fan_id);
      out.winner = f ? { name: f.name, nick: f.nick || '', whatsapp: f.whatsapp || '', guest: !!f.guest, data_received: !!q('SELECT 1 FROM prize_addresses WHERE draw_id = ?').get(d.id) } : null;
    }
    return out;
  }

  // ---------- telão (tela) e controle ----------
  function screen(auth, since) {
    const { s } = auth;
    const st = state(s.id), n = checkins(s.id), stream = s.s_stream || s.m_stream;
    // Reações novas desde a última leitura (`since` = último id visto); a primeira leitura (sem `since`) só devolve o último id.
    const after = since == null || since === '' ? null : Math.max(0, Number(since) || 0);
    const lastId = q('SELECT MAX(id) AS id FROM telao_reactions WHERE screening_id = ?').get(s.id).id || 0;
    const reactions = after != null ? q(`SELECT emoji, COUNT(*) AS n FROM telao_reactions WHERE screening_id = ? AND id > ? AND at > ? GROUP BY emoji ORDER BY n DESC`)
      .all(s.id, after, iso(now() - 30e3)) : [];
    const messages = q(`SELECT m.id, m.text, f.name, f.nick FROM telao_messages m JOIN fans f ON f.id = m.fan_id
      WHERE m.screening_id = ? AND m.status = 'aprovado' ORDER BY m.id DESC LIMIT 20`).all(s.id).map((m) => ({ id: m.id, text: m.text, name: label(m) }));
    const d = drawRow(st.draw_id);
    return { now: iso(), screening_id: s.id, venue: s.venue, match: matchOut(s), frame: st.frame, reactions_on: !!st.reactions_on,
      stream: stream ? embedUrl(stream, parentHost) : null, checkins: n, qr: checkinUrl(s.id), qr_big: !!st.qr_big_until && st.qr_big_until > iso(),
      faltam: faltam(s, n), messages, reactions: { items: reactions, last: lastId }, raffle: visible(d) ? drawOut(d) : null,
      textos: CFG.textos, polling_s: CFG.polling_s, recado_tempo_s: CFG.recado_tempo_s };
  }
  function controlState(auth) {
    const { s } = auth;
    const st = state(s.id), n = checkins(s.id);
    const pending = q(`SELECT m.id, m.text, m.created_at, f.name, f.nick FROM telao_messages m JOIN fans f ON f.id = m.fan_id
      WHERE m.screening_id = ? AND m.status = 'pendente' ORDER BY m.id`).all(s.id).map((m) => ({ id: m.id, text: m.text, at: m.created_at, name: label(m) }));
    const approved = q("SELECT COUNT(*) AS n FROM telao_messages WHERE screening_id = ? AND status = 'aprovado'").get(s.id).n;
    const won = q(`SELECT d.id FROM prize_draws d WHERE d.screening_id = ? AND d.status IN ${WON_SQL} ORDER BY d.id`).all(s.id).map((x) => drawOut(drawRow(x.id), true));
    return { screening_id: s.id, venue: s.venue, slug: s.slug, match: matchOut(s), stream_url: s.s_stream || '', match_stream_url: s.m_stream || '',
      stream_ok: !!(s.s_stream || s.m_stream), frame: st.frame, auto_approve: !!st.auto_approve, reactions_on: !!st.reactions_on, checkins: n,
      qr_big_until: st.qr_big_until, pending, approved, prizes: prizesFor(s, n), draw: drawOut(drawRow(st.draw_id), true), winners: won, textos: CFG.textos };
  }
  function setControl(auth, b) {
    const { s, actor } = auth;
    state(s.id);
    const f = {};
    if (b.frame !== undefined) { if (!FRAMES.includes(b.frame)) fail(400, 'moldura inválida (fina, media, sem)'); f.frame = b.frame; }
    if (b.auto_approve !== undefined) f.auto_approve = b.auto_approve === true ? 1 : 0;
    if (b.reactions_on !== undefined) f.reactions_on = b.reactions_on === true ? 1 : 0;
    if (b.stream_url !== undefined) q('UPDATE screenings SET stream_url = ? WHERE id = ?').run(streamOrFail(b.stream_url), s.id);
    if (Object.keys(f).length) setState(s.id, f);
    audit(actor, 'telao.config', s.id, { ...f, ...(b.stream_url !== undefined ? { stream_url: !!b.stream_url } : {}) });
    return controlState({ ...auth, s: screening(s.id) });
  }
  function bigQr(auth) {
    const { s, actor } = auth;
    state(s.id);
    setState(s.id, { qr_big_until: iso(now() + Number(CFG.qr_grande_s || 20) * 1000) });
    audit(actor, 'telao.qr_grande', s.id);
    return { ok: true };
  }
  function decideMessage(auth, id, status) {
    const { s, actor } = auth;
    if (!['aprovado', 'recusado'].includes(status)) fail(400, 'status inválido');
    const m = q('SELECT id FROM telao_messages WHERE id = ? AND screening_id = ?').get(Number(id), s.id) || fail(404, 'recado não encontrado');
    q('UPDATE telao_messages SET status = ?, decided_at = ? WHERE id = ?').run(status, iso(), m.id);
    audit(actor, 'telao.recado', m.id, { status });
    return { ok: true };
  }

  // ---------- público: só quem fez check-in presencial nesta watch party ----------
  function fanIn(sid, token) {
    const fan = store.fanByToken(token) || fail(401, 'faça o check-in presencial para participar');
    const s = screening(sid);
    const ck = q('SELECT at FROM checkins WHERE fan_id = ? AND screening_id = ?').get(fan.id, s.id);
    return { fan, s, ck };
  }
  const revealed = (d) => d.spin_at && Date.parse(d.spin_at) + REVEAL_MS <= now();
  function fanState(sid, token) {
    const { fan, s, ck } = fanIn(sid, token);
    if (!ck) return { checked_in: false };
    const st = state(s.id), d = drawRow(st.draw_id);
    const live = visible(d) && (d.status === 'roleta' || !revealed(d));
    const w = q(`SELECT d.id, d.spin_at, p.name, p.delivery FROM prize_draws d JOIN prizes p ON p.id = d.prize_id
      WHERE d.screening_id = ? AND d.fan_id = ? AND d.status IN ${WON_SQL} ORDER BY d.id DESC LIMIT 1`).get(s.id, fan.id);
    return { checked_in: true, reactions_on: !!st.reactions_on, emojis: CFG.reacoes, recado_max: CFG.recado_max,
      raffle_hour: live ? { prize: q('SELECT name FROM prizes WHERE id = ?').get(d.prize_id).name } : null,
      won: w && revealed(w) ? { id: w.id, prize: w.name, delivery: w.delivery } : null };
  }
  function react(sid, token, b) {
    const { fan, s, ck } = fanIn(sid, token);
    if (!ck) fail(403, 'só quem fez check-in presencial nesta watch party');
    if (!state(s.id).reactions_on) fail(409, 'reações desligadas agora');
    if (!CFG.reacoes.includes(b.emoji)) fail(400, 'reação inválida');
    const last = q('SELECT at FROM telao_reactions WHERE fan_id = ? AND screening_id = ? ORDER BY id DESC LIMIT 1').get(fan.id, s.id);
    if (last && now() - Date.parse(last.at) < CFG.reacao_intervalo_s * 1000) fail(429, `uma reação a cada ${CFG.reacao_intervalo_s} s`);
    q('INSERT INTO telao_reactions (screening_id, fan_id, emoji, at) VALUES (?, ?, ?, ?)').run(s.id, fan.id, b.emoji, iso());
    return { ok: true };
  }
  function message(sid, token, b) {
    const { fan, s, ck } = fanIn(sid, token);
    if (!ck) fail(403, 'só quem fez check-in presencial nesta watch party');
    const text = str(b.text, 400).replace(/\s+/g, ' ').trim();
    if (text.length < 2) fail(400, 'escreva o recado');
    if (text.length > CFG.recado_max) fail(400, `recado: até ${CFG.recado_max} caracteres`);
    if (maskContacts(text).masked || LINK_RE.test(text)) fail(400, 'recado não pode ter telefone, e-mail ou link');
    if (hasBadWord(text)) fail(400, 'recado com palavra bloqueada');
    const last = q('SELECT created_at FROM telao_messages WHERE fan_id = ? AND screening_id = ? ORDER BY id DESC LIMIT 1').get(fan.id, s.id);
    if (last && now() - Date.parse(last.created_at) < CFG.recado_intervalo_s * 1000) fail(429, `um recado a cada ${CFG.recado_intervalo_s} s`);
    const status = state(s.id).auto_approve ? 'aprovado' : 'pendente';
    q('INSERT INTO telao_messages (screening_id, fan_id, text, status, created_at, decided_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(s.id, fan.id, text, status, iso(), status === 'aprovado' ? iso() : null);
    return { ok: true, status };
  }

  // ---------- entrega: correio (endereço) ou voucher; prazo de 7 dias (config) ----------
  const deadlineOf = (d) => iso(Date.parse(d.spin_at) + Number(CFG.premio_prazo_dias || 7) * 86400e3);
  // Passou o prazo sem os dados (correio sem endereço; ou ganhador da entrada rápida que não completou o cadastro): "não retirado", estoque volta.
  function expireUnclaimed() {
    const late = q(`SELECT d.id, d.prize_id FROM prize_draws d JOIN prizes p ON p.id = d.prize_id LEFT JOIN fans f ON f.id = d.fan_id
      WHERE d.status = 'sorteado' AND d.spin_at < ? AND (p.delivery = 'correio' OR f.guest = 1 OR f.id IS NULL)`).all(iso(now() - Number(CFG.premio_prazo_dias || 7) * 86400e3));
    for (const d of late) {
      tx(() => {
        q("UPDATE prize_draws SET status = 'nao_retirado', updated_at = ? WHERE id = ?").run(iso(), d.id);
        q('UPDATE prizes SET stock = stock + 1 WHERE id = ?').run(d.prize_id);
        audit('system', 'prize.expired', d.id);
      });
    }
  }
  function myPrizes(token) {
    const fan = store.fanByToken(token) || fail(404, 'cadastro não encontrado');
    expireUnclaimed();
    return q(`SELECT d.*, p.name AS prize, p.photo, p.delivery, p.terms, p.origin, p.partner_name, v.name AS venue, v.slug, m.opponent, m.stage, m.start_utc
      FROM prize_draws d JOIN prizes p ON p.id = d.prize_id JOIN screenings s ON s.id = d.screening_id JOIN venues v ON v.id = s.venue_id JOIN matches m ON m.id = s.match_id
      WHERE d.fan_id = ? AND d.status IN ${WON_SQL} ORDER BY d.id DESC`).all(fan.id).filter(revealed).map((d) => ({
      id: d.id, prize: d.prize, photo: d.photo, delivery: d.delivery, terms: d.terms || '', sponsor: d.origin === 'parceiro' ? d.partner_name : null, status: d.status,
      venue: d.venue, slug: d.slug, match: { opponent: d.opponent, stage: d.stage, start_utc: d.start_utc }, drawn_at: d.spin_at, deadline: deadlineOf(d),
      needs_complete: !!fan.guest && d.status === 'sorteado', needs_address: d.delivery === 'correio' && d.status === 'sorteado',
      voucher_code: d.delivery === 'voucher' && !fan.guest ? d.voucher_code || null : null, tracking: d.tracking || null }));
  }
  function submitAddress(token, drawId, b) {
    const fan = store.fanByToken(token) || fail(401, 'cadastro não encontrado neste aparelho');
    expireUnclaimed();
    const d = q(`SELECT d.*, p.delivery, p.name AS prize FROM prize_draws d JOIN prizes p ON p.id = d.prize_id WHERE d.id = ? AND d.fan_id = ? AND d.status IN ${WON_SQL}`)
      .get(Number(drawId), fan.id) || fail(404, 'prêmio não encontrado');
    if (d.delivery !== 'correio') fail(409, 'este prêmio é por voucher: não precisa de endereço');
    if (d.status === 'nao_retirado') fail(409, 'o prazo para preencher terminou');
    if (d.status !== 'sorteado') fail(409, 'os dados de entrega já foram recebidos');
    if (fan.guest) fail(409, CFG.textos.completar);
    const t = (k, max, field, min = 1) => { const v = str(b[k], max + 1).replace(/\s+/g, ' ').trim(); if (v.length < min || v.length > max) fail(400, `${field} inválido`); return v; };
    const full = t('full_name', 120, 'nome completo', 5);
    if (full.split(' ').length < 2) fail(400, 'nome completo: nome e sobrenome');
    const cpf = String(b.cpf || '').replace(/\D/g, '');
    if (!cpfOk(cpf)) fail(400, 'CPF inválido');
    const cep = String(b.cep || '').replace(/\D/g, '');
    if (!/^\d{8}$/.test(cep) || /^0{8}$/.test(cep)) fail(400, 'CEP inválido');
    const uf = String(b.uf || '').toUpperCase();
    if (!UFS.includes(uf)) fail(400, 'UF inválida');
    const phone = normalizePhone(b.whatsapp) || fail(400, 'WhatsApp inválido');
    const size = b.size ? String(b.size).toUpperCase() : null;
    if (size && !CFG.tamanhos.includes(size)) fail(400, 'tamanho inválido');
    if (/camisa/i.test(d.prize) && !size) fail(400, 'escolha o tamanho da camisa');
    tx(() => {
      q(`INSERT INTO prize_addresses (draw_id, full_name, cpf, cep, street, number, complement, district, city, uf, whatsapp, size, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(d.id, full, cpf, cep, t('street', 120, 'rua'), t('number', 12, 'número'), str(b.complement, 80) || null,
        t('district', 80, 'bairro'), t('city', 80, 'cidade', 2), uf, phone, size, iso());
      q("UPDATE prize_draws SET status = 'dados_recebidos', updated_at = ? WHERE id = ?").run(iso(), d.id);
      audit('fan', 'prize.address', d.id);
    });
    return { ok: true, status: 'dados_recebidos' };
  }

  // ---------- admin: prêmios, sorteios (validação), relatório e CSV ----------
  function prizeFields(b, base = {}) {
    const p = { ...base };
    if (b.name !== undefined) { p.name = str(b.name, 81).replace(/\s+/g, ' '); if (p.name.length < 2 || p.name.length > 80) fail(400, 'nome do prêmio: de 2 a 80 caracteres'); }
    if (b.stock !== undefined) { p.stock = Number(b.stock); if (!Number.isInteger(p.stock) || p.stock < 0 || p.stock > 100000) fail(400, 'estoque inválido'); }
    if (b.origin !== undefined) { if (!['furia', 'parceiro'].includes(b.origin)) fail(400, 'origem inválida'); p.origin = b.origin; }
    if (b.partner_name !== undefined) p.partner_name = str(b.partner_name, 80) || null;
    if (b.scope !== undefined) { if (!['todas', 'lista', 'parceiro'].includes(b.scope)) fail(400, 'onde vale: todas, lista ou parceiro'); p.scope = b.scope; }
    if (b.venues !== undefined) {
      const list = (Array.isArray(b.venues) ? b.venues : String(b.venues || '').split(',')).map((x) => String(x).trim()).filter(Boolean);
      p.venue_ids = list.map((x) => (q('SELECT id FROM venues WHERE id = ? OR slug = ?').get(Number(x) || 0, x) || fail(400, `Toca não encontrada: ${x}`)).id).join(',') || null;
    }
    if (b.delivery !== undefined) { if (!['correio', 'voucher'].includes(b.delivery)) fail(400, 'entrega: correio ou voucher'); p.delivery = b.delivery; }
    if (b.terms !== undefined) p.terms = str(b.terms, 500) || null;
    if (b.active !== undefined) p.active = b.active === true ? 1 : 0;
    if (b.rule_every !== undefined) { p.rule_every = b.rule_every === null || b.rule_every === '' ? null : Number(b.rule_every); if (p.rule_every !== null && (!Number.isInteger(p.rule_every) || p.rule_every < 1)) fail(400, 'regra: N inválido'); }
    if (b.rule_max !== undefined) { p.rule_max = b.rule_max === null || b.rule_max === '' ? null : Number(b.rule_max); if (p.rule_max !== null && (!Number.isInteger(p.rule_max) || p.rule_max < 1)) fail(400, 'regra: máximo inválido'); }
    if (p.origin === 'parceiro') {
      if (!p.partner_name) fail(400, 'prêmio de parceiro: informe o parceiro');
      const ok = q("SELECT partner_decl FROM venues WHERE partner_decl_status = 'aprovado' AND status = 'aprovado'").all()
        .some((v) => { try { return fold(JSON.parse(v.partner_decl).name) === fold(p.partner_name); } catch { return false; } });
      if (!ok) fail(400, 'parceiro sem aprovação em nenhuma Toca');
      p.scope = 'parceiro';
    } else if (p.scope === 'parceiro') fail(400, '"só as Tocas do parceiro" é para prêmio de parceiro');
    if (!p.name) fail(400, 'nome do prêmio é obrigatório');
    return p;
  }
  const COLS = ['name', 'photo', 'stock', 'origin', 'partner_name', 'scope', 'venue_ids', 'delivery', 'terms', 'active', 'rule_every', 'rule_max'];
  const prizeOut = (p) => ({ ...p, active: !!p.active, rules_reviewed: !!p.rules_reviewed_at,
    venues: p.venue_ids ? p.venue_ids.split(',').map((id) => q('SELECT slug FROM venues WHERE id = ?').get(Number(id))?.slug).filter(Boolean) : [],
    drawn: q(`SELECT COUNT(*) AS n FROM prize_draws WHERE prize_id = ? AND status IN ${WON_SQL}`).get(p.id).n });
  const adminPrizes = () => q('SELECT * FROM prizes ORDER BY active DESC, id').all().map(prizeOut);
  function createPrize(b, actor) {
    const p = prizeFields(b, { stock: 0, origin: 'furia', scope: 'todas', delivery: 'correio', active: 1, rule_every: null, rule_max: null, photo: b.photo || null });
    const { lastInsertRowid: id } = q(`INSERT INTO prizes (${COLS.join(', ')}, created_at) VALUES (${COLS.map(() => '?').join(', ')}, ?)`).run(...COLS.map((k) => p[k] ?? null), iso());
    audit(actor, 'prize.create', id, { name: p.name, stock: p.stock, origin: p.origin, rule_every: p.rule_every, rule_max: p.rule_max });
    return prizeOut(q('SELECT * FROM prizes WHERE id = ?').get(id));
  }
  function updatePrize(id, b, actor) {
    const cur = q('SELECT * FROM prizes WHERE id = ?').get(Number(id)) || fail(404, 'prêmio não encontrado');
    const p = prizeFields(b, cur);
    if (b.photo !== undefined) p.photo = b.photo || null;
    q(`UPDATE prizes SET ${COLS.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...COLS.map((k) => p[k] ?? null), cur.id);
    if (b.rules_reviewed !== undefined) {
      q('UPDATE prizes SET rules_reviewed_at = ? WHERE id = ?').run(b.rules_reviewed === true ? iso() : null, cur.id);
      audit(actor, 'prize.rules_reviewed', cur.id, { reviewed: b.rules_reviewed === true });
    }
    audit(actor, 'prize.update', cur.id, Object.fromEntries(Object.keys(b).filter((k) => k !== 'photo').map((k) => [k, b[k]])));
    return prizeOut(q('SELECT * FROM prizes WHERE id = ?').get(cur.id));
  }
  function adminDraws(f = {}) {
    expireUnclaimed();
    const w = [], a = [];
    if (f.screening) { w.push('d.screening_id = ?'); a.push(Number(f.screening)); }
    if (f.venue) { w.push('(v.slug = ? OR v.id = ?)'); a.push(String(f.venue), Number(f.venue) || 0); }
    if (f.prize) { w.push('d.prize_id = ?'); a.push(Number(f.prize)); }
    if (f.partner) { w.push("p.origin = 'parceiro' AND lower(p.partner_name) = lower(?)"); a.push(String(f.partner)); }
    if (f.status) { w.push('d.status = ?'); a.push(String(f.status)); }
    return q(`SELECT d.id, d.status, d.screening_id, d.spin_at, d.shown_at, d.opened_by, d.drawn_by, d.eligible, d.tracking, d.voucher_code, d.redraw_of,
        p.id AS prize_id, p.name AS prize, p.delivery, p.origin, p.partner_name, v.name AS venue, v.slug, m.id AS match_id, m.opponent, m.stage, m.start_utc,
        f.name AS winner, f.nick, f.whatsapp, f.guest, (SELECT 1 FROM prize_addresses a WHERE a.draw_id = d.id) AS has_address,
        (SELECT group_concat(f2.name, ', ') FROM prize_draw_absences x LEFT JOIN fans f2 ON f2.id = x.fan_id WHERE x.draw_id = d.id) AS absent
      FROM prize_draws d JOIN prizes p ON p.id = d.prize_id JOIN screenings s ON s.id = d.screening_id JOIN venues v ON v.id = s.venue_id JOIN matches m ON m.id = s.match_id
      LEFT JOIN fans f ON f.id = d.fan_id WHERE d.status NOT IN ('roleta','cancelado') ${w.length ? 'AND ' + w.join(' AND ') : ''} ORDER BY d.id DESC LIMIT 500`).all(...a)
      .map((d) => ({ ...d, guest: !!d.guest, data_received: !!d.has_address, has_address: undefined, deadline: d.spin_at ? deadlineOf(d) : null, next: NEXT_STATUS[d.status] || [] }));
  }
  function updateDraw(id, b, actor) {
    const d = q('SELECT d.*, p.delivery FROM prize_draws d JOIN prizes p ON p.id = d.prize_id WHERE d.id = ?').get(Number(id)) || fail(404, 'sorteio não encontrado');
    if (!WON.includes(d.status)) fail(409, 'este registro não tem ganhador');
    return tx(() => {
      if (b.voucher_code !== undefined) {
        if (d.delivery !== 'voucher') fail(409, 'prêmio por correio não tem voucher');
        const code = b.voucher_code === 'gerar' ? randomToken(9).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) : str(b.voucher_code, 60) || null;
        q('UPDATE prize_draws SET voucher_code = ?, updated_at = ? WHERE id = ?').run(code, iso(), d.id);
        audit(actor, 'prize.voucher', d.id, { set: !!code });
      }
      if (b.tracking !== undefined) {
        q('UPDATE prize_draws SET tracking = ?, updated_at = ? WHERE id = ?').run(str(b.tracking, 60) || null, iso(), d.id);
        audit(actor, 'prize.tracking', d.id);
      }
      if (b.status !== undefined && b.status !== d.status) {
        if (!(NEXT_STATUS[d.status] || []).includes(b.status)) fail(409, `de "${d.status}" não vai para "${b.status}"`);
        if (b.status === 'dados_recebidos' && d.delivery !== 'correio') fail(409, 'voucher não tem dados de entrega');
        if (b.status === 'voucher_entregue' && (d.delivery !== 'voucher' || !q('SELECT voucher_code FROM prize_draws WHERE id = ?').get(d.id).voucher_code)) fail(409, 'cole ou gere o código do voucher antes');
        q('UPDATE prize_draws SET status = ?, updated_at = ? WHERE id = ?').run(b.status, iso(), d.id);
        if (b.status === 'nao_retirado') q('UPDATE prizes SET stock = stock + 1 WHERE id = ?').run(d.prize_id);
        audit(actor, 'prize.status', d.id, { from: d.status, to: b.status });
      }
      return adminDraws({}).find((x) => x.id === d.id);
    });
  }
  // CSV com endereço: só o admin (rota /api/admin). Cada download vai para o log (csv() do servidor).
  const drawsCsv = (f) => adminDraws(f).map((d) => {
    const a = q('SELECT * FROM prize_addresses WHERE draw_id = ?').get(d.id) || {};
    return { sorteio: d.id, status: d.status, premio: d.prize, entrega: d.delivery, parceiro: d.origin === 'parceiro' ? d.partner_name : '', toca: d.venue, jogo: `FURIA x ${d.opponent}`,
      inicio_jogo: d.start_utc, sorteado_em: d.spin_at || '', girou: d.drawn_by || '', ausentes: d.absent || '', ganhador: d.winner || '', nick: d.nick || '', whatsapp_cadastro: d.whatsapp || '',
      nome_completo: a.full_name || '', cpf: a.cpf || '', cep: a.cep || '', rua: a.street || '', numero: a.number || '', complemento: a.complement || '', bairro: a.district || '',
      cidade: a.city || '', uf: a.uf || '', whatsapp_entrega: a.whatsapp || '', tamanho: a.size || '', rastreio: d.tracking || '', voucher: d.voucher_code || '' };
  });
  // Admin: watch parties com jogo perto (para abrir o controle ou gerar o link).
  const adminScreenings = () => q(`SELECT s.id, v.name AS venue, v.slug, m.id AS match_id, m.opponent, m.stage, m.start_utc, m.status, m.stream_url,
      (SELECT COUNT(*) FROM checkins c WHERE c.screening_id = s.id) AS checkins
    FROM screenings s JOIN venues v ON v.id = s.venue_id JOIN matches m ON m.id = s.match_id
    WHERE v.status = 'aprovado' AND (s.host_confirmed = 1 OR v.always_open = 1) AND m.status != 'cancelado' AND m.start_utc BETWEEN ? AND ?
    ORDER BY m.start_utc, v.name LIMIT 300`).all(iso(now() - 2 * 86400e3), iso(now() + 3 * 86400e3));
  function setMatchStream(matchId, url, actor) {
    const m = q('SELECT id FROM matches WHERE id = ?').get(Number(matchId)) || fail(404, 'jogo não encontrado');
    q('UPDATE matches SET stream_url = ? WHERE id = ?').run(streamOrFail(url), m.id);
    audit(actor, 'match.stream', m.id, { set: !!url });
    return { ok: true };
  }

  return { CFG, embedUrl: (u) => embedUrl(u, parentHost), control, createLink, hostLink, screen, controlState, setControl, bigQr, decideMessage,
    openDraw, spin, absent, closeDraw, fanState, react, message, myPrizes, submitAddress, adminPrizes, createPrize, updatePrize, adminDraws, updateDraw,
    drawsCsv, adminScreenings, setMatchStream, prizesFor: (sid) => prizesFor(screening(sid)) };
}

module.exports = { createTelao, embedUrl, cpfOk };
