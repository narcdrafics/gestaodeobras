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

// Remove da descrição o trecho que só nomeia a obra já identificada
// ("...casa 4 obra timbumba" -> "...casa 4"; "Timbumba - rebocar" ->
// "rebocar"). Só corta no início (com separador) ou no fim: menção no
// meio de uma frase com outro sentido ("levar material da Timbumba para
// a casa 4") fica intacta. Comparação sem acento/caixa, nome completo.
const PREP_OBRA = new Set(['na', 'no', 'nas', 'nos', 'em', 'da', 'do', 'das', 'dos', 'a', 'ao', 'para', 'pra']);
const SEPARADOR = /^[-\u2013\u2014:;,]+$/;

function tokenNorm(token) {
  return normTexto(token).replace(/[^a-z0-9]/g, '');
}

function removerObraDaDescricao(descricao, nomeObra) {
  const texto = String(descricao == null ? '' : descricao).trim();
  const nomeTokens = String(nomeObra == null ? '' : nomeObra)
    .trim().split(/\s+/).map(tokenNorm).filter(Boolean);
  if (!texto || !nomeTokens.length) return texto;

  let tokens = texto.split(/\s+/);
  const casaEm = (inicio) => {
    const norms = tokens.map(tokenNorm);
    return nomeTokens.every((t, i) => norms[inicio + i] === t);
  };

  let mudou = true;
  while (mudou) {
    mudou = false;
    const norms = tokens.map(tokenNorm);
    // Fim: [preposição] [obra] <nome> | [-] <nome solto>
    if (tokens.length > nomeTokens.length && casaEm(tokens.length - nomeTokens.length)) {
      let corte = tokens.length - nomeTokens.length;
      if (corte > 0 && norms[corte - 1] === 'obra') corte--;
      if (corte > 0 && PREP_OBRA.has(norms[corte - 1])) corte--;
      if (corte > 0 && SEPARADOR.test(tokens[corte - 1])) corte--;
      if (corte > 0) { tokens = tokens.slice(0, corte); mudou = true; continue; }
    }
    // Início: [obra] <nome> seguido de separador ("Timbumba - rebocar").
    const inicio = norms[0] === 'obra' ? 1 : 0;
    if (tokens.length > inicio + nomeTokens.length && casaEm(inicio)) {
      const depois = tokens[inicio + nomeTokens.length];
      const ultimoNome = tokens[inicio + nomeTokens.length - 1];
      if (SEPARADOR.test(depois)) {
        tokens = tokens.slice(inicio + nomeTokens.length + 1);
        mudou = true; continue;
      }
      if (/[-\u2013\u2014:;,]$/.test(ultimoNome)) {
        tokens = tokens.slice(inicio + nomeTokens.length);
        mudou = true; continue;
      }
    }
  }

  const limpo = tokens.join(' ')
    .replace(/[\s\-\u2013\u2014:;,.!?]+$/, '')
    .replace(/^[\s\-\u2013\u2014:;,.!?]+/, '')
    .trim();
  return limpo || texto;
}

/**
 * Chave de casamento de descrição de tarefa: sem acento/caixa, sem
 * pontuação de borda (", mudar altura..." casa com "Mudar altura..."),
 * sem o sufixo que só nomeia a obra ("... obra timbumba") e com
 * separadores colapsados. É para RESOLVER a mesma tarefa entre lista e
 * gravação, nunca para exibir.
 */
function chaveDescricaoTarefa(descricao, nomeObra) {
  const semObra = nomeObra ? removerObraDaDescricao(descricao, nomeObra) : String(descricao == null ? '' : descricao);
  return normTexto(semObra)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

module.exports = { identificarObraNoTexto, normTexto, removerObraDaDescricao, chaveDescricaoTarefa };
