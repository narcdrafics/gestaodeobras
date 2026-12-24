// tests/medicao-valpago-limite-total.test.js
// Medição parcial: o valpago gravado não pode exceder o total da medição
// (fix/medicao-valpago-limite-total).
// Antes, saveMedicao gravava o valor digitado sem teto: total R$ 400, Parcial,
// pago R$ 500 → valpago 500 no registro, embora o Financeiro já travasse a
// exibição com Math.min(valpago, total). O teto agora é na origem, no save.
// O almoço (saveAlmoco) tem o mesmo padrão, mas é outro item (nº 14) e não
// foi tocado aqui.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseMoney, formatMoneyBR } from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');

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
    'md-qreal': '8',
    'md-edit-idx': '-1',
    'md-qprev': '100',
    'md-vunit': '50',
    'md-unid': 'm²',
    'md-obs': '',
    'md-pgto-status': 'Parcial',
    'md-valpago': '150',
    ...campos
  };
  const toasts = [];
  const document = {
    getElementById: (id) => (id in valores ? { value: valores[id] } : null)
  };
  const fakeWindow = {};
  const fabrica = new Function(
    'window', 'document', 'DB', 'toast', 'parseEditIdx', 'medicaoLinhaOrcamento',
    'closeModal', 'persistDB', 'renderMedicao', 'renderFinanceiro', 'renderDashboard', 'renderFotos', 'parseMoney', 'formatMoneyBR', 'fecharModalSalvo',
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
    parseMoney,
    formatMoneyBR,
    () => {}
  );
  return { saveMedicao: api.saveMedicao, toasts };
}

function dbBase(medicao = []) {
  return { obras: [{ cod: 'OB1', nome: 'Obra Um' }], medicao };
}

describe('saveMedicao — teto do valpago parcial no total', () => {
  it('(a) caso da auditoria: total R$ 400, Parcial, pago R$ 500 → gravado R$ 400', async () => {
    const DB = dbBase();
    const { saveMedicao } = carregarSaveMedicao({ DB, campos: { 'md-valpago': '500' } });
    await saveMedicao();
    expect(DB.medicao).toHaveLength(1);
    expect(DB.medicao[0].vtotal).toBe(400);
    expect(DB.medicao[0].valpago).toBe(400);
    expect(DB.medicao[0].pgtoStatus).toBe('Parcial');
  });

  it('(b) pago abaixo do total (R$ 150) → gravado R$ 150, sem alteração', async () => {
    const DB = dbBase();
    const { saveMedicao } = carregarSaveMedicao({ DB, campos: { 'md-valpago': '150' } });
    await saveMedicao();
    expect(DB.medicao[0].vtotal).toBe(400);
    expect(DB.medicao[0].valpago).toBe(150);
  });

  it('(c) pago igual ao total (R$ 400) → gravado o total', async () => {
    const DB = dbBase();
    const { saveMedicao } = carregarSaveMedicao({ DB, campos: { 'md-valpago': '400' } });
    await saveMedicao();
    expect(DB.medicao[0].valpago).toBe(400);
  });

  it('(d) status Pago continua com valpago = total', async () => {
    const DB = dbBase();
    const { saveMedicao } = carregarSaveMedicao({ DB, campos: { 'md-pgto-status': 'Pago', 'md-valpago': '0' } });
    await saveMedicao();
    expect(DB.medicao[0].pgtoStatus).toBe('Pago');
    expect(DB.medicao[0].valpago).toBe(400);
  });

  it('(e) edição de medição parcial com valor acima do total também respeita o teto', async () => {
    const DB = dbBase([{
      semana: '2026-12-01', obra: 'OB1', etapa: '', servico: 'Laje',
      qprev: 100, qreal: 8, vunit: 50, vtotal: 400,
      pgtoStatus: 'Parcial', valpago: 150
    }]);
    const { saveMedicao } = carregarSaveMedicao({
      DB,
      campos: { 'md-edit-idx': '0', 'md-valpago': '500' }
    });
    await saveMedicao();
    expect(DB.medicao).toHaveLength(1);
    expect(DB.medicao[0].valpago).toBe(400);
    expect(DB.medicao[0].vtotal).toBe(400);
  });

  it('(f) Pendente continua zerando o valpago', async () => {
    const DB = dbBase();
    const { saveMedicao } = carregarSaveMedicao({ DB, campos: { 'md-pgto-status': 'Pendente', 'md-valpago': '500' } });
    await saveMedicao();
    expect(DB.medicao[0].valpago).toBe(0);
  });

  it('o teto vive em saveMedicao e o saveAlmoco não foi tocado', () => {
    const trechoSave = appSrc.slice(
      appSrc.indexOf('async function saveMedicao() {'),
      appSrc.indexOf('async function editMedicao(idx) {')
    );
    expect(trechoSave).toContain("else if (statusPgto === 'Parcial') valPago = Math.min(valPago, qreal * vunit);");
    const trechoAlmoco = appSrc.slice(
      appSrc.indexOf('async function saveAlmoco('),
      appSrc.indexOf('async function editAlmoco(')
    );
    expect(trechoAlmoco).not.toContain('Math.min(valPago');
  });
});
