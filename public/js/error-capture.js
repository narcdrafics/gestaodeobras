/*!
 * ObraReal — captura de erros do frontend (Sentry, sem SDK).
 *
 * Cliente mínimo próprio: envia o evento para o endpoint "store" do Sentry
 * via fetch, sem dependência externa e sem carregar script de terceiro
 * (a CSP continua fechada; só o connect-src libera *.ingest.sentry.io).
 *
 * ATIVA com o DSN do projeto Sentry do Tony (organização tony-fhb,
 * projeto gestaodeobras) em DSN_PADRAO abaixo. window.OBRA_SENTRY_DSN
 * definido antes deste script sobrescreve; DSN vazio desliga. Em ambiente
 * de teste (NODE_ENV=test ou VITEST definido, como a suíte roda em jsdom)
 * a captura fica inerte mesmo com DSN. Detalhes em
 * docs/captura-erros-sentry.md.
 *
 * Sem PII: o evento leva só rota (pathname, sem query), tenant anonimizado
 * (hash do subdomínio), release (hash do cache-buster deste arquivo) e a
 * stack com e-mails/telefones/números longos removidos. Nada de nome,
 * e-mail, telefone ou payload financeiro.
 *
 * UMD simples, no mesmo padrão do cookie-consent.js: no navegador expõe
 * window.ObraErrorCapture e inicializa; em testes/CommonJS exporta a API
 * sem tocar no DOM automaticamente.
 */
