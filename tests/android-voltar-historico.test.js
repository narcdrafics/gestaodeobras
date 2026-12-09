// Botão Voltar no Android: dentro do painel, o Voltar volta para a tela
// anterior do app em vez de sair para o login; e um usuário já autenticado
// que cai no /login é devolvido ao /app (sem interromper cadastro nem
// auto-login por código).
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appCore = read('public/js/app_core.js');
const auth = read('public/js/auth_core.js');

function extrairBlocoHistorico() {
  const inicio = appCore.indexOf('// [inicio-historico-navegacao]');
  const fim = appCore.indexOf('// [fim-historico-navegacao]');
  if (inicio < 0 || fim <= inicio) throw new Error('bloco de histórico não encontrado em app_core.js');
  return appCore.slice(inicio, fim);
}

function montarHistorico() {
  window.__paginaAtual = undefined;
  window.showPage = vi.fn(() => Promise.resolve());
  window.eval(extrairBlocoHistorico());
}

function extrairPodeVoltar() {
  const m = auth.match(/function podeVoltarParaApp\(\) \{[\s\S]*?\n\}/);
  if (!m) throw new Error('podeVoltarParaApp não encontrada em auth_core.js');
  return m[0];
}

describe('histórico de navegação do app (Voltar)', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/app');
    window.__paginaAtual = undefined;
    delete window.__historicoNavegacao;
    delete window.paginaAppValida;
  });

  it('empilha as telas e o popstate restaura a anterior sem empilhar', () => {
    montarHistorico();
    const { registrarPaginaNoHistorico } = window.__historicoNavegacao;
    registrarPaginaNoHistorico('dashboard', false);
    registrarPaginaNoHistorico('obras', false);
    expect(window.location.hash).toBe('#/obras');
    expect(window.history.state).toEqual({ page: 'obras' });
    window.__paginaAtual = 'obras';
    window.dispatchEvent(new window.PopStateEvent('popstate', { state: { page: 'dashboard' } }));
    expect(window.showPage).toHaveBeenCalledWith('dashboard', { doHistorico: true });
  });

  it('a primeira tela usa replaceState (não duplica a entrada do /app)', () => {
    montarHistorico();
    const { registrarPaginaNoHistorico } = window.__historicoNavegacao;
    const antes = window.history.length;
    registrarPaginaNoHistorico('dashboard', true);
    expect(window.history.length).toBe(antes);
    expect(window.location.hash).toBe('#/dashboard');
  });

  it('paginaDaHash só aceita telas válidas', () => {
    montarHistorico();
    const { paginaDaHash } = window.__historicoNavegacao;
    window.history.replaceState(null, '', '/app#/obras');
    expect(paginaDaHash()).toBe('obras');
    window.history.replaceState(null, '', '/app#/inexistente');
    expect(paginaDaHash()).toBeNull();
    window.history.replaceState(null, '', '/app');
    expect(paginaDaHash()).toBeNull();
  });

  it('popstate com estado inválido não navega', () => {
    montarHistorico();
    window.__paginaAtual = 'dashboard';
    window.dispatchEvent(new window.PopStateEvent('popstate', { state: { page: 'inexistente' } }));
    expect(window.showPage).not.toHaveBeenCalled();
  });

  it('showPage registra a tela no histórico (fonte)', () => {
    expect(appCore).toContain('window.showPage = async function (id, opts)');
    expect(appCore).toContain('registrarPaginaNoHistorico(id, !!(opts && opts.substituir))');
    expect(appCore).toContain("window.showPage(id, { doHistorico: true })");
  });

  it('a página inicial usa replace e honra #/tela válida (fonte)', () => {
    expect(auth).toContain('showPage(destino, { substituir: true })');
    expect(auth).toContain('window.paginaAppValida(hash[1])');
  });
});

describe('retorno automático do /login para o /app', () => {
  function podeVoltar(url, flags = {}) {
    window.history.replaceState(null, '', url);
    window.isSignupProcess = flags.isSignupProcess;
    window.__trocaCodigoAutoLogin = flags.trocaCodigo;
    window.eval(`${extrairPodeVoltar()}\nwindow.__podeVoltarParaApp = podeVoltarParaApp;`);
    return window.__podeVoltarParaApp();
  }

  it('devolve usuário autenticado ao /app no caso normal', () => {
    expect(podeVoltar('/login')).toBe(true);
  });

  it('não interrompe o cadastro (?mode=signup / isSignupProcess)', () => {
    expect(podeVoltar('/login?mode=signup')).toBe(false);
    expect(podeVoltar('/login', { isSignupProcess: true })).toBe(false);
  });

  it('não interrompe a troca do código de auto-login (?code= / flag)', () => {
    expect(podeVoltar('/login?code=abc123')).toBe(false);
    expect(podeVoltar('/login', { trocaCodigo: true })).toBe(false);
  });

  it('checkAuth roda também nas telas de login e o retorno usa replace (fonte)', () => {
    expect(auth).toContain('if (isApp || isLoginPage || isAdminLoginPage) {');
    expect(auth).toContain("if (podeVoltarParaApp()) window.location.replace('app');");
    expect(auth).not.toContain("window.location.href = 'app';");
  });

  it('a reidratação não devolve para o /app na tela de login (fonte)', () => {
    const reidratacao = auth.slice(auth.indexOf('// NO sessionStorage BUT VALID FIREBASE AUTO-SSO TOKEN EXISTS'));
    expect(reidratacao).not.toContain("window.location.href = 'app';");
    expect(reidratacao).toContain('O retorno automático acontece pelo ramo da sessão local acima.');
  });
});
