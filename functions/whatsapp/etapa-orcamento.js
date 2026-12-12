/**
 * functions/whatsapp/etapa-orcamento.js
 *
 * Vínculo da tarefa do bot à etapa REAL do orçamento da obra (pedido do
 * Tony, 12/12/2026: "caso definido no audio e tiver orçamento criado, ligar
 * a etapa do orçamento").
 *
 * Antes, a etapa da tarefa vinha só do catálogo fixo de palavras-chave
 * (`obra-etapas.js`): falar "na etapa de revestimentos da Casa 10" não
 * casava com nada, mesmo com o orçamento cadastrado. Agora, com a obra
 * resolvida, o texto do comando (transcrição do áudio ou texto digitado) é
 * casado com as etapas/subetapas cadastradas nos itens de
 * `tenants/<id>/orcamento` daquela obra. Casou → a tarefa nasce ligada à
 * etapa do orçamento. Não casou (sem orçamento, sem citação, ambiguidade)
 * → o chamador mantém o comportamento atual (catálogo ou "não
 * identificada"). O vínculo com o orçamento vence o catálogo.
 *
 * Módulo puro (não acessa o Firebase): quem lê o orçamento é o chamador
 * (index.js na criação, fluxo-tarefas.js no EDITAR), via Admin SDK — as
 * rules não mudam.
 */

const { normalizar } = require('./obra-etapas');

// Palavras que, sozinhas, não identificam etapa nenhuma: uma etapa chamada
// "Casa" ou "Obra" casaria com qualquer frase. Em nome composto elas valem
// ("Casa 10", "Bloco A").
const GENERICAS = new Set([
  'casa', 'obra', 'etapa', 'subetapa', 'servico', 'frente', 'fase',
  'geral', 'outro', 'outra', 'outros', 'outras', 'diversos', 'diversas'
]);

// Conectivos ignorados ao medir a cobertura de um nome composto.
const CONECTIVOS = new Set(['e', 'de', 'da', 'do', 'das', 'dos', 'em', 'na', 'no', 'a', 'o', 'para', 'com']);

/**
 * Tokens normalizados (minúsculas, sem acento — mesma normalização do
 * catálogo) com singularização simples do "s" final, para "revestimentos"
 * falado casar com a etapa "Revestimento" e vice-versa.
 */
function tokens(texto) {
  return normalizar(String(texto == null ? '' : texto))
    .split(' ')
    .filter(Boolean)
    .map(t => (t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t));
}

function significativos(nomeTokens) {
  return nomeTokens.filter(t => !CONECTIVOS.has(t));
}

/**
 * Especificidade mínima para um nome poder casar: nome de uma palavra só
 * precisa ser distintivo (>= 5 letras e fora das genéricas); nome composto
 * precisa ter algum termo com substância.
 */
function nomeEspecifico(nomeTokens) {
  const sig = significativos(nomeTokens);
  if (!sig.length) return false;
  if (sig.length === 1) return sig[0].length >= 5 && !GENERICAS.has(sig[0]);
  return sig.some(t => t.length >= 4) && sig.join('').length >= 5;
}

/**
 * Maior trecho contíguo do nome presente no texto, como score em caracteres.
 * Nome inteiro presente vale o tamanho todo; trecho parcial só vale se
 * cobrir pelo menos metade dos termos significativos e incluir um termo
 * distintivo (ex.: "revestimento" casa com "Revestimento e Acabamento",
 * mas "acabamento" sozinho também — quem decide é o score/empate).
 * Comparação por tokens inteiros: nada de casar dentro de outra palavra.
 */
function scoreNome(nome, textoTokens) {
  const nomeTokens = tokens(nome);
  if (!nomeTokens.length || !nomeEspecifico(nomeTokens)) return 0;
  const sig = significativos(nomeTokens);
  let melhor = 0;
  for (let ini = 0; ini < nomeTokens.length; ini++) {
    for (let fim = ini + 1; fim <= nomeTokens.length; fim++) {
      const trecho = nomeTokens.slice(ini, fim);
      const trechoSig = significativos(trecho);
      if (!trechoSig.length) continue;
      const inteiro = ini === 0 && fim === nomeTokens.length;
      if (!inteiro) {
        if (trechoSig.length * 2 < sig.length) continue;
        if (!trechoSig.some(t => t.length >= 5 && !GENERICAS.has(t))) continue;
      }
      // O trecho precisa aparecer contíguo no texto.
      let achou = false;
      for (let i = 0; i + trecho.length <= textoTokens.length && !achou; i++) {
        achou = trecho.every((t, j) => textoTokens[i + j] === t);
      }
      if (!achou) continue;
      const chars = trecho.join(' ').length;
      melhor = Math.max(melhor, inteiro ? chars : chars * 0.8);
    }
  }
  return melhor;
}

/**
 * Grupos (etapa, subetapa) do orçamento de UMA obra. O item guarda a obra
 * pelo código do select do painel; aceita também _id/nome por segurança
 * com registros antigos. A frente cadastrada no item é preservada.
 */
