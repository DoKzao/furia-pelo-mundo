(async function () {
  'use strict';
  const { $, esc, icon } = M;
  await M.config();
  const main = $('#main');
  const hm = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  // Lote 6F-2: o check-in presencial não tem bloco de acompanhantes (eles ficam no "Eu vou"; "Chegou" na página da Toca).
  // Lote 6F-1: /checkin sem token = leitor de QR (câmera, quando o navegador lê QR; senão, a dica de usar a câmera do celular).
  if (location.pathname === '/checkin') return reader();
  const token = location.pathname.slice(3);
  const fan = M.fan.get();

  main.innerHTML = `
    <h1>Check-in presencial</h1>
    <p class="dim">Você está no local? Confirme aqui para valer presença${fan?.guest ? '' : ' e pontos'}.</p>
    <form class="stack" novalidate>
      ${fan ? `<p>Fazendo check-in presencial como <b>${esc(fan.first_name)}</b>${fan.nick ? ` (${esc(fan.nick)})` : ''}.</p>${fan.age_decl ? '' : M.ageChips(fan)}` : M.quickFields()}
      <button class="btn primary" type="submit" style="width:100%">${icon('check')} Fazer check-in presencial</button>
      <p class="err" role="alert" hidden></p>
    </form>`;
  const form = main.querySelector('form'), err = main.querySelector('.err');
  M.bindQuick(form);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    const fd = new FormData(form);
    const fail = (m) => { err.textContent = m; err.hidden = false; };
    const quick = !fan && M.isQuick(form);
    if (!fan && String(fd.get('name') || '').trim().length < 2) return fail('Diga como te chamam.');
    if (!fan && !quick && !M.passOk(fd.get('password'))) return fail(`Crie uma senha com pelo menos ${M.PASS_MIN} caracteres.`);
    if (!fan && !fd.get('consent_data')) return fail('Marque a autorização de uso dos dados.');
    const body = { token, age_decl: fd.get('age_decl') || null, companion: M.invitedCompanion() };
    if (fan) body.fan_token = fan.token; else if (quick) body.guest = M.guestFromForm(fd); else body.fan = M.fanFromForm(fd);
    try {
      const r = await M.api('/api/checkin', { method: 'POST', body });
      if (r.fan_token) M.fan.set({ token: r.fan_token, ...r.fan, age_decl: body.age_decl });
      else if (body.age_decl) M.fan.set({ ...fan, age_decl: body.age_decl });
      if (r.fan?.access_code) M.accessCode.set(r.fan.access_code);
      const guest = r.fan.guest;
      main.innerHTML = `<h1>Check-in presencial feito · ${esc(hm(r.at))}</h1>
        ${guest ? `<p class="dim">${esc(M.tx('guest_note'))}</p>` : `<p><span class="big" style="color:var(--accent)">+${r.points}</span> <span class="dim">pontos</span></p>`}
        <p class="dim">${r.checkins === 1 ? '1 pessoa já fez' : r.checkins + ' pessoas já fizeram'} check-in presencial aqui neste jogo.</p>
        ${r.fan.access_code ? M.codeBox(r.fan.access_code) : ''}
        <div class="row">${guest ? `<a class="btn primary" href="/eu#completar">${icon('trophy')} Quero pontuar: completar cadastro</a>` : `<a class="btn primary" href="/eu">Meus pontos</a>`}
          <a class="btn ghost" href="/eu#jogos">Meus jogos e acompanhantes</a></div>`;
    } catch (ex) {
      if (ex.status === 401 && fan && /cadastro/.test(ex.message)) M.fan.clear();
      fail(ex.message);
    }
  });

  async function reader() {
    main.innerHTML = `<h1>Check-in presencial</h1>
      <p>${esc(M.fill(M.tx('checkin_hint')))}</p>
      <div class="scanner card" hidden><video playsinline muted aria-label="Câmera"></video></div>
      <p class="row"><button class="btn primary" type="button" id="cam">${icon('qr')} Abrir a câmera</button></p>
      <p class="small dim" id="cam-tip">Se a câmera não abrir aqui, use o app de câmera do celular: aponte para o QR e toque no link que aparecer.</p>
      <p class="err" role="alert" hidden></p>`;
    const err = main.querySelector('.err'), box = main.querySelector('.scanner'), video = main.querySelector('video');
    const canRead = 'BarcodeDetector' in window && navigator.mediaDevices?.getUserMedia;
    if (!canRead) { $('#cam').hidden = true; return; }
    $('#cam').addEventListener('click', async () => {
      err.hidden = true;
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); }
      catch { err.textContent = 'Não deu para abrir a câmera. Libere o acesso ou use o app de câmera do celular.'; err.hidden = false; return; }
      box.hidden = false; $('#cam').hidden = true;
      video.srcObject = stream; await video.play();
      const det = new window.BarcodeDetector({ formats: ['qr_code'] });
      const tick = async () => {
        try {
          const codes = await det.detect(video);
          const url = codes.map((c) => c.rawValue).find((v) => /\/c\/[A-Za-z0-9._-]+$/.test(v));
          if (url) { stream.getTracks().forEach((t) => t.stop()); location.assign(new URL(url, location.origin).pathname); return; }
        } catch {}
        requestAnimationFrame(tick);
      };
      tick();
    });
  }
})();
