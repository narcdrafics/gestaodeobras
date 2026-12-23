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
const { removerObraDaDescricao } = require('./obra-texto');

const TTL_DRAFT_MS = 60 * 60 * 1000; // 1 hora para confirmar

// EDITAR: mesma formatação da entrada, mais o corte da pontuação final
// que já existia.
function limparDescricao(texto) {
  return formatarTextoTarefa(texto).replace(/[\s\-–—:;,.!?]+$/, '').trim();
}

// ==================== PRAZO ====================
// Tarefa sem prazo só entra no lembrete depois de 3 dias aberta, então a prévia
// pergunta o prazo antes de salvar. O parser é pequeno de propósito:
// hoje/amanhã/depois de amanhã, dia da semana e dd/mm[/aaaa] — no texto
// original ("rebocar amanhã", "até sexta") ou na resposta PRAZO <...>/SEM
// PRAZO. CONFIRMAR continua salvando sem prazo: perguntar não é travar.

const DIAS_SEMANA = {
  domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6
};

function isoDeData(d) {
  return d.toISOString().slice(0, 10);
}

function dataDeISO(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
  return Number.isNaN(d.getTime()) ? null : d;
}

function somarDias(iso, dias) {
  const d = dataDeISO(iso);
  if (!d) return '';
  d.setUTCDate(d.getUTCDate() + dias);
  return isoDeData(d);
}

