// Lote 6F-2: controle do telão (celular, 360 px). Acesso: sessão do admin ou link do evento (#k=…). "Hora do sorteio" é o botão principal
// quando há sorteio liberado; o vencedor sai no servidor ao "Girar". Atualiza a cada 5 s sem apagar o que está sendo digitado.
(async function () {
  'use strict';
  const { $, esc, icon } = M;
  const cfg = await M.config();
  const sid = Number(location.pathname.split('/')[2]);
  const hashKey = new URLSearchParams(location.hash.slice(1)).get('k');
  if (hashKey) { sessionStorage.setItem('telao_k_' + sid, hashKey); history.replaceState(null, '', location.pathname); }
  const key = hashKey || sessionStorage.getItem('telao_k_' + sid) || '';
  const api = (p, o = {}) => M.api(`/api/telao/${sid}${p}`, { ...o, headers: key ? { 'X-Telao-Token': key } : {} });
  const tt = (k) => cfg.telao?.textos?.[k] || '';
  const main = $('#main');
  let st;
  try { st = await api('/controle'); } catch (e) {
    main.innerHTML = `<h1>Controle do telão</h1><p class="err">${esc(e.status === 401 || e.status === 403 ? 'Link de acesso inválido ou expirado. Peça um novo a quem organiza a watch party.' : e.message)}</p>`;
    return;
  }
  document.documentElement.dataset.frente = st.match.front || 'esports';
  const telaoUrl = `/telao/${sid}${key ? '#k=' + encodeURIComponent(key) : ''}`;
  main.innerHTML = `
    <h1>Controle do telão</h1>
    <p><b>${esc(st.venue)}</b><br><span class="dim">${esc(M.matchLabel(st.match))} · ${esc(M.fmtDate(st.match.start_utc))}</span></p>
    <p class="card small" style="border-left:4px solid var(--accent)">${esc(tt('dica_controle'))}</p>
    <section class="card stack" id="sorteio" aria-live="polite"></section>
    <section class="card row"><span class="big" id="count">0</span><span class="dim" id="count-l"></span></section>
    <div class="row"><a class="btn ghost" href="${esc(telaoUrl)}" target="_blank" rel="noopener">${icon('share')} Abrir o telão</a>
      <button class="btn ghost" type="button" id="bigqr">${icon('qr')} Mostrar QR grande</button></div>
    <p class="small dim">O QR grande cobre o telão por 20 s. Use antes do jogo.</p>
    <section class="card stack"><h2>Recados</h2>
      <label class="check"><input type="checkbox" id="auto"><span>Aprovar automaticamente</span></label>
      <div id="pending"></div></section>
    <section class="card stack"><h2>Reações</h2><label class="check"><input type="checkbox" id="reacts"><span>Reações ligadas</span></label></section>
    <section class="card stack"><h2>Transmissão e moldura</h2>
      <form id="cfg" class="stack" novalidate>
        <label>Endereço da transmissão (YouTube, Twitch, Kick ou https://)<input type="url" name="stream_url" inputmode="url" autocomplete="off"></label>
        <p class="small dim" id="stream-hint"></p>
        <label>Moldura<select name="frame"><option value="fina">Fina</option><option value="media">Média</option><option value="sem">Sem moldura</option></select></label>
        <button class="btn primary" type="submit">Salvar</button></form></section>
    <section class="card stack"><h2>Ganhadores desta watch party</h2><div id="winners"></div></section>
    <p class="err" role="alert" hidden></p>`;
  const err = main.querySelector('.err');
  const fail = (m) => { err.textContent = m; err.hidden = !m; };
  const form = $('#cfg');
  form.stream_url.value = st.stream_url;
  form.frame.value = st.frame;

  function render() {
    $('#count').textContent = st.checkins;
    $('#count-l').textContent = st.checkins === 1 ? 'check-in presencial' : 'check-ins presenciais';
    if (document.activeElement !== $('#auto')) $('#auto').checked = st.auto_approve;
    if (document.activeElement !== $('#reacts')) $('#reacts').checked = st.reactions_on;
    $('#stream-hint').textContent = st.match_stream_url ? `Vazio = transmissão oficial do jogo (${st.match_stream_url}).` : 'Vazio = transmissão oficial do jogo (ainda não cadastrada: o telão mostra a tela de espera).';
    $('#pending').innerHTML = st.pending.length ? `<ul class="plain stack">${st.pending.map((m) => `<li class="card stack" data-m="${m.id}">
        <p><b>${esc(m.name)}</b>: ${esc(m.text)}</p>
        <div class="row"><button class="btn primary" type="button" data-dec="aprovado">${icon('check')} Aprovar</button><button class="btn ghost" type="button" data-dec="recusado">Recusar</button></div></li>`).join('')}</ul>`
      : `<p class="small dim">Nenhum recado esperando. ${st.approved ? `${M.plural(st.approved, 'recado aprovado', 'recados aprovados')} no telão.` : ''}</p>`;
    $('#winners').innerHTML = st.winners.length ? `<ul class="plain stack">${st.winners.map((w) => `<li><b>${esc(w.winner?.name || '')}</b>${w.winner?.nick ? ` <span class="dim">(${esc(w.winner.nick)})</span>` : ''} · ${esc(w.prize)}
        <br><span class="small dim">${w.winner?.whatsapp ? `WhatsApp ${esc(w.winner.whatsapp)} · ` : 'entrada rápida (sem WhatsApp) · '}dados recebidos: ${w.winner?.data_received ? 'sim' : 'não'}</span></li>`).join('')}</ul>`
      : '<p class="small dim">Ninguém ganhou ainda.</p>';
    renderDraw();
  }
  function renderDraw() {
    const d = st.draw && !st.draw.closed && ['roleta', 'sorteado'].includes(st.draw.status) ? st.draw : null;
    const box = $('#sorteio');
    if (d && d.status === 'roleta') {
      box.innerHTML = `<h2>Hora do sorteio · ${esc(d.prize)}</h2>
        <p>${M.plural(d.poolCount, 'pessoa', 'pessoas')} na roleta. O telão está mostrando a roleta.</p>
        <button class="btn primary" type="button" data-act="girar" style="width:100%;min-height:64px;font-size:1.25rem">Girar</button>
        <button class="btn ghost" type="button" data-act="fechar" style="width:100%">Voltar à transmissão</button>`;
    } else if (d) {
      const w = d.winner || {};
      box.innerHTML = `<h2>Ganhador · ${esc(d.prize)}</h2>
        <p class="display" style="font-size:2rem;line-height:1">${esc(w.name || '')}${w.nick ? ` <span class="dim">(${esc(w.nick)})</span>` : ''}</p>
        <p>${w.whatsapp ? `WhatsApp: <a href="https://wa.me/${esc(w.whatsapp.replace(/\D/g, ''))}" target="_blank" rel="noopener">${esc(w.whatsapp)}</a>` : 'Entrada rápida: sem WhatsApp. Chame pelo nome no local.'}</p>
        <p class="small dim">Na tela aparece só o primeiro nome. O ganhador recebe o aviso no celular.</p>
        <button class="btn danger" type="button" data-act="ausente" style="width:100%">Ganhador não está aqui → sortear de novo</button>
        <button class="btn ghost" type="button" data-act="fechar" style="width:100%">Voltar à transmissão</button>`;
    } else {
      const ok = st.prizes.filter((p) => p.available > 0);
      const why = (p) => (p.locked ? 'aguardando a organização revisar as regras' : p.stock < 1 ? 'sem estoque' : p.max && p.used >= p.max ? 'todos os sorteios desta noite já foram feitos'
        : p.next_in ? `próximo libera com mais ${M.plural(p.next_in, 'check-in', 'check-ins')}` : 'sem regra de liberação');
      box.innerHTML = `<h2>Sorteio</h2>
        ${ok.length ? `<label>Prêmio<select id="prize">${ok.map((p) => `<option value="${p.id}">${esc(p.name)}${p.sponsor ? ` · ${esc(tt('oferecimento').replace('{parceiro}', p.sponsor))}` : ''} (${p.available} liberado${p.available === 1 ? '' : 's'})</option>`).join('')}</select></label>` : ''}
        <button class="btn primary" type="button" id="hora" ${ok.length ? '' : 'disabled'} style="width:100%;min-height:64px;font-size:1.25rem">Hora do sorteio</button>
        <ul class="plain small dim">${st.prizes.map((p) => `<li>${esc(p.name)}: ${p.available ? `${p.available} liberado${p.available === 1 ? '' : 's'}` : esc(why(p))}${p.every ? ` · 1 a cada ${p.every} check-ins${p.max ? `, até ${p.max}` : ''}` : ''}</li>`).join('') || '<li>Nenhum prêmio vale nesta watch party.</li>'}</ul>`;
      $('#hora')?.addEventListener('click', () => act(() => api('/sorteio', { method: 'POST', body: { prize_id: Number($('#prize').value) } })));
    }
    box.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.act === 'ausente' && !confirm('Marcar ausente e sortear de novo? Quem não estava pode entrar nas próximas rodadas.')) return;
      act(() => api('/sorteio/' + b.dataset.act, { method: 'POST', body: {} }));
    }));
  }
  async function act(fn) {
    fail('');
    main.querySelectorAll('button').forEach((b) => { b.dataset.was = b.disabled; b.disabled = true; });
    try { await fn(); await refresh(); } catch (e) { fail(e.message); }
    main.querySelectorAll('button').forEach((b) => { b.disabled = b.dataset.was === 'true'; });
  }
  main.addEventListener('click', (e) => {
    const b = e.target.closest('[data-dec]');
    if (b) act(() => api('/recados/' + b.closest('[data-m]').dataset.m, { method: 'PUT', body: { status: b.dataset.dec } }));
  });
  $('#auto').addEventListener('change', (e) => act(() => api('/controle', { method: 'PUT', body: { auto_approve: e.target.checked } })));
  $('#reacts').addEventListener('change', (e) => act(() => api('/controle', { method: 'PUT', body: { reactions_on: e.target.checked } })));
  $('#bigqr').addEventListener('click', () => act(() => api('/qr-grande', { method: 'POST', body: {} })));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    act(async () => { await api('/controle', { method: 'PUT', body: { stream_url: form.stream_url.value.trim(), frame: form.frame.value } }); fail(''); });
  });
  async function refresh() { st = await api('/controle'); render(); }
  render();
  setInterval(() => { if (!document.hidden) refresh().catch(() => {}); }, 5000);
})();
