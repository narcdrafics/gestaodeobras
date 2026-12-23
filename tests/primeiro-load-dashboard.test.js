// Primeiro load pós-login: o painel não pode pintar zerado antes dos dados.
// Cobre o gate de primeiro sync (dbReadyPromise em data_core.js + espera em
// auth_core.js), o retry do primeiro `value` nulo e o re-anexo do listener
// após PERMISSION_DENIED. Segue o padrão dos demais testes: fatia as funções
// do fonte com `new Function` e roda em jsdom com Firebase fakeado.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}

import '../public/js/utils.module.js?primeiro-load';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const dataSrc = read('public/js/data_core.js');
const authSrc = read('public/js/auth_core.js');

// staticDB é definido antes da fatia (linha 7) e o slice o referencia.
// Avalia o literal real do fonte e o expõe como global antes da fatia.
const STATIC_DB_SRC = dataSrc.slice(
  dataSrc.indexOf('const staticDB = {'),
  dataSrc.indexOf('const firebaseConfig')
);

// Fatia de data_core.js: do `dbRef` até antes do IIFE de contexto de subdomínio
// (que faria chamadas de rede ao carregar). Inclui initDB, _onFirebaseValue,
// processCloudUpdate e loadTheme.
const DATA_SLICE = dataSrc.slice(
  dataSrc.indexOf('let dbRef = null;'),
  dataSrc.indexOf('const subdomainContextPromise')
);

// Fatia de auth_core.js: o gate (aguardarPrimeiroSync + carregarPaginaInicial).
const GATE_INICIO = authSrc.indexOf('// Timeout do gate de primeiro sync');
const GATE_SLICE = authSrc.slice(
  GATE_INICIO,
  authSrc.indexOf("window.addEventListener('firebaseSync'", GATE_INICIO)
);

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

async function jaResolvido(promise) {
  let ok = false;
  promise.then(() => { ok = true; });
  await flush();
  return ok;
}

function dadosTenant() {
  return {
    config: { nomeEmpresa: 'Teste', esquemaCores: 'emerald' },
    plano: 'free_trial',
    status: 'ativo',
    trialExpiracao: Date.now() + 30 * 24 * 3600 * 1000,
    usuarios: [{ uid: 'u1', email: 'admin@teste.com', role: 'admin' }],
    obras: [{ cod: 'O1', nome: 'Obra 1', status: 'Em andamento' }],
    trabalhadores: [],
    presenca: [],
    tarefas: [],
    estoque: [],
    movEstoque: [],
    compras: [],
    financeiro: []
  };
}

function criarRefFake() {
  const ref = {
    onCalls: 0,
    onceCalls: 0,
    onceValores: [],
    ouvintes: [],
    erros: [],
    on(event, cb, errCb) {
      ref.onCalls += 1;
      ref.ouvintes.push(cb);
      if (typeof errCb === 'function') ref.erros.push(errCb);
    },
    off() { ref.ouvintes = []; ref.erros = []; },
    once() {
      ref.onceCalls += 1;
      const valor = ref.onceValores.length ? ref.onceValores.shift() : null;
      return Promise.resolve({ val: () => valor });
    },
    emitirValor(valor) {
      ref.ouvintes.forEach((cb) => cb({ val: () => valor }));
    },
    emitirErro(erro) {
      const cb = ref.erros[ref.erros.length - 1];
      if (cb) cb(erro);
    }
  };
  return ref;
}

