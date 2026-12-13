// Filtros recolhíveis no mobile — Financeiro, Presença, Medições e Obras
// (pacote 2 da auditoria de UX, 13/12/2026). Mesmo padrão da barra de
// Tarefas: busca/filtro principal sempre visíveis; demais seletores atrás
// do botão Filtros (contador de ativos + etiquetas removíveis) no celular
// (<=768px); desktop com tudo visível (painel display:contents). Nenhum
// filtro muda de id, valor ou semântica.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const css = read('public/css/app.css');
const appSrc = read('public/js/app_core.js');
const htmlFin = read('public/pages/financeiro.html');
const htmlPres = read('public/pages/presenca.html');
const htmlMed = read('public/pages/medicao.html');
const htmlObras = read('public/pages/obras.html');

const inicio = appSrc.indexOf('// ==================== FILTROS RECOLHÍVEIS (mobile) ====================');
const fim = appSrc.indexOf('// ==================== TAREFAS ====================');

function carregarModulo() {
  return new Function(appSrc.slice(inicio, fim)
    + '\nreturn { atualizarBarraFiltrosRecolhiveis, toggleFiltrosRecolhiveis, removerFiltroRecolhivel };')();
}

beforeEach(() => {
  globalThis.renderFinanceiro = vi.fn();
  globalThis.filterFinanceiro = vi.fn();
  globalThis.clearFinDateFilter = vi.fn();
  globalThis.setFinGroup = vi.fn();
  globalThis.setFinPageSize = vi.fn();
  globalThis.renderPresenca = vi.fn();
  globalThis.renderMedicao = vi.fn();
  globalThis.renderObras = vi.fn();
  globalThis.finState = { groupBy: 'tipo' };
});

function etiquetas(caixaId) {
  return [...document.querySelectorAll('#' + caixaId + ' .ux-filtro-tag')];
}

describe('FILTROS RECOLHÍVEIS — estrutura por página', () => {
  it('Financeiro: busca visível; período e agrupar/status/exibir recolhem', () => {
    document.body.innerHTML = htmlFin;
    const periodo = document.getElementById('fin-periodo-painel');
    for (const id of ['fin-view-type', 'fin-custom-dates', 'fin-month', 'fin-year']) {
      expect(periodo.querySelector('#' + id), id).not.toBeNull();
    }
    const painel = document.getElementById('fin-filtros-painel');
    for (const id of ['fin-group-tipo', 'fin-group-obra', 'fin-status-filter', 'fin-page-size']) {
      expect(painel.querySelector('#' + id), id).not.toBeNull();
    }
    expect(painel.querySelector('#fin-busca')).toBeNull();
    expect(periodo.querySelector('#fin-busca')).toBeNull();
    for (const [btn, painelId, count, ativos] of [
      ['fin-periodo-btn', 'fin-periodo-painel', 'fin-periodo-count', 'fin-periodo-ativos'],
      ['fin-filtros-btn', 'fin-filtros-painel', 'fin-filtros-count', 'fin-filtros-ativos']
    ]) {
      const el = document.getElementById(btn);
      expect(el, btn).not.toBeNull();
      expect(el.getAttribute('aria-controls')).toBe(painelId);
      expect(el.getAttribute('aria-expanded')).toBe('false');
      expect(document.getElementById(count)).not.toBeNull();
      expect(document.getElementById(ativos)).not.toBeNull();
    }
  });

  it('Presença: busca visível, agrupar/ordenar recolhem, quadro semanal intacto', () => {
    document.body.innerHTML = htmlPres;
    const painel = document.getElementById('pres-filtros-painel');
    expect(painel.querySelector('#pres-group-select')).not.toBeNull();
    expect(painel.querySelector('#pres-sort-select')).not.toBeNull();
    expect(painel.querySelector('#pres-busca')).toBeNull();
    // Quadro semanal tem um seletor só (obra): continua visível, sem recolher.
    expect(document.getElementById('pres-obra-filtro')).not.toBeNull();
    expect(painel.querySelector('#pres-obra-filtro')).toBeNull();
    expect(document.getElementById('pres-filtros-btn').getAttribute('aria-controls'))
      .toBe('pres-filtros-painel');
  });

  it('Medições: obra visível; etapa/aprovação/datas recolhem', () => {
    document.body.innerHTML = htmlMed;
    const painel = document.getElementById('med-filtros-painel');
    for (const id of ['med-filter-etapa', 'med-filter-aprovacao', 'med-filter-ini', 'med-filter-fim']) {
      expect(painel.querySelector('#' + id), id).not.toBeNull();
    }
    expect(painel.querySelector('#med-filter-obra')).toBeNull();
    expect(document.getElementById('med-filtros-btn').getAttribute('aria-controls'))
      .toBe('med-filtros-painel');
  });

  it('Obras: busca e alternar visualização visíveis; cidade/responsável/prazo recolhem', () => {
    document.body.innerHTML = htmlObras;
    const painel = document.getElementById('obras-filtros-painel');
    for (const id of ['obras-filtro-cidade', 'obras-filtro-responsavel', 'obras-filtro-prazo']) {
      expect(painel.querySelector('#' + id), id).not.toBeNull();
    }
    expect(painel.querySelector('#obras-filtro-nome')).toBeNull();
    expect(painel.querySelector('#obras-view-grid')).toBeNull();
    expect(document.getElementById('obras-filtros-btn').getAttribute('aria-controls'))
      .toBe('obras-filtros-painel');
  });

  it('desktop sem recolhimento; mobile (768px) recolhe com contador e etiquetas', () => {
    expect(css).toContain('.ux-filtros-painel { display: contents; }');
    expect(css).toContain('.ux-filtros-btn { display: none; }');
    expect(css).toContain('.ux-filtros-ativos { display: none; }');
    const bloco = css.slice(css.indexOf('/* Filtros recolhiveis no mobile'));
    expect(bloco).toContain('@media (max-width: 768px)');
    expect(bloco).toContain('.ux-filtros-btn {');
    expect(bloco).toContain('.ux-filtros-painel { display: none;');
    expect(bloco).toContain('.ux-filtros-painel.aberto {');
    expect(bloco).toContain('.ux-filtro-tag {');
    // Desktop do Financeiro mantém a ordem original (agrupar antes da busca).
    expect(bloco).toContain('.financeiro-page .fin-table-tools .fin-seg { order: -1; }');
  });

  it('cada render sincroniza a barra da própria página', () => {
    for (const pagina of ['financeiro', 'presenca', 'medicao', 'obras']) {
      expect(appSrc).toContain(`atualizarBarraFiltrosRecolhiveis('${pagina}')`);
    }
  });
});

