// tests/valpago-segue-status.test.js
// valpago segue o status (fix/valpago-segue-status): regra única nas três telas
// (presença, medição, almoço) — Pago = total, Parcial = digitado (com teto no
// total no save), Pendente/Atrasado = 0. O campo é ajustado NA HORA em que o
// status muda (o usuário vê o valor); o save reaplica a mesma regra como
// garantia. O lançamento financeiro manual ('fn') já aplicava a regra no save
// e compartilha o toggleParcial, então ganha o ajuste ao vivo junto.
// Antes: a presença gravava o digitado qualquer que fosse o status (Falta com
// o valor pago antigo parado no registro); medição e almoço sobrescreviam em
// silêncio só no save; o campo nunca mostrava o ajuste na tela.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseMoney, formatMoneyBR } from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');
const modalPresenca = fs.readFileSync(path.join(root, 'public/modals/modal-presenca.html'), 'utf8');
const modalMedicao = fs.readFileSync(path.join(root, 'public/modals/modal-medicao.html'), 'utf8');
const modalAlmoco = fs.readFileSync(path.join(root, 'public/modals/modal-almoco.html'), 'utf8');

const codigoToggle = appSrc.slice(
  appSrc.indexOf('function togglePresenca(recalcular = false) {'),
  appSrc.indexOf('// ==================== CÁLCULOS DE FORMULÁRIO ====================')
);
const codigoToggleAlmoco = appSrc.slice(
  appSrc.indexOf('window.toggleAlmocoParcial = function () {'),
  appSrc.indexOf('async function saveAlmoco(keepOpen = false) {')
);
const codigoRecalc = appSrc.slice(
  appSrc.indexOf('function recalcMedicao() {'),
  appSrc.indexOf('function syncMedicaoRetrabalho() {')
);
const codigoSavePresenca = appSrc.slice(
  appSrc.indexOf('async function savePresenca(keepOpen = false) {'),
  appSrc.indexOf('// Helpers para Presença em Massa e Regras SaaS')
);
const codigoSaveAlmoco = appSrc.slice(
  appSrc.indexOf('async function saveAlmoco(keepOpen = false) {'),
  appSrc.indexOf('async function editAlmoco(idx) {')
);
const codigoSaveMedicao = appSrc.slice(
  appSrc.indexOf('async function saveMedicao() {'),
  appSrc.indexOf('async function editMedicao(idx) {')
);

function mkEl(value = '') {
  return { value, textContent: '', style: {} };
}

function carregarToggle({ valores = {} } = {}) {
  const els = {};
  const defaults = {
    'pr-presenca': 'Presente', 'pr-entrada-grp': '', 'pr-saida-grp': '',
    'pr-total': '220.00', 'pr-pgto-status': 'Pendente', 'pr-valpago': '',
    'pr-parcial-grp': '', 'pr-parcial-msg': '',
    'md-pgto-status': 'Pendente', 'md-valpago': '', 'md-vtotal': '400.00',
    'md-qreal': '8', 'md-vunit': '50', 'md-qprev': '100', 'md-qant': '10',
    'md-qacum': '', 'md-qsaldo': '', 'md-avanco': '',
    'md-parcial-grp': '', 'md-parcial-msg': '',
    'al-status': 'Pendente', 'al-valpago': '', 'al-vtotal': '200.00',
    'al-qtd': '10', 'al-vunit': '20', 'al-parcial-grp': '',
    'fn-status': 'Pendente', 'fn-valpago': '', 'fn-real': '500', 'fn-prev': '450',
    'fn-parcial-grp': '', 'fn-parcial-msg': '',
    ...valores
  };
  const el = (id) => {
    if (!(id in els)) els[id] = mkEl(defaults[id] ?? '');
    return els[id];
  };
  const document = { getElementById: (id) => el(id) };
  const fakeWindow = {};
  const fabrica = new Function(
    'window', 'document', 'parseMoney', 'formatMoneyBR',
    codigoToggle + '\n' + codigoToggleAlmoco + '\n' + codigoRecalc
    + '\nreturn { togglePresenca, toggleParcial: window.toggleParcial, calcParcial: window.calcParcial, syncValpagoPorStatus: window.syncValpagoPorStatus, toggleAlmocoParcial: window.toggleAlmocoParcial, recalcMedicao };'
  );
  const api = fabrica(fakeWindow, document, parseMoney, formatMoneyBR);
  return { ...api, el };
}