function formatarPrazoBR(prazo) {
  const m = String(prazo || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

function normPrazo(texto) {
  return String(texto == null ? '' : texto)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Extrai o prazo de um texto. Devolve { prazo, semPrazo, trecho } ou null.
 * `trecho` é o pedaço casado no texto original, para sair da descrição.
 */
function extrairPrazo(texto, hoje) {
  const original = String(texto == null ? '' : texto);
  const norm = normPrazo(original);
  if (!norm || !dataDeISO(hoje)) return null;

  if (/\bsem prazo\b/.test(norm)) {
    const m = original.match(/\bsem\s+prazo\b/i);
    return { prazo: '', semPrazo: true, trecho: m ? m[0] : '' };
  }

  const rel = norm.match(/\b(depois de amanha|amanha|hoje)\b/);
  if (rel) {
    const dias = rel[1] === 'hoje' ? 0 : rel[1] === 'amanha' ? 1 : 2;
    const m = original.match(/\b(depois\s+de\s+amanh[ãa]|amanh[ãa]|hoje)/i);
    return { prazo: somarDias(hoje, dias), semPrazo: false, trecho: m ? m[0] : '' };
  }

  const data = norm.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (data) {
    const dia = +data[1]; const mes = +data[2];
    let ano = data[3] ? +data[3] : +String(hoje).slice(0, 4);
    if (ano < 100) ano += 2000;
    const d = new Date(Date.UTC(ano, mes - 1, dia, 12));
    if (d.getUTCDate() === dia && d.getUTCMonth() === mes - 1) {
      let prazo = isoDeData(d);
      // dd/mm sem ano já passado é o próximo ano ("prazo 05/01" em dezembro).
      if (!data[3] && prazo < hoje) prazo = `${ano + 1}-${prazo.slice(5)}`;
      const m = original.match(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/);
      return { prazo, semPrazo: false, trecho: m ? m[0] : '' };
    }
    return null;
  }

  const semana = norm.match(
    /\b(proxima\s+|proximo\s+)?(domingo|segunda|terca|quarta|quinta|sexta|sabado)(?:\s*-?\s*feira)?\b/);
  if (semana) {
    const alvo = DIAS_SEMANA[semana[2]];
    const dow = dataDeISO(hoje).getUTCDay();
    let diff = (alvo - dow + 7) % 7;
    if (semana[1] && diff === 0) diff = 7;
    const m = original.match(
      /\b(pr[óo]xim[ao]\s+)?(domingo|segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado)(\s*-?\s*feira)?\b/i);
    return { prazo: somarDias(hoje, diff), semPrazo: false, trecho: m ? m[0] : '' };
  }

  return null;
}

/** Resposta ao pedido de prazo: "amanhã", "20/12", "sexta", "sem prazo". */
function interpretarRespostaPrazo(texto, hoje) {
  return extrairPrazo(texto, hoje);
}

/**
 * Descrição final da tarefa: sem o trecho que nomeia a obra já
 * identificada e sem o trecho do prazo (que vira campo próprio).
 * `textoPrazo` é onde procurar prazo quando a descrição já veio limpa
 * pelo GPT (comando original); a descrição tem precedência.
 */
function prepararDescricaoTarefa(descricao, nomeObra, { textoPrazo = '', hoje = '' } = {}) {
  let desc = removerObraDaDescricao(String(descricao == null ? '' : descricao), nomeObra);
  let achado = extrairPrazo(desc, hoje);
  if (achado && achado.trecho) {
    desc = desc.replace(achado.trecho, ' ')
      .replace(/\s+(?:at[ée]|para|pra|pro|no|na|em|dia)\s*$/i, '')
      .replace(/\s+/g, ' ').trim();
    desc = removerObraDaDescricao(desc, nomeObra);
  }
  if (!achado && textoPrazo) achado = extrairPrazo(textoPrazo, hoje);
  return {
    descricao: formatarTextoTarefa(desc),
    prazo: achado ? achado.prazo : '',
    prazoDefinido: !!achado
  };
}

function chaveObra(obra) {
  return String(obra?.cod ?? obra?._id ?? obra?.nome ?? '').trim();
}

function montarPreviewTarefa(pedido = {}) {
  const { obra, descricao, etapa, prioridade } = pedido;
  const nomeObra = typeof obra === 'string'
    ? obra
    : String(obra?.nome || obra?.cod || 'Obra');
  const preparo = prepararDescricaoTarefa(descricao, nomeObra, { hoje: pedido.hoje || '' });
  const prazo = pedido.prazo || preparo.prazo;
  const prazoDefinido = pedido.prazoDefinido ?? preparo.prazoDefinido;

  const linhas = [
    '🎯 *Confirmar tarefa?*',
    '',
    `📋 *O que:* ${preparo.descricao || '—'}`,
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

  if (prazo) {
    linhas.push(`📅 *Prazo:* ${formatarPrazoBR(prazo)}`);
  } else if (prazoDefinido) {
    linhas.push('📅 *Prazo:* sem prazo');
  } else {
    linhas.push('📅 *Prazo:* não informado — sem prazo ela só entra no lembrete depois de 3 dias aberta');
  }

  linhas.push(
    '',
    'Nada foi salvo ainda.',
    '',
    '✅ Responda *CONFIRMAR* para salvar'
  );
  if (!prazoDefinido) {
    linhas.push('📅 *PRAZO amanhã* / *PRAZO 20/12* / *PRAZO sexta* para definir, ou *SEM PRAZO*');
  }
  linhas.push(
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

  if (limpo === 'SEM PRAZO') {
    return { acao: 'prazo', forte: true, prazoTexto: 'sem prazo' };
  }
  const prazoMatch = String(texto == null ? '' : texto)
    .trim()
    .match(/^PRAZO\b[\s:,\-–—]*(.+)$/i);
  if (prazoMatch) {
    return { acao: 'prazo', forte: true, prazoTexto: prazoMatch[1].trim() };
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
  const preparo = prepararDescricaoTarefa(pedido?.descricao, obra.nome, {
    textoPrazo: pedido?.textoPrazo || textoOriginal || '',
    hoje: pedido?.hoje || ''
  });
  return {
    tipo: 'tarefa',
    obra: chaveObra(obra),
    obraNome: String(obra.nome || obra.cod || '').trim(),
    descricao: preparo.descricao,
    prazo: pedido?.prazo || preparo.prazo,
    prazoDefinido: pedido?.prazoDefinido ?? preparo.prazoDefinido,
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
function atualizarDraftComDescricao(draft, novaDescricao, vinculo = null, hoje = '') {
  const preparo = prepararDescricaoTarefa(limparDescricao(novaDescricao), draft?.obraNome, { hoje });
  const descricao = preparo.descricao;
  if (!descricao) return null;
  // Prazo citado na nova descrição atualiza; sem citação, mantém o do rascunho.
  const prazoCampos = preparo.prazoDefinido
    ? { prazo: preparo.prazo, prazoDefinido: true }
    : {};

  const etapas = detectarEtapas(descricao);
  const etapa = etapas[0] || null;
  if (vinculo) {
    return {
      ...draft,
      ...prazoCampos,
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
    ...prazoCampos,
    descricao,
    etapa: etapa?.etapa || '',
    subEtapa: '',
    etapaCodigo: etapa?.codigo || '',
    etapaFonte: etapa ? 'catalogo' : '',
    frente: etapa?.frente || '',
    prioridade: detectarPrioridade(descricao) || etapa?.prioridade || draft?.prioridade || 'Média'
  };
}

function atualizarDraftComPrazo(draft, prazoTexto, hoje = '') {
  const achado = interpretarRespostaPrazo(prazoTexto, hoje);
  if (!achado) return null;
  return { ...draft, prazo: achado.prazo, prazoDefinido: true };
}

function draftParaPedido(draft = {}) {
  return {
    obra: { nome: draft.obraNome || draft.obra, cod: draft.obra },
    descricao: draft.descricao,
    prazo: draft.prazo || '',
    prazoDefinido: draft.prazoDefinido ?? !!draft.prazo,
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
    prazo: draft?.prazo || '',
    conclusao: '',
    perc: 0,
    criadoPor: String(user?.nome || user?.email || 'WhatsApp'),
    alteradoPor: String(user?.nome || user?.email || 'WhatsApp'),
    alteradoPorRole: String(user?.role || ''),
    alteradoEm: Date.now(),
    alteradoVia: 'WhatsApp',
    origem: 'WhatsApp'
  };
}

function montarMensagemTarefaSalva(tarefa, obra) {
  const nomeObra = String(obra?.nome || obra?.obraNome || tarefa?.obra || '—');
  const etapa = tarefa?.etapa
    ? `\n📂 ${tarefa.etapa}${tarefa.subEtapa ? ` · ${tarefa.subEtapa}` : ''}${tarefa.etapaFonte === 'orcamento' ? ' (orçamento)' : ''} | 🔨 ${tarefa.frente || '—'} | ${tarefa.prior || 'Média'}`
    : '';
  const prazo = tarefa?.prazo ? `\n📅 *Prazo:* ${formatarPrazoBR(tarefa.prazo)}` : '';
  return (
    '✅ *Tarefa salva!*\n\n' +
    `📋 *O que:* ${formatarTextoTarefa(tarefa?.desc) || '—'}\n` +
    `🏗️ *Obra:* ${nomeObra}${etapa}${prazo}\n\n` +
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
  atualizarDraftComPrazo,
  extrairPrazo,
  interpretarRespostaPrazo,
  prepararDescricaoTarefa,
  formatarPrazoBR,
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
