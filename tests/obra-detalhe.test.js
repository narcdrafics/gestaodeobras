// Tela Obra Detalhe: shell UX Pilot + integração com dados reais do DB.
// O JS é exercitado isoladamente (como em obras-redesign.test.js) para
// garantir que a tela não depende dos dados mockados do export do UX Pilot.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const html = read('public/pages/obra-detalhe.html');
const appHtml = read('public/app.html');
const app = read('public/js/app_core.js');
const css = read('public/css/app.css');

const inicio = app.indexOf('// ==================== OBRAS ====================');
const fim = app.indexOf('// ==================== TRABALHADORES ====================');
const fonteObras = app.slice(inicio, fim);

const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function dbExemplo() {
  return {
    obras: [
      {
        cod: 'OB001', nome: 'Alfa', end: 'Rua A, 10, Belo Horizonte, MG', tipo: 'Casa',
        status: 'Em andamento', inicio: '2026-01-10', prazo: '2026-12-20',
        orc: 1000000, mestre: 'João', eng: 'Ana', contrato_tipo: 'Administração'
      },
      {
        cod: 'OB002', nome: 'Beta', end: 'Rua B, 20, Contagem, MG', tipo: 'Residencial',
        status: 'Em andamento', inicio: '2026-02-01', prazo: '2026-10-01',
        orc: 1000000, mestre: 'João', eng: 'Ana', contrato_tipo: 'Administração'
      }
    ],
    tarefas: [
      { obra: 'OB002', etapa: 'Fundação', desc: 'Concretar sapata', perc: 100, status: 'Concluída', prazo: '2026-09-01', conclusao: '2026-11-29', criacao: '2026-09-01', photos: ['https://example.com/f1.jpg'] },
      { obra: 'OB002', etapa: 'Estrutura', desc: 'Armar pilares', perc: 60, status: 'Em andamento', prazo: '2026-12-01', criacao: '2026-11-29', photoUrl: 'https://example.com/f2.jpg' },
      { obra: 'OB002', etapa: 'Estrutura', desc: 'Prazo vencido', perc: 10, status: 'A fazer', prazo: '2026-10-01' }
    ],
    financeiro: [{ obra: 'OB002', real: 250000 }],
    trabalhadores: [
      { cod: 'T1', nome: 'Pedro', equipe: 'Armadores', obras: ['OB002'] },
      { cod: 'T2', nome: 'Luiza', funcao: 'Pedreiro', obras: 'OB002,OB001' }
    ],
    presenca: [
      { obra: 'OB002', data: '2026-11-29', presenca: 'Presente' },
      { obra: 'OB002', data: '2026-11-29', presenca: 'Falta' }
    ],
    almocos: [{ obra: 'OB002', data: '2026-11-29', empreiteiro: 'Armadores', qtd: 2 }],
    medicao: [{
      obra: 'OB002', cod: 'BM01', servico: 'Concreto', etapa: 'Estrutura',
      vtotal: 156800, semana: '2026-11-29', aprovacao: 'Pendente',
      photos: ['https://example.com/m1.jpg']
    }],
    orcamento: [{ obra: 'OB002', id: 'S1', etapa: 'Estrutura', desc: 'Concreto', qtd: 100, vunit: 2000, vtotal: 200000 }],
    movEstoque: [{ obra: 'OB002', data: '2026-11-29', mat: 'Cimento', codMat: 'CIM', qtd: 10, tipo: 'Saída' }]
  };
}

function makeTela(db) {
  const capturado = {};
  const botoes = [{ dataset: { odtab: 'etapas' }, classList: { toggle: vi.fn() } }];
  const elementos = {};
  for (const id of ['od-crumb', 'od-etapas']) {
    elementos[id] = { textContent: '', scrollIntoView: vi.fn() };
  }
  const documento = {
    getElementById: (id) => elementos[id] || null,
    querySelectorAll: () => botoes
  };
  const showPage = vi.fn(() => Promise.resolve());
  const janela = {
    escHtml: esc,
    showPage,
    _obraDetalheCod: '',
    buildMedicaoResumo: () => ({
      servicos: [],
      medicoes: db.medicao || [],
      totais: { aAprovar: 156800, valorMedido: 156800, count: 1 }
    }),
    buildOrcamentoBoard: () => ({
      grupos: [{ etapa: 'Estrutura', subtotais: { prev: 200000, medido: 156800 } }],
      linhas: [],
      totais: { prev: 200000, medido: 156800 }
    }),
    medicaoAprovacao: (m) => (m && m.aprovacao) || 'Aprovada',
    renderMedicao: vi.fn(),
    renderOrcamento: vi.fn(),
    renderFotos: vi.fn(),
    renderTarefas: vi.fn()
  };
  const codigosObraSimples = (valor) => {
    if (Array.isArray(valor)) return valor.flatMap(codigosObraSimples);
    if (valor && typeof valor === 'object') {
      return codigosObraSimples(valor.cod || valor.obra || valor.obraDestino);
    }
    return String(valor == null ? '' : valor).split(/[,;|]/).map(s => s.trim()).filter(Boolean);
  };
  const fmtValor = (v) => v == null || isNaN(v) ? '—' : `R$ ${Number(v).toFixed(2)}`;
  const fmtData = (v) => String(v || '—');

  const factory = new Function(
    'DB', 'document', 'window', 'safeSetInner', 'statusBadge', 'fmt', 'fmtDate',
    'getPlanLimits', 'getTodayBR', 'persistDB', 'toast', 'codigosObraSimples',
    'renderDashboard', 'console',
    `${fonteObras}\nreturn {
      renderObraDetalhe, abrirObraDetalhe, setObraDetalheTab,
      irParaObraNaTela, odDiasAte, odEtapasDasTarefas
    };`
  );
  const api = factory(
    db, documento, janela,
    (id, conteudo) => { capturado[id] = conteudo; },
    (s) => `<span class="badge">${s || '—'}</span>`,
    fmtValor, fmtData,
    () => ({ obras: 10 }), () => '2026-11-29',
    vi.fn(() => Promise.resolve()), vi.fn(), codigosObraSimples,
    vi.fn(), { error: vi.fn(), warn: vi.fn() }
  );
  return { api, capturado, elementos, botoes, janela, showPage };
}

