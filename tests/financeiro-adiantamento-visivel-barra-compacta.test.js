// tests/financeiro-adiantamento-visivel-barra-compacta.test.js
// Screenshot do Tony (14/12/2026, desktop, busca "edm"): só as 3 medições
// do Edmilson apareciam no grupo Empreiteiros; os adiantamentos dele
// (categoria própria, caixa antecipado) não apareciam separados no
// recorte — não havia aba/KPI de Adiantamentos, a aba Empreiteiros
// filtrava a categoria própria para fora e o beneficiário do lançamento
// manual vinha só de `forn` (destino/trabalhador vinculado não casavam
// na busca). Além disso a barra "Lançamentos financeiros" ocupava altura
// enorme no desktop: `.form-control { width: 100% }` global sem override
// fazia cada select da barra virar uma linha inteira.
// Regra de adiantamentos intacta: medição = custo, adiantamento = caixa
// compensado na baixa, nunca somado como custo.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fmt, buildFinanceEntries } from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');
const css = read('public/css/app.css');

// Cenário do screenshot: bruto R$ 6.157,50 quitado com R$ 4.500 de caixa
// + R$ 1.657,50 compensados; adiantamentos a compensar de R$ 600
// (12/12) + R$ 1.500 (23/11) = R$ 2.100. O adiantamento antigo de
// R$ 1.657,50 (05/11) é o que já foi compensado nas medições.
const baseDb = () => ({
  config: {},
  obras: [{ cod: 'OB1', nome: 'Obra 1', status: 'Em andamento', orc: 50000 }],
  orcamento: [{
    obra: 'OB1', etapa: 'Fundação', desc: 'Estrutura', empreiteiro: 'Edmilson',
    unid: 'vb', qtd: 1, vunit: 20000, vtotal: 20000, id: 'svc-a'
  }],
  financeiro: [
    {
      obra: 'OB1', etapa: 'Fundação', tipo: 'Adiantamento', forn: 'Edmilson',
      desc: 'Adiantamento estrutura', data: '2026-11-05', real: 1657.5, status: 'Pago'
    },
    {
      obra: 'OB1', etapa: 'Fundação', tipo: 'Adiantamento', forn: 'Edmilson',
      desc: 'Adiantamento estrutura', data: '2026-11-23', real: 1500, status: 'Pago'
    },
    {
      // Beneficiário só pelo destino explícito (forn vazio): a busca por
      // beneficiário tem de encontrar igual encontra a medição.
      obra: 'OB1', etapa: 'Fundação', tipo: 'Adiantamento', forn: '',
      destino: 'emp:Edmilson', desc: 'Adiantamento estrutura',
      data: '2026-12-12', real: 600, status: 'Pago'
    }
  ],
  presenca: [],
  medicao: [
    { vtotal: 2137.5, compensado: 637.5, semana: '2026-12-05' },
    { vtotal: 2020, compensado: 520, semana: '2026-12-10' },
    { vtotal: 2000, compensado: 500, semana: '2026-12-13' }
  ].map((m) => ({
    obra: 'OB1', etapa: 'Fundação', servico: 'Estrutura', serviceId: 'svc-a',
    equipe: 'Edmilson', pgtoStatus: 'Parcial', valpago: 1500,
    aprovacao: 'Aprovada', ...m
  })),
  almocos: [], compras: [], tarefas: [], trabalhadores: []
});

function renderFinanceiro(db, { periodo = 'custom', busca = 'edm', categoria = '' } = {}) {
  document.body.innerHTML = read('public/pages/financeiro.html');
  globalThis.DB = db;
  for (const nome of ['fmt', 'fmtDate', 'parseMoney', 'escapeHTML', 'statusBadge']) {
    if (window[nome]) globalThis[nome] = window[nome];
  }
  const inicio = appSrc.indexOf('// ==================== FINANCEIRO ====================');
  const fim = appSrc.indexOf('// ==================== ORÇAMENTO ====================');
  const api = new Function(
    appSrc.slice(inicio, fim) + '\nreturn { renderFinanceiro, filterFinanceiro, finState };')();
  if (periodo === 'custom') {
    document.getElementById('fin-view-type').value = 'custom';
    document.getElementById('fin-data-ini').value = '2026-11-01';
    document.getElementById('fin-data-fim').value = '2026-12-31';
  } else {
    document.getElementById('fin-month').value = '12';
    const ano = document.getElementById('fin-year');
    ano.innerHTML = '<option value="2026">2026</option>';
    ano.value = '2026';
  }
  api.renderFinanceiro();
  if (categoria) window.setFinCategory(categoria);
  if (busca) {
    document.getElementById('fin-busca').value = busca;
    api.filterFinanceiro();
  }
  return {
    ...api,
    tbody: document.getElementById('fin-tbody').innerHTML,
    tfoot: document.getElementById('fin-tfoot').innerHTML,
    kpis: document.getElementById('fin-kpis').innerHTML,
    tabs: document.getElementById('fin-tabs').innerHTML
  };
}

