'use strict';
// Lote 6D: página de entrada ("/"). Números reais do banco (sem exemplos), próximo jogo, mural de fotos aprovadas e a mídia do topo.
// Mídia: o admin envia (aba "Página inicial") até 20 fotos (JPG/WebP, até 2 MB) e 1 vídeo (MP4, até 15 MB, sem som, em loop), sempre com
// "Tenho autorização de uso de imagem das pessoas". Sem nada enviado, vale o config/landing.json (hoje vazio): a página fica boa sem mídia.
const fs = require('node:fs');
const path = require('node:path');
const { fail, randomToken, str } = require('./util');

const MAX_FOTOS = 20, FOTO_MAX = 2e6, VIDEO_MAX = 15e6;

function createLanding({ store, uploadDir, configFile, strip }) {
  const db = store.db, q = (sql) => db.prepare(sql);
  const iso = () => new Date(store.now()).toISOString();
  const dir = path.join(uploadDir, 'landing');
  const readCfg = () => { try { return JSON.parse(fs.readFileSync(configFile, 'utf8')); } catch { return {}; } };

  function numbers(front) {
    const online = [...store.onlineNext(front).keys()];
    const tocas = online.length ? q(`SELECT COUNT(*) AS n FROM venues WHERE is_demo = 0 AND id IN (${online.map(() => '?').join(',')})`).get(...online).n : 0;
    const comunidades = q("SELECT COUNT(*) AS n FROM collectives WHERE status = 'aprovado' AND is_demo = 0").get().n;
    const pessoas = q("SELECT COALESCE(SUM(members_count), 0) AS n FROM groups WHERE status = 'aprovado' AND listed = 1 AND is_demo = 0").get().n;
    const cidades = q(`SELECT COUNT(*) AS n FROM (
        SELECT lower(city) || '/' || COALESCE(uf, country) FROM venues WHERE status = 'aprovado' AND is_demo = 0 AND city IS NOT NULL
        UNION SELECT lower(city) || '/' || COALESCE(uf, country) FROM groups WHERE status = 'aprovado' AND listed = 1 AND is_demo = 0 AND city IS NOT NULL
        UNION SELECT lower(city) || '/' || COALESCE(uf, country) FROM collectives WHERE status = 'aprovado' AND is_demo = 0 AND city IS NOT NULL)`).get().n;
    if (front === 'futebol') {
      // Lote 6G: no futebol, só os números da frente (Tocas do Tigre Online, grupos e pessoas dos grupos do futebol).
      const g = q(`SELECT COUNT(*) AS n, COALESCE(SUM(members_count), 0) AS p FROM groups WHERE status = 'aprovado' AND listed = 1 AND is_demo = 0
        AND front IN ('futebol', 'ambas')`).get();
      return { tocas_online: tocas, grupos: g.n, pessoas_grupos: g.p };
    }
    return { tocas_online: tocas, comunidades, pessoas_grupos: pessoas, cidades };
  }

  const rowOut = (r) => ({ id: r.id, kind: r.kind, front: r.front || 'esports', url: '/uploads/landing/' + r.file, poster: r.poster ? '/uploads/landing/' + r.poster : null,
    caption: r.caption || '', credit: r.credit || '' });
  const listRows = (front) => (front ? q('SELECT * FROM landing_media WHERE front = ? ORDER BY sort_order, id').all(front) : q('SELECT * FROM landing_media ORDER BY sort_order, id').all());

  function media(front = 'esports') {
    const rows = listRows(front);
    if (rows.length) {
      const v = rows.find((r) => r.kind === 'video');
      return { video: v ? rowOut(v) : null, fotos: rows.filter((r) => r.kind === 'foto').map(rowOut) };
    }
    const c = front === 'futebol' ? readCfg().futebol || {} : readCfg();
    // 09/12/2026: versão em pé para celular (url_vertical/poster_vertical) e leve para tela pequena deitada (url_leve); foto com versão grande.
    const V = c.video_topo;
    const v = V && V.url ? { url: V.url, url_leve: V.url_leve || null, url_vertical: V.url_vertical || null, poster: V.poster || null,
      poster_vertical: V.poster_vertical || null, caption: V.legenda || '', credit: V.credito || '' } : null;
    return { video: v, fotos: (c.fotos || []).filter((f) => f && f.url).map((f) => ({ url: f.url, url_grande: f.url_grande || null, caption: f.legenda || '', credit: f.credito || '' })) };
  }

  // Mural: fotos aprovadas das Tocas (já moderadas), mais recentes primeiro. Sem nome de quem enviou.
  const mural = () => q(`SELECT p.file, v.name AS venue, v.slug FROM photos p JOIN venues v ON v.id = p.venue_id
      WHERE p.status = 'aprovada' AND v.status = 'aprovado' ORDER BY p.created_at DESC, p.id DESC LIMIT 12`).all()
    .map((x) => ({ url: '/foto/' + x.file, venue: x.venue, slug: x.slug }));

  // Lote 6G: mídia do futebol vem de config/landing.json → futebol { video_topo, fotos } ou do admin (landing_media.front = 'futebol').
  // Sem mídia do futebol, o topo fica com o fundo da marca: nunca reaproveita foto de CS.
  function publicData(front) {
    const c = readCfg();
    const fut = front === 'futebol';
    return { front: fut ? 'futebol' : 'esports', numbers: numbers(front), next: store.nextMatch(null, front) || null, media: media(fut ? 'futebol' : 'esports'),
      mural: fut ? [] : mural(), rodape: c.rodape || {} };
  }

  // ---------- admin ----------
  function decode(dataUrl, types, what) {
    const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
    if (!m || !types[m[1]]) fail(400, `${what}: formato não aceito (${Object.values(types).map((t) => t.label).join(', ')})`);
    return { buf: Buffer.from(m[2], 'base64'), type: types[m[1]] };
  }
  const IMG = { 'image/jpeg': { ext: '.jpg', label: 'JPG', ok: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
    'image/webp': { ext: '.webp', label: 'WebP', ok: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' } };
  const VID = { 'video/mp4': { ext: '.mp4', label: 'MP4', ok: (b) => b.subarray(4, 8).toString('latin1') === 'ftyp' } };
  function saveImage(dataUrl, what) {
    const { buf, type } = decode(dataUrl, IMG, what);
    if (buf.length > FOTO_MAX) fail(413, `${what} maior que 2 MB`);
    if (!type.ok(buf)) fail(400, `${what}: arquivo inválido`);
    return write(type.ext === '.webp' ? strip.webp(buf) : strip.jpeg(buf), type.ext);
  }
  function write(buf, ext) {
    fs.mkdirSync(dir, { recursive: true });
    const name = randomToken(12) + ext;
    fs.writeFileSync(path.join(dir, name), buf);
    return name;
  }
  const removeFile = (f) => { if (f) fs.rm(path.join(dir, path.basename(f)), { force: true }, () => {}); };

  function adminList() {
    return { items: listRows().map((r) => ({ ...rowOut(r), sort_order: r.sort_order, authorized_at: r.authorized_at, created_at: r.created_at })), max_fotos: MAX_FOTOS,
      config: readCfg() };
  }
  function upload(b, actor) {
    if (b.authorized !== true) fail(400, 'marque "Tenho autorização de uso de imagem das pessoas"');
    const kind = b.kind === 'video' ? 'video' : b.kind === 'foto' ? 'foto' : fail(400, 'tipo: foto ou video');
    // Lote 6G: cada frente tem a sua mídia (limites por frente). Sem frente = esports (como antes).
    const front = b.front === undefined || b.front === null || b.front === '' ? 'esports' : ['esports', 'futebol'].includes(b.front) ? b.front : fail(400, 'frente inválida');
    const caption = str(b.caption, 140) || null, credit = str(b.credit, 80) || null;
    let file, poster = null;
    if (kind === 'foto') {
      if (q("SELECT COUNT(*) AS n FROM landing_media WHERE kind = 'foto' AND front = ?").get(front).n >= MAX_FOTOS) fail(409, `no máximo ${MAX_FOTOS} fotos; remova uma antes`);
      file = saveImage(b.data, 'foto');
    } else {
      if (q("SELECT 1 FROM landing_media WHERE kind = 'video' AND front = ?").get(front)) fail(409, 'já existe um vídeo; remova o atual antes');
      const { buf, type } = decode(b.data, VID, 'vídeo');
      if (buf.length > VIDEO_MAX) fail(413, 'vídeo maior que 15 MB');
      if (!type.ok(buf)) fail(400, 'vídeo: arquivo MP4 inválido');
      poster = b.poster ? saveImage(b.poster, 'capa do vídeo') : null;
      file = write(buf, type.ext);
    }
    const order = (q('SELECT MAX(sort_order) AS m FROM landing_media WHERE front = ?').get(front).m ?? 0) + 1;
    const t = iso();
    const id = Number(q('INSERT INTO landing_media (kind, file, poster, caption, credit, sort_order, authorized_at, created_at, front) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(kind, file, poster, caption, credit, order, t, t, front).lastInsertRowid);
    store.audit(actor, 'landing.upload', id, { kind, front, caption, credit, authorized: true });
    return rowOut(q('SELECT * FROM landing_media WHERE id = ?').get(id));
  }
  function update(id, b, actor) {
    const r = q('SELECT * FROM landing_media WHERE id = ?').get(Number(id)) || fail(404, 'mídia não encontrada');
    const caption = b.caption === undefined ? r.caption : str(b.caption, 140) || null, credit = b.credit === undefined ? r.credit : str(b.credit, 80) || null;
    q('UPDATE landing_media SET caption = ?, credit = ? WHERE id = ?').run(caption, credit, r.id);
    store.audit(actor, 'landing.update', r.id, { caption, credit });
    return rowOut(q('SELECT * FROM landing_media WHERE id = ?').get(r.id));
  }
  function order(ids, actor) {
    if (!Array.isArray(ids)) fail(400, 'informe ids');
    const all = listRows().map((r) => r.id), want = ids.map(Number).filter((x) => all.includes(x));
    const final = [...new Set([...want, ...all])];
    store.tx(() => final.forEach((x, i) => q('UPDATE landing_media SET sort_order = ? WHERE id = ?').run(i + 1, x)));
    store.audit(actor, 'landing.order', null, { ids: final });
    return adminList();
  }
  function remove(id, actor) {
    const r = q('SELECT * FROM landing_media WHERE id = ?').get(Number(id)) || fail(404, 'mídia não encontrada');
    q('DELETE FROM landing_media WHERE id = ?').run(r.id);
    removeFile(r.file); removeFile(r.poster);
    store.audit(actor, 'landing.remove', r.id, { kind: r.kind });
    return { ok: true };
  }

  return { publicData, numbers, adminList, upload, update, order, remove, VIDEO_MAX, FOTO_MAX, MAX_FOTOS };
}

module.exports = { createLanding };
