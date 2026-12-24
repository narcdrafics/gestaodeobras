// tests/medicao-percentual-teto-100.test.js
// Medição acima de 100%: teto na exibição + aviso, aprovação liberada
// (fix/medicao-percentual-teto-100, decisão do Tony 2026-12-08).
// Antes, a visão Canteiro mostrava ex.: 200,0% (caso Muro Abreu) — a barra
// já travava em 100% com a classe is-over, mas o número não. Agora o número
// exibido trava em 100% e um selo "acima do previsto" avisa; o cálculo
// (qacum, valores em R$) e a aprovação não mudam.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fmt, fmtDate, safeSetInner, buildMedicaoResumo, medicaoPctExibicao } from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');

function baseDB() {
  return {
    config: { nomeEmpresa: 'Construtora Alfa' },
    obras: [{ cod: 'OB1', nome: 'Residencial Alfa', status: 'Em andamento' }],
    orcamento: [
      { obra: 'OB1', etapa: 'Estrutura', desc: 'Muro Abreu', unid: 'm', qtd: 100, vunit: 10, vtotal: 1000 },
      { obra: 'OB1', etapa: 'Estrutura', desc: 'Laje', unid: 'm²', qtd: 100, vunit: 50, vtotal: 5000 },
      { obra: 'OB1', etapa: 'Alvenaria', desc: 'Parede', unid: 'm²', qtd: 50, vunit: 20, vtotal: 1000 }
    ],
    medicao: [
      { semana: '2026-11-01', obra: 'OB1', etapa: 'Estrutura', servico: 'Muro Abreu', qprev: 100, qreal: 200, vunit: 10, vtotal: 2000, aprovacao: 'Aprovada', equipe: 'Equipe A' },
      { semana: '2026-11-01', obra: 'OB1', etapa: 'Estrutura', servico: 'Laje', qprev: 100, qreal: 50, vunit: 50, vtotal: 2500, aprovacao: 'Aprovada', equipe: 'Equipe A' },
      { semana: '2026-11-01', obra: 'OB1', etapa: 'Alvenaria', servico: 'Parede', qprev: 50, qreal: 50, vunit: 20, vtotal: 1000, aprovacao: 'Aprovada', equipe: 'Equipe B' }
    ],
    financeiro: [],
    presenca: [],
    almocos: [],
    tarefas: [],
    compras: []
  };
}

describe('medicaoPctExibicao — regra única de exibição do percentual', () => {
  it('(a) 200% → 100.0% com over', () => {
    expect(medicaoPctExibicao(200)).toEqual({ texto: '100.0%', over: true });
  });

  it('(b) 100% → 100.0% sem over', () => {
    expect(medicaoPctExibicao(100)).toEqual({ texto: '100.0%', over: false });
  });

  it('(c) 50% → 50.0% sem over', () => {
    expect(medicaoPctExibicao(50)).toEqual({ texto: '50.0%', over: false });
  });

  it('null / undefined / NaN → texto null, over false', () => {
    expect(medicaoPctExibicao(null)).toEqual({ texto: null, over: false });
    expect(medicaoPctExibicao(undefined)).toEqual({ texto: null, over: false });
    expect(medicaoPctExibicao(NaN)).toEqual({ texto: null, over: false });
  });

  it('0% → 0.0% sem over', () => {
    expect(medicaoPctExibicao(0)).toEqual({ texto: '0.0%', over: false });
  });
});

describe('medicaoPctExibicao — o cálculo subjacente não muda', () => {
  it('(e) resumo mantém pct real 200, qacum 200 e valor R$ 2.000', () => {
    const resumo = buildMedicaoResumo(baseDB(), 'OB1');
    const muro = resumo.servicos.find((s) => s.desc === 'Muro Abreu');
    expect(muro.pct).toBe(200);
    expect(muro.qacum).toBe(200);
    expect(muro.valorAcum).toBe(2000);
  });
});

// Harness no mesmo padrão do teste do nº 7: fatia renderMedicao do
// app_core.js e roda com DOM falso.
function renderizar({ view = 'canteiro', db = baseDB() } = {}) {
  const codigo = appSrc.slice(
    appSrc.indexOf('function medicaoEsc(v) {'),
    appSrc.indexOf('window.renderMedicao = renderMedicao;') + 'window.renderMedicao = renderMedicao;'.length
  );
  const els = {};
  const mkEl = (value = '') => ({ value, textContent: '', innerHTML: '', options: [], tagName: 'DIV' });
  const el = (id, value) => {
    if (!(id in els)) els[id] = mkEl(value ?? '');
    return els[id];
  };
  el('med-filter-obra', 'OB1');
  el('med-filter-etapa', '');
  el('med-filter-aprovacao', '');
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
  window.autoBindTableLabels = () => {};
  try {
    const fabrica = new Function('window', 'DB', 'fmt', 'safeSetInner', codigo + '\nreturn renderMedicao;');
    const renderMedicao = fabrica(window, db, fmt, safeSetInner);
    renderMedicao();
  } finally {
    globalThis.document = prevDoc;
    window._medView = prevView;
  }
  return { tbody: els['med-tbody'].innerHTML, kpis: els['med-kpis'].innerHTML };
}

