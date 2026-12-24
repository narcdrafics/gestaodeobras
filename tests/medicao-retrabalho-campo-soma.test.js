// tests/medicao-retrabalho-campo-soma.test.js
// Retrabalho sempre somava 0: buildMedicaoResumo soma m.retrQtd, mas
// saveMedicao nunca gravava o campo e o modal nao tinha campo retr
// (fix/medicao-retrabalho-campo-soma).
// Agora o modal tem "Qtd. retrabalho" (md-retr-qtd), o save grava retrQtd
// (criacao e edicao) e o total do resumo soma — sem entrar em qreal,
// vtotal, qacum ou no financeiro: retrabalho e so a qtd. refeita.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildMedicaoResumo } from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');
const modal = fs.readFileSync(path.join(root, 'public/modals/modal-medicao.html'), 'utf8');

// ---- harness do saveMedicao (mesmo padrao de medicao-valpago-limite-total) ----
const codigoSave = appSrc.slice(
  appSrc.indexOf('async function saveMedicao() {'),
  appSrc.indexOf('async function editMedicao(idx) {')
);

function carregarSaveMedicao({ DB, campos = {} }) {
  const valores = {
    'md-semana': '2026-12-08',
    'md-obra': 'OB1',
    'md-orc-key': 'svc-laje',
    'md-servico': 'Laje',
    'md-qreal': '10',
    'md-edit-idx': '-1',
    'md-qprev': '100',
    'md-vunit': '50',
    'md-unid': 'm²',
    'md-obs': '',
    'md-pgto-status': 'Pendente',
    'md-valpago': '0',
    'md-retr-qtd': '',
    ...campos
  };
  const toasts = [];
  const document = {
    getElementById: (id) => (id in valores ? { value: valores[id] } : null)
  };
  const fakeWindow = {};
  const fabrica = new Function(
    'window', 'document', 'DB', 'toast', 'parseEditIdx', 'medicaoLinhaOrcamento',
    'closeModal', 'persistDB', 'renderMedicao', 'renderFinanceiro', 'renderDashboard', 'renderFotos', 'fecharModalSalvo',
    codigoSave + '\nreturn { saveMedicao };'
  );
  const api = fabrica(
    fakeWindow,
    document,
    DB,
    (msg, tipo) => toasts.push({ msg, tipo }),
    (v) => { const n = Number(v); return Number.isInteger(n) && n >= 0 ? n : -1; },
    () => null,
    () => {},
    async () => {},
    () => {},
    () => {},
    () => {},
    () => {},
    () => {}
  );
  return { saveMedicao: api.saveMedicao, toasts };
}

function dbBase(medicao = []) {
  return { obras: [{ cod: 'OB1', nome: 'Obra Um' }], medicao };
}

function dbComMedicoes(medicoes) {
  return {
    config: { nomeEmpresa: 'Construtora Alfa' },
    obras: [{ cod: 'OB1', nome: 'Residencial Alfa', status: 'Em andamento' }],
    orcamento: [
      { obra: 'OB1', etapa: 'Estrutura', desc: 'Laje', unid: 'm²', qtd: 100, vunit: 50, vtotal: 5000 }
    ],
    medicao: medicoes,
    financeiro: [],
    presenca: [],
    almocos: [],
    tarefas: [],
    compras: []
  };
}

const med = (semana, qreal, extra = {}) => ({
  semana, obra: 'OB1', etapa: 'Estrutura', servico: 'Laje',
  qprev: 100, qreal, qant: 0, qacum: qreal, vunit: 50, vtotal: qreal * 50,
  equipe: 'Equipe A', aprovacao: 'Aprovada',
  ...extra
});

