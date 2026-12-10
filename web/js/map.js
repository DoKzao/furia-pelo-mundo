(async function () {
  'use strict';
  const { $, esc, icon } = M;
  const cfg = await M.config();
  M.frenteSwitch($('#frente-tabs'), true);
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#D7A76C';
  $('#near').innerHTML = `${icon('locate')} Achar perto de mim`;
  $('#add').innerHTML = `${icon('plus')} ${esc(M.fill('Cadastrar {unidade}'))}`;
  $('#l-caravanas').innerHTML = `${icon('route')} Caravanas`;
  $('#l-ranking').innerHTML = `${icon('trophy')} Ranking`;
  // Lote 6C: eventos (oficiais e das {coletivos}) e o popup "Tem um negócio e quer apoiar uma watch party?".
  $('#l-eventos').innerHTML = `${icon('calendar')} Eventos`;
  $('#l-apoiar').innerHTML = `${icon('heart')} ${esc(M.SUPPORT_TITLE)}`;
  M.bindSupport($('#more'));
  $('#l-indicar').innerHTML = `${M.typeIcon('bar')} ${esc(M.tx('indicar_titulo'))}`; // Lote 6G
  $('#m-groups').innerHTML = `${icon('group')} Grupos`;
  $('#l-temporadas').innerHTML = `${icon('trophy')} Temporadas`;
  $('#l-inicio').innerHTML = `${icon('flag')} Como funciona`;
  $('#l-ajuda').innerHTML = `${icon('chat')} Ajuda`;
  $('#lg-on').textContent = M.tx('online_legend');
  $('#lg-off').textContent = M.tx('offline_legend');
  // A legenda do mapa acompanha a altura do cartão do jogo (cresce com o botão Grupos e com a folha "Mais").
  const barEl = $('#next');
  if (barEl && 'ResizeObserver' in window) new ResizeObserver(() => document.documentElement.style.setProperty('--bar-h', barEl.offsetHeight + 'px')).observe(barEl);
  $('#l-perto').innerHTML = `${icon('locate')} Perto de mim`;
  $('#filters-open').innerHTML = icon('filter');
  $('#more-open').innerHTML = icon('plus');
  $('#filters-close').innerHTML = icon('close');

  // Cartão de baixo: tocar no jogo (ou no "+") expande os demais atalhos (menu "Mais").
  const setMore = (open) => {
    $('#more').hidden = !open;
    $('#next').classList.toggle('open', open);
    $('#m-toggle').setAttribute('aria-expanded', String(open));
    $('#more-open').setAttribute('aria-expanded', String(open));
    $('#more-open').setAttribute('aria-label', open ? 'Fechar menu' : 'Mais');
    $('#more-open').innerHTML = icon(open ? 'close' : 'plus');
  };
  const toggleMore = () => setMore($('#more').hidden);
  $('#m-toggle').addEventListener('click', toggleMore);
  $('#m-toggle').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleMore(); } });
  $('#more-open').addEventListener('click', toggleMore);
  // Filtros (jogo e modalidade) numa folha; um chip no cartão mostra o filtro ativo.
  const closeSheets = () => document.querySelectorAll('.sheet').forEach((s) => s.classList.add('closed'));
  $('#filters-open').addEventListener('click', () => { closeSheets(); setMore(false); $('#filters-sheet').classList.remove('closed'); $('#f-match').focus(); });
  $('#filters-close').addEventListener('click', () => { $('#filters-sheet').classList.add('closed'); $('#filters-open').focus(); });
  const showFilter = () => {
    const sel = $('#f-mod'), on = !!sel.value, label = on ? sel.selectedOptions[0].textContent.replace(/ · \d+$/, '') : '';
    $('#filter-chip').hidden = !on;
    $('#filter-chip').textContent = label;
    $('#filters-open').querySelector('.dot')?.remove();
    if (on) $('#filters-open').insertAdjacentHTML('beforeend', '<span class="dot" aria-hidden="true"></span>');
    $('#filters-open').setAttribute('aria-label', on ? `Filtros (ativo: ${label})` : 'Filtros');
  };

  const map = L.map('map', { zoomControl: false, attributionControl: true }).setView([-15.8, -50], 4);
  L.tileLayer(cfg.tile.url, { attribution: cfg.tile.attrib, maxZoom: 19 }).addTo(map);
  // O zoom ao tocar num agrupamento é feito à mão (mais abaixo), para respeitar a folga do topo e da faixa.
  const cluster = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 50, zoomToBoundsOnClick: false });
  map.addLayer(cluster);

  let matches = [], current = null, venues = [], tick;
  // Lote 6D: "Só Online" (chip na faixa de baixo), ligado por padrão quando houver ao menos 1 Toca Online. Depois, quem manda é a pessoa.
  let onlyOnline = null;
  const qs0 = new URLSearchParams(location.search);
  const setOnlyLabel = () => { $('#only-online').setAttribute('aria-pressed', String(!!onlyOnline)); };
  $('#only-online').addEventListener('click', () => { onlyOnline = !onlyOnline; setOnlyLabel(); drawVenues(); });

  // O mapa ocupa a tela inteira, mas a barra de cima, o cartão do jogo e a navegação cobrem parte dele.
  // Todo enquadramento usa essa folga, medida no DOM, para nenhum marcador nascer escondido atrás deles.
  const framePad = () => {
    const vis = (sel) => { const e = $(sel); return e && e.getClientRects().length ? e.getBoundingClientRect() : null; };
    const top = Math.max(0, ...['.map-head'].map((sel) => vis(sel)?.bottom || 0));
    const firstBottom = Math.min(window.innerHeight, ...['.bar', '.tabbar'].map((sel) => vis(sel)?.top ?? window.innerHeight));
    const bottom = window.innerHeight - firstBottom;
    return { paddingTopLeft: [24, Math.round(top) + 24], paddingBottomRight: [24, Math.round(bottom) + 24] };
  };
  let framed = false;
  // Tocar num agrupamento: enquadra os locais dele na área livre. Em tela baixa a folga pode não deixar aproximar;
  // nesse caso aproxima um nível, pondo o agrupamento no centro da área livre (senão o toque não faria nada).
  cluster.on('clusterclick', (e) => {
    const pad = framePad(), z = map.getZoom(), size = map.getSize();
    const tl = L.point(pad.paddingTopLeft), br = L.point(pad.paddingBottomRight);
    const target = Math.min(map.getBoundsZoom(e.layer.getBounds(), false, tl.add(br)), map.getMaxZoom());
    if (target > z) { map.fitBounds(e.layer.getBounds(), pad); return; }
    const freeCenter = L.point(size.x / 2, (tl.y + size.y - br.y) / 2);
    const centerPx = map.project(e.latlng, z + 1).subtract(freeCenter.subtract(size.divideBy(2)));
    map.setView(map.unproject(centerPx, z + 1), z + 1);
  });

  // Camada de torcedores: pinos aproximados (1 a 3 km do centro da cidade), só de quem escolheu aparecer.
  const pinLayer = L.layerGroup().addTo(map);
  const renderer = L.canvas({ padding: 0.5 });
  const pinsBtn = $('#pins-toggle');
  const setPinsLabel = () => { pinsBtn.innerHTML = `${icon('group')} Pinos da torcida: ${map.hasLayer(pinLayer) ? 'sim' : 'não'}`; pinsBtn.setAttribute('aria-pressed', String(map.hasLayer(pinLayer))); };
  async function loadPins() {
    const pins = await M.api('/api/pins');
    pinLayer.clearLayers();
    for (const p of pins) L.circleMarker([p.lat, p.lng], { renderer, radius: 3, stroke: false, fillColor: accent, fillOpacity: 0.8, interactive: false }).addTo(pinLayer);
  }
  pinsBtn.addEventListener('click', () => { map.hasLayer(pinLayer) ? map.removeLayer(pinLayer) : map.addLayer(pinLayer); setPinsLabel(); });
  setPinsLabel();
  loadPins();

  // Camada de caravanas (Lote 4C): desligada por padrão; marcador quadrado girado, diferente do de local.
  const carLayer = L.layerGroup();
  const carBtn = $('#caravans-toggle');
  const setCarLabel = () => { carBtn.innerHTML = `${icon('route')} Caravanas no mapa: ${map.hasLayer(carLayer) ? 'sim' : 'não'}`; carBtn.setAttribute('aria-pressed', String(map.hasLayer(carLayer))); };
  async function loadCaravans() {
    const list = await M.api(M.withFront('/api/caravans'));
    carLayer.clearLayers();
    for (const k of list) {
      const ic = L.divIcon({ className: '', html: '<div class="caravan-pin"></div>', iconSize: [24, 24], iconAnchor: [12, 12] });
      L.marker([k.lat, k.lng], { icon: ic, title: `Caravana de ${k.city}`, alt: `Caravana de ${k.city}`, keyboard: true })
        .bindPopup(`<b>Caravana de ${esc(k.city)}/${esc(k.uf)}</b><br>${esc(k.destination)}<br>${esc(M.fmtDate(k.departure_at))}<br><a href="/caravanas?uf=${esc(k.uf)}">Ver caravanas</a>`).addTo(carLayer);
    }
  }
  carBtn.addEventListener('click', async () => {
    if (map.hasLayer(carLayer)) map.removeLayer(carLayer);
    else { await loadCaravans().catch(() => {}); map.addLayer(carLayer); }
    setCarLabel();
  });
  setCarLabel();

  async function loadMatches() {
    const mod = $('#f-mod').value;
    const r = await M.api(M.withFront('/api/matches' + (mod ? '?modality=' + encodeURIComponent(mod) : '')));
    matches = r.matches.filter((m) => m.status !== 'cancelado');
    current = r.next || matches[matches.length - 1] || null;
    $('#f-match').innerHTML = matches.map((m) => `<option value="${m.id}">${esc(M.matchLabel(m))}</option>`).join('');
    if (current) $('#f-match').value = current.id;
  }

  function renderBar() {
    clearInterval(tick);
    // Frente sem calendário (futebol no início): estado vazio com cadastro e voto.
    const empty = !matches.length;
    $('#empty-front').hidden = !empty;
    if (empty) {
      $('#empty-front').innerHTML = `<p class="display" style="font-size:1.6rem">${esc(M.tx('calendar_soon'))}</p>
        <p class="dim small">${esc(M.t('nome'))}</p>
        <div class="stack"><a class="btn primary" style="width:100%" href="/cadastrar">${icon('plus')} ${esc(M.fill('Cadastrar {unidade}'))}</a>
        <button class="btn ghost" type="button" id="empty-vote">${esc(M.tx('vote_title'))}</button></div>`;
      $('#empty-vote').addEventListener('click', () => M.openVote());
    }
    if (!current) { $('#m-champ').textContent = ''; $('#m-date').textContent = ''; $('#m-name').textContent = empty ? M.tx('calendar_soon') : 'Sem jogos agendados'; $('#m-count').textContent = ''; return; }
    $('#m-name').textContent = `FURIA x ${current.opponent}`;
    $('#m-name').title = M.matchLabel(current);
    $('#m-champ').textContent = `${current.modality} · ${current.championship} · ${M.matchLabel(current)}`;
    $('#m-date').textContent = M.fmtDate(current.start_utc) + (current.best_of ? ' · ' + current.best_of : '');
    const upd = () => {
      if (current.status === 'ao_vivo') $('#m-count').innerHTML = '<span class="tag live">Ao vivo</span>';
      else if (current.status === 'encerrado') $('#m-count').textContent = current.result || 'Encerrado';
      else if (new Date(current.start_utc) <= Date.now()) $('#m-count').textContent = 'Começou';
      else $('#m-count').textContent = M.countdown(current.start_utc);
    };
    upd(); tick = setInterval(upd, 1000);
    // Lote 6B-1: "Grupos" no cartão do jogo; com grupo deste confronto, já abre filtrado nele.
    const shown = current;
    M.api(M.withFront('/api/groups?partida=' + current.id)).then((list) => {
      if (current !== shown) return;
      $('#m-groups').href = list.length ? `/grupos?partida=${current.id}` : '/grupos';
      $('#m-groups').innerHTML = `${icon('group')} ${list.length ? 'Grupos deste jogo' : 'Grupos'}`;
    }).catch(() => {});
  }

  async function loadVenues() {
    venues = await M.api(M.withFront('/api/venues' + (current ? '?match=' + current.id : '')));
    const st = await M.api(M.withFront('/api/stats' + (current ? '?match=' + current.id : '')));
    $('#total').textContent = st.total.toLocaleString('pt-BR');
    $('#total-label').textContent = st.total === 1 ? 'confirmado' : 'confirmados';
    $('#total').parentElement.title = 'Confirmados no país';
    if (onlyOnline === null) { onlyOnline = venues.some((v) => v.online); setOnlyLabel(); }
    $('#only-online').hidden = !venues.some((v) => v.online);
    drawVenues();
  }
  // Pino Online: cheio na cor da frente, com ponto verde. Offline: acinzentado (mesmo formato). O nome no title diz o estado (não só a cor).
  function drawVenues() {
    cluster.clearLayers();
    const shown = onlyOnline ? venues.filter((v) => v.online) : venues;
    for (const v of shown) {
      // Local que ainda não confirmou o jogo escolhido continua no mapa, com marcador vazado ("offline").
      const off = current && v.open === false;
      const ic = L.divIcon({ className: '', html: `<div class="pin${v.online ? ' online' : ' offline'}${v.live ? ' live' : ''}${v.is_demo ? ' demo' : ''}${off ? ' off' : ''}"></div>`, iconSize: [28, 28], iconAnchor: [14, 14] });
      const state = v.online ? 'Online' : 'Offline';
      const mk = L.marker([v.lat, v.lng], { icon: ic, title: off ? `${v.name} · ${state} (ainda não confirmou este jogo)` : `${v.name} · ${state}`, alt: `${v.name} · ${state}`, keyboard: true });
      mk.on('click', () => openVenue(v));
      cluster.addLayer(mk);
    }
    // Só no primeiro carregamento: depois disso quem manda no enquadramento é o torcedor.
    if (!framed && shown.length) {
      framed = true;
      const want = qs0.get('toca') && venues.find((v) => v.slug === qs0.get('toca'));
      if (want) { map.setView([want.lat, want.lng], 14, { animate: false }); openVenue(want); }
      else map.fitBounds(L.latLngBounds(shown.map((v) => [v.lat, v.lng])), { ...framePad(), maxZoom: 12, animate: false });
    }
  }

  // Folha do local (Lote 6D): nome, tipo com ícone, Online/Offline com o próximo jogo, UM botão principal ("Eu vou") e o menu "Mais"
  // (rota, compartilhar, página e o resto). Sem "Eu vou" repetido.
  function openVenue(v) {
    closeSheets(); setMore(false);
    const sh = $('#venue-sheet');
    const cap = v.capacity ? ` de ${v.capacity}` : '';
    const route = `https://www.google.com/maps/dir/?api=1&destination=${v.lat},${v.lng}`;
    const off = current && v.open === false; // no mapa, mas sem confirmar este jogo: sem presença, agenda nem palpite ligado ao local
    // "Eu vou" vale para o jogo escolhido no mapa. Local que não confirmou esse jogo não tem botão de presença aqui: o principal
    // vira "Ver página" (lá aparecem os jogos que ele confirmou).
    const canPredict = !off && current && current.status === 'agendado' && new Date(current.start_utc) > Date.now();
    sh.innerHTML = `
      <button class="btn close" type="button" aria-label="Fechar">${icon('close')}</button>
      <h2 class="venue-name sheet-title" id="v-name">${esc(v.name)}</h2>
      <p class="dim type-line">${M.typeIcon(v.type)} ${esc(M.typeLabel(v.type))} · ${esc(v.city)}/${esc(v.uf)}</p>
      ${M.onlineLine(v)}
      ${M.seatLine(v.torcidas)}
      <div class="chips">${v.live ? '<span class="tag live">Ao vivo</span>' : ''}${off ? '<span class="tag">Sem confirmação para este jogo</span>' : current ? `<span class="tag accent">${v.confirmed}${cap} ${v.confirmed === 1 ? 'confirmado' : 'confirmados'}</span>` : ''}${M.levelTag(v.level)}${v.badge !== 'nenhum' ? `<span class="tag accent">${esc(v.badge)}</span>` : ''}${v.founder ? M.founderTag() : ''}${v.is_demo ? `<span class="tag">${esc(M.tx('demo_notice'))}</span>` : ''}</div>
      ${M.sponsorLine(v.sponsor)}
      ${M.partnerHtml(v.partner)}
      ${current && !off ? `<p class="primary-row" style="margin-top:16px"><button class="btn primary" id="v-rsvp" type="button">${icon('check')} Eu vou</button></p>`
        : `<p class="primary-row" style="margin-top:16px"><a class="btn primary" href="/toca/${esc(v.slug)}">${icon('pin')} Ver página</a></p>`}
      <details class="more-menu"><summary class="btn ghost">${icon('more')} Mais</summary>
      <nav class="sub-actions" aria-label="Mais ações">
        <a class="btn ghost" href="${route}" target="_blank" rel="noopener">${icon('route')} Rota</a>
        <button class="btn ghost" id="v-share" type="button">${icon('share')} Compartilhar</button>
        ${current && !off ? `<a class="btn ghost" href="/toca/${esc(v.slug)}">${icon('pin')} Ver página</a>` : ''}
        ${v.group_link ? `<a class="btn ghost" href="${esc(v.group_link)}" target="_blank" rel="noopener noreferrer">${icon(v.group_community ? 'chats' : 'group')} ${v.group_community ? 'Entrar na comunidade' : 'Entrar no grupo'}</a>` : ''}
        ${v.host_contact ? `<a class="btn ghost" href="/falar/${esc(v.slug)}" target="_blank" rel="noopener noreferrer">${icon('chat')} ${esc(M.fill('Falar com o {lider}'))}</a>` : ''}
        ${current && !off ? `<a class="btn ghost" href="/agenda/${current.id}.ics?local=${esc(v.slug)}">${icon('calendar')} Agenda</a>` : ''}
        ${canPredict ? `<button class="btn ghost" id="v-predict" type="button">${icon('flag')} Dar palpite</button>` : ''}
      </nav></details>`;
    sh.classList.remove('closed');
    sh.querySelector('.close').addEventListener('click', () => sh.classList.add('closed'));
    sh.querySelector('#v-rsvp')?.addEventListener('click', () => {
      sh.classList.add('closed');
      M.openRsvp({ venue: v.slug, venueName: v.name, match: current, onDone: loadVenues });
    });
    sh.querySelector('#v-share').addEventListener('click', async (e) => {
      const fan = M.fan.get();
      const url = `${location.origin}/toca/${v.slug}${fan?.invite_code ? '?convite=' + fan.invite_code : ''}`;
      try { if (navigator.share) await navigator.share({ title: v.name, text: `Vem assistir a FURIA comigo: ${v.name}`, url }); else { await navigator.clipboard.writeText(url); e.currentTarget.textContent = 'Link copiado'; } } catch {}
    });
    sh.querySelector('#v-predict')?.addEventListener('click', () => { sh.classList.add('closed'); M.openPredict({ match: current }); });
    sh.querySelector('.close').focus();
  }

  $('#near').addEventListener('click', () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition((pos) => {
      const here = L.latLng(pos.coords.latitude, pos.coords.longitude);
      // "Perto de mim" prefere quem já confirmou o jogo; se ninguém confirmou, vale o local mais próximo.
      const pool = venues.some((v) => v.online) ? venues.filter((v) => v.online) : venues.some((v) => v.open !== false) ? venues.filter((v) => v.open !== false) : venues;
      const nearest = pool.slice().sort((a, b) => here.distanceTo([a.lat, a.lng]) - here.distanceTo([b.lat, b.lng]))[0];
      if (nearest) map.fitBounds(L.latLngBounds([here, [nearest.lat, nearest.lng]]), { ...framePad(), maxZoom: 14 });
      else map.fitBounds(here.toBounds(20000), { ...framePad(), maxZoom: 11 });
      // Lote 6G: nenhuma Toca a até 50 km: convite para indicar um bar.
      if (!nearest || here.distanceTo([nearest.lat, nearest.lng]) > 50000) nearNone();
    }, () => alert('Não foi possível obter sua localização.'), { enableHighAccuracy: false, timeout: 10000 });
  });

  function nearNone() {
    let el = $('#near-none');
    if (!el) {
      el = Object.assign(document.createElement('div'), { id: 'near-none', className: 'card stack near-none' });
      el.setAttribute('role', 'status');
      el.innerHTML = `<button class="btn close" type="button" aria-label="Fechar">${icon('close')}</button>
        <p><b>${esc(M.fill('Nenhuma {unidade} perto de você ainda.'))}</b> ${esc(M.tx('indicar_intro'))}</p>
        <a class="btn primary" href="/indicar-bar">${M.typeIcon('bar')} ${esc(M.tx('indicar_titulo'))}</a>`;
      el.querySelector('.close').addEventListener('click', () => el.remove());
      document.body.append(el);
    }
    el.querySelector('a').focus();
  }
  // Lote 6G: agregado público das indicações ("N bares indicados em <cidade>", só com 3+), no centro do município.
  const tipLayer = L.layerGroup().addTo(map);
  M.api(M.withFront('/api/indicar-bar/cidades')).then((list) => list.filter((c) => c.lat != null).forEach((c) => {
    const label = `${M.plural(c.bares, 'bar indicado', 'bares indicados')} em ${c.city}/${c.uf}`;
    const ic = L.divIcon({ className: '', html: `<div class="tip-pin">${c.bares}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] });
    L.marker([c.lat, c.lng], { icon: ic, title: label, alt: label, keyboard: true })
      .bindPopup(`<p>${esc(label)}</p><a href="/indicar-bar">${esc(M.tx('indicar_titulo'))}</a>`).addTo(tipLayer);
  })).catch(() => {});

  const mods = await M.api(M.withFront('/api/modalities'));
  // Lote 6C: todas as modalidades ativas da frente, mesmo sem jogo marcado (aparece "· 0").
  $('#f-mod').insertAdjacentHTML('beforeend', mods.map((m) => `<option value="${esc(m.id)}">${esc(m.name)} · ${m.open_matches ?? 0}</option>`).join(''));
  // Lote 6D: filtro de jogos em chips curtos (sigla + jogos em aberto), quebrando linha; o select escondido guarda o valor.
  const modChips = () => {
    $('#f-mod-chips').innerHTML = M.modChips(mods, (id) => mods.find((m) => m.id === id).open_matches ?? 0, $('#f-mod').value);
    $('#f-mod-chips').querySelectorAll('[data-jogo]').forEach((b) => b.addEventListener('click', () => {
      $('#f-mod').value = $('#f-mod').value === b.dataset.jogo ? '' : b.dataset.jogo;
      $('#f-mod').dispatchEvent(new Event('change')); modChips();
    }));
  };
  modChips();
  $('#f-mod').addEventListener('change', async () => { showFilter(); await loadMatches(); renderBar(); loadVenues(); });
  $('#f-match').addEventListener('change', () => {
    current = matches.find((m) => String(m.id) === $('#f-match').value) || null;
    renderBar(); loadVenues();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeSheets(); setMore(false); } });

  await loadMatches();
  // Link antigo/novo com ?jogo=<id>: abre o mapa nesse jogo.
  if (qs0.get('jogo') && matches.some((m) => String(m.id) === qs0.get('jogo'))) { current = matches.find((m) => String(m.id) === qs0.get('jogo')); $('#f-match').value = current.id; }
  renderBar();
  await loadVenues();
  if (qs0.get('perto') === '1') $('#near').click(); // "Achar watch party perto de mim" da página de entrada
  setInterval(loadVenues, 60000);
})();
