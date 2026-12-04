// Redesign do HOJE deduzido do padrão do UX Pilot já aplicado no Dashboard.
// O HTML é apenas shell: todos os valores vêm do DB e os handlers antigos
// (renderHoje/changeHojeDate/setHojeToday) continuam sendo os mesmos.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}

import '../public/js/utils.module.js?hoje-ux';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const html = read('public/pages/hoje.html');
const css = read('public/css/app.css');
const appSrc = read('public/js/app_core.js');
const HOJE = '2026-11-12';

const start = appSrc.indexOf('// ==================== HOJE ====================');
const end = appSrc.indexOf('// ==================== HOJE DATE HELPERS ====================');
const endHelpers = appSrc.indexOf('// ==================== OBRAS ====================');

function baseDB() {
  return {
    obras: [
      { cod: 'OB1', nome: 'Obra Beta', status: 'Em andamento' },
      { cod: 'OB2', nome: 'Muro <script>', status: 'Concluída' }
    ],
    trabalhadores: [{ cod: 'w1', nome: 'Ana', funcao: 'Pedreira' }],
    presenca: [
      { data: HOJE, obra: 'OB1', trab: 'w1', nome: 'Ana', presenca: 'Presente', hnorm: 8, hextra: 1, diaria: 100 },
      { data: HOJE, obra: 'OB1', trab: 'w2', nome: '<img src=x onerror=alert(1)>', presenca: 'Falta', diaria: 100 }
    ],
    tarefas: [
      { obra: 'OB1', desc: 'Concretar laje', prazo: '2026-11-10', status: 'A fazer' },
      { obra: 'OB1', desc: 'Pintar muro', prazo: '2026-11-11', status: 'Em andamento' },
      { obra: 'OB1', desc: 'Pedir areia', prazo: HOJE, status: 'A fazer' },
      { obra: 'OB1', desc: 'Feita', prazo: '2026-11-01', status: 'Concluída' }
    ],
    compras: [{ obra: 'OB1', mat: 'Cimento 50kg', status: 'Aguardando' }],
    medicao: [
      { semana: '2026-11-09', obra: 'OB1', servico: 'Alvenaria <b>x</b>', vtotal: 500, pgtoStatus: 'Pendente' }
    ],
    financeiro: [
      { data: HOJE, obra: 'OB1', desc: 'Areia', real: 300, prev: 300, status: 'Pendente' },
      { data: HOJE, obra: 'OB1', tipo: 'Desconto', desc: 'Desconto <script>', real: 50, prev: 50, status: 'Pendente', forn: 'Ana' }
    ],
    almocos: []
  };
}

function loadHoje(comHelpers = false) {
  const fim = comHelpers ? endHelpers : end;
  const sufixo = comHelpers
    ? '\nreturn { renderHoje, changeHojeDate, setHojeToday };'
    : '\nreturn renderHoje;';
  return new Function(appSrc.slice(start, fim) + sufixo)();
}

function render() {
  globalThis.DB = baseDB();
  globalThis.getTodayBR = () => HOJE;
  document.body.innerHTML = html;
  loadHoje()(HOJE);
}

beforeEach(() => {
  globalThis.DB = baseDB();
  globalThis.getTodayBR = () => HOJE;
});

