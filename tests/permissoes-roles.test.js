// Matriz de permissões editável por role (fase 1).
// Catálogo único em functions/permissoes.js; espelho do cliente e
// expressões das rules gerados por scripts/gerar-permissoes.js.
// Empresa sem config = comportamento de hoje (zero migração).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import permissoes from '../functions/permissoes.js';
import gerador from '../scripts/gerar-permissoes.js';
import { handleCargoRequest } from '../functions/cargos.js';
import aprovacoes from '../functions/aprovacoes.js';
import { montarMenuBot } from '../functions/whatsapp/comandos.js';
import { validarSolicitanteCadastro } from '../functions/whatsapp/fluxo-trabalhador.js';
import { validarSolicitanteFinanceiro, modoFinanceiro } from '../functions/whatsapp/fluxo-financeiro.js';

const {
  ROLES_EDITAVEIS, MODULOS, moduloEfetivo, menuVisivel, nosPermitidos,
  matrizEfetiva, podeDecidirAprovacao, validarEntradaPermissoes,
  aplicarEntradaPermissoes
} = permissoes;
const efetivo = (role, modulo, config, modulosRh = null) =>
  moduloEfetivo(role, modulo, { config, modulosRh });
const menu = (role, modulo, config, modulosRh = null) =>
  menuVisivel(role, modulo, { config, modulosRh });
const decide = (role, tipo, config, modulosRh = null, extra = {}) =>
  podeDecidirAprovacao(role, { tipo, ...extra }, { config, modulosRh });

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const rules = JSON.parse(read('database.rules.json'));

const PADRAO_ESPERADO = {
  engenheiro: { obras: 1, trabalhadores: 0, presenca: 1, almocos: 1, tarefas: 1, medicoes: 1, orcamento: 0, financeiro: 0, estoque: 0, compras: 0, aprovacoes: 1, bot_whatsapp: 1 },
  encarregado: { obras: 0, trabalhadores: 0, presenca: 1, almocos: 1, tarefas: 1, medicoes: 0, orcamento: 0, financeiro: 0, estoque: 0, compras: 0, aprovacoes: 0, bot_whatsapp: 0 },
  comprador: { obras: 0, trabalhadores: 0, presenca: 0, almocos: 0, tarefas: 0, medicoes: 0, orcamento: 0, financeiro: 0, estoque: 1, compras: 1, aprovacoes: 0, bot_whatsapp: 0 },
  rh: { obras: 0, trabalhadores: 1, presenca: 1, almocos: 1, tarefas: 0, medicoes: 0, orcamento: 0, financeiro: 0, estoque: 0, compras: 0, aprovacoes: 0, bot_whatsapp: 1 }
};

