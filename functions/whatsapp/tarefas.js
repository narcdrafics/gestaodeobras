/**
 * functions/whatsapp/tarefas.js
 *
 * Confirmação das tarefas pedidas pelo WhatsApp: o pedido vira um rascunho
 * em `tarefas_pendentes`, o bot mostra uma prévia do que entendeu e só grava
 * depois que o usuário responde CONFIRMAR (EDITAR ajusta, CANCELAR descarta).
 *
 * Resgate do commit b768a71 (04/12/2026, "tarefa por nome de obra com
 * confirmacao antes de salvar"), adaptado à main atual:
 * - A resolução da obra NÃO vive aqui: continua em `buscarObra()` no
 *   `functions/index.js` (com o `identificarObraNoTexto` do texto livre).
 *   Por isso as funções de busca de obra do original
 *   (`resolverPedidoTarefa`, `encontrarObraPorNome`, `encontrarObrasNoTexto`,
 *   `separarObraEDescricao`, `montarMensagemSolicitacao` e afins) ficaram
 *   fora — manter dois resolvedores de obra seria duplicar a lógica e
 *   divergir o comportamento já testado.
 * - A sintaxe do comando (`extrairComandoTarefa`) também ficou fora: a
 *   detecção de texto curto do `index.js` não mudou neste resgate.
 *
 * Tudo neste módulo é puro (não acessa o Firebase) para poder ser testado
 * sem credenciais. O `functions/index.js` é quem lê/grava o rascunho.
 */

const { detectarEtapas, detectarPrioridade } = require('./obra-etapas');
const { formatarTextoTarefa } = require('./texto-tarefa');

const TTL_DRAFT_MS = 60 * 60 * 1000; // 1 hora para confirmar

// EDITAR: mesma formatação da entrada, mais o corte da pontuação final
// que já existia.
function limparDescricao(texto) {
  return formatarTextoTarefa(texto).replace(/[\s\-–—:;,.!?]+$/, '').trim();
}

function chaveObra(obra) {
  return String(obra?.cod ?? obra?._id ?? obra?.nome ?? '').trim();
}

function montarPreviewTarefa(pedido = {}) {
  const { obra, descricao, etapa, prioridade } = pedido;
  const nomeObra = typeof obra === 'string'
    ? obra
    : String(obra?.nome || obra?.cod || 'Obra');

  const linhas = [
    '🎯 *Confirmar tarefa?*',
    '',
    `📋 *O que:* ${formatarTextoTarefa(descricao) || '—'}`,
    `🏗️ *Obra:* ${nomeObra}`
  ];

  if (etapa) {
    const frente = etapa.frente || '—';
    const prio = prioridade || etapa.prioridade || 'Média';
    // Etapa vinculada ao orçamento da obra (12/12/2026): a prévia deixa
    // claro a origem e mostra a subetapa citada, quando houver.
    if (etapa.fonte === 'orcamento') {
      const nome = etapa.subEtapa ? `${etapa.etapa} · ${etapa.subEtapa}` : etapa.etapa;
      linhas.push(`📂 *Etapa (orçamento):* ${nome || '—'} | 🔨 ${frente} | ${prio}`);
    } else {
      linhas.push(`📂 *Etapa:* ${etapa.etapa || '—'} | 🔨 ${frente} | ${prio}`);
    }
  } else {
    linhas.push('📂 *Etapa:* não identificada (a tarefa será salva para revisão)');
    if (prioridade) linhas.push(`⚡ *Prioridade:* ${prioridade}`);
  }

  linhas.push(
    '',
    'Nada foi salvo ainda.',
    '',
    '✅ Responda *CONFIRMAR* para salvar',
    '✏️ *EDITAR <nova descrição>* para ajustar',
    '❌ *CANCELAR* para descartar'
  );
  return linhas.join('\n');
}

/**
 * Reconhece a resposta do usuário à prévia.
 * `forte` indica um comando explícito (CONFIRMAR/CANCELAR/EDITAR); SIM/OK/NÃO
 * são aceitos apenas quando existe um rascunho pendente.
 */
function detectarAcaoPendente(texto) {
  const limpo = String(texto == null ? '' : texto)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

  if (!limpo) return null;

  if (/^(CONFIRMAR|CONFIRMA|SALVAR|SALVA|PODE SALVAR)$/.test(limpo)) {
    return { acao: 'confirmar', forte: true };
  }
  if (/^(SIM|OK|ISSO|ISSO MESMO|CORRETO|CERTO)$/.test(limpo)) {
    return { acao: 'confirmar', forte: false };
  }
  if (/^(CANCELAR|CANCELA|DESCARTAR|DESCARTA|EXCLUIR|EXCLUI)$/.test(limpo)) {
    return { acao: 'cancelar', forte: true };
  }
  if (/^(NAO|NAO SALVAR)$/.test(limpo)) {
    return { acao: 'cancelar', forte: false };
  }

  const edicao = String(texto == null ? '' : texto)
    .trim()
    .match(/^(EDITAR|EDITE|CORRIGIR|CORRIGE|ALTERAR|ALTERA)\b[\s:,\-–—]*(.*)$/i);
  if (edicao) {
    return { acao: 'editar', forte: true, novaDescricao: edicao[2].trim() };
  }

  return null;
}

function chaveRemetente(from) {
  const digitos = String(from == null ? '' : from).replace(/\D/g, '');
  return digitos || 'desconhecido';
}

