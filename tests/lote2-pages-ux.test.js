// Lote 2 do redesign: TRABALHADORES, ALMOÇOS, FOTOS e MOVIMENTAÇÕES.
// O HTML do UX Pilot é referência de layout; todos os valores vêm do DB.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}

import '../public/js/utils.module.js?lote2-pages-ux';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const css = read('public/css/app.css');
const appSrc = read('public/js/app_core.js');

const paginas = {
  trabalhadores: read('public/pages/trabalhadores.html'),
  almocos: read('public/pages/almocos.html'),
  fotos: read('public/pages/fotos.html'),
  movEstoque: read('public/pages/movEstoque.html')
};

const slice = (inicio, fim) => appSrc.slice(appSrc.indexOf(inicio), appSrc.indexOf(fim));
const escapeSrc = `function auditEsc(v) { return String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }`;

function helpers() {
  globalThis.popularFiltroObra = (id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.innerHTML = '<option value=""></option>' +
      (DB.obras || []).map(o => `<option value="${o.cod}">${o.nome}</option>`).join('');
  };
  globalThis.obraFiltroTela = () => '';
  globalThis.safeSetInner = (id, html) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = html;
  };
  globalThis.fmt = (v) => `R$ ${Number(v) || 0}`;
  globalThis.fmtDate = (v) => String(v || '—');
  globalThis.obName = (cod) => (DB.obras || []).find(o => o.cod === cod)?.nome || cod || '—';
  globalThis.statusBadge = (v) => `<span class="badge">${v || '—'}</span>`;
  globalThis.uiEmptyState = () => '<tr><td>Vazio</td></tr>';
}

beforeEach(() => {
  document.body.innerHTML = '';
  globalThis.DB = {
    obras: [{ cod: 'OB1', nome: 'Obra Beta' }],
    trabalhadores: [
      { cod: 'W1', nome: 'Ana', funcao: 'Pedreira', diaria: 100, status: 'Ativo' },
      { cod: 'W2', nome: 'Beto', funcao: 'Mestre', diaria: 180, status: 'Ativo' }
    ],
    presenca: [{ data: '2026-11-12', trab: 'W1', presenca: 'Presente', total: 100 }],
    financeiro: [],
    financeiroAll: [],
    movEstoque: [{
      data: '2026-11-12', codMat: 'MAT1', mat: 'Cimento', obra: 'OB1', tipo: 'Entrada',
      qtd: 10, frente: 'Base', retirado: 'Ana', autor: 'Beto', nf: 'NF-1',
      vunit: 10, vtotal: 100, obs: 'Recebido'
    }],
    tarefas: [{
      cod: 'TF1', obra: 'OB1', desc: 'Concretar laje', status: 'Concluída',
      etapa: 'Fundação', frente: 'Bloco A', conclusao: '2026-11-12', fotos: ['data:image/png;base64,FOTO']
    }],
    medicao: [],
    almocos: []
  };
  helpers();
});

