// tests/fechamento-contrato-saldo-receber.test.js
// Branch 6 (última) do plano de adiantamentos a empreiteiros: fechamento
// do contrato / saldo a receber. Não há fechamento explícito de contrato
// no app (sem status na linha do orçamento nem fluxo de encerramento);
// o que existe é o status da obra ('Concluída') e o medido x contratado
// do bloco do contrato. Então o pendente vira "Saldo a receber do
// empreiteiro" quando o saldo a executar zera (medido >= contratado) ou
// a obra está concluída — derivado, sem gravar estado: medição nova (ou
// aditivo) volta a compensar/pendente normalmente. Saldo a receber não é
// custo nem receita: é caixa antecipado a recuperar, só exibição.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildFinanceEntries, buildOrcamentoBoard, adiantamentoPendente,
  saldoReceberEmpreiteiro, aplicarCompensacaoMedicao, fmt, safeSetInner
} from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');
const css = read('public/css/app.css');

const baseDb = () => ({
  config: {}, obras: [], orcamento: [], financeiro: [], presenca: [],
  medicao: [], almocos: [], compras: [], tarefas: [], trabalhadores: []
});

const adiantamento = (extra = {}) => ({
  obra: 'OB1', etapa: 'Fundação', tipo: 'Adiantamento', forn: 'Edmilson',
  desc: 'Adiantamento estrutura', data: '2026-12-10', real: 5000,
  status: 'Pago', ...extra
});

const medicao = (extra = {}) => ({
  obra: 'OB1', etapa: 'Fundação', servico: 'Estrutura', serviceId: 'svc-a',
  equipe: 'Edmilson', semana: '2026-12-12', vtotal: 2000,
  pgtoStatus: 'Pendente', valpago: 0, aprovacao: 'Aprovada', ...extra
});

const linhaOrcamento = (extra = {}) => ({
  obra: 'OB1', etapa: 'Fundação', desc: 'Estrutura', empreiteiro: 'Edmilson',
  unid: 'vb', qtd: 1, vunit: 10000, vtotal: 10000, id: 'svc-a', ...extra
});

// Contrato completo com pendente: contratado 10.000, medido 10.000
// (8.000 pagos em caixa + 2.000 baixados compensando o adiantamento de
// 5.000) -> pendente 3.000 sem saldo a executar contra o que compensar.
const completo = () => {
  const db = baseDb();
  db.obras = [{ cod: 'OB1', nome: 'Obra 1', status: 'Em andamento', orc: 10000 }];
  db.orcamento = [linhaOrcamento()];
  db.medicao = [
    medicao({ semana: '2026-12-05', vtotal: 8000, pgtoStatus: 'Pago', valpago: 8000 }),
    medicao({ vtotal: 2000, pgtoStatus: 'Pago', valpago: 0, compensado: 2000, liquido: 0 })
  ];
  db.financeiro = [adiantamento()];
  return db;
};

// Contrato em curso com pendente: medido 7.000 de 10.000, adiantamento
// de 2.000 ainda não compensado -> continua "adiantamento pendente".
const emCurso = () => {
  const db = baseDb();
  db.obras = [{ cod: 'OB1', nome: 'Obra 1', status: 'Em andamento', orc: 10000 }];
  db.orcamento = [linhaOrcamento()];
  db.medicao = [medicao({ semana: '2026-12-05', vtotal: 7000, pgtoStatus: 'Pago', valpago: 7000 })];
  db.financeiro = [adiantamento({ real: 2000 })];
  return db;
};

const contexto = (db) => ({
  orcamento: db.orcamento, trabalhadores: db.trabalhadores, obras: db.obras
});
const entradas = (db) => buildFinanceEntries(
  db.financeiro, db.presenca, db.medicao, db.almocos, contexto(db));
const resumo = (db) =>
  buildOrcamentoBoard(db, { obra: 'OB1' }).linhas[0].resumoEmpreiteiro;