(function (root, factory) {
  var api = factory(root);

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
    return;
  }

  root.ObraErrorCapture = api;
  if (root.document && root.addEventListener) {
    api.init();
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  // DSN público do projeto Sentry (tony-fhb/gestaodeobras). Não é senha:
  // vai no código do site de qualquer forma. Vazio = captura desligada.
  var DSN_PADRAO = 'https://339384f1ea16c263a2457de8397635ad@o4512608798507008.ingest.us.sentry.io/4512608810172416';

  /** Ambiente de teste: no navegador não há process; a suíte define os dois. */
  function emAmbienteDeTeste() {
    return typeof process !== 'undefined' && !!process.env &&
      (process.env.NODE_ENV === 'test' || process.env.VITEST != null);
  }

  var MAX_EVENTOS_POR_MINUTO = 10;
  var JANELA_DEDUP_MS = 60000;

  var estado = {
    dsn: null,
    endpoint: null,
    release: null,
    fetchImpl: null,
    agora: function () { return Date.now(); },
    enviadosNaJanela: [],
    ultimasAssinaturas: {}
  };

  /** Remove o que pode ser dado pessoal de um texto livre (mensagem/stack). */
  function limparTexto(texto) {
    if (texto == null) return '';
    return String(texto)
      // e-mails
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
      // query strings em URLs (podem carregar token/e-mail)
      .replace(/(\?[^\s'")\]]*)/g, '')
      // sequências longas de dígitos (telefone, CPF, cartão, ids)
      .replace(/\d[\d\s().-]{7,}\d/g, '[numero]')
      .slice(0, 4000);
  }

  /** Hash FNV-1a curto — anonimiza o tenant sem expor o slug no evento. */
  function hashAnonimo(valor) {
    var texto = String(valor || '');
    if (!texto) return null;
    var h = 0x811c9dc5;
    for (var i = 0; i < texto.length; i++) {
      h ^= texto.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return 't_' + h.toString(16);
  }

  /** Tenant anonimizado a partir do subdomínio (slug.obrareal.com). */
  function tenantAnonimizado(hostname) {
    var host = String(hostname || '').toLowerCase();
    var partes = host.split('.');
    // obrareal.com / www.obrareal.com não têm tenant; slug.obrareal.com tem.
    if (partes.length < 3 || partes[0] === 'www') return null;
    return hashAnonimo(partes[0]);
  }

  /**
   * Converte o DSN no endpoint "store" do Sentry.
   * Retorna null para DSN vazio/malformado (captura desligada).
   */
  function endpointDoDsn(dsn) {
    if (!dsn || typeof dsn !== 'string') return null;
    var m = dsn.trim().match(/^https:\/\/([^@]+)@([^/]+)\/(\d+)$/);
    if (!m) return null;
    return 'https://' + m[2] + '/api/' + m[3] + '/store/?sentry_key=' +
      encodeURIComponent(m[1]) + '&sentry_version=7';
  }

  /** Release = hash do cache-buster (?v=) do próprio script, se houver. */
  function releaseDoScript(doc) {
    try {
      var script = doc && doc.currentScript;
      var src = script && script.src;
      var m = src && src.match(/[?&]v=([^&#]+)/);
      return m ? 'obrareal-web@' + m[1] : null;
    } catch (_) {
      return null;
    }
  }

  /** Frames mínimos da stack: só caminho do arquivo e linha, sem query. */
  function framesDaStack(stack) {
    if (!stack) return [];
    var frames = [];
    String(stack).split('\n').slice(0, 30).forEach(function (linha) {
      var m = linha.match(/(https?:\/\/[^\s'")]+|\/[^\s'")]+):(\d+):(\d+)/);
      if (!m) return;
      var caminho = m[1].replace(/^https?:\/\/[^/]+/, '').split('?')[0];
      frames.push({
        filename: caminho,
        lineno: Number(m[2]),
        colno: Number(m[3])
      });
    });
    return frames.reverse(); // Sentry espera do mais antigo ao mais recente
  }

  /** Monta o payload do evento já limpo de PII. */
  function montarEvento(erro, contexto) {
    contexto = contexto || {};
    var tipo = (erro && erro.name) || 'Error';
    var mensagem = limparTexto((erro && erro.message) || String(erro || 'Erro desconhecido'));
    var loc = contexto.location || (root && root.location) || {};
    var tags = {
      rota: String(loc.pathname || '/').split('?')[0],
      origem: contexto.origem || 'frontend'
    };
    var tenant = tenantAnonimizado(loc.hostname);
    if (tenant) tags.tenant = tenant;

    var evento = {
      level: 'error',
      platform: 'javascript',
      logger: 'obrareal-web',
      exception: {
        values: [{
          type: tipo,
          value: mensagem,
          stacktrace: { frames: framesDaStack(erro && erro.stack) }
        }]
      },
      tags: tags
    };
    if (estado.release) evento.release = estado.release;
    evento.environment = /obrareal\.com$/.test(String(loc.hostname || '')) ? 'production' : (String(loc.hostname || '') || 'production');
    return evento;
  }

  function podeEnviar(assinatura) {
    var agora = estado.agora();
    estado.enviadosNaJanela = estado.enviadosNaJanela.filter(function (t) {
      return agora - t < JANELA_DEDUP_MS;
    });
    if (estado.enviadosNaJanela.length >= MAX_EVENTOS_POR_MINUTO) return false;
    var ultima = estado.ultimasAssinaturas[assinatura];
    if (ultima && agora - ultima < JANELA_DEDUP_MS) return false;
    estado.ultimasAssinaturas[assinatura] = agora;
    estado.enviadosNaJanela.push(agora);
    return true;
  }

  /**
   * Captura um erro. Sem DSN configurado é no-op (retorna false).
   * Nunca lança: captura de erro não pode virar um novo erro.
   */
  function captureException(erro, contexto) {
    try {
      if (!estado.endpoint) return false;
      var evento = montarEvento(erro, contexto);
      var assinatura = evento.exception.values[0].type + ':' +
        evento.exception.values[0].value;
      if (!podeEnviar(assinatura)) return false;
      var fetchImpl = estado.fetchImpl ||
        (typeof fetch === 'function' ? fetch : null);
      if (!fetchImpl) return false;
      var resultado = fetchImpl(estado.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(evento),
        keepalive: true
      });
      if (resultado && typeof resultado.catch === 'function') {
        resultado.catch(function () { /* silêncio: já é o caminho de erro */ });
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function isEnabled() {
    return Boolean(estado.endpoint);
  }

  /**
   * Inicializa: resolve DSN/release e registra os listeners globais.
   * Opções (testes): { dsn, release, fetchImpl, agora, alvo }.
   */
  function init(opcoes) {
    opcoes = opcoes || {};
    estado.dsn = opcoes.dsn != null ? opcoes.dsn
      : (root && root.OBRA_SENTRY_DSN) || DSN_PADRAO;
    estado.endpoint = emAmbienteDeTeste() ? null : endpointDoDsn(estado.dsn);
    estado.release = opcoes.release != null ? opcoes.release
      : releaseDoScript(root && root.document);
    estado.fetchImpl = opcoes.fetchImpl || null;
    if (opcoes.agora) estado.agora = opcoes.agora;

    var alvo = opcoes.alvo || root;
    if (alvo && typeof alvo.addEventListener === 'function' && !alvo.__obraErrorCapture) {
      alvo.__obraErrorCapture = true;
      alvo.addEventListener('error', function (evento) {
        captureException(evento && (evento.error || new Error(evento.message || 'Erro de script')), {
          origem: 'window.onerror'
        });
      });
      alvo.addEventListener('unhandledrejection', function (evento) {
        var razao = evento && evento.reason;
        captureException(
          razao instanceof Error ? razao : new Error(limparTexto(razao) || 'Promise rejeitada sem tratamento'),
          { origem: 'unhandledrejection' }
        );
      });
    }
    return isEnabled();
  }

  return {
    init: init,
    captureException: captureException,
    isEnabled: isEnabled,
    // Exportados para teste:
    _limparTexto: limparTexto,
    _hashAnonimo: hashAnonimo,
    _tenantAnonimizado: tenantAnonimizado,
    _endpointDoDsn: endpointDoDsn,
    _montarEvento: montarEvento,
    _framesDaStack: framesDaStack,
    _emAmbienteDeTeste: emAmbienteDeTeste,
    _DSN_PADRAO: DSN_PADRAO
  };
});