function montarDraft({ pedido, user, from, textoOriginal } = {}) {
  const obra = pedido?.obra || {};
  return {
    tipo: 'tarefa',
    obra: chaveObra(obra),
    obraNome: String(obra.nome || obra.cod || '').trim(),
    descricao: formatarTextoTarefa(pedido?.descricao),
    etapa: pedido?.etapa?.etapa || '',
    subEtapa: pedido?.etapa?.subEtapa || '',
    etapaCodigo: pedido?.etapa?.codigo || '',
    etapaFonte: pedido?.etapa?.fonte || '',
    frente: pedido?.etapa?.frente || '',
    prioridade: pedido?.prioridade || pedido?.etapa?.prioridade || 'Média',
    criadoEm: Date.now(),
    criadoPor: String(user?.nome || user?.email || 'WhatsApp'),
    telefone: chaveRemetente(from),
    textoOriginal: String(textoOriginal || '')
  };
}

/**
 * EDITAR refaz a classificação da nova descrição. `vinculo` é o casamento
 * com a etapa real do orçamento da obra do rascunho (etapa-orcamento.js),
 * resolvido pelo chamador que tem acesso ao banco; quando existe, vence o
 * catálogo — mesma precedência da criação. Sem vínculo, comportamento
 * atual: catálogo ou "não identificada".
 */
function atualizarDraftComDescricao(draft, novaDescricao, vinculo = null) {
  const descricao = limparDescricao(novaDescricao);
  if (!descricao) return null;

  const etapas = detectarEtapas(descricao);
  const etapa = etapas[0] || null;
  if (vinculo) {
    return {
      ...draft,
      descricao,
      etapa: vinculo.etapa || '',
      subEtapa: vinculo.subEtapa || '',
      etapaCodigo: '',
      etapaFonte: 'orcamento',
      frente: vinculo.frente || etapa?.frente || vinculo.subEtapa || vinculo.etapa || '',
      prioridade: detectarPrioridade(descricao) || etapa?.prioridade || draft?.prioridade || 'Média'
    };
  }
  return {
    ...draft,
    descricao,
    etapa: etapa?.etapa || '',
    subEtapa: '',
    etapaCodigo: etapa?.codigo || '',
    etapaFonte: etapa ? 'catalogo' : '',
    frente: etapa?.frente || '',
    prioridade: detectarPrioridade(descricao) || etapa?.prioridade || draft?.prioridade || 'Média'
  };
}

function draftParaPedido(draft = {}) {
  return {
    obra: { nome: draft.obraNome || draft.obra, cod: draft.obra },
    descricao: draft.descricao,
    etapa: draft.etapa
      ? {
          etapa: draft.etapa,
          subEtapa: draft.subEtapa || '',
          codigo: draft.etapaCodigo,
          frente: draft.frente,
          fonte: draft.etapaFonte || '',
          prioridade: draft.prioridade
        }
      : null,
    prioridade: draft.prioridade
  };
}

function montarPreviewDraft(draft) {
  return montarPreviewTarefa(draftParaPedido(draft));
}

function draftExpirado(draft, agora = Date.now()) {
  if (!draft || !draft.criadoEm) return true;
  return (agora - Number(draft.criadoEm)) > TTL_DRAFT_MS;
}

function proximoCodigoTarefa(lista) {
  const itens = Array.isArray(lista) ? lista : Object.values(lista || {});
  const numeros = itens
    .map(t => parseInt(String(t?.cod || '').replace(/^TF/i, '').replace(/\D/g, ''), 10))
    .filter(n => Number.isFinite(n));
  return `TF${String(Math.max(0, ...numeros) + 1).padStart(3, '0')}`;
}

function montarTarefaSalva(draft, { user, hoje, cod } = {}) {
  return {
    cod,
    obra: String(draft?.obra || ''),
    desc: formatarTextoTarefa(draft?.descricao),
    etapa: draft?.etapa || '',
    subEtapa: draft?.subEtapa || '',
    etapaCodigo: draft?.etapaCodigo || '',
    etapaFonte: draft?.etapaFonte || '',
    frente: draft?.frente || '',
    prior: draft?.prioridade || 'Média',
    resp: 'Equipe',
    status: 'Pendente',
    criacao: hoje || '',
    prazo: '',
    conclusao: '',
    perc: 0,
    criadoPor: String(user?.nome || user?.email || 'WhatsApp'),
    origem: 'WhatsApp'
  };
}

function montarMensagemTarefaSalva(tarefa, obra) {
  const nomeObra = String(obra?.nome || obra?.obraNome || tarefa?.obra || '—');
  const etapa = tarefa?.etapa
    ? `\n📂 ${tarefa.etapa}${tarefa.subEtapa ? ` · ${tarefa.subEtapa}` : ''}${tarefa.etapaFonte === 'orcamento' ? ' (orçamento)' : ''} | 🔨 ${tarefa.frente || '—'} | ${tarefa.prior || 'Média'}`
    : '';
  return (
    `✅ *Tarefa salva!* (${tarefa?.cod || 'TF'})\n\n` +
    `📋 *O que:* ${formatarTextoTarefa(tarefa?.desc) || '—'}\n` +
    `🏗️ *Obra:* ${nomeObra}${etapa}\n\n` +
    'Já está no painel.'
  );
}

module.exports = {
  TTL_DRAFT_MS,
  montarPreviewTarefa,
  detectarAcaoPendente,
  chaveRemetente,
  montarDraft,
  atualizarDraftComDescricao,
  draftParaPedido,
  montarPreviewDraft,
  draftExpirado,
  proximoCodigoTarefa,
  montarTarefaSalva,
  montarMensagemTarefaSalva,
  limparDescricao,
  formatarTextoTarefa,
  // exposto para testes/uso eventual
  chaveObra
};
