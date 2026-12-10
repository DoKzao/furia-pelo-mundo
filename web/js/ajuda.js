(async function () {
  'use strict';
  // Lote 6E-2: atendimento. Perguntas frequentes, "Sobre o que é?" em cartões e o formulário curto (vai só para a organização).
  // "Parceria ou patrocínio" abre o popup de apoio; "Não é sobre o site" não grava nada e leva ao WhatsApp configurado em config/textos.json (vazio = sem botão).
  const { $, esc, icon } = M;
  await M.config();
  const main = $('#main');
  const qs = new URLSearchParams(location.search);
  const fan = M.fan.get();
  const context = (qs.get('contexto') || '').slice(0, 160);
  // Página de onde veio: ?de= (links internos) ou o referrer do próprio site.
  const page = (() => {
    const de = qs.get('de');
    if (de && de.startsWith('/')) return de.slice(0, 200);
    try { const r = new URL(document.referrer); if (r.origin === location.origin && r.pathname !== '/ajuda') return (r.pathname + r.search).slice(0, 200); } catch {}
    return '/ajuda';
  })();
  const device = () => {
    let d = localStorage.getItem('mapa_device');
    if (!d) { d = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('mapa_device', d); }
    return d;
  };
  const topics = M.tx('atendimento_assuntos') || [];
  const faq = (M.tx('faq') || []).slice(0, 6);
  const waLink = () => `https://wa.me/${encodeURIComponent(M.tx('atendimento_whatsapp_numero'))}?text=${encodeURIComponent(M.tx('atendimento_whatsapp_texto'))}`;

  main.innerHTML = `
    <h1>Atendimento</h1>
    ${faq.length ? `<section class="stack" id="faq"><h2>Perguntas frequentes</h2>
      ${faq.map((x) => `<details class="l-faq"><summary>${esc(M.fill(x.q))}</summary><p>${esc(M.fill(x.a))}</p></details>`).join('')}</section>` : ''}
    <p><b>${esc(M.tx('atendimento_intro'))}</b></p>
    <section class="stack" aria-labelledby="topic-title">
      <h2 id="topic-title">Sobre o que é?</h2>
      <div class="topic-grid" id="topics">${topics.map((x) => `<button class="topic-card" type="button" aria-pressed="false" data-topic="${esc(x.id)}">
        <span>${esc(M.fill(x.nome))}</span>${x.sub ? `<span class="small">${esc(x.sub)}</span>` : ''}</button>`).join('')}</div>
    </section>
    <section class="stack" id="step" aria-live="polite"></section>`;

  const step = $('#step');
  function form(t) {
    step.innerHTML = `<h2>${esc(M.fill(t.nome))}</h2>
      ${context ? `<p class="card small">${esc(context)}</p>` : ''}
      <form id="f" class="stack" novalidate>
        <label>Seu nome<input name="name" required maxlength="80" autocomplete="name" value="${esc(fan?.first_name || '')}"></label>
        ${fan?.token ? `<label class="check"><input type="checkbox" name="use_fan" checked><span>Responder pelo contato do meu cadastro</span></label>` : ''}
        <fieldset class="stack" id="contact"${fan?.token ? ' hidden' : ''}><legend>Como prefere a resposta?</legend>
          <div class="choice" role="radiogroup" aria-label="Como responder">
            <label><input type="radio" name="via" value="whatsapp" checked>WhatsApp</label><label><input type="radio" name="via" value="email">E-mail</label></div>
          <label data-via="whatsapp">Seu WhatsApp<input name="whatsapp" inputmode="tel" autocomplete="tel" placeholder="(11) 98765-4321"></label>
          <label data-via="email" hidden>Seu e-mail<input name="email" type="email" autocomplete="email" maxlength="120"></label>
        </fieldset>
        <label>Mensagem<textarea name="message" rows="5" maxlength="1000" required>${esc((qs.get('msg') || '').slice(0, 200))}</textarea></label>
        <p class="small dim" id="count">0/1000</p>
        <label class="check"><input type="checkbox" name="consent"><span>${esc(M.tx('atendimento_consent'))}</span></label>
        <button class="btn primary" type="submit">${icon('send')} Enviar</button>
        <p class="err" role="alert" hidden></p>
      </form>`;
    const f = $('#f');
    const via = () => f.querySelector('[name="via"]:checked').value;
    const syncVia = () => f.querySelectorAll('[data-via]').forEach((l) => { l.hidden = l.dataset.via !== via(); });
    f.querySelectorAll('[name="via"]').forEach((r) => r.addEventListener('change', syncVia));
    if (f.use_fan) f.use_fan.addEventListener('change', () => { $('#contact').hidden = f.use_fan.checked; });
    f.message.addEventListener('input', () => { $('#count').textContent = `${f.message.value.length}/1000`; });
    f.message.dispatchEvent(new Event('input')); // Lote 6F-3: "Esqueci minha senha" já vem escrito
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = f.querySelector('.err');
      err.hidden = true;
      const useFan = !!(f.use_fan && f.use_fan.checked);
      try {
        await M.api('/api/atendimento', { method: 'POST', headers: fan?.token ? { 'X-Fan-Token': fan.token } : {}, body: {
          topic: t.id, name: f.name.value, use_fan_contact: useFan,
          whatsapp: !useFan && via() === 'whatsapp' ? f.whatsapp.value : null, email: !useFan && via() === 'email' ? f.email.value : null,
          message: f.message.value, page, context: context || null, consent: f.consent.checked, device: device(),
        } });
        step.innerHTML = `<p class="ok" role="status">${esc(M.tx('atendimento_done'))}</p><p><a class="btn ghost" href="/mapa">Voltar ao mapa</a></p>`;
        $('#topics').querySelectorAll('button').forEach((b) => { b.disabled = true; });
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
    f.name.value ? f.message.focus() : f.name.focus();
  }
  function external() {
    step.innerHTML = `<p>${esc(M.tx('atendimento_externo'))}</p>
      ${M.tx('atendimento_whatsapp_numero') ? `<p><a class="btn primary" id="wa-yuri" href="${esc(waLink())}" target="_blank" rel="noopener">${icon('chat')} Falar no WhatsApp</a></p>` : ''}`;
  }
  $('#topics').querySelectorAll('[data-topic]').forEach((b) => b.addEventListener('click', () => {
    const t = topics.find((x) => x.id === b.dataset.topic);
    $('#topics').querySelectorAll('[data-topic]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    if (t.apoio) {
      step.innerHTML = `<p>${M.supportLink()}</p>`;
      M.bindSupport(step);
      if (typeof HTMLDialogElement !== 'undefined') M.openSupport({});
      return;
    }
    if (t.externo) return external();
    form(t);
  }));
  // Atalho: /ajuda?assunto=toca já abre o formulário.
  const pre = qs.get('assunto') && $('#topics').querySelector(`[data-topic="${CSS.escape(qs.get('assunto'))}"]`);
  if (pre) pre.click();
})();
