// Correção de medição com aprovação do admin (regra do Tony, 22/12/2026):
// encarregado/engenheiro submete (quantidade, data, foto, etapa), a original
// não muda, só admin decide; medição já paga/compensada também vai pro admin
// e a compensação de adiantamento recalcula na aprovação.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import aprovacoes from '../functions/aprovacoes.js';
import aprovacoesApi from '../functions/aprovacoes-api.js';
import aviso from '../functions/whatsapp/aviso-correcao-medicao.js';
import { chaveTelefone, variantesTelefone } from '../functions/whatsapp_auth.js';
import { criarFakeDB, aprovacaoBase, DIA } from './helpers/fake-db.js';

const { papelPodeDecidir, podeAplicar, aplicarAprovacaoPorId, aoEscreverAprovacao } = aprovacoes;
const AGORA = Date.UTC(2026, 11, 22, 12);

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function estadoBase() {
  return {
    tenants: {
      t1: {
        plano: 'pro',
        billingState: 'ativo',
        adminPhone: '98999990000',
        orcamento: [{
          id: 'SVC1', obra: 'OB1', etapa: 'Estrutura', desc: 'Alvenaria',
          empreiteiro: 'Edmilson', qtd: 177, vunit: 30
        }],
        financeiro: [{
          id: 'AD1', tipo: 'Adiantamento', obra: 'OB1', forn: 'Edmilson',
          data: '01/12/2026', prev: 2100, real: 2100, status: 'Pago', valpago: 2100
        }],
        medicao: [
          {
            obra: 'OB1', etapa: 'Estrutura', servico: 'Alvenaria', serviceId: 'SVC1',
            equipe: 'Edmilson', semana: '2026-12-10', qreal: 71.25, qant: 0,
            qacum: 71.25, vunit: 30, vtotal: 2137.5, aprovacao: 'Aprovada',
            pgtoStatus: 'Pago', compensado: 637.5,
            compensadoDe: [{ idx: 0, id: 'AD1', data: '01/12/2026', forn: 'Edmilson', valor: 637.5 }],
            liquido: 1500, valpago: 1500, photos: ['https://exemplo/f1.jpg']
          }
        ],
        aprovacoes: {}
      }
    },
    profiles: {
      'uid-admin': { tenantId: 't1', role: 'admin' },
      'uid-enc': { tenantId: 't1', role: 'encarregado' },
      'uid-eng': { tenantId: 't1', role: 'engenheiro' }
    },
    users: {
      'admin@exemplo,com': { tenantId: 't1', role: 'admin', telefone: '98988880000' },
      'enc@exemplo,com': { tenantId: 't1', role: 'encarregado', telefone: '98977770000' }
    },
    auditoria: {},
    notificacoes: {}
  };
}

function correcao(sobrescrever = {}) {
  return aprovacaoBase({
    solicitadoEm: AGORA - DIA,
    expiraEm: AGORA + DIA * 14,
    tipo: 'medicao_correcao',
    solicitadoPor: 'uid-enc',
    payload: {
      indice: 0,
      obra: 'OB1',
      motivo: 'Quantidade conferida no local estava errada',
      antes: {
        obra: 'OB1', etapa: 'Estrutura', servico: 'Alvenaria', semana: '2026-12-10',
        qreal: 71.25, pgtoStatus: 'Pago', photos: ['https://exemplo/f1.jpg']
      },
      depois: {
        semana: '2026-12-11', etapa: 'Estrutura', servico: 'Alvenaria',
        serviceId: 'SVC1', orcKey: 'SVC1', equipe: 'Edmilson',
        qreal: 80, vunit: 30, qprev: 177,
        photos: ['https://exemplo/f1.jpg', 'https://exemplo/f2.jpg'],
        photoUrl: 'https://exemplo/f1.jpg'
      }
    },
    ...sobrescrever
  });
}

function preparar(ap) {
  const inicial = estadoBase();
  inicial.tenants.t1.aprovacoes = { AP1: ap };
  return criarFakeDB(inicial);
}

