// tests/presenca-massa.test.js
// Presença em massa: atualiza registro existente do mesmo trabalhador/data
// em vez de pular; cria quando não existe; modo individual segue via editIdx.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { calcCustoPresenca } from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');
const codigo = appSrc.slice(
  appSrc.indexOf('async function savePresenca('),
  appSrc.indexOf('// Helpers para Presença em Massa')
);

function carregarSavePresenca({ DB, modo, checks = [], editIdx = '-1', trab = '', campos = {} }) {
  const valores = {
    'pr-data': '2026-12-07',
    'pr-obra': 'OB1',
    'pr-edit-idx': editIdx,
    'pr-trab': trab,
    'pr-frente': 'Frente A',
    'pr-entrada': '08:00',
    'pr-saida': '17:00',
    'pr-hnorm': '8',
    'pr-hextra': '0',
    'pr-presenca': 'Presente',
    'pr-obs': '',
    'pr-diaria': '100',
    'pr-total': '100',
    'pr-pgto-status': 'Pendente',
    'pr-valpago': '0',
    'pr-lancador': 'Lançador',
    'pr-funcao': 'Servente',
    ...campos
  };
  const toasts = [];
  const document = {
    querySelector: (sel) => (sel.includes('pr-modo') ? { value: modo } : null),
    querySelectorAll: (sel) => (sel === '.pr-massa-check:checked' ? checks.map(v => ({ value: v })) : []),
    getElementById: (id) => (id in valores ? { value: valores[id] } : null)
  };
  const fakeWindow = { trabNaObra: () => true };
  const fabrica = new Function(
    'window', 'document', 'DB', 'toast', 'fmtDate', 'persistDB', 'obraNoEscopoAtual',
    'codigosObraSimples', 'parseEditIdx', 'closeModal', 'renderPresenca', 'renderFinanceiro',
    'renderDashboard', 'calcCustoPresenca', 'fecharModalSalvo',
    codigo + '\nreturn { savePresenca };'
  );
  const api = fabrica(
    fakeWindow,
    document,
    DB,
    (msg, tipo) => toasts.push({ msg, tipo }),
    (d) => String(d),
    async () => {},
    () => true,
    (obras) => String(obras || '').split(',').map(s => s.trim()).filter(Boolean),
    (v) => {
      const n = Number(v);
      return Number.isInteger(n) && n >= 0 ? n : -1;
    },
    () => {},
    () => {},
    () => {},
    () => {},
    calcCustoPresenca,
    () => {}
  );
  return { savePresenca: api.savePresenca, toasts };
}

function dbBase(presenca = []) {
  return {
    obras: [{ cod: 'OB1', nome: 'Obra Um' }],
    trabalhadores: [
      { cod: 'T1', nome: 'Ana', funcao: 'Pedreira', vinculo: 'CLT', equipe: 'E1', diaria: 120, obras: 'OB1' },
      { cod: 'T2', nome: 'Beto', funcao: 'Servente', vinculo: 'CLT', equipe: 'E2', diaria: 100, obras: 'OB1' }
    ],
    presenca,
    financeiro: []
  };
}

const novosCampos = {
  'pr-entrada': '09:00',
  'pr-saida': '18:00',
  'pr-hnorm': '9',
  'pr-hextra': '1',
  'pr-presenca': 'Presente',
  'pr-total': '150',
  'pr-diaria': '120',
  'pr-pgto-status': 'Pago',
  'pr-valpago': '150',
  'pr-obs': 'Atualizado',
  'pr-frente': 'Frente B',
  'pr-lancador': 'Novo Lançador'
};

describe('lançamento de presença em massa', () => {
  it('atualiza o registro existente do trabalhador na mesma data, sem duplicar', async () => {
    const DB = dbBase([{
      data: '2026-12-07',
      obra: 'OB1',
      trab: 'T1',
      nome: 'Ana',
      entrada: '07:00',
      saida: '16:00',
      hnorm: 8,
      hextra: 0,
      presenca: 'Presente',
      total: 100,
      diaria: 100,
      pgtoStatus: 'Pendente',
      valpago: 0,
      obs: 'Antigo',
      frente: 'Frente A',
      lancador: 'Lançador Antigo'
    }]);
    const { savePresenca, toasts } = carregarSavePresenca({
      DB, modo: 'massa', checks: ['T1'], campos: novosCampos
    });

    await savePresenca();

    expect(DB.presenca).toHaveLength(1);
    const p = DB.presenca[0];
    expect(p.trab).toBe('T1');
    expect(p.entrada).toBe('09:00');
    expect(p.saida).toBe('18:00');
    expect(p.hnorm).toBe(9);
    expect(p.hextra).toBe(1);
    expect(p.presenca).toBe('Presente');
    // Massa: total calculado com a diária dela (120 + 1h extra a 22,50), não o pr-total único (150).
    expect(p.total).toBe(142.5);
    expect(p.diaria).toBe(120);
    expect(p.pgtoStatus).toBe('Pago');
    // Pago = total calculado por trabalhador (R$ 142,50), não o digitado (R$ 150)
    // — regra única de valpago por status (fix/valpago-segue-status).
    expect(p.valpago).toBe(142.5);
    expect(p.obs).toBe('Atualizado');
    expect(p.frente).toBe('Frente B');
    expect(p.lancador).toBe('Novo Lançador');
    expect(toasts.some(t => t.tipo === 'error' && t.msg.includes('Já existe registro'))).toBe(false);
  });

  it('cria registro novo quando o trabalhador ainda não tem presença na data', async () => {
    const DB = dbBase();
    const { savePresenca } = carregarSavePresenca({
      DB, modo: 'massa', checks: ['T2'], campos: novosCampos
    });

    await savePresenca();

    expect(DB.presenca).toHaveLength(1);
    const p = DB.presenca[0];
    expect(p.trab).toBe('T2');
    expect(p.nome).toBe('Beto');
    expect(p.entrada).toBe('09:00');
    expect(p.saida).toBe('18:00');
    expect(p.hnorm).toBe(9);
    // Massa: total calculado com a diária dele (100 + 1h extra a 18,75), não o pr-total único (150).
    expect(p.total).toBe(118.75);
    expect(p.pgtoStatus).toBe('Pago');
    expect(p.obs).toBe('Atualizado');
  });

  it('modo individual continua atualizando pelo editIdx', async () => {
    const DB = dbBase([{
      data: '2026-12-07',
      obra: 'OB1',
      trab: 'T1',
      nome: 'Ana',
      entrada: '07:00',
      saida: '16:00',
      hnorm: 8,
      hextra: 0,
      presenca: 'Presente',
      total: 100,
      diaria: 100,
      pgtoStatus: 'Pendente',
      valpago: 0,
      obs: 'Antigo',
      frente: 'Frente A',
      lancador: 'Lançador Antigo'
    }]);
    const { savePresenca } = carregarSavePresenca({
      DB, modo: 'individual', editIdx: '0', trab: 'T1', campos: novosCampos
    });

    await savePresenca();

    expect(DB.presenca).toHaveLength(1);
    const p = DB.presenca[0];
    expect(p.entrada).toBe('09:00');
    expect(p.saida).toBe('18:00');
    expect(p.total).toBe(150);
    expect(p.pgtoStatus).toBe('Pago');
    expect(p.obs).toBe('Atualizado');
  });
});
