// Aviso ao admin no WhatsApp quando o encarregado altera tarefa/medição
// (pedido do Tony, 22/12/2026). Mock total: nenhuma mensagem real.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import aviso from '../functions/whatsapp/aviso-admin-alteracao.js';
import { criarFakeDB, aprovacaoBase, DIA } from './helpers/fake-db.js';

const AGORA = Date.UTC(2026, 11, 22, 21, 30);
const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const chave = (v) => String(v || '').replace(/\D/g, '').slice(-10);
const variantes = (v) => [chave(v)];

function estadoBase() {
  return {
    tenants: {
      t1: {
        plano: 'pro',
        billingState: 'ativo',
        adminPhone: '98999990000',
        obras: [{ cod: 'OB1', nome: 'Timbumba' }, { cod: 'OB2', nome: 'Pindaí' }],
        tarefas: [],
        medicao: [],
        aprovacoes: {}
      }
    },
    profiles: {
      'uid-admin': { tenantId: 't1', role: 'admin', nome: 'Tony' },
      'uid-enc': { tenantId: 't1', role: 'encarregado', nome: 'Carlos Encarregado' }
    },
    users: {
      'admin@exemplo,com': { tenantId: 't1', role: 'admin', telefone: '98988880000' },
      'enc@exemplo,com': { tenantId: 't1', role: 'encarregado', telefone: '98977770000' }
    },
    whatsapp_atividade: {
      t1: {
        // Chaves da ultimaAtividade injetada nos testes + chaves
        // canônicas reais que a ativação consulta (verificação legada).
        '8999990000': { ultimaMensagemEm: AGORA - 60 * 1000 },
        '8988880000': { ultimaMensagemEm: AGORA - 60 * 1000 },
        '9899990000': { ultimaMensagemEm: AGORA - 60 * 1000 },
        '9888880000': { ultimaMensagemEm: AGORA - 60 * 1000 }
      }
    }
  };
}

function deps(db, enviados, extra = {}) {
  return {
    db, tenantId: 't1',
    responder: async (para, msg, opts) => { enviados.push({ para, msg, opts }); return { ok: true }; },
    chaveTelefone: chave, variantesTelefone: variantes,
    temModulo: () => true, tenantAtivo: () => true, agora: AGORA,
    ...extra
  };
}

const carimboEnc = {
  alteradoPor: 'Carlos Encarregado', alteradoPorRole: 'encarregado',
  alteradoEm: AGORA, alteradoVia: 'app'
};

describe('aviso admin — detecção de alteração do encarregado', () => {
  it('tarefa criada/concluída por encarregado (e alias mestre) gera aviso', () => {
    const nova = { cod: 'TF001', obra: 'OB1', desc: 'Rebocar parede', status: 'Pendente', ...carimboEnc };
    expect(aviso.detectarAlteracao({ tipo: 'tarefa', antes: null, depois: nova }))
      .toMatchObject({ acao: 'criou a tarefa', autor: 'Carlos Encarregado' });
    const concluida = { ...nova, status: 'Concluída', alteradoPorRole: 'mestre', alteradoEm: AGORA + 1 };
    expect(aviso.detectarAlteracao({ tipo: 'tarefa', antes: nova, depois: concluida }))
      .toMatchObject({ acao: 'concluiu a tarefa', detalhe: expect.stringContaining('Pendente → Concluída') });
  });

  it('admin alterando não se auto-notifica; sem carimbo não chuta autor', () => {
    const doAdmin = { obra: 'OB1', desc: 'X', status: 'Pendente', ...carimboEnc, alteradoPorRole: 'admin' };
    expect(aviso.detectarAlteracao({ tipo: 'tarefa', antes: null, depois: doAdmin })).toBeNull();
    const semCarimbo = { obra: 'OB1', desc: 'X', status: 'Pendente' };
    expect(aviso.detectarAlteracao({ tipo: 'tarefa', antes: null, depois: semCarimbo })).toBeNull();
    expect(aviso.detectarAlteracao({ tipo: 'tarefa', antes: semCarimbo, depois: null })).toBeNull();
  });

  it('reescrita sem mudança ou carimbo velho não avisa de novo', () => {
    const item = { obra: 'OB1', desc: 'X', status: 'Pendente', ...carimboEnc };
    expect(aviso.detectarAlteracao({ tipo: 'tarefa', antes: item, depois: { ...item } })).toBeNull();
    const soCarimbo = { ...item, alteradoEm: AGORA + 5000 };
    expect(aviso.detectarAlteracao({ tipo: 'tarefa', antes: item, depois: soCarimbo })).toBeNull();
  });

  it('medição aplicada via aprovação (avisoAdminEm) não avisa segunda vez', () => {
    const aplicada = {
      obra: 'OB1', servico: 'Alvenaria', qreal: 10, vtotal: 300,
      ...carimboEnc, avisoAdminEm: AGORA
    };
    expect(aviso.detectarAlteracao({ tipo: 'medicao', antes: null, depois: aplicada })).toBeNull();
    const direta = { ...aplicada };
    delete direta.avisoAdminEm;
    expect(aviso.detectarAlteracao({ tipo: 'medicao', antes: null, depois: direta }))
      .toMatchObject({ acao: 'registrou a medição', detalhe: expect.stringContaining('R$') });
  });
});

