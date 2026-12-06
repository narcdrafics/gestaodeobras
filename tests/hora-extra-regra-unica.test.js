// tests/hora-extra-regra-unica.test.js
// Regra única de custo de presença (fix/hora-extra-meio-periodo-regra-unica):
// form automático, form manual, financeiro e normalização usam a mesma fórmula.
// Casos da auditoria: diária R$ 160, 4h + 2h extras → R$ 220 em todos os
// caminhos; Jeynan 8h + 2h, diária R$ 70 → R$ 96,25; hnorm 0 + extras → só extras.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { calcCustoPresenca, getPresencaCusto, parseMoney, formatMoneyBR } from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');

function sliceFn(startMarker, endMarker) {
  const start = appSrc.indexOf(startMarker);
  const end = appSrc.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error(`trecho não encontrado: ${startMarker}`);
  return appSrc.slice(start, end);
}

const codigoForm = sliceFn('function calcPresenca() {', '// calcAvanco, calcMovTotal');
const codigoNormalizacao = sliceFn('function normalizarTotalPresenca(p) {', 'function renderPresenca() {');

function carregarForm({ campos = {}, trabalhadores = [] } = {}) {
  const valores = {
    'pr-entrada': '07:00',
    'pr-saida': '17:00',
    'pr-presenca': 'Presente',
    'pr-trab': 'T1',
    'pr-hnorm': '8',
    'pr-hextra': '0',
    'pr-diaria': '160',
    'pr-total': '0',
    ...campos,
  };
  const elementos = {};
  const document = {
    getElementById: (id) => {
      if (!(id in elementos)) elementos[id] = { value: valores[id] ?? '' };
      return elementos[id];
    },
  };
  const DB = { trabalhadores };
  const fakeWindow = { DB };
  const fabrica = new Function(
    'document', 'window', 'DB', 'calcCustoPresenca', 'parseMoney', 'formatMoneyBR',
    codigoForm + '\nreturn { calcPresenca, calcTotalManual };'
  );
  const api = fabrica(document, fakeWindow, DB, calcCustoPresenca, parseMoney, formatMoneyBR);
  return { ...api, campos: elementos };
}

function carregarNormalizacao() {
  const fabrica = new Function(
    'calcCustoPresenca',
    codigoNormalizacao + '\nreturn { normalizarTotalPresenca };'
  );
  return fabrica(calcCustoPresenca).normalizarTotalPresenca;
}

const trabCLT = [{ cod: 'T1', nome: 'Ana', funcao: 'Pedreira', vinculo: 'CLT', diaria: 160 }];
const trabInformal = [{ cod: 'T2', nome: 'Beto', funcao: 'Servente', vinculo: 'Informal', diaria: 160 }];

describe('calcCustoPresenca (regra única)', () => {
  it('(a) diária 160, 4h normais + 2h extras → R$ 220', () => {
    expect(calcCustoPresenca({ diaria: 160, presenca: 'Presente', hnorm: 4, hextra: 2 })).toBe(220);
  });
  it('(b) Jeynan: 8h + 2h, diária 70 → R$ 96,25', () => {
    expect(calcCustoPresenca({ diaria: 70, presenca: 'Presente', hnorm: 8, hextra: 2 })).toBe(96.25);
  });
  it('(c) hnorm 0 + 2h extras, diária 160 → R$ 60 (só as extras)', () => {
    expect(calcCustoPresenca({ diaria: 160, presenca: 'Presente', hnorm: 0, hextra: 2 })).toBe(60);
  });
  it('(d) meio período, diária 160 → R$ 80 de base', () => {
    expect(calcCustoPresenca({ diaria: 160, presenca: 'Meio período', hnorm: 4, hextra: 0 })).toBe(80);
    expect(calcCustoPresenca({ diaria: 160, presenca: 'Meio período', hnorm: 0, hextra: 0 })).toBe(80);
    expect(calcCustoPresenca({ diaria: 160, presenca: 'Meio período', hnorm: 4, hextra: 2 })).toBe(140);
  });
  it('Falta → 0 mesmo com diária e horas', () => {
    expect(calcCustoPresenca({ diaria: 160, presenca: 'Falta', hnorm: 8, hextra: 2 })).toBe(0);
  });
  it('sem horas e sem extras → 0 (Presente) e sem diária → 0', () => {
    expect(calcCustoPresenca({ diaria: 160, presenca: 'Presente', hnorm: 0, hextra: 0 })).toBe(0);
    expect(calcCustoPresenca({ diaria: 0, presenca: 'Presente', hnorm: 8, hextra: 2 })).toBe(0);
  });
  it('Informal não tem hora extra', () => {
    expect(calcCustoPresenca({ diaria: 160, presenca: 'Presente', hnorm: 8, hextra: 2, isInformal: true })).toBe(160);
  });
});