describe('catálogo — padrão sem config é a matriz de hoje', () => {
  it('roles editáveis e módulos são exatamente os aprovados', () => {
    expect(ROLES_EDITAVEIS).toEqual(['engenheiro', 'encarregado', 'comprador', 'rh']);
    expect(MODULOS.map((m) => m.id)).toEqual([
      'obras', 'trabalhadores', 'presenca', 'almocos', 'tarefas', 'medicoes',
      'orcamento', 'financeiro', 'estoque', 'compras', 'aprovacoes', 'bot_whatsapp'
    ]);
  });

  it('matrizEfetiva sem config reproduz o padrão de cada role', () => {
    for (const [role, esperado] of Object.entries(PADRAO_ESPERADO)) {
      const efetiva = matrizEfetiva(role, null);
      for (const [modulo, valor] of Object.entries(esperado)) {
        expect(efetiva[modulo], `${role}/${modulo}`).toBe(!!valor);
      }
    }
  });

  it('admin/super nunca são revogáveis; pendente/desativado nunca ganham', () => {
    for (const m of MODULOS) {
      expect(efetivo('admin', m.id, { admin: { [m.id]: false } })).toBe(true);
      expect(efetivo('super_admin', m.id, null)).toBe(true);
      expect(efetivo('pendente', m.id, { pendente: { [m.id]: true } })).toBe(false);
      expect(efetivo('desativado', m.id, null)).toBe(false);
      expect(efetivo('bloqueado', m.id, null)).toBe(false);
    }
    expect(efetivo('mestre', 'presenca', null)).toBe(true); // alias legado
    expect(efetivo('mestre', 'presenca', { encarregado: { presenca: false } })).toBe(false);
  });

  it('conceder e revogar valem pelo boolean gravado', () => {
    expect(efetivo('encarregado', 'financeiro', null)).toBe(false);
    expect(efetivo('encarregado', 'financeiro', { encarregado: { financeiro: true } })).toBe(true);
    expect(efetivo('engenheiro', 'obras', null)).toBe(true);
    expect(efetivo('engenheiro', 'obras', { engenheiro: { obras: false } })).toBe(false);
    // Valor não-boolean na config é ignorado (volta ao padrão).
    expect(efetivo('engenheiro', 'obras', { engenheiro: { obras: 'nao' } })).toBe(true);
  });

  it('override por usuário do RH vence a matriz; bot segue a matriz', () => {
    const config = { rh: { financeiro: true, bot_whatsapp: false, trabalhadores: false } };
    const override = { funcionarios: true, financeiro: false };
    expect(efetivo('rh', 'financeiro', config, override)).toBe(false);
    expect(efetivo('rh', 'trabalhadores', config, override)).toBe(true);
    expect(efetivo('rh', 'bot_whatsapp', config, override)).toBe(false);
    expect(efetivo('rh', 'financeiro', config, null)).toBe(true);
  });

  it('menu padrão corrige as inconsistências sem mudar o resto', () => {
    // Engenheiro grava presença e agora vê a página.
    expect(menu('engenheiro', 'presenca', null)).toBe(true);
    // Comprador não vê mais todas as páginas.
    for (const modulo of ['obras', 'trabalhadores', 'presenca', 'financeiro', 'orcamento', 'medicoes']) {
      expect(menu('comprador', modulo, null), modulo).toBe(false);
    }
    for (const modulo of ['estoque', 'compras']) {
      expect(menu('comprador', modulo, null), modulo).toBe(true);
    }
    // Divergências históricas preservadas sem config.
    expect(menu('engenheiro', 'estoque', null)).toBe(true);
    expect(menu('encarregado', 'trabalhadores', null)).toBe(true);
    // Boolean explícito manda no menu.
    expect(menu('engenheiro', 'estoque', { engenheiro: { estoque: false } })).toBe(false);
    expect(menu('comprador', 'financeiro', { comprador: { financeiro: true } })).toBe(true);
  });

  it('nosPermitidos: estoque inclui movEstoque (comprador corrigido)', () => {
    expect([...nosPermitidos('comprador', { config: null })].sort())
      .toEqual(['compras', 'estoque', 'movEstoque']);
    expect([...nosPermitidos('encarregado', {
      config: { encarregado: { financeiro: true, presenca: false } }
    })].sort()).toEqual(['almocos', 'financeiro', 'tarefas']);
    expect([...nosPermitidos('pendente', { config: null })]).toEqual([]);
  });
});

describe('whitelist — lockout impossível', () => {
  it('rejeita role não editável e módulo fora do catálogo', () => {
    for (const role of ['admin', 'super_admin', 'pendente', 'desativado', '']) {
      expect(() => validarEntradaPermissoes(role, { financeiro: true }), role).toThrow();
    }
    // Alias legado normaliza para encarregado (editável).
    expect(validarEntradaPermissoes('mestre', { tarefas: true }).role).toBe('encarregado');
    for (const modulo of ['usuarios', 'billing', 'plano', 'limites', 'permissoes', 'cargos', 'titularidade']) {
      expect(() => validarEntradaPermissoes('engenheiro', { [modulo]: true }), modulo).toThrow();
    }
    expect(() => validarEntradaPermissoes('engenheiro', { financeiro: 'sim' })).toThrow();
    expect(() => validarEntradaPermissoes('engenheiro', {})).toThrow();
    expect(validarEntradaPermissoes('rh', { financeiro: true }))
      .toEqual({ role: 'rh', modulos: { financeiro: true } });
  });

  it('aplicarEntrada grava só desvios do padrão e calcula o diff', () => {
    const r = aplicarEntradaPermissoes(null, 'engenheiro', { financeiro: true, obras: true });
    expect(r.gravado).toEqual({ financeiro: true }); // obras já é o padrão
    expect(r.diff).toEqual([{ modulo: 'financeiro', de: false, para: true }]);
    const volta = aplicarEntradaPermissoes(
      { engenheiro: r.gravado }, 'engenheiro', { financeiro: false });
    expect(volta.gravado).toBeNull();
    expect(volta.diff).toEqual([{ modulo: 'financeiro', de: true, para: false }]);
  });
});