// ---- renderização com as páginas reais (jsdom), como a branch 4 ----
function prepararPagina(pagina, db) {
  document.body.innerHTML = read(pagina);
  globalThis.DB = db;
  for (const nome of ['fmt', 'fmtDate', 'parseMoney', 'escapeHTML', 'statusBadge', 'uiEmptyState', 'obName', 'safeSetInner']) {
    if (window[nome]) globalThis[nome] = window[nome];
  }
  window.autoBindTableLabels = () => {};
  if (window.Element) window.Element.prototype.scrollIntoView = () => {};
}

function renderOrcamentoHtml(db) {
  prepararPagina('public/pages/orcamento.html', db);
  const inicio = appSrc.indexOf('// ==================== ORÇAMENTO ====================');
  const fim = appSrc.indexOf('window.filterOrcamento = filterOrcamento;')
    + 'window.filterOrcamento = filterOrcamento;'.length;
  const { renderOrcamento } = new Function(
    appSrc.slice(inicio, fim) + '\nreturn { renderOrcamento };')();
  renderOrcamento();
  return document.getElementById('orc-tbody').innerHTML;
}

function renderMedicaoHtml(db, view = 'financeiro') {
  prepararPagina('public/pages/medicao.html', db);
  const inicio = appSrc.indexOf('function medicaoEsc(v) {');
  const fim = appSrc.indexOf('window.closeMedicaoHistorico = closeMedicaoHistorico;')
    + 'window.closeMedicaoHistorico = closeMedicaoHistorico;'.length;
  const fabrica = new Function('window', 'DB', 'fmt', 'safeSetInner',
    appSrc.slice(inicio, fim) + '\nreturn { renderMedicao, openMedicaoHistorico };');
  const api = fabrica(window, db, fmt, safeSetInner);
  window._medView = view;
  api.renderMedicao();
  return document.getElementById('med-tbody').innerHTML;
}

function renderFinanceiroHtml(db) {
  prepararPagina('public/pages/financeiro.html', db);
  const inicio = appSrc.indexOf('// ==================== FINANCEIRO ====================');
  const fim = appSrc.indexOf('// ==================== ORÇAMENTO ====================');
  const { renderFinanceiro } = new Function(
    appSrc.slice(inicio, fim) + '\nreturn { renderFinanceiro };')();
  document.getElementById('fin-month').value = '12';
  const ano = document.getElementById('fin-year');
  ano.innerHTML = '<option value="2026">2026</option>';
  ano.value = '2026';
  renderFinanceiro();
  return document.getElementById('fin-tbody').innerHTML;
}

beforeEach(() => { window._medView = undefined; });

