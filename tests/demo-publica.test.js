// tests/demo-publica.test.js
// Demo pública interativa: landing (campos + link), banner de demo,
// nomes personalizados da sessão e trava da troca de senha.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const landing = read('public/index.html');
const dataCore = read('public/js/data_core.js');
const appCore = read('public/js/app_core.js');
const appCss = read('public/css/app.css');

const slice = (src, inicio, fim) => {
  const i = src.indexOf(inicio);
  const j = fim ? src.indexOf(fim, i) : src.length;
  if (i === -1 || j === -1) throw new Error('marcador não encontrado: ' + inicio);
  return src.slice(i, j);
};

describe('landing — campos e botão da demo', () => {
  it('tem os dois campos opcionais e o botão com o link base da demo', () => {
    expect(landing).toContain('id="demo-empresa"');
    expect(landing).toContain('Nome da sua empresa (opcional)');
    expect(landing).toContain('id="demo-obra"');
    expect(landing).toContain('Nome de uma obra (opcional)');
    expect(landing).toContain('id="btn-demo"');
    expect(landing).toContain('href="https://demonstracao.obrareal.com/login?bemvindo=1&email=demo@obrareal.com"');
    expect(landing).toContain('Ver demonstração');
  });

  it('exibe as credenciais públicas da demo junto ao botão', () => {
    expect(landing).toContain('demo@obrareal.com');
    expect(landing).toContain('DemoReal');
  });

  it('o script da landing monta o link com buildDemoLink quando os campos mudam', () => {
    expect(landing).toContain("getElementById('demo-empresa')");
    expect(landing).toContain("getElementById('demo-obra')");
    expect(landing).toContain('buildDemoLink');
  });
});

// Avalia só o espelho local de billing + o banner, com document/window mockados.
function makeBilling() {
  const src = slice(dataCore, 'function calcularEstadoBillingLocal', 'function getPlanLimits');
  const els = {};
  const documentMock = {
    getElementById: (id) => {
      if (!els[id]) els[id] = { style: {}, innerHTML: '' };
      return els[id];
    }
  };
  const windowMock = {};
  const factory = new Function('window', 'document', 'sessionStorage',
    'function _getBillingSessionUser() { return {}; }\n' +
    "let _currentTenantId = '';\nconst CURRENT_TENANT_ID = '';\n" +
    src + '\nreturn { calcularEstadoBillingLocal, renderBillingEnforcement };');
  const helpers = factory(windowMock, documentMock, undefined);
  return { ...helpers, els, windowMock };
}

describe('banner de demonstração', () => {
  it('tenant demo em somente_leitura mostra o banner de demonstração', () => {
    const { renderBillingEnforcement, els, windowMock } = makeBilling();
    renderBillingEnforcement({ demo: true, billingState: 'somente_leitura', plano: 'ilimitado' });
    expect(windowMock.IS_READONLY_MODE).toBe(true);
    expect(els['billing-banner-container'].style.display).toBe('block');
    expect(els['billing-banner-container'].innerHTML).toContain('Demonstração');
    expect(els['billing-banner-container'].innerHTML).toContain('edições desativadas');
    expect(els['billing-banner-container'].innerHTML).not.toContain('Reativar Plano');
  });

  it('tenant normal em somente_leitura mantém o banner de plano expirado', () => {
    const { renderBillingEnforcement, els } = makeBilling();
    renderBillingEnforcement({ billingState: 'somente_leitura', plano: 'free_trial' });
    expect(els['billing-banner-container'].innerHTML).toContain('Reativar Plano');
    expect(els['billing-banner-container'].innerHTML).not.toContain('Demonstração');
  });

  it('calcularEstadoBillingLocal: demo sem billingState já é somente_leitura', () => {
    const { calcularEstadoBillingLocal } = makeBilling();
    expect(calcularEstadoBillingLocal({ demo: true, plano: 'ilimitado' })).toBe('somente_leitura');
    expect(calcularEstadoBillingLocal({ plano: 'ilimitado' })).toBe('ativo');
  });
});

describe('banner de demonstração — botão cabe no celular', () => {
  it('o banner de demo marca o cartão e o botão com classes próprias, sem nowrap inline', () => {
    const { renderBillingEnforcement, els } = makeBilling();
    renderBillingEnforcement({ demo: true, billingState: 'somente_leitura', plano: 'ilimitado' });
    const html = els['billing-banner-container'].innerHTML;
    expect(html).toContain('demo-banner');
    expect(html).toContain('demo-banner-cta');
    expect(html).toContain('Quero o ObraReal para minha empresa');
    expect(html).not.toContain('white-space:nowrap');
  });

  it('o CSS empilha o botão da demo abaixo do texto no celular, com largura total e texto que quebra', () => {
    const bloco = slice(appCss, '/* Demo pública:', '/* FEATURE GATES');
    expect(bloco).toContain('@media (max-width: 768px)');
    expect(bloco).toContain('.billing-banner.demo-banner {');
    expect(bloco).toContain('flex-direction: column;');
    expect(bloco).toContain('.billing-banner.demo-banner .demo-banner-cta {');
    expect(bloco).toContain('width: 100%;');
    expect(bloco).toContain('white-space: normal;');
  });

  it('o banner de plano expirado não ganha as classes da demo nem muda de marcação', () => {
    const { renderBillingEnforcement, els } = makeBilling();
    renderBillingEnforcement({ billingState: 'somente_leitura', plano: 'free_trial' });
    const html = els['billing-banner-container'].innerHTML;
    expect(html).toContain('Reativar Plano');
    expect(html).not.toContain('demo-banner');
    expect(html).toContain('white-space:nowrap; margin-left:auto;');
  });
});

