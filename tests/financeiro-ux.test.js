// Redesign de FINANCEIRO deduzido de Orçamento + fluxo de aprovação de
// Medições. KPIs, abas, agrupamentos, totais e paginação vêm do DB real.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}

import '../public/js/utils.module.js?financeiro-ux';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const html = read('public/pages/financeiro.html');
const css = read('public/css/app.css');
const appSrc = read('public/js/app_core.js');

const inicio = appSrc.indexOf('// ==================== FINANCEIRO ====================');
const fim = appSrc.indexOf('// ==================== ORÇAMENTO ====================');
const hoje = new Date();
const data = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-15`;

function baseDB() {
  return {
    obras: [{ cod: 'OB1', nome: 'Obra Beta' }],
    financeiro: [
      {
        data, obra: 'OB1', tipo: 'Material', desc: 'Cimento real',
        forn: 'Fornecedor Real', real: 1000, prev: 1000, status: 'Pendente'
      },
      {
        data, obra: 'OB1', tipo: 'Desconto', desc: 'Desconto concedido',
        forn: 'Ana', real: 50, prev: 50, status: 'Pago'
      }
    ],
    presenca: [],
    medicao: [],
    almocos: []
  };
}

function carregarModulo() {
  return new Function(appSrc.slice(inicio, fim) + '\nreturn { renderFinanceiro, filterFinanceiro, renderFinBulkBar };')();
}

beforeEach(() => {
  globalThis.DB = baseDB();
  globalThis.toast = vi.fn();
  document.body.innerHTML = html;
});

describe('FINANCEIRO — shell do UX Pilot com escopo próprio', () => {
  it('usa a classe escopada, sem Tailwind CDN nem <style> embutido', () => {
    expect(html).toContain('class="ux-light-page financeiro-page"');
    expect(html).not.toContain('cdn.tailwindcss.com');
    expect(html).not.toContain('<style');
    expect(css).toContain('.financeiro-page {');
    expect(css).toContain('.financeiro-page .fin-kpi-grid {');
    expect(css).toContain('.fin-tabs {');
    expect(css).toContain('.fin-seg {');
    expect(css).toContain('.fin-pagination {');
  });

  it('mantém IDs, handlers e a flag pix.folha', () => {
    for (const trecho of [
      'id="fin-period-subtitle"', 'id="fin-view-type"', 'id="fin-custom-dates"',
      'id="fin-data-ini"', 'id="fin-data-fim"', 'id="fin-month"', 'id="fin-year"',
      'id="fin-kpis"', 'id="fin-tabs"', 'id="fin-bulk-bar"',
      'id="fin-group-tipo"', 'id="fin-group-obra"', 'id="fin-busca"',
      'id="fin-status-filter"', 'id="fin-page-size"', 'id="fin-tbody"',
      'id="fin-tfoot"', 'id="fin-pagination"',
      'onchange="toggleFinCustomDates()"', 'onclick="applyFinCustomPeriod()"',
      'onchange="renderFinanceiro()"', 'onclick="prepareLotePgto()"',
      'onclick="openModal(\'modal-financeiro\')"',
      'onclick="setFinGroup(\'tipo\')"', 'onclick="setFinGroup(\'obra\')"',
      'oninput="filterFinanceiro()"', 'onchange="filterFinanceiro()"',
      'onchange="setFinPageSize(this.value)"'
    ]) {
      expect(html, trecho).toContain(trecho);
    }
    expect(html.split('data-feature="pix.folha"')).toHaveLength(2);
    expect(html.split('class="fin-standard-dates"')).toHaveLength(3);
  });

  it('não traz dados fictícios do export para o app', () => {
    for (const trecho of [
      'R$ 2,1M', 'R$ 312 mil', 'Construtora Horizonte', 'Residencial Vista Serra'
    ]) {
      expect(html, trecho).not.toContain(trecho);
    }
  });

  it('vira cards no celular, sem rolagem horizontal e com total em banner', () => {
    for (const trecho of [
      '.financeiro-page .fin-table-wrap thead { display: none; }',
      'content: attr(data-label)',
      'justify-content: space-between',
      'white-space: nowrap',
      '.app-shell-ux .main { padding: 16px 12px 96px; }'
    ]) {
      expect(css, trecho).toContain(trecho);
    }
    const mobile = css.slice(css.indexOf('.financeiro-page .fin-table-card { overflow: visible; }'));
    expect(mobile).toContain('.financeiro-page .fin-table-wrap tfoot');
    expect(mobile).toContain('order: -1');
    expect(mobile).toContain('min-width: 0');
  });
});

describe('FINANCEIRO — renderização com dados reais', () => {
  it('consolida o DB em KPIs, abas, tabela, totais e paginação', () => {
    const { renderFinanceiro } = carregarModulo();
    renderFinanceiro();

    expect(document.querySelectorAll('#fin-kpis .fin-kpi').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('#fin-tabs .fin-tab').length).toBeGreaterThan(1);
    expect(document.getElementById('fin-kpis').textContent).toContain('Total do mês');

    const tbody = document.getElementById('fin-tbody').textContent;
    expect(tbody).toContain('Obra Beta');
    expect(tbody).toContain('Cimento real');
    expect(tbody).toContain('Fornecedor Real');
    expect(document.getElementById('fin-tfoot').textContent).toContain('Total do filtro');
    expect(document.getElementById('fin-pagination').textContent).toContain('Página 1 de');
  });

  it('filtra por busca sem perder os handlers de seleção e PIX', () => {
    const { renderFinanceiro, filterFinanceiro, renderFinBulkBar } = carregarModulo();
    renderFinanceiro();
    window.finState.selected.add('fin:0');
    renderFinBulkBar();

    const barra = document.getElementById('fin-bulk-bar').innerHTML;
    expect(barra).toContain('data-feature="pix.folha"');
    expect(barra).toContain('bulkPagarPix()');
    expect(barra).toContain('clearFinSelection()');

    document.getElementById('fin-busca').value = 'Fornecedor Real';
    filterFinanceiro();
    const tbody = document.getElementById('fin-tbody').textContent;
    expect(tbody).toContain('Cimento real');
    expect(tbody).not.toContain('Desconto concedido');
  });

  it('escapa descrições e beneficiários vindos do banco', () => {
    DB.financeiro[0].desc = '<img src=x onerror=alert(1)>';
    DB.financeiro[0].forn = '<script>alert(2)</script>';
    const { renderFinanceiro } = carregarModulo();
    renderFinanceiro();

    const tbody = document.getElementById('fin-tbody').innerHTML;
    expect(tbody).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(tbody).toContain('&lt;script&gt;alert(2)&lt;/script&gt;');
    expect(tbody).not.toContain('<img src=x onerror=alert(1)>');
  });
});
