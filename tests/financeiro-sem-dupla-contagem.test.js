// tests/financeiro-sem-dupla-contagem.test.js
// Branch 3 do plano de adiantamentos a empreiteiros: custo conta uma vez,
// na medição (bruto); adiantamento é só caixa, em categoria própria, fora
// de todo KPI de custo (Financeiro, Dashboard, relatório). O aPagar
// pré-baixa já reflete o líquido esperado (bruto - pendente compensável
// alocado FIFO), sem gravar compensação antes da baixa.
import { describe, it, expect } from 'vitest';
import {
  buildFinanceEntries, summarizeFinanceCosts, buildOrcamentoBoard,
  buildObraReport, calcCustoObra, calcDashboardResumo,
  calcCustosFinanceiro, calcCustosMedicoes,
  categorizeFinanceType, financeCategoryLabel, FIN_CATEGORIES,
  aplicarCompensacaoMedicao
} from './utils_wrapper.js';

const baseDb = () => ({
  config: {}, obras: [], orcamento: [], financeiro: [], presenca: [],
  medicao: [], almocos: [], compras: [], tarefas: [], trabalhadores: []
});

const adiantamento = (extra = {}) => ({
  obra: 'OB1', etapa: 'Fundação', tipo: 'Adiantamento', forn: 'Edmilson',
  data: '2026-12-10', real: 2000, status: 'Pago', ...extra
});

const medicao = (extra = {}) => ({
  obra: 'OB1', etapa: 'Fundação', servico: 'Estrutura', serviceId: 'svc-a',
  equipe: 'Edmilson', semana: '2026-12-12', vtotal: 4000,
  pgtoStatus: 'Pendente', valpago: 0, aprovacao: 'Aprovada', ...extra
});

// Contrato 10.000; medição 1 de 3.000 paga; adiantamento de 2.000;
// medição 2 de 4.000. Executado 7.000; caixa 7.000 após a baixa do líquido.
const canonico = () => {
  const db = baseDb();
  db.obras = [{ cod: 'OB1', nome: 'Obra 1', status: 'Em andamento', orc: 10000, mestre: 'Carlos' }];
  db.orcamento = [{ obra: 'OB1', etapa: 'Fundação', desc: 'Estrutura', empreiteiro: 'Edmilson', qtd: 1, vtotal: 10000, id: 'svc-a' }];
  db.medicao = [
    medicao({ semana: '2026-12-05', vtotal: 3000, pgtoStatus: 'Pago', valpago: 3000 }),
    medicao({ vtotal: 4000 })
  ];
  db.financeiro = [adiantamento()];
  return db;
};

const contexto = (db) => ({ orcamento: db.orcamento, trabalhadores: db.trabalhadores });

describe('categoria própria do adiantamento', () => {
  it('não cai em outros nem no grupo Empreiteiros', () => {
    expect(categorizeFinanceType('Adiantamento')).toBe('adiantamento');
    expect(categorizeFinanceType('adiantamento empreiteiro')).toBe('adiantamento');
    expect(financeCategoryLabel('adiantamento')).toBe('Adiantamentos');
    expect(FIN_CATEGORIES.map(c => c.key)).toContain('adiantamento');
  });

  it('entrada mantém o valor de face, custo zero e caixa cheio', () => {
    const { all, byCategory, kpis } = buildFinanceEntries([adiantamento()], [], [], []);
    expect(all[0]).toMatchObject({
      categoria: 'adiantamento', valor: 2000, valorRealizado: 2000,
      custo: 0, custoRealizado: 0, jaPago: 2000, pendente: 0
    });
    expect(byCategory.adiantamento).toMatchObject({ total: 0, custo: 0, pago: 2000, caixa: 2000, count: 1 });
    expect(byCategory.outros.count).toBe(0);
    expect(byCategory.empreiteiro.count).toBe(0);
    expect(kpis).toMatchObject({ total: 0, custo: 0, pago: 2000, caixa: 2000, aPagar: 0 });
  });
});

