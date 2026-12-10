// Lote 6F-2: telão da watch party. Polling leve (5 s) com reconexão; o iframe da transmissão só muda quando a URL muda (nunca recarrega).
// Acesso: sessão do admin ou o link do evento (#k=…, o mesmo do controle). A roleta é desenhada em canvas a partir de Roleta.raffleWheel
// (mesma cena em toda tela e depois de F5); desenho e som copiados do aniversário do Manicas (display.js), com as cores da FURIA.
(async function () {
  'use strict';
  const { $, esc } = M;
  const sid = Number(location.pathname.split('/')[2]);
  const hashKey = new URLSearchParams(location.hash.slice(1)).get('k');
  if (hashKey) sessionStorage.setItem('telao_k_' + sid, hashKey);
  const key = hashKey || sessionStorage.getItem('telao_k_' + sid) || '';
  const headers = key ? { 'X-Telao-Token': key } : {};
  const tv = $('#tv');
  let cfg = null;
  try { cfg = await M.config(); } catch {}
  const tt = (k) => cfg?.telao?.textos?.[k] || '';
  const fillTx = () => document.querySelectorAll('[data-telao-tx]').forEach((el) => { el.textContent = tt(el.dataset.telaoTx); });
  fillTx();

  // ---------- relógio do servidor (a roleta usa a hora do servidor) ----------
  let skew = 0;
  const now = () => Date.now() + skew;

  // ---------- tela cheia (botão some depois de 3 s sem mouse; tecla F) e som da roleta ----------
  let idleT = 0;
  const wake = () => { tv.classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(() => tv.classList.add('idle'), 3000); };
  ['mousemove', 'mousedown', 'touchstart', 'keydown'].forEach((ev) => document.addEventListener(ev, wake, { passive: true }));
  wake();
  const fullscreen = () => {
    unlockAudio();
    if (document.fullscreenElement) document.exitFullscreen?.(); else document.documentElement.requestFullscreen?.().catch(() => {});
  };
  $('#tv-fs').addEventListener('click', fullscreen);
  document.addEventListener('keydown', (e) => { if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey) fullscreen(); });
  let soundOn = localStorage.getItem('telao_som') !== '0', unlocked = false, audio = null;
  const soundBtn = $('#tv-sound');
  soundBtn.setAttribute('aria-pressed', String(soundOn));
  soundBtn.addEventListener('click', () => { soundOn = !soundOn; localStorage.setItem('telao_som', soundOn ? '1' : '0'); soundBtn.setAttribute('aria-pressed', String(soundOn)); unlockAudio(); });
  function unlockAudio() { unlocked = true; }

  // ---------- dados ----------
  let data = null, since = null, frameUrl = null, failures = 0;
  async function poll() {
    let next = (data?.polling_s || 5) * 1000;
    try {
      const d = await M.api(`/api/telao/${sid}/tela${since != null ? `?since=${since}` : ''}`, { headers });
      skew = Date.parse(d.now) - Date.now();
      failures = 0; $('#tv-offline').hidden = true;
      d.reactions.items.forEach(spawnReaction);
      since = d.reactions.last;
      data = d;
      render();
    } catch (e) {
      if (e.status === 401 || e.status === 403 || e.status === 404) return fatal(e.status === 404 ? 'Watch party não encontrada.' : 'Link de acesso inválido ou expirado. Abra o telão pelo controle.');
      failures++; $('#tv-offline').hidden = false;
      next = Math.min(15000, 2000 * failures);
    }
    setTimeout(poll, next);
  }
  function fatal(msg) { const m = $('#tv-msg'); m.textContent = msg; m.hidden = false; }

  function render() {
    const d = data;
    document.documentElement.dataset.frente = d.match.front || 'esports';
    tv.dataset.frame = d.frame;
    // Transmissão: o iframe só é recriado quando a URL muda.
    if (d.stream !== frameUrl) {
      frameUrl = d.stream;
      const slot = $('#tv-frame-slot');
      slot.replaceChildren();
      if (frameUrl) {
        const f = document.createElement('iframe');
        f.src = frameUrl;
        f.title = 'Transmissão do jogo';
        f.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
        f.allowFullscreen = true;
        f.referrerPolicy = 'strict-origin-when-cross-origin';
        slot.append(f);
      }
    }
    $('#tv-wait').hidden = !!frameUrl;
    const label = M.matchLabel(d.match), score = d.match.score_furia != null && d.match.score_opp != null ? `${d.match.score_furia} × ${d.match.score_opp}` : '';
    $('#tv-venue').textContent = d.venue;
    $('#tv-match').textContent = label;
    $('#tv-score').textContent = score;
    $('#tv-count').textContent = d.checkins;
    $('#tv-count-label').textContent = d.checkins === 1 ? 'check-in presencial' : 'check-ins presenciais';
    $('#tv-faltam').textContent = d.faltam || '';
    if (qrUrl !== d.qr.url) {
      qrUrl = d.qr.url;
      const svg = QR.toSvg(qrUrl, { border: 1 });
      $('#tv-qr').innerHTML = svg; $('#tv-wait-qr').innerHTML = svg; $('#tv-bigqr-img').innerHTML = svg;
    }
    $('#tv-bigqr').hidden = !d.qr_big;
    if (!frameUrl) {
      $('#tv-wait-kicker').textContent = d.match.status === 'ao_vivo' ? 'Ao vivo' : tt('espera');
      $('#tv-wait-match').textContent = label;
      $('#tv-wall').innerHTML = d.messages.slice(0, 5).map((m) => `<li><b>${esc(m.name)}</b> ${esc(m.text)}</li>`).join('');
    }
    const first = !tickerList.length && d.messages.length;
    tickerList = d.messages;
    if (first) { clearTimeout(tickerT); ticker(); }
    raffle(d.raffle);
  }
  let qrUrl = null;

  // Contagem do próximo jogo na tela de espera (1 s).
  setInterval(() => {
    if (!data || frameUrl) return;
    const ms = Date.parse(data.match.start_utc) - now();
    const h = Math.floor(ms / 3600e3), m = Math.floor((ms % 3600e3) / 60e3), s = Math.floor((ms % 60e3) / 1000);
    $('#tv-wait-count').textContent = ms > 0 ? `${h ? `${h} h ` : ''}${String(m).padStart(2, '0')} min ${String(s).padStart(2, '0')} s` : '';
  }, 1000);

  // ---------- recados: um por vez, 8 s cada, só na faixa ----------
  let tickerList = [], tickerI = 0, tickerT = 0;
  function ticker() {
    const box = $('#tv-ticker');
    if (!tickerList.length) box.innerHTML = '';
    else {
      const m = tickerList[tickerI++ % tickerList.length];
      box.innerHTML = `<span class="in"><b>${esc(m.name)}</b>${esc(m.text)}</span>`;
    }
    tickerT = setTimeout(ticker, (data?.recado_tempo_s || 8) * 1000);
  }
  ticker();

  // ---------- reações: pequenas, agregadas ("🔥 x12"), subindo só dentro da faixa ----------
  function spawnReaction(r, i) {
    const box = $('#tv-reactions');
    if (!box.offsetParent) return;
    const el = document.createElement('span');
    el.className = 'tv-react';
    el.style.left = `${8 + ((i * 29 + Math.random() * 40) % 75)}%`;
    el.style.animationDelay = `${i * 0.25}s`;
    el.innerHTML = `${esc(r.emoji)}${r.n > 1 ? `<b>x${r.n}</b>` : ''}`;
    box.append(el);
    setTimeout(() => el.remove(), 4000 + i * 250);
  }

  // ---------- roleta ----------
  let wheel = null, wheelRaf = 0, current = null;
  function raffle(r) {
    const host = $('#tv-raffle');
    current = r;
    if (!r) { host.hidden = true; wheel = null; return; }
    host.hidden = false;
    $('#tv-prize').textContent = r.prize;
    $('#tv-sponsor').textContent = r.sponsor ? tt('oferecimento').replace('{parceiro}', r.sponsor) : '';
    if (!wheel || wheel.id !== r.id || wheel.spinAt !== r.spinAt) {
      const canvas = $('#tv-wheel');
      wheel = { id: r.id, spinAt: r.spinAt, canvas, ctx: canvas.getContext('2d'), size: 0, font: '', dom: '', last: null, tickAt: 0, labels: new Map() };
    }
    if (!wheelRaf) wheelRaf = requestAnimationFrame(frame);
  }
  function frame() {
    wheelRaf = 0;
    if (!current || !wheel) return;
    const v = Roleta.raffleWheel(current, now());
    if (!wheel.size) measure();
    if (wheel.size) drawWheel(v);
    wheelDom(v);
    wheelSound(v);
    wheelRaf = requestAnimationFrame(frame);
  }
  window.addEventListener('resize', () => { if (wheel) { wheel.size = 0; wheel.labels.clear(); } });
  function measure() {
    const box = wheel.canvas.parentElement, size = Math.floor(Math.min(box.clientWidth, box.clientHeight));
    if (!size) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    wheel.canvas.width = wheel.canvas.height = Math.round(size * dpr);
    wheel.size = size; wheel.dpr = dpr;
    wheel.font = getComputedStyle($('#tv-wheel-call')).fontFamily;
    const cs = getComputedStyle(document.documentElement);
    wheel.accent = cs.getPropertyValue('--accent').trim() || '#D7A76C';
    wheel.colors = ['#0A0A0B', wheel.accent, '#F5F1EA'];
    wheel.ink = ['#F5F1EA', '#0A0A0B', '#0A0A0B'];
  }
  const rgba = (hex, a) => { const n = parseInt(hex.replace('#', ''), 16); return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`; };
  // Fatias alternam preto / acento / branco; nomes radiais, em maiúsculas, encolhidos para caber e cortados com reticências.
  function drawWheel(v) {
    const { ctx, size, dpr } = wheel, c = size / 2, rimW = size * 0.035, R = c - rimW - size * 0.012, hub = size * 0.135;
    const total = v.weights.reduce((a, b) => a + b, 0) || 1, t = now() / 1000;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    const glow = ctx.createRadialGradient(c, c, R, c, c, c);
    glow.addColorStop(0, rgba(wheel.accent, v.phase === 'spin' ? 0.5 : 0.25)); glow.addColorStop(1, rgba(wheel.accent, 0));
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(c, c, c, 0, Math.PI * 2); ctx.fill();
    const pointerAt = Roleta.wheelSliceAt(v.weights, v.rotation);
    let acc = 0;
    v.names.forEach((name, j) => {
      const span = v.weights[j] / total * Math.PI * 2, a0 = -Math.PI / 2 + v.rotation + acc, a1 = a0 + span, color = wheelColor(v.slots[j], v.total);
      acc += span;
      if (span < 1e-4) return;
      ctx.beginPath(); ctx.moveTo(c, c); ctx.arc(c, c, R, a0, a1); ctx.closePath();
      ctx.fillStyle = wheel.colors[color]; ctx.fill();
      if (j === pointerAt && v.phase !== 'hype' && v.phase !== 'countdown') {
        ctx.fillStyle = v.phase === 'celebrate' || v.phase === 'board' ? `rgba(255, 255, 255, ${0.25 + 0.2 * Math.sin(t * 9)})` : 'rgba(255, 255, 255, .22)';
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(255, 255, 255, .25)'; ctx.lineWidth = Math.max(1, size * 0.002); ctx.stroke();
      const fontMax = Math.min(R * 0.085, span * R * 0.42), room = R * 0.9 - hub * 1.18;
      if (fontMax < 5) return;
      ctx.save();
      ctx.translate(c, c); ctx.rotate(a0 + span / 2);
      ctx.fillStyle = wheel.ink[color]; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      const { text, fs } = wheelLabel(name, fontMax, room);
      ctx.font = `800 ${fs}px ${wheel.font}`;
      ctx.fillText(text, R * 0.9, 0);
      ctx.restore();
    });
    // aro com luzes correndo (mais rápido no giro; todas piscando juntas no ganhador)
    ctx.beginPath(); ctx.arc(c, c, R + rimW / 2, 0, Math.PI * 2);
    ctx.lineWidth = rimW; ctx.strokeStyle = '#111114'; ctx.stroke();
    ctx.lineWidth = Math.max(2, size * 0.004); ctx.strokeStyle = wheel.accent;
    ctx.beginPath(); ctx.arc(c, c, R, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(c, c, R + rimW, 0, Math.PI * 2); ctx.stroke();
    const bulbs = 36, bulbR = rimW * 0.28, chase = v.phase === 'spin' ? t * (6 + v.speed * 2) : t * 3, party = v.phase === 'celebrate' || v.phase === 'board';
    for (let k = 0; k < bulbs; k++) {
      const a = k / bulbs * Math.PI * 2, on = party ? Math.floor(t * 4) % 2 === k % 2 : (k + Math.floor(chase)) % 3 === 0;
      const x = c + Math.cos(a) * (R + rimW / 2), y = c + Math.sin(a) * (R + rimW / 2);
      if (on) { ctx.beginPath(); ctx.arc(x, y, bulbR * 1.9, 0, Math.PI * 2); ctx.fillStyle = rgba(wheel.accent, 0.45); ctx.fill(); }
      ctx.beginPath(); ctx.arc(x, y, bulbR, 0, Math.PI * 2);
      ctx.fillStyle = on ? '#FFFFFF' : 'rgba(255, 255, 255, .3)';
      ctx.fill();
    }
    // centro, por baixo do ícone oficial da FURIA (a imagem não é recolorida nem cortada)
    ctx.beginPath(); ctx.arc(c, c, hub, 0, Math.PI * 2); ctx.fillStyle = '#0A0A0B'; ctx.fill();
    ctx.lineWidth = size * 0.012; ctx.strokeStyle = wheel.accent; ctx.stroke();
    ctx.lineWidth = size * 0.004; ctx.strokeStyle = '#F5F1EA'; ctx.beginPath(); ctx.arc(c, c, hub + size * 0.009, 0, Math.PI * 2); ctx.stroke();
  }
  function wheelLabel(name, fontMax, room) {
    const k = `${name}|${fontMax.toFixed(1)}|${Math.round(room)}`, cache = wheel.labels;
    if (cache.has(k)) return cache.get(k);
    const ctx = wheel.ctx, lab = String(name).toLocaleUpperCase('pt-BR');
    ctx.font = `800 ${fontMax}px ${wheel.font}`;
    let fs = fontMax, text = lab;
    const w = ctx.measureText(lab).width;
    if (w > room) {
      fs = Math.max(fontMax * 0.62, fontMax * room / w);
      ctx.font = `800 ${fs}px ${wheel.font}`;
      while (text.length > 1 && ctx.measureText(text).width > room) text = `${text.slice(0, -2).trimEnd()}…`;
    }
    if (cache.size > 2000) cache.clear();
    cache.set(k, { text, fs });
    return cache.get(k);
  }
  const wheelColor = (k, n) => (n > 1 && n % 3 === 1 && k === n - 1 ? 1 : k % 3);
  const CALL = { hype: 'Quem vai levar?', countdown: 'Prepara…', spin: 'Girando…', next: 'Vem mais!', celebrate: 'Parabéns!', board: 'Temos ganhador!' };
  function wheelDom(v) {
    const kick = v.phase === 'spin' ? -16 * Math.exp(-(performance.now() - wheel.tickAt) / 70) : 0;
    $('#tv-pointer').style.transform = `translateX(-50%) rotate(${kick.toFixed(1)}deg)`;
    const k = [v.phase, v.index, v.number, v.revealed].join('|');
    if (wheel.dom === k) return;
    wheel.dom = k;
    $('#tv-raffle').dataset.phase = v.phase;
    $('#tv-wheel-call').textContent = v.phase === 'board' && current.winners[0] ? current.winners[0].name : CALL[v.phase];
    $('#tv-wheel-n').textContent = `${current.poolCount} na roleta`;
    $('#tv-countdown').innerHTML = v.phase === 'countdown' ? `<span>${v.number}</span>` : '';
    $('#tv-celebrate').innerHTML = v.phase === 'celebrate' ? `<div class="tv-cele-card"><div class="tv-cele-label">Temos ganhador!</div>
      <div class="display tv-cele-name">${esc(v.winner.name)}</div><div class="tv-cele-prize">${esc(current.prize)}</div></div>` : '';
  }
  // Som só no telão, liberado por um clique (tela cheia ou o botão "Som da roleta"); sem Web Audio, segue em silêncio.
  function wheelAudio() {
    if (!unlocked || !soundOn) return null;
    if (audio === null) { try { const Ctx = window.AudioContext || window.webkitAudioContext; audio = Ctx ? new Ctx() : false; } catch { audio = false; } }
    if (audio && audio.state === 'suspended') audio.resume().catch(() => {});
    return audio || null;
  }
  function tone(ctx, { freq, at = 0, dur, gain, type = 'triangle' }) {
    const osc = ctx.createOscillator(), amp = ctx.createGain(), t0 = ctx.currentTime + at;
    osc.type = type; osc.frequency.setValueAtTime(freq, t0);
    amp.gain.setValueAtTime(0.0001, t0); amp.gain.exponentialRampToValueAtTime(gain, t0 + 0.006); amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(amp).connect(ctx.destination); osc.start(t0); osc.stop(t0 + dur + 0.02);
  }
  function wheelSound(v) {
    const last = wheel.last, slice = `${v.names.length}:${Roleta.wheelSliceAt(v.weights, v.rotation)}`;
    wheel.last = { phase: v.phase, index: v.index, slice };
    if (!last) return;
    const passed = v.phase === 'spin' && last.phase === 'spin' && last.index === v.index && last.slice !== slice, t = performance.now();
    if (passed && t - wheel.tickAt > 40) {
      wheel.tickAt = t;
      try { const ctx = wheelAudio(); if (ctx) tone(ctx, { freq: 1700, dur: 0.035, gain: 0.05, type: 'square' }); } catch {}
    }
    if (v.phase === 'celebrate' && last.phase === 'spin') {
      try { const ctx = wheelAudio(); if (ctx) [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => tone(ctx, { freq, at: i * 0.07, dur: 0.9 - i * 0.1, gain: 0.07 })); } catch {}
    }
  }

  poll();
})();
