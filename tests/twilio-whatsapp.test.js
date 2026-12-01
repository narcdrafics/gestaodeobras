import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import {
  validarAssinaturaTwilio,
  enderecoWhatsapp,
  extrairMensagemTwilio,
  handleTwilioWebhook
} from '../functions/twilio_whatsapp.js';
import { chaveDedup } from '../functions/whatsapp_auth.js';

const AUTH_TOKEN = 'twilio_auth_token_teste';
const WEBHOOK_URL = 'https://example.com/api/whatsapp/twilio';

const SECRETS = {
  accountSid: 'AC1234567890',
  authToken: AUTH_TOKEN,
  from: 'whatsapp:+14155238886',
  webhookUrl: WEBHOOK_URL
};

function assinaturaTwilio(url, params, token = AUTH_TOKEN) {
  const data = Object.keys(params).sort().reduce((acc, chave) => {
    const valor = Array.isArray(params[chave]) ? params[chave].join('') : params[chave];
    return acc + chave + valor;
  }, url);
  return crypto.createHmac('sha1', token).update(Buffer.from(data, 'utf8')).digest('base64');
}

function criarDb(estado = {}) {
  const dados = JSON.parse(JSON.stringify(estado));

  function ler(caminho) {
    const partes = caminho.split('/').filter(Boolean);
    let atual = dados;
    for (const p of partes) {
      if (atual == null || typeof atual !== 'object') return null;
      atual = atual[p];
    }
    return atual == null ? null : atual;
  }
  function escrever(caminho, valor) {
    const partes = caminho.split('/').filter(Boolean);
    let atual = dados;
    for (const p of partes.slice(0, -1)) {
      if (!atual[p] || typeof atual[p] !== 'object') atual[p] = {};
      atual = atual[p];
    }
    const ultima = partes[partes.length - 1];
    if (valor == null) delete atual[ultima];
    else atual[ultima] = valor;
  }

  function ref(caminho) {
    return {
      once: async () => {
        const v = ler(caminho);
        return { exists: () => v != null, val: () => v };
      },
      set: async (v) => escrever(caminho, v),
      update: async (v) => {
        const atual = ler(caminho) || {};
        escrever(caminho, { ...atual, ...v });
      },
      remove: async () => escrever(caminho, null),
      transaction: async (fn) => {
        const anterior = ler(caminho);
        const proximo = fn(anterior);
        if (proximo !== undefined) escrever(caminho, proximo);
        return {
          committed: proximo !== undefined,
          snapshot: { val: () => proximo === undefined ? anterior : proximo }
        };
      }
    };
  }
  return { ref, dados };
}

function resMock() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    send(b) { this.body = b; return this; }
  };
}

function paramsMensagem({
  de = 'whatsapp:+5511999999999',
  sid = 'SM123abc',
  texto = 'OI',
  media = null
} = {}) {
  const params = {
    From: de,
    To: 'whatsapp:+14155238886',
    Body: texto,
    MessageSid: sid,
    NumMedia: '0',
    ProfileName: 'Ana'
  };
  if (media) {
    params.NumMedia = '1';
    params.MediaUrl0 = media.url;
    params.MediaContentType0 = media.contentType;
  }
  return params;
}

function reqTwilio(params, { valida = true } = {}) {
  return {
    method: 'POST',
    body: params,
    rawBody: Buffer.from(new URLSearchParams(params).toString(), 'utf8'),
    originalUrl: '/api/whatsapp/twilio',
    headers: {
      host: 'example.com',
      'x-forwarded-host': 'example.com',
      'x-forwarded-proto': 'https',
      'x-twilio-signature': valida ? assinaturaTwilio(WEBHOOK_URL, params) : 'assinatura-invalida'
    }
  };
}

function montar(estado = {}) {
  const db = criarDb({
    users: {
      'admin@alpha,com': {
        tenantId: 'alpha',
        nome: 'Ana',
        status: 'ativo',
        telefone: '11999999999'
      }
    },
    tenants: { alpha: { status: 'ativo', billingState: 'ativo' } },
    ...estado
  });
  const responder = async () => {};
  const processar = async () => {};
  const executar = (req, opts = {}) => {
    const res = resMock();
    return handleTwilioWebhook(req, res, {
      db,
      secrets: SECRETS,
      processar,
      responder,
      ...opts
    }).then(() => res);
  };
  return { db, responder, processar, executar };
}

describe('Twilio WhatsApp — assinatura', () => {
  it('aceita a assinatura correta e rejeita adulteração', () => {
    const params = paramsMensagem();
    expect(validarAssinaturaTwilio({
      url: WEBHOOK_URL,
      params,
      assinatura: assinaturaTwilio(WEBHOOK_URL, params),
      authToken: AUTH_TOKEN
    })).toBe(true);

    expect(validarAssinaturaTwilio({
      url: WEBHOOK_URL,
      params,
      assinatura: assinaturaTwilio(WEBHOOK_URL, { ...params, Body: 'outro' }),
      authToken: AUTH_TOKEN
    })).toBe(false);

    expect(validarAssinaturaTwilio({
      url: WEBHOOK_URL,
      params,
      assinatura: '',
      authToken: AUTH_TOKEN
    })).toBe(false);
  });
});