describe('exemplo canônico — KPIs sem dobrar', () => {
  it('pré-baixa: custo 7.000, caixa pago 5.000, aPagar líquido 2.000', () => {
    const db = canonico();
    const fin = buildFinanceEntries(db.financeiro, [], db.medicao, [], contexto(db));
    expect(fin.kpis).toMatchObject({ total: 7000, custo: 7000, pago: 5000, caixa: 5000, aPagar: 2000 });
    expect(fin.byCategory.empreiteiro).toMatchObject({ total: 7000, pago: 3000, aPagar: 2000 });
    expect(fin.byCategory.adiantamento).toMatchObject({ total: 0, pago: 2000, aPagar: 0 });
    expect(fin.totalsByObra.OB1.real).toBe(7000);

    const med2 = fin.all.find(e => e.source === 'med' && e.idx === 1);
    expect(med2).toMatchObject({
      valor: 4000, custo: 4000, compensado: 0, compensavel: 2000,
      liquido: 2000, jaPago: 0, pendente: 2000
    });
    // Pré-baixa não grava compensação na medição.
    expect('compensado' in db.medicao[1]).toBe(false);
    expect(db.medicao[1].pgtoStatus).toBe('Pendente');
  });

  it('pós-baixa: custo 7.000 e caixa 7.000 (não 9.000 em nenhum dos dois)', () => {
    const db = canonico();
    aplicarCompensacaoMedicao(db, db.medicao[1], { excludeIdx: 1 });
    const resumo = summarizeFinanceCosts(db.financeiro, [], db.medicao, [], contexto(db));
    expect(resumo.total).toBe(7000);
    expect(resumo.custo).toBe(7000);
    expect(resumo.pago).toBe(7000);
    expect(resumo.caixa).toBe(7000);
    expect(resumo.aPagar).toBe(0);
  });

  it('board pré-baixa: pago 5.000 (com adiantamento), aPagar líquido 2.000', () => {
    const db = canonico();
    const board = buildOrcamentoBoard(db, { obra: 'OB1' });
    expect(board.linhas[0].medidoValor).toBe(7000);
    expect(board.linhas[0].pago).toBe(5000);
    expect(board.linhas[0].aPagar).toBe(2000);
  });

  it('Dashboard/custo da obra: total real 7.000, financeiro manual fora do custo', () => {
    const db = canonico();
    aplicarCompensacaoMedicao(db, db.medicao[1], { excludeIdx: 1 });
    const custo = calcCustoObra(db, 'OB1');
    expect(custo).toMatchObject({ total: 7000, medicoes: 7000, financeiro: 0 });
    const dash = calcDashboardResumo(db, '2026-12-13', 'admin', {});
    expect(dash.linhas[0].totalReal).toBe(7000);
    expect(dash.linhas[0].custoMes).toBe(7000);
    expect(dash.linhas[0].pctCusto).toBe(70);
  });

  it('relatório pré e pós-baixa: realizado é custo, pago/aPagar são caixa', () => {
    const db = canonico();
    const antes = buildObraReport(db, 'OB1', { hoje: '2026-12-13' });
    expect(antes.resumo).toMatchObject({ totalRealizado: 7000, totalPago: 5000, totalAPagar: 2000 });

    aplicarCompensacaoMedicao(db, db.medicao[1], { excludeIdx: 1 });
    const depois = buildObraReport(db, 'OB1', { hoje: '2026-12-13' });
    expect(depois.resumo).toMatchObject({ totalRealizado: 7000, totalPago: 7000, totalAPagar: 0 });
    const cats = Object.fromEntries(depois.categorias.map(c => [c.key, c]));
    expect(cats.empreiteiro).toMatchObject({ realizado: 7000, pago: 5000, aPagar: 0 });
    expect(cats.adiantamento).toMatchObject({ realizado: 0, pago: 2000, aPagar: 0 });
    // Extrato concilia pelo custo realizado, não pelo valor de face.
    expect(depois.entradas.reduce((a, e) => a + e.custoRealizado, 0)).toBe(7000);
    expect(depois.entradas).toHaveLength(3);
  });
});

