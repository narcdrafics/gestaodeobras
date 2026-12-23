import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  chaveTelefone,
  extrairStatusCallbacks,
  registrarAtividade
} from '../functions/whatsapp_auth.js';
import {
  caminhoLista,
  destinoLembrete,
  gravarListaNumerada,
  concluirPorNumeros,
  enviarLembretesTarefasAtrasadas
} from '../functions/whatsapp/lembrete-tarefas.js';

const root = process.cwd();
const indexSrc = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
const authSrc = fs.readFileSync(path.join(root, 'functions/whatsapp_auth.js'), 'utf8');

// Caso real de 21/12/2026: cadastro com nono dígito (11), WhatsApp
// registrado na Meta sem ele (wa_id de 12 dígitos com o 55).
const CADASTRO_COM_9 = '98987654321';
const WA_ID_SEM_9 = '559887654321';
const CHAVE = '9887654321';

function fakeDb(dados) {
  const store = JSON.parse(JSON.stringify(dados));
  function ref(caminho) {
    const partes = caminho.split('/');
    const get = () => partes.reduce((o, p) => (o == null ? o : o[p]), store);
    const set = (v) => {
      let o = store;
      for (const p of partes.slice(0, -1)) { o[p] = o[p] || {}; o = o[p]; }
      o[partes[partes.length - 1]] = v;
    };
    return {
      once: async () => ({ val: () => get() ?? null, exists: () => get() != null }),
      set: async (v) => set(v),
      update: async (v) => set({ ...(get() || {}), ...v }),
      remove: async () => set(null),
      transaction: async (fn) => { const novo = fn(get()); if (novo !== undefined) set(novo); return { committed: novo !== undefined }; }
    };
  }
  return { ref, store };
}

describe('chave única de número (nono dígito)', () => {
  it('cadastro com 9, wa_id sem 9 e cadastro sem 9 caem na mesma chave', () => {
    expect(chaveTelefone(CADASTRO_COM_9)).toBe(CHAVE);
    expect(chaveTelefone(WA_ID_SEM_9)).toBe(CHAVE);
    expect(chaveTelefone(CHAVE)).toBe(CHAVE);
    expect(chaveTelefone('+55 98 98765-4321')).toBe(CHAVE);
  });

  it('fixo não perde dígito nem casa com celular', () => {
    expect(chaveTelefone('9833334444')).toBe('9833334444');
    expect(chaveTelefone('98933334444')).toBe('98933334444'); // 9 + fixo: variante não reconhecida
  });

  it('caminho da lista é o mesmo vindo do cadastro ou do wa_id', () => {
    expect(caminhoLista('t1', CADASTRO_COM_9)).toBe(`whatsapp_lembrete_tarefas/t1/${CHAVE}`);
    expect(caminhoLista('t1', WA_ID_SEM_9)).toBe(`whatsapp_lembrete_tarefas/t1/${CHAVE}`);
  });
});

describe('destino do lembrete', () => {
  it('sem wa_id conhecido: 13 dígitos do cadastro viram 12 (sem o nono dígito)', () => {
    expect(destinoLembrete(CADASTRO_COM_9, null)).toBe(WA_ID_SEM_9);
    expect(destinoLembrete(`55${CADASTRO_COM_9}`, {})).toBe(WA_ID_SEM_9);
  });

  it('com wa_id conhecido, envia exatamente para ele (com ou sem 9)', () => {
    expect(destinoLembrete(CADASTRO_COM_9, { waId: WA_ID_SEM_9 })).toBe(WA_ID_SEM_9);
    expect(destinoLembrete(CHAVE, { waId: `55${CADASTRO_COM_9}` })).toBe(`55${CADASTRO_COM_9}`);
  });

  it('registrarAtividade persiste o wa_id real sob a chave canônica', async () => {
    const db = fakeDb({});
    await registrarAtividade(db, 't1', WA_ID_SEM_9, 'recebida');
    const registro = db.store.whatsapp_atividade.t1[CHAVE];
    expect(registro.waId).toBe(WA_ID_SEM_9);
    expect(registro.ultimoStatus).toBe('recebida');
    expect(registro.ultimaMensagemEm).toBeGreaterThan(0);
  });
});

describe('CONCLUIR acha a lista do lembrete', () => {
  const TAREFAS = [
    { cod: 'TF001', obra: 'OB001', desc: 'Rebocar parede', status: 'Pendente', prazo: '2026-12-10' }
  ];

  it('lista gravada pelo cadastro (com 9) é encerrada pelo wa_id (sem 9)', async () => {
    const db = fakeDb({ tenants: { t1: { tarefas: TAREFAS } } });
    await gravarListaNumerada({ db, tenantId: 't1', from: CADASTRO_COM_9, tarefas: TAREFAS, agora: 1000 });
    const msg = await concluirPorNumeros({
      db, tenantId: 't1', from: WA_ID_SEM_9, user: { nome: 'Tony' },
      numeros: [1], hoje: '2026-12-21', agora: 2000
    });
    expect(msg).toContain('Encerradas');
    expect(db.store.tenants.t1.tarefas[0].status).toBe('Concluída');
  });

  it('lista legada sob a chave antiga (cadastro com 9) ainda é achada', async () => {
    const db = fakeDb({
      tenants: { t1: { tarefas: TAREFAS } },
      whatsapp_lembrete_tarefas: {
        t1: {
          [CADASTRO_COM_9]: {
            itens: [{ n: 1, cod: 'TF001', obra: 'OB001', desc: 'Rebocar parede' }],
            origem: 'lembrete', enviadaEm: 1000, expiraEm: 1000 + 24 * 3600 * 1000
          }
        }
      }
    });
    const msg = await concluirPorNumeros({
      db, tenantId: 't1', from: WA_ID_SEM_9, user: { nome: 'Tony' },
      numeros: [1], hoje: '2026-12-21', agora: 2000
    });
    expect(msg).toContain('Encerradas');
  });
});