describe('Twilio WhatsApp — parsing', () => {
  it('converte endereços para o formato whatsapp:', () => {
    expect(enderecoWhatsapp('11999999999')).toBe('whatsapp:+5511999999999');
    expect(enderecoWhatsapp('whatsapp:+5511999999999')).toBe('whatsapp:+5511999999999');
  });

  it('extrai texto e áudio', () => {
    const texto = extrairMensagemTwilio(paramsMensagem({ texto: 'TAREFA X' }));
    expect(texto).toMatchObject({
      from: 'whatsapp:+5511999999999',
      msgId: 'SM123abc',
      texto: 'TAREFA X',
      audioUrl: null
    });

    const audio = extrairMensagemTwilio(paramsMensagem({
      texto: '',
      media: { url: 'https://api.twilio.com/2010-04-01/audio.ogg', contentType: 'audio/ogg' }
    }));
    expect(audio.audioUrl).toBe('https://api.twilio.com/2010-04-01/audio.ogg');
    expect(audio.audioContentType).toBe('audio/ogg');
  });

  it('ignora mídia que não é áudio', () => {
    const mensagem = extrairMensagemTwilio(paramsMensagem({
      texto: '',
      media: { url: 'https://api.twilio.com/foto.jpg', contentType: 'image/jpeg' }
    }));
    expect(mensagem.audioUrl).toBeNull();
  });
});

describe('Twilio WhatsApp — handler', () => {
  it('rejeita assinatura inválida com 401 antes de processar', async () => {
    let processou = false;
    const db = criarDb({});
    const res = resMock();
    await handleTwilioWebhook(reqTwilio(paramsMensagem(), { valida: false }), res, {
      db,
      secrets: SECRETS,
      processar: async () => { processou = true; },
      responder: async () => {}
    });
    expect(res.statusCode).toBe(401);
    expect(processou).toBe(false);
  });

  it('processa mensagem autorizada e marca done', async () => {
    const chamadas = [];
    const { db, executar } = montar();
    const res = await executar(reqTwilio(paramsMensagem()), {
      processar: async (ctx) => chamadas.push(ctx)
    });

    expect(res.statusCode).toBe(200);
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0].tenantId).toBe('alpha');
    expect(chamadas[0].user.nome).toBe('Ana');
    expect(chamadas[0].from).toBe('11999999999');
    expect(db.dados.whatsapp_messages[chaveDedup('SM123abc')].status).toBe('done');
  });

  it('aceita a assinatura da URL direta da function quando não há TWILIO_WEBHOOK_URL', async () => {
    const params = paramsMensagem();
    const urlFunction = 'https://us-central1-controle-obras.cloudfunctions.net/twilioWhatsappWebhook';
    const req = reqTwilio(params);
    req.headers.host = 'us-central1-controle-obras.cloudfunctions.net';
    req.headers['x-forwarded-host'] = 'us-central1-controle-obras.cloudfunctions.net';
    req.originalUrl = '/twilioWhatsappWebhook';
    req.headers['x-twilio-signature'] = assinaturaTwilio(urlFunction, params);

    const { executar } = montar();
    const res = await executar(req, {
      secrets: { accountSid: SECRETS.accountSid, authToken: AUTH_TOKEN, from: SECRETS.from }
    });
    expect(res.statusCode).toBe(200);
  });

  it('não processa replay do mesmo MessageSid', async () => {
    let n = 0;
    const { executar } = montar();
    const opts = { processar: async () => { n += 1; } };

    const r1 = await executar(reqTwilio(paramsMensagem()), opts);
    const r2 = await executar(reqTwilio(paramsMensagem()), opts);

    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect(n).toBe(1);
  });

  it('responde número não autorizado sem processar', async () => {
    const { executar } = montar({ users: {}, tenants: {} });
    let processou = false;
    const respostas = [];
    const res = await executar(reqTwilio(paramsMensagem()), {
      processar: async () => { processou = true; },
      responder: async (para, msg) => respostas.push({ para, msg })
    });

    expect(res.statusCode).toBe(200);
    expect(processou).toBe(false);
    expect(respostas[0].msg).toContain('não autorizado');
  });

  it('rejeita áudio de host não permitido com 400', async () => {
    const { executar } = montar();
    const params = paramsMensagem({
      texto: '',
      media: { url: 'https://evil.example/audio.ogg', contentType: 'audio/ogg' }
    });
    const res = await executar(reqTwilio(params));
    expect(res.statusCode).toBe(400);
  });

  it('falha no processamento libera a reserva e responde 500', async () => {
    const { db, executar } = montar();
    const res = await executar(reqTwilio(paramsMensagem()), {
      processar: async () => { throw new Error('boom'); }
    });
    expect(res.statusCode).toBe(500);
    expect(db.dados.whatsapp_messages[chaveDedup('SM123abc')]).toBeFalsy();
  });
});
