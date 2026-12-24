// tests/medicao-aprovada-parcial.test.js
// Aprovar uma fracao nao aprova o servico (pedido do Tony, 24/12/2026):
// com saldo a executar o status e "Aprovada parcial" com fracao,
// percentual e saldo, em lista, historico, orcamento, financeiro e
// relatorio. "Aprovada" sozinha so com o acumulado aprovado fechando o
// previsto. E clareza de status: calculo e aprovacao admin-only intactos.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  fmt, fmtDate, safeSetInner, buildMedicaoResumo, buildOrcamentoBoard,
  buildObraReport, medicaoAprovacaoExibicao
} from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');

function baseDB() {
  return {
    config: { nomeEmpresa: 'Construtora Alfa' },
    obras: [{ cod: 'OB1', nome: 'Residencial Alfa', status: 'Em andamento' }],
    orcamento: [
      { id: 'svc-piso', obra: 'OB1', etapa: 'Revestimentos', desc: 'Pisos', unid: 'm²', qtd: 10, vunit: 100, vtotal: 1000, empreiteiro: 'Walter' },
      { id: 'svc-parede', obra: 'OB1', etapa: 'Alvenaria', desc: 'Parede', unid: 'm²', qtd: 50, vunit: 20, vtotal: 1000, empreiteiro: 'Equipe B' },
      { id: 'svc-laje', obra: 'OB1', etapa: 'Estrutura', desc: 'Laje', unid: 'm²', qtd: 100, vunit: 50, vtotal: 5000, empreiteiro: 'Equipe A' },
      { id: 'svc-telha', obra: 'OB1', etapa: 'Cobertura', desc: 'Telha', unid: 'm²', qtd: 80, vunit: 30, vtotal: 2400, empreiteiro: 'Equipe C' }
    ],
    medicao: [
      { semana: '2026-12-23', obra: 'OB1', etapa: 'Revestimentos', servico: 'Pisos', serviceId: 'svc-piso', qprev: 10, qant: 0, qreal: 2, qacum: 2, unid: 'm²', vunit: 100, vtotal: 200, aprovacao: 'Aprovada', pgtoStatus: 'Pendente', equipe: 'Walter' },
      { semana: '2026-12-23', obra: 'OB1', etapa: 'Alvenaria', servico: 'Parede', serviceId: 'svc-parede', qprev: 50, qant: 0, qreal: 50, qacum: 50, unid: 'm²', vunit: 20, vtotal: 1000, aprovacao: 'Aprovada', pgtoStatus: 'Pendente', equipe: 'Equipe B' },
      { semana: '2026-12-23', obra: 'OB1', etapa: 'Estrutura', servico: 'Laje', serviceId: 'svc-laje', qprev: 100, qant: 0, qreal: 30, qacum: 30, unid: 'm²', vunit: 50, vtotal: 1500, aprovacao: 'Pendente', pgtoStatus: 'Pendente', equipe: 'Equipe A' },
      { semana: '2026-12-23', obra: 'OB1', etapa: 'Cobertura', servico: 'Telha', serviceId: 'svc-telha', qprev: 80, qant: 0, qreal: 10, qacum: 10, unid: 'm²', vunit: 30, vtotal: 300, aprovacao: 'Rejeitada', pgtoStatus: 'Pendente', equipe: 'Equipe C' }
    ],
    financeiro: [], presenca: [], almocos: [], tarefas: [], compras: []
  };
}

