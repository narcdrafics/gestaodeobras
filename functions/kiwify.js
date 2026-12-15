const crypto = require('crypto');
const { PLANOS, planoPorIdKiwify, MS_DIA } = require('./plan_catalog');

/**
 * Valida a assinatura HMAC-SHA1 enviada pela Kiwify.
 */
function validateKiwifySignature(rawBody, signature, secret) {
  if (!signature || !secret || !rawBody) return false;
  try {
    const rawBuffer = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), 'utf8');
    const computedHex = crypto.createHmac('sha1', secret).update(rawBuffer).digest('hex');
    const sigClean = String(signature).toLowerCase().trim();
    if (sigClean.length !== computedHex.length) return false;
    const sigBuf = Buffer.from(sigClean, 'hex');
    const compBuf = Buffer.from(computedHex, 'hex');
    if (sigBuf.length !== compBuf.length) return false;
    return crypto.timingSafeEqual(sigBuf, compBuf);
  } catch (err) {
    console.error('[Kiwify] Erro na validação criptográfica da assinatura:', err);
    return false;
  }
}

/* Extração e normalização do payload */

function texto(valor) {
  return valor == null ? '' : String(valor).trim();
}

function emailNorm(valor) {
  return texto(valor).toLowerCase();
}

function extrairEmailComprador(body) {
  const b = body && typeof body === 'object' ? body : {};
  return emailNorm(
    (b.Customer && b.Customer.email) ||
    (b.customer && b.customer.email) ||
    b.email ||
    ''
  );
}

/** Referência de tenant gerada pelo app no checkout (external_reference). */
function extrairReferencia(body) {
  const b = body && typeof body === 'object' ? body : {};
  const candidatos = [
    ['external_reference', b.external_reference],
    ['order.external_reference', b.order && b.order.external_reference],
    ['Subscription.external_reference', b.Subscription && b.Subscription.external_reference],
    ['trackingParameters.external_reference', b.trackingParameters && b.trackingParameters.external_reference],
    ['trackingParameters.src', b.trackingParameters && b.trackingParameters.src],
    ['trackingParameters.sck', b.trackingParameters && b.trackingParameters.sck]
  ];
  for (const [fonte, valor] of candidatos) {
    const limpo = texto(valor);
    if (limpo) return { referencia: limpo, fonte };
  }
  return { referencia: '', fonte: null };
}

/** s1 = plano base que o app coloca na URL do checkout (plans.js). */
function extrairS1(body) {
  const b = body && typeof body === 'object' ? body : {};
  const bruto = texto(
    (b.trackingParameters && b.trackingParameters.s1) ||
    (b.tracking && b.tracking.s1) ||
    b.s1 ||
    ''
  ).toLowerCase();
  return ['start', 'pro', 'ilimitado'].includes(bruto) ? bruto : null;
}

function extrairAssinaturaId(body) {
  const b = body && typeof body === 'object' ? body : {};
  return texto(
    (b.Subscription && (b.Subscription.id || b.Subscription.subscription_id)) ||
    (b.subscription && (b.subscription.id || b.subscription.subscription_id)) ||
    b.subscription_id ||
    ''
  ) || null;
}

function extrairProduto(body) {
  const b = body && typeof body === 'object' ? body : {};
  const nome = texto(
    (b.Product && b.Product.product_name) ||
    (b.product && (b.product.name || b.product.product_name)) ||
    b.product_name ||
    (b.order && b.order.product_name) ||
    ''
  );
  const ids = [
    b.Product && b.Product.product_id,
    b.Product && b.Product.id,
    b.product && b.product.id,
    b.product_id,
    b.Subscription && b.Subscription.plan && b.Subscription.plan.id,
    b.Subscription && b.Subscription.plan_id,
    b.plan && b.plan.id,
    b.plan_id,
    b.offer_id,
    b.checkout_id,
    b.Product && b.Product.checkout_id
  ].map(texto).filter(Boolean);
  const frequencia = texto(
    (b.Subscription && b.Subscription.plan && b.Subscription.plan.frequency) ||
    (b.Subscription && b.Subscription.charging_frequency) ||
    (b.subscription && b.subscription.frequency) ||
    ''
  ).toLowerCase();
  const isYearly =
    /anual|yearly|annual/i.test(nome) ||
    frequencia === 'yearly' || frequencia === 'annual' || frequencia === 'anual';
  return { nome, ids, isYearly };
}