describe('saldoReceberEmpreiteiro — cálculo derivado', () => {
  it('contrato completo (medido = contratado) com pendente: saldo a receber = pendente', () => {
    const db = completo();
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(3000);
    expect(saldoReceberEmpreiteiro(db, 'OB1', 'Edmilson')).toBe(3000);
    expect(resumo(db)).toMatchObject({
      contratado: 10000, medidoAcumulado: 10000, saldoExecutar: 0,
      adiantamentoPendente: 3000, saldoReceber: 3000
    });
  });

  it('contrato em curso com pendente: sem saldo a receber', () => {
    const db = emCurso();
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(2000);
    expect(saldoReceberEmpreiteiro(db, 'OB1', 'Edmilson')).toBe(0);
    expect(resumo(db)).toMatchObject({
      saldoExecutar: 3000, adiantamentoPendente: 2000, saldoReceber: 0
    });
  });

  it('obra concluída com saldo a executar: pendente também vira saldo a receber', () => {
    const db = emCurso();
    db.obras[0].status = 'Concluída';
    expect(saldoReceberEmpreiteiro(db, 'OB1', 'Edmilson')).toBe(2000);
    expect(resumo(db).saldoReceber).toBe(2000);
  });

  it('sem pendente, nada aparece — mesmo com contrato completo', () => {
    const db = completo();
    db.financeiro = [adiantamento({ real: 2000 })]; // compensado por inteiro
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(0);
    expect(saldoReceberEmpreiteiro(db, 'OB1', 'Edmilson')).toBe(0);
    expect(resumo(db).saldoReceber).toBe(0);
    const html = renderOrcamentoHtml(db);
    expect(html).not.toContain('Saldo a receber');
    expect(html).not.toContain('Adiantamento pendente');
  });

  it('sem linha de orçamento do empreiteiro não há contrato completo a declarar', () => {
    const db = completo();
    db.orcamento = [];
    expect(saldoReceberEmpreiteiro(db, 'OB1', 'Edmilson')).toBe(0);
    expect(saldoReceberEmpreiteiro(null, 'OB1', 'Edmilson')).toBe(0);
    expect(saldoReceberEmpreiteiro(db, 'OB1', '')).toBe(0);
  });

  it('sem teto: adiantar acima do saldo a executar segue permitido; o excedente vira saldo a receber', () => {
    const db = emCurso();
    db.medicao = [medicao({ semana: '2026-12-05', vtotal: 9000, pgtoStatus: 'Pago', valpago: 9000 })];
    db.financeiro = [adiantamento({ real: 4000 })]; // saldo a executar é só 1.000
    expect(resumo(db)).toMatchObject({
      saldoExecutar: 1000, adiantamentoPendente: 4000, saldoReceber: 0
    });

    const final = medicao({ vtotal: 1000 });
    db.medicao.push(final);
    const baixa = aplicarCompensacaoMedicao(db, final, { excludeIdx: 1 });
    expect(baixa).toMatchObject({ compensado: 1000, liquido: 0, pendenteDepois: 3000 });
    expect(saldoReceberEmpreiteiro(db, 'OB1', 'Edmilson')).toBe(3000);
  });
});

describe('medição nova depois do saldo a receber', () => {
  it('compensa normalmente na baixa e o saldo a receber cai pelo compensado', () => {
    const db = completo();
    expect(saldoReceberEmpreiteiro(db, 'OB1', 'Edmilson')).toBe(3000);

    const nova = medicao({ semana: '2026-12-20', vtotal: 1500 });
    db.medicao.push(nova);
    // Antes da baixa o pendente continua compensável (nada foi gravado).
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(3000);

    const baixa = aplicarCompensacaoMedicao(db, nova, { excludeIdx: 2 });
    expect(baixa).toMatchObject({ compensado: 1500, liquido: 0, pendenteDepois: 1500 });
    expect(saldoReceberEmpreiteiro(db, 'OB1', 'Edmilson')).toBe(1500);
    expect(resumo(db).saldoReceber).toBe(1500);
  });

  it('aditivo (linha nova) reabre o saldo a executar: volta a ser adiantamento pendente', () => {
    const db = completo();
    db.orcamento.push(linhaOrcamento({
      desc: 'Estrutura — aditivo', vunit: 3000, vtotal: 3000, id: 'svc-b'
    }));
    expect(resumo(db)).toMatchObject({
      contratado: 13000, saldoExecutar: 3000,
      adiantamentoPendente: 3000, saldoReceber: 0
    });
    const html = renderOrcamentoHtml(db);
    expect(html).toContain('Adiantamento pendente R$ 3.000,00');
    expect(html).not.toContain('Saldo a receber');
  });
});

