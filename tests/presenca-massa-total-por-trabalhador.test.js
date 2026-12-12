// tests/presenca-massa-total-por-trabalhador.test.js
// Presença em massa: o total é calculado por trabalhador, com a diária dele
// (regra única, calcCustoPresenca) — o pr-total único do formulário não é
// aplicado a todos (fix/presenca-massa-total-por-trabalhador).
// Casos da auditoria: Valdenir R$ 70 + Vicente R$ 120, pr-total 70 → 70 e 120.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { calcCustoPresenca } from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');

const codigoSave = appSrc.slice(
  appSrc.indexOf('async function savePresenca('),
  appSrc.indexOf('// Helpers para Presença em Massa')
);
const codigoToggle = appSrc.slice(
  appSrc.indexOf('function togglePresencaModo() {'),
  appSrc.indexOf('function selectAllTrabs')
);

function carregarSavePresenca({ DB, modo, checks = [], editIdx = '-1', trab = '', campos = {} }) {
  const valores = {
    'pr-data': '2026-12-07',
    'pr-obra': 'OB1',
    'pr-edit-idx': editIdx,
    'pr-trab': trab,
    'pr-frente': 'Frente A',
    'pr-entrada': '07:00',
    'pr-saida': '17:00',
    'pr-hnorm': '8',
    'pr-hextra': '0',
    'pr-presenca': 'Presente',
    'pr-obs': '',
    'pr-diaria': '70',
    'pr-total': '70',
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
    codigoSave + '\nreturn { savePresenca };'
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

function carregarToggle(modo) {
  const els = {};
  const mk = (id) => {
    if (!els[id]) els[id] = { style: {}, value: '', disabled: false, placeholder: '' };
    return els[id];
  };
  mk('pr-total').value = '150';
  mk('pr-diaria').value = '120';
  const chamadas = [];
  const document = {
    querySelector: (sel) => (sel.includes('pr-modo') ? { value: modo } : null),
    getElementById: (id) => mk(id),
  };
  const fabrica = new Function(
    'document', 'filterTrabByObra', 'fillTrabInfo',
    codigoToggle + '\nreturn { togglePresencaModo };'
  );
  const api = fabrica(
    document,
    () => chamadas.push('filterTrabByObra'),
    () => chamadas.push('fillTrabInfo')
  );
  return { togglePresencaModo: api.togglePresencaModo, els, chamadas };
}

function dbBase(trabalhadores, presenca = []) {
  return {
    obras: [{ cod: 'OB1', nome: 'Obra Um' }],
    trabalhadores,
    presenca,
    financeiro: []
  };
}

const valdenir = { cod: 'V1', nome: 'Valdenir', funcao: 'Servente', vinculo: 'CLT', equipe: 'E1', diaria: 70, obras: 'OB1' };
const vicente = { cod: 'V2', nome: 'Vicente', funcao: 'Pedreiro', vinculo: 'CLT', equipe: 'E1', diaria: 120, obras: 'OB1' };
const ana = { cod: 'T1', nome: 'Ana', funcao: 'Pedreira', vinculo: 'CLT', equipe: 'E1', diaria: 120, obras: 'OB1' };

describe('presença em massa: total por trabalhador', () => {
  it('caso da auditoria: Valdenir 70 + Vicente 120, pr-total 70 → 70 e 120', async () => {
    const DB = dbBase([valdenir, vicente]);
    const { savePresenca } = carregarSavePresenca({ DB, modo: 'massa', checks: ['V1', 'V2'] });

    await savePresenca();

    expect(DB.presenca).toHaveLength(2);
    const porTrab = Object.fromEntries(DB.presenca.map(p => [p.trab, p]));
    expect(porTrab.V1.total).toBe(70);
    expect(porTrab.V1.diaria).toBe(70);
    expect(porTrab.V2.total).toBe(120);
    expect(porTrab.V2.diaria).toBe(120);
  });

  it('massa com todos na mesma diária → todos com o mesmo total correto', async () => {
    const a = { ...valdenir, cod: 'A1', nome: 'A', diaria: 100 };
    const b = { ...vicente, cod: 'A2', nome: 'B', diaria: 100 };
    const DB = dbBase([a, b]);
    const { savePresenca } = carregarSavePresenca({ DB, modo: 'massa', checks: ['A1', 'A2'] });

    await savePresenca();

    expect(DB.presenca.map(p => p.total)).toEqual([100, 100]);
  });

  it('massa com extras: extra calculada por trabalhador com a própria diária', async () => {
    const DB = dbBase([valdenir, vicente]);
    const { savePresenca } = carregarSavePresenca({
      DB, modo: 'massa', checks: ['V1', 'V2'], campos: { 'pr-hextra': '2' }
    });

    await savePresenca();

    const porTrab = Object.fromEntries(DB.presenca.map(p => [p.trab, p]));
    // Valdenir: 70 + 2*(70/8)*1,5 = 96,25; Vicente: 120 + 2*(120/8)*1,5 = 165.
    expect(porTrab.V1.total).toBe(96.25);
    expect(porTrab.V2.total).toBe(165);
  });

  it('massa em meio período: diária/2 de cada um', async () => {
    const DB = dbBase([valdenir, vicente]);
    const { savePresenca } = carregarSavePresenca({
      DB, modo: 'massa', checks: ['V1', 'V2'], campos: { 'pr-presenca': 'Meio período' }
    });

    await savePresenca();

    const porTrab = Object.fromEntries(DB.presenca.map(p => [p.trab, p]));
    expect(porTrab.V1.total).toBe(35);
    expect(porTrab.V2.total).toBe(60);
  });

  it('massa com falta: total 0 para todos', async () => {
    const DB = dbBase([valdenir, vicente]);
    const { savePresenca } = carregarSavePresenca({
      DB, modo: 'massa', checks: ['V1', 'V2'], campos: { 'pr-presenca': 'Falta' }
    });

    await savePresenca();

    expect(DB.presenca.map(p => p.total)).toEqual([0, 0]);
  });

  it('massa com informal: diária cheia sem extra mesmo com hextra digitada', async () => {
    const vicenteInformal = { ...vicente, vinculo: 'Informal' };
    const DB = dbBase([valdenir, vicenteInformal]);
    const { savePresenca } = carregarSavePresenca({
      DB, modo: 'massa', checks: ['V1', 'V2'], campos: { 'pr-hextra': '2' }
    });

    await savePresenca();

    const porTrab = Object.fromEntries(DB.presenca.map(p => [p.trab, p]));
    expect(porTrab.V1.total).toBe(96.25);
    expect(porTrab.V2.total).toBe(120);
  });

  it('individual com pr-total digitado: override preservado', async () => {
    const DB = dbBase([ana]);
    const { savePresenca } = carregarSavePresenca({
      DB, modo: 'individual', trab: 'T1', campos: { 'pr-total': '150' }
    });

    await savePresenca();

    expect(DB.presenca).toHaveLength(1);
    expect(DB.presenca[0].total).toBe(150);
  });

  it('individual sem pr-total: calcula pela regra única', async () => {
    const DB = dbBase([ana]);
    const { savePresenca } = carregarSavePresenca({
      DB, modo: 'individual', trab: 'T1', campos: { 'pr-total': '' }
    });

    await savePresenca();

    expect(DB.presenca).toHaveLength(1);
    expect(DB.presenca[0].total).toBe(120);
  });

  it('individual meio período com extras e sem total digitado: base + extras', async () => {
    const DB = dbBase([ana]);
    const { savePresenca } = carregarSavePresenca({
      DB, modo: 'individual', trab: 'T1',
      campos: { 'pr-presenca': 'Meio período', 'pr-hnorm': '4', 'pr-hextra': '2', 'pr-total': '' }
    });

    await savePresenca();

    // Ana: 120/2 + 2*(120/8)*1,5 = 60 + 45 = 105.
    expect(DB.presenca[0].total).toBe(105);
  });
});

describe('togglePresencaModo: campo de total em massa', () => {
  it('em massa desabilita e limpa o pr-total (calculado por trabalhador)', () => {
    const { togglePresencaModo, els, chamadas } = carregarToggle('massa');

    togglePresencaModo();

    expect(els['pr-total'].disabled).toBe(true);
    expect(els['pr-total'].value).toBe('');
    expect(els['pr-total'].placeholder).toBe('Calculado por trabalhador');
    expect(els['pr-diaria'].value).toBe('');
    expect(chamadas).toContain('filterTrabByObra');
  });

  it('no individual reabilita o pr-total e recalcula via fillTrabInfo', () => {
    const { togglePresencaModo, els, chamadas } = carregarToggle('individual');

    togglePresencaModo();

    expect(els['pr-total'].disabled).toBe(false);
    expect(els['pr-total'].placeholder).toBe('');
    expect(chamadas).toContain('fillTrabInfo');
  });
});
