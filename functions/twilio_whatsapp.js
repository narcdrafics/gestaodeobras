/**
 * functions/twilio_whatsapp.js
 *
 * Adaptador do WhatsApp via Twilio para o bot existente.
 *
 * O webhook da Twilio é diferente do webhook da Meta:
 *   - corpo `application/x-www-form-urlencoded` (e não JSON);
 *   - assinatura `X-Twilio-Signature` = HMAC-SHA1(URL + params ordenados);
 *   - áudio chega como `MediaUrl0` e exige Basic Auth da conta Twilio.
 *
 * A autorização, a deduplicação e o estado do tenant são reaproveitados de
 * `whatsapp_auth.js`; a lógica de negócio continua em `index.js`.
 */
'use strict';

const crypto = require('crypto');
const {
  seguroEqual,
  normalizarTelefone,
  autorizarRemetente,
  verificarEstado,
  reservarMensagem,
  concluirMensagem,
  urlAudioPermitida
} = require('./whatsapp_auth');

// Hosts que a Twilio usa para mídia. O redirect final vai para *.twiliocdn.com.
const TWILIO_MEDIA_HOSTS = ['api.twilio.com', 'media.twilio.com', 'twiliocdn.com'];

/**
 * Assinatura oficial da Twilio: HMAC-SHA1 sobre a URL pública seguida dos
 * parâmetros POST ordenados por nome (chave + valor), em base64.
 */
function validarAssinaturaTwilio({ url, params, assinatura, authToken } = {}) {
  if (!url || !params || !assinatura || !authToken) return false;
  const data = Object.keys(params).sort().reduce((acc, chave) => {
    const valor = params[chave];
    const texto = Array.isArray(valor) ? valor.join('') : String(valor == null ? '' : valor);
    return acc + chave + texto;
  }, String(url));
  const esperado = crypto
    .createHmac('sha1', String(authToken))
    .update(Buffer.from(data, 'utf8'))
    .digest('base64');
  return seguroEqual(esperado, assinatura);
}

/** Converte "11999999999", "+55..." ou "whatsapp:+..." para o formato da Twilio. */
function enderecoWhatsapp(valor) {
  const bruto = String(valor == null ? '' : valor).trim();
  if (!bruto) return '';
  if (/^whatsapp:/i.test(bruto)) return bruto;
  let digitos = bruto.replace(/\D/g, '');
  if (!digitos) return bruto;
  if (digitos.length === 10 || digitos.length === 11) digitos = '55' + digitos;
  return `whatsapp:+${digitos}`;
}

/** Extrai o que o bot precisa do payload da Twilio; ignora mídia que não é áudio. */
function extrairMensagemTwilio(body) {
  if (!body || typeof body !== 'object') return null;
  const from = String(body.From || '').trim();
  if (!from) return null;

  const numMedia = parseInt(body.NumMedia || '0', 10) || 0;
  const contentType = String(body.MediaContentType0 || '').toLowerCase();
  const mediaUrl = numMedia > 0 ? String(body.MediaUrl0 || '').trim() : '';
  const isAudio = numMedia > 0 && contentType.startsWith('audio/');

  return {
    from,
    msgId: String(body.MessageSid || body.SmsMessageSid || ''),
    texto: String(body.Body || ''),
    audioUrl: isAudio && mediaUrl ? mediaUrl : null,
    audioContentType: isAudio ? contentType : '',
    numMedia,
    profileName: String(body.ProfileName || '')
  };
}

/** O body pode chegar parseado ou cru, dependendo do runtime. */
function paramsDoCorpo(req) {
  const corpo = req.body;
  if (corpo && typeof corpo === 'object' && !Buffer.isBuffer(corpo) && Object.keys(corpo).length > 0) {
    return corpo;
  }
  const bruto = req.rawBody
    ? Buffer.from(req.rawBody).toString('utf8')
    : (typeof corpo === 'string' ? corpo : '');
  if (!bruto) return {};
  const querystring = require('querystring');
  return querystring.parse(bruto);
}

/**
 * URLs que a Twilio pode ter assinado. A primeira é a configurada em
 * TWILIO_WEBHOOK_URL; as demais cobrem chamadas diretas na function e o
 * rewrite do Firebase Hosting. Tentar candidatos conhecidos não enfraquece a
 * assinatura: ainda é preciso um HMAC válido para uma das URLs reais.
 */