describe('correção de medição — autoridade', () => {
  it('só admin decide: encarregado, engenheiro e RH com módulo não decidem', () => {
    const ap = correcao();
    expect(papelPodeDecidir('admin', ap)).toBe(true);
    expect(papelPodeDecidir('super_admin', ap)).toBe(true);
    expect(papelPodeDecidir('encarregado', ap)).toBe(false);
    expect(papelPodeDecidir('engenheiro', { ...ap, notificarAdmin: true })).toBe(false);
    const modulos = { aprovacoes: true, medicao: true };
    expect(papelPodeDecidir('rh', ap, modulos)).toBe(false);
    expect(aprovacoesApi.papelPodeDecidir('rh', ap, modulos)).toBe(false);
    expect(aprovacoesApi.papelPodeDecidir('admin', ap, modulos)).toBe(true);
  });

  it('quem submete não aprova o próprio pedido', () => {
    const ap = correcao({ decididoPor: 'uid-enc' });
    expect(podeAplicar(ap, AGORA)).toMatchObject({ ok: false, motivo: 'auto_aprovacao' });
  });

  it('rules: encarregado e engenheiro submetem medicao_correcao; RH não', () => {
    const rules = read('database.rules.json');
    const aprov = rules.slice(rules.indexOf('"aprovacoes"'));
    // Criação gerada: encarregado/engenheiro submetem correção; RH não
    // (o ramo do RH não cita o tipo na criação).
    expect(aprov).toContain("permissoesRoles/encarregado/medicoes");
    expect(aprov).toContain("permissoesRoles/engenheiro/medicoes");
    const trechoRh = aprov.slice(aprov.indexOf("permissoesRoles/rh/estoque"));
    expect(trechoRh.slice(0, trechoRh.indexOf("data.exists()"))).not.toContain("medicao_correcao");
    expect(rules).toContain("newData.val() === 'medicao_correcao'");
  });
});

describe('correção de medição — aplicação', () => {
  it('aprovação atualiza quantidade/data/fotos e recalcula totais e compensação (medição paga não trava)', async () => {
    const db = preparar(correcao());
    const res = await aplicarAprovacaoPorId(db, 't1', 'AP1', AGORA);
    expect(res.aplicado).toBe(true);
    const m = db.ler('tenants/t1/medicao/0');
    expect(m.qreal).toBe(80);
    expect(m.semana).toBe('2026-12-11');
    expect(m.photos).toHaveLength(2);
    expect(m.qant).toBe(0);
    expect(m.qacum).toBe(80);
    expect(m.vtotal).toBe(2400);
    // Caixa já entregue (1.500) entra primeiro; a compensação recalcula
    // só sobre a falta de 900 do total corrigido, sem inventar caixa novo.
    expect(m.compensado).toBe(900);
    expect(m.liquido).toBe(1500);
    expect(m.valpago).toBe(1500);
    expect(m.pgtoStatus).toBe('Pago');
    expect(m.ultimaCorrecao).toMatchObject({
      solicitadoPor: 'uid-enc', decididoPor: 'uid-admin',
      motivo: 'Quantidade conferida no local estava errada'
    });
    // Auditoria com antes/depois
    const auditoria = Object.values(db.ler('auditoria/t1') || {});
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0]).toMatchObject({ acao: 'medicao_correcao', ator: 'uid-admin', solicitadoPor: 'uid-enc' });
    expect(auditoria[0].antes.qreal).toBe(71.25);
    expect(auditoria[0].depois.qreal).toBe(80);
  });

  it('correção menor que o adiantamento: compensa só o valor, resto pendente', async () => {
    const ap = correcao();
    ap.payload.depois.qreal = 10; // vtotal 300
    const db = preparar(ap);
    expect((await aplicarAprovacaoPorId(db, 't1', 'AP1', AGORA)).aplicado).toBe(true);
    const m = db.ler('tenants/t1/medicao/0');
    expect(m.vtotal).toBe(300);
    // Caixa já entregue cobre o total corrigido: compensação volta ao pool.
    expect(m.compensado).toBe(0);
    expect(m.liquido).toBe(300);
    expect(m.valpago).toBe(300);
  });

  it('recusa mantém a medição original intacta', async () => {
    const ap = correcao({ status: 'pendente' });
    const db = preparar(ap);
    const res = await aoEscreverAprovacao(db, 't1', 'AP1', { ...ap, status: 'rejeitado', motivo: 'Não confere' }, ap, AGORA);
    expect(res).toMatchObject({ ignorado: true });
    expect(db.ler('tenants/t1/medicao/0')).toMatchObject({ qreal: 71.25, vtotal: 2137.5, compensado: 637.5 });
  });

  it('medição alterada desde a submissão não é sobrescrita', async () => {
    const db = preparar(correcao());
    const estado = db.state;
    estado.tenants.t1.medicao[0].qreal = 90;
    const res = await aplicarAprovacaoPorId(db, 't1', 'AP1', AGORA);
    expect(res.aplicado).toBe(false);
    expect(db.ler('tenants/t1/medicao/0/qreal')).toBe(90);
    expect(db.ler('tenants/t1/aprovacoes/AP1/status')).toBe('erro');
  });

  it('correção não muda obra nem status de pagamento', async () => {
    const ap = correcao();
    ap.payload.depois.obra = 'OB2';
    ap.payload.depois.pgtoStatus = 'Pendente';
    const db = preparar(ap);
    expect((await aplicarAprovacaoPorId(db, 't1', 'AP1', AGORA)).aplicado).toBe(true);
    const m = db.ler('tenants/t1/medicao/0');
    expect(m.obra).toBe('OB1');
    expect(m.pgtoStatus).toBe('Pago');
  });
});

