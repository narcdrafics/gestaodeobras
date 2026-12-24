// scripts/gerar-permissoes.js
// Gera, a partir do catálogo único (functions/permissoes.js):
//   1. public/js/permissoes_roles.js — espelho do cliente (catálogo + helpers);
//   2. as expressões de escrita/decisão do database.rules.json que dependem
//      da matriz de permissões (nós de módulo, comprasPrivadas, decisão de
//      aprovações e a proteção de config/permissoesRoles).
//
// Uso: node scripts/gerar-permissoes.js
// Não editar as expressões geradas na mão: altere o catálogo e rode o
// script. O teste de paridade reaplica este gerador sobre os arquivos
// commitados e exige igualdade byte a byte / objeto a objeto.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const catalogo = require('../functions/permissoes');

const { ROLES_EDITAVEIS, MODULOS, MODULO_POR_ID, MODULO_POR_TIPO_APROVACAO, MODULO_POR_TIPO_SOLICITACAO } = catalogo;

// ---------- fragmentos de expressão (mesmo molde das rules atuais) ----------
const SUPER = "root.child('profiles/' + auth.uid + '/role').val() === 'super_admin' || auth.token.role === 'super_admin' || auth.token.email === 'expresiveuk@gmail.com'";
const ADMIN = `${SUPER} || auth.token.role === 'admin' || root.child('profiles/' + auth.uid + '/role').val() === 'admin' || root.child('tenants/' + $tenantId + '/emailAdmin').val() === auth.token.email`;
const TENANT_BILLING = "root.child('profiles/' + auth.uid + '/tenantId').val() === $tenantId && root.child('tenants/' + $tenantId + '/billingState').val() !== 'somente_leitura' && root.child('tenants/' + $tenantId + '/billingState').val() !== 'bloqueado'";

function matchRole(role) {
  if (role === 'encarregado') {
    return "(auth.token.role === 'encarregado' || auth.token.role === 'mestre' || root.child('profiles/' + auth.uid + '/role').val() === 'encarregado' || root.child('profiles/' + auth.uid + '/role').val() === 'mestre')";
  }
  return `(auth.token.role === '${role}' || root.child('profiles/' + auth.uid + '/role').val() === '${role}')`;
}

/**
 * Módulo efetivo nas rules: config presente vale o boolean; ausente
 * (val() === null) vale o padrão do catálogo. Padrão true vira
 * `!== false` e padrão false vira `=== true` — mesma semântica de
 * moduloEfetivo() em functions/permissoes.js.
 */
function exprMatriz(role, moduloId, base = 'padrao') {
  const caminho = `root.child('tenants/' + $tenantId + '/config/permissoesRoles/${role}/${moduloId}').val()`;
  return MODULO_POR_ID[moduloId][base][role] === true
    ? `${caminho} !== false`
    : `${caminho} === true`;
}

/**
 * RH: override por usuário (profiles/<uid>/modulosPermitidos) vence a
 * matriz nos módulos que cobre; sem override vale a matriz. A leitura é
 * do perfil (ao vivo), não da claim, para revogação valer na hora.
 */
function exprEfetivo(role, moduloId) {
  const modulo = MODULO_POR_ID[moduloId];
  if (role === 'rh' && modulo.rh) {
    return `(root.child('profiles/' + auth.uid + '/modulosPermitidos').exists() ? root.child('profiles/' + auth.uid + '/modulosPermitidos/${modulo.rh}').val() === true : ${exprMatriz(role, moduloId)})`;
  }
  return exprMatriz(role, moduloId);
}

/**
 * Escrita de um nó de módulo, no molde atual: super/admin sempre;
 * engenheiro/encarregado/comprador pela matriz; RH em ramo próprio
 * (tenant + billing + override/matriz). `billing` troca a fonte do
 * billingState no primeiro ramo (estoque usa data.parent()).
 * `excecaoEncarregado` mantém a escrita histórica do encarregado no nó
 * (foto da medição) independente do módulo.
 */
