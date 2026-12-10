'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createStore, frontOrNull } = require('./store');
const { searchCities, findCity } = require('./geo');
const { seed } = require('./seed');
const { ranking, venueFans, venuePositions, cityPositions } = require('./ranking');
const { matchIcs } = require('./agenda');
const { makeToken, verifyToken, loadSecret, TOKEN_RE } = require('./checkin');
const { createMailer } = require('./mailer');
const { createBroadcast } = require('./broadcast');
const { createSendflow } = require('./sendflow');
const { createSendflowQueue } = require('./sendflow-queue');
const { createOps, stripJpeg, stripPng, stripWebp } = require('./ops');
const { createLanding } = require('./landing');
const { createTelao } = require('./telao');
const { HttpError, fail, makeLimiter, randomToken, safeEqual, toCsv, hashToken, normalizePhone } = require('./util');

const ROOT = path.join(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const DEFAULT_PUBLIC_URL = 'http://localhost:4330';
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.geojson': 'application/geo+json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.mp4': 'video/mp4' };
const PHOTO_TYPES = [
  { ext: '.jpg', magic: [0xff, 0xd8, 0xff] },
  { ext: '.png', magic: [0x89, 0x50, 0x4e, 0x47] },
  { ext: '.webp', magic: [0x52, 0x49, 0x46, 0x46] },
];
const SESSION_MS = 12 * 3600e3;

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

function readBody(req, limit = 3e6) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new HttpError(413, 'envio grande demais')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!size) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'JSON inválido')); }
    });
    req.on('error', reject);
  });
}

