import { describe, it, expect } from 'vitest';
import {
  buildMedicaoResumo,
  buildFinanceEntries,
  buildObraReport
} from './utils_wrapper.js';

// fix/resumo-medicao-excluir-rejeitadas: o KPI "Valor medido" somava
// medições "Rejeitada", enquanto o acumulado por serviço e o financeiro
// já as excluíam (auditoria: rejeitada R$ 500 + aprovada R$ 1.000 ->
// KPI R$ 1.500, financeiro R$ 1.000).
function dbComMedicoes(medicoes) {
  return {
    config: { nomeEmpresa: 'Construtora Alfa' },
    obras: [{ cod: 'OB1', nome: 'Residencial Alfa', status: 'Em andamento' }],
    orcamento: [
      { obra: 'OB1', etapa: 'Estrutura', desc: 'Laje', unid: 'm²', qtd: 100, vunit: 50, vtotal: 5000 }
    ],
    medicao: medicoes,
    financeiro: [],
    presenca: [],
    almocos: [],
    tarefas: [],
    compras: []
  };
}

const med = (semana, vtotal, aprovacao, extra = {}) => ({
  semana, obra: 'OB1', etapa: 'Estrutura', servico: 'Laje',
  qprev: 100, qreal: vtotal / 50, vunit: 50, vtotal, equipe: 'Equipe A',
  ...(aprovacao === undefined ? {} : { aprovacao }),
  ...extra
});

describe('resumo de medição exclui rejeitadas do "Valor medido"', () => {
  it('caso da auditoria: rejeitada R$ 500 + aprovada R$ 1.000 -> medido R$ 1.000', () => {
    const db = dbComMedicoes([
      med('2026-11-01', 500, 'Rejeitada'),
      med('2026-11-02', 1000, 'Aprovada')
    ]);
    const r = buildMedicaoResumo(db, 'OB1');
    expect(r.totais.valorMedido).toBe(1000);
    expect(r.totais.rejeitado).toBe(500);
    expect(r.totais.aprovado).toBe(1000);
  });

  it('só rejeitadas -> valor medido R$ 0 (rejeitado continua discriminado)', () => {
    const db = dbComMedicoes([
      med('2026-11-01', 500, 'Rejeitada'),
      med('2026-11-02', 300, 'Rejeitada')
    ]);
    const r = buildMedicaoResumo(db, 'OB1');
    expect(r.totais.valorMedido).toBe(0);
    expect(r.totais.rejeitado).toBe(800);
    // count conta os registros do período; só o valor medido muda.
    expect(r.totais.count).toBe(2);
  });

  it('pendente continua contando como valor medido', () => {
    const db = dbComMedicoes([
      med('2026-11-01', 1000, 'Pendente'),
      med('2026-11-02', 500, 'Rejeitada')
    ]);
    const r = buildMedicaoResumo(db, 'OB1');
    expect(r.totais.valorMedido).toBe(1000);
    expect(r.totais.aAprovar).toBe(1000);
  });

  it('registro antigo sem aprovação conta como aprovado', () => {
    const db = dbComMedicoes([
      med('2026-11-01', 700, undefined),
      med('2026-11-02', 500, 'Rejeitada')
    ]);
    const r = buildMedicaoResumo(db, 'OB1');
    expect(r.totais.valorMedido).toBe(700);
    expect(r.totais.aprovado).toBe(700);
  });

  it('resumo bate com o acumulado por serviço e com o financeiro', () => {
    const db = dbComMedicoes([
      med('2026-11-01', 1500, 'Aprovada'),
      med('2026-11-08', 1000, 'Pendente'),
      med('2026-11-10', 500, 'Rejeitada'),
      med('2026-11-11', 1000, 'Aprovada', { etapa: 'Alvenaria', servico: 'Parede', vunit: 20, qreal: 50 })
    ]);
    const r = buildMedicaoResumo(db, 'OB1');

    // Acumulado por serviço (já excluía rejeitadas antes da correção).
    const valorAcum = r.servicos.reduce((a, s) => a + s.valorAcum, 0);
    expect(r.totais.valorMedido).toBe(3500);
    expect(valorAcum).toBe(3500);

    // Financeiro (buildFinanceEntries já excluía rejeitadas).
    const { all } = buildFinanceEntries([], [], db.medicao, []);
    const financeiroMedido = all
      .filter(e => e.source === 'med')
      .reduce((a, e) => a + e.valorRealizado, 0);
    expect(financeiroMedido).toBe(3500);

    // Relatório da obra usa o mesmo resumo: medido e realizado concordam.
    const rel = buildObraReport(db, 'OB1');
    expect(rel.resumo.valorMedido).toBe(3500);
    expect(rel.resumo.totalRealizado).toBe(3500);
  });

  it('com o filtro de aprovação em "Rejeitada", o medido do período é 0', () => {
    const db = dbComMedicoes([
      med('2026-11-01', 500, 'Rejeitada'),
      med('2026-11-02', 1000, 'Aprovada')
    ]);
    const r = buildMedicaoResumo(db, 'OB1', { aprovacao: 'Rejeitada' });
    expect(r.totais.valorMedido).toBe(0);
    expect(r.totais.rejeitado).toBe(500);
    expect(r.medicoes).toHaveLength(1);
  });
});
