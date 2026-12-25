// Aplicação de solicitações de aprovação (servidor).
//
// O cliente só pode criar a solicitação (status 'pendente') e, quando tem
// autoridade, mudar o status para 'aprovado'/'rejeitado'. Toda operação de
// verdade — mexer em estoque, pessoas, dinheiro ou compras — acontece AQUI,
// com Admin SDK (que ignora as rules do cliente).
//
// Contrato de idempotência:
//   1. `reservadoEm` é gravado numa transação no próprio nó da aprovação;
//      só a primeira execução consegue reservar.
//   2. A operação e `aplicadoEm` são gravados num único update multi-path
//      (atômico no Realtime Database), junto com auditoria e notificações.
//   3. Se algo falhar depois da reserva, o status vira 'erro' e o job diário
//      também reprocessa reservas órfãs.
//
// Os dados sensíveis das compras ficam em `comprasPrivadas/{tenantId}`, fora
// do tenant, porque uma rule de pai não pode revogar o .read de um filho.

'use strict';

const MS_DIA = 24 * 60 * 60 * 1000;
// Reserva mais antiga que isso pode ser órfã (processo morreu no meio da aplicação).
// O job diário pode retomá-la; chamadas normais nunca "roubam" uma reserva recente.
const RESERVA_STALE_MS = 10 * 60 * 1000;
const PRAZO_APROVACAO_DIAS = 15;
const DIAS_ALERTA = [7, 12, 15];
const ADMIN_ROLES = new Set(['admin', 'super_admin']);
const MODULO_POR_TIPO = {
  movimentacao_estoque: 'estoque',
  trabalhador_add: 'funcionarios',
  trabalhador_remove: 'funcionarios',
  financeiro_lancamento: 'financeiro',
  financeiro_status: 'financeiro',
  orcamento_fechamento: 'orcamento',
  compra_criacao: 'compras',
  medicao_fechamento: 'medicao',
  medicao_correcao: 'medicao'
};
const STATUS_PAGAMENTO = new Set(['Pago', 'Parcial', 'Pendente', 'Atrasado']);
const { podeDecidirAprovacao } = require('./permissoes');
const CAMPOS_COMPRAS_PRIVADOS = ['forn', 'pixkey', 'vunit', 'vtotal', 'vorc', 'prazo'];

const TIPOS_APROVACAO = new Set([
  'movimentacao_estoque',
  'trabalhador_add',
  'trabalhador_remove',
  'financeiro_lancamento',
  'financeiro_status',
  'orcamento_fechamento',
  'compra_criacao',
  'medicao_fechamento',
  'medicao_correcao'
]);

// ==================== FUNÇÕES PURAS (testáveis) ====================

function normalizarRole(role) {
  return role === 'mestre' ? 'encarregado' : (role || '');
}

function ehAdmin(role) {
  return ADMIN_ROLES.has(normalizarRole(role));
}

/** `OB001`, `OB001; OB002`, arrays etc. -> códigos limpos. */
function codigosObraAprovacao(valor) {
  if (Array.isArray(valor)) return valor.flatMap(codigosObraAprovacao);
  if (valor && typeof valor === 'object') {
    return codigosObraAprovacao(valor.cod || valor.obra || valor.obraDestino);
  }
  return String(valor == null ? '' : valor)
    .split(/[,;|]/)
    .map(s => s.trim())
    .filter(Boolean);
}

/**
 * Nenhuma aprovação pode mexer em obra fora do escopo do solicitante.
 * Usuário sem `acessoObras: 'especificas'` mantém o comportamento legado
 * (todas as obras), o mesmo critério usado no cliente.
 */
function aprovacaoDentroDoEscopo(aprovacao, usuario) {
  if (!usuario || ehAdmin(usuario.role) || ehAdmin(usuario.perfilRole)) return true;
  if (usuario.acessoObras !== 'especificas') return true;
  const permitidas = new Set((usuario.obrasPermitidas || []).map(String));
  const payload = (aprovacao && aprovacao.payload) || {};
  const citadas = codigosObraAprovacao([payload.obra, payload.obraDestino, aprovacao && aprovacao.obra]);
  // Sem obra identificável, fail-closed para quem não é admin.
  return citadas.length > 0 && citadas.every(c => permitidas.has(String(c)));
}

function diasDecorridos(solicitadoEm, agora) {
  const inicio = Number(solicitadoEm);
  if (!Number.isFinite(inicio)) return -1;
  return Math.floor((Number(agora) - inicio) / MS_DIA);
}

/** Alertos devidos (7, 12 e expiração em 15 dias) que ainda não foram gravados. */
function alertasDevidos(aprovacao, agora) {
  if (!aprovacao || aprovacao.status !== 'pendente') return [];
  const decorridos = diasDecorridos(aprovacao.solicitadoEm, agora);
  if (decorridos < 0) return [];
  const existentes = aprovacao.alertas || {};
  return DIAS_ALERTA.filter(dia => decorridos >= dia && !existentes[String(dia)]);
}

function deveExpirar(aprovacao, agora) {
  if (!aprovacao || aprovacao.status !== 'pendente') return false;
  const expiraEm = Number(aprovacao.expiraEm);
  return Number.isFinite(expiraEm) && Number(agora) >= expiraEm;
}

/** Decisão pela matriz de permissões (catálogo em permissoes.js). */
function papelPodeDecidir(papel, aprovacao, modulos, config) {
  return podeDecidirAprovacao(papel, aprovacao, { modulosRh: modulos, config });
}

/** Revalidação no servidor antes de aplicar (as rules já filtram o cliente). */
function podeAplicar(aprovacao, agora, contexto = {}) {
  if (!aprovacao || aprovacao.status !== 'aprovado') {
    return { ok: false, motivo: 'status_invalido' };
  }
  // `deveExpirar()` só vale para pendentes; aqui a solicitação já está aprovada,
  // então comparamos o prazo diretamente (não se aplica nada depois de 15 dias).
  const expiraEm = Number(aprovacao.expiraEm);
  const vencida = Number.isFinite(expiraEm) && Number(agora) >= expiraEm;
  if (aprovacao.expiradoEm || vencida) {
    return { ok: false, motivo: 'expirada' };
  }
  if (!TIPOS_APROVACAO.has(aprovacao.tipo)) {
    return { ok: false, motivo: 'tipo_invalido' };
  }
  if (!aprovacao.payload || typeof aprovacao.payload !== 'object') {
    return { ok: false, motivo: 'sem_payload' };
  }
  if (!aprovacao.decididoPor) {
    return { ok: false, motivo: 'sem_decisor' };
  }
  // F2 — auto-aprovação: o decisor não pode ser o solicitante.
  if (aprovacao.solicitadoPor === aprovacao.decididoPor) {
    return { ok: false, motivo: 'auto_aprovacao' };
  }
  // Matriz ao vivo: se o admin revogou o módulo depois da decisão e antes
  // da aplicação, não aplica. Sem contexto (testes/legado), vale o
  // snapshot de módulos gravado na decisão.
  const modulosDecisor = contexto.modulosDecisor !== undefined
    ? contexto.modulosDecisor
    : aprovacao.decididoPorModulos;
  if (!papelPodeDecidir(aprovacao.decididoPorPapel, aprovacao, modulosDecisor, contexto.config)) {
    return { ok: false, motivo: 'decisor_sem_autoridade' };
  }
  return { ok: true };
}

/**
 * Regras de integridade do financeiro (espelho reforçado do frontend).
 * 'Pago' → total; 'Pendente'/'Atrasado' → 0; 'Parcial' → valor informado.
 */
function validarIntegridadeFinanceira(lancamento) {
  const l = { ...(lancamento || {}) };
  const prev = Number(l.prev) || 0;
  const real = Number(l.real) || 0;
  const total = real > 0 ? real : prev;
  const status = String(l.status || '');
  if (!STATUS_PAGAMENTO.has(status)) throw new Error('status_pagamento_invalido');

  if (status === 'Pago') l.valpago = total;
  else if (status === 'Pendente' || status === 'Atrasado') l.valpago = 0;
  else {
    const informado = Number(l.valpago) || 0;
    l.valpago = Math.min(Math.max(informado, 0), total);
  }
  l.prev = prev;
  l.real = real;
  return l;
}

