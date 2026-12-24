'use strict';

// Catálogo ÚNICO da matriz de permissões editável pelo admin (fase 1,
// aprovada pelo Tony em 23/12/2026).
//
// Fonte da verdade para: endpoint (functions/cargos.js), gates das
// functions (bot/aprovações), rules geradas (scripts/gerar-permissoes.js)
// e o espelho do cliente (public/js/permissoes_roles.js, gerado pelo
// mesmo script). Não duplicar esta matriz à mão em outro arquivo:
// o teste de paridade (tests/permissoes-roles.test.js) compara cliente,
// functions e rules contra este catálogo.
//
// Semântica:
// - Config em tenants/<id>/config/permissoesRoles/<role>/<modulo>: boolean.
//   Ausente = padrão atual do role (empresa sem config se comporta como
//   antes, zero migração). Presente = vale o boolean, concedendo e
//   revogando com efeito imediato (rules/functions leem a config ao vivo).
// - O endpoint grava só os desvios do padrão; voltar ao padrão remove a
//   chave (reset por role/total apaga o nó).
// - Módulo é acesso liga/desliga ao módulo inteiro, não CRUD separado.
//   A leitura total do membro (F3) continua nesta fase: desligar um
//   módulo tira menu e escrita, não a leitura do tenant.
// - `padrao` = escrita/decisão/bot de hoje. `menuPadrao` = página visível
//   hoje (há divergências históricas: engenheiro vê Estoque/Compras sem
//   escrever, encarregado vê Trabalhadores/Medições sem escrever).
//   Sem config, menu e escrita ficam exatamente como hoje — exceto as
//   inconsistências corrigidas nesta fase, já refletidas aqui:
//   engenheiro passa a ver Presença (já gravava) e comprador deixa de
//   ver todas as páginas (só Estoque/Movimentações/Compras).
//   Com config explícita, o menu segue o boolean gravado.
// - RH: o override por usuário (modulosPermitidos) continua vencendo a
//   matriz do role nos módulos que ele cobre. `bot_whatsapp` não existe
//   no override, então para o bot vale sempre a matriz.
// - Nunca editáveis (fora do catálogo de propósito): admin, super_admin,
//   pendente/desativado/bloqueado, titularidade, billing/plano/limites,
//   gestão de usuários/cargos e a própria matriz. Decidir medição
//   (fechamento e correção) continua admin-only e auto-aprovação
//   continua proibida, mesmo com `aprovacoes`/`medicoes` ligados:
//   medição do encarregado nunca se auto-valida (regra do Tony).

const ROLES_EDITAVEIS = ['engenheiro', 'encarregado', 'comprador', 'rh'];

const ROTULOS_ROLES = {
  engenheiro: 'Engenheiro',
  encarregado: 'Encarregado',
  comprador: 'Comprador',
  rh: 'RH'
};

