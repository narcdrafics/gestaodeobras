// Print 24/12/2026: quatro adiantamentos de diarista lancados com valor
// nasceram Pendentes (Vl. Pago 0) e o valor de face abateu presenca FIFO
// como "abatido", com status PARCIAL e "Pago R$ 0,00" — sem dinheiro
// entregue. Correcao aprovada: (1) adiantamento com Vl. Realizado nasce
// Pago no modal; (2) abatido pendente vira "reservado p/ lancamento
// pendente" e a diaria segue PENDENTE; (3) saldo do modal desconta o
// reservado. Nenhum total muda.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  saldoDiarista, buildFinanceEntries, parseMoney, formatMoneyBR, fmt
} from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');
const modal = read('public/modals/modal-financeiro.html');
const trecho = (inicio, fim) => appSrc.slice(
  appSrc.indexOf(inicio), appSrc.indexOf(fim, appSrc.indexOf(inicio)));

const valdenir = {
  cod: 'TR002', nome: 'Valdenir', funcao: 'Ajudante', vinculo: 'Diarista',
  diaria: 70, admissao: '2026-03-01', status: 'Ativo'
};
// Folha aberta do print: 23 dias x R$ 70 = R$ 1.610,00.
const presencas1610 = () => Array.from({ length: 23 }, (_, i) => ({
  data: `2026-12-${String(i + 1).padStart(2, '0')}`, obra: 'OB001',
  nome: 'Valdenir', trab: 'TR002', funcao: 'Ajudante',
  presenca: 'Presente', hnorm: 8, hextra: 0, diaria: 70, total: 70,
  pgtoStatus: 'Pendente', valpago: 0
}));
const adiantamento = (over = {}) => ({
  data: '2026-12-24', obra: 'OB001', etapa: 'Alvenaria', tipo: 'Diarista',
  desc: 'Adiantamento — Valdenir', forn: 'Valdenir', trab: 'TR002',
  destino: 'trab:TR002', pagamentoDiarista: true, saldoDiaristaPrevisto: 1610,
  prev: 1610, real: 500, pgto: 'PIX', status: 'Pendente', valpago: 0,
  ...over
});
const dbCom = (fin) => ({
  trabalhadores: [valdenir], presenca: presencas1610(), financeiro: fin
});

function carregarExibicao() {
  const codigo = trecho('function finMedicaoQuitada(', 'function renderFinKpis(');
  const fabrica = new Function('window', 'fmt', codigo
    + '\nreturn { finStatusExibicao, finDerivedStatus, finStatusMatches,'
    + ' finValueHtml, finAdiantamentoSeloHtml };');
  return fabrica({}, fmt);
}