// Avalia só aplicarNomesDemo, com sessionStorage mockado.
function makeNomesDemo(sessionValues = {}) {
  const src = slice(dataCore, 'function aplicarNomesDemo', '// Handler do estado de cobrança');
  const store = new Map(Object.entries(sessionValues));
  const sessionStorageMock = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  const factory = new Function('sessionStorage', src + '\nreturn aplicarNomesDemo;');
  return { aplicarNomesDemo: factory(sessionStorageMock), store };
}

function demoDB() {
  return {
    demo: true,
    config: { nomeEmpresa: 'Construtora Demonstração' },
    obras: [
      { cod: 'OB1', nome: 'Residencial Vista Verde' },
      { cod: 'OB2', nome: 'Galpão Logístico São Luís' }
    ]
  };
}

describe('aplicarNomesDemo — personalização só na sessão', () => {
  it('usa os nomes informados no lugar dos nomes de exemplo', () => {
    const { aplicarNomesDemo } = makeNomesDemo({
      demoEmpresaNome: 'Acme Construções',
      demoObraNome: 'Casa Verde'
    });
    const db = demoDB();
    aplicarNomesDemo(db);
    expect(db.config.nomeEmpresa).toBe('Acme Construções');
    expect(db.obras[0].nome).toBe('Casa Verde');
    expect(db.obras[1].nome).toBe('Galpão Logístico São Luís');
  });

  it('sem nomes informados, mantém os nomes de exemplo', () => {
    const { aplicarNomesDemo } = makeNomesDemo();
    const db = demoDB();
    aplicarNomesDemo(db);
    expect(db.config.nomeEmpresa).toBe('Construtora Demonstração');
    expect(db.obras[0].nome).toBe('Residencial Vista Verde');
  });

  it('só a primeira obra é renomeada, e tenant normal não é tocado', () => {
    const { aplicarNomesDemo } = makeNomesDemo({
      demoEmpresaNome: 'Acme',
      demoObraNome: 'Casa'
    });
    const normal = { config: { nomeEmpresa: 'Outra' }, obras: [{ cod: 'OB1', nome: 'X' }] };
    aplicarNomesDemo(normal);
    expect(normal.config.nomeEmpresa).toBe('Outra');
    expect(normal.obras[0].nome).toBe('X');
  });

  it('não quebra sem config nem obras', () => {
    const { aplicarNomesDemo } = makeNomesDemo({ demoEmpresaNome: 'Acme', demoObraNome: 'Casa' });
    expect(() => aplicarNomesDemo({ demo: true })).not.toThrow();
    expect(() => aplicarNomesDemo({ demo: true, config: {}, obras: [] })).not.toThrow();
    expect(() => aplicarNomesDemo(null)).not.toThrow();
  });
});

describe('travas da demo no código', () => {
  it('persistDB avisa com a mensagem da demo quando o tenant é demo', () => {
    expect(dataCore).toContain('Demonstração: edições desativadas');
  });

  it('changeMasterPassword recusa trocar a senha da demo', () => {
    const fn = slice(appCore, 'function changeMasterPassword()', 'function uploadErrorMessage');
    expect(fn).toContain('demo@obrareal.com');
    expect(fn).toContain('não pode ser alterada');
  });
});

// Roda slug_onboarding.js num contexto falso e observa o sessionStorage.
function runOnboarding(search, prefill = {}) {
  const store = new Map(Object.entries(prefill));
  const sessionStorageMock = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  const banners = [];
  const form = { parentNode: { insertBefore: (el) => banners.push(el) } };
  const emailInput = { value: '' };
  const documentMock = {
    readyState: 'complete',
    getElementById: (id) => {
      if (id === 'login-form') return form;
      if (id === 'auth-email') return emailInput;
      return null;
    },
    createElement: () => ({ id: '', textContent: '', className: '' }),
    head: { appendChild: () => {} },
    addEventListener: () => {}
  };
  const sandbox = {
    window: { location: { search }, document: documentMock, sessionStorage: sessionStorageMock },
    document: documentMock,
    sessionStorage: sessionStorageMock,
    URLSearchParams,
    console
  };
  vm.createContext(sandbox);
  vm.runInContext(read('public/js/slug_onboarding.js'), sandbox);
  return { store, banners, emailInput, windowMock: sandbox.window };
}

describe('captureDemoParams — nomes da demo guardados na sessão', () => {
  it('guarda empresa e obra quando o login é da demo', () => {
    const { store, banners, emailInput } = runOnboarding(
      '?bemvindo=1&email=demo@obrareal.com&empresa=Acme+Construções&obra=Casa+Verde'
    );
    expect(store.get('demoEmpresaNome')).toBe('Acme Construções');
    expect(store.get('demoObraNome')).toBe('Casa Verde');
    expect(emailInput.value).toBe('demo@obrareal.com');
    expect(banners[0].textContent).toContain('Demonstração');
    expect(banners[0].textContent).toContain('DemoReal');
  });

  it('sem os parâmetros, limpa nomes de uma visita anterior', () => {
    const { store } = runOnboarding('?bemvindo=1&email=demo@obrareal.com', {
      demoEmpresaNome: 'Antiga',
      demoObraNome: 'Velha'
    });
    expect(store.has('demoEmpresaNome')).toBe(false);
    expect(store.has('demoObraNome')).toBe(false);
  });

  it('login que não é da demo não toca nos nomes guardados', () => {
    const { store } = runOnboarding('?bemvindo=1&email=outro@x.com&empresa=Acme&obra=Casa', {
      demoEmpresaNome: 'Antiga',
      demoObraNome: 'Velha'
    });
    expect(store.get('demoEmpresaNome')).toBe('Antiga');
    expect(store.get('demoObraNome')).toBe('Velha');
  });
});
