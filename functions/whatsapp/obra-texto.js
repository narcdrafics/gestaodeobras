// Identificação de obra em texto livre (mensagens do WhatsApp).
//
// Regressão (log ao vivo 2026-12-10 15:31–15:32 -03): antes do commit b836996
// (2026-05-08, "sistema usa detecção local para textos") toda mensagem ia
// para o GPT, que extraía o nome da obra do texto livre. A detecção local
// passou a pular o GPT para textos curtos e a deixar obra_nome: null —
// então "Colocação de pedras na escada casa 5 obra timbumba" era entendida
// como criar_tarefa, mas buscarObra() não tinha nome para buscar e, com
// várias obras ativas, devolvia null ("Não identifiquei a obra."), mesmo
// com a obra "Timbumba" cadastrada no tenant.
//
// Este helper restaura a identificação sem voltar a chamar o GPT para
// tudo: casa quando o nome COMPLETO normalizado de uma obra ativa aparece
// no texto normalizado da mensagem. "Timbumba" casa com "...obra timbumba",
// mas "Muro Timbumba" só casa se o texto trouxer "muro timbumba" inteiro.
// Em empate de tamanho, prefere o nome mais longo; se ainda empatar,
// retorna null (o bot pede a obra, como antes).

function normTexto(str) {
  if (!str) return '';
  return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function identificarObraNoTexto(texto, listaAtivas) {
  const textoNorm = normTexto(texto);
  if (!textoNorm) return null;
  let melhor = null;
  let melhorLen = 0;
  for (const obra of listaAtivas || []) {
    const nomeNorm = normTexto(obra && obra.nome);
    if (!nomeNorm) continue;
    if (!textoNorm.includes(nomeNorm)) continue;
    if (nomeNorm.length > melhorLen) {
      melhor = obra;
      melhorLen = nomeNorm.length;
    } else if (nomeNorm.length === melhorLen) {
      melhor = null; // empate: sem vencedor único, pede a obra
    }
  }
  return melhor;
}

module.exports = { identificarObraNoTexto, normTexto };
