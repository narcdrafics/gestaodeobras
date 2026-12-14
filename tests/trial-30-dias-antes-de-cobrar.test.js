// Trial real de 30 dias antes de cobrar (decisão do Tony, 14/12/2026):
// "O teste é real por 30 dias, após isso que começa a cobrar".
// "Assinar <plano>" e "Testar grátis" criam a conta em trial, sem cartão e
// sem checkout na hora; o plano escolhido fica como intenção
// (planoPretendido) para a tela de assinatura oferecer no fim do trial.
// A cobrança só começa quando a pessoa assina na Kiwify dentro do app.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

if (typeof window === 'undefined') {
  globalThis.window = globalThis;
}
import '../public/js/slug.js';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const authCore = read('public/js/auth_core.js');
const slugOnboarding = read('public/js/slug_onboarding.js');
const loginHtml = read('public/login.html');
const landingHtml = read('public/index.html');
const dataCore = read('public/js/data_core.js');
const appCore = read('public/js/app_core.js');
const plans = read('public/js/plans.js');
const regras = JSON.parse(read('database.rules.json'));

const FRASE = 'use grátis por 30 dias, sem cartão';
const FRASE_FIM = 'No fim do teste, assine na Kiwify (renovação automática mensal, cancele sem multa) para continuar';

describe('cadastro com plano nasce em trial de 30 dias, sem cobrar', () => {
  const now = 1_700_000_000_000;
  const base = { slug: 'silva', nomeEmpresa: 'Silva Engenharia', email: 'a@b.com', uid: 'u1', nome: 'Ana', now };

  it('com ?plano=pro: free_trial + 30 dias e intenção registrada, sem plano pago', () => {
    const { updates } = window.ObraSlug.buildAccountUpdates({ ...base, planoPretendido: 'pro' });
    const t = updates['tenants/silva'];
    expect(t.plano).toBe('free_trial');
    expect(t.planoPretendido).toBe('pro');
    expect(t.trialExpiracao - now).toBe(30 * 24 * 60 * 60 * 1000);
    expect(t.planoVencimento).toBeUndefined();
  });

  it('sem plano (Testar grátis): mesmo trial, sem intenção gravada', () => {
    const { updates } = window.ObraSlug.buildAccountUpdates(base);
    const t = updates['tenants/silva'];
    expect(t.plano).toBe('free_trial');
    expect(t.trialExpiracao - now).toBe(30 * 24 * 60 * 60 * 1000);
    expect('planoPretendido' in t).toBe(false);
  });

  it('plano inválido não vira intenção nem quebra a criação', () => {
    for (const invalido of ['gratis', 'MASTER_SYSTEM', '', null, 42]) {
      const { updates } = window.ObraSlug.buildAccountUpdates({ ...base, planoPretendido: invalido });
      expect('planoPretendido' in updates['tenants/silva']).toBe(false);
      expect(updates['tenants/silva'].plano).toBe('free_trial');
    }
    expect(window.ObraSlug.normalizePlanoPretendido('pro_anual')).toBe('pro');
    expect(window.ObraSlug.normalizePlanoPretendido('ilimitado')).toBe('ilimitado');
  });

  it('auth_core não redireciona ao checkout no cadastro (e-mail e Google)', () => {
    expect(authCore).not.toContain('buildKiwifyCheckoutUrl');
    expect(authCore).not.toContain('obra_last_checkout');
    expect(authCore).not.toContain('checkout.url');
    // Os dois cadastros passam pelo mesmo handleAuthSuccess/onboarding.
    expect(authCore).toContain('handleAuthSuccess(result.user)');
    expect(authCore).toContain('handleAuthSuccess(userCredential.user, name)');
    expect(authCore).toContain("paramsCadastro.get('plano')");
    expect(authCore).toContain('planoPretendido });');
    expect(slugOnboarding).toContain('planoPretendido: ctx.planoPretendido');
  });

  it('rules: planoPretendido só nasce start/pro/ilimitado e depois é imutável', () => {
    const validate = regras.rules.tenants.$tenantId.planoPretendido['.validate'];
    expect(validate).toContain("newData.val() === 'start'");
    expect(validate).toContain("newData.val() === 'pro'");
    expect(validate).toContain("newData.val() === 'ilimitado'");
    expect(validate).toContain('newData.val() === data.val()');
    // persistDB nunca reenvia o campo (senão o .validate derrubaria a gravação).
    expect(dataCore).toContain("'planoPretendido',");
  });

  it('checkout dentro do app continua existindo para quem assina depois', () => {
    expect(plans).toContain('window.startKiwifyCheckout');
    expect(plans).toContain('external_reference');
    // Sem tenant (landing), Assinar vai ao cadastro preservando o plano.
    expect(plans).toContain("'login?mode=signup&plano='");
  });
});

