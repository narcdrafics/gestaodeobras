// tests/modais-confirmacao-descarte.test.js
// Confirmação de descarte de modais (resgate do PR #9, aprovado pelo Tony):
// formulário alterado pergunta antes de fechar sem salvar; modal intacto
// fecha direto; salvar fecha sem perguntar; formatação automática de
// dinheiro não conta como alteração.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseMoney } from './utils_wrapper.js';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');

// Extrai o bloco da confirmação + closeModal e executa sobre o DOM do jsdom.
function carregar(confirmar) {
  const iniBloco = appSrc.indexOf('// ==================== CONFIRMAÇÃO DE DESCARTE DE MODAIS');
  const fimBloco = appSrc.indexOf('\nasync function openModal(id) {');
  const iniClose = appSrc.indexOf('\nasync function closeModal(id) {');
  const fimClose = appSrc.indexOf('\nfunction filterTrabByObra() {');
  expect(iniBloco).toBeGreaterThan(-1);
  expect(fimBloco).toBeGreaterThan(iniBloco);
  expect(iniClose).toBeGreaterThan(-1);
  expect(fimClose).toBeGreaterThan(iniClose);
  const codigo = appSrc.slice(iniBloco, fimBloco) + appSrc.slice(iniClose, fimClose);

  const handlers = [];
  const doc = {
    getElementById: (id) => document.getElementById(id),
    addEventListener: (ev, fn) => { if (ev === 'keydown') handlers.push(fn); }
  };
  const win = {};
  // Diálogo próprio (pacote 3 da auditoria de UX): assíncrono, resolve
  // true = descartar, false = continuar editando.
  const confirmMock = vi.fn(async () => confirmar);
  const api = new Function('window', 'document', 'confirmarAcao', 'parseMoney',
    codigo + '\nreturn { capturarSnapshotModal, modalEstaMudado, fecharModalSalvo, closeModal,' +
    ' abrir: (id) => { _modalAbertoId = id; capturarSnapshotModal(document.getElementById("modal-content")); } };'
  )(win, doc, confirmMock, parseMoney);
  return { ...api, win, confirmMock, handlers };
}

function montarModal() {
  document.body.innerHTML = `
    <div class="modal-overlay open" id="modal-container">
      <div class="modal" id="modal-content">
        <input id="nome" value="Maria Silva">
        <input id="diaria" data-money="1" value="100,00">
        <input id="total" data-money="1" value="100,00" readonly>
        <select id="obra">
          <option value="OB1" selected>Casa 1</option>
          <option value="OB2">Casa 2</option>
        </select>
        <input type="radio" name="modo" value="individual" checked>
        <input type="radio" name="modo" value="massa">
        <label><input type="checkbox" class="usr-modulo-chk" value="funcionarios" checked> Funcionários</label>
        <label><input type="checkbox" class="usr-modulo-chk" value="financeiro"> Financeiro</label>
        <select id="obras" multiple>
          <option value="OB1" selected>Casa 1</option>
          <option value="OB2">Casa 2</option>
          <option value="OB3" selected>Casa 3</option>
        </select>
        <textarea id="obs"></textarea>
        <input type="hidden" id="edit-idx" value="3">
      </div>
    </div>`;
}

const aberto = () => document.getElementById('modal-container').classList.contains('open');
const el = (id) => document.getElementById(id);

