'use strict';
// Fila de ações SendFlow: só por clique do admin em local aprovado, uma ação por vez,
// intervalo mínimo configurável entre ações e releitura do recurso depois de criar.
const { fail } = require('./util');

function createSendflowQueue(store, adapter) {
  const q = (sql) => store.db.prepare(sql);
  const iso = () => new Date(store.now()).toISOString();
  const minIntervalS = () => Number(q("SELECT value FROM settings WHERE key = 'sendflow_min_interval_s'").get()?.value ?? 60);
  let running = false;

  function enqueue(venueId, actor) {
    const v = q('SELECT id, status FROM venues WHERE id = ?').get(Number(venueId)) || fail(404, 'local não encontrado');
    if (v.status !== 'aprovado') fail(409, 'só locais aprovados podem ganhar grupo');
    if (q("SELECT 1 FROM sendflow_jobs WHERE venue_id = ? AND status IN ('fila','executando')").get(v.id)) fail(409, 'já existe uma ação na fila para este local');
    const { lastInsertRowid: id } = q("INSERT INTO sendflow_jobs (venue_id, action, created_at) VALUES (?, 'create_group', ?)").run(v.id, iso());
    store.audit(actor, 'sendflow.enqueue', v.id, { job: Number(id), mode: adapter.mode });
    return q('SELECT * FROM sendflow_jobs WHERE id = ?').get(id);
  }

  // Executa no máximo uma ação. Devolve o que fez (para testes e para o agendador).
  async function tick() {
    if (running) return { ran: false, reason: 'executando' };
    const last = q("SELECT finished_at FROM sendflow_jobs WHERE finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1").get();
    const wait = last ? Date.parse(last.finished_at) + minIntervalS() * 1000 - store.now() : 0;
    if (wait > 0) return { ran: false, reason: 'intervalo', wait_ms: wait };
    const job = q("SELECT * FROM sendflow_jobs WHERE status = 'fila' ORDER BY id LIMIT 1").get();
    if (!job) return { ran: false, reason: 'vazia' };
    running = true;
    q("UPDATE sendflow_jobs SET status = 'executando', started_at = ? WHERE id = ?").run(iso(), job.id);
    try {
      const venue = q("SELECT * FROM venues WHERE id = ? AND status = 'aprovado'").get(job.venue_id);
      if (!venue) throw new Error('local não está mais aprovado');
      const created = await adapter.createGroupForVenue(venue);
      const remote = await adapter.getGroup(created.id); // releitura: grava o que o provedor confirma, não o eco da criação
      if (!remote) throw new Error('grupo criado não foi encontrado na releitura');
      const simulated = adapter.mode !== 'live';
      const slug = store.groups.upsertSendflowGroup(venue, remote, { simulated });
      q("UPDATE sendflow_jobs SET status = 'ok', result = ?, finished_at = ? WHERE id = ?").run(JSON.stringify({ group: slug, sendflow_id: remote.id, simulated }), iso(), job.id);
      store.audit('sendflow', 'sendflow.group_created', venue.id, { job: job.id, group: slug, simulated });
      return { ran: true, job: job.id, status: 'ok' };
    } catch (e) {
      q("UPDATE sendflow_jobs SET status = 'erro', error = ?, finished_at = ? WHERE id = ?").run(String(e.message).slice(0, 300), iso(), job.id);
      store.audit('sendflow', 'sendflow.error', job.venue_id, { job: job.id, error: String(e.message).slice(0, 300) });
      return { ran: true, job: job.id, status: 'erro', error: e.message };
    } finally { running = false; }
  }

  const list = () => q(`SELECT j.*, v.name AS venue FROM sendflow_jobs j LEFT JOIN venues v ON v.id = j.venue_id ORDER BY j.id DESC LIMIT 50`).all();
  function setMinInterval(seconds, actor) {
    const n = Number(seconds);
    if (!Number.isInteger(n) || n < 1 || n > 86400) fail(400, 'intervalo inválido (1 a 86400 s)');
    q("UPDATE settings SET value = ? WHERE key = 'sendflow_min_interval_s'").run(String(n));
    store.audit(actor, 'sendflow.interval', null, { seconds: n });
  }

  return { enqueue, tick, list, minIntervalS, setMinInterval, mode: adapter.mode };
}

module.exports = { createSendflowQueue };