// `rh` = chave equivalente no override por usuário do RH (modulosPermitidos),
// ou null quando o override não cobre o módulo (bot_whatsapp).
// `nos` = nós do tenant cuja escrita o módulo governa nas rules/cliente.
// `paginas` = itens de menu governados pelo módulo.
const MODULOS = [
  {
    id: 'obras', label: 'Obras', rh: 'obras',
    nos: ['obras'], paginas: ['obras', 'obra-detalhe'],
    padrao: { engenheiro: true, encarregado: false, comprador: false, rh: false },
    menuPadrao: { engenheiro: true, encarregado: false, comprador: false, rh: false }
  },
  {
    id: 'trabalhadores', label: 'Trabalhadores', rh: 'funcionarios',
    nos: ['trabalhadores'], paginas: ['trabalhadores'],
    sensivel: 'dado pessoal e salário dos trabalhadores',
    padrao: { engenheiro: false, encarregado: false, comprador: false, rh: true },
    menuPadrao: { engenheiro: false, encarregado: true, comprador: false, rh: true }
  },
  {
    id: 'presenca', label: 'Presença', rh: 'presenca',
    nos: ['presenca'], paginas: ['presenca'],
    padrao: { engenheiro: true, encarregado: true, comprador: false, rh: true },
    menuPadrao: { engenheiro: true, encarregado: true, comprador: false, rh: true }
  },
  {
    id: 'almocos', label: 'Almoços', rh: 'almocos',
    nos: ['almocos'], paginas: ['almocos'],
    padrao: { engenheiro: true, encarregado: true, comprador: false, rh: true },
    menuPadrao: { engenheiro: true, encarregado: true, comprador: false, rh: true }
  },
  {
    id: 'tarefas', label: 'Tarefas', rh: 'tarefas',
    nos: ['tarefas'], paginas: ['tarefas'],
    padrao: { engenheiro: true, encarregado: true, comprador: false, rh: false },
    menuPadrao: { engenheiro: true, encarregado: true, comprador: false, rh: false }
  },
  {
    id: 'medicoes', label: 'Medições', rh: 'medicao',
    nos: ['medicao'], paginas: ['medicao', 'fotos'],
    padrao: { engenheiro: true, encarregado: false, comprador: false, rh: false },
    menuPadrao: { engenheiro: true, encarregado: true, comprador: false, rh: true }
  },
  {
    id: 'orcamento', label: 'Orçamento', rh: 'orcamento',
    nos: ['orcamento'], paginas: ['orcamento'],
    sensivel: 'valores do orçamento',
    padrao: { engenheiro: false, encarregado: false, comprador: false, rh: false },
    menuPadrao: { engenheiro: false, encarregado: false, comprador: false, rh: false }
  },
  {
    id: 'financeiro', label: 'Financeiro', rh: 'financeiro',
    nos: ['financeiro'], paginas: ['financeiro'],
    sensivel: 'valores financeiros',
    padrao: { engenheiro: false, encarregado: false, comprador: false, rh: false },
    menuPadrao: { engenheiro: false, encarregado: false, comprador: false, rh: false }
  },
  {
    // Estoque governa também movEstoque (correção desta fase: o comprador
    // gravava estoque mas não a movimentação nas rules).
    id: 'estoque', label: 'Estoque', rh: 'estoque',
    nos: ['estoque', 'movEstoque'], paginas: ['estoque', 'movEstoque'],
    padrao: { engenheiro: false, encarregado: false, comprador: true, rh: false },
    menuPadrao: { engenheiro: true, encarregado: false, comprador: true, rh: false }
  },
  {
    // Compras governa também comprasPrivadas (dados comerciais) nas rules.
    id: 'compras', label: 'Compras', rh: 'compras',
    nos: ['compras'], paginas: ['compras'],
    sensivel: 'valores e dados comerciais das compras',
    padrao: { engenheiro: false, encarregado: false, comprador: true, rh: false },
    menuPadrao: { engenheiro: true, encarregado: false, comprador: true, rh: false }
  },
  {
    // Decidir exige também o módulo do tipo da solicitação (como o RH já
    // funcionava). Correção de medição nunca entra: admin-only.
    id: 'aprovacoes', label: 'Aprovações (decidir)', rh: 'aprovacoes',
    nos: [], paginas: ['aprovacoes'],
    padrao: { engenheiro: true, encarregado: false, comprador: false, rh: false },
    menuPadrao: { engenheiro: true, encarregado: false, comprador: false, rh: false }
  },
  {
    // Escrita geral pelo bot (tarefa/ponto/concluir). Exceções históricas
    // do encarregado (pedir cadastro de trabalhador como aprovação e
    // enviar foto da obra) continuam mesmo com o bot desligado.
    id: 'bot_whatsapp', label: 'Bot WhatsApp (escrever)', rh: null,
    nos: [], paginas: [],
    padrao: { engenheiro: true, encarregado: false, comprador: false, rh: true },
    menuPadrao: { engenheiro: false, encarregado: false, comprador: false, rh: false }
  }
];

const MODULO_POR_ID = Object.fromEntries(MODULOS.map(m => [m.id, m]));

// Tipo de aprovação -> módulo da matriz que o governa o desvio para
// aprovação. medicao_correcao fica fora de propósito; medicao_fechamento
// está aqui só para o desvio — decidir os dois é admin-only (ver
// podeDecidirAprovacao), a matriz não delega validação de medição.
const MODULO_POR_TIPO_APROVACAO = {
  movimentacao_estoque: 'estoque',
  trabalhador_add: 'trabalhadores',
  trabalhador_remove: 'trabalhadores',
  financeiro_lancamento: 'financeiro',
  financeiro_status: 'financeiro',
  orcamento_fechamento: 'orcamento',
  compra_criacao: 'compras',
  medicao_fechamento: 'medicoes'
};

// Tipo de solicitação -> módulo, para CRIAR a solicitação (inclui a
// correção de medição). Separado
// do mapa de decisão de propósito: decidir medição é admin-only e a
// correção nunca pode entrar nos ramos editáveis de decisão das rules.
const MODULO_POR_TIPO_SOLICITACAO = {
  ...MODULO_POR_TIPO_APROVACAO,
  medicao_correcao: 'medicoes'
};

function normalizarRolePermissao(role) {
  const bruto = String(role || '').trim().toLowerCase();
  return bruto === 'mestre' ? 'encarregado' : bruto;
}