/** O DB do app usa arrays; o RTDB pode devolver objetos com chaves numéricas. */
function comoArray(colecao) {
  if (Array.isArray(colecao)) return [...colecao];
  if (!colecao || typeof colecao !== 'object') return [];
  return Object.keys(colecao)
    .filter(k => /^\d+$/.test(k))
    .sort((a, b) => Number(a) - Number(b))
    .map(k => colecao[k]);
}

function proximoIndice(colecao) {
  const itens = comoArray(colecao);
  return itens.length;
}

function indiceValido(colecao, indice) {
  return Number.isInteger(indice) && indice >= 0 && indice < comoArray(colecao).length;
}

// ==================== CONSTRUÇÃO DOS EFEITOS ====================

function efeitosMovimentacao(payload, estado, base, agora) {
  const m = payload.movimentacao || payload;
  const codMat = String(m.codMat || m.cod || '').trim();
  const qtd = Number(m.qtd);
  if (!codMat || !Number.isFinite(qtd) || qtd <= 0) throw new Error('movimentacao_invalida');

  const estoque = comoArray(estado.estoque);
  const idx = estoque.findIndex(e => e && e.cod === codMat);
  if (idx < 0) throw new Error('material_inexistente');
  const origem = { ...estoque[idx] };
  const saldo = (Number(origem.entrada) || 0) - (Number(origem.saida) || 0);
  const tipo = String(m.tipo || '');

  const mov = {
    data: m.data || new Date(agora).toISOString().slice(0, 10),
    codMat,
    mat: m.mat || origem.mat || codMat,
    obra: m.obra || origem.obra || '',
    tipo, qtd,
    frente: m.frente || '',
    retirado: m.retirado || '',
    autor: m.autor || '',
    nf: m.nf || '',
    vunit: Number(m.vunit) || 0,
    vtotal: Number(m.vtotal) || 0,
    obs: m.obs || ''
  };

  const movimentos = [];
  let destinoApos = origem;

  if (tipo === 'Transferência') {
    const obraDestino = String(m.obraDestino || '').trim();
    if (!obraDestino || obraDestino === mov.obra) throw new Error('destino_invalido');
    if (qtd > saldo) throw new Error('saldo_insuficiente');

    estoque[idx] = { ...origem, saida: (Number(origem.saida) || 0) + qtd };
    destinoApos = estoque[idx];

    let idxDest = estoque.findIndex(e => e && e.obra === obraDestino
      && e.mat === origem.mat && e.unid === origem.unid);
    if (idxDest < 0) {
      estoque.push({
        cod: m.codDestino || `MAT-${agora}`,
        mat: origem.mat, unid: origem.unid, obra: obraDestino,
        min: Number(origem.min) || 0, entrada: 0, saida: 0,
        custo: Number(origem.custo) || 0, obs: 'Transferido.'
      });
      idxDest = estoque.length - 1;
    }
    estoque[idxDest] = {
      ...estoque[idxDest],
      entrada: (Number(estoque[idxDest].entrada) || 0) + qtd
    };

    movimentos.push({ ...mov, tipo: 'Transferência (Saída)', obs: `Destino: ${obraDestino}. ${mov.obs}` });
    movimentos.push({
      ...mov,
      tipo: 'Transferência (Entrada)',
      obra: obraDestino,
      codMat: estoque[idxDest].cod,
      obs: `Origem: ${mov.obra}. ${mov.obs}`
    });
  } else if (tipo === 'Entrada' || tipo === 'Retorno') {
    estoque[idx] = { ...origem, entrada: (Number(origem.entrada) || 0) + qtd };
    destinoApos = estoque[idx];
    movimentos.push(mov);
  } else if (tipo === 'Saída') {
    if (qtd > saldo) throw new Error('saldo_insuficiente');
    estoque[idx] = { ...origem, saida: (Number(origem.saida) || 0) + qtd };
    destinoApos = estoque[idx];
    movimentos.push(mov);
  } else {
    throw new Error('tipo_movimentacao_invalido');
  }

  const updates = { [`${base}/estoque`]: estoque };
  let prox = proximoIndice(estado.movEstoque);
  movimentos.forEach(mv => { updates[`${base}/movEstoque/${prox++}`] = mv; });

  return { updates, antes: origem, depois: destinoApos, resumo: `${tipo} de ${qtd} ${origem.unid || ''} — ${origem.mat}`.trim() };
}

function efeitosTrabalhadorAdd(payload, estado, base) {
  const t = payload.trabalhador || payload;
  const cod = String(t.cod || '').trim();
  const nome = String(t.nome || '').trim();
  if (!cod || !nome) throw new Error('trabalhador_invalido');
  const trabalhadores = comoArray(estado.trabalhadores);
  if (trabalhadores.some(x => x && x.cod === cod)) throw new Error('trabalhador_duplicado');
  const novo = { ...t, cod, nome };
  trabalhadores.push(novo);
  return {
    updates: { [`${base}/trabalhadores`]: trabalhadores },
    antes: null, depois: novo, resumo: `Inclusão de ${nome} (${cod})`
  };
}

function efeitosTrabalhadorRemove(payload, estado, base) {
  const cod = String(payload.cod || (payload.trabalhador && payload.trabalhador.cod) || '').trim();
  if (!cod) throw new Error('codigo_inexistente');
  const trabalhadores = comoArray(estado.trabalhadores);
  const idx = trabalhadores.findIndex(x => x && x.cod === cod);
  if (idx < 0) throw new Error('trabalhador_inexistente');
  const removido = trabalhadores[idx];
  trabalhadores.splice(idx, 1);
  return {
    updates: { [`${base}/trabalhadores`]: trabalhadores },
    antes: removido, depois: null, resumo: `Remoção de ${removido.nome || cod} (${cod})`
  };
}

function efeitosFinanceiroLancamento(payload, estado, base) {
  const l = payload.lancamento || payload;
  if (!l.obra || !String(l.desc || '').trim()) throw new Error('lancamento_invalido');
  const prev = Number(l.prev) || 0;
  const real = Number(l.real) || 0;
  if (prev <= 0 && real <= 0) throw new Error('valor_invalido');
  // Solicitação nunca nasce paga: o status só muda com outra aprovação.
  const financeiro = comoArray(estado.financeiro);
  const indice = Number(payload.indice);
  const editando = indiceValido(estado.financeiro, indice);
  const anterior = editando ? { ...financeiro[indice] } : null;
  const novo = validarIntegridadeFinanceira({
    ...(anterior || {}), ...l, prev, real, status: 'Pendente', valpago: 0
  });
  // Reaplicar como Pendente estornaria adiantamento já compensado e
  // deixaria medição com desconto sem adiantamento (branch 5).
  if (editando) garantirAdiantamentoNaoCompensado(estado, indice, novo);
  if (editando) financeiro[indice] = novo;
  else financeiro.push(novo);
  return {
    updates: { [`${base}/financeiro`]: financeiro },
    antes: anterior, depois: novo, resumo: `Lançamento ${novo.desc} — ${novo.obra}`
  };
}

function efeitosFinanceiroStatus(payload, estado, base) {
  const indice = Number(payload.indice);
  if (!indiceValido(estado.financeiro, indice)) throw new Error('lancamento_inexistente');
  const financeiro = comoArray(estado.financeiro);
  const antes = { ...financeiro[indice] };
  financeiro[indice] = validarIntegridadeFinanceira({
    ...antes, status: payload.status, valpago: payload.valpago
  });
  // Sair de Pago (ou parcial abaixo do compensado) idem: bloqueia.
  garantirAdiantamentoNaoCompensado(estado, indice, financeiro[indice]);
  return {
    updates: { [`${base}/financeiro`]: financeiro },
    antes, depois: financeiro[indice],
    resumo: `${antes.desc || 'Lançamento'}: ${antes.status} → ${financeiro[indice].status}`
  };
}