describe('confirmação de descarte de modais', () => {
  beforeEach(() => { montarModal(); });

  it('modal intacto fecha direto, sem perguntar', () => {
    const m = carregar(true);
    m.abrir('modal-trabalhador');
    m.closeModal('modal-trabalhador');
    expect(m.confirmMock).not.toHaveBeenCalled();
    expect(aberto()).toBe(false);
  });

  it('modal alterado pergunta; confirmar descarte fecha', async () => {
    const m = carregar(true);
    m.abrir('modal-trabalhador');
    el('nome').value = 'Maria Souza';
    await m.closeModal('modal-trabalhador');
    expect(m.confirmMock).toHaveBeenCalledTimes(1);
    expect(m.confirmMock.mock.calls[0][0]).toMatchObject({
      titulo: 'Descartar alterações?',
      rotuloConfirmar: 'Descartar',
      rotuloCancelar: 'Continuar editando',
      destrutivo: true
    });
    expect(aberto()).toBe(false);
  });

  it('continuar editando mantém o modal aberto com os dados', async () => {
    const m = carregar(false);
    m.abrir('modal-trabalhador');
    el('nome').value = 'Maria Souza';
    await m.closeModal('modal-trabalhador');
    expect(m.confirmMock).toHaveBeenCalledTimes(1);
    expect(aberto()).toBe(true);
    expect(el('nome').value).toBe('Maria Souza');
  });

  it('formatação automática de dinheiro não dispara a pergunta', async () => {
    const m = carregar(true);
    m.abrir('modal-trabalhador');
    el('diaria').value = '100'; // mesmo valor, outro texto (focusout formata)
    expect(m.modalEstaMudado()).toBe(false);
    el('diaria').value = '100.00';
    expect(m.modalEstaMudado()).toBe(false);
    el('diaria').value = '150,00'; // valor de verdade mudou
    expect(m.modalEstaMudado()).toBe(true);
    await m.closeModal('modal-trabalhador');
    expect(m.confirmMock).toHaveBeenCalledTimes(1);
  });

  it('total calculado (readonly) mudando sozinho não pergunta', () => {
    const m = carregar(true);
    m.abrir('modal-trabalhador');
    el('total').value = '250,00';
    m.closeModal('modal-trabalhador');
    expect(m.confirmMock).not.toHaveBeenCalled();
    expect(aberto()).toBe(false);
  });

  it('grupo de radios intacto não marca alteração; trocar marca', () => {
    const m = carregar(true);
    m.abrir('modal-presenca');
    expect(m.modalEstaMudado()).toBe(false);
    document.querySelector('input[name="modo"][value="massa"]').checked = true;
    expect(m.modalEstaMudado()).toBe(true);
  });

  it('checkboxes sem id (listas) intactos não marcam; marcar outro marca', () => {
    const m = carregar(true);
    m.abrir('modal-usuario');
    expect(m.modalEstaMudado()).toBe(false);
    document.querySelector('.usr-modulo-chk[value="financeiro"]').checked = true;
    expect(m.modalEstaMudado()).toBe(true);
  });

  it('select múltiplo: mudar seleção secundária marca alteração', () => {
    const m = carregar(true);
    m.abrir('modal-trabalhador');
    expect(m.modalEstaMudado()).toBe(false);
    el('obras').options[2].selected = false; // desmarca Casa 3
    expect(m.modalEstaMudado()).toBe(true);
  });

  it('salvar (fecharModalSalvo) fecha sem perguntar mesmo alterado', () => {
    const m = carregar(true);
    m.abrir('modal-financeiro');
    el('nome').value = 'Outro nome';
    el('diaria').value = '999,99';
    m.fecharModalSalvo('modal-financeiro');
    expect(m.confirmMock).not.toHaveBeenCalled();
    expect(aberto()).toBe(false);
  });

  it('modal sem formulário (upgrade/PIX) fecha direto', () => {
    document.body.innerHTML = `
      <div class="modal-overlay open" id="modal-container">
        <div class="modal" id="modal-content"><p>Planos e preços</p></div>
      </div>`;
    const m = carregar(true);
    m.abrir('modal-upgrade');
    m.closeModal('modal-upgrade');
    expect(m.confirmMock).not.toHaveBeenCalled();
    expect(aberto()).toBe(false);
  });

  it('Esc passa pela confirmação; sem modal aberto não faz nada', async () => {
    const m = carregar(false);
    m.abrir('modal-tarefa');
    el('nome').value = 'Alterado';
    const esc = () => m.handlers.forEach(fn => fn({ key: 'Escape', preventDefault: () => {} }));
    esc();
    await vi.waitFor(() => expect(m.confirmMock).toHaveBeenCalledTimes(1));
    expect(aberto()).toBe(true); // continuar editando

    const m2 = carregar(true);
    m2.abrir('modal-tarefa');
    el('nome').value = 'Alterado de novo';
    m2.handlers.forEach(fn => fn({ key: 'Escape', preventDefault: () => {} }));
    await vi.waitFor(() => expect(aberto()).toBe(false)); // descartou

    const m3 = carregar(true);
    m3.handlers.forEach(fn => fn({ key: 'Escape', preventDefault: () => {} }));
    expect(m3.confirmMock).not.toHaveBeenCalled();
  });

  it('fechamentos pós-salvar usam fecharModalSalvo; cancelar PIX não', () => {
    const fechamentos = appSrc.match(/fecharModalSalvo\('modal-[a-z-]+'\)/g) || [];
    // 20 + 2 da entrada de estoque (desviado p/ aprovação e sucesso),
    // que entrou no sistema padrão no pacote 3 da auditoria de UX.
    // + 1 da submissão de correção de medição (22/12/2026).
    expect(fechamentos.length).toBe(23);
    expect(appSrc).not.toMatch(/closeModal\('modal-[a-z-]+'\)/);
    // clique fora fecha pelo id aberto, passando pela confirmação
    expect(appSrc).toContain('closeModal(_modalAbertoId)');
    // snapshot é capturado ao abrir, depois do preenchimento de edição
    expect(appSrc).toContain('capturarSnapshotModal(modalContent)');

    const aprov = read('public/js/aprovacoes_ui.js');
    expect(aprov).toContain("fecharModalSalvo('modal-aprovacao')");
    const pix = read('public/js/pix_ui.js');
    expect(pix).toContain("fecharModalSalvo('modal-pix-view')");
    // cancelamento do PIX pelo usuário continua closeModal (pergunta se alterado)
    expect(pix).toMatch(/function cancelPixPayment\(\) \{[^}]*closeModal\('modal-pix-view'\)/);
  });
});
