(async function () {
  'use strict';
  const { $, esc, icon } = M;
  const cfg = await M.config();
  const main = $('#main');
  const LS = 'mapa_host';

  // Link mágico: /capitao#t=TOKEN. O token sai da URL e fica só neste aparelho.
  const hashTok = new URLSearchParams(location.hash.slice(1)).get('t');
  if (hashTok) { localStorage.setItem(LS, hashTok); history.replaceState(null, '', location.pathname); }
  const token = localStorage.getItem(LS);
  const api = (path, opts = {}) => M.api(path, { ...opts, headers: { 'X-Host-Token': token } });
  let qrTimer = null;

  function denied(msg) {
    main.innerHTML = `<h1 data-tpl="Área do {lider}"></h1><p class="err">${esc(msg)}</p><p class="dim">Peça um link novo para a organização.</p>`;
    M.applyTerms(main);
  }
  if (!token) return denied('Abra esta página pelo link recebido da organização.');
  // Lote 6E-2: "Falar com a organização" já diz de quem é o painel (sem o usuário digitar).
  const helpCtx = (tc, v) => (tc ? M.fill('Sou {lider} de ') + tc.name : v ? 'Sou anfitrião de ' + v.name : '');

  async function render() {
    let d;
    try { d = await api('/api/host'); }
    catch (e) { if (e.status === 401) { localStorage.removeItem(LS); return denied(e.message); } throw e; }
    const v = d.venue, x = d.extra, tc = d.torcida;
    // Lote 6A: link do {lider} da torcida. Sem sede: só os blocos da torcida (o resto é da sede).
    if (tc && !v) {
      main.innerHTML = `<p class="dim small" data-tpl="Área do {lider}"></p>${torcidaParts(tc).head}${torcidaParts(tc).rest}${pageBlock(tc)}
        <p class="card">${esc(M.fill('Sua {coletivo} ainda não tem {toca_oficial}. Peça uma abaixo: confirmar jogos, QR e kit passam a valer para ela quando a organização aprovar.'))}</p>
        ${seatForm(tc)}
        <p class="err" id="msg" role="alert" hidden></p>
        <p class="row">${M.helpLink(helpCtx(tc, v))}<button class="btn ghost" id="forget" type="button">Sair deste aparelho</button></p>`;
      M.applyTerms(main);
      bindTorcida(tc);
      $('#forget').addEventListener('click', () => { localStorage.removeItem(LS); location.reload(); });
      return;
    }
    const items = Object.entries(M.tx('host_checklist') || {});
    const pt = x.partner;
    // Conferência do 6A: com o link da torcida, os jogos (confirmar + QR) ficam logo abaixo do cabeçalho, antes de membros e requisitos.
    // Lote 6D: Online/Offline da Toca. Offline = nenhum jogo confirmado nos próximos dias; o botão confirma os próximos jogos dessa janela.
    const on = d.online || { on: false, days: 14 };
    const horizon = Date.now() + on.days * 86400e3;
    const toConfirm = d.games.filter((g) => ['agendado', 'ao_vivo'].includes(g.status) && !g.open && Date.parse(g.start_utc) <= horizon);
    const onlineHtml = v.status !== 'aprovado' ? '' : on.on ? M.onlineLine({ online: true, next: on.next })
      : `<section class="card stack offline-warn" id="offline-warn">${M.onlineLine({ online: false })}<p><b>${esc(M.fill(M.tx('offline_host')))}</b></p>
        ${toConfirm.length ? `<button class="btn primary" type="button" id="confirm-next">${icon('check')} Confirmar ${M.plural(toConfirm.length, 'próximo jogo', 'próximos jogos')}</button>
          <p class="small dim">${esc(toConfirm.map((g) => `${M.matchLabel(g)} (${M.fmtDate(g.start_utc)})`).join(' · '))}</p>`
          : `<p class="small dim">Nenhum jogo em aberto nos próximos ${on.days} dias. Assim que a organização marcar, confirme aqui.</p>`}</section>`;
    const gamesHtml = `
      <h2>Jogos</h2>
      ${d.games.some((g) => ['agendado', 'ao_vivo'].includes(g.status) && !g.open) ? `<p class="card small" id="confirm-note">Marque os jogos que vocês vão passar e toque em Salvar. Sem essa confirmação o local continua no mapa, mas ninguém consegue dizer "Eu vou" nem fazer check-in presencial naquele jogo.</p>` : ''}
      <div class="stack">${d.games.map((g) => `
        <article class="card stack" data-m="${g.id}">
          <div class="small dim">${esc(g.modality)} · ${esc(g.championship)}</div>
          <h3>${esc(M.matchLabel(g))}</h3>
          <p class="dim">${esc(M.fmtDate(g.start_utc))}${g.status === 'ao_vivo' ? ' <span class="tag live">Ao vivo</span>' : ''}${['agendado', 'ao_vivo'].includes(g.status) ? (g.open ? ' <span class="tag accent">Confirmado</span>' : ' <span class="tag">Sem confirmar</span>') : ''}</p>
          ${['agendado', 'ao_vivo'].includes(g.status) ? `
          <div class="row">
            <label class="check"><input type="checkbox" data-open ${g.open ? 'checked' : ''}><span>Vamos passar este jogo</span></label>
            <label>Abre às<input type="time" data-opens value="${esc(g.opens_at || '')}" style="width:8rem"></label>
            <button class="btn ghost" type="button" data-save>Salvar</button>
          </div>` : ''}
          <p class="host-totals"><span><b>${g.confirmed}</b> ${g.confirmed === 1 ? 'confirmado' : 'confirmados'}</span> · <span><b>${g.checkins}</b> ${g.checkins === 1 ? 'check-in presencial' : 'check-ins presenciais'}</span> · <span><b>+${g.companions_present || 0}</b> ${g.companions_present === 1 ? 'acompanhante presente' : 'acompanhantes presentes'}</span>${g.companions ? ` <span class="small dim">(de ${g.companions})</span>` : ''}</p>
          ${g.open && g.screening_id ? `<button class="btn primary" type="button" data-qr="${g.screening_id}">${icon('qr')} Abrir QR de check-in presencial</button>
            <div class="row" data-tv='{"match_id":${g.id}}'><button class="btn ghost" type="button" data-tv-open>Abrir controle do telão</button>
              <button class="btn ghost" type="button" data-tv-share>${icon('share')} Dar acesso a outra pessoa</button></div>` : ''}
          ${g.open && g.signal ? signalBox(g.signal) : ''}
          ${g.open && g.screening_id ? `<fieldset class="card" data-ck="${g.screening_id}"><legend>Checklist do jogo (${(x.checklist[g.screening_id] || []).length}/${items.length})</legend>
            <div class="checklist">${items.map(([k, label]) => `<label class="check"><input type="checkbox" data-item="${esc(k)}" ${(x.checklist[g.screening_id] || []).includes(k) ? 'checked' : ''}><span>${esc(label)}</span></label>`).join('')}</div></fieldset>` : ''}
          ${M.attendanceOpen(g) ? `<p><button class="btn ghost" type="button" data-att="${g.id}">${icon('list')} Lista de presença</button></p>` : ''}
          ${g.attendees.length ? `<details><summary>Lista de confirmados (${g.attendees.length})</summary>
            <ul>${g.attendees.map((a) => `<li>${esc(a.name)}${a.checked_in ? ' <span class="tag blue">check-in presencial</span>' : ''}</li>`).join('')}</ul></details>` : ''}
        </article>`).join('')}</div>
      `;
    main.innerHTML = `
      <p class="dim small" data-tpl="Área do {lider}"></p>
      ${tc ? `${torcidaParts(tc).head}${gamesHtml}${torcidaParts(tc).rest}${pageBlock(tc)}<h2>${esc(M.t('toca_oficial'))}: ${esc(v.name)}</h2>` : `<h1>${esc(v.name)}</h1>`}
      ${v.status !== 'aprovado' ? `<p class="err">Local ${esc(v.status)}: não aparece no mapa agora.</p>` : ''}
      ${onlineHtml}
      <p><a href="/toca/${esc(v.slug)}">Ver página pública</a></p>
      <div class="row">
        <a class="btn primary" href="/kit/${esc(v.slug)}">Kit de divulgação</a>
        <a class="btn ghost" href="/kit/${esc(v.slug)}/relatorio">Relatório do local</a>
      </div>
      <p class="small">Avaliação do local: ${x.reviews.total ? `<b>${esc(String(x.reviews.avg).replace('.', ','))}</b> de 5 · ${M.plural(x.reviews.total, 'avaliação', 'avaliações')}` : 'nenhuma avaliação ainda'}</p>
      ${tc ? '' : `<section class="card stack">
        <label class="check"><input type="checkbox" id="contact" ${v.contact_public ? 'checked' : ''}><span>${esc(M.tx('host_contact_public'))}</span></label>
      </section>`}

      <h2>Nível do local</h2>
      ${d.levels.map((lv) => `<section class="card stack">
        <p class="row small"><span class="tag accent">${esc(cfg.frentes[lv.front].nome)}</span>${M.levelTag(lv)}</p>
        <p>${M.plural(lv.checkins, 'check-in válido', 'check-ins válidos')}${lv.season ? ` na temporada ${esc(lv.season.name)}` : ''} · ${esc(M.levelMissing(lv))}</p>
        <ul class="small">${['bronze', 'prata', 'ouro'].map((k) => `<li><b>${esc(M.levelName(k))}</b>: ${esc((M.tx('level_benefits') || {})[k] || '')}</li>`).join('')}</ul>
      </section>`).join('')}

      <h2>Ganhadores de sorteio</h2>
      ${d.raffles.length ? `<ul class="card">${d.raffles.map((w) => `<li>${esc(w.name)} · ${esc(M.matchLabel(w))} <span class="small dim">sorteio #${w.id}</span></li>`).join('')}</ul>`
        : '<p class="dim">Nenhum ganhador deste local ainda.</p>'}

      ${tc ? '' : gamesHtml}

      ${!tc && x.partner_open ? `<h2>Oferta do parceiro</h2>
      <form id="pf" class="card stack partner" novalidate>
        <p class="small dim">${esc(M.tx('partner_help'))}</p>
        ${pt ? `<p class="small">Situação: <span class="tag">${esc({ pendente: 'aguardando aprovação', aprovado: 'aprovada', recusado: 'recusada' }[pt.status] || pt.status)}</span></p>` : ''}
        <label>Oferta (texto curto)<input name="offer" maxlength="120" value="${esc(pt?.offer || '')}" placeholder="ex.: combo do torcedor"></label>
        <label>Válida até<input name="until" type="date" value="${esc(pt?.until || '')}"></label>
        <label>Site (https://)<input name="site" type="url" maxlength="300" value="${esc(pt?.site || '')}" placeholder="https://"></label>
        <button class="btn primary" type="submit">Enviar para aprovação</button>
        <p class="small dim">Deixe a oferta em branco e envie para tirar a oferta do site.</p>
      </form>` : ''}

      <h2>Parceiro do local</h2>
      <form id="pdf" class="card stack" novalidate>
        ${x.partner_decl ? `<p class="small">Declarado: <b>${esc(x.partner_decl.name)}</b> (${esc(x.partner_decl.category_name)})${x.partner_decl.offer ? ` · ${esc(x.partner_decl.offer)}` : ''}
          <span class="tag${x.partner_decl.status === 'aprovado' ? ' accent' : ''}">${esc(M.PARTNER_STATUS[x.partner_decl.status] || x.partner_decl.status)}</span></p>` : '<p class="small dim">Nenhum parceiro declarado.</p>'}
        ${M.partnerFields({ cur: x.partner_decl })}
        <button class="btn primary" type="submit">${x.partner_decl ? 'Salvar (volta para revisão)' : 'Enviar para revisão'}</button>
      </form>

      ${tc ? seatForm(tc) : `<h2>Dados do local</h2>
      <form id="vf" class="card stack" novalidate>
        <label>Nome do local<input name="vname" value="${esc(v.name)}" maxlength="120"></label>
        <label>Tipo<select name="type">${['bar', 'restaurante', 'espaco_evento', 'sede', 'outro'].map((t) => `<option value="${t}" ${t === v.type ? 'selected' : ''}>${esc(M.typeLabel(t))}</option>`).join('')}</select></label>
        <label>Endereço<input name="address" value="${esc(v.address)}" maxlength="200"></label>
        <label>Capacidade<input name="capacity" type="number" min="0" value="${v.capacity ?? ''}"></label>
        <label>Observações<textarea name="notes" rows="3" maxlength="500">${esc(v.notes || '')}</textarea></label>
        ${M.frontChecks(v.fronts)}
        <button class="btn primary" type="submit">Salvar dados</button>
      </form>`}
      <p class="err" id="msg" role="alert" hidden></p>
      <p class="row">${M.helpLink(helpCtx(tc, v))}<button class="btn ghost" id="forget" type="button">Sair deste aparelho</button></p>`;
    M.applyTerms(main);

    $('#confirm-next')?.addEventListener('click', () => guard(async () => {
      for (const g of toConfirm) await api('/api/host/games/' + g.id, { method: 'PUT', body: { open: true } });
      render();
    }));
    main.querySelectorAll('[data-save]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const card = b.closest('[data-m]');
      await api('/api/host/games/' + card.dataset.m, { method: 'PUT', body: { open: card.querySelector('[data-open]').checked, opens_at: card.querySelector('[data-opens]').value } });
      render();
    })));
    main.querySelectorAll('[data-att]').forEach((b) => b.addEventListener('click', () => guard(() =>
      M.openAttendance({ path: `/api/host/games/${b.dataset.att}/presenca`, headers: { 'X-Host-Token': token }, fileName: `presenca-${b.dataset.att}`, markPath: '/api/host/acompanhantes/' }))));
    main.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Endereço copiado'; } catch { b.textContent = b.dataset.copy; }
    }));
    main.querySelectorAll('[data-ck] input[data-item]').forEach((c) => c.addEventListener('change', () => guard(async () => {
      try { await api('/api/host/checklist/' + c.closest('[data-ck]').dataset.ck, { method: 'PUT', body: { item: c.dataset.item, done: c.checked } }); }
      catch (ex) { c.checked = !c.checked; throw ex; }
      const fs = c.closest('[data-ck]');
      fs.querySelector('legend').textContent = `Checklist do jogo (${fs.querySelectorAll('input:checked').length}/${items.length})`;
    })));
    if (tc) bindTorcida(tc);
    $('#pf')?.addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      const f = e.target.elements;
      await api('/api/host/partner', { method: 'PUT', body: { offer: f.offer.value, until: f.until.value, site: f.site.value } });
      render();
    }));
    // Lote 6C-2: declarar, trocar ou tirar o parceiro do local ("Não" = tirar). Troca volta para revisão.
    if ($('#pdf')) M.bindPartner($('#pdf'));
    $('#pdf')?.addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      const pd = M.partnerFrom(e.target);
      if (pd && (pd.name.length < 2 || !pd.category)) throw new Error('Informe o nome e a categoria do parceiro (ou marque "Não").');
      await api('/api/host/partner-decl', { method: 'PUT', body: pd || { name: '' } });
      render();
    }));
    main.querySelectorAll('[data-qr]').forEach((b) => b.addEventListener('click', () => openQr(b.dataset.qr)));
    $('#vf')?.addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      const f = e.target.elements;
      await api('/api/host/venue', { method: 'PATCH', body: { name: f.vname.value, type: f.type.value, address: f.address.value, capacity: f.capacity.value, notes: f.notes.value, fronts: M.frontsFrom(e.target) } });
      render();
    }));
    $('#contact')?.addEventListener('change', (e) => guard(async () => {
      try { await api('/api/host/contact', { method: 'PUT', body: { contact_public: e.target.checked } }); }
      catch (ex) { e.target.checked = !e.target.checked; throw ex; }
    }));
    $('#forget').addEventListener('click', () => { localStorage.removeItem(LS); location.reload(); });
  }

  // ---------- Lote 6A: blocos da torcida (nome, nível, sede, contadores, membros, tags, requisitos, cota, troca de sede) ----------
  const ST = ['assiduo', 'efetivo', 'aspirante', 'participante'];
  function torcidaParts(tc) {
    const reqLabel = (i) => ({
      efetivos: `Membros ${M.memberLabel('efetivo')} ou ${M.memberLabel('assiduo')}`,
      capitaes: M.t('lideres'),
      comandante: `Um ${M.t('comandante')} (o responsável, com pelo menos mais um ${M.t('lider')})`,
    }[i.key] || i.key);
    const head = `<h1>${esc(tc.name)}</h1>
      <p class="row small">${M.tLevelOf(tc)}${M.organizadaTag(tc)}${tc.status !== 'aprovado' ? `<span class="tag">${esc(tc.status)}</span>` : ''}
        <span class="tag">${esc(M.roleLabel(tc.me.role))}</span></p>
      <p>${tc.seat ? M.seatText(tc.seat) : `Sem ${esc(M.t('toca_oficial'))}`} · <a href="/comunidade/${esc(tc.slug)}">Ver página pública</a></p>
      <p class="row small">${M.atuacaoTags(tc.fronts)}</p>
      ${!tc.organizada && tc.level.next ? `<p class="small dim">${M.falta(tc.level.next.missing, true)} ${M.plural(tc.level.next.missing, 'membro', 'membros')} ${esc(M.memberLabel('efetivo'))} ou ${esc(M.memberLabel('assiduo'))} para ${esc(tc.level.next.nome)}.</p>` : ''}
`;
    // Os contadores ficam depois dos jogos: no celular o botão do QR precisa caber na primeira tela.
    const rest = `<div class="stat-row">${ST.map((k) => `<div class="card"><div class="big">${tc.counts[k]}</div>${esc(M.memberLabel(k))}</div>`).join('')}</div>
      ${jornadaBlock(tc)}${groupsBlock(tc)}${eventsBlock(tc)}
      <form id="fronts-f" class="card stack" novalidate>${M.atuacaoField(tc.fronts)}
        <button class="btn ghost" type="submit">Salvar atuação</button></form>
      ${discordHtml(tc)}
      ${bracoHtml(tc)}
      <section class="stack"><h2>Membros</h2>
        ${tc.members.length ? `<ul class="card">${tc.members.map((m) => `<li>${esc(m.name)} ${M.memberTag(m.status)}</li>`).join('')}</ul>`
          : `<p class="dim">Ninguém entrou ainda. Divulgue a página pública da ${esc(M.t('coletivo').toLowerCase())}.</p>`}
      </section>
      ${tc.organizada ? `<form id="tags-f" class="card stack" novalidate><h2>Tags</h2>
        <p class="small dim">Até ${tc.tags_max} tags de 2 a 20 caracteres, separadas por vírgula. Sem telefone, e-mail ou link.</p>
        <label>Tags<input name="tags" value="${esc(tc.tags.join(', '))}" maxlength="80"></label>
        <button class="btn ghost" type="submit">Salvar tags</button></form>` : ''}
      <section class="card stack"><h2>${esc(M.t('organizada'))}</h2>
        <p class="small dim">Quem decide é a organização. ${tc.requirements.all_done ? 'Requisitos cumpridos.' : 'O que falta:'}</p>
        <ul class="small">${tc.requirements.items.map((i) => `<li>${i.done ? icon('check') + ' feito' : 'falta'} · ${esc(reqLabel(i))}: ${i.have}/${i.need}</li>`).join('')}</ul>
        <p class="small">${esc(M.t('lideres'))} na cota: ${tc.quota.used} de ${tc.quota.max}${tc.quota.missing_members ? ` · ${M.falta(tc.quota.missing_members)} ${M.plural(tc.quota.missing_members, 'membro oficial', 'membros oficiais')} para mais um` : ''}.</p>
      </section>`;
    return { head, rest };
  }
  // Lote 6A, ajuste: Discord vira pedido na fila da organização (sem prazo); o link só aparece depois que o admin cola.
  function discordHtml(tc) {
    const d = tc.discord;
    if (d.url) return `<p class="card small">Discord: <a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(d.url)}</a></p>`;
    if (d.requested) return `<p class="card small">${esc(M.tx('torcida_discord_sent'))}</p>`;
    if (!d.eligible) return `<p class="small dim">Canal no Discord: ${M.falta(d.missing)} ${M.plural(d.missing, 'membro', 'membros')} ${esc(M.memberLabel('efetivo'))} ou ${esc(M.memberLabel('assiduo'))}.</p>`;
    return `<div class="card stack"><p class="small">${esc(M.tx('torcida_discord_hint'))}</p>
      <button class="btn ghost" type="button" id="discord-req">${icon('chat')} Pedir canal no Discord</button></div>`;
  }
  // {braco}: pedido (abaixo do nível, só o que falta), situação do pedido, vínculo atual; na mãe, pedidos recebidos e braços.
  function bracoHtml(tc) {
    const b = tc.braco, B = M.t('braco'), low = B.toLowerCase(), O = M.t('organizada');
    let mine = '';
    if (b.parent) mine = `<section class="card stack"><h2>${esc(B)}</h2><p>${esc(B)} da <a href="/comunidade/${esc(b.parent.slug)}">${esc(b.parent.name)}</a>.</p>
      <button class="btn danger" type="button" id="braco-end">Desfazer vínculo</button></section>`;
    else if (b.request) mine = `<section class="card stack"><h2>${esc(B)} da ${esc(b.request.parent)}</h2>
      <p class="small">${esc(M.fill(M.tx(b.request.accepted ? 'torcida_braco_wait_admin' : 'torcida_braco_wait_parent')))}</p></section>`;
    // Lote 6D: "Sua {coletivo} faz parte de uma {organizada}?" já antes da faixa mínima. O pedido fica pendente ("pedido de {braco}
    // pendente") e só vira vínculo com o aceite da {organizada}, a aprovação da organização e a faixa mínima cumprida.
    else if (b.eligible) mine = `<section class="card stack"><h2>${esc(M.fill('Sua {coletivo} faz parte de uma {organizada}?'))}</h2>
      <p class="small dim">${esc(M.fill(M.tx('torcida_braco_help')))}</p>
      ${b.missing ? `<p class="small">${M.falta(b.missing, true)} ${M.plural(b.missing, 'membro', 'membros')} ${esc(M.memberLabel('efetivo'))} ou ${esc(M.memberLabel('assiduo'))} para o vínculo valer. Dá para pedir agora: fica como pedido de ${esc(low)} pendente.</p>` : ''}
      <form id="braco-f" class="stack" novalidate data-early="${b.missing ? 1 : 0}"><label>${esc(O)}<select name="mae"><option value="">Carregando…</option></select></label>
          <label>Mensagem (opcional)<textarea name="message" maxlength="300" rows="3"></textarea></label>
          <button class="btn ghost" type="submit">Pedir para ser ${esc(low)}</button></form></section>`;
    const inc = tc.branch_requests.length ? `<section class="card stack"><h2>Pedidos de ${esc(low)}</h2>
      <ul class="stack">${tc.branch_requests.map((r) => `<li data-breq="${r.id}"><b>${esc(r.name)}</b> · ${esc(r.city || '')}${r.uf ? '/' + esc(r.uf) : ''} ${M.tLevelTag(r.level)}
        <span class="small">${M.plural(r.effective, 'membro', 'membros')} ${esc(M.memberLabel('efetivo'))}/${esc(M.memberLabel('assiduo'))}</span>
        ${r.message ? `<br><span class="small dim">${esc(r.message)}</span>` : ''}<br>
        ${r.accepted ? '<span class="small">Aceito. Falta a aprovação da organização.</span>'
          : '<button class="btn primary" type="button" data-bdec="aceito">Aceitar</button> <button class="btn danger" type="button" data-bdec="recusado">Recusar</button>'}</li>`).join('')}</ul></section>` : '';
    const own = tc.branches.length ? `<section class="card stack"><h2>${esc(M.t('bracos'))}</h2>
      <ul class="stack">${tc.branches.map((x) => `<li data-bslug="${esc(x.slug)}"><a href="/comunidade/${esc(x.slug)}">${esc(x.name)}</a> · ${esc(x.city || '')}${x.uf ? '/' + esc(x.uf) : ''}
        <button class="btn ghost" type="button" data-bend>Desfazer vínculo</button></li>`).join('')}</ul></section>` : '';
    return mine + inc + own;
  }
  function seatForm(tc) {
    const TO = esc(M.t('toca_oficial'));
    return `<form id="seat-f" class="card stack" novalidate><h2>Trocar ${TO}</h2>
      ${tc.seat_request ? `<p class="small">Pedido em análise${tc.seat_request.venue ? `: ${esc(tc.seat_request.venue)}` : `: ficar sem ${TO}`}.</p>` : ''}
      <p class="small dim">O pedido vai para a organização, que decide.</p>
      <label>Local aprovado<input name="venue_q" autocomplete="off" placeholder="Busque pelo nome"></label><ul class="suggest" hidden></ul>
      <label class="check"><input type="checkbox" name="none"><span>Ficar sem ${TO}</span></label>
      <button class="btn ghost" type="submit">Pedir troca</button></form>`;
  }
  function bindTorcida(tc) {
    bindPage();
    bind6c(tc);
    $('#fronts-f')?.addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      const fronts = M.atuacaoFrom(e.target);
      if (!fronts.length) throw new Error('Escolha a atuação.');
      await api('/api/host/torcida/atuacao', { method: 'PUT', body: { fronts } });
      render();
    }));
    $('#discord-req')?.addEventListener('click', () => guard(async () => { await api('/api/host/torcida/discord', { method: 'POST', body: {} }); render(); }));
    $('#braco-end')?.addEventListener('click', () => guard(async () => {
      if (!confirm('Desfazer o vínculo?')) return;
      await api('/api/host/torcida/braco', { method: 'DELETE', body: {} }); render();
    }));
    document.querySelectorAll('[data-bdec]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      await api('/api/host/torcida/bracos/pedidos/' + b.closest('li').dataset.breq, { method: 'PATCH', body: { status: b.dataset.bdec } }); render();
    })));
    document.querySelectorAll('[data-bend]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      if (!confirm('Desfazer o vínculo?')) return;
      await api('/api/host/torcida/bracos/' + b.closest('li').dataset.bslug, { method: 'DELETE', body: {} }); render();
    })));
    const bf = $('#braco-f');
    if (bf) {
      M.api('/api/torcidas?organizada=1').then((list) => {
        const moms = list.filter((c) => c.organizada && !c.parent && c.slug !== tc.slug);
        bf.mae.innerHTML = `<option value="">Escolha</option>${moms.map((c) => `<option value="${esc(c.slug)}">${esc(c.name)}${c.city ? ` · ${esc(c.city)}` : ''}</option>`).join('')}`;
      }).catch(() => {});
      bf.addEventListener('submit', (e) => guard(async () => {
        e.preventDefault();
        if (!bf.mae.value) throw new Error('Escolha a ' + M.t('organizada') + '.');
        await api('/api/host/torcida/braco', { method: 'POST', body: { mae: bf.mae.value, message: bf.message.value, ...(bf.dataset.early === '1' ? { antecipado: true } : {}) } });
        render();
      }));
    }
    $('#tags-f')?.addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      await api('/api/host/torcida/tags', { method: 'PUT', body: { tags: e.target.elements.tags.value.split(',').map((t) => t.trim()).filter(Boolean) } });
      render();
    }));
    const sf = $('#seat-f');
    if (!sf) return;
    let picked = null, venues = null;
    const list = sf.querySelector('.suggest');
    sf.venue_q.addEventListener('input', async () => {
      picked = null;
      venues = venues || await M.api('/api/venues').catch(() => []);
      const qv = sf.venue_q.value.trim().toLowerCase();
      const hits = qv.length < 2 ? [] : venues.filter((v) => v.name.toLowerCase().includes(qv) || v.city.toLowerCase().includes(qv)).slice(0, 6);
      list.innerHTML = hits.map((v) => `<li><button type="button" data-slug="${esc(v.slug)}">${esc(v.name)} · ${esc(v.city)}</button></li>`).join('');
      list.hidden = !hits.length;
      list.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { picked = b.dataset.slug; sf.venue_q.value = b.textContent; list.hidden = true; }));
    });
    sf.addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      if (!sf.none.checked && !picked) throw new Error(M.fill('Escolha um local da lista ou marque "Ficar sem {toca_oficial}".'));
      await api('/api/host/torcida/sede', { method: 'POST', body: { venue: sf.none.checked ? null : picked } });
      render();
    }));
  }

  // ---------- Lote 6C: jornada com o progresso real, "Meus grupos de WhatsApp" e eventos da {coletivo} ----------
  function jornadaBlock(tc) {
    const cur = M.jornadaSteps().find((x) => x.id === M.jornadaCurrent(tc.jornada));
    return `<details class="card" id="jornada"><summary><b>${esc(M.fill('Jornada até {organizada}'))}</b> · você está em <b>${esc(cur ? cur.nome : '')}</b></summary>
      <div class="stack" style="margin-top:.75rem">${M.jornadaHtml(tc.jornada)}<p class="small"><a href="/comunidades/jornada">Ver a página da jornada</a></p></div></details>`;
  }
  const G_ST = { pendente: 'em análise', aprovado: 'no ar', recusado: 'recusado', pausado: 'pausado' };
  function groupsBlock(tc) {
    return `<section class="card stack" id="my-groups"><h2>Meus grupos de WhatsApp</h2>
      ${tc.groups.length ? `<ul class="plain stack">${tc.groups.map((g) => `<li class="row small"><b style="flex:1 1 10rem">${esc(g.name)}</b>
        <span class="tag${g.status === 'aprovado' ? ' accent' : ''}">${esc(G_ST[g.status] || g.status)}</span>${g.listed ? '' : '<span class="tag">fora do diretório</span>'}${g.full ? '<span class="tag full">Lotado</span>' : ''}
        ${g.members_count != null ? `<span class="dim">${M.plural(g.members_count, 'pessoa', 'pessoas')}</span>` : ''}</li>`).join('')}</ul>`
        : '<p class="dim small">Nenhum grupo ligado ainda.</p>'}
      <details><summary class="btn ghost">${icon('plus')} Adicionar grupo</summary>
        <form id="grp-f" class="stack" novalidate>
          <label>Nome<input name="name" maxlength="100" value="${esc(tc.next_group_name)}"></label>
          <label>Link de convite<input name="invite_url" required inputmode="url" placeholder="https://chat.whatsapp.com/..."></label>
          <label class="check"><input type="checkbox" name="public" checked><span>Deixar público no diretório</span></label>
          <label>Tags (até 3, separadas por vírgula)<input name="tags" maxlength="70"></label>
          <label class="check"><input type="checkbox" name="admin_declared"><span>${esc(M.tx('group_admin_decl'))} ${esc(M.tx('group_rules'))}</span></label>
          <button class="btn primary" type="submit">Enviar para a organização</button>
        </form></details></section>`;
  }
  function eventsBlock(tc) {
    const ev = tc.eventos;
    if (!ev) return '';
    const why = !ev.approved ? M.fill('A {coletivo} precisa estar aprovada.') : ev.missing ? `${M.falta(ev.missing, true)} ${M.plural(ev.missing, 'membro oficial', 'membros oficiais')} (mínimo ${ev.min}).`
      : ev.future >= ev.max_future ? `Limite de ${ev.max_future} eventos futuros. Cancele um para criar outro.` : '';
    const ST_EV = { publicado: 'publicado', pendente: 'em análise', oculto: 'oculto pela organização', cancelado: 'cancelado' };
    return `<section class="card stack" id="my-events"><h2>Eventos da ${esc(M.t('coletivo').toLowerCase())}</h2>
      <p class="small dim">Além dos jogos oficiais. Com uma ${esc(M.t('unidade'))} aprovada, o evento sai na hora; com outro lugar, passa pela organização.</p>
      ${ev.list.length ? `<ul class="plain stack">${ev.list.map((e) => `<li class="row small" data-ev="${e.id}"><span style="flex:1 1 12rem"><b>${esc(e.title)}</b><br>
        ${esc(M.EVENT_KINDS[e.kind] || e.kind)} · ${esc(M.fmtDate(e.starts_at))} · ${esc(e.venue_name || e.place_text || '')}
        ${e.partner_decl ? `<br><span class="dim">Parceiro: ${esc(e.partner_decl.name)} · ${esc(M.PARTNER_STATUS[e.partner_decl.status] || e.partner_decl.status)}</span>` : ''}</span>
        <span class="tag">${esc(ST_EV[e.status] || e.status)}</span>${['publicado', 'pendente'].includes(e.status) ? '<button class="btn ghost" type="button" data-ev-cancel>Cancelar</button>' : ''}
        ${e.status === 'publicado' && e.venue_slug && e.match_id ? `<span class="row" data-tv='{"event_id":${e.id}}'><button class="btn ghost" type="button" data-tv-open>Abrir controle do telão</button>
          <button class="btn ghost" type="button" data-tv-share>${icon('share')} Dar acesso a outra pessoa</button></span>` : ''}</li>`).join('')}</ul>` : ''}
      ${ev.can_create ? `<details><summary class="btn ghost">${icon('plus')} Criar evento</summary>
        <form id="ev-f" class="stack" novalidate>
          <label>Tipo<select name="kind">${Object.entries(M.EVENT_KINDS).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
          <label>Título<input name="title" required minlength="3" maxlength="80"></label>
          <label>Data e hora<input name="starts_at" type="datetime-local" required></label>
          <label>Jogo (opcional)<select name="match_id"><option value="">Nenhum</option></select></label>
          <div data-not-caravana class="stack">
            <label>${esc(M.t('unidade'))} aprovada (opcional)<input name="venue_q" autocomplete="off" placeholder="Busque pelo nome"></label><ul class="suggest" hidden></ul>
          </div>
          <label><span data-place-label>Lugar (sem endereço: bar ou praça, bairro e cidade)</span><input name="place_text" maxlength="140" placeholder="ex.: Bar do Zé, Pinheiros"></label>
          <div data-caravana class="stack" hidden><label>Destino<input name="destination" maxlength="140"></label></div>
          <div class="row" style="flex-wrap:nowrap">
            <label style="flex:1">Cidade<input name="city"></label>
            <label style="width:6.5rem">UF<select name="uf"><option value="">-</option>${M.ufOptions()}</select></label>
          </div>
          <label>Vagas<input name="seats" type="number" min="1" max="10000" inputmode="numeric"></label>
          <label>Observação (opcional)<textarea name="notes" rows="2" maxlength="280"></textarea></label>
          ${M.partnerFields({ legend: 'Parceiro do evento (opcional)', site: false, prefix: 'ep' })}
          <button class="btn primary" type="submit">Criar evento</button>
        </form></details>`
        : `<button class="btn ghost" type="button" disabled aria-describedby="ev-why">${icon('plus')} Criar evento</button><p class="small" id="ev-why">${esc(why)}</p>`}
    </section>`;
  }
  function bind6c(tc) {
    const gf = $('#grp-f');
    gf?.addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      if (!gf.admin_declared.checked) throw new Error('Marque a declaração de admin do grupo e as regras do diretório.');
      await api('/api/host/torcida/grupos', { method: 'POST', body: { name: gf.elements.name.value, invite_url: gf.invite_url.value, public: gf.public.checked,
        tags: gf.tags.value.split(',').map((t) => t.trim()).filter(Boolean), admin_declared: true } });
      render();
    }));
    // Lote 6F-2: controle do telão da watch party (link do evento, vale até 24 h depois do jogo). "Dar acesso" = outro link para outra pessoa.
    document.querySelectorAll('[data-tv-open], [data-tv-share]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const r = await api('/api/host/telao/link', { method: 'POST', body: JSON.parse(b.closest('[data-tv]').dataset.tv) });
      if (b.hasAttribute('data-tv-open')) { location.assign(r.url); return; }
      const text = `Controle do telão da watch party (vale até ${new Date(r.expires_at).toLocaleString('pt-BR')}): ${r.url}`;
      try { if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(r.url); b.textContent = 'Link copiado'; } }
      catch { prompt('Link do controle do telão:', r.url); }
    })));
    document.querySelectorAll('[data-ev-cancel]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      if (!confirm('Cancelar este evento?')) return;
      await api('/api/host/torcida/eventos/' + b.closest('li').dataset.ev, { method: 'DELETE', body: {} }); render();
    })));
    const ef = $('#ev-f');
    if (!ef) return;
    if (tc.uf) ef.uf.value = tc.uf;
    M.cityInput(ef.city, ef.uf);
    M.api(M.withFront('/api/matches')).then((r) => {
      ef.match_id.insertAdjacentHTML('beforeend', r.matches.filter((m) => ['agendado', 'ao_vivo'].includes(m.status))
        .map((m) => `<option value="${m.id}">${esc(m.modality)} · ${esc(M.matchLabel(m))} · ${esc(M.fmtDate(m.start_utc))}</option>`).join(''));
    }).catch(() => {});
    const kindSync = () => {
      const car = ef.kind.value === 'caravana';
      ef.querySelector('[data-caravana]').hidden = !car;
      ef.querySelector('[data-not-caravana]').hidden = car;
      ef.querySelector('[data-place-label]').textContent = car ? 'Ponto de saída (sem endereço: lugar, bairro e cidade)' : 'Lugar (sem endereço: bar ou praça, bairro e cidade)';
    };
    ef.kind.addEventListener('change', kindSync); kindSync();
    M.bindPartner(ef, 'ep');
    let picked = null, venues = null;
    const sug = ef.querySelector('.suggest');
    ef.venue_q.addEventListener('input', async () => {
      picked = null;
      venues = venues || await M.api('/api/venues').catch(() => []);
      const qv = ef.venue_q.value.trim().toLowerCase();
      const hits = qv.length < 2 ? [] : venues.filter((v) => !v.is_demo && (v.name.toLowerCase().includes(qv) || v.city.toLowerCase().includes(qv))).slice(0, 6);
      sug.innerHTML = hits.map((v) => `<li><button type="button" data-slug="${esc(v.slug)}">${esc(v.name)} · ${esc(v.city)}</button></li>`).join('');
      sug.hidden = !hits.length;
      sug.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { picked = b.dataset.slug; ef.venue_q.value = b.textContent; sug.hidden = true; }));
    });
    ef.addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      const car = ef.kind.value === 'caravana';
      if (!ef.starts_at.value) throw new Error('Informe a data e a hora.');
      const ep = M.partnerFrom(ef, 'ep');
      if (ep && (ep.name.length < 2 || !ep.category)) throw new Error('Informe o nome e a categoria do parceiro (ou marque "Não").');
      if (!picked || car) { if (!ef.place_text.value.trim()) throw new Error(car ? 'Informe o ponto de saída.' : M.fill('Escolha uma {unidade} da lista ou escreva o lugar.')); }
      await api('/api/host/torcida/eventos', { method: 'POST', body: { kind: ef.kind.value, title: ef.title.value, starts_at: new Date(ef.starts_at.value).toISOString(),
        match_id: ef.match_id.value || null, venue: car ? null : picked, place_text: ef.place_text.value, destination: car ? ef.destination.value : null,
        city: ef.city.value, uf: ef.uf.value, country: 'BR', seats: ef.seats.value || null, notes: ef.notes.value, partner: ep } });
      render();
    }));
  }

  // ---------- Ajuste 2: página da {organizada} (lema, apresentação, redes, avisos, feitos). Publica na hora. ----------
  const SOCIAL = [['instagram', 'Instagram', 'https://instagram.com/...'], ['x', 'X', 'https://x.com/...'], ['tiktok', 'TikTok', 'https://tiktok.com/@...'],
    ['youtube', 'YouTube', 'https://youtube.com/@...'], ['twitch', 'Twitch', 'https://twitch.tv/...'], ['facebook', 'Facebook', 'https://facebook.com/...']];
  const counter = (name, max, val) => `<span class="small dim" data-count="${name}">${(val || '').length}/${max}</span>`;
  function pageBlock(tc) {
    const pg = tc.page;
    if (!tc.organizada || !pg) return '';
    const hidden = '<span class="tag">Oculto pela organização</span>';
    const item = (kind, id, txt, extra, st) => `<li data-${kind}="${id}">${txt}${extra}${st === 'oculto' ? ` ${hidden}` : ` <button class="btn ghost" type="button" data-del-${kind}>Apagar</button>`}</li>`;
    const maxMonth = new Date().toISOString().slice(0, 7);
    return `<section class="card stack" id="page-sec"><h2>${esc(M.fill('Página da {coletivo}'))}</h2>
      <p class="small dim">${esc(M.tx('torcida_page_help'))}</p>
      <form id="pg-f" class="stack" novalidate>
        <label>Lema ${counter('motto', 80, pg.motto)}<input name="motto" maxlength="80" value="${esc(pg.motto || '')}"></label>
        <label>Apresentação ${counter('about', 600, pg.about)}<textarea name="about" maxlength="600" rows="5">${esc(pg.about || '')}</textarea></label>
        <fieldset class="stack" style="border:1px solid var(--line);padding:.75rem"><legend>Redes sociais</legend>
          ${SOCIAL.map(([k, l, ph]) => `<label>${esc(l)}<input name="so_${k}" type="url" inputmode="url" maxlength="300" placeholder="${esc(ph)}" value="${esc(pg.socials[k] || '')}"></label>`).join('')}
        </fieldset>
        <button class="btn ghost" type="submit">Salvar página</button>
      </form>
      <form id="post-f" class="stack" novalidate><h3>Novo aviso</h3>
        <label>Aviso ${counter('body', 280)}<textarea name="body" maxlength="280" rows="3"></textarea></label>
        <button class="btn ghost" type="submit">Publicar aviso</button></form>
      ${pg.posts.length ? `<ul class="stack small">${pg.posts.map((p) => item('post', p.id, M.textHtml(p.body), ` <span class="dim">· ${esc(M.ago(p.created_at))}</span>`, p.status)).join('')}</ul>` : ''}
      <form id="feat-f" class="stack" novalidate><h3>Novo feito</h3>
        <label>Título ${counter('title', 80)}<input name="title" maxlength="80"></label>
        <label>Mês<input name="month" type="month" max="${maxMonth}" value="${maxMonth}"></label>
        <button class="btn ghost" type="submit">Publicar feito</button></form>
      ${pg.feats.length ? `<ul class="stack small">${pg.feats.map((f) => item('feat', f.id, `<b>${esc(f.title)}</b>`, ` <span class="dim">· ${esc(f.month.slice(5))}/${esc(f.month.slice(0, 4))}</span>`, f.status)).join('')}</ul>` : ''}
      <p><a class="btn ghost" href="/comunidade/${esc(tc.slug)}">Ver a página</a></p>
    </section>`;
  }
  function bindPage() {
    const sec = $('#page-sec');
    if (!sec) return;
    sec.querySelectorAll('input[maxlength], textarea').forEach((el) => {
      const c = sec.querySelector(`[data-count="${el.name}"]`);
      if (c) el.addEventListener('input', () => { c.textContent = `${el.value.length}/${el.maxLength}`; });
    });
    $('#pg-f').addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      const f = e.target.elements;
      await api('/api/host/torcida/pagina', { method: 'PUT', body: { motto: f.motto.value, about: f.about.value,
        socials: Object.fromEntries(SOCIAL.map(([k]) => [k, f['so_' + k].value.trim()]).filter(([, v]) => v)) } });
      render();
    }));
    $('#post-f').addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      await api('/api/host/torcida/avisos', { method: 'POST', body: { body: e.target.elements.body.value } });
      render();
    }));
    $('#feat-f').addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      const f = e.target.elements;
      await api('/api/host/torcida/feitos', { method: 'POST', body: { title: f.title.value, month: f.month.value } });
      render();
    }));
    sec.querySelectorAll('[data-del-post], [data-del-feat]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      if (!confirm('Apagar?')) return;
      const li = b.closest('li');
      await api(li.dataset.post ? '/api/host/torcida/avisos/' + li.dataset.post : '/api/host/torcida/feitos/' + li.dataset.feat, { method: 'DELETE', body: {} });
      render();
    })));
  }

  // Sinal ao vivo para a produção: link/endereço e senha cadastrados pelo admin. Nada disso é público.
  const SIGNAL_LABEL = { vmix_call: 'vMix Call', srt: 'SRT', rtmp: 'RTMP' };
  const TEST_LABEL = { nao_testado: 'não testado', ok: 'testado: ok', problema: 'teste com problema' };
  function signalBox(sig) {
    const steps = M.tx('signal_steps') || [];
    const open = sig.type === 'vmix_call'
      ? `<a class="btn blue" href="${esc(sig.url)}" target="_blank" rel="noopener noreferrer">Abrir sinal</a>`
      : `<button class="btn blue" type="button" data-copy="${esc(sig.url)}">Abrir sinal (copiar endereço)</button>`;
    return `<div class="signal stack">
      <h4>Sinal ao vivo · ${esc(SIGNAL_LABEL[sig.type] || sig.type)} <span class="tag">${esc(TEST_LABEL[sig.test] || sig.test)}</span></h4>
      <div class="row">${open}</div>
      ${sig.type !== 'vmix_call' ? `<p class="small">Endereço: <code>${esc(sig.url)}</code></p>` : ''}
      ${sig.password ? `<p class="small">Senha: <code>${esc(sig.password)}</code></p>` : ''}
      <ol class="small">${steps.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>
    </div>`;
  }

  async function guard(fn) {
    const msg = $('#msg');
    try { msg.hidden = true; await fn(); } catch (e) { msg.textContent = e.message; msg.hidden = false; }
  }

  // QR em tela cheia; troca a cada janela de 60 s.
  function openQr(screeningId) {
    const sheet = document.createElement('section');
    sheet.className = 'sheet'; sheet.style.maxHeight = '100vh'; sheet.style.top = '0';
    sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-label', 'QR de check-in presencial');
    sheet.innerHTML = `<button class="btn ghost close" type="button" aria-label="Fechar">${icon('close')}</button>
      <h2>Check-in presencial</h2><div class="qr" id="qr"></div>
      <p class="center"><span class="big" id="qr-n">0</span> <span class="dim">check-ins presenciais</span></p>
      <p class="small dim" id="qr-exp"></p>`;
    document.body.append(sheet);
    const close = () => { clearTimeout(qrTimer); sheet.remove(); render(); };
    sheet.querySelector('.close').addEventListener('click', close);
    sheet.querySelector('.close').focus();
    const tickQr = async () => {
      try {
        const r = await api('/api/host/qr?screening=' + screeningId);
        sheet.querySelector('#qr').innerHTML = QR.toSvg(r.url);
        sheet.querySelector('#qr-n').textContent = r.checkins;
        sheet.querySelector('#qr-exp').textContent = 'O código troca a cada minuto. Peça para a torcida escanear com a câmera do celular.';
        qrTimer = setTimeout(tickQr, Math.min(r.expires_in, 15) * 1000);
      } catch (e) {
        sheet.querySelector('#qr').innerHTML = `<p class="err" style="color:#000;background:#fff">${esc(e.message)}</p>`;
        qrTimer = setTimeout(tickQr, 30000);
      }
    };
    tickQr();
  }

  render();
})();
