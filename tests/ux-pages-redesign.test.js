// Redesign UX Pilot das telas Medições, Compras, Presença e Orçamento.
// O visual vive no CSS externo e escopado; os IDs e handlers usados pelo
// app_core.js precisam continuar intactos para não quebrar renderização/ações.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const paginas = {
  medicao: read('public/pages/medicao.html'),
  compras: read('public/pages/compras.html'),
  presenca: read('public/pages/presenca.html'),
  orcamento: read('public/pages/orcamento.html'),
};
const css = read('public/css/app.css');

function expectCasca(html, classe) {
  expect(html).toContain(`<div class="ux-light-page ${classe}">`);
  expect(html).not.toContain('<style');
  expect(html).not.toContain('cdn.tailwindcss.com');
}

describe('redesign UX das páginas restantes', () => {
  it('mediões preserva filtros, visões, tabela e histórico', () => {
    const html = paginas.medicao;
    expectCasca(html, 'medicao-page');
    // Sem botão de adicionar medição solta (Tony, 23/12/2026): clica no item.
    expect(html).not.toContain("openModal('modal-medicao')");
    for (const id of ['med-filter-obra', 'med-filter-etapa', 'med-filter-aprovacao', 'med-filter-ini', 'med-filter-fim']) {
      expect(html, id).toContain(`id="${id}"`);
      expect(html, id).toContain('onchange="renderMedicao()"');
    }
    expect(html).toContain('id="med-kpis"');
    expect(html).toContain('id="med-titulo"');
    expect(html).toContain('id="med-descricao"');
    expect(html).toContain('id="med-count"');
    expect(html).toContain('id="med-view-toggle"');
    for (const view of ['canteiro', 'financeiro']) {
      expect(html).toContain(`data-med-view="${view}"`);
      expect(html).toContain(`onclick="setMedicaoView('${view}')"`);
    }
    expect(html).toContain('class="ux-view-btn view-btn active" data-med-view="canteiro"');
    expect(html).toContain('id="med-head"');
    expect(html).toContain('id="med-tbody"');
    expect(html).toContain('id="med-historico"');
  });

  it('compras preserva a busca indexada da tabela', () => {
    const html = paginas.compras;
    expectCasca(html, 'compras-page');
    expect(html).toContain("onclick=\"openModal('modal-compra')\"");
    expect(html).toContain("filterTable('compras-tbody', this.value, [1,2,3])");
    expect(html).toContain('id="compras-head"');
    expect(html).toContain('id="compras-tbody"');
    for (const coluna of ['Nº Ped.', 'Data Solic.', 'Obra', 'Material/Serviço', 'Status', 'Vl. Total', 'Ações']) {
      expect(html, coluna).toContain(`<th>${coluna}</th>`);
    }
  });

  it('presença preserva quadro semanal, filtros e fechamentos', () => {
    const html = paginas.presenca;
    expectCasca(html, 'presenca-page');
    expect(html).toContain("onclick=\"openModal('modal-presenca')\"");
    for (const [id, handler] of [
      ['pres-obra-filtro', 'onchange="renderQuadroSemanal()"'],
      ['pres-busca', 'oninput="filterPresenca(this.value)"'],
      ['pres-group-select', 'onchange="renderPresenca()"'],
      ['pres-sort-select', 'onchange="renderPresenca()"'],
    ]) {
      expect(html, id).toContain(`id="${id}"`);
      expect(html, id).toContain(handler);
    }
    for (const handler of ["changeWeek(-1)", "changeWeek(1)", "prepareLotePgto('semana')"]) {
      expect(html, handler).toContain(`onclick="${handler}"`);
    }
    for (const id of ['pres-kpi', 'pres-quadro-semanal', 'pres-tbody', 'pres-totais', 'pres-empreitada', 'pres-pgto-pendentes']) {
      expect(html, id).toContain(`id="${id}"`);
    }
    expect(css).toContain('.presenca-page .presence-board thead th { position: sticky;');
    expect(css).toContain('.presenca-page .presence-board tbody tr:nth-child(even)');
    expect(css).toContain('.presenca-page #pres-kpi .ux-kpi:last-child');
    expect(css).toContain('.presenca-page .table-toolbar .toolbar-actions');
  });

  it('orçamento preserva filtro por obra, busca e colunas', () => {
    const html = paginas.orcamento;
    expectCasca(html, 'orcamento-page');
    expect(html).toContain("onclick=\"openModal('modal-orcamento')\"");
    expect(html).toContain('id="orc-filtro-obra"');
    expect(html).toContain('onchange="renderOrcamento()"');
    expect(html).toContain('id="orc-busca"');
    expect(html).toContain('oninput="filterOrcamento()"');
    expect(html).toContain('id="orc-tbody"');
    for (const coluna of ['Qtd. Prev.', 'Previsto', 'Medido', 'Pago', 'A pagar']) {
      expect(html, coluna).toContain(`<th class="num">${coluna}</th>`);
    }
    expect(html).toContain('<th>% exec.</th>');
  });

  it('mantém o visual novo no CSS escopado, sem Tailwind no app', () => {
    expect(css).toContain('.ux-light-page {');
    expect(css).toContain('--ux-paper: #F6F5F2;');
    expect(css).toContain('--ux-safety: var(--brand);');
    expect(css).toContain('family=Inter');
    expect(css).toContain('family=Manrope');
    for (const seletor of ['.ux-heading', '.ux-kpis', '.ux-card', '.ux-light-page .table-wrap', '#med-kpis:empty', '.presenca-page .presence-board']) {
      expect(css, seletor).toContain(seletor);
    }
    for (const [nome, html] of Object.entries(paginas)) {
      expect(html, nome).not.toContain('class="bg-white');
      expect(html, nome).not.toContain('fa-solid');
    }
  });
});
