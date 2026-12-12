// Regressão da extração do 1e2263c: validação inline `exigir`.
//
// Campo obrigatório vazio é marcado inline (is-invalid + aria-invalid),
// recebe foco e mostra o toast; ao corrigir, a marcação some. A marcação
// é só visual e não pode contar como alteração no snapshot de descarte
// dos modais (senão abrir, tentar salvar vazio e fechar perguntaria
// "Descartar?" sobre um formulário intacto).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { exigir, parseMoney } from './utils_wrapper.js';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');

const el = (id) => document.getElementById(id);

describe('exigir (validação inline)', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <input class="form-control" id="nome" value="">
      <select class="form-control" id="obra">
        <option value="">Selecione</option>
        <option value="OB1">Casa 1</option>
      </select>`;
    globalThis.toast = vi.fn();
  });

  it('campo vazio: retorna false, marca is-invalid/aria-invalid, foca e avisa', () => {
    expect(exigir('nome', 'Informe o nome')).toBe(false);
    expect(el('nome').classList.contains('is-invalid')).toBe(true);
    expect(el('nome').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(el('nome'));
    expect(globalThis.toast).toHaveBeenCalledWith('Informe o nome', 'error');
  });

  it('só espaços continua inválido; campo preenchido retorna true sem marcar', () => {
    el('nome').value = '   ';
    expect(exigir('nome', 'Informe o nome')).toBe(false);
    expect(el('nome').classList.contains('is-invalid')).toBe(true);

    el('nome').value = 'Maria Silva';
    expect(exigir('nome', 'Informe o nome')).toBe(true);
    expect(el('nome').classList.contains('is-invalid')).toBe(false);
    expect(el('nome').hasAttribute('aria-invalid')).toBe(false);
  });

  it('corrigir o campo limpa a marcação (input); apagar de novo mantém', () => {
    expect(exigir('nome', 'Informe o nome')).toBe(false);

    el('nome').value = 'Maria';
    el('nome').dispatchEvent(new Event('input', { bubbles: true }));
    expect(el('nome').classList.contains('is-invalid')).toBe(false);
    expect(el('nome').hasAttribute('aria-invalid')).toBe(false);

    expect(exigir('nome', 'Informe o nome')).toBe(true);
    el('nome').value = '';
    expect(exigir('nome', 'Informe o nome')).toBe(false);
    el('nome').dispatchEvent(new Event('input', { bubbles: true }));
    expect(el('nome').classList.contains('is-invalid')).toBe(true);
    expect(el('nome').getAttribute('aria-invalid')).toBe('true');
  });

  it('select: vazio marca, escolher limpa (change)', () => {
    expect(exigir('obra', 'Selecione a obra')).toBe(false);
    expect(el('obra').classList.contains('is-invalid')).toBe(true);

    el('obra').value = 'OB1';
    el('obra').dispatchEvent(new Event('change', { bubbles: true }));
    expect(el('obra').classList.contains('is-invalid')).toBe(false);
    expect(el('obra').hasAttribute('aria-invalid')).toBe(false);
    expect(exigir('obra', 'Selecione a obra')).toBe(true);
  });

  it('marcação de validação não dispara a confirmação de descarte', () => {
    document.body.innerHTML = `
      <div class="modal-overlay open" id="modal-container">
        <div class="modal" id="modal-content">
          <input class="form-control" id="tr-nome" value="">
          <input class="form-control" id="tr-diaria" data-money="1" value="100,00">
        </div>
      </div>`;

    // Extrai o bloco real do snapshot de descarte do app_core.js.
    const ini = appSrc.indexOf('// ==================== CONFIRMAÇÃO DE DESCARTE DE MODAIS');
    const fim = appSrc.indexOf('\nasync function openModal(id) {');
    expect(ini).toBeGreaterThan(-1);
    expect(fim).toBeGreaterThan(ini);
    const doc = {
      getElementById: (id) => document.getElementById(id),
      addEventListener: () => {}
    };
    const api = new Function('window', 'document', 'parseMoney',
      appSrc.slice(ini, fim) +
      '\nreturn { capturarSnapshotModal, modalEstaMudado };'
    )({}, doc, parseMoney);

    api.capturarSnapshotModal(el('modal-content'));
    expect(api.modalEstaMudado()).toBe(false);

    // Tentar salvar com nome vazio marca o campo, mas não altera valor:
    // fechar em seguida não pode perguntar "Descartar?".
    expect(exigir('tr-nome', 'Informe o nome completo')).toBe(false);
    expect(el('tr-nome').classList.contains('is-invalid')).toBe(true);
    expect(api.modalEstaMudado()).toBe(false);
  });

  it('save* validam os campos obrigatórios do original e o CSS marca o inválido', () => {
    for (const id of [
      'ob-cod', 'ob-nome', 'tr-cod', 'tr-nome', 'tf-obra', 'tf-desc',
      'cp-obra', 'cp-mat', 'fn-data', 'fn-obra', 'fn-desc',
      'oc-obra', 'oc-etapa', 'oc-desc'
    ]) {
      expect(appSrc, `exigir('${id}')`).toContain(`exigir('${id}'`);
    }
    const css = read('public/css/app.css');
    expect(css).toContain('.form-control.is-invalid');
    expect(css).toContain('.form-control[aria-invalid="true"]');
  });
});
