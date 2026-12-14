// tests/financeiro-rotulos-compensacao.test.js
// Rótulos da compensação: medição com falta zero (líquido pago +
// compensado/compensável = bruto) é QUITADO, não PARCIAL; parcial de
// verdade continua PARCIAL; total do filtro explica o adiantamento já
// pago a compensar para o "A pagar R$ 0,00" não parecer erro. Só
// exibição: status gravado e cálculos intactos.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fmt, safeSetInner } from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');

const baseDb = () => ({
  config: {}, obras: [{ cod: 'OB1', nome: 'Obra 1', status: 'Em andamento', orc: 10000 }],
  orcamento: [{
    obra: 'OB1', etapa: 'Fundação', desc: 'Estrutura', empreiteiro: 'Edmilson',
    unid: 'vb', qtd: 1, vunit: 10000, vtotal: 10000, id: 'svc-a'
  }],
  financeiro: [], presenca: [], medicao: [], almocos: [], compras: [],
  tarefas: [], trabalhadores: []
});

const adiantamento = (extra = {}) => ({
  obra: 'OB1', etapa: 'Fundação', tipo: 'Adiantamento', forn: 'Edmilson',
  desc: 'Adiantamento estrutura', data: '2026-12-10', real: 2100,
  status: 'Pago', ...extra
});

const medicao = (extra = {}) => ({
  obra: 'OB1', etapa: 'Fundação', servico: 'Estrutura', serviceId: 'svc-a',
  equipe: 'Edmilson', semana: '2026-12-12', vtotal: 4000,
  pgtoStatus: 'Pendente', valpago: 0, aprovacao: 'Aprovada', ...extra
});

function prepararPagina(pagina, db) {
  document.body.innerHTML = read(pagina);
  globalThis.DB = db;
  for (const nome of ['fmt', 'fmtDate', 'parseMoney', 'escapeHTML', 'statusBadge', 'uiEmptyState', 'obName', 'safeSetInner']) {
    if (window[nome]) globalThis[nome] = window[nome];
  }
  window.autoBindTableLabels = () => {};
  if (window.Element) window.Element.prototype.scrollIntoView = () => {};
}

function renderFinanceiro(db) {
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
  return {
    tbody: document.getElementById('fin-tbody').innerHTML,
    tfoot: document.getElementById('fin-tfoot').innerHTML,
    kpis: document.getElementById('fin-kpis').innerHTML
  };
}

function renderMedicaoFinanceiro(db) {
  prepararPagina('public/pages/medicao.html', db);
  const inicio = appSrc.indexOf('function medicaoEsc(v) {');
  const fim = appSrc.indexOf('window.closeMedicaoHistorico = closeMedicaoHistorico;')
    + 'window.closeMedicaoHistorico = closeMedicaoHistorico;'.length;
  const fabrica = new Function('window', 'DB', 'fmt', 'safeSetInner',
    appSrc.slice(inicio, fim) + '\nreturn { renderMedicao, openMedicaoHistorico };');
  const api = fabrica(window, db, fmt, safeSetInner);
  window._medView = 'financeiro';
  api.renderMedicao();
  return { ...api, tbody: document.getElementById('med-tbody').innerHTML };
}

beforeEach(() => { window._medView = undefined; });

describe('financeiro — rótulos da compensação', () => {
  it('medição quitada com compensação mostra QUITADO, não PARCIAL', () => {
    const db = baseDb();
    // Bruto 2.137,50 = líquido pago 1.500 + compensável 637,50 (falta 0),
    // pgtoStatus gravado Parcial — caso do vídeo do Tony.
    db.medicao = [medicao({ vtotal: 2137.5, pgtoStatus: 'Parcial', valpago: 1500 })];
    db.financeiro = [adiantamento()];
    const { tbody, tfoot, kpis } = renderFinanceiro(db);
    expect(tbody).toContain('Quitado');
    expect(tbody).not.toContain('>Parcial<');
    expect(tbody).toContain('compensável');
    expect(tfoot).toContain('A pagar');
    expect(tfoot).toContain('Já adiantado, a compensar na próxima medição:');
    expect(tfoot).toContain(fmt(2100));
    expect(kpis).toContain('Já adiantado, a compensar na próxima medição:');
    // Status gravado não muda: só o rótulo exibido.
    expect(db.medicao[0].pgtoStatus).toBe('Parcial');
  });

  it('parcial de verdade continua PARCIAL e sem linha explicativa sem pendente', () => {
    const db = baseDb();
    db.medicao = [medicao({ vtotal: 4000, pgtoStatus: 'Parcial', valpago: 1000 })];
    const { tbody, tfoot } = renderFinanceiro(db);
    expect(tbody).toContain('Parcial');
    expect(tbody).toContain('falta');
    expect(tfoot).not.toContain('Já adiantado');
  });

  it('medições (visão financeira) usa QUITADO com compensação e falta zero', () => {
    const db = baseDb();
    db.medicao = [medicao({ vtotal: 2137.5, pgtoStatus: 'Parcial', valpago: 1500 })];
    db.financeiro = [adiantamento()];
    const { tbody } = renderMedicaoFinanceiro(db);
    expect(tbody).toContain('Quitado');
    expect(tbody).not.toContain('>Parcial<');
  });
});
