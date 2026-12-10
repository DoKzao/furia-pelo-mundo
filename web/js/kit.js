// Kit do capitão (/kit/:slug) e relatório do local (/kit/:slug/relatorio). Tudo gerado no navegador.
// Acesso: o mesmo link do painel (token guardado neste aparelho) ou a sessão do admin.
(async function () {
  'use strict';
  const { $, esc, icon } = M;
  const cfg = await M.config();
  const main = $('#main');
  const [, , slug, mode] = location.pathname.split('/');
  const token = localStorage.getItem('mapa_host');
  const headers = token ? { 'X-Host-Token': token } : {};
  const qFront = new URLSearchParams(location.search).get('frente');

  let d;
  try { d = await M.api(mode === 'relatorio' ? `/api/kit/${encodeURIComponent(slug)}/relatorio` : `/api/kit/${encodeURIComponent(slug)}${qFront ? '?frente=' + encodeURIComponent(qFront) : ''}`, { headers }); }
  catch (e) {
    main.innerHTML = `<h1 data-tpl="Kit do {lider}"></h1><p class="err">${esc(e.message)}</p><p class="dim">Abra esta página pelo painel do local (ou entre no admin).</p>`;
    M.applyTerms(main);
    return;
  }
  const download = (name, href) => { const a = document.createElement('a'); a.href = href; a.download = name; document.body.append(a); a.click(); a.remove(); };
  const fmtLong = (iso) => new Date(iso).toLocaleString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit' });

  if (mode === 'relatorio') return renderReport();

  // A arte segue a frente do kit (tema e nome da unidade).
  M.frente = d.front;
  document.documentElement.dataset.frente = d.front;
  M.applyTerms();
  let matchId = d.next_id;
  const cur = () => d.matches.find((m) => m.id === matchId) || null;
  let light = false;
  const css = (k) => getComputedStyle(document.documentElement).getPropertyValue(k).trim();

  function render() {
    const m = cur();
    main.innerHTML = `
      <div class="no-print stack">
        <p class="dim small" data-tpl="Kit do {lider}"></p>
        <h1>${esc(d.venue.name)}</h1>
        ${d.fronts.length > 1 ? `<div class="seg" role="group" aria-label="Frente">${d.fronts.map((f) => `<a class="btn ghost" href="?frente=${f}" aria-pressed="${f === d.front}">${esc(cfg.frentes[f].nome)}</a>`).join('')}</div>` : ''}
        <label>Jogo<select id="k-m">${d.matches.map((x) => `<option value="${x.id}" ${x.id === matchId ? 'selected' : ''}>${esc(M.matchLabel(x))} · ${esc(M.fmtDate(x.start_utc))}</option>`).join('')}
          <option value="" ${matchId ? '' : 'selected'}>Sem jogo (só local e QR)</option></select></label>
        <div class="row">
          <button class="btn primary" type="button" id="k-print">Imprimir cartaz A4</button>
          <button class="btn ghost" type="button" id="k-story">Baixar arte de stories (PNG)</button>
          <button class="btn ghost" type="button" id="k-qrpng">QR em PNG</button>
          <button class="btn ghost" type="button" id="k-qrsvg">QR em SVG</button>
          <a class="btn ghost" href="/kit/${esc(slug)}/relatorio">Relatório do local</a>
        </div>
        <label class="check"><input type="checkbox" id="k-light" ${light ? 'checked' : ''}><span>Cartaz em fundo branco (gasta menos tinta)</span></label>
        <p class="small dim">Prévia do cartaz:</p>
      </div>
      <section class="poster${light ? ' light' : ''}" aria-label="Cartaz">
        <img class="poster-logo" src="/assets/furia-lockup.png" alt="FURIA">
        <p class="poster-product">${esc(M.t('produto'))}</p>
        <p class="poster-unit">${esc(M.t('unidade'))}</p>
        <h2 class="poster-venue">${esc(d.venue.name)}</h2>
        ${d.venue.nickname ? `<p class="poster-nick">${esc(d.venue.nickname)}</p>` : ''}
        ${m ? `<div class="poster-game"><p class="poster-vs">FURIA x ${esc(m.opponent)}</p><p>${esc(fmtLong(m.start_utc))}</p>${m.stage ? `<p class="small">${esc(m.stage)} · ${esc(m.championship)}</p>` : ''}</div>` : ''}
        <div class="poster-qr">${QR.toSvg(d.url, { border: 2 })}</div>
        <p class="poster-cta">${esc(M.tx('kit_cta'))}</p>
        <p class="poster-url">${esc(d.url.replace(/^https?:\/\//, ''))}</p>
      </section>`;
    M.applyTerms(main);
    $('#k-m').addEventListener('change', (e) => { matchId = e.target.value ? Number(e.target.value) : null; render(); });
    $('#k-print').addEventListener('click', () => window.print());
    $('#k-light').addEventListener('change', (e) => { light = e.target.checked; render(); });
    $('#k-story').addEventListener('click', story);
    $('#k-qrsvg').addEventListener('click', () => download(`qr-${slug}.svg`, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(QR.toSvg(d.url, { border: 4 }))));
    $('#k-qrpng').addEventListener('click', () => {
      const c = document.createElement('canvas'); c.width = c.height = 1024;
      drawQr(c.getContext('2d'), 0, 0, 1024, 4);
      download(`qr-${slug}.png`, c.toDataURL('image/png'));
    });
  }

  // QR desenhado módulo a módulo (fundo branco, módulos pretos).
  function drawQr(ctx, x, y, size, border) {
    const { size: n, modules } = QR.encode(d.url);
    const cell = size / (n + border * 2);
    ctx.fillStyle = '#fff'; ctx.fillRect(x, y, size, size);
    ctx.fillStyle = '#000';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (modules[r][c]) ctx.fillRect(Math.floor(x + (c + border) * cell), Math.floor(y + (r + border) * cell), Math.ceil(cell), Math.ceil(cell));
  }

  // Texto centralizado que encolhe até caber na largura.
  function fitText(ctx, text, y, maxW, size, weight, family, color) {
    let s = size;
    do { ctx.font = `${weight} ${s}px ${family}`; s -= 4; } while (ctx.measureText(text).width > maxW && s > 24);
    ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.fillText(text, 540, y);
  }

  // Stories 1080x1920: logo inteiro (proporção preservada, nada por cima), dados do jogo, QR e a chamada.
  function story() {
    const c = document.createElement('canvas'); c.width = 1080; c.height = 1920;
    const ctx = c.getContext('2d');
    const accent = css('--accent') || '#D7A76C', ink = css('--accent-ink') || '#0A0A0B';
    const disp = css('--font-display') || 'Impact, sans-serif', txt = css('--font-text') || 'sans-serif';
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 1080, 1920);
    const logo = new Image();
    logo.onload = () => {
      const w = 640, h = Math.round(w * logo.naturalHeight / logo.naturalWidth);
      ctx.drawImage(logo, (1080 - w) / 2, 110, w, h);
      let y = 110 + h + 90;
      fitText(ctx, M.t('produto').toUpperCase(), y, 960, 56, 700, txt, '#fff'); y += 90;
      ctx.fillStyle = accent; ctx.fillRect(140, y - 60, 800, 84);
      fitText(ctx, M.t('unidade').toUpperCase(), y, 760, 54, 800, disp, ink); y += 130;
      fitText(ctx, d.venue.name.toUpperCase(), y, 980, 104, 800, disp, '#fff'); y += 80;
      if (d.venue.nickname) { fitText(ctx, d.venue.nickname, y, 960, 52, 600, txt, '#B8B8C0'); y += 70; }
      const m = cur();
      if (m) {
        y += 30;
        fitText(ctx, `FURIA x ${m.opponent}`.toUpperCase(), y, 980, 88, 800, disp, '#fff'); y += 70;
        fitText(ctx, fmtLong(m.start_utc), y, 960, 46, 600, txt, '#fff'); y += 40;
      }
      const q = 560, qy = Math.max(y + 40, 1180);
      drawQr(ctx, (1080 - q) / 2, qy, q, 3);
      ctx.fillStyle = accent; ctx.fillRect(140, qy + q + 40, 800, 120);
      fitText(ctx, M.tx('kit_cta').toUpperCase(), qy + q + 125, 760, 72, 800, disp, ink);
      c.toBlob((blob) => { const u = URL.createObjectURL(blob); download(`stories-${slug}.png`, u); setTimeout(() => URL.revokeObjectURL(u), 5000); }, 'image/png');
    };
    logo.src = '/assets/furia-lockup.png';
  }

  // Relatório para o dono: só agregados, nenhum nome.
  function renderReport() {
    const hour = (h) => { if (!h) return '–'; const a = new Date(h.hour), b = new Date(a.getTime() + 3600e3); const f = (x) => x.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); return `${f(a)}–${f(b)} (${h.n})`; };
    const avg = (r) => (r.total ? `${String(r.avg).replace('.', ',')} (${M.plural(r.total, 'avaliação', 'avaliações')})` : '–');
    main.innerHTML = `
      <p class="dim small">Relatório do local · ${esc(new Date().toLocaleDateString('pt-BR'))}</p>
      <h1>${esc(d.venue.name)}</h1>
      <p class="dim">${esc(d.venue.city)}/${esc(d.venue.uf)}${d.venue.nickname ? ' · ' + esc(d.venue.nickname) : ''}</p>
      <p>Avaliação geral: <b>${avg(d.reviews)}</b></p>
      ${d.games.length ? `<table class="report"><thead><tr><th>Jogo</th><th class="num">Confirmados</th><th class="num">Check-ins</th><th>Pico de check-in</th><th>Avaliação</th></tr></thead><tbody>
        ${d.games.map((g) => `<tr><td>${esc(M.matchLabel(g))}<br><span class="small dim">${esc(M.fmtDate(g.start_utc))}</span></td><td class="num">${g.confirmed}</td><td class="num">${g.checkins}</td><td>${hour(g.peak)}</td><td>${avg(g.reviews)}</td></tr>`).join('')}
      </tbody></table>` : '<p class="dim">Nenhum jogo ainda.</p>'}
      <p class="small dim">Só números agregados: nenhum nome de ${esc(M.t('torcedor'))} aparece aqui. Horários no fuso deste aparelho.</p>
      <div class="row no-print"><button class="btn primary" type="button" id="r-print">Imprimir</button><a class="btn ghost" href="/kit/${esc(slug)}">Voltar ao kit</a></div>`;
    $('#r-print').addEventListener('click', () => window.print());
  }

  render();
})();
