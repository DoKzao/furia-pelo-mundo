(async function () {
  'use strict';
  const { $, esc, icon } = M;
  const telaoCfg = (await M.config()).telao || {};
  const slug = location.pathname.split('/').pop();
  const main = $('#main');

  async function render() {
    let v;
    try { v = await M.api(M.withFront('/api/venues/' + encodeURIComponent(slug))); }
    catch { main.innerHTML = `<h1>Local não encontrado</h1><p><a class="btn" href="/mapa">Voltar ao mapa</a></p>`; return; }
    // Link de local aberto por quem estava na outra frente: a página segue a frente do local (senão não aparece jogo nem
    // "Eu vou"). Se a pessoa escolheu a frente no seletor (?frente= na URL), vale a escolha dela.
    if (!v.fronts.includes(M.frente) && v.fronts.length && !new URLSearchParams(location.search).has('frente')) {
      const u = new URL(location.href); u.searchParams.set('frente', v.fronts[0]);
      location.replace(u); return;
    }
    document.title = `${v.name} · ${M.t('produto')}`;
    const route = `https://www.google.com/maps/dir/?api=1&destination=${v.lat},${v.lng}`;
    const hosts = v.hosts.length ? `<p class="dim">${esc(v.hosts.length > 1 ? M.t('lideres') : M.t('lider'))}: ${esc(v.hosts.join(', '))}</p>` : '';
    // Lote 6D: foto grande no topo (ou faixa com o ícone do tipo, sem foto falsa), Online/Offline com o próximo jogo e UM botão;
    // o resto em abas (Jogos · Fotos · Ranking · Como chegar). O {forum} e o apoio ficam abaixo das abas.
    const nextS = v.next ? v.screenings.find((x) => x.id === v.next.id) : null;
    const TABS = [['jogos', 'Jogos'], ['fotos', 'Fotos'], ['ranking', 'Ranking'], ['chegar', 'Como chegar']];
    main.innerHTML = `
      <div class="toca-hero${v.photo ? '' : ' no-photo'}">${v.photo ? `<img src="${esc(v.photo)}" alt="Foto de ${esc(v.name)}">` : `<span class="hero-icon">${M.typeIcon(v.type)}</span>`}</div>
      <div class="row small">${v.is_demo ? `<span class="tag">${esc(M.tx('demo_notice'))}</span>` : ''}${v.badge !== 'nenhum' ? `<span class="tag blue">${esc(v.badge)}</span>` : ''}${v.founder ? M.founderTag() : ''}${M.levelTag(v.level)}${M.awardTags(v.awards)}</div>
      <h1 style="font-size:clamp(2rem,9vw,3.5rem)">${esc(v.name)}</h1>
      <p class="dim type-line">${M.typeIcon(v.type)} ${esc(M.typeLabel(v.type))} · ${v.city_path ? `<a href="${esc(v.city_path)}">${esc(v.city)}/${esc(v.uf)}</a>` : `${esc(v.city)}/${esc(v.uf)}`}</p>
      ${M.onlineLine(v)}
      ${nextS ? `<p class="primary-row"><button class="btn primary" type="button" data-m="${nextS.id}">${icon('check')} Eu vou</button></p>` : ''}
      ${M.seatLine(v.torcidas)}
      ${M.sponsorLine(v.sponsor)}
      ${M.partnerHtml(v.partner)}
      ${v.fronts.includes(M.frente) ? '' : `<p class="card small">Este local não abre para ${esc(M.t('nome'))}.</p>`}
      <div class="tabs toca-tabs" role="tablist" aria-label="Seções do local">${TABS.map(([k, l], i) => `<button class="btn ghost" type="button" role="tab" id="tab-${k}" aria-controls="pane-${k}" aria-selected="${i === 0}" data-tab="${k}">${l}</button>`).join('')}</div>
      <section class="stack" role="tabpanel" id="pane-jogos" aria-labelledby="tab-jogos">
      <div class="stack" id="games">
        ${v.screenings.length ? v.screenings.map((s) => `
          <article class="card">
            <div class="small dim"><span title="${esc(s.modality)}">${esc(s.modality_short || s.modality)}</span> · ${esc(s.championship)}${s.status === 'ao_vivo' ? ' <span class="tag live">Ao vivo</span>' : ''}</div>
            <h3>${esc(M.matchLabel(s))}</h3>
            <p class="dim">${esc(M.fmtDate(s.start_utc))}${s.best_of ? ' · ' + esc(s.best_of) : ''}</p>
            <p><span class="big">${s.confirmed}</span> <span class="dim">${s.confirmed === 1 ? 'confirmado' : 'confirmados'}${s.companions ? ` · +${esc(M.plural(s.companions, 'acompanhante', 'acompanhantes'))}` : ''}${s.maybe ? ` · ${s.maybe} talvez` : ''}</span></p>
            <div class="stack mine" data-mine="${s.id}"></div>
            <div class="row">
              ${['agendado', 'ao_vivo'].includes(s.status) && s !== nextS ? `<button class="btn primary" type="button" data-m="${s.id}">${icon('check')} Eu vou</button>` : ''}
              ${s.status === 'agendado' ? `<a class="btn ghost" href="/agenda/${s.id}.ics?local=${esc(v.slug)}">${icon('calendar')} Agenda</a>` : ''}
              ${s.status === 'agendado' && new Date(s.start_utc) > Date.now() ? `<button class="btn ghost" type="button" data-pred="${s.id}">${icon('flag')} Dar palpite</button>` : ''}
            </div>
            <p class="small dim" data-agg="${s.id}"></p>
            ${s.status !== 'cancelado' ? `<div class="stack here" data-here="${s.id}"></div>` : ''}
          </article>`).join('') : `<p class="dim">${M.frente === 'futebol' && !v.screenings.length && !(v.unconfirmed || []).length ? esc(M.tx('calendar_soon')) : (v.unconfirmed || []).length ? 'Nenhum jogo confirmado por este local ainda.' : 'Nenhum jogo programado ainda.'}</p>`}
      </div>
      ${(v.unconfirmed || []).length ? `<h2>Jogos sem confirmação</h2>
      <p class="small dim">Este local está no mapa, mas ainda não confirmou que vai passar estes jogos. Quando confirmar, abre a presença.</p>
      <ul class="card" id="unconfirmed">${v.unconfirmed.map((m) => `<li>${esc(M.matchLabel(m))} <span class="small dim">· ${esc(M.fmtDate(m.start_utc))}</span></li>`).join('')}</ul>
      ${v.host_contact ? `<p><a class="btn ghost" href="/falar/${esc(v.slug)}" target="_blank" rel="noopener noreferrer">${icon('chat')} ${esc(M.fill('Perguntar ao {lider}'))}</a></p>` : ''}` : ''}
      <h2>Missões do próximo jogo</h2>
      <div id="missions"><p class="dim">Carregando…</p></div>
      ${(v.groups || []).length ? `<section class="stack" id="groups"><h2>Grupos de WhatsApp</h2>${v.groups.map(M.groupCard).join('')}
        <p><a class="small" href="/grupos?cidade=${encodeURIComponent(v.city)}&uf=${encodeURIComponent(v.uf)}">Ver todos</a></p></section>` : ''}
      ${(v.events || []).length ? `<section class="stack" id="events"><h2>Eventos das ${esc(M.t('coletivos').toLowerCase())} aqui</h2>${v.events.map(M.eventCard).join('')}</section>` : ''}
      </section>
      <section class="stack" role="tabpanel" id="pane-fotos" aria-labelledby="tab-fotos" hidden>
        <div id="mine"></div>
        <div id="gallery"><p class="dim">Carregando…</p></div>
      </section>
      <section class="stack" role="tabpanel" id="pane-ranking" aria-labelledby="tab-ranking" hidden>
        <p class="small">${v.level.level ? `Nível ${esc(M.levelName(v.level.level))} · ` : ''}${M.plural(v.level.checkins, 'check-in', 'check-ins')}${v.level.season ? ` na temporada ${esc(v.level.season.name)}` : ''} · ${esc(M.levelMissing(v.level))}</p>
        <div class="positions">${[['city', 'na cidade'], ['state', 'no estado'], ['country', 'no país']].map(([k, l]) =>
          `<div class="card"><b>${v.positions[k] ? v.positions[k] + 'º' : '–'}</b><span class="small dim">${l}</span></div>`).join('')}</div>
        ${v.positions.country ? '' : '<p class="small dim">Ainda sem pontos nesta frente.</p>'}
        <div id="vr-controls"></div>
        <div id="vr"></div>
      </section>
      <section class="stack" role="tabpanel" id="pane-chegar" aria-labelledby="tab-chegar" hidden>
        <p>${esc(v.address)} · ${esc(v.city)}/${esc(v.uf)}${v.capacity ? ` · capacidade ${v.capacity}` : ''}</p>
        ${v.notes ? `<p class="dim">${esc(v.notes)}</p>` : ''}
        ${hosts}
        <p class="small">${v.reviews ? `Avaliação: <b>${esc(String(v.reviews.avg).replace('.', ','))}</b> de 5 · ${M.plural(v.reviews.total, 'avaliação', 'avaliações')}` : ''}</p>
        <div class="row">
          <a class="btn primary" href="${route}" target="_blank" rel="noopener">${icon('route')} Rota</a>
          ${v.group_link ? `<a class="btn blue" href="${esc(v.group_link)}" target="_blank" rel="noopener noreferrer">${icon(v.group_community ? 'chats' : 'group')} ${v.group_community ? 'Entrar na comunidade' : 'Entrar no grupo'}</a>` : ''}
          ${v.host_contact ? `<a class="btn ghost" href="/falar/${esc(v.slug)}" target="_blank" rel="noopener noreferrer">${icon('chat')} ${esc(M.fill('Falar com o {lider}'))}</a>` : ''}
          <button class="btn ghost" id="share" type="button">${icon('share')} Compartilhar</button>
        </div>
      </section>
      <h2 data-tpl="{forum} do local"></h2>
      <div id="forum" class="stack"><p class="dim">Carregando…</p></div>
      <p class="row"><button class="btn ghost" type="button" id="forum-open">${M.icon('plus')} Abrir tópico</button>
        <a class="small" href="/forum?local=${encodeURIComponent(v.slug)}&nome=${encodeURIComponent(v.name)}">Ver todos</a></p>
      <p><a class="btn ghost support-btn" href="/apoiar?toca=${encodeURIComponent(v.slug)}" data-apoiar data-toca="${esc(v.slug)}" data-name="${esc(v.name)}">${icon('heart')} ${esc(M.SUPPORT_TITLE)}</a></p>`;
    const tabs = [...main.querySelectorAll('[role="tab"]')];
    const pick = (k) => tabs.forEach((b) => { const on = b.dataset.tab === k; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; $('#pane-' + b.dataset.tab).hidden = !on; });
    tabs.forEach((b, i) => {
      b.addEventListener('click', () => pick(b.dataset.tab));
      b.addEventListener('keydown', (e) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { const n = tabs[(i + d + tabs.length) % tabs.length]; pick(n.dataset.tab); n.focus(); } });
    });
    pick(location.hash === '#fotos' ? 'fotos' : 'jogos');
    venueRanking(v);
    M.applyTerms(main);
    M.bindSupport(main);
    if ($('#groups')) M.bindGroupReports($('#groups'));
    const fan = M.fan.get();
    // Lote 5B: 3 tópicos mais recentes ligados a este local.
    M.api(M.withFront(`/api/forum?local=${encodeURIComponent(v.slug)}`), { headers: fan ? { 'X-Fan-Token': fan.token } : {} })
      .then((d) => { $('#forum').innerHTML = d.topics.slice(0, 3).map(M.topicCard).join('') || '<p class="dim">Ainda não tem tópico aqui. Abra o primeiro.</p>'; })
      .catch(() => { $('#forum').innerHTML = ''; });
    $('#forum-open').addEventListener('click', () => M.openTopicSheet({ venue: { slug: v.slug, name: v.name } }));
    gallery(v, 0);
    if (fan) M.api('/api/me/reviews', { headers: { 'X-Fan-Token': fan.token } }).then((list) => mine(v, list.filter((x) => x.slug === v.slug))).catch(() => {});
    M.api(M.withFront('/api/missions'), { headers: fan ? { 'X-Fan-Token': fan.token } : {} })
      .then((d) => { $('#missions').innerHTML = M.missionsHtml(d); }).catch(() => { $('#missions').innerHTML = ''; });
    main.querySelectorAll('[data-agg]').forEach((el) => M.api('/api/predictions/' + el.dataset.agg).then((a) => { el.textContent = 'Palpites: ' + M.predictSummary(a); }).catch(() => {}));
    // Lote 6E: "Quem esteve aqui": nomes só para quem fez check-in nesta watch party ou é da {coletivo} desta {toca_oficial} (o servidor confere).
    main.querySelectorAll('[data-here]').forEach((el) => M.api(`/api/venues/${encodeURIComponent(v.slug)}/presenca/${el.dataset.here}`, { headers: fan ? { 'X-Fan-Token': fan.token } : {} })
      .then((d) => {
        if (!d.started || !d.count) return; // o servidor decide se o jogo já começou (relógio dele)
        const n = M.plural(d.count, 'pessoa fez check-in', 'pessoas fizeram check-in');
        el.innerHTML = d.can_see ? `<details><summary><b>Quem esteve aqui</b> <span class="small dim">· ${esc(n)}</span></summary>
          <p class="here-list">${d.people.map((x) => `<span class="tag">${esc(x.anonymous ? M.tx('presenca_anon') : x.name)}</span>`).join('')}</p></details>`
          : `<p class="small dim">${esc(n)}</p>`;
      }).catch(() => {}));
    if (fan) myGames(v, fan);
    main.querySelectorAll('[data-pred]').forEach((b) => b.addEventListener('click', () => {
      M.openPredict({ match: v.screenings.find((x) => String(x.id) === b.dataset.pred), onDone: () => setTimeout(render, 1500) });
    }));
    main.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => {
      const s = v.screenings.find((x) => String(x.id) === b.dataset.m);
      M.openRsvp({ venue: v.slug, venueName: v.name, match: s, onDone: () => setTimeout(render, 1500) });
    }));
    $('#share').addEventListener('click', async () => {
      const fan = M.fan.get();
      const url = location.origin + location.pathname + (fan?.invite_code ? '?convite=' + fan.invite_code : '');
      const data = { title: v.name, text: `Vem assistir a FURIA comigo: ${v.name}`, url };
      try {
        if (navigator.share) await navigator.share(data);
        else { await navigator.clipboard.writeText(url); $('#share').textContent = 'Link copiado'; }
      } catch {}
    });
  }
  // Lote 6F-1: o que é da pessoa em cada jogo daqui: selo do check-in presencial, botão para fazer o check-in (quem só disse "Eu vou")
  // e "Seus acompanhantes" (Chegou, convidar para se cadastrar, +1).
  async function myGames(v, fan) {
    let d;
    try { d = await M.api('/api/me/toca/' + encodeURIComponent(v.slug), { headers: { 'X-Fan-Token': fan.token } }); } catch { return; }
    const hm = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    for (const g of d.games) {
      const el = main.querySelector(`[data-mine="${g.match_id}"]`), s = v.screenings.find((x) => x.id === g.match_id);
      if (!el || !s) continue;
      const open = ['agendado', 'ao_vivo'].includes(s.status);
      const started = s.status !== 'agendado' || Date.parse(s.start_utc) <= Date.now();
      const comps = g.companions;
      el.innerHTML = `${g.checkin_at ? `<p><span class="tag accent">${icon('check')} Check-in presencial feito · ${esc(hm(g.checkin_at))}</span></p>`
          : g.status === 'vou' ? `<p class="small"><span class="tag">Você disse Eu vou</span></p>${open ? `<p><a class="btn primary" href="/checkin">${icon('qr')} Fazer check-in presencial</a></p>
            <p class="small dim">${esc(M.fill(M.tx('checkin_hint')))}</p>` : ''}` : ''}
        ${comps.length ? `<h4>Seus acompanhantes</h4><ul class="plain stack comp-list">${comps.map((k) => `<li class="row" data-k="${k.id}">
            <span style="flex:1 1 10rem"><b>${esc(k.name)}</b>${k.nick ? ` <span class="dim">(${esc(k.nick)})</span>` : ''}${k.minor ? ' <span class="tag">menor</span>' : ''}</span>
            ${g.checkin_at ? `<button class="btn ${k.present ? 'blue' : 'ghost'} small-btn" type="button" data-arrived aria-pressed="${k.present}">${icon('check')} ${k.present ? 'Chegou' : 'Marcar: chegou'}</button>` : ''}
            <button class="btn ghost small-btn" type="button" data-inv>${icon('share')} Convidar para se cadastrar</button></li>`).join('')}</ul>` : ''}
        ${open && (!started || g.checkin_at) && g.status !== 'desisti' ? `<p><button class="btn ghost" type="button" data-edit>${icon('plus')} ${comps.length ? (started ? '+1 acompanhante' : 'Editar acompanhantes') : 'Vai levar acompanhantes?'}</button></p>` : ''}
        ${g.checkin_at && s.screening_id ? `<div class="card stack telao-box" data-telao="${s.screening_id}"></div>` : ''}
        <p class="err small" role="alert" hidden></p>`;
      const err = el.querySelector('.err');
      if (g.checkin_at && s.screening_id && Date.now() - Date.parse(g.checkin_at) < 8 * 3600e3) telaoTab(el.querySelector('[data-telao]'), s.screening_id, fan);
      el.querySelectorAll('[data-arrived]').forEach((b) => b.addEventListener('click', async () => {
        const id = b.closest('[data-k]').dataset.k, on = b.getAttribute('aria-pressed') !== 'true';
        try { await M.api('/api/me/acompanhantes/' + id, { method: 'PUT', body: { present: on }, headers: { 'X-Fan-Token': fan.token } }); myGames(v, fan); }
        catch (ex) { err.textContent = ex.message; err.hidden = false; }
      }));
      el.querySelectorAll('[data-inv]').forEach((b) => b.addEventListener('click', () => {
        M.inviteCompanion(d.invite_code, comps.find((k) => String(k.id) === b.closest('[data-k]').dataset.k), `${M.matchLabel(s)} (${M.fmtDate(s.start_utc)})`);
      }));
      el.querySelector('[data-edit]')?.addEventListener('click', () => {
        el.querySelector('[data-edit]').parentElement.outerHTML = `<form class="stack" novalidate>${M.companionsEditor(comps, { locked: started, open: true })}
          <button class="btn primary" type="submit">Salvar acompanhantes</button></form>`;
        const f = el.querySelector('form');
        M.bindCompanions(f);
        if (!comps.length || started) f.querySelector('[data-comp-add]').click();
        f.addEventListener('submit', async (e) => {
          e.preventDefault();
          const items = M.companionsFrom(f);
          if (M.companionsMissingName(items)) { err.textContent = 'Diga o nome de cada acompanhante.'; err.hidden = false; return; }
          try { await M.api('/api/me/acompanhantes', { method: 'PUT', body: { venue: v.slug, match_id: s.id, items }, headers: { 'X-Fan-Token': fan.token } }); myGames(v, fan); }
          catch (ex) { err.textContent = ex.message; err.hidden = false; }
        });
      });
    }
  }
  // Lote 6F-2: aba "Telão" do jogo (só quem fez check-in presencial nesta watch party): reações, recado para a faixa do telão,
  // "Hora do sorteio! Olhe o telão" e "Você ganhou". Atualiza a cada 5 s enquanto a página está aberta.
  const telaoTimers = {};
  async function telaoTab(box, sid, fan) {
    clearTimeout(telaoTimers[sid]);
    const h = { 'X-Fan-Token': fan.token };
    const tt = (k) => telaoCfg.textos?.[k] || '';
    let st;
    try { st = await M.api(`/api/telao/${sid}/eu`, { headers: h }); } catch { return; }
    if (!box.isConnected || !st.checked_in) return;
    const hour = st.raffle_hour ? `<p class="card" style="background:var(--accent);color:var(--accent-ink)" role="status"><b class="display" style="font-size:1.6rem">${esc(tt('hora_celular'))}</b><br>${esc(st.raffle_hour.prize)}</p>` : '';
    const won = st.won ? `<p class="card" role="status" style="border-left:4px solid var(--accent)"><b class="display" style="font-size:1.6rem">${esc(tt('ganhou_celular').replace('{premio}', st.won.prize))}</b><br>
      <a class="btn primary" href="/eu#premios">${icon('trophy')} Ver como receber</a></p>` : '';
    if (box.dataset.ready === '1') {
      box.querySelector('[data-live]').innerHTML = hour + won;
      box.querySelector('[data-reacts]').hidden = !st.reactions_on;
    } else {
      box.dataset.ready = '1';
      box.innerHTML = `<h4>Telão</h4><div data-live>${hour}${won}</div>
        <div class="row" data-reacts ${st.reactions_on ? '' : 'hidden'}>${st.emojis.map((e) => `<button class="btn ghost" type="button" data-emoji="${esc(e)}" aria-label="Reagir ${esc(e)}" style="font-size:1.4rem">${esc(e)}</button>`).join('')}</div>
        <form class="stack" data-recado novalidate><label>Recado para o telão<textarea name="text" maxlength="${st.recado_max}" rows="2" placeholder="Até ${st.recado_max} caracteres"></textarea></label>
          <button class="btn ghost" type="submit">${icon('send')} Enviar recado</button></form>
        <p class="small dim" data-ok aria-live="polite"></p>`;
      const ok = box.querySelector('[data-ok]');
      box.querySelectorAll('[data-emoji]').forEach((b) => b.addEventListener('click', async () => {
        try { await M.api(`/api/telao/${sid}/reacao`, { method: 'POST', body: { emoji: b.dataset.emoji }, headers: h }); ok.textContent = 'Reação enviada ao telão.'; }
        catch (e) { ok.textContent = e.message; }
      }));
      box.querySelector('[data-recado]').addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = e.target;
        try {
          const r = await M.api(`/api/telao/${sid}/recado`, { method: 'POST', body: { text: f.text.value }, headers: h });
          f.reset(); ok.textContent = r.status === 'aprovado' ? 'Recado no telão.' : 'Recado enviado: aparece no telão quando for aprovado.';
        } catch (ex) { ok.textContent = ex.message; }
      });
    }
    telaoTimers[sid] = setTimeout(() => { if (box.isConnected) telaoTab(box, sid, fan); }, document.hidden ? 15000 : 5000);
  }
  // Check-ins válidos do torcedor aqui: enviar foto e avaliar o local.
  function mine(v, list) {
    if (!list.length) return;
    $('#mine').innerHTML = `<section class="card stack"><h2>Você esteve aqui</h2>${list.map((x, i) => `<div class="row">
      <span style="flex:1 1 12rem">${esc(M.matchLabel(x.match))}</span>
      <button class="btn ghost" type="button" data-photo="${i}">Enviar foto</button>
      ${x.open ? (x.editable ? `<button class="btn ghost" type="button" data-review="${i}">${x.review ? 'Editar avaliação' : 'Avalie o local'}</button>` : '<span class="small dim">avaliação enviada</span>')
        : `<span class="small dim">avaliação abre ${esc(M.fmtDate(x.opens_at))}</span>`}</div>`).join('')}</section>`;
    $('#mine').querySelectorAll('[data-photo]').forEach((b) => b.addEventListener('click', () => M.openPhoto({ slug: v.slug, item: list[b.dataset.photo] })));
    $('#mine').querySelectorAll('[data-review]').forEach((b) => b.addEventListener('click', () => M.openReview({ item: list[b.dataset.review], onDone: () => setTimeout(render, 1500) })));
  }
  // Galeria: aprovadas, mais recentes primeiro, 12 por vez, sem nome de quem enviou.
  async function gallery(v, offset) {
    let g;
    try { g = await M.api(`/api/venues/${encodeURIComponent(v.slug)}/photos?offset=${offset}`); } catch { $('#gallery').innerHTML = ''; return; }
    const box = $('#gallery');
    if (!offset) box.innerHTML = g.total ? '<div class="gallery"></div><p class="more"></p>' : '<p class="dim">Nenhuma foto ainda.</p>';
    if (!g.total) return;
    box.querySelector('.gallery').insertAdjacentHTML('beforeend', g.photos.map((p) => `<figure><img src="${esc(p.url)}" alt="Foto da torcida em ${esc(M.matchLabel(p.match))}" loading="lazy">
      <figcaption class="small dim"><span>${esc(new Date(p.created_at).toLocaleDateString('pt-BR'))}</span><button class="btn ghost" type="button" data-rep="${p.id}">${icon('flag')} Denunciar foto</button></figcaption></figure>`).join(''));
    box.querySelector('.more').innerHTML = g.next != null ? '<button class="btn ghost" type="button">Ver mais fotos</button>' : '';
    box.querySelector('.more button')?.addEventListener('click', () => gallery(v, g.next));
    box.querySelectorAll('[data-rep]:not([data-bound])').forEach((b) => { b.dataset.bound = '1'; b.addEventListener('click', async () => {
      if (!confirm('Denunciar esta foto para a organização revisar?')) return;
      try { await M.api(`/api/photos/${b.dataset.rep}/report`, { method: 'POST', body: {} }); b.textContent = 'Denúncia enviada'; }
      catch (e) { b.textContent = e.message; }
      b.disabled = true;
    }); });
  }
  // Ranking por Toca: quem mais pontuou neste local, por jogo, campeonato e geral (top 20, primeiro nome).
  function venueRanking(v) {
    const games = v.screenings.filter((s) => Date.parse(s.start_utc) <= Date.now());
    const champs = [...new Set(v.screenings.map((s) => s.championship))];
    const st = { period: v.level.season ? 'season' : 'all', match: (games[games.length - 1] || v.screenings[0] || {}).id, championship: champs[0] };
    const PERIODS = [...(v.level.season ? [['season', 'Temporada']] : []), ['match', 'Jogo'], ['championship', 'Campeonato'], ['all', 'Geral']];
    const controls = () => {
      $('#vr-controls').innerHTML = `<div class="seg" role="group" aria-label="Período">${PERIODS.map(([k, l]) =>
        `<button class="btn ghost" type="button" data-p="${k}" aria-pressed="${k === st.period}">${l}</button>`).join('')}</div>
        ${st.period === 'match' && v.screenings.length ? `<label>Jogo<select id="vr-m">${v.screenings.map((s) => `<option value="${s.id}" ${s.id === st.match ? 'selected' : ''}>${esc(M.matchLabel(s))}</option>`).join('')}</select></label>` : ''}
        ${st.period === 'championship' && champs.length ? `<label>Campeonato<select id="vr-c">${champs.map((c) => `<option ${c === st.championship ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>` : ''}`;
      $('#vr-controls').querySelectorAll('button[data-p]').forEach((b) => b.addEventListener('click', () => { st.period = b.dataset.p; controls(); load(); }));
      $('#vr-m')?.addEventListener('change', (e) => { st.match = Number(e.target.value); load(); });
      $('#vr-c')?.addEventListener('change', (e) => { st.championship = e.target.value; load(); });
    };
    async function load() {
      const qs = new URLSearchParams({ period: st.period });
      if (st.period === 'match') { if (!st.match) { $('#vr').innerHTML = '<p class="dim">Sem jogos neste local.</p>'; return; } qs.set('match', st.match); }
      if (st.period === 'championship') { if (!st.championship) { $('#vr').innerHTML = '<p class="dim">Sem jogos neste local.</p>'; return; } qs.set('championship', st.championship); }
      let r;
      if (st.period === 'season') qs.set('frente', v.level.front);
      try { r = await M.api(`/api/venues/${encodeURIComponent(v.slug)}/ranking?${qs}`); } catch (e) { $('#vr').innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
      $('#vr').innerHTML = r.rows.length ? `<table class="rank"><thead><tr><th class="num">#</th><th></th><th class="num">Check-ins</th><th class="num">Pontos</th></tr></thead><tbody>
        ${r.rows.map((x) => `<tr><td class="num display pos" style="font-size:1.3rem">${x.rank}</td><td class="name">${esc(M.rankName(x))} ${x.founder ? M.founderTag() : ''}</td><td class="num extra" data-label="Check-ins">${x.checkins}</td><td class="num hero" data-label="${x.points === 1 ? 'ponto' : 'pontos'}"><b>${x.points}</b></td></tr>`).join('')}
        </tbody></table>` : '<p class="dim">Ainda sem pontos neste recorte.</p>';
    }
    controls(); load();
  }

  render();
})();