describe('fiação ao vivo — os selects de status chamam o ajuste de valpago', () => {
  it('presença, medição e almoço têm onchange ligando o status ao ajuste', () => {
    expect(modalPresenca).toContain('id="pr-pgto-status" onchange="toggleParcial(\'pr\')"');
    expect(modalMedicao).toContain('id="md-pgto-status" onchange="toggleParcial(\'md\')"');
    expect(modalAlmoco).toContain('id="al-status" onchange="toggleAlmocoParcial()"');
  });
});

describe("toggleParcial('md') — ajuste ao vivo do valpago da medição", () => {
  it('(b) Parcial R$ 150 → Pago: o campo mostra o total R$ 400,00 antes do save', () => {
    const { toggleParcial, el } = carregarToggle({ valores: { 'md-pgto-status': 'Parcial', 'md-valpago': '150' } });
    toggleParcial('md');
    expect(el('md-parcial-grp').style.display).toBe('');
    expect(el('md-parcial-msg').textContent).toBe('Aviso: Falta Pagar R$ 250,00');
    el('md-pgto-status').value = 'Pago';
    toggleParcial('md');
    expect(el('md-valpago').value).toBe('400,00');
    expect(el('md-parcial-grp').style.display).toBe('none');
  });

  it('(c) Pago R$ 400 → Pendente: o campo zera na hora', () => {
    const { toggleParcial, el } = carregarToggle({ valores: { 'md-pgto-status': 'Pago', 'md-valpago': '400.00' } });
    toggleParcial('md');
    expect(el('md-valpago').value).toBe('400,00');
    el('md-pgto-status').value = 'Pendente';
    toggleParcial('md');
    expect(el('md-valpago').value).toBe('0,00');
  });

  it('(d) Pago → Parcial: o campo volta a permitir digitar (não fica travado no total)', () => {
    const { toggleParcial, el } = carregarToggle({ valores: { 'md-pgto-status': 'Pago', 'md-valpago': '' } });
    toggleParcial('md');
    expect(el('md-valpago').value).toBe('400,00');
    el('md-pgto-status').value = 'Parcial';
    toggleParcial('md');
    expect(el('md-parcial-grp').style.display).toBe('');
    expect(el('md-valpago').value).toBe('400,00');
    el('md-valpago').value = '150';
    toggleParcial('md');
    expect(el('md-parcial-msg').textContent).toBe('Aviso: Falta Pagar R$ 250,00');
  });

  it('recalcMedicao com status Pago acompanha o total ao digitar', () => {
    const { recalcMedicao, el } = carregarToggle({ valores: { 'md-pgto-status': 'Pago', 'md-vtotal': '', 'md-valpago': '' } });
    recalcMedicao();
    expect(el('md-vtotal').value).toBe('400,00');
    expect(el('md-valpago').value).toBe('400,00');
  });
});

