// Lote 6F-2: roleta do sorteio no telão. Lógica pura copiada do aniversário do Manicas (web/js/manicas.js, mesma organização),
// sem os FACTS de lá. Só desenha um resultado que o SERVIDOR já sorteou (crypto.randomInt). Tudo é calculado de (sorteio, agora):
// a mesma cena em toda tela e depois de F5. Fases: hype (gira devagar) → countdown 3·2·1 → spin → celebrate → next → board.
// Funciona no navegador (window.Roleta) e no node (require), para os testes.
(function (root) {
  'use strict';
  const WHEEL_MAX_SLICES = 60, WHEEL_IDLE_RPS = 1 / 36, WHEEL_COUNT_MS = 3000, WHEEL_FIRST_SPIN_MS = 9600, WHEEL_SPIN_MS = 6000,
    WHEEL_CELEBRATE_MS = 5000, WHEEL_NEXT_MS = 1400, WHEEL_ACCEL = 0.1;
  const TAU = 2 * Math.PI, mod = (a, m) => ((a % m) + m) % m;
  // FNV-1a: número estável em [0, 1) a partir de um texto (nunca para o sorteio em si, só para a figura).
  function hash01(text) {
    let h = 0x811c9dc5;
    for (const ch of String(text)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
    return h / 2 ** 32;
  }
  // Até 60 fatias, todo ganhador dentro, os outros escolhidos e ordenados de forma estável pela semente: a ordem da roleta
  // não diz nada sobre quem ganhou.
  function pickWheelPool(people, winnerIds, seed, max = WHEEL_MAX_SLICES) {
    const won = new Set(winnerIds), rank = (p) => hash01(`${seed}:${p.id}`);
    const others = people.filter((p) => !won.has(p.id)).sort((a, b) => rank(a) - rank(b)).slice(0, Math.max(0, max - won.size));
    return [...people.filter((p) => won.has(p.id)), ...others].sort((a, b) => hash01(`${seed}:order:${a.id}`) - hash01(`${seed}:order:${b.id}`));
  }
  // Velocidade sobe nos primeiros 10 % e cai como (1 − p)²: a posição é um cubic-out, devagar nos últimos nomes.
  const VMAX = 1 / (WHEEL_ACCEL / 2 + (1 - WHEEL_ACCEL) / 3);
  function wheelEase(p) {
    if (p <= 0) return 0;
    if (p >= 1) return 1;
    if (p < WHEEL_ACCEL) return VMAX * p * p / (2 * WHEEL_ACCEL);
    return VMAX * (WHEEL_ACCEL / 2 + (1 - WHEEL_ACCEL) / 3 * (1 - ((1 - p) / (1 - WHEEL_ACCEL)) ** 3));
  }
  const wheelVelocity = (p) => (p < 0 || p > 1 ? 0 : p < WHEEL_ACCEL ? VMAX * p / WHEEL_ACCEL : VMAX * ((1 - p) / (1 - WHEEL_ACCEL)) ** 2);
  // Quando começa o [next], o giro e a celebração de cada ganhador, em ms depois do spinAt.
  function raffleWheelTimes(count) {
    const out = [];
    let at = WHEEL_COUNT_MS;
    for (let i = 0; i < count; i++) {
      const nextAt = i ? at : null;
      if (i) at += WHEEL_NEXT_MS;
      const spinMs = i ? WHEEL_SPIN_MS : WHEEL_FIRST_SPIN_MS;
      out.push({ nextAt, spinAt: at, spinMs, celebrateAt: at + spinMs, celebrateMs: WHEEL_CELEBRATE_MS });
      at += spinMs + WHEEL_CELEBRATE_MS;
    }
    return out;
  }
  const raffleWheelDuration = (count) => (count ? raffleWheelTimes(count).at(-1).celebrateAt + WHEEL_CELEBRATE_MS : WHEEL_COUNT_MS);
  // A fatia sob o ponteiro (no alto): a fatia j vai de [c_j, c_j + w_j·s) no sentido horário a partir do alto, girada por `rotation`.
  function wheelSliceAt(weights, rotation) {
    const total = weights.reduce((a, b) => a + b, 0) || 1, phi = mod(-rotation, TAU);
    let acc = 0;
    for (let j = 0; j < weights.length; j++) { acc += weights[j] / total * TAU; if (phi < acc) return j; }
    return weights.length - 1;
  }
  // Fatias e a fatia de cada ganhador: pelo slot (duas pessoas podem ter o mesmo nome); ganhador fora do pool entra na roleta.
  function wheelEntries(raffle) {
    const names = (Array.isArray(raffle?.pool) ? raffle.pool : []).map(String), used = new Set();
    const keys = (raffle?.winners || []).map((w) => {
      let k = Number.isInteger(w.slot) && names[w.slot] === w.name && !used.has(w.slot) ? w.slot : names.findIndex((n, i) => n === w.name && !used.has(i));
      if (k < 0) { names.push(String(w.name)); k = names.length - 1; }
      used.add(k);
      return k;
    });
    if (!names.length) names.push('FURIA');
    return { names, keys };
  }
  function raffleWheel(raffle, now) {
    const winners = raffle?.winners || [], shownAt = Date.parse(raffle?.shownAt || 0) || 0;
    const spinAt = raffle?.spinAt ? Date.parse(raffle.spinAt) : null;
    const { names, keys } = wheelEntries(raffle);
    const idle = (t) => TAU * WHEEL_IDLE_RPS * (t - shownAt) / 1000, idleSpeed = TAU * WHEEL_IDLE_RPS;
    const view = (phase, { list = names.map((_, k) => k), weights = list.map(() => 1), rotation: turned, ...extra }) => {
      const rotation = mod(turned, TAU);
      return { phase, number: null, index: -1, winner: null, revealed: 0, removing: null, progress: 0, speed: idleSpeed, done: phase === 'board',
        count: raffle?.count ?? winners.length, poolCount: raffle?.poolCount ?? names.length, ...extra,
        names: list.map((k) => names[k]), slots: list, total: names.length, weights, rotation, pointer: names[list[wheelSliceAt(weights, rotation)]] };
    };
    if (spinAt == null || now < spinAt || !winners.length) return view('hype', { rotation: idle(now) });
    const t = now - spinAt;
    if (t < WHEEL_COUNT_MS) return view('countdown', { rotation: idle(now), number: 3 - Math.floor(t / 1000) });
    const seed = raffle.spinAt || raffle.shownAt, removed = new Set();
    let rotation = idle(spinAt + WHEEL_COUNT_MS);
    const times = raffleWheelTimes(winners.length);
    for (let i = 0; i < winners.length; i++) {
      const at = times[i], w = winners[i];
      if (i && t < at.spinAt) {
        const p = (t - at.nextAt) / WHEEL_NEXT_MS, list = names.map((_, k) => k).filter((k) => !removed.has(k));
        const gone = keys[i - 1], shrink = 1 - p * p * (3 - 2 * p);
        return view('next', { list, weights: list.map((k) => (k === gone ? shrink : 1)), rotation, index: i, revealed: i, removing: names[gone], progress: p, speed: 0 });
      }
      if (i) removed.add(keys[i - 1]);
      const list = names.map((_, k) => k).filter((k) => !removed.has(k)), s = TAU / list.length, slot = list.indexOf(keys[i]);
      const jitter = (hash01(`${seed}:${i}`) - 0.5) * 0.6; // no meio de 70 % da fatia, nunca na borda
      const target = -(slot + 0.5 + jitter) * s, distance = (i ? 3 : 5) * TAU + mod(target - rotation, TAU);
      if (t < at.celebrateAt) {
        const p = (t - at.spinAt) / at.spinMs;
        return view('spin', { list, rotation: rotation + distance * wheelEase(p), index: i, revealed: i, progress: p, speed: distance * wheelVelocity(p) / at.spinMs * 1000 });
      }
      rotation = mod(target, TAU);
      if (t < at.celebrateAt + at.celebrateMs) {
        return view('celebrate', { list, rotation, index: i, winner: { name: w.name }, revealed: i + 1, progress: (t - at.celebrateAt) / at.celebrateMs, speed: 0 });
      }
    }
    const list = names.map((_, k) => k).filter((k) => !removed.has(k));
    return view('board', { list, rotation, index: winners.length - 1, revealed: winners.length, speed: 0 });
  }

  const Roleta = { WHEEL_MAX_SLICES, WHEEL_COUNT_MS, WHEEL_FIRST_SPIN_MS, WHEEL_CELEBRATE_MS, hash01, pickWheelPool, wheelEase, wheelVelocity,
    raffleWheelTimes, raffleWheelDuration, wheelSliceAt, wheelEntries, raffleWheel };
  if (typeof module === 'object' && module.exports) module.exports = Roleta;
  else root.Roleta = Roleta;
})(typeof window !== 'undefined' ? window : globalThis);
