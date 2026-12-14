// Itens 5+6 da auditoria dos 14 testes (14/12/2026): o webhook confere
// valor/plano contra o catálogo e só aplica efeito em tenant vinculado
// (assinatura registrada ou e-mail do dono/admin). Referência editável
// pelo comprador, sozinha, não ativa nem bloqueia tenant alheio.
import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import { handleKiwifyWebhook, validarAtivacao } from '../functions/kiwify.js';

const SECRET = 'kiwify_webhook_secret';

function criarDb(estadoInicial = {}) {
  const dados = JSON.parse(JSON.stringify(estadoInicial));
  function ler(caminho) {
    if (!caminho) return dados;
    if (Object.prototype.hasOwnProperty.call(dados, caminho)) return dados[caminho];
    const prefix = `${caminho}/`;
    const filhos = {};
    let encontrou = false;
    for (const [k, v] of Object.entries(dados)) {
      if (k.startsWith(prefix)) {
        encontrou = true;
        const resto = k.slice(prefix.length);
        if (!resto.includes('/')) filhos[resto] = v;
      }
    }
    return encontrou ? filhos : null;
  }
  function gravar(caminho, valor) {
    if (valor == null) delete dados[caminho];
    else dados[caminho] = valor;
  }
  function ref(caminho = '') {
    return {
      once: async () => {
        const v = ler(caminho);
        return { exists: () => v != null, val: () => v };
      },
      set: async (v) => gravar(caminho, v),
      update: async (v) => {
        if (caminho) { gravar(caminho, { ...(ler(caminho) || {}), ...v }); return; }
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
        return { committed: proximo !== undefined, snapshot: { val: () => (proximo === undefined ? anterior : proximo) } };
      }
    };
  }
  return { ref, dados };
}

function reqKiwify(body) {
  const raw = Buffer.from(JSON.stringify(body), 'utf8');
  const signature = crypto.createHmac('sha1', SECRET).update(raw).digest('hex');
  return { method: 'POST', rawBody: raw, body, query: { signature }, headers: {} };
}

function resMock() {
  return {
    statusCode: 200, body: null,
    status(c) { this.statusCode = c; return this; },
    send(b) { this.body = b; return this; },
    json(b) { this.body = b; return this; }
  };
}

function baseDb() {
  return criarDb({
    tenants: {
      alpha: { emailAdmin: 'dono@alpha.com', plano: 'free_trial', status: 'ativo', billingState: 'ativo' },
      beta: { emailAdmin: 'dono@beta.com', plano: 'pro', status: 'ativo', billingState: 'ativo', origemAtivacao: 'kiwify' }
    },
    'tenants/alpha': { emailAdmin: 'dono@alpha.com', plano: 'free_trial', status: 'ativo', billingState: 'ativo' },
    'tenants/beta': { emailAdmin: 'dono@beta.com', plano: 'pro', status: 'ativo', billingState: 'ativo', origemAtivacao: 'kiwify' },
    profiles: {}
  });
}

function compra({ orderId = 'ORD_1', plano = 'Pro', valor = 10590, referencia = 'alpha', email = 'dono@alpha.com', extra = {} } = {}) {
  return {
    order_id: orderId,
    webhook_event_type: 'order_approved',
    order_status: 'paid',
    external_reference: referencia,
    Product: { product_name: `Plano ${plano}` },
    Commissions: { charge_amount: valor },
    Customer: { email },
    ...extra
  };
}