describe('getPresencaCusto (financeiro) — mesma regra', () => {
  it('(a) sem total gravado: 160, 4h + 2h → R$ 220', () => {
    expect(getPresencaCusto({ presenca: 'Presente', diaria: 160, hnorm: 4, hextra: 2 })).toBe(220);
  });
  it('(b) Jeynan sem total gravado → R$ 96,25', () => {
    expect(getPresencaCusto({ presenca: 'Presente', diaria: 70, hnorm: 8, hextra: 2 })).toBe(96.25);
  });
  it('(c) hnorm 0 + 2h extras → R$ 60', () => {
    expect(getPresencaCusto({ presenca: 'Presente', diaria: 160, hnorm: 0, hextra: 2 })).toBe(60);
  });
  it('total gravado continua vencendo (override manual preservado)', () => {
    expect(getPresencaCusto({ presenca: 'Presente', diaria: 160, hnorm: 4, hextra: 2, total: 250 })).toBe(250);
  });
  it('meio período sem hnorm gravado → diária/2 (sem regressão de legado)', () => {
    expect(getPresencaCusto({ presenca: 'Meio período', diaria: 200 })).toBe(100);
  });
  it('Falta com total gravado → 0', () => {
    expect(getPresencaCusto({ presenca: 'Falta', total: 180 })).toBe(0);
  });
});

describe('calcPresenca (form automático)', () => {
  it('(e) trocar a saída preserva as extras digitadas', () => {
    const f = carregarForm({
      trabalhadores: trabCLT,
      campos: { 'pr-entrada': '07:00', 'pr-saida': '13:00', 'pr-hextra': '2', 'pr-diaria': '160' },
    });
    f.calcPresenca();
    expect(f.campos['pr-hnorm'].value).toBe('6.0');
    expect(f.campos['pr-hextra'].value).toBe('2.0');
    expect(f.campos['pr-total'].value).toBe('220,00');
  });
  it('Jeynan: 07:00–17:00 + 2h extras, diária 70 → R$ 96,25', () => {
    const f = carregarForm({
      trabalhadores: trabCLT,
      campos: { 'pr-hextra': '2', 'pr-diaria': '70' },
    });
    f.calcPresenca();
    expect(f.campos['pr-hnorm'].value).toBe('8.0');
    expect(f.campos['pr-hextra'].value).toBe('2.0');
    expect(f.campos['pr-total'].value).toBe('96,25');
  });
  it('meio período com extra digitada soma a extra à base', () => {
    const f = carregarForm({
      trabalhadores: trabCLT,
      campos: { 'pr-presenca': 'Meio período', 'pr-hextra': '2', 'pr-diaria': '160' },
    });
    f.calcPresenca();
    expect(f.campos['pr-hnorm'].value).toBe('4.0');
    expect(f.campos['pr-hextra'].value).toBe('2.0');
    expect(f.campos['pr-total'].value).toBe('140,00');
  });
  it('Falta zera total, hnorm e hextra', () => {
    const f = carregarForm({
      trabalhadores: trabCLT,
      campos: { 'pr-presenca': 'Falta', 'pr-hextra': '2', 'pr-total': '220' },
    });
    f.calcPresenca();
    expect(f.campos['pr-total'].value).toBe('0,00');
    expect(f.campos['pr-hnorm'].value).toBe(0);
    expect(f.campos['pr-hextra'].value).toBe(0);
  });
  it('Informal: extra zerada e total é a diária cheia', () => {
    const f = carregarForm({
      trabalhadores: trabInformal,
      campos: { 'pr-trab': 'T2', 'pr-hextra': '2', 'pr-diaria': '160' },
    });
    f.calcPresenca();
    expect(f.campos['pr-hextra'].value).toBe('0.0');
    expect(f.campos['pr-total'].value).toBe('160,00');
  });
});

