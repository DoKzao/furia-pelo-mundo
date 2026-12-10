// Lote 6D: cadastrar {unidade} com o mapa primeiro. 1 "Onde fica?" (endereço + cidade; o pino cai no centro da cidade, pela base LOCAL de
// municípios, e a pessoa arrasta até a porta), 2 "Como é o lugar?" (nome, tipo em cartões, capacidade em faixas, foto; observações e parceiro
// em "Mais detalhes"), 3 "Quem é você?". No fim: prévia do pino e "o que acontece agora".
(async function () {
  'use strict';
  const { $, esc } = M;
  const cfg = await M.config();
  const f = $('#f'), err = f.querySelector('.err');
  $('#uf').innerHTML = M.ufOptions();
  $('#uf').value = 'SP';
  $('#fronts').innerHTML = M.frontChecks();
  // Lote 6C-2: parceiro ou patrocinador do local (opcional), revisado pela organização antes de aparecer.
  $('#partner').innerHTML = M.partnerFields();
  M.bindPartner(f);
  const TYPES = ['bar', 'restaurante', 'espaco_evento', 'sede', 'outro'];
  $('#types').innerHTML = TYPES.map((t, i) => `<label class="type-card"><input type="radio" name="type" value="${t}"${i ? '' : ' checked'}>${M.typeIcon(t)}<span>${esc(M.typeLabel(t))}</span></label>`).join('');
  const LABELS = ['Onde fica?', 'Como é o lugar?', 'Quem é você?'];
  let step = 1, city = null;

  // Mapa grande desde o 1º passo. Sem cidade ainda: Brasil inteiro, sem pino.
  const map = L.map('pinmap').setView([-15.8, -50], 4);
  L.tileLayer(cfg.tile.url, { attribution: cfg.tile.attrib, maxZoom: 19 }).addTo(map);
  const ic = L.divIcon({ className: '', html: '<div class="pin"></div>', iconSize: [28, 28], iconAnchor: [14, 14] });
  const marker = L.marker([-15.8, -50], { draggable: true, icon: ic, keyboard: true, title: 'Pino do local' });
  const show = () => { const p = marker.getLatLng(); $('#coords').textContent = `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`; };
  marker.on('dragend', show);
  map.on('click', (e) => { if (!city) return; marker.setLatLng(e.latlng); show(); });
  const dropAt = (c) => {
    if (!c || marker.cityKey === c.ibge) return;
    marker.cityKey = c.ibge;
    marker.setLatLng([c.lat, c.lng]).addTo(map);
    map.setView([c.lat, c.lng], 15);
    $('#pin-help').textContent = `Pino no centro de ${c.nome}/${c.uf}. Arraste (ou toque no mapa) até a porta do local.`;
    show();
  };
  M.cityInput(f.city, f.uf, (c) => { city = c; dropAt(c); });

  const showErr = (msg) => { err.textContent = msg; err.hidden = !msg; };

  async function resolveCity() {
    if (city && city.nome === f.city.value && city.uf === f.uf.value) return city;
    const list = await M.api('/api/municipios?q=' + encodeURIComponent(f.city.value.trim()));
    city = list.find((c) => c.nome.toLowerCase() === f.city.value.trim().toLowerCase() && c.uf === f.uf.value) || null;
    return city;
  }
  f.city.addEventListener('change', async () => { if (await resolveCity()) dropAt(city); });

  function setStep(n) {
    step = n;
    f.querySelectorAll('[data-step]').forEach((fs) => { fs.hidden = Number(fs.dataset.step) !== n; });
    document.querySelectorAll('.steps span').forEach((s, i) => s.classList.toggle('on', i < n));
    $('#step-label').textContent = `Passo ${n} de 3 · ${LABELS[n - 1]}`;
    $('#back').hidden = n === 1;
    $('#next').textContent = n === 3 ? 'Enviar para aprovação' : 'Continuar';
    if (n === 1) setTimeout(() => map.invalidateSize(), 50);
    f.querySelector(`[data-step="${n}"] input`)?.focus?.();
  }

  const readPhoto = (file) => new Promise((ok, no) => {
    if (!file) return ok(null);
    if (file.size > 2e6) return no(new Error('Foto maior que 2 MB'));
    const r = new FileReader();
    r.onload = () => ok(r.result); r.onerror = () => no(new Error('Não foi possível ler a foto'));
    r.readAsDataURL(file);
  });

  function preview(name, type) {
    $('#preview').innerHTML = `<div class="row" style="align-items:center;flex-wrap:nowrap"><div class="pin offline" aria-hidden="true"></div>
      <div><b class="venue-name">${esc(name)}</b><p class="small dim type-line">${M.typeIcon(type)} ${esc(M.typeLabel(type))} · ${esc(city.nome)}/${esc(city.uf)}</p>
      ${M.onlineLine({ online: false })}</div></div>`;
  }

  $('#back').addEventListener('click', () => setStep(step - 1));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    showErr('');
    try {
      if (step === 1) {
        if (f.address.value.trim().length < 5) return showErr('Preencha o endereço.');
        if (!(await resolveCity())) return showErr('Escolha a cidade na lista de sugestões.');
        dropAt(city);
        return setStep(2);
      }
      if (step === 2) {
        if (f.elements.name.value.trim().length < 2) return showErr('Preencha o nome do local.');
        if (!M.frontsFrom(f).length) return showErr('Escolha pelo menos uma frente.');
        if (!f.not_residence.checked) return showErr(M.tx('not_residence'));
        const pd = M.partnerFrom(f);
        if (pd && (pd.name.length < 2 || !pd.category)) return showErr('Informe o nome e a categoria do parceiro (ou marque "Não").');
        return setStep(3);
      }
      const p = marker.getLatLng(), type = f.querySelector('input[name="type"]:checked').value;
      $('#next').disabled = true;
      await M.api('/api/venues', { method: 'POST', body: {
        name: f.elements.name.value, type, address: f.address.value,
        city: city.nome, uf: city.uf, country: 'BR', lat: p.lat, lng: p.lng, capacity: f.querySelector('input[name="capacity"]:checked')?.value || null, notes: f.notes.value,
        not_residence: f.not_residence.checked, photo: await readPhoto(f.photo.files[0]), fronts: M.frontsFrom(f), partner: M.partnerFrom(f),
        host: { name: f.host_name.value, whatsapp: f.host_whatsapp.value, email: f.host_email.value, consent_data: f.host_consent.checked, contact_public: f.host_contact.checked },
      } });
      preview(f.elements.name.value, type);
      f.hidden = true; $('.steps').hidden = true; $('#step-label').hidden = true; $('#done').hidden = false;
      M.applyTerms($('#done'));
      $('#done').scrollIntoView();
    } catch (ex) { showErr(ex.message); }
    finally { $('#next').disabled = false; }
  });
  setStep(1);
})();
