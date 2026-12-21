// Coordenadas do centro de cada município do Brasil (IBGE), para o mapa ir até a cidade
// mesmo quando os clientes de lá ainda não têm geolocalização cadastrada.
// Fonte: github.com/kelvins/municipios-brasileiros (licença MIT).
'use strict';
const dados = require('./municipios.json');
const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/['-]/g, ' ').replace(/\s+/g, ' ').trim();
/** [lat, lon] pelo código IBGE (7 ou 6 dígitos) ou pelo nome + UF; null se não achar. */
function coordCidade(ibge, uf, nome) {
  const k = String(ibge || '').replace(/\D/g, '');
  if (k.length === 7 && dados.ibge[k]) return dados.ibge[k];
  if (k.length === 6) { const a = Object.keys(dados.ibge).find((x) => x.startsWith(k)); if (a) return dados.ibge[a]; }
  const u = String(uf || '').trim().toUpperCase();
  if (u && nome) { const c = dados.nome[`${u}|${norm(nome)}`]; if (c) return c; }
  return null;
}
module.exports = { coordCidade };
