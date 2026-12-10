// Lote 6D: chips curtos (sigla) e lista agrupada por data.
// Lote 6C: eventos oficiais (jogos nas Tocas, cadastrados pelo admin) e eventos das {coletivos} (criados pelos {lideres}), por estado e jogo.
(async function () {
  'use strict';
  const { $, esc } = M;
  await M.config();
  const main = $('#main');
  const qs = new URLSearchParams(location.search);
  const st = { uf: qs.get('uf') || '', jogo: qs.get('jogo') || '', origem: qs.get('origem') || '' };
  const mods = await M.api(M.withFront('/api/modalities'));
  main.innerHTML = `
    <h1>Eventos</h1>
    <p class="dim small">Telões nas ${esc(M.t('unidades'))} e eventos das ${esc(M.t('coletivos').toLowerCase())}.</p>
    <div class="chip-row" id="games" role="group" aria-label="Jogos"></div>
    <div class="filters-row">
      <label>Estado<select id="f-uf"><option value="">Todos</option>${M.ufOptions()}</select></label>
      <label>Origem<select id="f-o"><option value="">Todos</option><option value="oficial">Oficiais</option><option value="torcida">${esc(M.fill('Das {coletivos}'))}</option></select></label>
    </div>
    <div id="list" class="stack" aria-live="polite"><p class="dim">Carregando…</p></div>`;
  $('#f-uf').value = st.uf; $('#f-o').value = st.origem;
  $('#f-uf').addEventListener('change', (e) => { st.uf = e.target.value; load(); });
  $('#f-o').addEventListener('change', (e) => { st.origem = e.target.value; load(); });
  let base = [];
  function games() {
    $('#games').innerHTML = M.modChips(mods, (id) => base.filter((e) => e.modality_id === id || (e.games || []).includes(id)).length, st.jogo);
    $('#games').querySelectorAll('[data-jogo]').forEach((b) => b.addEventListener('click', () => { st.jogo = st.jogo === b.dataset.jogo ? '' : b.dataset.jogo; load(); }));
  }
  async function load() {
    const p = new URLSearchParams(Object.entries(st).filter(([, v]) => v));
    history.replaceState(null, '', location.pathname + (p.toString() ? '?' + p : ''));
    const all = new URLSearchParams(Object.entries({ uf: st.uf, origem: st.origem }).filter(([, v]) => v));
    base = await M.api(M.withFront('/api/eventos?' + all));
    const list = st.jogo ? base.filter((e) => e.modality_id === st.jogo || (e.games || []).includes(st.jogo)) : base;
    games();
    // Lote 6D: lista agrupada por data (o dia vira o título), na ordem da agenda.
    const byDay = new Map();
    for (const e of list.slice().sort((a, b) => a.starts_at.localeCompare(b.starts_at))) {
      const k = new Date(e.starts_at).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
      byDay.set(k, [...(byDay.get(k) || []), e]);
    }
    $('#list').innerHTML = list.length ? [...byDay].map(([day, items]) => `<section class="stack day-section"><h2 class="section-title">${esc(day)} <span class="dim small">${items.length}</span></h2>${items.map(M.eventCard).join('')}</section>`).join('')
      : `<p class="dim">Nenhum evento com esse filtro. <a href="/comunidades">Crie um com a sua ${esc(M.t('coletivo').toLowerCase())}</a>.</p>`;
  }
  load();
})();
