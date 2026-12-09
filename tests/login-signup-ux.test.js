// Cadastro não deve herdar controles do login (ex.: "Esqueceu?"), e os inputs
// precisam respeitar a largura do container (box-sizing) para não vazar no mobile.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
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
    <button id="btn-google"><img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" alt="Google">Continuar com Google</button>
    <p id="form-subtitle"></p>
    <div id="switch-container"></div>
    <p id="header-switch"></p>
    <h2 id="auth-title"></h2>
    <div id="login-error"></div>
    <a id="forgot-password-link">Esqueceu?</a>
  `;
  window.eval(`${script}\nwindow.switchTab = switchTab;\nwindow.handleAuthAction = handleAuthAction;\nwindow.handleGoogleLogin = handleGoogleLogin;`);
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

describe('primeiro clique — aguarda o script de autenticação', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    delete window.doEmailLogin;
    delete window.doEmailSignup;
    delete window.doGoogleLogin;
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    delete window.doEmailLogin;
    delete window.doEmailSignup;
    delete window.doGoogleLogin;
  });

  it('mostra "Carregando..." no botão e não lança erro quando doEmailLogin ainda não existe', () => {
    const btn = document.getElementById('btn-action');
    btn.textContent = 'Acessar Painel';

    expect(() => window.handleAuthAction()).not.toThrow();
    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toBe('Carregando...');
    expect(document.getElementById('login-error').style.display).not.toBe('block');
  });

  it('chama doEmailLogin quando o script chega', () => {
    const btn = document.getElementById('btn-action');
    btn.textContent = 'Acessar Painel';
    const login = vi.fn();
    window.handleAuthAction();
    expect(login).not.toHaveBeenCalled();

    window.doEmailLogin = login;
    vi.advanceTimersByTime(100);

    expect(login).toHaveBeenCalledTimes(1);
    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toBe('Acessar Painel');
  });

  it('no cadastro, aguarda doEmailSignup', () => {
    window.switchTab('signup');
    const btn = document.getElementById('btn-action');
    expect(btn.textContent).toBe('Criar Conta');
    const signup = vi.fn();
    window.handleAuthAction();
    expect(btn.textContent).toBe('Carregando...');

    window.doEmailSignup = signup;
    vi.advanceTimersByTime(100);

    expect(signup).toHaveBeenCalledTimes(1);
    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toBe('Criar Conta');
  });

  it('no timeout, restaura o botão e mostra erro visível', () => {
    const btn = document.getElementById('btn-action');
    btn.textContent = 'Acessar Painel';
    window.handleAuthAction();

    vi.advanceTimersByTime(10000);

    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toBe('Acessar Painel');
    const erro = document.getElementById('login-error');
    expect(erro.textContent).toBe('Não foi possível carregar o login. Recarregue a página e tente novamente.');
    expect(erro.style.display).toBe('block');
  });

  it('botão do Google aguarda doGoogleLogin e chama quando chega', () => {
    const btn = document.getElementById('btn-google');
    const google = vi.fn();
    window.handleGoogleLogin();
    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toBe('Carregando...');

    window.doGoogleLogin = google;
    vi.advanceTimersByTime(100);

    expect(google).toHaveBeenCalledTimes(1);
    expect(btn.disabled).toBe(false);
    expect(btn.innerHTML).toContain('Continuar com Google');
    expect(btn.querySelector('img')).not.toBeNull();
  });

  it('botão do Google restaura o conteúdo e mostra erro no timeout', () => {
    const btn = document.getElementById('btn-google');
    window.handleGoogleLogin();

    vi.advanceTimersByTime(10000);

    expect(btn.disabled).toBe(false);
    expect(btn.innerHTML).toContain('Continuar com Google');
    expect(btn.querySelector('img')).not.toBeNull();
    expect(document.getElementById('login-error').style.display).toBe('block');
  });
});
