/**
 * functions/whatsapp/tarefas.js
 *
 * Interpretação e confirmação das tarefas pedidas pelo WhatsApp.
 *
 * O fluxo antigo exigia a sintaxe rígida `TAREFA <Obra> - <descrição>` e
 * gravava a tarefa na mesma mensagem. Aqui o pedido é interpretado com mais
 * liberdade (hífen, dois-pontos, quebra de linha, "na obra X" ou o nome da obra
 * no meio da frase) e sempre passa por uma prévia antes de gravar.
 *
 * Tudo neste módulo é puro (não acessa o Firebase) para poder ser testado
 * sem credenciais. O `functions/index.js` é quem lê/grava o rascunho.
 */

const { detectarEtapas, detectarPrioridade, normalizar } = require('./obra-etapas');

const STATUS_ATIVOS = ['ativa', 'em andamento', 'planejada', 'execucao'];

// Verbos aceitos antes de "tarefa": "TAREFA ...", "adicionar tarefa ...",
// "criar uma tarefa ...", "quero adicionar uma tarefa ...", etc.
const PREFIXO_COMANDO = new RegExp(
  '^(?:(?:quero|preciso|pode|poderia|me\\s+ajuda\\s+a)\\s+)?' +
  '(?:(?:de\\s+)?(?:adicionar|adiciona|adiciono|criar|cria|crio|nova|novo|lan[cç]ar|lan[cç]a|registrar|registra|abrir|abre|incluir|inclui)\\s+(?:uma\\s+|um\\s+)?|(?:uma\\s+|um\\s+))?' +
  'tarefas?\\b[\\s:.,;\\-–—]*',
  'i'
);

const GENERICOS = new Set([
  'obra', 'casa', 'predio', 'apartamento', 'terreno', 'muro',
  'reforma', 'construcao', 'galpao', 'loja', 'sala'
]);

// Variantes acentuadas das letras usadas nos nomes de obra. O texto do
// WhatsApp pode chegar em NFC ("á") ou NFD ("a" + acento), por isso cada
// letra aceita também marcas combinantes depois dela.
const VARIANTES = {
  a: '[aáàâãä]',
  e: '[eéèêë]',
  i: '[iíìîï]',
  o: '[oóòôõö]',
  u: '[uúùûü]',
  c: '[cç]',
  n: '[nñ]',
  y: '[yýÿ]'
};

const TTL_DRAFT_MS = 60 * 60 * 1000; // 1 hora para confirmar

function escaparRegex(texto) {
  return String(texto).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function listaDeObras(obras) {
  const lista = Array.isArray(obras) ? obras : Object.values(obras || {});
  return lista.filter(Boolean);
}

function chaveObra(obra) {
  return String(obra?.cod ?? obra?._id ?? obra?.nome ?? '').trim();
}

function mesmaObra(a, b) {
  return chaveObra(a) === chaveObra(b);
}

function obraAtiva(obra) {
  return !!obra && STATUS_ATIVOS.includes(normalizar(String(obra.status || '')));
}

function obrasAtivas(obras) {
  return listaDeObras(obras).filter(obraAtiva);
}

/**
 * Remove o comando do começo da mensagem e devolve o resto.
 * `temComando` é true para "TAREFA ...", "adicionar tarefa ...", etc.
 */
function extrairComandoTarefa(texto) {
  const original = String(texto == null ? '' : texto).trim();
  const match = original.match(PREFIXO_COMANDO);
  if (!match) return { temComando: false, resto: original };
  return { temComando: true, resto: original.slice(match[0].length).trim() };
}

/**
 * Separa "<obra> - <descrição>" sem depender de um único separador.
 * Devolve null quando não há um separador claro.
 */
function separarObraEDescricao(texto) {
  const bruto = String(texto == null ? '' : texto).trim();
  if (!bruto) return null;

  const linhas = bruto.split(/\n+/).map(s => s.trim()).filter(Boolean);
  if (linhas.length >= 2) {
    return { esquerda: linhas[0], direita: linhas.slice(1).join(' ').trim() };
  }

  const match = bruto.match(/^(.{1,80}?)\s*(?:[-–—]|:)\s+(.+)$/);
  if (!match) return null;
  const esquerda = match[1].trim();
  const direita = match[2].trim();
  // Evita tratar horários ("10:30") e trechos sem letras como obra.
  if (!esquerda || !direita) return null;
  if (!/[a-zà-ÿ]/i.test(esquerda) || !/[a-zà-ÿ]/i.test(direita)) return null;
  return { esquerda, direita };
}

/** Regex tolerante a acentos para localizar o nome da obra no texto original. */
function regexNomeObra(nome) {
  const tokens = normalizar(nome || '').split(' ').filter(Boolean);
  if (!tokens.length) return null;
  const corpo = tokens.map(token => token.split('').map(ch => {
    const base = VARIANTES[ch] || escaparRegex(ch);
    return base + '[\\u0300-\\u036f]*';
  }).join('')).join('[\\s\\-/\'’.,]+');
  return new RegExp(`(?<![a-z0-9])${corpo}(?![a-z0-9])`, 'i');
}

function regexCodigoObra(codigo) {
  const cod = String(codigo == null ? '' : codigo).trim();
  if (!cod) return null;
  return new RegExp(`(?:^|[^A-Za-z0-9])(${escaparRegex(cod)})(?![A-Za-z0-9])`, 'i');
}

function limparDescricao(texto) {
  return String(texto == null ? '' : texto)
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:;,.!?]+/, '')
    .replace(/[\s\-–—:;,.!?]+$/, '')
    .trim();
}

