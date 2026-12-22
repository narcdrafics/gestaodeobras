// tests/medicao-financeiro-filtro-aprovacao.test.js
// Financeiro de Medições: a tabela deve respeitar o filtro de aprovação
// (fix/medicao-financeiro-filtro-aprovacao).
// Antes, as linhas eram filtradas só por etapa e o "Valor medido" exibia o
// acumulado histórico (s.valorAcum) — com o filtro em "Rejeitada", os KPIs
// zeravam mas a tabela listava todos os serviços com os valores cheios.
// Agora, na visão financeira com filtro ativo: só aparecem serviços com
// medições no filtro e o valor é a soma dessas medições (a mesma lista que
// alimenta os KPIs, sem criar um segundo filtro). Sem filtro, nada muda.
// A visão canteiro mantém o acumulado histórico por desenho.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fmt, safeSetInner } from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');

const codigo = appSrc.slice(
  appSrc.indexOf('function medicaoEsc(v) {'),
  appSrc.indexOf('window.renderMedicao = renderMedicao;') + 'window.renderMedicao = renderMedicao;'.length
);

function baseDB() {
  return {
    config: { nomeEmpresa: 'Construtora Alfa' },
    obras: [{ cod: 'OB1', nome: 'Residencial Alfa', status: 'Em andamento' }],
    orcamento: [
      { obra: 'OB1', etapa: 'Estrutura', desc: 'Laje', unid: 'm²', qtd: 100, vunit: 50, vtotal: 5000 },
      { obra: 'OB1', etapa: 'Alvenaria', desc: 'Parede', unid: 'm²', qtd: 50, vunit: 20, vtotal: 1000 },
      { obra: 'OB1', etapa: 'Estrutura', desc: 'Piso', unid: 'm²', qtd: 40, vunit: 25, vtotal: 1000 }
    ],
    medicao: [
      { semana: '2026-11-01', obra: 'OB1', etapa: 'Estrutura', servico: 'Laje', qprev: 100, qreal: 30, vunit: 50, vtotal: 1500, aprovacao: 'Aprovada', equipe: 'Equipe A' },
      { semana: '2026-11-08', obra: 'OB1', etapa: 'Estrutura', servico: 'Laje', qprev: 100, qreal: 20, vunit: 50, vtotal: 1000, aprovacao: 'Pendente', equipe: 'Equipe A' },
      { semana: '2026-10-01', obra: 'OB1', etapa: 'Alvenaria', servico: 'Parede', qprev: 50, qreal: 50, vunit: 20, vtotal: 1000, aprovacao: 'Aprovada', equipe: 'Equipe B' },
      { semana: '2026-11-10', obra: 'OB1', etapa: 'Estrutura', servico: 'Laje', qprev: 100, qreal: 10, vunit: 50, vtotal: 500, aprovacao: 'Rejeitada', equipe: 'Equipe A' },
      { semana: '2026-11-12', obra: 'OB1', etapa: 'Estrutura', servico: 'Piso', qprev: 40, qreal: 12, vunit: 25, vtotal: 300, aprovacao: 'Rejeitada', equipe: 'Equipe A' }
    ],
    financeiro: [],
    presenca: [],
    almocos: [],
    tarefas: [],
    compras: []
  };
}

