// Utilidades compartilhadas pelas páginas públicas. Todo texto de vocabulário vem de /api/config.
(function () {
  'use strict';
  const M = (window.M = {});
  let cfg = null;

  // ---------- frente ativa (esports / futebol): ?frente= vence o localStorage; padrão esports ----------
  const FRONTS = ['esports', 'futebol'];
  const qFront = new URLSearchParams(location.search).get('frente');
  if (FRONTS.includes(qFront)) localStorage.setItem('mapa_frente', qFront);
  M.frente = FRONTS.includes(localStorage.getItem('mapa_frente')) ? localStorage.getItem('mapa_frente') : 'esports';
  document.documentElement.dataset.frente = M.frente;
  // Lote 6G: o endereço sempre leva a frente do futebol (?frente=futebol), para o link copiado/compartilhado abrir na mesma frente.
  if (M.frente !== 'esports' && !qFront && !/^\/(admin|capitao|kit|overlay|telao|c)(\/|$)/.test(location.pathname)) {
    const u = new URL(location.href); u.searchParams.set('frente', M.frente); history.replaceState(history.state, '', u);
  }
  // Troca de frente: grava, põe na URL e recarrega (a página inteira passa a responder pela frente nova).
  // Lote 6G: a página pode trocar na hora, sem recarregar (M.onFrente; a de entrada usa isso).
  M.onFrente = null;
  M.setFrente = (f) => {
    if (!FRONTS.includes(f) || f === M.frente) return;
    localStorage.setItem('mapa_frente', f);
    const u = new URL(location.href); u.searchParams.set('frente', f);
    if (!M.onFrente) return location.assign(u);
    history.replaceState(history.state, '', u);
    M.frente = f; document.documentElement.dataset.frente = f;
    document.querySelectorAll('[data-frente][aria-pressed]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.frente === f)));
    M.brand();
    M.onFrente(f);
  };
  // Acrescenta ?frente= às chamadas da API.
  M.withFront = (path) => path + (path.includes('?') ? '&' : '?') + 'frente=' + M.frente;
  M.frenteSwitch = (el, tabs = false) => {
    if (!el) return;
    el.innerHTML = `<div class="seg ${tabs ? 'frente-tabs' : 'frente-seg'}" role="group" aria-label="Frente">${FRONTS.map((f) =>
      `<button class="btn ghost" type="button" data-frente="${f}" aria-pressed="${f === M.frente}" title="${M.esc(cfg.frentes[f].nome)}">${M.esc(cfg.frentes[f].curto || cfg.frentes[f].nome)}</button>`).join('')}</div>`;
    el.querySelectorAll('[data-frente]').forEach((b) => b.addEventListener('click', () => M.setFrente(b.dataset.frente)));
  };

  // Caixas de seleção das frentes em que um local abre (cadastro, capitão, admin).
  M.frontChecks = (sel = [M.frente]) => `<fieldset class="stack" style="border:1px solid var(--line);padding:.75rem"><legend>Abre para</legend>${FRONTS.map((f) =>
    `<label class="check"><input type="checkbox" name="fronts" value="${f}" ${sel.includes(f) ? 'checked' : ''}><span>${M.esc(cfg.frentes[f].nome)}</span></label>`).join('')}</fieldset>`;
  M.frontsFrom = (root) => [...root.querySelectorAll('input[name="fronts"]:checked')].map((i) => i.value);
  // Ajuste 2: "Atuação" da {coletivo}: só uma frente, só a outra ou as duas (escolhas exclusivas; nomes curtos do frentes.json).
  const curto = (f) => cfg.frentes[f].curto || cfg.frentes[f].nome;
  M.atuacaoField = (sel = [M.frente]) => {
    const cur = FRONTS.filter((f) => sel.includes(f)).join(',');
    const opts = [...FRONTS.map((f) => [f, `só ${curto(f)}`]), [FRONTS.join(','), 'as duas']];
    return `<fieldset class="stack" style="border:1px solid var(--line);padding:.75rem"><legend>Atuação</legend>${opts.map(([v, l]) =>
      `<label class="check"><input type="radio" name="atuacao" value="${v}" ${v === cur ? 'checked' : ''}><span>${M.esc(l)}</span></label>`).join('')}</fieldset>`;
  };
  M.atuacaoFrom = (root) => (root.querySelector('input[name="atuacao"]:checked')?.value || '').split(',').filter(Boolean);
  M.atuacaoTags = (fronts) => FRONTS.filter((f) => (fronts || []).includes(f)).map((f) => `<span class="tag">${M.esc(curto(f))}</span>`).join('');

  M.esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  M.$ = (sel, root = document) => root.querySelector(sel);

  M.api = async (path, opts = {}) => {
    const init = { method: opts.method || 'GET', headers: { ...(opts.headers || {}) }, credentials: 'same-origin' };
    if (opts.body !== undefined) { init.body = JSON.stringify(opts.body); init.headers['Content-Type'] = 'application/json'; }
    const res = await fetch(path, init);
    const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
    if (!res.ok) throw Object.assign(new Error((data && data.error) || 'Falha na requisição'), { status: res.status });
    return data;
  };

  // Termos da frente ativa (unidade, nome...) primeiro; depois os comuns.
  const term = (k) => cfg.frentes?.[M.frente]?.[k] ?? cfg.termos[k];
  const fill = (tpl) => String(tpl).replace(/\{(\w+)\}/g, (_, k) => term(k) ?? '');
  M.t = (k) => term(k) ?? k;
  M.cfgTelao = () => cfg?.telao || {}; // Lote 6F-2: textos e listas do telão (config/telao.json)
  M.tx = (k) => cfg.textos[k] ?? '';
  M.fill = fill;
  M.applyTerms = (root = document) => {
    root.querySelectorAll('[data-t]').forEach((el) => { el.textContent = M.t(el.dataset.t); });
    root.querySelectorAll('[data-tpl]').forEach((el) => { el.textContent = fill(el.dataset.tpl); });
    root.querySelectorAll('[data-tx]').forEach((el) => { el.textContent = M.tx(el.dataset.tx); });
  };
  M.config = async () => {
    if (!cfg) { cfg = await M.api('/api/config'); M.applyTerms(); M.frenteSwitch(M.$('#frente-switch')); M.brand(); }
    return cfg;
  };

  const ICONS = {
    pin: '<path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/>',
    locate: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7"/>',
    check: '<path d="M4 12l5 5L20 6"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
    group: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14c2.8 0 5 2.2 5 5"/>',
    share: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.2 11l7.6-4M8.2 13l7.6 4"/>',
    route: '<path d="M5 19l14-7L5 5l3 7z"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    calendar: '<rect x="3" y="5" width="18" height="16"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    chat: '<path d="M4 4h16v12H9l-5 4z"/>',
    bubble: '<path d="M4 20l1.4-4.1A8 8 0 1 1 8.2 18.7z"/>',
    flag: '<path d="M5 21V4h11l-2 4 2 4H5"/>',
    map: '<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
    home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
    trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H4v2a3 3 0 0 0 4 3M16 6h4v2a3 3 0 0 1-4 3M12 13v4M8 20h8"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
    filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
    heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
    more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
    send: '<path d="M4 12l16-8-6 16-2.5-6.5z"/>',
    chats: '<path d="M3 4h11v8H7l-4 3z"/><path d="M10 15v2h7l4 3V9h-4"/>',
    qr: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM21 14v.01M14 21h.01M17 21h4v-4"/>',
    star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  };
  M.icon = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ''}</svg>`;

  // ---------- Lote 5A: marca e barra de navegação ----------
  // Frente futebol: ícone da FURIA + escudo do clube (inteiros, sem filtro). Frente padrão: lockup como antes.
  M.brand = () => {
    if (M.frente !== 'futebol') {
      // Lote 6G: a página de entrada troca de frente sem recarregar; de volta à frente padrão, volta o lockup.
      document.querySelectorAll('.top .home .logo .escudo').forEach((el) => {
        const lock = el.parentElement.querySelector('img.icon');
        if (lock) { lock.src = '/assets/furia-lockup.png'; lock.classList.remove('icon'); }
        el.remove();
      });
      return;
    }
    document.querySelectorAll('.top .home .logo, .map-head .brand .logo').forEach((el) => {
      if (el.querySelector('.escudo')) return;
      el.querySelectorAll('source').forEach((x) => x.remove()); // na tela inicial larga, o <picture> trocaria pelo lockup
      const lock = el.querySelector('img:not(.icon)');
      if (lock && !el.querySelector('.icon')) { lock.src = '/assets/furia-icon.png'; lock.classList.add('icon'); lock.classList.remove('lockup'); }
      const img = document.createElement('img');
      img.className = 'escudo'; img.src = '/assets/novorizontino-escudo.svg'; img.alt = cfg.frentes.futebol.curto || '';
      el.append(img);
    });
  };
  // Mapa, {coletivos} (Lote 6A), Grupos de WhatsApp (Lote 6B-1), área de conversa (termo "forum"), Ranking e Eu em todas as páginas públicas
  // (não em admin, capitão, kit, overlay e check-in). Decisão do dono em 09/12/2026: Ranking volta para a barra (6 itens).
  // A ordem da barra é SÓ este array; a largura das colunas sai do tamanho dele.
  // Lote 6D: o mapa mora em /mapa ("/" é a página de entrada) e {coletivos} em /comunidades.
  // 10/12/2026, pedido do dono: "deixa a opção clicável pra tela de início lá embaixo também" → "Início" (/inicio, sempre mostra a página
  // de entrada) como 1º item; 7 itens.
  const NAV = [['/inicio', 'home', 'Início'], ['/mapa', 'map', 'Mapa'], ['/comunidades', 'group', null, 'coletivos'], ['/grupos', 'bubble', 'Grupos'], ['/forum', 'chat', null, 'forum'], ['/ranking', 'trophy', 'Ranking'], ['/eu', 'user', 'Eu']];
  M.NAV = NAV;
  const NO_NAV = /^\/(admin|capitao|kit|overlay|c)(\/|$)/;
  M.tabbar = () => {
    if (NO_NAV.test(location.pathname) || M.$('.tabbar')) return;
    const p = /^\/comunidade\//.test(location.pathname) ? '/comunidades' : location.pathname === '/' ? '/inicio' : location.pathname;
    const cur = NAV.find(([h]) => p.startsWith(h))?.[0];
    const nav = document.createElement('nav');
    nav.className = 'tabbar'; nav.setAttribute('aria-label', 'Navegação');
    nav.style.setProperty('--tabs', NAV.length);
    nav.innerHTML = NAV.map(([h, ic, label, t]) => `<a href="${h}"${h === cur ? ' aria-current="page"' : ''}>${M.icon(ic)}<span${t ? ` data-t="${t}"` : ''}>${label || (cfg ? M.esc(M.t(t)) : '')}</span></a>`).join('');
    document.body.append(nav);
    document.body.classList.add('has-tabbar');
    document.documentElement.classList.add('has-tabbar');
  };
  if (document.body) M.tabbar(); else document.addEventListener('DOMContentLoaded', M.tabbar);
  // Lote 6E-2: "Ajuda" (atendimento) no rodapé de todas as páginas que têm rodapé.
  M.helpFoot = () => document.querySelectorAll('footer.foot').forEach((f) => {
    if (f.querySelector('[data-help]') || location.pathname === '/ajuda') return;
    f.insertAdjacentHTML('beforeend', ` · <a href="/ajuda?de=${encodeURIComponent(location.pathname)}" data-help>Ajuda</a>`);
  });
  if (document.body) M.helpFoot(); else document.addEventListener('DOMContentLoaded', M.helpFoot);
  // Link "Falar com a organização" (/eu e painel do {lider}); `context` já vai preenchido no /ajuda.
  M.helpLink = (context = '') => `<a class="btn ghost" href="/ajuda?de=${encodeURIComponent(location.pathname)}${context ? '&contexto=' + encodeURIComponent(context) : ''}" data-help>${M.icon('chat')} Falar com a organização</a>`;

  const TYPE_LABEL = { bar: 'Bar', restaurante: 'Restaurante', espaco_evento: 'Espaço de evento', sede: 'Clube ou associação', outro: 'Outro' };
  M.typeLabel = (t) => TYPE_LABEL[t] || t;
  // Lote 6D: ícone simples por tipo de lugar (traço, sem logo): bar = copo, restaurante = garfo e faca, espaço = palco, clube = prédio com bandeira.
  const TYPE_ICON = {
    bar: '<path d="M7 4h10l-1 16H8z"/><path d="M7.5 9h9"/>',
    restaurante: '<path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10"/><path d="M17 21V3c-2 1-3 4-3 7h3"/>',
    espaco_evento: '<path d="M3 20h18M5 20V10l7-5 7 5v10"/><path d="M9 20v-5h6v5"/>',
    sede: '<path d="M4 21V9h16v12M2 21h20"/><path d="M8 13v4M12 13v4M16 13v4M12 9V3l5 2-5 2"/>',
    outro: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  };
  M.typeIcon = (t) => `<svg class="type-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TYPE_ICON[t] || TYPE_ICON.outro}</svg>`;
  // Lote 6D: Toca Online (confirmou um jogo em aberto nos próximos dias) ou Offline. Nunca só cor: ponto + palavra.
  const shortWhen = (iso) => new Date(iso).toLocaleString('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit' }).replace(/\./g, '').replace(',', '');
  M.onlineTag = (v) => (v.online ? '<span class="tag online"><span class="dot" aria-hidden="true"></span>Online</span>' : '<span class="tag offline"><span class="dot" aria-hidden="true"></span>Offline</span>');
  M.onlineLine = (v) => (v.online && v.next
    ? `<p class="online-line on">${M.onlineTag(v)} <span>próximo: <b>FURIA x ${M.esc(v.next.opponent)}</b>, ${M.esc(v.next.status === 'ao_vivo' ? 'ao vivo' : shortWhen(v.next.start_utc))}</span></p>`
    : `<p class="online-line off">${M.onlineTag(v)} <span>${M.esc(M.tx('offline_line'))}</span></p>`);
  // Lote 6D: jargão explicado onde aparece. Tocar na etiqueta abre uma explicação curta (textos em config/textos.json → glossario).
  M.jargon = (key, html, extra = '') => `<span class="tag jargon${extra ? ' ' + extra : ''}" role="button" tabindex="0" data-jargon="${M.esc(key)}" aria-haspopup="dialog">${html}</span>`;
  M.jargonText = (key) => {
    const g = M.tx('glossario') || {}, tc = M.tcfg(), nv = (tc.niveis || []).find((n) => n.id === key);
    if (nv) return `${nv.nome}: ${M.fill(g.nivel || '')} A partir de ${nv.min} ${nv.min === 1 ? 'membro' : 'membros'} ${tc.membro.efetivo} ou ${tc.membro.assiduo}.`;
    if (['bronze', 'prata', 'ouro'].includes(key)) return `${M.levelName(key)}: ${M.fill(g.level || '')}`;
    const title = { participante: tc.membro.participante, aspirante: tc.membro.aspirante, efetivo: tc.membro.efetivo, assiduo: tc.membro.assiduo, braco: M.t('braco'), toca_oficial: M.t('toca_oficial') }[key];
    return g[key] ? `${title ? title + ': ' : ''}${M.fill(g[key])}` : '';
  };
  const openJargon = (el) => {
    const txt = M.jargonText(el.dataset.jargon);
    if (!txt) return;
    let d = document.getElementById('jargon-dlg');
    if (!d) {
      d = Object.assign(document.createElement('dialog'), { id: 'jargon-dlg', className: 'modal jargon-dlg' });
      d.innerHTML = '<button class="btn close" type="button" aria-label="Fechar"></button><p></p>';
      d.querySelector('.close').innerHTML = M.icon('close');
      d.querySelector('.close').addEventListener('click', () => d.close());
      d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
      document.body.append(d);
    }
    d.querySelector('p').textContent = txt;
    d.showModal();
  };
  document.addEventListener('click', (e) => { const el = e.target.closest?.('[data-jargon]'); if (el) { e.preventDefault(); e.stopPropagation(); openJargon(el); } }, true);
  document.addEventListener('keydown', (e) => { const el = e.target.closest?.('[data-jargon]'); if (el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openJargon(el); } });
  M.fmtDate = (iso) => new Date(iso).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  M.matchLabel = (m) => `${m.stage ? m.stage + ' · ' : ''}FURIA x ${m.opponent}${m.tentative ? ' (se avançar)' : ''}`;
  M.countdown = (iso) => {
    let s = Math.max(0, Math.floor((new Date(iso) - Date.now()) / 1000));
    const d = Math.floor(s / 86400); s %= 86400;
    const h = Math.floor(s / 3600); s %= 3600;
    const m = Math.floor(s / 60); s %= 60;
    const p = (n) => String(n).padStart(2, '0');
    return (d ? d + 'd ' : '') + `${p(h)}:${p(m)}:${p(s)}`;
  };

  // ---------- torcedor neste aparelho ----------
  const LS = 'mapa_fan';
  M.fan = {
    get: () => { try { return JSON.parse(localStorage.getItem(LS)) || null; } catch { return null; } },
    set: (v) => localStorage.setItem(LS, JSON.stringify(v)),
    clear: () => localStorage.removeItem(LS),
  };
  const inv = new URLSearchParams(location.search).get('convite');
  if (inv && /^[A-Z0-9]{4,12}$/i.test(inv)) localStorage.setItem('mapa_invite', inv.toUpperCase());
  // Lote 6F-1: convite feito para um acompanhante (acomp=id): ao dizer "Eu vou" no mesmo jogo, ele vira torcedor.
  const acomp = new URLSearchParams(location.search).get('acomp');
  if (inv && /^\d{1,9}$/.test(acomp || '')) localStorage.setItem('mapa_acomp', acomp);
  M.invitedCompanion = () => Number(localStorage.getItem('mapa_acomp')) || undefined;

  // ---------- autocomplete de cidade (base local de municípios) ----------
  M.cityInput = (input, ufSelect, onPick) => {
    const list = document.createElement('ul');
    list.className = 'suggest'; list.hidden = true;
    input.after(list);
    let timer;
    input.setAttribute('autocomplete', 'off');
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const items = input.value.trim().length < 2 ? [] : await M.api('/api/municipios?q=' + encodeURIComponent(input.value.trim()));
        list.innerHTML = items.map((c, i) => `<li><button type="button" data-i="${i}">${M.esc(c.nome)} / ${c.uf}</button></li>`).join('');
        list.hidden = !items.length;
        list.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
          const c = items[b.dataset.i];
          input.value = c.nome; ufSelect.value = c.uf; list.hidden = true;
          onPick && onPick(c);
        }));
      }, 200);
    });
  };
  // A lista de UFs fica só aqui. Quem precisa das siglas usa M.UFS; não extraia do HTML de M.ufOptions().
  M.UFS = ['AC','AL','AM','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT','PA','PB','PE','PI','PR','RJ','RN','RO','RR','RS','SC','SE','SP','TO'];
  M.ufOptions = () => M.UFS.map((u) => `<option>${u}</option>`).join('');

  // Lote 6E: e-mail (obrigatório no cadastro do torcedor) e nick (opcional).
  M.emailNickFields = () => `
        <label>E-mail<input name="email" type="email" required inputmode="email" autocomplete="email" maxlength="120"></label>
        <label>Nick <span class="small dim">(opcional)</span><input name="nick" autocomplete="nickname" minlength="2" maxlength="24"></label>`;
  M.emailOk = (v) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(String(v || '').trim());
  // Lote 6F-3: senha simples (mínimo 4, sem regra de complexidade) e o atalho "Entrar" no topo das telas que pedem cadastro.
  M.PASS_MIN = 4;
  M.passOk = (v) => String(v || '').length >= M.PASS_MIN;
  M.passField = (label = 'Crie uma senha', name = 'password', auto = 'new-password') => `
        <label>${M.esc(label)}<input name="${name}" type="password" required minlength="${M.PASS_MIN}" maxlength="100" autocomplete="${auto}">
          <span class="small dim">Pelo menos ${M.PASS_MIN} caracteres. Use algo que você lembre: é com ela que você entra em outro celular.</span></label>`;
  M.signInLine = () => `<p class="small signin-line">Já tem cadastro? <a class="btn ghost small-btn" href="/eu#entrar">Entrar</a></p>`;
  // Campos do cadastro completo (voto por cidade: a cidade é o próprio voto).
  M.fanFields = () => `
        ${M.signInLine()}
        <label>Seu nome<input name="name" required autocomplete="name" maxlength="80"></label>
        <label>WhatsApp<input name="whatsapp" required inputmode="tel" autocomplete="tel" placeholder="(11) 98765-4321"></label>
        ${M.passField()}
        ${M.emailNickFields()}
        <div class="row" style="flex-wrap:nowrap">
          <label style="flex:1">Sua cidade<input name="city" required></label>
          <label style="width:6.5rem">UF<select name="uf">${M.ufOptions()}</select></label>
        </div>
        <label class="check"><input type="checkbox" name="consent_data" required><span>${M.esc(M.fill(M.tx('consent_data')))}</span></label>
        <label class="check"><input type="checkbox" name="consent_whatsapp"><span>${M.esc(M.tx('consent_whatsapp'))}</span></label>
        <label class="check"><input type="checkbox" name="consent_map"><span>${M.esc(M.tx('consent_map'))}</span></label>`;
  // Lote 5A: entrada leve (confirmar presença e check-in). Nome, WhatsApp, idade em dois chips e um consentimento.
  // A cidade é a do local (o servidor assume); quem quiser informa depois em /eu.
  M.lightFields = () => `
        ${M.signInLine()}
        <label>Como te chamam?<input name="name" required autocomplete="name" maxlength="80"></label>
        <label>WhatsApp<input name="whatsapp" required inputmode="tel" autocomplete="tel" placeholder="(11) 98765-4321"></label>
        ${M.passField()}
        ${M.emailNickFields()}
        ${M.ageChips()}
        <label class="check"><input type="checkbox" name="consent_data" required><span>${M.esc(M.fill(M.tx('consent_data_short')) || M.fill(M.tx('consent_data')))}</span></label>`;
  // Lote 6F-1: entrada rápida (sem cadastro): nome, nick, idade e o consentimento curto. Quem quer pontuar abre o cadastro completo ali mesmo.
  M.quickFields = () => `
        <div class="stack" data-quick>
          <label>Como te chamam?<input name="name" required autocomplete="name" maxlength="80"></label>
          <label>Nick <span class="small dim">(opcional)</span><input name="nick" autocomplete="nickname" minlength="2" maxlength="24"></label>
          ${M.ageChips()}
          <label class="check"><input type="checkbox" name="consent_data" required><span>${M.esc(M.fill(M.tx('consent_guest')))}</span></label>
          <p class="small dim">${M.esc(M.tx('guest_note'))}</p>
          <p class="row"><button class="btn ghost" type="button" data-full>${M.icon('trophy')} Quero pontuar: completar cadastro</button>
            <a class="btn ghost" href="/eu#entrar">Já tenho cadastro: Entrar</a></p>
        </div>
        <div class="stack" data-fullbox hidden></div>`;
  // Troca a entrada rápida pelo cadastro completo (WhatsApp, e-mail, nick) sem perder o que já foi digitado.
  M.bindQuick = (form) => {
    const b = form.querySelector('[data-full]');
    if (!b) return;
    b.addEventListener('click', () => {
      const keep = { name: form.elements.name?.value || '', nick: form.elements.nick?.value || '', age: form.querySelector('input[name="age_decl"]:checked')?.value };
      form.querySelector('[data-quick]').remove();
      const box = form.querySelector('[data-fullbox]');
      box.innerHTML = M.lightFields(); box.hidden = false;
      form.elements.name.value = keep.name; if (form.elements.nick) form.elements.nick.value = keep.nick;
      if (keep.age) form.querySelector(`input[name="age_decl"][value="${keep.age}"]`).checked = true;
      form.elements.whatsapp.focus();
    });
  };
  M.isQuick = (form) => !!form.querySelector('[data-quick]');
  M.guestFromForm = (fd) => ({ name: fd.get('name'), nick: fd.get('nick') || undefined, consent_data: !!fd.get('consent_data'), invite: localStorage.getItem('mapa_invite') || undefined });
  // Lote 6F-1: acompanhantes (+1, +2...). Cada um: nome (obrigatório), nick, WhatsApp e "menor de idade". `locked` = jogo começou (não edita nem remove).
  const compRow = (k = {}, locked = false) => `<fieldset class="comp card stack" data-comp="${k.id || ''}"${locked ? ' data-locked' : ''}>
      <legend class="small"><b>+<span data-n></span></b></legend>
      <label>Nome<input data-k="name" required maxlength="80" value="${M.esc(k.name || '')}"${locked ? ' readonly' : ''}></label>
      <div class="row"><label style="flex:1 1 8rem">Nick <span class="small dim">(opcional)</span><input data-k="nick" maxlength="24" value="${M.esc(k.nick || '')}"${locked ? ' readonly' : ''}></label>
        <label style="flex:1 1 10rem">WhatsApp <span class="small dim">(opcional)</span><input data-k="phone" inputmode="tel" value="${M.esc(k.phone || '')}"${locked ? ' readonly' : ''}></label></div>
      <div class="row"><label class="check" style="flex:1"><input type="checkbox" data-k="minor"${k.minor ? ' checked' : ''}${locked ? ' disabled' : ''}><span>Menor de idade</span></label>
        ${locked ? '' : '<button class="btn ghost" type="button" data-comp-del>Remover</button>'}</div>
    </fieldset>`;
  M.companionsEditor = (list = [], { locked = false, open = false } = {}) => `<section class="stack comps" data-comps>
      <details${open || list.length ? ' open' : ''}><summary><b>Vai levar acompanhantes?</b>${list.length ? ` <span class="small dim">· ${M.plural(list.length, 'acompanhante', 'acompanhantes')}</span>` : ''}</summary>
        <div class="stack" style="margin-top:.5rem">
          <div class="stack" data-comp-list>${list.map((k) => compRow(k, locked)).join('')}</div>
          <button class="btn ghost" type="button" data-comp-add>${M.icon('plus')} +1</button>
          <p class="small dim">${M.esc(M.tx('companions_help'))}</p>
        </div></details></section>`;
  M.bindCompanions = (root) => {
    const box = root.querySelector('[data-comps]');
    if (!box) return;
    const max = cfg.contas?.acompanhantes_max || 10;
    const renum = () => {
      const rows = box.querySelectorAll('[data-comp]');
      rows.forEach((f, i) => { f.querySelector('[data-n]').textContent = i + 1; });
      box.querySelector('[data-comp-add]').hidden = rows.length >= max;
    };
    box.addEventListener('click', (e) => {
      if (e.target.closest('[data-comp-del]')) { e.target.closest('[data-comp]').remove(); renum(); }
      if (e.target.closest('[data-comp-add]')) {
        box.querySelector('[data-comp-list]').insertAdjacentHTML('beforeend', compRow());
        renum();
        [...box.querySelectorAll('[data-comp] [data-k="name"]')].pop().focus();
      }
    });
    renum();
  };
  // null = a pessoa não mexeu (não manda nada); lista vazia = removeu todos.
  M.companionsFrom = (root) => {
    const box = root.querySelector('[data-comps]');
    if (!box) return null;
    return [...box.querySelectorAll('[data-comp]')].map((f) => ({ id: Number(f.dataset.comp) || undefined, name: f.querySelector('[data-k="name"]').value.trim(),
      nick: f.querySelector('[data-k="nick"]').value.trim() || undefined, whatsapp: f.querySelector('[data-k="phone"]').value.trim() || undefined, minor: f.querySelector('[data-k="minor"]').checked }));
  };
  M.companionsMissingName = (list) => (list || []).some((k) => k.name.length < 2);
  // "Convidar para se cadastrar": link de convite do titular + id do acompanhante + nome do jogo (Web Share; senão wa.me sem número).
  M.inviteCompanion = async (code, k, match) => {
    const url = `${cfg.public_url}/?convite=${encodeURIComponent(code)}&acomp=${encodeURIComponent(k.id)}`;
    const text = `${k.name.split(/\s+/)[0]}, faz seu cadastro para a gente ver ${match} juntos e somar pontos: ${url}`;
    try {
      if (navigator.share) return await navigator.share({ title: M.t('produto'), text });
    } catch (e) { if (e && e.name === 'AbortError') return; }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  };
  // Lote 6F-1: código de acesso visto neste aparelho (só aqui; o servidor guarda só o hash).
  M.accessCode = { get: () => localStorage.getItem('mapa_codigo') || '', set: (c) => c && localStorage.setItem('mapa_codigo', c), clear: () => localStorage.removeItem('mapa_codigo') };
  M.codeBox = (code) => `<div class="card stack code-box"><p class="small">Seu código de acesso</p><p class="display code" style="font-size:2rem;letter-spacing:.08em">${M.esc(code)}</p>
      <p class="small dim">${M.esc(M.tx('access_code_help'))}</p></div>`;
  // Idade em dois chips de toque único (mesmos valores de sempre).
  M.ageChips = (fan) => `
        <fieldset class="choice-set" style="border:0 !important;padding:0 !important"><legend class="sr-only">Idade</legend>
          <div class="choice" role="radiogroup" aria-label="Idade">
            <label title="${M.esc(M.tx('age_maior'))}"><input type="radio" name="age_decl" value="maior" required ${fan?.age_decl === 'maior' ? 'checked' : ''}>Tenho 18 ou mais</label>
            <label title="${M.esc(M.tx('age_menor'))}"><input type="radio" name="age_decl" value="menor_acompanhado" ${fan?.age_decl === 'menor_acompanhado' ? 'checked' : ''}>Sou menor e vou acompanhado</label>
          </div>
        </fieldset>`;
  M.ageFields = M.ageChips;
  M.fanFromForm = (fd) => ({ name: fd.get('name'), whatsapp: fd.get('whatsapp'), password: fd.get('password') || undefined, email: fd.get('email') || undefined, nick: fd.get('nick') || undefined, city: fd.get('city') || undefined, uf: fd.get('city') ? fd.get('uf') : undefined,
    consent_data: !!fd.get('consent_data'), consent_whatsapp: !!fd.get('consent_whatsapp'), consent_map: !!fd.get('consent_map'),
    invite: localStorage.getItem('mapa_invite') || undefined });
  // Compartilhar o convite (link com o código do torcedor).
  M.shareInvite = async (code, btn) => {
    const url = `${cfg.public_url}/?convite=${encodeURIComponent(code)}`;
    try {
      if (navigator.share) await navigator.share({ title: M.t('produto'), text: 'Vem assistir a FURIA com a torcida!', url });
      else { await navigator.clipboard.writeText(url); if (btn) btn.textContent = 'Link copiado'; }
    } catch {}
  };

  // ---------- Lote 6E: lista de presença da watch party ({lider}/anfitrião e admin) ----------
  // Tela cheia com totais, tabela, Baixar CSV e Imprimir (A4 limpo). `url` devolve o JSON; `url + .csv` o arquivo. Cada abertura fica no log do servidor.
  M.ATT_STATUS = { vou: 'Eu vou', talvez: 'Talvez', desisti: 'Não vou mais' };
  M.attendanceOpen = (g) => !!g.screening_id && !!g.open && Date.parse(g.start_utc) + 30 * 86400e3 >= Date.now();
  // Lote 6F-1: acompanhantes logo abaixo do titular; com `markPath`, o {lider}/anfitrião marca "Chegou".
  M.openAttendance = async ({ path, headers = {}, fileName = 'presenca', markPath = null }) => {
    const l = await M.api(path, { headers });
    const esc = M.esc, hm = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
    let box = M.$('#att-view');
    if (!box) { box = document.createElement('section'); box.id = 'att-view'; box.className = 'att-view'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'att-title'); document.body.append(box); }
    const t = l.totals, m = l.match;
    box.innerHTML = `<div class="page stack">
      <div class="row no-print"><button class="btn ghost" type="button" data-att-close>${M.icon('close')} Fechar</button>
        <button class="btn primary" type="button" data-att-csv>Baixar CSV</button><button class="btn ghost" type="button" data-att-print>Imprimir</button></div>
      <h1 id="att-title">Lista de presença</h1>
      <p><b>${esc(m.venue)}</b><br>${esc(m.modality_short || m.modality)} · ${esc(M.matchLabel(m))} · ${esc(M.fmtDate(m.start_utc))}</p>
      <div class="att-totals">
        <span><b>${t.confirmed}</b> ${t.confirmed === 1 ? 'confirmado' : 'confirmados'} <small class="dim">(Eu vou ou check-in)</small></span><span><b>${t.checkins}</b> ${t.checkins === 1 ? 'check-in presencial' : 'check-ins presenciais'}</span>
        ${l.companion_totals?.confirmed ? `<span><b>+${l.companion_totals.confirmed}</b> ${l.companion_totals.confirmed === 1 ? 'acompanhante' : 'acompanhantes'} (${l.companion_totals.present} ${l.companion_totals.present === 1 ? 'presente' : 'presentes'})</span>` : ''}
        <span><b>${t.rate}%</b> de comparecimento</span><span><b>${t.minors}</b> ${t.minors === 1 ? 'menor acompanhado' : 'menores acompanhados'}</span>
        <span><b>${t.first_time}</b> primeira vez</span></div>
      ${l.rows.length ? `<div class="att-wrap"><table class="att-table"><thead><tr><th>Nome</th><th>Nick</th><th>WhatsApp</th><th>E-mail</th><th>Status</th><th>Confirmou em</th><th>Check-in presencial</th><th>Menor</th><th>1ª vez</th><th>${esc(M.t('coletivo'))}</th></tr></thead><tbody>
        ${l.rows.map((r) => `<tr${r.checked_in ? ' class="att-in"' : ''}><td>${esc(r.name)}</td><td>${esc(r.nick)}</td>
          <td>${r.whatsapp ? esc(r.whatsapp) : '<span class="dim">sem aceite</span>'}</td><td>${r.email == null ? '<span class="dim">sem aceite</span>' : esc(r.email)}</td>
          <td>${esc(M.ATT_STATUS[r.status] || '-')}</td><td>${esc(hm(r.confirmed_at))}</td><td>${r.checked_in ? `sim ${esc(hm(r.checkin_at))}` : 'não'}</td>
          <td>${r.minor ? 'sim' : ''}</td><td>${r.first_time ? 'sim' : 'não'}</td><td>${esc(r.community)}</td></tr>
          ${(r.companions || []).map((k) => `<tr class="att-comp${k.present ? ' att-in' : ''}"><td>+ ${esc(k.name)} <span class="small dim">acompanhante de ${esc(r.name.split(/\s+/)[0])}</span></td><td>${esc(k.nick)}</td>
            <td>${esc(k.whatsapp)}</td><td></td><td>Acompanhante</td><td></td>
            <td>${markPath ? `<button class="btn ${k.present ? 'blue' : 'ghost'} small-btn no-print" type="button" data-arrived="${k.id}" aria-pressed="${k.present}">${k.present ? 'Chegou' : 'Marcar: chegou'}</button>` : ''}<span class="${markPath ? 'print-only' : ''}">${k.present ? `sim ${esc(hm(k.present_at))}` : 'não'}</span></td>
            <td>${k.minor ? 'sim' : ''}</td><td></td><td></td></tr>`).join('')}`).join('')}</tbody></table></div>`
        : '<p class="dim">Ninguém confirmou presença nem fez check-in ainda.</p>'}
      <p class="small dim">Gerada agora. Fica disponível até ${esc(new Date(l.until).toLocaleDateString('pt-BR'))}. "Sem aceite": a pessoa se cadastrou antes do texto novo e ainda não confirmou de novo.</p>
      <p class="err no-print" role="alert" hidden></p></div>`;
    const close = () => { box.remove(); document.body.classList.remove('att-open'); };
    document.body.classList.add('att-open');
    box.querySelector('[data-att-close]').addEventListener('click', close);
    box.querySelector('[data-att-print]').addEventListener('click', () => window.print());
    box.querySelectorAll('[data-arrived]').forEach((b) => b.addEventListener('click', async () => {
      try { await M.api(markPath + b.dataset.arrived, { method: 'PUT', body: { present: b.getAttribute('aria-pressed') !== 'true' }, headers }); M.openAttendance({ path, headers, fileName, markPath }); }
      catch (ex) { const e = box.querySelector('.err'); e.textContent = ex.message; e.hidden = false; }
    }));
    box.querySelector('[data-att-csv]').addEventListener('click', async () => {
      const err = box.querySelector('.err');
      try {
        const res = await fetch(path + '.csv', { headers, credentials: 'same-origin' });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Falha ao baixar');
        const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await res.blob()), download: `${fileName}.csv` });
        document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
    box.querySelector('[data-att-close]').focus();
  };

  // ---------- folha "Eu vou" (Lote 6F-1: o antigo confirmar presença) ----------
  // Sem cadastro no aparelho: entrada rápida (nome, nick, idade) ou cadastro completo. Acompanhantes (+1) no mesmo envio.
  M.openRsvp = async ({ venue, venueName, match, onDone }) => {
    let sheet = M.$('#rsvp-sheet');
    if (!sheet) {
      sheet = document.createElement('section');
      sheet.id = 'rsvp-sheet'; sheet.className = 'sheet closed';
      sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-labelledby', 'rsvp-title');
      document.body.append(sheet);
    }
    const fan = M.fan.get();
    // Acompanhantes já postos neste jogo (aparelho cadastrado).
    let mine = null;
    if (fan) mine = (await M.api('/api/me/toca/' + encodeURIComponent(venue), { headers: { 'X-Fan-Token': fan.token } }).catch(() => ({ games: [] }))).games.find((g) => g.match_id === match.id) || null;
    const started = ['ao_vivo', 'encerrado'].includes(match.status) || Date.parse(match.start_utc) <= Date.now();
    // Aparelho já cadastrado: só o resumo do jogo e Eu vou / Talvez / Não vou mais (idade só se ainda não foi declarada).
    sheet.innerHTML = `
      <button class="btn close" type="button" aria-label="Fechar">${M.icon('close')}</button>
      <h2 id="rsvp-title" class="sheet-title">Eu vou</h2>
      <p class="dim">${M.esc(venueName)}<br>${M.esc(M.matchLabel(match))} · ${M.esc(M.fmtDate(match.start_utc))}</p>
      <form class="stack" novalidate>
        ${fan ? `<p class="small">Você está como <b>${M.esc(fan.first_name)}</b>${fan.nick ? ` (${M.esc(fan.nick)})` : ''}.</p>${fan.age_decl ? '' : M.ageChips()}
        ${fan.guest ? '' : `<p class="small dim">${M.esc(M.fill(M.tx('consent_rsvp_host')))}</p>`}
        ${started && !mine?.checkin_at ? '' : M.companionsEditor(mine?.companions || [], { locked: started })}
        <div class="row">
          <button class="btn primary" name="st" value="vou" style="flex:1 1 100%">${M.icon('check')} Eu vou</button>
          <button class="btn ghost" name="st" value="talvez" style="flex:1">Talvez</button>
          <button class="btn ghost" name="st" value="desisti" style="flex:1">Não vou mais</button>
        </div>` : `${M.quickFields()}
        ${started ? '' : M.companionsEditor([])}
        <button class="btn primary" name="st" value="vou" style="width:100%">${M.icon('check')} Eu vou</button>`}
        <p class="err" role="alert" hidden></p>
      </form>`;
    const form = sheet.querySelector('form'), err = sheet.querySelector('.err');
    const close = () => { sheet.classList.add('closed'); };
    sheet.querySelector('.close').addEventListener('click', close);
    M.bindQuick(form);
    M.bindCompanions(form);
    // o aviso de erro some assim que a pessoa mexe no formulário (não fica um erro velho sobre dados já corrigidos)
    ['input', 'change'].forEach((ev) => form.addEventListener(ev, () => { err.hidden = true; }));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.hidden = true;
      const fd = new FormData(form);
      const status = e.submitter?.value || 'vou';
      const age = fd.get('age_decl') || fan?.age_decl || null;
      const fail = (m) => { err.textContent = m; err.hidden = false; };
      const quick = !fan && M.isQuick(form);
      if (!fan && String(fd.get('name') || '').trim().length < 2) return fail('Diga como te chamam.');
      if (!fan && !quick && !String(fd.get('whatsapp') || '').trim()) return fail('Informe seu WhatsApp.');
      if (!fan && !quick && !M.passOk(fd.get('password'))) return fail(`Crie uma senha com pelo menos ${M.PASS_MIN} caracteres.`);
      if (!fan && !quick && !M.emailOk(fd.get('email'))) return fail('Informe um e-mail válido.');
      if (status !== 'desisti' && !age) return fail('Responda a pergunta da idade.');
      if (!fan && !fd.get('consent_data')) return fail('Marque a autorização de uso dos dados.');
      const comps = M.companionsFrom(form);
      if (M.companionsMissingName(comps)) return fail('Diga o nome de cada acompanhante.');
      const body = { venue, match_id: match.id, status, age_decl: age, companion: M.invitedCompanion() };
      if (comps && status !== 'desisti' && !(started && !comps.some((k) => !k.id))) body.companions = comps;
      if (fan) body.fan_token = fan.token;
      else if (quick) body.guest = M.guestFromForm(fd);
      else body.fan = M.fanFromForm(fd);
      try {
        const r = await M.api('/api/rsvp', { method: 'POST', body });
        if (r.fan_token) M.fan.set({ token: r.fan_token, ...r.fan, age_decl: age });
        else if (fan) M.fan.set({ ...fan, age_decl: age || fan.age_decl });
        if (r.fan?.access_code) M.accessCode.set(r.fan.access_code);
        const code = r.fan?.invite_code || fan?.invite_code;
        const guest = r.fan ? r.fan.guest : fan?.guest;
        // Tela de sucesso curta: 1 ação principal (convite) e 1 secundária (ver o local).
        form.outerHTML = `<div class="success" role="status">
            <div class="ok-icon">${M.icon('check')}</div>
            <p class="display" style="font-size:1.6rem">${r.status === 'vou' ? 'Você disse Eu vou!' : 'Resposta registrada.'}</p>
            <p class="dim">${M.plural(r.confirmed, 'confirmado', 'confirmados')} aqui.</p>
            ${r.fan?.access_code ? M.codeBox(r.fan.access_code) : ''}
            ${guest ? `<p class="small dim">${M.esc(M.tx('guest_note'))}</p><a class="btn ghost" href="/eu#completar">${M.icon('trophy')} Quero pontuar: completar cadastro</a>` : ''}
            <div class="stack">
              ${code ? `<button class="btn primary" type="button" id="rsvp-share">${M.icon('share')} Compartilhar convite</button>` : ''}
              <a class="btn ghost" href="/toca/${encodeURIComponent(venue)}">Ver o local</a>
            </div>
          </div>`;
        sheet.querySelector('#rsvp-share')?.addEventListener('click', (ev) => M.shareInvite(code, ev.currentTarget));
        onDone && onDone(r);
      } catch (ex) {
        if (ex.status === 401) M.fan.clear();
        fail(ex.message);
      }
    });
    sheet.classList.remove('closed');
    (sheet.querySelector('input, button.btn.primary') || sheet).focus();
  };

  // Selo de fundador (texto curto, sem emoji).
  M.founderTag = () => `<span class="tag founder">${M.icon('star')} Fundador</span>`;
  // Nome público no ranking: primeiro nome ou o termo do torcedor + "anônimo".
  M.rankName = (r) => (r.anonymous ? `${M.t('torcedor')} anônimo` : r.name);

  // ---------- Lote 4B: nível do local, troféus, missões e palpite ----------
  M.plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  // Lote 6B-1: cartão de grupo de WhatsApp (em /grupos e na página do local). O convite nunca vem para o navegador: só /g/...
  M.LANGS = { pt: 'Português', en: 'English', es: 'Español' };
  const num = (n) => Number(n || 0).toLocaleString('pt-BR');
  // Lote 6C-2: comunidade de WhatsApp (vários grupos dentro) tem selo, ícone e botão próprios; grupo comum mostra "Grupo" ou "Oficial".
  // Lote 6D: o selo de comunidade de WhatsApp vem do config (wa_comunidade, para não confundir com a {coletivo} do site); grupo solo = "Grupo" +
  // "Entrar no grupo"; série = "N grupos" + "Entrar no grupo" (o 1º com vaga). Etiqueta do jogo com a sigla; sem jogo = "Variado" (Lote 6E).
  const isCom = (g) => g.type === 'comunidade';
  M.groupBadge = (g) => (isCom(g) ? `<span class="tag community">${M.icon('chats')} ${M.esc(M.tx('wa_comunidade'))}</span>`
    : g.badge === 'oficial' ? '<span class="tag">Grupo</span><span class="tag blue">Oficial</span>' : '<span class="tag">Grupo</span>');
  M.groupEnterLabel = (g) => (isCom(g) ? 'Entrar na comunidade' : 'Entrar no grupo');
  M.gameTag = (g) => (isCom(g) && !g.modality_id ? '' : g.modality_id ? `<span class="tag game-tag" title="${M.esc(g.modality || '')}" style="--game:${M.gameColor(g.modality_id)}">${M.esc(g.modality_short || g.modality)}</span>` : '<span class="tag game-tag">Variado</span>');
  const subCount = (g) => (g.sub_groups || []).length;
  M.communityLine = (g) => (isCom(g) && subCount(g) ? `<p class="small"><b>${M.plural(subCount(g), 'grupo dentro', 'grupos dentro')}</b> · escolha o seu ao entrar</p>` : '');
  M.subGroupsList = (g) => (isCom(g) && subCount(g) ? `<details class="sub-groups"><summary class="small">Ver os grupos da comunidade</summary><ul class="plain stack small">${g.sub_groups.map((x) =>
    `<li>${M.esc(x.nome)}${x.pessoas != null ? ` <span class="dim">· ${num(x.pessoas)} ${x.pessoas === 1 ? 'pessoa' : 'pessoas'}</span>` : ''}</li>`).join('')}</ul></details>` : '');
  // Lote 6G (pedido do dono): no lugar de "vagas sobrando", quantas pessoas tem no grupo (número grande) e, pequeno, há quanto tempo
  // foi contado. Lotado: "Lotado · N pessoas" e o "Entrar" some.
  M.pessoas = (n) => `${num(n)} ${n === 1 ? 'pessoa' : 'pessoas'}`;
  M.updatedAgo = (iso, now = Date.now()) => {
    if (!iso) return '';
    const min = Math.max(0, Math.floor((now - new Date(iso)) / 60000));
    return min > 180 ? 'atualizado há mais de 3 h' : min < 1 ? 'atualizado agora' : min < 60 ? `atualizado há ${min} min` : `atualizado há ${Math.floor(min / 60)} h`;
  };
  M.hasPeople = (g) => g.members_count != null && (g.kind === 'serie' || g.members_count > 0 || !!g.members_counted_at);
  M.peopleBig = (g) => {
    if (!M.hasPeople(g)) return g.members_range ? `<p class="small dim">${M.esc(M.GROUP_RANGES[g.members_range] || '')} membros (informado por quem indicou)</p>` : '';
    const ago = M.updatedAgo(g.members_counted_at);
    return `<p class="g-people">${g.full && g.kind !== 'serie' ? '<span class="g-full">Lotado</span> · ' : ''}<b class="g-n">${num(g.members_count)}</b> ${g.members_count === 1 ? 'pessoa' : 'pessoas'}</p>${ago ? `<p class="small dim g-ago">${ago}</p>` : ''}`;
  };
  M.groupCard = (g) => {
    const esc = M.esc;
    const tags = [g.city && g.uf ? `${g.city}/${g.uf}` : g.uf, g.language !== 'pt' || g.kind === 'serie' ? M.LANGS[g.language] || g.language : null, ...(g.tags || [])].filter(Boolean);
    const enter = g.full ? (g.next_link ? `<a class="btn blue" href="${esc(g.next_link)}" target="_blank" rel="noopener noreferrer">${M.icon('route')} Ir para o próximo</a>` : '')
      : g.kind !== 'serie' && M.joined.has(g.slug) ? M.joinedMark(g.slug)
      : `<a class="btn blue" href="${esc(g.link)}" target="_blank" rel="noopener noreferrer"${g.kind === 'serie' ? '' : ` data-join="${esc(g.slug)}" data-join-name="${esc(g.name)}"`}>${M.icon(isCom(g) ? 'chats' : 'group')} ${M.groupEnterLabel(g)}</a>`;
    return `<article class="card stack group-card${isCom(g) ? ' community' : ''}">
      <h3>${esc(g.name)}${g.kind === 'serie' ? ` <span class="dim">· ${M.plural(g.count, 'grupo', 'grupos')}</span>` : ''}</h3>
      <div class="row small">${M.groupBadge(g)}${M.gameTag(g)}${g.is_demo ? `<span class="tag">${esc(M.tx('demo_notice'))}</span>` : ''}${tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
      ${M.communityLine(g)}
      ${M.peopleBig(g)}
      ${g.description ? `<p class="small">${esc(g.description)}</p>` : ''}
      ${g.torcida ? `<p class="small"><a href="/comunidade/${esc(g.torcida.slug)}">${esc(g.torcida.name)}</a></p>` : g.venue_slug ? `<p class="small"><a href="/toca/${esc(g.venue_slug)}">${esc(g.venue_name)}</a></p>` : ''}
      <div class="row">${enter}${g.kind === 'serie' ? '' : `<button class="btn ghost small-btn" type="button" data-report="${esc(g.slug)}">O link não funciona</button>`}</div>
      ${g.kind === 'serie' ? `<details><summary class="small">Ver os ${g.count} grupos</summary><ul class="plain stack">${g.groups.map((x) => `<li class="row small">
        <span style="flex:1 1 10rem">${esc(x.name)}${x.members_count != null ? ` <span class="dim">· ${M.pessoas(x.members_count)}</span>` : ''}${x.full ? ' <span class="tag full">Lotado</span>' : ''}</span>
        ${x.full ? '' : `<a class="btn ghost small-btn" href="${esc(x.link)}" target="_blank" rel="noopener noreferrer">Entrar</a>`}
        <button class="btn ghost small-btn" type="button" data-report="${esc(x.slug)}">O link não funciona</button></li>`).join('')}</ul></details>` : ''}
      ${M.subGroupsList(g)}
    </article>`;
  };
  // ---------- Lote 6E: "Entrei" (só no aparelho) e série como seção aberta, um bloco e um "Entrar" por grupo ----------
  const JOIN_KEY = 'mapa_grupos_entrei';
  M.joined = {
    all() { try { return JSON.parse(localStorage.getItem(JOIN_KEY) || '{}') || {}; } catch { return {}; } },
    has(slug) { return !!M.joined.all()[slug]; },
    add(slug, name) { const a = M.joined.all(); a[slug] = { name: name || slug, at: new Date().toISOString() }; localStorage.setItem(JOIN_KEY, JSON.stringify(a)); },
    del(slug) { const a = M.joined.all(); delete a[slug]; localStorage.setItem(JOIN_KEY, JSON.stringify(a)); },
  };
  M.joinedMark = (slug) => (M.joined.has(slug) ? `<span class="joined-mark"><span class="tag joined">${M.icon('check')} Entrei</span><button class="btn ghost small-btn" type="button" data-unjoin="${M.esc(slug)}">desmarcar</button></span>` : '');
  // Um único ouvinte por caixa: tocar em [data-join] marca "Entrei" (o link segue abrindo o grupo); [data-unjoin] desmarca.
  M.bindJoin = (box, redraw) => box.addEventListener('click', (e) => {
    const a = e.target.closest('[data-join]'), u = e.target.closest('[data-unjoin]');
    if (a) { M.joined.add(a.dataset.join, a.dataset.joinName); setTimeout(redraw, 300); }
    if (u) { e.preventDefault(); M.joined.del(u.dataset.unjoin); redraw(); }
  });
  const SERIE_SHOW = 12;
  const serieNum = (x, i) => (x.n != null ? x.n : i + 1);
  M.serieBlock = (x, i) => {
    const esc = M.esc, n = serieNum(x, i), cap = x.capacity, pc = x.members_count;
    const pct = cap && pc != null ? Math.min(100, Math.round((100 * pc) / cap)) : null;
    const joined = M.joined.has(x.slug);
    // Lote 6G: "#N · 226 pessoas" (sem "vagas"); a barra continua mostrando quanto o grupo já encheu.
    return `<div class="sg${x.full ? ' full' : ''}${joined ? ' joined' : ''}" data-sg="${esc(x.slug)}">
      <span class="sg-n">#${n}</span>
      ${pc != null ? `<b class="sg-pc">${num(pc)}</b>` : ''}
      ${pct != null ? `<span class="sg-bar" role="img" aria-label="${num(pc)} de ${num(cap)} pessoas"><span style="width:${pct}%"></span></span>` : ''}
      <span class="small sg-free">${x.full ? `Lotado${pc != null ? ' · ' + M.pessoas(pc) : ''}` : pc != null ? (pc === 1 ? 'pessoa' : 'pessoas') : '&nbsp;'}</span>
      ${joined ? M.joinedMark(x.slug) : x.full ? '' : `<a class="btn blue sg-go" href="${esc(x.link)}" target="_blank" rel="noopener noreferrer" data-join="${esc(x.slug)}" data-join-name="${esc(x.name)}" aria-label="Entrar no grupo #${n}">Entrar</a>`}
    </div>`;
  };
  M.serieRow = (x, i) => {
    const esc = M.esc, n = serieNum(x, i), pc = x.members_count;
    return `<li class="row small sg-row${x.full ? ' full' : ''}" data-sg="${esc(x.slug)}"><span style="flex:1 1 8rem"><b>#${n}</b>${pc != null ? ` · ${num(pc)} ${pc === 1 ? 'pessoa' : 'pessoas'}` : ''}${x.full ? ' · <span class="tag full">Lotado</span>' : ''}</span>
      ${M.joined.has(x.slug) ? M.joinedMark(x.slug) : x.full ? '' : `<a class="btn blue small-btn" href="${esc(x.link)}" target="_blank" rel="noopener noreferrer" data-join="${esc(x.slug)}" data-join-name="${esc(x.name)}" aria-label="Entrar no grupo #${n}">Entrar</a>`}</li>`;
  };
  // st = { free: só com vaga, all: ver todos }. Mais de 12 grupos: os 12 primeiros com vaga e "Ver todos os N".
  M.serieSection = (g, st = {}, mode = 'mosaico') => {
    const esc = M.esc;
    // Lote 6G: com vaga primeiro, depois pelo número.
    const list = g.groups.map((x, i) => ({ ...x, n: serieNum(x, i) })).sort((a, b) => a.full - b.full || a.n - b.n);
    const big = list.length > SERIE_SHOW;
    let shown = st.free ? list.filter((x) => !x.full) : list;
    if (big && !st.all) shown = list.filter((x) => !x.full).slice(0, SERIE_SHOW);
    // Lote 6G: "FURIA CS2 · 7.857 pessoas em 45 grupos" e, pequeno, quando foi contado.
    const ago = M.updatedAgo(g.members_counted_at);
    return `<section class="stack serie-sec card" data-serie="${esc(g.series)}" style="--game:${M.gameColor(g.modality_id)}">
      <h3 class="serie-title">${esc(g.name)} <span class="dim">· ${M.pessoas(g.members_count || 0)} em ${M.plural(g.count, 'grupo', 'grupos')}</span></h3>
      ${ago ? `<p class="small dim g-ago">${ago}</p>` : ''}
      <div class="row small">${M.groupBadge(g)}${M.gameTag(g)}${g.is_demo ? `<span class="tag">${esc(M.tx('demo_notice'))}</span>` : ''}</div>
      <div class="row serie-tools">${g.full ? '<span class="tag full">Todos lotados</span>' : `<a class="btn blue" href="${esc(g.link)}" target="_blank" rel="noopener noreferrer">${M.icon('route')} Entrar no próximo com vaga</a>`}
        <label class="check small"><input type="checkbox" data-sfree${st.free ? ' checked' : ''}><span>Só com vaga</span></label></div>
      ${mode === 'lista' ? `<ul class="plain stack serie-rows">${shown.map((x) => M.serieRow(x, 0)).join('')}</ul>` : `<div class="serie-grid">${shown.map((x) => M.serieBlock(x, 0)).join('')}</div>`}
      ${!shown.length ? '<p class="small dim">Nenhum grupo com vaga agora.</p>' : ''}
      ${big && !st.all ? `<button class="btn ghost" type="button" data-sall>Ver todos os ${list.length}</button>` : ''}
    </section>`;
  };
  M.GROUP_RANGES = { ate_50: 'até 50', '50_200': '50 a 200', '200_500': '200 a 500', '500_1000': '500 a 1.000', '1000_mais': 'mais de 1.000' };
  M.bindGroupReports = (box) => box.querySelectorAll('[data-report]').forEach((b) => b.addEventListener('click', async () => {
    const reason = prompt('O que aconteceu? (opcional)', '');
    if (reason === null) return;
    try { await M.api(`/api/groups/${encodeURIComponent(b.dataset.report)}/report`, { method: 'POST', body: { reason } }); b.textContent = 'Aviso enviado. Obrigado!'; }
    catch (ex) { b.textContent = ex.message; }
    b.disabled = true;
  }));
  // ---------- Lote 6C: jogos (cor e ícone desenhado, sem logo de terceiros), mosaico de grupos, chips de jogo ----------
  const GAME_N = { cs2: 1, valorant: 2, lol: 3, r6: 4, 'rocket-league': 5, pubg: 6, 'pubg-mobile': 7, fortnite: 8, crossfire: 9, 'kings-league': 10, futebol: 11 };
  const GAME_INI = { cs2: 'CS2', valorant: 'VAL', lol: 'LoL', r6: 'R6', 'rocket-league': 'RL', pubg: 'PUBG', 'pubg-mobile': 'PM', fortnite: 'FN', crossfire: 'CF', 'kings-league': 'KL', futebol: 'FUT' };
  const gameN = (id) => { if (!id) return 12; if (GAME_N[id]) return GAME_N[id]; let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return (h % 11) + 1; };
  const SHAPES = ['<rect x="2.5" y="2.5" width="19" height="19"/>', '<circle cx="12" cy="12" r="9.5"/>', '<path d="M12 1.5L22.5 12 12 22.5 1.5 12z"/>',
    '<path d="M7 2.5h10l5 9.5-5 9.5H7l-5-9.5z"/>', '<path d="M2.5 6.5h19v11h-19z"/>'];
  M.gameColor = (id) => `var(--game-${gameN(id)})`;
  M.gameIcon = (id, name) => {
    const ini = GAME_INI[id] || (id ? String(name || id).split(/[\s-]+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase() : '+');
    return `<svg class="game-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">${SHAPES[gameN(id) % SHAPES.length]}<text x="12" y="${ini.length > 2 ? 14.6 : 15.4}" text-anchor="middle" font-size="${ini.length > 3 ? 5.4 : ini.length > 2 ? 6.6 : 8.4}" font-weight="800" fill="currentColor" stroke="none">${M.esc(ini)}</text></svg>`;
  };
  // Bloco do mosaico: faixa com a cor e o ícone do jogo, nome do grupo ou da série, "N grupos", pessoas, selo e "Entrar" (mesmas regras do cartão).
  M.groupTile = (g) => {
    const esc = M.esc;
    const badge = M.groupBadge(g);
    const enter = g.full ? (g.next_link ? `<a class="btn blue" href="${esc(g.next_link)}" target="_blank" rel="noopener noreferrer">Ir para o próximo</a>` : '')
      : g.kind !== 'serie' && M.joined.has(g.slug) ? M.joinedMark(g.slug)
      : `<a class="btn blue" href="${esc(g.link)}" target="_blank" rel="noopener noreferrer"${g.kind === 'serie' ? '' : ` data-join="${esc(g.slug)}" data-join-name="${esc(g.name)}"`}>${M.icon(isCom(g) ? 'chats' : 'group')} ${M.groupEnterLabel(g)}</a>`;
    return `<article class="tile${isCom(g) ? ' community' : ''}" style="--game:${isCom(g) ? 'var(--community)' : M.gameColor(g.modality_id)}">
      <div class="tile-band">${isCom(g) ? `${M.icon('chats')}<span>${esc(M.tx('wa_comunidade'))}</span>` : `${M.gameIcon(g.modality_id, g.modality)}<span title="${esc(g.modality || '')}">${esc(g.modality_short || g.modality || 'Variado')}</span>`}</div>
      <h3>${esc(g.name)}</h3>
      ${g.kind === 'serie' ? `<p class="small"><b>${M.plural(g.count, 'grupo', 'grupos')}</b></p>` : ''}
      ${M.communityLine(g)}
      ${M.hasPeople(g) ? M.peopleBig(g) : g.members_range ? `<p class="small dim">${esc(M.GROUP_RANGES[g.members_range] || '')} (informado)</p>` : ''}
      <p class="row small">${badge}${g.is_demo ? `<span class="tag">${esc(M.tx('demo_notice'))}</span>` : ''}</p>
      ${enter ? `<div class="tile-cta">${enter}</div>` : ''}
      ${M.subGroupsList(g)}
    </article>`;
  };
  // Chips de jogo: TODAS as modalidades ativas da frente, mesmo com 0 (chip apagado com "0"). A lista vem de /api/modalities.
  // Lote 6D: chip = sigla + contagem (nome longo no title e no aria-label). A fileira quebra linha (.chip-row), sem rolagem lateral.
  M.gameShort = (m) => (m && (m.short_name || m.name)) || '';
  M.modChips = (mods, countOf, selected) => mods.map((m) => {
    const n = countOf(m.id);
    return `<button class="btn ghost chip${n ? '' : ' zero'}" type="button" data-jogo="${M.esc(m.id)}" aria-pressed="${selected === m.id}" title="${M.esc(m.name)}" aria-label="${M.esc(m.name)}: ${n}" style="--game:${M.gameColor(m.id)}">${M.esc(M.gameShort(m))} <span class="n" aria-hidden="true">${n}</span></button>`;
  }).join('');
  // Seções por estado (Nacional → UFs → Internacional), com a função pura de /js/secoes.js.
  // Lote 6E: sem nenhum item com UF, nada de título "Nacional" sozinho: a lista vem direto (um bloco sem título, mesma ordem).
  M.bySections = (list, render) => ((secs) => (secs.some((x) => x.key.startsWith('uf:')) ? secs : [{ key: 'todos', title: '', items: secs.flatMap((x) => x.items) }]))(window.MS ? window.MS.sections(list) : [{ key: 'todos', title: '', items: list }])
    .map((s) => `<section class="stack state-section" data-secao="${M.esc(s.key)}">${s.title ? `<h2 class="section-title">${M.esc(s.title)} <span class="dim small">${s.items.length}</span></h2>` : ''}${render(s.items)}</section>`).join('');
  M.COUNTRIES = { PT: 'Portugal', US: 'Estados Unidos', AR: 'Argentina', CL: 'Chile', PY: 'Paraguai', UY: 'Uruguai', MX: 'México', CA: 'Canadá', GB: 'Reino Unido',
    IE: 'Irlanda', ES: 'Espanha', FR: 'França', DE: 'Alemanha', IT: 'Itália', JP: 'Japão', AU: 'Austrália' };
  M.countryName = (c) => M.COUNTRIES[c] || c;
  // País: lista curta + "Outro" (sigla de 2 letras).
  M.countryField = (name = 'country', value = '') => `<div class="row" style="flex-wrap:nowrap">
      <label style="flex:1">País<select name="${name}"><option value="">Escolha</option>${Object.entries(M.COUNTRIES).map(([k, v]) => `<option value="${k}"${value === k ? ' selected' : ''}>${M.esc(v)}</option>`).join('')}
        <option value="outro"${value && !M.COUNTRIES[value] ? ' selected' : ''}>Outro</option></select></label>
      <label style="width:7rem" data-other-country${value && !M.COUNTRIES[value] ? '' : ' hidden'}>Sigla<input name="${name}_other" maxlength="2" value="${value && !M.COUNTRIES[value] ? M.esc(value) : ''}" placeholder="ex.: NL" autocapitalize="characters"></label></div>`;
  M.bindCountry = (form, name = 'country') => {
    const sel = form.elements[name], other = form.querySelector('[data-other-country]');
    sel.addEventListener('change', () => { other.hidden = sel.value !== 'outro'; });
  };
  M.countryFrom = (form, name = 'country') => { const v = form.elements[name].value; return (v === 'outro' ? form.elements[name + '_other'].value : v).trim().toUpperCase(); };
  M.gamesField = (mods, sel = [], legend = 'Jogos que você acompanha') => `<fieldset class="stack games-field"><legend>${M.esc(legend)}</legend><div class="chips">${mods.map((m) =>
    `<label class="check chip-check" title="${M.esc(m.name)}" style="--game:${M.gameColor(m.id)}"><input type="checkbox" name="games" value="${M.esc(m.id)}" aria-label="${M.esc(m.name)}"${sel.includes(m.id) ? ' checked' : ''}><span>${M.esc(M.gameShort(m))}</span></label>`).join('')}</div></fieldset>`;
  M.gamesFrom = (form) => [...form.querySelectorAll('input[name="games"]:checked')].map((i) => i.value);

  // ---------- Lote 6C: "Tem um negócio e quer apoiar uma watch party?" (popup com o MESMO formulário de /apoiar) ----------
  M.supportFields = () => {
    const ap = cfg.apoios || { categorias: [], formas: [] };
    return `<label>Nome do negócio<input name="business" required maxlength="100"></label>
      <label>Categoria<select name="category" required><option value="">Escolha</option>${ap.categorias.filter((c) => !c.bloqueada).map((c) => `<option value="${M.esc(c.id)}">${M.esc(c.nome)}</option>`).join('')}</select></label>
      <div class="row" style="flex-wrap:nowrap">
        <label style="flex:1">Cidade<input name="city" required></label>
        <label style="width:6.5rem">UF<select name="uf"><option value="">-</option>${M.ufOptions()}</select></label>
      </div>
      <fieldset class="stack"><legend>Como quer apoiar</legend>
        ${ap.formas.map((x) => `<label class="check"><input type="checkbox" name="forms" value="${M.esc(x.id)}"><span>${M.esc(x.nome)}</span></label>`).join('')}
      </fieldset>
      <label>Mensagem (opcional)<textarea name="message" rows="3" maxlength="300"></textarea></label>
      <label>Seu nome (responsável pelo negócio)<input name="rname" required maxlength="80" autocomplete="name"></label>
      <label>Seu WhatsApp<input name="rwhatsapp" required inputmode="tel" autocomplete="tel" placeholder="(11) 98765-4321"></label>
      <label>Site ou Instagram do negócio (opcional)<input name="site" type="url" maxlength="300" placeholder="https://"></label>
      <label class="check"><input type="checkbox" name="consent"><span>${M.esc(M.tx('support_consent'))}</span></label>
      <button class="btn primary" type="submit">${M.icon('send')} Enviar</button>
      <p class="err" role="alert" hidden></p>`;
  };
  // Envia para /api/apoios (só a organização vê). `origin` = { torcida, toca } (slug), ignorada pelo servidor se não estiver aprovada.
  M.bindSupportForm = (f, origin, onDone) => {
    M.cityInput(f.city, f.uf);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = f.querySelector('.err');
      err.hidden = true;
      try {
        await M.api('/api/apoios', { method: 'POST', body: {
          business: f.business.value, category: f.category.value, city: f.city.value, uf: f.uf.value,
          forms: [...f.querySelectorAll('[name="forms"]:checked')].map((x) => x.value), message: f.message.value,
          responsible: { name: f.rname.value, whatsapp: f.rwhatsapp.value }, site: f.site.value.trim() || null, consent: f.consent.checked,
          torcida: origin.torcida || null, toca: origin.toca || null,
        } });
        onDone();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
  };
  M.SUPPORT_TITLE = 'Tem um negócio e quer apoiar uma watch party?';
  // <dialog> modal: foco preso (o resto da página fica inerte e o Tab dá a volta), Esc fecha, botão "Fechar" com rótulo; o foco volta a quem abriu.
  M.openSupport = (origin = {}) => {
    let dlg = M.$('#support-dialog');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'support-dialog'; dlg.className = 'modal'; dlg.setAttribute('aria-labelledby', 'support-title');
      document.body.append(dlg);
    }
    const opener = document.activeElement;
    dlg.innerHTML = `<button class="btn close" type="button" aria-label="Fechar">${M.icon('close')}</button>
      <h2 id="support-title">${M.esc(M.SUPPORT_TITLE)}</h2>
      <p class="small">${M.esc(M.tx('support_intro'))}</p>
      ${origin.name ? `<p class="card small">Apoio a: <b>${M.esc(origin.name)}</b></p>` : ''}
      <form class="stack" novalidate>${M.supportFields()}</form>`;
    const close = () => { if (dlg.open) dlg.close(); };
    dlg.querySelector('.close').addEventListener('click', close);
    dlg.addEventListener('close', () => { if (opener && opener.focus) opener.focus(); }, { once: true });
    dlg.onclick = (e) => { if (e.target === dlg) close(); };
    dlg.onkeydown = (e) => {
      if (e.key !== 'Tab') return;
      const f = [...dlg.querySelectorAll('button, input, select, textarea, a[href]')].filter((x) => !x.disabled && !x.closest('[hidden]'));
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    };
    M.bindSupportForm(dlg.querySelector('form'), origin, () => {
      dlg.querySelector('form').outerHTML = `<div class="stack" role="status"><p class="ok">${M.esc(M.tx('support_done'))}</p>
        <button class="btn ghost" type="button" data-close>Fechar</button></div>`;
      dlg.querySelector('[data-close]').addEventListener('click', close);
      dlg.querySelector('[data-close]').focus();
    });
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    (dlg.querySelector('input, select') || dlg).focus();
    return dlg;
  };
  // Links "Tem um negócio e quer apoiar?" (data-apoiar) abrem o popup; sem <dialog> no navegador, seguem para /apoiar.
  M.bindSupport = (root = document) => root.querySelectorAll('[data-apoiar]').forEach((a) => a.addEventListener('click', (e) => {
    if (typeof HTMLDialogElement === 'undefined') return;
    e.preventDefault();
    M.openSupport({ torcida: a.dataset.torcida || null, toca: a.dataset.toca || null, name: a.dataset.name || null });
  }));
  M.supportLink = (origin = {}, text = M.SUPPORT_TITLE) => {
    const qs = origin.torcida ? `?torcida=${encodeURIComponent(origin.torcida)}` : origin.toca ? `?toca=${encodeURIComponent(origin.toca)}` : '';
    return `<a class="btn ghost support-btn" href="/apoiar${qs}" data-apoiar${origin.torcida ? ` data-torcida="${M.esc(origin.torcida)}"` : ''}${origin.toca ? ` data-toca="${M.esc(origin.toca)}"` : ''}${origin.name ? ` data-name="${M.esc(origin.name)}"` : ''}>${M.icon('heart')} ${M.esc(text)}</a>`;
  };

  // ---------- Lote 6C: jornada até {organizada}. Números e benefícios SÓ do config/torcidas.json ----------
  M.jornadaSteps = () => {
    const tc = M.tcfg(), J = tc.jornada || {}, B = tc.beneficios || {};
    const ef = `${M.memberLabel('efetivo')} ou ${M.memberLabel('assiduo')}`;
    const nivel = (n) => ({ id: n.id, nome: n.nome, min: n.min,
      req: n.min ? `${M.plural(n.min, 'membro', 'membros')} ${ef}` : `${M.t('coletivo')} aprovada, com qualquer número de membros`, como: (J[n.id] || {}).como || '', ben: B[n.id] || [] });
    return [
      { id: 'grupo', nome: (J.grupo || {}).nome || 'Grupo cadastrado', req: (J.grupo || {}).requisito || '', como: (J.grupo || {}).como || '', ben: B.grupo || [] },
      ...(tc.niveis || []).map(nivel),
      { id: 'organizada', nome: M.t('organizada'), min: tc.organizada_min_efetivos, caps: tc.organizada_min_capitaes,
        req: `${M.plural(tc.organizada_min_efetivos, 'membro', 'membros')} ${ef}, ${tc.organizada_min_capitaes} ${M.t('lideres')} e aprovação da organização`,
        como: (J.organizada || {}).como || '', ben: B.organizada || [] },
    ];
  };
  // Benefício "em análise" SEMPRE com a etiqueta; nunca como promessa.
  M.beneficioHtml = (b) => `<li>${M.esc(b.texto)}${b.status === 'ativo' ? '' : ` <span class="tag analise">em análise</span>`}</li>`;
  // `p` (opcional) = progresso real da {coletivo}: { approved, organizada, level, effective, captains }.
  M.jornadaCurrent = (p) => (!p ? null : !p.approved ? 'grupo' : p.organizada ? 'organizada' : p.level || 'n1');
  M.jornadaHtml = (p) => {
    const steps = M.jornadaSteps(), cur = M.jornadaCurrent(p), ci = steps.findIndex((s) => s.id === cur);
    const falta = (s) => {
      if (!p || s.id === 'grupo') return '';
      if (s.id === 'organizada') {
        const fe = Math.max(0, s.min - p.effective), fc = Math.max(0, s.caps - p.captains);
        return fe || fc ? `<p class="small"><b>${M.falta(fe + fc, true)}:</b> ${[fe ? `${M.plural(fe, 'membro', 'membros')} ${M.esc(M.memberLabel('efetivo'))} ou ${M.esc(M.memberLabel('assiduo'))}` : '', fc ? M.plural(fc, M.t('lider'), M.t('lideres')) : ''].filter(Boolean).join(' e ')}</p>` : '<p class="small"><b>Requisitos cumpridos.</b> Falta a aprovação da organização.</p>';
      }
      const n = Math.max(0, s.min - p.effective);
      return n ? `<p class="small"><b>${M.falta(n, true)} ${M.plural(n, 'membro', 'membros')} ${M.esc(M.memberLabel('efetivo'))} ou ${M.esc(M.memberLabel('assiduo'))}.</b></p>` : '';
    };
    return `<ol class="jornada">${steps.map((s, i) => {
      const st = !p ? '' : i < ci ? 'done' : i === ci ? 'current' : i === ci + 1 ? 'next' : '';
      return `<li class="step ${st}"${st === 'current' ? ' aria-current="step"' : ''}>
        <p class="step-head"><span class="step-n">${i}</span> <b>${M.esc(s.nome)}</b>${st === 'done' ? ` <span class="tag">${M.icon('check')} feito</span>` : st === 'current' ? ' <span class="tag accent">você está aqui</span>' : ''}</p>
        <p class="small">${M.esc(s.req)}</p>
        ${s.como ? `<p class="small dim">Como: ${M.esc(s.como)}</p>` : ''}
        ${st === 'next' ? falta(s) : ''}
        ${s.ben.length ? `<ul class="small benefits">${s.ben.map(M.beneficioHtml).join('')}</ul>` : ''}
      </li>`;
    }).join('')}</ol>`;
  };
  M.jornadaResumo = () => `<section class="card stack jornada-resumo"><h2>${M.esc(M.fill('Como virar {organizada}'))}</h2>
      <p class="small">${M.jornadaSteps().map((s) => `${M.esc(s.nome)}${s.min ? ` (${s.min})` : ''}`).join(' → ')}</p>
      <p class="small dim">Os números contam membros ${M.esc(M.memberLabel('efetivo'))} ou ${M.esc(M.memberLabel('assiduo'))} (com check-in na ${M.esc(M.t('toca_oficial'))}).</p>
      <p><a class="btn ghost" href="/comunidades/jornada">Ver o passo a passo e os benefícios</a></p></section>`;

  // ---------- Lote 6C: eventos (oficiais do admin × da {coletivo}) ----------
  const KIND = { watch_party: 'Watch party', caravana: 'Caravana', encontro: 'Encontro', jogar_junto: 'Jogar junto' };
  M.EVENT_KINDS = KIND;
  M.eventCard = (e) => {
    const esc = M.esc;
    const where = e.venue ? `<a href="/toca/${esc(e.venue.slug)}">${esc(e.venue.name)}</a>` : esc(e.place_text || '');
    const loc = [e.city, e.uf].filter(Boolean).join('/') || (e.country && e.country !== 'BR' ? M.countryName(e.country) : '');
    return `<article class="card stack event-card" style="--game:${M.gameColor(e.modality_id)}">
      <p class="row small">${e.origin === 'oficial' ? '<span class="tag blue">Oficial</span>' : `<span class="tag accent">Da ${esc(M.t('coletivo').toLowerCase())} ${esc(e.torcida.name)}</span>`}
        <span class="tag">${esc(KIND[e.kind] || e.kind)}</span>${e.match ? `<span class="tag game-tag" title="${esc(e.match.modality)}">${esc(e.match.modality_short || e.match.modality)}</span>` : ''}</p>
      <h3>${esc(e.title)}</h3>
      <p class="small"><b>${esc(M.fmtDate(e.starts_at))}</b>${e.match ? ` · ${esc(M.matchLabel(e.match))}` : ''}</p>
      <p class="small dim">${e.kind === 'caravana' ? 'Saída: ' : ''}${where}${loc ? ` · ${esc(loc)}` : ''}</p>
      ${e.destination ? `<p class="small">Destino: ${esc(e.destination)}</p>` : ''}
      ${e.seats ? `<p class="small">${M.plural(e.seats, 'vaga', 'vagas')}</p>` : ''}
      ${e.notes ? `<p class="small">${esc(e.notes)}</p>` : ''}
      ${e.sponsor ? `<p class="small dim">Apresentado por ${esc(e.sponsor)}</p>` : ''}
      ${e.origin === 'oficial' ? '' : `<p class="small"><a href="/comunidade/${esc(e.torcida.slug)}">Ver a ${esc(M.t('coletivo').toLowerCase())}</a></p>`}
    </article>`;
  };

  M.levelName = (k) => (M.tx('levels') || {})[k] || k;
  M.levelTag = (lv) => (lv && lv.level ? M.jargon(lv.level, `${M.icon('star')} ${M.esc(M.levelName(lv.level))}`, `level level-${M.esc(lv.level)}`) : '');
  M.levelMissing = (lv) => {
    if (!lv) return '';
    if (!lv.next) return M.tx('level_top');
    const tpl = lv.missing === 1 ? M.tx('level_missing_1') : M.tx('level_missing');
    return tpl.replace('{n}', lv.missing).replace('{nivel}', M.levelName(lv.next));
  };
  // Selos de troféu. fan = true usa o texto do torcedor (quem mais trouxe amigos).
  M.awardTags = (awards, fan = false) => (awards || []).map((a) => {
    const tpl = (M.tx(fan ? 'award_fan_place' : 'award_place') || [])[a.place - 1] || '';
    return `<span class="tag award place-${a.place}">${M.icon('star')} ${M.esc(tpl.replace('{temporada}', a.season))}</span>`;
  }).join('');
  const MISSION_LABEL = { rsvp: 'Dizer Eu vou', checkin: 'Fazer check-in presencial', invite: 'Trazer {n} amigos que façam check-in',
    predict: 'Dar palpite do placar', predict_hit: 'Acertar o placar exato' };
  M.missionLabel = (m) => MISSION_LABEL[m.type].replace('{n}', m.goal);
  // Lista de missões; com progresso só quando a API devolveu (torcedor cadastrado).
  M.missionsHtml = (data) => {
    if (!data || !data.match || !data.missions.length) return '<p class="dim">Sem missões para o próximo jogo ainda.</p>';
    return `<p class="small dim">${M.esc(M.matchLabel(data.match))} · ${M.esc(M.fmtDate(data.match.start_utc))}</p>
      <ul class="missions">${data.missions.map((m) => `<li class="card${m.done ? ' done' : ''}">
        <span>${m.done ? M.icon('check') : ''} ${M.esc(M.missionLabel(m))}</span>
        <span class="small">${m.progress != null ? `<b>${m.progress}/${m.goal}</b> · ` : ''}+${M.plural(m.points, 'ponto', 'pontos')}</span></li>`).join('')}</ul>`;
  };
  // Placares possíveis pelo formato (MD1/MD3/MD5); sem formato (futebol): 0 a 9 gols.
  M.scoreOptions = (bestOf) => {
    const md = /^MD\s*(\d+)$/i.exec(String(bestOf || '').trim());
    if (!md || Number(md[1]) % 2 === 0) return null;
    const w = (Number(md[1]) + 1) / 2, out = [];
    for (let l = 0; l < w; l++) out.push([w, l]);
    for (let l = w - 1; l >= 0; l--) out.push([l, w]);
    return out;
  };
  M.predictSummary = (a) => (a && a.total ? `${M.plural(a.total, 'palpite', 'palpites')} · ${a.win_pct}% em vitória da FURIA · mais votado ${a.top.furia}-${a.top.opp}` : 'Ninguém palpitou ainda.');
  M.openPredict = ({ match, onDone }) => {
    let sheet = M.$('#predict-sheet');
    if (!sheet) {
      sheet = document.createElement('section');
      sheet.id = 'predict-sheet'; sheet.className = 'sheet closed';
      sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-labelledby', 'predict-title');
      document.body.append(sheet);
    }
    const fan = M.fan.get();
    const opts = M.scoreOptions(match.best_of);
    const goals = Array.from({ length: 10 }, (_, i) => `<option>${i}</option>`).join('');
    sheet.innerHTML = `
      <button class="btn close" type="button" aria-label="Fechar">${M.icon('close')}</button>
      <h2 id="predict-title">Dar palpite</h2>
      <p class="dim">${M.esc(M.matchLabel(match))} · ${M.esc(M.fmtDate(match.start_utc))}${match.best_of ? ' · ' + M.esc(match.best_of) : ''}</p>
      <p class="small dim">${M.esc(M.tx('prediction_note'))}</p>
      <p class="small" id="pr-agg"></p>
      ${fan ? `<form class="stack" novalidate>
        ${opts ? `<div class="seg" role="group" aria-label="Placar">${opts.map(([f, o]) => `<label class="check"><input type="radio" name="score" value="${f}-${o}"><span>FURIA ${f} x ${o}</span></label>`).join('')}</div>`
          : `<div class="row"><label>FURIA<select name="furia">${goals}</select></label><label>${M.esc(match.opponent)}<select name="opp">${goals}</select></label></div>`}
        <button class="btn primary" type="submit">${M.icon('check')} Salvar palpite</button>
        <p class="err" role="alert" hidden></p>
      </form>` : '<p>Diga "Eu vou" em um local primeiro: o palpite usa o mesmo cadastro.</p>'}`;
    sheet.querySelector('.close').addEventListener('click', () => sheet.classList.add('closed'));
    M.api('/api/predictions/' + match.id).then((a) => { M.$('#pr-agg').textContent = M.predictSummary(a); }).catch(() => {});
    const form = sheet.querySelector('form');
    if (form) {
      M.api('/api/me', { headers: { 'X-Fan-Token': fan.token } }).then((me) => {
        const p = (me.predictions || []).find((x) => x.match_id === match.id);
        if (!p) return;
        if (opts) { const r = form.querySelector(`input[value="${p.furia}-${p.opp}"]`); if (r) r.checked = true; }
        else { form.furia.value = p.furia; form.opp.value = p.opp; }
      }).catch(() => {});
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const err = form.querySelector('.err'); err.hidden = true;
        const fd = new FormData(form);
        const [furia, opp] = opts ? String(fd.get('score') || '').split('-') : [fd.get('furia'), fd.get('opp')];
        if (furia === '' || furia == null) { err.textContent = 'Escolha um placar.'; err.hidden = false; return; }
        try {
          const r = await M.api('/api/predictions', { method: 'POST', body: { match_id: match.id, furia: Number(furia), opp: Number(opp) }, headers: { 'X-Fan-Token': fan.token } });
          form.outerHTML = `<p class="ok" role="status">Palpite salvo: FURIA ${r.prediction.furia} x ${r.prediction.opp}.</p>`;
          M.$('#pr-agg').textContent = M.predictSummary(r.aggregate);
          onDone && onDone(r);
        } catch (ex) {
          if (ex.status === 401) M.fan.clear();
          err.textContent = ex.message; err.hidden = false;
        }
      });
    }
    sheet.classList.remove('closed');
    (sheet.querySelector('input, select, button.btn.primary') || sheet).focus();
  };

  // ---------- Lote 4C: folhas de avaliação e de envio de foto ----------
  const sheetEl = (id, label) => {
    let sheet = M.$('#' + id);
    if (!sheet) {
      sheet = document.createElement('section');
      sheet.id = id; sheet.className = 'sheet closed';
      sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-label', label);
      document.body.append(sheet);
    }
    return sheet;
  };
  // item = entrada de /api/me/reviews (check-in válido do torcedor).
  M.openReview = ({ item, onDone }) => {
    const fan = M.fan.get();
    const sheet = sheetEl('review-sheet', 'Avaliar o local');
    const r = item.review || {};
    sheet.innerHTML = `
      <button class="btn close" type="button" aria-label="Fechar">${M.icon('close')}</button>
      <h2>Avalie o local</h2>
      <p class="dim">${M.esc(item.venue)}<br>${M.esc(M.matchLabel(item.match))}</p>
      <p class="small dim">${M.esc(M.tx('review_help'))}</p>
      <form class="stack" novalidate>
        <fieldset class="stack" style="border:1px solid var(--line);padding:.75rem"><legend>Nota do local</legend>
          <div class="stars">${[1, 2, 3, 4, 5].map((n) => `<label class="check"><input type="radio" name="rating" value="${n}" ${r.rating === n ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div></fieldset>
        <fieldset class="stack" style="border:1px solid var(--line);padding:.75rem"><legend>Voltaria?</legend>
          <div class="row"><label class="check"><input type="radio" name="again" value="1" ${r.again === true ? 'checked' : ''}><span>Sim</span></label>
          <label class="check"><input type="radio" name="again" value="0" ${r.again === false ? 'checked' : ''}><span>Não</span></label></div></fieldset>
        <label>Comentário (opcional, só a organização lê)<textarea name="comment" rows="3" maxlength="280">${M.esc(r.comment || '')}</textarea></label>
        <button class="btn primary" type="submit">${M.icon('check')} Enviar avaliação</button>
        <p class="err" role="alert" hidden></p>
      </form>`;
    const form = sheet.querySelector('form'), err = sheet.querySelector('.err');
    sheet.querySelector('.close').addEventListener('click', () => sheet.classList.add('closed'));
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.hidden = true;
      const fd = new FormData(form);
      if (!fd.get('rating') || !fd.get('again')) { err.textContent = 'Escolha a nota e responda se voltaria.'; err.hidden = false; return; }
      try {
        await M.api('/api/reviews', { method: 'POST', headers: { 'X-Fan-Token': fan.token },
          body: { screening_id: item.screening_id, rating: Number(fd.get('rating')), again: fd.get('again') === '1', comment: fd.get('comment') } });
        form.outerHTML = '<p class="ok" role="status">Avaliação registrada. Obrigado!</p>';
        onDone && onDone();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
    sheet.classList.remove('closed');
    (sheet.querySelector('input') || sheet).focus();
  };
  M.openPhoto = ({ slug, item, onDone }) => {
    const fan = M.fan.get();
    const sheet = sheetEl('photo-sheet', 'Enviar foto');
    sheet.innerHTML = `
      <button class="btn close" type="button" aria-label="Fechar">${M.icon('close')}</button>
      <h2>Enviar foto da torcida</h2>
      <p class="dim">${M.esc(M.matchLabel(item.match))}</p>
      <p class="small dim">${M.esc(M.tx('photo_help'))}</p>
      <form class="stack" novalidate>
        <label>Foto (JPEG ou PNG, até 5 MB)<input type="file" name="file" accept="image/jpeg,image/png" required></label>
        <label class="check"><input type="checkbox" name="consent" required><span>${M.esc(M.tx('photo_consent'))}</span></label>
        <button class="btn primary" type="submit">Enviar</button>
        <p class="err" role="alert" hidden></p>
      </form>`;
    const form = sheet.querySelector('form'), err = sheet.querySelector('.err');
    sheet.querySelector('.close').addEventListener('click', () => sheet.classList.add('closed'));
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.hidden = true;
      const f = form.file.files[0];
      const fail = (m) => { err.textContent = m; err.hidden = false; };
      if (!f) return fail('Escolha uma foto.');
      if (!['image/jpeg', 'image/png'].includes(f.type)) return fail('Só JPEG ou PNG.');
      if (f.size > 5 * 1024 * 1024) return fail('Foto maior que 5 MB.');
      if (!form.consent.checked) return fail('Marque a autorização para publicar.');
      const data = await new Promise((ok) => { const rd = new FileReader(); rd.onload = () => ok(rd.result); rd.readAsDataURL(f); });
      try {
        await M.api('/api/photos', { method: 'POST', headers: { 'X-Fan-Token': fan.token }, body: { venue: slug, match_id: item.match.id, consent: true, data } });
        form.outerHTML = '<p class="ok" role="status">Foto enviada! Ela aparece aqui depois de aprovada pela organização.</p>';
        onDone && onDone();
      } catch (ex) { fail(ex.message); }
    });
    sheet.classList.remove('closed');
    (sheet.querySelector('input') || sheet).focus();
  };
  M.partnerHtml = (p) => (p ? `<section class="card stack partner"><p class="small dim">Oferta do parceiro</p><p><b>${M.esc(p.offer)}</b></p>
    <p class="small">${p.until ? `Válida até ${M.esc(new Date(p.until + 'T12:00:00Z').toLocaleDateString('pt-BR'))}` : ''}${p.site ? `${p.until ? ' · ' : ''}<a href="${M.esc(p.site)}" target="_blank" rel="noopener noreferrer nofollow">Site do parceiro</a>` : ''}</p></section>` : '');

  // ---------- "Quero um local na minha cidade" (voto por cidade e frente) ----------
  // city = { nome, uf } opcional. Sem cidade: torcedor já cadastrado escolhe; sem cadastro, vale a cidade do cadastro.
  M.openVote = ({ city = null, onDone } = {}) => {
    let sheet = M.$('#vote-sheet');
    if (!sheet) {
      sheet = document.createElement('section');
      sheet.id = 'vote-sheet'; sheet.className = 'sheet closed';
      sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-labelledby', 'vote-title');
      document.body.append(sheet);
    }
    const fan = M.fan.get();
    const pickCity = !city && fan;
    sheet.innerHTML = `
      <button class="btn close" type="button" aria-label="Fechar">${M.icon('close')}</button>
      <h2 id="vote-title">${M.esc(M.tx('vote_title'))}</h2>
      <p class="row small"><span class="tag accent">${M.esc(M.t('nome'))}</span></p>
      <p class="dim small">${M.esc(M.tx('vote_help'))}</p>
      <form class="stack" novalidate>
        ${city ? `<p class="display" style="font-size:1.4rem">${M.esc(city.nome)}/${M.esc(city.uf)}</p>` : ''}
        ${pickCity ? `<div class="row" style="flex-wrap:nowrap"><label style="flex:1">Cidade<input name="vcity" required></label>
          <label style="width:6.5rem">UF<select name="vuf">${M.ufOptions()}</select></label></div>` : ''}
        ${fan ? `<p>Votando como <b>${M.esc(fan.first_name)}</b>.</p>` : M.fanFields()}
        <button class="btn primary" type="submit">${M.icon('plus')} Quero um local aqui</button>
        <p class="err" role="alert" hidden></p>
      </form>`;
    const form = sheet.querySelector('form'), err = sheet.querySelector('.err');
    if (!fan) M.cityInput(form.city, form.uf);
    if (pickCity) M.cityInput(form.vcity, form.vuf);
    sheet.querySelector('.close').addEventListener('click', () => sheet.classList.add('closed'));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.hidden = true;
      const fd = new FormData(form);
      const c = city || (pickCity ? { nome: fd.get('vcity'), uf: fd.get('vuf') } : { nome: fd.get('city'), uf: fd.get('uf') });
      const body = { frente: M.frente, city: c.nome, uf: c.uf };
      if (fan) body.fan_token = fan.token; else body.fan = M.fanFromForm(fd);
      try {
        const r = await M.api('/api/votos', { method: 'POST', body });
        if (r.fan_token) M.fan.set({ token: r.fan_token, ...r.fan });
        form.outerHTML = `<p class="ok" role="status">${r.already ? 'Você já tinha votado nesta cidade.' : 'Voto registrado!'} ${r.votes} ${r.votes === 1 ? 'voto' : 'votos'} em ${M.esc(r.city)}/${M.esc(r.uf)}.</p>`;
        onDone && onDone(r);
      } catch (ex) {
        if (ex.status === 401) M.fan.clear();
        err.textContent = ex.message; err.hidden = false;
      }
    });
    sheet.classList.remove('closed');
    (sheet.querySelector('input, button.btn.primary') || sheet).focus();
  };

  // ---------- Lote 6A: {coletivo} (nomes de nível e de status só do config/torcidas.json) ----------
  M.tcfg = () => cfg.torcidas || { niveis: [], membro: {} };
  M.memberLabel = (st) => M.tcfg().membro[st] || st;
  M.roleLabel = (role) => M.t(role === 'comandante' ? 'comandante' : 'lider');
  M.tLevelTag = (lv) => (lv && lv.nome ? (lv.id ? M.jargon(lv.id, `${M.icon('star')} ${M.esc(lv.nome)}`, 'accent') : `<span class="tag accent">${M.icon('star')} ${M.esc(lv.nome)}</span>`) : '');
  M.memberTag = (st) => M.jargon(st, M.esc(M.memberLabel(st)));
  // Conferência do 6A: {organizada} não mostra etiqueta de nível (o nível é contado em quem fez check-in; torcida que chega pronta começa em zero).
  M.tLevelOf = (c) => (c && c.organizada ? '' : M.tLevelTag(c && c.level));
  // "falta 1" / "faltam 2"
  M.falta = (n, cap) => { const w = n === 1 ? 'falta' : 'faltam'; return cap ? w[0].toUpperCase() + w.slice(1) : w; };
  M.bracoTag = (c) => (c.parent ? M.jargon('braco', M.esc(M.t('braco'))) : '');
  // Ajuste 2: o LUGAR oficial é {toca_oficial}; {braco} é a torcida ligada a uma {organizada}.
  M.seatText = (seat, link = true) => (seat
    ? `${M.jargon('toca_oficial', M.esc(M.t('toca_oficial')), 'plain')}: ${link ? `<a href="/toca/${M.esc(seat.slug)}">${M.esc(seat.name)}</a>` : M.esc(seat.name)}`
    : `Procurando ${M.esc(M.t('toca_oficial'))}`);
  M.organizadaTag = (c) => (c.organizada ? `<span class="tag blue">${M.icon('check')} ${M.esc(M.t('organizada'))}</span>` : '');
  M.tagChips = (tags) => (tags || []).map((t) => `<span class="tag">${M.esc(t)}</span>`).join('');
  // "{toca_oficial} de X" no mapa e na página do local (uma ou mais torcidas, com link). {braco}: "{toca_oficial} de X, sede da Y". Sem torcida: frase curta.
  const tLink = (t) => `<a href="/comunidade/${encodeURIComponent(t.slug)}">${M.esc(t.name)}</a>`;
  M.bracoDe = (par) => (par ? `${M.esc(M.t('braco').toLowerCase())} da ${tLink(par)}` : '');
  M.seatLine = (list) => (list && list.length
    ? `<p class="small">${M.jargon('toca_oficial', M.esc(M.t('toca_oficial')), 'plain')} de ${list.map((t) => tLink(t) + (t.parent ? `, ${M.bracoDe(t.parent)}` : '')).join('; ')}</p>`
    : `<p class="small dim">Ainda sem ${M.esc(M.t('coletivo').toLowerCase())} aqui.</p>`);
  // ---------- Lote 6C-2: parceiro declarado (cadastro do local, painel e evento). Só aparece em público depois da revisão. ----------
  // `site`: o evento não tem site. `cur`: declaração atual (para trocar). O "Não" esconde os campos e manda sem parceiro.
  M.partnerFields = ({ legend = 'Este local terá parceiro ou patrocinador nos jogos?', site = true, cur = null, prefix = 'pd' } = {}) => {
    const esc = M.esc, cats = (cfg.apoios || {}).categorias || [];
    return `<fieldset class="stack partner-decl" data-partner="${prefix}"><legend>${esc(legend)}</legend>
      <div class="row" role="radiogroup">
        <label class="check"><input type="radio" name="${prefix}_has" value="nao"${cur ? '' : ' checked'}><span>Não</span></label>
        <label class="check"><input type="radio" name="${prefix}_has" value="sim"${cur ? ' checked' : ''}><span>Sim</span></label>
      </div>
      <div class="stack" data-pfields${cur ? '' : ' hidden'}>
        <label>Nome do parceiro<input name="${prefix}_name" maxlength="80" value="${esc(cur?.name || '')}"></label>
        <label>Categoria<select name="${prefix}_category"><option value="">Escolha</option>${cats.map((c) => `<option value="${esc(c.id)}"${cur?.category === c.id ? ' selected' : ''}>${esc(c.nome)}</option>`).join('')}</select></label>
        <label>O que oferece à torcida (opcional)<input name="${prefix}_offer" maxlength="140" value="${esc(cur?.offer || '')}" placeholder="desconto, brinde, rodada…"></label>
        ${site ? `<label>Site ou Instagram (opcional)<input name="${prefix}_site" inputmode="url" maxlength="300" value="${esc(cur?.site || '')}" placeholder="https://"></label>` : ''}
        <p class="small dim">O parceiro aparece depois da revisão da organização (conferimos conflito com os patrocinadores da FURIA).</p>
      </div></fieldset>`;
  };
  M.bindPartner = (form, prefix = 'pd') => form.querySelectorAll(`input[name="${prefix}_has"]`).forEach((r) => r.addEventListener('change', () => {
    form.querySelector(`[data-partner="${prefix}"] [data-pfields]`).hidden = form.querySelector(`input[name="${prefix}_has"]:checked`)?.value !== 'sim';
  }));
  M.partnerFrom = (form, prefix = 'pd') => {
    if (form.querySelector(`input[name="${prefix}_has"]:checked`)?.value !== 'sim') return null;
    const v = (k) => (form.elements[`${prefix}_${k}`] ? form.elements[`${prefix}_${k}`].value.trim() : '');
    return { name: v('name'), category: v('category'), offer: v('offer'), ...(form.elements[`${prefix}_site`] ? { site: v('site') } : {}) };
  };
  M.PARTNER_STATUS = { pendente: 'em revisão pela organização', aprovado: 'aprovado', recusado: 'recusado' };
  M.sponsorLine = (name) => (name ? `<p class="small dim">Apresentada por ${M.esc(name)}</p>` : '');

  // ---------- Lote 5B: fórum ----------
  // Hora relativa em pt-BR: agora, há 5 min, há 2 h, ontem, depois DD/MM.
  M.ago = (iso) => {
    const t = new Date(iso), s = (Date.now() - t) / 1000;
    if (s < 60) return 'agora';
    if (s < 3600) return `há ${Math.floor(s / 60)} min`;
    if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (t >= new Date(today - 86400e3)) return 'ontem';
    return t.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  };
  // Só texto: escapa tudo e troca quebra de linha por <br>.
  M.textHtml = (s) => M.esc(s).replace(/\n/g, '<br>');
  M.forumCfg = () => cfg.forum || { tags: [], report_reasons: [] };
  M.tagLabel = (id) => (M.forumCfg().tags.find((x) => x.id === id) || {}).label || id;
  const PLACEHOLDER = { analise: 'Em análise pela organização', autor: 'Apagado pelo autor', org: 'Apagado pela organização', removido: 'Autor removido', oculto: 'Oculto pela organização' };
  M.forumPlaceholder = (ph) => PLACEHOLDER[ph] || '';
  M.forumMaskNote = () => `<p class="ok small" role="status">Tiramos telefone, e-mail ou link de grupo. Para grupos, use a página de <a href="/grupos">Grupos</a>.</p>`;
  M.authorHtml = (a, at, full = false) => {
    const who = a.org ? `<b>Organização</b> <span class="tag accent">${M.icon('check')} Oficial</span>` : a.removed || !a.name ? '<span class="dim">Autor removido</span>'
      : `<b>${M.esc(a.name)}</b>${full ? `${a.founder ? ' ' + M.founderTag() : ''} ${M.awardTags(a.awards, true)}` : ''}`;
    return `<span class="f-author">${who} <span class="dim">· ${M.esc(M.ago(at))}</span></span>`;
  };
  M.anchorChips = (an, links = false) => {
    const chip = (ic, label, href) => (links && href ? `<a class="tag" href="${M.esc(href)}">${M.icon(ic)} ${M.esc(label)}</a>` : `<span class="tag">${M.icon(ic)} ${M.esc(label)}</span>`);
    return [an.venue && chip('pin', an.venue.name, '/toca/' + encodeURIComponent(an.venue.slug)),
      an.city && chip('map', `${an.city.nome}/${an.city.uf}`, an.city.path),
      an.match && chip('calendar', `x ${an.match.opponent}`, null)].filter(Boolean).join('');
  };
  M.topicCard = (t) => {
    const ph = M.forumPlaceholder(t.placeholder);
    return `<a class="card forum-card" href="/forum/t/${t.id}">
      <span class="chips">${t.pinned ? '<span class="tag accent">Fixado</span>' : ''}${t.kind === 'enquete' ? '<span class="tag accent">Enquete</span>' : ''}<span class="tag">${M.esc(M.tagLabel(t.tag))}</span></span>
      <span class="f-title">${ph ? `<span class="dim">${M.esc(ph)}</span>` : M.esc(t.title)}</span>
      ${t.excerpt ? `<span class="f-excerpt dim">${M.esc(t.excerpt)}</span>` : ''}
      <span class="small">${M.authorHtml(t.author, t.created_at)}</span>
      ${t.anchors.venue || t.anchors.city || t.anchors.match ? `<span class="chips f-anchors">${M.anchorChips(t.anchors)}</span>` : ''}
      <span class="f-counts small dim"><span>${M.icon('chat')} ${t.replies_count}<span class="sr-only"> ${t.replies_count === 1 ? 'resposta' : 'respostas'}</span></span>
        <span>${M.icon('heart')} ${t.likes_count}<span class="sr-only"> ${t.likes_count === 1 ? 'curtida' : 'curtidas'}</span></span></span>
    </a>`;
  };
  // Grava o cadastro criado pela entrada leve (mesmo formato da confirmação de presença).
  M.saveFanFrom = (r) => { if (r && r.fan_token) M.fan.set({ token: r.fan_token, ...r.fan }); };
  // Corpo comum de escrita: token ou, sem cadastro, os campos da entrada leve.
  M.writerBody = (fd, extra) => {
    const fan = M.fan.get();
    return fan ? extra : { ...extra, fan: M.fanFromForm(fd), age_decl: fd.get('age_decl') };
  };
  M.writerHeaders = () => { const fan = M.fan.get(); return fan ? { 'X-Fan-Token': fan.token } : {}; };
  M.lightCheck = (fd) => {
    if (M.fan.get()) return null;
    if (String(fd.get('name') || '').trim().length < 2) return 'Diga como te chamam.';
    if (!String(fd.get('whatsapp') || '').trim()) return 'Informe seu WhatsApp.';
    if (!M.passOk(fd.get('password'))) return `Crie uma senha com pelo menos ${M.PASS_MIN} caracteres.`;
    if (!M.emailOk(fd.get('email'))) return 'Informe um e-mail válido.';
    if (!fd.get('age_decl')) return 'Responda a pergunta da idade.';
    if (!fd.get('consent_data')) return 'Marque a autorização de uso dos dados.';
    return null;
  };
  // Contador de caracteres para um textarea.
  M.counter = (ta, out) => { const f = () => { out.textContent = `${ta.value.length}/${ta.maxLength}`; }; ta.addEventListener('input', f); f(); };

  // Folha "Abrir tópico". venue = { slug, name } e city = { ibge, nome, uf } já ligam o tópico.
  M.openTopicSheet = ({ venue = null, city = null } = {}) => {
    const sheet = sheetEl('topic-sheet', 'Abrir tópico');
    const fan = M.fan.get();
    sheet.innerHTML = `
      <button class="btn close" type="button" aria-label="Fechar">${M.icon('close')}</button>
      <h2>Abrir tópico</h2>
      <form class="stack" novalidate>
        ${fan ? `<p class="small">Escrevendo como <b>${M.esc(fan.first_name)}</b>.</p>` : M.lightFields()}
        <fieldset class="choice-set" style="border:0 !important;padding:0 !important"><legend>Assunto</legend>
          <div class="choice" role="radiogroup" aria-label="Assunto">${M.forumCfg().tags.map((t) => `<label><input type="radio" name="tag" value="${M.esc(t.id)}" required>${M.esc(t.label)}</label>`).join('')}</div>
        </fieldset>
        <label>Título<input name="title" required minlength="5" maxlength="90"></label>
        <label>Texto<textarea name="body" required rows="5" maxlength="2000"></textarea><span class="small dim f-count" aria-live="polite"></span></label>
        <fieldset class="stack"><legend>Ligar a (opcional)</legend>
          ${venue ? `<p class="chips"><span class="tag">${M.icon('pin')} ${M.esc(venue.name)}</span></p>` : `<label>Local<input name="venue_q" autocomplete="off" placeholder="Busque pelo nome"></label><ul class="suggest" hidden></ul>`}
          ${city ? `<p class="chips"><span class="tag">${M.icon('map')} ${M.esc(city.nome)}/${M.esc(city.uf)}</span></p>` : ''}
          <label>Jogo<select name="match_id"><option value="">Nenhum</option></select></label>
        </fieldset>
        <p class="small dim">Aparece só seu primeiro nome. Não publique telefone nem endereço.</p>
        <button class="btn primary" type="submit">${M.icon('send')} Publicar</button>
        <p class="err" role="alert" hidden></p>
      </form>`;
    const form = sheet.querySelector('form'), err = sheet.querySelector('.err');
    M.counter(form.body, sheet.querySelector('.f-count'));
    sheet.querySelector('.close').addEventListener('click', () => sheet.classList.add('closed'));
    ['input', 'change'].forEach((ev) => form.addEventListener(ev, () => { err.hidden = true; }));
    M.api(M.withFront('/api/matches')).then((d) => {
      form.match_id.insertAdjacentHTML('beforeend', d.matches.filter((m) => m.status !== 'cancelado')
        .map((m) => `<option value="${m.id}">${M.esc(M.matchLabel(m))} · ${M.esc(M.fmtDate(m.start_utc))}</option>`).join(''));
    }).catch(() => {});
    let picked = venue ? venue.slug : null;
    if (!venue) {
      const input = form.venue_q, list = sheet.querySelector('.suggest');
      let venues = null;
      input.addEventListener('input', async () => {
        picked = null;
        venues = venues || await M.api(M.withFront('/api/venues')).catch(() => []);
        const qv = input.value.trim().toLowerCase();
        const hits = qv.length < 2 ? [] : venues.filter((v) => !v.is_demo && v.name.toLowerCase().includes(qv)).slice(0, 6);
        list.innerHTML = hits.map((v) => `<li><button type="button" data-slug="${M.esc(v.slug)}">${M.esc(v.name)} · ${M.esc(v.city)}</button></li>`).join('');
        list.hidden = !hits.length;
        list.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
          picked = b.dataset.slug; input.value = b.textContent; list.hidden = true;
        }));
      });
    }
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.hidden = true;
      const fd = new FormData(form);
      const fail = (m) => { err.textContent = m; err.hidden = false; };
      const lc = M.lightCheck(fd); if (lc) return fail(lc);
      if (!fd.get('tag')) return fail('Escolha o assunto.');
      const title = String(fd.get('title') || '').trim(), body = String(fd.get('body') || '').trim();
      if (title.length < 5) return fail('O título precisa de pelo menos 5 caracteres.');
      if (!body) return fail('Escreva o texto do tópico.');
      const extra = { frente: M.frente, tag: fd.get('tag'), title, body, venue: picked || undefined, match_id: fd.get('match_id') || undefined, ibge: city ? city.ibge : undefined };
      try {
        const r = await M.api('/api/forum/topics', { method: 'POST', headers: M.writerHeaders(), body: M.writerBody(fd, extra) });
        M.saveFanFrom(r);
        location.assign(`/forum/t/${r.id}${r.masked ? '?aviso=1' : ''}`);
      } catch (ex) { if (ex.status === 401) M.fan.clear(); fail(ex.message); }
    });
    sheet.classList.remove('closed');
    (sheet.querySelector('input, textarea') || sheet).focus();
  };
})();
