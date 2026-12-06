// tests/medicao-parcial-falta-pagar.test.js
// Medição parcial: selecionar "Parcial" não pode lançar TypeError e a mensagem
// "Falta Pagar" deve aparecer com total − pago (fix/medicao-parcial-falta-pagar).
// Antes, calcParcial('md') lia document.getElementById('md-vtotal').value, mas
// o elemento não existia no modal — a função quebrava e a mensagem nunca aparecia.
// O total da medição é quantidade do dia × valor unitário (mesma fonte de
// recalcMedicao e de saveMedicao: vtotal = qreal * vunit).
// md-qsaldo: recalcMedicao() já calculava o saldo (qprev − acumulado), mas o
// campo não existia no modal — o set() descartava o valor em silêncio e o
// saldo nunca aparecia (fix/ux-medicao-total-falta-pagar).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseMoney, formatMoneyBR } from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');
const modal = fs.readFileSync(path.join(root, 'public/modals/modal-medicao.html'), 'utf8');

const codigoParcial = appSrc.slice(
  // O toggleParcial chama syncValpagoPorStatus (fix/valpago-segue-status),
  // definido logo acima dele — o slice precisa incluir o helper.
  appSrc.indexOf('// Regra única de valpago por status (fix/valpago-segue-status)'),
  appSrc.indexOf('// ==================== CÁLCULOS DE FORMULÁRIO ====================')
);
const codigoRecalc = appSrc.slice(
  appSrc.indexOf('function recalcMedicao() {'),
  appSrc.indexOf('function syncMedicaoRetrabalho() {')
);

function mkEl(value = '') {
  return { value, textContent: '', style: {} };
}

function carregar({ valores = {}, semVtotal = false } = {}) {
  const els = {};
  const defaults = {
    'md-pgto-status': 'Parcial',
    'md-valpago': '150',
    'md-qreal': '8',
    'md-vunit': '50',
    'md-qprev': '100',
    'md-qant': '10',
    'md-qacum': '',
    'md-qsaldo': '',
    'md-avanco': '',
    'md-vtotal': '400.00',
    ...valores
  };
  const el = (id) => {
    if (!(id in els)) els[id] = mkEl(defaults[id] ?? '');
    return els[id];
  };
  const document = {
    getElementById: (id) => {
      if (semVtotal && id === 'md-vtotal') return null;
      return el(id);
    }
  };
  const fakeWindow = {};
  const fabrica = new Function(
    'window', 'document', 'parseMoney', 'formatMoneyBR',
    codigoParcial + '\n' + codigoRecalc + '\nreturn { calcParcial: window.calcParcial, toggleParcial: window.toggleParcial, recalcMedicao };'
  );
  const api = fabrica(fakeWindow, document, parseMoney, formatMoneyBR);
  return { ...api, el };
}

describe('modal de medição — campo de total exibido', () => {
  it('tem o campo md-vtotal (somente leitura) na seção de Pagamento', () => {
    expect(modal).toContain('id="md-vtotal"');
    expect(modal).toContain('id="md-vtotal" readonly');
    const secPagamento = modal.indexOf('<h4>3. Pagamento</h4>');
    const idxVtotal = modal.indexOf('id="md-vtotal"');
    const idxStatus = modal.indexOf('id="md-pgto-status"');
    expect(secPagamento).toBeGreaterThan(-1);
    expect(idxVtotal).toBeGreaterThan(secPagamento);
    expect(idxVtotal).toBeLessThan(idxStatus);
  });

  it('tem o campo md-qsaldo (somente leitura) na seção de Produção do dia', () => {
    expect(modal).toContain('id="md-qsaldo"');
    expect(modal).toContain('id="md-qsaldo" readonly');
    const secProducao = modal.indexOf('<h4>2. Produção do dia</h4>');
    const idxQsaldo = modal.indexOf('id="md-qsaldo"');
    const idxQacum = modal.indexOf('id="md-qacum"');
    const idxAvanco = modal.indexOf('id="md-avanco"');
    expect(secProducao).toBeGreaterThan(-1);
    expect(idxQsaldo).toBeGreaterThan(secProducao);
    expect(idxQsaldo).toBeGreaterThan(idxQacum);
    expect(idxQsaldo).toBeLessThan(idxAvanco);
  });
});

