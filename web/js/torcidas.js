// Lote 6D: duas entradas claras, "Criar minha comunidade" (do zero) e "Trazer minha comunidade" (já existe), com o mesmo fluxo de cadastro.
// Lote 6A: lista de {coletivos}. UM botão primário (criar); no fim, trazer uma que já existe e os grupos de WhatsApp.
// Lote 6C: "Cadastrar meu grupo" é o botão principal; resumo "Como virar {organizada}" no topo; chips de todos os jogos (0 apagado);
// resultados separados por estado (Nacional → UFs → Internacional); popup de apoio.
(async function () {
  'use strict';
  const { $, esc, icon } = M;
  await M.config();
  const main = $('#main');
  const low = (k) => M.t(k).toLowerCase();
  let filter = { organizada: false, tag: null, jogo: null };
  const mods = await M.api(M.withFront('/api/modalities'));

  main.innerHTML = `
    <h1 data-t="coletivos"></h1>
    <p class="dim">A ${esc(low('coletivo'))} é a gente: quem assiste junto, com nome, ${esc(M.t('lideres').toLowerCase())} e uma ${esc(M.t('toca_oficial'))} (uma ${esc(M.t('unidade'))}).</p>
    <div class="two-entries">
      <p><a class="btn primary" href="/comunidades/criar">${icon('plus')} Criar minha comunidade</a><span class="small dim">Do zero: você vira <span data-tpl="o {lider}"></span>.</span></p>
      <p><a class="btn ghost" href="/comunidades/trazer">${icon('group')} Trazer minha comunidade</a><span class="small dim">Já existe no WhatsApp ou no Discord.</span></p>
    </div>
    ${M.jornadaResumo()}
    <form id="flt" class="stack" role="search">
      <div class="chip-row" id="games" role="group" aria-label="Jogos"></div>
      <div class="chips" id="chips" role="group" aria-label="Filtro"></div>
      <label>Buscar<input name="q" type="search" placeholder="Nome ou cidade"></label>
    </form>
    <div id="list" class="stack" aria-live="polite"></div>
    <section class="stack" style="margin-top:2rem">
      <p><a class="btn ghost" href="/grupos">${icon('chat')} Grupos de WhatsApp</a></p>
      <p><a class="btn ghost support-btn" href="/apoiar" data-apoiar>${icon('heart')} ${esc(M.SUPPORT_TITLE)}</a></p>
    </section>`;
  M.applyTerms(main);
  M.bindSupport(main);

  const flt = $('#flt');
  let all = [], timer;
  function chips() {
    const tags = [...new Set(all.flatMap((c) => c.tags))].sort();
    const chip = (label, on, data) => `<button class="btn ghost" type="button" aria-pressed="${on}" ${data}>${esc(label)}</button>`;
    $('#chips').innerHTML = chip('Todas', !filter.organizada && !filter.tag, 'data-all') + chip(M.t('organizada'), filter.organizada && !filter.tag, 'data-org')
      + tags.map((t) => chip(t, filter.tag === t, `data-tag="${esc(t)}"`)).join('');
    $('#chips').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      filter = b.hasAttribute('data-org') ? { organizada: true, tag: null, jogo: filter.jogo } : b.dataset.tag ? { organizada: true, tag: b.dataset.tag, jogo: filter.jogo } : { organizada: false, tag: null, jogo: filter.jogo };
      load();
    }));
    // Lote 6C: todos os jogos da frente, com a contagem de {coletivos} de cada um (0 fica apagado).
    $('#games').innerHTML = M.modChips(mods, (id) => all.filter((c) => (c.games || []).includes(id)).length, filter.jogo);
    $('#games').querySelectorAll('[data-jogo]').forEach((b) => b.addEventListener('click', () => { filter.jogo = filter.jogo === b.dataset.jogo ? null : b.dataset.jogo; load(); }));
  }
  const cardHtml = (c) => `<a class="card stack" href="/comunidade/${esc(c.slug)}" style="text-decoration:none;color:inherit">
      <span class="row small">${M.tLevelOf(c)}${M.organizadaTag(c)}${M.bracoTag(c)}${M.atuacaoTags(c.fronts)}${(c.games || []).map((g) => { const md = mods.find((m) => m.id === g) || {}; return `<span class="tag game-tag" title="${esc(md.name || g)}" style="--game:${M.gameColor(g)}">${esc(M.gameShort(md) || g)}</span>`; }).join('')}${M.tagChips(c.tags)}${c.is_demo ? `<span class="tag">${esc(M.tx('demo_notice'))}</span>` : ''}</span>
      <h3>${esc(c.name)}</h3>
      <span class="small dim">${c.scope === 'nacional' ? 'Nacional' : c.scope === 'internacional' ? esc(M.countryName(c.country)) + (c.city ? ' · ' + esc(c.city) : '') : `${esc(c.city || '')}${c.uf ? (c.city ? '/' : '') + esc(c.uf) : ''}`} · ${c.seat ? M.seatText(c.seat, false) : `Sem ${esc(M.t('toca_oficial'))}`}${c.organizada && !c.members ? '' : ` · ${M.plural(c.members, 'membro', 'membros')}`}${c.parent ? ` · ${esc(M.t('braco').toLowerCase())} da ${esc(c.parent.name)}` : ''}</span>
    </a>`;
  async function load() {
    const qs = new URLSearchParams();
    const qv = flt.elements.q.value.trim();
    if (qv) qs.set('q', qv);
    if (filter.organizada) qs.set('organizada', '1');
    if (filter.tag) qs.set('tag', filter.tag);
    if (filter.jogo) qs.set('jogo', filter.jogo);
    const list = await M.api(M.withFront('/api/torcidas?' + qs));
    if (!filter.organizada && !qv && !filter.jogo) all = list;
    else if (!all.length) all = await M.api(M.withFront('/api/torcidas'));
    chips();
    $('#list').innerHTML = list.length ? M.bySections(list, (items) => items.map(cardHtml).join(''))
      : `<p class="dim">Nenhuma ${esc(low('coletivo'))} com esse filtro. Que tal <a href="/comunidades/criar">criar a sua</a>?</p>`;
  }
  flt.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 250); });
  flt.addEventListener('submit', (e) => { e.preventDefault(); load(); });

  load();
})();