function levenshtein(a, b) {
  const matrix = [];
  for (let i = 0; i <= b.length; i++) matrix[i] = [i];
  for (let j = 0; j <= a.length; j++) matrix[0][j] = j;
  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) matrix[i][j] = matrix[i - 1][j - 1];
      else matrix[i][j] = Math.min(
        matrix[i - 1][j - 1] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j] + 1
      );
    }
  }
  return matrix[b.length][a.length];
}

function similaridade(a, b) {
  const na = normalizar(String(a == null ? '' : a));
  const nb = normalizar(String(b == null ? '' : b));
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  // Só aceita "contém" quando as duas strings são razoavelmente longas:
  // sem isso, "um" casaria com qualquer coisa.
  if (na.length >= 4 && nb.length >= 4 && (na.includes(nb) || nb.includes(na))) return 0.95;
  const dist = levenshtein(na, nb);
  return 1 - dist / Math.max(na.length, nb.length);
}

function melhorMatch(termo, lista, getFn, threshold = 0.4) {
  let melhor = null;
  let melhorScore = threshold - 0.001;
  for (const item of lista) {
    const score = similaridade(termo, getFn(item));
    if (score > melhorScore) {
      melhorScore = score;
      melhor = item;
    }
  }
  return melhor;
}

/** Procura uma obra por nome/código quando o usuário (ou o GPT) já a nomeou. */
function encontrarObraPorNome(nome, obras) {
  const bruto = String(nome == null ? '' : nome).trim();
  if (!bruto) return null;

  const lista = listaDeObras(obras);
  const tentativas = [bruto];
  // Aceita "na obra X", "da obra X", "para X", "obra X" etc. O nome cru é
  // tentado antes para não quebrar obras que começam com essas palavras.
  const semPrefixo = bruto
    .replace(/^(?:(?:para|pra|na|no|da|do|de|em)\s+)?(?:obras?\s+)?/i, '')
    .trim();
  if (semPrefixo && semPrefixo !== bruto) tentativas.push(semPrefixo);

  for (const tentativa of tentativas) {
    const alvo = normalizar(tentativa);
    if (!alvo) continue;
    const exata = lista.find(o =>
      normalizar(String(o.nome || '')) === alvo ||
      normalizar(String(o.cod ?? '')) === alvo ||
      (o._id != null && normalizar(String(o._id)) === alvo)
    );
    if (exata) return exata;
  }

  for (const tentativa of tentativas) {
    const alvo = normalizar(tentativa);
    if (!alvo || alvo.length < 3) continue;
    const candidatos = lista
      .filter(o => normalizar(String(o.nome || '')).includes(alvo))
      .sort((a, b) => normalizar(String(b.nome || '')).length - normalizar(String(a.nome || '')).length);
    if (candidatos.length) return candidatos[0];
  }

  for (const tentativa of tentativas) {
    const encontrada = melhorMatch(tentativa, lista, o => o.nome || '', 0.45);
    if (encontrada) return encontrada;
  }
  return null;
}