describe('medicaoAprovacaoExibicao — regra unica do rotulo', () => {
  it('fracao aprovada vira parcial com fracao, percentual e saldo', () => {
    const ex = medicaoAprovacaoExibicao({ aprovacao: 'Aprovada', qprev: 10, qacum: 2, unid: 'm²' });
    expect(ex.rotulo).toBe('Aprovada parcial');
    expect(ex.parcial).toBe(true);
    expect(ex.detalhe).toBe('2 de 10 m² · 20% · faltam 8 m²');
    expect(ex.saldo).toBe(8);
  });

  it('acumulado fechando o previsto e Aprovada sozinha', () => {
    const ex = medicaoAprovacaoExibicao({ aprovacao: 'Aprovada', qprev: 50, qacum: 50, unid: 'm²' });
    expect(ex.rotulo).toBe('Aprovada');
    expect(ex.parcial).toBe(false);
  });

  it('tolerancia de arredondamento: saldo ate 0,1% conta como fechado', () => {
    expect(medicaoAprovacaoExibicao({ aprovacao: 'Aprovada', qprev: 1000, qacum: 999.5 }).rotulo).toBe('Aprovada');
    expect(medicaoAprovacaoExibicao({ aprovacao: 'Aprovada', qprev: 1000, qacum: 998 }).rotulo).toBe('Aprovada parcial');
  });

  it('acima do previsto continua Aprovada, com o aviso no detalhe', () => {
    const ex = medicaoAprovacaoExibicao({ aprovacao: 'Aprovada', qprev: 100, qacum: 200, unid: 'm' });
    expect(ex.rotulo).toBe('Aprovada');
    expect(ex.detalhe).toContain('acima do previsto');
  });

  it('pendente e rejeitada intactas, sem fracao', () => {
    expect(medicaoAprovacaoExibicao({ aprovacao: 'Pendente', qprev: 10, qacum: 2 }).rotulo).toBe('Pendente');
    expect(medicaoAprovacaoExibicao({ aprovacao: 'Rejeitada', qprev: 10, qacum: 2 }).rotulo).toBe('Rejeitada');
  });

  it('sem quantidade prevista nao inventa percentual', () => {
    const ex = medicaoAprovacaoExibicao({ aprovacao: 'Aprovada', qprev: 0, qacum: 3 });
    expect(ex.rotulo).toBe('Aprovada');
    expect(ex.detalhe).toBe('');
    expect(ex.pct).toBeNull();
  });

  it('sem unidade, fracao sai sem unidade', () => {
    const ex = medicaoAprovacaoExibicao({ aprovacao: 'Aprovada', qprev: 4, qacum: 1 });
    expect(ex.detalhe).toBe('1 de 4 · 25% · faltam 3');
  });
});

describe('buildMedicaoResumo — acumulado aprovado por servico', () => {
  it('parcial usa so o aprovado; pendente nao fecha o servico', () => {
    const db = baseDB();
    db.medicao.push({ semana: '2026-12-23', obra: 'OB1', etapa: 'Revestimentos', servico: 'Pisos', serviceId: 'svc-piso', qprev: 10, qreal: 8, unid: 'm²', vtotal: 800, aprovacao: 'Pendente', equipe: 'Walter' });
    const resumo = buildMedicaoResumo(db, 'OB1');
    const piso = resumo.servicos.find((s) => s.desc === 'Pisos');
    expect(piso.qacum).toBe(10);
    expect(piso.qacumAprovado).toBe(2);
    expect(piso.aprovacaoExibicao.rotulo).toBe('Aprovada parcial');
    const parede = resumo.servicos.find((s) => s.desc === 'Parede');
    expect(parede.aprovacaoExibicao.rotulo).toBe('Aprovada');
  });
});

function renderizar({ view = 'canteiro', db = baseDB() } = {}) {
  const codigo = appSrc.slice(
    appSrc.indexOf('function medicaoEsc(v) {'),
    appSrc.indexOf('window.renderMedicao = renderMedicao;') + 'window.renderMedicao = renderMedicao;'.length
  );
  const els = {};
  const mkEl = (value = '') => ({ value, textContent: '', innerHTML: '', options: [], tagName: 'DIV' });
  const el = (id, value) => { if (!(id in els)) els[id] = mkEl(value ?? ''); return els[id]; };
  el('med-filter-obra', 'OB1'); el('med-filter-etapa', ''); el('med-filter-aprovacao', '');
  el('med-filter-ini', ''); el('med-filter-fim', ''); el('med-titulo'); el('med-descricao');
  el('med-kpis'); el('med-head'); el('med-count');
  el('med-tbody').tagName = 'TBODY';
  const prevDoc = globalThis.document; const prevView = window._medView;
  globalThis.document = { getElementById: (id) => els[id] || null };
  window._medView = view; window.autoBindTableLabels = () => {};
  try {
    const fabrica = new Function('window', 'DB', 'fmt', 'safeSetInner', codigo + '\nreturn renderMedicao;');
    fabrica(window, db, fmt, safeSetInner)();
  } finally { globalThis.document = prevDoc; window._medView = prevView; }
  return els['med-tbody'].innerHTML;
}
const linha = (tbody, desc) => tbody.split('<tr class="med-row"').slice(1).find((r) => r.includes(`<b>${desc}</b>`));