describe("calcParcial('md') — Falta Pagar da medição parcial", () => {
  it('(a) selecionar "Parcial" não lança erro mesmo sem o elemento md-vtotal', () => {
    const { toggleParcial, el } = carregar({ semVtotal: true });
    expect(() => toggleParcial('md')).not.toThrow();
    // total vem do fallback qreal × vunit = 8 × 50 = 400; pago 150
    expect(el('md-parcial-msg').textContent).toBe('Aviso: Falta Pagar R$ 250,00');
    expect(el('md-parcial-grp').style.display).toBe('');
    expect(el('md-parcial-msg').style.display).toBe('');
  });

  it('(b) total R$ 400 e pago R$ 150 → Falta Pagar R$ 250,00', () => {
    const { calcParcial, el } = carregar();
    calcParcial('md');
    expect(el('md-parcial-msg').textContent).toBe('Aviso: Falta Pagar R$ 250,00');
  });

  it('(c) o total usado é quantidade × preço unitário do serviço', () => {
    // Com md-vtotal presente, usa o campo (8 × 50 = 400).
    const comCampo = carregar({ valores: { 'md-qreal': '8', 'md-vunit': '50', 'md-vtotal': '400.00', 'md-valpago': '0' } });
    comCampo.calcParcial('md');
    expect(comCampo.el('md-parcial-msg').textContent).toBe('Aviso: Falta Pagar R$ 400,00');
    // Sem o campo, calcula na hora: 10 × 40 = 400.
    const semCampo = carregar({ semVtotal: true, valores: { 'md-qreal': '10', 'md-vunit': '40', 'md-valpago': '0' } });
    semCampo.calcParcial('md');
    expect(semCampo.el('md-parcial-msg').textContent).toBe('Aviso: Falta Pagar R$ 400,00');
  });

  it('(c2) recalcMedicao preenche md-vtotal com qreal × vunit enquanto se digita', () => {
    const { recalcMedicao, el } = carregar({ valores: { 'md-qreal': '8', 'md-vunit': '50', 'md-qprev': '100', 'md-qant': '10' } });
    el('md-vtotal').value = '';
    recalcMedicao();
    expect(el('md-vtotal').value).toBe('400,00');
    expect(el('md-qacum').value).toBe(18);
    expect(el('md-avanco').value).toBe('18.0');
  });

  it('(c3) recalcMedicao preenche md-qsaldo com prevista − acumulada enquanto se digita', () => {
    const { recalcMedicao, el } = carregar({ valores: { 'md-qreal': '8', 'md-vunit': '50', 'md-qprev': '100', 'md-qant': '10' } });
    recalcMedicao();
    // acumulada 10 + 8 = 18; saldo 100 − 18 = 82
    expect(el('md-qacum').value).toBe(18);
    expect(el('md-qsaldo').value).toBe(82);
  });

  it('(c4) parcial de R$ 100 sobre medição de R$ 500 → Falta Pagar R$ 400,00', () => {
    const { calcParcial, el } = carregar({ valores: { 'md-qreal': '10', 'md-vunit': '50', 'md-vtotal': '500.00', 'md-valpago': '100' } });
    calcParcial('md');
    expect(el('md-parcial-msg').textContent).toBe('Aviso: Falta Pagar R$ 400,00');
  });

  it('(d) mudar o valor pago atualiza a mensagem', () => {
    const { calcParcial, el } = carregar();
    calcParcial('md');
    expect(el('md-parcial-msg').textContent).toBe('Aviso: Falta Pagar R$ 250,00');
    el('md-valpago').value = '400';
    calcParcial('md');
    expect(el('md-parcial-msg').textContent).toBe('Aviso: Totalmente quitado.');
    el('md-valpago').value = '450';
    calcParcial('md');
    expect(el('md-parcial-msg').textContent).toBe('Aviso: Cuidado, excede o total (R$ 50,00)');
  });

  it('(e) status diferente de Parcial não mostra a mensagem', () => {
    const { toggleParcial, el } = carregar({ valores: { 'md-pgto-status': 'Pendente' } });
    toggleParcial('md');
    expect(el('md-parcial-grp').style.display).toBe('none');
    expect(el('md-parcial-msg').style.display).toBe('none');
    expect(el('md-parcial-msg').textContent).toBe('');
  });
});
