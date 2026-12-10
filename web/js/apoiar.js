(async function () {
  'use strict';
  // Lote 6B-1: "tenho um negócio e quero apoiar". Vai só para a organização; sem cadastro de torcedor; sem promessa de nada.
  // Lote 6C: o formulário mora em common.js (M.supportFields / M.bindSupportForm) e é o mesmo do popup (M.openSupport).
  const { $, esc } = M;
  await M.config();
  const main = $('#main');
  const qs = new URLSearchParams(location.search);
  const origin = { torcida: qs.get('torcida') || null, toca: qs.get('toca') || null };
  let originName = null;
  try {
    if (origin.torcida) originName = (await M.api('/api/torcidas/' + encodeURIComponent(origin.torcida))).name;
    else if (origin.toca) originName = (await M.api('/api/venues/' + encodeURIComponent(origin.toca))).name;
  } catch { origin.torcida = origin.toca = null; }

  main.innerHTML = `
    <h1>${esc(M.SUPPORT_TITLE)}</h1>
    <p>${esc(M.tx('support_intro'))}</p>
    ${originName ? `<p class="card">Apoio a: <b>${esc(originName)}</b></p>` : ''}
    <form id="f" class="stack" novalidate>${M.supportFields()}</form>`;
  M.applyTerms(main);
  M.bindSupportForm($('#f'), origin, () => {
    main.innerHTML = `<h1>${esc(M.SUPPORT_TITLE)}</h1><p class="ok" role="status">${esc(M.tx('support_done'))}</p><p><a class="btn ghost" href="/mapa">Voltar ao mapa</a></p>`;
  });
})();