describe('adiantamento sem medição', () => {
  it('caixa sim, custo não — em KPI, custo da obra, dashboard e relatório', () => {
    const db = baseDb();
    db.obras = [{ cod: 'OB1', nome: 'Obra 1', status: 'Em andamento', orc: 10000, mestre: 'Carlos' }];
    db.financeiro = [adiantamento()];

    const fin = buildFinanceEntries(db.financeiro, [], [], []);
    expect(fin.kpis).toMatchObject({ total: 0, pago: 2000, aPagar: 0 });
    expect(calcCustoObra(db, 'OB1').total).toBe(0);
    expect(calcDashboardResumo(db, '2026-12-13', 'admin', {}).linhas[0].totalReal).toBe(0);

    const rel = buildObraReport(db, 'OB1', { hoje: '2026-12-13' });
    expect(rel.resumo).toMatchObject({ totalRealizado: 0, totalPago: 2000, totalAPagar: 0 });
    expect(rel.entradas).toHaveLength(1);
    expect(rel.entradas[0].categoria).toBe('adiantamento');
  });
});

describe('aPagar pré-baixa — alocação do pendente compensável', () => {
  it('duas medições em aberto dividem o pendente FIFO por data', () => {
    const fin = [adiantamento()];
    const med = [
      medicao({ semana: '2026-12-12', vtotal: 1500 }),
      medicao({ semana: '2026-12-05', vtotal: 1500 })
    ];
    const { all, kpis } = buildFinanceEntries(fin, [], med, []);
    // A mais antiga (idx 1) compensa 1.500; sobram 500 para a outra.
    expect(all.find(e => e.source === 'med' && e.idx === 1)).toMatchObject({ compensavel: 1500, pendente: 0 });
    expect(all.find(e => e.source === 'med' && e.idx === 0)).toMatchObject({ compensavel: 500, pendente: 1000 });
    expect(kpis).toMatchObject({ total: 3000, pago: 2000, aPagar: 1000 });
  });

  it('parcial em caixa reduz o teto do compensável', () => {
    const parcial = buildFinanceEntries(
      [adiantamento()], [], [medicao({ pgtoStatus: 'Parcial', valpago: 1000 })], []);
    expect(parcial.all.find(e => e.source === 'med')).toMatchObject({
      compensavel: 2000, liquido: 2000, jaPago: 1000, pendente: 1000
    });

    const quaseQuitada = buildFinanceEntries(
      [adiantamento()], [], [medicao({ pgtoStatus: 'Parcial', valpago: 3500 })], []);
    expect(quaseQuitada.all.find(e => e.source === 'med')).toMatchObject({
      compensavel: 500, liquido: 3500, jaPago: 3500, pendente: 0
    });
  });

  it('adiantamento ainda pendente não compensa: obrigações seguem separadas', () => {
    const { all, kpis } = buildFinanceEntries(
      [adiantamento({ status: 'Pendente' })], [], [medicao()], []);
    expect(all.find(e => e.source === 'med')).toMatchObject({ compensavel: 0, pendente: 4000 });
    expect(all.find(e => e.source === 'fin')).toMatchObject({ categoria: 'adiantamento', custo: 0, pendente: 2000 });
    expect(kpis).toMatchObject({ total: 4000, pago: 0, aPagar: 6000 });
  });

  it('adiantamento parcial compensa só a parte paga', () => {
    const { all, kpis } = buildFinanceEntries(
      [adiantamento({ status: 'Parcial', valpago: 800 })], [], [medicao()], []);
    expect(all.find(e => e.source === 'med')).toMatchObject({ compensavel: 800, pendente: 3200 });
    expect(all.find(e => e.source === 'fin')).toMatchObject({ jaPago: 800, pendente: 1200 });
    expect(kpis).toMatchObject({ total: 4000, pago: 800, aPagar: 4400 });
  });

  it('filtro de período não perde o adiantamento de outro mês', () => {
    const fin = [adiantamento({ data: '2026-11-20' })];
    const { all, kpis } = buildFinanceEntries(fin, [], [medicao()], [], { ano: 2026, mes: 12 });
    expect(all).toHaveLength(1); // só a medição de dezembro
    expect(all[0]).toMatchObject({ compensavel: 2000, pendente: 2000 });
    expect(kpis).toMatchObject({ total: 4000, pago: 0, aPagar: 2000 });
  });

  it('contexto do contrato: empreiteiro da linha e trabalhador do adiantamento', () => {
    const orcamento = [{ obra: 'OB1', etapa: 'Fundação', desc: 'Estrutura', empreiteiro: 'Edmilson', vtotal: 10000, id: 'svc-a' }];
    const semEquipe = medicao({ equipe: '' });
    const semContexto = buildFinanceEntries([adiantamento()], [], [semEquipe], []);
    expect(semContexto.all.find(e => e.source === 'med').pendente).toBe(4000);
    const comContexto = buildFinanceEntries(
      [adiantamento()], [], [semEquipe], [], { orcamento });
    expect(comContexto.all.find(e => e.source === 'med').pendente).toBe(2000);

    const viaTrabalhador = buildFinanceEntries(
      [adiantamento({ forn: '', trab: 'TR1', destino: 'trab:TR1' })],
      [], [medicao()], [],
      { trabalhadores: [{ cod: 'TR1', nome: 'Edmilson' }] });
    expect(viaTrabalhador.all.find(e => e.source === 'med').pendente).toBe(2000);
  });

  it('outra obra, outro empreiteiro e rejeitada não recebem alocação', () => {
    const { all } = buildFinanceEntries([adiantamento()], [], [
      medicao({ obra: 'OB2' }),
      medicao({ equipe: 'Outro' }),
      medicao({ aprovacao: 'Rejeitada' })
    ], []);
    const meds = all.filter(e => e.source === 'med');
    expect(meds).toHaveLength(2); // rejeitada fora
    expect(meds.every(e => e.compensavel === 0 && e.pendente === 4000)).toBe(true);
  });
});