// ---------- Endpoint (mesmo fake de roles-f5-emailadmin.test.js) ----------
function definirNoEstado(estado, caminho, valor) {
  const partes = String(caminho).split('/').filter(Boolean);
  let alvo = estado;
  for (const parte of partes.slice(0, -1)) {
    if (!alvo[parte] || typeof alvo[parte] !== 'object') alvo[parte] = {};
    alvo = alvo[parte];
  }
  const ultima = partes[partes.length - 1];
  if (valor == null) delete alvo[ultima];
  else alvo[ultima] = valor;
}
function lerNoEstado(estado, caminho) {
  return String(caminho).split('/').filter(Boolean).reduce(
    (acc, chave) => (acc == null ? null : acc[chave]), estado
  );
}
function criarDb(estadoInicial) {
  const estado = JSON.parse(JSON.stringify(estadoInicial));
  const auditorias = [];
  function ref(caminho = '') {
    return {
      once: async () => {
        const valor = lerNoEstado(estado, caminho);
        return { val: () => valor ?? null, exists: () => valor != null };
      },
      update: async (dados) => {
        for (const [chave, valor] of Object.entries(dados)) {
          definirNoEstado(estado, `${caminho}/${chave}`, valor);
        }
      },
      set: async (valor) => definirNoEstado(estado, caminho, valor),
      push: async (dados) => { auditorias.push(dados); return { key: `audit_${auditorias.length}` }; },
      child: (chave) => ref(`${caminho}/${chave}`),
      orderByChild: () => ({
        equalTo: (valor) => ({
          once: async () => {
            const pai = lerNoEstado(estado, caminho) || {};
            const encontrados = Object.fromEntries(
              Object.entries(pai).filter(([, item]) => item && Object.values(item).includes(valor))
            );
            return { val: () => (Object.keys(encontrados).length ? encontrados : null) };
          }
        })
      })
    };
  }
  return { estado, auditorias, ref };
}
function estadoBase(extraTenant = {}) {
  return {
    profiles: {
      adminUid: { uid: 'adminUid', email: 'admin@empresa.com', role: 'admin', tenantId: 'tenant1', status: 'ativo' },
      outroAdminUid: { uid: 'outroAdminUid', email: 'outro@empresa.com', role: 'admin', tenantId: 'tenant2', status: 'ativo' },
      masterUid: { uid: 'masterUid', email: 'expresiveuk@gmail.com', role: 'super_admin', tenantId: 'MASTER_SYSTEM', status: 'ativo' },
      engUid: { uid: 'engUid', email: 'eng@empresa.com', role: 'engenheiro', tenantId: 'tenant1', status: 'ativo' }
    },
    users: {
      'eng@empresa,com': { uid: 'engUid', email: 'eng@empresa.com', role: 'engenheiro', tenantId: 'tenant1' }
    },
    invites: {},
    super_admins: {},
    tenants: {
      tenant1: { emailAdmin: 'admin@empresa.com', usuarios: [], ...extraTenant },
      tenant2: { emailAdmin: 'outro@empresa.com', usuarios: [] }
    },
    admin_audit: {}
  };
}
async function chamar(body, { db, chamador }) {
  const auth = {
    verifyIdToken: async () => chamador,
    getUser: async (uid) => ({ uid, disabled: false }),
    getUserByEmail: async (email) => ({ uid: 'engUid', email, disabled: false }),
    revokeRefreshTokens: async () => {},
    updateUser: async () => {}
  };
  const saida = { statusCode: 200, payload: null };
  const res = {
    status(codigo) { saida.statusCode = codigo; return this; },
    json(payload) { saida.payload = payload; return payload; }
  };
  await handleCargoRequest(
    { method: 'POST', body, headers: { authorization: 'Bearer x' } },
    res,
    { db, auth }
  );
  return saida;
}
const ADMIN = { uid: 'adminUid', email: 'admin@empresa.com', role: 'admin', tenantId: 'tenant1' };
const MASTER = { uid: 'masterUid', email: 'expresiveuk@gmail.com', role: 'super_admin', tenantId: 'MASTER_SYSTEM' };

