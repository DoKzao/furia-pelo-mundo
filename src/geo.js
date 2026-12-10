'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { slugify } = require('./util');

const norm = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const UFS = ['AC','AL','AM','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT','PA','PB','PE','PI','PR','RJ','RN','RO','RR','RS','SC','SE','SP','TO'];

let cache;
function load() {
  if (cache) return cache;
  const list = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data-static', 'municipios.json'), 'utf8'));
  const items = list.map((m) => ({ ...m, key: norm(m.nome) }));
  cache = { items, byKey: new Map(items.map((m) => [m.key + '|' + m.uf, m])), byIbge: new Map(items.map((m) => [m.ibge, m])) };
  return cache;
}

function findCity(nome, uf) {
  const m = load().byKey.get(norm(nome) + '|' + String(uf || '').toUpperCase());
  return m ? { ibge: m.ibge, nome: m.nome, uf: m.uf, lat: m.lat, lng: m.lng, pop: m.pop ?? null } : null;
}

function searchCities(q, limit = 10) {
  const n = norm(q);
  if (n.length < 2) return [];
  const { items } = load();
  const starts = [], contains = [];
  for (const m of items) {
    if (m.key.startsWith(n)) starts.push(m);
    else if (m.key.includes(n)) contains.push(m);
  }
  return [...starts, ...contains].slice(0, limit).map(({ ibge, nome, uf, lat, lng }) => ({ ibge, nome, uf, lat, lng }));
}

const cityByIbge = (ibge) => load().byIbge.get(Number(ibge)) || null;

// População por UF = soma dos municípios com `pop` conhecido.
let ufPop;
function popByUf(uf) {
  if (!ufPop) {
    ufPop = new Map();
    for (const m of load().items) if (m.pop) ufPop.set(m.uf, (ufPop.get(m.uf) || 0) + m.pop);
  }
  return ufPop.get(uf) || null;
}

// Pino do torcedor: centróide da cidade deslocado 1 a 3 km em direção aleatória (fixado no cadastro).
function fuzzPoint(lat, lng, rand = Math.random) {
  const d = 1000 + rand() * 2000, b = rand() * 2 * Math.PI;
  return {
    lat: lat + (d * Math.cos(b)) / 111320,
    lng: lng + (d * Math.sin(b)) / (111320 * Math.cos((lat * Math.PI) / 180)),
  };
}

function distanceM(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Página da cidade: /cidade/:uf/:slug (uf em minúsculas, slug do nome).
const cityPath = (nome, uf) => `/cidade/${String(uf).toLowerCase()}/${slugify(nome)}`;
let bySlug;
function cityBySlug(uf, slug) {
  if (!bySlug) bySlug = new Map(load().items.map((m) => [m.uf + '|' + slugify(m.nome), m]));
  const m = bySlug.get(String(uf).toUpperCase() + '|' + String(slug));
  return m ? { ibge: m.ibge, nome: m.nome, uf: m.uf, lat: m.lat, lng: m.lng, pop: m.pop ?? null } : null;
}

// Município cujo centro está mais perto do ponto (para o voto a partir da localização).
function nearestCity(lat, lng) {
  let best = null, bd = Infinity;
  for (const m of load().items) {
    const d = (m.lat - lat) ** 2 + ((m.lng - lng) * Math.cos((lat * Math.PI) / 180)) ** 2;
    if (d < bd) { bd = d; best = m; }
  }
  return best && { ibge: best.ibge, nome: best.nome, uf: best.uf, lat: best.lat, lng: best.lng };
}

module.exports = { findCity, searchCities, cityByIbge, popByUf, fuzzPoint, distanceM, cityPath, cityBySlug, nearestCity, UFS };