describe('lista de Medicoes — selo parcial nas duas visoes', () => {
  it('canteiro: Pisos 2/10 e Aprovada parcial laranja com detalhe; Parede 50/50 e Aprovada verde', () => {
    const tbody = renderizar({ view: 'canteiro' });
    const piso = linha(tbody, 'Pisos');
    expect(piso).toContain('Aprovada parcial');
    expect(piso).toContain('badge-orange');
    expect(piso).toContain('2 de 10 m² · 20% · faltam 8 m²');
    const parede = linha(tbody, 'Parede');
    expect(parede).toContain('>Aprovada</span>');
    expect(parede).not.toContain('Aprovada parcial');
    expect(linha(tbody, 'Laje')).toContain('>Pendente</span>');
    expect(linha(tbody, 'Telha')).toContain('>Rejeitada</span>');
  });

  it('financeiro: celula Aprovado carrega o selo parcial e o saldo', () => {
    const tbody = renderizar({ view: 'financeiro' });
    const piso = linha(tbody, 'Pisos');
    expect(piso).toContain('Aprovada parcial');
    expect(piso).toContain('faltam 8 m²');
    expect(linha(tbody, 'Parede')).not.toContain('Aprovada parcial');
  });
});

describe('historico, orcamento e relatorio — mesma clareza', () => {
  it('historico do Pisos mostra parcial com fracao na linha aprovada', () => {
    const db = baseDB();
    const codigo = appSrc.slice(
      appSrc.indexOf('function medicaoEsc(v) {'),
      appSrc.indexOf('window.openMedicaoHistorico = openMedicaoHistorico;') + 'window.openMedicaoHistorico = openMedicaoHistorico;'.length
    );
    const servico = buildMedicaoResumo(db, 'OB1').servicos.find((s) => s.desc === 'Pisos');
    const panel = { style: {}, innerHTML: '', scrollIntoView: () => {} };
    const els = { 'med-historico': panel, 'med-filter-obra': { value: 'OB1' } };
    const prevDoc = globalThis.document;
    globalThis.document = { getElementById: (id) => els[id] || null };
    try {
      const fabrica = new Function('window', 'DB', 'fmt', 'fmtDate', 'safeSetInner', codigo + '\nreturn openMedicaoHistorico;');
      fabrica(window, db, fmt, fmtDate, safeSetInner)(servico.key);
    } finally { globalThis.document = prevDoc; }
    expect(panel.innerHTML).toContain('Aprovada parcial');
    expect(panel.innerHTML).toContain('2 de 10 m² · 20% · faltam 8 m²');
  });

  it('board do orcamento expoe a exibicao parcial na linha do servico', () => {
    const board = buildOrcamentoBoard(baseDB(), { obra: 'OB1' });
    const piso = board.linhas.find((l) => l.desc === 'Pisos');
    expect(piso.qacumAprovado).toBe(2);
    expect(piso.aprovacaoExibicao.rotulo).toBe('Aprovada parcial');
    const parede = board.linhas.find((l) => l.desc === 'Parede');
    expect(parede.aprovacaoExibicao.rotulo).toBe('Aprovada');
    const laje = board.linhas.find((l) => l.desc === 'Laje');
    expect(laje.aprovacaoExibicao).toBeNull(); // nada aprovado ainda
  });

  it('relatorio da obra carrega rotulo parcial por medicao', () => {
    const report = buildObraReport(baseDB(), 'OB1', {});
    const piso = report.medicoes.find((m) => m.servico === 'Pisos');
    expect(piso.aprovacao).toBe('Aprovada'); // campo cru intacto p/ calculo
    expect(piso.aprovacaoExibicao.rotulo).toBe('Aprovada parcial');
    expect(piso.aprovacaoExibicao.detalhe).toContain('faltam 8 m²');
  });
});