describe('FILTROS RECOLHÍVEIS — comportamento', () => {
  it('Financeiro: contador/etiquetas de status, agrupar e exibir; remover volta ao padrão', () => {
    document.body.innerHTML = htmlFin;
    const { atualizarBarraFiltrosRecolhiveis } = carregarModulo();
    atualizarBarraFiltrosRecolhiveis('financeiro');
    expect(document.getElementById('fin-filtros-count').hidden).toBe(true);
    expect(etiquetas('fin-filtros-ativos')).toHaveLength(0);

    document.getElementById('fin-status-filter').value = 'pago';
    document.getElementById('fin-page-size').value = '50';
    globalThis.finState.groupBy = 'obra';
    atualizarBarraFiltrosRecolhiveis('financeiro');

    const count = document.getElementById('fin-filtros-count');
    expect(count.hidden).toBe(false);
    expect(count.textContent).toBe('3');
    const textos = etiquetas('fin-filtros-ativos').map(t => t.textContent);
    expect(textos.some(t => t.includes('Status: Pago'))).toBe(true);
    expect(textos.some(t => t.includes('Agrupar: Por obra'))).toBe(true);
    expect(textos.some(t => t.includes('Exibir: 50 linhas'))).toBe(true);

    const tagStatus = etiquetas('fin-filtros-ativos').find(t => t.textContent.includes('Status'));
    tagStatus.querySelector('.ux-filtro-tag-x').click();
    expect(document.getElementById('fin-status-filter').value).toBe('');
    expect(globalThis.filterFinanceiro).toHaveBeenCalled();
  });

  it('Financeiro: mês/ano correntes não contam; outro mês vira etiqueta removível', () => {
    document.body.innerHTML = htmlFin;
    const { atualizarBarraFiltrosRecolhiveis } = carregarModulo();
    const hoje = new Date();
    const mesAtual = hoje.getMonth() + 1;
    const selYear = document.getElementById('fin-year');
    selYear.innerHTML = `<option value="${hoje.getFullYear()}">${hoje.getFullYear()}</option>`;
    document.getElementById('fin-month').value = String(mesAtual);
    atualizarBarraFiltrosRecolhiveis('financeiro');
    expect(document.getElementById('fin-periodo-count').hidden).toBe(true);

    const outroMes = mesAtual % 12 + 1;
    document.getElementById('fin-month').value = String(outroMes);
    atualizarBarraFiltrosRecolhiveis('financeiro');
    expect(document.getElementById('fin-periodo-count').textContent).toBe('1');
    const tag = etiquetas('fin-periodo-ativos')[0];
    expect(tag.textContent).toContain('Mês:');

    tag.querySelector('.ux-filtro-tag-x').click();
    expect(document.getElementById('fin-month').value).toBe(String(mesAtual));
    expect(globalThis.renderFinanceiro).toHaveBeenCalled();
  });

  it('Financeiro: período personalizado etiqueta De/Até formatadas e some com mês/ano', () => {
    document.body.innerHTML = htmlFin;
    const { atualizarBarraFiltrosRecolhiveis } = carregarModulo();
    document.getElementById('fin-view-type').value = 'custom';
    document.getElementById('fin-data-ini').value = '2026-11-01';
    document.getElementById('fin-data-fim').value = '2026-11-30';
    document.getElementById('fin-month').value = '1';
    atualizarBarraFiltrosRecolhiveis('financeiro');

    expect(document.getElementById('fin-periodo-count').textContent).toBe('3');
    const textos = etiquetas('fin-periodo-ativos').map(t => t.textContent);
    expect(textos.some(t => t.includes('Período: Personalizado'))).toBe(true);
    expect(textos.some(t => t.includes('De: 01/11/2026'))).toBe(true);
    expect(textos.some(t => t.includes('Até: 30/11/2026'))).toBe(true);
    expect(textos.some(t => t.includes('Mês:'))).toBe(false);

    const tagDe = etiquetas('fin-periodo-ativos').find(t => t.textContent.includes('De:'));
    tagDe.querySelector('.ux-filtro-tag-x').click();
    expect(globalThis.clearFinDateFilter).toHaveBeenCalled();
  });

  it('Presença: agrupar/ordenar fora do padrão contam; remover volta e re-renderiza', () => {
    document.body.innerHTML = htmlPres;
    const { atualizarBarraFiltrosRecolhiveis, toggleFiltrosRecolhiveis } = carregarModulo();
    atualizarBarraFiltrosRecolhiveis('presenca');
    expect(document.getElementById('pres-filtros-count').hidden).toBe(true);

    document.getElementById('pres-group-select').value = 'obra';
    document.getElementById('pres-sort-select').value = 'data_asc';
    atualizarBarraFiltrosRecolhiveis('presenca');
    expect(document.getElementById('pres-filtros-count').textContent).toBe('2');
    const textos = etiquetas('pres-filtros-ativos').map(t => t.textContent);
    expect(textos.some(t => t.includes('Agrupar: Por Obra'))).toBe(true);
    expect(textos.some(t => t.includes('Ordenar: Mais Antigas'))).toBe(true);

    toggleFiltrosRecolhiveis('pres-filtros-painel', 'pres-filtros-btn');
    expect(document.getElementById('pres-filtros-painel').classList.contains('aberto')).toBe(true);
    expect(document.getElementById('pres-filtros-btn').getAttribute('aria-expanded')).toBe('true');
    toggleFiltrosRecolhiveis('pres-filtros-painel', 'pres-filtros-btn');
    expect(document.getElementById('pres-group-select').value).toBe('obra');

    const tag = etiquetas('pres-filtros-ativos').find(t => t.textContent.includes('Agrupar'));
    tag.querySelector('.ux-filtro-tag-x').click();
    expect(document.getElementById('pres-group-select').value).toBe('trab');
    expect(globalThis.renderPresenca).toHaveBeenCalled();
  });

  it('Medições: etapa/aprovação/data contam; remover aprovação volta ao padrão', () => {
    document.body.innerHTML = htmlMed;
    const { atualizarBarraFiltrosRecolhiveis } = carregarModulo();
    const etapa = document.getElementById('med-filter-etapa');
    etapa.innerHTML = '<option value="">Todas as etapas</option><option value="Estrutura">Estrutura</option>';
    etapa.value = 'Estrutura';
    document.getElementById('med-filter-aprovacao').value = 'Pendente';
    document.getElementById('med-filter-ini').value = '2026-12-01';
    atualizarBarraFiltrosRecolhiveis('medicao');

    expect(document.getElementById('med-filtros-count').textContent).toBe('3');
    const textos = etiquetas('med-filtros-ativos').map(t => t.textContent);
    expect(textos.some(t => t.includes('Etapa: Estrutura'))).toBe(true);
    expect(textos.some(t => t.includes('Aprovação: Pendente'))).toBe(true);
    expect(textos.some(t => t.includes('De: 01/12/2026'))).toBe(true);

    const tag = etiquetas('med-filtros-ativos').find(t => t.textContent.includes('Aprovação'));
    tag.querySelector('.ux-filtro-tag-x').click();
    expect(document.getElementById('med-filter-aprovacao').value).toBe('');
    expect(globalThis.renderMedicao).toHaveBeenCalled();
  });

  it('Obras: cidade/prazo contam; remover prazo volta ao padrão', () => {
    document.body.innerHTML = htmlObras;
    const { atualizarBarraFiltrosRecolhiveis } = carregarModulo();
    const cidade = document.getElementById('obras-filtro-cidade');
    cidade.innerHTML = '<option value="">Cidade</option><option value="São Luís">São Luís</option>';
    cidade.value = 'São Luís';
    document.getElementById('obras-filtro-prazo').value = 'vencidas';
    atualizarBarraFiltrosRecolhiveis('obras');

    expect(document.getElementById('obras-filtros-count').textContent).toBe('2');
    const textos = etiquetas('obras-filtros-ativos').map(t => t.textContent);
    expect(textos.some(t => t.includes('Cidade: São Luís'))).toBe(true);
    expect(textos.some(t => t.includes('Prazo: Vencidas'))).toBe(true);

    const tag = etiquetas('obras-filtros-ativos').find(t => t.textContent.includes('Prazo'));
    tag.querySelector('.ux-filtro-tag-x').click();
    expect(document.getElementById('obras-filtro-prazo').value).toBe('');
    expect(globalThis.renderObras).toHaveBeenCalled();
  });
});
