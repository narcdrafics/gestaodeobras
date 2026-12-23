// Ativação obrigatória do admin no bot (decisão do Tony, 22/12/2026):
// número cadastrado nasce pendente; só ATIVAR <codigo> vindo daquele
// número verifica. Admin existente sem interação entra pendente; com
// atividade registrada, verificado legado. Pendente não recebe aviso.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { acoesWhatsapp } from '../functions/whatsapp_config.js';
import {
  detectarComandoAtivacao,
  mascararCodigoAtivacao,
  gerarCodigoAtivacao,
  confirmarCodigoAtivacao,
  statusVinculo,
  VALIDADE_CODIGO_MS,
  MAX_TENTATIVAS
} from '../functions/whatsapp/ativacao.js';
import { enviarLembretesTarefasAtrasadas } from '../functions/whatsapp/lembrete-tarefas.js';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const CHAMADOR = { ehMaster: false, tenantId: 'alpha', email: 'admin@alpha.com' };
const AGORA = 1_800_000_000_000;

function criarDb(estado = {}) {
  const dados = JSON.parse(JSON.stringify(estado));
  const ler = (caminho) => {
    let atual = dados;
    for (const parte of String(caminho).split('/').filter(Boolean)) {
      if (atual == null || typeof atual !== 'object') return null;
      atual = atual[parte];
    }
    return atual == null ? null : atual;
  };
  const escrever = (caminho, valor) => {
    const partes = String(caminho).split('/').filter(Boolean);
    let atual = dados;
    for (const parte of partes.slice(0, -1)) {
      if (!atual[parte] || typeof atual[parte] !== 'object') atual[parte] = {};
      atual = atual[parte];
    }
    const ultima = partes[partes.length - 1];
    if (valor == null) delete atual[ultima];
    else atual[ultima] = valor;
  };
  return {
    dados,
    ref(caminho) {
      return {
        once: async () => {
          const valor = ler(caminho);
          return { val: () => valor, exists: () => valor != null };
        },
        set: async (valor) => escrever(caminho, valor),
        update: async (valor) => escrever(caminho, { ...(ler(caminho) || {}), ...valor }),
        transaction: async (fn) => {
          const atual = ler(caminho);
          const novo = fn(atual == null ? null : JSON.parse(JSON.stringify(atual)));
          if (novo === undefined) {
            return { committed: false, snapshot: { val: () => atual } };
          }
          escrever(caminho, novo);
          return { committed: true, snapshot: { val: () => ler(caminho) } };
        }
      };
    }
  };
}

function estadoBase(extra = {}) {
  return {
    users: {
      'admin@alpha,com': {
        tenantId: 'alpha', uid: 'u1', nome: 'Admin', role: 'admin', whatsappId: '11999999999'
      }
    },
    tenants: {
      alpha: {
        status: 'ativo', billingState: 'ativo', plano: 'pro',
        emailAdmin: 'admin@alpha.com', config: {},
        usuarios: [{ email: 'admin@alpha.com', name: 'Admin', role: 'admin' }]
      }
    },
    ...extra
  };
}

