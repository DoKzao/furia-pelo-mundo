'use strict';
// Lote 6E-2: atendimento (/ajuda). Dúvida para a organização: grava em support_messages e só o admin vê (aba Atendimento).
// "Não é sobre o site" não grava: a página manda para o WhatsApp configurado em config/textos.json. Parceria usa /api/apoios.
const fs = require('node:fs');
const path = require('node:path');
const { fail, normalizePhone, cleanEmail, hashToken, str } = require('./util');

const TEXTOS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'textos.json'), 'utf8'));
const TOPICS = (TEXTOS.atendimento_assuntos || []).filter((a) => !a.externo && !a.apoio);
const STATUS = ['nova', 'andamento', 'respondida', 'arquivada'];
const LIMITS = { ipDay: 5, deviceHour: 3, message: 1000 };

function createAtendimento({ db, audit, now, fanByToken }) {
  const q = (sql) => db.prepare(sql);
  const iso = (t = now()) => new Date(t).toISOString();

  // b = { topic, name, whatsapp, email, use_fan_contact, message, page, context, consent, device }; fanToken = X-Fan-Token (opcional).
  function submit(b, ipHash, fanToken) {
    const topic = TOPICS.find((x) => x.id === String(b.topic || '')) || fail(400, 'assunto inválido');
    const fan = fanToken ? fanByToken(fanToken) : null;
    const name = str(b.name, 80) || (fan ? fan.name : '');
    if (name.length < 2) fail(400, 'nome é obrigatório');
    let whatsapp = str(b.whatsapp, 40) ? normalizePhone(b.whatsapp) || fail(400, 'WhatsApp inválido') : null;
    let email = str(b.email) ? cleanEmail(b.email) : null;
    // Quem tem cadastro neste aparelho pode responder pelo contato do cadastro (o telefone não volta para a tela).
    if (!whatsapp && !email && fan && b.use_fan_contact === true) { whatsapp = fan.whatsapp || null; email = fan.email || null; }
    if (!whatsapp && !email) fail(400, 'deixe um WhatsApp ou um e-mail para a resposta');
    const raw = String(b.message ?? '').trim();
    if (raw.length < 2) fail(400, 'escreva a mensagem');
    if (raw.length > LIMITS.message) fail(400, `mensagem com no máximo ${LIMITS.message} caracteres`);
    if (b.consent !== true) fail(400, 'é preciso autorizar o uso dos dados para responder');
    const page = /^\/[^\s]*$/.test(str(b.page, 200)) ? str(b.page, 200) : null;
    const context = str(b.context, 160) || null;
    const device = fan ? `fan:${fan.id}` : str(b.device, 64);
    const deviceHash = device ? hashToken(`atendimento|${device}`) : null;
    if (q('SELECT COUNT(*) AS n FROM support_messages WHERE ip_hash = ? AND created_at > ?').get(ipHash, iso(now() - 86400e3)).n >= LIMITS.ipDay) {
      fail(429, 'muitas mensagens deste endereço hoje; tente amanhã');
    }
    if (deviceHash && q('SELECT COUNT(*) AS n FROM support_messages WHERE device_hash = ? AND created_at > ?').get(deviceHash, iso(now() - 3600e3)).n >= LIMITS.deviceHour) {
      fail(429, 'muitas mensagens deste aparelho; tente daqui a uma hora');
    }
    const t = iso();
    const id = Number(q(`INSERT INTO support_messages (topic, name, whatsapp, email, message, page, context, fan_id, status, consent_at, ip_hash, device_hash, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'nova', ?, ?, ?, ?, ?)`).run(topic.id, name, whatsapp, email, raw, page, context, fan?.id ?? null, t, ipHash, deviceHash, t, t).lastInsertRowid);
    audit('public', 'atendimento.submit', id, { topic: topic.id }); // sem contato nem texto
    return { ok: true };
  }

  const decorate = (r) => ({ id: r.id, topic: r.topic, topic_name: (TEXTOS.atendimento_assuntos.find((a) => a.id === r.topic) || {}).nome || r.topic,
    name: r.name, whatsapp: r.whatsapp, email: r.email, message: r.message, page: r.page, context: r.context, status: r.status,
    note: r.note, assignee: r.assignee, created_at: r.created_at, updated_at: r.updated_at, archived_at: r.archived_at });
  function adminList({ status, topic } = {}) {
    if (status && !STATUS.includes(status)) fail(400, 'status inválido');
    if (topic && !TOPICS.some((x) => x.id === topic)) fail(400, 'assunto inválido');
    return q('SELECT * FROM support_messages WHERE (?1 IS NULL OR status = ?1) AND (?2 IS NULL OR topic = ?2) ORDER BY id DESC')
      .all(status || null, topic || null).map(decorate);
  }
  function adminUpdate(id, b, actor) {
    const cur = q('SELECT * FROM support_messages WHERE id = ?').get(Number(id)) || fail(404, 'mensagem não encontrada');
    const status = b.status === undefined ? cur.status : (STATUS.includes(b.status) ? b.status : fail(400, 'status inválido'));
    const note = b.note === undefined ? cur.note : str(b.note, 2000) || null;
    const assignee = b.assignee === undefined ? cur.assignee : str(b.assignee, 80) || null;
    const archivedAt = status === 'arquivada' ? cur.archived_at || iso() : null;
    q('UPDATE support_messages SET status = ?, note = ?, assignee = ?, archived_at = ?, updated_at = ? WHERE id = ?').run(status, note, assignee, archivedAt, iso(), cur.id);
    audit(actor, 'atendimento.update', cur.id, { status, from: cur.status, note_changed: note !== cur.note, assignee });
    return decorate(q('SELECT * FROM support_messages WHERE id = ?').get(cur.id));
  }
  const newLabels = () => q("SELECT topic || ' · ' || name AS label FROM support_messages WHERE status = 'nova'").all();

  return { submit, adminList, adminUpdate, newLabels, TOPICS, STATUS, LIMITS };
}

module.exports = { createAtendimento };