function linhaCanteiro(tbody, desc) {
  return tbody.split('<tr class="med-row"').slice(1).find((r) => r.includes(`<b>${desc}</b>`));
}

describe('renderMedicao — visão Canteiro com teto de 100%', () => {
  it('(a) Muro Abreu 200% exibe 100.0% + selo "acima do previsto", nunca 200.0%', () => {
    const { tbody } = renderizar({ view: 'canteiro' });
    const muro = linhaCanteiro(tbody, 'Muro Abreu');
    expect(muro).toContain('100.0%');
    expect(muro).toContain('acima do previsto');
    expect(muro).toContain('is-over');
    expect(muro).not.toContain('200.0%');
    // A quantidade acumulada real continua visível (200) e o saldo negativo.
    expect(muro).toContain('>200</td>');
  });

  it('(b) 100% exibe 100.0% sem selo nem is-over', () => {
    const { tbody } = renderizar({ view: 'canteiro' });
    const parede = linhaCanteiro(tbody, 'Parede');
    expect(parede).toContain('100.0%');
    expect(parede).not.toContain('acima do previsto');
    expect(parede).not.toContain('is-over');
  });

  it('(c) 50% exibe 50.0% sem selo nem is-over', () => {
    const { tbody } = renderizar({ view: 'canteiro' });
    const laje = linhaCanteiro(tbody, 'Laje');
    expect(laje).toContain('50.0%');
    expect(laje).not.toContain('acima do previsto');
    expect(laje).not.toContain('is-over');
  });

  it('(d) aprovação continua liberada: selo deriva do campo aprovacao', () => {
    const { tbody } = renderizar({ view: 'canteiro' });
    const muro = linhaCanteiro(tbody, 'Muro Abreu');
    expect(muro).toContain('badge-green');
    expect(muro).toContain('>Aprovada</span>');
  });

  it('(e) visão Financeiro mantém o valor real em R$ (sem teto no dinheiro)', () => {
    const { tbody } = renderizar({ view: 'financeiro' });
    const linhas = tbody.split('<tr class="med-row"').slice(1).map((row) => {
      const desc = (row.match(/<td[^>]*><b>([^<]*)<\/b>/) || [])[1] || '';
      const valores = [...row.matchAll(/<td class="num"[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);
      return { desc, valores };
    });
    expect(linhas.find((l) => l.desc === 'Muro Abreu').valores[0]).toBe(fmt(2000));
  });
});

// Histórico do serviço: mesmo número, mesmo teto.
function abrirHistorico({ desc, db = baseDB() } = {}) {
  const codigo = appSrc.slice(
    appSrc.indexOf('function medicaoEsc(v) {'),
    appSrc.indexOf('window.openMedicaoHistorico = openMedicaoHistorico;') + 'window.openMedicaoHistorico = openMedicaoHistorico;'.length
  );
  const resumo = buildMedicaoResumo(db, 'OB1');
  const servico = resumo.servicos.find((s) => s.desc === desc);
  const panel = { style: {}, innerHTML: '', scrollIntoView: () => {} };
  const els = {
    'med-historico': panel,
    'med-filter-obra': { value: 'OB1' }
  };
  const document = { getElementById: (id) => els[id] || null };
  const prevDoc = globalThis.document;
  globalThis.document = document;
  try {
    const fabrica = new Function('window', 'DB', 'fmt', 'fmtDate', 'safeSetInner', codigo + '\nreturn openMedicaoHistorico;');
    const openMedicaoHistorico = fabrica(window, db, fmt, fmtDate, safeSetInner);
    openMedicaoHistorico(servico.key);
  } finally {
    globalThis.document = prevDoc;
  }
  return panel.innerHTML;
}

describe('openMedicaoHistorico — mesmo teto no "Executado"', () => {
  it('Muro Abreu 200% → Executado 100.0% + selo, aprovação Aprovada', () => {
    const html = abrirHistorico({ desc: 'Muro Abreu' });
    expect(html).toContain('Executado</span><b>100.0%');
    expect(html).toContain('acima do previsto');
    expect(html).not.toContain('200.0%');
    expect(html).toContain('Aprovada<br>'); // detalhe da fracao sob o rotulo
  });

  it('Laje 50% → Executado 50.0% sem selo', () => {
    const html = abrirHistorico({ desc: 'Laje' });
    expect(html).toContain('Executado</span><b>50.0%');
    expect(html).not.toContain('acima do previsto');
  });
});

describe('orcPct — board de Orçamento com o mesmo teto', () => {
  function carregarOrcPct() {
    const codigo = appSrc.slice(
      appSrc.indexOf('function orcPct(value) {'),
      appSrc.indexOf('function renderOrcamento() {')
    );
    return new Function('window', codigo + '\nreturn orcPct;')(window);
  }

  it('200 → 100.0% + selo, nunca 200.0%', () => {
    const orcPct = carregarOrcPct();
    const out = orcPct(200);
    expect(out).toContain('100.0%');
    expect(out).toContain('acima do previsto');
    expect(out).not.toContain('200.0%');
  });

  it('50 → 50.0% sem selo; null → —', () => {
    const orcPct = carregarOrcPct();
    expect(orcPct(50)).toBe('50.0%');
    expect(orcPct(100)).toBe('100.0%');
    expect(orcPct(null)).toBe('—');
  });
});