describe('ativação — comando e código', () => {
  it('detecta ATIVAR 123456 e mascara o código para log', () => {
    expect(detectarComandoAtivacao('ATIVAR 123456')).toBe('123456');
    expect(detectarComandoAtivacao(' ativar: 123456 ')).toBe('123456');
    expect(detectarComandoAtivacao('ATIVAR 12345')).toBeNull();
    expect(detectarComandoAtivacao('quero ativar 123456 amanhã')).toBeNull();
    expect(mascararCodigoAtivacao('ATIVAR 123456')).toBe('ATIVAR ******');
    expect(mascararCodigoAtivacao('ativar:123456')).not.toContain('123456');
  });

  it('código certo do próprio número verifica e não fica gravado em claro', async () => {
    const db = criarDb(estadoBase());
    const gerado = await gerarCodigoAtivacao({
      db, tenantId: 'alpha', email: 'admin@alpha.com',
      numero: '11999999999', agora: AGORA, codigo: '123456'
    });
    expect(gerado.comando).toBe('ATIVAR 123456');
    const registro = db.dados.whatsapp_ativacao.alpha['admin@alpha,com'];
    expect(registro.status).toBe('pendente');
    expect(JSON.stringify(registro)).not.toContain('123456');

    const r = await confirmarCodigoAtivacao({
      db, tenantId: 'alpha', from: '5511999999999',
      texto: 'ATIVAR 123456', agora: AGORA + 1000
    });
    expect(r).toMatchObject({ ok: true, motivo: 'ativado' });
    expect(db.dados.whatsapp_ativacao.alpha['admin@alpha,com']).toMatchObject({
      status: 'verificado', codigoHash: null, origemVerificacao: 'codigo'
    });

    // Uso único: repetir não reativa nem quebra.
    const deNovo = await confirmarCodigoAtivacao({
      db, tenantId: 'alpha', from: '5511999999999',
      texto: 'ATIVAR 123456', agora: AGORA + 2000
    });
    expect(deNovo).toMatchObject({ ok: true, motivo: 'ja_verificado' });
  });

  it('código errado conta tentativa; esgotadas, nem o certo ativa', async () => {
    const db = criarDb(estadoBase());
    await gerarCodigoAtivacao({
      db, tenantId: 'alpha', email: 'admin@alpha.com',
      numero: '11999999999', agora: AGORA, codigo: '123456'
    });
    for (let i = 0; i < MAX_TENTATIVAS; i++) {
      const r = await confirmarCodigoAtivacao({
        db, tenantId: 'alpha', from: '5511999999999',
        texto: 'ATIVAR 000000', agora: AGORA + i
      });
      expect(r.ok).toBe(false);
    }
    expect(db.dados.whatsapp_ativacao.alpha['admin@alpha,com'].codigoHash).toBeNull();
    const certo = await confirmarCodigoAtivacao({
      db, tenantId: 'alpha', from: '5511999999999',
      texto: 'ATIVAR 123456', agora: AGORA + 10000
    });
    expect(certo).toMatchObject({ ok: false, motivo: 'codigo_expirado' });
  });

  it('código expirado não ativa', async () => {
    const db = criarDb(estadoBase());
    await gerarCodigoAtivacao({
      db, tenantId: 'alpha', email: 'admin@alpha.com',
      numero: '11999999999', agora: AGORA, codigo: '123456'
    });
    const r = await confirmarCodigoAtivacao({
      db, tenantId: 'alpha', from: '5511999999999',
      texto: 'ATIVAR 123456', agora: AGORA + VALIDADE_CODIGO_MS + 1
    });
    expect(r).toMatchObject({ ok: false, motivo: 'codigo_expirado' });
    expect(db.dados.whatsapp_ativacao.alpha['admin@alpha,com'].status).toBe('pendente');
  });

  it('código certo vindo de outro número não ativa o admin', async () => {
    const estado = estadoBase();
    estado.users['eng@alpha,com'] = {
      tenantId: 'alpha', nome: 'Eng', role: 'engenheiro', whatsappId: '11988887777'
    };
    const db = criarDb(estado);
    await gerarCodigoAtivacao({
      db, tenantId: 'alpha', email: 'admin@alpha.com',
      numero: '11999999999', agora: AGORA, codigo: '123456'
    });
    await gerarCodigoAtivacao({
      db, tenantId: 'alpha', email: 'eng@alpha.com',
      numero: '11988887777', agora: AGORA, codigo: '654321'
    });
    const r = await confirmarCodigoAtivacao({
      db, tenantId: 'alpha', from: '5511988887777',
      texto: 'ATIVAR 123456', agora: AGORA + 1000
    });
    expect(r).toMatchObject({ ok: false, motivo: 'codigo_invalido', email: 'eng@alpha.com' });
    expect(db.dados.whatsapp_ativacao.alpha['admin@alpha,com'].status).toBe('pendente');
    expect(db.dados.whatsapp_ativacao.alpha['admin@alpha,com'].tentativas).toBe(0);
  });

  it('regenerar invalida o anterior e respeita cooldown', async () => {
    const db = criarDb(estadoBase());
    await gerarCodigoAtivacao({
      db, tenantId: 'alpha', email: 'admin@alpha.com',
      numero: '11999999999', agora: AGORA, codigo: '111111'
    });
    await expect(gerarCodigoAtivacao({
      db, tenantId: 'alpha', email: 'admin@alpha.com', numero: '11999999999',
      agora: AGORA + 30000, codigo: '222222', respeitarCooldown: true
    })).rejects.toMatchObject({ code: 'ativacao_cooldown' });

    await gerarCodigoAtivacao({
      db, tenantId: 'alpha', email: 'admin@alpha.com', numero: '11999999999',
      agora: AGORA + 61000, codigo: '222222', respeitarCooldown: true
    });
    const antigo = await confirmarCodigoAtivacao({
      db, tenantId: 'alpha', from: '5511999999999',
      texto: 'ATIVAR 111111', agora: AGORA + 62000
    });
    expect(antigo.ok).toBe(false);
    const novo = await confirmarCodigoAtivacao({
      db, tenantId: 'alpha', from: '5511999999999',
      texto: 'ATIVAR 222222', agora: AGORA + 63000
    });
    expect(novo).toMatchObject({ ok: true, motivo: 'ativado' });
  });

  it('status legado: atividade registrada verifica; sem atividade, pendente', () => {
    expect(statusVinculo({
      registro: null, numero: '11999999999',
      atividade: { ultimaMensagemEm: AGORA }
    })).toMatchObject({ status: 'verificado', origem: 'atividade_legada' });
    expect(statusVinculo({ registro: null, numero: '11999999999', atividade: null }))
      .toMatchObject({ status: 'pendente', origem: 'sem_interacao' });
    // Pendente explícito vence atividade: mensagem qualquer não ativa.
    expect(statusVinculo({
      registro: { status: 'pendente', numero: '1199999999', codigoHash: 'x', expiraEm: AGORA + 1000 },
      numero: '11999999999', atividade: { ultimaMensagemEm: AGORA }, agora: AGORA
    })).toMatchObject({ status: 'pendente', origem: 'codigo' });
    expect(statusVinculo({ registro: null, numero: '', atividade: null }).status)
      .toBe('sem_numero');
  });
});

