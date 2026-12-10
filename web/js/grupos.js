(async function () {
  'use strict';
  // Lote 6B-1: grupos de WhatsApp em evidência. Recortes (jogo, estado, cidade, idioma, {coletivo}, evento) com índice, tags,
  // cartões com série ("N grupos · M pessoas", um "Entrar" só) e "Indicar meu grupo" no fim. Endereço com filtro dá para colar.
  // Lote 6C: mosaico (padrão) ou lista, com a escolha guardada no aparelho; seções por estado (Nacional → UFs → Internacional);
  // chips de TODOS os jogos da frente (com 0 apagado); "Cadastrar meu grupo" como botão principal; popup de apoio no rodapé.
  const { $, esc, icon } = M;
  const cfg = await M.config();
  const main = $('#main');
  const TYPES = { jogo: 'Jogo', regiao: 'Região', idioma: 'Idioma', torcida: M.t('coletivo'), evento: 'Evento', comunidade: M.tx('wa_comunidade') };
  const LANGS = M.LANGS;
  const KEYS = ['jogo', 'uf', 'cidade', 'idioma', 'torcida', 'tag', 'tipo', 'partida', 'q'];
  const allMods = await M.api(M.withFront('/api/modalities'));
  let mods = allMods;

  main.innerHTML = `
    <h1>Grupos de WhatsApp</h1>
    <p class="g-total" id="total" aria-live="polite"></p>
    <p class="dim">Entre em quantos grupos quiser: por jogo, pela sua cidade e pelos eventos.</p>
    <p class="row"><a class="btn primary" href="/grupos/cadastrar">${icon('plus')} Divulgar meu grupo</a><a class="btn ghost" href="/comunidades/criar">${icon('group')} Criar minha comunidade</a></p>
    <form id="flt" role="search"><label>Buscar<input name="q" type="search" placeholder="Nome, cidade ou assunto"></label></form>
    <div class="chip-row" id="games" role="group" aria-label="Jogos"></div>
    <div class="chip-row" id="cuts" role="group" aria-label="Recortes"></div>
    <div class="row" style="justify-content:space-between;align-items:center">
      <span class="small dim" id="count" aria-live="polite"></span>
      <div class="view-toggle" role="group" aria-label="Ver como"><button class="btn" type="button" data-view="mosaico">Mosaico</button><button class="btn" type="button" data-view="lista">Lista</button></div>
    </div>
    <div id="idx" class="idx" hidden></div>
    <div id="note" class="card filter-note" hidden></div>
    <div id="list" class="stack" aria-live="polite"><p class="dim">Carregando…</p></div>
    <p>${M.supportLink()}</p>`;
  M.bindSupport(main);
  M.applyTerms(main);

  // Filtro vem do endereço (?jogo=cs2, ?uf=SP, ?cidade=Campinas&uf=SP, ?idioma=en, ?torcida=<slug>, ?tag=<tag>, ?tipo=evento, ?partida=<id>).
  const st = Object.fromEntries(KEYS.map((k) => [k, new URLSearchParams(location.search).get(k) || '']));
  $('#flt').q.value = st.q;
  let ix = null, cut = null, match = null, timer;
  const CUTS = [['todos', 'Todos'], ['jogos', 'Jogos'], ['estados', 'Estados'], ['cidades', 'Cidades'], ['idiomas', 'Idiomas'], ['torcidas', M.t('coletivos')], ['eventos', 'Eventos']];
  const filterOf = (c, x) => ({ jogos: { jogo: x.key }, estados: { uf: x.key }, cidades: { cidade: x.city, uf: x.uf }, idiomas: { idioma: x.key }, torcidas: { torcida: x.key }, tags: { tag: x.name } }[c]);
  const active = () => KEYS.filter((k) => k !== 'q' && st[k]);
  function label() {
    const find = (list, key) => (ix && ix[list].find((x) => x.key === key)?.name) || key;
    const parts = [];
    if (st.partida) parts.push(match ? `FURIA x ${match.opponent}` : 'este jogo');
    if (st.jogo) parts.push(find('jogos', st.jogo));
    if (st.cidade) parts.push(`${st.cidade}${st.uf ? '/' + st.uf : ''}`); else if (st.uf) parts.push(st.uf);
    if (st.idioma) parts.push(LANGS[st.idioma] || st.idioma);
    if (st.torcida) parts.push(find('torcidas', st.torcida));
    if (st.tag) parts.push(st.tag);
    if (st.tipo) parts.push(st.tipo === 'evento' ? 'Eventos' : TYPES[st.tipo] || st.tipo);
    return parts.join(' · ');
  }
  function sync() {
    const qs = new URLSearchParams(KEYS.filter((k) => st[k]).map((k) => [k, st[k]]));
    if (M.frente !== 'esports') qs.set('frente', M.frente); // Lote 6G: o link copiado abre na mesma frente
    history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs : ''));
    const l = label();
    document.title = `${l ? 'Grupos: ' + l : 'Grupos'} · ${M.t('produto')}`;
    $('#note').hidden = !l;
    $('#note').innerHTML = l ? `<span>Filtro: <b>${esc(l)}</b></span><button class="btn ghost" type="button" data-clear>${icon('close')} Limpar</button>` : '';
    $('#note').querySelector('[data-clear]')?.addEventListener('click', clear);
  }
  function clear() { for (const k of KEYS) st[k] = ''; $('#flt').q.value = ''; cut = null; renderCuts(); load(); }
  function setFilter(f) { for (const k of KEYS) if (k !== 'q') st[k] = ''; Object.assign(st, f); cut = null; renderCuts(); load(); }

  // Mosaico ou lista: mesma lista, mesmo filtro, mesma ordem e as mesmas seções; só muda o desenho de cada item.
  const VIEW_KEY = 'mapa_grupos_view';
  let view = localStorage.getItem(VIEW_KEY) === 'lista' ? 'lista' : 'mosaico', last = [];
  const paintView = () => main.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
  main.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => { view = b.dataset.view; localStorage.setItem(VIEW_KEY, view); paintView(); draw(); }));
  paintView();
  const renderGrid = (items) => (!items.length ? '' : view === 'mosaico' ? `<div class="mosaic">${items.map(M.groupTile).join('')}</div>` : `<div class="stack">${items.map(M.groupCard).join('')}</div>`);
  // Lote 6E: em cada seção, comunidades de WhatsApp → séries abertas (maior primeiro; um bloco e um "Entrar" por grupo) → grupos avulsos.
  const serieSt = new Map();
  const renderItems = (items) => {
    const com = items.filter((g) => g.kind !== 'serie' && g.type === 'comunidade');
    const series = items.filter((g) => g.kind === 'serie').sort((a, b) => b.count - a.count || (b.members_count || 0) - (a.members_count || 0));
    // Lote 6G: avulsos pelo número de pessoas (maior primeiro).
    const solo = items.filter((g) => g.kind !== 'serie' && g.type !== 'comunidade').sort((a, b) => (b.members_count || 0) - (a.members_count || 0));
    return renderGrid(com) + series.map((g) => M.serieSection(g, serieSt.get(g.series) || {}, view)).join('') + renderGrid(solo);
  };
  function draw() {
    const demoOnly = last.length && last.every((g) => g.is_demo);
    // Lote 6G: frente sem grupo nenhum (hoje, o futebol): estado vazio com "Divulgar meu grupo" e o atalho para a outra frente.
    const other = Object.keys(cfg.frentes).find((f) => f !== M.frente);
    const frontEmpty = !last.length && !active().length && !st.q && ix && !ix.total?.groups;
    $('#list').innerHTML = last.length ? (demoOnly ? `<p class="small dim">${esc(M.tx('demo_notice'))}: os grupos abaixo são só exemplos.</p>` : '') + M.bySections(last, renderItems)
      : frontEmpty ? `<div class="card stack grupos-vazio"><p class="display">${esc(M.frente === 'futebol' ? M.tx('grupos_fut_vazio') : 'Ainda não tem grupo aqui.')}</p>
        <p class="row"><a class="btn primary" href="/grupos/cadastrar">${icon('plus')} Divulgar meu grupo</a>
        <a class="btn ghost" href="/grupos?frente=${other}">${icon('bubble')} Entrar no grupo do ${esc(cfg.frentes[other].curto || cfg.frentes[other].nome)}</a></p></div>`
      : `<div class="card stack"><p>Nenhum grupo com esse filtro.</p>${active().length || st.q ? `<p><button class="btn ghost" type="button" data-clear>${icon('close')} Limpar filtro</button></p>` : ''}</div>`;
    $('#count').textContent = M.plural(last.length, 'resultado', 'resultados');
    // Frente vazia: busca, recortes e "Mosaico | Lista" não ajudam; fica só o estado vazio.
    $('#flt').hidden = $('#cuts').hidden = !!frontEmpty;
    $('#count').parentElement.hidden = !!frontEmpty;
    $('#list').querySelector('[data-clear]')?.addEventListener('click', clear);
    M.bindGroupReports($('#list'));
    $('#list').querySelectorAll('[data-serie]').forEach((sec) => {
      const key = sec.dataset.serie, cur = () => serieSt.get(key) || {};
      sec.querySelector('[data-sfree]').addEventListener('change', (e) => { serieSt.set(key, { ...cur(), free: e.target.checked }); draw(); });
      sec.querySelector('[data-sall]')?.addEventListener('click', () => { serieSt.set(key, { ...cur(), all: true }); draw(); });
    });
  }
  M.bindJoin($('#list'), () => draw());
  // Todos os jogos da frente, mesmo sem grupo (chip apagado com 0). A contagem é de grupos de WhatsApp.
  // Lote 6G: só os jogos que têm grupo na frente (chip com 0 some; o jogo do filtro colado fica).
  function renderGames() {
    const n = (id) => (ix.jogos.find((x) => x.key === id) || {}).groups || 0;
    mods = allMods.filter((m) => n(m.id) > 0 || st.jogo === m.id);
    $('#games').hidden = !mods.length;
    $('#games').innerHTML = M.modChips(mods, n, st.jogo);
    $('#games').querySelectorAll('[data-jogo]').forEach((b) => b.addEventListener('click', () => {
      const keep = Object.fromEntries(KEYS.filter((k) => k !== 'q' && k !== 'jogo' && st[k]).map((k) => [k, st[k]]));
      setFilter(st.jogo === b.dataset.jogo ? keep : { ...keep, jogo: b.dataset.jogo });
    }));
  }

  function renderCuts() {
    renderGames();
    const has = (c) => c === 'todos' || (c === 'eventos' ? ix.eventos.length : ix[c].length);
    const pressed = (c) => (cut ? cut === c : c === 'todos' ? !active().length : c === 'eventos' && st.tipo === 'evento');
    $('#cuts').innerHTML = CUTS.filter(([c]) => has(c)).map(([c, l]) => `<button class="btn ghost chip" type="button" data-cut="${c}" aria-pressed="${pressed(c)}">${esc(l)}</button>`).join('')
      + ix.tags.map((x) => `<button class="btn ghost chip" type="button" data-tag="${esc(x.name)}" aria-pressed="${st.tag.toLowerCase() === x.key}">${esc(x.name)}</button>`).join('');
    $('#cuts').querySelectorAll('[data-cut]').forEach((b) => b.addEventListener('click', () => {
      const c = b.dataset.cut;
      if (c === 'todos') return clear();
      if (c === 'eventos') return setFilter({ tipo: 'evento' });
      cut = cut === c ? null : c; renderCuts();
    }));
    $('#cuts').querySelectorAll('[data-tag]').forEach((b) => b.addEventListener('click', () => setFilter(st.tag === b.dataset.tag ? {} : { tag: b.dataset.tag })));
    // Índice do recorte: "<nome> · N grupos · M pessoas", da maior para a menor. Tocar numa linha filtra a lista.
    const idx = $('#idx');
    idx.hidden = !cut;
    idx.innerHTML = cut ? ix[cut].map((x, i) => `<button class="btn ghost" type="button" data-i="${i}"><span>${esc(x.name)}</span>
      <span class="dim">${M.plural(x.groups, 'grupo', 'grupos')} · ${x.people.toLocaleString('pt-BR')} ${x.people === 1 ? 'pessoa' : 'pessoas'}</span></button>`).join('') : '';
    idx.querySelectorAll('[data-i]').forEach((b) => b.addEventListener('click', () => setFilter(filterOf(cut, ix[cut][Number(b.dataset.i)]))));
  }

  async function load() {
    st.q = $('#flt').q.value.trim();
    sync();
    const qs = new URLSearchParams(KEYS.filter((k) => st[k]).map((k) => [k, st[k]]));
    try { last = await M.api(M.withFront('/api/groups?' + qs)); } catch (e) { $('#list').innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    draw();
  }
  $('#flt').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 250); });
  $('#flt').addEventListener('submit', (e) => { e.preventDefault(); load(); });

  ix = await M.api(M.withFront('/api/groups/indices')).catch(() => ({ jogos: [], estados: [], cidades: [], idiomas: [], torcidas: [], eventos: [], tags: [] }));
  if (st.partida) match = (await M.api(M.withFront('/api/matches')).catch(() => ({ matches: [] }))).matches.find((m) => String(m.id) === st.partida) || null;
  // Lote 6G: topo numa linha só, números reais da frente ("10.430 pessoas em 50 grupos").
  const T = ix.total || { groups: 0, people: 0 };
  $('#total').innerHTML = T.groups ? `<b>${esc(M.pessoas(T.people))}</b> em ${esc(M.plural(T.groups, 'grupo', 'grupos').replace(/^\d+/, (d) => Number(d).toLocaleString('pt-BR')))}` : '';
  $('#total').hidden = !T.groups;
  renderCuts();
  load();

})();