describe('endpoint permissoes_definir/reset', () => {
  it('admin concede módulo: grava só o desvio, meta e auditoria com diff', async () => {
    const db = criarDb(estadoBase());
    const r = await chamar(
      { acao: 'permissoes_definir', role: 'engenheiro', modulos: { financeiro: true, obras: true } },
      { db, chamador: ADMIN }
    );
    expect(r.statusCode).toBe(200);
    expect(db.estado.tenants.tenant1.config.permissoesRoles).toEqual({ engenheiro: { financeiro: true } });
    const meta = db.estado.tenants.tenant1.config.permissoesRolesMeta.engenheiro;
    expect(meta.por).toBe('admin@empresa.com');
    expect(meta.diff).toBe('financeiro:0>1');
    expect(typeof meta.em).toBe('number');
    expect(db.auditorias.at(-1)).toMatchObject({ acao: 'permissoes_definir', sucesso: true });
    expect(db.auditorias.at(-1).detalhes).toContain('financeiro:0>1');
    // Voltar ao padrão remove a chave.
    const r2 = await chamar(
      { acao: 'permissoes_definir', role: 'engenheiro', modulos: { financeiro: false } },
      { db, chamador: ADMIN }
    );
    expect(r2.statusCode).toBe(200);
    expect(db.estado.tenants.tenant1.config.permissoesRoles?.engenheiro).toBeUndefined();
  });

  it('whitelist no endpoint: admin/billing/valor inválido não gravam nada', async () => {
    const db = criarDb(estadoBase());
    for (const body of [
      { acao: 'permissoes_definir', role: 'admin', modulos: { financeiro: false } },
      { acao: 'permissoes_definir', role: 'engenheiro', modulos: { billing: true } },
      { acao: 'permissoes_definir', role: 'engenheiro', modulos: { usuarios: true } },
      { acao: 'permissoes_definir', role: 'pendente', modulos: { tarefas: true } },
      { acao: 'permissoes_definir', role: 'engenheiro', modulos: { financeiro: 1 } }
    ]) {
      const r = await chamar(body, { db, chamador: ADMIN });
      expect(r.statusCode, JSON.stringify(body)).toBeGreaterThanOrEqual(400);
    }
    expect(db.estado.tenants.tenant1.config).toBeUndefined();
  });

  it('admin de outro tenant não altera; master com tenantId altera', async () => {
    const db = criarDb(estadoBase());
    const outro = { uid: 'outroAdminUid', email: 'outro@empresa.com', role: 'admin', tenantId: 'tenant2' };
    const negado = await chamar(
      { acao: 'permissoes_definir', tenantId: 'tenant1', role: 'rh', modulos: { compras: true } },
      { db, chamador: outro }
    );
    expect(negado.statusCode).toBe(403);
    expect(db.estado.tenants.tenant1.config).toBeUndefined();

    const ok = await chamar(
      { acao: 'permissoes_definir', tenantId: 'tenant1', role: 'rh', modulos: { compras: true } },
      { db, chamador: MASTER }
    );
    expect(ok.statusCode).toBe(200);
    expect(db.estado.tenants.tenant1.config.permissoesRoles.rh).toEqual({ compras: true });
  });

  it('billing somente_leitura bloqueia o admin (não o master)', async () => {
    const db = criarDb(estadoBase({ billingState: 'somente_leitura' }));
    const r = await chamar(
      { acao: 'permissoes_definir', role: 'rh', modulos: { compras: true } },
      { db, chamador: ADMIN }
    );
    expect(r.statusCode).toBe(403);
    expect(db.estado.tenants.tenant1.config).toBeUndefined();
  });

  it('reset por role e reset total voltam ao padrão com meta/auditoria', async () => {
    const db = criarDb(estadoBase({
      config: { permissoesRoles: { engenheiro: { financeiro: true }, rh: { compras: true } } }
    }));
    const r1 = await chamar({ acao: 'permissoes_reset', role: 'engenheiro' }, { db, chamador: ADMIN });
    expect(r1.statusCode).toBe(200);
    expect(db.estado.tenants.tenant1.config.permissoesRoles).toEqual({ rh: { compras: true } });
    expect(db.estado.tenants.tenant1.config.permissoesRolesMeta.engenheiro.diff).toBe('financeiro:1>0');

    const r2 = await chamar({ acao: 'permissoes_reset' }, { db, chamador: ADMIN });
    expect(r2.statusCode).toBe(200);
    expect(db.estado.tenants.tenant1.config.permissoesRoles).toBeUndefined();
    expect(db.estado.tenants.tenant1.config.permissoesRolesMeta.geral.diff).toBe('rh.compras:1>0');
    expect(db.auditorias.at(-1)).toMatchObject({ acao: 'permissoes_reset', sucesso: true });
  });

  it('escopo de obras persiste para todo role editável, não para admin', async () => {
    for (const role of ['engenheiro', 'encarregado', 'comprador', 'rh']) {
      const db = criarDb(estadoBase());
      const r = await chamar({
        acao: 'definir_cargo', uid: 'engUid', role,
        acessoObras: 'especificas', obrasPermitidas: ['obraA']
      }, { db, chamador: ADMIN });
      expect(r.statusCode, role).toBe(200);
      expect(db.estado.profiles.engUid.acessoObras, role).toBe('especificas');
      expect(db.estado.profiles.engUid.obrasPermitidas, role).toEqual(['obraA']);
    }
    const db = criarDb(estadoBase());
    await chamar({
      acao: 'definir_cargo', uid: 'engUid', role: 'admin',
      acessoObras: 'especificas', obrasPermitidas: ['obraA']
    }, { db, chamador: ADMIN });
    expect(db.estado.profiles.engUid.acessoObras ?? null).toBeNull();
  });
});

