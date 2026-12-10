(async function () {
  'use strict';
  // Lote 6G: "Leve a FURIA pro seu bar". Indicação curta; vai só para a organização. Quem indica é opcional (nome e WhatsApp, com aceite).
  // O público só vê "N bares indicados em <cidade>" quando a cidade tem 3+ bares.
  const { $, esc, icon } = M;
  const cfg = await M.config();
  const main = $('#main');
  const cities = await M.api(M.withFront('/api/indicar-bar/cidades')).catch(() => []);
  const frontOpts = Object.keys(cfg.frentes).map((k) => `<label><input type="radio" name="front" value="${k}"${k === M.frente ? ' checked' : ''}>${esc(cfg.frentes[k].curto || cfg.frentes[k].nome)}</label>`).join('');
  main.innerHTML = `
    <h1>${esc(M.tx('indicar_titulo'))}</h1>
    <p class="l-sub">${esc(M.tx('indicar_intro'))}</p>
    <p><a class="btn ghost" href="/cadastrar">${M.typeIcon('bar')} Sou o dono e quero cadastrar</a></p>
    <form id="f" class="stack" novalidate>
      <label>Nome do bar<input name="bar_name" required minlength="2" maxlength="100"></label>
      <div class="row" style="flex-wrap:nowrap">
        <label style="flex:1">Cidade<input name="city" required></label>
        <label style="width:6.5rem">UF<select name="uf"><option value="">-</option>${M.ufOptions()}</select></label>
      </div>
      <label>Instagram ou site <span class="small dim">(opcional)</span><input name="link" maxlength="300" placeholder="@obar ou https://"></label>
      <fieldset class="stack"><legend>Você é cliente ou frequentador?</legend>
        <div class="choice" role="radiogroup"><label><input type="radio" name="regular" value="1">Sim</label><label><input type="radio" name="regular" value="0">Não</label></div>
      </fieldset>
      <fieldset class="stack"><legend>Para qual frente?</legend><div class="choice" role="radiogroup">${frontOpts}</div></fieldset>
      <details class="stack"><summary>Quer saber quando virar ${esc(M.t('unidade'))}? <span class="small dim">(opcional)</span></summary>
        <label>Seu nome<input name="name" maxlength="80" autocomplete="name"></label>
        <label>Seu WhatsApp<input name="whatsapp" inputmode="tel" autocomplete="tel" placeholder="(11) 98765-4321"></label>
        <label class="check"><input type="checkbox" name="consent"><span>${esc(M.fill(M.tx('indicar_consent')))}</span></label>
      </details>
      <button class="btn primary" type="submit">${icon('send')} Indicar</button>
      <p class="err" role="alert" hidden></p>
    </form>
    ${cities.length ? `<section class="stack"><h2>Já indicados</h2><ul class="plain stack small">${cities.map((c) =>
      `<li>${M.plural(c.bares, 'bar indicado', 'bares indicados')} em ${esc(c.city)}/${esc(c.uf)}</li>`).join('')}</ul></section>` : ''}`;
  const f = $('#f'), err = f.querySelector('.err');
  M.cityInput(f.city, f.uf);
  ['input', 'change'].forEach((ev) => f.addEventListener(ev, () => { err.hidden = true; }));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fail = (m) => { err.textContent = m; err.hidden = false; err.scrollIntoView({ block: 'center' }); };
    if (f.bar_name.value.trim().length < 2) return fail('Escreva o nome do bar.');
    if (!f.city.value.trim() || !f.uf.value) return fail('Escolha a cidade e a UF.');
    if (f.whatsapp.value.trim() && !f.consent.checked) return fail('Para deixar o WhatsApp, marque a autorização.');
    const reg = f.querySelector('input[name="regular"]:checked')?.value;
    try {
      await M.api('/api/indicar-bar', { method: 'POST', body: {
        bar_name: f.bar_name.value, city: f.city.value, uf: f.uf.value, link: f.link.value.trim() || undefined,
        regular: reg === undefined ? undefined : reg === '1', front: f.querySelector('input[name="front"]:checked')?.value || M.frente,
        name: f.elements.name.value.trim() || undefined, whatsapp: f.whatsapp.value.trim() || undefined, consent: f.consent.checked,
      } });
      main.innerHTML = `<div class="success stack" role="status"><div class="ok-icon">${icon('check')}</div><h1 tabindex="-1">${esc(M.tx('indicar_done'))}</h1>
        <div class="stack"><a class="btn primary" href="/indicar-bar">${icon('plus')} Indicar outro bar</a><a class="btn ghost" href="/mapa">Voltar ao mapa</a></div></div>`;
      main.querySelector('h1').focus();
    } catch (ex) { fail(ex.message); }
  });
})();
