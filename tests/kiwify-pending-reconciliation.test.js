import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  handleKiwifyWebhook,
  reconciliarPagamentosPendentes,
  sanitizarEmail
} from '../functions/kiwify.js';

const SECRET = 'kiwify_webhook_secret';
const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function criarDb(estadoInicial = {}) {
  const dados = JSON.parse(JSON.stringify(estadoInicial));

  function ler(caminho) {
    if (!caminho) return dados;
    if (Object.prototype.hasOwnProperty.call(dados, caminho)) return dados[caminho];
    const prefix = caminho.endsWith('/') ? caminho : `${caminho}/`;
    const filhos = {};
    let encontrou = false;
    for (const [k, v] of Object.entries(dados)) {
      if (k.startsWith(prefix)) {
        encontrou = true;
        const resto = k.slice(prefix.length);
        const primeiroSeg = resto.split('/')[0];
        if (!resto.includes('/')) {
          filhos[primeiroSeg] = v;
        }
      }
    }
    return encontrou ? filhos : null;
  }

  function gravar(caminho, valor) {
    if (valor == null) {
      delete dados[caminho];
    } else {
      dados[caminho] = valor;
    }
  }

  function ref(caminho = '') {
    return {
      once: async () => {
        const v = ler(caminho);
        return { exists: () => v != null, val: () => v };
      },
      set: async (v) => gravar(caminho, v),
      update: async (v) => {
        if (caminho) {
          gravar(caminho, { ...(ler(caminho) || {}), ...v });
          return;
        }
        for (const [k, valor] of Object.entries(v)) gravar(k, valor);
      },
      remove: async () => gravar(caminho, null),
      push: (v) => {
        const key = `debug_${Math.random().toString(36).slice(2)}`;
        if (v !== undefined) gravar(`${caminho}/${key}`, v);
        return { key, set: async (valor) => gravar(`${caminho}/${key}`, valor) };
      },
      transaction: async (fn) => {
        const anterior = ler(caminho);
        const proximo = fn(anterior);
        if (proximo !== undefined) gravar(caminho, proximo);
        return { committed: proximo !== undefined, snapshot: { val: () => proximo === undefined ? anterior : proximo } };
      }
    };
  }

  return { ref, dados };
}

function reqKiwify(body) {
  const raw = Buffer.from(JSON.stringify(body), 'utf8');
  const signature = crypto.createHmac('sha1', SECRET).update(raw).digest('hex');
  return {
    method: 'POST',
    rawBody: raw,
    body,
    query: { signature },
    headers: {}
  };
}

function resMock() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    send(b) { this.body = b; return this; },
    json(b) { this.body = b; return this; }
  };
}

describe('Kiwify — reconciliação automática de compras pending_tenant', () => {
  it('indexa compra sem tenant por e-mail e ativa automaticamente ao criar a empresa', async () => {
    const db = criarDb({ tenants: {} });
    const email = 'Comprador.Novo@Empresa.com';
    const res = resMock();

    await handleKiwifyWebhook(reqKiwify({
      order_id: 'ORD_LATE_01',
      webhook_event_type: 'order_approved',
      order_status: 'paid',
      Product: { product_name: 'Obra Real - Plano Pro Mensal' },
      Commissions: { charge_amount: 10590 },
      payment_method: 'pix',
      Customer: { email }
    }), res, { secret: SECRET, db });

    expect(res.statusCode).toBe(202);
    expect(db.dados['billing_events/ORD_LATE_01/order_approved'].status).toBe('pending_tenant');
    const chaveEmail = sanitizarEmail(email);
    expect(db.dados[`pending_billing_by_email/${chaveEmail}/ORD_LATE_01_order_approved`]).toBeTruthy();

    // Usuário cria a empresa depois usando o mesmo e-mail:
    db.dados['tenants/construtoranovaltda'] = {
      emailAdmin: 'comprador.novo@empresa.com',
      plano: 'free_trial',
      status: 'ativo'
    };

    const rec = await reconciliarPagamentosPendentes(db, {
      tenantId: 'construtoranovaltda',
      email: 'comprador.novo@empresa.com',
      agora: Date.now()
    });

    expect(rec.replayed).toBe(1);
    expect(db.dados['tenants/construtoranovaltda/plano']).toBe('pro');
    expect(db.dados['tenants/construtoranovaltda/status']).toBe('ativo');
    expect(db.dados['tenants/construtoranovaltda/billingState']).toBe('ativo');
    expect(db.dados['tenants/construtoranovaltda/config/limiteObras']).toBe(5);
    expect(db.dados['tenants/construtoranovaltda/origemAtivacao']).toBe('kiwify');
    expect(db.dados['billing_events/ORD_LATE_01/order_approved'].status).toBe('success');
    expect(db.dados['billing_events/ORD_LATE_01/order_approved'].tenantId).toBe('construtoranovaltda');
    expect(db.dados[`pending_billing_by_email/${chaveEmail}/ORD_LATE_01_order_approved`]).toBeUndefined();
  });

  it('reprocessa múltiplos eventos pendentes em ordem cronológica (compra + reembolso bloqueia)', async () => {
    const db = criarDb({ tenants: {} });
    const email = 'estorno@cliente.com';
    const agoraReal = Date.now;

    try {
      Date.now = () => 1_700_000_001_000;
      await handleKiwifyWebhook(reqKiwify({
        order_id: 'ORD_MULTI_1',
        webhook_event_type: 'order_approved',
        order_status: 'paid',
        Product: { product_name: 'Plano Start' },
        Commissions: { charge_amount: 6990 },
        Customer: { email }
      }), resMock(), { secret: SECRET, db });

      Date.now = () => 1_700_000_009_000;
      await handleKiwifyWebhook(reqKiwify({
        order_id: 'ORD_MULTI_1',
        webhook_event_type: 'order_refunded',
        order_status: 'refunded',
        Customer: { email }
      }), resMock(), { secret: SECRET, db });
    } finally {
      Date.now = agoraReal;
    }

    const rec = await reconciliarPagamentosPendentes(db, {
      tenantId: 'empresaestorno',
      email,
      agora: 1_700_000_020_000
    });

    expect(rec.replayed).toBe(2);
    expect(db.dados['tenants/empresaestorno/plano']).toBe('start');
    expect(db.dados['tenants/empresaestorno/status']).toBe('bloqueado_pagamento');
    expect(db.dados['tenants/empresaestorno/billingState']).toBe('bloqueado');
    expect(db.dados['tenants/empresaestorno/motivoBloqueio']).toBe('reembolso');
  });

  it('exporta a Cloud Function reconciliarCompraPendente em functions/index.js', () => {
    const indexSrc = read('functions/index.js');
    expect(indexSrc).toContain('onValueCreated("tenants/{tenantId}"');
    expect(indexSrc).toContain('exports.reconciliarCompraPendente');
    expect(indexSrc).toContain('reconciliarPagamentosPendentes');
  });
});