describe('ativação — vínculo e admins existentes', () => {
  it('vincular número novo nasce pendente com código; confirmar ativa', async () => {
    const estado = estadoBase();
    delete estado.users['admin@alpha,com'].whatsappId;
    const db = criarDb(estado);
    const dados = await acoesWhatsapp.whatsapp_vincular(
      { db }, { email: 'admin@alpha.com', telefone: '11999999999' }, CHAMADOR
    );
    expect(dados.ativacao.status).toBe('pendente');
    expect(dados.ativacao.codigo).toMatch(/^\d{6}$/);
    expect(db.dados.whatsapp_ativacao.alpha['admin@alpha,com'].status).toBe('pendente');

    const r = await confirmarCodigoAtivacao({
      db, tenantId: 'alpha', from: '5511999999999',
      texto: dados.ativacao.comando, agora: Date.now()
    });
    expect(r.ok).toBe(true);

    // Revincular o mesmo número verificado não reseta nem gera código.
    const deNovo = await acoesWhatsapp.whatsapp_vincular(
      { db }, { email: 'admin@alpha.com', telefone: '11999999999' }, CHAMADOR
    );
    expect(deNovo.ativacao).toMatchObject({ status: 'verificado', codigo: null });
  });

  it('trocar o número invalida o código anterior e volta a pendente', async () => {
    const db = criarDb(estadoBase());
    const primeiro = await acoesWhatsapp.whatsapp_vincular(
      { db }, { email: 'admin@alpha.com', telefone: '11988887777' }, CHAMADOR
    );
    const segundo = await acoesWhatsapp.whatsapp_vincular(
      { db }, { email: 'admin@alpha.com', telefone: '11977776666' }, CHAMADOR
    );
    expect(segundo.ativacao.status).toBe('pendente');
    if (primeiro.ativacao.codigo !== segundo.ativacao.codigo) {
      const antigo = await confirmarCodigoAtivacao({
        db, tenantId: 'alpha', from: '5511977776666',
        texto: primeiro.ativacao.comando, agora: Date.now()
      });
      expect(antigo.ok).toBe(false);
    }
    const novo = await confirmarCodigoAtivacao({
      db, tenantId: 'alpha', from: '5511977776666',
      texto: segundo.ativacao.comando, agora: Date.now()
    });
    expect(novo.ok).toBe(true);
  });

  it('desvincular apaga o estado de ativação', async () => {
    const db = criarDb(estadoBase());
    await acoesWhatsapp.whatsapp_vincular(
      { db }, { email: 'admin@alpha.com', telefone: '11988887777' }, CHAMADOR
    );
    expect(db.dados.whatsapp_ativacao.alpha['admin@alpha,com']).toBeTruthy();
    const dados = await acoesWhatsapp.whatsapp_vincular(
      { db }, { email: 'admin@alpha.com', telefone: '' }, CHAMADOR
    );
    expect(dados.ativacao.status).toBe('sem_numero');
    expect(db.dados.whatsapp_ativacao.alpha['admin@alpha,com']).toBeUndefined();
  });

  it('status cobra admin sem número e pendente; legado com atividade não cobra', async () => {
    const estado = estadoBase();
    estado.tenants.alpha.usuarios = [
      { email: 'admin@alpha.com', name: 'Admin', role: 'admin' },
      { email: 'sem@alpha.com', name: 'Sem Numero', role: 'admin' },
      { email: 'legado@alpha.com', name: 'Legado', role: 'admin' }
    ];
    estado.users['legado@alpha,com'] = {
      tenantId: 'alpha', nome: 'Legado', role: 'admin', whatsappId: '11977776666'
    };
    estado.whatsapp_atividade = {
      alpha: { '1177776666': { ultimaMensagemEm: AGORA } }
    };
    const db = criarDb(estado);
    const dados = await acoesWhatsapp.whatsapp_ativacao_status({ db }, {}, CHAMADOR);
    expect(dados.completo).toBe(false);
    expect(dados.pendencias.map((a) => a.email).sort())
      .toEqual(['admin@alpha.com', 'sem@alpha.com']);
    expect(dados.admins.find((a) => a.email === 'legado@alpha.com'))
      .toMatchObject({ statusAtivacao: 'verificado', origemAtivacao: 'atividade_legada' });
    expect(dados.pendencias.find((a) => a.email === 'sem@alpha.com'))
      .toMatchObject({ statusAtivacao: 'sem_numero' });
  });

  it('gerar código pela ação exige número vinculado', async () => {
    const estado = estadoBase();
    estado.tenants.alpha.usuarios.push({ email: 'sem@alpha.com', name: 'Sem', role: 'admin' });
    const db = criarDb(estado);
    await expect(acoesWhatsapp.whatsapp_ativacao_codigo(
      { db }, { email: 'sem@alpha.com' }, CHAMADOR
    )).rejects.toMatchObject({ code: 'sem_numero' });

    const dados = await acoesWhatsapp.whatsapp_ativacao_codigo(
      { db }, { email: 'admin@alpha.com' }, CHAMADOR
    );
    expect(dados.ativacao.codigo).toMatch(/^\d{6}$/);
    const r = await confirmarCodigoAtivacao({
      db, tenantId: 'alpha', from: '5511999999999',
      texto: dados.ativacao.comando, agora: Date.now()
    });
    expect(r.ok).toBe(true);
  });
});

  it('número legado só no perfil: gerar código cria o passaporte canônico', async () => {
    const estado = estadoBase();
    delete estado.users['admin@alpha,com'];
    estado.profiles = {
      u1: {
        email: 'admin@alpha.com', tenantId: 'alpha', name: 'Admin',
        role: 'admin', whatsappId: '11999999999'
      }
    };
    const db = criarDb(estado);
    const auth = { getUserByEmail: async () => ({ uid: 'u1' }) };
    const dados = await acoesWhatsapp.whatsapp_ativacao_codigo(
      { db, auth }, { email: 'admin@alpha.com' }, CHAMADOR
    );
    expect(dados.ativacao.codigo).toMatch(/^\d{6}$/);
    expect(db.dados.users['admin@alpha,com']).toMatchObject({
      tenantId: 'alpha', role: 'admin', whatsappId: '11999999999'
    });
    const r = await confirmarCodigoAtivacao({
      db, tenantId: 'alpha', from: '5511999999999',
      texto: dados.ativacao.comando, agora: Date.now()
    });
    expect(r.ok).toBe(true);
  });

  it('papel do perfil vence lista velha do tenant na cobrança', async () => {
    const estado = estadoBase();
    estado.tenants.alpha.usuarios = [
      { email: 'promovido@alpha.com', name: 'Promovido', role: 'engenheiro' }
    ];
    estado.tenants.alpha.emailAdmin = 'dono@alpha.com';
    estado.profiles = {
      u9: { email: 'promovido@alpha.com', tenantId: 'alpha', name: 'Promovido', role: 'admin' }
    };
    const db = criarDb(estado);
    const dados = await acoesWhatsapp.whatsapp_ativacao_status({ db }, {}, CHAMADOR);
    expect(dados.pendencias.map((a) => a.email)).toContain('promovido@alpha.com');
  });

