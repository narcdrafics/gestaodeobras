// Login automático após o cadastro (código de uso único).
// O cadastro acontece em obrareal.com e a empresa mora em <slug>.obrareal.com
// (outra origem; a sessão do Firebase não atravessa). O backend minta um
// código para a própria conta e o subdomínio troca o código por um custom
// token, entrando direto no painel sem pedir a senha de novo.
// Testes de fonte: o fluxo depende de Firebase Auth/Functions em produção.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const backend = read('functions/auto_login.js');
const index = read('functions/index.js');
const regras = JSON.parse(read('database.rules.json'));
const firebaseJson = JSON.parse(read('firebase.json'));
const slug = read('public/js/slug.js');
const auth = read('public/js/auth_core.js');
const obrigado = read('public/obrigado.html');

const bloco40 = auth.slice(auth.indexOf('// 4.0 Trial real'), auth.indexOf('// 4.1 Empresa recém-criada'));
const bloco41 = auth.slice(auth.indexOf('// 4.1 Empresa recém-criada'), auth.indexOf('// 5. Inicializa o Banco'));

describe('login automático — backend', () => {
  it('mint exige POST, Bearer válido e perfil existente não bloqueado', () => {
    expect(backend).toContain('const mintAutoLoginCode = onRequest(');
    expect(backend).toContain("req.method !== 'POST'");
    expect(backend).toContain('verifyIdToken(match[1], true)');
    expect(backend).toContain("perfil.status === 'bloqueado'");
    expect(backend).toContain('!perfil.tenantId');
  });

  it('mint grava o código com expiração de 2h e apaga o anterior', () => {
    expect(backend).toContain('CODE_TTL_MS = 2 * 60 * 60 * 1000');
    expect(backend).toContain('crypto.randomBytes(32).toString(\'hex\')');
    expect(backend).toContain('autoLoginCodes/${code}');
    expect(backend).toContain('expiresAt: agora + CODE_TTL_MS');
    expect(backend).toContain('autoLoginCodesByUid/${chamador.uid}');
    expect(backend).toContain('updates[`autoLoginCodes/${anterior}`] = null');
  });

  it('mint tem rate limit por IP e por uid', () => {
    expect(backend).toContain('autologin-mint:ip:');
    expect(backend).toContain('autologin-mint:uid:');
    expect(backend).toContain('consumirCota(');
  });

  it('exchange valida o formato, apaga após o uso e rejeita expirado', () => {
    expect(backend).toContain('const exchangeAutoLoginCode = onRequest(');
    expect(backend).toContain('CODE_RE = /^[0-9a-f]{64}$/');
    expect(backend).toContain('autologin-exchange:ip:');
    expect(backend).toContain('Number(registro.expiresAt) <= Date.now()');
    expect(backend).toContain('await apagarCodigo(db, code, registro.uid)');
    expect(backend).toContain('getAuth().createCustomToken(registro.uid)');
    expect(backend).toContain("{ error: 'codigo_invalido' }");
  });

  it('exchange cria o token antes de apagar o código (falha não queima o código)', () => {
    const exchange = backend.slice(backend.indexOf('const exchangeAutoLoginCode = onRequest('));
    expect(exchange).not.toContain('apaga antes de emitir o token');
    const idxToken = exchange.indexOf('getAuth().createCustomToken(registro.uid)');
    const idxApagar = exchange.lastIndexOf('await apagarCodigo(db, code, registro.uid)');
    expect(idxToken).toBeGreaterThan(-1);
    expect(idxApagar).toBeGreaterThan(idxToken);
  });

  it('exchange apaga o código no sucesso, antes de responder 200 (uso único)', () => {
    const exchange = backend.slice(backend.indexOf('const exchangeAutoLoginCode = onRequest('));
    expect(exchange).toContain('await apagarCodigo(db, code, registro.uid);');
    const idxApagar = exchange.lastIndexOf('await apagarCodigo(db, code, registro.uid);');
    const idx200 = exchange.indexOf("return responder(res, 200, { customToken, email: registro.email || '' });");
    expect(idxApagar).toBeGreaterThan(-1);
    expect(idx200).toBeGreaterThan(idxApagar);
  });

  it('exchange não vaza se o código existe, expirou ou nunca existiu', () => {
    // Todas as rejeições de código usam o mesmo erro genérico.
    const ocorrencias = backend.match(/codigo_invalido/g) || [];
    expect(ocorrencias.length).toBeGreaterThanOrEqual(4);
    expect(backend).not.toContain('codigo_expirado');
    expect(backend).not.toContain('codigo_inexistente');
  });

  it('funções exportadas em functions/index.js', () => {
    expect(index).toContain("require('./auto_login')");
    expect(index).toContain('exports.mintAutoLoginCode = mintAutoLoginCode;');
    expect(index).toContain('exports.exchangeAutoLoginCode = exchangeAutoLoginCode;');
  });

  it('hosting expõe as funções em /api/auth/* antes do catch-all', () => {
    const rewrites = firebaseJson.hosting.rewrites;
    const mint = rewrites.find((r) => r.source === '/api/auth/auto-login');
    const exchange = rewrites.find((r) => r.source === '/api/auth/auto-login-exchange');
    expect(mint && mint.function).toBe('mintAutoLoginCode');
    expect(exchange && exchange.function).toBe('exchangeAutoLoginCode');
    const catchAll = rewrites.findIndex((r) => r.source === '**');
    expect(rewrites.indexOf(mint)).toBeLessThan(catchAll);
    expect(rewrites.indexOf(exchange)).toBeLessThan(catchAll);
  });

  it('regras negam leitura e escrita do cliente nos nós dos códigos', () => {
    expect(regras.rules.autoLoginCodes['.read']).toBe(false);
    expect(regras.rules.autoLoginCodes['.write']).toBe(false);
    expect(regras.rules.autoLoginCodesByUid['.read']).toBe(false);
    expect(regras.rules.autoLoginCodesByUid['.write']).toBe(false);
  });
});