describe('financeiro — adiantamento visível e separado no recorte', () => {
  it('busca "edm" na aba Empreiteiros mostra medições e grupo Adiantamentos', () => {
    const { tbody, tfoot, kpis, tabs } = renderFinanceiro(baseDb(), { categoria: 'empreiteiro' });
    expect(tbody).toContain('Empreiteiros');
    expect(tbody).toContain('Adiantamentos');
    expect(tbody).toContain(fmt(600));
    expect(tbody).toContain(fmt(1500));
    expect(tbody).toContain(fmt(1657.5));
    expect(tbody).toContain('A compensar');
    expect(tbody).toContain('Compensado');
    expect(tbody).toContain('Quitado');
    expect(tfoot).toContain('Total do filtro (6 lançamento(s))');
    expect(tfoot).toContain(fmt(6157.5));
    expect(tfoot).toContain('Já adiantado, a compensar na próxima medição:');
    expect(tfoot).toContain(fmt(2100));
    expect(window._finSummary.kpis.total).toBe(6157.5);
    expect(window._finSummary.kpis.aPagar).toBe(0);
    expect(tabs).toContain('Adiantamentos');
    expect(kpis).toContain('Adiantamentos');
    expect(kpis).toContain('não é custo');
  });

  it('mês de dezembro: adiantamento do mês aparece; o de novembro fica no período dele', () => {
    const { tbody, tfoot } = renderFinanceiro(baseDb(), { periodo: 'mes', categoria: 'empreiteiro' });
    expect(tbody).toContain('Adiantamentos');
    expect(tbody).toContain(fmt(600));
    expect(tbody).not.toContain("23/11/2026");
    expect(tfoot).toContain('Já adiantado, a compensar na próxima medição:');
    expect(tfoot).toContain(fmt(600));
    expect(tfoot).toContain(fmt(6157.5));
  });

  it('aba Adiantamentos isola só os adiantamentos, sem custo no total', () => {
    const { tbody, tfoot } = renderFinanceiro(baseDb(), { categoria: 'adiantamento' });
    expect(tbody).toContain('Adiantamentos');
    expect(tbody).not.toContain('Empreiteiros');
    expect(tfoot).toContain('Total do filtro (3 lançamento(s))');
    expect(tfoot).toContain(fmt(0));
    expect(tfoot).toContain(fmt(2100));
  });

  it('beneficiário do adiantamento resolve destino/trabalhador, não só forn', () => {
    const viaDestino = buildFinanceEntries(
      [{ obra: 'OB1', tipo: 'Adiantamento', forn: '', destino: 'emp:Edmilson', data: '2026-12-12', real: 600, status: 'Pago' }],
      [], [], [], { orcamento: baseDb().orcamento });
    expect(viaDestino.all[0].benef).toBe('Edmilson');

    const viaTrabalhador = buildFinanceEntries(
      [{ obra: 'OB1', tipo: 'Adiantamento', forn: '', trab: 'TR1', destino: 'trab:TR1', data: '2026-12-12', real: 600, status: 'Pago' }],
      [], [], [], { trabalhadores: [{ cod: 'TR1', nome: 'Edmilson Sousa' }] });
    expect(viaTrabalhador.all[0].benef).toBe('Edmilson Sousa');
  });
});

describe('financeiro — barra de lançamentos compacta no desktop', () => {
  it('selects da barra têm largura automática no desktop (não 100%)', () => {
    const desktop = css.slice(css.indexOf('/* Financeiro desktop: barra de lançamentos compacta'));
    expect(desktop).toContain('@media (min-width: 769px)');
    expect(desktop).toContain('.financeiro-page .fin-table-tools .form-control');
    expect(desktop).toContain('width: auto');
    expect(desktop).toContain('#fin-status-filter');
    expect(desktop).toContain('.fin-table-tools .search-input');
    expect(desktop).toContain('.fin-table-card .ux-card-head');
    expect(desktop).toContain('align-items: center');
  });

  it('mobile sem regressão: filtros recolhíveis continuam no breakpoint 768px', () => {
    expect(css).toContain('.ux-filtros-painel { display: none; flex-basis: 100%; }');
    expect(css).toContain('#fin-filtros-painel .fin-seg { grid-column: 1 / -1; }');
    expect(css).toContain('.financeiro-page .fin-table-tools { flex: 1 1 100%; }');
  });
});
