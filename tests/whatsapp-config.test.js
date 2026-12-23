// Cadastro self-service dos números de WhatsApp (chamado por /api/admin/cargo).
// O servidor normaliza, recusa números de outras empresas e informa por que um
// cadastro ainda não está pronto para uso (plano, trial ou atividade inbound).
import { describe, it, expect } from 'vitest';
import { acoesWhatsapp, formatarTelefone } from '../functions/whatsapp_config.js';
import { autorizarRemetente } from '../functions/whatsapp_auth.js';

const AGORA = Date.now();

function criarDb(estado = {}) {
  const dados = JSON.parse(JSON.stringify(estado));

  function ler(caminho) {
    const partes = String(caminho).split('/').filter(Boolean);
    let atual = dados;
    for (const parte of partes) {
      if (atual == null || typeof atual !== 'object') return null;
      atual = atual[parte];
    }
    return atual == null ? null : atual;
  }

  function escrever(caminho, valor) {
    const partes = String(caminho).split('/').filter(Boolean);
    let atual = dados;
    for (const parte of partes.slice(0, -1)) {
      if (!atual[parte] || typeof atual[parte] !== 'object') atual[parte] = {};
      atual = atual[parte];
    }
    const ultima = partes[partes.length - 1];
    if (valor == null) delete atual[ultima];
    else atual[ultima] = valor;
  }

  return {
    dados,
    ref(caminho) {
      return {
        once: async () => {
          const valor = ler(caminho);
          return { val: () => valor, exists: () => valor != null };
        },
        set: async (valor) => escrever(caminho, valor),
        update: async (valor) => {
          const atual = ler(caminho) || {};
          escrever(caminho, { ...atual, ...valor });
        }
      };
    }
  };
}

const CHAMADOR = { ehMaster: false, tenantId: 'alpha', email: 'admin@alpha.com' };

function estadoBase(extra = {}) {
  return {
    users: {},
    tenants: {
      alpha: {
        status: 'ativo',
        billingState: 'ativo',
        plano: 'pro',
        config: {}
      },
      beta: {
        status: 'ativo',
        billingState: 'ativo',
        plano: 'pro',
        config: {}
      }
    },
    ...extra
  };
}

