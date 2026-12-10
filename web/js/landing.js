// Lote 6D: página de entrada. Quem já tem cadastro no aparelho ou já passou por aqui vai direto para /mapa ("/inicio" sempre mostra).
// Links antigos com hash (/#...) vão para /mapa com o mesmo hash. Blocos curtos, um por tela; números SÓ do banco (o que for 0 some).
(async function () {
  'use strict';
  const SEEN = 'mapa_entrada';
  // Lote 6G: /?frente=futebol (link divulgado pelo dono) sempre mostra a página de entrada daquela frente.
  if (location.pathname === '/' && !new URLSearchParams(location.search).get('frente')) {
    if (location.hash) return location.replace('/mapa' + location.hash);
    if (M.fan.get() || localStorage.getItem(SEEN)) return location.replace('/mapa');
  }
  try { localStorage.setItem(SEEN, '1'); } catch {}
  const { $, esc, icon } = M;
  await M.config();
  const main = $('#main');
  const EMPTY = { numbers: {}, next: null, media: { video: null, fotos: [] }, mural: [], rodape: {} };
  const load = () => M.api(M.withFront('/api/landing')).catch(() => EMPTY);
  // Lote 6G: o seletor do topo troca a página na hora (sem recarregar e sem baixar a mídia da outra frente).
  const cache = {};
  // 10/12/2026: declarado antes do 1º render (a contagem regressiva usa) — antes dava "Cannot access 'timer' before initialization".
  let timer = null;
  M.onFrente = async (f) => { cache[f] ||= await load(); render(cache[f]); };
  cache[M.frente] = await load();
  render(cache[M.frente]);

  function render(d) {
  const fut = M.frente === 'futebol';
  const low = (k) => M.t(k).toLowerCase();
  const num = (n) => Number(n || 0).toLocaleString('pt-BR');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Topo: vídeo (sem som, em loop; com movimento reduzido mostra só a capa), senão a 1ª foto autorizada, senão uma foto do mural,
  // senão a textura da marca. Nada de foto de banco de imagem.
  const m = d.media || {}, firstPhoto = (m.fotos || [])[0] || (d.mural || [])[0] || null;
  // Galeria: legenda curta (o crédito vai no title da foto, para não ocupar duas linhas no celular).
  const credit = (x) => (x && (x.caption || x.credit) ? `<p class="l-credit small">${esc(x.caption || '')}${x.caption && x.credit ? ' · ' : ''}${x.credit ? 'Foto: ' + esc(x.credit) : ''}</p>` : '');
  const shortCap = (x) => (x && x.caption ? `<p class="l-credit small">${esc(x.caption)}</p>` : '');
  // 09/12/2026: em tela em pé (celular) usa o vídeo vertical; deitada e estreita usa o leve; senão o normal. O pôster acompanha.
  const V = m.video;
  const portrait = matchMedia('(orientation: portrait)').matches, narrow = matchMedia('(max-width: 700px)').matches;
  const vSrc = V ? (portrait && V.url_vertical ? V.url_vertical : narrow && V.url_leve ? V.url_leve : V.url) : null;
  const vPoster = V ? (portrait && V.url_vertical && V.poster_vertical ? V.poster_vertical : V.poster) : null;
  const heroMedia = V
    ? (reduce ? (vPoster ? `<img class="l-media" src="${esc(vPoster)}" alt="">` : '')
      : `<video class="l-media" autoplay muted playsinline loop preload="metadata"${vPoster ? ` poster="${esc(vPoster)}"` : ''} aria-hidden="true"><source src="${esc(vSrc)}" type="video/mp4"></video>`)
    : firstPhoto ? `<img class="l-media" src="${esc(firstPhoto.url)}" alt="">` : '';
  const N = d.numbers || {};
  // Galeria: com vídeo no topo, todas as fotos; sem vídeo, a 1ª foto já está no topo.
  const galeria = (m.fotos || []).slice(V ? 0 : 1);
  const stats = (fut ? [[N.tocas_online, `${esc(M.t('unidades'))} Online`], [N.grupos, 'grupos'], [N.pessoas_grupos, 'pessoas nos grupos']]
    : [[N.tocas_online, `${esc(M.t('unidades'))} Online`], [N.comunidades, esc(low('coletivos'))], [N.pessoas_grupos, 'pessoas nos grupos'], [N.cidades, 'cidades']])
    .filter(([n]) => n > 0);
  const nx = d.next;
  const steps = M.jornadaSteps();
  const faq = M.tx('faq') || [];
  const R = d.rodape || {};

  main.innerHTML = `
    <section class="l-hero l-block${heroMedia ? ' has-media' : ''}">
      ${heroMedia}
      <div class="l-hero-in stack">
        <h1 class="display">${esc(M.tx(fut ? 'landing_fut_lema' : 'landing_lema'))}</h1>
        <p class="l-sub">${esc(M.fill(M.tx(fut ? 'landing_fut_sub' : 'landing_sub')))}</p>
        <div class="stack l-cta">
          <a class="btn primary" href="${M.withFront('/mapa?perto=1')}">${icon('locate')} ${fut ? esc(M.tx('landing_fut_cta_perto')) : 'Achar watch party perto de mim'}</a>
          <a class="btn ghost" href="${M.withFront('/grupos')}">${icon('bubble')} ${fut ? esc(M.tx('landing_fut_cta_grupo')) : 'Entrar no grupo da minha cidade'}</a>
        </div>
        ${nx ? `<a class="l-next card" href="${M.withFront('/mapa?jogo=' + nx.id)}"><span class="small dim">Próximo jogo · <span title="${esc(nx.modality)}">${esc(nx.modality_short || nx.modality)}</span></span>
          <b class="display">FURIA x ${esc(nx.opponent)}</b><span class="small">${esc(M.fmtDate(nx.start_utc))}</span><span class="countdown" id="l-count"></span></a>`
        : fut ? `<div class="l-next card" id="l-sem-jogo"><b class="display">${esc(M.tx('landing_fut_sem_jogo'))}</b>
          <a class="btn ghost" href="/eu?frente=futebol">${icon('calendar')} ${esc(M.tx('landing_fut_avisa'))}</a></div>` : ''}
      </div>
      ${m.video ? credit(m.video).replace('Foto: ', 'Vídeo: ') : firstPhoto ? credit(firstPhoto) : ''}
    </section>
    ${stats.length ? `<section class="l-numbers l-block" aria-label="Números">${stats.map(([n, l]) => `<div><b class="display">${num(n)}</b><span>${l}</span></div>`).join('')}</section>` : ''}
    <section class="l-block stack" id="como">
      <h2>Como funciona</h2>
      <ol class="l-steps">
        <li><span class="l-n">1</span><b>Ache uma ${esc(M.t('unidade'))}</b><span class="small dim">No mapa, as que estão Online já confirmaram os próximos jogos.</span></li>
        <li><span class="l-n">2</span><b>Diga Eu vou e faça o check-in presencial</b><span class="small dim">Toque em "Eu vou" e, no dia, leia o QR do local.</span></li>
        <li><span class="l-n">3</span><b>Junte sua ${esc(low('coletivo'))} e suba de nível</b><span class="small dim">Quanto mais gente nos jogos, mais a ${esc(low('coletivo'))} cresce.</span></li>
      </ol>
    </section>
    <section class="l-block stack" id="caminhos">
      <h2>Escolha seu caminho</h2>
      <div class="l-paths">
        <a class="l-path" href="/mapa">${icon('map')}<b>Assistir com a galera</b><span class="small dim">Mapa das watch parties e grupos da sua cidade.</span></a>
        <a class="l-path" href="/grupos/cadastrar">${icon('bubble')}<b>Divulgar meu grupo</b><span class="small dim">Seu grupo de WhatsApp no diretório, sem compromisso.</span></a>
        <div class="l-path">${icon('group')}<b>Criar ou trazer minha ${esc(low('coletivo'))}</b><span class="small dim">Monte do zero ou traga a turma que já existe.</span>
          <span class="row"><a class="btn ghost small-btn" href="/comunidades/criar">Criar minha comunidade</a><a class="btn ghost small-btn" href="/comunidades/trazer">Trazer minha comunidade</a></span></div>
        <a class="l-path" href="/cadastrar">${M.typeIcon('bar')}<b>Tenho um bar ou espaço</b><span class="small dim">Receba watch parties da FURIA no seu lugar.</span></a>
        <a class="l-path" href="/indicar-bar">${icon('heart')}<b>${esc(M.tx('indicar_titulo'))}</b><span class="small dim">${esc(M.tx('indicar_intro'))}</span></a>
      </div>
      <p class="small"><a href="/apoiar" data-apoiar>${esc(M.SUPPORT_TITLE)}</a></p>
    </section>
    <section class="l-block stack" id="jornada">
      <h2>${esc(M.fill('Da sua turma até {organizada}'))}</h2>
      <ol class="l-trail">${steps.map((s, i) => `<li><span class="l-n">${i}</span><b>${esc(s.nome)}</b>${s.min ? `<span class="small dim">${M.plural(s.min, 'membro', 'membros')}</span>` : ''}</li>`).join('')}</ol>
      <p><a class="btn ghost" href="/comunidades/jornada">Ver o passo a passo e os benefícios</a></p>
    </section>
    ${(d.mural || []).length ? `<section class="l-block stack" id="mural"><h2>Mural da torcida</h2>
      <div class="l-mural">${d.mural.map((p) => `<a href="/toca/${esc(p.slug)}#fotos"><img src="${esc(p.url)}" alt="Foto da torcida em ${esc(p.venue)}" loading="lazy"></a>`).join('')}</div></section>` : ''}
    ${galeria.length ? `<section class="l-block stack" id="fotos"><h2>A torcida pelo mundo</h2><div class="l-mural">${galeria.map((f) => `<figure><a href="${esc(f.url_grande || f.url)}" target="_blank" rel="noopener"><img src="${esc(f.url)}" alt="${esc(f.caption || '')}" title="${esc((f.caption || '') + (f.credit ? ' · Foto: ' + f.credit : ''))}" loading="lazy"></a>${shortCap(f)}</figure>`).join('')}</div></section>` : ''}
    <section class="l-block stack" id="faq">
      <h2>Perguntas frequentes</h2>
      ${faq.map((x) => `<details class="l-faq"><summary>${esc(M.fill(x.q))}</summary><p>${esc(M.fill(x.a))}</p></details>`).join('')}
    </section>
    <footer class="l-foot stack small">
      <nav class="row" aria-label="Links">
        ${R.comunidade ? `<a href="${esc(R.comunidade)}" rel="noopener" target="_blank">comunidade.furia.gg</a>` : ''}
        ${R.whatsapp_oficial ? `<a href="${esc(R.whatsapp_oficial)}" rel="noopener" target="_blank">WhatsApp oficial</a>` : ''}
        ${R.discord ? `<a href="${esc(R.discord)}" rel="noopener" target="_blank">Discord</a>` : ''}
        <a href="/inicio#como">Como funciona</a>
        <a href="/ajuda?de=/" data-help>Ajuda</a>
      </nav>
      <details id="termos"><summary>Termos e privacidade</summary><p>${esc(M.fill(M.tx('consent_data')))}</p><p>${esc(M.tx('consent_map'))}</p>
        <p>${esc(M.tx('terms_age'))} Telefone, e-mail e sobrenome nunca aparecem no site.</p></details>
    </footer>`;
  M.applyTerms(main);
  M.bindSupport(main);
  clearInterval(timer);
  if (nx && $('#l-count')) {
    const upd = () => { const el = $('#l-count'); if (el) el.textContent = nx.status === 'ao_vivo' ? 'Ao vivo' : new Date(nx.start_utc) <= Date.now() ? 'Começou' : M.countdown(nx.start_utc); };
    upd(); timer = setInterval(upd, 1000);
  }
  }
  if (location.hash === '#termos') $('#termos').open = true;
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
})();