function exprEscritaNo(moduloId, opcoes = {}) {
  const billing = opcoes.billing === 'parent'
    ? "root.child('profiles/' + auth.uid + '/tenantId').val() === $tenantId && data.parent().child('billingState').val() !== 'somente_leitura' && data.parent().child('billingState').val() !== 'bloqueado'"
    : opcoes.billing === 'grandparent'
      ? "root.child('profiles/' + auth.uid + '/tenantId').val() === $tenantId && data.parent().parent().child('billingState').val() !== 'somente_leitura' && data.parent().parent().child('billingState').val() !== 'bloqueado'"
      : TENANT_BILLING;
  const ramo = (role) => (opcoes.excecaoEncarregado && role === 'encarregado')
    ? matchRole(role)
    : `(${matchRole(role)} && ${exprEfetivo(role, moduloId)})`;
  return `auth != null && (${SUPER} || (${billing} && ((${ADMIN}) || ${ramo('encarregado')} || ${ramo('engenheiro')} || ${ramo('comprador')})) || ((${TENANT_BILLING}) && ${matchRole('rh')} && ${exprEfetivo('rh', moduloId)}))`;
}

// Nós do tenant governados por módulo. estoque/canteiro e as fotos da
// medição são subnós do mesmo módulo.
const NOS_REGRAS = [
  { caminho: ['presenca'], modulo: 'presenca' },
  { caminho: ['tarefas'], modulo: 'tarefas' },
  { caminho: ['almocos'], modulo: 'almocos' },
  { caminho: ['obras'], modulo: 'obras' },
  { caminho: ['medicao'], modulo: 'medicoes' },
  { caminho: ['medicao', '$itemId', 'photos'], modulo: 'medicoes', excecaoEncarregado: true },
  { caminho: ['medicao', '$itemId', 'photoUrl'], modulo: 'medicoes', excecaoEncarregado: true },
  { caminho: ['estoque'], modulo: 'estoque', billing: 'parent' },
  { caminho: ['estoque', 'canteiro', '$obraId'], modulo: 'estoque', billing: 'grandparent' },
  { caminho: ['movEstoque'], modulo: 'estoque' },
  { caminho: ['trabalhadores'], modulo: 'trabalhadores' },
  { caminho: ['financeiro'], modulo: 'financeiro' },
  { caminho: ['orcamento'], modulo: 'orcamento' },
  { caminho: ['compras'], modulo: 'compras' }
];

/** comprasPrivadas: leitura/escrita seguem o módulo compras (admin sempre). */
function exprComprasPrivadas(leitura) {
  const billing = leitura
    ? "root.child('tenants/' + $tenantId + '/billingState').val() !== 'bloqueado'"
    : "root.child('tenants/' + $tenantId + '/billingState').val() !== 'somente_leitura' && root.child('tenants/' + $tenantId + '/billingState').val() !== 'bloqueado'";
  const ramos = ROLES_EDITAVEIS
    .map(role => `(${matchRole(role)} && ${exprEfetivo(role, 'compras')})`)
    .join(' || ');
  return `auth != null && (${SUPER} || (root.child('profiles/' + auth.uid + '/tenantId').val() === $tenantId && ${billing} && (auth.token.role === 'admin' || root.child('profiles/' + auth.uid + '/role').val() === 'admin' || root.child('tenants/' + $tenantId + '/emailAdmin').val() === auth.token.email || ${ramos})))`;
}

/**
 * Ramo de decisão da expressão de aprovações/$id: admin decide tudo;
 * role editável precisa de `aprovacoes` + módulo do tipo (medição —
 * fechamento e correção — fora dos ramos editáveis = admin-only).
 * Engenheiro mantém a delegação
 * histórica de movimentação com aviso ao admin. A trava de
 * auto-aprovação e a integridade do payload ficam no trecho anterior da
 * expressão, que este gerador não toca.
 */
