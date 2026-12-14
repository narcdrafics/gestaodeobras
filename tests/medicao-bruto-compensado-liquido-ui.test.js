// tests/medicao-bruto-compensado-liquido-ui.test.js
// Branch 4 do plano de adiantamentos a empreiteiros: só exibição, sem
// mudar cálculo. Orçamento mostra o contrato (contratado, medido
// acumulado, saldo a executar, adiantamento pendente real no lugar do
// antigo "A compensar" pago-medido); Medições mostram bruto/compensado/
// líquido (compensável esperado pré-baixa) com alerta de pendente do
// contrato; Financeiro sela o adiantamento (a compensar / parcialmente
// compensado / compensado) e mostra a medição pelo líquido.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildFinanceEntries, buildOrcamentoBoard, compensacaoPorAdiantamento,
  aplicarCompensacaoMedicao, fmt, safeSetInner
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
  desc: 'Adiantamento estrutura', data: '2026-12-10', real: 2000,
  status: 'Pago', ...extra
});

const medicao = (extra = {}) => ({
  obra: 'OB1', etapa: 'Fundação', servico: 'Estrutura', serviceId: 'svc-a',
  equipe: 'Edmilson', semana: '2026-12-12', vtotal: 4000,
  pgtoStatus: 'Pendente', valpago: 0, aprovacao: 'Aprovada', ...extra
});

// Canônico: contrato 10.000, medição 1 de 3.000 paga, adiantamento 2.000,
// medição 2 de 4.000 -> compensado 2.000, líquido 2.000, pendente 0,
// saldo a executar 3.000.
const canonico = () => {
  const db = baseDb();
  db.obras = [{ cod: 'OB1', nome: 'Obra 1', status: 'Em andamento', orc: 10000 }];
  db.orcamento = [{
    obra: 'OB1', etapa: 'Fundação', desc: 'Estrutura', empreiteiro: 'Edmilson',
    unid: 'vb', qtd: 1, vunit: 10000, vtotal: 10000, id: 'svc-a'
  }];
  db.medicao = [
    medicao({ semana: '2026-12-05', vtotal: 3000, pgtoStatus: 'Pago', valpago: 3000 }),
    medicao({ vtotal: 4000 })
  ];
  db.financeiro = [adiantamento()];
  return db;
};

const contexto = (db) => ({ orcamento: db.orcamento, trabalhadores: db.trabalhadores });
const entradas = (db) => buildFinanceEntries(
  db.financeiro, db.presenca, db.medicao, db.almocos, contexto(db)).all;

// ---- renderização com as páginas reais (jsdom), como financeiro-ux ----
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
  return { ...api, tbody: document.getElementById('med-tbody').innerHTML };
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

describe('orçamento — contrato do empreiteiro', () => {
  it('resumo: contratado, medido acumulado, saldo a executar e pendente', () => {
    const db = canonico();
    const resumo = buildOrcamentoBoard(db, { obra: 'OB1' }).linhas[0].resumoEmpreiteiro;
    expect(resumo).toMatchObject({
      contratado: 10000, medidoAcumulado: 7000,
      saldoExecutar: 3000, adiantamentoPendente: 2000
    });

    aplicarCompensacaoMedicao(db, db.medicao[1], { excludeIdx: 1 });
    const depois = buildOrcamentoBoard(db, { obra: 'OB1' }).linhas[0].resumoEmpreiteiro;
    expect(depois).toMatchObject({
      contratado: 10000, medidoAcumulado: 7000,
      saldoExecutar: 3000, adiantamentoPendente: 0
    });
  });

  it('render pré-baixa mostra os quatro números; pós-baixa some o pendente', () => {
    const db = canonico();
    const antes = renderOrcamentoHtml(db);
    expect(antes).toContain('Contratado R$ 10.000,00 · Medido R$ 7.000,00');
    expect(antes).toContain('Saldo a executar R$ 3.000,00');
    expect(antes).toContain('Adiantamento pendente R$ 2.000,00');

    aplicarCompensacaoMedicao(db, db.medicao[1], { excludeIdx: 1 });
    const depois = renderOrcamentoHtml(db);
    expect(depois).toContain('Saldo a executar R$ 3.000,00');
    expect(depois).not.toContain('Adiantamento pendente');
  });

  it('divergência: exibido é o pendente real (1.200), não o aCompensar (400)', () => {
    const db = canonico();
    db.medicao = [medicao({ vtotal: 800 })];
    db.financeiro = [adiantamento({ real: 1200 })];
    const resumo = buildOrcamentoBoard(db, { obra: 'OB1' }).linhas[0].resumoEmpreiteiro;
    expect(resumo.aCompensar).toBe(400);
    expect(resumo.adiantamentoPendente).toBe(1200);
    const html = renderOrcamentoHtml(db);
    expect(html).toContain('Adiantamento pendente R$ 1.200,00');
    expect(html).not.toContain('A compensar R$ 400,00');
  });
});