describe('paridade catálogo cliente/functions/rules', () => {
  it('espelho do cliente é exatamente o gerado do catálogo', () => {
    expect(read('public/js/permissoes_roles.js')).toBe(gerador.gerarEspelhoCliente());
  });

  it('database.rules.json é exatamente o gerado (sem edição manual)', () => {
    const regenerado = gerador.aplicarRules(JSON.parse(read('database.rules.json')));
    expect(regenerado).toEqual(rules);
  });

  it('helpers do cliente decidem igual aos do servidor', () => {
    const janela = {};
    vm.runInNewContext(read('public/js/permissoes_roles.js'), { window: janela });
    const cliente = janela.PERMISSOES_ROLES;
    expect(cliente).toBeTruthy();
    const configs = [
      null,
      { engenheiro: { financeiro: true, obras: false }, encarregado: { compras: true }, rh: { bot_whatsapp: false } },
      { comprador: { compras: false, financeiro: true }, rh: { financeiro: true } }
    ];
    const overrides = [null, { funcionarios: true, financeiro: false }];
    for (const config of configs) {
      for (const role of [...ROLES_EDITAVEIS, 'admin', 'pendente', 'mestre']) {
        for (const modulo of MODULOS) {
          for (const modulosRh of overrides) {
            const opcoes = { config, modulosRh };
            expect(cliente.moduloEfetivo(role, modulo.id, opcoes), `${role}/${modulo.id}`)
              .toBe(moduloEfetivo(role, modulo.id, opcoes));
            expect(cliente.menuVisivel(role, modulo.id, opcoes), `menu ${role}/${modulo.id}`)
              .toBe(menuVisivel(role, modulo.id, opcoes));
          }
        }
        expect(Object.keys(cliente.nosPermitidos(role, { config })).sort())
          .toEqual([...nosPermitidos(role, { config })].sort());
      }
    }
  });

  it('rules: cada nó de módulo lê a config com o padrão certo', () => {
    const tenant = rules.rules.tenants.$tenantId;
    for (const { caminho, modulo, excecaoEncarregado } of gerador.NOS_REGRAS) {
      const no = caminho.reduce((acc, chave) => acc[chave], tenant);
      const write = no['.write'];
      for (const role of ['engenheiro', 'encarregado', 'comprador']) {
        // Foto da medição: exceção histórica do encarregado, sem config.
        if (excecaoEncarregado && role === 'encarregado') {
          expect(write).toContain("auth.token.role === 'encarregado'");
          continue;
        }
        const padrao = PADRAO_ESPERADO[role][modulo];
        expect(write, `${caminho.join('/')}/${role}`).toContain(
          `config/permissoesRoles/${role}/${modulo}').val() ${padrao ? '!== false' : '=== true'}`);
      }
      // RH: override do perfil vence; sem override vale a matriz.
      expect(write, `${caminho.join('/')}/rh`).toContain('modulosPermitidos');
      expect(write, `${caminho.join('/')}/rh`).toContain(`config/permissoesRoles/rh/${modulo}').val()`);
    }
    // Usuários nunca entram na matriz.
    expect(tenant.usuarios['.write']).not.toContain('permissoesRoles');
    // movEstoque agora inclui o comprador no padrão (inconsistência corrigida).
    expect(tenant.movEstoque['.write']).toContain(
      "config/permissoesRoles/comprador/estoque').val() !== false");
  });

  it('rules: config só nasce pela function (.validate whitelist no wildcard)', () => {
    const config = rules.rules.tenants.$tenantId.config;
    for (const chave of ['permissoesRoles', 'permissoesRolesMeta']) {
      expect(config[chave]['.validate']).toContain('super_admin');
      expect(Object.keys(config[chave]).filter(k => k.startsWith('$'))).toHaveLength(1);
    }
    const role = config.permissoesRoles.$role;
    expect(role['.validate']).toContain("$role === 'engenheiro'");
    expect(role['.validate']).not.toContain("$role === 'admin'");
    expect(role.$modulo['.validate']).toContain("$modulo === 'financeiro'");
    expect(role.$modulo['.validate']).toContain('newData.isBoolean()');
    expect(role.$modulo['.validate']).not.toContain('billing');
  });

  it('rules: decisão de aprovação segue aprovações+módulo; auto-aprovação barrada', () => {
    const write = rules.rules.tenants.$tenantId.aprovacoes.$id['.write'];
    expect(write).toContain("config/permissoesRoles/engenheiro/aprovacoes').val() !== false");
    expect(write).toContain("config/permissoesRoles/comprador/aprovacoes').val() === true");
    expect(write).toContain("data.child('solicitadoPor').val() !== auth.uid");
  });
});

