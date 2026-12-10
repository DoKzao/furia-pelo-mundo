// Lote 6C: "separar por estado". Função pura, usada no navegador (window.MS) e nos testes (require).
// Ordem: "Nacional", depois cada UF em ordem alfabética do nome ("São Paulo · SP"), depois "Internacional".
// Item sem UF e sem país (ou país BR) = Nacional. País fora do Brasil = Internacional. A ordem dos itens dentro da seção é mantida.
(function (root) {
  'use strict';
  const UF_NAMES = { AC: 'Acre', AL: 'Alagoas', AM: 'Amazonas', AP: 'Amapá', BA: 'Bahia', CE: 'Ceará', DF: 'Distrito Federal', ES: 'Espírito Santo',
    GO: 'Goiás', MA: 'Maranhão', MG: 'Minas Gerais', MS: 'Mato Grosso do Sul', MT: 'Mato Grosso', PA: 'Pará', PB: 'Paraíba', PE: 'Pernambuco', PI: 'Piauí',
    PR: 'Paraná', RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RO: 'Rondônia', RR: 'Roraima', RS: 'Rio Grande do Sul', SC: 'Santa Catarina',
    SE: 'Sergipe', SP: 'São Paulo', TO: 'Tocantins' };
  // Chave da seção: 'nacional', 'uf:SP' ou 'internacional'. `scope` (torcida) vence quando vier.
  function keyOf(x) {
    if (x.scope === 'internacional' || (x.country && x.country !== 'BR')) return 'internacional';
    if (x.scope === 'nacional') return 'nacional';
    if (x.uf && UF_NAMES[x.uf]) return 'uf:' + x.uf;
    return 'nacional';
  }
  const titleOf = (key) => (key === 'nacional' ? 'Nacional' : key === 'internacional' ? 'Internacional' : `${UF_NAMES[key.slice(3)]} · ${key.slice(3)}`);
  function sections(list) {
    const by = new Map();
    for (const x of list || []) { const k = keyOf(x); if (!by.has(k)) by.set(k, []); by.get(k).push(x); }
    const ufs = [...by.keys()].filter((k) => k.startsWith('uf:')).sort((a, b) => UF_NAMES[a.slice(3)].localeCompare(UF_NAMES[b.slice(3)], 'pt-BR'));
    return ['nacional', ...ufs, 'internacional'].filter((k) => by.has(k)).map((k) => ({ key: k, title: titleOf(k), items: by.get(k) }));
  }
  const api = { UF_NAMES, keyOf, titleOf, sections };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MS = api;
})(typeof window !== 'undefined' ? window : this);
