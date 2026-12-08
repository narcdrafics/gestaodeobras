// tests/obras-cards-mesma-fonte-dashboard.test.js
// Cards de Obras: progresso e financeiro devem usar a MESMA fonte do Dashboard
// (fix/obras-cards-mesma-fonte-dashboard).
// Antes, progressoObra usava SO DB.tarefas (obra sem tarefas -> 0%) e
// financeiroObra somava SO lancamentos manuais de DB.financeiro (medicoes e
// presenca ficavam de fora). O Dashboard usa, por obra, o fisico ponderado
// das medicoes (buildMedicaoResumo) e o custo total (calcCustoObra, via
// buildFinanceEntries: manuais + presenca + medicoes + almocos). Os cards
// passam a usar essas mesmas funcoes; sem medicao/orcamento que permita
// calcular o fisico, o progresso cai para a media das tarefas, e sem
// calcCustoObra o financeiro cai para os manuais (fallbacks preservados).
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildMedicaoResumo, calcCustoObra, calcDashboardResumo } from './utils_wrapper.js';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const app = read('public/js/app_core.js');
const inicio = app.indexOf('// ==================== OBRAS ====================');
const fim = app.indexOf('// ==================== TRABALHADORES ====================');
const fonteObras = app.slice(inicio, fim);

const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function makeTela(db, { comFonteDashboard = true } = {}) {
  const capturado = {};
  const campos = {};
  const documento = { getElementById: (id) => campos[id] || null };
  const janela = { escHtml: esc };
  if (comFonteDashboard) {
    janela.buildMedicaoResumo = buildMedicaoResumo;
    janela.calcCustoObra = calcCustoObra;
  }
  const persistDB = vi.fn(() => Promise.resolve());
  const toast = vi.fn();
  const renderDashboard = vi.fn();
  const codigosObraSimples = (valor) => {
    if (Array.isArray(valor)) return valor.flatMap(codigosObraSimples);
    if (valor && typeof valor === 'object') return codigosObraSimples(valor.cod || valor.obra || valor.obraDestino);
    return String(valor == null ? '' : valor).split(/[,;|]/).map(s => s.trim()).filter(Boolean);
  };
  const getTodayBR = () => '2026-11-10';
  const safeSetInner = (id, conteudo) => { capturado[id] = conteudo; };

  const factory = new Function(
    'DB', 'document', 'window', 'safeSetInner', 'statusBadge', 'fmt', 'fmtDate',
    'getPlanLimits', 'getTodayBR', 'persistDB', 'toast', 'codigosObraSimples',
    'renderDashboard', 'console',
    `${fonteObras}\nreturn { renderObras, obrasKpis, progressoObra, financeiroObra, compactarBRL };`
  );

  const api = factory(
    db, documento, janela, safeSetInner,
    (s) => `<span class="badge">${s || '—'}</span>`,
    (v) => `R$ ${v}`, (v) => v || '—',
    () => ({ obras: 10 }), getTodayBR, persistDB, toast,
    codigosObraSimples, renderDashboard, { error: vi.fn() }
  );

  return { api, capturado };
}

function dbComDados() {
  return {
    config: {},
    obras: [
      { cod: 'OB1', nome: 'Alfa', end: 'Rua A, 10, São Luís, MA', tipo: 'Casa', status: 'Em andamento', inicio: '2026-01-10', prazo: '2026-12-20', orc: 10000, mestre: 'João', eng: 'Ana', cliente: 'Cliente A' },
      { cod: 'OB2', nome: 'Beta', end: 'Rua B, 20, São Luís, MA', tipo: 'Casa', status: 'Em andamento', inicio: '2026-02-01', prazo: '2026-12-20', orc: 5000, mestre: 'Maria', eng: 'Ana', cliente: 'Cliente B' },
      { cod: 'OB3', nome: 'Gama', end: 'Rua C, 30', tipo: 'Reforma', status: 'Em andamento', inicio: '2026-03-01', prazo: '2027-01-15', orc: 8000, mestre: 'João', eng: 'Carlos', cliente: 'Cliente C' },
      { cod: 'OB4', nome: 'Delta', end: 'Rua D, 40', tipo: 'Casa', status: 'Em andamento', inicio: '2026-04-01', prazo: '2027-02-15', orc: 10000, mestre: 'João', eng: 'Ana', cliente: 'Cliente D' }
    ],
    orcamento: [
      { obra: 'OB1', etapa: 'Estrutura', desc: 'Laje', unid: 'm²', qtd: 100, vunit: 50, vtotal: 5000 },
      { obra: 'OB1', etapa: 'Alvenaria', desc: 'Parede', unid: 'm²', qtd: 50, vunit: 20, vtotal: 1000 },
      { obra: 'OB4', etapa: 'Estrutura', desc: 'Laje', unid: 'm²', qtd: 10, vunit: 100, vtotal: 1000 }
    ],
    medicao: [
      { semana: '2026-11-01', obra: 'OB1', etapa: 'Estrutura', servico: 'Laje', qprev: 100, qreal: 50, vunit: 50, vtotal: 2500, aprovacao: 'Aprovada', equipe: 'Equipe A' },
      { semana: '2026-11-02', obra: 'OB1', etapa: 'Alvenaria', servico: 'Parede', qprev: 50, qreal: 50, vunit: 20, vtotal: 1000, aprovacao: 'Aprovada', equipe: 'Equipe B' }
    ],
    presenca: [
      { data: '2026-11-10', obra: 'OB1', trab: 'T1', nome: 'Pedro', diaria: 100, presenca: 'Presente', hnorm: 8, hextra: 0, total: 100, pgtoStatus: 'Pendente' }
    ],
    financeiro: [
      { obra: 'OB1', real: 500, data: '2026-11-05', tipo: 'Material' }
    ],
    almocos: [],
    tarefas: [
      { obra: 'OB2', perc: 80 }, { obra: 'OB2', perc: 60 },
      { obra: 'OB4', perc: 100 }
    ],
    trabalhadores: [
      { cod: 'T1', nome: 'Pedro', obras: ['OB1'] }
    ],
    compras: []
  };
}