describe("toggleParcial('pr') e togglePresenca — ajuste ao vivo da presença", () => {
  it('(a) Falta com Pago e valpago R$ 100 parado: total e pago zeram na hora', () => {
    const { togglePresenca, el } = carregarToggle({ valores: { 'pr-presenca': 'Falta', 'pr-total': '220.00', 'pr-pgto-status': 'Pago', 'pr-valpago': '100' } });
    togglePresenca();
    expect(el('pr-total').value).toBe('0,00');
    expect(el('pr-valpago').value).toBe('0,00');
  });

  it('Pago: o campo mostra o total do dia R$ 220,00', () => {
    const { toggleParcial, el } = carregarToggle({ valores: { 'pr-pgto-status': 'Pago', 'pr-valpago': '' } });
    toggleParcial('pr');
    expect(el('pr-valpago').value).toBe('220,00');
  });

  it('Pendente: o campo zera na hora', () => {
    const { toggleParcial, el } = carregarToggle({ valores: { 'pr-pgto-status': 'Pendente', 'pr-valpago': '100' } });
    toggleParcial('pr');
    expect(el('pr-valpago').value).toBe('0,00');
  });

  it('Parcial: mantém o digitado e mostra o Falta Pagar', () => {
    const { toggleParcial, el } = carregarToggle({ valores: { 'pr-pgto-status': 'Parcial', 'pr-valpago': '150' } });
    toggleParcial('pr');
    expect(el('pr-valpago').value).toBe('150');
    expect(el('md-parcial-msg').textContent).toBe('');
    expect(el('pr-parcial-msg').textContent).toBe('Aviso: Falta Pagar R$ 70,00');
  });
});

describe('toggleAlmocoParcial — ajuste ao vivo do valpago do almoço', () => {
  it('(e) Pago: o campo mostra o total R$ 200,00', () => {
    const { toggleAlmocoParcial, el } = carregarToggle({ valores: { 'al-status': 'Pago', 'al-valpago': '' } });
    toggleAlmocoParcial();
    expect(el('al-valpago').value).toBe('200,00');
    expect(el('al-parcial-grp').style.display).toBe('none');
  });

  it('Pendente: o campo zera na hora', () => {
    const { toggleAlmocoParcial, el } = carregarToggle({ valores: { 'al-status': 'Pendente', 'al-valpago': '100' } });
    toggleAlmocoParcial();
    expect(el('al-valpago').value).toBe('0,00');
  });

  it('Parcial: mantém o digitado', () => {
    const { toggleAlmocoParcial, el } = carregarToggle({ valores: { 'al-status': 'Parcial', 'al-valpago': '150' } });
    toggleAlmocoParcial();
    expect(el('al-valpago').value).toBe('150');
    expect(el('al-parcial-grp').style.display).toBe('');
  });
});

describe("toggleParcial('fn') — o lançamento financeiro manual acompanha a regra", () => {
  it('Pago: o campo mostra o total (real R$ 500)', () => {
    const { toggleParcial, el } = carregarToggle({ valores: { 'fn-status': 'Pago', 'fn-valpago': '' } });
    toggleParcial('fn');
    expect(el('fn-valpago').value).toBe('500,00');
  });
});

function carregarSavePresenca({ DB, campos = {} }) {
  const valores = {
    'pr-data': '2026-12-08', 'pr-obra': 'OB1', 'pr-edit-idx': '-1',
    'pr-trab': 'T1', 'pr-funcao': 'Pedreiro', 'pr-frente': '',
    'pr-entrada': '07:00', 'pr-saida': '17:00', 'pr-hnorm': '8', 'pr-hextra': '0',
    'pr-presenca': 'Presente', 'pr-obs': '', 'pr-diaria': '220', 'pr-total': '220',
    'pr-pgto-status': 'Pendente', 'pr-valpago': '', 'pr-lancador': 'João',
    ...campos
  };
  const toasts = [];
  const document = {
    getElementById: (id) => (id in valores ? { value: valores[id] } : null),
    querySelector: () => null
  };
  const fakeWindow = { trabNaObra: () => true };
  const fabrica = new Function(
    'window', 'document', 'DB', 'toast', 'persistDB', 'renderPresenca', 'renderFinanceiro', 'renderDashboard', 'obraNoEscopoAtual', 'parseEditIdx', 'calcCustoPresenca', 'closeModal', 'parseMoney', 'formatMoneyBR', 'fecharModalSalvo',
    codigoSavePresenca + '\nreturn { savePresenca };'
  );
  const api = fabrica(
    fakeWindow, document, DB,
    (msg, tipo) => toasts.push({ msg, tipo }),
    async () => {}, () => {}, () => {}, () => {},
    () => true,
    (v) => { const n = Number(v); return Number.isInteger(n) && n >= 0 ? n : -1; },
    () => 0,
    () => {},
    parseMoney,
    formatMoneyBR,
    () => {}
  );
  return { savePresenca: api.savePresenca, toasts };
}