describe('validarAtivacao — valor e plano', () => {
  it('aceita os 3 planos pelo preço do catálogo', () => {
    expect(validarAtivacao(compra({ plano: 'Start', valor: 6990 })).plano).toBe('start');
    expect(validarAtivacao(compra({ plano: 'Pro', valor: 10590 })).plano).toBe('pro');
    expect(validarAtivacao(compra({ plano: 'Ilimitado', valor: 29990 })).plano).toBe('ilimitado');
  });

  it('valor menor que o plano não valida; desconto documentado valida', () => {
    expect(validarAtivacao(compra({ plano: 'Ilimitado', valor: 6990 })).motivo)
      .toBe('valor_menor_que_plano');
    const comDesconto = compra({ plano: 'Pro', valor: 5295 });
    comDesconto.Commissions.discount_amount = 5295;
    expect(validarAtivacao(comDesconto).ok).toBe(true);
  });

  it('plano ambíguo não vira Pro; s1 conflitante e moeda estrangeira reprovam', () => {
    expect(validarAtivacao(compra({ plano: 'Generico', valor: 5000 })).motivo).toBe('plano_ambiguo');
    const conflito = compra({ plano: 'Pro', valor: 6990 });
    conflito.trackingParameters = { s1: 'start' };
    expect(validarAtivacao(conflito).motivo).toBe('plano_conflitante');
    const dolar = compra({});
    dolar.currency = 'USD';
    expect(validarAtivacao(dolar).motivo).toBe('moeda_nao_brl');
  });

  it('ID estável do checkout identifica o plano', () => {
    const body = compra({ plano: 'Generico', valor: 10590 });
    body.Product.checkout_id = 'd0Gfv34';
    const v = validarAtivacao(body);
    expect(v.ok).toBe(true);
    expect(v.plano).toBe('pro');
    expect(v.fonteIdentificacao).toBe('id_estavel');
  });
});

describe('webhook — valor menor e plano ambíguo vão para revisão manual', () => {
  it('pagou Start querendo Ilimitado: não ativa, registra manual_review', async () => {
    const db = baseDb();
    const res = resMock();
    await handleKiwifyWebhook(reqKiwify(compra({ plano: 'Ilimitado', valor: 6990 })), res, { secret: SECRET, db });
    expect(res.body.status).toBe('manual_review');
    expect(res.body.motivo).toBe('valor_menor_que_plano');
    expect(db.dados['tenants/alpha/plano']).toBeUndefined();
    const registro = db.dados['billing_events/ORD_1/order_approved'];
    expect(registro.status).toBe('manual_review');
    expect(registro.valorCentavos).toBe(6990);
    expect(registro.esperadoCentavos).toBe(29990);
  });

  it('valor certo ativa o plano certo e registra assinatura/pedido', async () => {
    const db = baseDb();
    const res = resMock();
    const body = compra({ extra: { Subscription: { id: 'sub_123' } } });
    await handleKiwifyWebhook(reqKiwify(body), res, { secret: SECRET, db });
    expect(res.body.status).toBe('processed');
    expect(db.dados['tenants/alpha/plano']).toBe('pro');
    expect(db.dados['kiwify_assinaturas/sub_123'].tenantId).toBe('alpha');
    expect(db.dados['kiwify_pedidos/ORD_1'].tenantId).toBe('alpha');
  });

  it('evento duplicado é idempotente (ativação e manual_review)', async () => {
    const db = baseDb();
    const r1 = resMock(); const r2 = resMock();
    await handleKiwifyWebhook(reqKiwify(compra({})), r1, { secret: SECRET, db });
    const vencimento = db.dados['tenants/alpha/planoVencimento'];
    await handleKiwifyWebhook(reqKiwify(compra({})), r2, { secret: SECRET, db });
    expect(r2.body.status).toBe('already_processed');
    expect(db.dados['tenants/alpha/planoVencimento']).toBe(vencimento);

    const db2 = baseDb();
    const m1 = resMock(); const m2 = resMock();
    const barato = compra({ orderId: 'ORD_BARATO', plano: 'Ilimitado', valor: 100 });
    await handleKiwifyWebhook(reqKiwify(barato), m1, { secret: SECRET, db: db2 });
    await handleKiwifyWebhook(reqKiwify(barato), m2, { secret: SECRET, db: db2 });
    expect(m1.body.status).toBe('manual_review');
    expect(m2.body.status).toBe('manual_review');
    expect(m2.body.idempotente).toBe(true);
    expect(db2.dados['tenants/alpha/plano']).toBeUndefined();
  });
});

