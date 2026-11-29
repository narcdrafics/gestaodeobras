// Redesign da página Obras: KPIs, abas, filtros, cards e importação de planilha.
// Garante também que editar/excluir continuam usando o índice original de DB.obras.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const html = read('public/pages/obras.html');
const app = read('public/js/app_core.js');

const inicio = app.indexOf('// ==================== OBRAS ====================');
const fim = app.indexOf('// ==================== TRABALHADORES ====================');
const fonteObras = app.slice(inicio, fim);

const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function makeTela(db, filtros = {}, limite = 10) {
  const capturado = {};
  const campos = {};
  for (const [id, valor] of Object.entries(filtros)) {
    campos[id] = { value: valor, click: vi.fn() };
  }
  const documento = {
    getElementById: (id) => campos[id] || null
  };
  const janela = { escHtml: esc };
  const persistDB = vi.fn(() => Promise.resolve());
  const toast = vi.fn();
  const renderDashboard = vi.fn();
  const codigosObraSimples = (valor) => {
    if (Array.isArray(valor)) return valor.flatMap(codigosObraSimples);
    if (valor && typeof valor === 'object') {
      return codigosObraSimples(valor.cod || valor.obra || valor.obraDestino);
    }
    return String(valor == null ? '' : valor).split(/[,;|]/).map(s => s.trim()).filter(Boolean);
  };
  const getTodayBR = () => '2026-11-29';
  const safeSetInner = (id, conteudo) => { capturado[id] = conteudo; };

  const factory = new Function(
    'DB', 'document', 'window', 'safeSetInner', 'statusBadge', 'fmt', 'fmtDate',
    'getPlanLimits', 'getTodayBR', 'persistDB', 'toast', 'codigosObraSimples',
    'renderDashboard', 'console',
    `${fonteObras}\nreturn {
      renderObras, setObrasTab, setObrasView, importarPlanilhaObras,
      processarPlanilhaObras, parseObrasCSV, obrasKpis, obrasFiltradasParaTela,
      cidadeDaObra, progressoObra, financeiroObra, compactarBRL
    };`
  );

  const api = factory(
    db, documento, janela, safeSetInner,
    (s) => `<span class="badge">${s || '—'}</span>`,
    (v) => `R$ ${v}`, (v) => v || '—',
    () => ({ obras: limite }), getTodayBR, persistDB, toast,
    codigosObraSimples, renderDashboard, { error: vi.fn() }
  );

  return { api, capturado, campos, persistDB, toast, renderDashboard, janela };
}

function dbExemplo() {
  return {
    config: { limiteObras: 10 },
    obras: [
      { cod: 'OB001', nome: 'Alfa', end: 'Rua A, 10, Belo Horizonte, MG', tipo: 'Casa', status: 'Em andamento', inicio: '2026-01-10', prazo: '2026-12-20', orc: 1000000, mestre: 'João', eng: 'Ana', cliente: 'Cliente A' },
      { cod: 'OB002', nome: 'Beta', end: 'Rua B, 20, Contagem, MG', tipo: 'Comercial', status: 'Pausada', inicio: '2026-02-01', prazo: '2026-10-01', orc: 2000000, mestre: 'Maria', eng: 'Ana', cliente: 'Cliente B' },
      { cod: 'OB003', nome: 'Gama', end: 'Rua C, 30', tipo: 'Reforma', status: 'Concluída', inicio: '2026-03-01', prazo: '2027-01-15', orc: 500000, mestre: 'João', eng: 'Carlos', cliente: 'Cliente C' }
    ],
    tarefas: [
      { obra: 'OB001', perc: 80 }, { obra: 'OB001', perc: 60 },
      { obra: 'OB002', perc: 20 }, { obra: 'OB003', perc: 100 }
    ],
    financeiro: [
      { obra: 'OB001', real: 250000 }, { obra: 'OB002', real: 500000 }
    ],
    trabalhadores: [
      { cod: 'T1', nome: 'Pedro', obras: ['OB001'] },
      { cod: 'T2', nome: 'Luiza', obras: 'OB001,OB002' },
      { cod: 'T3', nome: 'Fora', obras: ['OB999'] }
    ]
  };
}