describe('WhatsApp — cadastro de números', () => {
  it('lista números normalizados com formatação e E.164', async () => {
    const db = criarDb(estadoBase());
    db.dados.tenants.alpha.config.telefonesPermitidos = ['(11) 99999-9999'];

    const dados = await acoesWhatsapp.whatsapp_listar({ db }, {}, CHAMADOR);
    expect(dados.ok).toBe(true);
    expect(dados.telefones).toEqual([
      { numero: '11999999999', formatado: '(11) 99999-9999', e164: '5511999999999' }
    ]);
    expect(dados.automacaoLiberada).toBe(true);
  });

  it('salva números formatados e remove duplicados', async () => {
    const db = criarDb(estadoBase());

    await acoesWhatsapp.whatsapp_salvar(
      { db },
      { telefones: ['+55 (11) 99999-9999', '11988887777', '(11) 99999-9999'] },
      CHAMADOR
    );

    expect(db.dados.tenants.alpha.config.telefonesPermitidos)
      .toEqual(['11999999999', '11988887777']);
  });

  it('aceita lista vazia para remover todos os números', async () => {
    const db = criarDb(estadoBase());
    db.dados.tenants.alpha.config.telefonesPermitidos = ['11999999999'];

    await acoesWhatsapp.whatsapp_salvar({ db }, { telefones: [] }, CHAMADOR);

    expect(db.dados.tenants.alpha.config.telefonesPermitidos).toBeUndefined();
  });

  it('recusa número inválido sem gravar nada', async () => {
    const db = criarDb(estadoBase());
    db.dados.tenants.alpha.config.telefonesPermitidos = ['11999999999'];

    await expect(
      acoesWhatsapp.whatsapp_salvar({ db }, { telefones: ['123'] }, CHAMADOR)
    ).rejects.toMatchObject({ status: 400, code: 'telefone_invalido' });

    expect(db.dados.tenants.alpha.config.telefonesPermitidos).toEqual(['11999999999']);
  });

  it('recusa número já vinculado a um usuário de outra empresa', async () => {
    const db = criarDb(estadoBase({
      users: { 'chefe@beta,com': { tenantId: 'beta', telefone: '11988887777' } }
    }));

    await expect(
      acoesWhatsapp.whatsapp_salvar({ db }, { telefones: ['11988887777'] }, CHAMADOR)
    ).rejects.toMatchObject({ status: 409, code: 'numero_de_outra_empresa' });

    expect(db.dados.tenants.alpha.config.telefonesPermitidos).toBeUndefined();
  });

  it('recusa número presente na lista de outra empresa', async () => {
    const db = criarDb(estadoBase());
    db.dados.tenants.beta.config.telefonesPermitidos = ['11988887777'];

    await expect(
      acoesWhatsapp.whatsapp_salvar({ db }, { telefones: ['11988887777'] }, CHAMADOR)
    ).rejects.toMatchObject({ status: 409, code: 'numero_de_outra_empresa' });
  });

  it('aceita número já usado por usuário da própria empresa', async () => {
    const db = criarDb(estadoBase({
      users: { 'admin@alpha,com': { tenantId: 'alpha', telefone: '11999999999' } }
    }));

    const dados = await acoesWhatsapp.whatsapp_salvar(
      { db }, { telefones: ['11999999999'] }, CHAMADOR
    );

    expect(dados.telefones[0].numero).toBe('11999999999');
  });

  it('recusa alterações com plano somente leitura ou bloqueado', async () => {
    const db = criarDb(estadoBase());
    db.dados.tenants.alpha.billingState = 'somente_leitura';

    await expect(
      acoesWhatsapp.whatsapp_salvar({ db }, { telefones: ['11999999999'] }, CHAMADOR)
    ).rejects.toMatchObject({ status: 403, code: 'plano_somente_leitura' });
  });

  it('recusa cadastro no plano Start', async () => {
    const db = criarDb(estadoBase());
    db.dados.tenants.alpha.plano = 'start';

    await expect(
      acoesWhatsapp.whatsapp_salvar({ db }, { telefones: ['11999999999'] }, CHAMADOR)
    ).rejects.toMatchObject({ status: 403, code: 'plano_sem_automacao' });
  });

  it('recusa cadastro quando o trial venceu e não houve upgrade', async () => {
    const db = criarDb(estadoBase());
    db.dados.tenants.alpha.plano = 'free_trial';
    db.dados.tenants.alpha.trialExpiracao = AGORA - 1000;

    await expect(
      acoesWhatsapp.whatsapp_salvar({ db }, { telefones: ['11999999999'] }, CHAMADOR)
    ).rejects.toMatchObject({ status: 403, code: 'trial_encerrado' });
  });

  it('testa o cadastro e confirma a última mensagem recebida', async () => {
    const db = criarDb(estadoBase());
    db.dados.tenants.alpha.config.telefonesPermitidos = ['11999999999'];
    db.dados.whatsapp_atividade = {
      alpha: {
        11999999999: { ultimaMensagemEm: AGORA, ultimoStatus: 'processada' }
      }
    };

    const dados = await acoesWhatsapp.whatsapp_testar({ db }, {}, CHAMADOR);
    expect(dados.resultados).toHaveLength(1);
    expect(dados.resultados[0]).toMatchObject({
      numero: '11999999999',
      cadastrado: true,
      autorizado: true,
      planoPermite: true,
      pronto: true,
      ultimaMensagemEm: AGORA,
      ultimoStatus: 'processada'
    });
  });

  it('reconhece o cadastro quando o nono dígito diverge', async () => {
    const db = criarDb(estadoBase());
    db.dados.tenants.alpha.config.telefonesPermitidos = ['98984986360'];
    // A Meta entrega o mesmo celular sem o nono dígito.
    db.dados.whatsapp_atividade = {
      alpha: {
        9884986360: { ultimaMensagemEm: AGORA, ultimoStatus: 'processada' }
      }
    };

    const dados = await acoesWhatsapp.whatsapp_testar(
      { db }, { telefone: '559884986360' }, CHAMADOR
    );
    expect(dados.resultados[0]).toMatchObject({
      cadastrado: true,
      autorizado: true,
      pronto: true,
      ultimaMensagemEm: AGORA,
      ultimoStatus: 'processada'
    });
  });

  it('não grava o mesmo celular duas vezes com e sem o nono dígito', async () => {
    const db = criarDb(estadoBase());
    const dados = await acoesWhatsapp.whatsapp_salvar(
      { db }, { telefones: ['98984986360', '559884986360'] }, CHAMADOR
    );
    expect(dados.telefones).toHaveLength(1);
    expect(db.dados.tenants.alpha.config.telefonesPermitidos).toHaveLength(1);
  });

  it('aponta número não cadastrado quando o teste é feito antes de salvar', async () => {
    const db = criarDb(estadoBase());

    const dados = await acoesWhatsapp.whatsapp_testar(
      { db }, { telefone: '11999999999' }, CHAMADOR
    );
    expect(dados.resultados[0]).toMatchObject({
      cadastrado: false,
      pronto: false,
      motivo: 'numero_nao_cadastrado'
    });
  });

  it('marca trial encerrado e bloqueia o teste até o upgrade', async () => {
    const db = criarDb(estadoBase());
    db.dados.tenants.alpha.plano = 'free_trial';
    db.dados.tenants.alpha.trialExpiracao = AGORA - 1000;
    db.dados.tenants.alpha.config.telefonesPermitidos = ['11999999999'];

    const dados = await acoesWhatsapp.whatsapp_testar({ db }, {}, CHAMADOR);
    expect(dados.automacaoLiberada).toBe(false);
    expect(dados.trialVencido).toBe(true);
    expect(dados.resultados[0]).toMatchObject({
      pronto: false,
      planoPermite: false,
      motivo: 'trial_encerrado'
    });
  });

  it('libera o cadastro durante o trial vigente', async () => {
    const db = criarDb(estadoBase());
    db.dados.tenants.alpha.plano = 'free_trial';
    db.dados.tenants.alpha.trialExpiracao = AGORA + 5 * 86400000;

    const dados = await acoesWhatsapp.whatsapp_salvar(
      { db }, { telefones: ['11999999999'] }, CHAMADOR
    );
    expect(dados.automacaoLiberada).toBe(true);
    expect(dados.trialDiasRestantes).toBeGreaterThan(0);
  });

  it('formata telefones de 10 e 11 dígitos', () => {
    expect(formatarTelefone('11999999999')).toBe('(11) 99999-9999');
    expect(formatarTelefone('1133334444')).toBe('(11) 3333-4444');
  });
});

