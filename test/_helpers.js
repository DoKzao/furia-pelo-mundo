'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');

const ADMIN_PASSWORD = 'senha-de-teste';

async function start(opts = {}) {
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapa-up-'));
  // autoConfirmScreenings: os testes escritos antes da regra "local fica offline até confirmar o jogo" supõem que todo local aprovado
  // abre todos os jogos. A regra de verdade (padrão em produção) é testada em test/offline.test.js com `autoConfirmScreenings: false`.
  const app = createApp({ dbPath: ':memory:', adminPassword: ADMIN_PASSWORD, uploadDir, sendflowAutorun: false, autoConfirmScreenings: true, seed: true, ...opts });
  await new Promise((ok) => app.server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  async function req(p, { method = 'GET', body, headers = {}, cookie } = {}) {
    const h = { ...headers };
    if (body !== undefined) h['content-type'] = 'application/json';
    if (cookie) h.cookie = cookie;
    const res = await fetch(base + p, { method, headers: h, redirect: 'manual', body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, headers: res.headers, text, json };
  }

  async function login() {
    const r = await req('/api/admin/login', { method: 'POST', body: { password: ADMIN_PASSWORD } });
    if (r.status !== 200) throw new Error('login falhou ' + r.status);
    return r.headers.get('set-cookie').split(';')[0];
  }

  return { app, base, req, login, close: async () => { await app.close(); fs.rmSync(uploadDir, { recursive: true, force: true }); } };
}

const venueBody = (over = {}) => ({
  name: 'Bar do Teste', type: 'bar', address: 'Rua dos Testes, 123', city: 'Campinas', uf: 'SP', country: 'BR',
  lat: -22.9, lng: -47.06, capacity: 50, not_residence: true,
  host: { name: 'Carlos Outrosobrenome', whatsapp: '(21) 97766-5544', consent_data: true }, ...over,
});

const fanBody = (over = {}) => ({ name: 'Mariana Sobrenomeunico', whatsapp: '(11) 98877-6655', city: 'São Paulo', uf: 'SP', email: 'mariana@teste.com.br', consent_data: true, ...over });

module.exports = { start, venueBody, fanBody, ADMIN_PASSWORD };