describe('textos consistentes: criar conta, 30 dias grátis, depois Kiwify', () => {
  it('home (preços + FAQ) conta a mesma história, sem cobrança hoje', () => {
    expect(landingHtml).toContain(FRASE);
    expect(landingHtml).toContain(FRASE_FIM);
    expect(landingHtml).toContain('nada é cobrado hoje');
    expect(landingHtml).toContain('A cobrança só começa quando você assina após os 30 dias grátis');
    expect(landingHtml).not.toContain('seguir direto ao pagamento');
  });

  it('cadastro sem plano mostra a frase única', () => {
    expect(loginHtml).toContain(`Crie sua conta e ${FRASE}. ${FRASE_FIM}.`);
    expect(authCore).toContain(`Crie sua conta e ${FRASE}. ${FRASE_FIM}.`);
  });

  it('banner com plano mostra plano e valor após o teste, sem pagar hoje', () => {
    expect(loginHtml).toContain("info.dados.preco + info.dados.periodo + ' após o teste'");
    expect(loginHtml).toContain('sem cartão e sem cobrança hoje');
    expect(loginHtml).toContain(FRASE_FIM);
    expect(loginHtml).not.toContain('seguir direto ao pagamento');
    expect(loginHtml).not.toContain('pagamento seguro');
  });
});

describe('fim do trial oferece o plano pretendido', () => {
  const PLANOS = {
    start: { nome: 'Start', preco: 'R$ 69,90', periodo: '/mês' },
    pro: { nome: 'Pro', preco: 'R$ 105,90', periodo: '/mês' },
    ilimitado: { nome: 'Ilimitado', preco: 'R$ 299,90', periodo: '/mês' }
  };
  const AGORA = new Date('2026-12-14T12:00:00').getTime();
  const DIA = 86400000;

  function montarEstado(db) {
    const ini = dataCore.indexOf('// ==================== CANCELAMENTO / RETENÇÃO DA ASSINATURA');
    const fim = dataCore.indexOf('/**\n * Popula a seção de billing');
    const codigo = dataCore.slice(ini, fim);
    const api = new Function(
      'window', 'document', 'DB', 'firebase', '_currentTenantId', 'CURRENT_TENANT_ID',
      '_getBillingSessionUser', '_sessionRole', 'openModal',
      codigo + '\nreturn { montarEstadoAssinatura };'
    )(
      { OBRA_PLANOS: PLANOS, openEmailSuporte: vi.fn() }, document, db, null,
      'tenant-teste', 'tenant-teste',
      () => ({ role: 'admin', email: 'dono@empresa.com' }),
      (u) => (u && u.role) || 'admin',
      vi.fn(async () => {})
    );
    return api.montarEstadoAssinatura(db, 'admin', AGORA);
  }

  it('assinatura (admin) mostra o plano escolhido e o valor após o teste', () => {
    const e = montarEstado({
      plano: 'free_trial', planoPretendido: 'start', trialExpiracao: AGORA + 10 * DIA
    });
    expect(e.tipo).toBe('trial');
    expect(e.planoPretendido).toBe('start');
    expect(e.detalhe).toContain('Plano escolhido no cadastro: Start — R$ 69,90/mês após o teste');
    expect(e.detalhe).toContain(FRASE_FIM);
    expect(e.podeCancelar).toBe(false);
  });

  it('sem intenção registrada, trial segue oferecendo assinar na Kiwify', () => {
    const e = montarEstado({ plano: 'free_trial', trialExpiracao: AGORA + 10 * DIA });
    expect(e.tipo).toBe('trial');
    expect(e.planoPretendido).toBeNull();
    expect(e.detalhe).toContain('assine um plano na Kiwify');
  });

  it('banner de fim de trial assina o plano pretendido (fallback Pro)', () => {
    const ini = appCore.indexOf('function renderTrialBanner(');
    const fim = appCore.indexOf('function renderSlugTrialBanner(');
    const fn = appCore.slice(ini, fim);
    const render = new Function(fn + '\nreturn renderTrialBanner;')();

    render(5, 'ilimitado');
    let banner = document.getElementById('trial-banner');
    expect(banner.innerHTML).toContain("startKiwifyCheckout('ilimitado')");
    expect(banner.innerHTML).toContain('Assinar Ilimitado');
    expect(banner.innerHTML).toContain(FRASE_FIM);

    render(5, undefined);
    banner = document.getElementById('trial-banner');
    expect(banner.innerHTML).toContain("startKiwifyCheckout('pro')");
    expect(banner.innerHTML).toContain('Assinar Pro');
    banner.remove();
  });
});
