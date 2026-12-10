'use strict';
// Lote 6B-1: "tenho um negócio e quero apoiar". Só a organização (admin) vê; o Capitão não vê nada; nenhuma rota pública devolve isto.
const fs = require('node:fs');
const path = require('node:path');
const { findCity, UFS } = require('./geo');
const { fail, normalizePhone, str } = require('./util');

const CFG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'apoios.json'), 'utf8'));
const STATUS = ['novo', 'em_conversa', 'fechado', 'recusado'];

// Site ou Instagram do negócio: só https://, sem usuário/senha.
function siteOrFail(v) {
  let u;
  try { u = new URL(String(v).trim()); } catch { fail(400, 'site inválido (use https://)'); }
  if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) fail(400, 'site inválido (use https://)');
  return u.href.slice(0, 300);
}

function createApoios({ db, audit, now }) {
  const q = (sql) => db.prepare(sql);
  const iso = (t = now()) => new Date(t).toISOString();
  const cat = (id) => CFG.categorias.find((c) => c.id === id);

  function submit(b, ipHash) {
    const business = str(b.business, 100);
    if (business.length < 2) fail(400, 'nome do negócio é obrigatório');
    const c = cat(String(b.category || '')) || fail(400, 'categoria inválida');
    if (c.bloqueada) fail(400, CFG.parceiros_bloqueio_msg); // Lote 6C-2: apostas não entram
    const forms = [...new Set((Array.isArray(b.forms) ? b.forms : []).map(String))];
    if (!forms.length) fail(400, 'escolha pelo menos uma forma de apoio');
    if (forms.some((f) => !CFG.formas.some((x) => x.id === f))) fail(400, 'forma de apoio inválida');
    const uf = str(b.uf, 2).toUpperCase() || null;
    if (uf && !UFS.includes(uf)) fail(400, 'UF inválida');
    let city = str(b.city, 80) || null;
    if (city && uf) city = (findCity(city, uf) || fail(400, 'cidade/UF não encontrada')).nome;
    if (!city || !uf) fail(400, 'cidade e UF são obrigatórias');
    const message = str(b.message, 1000) || null;
    if (message && message.length > 300) fail(400, 'mensagem com no máximo 300 caracteres');
    const r = b.responsible || {};
    const name = str(r.name, 80), phone = normalizePhone(r.whatsapp);
    if (name.length < 2) fail(400, 'nome do responsável é obrigatório');
    if (!phone) fail(400, 'WhatsApp inválido');
    const site = b.site ? siteOrFail(b.site) : null;
    if (b.consent !== true) fail(400, 'é preciso aceitar o uso dos dados');
    // Origem (página de onde veio): só torcida ou local aprovados; o resto é ignorado.
    const collective = b.torcida ? q("SELECT id FROM collectives WHERE slug = ? AND status = 'aprovado'").get(String(b.torcida)) : null;
    const venue = b.toca ? q("SELECT id FROM venues WHERE slug = ? AND status = 'aprovado'").get(String(b.toca)) : null;
    const day = iso(now() - 86400e3);
    if (q('SELECT COUNT(*) AS n FROM support_leads WHERE ip_hash = ? AND created_at > ?').get(ipHash, day).n >= CFG.por_ip_dia) fail(429, 'muitos envios deste endereço hoje; tente amanhã');
    if (q(`SELECT 1 FROM support_leads WHERE business = ? COLLATE NOCASE AND responsible_whatsapp = ? AND category = ? AND created_at > ?
      AND collective_id IS ? AND venue_id IS ?`).get(business, phone, c.id, day, collective?.id ?? null, venue?.id ?? null)) fail(409, 'este pedido já foi enviado');
    const t = iso();
    const id = Number(q(`INSERT INTO support_leads (business, category, city, uf, forms, message, responsible_name, responsible_whatsapp, site,
      collective_id, venue_id, status, consent_at, ip_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'novo', ?, ?, ?, ?)`)
      .run(business, c.id, city, uf, forms.join(','), message, name, phone, site, collective?.id ?? null, venue?.id ?? null, t, ipHash, t, t).lastInsertRowid);
    audit('public', 'support.submit', id, { category: c.id, uf, origin: collective ? 'torcida' : venue ? 'toca' : null }); // sem telefone
    return { ok: true };
  }

  const ROW = `SELECT s.*, c.slug AS torcida_slug, c.name AS torcida_name, v.slug AS venue_slug, v.name AS venue_name, v.id AS venue_ref
    FROM support_leads s LEFT JOIN collectives c ON c.id = s.collective_id LEFT JOIN venues v ON v.id = s.venue_id`;
  const decorate = (r) => ({ ...r, forms: r.forms.split(','), category_name: cat(r.category)?.nome || r.category, check_conflict: !!cat(r.category)?.conferir_conflito });
  const adminList = (status) => {
    if (status && !STATUS.includes(status)) fail(400, 'status inválido');
    return q(`${ROW} WHERE (?1 IS NULL OR s.status = ?1) ORDER BY (s.status = 'novo') DESC, s.id DESC`).all(status || null).map(decorate);
  };
  function adminUpdate(id, b, actor) {
    const cur = q('SELECT * FROM support_leads WHERE id = ?').get(Number(id)) || fail(404, 'apoio não encontrado');
    const status = b.status === undefined ? cur.status : (STATUS.includes(b.status) ? b.status : fail(400, 'status inválido'));
    const note = b.note === undefined ? cur.note : str(b.note, 1000) || null;
    q('UPDATE support_leads SET status = ?, note = ?, updated_at = ? WHERE id = ?').run(status, note, iso(), cur.id);
    audit(actor, 'support.update', cur.id, { status, note_changed: note !== cur.note });
    return decorate(q(`${ROW} WHERE s.id = ?`).get(cur.id));
  }
  const exportRows = () => q(`${ROW} ORDER BY s.id`).all().map(decorate).map((r) => ({ id: r.id, created_at: r.created_at, status: r.status, business: r.business,
    category: r.category_name, check_conflict: r.check_conflict ? 'sim' : '', city: r.city, uf: r.uf, forms: r.forms.join(' | '), message: r.message,
    responsible: r.responsible_name, whatsapp: r.responsible_whatsapp, site: r.site, torcida: r.torcida_slug, toca: r.venue_slug, note: r.note, consent_at: r.consent_at }));
  const newLabels = () => q("SELECT business AS label FROM support_leads WHERE status = 'novo'").all();

  return { submit, adminList, adminUpdate, exportRows, newLabels, CFG };
}

module.exports = { createApoios, APOIOS_CFG: CFG };
