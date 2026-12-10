// Lote 6C: jornada pública do grupo cadastrado até {organizada}. Passos, números e benefícios vêm do config (nunca fixos aqui).
(async function () {
  'use strict';
  const { $, esc, icon } = M;
  await M.config();
  const main = $('#main');
  main.innerHTML = `
    <h1>${esc(M.fill('Como virar {organizada}'))}</h1>
    <p class="dim">Do grupo cadastrado à ${esc(M.t('organizada'))}: o que pede cada passo, como chegar lá e o que a ${esc(M.t('coletivo').toLowerCase())} ganha.
      Os números contam membros ${esc(M.memberLabel('efetivo'))} ou ${esc(M.memberLabel('assiduo'))} (com check-in na ${esc(M.t('toca_oficial'))}).</p>
    <p class="small dim">Benefício com a etiqueta "em análise" ainda depende da organização.</p>
    ${M.jornadaHtml(null)}
    <p><a class="btn primary" href="/grupos/cadastrar">${icon('plus')} Cadastrar meu grupo</a></p>
    <p><a class="btn ghost" href="/comunidades">${esc(M.fill('Ver as {coletivos}'))}</a></p>`;
  M.applyTerms(main);
})();