describe('functions — aprovações decidem pela matriz', () => {
  it('padrão preservado e correção de medição sempre admin-only', () => {
    // Exceção histórica: engenheiro decide movimentação com aviso ao admin.
    expect(decide('engenheiro', 'movimentacao_estoque', null, null, { notificarAdmin: true })).toBe(true);
    expect(decide('engenheiro', 'financeiro_lancamento', null)).toBe(false);
    for (const role of ROLES_EDITAVEIS) {
      const config = { [role]: { aprovacoes: true, medicoes: true } };
      expect(decide(role, 'medicao_correcao', config), role).toBe(false);
    }
    expect(decide('admin', 'medicao_correcao', null)).toBe(true);
  });

  it('conceder/revogar aprovações e módulo do tipo', () => {
    // Revogar aprovações do engenheiro tira até a exceção histórica.
    expect(decide('engenheiro', 'movimentacao_estoque',
      { engenheiro: { aprovacoes: false } }, null, { notificarAdmin: true })).toBe(false);
    // Engenheiro com financeiro (aprovacoes já é padrão) decide financeiro.
    expect(decide('engenheiro', 'financeiro_lancamento',
      { engenheiro: { financeiro: true } })).toBe(true);
    // Comprador com aprovações decide compras (módulo que já tem).
    expect(decide('comprador', 'compra_criacao', { comprador: { aprovacoes: true } })).toBe(true);
    // Encarregado só com aprovações não decide: falta o módulo do tipo.
    expect(decide('encarregado', 'trabalhador_add', { encarregado: { aprovacoes: true } })).toBe(false);
    expect(decide('encarregado', 'trabalhador_add',
      { encarregado: { aprovacoes: true, trabalhadores: true } })).toBe(true);
  });

  it('trigger revalida com a config ao vivo: revogou depois de decidir, não aplica', () => {
    const aprovacao = {
      tipo: 'financeiro_lancamento', status: 'aprovado', solicitadoPor: 'a',
      decididoPor: 'engUid', decididoPorPapel: 'engenheiro',
      payload: { valor: 10 }, expiraEm: Date.now() + 100000
    };
    expect(aprovacoes.podeAplicar(aprovacao, Date.now(),
      { config: { engenheiro: { financeiro: false } }, modulosDecisor: null }).ok).toBe(false);
    expect(aprovacoes.podeAplicar(aprovacao, Date.now(),
      { config: { engenheiro: { financeiro: true } }, modulosDecisor: null }).ok).toBe(true);
    // Auto-aprovação continua proibida mesmo com a matriz liberando.
    expect(aprovacoes.podeAplicar({ ...aprovacao, solicitadoPor: 'engUid' }, Date.now(),
      { config: { engenheiro: { financeiro: true } }, modulosDecisor: null }).ok).toBe(false);
  });
});