// Extrai as linhas da tabela (visão financeira) como { desc, valores[] } —
// valores[] são os <td class="num"> na ordem: Valor medido, Aprovado, Pago, A pagar.
function linhasFinanceiro(tbody) {
  return tbody.split('<tr class="med-row">').slice(1).map((row) => {
    const desc = (row.match(/<td[^>]*><b>([^<]*)<\/b>/) || [])[1] || '';
    const valores = [...row.matchAll(/<td class="num"[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);
    return { desc, valores };
  });
}

function renderizar({ aprovacao = '', etapa = '', view = 'financeiro', db = baseDB() } = {}) {
  const els = {};
  const mkEl = (value = '') => ({ value, textContent: '', innerHTML: '', options: [], tagName: 'DIV' });
  const el = (id, value) => {
    if (!(id in els)) els[id] = mkEl(value ?? '');
    return els[id];
  };
  el('med-filter-obra', 'OB1');
  el('med-filter-etapa', etapa);
  el('med-filter-aprovacao', aprovacao);
  el('med-filter-ini', '');
  el('med-filter-fim', '');
  el('med-titulo');
  el('med-descricao');
  el('med-kpis');
  el('med-head');
  const tbody = el('med-tbody');
  tbody.tagName = 'TBODY';
  el('med-count');

  const document = { getElementById: (id) => els[id] || null };
  const prevDoc = globalThis.document;
  const prevView = window._medView;
  globalThis.document = document;
  window._medView = view;
  // safeSetInner agenda autoBindTableLabels num setTimeout; o DOM é falso.
  window.autoBindTableLabels = () => {};
  try {
    const fabrica = new Function('window', 'DB', 'fmt', 'safeSetInner', codigo + '\nreturn renderMedicao;');
    const renderMedicao = fabrica(window, db, fmt, safeSetInner);
    renderMedicao();
  } finally {
    globalThis.document = prevDoc;
    window._medView = prevView;
  }
  return {
    tbody: els['med-tbody'].innerHTML,
    kpis: els['med-kpis'].innerHTML,
    count: els['med-count'].textContent
  };
}

describe('renderMedicao — visão financeira respeita o filtro de aprovação', () => {
  it('(a) filtro "Rejeitada": KPIs R$ 0 e só serviços com rejeitadas, com os valores só das rejeitadas', () => {
    const { tbody, kpis, count } = renderizar({ aprovacao: 'Rejeitada' });
    // KPI "Medido no período" exclui rejeitadas (correção nº 6).
    expect(kpis).toContain('Medido no período</span><div class=\"ux-kpi-val\">' + fmt(0) + '</div>');
    const linhas = linhasFinanceiro(tbody);
    expect(linhas.map((l) => l.desc).sort()).toEqual(['Laje', 'Piso']);
    const laje = linhas.find((l) => l.desc === 'Laje');
    expect(laje.valores[0]).toBe(fmt(500)); // só a rejeitada, não o acumulado 2500
    expect(laje.valores[1]).toBe(fmt(0)); // Aprovado: nenhuma aprovada no filtro
    const piso = linhas.find((l) => l.desc === 'Piso');
    expect(piso.valores[0]).toBe(fmt(300));
    expect(count).toContain('2 serviço(s)');
    expect(count).toContain('2 medição(ões)');
  });

  it('(b) filtro "Aprovada": só aprovadas, valores batendo com os KPIs', () => {
    const { tbody, kpis, count } = renderizar({ aprovacao: 'Aprovada' });
    expect(kpis).toContain('Medido no período</span><div class=\"ux-kpi-val\">' + fmt(2500) + '</div>');
    const linhas = linhasFinanceiro(tbody);
    expect(linhas.map((l) => l.desc).sort()).toEqual(['Laje', 'Parede']);
    expect(linhas.find((l) => l.desc === 'Laje').valores[0]).toBe(fmt(1500));
    expect(linhas.find((l) => l.desc === 'Parede').valores[0]).toBe(fmt(1000));
    expect(count).toContain('2 serviço(s)');
  });

  it('(c) sem filtro (Todos): comportamento atual preservado (acumulado histórico)', () => {
    const { tbody, count } = renderizar({});
    const linhas = linhasFinanceiro(tbody);
    expect(linhas.map((l) => l.desc).sort()).toEqual(['Laje', 'Parede', 'Piso']);
    expect(linhas.find((l) => l.desc === 'Laje').valores[0]).toBe(fmt(2500));
    expect(linhas.find((l) => l.desc === 'Parede').valores[0]).toBe(fmt(1000));
    expect(linhas.find((l) => l.desc === 'Piso').valores[0]).toBe(fmt(0));
    expect(count).toContain('3 serviço(s)');
  });

  it('(d) filtro por etapa compõe com o filtro de aprovação', () => {
    const estr = renderizar({ aprovacao: 'Rejeitada', etapa: 'Estrutura' });
    expect(linhasFinanceiro(estr.tbody).map((l) => l.desc).sort()).toEqual(['Laje', 'Piso']);
    const alv = renderizar({ aprovacao: 'Rejeitada', etapa: 'Alvenaria' });
    expect(linhasFinanceiro(alv.tbody)).toHaveLength(0);
    // Com filtro ativo, o vazio diz que e dos filtros (feat/medicoes-filtro-empreiteiro).
    expect(alv.tbody).toContain('Nenhum serviço para os filtros selecionados.');
    expect(alv.kpis).toContain('Medido no período</span><div class=\"ux-kpi-val\">' + fmt(0) + '</div>');
  });

  it('(e) filtro "Pendente": só o serviço com pendente, valor da pendência', () => {
    const { tbody, kpis } = renderizar({ aprovacao: 'Pendente' });
    const linhas = linhasFinanceiro(tbody);
    expect(linhas.map((l) => l.desc)).toEqual(['Laje']);
    expect(linhas[0].valores[0]).toBe(fmt(1000));
    expect(kpis).toContain('A aprovar</span><div class=\"ux-kpi-val\">' + fmt(1000) + '</div>');
  });

  it('registro antigo sem aprovação conta como Aprovada (mesmo critério da correção nº 6)', () => {
    const db = baseDB();
    db.medicao.push({ semana: '2026-11-15', obra: 'OB1', etapa: 'Alvenaria', servico: 'Parede', qprev: 50, qreal: 5, vunit: 20, vtotal: 100, equipe: 'Equipe B' });
    const aprov = renderizar({ aprovacao: 'Aprovada', db });
    expect(linhasFinanceiro(aprov.tbody).find((l) => l.desc === 'Parede').valores[0]).toBe(fmt(1100));
    const rej = renderizar({ aprovacao: 'Rejeitada', db });
    expect(linhasFinanceiro(rej.tbody).map((l) => l.desc).sort()).toEqual(['Laje', 'Piso']);
  });
});

describe('renderMedicao — visão canteiro mantém o acumulado histórico', () => {
  it('filtro "Rejeitada" não esconde linhas nem muda o acumulado do canteiro', () => {
    const { tbody } = renderizar({ aprovacao: 'Rejeitada', view: 'canteiro' });
    expect(tbody).toContain('<b>Laje</b>');
    expect(tbody).toContain('<b>Parede</b>');
    expect(tbody).toContain('<b>Piso</b>');
    // Acumulado histórico da Laje: 30 + 20 = 50 (rejeitada fora).
    const lajeRow = tbody.split('<tr class="med-row">').slice(1).find((r) => r.includes('<b>Laje</b>'));
    expect(lajeRow).toContain('>50</td>');
  });
});