describe('webhook — atribuição vinculada', () => {
  it('referência forjada (e-mail de outro) não ativa tenant alheio', async () => {
    const db = baseDb();
    const res = resMock();
    // Atacante compra de verdade, mas aponta external_reference para a vítima.
    await handleKiwifyWebhook(
      reqKiwify(compra({ referencia: 'beta', email: 'atacante@exemplo.com' })),
      res, { secret: SECRET, db });
    expect(res.body.status).toBe('manual_review');
    expect(res.body.motivo).toBe('referencia_sem_vinculo');
    expect(db.dados['tenants/beta/plano']).toBeUndefined();
  });

  it('reembolso com referência forjada não bloqueia tenant alheio', async () => {
    const db = baseDb();
    const res = resMock();
    await handleKiwifyWebhook(reqKiwify({
      order_id: 'ORD_REF_FORJADO',
      webhook_event_type: 'order_refunded',
      order_status: 'refunded',
      external_reference: 'beta',
      Customer: { email: 'atacante@exemplo.com' }
    }), res, { secret: SECRET, db });
    expect(res.body.status).toBe('manual_review');
    expect(db.dados['tenants/beta/status']).toBeUndefined();
    expect(db.dados['tenants/beta/billingState']).toBeUndefined();
  });

  it('reembolso da assinatura registrada bloqueia só o próprio tenant', async () => {
    const db = baseDb();
    // Alpha assina (registra sub_123), depois reembolsa apontando para beta.
    await handleKiwifyWebhook(
      reqKiwify(compra({ extra: { Subscription: { id: 'sub_123' } } })),
      resMock(), { secret: SECRET, db });
    const res = resMock();
    await handleKiwifyWebhook(reqKiwify({
      order_id: 'ORD_2',
      webhook_event_type: 'order_refunded',
      order_status: 'refunded',
      external_reference: 'beta',
      Subscription: { id: 'sub_123' },
      Customer: { email: 'qualquer@exemplo.com' }
    }), res, { secret: SECRET, db });
    expect(res.body.status).toBe('processed');
    expect(db.dados['tenants/alpha/status']).toBe('bloqueado_pagamento');
    expect(db.dados['tenants/beta/status']).toBeUndefined();
  });

  it('renovação da assinatura registrada ativa mesmo sem referência/e-mail igual', async () => {
    const db = baseDb();
    await handleKiwifyWebhook(
      reqKiwify(compra({ extra: { Subscription: { id: 'sub_123' } } })),
      resMock(), { secret: SECRET, db });
    const res = resMock();
    await handleKiwifyWebhook(reqKiwify({
      order_id: 'ORD_RENOVA',
      webhook_event_type: 'subscription_renewed',
      order_status: 'paid',
      Product: { product_name: 'Plano Pro' },
      Commissions: { charge_amount: 10590 },
      Subscription: { id: 'sub_123' },
      Customer: { email: 'financeiro@alpha.com' }
    }), res, { secret: SECRET, db });
    expect(res.body.status).toBe('processed');
    expect(res.body.tenantId).toBe('alpha');
    expect(db.dados['tenants/alpha/plano']).toBe('pro');
  });

  it('cancelamento sem assinatura registrada não põe trial em carência', async () => {
    const db = baseDb();
    const res = resMock();
    await handleKiwifyWebhook(reqKiwify({
      order_id: 'ORD_CANC',
      webhook_event_type: 'subscription_canceled',
      order_status: 'canceled',
      external_reference: 'alpha',
      Customer: { email: 'dono@alpha.com' }
    }), res, { secret: SECRET, db });
    expect(res.body.status).toBe('manual_review');
    expect(res.body.motivo).toBe('sem_assinatura_registrada');
    expect(db.dados['tenants/alpha/billingState']).toBeUndefined();
  });
});
