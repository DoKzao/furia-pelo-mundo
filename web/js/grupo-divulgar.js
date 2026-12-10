// Lote 6D: "Divulgar meu grupo" (rápido, 1 tela). Cria SÓ o grupo de WhatsApp (pendente), sem {coletivo} e sem {lider}.
// No fim, o convite "Quer transformar em comunidade?" leva ao cadastro da {coletivo}.
(async function () {
  'use strict';
  const { $, esc, icon } = M;
  const cfg = await M.config();
  const main = $('#main');
  const mods = await M.api(M.withFront('/api/modalities'));
  main.innerHTML = `
    <h1>Divulgar meu grupo</h1>
    <p class="dim">Seu grupo de WhatsApp no diretório, revisado pela organização. Seu nome e WhatsApp não aparecem no site.</p>
    <form id="f" class="stack" novalidate>
      <label>Link de convite<input name="invite_url" required inputmode="url" placeholder="https://chat.whatsapp.com/..."></label>
      <label>Nome do grupo<input name="name" required minlength="3" maxlength="100"></label>
      <label class="check"><input type="checkbox" name="community"><span>É uma comunidade de WhatsApp (vários grupos dentro)</span></label>
      <fieldset class="stack"><legend>Jogo</legend>
        <div class="choice chip-row game-choice" role="radiogroup" aria-label="Jogo">
          <label title="Jogos variados"><input type="radio" name="modality_id" value="" checked>Variado</label>
          ${mods.map((m) => `<label title="${esc(m.name)}" style="--game:${M.gameColor(m.id)}"><input type="radio" name="modality_id" value="${esc(m.id)}" aria-label="${esc(m.name)}">${esc(M.gameShort(m))}</label>`).join('')}
        </div>
      </fieldset>
      <fieldset class="stack" data-front-ask><legend>De qual frente é o grupo?</legend>
        <div class="choice" role="radiogroup" aria-label="Frente">${Object.keys(cfg.frentes).map((k) =>
          `<label><input type="radio" name="front" value="${k}"${k === M.frente ? ' checked' : ''}>${esc(cfg.frentes[k].curto || cfg.frentes[k].nome)}</label>`).join('')}
          <label><input type="radio" name="front" value="ambas">As duas</label></div>
      </fieldset>
      <fieldset class="stack"><legend>Abrangência</legend>
        <div class="choice" role="radiogroup" aria-label="Abrangência">
          <label><input type="radio" name="scope" value="estadual" checked>De um estado</label>
          <label><input type="radio" name="scope" value="nacional">Nacional</label>
          <label><input type="radio" name="scope" value="internacional">Internacional</label>
        </div>
        <div data-scope="estadual" class="row" style="flex-wrap:nowrap">
          <label style="flex:1">Cidade (opcional)<input name="city"></label>
          <label style="width:6.5rem">UF<select name="uf"><option value="">-</option>${M.ufOptions()}</select></label>
        </div>
        <div data-scope="internacional" hidden>${M.countryField('country')}</div>
      </fieldset>
      <label>Seu nome<input name="sname" required maxlength="80" autocomplete="name"></label>
      <label>Seu WhatsApp<input name="swhatsapp" required inputmode="tel" autocomplete="tel" placeholder="(11) 98765-4321"></label>
      <label>Seu e-mail <span class="small dim">(opcional)</span><input name="semail" type="email" inputmode="email" autocomplete="email" maxlength="120"></label>
      <fieldset class="stack"><legend>Grupo público no diretório?</legend>
        <div class="choice" role="radiogroup"><label><input type="radio" name="listed" value="1" checked>Sim</label><label><input type="radio" name="listed" value="0">Não, só para a organização</label></div>
      </fieldset>
      <label class="check"><input type="checkbox" name="admin_declared"><span>${esc(M.tx('group_admin_decl'))} ${esc(M.tx('group_rules'))}</span></label>
      <label class="check"><input type="checkbox" name="consent_data"><span>${esc(M.tx('group_consent'))}</span></label>
      <button class="btn primary" type="submit">${icon('send')} Enviar para revisão</button>
      <p class="err" role="alert" hidden></p>
    </form>
    <p class="small dim">Quer montar uma turma com nome, ${esc(M.t('lider').toLowerCase())} e ${esc(M.t('toca_oficial'))}? <a href="/comunidades/criar">Criar minha comunidade</a></p>`;
  const f = $('#f'), err = f.querySelector('.err');
  M.cityInput(f.city, f.uf);
  M.bindCountry(f);
  const scope = () => f.querySelector('input[name="scope"]:checked').value;
  f.querySelectorAll('input[name="scope"]').forEach((r) => r.addEventListener('change', () => {
    f.querySelectorAll('[data-scope]').forEach((d) => { d.hidden = d.dataset.scope !== scope(); });
  }));
  ['input', 'change'].forEach((ev) => f.addEventListener(ev, () => { err.hidden = true; }));
  // Lote 6G: a frente só é perguntada quando o jogo não a define ("Variado").
  const askFront = () => { f.querySelector('[data-front-ask]').hidden = !!f.querySelector('input[name="modality_id"]:checked').value; };
  f.querySelectorAll('input[name="modality_id"]').forEach((r) => r.addEventListener('change', askFront));
  askFront();
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fail = (m) => { err.textContent = m; err.hidden = false; err.scrollIntoView({ block: 'center' }); };
    const sc = scope();
    if (!f.invite_url.value.trim()) return fail('Cole o link de convite do grupo.');
    if (f.elements.name.value.trim().length < 3) return fail('O nome do grupo precisa de pelo menos 3 caracteres.');
    if (sc === 'estadual' && !f.uf.value) return fail('Escolha o estado.');
    if (sc === 'internacional' && !M.countryFrom(f)) return fail('Escolha o país.');
    if (!f.admin_declared.checked) return fail('Marque a declaração de admin do grupo e as regras do diretório.');
    if (!f.consent_data.checked) return fail('Marque a autorização de uso dos dados.');
    const mod = f.querySelector('input[name="modality_id"]:checked').value;
    try {
      await M.api('/api/groups', { method: 'POST', body: {
        name: f.elements.name.value, invite_url: f.invite_url.value.trim(), modality_id: mod || null,
        front: mod ? undefined : f.querySelector('input[name="front"]:checked')?.value || M.frente,
        type: f.community.checked ? 'comunidade' : sc === 'nacional' ? 'jogo' : 'regiao',
        uf: sc === 'estadual' ? f.uf.value : null, city: sc === 'estadual' ? f.city.value || null : null, country: sc === 'internacional' ? M.countryFrom(f) : 'BR',
        language: 'pt', listed: f.querySelector('input[name="listed"]:checked').value === '1',
        admin_declared: true, rules_accepted: true, submitter: { name: f.sname.value, whatsapp: f.swhatsapp.value, email: f.semail.value.trim() || undefined, consent_data: true },
      } });
      // Lote 6E: tela final com o resumo do que foi enviado, o que acontece agora e três ações.
      const listed = f.querySelector('input[name="listed"]:checked').value === '1';
      const modName = mod ? M.gameShort(mods.find((m) => m.id === mod)) : 'Variado';
      const where = sc === 'estadual' ? `${f.city.value ? f.city.value + '/' : ''}${f.uf.value}` : sc === 'nacional' ? 'Nacional' : M.countryName(M.countryFrom(f));
      main.innerHTML = `<div class="success stack" role="status">
        <h1 tabindex="-1">Recebemos seu grupo</h1>
        <dl class="card sent-summary">
          <dt>Nome</dt><dd>${esc(f.elements.name.value)}</dd>
          <dt>Jogo</dt><dd>${esc(modName)}</dd>
          <dt>Abrangência</dt><dd>${esc(where)}</dd>
          <dt>No diretório</dt><dd>${listed ? 'Público' : 'Só para a organização'}</dd>
        </dl>
        <section class="stack"><h2>O que acontece agora</h2>
          <ol class="stack next-steps"><li>A organização revisa o grupo.</li><li>Você recebe a confirmação no WhatsApp quando aprovar.</li>
          <li>${listed ? 'O grupo aparece no diretório.' : 'O grupo fica guardado só para a organização.'}</li></ol></section>
        <p><a class="btn primary" href="/grupos/cadastrar">${icon('plus')} Divulgar outro grupo</a></p>
        <section class="card stack"><h2>Quer transformar em comunidade?</h2>
          <p class="small dim">Com uma ${esc(M.t('coletivo').toLowerCase())} vocês ganham página, ${esc(M.t('toca_oficial'))}, eventos e a jornada até ${esc(M.t('organizada'))}.</p>
          <p><a class="btn ghost" href="/comunidades/trazer">${icon('group')} Transformar em comunidade</a></p></section>
        <p><a class="btn ghost" href="/">Voltar ao início</a></p></div>`;
      main.querySelector('h1').focus?.();
      window.scrollTo(0, 0);
    } catch (ex) { fail(ex.message); }
  });
})();
