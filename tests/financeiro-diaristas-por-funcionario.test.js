// Financeiro 24/12/2026: "Diaristas 96" contava lançamentos, não
// pessoas, e semanas/adiantamentos de funcionários diferentes ficavam
// misturados com o nome repetido em cada linha. Pessoa vira dropdown.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');
const css = read('public/css/app.css');

const presenca = (data, nome, trab, funcao, total) => ({
  data, obra: 'OB001', nome, trab, funcao, presenca: 'Presente',
  hnorm: 8, hextra: 0, diaria: total, total, pgtoStatus: 'Pendente'
});

function baseDb() {
  return {
    config: {},
    obras: [{ cod: 'OB001', nome: 'Timbumba', status: 'Em andamento' }],
    orcamento: [],
    trabalhadores: [
      { cod: 'TR002', nome: 'Valdenir', funcao: 'Ajudante', admissao: '2026-01-01', status: 'Ativo' },
      { cod: 'TR004', nome: 'Ribamar', funcao: 'Pedreiro', admissao: '2026-01-01', status: 'Ativo' },
      { cod: 'TR010', nome: 'Maria', funcao: 'Pedreira', status: 'Ativo' },
      { cod: 'TR011', nome: 'Ana', funcao: 'Servente', status: 'Ativo' }
    ],
    presenca: [
      ...['01', '02', '03', '04', '05', '07', '08', '09']
        .map(d => presenca(`2026-12-${d}`, 'Valdenir', 'TR002', 'Ajudante', 70)),
      ...['07', '08', '09', '10', '11', '12']
        .map(d => presenca(`2026-12-${d}`, 'Ribamar', 'TR004', 'Pedreiro', 120))
    ],
    financeiro: [
      {
        data: '2026-12-24', obra: 'OB001', tipo: 'Diarista',
        desc: 'Adiantamento — Valdenir', forn: 'Valdenir', trab: 'TR002',
        destino: 'trab:TR002', pagamentoDiarista: true,
        real: 500, prev: 560, status: 'Pendente', valpago: 0
      },
      { data: '2026-12-05', obra: 'Geral', tipo: 'CLT', desc: 'Salário dezembro', forn: 'Maria', real: 1000, status: 'Pendente' },
      { data: '2026-12-05', obra: 'Geral', tipo: 'CLT', desc: 'Salário dezembro', forn: 'Ana', real: 2000, status: 'Pendente' },
      { data: '2026-12-10', obra: 'OB001', tipo: 'Adiantamento', desc: 'Adiantamento estrutura', forn: 'Edmilson', real: 600, status: 'Pago', valpago: 600 },
      { data: '2026-12-11', obra: 'OB001', tipo: 'Adiantamento', desc: 'Adiantamento alvenaria', forn: 'Walter', real: 700, status: 'Pago', valpago: 700 },
      { data: '2026-12-12', obra: 'OB001', tipo: 'Material', desc: 'Cimento', forn: 'Loja', real: 100, status: 'Pendente' }
    ],
    medicao: [
      { obra: 'OB001', etapa: 'Fundação', servico: 'Estrutura', equipe: 'Edmilson', semana: '2026-12-12', vtotal: 4000, pgtoStatus: 'Pendente', aprovacao: 'Aprovada' },
      { obra: 'OB001', etapa: 'Alvenaria', servico: 'Paredes', equipe: 'Walter', semana: '2026-12-12', vtotal: 3000, pgtoStatus: 'Pendente', aprovacao: 'Aprovada' }
    ],
    almocos: []
  };
}

function montar(db = baseDb()) {
  document.body.innerHTML = read('public/pages/financeiro.html');
  globalThis.DB = db;
  for (const nome of ['fmt', 'fmtDate', 'parseMoney', 'escapeHTML', 'statusBadge']) {
    if (window[nome]) globalThis[nome] = window[nome];
  }
  const inicio = appSrc.indexOf('// ==================== FINANCEIRO ====================');
  const fim = appSrc.indexOf('// ==================== ORÇAMENTO ====================');
  const api = new Function(
    appSrc.slice(inicio, fim) + '\nreturn { renderFinanceiro, finState };')();
  document.getElementById('fin-month').value = '12';
  const ano = document.getElementById('fin-year');
  ano.innerHTML = '<option value="2026">2026</option>';
  ano.value = '2026';
  api.renderFinanceiro();
  return api;
}

