// tests/almoco-parcial-falta-pagar.test.js
// Almoço parcial: selecionar "Parcial" deve mostrar a mensagem "Falta Pagar"
// com total − pago e atualizá-la enquanto se digita (fix/almoco-parcial-falta-pagar).
// Antes, toggleAlmocoParcial só alternava a visibilidade do grupo; não existia
// al-parcial-msg e al-valpago não tinha oninput — espelha o padrão da medição
// (correção nº 4: calcParcial + md-parcial-msg). O total do almoço é
// quantidade × valor unitário (mesma fonte de calcAlmocoTotal e de saveAlmoco:
// vtotal = qtd * vunit). A mensagem concorda com a regra única de valpago por
// status (nº 11): Pago = total, Parcial mantém o digitado com teto, demais = 0.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseMoney, formatMoneyBR } from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');
const modal = fs.readFileSync(path.join(root, 'public/modals/modal-almoco.html'), 'utf8');

const codigoParcial = appSrc.slice(
  // O toggleParcial chama syncValpagoPorStatus (fix/valpago-segue-status),
  // definido logo acima dele — o slice precisa incluir o helper.
  appSrc.indexOf('// Regra única de valpago por status (fix/valpago-segue-status)'),
  appSrc.indexOf('// ==================== CÁLCULOS DE FORMULÁRIO ====================')
);
const codigoAlmoco = appSrc.slice(
  appSrc.indexOf('function calcAlmocoTotal() {'),
  appSrc.indexOf('async function saveAlmoco')
);

function mkEl(value = '') {
  return { value, textContent: '', style: {} };
}

function carregar({ valores = {}, semVtotal = false } = {}) {
  const els = {};
  const defaults = {
    'al-status': 'Parcial',
    'al-valpago': '80',
    'al-qtd': '10',
    'al-vunit': '20',
    'al-vtotal': '200.00',
    ...valores
  };
  const el = (id) => {
    if (!(id in els)) els[id] = mkEl(defaults[id] ?? '');
    return els[id];
  };
  const document = {
    getElementById: (id) => {
      if (semVtotal && id === 'al-vtotal') return null;
      return el(id);
    }
  };
  const fakeWindow = {};
  const fabrica = new Function(
    'window', 'document', 'parseMoney', 'formatMoneyBR',
    codigoParcial + '\n' + codigoAlmoco + '\nreturn { calcParcial: window.calcParcial, toggleAlmocoParcial: window.toggleAlmocoParcial, calcAlmocoTotal };'
  );
  const api = fabrica(fakeWindow, document, parseMoney, formatMoneyBR);
  return { ...api, el };
}

describe('modal de almoço — mensagem de Falta Pagar', () => {
  it('tem o elemento al-parcial-msg e o oninput no al-valpago', () => {
    expect(modal).toContain('id="al-parcial-msg"');
    expect(modal).toContain('id="al-valpago"');
    const idxInput = modal.indexOf('id="al-valpago"');
    expect(modal.slice(idxInput, idxInput + 200)).toContain("oninput=\"calcParcial('al')\"");
    const idxGrp = modal.indexOf('id="al-parcial-grp"');
    const idxMsg = modal.indexOf('id="al-parcial-msg"');
    expect(idxGrp).toBeGreaterThan(-1);
    expect(idxMsg).toBeGreaterThan(idxGrp);
  });
});

describe("calcParcial('al') — Falta Pagar do almoço parcial", () => {
  it('(a) selecionar "Parcial" mostra Falta Pagar R$ 120,00 (total 200 − pago 80)', () => {
    const { toggleAlmocoParcial, el } = carregar();
    expect(() => toggleAlmocoParcial()).not.toThrow();
    expect(el('al-parcial-grp').style.display).toBe('');
    expect(el('al-parcial-msg').style.display).toBe('');
    expect(el('al-parcial-msg').textContent).toBe('Aviso: Falta Pagar R$ 120,00');
  });

  it('(b) mudar o valor pago atualiza a mensagem', () => {
    const { calcParcial, el } = carregar();
    calcParcial('al');
    expect(el('al-parcial-msg').textContent).toBe('Aviso: Falta Pagar R$ 120,00');
    el('al-valpago').value = '200';
    calcParcial('al');
    expect(el('al-parcial-msg').textContent).toBe('Aviso: Totalmente quitado.');
    el('al-valpago').value = '250';
    calcParcial('al');
    expect(el('al-parcial-msg').textContent).toBe('Aviso: Cuidado, excede o total (R$ 50,00)');
  });

  it('(c) pagar o total mostra quitado', () => {
    const { calcParcial, el } = carregar({ valores: { 'al-valpago': '200' } });
    calcParcial('al');
    expect(el('al-parcial-msg').textContent).toBe('Aviso: Totalmente quitado.');
  });

  it('(d) status diferente de Parcial esconde grupo e mensagem', () => {
    const { toggleAlmocoParcial, el } = carregar({ valores: { 'al-status': 'Pendente' } });
    toggleAlmocoParcial();
    expect(el('al-parcial-grp').style.display).toBe('none');
    expect(el('al-parcial-msg').style.display).toBe('none');
    expect(el('al-parcial-msg').textContent).toBe('');
  });

  it('(e) sem o campo al-vtotal, o total é quantidade × valor unitário', () => {
    const { calcParcial, el } = carregar({ semVtotal: true });
    calcParcial('al');
    // fallback: 10 × 20 = 200; pago 80
    expect(el('al-parcial-msg').textContent).toBe('Aviso: Falta Pagar R$ 120,00');
  });

  it('(f) calcAlmocoTotal atualiza a mensagem quando o total muda em Parcial', () => {
    const { calcAlmocoTotal, el } = carregar();
    // estado inicial: total 200, pago 80
    calcAlmocoTotal();
    expect(el('al-vtotal').value).toBe('200,00');
    expect(el('al-parcial-msg').textContent).toBe('Aviso: Falta Pagar R$ 120,00');
    // muda a quantidade: total passa a 15 × 20 = 300
    el('al-qtd').value = '15';
    calcAlmocoTotal();
    expect(el('al-vtotal').value).toBe('300,00');
    expect(el('al-parcial-msg').textContent).toBe('Aviso: Falta Pagar R$ 220,00');
  });

  it('(g) a mensagem concorda com syncValpagoPorStatus: Pago preenche o total', () => {
    const { toggleAlmocoParcial, el } = carregar({ valores: { 'al-status': 'Pago', 'al-valpago': '0' } });
    toggleAlmocoParcial();
    // Pago -> valpago vira o total; grupo e mensagem ficam escondidos
    expect(el('al-valpago').value).toBe('200,00');
    expect(el('al-parcial-grp').style.display).toBe('none');
    expect(el('al-parcial-msg').style.display).toBe('none');
  });
});
