// Barra de filtros de Tarefas otimizada no mobile (13/12/2026).
//
// Antes: busca + 5 seletores + 2 checkboxes viravam 4-5 linhas no celular
// antes de qualquer tarefa aparecer. Proposta aprovada pelo Tony:
// busca, Obra, Tabela/Quadro e Nova Tarefa sempre visíveis; Status,
// Prioridade, Responsável e Ordenar atrás do botão Filtros (contador de
// ativos + etiquetas removíveis); Vencidas/Minhas como chips de um toque;
// no Quadro o filtro Status some (as colunas já são o status); desktop
// continua com tudo visível, sem botão Filtros.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}

import '../public/js/utils.module.js?tarefas-filtros-mobile';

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
  const escapeSrc = `function auditEsc(v) { return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }`;
  return new Function(escapeSrc + '\n' + appSrc.slice(inicio, fim)
    + '\nreturn { renderTarefas, setTaskView, toggleFiltrosTarefas, toggleChipTarefa, removerFiltroTarefa, limparFiltrosTarefas };')();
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

describe('TAREFAS — barra de filtros: estrutura', () => {
  it('busca e Obra ficam fora do painel; os quatro seletores recolhem dentro dele', () => {
    const painel = document.getElementById('tar-filtros-painel');
    expect(painel).not.toBeNull();
    for (const id of ['tar-status-filter', 'tar-prio-filter', 'tar-resp-filter', 'tar-ordem']) {
      expect(painel.querySelector('#' + id), id).not.toBeNull();
    }
    expect(painel.querySelector('#tar-busca')).toBeNull();
    expect(painel.querySelector('#tar-obra-filter')).toBeNull();

    const btn = document.getElementById('tar-filtros-btn');
    expect(btn).not.toBeNull();
    expect(btn.getAttribute('aria-controls')).toBe('tar-filtros-painel');
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById('tar-filtros-count')).not.toBeNull();
    expect(document.getElementById('tar-filtros-ativos')).not.toBeNull();
  });

  it('Vencidas/Minhas viram chips mantendo os ids dos checkboxes', () => {
    for (const id of ['tar-vencidas', 'tar-minhas']) {
      const chip = document.getElementById(id + '-chip');
      expect(chip, id + '-chip').not.toBeNull();
      expect(chip.getAttribute('aria-pressed')).toBe('false');
      expect(chip.getAttribute('onclick')).toBe(`toggleChipTarefa('${id}')`);
      const input = document.getElementById(id);
      expect(input.type).toBe('checkbox');
      expect(input.className).toContain('tar-chip-input');
    }
    expect(html).toContain('onclick="limparFiltrosTarefas()"');
  });

  it('desktop sem recolhimento: painel transparente e botão/etiquetas ocultos', () => {
    expect(css).toContain('.tar-filtros-painel { display: contents; }');
    expect(css).toContain('.tar-filtros-btn { display: none; }');
    expect(css).toContain('.tar-filtros-ativos { display: none; }');
  });

  it('mobile (768px): painel recolhido, botão Filtros e etiquetas visíveis', () => {
    const iTar = css.indexOf('.tarefas-page { padding: 18px 12px 30px; }');
    const media = css.slice(css.lastIndexOf('@media (max-width: 768px)', iTar));
    expect(media).toContain('.tar-filtros-btn {');
    expect(media).toContain('display: inline-flex');
    expect(media).toContain('.tar-filtros-painel { display: none;');
    expect(media).toContain('.tar-filtros-painel.aberto {');
    expect(media).toContain('.tar-filtros-ativos {');
    expect(media).toContain('.tar-filtro-tag {');
  });

  it('no Quadro o seletor de Status some da barra', () => {
    expect(css).toContain('.tar-filters.tar-sem-status #tar-status-filter { display: none; }');
  });
});