function createApp(opts = {}) {
  const env = process.env;
  const now = opts.now || Date.now;
  const dbPath = opts.dbPath || env.DB_PATH || path.join(ROOT, 'data', 'mapa.sqlite');
  // Lote 6F-1: e-mail atrás de interface (src/mailer.js); sem transporte, não envia e a opção não aparece.
  const mailer = opts.mailer || createMailer();
  const store = opts.store || createStore(dbPath, { now, autoConfirm: opts.autoConfirmScreenings ?? env.AUTO_CONFIRM_SCREENINGS === '1', mailer });
  const checkinSecret = opts.checkinSecret || loadSecret(dbPath);
  const broadcast = createBroadcast(store);
  const sendflow = opts.sendflow || createSendflow();
  if (sendflow.mode === 'live' && !env.SENDFLOW_API_KEY && !opts.sendflow) console.warn('SENDFLOW_MODE=live sem SENDFLOW_API_KEY: criação de grupos vai falhar com erro.');
  const sfQueue = createSendflowQueue(store, sendflow);
  const sfAutorun = opts.sendflowAutorun ?? true;
  const sfTimer = sfAutorun ? setInterval(() => sfQueue.tick().catch((e) => console.error(e)), 5000) : null;
  sfTimer?.unref();
  const uploadDir = opts.uploadDir || env.UPLOAD_DIR || path.join(ROOT, 'data', 'uploads');
  const publicUrl = (opts.publicUrl || env.PUBLIC_URL || DEFAULT_PUBLIC_URL).replace(/\/$/, '');
  const adminPassword = opts.adminPassword ?? env.ADMIN_PASSWORD ?? '';
  const trustProxy = opts.trustProxy ?? env.TRUST_PROXY === '1';
  const tile = {
    url: env.TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attrib: env.TILE_ATTRIB || '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  };
  const termos = readJson(path.join(ROOT, 'config', 'termos.json'));
  const textos = readJson(path.join(ROOT, 'config', 'textos.json'));
  const frentes = readJson(path.join(ROOT, 'config', 'frentes.json'));
  const torcidasCfg = readJson(path.join(ROOT, 'config', 'torcidas.json'));
  // Banco novo começa ZERADO. Dados de exemplo (jogos, Tocas e grupos fictícios) só com SEED=1 (ou opts.seed nos testes).
  if (opts.seed ?? env.SEED === '1') seed(store);
  const ops = createOps({ store, uploadDir, textos, publicUrl });
  // 09/12/2026: caminho do config da página de entrada pode vir de fora (teste/conferência); padrão = config/landing.json.
  // Lote 6F-2: telão da watch party, controle, sorteio em roleta e prêmios.
  const telao = createTelao({ store, publicUrl, checkinUrl: (sid) => { const t = makeToken(checkinSecret, sid, now()); return { url: `${publicUrl}/c/${t.token}`, expires_in: t.expires_in }; } });
  const landing = createLanding({ store, uploadDir, configFile: opts.landingConfig || env.LANDING_CONFIG || path.join(ROOT, 'config', 'landing.json'), strip: { jpeg: stripJpeg, webp: stripWebp } });

  const rsvpLimiter = makeLimiter(opts.rsvpLimit ?? Number(env.RSVP_LIMIT_PER_HOUR || 30), 3600e3);
  const venueLimiter = makeLimiter(opts.venueLimit ?? 10, 3600e3);
  const loginLimiter = makeLimiter(opts.loginLimit ?? 5, 15 * 60e3);
  const groupLimit = opts.groupRedirectLimit ?? Number(env.GROUP_REDIRECT_LIMIT_PER_HOUR || 20);
  const groupLimiter = makeLimiter(groupLimit, 3600e3);
  const groupSubmitLimiter = makeLimiter(opts.groupSubmitLimit ?? 10, 3600e3);
  const checkinLimiter = makeLimiter(opts.checkinLimit ?? 600, 3600e3); // bar inteiro pode sair pelo mesmo IP
  const contactLimiter = makeLimiter(opts.hostContactLimit ?? Number(env.HOST_CONTACT_LIMIT_PER_HOUR || 10), 3600e3);
  const caravanLimiter = makeLimiter(opts.hostContactLimit ?? Number(env.HOST_CONTACT_LIMIT_PER_HOUR || 10), 3600e3); // mesmo limite do /falar
  const caravanSubmitLimiter = makeLimiter(opts.groupSubmitLimit ?? 10, 3600e3);
  const torcidaPageLimiter = makeLimiter(opts.torcidaPageLimit ?? 120, 3600e3); // escritas da página da {organizada} e da atuação
  const torcidaSubmitLimiter = makeLimiter(opts.torcidaSubmitLimit ?? 10, 3600e3); // criar torcida e pedir entrada
  // Lote 6F-1: entrar na conta: 5 tentativas por WhatsApp (ou e-mail) por hora e 20 por IP por hora.
  const loginKeyLimiter = makeLimiter(opts.fanLoginLimit ?? 5, 3600e3);
  const loginIpLimiter = makeLimiter(opts.fanLoginIpLimit ?? 20, 3600e3);
  // Lote 6F-3: telefone + senha: 10 por telefone e 30 por IP, por hora.
  const passKeyLimiter = makeLimiter(opts.passLoginLimit ?? 10, 3600e3);
  const passIpLimiter = makeLimiter(opts.passLoginIpLimit ?? 30, 3600e3);
  const forumLimiter = makeLimiter(opts.forumLimit ?? Number(env.FORUM_LIMIT_PER_HOUR || 300), 3600e3); // além dos limites por torcedor
  const ipHash = (ip) => hashToken(`${checkinSecret}|${ip}`); // denúncias: só o hash do IP
  const sessions = new Map();
  const secureCookie = publicUrl.startsWith('https:');

  const ipOf = (req) => (trustProxy && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '';

  function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
    const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
    res.end(data);
  }
  const json = (res, status, body) => send(res, status, body);

  function sendFile(res, file, status = 200) {
    fs.readFile(file, (err, buf) => {
      if (err) return send(res, 404, 'não encontrado', 'text/plain; charset=utf-8');
      const cache = file.startsWith(path.join(WEB, 'vendor')) || file.startsWith(uploadDir) ? 'public, max-age=86400' : 'no-cache';
      res.writeHead(status, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': cache });
      res.end(buf);
    });
  }
  function serveUnder(res, root, rel, req) {
    const file = path.normalize(path.join(root, rel));
    if (!file.startsWith(root + path.sep)) return send(res, 404, 'não encontrado', 'text/plain; charset=utf-8');
    if (path.extname(file) === '.mp4' && req) return sendRange(req, res, file);
    sendFile(res, file);
  }
  // Lote 6D: vídeo da página de entrada com Range (o Safari do iPhone só toca MP4 assim).
  function sendRange(req, res, file) {
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) return send(res, 404, 'não encontrado', 'text/plain; charset=utf-8');
      const head = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=86400' };
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
      if (!m || (!m[1] && !m[2])) { res.writeHead(200, { ...head, 'Content-Length': st.size }); return req.method === 'HEAD' ? res.end() : fs.createReadStream(file).pipe(res); }
      let start = m[1] ? Number(m[1]) : Math.max(0, st.size - Number(m[2])), end = m[1] && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
      if (start > end || start >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      return req.method === 'HEAD' ? res.end() : fs.createReadStream(file, { start, end }).pipe(res);
    });
  }

  function parseCookies(req) {
    return Object.fromEntries(String(req.headers.cookie || '').split(';').map((p) => p.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, v.join('=')]));
  }
  function isAdmin(req) {
    const tok = parseCookies(req).mapa_adm;
    const exp = tok && sessions.get(tok);
    if (!exp) return false;
    if (exp < Date.now()) { sessions.delete(tok); return false; }
    return true;
  }
  const cookie = (val, maxAge) => `mapa_adm=${val}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secureCookie ? '; Secure' : ''}`;

  function savePhoto(dataUrl) {
    if (!dataUrl) return null;
    const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
    if (!m) fail(400, 'foto deve ser JPG, PNG ou WebP');
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 2e6) fail(413, 'foto maior que 2 MB');
    const t = PHOTO_TYPES.find((p) => p.magic.every((b, i) => buf[i] === b)) || fail(400, 'arquivo de foto inválido');
    // Mesma limpeza de metadados do mural: a foto do local também vai a público.
    const clean = t.ext === '.png' ? stripPng(buf) : t.ext === '.webp' ? stripWebp(buf) : stripJpeg(buf);
    fs.mkdirSync(uploadDir, { recursive: true });
    const name = randomToken(12) + t.ext;
    fs.writeFileSync(path.join(uploadDir, name), clean);
    return '/uploads/' + name;
  }

  async function api(req, res, p, url) {
    const m = req.method;
    const qp = (k) => url.searchParams.get(k) || null;
    const fr = frontOrNull(qp('frente')); // sem frente = todas (o front sempre manda a ativa)
    if (qp('frente') && !fr) fail(400, 'frente inválida (esports ou futebol)');
    let r;
    const game = store.game;
    const csv = (name, rows, target) => {
      const cols = rows.length ? Object.keys(rows[0]) : ['vazio'];
      store.audit('admin', 'export.csv', target || name, { rows: rows.length });
      return send(res, 200, '\ufeff' + toCsv(cols, rows), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="${name}.csv"` });
    };
    // Período padrão da página da cidade/Toca: temporada quando há uma aberta na frente.
    const defPeriod = (front) => qp('period') || (front && game.openSeason(front) ? 'season' : 'all');

    // ----- público -----
    if (p === '/api/config' && m === 'GET') return json(res, 200, { termos, frentes, textos, tile, public_url: publicUrl, forum: store.forum.publicConfig, torcidas: torcidasCfg,
      apoios: { categorias: store.apoios.CFG.categorias.map(({ id, nome, bloqueada }) => ({ id, nome, bloqueada: !!bloqueada })), formas: store.apoios.CFG.formas },
      contas: { email_login: store.contas.mailEnabled(), acompanhantes_max: store.settingInt('acompanhantes_max', 10) },
      telao: { reacoes: telao.CFG.reacoes, recado_max: telao.CFG.recado_max, tamanhos: telao.CFG.tamanhos, prazo_dias: telao.CFG.premio_prazo_dias, textos: telao.CFG.textos } });
    if (p === '/api/modalities' && m === 'GET') return json(res, 200, store.listModalities(fr));
    if (p === '/api/matches' && m === 'GET') return json(res, 200, { front: fr, next: store.nextMatch(qp('modality'), fr) || null, matches: store.listMatches({ modality: qp('modality'), front: fr }) });
    if (p === '/api/venues' && m === 'GET') return json(res, 200, store.listPublicVenues(qp('match'), fr));
    if ((r = /^\/api\/venues\/([a-z0-9-]{1,80})$/.exec(p)) && m === 'GET') {
      const v = store.getPublicVenue(r[1], fr);
      return v ? json(res, 200, { ...v, positions: venuePositions(store, v.slug, fr), reviews: ops.publicReviews(v.id), groups: store.groups.forVenue(v, fr),
        events: store.eventos.publicList({ venueId: v.id }) }) : json(res, 404, { error: 'local não encontrado' });
    }
    // ----- Lote 4C (público) -----
    if ((r = /^\/api\/venues\/([a-z0-9-]{1,80})\/photos$/.exec(p)) && m === 'GET') {
      const g = ops.publicPhotos(r[1], qp('offset'));
      return g ? json(res, 200, g) : json(res, 404, { error: 'local não encontrado' });
    }
    if (p === '/api/photos' && m === 'POST') {
      if (!rsvpLimiter.hit(ipOf(req))) fail(429, 'muitas tentativas deste endereço; tente mais tarde');
      return json(res, 201, ops.uploadPhoto(req.headers['x-fan-token'], await readBody(req, 7.5e6)));
    }
    if ((r = /^\/api\/photos\/(\d+)\/report$/.exec(p)) && m === 'POST') return json(res, 201, ops.reportPhoto(r[1], ipHash(ipOf(req))));
    if (p === '/api/me/photos' && m === 'GET') {
      const fan = store.fanByToken(req.headers['x-fan-token']) || fail(404, 'cadastro não encontrado');
      return json(res, 200, store.db.prepare(`SELECT p.id, p.status, p.created_at, v.name AS venue, v.slug, m.stage, m.opponent, m.start_utc, m.tentative
        FROM photos p JOIN venues v ON v.id = p.venue_id JOIN matches m ON m.id = p.match_id WHERE p.fan_id = ? ORDER BY p.id DESC`).all(fan.id)
        .map((x) => ({ ...x, url: x.status === 'aprovada' ? '/foto/' + store.db.prepare('SELECT file FROM photos WHERE id = ?').get(x.id).file : null })));
    }
    if ((r = /^\/api\/me\/photos\/(\d+)$/.exec(p)) && m === 'DELETE') return json(res, 200, ops.deleteMyPhoto(req.headers['x-fan-token'], r[1]));
    if (p === '/api/me/reviews' && m === 'GET') return json(res, 200, ops.myReviews(req.headers['x-fan-token']));
    if (p === '/api/reviews' && m === 'POST') {
      if (!rsvpLimiter.hit(ipOf(req))) fail(429, 'muitas tentativas deste endereço; tente mais tarde');
      return json(res, 200, ops.review(req.headers['x-fan-token'], await readBody(req, 2e3)));
    }
    if (p === '/api/caravans' && m === 'GET') return json(res, 200, ops.publicCaravans({ front: fr, uf: qp('uf'), match: qp('match') }));
    if (p === '/api/caravans' && m === 'POST') {
      if (!caravanSubmitLimiter.hit(ipOf(req))) fail(429, 'muitas propostas deste endereço; tente mais tarde');
      return json(res, 201, ops.proposeCaravan(req.headers['x-fan-token'], await readBody(req, 1e4)));
    }
    if ((r = /^\/api\/kit\/([a-z0-9-]{1,80})(\/relatorio)?$/.exec(p)) && m === 'GET') {
      const v = ops.kitVenue({ slug: r[1], hostToken: req.headers['x-host-token'], admin: isAdmin(req) });
      return json(res, 200, r[2] ? ops.report(v) : ops.kit(v, fr));
    }
    // Lote 6E: "Quem esteve aqui" (nomes só com token de quem fez check-in ou é da comunidade desta Toca oficial; sem token, só a contagem).
    if ((r = /^\/api\/venues\/([a-z0-9-]{1,80})\/presenca\/(\d+)$/.exec(p)) && m === 'GET') {
      return json(res, 200, store.venueWhoWasHere(r[1], r[2], req.headers['x-fan-token']));
    }
    if ((r = /^\/api\/venues\/([a-z0-9-]{1,80})\/ranking$/.exec(p)) && m === 'GET') {
      const period = qp('period') || undefined;
      return json(res, 200, venueFans(store, r[1], { period, match: qp('match'), championship: qp('championship'), season: qp('season'), front: period === 'season' ? fr : undefined }));
    }
    if (p === '/api/stats' && m === 'GET') return json(res, 200, store.stats(qp('match'), fr));
    // Lote 6D: página de entrada (números reais, próximo jogo, mídia autorizada, mural aprovado). Sem dado pessoal.
    if (p === '/api/landing' && m === 'GET') return json(res, 200, landing.publicData(fr));
    if (p === '/api/perto' && m === 'GET') {
      let { lat, lng } = Object.fromEntries(url.searchParams);
      if (qp('city')) { const c = findCity(qp('city'), qp('uf')) || fail(404, 'cidade não encontrada'); ({ lat, lng } = c); }
      return json(res, 200, store.nearby({ lat, lng, front: fr }));
    }
    if ((r = /^\/api\/cidade\/([a-zA-Z]{2})\/([a-z0-9-]{1,80})$/.exec(p)) && m === 'GET') {
      const c = store.cityPage(r[1], r[2], fr);
      if (!c) return json(res, 404, { error: 'cidade não encontrada' });
      const period = defPeriod(c.front);
      return json(res, 200, { ...c, caravans: ops.publicCaravans({ front: c.front, city: c.city.nome, uf: c.city.uf }), awards: game.cityAwards(c.city.nome, c.city.uf), season: game.openSeason(c.front) ? { id: game.openSeason(c.front).id, name: game.openSeason(c.front).name } : null,
        period, ranking: cityPositions(store, c.city.nome, c.city.uf, c.front, period) });
    }
    if (p === '/api/votos' && m === 'POST') {
      if (!rsvpLimiter.hit(ipOf(req))) fail(429, 'muitas tentativas deste endereço; tente mais tarde');
      return json(res, 200, store.vote(await readBody(req, 1e4)));
    }
    if (p === '/api/municipios' && m === 'GET') return json(res, 200, searchCities(qp('q') || ''));
    if (p === '/api/venues' && m === 'POST') {
      if (!venueLimiter.hit(ipOf(req))) fail(429, 'muitos cadastros deste endereço; tente mais tarde');
      const { nickname, ...b } = await readBody(req); // Lote 6A: o apelido da turma virou {coletivo}; o público não grava mais apelido no local
      const created = store.createVenue(b, { photo: null });
      if (b.photo) {
        try { store.db.prepare('UPDATE venues SET photo = ? WHERE id = ?').run(savePhoto(b.photo), created.id); }
        catch (e) { store.db.prepare('DELETE FROM venues WHERE id = ?').run(created.id); throw e; }
      }
      return json(res, 201, { ok: true, slug: created.slug, status: created.status });
    }
    if (p === '/api/rsvp' && m === 'POST') {
      if (!rsvpLimiter.hit(ipOf(req))) fail(429, 'muitas confirmações deste endereço; tente mais tarde');
      return json(res, 200, store.rsvp(await readBody(req, 1e4)));
    }
    if (p === '/api/me' && m === 'GET') return json(res, 200, store.me(req.headers['x-fan-token'], fr));
    // Lote 6C: cadastro no "Eu" (sem confirmar presença) e "Editar meus dados".
    if (p === '/api/fans' && m === 'POST') {
      if (!rsvpLimiter.hit(ipOf(req))) fail(429, 'muitos cadastros deste endereço; tente mais tarde');
      return json(res, 201, store.createFan(await readBody(req, 4e3)));
    }
    if (p === '/api/me' && m === 'PATCH') return json(res, 200, store.updateMe(req.headers['x-fan-token'], await readBody(req, 4e3)));
    // Lote 6C: eventos (oficiais = telões das Tocas; da torcida = criados pelo Capitão). Filtro por estado, jogo, tipo e origem.
    if (p === '/api/eventos' && m === 'GET') return json(res, 200, store.eventos.allPublic({ uf: qp('uf'), jogo: qp('jogo'), kind: qp('tipo'), origem: qp('origem'), front: fr }));
    // Lote 4B: temporadas, missões, palpites e sorteios (público só vê agregados e nomes curtos).
    if (p === '/api/seasons' && m === 'GET') return json(res, 200, game.publicSeasons(fr));
    if (p === '/api/missions' && m === 'GET') return json(res, 200, game.publicMissions({ matchId: qp('match'), front: fr, token: req.headers['x-fan-token'] }));
    if (p === '/api/predictions' && m === 'POST') {
      if (!rsvpLimiter.hit(ipOf(req))) fail(429, 'muitas tentativas deste endereço; tente mais tarde');
      return json(res, 200, game.predict(req.headers['x-fan-token'], await readBody(req, 1e3)));
    }
    if ((r = /^\/api\/predictions\/(\d+)$/.exec(p))) {
      if (m === 'GET') return json(res, 200, game.aggregate(r[1]));
      if (m === 'DELETE') return json(res, 200, game.deletePrediction(req.headers['x-fan-token'], r[1]));
    }
    if ((r = /^\/api\/raffles\/(\d+)$/.exec(p)) && m === 'GET') {
      const rf = game.publicRaffle(r[1]);
      return rf ? json(res, 200, rf) : json(res, 404, { error: 'sorteio não encontrado' });
    }
    if (p === '/api/me/rankings' && m === 'PUT') return json(res, 200, store.setRankingVisible(req.headers['x-fan-token'], (await readBody(req, 1e3)).visible === true));
    if (p === '/api/me/city' && m === 'PUT') return json(res, 200, store.setFanCity(req.headers['x-fan-token'], await readBody(req, 1e3)));
    if (p === '/api/me/pin' && m === 'PUT') return json(res, 200, store.setPinVisible(req.headers['x-fan-token'], (await readBody(req, 1e3)).visible === true));
    if (p === '/api/pins' && m === 'GET') return json(res, 200, store.publicPins());
    // Lote 6B-1: filtros jogo (= modalidade), cidade (+uf), torcida, tag e partida; séries viram um item só. Resposta continua sendo uma lista.
    if (p === '/api/groups' && m === 'GET') return json(res, 200, store.groups.listPublic({ type: qp('tipo'), modality: qp('jogo') || qp('modalidade'), uf: qp('uf'), city: qp('cidade'),
      lang: qp('idioma'), torcida: qp('torcida'), tag: qp('tag'), match: qp('partida'), q: qp('q'), front: fr }));
    if (p === '/api/groups/indices' && m === 'GET') return json(res, 200, store.groups.indices({ front: fr }));
    // Lote 6G: "Leve a FURIA pro seu bar" (5 por IP por dia). Público só vê o agregado por cidade com 3+ bares.
    if (p === '/api/indicar-bar' && m === 'POST') return json(res, 201, store.indicacoes.submit(await readBody(req, 4e3), ipHash(ipOf(req))));
    if (p === '/api/indicar-bar/cidades' && m === 'GET') return json(res, 200, store.indicacoes.publicCities(fr));
    // Lote 6B-1: "quero apoiar" (sem cadastro; 5 por IP por dia; nada volta em público).
    if (p === '/api/apoios' && m === 'POST') return json(res, 201, store.apoios.submit(await readBody(req, 1e4), ipHash(ipOf(req))));
    // Lote 6E-2: atendimento (5 por IP por dia, 3 por aparelho por hora; nada volta em público).
    if (p === '/api/atendimento' && m === 'POST') return json(res, 201, store.atendimento.submit(await readBody(req, 1e4), ipHash(ipOf(req)), req.headers['x-fan-token']));
    if ((r = /^\/api\/groups\/([a-z0-9-]{1,80})\/report$/.exec(p)) && m === 'POST') {
      return json(res, 201, store.groups.report(r[1], { reason: (await readBody(req, 2e3)).reason, ipHash: ipHash(ipOf(req)) }));
    }
    if (p === '/api/groups' && m === 'POST') {
      if (!groupSubmitLimiter.hit(ipOf(req))) fail(429, 'muitas indicações deste endereço; tente mais tarde');
      const r = store.groups.submit(await readBody(req, 1e4));
      return json(res, 201, { ok: true, status: r.status });
    }
    if (p === '/api/overlay' && m === 'GET') return json(res, 200, broadcast.overlay(qp('jogo'), fr));
    if (p === '/api/geo/br-ufs' && m === 'GET') return sendFile(res, path.join(ROOT, 'data-static', 'br-ufs.geojson'));
    if (p === '/api/ranking' && m === 'GET') {
      const out = ranking(store, { tab: qp('tab') || undefined, period: qp('period') || undefined, match: qp('match'), championship: qp('championship'), season: qp('season'), mode: qp('mode') || undefined, front: fr });
      if (out.tab === 'venues') { // nível do local (Lote 4B)
        const lvl = game.levelMap(out.front), vid = store.db.prepare('SELECT id FROM venues WHERE slug = ?');
        out.rows = out.rows.map((x) => ({ ...x, level: lvl(vid.get(x.slug)?.id) }));
      }
      return json(res, 200, out);
    }
    if (p === '/api/checkin' && m === 'POST') {
      if (!checkinLimiter.hit(ipOf(req))) fail(429, 'muitas tentativas deste endereço; tente mais tarde');
      const b = await readBody(req, 1e4);
      const v = verifyToken(checkinSecret, b.token, now());
      if (!v.ok) fail(401, v.reason);
      return json(res, 200, store.checkin({ screeningId: v.screeningId, fan_token: b.fan_token, fan: b.fan, guest: b.guest, age_decl: b.age_decl ?? null,
        companion: b.companion })); // Lote 6F-2: sem acompanhantes no check-in presencial (só no "Eu vou")
    }
    // ----- Lote 6F-2: telão (tela e controle: admin ou link do evento), público com check-in presencial e "Meus prêmios" -----
    if ((r = /^\/api\/telao\/(\d{1,10})\/(eu|reacao|recado)$/.exec(p))) {
      const ft = req.headers['x-fan-token'];
      if (r[2] === 'eu' && m === 'GET') return json(res, 200, telao.fanState(r[1], ft));
      if (r[2] === 'reacao' && m === 'POST') return json(res, 200, telao.react(r[1], ft, await readBody(req, 1e3)));
      if (r[2] === 'recado' && m === 'POST') return json(res, 201, telao.message(r[1], ft, await readBody(req, 2e3)));
      return json(res, 404, { error: 'rota não encontrada' });
    }
    if ((r = /^\/api\/telao\/(\d{1,10})\/(tela|controle|qr-grande|recados\/(\d+)|sorteio(?:\/(girar|ausente|fechar))?)$/.exec(p))) {
      if (m !== 'GET' && !String(req.headers['content-type'] || '').startsWith('application/json')) fail(415, 'use application/json');
      const auth = telao.control(r[1], { admin: isAdmin(req), token: req.headers['x-telao-token'] });
      if (r[2] === 'tela' && m === 'GET') return json(res, 200, telao.screen(auth, qp('since')));
      if (r[2] === 'controle' && m === 'GET') return json(res, 200, telao.controlState(auth));
      if (r[2] === 'controle' && m === 'PUT') return json(res, 200, telao.setControl(auth, await readBody(req, 4e3)));
      if (r[2] === 'qr-grande' && m === 'POST') { await readBody(req, 1e3); return json(res, 200, telao.bigQr(auth)); }
      if (r[3] && m === 'PUT') return json(res, 200, telao.decideMessage(auth, r[3], (await readBody(req, 1e3)).status));
      if (r[2] === 'sorteio' && m === 'POST') return json(res, 201, telao.openDraw(auth, await readBody(req, 1e3)));
      if (r[4] && m === 'POST') { await readBody(req, 1e3); return json(res, 200, { girar: telao.spin, ausente: telao.absent, fechar: telao.closeDraw }[r[4]](auth)); }
      return json(res, 404, { error: 'rota não encontrada' });
    }
    if (p === '/api/me/premios' && m === 'GET') return json(res, 200, telao.myPrizes(req.headers['x-fan-token']));
    if ((r = /^\/api\/me\/premios\/(\d+)\/endereco$/.exec(p)) && m === 'POST') {
      if (!rsvpLimiter.hit(ipOf(req))) fail(429, 'muitas tentativas deste endereço; tente mais tarde');
      return json(res, 200, telao.submitAddress(req.headers['x-fan-token'], r[1], await readBody(req, 4e3)));
    }
    // ----- Lote 6F-1: acompanhantes, entrada rápida -> cadastro completo, código de acesso, outros aparelhos, juntar contas -----
    if (p.startsWith('/api/me/') || p.startsWith('/api/entrar')) {
      const ct = store.contas, ft = req.headers['x-fan-token'];
      if ((r = /^\/api\/me\/toca\/([a-z0-9-]{1,80})$/.exec(p)) && m === 'GET') return json(res, 200, ct.myVenue(ft, r[1]));
      if (p === '/api/me/acompanhantes' && m === 'PUT') return json(res, 200, ct.putCompanions(ft, await readBody(req, 2e4)));
      if ((r = /^\/api\/me\/acompanhantes\/(\d+)$/.exec(p)) && m === 'PUT') return json(res, 200, ct.fanMarkPresent(ft, r[1], (await readBody(req, 1e3)).present === true));
      if (p === '/api/me/completar' && m === 'POST') {
        if (!rsvpLimiter.hit(ipOf(req))) fail(429, 'muitas tentativas deste endereço; tente mais tarde');
        return json(res, 200, ct.complete(ft, await readBody(req, 4e3)));
      }
      if (p === '/api/me/codigo' && m === 'POST') { await readBody(req, 1e3); return json(res, 200, ct.regenerateCode(ft)); }
      if (p === '/api/me/juntar' && m === 'POST') return json(res, 200, ct.merge(ft, (await readBody(req, 1e3)).guest_token));
      if (p === '/api/me/sair' && m === 'POST') { await readBody(req, 1e3); return json(res, 200, ct.logout(ft)); }
      if (p === '/api/me/senha' && m === 'POST') {
        if (!rsvpLimiter.hit(ipOf(req))) fail(429, 'muitas tentativas deste endereço; tente mais tarde');
        return json(res, 200, ct.setPassword(ft, await readBody(req, 1e3)));
      }
      if (p === '/api/entrar/senha' && m === 'POST') {
        const b = await readBody(req, 1e3);
        if (!passIpLimiter.hit(ipOf(req)) || !passKeyLimiter.hit('w:' + (normalizePhone(b.whatsapp) || ''))) {
          store.audit('public', 'fan.login_limit', null, { route: p });
          fail(429, 'Muitas tentativas. Espere uma hora e tente de novo, ou fale com a organização.');
        }
        return json(res, 200, ct.loginPassword(b));
      }
      if (p.startsWith('/api/entrar') && m === 'POST') {
        const b = await readBody(req, 2e3);
        const key = p === '/api/entrar' ? 'w:' + (normalizePhone(b.whatsapp) || '') : p === '/api/entrar/link' ? null : 'e:' + String(b.email || '').trim().toLowerCase();
        if (!loginIpLimiter.hit(ipOf(req)) || (key && !loginKeyLimiter.hit(key))) {
          store.audit('public', 'fan.login_limit', null, { route: p });
          fail(429, 'Muitas tentativas. Espere uma hora e tente de novo, ou fale com o atendimento.');
        }
        if (p === '/api/entrar') return json(res, 200, ct.loginCode(b));
        if (p === '/api/entrar/link') return json(res, 200, ct.useLink(b));
        if (p === '/api/entrar/email') return json(res, 200, await ct.emailStart(b));
        if (p === '/api/entrar/email/codigo') return json(res, 200, ct.emailFinish(b));
      }
    }

    // ----- Lote 6A: {coletivos} (público: só agregados e primeiro nome) -----
    if (p.startsWith('/api/torcidas') || p === '/api/me/torcida-oficial') {
      const tc = store.torcidas, ft = req.headers['x-fan-token'];
      if (p === '/api/torcidas' && m === 'GET') return json(res, 200, tc.listPublic({ front: fr, uf: qp('uf'), q: qp('q'), organizada: qp('organizada') === '1', tag: qp('tag'), jogo: qp('jogo') }));
      if ((p === '/api/torcidas' || p === '/api/torcidas/solicitacao') && m === 'POST') {
        if (!torcidaSubmitLimiter.hit(ipOf(req))) fail(429, 'muitos envios deste endereço; tente mais tarde');
        const b = await readBody(req, 1e4);
        return json(res, 201, p === '/api/torcidas' ? tc.create(b, ft) : tc.request(b));
      }
      if (p === '/api/me/torcida-oficial' && m === 'PUT') return json(res, 200, tc.setMyOfficial(ft, await readBody(req, 1e3)));
      if ((r = /^\/api\/torcidas\/([a-z0-9-]{1,80})\/entrar$/.exec(p))) {
        if (!rsvpLimiter.hit(ipOf(req))) fail(429, 'muitas tentativas deste endereço; tente mais tarde');
        if (m === 'POST') return json(res, 200, tc.join(r[1], ft, await readBody(req, 1e4)));
        if (m === 'DELETE') return json(res, 200, tc.leave(r[1], ft));
      }
      if ((r = /^\/api\/torcidas\/([a-z0-9-]{1,80})$/.exec(p)) && m === 'GET') {
        const c = tc.publicOne(r[1], ft);
        if (!c) return json(res, 404, { error: 'não encontrada' });
        // Próximo jogo na sede: o mesmo que a página do local calcula (jogos confirmados, em aberto).
        // Ajuste 2: Toca oficial que não atende nenhuma frente da atuação não mostra próximo jogo.
        const v = c.seat && c.seat_serves !== false ? store.getPublicVenue(c.seat.slug, fr) : null;
        const next = v ? v.screenings.find((x) => ['agendado', 'ao_vivo'].includes(x.status)) || null : null;
        return json(res, 200, { ...c, next_game: next, events: store.eventos.publicList({ collective: c.slug }) });
      }
      return json(res, 404, { error: 'rota não encontrada' });
    }

    // ----- Lote 5B: fórum (ler é público; escrever exige o cadastro em X-Fan-Token ou a entrada leve no mesmo envio) -----
    if (p.startsWith('/api/forum') || p === '/api/me/forum') {
      const forum = store.forum, ft = req.headers['x-fan-token'];
      if (m !== 'GET' && !forumLimiter.hit(ipOf(req))) fail(429, 'muitas tentativas deste endereço; tente mais tarde');
      // Escrever sem cadastro cria um cadastro (entrada leve): vale o mesmo limite por endereço de quem se cadastra confirmando presença.
      if (m === 'POST' && !ft && !rsvpLimiter.hit(ipOf(req))) fail(429, 'muitos cadastros deste endereço; tente mais tarde');
      if (p === '/api/forum' && m === 'GET') return json(res, 200, forum.list({ front: fr, tag: qp('tag'), local: qp('local'), uf: qp('uf'), ibge: qp('ibge'), jogo: qp('jogo'), cursor: qp('cursor'), token: ft }));
      if (p === '/api/me/forum' && m === 'GET') return json(res, 200, forum.mine(ft));
      if (p === '/api/forum/topics' && m === 'POST') return json(res, 201, forum.createTopic(ft, await readBody(req, 2e4)));
      if ((r = /^\/api\/forum\/topics\/(\d+)$/.exec(p))) {
        if (m === 'GET') return json(res, 200, forum.getTopic(r[1], { token: ft, cursor: qp('cursor') }));
        if (m === 'DELETE') return json(res, 200, forum.removeOwn(ft, 'topic', r[1]));
      }
      if ((r = /^\/api\/forum\/topics\/(\d+)\/replies$/.exec(p)) && m === 'POST') return json(res, 201, forum.reply(ft, r[1], await readBody(req, 2e4)));
      if ((r = /^\/api\/forum\/topics\/(\d+)\/vote$/.exec(p)) && m === 'POST') return json(res, 200, forum.vote(ft, r[1], await readBody(req, 1e3)));
      if ((r = /^\/api\/forum\/replies\/(\d+)$/.exec(p)) && m === 'DELETE') return json(res, 200, forum.removeOwn(ft, 'reply', r[1]));
      if (p === '/api/forum/like' && m === 'POST') return json(res, 200, forum.like(ft, await readBody(req, 1e3)));
      if (p === '/api/forum/report' && m === 'POST') return json(res, 201, forum.report(ft, await readBody(req, 1e3)));
      if (p === '/api/forum/block' && m === 'POST') return json(res, 200, forum.block(ft, await readBody(req, 1e3)));
      return json(res, 404, { error: 'rota não encontrada' });
    }

    // ----- capitão (token do link mágico no cabeçalho) -----
    if (p.startsWith('/api/host')) {
      const ht = req.headers['x-host-token'];
      if (p === '/api/host' && m === 'GET') {
        // Link do Capitão da {coletivo}: a torcida e, se houver sede, o painel da sede. Link antigo: igual a antes.
        const cap = store.torcidas.captainByToken(ht);
        if (!cap) return json(res, 200, { ...store.hostView(ht), extra: ops.hostExtra(ht) });
        const torcida = { ...store.torcidas.hostView(ht), eventos: store.eventos.hostSummary(cap.collective) };
        const seat = cap.collective.seat_venue_id && store.db.prepare("SELECT 1 FROM venues WHERE id = ? AND status IN ('aprovado','pausado')").get(cap.collective.seat_venue_id);
        return json(res, 200, seat ? { torcida, ...store.hostView(ht), extra: ops.hostExtra(ht) } : { torcida, venue: null, games: [], levels: [], raffles: [], extra: null });
      }
      // Lote 6A, ajuste 2: atuação (qualquer torcida) e página própria (só {organizada}).
      if (/^\/api\/host\/torcida\/(atuacao|pagina|avisos|feitos)/.test(p) && m !== 'GET' && !torcidaPageLimiter.hit(ipOf(req))) fail(429, 'muitas alterações deste endereço; tente mais tarde');
      // Lote 6C: grupos de WhatsApp e eventos da torcida (pelo painel do Capitão).
      if (/^\/api\/host\/torcida\/(grupos|eventos)/.test(p) && m !== 'GET' && !torcidaSubmitLimiter.hit(ipOf(req))) fail(429, 'muitos envios deste endereço; tente mais tarde');
      if (p === '/api/host/torcida/grupos' && m === 'POST') return json(res, 201, store.torcidas.hostAddGroup(ht, await readBody(req, 4e3)));
      if (p === '/api/host/torcida/eventos' && m === 'POST') return json(res, 201, store.eventos.hostCreate(ht, await readBody(req, 4e3)));
      if ((r = /^\/api\/host\/torcida\/eventos\/(\d+)$/.exec(p)) && m === 'DELETE') { await readBody(req, 1e3); return json(res, 200, store.eventos.hostCancel(ht, r[1])); }
      if (p === '/api/host/torcida/atuacao' && m === 'PUT') return json(res, 200, store.torcidas.hostSetFronts(ht, await readBody(req, 1e3)));
      if (p === '/api/host/torcida/pagina' && m === 'PUT') return json(res, 200, store.torcidas.hostPage(ht, await readBody(req, 1e4)));
      if (p === '/api/host/torcida/avisos' && m === 'POST') return json(res, 201, store.torcidas.hostPostAdd(ht, await readBody(req, 4e3)));
      if (p === '/api/host/torcida/feitos' && m === 'POST') return json(res, 201, store.torcidas.hostFeatAdd(ht, await readBody(req, 2e3)));
      if ((r = /^\/api\/host\/torcida\/(avisos|feitos)\/(\d+)$/.exec(p)) && m === 'DELETE') {
        await readBody(req, 1e3); return json(res, 200, store.torcidas.hostItemDel(ht, r[1] === 'avisos' ? 'aviso' : 'feito', r[2]));
      }
      if (p === '/api/host/torcida/tags' && m === 'PUT') return json(res, 200, store.torcidas.hostSetTags(ht, (await readBody(req, 2e3)).tags));
      if (p === '/api/host/torcida/sede' && m === 'POST') return json(res, 201, store.torcidas.hostSeatRequest(ht, await readBody(req, 1e3)));
      // Lote 6A, ajuste: pedido de canal no Discord e braço de {organizada} (aceite da mãe, depois admin).
      if (p === '/api/host/torcida/discord' && m === 'POST') { await readBody(req, 1e3); return json(res, 201, store.torcidas.hostDiscordRequest(ht)); }
      if (p === '/api/host/torcida/braco' && m === 'POST') return json(res, 201, store.torcidas.hostBracoRequest(ht, await readBody(req, 2e3)));
      if (p === '/api/host/torcida/braco' && m === 'DELETE') { await readBody(req, 1e3); return json(res, 200, store.torcidas.hostBracoEnd(ht, null)); }
      if ((r = /^\/api\/host\/torcida\/bracos\/pedidos\/(\d+)$/.exec(p)) && m === 'PATCH') return json(res, 200, store.torcidas.hostBracoDecide(ht, r[1], await readBody(req, 1e3)));
      if ((r = /^\/api\/host\/torcida\/bracos\/([a-z0-9-]{1,80})$/.exec(p)) && m === 'DELETE') { await readBody(req, 1e3); return json(res, 200, store.torcidas.hostBracoEnd(ht, r[1])); }
      if ((r = /^\/api\/host\/checklist\/(\d+)$/.exec(p)) && m === 'PUT') return json(res, 200, ops.hostChecklist(ht, r[1], await readBody(req, 1e3)));
      if (p === '/api/host/partner' && m === 'PUT') return json(res, 200, ops.hostPartner(ht, await readBody(req, 2e3)));
      if (p === '/api/host/partner-decl' && m === 'PUT') return json(res, 200, ops.hostPartnerDecl(ht, await readBody(req, 2e3)));
      if ((r = /^\/api\/host\/acompanhantes\/(\d+)$/.exec(p)) && m === 'PUT') return json(res, 200, store.contas.hostMarkPresent(store.hostVenue(ht), r[1], (await readBody(req, 1e3)).present === true));
      if (p === '/api/host/venue' && m === 'PATCH') return json(res, 200, store.hostUpdateVenue(ht, await readBody(req, 1e4)));
      if (p === '/api/host/contact' && m === 'PUT') return json(res, 200, store.hostSetContact(ht, (await readBody(req, 1e3)).contact_public === true));
      if ((r = /^\/api\/host\/games\/(\d+)$/.exec(p)) && m === 'PUT') return json(res, 200, store.hostSetGame(ht, r[1], await readBody(req, 1e4)));
      // Lote 6E: lista de presença da watch party (tela e CSV), com log de cada visualização/download.
      if ((r = /^\/api\/host\/games\/(\d+)\/presenca(\.csv)?$/.exec(p)) && m === 'GET') {
        const l = store.hostAttendance(ht, r[1], r[2] ? 'csv' : 'view');
        if (!r[2]) return json(res, 200, l);
        return send(res, 200, '\ufeff' + toCsv(store.ATT_CSV, store.attendanceCsvRows(l)), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="presenca-${r[1]}.csv"` });
      }
      // Lote 6F-2: link do controle do telão ({lider}/anfitrião da Toca pelo jogo; {lider} da comunidade pelo evento que criou).
      if (p === '/api/host/telao/link' && m === 'POST') return json(res, 201, telao.hostLink(ht, await readBody(req, 1e3)));
      if (p === '/api/host/qr' && m === 'GET') {
        const s = store.hostCheckinScreening(ht, qp('screening'));
        const t = makeToken(checkinSecret, s.screening_id, now());
        return json(res, 200, { ...s, ...t, url: `${publicUrl}/c/${t.token}` });
      }
      return json(res, 404, { error: 'rota não encontrada' });
    }
    if (p === '/api/me' && m === 'DELETE') {
      const files = ops.fanPhotoFiles(req.headers['x-fan-token']);
      store.deleteFan(req.headers['x-fan-token']);
      ops.removeFiles(files);
      return json(res, 200, { ok: true });
    }

    // ----- admin -----
    if (p === '/api/admin/login' && m === 'POST') {
      const ip = ipOf(req);
      if (loginLimiter.count(ip) >= (opts.loginLimit ?? 5)) fail(429, 'muitas tentativas; aguarde 15 minutos');
      const b = await readBody(req, 1e4);
      if (!adminPassword || !safeEqual(b.password || '', adminPassword)) {
        loginLimiter.hit(ip);
        store.audit('anon', 'admin.login_fail', ip);
        fail(401, 'senha incorreta');
      }
      loginLimiter.reset(ip);
      const tok = randomToken(32);
      sessions.set(tok, Date.now() + SESSION_MS);
      store.audit('admin', 'admin.login', ip);
      return send(res, 200, { ok: true }, undefined, { 'Set-Cookie': cookie(tok, SESSION_MS / 1000) });
    }
    if (p === '/api/admin/session' && m === 'GET') return json(res, 200, { admin: isAdmin(req) });
    if (!p.startsWith('/api/admin/')) return json(res, 404, { error: 'rota não encontrada' });
    if (!isAdmin(req)) fail(401, 'login necessário');
    if (m !== 'GET' && !String(req.headers['content-type'] || '').startsWith('application/json')) fail(415, 'use application/json');

    if (p === '/api/admin/logout' && m === 'POST') {
      sessions.delete(parseCookies(req).mapa_adm);
      return send(res, 200, { ok: true }, undefined, { 'Set-Cookie': cookie('', 0) });
    }
    if (p === '/api/admin/venues' && m === 'GET') return json(res, 200, store.adminListVenues(qp('status')));
    if ((r = /^\/api\/admin\/venues\/(\d+)$/.exec(p)) && m === 'PATCH') return json(res, 200, store.adminUpdateVenue(r[1], await readBody(req, 1e4), 'admin'));
    if ((r = /^\/api\/admin\/venues\/(\d+)\/games\/(\d+)\/presenca(\.csv)?$/.exec(p)) && m === 'GET') {
      const l = store.attendanceList(r[1], r[2], 'admin', r[3] ? 'csv' : 'view');
      if (!r[3]) return json(res, 200, l);
      return send(res, 200, '\ufeff' + toCsv(store.ATT_CSV, store.attendanceCsvRows(l)), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="presenca-${r[1]}-${r[2]}.csv"` });
    }
    if ((r = /^\/api\/admin\/venues\/(\d+)\/games\/(\d+)$/.exec(p)) && m === 'PUT') return json(res, 200, store.adminSetGame(r[1], r[2], (await readBody(req, 1e3)).open === true, 'admin'));
    if ((r = /^\/api\/admin\/venues\/(\d+)\/host-link$/.exec(p))) {
      if (m === 'POST') return json(res, 201, { url: `${publicUrl}/capitao#t=${store.createHostLink(r[1], 'admin')}` });
      if (m === 'DELETE') return json(res, 200, { revoked: store.revokeHostLinks(r[1], 'admin') });
    }
    if ((r = /^\/api\/admin\/hosts\/(\d+)$/.exec(p)) && m === 'PATCH') {
      if ((await readBody(req, 1e3)).contact_public !== false) fail(400, 'o admin só pode desligar o contato');
      return json(res, 200, store.adminHostContactOff(r[1], 'admin'));
    }
    if ((r = /^\/api\/admin\/groups\/(\d+)\/reports$/.exec(p)) && m === 'DELETE') return json(res, 200, store.groups.clearReports(r[1], 'admin'));
    if (p === '/api/admin/points-config' && m === 'GET') return json(res, 200, store.pointsConfig());
    if (p === '/api/admin/points-config' && m === 'PUT') return json(res, 200, store.setPointsConfig(await readBody(req, 1e4), 'admin'));
    if (p === '/api/admin/ledger' && m === 'GET') return json(res, 200, store.listLedger(qp('limit')));
    if ((r = /^\/api\/admin\/ledger\/(\d+)\/void$/.exec(p)) && m === 'POST') {
      store.voidLedger(r[1], (await readBody(req, 1e4)).reason, 'admin');
      return json(res, 200, { ok: true });
    }
    if (p === '/api/admin/demo' && m === 'DELETE') { const d = store.deleteDemoVenues('admin'); return json(res, 200, { removed: d.venues, groups_removed: d.groups }); }
    if (p === '/api/admin/groups' && m === 'GET') return json(res, 200, store.groups.adminList(qp('status')));
    if ((r = /^\/api\/admin\/groups\/(\d+)$/.exec(p)) && m === 'PATCH') return json(res, 200, store.groups.adminUpdate(r[1], await readBody(req, 1e4), 'admin'));
    if (p === '/api/admin/groups/import' && m === 'POST') return json(res, 200, store.groups.importCsv((await readBody(req, 2e6)).csv, 'admin'));
    // Lote 6B-1: sincronização (leitura do SendFlow feita fora do servidor), resumo, lote e modalidade nova.
    if (p === '/api/admin/groups/sync' && m === 'POST') return json(res, 200, store.groups.sync(await readBody(req, 3e6), 'admin'));
    if (p === '/api/admin/groups/sync' && m === 'GET') return json(res, 200, { last: store.groups.lastSync(), stale_hours: store.settingInt('sendflow_sync_stale_hours', 3) });
    if (p === '/api/admin/groups/bulk' && m === 'POST') return json(res, 200, store.groups.bulk(await readBody(req, 2e5), 'admin'));
    if (p === '/api/admin/modalities' && m === 'POST') {
      const b = await readBody(req, 1e3);
      const id = String(b.id || '').trim().toLowerCase(), name = String(b.name || '').trim().slice(0, 40), front = frontOrNull(b.front), short = String(b.short_name || '').trim().slice(0, 8) || null;
      if (!/^[a-z0-9_-]{2,20}$/.test(id)) fail(400, 'id da modalidade: 2 a 20 letras minúsculas, números, - ou _');
      if (name.length < 2) fail(400, 'nome da modalidade é obrigatório');
      if (!front) fail(400, 'frente inválida (esports ou futebol)');
      if (store.db.prepare('SELECT 1 FROM modalities WHERE id = ?').get(id)) fail(409, 'modalidade já existe');
      store.db.prepare('INSERT INTO modalities (id, name, front, short_name) VALUES (?, ?, ?, ?)').run(id, name, front, short);
      store.audit('admin', 'modality.create', id, { name, front, short_name: short });
      return json(res, 201, { id, name, front, short_name: short || name });
    }
    // Lote 6D: sigla curta do jogo (chips e etiquetas); o nome longo continua no title/aria-label.
    if ((r = /^\/api\/admin\/modalities\/([a-z0-9_-]{2,20})$/.exec(p)) && m === 'PATCH') {
      const short = String((await readBody(req, 1e3)).short_name || '').trim();
      if (short.length < 1 || short.length > 8) fail(400, 'sigla: 1 a 8 caracteres');
      if (!store.db.prepare('UPDATE modalities SET short_name = ? WHERE id = ?').run(short, r[1]).changes) fail(404, 'modalidade não encontrada');
      store.audit('admin', 'modality.short_name', r[1], { short_name: short });
      return json(res, 200, { id: r[1], short_name: short });
    }
    if (p === '/api/admin/indicacoes' && m === 'GET') return json(res, 200, store.indicacoes.adminList({ status: qp('status'), uf: qp('uf') }));
    if (p === '/api/admin/indicacoes' && m === 'PATCH') { const b = await readBody(req, 4e3); return json(res, 200, store.indicacoes.adminUpdate(b.key, b, 'admin')); }
    if (p === '/api/admin/apoios' && m === 'GET') return json(res, 200, store.apoios.adminList(qp('status')));
    if ((r = /^\/api\/admin\/apoios\/(\d+)$/.exec(p)) && m === 'PATCH') return json(res, 200, store.apoios.adminUpdate(r[1], await readBody(req, 4e3), 'admin'));
    if (p === '/api/admin/atendimento' && m === 'GET') return json(res, 200, store.atendimento.adminList({ status: qp('status'), topic: qp('assunto') }));
    if ((r = /^\/api\/admin\/atendimento\/(\d+)$/.exec(p)) && m === 'PATCH') return json(res, 200, store.atendimento.adminUpdate(r[1], await readBody(req, 6e3), 'admin'));
    if (p === '/api/admin/apoios.csv' && m === 'GET') return csv('apoios', store.apoios.exportRows(), 'apoios');
    if (p === '/api/admin/groups/sync-counts' && m === 'POST') return json(res, 200, store.groups.syncCounts((await readBody(req, 5e5)).items, 'admin'));
    if (p === '/api/admin/signals' && m === 'GET') {
      const g = broadcast.signalGrid(qp('match') || store.nextMatch()?.id);
      return json(res, 200, { ...g, checklist_total: ops.HOST_ITEMS.length, rows: g.rows.map((x) => ({ ...x, checklist: ops.checklistCount(x.screening_id) })) });
    }
    if ((r = /^\/api\/admin\/screenings\/(\d+)\/signal$/.exec(p)) && m === 'PATCH') return json(res, 200, broadcast.setSignal(r[1], await readBody(req, 1e4), 'admin'));
    if ((r = /^\/api\/admin\/venues\/(\d+)\/sendflow$/.exec(p)) && m === 'POST') {
      const job = sfQueue.enqueue(r[1], 'admin');
      if (sfAutorun) setImmediate(() => sfQueue.tick().catch((e) => console.error(e)));
      return json(res, 202, job);
    }
    if (p === '/api/admin/sendflow' && m === 'GET') return json(res, 200, { mode: sfQueue.mode, min_interval_s: sfQueue.minIntervalS(), jobs: sfQueue.list() });
    if (p === '/api/admin/sendflow' && m === 'PUT') { sfQueue.setMinInterval((await readBody(req, 1e3)).min_interval_s, 'admin'); return json(res, 200, { min_interval_s: sfQueue.minIntervalS() }); }
    if (p === '/api/admin/matches' && m === 'GET') return json(res, 200, store.listMatches());
    if (p === '/api/admin/matches' && m === 'POST') return json(res, 201, store.createMatch(await readBody(req, 1e4), 'admin'));
    if ((r = /^\/api\/admin\/matches\/(\d+)$/.exec(p))) {
      if (m === 'PATCH') return json(res, 200, store.updateMatch(r[1], await readBody(req, 1e4), 'admin'));
      if (m === 'DELETE') { store.deleteMatch(r[1], 'admin'); return json(res, 200, { ok: true }); }
    }
    // ----- Lote 4B -----
    if ((r = /^\/api\/admin\/matches\/(\d+)\/result$/.exec(p)) && m === 'PUT') return json(res, 200, game.setResult(r[1], await readBody(req, 1e3), 'admin'));
    if (p === '/api/admin/seasons' && m === 'GET') return json(res, 200, game.listSeasons().map((x) => ({ ...x, podium: x.status === 'encerrada' ? game.podium(x.id) : null })));
    if (p === '/api/admin/seasons' && m === 'POST') return json(res, 201, game.createSeason(await readBody(req, 1e4), 'admin'));
    if ((r = /^\/api\/admin\/seasons\/(\d+)$/.exec(p)) && m === 'PATCH') return json(res, 200, game.updateSeason(r[1], await readBody(req, 1e4), 'admin'));
    if ((r = /^\/api\/admin\/seasons\/(\d+)\/close$/.exec(p)) && m === 'POST') return json(res, 200, game.closeSeason(r[1], 'admin'));
    if (p === '/api/admin/missions' && m === 'GET') return json(res, 200, { defaults: game.DEFAULT_MISSIONS, missions: qp('match') ? game.listMissions(qp('match')) : [] });
    if (p === '/api/admin/missions' && m === 'POST') { const b = await readBody(req, 1e4); return json(res, 201, game.createMissions(b.match_id, b.missions, 'admin')); }
    if ((r = /^\/api\/admin\/missions\/(\d+)$/.exec(p)) && m === 'PATCH') return json(res, 200, game.updateMission(r[1], await readBody(req, 1e3), 'admin'));
    if (p === '/api/admin/raffles' && m === 'GET') return json(res, 200, game.adminRaffles());
    if (p === '/api/admin/raffles' && m === 'POST') return json(res, 201, game.createRaffle(await readBody(req, 1e3), 'admin'));
    if ((r = /^\/api\/admin\/raffles\/(\d+)$/.exec(p)) && m === 'PATCH') return json(res, 200, game.publishRaffle(r[1], (await readBody(req, 1e3)).published === true, 'admin'));
    if ((r = /^\/api\/admin\/raffles\/(\d+)\.csv$/.exec(p)) && m === 'GET') return csv(`sorteio-${r[1]}`, game.raffleCsv(r[1]), `raffle:${r[1]}`);
    if (p === '/api/admin/cash/preview' && m === 'POST') return json(res, 200, game.cashPreview(await readBody(req, 1e3)));
    if (p === '/api/admin/cash' && m === 'GET') return json(res, 200, game.cashRounds());
    if (p === '/api/admin/cash' && m === 'POST') return json(res, 201, game.cashApprove(await readBody(req, 1e3), 'admin'));
    if ((r = /^\/api\/admin\/cash\/(\d+)$/.exec(p)) && m === 'PATCH') return json(res, 200, game.cashUpdate(r[1], await readBody(req, 1e3), 'admin'));
    if ((r = /^\/api\/admin\/cash\/(\d+)\.csv$/.exec(p)) && m === 'GET') return csv(`furia-cash-rodada-${r[1]}`, game.cashCsv(r[1]), `cash:${r[1]}`);
    if (p === '/api/admin/cards' && m === 'GET') return json(res, 200, game.cardsSummary());
    if (p === '/api/admin/cards.csv' && m === 'GET') return csv('cards-pendentes', game.cardsCsv(qp('match')), 'cards');
    if (p === '/api/admin/cards/deliver' && m === 'POST') return json(res, 200, game.deliverCards((await readBody(req, 1e3)).match_id, 'admin'));
    // ----- Lote 4C -----
    if (p === '/api/admin/health' && m === 'GET') return json(res, 200, ops.health());
    if (p === '/api/admin/photos' && m === 'GET') return json(res, 200, ops.adminPhotos(qp('status')));
    if ((r = /^\/api\/admin\/photos\/(\d+)$/.exec(p))) {
      if (m === 'PATCH') return json(res, 200, ops.moderatePhoto(r[1], (await readBody(req, 1e3)).status, 'admin'));
      if (m === 'DELETE') return json(res, 200, ops.deletePhoto(r[1], 'admin'));
    }
    if (p === '/api/admin/reviews' && m === 'GET') return json(res, 200, ops.adminReviews());
    if (p === '/api/admin/reviews.csv' && m === 'GET') return csv('avaliacoes', ops.adminReviews(), 'reviews');
    if ((r = /^\/api\/admin\/venues\/(\d+)\/partner$/.exec(p)) && m === 'PATCH') return json(res, 200, ops.adminPartner(r[1], (await readBody(req, 1e3)).status, 'admin'));
    if ((r = /^\/api\/admin\/venues\/(\d+)\/partner-decl$/.exec(p)) && m === 'PATCH') return json(res, 200, ops.adminPartnerDecl(r[1], (await readBody(req, 1e3)).status, 'admin'));
    if (p === '/api/admin/caravans' && m === 'GET') return json(res, 200, ops.adminCaravans(qp('status')));
    if ((r = /^\/api\/admin\/caravans\/(\d+)$/.exec(p)) && m === 'PATCH') return json(res, 200, ops.setCaravanStatus(r[1], (await readBody(req, 1e3)).status, 'admin'));
    if ((r = /^\/api\/admin\/groups\/(\d+)\/checks$/.exec(p)) && m === 'PUT') {
      const b = await readBody(req, 1e3);
      return json(res, 200, store.groups.setCheck(r[1], String(b.item || ''), b.done === true, 'admin'));
    }
    // ----- Lote 5B: fórum -----
    if (p === '/api/admin/forum' && m === 'GET') return json(res, 200, store.forum.adminQueue());
    if (p === '/api/admin/forum/topics' && m === 'POST') return json(res, 201, store.forum.adminCreateTopic(await readBody(req, 2e4), 'admin'));
    if ((r = /^\/api\/admin\/forum\/(topics|replies)\/(\d+)$/.exec(p)) && m === 'PUT') return json(res, 200, store.forum.adminUpdate(r[1] === 'topics' ? 'topic' : 'reply', r[2], await readBody(req, 1e3), 'admin'));
    if (p === '/api/admin/forum/bans' && m === 'POST') return json(res, 201, store.forum.addBan(await readBody(req, 1e3), 'admin'));
    if ((r = /^\/api\/admin\/forum\/bans\/(\d+)$/.exec(p)) && m === 'DELETE') return json(res, 200, store.forum.removeBan(r[1], 'admin'));
    if (p === '/api/admin/forum/settings' && m === 'PUT') return json(res, 200, store.forum.setSettings(await readBody(req, 1e3), 'admin'));
    // ----- Lote 6C: eventos das torcidas (aprovar o pendente, ocultar qualquer um) -----
    if (p === '/api/admin/eventos' && m === 'GET') return json(res, 200, store.eventos.adminList(qp('status')));
    if ((r = /^\/api\/admin\/eventos\/(\d+)\/partner$/.exec(p)) && m === 'PATCH') return json(res, 200, store.eventos.adminPartner(r[1], (await readBody(req, 1e3)).status, 'admin'));
    if ((r = /^\/api\/admin\/eventos\/(\d+)$/.exec(p)) && m === 'PATCH') return json(res, 200, store.eventos.adminSetStatus(r[1], (await readBody(req, 1e3)).status, 'admin'));
    // ----- Lote 6A: {coletivos} -----
    if (p.startsWith('/api/admin/torcidas')) {
      const tc = store.torcidas;
      if (p === '/api/admin/torcidas' && m === 'GET') return json(res, 200, tc.adminList({ status: qp('status'), q: qp('q') }));
      if (p === '/api/admin/torcidas' && m === 'POST') return json(res, 201, tc.adminCreate(await readBody(req, 1e4), 'admin'));
      if (p === '/api/admin/torcidas/solicitacoes' && m === 'GET') return json(res, 200, tc.adminRequests(qp('status') ?? 'pendente'));
      if ((r = /^\/api\/admin\/torcidas\/solicitacoes\/(\d+)$/.exec(p)) && m === 'PATCH') return json(res, 200, tc.decideRequest(r[1], await readBody(req, 1e3), 'admin'));
      if ((r = /^\/api\/admin\/torcidas\/capitaes\/(\d+)$/.exec(p)) && m === 'DELETE') return json(res, 200, tc.adminRemoveCaptain(r[1], 'admin'));
      if ((r = /^\/api\/admin\/torcidas\/capitaes\/(\d+)\/link$/.exec(p))) {
        if (m === 'POST') return json(res, 201, { url: `${publicUrl}/capitao#t=${tc.createCaptainLink(r[1], 'admin')}` });
        if (m === 'DELETE') return json(res, 200, { revoked: tc.revokeCaptainLinks(r[1], 'admin') });
      }
      if ((r = /^\/api\/admin\/torcidas\/(\d+)$/.exec(p)) && m === 'PATCH') return json(res, 200, tc.adminUpdate(r[1], await readBody(req, 1e4), 'admin'));
      if ((r = /^\/api\/admin\/torcidas\/(\d+)\/pagina$/.exec(p))) {
        if (m === 'GET') return json(res, 200, tc.adminPage(r[1]));
        if (m === 'PATCH') return json(res, 200, tc.adminPagePatch(r[1], await readBody(req, 1e4), 'admin'));
      }
      if ((r = /^\/api\/admin\/torcidas\/(avisos|feitos)\/(\d+)$/.exec(p)) && m === 'PATCH') return json(res, 200, tc.adminItemStatus(r[1], r[2], await readBody(req, 1e3), 'admin'));
      if ((r = /^\/api\/admin\/torcidas\/(\d+)\/membros$/.exec(p)) && m === 'GET') return json(res, 200, tc.adminMembers(r[1]));
      if ((r = /^\/api\/admin\/torcidas\/(\d+)\/oficial$/.exec(p)) && m === 'PUT') return json(res, 200, tc.adminSetOfficial(r[1], (await readBody(req, 1e3)).fan_id, 'admin'));
      if ((r = /^\/api\/admin\/torcidas\/(\d+)\/capitaes$/.exec(p)) && m === 'POST') return json(res, 201, tc.adminAddCaptain(r[1], await readBody(req, 1e3), 'admin'));
      return json(res, 404, { error: 'rota não encontrada' });
    }
    // ----- Lote 6D: página inicial (mídia com autorização de uso de imagem) -----
    if (p === '/api/admin/landing' && m === 'GET') return json(res, 200, landing.adminList());
    if (p === '/api/admin/landing' && m === 'POST') return json(res, 201, landing.upload(await readBody(req, 21e6), 'admin'));
    if (p === '/api/admin/landing/order' && m === 'PUT') return json(res, 200, landing.order((await readBody(req, 1e4)).ids, 'admin'));
    if ((r = /^\/api\/admin\/landing\/(\d+)$/.exec(p))) {
      if (m === 'PATCH') return json(res, 200, landing.update(r[1], await readBody(req, 2e3), 'admin'));
      if (m === 'DELETE') return json(res, 200, landing.remove(r[1], 'admin'));
    }
    // Lote 6F-1: aba Torcedores (busca e link de acesso de uso único).
    if (p === '/api/admin/fans' && m === 'GET') return json(res, 200, store.contas.adminList(qp('q')));
    if ((r = /^\/api\/admin\/fans\/(\d+)\/access-link$/.exec(p)) && m === 'POST') {
      await readBody(req, 1e3);
      const l = store.contas.adminLink(r[1], 'admin');
      return json(res, 201, { url: `${publicUrl}/eu#acesso=${l.token}`, expires_at: l.expires_at });
    }
    // Lote 6F-2: prêmios, sorteios (validação/entrega), relatório e CSV com endereço; telões e transmissão oficial do jogo.
    if (p === '/api/admin/premios' && m === 'GET') return json(res, 200, telao.adminPrizes());
    if (p === '/api/admin/premios' && m === 'POST') {
      const b = await readBody(req, 3e6);
      return json(res, 201, telao.createPrize({ ...b, photo: b.photo ? savePhoto(b.photo) : null }, 'admin'));
    }
    if ((r = /^\/api\/admin\/premios\/(\d+)$/.exec(p)) && m === 'PATCH') {
      const b = await readBody(req, 3e6);
      if (typeof b.photo === 'string' && b.photo.startsWith('data:')) b.photo = savePhoto(b.photo);
      return json(res, 200, telao.updatePrize(r[1], b, 'admin'));
    }
    if (p === '/api/admin/premios/sorteios' && m === 'GET') return json(res, 200, telao.adminDraws(Object.fromEntries(url.searchParams)));
    if (p === '/api/admin/premios/sorteios.csv' && m === 'GET') return csv('premios-sorteios', telao.drawsCsv(Object.fromEntries(url.searchParams)), 'prize_draws');
    if ((r = /^\/api\/admin\/premios\/sorteios\/(\d+)$/.exec(p)) && m === 'PATCH') return json(res, 200, telao.updateDraw(r[1], await readBody(req, 2e3), 'admin'));
    if (p === '/api/admin/telao' && m === 'GET') return json(res, 200, telao.adminScreenings());
    if ((r = /^\/api\/admin\/telao\/(\d+)\/link$/.exec(p)) && m === 'POST') { await readBody(req, 1e3); return json(res, 201, telao.createLink(r[1], 'admin')); }
    if ((r = /^\/api\/admin\/matches\/(\d+)\/stream$/.exec(p)) && m === 'PUT') return json(res, 200, telao.setMatchStream(r[1], (await readBody(req, 2e3)).stream_url, 'admin'));
    if (p === '/api/admin/numbers' && m === 'GET') return json(res, 200, { ...store.adminNumbers(), stats: store.stats(qp('match')) });
    if (p === '/api/admin/log' && m === 'GET') return json(res, 200, store.auditLog(qp('limit')));
    if ((r = /^\/api\/admin\/export\/(rsvps|venues|points|groups|recruit)\.csv$/.exec(p)) && m === 'GET') {
      const rows = { rsvps: store.exportRsvps, venues: store.exportVenues, points: store.exportPoints, groups: store.groups.exportRows, recruit: store.recruitList }[r[1]]();
      const cols = rows.length ? Object.keys(rows[0]) : ['vazio'];
      store.audit('admin', 'export.csv', r[1], { rows: rows.length });
      return send(res, 200, '﻿' + toCsv(cols, rows), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="${r[1]}.csv"` });
    }
    return json(res, 404, { error: 'rota não encontrada' });
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    let url, p;
    try { url = new URL(req.url, 'http://x'); p = decodeURIComponent(url.pathname); } catch { return send(res, 400, 'URL inválida', 'text/plain'); }
    try {
      if (p === '/healthz') return json(res, 200, { ok: true });
      if (p.startsWith('/api/')) return await api(req, res, p, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'método não permitido', 'text/plain');
      // Lote 6D: "/" é a página de entrada; o mapa foi para /mapa. Link antigo para "/" com parâmetros (?toca=, ?jogo=, ?convite=...) vai
      // para /mapa com os mesmos parâmetros (o hash o navegador mantém sozinho). /inicio = entrada sem o desvio automático ("Como funciona").
      const moved = (loc) => { res.writeHead(301, { Location: loc + url.search, 'Cache-Control': 'no-store' }); res.end(); };
      // Lote 6G: /?frente=futebol (link que o dono divulga) abre a página de entrada daquela frente; o resto segue indo para /mapa.
      if (p === '/') return url.search && [...url.searchParams.keys()].some((k) => k !== 'frente') ? moved('/mapa') : sendFile(res, path.join(WEB, 'landing.html'));
      if (p === '/inicio') return sendFile(res, path.join(WEB, 'landing.html'));
      if (p === '/mapa') return sendFile(res, path.join(WEB, 'index.html'));
      if (p === '/cadastrar') return sendFile(res, path.join(WEB, 'cadastrar.html'));
      if (p === '/admin') return sendFile(res, path.join(WEB, 'admin.html'));
      if (p === '/ranking') return sendFile(res, path.join(WEB, 'ranking.html'));
      if (p === '/grupos') return sendFile(res, path.join(WEB, 'grupos.html'));
      if (p === '/apoiar') return sendFile(res, path.join(WEB, 'apoiar.html'));
      if (p === '/ajuda') return sendFile(res, path.join(WEB, 'ajuda.html'));
      if (p === '/overlay') return sendFile(res, path.join(WEB, 'overlay.html'));
      if (p === '/perto') return sendFile(res, path.join(WEB, 'perto.html'));
      if (p === '/temporadas') return sendFile(res, path.join(WEB, 'temporadas.html'));
      // Lote 4C: kit/relatório (casca; os dados vêm de /api/kit, que exige o link do capitão ou o admin), caravanas e fotos.
      if (/^\/kit\/[a-z0-9-]{1,80}(\/relatorio)?$/.test(p)) return sendFile(res, path.join(WEB, 'kit.html'));
      if (p === '/caravanas') return sendFile(res, path.join(WEB, 'caravanas.html'));
      if (p === '/forum') return sendFile(res, path.join(WEB, 'forum.html'));
      const fo = /^\/forum\/t\/(\d{1,10})$/.exec(p);
      if (fo) {
        const t = store.db.prepare('SELECT status FROM forum_topics WHERE id = ?').get(Number(fo[1]));
        return sendFile(res, path.join(WEB, 'topico.html'), t && t.status !== 'oculto' ? 200 : 404);
      }
      const ft = /^\/foto\/([A-Za-z0-9_.-]{1,60})$/.exec(p);
      if (ft) {
        const file = ops.photoFile(ft[1], isAdmin(req));
        if (!file) return send(res, 404, 'não encontrado', 'text/plain; charset=utf-8');
        return fs.readFile(file, (err, buf) => (err ? send(res, 404, 'não encontrado', 'text/plain; charset=utf-8') : send(res, 200, buf, MIME[path.extname(file)])));
      }
      const so = /^\/sorteio\/(\d+)$/.exec(p);
      if (so) return store.game.publicRaffle(so[1]) ? sendFile(res, path.join(WEB, 'sorteio.html')) : send(res, 404, 'não encontrado', 'text/plain; charset=utf-8');
      const redirect = (loc) => { res.writeHead(302, { Location: loc, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' }); res.end(); };
      // Lote 6B-1: série de grupos — um "Entrar" só, para o primeiro grupo com vaga.
      const gs = /^\/g\/serie\/([a-z0-9-]{1,60})$/.exec(p);
      if (gs) {
        if (!groupLimiter.hit(ipOf(req))) return send(res, 429, 'muitos acessos; tente mais tarde', 'text/plain; charset=utf-8');
        const tg = store.groups.seriesTarget(gs[1]);
        if (!tg) return send(res, 404, 'grupo não encontrado', 'text/plain; charset=utf-8');
        if (tg.full) return tg.next ? redirect(`/g/${tg.next}`) : send(res, 409, 'grupos lotados e sem outro grupo parecido com vaga', 'text/plain; charset=utf-8');
        return redirect(tg.invite);
      }
      const g = /^\/g\/([a-z0-9-]{1,80})$/.exec(p);
      if (g) {
        // Único caminho para o convite: 302 com limite por IP. Grupo não aprovado = 404. Lotado: 302 para o próximo, ou 409.
        if (!groupLimiter.hit(ipOf(req))) return send(res, 429, 'muitos acessos; tente mais tarde', 'text/plain; charset=utf-8');
        const tg = store.groups.target(g[1]);
        if (!tg) return send(res, 404, 'grupo não encontrado', 'text/plain; charset=utf-8');
        if (tg.full) return tg.next ? redirect(`/g/${tg.next}`) : send(res, 409, 'grupo lotado e sem outro grupo parecido com vaga', 'text/plain; charset=utf-8');
        return redirect(tg.invite);
      }
      const fl = /^\/falar\/([a-z0-9-]{1,80})$/.exec(p);
      if (fl) {
        // Falar com o capitão: o número só sai no Location (wa.me), nunca em JSON ou HTML.
        if (!contactLimiter.hit(ipOf(req))) return send(res, 429, 'muitos acessos; tente mais tarde', 'text/plain; charset=utf-8');
        const h = store.hostContactTarget(fl[1]);
        if (!h) return send(res, 404, 'não encontrado', 'text/plain; charset=utf-8');
        const msg = String(textos.host_contact_msg || '').replace(/\{local\}/g, h.name).replace(/\{(\w+)\}/g, (_, k) => termos[k] ?? '');
        return redirect(`https://wa.me/${h.whatsapp.replace(/\D/g, '')}?text=${encodeURIComponent(msg)}`);
      }
      const cv = /^\/caravana\/(\d+)\/falar$/.exec(p);
      if (cv) {
        // Contato do organizador: só no Location (wa.me), só com aceite, com limite por IP.
        if (!caravanLimiter.hit(ipOf(req))) return send(res, 429, 'muitos acessos; tente mais tarde', 'text/plain; charset=utf-8');
        const k = ops.caravanContact(cv[1]);
        if (!k) return send(res, 404, 'não encontrado', 'text/plain; charset=utf-8');
        const msg = String(textos.caravan_contact_msg || '').replace(/\{cidade\}/g, `${k.city}/${k.uf}`).replace(/\{(\w+)\}/g, (_, x) => termos[x] ?? '');
        return redirect(`https://wa.me/${k.whatsapp.replace(/\D/g, '')}?text=${encodeURIComponent(msg)}`);
      }
      const ag = /^\/agenda\/(\d+)\.ics$/.exec(p);
      if (ag) {
        const match = store.getMatch(ag[1]);
        if (!match) return send(res, 404, 'jogo não encontrado', 'text/plain; charset=utf-8');
        let venue = null;
        if (url.searchParams.get('local')) {
          venue = store.getPublicVenue(url.searchParams.get('local'));
          if (!venue) return send(res, 404, 'local não encontrado', 'text/plain; charset=utf-8');
        }
        return send(res, 200, matchIcs(match, { venue, publicUrl, now: now() }), 'text/calendar; charset=utf-8',
          { 'Content-Disposition': `attachment; filename="furia-jogo-${match.id}.ics"` });
      }
      const cd = /^\/cidade\/([a-zA-Z]{2})\/([a-z0-9-]{1,80})$/.exec(p);
      if (cd) return sendFile(res, path.join(WEB, 'cidade.html'), store.cityPage(cd[1], cd[2]) ? 200 : 404);
      if (p === '/eu') return sendFile(res, path.join(WEB, 'eu.html'));
      // Lote 6A: {coletivos}. Página de uma {coletivo}: 404 se não aprovada.
      // Lote 6D: "Torcidas" virou "Comunidades" (rotas novas); as antigas respondem 301 (QR e links divulgados não quebram).
      // "Divulgar meu grupo" (rápido, só o grupo) mora em /grupos/cadastrar; "Criar/Trazer minha {coletivo}" em /comunidades/criar e /comunidades/trazer.
      if (p === '/comunidades') return sendFile(res, path.join(WEB, 'torcidas.html'));
      if (p === '/comunidades/criar' || p === '/comunidades/trazer') return sendFile(res, path.join(WEB, 'grupo-cadastrar.html'));
      if (p === '/comunidades/jornada') return sendFile(res, path.join(WEB, 'jornada.html'));
      if (p === '/grupos/cadastrar') return sendFile(res, path.join(WEB, 'grupo-divulgar.html'));
      if (p === '/indicar-bar') return sendFile(res, path.join(WEB, 'indicar-bar.html')); // Lote 6G
      if (p === '/torcidas') return moved('/comunidades');
      if (p === '/torcidas/criar') return moved('/comunidades/criar');
      if (p === '/torcidas/jornada') return moved('/comunidades/jornada');
      if (p === '/eventos') return sendFile(res, path.join(WEB, 'eventos.html'));
      const tcd = /^\/(torcida|comunidade)\/([a-z0-9-]{1,80})$/.exec(p);
      if (tcd) {
        const ok = store.torcidas.publicOne(tcd[2]);
        if (tcd[1] === 'torcida' && ok) return moved('/comunidade/' + tcd[2]);
        return sendFile(res, path.join(WEB, 'torcida.html'), ok ? 200 : 404);
      }
      if (p === '/capitao') return sendFile(res, path.join(WEB, 'capitao.html'));
      // Lote 6F-2: telão (TV do local) e controle (celular). Casca; os dados exigem a sessão do admin ou o link do evento.
      // Só o telão pode ter iframe (a transmissão oficial em https://).
      const tl = /^\/telao\/(\d{1,10})(\/controle)?$/.exec(p);
      if (tl) {
        const ok = !!store.db.prepare('SELECT 1 FROM screenings WHERE id = ?').get(Number(tl[1]));
        if (!tl[2]) res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-src https:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
        return sendFile(res, path.join(WEB, tl[2] ? 'telao-controle.html' : 'telao.html'), ok ? 200 : 404);
      }
      if (p === '/checkin') return sendFile(res, path.join(WEB, 'checkin.html')); // Lote 6F-1: leitor de QR (sem token)
      if (p.startsWith('/c/')) return sendFile(res, path.join(WEB, 'checkin.html'), TOKEN_RE.test(p.slice(3)) ? 200 : 404);
      const t = /^\/toca\/([a-z0-9-]{1,80})$/.exec(p);
      if (t) return sendFile(res, path.join(WEB, 'toca.html'), store.getPublicVenue(t[1]) ? 200 : 404);
      if (p === '/assets/furia-icon.png') return sendFile(res, path.join(ROOT, 'assets-in', 'furia-icon.png'));
      if (p === '/favicon.ico') return sendFile(res, path.join(ROOT, 'assets-in', 'furia-icon.png'));
      if (p === '/assets/novorizontino-escudo.svg') return sendFile(res, path.join(ROOT, 'assets-in', 'novorizontino-escudo.svg'));
      if (p === '/assets/furia-lockup.png') return sendFile(res, path.join(ROOT, 'assets-in', 'furia-lockup.png'));
      if (path.normalize(path.join(uploadDir, p.slice(9))).startsWith(path.join(uploadDir, 'mural') + path.sep)) return send(res, 404, 'não encontrado', 'text/plain; charset=utf-8'); // fotos do mural só por /foto/
      if (p.startsWith('/uploads/')) return serveUnder(res, uploadDir, p.slice(9), req);
      if (/^\/(css|js|vendor)\//.test(p)) return serveUnder(res, WEB, p.slice(1));
      return send(res, 404, 'não encontrado', 'text/plain; charset=utf-8');
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      if (!res.headersSent) json(res, status, { error: status === 500 ? 'erro interno' : e.message, ...(status !== 500 && e.extra) });
    }
  });

  return { server, store, uploadDir, sendflowQueue: sfQueue, close: () => new Promise((ok) => { clearInterval(sfTimer); server.close(() => { store.close(); ok(); }); }) };
}

module.exports = { createApp };

if (require.main === module) {
  let adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminPassword) {
    adminPassword = randomToken(12);
    console.warn(`ADMIN_PASSWORD não definida; senha temporária desta execução: ${adminPassword}`);
  }
  const port = Number(process.env.PORT || 4330);
  const { server } = createApp({ adminPassword });
  server.listen(port, process.env.HOST || '0.0.0.0', () => console.log(`mapa ouvindo em http://localhost:${port}`));
}