function exprDecisaoAprovacoes() {
  const admin = `((auth.token.role === 'admin' || root.child('profiles/' + auth.uid + '/role').val() === 'admin' || root.child('tenants/' + $tenantId + '/emailAdmin').val() === auth.token.email || ${SUPER}) && newData.child('decididoPorPapel').val() === 'admin')`;
  const ramos = ROLES_EDITAVEIS.map(role => {
    const tipos = Object.entries(MODULO_POR_TIPO_APROVACAO)
      .filter(([tipo]) => tipo !== 'medicao_fechamento')
      .map(([tipo, modulo]) => `(data.child('tipo').val() === '${tipo}' && ${exprEfetivo(role, modulo)})`)
      .join(' || ');
    const legado = role === 'engenheiro'
      ? " || data.child('tipo').val() === 'movimentacao_estoque'"
      : '';
    const aviso = role === 'engenheiro'
      ? " && newData.child('notificarAdmin').val() === true"
      : '';
    return `(${matchRole(role)} && ${exprEfetivo(role, 'aprovacoes')} && (${tipos}${legado}) && newData.child('decididoPorPapel').val() === '${role}'${aviso})`;
  });
  return `(${[admin, ...ramos].join(' || ')})`;
}

/**
 * Ramo de CRIAÇÃO da expressão de aprovações/$id — gerado da mesma regra
 * de podeSolicitarAprovacao() do catálogo, que espelha o desvio do
 * cliente (requerAprovacao). Antes este trecho era manual e ficou para
 * trás: encarregado não tinha medicao_fechamento/financeiro/orçamento/
 * compra, engenheiro não tinha trabalhador_*, RH não tinha
 * medicao_correcao (e dependia só do override, sem a matriz) e
 * comprador não tinha ramo nenhum — o cliente desviava e o RTDB negava
 * com PERMISSION_DENIED. Integridade da solicitação (pendente, autor,
 * prazo de 15 dias, payload, sem campos de decisão) vale para todos.
 */
function exprSolicitacaoAprovacoes() {
  const integridade = "!data.exists() && newData.child('status').val() === 'pendente' && newData.child('solicitadoPor').val() === auth.uid && newData.child('solicitadoEm').isNumber() && newData.child('expiraEm').isNumber() && newData.child('expiraEm').val() === newData.child('solicitadoEm').val() + 1296000000 && newData.child('payload').exists() && !newData.child('alertas').exists() && !newData.child('expiradoEm').exists() && !newData.child('aplicadoEm').exists()";
  const naoRevogado = (role, moduloId) =>
    `root.child('tenants/' + $tenantId + '/config/permissoesRoles/${role}/${moduloId}').val() !== false`;
  const tiposDe = (role) => Object.entries(MODULO_POR_TIPO_SOLICITACAO)
    .filter(([tipo]) => (role !== 'comprador' || tipo === 'medicao_fechamento')
      && (tipo !== 'medicao_correcao' || role === 'encarregado' || role === 'engenheiro'))
    .map(([tipo, modulo]) => {
      // RH solicita no módulo que enxerga: override vence; sem override,
      // matriz com base no menu padrão (menuVisivel do catálogo).
      const gate = role === 'rh'
        ? `(root.child('profiles/' + auth.uid + '/modulosPermitidos').exists() ? root.child('profiles/' + auth.uid + '/modulosPermitidos/${MODULO_POR_ID[modulo].rh}').val() === true : ${exprMatriz(role, modulo, 'menuPadrao')})`
        : naoRevogado(role, modulo);
      return `(newData.child('tipo').val() === '${tipo}' && ${gate})`;
    })
    .join(' || ');
  const ramos = ROLES_EDITAVEIS.map(role =>
    `(${matchRole(role)} && ${integridade} && (${tiposDe(role)}))`);
  return `(${ramos.join(' || ')})`;
}

