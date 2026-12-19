// tests/medicao-csp-consentimento-eventos.test.js
// Correções de medição de 19/12/2026: CSP do Google Ads, consentimento
// compartilhado entre subdomínios, sign_up pós-empresa, deduplicação do
// purchase e snippet oficial do GTM.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const consent = require('../public/js/cookie-consent.js');

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const paginas = [
  'public/index.html',
  'public/login.html',
  'public/app.html',
  'public/obrigado.html',
  'public/legal.html',
  'public/admin-login.html'
];

function limparCookie(nome) {
  document.cookie = `${nome}=; Max-Age=0; Path=/`;
}

describe('CSP — domínios do Google Ads sem afrouxar além do necessário', () => {
  const csp = JSON.parse(read('firebase.json')).hosting.headers
    .find((h) => h.source === '**').headers
    .find((h) => h.key === 'Content-Security-Policy').value;
  const diretivas = Object.fromEntries(csp.split(';').map((d) => d.trim()).filter(Boolean)
    .map((d) => {
      const [nome, ...tokens] = d.split(/\s+/);
      return [nome, tokens];
    }));

  it('libera exatamente os domínios pedidos em cada diretiva', () => {
    expect(diretivas['script-src']).toContain('https://www.googleadservices.com');
    for (const dominio of [
      'https://www.googleadservices.com',
      'https://googleads.g.doubleclick.net',
      'https://pagead2.googlesyndication.com'
    ]) {
      expect(diretivas['img-src']).toContain(dominio);
      expect(diretivas['connect-src']).toContain(dominio);
    }
    expect(diretivas['connect-src']).toContain('https://ad.doubleclick.net');
    expect(diretivas['frame-src']).toContain('https://www.googletagmanager.com');
  });

  it('não adiciona curinga solto nem unsafe novo', () => {
    const tokens = Object.values(diretivas).flat();
    expect(tokens).not.toContain('*');
    expect(tokens).not.toContain("'unsafe-eval'");
    expect(diretivas['script-src'].filter((t) => t === "'unsafe-inline'")).toHaveLength(1);
    expect(diretivas['frame-src']).not.toContain('https://www.googleadservices.com');
    expect(diretivas['script-src']).not.toContain('https://googleads.g.doubleclick.net');
  });
});

describe('consentimento compartilhado entre origens', () => {
  beforeEach(() => {
    window.dataLayer = [];
    localStorage.clear();
    limparCookie(consent.COOKIE_NAME);
    document.body.innerHTML = '';
  });

  it('usa Domain=.obrareal.com só na landing e nos subdomínios de tenant', () => {
    expect(consent.cookieDomainForHostname('obrareal.com')).toBe('.obrareal.com');
    expect(consent.cookieDomainForHostname('rocaarquitetura.obrareal.com')).toBe('.obrareal.com');
    expect(consent.cookieDomainForHostname('obrareal.com.evil.example')).toBeNull();
    expect(consent.cookieDomainForHostname('localhost')).toBeNull();
  });

  it('salva a escolha em cookie e mantém o espelho em localStorage', () => {
    consent.acceptAll();
    expect(document.cookie).toContain(`${consent.COOKIE_NAME}=`);
    expect(decodeURIComponent(document.cookie)).toContain('"choice":"accepted"');
    expect(JSON.parse(localStorage.getItem(consent.STORAGE_KEY)).choice).toBe('accepted');
    expect(consent.CONSENT_DEFAULT.wait_for_update).toBe(500);
    expect(consent.CONSENT_DEFAULT.analytics_storage).toBe('denied');
  });

  it('migra escolha antiga do localStorage para o cookie sem mostrar banner', () => {
    localStorage.setItem(consent.STORAGE_KEY, JSON.stringify({ choice: 'denied' }));
    document.body.innerHTML = '<footer></footer>';

    expect(consent.initConsent()).toBe('denied');
    expect(decodeURIComponent(document.cookie)).toContain('"choice":"denied"');
    consent.initUI();
    expect(document.getElementById('obrareal-cookie-banner').hidden).toBe(true);
  });

  it('cookie compartilhado vence localStorage velho de outra origem', () => {
    consent.rejectAll();
    localStorage.setItem(consent.STORAGE_KEY, JSON.stringify({ choice: 'accepted' }));

    expect(consent.getStoredChoice()).toBe('denied');
    expect(JSON.parse(localStorage.getItem(consent.STORAGE_KEY)).choice).toBe('denied');
  });
});

