// Lote 6A: página pública de uma {coletivo}. Só agregados e primeiro nome. UM botão primário: Entrar (folha com oficial / só participar).
(async function () {
  'use strict';
  const { $, esc, icon } = M;
  await M.config();
  const slug = location.pathname.split('/').pop();
  const main = $('#main');
  const low = (k) => M.t(k).toLowerCase();
  const ST = ['assiduo', 'efetivo', 'aspirante', 'participante'];

  async function render() {
    let c;
    try { c = await M.api(M.withFront('/api/torcidas/' + encodeURIComponent(slug)), { headers: M.writerHeaders() }); }
    catch { main.innerHTML = `<h1>${esc(M.t('coletivo'))} não encontrada</h1><p><a class="btn" href="/comunidades">${esc(M.fill('Ver as {coletivos}'))}</a></p>`; return; }
    document.title = `${c.name} · ${M.t('produto')}`;
    const me = c.me;
    const leaders = c.leaders.length ? `<p>${c.leaders.map((l) => `${esc(M.roleLabel(l.role))}: <b>${esc(l.name)}</b>`).join(' · ')}</p>` : '';
    const g = c.next_game, pg = c.page;
    // Ajuste 2: {organizada} tem página própria (lema, sobre, avisos, liderança, feitos, sedes, mural). A comum segue igual.
    const sedes = c.branches.length ? `<h2>${esc(M.t('bracos'))}</h2>
        <ul class="stack">${c.branches.map((b) => `<li class="card"><a href="/comunidade/${esc(b.slug)}"><b>${esc(b.name)}</b></a> ${M.tLevelTag(b.level)}<br>
          <span class="small dim">${esc(b.city || '')}${b.uf ? '/' + esc(b.uf) : ''} · ${M.seatText(b.seat)}</span></li>`).join('')}</ul>` : '';
    const next = `<h2>Próximo jogo na ${esc(M.t('toca_oficial'))}</h2>
      ${c.seat && c.seat_serves === false ? `<p class="dim">${esc(M.fill(M.tx('torcida_seat_off_fronts')))}</p>`
        : g ? `<article class="card"><h3>${esc(M.matchLabel(g))}</h3><p class="dim">${esc(M.fmtDate(g.start_utc))} · ${M.plural(g.confirmed, 'confirmado', 'confirmados')}</p>
          <p><a class="btn ghost" href="/toca/${esc(c.seat.slug)}">${icon('pin')} Ver a ${esc(M.t('toca_oficial'))}</a></p></article>`
        : `<p class="dim">${c.seat ? `A ${esc(M.t('toca_oficial'))} ainda não confirmou o próximo jogo.` : `Esta ${esc(low('coletivo'))} ainda está procurando ${esc(M.t('toca_oficial'))}.`}</p>`}`;
    main.innerHTML = `
      <div class="row small">${M.tLevelOf(c)}${M.organizadaTag(c)}${M.bracoTag(c)}${M.atuacaoTags(c.fronts)}${M.tagChips(c.tags)}${c.is_demo ? `<span class="tag">${esc(M.tx('demo_notice'))}</span>` : ''}</div>
      <h1 style="font-size:clamp(2rem,9vw,3.5rem)">${esc(c.name)}</h1>
      ${pg && pg.motto ? `<p class="display" style="font-size:1.25rem">${esc(pg.motto)}</p>` : ''}
      ${c.parent ? `<p>${esc(M.t('braco'))} da <a href="/comunidade/${esc(c.parent.slug)}">${esc(c.parent.name)}</a></p>${c.parent.tags.length ? `<div class="row small">${M.tagChips(c.parent.tags)}</div>` : ''}` : ''}
      <p>${esc(c.city || '')}${c.uf ? '/' + esc(c.uf) : ''} · ${M.seatText(c.seat)}</p>
      ${pg ? '' : leaders}
      ${c.organizada && !c.counts.total
        ? (c.branches.length ? `<p class="small dim">${c.counts.branches} nas ${esc(low('bracos'))}</p>` : '')
        : `<div class="stat-row">${ST.map((k) => `<div class="card"><div class="big">${c.counts[k]}</div>${esc(M.memberLabel(k))}</div>`).join('')}</div>
      <p class="small dim">${c.branches.length ? `${c.counts.total} na ${esc(low('coletivo'))} · ${c.counts.branches} nas ${esc(low('bracos'))}` : M.plural(c.counts.total, 'membro', 'membros')}${!c.organizada && c.level.next ? ` · ${M.falta(c.level.next.missing)} ${c.level.next.missing} para ${esc(c.level.next.nome)}` : ''}</p>`}
      ${me && me.member ? `<p class="card">Você está aqui como ${M.memberTag(me.status)}.</p>` : ''}
      <p class="primary-row">${me && me.member
        ? `<button class="btn ghost" id="leave" type="button">Sair</button>${me.status === 'participante' ? ` <button class="btn primary" id="join" type="button">${icon('check')} ${esc(M.fill('Tornar minha {coletivo} oficial'))}</button>` : ''}`
        : `<button class="btn primary" id="join" type="button">${icon('plus')} Entrar</button>`}</p>
      <div class="row">
        ${pg ? socialsHtml(pg.socials) : ''}
        ${c.group_link ? `<a class="btn blue" href="${esc(c.group_link)}" target="_blank" rel="noopener noreferrer">${icon('group')} Grupo de WhatsApp</a>` : ''}
        ${c.discord_url ? `<a class="btn ghost" href="${esc(c.discord_url)}" target="_blank" rel="noopener noreferrer nofollow">${icon('chat')} Discord</a>` : ''}
      </div>
      ${groupsHtml(c)}
      ${pg ? pageHtml(c, pg, leaders, sedes) : sedes}
      ${next}
      ${eventsHtml(c)}
      ${pg ? `<p class="small dim">${esc(M.tx('torcida_page_footer'))}</p>` : ''}
      <p><a class="btn ghost support-btn" href="/apoiar?torcida=${encodeURIComponent(c.slug)}" data-apoiar data-torcida="${esc(c.slug)}" data-name="${esc(c.name)}">${icon('heart')} ${esc(M.SUPPORT_TITLE)}</a></p>
      <p class="err" id="msg" role="alert" hidden></p>`;
    M.applyTerms(main);
    M.bindSupport(main);
    M.bindGroupReports(main);
    $('#join')?.addEventListener('click', () => openJoin(c, !!(me && me.member)));
    $('#leave')?.addEventListener('click', async () => {
      if (!confirm(`Sair de ${c.name}?`)) return;
      try { await M.api(`/api/torcidas/${encodeURIComponent(slug)}/entrar`, { method: 'DELETE', headers: M.writerHeaders() }); render(); }
      catch (ex) { const m = $('#msg'); m.textContent = ex.message; m.hidden = false; }
    });
  }

  // ---------- Lote 6C: todos os grupos de WhatsApp ligados e públicos (série = um bloco) e os próximos eventos da torcida ----------
  function groupsHtml(c) {
    if (!c.groups || !c.groups.length) return '';
    return `<section class="stack"><h2>Grupos de WhatsApp</h2>
      <p class="small dim">${c.group_people.toLocaleString('pt-BR')} ${c.group_people === 1 ? 'pessoa' : 'pessoas'} nos grupos · ${M.plural(c.counts.total, 'membro', 'membros')} da ${esc(low('coletivo'))}</p>
      <div class="mosaic">${c.groups.map(M.groupTile).join('')}</div></section>`;
  }
  function eventsHtml(c) {
    return `<section class="stack"><h2>Próximos eventos</h2>
      ${c.events && c.events.length ? c.events.map(M.eventCard).join('') : `<p class="dim">Nenhum evento marcado. Os eventos da ${esc(low('coletivo'))} aparecem aqui e em <a href="/eventos">Eventos</a>.</p>`}</section>`;
  }

  // ---------- Ajuste 2: seções da página própria da {organizada} (cada uma só com conteúdo) ----------
  const SOCIAL = [['instagram', 'Instagram'], ['x', 'X'], ['tiktok', 'TikTok'], ['youtube', 'YouTube'], ['twitch', 'Twitch'], ['facebook', 'Facebook']];
  const socialsHtml = (so) => SOCIAL.filter(([k]) => so && so[k]).map(([k, l]) =>
    `<a class="btn ghost" href="${esc(so[k])}" target="_blank" rel="noopener noreferrer nofollow">${icon('share')} ${esc(l)}</a>`).join('');
  const monthLabel = (ym) => `${ym.slice(5, 7)}/${ym.slice(0, 4)}`;
  function featAuto(f) {
    if (f.key === 'desde') return `${esc(M.tx('torcida_feat_since'))} ${esc(f.label)}`;
    if (f.key === 'jogos') return M.plural(f.n, 'jogo com presença', 'jogos com presença');
    if (f.key === 'publico') return `Maior público: ${f.n} no jogo ${esc(M.matchLabel(f.match))}`;
    if (f.key === 'sedes') return `${M.plural(f.n, low('braco'), low('bracos'))} em ${M.plural(f.cities, 'cidade', 'cidades')}`;
    return '';
  }
  function pageHtml(c, pg, leaders, sedes) {
    const feats = [...pg.feats_auto.map((f) => `<li>${featAuto(f)}</li>`), ...pg.feats.map((f) => `<li><b>${esc(f.title)}</b> <span class="small dim">${esc(monthLabel(f.month))}</span></li>`)];
    return `${pg.about ? `<h2>Sobre</h2><p>${M.textHtml(pg.about)}</p>` : ''}
      ${pg.posts.length ? `<h2>Avisos</h2><ul class="stack">${pg.posts.map((p) => `<li class="card"><p>${M.textHtml(p.body)}</p><p class="small dim">${esc(M.ago(p.created_at))}</p></li>`).join('')}</ul>` : ''}
      ${leaders ? `<h2>Liderança</h2>${leaders}` : ''}
      ${feats.length ? `<h2>Feitos</h2><ul class="card stack">${feats.join('')}</ul>` : ''}
      ${sedes}
      ${pg.mural.length && c.seat ? `<h2>Mural</h2><div class="row">${pg.mural.map((p) => `<img src="${esc(p.url)}" alt="" loading="lazy" style="width:calc(33% - .5rem);aspect-ratio:1;object-fit:cover">`).join('')}</div>
        <p><a class="btn ghost" href="/toca/${esc(c.seat.slug)}">Ver todas</a></p>` : ''}`;
  }

  // Folha "Entrar": oficial (uma só; troca uma vez) ou só participar. Sem cadastro, a entrada leve vai no mesmo envio.
  function openJoin(c, already) {
    let sheet = $('#join-sheet');
    if (!sheet) {
      sheet = document.createElement('section');
      sheet.id = 'join-sheet'; sheet.className = 'sheet closed';
      sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-labelledby', 'join-title');
      document.body.append(sheet);
    }
    const fan = M.fan.get(), me = c.me || {};
    const change = me.official_elsewhere;
    sheet.innerHTML = `
      <button class="btn close" type="button" aria-label="Fechar">${icon('close')}</button>
      <h2 id="join-title" class="sheet-title">Entrar em ${esc(c.name)}</h2>
      <p class="small dim">${esc(M.fill(M.tx('torcida_oficial_help')))}</p>
      ${change ? `<p class="small">Sua oficial hoje é <b>${esc(change.name)}</b>.${me.can_change ? ' Escolher esta como oficial conta como a sua troca.' : ' Você já usou a sua troca.'}</p>` : ''}
      <form class="stack" novalidate>
        ${fan ? `<p class="small">Entrando como <b>${esc(fan.first_name)}</b>.</p>` : M.lightFields()}
        <button class="btn primary" name="mode" value="oficial" type="submit">${icon('check')} ${esc(M.fill('Entrar como minha {coletivo} oficial'))}</button>
        ${already ? '' : '<button class="btn ghost" name="mode" value="participar" type="submit">Só participar</button>'}
        <p class="err" role="alert" hidden></p>
      </form>`;
    const form = sheet.querySelector('form'), err = sheet.querySelector('.err');
    sheet.querySelector('.close').addEventListener('click', () => sheet.classList.add('closed'));
    ['input', 'change'].forEach((ev) => form.addEventListener(ev, () => { err.hidden = true; }));
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.hidden = true;
      const fd = new FormData(form);
      const fail = (m) => { err.textContent = m; err.hidden = false; };
      const lc = M.lightCheck(fd); if (lc) return fail(lc);
      const oficial = e.submitter?.value !== 'participar';
      try {
        if (oficial && change && fan) await M.api('/api/me/torcida-oficial', { method: 'PUT', headers: M.writerHeaders(), body: { slug: c.slug } });
        else M.saveFanFrom(await M.api(`/api/torcidas/${encodeURIComponent(c.slug)}/entrar`, { method: 'POST', headers: M.writerHeaders(), body: M.writerBody(fd, { oficial }) }));
        sheet.classList.add('closed');
        render();
      } catch (ex) { if (ex.status === 401) M.fan.clear(); fail(ex.message); }
    });
    sheet.classList.remove('closed');
    (sheet.querySelector('input, button.btn.primary') || sheet).focus();
  }

  render();
})();
