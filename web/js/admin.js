(async function () {
  'use strict';
  const { $, esc, api } = M;
  await M.config();
  const view = $('#view'), msg = $('#msg');
  const say = (t, kind = 'ok') => { msg.textContent = t || ''; msg.className = kind; msg.hidden = !t; };
  const opts = (list, cur) => list.map((x) => `<option ${x === cur ? 'selected' : ''}>${x}</option>`).join('');
  const toLocalInput = (iso) => { const d = new Date(iso); return new Date(d - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16); };
  let tab = 'saude', venueFocus = null;

  async function guard(fn) {
    try { say(''); await fn(); } catch (e) { if (e.status === 401) return showLogin(); say(e.message, 'err'); }
  }

  // Lote 6C-2: parceiro declarado (local ou evento) com Aprovar / Recusar e a marca de conflito com patrocinador da FURIA.
  const declHtml = (d, attr) => (d ? `<div class="partner-decl small" style="margin-top:.5rem"><b>Parceiro declarado:</b> ${esc(d.name)} (${esc(d.category_name)})${d.offer ? ' · ' + esc(d.offer) : ''}
      ${d.site ? `<br><a href="${esc(d.site)}" target="_blank" rel="noopener noreferrer">${esc(d.site)}</a>` : ''}<br><span class="tag">${esc(d.status)}</span>
      ${d.conflict ? '<span class="tag live">Conferir conflito com patrocinador da FURIA</span>' : ''}
      ${d.status !== 'aprovado' ? `<button class="btn primary" type="button" ${attr}="aprovado">Aprovar</button>` : ''}
      ${d.status !== 'recusado' ? `<button class="btn danger" type="button" ${attr}="recusado">Recusar</button>` : ''}</div>` : '');
  function venueRow(v) {
    const hosts = v.hosts.map((h) => `${esc(h.name)} · ${esc(h.whatsapp)}${h.email ? ' · ' + esc(h.email) : ''}${h.contact_public
      ? ` <span class="tag accent">contato no site</span> <button class="btn ghost" type="button" data-contact-off="${h.id}">Desligar contato</button>` : ''}`).join('<br>');
    return `<tr data-id="${v.id}" data-slug="${esc(v.slug)}">
      <td><b>${esc(v.name)}</b>${v.is_demo ? ' <span class="tag">exemplo</span>' : ''}${v.founder ? ' ' + M.founderTag() : ''}<br><span class="dim small">${esc(M.typeLabel(v.type))} · ${esc(v.address)} · ${esc(v.city)}/${esc(v.uf)}<br>
        ${v.lat.toFixed(5)}, ${v.lng.toFixed(5)} · cap. ${v.capacity ?? '-'}${v.photo ? ` · <a href="${esc(v.photo)}" target="_blank">foto</a>` : ''}</span>
        ${v.notes ? `<br><span class="small">${esc(v.notes)}</span>` : ''}</td>
      <td class="small">${hosts}${v.partner_offer ? `<div class="partner" style="margin-top:.5rem;padding-left:.5rem"><b>Oferta:</b> ${esc(v.partner_offer)}${v.partner_offer_until ? ' · até ' + esc(v.partner_offer_until) : ''}
          ${v.partner_site ? `<br><a href="${esc(v.partner_site)}" target="_blank" rel="noopener noreferrer">${esc(v.partner_site)}</a>` : ''}<br><span class="tag">${esc(v.partner_status)}</span>
          ${v.partner_status !== 'aprovado' ? '<button class="btn primary" type="button" data-partner="aprovado">Aprovar oferta</button>' : ''}
          ${v.partner_status !== 'recusado' ? '<button class="btn danger" type="button" data-partner="recusado">Recusar oferta</button>' : ''}</div>` : ''}
        ${declHtml(v.partner_decl, 'data-pdecl')}</td>
      <td>${v.confirmed}</td>
      <td class="stack" style="min-width:14rem">
        <select data-f="status" aria-label="Status">${opts(['pendente', 'aprovado', 'recusado', 'pausado'], v.status)}</select>
        <select data-f="badge" aria-label="Selo">${opts(['nenhum', 'verificado', 'oficial'], v.badge)}</select>
        <input data-f="group_url" type="url" placeholder="Link do grupo de WhatsApp" value="${esc(v.group_url || '')}" aria-label="Link do grupo">
        ${M.frontChecks(String(v.fronts || 'esports').split(','))}
        ${v.status === 'aprovado' ? `<fieldset class="stack" data-games style="border:0;padding:0"><legend class="small"><b>Vai passar</b> (sem marcar, fica no mapa mas offline no jogo)</legend>
          ${(v.games || []).map((g) => `<label class="check small"><input type="checkbox" data-game="${g.id}" ${g.open ? 'checked' : ''}><span>${esc(g.stage || 'Jogo')} · x ${esc(g.opponent)} · ${esc(M.fmtDate(g.start_utc))}</span></label>`).join('') || '<span class="small dim">Sem jogos em aberto nesta frente.</span>'}
          <label class="check small"><input type="checkbox" data-always ${v.always_open ? 'checked' : ''}><span>Passa todos os jogos (confirma sozinho os próximos)</span></label></fieldset>` : ''}
        ${(v.lists || []).length ? `<details class="small"><summary>Listas de presença (${v.lists.length})</summary>
          ${v.lists.map((g) => `<button class="btn ghost" type="button" data-att="${g.id}">${esc(g.stage || 'Jogo')} · x ${esc(g.opponent)} · ${esc(M.fmtDate(g.start_utc))}</button>`).join('')}</details>` : ''}
        <fieldset class="stack" style="border:0;padding:0"><legend class="small"><b>Parceria</b> (fechada até ligar)</legend>
          <label class="check small"><input type="checkbox" data-partner-open ${v.partner_open ? 'checked' : ''}><span>Parceria aberta neste local</span></label>
          <input data-f="sponsor_name" maxlength="80" placeholder="Apresentada por (nome, opcional)" value="${esc(v.sponsor_name || '')}" aria-label="Patrocinador"></fieldset>
        <button class="btn primary" data-save type="button">Salvar</button>
        ${v.status === 'aprovado' ? `<button class="btn ghost" data-link type="button">${esc(M.fill(v.host_link_at ? 'Novo link do {lider}' : 'Gerar link do {lider}'))}</button>` : ''}
        ${v.status === 'aprovado' ? '<button class="btn ghost" data-sf type="button">Criar grupo (SendFlow)</button>' : ''}
        ${v.host_link_at ? `<button class="btn danger" data-revoke type="button">Revogar link</button><span class="small dim">link ativo desde ${esc(new Date(v.host_link_at).toLocaleString('pt-BR'))}</span>` : ''}
      </td></tr>`;
  }

  async function venuesTable(status) {
    const list = await api('/api/admin/venues' + (status ? '?status=' + status : ''));
    view.innerHTML = `
      ${status ? '' : '<div class="row" style="margin-bottom:1rem"><button class="btn danger" id="del-demo" type="button">Apagar todos os exemplos</button></div>'}
      ${list.length ? `<table><thead><tr><th>Local</th><th>${esc(M.t('lideres'))}</th><th>Conf.</th><th>Ações</th></tr></thead><tbody>${list.map(venueRow).join('')}</tbody></table>`
        : '<p class="dim">Nada por aqui.</p>'}`;
    // Lote 6B-1: "Abrir o local no admin" (vindo da aba Apoios) rola até a linha do local.
    if (venueFocus) { const tr = view.querySelector(`tr[data-slug="${CSS.escape(venueFocus)}"]`); venueFocus = null; if (tr) { tr.scrollIntoView({ block: 'center' }); tr.querySelector('input,select')?.focus({ preventScroll: true }); } }
    view.querySelectorAll('[data-save]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const tr = b.closest('tr'), body = {};
      tr.querySelectorAll('[data-f]').forEach((el) => { body[el.dataset.f] = el.value; });
      body.fronts = M.frontsFrom(tr);
      const always = tr.querySelector('[data-always]');
      if (always) body.always_open = always.checked;
      body.partner_open = tr.querySelector('[data-partner-open]').checked;
      await api('/api/admin/venues/' + tr.dataset.id, { method: 'PATCH', body });
      // Confirmação jogo a jogo: só envia o que mudou. Com "passa todos" ligado, o servidor já confirmou os em aberto.
      if (!(always && always.checked)) for (const c of tr.querySelectorAll('[data-game]')) {
        if (c.checked !== c.defaultChecked) await api(`/api/admin/venues/${tr.dataset.id}/games/${c.dataset.game}`, { method: 'PUT', body: { open: c.checked } });
      }
      render();
    })));
    view.querySelectorAll('[data-att]').forEach((b) => b.addEventListener('click', () => guard(() =>
      M.openAttendance({ path: `/api/admin/venues/${b.closest('tr').dataset.id}/games/${b.dataset.att}/presenca`, fileName: `presenca-${b.closest('tr').dataset.slug}-${b.dataset.att}` }))));
    view.querySelectorAll('[data-partner]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      await api('/api/admin/venues/' + b.closest('tr').dataset.id + '/partner', { method: 'PATCH', body: { status: b.dataset.partner } });
      say('Oferta atualizada.'); await venuesTable(status); refreshCounts();
    })));
    view.querySelectorAll('[data-pdecl]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      await api('/api/admin/venues/' + b.closest('tr').dataset.id + '/partner-decl', { method: 'PATCH', body: { status: b.dataset.pdecl } });
      say(b.dataset.pdecl === 'aprovado' ? 'Parceiro aprovado: parceria aberta e "Apresentada por" no local.' : 'Parceiro recusado.'); await venuesTable(status); refreshCounts();
    })));
    view.querySelectorAll('[data-contact-off]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      if (!confirm(M.fill('Desligar o botão "Falar com o {lider}" deste local?'))) return;
      await api('/api/admin/hosts/' + b.dataset.contactOff, { method: 'PATCH', body: { contact_public: false } });
      await venuesTable(status);
    })));
    view.querySelectorAll('[data-link]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      if (b.textContent.startsWith('Novo') && !confirm('Gerar um link novo revoga o anterior. Continuar?')) return;
      const r = await api('/api/admin/venues/' + b.closest('tr').dataset.id + '/host-link', { method: 'POST', body: {} });
      const box = document.createElement('div');
      box.className = 'card stack';
      box.innerHTML = `<b>Link gerado — copie agora, ele não será mostrado de novo:</b><input readonly value="${esc(r.url)}"><button class="btn primary" type="button">Copiar</button>`;
      b.closest('td').append(box);
      box.querySelector('button').addEventListener('click', () => navigator.clipboard?.writeText(r.url));
      box.querySelector('input').select();
    })));
    view.querySelectorAll('[data-revoke]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      if (!confirm('Revogar o link atual? Quem estiver usando perde o acesso.')) return;
      await api('/api/admin/venues/' + b.closest('tr').dataset.id + '/host-link', { method: 'DELETE', body: {} });
      await venuesTable(status);
    })));
    view.querySelectorAll('[data-sf]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const sf = await api('/api/admin/sendflow');
      const sim = sf.mode !== 'live';
      if (!confirm(sim ? 'SendFlow em modo de simulação: nenhum grupo de WhatsApp será criado de verdade. O registro entra pausado, só para teste. Continuar?'
        : 'Colocar a criação do grupo deste local na fila do SendFlow?')) return;
      const j = await api('/api/admin/venues/' + b.closest('tr').dataset.id + '/sendflow', { method: 'POST', body: {} });
      say(`Ação #${j.id} na fila. Acompanhe na aba Grupos.`);
    })));
    $('#del-demo')?.addEventListener('click', () => guard(async () => {
      if (!confirm('Apagar todos os locais de exemplo e suas confirmações?')) return;
      const r = await api('/api/admin/demo', { method: 'DELETE', body: {} });
      say(`${r.removed} locais e ${r.groups_removed} grupos de exemplo removidos.`); await venuesTable(status);
    }));
  }

  function matchForm(m = {}) {
    return `<form class="card stack" data-id="${m.id || ''}">
      <div class="row">
        <label>Modalidade<select name="modality_id">${opts(['cs2', 'futebol'], m.modality_id || 'cs2')}</select></label>
        <label style="flex:1">Campeonato<input name="championship" value="${esc(m.championship || '')}" required></label>
        <label>Fase<input name="stage" value="${esc(m.stage || '')}"></label>
      </div>
      <div class="row">
        <label>Adversário<input name="opponent" value="${esc(m.opponent || 'a definir')}"></label>
        <label>Formato<input name="best_of" value="${esc(m.best_of || '')}" style="width:6rem"></label>
        <label>Início (seu fuso)<input name="start" type="datetime-local" value="${m.start_utc ? toLocalInput(m.start_utc) : ''}" required></label>
        <label>Status<select name="status">${opts(['agendado', 'ao_vivo', 'encerrado', 'cancelado'], m.status || 'agendado')}</select></label>
        <label>Resultado<input name="result" value="${esc(m.result || '')}" style="width:7rem"></label>
      </div>
      <label class="check"><input type="checkbox" name="tentative" ${m.tentative ? 'checked' : ''}><span>Provisório (só acontece se a FURIA avançar)</span></label>
      <div class="row"><button class="btn primary" type="submit">${m.id ? 'Salvar' : 'Criar jogo'}</button>
        ${m.id ? '<button class="btn danger" type="button" data-del>Excluir</button>' : ''}</div>
    </form>`;
  }

  async function matchesView() {
    const list = await api('/api/admin/matches');
    view.innerHTML = `<div class="stack">${list.map((m) => matchForm(m) + matchExtra(m)).join('')}<h2>Novo jogo</h2>${matchForm()}</div>`;
    view.querySelectorAll('details[data-extra]').forEach((d) => d.addEventListener('toggle', () => d.open && guard(() => loadExtra(d, list.find((m) => String(m.id) === d.dataset.extra)))));
    view.querySelectorAll('form[data-id]').forEach((form) => {
      form.addEventListener('submit', (e) => guard(async () => {
        e.preventDefault();
        const fd = new FormData(form), id = form.dataset.id;
        const body = Object.fromEntries(['modality_id', 'championship', 'stage', 'opponent', 'best_of', 'status', 'result'].map((k) => [k, fd.get(k)]));
        body.start_utc = new Date(fd.get('start')).toISOString();
        body.tentative = !!fd.get('tentative');
        await api('/api/admin/matches' + (id ? '/' + id : ''), { method: id ? 'PATCH' : 'POST', body });
        say('Jogo salvo.'); await matchesView();
      }));
      form.querySelector('[data-del]')?.addEventListener('click', () => guard(async () => {
        if (!confirm('Excluir este jogo e as confirmações dele?')) return;
        await api('/api/admin/matches/' + form.dataset.id, { method: 'DELETE', body: {} });
        await matchesView();
      }));
    });
  }

  // ----- Lote 4B: placar final (palpites) e missões por jogo -----
  const MISSION_LABEL = { rsvp: 'Eu vou', checkin: 'Check-in presencial', invite: 'Trazer amigos com check-in', predict: 'Dar palpite', predict_hit: 'Acertar o placar exato' };
  const matchExtra = (m) => `<details class="card" data-extra="${m.id}"><summary>Placar final e missões · ${esc(M.matchLabel(m))}</summary><div class="stack" data-box></div></details>`;
  const missionRow = (x, i) => `<div class="row" data-mi="${x.id || ''}" data-i="${i}">
      <label>Tipo<select name="type">${Object.entries(MISSION_LABEL).map(([k, l]) => `<option value="${k}" ${k === x.type ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      <label>Meta<input type="number" name="goal" min="1" value="${x.goal}" style="width:5rem"></label>
      <label>Pontos<input type="number" name="points" min="0" value="${x.points}" style="width:5rem"></label>
      ${x.id ? `<label class="check"><input type="checkbox" name="active" ${x.active ? 'checked' : ''}><span>Ativa</span></label><button class="btn ghost" type="button" data-msave>Salvar</button>` : ''}
    </div>`;
  async function loadExtra(d, m) {
    const box = d.querySelector('[data-box]');
    const r = await api('/api/admin/missions?match=' + m.id);
    box.innerHTML = `
      <form class="row" data-result><label>FURIA<input type="number" name="f" min="0" value="${m.score_furia ?? ''}" style="width:5rem"></label>
        <label>${esc(m.opponent)}<input type="number" name="o" min="0" value="${m.score_opp ?? ''}" style="width:5rem"></label>
        <button class="btn primary" type="submit">Salvar placar e pontuar palpites</button></form>
      <p class="small dim">Salvar o placar encerra o jogo. Corrigir depois anula os pontos de palpite antigos e lança os novos.</p>
      <h3>Missões</h3>
      ${r.missions.length ? r.missions.map(missionRow).join('') : '<p class="dim">Nenhuma missão.</p>'}
      <div data-new class="stack"></div>
      <div class="row"><button class="btn ghost" type="button" data-defaults>Missões padrão</button><button class="btn ghost" type="button" data-add>Nova missão</button>
        <button class="btn primary" type="button" data-create hidden>Criar missões</button></div>`;
    const nw = box.querySelector('[data-new]'), create = box.querySelector('[data-create]');
    const add = (list) => { nw.insertAdjacentHTML('beforeend', list.map(missionRow).join('')); create.hidden = false; };
    box.querySelector('[data-defaults]').addEventListener('click', () => add(r.defaults));
    box.querySelector('[data-add]').addEventListener('click', () => add([{ type: 'rsvp', goal: 1, points: 1 }]));
    const read = (row) => ({ type: row.querySelector('[name=type]').value, goal: Number(row.querySelector('[name=goal]').value), points: Number(row.querySelector('[name=points]').value) });
    create.addEventListener('click', () => guard(async () => {
      await api('/api/admin/missions', { method: 'POST', body: { match_id: m.id, missions: [...nw.querySelectorAll('[data-i]')].map(read) } });
      say('Missões criadas.'); await loadExtra(d, m);
    }));
    box.querySelectorAll('[data-msave]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const row = b.closest('[data-mi]');
      await api('/api/admin/missions/' + row.dataset.mi, { method: 'PATCH', body: { ...read(row), active: row.querySelector('[name=active]').checked } });
      say('Missão salva.');
    })));
    box.querySelector('[data-result]').addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      if (!confirm('Salvar o placar final e pontuar os palpites?')) return;
      const x = await api(`/api/admin/matches/${m.id}/result`, { method: 'PUT', body: { score_furia: Number(e.target.f.value), score_opp: Number(e.target.o.value) } });
      say(`Placar salvo. Acertaram o vencedor: ${x.winners}. Cravaram o placar: ${x.exact}${x.voided ? `; ${x.voided} lançamentos antigos anulados` : ''}.`);
    }));
  }

  // ----- Temporadas -----
  async function seasonsView() {
    const list = await api('/api/admin/seasons');
    const CAT = { venue: M.t('unidades'), city_total: 'Cidades', city_prop: 'Cidades / 100 mil', state: 'Estados', inviter: 'Amigos trazidos' };
    const form = (s = {}) => `<form class="card stack" data-sid="${s.id || ''}"><div class="row">
      <label style="flex:1">Nome<input name="name" value="${esc(s.name || '')}" required ${s.status === 'encerrada' ? 'disabled' : ''}></label>
      <label>Frente<select name="front" ${s.status === 'encerrada' ? 'disabled' : ''}>${opts(['esports', 'futebol'], s.front || 'esports')}</select></label>
      <label>Início<input type="date" name="start_date" value="${esc(s.start_date || '')}" required ${s.status === 'encerrada' ? 'disabled' : ''}></label>
      <label>Fim<input type="date" name="end_date" value="${esc(s.end_date || '')}" required ${s.status === 'encerrada' ? 'disabled' : ''}></label></div>
      ${s.id ? `<p><span class="tag ${s.status === 'aberta' ? 'accent' : ''}">${esc(s.status)}</span></p>` : ''}
      ${s.status === 'encerrada' ? `<div class="podium">${Object.entries(s.podium).map(([k, rows]) => `<div><b>${esc(CAT[k])}</b><ol>${rows.map((r) => `<li>${esc(r.label || M.rankName(r) || r.uf)}</li>`).join('')}</ol></div>`).join('')}</div>`
        : `<div class="row"><button class="btn primary" type="submit">${s.id ? 'Salvar' : 'Criar temporada'}</button>${s.id ? '<button class="btn danger" type="button" data-close>Encerrar e gravar pódio</button>' : ''}</div>`}
    </form>`;
    view.innerHTML = `<div class="stack"><p class="small dim">Uma temporada aberta por frente. Encerrar grava o pódio e não pode ser desfeito; para continuar, crie outra.</p>
      ${list.map(form).join('')}<h2>Nova temporada</h2>${form()}</div>`;
    view.querySelectorAll('form[data-sid]').forEach((f) => {
      f.addEventListener('submit', (e) => guard(async () => {
        e.preventDefault();
        const body = Object.fromEntries(['name', 'front', 'start_date', 'end_date'].map((k) => [k, f[k].value]));
        await api('/api/admin/seasons' + (f.dataset.sid ? '/' + f.dataset.sid : ''), { method: f.dataset.sid ? 'PATCH' : 'POST', body });
        say('Temporada salva.'); await seasonsView();
      }));
      f.querySelector('[data-close]')?.addEventListener('click', () => guard(async () => {
        if (!confirm('Encerrar a temporada e gravar o pódio? Não dá para reabrir.')) return;
        await api(`/api/admin/seasons/${f.dataset.sid}/close`, { method: 'POST', body: {} });
        say('Temporada encerrada.'); await seasonsView();
      }));
    });
  }

  // ----- Sorteios -----
  async function rafflesView() {
    const [list, matches, venues] = await Promise.all([api('/api/admin/raffles'), api('/api/admin/matches'), api('/api/admin/venues?status=aprovado')]);
    view.innerHTML = `<div class="stack">
      <form id="rf" class="card stack"><h2>Novo sorteio</h2>
        <label>Jogo<select name="match_id">${matches.map((m) => `<option value="${m.id}">${esc(M.matchLabel(m))} · ${esc(M.fmtDate(m.start_utc))}</option>`).join('')}</select></label>
        <label>Local (opcional)<select name="venue_id"><option value="">Todos</option>${venues.map((v) => `<option value="${v.id}">${esc(v.name)} · ${esc(v.city)}/${esc(v.uf)}</option>`).join('')}</select></label>
        <label>Ganhadores<input type="number" name="count" min="1" max="100" value="1" style="width:6rem"></label>
        <label class="check"><input type="checkbox" name="exclude_previous"><span>Excluir quem já ganhou sorteio nesta temporada</span></label>
        <p class="small dim">Participa quem tem check-in válido no jogo (uma vez por pessoa). O resultado não pode ser refeito.</p>
        <button class="btn primary" type="submit">Sortear</button></form>
      ${list.map((r) => `<article class="card stack" data-rid="${r.id}">
        <b>Sorteio #${r.id} · ${esc(r.stage != null ? M.matchLabel(r) : '')}${r.venue ? ' · ' + esc(r.venue) : ''}</b>
        <span class="small dim">${esc(new Date(r.created_at).toLocaleString('pt-BR'))} · ${r.participants} participantes${r.exclude_previous ? ' · sem ganhadores anteriores' : ''}</span>
        <table><thead><tr><th>#</th><th>Nome</th><th>WhatsApp</th><th>Cidade</th><th>Check-in em</th></tr></thead><tbody>
          ${r.winners.map((w) => `<tr><td>${w.place}</td><td>${esc(w.name)}</td><td>${esc(w.whatsapp)}</td><td>${esc(w.city)}/${esc(w.uf)}</td><td class="small">${esc(w.checkin_venue || '')}</td></tr>`).join('')}</tbody></table>
        <div class="row"><a class="btn ghost" href="/api/admin/raffles/${r.id}.csv">CSV</a>
          <button class="btn ${r.published ? 'danger' : 'primary'}" type="button" data-pub="${r.published ? '0' : '1'}">${r.published ? 'Despublicar' : 'Publicar resultado'}</button>
          ${r.published ? `<a href="/sorteio/${r.id}" target="_blank">/sorteio/${r.id}</a>` : ''}</div></article>`).join('')}</div>`;
    $('#rf').addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      const f = e.target;
      if (!confirm('Sortear agora? O resultado fica gravado e não pode ser refeito.')) return;
      await api('/api/admin/raffles', { method: 'POST', body: { match_id: Number(f.match_id.value), venue_id: f.venue_id.value ? Number(f.venue_id.value) : null, count: Number(f.count.value), exclude_previous: f.exclude_previous.checked } });
      say('Sorteio feito.'); await rafflesView();
    }));
    view.querySelectorAll('[data-pub]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      await api('/api/admin/raffles/' + b.closest('[data-rid]').dataset.rid, { method: 'PATCH', body: { published: b.dataset.pub === '1' } });
      await rafflesView();
    })));
  }

  // ----- Conversão para FURIA Cash (só planilha; o crédito é feito à mão pela operação) -----
  async function cashView() {
    const [rounds, seasons] = await Promise.all([api('/api/admin/cash'), api('/api/admin/seasons')]);
    view.innerHTML = `<div class="stack">
      <form id="cf" class="card stack"><h2>Nova rodada</h2>
        <p class="small dim">Não há integração com o FURIA Cash: aqui só se gera a planilha. Converter não tira pontos do ranking.</p>
        <div class="row"><label>Frente<select name="front">${opts(['esports', 'futebol'], M.frente)}</select></label>
          <label>Temporada (opcional)<select name="season_id"><option value="">Por datas</option>${seasons.map((s) => `<option value="${s.id}">${esc(s.name)} (${esc(s.front)})</option>`).join('')}</select></label>
          <label>De<input type="date" name="start_date"></label><label>Até<input type="date" name="end_date"></label></div>
        <div class="row"><label>Pontos por 1 FURIA Cash<input type="number" name="rate" min="1" value="10" style="width:7rem"></label>
          <label>Mínimo de pontos<input type="number" name="min_points" min="0" value="0" style="width:7rem"></label>
          <label>Teto por torcedor (pontos, 0 = sem)<input type="number" name="cap" min="0" value="0" style="width:7rem"></label></div>
        <div class="row"><button class="btn ghost" type="submit">Prévia</button><button class="btn primary" type="button" id="approve" hidden>Aprovar rodada</button></div>
        <div id="preview"></div></form>
      <h2>Rodadas</h2>
      ${rounds.length ? `<table><thead><tr><th>#</th><th>Data</th><th>Frente</th><th>Intervalo</th><th>Taxa</th><th>Torcedores</th><th>Pontos</th><th>Valor</th><th>Status</th><th></th></tr></thead><tbody>
        ${rounds.map((r) => `<tr data-cid="${r.id}"><td>${r.id}</td><td class="small">${esc(new Date(r.created_at).toLocaleString('pt-BR'))}</td><td>${esc(r.front)}</td><td class="small">${esc(r.start_date)} a ${esc(r.end_date)}</td>
          <td>${r.rate}</td><td>${r.fans}</td><td>${r.total_points}</td><td>${r.total_value}</td><td>${esc(r.status)}</td>
          <td><a class="btn ghost" href="/api/admin/cash/${r.id}.csv">CSV</a>${r.status === 'aprovada' ? ' <button class="btn ghost" type="button" data-launch>Marcar como lançada</button>' : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="dim">Nenhuma rodada.</p>'}</div>`;
    const f = $('#cf');
    const params = () => ({ front: f.front.value, season_id: f.season_id.value ? Number(f.season_id.value) : null, start_date: f.start_date.value, end_date: f.end_date.value,
      rate: Number(f.rate.value), min_points: Number(f.min_points.value), cap: Number(f.cap.value) });
    f.addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      const r = await api('/api/admin/cash/preview', { method: 'POST', body: params() });
      $('#preview').innerHTML = r.rows.length ? `<p><b>${r.rows.length}</b> torcedores · <b>${r.total_points}</b> pontos · <b>${r.total_value}</b> FURIA Cash</p>
        <table><thead><tr><th>Torcedor</th><th>Pontos elegíveis</th><th>Valor</th></tr></thead><tbody>${r.rows.map((x) => `<tr><td>${esc(x.name)}</td><td>${x.points}</td><td>${x.value}</td></tr>`).join('')}</tbody></table>`
        : '<p class="dim">Ninguém elegível com esses parâmetros.</p>';
      $('#approve').hidden = !r.rows.length;
    }));
    $('#approve').addEventListener('click', () => guard(async () => {
      if (!confirm('Aprovar a rodada? Os lançamentos ficam marcados como usados e a rodada não pode mais ser editada.')) return;
      await api('/api/admin/cash', { method: 'POST', body: { ...params(), confirm: true } });
      say('Rodada aprovada. Baixe o CSV.'); await cashView();
    }));
    view.querySelectorAll('[data-launch]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      if (!confirm('Confirmar que a operação já creditou esta rodada?')) return;
      await api('/api/admin/cash/' + b.closest('tr').dataset.cid, { method: 'PATCH', body: { status: 'lancada' } });
      await cashView();
    })));
  }

  // ----- Cards do jogo (gancho, sem integração) -----
  async function cardsView() {
    const list = await api('/api/admin/cards');
    view.innerHTML = `<div class="stack"><p class="small dim">Uma linha por check-in válido. Não há envio automático: exporte as pendentes e marque como entregues.</p>
      <p><a class="btn ghost" href="/api/admin/cards.csv">CSV de todas as pendentes</a></p>
      ${list.length ? `<table><thead><tr><th>Jogo</th><th>Pendentes</th><th>Entregues</th><th></th></tr></thead><tbody>${list.map((c) => `<tr data-mid="${c.match_id}">
        <td>${esc(M.matchLabel(c))}</td><td>${c.pendentes}</td><td>${c.entregues}</td>
        <td><a class="btn ghost" href="/api/admin/cards.csv?match=${c.match_id}">CSV</a>${c.pendentes ? ' <button class="btn primary" type="button" data-deliver>Marcar entregues</button>' : ''}</td></tr>`).join('')}</tbody></table>`
        : '<p class="dim">Nenhum card ainda.</p>'}</div>`;
    view.querySelectorAll('[data-deliver]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      if (!confirm('Marcar todos os cards pendentes deste jogo como entregues?')) return;
      const r = await api('/api/admin/cards/deliver', { method: 'POST', body: { match_id: Number(b.closest('tr').dataset.mid) } });
      say(`${r.delivered} cards marcados.`); await cardsView();
    })));
  }

  async function numbersView() {
    const n = await api('/api/admin/numbers');
    const TH = { status: 'Status', n: 'Total', stage: 'Fase', opponent: 'Adversário', vou: 'Eu vou', talvez: 'Talvez', desisti: 'Não vou mais', city: 'Cidade', uf: 'UF', name: 'Local', front: 'Frente', votes: 'Votos' };
    const tbl = (rows, cols) => `<table><thead><tr>${cols.map((c) => `<th>${TH[c] || c}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td>${esc(r[c] ?? 0)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    view.innerHTML = `<div class="stack">
      <div class="row"><div class="card"><div class="big">${n.fans}</div>torcedores</div><div class="card"><div class="big">${n.fans_whatsapp_optin}</div>aceitam WhatsApp</div><div class="card"><div class="big">${n.stats.total}</div>confirmados (todos os jogos)</div></div>
      <h2>Locais por status</h2>${tbl(n.venues_by_status, ['status', 'n'])}
      <h2>Por jogo</h2>${tbl(n.rsvps_by_match, ['stage', 'opponent', 'vou', 'talvez', 'desisti'])}
      <h2>Por cidade</h2>${tbl(n.stats.by_city, ['city', 'uf', 'n'])}
      <h2>Por UF</h2>${tbl(n.stats.by_uf, ['uf', 'n'])}
      <h2>Por local</h2>${tbl(n.stats.by_venue, ['name', 'city', 'uf', 'n'])}
      <h2>Avaliações dos locais</h2>${reviewsHtml(await api('/api/admin/reviews'))}
      <h2>${esc(M.fill('Onde recrutar {lider}'))}</h2>
      <p class="small dim">Cidades com mais votos em "${esc(M.tx('vote_title'))}" e sem local aprovado na frente.</p>
      ${n.recruit.length ? tbl(n.recruit, ['front', 'city', 'uf', 'votes']) : '<p class="dim">Nenhum voto ainda.</p>'}
      <p><a class="btn ghost" href="/api/admin/export/recruit.csv">Exportar CSV</a></p></div>`;
  }

  // Avaliações: tudo, inclusive comentário (só no admin).
  const reviewsHtml = (rows) => (rows.length ? `<table><thead><tr><th>Quando</th><th>Local</th><th>Jogo</th><th>Quem</th><th class="num">Nota</th><th>Voltaria</th><th>Comentário</th></tr></thead><tbody>
    ${rows.slice(0, 300).map((r) => `<tr><td class="small">${esc(new Date(r.updated_at).toLocaleString('pt-BR'))}</td><td>${esc(r.local)}</td><td class="small">${esc(M.matchLabel(r))}</td><td>${esc(r.torcedor)}</td>
      <td class="num">${r.nota}</td><td>${r.voltaria ? 'sim' : 'não'}</td><td class="small">${esc(r.comentario || '')}</td></tr>`).join('')}</tbody></table>
    <p><a class="btn ghost" href="/api/admin/reviews.csv">Avaliações (CSV)</a></p>` : '<p class="dim">Nenhuma avaliação ainda.</p>');

  const REASONS = { rsvp: 'Eu vou', checkin: 'Check-in presencial', invite_checkin: 'Amigo convidado fez check-in', host_screening: 'Jogo exibido com 5+ check-ins',
    prediction_winner: 'Palpite: acertou o vencedor', prediction_exact: 'Palpite: cravou o placar', mission: 'Missão cumprida' };
  async function pointsView() {
    const [cfg, ledger] = await Promise.all([api('/api/admin/points-config'), api('/api/admin/ledger')]);
    view.innerHTML = `<div class="stack">
      <form id="pc" class="card stack"><h2>Valores</h2>
        ${Object.entries(cfg.points).map(([k, v]) => `<label>${esc(REASONS[k] || k)}<input type="number" min="0" max="1000" name="${esc(k)}" value="${v}" style="width:8rem"></label>`).join('')}
        <label>Mínimo de check-ins para o ranking proporcional<input type="number" min="0" name="__min" value="${cfg.ranking_min_checkins}" style="width:8rem"></label>
        <label>Selo de fundador: primeiros torcedores<input type="number" min="0" name="__ff" value="${cfg.founder_fans}" style="width:8rem"></label>
        <label>Selo de fundador: primeiros locais aprovados<input type="number" min="0" name="__fv" value="${cfg.founder_venues}" style="width:8rem"></label>
        <label>Avisos de "link não funciona" para pausar um grupo<input type="number" min="1" name="__gr" value="${cfg.group_report_threshold}" style="width:8rem"></label>
        <p class="small dim">Quem já tem o selo não perde se o limite diminuir.</p>
        <label>Horas sem sincronizar com o SendFlow para avisar na Saúde<input type="number" min="1" name="__sf" value="${cfg.sendflow_sync_stale_hours}" style="width:8rem"></label>
        <label>Nível Bronze: check-ins válidos na temporada<input type="number" min="1" name="__lb" value="${cfg.level_bronze}" style="width:8rem"></label>
        <label>Nível Prata<input type="number" min="1" name="__ls" value="${cfg.level_silver}" style="width:8rem"></label>
        <label>Nível Ouro<input type="number" min="1" name="__lg" value="${cfg.level_gold}" style="width:8rem"></label>
        <label>Toca Online: dias à frente com jogo confirmado<input type="number" min="1" name="__od" value="${cfg.online_dias}" style="width:8rem"></label>
        <button class="btn primary" type="submit">Salvar valores</button>
        <p class="small dim">Vale para lançamentos novos; os antigos mantêm o valor.</p>
      </form>
      <h2>Lançamentos</h2>
      <table><thead><tr><th>#</th><th>Quando</th><th>Quem</th><th>Motivo</th><th>Local</th><th>Pontos</th><th></th></tr></thead><tbody>
      ${ledger.map((l) => `<tr data-id="${l.id}"><td>${l.id}</td><td class="small">${esc(new Date(l.created_at).toLocaleString('pt-BR'))}</td>
        <td>${esc(l.fan_name || (l.host_name ? l.host_name + ' (' + M.t('lider') + ')' : '-'))}</td><td>${esc(REASONS[l.reason] || l.reason)}</td><td class="small">${esc(l.venue || '')}</td>
        <td>${l.voided_at ? `<s>${l.value}</s>` : l.value}</td>
        <td>${l.voided_at ? '<span class="tag">anulado</span>' : '<button class="btn danger" type="button" data-void>Anular</button>'}</td></tr>`).join('')}
      </tbody></table></div>`;
    $('#pc').addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      const fd = new FormData(e.target), points = {};
      for (const [k, v] of fd) if (!k.startsWith('__')) points[k] = Number(v);
      await api('/api/admin/points-config', { method: 'PUT', body: { points, ranking_min_checkins: Number(fd.get('__min')),
        founder_fans: Number(fd.get('__ff')), founder_venues: Number(fd.get('__fv')), group_report_threshold: Number(fd.get('__gr')),
        level_bronze: Number(fd.get('__lb')), level_silver: Number(fd.get('__ls')), level_gold: Number(fd.get('__lg')), sendflow_sync_stale_hours: Number(fd.get('__sf')), online_dias: Number(fd.get('__od')) } });
      say('Valores salvos.');
    }));
    view.querySelectorAll('[data-void]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const reason = prompt('Motivo da anulação (fica no log):');
      if (reason === null) return;
      await api('/api/admin/ledger/' + b.closest('tr').dataset.id + '/void', { method: 'POST', body: { reason } });
      await pointsView();
    })));
  }

  const G_TYPES = ['jogo', 'regiao', 'idioma', 'torcida', 'evento', 'toca', 'comunidade'];
  // Lote 6C-2: grupos dentro da comunidade (só exibição), um por linha "Nome | pessoas".
  const subLines = (j) => { try { return (JSON.parse(j || '[]') || []).map((x) => `${x.nome}${x.pessoas != null ? ' | ' + x.pessoas : ''}`).join('\n'); } catch { return ''; } };
  const GCHECK = Object.entries(M.tx('group_official_checklist') || {});
  // Lote 6B-1: resumo da sincronização com o SendFlow no topo, modalidade nova, filtros, seleção e ação em lote.
  let gFilter = { status: '', source: '', series: '', text: '' };
  const ago = (iso) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60e3)); return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} dias`; };
  async function groupsView() {
    const [list, sf, sync, mods] = await Promise.all([api('/api/admin/groups'), api('/api/admin/sendflow'), api('/api/admin/groups/sync'), api('/api/modalities')]);
    const last = sync.last;
    const seriesList = [...new Set(list.map((g) => g.series).filter(Boolean))].sort();
    const sel = (name, list2, cur, empty) => `<select name="${name}"><option value="">${empty}</option>${list2.map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    view.innerHTML = `<div class="stack">
      <p class="card"><b>Última sincronização com o SendFlow:</b> ${last ? `há ${esc(ago(last.at))} · ${M.plural(last.total, 'grupo', 'grupos')} · ${M.plural(last.new, 'novo', 'novos')} · ${last.missing} ${last.missing === 1 ? 'sumiu' : 'sumiram'} · ${M.plural(last.suspended, 'suspenso', 'suspensos')}${last.complete ? '' : ' · lista parcial'}` : 'nenhuma ainda'}
        <br><span class="small dim">A sincronização é uma leitura feita por um script fora do servidor (POST /api/admin/groups/sync). O site não chama o SendFlow. Jogo, cidade, estado, idioma, série e tags são classificações do site e não são apagadas pela sincronização.</span></p>
      <section class="card stack">
        <h2>SendFlow · modo ${esc(sf.mode)}</h2>
        ${sf.mode !== 'live' ? '<p class="small"><b>Simulação:</b> nenhuma chamada sai deste servidor e nenhum grupo de WhatsApp é criado. Registros gerados aqui ficam pausados e marcados como [SIMULAÇÃO].</p>' : ''}
        <form id="sf-int" class="row"><label>Intervalo mínimo entre ações (s)<input type="number" min="1" name="s" value="${sf.min_interval_s}" style="width:8rem"></label><button class="btn ghost" type="submit">Salvar</button></form>
        ${sf.jobs.length ? `<table><thead><tr><th>#</th><th>Local</th><th>Status</th><th>Resultado</th><th>Quando</th></tr></thead><tbody>
          ${sf.jobs.map((j) => `<tr><td>${j.id}</td><td>${esc(j.venue || '-')}</td><td>${esc(j.status)}</td><td class="small">${esc(j.error || j.result || '')}</td><td class="small">${esc(new Date(j.created_at).toLocaleString('pt-BR'))}</td></tr>`).join('')}
        </tbody></table>` : '<p class="dim small">Nenhuma ação na fila. Use "Criar grupo (SendFlow)" na aba de locais.</p>'}
      </section>
      <section class="card stack">
        <h2>Importar / exportar</h2>
        <p class="small dim">CSV com cabeçalho: name, type, modality_id, country, uf, city, language, invite_url, members_range, capacity, members_count, full, description, status, badge, venue_slug, sendflow_id, series, series_order, tags (separadas por vírgula, entre aspas), collective (slug), sub_groups (só comunidade: Nome:120;Nome2:91), front (esports, futebol ou ambas; vazio = a do jogo, sem jogo = esports).</p>
        <textarea id="imp" rows="4" placeholder="Cole o CSV aqui"></textarea>
        <div class="row"><button class="btn ghost" id="imp-go" type="button">Importar</button><a class="btn ghost" href="/api/admin/export/groups.csv">Exportar CSV</a></div>
        <pre id="imp-out" class="small" hidden></pre>
      </section>
      <details class="card"><summary>Modalidades (${mods.length})</summary>
        <p class="small dim">Sigla: o que aparece nos chips e nas etiquetas (o nome longo fica no texto de ajuda).</p>
        <ul class="plain stack small">${mods.map((m) => `<li class="row" data-mod="${esc(m.id)}"><span style="flex:1 1 12rem">${esc(m.id)} · ${esc(m.name)} · ${esc(m.front)}</span>
          <input data-short value="${esc(m.short_name || '')}" maxlength="8" aria-label="Sigla de ${esc(m.name)}" style="width:6rem"><button class="btn ghost" type="button" data-short-save>Salvar sigla</button></li>`).join('')}</ul>
        <form id="mod-new" class="row"><label>Id<input name="id" required maxlength="20" placeholder="valorant" style="width:9rem"></label><label>Nome<input name="name" required maxlength="40"></label><label>Sigla<input name="short_name" maxlength="8" style="width:6rem"></label>
          <label>Frente<select name="front"><option value="esports">esports</option><option value="futebol">futebol</option></select></label><button class="btn ghost" type="submit">Cadastrar modalidade</button></form>
      </details>
      <section class="card stack">
        <h2>Filtrar e alterar em lote</h2>
        <form id="gflt" class="row">
          <label>Status${sel('status', ['pendente', 'aprovado', 'recusado', 'pausado'].map((x) => [x, x]), gFilter.status, 'Todos')}</label>
          <label>Origem${sel('source', ['indicacao', 'import', 'sendflow', 'manual', 'seed'].map((x) => [x, x]), gFilter.source, 'Todas')}</label>
          <label>Série${sel('series', seriesList.map((x) => [x, x]), gFilter.series, 'Todas')}</label>
          <label>Texto<input name="text" value="${esc(gFilter.text)}" placeholder="nome, cidade, tag"></label>
        </form>
        <label class="check"><input type="checkbox" id="gall"><span>Selecionar todos os filtrados (<b id="gcount">0</b> selecionados)</span></label>
        <form id="gbulk" class="stack">
          <p class="small dim">Só os campos preenchidos são alterados.</p>
          <div class="row">
            <label>Tipo${sel('type', G_TYPES.map((x) => [x, x]), '', '-')}</label>
            <label>Modalidade${sel('modality_id', mods.map((m) => [m.id, m.name]), '', '-')}</label>
            <label>Frente${sel('front', [['esports', 'esports'], ['futebol', 'futebol'], ['ambas', 'ambas']], '', '-')}</label>
            <label>UF${sel('uf', M.UFS.map((u) => [u, u]), '', '-')}</label>
            <label>Cidade<input name="city" style="width:10rem"></label>
            <label>Idioma${sel('language', [['pt', 'pt'], ['en', 'en'], ['es', 'es']], '', '-')}</label>
            <label>Série<input name="series" maxlength="60" style="width:10rem"></label>
            <label>Tags<input name="tags" placeholder="até 5, por vírgula"></label>
            <label>${esc(M.t('coletivo'))} (slug)<input name="collective" style="width:10rem"></label>
            <label>Selo${sel('badge', [['comunidade', 'comunidade'], ['oficial', 'oficial']], '', '-')}</label>
            <label>Status${sel('status', ['pendente', 'aprovado', 'recusado', 'pausado'].map((x) => [x, x]), '', '-')}</label>
          </div>
          <button class="btn ghost" type="submit">Aplicar aos selecionados</button>
        </form>
      </section>
      <div id="gtable"></div>
    </div>`;
    const norm = (v) => String(v || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const filtered = () => list.filter((g) => (!gFilter.status || g.status === gFilter.status) && (!gFilter.source || g.source === gFilter.source)
      && (!gFilter.series || g.series === gFilter.series) && (!gFilter.text || norm([g.name, g.city, g.uf, g.tags, g.series].join(' ')).includes(norm(gFilter.text))));
    const picked = new Set();
    const count = () => { $('#gcount').textContent = picked.size; };
    function table() {
      const rows = filtered();
      $('#gall').checked = rows.length > 0 && rows.every((g) => picked.has(g.id));
      $('#gtable').innerHTML = rows.length ? `<p class="small dim">${rows.length} de ${list.length} grupos</p><table><thead><tr><th></th><th>Grupo</th><th>Quem indicou</th><th>Ações</th></tr></thead><tbody>${rows.map((g) => {
        const fam = g.series ? list.filter((x) => x.series === g.series) : [];
        return `
        <tr data-id="${g.id}">
          <td><input type="checkbox" data-pick aria-label="Selecionar ${esc(g.name)}" ${picked.has(g.id) ? 'checked' : ''}></td>
          <td><b>${esc(g.name)}</b>${g.is_demo ? ' <span class="tag">exemplo</span>' : ''}${g.is_full ? ' <span class="tag full">Lotado</span>' : ''}
            ${g.listed ? '' : ' <span class="tag">fora do diretório</span>'}${g.collective_slug ? ` <span class="tag accent">${esc(M.t('coletivo'))}: ${esc(g.collective_slug)}</span>` : ''}
            ${g.sf_suspended ? ' <span class="tag live">suspenso no SendFlow</span>' : ''}${g.sf_missing_at ? ' <span class="tag live">sumiu do SendFlow</span>' : ''}
            ${g.reports_open ? ` <span class="tag live">${g.reports_open} aviso(s) de link</span> <button class="btn ghost" type="button" data-rclear>Revisado: zerar</button>` : ''}<br>
            <span class="small dim">${esc(g.status)} · ${esc(g.type)} · ${esc(g.modality_id || '-')} · frente ${esc(g.front || 'esports')} · ${esc(g.language)} · ${esc([g.city, g.uf].filter(Boolean).join('/') || g.country)} · ${esc(g.members_range || '')} · origem ${esc(g.source)}${g.sendflow_id ? ' · SendFlow ' + esc(g.sendflow_id) : ''}${g.sf_synced_at ? ' · sinc. há ' + esc(ago(g.sf_synced_at)) : ''}</span><br>
            ${g.series ? `<span class="small">Série <b>${esc(g.series)}</b> #${g.series_order ?? '-'} (${fam.length} grupos)${fam.length > 1 && fam.some((x) => x.status !== 'aprovado') ? ` <button class="btn ghost" type="button" data-sapprove="${esc(g.series)}">Aprovar a série inteira</button>` : ''}</span><br>` : ''}
            <span class="small">${esc(g.description || '')}</span><br>
            <a class="small" href="${esc(g.invite_url)}" target="_blank" rel="noopener noreferrer">${esc(g.invite_url)}</a></td>
          <td class="small">${esc(g.submitter_name || '-')}<br>${esc(g.submitter_whatsapp || '')}</td>
          <td class="stack" style="min-width:14rem">
            <select data-f="status" aria-label="Status">${opts(['pendente', 'aprovado', 'recusado', 'pausado'], g.status)}</select>
            <select data-f="badge" aria-label="Selo">${opts(['comunidade', 'oficial'], g.badge)}</select>
            <select data-f="type" aria-label="Tipo">${opts(G_TYPES, g.type)}</select>
            <label class="small">Frente (Lote 6G)<select data-f="front" aria-label="Frente">${opts(['esports', 'futebol', 'ambas'], g.front || 'esports')}</select></label>
            <input data-f="name" value="${esc(g.name)}" aria-label="Nome">
            <input data-f="venue_id" value="${esc(g.venue_slug || '')}" placeholder="${esc(M.fill('slug da {unidade}'))}" aria-label="Vincular a local">
            <input data-f="collective" value="${esc(g.collective_slug || '')}" placeholder="${esc(M.fill('slug da {coletivo}'))}" aria-label="Vincular a torcida">
            <input data-f="series" value="${esc(g.series ?? '')}" placeholder="série (vazio = sem série)" aria-label="Série">
            <input data-f="tags" value="${esc(g.tags || '')}" placeholder="tags, por vírgula" aria-label="Tags">
            <input data-f="match_id" type="number" min="1" value="${g.match_id ?? ''}" placeholder="id do jogo (opcional)" aria-label="Jogo específico">
            <div class="row" style="flex-wrap:nowrap">
              <label class="small">Capacidade<input data-f="capacity" type="number" min="0" value="${g.capacity ?? ''}"></label>
              <label class="small">Membros<input data-f="members_count" type="number" min="0" value="${g.members_count ?? ''}"></label>
            </div>
            <label class="small"${g.type === 'comunidade' ? '' : ' hidden'} data-subbox>Grupos da comunidade (um por linha: Nome | pessoas)<textarea data-f="sub_groups" rows="3">${esc(subLines(g.sub_groups))}</textarea></label>
            <label class="check small"${g.type === 'comunidade' ? '' : ' hidden'} data-subshow><input type="checkbox" data-showsub ${g.show_sub_groups ? 'checked' : ''}><span>Mostrar os grupos de dentro no site</span></label>
            <label class="check small"><input type="checkbox" data-full ${g.full ? 'checked' : ''}><span>Lotado (manual)</span></label>
            <label class="check small"><input type="checkbox" data-listed ${g.listed ? 'checked' : ''}><span>No diretório (público)</span></label>
            <details><summary class="small"><span>Checklist do selo oficial (${g.checks.length}/${GCHECK.length})</span>${g.reviewed_at ? ' · revisão ' + esc(new Date(g.reviewed_at).toLocaleDateString('pt-BR')) : ''}</summary>
              ${GCHECK.map(([k, label]) => { const c = g.checks.find((x) => x.item === k); return `<label class="check small"><input type="checkbox" data-gcheck="${esc(k)}" ${c ? 'checked' : ''}><span>${esc(label)}${c ? ` <span class="dim">(${esc(c.actor)}, ${esc(new Date(c.at).toLocaleDateString('pt-BR'))})</span>` : ''}</span></label>`; }).join('')}
            </details>
            <button class="btn primary" data-gsave type="button">Salvar</button>
          </td></tr>`; }).join('')}</tbody></table>` : '<p class="dim">Nenhum grupo com esse filtro.</p>';
      bindRows();
    }
    const bulk = async (ids, set) => {
      if (!confirm(`Alterar ${ids.length} ${ids.length === 1 ? 'grupo' : 'grupos'}?`)) return false;
      const r = await api('/api/admin/groups/bulk', { method: 'POST', body: { ids, set } });
      say(`${r.updated} grupos alterados.`); await groupsView(); return true;
    };
    $('#gflt').addEventListener('input', () => { const f = $('#gflt'); gFilter = { status: f.status.value, source: f.source.value, series: f.series.value, text: f.text.value }; table(); });
    $('#gflt').addEventListener('submit', (e) => e.preventDefault());
    $('#gall').addEventListener('change', (e) => { for (const g of filtered()) e.target.checked ? picked.add(g.id) : picked.delete(g.id); count(); table(); });
    $('#gbulk').addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      const set = {};
      for (const [k, v] of new FormData(e.target)) if (String(v).trim()) set[k] = String(v).trim();
      if (!picked.size) return say('Selecione pelo menos um grupo.', 'err');
      if (!Object.keys(set).length) return say('Preencha pelo menos um campo.', 'err');
      await bulk([...picked], set);
    }));
    view.querySelectorAll('[data-short-save]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const li = b.closest('[data-mod]');
      await api('/api/admin/modalities/' + li.dataset.mod, { method: 'PATCH', body: { short_name: li.querySelector('[data-short]').value } });
      say('Sigla salva.');
    })));
    $('#mod-new').addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      await api('/api/admin/modalities', { method: 'POST', body: { id: e.target.id.value, name: e.target.name.value, front: e.target.front.value, short_name: e.target.short_name.value } });
      say('Modalidade cadastrada.'); await groupsView();
    }));
    $('#sf-int').addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      await api('/api/admin/sendflow', { method: 'PUT', body: { min_interval_s: Number(e.target.s.value) } });
      say('Intervalo salvo.');
    }));
    $('#imp-go').addEventListener('click', () => guard(async () => {
      const r = await api('/api/admin/groups/import', { method: 'POST', body: { csv: $('#imp').value } });
      const out = $('#imp-out');
      out.hidden = false;
      out.textContent = `${r.created} importados.` + r.errors.map((e) => `\nlinha ${e.line}: ${e.error}`).join('');
    }));
    function bindRows() {
      view.querySelectorAll('[data-pick]').forEach((c) => c.addEventListener('change', () => { const id = Number(c.closest('tr').dataset.id); c.checked ? picked.add(id) : picked.delete(id); count(); }));
      view.querySelectorAll('[data-sapprove]').forEach((b) => b.addEventListener('click', () => guard(async () => {
        await bulk(list.filter((x) => x.series === b.dataset.sapprove).map((x) => x.id), { status: 'aprovado' });
      })));
      view.querySelectorAll('[data-gsave]').forEach((b) => b.addEventListener('click', () => guard(async () => {
        const tr = b.closest('tr'), body = {};
        tr.querySelectorAll('[data-f]').forEach((el) => { body[el.dataset.f] = el.value; });
        body.venue_id = body.venue_id.trim() || null;
        body.collective = body.collective.trim() || null;
        body.match_id = body.match_id || null;
        if (body.type !== 'comunidade') delete body.sub_groups;
        body.full = tr.querySelector('[data-full]').checked;
        body.listed = tr.querySelector('[data-listed]').checked;
        if (body.type === 'comunidade') body.show_sub_groups = tr.querySelector('[data-showsub]').checked;
        await api('/api/admin/groups/' + tr.dataset.id, { method: 'PATCH', body });
        say('Grupo salvo.'); await groupsView();
      })));
      view.querySelectorAll('select[data-f="type"]').forEach((s) => s.addEventListener('change', () => { s.closest('tr').querySelector('[data-subbox]').hidden = s.value !== 'comunidade'; s.closest('tr').querySelector('[data-subshow]').hidden = s.value !== 'comunidade'; }));
      view.querySelectorAll('[data-gcheck]').forEach((c) => c.addEventListener('change', () => guard(async () => {
        try { await api('/api/admin/groups/' + c.closest('tr').dataset.id + '/checks', { method: 'PUT', body: { item: c.dataset.gcheck, done: c.checked } }); }
        catch (ex) { c.checked = !c.checked; throw ex; }
        const box = c.closest('details'), n = box.querySelectorAll('input:checked').length;
        box.querySelector('summary span').textContent = `Checklist do selo oficial (${n}/${GCHECK.length})`;
        refreshCounts();
      })));
      view.querySelectorAll('[data-rclear]').forEach((b) => b.addEventListener('click', () => guard(async () => {
        await api('/api/admin/groups/' + b.closest('tr').dataset.id + '/reports', { method: 'DELETE', body: {} });
        say('Avisos zerados.'); await groupsView();
      })));
    }
    table(); count();
  }

  // Lote 6E-2: atendimento (/ajuda). Mensagem em texto puro (link nunca vira clicável); responder abre o WhatsApp ou o e-mail do admin.
  let atStatus = 'nova', atTopic = '';
  const AT_STATUS = [['nova', 'Nova'], ['andamento', 'Em andamento'], ['respondida', 'Respondida'], ['arquivada', 'Arquivada']];
  // Lote 6F-1: Torcedores: busca e link de acesso de uso único (para quem perdeu o aparelho e falou no Atendimento).
  let fanQ = '';
  async function torcedoresView() {
    const list = await api('/api/admin/fans?' + new URLSearchParams({ q: fanQ }));
    view.innerHTML = `<div class="stack">
      <form class="row" id="fan-q"><label style="flex:1">Buscar por nome, nick, e-mail ou WhatsApp<input name="q" value="${esc(fanQ)}" maxlength="80"></label><button class="btn ghost" type="submit">Buscar</button></form>
      <p class="small dim">Link de acesso: vale uma vez, por 7 dias, e entra na conta num aparelho novo. Mande só para a própria pessoa, depois de conferir quem é. Quem esqueceu a senha entra pelo link e cria uma senha nova.</p>
      <div class="att-wrap"><table><thead><tr><th>Nome</th><th>Nick</th><th>WhatsApp</th><th>E-mail</th><th>Cidade</th><th class="num">Check-ins</th><th>Tipo</th><th></th></tr></thead><tbody>
      ${list.map((f) => `<tr data-id="${f.id}"><td>${esc(f.name)}</td><td>${esc(f.nick || '')}</td><td>${esc(f.whatsapp || '')}</td><td>${esc(f.email || '')}</td>
        <td>${f.city ? `${esc(f.city)}/${esc(f.uf)}` : ''}</td><td class="num">${f.checkins}</td><td>${f.guest ? '<span class="tag">entrada rápida</span>' : `cadastro${f.has_password ? '' : ' <span class="small dim">· sem senha</span>'}`}</td>
        <td><button class="btn ghost" type="button" data-link>Gerar link de acesso</button><output class="small" data-out></output></td></tr>`).join('') || '<tr><td colspan="8" class="dim">Ninguém com essa busca.</td></tr>'}
      </tbody></table></div></div>`;
    $('#fan-q').addEventListener('submit', (e) => { e.preventDefault(); fanQ = e.target.q.value.trim(); guard(torcedoresView); });
    view.querySelectorAll('[data-link]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      if (!confirm('Gerar um link de acesso para esta pessoa? O link anterior (se houver) deixa de valer.')) return;
      const tr = b.closest('[data-id]');
      const r = await api(`/api/admin/fans/${tr.dataset.id}/access-link`, { method: 'POST', body: {} });
      tr.querySelector('[data-out]').innerHTML = `<br><input readonly value="${esc(r.url)}" style="width:100%" aria-label="Link de acesso"><br>vale até ${esc(new Date(r.expires_at).toLocaleString('pt-BR'))}`;
      say('Link gerado.');
    })));
  }
  // Lote 6F-2: prêmios (regra automática, trava "Regras revisadas", estoque, entrega), transmissão oficial por jogo, telões das watch
  // parties e o registro de cada sorteio (status da entrega, rastreio, voucher, CSV com endereço só aqui).
  const DRAW_ST = { sorteado: 'Sorteado', dados_recebidos: 'Dados recebidos', enviado: 'Enviado', voucher_entregue: 'Voucher entregue', concluido: 'Concluído', nao_retirado: 'Não retirado', ausente: 'Ausente (re-sorteado)' };
  let drawF = { venue: '', partner: '', status: '' }, prizeEdit = null;
  async function premiosView() {
    const qs = new URLSearchParams(Object.entries(drawF).filter(([, v]) => v));
    const [prizes, draws, tvs, matches] = await Promise.all([api('/api/admin/premios'), api('/api/admin/premios/sorteios?' + qs), api('/api/admin/telao'), api('/api/matches')]);
    const pe = prizes.find((p) => p.id === prizeEdit) || null;
    const streams = new Map(tvs.map((x) => [x.match_id, x.stream_url]));
    view.innerHTML = `<div class="stack">
      <h2>Prêmios</h2>
      <p class="small dim">Regra automática: a cada N check-ins presenciais na watch party, libera 1 sorteio (até o máximo por evento). Liberado não é girado: quem gira é o controle do telão.
        Trava: em evento real só libera depois de "Regras revisadas" (em Toca de exemplo dá para testar).</p>
      <div class="att-wrap"><table><thead><tr><th>Prêmio</th><th class="num">Estoque</th><th>Origem</th><th>Onde vale</th><th>Entrega</th><th>Regra</th><th>Regras revisadas</th><th class="num">Sorteados</th><th></th></tr></thead><tbody>
      ${prizes.map((p) => `<tr data-id="${p.id}"><td>${p.photo ? `<img src="${esc(p.photo)}" alt="" style="width:40px;height:40px;object-fit:cover;vertical-align:middle"> ` : ''}<b>${esc(p.name)}</b>${p.active ? '' : ' <span class="tag">inativo</span>'}</td>
        <td class="num">${p.stock}</td><td>${p.origin === 'parceiro' ? `parceiro: ${esc(p.partner_name)}` : 'FURIA'}</td>
        <td>${p.scope === 'todas' ? 'todas as Tocas' : p.scope === 'lista' ? esc(p.venues.join(', ')) : 'só as Tocas do parceiro'}</td><td>${p.delivery}</td>
        <td>${p.rule_every ? `1 a cada ${p.rule_every}${p.rule_max ? `, máx. ${p.rule_max}` : ''}` : 'sem regra'}</td>
        <td>${p.rules_reviewed ? `<span class="tag accent">sim · ${esc(new Date(p.rules_reviewed_at).toLocaleDateString('pt-BR'))}</span> <button class="btn ghost" type="button" data-rev="0">Desmarcar</button>`
          : '<button class="btn primary" type="button" data-rev="1">Marcar "Regras revisadas"</button>'}</td>
        <td class="num">${p.drawn}</td><td><button class="btn ghost" type="button" data-edit>Editar</button></td></tr>`).join('')}
      </tbody></table></div>
      <form class="card stack" id="prize-f" novalidate><h3>${pe ? `Editar: ${esc(pe.name)}` : 'Novo prêmio'}</h3>
        <label>Nome<input name="name" required maxlength="80" value="${esc(pe?.name || '')}"></label>
        <label>Foto<input name="photo" type="file" accept="image/jpeg,image/png,image/webp"></label>
        <div class="row"><label>Estoque<input name="stock" type="number" min="0" value="${pe?.stock ?? 0}" style="width:7rem"></label>
          <label>Entrega<select name="delivery"><option value="correio">correio</option><option value="voucher" ${pe?.delivery === 'voucher' ? 'selected' : ''}>voucher</option></select></label>
          <label>Origem<select name="origin"><option value="furia">FURIA</option><option value="parceiro" ${pe?.origin === 'parceiro' ? 'selected' : ''}>parceiro aprovado de Toca</option></select></label>
          <label>Parceiro (nome aprovado)<input name="partner_name" maxlength="80" value="${esc(pe?.partner_name || '')}"></label></div>
        <div class="row"><label>Onde vale<select name="scope"><option value="todas">todas as Tocas</option><option value="lista" ${pe?.scope === 'lista' ? 'selected' : ''}>lista de Tocas</option><option value="parceiro" ${pe?.scope === 'parceiro' ? 'selected' : ''}>só as Tocas do parceiro</option></select></label>
          <label style="flex:1">Tocas (endereços, separados por vírgula)<input name="venues" value="${esc((pe?.venues || []).join(', '))}"></label></div>
        <div class="row"><label>A cada N check-ins<input name="rule_every" type="number" min="1" value="${pe?.rule_every ?? ''}" style="width:7rem"></label>
          <label>Máximo por evento<input name="rule_max" type="number" min="1" value="${pe?.rule_max ?? ''}" style="width:7rem"></label>
          <label class="check"><input type="checkbox" name="active" ${pe ? (pe.active ? 'checked' : '') : 'checked'}><span>Ativo</span></label></div>
        <label>Termos curtos<textarea name="terms" maxlength="500" rows="2">${esc(pe?.terms || '')}</textarea></label>
        <div class="row"><button class="btn primary" type="submit">${pe ? 'Salvar prêmio' : 'Cadastrar prêmio'}</button>${pe ? '<button class="btn ghost" type="button" id="prize-new">Novo prêmio</button>' : ''}</div></form>
      <h2>Transmissão oficial do jogo</h2>
      <form class="row" id="stream-f"><label>Jogo<select name="match">${matches.matches.filter((m) => m.status !== 'cancelado').map((m) => `<option value="${m.id}">${esc(M.matchLabel(m))} · ${esc(M.fmtDate(m.start_utc))}</option>`).join('')}</select></label>
        <label style="flex:1">URL (YouTube, Twitch, Kick ou https://; vazio = sem transmissão)<input name="url" inputmode="url"></label><button class="btn ghost" type="submit">Salvar</button></form>
      <p class="small dim">Cada watch party pode sobrescrever a URL pelo controle do telão.</p>
      <h2>Telões das watch parties (jogos de ontem a daqui 3 dias)</h2>
      <div class="att-wrap"><table><thead><tr><th>Toca</th><th>Jogo</th><th class="num">Check-ins</th><th>Transmissão</th><th></th></tr></thead><tbody>
      ${tvs.map((x) => `<tr data-sid="${x.id}"><td>${esc(x.venue)}</td><td>${esc(M.matchLabel(x))} · ${esc(M.fmtDate(x.start_utc))}</td><td class="num">${x.checkins}</td><td>${x.stream_url ? 'sim' : '<span class="dim">não</span>'}</td>
        <td><a class="btn ghost" href="/telao/${x.id}/controle" target="_blank">Controle</a> <a class="btn ghost" href="/telao/${x.id}" target="_blank">Telão</a>
          <button class="btn ghost" type="button" data-tvlink>Dar acesso a outra pessoa</button><output class="small" data-out></output></td></tr>`).join('') || '<tr><td colspan="5" class="dim">Nenhuma watch party nesses dias.</td></tr>'}
      </tbody></table></div>
      <h2>Sorteios (validação e entrega)</h2>
      <form class="row" id="draw-f"><label>Toca<input name="venue" value="${esc(drawF.venue)}" placeholder="endereço da Toca"></label><label>Parceiro<input name="partner" value="${esc(drawF.partner)}"></label>
        <label>Status<select name="status"><option value="">Todos</option>${Object.entries(DRAW_ST).map(([k, l]) => `<option value="${k}" ${k === drawF.status ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <button class="btn ghost" type="submit">Filtrar</button><a class="btn" href="/api/admin/premios/sorteios.csv?${qs}">CSV com endereços</a></form>
      <div class="att-wrap"><table><thead><tr><th>#</th><th>Prêmio</th><th>Toca · jogo</th><th>Ganhador</th><th>Quando</th><th>Status</th><th>Entrega</th></tr></thead><tbody>
      ${draws.map((d) => `<tr data-d="${d.id}"><td>${d.id}</td><td>${esc(d.prize)}${d.origin === 'parceiro' ? `<br><span class="small dim">${esc(d.partner_name)}</span>` : ''}</td>
        <td>${esc(d.venue)}<br><span class="small dim">FURIA x ${esc(d.opponent)}</span></td>
        <td>${esc(d.winner || '')}${d.nick ? ` (${esc(d.nick)})` : ''}<br><span class="small dim">${esc(d.whatsapp || (d.guest ? 'entrada rápida' : ''))}</span>${d.absent ? `<br><span class="small">ausente: ${esc(d.absent)}</span>` : ''}</td>
        <td class="small">${d.spin_at ? esc(new Date(d.spin_at).toLocaleString('pt-BR')) : ''}<br>girou: ${esc(d.drawn_by || '')}${d.status === 'sorteado' ? `<br>prazo: ${esc(new Date(d.deadline).toLocaleDateString('pt-BR'))}` : ''}</td>
        <td><span class="tag">${esc(DRAW_ST[d.status] || d.status)}</span>${d.delivery === 'correio' ? `<br><span class="small">dados: ${d.data_received ? 'sim' : 'não'}</span>` : ''}
          ${d.next.length ? `<br><select data-next><option value="">mudar para…</option>${d.next.map((n) => `<option value="${n}">${DRAW_ST[n]}</option>`).join('')}</select>` : ''}</td>
        <td>${d.delivery === 'correio' ? `<input data-track value="${esc(d.tracking || '')}" placeholder="rastreio" style="width:9rem"><button class="btn ghost" type="button" data-savetrack>Salvar</button>`
          : `<input data-voucher value="${esc(d.voucher_code || '')}" placeholder="código do voucher" style="width:9rem"><button class="btn ghost" type="button" data-savevoucher>Salvar</button><button class="btn ghost" type="button" data-genvoucher>Gerar</button>`}</td></tr>`).join('')
        || '<tr><td colspan="7" class="dim">Nenhum sorteio ainda.</td></tr>'}
      </tbody></table></div></div>`;
    const sf = $('#stream-f');
    const setUrl = () => { sf.url.value = streams.get(Number(sf.match.value)) || ''; };
    setUrl(); sf.match.addEventListener('change', setUrl);
    sf.addEventListener('submit', (e) => { e.preventDefault(); guard(async () => { await api(`/api/admin/matches/${sf.match.value}/stream`, { method: 'PUT', body: { stream_url: sf.url.value.trim() } }); say('Transmissão salva.'); }); });
    view.querySelectorAll('[data-rev]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      if (b.dataset.rev === '1' && !confirm('Confirma que as regras deste prêmio foram revisadas? A partir daí ele libera sorteios em eventos reais.')) return;
      await api('/api/admin/premios/' + b.closest('[data-id]').dataset.id, { method: 'PATCH', body: { rules_reviewed: b.dataset.rev === '1' } }); premiosView();
    })));
    view.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => { prizeEdit = Number(b.closest('[data-id]').dataset.id); guard(premiosView); }));
    $('#prize-new')?.addEventListener('click', () => { prizeEdit = null; guard(premiosView); });
    const pf = $('#prize-f');
    pf.addEventListener('submit', (e) => { e.preventDefault(); guard(async () => {
      const f = pf.elements, file = f.photo.files[0];
      const body = { name: f.name.value, stock: Number(f.stock.value || 0), delivery: f.delivery.value, origin: f.origin.value, partner_name: f.partner_name.value, scope: f.origin.value === 'parceiro' ? 'parceiro' : f.scope.value,
        venues: f.venues.value, rule_every: f.rule_every.value === '' ? null : Number(f.rule_every.value), rule_max: f.rule_max.value === '' ? null : Number(f.rule_max.value), active: f.active.checked, terms: f.terms.value };
      if (file) body.photo = await new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsDataURL(file); });
      if (pe) await api('/api/admin/premios/' + pe.id, { method: 'PATCH', body }); else await api('/api/admin/premios', { method: 'POST', body });
      prizeEdit = null; say('Prêmio salvo.'); premiosView();
    }); });
    view.querySelectorAll('[data-tvlink]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const tr = b.closest('[data-sid]'), r = await api(`/api/admin/telao/${tr.dataset.sid}/link`, { method: 'POST', body: {} });
      tr.querySelector('[data-out]').innerHTML = `<br><input readonly value="${esc(r.url)}" style="width:100%" aria-label="Link do controle"><br>vale até ${esc(new Date(r.expires_at).toLocaleString('pt-BR'))}`;
    })));
    $('#draw-f').addEventListener('submit', (e) => { e.preventDefault(); const f = e.target; drawF = { venue: f.venue.value.trim(), partner: f.partner.value.trim(), status: f.status.value }; guard(premiosView); });
    const patch = (b, body) => guard(async () => { await api('/api/admin/premios/sorteios/' + b.closest('[data-d]').dataset.d, { method: 'PATCH', body }); say('Sorteio atualizado.'); premiosView(); });
    view.querySelectorAll('[data-next]').forEach((s) => s.addEventListener('change', () => s.value && patch(s, { status: s.value })));
    view.querySelectorAll('[data-savetrack]').forEach((b) => b.addEventListener('click', () => patch(b, { tracking: b.closest('tr').querySelector('[data-track]').value })));
    view.querySelectorAll('[data-savevoucher]').forEach((b) => b.addEventListener('click', () => patch(b, { voucher_code: b.closest('tr').querySelector('[data-voucher]').value })));
    view.querySelectorAll('[data-genvoucher]').forEach((b) => b.addEventListener('click', () => patch(b, { voucher_code: 'gerar' })));
  }
  async function atendimentoView() {
    const cfg = await M.config();
    const topics = (cfg.textos.atendimento_assuntos || []).filter((x) => !x.externo && !x.apoio);
    const list = await api('/api/admin/atendimento?' + new URLSearchParams({ ...(atStatus && { status: atStatus }), ...(atTopic && { assunto: atTopic }) }));
    const hello = (n) => String(cfg.textos.atendimento_resposta_texto || '').replace(/\{nome\}/g, String(n).split(/\s+/)[0]);
    view.innerHTML = `<div class="stack">
      <div class="row"><label>Status<select id="at-st"><option value="">Todos</option>${AT_STATUS.map(([v, l]) => `<option value="${v}" ${v === atStatus ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label>Assunto<select id="at-tp"><option value="">Todos</option>${topics.map((x) => `<option value="${esc(x.id)}" ${x.id === atTopic ? 'selected' : ''}>${esc(M.fill(x.nome))}</option>`).join('')}</select></label></div>
      <p class="small dim">Mensagens enviadas em /ajuda. Nada daqui aparece no site. Arquivar não apaga.</p>
      ${list.length ? list.map((a) => `<article class="card stack" data-id="${a.id}">
        <h3>${esc(M.fill(topics.find((x) => x.id === a.topic)?.nome || a.topic_name))} <span class="small dim">· ${esc(a.name)} · ${esc(new Date(a.created_at).toLocaleString('pt-BR'))}</span></h3>
        <p class="small">${a.whatsapp ? `WhatsApp ${esc(a.whatsapp)}` : ''}${a.whatsapp && a.email ? ' · ' : ''}${a.email ? `E-mail ${esc(a.email)}` : ''}</p>
        <p class="msg-text">${esc(a.message)}</p>
        <p class="small dim">Página: ${esc(a.page || '-')}${a.context ? ` · Contexto: ${esc(a.context)}` : ''}${a.assignee ? ` · Com: ${esc(a.assignee)}` : ''}</p>
        <div class="row">
          ${a.whatsapp ? `<a class="btn primary" target="_blank" rel="noopener noreferrer" href="https://wa.me/${esc(a.whatsapp.replace(/\D/g, ''))}?text=${encodeURIComponent(hello(a.name))}">Responder no WhatsApp</a>` : ''}
          ${a.email ? `<a class="btn ghost" href="mailto:${encodeURIComponent(a.email).replace(/%40/g, '@')}?subject=${encodeURIComponent('FURIA Pelo Mundo · atendimento')}&body=${encodeURIComponent(hello(a.name))}">Responder por e-mail</a>` : ''}
        </div>
        <div class="row"><label>Status<select data-at="status">${AT_STATUS.map(([v, l]) => `<option value="${v}" ${v === a.status ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label>Com quem<input data-at="assignee" value="${esc(a.assignee || '')}" maxlength="80" placeholder="admin"></label>
          <label style="flex:1">Nota interna<input data-at="note" value="${esc(a.note || '')}" maxlength="2000"></label>
          <button class="btn ghost" type="button" data-atsave>Salvar</button></div>
      </article>`).join('') : '<p class="dim">Nenhuma mensagem com esse filtro.</p>'}
    </div>`;
    $('#at-st').addEventListener('change', (e) => { atStatus = e.target.value; guard(atendimentoView); });
    $('#at-tp').addEventListener('change', (e) => { atTopic = e.target.value; guard(atendimentoView); });
    view.querySelectorAll('[data-atsave]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const card = b.closest('[data-id]'), v = (k) => card.querySelector(`[data-at="${k}"]`).value;
      await api('/api/admin/atendimento/' + card.dataset.id, { method: 'PATCH', body: { status: v('status'), note: v('note'), assignee: v('assignee') } });
      say('Mensagem salva.'); refreshCounts(); await atendimentoView();
    })));
  }

  // Lote 6G: "Leve a FURIA pro seu bar". Um cartão por bar (indicações do mesmo bar somadas), por cidade; status e nota valem para o bar.
  let ibStatus = '';
  const IB_STATUS = [['nova', 'Nova'], ['contatado', 'Contatado'], ['virou_toca', 'Virou Toca'], ['descartado', 'Descartado']];
  async function indicacoesView() {
    const d = await api('/api/admin/indicacoes' + (ibStatus ? '?status=' + ibStatus : ''));
    const byCity = new Map();
    for (const x of d.items) byCity.set(`${x.city}/${x.uf}`, [...(byCity.get(`${x.city}/${x.uf}`) || []), x]);
    view.innerHTML = `<div class="stack">
      <div class="row"><label>Status<select id="ib-st"><option value="">Todos</option>${IB_STATUS.map(([v, l]) => `<option value="${v}" ${v === ibStatus ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <p class="small dim">Mesmo bar = nome + cidade + UF sem acento e sem caixa. No site só aparece "N bares indicados em cidade" com 3 ou mais bares (descartados não contam), sem nome do bar e sem quem indicou.</p>
      ${d.items.length ? [...byCity].map(([city, bars]) => `<section class="stack"><h2>${esc(city)} <span class="small dim">· ${M.plural(bars.length, 'bar', 'bares')}</span></h2>
        ${bars.map((x) => `<article class="card stack" data-key="${esc(x.key)}">
          <h3>${esc(x.bar_name)} <span class="small dim">· ${M.plural(x.count, 'indicação', 'indicações')}${x.regulars ? ` · ${x.regulars} de frequentador` : ''} · ${esc(x.fronts.join(', '))}</span></h3>
          ${x.links.length ? `<p class="small">${x.links.map((l) => `<a href="${esc(l)}" target="_blank" rel="noopener noreferrer nofollow">${esc(l)}</a>`).join(' · ')}</p>` : ''}
          ${x.tipsters.length ? `<p class="small">Quem indicou: ${x.tipsters.map((t) => `${esc(t.name || '-')}${t.whatsapp ? ' · ' + esc(t.whatsapp) : ''}`).join('; ')}</p>` : ''}
          <p class="small dim">primeira em ${esc(new Date(x.first_at).toLocaleString('pt-BR'))}${x.count > 1 ? ` · última em ${esc(new Date(x.last_at).toLocaleString('pt-BR'))}` : ''}</p>
          <div class="row"><label>Status<select data-ib="status">${IB_STATUS.map(([v, l]) => `<option value="${v}" ${v === x.status ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
            <label style="flex:1">Nota interna<input data-ib="note" value="${esc(x.note || '')}" maxlength="1000"></label>
            <button class="btn ghost" type="button" data-ibsave>Salvar</button></div>
        </article>`).join('')}</section>`).join('') : '<p class="dim">Nenhuma indicação com esse status.</p>'}
    </div>`;
    $('#ib-st').addEventListener('change', (e) => { ibStatus = e.target.value; guard(indicacoesView); });
    view.querySelectorAll('[data-ibsave]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const card = b.closest('[data-key]');
      await api('/api/admin/indicacoes', { method: 'PATCH', body: { key: card.dataset.key, status: card.querySelector('[data-ib="status"]').value, note: card.querySelector('[data-ib="note"]').value } });
      say('Indicação salva.'); refreshCounts(); await indicacoesView();
    })));
  }

  // Lote 6B-1: "quero apoiar" — fila só do admin (o painel do {lider} não vê nada disto).
  let apStatus = 'novo';
  const AP_STATUS = [['novo', 'Novo'], ['em_conversa', 'Em conversa'], ['fechado', 'Fechado'], ['recusado', 'Recusado']];
  async function apoiosView() {
    const [list, apCfg] = await Promise.all([api('/api/admin/apoios' + (apStatus ? '?status=' + apStatus : '')), M.config().then((c) => c.apoios || {})]);
    view.innerHTML = `<div class="stack">
      <div class="row"><label>Status<select id="ap-st"><option value="">Todos</option>${AP_STATUS.map(([v, l]) => `<option value="${v}" ${v === apStatus ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <a class="btn ghost" href="/api/admin/apoios.csv">Exportar CSV</a></div>
      <p class="small dim">A parceria continua sendo aberta à mão, no local. Nada daqui aparece no site.</p>
      ${list.length ? list.map((a) => `<article class="card stack" data-id="${a.id}">
        <h3>${esc(a.business)} <span class="small dim">· ${esc(a.category_name)} · ${esc(a.city || '')}/${esc(a.uf || '')}</span></h3>
        ${a.check_conflict ? '<p><span class="tag live">Conferir conflito com patrocinador da FURIA</span></p>' : ''}
        <p class="small">Formas: ${esc(a.forms.map((f) => (apCfg.formas || []).find((x) => x.id === f)?.nome || f).join(', '))}</p>
        ${a.message ? `<p>${esc(a.message)}</p>` : ''}
        <p class="small">${esc(a.responsible_name)} · ${esc(a.responsible_whatsapp)}${a.site ? ` · <a href="${esc(a.site)}" target="_blank" rel="noopener noreferrer nofollow">${esc(a.site)}</a>` : ''}</p>
        <p class="small">${a.torcida_slug ? `Origem: <a href="/comunidade/${esc(a.torcida_slug)}" target="_blank">${esc(a.torcida_name)}</a>` : a.venue_slug ? `Origem: <a href="/toca/${esc(a.venue_slug)}" target="_blank">${esc(a.venue_name)}</a> · <button class="btn ghost" type="button" data-openvenue="${esc(a.venue_slug)}">Abrir o local no admin</button>` : 'Origem: página geral'}
          · enviado em ${esc(new Date(a.created_at).toLocaleString('pt-BR'))}</p>
        <div class="row"><label>Status<select data-ap="status">${AP_STATUS.map(([v, l]) => `<option value="${v}" ${v === a.status ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label style="flex:1">Nota interna<input data-ap="note" value="${esc(a.note || '')}" maxlength="1000"></label>
          <button class="btn ghost" type="button" data-apsave>Salvar</button></div>
      </article>`).join('') : '<p class="dim">Nenhum apoio com esse status.</p>'}
    </div>`;
    $('#ap-st').addEventListener('change', (e) => { apStatus = e.target.value; guard(apoiosView); });
    view.querySelectorAll('[data-apsave]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const card = b.closest('[data-id]');
      await api('/api/admin/apoios/' + card.dataset.id, { method: 'PATCH', body: { status: card.querySelector('[data-ap="status"]').value, note: card.querySelector('[data-ap="note"]').value } });
      say('Apoio salvo.'); refreshCounts(); await apoiosView();
    })));
    view.querySelectorAll('[data-openvenue]').forEach((b) => b.addEventListener('click', () => {
      tab = 'locais'; venueFocus = b.dataset.openvenue; render();
    }));
  }

  const SIG_TYPES = ['', 'vmix_call', 'srt', 'rtmp'];
  let sigMatch = null;
  async function signalsView() {
    const matches = await api('/api/admin/matches');
    const g = await api('/api/admin/signals' + (sigMatch ? '?match=' + sigMatch : ''));
    sigMatch = g.match.id;
    view.innerHTML = `<div class="stack">
      <h2>Sinais do jogo</h2>
      <label>Jogo<select id="sig-m">${matches.map((m) => `<option value="${m.id}" ${m.id === sigMatch ? 'selected' : ''}>${esc(M.matchLabel(m))} · ${esc(M.fmtDate(m.start_utc))}</option>`).join('')}</select></label>
      ${g.rows.length ? `<table><thead><tr><th>Local</th><th>Checklist</th><th>Sinal</th><th>Teste</th><th></th></tr></thead><tbody>${g.rows.map((r) => `
        <tr data-id="${r.screening_id}">
          <td><b>${esc(r.name)}</b><br><span class="small dim">${esc(r.city)}/${esc(r.uf)} · ${r.confirmed} conf. · ${r.checkins} check-ins</span>
            ${r.signal_url ? `<br><a class="btn blue" href="${esc(r.signal_url)}" target="_blank" rel="noopener noreferrer">Abrir</a>` : ''}</td>
          <td class="num"><b>${r.checklist}/${g.checklist_total}</b></td>
          <td class="stack" style="min-width:16rem">
            <select data-f="signal_type" aria-label="Tipo">${SIG_TYPES.map((t) => `<option value="${t}" ${t === (r.signal_type || '') ? 'selected' : ''}>${t || '—'}</option>`).join('')}</select>
            <input data-f="signal_url" value="${esc(r.signal_url || '')}" placeholder="link ou endereço" aria-label="Link">
            <input data-f="signal_password" value="${esc(r.signal_password || '')}" placeholder="senha" aria-label="Senha">
            <input data-f="signal_tech" value="${esc(r.signal_tech || '')}" placeholder="contato técnico" aria-label="Contato técnico">
          </td>
          <td class="stack"><select data-f="signal_test" aria-label="Status do teste">${opts(['nao_testado', 'ok', 'problema'], r.signal_test)}</select>
            <input data-f="signal_notes" value="${esc(r.signal_notes || '')}" placeholder="observação" aria-label="Observação"></td>
          <td><button class="btn primary" data-ssave type="button">Salvar</button></td>
        </tr>`).join('')}</tbody></table>` : '<p class="dim">Nenhum local aberto neste jogo.</p>'}
    </div>`;
    $('#sig-m').addEventListener('change', (e) => { sigMatch = Number(e.target.value); guard(signalsView); });
    view.querySelectorAll('[data-ssave]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const tr = b.closest('tr'), body = {};
      tr.querySelectorAll('[data-f]').forEach((el) => { body[el.dataset.f] = el.value; });
      await api('/api/admin/screenings/' + tr.dataset.id + '/signal', { method: 'PATCH', body });
      say('Sinal salvo.'); await signalsView();
    })));
  }

  // Transmissão: QR de /perto por frente (SVG e PNG) e endereço do overlay.
  async function broadcastView() {
    const cfg = await M.config();
    const fronts = Object.keys(cfg.frentes);
    view.innerHTML = `<div class="stack">
      <h2>QR "Ache o local mais perto"</h2>
      <div class="qr-dl">${fronts.map((f) => {
        const url = `${cfg.public_url}/perto?frente=${f}`;
        return `<div class="card stack" data-front="${f}" data-url="${esc(url)}"><b>${esc(cfg.frentes[f].nome)}</b><div class="qr">${QR.toSvg(url, { border: 4 })}</div>
          <p class="small"><code>${esc(url)}</code></p>
          <div class="row"><button class="btn ghost" type="button" data-svg>Baixar SVG</button><button class="btn ghost" type="button" data-png>Baixar PNG</button></div></div>`;
      }).join('')}</div>
      <h2>Overlay</h2>
      <p><code>${esc(cfg.public_url)}/overlay</code></p>
      <table><thead><tr><th>Parâmetro</th><th>Valores</th><th>Efeito</th></tr></thead><tbody>
        <tr><td><code>frente</code></td><td>${fronts.map(esc).join(' | ')}</td><td>Jogos, locais e cores da frente (padrão: a última usada no navegador, ou esports)</td></tr>
        <tr><td><code>jogo</code></td><td>id do jogo</td><td>Fixa um jogo (padrão: o próximo da frente)</td></tr>
        <tr><td><code>lado</code></td><td>dir | esq</td><td>Lado do painel de números</td></tr>
        <tr><td><code>qr</code></td><td>1</td><td>Mostra o QR de /perto com a chamada "Ache o local mais perto"</td></tr>
      </tbody></table>
      <p class="small dim">Exemplo: <code>${esc(cfg.public_url)}/overlay?frente=esports&amp;lado=dir&amp;qr=1</code></p></div>`;
    const download = (name, href) => { const a = document.createElement('a'); a.href = href; a.download = name; document.body.append(a); a.click(); a.remove(); };
    view.querySelectorAll('[data-front]').forEach((card) => {
      const svg = QR.toSvg(card.dataset.url, { border: 4 });
      const svgUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      const name = `qr-perto-${card.dataset.front}`;
      card.querySelector('[data-svg]').addEventListener('click', () => download(name + '.svg', svgUrl));
      card.querySelector('[data-png]').addEventListener('click', () => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas'); c.width = c.height = 1024;
          const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 1024, 1024); ctx.drawImage(img, 0, 0, 1024, 1024);
          download(name + '.png', c.toDataURL('image/png'));
        };
        img.src = svgUrl;
      });
    });
  }

  // Saúde: o que precisa de ação, com link para a aba certa. As contagens também vão para o rótulo das abas.
  const TAB_NAME = () => Object.fromEntries([...document.querySelectorAll('[data-tab]')].map((b) => [b.dataset.tab, b.dataset.label]));
  async function refreshCounts(h) {
    h = h || await api('/api/admin/health').catch(() => null);
    if (!h) return;
    document.querySelectorAll('[data-tab]').forEach((b) => {
      const n = b.dataset.tab === 'saude' ? h.total : h.tabs[b.dataset.tab] || 0;
      b.querySelector('.cnt').textContent = n ? ` (${n})` : '';
    });
    return h;
  }
  async function healthView() {
    const h = await refreshCounts(await api('/api/admin/health'));
    const names = TAB_NAME();
    const todo = h.items.filter((i) => i.count), ok = h.items.filter((i) => !i.count);
    view.innerHTML = `<div class="stack health">
      <h2>${todo.length ? M.plural(h.total, 'pendência', 'pendências') : 'Tudo em dia'}</h2>
      ${todo.length ? `<ul class="card">${todo.map((i) => `<li><span><b>${i.count}</b> · ${esc(i.label)}<br><span class="small dim">${esc(i.sample.join(' · '))}${i.count > i.sample.length ? ' …' : ''}</span></span>
        <button class="btn ghost" type="button" data-go="${esc(i.tab)}">Abrir ${esc(names[i.tab] || i.tab)}</button></li>`).join('')}</ul>` : ''}
      <details><summary>Itens sem pendência (${ok.length})</summary><ul class="small dim">${ok.map((i) => `<li>${esc(i.label)}</li>`).join('')}</ul></details>
    </div>`;
    view.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.go; render(); }));
  }

  const PHOTO_ST = ['pendente', 'aprovada', 'recusada'];
  let photoSt = 'pendente';
  async function photosView() {
    const list = await api('/api/admin/photos' + (photoSt ? '?status=' + photoSt : ''));
    view.innerHTML = `<div class="stack">
      <div class="seg" role="group" aria-label="Status">${[...PHOTO_ST, ''].map((x) => `<button class="btn ghost" type="button" data-st="${x}" aria-pressed="${x === photoSt}">${x || 'todas'}</button>`).join('')}</div>
      ${list.length ? `<div class="gallery">${list.map((p) => `<figure data-id="${p.id}"><a href="${esc(p.url)}" target="_blank"><img src="${esc(p.url)}" alt="Foto ${p.id}" loading="lazy"></a>
        <figcaption class="small stack" style="display:block"><b>${esc(p.venue)}</b><br>${esc(M.matchLabel(p))}<br>${esc(p.fan_name)} · ${esc(new Date(p.created_at).toLocaleString('pt-BR'))}<br>
          <span class="tag">${esc(p.status)}</span>${p.reports_open ? ` <span class="tag live">${M.plural(p.reports_open, 'denúncia', 'denúncias')}</span>` : ''}
          <div class="row">${p.status !== 'aprovada' ? '<button class="btn primary" type="button" data-mod="aprovada">Aprovar</button>' : ''}
          ${p.status !== 'recusada' ? '<button class="btn ghost" type="button" data-mod="recusada">Recusar</button>' : ''}
          <button class="btn danger" type="button" data-del>Apagar</button></div></figcaption></figure>`).join('')}</div>` : '<p class="dim">Nenhuma foto aqui.</p>'}
    </div>`;
    view.querySelectorAll('[data-st]').forEach((b) => b.addEventListener('click', () => { photoSt = b.dataset.st; guard(photosView); }));
    view.querySelectorAll('[data-mod]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      await api('/api/admin/photos/' + b.closest('figure').dataset.id, { method: 'PATCH', body: { status: b.dataset.mod } });
      await photosView(); refreshCounts();
    })));
    view.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      if (!confirm('Apagar a foto e o arquivo? Não dá para desfazer.')) return;
      await api('/api/admin/photos/' + b.closest('figure').dataset.id, { method: 'DELETE', body: {} });
      await photosView(); refreshCounts();
    })));
  }

  async function caravansView() {
    const list = await api('/api/admin/caravans');
    view.innerHTML = `<div class="stack"><p class="small dim">${esc(M.tx('caravan_notice'))}</p>
      ${list.length ? `<table><thead><tr><th>Caravana</th><th>Organização</th><th>Status</th></tr></thead><tbody>${list.map((k) => `
        <tr data-id="${k.id}"><td><b>${esc(k.city)}/${esc(k.uf)} → ${esc(k.destination)}</b><br><span class="small dim">${esc(k.front)} · saída ${esc(new Date(k.departure_at).toLocaleString('pt-BR'))} · ${esc(k.departure_point)}
          ${k.seats ? ' · ' + M.plural(k.seats, 'vaga', 'vagas') : ''}${k.opponent ? ' · ' + esc(M.matchLabel(k)) : ''}</span>${k.notes ? `<br><span class="small">${esc(k.notes)}</span>` : ''}</td>
          <td class="small">${esc(k.fan_name)}<br>${esc(k.fan_whatsapp)}${k.contact_public ? '<br><span class="tag accent">contato no site</span>' : ''}</td>
          <td class="stack"><select data-f="status" aria-label="Status">${opts(['pendente', 'aprovada', 'recusada', 'encerrada'], k.status)}</select>
            <button class="btn primary" type="button" data-csave>Salvar</button></td></tr>`).join('')}</tbody></table>` : '<p class="dim">Nenhuma caravana.</p>'}</div>`;
    view.querySelectorAll('[data-csave]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const tr = b.closest('tr');
      await api('/api/admin/caravans/' + tr.dataset.id, { method: 'PATCH', body: { status: tr.querySelector('[data-f="status"]').value } });
      say('Caravana salva.'); await caravansView(); refreshCounts();
    })));
  }

  // Lote 5B: fila de denúncias (agrupadas por item), tópico/enquete da organização e limites do fórum.
  const FORUM_LIMITS = [['forum_new_account_hours', 'Horas em que a conta conta como nova'], ['forum_new_topics_day', 'Tópicos por dia (conta nova)'],
    ['forum_new_replies_day', 'Respostas por dia (conta nova)'], ['forum_topics_day', 'Tópicos por dia'], ['forum_replies_day', 'Respostas por dia'],
    ['forum_interval_s', 'Segundos entre posts do mesmo torcedor'], ['forum_dup_minutes', 'Minutos em que texto repetido é recusado'],
    ['forum_reports_to_hide', 'Denúncias de pessoas diferentes para ir à análise'], ['forum_minors_can_post', 'Menor de idade pode escrever (1 = sim, 0 = não)']];
  async function forumView() {
    const d = await api('/api/admin/forum');
    const reasonLabel = (id) => (d.report_reasons.find((r) => r.id === id) || {}).label || id;
    const matches = await api('/api/admin/matches').catch(() => []);
    const cfg = await M.config();
    view.innerHTML = `<div class="stack">
      <h2>Fila</h2>
      ${d.items.length ? d.items.map((i) => `<div class="card stack" data-type="${i.type}" data-id="${i.id}" data-fan="${i.author ? i.author.fan_id : ''}">
        <p class="small dim">${i.type === 'topic' ? 'Tópico' : 'Resposta'} #${i.id} · <a href="/forum/t/${i.topic_id}" target="_blank">${esc(i.topic_title || 'tópico #' + i.topic_id)}</a> · <span class="tag">${esc({ analise: 'em análise', visivel: 'visível', oculto: 'oculto', apagado: 'apagado' }[i.status] || i.status)}</span>
          · ${esc(new Date(i.created_at).toLocaleString('pt-BR'))}</p>
        ${i.title ? `<p><b>${esc(i.title)}</b></p>` : ''}<p>${M.textHtml(i.body || '')}</p>
        <p class="small">${i.by_org ? 'Organização' : i.author ? `${esc(i.author.name)} · ${esc(i.author.phone)}` : 'Autor removido'}</p>
        <p class="small">${M.plural(i.reports, 'denúncia', 'denúncias')}${i.reasons.length ? ': ' + i.reasons.map((r) => `${esc(reasonLabel(r.reason))} (${r.n})`).join(', ') : ''}</p>
        <div class="row"><button class="btn ghost" type="button" data-st="visivel">Manter</button><button class="btn ghost" type="button" data-st="oculto">Ocultar</button>
          <button class="btn danger" type="button" data-st="apagado">Apagar</button>${i.author ? '<button class="btn danger" type="button" data-ban>Suspender autor por 7 dias</button>' : ''}</div></div>`).join('')
        : '<p class="dim">Nada na fila.</p>'}
      ${d.bans.length ? `<h3>Suspensões em vigor</h3><ul>${d.bans.map((b) => `<li>${esc(b.name)} até ${esc(new Date(b.until).toLocaleString('pt-BR'))}${b.reason ? ' · ' + esc(b.reason) : ''}
        <button class="btn ghost" type="button" data-unban="${b.id}">Retirar</button></li>`).join('')}</ul>` : ''}
      <h2>Novo tópico da organização</h2>
      <form class="card stack" id="forg">
        <div class="row"><label>Frente<select name="frente">${Object.entries(cfg.frentes).map(([f, x]) => `<option value="${f}">${esc(x.nome)}</option>`).join('')}</select></label>
          <label>Assunto<select name="tag">${d.tags.map((t) => `<option value="${esc(t.id)}">${esc(t.label)}</option>`).join('')}</select></label>
          <label>Jogo (opcional)<select name="match_id"><option value="">Nenhum</option>${matches.map((m) => `<option value="${m.id}">${esc(M.matchLabel(m))} · ${esc(M.fmtDate(m.start_utc))}</option>`).join('')}</select></label></div>
        <label>Título<input name="title" required minlength="5" maxlength="90"></label>
        <label>Texto<textarea name="body" required rows="4" maxlength="2000"></textarea></label>
        <div class="row" style="gap:.5rem 1.5rem"><label class="check"><input type="checkbox" name="pinned"><span>Fixar</span></label><label class="check"><input type="checkbox" name="locked"><span>Trancar</span></label>
          <label class="check"><input type="checkbox" name="poll"><span>Enquete</span></label></div>
        <div class="stack" id="poll-fields" hidden>
          <label>Opções (uma por linha, de 2 a 8)<textarea name="options" rows="4"></textarea></label>
          <label>Fecha em (opcional)<input type="datetime-local" name="closes_at"></label>
        </div>
        <button class="btn primary" type="submit">Publicar</button>
      </form>
      <h2>Limites</h2>
      <form class="card stack" id="flim">
        ${FORUM_LIMITS.map(([k, l]) => `<label>${esc(l)}<input type="number" name="${k}" min="0" value="${d.settings[k]}"></label>`).join('')}
        <button class="btn ghost" type="submit">Salvar limites</button>
      </form></div>`;
    view.querySelectorAll('[data-st]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const c = b.closest('[data-type]');
      if (b.dataset.st === 'apagado' && !confirm('Apagar o texto deste item?')) return;
      await api(`/api/admin/forum/${c.dataset.type === 'topic' ? 'topics' : 'replies'}/${c.dataset.id}`, { method: 'PUT', body: { status: b.dataset.st } });
      say('Item atualizado.'); await forumView(); refreshCounts();
    })));
    view.querySelectorAll('[data-ban]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const c = b.closest('[data-type]');
      await api('/api/admin/forum/bans', { method: 'POST', body: { fan_id: Number(c.dataset.fan), days: 7, reason: `${c.dataset.type} #${c.dataset.id}` } });
      say('Autor suspenso por 7 dias.'); await forumView();
    })));
    view.querySelectorAll('[data-unban]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      await api('/api/admin/forum/bans/' + b.dataset.unban, { method: 'DELETE', body: {} });
      say('Suspensão retirada.'); await forumView();
    })));
    const fo = $('#forg');
    fo.poll.addEventListener('change', () => { $('#poll-fields').hidden = !fo.poll.checked; });
    fo.addEventListener('submit', (e) => { e.preventDefault(); guard(async () => {
      const body = { frente: fo.frente.value, tag: fo.tag.value, title: fo.title.value, body: fo.body.value, match_id: fo.match_id.value || undefined,
        pinned: fo.pinned.checked, locked: fo.locked.checked };
      if (fo.poll.checked) Object.assign(body, { kind: 'enquete', options: fo.options.value.split('\n').map((x) => x.trim()).filter(Boolean),
        closes_at: fo.closes_at.value ? new Date(fo.closes_at.value).toISOString() : undefined });
      const r = await api('/api/admin/forum/topics', { method: 'POST', body });
      say(r.masked ? 'Publicado. Tiramos telefone, e-mail ou link de grupo do texto.' : 'Publicado.'); await forumView();
    }); });
    $('#flim').addEventListener('submit', (e) => { e.preventDefault(); guard(async () => {
      const fd = new FormData(e.target);
      await api('/api/admin/forum/settings', { method: 'PUT', body: Object.fromEntries(FORUM_LIMITS.map(([k]) => [k, Number(fd.get(k))])) });
      say('Limites salvos.');
    }); });
  }

  // ---------- Lote 6A: {coletivos} ----------
  async function torcidasView() {
    const [reqs, list] = await Promise.all([api('/api/admin/torcidas/solicitacoes'), api('/api/admin/torcidas')]);
    const C = M.t('coletivo'), low = C.toLowerCase();
    const REQ = (i) => ({ efetivos: `${M.memberLabel('efetivo')}/${M.memberLabel('assiduo')}`, capitaes: M.t('lideres'), comandante: M.t('comandante') }[i.key]);
    const B = M.t('braco');
    // Lote 6A, ajuste: pedido de Discord (admin cria o canal à mão e cola o link) e de braço (depois do aceite da mãe).
    const TO = M.t('toca_oficial');
    const reqTitle = (r) => ({ sede: `Troca de ${esc(TO)} · ${esc(r.collective_name || '')}`, discord: `Canal no Discord · ${esc(r.collective_name || '')}`,
      braco: `Pedido de ${esc(B.toLowerCase())} · ${esc(r.collective_name || '')}` }[r.kind] || esc(r.payload.name));
    const reqExtra = (r) => {
      const p = r.payload;
      if (r.kind === 'discord') return `Criar o canal no Discord e colar o link para concluir.<br><input data-req-discord placeholder="https://discord.gg/..." aria-label="Link do canal">`;
      return `${esc(B)} da ${esc(p.parent_name || '')}${p.message ? `<br>${esc(p.message)}` : ''}<br>${p.parent_accepted_at
        ? `<span class="tag accent">a ${esc(M.t('organizada'))} aceitou</span>` : `<span class="tag">aguardando a ${esc(M.t('organizada'))} aceitar</span>`}`;
    };
    const reqRow = (r) => {
      const p = r.payload;
      if (r.kind === 'discord' || r.kind === 'braco') return `<tr data-req="${r.id}"><td><b>${reqTitle(r)}</b><br><span class="small dim">${esc(new Date(r.created_at).toLocaleString('pt-BR'))}</span></td>
        <td class="small">${reqExtra(r)}</td>
        <td class="stack"><button class="btn primary" type="button" data-decide="aprovado"${r.kind === 'braco' && !p.parent_accepted_at ? ' disabled' : ''}>${r.kind === 'discord' ? 'Concluir' : 'Aprovar'}</button>
          <button class="btn danger" type="button" data-decide="recusado">Recusar</button></td></tr>`;
      return `<tr data-req="${r.id}"><td><b>${reqTitle(r)}</b><br><span class="small dim">${esc(new Date(r.created_at).toLocaleString('pt-BR'))}</span></td>
        <td class="small">${r.kind === 'sede' ? `Nova ${esc(TO)}: ${esc(p.venue_name || `sem ${TO}`)}` : `${esc(p.city || '')}/${esc(p.uf || '')} · ~${p.members} pessoas · ${esc(p.where)}<br>
          ${esc(p.responsible.name)} · ${esc(p.responsible.whatsapp)}${p.social ? `<br><a href="${esc(p.social)}" target="_blank" rel="noopener noreferrer nofollow">${esc(p.social)}</a>` : ''}${p.message ? `<br>${esc(p.message)}` : ''}`}</td>
        <td class="stack">${r.kind === 'entrada' ? `<label class="check small"><input type="checkbox" data-req-org><span>Já é ${esc(M.t('organizada'))}</span></label>` : ''}
          <button class="btn primary" type="button" data-decide="aprovado">Aprovar</button><button class="btn danger" type="button" data-decide="recusado">Recusar</button></td></tr>`;
    };
    const row = (c) => `<tr data-id="${c.id}" data-st="${esc(c.status)}" data-gp="${c.groups_pending}"><td><b>${esc(c.name)}</b>${c.is_demo ? ' <span class="tag">exemplo</span>' : ''} ${M.organizadaTag(c)}
        ${c.parent ? `<span class="tag">${esc(B)} da ${esc(c.parent.name)}</span>` : ''}${c.branches ? `<span class="tag">${M.plural(c.branches, M.t('braco').toLowerCase(), M.t('bracos').toLowerCase())}</span>` : ''}<br>
        <span class="small dim">${esc({ estadual: 'De um estado', nacional: 'Nacional', internacional: 'Internacional' }[c.scope] || c.scope)} · ${esc(c.city || '')}/${esc(c.uf || '')}${c.country && c.country !== 'BR' ? ' · ' + esc(M.countryName(c.country)) : ''} · ${esc(c.source)} · ${esc(c.level.nome || '')} · ${M.plural(c.counts.total, 'membro', 'membros')} (${c.counts.officials} oficiais, ${c.counts.efetivo + c.counts.assiduo} ${esc(M.memberLabel('efetivo'))}/${esc(M.memberLabel('assiduo'))})
        ${c.declared_members != null ? ` · declarados: ${c.declared_members}` : ''}<br>${c.seat ? M.seatText(c.seat, false) : `Sem ${esc(TO)}`} · ${M.atuacaoTags(c.fronts)}</span>
        <br><span class="small">Requisitos: ${c.requirements.items.map((i) => `${esc(REQ(i))} ${i.have}/${i.need}`).join(' · ')}${c.requirements.all_done ? ' <span class="tag accent">requisitos cumpridos</span>' : ''}</span>
        ${c.games.length ? `<br><span class="small">Jogos: ${esc(c.games.join(', '))}</span>` : ''}
        ${c.groups_pending ? `<br><span class="tag live">${M.plural(c.groups_pending, 'grupo de WhatsApp pendente', 'grupos de WhatsApp pendentes')}</span> <a class="small" href="#" data-goto-groups>ver na aba Grupos</a>` : ''}
        ${c.discord_hint ? `<br><span class="small">${esc(M.tx('torcida_discord_hint'))}</span>` : ''}
        <details data-members><summary>Membros</summary><div class="small">carregando…</div></details></td>
      <td class="small">${c.captains.map((k) => `<div data-cap="${k.id}" style="margin-bottom:.5rem">${esc(k.name)} · ${esc(k.whatsapp)} <span class="tag">${esc(M.roleLabel(k.role))}</span>${k.leader ? ' <span class="tag accent">responde</span>' : ''}
          ${k.link_at ? `<br><span class="dim">link desde ${esc(new Date(k.link_at).toLocaleString('pt-BR'))}</span>` : ''}<br>
          <button class="btn ghost" type="button" data-cap-link>${k.link_at ? 'Novo link' : 'Gerar link'}</button>${k.link_at ? '<button class="btn ghost" type="button" data-cap-revoke>Revogar</button>' : ''}
          ${k.leader ? '' : '<button class="btn ghost" type="button" data-cap-lead>Responde</button>'}<button class="btn danger" type="button" data-cap-del>Remover</button></div>`).join('')}
        <p class="dim">Cota: ${c.quota.used}/${c.quota.max}${c.quota.missing_members ? ` (${M.falta(c.quota.missing_members)} ${c.quota.missing_members})` : ''}</p>
        <input data-cn placeholder="Nome" maxlength="80" aria-label="Nome"><input data-cw placeholder="WhatsApp" inputmode="tel" aria-label="WhatsApp">
        <button class="btn ghost" type="button" data-cap-add>${esc(M.fill('Incluir {lider}'))}</button></td>
      <td class="stack" style="min-width:14rem">
        <select data-f="status" aria-label="Status">${opts(['pendente', 'aprovado', 'recusado', 'pausado'], c.status)}</select>
        <label class="check small"><input type="checkbox" data-org ${c.organizada ? 'checked' : ''}><span>${esc(M.t('organizada'))}</span></label>
        <input data-f="name" value="${esc(c.name)}" maxlength="60" aria-label="Nome">
        <input data-f="seat" value="${esc(c.seat?.slug || '')}" placeholder="${esc(TO)} (slug do local; vazio = sem ${esc(TO)})" aria-label="${esc(TO)}">
        <input data-f="tags" value="${esc(c.tags.join(', '))}" placeholder="Tags (só ${esc(M.t('organizada'))})" aria-label="Tags">
        <input data-f="discord_url" value="${esc(c.discord_url || '')}" placeholder="https://discord.gg/..." aria-label="Discord">
        <input data-f="parent" value="${esc(c.parent?.slug || '')}" placeholder="${esc(B)} de (slug da ${esc(M.t('organizada'))}; vazio = nenhum)" aria-label="${esc(B)} de">
        <input data-f="group_id" value="${esc(c.group_id ?? '')}" placeholder="Grupo de WhatsApp (id ou slug)" aria-label="Grupo">
        <input data-f="declared_members" value="${esc(c.declared_members ?? '')}" type="number" min="0" placeholder="Membros declarados" aria-label="Membros declarados">
        ${M.atuacaoField(c.fronts)}
        <button class="btn primary" type="button" data-tsave>Salvar</button>
        ${c.status === 'aprovado' ? `<a class="small" href="/comunidade/${esc(c.slug)}" target="_blank">página pública</a>` : ''}
        ${c.organizada ? `<details data-page><summary class="btn ghost">Página</summary><div class="small">carregando…</div></details>` : ''}</td></tr>`;
    view.innerHTML = `<div class="stack">
      <h2>Solicitações</h2>
      ${reqs.length ? `<table><tbody>${reqs.map(reqRow).join('')}</tbody></table>` : '<p class="dim">Nenhuma solicitação pendente.</p>'}
      <details><summary class="btn ghost">${esc(M.fill('Nova {coletivo}'))}</summary>
        <form id="tnew" class="card stack" novalidate>
          <label>Nome<input name="name" maxlength="60"></label>
          <div class="row"><label>Cidade<input name="city"></label><label>UF<select name="uf">${M.ufOptions()}</select></label></div>
          <label>${esc(TO)} (slug do local, opcional)<input name="seat"></label>
          <label>Membros declarados (opcional)<input name="declared_members" type="number" min="0"></label>
          <label class="check"><input type="checkbox" name="organizada"><span>Já é ${esc(M.t('organizada'))}</span></label>
          <div class="row"><label>${esc(M.t('lider'))} (nome)<input name="cname"></label><label>WhatsApp<input name="cwhatsapp" inputmode="tel"></label></div>
          <div data-fronts></div>
          <button class="btn primary" type="submit">Criar</button></form></details>
      <h2>Eventos das ${esc(M.t('coletivos').toLowerCase())}</h2>
      <div id="tevents"><p class="dim">Carregando…</p></div>
      <h2>${esc(M.t('coletivos'))}</h2>
      ${list.length ? `<table><thead><tr><th>${esc(C)}</th><th>${esc(M.t('lideres'))}</th><th>Ações</th></tr></thead><tbody>${list.map(row).join('')}</tbody></table>` : `<p class="dim">Nenhuma ${esc(low)} ainda.</p>`}</div>`;
    view.querySelector('[data-fronts]').innerHTML = M.atuacaoField();
    const reload = async (t) => { if (t) say(t); await torcidasView(); refreshCounts(); };
    view.querySelectorAll('[data-goto-groups]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); tab = 'grupos'; render(); }));
    // Lote 6C: eventos criados pelos {lideres}. Pendente (lugar livre) espera aprovação; qualquer um pode ser ocultado.
    api('/api/admin/eventos').then((evs) => {
      const box = $('#tevents');
      if (!box) return;
      box.innerHTML = evs.length ? `<table><tbody>${evs.map((e) => `<tr data-ev="${e.id}"><td><b>${esc(e.title)}</b> <span class="tag">${esc(M.EVENT_KINDS[e.kind] || e.kind)}</span><br>
          <span class="small dim">${esc(e.collective_name)} · ${esc(new Date(e.starts_at).toLocaleString('pt-BR'))} · ${esc(e.venue_name || e.place_text || '')}${e.destination ? ' → ' + esc(e.destination) : ''}
          · ${esc([e.city, e.uf].filter(Boolean).join('/') || e.country)}${e.seats ? ' · ' + M.plural(e.seats, 'vaga', 'vagas') : ''} · criado por ${esc(e.captain_name || '-')}</span>${e.notes ? `<br><span class="small">${esc(e.notes)}</span>` : ''}${declHtml(e.partner_decl, 'data-evpdecl')}</td>
        <td class="stack"><select data-evst aria-label="Status">${opts(['pendente', 'publicado', 'oculto', 'cancelado'], e.status)}</select><button class="btn primary" type="button" data-evsave>Salvar</button></td></tr>`).join('')}</tbody></table>`
        : '<p class="dim">Nenhum evento.</p>';
      box.querySelectorAll('[data-evpdecl]').forEach((b) => b.addEventListener('click', () => guard(async () => {
        await api('/api/admin/eventos/' + b.closest('tr').dataset.ev + '/partner', { method: 'PATCH', body: { status: b.dataset.evpdecl } });
        await reload(b.dataset.evpdecl === 'aprovado' ? 'Parceiro do evento aprovado.' : 'Parceiro do evento recusado.');
      })));
      box.querySelectorAll('[data-evsave]').forEach((b) => b.addEventListener('click', () => guard(async () => {
        const tr = b.closest('tr');
        await api('/api/admin/eventos/' + tr.dataset.ev, { method: 'PATCH', body: { status: tr.querySelector('[data-evst]').value } });
        await reload('Evento salvo.');
      })));
    }).catch(() => {});
    view.querySelectorAll('[data-decide]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const tr = b.closest('tr');
      await api('/api/admin/torcidas/solicitacoes/' + tr.dataset.req, { method: 'PATCH', body: { status: b.dataset.decide, organizada: !!tr.querySelector('[data-req-org]')?.checked,
        discord_url: tr.querySelector('[data-req-discord]')?.value || undefined } });
      await reload('Solicitação decidida.');
    })));
    $('#tnew').addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      const f = e.target.elements;
      await api('/api/admin/torcidas', { method: 'POST', body: { name: f.name.value, city: f.city.value, uf: f.uf.value, seat: f.seat.value || null, declared_members: f.declared_members.value,
        organizada: f.organizada.checked, fronts: M.atuacaoFrom(e.target), captain: { name: f.cname.value, whatsapp: f.cwhatsapp.value } } });
      await reload(M.fill('{coletivo} criada.'));
    }));
    view.querySelectorAll('[data-tsave]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const tr = b.closest('tr'), body = {};
      tr.querySelectorAll('[data-f]').forEach((el) => { body[el.dataset.f] = el.value; });
      body.organizada = tr.querySelector('[data-org]').checked;
      body.fronts = M.atuacaoFrom(tr);
      body.seat = body.seat || null;
      body.tags = body.tags.split(',').map((t) => t.trim()).filter(Boolean);
      // Lote 6C: aprovar a {coletivo} pergunta se aprova junto os grupos de WhatsApp pendentes dela.
      const gp = Number(tr.dataset.gp || 0);
      if (body.status === 'aprovado' && tr.dataset.st !== 'aprovado' && gp) body.approve_groups = confirm(`Aprovar também ${gp === 1 ? 'o grupo de WhatsApp pendente' : `os ${gp} grupos de WhatsApp pendentes`} desta ${low}?`);
      await api('/api/admin/torcidas/' + tr.dataset.id, { method: 'PATCH', body });
      await reload('Salvo.');
    })));
    const capBtn = (sel, fn) => view.querySelectorAll(sel).forEach((b) => b.addEventListener('click', () => guard(() => fn(b.closest('[data-cap]').dataset.cap, b.closest('tr').dataset.id, b))));
    capBtn('[data-cap-link]', async (cid, _, b) => {
      const r = await api(`/api/admin/torcidas/capitaes/${cid}/link`, { method: 'POST', body: {} });
      b.insertAdjacentHTML('afterend', `<br><input readonly value="${esc(r.url)}" aria-label="Link" style="width:100%">`);
    });
    capBtn('[data-cap-revoke]', async (cid) => { await api(`/api/admin/torcidas/capitaes/${cid}/link`, { method: 'DELETE', body: {} }); await reload('Link revogado.'); });
    capBtn('[data-cap-del]', async (cid) => { if (!confirm(M.fill('Remover este {lider}?'))) return; await api(`/api/admin/torcidas/capitaes/${cid}`, { method: 'DELETE', body: {} }); await reload('Removido.'); });
    capBtn('[data-cap-lead]', async (cid, id) => { await api('/api/admin/torcidas/' + id, { method: 'PATCH', body: { leader_captain_id: Number(cid) } }); await reload('Salvo.'); });
    view.querySelectorAll('[data-cap-add]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const td = b.closest('td');
      await api(`/api/admin/torcidas/${b.closest('tr').dataset.id}/capitaes`, { method: 'POST', body: { name: td.querySelector('[data-cn]').value, whatsapp: td.querySelector('[data-cw]').value } });
      await reload('Incluído.');
    })));
    // Ajuste 2: página da {organizada}: lema, apresentação e redes editáveis; avisos e feitos com Ocultar/Reexibir.
    const SOC = ['instagram', 'x', 'tiktok', 'youtube', 'twitch', 'facebook'];
    const pageItems = (kind, list, txt) => list.length ? `<ul>${list.map((i) => `<li data-item="${i.id}">${txt(i)} ${i.status === 'oculto' ? '<span class="tag">oculto</span>' : ''}
      <button class="btn ghost" type="button" data-istatus="${kind}" data-to="${i.status === 'oculto' ? 'visivel' : 'oculto'}">${i.status === 'oculto' ? 'Reexibir' : 'Ocultar'}</button></li>`).join('')}</ul>` : '<p class="dim">Nada.</p>';
    async function loadPage(d) {
      const id = d.closest('tr').dataset.id;
      const pg = await api(`/api/admin/torcidas/${id}/pagina`);
      d.querySelector('div').innerHTML = `<form data-pgf class="stack" novalidate>
          <label>Lema<input name="motto" maxlength="80" value="${esc(pg.motto || '')}"></label>
          <label>Apresentação<textarea name="about" maxlength="600" rows="4">${esc(pg.about || '')}</textarea></label>
          ${SOC.map((k) => `<label>${esc(k)}<input name="so_${k}" maxlength="300" value="${esc(pg.socials[k] || '')}"></label>`).join('')}
          <button class="btn ghost" type="submit">Salvar página</button></form>
        <h4>Avisos</h4>${pageItems('avisos', pg.posts, (p) => `${M.textHtml(p.body)} <span class="dim">· ${esc(new Date(p.created_at).toLocaleString('pt-BR'))}</span>`)}
        <h4>Feitos</h4>${pageItems('feitos', pg.feats, (f) => `<b>${esc(f.title)}</b> <span class="dim">· ${esc(f.month)}</span>`)}`;
      d.querySelector('[data-pgf]').addEventListener('submit', (e) => guard(async () => {
        e.preventDefault();
        const f = e.target.elements;
        await api(`/api/admin/torcidas/${id}/pagina`, { method: 'PATCH', body: { motto: f.motto.value, about: f.about.value,
          socials: Object.fromEntries(SOC.map((k) => [k, f['so_' + k].value.trim()]).filter(([, v]) => v)) } });
        say('Página salva.'); await loadPage(d);
      }));
      d.querySelectorAll('[data-istatus]').forEach((b) => b.addEventListener('click', () => guard(async () => {
        await api(`/api/admin/torcidas/${b.dataset.istatus}/${b.closest('li').dataset.item}`, { method: 'PATCH', body: { status: b.dataset.to } });
        await loadPage(d);
      })));
    }
    view.querySelectorAll('[data-page]').forEach((d) => d.addEventListener('toggle', () => guard(async () => {
      if (!d.open || d.dataset.loaded) return;
      d.dataset.loaded = '1';
      await loadPage(d);
    })));
    view.querySelectorAll('[data-members]').forEach((d) => d.addEventListener('toggle', () => guard(async () => {
      if (!d.open || d.dataset.loaded) return;
      const id = d.closest('tr').dataset.id;
      const ms = await api(`/api/admin/torcidas/${id}/membros`);
      d.dataset.loaded = '1';
      d.querySelector('div').innerHTML = ms.length ? `<ul>${ms.map((m) => `<li>${esc(m.name)} · ${esc(m.phone)} · ${esc(M.memberLabel(m.status))}${m.official ? ' <span class="tag accent">oficial</span>'
        : ` <button class="btn ghost" type="button" data-off="${m.fan_id}">Tornar oficial aqui</button>`}</li>`).join('')}</ul>` : 'Sem membros.';
      d.querySelectorAll('[data-off]').forEach((b) => b.addEventListener('click', () => guard(async () => {
        await api(`/api/admin/torcidas/${id}/oficial`, { method: 'PUT', body: { fan_id: Number(b.dataset.off) } });
        await reload('Oficial trocada.');
      })));
    })));
  }

  // ---------- Lote 6D: página inicial (fotos e vídeo com autorização de uso de imagem; ordenar e remover) ----------
  const readFile = (file) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error('Não foi possível ler o arquivo')); r.readAsDataURL(file); });
  // Lote 6G: mídia por frente (a de uma frente não aparece na outra). A escolha da frente fica nesta aba.
  let lmFront = 'esports';
  async function landingView() {
    const d = await api('/api/admin/landing');
    const fr = (await M.config()).frentes;
    const mine = d.items.filter((x) => (x.front || 'esports') === lmFront);
    const fotos = mine.filter((x) => x.kind === 'foto'), video = mine.find((x) => x.kind === 'video');
    view.innerHTML = `<div class="stack">
      <div class="seg" role="group" aria-label="Frente">${Object.keys(fr).map((f) => `<button class="btn ghost" type="button" data-lm-front="${f}" aria-pressed="${f === lmFront}">${esc(fr[f].nome)}</button>`).join('')}</div>
      <p class="small dim">Só fotos e vídeo REAIS de watch party/torcida, com autorização de uso de imagem das pessoas. Sem nada enviado, a página usa a textura da marca e as fotos aprovadas do mural.
        Fotos: JPG ou WebP até 2 MB (até ${d.max_fotos}). Vídeo: MP4 até 15 MB, sem som (toca mudo, em loop), com capa opcional.</p>
      <form id="lm-new" class="card stack" novalidate><h2>Enviar</h2>
        <div class="row"><label><input type="radio" name="kind" value="foto" checked> Foto</label><label><input type="radio" name="kind" value="video"> Vídeo</label></div>
        <label>Arquivo<input type="file" name="file" accept="image/jpeg,image/webp,video/mp4" required></label>
        <label data-poster hidden>Capa do vídeo (JPG ou WebP, opcional)<input type="file" name="poster" accept="image/jpeg,image/webp"></label>
        <label>Legenda (opcional)<input name="caption" maxlength="140"></label>
        <label>Crédito (opcional)<input name="credit" maxlength="80" placeholder="Nome de quem fotografou"></label>
        <label class="check"><input type="checkbox" name="authorized"><span>Tenho autorização de uso de imagem das pessoas</span></label>
        <button class="btn primary" type="submit">Enviar</button>
      </form>
      <h2>Vídeo do topo</h2>
      ${video ? `<div class="card row" data-lm="${video.id}"><video src="${esc(video.url)}"${video.poster ? ` poster="${esc(video.poster)}"` : ''} muted playsinline style="width:12rem"></video>
        <span class="small" style="flex:1">${esc(video.caption)}${video.credit ? ' · ' + esc(video.credit) : ''}</span><button class="btn danger" type="button" data-lm-del>Remover</button></div>` : '<p class="dim">Nenhum vídeo.</p>'}
      <h2>Fotos (${fotos.length}/${d.max_fotos})</h2>
      ${fotos.length ? `<ol class="plain stack">${fotos.map((f, i) => `<li class="card row" data-lm="${f.id}"><img src="${esc(f.url)}" alt="" style="width:8rem;height:5rem;object-fit:cover">
        <span class="stack" style="flex:1 1 12rem"><input data-cap value="${esc(f.caption)}" maxlength="140" placeholder="Legenda" aria-label="Legenda"><input data-cred value="${esc(f.credit)}" maxlength="80" placeholder="Crédito" aria-label="Crédito"></span>
        <button class="btn ghost" type="button" data-lm-save>Salvar</button>
        <button class="btn ghost" type="button" data-lm-up ${i ? '' : 'disabled'} aria-label="Subir">↑</button><button class="btn ghost" type="button" data-lm-down ${i < fotos.length - 1 ? '' : 'disabled'} aria-label="Descer">↓</button>
        <button class="btn danger" type="button" data-lm-del>Remover</button></li>`).join('')}</ol>` : '<p class="dim">Nenhuma foto.</p>'}
    </div>`;
    view.querySelectorAll('[data-lm-front]').forEach((b) => b.addEventListener('click', () => { lmFront = b.dataset.lmFront; landingView(); }));
    const f = $('#lm-new');
    f.querySelectorAll('input[name="kind"]').forEach((r) => r.addEventListener('change', () => { f.querySelector('[data-poster]').hidden = f.kind.value !== 'video'; }));
    f.addEventListener('submit', (e) => guard(async () => {
      e.preventDefault();
      if (!f.authorized.checked) throw new Error('Marque "Tenho autorização de uso de imagem das pessoas".');
      const file = f.file.files[0];
      if (!file) throw new Error('Escolha o arquivo.');
      if (f.kind.value === 'video' && file.size > 15e6) throw new Error('Vídeo maior que 15 MB.');
      if (f.kind.value === 'foto' && file.size > 2e6) throw new Error('Foto maior que 2 MB.');
      say('Enviando…');
      await api('/api/admin/landing', { method: 'POST', body: { kind: f.kind.value, data: await readFile(file), poster: f.poster.files[0] ? await readFile(f.poster.files[0]) : undefined,
        caption: f.caption.value, credit: f.credit.value, authorized: true, front: lmFront } });
      say('Enviado.'); await landingView();
    }));
    const ids = fotos.map((x) => x.id).concat(video ? [video.id] : []);
    const move = (id, d) => { const i = ids.indexOf(id), j = i + d; [ids[i], ids[j]] = [ids[j], ids[i]]; return ids; };
    view.querySelectorAll('[data-lm-up],[data-lm-down]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      await api('/api/admin/landing/order', { method: 'PUT', body: { ids: move(Number(b.closest('[data-lm]').dataset.lm), b.hasAttribute('data-lm-up') ? -1 : 1) } });
      await landingView();
    })));
    view.querySelectorAll('[data-lm-save]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      const li = b.closest('[data-lm]');
      await api('/api/admin/landing/' + li.dataset.lm, { method: 'PATCH', body: { caption: li.querySelector('[data-cap]').value, credit: li.querySelector('[data-cred]').value } });
      say('Salvo.');
    })));
    view.querySelectorAll('[data-lm-del]').forEach((b) => b.addEventListener('click', () => guard(async () => {
      if (!confirm('Remover esta mídia da página inicial?')) return;
      await api('/api/admin/landing/' + b.closest('[data-lm]').dataset.lm, { method: 'DELETE', body: {} });
      say('Removido.'); await landingView();
    })));
  }

  async function logView() {
    const rows = await api('/api/admin/log');
    view.innerHTML = `<table><thead><tr><th>Quando</th><th>Quem</th><th>Ação</th><th>Alvo</th><th>Detalhes</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td class="small">${esc(new Date(r.at).toLocaleString('pt-BR'))}</td><td>${esc(r.actor)}</td><td>${esc(r.action)}</td><td>${esc(r.target ?? '')}</td><td class="small">${esc(r.details ?? '')}</td></tr>`).join('')}</tbody></table>`;
  }

  async function render() {
    document.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    await guard(async () => {
      if (tab !== 'saude') refreshCounts();
      if (tab === 'saude') return healthView();
      if (tab === 'fotos') return photosView();
      if (tab === 'caravanas') return caravansView();
      if (tab === 'fila') return venuesTable('pendente');
      if (tab === 'locais') return venuesTable(null);
      if (tab === 'jogos') return matchesView();
      if (tab === 'numeros') return numbersView();
      if (tab === 'pontos') return pointsView();
      if (tab === 'grupos') return groupsView();
      if (tab === 'apoios') return apoiosView();
      if (tab === 'indicacoes') return indicacoesView();
      if (tab === 'atendimento') return atendimentoView();
      if (tab === 'torcedores') return torcedoresView();
      if (tab === 'torcidas') return torcidasView();
      if (tab === 'sinais') return signalsView();
      if (tab === 'log') return logView();
      if (tab === 'transmissao') return broadcastView();
      if (tab === 'temporadas') return seasonsView();
      if (tab === 'sorteios') return rafflesView();
      if (tab === 'premios') return premiosView();
      if (tab === 'conversao') return cashView();
      if (tab === 'cards') return cardsView();
      if (tab === 'forum') return forumView();
      if (tab === 'inicio') return landingView();
      view.innerHTML = `<div class="row"><a class="btn" href="/api/admin/export/rsvps.csv">Confirmações (CSV)</a><a class="btn" href="/api/admin/export/venues.csv">Locais (CSV)</a><a class="btn" href="/api/admin/export/points.csv">Pontos (CSV)</a><a class="btn" href="/api/admin/export/groups.csv">Grupos (CSV)</a><a class="btn" href="/api/admin/export/recruit.csv">Onde recrutar (CSV)</a><a class="btn" href="/api/admin/reviews.csv">Avaliações (CSV)</a></div>`;
    });
  }

  function showLogin() { $('#app').hidden = true; $('#logout').hidden = true; $('#login').hidden = false; $('#login').password.focus(); }
  function showApp() { $('#login').hidden = true; $('#app').hidden = false; $('#logout').hidden = false; render(); }

  $('#login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#login .err');
    try { await api('/api/admin/login', { method: 'POST', body: { password: $('#login').password.value } }); showApp(); }
    catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });
  $('#logout').addEventListener('click', async () => { await api('/api/admin/logout', { method: 'POST', body: {} }).catch(() => {}); showLogin(); });
  document.querySelectorAll('[data-tab]').forEach((b) => {
    b.dataset.label = b.textContent;
    b.append(Object.assign(document.createElement('span'), { className: 'cnt' }));
    b.addEventListener('click', () => { tab = b.dataset.tab; render(); });
  });

  (await api('/api/admin/session')).admin ? showApp() : showLogin();
})();
