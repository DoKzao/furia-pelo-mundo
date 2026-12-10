'use strict';
// Lote 6G: "Leve a FURIA pro seu bar" (/indicar-bar). Qualquer pessoa indica um bar que devia passar os jogos.
// Só o admin vê a lista (nome do bar, quem indicou); o público só vê o agregado "N bares indicados em <cidade>" com 3+ bares.
const { findCity, UFS } = require('./geo');
const { fail, normalizePhone, str } = require('./util');

const STATUS = ['nova', 'contatado', 'virou_toca', 'descartado'];
const FRONTS = ['esports', 'futebol'];
const POR_IP_DIA = 5;
const MIN_PUBLICO = 3;

// Mesmo bar = nome + cidade + UF normalizados (sem acento, caixa, pontuação e espaços repetidos).
const norm = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const barKey = (name, city, uf) => `${norm(name)}|${norm(city)}|${String(uf).toUpperCase()}`;

// Instagram (@perfil ou link) ou site; só https e sem usuário/senha. Nunca sai em rota pública.
function linkOrFail(v) {
  const raw = str(v, 300);
  if (!raw) return null;
  if (/^@?[A-Za-z0-9._]{1,30}$/.test(raw)) return 'https://instagram.com/' + raw.replace(/^@/, '');
  let u;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw); } catch { fail(400, 'Instagram ou site inválido'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') fail(400, 'Instagram ou site inválido');
  if (u.username || u.password || !u.hostname.includes('.')) fail(400, 'Instagram ou site inválido');
  u.protocol = 'https:';
  return u.href.slice(0, 300);
}

function createIndicacoes({ db, audit, now }) {
  const q = (sql) => db.prepare(sql);
  const iso = (t = now()) => new Date(t).toISOString();

  function submit(b, ipHash) {
    const bar = str(b.bar_name, 100);
    if (bar.length < 2) fail(400, 'nome do bar é obrigatório');
    const uf = str(b.uf, 2).toUpperCase();
    if (!UFS.includes(uf)) fail(400, 'escolha a UF');
    const c = findCity(str(b.city, 80), uf) || fail(400, 'cidade/UF não encontrada');
    const link = linkOrFail(b.link);
    const regular = b.regular === true ? 1 : b.regular === false ? 0 : null;
    const front = b.front === undefined || b.front === null || b.front === '' ? 'esports' : FRONTS.includes(b.front) ? b.front : fail(400, 'frente inválida');
    // Quem indica: opcional. Com WhatsApp, só com o aceite do texto curto (para avisar quando virar Toca).
    const name = str(b.name, 80) || null;
    let phone = null;
    if (b.whatsapp && String(b.whatsapp).trim()) {
      phone = normalizePhone(b.whatsapp) || fail(400, 'WhatsApp inválido');
      if (b.consent !== true) fail(400, 'para deixar o WhatsApp, marque a autorização');
    }
    if (q('SELECT COUNT(*) AS n FROM bar_tips WHERE ip_hash = ? AND created_at > ?').get(ipHash, iso(now() - 86400e3)).n >= POR_IP_DIA) {
      fail(429, 'muitas indicações deste endereço hoje; tente amanhã');
    }
    const t = iso(), key = barKey(bar, c.nome, uf);
    const id = Number(q(`INSERT INTO bar_tips (bar_name, bar_key, city, uf, link, regular, tipster_name, tipster_whatsapp, consent_at, front, status, ip_hash, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'nova', ?, ?, ?)`).run(bar, key, c.nome, uf, link, regular, name, phone, phone ? t : null, front, ipHash, t, t).lastInsertRowid);
    audit('public', 'bar_tip.submit', id, { uf, front }); // sem nome de quem indicou nem telefone
    return { ok: true, total: q('SELECT COUNT(*) AS n FROM bar_tips WHERE bar_key = ?').get(key).n };
  }

  // Público: só cidades com 3+ bares diferentes indicados (descartados não contam). Sem nome do bar, sem quem indicou.
  // O ponto é o centro do município (nunca o endereço do bar).
  function publicCities(front) {
    if (front && !FRONTS.includes(front)) fail(400, 'frente inválida');
    return q(`SELECT city, uf, COUNT(DISTINCT bar_key) AS bares FROM bar_tips WHERE status != 'descartado' AND (?1 IS NULL OR front = ?1)
        GROUP BY city, uf HAVING COUNT(DISTINCT bar_key) >= ${MIN_PUBLICO} ORDER BY bares DESC, city`).all(front || null)
      .map((r) => { const c = findCity(r.city, r.uf); return { city: r.city, uf: r.uf, bares: r.bares, lat: c ? c.lat : null, lng: c ? c.lng : null }; });
  }

  // Admin: um item por bar (indicações do mesmo bar somadas), por cidade; status e nota valem para o bar.
  function adminList({ status, uf } = {}) {
    if (status && !STATUS.includes(status)) fail(400, 'status inválido');
    const rows = q('SELECT * FROM bar_tips ORDER BY id').all();
    const bars = new Map();
    for (const r of rows) {
      const x = bars.get(r.bar_key) || { key: r.bar_key, bar_name: r.bar_name, city: r.city, uf: r.uf, fronts: [], links: [], count: 0, regulars: 0,
        status: r.status, note: r.note, first_at: r.created_at, last_at: r.created_at, tipsters: [] };
      x.count++;
      if (r.regular) x.regulars++;
      if (!x.fronts.includes(r.front)) x.fronts.push(r.front);
      if (r.link && !x.links.includes(r.link)) x.links.push(r.link);
      if (r.tipster_name || r.tipster_whatsapp) x.tipsters.push({ name: r.tipster_name, whatsapp: r.tipster_whatsapp, at: r.created_at });
      x.status = r.status; x.note = r.note; x.last_at = r.created_at;
      bars.set(r.bar_key, x);
    }
    const items = [...bars.values()].filter((x) => (!status || x.status === status) && (!uf || x.uf === uf))
      .sort((a, b) => (b.status === 'nova') - (a.status === 'nova') || a.uf.localeCompare(b.uf) || a.city.localeCompare(b.city, 'pt-BR') || b.count - a.count);
    return { items, statuses: STATUS };
  }
  function adminUpdate(key, b, actor) {
    const cur = q('SELECT * FROM bar_tips WHERE bar_key = ? ORDER BY id DESC LIMIT 1').get(String(key)) || fail(404, 'indicação não encontrada');
    const status = b.status === undefined ? cur.status : STATUS.includes(b.status) ? b.status : fail(400, 'status inválido');
    const note = b.note === undefined ? cur.note : str(b.note, 1000) || null;
    q('UPDATE bar_tips SET status = ?, note = ?, updated_at = ? WHERE bar_key = ?').run(status, note, iso(), cur.bar_key);
    audit(actor, 'bar_tip.update', cur.id, { key: cur.bar_key, status, note_changed: note !== cur.note });
    return adminList().items.find((x) => x.key === cur.bar_key);
  }
  const newLabels = () => q("SELECT DISTINCT bar_name AS label FROM bar_tips WHERE status = 'nova'").all();

  return { submit, publicCities, adminList, adminUpdate, newLabels, barKey, STATUS, MIN_PUBLICO, POR_IP_DIA };
}

module.exports = { createIndicacoes, barKey };