describe('migração suave e consumidores', () => {
  it('medição antiga paga sem compensado fica inalterada', () => {
    const antiga = medicao({ vtotal: 3000, pgtoStatus: 'Pago', valpago: 0 });
    delete antiga.aprovacao;
    const { all, kpis } = buildFinanceEntries([adiantamento()], [], [antiga], []);
    expect(all.find(e => e.source === 'med')).toMatchObject({
      valor: 3000, custo: 3000, compensado: 0, compensavel: 0, jaPago: 3000, pendente: 0
    });
    // Custo é a medição; o adiantamento segue caixa antecipado a compensar.
    expect(kpis).toMatchObject({ total: 3000, pago: 5000, aPagar: 0 });
    expect('compensado' in antiga).toBe(false);
  });

  it('calcCustosFinanceiro/Medicoes: custo sem adiantamento, pendente líquido', () => {
    const fin = [
      adiantamento(),
      { obra: 'OB1', data: '2026-12-11', tipo: 'Material', real: 500, status: 'Pago' }
    ];
    expect(calcCustosFinanceiro(fin).custoTotal).toBe(500);

    const comFinanceiro = calcCustosMedicoes([medicao()], { financeiro: [adiantamento()] });
    expect(comFinanceiro).toMatchObject({ custoTotal: 4000, pendenteTotal: 2000 });
    const semFinanceiro = calcCustosMedicoes([medicao()]);
    expect(semFinanceiro).toMatchObject({ custoTotal: 4000, pendenteTotal: 4000 });
  });

  it('desconto continua custo negativo no KPI e no relatório', () => {
    const db = baseDb();
    db.obras = [{ cod: 'OB1', nome: 'Obra 1', status: 'Em andamento', orc: 0 }];
    db.financeiro = [{ obra: 'OB1', data: '2026-12-11', tipo: 'Desconto', real: 50, status: 'Pago' }];
    expect(buildFinanceEntries(db.financeiro, [], [], []).kpis.total).toBe(-50);
    const rel = buildObraReport(db, 'OB1', { hoje: '2026-12-13' });
    expect(rel.resumo).toMatchObject({ totalRealizado: -50, totalPago: -50, totalAPagar: 0 });
  });
});
