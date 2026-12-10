'use strict';
// Lote 6A: {coletivo} (tabela `collectives`) é o conjunto de torcedores, com nome, membros, Capitães e UMA sede oficial (uma Toca).
// Toca = o lugar (`venues`). "Grupo" segue sendo só grupo de WhatsApp. Status de membro e nível são calculados, nunca gravados.
const fs = require('node:fs');
const path = require('node:path');
const { maskContacts, hasBlockedTerm, MASK } = require('./forum');
const { findCity, UFS } = require('./geo');
const { fail, normalizePhone, slugify, firstName, randomToken, hashToken, str, cleanEmail } = require('./util');

const ROOT = path.join(__dirname, '..');
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'torcidas.json'), 'utf8'));
const TERMOS = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'termos.json'), 'utf8'));
const STATUS = ['pendente', 'aprovado', 'recusado', 'pausado'];
const FRONTS = ['esports', 'futebol'];
const AGE_DECL = ['maior', 'menor_acompanhado'];
const VALID_CHECKIN = "NOT EXISTS (SELECT 1 FROM points_ledger vl WHERE vl.reason = 'checkin' AND vl.ref = 'checkin:' || c.id AND vl.voided_at IS NOT NULL)";
const DISCORD_RE = /^https:\/\/(discord\.gg|(www\.)?discord\.com)\/[A-Za-z0-9/_-]+$/;
const SOCIAL_RE = /^https:\/\/[^\s<>"']{4,300}$/;
// Ajuste 2: a marca é sempre "FURIA" (palavra inteira, qualquer grafia) em nome e tags de torcida.
const furiaCaps = (s) => String(s).replace(/(?<![\p{L}\p{N}])f[uú]ria(?![\p{L}\p{N}])/giu, 'FURIA');
// Página da {organizada}: redes com chave fixa e domínio da própria rede (com ou sem www.).
const SOCIAL_HOSTS = { instagram: ['instagram.com'], x: ['x.com', 'twitter.com'], tiktok: ['tiktok.com'], youtube: ['youtube.com', 'youtu.be'],
  twitch: ['twitch.tv'], facebook: ['facebook.com'] };
const POSTS_MAX = 20, FEATS_MAX = 12, POSTS_PUBLIC = 5, MURAL_MAX = 12;
// Além do que o fórum já tira (telefone, e-mail, WhatsApp), aqui qualquer link vira [contato removido].
const LINK_RE = /(?:https?:\/\/|www\.)\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|gg|me|io|tv|ly|link|app|br)(?:\.br)?\/\S*/gi;
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

const frontsOrFail = (v) => {
  const list = Array.isArray(v) ? v : String(v ?? '').split(',');
  const out = FRONTS.filter((f) => list.map((x) => String(x).trim()).includes(f));
  if (!out.length) fail(400, 'escolha pelo menos uma frente (esports ou futebol)');
  return out.join(',');
};
const maskPhone = (p) => (p ? `${p.slice(0, 5)}•••••${p.slice(-4)}` : null);

const SCOPES = ['estadual', 'nacional', 'internacional'];

