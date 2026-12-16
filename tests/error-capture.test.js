// tests/error-capture.test.js
// Captura de erros (Sentry sem SDK): inerte sem DSN, sem PII no evento,
// dedup/throttle no frontend e transporte injetável nas functions.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import frontend from '../public/js/error-capture.js';
import functionsCapture from '../functions/error-capture.js';

const DSN = 'https://abc123@o0.ingest.sentry.io/42';

// A captura fica inerte em ambiente de teste (guard anti-alerta simulado).
// Este arquivo simula produção limpando os sinais; o describe do guard
// os recoloca explicitamente para provar que nada sai.
const AMBIENTE_DA_SUITE = { NODE_ENV: process.env.NODE_ENV, VITEST: process.env.VITEST };
beforeEach(() => {
  delete process.env.NODE_ENV;
  delete process.env.VITEST;
});
afterEach(() => {
  if (AMBIENTE_DA_SUITE.NODE_ENV == null) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = AMBIENTE_DA_SUITE.NODE_ENV;
  if (AMBIENTE_DA_SUITE.VITEST == null) delete process.env.VITEST;
  else process.env.VITEST = AMBIENTE_DA_SUITE.VITEST;
});

describe('error-capture frontend', () => {
  it('sem DSN fica inerte: captureException é no-op e nada é enviado', () => {
    const fetchImpl = vi.fn();
    const ativo = frontend.init({ dsn: '', fetchImpl, alvo: null });
    expect(ativo).toBe(false);
    expect(frontend.isEnabled()).toBe(false);
    expect(frontend.captureException(new Error('boom'))).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('DSN malformado também desliga a captura', () => {
    expect(frontend._endpointDoDsn('')).toBeNull();
    expect(frontend._endpointDoDsn('não-é-dsn')).toBeNull();
    expect(frontend._endpointDoDsn(null)).toBeNull();
  });

  it('com DSN envia para o endpoint store do projeto certo', () => {
    const fetchImpl = vi.fn(() => Promise.resolve({ ok: true }));
    frontend.init({ dsn: DSN, fetchImpl, alvo: null, release: 'obrareal-web@teste' });
    expect(frontend.isEnabled()).toBe(true);
    const erro = new Error('falha ao salvar presença');
    expect(frontend.captureException(erro)).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, opcoes] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://o0.ingest.sentry.io/api/42/store/?sentry_key=abc123&sentry_version=7');
    const evento = JSON.parse(opcoes.body);
    expect(evento.release).toBe('obrareal-web@teste');
    expect(evento.exception.values[0].value).toBe('falha ao salvar presença');
  });

  it('remove PII da mensagem: e-mail, telefone e query string somem', () => {
    const fetchImpl = vi.fn(() => Promise.resolve({ ok: true }));
    frontend.init({ dsn: DSN, fetchImpl, alvo: null });
    const erro = new Error('falha para maria@exemplo.com tel 98 98765-4321 em https://obrareal.com/app?token=segredo');
    frontend.captureException(erro);
    const corpo = fetchImpl.mock.calls[0][1].body;
    expect(corpo).not.toContain('maria@exemplo.com');
    expect(corpo).not.toContain('98765');
    expect(corpo).not.toContain('segredo');
    expect(corpo).toContain('[email]');
  });

  it('tenant vai anonimizado (hash), nunca o slug', () => {
    expect(frontend._tenantAnonimizado('rocaarquitetura.obrareal.com')).toMatch(/^t_[0-9a-f]+$/);
    expect(frontend._tenantAnonimizado('rocaarquitetura.obrareal.com')).not.toContain('roca');
    expect(frontend._tenantAnonimizado('obrareal.com')).toBeNull();
    expect(frontend._tenantAnonimizado('www.obrareal.com')).toBeNull();
  });

  it('deduplica o mesmo erro dentro da janela de 1 minuto', () => {
    const fetchImpl = vi.fn(() => Promise.resolve({ ok: true }));
    let agora = 1000000;
    frontend.init({ dsn: DSN, fetchImpl, alvo: null, agora: () => agora });
    const erro = new Error('erro repetido');
    expect(frontend.captureException(erro)).toBe(true);
    expect(frontend.captureException(erro)).toBe(false);
    agora += 61000;
    expect(frontend.captureException(erro)).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('nunca lança, mesmo se o fetch explodir', () => {
    const fetchImpl = vi.fn(() => { throw new Error('rede caiu'); });
    frontend.init({ dsn: DSN, fetchImpl, alvo: null });
    expect(() => frontend.captureException(new Error('x'))).not.toThrow();
  });
});

describe('DSN padrão configurado (tony-fhb/gestaodeobras)', () => {
  it('frontend e functions apontam para o mesmo projeto Sentry', () => {
    expect(frontend._DSN_PADRAO).toBe(functionsCapture._DSN_PADRAO);
    expect(frontend._endpointDoDsn(frontend._DSN_PADRAO)).toContain('/api/4512608810172416/store/');
  });

  it('frontend nasce ativo com o DSN padrão e ambiente production', () => {
    const fetchImpl = vi.fn(() => Promise.resolve({ ok: true }));
    expect(frontend.init({ fetchImpl, alvo: null })).toBe(true);
    expect(frontend.captureException(new Error('teste DSN padrão'), {
      location: { pathname: '/app', hostname: 'obrareal.com' }
    })).toBe(true);
    const [url, opcoes] = fetchImpl.mock.calls[0];
    expect(url).toContain('o4512608798507008.ingest.us.sentry.io/api/4512608810172416/store/');
    expect(JSON.parse(opcoes.body).environment).toBe('production');
  });

  it('functions nasce ativa com o DSN padrão; SENTRY_DSN vazia desliga', async () => {
    const antes = process.env.SENTRY_DSN;
    try {
      delete process.env.SENTRY_DSN;
      expect(functionsCapture.isEnabled()).toBe(true);
      const transporte = vi.fn(() => Promise.resolve(true));
      await functionsCapture.captureException(new Error('teste functions'), { transporte });
      const [url, corpo] = transporte.mock.calls[0];
      expect(url).toContain('/api/4512608810172416/store/');
      expect(JSON.parse(corpo).environment).toBe('production');
      process.env.SENTRY_DSN = '';
      expect(functionsCapture.isEnabled()).toBe(false);
    } finally {
      if (antes == null) delete process.env.SENTRY_DSN;
      else process.env.SENTRY_DSN = antes;
    }
  });
});

describe('error-capture functions', () => {
  it('com DSN vazio explícito é no-op', async () => {
    const transporte = vi.fn();
    const enviou = await functionsCapture.captureException(new Error('boom'), {
      dsn: '',
      transporte
    });
    expect(enviou).toBe(false);
    expect(transporte).not.toHaveBeenCalled();
    expect(functionsCapture.isEnabled('')).toBe(false);
  });

  it('com DSN envia evento sem PII e com tenant anonimizado', async () => {
    const transporte = vi.fn(() => Promise.resolve(true));
    const erro = new Error('webhook falhou para comprador@exemplo.com');
    const enviou = await functionsCapture.captureException(erro, {
      dsn: DSN,
      origem: 'kiwify-webhook',
      tenantId: 'rocaarquitetura',
      transporte
    });
    expect(enviou).toBe(true);
    const [url, corpo] = transporte.mock.calls[0];
    expect(url).toContain('/api/42/store/');
    expect(corpo).not.toContain('comprador@exemplo.com');
    expect(corpo).not.toContain('rocaarquitetura');
    const evento = JSON.parse(corpo);
    expect(evento.tags.origem).toBe('kiwify-webhook');
    expect(evento.tags.tenant).toMatch(/^t_[0-9a-f]+$/);
  });

  it('nunca rejeita, mesmo se o transporte explodir', async () => {
    const transporte = vi.fn(() => { throw new Error('rede caiu'); });
    await expect(
      functionsCapture.captureException(new Error('x'), { dsn: DSN, transporte })
    ).resolves.toBe(false);
  });
});

describe('guard de ambiente de teste (Sentry ignora a suíte)', () => {
  it('functions: em teste, DSN padrão não envia nada e isEnabled é false', async () => {
    process.env.NODE_ENV = 'test';
    const transporte = vi.fn(() => Promise.resolve(true));
    expect(functionsCapture._emAmbienteDeTeste()).toBe(true);
    expect(functionsCapture.isEnabled()).toBe(false);
    expect(functionsCapture.isEnabled(DSN)).toBe(false);
    await expect(
      functionsCapture.captureException(new Error('boom simulado'), { transporte })
    ).resolves.toBe(false);
    await expect(
      functionsCapture.captureException(new Error('boom simulado'), { dsn: DSN, transporte })
    ).resolves.toBe(false);
    expect(transporte).not.toHaveBeenCalled();
  });

  it('functions: só o VITEST definido já desliga a captura', async () => {
    process.env.VITEST = 'true';
    const transporte = vi.fn(() => Promise.resolve(true));
    expect(functionsCapture.isEnabled()).toBe(false);
    await expect(
      functionsCapture.captureException(new Error('boom simulado'), { transporte })
    ).resolves.toBe(false);
    expect(transporte).not.toHaveBeenCalled();
  });

  it('frontend: em teste, init com DSN padrão fica inerte e nada é enviado', () => {
    process.env.NODE_ENV = 'test';
    const fetchImpl = vi.fn(() => Promise.resolve({ ok: true }));
    expect(frontend._emAmbienteDeTeste()).toBe(true);
    expect(frontend.init({ fetchImpl, alvo: null })).toBe(false);
    expect(frontend.isEnabled()).toBe(false);
    expect(frontend.captureException(new Error('boom simulado'))).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('fora de teste, os dois voltam a ficar ativos com o DSN padrão', () => {
    expect(functionsCapture._emAmbienteDeTeste()).toBe(false);
    expect(functionsCapture.isEnabled()).toBe(true);
    const fetchImpl = vi.fn(() => Promise.resolve({ ok: true }));
    expect(frontend.init({ fetchImpl, alvo: null })).toBe(true);
    expect(frontend.isEnabled()).toBe(true);
  });
});
