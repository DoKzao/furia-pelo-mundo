// Overlay: mapa do Brasil em SVG (br-ufs.geojson, sem tiles), um ponto por local com o jogo aberto,
// totais e top 5 cidades. Atualiza a cada 15 s. Só agregados.
(async function () {
  'use strict';
  const { $, esc } = M;
  await M.config();
  const params = new URLSearchParams(location.search);
  const jogo = /^\d+$/.test(params.get('jogo') || '') ? params.get('jogo') : '';
  $('#stage').classList.add(params.get('lado') === 'esq' ? 'lado-esq' : 'lado-dir');
  const SVGNS = 'http://www.w3.org/2000/svg';

  // Projeção equirretangular com correção do cosseno na latitude média, ajustada à caixa 1000x1000.
  // ?qr=1: QR de /perto da frente ativa, desenhado com a biblioteca local.
  if (params.get('qr') === '1') {
    const cfg = await M.config();
    const url = `${cfg.public_url}/perto?frente=${M.frente}`;
    $('#qr-img').innerHTML = QR.toSvg(url, { border: 2 });
    $('#qr-url').textContent = url.replace(/^https?:\/\//, '');
    $('#qr-box').hidden = false;
    $('#stage').classList.add('with-qr');
  }

  const geo = await M.api('/api/geo/br-ufs');
  const rings = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).flat();
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const f of geo.features) for (const ring of rings(f.geometry)) for (const [x, y] of ring) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const k = Math.cos((((minY + maxY) / 2) * Math.PI) / 180), PAD = 20;
  const scale = Math.min((1000 - 2 * PAD) / ((maxX - minX) * k), (1000 - 2 * PAD) / (maxY - minY));
  const offX = (1000 - (maxX - minX) * k * scale) / 2, offY = (1000 - (maxY - minY) * scale) / 2;
  const proj = (lng, lat) => [offX + (lng - minX) * k * scale, offY + (maxY - lat) * scale];
  for (const f of geo.features) {
    const d = rings(f.geometry).map((ring) => 'M' + ring.map(([x, y]) => proj(x, y).map((n) => n.toFixed(1)).join(',')).join('L') + 'Z').join('');
    const p = document.createElementNS(SVGNS, 'path');
    p.setAttribute('d', d);
    $('#ufs').append(p);
  }

  async function tick() {
    let r;
    try { r = await M.api(M.withFront('/api/overlay' + (jogo ? '?jogo=' + jogo : ''))); } catch { return; }
    const m = r.match;
    $('#m-champ').textContent = m ? `${m.modality} · ${m.championship}` : '';
    $('#m-name').textContent = m ? M.matchLabel(m) : 'Sem jogo agendado';
    $('#m-status').innerHTML = !m ? '' : m.status === 'ao_vivo' ? '<span class="live-tag">AO VIVO</span>'
      : m.status === 'encerrado' ? esc(m.result || 'Encerrado') : esc(M.fmtDate(m.start_utc));
    $('#n-conf').textContent = r.totals.confirmed.toLocaleString('pt-BR');
    $('#n-chk').textContent = r.totals.checkins.toLocaleString('pt-BR');
    // singular quando o número é 1 ("1 confirmado", "1 check-in")
    $('#n-conf').nextElementSibling.textContent = r.totals.confirmed === 1 ? 'confirmado' : 'confirmados';
    $('#n-chk').nextElementSibling.textContent = r.totals.checkins === 1 ? 'check-in' : 'check-ins';
    $('#n-venues').textContent = `${r.totals.venues} ${r.totals.venues === 1 ? M.t('unidade') : M.t('unidades')} em ${r.totals.cities} ${r.totals.cities === 1 ? 'cidade' : 'cidades'}`;
    $('#top').innerHTML = r.top_cities.map((c) => `<li><span>${esc(c.city)}/${esc(c.uf)}</span><b>${c.confirmed.toLocaleString('pt-BR')}</b></li>`).join('');
    const dots = $('#dots');
    dots.replaceChildren();
    for (const p of r.points.slice().sort((a, b) => b.confirmed - a.confirmed)) {
      const [x, y] = proj(p.lng, p.lat);
      const c = document.createElementNS(SVGNS, 'circle');
      c.setAttribute('cx', x.toFixed(1)); c.setAttribute('cy', y.toFixed(1));
      c.setAttribute('r', Math.min(40, 6 + Math.sqrt(p.confirmed) * 3).toFixed(1));
      c.setAttribute('class', 'dot' + (p.live ? ' live' : ''));
      dots.append(c);
    }
  }
  await tick();
  setInterval(tick, 15000);
})();
