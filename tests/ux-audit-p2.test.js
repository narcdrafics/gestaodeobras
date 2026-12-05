// Regressões das tarefas P2 aplicadas a partir da auditoria de UX.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import './utils_wrapper.js';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');
const appCss = read('public/css/app.css');
const almocoHtml = read('public/modals/modal-almoco.html');

function evalApp(sliceStart, sliceEnd, name) {
  const start = appSrc.indexOf(sliceStart);
  const end = appSrc.indexOf(sliceEnd, start);
  expect(start, `trecho não encontrado: ${sliceStart}`).toBeGreaterThan(-1);
  expect(end, `fim do trecho não encontrado: ${sliceEnd}`).toBeGreaterThan(start);
  new Function(appSrc.slice(start, end))();
  if (name && typeof window[name] !== 'function') {
    throw new Error(`função ${name} não foi definida`);
  }
}

describe('P2-033 — almoço parcial mostra Falta Pagar', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <input id="al-vtotal" value="100">
      <input id="al-valpago" value="30">
      <div id="al-parcial-msg"></div>`;
  });

  it('o modal tem a mensagem e o campo recalcula ao digitar', () => {
    expect(almocoHtml).toContain('id="al-parcial-msg"');
    expect(almocoHtml).toMatch(/id="al-valpago"[^>]*oninput="calcParcial\('al'\)"/);
  });

  it('calcParcial("al") mostra Falta Pagar R$ 70,00', () => {
    evalApp('window.calcParcial = function (prefix)', '// ==================== CÁLCULOS DE FORMULÁRIO', 'calcParcial');
    window.calcParcial('al');
    const msg = document.getElementById('al-parcial-msg').textContent;
    expect(msg).toContain('Falta Pagar R$ 70,00');
  });

  it('toggleAlmocoParcial calcula e exibe a mensagem', () => {
    document.body.innerHTML += `<select id="al-status"><option>Parcial</option></select>
      <div id="al-parcial-grp"></div>`;
    document.getElementById('al-status').value = 'Parcial';
    evalApp('window.calcParcial = function (prefix)', '// ==================== CÁLCULOS DE FORMULÁRIO', 'calcParcial');
    evalApp('window.toggleAlmocoParcial = function ()', 'async function saveAlmoco', 'toggleAlmocoParcial');
    window.toggleAlmocoParcial();
    expect(document.getElementById('al-parcial-grp').style.display).toBe('');
    expect(document.getElementById('al-parcial-msg').style.display).toBe('');
    expect(document.getElementById('al-parcial-msg').textContent).toContain('Falta Pagar');
  });
});

describe('P2-053 — variáveis e classe indefinidas', () => {
  it('--accent-rgb é definido no tema padrão e em cada tema', () => {
    expect(appCss).toMatch(/:root\s*\{[^}]*--accent-rgb:\s*242,\s*107,\s*29/);
    expect(appCss).toMatch(/:root\[data-theme="indigo"\][^}]*--accent-rgb:\s*74,\s*158,\s*255/);
    expect(appCss).toMatch(/:root\[data-theme="amber"\][^}]*--accent-rgb:\s*255,\s*179,\s*71/);
    expect(appCss).toMatch(/:root\[data-theme="emerald"\][^}]*--accent-rgb:\s*16,\s*185,\s*129/);
  });

  it('não resta var(--primary) e .form-control-sm existe', () => {
    expect(appCss).not.toContain('var(--primary)');
    expect(almocoHtml).not.toContain('var(--primary)');
    expect(read('public/modals/modal-presenca.html')).not.toContain('var(--primary)');
    expect(appCss).toMatch(/\.form-control-sm\s*\{/);
  });
});

describe('P2-044/054 — foco visível e rodapé fixo do modal', () => {
  it('há :focus-visible global e o acordeão não remove o foco', () => {
    expect(appCss).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--accent\)/);
    expect(appCss).not.toMatch(/\.db-alert-toggle\s*\{[^}]*outline:\s*none/);
  });

  it('modal em coluna e footer sticky com fundo do tema', () => {
    expect(appCss).toMatch(/\.modal,\s*\.modal-box\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column/);
    expect(appCss).toMatch(/\.modal-footer\s*\{[^}]*position:\s*sticky;[^}]*bottom:\s*0/);
    expect(appCss).toMatch(/\.app-shell-ux \.modal \.modal-footer[^{]*\{[^}]*background:\s*#fff/);
  });
});

describe('P2-055 — estados vazios e carregamento padronizados', () => {
  it('define ui-empty-state, título, texto e ui-loading', () => {
    expect(appCss).toMatch(/\.ui-empty-state\s*\{[^}]*align-items:\s*center/);
    expect(appCss).toMatch(/\.ui-empty-title\s*\{[^}]*font-weight:\s*700/);
    expect(appCss).toMatch(/\.ui-empty-text\s*\{[^}]*max-width:/);
    expect(appCss).toMatch(/\.ui-loading\s*\{[^}]*display:\s*flex/);
  });
});