function dbPresenca(presenca = []) {
  return {
    trabalhadores: [{ cod: 'T1', nome: 'João', diaria: 220, funcao: 'Pedreiro', vinculo: 'Mensalista', equipe: '', obras: 'OB1' }],
    presenca
  };
}

describe('savePresenca — valpago segue o status (garantia no save)', () => {
  it('(a1) Falta + Pago, valpago R$ 100 parado → gravado 0 (não R$ 100)', async () => {
    const DB = dbPresenca();
    const { savePresenca } = carregarSavePresenca({ DB, campos: { 'pr-presenca': 'Falta', 'pr-hnorm': '0', 'pr-hextra': '0', 'pr-total': '0', 'pr-pgto-status': 'Pago', 'pr-valpago': '100' } });
    await savePresenca();
    expect(DB.presenca).toHaveLength(1);
    expect(DB.presenca[0].presenca).toBe('Falta');
    expect(DB.presenca[0].total).toBe(0);
    expect(DB.presenca[0].valpago).toBe(0);
  });

  it('(a2) Falta + Parcial, valpago R$ 100 → gravado 0 (teto no total 0)', async () => {
    const DB = dbPresenca();
    const { savePresenca } = carregarSavePresenca({ DB, campos: { 'pr-presenca': 'Falta', 'pr-hnorm': '0', 'pr-hextra': '0', 'pr-total': '0', 'pr-pgto-status': 'Parcial', 'pr-valpago': '100' } });
    await savePresenca();
    expect(DB.presenca[0].valpago).toBe(0);
  });

  it('(b) Presente + Pago, campo não sincronizado (R$ 0) → o save garante o total R$ 220', async () => {
    const DB = dbPresenca();
    const { savePresenca } = carregarSavePresenca({ DB, campos: { 'pr-pgto-status': 'Pago', 'pr-valpago': '0' } });
    await savePresenca();
    expect(DB.presenca[0].total).toBe(220);
    expect(DB.presenca[0].valpago).toBe(220);
  });

  it('(c) Pendente com valpago R$ 100 digitado → gravado 0', async () => {
    const DB = dbPresenca();
    const { savePresenca } = carregarSavePresenca({ DB, campos: { 'pr-pgto-status': 'Pendente', 'pr-valpago': '100' } });
    await savePresenca();
    expect(DB.presenca[0].valpago).toBe(0);
  });

  it('(d) Parcial com R$ 300 (acima do total R$ 220) → gravado R$ 220 (teto)', async () => {
    const DB = dbPresenca();
    const { savePresenca } = carregarSavePresenca({ DB, campos: { 'pr-pgto-status': 'Parcial', 'pr-valpago': '300' } });
    await savePresenca();
    expect(DB.presenca[0].valpago).toBe(220);
  });

  it('(d2) Parcial com R$ 150 → gravado R$ 150', async () => {
    const DB = dbPresenca();
    const { savePresenca } = carregarSavePresenca({ DB, campos: { 'pr-pgto-status': 'Parcial', 'pr-valpago': '150' } });
    await savePresenca();
    expect(DB.presenca[0].valpago).toBe(150);
  });

  it('(e) Atrasado com valpago R$ 100 digitado → gravado 0', async () => {
    const DB = dbPresenca();
    const { savePresenca } = carregarSavePresenca({ DB, campos: { 'pr-pgto-status': 'Atrasado', 'pr-valpago': '100' } });
    await savePresenca();
    expect(DB.presenca[0].valpago).toBe(0);
  });

  it('(f) edição: Parcial R$ 100 → Pago vira o total R$ 220, sem duplicar', async () => {
    const DB = dbPresenca([{ data: '2026-12-08', obra: 'OB1', trab: 'T1', nome: 'João', presenca: 'Presente', total: 220, pgtoStatus: 'Parcial', valpago: 100 }]);
    const { savePresenca } = carregarSavePresenca({ DB, campos: { 'pr-edit-idx': '0', 'pr-pgto-status': 'Pago', 'pr-valpago': '100' } });
    await savePresenca();
    expect(DB.presenca).toHaveLength(1);
    expect(DB.presenca[0].pgtoStatus).toBe('Pago');
    expect(DB.presenca[0].valpago).toBe(220);
  });
});

