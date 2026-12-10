// /caravanas: lista pública (filtro por UF e jogo) e proposta de quem já tem cadastro. Entra pendente; o admin aprova.
(async function () {
  'use strict';
  const { $, esc, icon } = M;
  await M.config();
  const main = $('#main');
  const qs = new URLSearchParams(location.search);
  const st = { uf: qs.get('uf') || '', match: qs.get('jogo') || '', mod: qs.get('modalidade') || '' };
  const { matches } = await M.api(M.withFront('/api/matches'));
  // Lote 6C: chips de todos os jogos da frente (0 apagado) e as caravanas criadas pelas {coletivos} (eventos do tipo caravana).
  const mods = await M.api(M.withFront('/api/modalities'));
  const open = matches.filter((m) => ['agendado', 'ao_vivo'].includes(m.status));

  main.innerHTML = `
    <p class="row small"><span class="tag accent">${esc(M.t('nome'))}</span></p>
    <h1>Caravanas</h1>
    <p class="card small">${esc(M.tx('caravan_notice'))}</p>
    <div class="chip-row" id="games" role="group" aria-label="Jogos"></div>
    <div class="filters-row">
      <label>UF de origem<select id="f-uf"><option value="">Todas</option>${M.ufOptions()}</select></label>
      <label>Jogo<select id="f-m"><option value="">Todos</option>${open.map((m) => `<option value="${m.id}">${esc(M.matchLabel(m))}</option>`).join('')}</select></label>
    </div>
    <div id="list" class="stack"></div>
    <h2>Propor caravana</h2>
    <div id="form"></div>`;
  $('#f-uf').value = st.uf; $('#f-m').value = st.match;
  $('#f-uf').addEventListener('change', (e) => { st.uf = e.target.value; load(); });
  $('#f-m').addEventListener('change', (e) => { st.match = e.target.value; load(); });

  async function load() {
    const p = new URLSearchParams();
    if (st.uf) p.set('uf', st.uf);
    if (st.match) p.set('match', st.match);
    const [all, evs] = await Promise.all([M.api(M.withFront('/api/caravans?' + p)),
      st.match ? Promise.resolve([]) : M.api(M.withFront('/api/eventos?origem=torcida&tipo=caravana' + (st.uf ? '&uf=' + encodeURIComponent(st.uf) : ''))).catch(() => [])]);
    const inMod = (id) => (k) => k.modality_id === id || (k.games || []).includes(id);
    $('#games').innerHTML = M.modChips(mods, (id) => all.filter(inMod(id)).length + evs.filter(inMod(id)).length, st.mod);
    $('#games').querySelectorAll('[data-jogo]').forEach((b) => b.addEventListener('click', () => { st.mod = st.mod === b.dataset.jogo ? '' : b.dataset.jogo; load(); }));
    const list = st.mod ? all.filter(inMod(st.mod)) : all, events = st.mod ? evs.filter(inMod(st.mod)) : evs;
    $('#list').innerHTML = (events.length ? `<h2>${esc(M.fill('Das {coletivos}'))}</h2>${events.map(M.eventCard).join('')}` : '')
      + (events.length && list.length ? '<h2>Propostas da torcida</h2>' : '') + (list.length ? list.map((k) => `<article class="card stack">
      <div class="small dim">${k.city_path ? `<a href="${esc(k.city_path)}">${esc(k.city)}/${esc(k.uf)}</a>` : `${esc(k.city)}/${esc(k.uf)}`}${k.match ? ' · ' + esc(M.matchLabel(k.match)) : ''}</div>
      <h3>${esc(k.destination)}</h3>
      <p>Saída ${esc(M.fmtDate(k.departure_at))} · ${esc(k.departure_point)}${k.seats ? ` · ${M.plural(k.seats, 'vaga', 'vagas')}` : ''}</p>
      ${k.notes ? `<p class="small dim">${esc(k.notes)}</p>` : ''}
      <p class="small">Organização: ${esc(k.organizer)}</p>
      ${k.contact_link ? `<p><a class="btn ghost" href="${esc(k.contact_link)}" target="_blank" rel="noopener noreferrer">${icon('chat')} Falar com quem organiza</a></p>` : ''}
    </article>`).join('') : events.length ? '' : '<p class="dim">Nenhuma caravana aprovada com esses filtros.</p>');
  }

  function form() {
    const fan = M.fan.get();
    if (!fan) { $('#form').innerHTML = '<p class="dim">Diga "Eu vou" em um local primeiro: a caravana usa o mesmo cadastro.</p><a class="btn ghost" href="/mapa">Ir para o mapa</a>'; return; }
    $('#form').innerHTML = `<form class="card stack" novalidate>
      <p>Propondo como <b>${esc(fan.first_name)}</b>.</p>
      <div class="row" style="flex-wrap:nowrap"><label style="flex:1">Cidade de origem<input name="city" required></label>
        <label style="width:6.5rem">UF<select name="uf">${M.ufOptions()}</select></label></div>
      <label>Jogo (opcional)<select name="match_id"><option value="">Sem jogo definido</option>${open.map((m) => `<option value="${m.id}">${esc(M.matchLabel(m))}</option>`).join('')}</select></label>
      <label>Ponto de saída<input name="departure_point" required maxlength="140"></label>
      <label>Data e hora de saída<input name="departure_at" type="datetime-local" required></label>
      <label>Destino<input name="destination" required maxlength="140" placeholder="local ou cidade do jogo"></label>
      <label>Vagas<input name="seats" type="number" min="1" max="1000"></label>
      <label>Observação<textarea name="notes" rows="2" maxlength="280"></textarea></label>
      <label class="check"><input type="checkbox" name="contact_public"><span>${esc(M.tx('caravan_contact_public'))}</span></label>
      <p class="small dim">${esc(M.tx('caravan_notice'))}</p>
      <button class="btn primary" type="submit">${icon('plus')} Enviar para aprovação</button>
      <p class="err" role="alert" hidden></p>
    </form>`;
    const f = $('#form form'), err = f.querySelector('.err');
    M.cityInput(f.city, f.uf);
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); err.hidden = true;
      const fd = new FormData(f);
      const dep = fd.get('departure_at') ? new Date(fd.get('departure_at')).toISOString() : '';
      try {
        await M.api('/api/caravans', { method: 'POST', headers: { 'X-Fan-Token': fan.token }, body: { frente: M.frente, city: fd.get('city'), uf: fd.get('uf'),
          match_id: fd.get('match_id') || null, departure_point: fd.get('departure_point'), departure_at: dep, destination: fd.get('destination'),
          seats: fd.get('seats') || null, notes: fd.get('notes'), contact_public: !!fd.get('contact_public') } });
        f.outerHTML = '<p class="ok" role="status">Caravana enviada! Ela aparece aqui depois de aprovada pela organização.</p>';
      } catch (ex) { if (ex.status === 401) M.fan.clear(); err.textContent = ex.message; err.hidden = false; }
    });
  }

  load(); form();
})();