describe('WhatsApp — vínculo número ↔ usuário', () => {
  it('lista os números vinculados a usuários da empresa', async () => {
    const db = criarDb(estadoBase({
      users: {
        'admin@alpha,com': { tenantId: 'alpha', nome: 'Admin', whatsappId: '11999999999' },
        'chefe@beta,com': { tenantId: 'beta', whatsappId: '11888887777' }
      }
    }));
    const dados = await acoesWhatsapp.whatsapp_vinculos({ db }, {}, CHAMADOR);
    expect(dados.vinculos).toHaveLength(1);
    expect(dados.vinculos[0]).toMatchObject({
      email: 'admin@alpha.com', nome: 'Admin', numero: '11999999999',
      formatado: '(11) 99999-9999',
      // Sem código ativado e sem interação registrada: pendente.
      statusAtivacao: 'pendente', origemAtivacao: 'sem_interacao'
    });
  });

  it('vincula um número ao usuário e grava no passaporte e no perfil', async () => {
    const db = criarDb(estadoBase({ users: { 'admin@alpha,com': { tenantId: 'alpha', uid: 'u1' } } }));

    const dados = await acoesWhatsapp.whatsapp_vincular(
      { db }, { email: 'admin@alpha.com', telefone: '(11) 99999-9999' }, CHAMADOR
    );

    expect(dados.numero).toBe('11999999999');
    expect(db.dados.users['admin@alpha,com'].whatsappId).toBe('11999999999');
    expect(db.dados.profiles.u1.whatsappId).toBe('11999999999');
  });

  it('desvincula quando o telefone vem vazio', async () => {
    const db = criarDb(estadoBase({
      users: { 'admin@alpha,com': { tenantId: 'alpha', whatsappId: '11999999999' } }
    }));

    await acoesWhatsapp.whatsapp_vincular({ db }, { email: 'admin@alpha.com', telefone: '' }, CHAMADOR);

    expect(db.dados.users['admin@alpha,com'].whatsappId).toBeNull();
  });

  it('vincula mesmo sem passaporte global, resolvendo o perfil pelo Auth', async () => {
    const db = criarDb(estadoBase({
      profiles: { u9: { email: 'novo@alpha.com', tenantId: 'alpha', role: 'admin', name: 'Novo Admin' } }
    }));
    const auth = { getUserByEmail: async (email) => (email === 'novo@alpha.com' ? { uid: 'u9' } : null) };

    await acoesWhatsapp.whatsapp_vincular(
      { db, auth }, { email: 'novo@alpha.com', telefone: '11999999999' }, CHAMADOR
    );

    expect(db.dados.users['novo@alpha,com']).toMatchObject({
      uid: 'u9', tenantId: 'alpha', role: 'admin', whatsappId: '11999999999'
    });
    expect(db.dados.profiles.u9.whatsappId).toBe('11999999999');
  });

  it('recusa perfil de outra empresa mesmo sem passaporte global', async () => {
    const db = criarDb(estadoBase({
      profiles: { u7: { email: 'chefe@beta.com', tenantId: 'beta', role: 'admin' } }
    }));
    const auth = { getUserByEmail: async () => ({ uid: 'u7' }) };

    await expect(
      acoesWhatsapp.whatsapp_vincular({ db, auth }, { email: 'chefe@beta.com', telefone: '11999999999' }, CHAMADOR)
    ).rejects.toMatchObject({ status: 403, code: 'tenant_invalido' });
  });

  it('recusa usuário de outra empresa', async () => {
    const db = criarDb(estadoBase({ users: { 'chefe@beta,com': { tenantId: 'beta' } } }));
    await expect(
      acoesWhatsapp.whatsapp_vincular({ db }, { email: 'chefe@beta.com', telefone: '11999999999' }, CHAMADOR)
    ).rejects.toMatchObject({ status: 403, code: 'tenant_invalido' });
  });

  it('recusa número já vinculado a outro usuário da mesma empresa', async () => {
    const db = criarDb(estadoBase({
      users: {
        'admin@alpha,com': { tenantId: 'alpha' },
        'outro@alpha,com': { tenantId: 'alpha', whatsappId: '11999999999' }
      }
    }));
    await expect(
      acoesWhatsapp.whatsapp_vincular({ db }, { email: 'admin@alpha.com', telefone: '11999999999' }, CHAMADOR)
    ).rejects.toMatchObject({ status: 409, code: 'numero_em_uso' });
  });

  it('recusa número de usuário de outra empresa', async () => {
    const db = criarDb(estadoBase({
      users: {
        'admin@alpha,com': { tenantId: 'alpha' },
        'chefe@beta,com': { tenantId: 'beta', whatsappId: '11999999999' }
      }
    }));
    await expect(
      acoesWhatsapp.whatsapp_vincular({ db }, { email: 'admin@alpha.com', telefone: '11999999999' }, CHAMADOR)
    ).rejects.toMatchObject({ status: 409, code: 'numero_de_outra_empresa' });
  });

  it('recusa vincular número a conta super_admin sendo admin da empresa', async () => {
    const db = criarDb(estadoBase({
      profiles: { u10: { email: 'chefe@geral.com', role: 'super_admin', name: 'Chefe' } }
    }));
    const auth = { getUserByEmail: async () => ({ uid: 'u10' }) };

    await expect(
      acoesWhatsapp.whatsapp_vincular({ db, auth }, { email: 'chefe@geral.com', telefone: '11999999999' }, CHAMADOR)
    ).rejects.toMatchObject({ status: 403, code: 'sem_permissao' });
    expect(db.dados.users['chefe@geral,com']).toBeUndefined();
  });

  it('master vincula número a conta super_admin sem empresa no perfil', async () => {
    const db = criarDb(estadoBase({
      profiles: { u10: { email: 'chefe@geral.com', role: 'super_admin', name: 'Chefe' } }
    }));
    const auth = { getUserByEmail: async () => ({ uid: 'u10' }) };
    const master = { ehMaster: true, tenantId: null, email: 'master@geral.com' };

    const dados = await acoesWhatsapp.whatsapp_vincular(
      { db, auth }, { tenantId: 'alpha', email: 'chefe@geral.com', telefone: '11999999999' }, master
    );

    expect(dados.ok).toBe(true);
    expect(db.dados.users['chefe@geral,com']).toMatchObject({
      tenantId: 'alpha', role: 'super_admin', whatsappId: '11999999999'
    });
  });

  it('passaporte criado herda o status desativado do perfil', async () => {
    const db = criarDb(estadoBase({
      profiles: { u11: { email: 'fora@alpha.com', tenantId: 'alpha', role: 'rh', status: 'desativado' } }
    }));
    const auth = { getUserByEmail: async () => ({ uid: 'u11' }) };

    await acoesWhatsapp.whatsapp_vincular(
      { db, auth }, { email: 'fora@alpha.com', telefone: '11999999999' }, CHAMADOR
    );

    expect(db.dados.users['fora@alpha,com'].status).toBe('desativado');
  });

  it('vínculo faz o bot resolver o remetente; desvincular volta a recusar', async () => {
    const db = criarDb(estadoBase({
      users: { 'admin@alpha,com': { tenantId: 'alpha', uid: 'u1', role: 'admin' } }
    }));

    const antes = await autorizarRemetente(db, { from: '5511999999999' });
    expect(antes).toMatchObject({ ok: false, motivo: 'numero_nao_autorizado' });

    await acoesWhatsapp.whatsapp_vincular(
      { db }, { email: 'admin@alpha.com', telefone: '11999999999' }, CHAMADOR
    );
    const vinculado = await autorizarRemetente(db, { from: '5511999999999' });
    expect(vinculado).toMatchObject({ ok: true, tenantId: 'alpha', origem: 'users' });
    expect(vinculado.user.role).toBe('admin');

    await acoesWhatsapp.whatsapp_vincular(
      { db }, { email: 'admin@alpha.com', telefone: '' }, CHAMADOR
    );
    const depois = await autorizarRemetente(db, { from: '5511999999999' });
    expect(depois).toMatchObject({ ok: false, motivo: 'numero_nao_autorizado' });
  });
});
