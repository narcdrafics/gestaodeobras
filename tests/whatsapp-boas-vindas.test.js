import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import {
  TEXTO_BOAS_VINDAS,
  enviarBoasVindasSePrimeiroContato,
  handleWhatsappWebhook
} from '../functions/whatsapp_auth.js';

const APP_SECRET = 'segredo-app-teste';
const VERIFY_TOKEN = 'token-verificacao-teste';

const secrets = {
  verifyToken: VERIFY_TOKEN,
  appSecret: APP_SECRET,
  wabaId: 'WABA_1',
  phoneNumberId: 'PHONE_1'
};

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
        return { committed: proximo !== undefined, snapshot: { val: () => proximo === undefined ? anterior : proximo } };
      }
    };
  }
  return { ref, dados };
}

function reqPost(body) {
  const raw = Buffer.from(JSON.stringify(body), 'utf8');
  const assinatura = 'sha256=' + crypto.createHmac('sha256', APP_SECRET).update(raw).digest('hex');
  return {
    method: 'POST',
    rawBody: raw,
    body,
    query: {},
    headers: { 'x-hub-signature-256': assinatura }
  };
}

function resMock() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    send(b) { this.body = b; return this; }
  };
}

function mensagemValida({ de = '5511999999999', msgId = 'wamid.abc123', texto = 'OI' } = {}) {
  return {
    object: 'whatsapp_business_account',
    entry: [{
      id: 'WABA_1',
      changes: [{
        field: 'messages',
        value: {
          messaging_product: 'whatsapp',
          metadata: { display_phone_number: '11999999999', phone_number_id: 'PHONE_1' },
          messages: [{ id: msgId, from: de, text: { body: texto } }]
        }
      }]
    }]
  };
}

function dbTrabalhadorPro(estado = {}) {
  return criarDb({
    users: { 'admin@alpha,com': { tenantId: 'alpha', nome: 'Ana', status: 'ativo', telefone: '11999999999' } },
    tenants: { alpha: { status: 'ativo', billingState: 'ativo', plano: 'pro' } },
    ...estado
  });
}