describe('ativação — destinatários dos avisos', () => {
  it('lembrete pula pendente e envia só ao verificado', async () => {
    const db = criarDb({
      tenants: {
        alpha: {
          nome: 'Alpha', plano: 'pro',
          tarefas: [{ cod: 'TF1', obra: 'OB1', desc: 'Rebocar', status: 'Pendente', prazo: '2026-12-10' }],
          obras: [{ cod: 'OB1', nome: 'Obra', status: 'ativa' }]
        }
      },
      users: {
        'pendente@alpha,com': { tenantId: 'alpha', nome: 'Pendente', role: 'admin', whatsappId: '11999999999' },
        'ok@alpha,com': { tenantId: 'alpha', nome: 'Ok', role: 'admin', whatsappId: '11988887777' }
      },
      whatsapp_ativacao: {
        alpha: {
          'pendente@alpha,com': { status: 'pendente', numero: '1199999999', codigoHash: 'x', expiraEm: AGORA + 1000 },
          'ok@alpha,com': { status: 'verificado', numero: '1188887777', verificadoEm: AGORA }
        }
      },
      whatsapp_atividade: { alpha: { '1188887777': { ultimaMensagemEm: AGORA } } }
    });
    const enviados = [];
    const resumo = await enviarLembretesTarefasAtrasadas({
      db, hoje: '2026-12-22', agora: AGORA + 1000,
      responder: async (para, msg, opts) => { enviados.push({ para, msg, opts }); return { ok: true }; },
      temModulo: () => true,
      tenantAtivo: () => true
    });
    expect(enviados).toHaveLength(1);
    expect(enviados[0].para).toContain('88887777');
    expect(resumo).toMatchObject({ enviados: 1, pendentesAtivacao: 1 });
  });
});