function efeitosOrcamento(payload, estado, base, aprovacao, agora) {
  const indice = Number(payload.indice);
  // Engenheiro prepara itens novos; o admin aplica somente após decidir.
  const criando = payload.criar === true;
  if (!criando && !indiceValido(estado.orcamento, indice)) throw new Error('servico_inexistente');
  const orcamento = comoArray(estado.orcamento);
  const antes = criando ? null : { ...orcamento[indice] };
  const item = { ...(antes || {}), ...(payload.item || {}) };
  item.id = (antes && antes.id) || item.id || `SVC-${agora}`;
  item.qtd = Number(item.qtd) || 0;
  item.vunit = Number(item.vunit) || 0;
  item.vtotal = item.qtd * item.vunit;
  item.aprovacao = 'Aprovado';
  // Aviso ao admin ja saiu na solicitacao pendente (medicao_fechamento);
  // marca para o trigger de alteracao nao avisar de novo na aplicacao.
  item.avisoAdminEm = agora;
  item.aprovadoPor = aprovacao.decididoPor;
  item.aprovadoEm = agora;
  if (criando) orcamento.push(item);
  else orcamento[indice] = item;
  return {
    updates: { [`${base}/orcamento`]: orcamento },
    antes, depois: item, resumo: `Fechamento de orçamento — ${item.desc || item.id || ''}`.trim()
  };
}

function efeitosCompra(payload, estado, base, tenantId, aprovacao, agora) {
  const c = { ...(payload.compra || {}) };
  const mat = String(c.mat || '').trim();
  const qtd = Number(c.qtd);
  if (!mat || !Number.isFinite(qtd) || qtd <= 0) throw new Error('compra_invalida');

  // Nunca gravar campo comercial no nó público (defesa em profundidade).
  CAMPOS_COMPRAS_PRIVADOS.forEach(campo => { delete c[campo]; });
  c.id = String(c.id || aprovacao.id || `CP-${agora}`);
  const compras = comoArray(estado.compras);
  compras.push(c);

  const privada = { ...(payload.compraPrivada || {}) };
  return {
    updates: {
      [`${base}/compras`]: compras,
      [`comprasPrivadas/${tenantId}/${c.id}`]: {
        ...privada,
        compraId: c.id,
        aprovacaoId: aprovacao.id,
        criadoEm: agora
      }
    },
    antes: null, depois: c,
    resumo: `Compra aprovada — ${mat} (${qtd} ${c.unid || ''})`.trim()
  };
}

// ==================== COMPENSAÇÃO DE ADIANTAMENTO (MEDIÇÃO) ====================
// Espelho servidor de preview/aplicarCompensacaoMedicao
// (public/js/utils.module.js): a solicitação pode ter sido preparada antes
// de outro adiantamento/medição, então a compensação é recalculada aqui,
// na aplicação, contra o estado atual do tenant. Manter as duas em sincronia:
// parcial também compensa (decisão do Tony, 25/12/2026); caixa explícito
// primeiro, compensação preenche a falta respeitando pool, fila das
// medições aprovadas mais antigas e FIFO dos adiantamentos. Aprovação
// pendente não compensa antes de aprovada.

