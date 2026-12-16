/*!
 * ObraReal — captura de erros das Cloud Functions (Sentry, sem SDK).
 *
 * Cliente mínimo próprio: POST para o endpoint "store" do Sentry usando
 * apenas o https nativo do Node — nenhuma dependência nova nas functions.
 *
 * ATIVA com o DSN padrão do projeto Sentry do Tony (organização tony-fhb,
 * projeto gestaodeobras, o mesmo do frontend; a tag origem separa site de
 * webhook). A variável de ambiente SENTRY_DSN, quando definida, sobrescreve
 * o padrão — definida vazia, desliga a captura. Em ambiente de teste
 * (NODE_ENV=test ou VITEST definido, como a suíte roda) a captura fica
 * inerte mesmo com DSN: erro simulado de teste não vira alerta real.
 * Detalhes em docs/captura-erros-sentry.md.
 *
 * Sem PII: o evento leva só a origem (kiwify-webhook, whatsapp-webhook),
 * tenant anonimizado (hash) e a stack com e-mails/telefones/números longos
 * removidos. Nada de e-mail de comprador, telefone, nome ou payload.
 */
'use strict';

const https = require('node:https');

// DSN público do projeto Sentry (tony-fhb/gestaodeobras). Não é senha.
const DSN_PADRAO = 'https://339384f1ea16c263a2457de8397635ad@o4512608798507008.ingest.us.sentry.io/4512608810172416';

/** Ambiente de teste: a suíte (Vitest) define NODE_ENV=test e VITEST. */
function emAmbienteDeTeste() {
  return process.env.NODE_ENV === 'test' || process.env.VITEST != null;
}

/** DSN vigente: SENTRY_DSN do ambiente (mesmo vazia) vence o padrão. */
function dsnVigente(dsn) {
  if (dsn != null) return dsn;
  return process.env.SENTRY_DSN != null ? process.env.SENTRY_DSN : DSN_PADRAO;
}

/** Remove o que pode ser dado pessoal de um texto livre (mensagem/stack). */
function limparTexto(texto) {
  if (texto == null) return '';
  return String(texto)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/(\?[^\s'")\]]*)/g, '')
    .replace(/\d[\d\s().-]{7,}\d/g, '[numero]')
    .slice(0, 4000);
}

/** Hash FNV-1a curto — anonimiza o tenant sem expor o id no evento. */
function hashAnonimo(valor) {
  const texto = String(valor || '');
  if (!texto) return null;
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return 't_' + h.toString(16);
}

/**
 * Converte o DSN no endpoint "store" do Sentry.
 * Retorna null para DSN vazio/malformado (captura desligada).
 */
function endpointDoDsn(dsn) {
  if (!dsn || typeof dsn !== 'string') return null;
  const m = dsn.trim().match(/^https:\/\/([^@]+)@([^/]+)\/(\d+)$/);
  if (!m) return null;
  return 'https://' + m[2] + '/api/' + m[3] + '/store/?sentry_key=' +
    encodeURIComponent(m[1]) + '&sentry_version=7';
}

/** Frames mínimos da stack: só caminho do arquivo e linha, sem query. */
function framesDaStack(stack) {
  if (!stack) return [];
  const frames = [];
  String(stack).split('\n').slice(0, 30).forEach((linha) => {
    const m = linha.match(/(\/[^\s'")]+):(\d+):(\d+)/);
    if (!m) return;
    frames.push({
      filename: m[1].split('?')[0],
      lineno: Number(m[2]),
      colno: Number(m[3])
    });
  });
  return frames.reverse(); // Sentry espera do mais antigo ao mais recente
}

/** Monta o payload do evento já limpo de PII. */
function montarEvento(erro, contexto = {}) {
  const tags = { origem: contexto.origem || 'functions' };
  const tenant = hashAnonimo(contexto.tenantId);
  if (tenant) tags.tenant = tenant;

  const evento = {
    level: 'error',
    platform: 'node',
    logger: 'obrareal-functions',
    exception: {
      values: [{
        type: (erro && erro.name) || 'Error',
        value: limparTexto((erro && erro.message) || String(erro || 'Erro desconhecido')),
        stacktrace: { frames: framesDaStack(erro && erro.stack) }
      }]
    },
    tags,
    environment: process.env.SENTRY_ENVIRONMENT || 'production'
  };
  if (process.env.SENTRY_RELEASE) evento.release = process.env.SENTRY_RELEASE;
  return evento;
}

/** Transporte padrão: POST https com timeout curto, sem travar o webhook. */
function transportePadrao(url, corpo) {
  return new Promise((resolve) => {
    try {
      const req = https.request(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(corpo)
        },
        timeout: 3000
      }, (res) => {
        res.resume();
        res.on('end', () => resolve(true));
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => { req.destroy(); resolve(false); });
      req.end(corpo);
    } catch (_) {
      resolve(false);
    }
  });
}

/**
 * Captura um erro. Com DSN vazio (ambiente ou contexto) é no-op (false),
 * assim como em ambiente de teste. Nunca lança nem rejeita: captura de
 * erro não pode derrubar o webhook. `contexto.transporte` é injetável
 * para teste (fora do ambiente de teste, ou limpando NODE_ENV/VITEST).
 */
async function captureException(erro, contexto = {}) {
  try {
    if (emAmbienteDeTeste()) return false;
    const endpoint = endpointDoDsn(dsnVigente(contexto.dsn));
    if (!endpoint) return false;
    const evento = montarEvento(erro, contexto);
    const transporte = contexto.transporte || transportePadrao;
    await transporte(endpoint, JSON.stringify(evento));
    return true;
  } catch (_) {
    return false;
  }
}

function isEnabled(dsn) {
  if (emAmbienteDeTeste()) return false;
  return Boolean(endpointDoDsn(dsnVigente(dsn)));
}

module.exports = {
  captureException,
  isEnabled,
  // Exportados para teste:
  _limparTexto: limparTexto,
  _hashAnonimo: hashAnonimo,
  _endpointDoDsn: endpointDoDsn,
  _montarEvento: montarEvento,
  _framesDaStack: framesDaStack,
  _emAmbienteDeTeste: emAmbienteDeTeste,
  _DSN_PADRAO: DSN_PADRAO
};
