import { describe, it, expect } from 'vitest';
import { buildObraReport } from './utils_wrapper.js';

const HOJE = '2026-11-12';

function dbMin({ financeiro = [], medicao = [] } = {}) {
  return {
    config: { nomeEmpresa: 'Teste', logoUrl: '' },
    obras: [{ cod: 'OB1', nome: 'Obra 1', status: 'Em andamento', orc: 100000, mestre: '' }],
    orcamento: [],
    financeiro,
    presenca: [],
    medicao,
    almocos: [],
    tarefas: [],
    compras: []
  };
}

const manual = (over = {}) => ({
  data: '2026-11-12', obra: 'OB1', etapa: 'Alvenaria', tipo: 'Empreiteiro',
  desc: 'Pagamento', real: 5000, prev: 5000, status: 'Pago', ...over
});

const med = (over = {}) => ({
  semana: '2026-11-10', obra: 'OB1', etapa: 'Alvenaria', servico: 'Laje',
  equipe: 'João', qprev: 10, qreal: 5, vtotal: 2000, pgtoStatus: 'Pendente', ...over
});

describe('buildObraReport: manual de Empreiteiro só some com medição do MESMO serviço', () => {
  it('(a) auditoria: manual R$ 5.000 (serviço A) + medição R$ 2.000 (serviço B, mesma etapa) = R$ 7.000', () => {
    const db = dbMin({
      financeiro: [manual({ desc: 'Pagamento reboco', forn: 'Maria' })],
      medicao: [med({ servico: 'Laje', equipe: 'João' })]
    });
    const r = buildObraReport(db, 'OB1', { hoje: HOJE });
    expect(r.resumo.totalRealizado).toBe(7000);
    expect(r.duplicados).toHaveLength(0);
    expect(r.entradas.some(e => e.desc === 'Pagamento reboco')).toBe(true);
  });

  it('(b1) mesmo serviço via empreiteiro: manual de João + medição da equipe João = sem dupla contagem', () => {
    const db = dbMin({
      financeiro: [manual({ desc: 'Pagamento laje', forn: 'João' })],
      medicao: [med({ servico: 'Laje', equipe: 'João' })]
    });
    const r = buildObraReport(db, 'OB1', { hoje: HOJE });
    expect(r.resumo.totalRealizado).toBe(2000);
    expect(r.duplicados).toHaveLength(1);
    expect(r.entradas.some(e => e.desc === 'Pagamento laje')).toBe(false);
  });

  it('(b2) mesmo serviço via descrição: manual sem forn que cita o serviço medido = sem dupla contagem', () => {
    const db = dbMin({
      financeiro: [manual({ desc: 'Pagamento da laje' })],
      medicao: [med({ servico: 'Laje', equipe: 'Equipe A' })]
    });
    const r = buildObraReport(db, 'OB1', { hoje: HOJE });
    expect(r.resumo.totalRealizado).toBe(2000);
    expect(r.duplicados).toHaveLength(1);
  });

  it('(b3) mesmo serviço via serviceId: manual e medição com o mesmo serviceId, etapas diferentes = sem dupla contagem', () => {
    const db = dbMin({
      financeiro: [manual({ etapa: 'Acabamento', serviceId: 'svc-1', desc: 'Pagamento laje' })],
      medicao: [med({ servico: 'Laje', serviceId: 'svc-1' })]
    });
    const r = buildObraReport(db, 'OB1', { hoje: HOJE });
    expect(r.resumo.totalRealizado).toBe(2000);
    expect(r.duplicados).toHaveLength(1);
  });

  it('(b4) serviceId diferente = serviços diferentes: manual é mantida', () => {
    const db = dbMin({
      financeiro: [manual({ serviceId: 'svc-2', desc: 'Pagamento reboco' })],
      medicao: [med({ servico: 'Laje', serviceId: 'svc-1' })]
    });
    const r = buildObraReport(db, 'OB1', { hoje: HOJE });
    expect(r.resumo.totalRealizado).toBe(7000);
    expect(r.duplicados).toHaveLength(0);
  });

  it('(c) manual sem nenhuma medição na etapa é mantida', () => {
    const db = dbMin({
      financeiro: [manual({ etapa: 'Acabamento', desc: 'Pintura terceirizada' })],
      medicao: [med({ etapa: 'Alvenaria' })]
    });
    const r = buildObraReport(db, 'OB1', { hoje: HOJE });
    expect(r.resumo.totalRealizado).toBe(7000);
    expect(r.duplicados).toHaveLength(0);
  });

  it('(d) duas manuais em serviços diferentes da mesma etapa, sem medição, somam as duas', () => {
    const db = dbMin({
      financeiro: [
        manual({ desc: 'Pagamento reboco', forn: 'Maria' }),
        manual({ desc: 'Pagamento laje', forn: 'João', real: 3000, prev: 3000 })
      ],
      medicao: []
    });
    const r = buildObraReport(db, 'OB1', { hoje: HOJE });
    expect(r.resumo.totalRealizado).toBe(8000);
    expect(r.duplicados).toHaveLength(0);
  });

  it('(e) medição rejeitada não derruba a manual: só a manual conta', () => {
    const db = dbMin({
      financeiro: [manual({ desc: 'Pagamento laje', forn: 'João' })],
      medicao: [med({ servico: 'Laje', equipe: 'João', aprovacao: 'Rejeitada' })]
    });
    const r = buildObraReport(db, 'OB1', { hoje: HOJE });
    expect(r.resumo.totalRealizado).toBe(5000);
    expect(r.duplicados).toHaveLength(0);
    expect(r.entradas.some(e => e.desc === 'Pagamento laje')).toBe(true);
  });

  it('(f) limitação conhecida: mesmo empreiteiro, mesma etapa, serviço diferente continua contando como duplicado', () => {
    const db = dbMin({
      financeiro: [manual({ desc: 'Pagamento reboco', forn: 'João' })],
      medicao: [med({ servico: 'Laje', equipe: 'João' })]
    });
    const r = buildObraReport(db, 'OB1', { hoje: HOJE });
    expect(r.resumo.totalRealizado).toBe(2000);
    expect(r.duplicados).toHaveLength(1);
  });

  it('(g) manual sem etapa não é derrubada por medição de nenhuma etapa', () => {
    const db = dbMin({
      financeiro: [manual({ etapa: '', desc: 'Pagamento avulso' })],
      medicao: [med({})]
    });
    const r = buildObraReport(db, 'OB1', { hoje: HOJE });
    expect(r.resumo.totalRealizado).toBe(7000);
    expect(r.duplicados).toHaveLength(0);
  });
});