function carregarSaveAlmoco({ DB, campos = {} }) {
  const valores = {
    'al-data': '2026-12-08', 'al-obra': 'OB1', 'al-edit-idx': '-1',
    'al-qtd': '10', 'al-vunit': '20', 'al-obs': '',
    'al-status': 'Pendente', 'al-valpago': '', 'al-empreiteiro': 'João',
    ...campos
  };
  const toasts = [];
  const document = {
    getElementById: (id) => (id in valores ? { value: valores[id] } : null),
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const fakeWindow = {};
  const fabrica = new Function(
    'window', 'document', 'DB', 'toast', 'persistDB', 'renderAlmocos', 'obraNoEscopoAtual', 'parseEditIdx', 'closeModal', 'parseMoney', 'formatMoneyBR', 'fecharModalSalvo',
    codigoSaveAlmoco + '\nreturn { saveAlmoco };'
  );
  const api = fabrica(
    fakeWindow, document, DB,
    (msg, tipo) => toasts.push({ msg, tipo }),
    async () => {}, () => {},
    () => true,
    (v) => { const n = Number(v); return Number.isInteger(n) && n >= 0 ? n : -1; },
    () => {},
    parseMoney,
    formatMoneyBR,
    () => {}
  );
  return { saveAlmoco: api.saveAlmoco, toasts };
}

describe('saveAlmoco — valpago segue o status (garantia no save)', () => {
  it('Pago com campo R$ 0 → gravado o total R$ 200', async () => {
    const DB = { almocos: [], trabalhadores: [] };
    const { saveAlmoco } = carregarSaveAlmoco({ DB, campos: { 'al-status': 'Pago', 'al-valpago': '0' } });
    await saveAlmoco();
    expect(DB.almocos).toHaveLength(1);
    expect(DB.almocos[0].vtotal).toBe(200);
    expect(DB.almocos[0].valpago).toBe(200);
  });

  it('Parcial com R$ 250 (acima do total R$ 200) → gravado R$ 200 (teto, novo)', async () => {
    const DB = { almocos: [], trabalhadores: [] };
    const { saveAlmoco } = carregarSaveAlmoco({ DB, campos: { 'al-status': 'Parcial', 'al-valpago': '250' } });
    await saveAlmoco();
    expect(DB.almocos[0].valpago).toBe(200);
  });

  it('Parcial com R$ 150 → gravado R$ 150', async () => {
    const DB = { almocos: [], trabalhadores: [] };
    const { saveAlmoco } = carregarSaveAlmoco({ DB, campos: { 'al-status': 'Parcial', 'al-valpago': '150' } });
    await saveAlmoco();
    expect(DB.almocos[0].valpago).toBe(150);
  });

  it('Pendente com R$ 100 digitado → gravado 0', async () => {
    const DB = { almocos: [], trabalhadores: [] };
    const { saveAlmoco } = carregarSaveAlmoco({ DB, campos: { 'al-status': 'Pendente', 'al-valpago': '100' } });
    await saveAlmoco();
    expect(DB.almocos[0].valpago).toBe(0);
  });

  it('Atrasado com R$ 100 digitado → gravado 0', async () => {
    const DB = { almocos: [], trabalhadores: [] };
    const { saveAlmoco } = carregarSaveAlmoco({ DB, campos: { 'al-status': 'Atrasado', 'al-valpago': '100' } });
    await saveAlmoco();
    expect(DB.almocos[0].valpago).toBe(0);
  });

  it('edição: Parcial R$ 150 → Pago vira o total R$ 200, sem duplicar', async () => {
    const DB = { almocos: [{ data: '2026-12-08', obra: 'OB1', empreiteiro: 'João', qtd: 10, vunit: 20, vtotal: 200, pgtoStatus: 'Parcial', valpago: 150 }], trabalhadores: [] };
    const { saveAlmoco } = carregarSaveAlmoco({ DB, campos: { 'al-edit-idx': '0', 'al-status': 'Pago', 'al-valpago': '150' } });
    await saveAlmoco();
    expect(DB.almocos).toHaveLength(1);
    expect(DB.almocos[0].pgtoStatus).toBe('Pago');
    expect(DB.almocos[0].valpago).toBe(200);
  });
});

function carregarSaveMedicao({ DB, campos = {} }) {
  const valores = {
    'md-semana': '2026-12-08', 'md-obra': 'OB1', 'md-orc-key': 'svc-laje', 'md-servico': 'Laje',
    'md-qreal': '8', 'md-edit-idx': '-1', 'md-qprev': '100', 'md-vunit': '50',
    'md-unid': 'm²', 'md-obs': '', 'md-pgto-status': 'Parcial', 'md-valpago': '150',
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
    codigoSaveMedicao + '\nreturn { saveMedicao };'
  );
  const api = fabrica(
    fakeWindow, document, DB,
    (msg, tipo) => toasts.push({ msg, tipo }),
    (v) => { const n = Number(v); return Number.isInteger(n) && n >= 0 ? n : -1; },
    () => null, () => {}, async () => {}, () => {}, () => {}, () => {}, () => {}, parseMoney, formatMoneyBR, () => {}
  );
  return { saveMedicao: api.saveMedicao, toasts };
}

function dbMedicao(medicao = []) {
  return { obras: [{ cod: 'OB1', nome: 'Obra Um' }], medicao };
}

describe('saveMedicao — valpago segue o status (garantia no save)', () => {
  it('(c) edição: Pago R$ 400 → Pendente zera o valpago', async () => {
    const DB = dbMedicao([{
      semana: '2026-12-01', obra: 'OB1', etapa: '', servico: 'Laje',
      qprev: 100, qreal: 8, vunit: 50, vtotal: 400,
      pgtoStatus: 'Pago', valpago: 400
    }]);
    const { saveMedicao } = carregarSaveMedicao({ DB, campos: { 'md-edit-idx': '0', 'md-pgto-status': 'Pendente', 'md-valpago': '400' } });
    await saveMedicao();
    expect(DB.medicao).toHaveLength(1);
    expect(DB.medicao[0].pgtoStatus).toBe('Pendente');
    expect(DB.medicao[0].valpago).toBe(0);
  });

  it('Pago com total 0 não preserva mais o valpago antigo', async () => {
    const DB = dbMedicao();
    const { saveMedicao } = carregarSaveMedicao({ DB, campos: { 'md-vunit': '0', 'md-pgto-status': 'Pago', 'md-valpago': '100' } });
    await saveMedicao();
    expect(DB.medicao).toHaveLength(1);
    expect(DB.medicao[0].vtotal).toBe(0);
    expect(DB.medicao[0].valpago).toBe(0);
  });

  it('(f) Pago com campo R$ 0 (não sincronizado) → o save garante o total R$ 400', async () => {
    const DB = dbMedicao();
    const { saveMedicao } = carregarSaveMedicao({ DB, campos: { 'md-pgto-status': 'Pago', 'md-valpago': '0' } });
    await saveMedicao();
    expect(DB.medicao[0].valpago).toBe(400);
  });
});
