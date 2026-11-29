// Redesign de TAREFAS deduzido da aba Tarefas do Obra Detalhe e do fluxo
// kanban de Compras. O HTML é apenas shell: tarefas, KPIs e cartões vêm do DB.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}

import '../public/js/utils.module.js?tarefas-ux';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const html = read('public/pages/tarefas.html');
const css = read('public/css/app.css');
const appSrc = read('public/js/app_core.js');
const HOJE = '2026-11-12';

const inicio = appSrc.indexOf('// ==================== TAREFAS ====================');
const fim = appSrc.indexOf('// ==================== MODAL ENTRADA ====================');

function baseDB() {
  return {
    obras: [
      { cod: 'OB1', nome: 'Obra Beta' },
      { cod: 'OB2', nome: 'Muro lateral' }
    ],
    tarefas: [
      {
        cod: 'TF001', obra: 'OB1', desc: 'Concretar laje', resp: 'João', prior: 'Alta',
        status: 'A fazer', prazo: '2026-11-10', perc: 20, etapa: 'Fundação', frente: 'Bloco A'
      },
      {
        cod: 'TF002', obra: 'OB1', desc: 'Pintar muro', resp: 'Ana', prior: 'Média',
        status: 'Em andamento', prazo: HOJE, perc: 50, etapa: 'Acabamento', frente: 'Fachada'
      },
      {
        cod: 'TF003', obra: 'OB2', desc: 'Entregar areia', resp: 'Beto', prior: 'Baixa',
        status: 'Concluída', prazo: '2026-11-01', perc: 100, etapa: 'Base', frente: 'Pátio'
      }
    ]
  };
}

function carregarModulo() {
  // No app, auditEsc é uma função global declarada em outra seção do mesmo
  // script. Como o teste isola apenas o trecho de TAREFAS, injeta-se aqui o
  // mesmo escape para manter o contrato de segurança do renderizador.
  const escapeSrc = `function auditEsc(v) { return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }`;
  return new Function(escapeSrc + '\n' + appSrc.slice(inicio, fim) + '\nreturn { renderTarefas, setTaskView };')();
}

function prepararDB() {
  globalThis.DB = baseDB();
  globalThis.getTodayBR = () => HOJE;
  globalThis.persistDB = vi.fn();
  globalThis.toast = vi.fn();
  globalThis.showPage = vi.fn();
  globalThis.openModal = vi.fn();
  globalThis.fotosDeRegistro = () => [];
  globalThis.taskPhotoList = () => [];
  globalThis.taskPhotoCaption = () => 'Legenda real da tarefa';
  globalThis.auditEsc = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  globalThis.popularFiltroObra = (id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const anterior = el.value;
    el.innerHTML = '<option value="">Todas obras</option>' +
      (DB.obras || []).map(o => `<option value="${o.cod}">${o.cod}</option>`).join('');
    if (anterior) el.value = anterior;
  };
  document.body.innerHTML = html;
  window._taskViewMode = 'table';
}

beforeEach(prepararDB);

describe('TAREFAS — shell do UX Pilot com escopo próprio', () => {
  it('usa a classe escopada, sem Tailwind CDN nem <style> embutido', () => {
    expect(html).toContain('class="ux-light-page tarefas-page"');
    expect(html).not.toContain('cdn.tailwindcss.com');
    expect(html).not.toContain('<style');
    expect(css).toContain('.tarefas-page {');
    expect(css).toContain('.tar-filters {');
    expect(css).toContain('.tar-board {');
  });

  it('mantém todos os IDs e handlers contratuais', () => {
    for (const trecho of [
      'id="tar-kpi"', 'id="btn-view-table"', 'id="id-view-kanban"',
      'id="tar-busca"', 'id="tar-obra-filter"', 'id="tar-status-filter"',
      'id="tar-prio-filter"', 'id="tar-resp-filter"', 'id="tar-ordem"',
      'id="tar-vencidas"', 'id="tar-minhas"', 'id="tar-table-container"',
      'id="tar-tbody"', 'id="tar-kanban-container"', 'id="tar-board"',
      'onclick="setTaskView(\'table\')"', 'onclick="setTaskView(\'kanban\')"',
      'oninput="onTaskSearch()"', 'onchange="renderTarefas()"',
      'onclick="limparFiltrosTarefas()"'
    ]) {
      expect(html, trecho).toContain(trecho);
    }
  });

  it('não traz dados fictícios do export para o app', () => {
    for (const trecho of [
      'Residencial Vista Serra', 'Galpão Logístico', 'Ricardo Almeida',
      'Construtora Horizonte', '14 pav.'
    ]) {
      expect(html, trecho).not.toContain(trecho);
    }
  });
});