describe('medições — bruto, compensado/compensável e líquido', () => {
  it('visão financeiro pré-baixa: compensável esperado, líquido e alerta', () => {
    const { tbody } = renderMedicaoHtml(canonico());
    expect(tbody).toContain('R$ 7.000,00'); // valor medido acumulado (bruto)
    expect(tbody).toContain('Compensável R$ 2.000,00 · Líquido R$ 5.000,00');
    expect(tbody).toContain('Adiantamento pendente R$ 2.000,00');
  });

  it('visão financeiro pós-baixa: compensado gravado, sem alerta', () => {
    const db = canonico();
    aplicarCompensacaoMedicao(db, db.medicao[1], { excludeIdx: 1 });
    const { tbody } = renderMedicaoHtml(db);
    expect(tbody).toContain('Compensado R$ 2.000,00 · Líquido R$ 5.000,00');
    expect(tbody).not.toContain('Adiantamento pendente');
  });

  it('histórico: cada medição com sua quebra; alerta uma vez no topo', () => {
    const db = canonico();
    const { openMedicaoHistorico } = renderMedicaoHtml(db);
    openMedicaoHistorico('svc-a');
    const html = document.getElementById('med-historico').innerHTML;
    expect(html).toContain('R$ 4.000,00');
    expect(html).toContain('Compensável R$ 2.000,00 · Líquido R$ 2.000,00');
    expect(html.split('Adiantamento pendente R$ 2.000,00')).toHaveLength(2);

    aplicarCompensacaoMedicao(db, db.medicao[1], { excludeIdx: 1 });
    const depois = renderMedicaoHtml(db);
    depois.openMedicaoHistorico('svc-a');
    const html2 = document.getElementById('med-historico').innerHTML;
    expect(html2).toContain('Compensado R$ 2.000,00 · Líquido R$ 2.000,00');
    expect(html2).not.toContain('Adiantamento pendente');
  });

  it('visão canteiro também alerta o pendente do contrato', () => {
    const { tbody } = renderMedicaoHtml(canonico(), 'canteiro');
    expect(tbody).toContain('Adiantamento pendente R$ 2.000,00');
  });
});

