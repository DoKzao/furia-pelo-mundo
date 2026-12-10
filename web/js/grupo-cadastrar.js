// Lote 6D: "Criar minha {coletivo}" (/comunidades/criar) e "Trazer minha {coletivo}" (/comunidades/trazer): o mesmo cadastro em 3 passos
// curtos (A {coletivo} · Jogos e grupo · Você) e o mesmo final. "Trazer" pede também quantas pessoas, Discord e redes. Nos dois:
// "Sua {coletivo} faz parte de uma {organizada}?" → busca a {organizada} aprovada → vira pedido de {braco} pendente (fluxo de sempre).
// (Antes, no Lote 6C, isto era "Cadastrar meu grupo"; divulgar só o grupo de WhatsApp agora é /grupos/cadastrar.)
(async function () {
  'use strict';
  const { $, esc, icon } = M;
  await M.config();
  const main = $('#main');
  const mods = await M.api('/api/modalities');
  const fan = M.fan.get();
  const trazer = location.pathname === '/comunidades/trazer';
  const low = (k) => M.t(k).toLowerCase();
  const LABELS = [`A ${low('coletivo')}`, 'Jogos e grupo', 'Você'];

  main.innerHTML = `
    <h1>${trazer ? 'Trazer minha comunidade' : 'Criar minha comunidade'}</h1>
    <p class="dim">${trazer ? 'Sua turma já existe no WhatsApp ou no Discord? Traga para o site e apareça no mapa.' : 'Monte sua turma do zero.'}
      Você vira <span data-tpl="o {lider}"></span> e tudo passa pela revisão da organização.</p>
    <p class="small"><a href="${trazer ? '/comunidades/criar' : '/comunidades/trazer'}">${trazer ? 'Prefere criar do zero?' : 'Já existe no WhatsApp ou no Discord? Trazer minha comunidade'}</a></p>
    <div class="steps" aria-hidden="true"><span class="on"></span><span></span><span></span></div>
    <p class="dim small" id="step-label" aria-live="polite"></p>
    <form id="f" class="stack" novalidate>
      <fieldset class="stack" data-step="1"><legend>${esc(LABELS[0])}</legend>
        <label>Nome<input name="name" required minlength="3" maxlength="60"></label>
        <fieldset class="stack"><legend>Abrangência</legend>
          <div class="choice" role="radiogroup" aria-label="Abrangência">
            <label><input type="radio" name="scope" value="estadual" required>De um estado</label>
            <label><input type="radio" name="scope" value="nacional">Nacional</label>
            <label><input type="radio" name="scope" value="internacional">Internacional</label>
          </div>
        </fieldset>
        <div data-scope="estadual" class="stack" hidden>
          <div class="row" style="flex-wrap:nowrap">
            <label style="flex:1">Cidade (opcional)<input name="city"></label>
            <label style="width:6.5rem">UF<select name="uf"><option value="">-</option>${M.ufOptions()}</select></label>
          </div>
        </div>
        <div data-scope="internacional" class="stack" hidden>${M.countryField('country')}<label>Cidade (opcional)<input name="icity" maxlength="80"></label></div>
        ${trazer ? `<label>Quantas pessoas, mais ou menos?<input name="declared_members" type="number" min="0" max="1000000" inputmode="numeric"></label>
        <label>Link do Discord (opcional)<input name="discord_url" inputmode="url" placeholder="https://discord.gg/..."></label>
        <label>Rede social (opcional)<input name="social" inputmode="url" placeholder="https://instagram.com/..."></label>` : ''}
        <fieldset class="stack"><legend>${esc(M.fill('Sua comunidade faz parte de uma {organizada}?'))}</legend>
          <div class="choice" role="radiogroup">
            <label><input type="radio" name="to" value="nao" checked>Não</label>
            <label><input type="radio" name="to" value="sim">Sim</label>
          </div>
          <div data-to class="stack" hidden>
            <label>${esc(M.fill('Buscar a {organizada}'))}<input name="to_q" autocomplete="off" placeholder="Nome"></label><ul class="suggest" data-to-list hidden></ul>
            <p class="small dim">${esc(M.fill('Vira um pedido de {braco}: a {organizada} aceita, a organização aprova, e ele só vale com a faixa mínima de membros.'))}</p>
          </div>
        </fieldset>
      </fieldset>
      <fieldset class="stack" data-step="2" hidden><legend>${esc(LABELS[1])}</legend>
        ${M.gamesField(mods, [], 'Jogos (marque pelo menos um)')}
        <label>Link do grupo ou da comunidade de WhatsApp ${trazer ? '' : '(opcional)'}<input name="invite_url" inputmode="url" placeholder="https://chat.whatsapp.com/..."></label>
        <p class="small dim">O link nunca aparece no site: quem toca em "Entrar" passa pelo site e cai no grupo.</p>
        <div data-group class="stack" hidden>
          <label class="check"><input type="checkbox" name="public" checked><span>Deixar o grupo público no diretório</span></label>
          <label class="check"><input type="checkbox" name="admin_declared"><span>${esc(M.tx('group_admin_decl'))} ${esc(M.tx('group_rules'))}</span></label>
          <details><summary class="small">Mais opções do grupo</summary><div class="stack">
            <label>Tags (até 3, separadas por vírgula)<input name="tags" maxlength="70" placeholder="ex.: Zona Sul, Feminina"></label>
            <label class="check"><input type="checkbox" name="multiple"><span>Vamos ter vários grupos (numerar #1, #2…)</span></label>
          </div></details>
        </div>
        <details><summary class="small"><span data-t="toca_oficial"></span> (opcional)</summary><div class="stack">
          <p class="small dim">Uma <span data-t="unidade"></span> já aprovada no mapa. Dá para escolher depois.</p>
          <label>Buscar local aprovado<input name="venue_q" autocomplete="off" placeholder="Nome do local ou cidade"></label><ul class="suggest" data-venue-list hidden></ul>
        </div></details>
      </fieldset>
      <fieldset class="stack" data-step="3" hidden><legend>${esc(LABELS[2])}</legend>
        <label>Seu nome<input name="cname" required maxlength="80" autocomplete="name" value="${fan ? esc(fan.first_name || '') : ''}"></label>
        ${fan ? '<p class="small dim">Usamos o WhatsApp do seu cadastro neste aparelho.</p>'
          : '<label>Seu WhatsApp<input name="cwhatsapp" required inputmode="tel" autocomplete="tel" placeholder="(11) 98765-4321"></label>'}
        <label>Seu e-mail <span class="small dim">(opcional)</span><input name="cemail" type="email" inputmode="email" autocomplete="email" maxlength="120"></label>
        <label class="check"><input type="checkbox" name="consent"><span>${esc(M.fill(M.tx('torcida_consent')))}</span></label>
      </fieldset>
      <p class="err" role="alert" hidden></p>
      <div class="row">
        <button class="btn ghost" type="button" id="back" hidden>Voltar</button>
        <button class="btn primary" type="submit" id="next">Continuar</button>
      </div>
    </form>`;
  M.applyTerms(main);
  const f = $('#f'), err = f.querySelector('.err');
  M.cityInput(f.city, f.uf);
  M.bindCountry(f);
  let step = 1;
  const scope = () => f.querySelector('input[name="scope"]:checked')?.value || '';
  f.querySelectorAll('input[name="scope"]').forEach((r) => r.addEventListener('change', () => {
    f.querySelectorAll('[data-scope]').forEach((d) => { d.hidden = d.dataset.scope !== scope(); });
  }));
  const toOn = () => f.querySelector('input[name="to"]:checked')?.value === 'sim';
  f.querySelectorAll('input[name="to"]').forEach((r) => r.addEventListener('change', () => { f.querySelector('[data-to]').hidden = !toOn(); }));
  f.invite_url.addEventListener('input', () => { f.querySelector('[data-group]').hidden = !f.invite_url.value.trim(); });

  // Busca simples por nome numa lista já carregada (só aprovadas). Escolher preenche o campo; digitar de novo desfaz a escolha.
  const search = (input, listEl, load, label, onPick) => {
    let all = null;
    input.addEventListener('input', async () => {
      onPick(null);
      all = all || await load().catch(() => []);
      const qv = input.value.trim().toLowerCase();
      const hits = qv.length < 2 ? [] : all.filter((x) => label(x).toLowerCase().includes(qv)).slice(0, 6);
      listEl.innerHTML = hits.map((x) => `<li><button type="button" data-slug="${esc(x.slug)}">${esc(label(x))}</button></li>`).join('');
      listEl.hidden = !hits.length;
      listEl.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { onPick(b.dataset.slug); input.value = b.textContent; listEl.hidden = true; }));
    });
  };
  let picked = null, mae = null;
  search(f.venue_q, f.querySelector('[data-venue-list]'), () => M.api('/api/venues').then((l) => l.filter((v) => !v.is_demo)), (v) => `${v.name} · ${v.city}`, (x) => { picked = x; });
  search(f.to_q, f.querySelector('[data-to-list]'), () => M.api('/api/torcidas?organizada=1'), (c) => c.name + (c.city ? ` · ${c.city}` : ''), (x) => { mae = x; });

  function setStep(n) {
    step = n;
    f.querySelectorAll('[data-step]').forEach((fs) => { fs.hidden = Number(fs.dataset.step) !== n; });
    main.querySelectorAll('.steps span').forEach((s, i) => s.classList.toggle('on', i < n));
    $('#step-label').textContent = `Passo ${n} de 3 · ${LABELS[n - 1]}`;
    $('#back').hidden = n === 1;
    $('#next').textContent = n === 3 ? 'Enviar para revisão' : 'Continuar';
    f.querySelector(`[data-step="${n}"] input`)?.focus();
  }
  ['input', 'change'].forEach((ev) => f.addEventListener(ev, () => { err.hidden = true; }));
  $('#back').addEventListener('click', () => setStep(step - 1));
  const socialsOf = (url) => {
    if (!url) return undefined;
    let host = '';
    try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { return { instagram: url }; } // o servidor recusa com a mensagem certa
    const key = { 'instagram.com': 'instagram', 'x.com': 'x', 'twitter.com': 'x', 'tiktok.com': 'tiktok', 'youtube.com': 'youtube', 'youtu.be': 'youtube', 'twitch.tv': 'twitch', 'facebook.com': 'facebook' }[host] || 'instagram';
    return { [key]: url };
  };
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); err.hidden = true;
    const fail = (m) => { err.textContent = m; err.hidden = false; err.scrollIntoView({ block: 'center' }); };
    const sc = scope(), games = M.gamesFrom(f), invite = f.invite_url.value.trim();
    if (step === 1) {
      if (f.elements.name.value.trim().length < 3) return fail('O nome precisa de pelo menos 3 caracteres.');
      if (!sc) return fail('Escolha a abrangência: de um estado, nacional ou internacional.');
      if (sc === 'estadual' && !f.uf.value) return fail('Escolha o estado.');
      if (sc === 'internacional' && !M.countryFrom(f)) return fail('Escolha o país.');
      if (toOn() && !mae) return fail(M.fill('Escolha a {organizada} na lista (ou marque "Não").'));
      return setStep(2);
    }
    if (step === 2) {
      if (!games.length) return fail('Marque pelo menos um jogo.');
      if (trazer && !invite && !(f.discord_url && f.discord_url.value.trim())) return fail('Cole o link do grupo de WhatsApp (ou o do Discord no passo 1).');
      if (invite && !f.admin_declared.checked) return fail('Marque a declaração de admin do grupo e as regras do diretório.');
      const tags = f.tags.value.split(',').map((x) => x.trim()).filter(Boolean);
      if (tags.length > 3) return fail('No máximo 3 tags.');
      return setStep(3);
    }
    if (!f.consent.checked) return fail('Marque a autorização de uso dos dados.');
    const tags = f.tags.value.split(',').map((x) => x.trim()).filter(Boolean);
    $('#next').disabled = true;
    try {
      const r = await M.api('/api/torcidas', { method: 'POST', headers: M.writerHeaders(), body: {
        name: f.elements.name.value, scope: sc, uf: sc === 'estadual' ? f.uf.value : undefined, city: sc === 'estadual' ? f.city.value : sc === 'internacional' ? f.icity.value : undefined,
        country: sc === 'internacional' ? M.countryFrom(f) : undefined, games, seat: picked, origem: trazer ? 'trazer' : 'criar',
        organizada_mae: toOn() ? mae : undefined,
        ...(trazer ? { declared_members: f.declared_members.value || undefined, discord_url: f.discord_url.value.trim() || undefined, socials: socialsOf(f.social.value.trim()) } : {}),
        group: invite ? { invite_url: invite, public: f.public.checked, tags, multiple: f.multiple.checked, admin_declared: f.admin_declared.checked } : undefined,
        captain: { name: f.cname.value, whatsapp: f.cwhatsapp ? f.cwhatsapp.value : undefined, email: f.cemail.value.trim() || undefined, consent_data: f.consent.checked },
      } });
      main.innerHTML = `<div class="success stack" role="status"><p class="display" style="font-size:1.6rem">${esc(M.tx('torcida_created'))}</p>
        <h2>O que acontece agora</h2>
        <ol class="stack small">
          <li>A organização revisa o cadastro${r.group ? ' e o grupo de WhatsApp' : ''}.</li>
          <li>Aprovado, você recebe o link <span data-tpl="do {lider}"></span> pelo WhatsApp.</li>
          ${r.braco ? `<li>${esc(M.fill(`Pedido de {braco} da ${r.braco.name} pendente: a {organizada} aceita e a organização aprova.`))}</li>` : ''}
          <li>${r.group && !r.group.listed ? 'O grupo fica fora do diretório, como você escolheu.' : r.group ? 'O grupo aparece no diretório e no mapa.' : 'Dá para ligar um grupo de WhatsApp depois, pelo seu painel.'}</li>
        </ol>
        <p><a class="btn primary" href="/comunidades/jornada">${esc(M.fill('Ver a jornada até {organizada}'))}</a></p>
        <p><a class="btn ghost" href="/comunidades">${esc(M.fill('Ver as {coletivos}'))}</a></p></div>`;
      M.applyTerms(main);
    } catch (ex) { fail(ex.message); }
    finally { if ($('#next')) $('#next').disabled = false; }
  });
  setStep(1);
})();