describe('calcTotalManual (form manual)', () => {
  it('(a) 4h + 2h, diária 160 → R$ 220,00', () => {
    const f = carregarForm({
      trabalhadores: trabCLT,
      campos: { 'pr-hnorm': '4', 'pr-hextra': '2', 'pr-diaria': '160' },
    });
    f.calcTotalManual();
    expect(f.campos['pr-total'].value).toBe('220,00');
  });
  it('(c) hnorm 0 + 2h extras → R$ 60,00', () => {
    const f = carregarForm({
      trabalhadores: trabCLT,
      campos: { 'pr-hnorm': '0', 'pr-hextra': '2', 'pr-diaria': '160' },
    });
    f.calcTotalManual();
    expect(f.campos['pr-total'].value).toBe('60,00');
  });
  it('(d) meio período → R$ 80,00', () => {
    const f = carregarForm({
      trabalhadores: trabCLT,
      campos: { 'pr-presenca': 'Meio período', 'pr-hnorm': '4', 'pr-hextra': '0', 'pr-diaria': '160' },
    });
    f.calcTotalManual();
    expect(f.campos['pr-total'].value).toBe('80,00');
  });
  it('Informal: extra digitada é zerada', () => {
    const f = carregarForm({
      trabalhadores: trabInformal,
      campos: { 'pr-trab': 'T2', 'pr-hnorm': '8', 'pr-hextra': '2', 'pr-diaria': '160' },
    });
    f.calcTotalManual();
    expect(f.campos['pr-hextra'].value).toBe('0.0');
    expect(f.campos['pr-total'].value).toBe('160,00');
  });
});

describe('normalizarTotalPresenca', () => {
  it('(a) registro sem total: 160, 4h + 2h → 220', () => {
    const normalizar = carregarNormalizacao();
    const p = { data: '2026-12-07', presenca: 'Presente', diaria: 160, hnorm: 4, hextra: 2, total: 0 };
    normalizar(p);
    expect(p.total).toBe(220);
  });
  it('(b) Jeynan sem total → 96,25', () => {
    const normalizar = carregarNormalizacao();
    const p = { data: '2026-12-07', presenca: 'Presente', diaria: 70, hnorm: 8, hextra: 2, total: 0 };
    normalizar(p);
    expect(p.total).toBe(96.25);
  });
  it('registro com total gravado não muda', () => {
    const normalizar = carregarNormalizacao();
    const p = { data: '2026-12-07', presenca: 'Presente', diaria: 160, hnorm: 4, hextra: 2, total: 250 };
    normalizar(p);
    expect(p.total).toBe(250);
  });
  it('meio período sem total → 80', () => {
    const normalizar = carregarNormalizacao();
    const p = { data: '2026-12-07', presenca: 'Meio período', diaria: 160, hnorm: 4, hextra: 0, total: 0 };
    normalizar(p);
    expect(p.total).toBe(80);
  });
  it('Falta não é normalizada', () => {
    const normalizar = carregarNormalizacao();
    const p = { data: '2026-12-07', presenca: 'Falta', diaria: 160, hnorm: 0, hextra: 0, total: 0 };
    normalizar(p);
    expect(p.total).toBe(0);
  });
});