describe('TAREFAS — barra de filtros: comportamento', () => {
  it('contador e etiquetas refletem os filtros fora do padrão; fechar o painel não limpa', () => {
    const { renderTarefas, toggleFiltrosTarefas } = carregarModulo();
    renderTarefas();

    const count = document.getElementById('tar-filtros-count');
    expect(count.hidden).toBe(true);
    expect(document.querySelectorAll('.tar-filtro-tag')).toHaveLength(0);

    document.getElementById('tar-prio-filter').value = 'Alta';
    document.getElementById('tar-ordem').value = 'prioridade';
    renderTarefas();

    expect(count.hidden).toBe(false);
    expect(count.textContent).toBe('2');
    const etiquetas = [...document.querySelectorAll('.tar-filtro-tag')].map(t => t.textContent);
    expect(etiquetas.some(t => t.includes('Prioridade: Alta'))).toBe(true);
    expect(etiquetas.some(t => t.includes('Ordenar: prioridade'))).toBe(true);

    toggleFiltrosTarefas();
    expect(document.getElementById('tar-filtros-painel').classList.contains('aberto')).toBe(true);
    expect(document.getElementById('tar-filtros-btn').getAttribute('aria-expanded')).toBe('true');
    toggleFiltrosTarefas();
    expect(document.getElementById('tar-filtros-painel').classList.contains('aberto')).toBe(false);
    expect(document.getElementById('tar-prio-filter').value).toBe('Alta');
    expect(document.getElementById('tar-ordem').value).toBe('prioridade');
  });

  it('remover a etiqueta volta o filtro ao padrão e re-renderiza', () => {
    const { renderTarefas } = carregarModulo();
    renderTarefas();
    document.getElementById('tar-prio-filter').value = 'Alta';
    document.getElementById('tar-resp-filter').value = 'João';
    renderTarefas();
    expect(document.getElementById('tar-filtros-count').textContent).toBe('2');
    expect(document.querySelectorAll('#tar-tbody tr')).toHaveLength(1);

    const tagPrio = [...document.querySelectorAll('.tar-filtro-tag')]
      .find(t => t.textContent.includes('Prioridade'));
    tagPrio.querySelector('.tar-filtro-tag-x').click();

    expect(document.getElementById('tar-prio-filter').value).toBe('');
    expect(document.getElementById('tar-filtros-count').textContent).toBe('1');
    expect([...document.querySelectorAll('.tar-filtro-tag')]
      .some(t => t.textContent.includes('Prioridade'))).toBe(false);
  });

  it('chip Vencidas alterna o checkbox, o estado visual e a lista; Limpar desliga', () => {
    const { renderTarefas, toggleChipTarefa, limparFiltrosTarefas } = carregarModulo();
    renderTarefas();
    expect(document.querySelectorAll('#tar-tbody tr')).toHaveLength(3);

    toggleChipTarefa('tar-vencidas');
    expect(document.getElementById('tar-vencidas').checked).toBe(true);
    const chip = document.getElementById('tar-vencidas-chip');
    expect(chip.classList.contains('ativo')).toBe(true);
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    const linhas = [...document.querySelectorAll('#tar-tbody tr')];
    expect(linhas).toHaveLength(1);
    expect(linhas[0].textContent).toContain('Concretar laje');

    limparFiltrosTarefas();
    expect(document.getElementById('tar-vencidas').checked).toBe(false);
    expect(chip.classList.contains('ativo')).toBe(false);
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    expect(document.querySelectorAll('#tar-tbody tr')).toHaveLength(3);
  });

  it('Status filtra na Tabela, some no Quadro sem contar nem filtrar, e volta com o valor', () => {
    const { renderTarefas, setTaskView } = carregarModulo();
    renderTarefas();
    document.getElementById('tar-status-filter').value = 'Concluída';
    renderTarefas();
    expect(document.querySelectorAll('#tar-tbody tr')).toHaveLength(1);
    expect(document.getElementById('tar-filtros-count').textContent).toBe('1');

    setTaskView('kanban');
    expect(document.querySelector('.tar-filters').classList.contains('tar-sem-status')).toBe(true);
    expect(document.querySelectorAll('#tar-board .kanban-card')).toHaveLength(3);
    expect(document.getElementById('tar-filtros-count').hidden).toBe(true);
    expect([...document.querySelectorAll('.tar-filtro-tag')]
      .some(t => t.textContent.includes('Status'))).toBe(false);
    // Valor preservado no select enquanto o filtro está oculto.
    expect(document.getElementById('tar-status-filter').value).toBe('Concluída');

    setTaskView('table');
    expect(document.querySelector('.tar-filters').classList.contains('tar-sem-status')).toBe(false);
    expect(document.getElementById('tar-status-filter').value).toBe('Concluída');
    expect(document.querySelectorAll('#tar-tbody tr')).toHaveLength(1);
    expect(document.getElementById('tar-filtros-count').textContent).toBe('1');
  });
});