function createTorcidas({ db, tx, audit, now, fanByToken, registerFan, groups, gamesOrFail }) {
  const q = (sql) => db.prepare(sql);
  const iso = (t = now()) => new Date(t).toISOString();
  const C = (k) => CFG[k];

  // ---------- leitura básica ----------
  const byId = (id) => q('SELECT * FROM collectives WHERE id = ?').get(Number(id));
  const bySlug = (slug) => q('SELECT * FROM collectives WHERE slug = ?').get(String(slug));
  const approvedOrFail = (slug) => {
    const c = bySlug(slug);
    if (!c || c.status !== 'aprovado') fail(404, `${TERMOS.coletivo} não encontrada`);
    return c;
  };
  function uniqueSlug(base) {
    let slug = base, i = 2;
    while (q('SELECT 1 FROM collectives WHERE slug = ?').get(slug)) slug = `${base}-${i++}`;
    return slug;
  }
  function cityOrFail(b) {
    const country = (str(b.country, 2) || 'BR').toUpperCase();
    if (country !== 'BR') { const city = str(b.city, 80) || fail(400, 'cidade é obrigatória'); return { city, uf: null, ibge: null, country }; }
    const c = findCity(b.city, str(b.uf, 2).toUpperCase()) || fail(400, 'cidade/UF não encontrada');
    return { city: c.nome, uf: c.uf, ibge: c.ibge, country };
  }
  function nameOrFail(v) {
    const name = furiaCaps(str(v, 60));
    if (name.length < 3) fail(400, 'o nome precisa de 3 a 60 caracteres');
    if (maskContacts(name).masked) fail(400, 'o nome não pode ter telefone, e-mail ou link');
    return name;
  }
  function personOrFail(p, what) {
    p = p || {};
    const name = str(p.name, 80), whatsapp = normalizePhone(p.whatsapp);
    if (name.length < 2) fail(400, `nome do ${what} é obrigatório`);
    if (!whatsapp) fail(400, `WhatsApp do ${what} inválido`);
    if (p.consent_data !== true) fail(400, 'é preciso aceitar o uso dos dados');
    return { name, whatsapp, email: cleanEmail(p.email) };
  }
  const seatVenue = (slugOrId) => {
    if (slugOrId == null || slugOrId === '') return null;
    const v = typeof slugOrId === 'number' || /^\d+$/.test(String(slugOrId))
      ? q("SELECT id, slug, name FROM venues WHERE id = ? AND status = 'aprovado'").get(Number(slugOrId))
      : q("SELECT id, slug, name FROM venues WHERE slug = ? AND status = 'aprovado'").get(String(slugOrId));
    return v || fail(400, `${TERMOS.toca_oficial} inválida: escolha um local aprovado`);
  };

  // ---------- sede (histórico) ----------
  function setSeat(c, venueId, actor) {
    if ((c.seat_venue_id ?? null) === (venueId ?? null)) return;
    const t = iso();
    q('UPDATE collective_seats SET until_at = ? WHERE collective_id = ? AND until_at IS NULL').run(t, c.id);
    if (venueId) q('INSERT INTO collective_seats (collective_id, venue_id, from_at) VALUES (?, ?, ?)').run(c.id, venueId, t);
    q('UPDATE collectives SET seat_venue_id = ?, updated_at = ? WHERE id = ?').run(venueId ?? null, t, c.id);
    audit(actor, 'collective.seat', c.id, { from: c.seat_venue_id ?? null, to: venueId ?? null });
  }

  // ---------- Capitães ----------
  const captainsOf = (cid) => q('SELECT * FROM captains WHERE collective_id = ? ORDER BY id').all(cid);
  function addCaptainRow(cid, p) {
    const fan = q('SELECT id FROM fans WHERE whatsapp = ?').get(p.whatsapp);
    return Number(q('INSERT INTO captains (collective_id, name, whatsapp, fan_id, created_at, email) VALUES (?, ?, ?, ?, ?, ?)')
      .run(cid, p.name, p.whatsapp, fan?.id ?? null, iso(), p.email || null).lastInsertRowid);
  }
  // Comandante é título: o responsável só aparece como {comandante} quando a torcida tem pelo menos mais um Capitão.
  function leadersOf(c, full = false) {
    const caps = captainsOf(c.id);
    const lead = caps.find((x) => x.id === c.leader_captain_id);
    const ordered = lead ? [lead, ...caps.filter((x) => x !== lead)] : caps;
    return ordered.map((x) => ({ ...(full ? { id: x.id, name: x.name, whatsapp: x.whatsapp,
      link_at: q('SELECT created_at FROM captain_links WHERE captain_id = ? AND revoked_at IS NULL ORDER BY id DESC').get(x.id)?.created_at || null } : { name: firstName(x.name) }),
    role: x === lead && caps.length >= 2 ? 'comandante' : 'lider', ...(full ? { leader: x === lead } : {}) }));
  }
  // Cota: 1 + floor(oficiais / capitao_a_cada). Com comandante_conta_na_cota = false, o responsável não entra na conta.
  function quota(c, officials = officialCount(c.id)) {
    const caps = captainsOf(c.id);
    const counted = caps.filter((x) => C('comandante_conta_na_cota') || x.id !== c.leader_captain_id).length;
    const max = 1 + Math.floor(officials / C('capitao_a_cada'));
    return { max, used: counted, total: caps.length, missing_members: counted < max ? 0 : Math.max(0, counted * C('capitao_a_cada') - officials) };
  }
  const officialCount = (cid) => q('SELECT COUNT(*) AS n FROM collective_members WHERE collective_id = ? AND official = 1').get(cid).n;

  // ---------- status dos membros e nível ----------
  // Check-in VÁLIDO num local que era a sede da torcida na data do check-in.
  const SEAT_CHECKINS = `(SELECT COUNT(*) FROM checkins c JOIN screenings s ON s.id = c.screening_id
    WHERE c.fan_id = m.fan_id AND ${VALID_CHECKIN} AND EXISTS (SELECT 1 FROM collective_seats cs WHERE cs.collective_id = m.collective_id
      AND cs.venue_id = s.venue_id AND cs.from_at <= c.at AND (cs.until_at IS NULL OR cs.until_at > c.at)))`;
  function statusOf(m) {
    if (!m.official) return 'participante';
    if (!m.seat_checkins) return 'aspirante';
    const days = (now() - Date.parse(m.official_at)) / 86400e3;
    return m.seat_checkins >= C('assiduo_checkins') && days >= C('assiduo_dias') ? 'assiduo' : 'efetivo';
  }
  const membersRaw = (cid) => q(`SELECT m.fan_id, m.official, m.official_at, m.joined_at, f.name, f.whatsapp, ${SEAT_CHECKINS} AS seat_checkins
    FROM collective_members m JOIN fans f ON f.id = m.fan_id WHERE m.collective_id = ? ORDER BY m.official DESC, f.name`).all(cid)
    .map((m) => ({ ...m, status: statusOf(m) }));
  function levelFor(effective) {
    let cur = null;
    for (const n of C('niveis')) if (n.min <= effective) cur = n;
    const idx = C('niveis').indexOf(cur), next = C('niveis')[idx + 1] || null;
    return { id: cur?.id ?? null, nome: cur?.nome ?? null, effective, next: next ? { id: next.id, nome: next.nome, missing: next.min - effective } : null };
  }
  function summary(c) {
    const members = membersRaw(c.id);
    const counts = { participante: 0, aspirante: 0, efetivo: 0, assiduo: 0 };
    for (const m of members) counts[m.status]++;
    const total = members.length, officials = members.filter((m) => m.official).length;
    const level = levelFor(counts.efetivo + counts.assiduo);
    return { members, counts: { ...counts, total, officials }, level };
  }
  function requirements(c, s = summary(c)) {
    const caps = captainsOf(c.id).length;
    const items = [
      { key: 'efetivos', have: s.counts.efetivo + s.counts.assiduo, need: C('organizada_min_efetivos') },
      { key: 'capitaes', have: caps, need: C('organizada_min_capitaes') },
      { key: 'comandante', have: caps >= 2 && c.leader_captain_id && captainsOf(c.id).some((x) => x.id === c.leader_captain_id) ? 1 : 0, need: 1 },
    ].map((i) => ({ ...i, done: i.have >= i.need }));
    return { items, all_done: items.every((i) => i.done) };
  }
  // Faixa mínima (em efetivos + assíduos) de uma chave do config que aponta para um nível (discord_a_partir_de, braco_a_partir_de).
  const levelMin = (key) => C('niveis').find((n) => n.id === C(key))?.min ?? Infinity;
  const missingFor = (key, s) => Math.max(0, levelMin(key) - (s.counts.efetivo + s.counts.assiduo));
  const discordHint = (c, level) => !!c.organizada || level.effective >= levelMin('discord_a_partir_de');
  // Ajuste 2: rótulos de status só do config (provisórios). Forma única: "Falta 1 membro <Titular> ou <Raiz> para …".
  const missingMsg = (n, what) => `${n === 1 ? 'Falta' : 'Faltam'} ${n} ${n === 1 ? 'membro' : 'membros'} ${CFG.membro.efetivo} ou ${CFG.membro.assiduo} para ${what}.`;
  const tagsOf = (c) => (c.organizada && c.tags ? c.tags.split(',').filter(Boolean) : []);
  const seatOf = (c) => (c.seat_venue_id ? q("SELECT slug, name, city, uf FROM venues WHERE id = ? AND status = 'aprovado'").get(c.seat_venue_id) || null : null);
  // Lote 6B-1: grupo ligado à {coletivo} (groups.collective_id) primeiro; depois o vínculo antigo (group_id); por último o da Toca oficial.
  const groupLink = (c) => {
    const g = q("SELECT slug FROM groups WHERE collective_id = ? AND status = 'aprovado' AND listed = 1 ORDER BY (badge = 'oficial') DESC, COALESCE(series_order, 1000000000), id LIMIT 1").get(c.id)
      || (c.group_id && q("SELECT slug FROM groups WHERE id = ? AND status = 'aprovado'").get(c.group_id))
      || (c.seat_venue_id && q(`SELECT g.slug FROM groups g JOIN venues v ON v.id = g.venue_id AND v.status = 'aprovado'
        WHERE g.venue_id = ? AND g.status = 'aprovado' ORDER BY (g.badge = 'oficial') DESC, g.id DESC LIMIT 1`).get(c.seat_venue_id));
    return g ? `/g/${g.slug}` : null;
  };

  // ---------- braços (Lote 6A, ajuste) ----------
  // Mãe só aparece em público se o vínculo já foi aprovado e ela está aprovada. O pedido nunca sai em rota pública.
  const parentRow = (c) => (c.parent_id ? q("SELECT * FROM collectives WHERE id = ? AND status = 'aprovado'").get(c.parent_id) || null : null);
  const branchesOf = (cid) => q("SELECT * FROM collectives WHERE parent_id = ? AND status = 'aprovado' ORDER BY name").all(cid);
  // Vínculo válido: mãe {organizada} aprovada e sem mãe; filho não é {organizada}, não é braço de outra e não tem braços.
  function linkCheck(child, parent) {
    if (!parent || parent.status !== 'aprovado' || !parent.organizada) fail(400, `a mãe precisa ser uma ${TERMOS.organizada} aprovada`);
    if (parent.id === child.id) fail(400, `uma ${TERMOS.coletivo.toLowerCase()} não pode ser ${TERMOS.braco.toLowerCase()} de si mesma`);
    if (parent.parent_id) fail(400, `uma ${TERMOS.braco.toLowerCase()} não pode ter ${TERMOS.bracos.toLowerCase()}`);
    if (child.organizada) fail(400, `uma ${TERMOS.organizada} não pode ser ${TERMOS.braco.toLowerCase()} de outra`);
    if (q('SELECT 1 FROM collectives WHERE parent_id = ?').get(child.id)) fail(400, `uma ${TERMOS.braco.toLowerCase()} não pode ter ${TERMOS.bracos.toLowerCase()}`);
  }
  function setParent(child, parentId, actor, how) {
    q('UPDATE collectives SET parent_id = ?, updated_at = ? WHERE id = ?').run(parentId ?? null, iso(), child.id);
    audit(actor, parentId ? 'collective.branch_link' : 'collective.branch_end', child.id, { from: child.parent_id ?? null, to: parentId ?? null, how });
  }

  // ---------- público ----------
  function card(c) {
    const s = summary(c), par = parentRow(c);
    return { slug: c.slug, name: c.name, city: c.city, uf: c.uf, country: c.country, scope: scopeOf(c), games: gamesOf(c), fronts: c.fronts.split(','), organizada: !!c.organizada,
      tags: tagsOf(c), level: { id: s.level.id, nome: s.level.nome }, seat: seatOf(c), members: s.counts.total, is_demo: !!c.is_demo,
      parent: par ? { slug: par.slug, name: par.name, tags: tagsOf(par) } : null };
  }
  // Lote 6C: abrangência (estadual/nacional/internacional). Torcida antiga sem `scope`: país fora do Brasil = internacional; com UF = estadual.
  const scopeOf = (c) => c.scope || (c.country && c.country !== 'BR' ? 'internacional' : c.uf ? 'estadual' : 'nacional');
  const gamesOf = (c) => { try { return JSON.parse(c.games || '[]') || []; } catch { return []; } };
  // Filtro de {organizada} e por tag trazem também os braços (marcados por `parent`). Lote 6C: filtro por jogo (modalidade).
  function listPublic({ front, uf, q: text, organizada, tag, jogo } = {}) {
    const rows = q(`SELECT * FROM collectives c WHERE c.status = 'aprovado'
      AND (?1 IS NULL OR (',' || c.fronts || ',') LIKE ('%,' || ?1 || ',%')) AND (?2 IS NULL OR c.uf = ?2)
      AND (?3 = 0 OR c.organizada = 1 OR EXISTS (SELECT 1 FROM collectives p WHERE p.id = c.parent_id AND p.status = 'aprovado' AND p.organizada = 1))
      ORDER BY c.organizada DESC, c.name`).all(front || null, uf ? String(uf).toUpperCase() : null, organizada ? 1 : 0);
    const norm = (v) => String(v || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const needle = norm(text).trim();
    return rows.map(card).filter((c) => (!jogo || c.games.includes(String(jogo))) && (!needle || norm(c.name).includes(needle) || norm(c.city).includes(needle))
      && (!tag || [...c.tags, ...(c.parent?.tags || [])].map(norm).includes(norm(tag))));
  }
  function myMembership(c, token) {
    const fan = token ? fanByToken(token) : null;
    if (!fan) return null;
    const m = membersRaw(c.id).find((x) => x.fan_id === fan.id);
    const off = q('SELECT c.slug, c.name FROM collective_members m JOIN collectives c ON c.id = m.collective_id WHERE m.fan_id = ? AND m.official = 1').get(fan.id);
    return { member: !!m, status: m?.status ?? null, official_elsewhere: off && off.slug !== c.slug ? off : null, can_change: fan.official_changes < 1 };
  }
  function publicOne(slug, token) {
    const c = bySlug(slug);
    if (!c || c.status !== 'aprovado') return null;
    const s = summary(c);
    const { members, ...rest } = s;
    // Mãe: braços com cidade, sede e nível; membros dos braços contados à parte (não entram nos efetivos dela).
    const branches = branchesOf(c.id).map((b) => { const bs = summary(b);
      return { slug: b.slug, name: b.name, city: b.city, uf: b.uf, seat: seatOf(b), level: { id: bs.level.id, nome: bs.level.nome }, members: bs.counts.total }; });
    return { ...card(c), level: s.level, counts: { ...rest.counts, branches: branches.reduce((n, b) => n + b.members, 0) }, branches,
      leaders: leadersOf(c), group_link: groupLink(c), ...groupsBlock(c), discord_url: c.discord_url || null, me: myMembership(c, token), seat_serves: seatServes(c),
      ...(c.organizada ? { page: pagePublic(c, branches) } : {}) };
  }
  // Lote 6C: todos os grupos de WhatsApp ligados e públicos (série = um bloco), com "pessoas nos grupos" à parte dos membros da torcida.
  function groupsBlock(c) {
    const list = groups.listPublic({ torcida: c.slug });
    return { groups: list, group_people: list.reduce((n, g) => n + (g.members_count || 0), 0) };
  }
  // Ajuste 2: a Toca oficial atende alguma frente da atuação? (null = sem Toca oficial)
  function seatServes(c) {
    const v = c.seat_venue_id ? q("SELECT fronts FROM venues WHERE id = ? AND status = 'aprovado'").get(c.seat_venue_id) : null;
    if (!v) return null;
    const vf = String(v.fronts || '').split(',');
    return c.fronts.split(',').some((f) => vf.includes(f));
  }

  // ---------- página própria da {organizada} (Lote 6A, ajuste 2) ----------
  const orgOrFail = (c) => { if (!c.organizada) fail(403, `Página própria é da ${TERMOS.organizada}.`); return c; };
  function pageText(v, min, max, field) {
    const raw = String(v ?? '').replace(/\r\n?/g, '\n').trim();
    if (raw.length < min || raw.length > max) fail(400, `${field}: de ${min} a ${max} caracteres`);
    if (hasBlockedTerm(raw)) fail(400, `${field}: tem termo não permitido`);
    let masked = false;
    const text = maskContacts(raw).text.replace(LINK_RE, () => { masked = true; return MASK; });
    return { text, masked: masked || text !== raw };
  }
  function socialsOrFail(v) {
    if (v == null || v === '') return {};
    if (typeof v !== 'object' || Array.isArray(v)) fail(400, 'redes sociais inválidas');
    const out = {};
    for (const [k, raw] of Object.entries(v)) {
      if (!SOCIAL_HOSTS[k]) fail(400, `rede social não aceita: ${str(k, 20)}`);
      const val = str(raw, 300);
      if (!val) continue;
      let u = null;
      try { u = new URL(val); } catch { /* inválido */ }
      const host = u ? u.hostname.toLowerCase().replace(/^www\./, '') : '';
      if (!u || u.protocol !== 'https:' || u.username || u.password || u.port || !SOCIAL_HOSTS[k].includes(host)) {
        fail(400, `link do ${k} inválido: use https:// e o endereço da própria rede (${SOCIAL_HOSTS[k].join(' ou ')})`);
      }
      out[k] = u.href;
    }
    return out;
  }
  const socialsOf = (c) => { try { return JSON.parse(c.socials || '{}') || {}; } catch { return {}; } };
  const postsOf = (cid, all = false) => q(`SELECT id, body, status, created_at FROM collective_posts WHERE collective_id = ? ${all ? '' : "AND status = 'visivel'"} ORDER BY created_at DESC, id DESC`).all(cid);
  const featsOf = (cid, all = false) => q(`SELECT id, title, month, status, created_at FROM collective_feats WHERE collective_id = ? ${all ? '' : "AND status = 'visivel'"} ORDER BY month DESC, id DESC`).all(cid);
  // Jogos distintos com check-in válido de membro oficial na Toca oficial da época; maior público = mais membros oficiais num jogo.
  function featsAuto(c, branches) {
    const out = [];
    const since = String(c.created_at || '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(since)) out.push({ key: 'desde', month: since, label: `${MESES[Number(since.slice(5)) - 1]}/${since.slice(0, 4)}` });
    const perMatch = q(`SELECT s.match_id, COUNT(DISTINCT c.fan_id) AS n FROM checkins c JOIN screenings s ON s.id = c.screening_id
      JOIN collective_members m ON m.fan_id = c.fan_id AND m.collective_id = ?1 AND m.official = 1
      WHERE ${VALID_CHECKIN} AND EXISTS (SELECT 1 FROM collective_seats cs WHERE cs.collective_id = ?1 AND cs.venue_id = s.venue_id
        AND cs.from_at <= c.at AND (cs.until_at IS NULL OR cs.until_at > c.at))
      GROUP BY s.match_id ORDER BY n DESC, s.match_id`).all(c.id);
    if (perMatch.length) {
      out.push({ key: 'jogos', n: perMatch.length });
      const m = q('SELECT stage, opponent, start_utc, tentative FROM matches WHERE id = ?').get(perMatch[0].match_id);
      if (m) out.push({ key: 'publico', n: perMatch[0].n, match: m });
    }
    if (branches.length) out.push({ key: 'sedes', n: branches.length, cities: new Set(branches.map((b) => `${b.city}/${b.uf}`)).size });
    return out;
  }
  function mural(c) {
    if (!c.seat_venue_id) return [];
    return q(`SELECT p.file, p.created_at FROM photos p JOIN venues v ON v.id = p.venue_id WHERE p.venue_id = ? AND p.status = 'aprovada' AND v.status = 'aprovado'
      ORDER BY p.created_at DESC, p.id DESC LIMIT ${MURAL_MAX}`).all(c.seat_venue_id).map((p) => ({ url: `/foto/${p.file}`, created_at: p.created_at }));
  }
  function pagePublic(c, branches) {
    return { motto: c.motto || null, about: c.about || null, socials: socialsOf(c),
      posts: postsOf(c.id).slice(0, POSTS_PUBLIC).map((p) => ({ body: p.body, created_at: p.created_at })),
      feats_auto: featsAuto(c, branches), feats: featsOf(c.id).map((f) => ({ title: f.title, month: f.month })), mural: mural(c) };
  }
  // Campos que o Capitão e o admin editam (só os presentes no corpo). Vazio apaga.
  function pageFields(b) {
    const u = {};
    if (b.motto !== undefined) u.motto = String(b.motto ?? '').trim() ? pageText(b.motto, 1, 80, 'lema').text : null;
    if (b.about !== undefined) u.about = String(b.about ?? '').trim() ? pageText(b.about, 1, 600, 'apresentação').text : null;
    if (b.socials !== undefined) { const so = socialsOrFail(b.socials); u.socials = Object.keys(so).length ? JSON.stringify(so) : null; }
    return u;
  }
  function savePage(c, u, actor) {
    const keys = Object.keys(u);
    if (keys.length) q(`UPDATE collectives SET ${keys.map((k) => `${k} = :${k}`).join(', ')}, updated_at = :t WHERE id = :id`).run({ ...u, t: iso(), id: c.id });
    audit(actor, 'collective.page', c.id, u);
  }
  const pageFull = (c) => ({ motto: c.motto || null, about: c.about || null, socials: socialsOf(c), posts: postsOf(c.id, true), feats: featsOf(c.id, true),
    limits: { posts: POSTS_MAX, feats: FEATS_MAX } });
  function hostPage(token, b) {
    const { captain, collective: c } = capOrFail(token);
    orgOrFail(c);
    savePage(c, pageFields(b), `captain:${captain.id}`);
    return pageFull(byId(c.id));
  }
  function hostPostAdd(token, b) {
    const { captain, collective: c } = capOrFail(token);
    orgOrFail(c);
    const body = pageText(b.body, 1, 280, 'aviso');
    return tx(() => {
      if (q("SELECT COUNT(*) AS n FROM collective_posts WHERE collective_id = ? AND status = 'visivel'").get(c.id).n >= POSTS_MAX) fail(409, `no máximo ${POSTS_MAX} avisos; apague um antes`);
      const id = Number(q("INSERT INTO collective_posts (collective_id, body, captain_id, status, created_at) VALUES (?, ?, ?, 'visivel', ?)").run(c.id, body.text, captain.id, iso()).lastInsertRowid);
      audit(`captain:${captain.id}`, 'collective.post_add', c.id, { post: id });
      return { id, body: body.text, masked: body.masked };
    });
  }
  function hostFeatAdd(token, b) {
    const { captain, collective: c } = capOrFail(token);
    orgOrFail(c);
    const title = pageText(b.title, 3, 80, 'feito');
    const month = String(b.month ?? '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail(400, 'mês inválido (AAAA-MM)');
    if (month > iso().slice(0, 7)) fail(400, 'o mês não pode ser futuro');
    return tx(() => {
      if (q("SELECT COUNT(*) AS n FROM collective_feats WHERE collective_id = ? AND status = 'visivel'").get(c.id).n >= FEATS_MAX) fail(409, `no máximo ${FEATS_MAX} feitos; apague um antes`);
      const id = Number(q("INSERT INTO collective_feats (collective_id, title, month, status, created_at) VALUES (?, ?, ?, 'visivel', ?)").run(c.id, title.text, month, iso()).lastInsertRowid);
      audit(`captain:${captain.id}`, 'collective.feat_add', c.id, { feat: id });
      return { id, title: title.text, month, masked: title.masked };
    });
  }
  // O Capitão apaga o que publicou; o que a organização ocultou fica com ela (o Capitão não desfaz).
  function hostItemDel(token, kind, id) {
    const { captain, collective: c } = capOrFail(token);
    orgOrFail(c);
    const table = kind === 'aviso' ? 'collective_posts' : 'collective_feats';
    const row = q(`SELECT * FROM ${table} WHERE id = ? AND collective_id = ?`).get(Number(id), c.id) || fail(404, `${kind} não encontrado`);
    if (row.status === 'oculto') fail(409, 'Oculto pela organização; só ela pode mexer.');
    q(`DELETE FROM ${table} WHERE id = ?`).run(row.id);
    audit(`captain:${captain.id}`, `collective.${kind === 'aviso' ? 'post' : 'feat'}_del`, c.id, { id: row.id, text: row.body ?? row.title });
    return { ok: true };
  }
  function hostSetFronts(token, b) {
    const { captain, collective: c } = capOrFail(token);
    if (!Array.isArray(b.fronts)) fail(400, 'escolha pelo menos uma frente (esports ou futebol)');
    const fronts = frontsOrFail(b.fronts);
    q('UPDATE collectives SET fronts = ?, updated_at = ? WHERE id = ?').run(fronts, iso(), c.id);
    audit(`captain:${captain.id}`, 'collective.fronts', c.id, { from: c.fronts, to: fronts });
    return { fronts: fronts.split(',') };
  }
  function adminPage(id) {
    const c = byId(id) || fail(404, `${TERMOS.coletivo} não encontrada`);
    return { slug: c.slug, name: c.name, organizada: !!c.organizada, ...pageFull(c) };
  }
  function adminPagePatch(id, b, actor) {
    const c = byId(id) || fail(404, `${TERMOS.coletivo} não encontrada`);
    savePage(c, pageFields(b), actor);
    return adminPage(c.id);
  }
  function adminItemStatus(kind, id, b, actor) {
    const table = kind === 'avisos' ? 'collective_posts' : 'collective_feats';
    if (!['visivel', 'oculto'].includes(b.status)) fail(400, 'status inválido (visivel ou oculto)');
    const row = q(`SELECT * FROM ${table} WHERE id = ?`).get(Number(id)) || fail(404, 'item não encontrado');
    q(`UPDATE ${table} SET status = ? WHERE id = ?`).run(b.status, row.id);
    audit(actor, `collective.${kind === 'avisos' ? 'post' : 'feat'}_status`, row.collective_id, { id: row.id, status: b.status });
    return { ok: true, status: b.status };
  }
  // Mapa e página do local: torcidas aprovadas que têm a Toca como sede atual (braço vem com a mãe).
  const SEATED = `SELECT c.seat_venue_id AS v, c.slug, c.name, p.slug AS p_slug, p.name AS p_name FROM collectives c
    LEFT JOIN collectives p ON p.id = c.parent_id AND p.status = 'aprovado' WHERE c.status = 'aprovado'`;
  const seatedRow = (r) => ({ slug: r.slug, name: r.name, ...(r.p_slug ? { parent: { slug: r.p_slug, name: r.p_name } } : {}) });
  const seatedAt = (venueId) => q(`${SEATED} AND c.seat_venue_id = ? ORDER BY c.name`).all(venueId).map(seatedRow);
  function seatedMap() {
    const m = new Map();
    for (const r of q(`${SEATED} AND c.seat_venue_id IS NOT NULL ORDER BY c.name`).all()) {
      if (!m.has(r.v)) m.set(r.v, []);
      m.get(r.v).push(seatedRow(r));
    }
    return (venueId) => m.get(venueId) || [];
  }

  // Cria PENDENTE (fora do público até o admin aprovar). O Capitão informado é o responsável (leader_captain_id).
  // Lote 6C ("Cadastrar meu grupo"): com `scope`, a abrangência manda (estado → UF; nacional → sem UF; internacional → país), os jogos
  // (ao menos 1) derivam a atuação e o grupo de WhatsApp (opcional) entra pendente ligado à torcida. Sem `scope`, o formato antigo continua.
  function placeOrFail(b) {
    if (!SCOPES.includes(b.scope)) fail(400, 'escolha a abrangência: de um estado, nacional ou internacional');
    if (b.scope === 'nacional') return { scope: 'nacional', city: null, uf: null, ibge: null, country: 'BR' };
    if (b.scope === 'internacional') {
      const country = str(b.country, 2).toUpperCase();
      if (!/^[A-Z]{2}$/.test(country) || country === 'BR') fail(400, 'escolha o país');
      return { scope: 'internacional', city: str(b.city, 80) || null, uf: null, ibge: null, country };
    }
    const uf = str(b.uf, 2).toUpperCase();
    if (!UFS.includes(uf)) fail(400, 'escolha o estado');
    if (!str(b.city, 80)) return { scope: 'estadual', city: null, uf, ibge: null, country: 'BR' };
    const c = findCity(b.city, uf) || fail(400, 'cidade/UF não encontrada');
    return { scope: 'estadual', city: c.nome, uf: c.uf, ibge: c.ibge, country: 'BR' };
  }
  const frontsFromGames = (games) => {
    const mods = q(`SELECT id, front FROM modalities WHERE id IN (${games.map(() => '?').join(',')})`).all(...games);
    return FRONTS.filter((f) => mods.some((m) => m.front === f)).join(',');
  };
  // Capitão: com cadastro neste aparelho (X-Fan-Token), nome e WhatsApp vêm dele (o nome pode ser trocado); sem, os campos de sempre.
  function captainFrom(b, fanToken) {
    const fan = fanToken ? fanByToken(fanToken) : null;
    if (fan && !(b.captain && b.captain.whatsapp)) {
      if (!b.captain || b.captain.consent_data !== true) fail(400, 'é preciso aceitar o uso dos dados');
      const name = str(b.captain.name, 80) || fan.name;
      return { name: name.length >= 2 ? name : fan.name, whatsapp: fan.whatsapp, email: cleanEmail(b.captain.email) || fan.email || null };
    }
    return personOrFail(b.captain, TERMOS.lider);
  }
  function create(b, fanToken) {
    const name = nameOrFail(b.name);
    const v2 = b.scope !== undefined;
    const place = v2 ? placeOrFail(b) : cityOrFail(b);
    const games = v2 ? gamesOrFail(b.games, { min: 1 }) : null;
    const fronts = v2 ? frontsFromGames(games) : frontsOrFail(b.fronts ?? 'esports');
    const cap = captainFrom(b, fanToken);
    const seat = seatVenue(b.seat);
    const g = v2 && b.group && str(b.group.invite_url, 300) ? b.group : null;
    if (g && g.admin_declared !== true) fail(400, 'é preciso declarar que você é admin do grupo e aceitar as regras do diretório');
    // Lote 6D: "faz parte de uma {organizada}?" vira pedido de {braco} pendente (fluxo de sempre). "Trazer minha {coletivo}": quantas pessoas e redes.
    const mae = b.organizada_mae ? bySlug(str(b.organizada_mae, 80)) : null;
    if (b.organizada_mae && (!mae || mae.status !== 'aprovado' || !mae.organizada)) fail(400, `${TERMOS.organizada} não encontrada`);
    const declared = b.declared_members == null || b.declared_members === '' ? null : Math.max(0, Math.min(1e6, parseInt(b.declared_members, 10) || 0));
    const socials = socialsOrFail(b.socials);
    const discord = str(b.discord_url, 300) || null;
    if (discord && !DISCORD_RE.test(discord)) fail(400, 'link do Discord inválido (https://discord.gg/... ou https://discord.com/...)');
    return tx(() => {
      const slug = uniqueSlug(slugify(name));
      const id = Number(q(`INSERT INTO collectives (slug, name, city, uf, ibge, country, fronts, status, source, scope, games, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pendente', 'criada', ?, ?, ?, ?)`).run(slug, name, place.city, place.uf, place.ibge, place.country, fronts,
        v2 ? place.scope : null, games ? JSON.stringify(games) : null, iso(), iso()).lastInsertRowid);
      const capId = addCaptainRow(id, cap);
      q('UPDATE collectives SET leader_captain_id = ? WHERE id = ?').run(capId, id);
      if (seat) setSeat(byId(id), seat.id, 'public');
      q('UPDATE collectives SET declared_members = ?, socials = ?, discord_url = ? WHERE id = ?').run(declared, Object.keys(socials).length ? JSON.stringify(socials) : null, discord, id);
      if (mae) { linkCheck(byId(id), mae); braçoRequest(byId(id), mae, '', 'public', capId); }
      let group = null;
      if (g) group = groups.submitForCollective(byId(id), { invite_url: g.invite_url, listed: g.public !== false, tags: g.tags,
        name: g.multiple ? `${name} #1` : name, modality_id: games[0], uf: place.uf, city: place.city, country: place.country }, cap, 'public');
      audit('public', 'collective.create', id, { slug, seat: seat?.slug ?? null, scope: v2 ? place.scope : null, group: group?.id ?? null, braco: mae?.slug ?? null, origem: b.origem === 'trazer' ? 'trazer' : 'criar' });
      return { ok: true, slug, status: 'pendente', group: group ? { status: 'pendente', listed: g.public !== false } : null, braco: mae ? { status: 'pendente', name: mae.name } : null };
    });
  }
  // Torcida ou grupo grande que já existe pedindo entrada: vai para a fila do admin.
  function request(b) {
    const name = nameOrFail(b.name), place = cityOrFail(b);
    const members = Math.max(0, Math.min(1e6, parseInt(b.members, 10) || 0));
    const resp = personOrFail(b.responsible, 'responsável pelo pedido');
    const where = str(b.where, 200);
    if (where.length < 3) fail(400, 'conte onde vocês se reúnem');
    const social = str(b.social, 300) || null;
    if (social && !SOCIAL_RE.test(social)) fail(400, 'link de rede social precisa começar com https://');
    const message = str(b.message, 500);
    const fronts = b.fronts === undefined ? 'esports' : frontsOrFail(b.fronts);
    const payload = { name, ...place, fronts, members, responsible: resp, where, social, message };
    const id = Number(q("INSERT INTO collective_requests (kind, payload, created_at) VALUES ('entrada', ?, ?)").run(JSON.stringify(payload), iso()).lastInsertRowid);
    audit('public', 'collective.request', id, { kind: 'entrada', name });
    return { ok: true, status: 'pendente' };
  }

  // ---------- membros ----------
  function writer(token, b) {
    if (token) return { fan: fanByToken(token) || fail(401, 'cadastro não encontrado neste aparelho'), fan_token: null };
    if (!b.fan) fail(401, 'faça seu cadastro para participar');
    if (!AGE_DECL.includes(b.age_decl)) fail(400, 'Responda a pergunta da idade.');
    const { fan, token: fanToken } = registerFan(b.fan, null, true);
    q('UPDATE fans SET age_decl = ?, age_decl_at = ? WHERE id = ?').run(b.age_decl, iso(), fan.id);
    return { fan, fan_token: fanToken };
  }
  // Torna `c` a oficial do torcedor. Trocar (ter tido outra oficial antes, mesmo que já tenha saído) só uma vez, salvo pelo admin.
  function makeOfficial(fan, c, { admin = false } = {}) {
    const cur = q('SELECT collective_id FROM collective_members WHERE fan_id = ? AND official = 1').get(fan.id);
    if (cur && cur.collective_id === c.id) return;
    const isChange = fan.last_official_id != null && fan.last_official_id !== c.id;
    if (isChange && !admin && fan.official_changes >= 1) fail(409, `Você já trocou de ${TERMOS.coletivo.toLowerCase()} oficial uma vez. Para trocar de novo, fale com a organização.`);
    const t = iso();
    q('UPDATE collective_members SET official = 0, official_at = NULL WHERE fan_id = ? AND official = 1').run(fan.id);
    q(`INSERT INTO collective_members (collective_id, fan_id, official, joined_at, official_at) VALUES (?, ?, 1, ?, ?)
      ON CONFLICT (collective_id, fan_id) DO UPDATE SET official = 1, official_at = excluded.official_at`).run(c.id, fan.id, t, t);
    q(`UPDATE fans SET last_official_id = ?, official_changes = official_changes + ? WHERE id = ?`).run(c.id, isChange && !admin ? 1 : 0, fan.id);
  }
  function join(slug, token, b) {
    const c = approvedOrFail(slug);
    return tx(() => {
      const { fan, fan_token } = writer(token, b);
      const official = b.oficial === true;
      const cur = q('SELECT collective_id FROM collective_members WHERE fan_id = ? AND official = 1').get(fan.id);
      if (official && cur && cur.collective_id !== c.id) {
        fail(409, `Você já tem uma ${TERMOS.coletivo.toLowerCase()} oficial. Para trocar, use "Trocar minha ${TERMOS.coletivo.toLowerCase()} oficial".`);
      }
      if (official) makeOfficial(fan, c);
      else {
        q(`INSERT INTO collective_members (collective_id, fan_id, official, joined_at) VALUES (?, ?, 0, ?)
          ON CONFLICT (collective_id, fan_id) DO UPDATE SET official = 0, official_at = NULL`).run(c.id, fan.id, iso());
      }
      const me = membersRaw(c.id).find((x) => x.fan_id === fan.id);
      return { ok: true, status: me.status, fan_token, fan: fan_token ? { first_name: firstName(fan.name), invite_code: fan.invite_code, age_decl: b.age_decl } : undefined };
    });
  }
  function leave(slug, token) {
    const c = approvedOrFail(slug);
    const fan = fanByToken(token) || fail(401, 'cadastro não encontrado neste aparelho');
    const r = q('DELETE FROM collective_members WHERE collective_id = ? AND fan_id = ?').run(c.id, fan.id);
    if (!r.changes) fail(404, `você não é membro desta ${TERMOS.coletivo.toLowerCase()}`);
    return { ok: true };
  }
  function setMyOfficial(token, b) {
    const fan = fanByToken(token) || fail(401, 'cadastro não encontrado neste aparelho');
    const c = approvedOrFail(str(b.slug, 80));
    tx(() => makeOfficial(fan, c));
    return { ok: true, slug: c.slug, official_changes: q('SELECT official_changes FROM fans WHERE id = ?').get(fan.id).official_changes };
  }
  // /api/me: torcidas da pessoa, com status e nível (oficial primeiro).
  function mine(fanId) {
    const f = q('SELECT official_changes FROM fans WHERE id = ?').get(fanId);
    const rows = q(`SELECT c.* FROM collective_members m JOIN collectives c ON c.id = m.collective_id WHERE m.fan_id = ? AND c.status = 'aprovado'
      ORDER BY m.official DESC, c.name`).all(fanId);
    return { official_changes: f?.official_changes ?? 0, can_change: (f?.official_changes ?? 0) < 1, list: rows.map((c) => {
      const s = summary(c);
      const m = s.members.find((x) => x.fan_id === fanId);
      return { slug: c.slug, name: c.name, official: !!m.official, status: m.status, level: { id: s.level.id, nome: s.level.nome }, organizada: !!c.organizada, seat: seatOf(c) };
    }) };
  }

  // ---------- Capitão (link novo) ----------
  function captainByToken(token) {
    if (!token) return null;
    const cap = q(`SELECT k.* FROM captain_links l JOIN captains k ON k.id = l.captain_id WHERE l.token_hash = ? AND l.revoked_at IS NULL`).get(hashToken(token));
    if (!cap) return null;
    const c = byId(cap.collective_id);
    if (!c || !['aprovado', 'pausado'].includes(c.status)) return null;
    return { captain: cap, collective: c };
  }
  const capOrFail = (token) => captainByToken(token) || fail(401, 'link inválido ou revogado');
  function hostView(token) {
    const { captain, collective: c } = capOrFail(token);
    const s = summary(c);
    const req = requirements(c, s);
    const pend = q("SELECT payload, created_at FROM collective_requests WHERE collective_id = ? AND kind = 'sede' AND status = 'pendente' ORDER BY id DESC").get(c.id);
    const ls = leadersOf(c, true);
    const open = (kind) => q("SELECT * FROM collective_requests WHERE collective_id = ? AND kind = ? AND status = 'pendente' ORDER BY id DESC").get(c.id, kind);
    const dreq = open('discord'), breq = open('braco'), par = parentRow(c);
    const bp = breq ? JSON.parse(breq.payload) : null;
    // Pedidos de braço que chegaram para esta {organizada} (quem responde por ela aceita ou recusa antes do admin).
    const incoming = c.organizada ? q("SELECT * FROM collective_requests WHERE kind = 'braco' AND status = 'pendente' AND json_extract(payload, '$.parent_id') = ? ORDER BY id")
      .all(c.id).map((r) => { const p = JSON.parse(r.payload), k = byId(r.collective_id), ks = summary(k);
        return { id: r.id, name: k.name, city: k.city, uf: k.uf, effective: ks.level.effective, level: { id: ks.level.id, nome: ks.level.nome }, message: p.message || '', accepted: !!p.parent_accepted_at }; }) : [];
    return {
      slug: c.slug, name: c.name, status: c.status, city: c.city, uf: c.uf, organizada: !!c.organizada, tags: tagsOf(c), tags_max: C('tags_max'),
      fronts: c.fronts.split(','), page: c.organizada ? pageFull(c) : null,
      level: s.level, counts: s.counts, seat: seatOf(c),
      members: s.members.map((m) => ({ name: firstName(m.name), status: m.status })),
      leaders: ls.map((x) => ({ name: firstName(x.name), role: x.role })), me: { name: firstName(captain.name), role: ls.find((x) => x.id === captain.id)?.role || 'lider' },
      requirements: req, quota: quota(c, s.counts.officials), discord_hint: discordHint(c, s.level), discord_url: c.discord_url || null,
      seat_request: pend ? { venue: JSON.parse(pend.payload).venue_name || null, created_at: pend.created_at } : null,
      discord: { eligible: discordHint(c, s.level), missing: c.organizada ? 0 : missingFor('discord_a_partir_de', s), requested: !!dreq, url: c.discord_url || null },
      braco: { eligible: !c.organizada && !par && !branchesOf(c.id).length, missing: missingFor('braco_a_partir_de', s), parent: par ? { slug: par.slug, name: par.name } : null,
        request: bp ? { parent: bp.parent_name, accepted: !!bp.parent_accepted_at } : null },
      branches: branchesOf(c.id).map((b) => ({ slug: b.slug, name: b.name, city: b.city, uf: b.uf })), branch_requests: incoming,
      scope: scopeOf(c), country: c.country, games: gamesOf(c), groups: groups.ofCollective(c.id), next_group_name: nextGroupName(c),
      jornada: { approved: c.status === 'aprovado', organizada: !!c.organizada, level: s.level.id, effective: s.level.effective, captains: captainsOf(c.id).length,
        officials: s.counts.officials },
    };
  }
  // Lote 6C: "Meus grupos de WhatsApp" no painel. Nome sugerido "<torcida> #N" (N = próximo número); entra pendente para o admin.
  function nextGroupName(c) {
    const n = q('SELECT COUNT(*) AS n, MAX(series_order) AS mx FROM groups WHERE collective_id = ?').get(c.id);
    return `${c.name} #${(n.mx ?? n.n) + 1}`;
  }
  function hostAddGroup(token, b) {
    const { captain, collective: c } = capOrFail(token);
    if (b.admin_declared !== true) fail(400, 'é preciso declarar que você é admin do grupo e aceitar as regras do diretório');
    const games = gamesOf(c);
    const name = str(b.name, 100) || nextGroupName(c);
    return tx(() => {
      const r = groups.submitForCollective(c, { invite_url: b.invite_url, listed: b.public !== false, tags: b.tags, name: furiaCaps(name),
        modality_id: games[0] || null, uf: c.uf, city: c.city, country: c.country }, { name: captain.name, whatsapp: captain.whatsapp }, `captain:${captain.id}`);
      return { ok: true, status: r.status, name: furiaCaps(name) };
    });
  }
  // Pedido de canal no Discord: vira demanda na fila do admin, que cria o canal à mão e cola o link. Um aberto por torcida.
  function hostDiscordRequest(token) {
    const { captain, collective: c } = capOrFail(token);
    const s = summary(c);
    if (c.discord_url) fail(409, 'esta ' + TERMOS.coletivo.toLowerCase() + ' já tem canal no Discord');
    if (!discordHint(c, s.level)) fail(403, missingMsg(missingFor('discord_a_partir_de', s), 'pedir o canal'));
    return tx(() => {
      if (q("SELECT 1 FROM collective_requests WHERE collective_id = ? AND kind = 'discord' AND status = 'pendente'").get(c.id)) fail(409, 'já existe um pedido de canal em análise');
      const id = Number(q("INSERT INTO collective_requests (kind, collective_id, payload, created_at) VALUES ('discord', ?, ?, ?)")
        .run(c.id, JSON.stringify({ by: captain.id }), iso()).lastInsertRowid);
      audit(`captain:${captain.id}`, 'collective.discord_request', c.id, { request: id });
      return { ok: true, status: 'pendente' };
    });
  }
  // Pedido para ser braço de uma {organizada}: (1) quem responde pela mãe aceita; (2) o admin aprova. Só então vale.
  function hostBracoRequest(token, b) {
    const { captain, collective: c } = capOrFail(token);
    const s = summary(c);
    if (c.organizada) fail(400, `uma ${TERMOS.organizada} não pode ser ${TERMOS.braco.toLowerCase()} de outra`);
    if (c.parent_id) fail(409, `esta ${TERMOS.coletivo.toLowerCase()} já é ${TERMOS.braco.toLowerCase()}`);
    const miss = missingFor('braco_a_partir_de', s);
    // Lote 6D: "Sua {coletivo} faz parte de uma {organizada}?" pode ser respondido antes da faixa mínima (antecipado: true). O pedido
    // fica pendente; o vínculo só vale com o aceite da {organizada}, a aprovação do admin E a faixa mínima de membros (conferida na aprovação).
    if (miss > 0 && b.antecipado !== true) fail(403, missingMsg(miss, `pedir para ser ${TERMOS.braco.toLowerCase()}`));
    const parent = bySlug(str(b.mae, 80));
    linkCheck(c, parent);
    return braçoRequest(c, parent, str(b.message, 300), `captain:${captain.id}`, captain.id);
  }
  function braçoRequest(c, parent, message, actor, by) {
    return tx(() => {
      if (q("SELECT 1 FROM collective_requests WHERE collective_id = ? AND kind = 'braco' AND status = 'pendente'").get(c.id)) fail(409, `já existe um pedido de ${TERMOS.braco.toLowerCase()} em análise`);
      const id = Number(q("INSERT INTO collective_requests (kind, collective_id, payload, created_at) VALUES ('braco', ?, ?, ?)")
        .run(c.id, JSON.stringify({ parent_id: parent.id, parent_name: parent.name, message, by, parent_accepted_at: null, parent_accepted_by: null }), iso()).lastInsertRowid);
      audit(actor, 'collective.branch_request', c.id, { request: id, parent_id: parent.id });
      return { ok: true, status: 'pendente' };
    });
  }
  // Quem responde pela mãe (qualquer {lider} dela, inclusive o {comandante}) aceita ou recusa. Aceitar NÃO vincula.
  function hostBracoDecide(token, reqId, b) {
    const { captain, collective: c } = capOrFail(token);
    const r = q("SELECT * FROM collective_requests WHERE id = ? AND kind = 'braco' AND status = 'pendente'").get(Number(reqId));
    const p = r ? JSON.parse(r.payload) : null;
    if (!r || p.parent_id !== c.id) fail(404, 'pedido não encontrado');
    if (!['aceito', 'recusado'].includes(b.status)) fail(400, 'status inválido (aceito ou recusado)');
    const actor = `captain:${captain.id}`;
    tx(() => {
      if (b.status === 'recusado') q("UPDATE collective_requests SET status = 'recusado', decided_at = ?, decided_by = ? WHERE id = ?").run(iso(), actor, r.id);
      else q('UPDATE collective_requests SET payload = ? WHERE id = ?').run(JSON.stringify({ ...p, parent_accepted_at: iso(), parent_accepted_by: captain.id }), r.id);
      audit(actor, 'collective.branch_parent_decide', r.collective_id, { request: r.id, status: b.status });
    });
    return { ok: true, status: b.status };
  }
  // Desfazer: o braço sai da mãe (slug nulo) ou a mãe solta um braço (slug do braço). Ninguém perde membros nem sede.
  function hostBracoEnd(token, slug) {
    const { captain, collective: c } = capOrFail(token);
    const child = slug ? bySlug(slug) : c;
    if (!child || !child.parent_id || (slug ? child.parent_id !== c.id : false)) fail(404, `${TERMOS.braco} não encontrada`);
    tx(() => setParent(child, null, `captain:${captain.id}`, slug ? 'mae' : 'braco'));
    return { ok: true };
  }
  function hostSetTags(token, tags) {
    const { captain, collective: c } = capOrFail(token);
    if (!c.organizada) fail(403, `Tags são só da ${TERMOS.organizada}.`);
    const out = tagsClean(tags);
    q('UPDATE collectives SET tags = ?, updated_at = ? WHERE id = ?').run(out.join(',') || null, iso(), c.id);
    audit(`captain:${captain.id}`, 'collective.tags', c.id, { tags: out });
    return { tags: out };
  }
  function tagsClean(tags) {
    const list = (Array.isArray(tags) ? tags : String(tags ?? '').split(',')).map((x) => furiaCaps(str(String(x).replace(/,/g, ' '), 40))).filter(Boolean);
    if (list.length > C('tags_max')) fail(400, `no máximo ${C('tags_max')} tags`);
    for (const t of list) {
      if (t.length < 2 || t.length > 20) fail(400, 'cada tag precisa de 2 a 20 caracteres');
      if (maskContacts(t).masked) fail(400, 'tag não pode ter telefone, e-mail ou link');
    }
    return [...new Set(list)];
  }
  function hostSeatRequest(token, b) {
    const { captain, collective: c } = capOrFail(token);
    const v = seatVenue(b.venue);
    if ((v?.id ?? null) === (c.seat_venue_id ?? null)) fail(409, `esta já é a ${TERMOS.toca_oficial} atual`);
    return tx(() => {
      q("UPDATE collective_requests SET status = 'recusado', decided_at = ?, decided_by = 'substituido' WHERE collective_id = ? AND kind = 'sede' AND status = 'pendente'").run(iso(), c.id);
      const id = Number(q("INSERT INTO collective_requests (kind, collective_id, payload, created_at) VALUES ('sede', ?, ?, ?)")
        .run(c.id, JSON.stringify({ venue_id: v?.id ?? null, venue_name: v?.name ?? null, by: captain.id }), iso()).lastInsertRowid);
      audit(`captain:${captain.id}`, 'collective.seat_request', c.id, { request: id, venue_id: v?.id ?? null });
      return { ok: true, status: 'pendente' };
    });
  }

  // ---------- admin ----------
  function adminList({ status, q: text } = {}) {
    const needle = String(text || '').toLowerCase();
    return q('SELECT * FROM collectives WHERE (? IS NULL OR status = ?) ORDER BY (status = \'pendente\') DESC, created_at DESC').all(status || null, status || null)
      .filter((c) => !needle || c.name.toLowerCase().includes(needle) || String(c.city).toLowerCase().includes(needle))
      .map((c) => {
        const s = summary(c);
        return { ...c, organizada: !!c.organizada, is_demo: !!c.is_demo, fronts: c.fronts.split(','), tags: c.tags ? c.tags.split(',') : [], seat: seatOf(c),
          level: s.level, counts: s.counts, captains: leadersOf(c, true), requirements: requirements(c, s), quota: quota(c, s.counts.officials),
          discord_hint: discordHint(c, s.level), parent: c.parent_id ? (({ id, slug, name }) => ({ id, slug, name }))(byId(c.parent_id) || {}) : null,
          branches: q('SELECT COUNT(*) AS n FROM collectives WHERE parent_id = ?').get(c.id).n, scope: scopeOf(c), games: gamesOf(c),
          groups_pending: q("SELECT COUNT(*) AS n FROM groups WHERE collective_id = ? AND status = 'pendente'").get(c.id).n };
      });
  }
  function adminMembers(id) {
    const c = byId(id) || fail(404, `${TERMOS.coletivo} não encontrada`);
    return membersRaw(c.id).map((m) => ({ fan_id: m.fan_id, name: m.name, phone: maskPhone(m.whatsapp), official: !!m.official, status: m.status, joined_at: m.joined_at, seat_checkins: m.seat_checkins }));
  }
  function adminCreate(b, actor) {
    const name = nameOrFail(b.name), place = cityOrFail(b), fronts = frontsOrFail(b.fronts ?? 'esports');
    const seat = seatVenue(b.seat);
    const status = b.status === undefined ? 'aprovado' : STATUS.includes(b.status) ? b.status : fail(400, 'status inválido');
    const declared = b.declared_members == null || b.declared_members === '' ? null : Math.max(0, Math.min(1e6, parseInt(b.declared_members, 10) || 0));
    const cap = b.captain && (b.captain.name || b.captain.whatsapp) ? personOrFail({ ...b.captain, consent_data: true }, TERMOS.lider) : null;
    return tx(() => {
      const slug = uniqueSlug(slugify(name));
      const id = Number(q(`INSERT INTO collectives (slug, name, city, uf, ibge, country, fronts, status, organizada, organizada_at, declared_members, source, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'admin', ?, ?)`).run(slug, name, place.city, place.uf, place.ibge, place.country, fronts, status,
        b.organizada ? 1 : 0, b.organizada ? iso() : null, declared, iso(), iso()).lastInsertRowid);
      if (cap) q('UPDATE collectives SET leader_captain_id = ? WHERE id = ?').run(addCaptainRow(id, cap), id);
      if (seat) setSeat(byId(id), seat.id, actor);
      audit(actor, 'collective.create', id, { slug, status, organizada: !!b.organizada, declared_members: declared });
      return { id, slug, status };
    });
  }
  function adminUpdate(id, b, actor) {
    const c = byId(id) || fail(404, `${TERMOS.coletivo} não encontrada`);
    const u = {};
    if (b.name !== undefined) u.name = nameOrFail(b.name);
    if (b.status !== undefined) { if (!STATUS.includes(b.status)) fail(400, 'status inválido'); u.status = b.status; }
    if (b.fronts !== undefined) u.fronts = frontsOrFail(b.fronts);
    if (b.tags !== undefined) u.tags = tagsClean(b.tags).join(',') || null;
    if (b.discord_url !== undefined) {
      const d = str(b.discord_url, 300) || null;
      if (d && !DISCORD_RE.test(d)) fail(400, 'link do Discord inválido (https://discord.gg/... ou https://discord.com/...)');
      u.discord_url = d;
    }
    if (b.group_id !== undefined) {
      const g = b.group_id === null || b.group_id === '' ? null : q('SELECT id FROM groups WHERE id = ? OR slug = ?').get(Number(b.group_id) || -1, String(b.group_id));
      if (b.group_id !== null && b.group_id !== '' && !g) fail(400, 'grupo não encontrado');
      u.group_id = g?.id ?? null;
    }
    if (b.organizada !== undefined) { u.organizada = b.organizada ? 1 : 0; if (u.organizada !== c.organizada) u.organizada_at = u.organizada ? iso() : null; }
    // Vincular/desvincular direto pelo admin (aceita id ou slug da mãe; vazio desfaz). Virar {organizada} exige desvincular antes.
    let parent;
    if (b.parent !== undefined) {
      parent = b.parent === null || b.parent === '' ? null : (/^\d+$/.test(String(b.parent)) ? byId(b.parent) : bySlug(String(b.parent))) || fail(400, `${TERMOS.organizada} não encontrada`);
      if (parent) linkCheck({ ...c, organizada: u.organizada ?? c.organizada }, parent);
    }
    if (u.organizada && (parent === undefined ? c.parent_id : parent)) fail(409, `desfaça o vínculo de ${TERMOS.braco.toLowerCase()} antes de marcar como ${TERMOS.organizada}`);
    if (u.organizada === 0 && c.organizada && q('SELECT 1 FROM collectives WHERE parent_id = ?').get(c.id)) fail(409, `desfaça os ${TERMOS.bracos.toLowerCase()} antes de tirar a marca de ${TERMOS.organizada}`);
    if (b.declared_members !== undefined) u.declared_members = b.declared_members === null || b.declared_members === '' ? null : Math.max(0, parseInt(b.declared_members, 10) || 0);
    if (b.leader_captain_id !== undefined) {
      if (b.leader_captain_id !== null && !q('SELECT 1 FROM captains WHERE id = ? AND collective_id = ?').get(Number(b.leader_captain_id), c.id)) fail(400, `${TERMOS.lider} não é desta ${TERMOS.coletivo.toLowerCase()}`);
      u.leader_captain_id = b.leader_captain_id === null ? null : Number(b.leader_captain_id);
    }
    const seat = b.seat !== undefined ? seatVenue(b.seat) : undefined;
    tx(() => {
      const keys = Object.keys(u);
      if (keys.length) q(`UPDATE collectives SET ${keys.map((k) => `${k} = :${k}`).join(', ')}, updated_at = :t WHERE id = :id`).run({ ...u, t: iso(), id: c.id });
      if (seat !== undefined) setSeat(c, seat?.id ?? null, actor);
      // Lote 6C: aprovar a torcida pode aprovar junto os grupos de WhatsApp dela que estão pendentes (o admin escolhe).
      if (u.status === 'aprovado' && b.approve_groups === true) {
        const r = q("UPDATE groups SET status = 'aprovado', updated_at = ? WHERE collective_id = ? AND status = 'pendente'").run(iso(), c.id);
        audit(actor, 'collective.approve_groups', c.id, { groups: r.changes });
      }
      if (parent !== undefined && (parent?.id ?? null) !== (c.parent_id ?? null)) {
        setParent(c, parent?.id ?? null, actor, 'admin');
        if (parent) q("UPDATE collective_requests SET status = 'recusado', decided_at = ?, decided_by = 'substituido' WHERE collective_id = ? AND kind = 'braco' AND status = 'pendente'").run(iso(), c.id);
      }
      audit(actor, 'collective.update', c.id, { ...u, ...(seat !== undefined ? { seat: seat?.slug ?? null } : {}) });
    });
    return adminList({}).find((x) => x.id === c.id);
  }
  // Admin troca a oficial sem limite (vai para o log).
  function adminSetOfficial(id, fanId, actor) {
    const c = byId(id) || fail(404, `${TERMOS.coletivo} não encontrada`);
    if (c.status !== 'aprovado') fail(409, `${TERMOS.coletivo} não aprovada`);
    const fan = q('SELECT * FROM fans WHERE id = ?').get(Number(fanId)) || fail(404, 'torcedor não encontrado');
    const before = q('SELECT collective_id FROM collective_members WHERE fan_id = ? AND official = 1').get(fan.id)?.collective_id ?? null;
    tx(() => makeOfficial(fan, c, { admin: true }));
    audit(actor, 'collective.official', c.id, { fan_id: fan.id, from: before });
    return { ok: true };
  }
  function adminAddCaptain(id, b, actor) {
    const c = byId(id) || fail(404, `${TERMOS.coletivo} não encontrada`);
    const p = personOrFail({ ...b, consent_data: true }, TERMOS.lider);
    const qt = quota(c);
    const counts = C('comandante_conta_na_cota') || c.leader_captain_id; // sem responsável, o primeiro vira responsável e não conta
    if (counts && qt.used + 1 > qt.max) {
      const falta = qt.used * C('capitao_a_cada') - officialCount(c.id);
      fail(409, `Cota de ${TERMOS.lideres} cheia (${qt.max}). ${falta === 1 ? 'Falta' : 'Faltam'} ${falta} ${falta === 1 ? 'membro oficial' : 'membros oficiais'} para mais um.`);
    }
    return tx(() => {
      const capId = addCaptainRow(c.id, p);
      if (!c.leader_captain_id) q('UPDATE collectives SET leader_captain_id = ? WHERE id = ?').run(capId, c.id);
      audit(actor, 'captain.add', c.id, { captain_id: capId, name: p.name });
      return { id: capId };
    });
  }
  function adminRemoveCaptain(capId, actor) {
    const k = q('SELECT * FROM captains WHERE id = ?').get(Number(capId)) || fail(404, `${TERMOS.lider} não encontrado`);
    tx(() => {
      q('DELETE FROM captains WHERE id = ?').run(k.id);
      q('UPDATE collectives SET leader_captain_id = NULL WHERE id = ? AND leader_captain_id = ?').run(k.collective_id, k.id);
      audit(actor, 'captain.remove', k.collective_id, { captain_id: k.id, name: k.name });
    });
    return { ok: true };
  }
  function createCaptainLink(capId, actor) {
    const k = q('SELECT * FROM captains WHERE id = ?').get(Number(capId)) || fail(404, `${TERMOS.lider} não encontrado`);
    const c = byId(k.collective_id);
    if (!['aprovado', 'pausado'].includes(c.status)) fail(409, `só ${TERMOS.coletivos.toLowerCase()} aprovadas recebem link`);
    const token = randomToken(32);
    tx(() => {
      q('UPDATE captain_links SET revoked_at = ? WHERE captain_id = ? AND revoked_at IS NULL').run(iso(), k.id);
      q('INSERT INTO captain_links (captain_id, token_hash, created_at) VALUES (?, ?, ?)').run(k.id, hashToken(token), iso());
      audit(actor, 'captain_link.create', k.collective_id, { captain_id: k.id });
    });
    return token;
  }
  function revokeCaptainLinks(capId, actor) {
    const r = q('UPDATE captain_links SET revoked_at = ? WHERE captain_id = ? AND revoked_at IS NULL').run(iso(), Number(capId));
    audit(actor, 'captain_link.revoke', capId, { revoked: r.changes });
    return r.changes;
  }
  function adminRequests(status = 'pendente') {
    return q(`SELECT r.*, c.name AS collective_name, c.slug AS collective_slug FROM collective_requests r LEFT JOIN collectives c ON c.id = r.collective_id
      WHERE (? IS NULL OR r.status = ?) ORDER BY r.id DESC LIMIT 500`).all(status || null, status || null)
      .map((r) => ({ ...r, payload: JSON.parse(r.payload) }));
  }
  // Aprovar entrada cria a torcida (com o responsável como Capitão); aprovar sede troca a sede e fecha a anterior no histórico.
  function decideRequest(id, b, actor) {
    const r = q('SELECT * FROM collective_requests WHERE id = ?').get(Number(id)) || fail(404, 'solicitação não encontrada');
    if (r.status !== 'pendente') fail(409, 'solicitação já decidida');
    if (!['aprovado', 'recusado'].includes(b.status)) fail(400, 'status inválido (aprovado ou recusado)');
    const p = JSON.parse(r.payload);
    return tx(() => {
      let created = null;
      if (b.status === 'aprovado' && r.kind === 'entrada') {
        const slug = uniqueSlug(slugify(p.name));
        const cid = Number(q(`INSERT INTO collectives (slug, name, city, uf, ibge, country, fronts, status, organizada, organizada_at, declared_members, source, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'aprovado', ?, ?, ?, 'solicitacao', ?, ?)`).run(slug, p.name, p.city, p.uf, p.ibge, p.country || 'BR', p.fronts || 'esports',
          b.organizada ? 1 : 0, b.organizada ? iso() : null, p.members || null, iso(), iso()).lastInsertRowid);
        q('UPDATE collectives SET leader_captain_id = ? WHERE id = ?').run(addCaptainRow(cid, p.responsible), cid);
        q('UPDATE collective_requests SET collective_id = ? WHERE id = ?').run(cid, r.id);
        created = { id: cid, slug };
      }
      // Discord: o admin cria o canal à mão e cola o link; só então ele aparece na página pública.
      if (b.status === 'aprovado' && r.kind === 'discord') {
        const d = str(b.discord_url, 300);
        if (!DISCORD_RE.test(d)) fail(400, 'cole o link do canal (https://discord.gg/... ou https://discord.com/...)');
        q('UPDATE collectives SET discord_url = ?, updated_at = ? WHERE id = ?').run(d, iso(), r.collective_id);
      }
      // Braço: só depois do aceite da mãe; revalida as regras do vínculo na hora.
      if (b.status === 'aprovado' && r.kind === 'braco') {
        if (!p.parent_accepted_at) fail(409, `falta quem responde pela ${TERMOS.organizada} aceitar`);
        const child = byId(r.collective_id) || fail(404, `${TERMOS.coletivo} não encontrada`);
        if (child.parent_id) fail(409, `esta ${TERMOS.coletivo.toLowerCase()} já é ${TERMOS.braco.toLowerCase()}`);
        if (child.status !== 'aprovado') fail(409, `aprove a ${TERMOS.coletivo.toLowerCase()} antes do pedido de ${TERMOS.braco.toLowerCase()}`);
        // Lote 6D: pedido feito antes da faixa mínima (no cadastro ou antecipado no painel) só vira vínculo com a faixa cumprida.
        const miss = missingFor('braco_a_partir_de', summary(child));
        if (miss > 0) fail(409, missingMsg(miss, `virar ${TERMOS.braco.toLowerCase()}`));
        linkCheck(child, byId(p.parent_id));
        setParent(child, p.parent_id, actor, 'pedido');
      }
      if (b.status === 'aprovado' && r.kind === 'sede') {
        const c = byId(r.collective_id) || fail(404, `${TERMOS.coletivo} não encontrada`);
        if (p.venue_id && !q("SELECT 1 FROM venues WHERE id = ? AND status = 'aprovado'").get(p.venue_id)) fail(409, 'o local pedido não está mais aprovado');
        setSeat(c, p.venue_id ?? null, actor);
      }
      q('UPDATE collective_requests SET status = ?, decided_at = ?, decided_by = ? WHERE id = ?').run(b.status, iso(), actor, r.id);
      audit(actor, 'collective.request_decide', r.id, { kind: r.kind, status: b.status, created });
      return { ok: true, created };
    });
  }
  const pendingLabels = () => q(`SELECT name AS label FROM collectives WHERE status = 'pendente'
    UNION ALL SELECT CASE r.kind WHEN 'sede' THEN '${TERMOS.toca_oficial}: ' || COALESCE(c.name, '?') WHEN 'discord' THEN 'Discord: ' || COALESCE(c.name, '?')
      WHEN 'braco' THEN 'pedido de ${TERMOS.braco.toLowerCase()}: ' || COALESCE(c.name, '?') ELSE json_extract(r.payload, '$.name') END
    FROM collective_requests r LEFT JOIN collectives c ON c.id = r.collective_id WHERE r.status = 'pendente'
    UNION ALL SELECT 'evento: ' || e.title || ' (' || c.name || ')' FROM collective_events e JOIN collectives c ON c.id = e.collective_id WHERE e.status = 'pendente'`).all();

  // ---------- migração: cada local com apelido vira uma torcida com a Toca oficial ali (idempotente) ----------
  // A torcida só nasce APROVADA se o local está aprovado (o apelido já aparecia em público com ele). Local pendente, recusado ou
  // pausado gera torcida PENDENTE, que cai na fila do admin: texto que a organização não revisou não vai ao ar no reinício.
  function migrateNicknames() {
    const rows = q(`SELECT v.* FROM venues v WHERE v.nickname IS NOT NULL AND trim(v.nickname) != ''
      AND NOT EXISTS (SELECT 1 FROM collective_seats s JOIN collectives c ON c.id = s.collective_id WHERE c.source = 'migracao' AND s.venue_id = v.id)`).all();
    if (!rows.length) return 0;
    tx(() => {
      for (const v of rows) {
        const t = v.created_at || iso();
        const slug = uniqueSlug(slugify(v.nickname));
        const status = v.status === 'aprovado' ? 'aprovado' : 'pendente';
        const id = Number(q(`INSERT INTO collectives (slug, name, city, uf, ibge, country, fronts, status, seat_venue_id, source, is_demo, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'migracao', ?, ?, ?)`).run(slug, furiaCaps(String(v.nickname).trim().slice(0, 60)), v.city, v.uf, v.ibge, v.country, v.fronts, status, v.id, v.is_demo, t, t).lastInsertRowid);
        q('INSERT INTO collective_seats (collective_id, venue_id, from_at) VALUES (?, ?, ?)').run(id, v.id, t);
        const h = q('SELECT name, whatsapp FROM hosts WHERE venue_id = ? ORDER BY id LIMIT 1').get(v.id);
        if (h) q('UPDATE collectives SET leader_captain_id = ? WHERE id = ?').run(Number(q('INSERT INTO captains (collective_id, name, whatsapp, created_at) VALUES (?, ?, ?, ?)')
          .run(id, h.name, h.whatsapp, t).lastInsertRowid), id);
        audit('system', 'collective.migrate', id, { venue_id: v.id, slug, status });
      }
    });
    return rows.length;
  }
  const deleteDemo = () => q('DELETE FROM collectives WHERE is_demo = 1').run().changes;

  return {
    CFG, listPublic, publicOne, seatedAt, seatedMap, create, request, join, leave, setMyOfficial, mine,
    captainByToken, hostView, hostAddGroup, officialCount, gamesOf, scopeOf, byId, bySlug, hostSetTags, hostSetFronts, hostPage, hostPostAdd, hostFeatAdd, hostItemDel, adminPage, adminPagePatch, adminItemStatus, hostSeatRequest, hostDiscordRequest, hostBracoRequest, hostBracoDecide, hostBracoEnd,
    adminList, adminMembers, adminCreate, adminUpdate, adminSetOfficial, adminAddCaptain, adminRemoveCaptain, createCaptainLink, revokeCaptainLinks,
    adminRequests, decideRequest, pendingLabels, migrateNicknames, deleteDemo,
  };
}

module.exports = { createTorcidas, TORCIDAS_CFG: CFG, TERMOS, furiaCaps };
