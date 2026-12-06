// Redesign de RELATÓRIO deduzido do diário de obra do Obra Detalhe e da
// landing de Evidências e relatórios. O preview é compilado pelo DB real.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}

import '../public/js/utils.module.js?relatorio-ux';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const html = read('public/pages/relatorios.html');
const css = read('public/css/app.css');
const appSrc = read('public/js/app_core.js');
const HOJE = '2026-11-12';

const renderStart = appSrc.indexOf('async function renderRelatorios()');
const renderEnd = appSrc.indexOf('function resetRelatorios()');
const reportStart = appSrc.indexOf('function auditEsc(v)');
const reportEnd = appSrc.indexOf('function toggleAllRelSections(check)');

function baseDB() {
  return {
    config: { nomeEmpresa: 'Obra Real' },
    obras: [
      { cod: 'OB1', nome: 'Obra Beta', status: 'Em andamento', mestre: 'Ana' },
      { cod: 'OB2', nome: 'Muro lateral', status: 'Concluída' }
    ],
    tarefas: [],
    financeiro: [],
    medicao: [],
    presenca: [],
    almocos: []
  };
}

function carregarRender() {
  return new Function(appSrc.slice(renderStart, renderEnd) + '\nreturn renderRelatorios;')();
}

function carregarGerador() {
  return new Function(appSrc.slice(reportStart, reportEnd) + '\nreturn { generateAuditReport, auditEsc };')();
}

function relatorioFake() {
  return {
    empresa: 'Obra <script>Real</script>',
    logoUrl: '',
    numero: 'REL-OB1-20261112',
    hoje: HOJE,
    periodoLabel: '01/11/2026 a 12/11/2026',
    obra: { cod: 'OB1', nome: 'Obra Beta', status: 'Em andamento', mestre: 'Ana' },
    resumo: {
      totalPrevisto: 1000, totalRealizado: 800, totalPago: 500, totalAPagar: 300,
      saldo: 200, status: 'Dentro do orçamento', pct: 80, fisico: 70,
      orcamentoParcial: false, coberturaOrcamento: 100, realizadoSemPrevisto: 0
    },
    categorias: [{
      label: 'Material <script>', icon: 'inventory_2',
      previsto: 1000, realizado: 800, pago: 500, aPagar: 300
    }],
    medicoes: [], equipe: [], pendencias: [], entradas: [], duplicados: [],
    tarefas: [{
      cod: 'TF1', desc: 'Fechar laje <script>alert(1)</script>', status: 'Concluída',
      isExecutada: true, perc: 100, conclusao: '2026-11-10',
      photos: ['data:image/png;base64,EVIDENCIA']
    }]
  };
}

beforeEach(() => {
  globalThis.DB = baseDB();
  globalThis.getTodayBR = () => HOJE;
  globalThis.toast = vi.fn();
  globalThis.checkRelObra = vi.fn();
  globalThis.fotosDeRegistro = () => [];
  globalThis.taskPhotoCaption = undefined;
  window.buildObraReport = vi.fn(() => relatorioFake());
  delete window.requireFeature;
  window.__relatorioAtual = null;
  sessionStorage.setItem('gestaoUser', JSON.stringify({ name: 'Fiscal Real' }));
  document.body.innerHTML = html;
  const sel = document.getElementById('rel-obra');
  sel.innerHTML = '<option value=""></option>' +
    (DB.obras || []).map(o => `<option value="${o.cod}">${o.nome}</option>`).join('');
  sel.value = 'OB1';
});