describe('functions — bot WhatsApp segue bot_whatsapp', () => {
  const dbCom = (config, perfil) => criarDb({
    tenants: { tenant1: { config: config ? { permissoesRoles: config } : {} } },
    profiles: { u1: perfil }
  });

  it('menu promete escrita conforme a matriz', () => {
    const eng = { role: 'engenheiro', tenantId: 'tenant1' };
    expect(montarMenuBot(eng, null)).toContain('*PONTO* obra X');
    expect(montarMenuBot(eng, { engenheiro: { bot_whatsapp: false } }))
      .not.toContain('*PONTO* obra X');
    const enc = { role: 'encarregado', tenantId: 'tenant1' };
    expect(montarMenuBot(enc, null)).not.toContain('*PONTO* obra X');
    // Exceção histórica do encarregado continua no menu.
    expect(montarMenuBot(enc, null)).toContain('*TRABALHADOR*');
    expect(montarMenuBot(enc, { encarregado: { bot_whatsapp: true } }))
      .toContain('*PONTO* obra X');
  });

  it('fluxo trabalhador: bot revogado bloqueia; comprador precisa bot+trabalhadores', async () => {
    const perfilEng = { role: 'engenheiro', tenantId: 'tenant1', status: 'ativo' };
    const user = { uid: 'u1', role: 'engenheiro', tenantId: 'tenant1' };
    const negado = await validarSolicitanteCadastro({
      db: dbCom({ engenheiro: { bot_whatsapp: false } }, perfilEng), tenantId: 'tenant1', user
    });
    expect(negado.ok).toBe(false);
    const ok = await validarSolicitanteCadastro({
      db: dbCom(null, perfilEng), tenantId: 'tenant1', user
    });
    expect(ok).toMatchObject({ ok: true, modo: 'aprovacao' });

    const perfilComp = { role: 'comprador', tenantId: 'tenant1', status: 'ativo' };
    const userComp = { uid: 'u1', role: 'comprador', tenantId: 'tenant1' };
    const negadoComp = await validarSolicitanteCadastro({
      db: dbCom(null, perfilComp), tenantId: 'tenant1', user: userComp
    });
    expect(negadoComp.ok).toBe(false);
    const okComp = await validarSolicitanteCadastro({
      db: dbCom({ comprador: { bot_whatsapp: true, trabalhadores: true } }, perfilComp),
      tenantId: 'tenant1', user: userComp
    });
    expect(okComp.ok).toBe(true);
  });

  it('fluxo financeiro: encarregado/comprador só com bot+financeiro, via aprovação', async () => {
    expect(modoFinanceiro({ role: 'encarregado' }, null)).toBeNull();
    expect(modoFinanceiro({ role: 'encarregado' },
      { encarregado: { bot_whatsapp: true, financeiro: true } })).toBe('aprovacao');
    const perfil = { role: 'encarregado', tenantId: 'tenant1', status: 'ativo' };
    const user = { uid: 'u1', role: 'encarregado', tenantId: 'tenant1' };
    const ok = await validarSolicitanteFinanceiro({
      db: dbCom({ encarregado: { bot_whatsapp: true, financeiro: true } }, perfil),
      tenantId: 'tenant1', user
    });
    expect(ok.ok).toBe(true);
    const negado = await validarSolicitanteFinanceiro({
      db: dbCom(null, perfil), tenantId: 'tenant1', user
    });
    expect(negado.ok).toBe(false);
  });
});

