'use strict';
// Lote 6F-1: acompanhantes (+1, +2...), entrada rápida (guest) e volta à conta em outro aparelho.
// Acompanhante não pontua nem entra em ranking, nível ou sorteio: aparece como "+N" nos totais e na lista do {lider}.
// Guest (nome + nick + idade) vale presença; pontos só depois de completar o cadastro (crédito retroativo).
const crypto = require('node:crypto');
const { fail, str, hashToken, randomToken } = require('./util');

const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
// Código pessoal: 8 caracteres sem letras ambíguas, mostrado como XXXX-XXXX. Só o hash vai para o banco.
function newAccessCode() {
  const c = Array.from({ length: 8 }, () => CODE_ABC[crypto.randomInt(CODE_ABC.length)]).join('');
  return `${c.slice(0, 4)}-${c.slice(4)}`;
}
const codeHash = (code) => hashToken(String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));

// Lote 6F-3: senha simples (mínimo 4, sem regra de complexidade). scrypt com sal de 16 bytes por pessoa: "s1$sal$hash".
const PASS_MIN = 4, PASS_MAX = 100;
function cleanPassword(v) {
  const p = typeof v === 'string' ? v : '';
  if (p.length < PASS_MIN) fail(400, `A senha precisa ter pelo menos ${PASS_MIN} caracteres.`);
  if (p.length > PASS_MAX) fail(400, `A senha pode ter no máximo ${PASS_MAX} caracteres.`);
  return p;
}
function passwordHash(pw) {
  const salt = crypto.randomBytes(16);
  return `s1$${salt.toString('base64')}$${crypto.scryptSync(cleanPassword(pw), salt, 32).toString('base64')}`;
}
function passwordOk(pw, stored) {
  const [v, salt, h] = String(stored || '').split('$');
  if (v !== 's1' || !salt || !h || typeof pw !== 'string' || !pw || pw.length > PASS_MAX) return false;
  const a = crypto.scryptSync(pw, Buffer.from(salt, 'base64'), 32), b = Buffer.from(h, 'base64');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// Hash fixo para comparar quando o telefone não existe (o tempo de resposta não revela se há cadastro).
const DUMMY_HASH = passwordHash('xxxx');

function createContas({ db, tx, audit, now, fanByToken, cleanNick, cleanEmail, normalizePhone, firstName, addPoints, creditCheckin, game, forum, settingInt, mailer }) {
  const q = (sql) => db.prepare(sql);
  const nowIso = () => new Date(now()).toISOString();
  const LOGIN_FAIL = 'WhatsApp ou código não conferem.';
  const PASS_FAIL = 'Telefone ou senha não conferem.';
  const maxCompanions = () => settingInt('acompanhantes_max', 10);
  const fanOrFail = (token) => fanByToken(token) || fail(401, 'cadastro não encontrado neste aparelho');
  const fanOut = (f) => ({ first_name: firstName(f.name), nick: f.nick || null, invite_code: f.invite_code, age_decl: f.age_decl, guest: !!f.guest });

  // ---------- acompanhantes ----------
  const screeningInfo = (id) => q(`SELECT s.id, s.venue_id, s.match_id, m.start_utc, m.status FROM screenings s JOIN matches m ON m.id = s.match_id WHERE s.id = ?`).get(Number(id));
  const started = (s) => s.status === 'ao_vivo' || s.status === 'encerrado' || Date.parse(s.start_utc) <= now();
  const pubCompanion = (k) => ({ id: k.id, name: k.name, nick: k.nick || '', phone: k.whatsapp || '', minor: !!k.minor, present: !!k.present, present_at: k.present_at || null });
  const listOf = (fanId, screeningId) => q('SELECT * FROM companions WHERE fan_id = ? AND screening_id = ? AND invited_fan_id IS NULL ORDER BY id').all(fanId, screeningId);

  function cleanCompanion(x) {
    const name = str(x && x.name, 80).replace(/\s+/g, ' ');
    if (name.length < 2) fail(400, 'nome do acompanhante é obrigatório');
    const raw = str(x.whatsapp ?? x.phone, 40);
    const phone = raw ? normalizePhone(raw) || fail(400, `WhatsApp do acompanhante ${name} inválido`) : null;
    return { id: Number(x.id) || null, name, nick: cleanNick(x.nick), whatsapp: phone, minor: x.minor === true ? 1 : 0 };
  }
  // Lista completa do titular no jogo (o que não veio sai). Depois que o jogo começa: só acrescenta (no check-in presencial), não edita nem remove.
  function setCompanions(fan, screening, items) {
    const s = screeningInfo(screening.id);
    if (!Array.isArray(items)) fail(400, 'lista de acompanhantes inválida');
    const list = items.map(cleanCompanion);
    const cur = listOf(fan.id, s.id);
    const after = started(s);
    const fresh0 = list.filter((x) => !x.id || !cur.some((k) => k.id === x.id));
    if (after && !fresh0.length) return cur.map(pubCompanion); // jogo começou: nada novo, nada muda
    if (after) {
      if (Date.parse(s.start_utc) + 3 * 3600e3 < now() || s.status === 'encerrado') fail(409, 'o jogo já acabou');
      if (!q('SELECT 1 FROM checkins WHERE fan_id = ? AND screening_id = ?').get(fan.id, s.id)) fail(409, 'o jogo já começou: acompanhantes só no check-in presencial');
    }
    const fresh = fresh0;
    const total = after ? cur.length + fresh.length : list.length;
    if (total > maxCompanions()) fail(400, `até ${maxCompanions()} acompanhantes por jogo`);
    tx(() => {
      if (!after) {
        const keep = new Set(list.filter((x) => x.id).map((x) => x.id));
        for (const k of cur) if (!keep.has(k.id)) q('DELETE FROM companions WHERE id = ?').run(k.id);
        for (const x of list.filter((y) => y.id && cur.some((k) => k.id === y.id))) {
          q('UPDATE companions SET name = ?, nick = ?, whatsapp = ?, minor = ? WHERE id = ?').run(x.name, x.nick, x.whatsapp, x.minor, x.id);
        }
      }
      for (const x of fresh) q('INSERT INTO companions (fan_id, screening_id, name, nick, whatsapp, minor) VALUES (?, ?, ?, ?, ?, ?)').run(fan.id, s.id, x.name, x.nick, x.whatsapp, x.minor);
    });
    if (fresh.length || cur.length !== list.length) audit('fan', 'companions.set', fan.id, { screening: s.id, total: listOf(fan.id, s.id).length });
    return listOf(fan.id, s.id).map(pubCompanion);
  }
  // Onde a pessoa está no jogo: o local do check-in presencial ou o do "Eu vou".
  function mySlot(fan, slug, matchId) {
    return q(`SELECT s.id, s.venue_id, s.match_id FROM screenings s JOIN venues v ON v.id = s.venue_id
      WHERE v.slug = ? AND s.match_id = ? AND (EXISTS (SELECT 1 FROM checkins c WHERE c.fan_id = ?3 AND c.screening_id = s.id)
        OR EXISTS (SELECT 1 FROM rsvps r WHERE r.fan_id = ?3 AND r.screening_id = s.id AND r.status != 'desisti'))`).get(str(slug, 80), Number(matchId), fan.id);
  }
  function putCompanions(token, b) {
    const fan = fanOrFail(token);
    const s = mySlot(fan, b.venue, b.match_id) || fail(409, 'diga "Eu vou" neste jogo antes de pôr acompanhantes');
    return { companions: setCompanions(fan, s, b.items || []), max: maxCompanions() };
  }
  // Página da Toca: para cada jogo deste local, o que é da pessoa (Eu vou, check-in presencial, acompanhantes).
  function myVenue(token, slug) {
    const fan = fanByToken(token);
    if (!fan) return { games: [] };
    const rows = q(`SELECT s.id AS screening_id, s.match_id, r.status, c.at AS checkin_at FROM screenings s JOIN venues v ON v.id = s.venue_id
      LEFT JOIN rsvps r ON r.screening_id = s.id AND r.fan_id = ?1 LEFT JOIN checkins c ON c.screening_id = s.id AND c.fan_id = ?1
      WHERE v.slug = ?2 AND (r.id IS NOT NULL OR c.id IS NOT NULL)`).all(fan.id, str(slug, 80));
    return { guest: !!fan.guest, max: maxCompanions(), invite_code: fan.invite_code,
      games: rows.map((x) => ({ match_id: x.match_id, status: x.status || null, checkin_at: x.checkin_at || null, companions: listOf(fan.id, x.screening_id).map(pubCompanion) })) };
  }
  // "Chegou": o titular marca os seus depois do próprio check-in presencial; o {lider}/anfitrião marca pela lista.
  function setPresent(k, present) {
    q('UPDATE companions SET present = ?, present_at = ? WHERE id = ?').run(present ? 1 : 0, present ? nowIso() : null, k.id);
    return pubCompanion(q('SELECT * FROM companions WHERE id = ?').get(k.id));
  }
  function fanMarkPresent(token, id, present) {
    const fan = fanOrFail(token);
    const k = q('SELECT * FROM companions WHERE id = ? AND fan_id = ? AND invited_fan_id IS NULL').get(Number(id), fan.id) || fail(404, 'acompanhante não encontrado');
    if (!q('SELECT 1 FROM checkins WHERE fan_id = ? AND screening_id = ?').get(fan.id, k.screening_id)) fail(409, 'faça o seu check-in presencial antes de marcar quem chegou');
    audit('fan', 'companion.present', k.id, { present: !!present });
    return setPresent(k, present);
  }
  function hostMarkPresent(venue, id, present) {
    const k = q('SELECT k.* FROM companions k JOIN screenings s ON s.id = k.screening_id WHERE k.id = ? AND s.venue_id = ? AND k.invited_fan_id IS NULL')
      .get(Number(id), venue.id) || fail(404, 'acompanhante não encontrado neste local');
    audit(venue.actor, 'companion.present', k.id, { present: !!present });
    return setPresent(k, present);
  }
  // Convite: quem entrou pelo link do titular e disse "Eu vou" (ou fez check-in) no mesmo jogo deixa de ser acompanhante e vira torcedor.
  // Com o id do acompanhante no link (acomp=), vale ele; sem, o primeiro com o mesmo nome.
  function claimCompanion(fan, matchId, companionId) {
    if (!fan.invited_by) return;
    const base = `SELECT k.id FROM companions k JOIN screenings s ON s.id = k.screening_id WHERE k.fan_id = ? AND s.match_id = ? AND k.invited_fan_id IS NULL`;
    const k = (companionId && q(`${base} AND k.id = ?`).get(fan.invited_by, matchId, Number(companionId)))
      || q(`${base} AND lower(k.name) = lower(?) ORDER BY k.id LIMIT 1`).get(fan.invited_by, matchId, fan.name);
    if (!k) return;
    q('UPDATE companions SET invited_fan_id = ? WHERE id = ?').run(fan.id, k.id);
    audit('fan', 'companion.invited', k.id, { fan: fan.id });
  }

  // ---------- pontos que ficaram para trás (guest que completou ou juntou contas) ----------
  function creditActivity(fanId) {
    const fan = q('SELECT * FROM fans WHERE id = ?').get(fanId);
    const matches = new Set();
    for (const r of q(`SELECT r.match_id, s.venue_id FROM rsvps r JOIN screenings s ON s.id = r.screening_id WHERE r.fan_id = ? AND r.status = 'vou'`).all(fanId)) {
      if (!q("SELECT 1 FROM points_ledger WHERE fan_id = ? AND reason = 'rsvp' AND ref = ? AND voided_at IS NULL").get(fanId, `rsvp:${r.match_id}`)) {
        addPoints({ fanId, reason: 'rsvp', ref: `rsvp:${r.match_id}`, matchId: r.match_id, venueId: r.venue_id });
      }
      matches.add(r.match_id);
    }
    let checkins = 0;
    for (const c of q('SELECT c.id, c.match_id, s.venue_id FROM checkins c JOIN screenings s ON s.id = c.screening_id WHERE c.fan_id = ?').all(fanId)) {
      if (!q("SELECT 1 FROM points_ledger WHERE fan_id = ? AND reason = 'checkin' AND ref = ?").get(fanId, `checkin:${c.id}`)) { creditCheckin(fan, c); checkins++; }
      matches.add(c.match_id);
    }
    for (const m of matches) game.syncFan(fanId, m);
    return { matches: matches.size, checkins };
  }

  // ---------- entrada rápida -> cadastro completo ----------
  function complete(token, b) {
    const fan = fanOrFail(token);
    if (!fan.guest) fail(409, 'seu cadastro já está completo');
    const phone = normalizePhone(b.whatsapp) || fail(400, 'WhatsApp inválido');
    const email = cleanEmail(b.email) || fail(400, 'e-mail é obrigatório');
    // Lote 6F-3: a tela pede a senha; a API aceita sem (clientes e testes antigos), mas se vier precisa ter 4+.
    const pass = b.password === undefined || b.password === null || b.password === '' ? null : passwordHash(b.password);
    if (b.consent_data !== true) fail(400, 'é preciso aceitar o uso dos dados');
    if (q('SELECT 1 FROM fans WHERE whatsapp = ? AND id != ?').get(phone, fan.id)) {
      fail(409, 'Este WhatsApp já tem cadastro. Entre na sua conta em "Já tenho cadastro" e junte o que você fez neste aparelho.');
    }
    const code = newAccessCode();
    return tx(() => {
      const t = nowIso();
      q(`UPDATE fans SET whatsapp = ?, email = ?, guest = 0, consent_version = 2, consent_data_at = ?, consent_whatsapp_at = ?, access_code_hash = ? WHERE id = ?`)
        .run(phone, email, t, b.consent_whatsapp === true ? t : null, codeHash(code), fan.id);
      if (pass) q('UPDATE fans SET password_hash = ? WHERE id = ?').run(pass, fan.id);
      const credited = creditActivity(fan.id);
      audit('fan', 'fan.complete', fan.id, { ...credited, password: !!pass });
      return { ok: true, access_code: code, credited, fan: fanOut(q('SELECT * FROM fans WHERE id = ?').get(fan.id)) };
    });
  }

  // ---------- código de acesso e outros aparelhos ----------
  function regenerateCode(token) {
    const fan = fanOrFail(token);
    if (fan.guest) fail(409, 'complete o cadastro para ter um código de acesso');
    const code = newAccessCode();
    q('UPDATE fans SET access_code_hash = ? WHERE id = ?').run(codeHash(code), fan.id);
    audit('fan', 'fan.access_code', fan.id);
    return { access_code: code };
  }
  function newDevice(fan, method) {
    const token = randomToken();
    q('INSERT INTO fan_devices (token_hash, fan_id) VALUES (?, ?)').run(hashToken(token), fan.id);
    audit('fan', 'fan.login', fan.id, { method });
    return { ok: true, fan_token: token, fan: fanOut(fan) };
  }
  function loginCode(b) {
    const phone = normalizePhone(b.whatsapp);
    const code = str(b.code, 20);
    if (!phone || !code) fail(400, 'Informe o WhatsApp e o código.');
    const fan = q('SELECT * FROM fans WHERE whatsapp = ? AND guest = 0').get(phone);
    if (!fan || !fan.access_code_hash || fan.access_code_hash !== codeHash(code)) {
      audit('public', 'fan.login_fail', fan ? fan.id : null, { method: 'codigo' });
      fail(401, LOGIN_FAIL);
    }
    return newDevice(fan, 'codigo');
  }
  // ---------- Lote 6F-3: senha ----------
  // Entrar com telefone + senha: erro único, sem dizer se o telefone existe. Limites ficam no servidor (por telefone e por IP).
  function loginPassword(b) {
    const phone = normalizePhone(b.whatsapp);
    const fan = phone ? q('SELECT * FROM fans WHERE whatsapp = ? AND guest = 0').get(phone) : null;
    const ok = passwordOk(b.password, fan && fan.password_hash ? fan.password_hash : DUMMY_HASH) && !!(fan && fan.password_hash);
    if (!ok) {
      audit('public', 'fan.login_fail', fan ? fan.id : null, { method: 'senha' });
      fail(401, PASS_FAIL);
    }
    return newDevice(fan, 'senha');
  }
  // Criar/trocar a senha. Quem está logado no aparelho troca direto; se mandar a senha atual, ela precisa conferir.
  function setPassword(token, b) {
    const fan = fanOrFail(token);
    if (fan.guest) fail(409, 'complete o cadastro para criar uma senha');
    if (b.current !== undefined && b.current !== null && b.current !== '' && fan.password_hash && !passwordOk(b.current, fan.password_hash)) {
      audit('fan', 'fan.password_fail', fan.id);
      fail(401, 'A senha atual não confere.');
    }
    q('UPDATE fans SET password_hash = ? WHERE id = ?').run(passwordHash(b.password), fan.id);
    audit('fan', fan.password_hash ? 'fan.password_change' : 'fan.password_create', fan.id);
    return { ok: true, has_password: true };
  }

  // Código de 6 dígitos por e-mail: só com remetente configurado (mailer.enabled). A resposta é a mesma com ou sem conta.
  async function emailStart(b) {
    if (!mailer || !mailer.enabled) fail(404, 'entrada por e-mail indisponível');
    const email = cleanEmail(b.email) || fail(400, 'Informe o e-mail.');
    const fan = q('SELECT * FROM fans WHERE email = ? AND guest = 0 ORDER BY id LIMIT 1').get(email);
    if (fan) {
      const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
      q("UPDATE fan_access SET used_at = ? WHERE fan_id = ? AND kind = 'email' AND used_at IS NULL").run(nowIso(), fan.id);
      q("INSERT INTO fan_access (fan_id, kind, secret_hash, expires_at) VALUES (?, 'email', ?, ?)").run(fan.id, hashToken(code), new Date(now() + 15 * 60e3).toISOString());
      audit('public', 'fan.email_code', fan.id);
      await mailer.send({ to: email, subject: 'Seu código de acesso', text: `Seu código para entrar: ${code}\nVale por 15 minutos. Se não foi você, ignore esta mensagem.` });
    }
    return { ok: true };
  }
  function emailFinish(b) {
    if (!mailer || !mailer.enabled) fail(404, 'entrada por e-mail indisponível');
    const email = cleanEmail(b.email) || fail(400, 'Informe o e-mail.');
    const fan = q('SELECT * FROM fans WHERE email = ? AND guest = 0 ORDER BY id LIMIT 1').get(email);
    const a = fan && q("SELECT * FROM fan_access WHERE fan_id = ? AND kind = 'email' AND used_at IS NULL AND expires_at > ? ORDER BY id DESC LIMIT 1").get(fan.id, nowIso());
    if (!a) fail(401, 'Código vencido ou inválido. Peça outro.');
    q('UPDATE fan_access SET attempts = attempts + 1 WHERE id = ?').run(a.id);
    if (a.attempts >= 5 || a.secret_hash !== hashToken(str(b.code, 10).replace(/\D/g, ''))) {
      audit('public', 'fan.login_fail', fan.id, { method: 'email' });
      fail(401, 'Código vencido ou inválido. Peça outro.');
    }
    q('UPDATE fan_access SET used_at = ? WHERE id = ?').run(nowIso(), a.id);
    return newDevice(fan, 'email');
  }
  // Admin: link de uso único (7 dias) para quem perdeu tudo e falou no Atendimento.
  function adminLink(fanId, actor) {
    const fan = q('SELECT id, guest FROM fans WHERE id = ?').get(Number(fanId)) || fail(404, 'torcedor não encontrado');
    const token = randomToken(24);
    q("UPDATE fan_access SET used_at = ? WHERE fan_id = ? AND kind = 'link' AND used_at IS NULL").run(nowIso(), fan.id);
    q("INSERT INTO fan_access (fan_id, kind, secret_hash, expires_at) VALUES (?, 'link', ?, ?)").run(fan.id, hashToken(token), new Date(now() + 7 * 86400e3).toISOString());
    audit(actor, 'fan.access_link', fan.id);
    return { token, expires_at: new Date(now() + 7 * 86400e3).toISOString() };
  }
  function useLink(b) {
    const a = q("SELECT * FROM fan_access WHERE kind = 'link' AND secret_hash = ? AND used_at IS NULL AND expires_at > ?").get(hashToken(str(b.token, 80)), nowIso());
    if (!a) { audit('public', 'fan.login_fail', null, { method: 'link' }); fail(401, 'Link de acesso vencido ou já usado. Fale com o atendimento.'); }
    q('UPDATE fan_access SET used_at = ? WHERE id = ?').run(nowIso(), a.id);
    // Lote 6F-3: quem entra pelo link do admin ("esqueci a senha") cria uma senha nova logo em seguida (/api/me/senha, sem a atual).
    const fan = q('SELECT * FROM fans WHERE id = ?').get(a.fan_id);
    return { ...newDevice(fan, 'link'), set_password: !fan.guest };
  }
  function adminList(search) {
    const s = str(search, 80);
    const like = `%${s.replace(/[%_]/g, '')}%`, digits = s.replace(/\D/g, '');
    return q(`SELECT f.id, f.name, f.nick, f.whatsapp, f.email, f.guest, f.city, f.uf, f.created_at,
        (SELECT COUNT(*) FROM checkins c WHERE c.fan_id = f.id) AS checkins, (SELECT COUNT(*) FROM fan_devices d WHERE d.fan_id = f.id) AS devices,
        f.password_hash IS NOT NULL AS has_password
      FROM fans f WHERE ?1 = '' OR f.name LIKE ?2 OR f.nick LIKE ?2 OR f.email LIKE ?2 OR (?3 != '' AND f.whatsapp LIKE '%' || ?3 || '%')
      ORDER BY f.id DESC LIMIT 50`).all(s, like, digits).map((f) => ({ ...f, guest: !!f.guest, has_password: !!f.has_password }));
  }
  // "Sair deste aparelho": apaga só o token deste aparelho (os outros continuam).
  function logout(token) {
    const fan = fanOrFail(token);
    const h = hashToken(token);
    if (!q('DELETE FROM fan_devices WHERE token_hash = ?').run(h).changes) q('UPDATE fans SET token_hash = ? WHERE id = ?').run(hashToken(randomToken()), fan.id);
    audit('fan', 'fan.logout', fan.id);
    return { ok: true };
  }
  // Juntar contas: o que o guest deste aparelho fez vai para a conta completa (sem duplicar jogo) e o guest é apagado.
  function merge(token, guestToken) {
    const fan = fanOrFail(token);
    const g = fanByToken(guestToken) || fail(404, 'nada para juntar neste aparelho');
    if (fan.guest) fail(409, 'entre na sua conta completa para juntar');
    if (!g.guest || g.id === fan.id) fail(409, 'só dá para juntar uma entrada rápida');
    return tx(() => {
      const moved = { rsvps: 0, checkins: 0, companions: 0 };
      for (const r of q('SELECT id, match_id FROM rsvps WHERE fan_id = ?').all(g.id)) {
        if (q('SELECT 1 FROM rsvps WHERE fan_id = ? AND match_id = ?').get(fan.id, r.match_id)) continue;
        q('UPDATE rsvps SET fan_id = ? WHERE id = ?').run(fan.id, r.id); moved.rsvps++;
      }
      for (const c of q('SELECT id, match_id FROM checkins WHERE fan_id = ?').all(g.id)) {
        if (q('SELECT 1 FROM checkins WHERE fan_id = ? AND match_id = ?').get(fan.id, c.match_id)) continue;
        q('UPDATE checkins SET fan_id = ? WHERE id = ?').run(fan.id, c.id); moved.checkins++;
      }
      moved.companions = q('UPDATE companions SET fan_id = ? WHERE fan_id = ?').run(fan.id, g.id).changes;
      q('UPDATE companions SET invited_fan_id = ? WHERE invited_fan_id = ?').run(fan.id, g.id);
      q('UPDATE prize_draws SET fan_id = ? WHERE fan_id = ?').run(fan.id, g.id); // Lote 6F-2: prêmio ganho na entrada rápida vai junto
      forum.onFanDelete(g.id);
      q('DELETE FROM fans WHERE id = ?').run(g.id);
      const credited = creditActivity(fan.id);
      audit('fan', 'fan.merge', fan.id, { guest: g.id, ...moved });
      return { ok: true, moved, credited };
    });
  }

  return { setCompanions, putCompanions, myVenue, fanMarkPresent, hostMarkPresent, claimCompanion, creditActivity, complete, regenerateCode,
    loginCode, loginPassword, setPassword, emailStart, emailFinish, adminLink, useLink, adminList, logout, merge, mailEnabled: () => !!(mailer && mailer.enabled) };
}

module.exports = { createContas, newAccessCode, codeHash, passwordHash, passwordOk };