function urlsDoWebhook(req, configurada) {
  const urls = [];
  if (configurada) urls.push(String(configurada));

  const headers = (req && req.headers) || {};
  const host = headers['x-forwarded-host'] || headers.host;
  const protocolo = String(headers['x-forwarded-proto'] || 'https').split(',')[0].trim() || 'https';
  const caminho = req.originalUrl || req.url || '';

  if (host) {
    if (caminho) urls.push(`${protocolo}://${host}${caminho}`);
    urls.push(`${protocolo}://${host}/twilioWhatsappWebhook`);
    urls.push(`${protocolo}://${host}/api/whatsapp/twilio`);
  }
  return [...new Set(urls.filter(Boolean))];
}

/**
 * Orquestrador HTTP do canal Twilio. `processar` e `responder` vêm de index.js
 * para manter a lógica de negócio (GPT, tarefas, ponto, envio) fora daqui.
 */
async function handleTwilioWebhook(req, res, { db, secrets = {}, processar, responder }) {
  if (req.method !== 'POST') return res.status(405).send('Method not allowed');

  const params = paramsDoCorpo(req);
  const urls = urlsDoWebhook(req, secrets.webhookUrl);
  const assinatura = req.headers && req.headers['x-twilio-signature'];

  const assinaturaOk = urls.some((url) =>
    validarAssinaturaTwilio({ url, params, assinatura, authToken: secrets.authToken })
  );
  if (!assinaturaOk) {
    console.error('[Twilio WhatsApp] Assinatura inválida detectada.');
    return res.status(401).send('Invalid signature');
  }

  const mensagem = extrairMensagemTwilio(params);
  if (!mensagem) return res.status(400).send('Bad request');

  const reserva = await reservarMensagem(db, mensagem.msgId);
  if (!reserva.ok) {
    // 200 evita que a Twilio reenvie um evento já entregue.
    return res.status(200).send('DUPLICATE');
  }

  let respondido = false;
  try {
    const autorizacao = await autorizarRemetente(db, { from: mensagem.from });
    if (!autorizacao.ok) {
      console.warn(`[Twilio WhatsApp] Remetente não autorizado: ${autorizacao.motivo}`);
      if (typeof responder === 'function') {
        await responder(mensagem.from, 'Número não autorizado. Fale com o administrador.');
        respondido = true;
      }
      await concluirMensagem(reserva.ref, 'rejected');
      return res.status(200).send('OK');
    }

    const tenantSnap = await db.ref(`tenants/${autorizacao.tenantId}`).once('value');
    const estado = verificarEstado(autorizacao.user, tenantSnap.val());
    if (!estado.ok) {
      console.warn(`[Twilio WhatsApp] Tenant/usuário bloqueado: ${estado.motivo} (${autorizacao.tenantId})`);
      await concluirMensagem(reserva.ref, 'rejected');
      return res.status(200).send('OK');
    }

    if (mensagem.audioUrl && !urlAudioPermitida(mensagem.audioUrl, TWILIO_MEDIA_HOSTS)) {
      console.warn('[Twilio WhatsApp] URL de áudio rejeitada (host não permitido).');
      await concluirMensagem(reserva.ref, 'rejected');
      return res.status(400).send('Invalid audio URL');
    }

    // O bot sempre responde ao remetente; o closure preserva o endereço
    // original (`whatsapp:+55...`) em vez do telefone só com dígitos.
    const responderParaRemetente = (_para, texto) => responder(mensagem.from, texto);

    await processar({
      from: normalizarTelefone(mensagem.from) || mensagem.from,
      texto: mensagem.texto,
      audioUrl: mensagem.audioUrl,
      tenantId: autorizacao.tenantId,
      user: autorizacao.user || {},
      responder: responderParaRemetente,
      audioAuth: mensagem.audioUrl
        ? { username: secrets.accountSid, password: secrets.authToken }
        : undefined,
      audioHosts: TWILIO_MEDIA_HOSTS,
      audioContentType: mensagem.audioContentType
    });
    await concluirMensagem(reserva.ref, 'done');
    return res.status(200).send('OK');
  } catch (err) {
    console.error('[Twilio WhatsApp] Erro no processamento:', err);
    if (reserva.ref && typeof reserva.ref.remove === 'function') {
      try { await reserva.ref.remove(); } catch (_) { /* reserva expira por TTL */ }
    }
    if (!respondido && typeof responder === 'function') {
      await responder(mensagem.from, 'Erro no servidor.').catch(() => {});
    }
    return res.status(500).send('Internal error');
  }
}

module.exports = {
  validarAssinaturaTwilio,
  enderecoWhatsapp,
  extrairMensagemTwilio,
  handleTwilioWebhook,
  TWILIO_MEDIA_HOSTS
};