describe('redesign da página Obras', () => {
  it('HTML traz cabeçalho, KPIs, abas, filtros, grid e tabela preservada', () => {
    expect(html).toContain('Importar planilha');
    expect(html).toContain('onclick="importarPlanilhaObras()"');
    expect(html).toContain('id="obras-csv-input"');
    expect(html).toContain('onclick="openModal(\'modal-obra\')"');
    expect(html).toContain('id="obras-summary"');
    expect(html).toContain('id="obras-tabs"');
    for (const id of ['obras-filtro-nome', 'obras-filtro-cidade', 'obras-filtro-responsavel', 'obras-filtro-prazo']) {
      expect(html, id).toContain(`id="${id}"`);
      expect(html, id).toMatch(new RegExp(`id="${id}"[^>]*onchange="renderObras\\(\\)"|id="${id}"[^>]*oninput="renderObras\\(\\)"`));
    }
    expect(html).toContain('id="obras-grid"');
    expect(html).toContain('id="obras-tbody"');
    for (const coluna of ['Nome', 'Cód.', 'Tipo', 'Status', 'Início', 'Prazo', 'Orç. Prev.', 'Mestre', 'Cliente', 'Ações']) {
      expect(html, coluna).toContain(`<th>${coluna}</th>`);
    }
  });

  it('visual fica no CSS externo, escopado em .obras-page', () => {
    const css = read('public/css/app.css');
    expect(html).not.toContain('<style>');
    expect(html).toContain('<div class="obras-page">');
    expect(css).toContain('.obras-page {');
    expect(css).toContain('#F6F5F2');
    expect(css).toContain('#F26B1D');
    expect(css).toContain('.or-grid');
    expect(css).toContain('family=Inter');
    expect(css).toContain('family=Manrope');
    expect(app).not.toContain('class="obra-card"');
  });

  it('KPIs usam dados do escopo: carteira, avanço, equipe e atrasos', () => {
    const { api } = makeTela(dbExemplo());
    const k = api.obrasKpis();
    expect(k.total).toBe(3);
    expect(k.limite).toBe(10);
    expect(k.carteira).toBe(3500000);
    expect(k.avanco).toBe(63); // (70 + 20 + 100) / 3
    expect(k.equipe).toBe(2);
    expect(k.vencidas).toBe(1); // OB002, prazo 2026-10-01
    expect(k.atencao).toBe(1);
    expect(api.compactarBRL(k.carteira)).toBe('R$ 3,5M');
  });

  it('cidade é extraída do endereço quando há UF no final', () => {
    const { api } = makeTela(dbExemplo());
    expect(api.cidadeDaObra({ end: 'Rua A, 10, Belo Horizonte, MG' })).toBe('Belo Horizonte, MG');
    expect(api.cidadeDaObra({ end: 'Rua C, 30' })).toBe('Rua C');
    expect(api.cidadeDaObra({})).toBe('—');
  });

  it('aba e filtros mantêm o índice original de DB.obras para editar/excluir', () => {
    const db = dbExemplo();
    const { api, capturado, campos } = makeTela(db, { 'obras-filtro-nome': 'beta' });
    api.renderObras();

    const visiveis = api.obrasFiltradasParaTela();
    expect(visiveis.map(v => v.idx)).toEqual([1]);
    expect(capturado['obras-grid']).toContain('editObra(1)');
    expect(capturado['obras-grid']).toContain("deleteItem('obras',1)");
    expect(capturado['obras-grid']).not.toContain('editObra(0)');
    expect(capturado['obras-tbody']).toContain('editObra(1)');
    expect(capturado['obras-tbody']).toContain('<td data-label="Cliente">Cliente B</td>');

    campos['obras-filtro-nome'].value = '';
    api.setObrasTab('concluidas');
    expect(api.obrasFiltradasParaTela().map(v => v.idx)).toEqual([2]);
    expect(capturado['obras-grid']).toContain('editObra(2)');
  });

  it('renderiza 5 KPIs, abas com contagem e cards com físico/financeiro/prazo', () => {
    const { api, capturado } = makeTela(dbExemplo());
    api.renderObras();

    expect(capturado['obras-summary'].match(/class="or-kpi"/g)).toHaveLength(5);
    expect(capturado['obras-summary']).toContain('/ 10 no plano');
    expect(capturado['obras-summary']).toContain('R$ 3,5M');
    expect(capturado['obras-tabs']).toContain('Todas<span>3</span>');
    expect(capturado['obras-tabs']).toContain('Em andamento<span>1</span>');
    expect(capturado['obras-tabs']).toContain('Planejamento<span>0</span>');
    expect(capturado['obras-tabs']).toContain('Paralisadas<span>1</span>');
    expect(capturado['obras-grid']).toContain('Físico');
    expect(capturado['obras-grid']).toContain('Financeiro');
    expect(capturado['obras-grid']).toContain('data-cod="OB001"');
    expect(capturado['obras-grid']).toContain('onclick="abrirObraDetalhe(this.dataset.cod)"');
    expect(capturado['obras-grid']).toContain('onclick="verTarefasDaObra(this.dataset.cod)"');
    expect(capturado['obras-grid']).toContain('2026-12-20');
    expect(capturado['obras-grid']).toContain('Atrasada');
  });

  it('alterna entre cards e tabela', () => {
    const els = {
      'obras-grid': { hidden: false },
      'obras-list': { hidden: true },
      'obras-view-grid': { classList: { toggle: vi.fn() } },
      'obras-view-list': { classList: { toggle: vi.fn() } }
    };
    const src = fonteObras.slice(fonteObras.indexOf('function setObrasView'), fonteObras.indexOf('/** CSV com cabeçalho'));
    const setObrasView = new Function('document', `${src}\nreturn setObrasView;`)({ getElementById: id => els[id] || null });
    setObrasView('list');
    expect(els['obras-grid'].hidden).toBe(true);
    expect(els['obras-list'].hidden).toBe(false);
    setObrasView('grid');
    expect(els['obras-grid'].hidden).toBe(false);
    expect(els['obras-list'].hidden).toBe(true);
  });

  it('parseObrasCSV aceita ;, aspas, acentos e Orçamento previsto', () => {
    const { api } = makeTela(dbExemplo());
    const csv = [
      'Código;Nome;Endereço;Status;Prazo;Orçamento previsto;Mestre',
      'OB9;"Ala, Nova";"Rua A, 10, Belo Horizonte, MG";Em andamento;2026-12-31;"1.250,00";João',
      'OB10;Sem dados;;;;;'
    ].join('\n');
    const registros = api.parseObrasCSV('\uFEFF' + csv);
    expect(registros).toHaveLength(2);
    expect(registros[0]).toMatchObject({
      cod: 'OB9', nome: 'Ala, Nova', status: 'Em andamento',
      prazo: '2026-12-31', orc: 1250, mestre: 'João'
    });
    expect(api.cidadeDaObra(registros[0])).toBe('Belo Horizonte, MG');
    expect(registros[1]).toMatchObject({ cod: 'OB10', nome: 'Sem dados', status: 'Planejada', orc: 0 });
  });

  it('importarPlanilhaObras abre o seletor de arquivo', () => {
    const { api, campos } = makeTela(dbExemplo(), { 'obras-csv-input': 'arquivo-antigo.csv' });
    const picker = campos['obras-csv-input'];
    api.importarPlanilhaObras();
    expect(picker.click).toHaveBeenCalledTimes(1);
    expect(picker.value).toBe('');
  });

  it('processarPlanilhaObras ignora duplicados e respeita o limite do plano', async () => {
    const db = dbExemplo();
    const picker = { value: 'arquivo.csv', click: vi.fn() };
    const { api, persistDB, toast, renderDashboard, campos } = makeTela(db, { 'obras-csv-input': picker }, 4);
    campos['obras-csv-input'].files = [{
      text: async () => [
        'codigo,nome,status,orcamento',
        'OB001,Duplicada,Planejada,100',
        'OB004,Novo ponto,Em andamento,"2.200,00"',
        'OB005,Fora do plano,Planejada,300'
      ].join('\n')
    }];

    await api.processarPlanilhaObras(campos['obras-csv-input']);

    expect(db.obras.map(o => o.cod)).toEqual(['OB001', 'OB002', 'OB003', 'OB004']);
    expect(db.obras[3]).toMatchObject({ cod: 'OB004', nome: 'Novo ponto', status: 'Em andamento', orc: 2200 });
    expect(persistDB).toHaveBeenCalledTimes(1);
    expect(renderDashboard).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('1 obra(s) importada(s)'), 'success');
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('limite de 4 obras atingido'), 'success');
    expect(campos['obras-csv-input'].value).toBe('');
  });

  it('sem arquivo válido, a importação não altera o banco', async () => {
    const db = dbExemplo();
    const { api, persistDB, toast } = makeTela(db);
    await api.processarPlanilhaObras({ files: [] });
    await api.processarPlanilhaObras({ files: [{ text: async () => 'codigo,nome\n' }] });
    expect(db.obras).toHaveLength(3);
    expect(persistDB).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Nenhuma obra válida'), 'error');
  });
});