describe('TAREFAS — renderização com dados reais', () => {
  it('preenche KPIs e tabela a partir do DB com os índices de edição corretos', () => {
    const { renderTarefas } = carregarModulo();
    renderTarefas();

    const kpis = document.getElementById('tar-kpi').textContent;
    expect(kpis).toContain('Total Filtrado');
    expect(kpis).toContain('Concluídas');
    expect(document.querySelectorAll('#tar-kpi .kpi-card')).toHaveLength(5);

    const linhas = [...document.querySelectorAll('#tar-tbody tr')];
    expect(linhas).toHaveLength(3);
    const porDescricao = (texto) => linhas.find(l =>
      l.querySelector('[data-label="Descrição"]').textContent.includes(texto));

    const atrasada = porDescricao('Concretar laje');
    const hojeLinha = porDescricao('Pintar muro');
    const concluida = porDescricao('Entregar areia');
    expect(atrasada.querySelector('[data-label="Obra"]').textContent).toContain('Obra Beta');
    expect(atrasada.innerHTML).toContain('concluirTarefaRapida(0)');
    expect(hojeLinha.innerHTML).toContain('concluirTarefaRapida(1)');
    expect(concluida.innerHTML).toContain('toggleTarefaConcluida(2)');
    expect(atrasada.className).toContain('tarefa-atrasada');
    expect(hojeLinha.className).toContain('tarefa-hoje');
  });

  it('alterna para o kanban e desenha as colunas com as tarefas do banco', () => {
    const { setTaskView } = carregarModulo();
    setTaskView('kanban');

    expect(document.getElementById('tar-kanban-container').style.display).toBe('block');
    expect(document.querySelectorAll('#tar-board .kanban-col')).toHaveLength(3);
    const cartoes = [...document.querySelectorAll('#tar-board .kanban-card')];
    expect(cartoes).toHaveLength(3);
    expect(cartoes.map(c => c.querySelector('.kanban-card-title').textContent))
      .toEqual(['Concretar laje', 'Pintar muro', 'Entregar areia']);
    expect(document.querySelector('#tar-board .kanban-card').outerHTML)
      .toContain('ondragstart="onTaskDragStart(event, 0)"');
  });

  it('escapa a legenda das evidências vindas do banco', () => {
    globalThis.taskPhotoList = () => ['data:image/png;base64,OK'];
    globalThis.taskPhotoCaption = () => '<img src=x onerror=alert(1)>';
    const { renderTarefas } = carregarModulo();
    renderTarefas();

    // O escape garante que a legenda vire texto de atributo, não markup.
    // innerHTML não reescapa '<' dentro de atributos, então valida-se o DOM.
    const tbody = document.getElementById('tar-tbody');
    expect(tbody.querySelectorAll('img')).toHaveLength(0);
    expect(tbody.querySelectorAll('[onerror]')).toHaveLength(0);
    const titulos = [...tbody.querySelectorAll('[title]')].map(el => el.getAttribute('title'));
    expect(titulos.some(t => t.includes('<img src=x onerror=alert(1)>'))).toBe(true);
  });
});
