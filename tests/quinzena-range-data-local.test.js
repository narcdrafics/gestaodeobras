// tests/quinzena-range-data-local.test.js
// Fechamento de quinzena/mês (lote de pagamento): o range deve ser construído
// a partir dos componentes LOCAIS da data, sem passar por toISOString()/UTC.
//
// Antes, `getQuinzenaRange` montava ini/fim com `new Date(hoje)` (hora atual)
// e formatava com `toISOString().split('T')[0]`. Como toISOString converte
// para UTC, depois das ~21h em UTC-3 o dia local já é o dia seguinte em UTC:
// fechar a quinzena 01–15 às 22h devolvia fim 16 (e ini 02). O fechamento
// incluía 1 dia a mais. `getMesRange` usava o mesmo padrão (construído à
// meia-noite local, o que era certo em UTC-3 mas voltava 1 dia em fusos
// positivos) e `changeLotePeriodoCustom` tinha o mesmo bug nas datas
// customizadas do lote.
//
// O fuso do processo é fixado em America/Sao_Paulo no topo do arquivo: o bug
// só aparece em fusos negativos. O valor original é restaurado no fim para
// não vazar para outros arquivos de teste.
const TZ_ORIGINAL = process.env.TZ;
process.env.TZ = 'America/Sao_Paulo';

import { describe, it, expect, vi, afterEach, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');

// dataLocalISO + getSemanaRange + getQuinzenaRange + getMesRange
const codigoRanges = appSrc.slice(
  appSrc.indexOf('function dataLocalISO(d) {'),
  appSrc.indexOf('window.prepareLotePgto = async function')
);
const { getQuinzenaRange, getMesRange } = new Function(
  codigoRanges + '\nreturn { getQuinzenaRange: window.getQuinzenaRange, getMesRange: window.getMesRange };'
)();

// changeLotePeriodoCustom (mesmo fluxo: datas customizadas do lote).
// Avaliado à parte, então o helper dataLocalISO vai junto no mesmo eval.
const helperDataLocal = appSrc.slice(
  appSrc.indexOf('function dataLocalISO(d) {'),
  appSrc.indexOf('window.getSemanaRange = function () {')
);
const codigoCustom = appSrc.slice(
  appSrc.indexOf('window.changeLotePeriodoCustom = function (el) {'),
  appSrc.indexOf('window.applyCustomLotePeriod = function () {')
);
new Function(helperDataLocal + '\n' + codigoCustom + '\nreturn window.changeLotePeriodoCustom;')();
const changeLotePeriodoCustom = window.changeLotePeriodoCustom;

// Congela o "agora" num dia/hora locais (mês 0-based).
function congelar(ano, mes0, dia, hora) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(ano, mes0, dia, hora, 0, 0));
}

afterEach(() => { vi.useRealTimers(); });
afterAll(() => {
  if (TZ_ORIGINAL === undefined) delete process.env.TZ;
  else process.env.TZ = TZ_ORIGINAL;
});

describe('quinzena/mês com data local (sem toISOString/UTC)', () => {
  it('(a) caso da auditoria: fechar 01–15 às 22h inclui só 01–15, sem o dia 16', () => {
    congelar(2026, 11, 15, 22);
    expect(getQuinzenaRange()).toEqual({ ini: '2026-12-01', fim: '2026-12-15' });
  });

  it('(b) fechar às 10h dá o mesmo range (comportamento de dia inalterado)', () => {
    congelar(2026, 11, 15, 10);
    expect(getQuinzenaRange()).toEqual({ ini: '2026-12-01', fim: '2026-12-15' });
  });

  it('(c) segunda quinzena 16–31 às 22h não puxa o dia 01 do mês seguinte', () => {
    congelar(2026, 11, 20, 22);
    expect(getQuinzenaRange()).toEqual({ ini: '2026-12-16', fim: '2026-12-31' });
  });

  it('limite: dia 16 às 22h já é segunda quinzena', () => {
    congelar(2026, 11, 16, 22);
    expect(getQuinzenaRange()).toEqual({ ini: '2026-12-16', fim: '2026-12-31' });
  });

  it('(d) mês 01–31 às 22h não puxa o dia 01 seguinte', () => {
    congelar(2026, 11, 15, 22);
    expect(getMesRange()).toEqual({ ini: '2026-12-01', fim: '2026-12-31' });
  });

  it('(d2) mês em fuso positivo (Sydney, UTC+11): fim continua 31, não volta para 30', () => {
    process.env.TZ = 'Australia/Sydney';
    try {
      congelar(2026, 11, 15, 22);
      expect(getMesRange()).toEqual({ ini: '2026-12-01', fim: '2026-12-31' });
      expect(getQuinzenaRange()).toEqual({ ini: '2026-12-01', fim: '2026-12-15' });
    } finally {
      process.env.TZ = 'America/Sao_Paulo';
    }
  });

  it('datas customizadas do lote às 22h: 7 dias atrás até hoje, sem deslocar 1 dia', () => {
    congelar(2026, 11, 15, 22);
    const els = {};
    const mkEl = () => ({ value: '', style: { display: '' } });
    const documentStub = { getElementById: (id) => (els[id] ||= mkEl()) };
    const prevDoc = globalThis.document;
    globalThis.document = documentStub;
    try {
      changeLotePeriodoCustom({ value: 'custom' });
      expect(els['lote-data-ini'].value).toBe('2026-12-08');
      expect(els['lote-data-fim'].value).toBe('2026-12-15');
    } finally {
      globalThis.document = prevDoc;
    }
  });
});