describe('primeiro load — dbReadyPromise (data_core.js)', () => {
  let refs;
  let currentUser;

  function carregarDataCore() {
    refs = {};
    currentUser = { getIdToken: vi.fn(() => Promise.resolve('token-novo')) };
    globalThis.firebase = {
      database: () => ({
        ref: (path) => {
          if (!refs[path]) refs[path] = criarRefFake();
          return refs[path];
        }
      }),
      auth: () => ({ currentUser })
    };
    // Fora da fatia: stubs mínimos para aplicarEscopoLocal.
    globalThis._sessionRole = () => 'admin';
    globalThis.sanitizeComprasForRole = (db) => db;
    globalThis.modulosRhSessao = () => ({});
    globalThis.toast = vi.fn();
    // _ignoreNextEcho é declarado depois do fim da fatia (linha ~733).
    globalThis._ignoreNextEcho = false;
    sessionStorage.setItem('gestaoUser', JSON.stringify({
      uid: 'u1', email: 'admin@teste.com', role: 'admin', tenantId: 't1'
    }));
    new Function(`${STATIC_DB_SRC};globalThis.staticDB = staticDB;`)();
    new Function(`${DATA_SLICE};window.__test = { initDB, getDB: () => DB, getIsFirstLoad: () => isFirstLoad };`)();
  }

  beforeEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
    localStorage.clear();
    sessionStorage.clear();
    delete window.dbReadyPromise;
    carregarDataCore();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('dbReadyPromise fica pendente até o primeiro value com dados', async () => {
    window.__test.initDB('t1');
    expect(await jaResolvido(window.dbReadyPromise)).toBe(false);
    expect(window.__test.getDB().obras).toEqual([]);

    refs['tenants/t1'].emitirValor(dadosTenant());
    await flush();

    expect(await jaResolvido(window.dbReadyPromise)).toBe(true);
    expect(window.__test.getIsFirstLoad()).toBe(false);
    expect(window.__test.getDB().obras).toHaveLength(1);
    expect(window.__test.getDB().obras[0].cod).toBe('O1');
  });

  it('primeiro value null agenda re-read e os dados do retry preenchem o DB', async () => {
    vi.useFakeTimers();
    window.__test.initDB('t1');
    refs['tenants/t1'].emitirValor(null);
    await flush();

    // Não selou o vazio: dbReady continua pendente e nenhum once foi feito ainda.
    expect(await jaResolvido(window.dbReadyPromise)).toBe(false);
    expect(refs['tenants/t1'].onceCalls).toBe(0);

    refs['tenants/t1'].onceValores.push(dadosTenant());
    await vi.advanceTimersByTimeAsync(1000);
    await flush();

    expect(refs['tenants/t1'].onceCalls).toBe(1);
    expect(window.__test.getDB().obras).toHaveLength(1);
    expect(await jaResolvido(window.dbReadyPromise)).toBe(true);
  });

  it('value null persistente sela o vazio após as retentativas', async () => {
    vi.useFakeTimers();
    window.__test.initDB('t1');
    refs['tenants/t1'].emitirValor(null);
    await flush();

    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(1000);
      await flush();
    }

    expect(refs['tenants/t1'].onceCalls).toBe(3);
    expect(window.__test.getDB().obras).toEqual([]);
    expect(await jaResolvido(window.dbReadyPromise)).toBe(true);
  });

  it('PERMISSION_DENIED renova o token e re-anexa o listener uma vez', async () => {
    window.__test.initDB('t1');
    const ref = refs['tenants/t1'];
    expect(ref.onCalls).toBe(1);

    ref.emitirErro({ code: 'PERMISSION_DENIED' });
    await flush();

    expect(currentUser.getIdToken).toHaveBeenCalledWith(true);
    expect(ref.onCalls).toBe(2);

    // Segundo erro: sem novo retry, só o toast.
    ref.emitirErro({ code: 'PERMISSION_DENIED' });
    await flush();

    expect(currentUser.getIdToken).toHaveBeenCalledTimes(1);
    expect(ref.onCalls).toBe(2);
    expect(globalThis.toast).toHaveBeenCalledWith('Erro ao ler a nuvem!', 'error');
  });

  it('cache local resolve dbReady sem esperar o RTDB', async () => {
    const cache = { ...dadosTenant(), _tenantId: 't1' };
    localStorage.setItem('gestaoObraDB', JSON.stringify(cache));

    window.__test.initDB('t1');
    await flush();

    expect(window.__test.getDB().obras).toHaveLength(1);
    expect(await jaResolvido(window.dbReadyPromise)).toBe(true);
  });

  it('tenant bloqueado resolve dbReady (a tela de bloqueio já foi renderizada)', async () => {
    window.__test.initDB('t1');
    refs['tenants/t1'].emitirValor({ ...dadosTenant(), billingState: 'bloqueado' });
    await flush();

    expect(await jaResolvido(window.dbReadyPromise)).toBe(true);
  });
});