function normalizarNome(nome) {
  return String(nome || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/**
 * Família do plano pelo nome do produto. Sem default: nome sem token de
 * plano (ou com tokens de famílias diferentes) é ambíguo e retorna null —
 * antes caía em Pro silenciosamente.
 */
function familiaPorNome(nome) {
  const n = normalizarNome(nome);
  const familias = new Set();
  if (/\bstart\b/.test(n)) familias.add('start');
  if (/\b(pro|premium)\b/.test(n)) familias.add('pro');
  if (/\b(ilimitado|full|master)\b/.test(n)) familias.add('ilimitado');
  if (familias.size !== 1) return null;
  return [...familias][0];
}

function planoDaFamilia(familia, isYearly) {
  if (!familia) return null;
  if (!isYearly) return PLANOS[familia] || null;
  if (familia === 'ilimitado') return PLANOS.full_anual;
  return PLANOS[`${familia}_anual`] || null;
}

function paraCentavos(valor, { reaisSePequeno = false } = {}) {
  const n = Number(valor);
  if (!Number.isFinite(n) || n < 0) return null;
  if (reaisSePequeno && n < 1000) return Math.round(n * 100);
  return Math.round(n);
}

function primeiroCentavos(valores, opcoes) {
  for (const v of valores) {
    if (v == null || v === '') continue;
    const c = paraCentavos(v, opcoes);
    if (c != null) return c;
  }
  return null;
}

/**
 * Valor efetivamente cobrado, em centavos. charge_amount é a fonte
 * primária; order_value é fallback (reais ou centavos). Fontes primárias
 * divergentes entre si = conflito.
 */
function extrairValorCobradoCentavos(body) {
  const b = body && typeof body === 'object' ? body : {};
  const primarios = [
    b.Commissions && b.Commissions.charge_amount,
    b.commissions && b.commissions.charge_amount,
    b.payment && b.payment.charge_amount,
    b.order && b.order.payment && b.order.payment.charge_amount,
    b.charge_amount
  ].filter((v) => v != null && v !== '').map((v) => paraCentavos(v)).filter((v) => v != null);
  const unicos = [...new Set(primarios)];
  if (unicos.length > 1) return { centavos: null, fonte: null, conflito: true };
  if (unicos.length === 1) return { centavos: unicos[0], fonte: 'charge_amount', conflito: false };
  const fallback = primeiroCentavos(
    [b.order_value, b.order && b.order.order_value],
    { reaisSePequeno: true }
  );
  return { centavos: fallback, fonte: fallback == null ? null : 'order_value', conflito: false };
}

function extrairDesconto(body) {
  const b = body && typeof body === 'object' ? body : {};
  const descontoCentavos = primeiroCentavos([
    b.Commissions && b.Commissions.discount_amount,
    b.discount_amount,
    b.order && b.order.discount_amount,
    b.coupon_discount_amount,
    b.desconto_centavos
  ]);
  const cupom = texto(
    b.coupon_code || b.cupom || (b.coupon && (b.coupon.code || b.coupon.name)) ||
    (b.order && b.order.coupon_code) || ''
  ) || null;
  const precoListaCentavos = primeiroCentavos([
    b.Product && b.Product.price,
    b.product && b.product.price,
    b.Subscription && b.Subscription.plan && b.Subscription.plan.price,
    b.plan && b.plan.price,
    b.offer && b.offer.price
  ], { reaisSePequeno: true });
  return { descontoCentavos, cupom, precoListaCentavos };
}

function extrairMoeda(body) {
  const b = body && typeof body === 'object' ? body : {};
  const moeda = texto(
    b.currency ||
    (b.Product && b.Product.currency) ||
    (b.product && b.product.currency) ||
    (b.Commissions && b.Commissions.currency) ||
    (b.order && b.order.currency) ||
    ''
  ).toUpperCase();
  return moeda || null;
}

/**
 * Identifica o plano e confere o valor cobrado contra o catálogo.
 * Ordem: ID estável conhecido > s1 do app > nome do produto (fallback) >
 * valor exato único. Divergência entre fontes, plano ambíguo ou valor
 * menor que o preço (sem desconto documentado) NÃO ativa: revisão manual.
 */
function validarAtivacao(body) {
  const produto = extrairProduto(body);
  const valor = extrairValorCobradoCentavos(body);
  const desconto = extrairDesconto(body);
  const moeda = extrairMoeda(body);
  const base = {
    ok: false,
    motivo: null,
    plano: null,
    familia: null,
    isYearly: produto.isYearly,
    valorCentavos: valor.centavos,
    esperadoCentavos: null,
    descontoCentavos: desconto.descontoCentavos,
    cupom: desconto.cupom,
    fonteIdentificacao: null,
    nomeProduto: produto.nome || null
  };

  if (moeda && moeda !== 'BRL') return { ...base, motivo: 'moeda_nao_brl' };
  if (valor.conflito) return { ...base, motivo: 'valor_conflitante' };
  if (valor.centavos == null) return { ...base, motivo: 'valor_ausente' };

  const familias = [];
  for (const id of produto.ids) {
    const porId = planoPorIdKiwify(id, produto.isYearly);
    if (porId) familias.push({ familia: porId.familia, fonte: 'id_estavel' });
  }
  const s1 = extrairS1(body);
  if (s1) familias.push({ familia: s1, fonte: 's1' });
  const porNome = familiaPorNome(produto.nome);
  if (porNome) familias.push({ familia: porNome, fonte: 'nome_fallback' });

  const distintas = [...new Set(familias.map((f) => f.familia))];
  if (distintas.length > 1) return { ...base, motivo: 'plano_conflitante' };

  let familia = distintas[0] || null;
  let fonte = familias.length ? familias[0].fonte : null;

  if (!familia) {
    const candidatos = ['start', 'pro', 'ilimitado']
      .map((f) => planoDaFamilia(f, produto.isYearly))
      .filter((p) => p && p.precoCentavos === valor.centavos);
    if (candidatos.length !== 1) return { ...base, motivo: 'plano_ambiguo' };
    familia = candidatos[0].familia;
    fonte = 'valor_exato';
  }

  const plano = planoDaFamilia(familia, produto.isYearly);
  if (!plano || plano.precoCentavos == null) {
    return { ...base, familia, fonteIdentificacao: fonte, motivo: 'plano_sem_preco_catalogo' };
  }
  base.familia = familia;
  base.plano = plano.id;
  base.esperadoCentavos = plano.precoCentavos;
  base.fonteIdentificacao = fonte;

  if (valor.centavos >= plano.precoCentavos) {
    // Valor maior pode ser juros de parcelamento, mas se é exatamente o
    // preço de OUTRO plano, o produto cobrado não é o identificado.
    const outroPlano = ['start', 'pro', 'ilimitado']
      .map((f) => planoDaFamilia(f, produto.isYearly))
      .some((p) => p && p.familia !== familia && p.precoCentavos === valor.centavos);
    if (outroPlano) return { ...base, motivo: 'valor_de_outro_plano' };
    return { ...base, ok: true, motivo: valor.centavos > plano.precoCentavos ? 'valor_acima_do_preco' : null };
  }

  // Valor menor: só com desconto/cupom documentado no payload.
  if (desconto.descontoCentavos != null && desconto.descontoCentavos > 0 &&
      valor.centavos + desconto.descontoCentavos >= plano.precoCentavos) {
    return { ...base, ok: true, motivo: 'desconto_documentado' };
  }
  if (desconto.cupom && desconto.precoListaCentavos != null &&
      desconto.precoListaCentavos >= plano.precoCentavos) {
    return { ...base, ok: true, motivo: 'cupom_documentado' };
  }
  return { ...base, motivo: 'valor_menor_que_plano' };
}

/**
 * Mapeia o produto para plano/limites/vencimento (identificação apenas,
 * sem conferir valor). Plano ambíguo retorna plano null — nunca Pro.
 */
function mapProductToPlan(body, agora = Date.now()) {
  const produto = extrairProduto(body);
  let familia = null;
  for (const id of produto.ids) {
    const porId = planoPorIdKiwify(id, produto.isYearly);
    if (porId) { familia = porId.familia; break; }
  }
  if (!familia) familia = extrairS1(body) || familiaPorNome(produto.nome);
  const escolhido = planoDaFamilia(familia, produto.isYearly);
  if (!escolhido) {
    return { plano: null, limites: null, planoVencimento: null, isYearly: produto.isYearly };
  }
  return {
    plano: escolhido.id,
    limites: {
      limiteObras: escolhido.limites.obras,
      limiteUsuarios: escolhido.limites.usuarios,
      limiteTrabalhadores: escolhido.limites.trabalhadores
    },
    planoVencimento: agora + (escolhido.dias * MS_DIA),
    isYearly: produto.isYearly
  };
}

/** Classifica o evento; sinais de ativação + bloqueio juntos = conflito. */
function classificarEvento(eventType, orderStatus) {
  const tipo = texto(eventType).toLowerCase();
  const status = texto(orderStatus).toLowerCase();
  const ativacao = status === 'paid' || tipo === 'order_approved' || tipo === 'subscription_renewed';
  const bloqueio = status === 'refunded' || status === 'chargedback' ||
    tipo === 'order_refunded' || tipo === 'chargeback';
  if (ativacao && bloqueio) return 'conflito';
  if (ativacao) return 'ativacao';
  if (bloqueio) return 'bloqueio';
  if (tipo === 'subscription_canceled') return 'cancelamento';
  if (tipo === 'subscription_late' || status === 'refused') return 'atraso';
  return 'outro';
}

/* Atribuição de tenant */

async function lerNo(db, caminho) {
  try {
    const snap = await db.ref(caminho).once('value');
    return snap && snap.exists() ? snap.val() : null;
  } catch (_) {
    return null;
  }
}

async function resolverReferencia(db, referencia) {
  if (!referencia) return null;
  const direto = await lerNo(db, `tenants/${referencia}`);
  if (direto && typeof direto === 'object') return { tenantId: referencia, tenant: direto };
  const viaSlug = await lerNo(db, `tenants_public/${referencia}/tenantId`);
  if (viaSlug && typeof viaSlug === 'string') {
    const tenant = await lerNo(db, `tenants/${viaSlug}`);
    if (tenant && typeof tenant === 'object') return { tenantId: viaSlug, tenant };
  }
  return null;
}

async function carregarTenantsEPerfis(db) {
  const [tenants, profiles] = await Promise.all([lerNo(db, 'tenants'), lerNo(db, 'profiles')]);
  return {
    tenants: tenants && typeof tenants === 'object' ? tenants : {},
    profiles: profiles && typeof profiles === 'object' ? profiles : {}
  };
}

/** E-mail é do dono (emailAdmin) ou de um admin do tenant? */
function emailVinculado(tenant, profiles, tenantId, email) {
  if (!email || !tenant) return false;
  if (emailNorm(tenant.emailAdmin) === email) return true;
  return Object.values(profiles || {}).some((p) =>
    p && emailNorm(p.email) === email && p.tenantId === tenantId &&
    (p.role === 'admin' || p.role === 'super_admin'));
}

function tenantsDoEmail(tenants, profiles, email) {
  if (!email) return [];
  const achados = new Set();
  for (const [tid, t] of Object.entries(tenants || {})) {
    if (t && emailNorm(t.emailAdmin) === email) achados.add(tid);
  }
  for (const p of Object.values(profiles || {})) {
    if (p && emailNorm(p.email) === email && p.tenantId && p.tenantId !== 'MASTER_SYSTEM' &&
        (p.role === 'admin' || p.role === 'super_admin')) {
      achados.add(p.tenantId);
    }
  }
  return [...achados];
}

/** Chave de nó segura para o Realtime Database. */
function chaveSegura(valor) {
  return String(valor || 'unknown').replace(/[.#$[\]/]/g, '_').slice(0, 128);
}

/**
 * Assinatura/pedido já registrado pelo servidor para um tenant.
 * Fontes confiáveis (só o Admin SDK escreve): índices kiwify_assinaturas /
 * kiwify_pedidos e billing_events com success. ultimoPagamento é legado
 * gravável pelo cliente, então só vale se apontar para um único tenant.
 */
async function buscarRegistro(db, { assinaturaId, orderId, tenants }) {
  const achados = new Map();
  const registrar = (tenantId, fonte) => {
    if (tenantId && typeof tenantId === 'string') achados.set(tenantId, fonte);
  };

  if (assinaturaId) {
    const idx = await lerNo(db, `kiwify_assinaturas/${chaveSegura(assinaturaId)}`);
    registrar(typeof idx === 'string' ? idx : idx && idx.tenantId, 'assinatura_registrada');
  }
  if (orderId) {
    const idx = await lerNo(db, `kiwify_pedidos/${chaveSegura(orderId)}`);
    registrar(typeof idx === 'string' ? idx : idx && idx.tenantId, 'pedido_registrado');
    const eventos = await lerNo(db, `billing_events/${chaveSegura(orderId)}`);
    if (eventos && typeof eventos === 'object') {
      for (const ev of Object.values(eventos)) {
        if (ev && ev.status === 'success' && ev.tenantId) registrar(ev.tenantId, 'pedido_registrado');
      }
    }
    if (!achados.size && tenants) {
      const legados = Object.entries(tenants)
        .filter(([, t]) => t && t.ultimoPagamento && texto(t.ultimoPagamento.orderId) === texto(orderId))
        .map(([tid]) => tid);
      if (legados.length === 1) registrar(legados[0], 'pedido_legado');
      else if (legados.length > 1) return { tenantId: null, fonte: null, ambiguo: true };
    }
  }

  if (achados.size > 1) return { tenantId: null, fonte: null, ambiguo: true };
  const [primeiro] = [...achados.entries()];
  return primeiro
    ? { tenantId: primeiro[0], fonte: primeiro[1], ambiguo: false }
    : { tenantId: null, fonte: null, ambiguo: false };
}

function temPagamentoKiwifyAnterior(tenant) {
  return !!tenant && (
    tenant.origemAtivacao === 'kiwify' ||
    (tenant.ultimoPagamento && tenant.ultimoPagamento.origem === 'kiwify')
  );
}

/**
 * Decide a qual tenant o evento pode ser aplicado.
 * - Assinatura/pedido já registrado manda (renovação, reembolso, cancelamento).
 * - Primeira compra: referência do app + e-mail do dono/admin do tenant,
 *   ou e-mail único de dono/admin. Referência sozinha (campo que o
 *   comprador pode editar na URL do checkout) não ativa nem bloqueia.
 * - Bloqueio/cancelamento/atraso sem assinatura registrada só atingem
 *   tenant com pagamento Kiwify anterior e e-mail vinculado.
 */
async function resolverAtribuicao(body, db, { orderId, kind }) {
  const email = extrairEmailComprador(body);
  const assinaturaId = extrairAssinaturaId(body);
  const { referencia, fonte: fonteReferencia } = extrairReferencia(body);
  const { tenants, profiles } = await carregarTenantsEPerfis(db);

  const registro = await buscarRegistro(db, { assinaturaId, orderId, tenants });
  if (registro.ambiguo) {
    return { autorizado: false, tenantId: null, tenantCandidato: null, motivo: 'registro_ambiguo', email, assinaturaId, referencia };
  }
  if (registro.tenantId) {
    const tenant = tenants[registro.tenantId] || await lerNo(db, `tenants/${registro.tenantId}`);
    if (tenant) {
      return {
        autorizado: true, tenantId: registro.tenantId, tenant, fonte: registro.fonte,
        email, assinaturaId, referencia
      };
    }
  }

  const refResolvida = referencia ? await resolverReferencia(db, referencia) : null;
  const doEmail = tenantsDoEmail(tenants, profiles, email);

  if (refResolvida) {
    const vinculado = emailVinculado(refResolvida.tenant, profiles, refResolvida.tenantId, email);
    if (!vinculado) {
      return {
        autorizado: false, tenantId: null, tenantCandidato: refResolvida.tenantId,
        motivo: 'referencia_sem_vinculo', email, assinaturaId, referencia
      };
    }
    if (kind !== 'ativacao' && kind !== 'outro' && !temPagamentoKiwifyAnterior(refResolvida.tenant)) {
      return {
        autorizado: false, tenantId: null, tenantCandidato: refResolvida.tenantId,
        motivo: 'sem_assinatura_registrada', email, assinaturaId, referencia
      };
    }
    return {
      autorizado: true, tenantId: refResolvida.tenantId, tenant: refResolvida.tenant,
      fonte: `referencia+email (${fonteReferencia})`, email, assinaturaId, referencia
    };
  }

  if (doEmail.length > 1) {
    return { autorizado: false, tenantId: null, tenantCandidato: null, motivo: 'email_ambiguo', email, assinaturaId, referencia };
  }
  if (doEmail.length === 1) {
    const tenantId = doEmail[0];
    const tenant = tenants[tenantId] || await lerNo(db, `tenants/${tenantId}`);
    if (tenant) {
      if (kind !== 'ativacao' && kind !== 'outro' && !temPagamentoKiwifyAnterior(tenant)) {
        return {
          autorizado: false, tenantId: null, tenantCandidato: tenantId,
          motivo: 'sem_assinatura_registrada', email, assinaturaId, referencia
        };
      }
      return { autorizado: true, tenantId, tenant, fonte: 'email_vinculado', email, assinaturaId, referencia };
    }
  }

  return { autorizado: false, tenantId: null, tenantCandidato: null, motivo: 'tenant_nao_identificado', email, assinaturaId, referencia };
}

/**
 * Compatibilidade: tenant ao qual o evento pode ser aplicado, ou null.
 * (A query da URL não é mais aceita como referência: a assinatura HMAC
 * cobre o corpo, não a query.)
 */
async function identifyTenant(body, query, db) {
  const orderId = texto(body && (body.order_id || body.id || (body.order && body.order.id)));
  const kind = classificarEvento(
    body && (body.webhook_event_type || body.event),
    body && (body.order_status || body.status)
  );
  const atribuicao = await resolverAtribuicao(body || {}, db, { orderId, kind });
  return atribuicao.autorizado ? atribuicao.tenantId : null;
}

/* Registro, idempotência e efeitos */

async function recordWebhookDebug(db, { payload, result, signatureValid, orderId, eventType, orderStatus, incluirPayload = true }) {
  try {
    const agora = Date.now();
    const p = payload || {};
    const email = incluirPayload ? (p.email || (p.Customer && p.Customer.email) || 'N/A') : 'N/A';
    const tenantId = incluirPayload ? (p.external_id || p.external_reference || (p.order && p.order.external_reference) || 'N/A') : 'N/A';
    // Requisições rejeitadas não podem virar depósito de PII arbitrário.
    const registro = incluirPayload ? p : {
      order_id: p.order_id || null,
      webhook_event_type: p.webhook_event_type || null,
      order_status: p.order_status || null
    };

    await db.ref('webhook_debug').push({
      timestamp: agora,
      payload: registro,
      result: result || 'Processado',
      signatureValid: !!signatureValid,
      orderId: orderId || p.order_id || 'N/A',
      eventType: eventType || p.webhook_event_type || 'N/A',
      status: orderStatus || p.order_status || 'N/A',
      email,
      tenantId
    });
  } catch (err) {
    console.error('[Kiwify] Erro ao gravar webhook_debug:', err);
  }
}

/**
 * Reserva o evento de forma atômica ANTES de qualquer efeito no tenant.
 * 'manual_review' é terminal para o mesmo payload; payload corrigido
 * (hash diferente) pode ser reavaliado.
 */
async function reservarEvento(eventRef, { agora, payloadHash, tenantId, orderId, eventType, orderStatus }) {
  const info = {
    status: 'processing',
    claimedAt: agora,
    payloadHash,
    tenantId,
    orderId,
    eventType,
    orderStatus
  };

  if (typeof eventRef.transaction === 'function') {
    const tx = await eventRef.transaction((atual) => {
      if (!atual) return info;
      if (atual.status === 'success') return undefined;
      if (atual.status === 'manual_review') {
        return atual.payloadHash === payloadHash ? undefined : info;
      }
      if (atual.status === 'failed') return info;
      if (atual.status === 'pending_tenant') {
        if (!tenantId && atual.payloadHash === payloadHash) return undefined;
        return info;
      }
      const expirado = agora - (Number(atual.claimedAt) || 0) > 2 * 60 * 1000;
      if (atual.status === 'processing' && expirado) return info;
      return undefined;
    });
    if (!tx.committed) {
      const existente = (tx.snapshot && tx.snapshot.val && tx.snapshot.val()) || null;
      return {
        jaProcessado: true,
        existente,
        pendenteSemMudanca: !!(existente && existente.status === 'pending_tenant' && !tenantId && existente.payloadHash === payloadHash),
        manualSemMudanca: !!(existente && existente.status === 'manual_review' && existente.payloadHash === payloadHash)
      };
    }
    return { claimedAt: agora };
  }

  const snap = await eventRef.once('value');
  if (snap.exists()) {
    const existente = snap.val();
    return {
      jaProcessado: true,
      existente,
      pendenteSemMudanca: !!(existente && existente.status === 'pending_tenant' && !tenantId && existente.payloadHash === payloadHash),
      manualSemMudanca: !!(existente && existente.status === 'manual_review' && existente.payloadHash === payloadHash)
    };
  }
  await eventRef.set(info);
  return { claimedAt: agora };
}

function sanitizarEmail(email) {
  return String(email || '').toLowerCase().trim().replace(/\./g, ',');
}

function calcularPayloadHash(body) {
  const canonico = { ...(body || {}) };
  delete canonico.order_status;
  delete canonico.status;
  return crypto.createHash('sha256')
    .update(JSON.stringify(canonico))
    .digest('hex');
}

/**
 * Constrói os updates multi-path no tenant. Ativação exige
 * `validacao.ok` (valor/plano conferidos) — quem chama garante.
 */
async function construirUpdatesEventoTenant({ body, orderId, eventType, orderStatus, tenantId, agora, db, validacao, assinaturaId }) {
  const updates = {};
  const valor = extrairValorCobradoCentavos(body);
  const chargeAmount = valor.centavos == null ? 0 : valor.centavos / 100;
  const paymentMethod = body.payment_method || 'kiwify';
  const kind = classificarEvento(eventType, orderStatus);
  let resultadoLog = 'Success: Evento processado';

  const ultimoPagamento = {
    orderId,
    valor: chargeAmount,
    data: agora,
    metodo: paymentMethod,
    origem: 'kiwify',
    status: orderStatus,
    eventType
  };

  // Índices servidor-only que amarram assinatura/pedido ao tenant para
  // renovação, reembolso e cancelamento futuros.
  const registrarIndices = (plano) => {
    if (assinaturaId) {
      updates[`kiwify_assinaturas/${chaveSegura(assinaturaId)}`] = {
        tenantId, plano: plano || null, orderId, atualizadoEm: agora
      };
    }
    if (orderId) {
      updates[`kiwify_pedidos/${chaveSegura(orderId)}`] = {
        tenantId, plano: plano || null, assinaturaId: assinaturaId || null, atualizadoEm: agora
      };
    }
  };

  if (kind === 'ativacao') {
    if (!validacao || !validacao.ok) {
      throw new Error('Ativação sem validação de valor/plano');
    }
    const escolhido = PLANOS[validacao.plano];
    const planoVencimento = agora + (escolhido.dias * MS_DIA);

    updates[`tenants/${tenantId}/plano`] = escolhido.id;
    updates[`tenants/${tenantId}/status`] = 'ativo';
    updates[`tenants/${tenantId}/billingState`] = 'ativo';
    updates[`tenants/${tenantId}/billingStateMotivo`] = 'pagamento_aprovado';
    updates[`tenants/${tenantId}/planoVencimento`] = planoVencimento;
    updates[`tenants/${tenantId}/origemAtivacao`] = 'kiwify';
    updates[`tenants/${tenantId}/ultimoPagamento`] = ultimoPagamento;
    updates[`tenants/${tenantId}/assinaturaKiwify`] = {
      plano: escolhido.id,
      orderId,
      assinaturaId: assinaturaId || null,
      atualizadoEm: agora
    };
    updates[`tenants/${tenantId}/config/limiteObras`] = escolhido.limites.obras;
    updates[`tenants/${tenantId}/config/limiteUsuarios`] = escolhido.limites.usuarios;
    updates[`tenants/${tenantId}/config/limiteTrabalhadores`] = escolhido.limites.trabalhadores;
    updates[`tenants/${tenantId}/carenciaAte`] = null;
    updates[`tenants/${tenantId}/motivoBloqueio`] = null;
    registrarIndices(escolhido.id);

    resultadoLog = `Success: Ativado plano ${escolhido.id.toUpperCase()} para tenant ${tenantId}`;
    console.log(`[Kiwify] Ativando tenant ${tenantId}: plano=${escolhido.id}, vencimento=${new Date(planoVencimento).toISOString()}`);
  } else if (kind === 'bloqueio') {
    const motivo = texto(eventType).toLowerCase() === 'chargeback' || texto(orderStatus).toLowerCase() === 'chargedback'
      ? 'chargeback' : 'reembolso';
    updates[`tenants/${tenantId}/status`] = 'bloqueado_pagamento';
    updates[`tenants/${tenantId}/billingState`] = 'bloqueado';
    updates[`tenants/${tenantId}/billingStateMotivo`] = motivo;
    updates[`tenants/${tenantId}/motivoBloqueio`] = motivo;
    updates[`tenants/${tenantId}/dataBloqueio`] = agora;
    updates[`tenants/${tenantId}/ultimoPagamento`] = ultimoPagamento;
    registrarIndices(null);

    resultadoLog = `Success: Tenant ${tenantId} bloqueado por ${motivo}`;
    console.warn(`[Kiwify] Tenant ${tenantId} bloqueado por ${eventType || orderStatus}`);
  } else if (kind === 'cancelamento') {
    const tenantSnap = await db.ref(`tenants/${tenantId}`).once('value');
    const tenantData = tenantSnap.val() || {};
    const vencimentoAtual = tenantData.planoVencimento || agora;

    if (vencimentoAtual > agora) {
      updates[`tenants/${tenantId}/cancelamentoAgendado`] = true;
      updates[`tenants/${tenantId}/dataCancelamento`] = agora;
      if (tenantData.status !== 'bloqueado_pagamento' && tenantData.billingState !== 'bloqueado') {
        updates[`tenants/${tenantId}/billingState`] = 'ativo';
      }
      resultadoLog = `Success: Cancelamento agendado para o fim do ciclo (Tenant ${tenantId})`;
    } else {
      updates[`tenants/${tenantId}/status`] = 'carencia';
      updates[`tenants/${tenantId}/billingState`] = 'carencia';
      updates[`tenants/${tenantId}/billingStateMotivo`] = 'cancelamento_em_carencia';
      updates[`tenants/${tenantId}/carenciaAte`] = agora + (3 * 24 * 60 * 60 * 1000);
      updates[`tenants/${tenantId}/cancelamentoAgendado`] = true;
      resultadoLog = `Success: Tenant ${tenantId} em carência de 3 dias pós-cancelamento`;
    }
    updates[`tenants/${tenantId}/ultimoPagamento`] = ultimoPagamento;
    registrarIndices(null);
    console.log(`[Kiwify] Assinatura cancelada para tenant ${tenantId}.`);
  } else if (kind === 'atraso') {
    updates[`tenants/${tenantId}/status`] = 'carencia';
    updates[`tenants/${tenantId}/billingState`] = 'carencia';
    updates[`tenants/${tenantId}/billingStateMotivo`] = 'atraso_em_carencia';
    updates[`tenants/${tenantId}/carenciaAte`] = agora + (5 * 24 * 60 * 60 * 1000);
    updates[`tenants/${tenantId}/avisoCarencia`] = 'Sua assinatura está com renovação pendente. Regularize o pagamento para evitar suspensão.';
    updates[`tenants/${tenantId}/ultimoPagamento`] = ultimoPagamento;
    registrarIndices(null);

    resultadoLog = `Success: Tenant ${tenantId} colocado em carência de 5 dias (Atraso)`;
    console.warn(`[Kiwify] Tenant ${tenantId} colocado em carência por atraso de pagamento.`);
  }

  return { updates, resultadoLog, chargeAmount, paymentMethod };
}

function registroManualReview({ orderId, eventType, orderStatus, payloadHash, agora, motivo, kind, atribuicao, validacao }) {
  return {
    orderId,
    eventType,
    orderStatus,
    status: 'manual_review',
    motivo,
    kind,
    tenantId: null,
    tenantCandidato: (atribuicao && atribuicao.tenantCandidato) || null,
    planoIdentificado: (validacao && validacao.plano) || null,
    valorCentavos: validacao ? validacao.valorCentavos : null,
    esperadoCentavos: validacao ? validacao.esperadoCentavos : null,
    fonteIdentificacao: (validacao && validacao.fonteIdentificacao) || null,
    customerEmail: (atribuicao && atribuicao.email) || null,
    payloadHash,
    claimedAt: agora,
    processedAt: agora
  };
}

/**
 * Processador principal do webhook da Kiwify.
 */
async function handleKiwifyWebhook(req, res, { secret, db }) {
  const body = req.body || {};
  const orderId = String(body.order_id || body.id || (body.order && body.order.id) || 'SEM_ORDER_ID').trim();
  const eventType = String(body.webhook_event_type || body.event || 'unknown').trim();
  const orderStatus = String(body.order_status || body.status || '').toLowerCase().trim();
  const kind = classificarEvento(eventType, orderStatus);

  if (req.method !== 'POST') {
    await recordWebhookDebug(db, {
      payload: body,
      result: `Método ${req.method} rejeitado (Requer POST)`,
      signatureValid: false,
      orderId, eventType, orderStatus,
      incluirPayload: false
    });
    return res.status(401).send('Unauthorized: POST required');
  }

  const assinaturas = [
    req.query && req.query.signature,
    req.headers && req.headers['x-kiwify-signature']
  ].filter(Boolean);
  const isValid = Buffer.isBuffer(req.rawBody) && req.rawBody.length > 0 &&
    assinaturas.some((s) => validateKiwifySignature(req.rawBody, s, secret));

  if (!isValid) {
    const motivoAssinatura = !secret
      ? 'KIWIFY_TOKEN ausente/não configurado no Cloud Functions'
      : (!assinaturas.length ? 'Assinatura ausente (?signature= ou x-kiwify-signature)' : 'Assinatura HMAC-SHA1 inválida (token divergente)');
    console.warn(`[Kiwify] Assinatura inválida: ${motivoAssinatura}`);
    await recordWebhookDebug(db, {
      payload: body,
      result: `Rejeitado 401: ${motivoAssinatura}`,
      signatureValid: false,
      orderId, eventType, orderStatus,
      incluirPayload: false
    });
    return res.status(401).send(`Unauthorized: Invalid signature (${motivoAssinatura})`);
  }

  if (!orderId || orderId === 'SEM_ORDER_ID') {
    console.warn('[Kiwify] Payload sem order_id recebido:', body);
    await recordWebhookDebug(db, {
      payload: body,
      result: 'Rejeitado 400: order_id ausente no payload',
      signatureValid: true,
      orderId, eventType, orderStatus,
      incluirPayload: false
    });
    return res.status(400).json({ error: 'Missing order_id' });
  }

  console.log(`[Kiwify] Recebido evento: orderId=${orderId}, type=${eventType}, status=${orderStatus}`);

  // Atribuição + validação de valor/plano ANTES de qualquer efeito.
  const atribuicao = await resolverAtribuicao(body, db, { orderId, kind });
  const validacao = kind === 'ativacao' ? validarAtivacao(body) : null;
  const tenantId = atribuicao.autorizado ? atribuicao.tenantId : null;

  const eventKey = chaveSegura(eventType);
  const eventRef = db.ref(`billing_events/${chaveSegura(orderId)}/${eventKey}`);
  const agora = Date.now();
  const payloadHash = calcularPayloadHash(body);

  const reserva = await reservarEvento(eventRef, {
    agora, payloadHash, tenantId, orderId, eventType, orderStatus
  });

  if (reserva.jaProcessado) {
    if (reserva.pendenteSemMudanca) {
      return res.status(202).json({ warning: 'Tenant not found', orderId, idempotente: true });
    }
    if (reserva.manualSemMudanca) {
      return res.status(200).json({
        status: 'manual_review', orderId, eventKey,
        motivo: (reserva.existente && reserva.existente.motivo) || null, idempotente: true
      });
    }
    const anterior = reserva.existente || {};
    const divergente = anterior.status === 'success' && (
      (!!anterior.payloadHash && anterior.payloadHash !== payloadHash) ||
      (!!anterior.tenantId && !!tenantId && anterior.tenantId !== tenantId)
    );
    if (divergente) {
      console.warn(`[Kiwify] Conflito em orderId=${orderId}, event=${eventKey}: tenant/payload divergentes`);
      await recordWebhookDebug(db, {
        payload: body,
        result: 'Ignorado: conflito de tenant/payload na reentrega',
        signatureValid: true,
        orderId, eventType, orderStatus,
        incluirPayload: false
      });
      return res.status(409).json({ status: 'conflict_ignored', orderId, eventKey });
    }
    console.log(`[Kiwify] Evento duplicado ignorado: orderId=${orderId}, event=${eventKey}`);
    await recordWebhookDebug(db, {
      payload: body,
      result: `Ignorado: Evento já processado anteriormente (${eventKey})`,
      signatureValid: true,
      orderId, eventType, orderStatus,
      incluirPayload: false
    });
    return res.status(200).json({ status: 'already_processed', orderId, eventKey });
  }

  const finalizarManualReview = async (motivo) => {
    const registro = registroManualReview({
      orderId, eventType, orderStatus, payloadHash, agora, motivo, kind, atribuicao, validacao
    });
    await db.ref().update({ [`billing_events/${chaveSegura(orderId)}/${eventKey}`]: registro });
    console.warn(`[Kiwify] Evento retido para revisão manual: orderId=${orderId}, motivo=${motivo}`);
    await recordWebhookDebug(db, {
      payload: body,
      result: `Manual review: ${motivo}`,
      signatureValid: true,
      orderId, eventType, orderStatus,
      incluirPayload: false
    });
    return res.status(200).json({ status: 'manual_review', orderId, eventKey, motivo });
  };

  // Ativar/bloquear só com valor conferido e atribuição vinculada.
  if (kind === 'conflito') return finalizarManualReview('evento_conflitante');
  if (kind === 'ativacao' && !validacao.ok) return finalizarManualReview(validacao.motivo);
  if (!atribuicao.autorizado && atribuicao.motivo !== 'tenant_nao_identificado') {
    return finalizarManualReview(atribuicao.motivo);
  }

  // Sem tenant: pendente por e-mail (ativa ao criar a conta com o mesmo
  // e-mail). Evento negativo só fica pendente se houver compra pendente
  // do mesmo pedido — reembolso órfão não bloqueia conta futura.
  if (!tenantId) {
    const customerEmail = atribuicao.email;
    const emailKey = sanitizarEmail(customerEmail);
    if (!emailKey) return finalizarManualReview('sem_email_comprador');

    if (kind !== 'ativacao' && kind !== 'outro') {
      const pendentes = await lerNo(db, `pending_billing_by_email/${emailKey}`);
      const temCompraPendente = pendentes && typeof pendentes === 'object' &&
        Object.values(pendentes).some((item) => item && texto(item.orderId) === orderId &&
          classificarEvento(item.eventType, item.orderStatus) === 'ativacao');
      if (!temCompraPendente) return finalizarManualReview('sem_assinatura_registrada');
    }

    const safeOrderKey = chaveSegura(orderId);
    console.warn(`[Kiwify] Tenant não identificado para orderId: ${orderId}, email: ${customerEmail || 'N/A'}`);
    await eventRef.update({
      status: 'pending_tenant',
      tenantId: null,
      customerEmail: customerEmail || null,
      eventType,
      orderStatus,
      claimedAt: agora,
      pendingBody: body,
      updatedAt: Date.now()
    });
    const pendingKey = `${safeOrderKey}_${eventKey}`;
    await db.ref(`pending_billing_by_email/${emailKey}/${pendingKey}`).set({
      orderId,
      eventKey,
      eventType,
      orderStatus,
      customerEmail,
      claimedAt: agora,
      body
    });
    await recordWebhookDebug(db, {
      payload: body,
      result: 'Aviso: Tenant não encontrado (Aguardando criação de conta para ativação automática)',
      signatureValid: true,
      orderId, eventType, orderStatus,
      incluirPayload: false
    });
    return res.status(202).json({ warning: 'Tenant not found', orderId });
  }

  // Efeitos no tenant + marca final na MESMA escrita multi-path.
  const {
    updates,
    resultadoLog,
    chargeAmount,
    paymentMethod
  } = await construirUpdatesEventoTenant({
    body, orderId, eventType, orderStatus, tenantId, agora, db,
    validacao, assinaturaId: atribuicao.assinaturaId
  });

  updates[`billing_events/${chaveSegura(orderId)}/${eventKey}`] = {
    orderId,
    eventType,
    orderStatus,
    tenantId,
    payloadHash,
    claimedAt: agora,
    processedAt: agora,
    status: 'success',
    chargeAmount,
    paymentMethod,
    customerEmail: atribuicao.email || null,
    atribuicaoFonte: atribuicao.fonte || null,
    planoIdentificado: validacao ? validacao.plano : null,
    valorCentavos: validacao ? validacao.valorCentavos : null,
    esperadoCentavos: validacao ? validacao.esperadoCentavos : null,
    fonteIdentificacao: validacao ? validacao.fonteIdentificacao : null,
    validacaoMotivo: validacao ? validacao.motivo : null
  };
  try {
    await db.ref().update(updates);
  } catch (err) {
    console.error('[Kiwify] Falha ao gravar efeitos; liberando reserva:', err && err.message);
    // Captura de erro (inerte sem SENTRY_DSN; sem e-mail/payload no evento).
    await require('./error-capture').captureException(err, {
      origem: 'kiwify-webhook',
      tenantId
    });
    try {
      if (typeof eventRef.remove === 'function') await eventRef.remove();
      else await eventRef.set(null);
    } catch (_) {
      // Se nem a liberação der certo, o lease expira em 2 minutos.
    }
    throw err;
  }

  await recordWebhookDebug(db, {
    payload: body,
    result: resultadoLog,
    signatureValid: true,
    orderId, eventType, orderStatus
  });

  return res.status(200).json({
    status: 'processed',
    orderId,
    eventType,
    tenantId
  });
}

/**
 * Reconcilia compras pendentes quando a conta é criada, com a mesma
 * validação do webhook: valor/plano conferidos, e-mail do comprador igual
 * ao da conta, e evento negativo só sobre compra ativada.
 */
async function reconciliarPagamentosPendentes(db, { tenantId, email, agora = Date.now() }) {
  const emailNorm = String(email || '').toLowerCase().trim();
  const emailKey = sanitizarEmail(emailNorm);
  if (!db || !tenantId || tenantId === 'MASTER_SYSTEM' || !emailKey) {
    return { replayed: 0, manualReview: 0, tenantId: tenantId || null };
  }

  const pendingSnap = await db.ref(`pending_billing_by_email/${emailKey}`).once('value');
  const pendingMap = pendingSnap.val();
  if (!pendingMap || typeof pendingMap !== 'object') {
    return { replayed: 0, manualReview: 0, tenantId };
  }

  const entradas = Object.entries(pendingMap)
    .filter(([, item]) => item && typeof item === 'object')
    .sort((a, b) => (Number(a[1].claimedAt) || 0) - (Number(b[1].claimedAt) || 0));

  let replayed = 0;
  let manualReview = 0;
  const pedidosAtivados = new Set();
  const assinaturasAtivadas = new Set();

  for (const [pendingKey, item] of entradas) {
    const orderId = String(item.orderId || 'SEM_ORDER_ID').trim();
    const eventType = String(item.eventType || 'unknown').trim();
    const eventKey = String(item.eventKey || chaveSegura(eventType));
    const orderStatus = String(item.orderStatus || '').toLowerCase().trim();
    const kind = classificarEvento(eventType, orderStatus);
    const eventTs = Number(item.claimedAt) || agora;
    const body = item.body && typeof item.body === 'object' ? item.body : {};
    const payloadHash = calcularPayloadHash(body);
    const assinaturaId = extrairAssinaturaId(body);
    const emailComprador = extrairEmailComprador(body) || emailNorm(item.customerEmail);
    const validacao = kind === 'ativacao' ? validarAtivacao(body) : null;

    let motivoManual = null;
    if (kind === 'conflito') motivoManual = 'evento_conflitante';
    else if (emailComprador && emailComprador !== emailNorm) motivoManual = 'email_divergente';
    else if (kind === 'ativacao' && !validacao.ok) motivoManual = validacao.motivo;
    else if (kind !== 'ativacao' && kind !== 'outro') {
      const registro = await buscarRegistro(db, { assinaturaId, orderId, tenants: null });
      const daqui = pedidosAtivados.has(orderId) ||
        (assinaturaId && assinaturasAtivadas.has(assinaturaId));
      if (!daqui && registro.tenantId !== tenantId) motivoManual = 'sem_assinatura_registrada';
    }

    if (motivoManual) {
      const registro = registroManualReview({
        orderId, eventType, orderStatus, payloadHash, agora: eventTs,
        motivo: motivoManual, kind,
        atribuicao: { tenantCandidato: tenantId, email: emailComprador || emailNorm },
        validacao
      });
      registro.processedAt = agora;
      registro.reconciledAt = agora;
      await db.ref().update({
        [`billing_events/${chaveSegura(orderId)}/${eventKey}`]: registro,
        [`pending_billing_by_email/${emailKey}/${pendingKey}`]: null
      });
      await recordWebhookDebug(db, {
        payload: body,
        result: `[Reconciliação] Manual review: ${motivoManual}`,
        signatureValid: true,
        orderId, eventType, orderStatus,
        incluirPayload: false
      });
      manualReview++;
      continue;
    }

    const {
      updates,
      resultadoLog,
      chargeAmount,
      paymentMethod
    } = await construirUpdatesEventoTenant({
      body,
      orderId,
      eventType,
      orderStatus,
      tenantId,
      agora: eventTs,
      db,
      validacao,
      assinaturaId
    });

    updates[`billing_events/${chaveSegura(orderId)}/${eventKey}`] = {
      orderId,
      eventType,
      orderStatus,
      tenantId,
      payloadHash,
      claimedAt: eventTs,
      processedAt: agora,
      reconciledAt: agora,
      status: 'success',
      chargeAmount,
      paymentMethod,
      customerEmail: emailNorm,
      atribuicaoFonte: 'reconciliacao_email',
      planoIdentificado: validacao ? validacao.plano : null,
      valorCentavos: validacao ? validacao.valorCentavos : null,
      esperadoCentavos: validacao ? validacao.esperadoCentavos : null,
      fonteIdentificacao: validacao ? validacao.fonteIdentificacao : null,
      validacaoMotivo: validacao ? validacao.motivo : null
    };
    updates[`pending_billing_by_email/${emailKey}/${pendingKey}`] = null;

    await db.ref().update(updates);
    if (kind === 'ativacao') {
      pedidosAtivados.add(orderId);
      if (assinaturaId) assinaturasAtivadas.add(assinaturaId);
    }
    await recordWebhookDebug(db, {
      payload: body,
      result: `[Reconciliação] ${resultadoLog}`,
      signatureValid: true,
      orderId, eventType, orderStatus
    });
    replayed++;
  }

  return { replayed, manualReview, tenantId };
}

module.exports = {
  validateKiwifySignature,
  identifyTenant,
  mapProductToPlan,
  validarAtivacao,
  classificarEvento,
  resolverAtribuicao,
  handleKiwifyWebhook,
  reconciliarPagamentosPendentes,
  sanitizarEmail
};
