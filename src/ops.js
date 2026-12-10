'use strict';
// Lote 4C: kit e relatório do capitão, mural de fotos, checklist por jogo, avaliações, oferta do parceiro,
// caravanas e painel de saúde. Público só vê agregados e primeiro nome; nada aqui chama serviço externo.
const fs = require('node:fs');
const path = require('node:path');
const { findCity, cityPath } = require('./geo');
const { confirmedSql, fail, firstName, randomToken, str } = require('./util');
const parceiros = require('./parceiros');

const PHOTO_STATUS = ['pendente', 'aprovada', 'recusada'];
const CARAVAN_STATUS = ['pendente', 'aprovada', 'recusada', 'encerrada'];
const PHOTO_MAX = 5 * 1024 * 1024;
const PHOTOS_PER_MATCH = 3;
const PHOTO_PAGE = 12;
const PHOTO_REPORTS_TO_HIDE = 3;
const REVIEW_OPENS_MS = 2 * 3600e3;
const REVIEW_EDIT_MS = 7 * 86400e3;
const REVIEW_MIN_PUBLIC = 5;
const FILE_RE = /^[A-Za-z0-9_-]{16,40}\.(jpg|png)$/;
// Check-in válido = o lançamento de check-in dele não foi anulado (mesma regra do Lote 4B).
const VALID_CHECKIN = "NOT EXISTS (SELECT 1 FROM points_ledger vl WHERE vl.reason = 'checkin' AND vl.ref = 'checkin:' || c.id AND vl.voided_at IS NOT NULL)";

// ---------- limpeza de metadados (sem dependência) ----------
// Lista de PERMISSÃO: só passa o que é necessário para decodificar a imagem e a cor. Todo o resto cai:
// EXIF (GPS, aparelho, data, miniatura), XMP, IPTC, comentário, blocos de fabricante, MPF, e qualquer byte depois do fim
// da imagem (ex.: o vídeo de uma "foto com movimento"). A única informação preservada do EXIF é a orientação.
const startsWith = (b, s) => b.length >= s.length && b.toString('latin1', 0, s.length) === s;
function exifOrientation(body) {
  if (!startsWith(body, 'Exif\0\0')) return 0;
  const t = body.subarray(6);
  try {
    const le = t[0] === 0x49 && t[1] === 0x49;
    if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) return 0;
    const u16 = (o) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
    const u32 = (o) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
    if (u16(2) !== 42) return 0;
    const ifd = u32(4), n = Math.min(u16(ifd), 200);
    for (let k = 0; k < n; k++) {
      const e = ifd + 2 + k * 12;
      if (u16(e) === 0x0112) { const v = u16(e + 8); return v >= 1 && v <= 8 ? v : 0; }
    }
  } catch { return 0; }
  return 0;
}
// EXIF mínimo: um único campo (Orientation), sem mais nada.
const orientationSegment = (v) => Buffer.concat([Buffer.from([0xff, 0xe1, 0x00, 0x22]), Buffer.from('Exif\0\0', 'latin1'),
  Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, v, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])]);
function keepJpeg(m, body) {
  if (m === 0xda || m === 0xdb || m === 0xdd || m === 0xdc) return true; // SOS, DQT, DRI, DNL
  if (m >= 0xc0 && m <= 0xcf && m !== 0xc8) return true;                  // SOFn, DHT, DAC
  if (m === 0xe0) return startsWith(body, 'JFIF\0');                      // JFIF sim; JFXX (miniatura) não
  if (m === 0xe2) return startsWith(body, 'ICC_PROFILE\0');               // perfil de cor sim; MPF não
  if (m === 0xee) return startsWith(body, 'Adobe');                       // transformação de cor
  return false;
}
function stripJpeg(buf) {
  const bad = () => fail(400, 'JPEG inválido');
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) bad();
  const out = [buf.subarray(0, 2)];
  let i = 2, orientation = 0, scans = 0;
  for (;;) {
    if (i + 1 >= buf.length || buf[i] !== 0xff) bad();
    let m = buf[i + 1];
    while (m === 0xff) { i++; if (i + 1 >= buf.length) bad(); m = buf[i + 1]; }
    if (m === 0xd9) { if (!scans) bad(); out.push(Buffer.from([0xff, 0xd9])); break; } // fim da imagem: o que vier depois é descartado
    if (m === 0xd8 || m === 0x00) bad();
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) { i += 2; continue; }
    if (i + 4 > buf.length) bad();
    const len = buf.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > buf.length) bad();
    const seg = buf.subarray(i, i + 2 + len), body = seg.subarray(4);
    if (m === 0xe1 && !orientation) orientation = exifOrientation(body);
    if (keepJpeg(m, body)) out.push(seg);
    i += 2 + len;
    if (m === 0xda) { // dados comprimidos: vão até o próximo marcador de verdade
      scans++;
      const start = i;
      for (;;) {
        const j = buf.indexOf(0xff, i);
        if (j < 0 || j + 1 >= buf.length) bad();
        const n = buf[j + 1];
        if (n === 0x00 || (n >= 0xd0 && n <= 0xd7)) { i = j + 2; continue; }
        if (n === 0xff) { i = j + 1; continue; }
        i = j; break;
      }
      out.push(buf.subarray(start, i));
    }
  }
  if (orientation > 1) out.splice(out.length > 1 && out[1][1] === 0xe0 ? 2 : 1, 0, orientationSegment(orientation));
  return Buffer.concat(out);
}
// PNG: só os blocos de imagem e de cor; termina no IEND.
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_KEEP = ['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'bKGD', 'pHYs', 'cICP'];
function stripPng(buf) {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIG)) fail(400, 'PNG inválido');
  const out = [PNG_SIG];
  let i = 8, end = false;
  while (!end) {
    if (i + 12 > buf.length) fail(400, 'PNG inválido');
    const len = buf.readUInt32BE(i), type = buf.toString('latin1', i + 4, i + 8), next = i + 12 + len;
    if (next > buf.length) fail(400, 'PNG inválido');
    if (PNG_KEEP.includes(type)) out.push(buf.subarray(i, next));
    end = type === 'IEND';
    i = next;
  }
  return Buffer.concat(out);
}
// WebP (só na foto do cadastro de local): mantém imagem, alfa, animação e perfil de cor; tira EXIF e XMP.
const WEBP_KEEP = ['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP'];
function stripWebp(buf) {
  const bad = () => fail(400, 'WebP inválido');
  if (buf.length < 20 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') bad();
  const end = Math.min(buf.length, 8 + buf.readUInt32LE(4));
  const out = [];
  let i = 12;
  while (i + 8 <= end) {
    const type = buf.toString('latin1', i, i + 4), len = buf.readUInt32LE(i + 4), next = i + 8 + len + (len & 1);
    if (i + 8 + len > end) bad();
    if (WEBP_KEEP.includes(type)) {
      let chunk = Buffer.from(buf.subarray(i, Math.min(next, end)));
      if (chunk.length < 8 + len + (len & 1)) chunk = Buffer.concat([chunk, Buffer.alloc(1)]);
      if (type === 'VP8X' && len >= 1) chunk[8] &= ~0x0c; // desliga os avisos de EXIF e XMP
      out.push(chunk);
    }
    i = next;
  }
  if (!out.length) bad();
  const body = Buffer.concat(out), head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(4 + body.length, 4); head.write('WEBP', 8, 'latin1');
  return Buffer.concat([head, body]);
}

function httpsUrlOrFail(v) {
  let u;
  try { u = new URL(String(v || '').trim()); } catch { fail(400, 'site inválido (use https://)'); }
  if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) fail(400, 'site inválido (use https://)');
  return u.href.slice(0, 300);
}

