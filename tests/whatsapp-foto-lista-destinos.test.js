// Lista de destinos da foto pelo WhatsApp (23/12/2026): sem código de
// tarefa na legenda, o bot oferece tarefas abertas da obra, criar uma
// tarefa nova a partir da legenda e a galeria. TF### segue como atalho.
// Mock total — nenhuma mensagem real, nenhum download real.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  processarFotoObra,
  resolverDestinoFotoPendente,
  podeCriarTarefaFoto,
  MAX_TAREFA_FOTOS,
  TTL_DESTINO_FOTO_MS
} = require('../functions/whatsapp/foto-obra.js');
const { montarMenuBot } = require('../functions/whatsapp/comandos.js');

const root = process.cwd();
const indexSrc = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
const AGORA = Date.UTC(2026, 11, 23, 15, 30, 0);
const FROM = '5598992151908';

const OBRAS = [
  { cod: 'OB1', nome: 'Timbumba', status: 'ativa' },
  { cod: 'OB2', nome: 'Fachada do Galpão', status: 'em andamento' }
];

const TAREFAS = [
  {
    cod: 'TF009', obra: 'OB1', desc: 'Pintar fachada', status: 'Pendente',
    prazo: '2026-12-30', criacao: '2026-12-20', photos: []
  },
  {
    cod: 'TF003', obra: 'OB1', desc: 'Rebocar parede', status: 'Em andamento',
    prazo: '2026-12-24', criacao: '2026-12-19',
    photos: ['https://storage.example/antiga.jpg']
  },
  {
    cod: 'TF004', obra: 'OB1', desc: 'Instalar esquadrias', status: 'Pendente',
    prazo: '', criacao: '2026-12-18',
    photos: Array.from({ length: MAX_TAREFA_FOTOS }, (_, i) => `https://x/${i}.jpg`)
  },
  {
    cod: 'TF005', obra: 'OB1', desc: 'Já concluída', status: 'Concluída',
    prazo: '2026-12-23', photos: []
  },
  {
    cod: 'TF006', obra: 'OB2', desc: 'Tarefa de outra obra', status: 'Pendente',
    prazo: '2026-12-23', photos: []
  }
];

function fakeDb({ obras = OBRAS, tarefas = TAREFAS } = {}) {
  const store = {
    'tenants/T1/obras': obras,
    'tenants/T1/tarefas': JSON.parse(JSON.stringify(tarefas))
  };
  const pushed = [];
  const ref = (caminho) => ({
    async once() { return { val: () => (caminho in store ? store[caminho] : null) }; },
    async set(v) { store[caminho] = v; },
    async remove() { delete store[caminho]; },
    async push(v) { pushed.push({ caminho, valor: v }); return { key: 'push1' }; },
    child(k) { return ref(`${caminho}/${k}`); },
    async transaction(fn) {
      const novo = fn(store[caminho]);
      if (novo === undefined) return { committed: false };
      store[caminho] = novo;
      return { committed: true };
    }
  });
  return { ref, store, pushed };
}

function deps(db, overrides = {}) {
  const respostas = [];
  const salvas = [];
  const chamadas = { baixar: 0, desfoque: 0, cota: 0 };
  return {
    respostas,
    salvas,
    chamadas,
    args: {
      db,
      tenantId: 'T1',
      user: { nome: 'Carlos', email: 'carlos@x.com', role: 'encarregado' },
      from: FROM,
      imagem: { id: 'media1', legenda: 'reboco pronto na Timbumba', mimeType: 'image/jpeg' },
      responder: async (para, texto) => { respostas.push(texto); },
      podeRegistrarEscrita: async () => ({ ok: true }),
      baixarFoto: async () => {
        chamadas.baixar += 1;
        return { bytes: Buffer.from([1, 2, 3]), contentType: 'image/jpeg' };
      },
      processarDesfoque: async () => {
        chamadas.desfoque += 1;
        return { bytes: Buffer.from([9, 9, 9]), contentType: 'image/jpeg', rostosBorrados: 1 };
      },
      salvarFoto: async (foto) => {
        salvas.push(foto);
        return 'https://storage.example/foto.jpg';
      },
      excluirFoto: async () => {},
      consumirCota: async () => { chamadas.cota += 1; },
      agora: AGORA,
      ...overrides
    }
  };
}

