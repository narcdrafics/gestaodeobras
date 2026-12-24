// Adiantamento/baixa do diarista pelo lançamento financeiro: selecionar o
// trabalhador traz o saldo da obra até a data para o Vl. Previsto e o
// pagamento abate direto das presenças em aberto, uma vez só.
// Exemplo do print (24/12/2026): saldo R$ 1.500,00, pagar R$ 1.000,00 em
// Parcial -> falta R$ 500,00; custo continua R$ 1.500,00 (presenças),
// caixa pago R$ 1.000,00 e a pagar R$ 500,00.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  saldoDiarista, buildFinanceEntries, adiantamentoPendente,
  parseMoney, formatMoneyBR, fmt
} from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');
const modal = read('public/modals/modal-financeiro.html');
const trecho = (inicio, fim) => appSrc.slice(
  appSrc.indexOf(inicio), appSrc.indexOf(fim, appSrc.indexOf(inicio)));

const ribamar = {
  cod: 'TR001', nome: 'Ribamar', funcao: 'Pedreiro', vinculo: 'Diarista',
  diaria: 200, admissao: '2026-12-01', status: 'Ativo'
};

const presencas1500 = () => ([
  ...Array.from({ length: 7 }, (_, i) => ({
    data: `2026-12-${String(i + 14).padStart(2, '0')}`, obra: 'OB001',
    nome: 'Ribamar', trab: 'TR001', presenca: 'Presente', hnorm: 8,
    hextra: 0, diaria: 200, total: 200, pgtoStatus: 'Pendente', valpago: 0
  })),
  {
    data: '2026-12-21', obra: 'OB001', nome: 'Ribamar', trab: 'TR001',
    presenca: 'Meio período', hnorm: 4, hextra: 0, diaria: 200,
    total: 100, pgtoStatus: 'Pendente', valpago: 0
  }
]);

const pagamento = (over = {}) => ({
  data: '2026-12-24', obra: 'OB001', etapa: 'Alvenaria', tipo: 'Diarista',
  desc: 'Adiantamento — Ribamar', forn: 'Ribamar', trab: 'TR001',
  destino: 'trab:TR001', pagamentoDiarista: true, saldoDiaristaPrevisto: 1500,
  prev: 1500, real: 1000, pgto: 'PIX', status: 'Parcial', valpago: 1000,
  ...over
});

describe('saldoDiarista — composição na obra até a data', () => {
  it('diárias/extras/meio período/falta − baixa na presença − lançamento manual', () => {
    const db = {
      trabalhadores: [ribamar],
      presenca: [
        { data: '2026-12-14', obra: 'OB001', nome: 'Ribamar', trab: 'TR001', presenca: 'Presente', hnorm: 8, hextra: 2, diaria: 200, total: 275, pgtoStatus: 'Parcial', valpago: 75 },
        { data: '2026-12-15', obra: 'OB001', nome: 'Ribamar', trab: 'TR001', presenca: 'Meio período', hnorm: 4, hextra: 0, diaria: 200, total: 100, pgtoStatus: 'Pendente' },
        { data: '2026-12-16', obra: 'OB001', nome: 'Ribamar', trab: 'TR001', presenca: 'Falta', hnorm: 0, hextra: 0, diaria: 200, total: 0, pgtoStatus: 'Pendente' },
        { data: '2026-12-17', obra: 'OB002', nome: 'Ribamar', trab: 'TR001', presenca: 'Presente', hnorm: 8, hextra: 0, diaria: 200, total: 200, pgtoStatus: 'Pendente' },
        { data: '2026-12-25', obra: 'OB001', nome: 'Ribamar', trab: 'TR001', presenca: 'Presente', hnorm: 8, hextra: 0, diaria: 200, total: 200, pgtoStatus: 'Pendente' }
      ],
      financeiro: [
        { data: '2026-12-20', obra: 'OB001', tipo: 'Adiantamento', forn: 'Ribamar', trab: 'TR001', destino: 'trab:TR001', pagamentoDiarista: true, real: 100, status: 'Pago', valpago: 100 },
        { data: '2026-12-25', obra: 'OB001', tipo: 'Adiantamento', forn: 'Ribamar', trab: 'TR001', destino: 'trab:TR001', pagamentoDiarista: true, real: 999, status: 'Pago', valpago: 999 }
      ],
      almocos: [{ data: '2026-12-14', obra: 'OB001', empreiteiro: 'Ribamar', vtotal: 500 }]
    };
    // Gerado 275 + 100 = 375; já pago 75 (presença) + 100 (manual) = 175.
    // Outra obra, data futura e almoço fora da conta.
    expect(saldoDiarista(db, ribamar, { obra: 'OB001', data: '2026-12-24' }))
      .toMatchObject({
        gerado: 375, pagoPresenca: 75, pagoManual: 100,
        jaPago: 175, saldo: 200, saldoPositivo: 200, presencas: 2
      });
  });

  it('editar exclui o próprio lançamento; CLT não tem saldo de diária', () => {
    const db = {
      trabalhadores: [ribamar],
      presenca: presencas1500(),
      financeiro: [pagamento()]
    };
    expect(saldoDiarista(db, ribamar, { obra: 'OB001', data: '2026-12-24' }).saldo)
      .toBe(500);
    expect(saldoDiarista(db, ribamar, {
      obra: 'OB001', data: '2026-12-24', excludeFinanceiroIdx: 0
    }).saldo).toBe(1500);

    const clt = { ...ribamar, vinculo: 'CLT', salarioBase: 2000 };
    expect(saldoDiarista(db, clt, { obra: 'OB001', data: '2026-12-24' }))
      .toMatchObject({ ehCLT: true, gerado: 0 });
  });
});

