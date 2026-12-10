// /forum/t/:id: tópico, enquete, respostas (lista plana) e caixa de resposta fixa acima da navegação.
(async function () {
  'use strict';
  const { $, esc, icon } = M;
  await M.config();
  const main = $('#main');
  const id = Number(location.pathname.split('/').pop());
  const url = new URLSearchParams(location.search);
  let data, cursor = null;

  const say = (html) => { $('#notice').innerHTML = html; };
  const fanOrAsk = (what) => {
    if (M.fan.get()) return true;
    say(`<p class="ok small" role="status">Para ${esc(what)}, é preciso ter cadastro: responda a um tópico ou diga "Eu vou" em um local.</p>`);
    return false;
  };

  // Menu "…" de cada item: Denunciar, Não ver mais posts desta pessoa, Apagar (só no próprio).
  function menuHtml(type, item) {
    if (item.placeholder || item.author.org || item.author.removed) return '';
    const opts = item.mine ? `<button class="btn ghost" type="button" data-act="delete">Apagar</button>`
      : `<button class="btn ghost" type="button" data-act="report">Denunciar</button><button class="btn ghost" type="button" data-act="block">Não ver mais posts desta pessoa</button>`;
    return `<details class="f-menu"><summary class="btn ghost" aria-label="Mais ações">${icon('more')}</summary><div class="f-menu-list" data-type="${type}" data-id="${item.id}" data-author="${esc(item.author.id || '')}">${opts}</div></details>`;
  }
  const likeBtn = (type, item) => (item.placeholder ? '' : `<button class="btn ghost f-like" type="button" data-like="${type}:${item.id}" aria-pressed="${!!item.liked}" aria-label="Curtir">${icon('heart')} <span>${item.likes_count}</span></button>`);
  const itemHtml = (r) => `<article class="card f-reply stack" id="r${r.id}">
      <div class="f-head small">${M.authorHtml(r.author, r.created_at, true)}${menuHtml('reply', r)}</div>
      ${r.placeholder ? `<p class="dim">${esc(M.forumPlaceholder(r.placeholder))}</p>` : `<p class="f-body">${M.textHtml(r.body)}</p>`}
      <div class="f-actions">${likeBtn('reply', r)}</div>
    </article>`;

  function pollHtml(p) {
    if (!p) return '';
    const fan = M.fan.get();
    const closesTxt = p.closes_at ? (p.closed ? 'Enquete fechada.' : `Fecha ${esc(M.fmtDate(p.closes_at))}.`) : '';
    const results = p.show_results ? `<ul class="f-poll">${p.options.map((o) => `<li${o.id === p.my_vote ? ' class="mine"' : ''}>
        <span class="row" style="justify-content:space-between"><span>${esc(o.label)}${o.id === p.my_vote ? ' <span class="tag accent">seu voto</span>' : ''}</span><b>${o.pct}%</b></span>
        <span class="f-bar" style="--pct:${o.pct}%"></span><span class="small dim">${M.plural(o.votes, 'voto', 'votos')}</span></li>`).join('')}</ul>
        <p class="small dim">${M.plural(p.total, 'voto', 'votos')} no total. ${closesTxt}</p>` : `<p class="small dim">O resultado aparece depois que você vota. ${closesTxt}</p>`;
    const form = p.closed ? '' : `<form class="stack" id="poll-form" novalidate>
        <div class="choice" role="radiogroup" aria-label="Opções">${p.options.map((o) => `<label><input type="radio" name="option" value="${o.id}" ${o.id === p.my_vote ? 'checked' : ''}>${esc(o.label)}</label>`).join('')}</div>
        ${fan ? '' : M.lightFields()}
        <button class="btn ghost" type="submit">${p.my_vote ? 'Salvar novo voto' : 'Votar'}</button>
        <p class="err" role="alert" hidden></p></form>`;
    // Quem já votou vê o resultado; as opções só voltam se a pessoa pedir para trocar (não repete a lista duas vezes).
    const formBox = form && p.my_vote ? `<details class="f-revote"><summary class="btn ghost">Trocar voto</summary>${form}</details>` : form;
    return `<section class="card stack"><h2>Enquete</h2>${results}${formBox}</section>`;
  }

  function topicHtml(t) {
    const ph = M.forumPlaceholder(t.placeholder);
    return `<article class="stack f-topic">
      <p class="chips">${t.pinned ? '<span class="tag accent">Fixado</span>' : ''}${t.kind === 'enquete' ? '<span class="tag accent">Enquete</span>' : ''}${t.locked ? '<span class="tag">Trancado</span>' : ''}<span class="tag">${esc(M.tagLabel(t.tag))}</span></p>
      <h1 class="f-h1">${ph ? `<span class="dim">${esc(ph)}</span>` : esc(t.title)}</h1>
      <div class="f-head small">${M.authorHtml(t.author, t.created_at, true)}${menuHtml('topic', t)}</div>
      ${t.body ? `<p class="f-body">${M.textHtml(t.body)}</p>` : ''}
      ${t.anchors.venue || t.anchors.city || t.anchors.match ? `<p class="chips">${M.anchorChips(t.anchors, true)}</p>` : ''}
      <div class="f-actions">${likeBtn('topic', t)}</div>
    </article>`;
  }

  async function load() {
    try { data = await M.api(`/api/forum/topics/${id}`, { headers: M.writerHeaders() }); }
    catch (e) {
      if (e.status === 401) { M.fan.clear(); return load(); }
      main.innerHTML = `<h1>Tópico não encontrado</h1><p><a class="btn ghost" href="/forum">Voltar</a></p>`; return;
    }
    const t = data.topic;
    cursor = data.next_cursor;
    main.innerHTML = `
      <p class="small"><a href="/forum" data-tpl="← {forum}"></a></p>
      <div id="notice">${url.get('aviso') ? M.forumMaskNote() : ''}</div>
      ${topicHtml(t)}
      ${t.poll ? pollHtml(t.poll) : ''}
      ${t.status === 'analise' ? '' : `<h2>${M.plural(t.replies_count, 'resposta', 'respostas')}</h2>
      <div class="stack" id="replies">${data.replies.map(itemHtml).join('') || '<p class="dim" id="no-replies">Nenhuma resposta ainda.</p>'}</div>
      <p id="more">${cursor ? '<button class="btn ghost" type="button">Carregar mais respostas</button>' : ''}</p>`}`;
    M.applyTerms(main);
    bind();
    replyBox(t);
  }

  async function loadMore() {
    const r = await M.api(`/api/forum/topics/${id}?cursor=${encodeURIComponent(cursor)}`, { headers: M.writerHeaders() });
    $('#replies').insertAdjacentHTML('beforeend', r.replies.map(itemHtml).join(''));
    cursor = r.next_cursor;
    if (!cursor) $('#more').innerHTML = '';
    bind();
  }

  function bind() {
    $('#more button')?.addEventListener('click', loadMore, { once: true });
    // Menu "…": abre um por vez e rola para ficar inteiro acima da caixa de resposta e da navegação.
    main.querySelectorAll('.f-menu:not([data-bound])').forEach((d) => {
      d.dataset.bound = '1';
      d.addEventListener('toggle', () => {
        if (!d.open) return;
        main.querySelectorAll('.f-menu[open]').forEach((o) => { if (o !== d) o.open = false; });
        d.querySelector('.f-menu-list').scrollIntoView({ block: 'nearest' });
      });
    });
    main.querySelectorAll('[data-like]:not([data-bound])').forEach((b) => {
      b.dataset.bound = '1';
      b.addEventListener('click', async () => {
        if (!fanOrAsk('curtir')) return;
        const [type, tid] = b.dataset.like.split(':');
        try {
          const r = await M.api('/api/forum/like', { method: 'POST', headers: M.writerHeaders(), body: { type, id: Number(tid) } });
          b.setAttribute('aria-pressed', String(r.liked)); b.querySelector('span').textContent = r.likes_count;
        } catch (e) { say(`<p class="err" role="alert">${esc(e.message)}</p>`); }
      });
    });
    main.querySelectorAll('.f-menu-list:not([data-bound])').forEach((box) => {
      box.dataset.bound = '1';
      box.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => act(b.dataset.act, box)));
    });
    const pf = $('#poll-form');
    if (pf && !pf.dataset.bound) {
      pf.dataset.bound = '1';
      pf.addEventListener('submit', async (e) => {
        e.preventDefault();
        const err = pf.querySelector('.err'); err.hidden = true;
        const fd = new FormData(pf);
        const fail = (m) => { err.textContent = m; err.hidden = false; };
        if (!fd.get('option')) return fail('Escolha uma opção.');
        const lc = M.lightCheck(fd); if (lc) return fail(lc);
        try {
          const r = await M.api(`/api/forum/topics/${id}/vote`, { method: 'POST', headers: M.writerHeaders(), body: M.writerBody(fd, { option_id: Number(fd.get('option')) }) });
          M.saveFanFrom(r);
          load();
        } catch (ex) { if (ex.status === 401) M.fan.clear(); fail(ex.message); }
      });
    }
  }

  async function act(what, box) {
    box.closest('details').open = false;
    const type = box.dataset.type, tid = Number(box.dataset.id);
    try {
      if (what === 'delete') {
        if (!confirm('Apagar este post? O texto some para todo mundo.')) return;
        await M.api(`/api/forum/${type === 'topic' ? 'topics' : 'replies'}/${tid}`, { method: 'DELETE', headers: M.writerHeaders() });
        return load();
      }
      if (!fanOrAsk(what === 'report' ? 'denunciar' : 'bloquear')) return;
      if (what === 'block') {
        if (!confirm('Você deixa de ver os posts desta pessoa. Ela não é avisada.')) return;
        await M.api('/api/forum/block', { method: 'POST', headers: M.writerHeaders(), body: { topic_id: id, author: box.dataset.author } });
        return type === 'topic' ? location.assign('/forum') : load();
      }
      reportSheet(type, tid);
    } catch (e) { say(`<p class="err" role="alert">${esc(e.message)}</p>`); }
  }

  function reportSheet(type, tid) {
    let sheet = $('#report-sheet');
    if (!sheet) {
      sheet = document.createElement('section');
      sheet.id = 'report-sheet'; sheet.className = 'sheet closed';
      sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-label', 'Denunciar');
      document.body.append(sheet);
    }
    sheet.innerHTML = `
      <button class="btn close" type="button" aria-label="Fechar">${icon('close')}</button>
      <h2>Denunciar</h2>
      <form class="stack" novalidate>
        <div class="choice" role="radiogroup" aria-label="Motivo">${M.forumCfg().report_reasons.map((r) => `<label><input type="radio" name="reason" value="${esc(r.id)}">${esc(r.label)}</label>`).join('')}</div>
        <p class="small dim">A organização revisa. Quem escreveu não sabe quem denunciou.</p>
        <button class="btn primary" type="submit">${icon('flag')} Enviar denúncia</button>
        <p class="err" role="alert" hidden></p>
      </form>`;
    const form = sheet.querySelector('form'), err = sheet.querySelector('.err');
    sheet.querySelector('.close').addEventListener('click', () => sheet.classList.add('closed'));
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.hidden = true;
      const reason = new FormData(form).get('reason');
      if (!reason) { err.textContent = 'Escolha o motivo.'; err.hidden = false; return; }
      try {
        const r = await M.api('/api/forum/report', { method: 'POST', headers: M.writerHeaders(), body: { type, id: tid, reason } });
        form.outerHTML = '<p class="ok" role="status">Denúncia enviada. Obrigado por ajudar a cuidar do espaço.</p>';
        if (r.hidden) load();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
    sheet.classList.remove('closed');
    (sheet.querySelector('input') || sheet).focus();
  }

  // Caixa de resposta fixa (quem tem cadastro) ou botão que abre a folha com a entrada leve.
  function replyBox(t) {
    $('#reply-box')?.remove();
    const box = document.createElement('div');
    box.id = 'reply-box'; box.className = 'reply-box';
    const fan = M.fan.get();
    if (t.status !== 'visivel') box.innerHTML = '';
    else if (t.locked) box.innerHTML = '<p class="small dim">Tópico trancado: não aceita respostas.</p>';
    else if (fan) box.innerHTML = `<form class="reply-form" novalidate>
        <label class="sr-only" for="reply-ta">Sua resposta</label>
        <textarea id="reply-ta" name="body" rows="1" maxlength="1500" placeholder="Escreva uma resposta"></textarea>
        <button class="btn primary" type="submit" aria-label="Enviar resposta">${icon('send')}</button></form>`;
    else box.innerHTML = `<button class="btn primary" type="button" id="reply-open" style="width:100%">${icon('chat')} Responder</button>`;
    if (!box.innerHTML) return setPad(0);
    document.body.append(box);
    const ta = box.querySelector('textarea');
    if (ta) {
      // Cresce até 5 linhas.
      const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, parseFloat(getComputedStyle(ta).lineHeight) * 5 + 24) + 'px'; setPad(box.offsetHeight); };
      ta.addEventListener('input', grow);
      box.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = ta.value.trim();
        if (!body) return;
        try {
          const r = await M.api(`/api/forum/topics/${id}/replies`, { method: 'POST', headers: M.writerHeaders(), body: { body } });
          ta.value = ''; grow();
          await load();
          if (r.masked) say(M.forumMaskNote());
          $('#r' + r.id)?.scrollIntoView({ block: 'nearest' });
        } catch (ex) { if (ex.status === 401) { M.fan.clear(); load(); } say(`<p class="err" role="alert">${esc(ex.message)}</p>`); $('#notice').scrollIntoView({ block: 'nearest' }); }
      });
    }
    box.querySelector('#reply-open')?.addEventListener('click', lightReplySheet);
    setPad(box.offsetHeight);
  }
  // O último item não fica atrás da caixa de resposta nem da navegação. A variável vai no <html> porque a folga de rolagem
  // (scroll-padding) é lida lá; no <body> ela não chegava e o menu "…" abria atrás da caixa.
  const setPad = (h) => document.documentElement.style.setProperty('--reply-h', h + 'px');

  function lightReplySheet() {
    let sheet = $('#reply-sheet');
    if (!sheet) {
      sheet = document.createElement('section');
      sheet.id = 'reply-sheet'; sheet.className = 'sheet closed';
      sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-label', 'Responder');
      document.body.append(sheet);
    }
    sheet.innerHTML = `
      <button class="btn close" type="button" aria-label="Fechar">${icon('close')}</button>
      <h2>Responder</h2>
      <form class="stack" novalidate>
        ${M.lightFields()}
        <label>Sua resposta<textarea name="body" rows="4" maxlength="1500" required></textarea><span class="small dim f-count" aria-live="polite"></span></label>
        <p class="small dim">Aparece só seu primeiro nome. Não publique telefone nem endereço.</p>
        <button class="btn primary" type="submit">${icon('send')} Publicar</button>
        <p class="err" role="alert" hidden></p>
      </form>`;
    const form = sheet.querySelector('form'), err = sheet.querySelector('.err');
    M.counter(form.body, sheet.querySelector('.f-count'));
    sheet.querySelector('.close').addEventListener('click', () => sheet.classList.add('closed'));
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.hidden = true;
      const fd = new FormData(form);
      const fail = (m) => { err.textContent = m; err.hidden = false; };
      const lc = M.lightCheck(fd); if (lc) return fail(lc);
      const body = String(fd.get('body') || '').trim();
      if (!body) return fail('Escreva a resposta.');
      try {
        const r = await M.api(`/api/forum/topics/${id}/replies`, { method: 'POST', body: M.writerBody(fd, { body }) });
        M.saveFanFrom(r);
        sheet.classList.add('closed');
        await load();
        if (r.masked) say(M.forumMaskNote());
      } catch (ex) { fail(ex.message); }
    });
    sheet.classList.remove('closed');
    (sheet.querySelector('input') || sheet).focus();
  }

  load();
})();