describe('job das 8h — destino, janela e contagem honesta', () => {
  function cenario(atividade) {
    return fakeDb({
      tenants: {
        t1: {
          nome: 'Yuri', plano: 'pro',
          tarefas: [{ cod: 'TF001', obra: 'OB001', desc: 'Rebocar parede', status: 'Pendente', prazo: '2026-12-10' }],
          obras: [{ cod: 'OB001', nome: 'Timbumba', status: 'ativa' }]
        }
      },
      users: {
        'a@x.com': { tenantId: 't1', nome: 'Tony', role: 'admin', whatsappId: CADASTRO_COM_9 }
      },
      whatsapp_atividade: atividade
    });
  }

  it('envia para o wa_id sem 9 e a janela casa com a atividade do inbound', async () => {
    // Atividade gravada pelo inbound: chave canônica, wa_id sem 9, recente.
    const db = cenario({ t1: { [CHAVE]: { ultimaMensagemEm: 5000, waId: WA_ID_SEM_9 } } });
    const enviados = [];
    const resumo = await enviarLembretesTarefasAtrasadas({
      db, hoje: '2026-12-21', agora: 6000,
      responder: async (para, msg, opts) => { enviados.push({ para, msg, opts }); return { ok: true, messageId: 'wamid.1' }; },
      temModulo: () => true,
      tenantAtivo: () => true
    });
    expect(enviados[0].para).toBe(WA_ID_SEM_9);
    expect(enviados[0].opts.tipo).toBe('text'); // dentro da janela: atividade casou
    expect(resumo).toMatchObject({ enviados: 1, templates: 0, falhas: 0 });
    expect(db.store.whatsapp_lembrete_tarefas.t1[CHAVE].itens).toHaveLength(1);
  });

  it('verificado sem atividade recente: template para o destino sem nono dígito', async () => {
    const db = cenario({});
    db.store.whatsapp_ativacao = {
      t1: { 'a@x,com': { status: 'verificado', numero: CHAVE, verificadoEm: 1000 } }
    };
    const enviados = [];
    const resumo = await enviarLembretesTarefasAtrasadas({
      db, hoje: '2026-12-21', agora: 6000,
      responder: async (para, msg, opts) => { enviados.push({ para, msg, opts }); return { ok: true, messageId: 'wamid.2' }; },
      temModulo: () => true,
      tenantAtivo: () => true
    });
    expect(enviados[0].para).toBe(WA_ID_SEM_9);
    expect(enviados[0].opts.tipo).toBe('template');
    expect(resumo).toMatchObject({ enviados: 1, templates: 1, falhas: 0 });
  });

  it('recusa da Meta não conta como enviado', async () => {
    const db = cenario({});
    db.store.whatsapp_ativacao = {
      t1: { 'a@x,com': { status: 'verificado', numero: CHAVE, verificadoEm: 1000 } }
    };
    const resumo = await enviarLembretesTarefasAtrasadas({
      db, hoje: '2026-12-21', agora: 6000,
      responder: async () => ({ ok: false, messageId: null, erro: '131026' }),
      temModulo: () => true,
      tenantAtivo: () => true
    });
    expect(resumo.enviados).toBe(0);
    expect(resumo.templates).toBe(0);
    expect(resumo.falhas).toBe(1);
  });
});

describe('observabilidade de entrega', () => {
  it('extrai status callbacks com código de erro, sem número do destinatário', () => {
    const body = {
      object: 'whatsapp_business_account',
      entry: [{
        id: 'WABA_1',
        changes: [{
          field: 'messages',
          value: {
            statuses: [
              { id: 'wamid.1', status: 'delivered', recipient_id: WA_ID_SEM_9 },
              { id: 'wamid.2', status: 'failed', recipient_id: WA_ID_SEM_9, errors: [{ code: 131026, title: 'Message undeliverable' }] }
            ]
          }
        }]
      }]
    };
    expect(extrairStatusCallbacks(body)).toEqual([
      { id: 'wamid.1', status: 'delivered', erroCodigo: '', erroTitulo: '' },
      { id: 'wamid.2', status: 'failed', erroCodigo: '131026', erroTitulo: 'Message undeliverable' }
    ]);
    expect(extrairStatusCallbacks({ object: 'page' })).toEqual([]);
    expect(extrairStatusCallbacks(null)).toEqual([]);
  });

  it('webhook loga status antes de responder EVENT_IGNORED', () => {
    const trecho = authSrc.slice(authSrc.indexOf("send('EVENT_IGNORED')") - 200, authSrc.indexOf("send('EVENT_IGNORED')"));
    expect(trecho).toContain('logarStatusCallbacks(req.body)');
  });

  it('responderWhatsApp devolve ok/messageId/erro e não loga número completo nem conteúdo', () => {
    const trecho = indexSrc.slice(indexSrc.indexOf('async function responderWhatsApp'), indexSrc.indexOf('exports.dailyReport'));
    expect(trecho).toContain('messages?.[0]?.id');
    expect(trecho).toContain('return { ok: true, messageId, erro: null }');
    expect(trecho).toContain('return { ok: false, messageId: null, erro:');
    expect(trecho).not.toContain('msg.substring');
    expect(trecho).not.toContain('Payload enviado');
    expect(trecho).not.toMatch(/console\.(log|warn|error)\([^)]*\$\{para\}/);
  });
});