describe('ativação — UI e fiação', () => {
  it('banner no Dashboard, painel e código na Administração', () => {
    expect(read('public/pages/dashboard.html')).toContain('id="dash-whatsapp-ativacao"');
    const admin = read('public/pages/admin.html');
    expect(admin).toContain('id="wa-ativacao-admin"');
    expect(admin).toContain('id="wa-ativacao-codigo"');
    expect(admin).toContain('Ativação obrigatória');

    const ui = read('public/js/whatsapp_admin.js');
    expect(ui).toContain('whatsapp_ativacao_status');
    expect(ui).toContain('whatsapp_ativacao_codigo');
    expect(ui).toContain('renderWhatsappAtivacaoBanner');
    expect(ui).toContain('Pendente de ativação');
    expect(ui).toContain('wa.me/');
    // Código nunca persiste no navegador.
    expect(ui).not.toMatch(/localStorage[^\n]*codigo/i);
    expect(ui).not.toMatch(/sessionStorage[^\n]*codigo/i);

    const app = read('public/js/app_core.js');
    expect(app).toContain('renderWhatsappAtivacaoBanner');
    expect(app).toContain('Ativar o WhatsApp do admin');
    expect(app).toContain('WA_ATIVACAO_ADMIN');

    const css = read('public/css/app.css');
    expect(css).toContain('.wa-ativacao-banner');
    expect(css).toContain('rgba(var(--brand-rgb), .12)');
    expect(css).toContain('var(--ux-ink)');
  });

  it('webhook intercepta ATIVAR antes do GPT e mascara o código no log', () => {
    const index = read('functions/index.js');
    expect(index).toContain('detectarComandoAtivacao(txt)');
    expect(index).toContain('confirmarCodigoAtivacao({');
    expect(index).toContain('mascararCodigoAtivacao(textoTarefa)');
    expect(index.indexOf('detectarComandoAtivacao(txt)'))
      .toBeLessThan(index.indexOf('detectarComandoConcluir(txt)'));
  });

  it('nó de ativação é deny-all nas rules', () => {
    const rules = JSON.parse(read('database.rules.json')).rules;
    expect(rules.whatsapp_ativacao['.read']).toBe(false);
    expect(rules.whatsapp_ativacao['.write']).toBe(false);
  });
});