describe('primeiro load — gate antes do showPage (auth_core.js)', () => {
  function carregarGate() {
    document.body.innerHTML = '<div id="conteudo-principal"></div>';
    sessionStorage.setItem('gestaoUser', JSON.stringify({
      uid: 'u1', email: 'admin@teste.com', role: 'admin'
    }));
    globalThis.showPage = vi.fn();
    globalThis.normalizeRole = (r) => r;
    globalThis.ROLE_ENCARREGADO = 'encarregado';
    new Function(`${GATE_SLICE};window.__test_gate = { carregarPaginaInicial, aguardarPrimeiroSync };`)();
  }

  beforeEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
    localStorage.clear();
    sessionStorage.clear();
    delete window.dbReadyPromise;
    carregarGate();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('mostra "Carregando seus dados..." e só chama showPage após o primeiro sync', async () => {
    let resolver;
    window.dbReadyPromise = new Promise((r) => { resolver = r; });

    const p = window.__test_gate.carregarPaginaInicial();
    expect(document.getElementById('conteudo-principal').textContent)
      .toContain('Carregando seus dados...');
    expect(globalThis.showPage).not.toHaveBeenCalled();

    resolver();
    await p;

    expect(globalThis.showPage).toHaveBeenCalledTimes(1);
    expect(globalThis.showPage).toHaveBeenCalledWith('dashboard', { substituir: true });
  });

  it('timeout de ~5s abre o painel mesmo sem o primeiro sync', async () => {
    vi.useFakeTimers();
    window.dbReadyPromise = new Promise(() => {});

    const p = window.__test_gate.carregarPaginaInicial();
    expect(globalThis.showPage).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5000);
    await p;

    expect(globalThis.showPage).toHaveBeenCalledWith('dashboard', { substituir: true });
  });

  it('dbReady já resolvido abre o painel sem esperar', async () => {
    window.dbReadyPromise = Promise.resolve();
    await window.__test_gate.carregarPaginaInicial();
    expect(globalThis.showPage).toHaveBeenCalledWith('dashboard', { substituir: true });
  });

  it('destino por papel: super_admin e encarregado', async () => {
    window.dbReadyPromise = Promise.resolve();

    sessionStorage.setItem('gestaoUser', JSON.stringify({ role: 'super_admin' }));
    await window.__test_gate.carregarPaginaInicial();
    expect(globalThis.showPage).toHaveBeenCalledWith('super_admin', { substituir: true });

    globalThis.showPage.mockClear();
    document.getElementById('conteudo-principal').innerHTML = '';
    sessionStorage.setItem('gestaoUser', JSON.stringify({ role: 'encarregado' }));
    await window.__test_gate.carregarPaginaInicial();
    expect(globalThis.showPage).toHaveBeenCalledWith('hoje', { substituir: true });
  });

  it('página já ativa não recarrega nem mostra loading', async () => {
    window.dbReadyPromise = new Promise(() => {});
    document.getElementById('conteudo-principal').innerHTML =
      '<div class="page active" id="page-obras"></div>';

    await window.__test_gate.carregarPaginaInicial();

    expect(globalThis.showPage).not.toHaveBeenCalled();
    expect(document.getElementById('conteudo-principal').textContent)
      .not.toContain('Carregando seus dados...');
  });

  it('banner de cobrança é preservado durante o loading', async () => {
    window.dbReadyPromise = new Promise(() => {});
    document.getElementById('conteudo-principal').innerHTML =
      '<div id="billing-banner-container"><div class="billing-banner">aviso</div></div>';

    window.__test_gate.carregarPaginaInicial();

    const mainEl = document.getElementById('conteudo-principal');
    expect(mainEl.querySelector('#billing-banner-container')).not.toBeNull();
    expect(mainEl.textContent).toContain('Carregando seus dados...');
    expect(globalThis.showPage).not.toHaveBeenCalled();
  });
});

describe('primeiro load — fiação', () => {
  it('setRestrictions delega a página inicial a carregarPaginaInicial', () => {
    const ini = authSrc.indexOf('function setRestrictions');
    const bloco = authSrc.slice(ini, authSrc.indexOf("window.addEventListener('firebaseSync'", ini));
    expect(bloco).toContain('carregarPaginaInicial();');
    expect(bloco).not.toContain("showPage('dashboard')");
    expect(bloco).not.toContain("showPage('hoje')");
    expect(bloco).not.toContain("showPage('super_admin')");
  });

  it('processCloudUpdate resolve o dbReady no primeiro load', () => {
    const ini = dataSrc.indexOf('function processCloudUpdate()');
    const bloco = dataSrc.slice(ini, dataSrc.indexOf('function loadTheme', ini));
    expect(bloco).toContain('_resolverDbReady();');
  });

  it('initDB zera os contadores de retry por tenant', () => {
    const ini = dataSrc.indexOf('function initDB(');
    const bloco = dataSrc.slice(ini, dataSrc.indexOf('function _onBillingStateValue', ini));
    expect(bloco).toContain('_nullReadRetries = 0;');
    expect(bloco).toContain('_permissionRetryDone = false;');
  });
});
