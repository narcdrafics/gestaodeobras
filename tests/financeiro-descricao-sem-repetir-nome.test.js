// tests/financeiro-descricao-sem-repetir-nome.test.js
// Financeiro desktop: a descricao nao repete o nome que ja esta na
// coluna Beneficiario (print do Tony, 14/12/2026: "Valdenir · Semana 3
// · 1 diaria(s)" na Descricao e "Valdenir" no Beneficiario). No card
// mobile a descricao e a linha principal e mantem o nome. So exibicao:
// entry.desc nao muda, entao busca pelo nome e relatorios (que usam a
// descricao completa da fonte) seguem iguais.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');
const css = read('public/css/app.css');

const baseDb = () => ({
  config: {},
  obras: [{ cod: 'OB1', nome: 'Obra 1', status: 'Em andamento', orc: 10000 }],
  orcamento: [{
    obra: 'OB1', etapa: 'Fundação', desc: 'Estrutura', empreiteiro: 'Edmilson',
    unid: 'vb', qtd: 1, vunit: 10000, vtotal: 10000, id: 'svc-a'
  }],
  financeiro: [
    { // Adiantamento com o nome abrindo a descricao manual.
      obra: 'OB1', etapa: 'Fundação', tipo: 'Adiantamento', forn: 'Edmilson',
      desc: 'Edmilson · adiantamento estrutura', data: '2026-12-10',
      real: 2100, status: 'Pendente'
    },
    { // CLT manual com o nome abrindo a descricao.
      obra: 'Geral', tipo: 'CLT', forn: 'Maria',
      desc: 'Maria · Salário dezembro', data: '2026-12-05',
      real: 2000, status: 'Pendente'
    },
    { // Nome colado em outra palavra nao e prefixo: nao corta.
      obra: 'OB1', tipo: 'Material', forn: 'Valdenir',
      desc: 'Valdenirson cimento', data: '2026-12-06',
      real: 100, status: 'Pendente'
    }
  ],
  presenca: [{
    data: '2026-12-14', obra: 'OB1', nome: 'Valdenir', funcao: 'Pedreiro',
    presenca: 'Presente', hnorm: 8, hextra: 0, diaria: 200, total: 200,
    pgtoStatus: 'Pendente'
  }],
  medicao: [{
    obra: 'OB1', etapa: 'Fundação', servico: 'Edmilson · Estrutura',
    serviceId: 'svc-a', equipe: 'Edmilson', semana: '2026-12-12',
    vtotal: 4000, pgtoStatus: 'Pendente', valpago: 0, aprovacao: 'Aprovada'
  }],
  almocos: [{
    data: '2026-12-11', obra: 'OB1', empreiteiro: 'Restaurante Sabor',
    qtd: 2, vunit: 20, vtotal: 40, pgtoStatus: 'Pendente'
  }],
  compras: [], tarefas: [],
  trabalhadores: [{
    cod: 'TR9', nome: 'Maria', funcao: 'Pedreira', vinculo: 'CLT',
    salarioBase: 2000, admissao: '2026-01-05', jornadaSemanal: 44,
    status: 'Ativo'
  }]
});