function temContextoObra(texto, inicio) {
  if (inicio <= 0) return true;
  const antes = texto.slice(Math.max(0, inicio - 30), inicio);
  return /(?:^|[\s\-–—:(])(?:obra|obras|na|no|da|do|de|em)\s*$/i.test(antes);
}

/**
 * Encontra nomes/códigos de obras citados no texto. Devolve os achados
 * ordenados pelo mais específico (nome mais longo vence "Muro Timbumba"
 * sobre "Timbumba").
 */
function encontrarObrasNoTexto(texto, obras) {
  const bruto = String(texto == null ? '' : texto);
  const achados = [];

  for (const obra of listaDeObras(obras)) {
    const nome = String(obra.nome || '').trim();
    const codigo = String(obra.cod ?? obra._id ?? '').trim();

    if (nome) {
      const nomeNorm = normalizar(nome);
      const regex = regexNomeObra(nome);
      const match = regex ? bruto.match(regex) : null;
      if (match && match[0]) {
        const generico = GENERICOS.has(nomeNorm) || nomeNorm.length < 4;
        if (!generico || temContextoObra(bruto, match.index)) {
          achados.push({
            obra,
            inicio: match.index,
            fim: match.index + match[0].length,
            trecho: match[0],
            peso: nomeNorm.length
          });
        }
      }
    }

    if (codigo) {
      const regex = regexCodigoObra(codigo);
      const match = regex ? regex.exec(bruto) : null;
      if (match) {
        const inicio = match.index + match[0].indexOf(match[1]);
        // Código só com números pode casar com "quarto 1"; exige contexto
        // ("obra 123", "na 123") para não confundir ambiente com obra.
        const soNumeros = /^\d+$/.test(codigo);
        if (!soNumeros || temContextoObra(bruto, inicio)) {
          achados.push({
            obra,
            inicio,
            fim: inicio + match[1].length,
            trecho: match[1],
            peso: normalizar(codigo).length
          });
        }
      }
    }
  }

  achados.sort((a, b) => b.peso - a.peso || (b.fim - b.inicio) - (a.fim - a.inicio));

  const unicos = [];
  for (const achado of achados) {
    if (unicos.some(u => mesmaObra(u.obra, achado.obra))) continue;
    unicos.push(achado);
  }

  // Um nome contido em outro (ex.: "Timbumba" dentro de "Muro Timbumba")
  // não é ambiguidade: fica só o mais específico.
  const finais = [];
  for (const achado of unicos) {
    const contido = finais.some(f => f.inicio <= achado.inicio && f.fim >= achado.fim);
    if (!contido) finais.push(achado);
  }
  return finais;
}

function removerObraDoTexto(texto, obra) {
  const bruto = String(texto == null ? '' : texto);
  let match = null;

  if (obra?.nome) {
    const regex = regexNomeObra(obra.nome);
    match = regex ? regex.exec(bruto) : null;
  }
  if (!match) {
    const codigo = String(obra?.cod ?? obra?._id ?? '').trim();
    if (codigo) {
      const regex = regexCodigoObra(codigo);
      const achado = regex ? regex.exec(bruto) : null;
      if (achado) {
        const inicio = achado.index + achado[0].indexOf(achado[1]);
        match = { index: inicio, 0: achado[1] };
      }
    }
  }

  if (!match) return limparDescricao(bruto);

  const inicio = match.index;
  const fim = inicio + match[0].length;
  const antes = bruto
    .slice(0, inicio)
    .replace(/(?:\b(?:na|no|da|do|de|obra|obras)\s+)+$/i, '');
  const depois = bruto.slice(fim).replace(/^\s*(?:[-–—:;]\s*)?/, '');
  return limparDescricao(antes + ' ' + depois);
}

function montarOpcoesObras(lista) {
  return listaDeObras(lista)
    .map(o => `• ${String(o.nome || o.cod || 'Obra')}${o.cod ? ` (${o.cod})` : ''}`)
    .join('\n');
}

/**
 * Resolve o pedido de tarefa: descobre a obra (por separador, menção no texto,
 * nome explícito ou obra única ativa) e a descrição limpa.
 */
function resolverPedidoTarefa({ texto, obraExplicita, obras } = {}) {
  const bruto = String(texto == null ? '' : texto).trim();
  const ativas = obrasAtivas(obras);

  if (!ativas.length) {
    return { ok: false, motivo: 'sem_obra_ativa', opcoes: [] };
  }

  let obra = null;
  let descricao = bruto;

  if (obraExplicita) {
    obra = encontrarObraPorNome(obraExplicita, ativas);
    if (!obra) {
      return {
        ok: false,
        motivo: 'obra_nao_encontrada',
        alvo: String(obraExplicita),
        opcoes: ativas
      };
    }
    descricao = removerObraDoTexto(bruto, obra);
  } else {
    const partes = separarObraEDescricao(bruto);
    if (partes) {
      const candidata = encontrarObraPorNome(partes.esquerda, ativas);
      if (candidata) {
        obra = candidata;
        descricao = limparDescricao(partes.direita);
      }
    }

    if (!obra) {
      const achados = encontrarObrasNoTexto(bruto, ativas);
      if (achados.length === 1) {
        obra = achados[0].obra;
        descricao = removerObraDoTexto(bruto, obra);
      } else if (achados.length > 1) {
        return {
          ok: false,
          motivo: 'obra_ambigua',
          opcoes: achados.map(a => a.obra)
        };
      }
    }

    if (!obra) {
      if (ativas.length === 1) {
        obra = ativas[0];
        descricao = limparDescricao(bruto);
      } else {
        return { ok: false, motivo: 'obra_nao_informada', opcoes: ativas };
      }
    }
  }

  descricao = limparDescricao(descricao);
  if (!descricao) {
    return { ok: false, motivo: 'sem_descricao', obra, opcoes: ativas };
  }

  const etapas = detectarEtapas(descricao);
  const etapa = etapas[0] || null;
  const prioridade = detectarPrioridade(descricao) || etapa?.prioridade || 'Média';

  return { ok: true, obra, descricao, etapa, prioridade };
}

function montarPreviewTarefa(pedido = {}) {
  const { obra, descricao, etapa, prioridade } = pedido;
  const nomeObra = typeof obra === 'string'
    ? obra
    : String(obra?.nome || obra?.cod || 'Obra');

  const linhas = [
    '🎯 *Confirmar tarefa?*',
    '',
    `📋 *O que:* ${descricao || '—'}`,
    `🏗️ *Obra:* ${nomeObra}`
  ];

  if (etapa) {
    const frente = etapa.frente || '—';
    const prio = prioridade || etapa.prioridade || 'Média';
    linhas.push(`📂 *Etapa:* ${etapa.etapa || '—'} | 🔨 ${frente} | ${prio}`);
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

function montarMensagemSolicitacao(pedido = {}) {
  const opcoes = montarOpcoesObras(pedido.opcoes || []);
  const exemplo = 'Exemplo: _Timbumba - fazer reboco no quarto 2_';

  if (pedido.motivo === 'sem_obra_ativa') {
    return '⚠️ Nenhuma obra ativa/em andamento encontrada. Ative ou cadastre uma obra antes de lançar tarefas.';
  }
  if (pedido.motivo === 'obra_nao_encontrada') {
    return `❓ Não encontrei a obra "${pedido.alvo || 'informada'}".\n\nObras ativas:\n${opcoes}\n\nDiga o nome da obra e o que precisa ser feito.\n${exemplo}`;
  }
  if (pedido.motivo === 'obra_ambigua') {
    return `❓ Mais de uma obra combina com o pedido:\n${opcoes}\n\nDiga qual delas e o que precisa ser feito.\n${exemplo}`;
  }
  if (pedido.motivo === 'sem_descricao') {
    return `❓ Faltou dizer o que precisa ser feito na obra.\n\n${exemplo}`;
  }
  return `❓ Qual obra?\n${opcoes}\n\nDiga o nome da obra e o que precisa ser feito.\n${exemplo}`;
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
    descricao: pedido?.descricao || '',
    etapa: pedido?.etapa?.etapa || '',
    etapaCodigo: pedido?.etapa?.codigo || '',
    frente: pedido?.etapa?.frente || '',
    prioridade: pedido?.prioridade || pedido?.etapa?.prioridade || 'Média',
    criadoEm: Date.now(),
    criadoPor: String(user?.nome || user?.email || 'WhatsApp'),
    telefone: chaveRemetente(from),
    textoOriginal: String(textoOriginal || '')
  };
}

function atualizarDraftComDescricao(draft, novaDescricao) {
  const descricao = limparDescricao(novaDescricao);
  if (!descricao) return null;

  const etapas = detectarEtapas(descricao);
  const etapa = etapas[0] || null;
  return {
    ...draft,
    descricao,
    etapa: etapa?.etapa || '',
    etapaCodigo: etapa?.codigo || '',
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
          codigo: draft.etapaCodigo,
          frente: draft.frente,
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
    desc: draft?.descricao || '',
    etapa: draft?.etapa || '',
    etapaCodigo: draft?.etapaCodigo || '',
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
    ? `\n📂 ${tarefa.etapa} | 🔨 ${tarefa.frente || '—'} | ${tarefa.prior || 'Média'}`
    : '';
  return (
    `✅ *Tarefa salva!* (${tarefa?.cod || 'TF'})\n\n` +
    `📋 *O que:* ${tarefa?.desc || '—'}\n` +
    `🏗️ *Obra:* ${nomeObra}${etapa}\n\n` +
    'Já está no painel.'
  );
}

module.exports = {
  TTL_DRAFT_MS,
  extrairComandoTarefa,
  separarObraEDescricao,
  encontrarObraPorNome,
  encontrarObrasNoTexto,
  resolverPedidoTarefa,
  montarPreviewTarefa,
  montarMensagemSolicitacao,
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
  // expostos para testes/uso eventual
  obrasAtivas,
  chaveObra,
  regexNomeObra
};
