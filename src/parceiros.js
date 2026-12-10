'use strict';
// Lote 6C-2: parceiro/patrocinador DECLARADO por quem cadastra a Toca, pelo Capitão (painel) ou no evento da torcida.
// Qualquer um declara; só aparece em público depois da aprovação do admin. Apostas nunca entram (público a partir de 13 anos).
const fs = require('node:fs');
const path = require('node:path');
const { fail, str } = require('./util');
const { maskContacts } = require('./forum');

const CFG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'apoios.json'), 'utf8'));
const BLOCK_MSG = CFG.parceiros_bloqueio_msg;
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// Termo bloqueado no começo ou no fim de uma palavra ("XBet", "Betboom", "Cassino Real"); "Alfabeto" não conta.
const BLOCK_RES = (CFG.parceiros_bloqueados || []).map((w) => new RegExp(`(^|[^a-z0-9])${fold(w)}|${fold(w)}($|[^a-z0-9])`));
const blockedName = (s) => { const t = fold(s); return BLOCK_RES.some((re) => re.test(t)); };
const LINK_RE = /https?:|www\.|\b[\w-]+\.(com|net|org|gg|me|io|tv|ly|app|br|bet)\b/i;

function siteOrFail(v) {
  let u;
  try { u = new URL(String(v || '').trim()); } catch { fail(400, 'site do parceiro inválido (use https://)'); }
  if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) fail(400, 'site do parceiro inválido (use https://)');
  return u.href.slice(0, 300);
}
const category = (id) => CFG.categorias.find((c) => c.id === id) || null;
const conflictOf = (id) => !!category(id)?.conferir_conflito;

// Valida a declaração. Vazio (sem nome) = null (sem parceiro). Com site só quando `withSite`.
function declOrFail(b, { withSite = true } = {}) {
  if (!b || typeof b !== 'object') return null;
  const name = str(b.name, 81);
  if (!name) return null;
  const cat = category(String(b.category || '')) || fail(400, 'categoria do parceiro inválida');
  if (cat.bloqueada || blockedName(name)) fail(400, BLOCK_MSG);
  if (name.length < 2 || name.length > 80) fail(400, 'nome do parceiro: de 2 a 80 caracteres');
  const offer = str(b.offer, 141) || null;
  if (offer && offer.length > 140) fail(400, 'o que o parceiro oferece: até 140 caracteres');
  if (offer && blockedName(offer)) fail(400, BLOCK_MSG);
  for (const [t, f] of [[name, 'nome do parceiro'], [offer, 'oferta do parceiro']]) {
    if (t && (maskContacts(t).masked || LINK_RE.test(t))) fail(400, `${f} não pode ter telefone, e-mail ou link`);
  }
  const site = withSite && str(b.site, 300) ? siteOrFail(b.site) : null;
  if (site && blockedName(new URL(site).hostname.replace(/\./g, ' '))) fail(400, BLOCK_MSG);
  return { name, category: cat.id, offer, site };
}
const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
// Para o admin e para quem declarou: a declaração com o nome da categoria e a marca de conflito.
const view = (json, status, at) => {
  const d = parse(json);
  return d ? { ...d, category_name: category(d.category)?.nome || d.category, conflict: conflictOf(d.category), status: status || 'pendente', at: at || null } : null;
};

module.exports = { declOrFail, view, parse, conflictOf, blockedName, BLOCK_MSG };