describe('correção de medição — aviso WhatsApp ao admin', () => {
  const chave = chaveTelefone;
  const variantes = variantesTelefone;

  it('monta mensagem com antes → depois e motivo', () => {
    const msg = aviso.montarMensagemCorrecao(correcao());
    expect(msg).toContain('Correção de medição');
    expect(msg).toContain('71.25 → 80');
    expect(msg).toContain('Quantidade conferida');
  });

  it('envia só dentro da janela de 24h, uma vez, para adminPhone + admins com telefone', async () => {
    const inicial = estadoBase();
    inicial.tenants.t1.aprovacoes = { AP1: correcao({ status: 'pendente' }) };
    inicial.whatsapp_atividade = {
      t1: { '9899990000': { ultimaMensagemEm: AGORA - 60 * 1000 } }
      // Outro admin sem atividade nem ativação: pendente, não recebe.
    };
    const db = criarFakeDB(inicial);
    const enviados = [];
    const responder = async (para, msg, opts) => { enviados.push({ para, msg, opts }); return { ok: true }; };
    const r = await aviso.avisarAdminsCorrecaoMedicao({
      db, tenantId: 't1', aprovacaoId: 'AP1', aprovacao: correcao({ status: 'pendente' }),
      responder, chaveTelefone: chave, variantesTelefone: variantes, agora: AGORA
    });
    expect(r).toMatchObject({ avisado: true, destinatarios: 2, enviados: 1, foraJanela: 0, pendentesAtivacao: 1 });
    expect(enviados[0].para).toBe('98999990000');
    expect(enviados[0].opts).toMatchObject({ tipo: 'text' });
    expect(db.ler('tenants/t1/aprovacoes/AP1/avisoWhatsapp')).toMatchObject({ enviados: 1, foraJanela: 0, pendentesAtivacao: 1 });
    // Segunda chamada não reenvia
    const r2 = await aviso.avisarAdminsCorrecaoMedicao({
      db, tenantId: 't1', aprovacaoId: 'AP1', aprovacao: correcao({ status: 'pendente' }),
      responder, chaveTelefone: chave, variantesTelefone: variantes, agora: AGORA + DIA
    });
    expect(r2.avisado).toBe(false);
    expect(enviados).toHaveLength(1);
  });
});

describe('correção de medição — UI', () => {
  it('saveMedicao desvia edição de encarregado/engenheiro com motivo e antes/depois', () => {
    const app = read('public/js/app_core.js');
    const save = app.slice(app.indexOf('async function saveMedicao()'), app.indexOf('async function editMedicao('));
    expect(save).toContain("'medicao_correcao'");
    expect(save).toContain('md-correcao-motivo');
    expect(save).toContain("papelCorrecao === 'encarregado'");
    expect(save).toContain("papelCorrecao === 'engenheiro'");
  });

  it('badge na tela de Medições e tipo na tela de Aprovações, paleta ux', () => {
    expect(read('public/pages/medicao.html')).toContain('med-correcoes-pendentes');
    expect(read('public/pages/aprovacoes.html')).toContain('value="medicao_correcao"');
    expect(read('public/modals/modal-medicao.html')).toContain('md-correcao-motivo');
    const css = read('public/css/app.css');
    const bloco = css.slice(css.indexOf('.medicao-page .med-correcoes-pendentes'));
    expect(bloco.slice(0, 500)).toContain('var(--ux-surface-2)');
    expect(bloco.slice(0, 500)).not.toMatch(/--bg3|--text3/);
    const ui = read('public/js/aprovacoes_ui.js');
    expect(ui).toContain("medicao_correcao: 'Correção de medição'");
    expect(ui).toContain("ap.tipo === 'medicao_correcao' || ap.tipo === 'medicao_fechamento') return false");
  });
});