const MARCADOR_CRIACAO = " && ((";
const MARCADOR_DECISAO_TRECHO = " || data.exists() && data.child('status').val() === 'pendente'";
const MARCADOR_DECISAO = " && (((auth.token.role === 'admin'";

function aplicarDecisaoAprovacoes(expressaoAtual) {
  const corte = expressaoAtual.lastIndexOf(MARCADOR_DECISAO);
  if (corte < 0) throw new Error('Marcador do ramo de decisão não encontrado nas rules de aprovações.');
  return `${expressaoAtual.slice(0, corte)} && ${exprDecisaoAprovacoes()})`;
}

/**
 * Reconstrói a .write de aprovações/$id: prefixo (auth + tenant +
 * billing) + criação gerada + trecho de decisão (integridade da decisão
 * preservada, ramos de quem decide gerados). Idempotente: reaplicar
 * sobre a expressão já gerada devolve a mesma string.
 */
function aplicarAprovacoes(expressaoAtual) {
  const inicioCriacao = expressaoAtual.indexOf(MARCADOR_CRIACAO);
  const inicioDecisao = expressaoAtual.indexOf(MARCADOR_DECISAO_TRECHO);
  if (inicioCriacao < 0 || inicioDecisao < 0 || inicioDecisao < inicioCriacao) {
    throw new Error('Marcadores de criação/decisão não encontrados nas rules de aprovações.');
  }
  const prefixo = expressaoAtual.slice(0, inicioCriacao);
  const decisao = aplicarDecisaoAprovacoes(expressaoAtual.slice(inicioDecisao));
  return `${prefixo} && (${exprSolicitacaoAprovacoes()}${decisao}`;
}

/**
 * Proteção da config: cliente nunca escreve permissoesRoles/meta direto
 * (só o endpoint, via Admin SDK, que ignora rules). Whitelist de
 * role/módulo espelhada em .validate, no molde de telefonesPermitidos.
 */
function regrasConfigPermissoes() {
  const roles = ROLES_EDITAVEIS.map(r => `$role === '${r}'`).join(' || ');
  const modulos = MODULOS.map(m => `$modulo === '${m.id}'`).join(' || ');
  return {
    '.validate': `auth != null && (${SUPER})`,
    $role: {
      '.validate': roles,
      $modulo: {
        '.validate': `newData.isBoolean() && (${modulos}) && auth != null && (${SUPER})`
      },
    },
  };
}

function regrasMetaPermissoes() {
  const escopos = [...ROLES_EDITAVEIS, 'geral'].map(r => `$escopo === '${r}'`).join(' || ');
  return {
    '.validate': `auth != null && (${SUPER})`,
    $escopo: {
      '.validate': escopos,
      $campo: {
        '.validate': `($campo === 'por' || $campo === 'em' || $campo === 'diff') && auth != null && (${SUPER})`
      },
    },
  };
}

function noEm(raiz, caminho) {
  return caminho.reduce((no, chave) => {
    if (!no || typeof no !== 'object' || !(chave in no)) {
      throw new Error(`Nó ausente nas rules: ${caminho.join('/')}`);
    }
    return no[chave];
  }, raiz);
}

/**
 * Validação de medição é do admin: o campo `aprovacao` de um item só
 * muda por admin/super; item novo criado por não-admin nasce 'Pendente'
 * e reescrever o mesmo valor passa (persistDB grava o array inteiro).
 * Sem isto, quem tem o módulo medicoes na matriz aprova a própria
 * medição gravando o nó direto, sem passar pela aprovação.
 */
function regraValidacaoAprovacaoMedicao() {
  return `newData.isString() && ((${ADMIN}) || (!data.exists() && newData.val() === 'Pendente') || newData.val() === data.val())`;
}