function createOps({ store, uploadDir, textos, publicUrl }) {
  const { db, tx, audit, now, fanByToken, hostVenue, MATCH_COLS } = store;
  const q = (sql) => db.prepare(sql);
  const iso = (t = now()) => new Date(t).toISOString();
  const photoDir = path.join(uploadDir, 'mural');
  const HOST_ITEMS = Object.keys(textos.host_checklist || {});
  const fanOrFail = (token) => fanByToken(token) || fail(401, 'cadastro não encontrado neste aparelho');
  const validCheckin = (fanId, venueId, matchId) => q(`SELECT c.id, c.screening_id FROM checkins c JOIN screenings s ON s.id = c.screening_id
    WHERE c.fan_id = ? AND s.venue_id = ? AND c.match_id = ? AND ${VALID_CHECKIN}`).get(fanId, venueId, matchId);
  const matchLabel = (m) => ({ stage: m.stage, opponent: m.opponent, start_utc: m.start_utc, tentative: m.tentative });

  // Lote 6A: o apelido da turma saiu do local; no kit, o subtítulo passa a ser o nome das torcidas sediadas ali.
  const seatedNames = (venueId) => store.torcidas.seatedAt(venueId).map((t) => t.name).join(' · ') || null;
  // ---------- 1 e 5: kit e relatório do local (capitão do local ou admin) ----------
  function kitVenue({ slug, hostToken, admin }) {
    if (admin) return q('SELECT * FROM venues WHERE slug = ?').get(String(slug)) || fail(404, 'local não encontrado');
    if (!hostToken) fail(401, 'link do capitão necessário');
    const v = hostVenue(hostToken);
    if (v.slug !== slug) fail(403, 'este kit é de outro local');
    return v;
  }
  function kit(v, front) {
    const fronts = String(v.fronts).split(',');
    const fr = fronts.includes(front) ? front : fronts[0];
    const matches = q(`SELECT ${MATCH_COLS} FROM screenings s JOIN matches m ON m.id = s.match_id JOIN modalities mo ON mo.id = m.modality_id
      WHERE s.venue_id = ? AND s.host_confirmed = 1 AND m.status IN ('agendado','ao_vivo') AND mo.front = ? ORDER BY m.start_utc`).all(v.id, fr);
    return { front: fr, fronts, venue: { slug: v.slug, name: v.name, nickname: seatedNames(v.id), city: v.city, uf: v.uf },
      url: `${publicUrl}/toca/${v.slug}?frente=${fr}`, matches, next_id: matches[0]?.id ?? null };
  }
  function report(v) {
    const games = q(`SELECT s.id AS screening_id, ${MATCH_COLS},
        ${confirmedSql()} AS confirmed,
        (SELECT COUNT(*) FROM checkins c WHERE c.screening_id = s.id AND ${VALID_CHECKIN}) AS checkins
      FROM screenings s JOIN matches m ON m.id = s.match_id JOIN modalities mo ON mo.id = m.modality_id
      WHERE s.venue_id = ? AND m.status != 'cancelado' ORDER BY m.start_utc`).all(v.id);
    const peak = q(`SELECT strftime('%Y-%m-%dT%H:00:00Z', c.at) AS hour, COUNT(*) AS n FROM checkins c
      WHERE c.screening_id = ? AND ${VALID_CHECKIN} GROUP BY hour ORDER BY n DESC, hour LIMIT 1`);
    const rv = q('SELECT ROUND(AVG(rating), 1) AS avg, COUNT(*) AS total FROM reviews WHERE screening_id = ?');
    return { venue: { slug: v.slug, name: v.name, nickname: seatedNames(v.id), city: v.city, uf: v.uf },
      games: games.map((g) => { const r = rv.get(g.screening_id); return { ...g, peak: peak.get(g.screening_id) || null, reviews: { avg: r.total ? r.avg : null, total: r.total } }; }),
      reviews: hostReviews(v.id) };
  }

  // ---------- 2: mural de fotos ----------
  function uploadPhoto(token, b) {
    const fan = fanOrFail(token);
    if (b.consent !== true) fail(400, 'marque a autorização para publicar a foto');
    const v = q("SELECT id FROM venues WHERE slug = ? AND status = 'aprovado'").get(str(b.venue, 80)) || fail(404, 'local não encontrado');
    const matchId = Number(b.match_id);
    if (!validCheckin(fan.id, v.id, matchId)) fail(403, 'só quem fez check-in neste local e jogo pode enviar foto');
    if (q('SELECT COUNT(*) AS n FROM photos WHERE fan_id = ? AND match_id = ?').get(fan.id, matchId).n >= PHOTOS_PER_MATCH) fail(409, `limite de ${PHOTOS_PER_MATCH} fotos por jogo`);
    const m = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(String(b.data || ''));
    if (!m) fail(400, 'a foto deve ser JPEG ou PNG');
    const raw = Buffer.from(m[2], 'base64');
    if (raw.length > PHOTO_MAX) fail(413, 'foto maior que 5 MB');
    // O tipo vale pelos bytes iniciais, não pelo que o navegador declarou.
    let clean, ext;
    if (raw[0] === 0xff && raw[1] === 0xd8 && raw[2] === 0xff) { clean = stripJpeg(raw); ext = '.jpg'; }
    else if (raw.subarray(0, 8).equals(PNG_SIG)) { clean = stripPng(raw); ext = '.png'; }
    else fail(400, 'arquivo de foto inválido (só JPEG ou PNG)');
    fs.mkdirSync(photoDir, { recursive: true });
    const file = randomToken(18) + ext;
    fs.writeFileSync(path.join(photoDir, file), clean);
    try {
      const { lastInsertRowid: id } = q(`INSERT INTO photos (venue_id, match_id, fan_id, file, status, consent_at, created_at) VALUES (?, ?, ?, ?, 'pendente', ?, ?)`)
        .run(v.id, matchId, fan.id, file, iso(), iso());
      return { ok: true, id: Number(id), status: 'pendente' };
    } catch (e) { fs.rmSync(path.join(photoDir, file), { force: true }); throw e; }
  }
  const photoUrl = (file) => `/foto/${file}`;
  function publicPhotos(slug, offset = 0) {
    const v = q("SELECT id FROM venues WHERE slug = ? AND status = 'aprovado'").get(String(slug));
    if (!v) return null;
    const off = Math.max(0, parseInt(offset, 10) || 0);
    const total = q("SELECT COUNT(*) AS n FROM photos WHERE venue_id = ? AND status = 'aprovada'").get(v.id).n;
    const rows = q(`SELECT p.id AS photo_id, p.file, p.created_at, ${MATCH_COLS} FROM photos p JOIN matches m ON m.id = p.match_id JOIN modalities mo ON mo.id = m.modality_id
      WHERE p.venue_id = ? AND p.status = 'aprovada' ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`).all(v.id, PHOTO_PAGE, off);
    return { total, offset: off, next: off + rows.length < total ? off + rows.length : null,
      photos: rows.map((r) => ({ id: r.photo_id, url: photoUrl(r.file), created_at: r.created_at, match: matchLabel(r) })) };
  }
  // Arquivo servido em /foto/:file: só aprovada (ou admin).
  const photoFile = (file, admin) => {
    if (!FILE_RE.test(file)) return null;
    const p = q('SELECT status FROM photos WHERE file = ?').get(file);
    return p && (admin || p.status === 'aprovada') ? path.join(photoDir, file) : null;
  };
  // Denúncia: 1 por foto por IP por dia; com 3 abertas a foto volta para pendente.
  function reportPhoto(id, ipHash) {
    const p = q("SELECT id FROM photos WHERE id = ? AND status = 'aprovada'").get(Number(id)) || fail(404, 'foto não encontrada');
    if (q('SELECT 1 FROM photo_reports WHERE photo_id = ? AND ip_hash = ? AND created_at > ?').get(p.id, ipHash, iso(now() - 86400e3))) fail(429, 'você já denunciou esta foto hoje');
    return tx(() => {
      q('INSERT INTO photo_reports (photo_id, ip_hash, created_at) VALUES (?, ?, ?)').run(p.id, ipHash, iso());
      const open = q('SELECT COUNT(*) AS n FROM photo_reports WHERE photo_id = ? AND reviewed_at IS NULL').get(p.id).n;
      if (open >= PHOTO_REPORTS_TO_HIDE) {
        q("UPDATE photos SET status = 'pendente' WHERE id = ?").run(p.id);
        audit('system', 'photo.auto_hide', p.id, { reports: open });
      }
      return { ok: true };
    });
  }
  const adminPhotos = (status) => q(`SELECT p.id, p.file, p.status, p.created_at, p.moderated_at, p.moderated_by, f.name AS fan_name, v.name AS venue, v.slug,
      m.stage, m.opponent, m.start_utc, m.tentative,
      (SELECT COUNT(*) FROM photo_reports r WHERE r.photo_id = p.id AND r.reviewed_at IS NULL) AS reports_open
    FROM photos p JOIN fans f ON f.id = p.fan_id JOIN venues v ON v.id = p.venue_id JOIN matches m ON m.id = p.match_id
    WHERE (? IS NULL OR p.status = ?) ORDER BY (p.status = 'pendente') DESC, reports_open DESC, p.created_at DESC LIMIT 500`)
    .all(status || null, status || null).map((p) => ({ ...p, url: photoUrl(p.file) }));
  function moderatePhoto(id, status, actor) {
    if (!['aprovada', 'recusada'].includes(status)) fail(400, 'status inválido (aprovada ou recusada)');
    const p = q('SELECT id FROM photos WHERE id = ?').get(Number(id)) || fail(404, 'foto não encontrada');
    tx(() => {
      q('UPDATE photos SET status = ?, moderated_at = ?, moderated_by = ? WHERE id = ?').run(status, iso(), actor, p.id);
      q('UPDATE photo_reports SET reviewed_at = ? WHERE photo_id = ? AND reviewed_at IS NULL').run(iso(), p.id);
      audit(actor, 'photo.moderate', p.id, { status });
    });
    return { ok: true, status };
  }
  const removeFiles = (files) => files.forEach((f) => fs.rmSync(path.join(photoDir, f), { force: true }));
  function deletePhoto(id, actor) {
    const p = q('SELECT id, file FROM photos WHERE id = ?').get(Number(id)) || fail(404, 'foto não encontrada');
    q('DELETE FROM photos WHERE id = ?').run(p.id);
    removeFiles([p.file]);
    audit(actor, 'photo.delete', p.id);
    return { ok: true };
  }
  function deleteMyPhoto(token, id) {
    const fan = fanOrFail(token);
    const p = q('SELECT id FROM photos WHERE id = ? AND fan_id = ?').get(Number(id), fan.id) || fail(404, 'foto não encontrada');
    return deletePhoto(p.id, 'fan');
  }
  // Para apagar o cadastro: arquivos das fotos da pessoa (as linhas caem junto com o torcedor).
  const fanPhotoFiles = (token) => { const fan = fanByToken(token); return fan ? q('SELECT file FROM photos WHERE fan_id = ?').all(fan.id).map((r) => r.file) : []; };

  // ---------- 3: checklist do capitão por jogo (sem pontos) ----------
  const checklistOf = (screeningId) => q('SELECT item, at FROM checklist_marks WHERE screening_id = ?').all(Number(screeningId));
  function hostChecklist(token, screeningId, b) {
    const v = hostVenue(token);
    const s = q('SELECT id FROM screenings WHERE id = ? AND venue_id = ?').get(Number(screeningId), v.id) || fail(404, 'jogo não encontrado neste local');
    const item = str(b.item, 40);
    if (!HOST_ITEMS.includes(item)) fail(400, 'item do checklist inválido');
    if (b.done) q('INSERT INTO checklist_marks (screening_id, item, at) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET at = excluded.at').run(s.id, item, iso());
    else q('DELETE FROM checklist_marks WHERE screening_id = ? AND item = ?').run(s.id, item);
    audit(v.actor, 'checklist.mark', s.id, { item, done: !!b.done });
    return { screening_id: s.id, marks: checklistOf(s.id) };
  }

  // ---------- 4: avaliação depois do jogo ----------
  function review(token, b) {
    const fan = fanOrFail(token);
    const s = q(`SELECT s.id, s.venue_id, s.match_id, m.start_utc FROM screenings s JOIN matches m ON m.id = s.match_id WHERE s.id = ?`).get(Number(b.screening_id)) || fail(404, 'jogo não encontrado');
    if (!validCheckin(fan.id, s.venue_id, s.match_id)) fail(403, 'só quem fez check-in neste local e jogo pode avaliar');
    if (now() < Date.parse(s.start_utc) + REVIEW_OPENS_MS) fail(409, 'a avaliação abre 2 h depois do início do jogo');
    const rating = Number(b.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) fail(400, 'nota de 1 a 5');
    if (typeof b.again !== 'boolean') fail(400, 'responda se voltaria');
    const comment = str(b.comment, 280) || null;
    const cur = q('SELECT id, created_at FROM reviews WHERE fan_id = ? AND screening_id = ?').get(fan.id, s.id);
    if (cur) {
      if (now() > Date.parse(cur.created_at) + REVIEW_EDIT_MS) fail(409, 'a avaliação só pode ser editada por 7 dias');
      q('UPDATE reviews SET rating = ?, again = ?, comment = ?, updated_at = ? WHERE id = ?').run(rating, b.again ? 1 : 0, comment, iso(), cur.id);
    } else {
      q(`INSERT INTO reviews (fan_id, screening_id, venue_id, match_id, rating, again, comment, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(fan.id, s.id, s.venue_id, s.match_id, rating, b.again ? 1 : 0, comment, iso(), iso());
    }
    return { ok: true, updated: !!cur };
  }
  // /eu: check-ins válidos com a avaliação (própria) e se ainda dá para avaliar/editar.
  function myReviews(token) {
    const fan = fanOrFail(token);
    return q(`SELECT c.screening_id, v.slug, v.name AS venue, ${MATCH_COLS}, rv.rating, rv.again, rv.comment, rv.created_at AS reviewed_at
      FROM checkins c JOIN screenings s ON s.id = c.screening_id JOIN venues v ON v.id = s.venue_id JOIN matches m ON m.id = c.match_id
      JOIN modalities mo ON mo.id = m.modality_id LEFT JOIN reviews rv ON rv.fan_id = c.fan_id AND rv.screening_id = c.screening_id
      WHERE c.fan_id = ? AND ${VALID_CHECKIN} ORDER BY m.start_utc DESC`).all(fan.id).map((r) => {
      const opens = Date.parse(r.start_utc) + REVIEW_OPENS_MS;
      const review = r.rating ? { rating: r.rating, again: !!r.again, comment: r.comment } : null;
      return { screening_id: r.screening_id, slug: r.slug, venue: r.venue, match: { id: r.id, ...matchLabel(r) }, opens_at: iso(opens),
        open: now() >= opens, review, editable: now() >= opens && (!r.reviewed_at || now() <= Date.parse(r.reviewed_at) + REVIEW_EDIT_MS) };
    });
  }
  const reviewAgg = (venueId) => q('SELECT ROUND(AVG(rating), 1) AS avg, COUNT(*) AS total FROM reviews WHERE venue_id = ?').get(Number(venueId));
  // Público: média e total só com 5 ou mais; antes disso, nada. Nunca comentário nem autor.
  const publicReviews = (venueId) => { const r = reviewAgg(venueId); return r.total >= REVIEW_MIN_PUBLIC ? { avg: r.avg, total: r.total } : null; };
  const hostReviews = (venueId) => { const r = reviewAgg(venueId); return { avg: r.total ? r.avg : null, total: r.total }; };
  const adminReviews = () => q(`SELECT r.id, r.created_at, r.updated_at, v.name AS local, v.slug, m.stage, m.opponent, m.start_utc, f.name AS torcedor,
      r.rating AS nota, r.again AS voltaria, r.comment AS comentario
    FROM reviews r JOIN venues v ON v.id = r.venue_id JOIN matches m ON m.id = r.match_id JOIN fans f ON f.id = r.fan_id ORDER BY r.id DESC`).all();

  // ---------- 5: oferta do parceiro ----------
  function hostPartner(token, b) {
    const v = hostVenue(token, { venueOnly: true });
    if (!v.partner_open) fail(403, 'Parcerias neste local dependem da organização.');
    const offer = str(b.offer, 120);
    if (!offer) {
      q('UPDATE venues SET partner_offer = NULL, partner_offer_until = NULL, partner_site = NULL, partner_status = NULL WHERE id = ?').run(v.id);
      audit(v.actor, 'partner.clear', v.id);
      return { partner: null };
    }
    const until = str(b.until, 10) || null;
    if (until && (!/^\d{4}-\d{2}-\d{2}$/.test(until) || Number.isNaN(Date.parse(until + 'T00:00:00Z')))) fail(400, 'data de validade inválida (AAAA-MM-DD)');
    const site = str(b.site, 300) ? httpsUrlOrFail(b.site) : null;
    q("UPDATE venues SET partner_offer = ?, partner_offer_until = ?, partner_site = ?, partner_status = 'pendente' WHERE id = ?").run(offer, until, site, v.id);
    audit(v.actor, 'partner.propose', v.id, { offer, until, site });
    return { partner: { offer, until, site, status: 'pendente' } };
  }
  function adminPartner(venueId, status, actor) {
    if (!['aprovado', 'recusado'].includes(status)) fail(400, 'status inválido (aprovado ou recusado)');
    const v = q('SELECT id, partner_offer FROM venues WHERE id = ?').get(Number(venueId)) || fail(404, 'local não encontrado');
    if (!v.partner_offer) fail(409, 'este local não tem oferta proposta');
    q('UPDATE venues SET partner_status = ? WHERE id = ?').run(status, v.id);
    audit(actor, 'partner.moderate', v.id, { status });
    return { ok: true, status };
  }
  // ---------- Lote 6C-2: parceiro DECLARADO (cadastro, painel e evento), aprovado pelo admin ----------
  // Painel: declarar ou trocar a qualquer momento (não depende de partner_open). Troca volta a pendente; o que estava aprovado
  // por declaração sai do público ("Apresentada por" e a oferta que veio dela) até a nova revisão. Nome vazio = tirar a declaração.
  function hostPartnerDecl(token, b) {
    const v = hostVenue(token);
    const decl = parceiros.declOrFail(b);
    const old = v.partner_decl_status === 'aprovado' ? parceiros.parse(v.partner_decl) : null;
    return tx(() => {
      if (old) {
        if (v.sponsor_name === old.name) q('UPDATE venues SET sponsor_name = NULL WHERE id = ?').run(v.id);
        if (old.offer && v.partner_offer === old.offer) q('UPDATE venues SET partner_offer = NULL, partner_offer_until = NULL, partner_site = NULL, partner_status = NULL WHERE id = ?').run(v.id);
      }
      if (!decl) {
        q('UPDATE venues SET partner_decl = NULL, partner_decl_status = NULL, partner_decl_at = NULL WHERE id = ?').run(v.id);
        audit(v.actor, 'partner_decl.clear', v.id);
        return { partner_decl: null };
      }
      q("UPDATE venues SET partner_decl = ?, partner_decl_status = 'pendente', partner_decl_at = ? WHERE id = ?").run(JSON.stringify(decl), iso(), v.id);
      audit(v.actor, 'partner_decl.set', v.id, { name: decl.name, category: decl.category });
      return { partner_decl: parceiros.view(JSON.stringify(decl), 'pendente', iso()) };
    });
  }
  // Aprovar = abre a parceria do local (partner_open), "Apresentada por <nome>" e a oferta declarada vira a oferta aprovada.
  function adminPartnerDecl(venueId, status, actor) {
    if (!['aprovado', 'recusado'].includes(status)) fail(400, 'status inválido (aprovado ou recusado)');
    const v = q('SELECT id, partner_decl FROM venues WHERE id = ?').get(Number(venueId)) || fail(404, 'local não encontrado');
    const d = parceiros.parse(v.partner_decl) || fail(409, 'este local não tem parceiro declarado');
    tx(() => {
      q('UPDATE venues SET partner_decl_status = ? WHERE id = ?').run(status, v.id);
      if (status === 'aprovado') {
        q('UPDATE venues SET partner_open = 1, sponsor_name = ? WHERE id = ?').run(d.name, v.id);
        if (d.offer) q("UPDATE venues SET partner_offer = ?, partner_offer_until = NULL, partner_site = ?, partner_status = 'aprovado' WHERE id = ?").run(d.offer, d.site || null, v.id);
      }
      audit(actor, 'partner_decl.moderate', v.id, { status, name: d.name, category: d.category });
    });
    return { ok: true, status };
  }

  // Extras do painel do capitão: marcas do checklist por jogo, avaliação do local e a oferta (com status).
  function hostExtra(token) {
    const v = hostVenue(token);
    const marks = q(`SELECT cm.screening_id, cm.item FROM checklist_marks cm JOIN screenings s ON s.id = cm.screening_id WHERE s.venue_id = ?`).all(v.id);
    const checklist = {};
    for (const m of marks) (checklist[m.screening_id] ||= []).push(m.item);
    return { checklist, reviews: hostReviews(v.id), partner_open: !!v.partner_open,
      partner: v.partner_offer ? { offer: v.partner_offer, until: v.partner_offer_until, site: v.partner_site, status: v.partner_status } : null,
      partner_decl: parceiros.view(v.partner_decl, v.partner_decl_status, v.partner_decl_at) };
  }

  // ---------- 6: caravanas ----------
  function proposeCaravan(token, b) {
    const fan = fanOrFail(token);
    const front = ['esports', 'futebol'].includes(b.frente) ? b.frente : fail(400, 'frente inválida');
    let matchId = null;
    if (b.match_id != null && b.match_id !== '') {
      const m = q(`SELECT m.id, m.status, mo.front FROM matches m JOIN modalities mo ON mo.id = m.modality_id WHERE m.id = ?`).get(Number(b.match_id)) || fail(400, 'jogo inválido');
      if (m.front !== front || !['agendado', 'ao_vivo'].includes(m.status)) fail(400, 'jogo inválido para esta frente');
      matchId = m.id;
    }
    const c = findCity(b.city, b.uf) || fail(400, 'cidade de origem não encontrada');
    const point = str(b.departure_point, 140), dest = str(b.destination, 140);
    if (point.length < 3) fail(400, 'ponto de saída é obrigatório');
    if (dest.length < 3) fail(400, 'destino é obrigatório');
    const dep = new Date(b.departure_at);
    if (!b.departure_at || Number.isNaN(dep.getTime())) fail(400, 'data e hora de saída inválidas');
    if (dep.getTime() < now()) fail(400, 'a saída precisa ser no futuro');
    const seats = b.seats == null || b.seats === '' ? null : Number(b.seats);
    if (seats != null && (!Number.isInteger(seats) || seats < 1 || seats > 1000)) fail(400, 'vagas inválidas');
    const { lastInsertRowid: id } = q(`INSERT INTO caravans (front, match_id, city, uf, ibge, lat, lng, departure_point, departure_at, destination, seats, notes, fan_id, contact_public, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendente', ?, ?)`)
      .run(front, matchId, c.nome, c.uf, c.ibge, c.lat, c.lng, point, dep.toISOString(), dest, seats, str(b.notes, 280) || null, fan.id, b.contact_public === true ? 1 : 0, iso(), iso());
    audit('fan', 'caravan.create', id);
    return { ok: true, id: Number(id), status: 'pendente' };
  }
  // Público: aprovadas e com saída a partir de 12 h atrás. Organizador só pelo primeiro nome; contato só pelo redirecionamento.
  function publicCaravans({ front, uf, match, city } = {}) {
    const where = ["k.status = 'aprovada'", 'k.departure_at >= ?'], args = [iso(now() - 12 * 3600e3)];
    if (front) { where.push('k.front = ?'); args.push(front); }
    if (uf) { where.push('k.uf = ?'); args.push(String(uf).toUpperCase().slice(0, 2)); }
    if (match) { where.push('k.match_id = ?'); args.push(Number(match)); }
    if (city) { where.push('k.city = ?'); args.push(String(city)); }
    return q(`SELECT k.id, k.front, k.match_id, k.city, k.uf, k.lat, k.lng, k.departure_point, k.departure_at, k.destination, k.seats, k.notes, k.contact_public,
        f.name AS fan_name, m.stage, m.opponent, m.start_utc, m.tentative, m.modality_id
      FROM caravans k JOIN fans f ON f.id = k.fan_id LEFT JOIN matches m ON m.id = k.match_id
      WHERE ${where.join(' AND ')} ORDER BY k.departure_at LIMIT 500`).all(...args)
      .map(({ fan_name, contact_public, stage, opponent, start_utc, tentative, ...k }) => ({ ...k, organizer: firstName(fan_name), city_path: cityPath(k.city, k.uf),
        match: k.match_id ? { stage, opponent, start_utc, tentative } : null, contact_link: contact_public ? `/caravana/${k.id}/falar` : null }));
  }
  const caravanContact = (id) => q(`SELECT k.city, k.uf, f.whatsapp FROM caravans k JOIN fans f ON f.id = k.fan_id
    WHERE k.id = ? AND k.status = 'aprovada' AND k.contact_public = 1`).get(Number(id)) || null;
  const adminCaravans = (status) => q(`SELECT k.*, f.name AS fan_name, f.whatsapp AS fan_whatsapp, m.stage, m.opponent, m.start_utc
    FROM caravans k JOIN fans f ON f.id = k.fan_id LEFT JOIN matches m ON m.id = k.match_id
    WHERE (? IS NULL OR k.status = ?) ORDER BY (k.status = 'pendente') DESC, k.departure_at DESC LIMIT 500`).all(status || null, status || null);
  function setCaravanStatus(id, status, actor) {
    if (!CARAVAN_STATUS.includes(status)) fail(400, 'status inválido');
    const r = q('UPDATE caravans SET status = ?, updated_at = ? WHERE id = ?').run(status, iso(), Number(id));
    if (!r.changes) fail(404, 'caravana não encontrada');
    audit(actor, 'caravan.status', id, { status });
    return { ok: true, status };
  }

  // ---------- 8: painel de saúde ----------
  function health() {
    const t = now(), h24 = iso(t - 86400e3), in48 = iso(t + 48 * 3600e3), d7 = iso(t - 7 * 86400e3), nowS = iso(t);
    const list = (sql, ...a) => q(sql).all(...a);
    const soon = `FROM screenings s JOIN venues v ON v.id = s.venue_id JOIN matches m ON m.id = s.match_id
      WHERE s.host_confirmed = 1 AND v.status = 'aprovado' AND v.is_demo = 0 AND m.status IN ('agendado','ao_vivo') AND m.start_utc <= ? AND m.start_utc >= ?`;
    const soonArgs = [in48, iso(t - 3 * 3600e3)];
    const lbl = (r) => r.label;
    const items = [
      ['venues_pending', 'Cadastros de local pendentes há mais de 24 h', 'fila',
        list("SELECT name AS label FROM venues WHERE status = 'pendente' AND created_at < ?", h24)],
      ['groups_pending', 'Indicações de grupo pendentes há mais de 24 h', 'grupos',
        list("SELECT name AS label FROM groups WHERE status = 'pendente' AND created_at < ?", h24)],
      ['venues_no_host_link', 'Locais aprovados sem link de capitão ativo', 'locais',
        list("SELECT v.name AS label FROM venues v WHERE v.status = 'aprovado' AND v.is_demo = 0 AND NOT EXISTS (SELECT 1 FROM host_links l WHERE l.venue_id = v.id AND l.revoked_at IS NULL)")],
      // Regra de 09/12/2026: o local fica no mapa, mas offline em cada jogo até confirmar que vai passar.
      ['venues_unconfirmed', 'Locais aprovados que ainda não confirmaram algum jogo em aberto', 'locais',
        list(`SELECT v.name AS label FROM venues v WHERE v.status = 'aprovado' AND v.is_demo = 0 AND EXISTS (
          SELECT 1 FROM matches m JOIN modalities mo ON mo.id = m.modality_id
          WHERE m.status IN ('agendado','ao_vivo') AND (',' || v.fronts || ',') LIKE ('%,' || mo.front || ',%')
            AND NOT EXISTS (SELECT 1 FROM screenings s WHERE s.venue_id = v.id AND s.match_id = m.id AND s.host_confirmed = 1))`)],
      ['checklist_empty', 'Locais com jogo em até 48 h sem nenhum item do checklist marcado', 'sinais',
        list(`SELECT v.name || ' · ' || m.opponent AS label ${soon} AND NOT EXISTS (SELECT 1 FROM checklist_marks cm WHERE cm.screening_id = s.id)`, ...soonArgs)],
      ['signal_untested', 'Jogos em até 48 h com local aberto e sinal não testado', 'sinais',
        list(`SELECT v.name || ' · ' || m.opponent AS label ${soon} AND s.signal_test != 'ok'`, ...soonArgs)],
      ['matches_no_score', 'Jogos encerrados sem placar', 'jogos',
        list("SELECT stage || ' · ' || opponent AS label FROM matches WHERE status = 'encerrado' AND (score_furia IS NULL OR score_opp IS NULL)")],
      ['matches_stale', 'Jogos que já começaram e seguem em aberto (lançar placar)', 'jogos',
        list("SELECT stage || ' · ' || opponent AS label FROM matches WHERE status IN ('agendado','ao_vivo') AND start_utc < ?",
          iso(t - store.settingInt('match_window_hours', 6) * 3600e3))],
      ['groups_reported', 'Grupos com denúncia aberta', 'grupos',
        list('SELECT g.name AS label FROM groups g WHERE EXISTS (SELECT 1 FROM group_reports r WHERE r.group_id = g.id AND r.reviewed_at IS NULL)')],
      ['groups_review_expired', 'Grupos oficiais com revisão vencida', 'grupos',
        store.groups.reviewExpired(store.settingInt('group_review_days', 60)).map((g) => ({ label: g.name }))],
      ['groups_full_no_next', 'Grupos lotados sem próximo grupo', 'grupos', store.groups.fullWithoutNext().map((g) => ({ label: g.name }))],
      ['photos_pending', 'Fotos pendentes de moderação', 'fotos',
        list("SELECT v.name AS label FROM photos p JOIN venues v ON v.id = p.venue_id WHERE p.status = 'pendente'")],
      ['photos_reported', 'Fotos denunciadas', 'fotos',
        list('SELECT v.name AS label FROM photos p JOIN venues v ON v.id = p.venue_id WHERE EXISTS (SELECT 1 FROM photo_reports r WHERE r.photo_id = p.id AND r.reviewed_at IS NULL)')],
      ['caravans_pending', 'Caravanas pendentes', 'caravanas',
        list("SELECT city || '/' || uf || ' → ' || destination AS label FROM caravans WHERE status = 'pendente'")],
      ['partner_pending', 'Ofertas de parceiro pendentes', 'locais',
        list("SELECT name AS label FROM venues WHERE partner_status = 'pendente'")],
      // Lote 6C-2: parceiros declarados (local e evento da torcida) aguardando a organização.
      ['partner_decl_pending', 'Parceiros declarados aguardando revisão', 'locais',
        [...list("SELECT name || ' · ' || json_extract(partner_decl, '$.name') AS label FROM venues WHERE partner_decl_status = 'pendente'"),
          ...list("SELECT title || ' · ' || json_extract(partner_decl, '$.name') AS label FROM collective_events WHERE partner_status = 'pendente' AND status IN ('publicado','pendente')")]],
      ['sendflow_errors', 'Ações do SendFlow com erro', 'grupos',
        list(`SELECT COALESCE(v.name, 'ação #' || j.id) AS label FROM sendflow_jobs j LEFT JOIN venues v ON v.id = j.venue_id WHERE j.status = 'erro'
          AND NOT EXISTS (SELECT 1 FROM sendflow_jobs k WHERE k.venue_id = j.venue_id AND k.id > j.id AND k.status = 'ok')`)],
      ['cash_unlaunched', 'Rodadas de conversão aprovadas e não lançadas há mais de 7 dias', 'conversao',
        list("SELECT 'rodada #' || id AS label FROM cash_rounds WHERE status = 'aprovada' AND created_at < ?", d7)],
      ['cards_pending', 'Cards pendentes de jogo encerrado', 'cards',
        list("SELECT m.stage || ' · ' || m.opponent AS label FROM card_grants g JOIN matches m ON m.id = g.match_id WHERE g.status = 'pendente' AND m.status = 'encerrado'")],
      ['torcidas_pending', 'Torcidas e solicitações aguardando revisão', 'torcidas', store.torcidas.pendingLabels()],
      // Lote 6B-1: sincronização com o SendFlow (leitura feita fora do servidor) e "quero apoiar".
      ['sendflow_sync_stale', `Sincronização com o SendFlow parada (mais de ${store.settingInt('sendflow_sync_stale_hours', 3)} h)`, 'grupos', (() => {
        if (!store.groups.hasRealSendflow()) return [];
        const last = store.groups.lastSync();
        const limit = iso(t - store.settingInt('sendflow_sync_stale_hours', 3) * 3600e3);
        return !last || last.at < limit ? [{ label: last ? `última em ${new Date(last.at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}` : 'nunca sincronizado' }] : [];
      })()],
      ['groups_sf_missing', 'Grupos que sumiram do SendFlow', 'grupos', store.groups.sfMissing().map((g) => ({ label: g.name }))],
      ['groups_sf_new', 'Grupos novos do SendFlow aguardando revisão', 'grupos', store.groups.sfNewPending().map((g) => ({ label: g.name }))],
      ['support_new', 'Apoios novos sem resposta', 'apoios', store.apoios.newLabels()],
      ['atendimento_new', 'Mensagens de atendimento sem resposta', 'atendimento', store.atendimento.newLabels()],
      ['bar_tips_new', 'Bares indicados ainda não vistos', 'indicacoes', store.indicacoes.newLabels()], // Lote 6G
      ['forum_analysis', 'Itens do fórum em análise', 'forum',
        list(`SELECT 'tópico #' || id AS label FROM forum_topics WHERE status = 'analise'
          UNION ALL SELECT 'resposta #' || id FROM forum_replies WHERE status = 'analise'`)],
    ].map(([key, label, tab, rows]) => ({ key, label, tab, count: rows.length, sample: [...new Set(rows.map(lbl))].slice(0, 5) }));
    const tabs = {};
    for (const i of items) tabs[i.tab] = (tabs[i.tab] || 0) + i.count;
    return { at: nowS, total: items.reduce((s, i) => s + i.count, 0), tabs, items };
  }
  // Coluna "checklist" da aba Sinais.
  const checklistCount = (screeningId) => q('SELECT COUNT(*) AS n FROM checklist_marks WHERE screening_id = ?').get(Number(screeningId)).n;

  return {
    HOST_ITEMS, kitVenue, kit, report,
    uploadPhoto, publicPhotos, photoFile, reportPhoto, adminPhotos, moderatePhoto, deletePhoto, deleteMyPhoto, fanPhotoFiles, removeFiles,
    hostChecklist, checklistCount, review, myReviews, publicReviews, hostReviews, adminReviews,
    hostPartner, adminPartner, hostPartnerDecl, adminPartnerDecl, hostExtra,
    proposeCaravan, publicCaravans, caravanContact, adminCaravans, setCaravanStatus,
    health,
  };
}

module.exports = { createOps, stripJpeg, stripPng, stripWebp, exifOrientation };