function ehRoleEditavel(role) {
  return ROLES_EDITAVEIS.includes(normalizarRolePermissao(role));
}

function valorConfig(config, role, modulo) {
  const porRole = config && typeof config === 'object' ? config[role] : null;
  if (!porRole || typeof porRole !== 'object') return undefined;
  const valor = porRole[modulo];
  return typeof valor === 'boolean' ? valor : undefined;
}

function temOverrideRh(modulosRh) {
  return !!modulosRh && typeof modulosRh === 'object' && !Array.isArray(modulosRh);
}

/**
 * Módulo efetivo (escrita/decisão/bot) de um role.
 * admin/super_admin: sempre true (lockout impossível pela matriz).
 * pendente/desativado/bloqueado/desconhecido: sempre false.
 * RH com override por usuário: o override vence (exceto bot_whatsapp).
 */
function moduloEfetivo(roleBruto, moduloId, opcoes = {}) {
  const role = normalizarRolePermissao(roleBruto);
  if (role === 'admin' || role === 'super_admin') return true;
  const modulo = MODULO_POR_ID[moduloId];
  if (!modulo || !ROLES_EDITAVEIS.includes(role)) return false;
  if (role === 'rh' && modulo.rh && temOverrideRh(opcoes.modulosRh)) {
    return opcoes.modulosRh[modulo.rh] === true;
  }
  const gravado = valorConfig(opcoes.config, role, moduloId);
  return gravado !== undefined ? gravado : modulo.padrao[role] === true;
}

/**
 * Página do módulo visível no menu. Sem config explícita vale o menu de
 * hoje (menuPadrao); com boolean gravado, o menu segue o boolean.
 * RH com override: menu segue o override, como hoje.
 */
function menuVisivel(roleBruto, moduloId, opcoes = {}) {
  const role = normalizarRolePermissao(roleBruto);
  if (role === 'admin' || role === 'super_admin') return true;
  const modulo = MODULO_POR_ID[moduloId];
  if (!modulo || !ROLES_EDITAVEIS.includes(role)) return false;
  if (role === 'rh' && modulo.rh && temOverrideRh(opcoes.modulosRh)) {
    return opcoes.modulosRh[modulo.rh] === true;
  }
  const gravado = valorConfig(opcoes.config, role, moduloId);
  return gravado !== undefined ? gravado : modulo.menuPadrao[role] === true;
}

/** Nós do tenant que o role pode gravar em lote (cliente/rules). */
function nosPermitidos(role, opcoes = {}) {
  const nos = new Set();
  MODULOS.forEach(modulo => {
    if (moduloEfetivo(role, modulo.id, opcoes)) {
      modulo.nos.forEach(no => nos.add(no));
    }
  });
  return nos;
}

/** Mapa efetivo completo de um role editável (sem override de RH). */
function matrizEfetiva(roleBruto, config) {
  const role = normalizarRolePermissao(roleBruto);
  const saida = {};
  MODULOS.forEach(modulo => {
    saida[modulo.id] = moduloEfetivo(role, modulo.id, { config });
  });
  return saida;
}

/**
 * Quem pode decidir uma aprovação. Admin/super decidem tudo (a trava de
 * auto-aprovação é de quem chama). Medição (fechamento e correção): só
 * admin, mesmo com aprovacoes+medicoes ligados na matriz.
 * Role editável: precisa do módulo `aprovacoes` E do módulo do tipo.
 * Exceção histórica preservada: engenheiro decide movimentação de
 * estoque (com aviso ao admin) mesmo sem o módulo estoque — mas não se
 * o admin desligar `aprovacoes` para engenheiro.
 */
function podeDecidirAprovacao(roleBruto, aprovacao, opcoes = {}) {
  const role = normalizarRolePermissao(roleBruto);
  if (role === 'admin' || role === 'super_admin') return true;
  const tipo = aprovacao && aprovacao.tipo;
  if (tipo === 'medicao_correcao' || tipo === 'medicao_fechamento') return false;
  if (!ROLES_EDITAVEIS.includes(role)) return false;
  if (!moduloEfetivo(role, 'aprovacoes', opcoes)) return false;
  const modulo = MODULO_POR_TIPO_APROVACAO[tipo];
  if (modulo && moduloEfetivo(role, modulo, opcoes)) return true;
  return role === 'engenheiro'
    && tipo === 'movimentacao_estoque'
    && aprovacao.notificarAdmin === true;
}

