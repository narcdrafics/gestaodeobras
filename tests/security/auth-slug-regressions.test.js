// Regressões do hardening de segurança que quebravam login e slug.
// São testes de fonte porque o fluxo depende de Firebase Hosting/Auth em produção.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const cacheBuster = require('../../scripts/cache-buster.js');

const root = path.resolve(import.meta.dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const auth = read('public/js/auth_core.js');
const data = read('public/js/data_core.js');
const firebaseJson = JSON.parse(read('firebase.json'));
const wrangler = read('cloudflare-worker/wrangler.toml');

const cabecalho = (chave) => {
  const entry = firebaseJson.hosting.headers.find(h => h.headers.some(x => x.key === chave));
  return entry.headers.find(x => x.key === chave).value;
};

describe('login — contexto do tenant', () => {
  it('data_core expõe a promise para os outros scripts', () => {
    expect(data).toContain('window.subdomainContextPromise = subdomainContextPromise;');
    expect(data).toContain('function comLimite(');
  });

  it('aguarda o tenant antes da validação cross-tenant (login e listener)', () => {
    const login = auth.slice(auth.indexOf('async function handleAuthSuccess'), auth.indexOf('// 3. Validação Cross-Tenant'));
    expect(login).toContain('await aguardarContextoTenant()');

    const listener = auth.slice(auth.indexOf('function checkAuth()'), auth.indexOf('function safeCheckAuth()'));
    expect(listener).toContain('await aguardarContextoTenant()');
  });

  it('conta sem perfil/convite encerra a sessão em vez de deixar autenticado', () => {
    const bloco = auth.slice(
      auth.indexOf('// Conta autenticada sem perfil'),
      auth.indexOf('// 3. Validação Cross-Tenant')
    );
    expect(bloco).toContain('await firebase.auth().signOut()');
    expect(bloco).toContain('sessionStorage.removeItem');
  });

  it('INVALID_LOGIN_CREDENTIALS disfarçado de auth/internal-error vira mensagem amigável', () => {
    const fn = auth.slice(auth.indexOf('function isInvalidCredentialsError'), auth.indexOf('async function handleAuthSuccess'));
    expect(fn).toContain("code !== 'auth/internal-error'");
    expect(fn).toContain('INVALID_LOGIN_CREDENTIALS');
    const handler = auth.slice(auth.indexOf('function handleAuthError'), auth.indexOf('async function handleAuthSuccess'));
    expect(handler).toContain('isInvalidCredentialsError(error)');
    expect(handler).toContain('Credenciais inválidas. Tente novamente.');
  });

  it('o guard do painel Master também vale para o login com Google', () => {
    const fn = auth.slice(auth.indexOf('function doGoogleLogin()'), auth.indexOf('// ================== EMAIL LOGIN'));
    expect(fn).toContain('window._adminLoginGuard = true');
    expect(fn).toContain('window._adminLoginGuard = false');
  });

  it('?tenant= não substitui o hostname em produção', () => {
    const fn = data.slice(data.indexOf('function detectSubdomain()'), data.indexOf('async function loadTenantBySlug'));
    expect(fn).toContain("host === 'obrareal.com'");
    expect(fn).toContain("host.endsWith('.obrareal.com')");
    expect(fn).toMatch(/tenantParam\s*&&\s*!isProducao/);
  });

  it('a leitura do slug usa REST antes do WebSocket (que pode travar)', () => {
    expect(data).toContain('async function _fetchTenantPublicRest(slug)');
    expect(data).toContain('tenants_public/${encodeURIComponent(slug)}.json');
    const fn = data.slice(data.indexOf('async function loadTenantBySlug'), data.indexOf('function loadLegacyLocalIfAny'));
    expect(fn.indexOf('_fetchTenantPublicRest')).toBeLessThan(fn.indexOf(".ref(`tenants_public/${slug}`)"));
    expect(fn.indexOf('.ref(`tenants_public/${slug}`)')).toBeLessThan(fn.indexOf('_readTenantCtxCache'));
  });

  it('o cache da sessão é só fallback e expira em 10 minutos', () => {
    expect(data).toContain('_CACHE_TENANT_MS = 10 * 60 * 1000');
    expect(data).toContain('Só agora usa o cache da sessão');
  });

  it('o limite geral não corta o login antes das fontes disponíveis', () => {
    expect(data).toContain('loadTenantBySlug(slug), 26000');
    expect(data).not.toContain('loadTenantBySlug(slug), 8000');
  });

  it('a tela de falha oferece nova tentativa', () => {
    expect(data).toContain('retry-tenant-context');
    expect(data).toContain("btnRetry.onclick = () => window.location.reload()");
  });
});

describe('deploy — headers, rotas e cache', () => {
  it('CSP permite os hosts usados por Google Auth e Firebase Storage', () => {
    const csp = cabecalho('Content-Security-Policy');
    for (const host of ['https://www.googleapis.com', 'https://accounts.google.com', 'https://firebasestorage.googleapis.com']) {
      expect(csp).toContain(host);
    }
    // Necessário para o popup do Firebase; voltar a same-origin quebra o login.
    expect(cabecalho('Cross-Origin-Opener-Policy')).toBe('same-origin-allow-popups');
  });

  it('script-src libera o transporte JSONP do RTDB (SDK 8 long-polling)', () => {
    const csp = cabecalho('Content-Security-Policy');
    const scriptSrc = csp.split(';').find(d => d.trim().startsWith('script-src'));
    expect(scriptSrc).toContain('https://*.firebaseio.com');
    expect(scriptSrc).toContain('https://*.firebaseapp.com');
  });

  it('o Worker continua interceptando a raiz e os subdomínios', () => {
    expect(wrangler).toContain('{ pattern = "obrareal.com/*"');
    expect(wrangler).toContain('{ pattern = "*.obrareal.com/*"');
    expect(read('wrangler.jsonc')).toContain('"main": "cloudflare-worker/worker.js"');
  });

  it('as páginas de login e o app servem a mesma versão corrigida dos scripts', () => {
    const result = cacheBuster.verifyReferences(
      ['public/login.html', 'public/admin-login.html', 'public/app.html']
        .map((rel) => path.join(root, rel)),
      { publicRoot: path.join(root, 'public') }
    );
    expect(result.errors).toEqual([]);
    for (const asset of ['js/auth_core.js', 'js/data_core.js']) {
      expect(result.refs.some((ref) => ref.url === asset)).toBe(true);
    }
  });

  it('backups de código não são publicados pelo Hosting', () => {
    expect(firebaseJson.hosting.ignore).toEqual(expect.arrayContaining(['**/*.bak-auth', '**/*.backup']));
  });
});

describe('primeira leitura do perfil — retry de permission_denied transitório', () => {
  // Extrai a função real do auth_core.js (ela só usa setTimeout e o ref).
  function montarLerPerfil() {
    const inicio = auth.indexOf('async function lerPerfilComRetry(');
    const fim = auth.indexOf('async function handleAuthSuccess(');
    if (inicio === -1 || fim === -1 || fim <= inicio) throw new Error('lerPerfilComRetry não encontrada em auth_core.js');
    const src = auth.slice(inicio, fim);
    return new Function(`${src}\nreturn lerPerfilComRetry;`)();
  }

  const erroNegado = () => Object.assign(new Error('permission_denied at /profiles/u1'), { code: 'PERMISSION_DENIED' });

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('permission_denied na primeira tentativa retenta uma vez e lê o perfil', async () => {
    const lerPerfilComRetry = montarLerPerfil();
    const snapshot = { val: () => ({ uid: 'u1', email: 'teste@x.com', status: 'ativo' }) };
    const ref = { once: vi.fn().mockRejectedValueOnce(erroNegado()).mockResolvedValueOnce(snapshot) };
    // Anexa o handler na hora: sem ele, a rejeição ficaria sem handler até
    // depois do avanço dos timers e o Vitest a marcaria como não tratada.
    const resultado = lerPerfilComRetry(ref).then((snap) => ({ ok: true, snap }), (err) => ({ ok: false, err }));
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(1500);
    const r = await resultado;
    expect(r.ok).toBe(true);
    expect(r.snap).toBe(snapshot);
    expect(ref.once).toHaveBeenCalledTimes(2);
  });

  it('segunda falha lança o erro (Erro Crítico só para falha persistente)', async () => {
    const lerPerfilComRetry = montarLerPerfil();
    const ref = { once: vi.fn().mockRejectedValue(erroNegado()) };
    // Handler anexado na hora (ver teste anterior).
    const resultado = lerPerfilComRetry(ref).then((snap) => ({ ok: true, snap }), (err) => ({ ok: false, err }));
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(1500);
    const r = await resultado;
    expect(r.ok).toBe(false);
    expect(r.err.message).toContain('permission_denied');
    expect(ref.once).toHaveBeenCalledTimes(2);
  });

  it('erro diferente de permission_denied não retenta', async () => {
    const lerPerfilComRetry = montarLerPerfil();
    const ref = { once: vi.fn().mockRejectedValue(new Error('network error')) };
    await expect(lerPerfilComRetry(ref)).rejects.toThrow('network error');
    expect(ref.once).toHaveBeenCalledTimes(1);
  });

  it('handleAuthSuccess usa o retry na primeira leitura do perfil', () => {
    const login = auth.slice(auth.indexOf('async function handleAuthSuccess'), auth.indexOf('// 3. Validação Cross-Tenant'));
    const primeiraLeitura = login.slice(login.indexOf('[AuthTrace] 1. Buscando perfil'), login.indexOf('[AuthTrace] Perfil retornado'));
    expect(primeiraLeitura).toContain('lerPerfilComRetry(profileRef)');
    expect(primeiraLeitura).not.toContain("profileRef.once('value')");
  });
});
