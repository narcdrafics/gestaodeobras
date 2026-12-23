// Redesign do Dashboard com os dados reais do app. O HTML do UX Pilot é usado
// apenas como referência de layout: nenhum número, foto ou evento mockado.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}

import '../public/js/utils.module.js?dashboard-ux';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const html = read('public/pages/dashboard.html');
const css = read('public/css/app.css');
const appSrc = read('public/js/app_core.js');
const HOJE = '2026-11-12';

function baseDB() {
  return {
    config: { nomeEmpresa: 'Obra Real' },
    obras: [
      { cod: 'OB1', nome: 'Obra Real Beta', status: 'Em andamento', orc: 4000, mestre: 'Carlos' }
    ],
    trabalhadores: [{ cod: 'w1', nome: 'Ana', diaria: 100 }],
    presenca: [
      { data: HOJE, obra: 'OB1', trab: 'w1', presenca: 'Presente', hnorm: 8, hextra: 0 }
    ],
    financeiro: [
      { data: HOJE, obra: 'OB1', desc: 'Cimento real', real: 1000, prev: 1000 }
    ],
    medicao: [
      { semana: HOJE, obra: 'OB1', etapa: 'Alvenaria', vtotal: 500, photos: ['data:image/png;base64,MEDICAO'] }
    ],
    tarefas: [
      {
        obra: 'OB1', desc: 'Concretar laje', prazo: HOJE, status: 'A fazer', resp: 'João',
        photos: ['data:image/png;base64,TAREFA']
      }
    ],
    compras: [{ obra: 'OB1', mat: 'Areia média', status: 'Aguardando' }],
    estoque: [
      { cod: 'ES1', mat: 'Cimento CP-II', unid: 'sc', obra: 'OB1', entrada: 5, saida: 0, min: 20 }
    ]
  };
}

beforeEach(() => { globalThis.DB = baseDB(); });
afterEach(() => vi.useRealTimers());

function render(role = 'admin') {
  const start = appSrc.indexOf('window.renderDashboard = window.renderDashboard || function () {');
  const end = appSrc.indexOf('window.renderObras = window.renderObras || function () { };');
  sessionStorage.setItem('gestaoUser', JSON.stringify({ role }));
  document.body.innerHTML = html;
  window.statusBadge = (s) => `<span class="badge">${s}</span>`;
  vi.useFakeTimers();
  vi.setSystemTime(new Date(`${HOJE}T15:00:00Z`));
  delete window.renderDashboard;
  new Function(appSrc.slice(start, end))();
  window.renderDashboard();
}

