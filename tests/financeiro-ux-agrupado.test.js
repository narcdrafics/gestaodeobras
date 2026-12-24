// Financeiro agrupado (print do Tony, 24/12/2026): o dropdown por pessoa
// funciona, mas a leitura enganava — data solta no cabecalho, coluna
// Beneficiario vazia, "Semana 5" sem periodo, pago/abatido duplicado,
// sem progresso, contagem em caixa alta. Polimento so de exibicao:
// nenhum total muda.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');
const css = read('public/css/app.css');

const presenca = (data, total) => ({
  data, obra: 'OB001', nome: 'Valdenir', trab: 'TR002', funcao: 'Ajudante',
  presenca: 'Presente', hnorm: 8, hextra: 0, diaria: total, total,
  pgtoStatus: 'Pendente'
});

function baseDb(manualStatus = 'Pago') {
  return {
    config: {},
    obras: [{ cod: 'OB001', nome: 'Timbumba', status: 'Em andamento' }],
    orcamento: [],
    trabalhadores: [
      { cod: 'TR002', nome: 'Valdenir', funcao: 'Ajudante', admissao: '2026-01-01', status: 'Ativo' }
    ],
    presenca: [
      presenca('2026-12-21', 140), presenca('2026-12-22', 140),
      presenca('2026-12-23', 140), presenca('2026-12-30', 70)
    ],
    financeiro: [{
      data: '2026-12-24', obra: 'OB001', tipo: 'Diarista',
      desc: 'Adiantamento — Valdenir', forn: 'Valdenir', trab: 'TR002',
      destino: 'trab:TR002', pagamentoDiarista: true,
      real: 150, prev: 490, status: manualStatus,
      valpago: manualStatus === 'Pago' ? 150 : 0
    }],
    medicao: [],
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
const personRow = () => document.querySelector('#fin-tbody tr.fin-person-row');

describe('financeiro — UX do agrupado por pessoa', () => {
  it('cabecalho da pessoa mostra periodo coberto, nao a data futura solta', () => {
    montar();
    const data = personRow().querySelector('td[data-label="Data"]').textContent;
    expect(data).toContain('21–30/12');
    expect(data).not.toContain('30/12/2026');
  });

  it('semana rotulada pelo periodo real e diarias, semana so como apoio', () => {
    montar();
    const labor = [...document.querySelectorAll('#fin-tbody tr.fin-labor-row')]
      .find(tr => tr.textContent.includes('21–23/12'));
    expect(labor).toBeTruthy();
    expect(labor.textContent).toContain('3 diárias');
    expect(labor.textContent).toContain('Semana 4');
    expect(labor.querySelector('td[data-label="Data"]').textContent)
      .toContain('21–23/12');
  });

  it('agrupado nao tem coluna Beneficiario vazia; funcao so junto ao nome', () => {
    const api = montar();
    const labor = window._finUnits.find(u => u.kind === 'labor');
    api.finState.expanded.add(labor.key);
    api.renderFinanceiro();
    const agrupadas = document.querySelectorAll(
      '#fin-tbody tr.fin-person-row, #fin-tbody tr.fin-labor-row, #fin-tbody tr.fin-child-row');
    expect(agrupadas.length).toBeGreaterThan(0);
    agrupadas.forEach(tr => {
      expect(tr.querySelector('td[data-label="Beneficiário"]')).toBeNull();
      expect(tr.querySelector('td[data-label="Descrição"]').getAttribute('colspan'))
        .toBe('2');
    });
    expect(personRow().textContent.split('Ajudante').length - 1).toBe(1);
    expect(tbody().textContent).not.toContain('—\n');
  });

  it('pago nao duplica com abatido; reservado mantem rotulo proprio', () => {
    montar();
    const texto = tbody().textContent;
    expect(texto).toContain('R$ 150,00 pago · falta R$ 270,00');
    expect(texto).not.toContain('abatido R$');

    montar(baseDb('Pendente'));
    const reservado = tbody().textContent;
    expect(reservado).toContain('reservado p/ lançamento pendente R$ 150,00');
    expect(reservado).toContain('falta R$ 270,00');
    expect(reservado).not.toContain('R$ 150,00 pago');
  });

  it('cabecalho da pessoa tem pago/reservado, barra de progresso e acao visivel', () => {
    montar();
    const linha = personRow();
    expect(linha.textContent).toContain('Total R$ 490,00');
    expect(linha.textContent).toContain('Pago R$ 150,00');
    expect(linha.textContent).toContain('A pagar R$ 340,00');
    const barra = linha.querySelector('.fin-progress');
    expect(barra).toBeTruthy();
    expect(barra.getAttribute('aria-valuenow')).toBe('31');
    expect(barra.querySelector('.fin-progress-pago')).toBeTruthy();
    const acao = linha.querySelector('td[data-label="Ações"] .fin-pay-btn');
    expect(acao).toBeTruthy();
    expect(acao.textContent).toContain('Marcar pago');

    montar(baseDb('Pendente'));
    expect(personRow().textContent).toContain('Reservado R$ 150,00');
    expect(personRow().querySelector('.fin-progress-reservado')).toBeTruthy();
  });

  it('contagens em texto normal no plural e totais inalterados', () => {
    montar();
    expect(tbody().textContent).toContain('1 funcionário · 5 lançamentos');
    expect(tbody().textContent).toContain('5 lançamentos · 4 diárias');
    expect(css).toMatch(/\.fin-group-count \{[^}]*text-transform: none/);
    expect(css).toMatch(/\.fin-selo-compensacao \{[^}]*text-transform: none/);
    expect(window._finSummary.kpis.total).toBe(490);
    expect(window._finSummary.kpis.aPagar).toBe(340);
    const pessoa = window._finUnits.find(u => u.kind === 'person');
    expect(pessoa.total).toBe(490);
    expect(pessoa.aPagar).toBe(340);
  });

  it('hierarquia de selecao e indentacao por nivel; borda so na 1a celula', () => {
    const api = montar();
    const labor = window._finUnits.find(u => u.kind === 'labor');
    api.finState.expanded.add(labor.key);
    api.renderFinanceiro();
    expect(document.querySelector('.fin-check-grupo')).toBeTruthy();
    expect(personRow().classList.contains('fin-depth-1')).toBe(true);
    expect(personRow().querySelector('.fin-check-pessoa')).toBeTruthy();
    const manual = [...document.querySelectorAll('#fin-tbody tr.fin-child-row')]
      .find(tr => tr.textContent.includes('Adiantamento'));
    expect(manual.classList.contains('fin-depth-2')).toBe(true);
    expect(manual.querySelector('.fin-check-filho')).toBeTruthy();
    const diaria = document.querySelector('#fin-tbody tr.fin-depth-3');
    expect(diaria).toBeTruthy();
    expect(diaria.querySelector('.fin-check-linha')).toBeTruthy();
    // A linha manual nao tem mais borda laranja em toda coluna.
    expect(css).not.toMatch(/\.fin-child-row td \{[^}]*border-left/);
    expect(css).toMatch(/\.fin-child-row td:first-child \{ border-left/);
    expect(css).toMatch(/tr\.fin-depth-3 td:first-child \{ padding-left: 74px/);
  });
});