describe('reservado pendente — totais inalterados, exibicao verdadeira', () => {
  it('print: pendente 500 reserva FIFO, total 1.610 uma vez so', () => {
    const { all, kpis } = buildFinanceEntries(
      [adiantamento()], presencas1610(), [], [],
      { trabalhadores: [valdenir] });
    const manual = all.find(e => e.source === 'fin');
    const presencas = all.filter(e => e.source === 'pre');
    expect(manual).toMatchObject({
      jaPago: 0, pendente: 500,
      abatidoDiarista: 500, abatidoDiaristaPago: 0,
      abatidoDiaristaPendente: 500
    });
    // 7 dias reservados inteiros (490) + 8o dia reservado 10, falta 60.
    expect(presencas[6]).toMatchObject({ abatidoDiaristaPendente: 70, pendente: 0 });
    expect(presencas[7]).toMatchObject({ abatidoDiaristaPendente: 10, pendente: 60 });
    expect(presencas.reduce((a, e) => a + e.pendente, 0)).toBe(1110);
    expect(kpis).toMatchObject({ total: 1610, pago: 0, aPagar: 1610 });
  });

  it('diaria so reservada segue PENDENTE e texto diz reservado, sem Pago 0', () => {
    const { all } = buildFinanceEntries(
      [adiantamento()], presencas1610(), [], [],
      { trabalhadores: [valdenir] });
    const presencas = all.filter(e => e.source === 'pre');
    const manual = all.find(e => e.source === 'fin');
    const ui = carregarExibicao();
    expect(ui.finStatusExibicao(presencas[6])).toBe('Pendente');
    expect(ui.finStatusExibicao(presencas[7])).toBe('Pendente');
    expect(ui.finDerivedStatus(presencas.slice(0, 8))).toBe('Pendente');
    expect(ui.finStatusMatches(presencas[7], 'parcial')).toBe(false);
    const texto = ui.finValueHtml(presencas[7]);
    expect(texto).toContain('reservado p/ lançamento pendente R$ 10,00');
    expect(texto).toContain('falta R$ 60,00');
    expect(texto).not.toContain('Pago R$ 0,00');
    expect(texto).not.toContain('abatido R$');
    expect(ui.finValueHtml(presencas[6]))
      .toContain('reservado p/ lançamento pendente R$ 70,00');
    const selo = ui.finAdiantamentoSeloHtml(manual);
    expect(selo).toContain('Reservado p/ lançamento pendente R$ 500,00');
    expect(selo).not.toContain('Abatido do saldo');
  });

  it('pago abate de verdade: Pago/Parcial so com dinheiro entregue', () => {
    const pago = buildFinanceEntries(
      [adiantamento({ status: 'Pago', valpago: 500 })],
      presencas1610(), [], [], { trabalhadores: [valdenir] });
    expect(pago.kpis).toMatchObject({ total: 1610, pago: 500, aPagar: 1110 });
    const ui = carregarExibicao();
    const presPago = pago.all.filter(e => e.source === 'pre');
    expect(ui.finStatusExibicao(presPago[6])).toBe('Pago');
    expect(ui.finStatusExibicao(presPago[7])).toBe('Parcial');
    expect(ui.finValueHtml(presPago[7])).toContain('R$ 10,00 pago');
    expect(ui.finValueHtml(presPago[7])).not.toContain('abatido R$');
    expect(ui.finAdiantamentoSeloHtml(pago.all.find(e => e.source === 'fin')))
      .toContain('Abatido do saldo R$ 500,00');

    // Parcial 200 pagos de 500: 200 abatido, 300 reservado.
    const parcial = buildFinanceEntries(
      [adiantamento({ status: 'Parcial', valpago: 200 })],
      presencas1610(), [], [], { trabalhadores: [valdenir] });
    expect(parcial.kpis).toMatchObject({ total: 1610, pago: 200, aPagar: 1410 });
    const manualParcial = parcial.all.find(e => e.source === 'fin');
    expect(manualParcial).toMatchObject({
      abatidoDiaristaPago: 200, abatidoDiaristaPendente: 300
    });
    const seloParcial = ui.finAdiantamentoSeloHtml(manualParcial);
    expect(seloParcial).toContain('Abatido do saldo R$ 200,00');
    expect(seloParcial).toContain('Reservado p/ lançamento pendente R$ 300,00');
  });
});

describe('saldo do modal desconta o reservado', () => {
  it('novo adiantamento sugere 1.110, nao os 1.610 de novo', () => {
    const saldo = saldoDiarista(dbCom([adiantamento()]), valdenir, {
      obra: 'OB001', data: '2026-12-24'
    });
    expect(saldo).toMatchObject({
      folhaAbertaBruta: 1610, pagoManual: 0, reservadoManual: 500,
      folhaAbertaLiquida: 1110, folhaAbertaPositiva: 1110,
      saldo: 1610, diferencaFolhaHistorico: -500
    });
    expect(saldo.divergenciasFolhaHistorico).toEqual([
      { motivo: 'reservado_lancamento_pendente', valor: -500, dias: 0 }
    ]);
    // Editar o proprio lancamento nao reserva contra si mesmo.
    const editando = saldoDiarista(dbCom([adiantamento()]), valdenir, {
      obra: 'OB001', data: '2026-12-24', excludeFinanceiroIdx: 0
    });
    expect(editando.reservadoManual).toBe(0);
    expect(editando.folhaAbertaLiquida).toBe(1610);
    // Legado sem marcador nao reserva (nao abate presenca).
    const legado = adiantamento();
    delete legado.pagamentoDiarista;
    expect(saldoDiarista(dbCom([legado]), valdenir, {
      obra: 'OB001', data: '2026-12-24'
    }).reservadoManual).toBe(0);
  });
});

