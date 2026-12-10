'use strict';
// Seed da Fase 1: jogos do PGL Major Singapore 2026 e 5 locais fictícios marcados como exemplo.

const CHAMP = 'PGL Major Singapore 2026';
const MATCHES = [
  { stage: 'Quartas de final', opponent: 'Team Spirit', best_of: 'MD3', start_utc: '2026-12-11T12:00:00Z', tentative: false },
  { stage: 'Semifinal', opponent: 'a definir', best_of: 'MD3', start_utc: '2026-12-12T12:00:00Z', tentative: true },
  { stage: 'Final', opponent: 'a definir', best_of: 'MD5', start_utc: '2026-12-13T12:00:00Z', tentative: true },
];

const DEMO_VENUES = [
  { name: '[EXEMPLO] Bar da Arquibancada', nickname: 'Pantera Paulista', type: 'bar', address: 'Rua Exemplo, 100 - Pinheiros', city: 'São Paulo', uf: 'SP', lat: -23.5617, lng: -46.6913, capacity: 120 },
  { name: '[EXEMPLO] Quiosque do Rio', nickname: null, type: 'restaurante', address: 'Av. Exemplo, 200 - Botafogo', city: 'Rio de Janeiro', uf: 'RJ', lat: -22.9519, lng: -43.1822, capacity: 80 },
  { name: '[EXEMPLO] Arena BH', nickname: 'Furiosos de Minas', type: 'espaco_evento', address: 'Rua Exemplo, 300 - Savassi', city: 'Belo Horizonte', uf: 'MG', lat: -19.9386, lng: -43.9346, capacity: 300 },
  { name: '[EXEMPLO] Pub do Sul', nickname: null, type: 'bar', address: 'Rua Exemplo, 400 - Cidade Baixa', city: 'Porto Alegre', uf: 'RS', lat: -30.0425, lng: -51.2219, capacity: 90 },
  { name: '[EXEMPLO] Casa de Eventos Recife', nickname: 'Bonde do Recife', type: 'espaco_evento', address: 'Rua Exemplo, 500 - Boa Viagem', city: 'Recife', uf: 'PE', lat: -8.1192, lng: -34.9030, capacity: 200 },
];

const DEMO_GROUPS = [
  { name: '[EXEMPLO] Furiosos do Brasil', type: 'torcida', modality_id: 'cs2', language: 'pt', members_range: '1000_mais',
    invite_url: 'https://chat.whatsapp.com/EXEMPLO0000000000000001', description: 'Grupo fictício de exemplo: torcida nacional.', badge: 'oficial' },
  { name: '[EXEMPLO] Major Singapore — jogo a jogo', type: 'jogo', modality_id: 'cs2', language: 'pt', members_range: '500_1000',
    invite_url: 'https://chat.whatsapp.com/EXEMPLO0000000000000002', description: 'Grupo fictício de exemplo para acompanhar o Major.' },
  { name: '[EXEMPLO] FURIA Fans International', type: 'idioma', modality_id: 'cs2', language: 'en', members_range: '200_500',
    invite_url: 'https://whatsapp.com/channel/EXEMPLO0000000000000003', description: 'Fictional example group for English speakers.' },
  { name: '[EXEMPLO] Grupo da Pantera Paulista', type: 'toca', modality_id: 'cs2', language: 'pt', uf: 'SP', city: 'São Paulo', members_range: '50_200',
    invite_url: 'https://chat.whatsapp.com/EXEMPLO0000000000000004', description: 'Grupo fictício do local de exemplo em São Paulo.', venue: 'São Paulo', badge: 'oficial' },
];

// Grupos de exemplo entram uma vez por banco (marcado em settings), para o botão de apagar exemplos valer de verdade.
function seedGroups(store) {
  const db = store.db;
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'seed_groups_done'").get()) return false;
  for (const { venue, ...g } of DEMO_GROUPS) {
    const v = venue ? db.prepare("SELECT id FROM venues WHERE is_demo = 1 AND city = ? ORDER BY id LIMIT 1").get(venue) : null;
    store.groups.insert({ badge: 'comunidade', ...g, status: 'aprovado', is_demo: 1, source: 'seed', venue_id: v?.id ?? null });
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('seed_groups_done', '1')").run();
  return true;
}

// Lote 4B: temporada aberta de e-sports cobrindo os jogos do Major (uma vez por banco). Futebol começa sem temporada.
const SEASON = { name: 'Major Singapore 2026', front: 'esports', start_date: '2026-12-01', end_date: '2026-12-20' };
function seedSeasons(store) {
  const db = store.db;
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'seed_seasons_done'").get()) return false;
  if (!store.game.openSeason('esports')) store.game.createSeason(SEASON, 'seed');
  db.prepare("INSERT INTO settings (key, value) VALUES ('seed_seasons_done', '1')").run();
  return true;
}

function seed(store, { force = false } = {}) {
  const hasMatches = store.db.prepare('SELECT COUNT(*) AS n FROM matches').get().n > 0;
  if (hasMatches && !force) { seedGroups(store); seedSeasons(store); return false; }
  for (const m of MATCHES) store.createMatch({ modality_id: 'cs2', championship: CHAMP, status: 'agendado', ...m }, 'seed');
  for (const v of DEMO_VENUES) {
    store.createVenue({ ...v, country: 'BR', not_residence: true, notes: 'Local fictício de exemplo.',
      host: { name: 'Exemplo', whatsapp: '+5511900000000', consent_data: true } }, { isDemo: true, status: 'aprovado', actor: 'seed' });
  }
  store.torcidas.migrateNicknames(); // Lote 6A: os apelidos dos exemplos viram torcidas de exemplo com sede no local
  seedGroups(store);
  seedSeasons(store);
  return true;
}

module.exports = { seed, MATCHES, DEMO_VENUES, DEMO_GROUPS, SEASON };

if (require.main === module) {
  const { createStore } = require('./store');
  const store = createStore(process.env.DB_PATH || require('node:path').join(__dirname, '..', 'data', 'mapa.sqlite'));
  console.log(seed(store, { force: process.argv.includes('--force') }) ? 'seed aplicado' : 'banco já tem jogos; use --force');
  store.close();
}