describe('saldo a receber não é custo nem receita', () => {
  it('KPIs do financeiro e totais do orçamento não mudam por causa dele', () => {
    const db = completo();
    const summary = entradas(db);
    // Custo = medições pelo bruto (10.000); adiantamento é só caixa.
    expect(summary.kpis.total).toBe(10000);
    expect(summary.kpis.pago).toBe(13000); // 8.000 caixa + 5.000 adiantamento
    expect(summary.kpis.aPagar).toBe(0); // saldo a receber não vira a pagar/receita
    const adiant = summary.all.find(e => e.categoria === 'adiantamento');
    expect(adiant).toMatchObject({
      custo: 0, custoRealizado: 0,
      adiantamentoCompensado: 2000, adiantamentoACompensar: 3000,
      adiantamentoEstado: 'parcial', adiantamentoSaldoReceber: 3000
    });

    const board = buildOrcamentoBoard(db, { obra: 'OB1' });
    expect(board.totais.prev).toBe(10000);
    expect(board.totais.medido).toBe(10000);
  });

  it('em curso, a entrada não carrega saldo a receber', () => {
    const adiant = entradas(emCurso()).all.find(e => e.categoria === 'adiantamento');
    expect(adiant).toMatchObject({
      adiantamentoACompensar: 2000, adiantamentoEstado: 'a-compensar',
      adiantamentoSaldoReceber: 0
    });
  });
});

describe('exibição — orçamento, medições e financeiro sem duplicar', () => {
  it('orçamento: completo mostra saldo a receber no lugar do pendente, uma vez', () => {
    const html = renderOrcamentoHtml(completo());
    expect(html).toContain('Saldo a executar R$ 0,00');
    expect(html).toContain('Saldo a receber do empreiteiro: R$ 3.000,00');
    expect(html.split('Saldo a receber do empreiteiro: R$ 3.000,00')).toHaveLength(2);
    expect(html).not.toContain('Adiantamento pendente');
  });

  it('orçamento: em curso continua adiantamento pendente, sem saldo a receber', () => {
    const html = renderOrcamentoHtml(emCurso());
    expect(html).toContain('Adiantamento pendente R$ 2.000,00');
    expect(html).not.toContain('Saldo a receber');
  });

  it('medições: alerta vira saldo a receber no contrato completo', () => {
    const tbody = renderMedicaoHtml(completo());
    expect(tbody).toContain('Saldo a receber do empreiteiro: R$ 3.000,00');
    expect(tbody).not.toContain('Adiantamento pendente');

    const emCursoHtml = renderMedicaoHtml(emCurso());
    expect(emCursoHtml).toContain('Adiantamento pendente R$ 2.000,00');
    expect(emCursoHtml).not.toContain('Saldo a receber');
  });

  it('financeiro parcial: detalhe troca "a compensar" por "saldo a receber"; grupo idem', () => {
    const html = renderFinanceiroHtml(completo());
    expect(html).toContain('Parcialmente compensado');
    expect(html).toContain('compensado R$ 2.000,00 · saldo a receber R$ 3.000,00');
    expect(html).not.toContain('a compensar R$ 3.000,00');
    expect(html).toContain('Adiantado R$ 5.000,00 · A compensar R$ 0,00 · Saldo a receber R$ 3.000,00');
  });

  it('financeiro sem compensação: selo vira saldo a receber', () => {
    const db = completo();
    // Adiantamento depois das medições pagas: nada compensado ainda.
    db.medicao = [
      medicao({ semana: '2026-12-05', vtotal: 8000, pgtoStatus: 'Pago', valpago: 8000 }),
      medicao({ vtotal: 2000, pgtoStatus: 'Pago', valpago: 2000 })
    ];
    db.financeiro = [adiantamento({ real: 3000 })];
    const html = renderFinanceiroHtml(db);
    expect(html).toContain('Saldo a receber R$ 3.000,00');
    expect(html).not.toContain('A compensar R$ 3.000,00');
  });

  it('financeiro em curso: selo e grupo seguem "a compensar"', () => {
    const html = renderFinanceiroHtml(emCurso());
    expect(html).toContain('A compensar R$ 2.000,00');
    expect(html).toContain('Adiantado R$ 2.000,00 · A compensar R$ 2.000,00');
    expect(html).not.toContain('Saldo a receber');
  });

  it('classe nova usa a tinta do tema, sem cor fixa nova', () => {
    expect(css).toContain('.orc-saldo-receber {');
    expect(css).toMatch(/\.orc-saldo-receber \{[^}]*var\(--red/);
  });
});