describe('sign_up só depois da empresa criada', () => {
  const authCore = read('public/js/auth_core.js');

  beforeEach(() => {
    window.dataLayer = [];
    window._signUpPendente = null;
    window._signUpEmpresaRegistradaUid = null;
    window.obrTrack = vi.fn((event, params) => window.dataLayer.push({ event, ...params }));
    window.eval(`${authCore}\nwindow.registrarSignUpAposEmpresa = registrarSignUpAposEmpresa;`);
  });

  it('não dispara ao criar usuário no Auth (e-mail nem Google)', () => {
    const email = authCore.slice(authCore.indexOf('function doEmailSignup()'),
      authCore.indexOf('// ================== CENTRAL AUTH HANDLER'));
    const google = authCore.slice(authCore.indexOf('function doGoogleLogin()'),
      authCore.indexOf('// ================== EMAIL LOGIN'));
    expect(email).not.toContain("obrTrack('sign_up'");
    expect(google).not.toContain("obrTrack('sign_up'");
    expect(email).toContain("marcarSignUpPendente('email'");
    expect(google).toContain("marcarSignUpPendente('google'");
  });

  it('dispara uma única vez após o onboarding, antes de gravar o perfil', () => {
    const onboarding = authCore.indexOf('const onboarding = await window.promptSlugOnboarding');
    const registro = authCore.indexOf('registrarSignUpAposEmpresa(firebaseUser);', onboarding);
    const perfil = authCore.indexOf('await profileRef.set({ ...userProfile', onboarding);
    expect(onboarding).toBeGreaterThan(-1);
    expect(registro).toBeGreaterThan(onboarding);
    expect(perfil).toBeGreaterThan(registro);
  });

  it('mantém method email/google e não duplica para o mesmo uid', () => {
    const googleUser = { uid: 'u-google', email: 'a@empresa.com', providerData: [{ providerId: 'google.com' }] };
    expect(window.registrarSignUpAposEmpresa(googleUser)).toBe(true);
    expect(window.registrarSignUpAposEmpresa(googleUser)).toBe(false);
    expect(window.obrTrack).toHaveBeenCalledTimes(1);
    expect(window.obrTrack).toHaveBeenCalledWith('sign_up', { method: 'google' });

    window._signUpEmpresaRegistradaUid = null;
    window.obrTrack.mockClear();
    const emailUser = { uid: 'u-email', email: 'b@empresa.com', providerData: [{ providerId: 'password' }] };
    expect(window.registrarSignUpAposEmpresa(emailUser)).toBe(true);
    expect(window.obrTrack).toHaveBeenCalledWith('sign_up', { method: 'email' });
  });
});

