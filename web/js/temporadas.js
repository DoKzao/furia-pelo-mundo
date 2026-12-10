// /temporadas: temporada aberta da frente e pódios das encerradas (torcedor só com primeiro nome ou anônimo).
(async function () {
  'use strict';
  const { $, esc } = M;
  await M.config();
  const main = $('#main');
  const d = await M.api(M.withFront('/api/seasons'));
  const date = (s) => new Date(s + 'T12:00:00Z').toLocaleDateString('pt-BR');
  const CATS = [['venue', M.t('unidades')], ['city_total', 'Cidades'], ['city_prop', 'Cidades por 100 mil hab.'], ['state', 'Estados'], ['inviter', 'Quem mais trouxe amigos']];
  const who = (cat, r) => cat === 'venue' ? (r.slug ? `<a href="/toca/${esc(r.slug)}">${esc(r.label)}</a>` : esc(r.label)) + ` <span class="small dim">${esc(r.city)}/${esc(r.uf)}</span>`
    : cat === 'state' ? esc(r.uf) : cat === 'inviter' ? esc(M.rankName(r)) : `${esc(r.city)}/${esc(r.uf)}`;
  main.innerHTML = `
    <h1>Temporadas</h1>
    <p class="row small"><span class="tag accent">${esc(M.t('nome'))}</span></p>
    ${d.open ? `<section class="card"><b>Em andamento: ${esc(d.open.name)}</b><br><span class="dim">${date(d.open.start_date)} a ${date(d.open.end_date)}</span>
      <p><a href="/ranking">Ver ranking da temporada</a></p></section>` : '<p class="dim">Nenhuma temporada aberta nesta frente.</p>'}
    <h2>Encerradas</h2>
    ${d.closed.length ? d.closed.map((s) => `<section class="stack">
      <h3>${esc(s.name)}</h3><p class="small dim">${date(s.start_date)} a ${date(s.end_date)}</p>
      <div class="podium">${CATS.map(([cat, label]) => `<div class="card"><b>${esc(label)}</b>
        ${s.podium[cat].length ? `<ol>${s.podium[cat].map((r) => `<li>${who(cat, r)}</li>`).join('')}</ol>` : '<p class="small dim">Sem pódio.</p>'}</div>`).join('')}</div>
    </section>`).join('') : '<p class="dim">Nenhuma temporada encerrada ainda.</p>'}`;
})();