function textoNormalizadoCompensacao(valor) {
  return String(valor == null ? '' : valor)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function numeroCompensacao(valor) {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : 0;
  if (valor == null || valor === '') return 0;
  let texto = String(valor).replace(/\s/g, '').replace(/^R\$/i, '');
  if (texto.includes(',')) texto = texto.replace(/\./g, '').replace(',', '.');
  const n = parseFloat(texto);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function centavosServidor(valor) {
  return Math.round((Number(valor) || 0) * 100) / 100;
}

function statusPagamentoServidor(status) {
  const s = textoNormalizadoCompensacao(status);
  if (s === 'pago' || s === 'quitado') return 'Pago';
  if (s === 'parcial' || s === 'pago parcial') return 'Parcial';
  if (s === 'atrasado') return 'Atrasado';
  return 'Pendente';
}

function chaveServicoOrcamentoServidor(o) {
  if (!o) return '';
  if (o.id) return String(o.id);
  return [o.obra, o.etapa, o.desc].map(textoNormalizadoCompensacao).join('|');
}

function chaveServicoMedicaoServidor(m) {
  if (!m) return '';
  if (m.serviceId) return String(m.serviceId);
  if (m.orcKey) return String(m.orcKey);
  return [m.obra, m.etapa, m.servico].map(textoNormalizadoCompensacao).join('|');
}

function aprovacaoMedicaoServidor(m) {
  const bruto = m && (m.aprovacao || m.aprovado);
  if (!bruto) return 'Aprovada';
  const s = textoNormalizadoCompensacao(bruto);
  if (s === 'aprovada' || s === 'aprovado') return 'Aprovada';
  if (s === 'rejeitada' || s === 'rejeitado') return 'Rejeitada';
  return 'Pendente';
}

function empreiteiroDaLinhaServidor(estado, m) {
  const chave = chaveServicoMedicaoServidor(m);
  if (!chave) return '';
  const linha = comoArray(estado.orcamento)
    .find(o => o && chaveServicoOrcamentoServidor(o) === chave);
  return linha ? (linha.empreiteiro || linha.equipe || '') : '';
}

function lancamentoDoContratoServidor(estado, f, alvo) {
  const nomeTrabalhador = (cod) => {
    const t = comoArray(estado.trabalhadores)
      .find(x => x && String(x.cod) === String(cod));
    return t ? t.nome : '';
  };
  const destino = String(f.destino || '');
  const candidatos = [f.forn];
  if (f.trab) candidatos.push(nomeTrabalhador(f.trab));
  if (destino.startsWith('emp:')) candidatos.push(destino.slice(4));
  if (destino.startsWith('trab:')) candidatos.push(nomeTrabalhador(destino.slice(5)));
  if (f.serviceId) {
    const linha = comoArray(estado.orcamento)
      .find(o => o && chaveServicoOrcamentoServidor(o) === String(f.serviceId));
    if (linha) candidatos.push(linha.empreiteiro, linha.equipe);
  }
  return candidatos.some(n => textoNormalizadoCompensacao(n) === alvo);
}

function medicaoDoContratoServidor(estado, m, alvo) {
  const candidatos = [m.equipe, m.empreiteiro, empreiteiroDaLinhaServidor(estado, m)];
  return candidatos.some(n => textoNormalizadoCompensacao(n) === alvo);
}

function adiantamentoValorPagoServidor(f) {
  const status = statusPagamentoServidor(f.status || f.pgtoStatus);
  if (status !== 'Pago' && status !== 'Parcial') return 0;
  const realEfetivo = numeroCompensacao(f.real) > 0
    ? numeroCompensacao(f.real) : numeroCompensacao(f.prev);
  const valor = status === 'Parcial'
    ? Math.min(numeroCompensacao(f.valpago), realEfetivo)
    : realEfetivo;
  return valor > 0 ? centavosServidor(valor) : 0;
}

function dataOrdemAdiantamentoServidor(f) {
  const texto = String((f && f.data) || '').trim();
  const br = texto.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  const iso = texto.match(/^\d{4}-\d{2}-\d{2}/);
  return iso ? iso[0] : '';
}

/**
 * Reserva da fila no servidor: medições aprovadas em aberto mais antigas
 * do contrato têm prioridade; medição nova só consome o excedente.
 */
function reservaFilaCompensacaoServidor(estado, item, indiceExcluir, poolPendente, alvo) {
  const obraCod = item.obra ? String(item.obra) : '';
  const dataAlvo = String(item.semana || item.data || '');
  const idxAlvo = Number.isInteger(indiceExcluir) && indiceExcluir >= 0
    ? indiceExcluir : Number.POSITIVE_INFINITY;
  const antigas = [];
  comoArray(estado.medicao).forEach((m, i) => {
    if (!m || i === indiceExcluir) return;
    if (aprovacaoMedicaoServidor(m) !== 'Aprovada') return;
    if (statusPagamentoServidor(m.pgtoStatus) === 'Pago') return;
    if (obraCod && String(m.obra || '') !== obraCod) return;
    if (!medicaoDoContratoServidor(estado, m, alvo)) return;
    const total = centavosServidor(numeroCompensacao(m.vtotal));
    if (!(total > 0)) return;
    const caixa = (statusPagamentoServidor(m.pgtoStatus) === 'Parcial'
      || m.compensado != null)
      ? Math.min(Math.max(0, numeroCompensacao(m.valpago)), total) : 0;
    const compensado = Math.min(total, Math.max(0, numeroCompensacao(m.compensado)));
    const falta = Math.max(0, centavosServidor(total - caixa - compensado));
    if (!(falta > 0)) return;
    const data = String(m.semana || m.data || '');
    if (data > dataAlvo || (data === dataAlvo && i > idxAlvo)) return;
    antigas.push({ data, i, falta });
  });
  antigas.sort((a, b) => a.data.localeCompare(b.data) || a.i - b.i);
  let restante = Math.max(0, centavosServidor(poolPendente));
  let reservado = 0;
  antigas.forEach(antiga => {
    if (!(restante > 0)) return;
    const uso = centavosServidor(Math.min(restante, antiga.falta));
    reservado = centavosServidor(reservado + uso);
    restante = centavosServidor(restante - uso);
  });
  return reservado;
}

/**
 * Registra a compensação em `item`: compensado/compensadoDe (FIFO),
 * liquido, valpago = caixa total e status coerente com a falta.
 * `indiceExcluir` tira a versão anterior da própria medição da conta.
 * Opções: parcial + caixaTotal (pagamento parcial), caixaAgora (caixa
 * novo na baixa), aprovadoNaAplicacao (decisão de aprovação aplicando).
 */
function aplicarCompensacaoMedicaoServidor(estado, item, indiceExcluir, caixaAntes, opcoes = {}) {
  const total = centavosServidor(numeroCompensacao(item.vtotal));
  if (!(total > 0)) return null;
  if (!opcoes.aprovadoNaAplicacao
    && aprovacaoMedicaoServidor(item) !== 'Aprovada') return null;
  const empreiteiro = empreiteiroDaLinhaServidor(estado, item)
    || item.empreiteiro || item.equipe || '';
  const alvo = textoNormalizadoCompensacao(empreiteiro);
  const obraCod = item.obra ? String(item.obra) : '';
  const caixaAnterior = centavosServidor(
    Math.min(total, Math.max(0, numeroCompensacao(caixaAntes))));
  const caixaAgora = opcoes.caixaAgora == null
    ? null : centavosServidor(Math.max(0, numeroCompensacao(opcoes.caixaAgora)));
  const parcial = opcoes.parcial === true;
  const caixaTotalInformado = opcoes.caixaTotal == null
    ? null : centavosServidor(Math.max(0, numeroCompensacao(opcoes.caixaTotal)));

  const lista = [];
  if (alvo) {
    comoArray(estado.financeiro).forEach((f, idx) => {
      if (!f || textoNormalizadoCompensacao(f.tipo) !== 'adiantamento') return;
      if (obraCod && f.obra && String(f.obra) !== obraCod) return;
      if (!lancamentoDoContratoServidor(estado, f, alvo)) return;
      const valor = adiantamentoValorPagoServidor(f);
      if (!(valor > 0)) return;
      lista.push({ idx, id: f.id ? String(f.id) : '', f, valor, restante: valor });
    });
    lista.sort((a, b) => dataOrdemAdiantamentoServidor(a.f)
      .localeCompare(dataOrdemAdiantamentoServidor(b.f)) || a.idx - b.idx);
  }

  let compensadoTotal = 0;
  let compensadoSemRef = 0;
  if (alvo) {
    comoArray(estado.medicao).forEach((m, i) => {
      if (!m || i === indiceExcluir) return;
      const valor = Math.max(0, numeroCompensacao(m.compensado));
      if (!(valor > 0)) return;
      if (obraCod && String(m.obra || '') !== obraCod) return;
      if (aprovacaoMedicaoServidor(m) === 'Rejeitada') return;
      if (!medicaoDoContratoServidor(estado, m, alvo)) return;
      compensadoTotal += valor;
      let coberto = 0;
      (Array.isArray(m.compensadoDe) ? m.compensadoDe : []).forEach(ref => {
        if (!ref) return;
        const poolItem = ref.id
          ? lista.find(x => x.id && x.id === String(ref.id))
          : lista.find(x => x.idx === ref.idx);
        if (!poolItem) return;
        if (ref.forn
          && textoNormalizadoCompensacao(ref.forn) !== textoNormalizadoCompensacao(poolItem.f.forn)) return;
        if (ref.data && String(ref.data) !== String(poolItem.f.data || '')) return;
        const uso = Math.min(poolItem.restante, Math.max(0, numeroCompensacao(ref.valor)));
        poolItem.restante = centavosServidor(poolItem.restante - uso);
        coberto = centavosServidor(coberto + uso);
      });
      compensadoSemRef = centavosServidor(
        compensadoSemRef + Math.max(0, valor - coberto));
    });
  }

  let faltaAnterior = compensadoSemRef;
  lista.forEach(poolItem => {
    if (!(faltaAnterior > 0)) return;
    const uso = Math.min(poolItem.restante, faltaAnterior);
    poolItem.restante = centavosServidor(poolItem.restante - uso);
    faltaAnterior = centavosServidor(faltaAnterior - uso);
  });

  const adiantado = lista.reduce((a, x) => a + x.valor, 0);
  const restante = lista.reduce((a, x) => a + x.restante, 0);
  const pendente = Math.max(0, Math.min(
    restante, centavosServidor(adiantado - compensadoTotal)));
  const reservadoFila = alvo
    ? reservaFilaCompensacaoServidor(estado, item, indiceExcluir, pendente, alvo)
    : 0;
  const disponivelFila = Math.max(0, centavosServidor(pendente - reservadoFila));

  let caixaTotal;
  if (parcial) {
    caixaTotal = caixaTotalInformado != null
      ? Math.min(total, caixaTotalInformado)
      : Math.min(total, centavosServidor(caixaAnterior + (caixaAgora || 0)));
  } else if (caixaAgora != null) {
    caixaTotal = Math.min(total, centavosServidor(caixaAnterior + caixaAgora));
  } else {
    caixaTotal = null;
  }
  const teto = caixaTotal == null
    ? Math.max(0, centavosServidor(total - caixaAnterior))
    : Math.max(0, centavosServidor(total - caixaTotal));
  const compensado = centavosServidor(Math.min(disponivelFila, teto));
  if (caixaTotal == null) caixaTotal = centavosServidor(total - compensado);
  const falta = Math.max(0, centavosServidor(total - caixaTotal - compensado));

  const compensadoDe = [];
  let faltaRefs = compensado;
  lista.forEach(poolItem => {
    if (!(faltaRefs > 0) || !(poolItem.restante > 0)) return;
    const uso = centavosServidor(Math.min(poolItem.restante, faltaRefs));
    if (!(uso > 0)) return;
    compensadoDe.push({
      idx: poolItem.idx,
      ...(poolItem.id ? { id: poolItem.id } : {}),
      data: poolItem.f.data || '',
      forn: poolItem.f.forn || '',
      desc: poolItem.f.desc || '',
      valor: uso
    });
    faltaRefs = centavosServidor(faltaRefs - uso);
  });

  item.compensado = compensado;
  item.compensadoDe = compensadoDe;
  item.liquido = centavosServidor(total - compensado);
  item.valpago = caixaTotal;
  item.pgtoStatus = falta <= 0.005
    ? 'Pago'
    : (caixaTotal > 0 || compensado > 0 ? 'Parcial' : 'Pendente');
  return {
    compensado, liquido: item.liquido, valpago: item.valpago,
    falta, pgtoStatus: item.pgtoStatus, reservadoFila,
    pendenteAntes: pendente,
    pendenteDepois: centavosServidor(pendente - compensado)
  };
}

/**
 * Quanto de um adiantamento já foi compensado nas medições, com o detalhe
 * por medição — espelho servidor de compensacaoPorAdiantamento
 * (public/js/utils.module.js): referências `compensadoDe` primeiro, o que
 * sobrar sem referência válida consome FIFO os adiantamentos pagos do
 * contrato. Medição rejeitada não conta (compensação já revertida).
 */
function compensadoDoAdiantamentoServidor(estado, indice) {
  const financeiro = comoArray(estado.financeiro);
  const alvoLancamento = financeiro[indice];
  if (!alvoLancamento
    || textoNormalizadoCompensacao(alvoLancamento.tipo) !== 'adiantamento') return null;
  const lista = [];
  financeiro.forEach((f, idx) => {
    if (!f || textoNormalizadoCompensacao(f.tipo) !== 'adiantamento') return;
    lista.push({
      idx, id: f.id ? String(f.id) : '', f,
      valorPago: adiantamentoValorPagoServidor(f), compensado: 0, medicoes: []
    });
  });
  const porIdx = new Map(lista.map(x => [x.idx, x]));
  const porId = new Map();
  lista.forEach(x => { if (x.id && !porId.has(x.id)) porId.set(x.id, x); });
  const obraCompativel = (item, m) =>
    !item.f.obra || !m.obra || String(item.f.obra) === String(m.obra);
  const consumir = (item, valor, m, medIdx) => {
    const uso = centavosServidor(
      Math.min(Math.max(0, item.valorPago - item.compensado), Math.max(0, valor)));
    item.compensado = centavosServidor(item.compensado + uso);
    if (uso > 0 && m) {
      const existente = item.medicoes.find(x => x.idx === medIdx);
      if (existente) existente.valor = centavosServidor(existente.valor + uso);
      else item.medicoes.push({
        idx: medIdx, servico: m.servico || 'Medição',
        semana: m.semana || m.data || '', obra: m.obra || '', valor: uso
      });
    }
    return uso;
  };

  const semReferencia = [];
  comoArray(estado.medicao).forEach((m, medIdx) => {
    if (!m) return;
    const valor = Math.max(0, numeroCompensacao(m.compensado));
    if (!(valor > 0)) return;
    if (aprovacaoMedicaoServidor(m) === 'Rejeitada') return;
    let coberto = 0;
    (Array.isArray(m.compensadoDe) ? m.compensadoDe : []).forEach(ref => {
      if (!ref) return;
      const item = ref.id ? porId.get(String(ref.id)) : porIdx.get(ref.idx);
      if (!item || !obraCompativel(item, m)) return;
      if (ref.forn
        && textoNormalizadoCompensacao(ref.forn) !== textoNormalizadoCompensacao(item.f.forn)) return;
      if (ref.data && String(ref.data) !== String(item.f.data || '')) return;
      coberto = centavosServidor(coberto + consumir(item, numeroCompensacao(ref.valor), m, medIdx));
    });
    const falta = centavosServidor(valor - coberto);
    if (falta > 0) semReferencia.push({ m, falta, medIdx });
  });

  const fifo = [...lista].sort((a, b) =>
    dataOrdemAdiantamentoServidor(a.f).localeCompare(dataOrdemAdiantamentoServidor(b.f))
    || a.idx - b.idx);
  semReferencia.forEach(({ m, falta, medIdx }) => {
    const empreiteiro = empreiteiroDaLinhaServidor(estado, m)
      || m.empreiteiro || m.equipe || '';
    const alvo = textoNormalizadoCompensacao(empreiteiro);
    if (!alvo) return;
    let restante = falta;
    fifo.forEach(item => {
      if (!(restante > 0)) return;
      if (!obraCompativel(item, m)) return;
      if (!lancamentoDoContratoServidor(estado, item.f, alvo)) return;
      restante = centavosServidor(restante - consumir(item, restante, m, medIdx));
    });
  });

  const info = porIdx.get(indice);
  if (!info || !(info.compensado > 0)) return null;
  return {
    valorPago: info.valorPago,
    compensado: info.compensado,
    aCompensar: Math.max(0, centavosServidor(info.valorPago - info.compensado)),
    medicoes: info.medicoes
  };
}

function nomesBeneficiarioServidor(estado, f) {
  const nomeTrabalhador = (cod) => {
    const t = comoArray(estado.trabalhadores)
      .find(x => x && String(x.cod) === String(cod));
    return t ? t.nome : '';
  };
  const nomes = [f && f.forn];
  if (f && f.trab) nomes.push(nomeTrabalhador(f.trab));
  const destino = String((f && f.destino) || '');
  if (destino.startsWith('emp:')) nomes.push(destino.slice(4));
  if (destino.startsWith('trab:')) nomes.push(nomeTrabalhador(destino.slice(5)));
  return new Set(nomes.map(textoNormalizadoCompensacao).filter(Boolean));
}

/**
 * Guarda de exclusão/edição no servidor (branch 5, espelho de
 * bloqueioEdicaoAdiantamento): aplicar a alteração não pode deixar
 * medição com desconto sem adiantamento correspondente — mudar tipo,
 * obra ou beneficiário, ou reduzir o valor pago para baixo do já
 * compensado, lança erro e nada é aplicado. Não há tipo de aprovação
 * que exclua lançamento/medição; a exclusão direta é guardada no cliente.
 */
function garantirAdiantamentoNaoCompensado(estado, indice, novo) {
  const bloqueio = compensadoDoAdiantamentoServidor(estado, indice);
  if (!bloqueio || !novo) return;
  const atual = comoArray(estado.financeiro)[indice] || {};
  const motivos = [];
  if (textoNormalizadoCompensacao(novo.tipo) !== 'adiantamento') motivos.push('tipo');
  if (adiantamentoValorPagoServidor(novo) < bloqueio.compensado - 0.005) motivos.push('valor-pago');
  if (String(novo.obra || '') !== String(atual.obra || '')) motivos.push('obra');
  const antes = nomesBeneficiarioServidor(estado, atual);
  const depois = nomesBeneficiarioServidor(estado, novo);
  if (antes.size && ![...antes].some(n => depois.has(n))) motivos.push('beneficiario');
  if (!motivos.length) return;
  const lista = bloqueio.medicoes.map(m =>
    `"${m.servico}"${m.semana ? ` (${m.semana})` : ''} — R$ ${m.valor.toFixed(2)}`).join('; ');
  throw new Error(
    `Este adiantamento já foi compensado em R$ ${bloqueio.compensado.toFixed(2)} `
    + `nas medições ${lista}. Alterar este lançamento deixaria essas medições `
    + 'com desconto sem adiantamento correspondente. Exclua ou rejeite essas '
    + 'medições antes (a compensação é revertida e o pendente volta).');
}

function efeitosMedicao(payload, estado, base, aprovacao, agora) {
  const indice = Number(payload.indice);
  const criando = payload.criar === true;
  if (!criando && !indiceValido(estado.medicao, indice)) throw new Error('medicao_inexistente');
  const medicao = comoArray(estado.medicao);
  const antes = criando ? null : { ...medicao[indice] };
  const item = { ...(antes || {}), ...(payload.item || {}) };
  // Medição nova nasce de um serviço/orçamento (Tony, 23/12/2026): sem
  // serviceId/orcKey não cria solta nem via aprovação. Editar medição
  // antiga avulsa (indice existente) continua permitido.
  if (criando && !item.serviceId && !item.orcKey) throw new Error('medicao_sem_servico');
  item.qreal = Number(item.qreal) || 0;
  item.vunit = Number(item.vunit) || 0;
  item.vtotal = item.qreal * item.vunit;
  // A decisão desta aprovação aprova a medição: parcial também compensa
  // e baixa como Pago paga o líquido, recalculado contra o estado atual
  // (a prévia do cliente pode estar velha). Medição antiga já paga sem o
  // campo não é reescrita; voltar para Pendente/Atrasado devolve a
  // compensação. O merge com `antes` ressuscitaria os campos apagados no
  // cliente, por isso o delete explícito aqui.
  const caixaAnterior = antes
    && (antes.pgtoStatus === 'Parcial' || antes.compensado != null)
    ? antes.valpago : 0;
  if (item.pgtoStatus === 'Parcial') {
    const aplicada = aplicarCompensacaoMedicaoServidor(
      estado, item, criando ? -1 : indice, caixaAnterior,
      { parcial: true, caixaTotal: item.valpago, aprovadoNaAplicacao: true });
    if (!aplicada) {
      delete item.compensado;
      delete item.compensadoDe;
      delete item.liquido;
      item.valpago = Math.min(
        Math.max(0, numeroCompensacao(item.valpago)), item.vtotal);
    }
  } else if (item.pgtoStatus === 'Pago'
    && (criando || !antes || antes.pgtoStatus !== 'Pago' || antes.compensado != null)) {
    const aplicada = aplicarCompensacaoMedicaoServidor(
      estado, item, criando ? -1 : indice, caixaAnterior,
      { aprovadoNaAplicacao: true });
    // Baixa que não pôde compensar (valor zerado): reverte a compensação
    // anterior em vez de o merge com `antes` deixá-la gravada sem baixa
    // correspondente (branch 5) — pendente volta, como no cliente.
    if (!aplicada && antes && antes.compensado != null) {
      delete item.compensado;
      delete item.compensadoDe;
      delete item.liquido;
      item.pgtoStatus = 'Pendente';
      item.valpago = 0;
    }
  } else if (item.pgtoStatus !== 'Pago' || !antes || antes.compensado == null) {
    delete item.compensado;
    delete item.compensadoDe;
    delete item.liquido;
  }
  item.aprovacao = 'Aprovado';
  item.aprovadoPor = aprovacao.decididoPor;
  item.aprovadoEm = agora;
  if (criando) medicao.push(item);
  else medicao[indice] = item;
  return {
    updates: { [`${base}/medicao`]: medicao },
    antes, depois: item, resumo: `Fechamento de medição — ${item.servico || item.obra || ''}`.trim()
  };
}


// ==================== CORREÇÃO DE MEDIÇÃO ====================
// Encarregado/engenheiro submete correção (quantidade, data, foto, etapa);
// só admin decide. A medição original não muda até a aprovação. Medição já
// paga/compensada NÃO trava: vai pro admin e, aprovada, a compensação de
// adiantamento é recalculada contra o estado atual (FIFO, líquido nunca
// negativo), como no fechamento.

const CAMPOS_CORRECAO_MEDICAO = [
  'semana', 'data', 'etapa', 'subEtapa', 'frente', 'equipe', 'servico',
  'orcKey', 'serviceId', 'unid', 'qprev', 'vunit', 'qreal', 'photos', 'photoUrl'
];

function efeitosMedicaoCorrecao(payload, estado, base, aprovacao, agora) {
  const indice = Number(payload.indice);
  if (!indiceValido(estado.medicao, indice)) throw new Error('medicao_inexistente');
  const medicao = comoArray(estado.medicao);
  const antes = { ...medicao[indice] };
  const depois = (payload.depois && typeof payload.depois === 'object') ? payload.depois : {};

  // Integridade: se a medição mudou desde a submissão, a correção está
  // velha — não aplica por cima de uma edição mais nova.
  const snapshot = (payload.antes && typeof payload.antes === 'object') ? payload.antes : null;
  if (snapshot) {
    const divergiu = ['qreal', 'semana', 'etapa', 'servico'].some(campo =>
      snapshot[campo] != null && String(snapshot[campo]) !== String(antes[campo] == null ? '' : antes[campo]));
    if (divergiu) throw new Error('medicao_alterada_desde_solicitacao');
  }

  const item = { ...antes };
  CAMPOS_CORRECAO_MEDICAO.forEach(campo => {
    if (depois[campo] !== undefined) item[campo] = depois[campo];
  });
  // Correção não muda de obra nem de status de pagamento: isso é outra decisão.
  item.obra = antes.obra;
  item.pgtoStatus = antes.pgtoStatus || 'Pendente';

  item.qreal = Number(item.qreal) || 0;
  if (!(item.qreal > 0)) throw new Error('correcao_sem_quantidade');
  item.vunit = Number(item.vunit) || 0;
  item.qprev = Number(item.qprev) || 0;
  if (!/^\d{4}-\d{2}-\d{2}/.test(String(item.semana || item.data || ''))) {
    throw new Error('correcao_sem_data');
  }
  const fotos = (Array.isArray(item.photos) ? item.photos : [])
    .filter(u => typeof u === 'string' && u && !u.startsWith('data:'))
    .slice(0, 6);
  item.photos = fotos;
  item.photoUrl = fotos[0] || '';

  // qant/qacum/vtotal recalculados no servidor, excluindo a própria medição.
  const chaveNova = chaveServicoMedicaoServidor(item);
  item.qant = medicao.reduce((acc, m, i) => {
    if (!m || i === indice || String(m.obra || '') !== String(item.obra || '')) return acc;
    if (aprovacaoMedicaoServidor(m) === 'Rejeitada') return acc;
    return chaveServicoMedicaoServidor(m) === chaveNova
      ? acc + Math.max(0, numeroCompensacao(m.qreal)) : acc;
  }, 0);
  item.qacum = item.qant + item.qreal;
  item.vtotal = centavosServidor(item.qreal * item.vunit);

  // Correção preserva o caixa já entregue e recalcula só a compensação
  // sobre a falta (parcial também compensa). Se o total corrigido passar
  // de caixa + pool/fila, volta a Parcial em vez de inventar caixa novo.
  // Aprovação pendente não ganha compensação nova; compensação legada já
  // gravada é preservada até o teto da falta, sem refazer o passado.
  const caixaCorrecao = Math.min(
    Math.max(0, numeroCompensacao(antes.valpago)), item.vtotal);
  if (aprovacaoMedicaoServidor(item) === 'Aprovada'
    && (item.pgtoStatus === 'Pago' || item.pgtoStatus === 'Quitado'
      || item.pgtoStatus === 'Parcial')) {
    const aplicada = aplicarCompensacaoMedicaoServidor(
      estado, item, indice, caixaCorrecao,
      { parcial: true, caixaTotal: caixaCorrecao });
    if (!aplicada) {
      delete item.compensado;
      delete item.compensadoDe;
      delete item.liquido;
      item.valpago = caixaCorrecao;
      item.pgtoStatus = caixaCorrecao >= item.vtotal && item.vtotal > 0
        ? 'Pago' : (caixaCorrecao > 0 ? 'Parcial' : 'Pendente');
    }
  } else if (aprovacaoMedicaoServidor(item) === 'Pendente'
    && antes.compensado != null
    && (item.pgtoStatus === 'Pago' || item.pgtoStatus === 'Quitado'
      || item.pgtoStatus === 'Parcial')) {
    const tetoLegado = Math.max(0, centavosServidor(item.vtotal - caixaCorrecao));
    item.compensado = Math.min(
      Math.max(0, numeroCompensacao(antes.compensado)), tetoLegado);
    let restanteRefs = item.compensado;
    item.compensadoDe = (Array.isArray(antes.compensadoDe)
      ? antes.compensadoDe : []).map(ref => {
        const uso = Math.min(
          Math.max(0, numeroCompensacao(ref && ref.valor)), restanteRefs);
        restanteRefs = centavosServidor(restanteRefs - uso);
        return { ...ref, valor: uso };
      }).filter(ref => ref.valor > 0);
    item.liquido = centavosServidor(item.vtotal - item.compensado);
    item.valpago = caixaCorrecao;
  } else {
    delete item.compensado;
    delete item.compensadoDe;
    delete item.liquido;
    item.valpago = item.pgtoStatus === 'Parcial' ? caixaCorrecao : 0;
    if (item.pgtoStatus === 'Pago' || item.pgtoStatus === 'Quitado') {
      item.pgtoStatus = 'Pago';
      item.valpago = item.vtotal;
    }
  }
  item.ultimaCorrecao = {
    em: agora,
    solicitadoPor: aprovacao.solicitadoPor || '',
    decididoPor: aprovacao.decididoPor || '',
    motivo: String(payload.motivo || '').slice(0, 500)
  };
  medicao[indice] = item;
  return {
    updates: { [`${base}/medicao`]: medicao },
    antes, depois: item,
    resumo: `Correção de medição — ${item.servico || item.obra || ''} (${item.semana || item.data || ''})`.trim()
  };
}

/**
 * Executa a operação contra um snapshot do tenant e devolve um mapa de updates.
 * Não faz I/O: tudo é calculado para ser gravado depois num update atômico.
 */
function construirEfeitos(db, tenantId, aprovacao, estado, agora) {
  const base = `tenants/${tenantId}`;
  const p = aprovacao.payload;
  switch (aprovacao.tipo) {
    case 'movimentacao_estoque': return efeitosMovimentacao(p, estado, base, agora);
    case 'trabalhador_add': return efeitosTrabalhadorAdd(p, estado, base);
    case 'trabalhador_remove': return efeitosTrabalhadorRemove(p, estado, base);
    case 'financeiro_lancamento': return efeitosFinanceiroLancamento(p, estado, base);
    case 'financeiro_status': return efeitosFinanceiroStatus(p, estado, base);
    case 'orcamento_fechamento': return efeitosOrcamento(p, estado, base, aprovacao, agora);
    case 'compra_criacao': return efeitosCompra(p, estado, base, tenantId, aprovacao, agora);
    case 'medicao_fechamento': return efeitosMedicao(p, estado, base, aprovacao, agora);
    case 'medicao_correcao': return efeitosMedicaoCorrecao(p, estado, base, aprovacao, agora);
    default: throw new Error('tipo_nao_implementado');
  }
}

// ==================== AUDITORIA E NOTIFICAÇÕES ====================

function limiteTexto(valor) {
  try {
    const texto = JSON.stringify(valor === undefined ? null : valor);
    return texto.length > 4000 ? `${texto.slice(0, 4000)}…` : valor;
  } catch (e) {
    return String(valor).slice(0, 4000);
  }
}

function chaveAuditoria(db, tenantId, aprovacao, efeitos, agora) {
  const id = db.ref(`auditoria/${tenantId}`).push().key;
  return {
    [`auditoria/${tenantId}/${id}`]: {
      acao: aprovacao.tipo,
      aprovacaoId: aprovacao.id || null,
      ator: aprovacao.decididoPor || '',
      atorRole: normalizarRole(aprovacao.decididoPorPapel) || null,
      solicitadoPor: aprovacao.solicitadoPor || null,
      alvo: aprovacao.alvo || efeitos.resumo,
      antes: limiteTexto(efeitos.antes),
      depois: limiteTexto(efeitos.depois),
      criadoEm: agora
    }
  };
}

/**
 * Uma cópia por destinatário em `notificacoes/{tenantId}/{uid}/{id}`.
 * O uid faz parte do caminho para a rules poder autorizar a leitura sem
 * expor as notificações dos outros membros do tenant.
 */
function chaveNotificacao(db, tenantId, dados) {
  const id = db.ref(`notificacoes/${tenantId}`).push().key;
  const uids = Object.entries(dados.destinatarios || {})
    .filter(([, permitido]) => permitido === true)
    .map(([uid]) => uid)
    .filter(Boolean);
  const base = {
    id,
    tipo: dados.tipo,
    titulo: dados.titulo,
    mensagem: dados.mensagem,
    aprovacaoId: dados.aprovacaoId || null,
    paraAdmin: !!dados.paraAdmin,
    lido: false,
    criadoEm: dados.criadoEm
  };
  return uids.reduce((updates, uid) => {
    updates[`notificacoes/${tenantId}/${uid}/${id}`] = { ...base, uid };
    return updates;
  }, {});
}

function mapaDestinatarios(uids) {
  return (uids || []).filter(Boolean).reduce((mapa, uid) => {
    mapa[uid] = true;
    return mapa;
  }, {});
}

/** Uids de admin/super_admin do tenant (a rules de notificações exige o uid no mapa). */
async function carregarAdminsPorTenant(db, tenantId) {
  const snap = await db.ref('profiles').once('value');
  const perfis = snap.val() || {};
  const admins = {};
  Object.entries(perfis).forEach(([uid, perfil]) => {
    if (perfil && perfil.tenantId === tenantId && ehAdmin(perfil.role)) admins[uid] = true;
  });
  return admins;
}

function destinatariosDecisao(aprovacao, admins, incluirSolicitante) {
  const mapa = { ...(admins || {}) };
  if (incluirSolicitante && aprovacao.solicitadoPor) mapa[aprovacao.solicitadoPor] = true;
  return mapa;
}

// ==================== APLICAÇÃO ====================

async function lerEstado(db, tenantId) {
  const snap = await db.ref(`tenants/${tenantId}`).once('value');
  return snap.val() || {};
}

async function marcarFalha(db, tenantId, aprovacaoId, aprovacao, motivo, agora) {
  const path = `tenants/${tenantId}/aprovacoes/${aprovacaoId}`;
  const updates = {
    [`${path}/status`]: 'erro',
    [`${path}/motivo`]: String(motivo).slice(0, 500),
    [`${path}/falhaEm`]: agora,
    [`${path}/reservadoEm`]: null
  };
  try {
    const admins = await carregarAdminsPorTenant(db, tenantId);
    Object.assign(updates, chaveNotificacao(db, tenantId, {
      tipo: 'aprovacao_erro',
      titulo: 'Falha ao aplicar aprovação',
      mensagem: `A solicitação ${aprovacaoId} não pôde ser aplicada: ${motivo}.`,
      aprovacaoId,
      destinatarios: mapaDestinatarios(Object.keys(admins)),
      paraAdmin: true,
      criadoEm: agora
    }));
  } catch (e) {
    console.error('[aprovacoes] falha ao notificar erro:', e);
  }
  await db.ref().update(updates);
}

/** Cruza o uid do solicitante com o cadastro de usuários do tenant. */
async function carregarUsuarioDaAprovacao(db, tenantId, aprovacao) {
  const uidSolicitante = aprovacao && aprovacao.solicitadoPor;
  if (!uidSolicitante) return null;
  try {
    const [perfilSnap, tenantSnap] = await Promise.all([
      db.ref(`profiles/${uidSolicitante}`).once('value'),
      db.ref(`tenants/${tenantId}/usuarios`).once('value')
    ]);
    const perfil = perfilSnap.val() || {};
    const valor = tenantSnap.val();
    const usuarios = Array.isArray(valor) ? valor : Object.values(valor || {});
    const email = String(perfil.email || '').trim().toLowerCase();
    const cadastro = usuarios.find(u => u && String(u.email || u.username || '').trim().toLowerCase() === email);
    return { ...(cadastro || {}), perfilRole: perfil.role };
  } catch (e) {
    console.error('[aprovacoes] falha ao carregar escopo do solicitante:', e);
    return null;
  }
}

/**
 * Aplica uma aprovação já decidida. Seguro para chamadas concorrentes:
 * a reserva via transaction só é obtida por uma execução.
 */
async function aplicarAprovacaoPorId(db, tenantId, aprovacaoId, agora = Date.now(), retomar = false) {
  const path = `tenants/${tenantId}/aprovacoes/${aprovacaoId}`;
  const reserva = await db.ref(path).transaction((atual) => {
    if (!atual || atual.status !== 'aprovado') return atual;
    if (atual.aplicadoEm || atual.expiradoEm || atual.status === 'erro') return atual;
    if (atual.reservadoEm) {
      const reservaEm = Number(atual.reservadoEm);
      const reservaAntiga = Number.isFinite(reservaEm) && (agora - reservaEm) >= RESERVA_STALE_MS;
      if (!retomar || !reservaAntiga) return atual;
    }
    return { ...atual, reservadoEm: agora };
  });

  if (!reserva.committed) {
    return { aplicado: false, motivo: 'ja_processada_ou_reservada' };
  }

  const aprovacao = reserva.snapshot.val();
  // Config da matriz + override do decisor lidos ao vivo para a revalidação.
  let contextoDecisao = {};
  try {
    const [configSnap, decisorSnap] = await Promise.all([
      db.ref(`tenants/${tenantId}/config/permissoesRoles`).once('value'),
      aprovacao.decididoPor
        ? db.ref(`profiles/${aprovacao.decididoPor}`).once('value')
        : Promise.resolve(null)
    ]);
    const perfilDecisor = (decisorSnap && decisorSnap.val()) || {};
    contextoDecisao = {
      config: (configSnap && configSnap.val()) || null,
      modulosDecisor: normalizarRole(aprovacao.decididoPorPapel) === 'rh'
        ? (perfilDecisor.modulosPermitidos || aprovacao.decididoPorModulos || null)
        : null
    };
  } catch (e) {
    console.error('[aprovacoes] falha ao ler matriz para revalidar decisão:', e);
  }
  const validacao = podeAplicar(aprovacao, agora, contextoDecisao);
  if (!validacao.ok) {
    await marcarFalha(db, tenantId, aprovacaoId, aprovacao, validacao.motivo, agora);
    return { aplicado: false, motivo: validacao.motivo };
  }

  // Defesa em profundidade: o payload manipulado no cliente não pode aplicar
  // alterações em obra fora do escopo do solicitante.
  const usuarioSolicitante = await carregarUsuarioDaAprovacao(db, tenantId, aprovacao);
  if (!aprovacaoDentroDoEscopo(aprovacao, usuarioSolicitante)) {
    await marcarFalha(db, tenantId, aprovacaoId, aprovacao, 'obra_fora_do_escopo', agora);
    return { aplicado: false, motivo: 'obra_fora_do_escopo' };
  }

  try {
    const [estado, admins] = await Promise.all([
      lerEstado(db, tenantId),
      carregarAdminsPorTenant(db, tenantId)
    ]);
    const efeitos = construirEfeitos(db, tenantId, aprovacao, estado, agora);
    const updates = {
      ...efeitos.updates,
      [`${path}/aplicadoEm`]: agora
    };

    Object.assign(updates, chaveAuditoria(db, tenantId, aprovacao, efeitos, agora));

    const decididaPorEngenheiro = normalizarRole(aprovacao.decididoPorPapel) === 'engenheiro';
    Object.assign(updates, chaveNotificacao(db, tenantId, {
      tipo: 'aprovacao_decidida',
      titulo: aprovacao.status === 'aprovado' ? 'Solicitação aprovada' : 'Solicitação decidida',
      mensagem: `${efeitos.resumo}. Decidido por ${decididaPorEngenheiro ? 'Engenheiro' : 'administrador'}.`,
      aprovacaoId,
      destinatarios: destinatariosDecisao(aprovacao, admins, !decididaPorEngenheiro),
      paraAdmin: decididaPorEngenheiro,
      criadoEm: agora
    }));

    // Aviso obrigatório ao admin quando o engenheiro decide movimentação de estoque.
    if (decididaPorEngenheiro && aprovacao.notificarAdmin === true) {
      Object.assign(updates, chaveNotificacao(db, tenantId, {
        tipo: 'decisao_engenheiro',
        titulo: 'Engenheiro aceitou movimentação de estoque',
        mensagem: `${efeitos.resumo}. Solicitação ${aprovacaoId} (solicitada por ${aprovacao.solicitadoPor || '—'}).`,
        aprovacaoId,
        destinatarios: mapaDestinatarios(Object.keys(admins)),
        paraAdmin: true,
        criadoEm: agora
      }));
    }

    await db.ref().update(updates);
    return { aplicado: true, aprovacaoId, tenantId };
  } catch (e) {
    console.error('[aprovacoes] erro ao aplicar', tenantId, aprovacaoId, e);
    await marcarFalha(db, tenantId, aprovacaoId, aprovacao, e.message, agora);
    return { aplicado: false, motivo: e.message };
  }
}

/** Trigger: só age na transição para 'aprovado' feita pelo cliente. */
async function aoEscreverAprovacao(db, tenantId, aprovacaoId, depois, antes, agora = Date.now()) {
  if (!depois) return { ignorado: true };
  // Recusada: nada é aplicado, mas quem enviou recebe o resultado no sino
  // (antes só a aprovada notificava; a recusa era silêncio para o solicitante).
  if (depois.status === 'rejeitado' && antes && antes.status === 'pendente') {
    const admins = await carregarAdminsPorTenant(db, tenantId);
    await db.ref().update(chaveNotificacao(db, tenantId, {
      tipo: 'aprovacao_decidida',
      titulo: 'Solicitação recusada',
      mensagem: `${depois.descricao || 'Solicitação'} foi recusada pelo administrador.`
        + (depois.motivo ? ` Motivo: ${depois.motivo}` : ''),
      aprovacaoId,
      destinatarios: destinatariosDecisao(depois, admins, true),
      paraAdmin: false,
      criadoEm: agora
    }));
    return { ignorado: true, notificado: true };
  }
  if (depois.status !== 'aprovado') return { ignorado: true };
  if (antes && antes.status === 'aprovado') return { ignorado: true }; // update de aplicação
  return aplicarAprovacaoPorId(db, tenantId, aprovacaoId, agora);
}

// ==================== JOB DIÁRIO: 7 / 12 / 15 DIAS ====================

async function registrarAlerta(db, tenantId, aprovacaoId, aprovacao, dia, agora, admins) {
  const path = `tenants/${tenantId}/aprovacoes/${aprovacaoId}`;
  const transacao = await db.ref(path).transaction((atual) => {
    if (!atual || atual.status !== 'pendente') return atual;
    if (atual.alertas && atual.alertas[String(dia)]) return atual;
    return {
      ...atual,
      alertas: { ...(atual.alertas || {}), [String(dia)]: agora }
    };
  });

  if (!transacao.committed) return false;

  await db.ref().update(chaveNotificacao(db, tenantId, {
    tipo: dia === 15 ? 'aprovacao_expirando' : 'aprovacao_prazo',
    titulo: dia === 15 ? 'Solicitação expirada' : `Solicitação com ${dia} dias`,
    mensagem: dia === 15
      ? `A solicitação ${aprovacaoId} expirou e não foi aplicada.`
      : `A solicitação ${aprovacaoId} aguarda decisão há ${dia} dias.`,
    aprovacaoId,
    destinatarios: destinatariosDecisao(aprovacao, admins, true),
    paraAdmin: false,
    criadoEm: agora
  }));
  return true;
}

async function expirarAprovacao(db, tenantId, aprovacaoId, aprovacao, agora, admins) {
  const path = `tenants/${tenantId}/aprovacoes/${aprovacaoId}`;
  const transacao = await db.ref(path).transaction((atual) => {
    if (!atual || atual.status !== 'pendente') return atual;
    return { ...atual, status: 'expirado', expiradoEm: agora };
  });

  if (!transacao.committed) return false;

  await db.ref().update(chaveNotificacao(db, tenantId, {
    tipo: 'aprovacao_expirada',
    titulo: 'Solicitação expirada',
    mensagem: `A solicitação ${aprovacaoId} completou ${PRAZO_APROVACAO_DIAS} dias e foi encerrada sem aplicação.`,
    aprovacaoId,
    destinatarios: destinatariosDecisao(aprovacao, admins, true),
    paraAdmin: false,
    criadoEm: agora
  }));
  return true;
}

async function processarAprovacoesJob(db, agora = Date.now()) {
  const resultado = { tenants: 0, alertas: 0, expiradas: 0, retomadas: 0, erros: 0 };
  const tenantsSnap = await db.ref('tenants').once('value');
  const tenants = tenantsSnap.val() || {};

  for (const tenantId of Object.keys(tenants)) {
    resultado.tenants++;
    let admins = {};
    let aprovacoes = {};
    try {
      [admins, aprovacoes] = await Promise.all([
        carregarAdminsPorTenant(db, tenantId),
        db.ref(`tenants/${tenantId}/aprovacoes`).once('value').then(s => s.val() || {})
      ]);
    } catch (e) {
      console.error('[aprovacoes] erro ao ler tenant', tenantId, e);
      resultado.erros++;
      continue;
    }

    for (const [aprovacaoId, aprovacao] of Object.entries(aprovacoes)) {
      if (!aprovacao) continue;
      try {
        // Reserva órfã: a aplicação começou mas não terminou.
        if (aprovacao.status === 'aprovado' && aprovacao.reservadoEm && !aprovacao.aplicadoEm) {
          const retomada = await aplicarAprovacaoPorId(db, tenantId, aprovacaoId, agora, true);
          if (retomada.aplicado) resultado.retomadas++;
          continue;
        }
        if (aprovacao.status !== 'pendente') continue;

        if (deveExpirar(aprovacao, agora)) {
          if (await expirarAprovacao(db, tenantId, aprovacaoId, aprovacao, agora, admins)) {
            resultado.expiradas++;
          }
          continue;
        }

        for (const dia of alertasDevidos(aprovacao, agora)) {
          if (await registrarAlerta(db, tenantId, aprovacaoId, aprovacao, dia, agora, admins)) {
            resultado.alertas++;
          }
        }
      } catch (e) {
        console.error('[aprovacoes] erro ao processar', tenantId, aprovacaoId, e);
        resultado.erros++;
      }
    }
  }
  return resultado;
}

module.exports = {
  MS_DIA,
  RESERVA_STALE_MS,
  PRAZO_APROVACAO_DIAS,
  DIAS_ALERTA,
  TIPOS_APROVACAO,
  normalizarRole,
  ehAdmin,
  codigosObraAprovacao,
  aprovacaoDentroDoEscopo,
  diasDecorridos,
  alertasDevidos,
  deveExpirar,
  papelPodeDecidir,
  MODULO_POR_TIPO,
  podeAplicar,
  validarIntegridadeFinanceira,
  comoArray,
  construirEfeitos,
  aplicarCompensacaoMedicaoServidor,
  efeitosMedicaoCorrecao,
  compensadoDoAdiantamentoServidor,
  aplicarAprovacaoPorId,
  aoEscreverAprovacao,
  processarAprovacoesJob
};
