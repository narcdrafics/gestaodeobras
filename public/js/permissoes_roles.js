// GERADO por scripts/gerar-permissoes.js a partir de functions/permissoes.js.
// Não editar na mão: altere o catálogo e rode o script.
(function () {
  'use strict';
  var DADOS = {
  "ROLES_EDITAVEIS": [
    "engenheiro",
    "encarregado",
    "comprador",
    "rh"
  ],
  "ROTULOS_ROLES": {
    "engenheiro": "Engenheiro",
    "encarregado": "Encarregado",
    "comprador": "Comprador",
    "rh": "RH"
  },
  "MODULOS": [
    {
      "id": "obras",
      "label": "Obras",
      "rh": "obras",
      "nos": [
        "obras"
      ],
      "paginas": [
        "obras",
        "obra-detalhe"
      ],
      "padrao": {
        "engenheiro": true,
        "encarregado": false,
        "comprador": false,
        "rh": false
      },
      "menuPadrao": {
        "engenheiro": true,
        "encarregado": false,
        "comprador": false,
        "rh": false
      }
    },
    {
      "id": "trabalhadores",
      "label": "Trabalhadores",
      "rh": "funcionarios",
      "nos": [
        "trabalhadores"
      ],
      "paginas": [
        "trabalhadores"
      ],
      "sensivel": "dado pessoal e salário dos trabalhadores",
      "padrao": {
        "engenheiro": false,
        "encarregado": false,
        "comprador": false,
        "rh": true
      },
      "menuPadrao": {
        "engenheiro": false,
        "encarregado": true,
        "comprador": false,
        "rh": true
      }
    },
    {
      "id": "presenca",
      "label": "Presença",
      "rh": "presenca",
      "nos": [
        "presenca"
      ],
      "paginas": [
        "presenca"
      ],
      "padrao": {
        "engenheiro": true,
        "encarregado": true,
        "comprador": false,
        "rh": true
      },
      "menuPadrao": {
        "engenheiro": true,
        "encarregado": true,
        "comprador": false,
        "rh": true
      }
    },
    {
      "id": "almocos",
      "label": "Almoços",
      "rh": "almocos",
      "nos": [
        "almocos"
      ],
      "paginas": [
        "almocos"
      ],
      "padrao": {
        "engenheiro": true,
        "encarregado": true,
        "comprador": false,
        "rh": true
      },
      "menuPadrao": {
        "engenheiro": true,
        "encarregado": true,
        "comprador": false,
        "rh": true
      }
    },
    {
      "id": "tarefas",
      "label": "Tarefas",
      "rh": "tarefas",
      "nos": [
        "tarefas"
      ],
      "paginas": [
        "tarefas"
      ],
      "padrao": {
        "engenheiro": true,
        "encarregado": true,
        "comprador": false,
        "rh": false
      },
      "menuPadrao": {
        "engenheiro": true,
        "encarregado": true,
        "comprador": false,
        "rh": false
      }
    },
    {
      "id": "medicoes",
      "label": "Medições",
      "rh": "medicao",
      "nos": [
        "medicao"
      ],
      "paginas": [
        "medicao",
        "fotos"
      ],
      "padrao": {
        "engenheiro": true,
        "encarregado": false,
        "comprador": false,
        "rh": false
      },
      "menuPadrao": {
        "engenheiro": true,
        "encarregado": true,
        "comprador": false,
        "rh": true
      }
    },
    {
      "id": "orcamento",
      "label": "Orçamento",
      "rh": "orcamento",
      "nos": [
        "orcamento"
      ],
      "paginas": [
        "orcamento"
      ],
      "sensivel": "valores do orçamento",
      "padrao": {
        "engenheiro": false,
        "encarregado": false,
        "comprador": false,
        "rh": false
      },
      "menuPadrao": {
        "engenheiro": false,
        "encarregado": false,
        "comprador": false,
        "rh": false
      }
    },
    {
      "id": "financeiro",
      "label": "Financeiro",
      "rh": "financeiro",
      "nos": [
        "financeiro"
      ],
      "paginas": [
        "financeiro"
      ],
      "sensivel": "valores financeiros",
      "padrao": {
        "engenheiro": false,
        "encarregado": false,
        "comprador": false,
        "rh": false
      },
      "menuPadrao": {
        "engenheiro": false,
        "encarregado": false,
        "comprador": false,
        "rh": false
      }
    },
    {
      "id": "estoque",
      "label": "Estoque",
      "rh": "estoque",
      "nos": [
        "estoque",
        "movEstoque"
      ],
      "paginas": [
        "estoque",
        "movEstoque"
      ],
      "padrao": {
        "engenheiro": false,
        "encarregado": false,
        "comprador": true,
        "rh": false
      },
      "menuPadrao": {
        "engenheiro": true,
        "encarregado": false,
        "comprador": true,
        "rh": false
      }
    },
    {
      "id": "compras",
      "label": "Compras",
      "rh": "compras",
      "nos": [
        "compras"
      ],
      "paginas": [
        "compras"
      ],
      "sensivel": "valores e dados comerciais das compras",
      "padrao": {
        "engenheiro": false,
        "encarregado": false,
        "comprador": true,
        "rh": false
      },
      "menuPadrao": {
        "engenheiro": true,
        "encarregado": false,
        "comprador": true,
        "rh": false
      }
    },
    {
      "id": "aprovacoes",
      "label": "Aprovações (decidir)",
      "rh": "aprovacoes",
      "nos": [],
      "paginas": [
        "aprovacoes"
      ],
      "padrao": {
        "engenheiro": true,
        "encarregado": false,
        "comprador": false,
        "rh": false
      },
      "menuPadrao": {
        "engenheiro": true,
        "encarregado": false,
        "comprador": false,
        "rh": false
      }
    },
    {
      "id": "bot_whatsapp",
      "label": "Bot WhatsApp (escrever)",
      "rh": null,
      "nos": [],
      "paginas": [],
      "padrao": {
        "engenheiro": true,
        "encarregado": false,
        "comprador": false,
        "rh": true
      },
      "menuPadrao": {
        "engenheiro": false,
        "encarregado": false,
        "comprador": false,
        "rh": false
      }
    }
  ],
  "MODULO_POR_TIPO_APROVACAO": {
    "movimentacao_estoque": "estoque",
    "trabalhador_add": "trabalhadores",
    "trabalhador_remove": "trabalhadores",
    "financeiro_lancamento": "financeiro",
    "financeiro_status": "financeiro",
    "orcamento_fechamento": "orcamento",
    "compra_criacao": "compras",
    "medicao_fechamento": "medicoes"
  },
  "MODULO_POR_TIPO_SOLICITACAO": {
    "movimentacao_estoque": "estoque",
    "trabalhador_add": "trabalhadores",
    "trabalhador_remove": "trabalhadores",
    "financeiro_lancamento": "financeiro",
    "financeiro_status": "financeiro",
    "orcamento_fechamento": "orcamento",
    "compra_criacao": "compras",
    "medicao_fechamento": "medicoes",
    "medicao_correcao": "medicoes"
  }
};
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