describe('financeiro — selos do adiantamento e líquido da medição', () => {
  it('estado por adiantamento: a compensar, parcial e compensado', () => {
    const db = canonico();
    expect(compensacaoPorAdiantamento(db).get(0)).toMatchObject({
      valorPago: 2000, compensado: 0, aCompensar: 2000, estado: 'a-compensar'
    });

    const parcial = canonico();
    parcial.medicao[1] = medicao({ vtotal: 1500 });
    aplicarCompensacaoMedicao(parcial, parcial.medicao[1], { excludeIdx: 1 });
    expect(compensacaoPorAdiantamento(parcial).get(0)).toMatchObject({
      compensado: 1500, aCompensar: 500, estado: 'parcial'
    });

    aplicarCompensacaoMedicao(db, db.medicao[1], { excludeIdx: 1 });
    expect(compensacaoPorAdiantamento(db).get(0)).toMatchObject({
      compensado: 2000, aCompensar: 0, estado: 'compensado'
    });
  });

  it('entradas carregam o estado e a medição distingue gravado de esperado', () => {
    const db = canonico();
    let all = entradas(db);
    expect(all.find(e => e.categoria === 'adiantamento')).toMatchObject({
      adiantamentoCompensado: 0, adiantamentoACompensar: 2000,
      adiantamentoEstado: 'a-compensar'
    });
    expect(all.find(e => e.source === 'med' && e.idx === 1)).toMatchObject({
      compensavel: 2000, liquido: 2000, compensacaoGravada: false
    });

    aplicarCompensacaoMedicao(db, db.medicao[1], { excludeIdx: 1 });
    all = entradas(db);
    expect(all.find(e => e.categoria === 'adiantamento')).toMatchObject({
      adiantamentoCompensado: 2000, adiantamentoACompensar: 0,
      adiantamentoEstado: 'compensado'
    });
    expect(all.find(e => e.source === 'med' && e.idx === 1)).toMatchObject({
      compensado: 2000, liquido: 2000, compensacaoGravada: true
    });
  });

  it('render pré-baixa: selo a compensar, grupo e medição pelo líquido', () => {
    const html = renderFinanceiroHtml(canonico());
    expect(html).toContain('A compensar R$ 2.000,00');
    expect(html).toContain('Adiantado R$ 2.000,00 · A compensar R$ 2.000,00');
    expect(html).toContain('R$ 2.000,00</b> <small class="fin-liquido">líquido</small>');
    expect(html).toContain('bruto R$ 4.000,00 − compensável R$ 2.000,00');
  });

  it('render pós-baixa: selo compensado e bruto − compensado', () => {
    const db = canonico();
    aplicarCompensacaoMedicao(db, db.medicao[1], { excludeIdx: 1 });
    const html = renderFinanceiroHtml(db);
    expect(html).toContain('Compensado R$ 2.000,00');
    expect(html).toContain('bruto R$ 4.000,00 − compensado R$ 2.000,00');
    expect(html).toContain('Adiantado R$ 2.000,00 · A compensar R$ 0,00');
  });

  it('render parcial: selo parcialmente compensado com os dois valores', () => {
    const db = canonico();
    db.medicao[1] = medicao({ vtotal: 1500 });
    aplicarCompensacaoMedicao(db, db.medicao[1], { excludeIdx: 1 });
    const html = renderFinanceiroHtml(db);
    expect(html).toContain('Parcialmente compensado');
    expect(html).toContain('compensado R$ 1.500,00 · a compensar R$ 500,00');
  });

  it('compensação sem referência consome FIFO; rejeitada não consome', () => {
    const db = canonico();
    db.financeiro = [
      adiantamento({ real: 1000, data: '2026-12-01' }),
      adiantamento({ real: 1000, data: '2026-12-10' })
    ];
    db.medicao = [
      medicao({ vtotal: 1500, pgtoStatus: 'Pago', valpago: 0, compensado: 1500, compensadoDe: [] }),
      medicao({ semana: '2026-12-13', vtotal: 500, pgtoStatus: 'Pago', valpago: 0, compensado: 500, aprovacao: 'Rejeitada', compensadoDe: [] })
    ];
    const estados = compensacaoPorAdiantamento(db);
    expect(estados.get(0)).toMatchObject({ compensado: 1000, estado: 'compensado' });
    expect(estados.get(1)).toMatchObject({ compensado: 500, aCompensar: 500, estado: 'parcial' });
  });
});

describe('sem pendente, nada muda', () => {
  const semAdiantamento = () => {
    const db = canonico();
    db.financeiro = [];
    return db;
  };

  it('sem adiantamento: sem selo, sem quebra, sem alerta nos três lugares', () => {
    const db = semAdiantamento();
    const orc = renderOrcamentoHtml(db);
    expect(orc).not.toContain('Adiantamento pendente');
    expect(orc).toContain('Saldo a executar R$ 3.000,00');

    const { tbody } = renderMedicaoHtml(db);
    expect(tbody).not.toContain('Compensável');
    expect(tbody).not.toContain('Compensado');
    expect(tbody).not.toContain('Adiantamento pendente');

    const fin = renderFinanceiroHtml(db);
    expect(fin).not.toContain('fin-selo-compensacao');
    expect(fin).not.toContain('líquido');
    expect(fin).toContain('R$ 4.000,00');
  });

  it('adiantamento ainda não pago não ganha selo nem quebra a medição', () => {
    const db = canonico();
    db.financeiro = [adiantamento({ status: 'Pendente' })];
    expect(compensacaoPorAdiantamento(db).get(0).estado).toBeNull();
    const fin = renderFinanceiroHtml(db);
    expect(fin).not.toContain('fin-selo-compensacao');
    expect(fin).not.toContain('bruto R$ 4.000,00 −');
  });

  it('classes novas usam as tintas dos temas, sem cor fixa nova', () => {
    for (const trecho of [
      '.orc-contrato {', '.med-compensacao {', '.med-pendente-alerta {',
      '.financeiro-page .fin-compensacao-detalhe {',
      '.financeiro-page .fin-liquido {'
    ]) {
      expect(css, trecho).toContain(trecho);
    }
    expect(css).toContain('.medicao-page .med-compensacao { color: var(--ux-muted); }');
  });
});
