/**
 * functions/whatsapp/financeiro.js
 *
 * Entradas financeiras pelo WhatsApp: detecção local do comando, extração
 * de valor pt-BR/tipo/destino/data, prévia de confirmação e montagem do
 * lançamento no formato que o painel grava (`saveFinanceiro`).
 *
 * Tudo puro (sem Firebase) para poder ser testado sem credenciais; quem
 * lê/grava é o `index.js` (rascunho) e o `fluxo-financeiro.js`
 * (gravação/solicitação após o CONFIRMAR), no mesmo padrão do cadastro de
 * trabalhador.
 *
 * Tipos: só os que o app já usa (modal-financeiro): Diarista, CLT,
 * Empreiteiro, Material, Adiantamento, Desconto, Ajuste, Equipamento,
 * Geral. O vocabulário do comando mapeia para eles:
 *   adiantamento -> Adiantamento
 *   pagamento    -> Empreiteiro / Diarista / Geral (pelo destino)
 *   despesa/gasto-> Material (se citar material) ou Geral
 *   entrada/recebimento -> Geral, descrição "Entrada — ..." (o financeiro
 *     do app é um livro de custos e não tem tipo de receita; a prévia
 *     avisa isso para o usuário conferir antes de confirmar)
 */

const { removerObraDaDescricao } = require('./obra-texto');

const { chaveRemetente } = require('./tarefas');

