(async function () {
  'use strict';
  const { $, esc, icon } = M;
  const cfg = await M.config();
  const main = $('#main');
  const REASON = { rsvp: 'Eu vou', checkin: 'Check-in presencial', invite_checkin: 'Amigo fez check-in', host_screening: 'Jogo exibido', mission: 'Missão', prediction_winner: 'Palpite: vencedor certo', prediction_exact: 'Palpite: placar exato' };
  const STATUS = { vou: 'Eu vou', talvez: 'Talvez', desisti: 'Não vou mais' };
  // Lote 6C: todos os jogos (as duas frentes) para "jogos que acompanha".
  const mods = await M.api('/api/modalities').catch(() => []);
  const placeFields = (me = {}) => `
        <label class="check"><input type="checkbox" name="abroad"${me.country && me.country !== 'BR' ? ' checked' : ''}><span>Moro fora do Brasil</span></label>
        <div class="row" style="flex-wrap:nowrap" data-br${me.country && me.country !== 'BR' ? ' hidden' : ''}>
          <label style="flex:1">Cidade onde você mora<input name="city" value="${esc(me.city && !me.city_assumed ? me.city : '')}"></label>
          <label style="width:6.5rem">UF<select name="uf"><option value="">-</option>${M.ufOptions()}</select></label>
        </div>
        <div data-abroad${me.country && me.country !== 'BR' ? '' : ' hidden'}>${M.countryField('country', me.country && me.country !== 'BR' ? me.country : '')}</div>`;
  const bindPlace = (f, me = {}) => {
    if (me.uf) f.uf.value = me.uf;
    M.cityInput(f.city, f.uf);
    M.bindCountry(f);
    f.abroad.addEventListener('change', () => { f.querySelector('[data-br]').hidden = f.abroad.checked; f.querySelector('[data-abroad]').hidden = !f.abroad.checked; });
  };
  const placeBody = (f) => (f.abroad.checked ? { country: M.countryFrom(f) } : { country: 'BR', city: f.city.value, uf: f.uf.value });

  // ---------- Lote 6F-1/6F-3: voltar à conta. Principal: telefone + senha. Alternativas: código de acesso, e-mail (se houver remetente), link do admin ----------
  const FORGOT = `/ajuda?assunto=site&msg=${encodeURIComponent('Esqueci minha senha')}&de=${encodeURIComponent('/eu')}`;
  const entrarHtml = () => `<section class="card stack" id="entrar">
      <h2>Entrar</h2>
      <p class="small dim">Já tem cadastro? Entre com o seu WhatsApp e a sua senha. O aparelho fica conectado até você sair.</p>
      <form class="stack" id="senha-f" novalidate>
        <label>WhatsApp<input name="whatsapp" required inputmode="tel" autocomplete="tel" placeholder="(11) 98765-4321"></label>
        <label>Senha<input name="password" type="password" required maxlength="100" autocomplete="current-password"></label>
        <button class="btn primary" type="submit">${icon('user')} Entrar</button>
      </form>
      <p class="small"><a href="${FORGOT}" data-help>Esqueci a senha</a> <span class="dim">· a organização manda um link para você criar outra.</span></p>
      <details><summary>Entrar com código de acesso</summary>
      <form class="stack" id="entrar-f" novalidate>
        <label>WhatsApp<input name="whatsapp" required inputmode="tel" autocomplete="tel" placeholder="(11) 98765-4321"></label>
        <label>Código de acesso<input name="code" required autocomplete="one-time-code" autocapitalize="characters" maxlength="12" placeholder="XXXX-XXXX"></label>
        <button class="btn ghost" type="submit">Entrar com o código</button>
      </form></details>
      ${cfg.contas?.email_login ? `<details><summary>Receber um código por e-mail</summary>
        <form class="stack" id="mail-f" novalidate>
          <label>E-mail do cadastro<input name="email" type="email" required inputmode="email" autocomplete="email" maxlength="120"></label>
          <button class="btn ghost" type="submit" data-send>Enviar código</button>
          <label hidden data-step2>Código de 6 dígitos<input name="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label>
          <button class="btn primary" type="button" hidden data-step2 data-check>Entrar</button>
        </form></details>` : ''}
      <p class="small dim">Perdeu a senha e o código? ${M.helpLink()}</p>
      <p class="err" role="alert" hidden></p>
    </section>`;
  // Entrou: o token novo vale só neste aparelho. Se aqui havia uma entrada rápida, guarda para oferecer "Juntar".
  function signedIn(r) {
    const prev = M.fan.get();
    if (prev?.guest && prev.token) localStorage.setItem('mapa_guest_prev', prev.token);
    M.accessCode.clear();
    M.fan.set({ token: r.fan_token, ...r.fan });
    // Lote 6F-3: entrou pelo link do admin ("esqueci a senha"): abre direto o "criar senha nova".
    if (r.set_password) { sessionStorage.setItem('mapa_nova_senha', '1'); history.replaceState(null, '', location.pathname + location.search + '#senha'); }
    else if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    render();
  }
  function bindEntrar(root) {
    const sec = root.querySelector('#entrar');
    if (!sec) return;
    const err = sec.querySelector('.err'), say = (m) => { err.textContent = m; err.hidden = false; };
    sec.querySelector('#senha-f').addEventListener('submit', async (e) => {
      e.preventDefault(); err.hidden = true;
      const f = e.target;
      if (!f.whatsapp.value.trim() || !f.password.value) return say('Informe o WhatsApp e a senha.');
      try { signedIn(await M.api('/api/entrar/senha', { method: 'POST', body: { whatsapp: f.whatsapp.value, password: f.password.value } })); } catch (ex) { say(ex.message); }
    });
    sec.querySelector('#entrar-f').addEventListener('submit', async (e) => {
      e.preventDefault(); err.hidden = true;
      const f = e.target;
      if (!f.whatsapp.value.trim() || !f.code.value.trim()) return say('Informe o WhatsApp e o código.');
      try { signedIn(await M.api('/api/entrar', { method: 'POST', body: { whatsapp: f.whatsapp.value, code: f.code.value } })); } catch (ex) { say(ex.message); }
    });
    const mf = sec.querySelector('#mail-f');
    if (!mf) return;
    mf.addEventListener('submit', async (e) => {
      e.preventDefault(); err.hidden = true;
      if (!M.emailOk(mf.email.value)) return say('Informe um e-mail válido.');
      try {
        await M.api('/api/entrar/email', { method: 'POST', body: { email: mf.email.value } });
        mf.querySelectorAll('[data-step2]').forEach((x) => { x.hidden = false; });
        mf.querySelector('[data-send]').textContent = 'Enviar de novo';
        mf.code.focus();
      } catch (ex) { say(ex.message); }
    });
    mf.querySelector('[data-check]').addEventListener('click', async () => {
      err.hidden = true;
      try { signedIn(await M.api('/api/entrar/email/codigo', { method: 'POST', body: { email: mf.email.value, code: mf.code.value } })); } catch (ex) { say(ex.message); }
    });
  }
  // Link de acesso gerado pelo admin: /eu#acesso=TOKEN (uso único).
  async function linkLogin() {
    const m = /^#acesso=([A-Za-z0-9_-]{10,80})$/.exec(location.hash);
    if (!m) return false;
    try { signedIn(await M.api('/api/entrar/link', { method: 'POST', body: { token: m[1] } })); }
    catch (ex) { history.replaceState(null, '', location.pathname); main.innerHTML = `<h1>Eu</h1><p class="err">${esc(ex.message)}</p><p><a class="btn ghost" href="/eu">Continuar</a></p>`; }
    return true;
  }

  // Lote 6D: sem cadastro neste aparelho, o "Eu" mostra primeiro o que a pessoa ganha (3 linhas + botão); o cadastro vem em 2 passos curtos:
  // (1) nome, WhatsApp e cidade; (2) idade, jogos (chips) e opções, com o consentimento junto do botão.
  function registerView() {
    main.innerHTML = `<h1>Eu</h1>
      <section class="card stack" id="value">
        <ul class="plain stack value-list">
          <li>${icon('pin')} <span>Watch parties perto de você, com as ${esc(M.t('unidades'))} Online primeiro.</span></li>
          <li>${icon('bubble')} <span>O grupo de WhatsApp da sua cidade e as ${esc(M.t('coletivos').toLowerCase())} do seu estado.</span></li>
          <li>${icon('trophy')} <span>Pontos por presença e check-in, e seu nome no ranking (se quiser).</span></li>
        </ul>
        <button class="btn primary" id="reg-open" type="button">${icon('user')} Criar meu cadastro</button>
        <p class="small dim">Não precisa dizer "Eu vou" em nenhum jogo.</p>
        <a class="btn ghost" href="#entrar" id="have-acc">Já tenho cadastro</a>
      </section>
      <section class="card stack" id="reg-sec" hidden>
        <h2>Criar meu cadastro</h2>
        <div class="steps" aria-hidden="true"><span class="on"></span><span></span></div>
        <form id="reg" class="stack" novalidate>
          <div class="stack" data-rstep="1">
            <label>Seu nome<input name="name" required autocomplete="name" maxlength="80"></label>
            <label>WhatsApp<input name="whatsapp" required inputmode="tel" autocomplete="tel" placeholder="(11) 98765-4321"></label>
            ${M.passField()}
            ${M.emailNickFields()}
            ${placeFields()}
          </div>
          <div class="stack" data-rstep="2" hidden>
            ${M.ageChips()}
            ${M.gamesField(mods)}
            <label class="check"><input type="checkbox" name="consent_whatsapp"><span>${esc(M.tx('consent_whatsapp'))}</span></label>
            <label class="check"><input type="checkbox" name="consent_map"><span>Aparecer no mapa de torcedores (ponto aproximado). ${esc(M.tx('consent_map'))}</span></label>
            <label class="check"><input type="checkbox" name="consent_data" required><span>${esc(M.fill(M.tx('consent_data')))}</span></label>
          </div>
          <div class="row"><button class="btn ghost" type="button" id="reg-back" hidden>Voltar</button>
            <button class="btn primary" type="submit" id="reg-next">Continuar</button></div>
          <p class="err" role="alert" hidden></p>
        </form>
      </section>
      ${entrarHtml()}
      <nav class="card stack" aria-label="Atalhos">
        <a class="btn ghost" href="/mapa">${icon('map')} Mapa</a>
        <a class="btn ghost" href="/grupos">${icon('bubble')} Grupos de WhatsApp</a>
        <a class="btn ghost" href="/comunidades">${icon('group')} ${esc(M.t('coletivos'))}</a>
        <a class="btn ghost" href="/ranking">${icon('trophy')} Ranking</a>
      </nav>
      <p><a class="btn ghost support-btn" href="/apoiar" data-apoiar>${icon('heart')} ${esc(M.SUPPORT_TITLE)}</a></p>`;
    M.bindSupport(main);
    bindEntrar(main);
    if (location.hash === '#entrar') $('#entrar').scrollIntoView();
    const f = $('#reg'), err = f.querySelector('.err');
    let rstep = 1;
    const setR = (n) => {
      rstep = n;
      f.querySelectorAll('[data-rstep]').forEach((d) => { d.hidden = Number(d.dataset.rstep) !== n; });
      $('#reg-sec').querySelectorAll('.steps span').forEach((x, i) => x.classList.toggle('on', i < n));
      $('#reg-back').hidden = n === 1;
      $('#reg-next').innerHTML = n === 2 ? `${icon('check')} Criar meu cadastro` : 'Continuar';
      f.querySelector(`[data-rstep="${n}"] input`)?.focus();
    };
    $('#reg-open').addEventListener('click', () => { $('#reg-sec').hidden = false; $('#value').hidden = true; setR(1); });
    $('#reg-back').addEventListener('click', () => setR(1));
    bindPlace(f);
    ['input', 'change'].forEach((ev) => f.addEventListener(ev, () => { err.hidden = true; }));
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fail = (m) => { err.textContent = m; err.hidden = false; };
      const fd = new FormData(f);
      if (String(fd.get('name') || '').trim().length < 2) return fail('Diga seu nome.');
      if (!String(fd.get('whatsapp') || '').trim()) return fail('Informe seu WhatsApp.');
      if (!M.passOk(fd.get('password'))) return fail(`Crie uma senha com pelo menos ${M.PASS_MIN} caracteres.`);
      if (!M.emailOk(fd.get('email'))) return fail('Informe um e-mail válido.');
      const place = placeBody(f);
      if (place.country !== 'BR' ? !place.country : !place.city || !place.uf) return fail(f.abroad.checked ? 'Escolha o país.' : 'Informe a cidade e a UF.');
      if (rstep === 1) return setR(2);
      if (!fd.get('age_decl')) return fail('Responda a pergunta da idade.');
      if (!fd.get('consent_data')) return fail('Marque a autorização de uso dos dados.');
      try {
        const r = await M.api('/api/fans', { method: 'POST', body: { name: fd.get('name'), whatsapp: fd.get('whatsapp'), password: fd.get('password'), email: fd.get('email'), nick: fd.get('nick') || undefined, ...place, age_decl: fd.get('age_decl'), games: M.gamesFrom(f),
          consent_data: true, consent_whatsapp: !!fd.get('consent_whatsapp'), consent_map: !!fd.get('consent_map'), invite: localStorage.getItem('mapa_invite') || undefined } });
        M.fan.set({ token: r.fan_token, ...r.fan });
        if (r.fan.access_code) M.accessCode.set(r.fan.access_code);
        render();
      } catch (ex) { fail(ex.message); }
    });
  }
  // "Perto de você": Tocas com jogo confirmado na cidade/UF, eventos, {coletivos} e grupos do estado, e SÓ a contagem de torcedores da cidade.
  function pertoHtml(me) {
    const p = me.perto;
    if (!p) return `<section class="card stack" id="perto"><h2>Perto de você</h2><p class="dim">Informe sua cidade em "Editar meus dados" para ver o que tem perto.</p></section>`;
    const where = p.uf ? `${p.city ? esc(p.city) + '/' : ''}${esc(p.uf)}` : esc(M.countryName(p.country));
    return `<section class="card stack" id="perto">
      <h2>Perto de você</h2>
      <p class="small dim">${where}${p.uf ? ` · <b>${p.fans_in_city.toLocaleString('pt-BR')}</b> ${p.fans_in_city === 1 ? 'torcedor' : 'torcedores'} na sua cidade` : ''}</p>
      <h3>Próximas watch parties</h3>
      ${p.parties.length ? `<ul class="plain stack">${p.parties.map((x) => `<li><a href="/toca/${esc(x.slug)}"><b>${esc(x.name)}</b></a> <span class="small dim">· ${esc(x.city)}/${esc(x.uf)}</span> ${M.onlineTag(x)}<br>
        <span class="small">${esc(M.fmtDate(x.start_utc))} · <span title="${esc(x.modality)}">${esc(x.modality_short || x.modality)}</span> · ${esc(M.matchLabel(x))}</span></li>`).join('')}</ul>`
        : `<p class="small dim">Ainda não tem ${esc(M.t('unidade'))} Online ${p.city ? 'em ' + esc(p.city) : 'no seu estado'}. Conhece um bar? <a href="/cadastrar">Indique</a>.</p>`}
      ${p.events.length ? `<h3>Eventos</h3>${p.events.slice(0, 3).map(M.eventCard).join('')}<p class="small"><a href="/eventos${p.uf ? '?uf=' + esc(p.uf) : ''}">Ver todos</a></p>` : ''}
      ${p.torcidas.length ? `<h3>${esc(M.t('coletivos'))} ${p.uf ? 'do estado' : 'do país'}</h3><p class="row">${p.torcidas.map((c) => `<a class="tag" href="/comunidade/${esc(c.slug)}">${esc(c.name)}</a>`).join('')}</p>` : ''}
      ${p.groups.length ? `<h3>Grupos do estado</h3><div class="mosaic">${p.groups.slice(0, 4).map(M.groupTile).join('')}</div>
        <p class="small"><a href="/grupos?uf=${esc(p.uf)}">Ver todos os grupos de ${esc(p.uf)}</a></p>` : ''}
    </section>`;
  }
  function editHtml(me) {
    return `<details class="card" id="edit"><summary><b>Editar meus dados</b></summary>
      <form id="edit-f" class="stack" novalidate>
        <label>Seu nome<input name="name" maxlength="80" autocomplete="name" placeholder="${esc(me.first_name)} (deixe vazio para manter)"></label>
        <label>E-mail<input name="email" type="email" inputmode="email" autocomplete="email" maxlength="120" placeholder="${me.has_email ? 'deixe vazio para manter' : 'seu@email.com'}"></label>
        <label>Nick <span class="small dim">(opcional; apague para tirar)</span><input name="nick" autocomplete="nickname" maxlength="24" value="${esc(me.nick || '')}"></label>
        ${placeFields(me)}
        ${M.gamesField(mods, me.games || [])}
        <label class="check"><input type="checkbox" name="consent_whatsapp"${me.consent_whatsapp ? ' checked' : ''}><span>${esc(M.tx('consent_whatsapp'))}</span></label>
        <label class="check"><input type="checkbox" name="consent_map"${me.pin_visible ? ' checked' : ''}><span>Aparecer no mapa de torcedores (ponto aproximado)</span></label>
        <button class="btn primary" type="submit">Salvar</button>
        <p class="ok small" role="status" hidden>Dados salvos.</p>
      </form></details>`;
  }

  async function render() {
    if (await linkLogin()) return;
    const fan = M.fan.get();
    if (!fan) return registerView();
    let me;
    try { me = await M.api(M.withFront('/api/me'), { headers: { 'X-Fan-Token': fan.token } }); }
    catch (e) { if (e.status === 404) { M.fan.clear(); return render(); } throw e; }
    const hdr = { headers: { 'X-Fan-Token': fan.token } };
    const [revs, photos, topics, prizes] = await Promise.all([M.api('/api/me/reviews', hdr).catch(() => []), M.api('/api/me/photos', hdr).catch(() => []), M.api('/api/me/forum', hdr).catch(() => []),
      M.api('/api/me/premios', hdr).catch(() => [])]);
    const toReview = revs.filter((x) => x.open && x.editable);
    // "Complete seu perfil" some quando a pessoa informou a cidade onde mora (não a assumida pelo local).
    const incomplete = (!me.city && (me.country || 'BR') === 'BR') || me.city_assumed;
    const pinHtml = `<p class="dim small">${esc(M.tx('consent_map'))}</p>
        <label class="check"><input type="checkbox" id="pin" ${me.pin_visible ? 'checked' : ''}><span>Aparecer no mapa (ponto aproximado)</span></label>`;
    const rkHtml = `<p class="dim small">Desligado, você aparece como ${esc(M.t('torcedor'))} anônimo nos rankings públicos.</p>
        <label class="check"><input type="checkbox" id="rk" ${me.show_in_rankings ? 'checked' : ''}><span>Aparecer nos rankings</span></label>`;
    const PHOTO_ST = { pendente: 'aguardando aprovação', aprovada: 'publicada', recusada: 'recusada' };
    // Lote 6A: "Minha torcida" no topo (oficial com status e nível; as outras como participante).
    const tl = me.torcidas?.list || [];
    const minha = `<section class="card stack" id="minha-torcida">
        <h2>${esc(M.fill('Minha {coletivo}'))}</h2>
        ${tl.length ? tl.map((t) => `<p class="row"><a href="/comunidade/${esc(t.slug)}"><b>${esc(t.name)}</b></a>
          ${t.official ? `<span class="tag accent">oficial</span>` : ''}${M.memberTag(t.status)}${M.tLevelOf(t)}${M.organizadaTag(t)}</p>`).join('')
          : `<p class="dim">Você ainda não faz parte de nenhuma ${esc(M.t('coletivo').toLowerCase())}.</p>`}
        ${tl.some((t) => t.official) ? '' : `<p><a class="btn ghost" href="/comunidades">${esc(M.fill('Encontrar uma {coletivo}'))}</a></p>`}
      </section>`;
    // Lote 6F-1: em qual conta o aparelho está, entrada rápida -> cadastro completo, código de acesso e "Juntar".
    if (!!me.guest !== !!fan.guest) M.fan.set({ ...fan, guest: me.guest });
    const guestPrev = !me.guest && localStorage.getItem('mapa_guest_prev');
    const code = M.accessCode.get();
    // Lote 6F-3: "Criar/trocar minha senha". Logado no aparelho troca direto (sem pedir a atual).
    const novaSenha = sessionStorage.getItem('mapa_nova_senha') === '1';
    const senhaHtml = (m) => `<div class="stack" id="senha">
          ${m.has_password && !novaSenha ? `<details><summary><b>Trocar minha senha</b></summary>`
            : `<h2>${novaSenha ? 'Crie uma senha nova' : 'Crie uma senha para entrar em outro celular'}</h2>
              <p class="small dim">${novaSenha ? 'Você entrou pelo link da organização. Crie uma senha para as próximas vezes.' : 'Com o WhatsApp e a senha você entra em qualquer aparelho. Nada muda no que você já fez.'}</p>`}
          <form class="stack" id="senha-nova" novalidate>
            ${M.passField(m.has_password && !novaSenha ? 'Nova senha' : 'Crie uma senha')}
            <button class="btn ${m.has_password && !novaSenha ? 'ghost' : 'primary'}" type="submit">Salvar senha</button>
            <p class="ok small" role="status" hidden>Senha salva.</p>
          </form>${m.has_password && !novaSenha ? '</details>' : ''}</div>`;
    const contaHtml = `<section class="card stack" id="conta">
        <p>Você está como <b>${esc(me.first_name)}</b>${me.nick ? ` (${esc(me.nick)})` : ''}${me.guest ? ' <span class="tag">entrada rápida</span>' : ''}</p>
        ${guestPrev ? `<div class="stack" id="juntar"><p><b>Neste aparelho havia uma entrada rápida.</b> Quer levar o que fez nela (Eu vou, check-ins presenciais e acompanhantes) para esta conta?</p>
          <div class="row"><button class="btn primary" type="button" data-merge>Juntar o que fiz neste aparelho à minha conta</button><button class="btn ghost" type="button" data-nomerge>Agora não</button></div></div>` : ''}
        ${me.guest ? `<div class="stack" id="completar"><h2>Quero pontuar: completar cadastro</h2>
          <p class="small dim">${esc(M.tx('guest_note'))}</p>
          <form class="stack" id="comp-f" novalidate>
            <label>WhatsApp<input name="whatsapp" required inputmode="tel" autocomplete="tel" placeholder="(11) 98765-4321"></label>
            ${M.passField()}
            <label>E-mail<input name="email" type="email" required inputmode="email" autocomplete="email" maxlength="120"></label>
            <label class="check"><input type="checkbox" name="consent_whatsapp"><span>${esc(M.tx('consent_whatsapp'))}</span></label>
            <label class="check"><input type="checkbox" name="consent_data" required><span>${esc(M.fill(M.tx('consent_data')))}</span></label>
            <button class="btn primary" type="submit">${icon('trophy')} Completar cadastro</button>
          </form></div>`
          : `${senhaHtml(me)}<div class="stack" id="codigo"><h2>Código de acesso</h2>
          ${code ? M.codeBox(code) : `<p class="small dim">${esc(M.tx('access_code_help'))} Por segurança, ele só aparece quando é gerado.</p>`}
          <p><button class="btn ghost" type="button" data-newcode>${code ? 'Gerar outro código' : 'Gerar meu código'}</button></p></div>`}
        <p><button class="btn ghost" type="button" data-logout>Sair deste aparelho</button></p>
        <p class="err" role="alert" hidden data-conta-err></p>
      </section>`;
    main.innerHTML = `
      <h1>Olá, ${esc(me.public_name || me.first_name)}</h1>
      ${prizesHtml(prizes, me)}
      ${contaHtml}
      ${me.guest ? entrarHtml() : ''}
      ${me.has_email || me.guest ? '' : `<p class="card offline-warn small" id="email-missing">${esc(M.tx('email_missing'))} <a href="#edit" data-open-edit>Completar</a></p>`}
      ${pertoHtml(me)}
      ${minha}
      ${incomplete ? `<section class="card profile stack" id="profile">
        <h2>Complete seu perfil</h2>
        <p class="small dim">Opcional: nada disso é preciso para dizer "Eu vou".${me.city ? ` Por enquanto usamos ${esc(me.city)}/${esc(me.uf)}, a cidade do local onde você confirmou.` : ''}</p>
        <form class="stack" id="city-form" novalidate>
          <div class="row" style="flex-wrap:nowrap;align-items:flex-end">
            <label style="flex:1">Cidade onde você mora<input name="city" required value="${me.city_assumed ? '' : esc(me.city || '')}"></label>
            <label style="width:6.5rem">UF<select name="uf">${M.ufOptions()}</select></label>
          </div>
          <button class="btn ghost" type="submit">Salvar cidade</button>
        </form>
        ${pinHtml}
        ${rkHtml}
      </section>` : ''}
      ${me.founder || me.awards.length ? `<p class="row">${me.founder ? M.founderTag() : ''}${M.awardTags(me.awards, true)}</p>` : ''}
      <div class="stat-row">
        <div class="card"><div class="big">${me.points}</div>${me.points === 1 ? 'ponto' : 'pontos'}</div>
        <div class="card"><div class="big">${me.checkins.length}</div>${me.checkins.length === 1 ? 'check-in presencial' : 'check-ins presenciais'}</div>
        <div class="card"><div class="big">${me.friends_checked_in}</div>${me.friends_checked_in === 1 ? 'amigo com check-in' : 'amigos com check-in'}</div>
      </div>
      <p><a class="btn ghost" href="/ranking">${icon('trophy')} Ranking</a></p>
      ${toReview.length ? `<section class="stack">
        <h2>Avalie o local</h2>
        ${toReview.map((x) => `<div class="card row"><span style="flex:1 1 12rem"><b>${esc(x.venue)}</b><br><span class="small dim">${esc(M.matchLabel(x.match))}</span></span>
          <button class="btn ${x.review ? 'ghost' : 'primary'}" type="button" data-review="${x.screening_id}">${x.review ? 'Editar avaliação' : 'Avaliar'}</button></div>`).join('')}
      </section>` : ''}
      <section class="stack">
        <h2>Missões do próximo jogo</h2>
        ${M.missionsHtml(me.missions)}
        ${me.missions.match && me.missions.match.status === 'agendado' && new Date(me.missions.match.start_utc) > Date.now() ? `<p><button class="btn ghost" id="predict" type="button">${icon('flag')} Dar palpite</button></p>` : ''}
      </section>
      <section class="card stack">
        <h2>Meu convite</h2>
        <p class="display" style="font-size:2rem">${esc(me.invite_code)}</p>
        <p class="dim small">Você ganha pontos quando um amigo que entrou pelo seu link faz check-in no local. ${me.friends === 1 ? '1 amigo cadastrado' : me.friends + ' amigos cadastrados'} pelo seu link.</p>
        <div class="row"><button class="btn primary" id="share" type="button">${icon('share')} Compartilhar link</button></div>
      </section>
      ${editHtml(me)}
      ${incomplete ? '' : `<section class="card stack">
        <h2>Rankings</h2>
        ${rkHtml}
      </section>`}
      <section class="card stack" id="meus-grupos"><h2>Meus grupos</h2><div class="stack" data-mg><p class="dim small">Carregando…</p></div></section>
      <section class="stack" id="jogos">
        <h2>Meus jogos</h2>
        ${me.rsvps.length ? me.rsvps.map((r) => `<div class="card"><b>${esc(M.matchLabel(r))}</b><br><span class="dim">${esc(M.fmtDate(r.start_utc))} · <a href="/toca/${esc(r.slug)}">${esc(r.venue)}</a> · ${STATUS[r.status]}</span>
          ${me.checkins.some((c) => c.match_id === r.match_id) ? ' <span class="tag blue">check-in presencial feito</span>' : ''}</div>`).join('') : '<p class="dim">Nenhuma ainda.</p>'}
      </section>
      ${topics.length ? `<section class="stack">
        <h2>Seus tópicos</h2>
        ${topics.map((t) => `<a class="card forum-card" href="/forum/t/${t.id}"><span class="f-title">${t.title ? esc(t.title) : `<span class="dim">${esc(M.forumPlaceholder(t.status))}</span>`}</span>
          <span class="small dim">${M.plural(t.replies_count, 'resposta', 'respostas')}</span></a>`).join('')}
      </section>` : ''}
      ${me.predictions.length ? `<section class="stack">
        <h2>Meus palpites</h2>
        <ul>${me.predictions.map((p) => `<li>FURIA ${p.furia} x ${p.opp}${p.score_furia != null ? ` · resultado ${p.score_furia} x ${p.score_opp}${p.score_furia === p.furia && p.score_opp === p.opp ? ' <span class="tag blue">cravou</span>' : ''}` : ''}</li>`).join('')}</ul>
      </section>` : ''}
      ${me.cards.length ? `<section class="stack">
        <h2>Cards dos jogos</h2>
        ${me.cards.map((c) => `<div class="card"><b>${esc(M.matchLabel(c))}</b><br><span class="dim">${c.status === 'entregue' ? 'Card entregue' : esc(M.tx('card_soon'))}</span></div>`).join('')}
      </section>` : ''}
      <section class="stack">
        <h2>FURIA Cash</h2>
        <p class="small dim">${esc(M.tx('cash_help'))} ${esc(M.tx('cash_note'))}</p>
        ${me.cash.length ? `<table><thead><tr><th>Rodada</th><th class="num">Pontos</th><th class="num">Valor</th></tr></thead><tbody>${me.cash.map((c) => `<tr><td>${esc(new Date(c.created_at).toLocaleDateString('pt-BR'))}<br><span class="small dim">${esc((M.tx('cash_status') || {})[c.status] || c.status)}</span></td><td class="num">${c.points}</td><td class="num"><b>${c.value}</b></td></tr>`).join('')}</tbody></table>`
          : '<p class="dim">Nenhuma conversão ainda.</p>'}
      </section>
      ${photos.length ? `<section class="stack">
        <h2>Minhas fotos</h2>
        ${photos.map((p) => `<div class="card row">${p.url ? `<img src="${esc(p.url)}" alt="" style="width:72px;height:72px;object-fit:cover">` : ''}
          <span style="flex:1 1 10rem"><a href="/toca/${esc(p.slug)}">${esc(p.venue)}</a><br><span class="small dim">${esc(M.matchLabel(p))} · ${esc(PHOTO_ST[p.status] || p.status)}</span></span>
          <button class="btn danger" type="button" data-delphoto="${p.id}">Apagar</button></div>`).join('')}
      </section>` : ''}
      <section class="stack">
        <h2>Pontos</h2>
        ${me.ledger.length ? `<table><tbody>${me.ledger.map((l) => `<tr><td>${esc(REASON[l.reason] || l.reason)}${l.voided ? ' <span class="tag">anulado</span>' : ''}</td><td class="num">${l.voided ? '<s>' : ''}+${l.value}${l.voided ? '</s>' : ''}</td><td class="small dim">${esc(new Date(l.created_at).toLocaleDateString('pt-BR'))}</td></tr>`).join('')}</tbody></table>` : '<p class="dim">Sem pontos ainda.</p>'}
      </section>
      <ul class="card plain stack">
        <li><a class="btn ghost support-btn" href="/apoiar" data-apoiar>${icon('heart')} ${esc(M.SUPPORT_TITLE)}</a></li>
        <li>${M.helpLink()}</li>
      </ul>
      <section class="stack">
        <button class="btn danger" id="del" type="button">${esc(M.tx('delete_account'))}</button>
        <p class="err" role="alert" hidden></p>
      </section>`;
    $('#share').addEventListener('click', () => M.shareInvite(me.invite_code, $('#share')));
    bindConta(me, fan);
    bindEntrar(main);
    bindPrizes(fan);
    if (['#completar', '#entrar', '#jogos', '#codigo', '#premios', '#senha'].includes(location.hash)) $(location.hash)?.scrollIntoView();
    myGroups(me);
    M.bindJoin($('#meus-grupos'), () => myGroups(me));
    M.bindSupport(main);
    M.bindGroupReports(main);
    // Lote 6C: "Editar meus dados" manda só o que mudou (nome vazio = mantém).
    const ef = $('#edit-f');
    main.querySelector('[data-open-edit]')?.addEventListener('click', () => { $('#edit').open = true; ef.elements.email.focus(); });
    bindPlace(ef, me);
    ef.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = { ...placeBody(ef), games: M.gamesFrom(ef), consent_whatsapp: ef.consent_whatsapp.checked, consent_map: ef.consent_map.checked };
      if (ef.elements.name.value.trim()) body.name = ef.elements.name.value.trim();
      if (ef.elements.email.value.trim()) body.email = ef.elements.email.value.trim();
      body.nick = ef.elements.nick.value.trim();
      if (body.country === 'BR' && !body.city) { delete body.city; delete body.uf; delete body.country; }
      try { await M.api('/api/me', { method: 'PATCH', body, headers: { 'X-Fan-Token': fan.token } }); render(); }
      catch (ex) { showErr(ex.message); }
    });
    const cf = $('#city-form');
    if (cf) {
      if (me.uf) cf.uf.value = me.uf;
      M.cityInput(cf.city, cf.uf);
      cf.addEventListener('submit', async (e) => {
        e.preventDefault();
        try { await M.api('/api/me/city', { method: 'PUT', body: { city: cf.city.value, uf: cf.uf.value }, headers: { 'X-Fan-Token': fan.token } }); render(); }
        catch (ex) { showErr(ex.message); }
      });
    }
    main.querySelectorAll('[data-review]').forEach((b) => b.addEventListener('click', () =>
      M.openReview({ item: revs.find((x) => String(x.screening_id) === b.dataset.review), onDone: () => setTimeout(render, 1500) })));
    main.querySelectorAll('[data-delphoto]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Apagar esta foto? Não dá para desfazer.')) return;
      try { await M.api('/api/me/photos/' + b.dataset.delphoto, { method: 'DELETE', ...hdr }); render(); } catch (ex) { showErr(ex.message); }
    }));
    $('#predict')?.addEventListener('click', () => M.openPredict({ match: me.missions.match, onDone: () => setTimeout(render, 1500) }));
    $('#pin')?.addEventListener('change', async (e) => {
      try { await M.api('/api/me/pin', { method: 'PUT', body: { visible: e.target.checked }, headers: { 'X-Fan-Token': fan.token } }); }
      catch (ex) { e.target.checked = !e.target.checked; showErr(ex.message); }
    });
    $('#rk').addEventListener('change', async (e) => {
      try { await M.api('/api/me/rankings', { method: 'PUT', body: { visible: e.target.checked }, headers: { 'X-Fan-Token': fan.token } }); }
      catch (ex) { e.target.checked = !e.target.checked; showErr(ex.message); }
    });
    $('#del').addEventListener('click', async () => {
      if (!confirm('Apagar seu cadastro, confirmações, check-ins, pontos, fotos e avaliações? Não dá para desfazer.')) return;
      try { await M.api('/api/me', { method: 'DELETE', headers: { 'X-Fan-Token': fan.token } }); M.fan.clear(); render(); }
      catch (ex) { showErr(ex.message); }
    });
  }
  // Lote 6F-2: "Meus prêmios" (sorteio do telão). Correio: endereço de entrega em até N dias (entrada rápida completa o cadastro antes).
  // Voucher: o código aparece aqui quando a organização cadastrar. O endereço nunca volta para a tela depois de enviado.
  const PRIZE_ST = { sorteado: 'aguardando seus dados', dados_recebidos: 'dados recebidos', enviado: 'enviado', voucher_entregue: 'voucher entregue', concluido: 'concluído', nao_retirado: 'não retirado (prazo encerrado)' };
  function prizesHtml(list, me) {
    if (!list.length) return '';
    const T = M.cfgTelao();
    return `<section class="card stack" id="premios"><h2>Meus prêmios</h2>${list.map((p) => `<div class="card stack" data-prize="${p.id}">
        <p><b>${esc(p.prize)}</b>${p.sponsor ? ` <span class="small dim">· ${esc((T.textos?.oferecimento || '').replace('{parceiro}', p.sponsor))}</span>` : ''}<br>
          <span class="small dim">${esc(p.venue)} · ${esc(M.matchLabel(p.match))} · ${esc(PRIZE_ST[p.status] || p.status)}</span></p>
        ${p.status === 'sorteado' ? `<p class="small">${esc(p.delivery === 'correio' ? (T.textos?.correio || '').replace('{dias}', T.prazo_dias || 7) : T.textos?.voucher || '')}
          ${p.delivery === 'correio' ? ` Prazo: ${esc(new Date(p.deadline).toLocaleDateString('pt-BR'))}.` : ''}</p>` : ''}
        ${p.terms ? `<p class="small dim">${esc(p.terms)}</p>` : ''}
        ${p.voucher_code ? `<p>Código do voucher: <b class="display" style="font-size:1.6rem;letter-spacing:.06em">${esc(p.voucher_code)}</b></p>` : ''}
        ${p.tracking ? `<p class="small">Código de rastreio: <b>${esc(p.tracking)}</b></p>` : ''}
        ${p.needs_complete ? `<p class="small">${esc(T.textos?.completar || '')}</p><p><a class="btn primary" href="#completar">Completar cadastro</a></p>`
          : p.needs_address ? `<form class="stack" data-addr novalidate>
            <label>Nome completo<input name="full_name" required autocomplete="name" maxlength="120"></label>
            <label>CPF<input name="cpf" required inputmode="numeric" maxlength="14" placeholder="000.000.000-00"></label>
            <label>CEP<input name="cep" required inputmode="numeric" autocomplete="postal-code" maxlength="9" placeholder="00000-000"></label>
            <label>Rua<input name="street" required autocomplete="address-line1" maxlength="120"></label>
            <div class="row" style="flex-wrap:nowrap"><label style="width:7rem">Número<input name="number" required maxlength="12"></label>
              <label style="flex:1">Complemento<input name="complement" maxlength="80" autocomplete="address-line2"></label></div>
            <label>Bairro<input name="district" required maxlength="80"></label>
            <div class="row" style="flex-wrap:nowrap;align-items:flex-end"><label style="flex:1">Cidade<input name="city" required maxlength="80" autocomplete="address-level2"></label>
              <label style="width:6.5rem">UF<select name="uf">${M.ufOptions()}</select></label></div>
            <label>WhatsApp<input name="whatsapp" required inputmode="tel" autocomplete="tel" placeholder="(11) 98765-4321"></label>
            ${/camisa/i.test(p.prize) ? `<label>Tamanho da camisa<select name="size" required><option value="">Escolha</option>${(T.tamanhos || []).map((t) => `<option>${t}</option>`).join('')}</select></label>` : ''}
            <p class="small dim">Usamos estes dados só para a entrega deste prêmio.</p>
            <button class="btn primary" type="submit">Enviar endereço de entrega</button>
            <p class="err" role="alert" hidden></p></form>` : ''}
      </div>`).join('')}</section>`;
  }
  function bindPrizes(fan) {
    main.querySelectorAll('form[data-addr]').forEach((f) => f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const er = f.querySelector('.err'), body = Object.fromEntries(new FormData(f));
      try { await M.api(`/api/me/premios/${f.closest('[data-prize]').dataset.prize}/endereco`, { method: 'POST', body, headers: { 'X-Fan-Token': fan.token } }); render(); }
      catch (ex) { er.textContent = ex.message; er.hidden = false; }
    }));
  }
  // Lote 6E: "Meus grupos": os marcados como "Entrei" neste aparelho (nome e jogo atualizados pela lista pública) e sugestões
  // do estado e dos jogos que a pessoa acompanha. Nada disso vai para o servidor.
  async function myGroups(me) {
    const box = main.querySelector('[data-mg]');
    if (!box) return;
    const [list, ix] = await Promise.all([M.api('/api/groups').catch(() => []), M.api('/api/groups/indices').catch(() => null)]);
    const byslug = new Map();
    for (const g of list) {
      if (g.kind === 'serie') for (const x of g.groups) byslug.set(x.slug, { name: x.name, game: g.modality_short || g.modality, full: x.full });
      else byslug.set(g.slug, { name: g.name, game: g.modality_short || g.modality, full: g.full });
    }
    const mine = Object.entries(M.joined.all()).sort((a, b) => String(b[1].at).localeCompare(String(a[1].at)));
    const sug = [];
    if (ix && me.uf) { const x = ix.estados.find((e) => e.key === me.uf); if (x) sug.push([`/grupos?uf=${encodeURIComponent(me.uf)}`, `Grupos do seu estado (${me.uf})`, x.groups]); }
    if (ix) for (const id of me.games || []) { const x = ix.jogos.find((j) => j.key === id); if (x) sug.push([`/grupos?jogo=${encodeURIComponent(id)}`, `Grupos de ${M.gameShort(mods.find((m) => m.id === id)) || x.name}`, x.groups]); }
    box.innerHTML = `${mine.length ? `<ul class="plain stack">${mine.map(([slug, j]) => { const g = byslug.get(slug); return `<li class="row">
        <span style="flex:1 1 12rem"><b>${esc(g ? g.name : j.name)}</b>${g && g.game ? ` <span class="small dim">· ${esc(g.game)}</span>` : ''}${g ? '' : ' <span class="small dim">· fora do diretório</span>'}</span>
        ${g ? `<a class="btn blue small-btn" href="/g/${esc(slug)}" target="_blank" rel="noopener noreferrer">${icon('bubble')} Abrir no WhatsApp</a>` : ''}
        <button class="btn ghost small-btn" type="button" data-unjoin="${esc(slug)}">desmarcar</button></li>`; }).join('')}</ul>`
      : '<p class="small dim">Quando você tocar em "Entrar" num grupo, ele aparece aqui marcado como "Entrei".</p>'}
      ${sug.length ? `<h3>Sugestões</h3><p class="row">${sug.map(([href, l, n]) => `<a class="btn ghost" href="${href}">${esc(l)} <span class="dim">· ${n}</span></a>`).join('')}</p>` : ''}
      <p><a class="btn ghost" href="/grupos">${icon('bubble')} Ver todos os grupos</a></p>`;
  }
  function bindConta(me, fan) {
    const sec = $('#conta'), hdr = { 'X-Fan-Token': fan.token };
    const showErr = (m) => { const e = sec.querySelector('[data-conta-err]'); e.textContent = m; e.hidden = false; };
    sec.querySelector('[data-logout]').addEventListener('click', async () => {
      if (!confirm(me.guest ? 'Sair deste aparelho? A entrada rápida não tem como ser recuperada depois: complete o cadastro antes se quiser guardar.' : (me.has_password ? 'Sair deste aparelho? Para voltar, entre com o WhatsApp e a senha.' : 'Sair deste aparelho? Você ainda não criou uma senha: para voltar, vai precisar do código de acesso.'))) return;
      try { await M.api('/api/me/sair', { method: 'POST', body: {}, headers: hdr }); } catch {}
      M.fan.clear(); M.accessCode.clear(); localStorage.removeItem('mapa_guest_prev'); render();
    });
    sec.querySelector('[data-newcode]')?.addEventListener('click', async () => {
      if (M.accessCode.get() && !confirm('Gerar outro código? O atual deixa de valer.')) return;
      try { const r = await M.api('/api/me/codigo', { method: 'POST', body: {}, headers: hdr }); M.accessCode.set(r.access_code); render(); } catch (ex) { showErr(ex.message); }
    });
    sec.querySelector('[data-nomerge]')?.addEventListener('click', () => { localStorage.removeItem('mapa_guest_prev'); render(); });
    sec.querySelector('[data-merge]')?.addEventListener('click', async () => {
      try {
        const r = await M.api('/api/me/juntar', { method: 'POST', body: { guest_token: localStorage.getItem('mapa_guest_prev') }, headers: hdr });
        localStorage.removeItem('mapa_guest_prev');
        alert(`Pronto: ${M.plural(r.moved.rsvps, 'Eu vou', 'Eu vou')} e ${M.plural(r.moved.checkins, 'check-in presencial', 'check-ins presenciais')} vieram para a sua conta.`);
        render();
      } catch (ex) { if (ex.status === 404) localStorage.removeItem('mapa_guest_prev'); showErr(ex.message); }
    });
    const sf = sec.querySelector('#senha-nova');
    sf?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!M.passOk(sf.password.value)) return showErr(`A senha precisa ter pelo menos ${M.PASS_MIN} caracteres.`);
      try {
        await M.api('/api/me/senha', { method: 'POST', headers: hdr, body: { password: sf.password.value } });
        sessionStorage.removeItem('mapa_nova_senha'); sf.reset();
        if (!me.has_password) return render();
        sf.querySelector('.ok').hidden = false;
      } catch (ex) { showErr(ex.message); }
    });
    const cf = sec.querySelector('#comp-f');
    cf?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!cf.whatsapp.value.trim()) return showErr('Informe seu WhatsApp.');
      if (!M.passOk(cf.password.value)) return showErr(`Crie uma senha com pelo menos ${M.PASS_MIN} caracteres.`);
      if (!M.emailOk(cf.email.value)) return showErr('Informe um e-mail válido.');
      if (!cf.consent_data.checked) return showErr('Marque a autorização de uso dos dados.');
      try {
        const r = await M.api('/api/me/completar', { method: 'POST', headers: hdr, body: { whatsapp: cf.whatsapp.value, password: cf.password.value, email: cf.email.value, consent_data: true, consent_whatsapp: cf.consent_whatsapp.checked } });
        M.fan.set({ ...fan, ...r.fan }); M.accessCode.set(r.access_code);
        history.replaceState(null, '', location.pathname + '#codigo');
        render();
      } catch (ex) { showErr(ex.message); }
    });
  }
  const showErr = (m) => { const e = [...main.querySelectorAll('.err')].pop(); e.textContent = m; e.hidden = false; };
  render();
})();