function gruposDoOrcamento(itens, obra) {
  const chaves = new Set(
    [obra?.cod, obra?._id, obra?.nome]
      .map(v => String(v == null ? '' : v).trim())
      .filter(Boolean)
  );
  if (!chaves.size) return [];
  const lista = Array.isArray(itens) ? itens : Object.values(itens || {});
  const grupos = new Map();
  for (const item of lista) {
    if (!item || !chaves.has(String(item.obra == null ? '' : item.obra).trim())) continue;
    const etapa = String(item.etapa || '').trim();
    if (!etapa) continue;
    const subEtapa = String(item.subEtapa || item.subetapa || '').trim();
    const chave = `${normalizar(etapa)}|${normalizar(subEtapa)}`;
    if (!grupos.has(chave)) {
      grupos.set(chave, { etapa, subEtapa, frente: String(item.frente || '').trim() });
    } else if (!grupos.get(chave).frente && item.frente) {
      grupos.get(chave).frente = String(item.frente).trim();
    }
  }
  return [...grupos.values()];
}

/**
 * Casa o texto com as etapas/subetapas do orçamento da obra.
 * Devolve { etapa, subEtapa, frente, fonte: 'orcamento' } ou null.
 *
 * Regras:
 * - O casamento mais longo/específico vence (mesma filosofia do
 *   identificarObraNoTexto).
 * - Etapa e subetapa citadas de forma consistente combinam ("revestimentos
 *   casa 10" liga etapa + subetapa, mesmo a subetapa sendo mais curta).
 * - Subetapa citada sozinha liga a etapa dela; etapa citada sozinha liga
 *   só a etapa (não chuta subetapa).
 * - Empate entre etapas diferentes, ou entre subetapas de etapas
 *   diferentes sem a etapa citada para desempatar: não chuta — devolve
 *   null e o chamador cai no catálogo.
 */
function casarEtapaOrcamento(texto, grupos) {
  const textoTokens = tokens(texto);
  if (!textoTokens.length || !Array.isArray(grupos) || !grupos.length) return null;

  // Melhor etapa citada (nomes distintos).
  const etapas = new Map();
  for (const g of grupos) {
    const chave = normalizar(g.etapa);
    if (!etapas.has(chave)) etapas.set(chave, g.etapa);
  }
  let melhorEtapa = null;
  let empateEtapa = false;
  for (const nome of etapas.values()) {
    const score = scoreNome(nome, textoTokens);
    if (!score) continue;
    if (!melhorEtapa || score > melhorEtapa.score) {
      melhorEtapa = { nome, score };
      empateEtapa = false;
    } else if (score === melhorEtapa.score) {
      empateEtapa = true;
    }
  }
  if (empateEtapa) melhorEtapa = null;

  // Subetapas citadas, com o maior score.
  const subs = grupos
    .filter(g => g.subEtapa)
    .map(g => ({ ...g, score: scoreNome(g.subEtapa, textoTokens) }))
    .filter(g => g.score > 0)
    .sort((a, b) => b.score - a.score);
  const topSubs = subs.length ? subs.filter(g => g.score === subs[0].score) : [];

  const montar = (grupo, comSub) => ({
    etapa: grupo.etapa,
    subEtapa: comSub ? grupo.subEtapa : '',
    frente: grupo.frente || '',
    fonte: 'orcamento'
  });

  if (topSubs.length) {
    // A etapa citada desempata subetapas homônimas de etapas diferentes e
    // combina com a subetapa dela.
    const compativel = melhorEtapa
      ? topSubs.find(g => normalizar(g.etapa) === normalizar(melhorEtapa.nome))
      : null;
    if (compativel) return montar(compativel, true);
    if (topSubs.length === 1) {
      const sub = topSubs[0];
      // Etapa citada de outra etapa, mais específica que a subetapa: ela
      // vence sozinha; empate de score entre as duas não chuta.
      if (melhorEtapa && melhorEtapa.score > sub.score) {
        const grupo = grupos.find(g => normalizar(g.etapa) === normalizar(melhorEtapa.nome));
        return montar(grupo, false);
      }
      if (melhorEtapa && melhorEtapa.score === sub.score) return null;
      return montar(sub, true);
    }
    // Empate entre subetapas sem etapa citada que desempate: se a etapa
    // citada existe, ela ainda vale sozinha; senão, não chuta.
    if (!melhorEtapa) return null;
  }

  if (melhorEtapa) {
    const grupo = grupos.find(g => normalizar(g.etapa) === normalizar(melhorEtapa.nome));
    return montar(grupo, false);
  }
  return null;
}

/** Atalho: itens do orçamento + obra resolvida + texto → vínculo ou null. */
function vincularEtapaOrcamento(texto, itens, obra) {
  return casarEtapaOrcamento(texto, gruposDoOrcamento(itens, obra));
}

module.exports = {
  gruposDoOrcamento,
  casarEtapaOrcamento,
  vincularEtapaOrcamento,
  // expostos para testes
  tokens,
  scoreNome
};