describe('Landing & Login — funil de checkout sem pagamento órfão', () => {
  function carregarPlans({ tenantId = '', slugInputValue = '' } = {}) {
    const opened = [];
    const location = { href: 'https://obrareal.com/' };
    const windowObj = {
      location,
      open: (url, target) => opened.push({ url, target })
    };
    const sandbox = {
      window: windowObj,
      document: slugInputValue
        ? { getElementById: (id) => (id === 'slug' ? { value: slugInputValue } : null) }
        : undefined,
      sessionStorage: {
        getItem: (k) => (k === 'gestaoUser' && tenantId ? JSON.stringify({ tenantId }) : null)
      },
      console
    };
    vm.runInNewContext(read('public/js/plans.js'), sandbox);
    return { windowObj, location, opened };
  }

  it('sem sessão ativa, startKiwifyCheckout redireciona para login?mode=signup preservando ?plano=', () => {
    const { windowObj, location, opened } = carregarPlans({ tenantId: '' });
    windowObj.startKiwifyCheckout('pro');
    expect(opened).toHaveLength(0);
    expect(location.href).toBe('login?mode=signup&plano=pro');
  });

  it('sem sessão ativa e com #slug preenchido na landing, preserva ?plano= e &slug=', () => {
    const { windowObj, location, opened } = carregarPlans({ tenantId: '', slugInputValue: 'Silva Eng' });
    windowObj.startKiwifyCheckout('pro');
    expect(opened).toHaveLength(0);
    expect(location.href).toBe('login?mode=signup&plano=pro&slug=silvaeng');
  });

  it('com tenant autenticado na sessão, abre checkout da Kiwify com external_reference', () => {
    const { windowObj, opened } = carregarPlans({ tenantId: 'silvaeng' });
    windowObj.startKiwifyCheckout('pro');
    expect(opened).toHaveLength(1);
    expect(opened[0].url).toBe('https://pay.kiwify.com.br/d0Gfv34?s1=pro&external_reference=silvaeng');
  });

  it('login.html, auth_core.js e obrigado.html sustentam o trial com plano escolhido sem prender quem já tem login', () => {
    const loginHtml = read('public/login.html');
    const authCore = read('public/js/auth_core.js');
    const obrigadoHtml = read('public/obrigado.html');
    const landingHtml = read('public/index.html');
    const appCore = read('public/js/app_core.js');

    expect(loginHtml).toContain('js/plans.js');
    expect(loginHtml).toContain('id="checkout-plan-banner"');
    expect(loginHtml).toContain("url.searchParams.delete('plano')");
    expect(loginHtml).toContain("url.searchParams.delete('mode')");
    expect(loginHtml).toContain("url.searchParams.delete('slug')");
    expect(authCore).toContain('planoPretendido');
    expect(authCore).toContain('newTenantSlug');
    // Trial real de 30 dias: cadastro com plano não redireciona ao checkout.
    expect(authCore).not.toContain('buildKiwifyCheckoutUrl');
    expect(authCore).not.toContain('obra_last_checkout');
    expect(authCore).toContain('slug: slugLanding');
    expect(obrigadoHtml).toContain('obra_last_checkout');
    expect(obrigadoHtml).toContain('mesmo e-mail da compra');
    expect(landingHtml).toContain('js/slug.js');
    expect(landingHtml).toContain('id="trial-submit-btn"');
    expect(landingHtml).toContain('login?mode=signup&slug=');

    const trialBannerFn = appCore.slice(
      appCore.indexOf('function renderTrialBanner('),
      appCore.indexOf('function renderSlugTrialBanner(')
    );
    // Banner do fim do trial oferece o plano pretendido (fallback Pro).
    expect(trialBannerFn).toContain("startKiwifyCheckout('${plano}')");
    expect(trialBannerFn).toContain('planoPretendido');
    expect(trialBannerFn).toContain("openModal('modal-upgrade')");
    expect(trialBannerFn).not.toContain('openWhatsApp');
  });
});
