// Relatório da obra (decisão do Tony, 14/12/2026): CLT é custo mensal
// da empresa, sem rateio por obra. No "Custos por categoria" ele aparece
// separado, rotulado como não rateado e FORA do total/percentuais da
// obra — informação, não soma. Sem CLT na empresa, nada aparece.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildObraReport } from './utils_wrapper.js';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const maria = {
  cod: 'TR1', nome: 'Maria', funcao: 'Pedreira', vinculo: 'CLT',
  salarioBase: 2000, admissao: '2026-01-05', jornadaSemanal: 44,
  valeTransporte: 0, valeAlimentacao: 0, status: 'Ativo', diaria: 0
};

function baseDB(comCLT = true) {
  return {
    config: { nomeEmpresa: 'Construtora Alfa' },
    obras: [{ cod: 'OB1', nome: 'Timbumba', status: 'Em andamento', orc: 0, mestre: '' }],
    orcamento: [{ obra: 'OB1', tipo: 'Empreiteiro', empreiteiro: 'Edmilson', vtotal: 28330 }],
    financeiro: [
      { data: '2026-12-10', obra: 'OB1', tipo: 'Material', desc: 'Cimento', real: 500, prev: 0, status: 'Pago' }
    ],
    // Ponto da CLT na obra: não vira diária nem custo da obra.
    presenca: comCLT ? [
      { data: '2026-12-10', obra: 'OB1', trab: 'TR1', nome: 'Maria', presenca: 'Presente', total: 999, pgtoStatus: 'Pendente' }
    ] : [],
    medicao: [
      { semana: '2026-12-10', obra: 'OB1', etapa: 'Revestimento', servico: 'Casa 5', equipe: 'Edmilson', qprev: 10, qreal: 5, vtotal: 1000, pgtoStatus: 'Pendente' }
    ],
    almocos: [],
    tarefas: [],
    compras: [],
    trabalhadores: comCLT ? [maria] : []
  };
}

const PERIODO = { hoje: '2026-12-14', dataInicio: '2026-12-01', dataFim: '2026-12-31' };

describe('relatório da obra: CLT da empresa separado, fora do total', () => {
  it('CLT presente aparece como informação, sem entrar no total nem no % da obra', () => {
    const com = buildObraReport(baseDB(true), 'OB1', PERIODO);
    const sem = buildObraReport(baseDB(false), 'OB1', PERIODO);

    // Fechamento calculado de dez/2026 (canônico salário R$ 2.000).
    expect(com.cltEmpresa).toMatchObject({ total: 2736, pago: 0, aPagar: 2736, count: 1 });
    expect(com.cltEmpresa.competencias).toEqual(['2026-12']);

    // A categoria CLT da obra continua zerada (sem rateio) e os totais
    // da obra são idênticos com ou sem CLT na empresa.
    const catCLT = com.categorias.find(c => c.key === 'clt');
    expect(catCLT.realizado).toBe(0);
    expect(com.resumo.totalRealizado).toBe(sem.resumo.totalRealizado);
    expect(com.resumo.totalPago).toBe(sem.resumo.totalPago);
    expect(com.resumo.totalAPagar).toBe(sem.resumo.totalAPagar);
    expect(com.resumo.pct).toBe(sem.resumo.pct);
    expect(com.entradas.some(e => e.categoria === 'clt')).toBe(false);
  });

  it('sem CLT na empresa, cltEmpresa é null (linha não polui o relatório)', () => {
    const r = buildObraReport(baseDB(false), 'OB1', PERIODO);
    expect(r.cltEmpresa).toBeNull();
  });

  it('baixa CLT já paga aparece como pago, sem dobrar com o calculado', () => {
    const db = baseDB(true);
    db.financeiro.push({
      data: '2026-12-31', obra: 'Geral', tipo: 'CLT', desc: 'Fechamento CLT 12/2026',
      forn: 'Maria', trab: 'TR1', real: 2736, prev: 2736, status: 'Pago', valpago: 2736,
      cltCompetencia: '2026-12'
    });
    const r = buildObraReport(db, 'OB1', PERIODO);
    expect(r.cltEmpresa).toMatchObject({ total: 2736, pago: 2736, aPagar: 0, count: 1 });
    expect(r.resumo.totalRealizado).toBe(1500); // material 500 + medição 1000
  });

  it('período tocando dois meses soma as duas competências inteiras', () => {
    const r = buildObraReport(baseDB(true), 'OB1', {
      hoje: '2026-12-14', dataInicio: '2026-11-15', dataFim: '2026-12-15'
    });
    expect(r.cltEmpresa.competencias).toEqual(['2026-11', '2026-12']);
    expect(r.cltEmpresa.total).toBe(5472);
  });

  it('UI rotula a linha como não rateada e fora do total (tela e impressão)', () => {
    const app = read('public/js/app_core.js');
    expect(app).toContain('CLT (empresa, não rateado)');
    expect(app).toContain('fora do total da obra');
    expect(app).toContain('cltEmpresa');
  });
});