function norm(str) {
  if (!str) return '';
  return String(str).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function capitalizarNome(nome) {
  return String(nome || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(p => {
      const baixa = p.toLowerCase();
      if (['de', 'da', 'do', 'das', 'dos', 'e'].includes(baixa)) return baixa;
      return baixa.charAt(0).toUpperCase() + baixa.slice(1);
    })
    .join(' ');
}

function formatarValor(valor) {
  return (Number(valor) || 0).toLocaleString('pt-BR', {
    style: 'currency', currency: 'BRL'
  });
}

function formatarDataBR(iso) {
  const partes = String(iso || '').split('-');
  if (partes.length !== 3) return iso || '';
  return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

// ==================== VALOR ====================

/** "1.234,56" -> 1234.56; "1.234" -> 1234; "600,50" -> 600.5; "600.50" -> 600.5 */
function parseNumeroBR(bruto) {
  let s = String(bruto || '').replace(/\s/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = parseFloat(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

const NUMERO = '\\d{1,3}(?:\\.\\d{3})+(?:,\\d{1,2})?|\\d+(?:,\\d{1,2})?|\\d+\\.\\d{1,2}';

/**
 * Acha o valor do comando. Aceita `600R$`, `R$ 600`, `600 reais`,
 * `1.234,56`, `600,50` e número solto ("paguei 600 ao Edmilson"), sem
 * confundir número de obra/casa/dia nem data com valor.
 * Devolve { valor, inicio, fim } ou null.
 */
function extrairValor(texto) {
  const txt = String(texto || '');
  const comMarcador = [
    new RegExp(`R\\$\\s*(${NUMERO})`, 'i'),
    new RegExp(`(${NUMERO})\\s*R\\$`, 'i'),
    new RegExp(`(${NUMERO})\\s*(?:reais|real)\\b`, 'i')
  ];
  for (const re of comMarcador) {
    const m = txt.match(re);
    if (m) {
      const valor = parseNumeroBR(m[1]);
      if (valor > 0) return { valor, inicio: m.index, fim: m.index + m[0].length };
    }
  }
  const solto = new RegExp(`(?<![\\d.,/])(${NUMERO})(?![\\d.,/])`, 'g');
  let m;
  while ((m = solto.exec(txt)) !== null) {
    const antes = txt.slice(Math.max(0, m.index - 14), m.index);
    // "obra 5", "casa 10", "dia 20", "nº 3" não são valor.
    if (/\b(obra|casa|dia|n[ºo°]|numero)\s*$/i.test(antes)) continue;
    const valor = parseNumeroBR(m[1]);
    if (valor > 0) return { valor, inicio: m.index, fim: m.index + m[0].length };
  }
  return null;
}

// ==================== DATA ====================

function isoDeData(d) {
  const ano = d.getFullYear();
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

/**
 * Data citada no comando: hoje/ontem/anteontem, "dia N" (mês corrente; se
 * N ainda não chegou neste mês, mês anterior — é como se fala de um
 * lançamento já feito) e dd/mm[/aaaa]. Devolve { data, inicio, fim }|null.
 */
function extrairData(texto, hojeIso) {
  const txt = String(texto || '');
  const hoje = hojeIso ? new Date(`${hojeIso}T12:00:00`) : new Date();

  let m = txt.match(/\banteontem\b/i);
  if (m) {
    const d = new Date(hoje); d.setDate(d.getDate() - 2);
    return { data: isoDeData(d), inicio: m.index, fim: m.index + m[0].length };
  }
  m = txt.match(/\bontem\b/i);
  if (m) {
    const d = new Date(hoje); d.setDate(d.getDate() - 1);
    return { data: isoDeData(d), inicio: m.index, fim: m.index + m[0].length };
  }
  m = txt.match(/\bhoje\b/i);
  if (m) return { data: isoDeData(hoje), inicio: m.index, fim: m.index + m[0].length };

  m = txt.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (m) {
    const dia = parseInt(m[1], 10);
    const mes = parseInt(m[2], 10);
    let ano = m[3] ? parseInt(m[3], 10) : hoje.getFullYear();
    if (ano < 100) ano += 2000;
    if (dia >= 1 && dia <= 31 && mes >= 1 && mes <= 12) {
      const d = new Date(ano, mes - 1, dia, 12);
      if (d.getDate() === dia && d.getMonth() === mes - 1) {
        return { data: isoDeData(d), inicio: m.index, fim: m.index + m[0].length };
      }
    }
  }

  m = txt.match(/\bdia\s+(\d{1,2})\b/i);
  if (m) {
    const dia = parseInt(m[1], 10);
    if (dia >= 1 && dia <= 31) {
      let d = new Date(hoje.getFullYear(), hoje.getMonth(), dia, 12);
      if (d.getDate() !== dia) {
        // Dia que não existe no mês (ex.: 31 em fevereiro): último dia.
        d = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0, 12);
      }
      if (d > hoje) {
        d = new Date(hoje.getFullYear(), hoje.getMonth() - 1, dia, 12);
        if (d.getDate() !== dia) d = new Date(hoje.getFullYear(), hoje.getMonth(), 0, 12);
      }
      return { data: isoDeData(d), inicio: m.index, fim: m.index + m[0].length };
    }
  }
  return null;
}

// ==================== DETECÇÃO DO COMANDO ====================

const GRUPOS = [
  ['adiantamento', /\badiantamento\b|\badiantar\b|\badianta\b|\badiantou\b|\badiantado\b/],
  ['entrada', /\brecebimento\b|\brecebi\b|\brecebeu\b|\breceber\b|\bentrada\b/],
  ['pagamento', /\bpagamento\b|\bpagar\b|\bpaguei\b|\bpagou\b/],
  ['despesa', /\bdespesa\b|\bgasto\b|\bgastei\b|\bgastou\b|\bcomprei\b|\bcomprou\b|\bcompra\b/],
  ['geral', /\bfinanceiro\b|\blancamento\b/]
];

const MATERIAIS = /\b(material|areia|cimento|tijolo|bloco|ferro|aco|madeira|tinta|telha|brita|pedra|argamassa|canos?|tubos?|fios?|cabos?|pregos?|parafusos?)\b/;

function detectarGrupo(normTxt) {
  for (const [grupo, re] of GRUPOS) {
    if (re.test(normTxt)) return grupo;
  }
  return null;
}

function removerTrecho(txt, trecho) {
  if (!trecho) return txt;
  return `${txt.slice(0, trecho.inicio)} ${txt.slice(trecho.fim)}`.replace(/\s+/g, ' ').trim();
}

const PARADA_OBRA = new Set([
  'adiantamento', 'pagamento', 'despesa', 'gasto', 'entrada', 'recebimento',
  'ontem', 'hoje', 'anteontem', 'dia', 'de', 'valor', 'reais', 'etapa',
  'pix', 'dinheiro', 'boleto', 'cheque', 'pendente'
]);

/** "obra Timbumba" / "na obra Casa 5" -> nome da obra como falado. */
function extrairObra(texto) {
  const txt = String(texto || '');
  const m = txt.match(/\bobra\s*:?\s+/i);
  if (!m) return null;
  const resto = txt.slice(m.index + m[0].length);
  const palavras = resto.split(/\s+/).filter(Boolean);
  const nome = [];
  for (const palavra of palavras) {
    const limpa = palavra.replace(/[,;.]+$/, '');
    if (!limpa) break;
    if (/^\d/.test(limpa)) {
      // Número faz parte do nome ("Casa 5") só depois de uma palavra.
      if (nome.length === 0) break;
      nome.push(limpa);
      continue;
    }
    if (PARADA_OBRA.has(norm(limpa)) && nome.length > 0) break;
    if (PARADA_OBRA.has(norm(limpa))) break;
    nome.push(limpa);
    if (nome.length >= 4) break;
  }
  if (!nome.length) return null;
  const nomeObra = nome.join(' ');
  const fimNome = txt.indexOf(nomeObra, m.index);
  return {
    obra_nome: nomeObra,
    inicio: m.index,
    fim: fimNome >= 0 ? fimNome + nomeObra.length : m.index + m[0].length
  };
}

function extrairEtapa(texto) {
  const txt = String(texto || '');
  const m = txt.match(/\betapa\s*:?\s+/i);
  if (!m) return null;
  const resto = txt.slice(m.index + m[0].length);
  const palavras = resto.split(/\s+/).filter(Boolean);
  const nome = [];
  for (const palavra of palavras) {
    const limpa = palavra.replace(/[,;.]+$/, '');
    if (!limpa || /^\d/.test(limpa)) break;
    if (['obra', 'ontem', 'hoje', 'dia', 'de', 'pix', 'dinheiro'].includes(norm(limpa))) break;
    nome.push(limpa);
    if (nome.length >= 3) break;
  }
  if (!nome.length) return null;
  const etapa = capitalizarNome(nome.join(' '));
  const fimNome = txt.indexOf(nome.join(' '), m.index);
  return {
    etapa,
    inicio: m.index,
    fim: fimNome >= 0 ? fimNome + nome.join(' ').length : m.index + m[0].length
  };
}

function extrairPgto(normTxt) {
  if (/\bpix\b/.test(normTxt)) return 'PIX';
  if (/\bdinheiro\b|\bespecie\b/.test(normTxt)) return 'Dinheiro';
  if (/\bboleto\b/.test(normTxt)) return 'Boleto';
  if (/\btransferencia\b|\bted\b/.test(normTxt)) return 'Transferência';
  if (/\bcheque\b/.test(normTxt)) return 'Cheque';
  return 'PIX'; // mesmo padrão do modal do painel
}

const RUIDO = /\b(adicionar|adiciona|adicionou|lancar|lan[cç]a|registrar|registra|incluir|inclui|criar|cria|novo|nova|um|uma|o|a|os|as|de|do|da|dos|das|adiantamento|adiantar|adianta|adiantou|pagamento|pagar|paguei|pagou|despesa|gasto|gastei|gastou|compra|comprei|comprou|entrada|recebimento|recebi|recebeu|receber|financeiro|lan[cç]amento|pendente|pix|dinheiro|boleto|cheque|transferencia|transferência)\b/gi;

function limparNome(bruto) {
  const nome = String(bruto || '')
    .replace(/[,;.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:ao|a|para|pro|pra|do|da|de|o|um|uma)\s+/i, '')
    .replace(/\s+(?:de|do|da|ao|a|para|pro|pra|na|no|nas|nos|em)$/i, '')
    .trim();
  const palavras = nome.split(/\s+/).filter(Boolean).slice(0, 4);
  return capitalizarNome(palavras.join(' '));
}

/**
 * Reconhece o comando financeiro sem GPT:
 *   "adicionar adiantamento ao Edimilson de 600R$ obra Timbumba"
 *   "paguei 600 ao Edmilson na obra Timbumba"
 *   "gasto de 200 com areia obra Casa 5 ontem"
 *   "entrada de 5.000 do cliente obra Timbumba"
 * Devolve null quando não é comando financeiro. `valor` pode vir null
 * (palavra financeira sem valor): quem chama pede o valor, nunca chuta.
 */
function extrairComandoFinanceiro(texto, { hoje } = {}) {
  const txt = String(texto == null ? '' : texto).trim();
  if (!txt) return null;
  const normTxt = norm(txt);
  const grupo = detectarGrupo(normTxt);
  if (!grupo) return null;

  const valorTrecho = extrairValor(txt);
  // "entrada do Edmilson" é presença, não dinheiro: entrada/receber sem
  // valor não vira financeiro (o fluxo de ponto/GPT continua dono disso).
  if (grupo === 'entrada' && !valorTrecho) return null;

  let resto = txt;
  const dataTrecho = extrairData(resto, hoje);
  if (dataTrecho) resto = removerTrecho(resto, dataTrecho);
  const obraTrecho = extrairObra(resto);
  if (obraTrecho) resto = removerTrecho(resto, obraTrecho);
  const etapaTrecho = extrairEtapa(resto);
  if (etapaTrecho) resto = removerTrecho(resto, etapaTrecho);
  const valorResto = extrairValor(resto);
  if (valorResto) resto = removerTrecho(resto, valorResto);

  const status = /\bpendente\b|\ba pagar\b|\bvence\b|\bvencimento\b/.test(normTxt)
    ? 'Pendente'
    : 'Pago';
  const pgto = extrairPgto(normTxt);

  // Destino/descrição a partir do que sobrou, sem o ruído do comando.
  let nomeDestino = '';
  let descricao = '';
  const limpo = resto.replace(/\s+/g, ' ').trim();
  const mCom = limpo.match(/\bcom\s+(.+)$/i);
  const mPara = limpo.match(/\b(?:ao|para|pro|pra)\s+(.+)$/i);
  const mDo = limpo.match(/\b(?:do|da)\s+(.+)$/i);

  if (grupo === 'despesa' && mCom) {
    descricao = capitalizarNome(mCom[1].replace(RUIDO, ' ').replace(/\s+/g, ' ').trim());
  } else if (mPara) {
    nomeDestino = limparNome(mPara[1].replace(RUIDO, ' '));
  } else if (mDo && (grupo === 'entrada' || grupo === 'pagamento' || grupo === 'adiantamento')) {
    nomeDestino = limparNome(mDo[1].replace(RUIDO, ' '));
  } else {
    const sobra = limpo.replace(RUIDO, ' ').replace(/\s+/g, ' ').trim();
    if (sobra) {
      if (grupo === 'despesa' || grupo === 'geral') descricao = capitalizarNome(sobra);
      else nomeDestino = limparNome(sobra);
    }
  }

  if (!descricao) {
    if (grupo === 'adiantamento') descricao = nomeDestino ? `Adiantamento — ${nomeDestino}` : 'Adiantamento';
    else if (grupo === 'pagamento') descricao = nomeDestino ? `Pagamento — ${nomeDestino}` : 'Pagamento';
    else if (grupo === 'entrada') descricao = nomeDestino ? `Entrada — ${nomeDestino}` : 'Entrada';
    else if (grupo === 'despesa') descricao = 'Despesa';
    else descricao = nomeDestino ? `Lançamento — ${nomeDestino}` : 'Lançamento';
  }

  return {
    tipoBase: grupo,
    valor: valorTrecho ? valorTrecho.valor : null,
    nomeDestino,
    descricao,
    obra_nome: obraTrecho ? obraTrecho.obra_nome : null,
    data: dataTrecho ? dataTrecho.data : null,
    status,
    pgto,
    etapa: etapaTrecho ? etapaTrecho.etapa : '',
    material: MATERIAIS.test(normTxt)
  };
}

/** Normaliza o objeto financeiro vindo do GPT para o mesmo formato local. */
function normalizarComandoFinanceiro(bruto = {}, { hoje } = {}) {
  if (bruto && bruto.tipoBase) return bruto;
  const tipoTexto = norm(bruto.tipo || bruto.tipoBase || '');
  let grupo = 'geral';
  if (tipoTexto.includes('adiantamento')) grupo = 'adiantamento';
  else if (tipoTexto.includes('entrada') || tipoTexto.includes('recebimento')) grupo = 'entrada';
  else if (tipoTexto.includes('pagamento') || tipoTexto.includes('empreiteiro')
    || tipoTexto.includes('mao de obra')) grupo = 'pagamento';
  else if (tipoTexto.includes('despesa') || tipoTexto.includes('gasto')
    || tipoTexto.includes('material')) grupo = 'despesa';

  const valorNum = Number(bruto.valor);
  const nomeDestino = limparNome(bruto.nome_destino || bruto.nomeDestino || bruto.forn || '');
  const descricao = String(bruto.descricao || bruto.desc || '').trim()
    || (nomeDestino ? `${capitalizarNome(grupo)} — ${nomeDestino}` : capitalizarNome(grupo));
  const dataBruta = String(bruto.data || '').trim();
  return {
    tipoBase: grupo,
    valor: Number.isFinite(valorNum) && valorNum > 0 ? Math.round(valorNum * 100) / 100 : null,
    nomeDestino,
    descricao,
    obra_nome: bruto.obra_nome || bruto.obra || null,
    data: /^\d{4}-\d{2}-\d{2}$/.test(dataBruta) ? dataBruta : null,
    status: norm(bruto.status) === 'pendente' ? 'Pendente' : 'Pago',
    pgto: ['PIX', 'Dinheiro', 'Boleto', 'Transferência', 'Cheque'].includes(bruto.pgto)
      ? bruto.pgto : 'PIX',
    etapa: String(bruto.etapa || '').trim(),
    material: tipoTexto.includes('material')
  };
}

// ==================== DESTINO ====================

function levenshtein(a, b) {
  const matrix = [];
  for (let i = 0; i <= b.length; i++) matrix[i] = [i];
  for (let j = 0; j <= a.length; j++) matrix[0][j] = j;
  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) matrix[i][j] = matrix[i - 1][j - 1];
      else matrix[i][j] = Math.min(matrix[i - 1][j - 1] + 1, matrix[i][j - 1] + 1, matrix[i - 1][j] + 1);
    }
  }
  return matrix[b.length][a.length];
}

function similaridade(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}

/**
 * Pontua o casamento nome falado x nome cadastrado. Grafia aproximada
 * casa ("edimilson" x "Edmilson Sousa"); abaixo de 60 não é candidato.
 */
function pontuarNome(nomeFalado, nomeCadastrado) {
  const falado = norm(nomeFalado);
  const cadastrado = norm(nomeCadastrado);
  if (!falado || !cadastrado) return 0;
  if (falado === cadastrado) return 100;
  const tokensFalado = falado.split(/\s+/);
  const tokensCadastrado = cadastrado.split(/\s+/);
  const tokenCasa = (t) => tokensCadastrado.some(c => c === t || similaridade(t, c) >= 0.8);
  if (tokensFalado.every(tokenCasa)) {
    return 85 - Math.max(0, tokensCadastrado.length - tokensFalado.length) * 2;
  }
  if (tokensCadastrado.every(c => tokensFalado.some(t => t === c || similaridade(t, c) >= 0.8))) {
    return 78;
  }
  const primeiro = similaridade(tokensFalado[0], tokensCadastrado[0]);
  if (primeiro >= 0.75) return 60 + primeiro * 10;
  const total = similaridade(falado, cadastrado);
  if (total >= 0.8) return 50 + total * 10;
  return 0;
}

const LIMIAR_CANDIDATO = 60;

/**
 * Resolve o destino coletando candidatos dos DOIS lados: trabalhadores
 * cadastrados e empreiteiros do orçamento da obra. Casou nos dois lados
 * (mesma pessoa nos dois papéis ou homônimos) ou empatou dentro de um
 * lado -> ambíguo, pergunta com lista numerada. Só empreiteiro ->
 * destino empreiteiro direto. Ninguém -> avulso.
 */
function resolverDestino(nomeDestino, trabalhadores = [], empreiteiros = []) {
  const nome = String(nomeDestino || '').trim();
  if (!nome) return { status: 'avulso', destino: { kind: 'avulso', nome: '' } };

  const candidatosTrab = (trabalhadores || [])
    .filter(t => t && t.nome && norm(t.status) !== 'inativo')
    .map(t => ({
      kind: 'trabalhador',
      cod: String(t.cod || ''),
      nome: String(t.nome).trim(),
      score: pontuarNome(nome, t.nome)
    }))
    .filter(c => c.score >= LIMIAR_CANDIDATO)
    .sort((a, b) => b.score - a.score);

  const nomesEmp = [...new Set((empreiteiros || [])
    .map(n => String(n || '').trim()).filter(Boolean))];
  const candidatosEmp = nomesEmp
    .map(n => ({
      kind: 'empreiteiro',
      cod: '',
      nome: n,
      score: pontuarNome(nome, n)
    }))
    .filter(c => c.score >= LIMIAR_CANDIDATO)
    .sort((a, b) => b.score - a.score);

  const melhores = (lista) => {
    if (!lista.length) return [];
    return lista.filter(c => lista[0].score - c.score < 5);
  };
  const trab = melhores(candidatosTrab);
  const emp = melhores(candidatosEmp);

  if (trab.length && emp.length) {
    return { status: 'ambiguo', candidatos: [...trab, ...emp] };
  }
  if (trab.length > 1) return { status: 'ambiguo', candidatos: trab };
  if (emp.length > 1) return { status: 'ambiguo', candidatos: emp };
  if (trab.length === 1) return { status: 'resolvido', destino: trab[0] };
  if (emp.length === 1) return { status: 'resolvido', destino: emp[0] };
  return { status: 'avulso', destino: { kind: 'avulso', nome } };
}

function rotuloDestino(destino = {}) {
  if (destino.kind === 'trabalhador') {
    return `${destino.nome} (trabalhador${destino.cod ? ` ${destino.cod}` : ''})`;
  }
  if (destino.kind === 'empreiteiro') return `${destino.nome} (empreiteiro do orçamento)`;
  return destino.nome
    ? `${destino.nome} (avulso, sem vínculo)`
    : 'Avulso (sem vínculo)';
}

/** Tipo do app a partir do vocabulário + destino resolvido. */
function tipoLancamento(comando = {}, destino = {}) {
  switch (comando.tipoBase) {
    case 'adiantamento': return 'Adiantamento';
    case 'pagamento':
      if (destino.kind === 'empreiteiro') return 'Empreiteiro';
      if (destino.kind === 'trabalhador') return 'Diarista';
      return 'Geral';
    case 'despesa': return comando.material ? 'Material' : 'Geral';
    case 'entrada': return 'Geral';
    default: return 'Geral';
  }
}

// ==================== RASCUNHO / PRÉVIA / LANÇAMENTO ====================

function montarDraftFinanceiro({ comando, destino, obra, user, from, textoOriginal, hoje, modo } = {}) {
  const destinoFinal = destino || { kind: 'avulso', nome: comando?.nomeDestino || '' };
  return {
    tipo: 'financeiro',
    tipoBase: comando?.tipoBase || 'geral',
    tipoLancamento: tipoLancamento(comando, destinoFinal),
    valor: Number(comando?.valor) || 0,
    nomeDestino: comando?.nomeDestino || '',
    destinoKind: destinoFinal.kind || 'avulso',
    trabCod: destinoFinal.kind === 'trabalhador' ? String(destinoFinal.cod || '') : '',
    destino: destinoFinal.kind === 'trabalhador' && destinoFinal.cod
      ? `trab:${destinoFinal.cod}`
      : (destinoFinal.kind === 'empreiteiro' ? `emp:${destinoFinal.nome}` : ''),
    forn: destinoFinal.nome || comando?.nomeDestino || '',
    // Descrição vinda do GPT pode repetir a obra já identificada no fim
    // (o comando local já remove o trecho antes de montar a descrição).
    descricao: removerObraDaDescricao(comando?.descricao || '', obra?.nome) || 'Lançamento',
    obra: obra ? String(obra.cod || obra._id || '') : '',
    obraNome: obra ? String(obra.nome || '').trim() : '',
    etapa: comando?.etapa || '',
    data: comando?.data || hoje || '',
    status: comando?.status === 'Pendente' ? 'Pendente' : 'Pago',
    pgto: comando?.pgto || 'PIX',
    material: !!comando?.material,
    modo: modo || '',
    criadoEm: Date.now(),
    criadoPor: String(user?.nome || user?.email || 'WhatsApp'),
    uid: String(user?.uid || ''),
    telefone: chaveRemetente(from),
    textoOriginal: String(textoOriginal || '')
  };
}

function destinoDoDraft(draft = {}) {
  return {
    kind: draft.destinoKind || 'avulso',
    cod: draft.trabCod || '',
    nome: draft.forn || draft.nomeDestino || ''
  };
}

function montarPreviewFinanceiro(draft = {}) {
  const aprovacao = draft.modo === 'aprovacao';
  const linhas = [
    aprovacao ? '💸 *Enviar lançamento para aprovação?*' : '💸 *Confirmar lançamento?*',
    '',
    `📌 *Tipo:* ${draft.tipoLancamento || 'Geral'}`,
    `👤 *Destino:* ${rotuloDestino(destinoDoDraft(draft))}`,
    `💵 *Valor:* ${formatarValor(draft.valor)}`,
    `🏗️ *Obra:* ${draft.obraNome || draft.obra || '—'}`,
    `📅 *Data:* ${formatarDataBR(draft.data)}`,
    `🧾 *Status:* ${draft.status || 'Pago'} · ${draft.pgto || 'PIX'}`
  ];
  if (draft.etapa) linhas.push(`📂 *Etapa:* ${draft.etapa}`);
  if (draft.descricao) linhas.push(`📋 *Descrição:* ${draft.descricao}`);
  if (draft.tipoBase === 'entrada') {
    linhas.push('', '⚠️ O financeiro do app é de custos: a entrada entra como tipo Geral.');
  }
  linhas.push(
    '',
    aprovacao
      ? 'Nada foi lançado ainda: um administrador decide no painel e, aprovado, o lançamento nasce Pendente.'
      : 'Nada foi salvo ainda.',
    '',
    aprovacao ? '✅ Responda *CONFIRMAR* para enviar' : '✅ Responda *CONFIRMAR* para salvar',
    '✏️ *EDITAR <correção>* para ajustar (ex.: EDITAR ADIANTAMENTO ao Edmilson de 700)',
    '❌ *CANCELAR* para descartar'
  );
  return linhas.join('\n');
}

/**
 * Registro igual ao que o painel grava (`saveFinanceiro`), + origem.
 * Pago: real/valpago = valor (é o que alimenta saldo do trabalhador e o
 * "a compensar" do empreiteiro). Pendente: prev = valor, valpago 0.
 * `trab`/`destino`/`forn` carregam o vínculo do destino resolvido.
 */
function montarLancamentoFinanceiro(draft = {}) {
  const valor = Math.round((Number(draft.valor) || 0) * 100) / 100;
  const pago = draft.status !== 'Pendente';
  const lancamento = {
    data: draft.data || '',
    obra: draft.obra || '',
    etapa: draft.etapa || '',
    tipo: draft.tipoLancamento || 'Geral',
    desc: draft.descricao || 'Lançamento',
    forn: draft.forn || '',
    prev: pago ? 0 : valor,
    real: pago ? valor : 0,
    pgto: draft.pgto || 'PIX',
    status: pago ? 'Pago' : 'Pendente',
    valpago: pago ? valor : 0,
    nf: '',
    obs: 'Registrado pelo WhatsApp',
    origem: 'WhatsApp'
  };
  if (draft.trabCod) lancamento.trab = draft.trabCod;
  if (draft.destino) lancamento.destino = draft.destino;
  // Trabalhador escolhido explicitamente (não empreiteiro do orçamento):
  // o pagamento abate o saldo de diárias, sem entrar no pool que compensa
  // medição de empreiteiro.
  if (draft.destinoKind === 'trabalhador'
    && ['Adiantamento', 'Diarista'].includes(lancamento.tipo)) {
    lancamento.pagamentoDiarista = true;
  }
  return lancamento;
}

function montarMensagemLancamentoSalvo(draft = {}) {
  return (
    `✅ *Lançamento salvo!*\n\n` +
    `📌 ${draft.tipoLancamento || 'Geral'} — ${formatarValor(draft.valor)}\n` +
    `👤 ${rotuloDestino(destinoDoDraft(draft))}\n` +
    `🏗️ ${draft.obraNome || draft.obra || '—'} · ${formatarDataBR(draft.data)}\n\n` +
    'Já está no painel.'
  );
}

function montarMensagemSolicitacaoFinanceiro(draft = {}) {
  return (
    `📨 *Solicitação enviada para aprovação!*\n\n` +
    `📌 ${draft.tipoLancamento || 'Geral'} — ${formatarValor(draft.valor)}\n` +
    `👤 ${rotuloDestino(destinoDoDraft(draft))}\n` +
    `🏗️ ${draft.obraNome || draft.obra || '—'} · ${formatarDataBR(draft.data)}\n\n` +
    'Um administrador decide no painel; aprovado, o lançamento nasce Pendente.'
  );
}

module.exports = {
  norm,
  capitalizarNome,
  formatarValor,
  formatarDataBR,
  parseNumeroBR,
  extrairValor,
  extrairData,
  extrairComandoFinanceiro,
  normalizarComandoFinanceiro,
  pontuarNome,
  resolverDestino,
  rotuloDestino,
  tipoLancamento,
  montarDraftFinanceiro,
  destinoDoDraft,
  montarPreviewFinanceiro,
  montarLancamentoFinanceiro,
  montarMensagemLancamentoSalvo,
  montarMensagemSolicitacaoFinanceiro
};