describe('login automático — cliente', () => {
  it('buildWelcomeUrl inclui o código quando presente e omite quando ausente', () => {
    expect(slug).toContain('function buildWelcomeUrl(slug, email, loc, code)');
    expect(slug).toContain('if (code) params.code = code;');
    expect(slug).toContain('return buildTenantUrl(slug, loc, \'login\', params);');
  });

  it('mint usa o ID token atual e falha com graça (null, sem exceção)', () => {
    const helper = auth.slice(auth.indexOf('async function mintAutoLoginCode()'), auth.indexOf('// ================== RECUPERAÇÃO DE SENHA'));
    expect(helper).toContain("fetch('/api/auth/auto-login'");
    expect(helper).toContain("'Authorization': 'Bearer ' + token");
    expect(helper).toContain('/^[0-9a-f]{64}$/.test(code)');
    expect(helper).toContain('if (!resp.ok) return null;');
    expect(helper).toContain('catch (e)');
    expect(helper).toContain('return null;');
  });

  it('4.0 (trial) não redireciona ao checkout: cadastro entra direto no painel', () => {
    // Trial real de 30 dias antes de cobrar (14/12/2026): sem checkout no
    // cadastro, o código de login automático é só o do bloco 4.1.
    expect(bloco40).not.toContain('buildKiwifyCheckoutUrl');
    expect(bloco40).not.toContain('obra_last_checkout');
    expect(bloco40).not.toContain('checkout.url');
    expect(auth).not.toContain('buildKiwifyCheckoutUrl');
  });

  it('4.1 (sem plano) minta antes do signOut e passa o código na URL', () => {
    expect(bloco41).toContain('await mintAutoLoginCode()');
    expect(bloco41).toContain('buildWelcomeUrl(newTenantSlug, email, window.location, codigoAutoLogin)');
    expect(bloco41.indexOf('mintAutoLoginCode()')).toBeLessThan(bloco41.indexOf('signOut()'));
  });

  it('login do subdomínio troca ?code= por custom token e entra no painel', () => {
    const troca = auth.slice(auth.indexOf('async function trocarCodigoAutoLogin()'));
    expect(troca).toContain('if (!isLoginPage) return;');
    expect(troca).toContain("params.get('code')");
    expect(troca).toContain("fetch('/api/auth/auto-login-exchange'");
    expect(troca).toContain('signInWithCustomToken(data.customToken)');
    expect(troca).toContain('handleAuthSuccess(cred.user)');
  });

  it('o código sai da URL logo no uso e a falha do exchange mostra mensagem', () => {
    const troca = auth.slice(auth.indexOf('async function trocarCodigoAutoLogin()'));
    expect(troca).toContain("params.delete('code')");
    expect(troca).toContain('history.replaceState');
    expect(troca).toContain("showLoginError('Não foi possível entrar automaticamente. Faça login com sua senha.')");
    expect(troca).not.toContain('if (!resp.ok) return;');
    expect(troca).not.toContain('if (!data || !data.customToken) return;');
  });

  it('falha de rede ou do sign-in na troca também mostra a mensagem', () => {
    const troca = auth.slice(auth.indexOf('async function trocarCodigoAutoLogin()'));
    const captura = troca.slice(troca.indexOf('} catch (e)'));
    expect(captura).toContain("showLoginError('Não foi possível entrar automaticamente. Faça login com sua senha.')");
  });

  it('obrigado usa o loginUrl salvo (com o código) no botão de entrar', () => {
    expect(obrigado).toContain('checkout.loginUrl');
    expect(obrigado).toContain('ctaEl.href = checkout.loginUrl;');
  });
});