describe('aviso admin — envio', () => {
  it('tarefa do encarregado avisa admins com WhatsApp, dentro da janela, uma vez', async () => {
    const db = criarFakeDB(estadoBase());
    const enviados = [];
    const depois = { cod: 'TF001', obra: 'OB1', desc: 'Rebocar parede', status: 'Pendente', prazo: '2026-12-24', ...carimboEnc };
    const r = await aviso.avisarAdminsAlteracao({
      ...deps(db, enviados), tipo: 'tarefa', itemId: '0', antes: null, depois
    });
    expect(r).toMatchObject({ avisado: true, destinatarios: 2, enviados: 2, foraJanela: 0 });
    expect(enviados.map(e => e.para).sort()).toEqual(['98988880000', '98999990000']);
    expect(enviados[0].msg).toContain('Carlos Encarregado criou a tarefa');
    expect(enviados[0].msg).toContain('Rebocar parede (Timbumba)');
    expect(enviados[0].opts).toMatchObject({ tipo: 'text' });
    // Idempotência: mesma alteração de novo não reenvia
    const r2 = await aviso.avisarAdminsAlteracao({
      ...deps(db, enviados), tipo: 'tarefa', itemId: '0', antes: null, depois, agora: AGORA + DIA
    });
    expect(r2.avisado).toBe(false);
    expect(enviados).toHaveLength(2);
  });

  it('sem interação com o bot não envia template pago: pendente de ativação', async () => {
    const inicial = estadoBase();
    inicial.whatsapp_atividade = { t1: {} };
    const db = criarFakeDB(inicial);
    const enviados = [];
    const r = await aviso.avisarAdminsAlteracao({
      ...deps(db, enviados), tipo: 'tarefa', itemId: '0', antes: null,
      depois: { obra: 'OB1', desc: 'X', status: 'Pendente', ...carimboEnc }
    });
    // Sem atividade e sem registro: vínculo não verificado (ativação
    // obrigatória) — não é só janela fechada.
    expect(r).toMatchObject({ avisado: true, enviados: 0, pendentesAtivacao: 2 });
    expect(enviados).toHaveLength(0);
  });

  it('admin pendente de ativação não recebe mesmo dentro da janela (código errado)', async () => {
    const inicial = estadoBase();
    // adminPhone mandou mensagem há 1 min (janela aberta, atividade no
    // estado base), mas o vínculo está pendente explícito: código errado
    // não ativa. O outro admin, legado com atividade, recebe normal.
    inicial.whatsapp_ativacao = {
      t1: {
        'admin@exemplo,com': { numero: '98999990000', status: 'pendente' }
      }
    };
    const db = criarFakeDB(inicial);
    const enviados = [];
    const r = await aviso.avisarAdminsAlteracao({
      ...deps(db, enviados), tipo: 'tarefa', itemId: '0', antes: null,
      depois: { obra: 'OB1', desc: 'Rebocar parede', status: 'Pendente', ...carimboEnc }
    });
    expect(r).toMatchObject({
      avisado: true, destinatarios: 2, enviados: 1, foraJanela: 0, pendentesAtivacao: 1
    });
    expect(enviados.map(e => e.para)).toEqual(['98988880000']);
  });

  it('admin sem WhatsApp vinculado não recebe; escopo de obras é respeitado', async () => {
    const inicial = estadoBase();
    delete inicial.tenants.t1.adminPhone;
    inicial.users['admin@exemplo,com'] = {
      tenantId: 't1', role: 'admin', telefone: '98988880000', obrasPermitidas: ['OB2']
    };
    const db = criarFakeDB(inicial);
    const enviados = [];
    const r = await aviso.avisarAdminsAlteracao({
      ...deps(db, enviados), tipo: 'tarefa', itemId: '0', antes: null,
      depois: { obra: 'OB1', desc: 'X', status: 'Pendente', ...carimboEnc }
    });
    expect(r).toMatchObject({ avisado: true, destinatarios: 0, enviados: 0 });
    expect(enviados).toHaveLength(0);
  });

  it('gate de plano/módulo desligado não dispara', async () => {
    const db = criarFakeDB(estadoBase());
    const enviados = [];
    const r = await aviso.avisarAdminsAlteracao({
      ...deps(db, enviados, { temModulo: () => false }), tipo: 'medicao', itemId: '0', antes: null,
      depois: { obra: 'OB1', servico: 'Alvenaria', qreal: 10, vtotal: 300, ...carimboEnc }
    });
    expect(r).toMatchObject({ avisado: true, enviados: 0, motivo: 'sem_modulo_ou_inativo' });
    expect(enviados).toHaveLength(0);
  });

  it('medição pendente do encarregado avisa; de admin/engenheiro não', async () => {
    const db = criarFakeDB(estadoBase());
    const enviados = [];
    const ap = aprovacaoBase({
      tipo: 'medicao_fechamento', status: 'pendente', solicitadoPor: 'uid-enc',
      payload: { criar: true, item: { obra: 'OB1', servico: 'Alvenaria', qreal: 10, vtotal: 300, ...carimboEnc } }
    });
    const r = await aviso.avisarAdminsMedicaoPendente({
      ...deps(db, enviados), aprovacaoId: 'AP9', aprovacao: ap
    });
    expect(r).toMatchObject({ avisado: true, enviados: 2 });
    expect(enviados[0].msg).toContain('registrou a medição (aguardando aprovação)');
    expect(enviados[0].msg).toContain('Alvenaria (Timbumba)');

    const doAdmin = { ...ap, solicitadoPor: 'uid-admin' };
    const r2 = await aviso.avisarAdminsMedicaoPendente({
      ...deps(db, enviados), aprovacaoId: 'AP10', aprovacao: doAdmin
    });
    expect(r2.avisado).toBe(false);
    expect(enviados).toHaveLength(2);
  });

  it('array reescrito inteiro: só o item alterado pelo encarregado avisa', async () => {
    const db = criarFakeDB(estadoBase());
    const enviados = [];
    const antiga = { obra: 'OB1', desc: 'Antiga', status: 'Pendente', alteradoPor: 'Tony', alteradoPorRole: 'admin', alteradoEm: AGORA - DIA };
    const antes = [antiga, { obra: 'OB1', desc: 'Outra', status: 'Pendente' }];
    const depois = [antiga, { obra: 'OB1', desc: 'Outra', status: 'Concluída', ...carimboEnc }];
    const r = await aviso.avisarAdminsAlteracoes({
      ...deps(db, enviados), tipo: 'tarefa', antes, depois
    });
    expect(r).toMatchObject({ avisado: true, alteracoes: 1, enviados: 2 });
    expect(enviados[0].msg).toContain('concluiu a tarefa');
  });
});

