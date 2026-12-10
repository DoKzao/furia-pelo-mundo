'use strict';
// Adaptador SendFlow. `mock` é o padrão e o único modo usado em testes.
// `live` só monta a requisição (POST /release-groups, GET /release-groups/{id}) e para: nesta fase nada vai para a rede.
// Referência: https://sendapi.sendflow.pro/swagger.json (Release Groups; base https://sendapi.sendflow.pro; Bearer <API_KEY>).
const crypto = require('node:crypto');

const BASE_URL = 'https://sendapi.sendflow.pro';

class SendflowError extends Error {
  constructor(message, extra = {}) { super(message); this.name = 'SendflowError'; Object.assign(this, extra); }
}

function createSendflow({ mode = process.env.SENDFLOW_MODE || 'mock', apiKey = process.env.SENDFLOW_API_KEY, releaseId = process.env.SENDFLOW_RELEASE_ID } = {}) {
  if (!['mock', 'live'].includes(mode)) throw new SendflowError(`SENDFLOW_MODE inválido: "${mode}" (use mock ou live)`);

  if (mode === 'mock') {
    const groups = new Map();
    return {
      mode,
      async createGroupForVenue(venue) {
        const id = 'mock-' + crypto.randomBytes(6).toString('hex');
        const g = { id, name: venue.nickname || venue.name, invite_url: `https://chat.whatsapp.com/MOCK${crypto.randomBytes(9).toString('base64url')}`, created_at: new Date().toISOString() };
        groups.set(id, g);
        return { ...g };
      },
      async getGroup(id) { const g = groups.get(String(id)); return g ? { ...g } : null; },
    };
  }

  // live: requisições montadas, nunca enviadas nesta fase.
  const requireKey = () => {
    if (!apiKey) throw new SendflowError('SENDFLOW_MODE=live exige SENDFLOW_API_KEY no ambiente (e SENDFLOW_RELEASE_ID para criar grupos)', { code: 'SENDFLOW_NO_KEY' });
  };
  const headers = () => ({ Authorization: 'Bearer [redacted]', 'Content-Type': 'application/json' });
  const buildCreateRequest = (venue) => {
    requireKey();
    if (!releaseId) throw new SendflowError('SENDFLOW_RELEASE_ID não definido', { code: 'SENDFLOW_NO_RELEASE' });
    return { method: 'POST', url: `${BASE_URL}/release-groups`, headers: headers(), body: { releaseId, name: String(venue.nickname || venue.name).slice(0, 100) } };
  };
  const buildGetRequest = (id) => { requireKey(); return { method: 'GET', url: `${BASE_URL}/release-groups/${encodeURIComponent(id)}`, headers: headers() }; };
  const notEnabled = (request) => new SendflowError('modo live ainda não envia requisições (Fase 3): requisição montada e não enviada', { code: 'SENDFLOW_LIVE_DISABLED', request });

  return {
    mode, buildCreateRequest, buildGetRequest,
    async createGroupForVenue(venue) { throw notEnabled(buildCreateRequest(venue)); },
    async getGroup(id) { throw notEnabled(buildGetRequest(id)); },
  };
}

module.exports = { createSendflow, SendflowError, BASE_URL };
