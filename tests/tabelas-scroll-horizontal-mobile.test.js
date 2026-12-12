// Scroll horizontal das tabelas no celular — padronização.
//
// O Tony gravou a "Lista de tarefas" no Android (~360px): a tabela rolava
// na horizontal, mas o conteúdo aparecia cortado — títulos truncados, selo
// cortado ao meio, botões cortados — e o texto literal "undefined" abaixo
// das datas.
//
// Causa 1 (o scroll quebrado): a tabela de tarefas tem min-width de 980px
// (`.tarefas-page .tar-table-wrap table`), sem o reset mobile que Dashboard
// (900px) e Hoje (520px) já têm. As regras globais "RESPONSIVE CARDS"
// (max-width: 768px) transformam cada linha em card de 100% — 100% de uma
// tabela de 980px. O card fica com 980px de largura dentro do wrapper com
// overflow-x:auto: rótulo e valor nunca aparecem juntos na tela, e tudo
// parece cortado. Movimentação de estoque (1380px) e Super admin (820px)
// caíam na mesma armadilha.
//
// Correção: Tarefas, Movimentação de estoque e Super admin seguem o padrão
// de Trabalhadores (já existente e comentado no CSS): no celular a tabela
// continua sendo tabela (`display: table`) e o wrapper rola na horizontal.
// As páginas de cards (Dashboard, Hoje, Financeiro, Almoços, Compras,
// Estoque, Obras, Orçamento, Admin, Presença) continuam como cards de 100%,
// e a última coluna do card agora permite quebra de linha para os botões
// de ação não serem cortados pelo `overflow: hidden` do card.
//
// Causa 2 ("undefined"): as tarefas do seed da demo (e tarefas legadas)
// não têm `cod` — o modal preenche `tf-cod` sozinho para tarefas novas
// (`nextCod(DB.tarefas, 'TF')`), mas o render interpolava `${t.cod}` cru.
// O mesmo valia para `${t.desc}` (tabela e kanban) e para a coluna Cód.
// de Trabalhadores e Estoque. Campo ausente agora renderiza "—".
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const css = read('public/css/app.css');
const appCore = read('public/js/app_core.js');

// Trecho do CSS a partir do comentário do novo bloco (fica logo após o
// bloco de Trabalhadores, no fim do arquivo).
const blocoScroll = (() => {
  const i = css.indexOf('Tarefas, Movimentação de estoque e Super admin no celular');
  expect(i, 'bloco de scroll mobile de tarefas/movestoque/master existe no CSS').toBeGreaterThan(-1);
  return css.slice(i);
})();

function slice(src, start, end) {
  const i = src.indexOf(start);
  const j = end ? src.indexOf(end, i) : src.length;
  if (i < 0 || j <= i) throw new Error(`trecho não encontrado: ${start}`);
  return src.slice(i, j);
}