describe('aviso admin — ligação no app e nas functions', () => {
  it('app carimba autoria nos salvamentos de tarefa e medição', () => {
    const app = read('public/js/app_core.js');
    expect(app).toContain('function carimbarAlteracao(item)');
    expect(app).toContain("u.role === 'mestre' ? 'encarregado'");
    const saveTarefa = app.slice(app.indexOf('async function saveTarefa()'), app.indexOf('async function editTarefa('));
    expect(saveTarefa).toContain('window.carimbarAlteracao?.(data)');
    const saveMedicao = app.slice(app.indexOf('async function saveMedicao()'), app.indexOf('async function editMedicao('));
    expect(saveMedicao).toContain('window.carimbarAlteracao?.(data)');
    expect(app).toContain('window.carimbarAlteracao?.(t);');
  });

  it('triggers registrados e dedup deny-all nas rules', () => {
    const index = read('functions/index.js');
    expect(index).toContain("exports.avisarAdminTarefaAlterada");
    expect(index).toContain("'tenants/{tenantId}/tarefas'");
    expect(index).toContain("exports.avisarAdminMedicaoAlterada");
    expect(index).toContain("'tenants/{tenantId}/medicao'");
    expect(index).toContain('avisarAdminsMedicaoPendente');
    const rules = JSON.parse(read('database.rules.json'));
    expect(rules.rules.whatsapp_aviso_admin).toEqual({ '.read': false, '.write': false });
  });
});