const tbody = () => document.getElementById('fin-tbody');
const personRows = () => [...document.querySelectorAll('#fin-tbody tr.fin-person-row')];
const personRow = (nome) => personRows().find(tr => tr.textContent.includes(nome));

describe('financeiro — dropdown por funcionário', () => {
  it('contagens dizem funcionários/lançamentos e totais não mudam', () => {
    montar();
    const texto = tbody().textContent;
    expect(texto).toContain('2 funcionário(s) · 15 lançamento(s)');
    expect(texto).toContain('2 funcionário(s) · 2 lançamento(s)');
    expect(texto).toContain('2 empreiteiro(s) · 2 lançamento(s)');
    expect(texto).toContain('2 beneficiário(s) · 2 lançamento(s)');
    expect(texto).toContain('1 lançamento(s)');
    expect(texto).not.toMatch(/Diaristas\s+10\b/);

    const diaristas = window._finUnits.find(u => u.kind === 'group' && u.rawKey === 'diaristas');
    expect(diaristas.peopleCount).toBe(2);
    expect(diaristas.total).toBe(1280);
    expect(diaristas.aPagar).toBe(1280);
    expect(document.getElementById('fin-tfoot').textContent)
      .toContain('Total do filtro (22 lançamento(s))');
    expect(window._finSummary.kpis.total).toBe(11380);
    expect(window._finSummary.kpis.aPagar).toBe(10080);
  });

  it('cada funcionário é um dropdown com função, total e a pagar', () => {
    montar();
    expect(personRows()).toHaveLength(8);
    expect(personRow('Valdenir').textContent).toContain('Ajudante');
    expect(personRow('Valdenir').textContent).toContain('9 lançamento(s)');
    expect(personRow('Valdenir').textContent).toContain('8 diária(s)');
    expect(personRow('Valdenir').textContent).toContain('Total R$ 560,00');
    expect(personRow('Valdenir').textContent).toContain('A pagar R$ 560,00');
    expect(personRow('Ribamar').textContent).toContain('Pedreiro');
    expect(personRow('Maria')).toBeTruthy();
    expect(personRow('Edmilson')).toBeTruthy();
    // Com vários funcionários, semanas não vêm misturadas na abertura.
    expect(tbody().textContent).not.toContain('Semana 1');
    expect(tbody().textContent).not.toContain('Semana 2');
  });

  it('expandir mostra semanas e adiantamento do funcionário, sem repetir o nome', () => {
    montar();
    const indice = window._finUnits.findIndex(u => u.kind === 'person' && u.name === 'Valdenir');
    window.toggleFinPerson(indice);

    const texto = tbody().textContent;
    expect(texto).toContain('Semana 1');
    expect(texto).toContain('Semana 2');
    expect(texto).toContain('Adiantamento');
    expect(texto).not.toContain('Adiantamento — Valdenir');
    const filhas = [...document.querySelectorAll('#fin-tbody tr.fin-labor-row, #fin-tbody tr.fin-child-row')];
    expect(filhas.length).toBeGreaterThan(0);
    filhas.forEach(tr => expect(tr.textContent).not.toContain('Valdenir'));
    // O outro funcionário continua recolhido: só as duas semanas do
    // Valdenir viram linhas de diárias.
    expect(document.querySelectorAll('#fin-tbody tr.fin-labor-row')).toHaveLength(2);
  });

  it('busca e status abrem o funcionário encontrado; seleção em lote segue por pessoa', () => {
    const api = montar();
    api.finState.busca = 'ribamar';
    api.renderFinanceiro();
    expect(tbody().textContent).toContain('Semana 2');
    expect(tbody().textContent).not.toContain('Valdenir');

    api.finState.busca = '';
    api.finState.status = 'a-pagar';
    api.renderFinanceiro();
    expect(tbody().textContent).toContain('Semana 2');

    api.finState.status = '';
    api.renderFinanceiro();
    const indice = window._finUnits.findIndex(u => u.kind === 'person' && u.name === 'Valdenir');
    window.toggleFinGroupSelection(indice, true);
    expect(api.finState.selected.size).toBe(9);
  });

  it('card mobile tem estilo próprio para o dropdown da pessoa', () => {
    expect(css).toContain('.financeiro-page .fin-person-row td');
    expect(css).toContain('.financeiro-page .fin-table-wrap tbody tr.fin-person-row');
    expect(css).toContain('.financeiro-page .fin-person-detail');
  });
});