/**
 * Quem pode CRIAR uma solicitação de aprovação de cada tipo — espelha o
 * desvio do cliente (requerAprovacao em aprovacoes_ui.js):
 * - encarregado/engenheiro preparam qualquer tipo e o admin decide,
 *   salvo módulo explicitamente revogado na matriz (boolean false);
 * - comprador escreve direto nos módulos dele; só a medição com valor
 *   desvia para o admin (requerAprovacao('medicoes') vale para todo
 *   não-admin), salvo medicoes revogado;
 * - RH solicita nos módulos que ele enxerga (menuVisivel: override por
 *   usuário vence; sem override, matriz/menu padrão);
 * - admin/super escrevem direto e pendente/desativado não solicitam.
 * As rules de criação são geradas desta mesma regra
 * (scripts/gerar-permissoes.js); sem isso, o cliente desvia e o RTDB
 * nega com PERMISSION_DENIED (encarregado + medicao_fechamento).
 */
function podeSolicitarAprovacao(roleBruto, tipo, opcoes = {}) {
  const role = normalizarRolePermissao(roleBruto);
  const moduloId = MODULO_POR_TIPO_SOLICITACAO[tipo];
  if (!moduloId || !ROLES_EDITAVEIS.includes(role)) return false;
  if (role === 'comprador' && tipo !== 'medicao_fechamento') return false;
  // Correção de medição só encarregado/engenheiro submetem (fluxo do cliente).
  if (tipo === 'medicao_correcao' && role !== 'encarregado' && role !== 'engenheiro') return false;
  if (role === 'rh') return menuVisivel(role, moduloId, opcoes);
  return valorConfig(opcoes.config, role, moduloId) !== false;
}

/**
 * Valida a entrada do endpoint: role editável, módulos conhecidos e
 * valores booleanos. Qualquer chave fora da whitelist é erro (não é
 * ignorada em silêncio). Devolve { role, modulos } normalizado ou lança
 * erro com .status/.code no molde de cargos.js.
 */
function validarEntradaPermissoes(roleBruto, modulosBrutos) {
  const erro = (code, message) => Object.assign(new Error(message), { status: 400, code });
  const role = normalizarRolePermissao(roleBruto);
  if (!ROLES_EDITAVEIS.includes(role)) {
    throw erro('role_nao_editavel',
      'Só engenheiro, encarregado, comprador e RH têm permissões editáveis. Administrador não é editável.');
  }
  if (!modulosBrutos || typeof modulosBrutos !== 'object' || Array.isArray(modulosBrutos)) {
    throw erro('modulos_invalidos', 'Informe os módulos como objeto de booleanos.');
  }
  const modulos = {};
  Object.entries(modulosBrutos).forEach(([modulo, valor]) => {
    if (!MODULO_POR_ID[modulo]) {
      throw erro('modulo_invalido', `Módulo não editável ou desconhecido: ${modulo}.`);
    }
    if (typeof valor !== 'boolean') {
      throw erro('modulo_invalido', `O módulo ${modulo} precisa ser true ou false.`);
    }
    modulos[modulo] = valor;
  });
  if (!Object.keys(modulos).length) {
    throw erro('modulos_invalidos', 'Informe ao menos um módulo para alterar.');
  }
  return { role, modulos };
}

/**
 * Aplica uma entrada parcial sobre a config atual de um role.
 * Devolve { gravado, diff }: `gravado` é o que vai para
 * config/permissoesRoles/<role> (só desvios do padrão; null = remover o
 * nó) e `diff` lista { modulo, de, para } efetivos para a auditoria.
 */
function aplicarEntradaPermissoes(configAtual, roleBruto, modulos) {
  const role = normalizarRolePermissao(roleBruto);
  const antes = matrizEfetiva(role, configAtual);
  const depois = { ...antes, ...modulos };
  const gravado = {};
  MODULOS.forEach(modulo => {
    if (depois[modulo.id] !== (modulo.padrao[role] === true)) {
      gravado[modulo.id] = depois[modulo.id];
    }
  });
  const diff = MODULOS
    .filter(modulo => antes[modulo.id] !== depois[modulo.id])
    .map(modulo => ({ modulo: modulo.id, de: antes[modulo.id], para: depois[modulo.id] }));
  return {
    gravado: Object.keys(gravado).length ? gravado : null,
    efetivo: depois,
    diff
  };
}

module.exports = {
  ROLES_EDITAVEIS,
  ROTULOS_ROLES,
  MODULOS,
  MODULO_POR_ID,
  MODULO_POR_TIPO_APROVACAO,
  MODULO_POR_TIPO_SOLICITACAO,
  normalizarRolePermissao,
  ehRoleEditavel,
  valorConfig,
  moduloEfetivo,
  menuVisivel,
  nosPermitidos,
  matrizEfetiva,
  podeDecidirAprovacao,
  podeSolicitarAprovacao,
  validarEntradaPermissoes,
  aplicarEntradaPermissoes
};