describe('RELATÓRIO — shell do UX Pilot com escopo próprio', () => {
  it('usa a classe escopada, sem Tailwind CDN nem <style> embutido', () => {
    expect(html).toContain('class="ux-light-page relatorio-page"');
    expect(html).not.toContain('cdn.tailwindcss.com');
    expect(html).not.toContain('<style');
    expect(css).toContain('.relatorio-page {');
    expect(css).toContain('.rel-section-grid {');
    expect(css).toContain('.rel-preview-area {');
  });

  it('mantém filtros, seções e o botão de geração', () => {
    for (const trecho of [
      'id="rel-filters"', 'id="rel-obra"', 'id="rel-obra-info"',
      'id="rel-data-ini"', 'id="rel-data-fim"', 'id="rel-responsavel"',
      'onchange="checkRelObra()"',
      'Gerar Relatório de Vistoria', 'onclick="generateAuditReport()"',
      'id="btn-gerar-relatorio"', 'disabled',
      '>description<',
      'id="rel-sections-panel"', 'onclick="toggleAllRelSections(true)"',
      'onclick="toggleAllRelSections(false)"',
      'id="rel-sec-resumo"', 'id="rel-sec-categorias"', 'id="rel-sec-medicoes"',
      'id="rel-sec-equipe"', 'id="rel-sec-pendencias"', 'id="rel-sec-extrato"',
      'id="rel-sec-fotos-tarefas"', 'id="rel-tarefas-status"',
      'id="rel-tarefas-com-fotos-only"', 'id="rel-preview-area"',
      'onchange="syncRelTaskFilters()"',
      "setRelPeriodoRapido('mes')", "setRelPeriodoRapido('7d')", "setRelPeriodoRapido('tudo')",
      'rel-select-wrap', 'rel-select-caret'
    ]) {
      expect(html, trecho).toContain(trecho);
    }
  });

  it('mantém exportação/ impressão centralizadas na página de relatórios', () => {
    expect(html).not.toContain('printAuditReport()');
    expect(html).not.toContain('shareRelatorioWhatsApp()');
    expect(html).not.toContain('window.print()');
    expect(appSrc).toContain('function generateAuditReport()');
    expect(appSrc).toContain('function printAuditReport()');
    expect(appSrc).toContain('function shareRelatorioWhatsApp()');
    expect(appSrc).toContain('window.__relatorioAtual = report');
    expect(appSrc.split('window.print()')).toHaveLength(2);
  });

  it('não traz dados fictícios do export para o app', () => {
    for (const trecho of [
      'Construtora Horizonte', 'Residencial Vista Serra', 'R$ 4,82M',
      '214 fotos', 'Plotly'
    ]) {
      expect(html, trecho).not.toContain(trecho);
    }
  });
});

describe('RELATÓRIO — renderização com dados reais', () => {
  it('popula o seletor de obras a partir do DB', async () => {
    const renderRelatorios = carregarRender();
    await renderRelatorios();

    const opcoes = [...document.querySelectorAll('#rel-obra option')].map(o => o.value);
    expect(opcoes).toEqual(['', 'OB1', 'OB2']);
    expect(document.querySelectorAll('#rel-obra option')[1].textContent).toBe('Obra Beta');
    expect(document.getElementById('rel-responsavel').value).toBe('Fiscal Real');
  });

  it('compila o preview e escapa texto vindo do banco', () => {
    const { generateAuditReport } = carregarGerador();
    generateAuditReport();

    const preview = document.getElementById('rel-preview-area');
    expect(preview.textContent).toContain('Obra Beta');
    expect(preview.textContent).toContain('Material <script>');
    expect(preview.innerHTML).toContain('Material &lt;script&gt;');
    expect(preview.innerHTML).not.toContain('Material <script>');
    // A serialização de atributos não reescapa '<', então o texto aparece
    // legível em innerHTML; o que importa é nenhum <script> virar elemento.
    expect(preview.querySelectorAll('script')).toHaveLength(0);
    expect(preview.textContent).toContain('Fechar laje <script>alert(1)</script>');
    expect(preview.querySelectorAll('figure.audit-task-photo-card[data-photo]')).toHaveLength(1);
    expect(preview.querySelectorAll('img[onerror]')).toHaveLength(0);
    expect(preview.querySelectorAll('button[onclick="printAuditReport()"]')).toHaveLength(2);
    expect(preview.querySelectorAll('button[onclick="shareRelatorioWhatsApp()"]')).toHaveLength(2);
    expect(window.__relatorioAtual.numero).toBe('REL-OB1-20261112');
    expect(window.buildObraReport).toHaveBeenCalledTimes(1);
  });

  it('respeita o checkpoint de feature antes de gerar', () => {
    window.requireFeature = vi.fn(() => false);
    const { generateAuditReport } = carregarGerador();
    generateAuditReport();

    expect(window.requireFeature).toHaveBeenCalledWith('relatorio.marca');
    expect(window.buildObraReport).not.toHaveBeenCalled();
    delete window.requireFeature;
  });
});

