// /forum: lista única com chips de assunto, filtros por local / cidade / jogo (vindos da URL) e "Abrir tópico" fixo.
(async function () {
  'use strict';
  const { $, esc } = M;
  await M.config();
  const main = $('#main');
  const url = new URLSearchParams(location.search);
  const fan = M.fan.get();
  // Filtros de âncora vêm da URL (página do local, da cidade); "nome" é só o rótulo do chip.
  const anchor = url.get('local') ? { local: url.get('local') } : url.get('ibge') ? { uf: url.get('uf') || '', ibge: url.get('ibge') } : url.get('jogo') ? { jogo: url.get('jogo') } : null;
  const anchorName = url.get('nome') || '';
  let me = null;
  if (fan) me = await M.api(M.withFront('/api/me'), { headers: { 'X-Fan-Token': fan.token } }).catch(() => null);
  const state = { tag: M.forumCfg().tags.some((t) => t.id === url.get('tag')) ? url.get('tag') : '', mine: false, cursor: null };

  main.innerHTML = `
    <h1 data-t="forum"></h1>
    ${anchor ? `<p class="chips"><span class="tag accent">${esc(anchorName || 'Filtro')}</span><a class="small" href="/forum">Ver tudo</a></p>` : ''}
    <div class="chip-row" id="chips" role="group" aria-label="Assunto"></div>
    <div class="stack" id="list"></div>
    <p id="more"></p>
    <div class="fab-bar"><button class="btn primary" type="button" id="open">${M.icon('plus')} Abrir tópico</button></div>`;
  M.applyTerms(main);

  function chips() {
    const items = [['', 'Tudo'], ...M.forumCfg().tags.map((t) => [t.id, t.label])];
    $('#chips').innerHTML = items.map(([id, l]) => `<button class="btn ghost chip" type="button" data-tag="${esc(id)}" aria-pressed="${!state.mine && state.tag === id}">${esc(l)}</button>`).join('')
      + (me && me.ibge && !anchor ? `<button class="btn ghost chip" type="button" data-mine="1" aria-pressed="${state.mine}">Minha cidade</button>` : '');
    $('#chips').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.mine) { state.mine = !state.mine; state.tag = ''; } else { state.tag = b.dataset.tag; state.mine = false; }
      chips(); load(true);
    }));
  }

  async function load(reset) {
    if (reset) { state.cursor = null; $('#list').innerHTML = ''; }
    const qs = new URLSearchParams();
    if (state.tag) qs.set('tag', state.tag);
    if (anchor) for (const [k, v] of Object.entries(anchor)) qs.set(k, v);
    else if (state.mine) qs.set('ibge', me.ibge);
    if (state.cursor) qs.set('cursor', state.cursor);
    let r;
    try { r = await M.api(M.withFront('/api/forum?' + qs), { headers: M.writerHeaders() }); }
    catch (e) { $('#list').innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    if (reset && !r.topics.length) $('#list').innerHTML = '<p class="dim">Ainda não tem tópico aqui. Abra o primeiro.</p>';
    else $('#list').insertAdjacentHTML('beforeend', r.topics.map(M.topicCard).join(''));
    state.cursor = r.next_cursor;
    $('#more').innerHTML = r.next_cursor ? '<button class="btn ghost" type="button">Carregar mais</button>' : '';
    $('#more button')?.addEventListener('click', () => load(false));
  }

  $('#open').addEventListener('click', () => {
    // Filtrado por local ou cidade: o tópico novo já nasce ligado a eles.
    if (anchor?.local) return M.openTopicSheet({ venue: { slug: anchor.local, name: anchorName || anchor.local } });
    if (anchor?.ibge) return M.openTopicSheet({ city: { ibge: anchor.ibge, uf: anchor.uf, nome: anchorName } });
    M.openTopicSheet();
  });
  chips();
  load(true);
})();
