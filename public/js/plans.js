/**
 * public/js/plans.js
 * Catálogo único de planos e ponto de checkout (landing + app + painel master).
 *
 * Usado por index.html (landing), app.html e páginas internas. Manter aqui os
 * preços, limites e links evita que a landing anuncie um plano que o checkout
 * não sabe vender. O espelho server-side é functions/plan_catalog.js
 * (tests/super-admin.test.js valida os limites e links).
 */
(function () {
  'use strict';

  // Planos legados usam o mesmo checkout da família mensal.
  // O painel master trabalha com os IDs canônicos do catálogo do servidor;
  // o checkout, porém, só conhece estes três links.
  var ALIASES = {
    start_anual: 'start',
    pro_anual: 'pro',
    premium: 'pro',
    ilimitado_anual: 'ilimitado',
    full_anual: 'ilimitado',
    full: 'ilimitado',
    master: 'ilimitado',
    MASTER_SYSTEM: 'ilimitado'
  };

  var PLANOS = {
    start: {
      nome: 'Start',
      preco: 'R$ 69,90',
      periodo: '/mês',
      obras: '2 obras',
      usuarios: '2 usuários',
      limites: { obras: 2, usuarios: 2, trabalhadores: 9999 },
      dias: 31,
      link: 'https://pay.kiwify.com.br/hHQz2Zu'
    },
    pro: {
      nome: 'Pro',
      preco: 'R$ 105,90',
      periodo: '/mês',
      obras: '5 obras',
      usuarios: '5 usuários',
      limites: { obras: 5, usuarios: 5, trabalhadores: 9999 },
      dias: 31,
      link: 'https://pay.kiwify.com.br/d0Gfv34'
    },
    ilimitado: {
      nome: 'Ilimitado',
      preco: 'R$ 299,90',
      periodo: '/mês',
      obras: 'obras ilimitadas',
      usuarios: 'usuários ilimitados',
      limites: { obras: 9999, usuarios: 9999, trabalhadores: 9999 },
      dias: 31,
      link: 'https://pay.kiwify.com.br/Aj3iJj9'
    }
  };

  window.OBRA_PLANOS = PLANOS;

  function tenantIdAtual() {
    var id = '';
    try {
      var user = JSON.parse(sessionStorage.getItem('gestaoUser') || '{}');
      id = user && user.tenantId ? user.tenantId : '';
    } catch (e) { /* sessão corrompida não deve travar o checkout */ }
    return id || window.OBRA_CHECKOUT_TENANT_ID || '';
  }

  // Sem checkout disponível, o contato é por e-mail (suporte somente por
  // e-mail desde 12/12/2026 — nada de WhatsApp como canal de contato).
  function abrirEmailSuporte(assunto, mensagem) {
    if (typeof window.openEmailSuporte === 'function') {
      window.openEmailSuporte(assunto, mensagem);
      return;
    }
    var email = window.APP_EMAIL_SUPORTE || 'contato@obrareal.com';
    window.location.href = 'mailto:' + email +
      '?subject=' + encodeURIComponent(assunto) +
      '&body=' + encodeURIComponent(mensagem);
  }

  function resolveCheckoutPlan(plano) {
    var planoOriginal = String(plano || '').trim();
    var planoBase = ALIASES[planoOriginal] || planoOriginal;
    var dados = PLANOS[planoBase];
    if (!dados) return null;
    return {
      planoOriginal: planoOriginal,
      planoBase: planoBase,
      dados: dados,
      nome: planoBase === planoOriginal ? dados.nome : planoOriginal
    };
  }
  window.resolveCheckoutPlan = resolveCheckoutPlan;

  function buildKiwifyCheckoutUrl(plano, tenantId, linkKiwify) {
    var info = resolveCheckoutPlan(plano);
    if (!info) return null;

    var link = String(linkKiwify || info.dados.link || '').trim();
    var destino = tenantId || tenantIdAtual();
    if (!link || link.indexOf('SEU_LINK') !== -1) {
      return {
        url: '',
        fallbackEmail: true,
        planoBase: info.planoBase,
        dados: info.dados,
        destino: destino,
        nome: info.nome
      };
    }

    var separador = link.indexOf('?') >= 0 ? '&' : '?';
    // s1 leva o plano base junto ao pedido da Kiwify (parâmetro de
    // rastreamento aceito pela plataforma), para a página de obrigado
    // recuperar o plano mesmo sem o localStorage obra_last_checkout.
    var url = link + separador + 's1=' + encodeURIComponent(info.planoBase);
    if (destino) url += '&external_reference=' + encodeURIComponent(destino);
    return {
      url: url,
      fallbackEmail: false,
      planoBase: info.planoBase,
      dados: info.dados,
      destino: destino,
      nome: info.nome
    };
  }
  window.buildKiwifyCheckoutUrl = buildKiwifyCheckoutUrl;

  // Registra o checkout aberto para a página de obrigado identificar a
  // compra e deduplicar purchase_confirmed em reload. O app mora no
  // subdomínio do tenant e o retorno cai em obrareal.com (outra origem),
  // então além do localStorage grava cookie em .obrareal.com.
  function registrarUltimoCheckout(info, destino) {
    if (!info || !destino) return null;
    var hostname = '';
    var protocol = '';
    try {
      hostname = String(window.location && window.location.hostname || '').toLowerCase();
      protocol = String(window.location && window.location.protocol || '');
    } catch (e) { /* ambiente sem location */ }
    var noDominioObraReal = hostname === 'obrareal.com' || hostname.slice(-13) === '.obrareal.com';
    var record = {
      plano: info.planoBase,
      nomePlano: info.nome,
      preco: info.dados.preco + info.dados.periodo,
      tenantId: destino,
      ts: Date.now(),
      loginUrl: (/^[a-z0-9-]+$/i.test(destino) && noDominioObraReal)
        ? 'https://' + destino + '.obrareal.com/login'
        : 'login'
    };
    try {
      if (window.localStorage) {
        window.localStorage.setItem('obra_last_checkout', JSON.stringify(record));
      }
    } catch (e) { /* storage opcional */ }
    try {
      if (typeof document !== 'undefined' && document && noDominioObraReal) {
        var partes = [
          'obra_last_checkout=' + encodeURIComponent(JSON.stringify(record)),
          'Domain=.obrareal.com',
          'Path=/',
          'Max-Age=' + (6 * 60 * 60),
          'SameSite=Lax'
        ];
        if (protocol === 'https:') partes.push('Secure');
        document.cookie = partes.join('; ');
      }
    } catch (e) { /* cookie opcional */ }
    return record;
  }
  window.registrarUltimoCheckout = registrarUltimoCheckout;

  /**
   * Abre o checkout do plano escolhido, passando o tenantId como
   * external_reference para o webhook identificar a conta.
   * Quando não há conta/tenant autenticado (ex.: clique na landing), direciona
   * para o cadastro preservando o plano escolhido como intenção
   * (planoPretendido): a conta nasce em trial de 30 dias, sem cobrança.
   * Com tenant autenticado (dentro do app), abre o checkout da Kiwify.
   *
   * @param {string} plano - start | pro | ilimitado (aceita aliases anuais/legados)
   * @param {string} [tenantId] - conta de destino (o painel master informa explicitamente)
   * @param {string} [linkKiwify] - URL de checkout vinda da API da Kiwify (opcional)
   * @param {Object} [opcoes] - { sameTab?: boolean }
   */
  window.startKiwifyCheckoutFor = function startKiwifyCheckoutFor(plano, tenantId, linkKiwify, opcoes) {
    var info = resolveCheckoutPlan(plano);
    if (!info) {
      console.warn('[Checkout] Plano desconhecido:', plano);
      return;
    }

    var destino = tenantId || tenantIdAtual();
    if (!destino) {
      var loginUrl = 'login?mode=signup&plano=' + encodeURIComponent(info.planoBase);
      try {
        var slugInput = typeof document !== 'undefined' ? document.getElementById('slug') : null;
        var slugVal = slugInput && slugInput.value ? String(slugInput.value).trim().toLowerCase().replace(/[^a-z0-9]/g, '') : '';
        if (slugVal.length >= 3) {
          loginUrl += '&slug=' + encodeURIComponent(slugVal);
        }
      } catch (e) { /* ambiente sem DOM */ }
      window.location.href = loginUrl;
      return;
    }

    var checkout = buildKiwifyCheckoutUrl(plano, destino, linkKiwify);
    if (!checkout || checkout.fallbackEmail || !checkout.url) {
      abrirEmailSuporte('Assinar plano ' + info.nome,
        'Olá, quero assinar o plano ' + info.nome + ' do ObraReal' +
        (destino ? ' (conta ' + destino + ')' : '') + '. Pode me ajudar?');
      return;
    }

    registrarUltimoCheckout(info, destino);
    if (opcoes && opcoes.sameTab) {
      window.location.href = checkout.url;
      return;
    }
    window.open(checkout.url, '_blank');
  };

  window.startKiwifyCheckout = function startKiwifyCheckout(plano) {
    window.startKiwifyCheckoutFor(plano);
  };
})();