describe('RELATÓRIO — polimentos visuais e filtros condicionais', () => {
  const syncStart = appSrc.indexOf('function syncRelTaskFilters()');
  const syncEnd = appSrc.indexOf('window.syncRelTaskFilters');

  function carregarSync() {
    return new Function(appSrc.slice(syncStart, syncEnd) + '\nreturn syncRelTaskFilters;')();
  }

  it('desabilita os subfiltros de tarefas quando a seção de fotos está desmarcada', () => {
    const syncRelTaskFilters = carregarSync();
    const master = document.getElementById('rel-sec-fotos-tarefas');
    const status = document.getElementById('rel-tarefas-status');
    const fotosOnly = document.getElementById('rel-tarefas-com-fotos-only');
    const wrap = document.querySelector('.rel-task-filter');

    master.checked = false;
    expect(syncRelTaskFilters()).toBe(false);
    expect(status.disabled).toBe(true);
    expect(fotosOnly.disabled).toBe(true);
    expect(wrap.classList.contains('is-disabled')).toBe(true);

    master.checked = true;
    expect(syncRelTaskFilters()).toBe(true);
    expect(status.disabled).toBe(false);
    expect(fotosOnly.disabled).toBe(false);
    expect(wrap.classList.contains('is-disabled')).toBe(false);
  });

  it('a barra de avanço financeiro fica vermelha ao estourar o orçamento', () => {
    window.buildObraReport = vi.fn(() => {
      const r = relatorioFake();
      r.resumo.totalRealizado = 1139;
      r.resumo.pct = 113.9;
      r.resumo.saldo = -139;
      r.resumo.status = 'Acima do orçamento em 13.9%';
      return r;
    });
    const { generateAuditReport } = carregarGerador();
    generateAuditReport();

    const preview = document.getElementById('rel-preview-area');
    const barras = preview.querySelectorAll('.audit-progress .audit-bar');
    expect(barras).toHaveLength(2);
    expect(barras[1].classList.contains('is-over')).toBe(true);
    // Teto de exibição (fix/medicao-percentual-teto-100): o headline trava
    // em 100%; o estouro continua visível no status "Acima do orçamento".
    expect(preview.textContent).toContain('100.0% do orçamento');
    expect(preview.textContent).not.toContain('113.9% do orçamento');
    expect(preview.textContent).toContain('Acima do orçamento em 13.9%');
  });

  it('não repete a obra no título e corrige a grafia da empresa no relatório', () => {
    window.buildObraReport = vi.fn(() => {
      const r = relatorioFake();
      r.empresa = 'YURI CONSTRUCAO';
      return r;
    });
    const { generateAuditReport } = carregarGerador();
    generateAuditReport();

    const preview = document.getElementById('rel-preview-area');
    expect(preview.querySelector('.audit-title').textContent).not.toContain('Obra Beta');
    expect(preview.querySelector('.audit-meta').textContent).toContain('Obra Beta');
    expect(preview.textContent).toContain('YURI CONSTRUÇÃO');
    expect(preview.textContent).not.toContain('YURI CONSTRUCAO');
  });

  it('o filtro da obra alinha com os demais (padding do hint vence a regra genérica)', () => {
    // Sem especificidade suficiente, o select da obra descia 22px e a dica
    // "rel-obra-info" ficava sobreposta à base do select.
    expect(css).toMatch(/\.relatorio-page \.rel-filters \.rel-obra-field \{[^}]*padding-bottom:\s*22px/);
    expect(html).toContain('id="rel-obra-info"');
  });
});