const obra = (db, cod) => db.obras.find(o => o.cod === cod);

describe('cards de Obras usam a mesma fonte do Dashboard', () => {
  it('obra com medicao e presenca mas SEM tarefas: progresso nao e 0% e financeiro inclui tudo', () => {
    const db = dbComDados();
    const { api } = makeTela(db);
    // Fisico ponderado: Laje 50% x peso 5000 + Parede 100% x peso 1000 = 58,33% -> 58.
    expect(api.progressoObra(obra(db, 'OB1'))).toBe(58);
    // Financeiro: manual 500 + presenca 100 + medicao 2500 + 1000 = 4100 de 10000.
    expect(api.financeiroObra(obra(db, 'OB1'))).toEqual({ real: 4100, previsto: 10000, pct: 41 });
  });

  it('obra sem nenhum dado: card 0% como antes', () => {
    const db = dbComDados();
    const { api } = makeTela(db);
    expect(api.progressoObra(obra(db, 'OB3'))).toBe(0);
    expect(api.financeiroObra(obra(db, 'OB3'))).toEqual({ real: 0, previsto: 8000, pct: 0 });
  });

  it('obra so com tarefas (sem orcamento/medicao): comportamento anterior preservado', () => {
    const db = dbComDados();
    const { api } = makeTela(db);
    expect(api.progressoObra(obra(db, 'OB2'))).toBe(70); // (80 + 60) / 2
    expect(api.financeiroObra(obra(db, 'OB2'))).toEqual({ real: 0, previsto: 5000, pct: 0 });
  });

  it('card == Dashboard para a mesma obra', () => {
    const db = dbComDados();
    const { api } = makeTela(db);
    const resumo = calcDashboardResumo(db, '2026-11-10', 'admin', {});
    const linha = resumo.linhas.find(l => l.obra.cod === 'OB1');
    expect(linha.totalReal).toBe(4100);
    expect(linha.pctCusto).toBeCloseTo(41, 5);
    expect(api.financeiroObra(obra(db, 'OB1')).real).toBe(linha.totalReal);
    expect(api.financeiroObra(obra(db, 'OB1')).pct).toBeCloseTo(linha.pctCusto, 5);
    const fisico = buildMedicaoResumo(db, 'OB1').totais.fisico;
    expect(fisico).toBeCloseTo(58.333, 2);
    expect(api.progressoObra(obra(db, 'OB1'))).toBe(Math.round(fisico));
  });

  it('o grid renderizado mostra os valores alinhados', () => {
    const db = dbComDados();
    const { api, capturado } = makeTela(db);
    api.renderObras();
    expect(capturado['obras-grid']).toContain('<b>58%</b>');
    expect(capturado['obras-grid']).toContain('R$ 4 mil / R$ 10 mil');
    expect(capturado['obras-grid']).toContain('<b>70%</b>');
    // Avanco medio do KPI segue os cards: (58 + 70 + 0 + 0) / 4 = 32.
    expect(api.obrasKpis().avanco).toBe(32);
  });

  it('com orcamento mas sem medicao, a fonte de medicao vence as tarefas (fisico 0)', () => {
    // OB4 tem orcamento (fisico calculavel = 0, nada medido) e tarefa a 100%.
    // Mesma regra do relatorio da obra: enquanto nada foi medido, o fisico e 0.
    const db = dbComDados();
    const { api } = makeTela(db);
    expect(buildMedicaoResumo(db, 'OB4').totais.fisico).toBe(0);
    expect(api.progressoObra(obra(db, 'OB4'))).toBe(0);
  });

  it('sem as funcoes do Dashboard no window, valem os fallbacks antigos', () => {
    const db = dbComDados();
    const { api } = makeTela(db, { comFonteDashboard: false });
    expect(api.progressoObra(obra(db, 'OB1'))).toBe(0); // sem tarefas
    expect(api.financeiroObra(obra(db, 'OB1'))).toEqual({ real: 500, previsto: 10000, pct: 5 });
    expect(api.progressoObra(obra(db, 'OB2'))).toBe(70); // media das tarefas
  });
});