describe('medicao retrabalho — campo no modal e soma', () => {
  it('(a) lancar medicao com retrabalho 2 grava retrQtd = 2 (qreal/vtotal intactos)', async () => {
    const DB = dbBase();
    const { saveMedicao } = carregarSaveMedicao({ DB, campos: { 'md-retr-qtd': '2' } });
    await saveMedicao();
    expect(DB.medicao).toHaveLength(1);
    expect(DB.medicao[0].retrQtd).toBe(2);
    expect(DB.medicao[0].qreal).toBe(10);
    expect(DB.medicao[0].vtotal).toBe(500);
    expect(DB.medicao[0].qacum).toBe(10);
  });

  it('(b) total de retrabalho soma as quantidades: 2 + 3 = 5 (sem entrar no valor medido)', () => {
    const db = dbComMedicoes([
      med('2026-11-01', 10, { retrQtd: 2 }),
      med('2026-11-02', 10, { retrQtd: 3 })
    ]);
    const r = buildMedicaoResumo(db, 'OB1');
    expect(r.totais.retrabalho).toBe(5);
    expect(r.totais.valorMedido).toBe(1000);
  });

  it('(c) sem retrabalho digitado, grava 0 e o total fica 0 como antes', async () => {
    const DB = dbBase();
    const { saveMedicao } = carregarSaveMedicao({ DB });
    await saveMedicao();
    expect(DB.medicao[0].retrQtd).toBe(0);
    const db = dbComMedicoes([
      med('2026-11-01', 10),
      med('2026-11-02', 10, { retrQtd: 0 })
    ]);
    expect(buildMedicaoResumo(db, 'OB1').totais.retrabalho).toBe(0);
  });

  it('(d) edicao atualiza o retrQtd (2 -> 5) sem duplicar o registro', async () => {
    const DB = dbBase([{
      semana: '2026-12-01', obra: 'OB1', etapa: 'Estrutura', servico: 'Laje',
      qprev: 100, qreal: 10, qant: 0, qacum: 10, vunit: 50, vtotal: 500,
      retrQtd: 2, pgtoStatus: 'Pendente', valpago: 0
    }]);
    const { saveMedicao } = carregarSaveMedicao({
      DB,
      campos: { 'md-edit-idx': '0', 'md-retr-qtd': '5' }
    });
    await saveMedicao();
    expect(DB.medicao).toHaveLength(1);
    expect(DB.medicao[0].retrQtd).toBe(5);
    expect(DB.medicao[0].vtotal).toBe(500);
  });

  it('(d2) edicao preserva o retrQtd quando o campo mantem o valor gravado', async () => {
    const DB = dbBase([{
      semana: '2026-12-01', obra: 'OB1', etapa: 'Estrutura', servico: 'Laje',
      qprev: 100, qreal: 10, qant: 0, qacum: 10, vunit: 50, vtotal: 500,
      retrQtd: 2, pgtoStatus: 'Pendente', valpago: 0
    }]);
    const { saveMedicao } = carregarSaveMedicao({
      DB,
      campos: { 'md-edit-idx': '0', 'md-retr-qtd': '2' }
    });
    await saveMedicao();
    expect(DB.medicao).toHaveLength(1);
    expect(DB.medicao[0].retrQtd).toBe(2);
  });

  it('(e) retrabalho negativo e travado em 0 no save', async () => {
    const DB = dbBase();
    const { saveMedicao } = carregarSaveMedicao({ DB, campos: { 'md-retr-qtd': '-3' } });
    await saveMedicao();
    expect(DB.medicao[0].retrQtd).toBe(0);
  });

  it('(f) modal tem o campo md-retr-qtd e editMedicao o preenche com o valor gravado', () => {
    expect(modal).toContain('id="md-retr-qtd"');
    expect(modal).toContain('Qtd. retrabalho');
    const trechoEdit = appSrc.slice(
      appSrc.indexOf('async function editMedicao(idx) {'),
      appSrc.indexOf('// ==================== CREDENCIAL DE ACESSO')
    );
    expect(trechoEdit).toContain("set('md-retr-qtd', m.retrQtd || 0);");
  });

  it('(g) syncMedicaoRetrabalho usa o campo real: trava negativo e nao quebra sem o campo', () => {
    const codigo = appSrc.slice(
      appSrc.indexOf('function syncMedicaoRetrabalho() {'),
      appSrc.indexOf('function medicaoFormDescription() {')
    );
    const fabrica = new Function('window', 'document', codigo + '\nreturn window.syncMedicaoRetrabalho;');
    // negativo -> trava em 0
    const elNeg = { value: '-3' };
    const syncNeg = fabrica({}, { getElementById: (id) => (id === 'md-retr-qtd' ? elNeg : null) });
    syncNeg();
    expect(elNeg.value).toBe('0');
    // positivo com o select (compat) -> 'Sim'
    const elPos = { value: '2' };
    const sel = { value: '' };
    const syncPos = fabrica({}, { getElementById: (id) => (id === 'md-retr-qtd' ? elPos : id === 'md-retr' ? sel : null) });
    syncPos();
    expect(elPos.value).toBe('2');
    expect(sel.value).toBe('Sim');
    // sem o campo no DOM -> nao lanca erro
    const syncSemCampo = fabrica({}, { getElementById: () => null });
    expect(() => syncSemCampo()).not.toThrow();
  });

  it('(h) o total de retrabalho aparece no KPI de Medicoes (ligacao do fluxo)', () => {
    expect(appSrc).toContain('Retrabalho no período');
    expect(appSrc).toContain('t.retrabalho');
  });
});
