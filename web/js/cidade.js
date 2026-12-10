// /cidade/:uf/:slug: locais, grupos, posição nos rankings, capitães (primeiro nome), votos e próximos jogos da frente ativa.
(async function () {
  'use strict';
  const { $, esc, icon } = M;
  await M.config();
  const main = $('#main');
  const [, , uf, slug] = location.pathname.split('/');

  async function render() {
    let d;
    try { d = await M.api(M.withFront(`/api/cidade/${encodeURIComponent(uf)}/${encodeURIComponent(slug)}`)); }
    catch { main.innerHTML = '<h1>Cidade não encontrada</h1><p><a class="btn" href="/mapa">Voltar ao mapa</a></p>'; return; }
    const c = d.city;
    document.title = `${c.nome}/${c.uf} · ${M.t('produto')}`;
    const pos = (n) => (n ? n + 'º' : '–');
    main.innerHTML = `
      <p class="row small"><span class="tag accent">${esc(M.t('nome'))}</span>${M.awardTags(d.awards)}</p>
      <h1 style="font-size:clamp(2rem,9vw,3.5rem)">${esc(c.nome)}/${esc(c.uf)}</h1>
      <div class="positions">
        <div class="card"><b>${d.venues.length}</b><span class="small dim">${esc(d.venues.length === 1 ? M.t('unidade') : M.t('unidades'))}</span></div>
        <div class="card"><b>${pos(d.ranking.total)}</b><span class="small dim">no ranking de cidades${d.period === 'season' && d.season ? ` (temporada ${esc(d.season.name)})` : ''}</span></div>
        <div class="card"><b>${pos(d.ranking.prop)}</b><span class="small dim">por 100 mil hab.</span></div>
      </div>
      <p><a href="/ranking">Ver ranking completo</a> · <a href="/temporadas">Temporadas</a></p>
      ${d.hosts.length ? `<p class="dim">${esc(d.hosts.length > 1 ? M.t('lideres') : M.t('lider'))}: ${esc(d.hosts.join(', '))}</p>` : ''}

      <h2 data-tpl="{unidades}"></h2>
      ${d.venues.length ? `<div class="stack">${d.venues.map((v) => `
        <article class="card">
          <div class="row small">${v.is_demo ? `<span class="tag">${esc(M.tx('demo_notice'))}</span>` : ''}${v.founder ? M.founderTag() : ''}${M.levelTag(v.level)}</div>
          <h3><a href="/toca/${esc(v.slug)}">${esc(v.name)}</a></h3>
          ${M.onlineLine(v)}
          <p class="dim">${M.typeIcon(v.type)} ${esc(M.typeLabel(v.type))} · <b>${v.confirmed}</b> ${v.confirmed === 1 ? 'confirmado' : 'confirmados'}</p>
          ${v.level ? `<p class="small dim">${esc(M.levelMissing(v.level))}</p>` : ''}
        </article>`).join('')}</div>` : `<p class="dim">${esc(M.fill('Ainda não tem {unidade} Online em '))}${esc(d.city.nome)}. Conhece um bar? <a href="/cadastrar">Indique</a>.</p>`}

      <section class="card stack">
        <h2>${esc(M.tx('vote_title'))}</h2>
        <p><span class="big">${d.votes}</span> <span class="dim">${d.votes === 1 ? 'voto' : 'votos'}</span></p>
        <div class="row">
          <button class="btn primary" id="vote" type="button">${icon('plus')} Votar em ${esc(c.nome)}</button>
          <a class="btn ghost" href="/cadastrar">${esc(M.fill('Cadastrar {unidade}'))}</a>
        </div>
      </section>

      <h2>Próximos jogos</h2>
      ${d.upcoming.length ? `<div class="stack">${d.upcoming.map((m) => `
        <div class="card"><div class="small dim">${esc(m.modality)} · ${esc(m.championship)}</div><b>${esc(M.matchLabel(m))}</b>
        <p class="dim">${esc(M.fmtDate(m.start_utc))}</p><a class="btn ghost" href="/agenda/${m.id}.ics">${icon('calendar')} Adicionar à agenda</a></div>`).join('')}</div>`
        : `<p class="dim">${esc(M.tx('calendar_soon'))}</p>`}

      <h2>Caravanas saindo daqui</h2>
      ${d.caravans.length ? `<div class="stack">${d.caravans.map((k) => `<div class="card"><b>${esc(k.destination)}</b>
        <p class="dim">Saída ${esc(M.fmtDate(k.departure_at))} · ${esc(k.departure_point)}${k.seats ? ` · ${M.plural(k.seats, 'vaga', 'vagas')}` : ''}</p>
        ${k.contact_link ? `<a class="btn ghost" href="${esc(k.contact_link)}" target="_blank" rel="noopener noreferrer">${icon('chat')} Falar com quem organiza</a>` : ''}</div>`).join('')}</div>
        <p class="small dim">${esc(M.tx('caravan_notice'))}</p>`
        : '<p class="dim">Nenhuma caravana saindo daqui. <a href="/caravanas">Propor uma caravana</a></p>'}

      <p><a class="btn ghost" href="/forum?uf=${esc(c.uf)}&ibge=${c.ibge}&nome=${encodeURIComponent(c.nome)}">${M.icon('chat')} Ver tópicos de ${esc(c.nome)}</a></p>
      <h2>Grupos</h2>
      ${d.groups.length ? `<div class="stack">${d.groups.map((g) => `
        <div class="card"><b>${esc(g.name)}</b>${g.full ? ' <span class="tag full">Lotado</span>' : ''}
        <div class="row" style="margin-top:.5rem">${g.full ? (g.next_link ? `<a class="btn blue" href="${esc(g.next_link)}" target="_blank" rel="noopener noreferrer">Ir para o próximo</a>` : '')
          : `<a class="btn blue" href="${esc(g.link)}" target="_blank" rel="noopener noreferrer">${icon('group')} Entrar</a>`}</div></div>`).join('')}</div>`
        : '<p class="dim">Nenhum grupo desta cidade ainda. <a href="/grupos">Ver todos</a></p>'}`;
    M.applyTerms(main);
    $('#vote').addEventListener('click', () => M.openVote({ city: c, onDone: () => setTimeout(render, 1500) }));
  }
  render();
})();