describe('dashboard — shell do UX Pilot com escopo próprio', () => {
  it('usa a classe escopada, sem Tailwind CDN nem <style> embutido', () => {
    expect(html).toContain('class="ux-light-page dashboard-page"');
    expect(html).not.toContain('cdn.tailwindcss.com');
    expect(html).not.toContain('<style');
    expect(css).toContain('.dashboard-page {');
    expect(css).toContain('.db-grid-charts {');
    expect(css).toContain('.db-evidence-grid {');
  });

  it('mantém todos os IDs contratuais e os handlers existentes', () => {
    for (const trecho of [
      'id="dash-updated"', 'id="dash-actions"', 'id="kpi-grid"', 'id="alerts-grid"',
      'id="dash-tarefas-grid"', 'id="dash-show-done"', 'id="dash-done-count"',
      'id="dash-obras-tbody"', 'id="import-file"', 'onchange="importarBackup(event)"',
      'onclick="exportarBackup()"', 'onclick="verTarefasDashboard()"',
      'onchange="renderDashboard()"', 'class="dash-more"'
    ]) {
      expect(html, trecho).toContain(trecho);
    }
    expect(html.split('data-feature="exportacao"')).toHaveLength(2);
  });

  it('não traz dados fictícios do export para o app', () => {
    for (const trecho of [
      'Ricardo Almeida', 'Construtora Horizonte', 'Plotly', 'gen_',
      '214 fotos', 'Vista Serra', 'R$ 4,82M'
    ]) {
      expect(html, trecho).not.toContain(trecho);
    }
  });

  it('alinha rótulo e valor nos cards mobile usando flex estático', () => {
    // O padding base das telas claras usa :where() para ter especificidade
    // baixa; assim o padding dos cards (.table-wrap td) vence esta regra.
    expect(css).toContain(':where(.ux-light-page) tbody td { padding: 11px 14px; }');
    expect(css).not.toMatch(/\.ux-light-page tbody td\s*\{\s*padding:\s*11px 14px/);
    // O rótulo (::before) não usa position:absolute: no Chrome mobile o
    // pseudo-elemento absoluto alternava com o valor durante o scroll.
    expect(css).toContain('.table-wrap td {\n    display: flex; flex-wrap: wrap; align-items: baseline;');
    const blocoRotulo = css.slice(
      css.indexOf('.table-wrap td::before'),
      css.indexOf('.table-wrap td::before') + 420
    );
    expect(blocoRotulo).toContain('content: attr(data-label);');
    expect(blocoRotulo).toContain('position: static;');
    expect(blocoRotulo).toContain('flex: 0 0 38%;');
    expect(blocoRotulo).not.toContain('position: absolute;');
    expect(css).not.toContain('padding: 14px 16px 14px 45%');
    // Células sem rótulo não reservam a coluna da esquerda; células mescladas
    // vazias (fim do subtotal) não viram uma linha fantasma do card.
    expect(css).toContain('.table-wrap td:not([data-label])::before { content: none; display: none; }');
    expect(css).toContain('.table-wrap td[colspan]::before { content: none; display: none; }');
    expect(css).toContain('.table-wrap td[colspan]:empty { display: none; }');
    // Só a última célula sem rótulo é rodapé de ações; a rotulada mantém o
    // rótulo e não ganha o fundo de rodapé das telas claras.
    expect(css).toContain('.table-wrap td:last-child:not([data-label]):not([colspan]) {');
    expect(css).toContain('.ux-light-page .table-wrap td:last-child:not([data-label]):not([colspan]) { background: var(--ux-surface-2); }');
    // Cabeçalhos de grupo/subtotal alinham à esquerda; estados vazios, centro.
    expect(css).toContain('.table-wrap tr.orc-subtotal td[colspan]');
    expect(css).toContain('.table-wrap tr.empty-row td[colspan]');
  });
});

describe('dashboard — renderização com dados reais', () => {
  it('alimenta subtitle, gráficos e tabela a partir do DB', () => {
    render();
    expect(document.getElementById('dash-subtitle').textContent)
      .toContain('1 obra(s) ativa(s)');
    expect(document.querySelectorAll('#kpi-grid .ux-kpi')).toHaveLength(6);

    const budget = document.getElementById('chart-budget').textContent;
    expect(budget).toContain('Obra Real Beta');
    expect(budget).toContain('1.600,00'); // 1000 financeiro + 500 medição + 100 diária

    const row = document.querySelector('#dash-obras-tbody tr');
    expect(row).not.toBeNull();
    expect(row.querySelector('[data-label="Obra"]').textContent).toContain('Obra Real Beta');
    expect(row.querySelector('[data-label="% Custo"]').textContent).toContain('%');
  });

  it('mostra custos por categoria calculados pelo relatório da obra', () => {
    render();
    const costs = document.getElementById('chart-costs');
    expect(costs.textContent).toContain('R$');
    expect(costs.querySelectorAll('.db-cost-row').length).toBeGreaterThan(0);
  });

  it('exibe fotos anexadas em tarefas/medições, nunca imagens do mock', () => {
    render();
    const fotos = [...document.querySelectorAll('#db-evidence-grid img')];
    expect(fotos).toHaveLength(2);
    for (const img of fotos) {
      expect(img.dataset.photo).toMatch(/^data:image\//);
      expect(img.getAttribute('onclick')).toBe('openLightbox(this.dataset.photo)');
    }
    expect(document.getElementById('evidence-summary').textContent).toContain('Obra Real Beta');
    expect(document.getElementById('evidence-summary').textContent).toContain('2 fotos');
  });

  it('mostra eventos e alertas de estoque do banco da sessão', () => {
    render();
    const feed = document.getElementById('db-activity-feed').textContent;
    expect(feed).toContain('Concretar laje');
    expect(feed).toContain('Areia média');
    expect(feed).toContain('Presença registrada: Ana em Obra Real Beta');
    expect(feed).toContain('às 8,0h');

    const estoque = document.getElementById('db-stock-alerts').textContent;
    expect(estoque).toContain('Cimento CP-II');
    expect(estoque).toContain('CRÍTICO');
  });

  it('respeita a segregação de perfil nos blocos novos', () => {
    render('encarregado');
    expect(document.getElementById('chart-budget').textContent)
      .toContain('Indicadores financeiros não disponíveis');
    expect(document.getElementById('db-activity-feed').textContent)
      .not.toContain('Areia média');
    expect(document.getElementById('db-stock-alerts').textContent)
      .toContain('Cimento CP-II');
  });

  it('mostra os primeiros passos enquanto a conta está vazia', () => {
    globalThis.DB = {
      config: {}, obras: [], trabalhadores: [], presenca: [], financeiro: [],
      medicao: [], tarefas: [], compras: [], estoque: []
    };
    render();
    const card = document.getElementById('dash-onboarding');
    expect(card.style.display).toBe('block');
    const passos = [...document.querySelectorAll('#dash-onboarding-steps .db-onboarding-step')];
    expect(passos).toHaveLength(3);
    expect(passos[0].textContent).toContain('Criar a primeira obra');
    expect(passos[1].textContent).toContain('Cadastrar a equipe');
    expect(passos[2].textContent).toContain('Ativar o WhatsApp do admin');
    expect(passos[0].querySelector('button').getAttribute('onclick')).toBe("openModal('modal-obra')");
    expect(passos[2].querySelector('button').getAttribute('onclick')).toBe("showPage('admin')");
  });

  it('esconde os primeiros passos quando obra, equipe e WhatsApp estão prontos', () => {
    globalThis.DB = baseDB();
    globalThis.DB.plano = 'free_trial';
    globalThis.DB.config.telefonesPermitidos = ['11999999999'];
    // Número na allowlist não basta: só some com ativação verificada.
    window.WA_ATIVACAO_ADMIN = { completo: true, pendencias: [] };
    render();
    expect(document.getElementById('dash-onboarding').style.display).toBe('none');
    delete window.WA_ATIVACAO_ADMIN;
  });

  it('não mostra os primeiros passos para encarregado', () => {
    globalThis.DB = { config: {}, obras: [], trabalhadores: [], presenca: [], financeiro: [], medicao: [], tarefas: [], compras: [], estoque: [] };
    render('encarregado');
    expect(document.getElementById('dash-onboarding').style.display).toBe('none');
  });
});
