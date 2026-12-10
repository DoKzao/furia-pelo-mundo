'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS modalities (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  front TEXT NOT NULL DEFAULT 'esports' CHECK (front IN ('esports','futebol')),
  sort_order INTEGER NOT NULL DEFAULT 100,
  active INTEGER NOT NULL DEFAULT 1,
  short_name TEXT
);
CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY,
  modality_id TEXT NOT NULL REFERENCES modalities(id),
  championship TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT '',
  opponent TEXT NOT NULL DEFAULT 'a definir',
  best_of TEXT NOT NULL DEFAULT '',
  start_utc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'agendado' CHECK (status IN ('agendado','ao_vivo','encerrado','cancelado')),
  tentative INTEGER NOT NULL DEFAULT 0,
  result TEXT,
  score_furia INTEGER,
  score_opp INTEGER,
  stream_url TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS venues (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  nickname TEXT,
  type TEXT NOT NULL CHECK (type IN ('bar','restaurante','espaco_evento','sede','outro')),
  address TEXT NOT NULL,
  city TEXT NOT NULL,
  uf TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT 'BR',
  ibge INTEGER,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  capacity INTEGER,
  photo TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','aprovado','recusado','pausado')),
  badge TEXT NOT NULL DEFAULT 'nenhum' CHECK (badge IN ('nenhum','verificado','oficial')),
  group_url TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  not_residence_at TEXT NOT NULL,
  fronts TEXT NOT NULL DEFAULT 'esports',
  founder INTEGER NOT NULL DEFAULT 0,
  always_open INTEGER NOT NULL DEFAULT 0,
  partner_offer TEXT,
  partner_offer_until TEXT,
  partner_site TEXT,
  partner_status TEXT CHECK (partner_status IS NULL OR partner_status IN ('pendente','aprovado','recusado')),
  partner_open INTEGER NOT NULL DEFAULT 0,
  sponsor_name TEXT,
  partner_decl TEXT,
  partner_decl_status TEXT CHECK (partner_decl_status IS NULL OR partner_decl_status IN ('pendente','aprovado','recusado')),
  partner_decl_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS venues_status ON venues(status);
CREATE TABLE IF NOT EXISTS hosts (
  id INTEGER PRIMARY KEY,
  venue_id INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  whatsapp TEXT NOT NULL,
  email TEXT,
  token_hash TEXT UNIQUE,
  consent_data_at TEXT NOT NULL,
  contact_public INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS screenings (
  id INTEGER PRIMARY KEY,
  venue_id INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  host_confirmed INTEGER NOT NULL DEFAULT 0,
  opens_at TEXT,
  capacity INTEGER,
  group_url TEXT,
  signal_type TEXT CHECK (signal_type IS NULL OR signal_type IN ('vmix_call','srt','rtmp')),
  signal_url TEXT,
  signal_password TEXT,
  signal_tech TEXT,
  signal_test TEXT NOT NULL DEFAULT 'nao_testado' CHECK (signal_test IN ('nao_testado','ok','problema')),
  signal_notes TEXT,
  stream_url TEXT,
  UNIQUE (venue_id, match_id)
);
CREATE TABLE IF NOT EXISTS fans (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  whatsapp TEXT UNIQUE,
  city TEXT,
  uf TEXT,
  ibge INTEGER,
  city_assumed INTEGER NOT NULL DEFAULT 0,
  invite_code TEXT NOT NULL UNIQUE,
  invited_by INTEGER REFERENCES fans(id) ON DELETE SET NULL,
  token_hash TEXT NOT NULL UNIQUE,
  consent_data_at TEXT NOT NULL,
  consent_whatsapp_at TEXT,
  consent_map_at TEXT,
  age_decl TEXT CHECK (age_decl IS NULL OR age_decl IN ('maior','menor_acompanhado')),
  age_decl_at TEXT,
  show_in_rankings INTEGER NOT NULL DEFAULT 1,
  founder INTEGER NOT NULL DEFAULT 0,
  official_changes INTEGER NOT NULL DEFAULT 0,
  last_official_id INTEGER,
  country TEXT,
  games TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  email TEXT,
  nick TEXT,
  consent_version INTEGER NOT NULL DEFAULT 1,
  guest INTEGER NOT NULL DEFAULT 0,
  access_code_hash TEXT,
  password_hash TEXT
);
CREATE TABLE IF NOT EXISTS rsvps (
  id INTEGER PRIMARY KEY,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  screening_id INTEGER NOT NULL REFERENCES screenings(id) ON DELETE CASCADE,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('vou','talvez','desisti')),
  age_decl TEXT CHECK (age_decl IS NULL OR age_decl IN ('maior','menor_acompanhado')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  consent_version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (fan_id, match_id)
);
CREATE INDEX IF NOT EXISTS rsvps_screening ON rsvps(screening_id, status);
CREATE TABLE IF NOT EXISTS checkins (
  id INTEGER PRIMARY KEY,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  screening_id INTEGER NOT NULL REFERENCES screenings(id) ON DELETE CASCADE,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'qr',
  UNIQUE (fan_id, match_id)
);
CREATE TABLE IF NOT EXISTS fan_pins (
  fan_id INTEGER PRIMARY KEY REFERENCES fans(id) ON DELETE CASCADE,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  visible INTEGER NOT NULL DEFAULT 0 CHECK (visible IN (0,1))
);
CREATE TABLE IF NOT EXISTS points_config (
  reason TEXT PRIMARY KEY, value INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS points_ledger (
  id INTEGER PRIMARY KEY,
  fan_id INTEGER REFERENCES fans(id) ON DELETE CASCADE,
  host_id INTEGER REFERENCES hosts(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  ref TEXT,
  value INTEGER NOT NULL,
  match_id INTEGER REFERENCES matches(id) ON DELETE SET NULL,
  venue_id INTEGER REFERENCES venues(id) ON DELETE SET NULL,
  voided_at TEXT,
  cash_round_id INTEGER REFERENCES cash_rounds(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS ledger_fan ON points_ledger(fan_id);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY, value TEXT NOT NULL
);
INSERT OR IGNORE INTO settings (key, value) VALUES ('ranking_min_checkins', '5');
CREATE TABLE IF NOT EXISTS host_links (
  id INTEGER PRIMARY KEY,
  venue_id INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('jogo','regiao','idioma','torcida','evento','toca','comunidade')),
  modality_id TEXT REFERENCES modalities(id),
  country TEXT NOT NULL DEFAULT 'BR',
  uf TEXT,
  city TEXT,
  language TEXT NOT NULL DEFAULT 'pt',
  invite_url TEXT NOT NULL UNIQUE,
  members_range TEXT CHECK (members_range IS NULL OR members_range IN ('ate_50','50_200','200_500','500_1000','1000_mais')),
  description TEXT,
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','aprovado','recusado','pausado')),
  badge TEXT NOT NULL DEFAULT 'comunidade' CHECK (badge IN ('oficial','comunidade')),
  venue_id INTEGER REFERENCES venues(id) ON DELETE SET NULL,
  is_demo INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'indicacao' CHECK (source IN ('indicacao','manual','sendflow','import','seed')),
  sendflow_id TEXT,
  submitter_name TEXT,
  submitter_whatsapp TEXT,
  submitter_consent_at TEXT,
  admin_declared_at TEXT,
  rules_accepted_at TEXT,
  capacity INTEGER,
  members_count INTEGER,
  full INTEGER NOT NULL DEFAULT 0,
  reviewed_at TEXT,
  members_counted_at TEXT,
  series TEXT,
  series_order INTEGER,
  tags TEXT,
  collective_id INTEGER REFERENCES collectives(id) ON DELETE SET NULL,
  match_id INTEGER REFERENCES matches(id) ON DELETE SET NULL,
  sf_missing_at TEXT,
  sf_suspended INTEGER NOT NULL DEFAULT 0,
  sf_synced_at TEXT,
  name_custom INTEGER NOT NULL DEFAULT 0,
  sf_name TEXT,
  listed INTEGER NOT NULL DEFAULT 1,
  sub_groups TEXT,
  show_sub_groups INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  submitter_email TEXT,
  front TEXT NOT NULL DEFAULT 'esports' CHECK (front IN ('esports','futebol','ambas'))
);
CREATE INDEX IF NOT EXISTS groups_status ON groups(status);
CREATE INDEX IF NOT EXISTS groups_series ON groups(series);
CREATE INDEX IF NOT EXISTS groups_sendflow ON groups(sendflow_id);
CREATE TABLE IF NOT EXISTS sendflow_jobs (
  id INTEGER PRIMARY KEY,
  venue_id INTEGER REFERENCES venues(id) ON DELETE SET NULL,
  action TEXT NOT NULL DEFAULT 'create_group',
  status TEXT NOT NULL DEFAULT 'fila' CHECK (status IN ('fila','executando','ok','erro')),
  result TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  started_at TEXT,
  finished_at TEXT
);
INSERT OR IGNORE INTO settings (key, value) VALUES ('sendflow_min_interval_s', '60');
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  details TEXT
);
-- Lote 6D: fotos e vídeo da página de entrada (enviados pelo admin, com autorização de uso de imagem) e janela do "Online".
CREATE TABLE IF NOT EXISTS landing_media (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('foto','video')),
  file TEXT NOT NULL,
  poster TEXT,
  caption TEXT,
  credit TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  authorized_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  front TEXT NOT NULL DEFAULT 'esports' CHECK (front IN ('esports','futebol'))
);
INSERT OR IGNORE INTO settings (key, value) VALUES ('online_dias', '14');
INSERT OR IGNORE INTO modalities (id, name, front) VALUES ('cs2','CS2','esports'), ('futebol','Futebol','futebol');
UPDATE modalities SET front = 'futebol' WHERE id = 'futebol';
-- Lote 6C: os outros jogos da FURIA (us.furia.gg/teams, 09/12/2026), ativos na frente esports. Sem jogos (matches) para eles.
INSERT OR IGNORE INTO modalities (id, name, front) VALUES ('valorant','VALORANT','esports'), ('lol','League of Legends','esports'),
  ('r6','Rainbow Six','esports'), ('rocket-league','Rocket League','esports'), ('pubg','PUBG','esports'), ('pubg-mobile','PUBG MOBILE','esports'),
  ('fortnite','Fortnite','esports'), ('crossfire','CrossFire','esports'), ('kings-league','Kings League','esports');
UPDATE modalities SET sort_order = CASE id WHEN 'cs2' THEN 1 WHEN 'valorant' THEN 2 WHEN 'lol' THEN 3 WHEN 'r6' THEN 4 WHEN 'rocket-league' THEN 5
  WHEN 'pubg' THEN 6 WHEN 'pubg-mobile' THEN 7 WHEN 'fortnite' THEN 8 WHEN 'crossfire' THEN 9 WHEN 'kings-league' THEN 10 WHEN 'futebol' THEN 20 END
  WHERE id IN ('cs2','valorant','lol','r6','rocket-league','pubg','pubg-mobile','fortnite','crossfire','kings-league','futebol');
CREATE TABLE IF NOT EXISTS city_votes (
  id INTEGER PRIMARY KEY,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  ibge INTEGER NOT NULL,
  city TEXT NOT NULL,
  uf TEXT NOT NULL,
  front TEXT NOT NULL CHECK (front IN ('esports','futebol')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (fan_id, ibge, front)
);
CREATE TABLE IF NOT EXISTS group_reports (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  reason TEXT,
  ip_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS group_reports_group ON group_reports(group_id, reviewed_at);
INSERT OR IGNORE INTO settings (key, value) VALUES ('founder_fans', '500'), ('founder_venues', '50'), ('group_report_threshold', '5');
INSERT OR IGNORE INTO points_config (reason, value) VALUES ('rsvp',1), ('checkin',5), ('invite_checkin',3), ('host_screening',10);
-- Lote 4B: temporadas, missões, palpites, sorteios, conversão em FURIA Cash, cards.
CREATE TABLE IF NOT EXISTS seasons (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  front TEXT NOT NULL CHECK (front IN ('esports','futebol')),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','encerrada')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  closed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS seasons_one_open ON seasons(front) WHERE status = 'aberta';
CREATE TABLE IF NOT EXISTS season_awards (
  id INTEGER PRIMARY KEY,
  season_id INTEGER NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('venue','city_total','city_prop','state','inviter')),
  place INTEGER NOT NULL CHECK (place IN (1,2,3)),
  venue_id INTEGER REFERENCES venues(id) ON DELETE SET NULL,
  fan_id INTEGER REFERENCES fans(id) ON DELETE SET NULL,
  label TEXT,
  city TEXT,
  uf TEXT,
  score REAL,
  UNIQUE (season_id, category, place)
);
CREATE TABLE IF NOT EXISTS missions (
  id INTEGER PRIMARY KEY,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('rsvp','checkin','invite','predict','predict_hit')),
  goal INTEGER NOT NULL DEFAULT 1,
  points INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS predictions (
  id INTEGER PRIMARY KEY,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  furia INTEGER NOT NULL,
  opp INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (fan_id, match_id)
);
CREATE TABLE IF NOT EXISTS raffles (
  id INTEGER PRIMARY KEY,
  match_id INTEGER REFERENCES matches(id) ON DELETE SET NULL,
  venue_id INTEGER REFERENCES venues(id) ON DELETE SET NULL,
  winners_count INTEGER NOT NULL,
  exclude_previous INTEGER NOT NULL DEFAULT 0,
  participants INTEGER NOT NULL,
  published INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS raffle_winners (
  raffle_id INTEGER NOT NULL REFERENCES raffles(id) ON DELETE CASCADE,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  place INTEGER NOT NULL,
  PRIMARY KEY (raffle_id, fan_id)
);
CREATE TABLE IF NOT EXISTS cash_rounds (
  id INTEGER PRIMARY KEY,
  front TEXT NOT NULL CHECK (front IN ('esports','futebol')),
  season_id INTEGER REFERENCES seasons(id) ON DELETE SET NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  rate INTEGER NOT NULL,
  min_points INTEGER NOT NULL DEFAULT 0,
  cap INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'aprovada' CHECK (status IN ('aprovada','lancada')),
  total_points INTEGER NOT NULL DEFAULT 0,
  total_value INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  launched_at TEXT
);
CREATE TABLE IF NOT EXISTS cash_round_items (
  round_id INTEGER NOT NULL REFERENCES cash_rounds(id) ON DELETE CASCADE,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  points INTEGER NOT NULL,
  value INTEGER NOT NULL,
  PRIMARY KEY (round_id, fan_id)
);
CREATE TABLE IF NOT EXISTS card_grants (
  id INTEGER PRIMARY KEY,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  venue_id INTEGER REFERENCES venues(id) ON DELETE SET NULL,
  checkin_id INTEGER UNIQUE REFERENCES checkins(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','entregue')),
  delivered_at TEXT
);
INSERT OR IGNORE INTO points_config (reason, value) VALUES ('prediction_winner',1), ('prediction_exact',3);
INSERT OR IGNORE INTO settings (key, value) VALUES ('level_bronze', '10'), ('level_silver', '50'), ('level_gold', '150');
-- Lote 4C: mural de fotos, checklist do capitão, avaliações, caravanas, checklist do selo oficial de grupo.
CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY,
  venue_id INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  file TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','aprovada','recusada')),
  consent_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  moderated_at TEXT,
  moderated_by TEXT
);
CREATE INDEX IF NOT EXISTS photos_venue ON photos(venue_id, status);
CREATE TABLE IF NOT EXISTS photo_reports (
  id INTEGER PRIMARY KEY,
  photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  ip_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS photo_reports_photo ON photo_reports(photo_id, reviewed_at);
CREATE TABLE IF NOT EXISTS checklist_marks (
  screening_id INTEGER NOT NULL REFERENCES screenings(id) ON DELETE CASCADE,
  item TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (screening_id, item)
);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  screening_id INTEGER NOT NULL REFERENCES screenings(id) ON DELETE CASCADE,
  venue_id INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  again INTEGER NOT NULL CHECK (again IN (0,1)),
  comment TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (fan_id, screening_id)
);
CREATE INDEX IF NOT EXISTS reviews_venue ON reviews(venue_id);
CREATE TABLE IF NOT EXISTS caravans (
  id INTEGER PRIMARY KEY,
  front TEXT NOT NULL CHECK (front IN ('esports','futebol')),
  match_id INTEGER REFERENCES matches(id) ON DELETE SET NULL,
  city TEXT NOT NULL,
  uf TEXT NOT NULL,
  ibge INTEGER,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  departure_point TEXT NOT NULL,
  departure_at TEXT NOT NULL,
  destination TEXT NOT NULL,
  seats INTEGER,
  notes TEXT,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  contact_public INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','aprovada','recusada','encerrada')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS caravans_status ON caravans(status, uf);
CREATE TABLE IF NOT EXISTS group_checks (
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  item TEXT NOT NULL,
  actor TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (group_id, item)
);
INSERT OR IGNORE INTO settings (key, value) VALUES ('group_review_days', '60');
-- Lote 5B: fórum da torcida. Autor removido = fan_id nulo e texto apagado (author_removed = 1).
CREATE TABLE IF NOT EXISTS forum_topics (
  id INTEGER PRIMARY KEY,
  front TEXT NOT NULL CHECK (front IN ('esports','futebol')),
  tag TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  fan_id INTEGER REFERENCES fans(id) ON DELETE SET NULL,
  by_org INTEGER NOT NULL DEFAULT 0,
  author_removed INTEGER NOT NULL DEFAULT 0,
  venue_id INTEGER REFERENCES venues(id) ON DELETE SET NULL,
  uf TEXT,
  ibge INTEGER,
  match_id INTEGER REFERENCES matches(id) ON DELETE SET NULL,
  kind TEXT NOT NULL DEFAULT 'topico' CHECK (kind IN ('topico','enquete')),
  closes_at TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'visivel' CHECK (status IN ('visivel','analise','oculto','apagado')),
  deleted_by TEXT,
  replies_count INTEGER NOT NULL DEFAULT 0,
  likes_count INTEGER NOT NULL DEFAULT 0,
  last_activity_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS forum_topics_list ON forum_topics(front, pinned, last_activity_at, id);
CREATE INDEX IF NOT EXISTS forum_topics_fan ON forum_topics(fan_id);
CREATE TABLE IF NOT EXISTS forum_replies (
  id INTEGER PRIMARY KEY,
  topic_id INTEGER NOT NULL REFERENCES forum_topics(id) ON DELETE CASCADE,
  fan_id INTEGER REFERENCES fans(id) ON DELETE SET NULL,
  by_org INTEGER NOT NULL DEFAULT 0,
  author_removed INTEGER NOT NULL DEFAULT 0,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'visivel' CHECK (status IN ('visivel','analise','oculto','apagado')),
  deleted_by TEXT,
  likes_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS forum_replies_topic ON forum_replies(topic_id, id);
CREATE INDEX IF NOT EXISTS forum_replies_fan ON forum_replies(fan_id);
CREATE TABLE IF NOT EXISTS forum_likes (
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('topic','reply')),
  target_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (fan_id, target_type, target_id)
);
CREATE TABLE IF NOT EXISTS forum_reports (
  id INTEGER PRIMARY KEY,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('topic','reply')),
  target_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  UNIQUE (fan_id, target_type, target_id)
);
CREATE TABLE IF NOT EXISTS forum_blocks (
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  blocked_fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (fan_id, blocked_fan_id)
);
CREATE TABLE IF NOT EXISTS forum_poll_options (
  id INTEGER PRIMARY KEY,
  topic_id INTEGER NOT NULL REFERENCES forum_topics(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS forum_poll_votes (
  topic_id INTEGER NOT NULL REFERENCES forum_topics(id) ON DELETE CASCADE,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  option_id INTEGER NOT NULL REFERENCES forum_poll_options(id) ON DELETE CASCADE,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (topic_id, fan_id)
);
CREATE TABLE IF NOT EXISTS forum_bans (
  id INTEGER PRIMARY KEY,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  until TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL
);
INSERT OR IGNORE INTO settings (key, value) VALUES ('forum_new_account_hours', '24'), ('forum_new_topics_day', '1'), ('forum_new_replies_day', '5'),
  ('forum_topics_day', '5'), ('forum_replies_day', '60'), ('forum_interval_s', '20'), ('forum_dup_minutes', '10'),
  ('forum_reports_to_hide', '3'), ('forum_minors_can_post', '1');
-- Lote 6A: Toca é o lugar (venues); {coletivo} é a gente (collectives), com membros, Capitães e uma sede oficial.
CREATE TABLE IF NOT EXISTS collectives (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  city TEXT,
  uf TEXT,
  ibge INTEGER,
  country TEXT NOT NULL DEFAULT 'BR',
  fronts TEXT NOT NULL DEFAULT 'esports',
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','aprovado','recusado','pausado')),
  organizada INTEGER NOT NULL DEFAULT 0,
  organizada_at TEXT,
  tags TEXT,
  seat_venue_id INTEGER REFERENCES venues(id) ON DELETE SET NULL,
  leader_captain_id INTEGER,
  declared_members INTEGER,
  discord_url TEXT,
  group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
  parent_id INTEGER REFERENCES collectives(id) ON DELETE SET NULL,
  motto TEXT,
  about TEXT,
  socials TEXT,
  scope TEXT CHECK (scope IS NULL OR scope IN ('estadual','nacional','internacional')),
  games TEXT,
  source TEXT NOT NULL DEFAULT 'criada' CHECK (source IN ('criada','admin','solicitacao','migracao')),
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS collectives_status ON collectives(status);
CREATE INDEX IF NOT EXISTS collectives_seat ON collectives(seat_venue_id);
CREATE TABLE IF NOT EXISTS collective_seats (
  id INTEGER PRIMARY KEY,
  collective_id INTEGER NOT NULL REFERENCES collectives(id) ON DELETE CASCADE,
  venue_id INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  from_at TEXT NOT NULL,
  until_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS collective_seats_current ON collective_seats(collective_id) WHERE until_at IS NULL;
CREATE INDEX IF NOT EXISTS collective_seats_venue ON collective_seats(venue_id);
CREATE TABLE IF NOT EXISTS collective_members (
  collective_id INTEGER NOT NULL REFERENCES collectives(id) ON DELETE CASCADE,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  official INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT NOT NULL,
  official_at TEXT,
  PRIMARY KEY (collective_id, fan_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS collective_members_one_official ON collective_members(fan_id) WHERE official = 1;
CREATE INDEX IF NOT EXISTS collective_members_fan ON collective_members(fan_id);
CREATE TABLE IF NOT EXISTS captains (
  id INTEGER PRIMARY KEY,
  collective_id INTEGER NOT NULL REFERENCES collectives(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  whatsapp TEXT NOT NULL,
  fan_id INTEGER REFERENCES fans(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  email TEXT
);
CREATE INDEX IF NOT EXISTS captains_collective ON captains(collective_id);
CREATE TABLE IF NOT EXISTS captain_links (
  id INTEGER PRIMARY KEY,
  captain_id INTEGER NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS collective_requests (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('entrada','sede','discord','braco')),
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','aprovado','recusado')),
  collective_id INTEGER REFERENCES collectives(id) ON DELETE CASCADE,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  decided_at TEXT,
  decided_by TEXT
);
CREATE INDEX IF NOT EXISTS collective_requests_status ON collective_requests(status, kind);
CREATE INDEX IF NOT EXISTS collectives_parent ON collectives(parent_id);
-- Lote 6A, ajuste 2: página própria da {organizada} (avisos e feitos escritos pelos Capitães; o admin oculta).
CREATE TABLE IF NOT EXISTS collective_posts (
  id INTEGER PRIMARY KEY,
  collective_id INTEGER NOT NULL REFERENCES collectives(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  captain_id INTEGER REFERENCES captains(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'visivel' CHECK (status IN ('visivel','oculto')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS collective_posts_c ON collective_posts(collective_id, status);
CREATE TABLE IF NOT EXISTS collective_feats (
  id INTEGER PRIMARY KEY,
  collective_id INTEGER NOT NULL REFERENCES collectives(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  month TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'visivel' CHECK (status IN ('visivel','oculto')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS collective_feats_c ON collective_feats(collective_id, status);
-- Auditoria de carga (09/12/2026): sem estes índices, a regra "check-in válido" varre o ledger inteiro a cada check-in
-- existente (mapa, ranking, página do local e missões). Com 10 mil torcedores: confirmação de 29 s para 10 ms.
CREATE INDEX IF NOT EXISTS ledger_ref ON points_ledger(ref);
CREATE INDEX IF NOT EXISTS fans_invited_by ON fans(invited_by);
CREATE INDEX IF NOT EXISTS checkins_screening ON checkins(screening_id);
CREATE INDEX IF NOT EXISTS checkins_match ON checkins(match_id);
-- Fórum com volume (5 mil tópicos, 3 mil denúncias abertas): a fila do admin levava 1,8 s travando o servidor; com estes, 13 ms.
CREATE INDEX IF NOT EXISTS forum_likes_target ON forum_likes(target_type, target_id);
CREATE INDEX IF NOT EXISTS forum_reports_target ON forum_reports(target_type, target_id, resolved_at);
CREATE INDEX IF NOT EXISTS forum_poll_votes_option ON forum_poll_votes(option_id);
-- Lote 6B-1: "tenho um negócio e quero apoiar" (só o admin vê; nada disso sai em rota pública nem para o Capitão).
CREATE TABLE IF NOT EXISTS support_leads (
  id INTEGER PRIMARY KEY,
  business TEXT NOT NULL,
  category TEXT NOT NULL,
  city TEXT,
  uf TEXT,
  forms TEXT NOT NULL,
  message TEXT,
  responsible_name TEXT NOT NULL,
  responsible_whatsapp TEXT NOT NULL,
  site TEXT,
  collective_id INTEGER REFERENCES collectives(id) ON DELETE SET NULL,
  venue_id INTEGER REFERENCES venues(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'novo' CHECK (status IN ('novo','em_conversa','fechado','recusado')),
  note TEXT,
  consent_at TEXT NOT NULL,
  ip_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS support_leads_status ON support_leads(status);
CREATE INDEX IF NOT EXISTS support_leads_ip ON support_leads(ip_hash, created_at);
-- Lote 6E-2: atendimento (/ajuda). Só o admin vê; nada sai em rota pública. Arquivar não apaga.
CREATE TABLE IF NOT EXISTS support_messages (
  id INTEGER PRIMARY KEY,
  topic TEXT NOT NULL,
  name TEXT NOT NULL,
  whatsapp TEXT,
  email TEXT,
  message TEXT NOT NULL,
  page TEXT,
  context TEXT,
  fan_id INTEGER REFERENCES fans(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'nova' CHECK (status IN ('nova','andamento','respondida','arquivada')),
  note TEXT,
  assignee TEXT,
  consent_at TEXT NOT NULL,
  ip_hash TEXT,
  device_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX IF NOT EXISTS support_messages_status ON support_messages(status, id);
CREATE INDEX IF NOT EXISTS support_messages_ip ON support_messages(ip_hash, created_at);
CREATE INDEX IF NOT EXISTS support_messages_device ON support_messages(device_hash, created_at);
-- Lote 6C: eventos da torcida criados pelo Capitão (além dos jogos e telões oficiais do admin). Sem check-in neste lote.
CREATE TABLE IF NOT EXISTS collective_events (
  id INTEGER PRIMARY KEY,
  collective_id INTEGER NOT NULL REFERENCES collectives(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('watch_party','caravana','encontro','jogar_junto')),
  title TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  venue_id INTEGER REFERENCES venues(id) ON DELETE SET NULL,
  place_text TEXT,
  destination TEXT,
  city TEXT,
  uf TEXT,
  country TEXT NOT NULL DEFAULT 'BR',
  match_id INTEGER REFERENCES matches(id) ON DELETE SET NULL,
  seats INTEGER,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('publicado','pendente','oculto','cancelado')),
  captain_id INTEGER REFERENCES captains(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  partner_decl TEXT,
  partner_status TEXT CHECK (partner_status IS NULL OR partner_status IN ('pendente','aprovado','recusado'))
);
CREATE INDEX IF NOT EXISTS collective_events_c ON collective_events(collective_id, status, starts_at);
CREATE INDEX IF NOT EXISTS collective_events_s ON collective_events(status, starts_at);
-- Lote 6F-1: acompanhantes (+1, +2...) do titular num jogo. Não pontuam; só presença. invited_fan_id = virou torcedor pelo convite.
CREATE TABLE IF NOT EXISTS companions (
  id INTEGER PRIMARY KEY,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  screening_id INTEGER NOT NULL REFERENCES screenings(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  nick TEXT,
  whatsapp TEXT,
  minor INTEGER NOT NULL DEFAULT 0 CHECK (minor IN (0,1)),
  present INTEGER NOT NULL DEFAULT 0 CHECK (present IN (0,1)),
  present_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  invited_fan_id INTEGER REFERENCES fans(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS companions_fan ON companions(fan_id, screening_id);
CREATE INDEX IF NOT EXISTS companions_screening ON companions(screening_id);
-- Lote 6F-1: outros aparelhos da mesma conta (token novo por aparelho; só o hash).
CREATE TABLE IF NOT EXISTS fan_devices (
  token_hash TEXT PRIMARY KEY,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS fan_devices_fan ON fan_devices(fan_id);
-- Lote 6F-1: acessos de uso único (link do admin, código por e-mail). Só o hash; expira; tentativas contadas.
CREATE TABLE IF NOT EXISTS fan_access (
  id INTEGER PRIMARY KEY,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('link','email')),
  secret_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS fan_access_fan ON fan_access(fan_id, kind);
-- Lote 6F-2: telão da watch party (estado por screening), recados, reações e links de acesso ao controle (só o hash).
CREATE TABLE IF NOT EXISTS telao_state (
  screening_id INTEGER PRIMARY KEY REFERENCES screenings(id) ON DELETE CASCADE,
  frame TEXT NOT NULL DEFAULT 'fina' CHECK (frame IN ('fina','media','sem')),
  auto_approve INTEGER NOT NULL DEFAULT 0,
  reactions_on INTEGER NOT NULL DEFAULT 1,
  qr_big_until TEXT,
  draw_id INTEGER,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS telao_messages (
  id INTEGER PRIMARY KEY,
  screening_id INTEGER NOT NULL REFERENCES screenings(id) ON DELETE CASCADE,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','aprovado','recusado')),
  created_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE INDEX IF NOT EXISTS telao_messages_s ON telao_messages(screening_id, status, id);
CREATE TABLE IF NOT EXISTS telao_reactions (
  id INTEGER PRIMARY KEY,
  screening_id INTEGER NOT NULL REFERENCES screenings(id) ON DELETE CASCADE,
  fan_id INTEGER NOT NULL REFERENCES fans(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS telao_reactions_s ON telao_reactions(screening_id, id);
CREATE INDEX IF NOT EXISTS telao_reactions_f ON telao_reactions(fan_id, screening_id, at);
CREATE TABLE IF NOT EXISTS telao_links (
  id INTEGER PRIMARY KEY,
  screening_id INTEGER NOT NULL REFERENCES screenings(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
-- Lote 6F-2: prêmios (admin), regra automática por check-ins e cada sorteio (registro de validação). Endereço só para o admin.
CREATE TABLE IF NOT EXISTS prizes (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  photo TEXT,
  stock INTEGER NOT NULL DEFAULT 0,
  origin TEXT NOT NULL DEFAULT 'furia' CHECK (origin IN ('furia','parceiro')),
  partner_name TEXT,
  scope TEXT NOT NULL DEFAULT 'todas' CHECK (scope IN ('todas','lista','parceiro')),
  venue_ids TEXT,
  delivery TEXT NOT NULL DEFAULT 'correio' CHECK (delivery IN ('correio','voucher')),
  terms TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  rule_every INTEGER,
  rule_max INTEGER,
  rules_reviewed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS prize_draws (
  id INTEGER PRIMARY KEY,
  prize_id INTEGER NOT NULL REFERENCES prizes(id),
  screening_id INTEGER NOT NULL REFERENCES screenings(id) ON DELETE CASCADE,
  fan_id INTEGER REFERENCES fans(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'roleta' CHECK (status IN ('roleta','sorteado','dados_recebidos','enviado','voucher_entregue','concluido','nao_retirado','ausente','cancelado')),
  pool TEXT,
  slot INTEGER,
  eligible INTEGER,
  redraw_of INTEGER REFERENCES prize_draws(id),
  opened_by TEXT NOT NULL,
  drawn_by TEXT,
  shown_at TEXT NOT NULL,
  spin_at TEXT,
  closed_at TEXT,
  tracking TEXT,
  voucher_code TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS prize_draws_s ON prize_draws(screening_id, status);
CREATE INDEX IF NOT EXISTS prize_draws_f ON prize_draws(fan_id);
CREATE TABLE IF NOT EXISTS prize_draw_absences (
  draw_id INTEGER NOT NULL REFERENCES prize_draws(id) ON DELETE CASCADE,
  fan_id INTEGER REFERENCES fans(id) ON DELETE SET NULL,
  at TEXT NOT NULL,
  by TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS prize_addresses (
  draw_id INTEGER PRIMARY KEY REFERENCES prize_draws(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  cpf TEXT NOT NULL,
  cep TEXT NOT NULL,
  street TEXT NOT NULL,
  number TEXT NOT NULL,
  complement TEXT,
  district TEXT NOT NULL,
  city TEXT NOT NULL,
  uf TEXT NOT NULL,
  whatsapp TEXT NOT NULL,
  size TEXT,
  created_at TEXT NOT NULL
);
`;

function openDb(file = ':memory:') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;');
  // Bancos criados na Fase 1 não têm as colunas novas do ledger; adiciona antes do SCHEMA (que cria índices).
  const cols = db.prepare("SELECT name FROM pragma_table_info('points_ledger')").all().map((c) => c.name);
  if (cols.length && !cols.includes('match_id')) {
    db.exec('ALTER TABLE points_ledger ADD COLUMN match_id INTEGER REFERENCES matches(id) ON DELETE SET NULL');
    db.exec('ALTER TABLE points_ledger ADD COLUMN venue_id INTEGER REFERENCES venues(id) ON DELETE SET NULL');
  }
  // Lote 4A: colunas novas em bancos antigos. Selo de fundador retroativo para os primeiros já cadastrados.
  const added = (table, col, def) => {
    const have = db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().map((c) => c.name);
    if (!have.length || have.includes(col)) return false;
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
    return true;
  };
  added('modalities', 'front', "TEXT NOT NULL DEFAULT 'esports'");
  added('venues', 'fronts', "TEXT NOT NULL DEFAULT 'esports'");
  const vFounder = added('venues', 'founder', 'INTEGER NOT NULL DEFAULT 0');
  added('hosts', 'contact_public', 'INTEGER NOT NULL DEFAULT 0');
  added('fans', 'show_in_rankings', 'INTEGER NOT NULL DEFAULT 1');
  const fFounder = added('fans', 'founder', 'INTEGER NOT NULL DEFAULT 0');
  added('groups', 'capacity', 'INTEGER');
  added('groups', 'members_count', 'INTEGER');
  added('groups', 'full', 'INTEGER NOT NULL DEFAULT 0');
  added('matches', 'score_furia', 'INTEGER');
  added('matches', 'score_opp', 'INTEGER');
  added('points_ledger', 'cash_round_id', 'INTEGER REFERENCES cash_rounds(id)');
  // Lote 4C: oferta do parceiro e revisão do grupo.
  for (const c of ['partner_offer', 'partner_offer_until', 'partner_site']) added('venues', c, 'TEXT');
  // Regra do dono (09/12/2026): local cadastrado fica no mapa, mas "offline" em cada jogo até confirmar que vai passar.
  // always_open = "passamos todos os jogos" (o local já nasce confirmado nos jogos novos). Exemplos antigos seguem abertos.
  if (added('venues', 'always_open', 'INTEGER NOT NULL DEFAULT 0')) db.exec('UPDATE venues SET always_open = 1 WHERE is_demo = 1');
  added('venues', 'partner_status', "TEXT CHECK (partner_status IS NULL OR partner_status IN ('pendente','aprovado','recusado'))");
  added('groups', 'reviewed_at', 'TEXT');
  added('groups', 'members_counted_at', 'TEXT');
  // Lote 6A: parceiro/patrocinador fechados até o admin abrir; trocas de {coletivo} oficial do torcedor.
  added('venues', 'partner_open', 'INTEGER NOT NULL DEFAULT 0');
  added('venues', 'sponsor_name', 'TEXT');
  added('fans', 'official_changes', 'INTEGER NOT NULL DEFAULT 0');
  added('fans', 'last_official_id', 'INTEGER'); // quando o número de membros foi lido pela última vez
  // Lote 5A: cidade do torcedor pode ficar nula (local fora do Brasil) e marca quando foi assumida pela do local.
  added('fans', 'city_assumed', 'INTEGER NOT NULL DEFAULT 0');
  const fanCity = db.prepare("SELECT \"notnull\" AS nn FROM pragma_table_info('fans') WHERE name = 'city'").get();
  if (fanCity && fanCity.nn) {
    // SQLite não muda NOT NULL com ALTER: refaz a tabela (receita oficial), com as chaves estrangeiras desligadas.
    const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'fans'").get().sql
      .replace(/^CREATE TABLE "?fans"?/, 'CREATE TABLE fans_5a').replace(/\bcity TEXT NOT NULL/, 'city TEXT').replace(/\buf TEXT NOT NULL/, 'uf TEXT');
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(`BEGIN; ${sql}; INSERT INTO fans_5a SELECT * FROM fans; DROP TABLE fans; ALTER TABLE fans_5a RENAME TO fans; COMMIT;`);
    db.exec('PRAGMA foreign_keys = ON');
  }
  // Lote 6A, ajuste: braço de {organizada} (parent_id) e pedidos de Discord e de braço na fila única.
  added('collectives', 'parent_id', 'INTEGER REFERENCES collectives(id) ON DELETE SET NULL');
  // Lote 6A, ajuste 2: lema, apresentação e redes da página própria da {organizada}.
  for (const c of ['motto', 'about', 'socials']) added('collectives', c, 'TEXT');
  const reqSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'collective_requests'").get()?.sql;
  if (reqSql && !reqSql.includes("'braco'")) {
    const sql = reqSql.replace(/^CREATE TABLE "?collective_requests"?/, 'CREATE TABLE collective_requests_6a')
      .replace("CHECK (kind IN ('entrada','sede'))", "CHECK (kind IN ('entrada','sede','discord','braco'))");
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(`BEGIN; ${sql}; INSERT INTO collective_requests_6a SELECT * FROM collective_requests; DROP TABLE collective_requests;
      ALTER TABLE collective_requests_6a RENAME TO collective_requests; COMMIT;`);
    db.exec('PRAGMA foreign_keys = ON');
  }
  // Lote 6B-1: série, tags, vínculos e estado da sincronização com o SendFlow (classificações são do site).
  for (const [c, d] of [['series', 'TEXT'], ['series_order', 'INTEGER'], ['tags', 'TEXT'], ['collective_id', 'INTEGER REFERENCES collectives(id) ON DELETE SET NULL'],
    ['match_id', 'INTEGER REFERENCES matches(id) ON DELETE SET NULL'], ['sf_missing_at', 'TEXT'], ['sf_suspended', 'INTEGER NOT NULL DEFAULT 0'], ['sf_synced_at', 'TEXT']]) added('groups', c, d);
  // 09/12/2026: nome no site é do admin depois que ele renomeia (name_custom = 1); o nome do SendFlow fica em sf_name, só para consulta.
  added('groups', 'name_custom', 'INTEGER NOT NULL DEFAULT 0');
  added('groups', 'sf_name', 'TEXT');
  // Lote 6C: ordem e ativação das modalidades; grupo fora do diretório (listed = 0); dados do cadastro no "Eu"; abrangência da torcida.
  added('modalities', 'sort_order', 'INTEGER NOT NULL DEFAULT 100');
  added('modalities', 'active', 'INTEGER NOT NULL DEFAULT 1');
  added('groups', 'listed', 'INTEGER NOT NULL DEFAULT 1');
  for (const c of ['country', 'games']) added('fans', c, 'TEXT');
  added('collectives', 'scope', "TEXT CHECK (scope IS NULL OR scope IN ('estadual','nacional','internacional'))");
  added('collectives', 'games', 'TEXT');
  // Lote 6C-2: comunidade de WhatsApp (tipo novo + subgrupos só para exibir) e parceiro declarado (Toca e evento), aprovado pelo admin.
  added('groups', 'sub_groups', 'TEXT');
  const grpSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'groups'").get()?.sql;
  if (grpSql && !grpSql.includes("'toca','comunidade'")) {
    // SQLite não muda CHECK com ALTER: refaz a tabela (mesma receita de fans), sem mexer em nenhum registro.
    const sql = grpSql.replace(/^CREATE TABLE "?groups"?/, 'CREATE TABLE groups_6c2').replace("'evento','toca')", "'evento','toca','comunidade')");
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(`BEGIN; ${sql}; INSERT INTO groups_6c2 SELECT * FROM groups; DROP TABLE groups; ALTER TABLE groups_6c2 RENAME TO groups; COMMIT;`);
    db.exec('PRAGMA foreign_keys = ON');
  }
  added('venues', 'partner_decl', 'TEXT');
  added('venues', 'partner_decl_status', "TEXT CHECK (partner_decl_status IS NULL OR partner_decl_status IN ('pendente','aprovado','recusado'))");
  added('venues', 'partner_decl_at', 'TEXT');
  added('collective_events', 'partner_decl', 'TEXT');
  added('collective_events', 'partner_status', "TEXT CHECK (partner_status IS NULL OR partner_status IN ('pendente','aprovado','recusado'))");
  // Lote 6D: sigla curta do jogo (chips e etiquetas), grupos de dentro da comunidade só se o admin marcar, mídia da página de entrada.
  added('modalities', 'short_name', 'TEXT');
  added('groups', 'show_sub_groups', 'INTEGER NOT NULL DEFAULT 0');
  // Lote 6E: e-mail e nick do torcedor; versão do texto de consentimento (2 = Capitão vê contato de quem confirmou na Toca dele).
  added('fans', 'email', 'TEXT');
  added('fans', 'nick', 'TEXT');
  added('fans', 'consent_version', 'INTEGER NOT NULL DEFAULT 1');
  added('rsvps', 'consent_version', 'INTEGER NOT NULL DEFAULT 1');
  added('captains', 'email', 'TEXT');
  added('groups', 'submitter_email', 'TEXT');
  // Lote 6F-1: entrada rápida (guest, sem WhatsApp/e-mail) e código de acesso para entrar em outro aparelho.
  added('fans', 'guest', 'INTEGER NOT NULL DEFAULT 0');
  added('fans', 'access_code_hash', 'TEXT');
  // Lote 6F-3: senha simples (scrypt com sal por pessoa; nunca a senha em claro).
  added('fans', 'password_hash', 'TEXT');
  // Lote 6F-2: transmissão oficial do jogo (iframe do telão) e sobrescrita por watch party.
  added('matches', 'stream_url', 'TEXT');
  added('screenings', 'stream_url', 'TEXT');
  const fanPhone = db.prepare("SELECT \"notnull\" AS nn FROM pragma_table_info('fans') WHERE name = 'whatsapp'").get();
  if (fanPhone && fanPhone.nn) {
    // WhatsApp passa a poder ficar vazio (guest). Mesma receita do Lote 5A, sem mexer em nenhum registro.
    const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'fans'").get().sql
      .replace(/^CREATE TABLE "?fans"?/, 'CREATE TABLE fans_6f').replace(/\bwhatsapp TEXT NOT NULL UNIQUE/, 'whatsapp TEXT UNIQUE');
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(`BEGIN; ${sql}; INSERT INTO fans_6f SELECT * FROM fans; DROP TABLE fans; ALTER TABLE fans_6f RENAME TO fans; COMMIT;`);
    db.exec('PRAGMA foreign_keys = ON');
  }
  // Lote 6G: mídia da página de entrada por frente (o que já existe é do e-sports).
  added('landing_media', 'front', "TEXT NOT NULL DEFAULT 'esports' CHECK (front IN ('esports','futebol'))");
  // Lote 6G: frente do grupo (esports, futebol ou ambas). Padrão = frente do jogo; sem jogo = esports (antes aparecia nas duas).
  if (added('groups', 'front', "TEXT NOT NULL DEFAULT 'esports' CHECK (front IN ('esports','futebol','ambas'))")) {
    db.exec("UPDATE groups SET front = COALESCE((SELECT m.front FROM modalities m WHERE m.id = groups.modality_id), 'esports')");
  }
  // Lote 6G: "Leve a FURIA pro seu bar" (indicação de bar). Só o admin vê; o público só vê o agregado por cidade (3+).
  db.exec(`CREATE TABLE IF NOT EXISTS bar_tips (
    id INTEGER PRIMARY KEY,
    bar_name TEXT NOT NULL,
    bar_key TEXT NOT NULL,
    city TEXT NOT NULL,
    uf TEXT NOT NULL,
    link TEXT,
    regular INTEGER,
    tipster_name TEXT,
    tipster_whatsapp TEXT,
    consent_at TEXT,
    front TEXT NOT NULL DEFAULT 'esports' CHECK (front IN ('esports','futebol')),
    status TEXT NOT NULL DEFAULT 'nova' CHECK (status IN ('nova','contatado','virou_toca','descartado')),
    note TEXT,
    ip_hash TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS bar_tips_key ON bar_tips(bar_key);
  CREATE INDEX IF NOT EXISTS bar_tips_ip ON bar_tips(ip_hash, created_at);`);
  db.exec(SCHEMA);
  db.exec(`UPDATE modalities SET short_name = CASE id WHEN 'cs2' THEN 'CS2' WHEN 'valorant' THEN 'VAL' WHEN 'lol' THEN 'LoL' WHEN 'r6' THEN 'R6'
    WHEN 'rocket-league' THEN 'RL' WHEN 'pubg' THEN 'PUBG' WHEN 'pubg-mobile' THEN 'PUBG M' WHEN 'fortnite' THEN 'FN' WHEN 'crossfire' THEN 'CF'
    WHEN 'kings-league' THEN 'KL' WHEN 'futebol' THEN 'FUT' END
    WHERE short_name IS NULL AND id IN ('cs2','valorant','lol','r6','rocket-league','pubg','pubg-mobile','fortnite','crossfire','kings-league','futebol')`);
  if (fFounder) db.exec("UPDATE fans SET founder = 1 WHERE id IN (SELECT id FROM fans ORDER BY id LIMIT (SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'founder_fans'))");
  if (vFounder) db.exec(`UPDATE venues SET founder = 1 WHERE id IN (SELECT id FROM venues WHERE status = 'aprovado' AND is_demo = 0
    ORDER BY created_at, id LIMIT (SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'founder_venues'))`);
  return db;
}

module.exports = { openDb };