function pendencia(db) {
  return Object.values(db.store).find(v => v && v.tipo === 'escolher_destino_foto') || null;
}

async function escolher(db, baseArgs, numero, agora = AGORA) {
  const resolvido = await resolverDestinoFotoPendente({
    db, tenantId: 'T1', from: FROM, txt: String(numero), agora
  });
  if (!resolvido || !resolvido.dados) return { resolvido, resultado: null };
  const resultado = await processarFotoObra({
    ...baseArgs,
    imagem: resolvido.dados.foto,
    obraEscolhida: resolvido.dados.obra.cod,
    destinoEscolhido: resolvido.dados.destinoEscolhido,
    agora
  });
  return { resolvido, resultado };
}

describe('lista de destinos da foto', () => {
  it('sem código: lista abertas da obra + criar nova + galeria, sem baixar nem gravar', async () => {
    const db = fakeDb();
    const { args, respostas, salvas, chamadas } = deps(db);
    const r = await processarFotoObra(args);

    expect(r).toMatchObject({ ok: false, motivo: 'aguardando_destino' });
    expect(respostas[0]).toContain('Para onde ela vai na obra *Timbumba*?');
    // Prazo mais próximo primeiro; concluída e outra obra fora da lista.
    expect(respostas[0]).toContain('1) Rebocar parede (prazo 24/12)');
    expect(respostas[0]).toContain('2) Pintar fachada (prazo 30/12)');
    expect(respostas[0]).toContain('3) Instalar esquadrias (6/6 fotos — cheia)');
    expect(respostas[0]).toContain('4) ➕ Criar tarefa nova: "Reboco pronto na Timbumba"');
    expect(respostas[0]).toContain('5) 🖼️ Galeria da obra Timbumba');
    expect(respostas[0]).not.toContain('Já concluída');
    expect(respostas[0]).not.toContain('Tarefa de outra obra');
    expect(respostas[0]).not.toContain('TF003');

    // Nada baixado/borrado/salvo antes da escolha; pendência guarda só
    // o ID da mídia da Meta, nunca bytes nem URL do original.
    expect(chamadas).toEqual({ baixar: 0, desfoque: 0, cota: 0 });
    expect(salvas).toHaveLength(0);
    expect(db.pushed).toHaveLength(0);
    const pend = pendencia(db);
    expect(pend.dados.foto).toEqual({
      id: 'media1', legenda: 'reboco pronto na Timbumba', mimeType: 'image/jpeg'
    });
    expect(JSON.stringify(pend)).not.toContain('storage.example');
  });

  it('escolher tarefa pelo número anexa com desfoque e confirma pelo nome', async () => {
    const db = fakeDb();
    const { args, respostas, salvas } = deps(db);
    await processarFotoObra(args);
    const { resultado } = await escolher(db, args, 1);

    expect(resultado).toMatchObject({ ok: true, destino: 'tarefa' });
    const tarefa = db.store['tenants/T1/tarefas'].find(t => t.cod === 'TF003');
    expect(tarefa.photos).toEqual([
      'https://storage.example/antiga.jpg',
      'https://storage.example/foto.jpg'
    ]);
    expect(tarefa.alteradoPor).toBe('Carlos');
    expect(tarefa.alteradoPorRole).toBe('encarregado');
    expect([...salvas[0].bytes]).toEqual([9, 9, 9]);
    expect(respostas.at(-1)).toContain('Foto anexada à tarefa *Rebocar parede*');
    expect(respostas.at(-1)).not.toContain('TF003');
    expect(pendencia(db)).toBeNull();
  });

  it('escolher galeria grava fotos_obra como na fase 1', async () => {
    const db = fakeDb();
    const { args, respostas } = deps(db);
    await processarFotoObra(args);
    const { resultado } = await escolher(db, args, 5);

    expect(resultado).toMatchObject({ ok: true, destino: 'galeria' });
    expect(db.pushed).toHaveLength(1);
    expect(db.pushed[0].caminho).toBe('tenants/T1/fotos_obra');
    expect(db.pushed[0].valor).toMatchObject({ obra: 'OB1', desfoqueRostosAtivo: true });
    expect(respostas.at(-1)).toContain('Foto registrada na obra *Timbumba*');
  });

  it('criar tarefa nova com tarefas abertas existentes: legenda vira descrição e foto anexa', async () => {
    const db = fakeDb();
    const { args, respostas } = deps(db);
    await processarFotoObra(args);
    const { resultado } = await escolher(db, args, 4);

    expect(resultado).toMatchObject({ ok: true, destino: 'nova_tarefa' });
    const tarefas = db.store['tenants/T1/tarefas'];
    expect(tarefas).toHaveLength(TAREFAS.length + 1);
    const nova = tarefas.at(-1);
    expect(nova).toMatchObject({
      cod: 'TF010',
      obra: 'OB1',
      desc: 'Reboco pronto na Timbumba',
      status: 'Pendente',
      criacao: '2026-12-23',
      photos: ['https://storage.example/foto.jpg'],
      photoUrl: 'https://storage.example/foto.jpg',
      criadoPor: 'Carlos',
      alteradoPorRole: 'encarregado',
      origem: 'WhatsApp'
    });
    expect(db.pushed).toHaveLength(0);
    expect(respostas.at(-1)).toContain('Tarefa nova criada e foto anexada');
    expect(respostas.at(-1)).toContain('Reboco pronto na Timbumba');
  });

  it('sem tarefa aberta: lista é criar nova + galeria, nunca vazia', async () => {
    const db = fakeDb({
      tarefas: [
        { cod: 'TF001', obra: 'OB1', desc: 'Feita', status: 'Concluída', photos: [] },
        { cod: 'TF002', obra: 'OB2', desc: 'Outra obra', status: 'Pendente', photos: [] }
      ]
    });
    const { args, respostas } = deps(db);
    const r = await processarFotoObra(args);

    expect(r.motivo).toBe('aguardando_destino');
    expect(respostas[0]).toContain('Não há tarefa aberta nessa obra.');
    expect(respostas[0]).toContain('1) ➕ Criar tarefa nova');
    expect(respostas[0]).toContain('2) 🖼️ Galeria da obra Timbumba');

    const { resultado } = await escolher(db, args, 1);
    expect(resultado).toMatchObject({ ok: true, destino: 'nova_tarefa' });
    expect(db.store['tenants/T1/tarefas'].at(-1)).toMatchObject({
      cod: 'TF003', obra: 'OB1', desc: 'Reboco pronto na Timbumba'
    });
  });

  it('tarefa cheia: escolher avisa, mantém a pendência e aceita outro destino', async () => {
    const db = fakeDb();
    const { args, respostas, salvas } = deps(db);
    await processarFotoObra(args);

    const cheia = await escolher(db, args, 3);
    expect(cheia.resultado).toBeNull();
    expect(cheia.resolvido.aviso).toContain('já tem 6 fotos');
    expect(pendencia(db)).not.toBeNull();
    expect(salvas).toHaveLength(0);

    const { resultado } = await escolher(db, args, 5);
    expect(resultado).toMatchObject({ ok: true, destino: 'galeria' });
    expect(respostas.at(-1)).toContain('Foto registrada na obra');
  });

  it('cancelar descarta sem baixar; número inválido e CONFIRMAR mantêm a pendência', async () => {
    const db = fakeDb();
    const { args, chamadas, salvas } = deps(db);
    await processarFotoObra(args);

    const invalido = await resolverDestinoFotoPendente({
      db, tenantId: 'T1', from: FROM, txt: '99', agora: AGORA
    });
    expect(invalido.aviso).toContain('não existe na lista');
    expect(pendencia(db)).not.toBeNull();

    const confirmar = await resolverDestinoFotoPendente({
      db, tenantId: 'T1', from: FROM, txt: 'CONFIRMAR', agora: AGORA
    });
    expect(confirmar.aviso).toContain('aguardando destino');
    expect(pendencia(db)).not.toBeNull();

    const cancelado = await resolverDestinoFotoPendente({
      db, tenantId: 'T1', from: FROM, txt: 'CANCELAR', agora: AGORA
    });
    expect(cancelado).toEqual({ cancelado: true });
    expect(pendencia(db)).toBeNull();
    expect(chamadas.baixar).toBe(0);
    expect(salvas).toHaveLength(0);
    expect(db.pushed).toHaveLength(0);
  });

  it('pendência expira em 30 minutos e comando novo a abandona', async () => {
    const db = fakeDb();
    const { args } = deps(db);
    await processarFotoObra(args);
    const expirado = await resolverDestinoFotoPendente({
      db, tenantId: 'T1', from: FROM, txt: '1',
      agora: AGORA + TTL_DESTINO_FOTO_MS + 1
    });
    expect(expirado).toEqual({ expirado: true });
    expect(pendencia(db)).toBeNull();

    await processarFotoObra(args);
    const comando = await resolverDestinoFotoPendente({
      db, tenantId: 'T1', from: FROM, txt: 'MENU', agora: AGORA
    });
    expect(comando).toBeNull();
    expect(pendencia(db)).toBeNull();
  });

  it('escopo do autor: só tarefas da obra em escopo entram na lista', async () => {
    const db = fakeDb();
    const { args, respostas } = deps(db, {
      user: {
        nome: 'Carlos', email: 'carlos@x.com', role: 'encarregado',
        acessoObras: 'especificas', obrasPermitidas: ['OB1']
      }
    });
    await processarFotoObra(args);
    expect(respostas[0]).toContain('Rebocar parede');
    expect(respostas[0]).not.toContain('Tarefa de outra obra');
    expect(respostas[0]).not.toContain('Fachada do Galpão');
  });

  it('código TF### continua atalho direto e limpa a pendência anterior', async () => {
    const db = fakeDb();
    const { args, respostas } = deps(db);
    await processarFotoObra(args);
    expect(pendencia(db)).not.toBeNull();

    const r = await processarFotoObra({
      ...args,
      imagem: { id: 'media2', legenda: 'TF003 reboco pronto', mimeType: 'image/jpeg' }
    });
    expect(r).toMatchObject({ ok: true, destino: 'tarefa_codigo' });
    expect(pendencia(db)).toBeNull();
    expect(respostas.at(-1)).toContain('Foto anexada à tarefa *TF003 — Rebocar parede*');
  });

  it('foto nova substitui a pendência anterior do mesmo número', async () => {
    const db = fakeDb();
    const { args } = deps(db);
    await processarFotoObra(args);
    await processarFotoObra({
      ...args,
      imagem: { id: 'media2', legenda: 'fachada pronta na Fachada do Galpão', mimeType: 'image/jpeg' }
    });
    const pend = pendencia(db);
    expect(pend.dados.foto.id).toBe('media2');
    expect(pend.dados.obra.cod).toBe('OB2');
  });

  it('papel: encarregado/engenheiro criam; RH só com módulo de tarefas', async () => {
    expect(podeCriarTarefaFoto({ role: 'encarregado' })).toBe(true);
    expect(podeCriarTarefaFoto({ role: 'engenheiro' })).toBe(true);
    expect(podeCriarTarefaFoto({ role: 'rh', modulosPermitidos: {} })).toBe(false);
    expect(podeCriarTarefaFoto({ role: 'rh', modulosPermitidos: { tarefas: true } })).toBe(true);
    expect(podeCriarTarefaFoto({ role: 'comprador' })).toBe(false);

    const db = fakeDb();
    const { args, respostas } = deps(db, {
      user: { nome: 'Rita', email: 'rita@x.com', role: 'rh', modulosPermitidos: {} }
    });
    await processarFotoObra(args);
    expect(respostas[0]).not.toContain('Criar tarefa nova');
    expect(respostas[0]).toContain('4) 🖼️ Galeria da obra Timbumba');
  });
});

describe('menu e fiação da lista de destinos', () => {
  it('menu anuncia destinos por número, sem código de tarefa', () => {
    const menu = montarMenuBot({ papelRole: 'encarregado' });
    expect(menu).toContain('Eu mostro os destinos: tarefa, nova ou galeria');
    expect(menu).toContain('Responda só o número do destino');
    expect(menu).not.toContain('TF012');
    expect(menu).not.toMatch(/código da tarefa/i);
  });

  it('index resolve o destino antes de CONFIRMAR/CONCLUIR', () => {
    expect(indexSrc).toContain('resolverDestinoFotoPendente({ db, tenantId, from, txt })');
    expect(indexSrc.indexOf('resolverDestinoFotoPendente({ db, tenantId, from, txt })'))
      .toBeLessThan(indexSrc.indexOf('detectarAcaoPendente(txt)'));
    expect(indexSrc).toContain('destinoEscolhido: destinoFoto.dados.destinoEscolhido');
  });
});
