// /perto: entrada pela transmissão. Localização só depois do toque, ou busca de cidade.
(async function () {
  'use strict';
  const { $, esc, icon } = M;
  await M.config();
  const main = $('#main');
  main.innerHTML = `
    <h1>Ache o local mais perto de você</h1>
    <p class="dim">${esc(M.t('nome'))}</p>
    <div class="stack">
      <button class="btn primary" id="loc" type="button">${icon('locate')} Usar minha localização</button>
      <form id="cf" class="stack" role="search">
        <div class="row" style="flex-wrap:nowrap">
          <label style="flex:1">Ou busque sua cidade<input name="city" required></label>
          <label style="width:6.5rem">UF<select name="uf">${M.ufOptions()}</select></label>
        </div>
        <button class="btn ghost" type="submit">Buscar</button>
      </form>
    </div>
    <div id="out" class="stack" aria-live="polite"></div>`;

  const out = $('#out'), cf = $('#cf');
  let picked = null;
  M.cityInput(cf.city, cf.uf, (c) => { picked = c; search(c.lat, c.lng); });

  async function search(lat, lng) {
    out.innerHTML = '<p class="dim">Procurando…</p>';
    let r;
    try { r = await M.api(M.withFront(`/api/perto?lat=${lat}&lng=${lng}`)); } catch (e) { out.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    const m = r.match;
    const cityLink = r.city ? `<p><a href="${esc(r.city.path)}">Ver a página de ${esc(r.city.nome)}/${esc(r.city.uf)}</a></p>` : '';
    const fallback = `
      <p>Ainda não tem ${esc(M.t('unidade'))} Online ${r.city ? 'perto de ' + esc(r.city.nome) : 'a menos de ' + r.max_km + ' km'}. Conhece um bar? Indique.</p>
      <div class="stack">
        <button class="btn primary" id="vote" type="button">${esc(M.tx('vote_title'))}</button>
        <a class="btn ghost" href="/cadastrar">${icon('plus')} ${esc(M.fill('Cadastrar {unidade}'))}</a>
      </div>`;
    out.innerHTML = `
      ${m ? `<div class="card"><div class="small dim">${esc(m.modality)} · ${esc(m.championship)}</div><h2>${esc(M.matchLabel(m))}</h2><p class="dim">${esc(M.fmtDate(m.start_utc))}</p></div>`
        : `<p class="card display" style="font-size:1.4rem">${esc(M.tx('calendar_soon'))}</p>`}
      ${r.venues.length ? `<ol class="near-list">${r.venues.map((v) => `
        <li class="card stack">
          <h3><a href="/toca/${esc(v.slug)}">${esc(v.name)}</a></h3>
          ${M.onlineLine(v)}
          <p class="dim">${M.typeIcon(v.type)} ${esc(v.city)}/${esc(v.uf)} · ${v.distance_km.toLocaleString('pt-BR')} km · <b>${v.confirmed}</b> ${v.confirmed === 1 ? 'confirmado' : 'confirmados'}</p>
          <div class="row"><button class="btn primary" type="button" data-v="${esc(v.slug)}" data-n="${esc(v.name)}">${icon('check')} Eu vou</button></div>
        </li>`).join('')}</ol>` : fallback}
      ${cityLink}`;
    out.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () =>
      M.openRsvp({ venue: b.dataset.v, venueName: b.dataset.n, match: m, onDone: () => setTimeout(() => search(lat, lng), 1500) })));
    $('#vote')?.addEventListener('click', () => M.openVote({ city: r.city }));
  }

  $('#loc').addEventListener('click', () => {
    if (!navigator.geolocation) { out.innerHTML = '<p class="err">Este aparelho não informa a localização. Busque sua cidade.</p>'; return; }
    navigator.geolocation.getCurrentPosition((pos) => search(pos.coords.latitude, pos.coords.longitude),
      () => { out.innerHTML = '<p class="err">Não foi possível obter sua localização. Busque sua cidade.</p>'; }, { enableHighAccuracy: false, timeout: 10000 });
  });
  cf.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = cf.city.value.trim();
    const c = picked && picked.nome === name ? picked
      : (await M.api('/api/municipios?q=' + encodeURIComponent(name))).find((x) => x.nome.toLowerCase() === name.toLowerCase() && x.uf === cf.uf.value);
    if (!c) { out.innerHTML = '<p class="err">Escolha a cidade na lista de sugestões.</p>'; return; }
    search(c.lat, c.lng);
  });
})();