describe('LOTE 2 — shells escopados e contratos preservados', () => {
  it('usa .ux-light-page com classe própria, sem Tailwind CDN nem <style> embutido', () => {
    const classes = {
      trabalhadores: 'ux-light-page trabalhadores-page',
      almocos: 'ux-light-page almocos-page',
      fotos: 'ux-light-page fotos-page',
      movEstoque: 'ux-light-page movestoque-page'
    };
    for (const [nome, html] of Object.entries(paginas)) {
      expect(html, nome).toContain(`class="${classes[nome]}"`);
      expect(html, nome).not.toContain('cdn.tailwindcss.com');
      expect(html, nome).not.toContain('<style');
    }
    for (const trecho of [
      '.trabalhadores-page, .almocos-page, .fotos-page, .movestoque-page {',
      '.trabalhadores-page .trb-table-wrap',
      '.almocos-page .almoco-board',
      '.fotos-page .ft-grid',
      '.movestoque-page .mv-table-wrap .cod'
    ]) {
      expect(css, trecho).toContain(trecho);
    }
  });

  it('preserva filtros, botões e índices de edição/exclusão', () => {
    const esperados = {
      trabalhadores: [
        'id="trab-obra-filtro"', 'id="trab-tbody"',
        "filterTable('trab-tbody', this.value, [1,2,3])",
        "openModal('modal-trabalhador')"
      ],
      almocos: [
        'id="almocos-kpi"', 'id="almoco-obra-filtro"', 'id="almoco-quadro-semanal"',
        'changeAlmocoWeek(-1)', 'changeAlmocoWeek(1)', 'fecharSemanaAlmocos()',
        'id="almoco-busca"', 'id="almoco-group-select"', 'id="almoco-sort-select"',
        'id="almocos-tbody"', 'id="almocos-resumo"', 'id="almocos-empreiteiro"',
        'id="almocos-pgto-pendentes"', 'filterAlmoco(this.value)'
      ],
      fotos: [
        'id="fotos-obra-filter"', 'id="fotos-origem-filter"', 'id="fotos-grid"',
        'renderFotos()'
      ],
      movEstoque: [
        'abrirModalMovimentacao()', "openModal('modal-movest')",
        'id="movest-tbody"', "filterTable('movest-tbody', this.value, [1,2,3])"
      ]
    };
    for (const [nome, trechos] of Object.entries(esperados)) {
      for (const trecho of trechos) {
        expect(paginas[nome], `[${nome}] ${trecho}`).toContain(trecho);
      }
    }
  });

  it('mantém a ordem das colunas usada pelo filterTable', () => {
    const colunasTrab = paginas.trabalhadores.indexOf('<th>Cód.</th>');
    expect(colunasTrab).toBeLessThan(paginas.trabalhadores.indexOf('<th>Nome / Função</th>'));
    expect(paginas.trabalhadores.indexOf('<th>Faltas (Mês)</th>'))
      .toBeLessThan(paginas.trabalhadores.indexOf('<th>Saldo Acum.</th>'));

    const colunasMov = paginas.movEstoque.indexOf('<th>Data</th>');
    expect(colunasMov).toBeLessThan(paginas.movEstoque.indexOf('<th>Cód. Mat.</th>'));
    expect(paginas.movEstoque.indexOf('<th>Material</th>'))
      .toBeLessThan(paginas.movEstoque.indexOf('<th>Obra</th>'));
  });

  it('não traz dados fictícios do export para o app', () => {
    const todos = Object.values(paginas).join('\n');
    for (const trecho of [
      'Residencial Vista Serra', 'Galpão Logístico', 'Construtora Horizonte',
      'Ricardo Almeida', '214 fotos', 'R$ 4,82M'
    ]) {
      expect(todos, trecho).not.toContain(trecho);
    }
  });
});

describe('LOTE 2 — renderização com dados reais', () => {
  it('trabalhadores: preenche a tabela preservando o índice original', () => {
    document.body.innerHTML = paginas.trabalhadores;
    const codigo = slice('// ==================== TRABALHADORES ====================',
      '// ==================== ALMOÇOS ====================');
    const { renderTrabalhadores } = new Function('getTodayBR', codigo + '\nreturn { renderTrabalhadores };')(() => '2026-11');
    renderTrabalhadores();

    const linhas = [...document.querySelectorAll('#trab-tbody tr')];
    expect(linhas).toHaveLength(2);
    expect(linhas[0].textContent).toContain('Ana');
    expect(linhas[1].innerHTML).toContain('editTrabalhador(1)');
    expect(linhas[1].innerHTML).toContain("deleteItem('trabalhadores',1)");
    expect(linhas[0].textContent).toContain('100%');
  });

  it('movimentações: preenche a tabela com índices de edição/exclusão corretos', () => {
    document.body.innerHTML = paginas.movEstoque;
    const codigo = slice('// ==================== MOV. ESTOQUE ====================',
      '// ==================== COMPRAS ====================');
    const { renderMovEstoque } = new Function(codigo + '\nreturn { renderMovEstoque };')();
    renderMovEstoque();

    const linha = document.querySelector('#movest-tbody tr');
    expect(linha.textContent).toContain('Cimento');
    expect(linha.textContent).toContain('Obra Beta');
    expect(linha.innerHTML).toContain('editMovEstoque(0)');
    expect(linha.innerHTML).toContain("deleteItem('movEstoque',0)");
  });

  it('fotos: monta a galeria a partir de tarefas e medições do banco', () => {
    document.body.innerHTML = paginas.fotos;
    globalThis.taskPhotoList = (t) => t.fotos || [];
    globalThis.taskPhotoCaption = (t) => t.desc;
    globalThis.medicaoPhotoList = () => [];
    globalThis.medicaoPhotoCaption = () => '';
    const codigo = slice('// ==================== FOTOS (RELATÓRIO FOTOGRÁFICO) ====================',
      '// ==================== SUPER ADMIN (MASTER) ====================');
    const { renderFotos } = new Function(escapeSrc + '\n' + codigo + '\nreturn { renderFotos };')();
    renderFotos();

    const cards = [...document.querySelectorAll('#fotos-grid .photo-card')];
    expect(cards).toHaveLength(1);
    expect(cards[0].textContent).toContain('Concretar laje');
    expect(cards[0].textContent).toContain('Obra Beta');
    expect(cards[0].textContent).toContain('Tarefa');
  });
});