function montar(db) {
  document.body.innerHTML = read('public/pages/financeiro.html');
  globalThis.DB = db;
  for (const nome of ['fmt', 'fmtDate', 'parseMoney', 'escapeHTML', 'statusBadge', 'uiEmptyState', 'obName', 'safeSetInner']) {
    if (window[nome]) globalThis[nome] = window[nome];
  }
  window.autoBindTableLabels = () => {};
  if (window.Element) window.Element.prototype.scrollIntoView = () => {};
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

const tbody = () => document.getElementById('fin-tbody').innerHTML;
// O que cada breakpoint mostra: remove os spans da outra versao.
const visivelDesktop = (html) => html.replace(/<span class="fin-desc-mobile">.*?<\/span>/g, '');
const visivelMobile = (html) => html.replace(/<span class="fin-desc-desktop">.*?<\/span>/g, '');
const celulasDescricao = () => [...document.querySelectorAll('#fin-tbody td[data-label="Descrição"]')];
const celulaCom = (trecho) => celulasDescricao().find(td => td.innerHTML.includes(trecho));

describe('financeiro — descricao sem repetir o beneficiario', () => {
  it('grupo de diarias: desktop "Semana 3 · 1 diaria(s)", nome so no Beneficiario; mobile mantem o nome', () => {
    montar(baseDb());
    const linha = document.querySelector('#fin-tbody tr.fin-labor-row');
    expect(linha).toBeTruthy();
    const desktop = visivelDesktop(linha.outerHTML);
    expect(desktop).toContain('Semana 3');
    expect(desktop).toContain('· 1 diária(s)');
    // Nome uma vez na linha desktop: a coluna Beneficiario.
    expect(desktop.split('Valdenir').length - 1).toBe(1);
    expect(desktop).toContain('data-label="Beneficiário">Valdenir</td>');
    const mobile = visivelMobile(linha.outerHTML);
    expect(mobile).toContain('<span class="fin-desc-mobile">Valdenir</span>');
    expect(mobile).toContain('· Semana 3');
    expect(mobile).toContain('· 1 diária(s)');
  });

  it('diaria expandida (desc == nome): desktop mostra a funcao, mobile o nome', () => {
    const api = montar(baseDb());
    api.finState.expanded.add('labor:Valdenir|Semana 3');
    api.renderFinanceiro();
    const filha = document.querySelector('#fin-tbody tr.fin-child-row');
    expect(filha).toBeTruthy();
    const desktop = visivelDesktop(filha.outerHTML);
    expect(desktop).toContain('<span class="fin-desc-desktop">Pedreiro</span>');
    expect(desktop.split('Valdenir').length - 1).toBe(1);
    expect(visivelMobile(filha.outerHTML))
      .toContain('<span class="fin-desc-mobile">Valdenir</span>');
  });

  it('almoco (desc == nome): desktop mostra a qtd, mobile o nome', () => {
    montar(baseDb());
    const celula = celulaCom('Restaurante Sabor');
    expect(celula.innerHTML).toContain('<span class="fin-desc-desktop">2 almoço(s)</span>');
    expect(celula.innerHTML).toContain('<span class="fin-desc-mobile">Restaurante Sabor</span>');
    expect(visivelDesktop(celula.outerHTML)).not.toContain('Restaurante Sabor');
  });

  it('medicao, adiantamento e CLT com nome abrindo a descricao cortam so no desktop', () => {
    montar(baseDb());
    const medicao = celulaCom('Edmilson · Estrutura');
    expect(medicao.innerHTML).toContain('<span class="fin-desc-desktop">Estrutura</span>');
    expect(medicao.innerHTML).toContain('<span class="fin-desc-mobile">Edmilson · Estrutura</span>');

    const adiantamento = celulaCom('adiantamento estrutura');
    expect(adiantamento.innerHTML)
      .toContain('<span class="fin-desc-desktop">adiantamento estrutura</span>');
    expect(adiantamento.innerHTML)
      .toContain('<span class="fin-desc-mobile">Edmilson · adiantamento estrutura</span>');

    const cltManual = celulaCom('Salário dezembro');
    expect(cltManual.innerHTML).toContain('<span class="fin-desc-desktop">Salário dezembro</span>');
    expect(cltManual.innerHTML).toContain('<span class="fin-desc-mobile">Maria · Salário dezembro</span>');
  });

  it('CLT calculado ja nao repete (Fechamento CLT) e descricao sem prefixo fica intacta', () => {
    montar(baseDb());
    const calculado = celulaCom('Fechamento CLT 12/2026');
    expect(calculado).toBeTruthy();
    expect(calculado.innerHTML).not.toContain('fin-desc-');
    const material = celulaCom('Valdenirson cimento');
    expect(material.innerHTML).toContain('<b>Valdenirson cimento</b>');
    expect(material.innerHTML).not.toContain('fin-desc-');
  });

  it('busca continua encontrando pelo nome e a descricao da fonte nao muda', () => {
    const api = montar(baseDb());
    // Fonte intacta: relatorio/extrato usa entry.desc completo.
    const entradas = window._finSummary.all;
    expect(entradas.find(e => e.source === 'pre').desc).toBe('Valdenir');
    expect(entradas.find(e => e.source === 'med').desc).toBe('Edmilson · Estrutura');
    expect(entradas.find(e => e.source === 'alm').desc).toBe('Restaurante Sabor');

    api.finState.busca = 'valdenir';
    api.renderFinanceiro();
    expect(tbody()).toContain('Semana 3');
    expect(tbody()).not.toContain('Restaurante Sabor');

    api.finState.busca = 'edmilson';
    api.renderFinanceiro();
    expect(tbody()).toContain('Estrutura');
    expect(tbody()).toContain('adiantamento estrutura');
    expect(tbody()).not.toContain('Semana 3');
  });

  it('CSS alterna as versoes por breakpoint e imprime a desktop', () => {
    expect(css).toMatch(/@media \(min-width: 769px\) \{\s*\.financeiro-page \.fin-desc-mobile \{ display: none; \}/);
    expect(css).toMatch(/@media \(max-width: 768px\) \{\s*\.financeiro-page \.fin-desc-desktop \{ display: none; \}/);
    expect(css).toMatch(/@media print \{\s*\.financeiro-page \.fin-desc-mobile \{ display: none !important; \}/);
  });
});