describe('redesign da tela Obra Detalhe', () => {
  it('mantém o shell escopado, sem Tailwind, e com todas as seções renderizadas pelo app', () => {
    expect(html).toContain('<div class="ux-light-page obra-detalhe-page">');
    expect(html).not.toContain('<style');
    expect(html).not.toContain('cdn.tailwindcss.com');
    expect(html).not.toContain('fa-solid');
    for (const id of [
      'od-crumb', 'od-cover', 'od-tabs', 'od-kpis', 'od-etapas', 'od-equipe',
      'od-tarefas', 'od-orcamento', 'od-medicoes', 'od-estoque', 'od-evidencias', 'od-diario'
    ]) {
      expect(html, id).toContain(`id="${id}"`);
    }
    expect(html).toMatch(/onclick="setObraDetalheTab\(this\.dataset\.odtab\)"/g);
    // O detalhe só abre pela ação "Detalhes" do card da obra (TASK-UX-012).
    expect(appHtml).not.toContain("onclick=\"showPage('obra-detalhe')\"");
    expect(app).toContain("'obra-detalhe': renderObraDetalhe");
    expect(css).toContain('.obra-detalhe-page {');
    expect(css).toContain('.od-cover {');
    expect(css).toContain('.od-tabs {');
  });

  it('abre o detalhe da obra escolhida e usa dados reais no cabeçalho e KPIs', async () => {
    const { api, capturado, janela, showPage } = makeTela(dbExemplo());
    await api.abrirObraDetalhe('OB002');
    expect(showPage).toHaveBeenCalledWith('obra-detalhe');
    expect(janela._obraDetalheCod).toBe('OB002');

    api.renderObraDetalhe();
    expect(capturado['od-cover']).toContain('Beta');
    expect(capturado['od-cover']).toContain('Rua B, 20, Contagem, MG');
    expect(capturado['od-cover']).toContain('Fase: Estrutura');
    expect(capturado['od-cover']).toContain('Atrasada');
    expect(capturado['od-cover']).toContain('editObra(1)');
    expect(capturado['od-kpis']).toContain('Avanço físico');
    expect(capturado['od-kpis']).toContain('R$ 250 mil');
    expect(capturado['od-kpis']).toContain('1<small>/2</small>');
  });

  it('monta etapas, tarefas e equipe a partir de tarefas/trabalhadores/presença', () => {
    const { api, capturado, elementos } = makeTela(dbExemplo());
    api.abrirObraDetalhe('OB002');
    api.renderObraDetalhe();

    expect(elementos['od-crumb'].textContent).toBe('Beta');
    expect(capturado['od-etapas']).toContain('Fundação');
    expect(capturado['od-etapas']).toContain('Estrutura');
    expect(capturado['od-etapas']).toContain('100%');
    expect(capturado['od-etapas']).toContain('35%'); // média de 60% e 10% na etapa Estrutura
    expect(capturado['od-tarefas']).toContain('Armar pilares');
    expect(capturado['od-tarefas']).toContain('Prazo vencido');
    expect(capturado['od-equipe']).toContain('Armadores');
    expect(capturado['od-equipe']).toContain('2 pessoa(s)');
  });

  it('integra orçamento, medições, estoque, evidências e diário sem mocks', () => {
    const { api, capturado } = makeTela(dbExemplo());
    api.abrirObraDetalhe('OB002');
    api.renderObraDetalhe();

    expect(capturado['od-orcamento']).toContain('Estrutura');
    expect(capturado['od-orcamento']).toContain('Previsto');
    expect(capturado['od-medicoes']).toContain('BM01');
    expect(capturado['od-medicoes']).toContain('Pendente');
    expect(capturado['od-estoque']).toContain('Cimento');
    expect(capturado['od-evidencias']).toContain('data-photo="https://example.com/m1.jpg"');
    expect(capturado['od-evidencias']).toContain('Concreto');
    expect(capturado['od-diario']).toContain('Concretar sapata');
    expect(capturado['od-diario']).toContain('Armar pilares');
    expect(capturado['od-diario']).toContain('Armadores');
  });

  it('navegação por abas e atalhos preservam a obra selecionada', async () => {
    const { api, elementos, botoes, janela } = makeTela(dbExemplo());
    api.setObraDetalheTab('etapas');
    expect(botoes[0].classList.toggle).toHaveBeenCalledWith('is-active', true);
    expect(elementos['od-etapas'].scrollIntoView).toHaveBeenCalled();

    await api.irParaObraNaTela('medicao', 'med-filter-obra', 'OB002', 'renderMedicao');
    expect(janela.renderMedicao).toHaveBeenCalled();
    expect(api.odDiasAte('2026-10-01')).toBe(-59);
    expect(api.odEtapasDasTarefas([{ etapa: 'A', perc: 30 }, { etapa: 'A', perc: 70 }])[0]).toMatchObject({
      nome: 'A', perc: 50, total: 2
    });
  });

  it('exibe estado vazio quando não há obras cadastradas', () => {
    const { api, capturado } = makeTela({ obras: [] });
    api.renderObraDetalhe();
    expect(capturado['od-cover']).toContain('Nenhuma obra cadastrada');
    expect(capturado['od-kpis']).toContain('od-empty');
  });
});