describe('buildFinanceEntries — pagamento do diarista abate uma vez só', () => {
  it('print: saldo 1.500, Parcial pagando 1.000 -> custo 1.500, pago 1.000, a pagar 500', () => {
    const { all, byCategory, kpis } = buildFinanceEntries(
      [pagamento()], presencas1500(), [], [],
      { trabalhadores: [ribamar], orcamento: [], obras: [] });
    const manual = all.find(e => e.source === 'fin');
    const presencas = all.filter(e => e.source === 'pre');
    expect(manual).toMatchObject({
      categoria: 'diaristas', custo: 0, jaPago: 1000, pendente: 0,
      pagamentoDiarista: true, abatidoDiarista: 1000, excedenteDiarista: 0
    });
    expect(presencas.reduce((a, e) => a + e.custo, 0)).toBe(1500);
    expect(presencas.reduce((a, e) => a + e.pendente, 0)).toBe(500);
    expect(presencas.reduce((a, e) => a + e.abatidoDiarista, 0)).toBe(1000);
    expect(byCategory.diaristas).toMatchObject({ total: 1500, pago: 1000, aPagar: 500 });
    expect(kpis).toMatchObject({ total: 1500, pago: 1000, aPagar: 500 });
  });

  it('parcial com só 400 pagos de 1.000: a pagar total 1.100, sem dobrar', () => {
    const fin = [pagamento({ valpago: 400 })];
    const { all, kpis } = buildFinanceEntries(
      fin, presencas1500(), [], [], { trabalhadores: [ribamar] });
    const manual = all.find(e => e.source === 'fin');
    const presencas = all.filter(e => e.source === 'pre');
    expect(manual).toMatchObject({ jaPago: 400, pendente: 600, abatidoDiarista: 1000 });
    expect(presencas.reduce((a, e) => a + e.pendente, 0)).toBe(500);
    expect(kpis).toMatchObject({ total: 1500, pago: 400, aPagar: 1100 });
    expect(saldoDiarista(
      { trabalhadores: [ribamar], presenca: presencas1500(), financeiro: fin },
      ribamar, { obra: 'OB001', data: '2026-12-24' }).saldo).toBe(1100);
  });

  it('quitação total e excedente: saldo zera ou fica adiantado, custo não dobra', () => {
    const quitado = buildFinanceEntries(
      [pagamento({ real: 1500, status: 'Pago', valpago: 1500 })],
      presencas1500(), [], [], { trabalhadores: [ribamar] });
    expect(quitado.kpis).toMatchObject({ total: 1500, pago: 1500, aPagar: 0 });

    const excedente = buildFinanceEntries(
      [pagamento({ tipo: 'Adiantamento', real: 2000, status: 'Pago', valpago: 2000 })],
      presencas1500(), [], [], { trabalhadores: [ribamar] });
    expect(excedente.kpis).toMatchObject({ total: 1500, pago: 2000, aPagar: 0 });
    expect(excedente.all.find(e => e.source === 'fin'))
      .toMatchObject({ categoria: 'adiantamento', custo: 0, excedenteDiarista: 500 });
  });

  it('adiantamento de empreiteiro continua compensando medição; o do diarista não entra no pool', () => {
    const db = {
      trabalhadores: [ribamar],
      orcamento: [{ obra: 'OB001', etapa: 'Alvenaria', desc: 'Parede', empreiteiro: 'Ribamar', vtotal: 3000, id: 'svc-1' }],
      financeiro: [
        pagamento({ tipo: 'Adiantamento', real: 1000, status: 'Pago', valpago: 1000 }),
        {
          data: '2026-12-24', obra: 'OB001', tipo: 'Adiantamento', forn: 'Ribamar',
          destino: 'emp:Ribamar', real: 700, status: 'Pago', valpago: 700
        }
      ],
      medicao: []
    };
    expect(adiantamentoPendente(db, 'OB001', 'Ribamar')).toBe(700);
  });
});