describe('HOJE — shell do UX Pilot com escopo próprio', () => {
  it('usa a classe escopada, sem Tailwind CDN nem <style> embutido', () => {
    expect(html).toContain('class="ux-light-page hoje-page"');
    expect(html).not.toContain('cdn.tailwindcss.com');
    expect(html).not.toContain('<style');
    expect(css).toContain('.hoje-page {');
    expect(css).toContain('.hj-grid {');
    expect(css).toContain('.hj-presenca-resumo {');
  });

  it('diferencia o resumo de presença da tabela detalhada', () => {
    expect(html).toContain('<h2>Resumo de presença</h2>');
    expect((html.match(/<h2>Presença por obra<\/h2>/g) || [])).toHaveLength(1);
  });

  it('reserva espaço para o WhatsApp e centraliza estados vazios no celular', () => {
    expect(css).toContain('.app-shell-ux .ux-light-page.hoje-page { padding-bottom: 96px; }');
    expect(css).toContain('.table-wrap td[colspan] {');
    expect(css).toContain('.table-wrap td[colspan]::before { content: none; display: none; }');
    // O botão flutuante é global: todas as páginas ganham a folga inferior.
    expect(css).toContain('.app-shell-ux .main { padding: 16px 12px 96px; }');
  });

  it('remove a largura mínima de desktop das tabelas que viram cards', () => {
    const bloco = css.slice(css.indexOf('Tabelas que viram cards no celular'));
    for (const seletor of [
      '.hoje-page .table-wrap table',
      '.tarefas-page .tar-table-wrap table',
      '.movestoque-page .mv-table-wrap table',
      '.master-page .table-wrap table'
    ]) {
      expect(bloco).toContain(seletor);
    }
    expect(bloco).toContain('min-width: 0;');
  });

  it('mantém todos os IDs contratuais e os handlers de data', () => {
    for (const trecho of [
      'id="hoje-data"', 'id="hoje-date-picker"', 'id="kpi-grid"', 'id="alerts-grid"',
      'id="hoje-obras-tbody"', 'id="hoje-funcionarios-tbody"', 'id="hoje-medicoes-tbody"',
      'id="hoje-aditivos-tbody"', 'id="hoje-pendentes-tbody"',
      'id="hj-count-presenca"', 'id="hj-count-obras"', 'id="hj-count-funcionarios"',
      'id="hj-count-medicoes"', 'id="hj-count-aditivos"', 'id="hj-count-pendentes"',
      'id="hj-presenca-resumo"',
      'onchange="renderHoje(this.value)"', 'onclick="changeHojeDate(-1)"',
      'onclick="setHojeToday()"', 'onclick="changeHojeDate(1)"',
      'onclick="renderHoje(document.getElementById(\'hoje-date-picker\').value)"'
    ]) {
      expect(html, trecho).toContain(trecho);
    }
  });

  it('não introduz exportação nem impressão own no HOJE', () => {
    expect(html).not.toContain('exportHoje()');
    expect(html).not.toContain('window.print()');
    expect(html).not.toContain('data-feature="exportacao"');
    expect(html).not.toContain('Relatório do Dia - Obra Real');
  });

  it('mantém o contrato das tarefas atrasadas agrupadas', () => {
    const trecho = appSrc.slice(start, end);
    expect(trecho).toContain("tipo: 'TAREFA ATRASADA'");
    expect(trecho).toContain('tarefasAtrasadas.length');
    expect(trecho).toContain('Tarefas Atrasadas');
  });
});