describe('tabelas no celular — padrão de scroll horizontal', () => {
  it('tarefas, movestoque e super admin continuam sendo tabela no mobile (display: table)', () => {
    expect(blocoScroll).toMatch(/@media\s*\(max-width:\s*768px\)/);
    expect(blocoScroll).toMatch(/\.tarefas-page\s+\.tar-table-wrap\s+table[\s\S]{0,300}?display:\s*table/);
    expect(blocoScroll).toMatch(/\.movestoque-page\s+\.mv-table-wrap\s+table[\s\S]{0,300}?display:\s*table/);
    expect(blocoScroll).toMatch(/\.master-page\s+\.table-wrap\s+table[\s\S]{0,300}?display:\s*table/);
  });

  it('o thead volta a aparecer e o rótulo ::before some nas tabelas de scroll', () => {
    expect(blocoScroll).toMatch(/\.tarefas-page\s+\.tar-table-wrap\s+thead[\s\S]{0,300}?display:\s*table-header-group/);
    expect(blocoScroll).toMatch(/\.tarefas-page\s+\.tar-table-wrap\s+td::before[\s\S]{0,300}?content:\s*none/);
    expect(blocoScroll).toMatch(/\.movestoque-page\s+\.mv-table-wrap\s+td::before[\s\S]{0,300}?content:\s*none/);
    expect(blocoScroll).toMatch(/\.master-page\s+\.table-wrap\s+td::before[\s\S]{0,300}?content:\s*none/);
  });

  it('células vazias não somem e a última linha não perde a borda nas tabelas de scroll', () => {
    expect(blocoScroll).toMatch(/\.tarefas-page\s+\.tar-table-wrap\s+td:empty[\s\S]{0,300}?display:\s*table-cell/);
    expect(blocoScroll).toMatch(/tbody\s+tr:last-child\s+td\s*\{\s*border-bottom:\s*0/);
  });

  it('dashboard e hoje continuam com cards de 100% (reset do min-width no mobile)', () => {
    expect(css).toMatch(/\.dashboard-page\s+\.table-wrap\s+table\s*\{\s*min-width:\s*0/);
    expect(css).toMatch(/\.hoje-page\s+\.table-wrap\s+table\s*\{\s*min-width:\s*0/);
  });

  it('financeiro continua com suas regras próprias de card no mobile', () => {
    expect(css).toMatch(/\.financeiro-page\s+\.fin-table-wrap\s+table\s*\{[^}]*min-width:\s*0/);
  });

  it('trabalhadores mantém o padrão de scroll que serviu de modelo', () => {
    expect(css).toMatch(/\.trabalhadores-page\s+\.trb-table-wrap\s+table\s*\{\s*display:\s*table/);
    expect(css).toMatch(/\.trabalhadores-page\s+\.trb-table-wrap\s+thead\s*\{\s*display:\s*table-header-group/);
  });

  it('aprovações e medição rolam na horizontal (.table-responsive, sem virar cards)', () => {
    expect(css).toMatch(/\.table-responsive\s*\{[^}]*overflow-x:\s*auto/);
    expect(css).toMatch(/\.table-responsive\s+table\s*\{\s*min-width:\s*720px/);
    // As regras de cards miram só .table-wrap; .table-responsive não entra nelas.
    expect(css).not.toMatch(/\.table-responsive[^{]*\{[^}]*display:\s*block/);
  });

  it('toda tabela vive num wrapper com scroll horizontal', () => {
    expect(css).toMatch(/\.table-wrap\s*\{[^}]*overflow-x:\s*auto/);
    expect(css).toMatch(/\.audit-table-wrap\s*\{[^}]*overflow-x:\s*auto/);
  });

  it('nenhuma tabela com min-width fica sem tratamento mobile', () => {
    // Todas as larguras mínimas de tabela do CSS precisam de um tratamento
    // no mobile: reset para 0 (cards de 100%), display: table (scroll) ou
    // regra própria de card. Se uma nova tabela com min-width surgir, este
    // teste quebra até ela ganhar o tratamento.
    const declaradas = [...css.matchAll(/[^{}]+?\s+table\s*\{\s*min-width:\s*\d+px/g)];
    expect(declaradas).toHaveLength(8);
    expect(css).toMatch(/\.dashboard-page\s+\.table-wrap\s+table\s*\{\s*min-width:\s*0/);
    expect(css).toMatch(/\.hoje-page\s+\.table-wrap\s+table\s*\{\s*min-width:\s*0/);
    expect(css).toMatch(/\.financeiro-page\s+\.fin-table-wrap\s+table\s*\{[^}]*min-width:\s*0/);
    expect(css).toMatch(/\.trabalhadores-page\s+\.trb-table-wrap\s+table\s*\{\s*display:\s*table/);
    expect(blocoScroll).toMatch(/\.tarefas-page\s+\.tar-table-wrap\s+table[\s\S]{0,300}?display:\s*table/);
    expect(blocoScroll).toMatch(/\.movestoque-page\s+\.mv-table-wrap\s+table[\s\S]{0,300}?display:\s*table/);
    expect(blocoScroll).toMatch(/\.master-page\s+\.table-wrap\s+table[\s\S]{0,300}?display:\s*table/);
    expect(css).toMatch(/\.table-responsive\s+table\s*\{\s*min-width:\s*720px/);
  });

  it('a última coluna do card permite quebra de linha (botões não são cortados)', () => {
    expect(css).toMatch(/\.table-wrap\s+td:last-child:not\(\[data-label\]\):not\(\[colspan\]\)\s*\{[^}]*flex-wrap:\s*wrap/);
  });
});

function montarRenderTarefas() {
  const inner = {};
  const stubs = {
    safeSetInner: (id, html) => { inner[id] = html; },
    tarefaTaAtrasada: () => false,
    getTodayBR: () => '09/12/2026',
    taskPhotoList: () => [],
    fotosDeRegistro: () => [],
    escHtml: (s) => s,
    auditEsc: (s) => s,
    taskPhotoCaption: () => '',
    statusBadge: (s) => `<span class="badge">${s || '—'}</span>`,
    tarefaStatusEfetivo: (t) => t.status || 'A fazer',
    fmtDate: (d) => d || '—',
    obName: (c) => c || '—',
    uiEmptyState: () => 'vazio',
  };
  const tableSrc = slice(appCore, 'function renderTaskTable(tasks) {', 'function renderKanban(tasks) {');
  const kanbanSrc = slice(appCore, 'function renderKanban(tasks) {', 'function abrirModalEntrada() {');
  const factory = new Function(
    ...Object.keys(stubs),
    `${tableSrc}\n${kanbanSrc}\nreturn { renderTaskTable, renderKanban };`
  );
  const { renderTaskTable, renderKanban } = factory(...Object.values(stubs));
  return { renderTaskTable, renderKanban, inner };
}

const tarefaBase = {
  _idx: 0, obra: 'OB2', etapa: 'Estrutura', frente: 'Bloco A',
  desc: 'Levantar alvenaria do galpão', resp: 'João', prior: 'Alta',
  status: 'Em andamento', prazo: '04/12/2026', perc: 0,
};

describe('tarefas — campo ausente não renderiza "undefined"', () => {
  it('tarefa sem cod mostra "—" na coluna Cód. (caso do seed da demo)', () => {
    const { renderTaskTable, inner } = montarRenderTarefas();
    renderTaskTable([{ ...tarefaBase, cod: undefined }]);
    const html = inner['tar-tbody'];
    expect(html).toContain('<span class="cod">—</span>');
    expect(html).not.toContain('undefined');
  });

  it('tarefa com cod continua mostrando o código', () => {
    const { renderTaskTable, inner } = montarRenderTarefas();
    renderTaskTable([{ ...tarefaBase, cod: 'TF001' }]);
    expect(inner['tar-tbody']).toContain('<span class="cod">TF001</span>');
  });

  it('tarefa sem descrição mostra "—" na tabela e no kanban', () => {
    const { renderTaskTable, renderKanban, inner } = montarRenderTarefas();
    renderTaskTable([{ ...tarefaBase, cod: 'TF002', desc: undefined }]);
    expect(inner['tar-tbody']).toContain('<b>—</b>');
    expect(inner['tar-tbody']).not.toContain('undefined');
    renderKanban([{ ...tarefaBase, cod: 'TF002', desc: undefined }]);
    expect(inner['tar-board']).toContain('<div class="kanban-card-title">—</div>');
    expect(inner['tar-board']).not.toContain('undefined');
  });

  it('a coluna Cód. de trabalhadores e estoque também usa fallback', () => {
    // `${t.cod || '—'}` aparece 2x (tarefas e trabalhadores) e
    // `${e.cod || '—'}` 1x (estoque); `${t.desc || '—'}` 2x (tabela e kanban).
    const contar = (s) => appCore.split(s).length - 1;
    expect(contar("${t.cod || '—'}")).toBe(2);
    expect(contar("${e.cod || '—'}")).toBe(1);
    expect(contar("${t.desc || '—'}")).toBe(2);
  });
});