describe('WhatsApp — boas-vindas de primeiro contato', () => {
  it('texto da boas-vindas é o proposto (e-mail de contato e site)', () => {
    expect(TEXTO_BOAS_VINDAS).toBe(
      'Olá! Este é o WhatsApp do ObraReal, sistema de gestão de obras. ' +
      'Para falar com a gente: contato@obrareal.com ou https://obrareal.com.'
    );
    expect(TEXTO_BOAS_VINDAS).toContain('contato@obrareal.com');
    expect(TEXTO_BOAS_VINDAS).toContain('https://obrareal.com');
  });

  it('desconhecido na 1ª mensagem recebe só a boas-vindas e não processa como obra', async () => {
    let processou = false;
    const respostas = [];
    const db = criarDb({ users: {}, tenants: {} });
    const res = resMock();
    await handleWhatsappWebhook(reqPost(mensagemValida({ texto: 'Quanto custa o ObraReal?' })), res, {
      db, secrets,
      processar: async () => { processou = true; },
      responder: async (para, texto) => respostas.push({ para, texto })
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('WELCOME_SENT');
    expect(processou).toBe(false);
    expect(respostas).toHaveLength(1);
    expect(respostas[0].para).toBe('5511999999999');
    expect(respostas[0].texto).toBe(TEXTO_BOAS_VINDAS);
    const registro = db.dados.whatsapp_boasvindas['11999999999'];
    expect(registro).toBeTruthy();
    expect(registro.recebidaEm).toBeGreaterThan(0);
    expect(registro.primeiraMensagemEm).toBeGreaterThan(0);
  });

  it('2ª mensagem do mesmo número desconhecido não reenvia a boas-vindas', async () => {
    const respostas = [];
    const db = criarDb({ users: {}, tenants: {} });
    const opts = {
      db, secrets,
      processar: async () => {},
      responder: async (para, texto) => respostas.push({ para, texto })
    };
    const r1 = resMock();
    await handleWhatsappWebhook(reqPost(mensagemValida({ msgId: 'wamid.primeira' })), r1, opts);
    expect(r1.body).toBe('WELCOME_SENT');
    const r2 = resMock();
    await handleWhatsappWebhook(reqPost(mensagemValida({ msgId: 'wamid.segunda', texto: 'Quero saber o preço' })), r2, opts);
    expect(r2.statusCode).toBe(200);
    expect(r2.body).toBe('UNAUTHORIZED');
    expect(respostas.filter((r) => r.texto === TEXTO_BOAS_VINDAS)).toHaveLength(1);
    expect(respostas[1].texto).toContain('não autorizado');
  });

  it('trabalhador conhecido na 1ª mensagem recebe boas-vindas E o fluxo normal continua', async () => {
    let processou = false;
    const respostas = [];
    const db = dbTrabalhadorPro();
    const res = resMock();
    await handleWhatsappWebhook(reqPost(mensagemValida({ texto: 'TAREFA Timbumba - colocar pedras' })), res, {
      db, secrets,
      processar: async () => { processou = true; },
      responder: async (para, texto) => respostas.push({ para, texto })
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('OK');
    expect(processou).toBe(true);
    expect(respostas.filter((r) => r.texto === TEXTO_BOAS_VINDAS)).toHaveLength(1);
  });

  it('trabalhador conhecido na 2ª mensagem não reenvia a boas-vindas', async () => {
    let processou = 0;
    const respostas = [];
    const db = dbTrabalhadorPro();
    const opts = {
      db, secrets,
      processar: async () => { processou += 1; },
      responder: async (para, texto) => respostas.push({ para, texto })
    };
    await handleWhatsappWebhook(reqPost(mensagemValida({ msgId: 'wamid.primeira' })), resMock(), opts);
    await handleWhatsappWebhook(reqPost(mensagemValida({ msgId: 'wamid.segunda' })), resMock(), opts);
    expect(processou).toBe(2);
    expect(respostas.filter((r) => r.texto === TEXTO_BOAS_VINDAS)).toHaveLength(1);
  });

  it('replay do mesmo msg.id não reenvia a boas-vindas nem reprocessa', async () => {
    let processou = 0;
    const respostas = [];
    const db = dbTrabalhadorPro();
    const opts = {
      db, secrets,
      processar: async () => { processou += 1; },
      responder: async (para, texto) => respostas.push({ para, texto })
    };
    const r1 = resMock();
    await handleWhatsappWebhook(reqPost(mensagemValida()), r1, opts);
    const r2 = resMock();
    await handleWhatsappWebhook(reqPost(mensagemValida()), r2, opts);
    expect(r1.body).toBe('OK');
    expect(r2.body).toBe('DUPLICATE');
    expect(processou).toBe(1);
    expect(respostas.filter((r) => r.texto === TEXTO_BOAS_VINDAS)).toHaveLength(1);
  });

  it('falha ao enviar a boas-vindas não derruba o webhook nem o processamento', async () => {
    let processou = false;
    const db = dbTrabalhadorPro();
    const res = resMock();
    await handleWhatsappWebhook(reqPost(mensagemValida()), res, {
      db, secrets,
      processar: async () => { processou = true; },
      responder: async () => { throw new Error('Graph fora do ar'); }
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('OK');
    expect(processou).toBe(true);
    // Mesmo com a falha no envio, o registro evita reenvio em loop.
    expect(db.dados.whatsapp_boasvindas['11999999999']).toBeTruthy();
  });
});

describe('WhatsApp — enviarBoasVindasSePrimeiroContato (unidade)', () => {
  it('envia na primeira vez e registra no RTDB', async () => {
    const db = criarDb({});
    const respostas = [];
    const enviou = await enviarBoasVindasSePrimeiroContato(db, '5511999999999', async (para, texto) => respostas.push({ para, texto }));
    expect(enviou).toBe(true);
    expect(respostas).toHaveLength(1);
    expect(respostas[0].para).toBe('5511999999999');
    expect(respostas[0].texto).toBe(TEXTO_BOAS_VINDAS);
    expect(db.dados.whatsapp_boasvindas['11999999999'].recebidaEm).toBeGreaterThan(0);
  });

  it('registro prévio no RTDB impede o reenvio', async () => {
    const db = criarDb({ whatsapp_boasvindas: { '11999999999': { recebidaEm: 123, primeiraMensagemEm: 123 } } });
    const respostas = [];
    const enviou = await enviarBoasVindasSePrimeiroContato(db, '+55 (11) 99999-9999', async (para, texto) => respostas.push({ para, texto }));
    expect(enviou).toBe(false);
    expect(respostas).toHaveLength(0);
  });

  it('segunda chamada para o mesmo número não reenvia', async () => {
    const db = criarDb({});
    const respostas = [];
    const responder = async (para, texto) => respostas.push({ para, texto });
    expect(await enviarBoasVindasSePrimeiroContato(db, '5511999999999', responder)).toBe(true);
    expect(await enviarBoasVindasSePrimeiroContato(db, '5511999999999', responder)).toBe(false);
    expect(respostas).toHaveLength(1);
  });

  it('telefone inválido ou sem responder não envia nada', async () => {
    const db = criarDb({});
    const respostas = [];
    const responder = async (para, texto) => respostas.push({ para, texto });
    expect(await enviarBoasVindasSePrimeiroContato(db, 'abc', responder)).toBe(false);
    expect(await enviarBoasVindasSePrimeiroContato(db, '5511999999999', null)).toBe(false);
    expect(await enviarBoasVindasSePrimeiroContato(null, '5511999999999', responder)).toBe(false);
    expect(respostas).toHaveLength(0);
    expect(db.dados.whatsapp_boasvindas).toBeFalsy();
  });
});