describe('HOJE — renderização com dados reais', () => {
  it('preenche KPIs, alertas, resumo e contadores a partir do DB', () => {
    render();
    expect(document.getElementById('hoje-data').textContent).toBe('12/11/2026');
    expect(document.querySelectorAll('#kpi-grid .kpi-card')).toHaveLength(6);
    expect(document.getElementById('alerts-grid').textContent).toContain('2 tarefa(s) atrasada(s)');
    expect(document.getElementById('alerts-grid').textContent).toContain('TAREFA HOJE');
    expect(document.getElementById('alerts-grid').textContent).toContain('COMPRA PENDENTE');

    const resumo = document.getElementById('hj-presenca-resumo');
    expect(resumo.textContent).toContain('Obra Beta');
    expect(resumo.textContent).toContain('1/2 presentes');
    expect(document.getElementById('hj-count-presenca').textContent).toBe('2 registro(s)');
    expect(document.getElementById('hj-count-obras').textContent).toBe('2 obra(s)');
    expect(document.getElementById('hj-count-funcionarios').textContent).toBe('2 registro(s)');
    expect(document.getElementById('hj-count-medicoes').textContent).toBe('1 pendente(s)');
    expect(document.getElementById('hj-count-aditivos').textContent).toBe('1 lançamento(s)');
    expect(document.getElementById('hj-count-pendentes').textContent.length).toBeGreaterThan(0);
  });

  it('desenha as cinco tabelas com os data-labels preservados', () => {
    render();
    const obra = document.querySelector('#hoje-obras-tbody tr');
    expect(obra.querySelector('[data-label="Obra"]').textContent).toContain('Obra Beta');
    expect(obra.querySelector('[data-label="Presentes"]').textContent.trim()).toBe('1');
    expect(obra.querySelector('[data-label="Faltas"]').textContent.trim()).toBe('1');
    expect(obra.querySelector('[data-label="Total"]').textContent.trim()).toBe('2');

    const funcionario = document.querySelector('#hoje-funcionarios-tbody tr');
    expect(funcionario.querySelector('[data-label="Funcionário"]').textContent).toContain('Ana');
    expect(funcionario.querySelector('[data-label="Função"]').textContent).toContain('Pedreira');
    expect(funcionario.querySelector('[data-label="Horas"]').textContent).toContain('9.0h');

    for (const id of ['hoje-medicoes-tbody', 'hoje-aditivos-tbody', 'hoje-pendentes-tbody']) {
      const linha = document.querySelector(`#${id} tr`);
      expect(linha, id).not.toBeNull();
      for (const label of ['Tipo', 'Descrição', 'Obra', 'Valor', 'Status']) {
        if (id === 'hoje-aditivos-tbody' && label === 'Obra') continue;
        expect(linha.querySelector(`[data-label="${label}"]`), `${id} ${label}`).not.toBeNull();
      }
    }
  });

  it('escapa nomes e descrições vindos do banco', () => {
    render();
    const funcHtml = document.getElementById('hoje-funcionarios-tbody').innerHTML;
    expect(funcHtml).not.toContain('<img src=x');
    expect(document.getElementById('hoje-funcionarios-tbody').textContent)
      .toContain('<img src=x onerror=alert(1)>');

    const medHtml = document.getElementById('hoje-medicoes-tbody').innerHTML;
    expect(medHtml).not.toContain('<b>x</b>');
    expect(document.getElementById('hoje-medicoes-tbody').textContent).toContain('Alvenaria <b>x</b>');

    const adHtml = document.getElementById('hoje-aditivos-tbody').innerHTML;
    expect(adHtml).not.toContain('<script>');
    expect(document.getElementById('hoje-aditivos-tbody').textContent).toContain('Desconto <script>');

    expect(document.getElementById('alerts-grid').innerHTML).not.toContain('<script>');
  });

  it('mostra estados vazios consistentes sem dados', () => {
    globalThis.DB = { obras: [], presenca: [], tarefas: [], compras: [], medicao: [], financeiro: [], almocos: [] };
    document.body.innerHTML = html;
    loadHoje()(HOJE);
    expect(document.getElementById('alerts-grid').textContent).toContain('Nenhuma pendência hoje.');
    expect(document.getElementById('hj-presenca-resumo').textContent).toContain('Nenhuma presença lançada');
    expect(document.querySelectorAll('.db-empty-row').length).toBe(5);
  });

  it('preserva os helpers de navegação de data', () => {
    document.body.innerHTML = html;
    const api = loadHoje(true);
    api.renderHoje(HOJE);
    const picker = document.getElementById('hoje-date-picker');
    expect(picker.value).toBe(HOJE);
    expect(picker.max).toBe(HOJE);

    api.changeHojeDate(-1);
    expect(picker.value).toBe('2026-11-11');
    expect(document.getElementById('hoje-data').textContent).toContain('11/11/2026');

    api.setHojeToday();
    expect(picker.value).toBe(HOJE);
    expect(document.getElementById('hoje-data').textContent).toContain('12/11/2026');
  });
});
