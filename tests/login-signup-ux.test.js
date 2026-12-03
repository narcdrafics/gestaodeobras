// Cadastro não deve herdar controles do login (ex.: "Esqueceu?"), e os inputs
// precisam respeitar a largura do container (box-sizing) para não vazar no mobile.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const loginHtml = read('public/login.html');
const landingCss = read('public/css/landing.css');
const landing = read('public/index.html');

function mountLoginScript() {
  const match = loginHtml.match(/<script>\s*let currentMode[\s\S]*?<\/script>/);
  if (!match) throw new Error('script de autenticação não encontrado');
  const script = match[0].replace(/^<script>/, '').replace(/<\/script>$/, '');
  document.body.innerHTML = `
    <div id="field-name" style="display:none;"></div>
    <button id="btn-action"></button>
    <p id="form-subtitle"></p>
    <div id="switch-container"></div>
    <p id="header-switch"></p>
    <h2 id="auth-title"></h2>
    <div id="login-error"></div>
    <a id="forgot-password-link">Esqueceu?</a>
  `;
  window.eval(`${script}\nwindow.switchTab = switchTab;`);
}

describe('cadastro — UX do formulário', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/login');
    mountLoginScript();
  });

  it('esconde "Esqueceu?" no cadastro e mostra no login', () => {
    const forgot = document.getElementById('forgot-password-link');

    window.switchTab('signup');
    expect(forgot.style.display).toBe('none');
    expect(document.getElementById('auth-title').textContent).toBe('Crie sua conta');
    expect(document.getElementById('field-name').style.display).toBe('block');

    window.switchTab('login');
    expect(forgot.style.display).toBe('inline');
    expect(document.getElementById('auth-title').textContent).toBe('Bem-vindo de volta');
    expect(document.getElementById('field-name').style.display).toBe('none');
  });

  it('normaliza a URL do cadastro para ?mode=signup, sem hash', () => {
    window.history.replaceState(null, '', '/login#signup');
    window.switchTab('signup');
    expect(window.location.hash).toBe('');
    expect(window.location.search).toBe('?mode=signup');

    window.switchTab('login');
    expect(window.location.hash).toBe('');
    expect(window.location.search).toBe('');
  });

  it('mantém compatibilidade com link antigo login#signup', () => {
    expect(loginHtml).toContain("window.location.hash === '#signup'");
    expect(loginHtml).toContain("switchTab('signup')");
    expect(landing).toContain('login?mode=signup');
    expect(landing).not.toContain('login#signup');
  });

  it('aplica border-box e limita inputs ao container', () => {
    expect(landingCss).toContain('*, *::before, *::after { box-sizing: border-box; }');
    expect(landingCss).toContain('#login-form input, #recovery-panel input { max-width: 100%; }');
  });
});