describe('checkout registrado e purchase deduplicado', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    limparCookie('obra_last_checkout');
    window.dataLayer = [];
    window.history.replaceState(null, '', '/obrigado?s1=pro&order_code=PEDIDO123');
  });

  it('abrir checkout grava obra_last_checkout (local + cookie .obrareal.com)', () => {
    const opened = [];
    const store = new Map();
    let cookieGravado = '';
    const windowObj = {
      location: { hostname: 'silvaeng.obrareal.com', protocol: 'https:', href: 'https://silvaeng.obrareal.com/app' },
      open: (url) => opened.push(url),
      localStorage: {
        getItem: (k) => store.get(k) || null,
        setItem: (k, v) => store.set(k, v)
      }
    };
    const sandbox = {
      window: windowObj,
      document: {
        getElementById: () => null,
        set cookie(v) { cookieGravado = v; },
        get cookie() { return cookieGravado; }
      },
      sessionStorage: { getItem: () => JSON.stringify({ tenantId: 'silvaeng' }) },
      console
    };
    vm.runInNewContext(read('public/js/plans.js'), sandbox);
    windowObj.startKiwifyCheckout('pro');

    expect(opened).toEqual(['https://pay.kiwify.com.br/d0Gfv34?s1=pro&external_reference=silvaeng']);
    const record = JSON.parse(store.get('obra_last_checkout'));
    expect(record).toMatchObject({ plano: 'pro', tenantId: 'silvaeng' });
    expect(typeof record.ts).toBe('number');
    expect(cookieGravado).toContain('obra_last_checkout=');
    expect(cookieGravado).toContain('Domain=.obrareal.com');
    expect(decodeURIComponent(cookieGravado)).toContain('"tenantId":"silvaeng"');
  });

  function rodarScriptObrigado() {
    document.body.innerHTML = `
      <p id="obrigado-desc"></p>
      <span id="obrigado-produto"></span>
      <div id="obrigado-empresa-row"><span id="obrigado-empresa"></span></div>
      <a id="obrigado-cta-primary" href="login"></a>
      <div id="obrigado-cta-secondary-wrap"></div>`;
    const scripts = [...read('public/obrigado.html').matchAll(/<script>([\s\S]*?)<\/script>/g)]
      .map((m) => m[1]);
    const script = scripts.find((s) => s.includes('purchase_confirmed'));
    expect(script).toBeTruthy();
    window.eval(script);
    return window.dataLayer.filter((e) => e && e.event === 'purchase_confirmed');
  }

  it('reload do obrigado não re-dispara e mantém transaction_id do pedido', () => {
    localStorage.setItem('obra_last_checkout', JSON.stringify({
      plano: 'pro', nomePlano: 'Pro', preco: 'R$ 105,90/mês',
      tenantId: 'silvaeng', ts: Date.now(), loginUrl: 'https://silvaeng.obrareal.com/login'
    }));

    expect(rodarScriptObrigado()).toHaveLength(1);
    const eventos = rodarScriptObrigado();
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({
      plano: 'pro', tenant_id: 'silvaeng', value: 105.90,
      currency: 'BRL', transaction_id: 'PEDIDO123'
    });
  });

  it('lê o checkout do cookie compartilhado quando o localStorage é de outra origem', () => {
    const record = {
      plano: 'start', nomePlano: 'Start', preco: 'R$ 69,90/mês',
      tenantId: 'silvaeng', ts: Date.now(), loginUrl: 'https://silvaeng.obrareal.com/login'
    };
    document.cookie = `obra_last_checkout=${encodeURIComponent(JSON.stringify(record))}; Path=/`;
    window.history.replaceState(null, '', '/obrigado?s1=start');

    const eventos = rodarScriptObrigado();
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({ plano: 'start', tenant_id: 'silvaeng', value: 69.90 });
    expect(eventos[0].transaction_id).toBe(`checkout_${record.ts}`);
    expect(rodarScriptObrigado()).toHaveLength(1);
  });
});

describe('snippet oficial do GTM nas 6 páginas', () => {
  it('consentimento antes, dataLayer antes do gtm.js e noscript após o body', () => {
    for (const rel of paginas) {
      const html = read(rel);
      const consentIndex = html.indexOf('js/cookie-consent.js');
      const snippetIndex = html.indexOf("w[l].push({'gtm.start':");
      const bodyIndex = html.indexOf('<body');
      const noscriptIndex = html.indexOf('https://www.googletagmanager.com/ns.html?id=GTM-PRDC97BH');

      expect(consentIndex, rel).toBeGreaterThan(-1);
      expect(snippetIndex, rel).toBeGreaterThan(consentIndex);
      expect(html, rel).toContain("j.async=true;j.src=");
      expect(html, rel).toContain("})(window,document,'script','dataLayer','GTM-PRDC97BH');");
      expect(html, rel).not.toContain('<script async src="https://www.googletagmanager.com/gtm.js');
      expect(html, rel).not.toContain("gtag('js', new Date())");
      expect(noscriptIndex, rel).toBeGreaterThan(bodyIndex);
      expect(html.match(/GTM-PRDC97BH/g), rel).toHaveLength(2);
    }
  });
});

describe('eventos do funil do trial para as tags do GTM', () => {
  it('nomes exatos e parâmetros plano_pretendido/dias_desde_cadastro', () => {
    const utils = read('public/js/utils.module.js');
    for (const evento of [
      'first_worker_registered',
      'first_presence_registered',
      'first_financial_entry',
      'whatsapp_bot_linked'
    ]) {
      expect(utils).toContain(`'${evento}'`);
    }
    expect(utils).toContain('params.plano_pretendido');
    expect(utils).toContain('params.dias_desde_cadastro');
  });
});