describe('modal financeiro — saldo automático e parcial coerente', () => {
  it('modal tem composição do saldo e recalcula por data/tipo/destino/obra', () => {
    expect(modal).toContain('id="fn-saldo-diarista"');
    expect(modal).toContain('id="fn-data" onchange="atualizarSaldoFinanceiroDiarista()"');
    expect(modal).toContain("id=\"fn-tipo\" onchange=\"this.dataset.editado='1'; atualizarSaldoFinanceiroDiarista()\"");
    expect(appSrc).toContain('atualizarSaldoFinanceiroDiarista();\n}\nwindow.onFinObraChange');
    expect(appSrc).toContain('data.pagamentoDiarista = true;');
    expect(appSrc).toContain('atualizarSaldoFinanceiroDiarista({ preservarPrev: true })');
  });

  function carregarModal(db) {
    const els = {};
    const defaults = {
      'fn-destino': 'trab:TR001', 'fn-tipo': 'Diarista', 'fn-obra': 'OB001',
      'fn-data': '2026-12-24', 'fn-edit-idx': '-1', 'fn-desc': '',
      'fn-prev': '0,00', 'fn-real': '1.000,00', 'fn-diff': '',
      'fn-status': 'Parcial', 'fn-valpago': '0,00',
      'fn-parcial-grp': '', 'fn-parcial-msg': '', 'fn-saldo-diarista': ''
    };
    const el = (id) => {
      if (!(id in els)) {
        els[id] = { value: defaults[id] ?? '', textContent: '', style: {}, dataset: {} };
      }
      return els[id];
    };
    const document = { getElementById: el };
    const fakeWindow = { saldoDiarista };
    const codigoAtualizar = trecho(
      'function atualizarSaldoFinanceiroDiarista(', '// Sugestões de etapa do orçamento:');
    const codigoCalc = trecho(
      'function valpagoTotalPorPrefixo(', '// ==================== LOTE DE PAGAMENTO');
    const fabrica = new Function(
      'window', 'document', 'DB', 'parseMoney', 'formatMoneyBR', 'fmt',
      'parseEditIdx', 'setMoneyInput',
      codigoCalc + '\n' + codigoAtualizar
      + '\nreturn { atualizarSaldoFinanceiroDiarista, calcFinDiff, calcParcial: window.calcParcial };'
    );
    const api = fabrica(
      fakeWindow, document, db, parseMoney, formatMoneyBR, fmt,
      (v) => {
        const n = parseInt(v, 10);
        return Number.isInteger(n) && n >= 0 ? n : -1;
      },
      (id, valor) => { el(id).value = formatMoneyBR(valor); }
    );
    return { ...api, el };
  }

  it('selecionar Ribamar preenche previsto 1.500, composição visível e falta 500', () => {
    const db = { trabalhadores: [ribamar], presenca: presencas1500(), financeiro: [] };
    const { atualizarSaldoFinanceiroDiarista, el } = carregarModal(db);
    const saldo = atualizarSaldoFinanceiroDiarista();
    expect(saldo.saldo).toBe(1500);
    expect(el('fn-prev').value).toBe('1.500,00');
    expect(el('fn-desc').value).toBe('Adiantamento — Ribamar');
    expect(el('fn-saldo-diarista').textContent)
      .toContain('Folha aberta de Ribamar nesta obra: 7,5 dia(s) pendente(s) R$ 1.500,00');
    expect(el('fn-valpago').value).toBe('1.000,00');
    expect(el('fn-parcial-msg').textContent).toBe('Aviso: Falta Pagar R$ 500,00');
  });

  it('editar não reescreve o previsto; valpago editado na mão é respeitado', () => {
    const db = {
      trabalhadores: [ribamar], presenca: presencas1500(),
      financeiro: [pagamento()]
    };
    const { atualizarSaldoFinanceiroDiarista, calcFinDiff, el } = carregarModal(db);
    el('fn-edit-idx').value = '0';
    el('fn-prev').value = '777,00';
    el('fn-valpago').value = '400,00';
    el('fn-valpago').dataset.editado = '1';
    atualizarSaldoFinanceiroDiarista({ preservarPrev: true });
    expect(el('fn-prev').value).toBe('777,00');
    expect(el('fn-saldo-diarista').textContent).toContain('ficou fora da conta');
    calcFinDiff();
    expect(el('fn-valpago').value).toBe('400,00');
    expect(el('fn-parcial-msg').textContent).toBe('Aviso: Falta Pagar R$ 377,00');
  });
});