describe('cliente — escrita, sanitize e tela da matriz', () => {
  // Mesmo recorte de helpers de tests/persistDB-roles.test.js, com o
  // catálogo do cliente disponível como window.PERMISSOES_ROLES.
  function helpersCliente() {
    const janela = {};
    vm.runInNewContext(read('public/js/permissoes_roles.js'), { window: janela });
    const dataSrc = read('public/js/data_core.js');
    const helpersSrc = dataSrc.slice(
      dataSrc.indexOf('const PROTECTED_TENANT_FIELDS'),
      dataSrc.indexOf('function persistDB(')
    );
    return new Function(
      '_getBillingSessionUser', 'window',
      `${helpersSrc}\nreturn { buildCloudUpdate, sanitizeComprasForRole };`
    )(() => ({}), janela);
  }

  it('buildCloudUpdate concede/revoga nós pela config e nunca reenvia a config', () => {
    const helpers = helpersCliente();
    const db = {
      obras: [{ id: 'o1' }], financeiro: [{ id: 'f1' }], presenca: [{ id: 'p1' }],
      config: { permissoesRoles: { encarregado: { financeiro: true, presenca: false } } }
    };
    const update = helpers.buildCloudUpdate(db, 'encarregado');
    expect(Object.keys(update)).toContain('financeiro');
    expect(Object.keys(update)).not.toContain('presenca');
    expect(Object.keys(update).some((k) => k.startsWith('config/permissoesRoles'))).toBe(false);
  });

  it('sanitize de compras segue o módulo compras efetivo', () => {
    const helpers = helpersCliente();
    const base = () => ({ compras: [{ id: 'c1', vtotal: 10, forn: 'X' }] });
    const semCompras = helpers.sanitizeComprasForRole(
      base(), 'comprador', null, { comprador: { compras: false } });
    expect(semCompras.compras[0].vtotal).toBeUndefined();
    const comCompras = helpers.sanitizeComprasForRole(
      base(), 'encarregado', null, { encarregado: { compras: true } });
    expect(comCompras.compras[0].vtotal).toBe(10);
  });

  it('tela declara escopo, sensíveis, reset e meta; scripts ligados', () => {
    const ui = read('public/js/permissoes_admin.js');
    for (const trecho of [
      'não é CRUD separado', 'leitura total do membro continua',
      'sensível', 'Correção de medição continua só do administrador',
      'permissoes_definir', 'permissoes_reset', '≠ padrão', 'alterado por'
    ]) expect(ui, trecho).toContain(trecho);
    expect(read('public/pages/admin.html')).toContain('id="permissoes-matriz"');
    const app = read('public/app.html');
    expect(app).toContain('js/permissoes_roles.js?v=');
    expect(app).toContain('js/permissoes_admin.js?v=');
    expect(app.indexOf('js/permissoes_roles.js')).toBeLessThan(app.indexOf('js/data_core.js'));
  });
});
