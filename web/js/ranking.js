(async function () {
  'use strict';
  const { $, esc } = M;
  await M.config();
  const main = $('#main');
  const [{ matches, next }, seasons] = await Promise.all([M.api(M.withFront('/api/matches')), M.api(M.withFront('/api/seasons'))]);
  const champs = [...new Set(matches.map((m) => m.championship))];
  const started = matches.filter((m) => Date.parse(m.start_utc) <= Date.now());
  const state = {
    tab: 'venues', period: seasons.open ? 'season' : 'all', mode: 'total',
    match: (started[started.length - 1] || next || matches[0] || {}).id,
    championship: (next || matches[0] || {}).championship,
  };
  const TABS = [['venues', M.t('unidades')], ['cities', 'Cidades'], ['states', 'Estados'], ['inviters', 'Quem mais trouxe amigos']];
  const PERIODS = [...(seasons.open ? [['season', 'Temporada']] : []), ['match', 'Jogo'], ['championship', 'Campeonato'], ['all', 'Geral']];
  const seg = (name, list, cur) => `<div class="seg" role="group" aria-label="${name}">${list.map(([v, l]) => `<button class="btn ghost" type="button" data-${name}="${v}" aria-pressed="${v === cur}">${esc(l)}</button>`).join('')}</div>`;

  main.innerHTML = `<h1>Ranking</h1><p class="small"><a href="/temporadas">Temporadas e pódios</a></p><div id="controls" class="stack"></div><div id="table"></div>`;

  function controls() {
    const propOk = state.tab === 'cities' || state.tab === 'states';
    $('#controls').innerHTML = `
      ${seg('tab', TABS, state.tab)}
      ${seg('period', PERIODS, state.period)}
      ${state.period === 'season' ? `<p class="small dim">Temporada ${esc(seasons.open.name)}: ${esc(new Date(seasons.open.start_date + 'T12:00:00Z').toLocaleDateString('pt-BR'))} a ${esc(new Date(seasons.open.end_date + 'T12:00:00Z').toLocaleDateString('pt-BR'))}</p>` : ''}
      ${state.period === 'match' ? `<label>Jogo<select id="sel-match">${matches.map((m) => `<option value="${m.id}" ${m.id === state.match ? 'selected' : ''}>${esc(M.matchLabel(m))} · ${esc(M.fmtDate(m.start_utc))}</option>`).join('')}</select></label>` : ''}
      ${state.period === 'championship' ? `<label>Campeonato<select id="sel-champ">${champs.map((c) => `<option ${c === state.championship ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>` : ''}
      ${propOk ? seg('mode', [['total', 'Total'], ['prop', 'Por 100 mil habitantes']], state.mode) : ''}`;
    $('#controls').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      for (const k of ['tab', 'period', 'mode']) if (b.dataset[k]) state[k] = b.dataset[k];
      controls(); load();
    }));
    $('#sel-match')?.addEventListener('change', (e) => { state.match = Number(e.target.value); load(); });
    $('#sel-champ')?.addEventListener('change', (e) => { state.championship = e.target.value; load(); });
  }

  async function load() {
    const qs = new URLSearchParams({ tab: state.tab, period: state.period, mode: state.mode });
    if (state.period === 'match' && state.match) qs.set('match', state.match);
    if (state.period === 'championship' && state.championship) qs.set('championship', state.championship);
    let r;
    try { r = await M.api(M.withFront('/api/ranking?' + qs)); } catch (e) { $('#table').innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    const prop = r.mode === 'prop';
    const label = (x) => state.tab === 'venues' ? `<a href="/toca/${esc(x.slug)}">${esc(x.name)}</a> ${M.levelTag(x.level)}<br><span class="small dim">${esc(x.city)}/${esc(x.uf)}</span>`
      : state.tab === 'cities' ? (x.path ? `<a href="${esc(x.path)}">${esc(x.city)}/${esc(x.uf)}</a>` : `${esc(x.city)}/${esc(x.uf)}`)
      : state.tab === 'states' ? esc(x.uf) : `${esc(M.rankName(x))}${x.city ? `<br><span class="small dim">${esc(x.city)}/${esc(x.uf)}</span>` : ''}`;
    // \u2011 = hífen que não quebra linha (evita "CHECK-" / "INS" no cabeçalho estreito)
    const ck = state.tab === 'inviters' ? 'Check\u2011ins dos amigos' : 'Check\u2011ins', cf = state.tab === 'inviters' ? 'Confirmações dos amigos' : 'Confirmações';
    // Lote 5B: os 3 primeiros viram pódio (2º, 1º, 3º); do 4º em diante, a tabela de sempre. Só visual: ordem e dados iguais.
    // Sem nenhum check-in no recorte não há o que comemorar: fica a tabela (pódio com "0 check-ins" para todos enganava).
    const podium = r.rows.length >= 3 && r.rows[0].checkins > 0 ? r.rows.slice(0, 3) : null;
    const rest = podium ? r.rows.slice(3) : r.rows;
    const metric = (x) => (prop ? x.checkins_per_100k.toLocaleString('pt-BR') : x.checkins);
    // singular quando é 1 ("1 check-in", não "1 check-ins")
    const metricLabel = (x) => (prop ? 'check\u2011ins / 100 mil' : (x.checkins === 1 ? 'check\u2011in' : 'check\u2011ins') + (state.tab === 'inviters' ? ' dos amigos' : ''));
    $('#table').innerHTML = `
      ${prop ? `<p class="small dim">Entram só locais com pelo menos ${r.min_checkins} check-ins e população conhecida (Censo 2022).</p>` : ''}
      ${podium ? `<ol class="rank-podium" aria-label="Pódio">${[1, 0, 2].map((i) => { const x = podium[i]; return `<li class="step p${i + 1}" value="${x.rank}">
        <span class="place" aria-label="${x.rank}º lugar">${x.rank}º</span><span class="name">${label(x)}</span>
        <span class="score">${metric(x)}</span><span class="small dim">${metricLabel(x)}</span>
        <span class="small dim">${M.plural(x.confirmations, state.tab === 'inviters' ? 'confirmação dos amigos' : 'confirmação', state.tab === 'inviters' ? 'confirmações dos amigos' : 'confirmações')}</span></li>`; }).join('')}</ol>` : ''}
      ${rest.length ? `<table class="rank"><thead><tr><th class="num">#</th><th></th><th class="num">${ck}</th><th class="num">${cf}</th>${prop ? '<th class="num">Check\u2011ins / 100 mil</th>' : ''}</tr></thead><tbody>
        ${rest.map((x) => `<tr><td class="num display pos" style="font-size:1.4rem">${x.rank}</td><td class="name">${label(x)}</td><td class="num ${prop ? 'extra' : 'hero'}" data-label="${ck}">${x.checkins}</td><td class="num extra" data-label="${cf}">${x.confirmations}</td>${prop ? `<td class="num hero" data-label="por 100 mil"><b>${x.checkins_per_100k.toLocaleString('pt-BR')}</b></td>` : ''}</tr>`).join('')}
      </tbody></table>` : podium ? '' : '<p class="dim">Ainda sem dados neste recorte.</p>'}`;
  }

  controls();
  load();
})();