/** Aplica todas as expressões geradas sobre o objeto de rules (cópia). */
function aplicarRules(rulesOriginal) {
  const rules = JSON.parse(JSON.stringify(rulesOriginal));
  const tenant = rules.rules.tenants.$tenantId;
  NOS_REGRAS.forEach(({ caminho, modulo, billing, excecaoEncarregado }) => {
    noEm(tenant, caminho)['.write'] = exprEscritaNo(modulo, { billing, excecaoEncarregado });
  });
  tenant.medicao.$itemId.aprovacao = { '.validate': regraValidacaoAprovacaoMedicao() };
  tenant.config.permissoesRoles = regrasConfigPermissoes();
  tenant.config.permissoesRolesMeta = regrasMetaPermissoes();
  const aprovacoes = tenant.aprovacoes.$id;
  aprovacoes['.write'] = aplicarAprovacoes(aprovacoes['.write']);
  rules.rules.comprasPrivadas.$tenantId['.read'] = exprComprasPrivadas(true);
  rules.rules.comprasPrivadas.$tenantId['.write'] = exprComprasPrivadas(false);
  return rules;
}

// ---------- espelho do cliente ----------
function gerarEspelhoCliente() {
  const dados = {
    ROLES_EDITAVEIS: catalogo.ROLES_EDITAVEIS,
    ROTULOS_ROLES: catalogo.ROTULOS_ROLES,
    MODULOS: catalogo.MODULOS,
    MODULO_POR_TIPO_APROVACAO: catalogo.MODULO_POR_TIPO_APROVACAO,
    MODULO_POR_TIPO_SOLICITACAO: catalogo.MODULO_POR_TIPO_SOLICITACAO
  };
  return `// GERADO por scripts/gerar-permissoes.js a partir de functions/permissoes.js.
// Não editar na mão: altere o catálogo e rode o script.
(function () {
  'use strict';
  var DADOS = ${JSON.stringify(dados, null, 2)};
  var MODULO_POR_ID = {};
  DADOS.MODULOS.forEach(function (m) { MODULO_POR_ID[m.id] = m; });

  function normalizarRole(role) {
    var bruto = String(role || '').trim().toLowerCase();
    return bruto === 'mestre' ? 'encarregado' : bruto;
  }
  function valorConfig(config, role, modulo) {
    var porRole = config && typeof config === 'object' ? config[role] : null;
    if (!porRole || typeof porRole !== 'object') return undefined;
    return typeof porRole[modulo] === 'boolean' ? porRole[modulo] : undefined;
  }
  function temOverrideRh(modulosRh) {
    return !!modulosRh && typeof modulosRh === 'object' && !Array.isArray(modulosRh);
  }
  function moduloEfetivo(roleBruto, moduloId, opcoes) {
    opcoes = opcoes || {};
    var role = normalizarRole(roleBruto);
    if (role === 'admin' || role === 'super_admin') return true;
    var modulo = MODULO_POR_ID[moduloId];
    if (!modulo || DADOS.ROLES_EDITAVEIS.indexOf(role) < 0) return false;
    if (role === 'rh' && modulo.rh && temOverrideRh(opcoes.modulosRh)) {
      return opcoes.modulosRh[modulo.rh] === true;
    }
    var gravado = valorConfig(opcoes.config, role, moduloId);
    return gravado !== undefined ? gravado : modulo.padrao[role] === true;
  }
  function menuVisivel(roleBruto, moduloId, opcoes) {
    opcoes = opcoes || {};
    var role = normalizarRole(roleBruto);
    if (role === 'admin' || role === 'super_admin') return true;
    var modulo = MODULO_POR_ID[moduloId];
    if (!modulo || DADOS.ROLES_EDITAVEIS.indexOf(role) < 0) return false;
    if (role === 'rh' && modulo.rh && temOverrideRh(opcoes.modulosRh)) {
      return opcoes.modulosRh[modulo.rh] === true;
    }
    var gravado = valorConfig(opcoes.config, role, moduloId);
    return gravado !== undefined ? gravado : modulo.menuPadrao[role] === true;
  }
  function nosPermitidos(role, opcoes) {
    var nos = {};
    DADOS.MODULOS.forEach(function (modulo) {
      if (moduloEfetivo(role, modulo.id, opcoes)) {
        modulo.nos.forEach(function (no) { nos[no] = true; });
      }
    });
    return nos;
  }
  function matrizEfetiva(role, config) {
    var saida = {};
    DADOS.MODULOS.forEach(function (modulo) {
      saida[modulo.id] = moduloEfetivo(role, modulo.id, { config: config });
    });
    return saida;
  }
  function podeDecidirAprovacao(roleBruto, aprovacao, opcoes) {
    var role = normalizarRole(roleBruto);
    if (role === 'admin' || role === 'super_admin') return true;
    var tipo = aprovacao && aprovacao.tipo;
    if (tipo === 'medicao_correcao' || tipo === 'medicao_fechamento') return false;
    if (DADOS.ROLES_EDITAVEIS.indexOf(role) < 0) return false;
    if (!moduloEfetivo(role, 'aprovacoes', opcoes)) return false;
    var modulo = DADOS.MODULO_POR_TIPO_APROVACAO[tipo];
    if (modulo && moduloEfetivo(role, modulo, opcoes)) return true;
    return role === 'engenheiro' && tipo === 'movimentacao_estoque'
      && aprovacao.notificarAdmin === true;
  }

  function podeSolicitarAprovacao(roleBruto, tipo, opcoes) {
    opcoes = opcoes || {};
    var role = normalizarRole(roleBruto);
    var moduloId = DADOS.MODULO_POR_TIPO_SOLICITACAO[tipo];
    if (!moduloId || DADOS.ROLES_EDITAVEIS.indexOf(role) < 0) return false;
    if (role === 'comprador' && tipo !== 'medicao_fechamento') return false;
    if (tipo === 'medicao_correcao' && role !== 'encarregado' && role !== 'engenheiro') return false;
    if (role === 'rh') return menuVisivel(role, moduloId, opcoes);
    return valorConfig(opcoes.config, role, moduloId) !== false;
  }
  window.PERMISSOES_ROLES = {
    ROLES_EDITAVEIS: DADOS.ROLES_EDITAVEIS,
    ROTULOS_ROLES: DADOS.ROTULOS_ROLES,
    MODULOS: DADOS.MODULOS,
    MODULO_POR_ID: MODULO_POR_ID,
    MODULO_POR_TIPO_APROVACAO: DADOS.MODULO_POR_TIPO_APROVACAO,
    MODULO_POR_TIPO_SOLICITACAO: DADOS.MODULO_POR_TIPO_SOLICITACAO,
    normalizarRole: normalizarRole,
    moduloEfetivo: moduloEfetivo,
    menuVisivel: menuVisivel,
    nosPermitidos: nosPermitidos,
    matrizEfetiva: matrizEfetiva,
    podeDecidirAprovacao: podeDecidirAprovacao,
    podeSolicitarAprovacao: podeSolicitarAprovacao
  };
})();
`;
}

function main() {
  const raiz = path.resolve(__dirname, '..');
  const espelho = path.join(raiz, 'public', 'js', 'permissoes_roles.js');
  fs.writeFileSync(espelho, gerarEspelhoCliente());
  const rulesPath = path.join(raiz, 'database.rules.json');
  const atual = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
  fs.writeFileSync(rulesPath, `${JSON.stringify(aplicarRules(atual), null, 2)}\n`);
  console.log('permissoes: espelho do cliente e database.rules.json gerados do catálogo.');
}

if (require.main === module) main();

module.exports = {
  aplicarRules,
  gerarEspelhoCliente,
  exprEscritaNo,
  exprEfetivo,
  exprComprasPrivadas,
  exprDecisaoAprovacoes,
  exprSolicitacaoAprovacoes,
  aplicarAprovacoes,
  regraValidacaoAprovacaoMedicao,
  NOS_REGRAS
};