describe('modal — adiantamento com realizado nasce Pago', () => {
  function carregarModal(db, defaults = {}) {
    const els = {};
    const base = {
      'fn-destino': 'trab:TR002', 'fn-tipo': 'Diarista', 'fn-obra': 'OB001',
      'fn-data': '2026-12-24', 'fn-edit-idx': '-1', 'fn-desc': '',
      'fn-prev': '0,00', 'fn-real': '500,00', 'fn-diff': '',
      'fn-status': 'Pendente', 'fn-valpago': '0,00',
      'fn-parcial-grp': '', 'fn-parcial-msg': '', 'fn-saldo-diarista': '',
      ...defaults
    };
    const el = (id) => {
      if (!(id in els)) {
        els[id] = { value: base[id] ?? '', textContent: '', style: {}, dataset: {} };
      }
      return els[id];
    };
    const fakeWindow = { saldoDiarista };
    const codigoAtualizar = trecho(
      'function atualizarSaldoFinanceiroDiarista(', '// Sugestões de etapa do orçamento:');
    const codigoCalc = trecho(
      'function valpagoTotalPorPrefixo(', '// ==================== LOTE DE PAGAMENTO');
    const fabrica = new Function(
      'window', 'document', 'DB', 'parseMoney', 'formatMoneyBR', 'fmt',
      'parseEditIdx', 'setMoneyInput',
      codigoCalc + '\n' + codigoAtualizar
      + '\nreturn { atualizarSaldoFinanceiroDiarista, calcFinDiff };'
    );
    const api = fabrica(
      fakeWindow, { getElementById: el }, db, parseMoney, formatMoneyBR, fmt,
      (v) => {
        const n = parseInt(v, 10);
        return Number.isInteger(n) && n >= 0 ? n : -1;
      },
      (id, valor) => { el(id).value = formatMoneyBR(valor); }
    );
    return { ...api, el };
  }

  it('realizado preenchido: status Pago e Vl. Pago = realizado', () => {
    const { atualizarSaldoFinanceiroDiarista, el } = carregarModal(dbCom([]));
    atualizarSaldoFinanceiroDiarista();
    expect(el('fn-prev').value).toBe('1.610,00');
    expect(el('fn-status').value).toBe('Pago');
    expect(el('fn-tipo').value).toBe('Adiantamento');
    expect(el('fn-valpago').value).toBe('500,00');
  });

  it('com reservado anterior, previsto desconta e composicao rotula', () => {
    const { atualizarSaldoFinanceiroDiarista, el } = carregarModal(dbCom([adiantamento()]));
    atualizarSaldoFinanceiroDiarista();
    expect(el('fn-prev').value).toBe('1.110,00');
    expect(el('fn-saldo-diarista').textContent)
      .toContain('reservado em lançamento pendente R$ 500,00');
  });

  it('promessa explicita e edicao nao sao atropeladas', () => {
    const promessa = carregarModal(dbCom([]));
    promessa.el('fn-status').dataset.editado = '1';
    promessa.atualizarSaldoFinanceiroDiarista();
    expect(promessa.el('fn-status').value).toBe('Pendente');

    const edicao = carregarModal(dbCom([adiantamento()]), { 'fn-edit-idx': '0' });
    edicao.atualizarSaldoFinanceiroDiarista({ preservarPrev: true });
    expect(edicao.el('fn-status').value).toBe('Pendente');
    expect(modal).toContain("this.dataset.editado='1'; toggleParcial('fn')");
  });

  it('folha em lote rotula reservado fora do devido, sem virar folga', () => {
    expect(appSrc).toContain('Reservado p/ lançamento pendente: ${fmt(item.reservado)}');
    expect(appSrc).toContain('datasReservadas');
  });
});

describe('tipo de custo — adiantamento de diarista nasce Adiantamento', () => {
  it('categoria Adiantamentos, abatimento e totais inalterados', () => {
    const comoAdiantamento = buildFinanceEntries(
      [adiantamento({ tipo: 'Adiantamento', status: 'Pago', valpago: 500 })],
      presencas1610(), [], [], { trabalhadores: [valdenir] });
    const manual = comoAdiantamento.all.find(e => e.source === 'fin');
    expect(manual).toMatchObject({
      categoria: 'adiantamento', custo: 0, jaPago: 500, pendente: 0,
      abatidoDiarista: 500, abatidoDiaristaPago: 500
    });
    expect(comoAdiantamento.kpis)
      .toMatchObject({ total: 1610, pago: 500, aPagar: 1110 });
    // Lancamento antigo tipo Diarista marcado pagamentoDiarista nao e
    // reclassificado: segue categoria diaristas, mesmo abatimento.
    const antigo = buildFinanceEntries(
      [adiantamento({ status: 'Pago', valpago: 500 })],
      presencas1610(), [], [], { trabalhadores: [valdenir] });
    expect(antigo.all.find(e => e.source === 'fin'))
      .toMatchObject({ categoria: 'diaristas', custo: 0, abatidoDiarista: 500 });
    expect(antigo.kpis).toMatchObject({ total: 1610, pago: 500, aPagar: 1110 });
  });

  it('modal troca o padrao Diarista por Adiantamento; manual e edicao ficam', () => {
    expect(modal).toContain("this.dataset.editado='1'; atualizarSaldoFinanceiroDiarista()");
    const codigo = trecho(
      'function atualizarSaldoFinanceiroDiarista(', '// Sugestões de etapa do orçamento:');
    expect(codigo).toContain("tipoEl.value = 'Adiantamento';");
    expect(codigo).toContain("tipoEl.dataset?.editado !== '1'");
  });
});
