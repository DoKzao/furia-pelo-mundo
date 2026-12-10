// /sorteio/:id: resultado publicado. Ganhadores com primeiro nome, inicial do sobrenome e cidade.
(async function () {
  'use strict';
  const { $, esc } = M;
  await M.config();
  const main = $('#main');
  const id = location.pathname.split('/').pop();
  let r;
  try { r = await M.api('/api/raffles/' + encodeURIComponent(id)); }
  catch { main.innerHTML = '<h1>Sorteio não encontrado</h1><p><a class="btn" href="/mapa">Voltar ao mapa</a></p>'; return; }
  main.innerHTML = `
    <h1>Sorteio #${r.id}</h1>
    <p class="dim">${r.stage != null ? esc(M.matchLabel(r)) + ' · ' : ''}${r.venue ? esc(r.venue) + ' · ' : ''}${esc(new Date(r.created_at).toLocaleString('pt-BR'))}</p>
    <p>${M.plural(r.participants, 'participante', 'participantes')} com check-in válido.</p>
    <h2>${r.winners.length === 1 ? 'Ganhador' : 'Ganhadores'}</h2>
    <ol class="stack">${r.winners.map((w) => `<li class="card"><b>${esc(M.rankName(w))}</b>${w.city ? ` <span class="dim">${esc(w.city)}/${esc(w.uf)}</span>` : ''}</li>`).join('')}</ol>`;
})();
