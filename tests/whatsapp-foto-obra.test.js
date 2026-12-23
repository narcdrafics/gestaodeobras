// Fase 1 foto de obra pelo WhatsApp (23/12/2026): foto+legenda do
// encarregado/engenheiro vira fotos_obra na galeria. Desde a fase 2 o
// desfoque de rostos vem ligado por padrão — aqui ele é mockado.
// Mock total — nenhuma mensagem real, nenhum download real.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  processarFotoObra,
  resolverDestinoFotoPendente,
  identificarObraNaLegenda,
  extensaoFotoPorMime,
  LIMITE_FOTO,
  COTA_FOTOS_DIA
} = require('../functions/whatsapp/foto-obra.js');
const { extrairMensagem } = require('../functions/whatsapp_auth.js');
const { resolverEscolhaObra } = require('../functions/whatsapp/obra-pendente.js');

const root = process.cwd();
const indexSrc = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
const appCore = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');
const dataCore = fs.readFileSync(path.join(root, 'public/js/data_core.js'), 'utf8');
const fotosHtml = fs.readFileSync(path.join(root, 'public/pages/fotos.html'), 'utf8');

const OBRAS = [
  { cod: 'OB1', nome: 'Timbumba', status: 'ativa' },
  { cod: 'OB2', nome: 'Fachada do Galpão', status: 'em andamento' },
  { cod: 'OB3', nome: 'Obra Encerrada', status: 'concluida' }
];

function fakeDb(obras = OBRAS, extra = {}) {
  const store = { 'tenants/T1/obras': obras, ...extra };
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
  return {
    respostas,
    args: {
      db,
      tenantId: 'T1',
      user: { nome: 'Carlos', email: 'carlos@x.com', role: 'encarregado' },
      from: '5598992151908',
      imagem: { id: 'media1', legenda: 'reboco pronto na Timbumba', mimeType: 'image/jpeg' },
      responder: async (para, texto) => { respostas.push(texto); },
      podeRegistrarEscrita: async () => ({ ok: true }),
      baixarFoto: async () => ({ bytes: Buffer.from([1, 2, 3]), contentType: 'image/jpeg' }),
      // Desfoque ligado por padrão: mock devolve bytes diferentes do
      // original para provar que o original nunca é o que se salva.
      processarDesfoque: async ({ bytes }) => ({
        bytes: Buffer.from([9, 9, 9]), contentType: 'image/jpeg', rostosBorrados: 1
      }),
      salvarFoto: async () => 'https://storage.example/foto.jpg',
      consumirCota: async () => {},
      agora: Date.UTC(2026, 11, 23, 12, 0, 0),
      ...overrides
    }
  };
}

describe('extrairMensagem: imagem + legenda', () => {
  it('extrai id, caption e mime da foto', () => {
    const msg = extrairMensagem({
      object: 'whatsapp_business_account',
      entry: [{
        id: 'waba1',
        changes: [{
          value: {
            metadata: { phone_number_id: '123' },
            messages: [{
              from: '5598992151908', id: 'wamid.1', type: 'image',
              image: { id: 'media9', caption: 'reboco na Timbumba', mime_type: 'image/jpeg' }
            }]
          }
        }]
      }]
    });
    expect(msg.imagem).toEqual({ id: 'media9', legenda: 'reboco na Timbumba', mimeType: 'image/jpeg' });
    expect(msg.texto).toBe('');
  });

  it('mensagem de texto segue sem imagem', () => {
    const msg = extrairMensagem({
      object: 'whatsapp_business_account',
      entry: [{ id: 'w', changes: [{ value: { messages: [{ from: '5598', id: 'm', text: { body: 'oi' } }] } }] }]
    });
    expect(msg.imagem).toBeNull();
  });
});

describe('identificarObraNaLegenda', () => {
  it('casa nome completo e código exato; empate/sem citação devolve null', () => {
    expect(identificarObraNaLegenda('reboco na timbumba', OBRAS).cod).toBe('OB1');
    expect(identificarObraNaLegenda('OB2 fachada pronta', OBRAS).cod).toBe('OB2');
    expect(identificarObraNaLegenda('foto do reboco', OBRAS)).toBeNull();
    expect(identificarObraNaLegenda('', OBRAS)).toBeNull();
  });
});

describe('processarFotoObra', () => {
  it('legenda identifica a obra: lista destinos e, escolhida a galeria, grava e confirma', async () => {
    const db = fakeDb();
    const { args, respostas } = deps(db);
    const lista = await processarFotoObra(args);
    expect(lista).toMatchObject({ ok: false, motivo: 'aguardando_destino' });
    expect(respostas[0]).toContain('Galeria da obra Timbumba');
    const resolvido = await resolverDestinoFotoPendente({
      db, tenantId: 'T1', from: '5598992151908', txt: '2', agora: args.agora
    });
    const r = await processarFotoObra({
      ...args,
      imagem: resolvido.dados.foto,
      obraEscolhida: resolvido.dados.obra.cod,
      destinoEscolhido: resolvido.dados.destinoEscolhido
    });
    expect(r.ok).toBe(true);
    expect(db.pushed).toHaveLength(1);
    expect(db.pushed[0].caminho).toBe('tenants/T1/fotos_obra');
    expect(db.pushed[0].valor).toMatchObject({
      obra: 'OB1', obraNome: 'Timbumba', legenda: 'reboco pronto na Timbumba',
      url: 'https://storage.example/foto.jpg', origem: 'whatsapp',
      autorNome: 'Carlos', autorPapel: 'encarregado', data: '2026-12-23',
      desfoqueRostosAtivo: true, rostosBorrados: 1
    });
    expect(respostas.at(-1)).toContain('Foto registrada na obra *Timbumba*');
    expect(respostas.at(-1)).toContain('Rostos borrados: 1');
  });

  it('sem obra na legenda e várias ativas: pergunta e não grava', async () => {
    const db = fakeDb();
    const { args, respostas } = deps(db, {
      imagem: { id: 'media1', legenda: 'reboco pronto', mimeType: 'image/jpeg' }
    });
    const r = await processarFotoObra(args);
    expect(r).toMatchObject({ ok: false, motivo: 'aguardando_obra' });
    expect(db.pushed).toHaveLength(0);
    expect(respostas[0]).toContain('Em qual delas?');
    // Pendência guarda a foto para a retomada.
    const pend = Object.values(db.store).find(v => v && v.tipo === 'escolher_obra');
    expect(pend.dados).toMatchObject({ intencao: 'foto_obra', foto: { id: 'media1' } });
  });

  it('retomada: resposta com número resolve a obra da foto pendente', async () => {
    const db = fakeDb();
    const { args } = deps(db, {
      imagem: { id: 'media1', legenda: 'reboco pronto', mimeType: 'image/jpeg' }
    });
    await processarFotoObra(args);
    const resolvido = await resolverEscolhaObra({
      db, tenantId: 'T1', from: '5598992151908', txt: '2'
    });
    expect(resolvido.dados.intencao).toBe('foto_obra');
    expect(resolvido.dados.foto.obra_nome).toBe('Fachada do Galpão');

    const { args: args2, respostas } = deps(db, {
      imagem: resolvido.dados.foto,
      obraEscolhida: resolvido.dados.foto.obra_nome
    });
    const lista = await processarFotoObra(args2);
    expect(lista).toMatchObject({ ok: false, motivo: 'aguardando_destino' });
    expect(respostas[0]).toContain('Fachada do Galpão');
    const destino = await resolverDestinoFotoPendente({
      db, tenantId: 'T1', from: '5598992151908', txt: '2', agora: args2.agora
    });
    const r = await processarFotoObra({
      ...args2,
      imagem: destino.dados.foto,
      obraEscolhida: destino.dados.obra.cod,
      destinoEscolhido: destino.dados.destinoEscolhido
    });
    expect(r.ok).toBe(true);
    expect(db.pushed[0].valor.obra).toBe('OB2');
    expect(respostas.at(-1)).toContain('Fachada do Galpão');
  });

  it('uma única obra no escopo: não pergunta a obra, só o destino', async () => {
    const db = fakeDb([OBRAS[0]]);
    const { args, respostas } = deps(db, {
      imagem: { id: 'm', legenda: 'reboco', mimeType: 'image/jpeg' }
    });
    const lista = await processarFotoObra(args);
    expect(lista).toMatchObject({ ok: false, motivo: 'aguardando_destino' });
    expect(respostas[0]).toContain('obra *Timbumba*');
    const destino = await resolverDestinoFotoPendente({
      db, tenantId: 'T1', from: '5598992151908', txt: '2', agora: args.agora
    });
    const r = await processarFotoObra({
      ...args,
      imagem: destino.dados.foto,
      obraEscolhida: destino.dados.obra.cod,
      destinoEscolhido: destino.dados.destinoEscolhido
    });
    expect(r.ok).toBe(true);
    expect(db.pushed[0].valor.obra).toBe('OB1');
  });

  it('escopo de obras: legenda de obra fora do escopo não grava nela', async () => {
    const db = fakeDb();
    const { args } = deps(db, {
      user: { nome: 'Carlos', role: 'encarregado', acessoObras: 'especificas', obrasPermitidas: ['OB2'] },
      imagem: { id: 'm', legenda: 'reboco na Timbumba', mimeType: 'image/jpeg' }
    });
    // Só OB2 está no escopo: é a única candidata, a lista de destinos é
    // dela — nunca da obra citada fora do escopo.
    const lista = await processarFotoObra(args);
    expect(lista).toMatchObject({ ok: false, motivo: 'aguardando_destino' });
    const destino = await resolverDestinoFotoPendente({
      db, tenantId: 'T1', from: '5598992151908', txt: '2', agora: args.agora
    });
    const r = await processarFotoObra({
      ...args,
      imagem: destino.dados.foto,
      obraEscolhida: destino.dados.obra.cod,
      destinoEscolhido: destino.dados.destinoEscolhido
    });
    expect(r.ok).toBe(true);
    expect(db.pushed[0].valor.obra).toBe('OB2');
  });

  it('gate recusa (plano/autoridade): não baixa, não grava', async () => {
    const db = fakeDb();
    let baixou = false;
    const { args, respostas } = deps(db, {
      podeRegistrarEscrita: async () => ({ ok: false, motivo: 'modulo_inativo' }),
      baixarFoto: async () => { baixou = true; return { bytes: Buffer.from([1]), contentType: 'image/jpeg' }; }
    });
    const r = await processarFotoObra(args);
    expect(r).toMatchObject({ ok: false, motivo: 'modulo_inativo' });
    expect(baixou).toBe(false);
    expect(db.pushed).toHaveLength(0);
    expect(respostas[0]).toContain('plano');
  });

  it('cota diária excedida: avisa e não grava', async () => {
    const db = fakeDb();
    const erro = new Error('muitas'); erro.status = 429;
    const { args, respostas } = deps(db, {
      destinoEscolhido: { tipo: 'galeria', obra: 'OB1' },
      consumirCota: async () => { throw erro; }
    });
    const r = await processarFotoObra(args);
    expect(r).toMatchObject({ ok: false, motivo: 'cota_excedida' });
    expect(db.pushed).toHaveLength(0);
    expect(respostas[0]).toContain(String(COTA_FOTOS_DIA));
  });

  it('formato inválido e foto gigante são recusados sem gravar', async () => {
    const db = fakeDb();
    const { args } = deps(db, {
      destinoEscolhido: { tipo: 'galeria', obra: 'OB1' },
      baixarFoto: async () => ({ bytes: Buffer.from([1]), contentType: 'application/pdf' })
    });
    expect((await processarFotoObra(args)).motivo).toBe('formato_invalido');

    const db2 = fakeDb();
    const { args: args2 } = deps(db2, {
      destinoEscolhido: { tipo: 'galeria', obra: 'OB1' },
      baixarFoto: async () => ({ bytes: Buffer.alloc(LIMITE_FOTO + 1), contentType: 'image/jpeg' })
    });
    expect((await processarFotoObra(args2)).motivo).toBe('foto_muito_grande');
    expect(db.pushed).toHaveLength(0);
    expect(db2.pushed).toHaveLength(0);
  });
});

describe('fiação e galeria', () => {
  it('gate do encarregado é só para foto, sem abrir escrita geral', () => {
    expect(indexSrc).toContain("opcoes.fotoObra === true && papel === 'encarregado'");
    expect(indexSrc).toContain('processarFotoObra({');
    expect(indexSrc).toContain('tenants/${tenantId}/evidencias/');
  });

  it('galeria ganha origem WhatsApp e cliente não regrava fotos_obra', () => {
    expect(fotosHtml).toContain('<option value="WhatsApp">WhatsApp</option>');
    expect(appCore).toContain("origem: 'WhatsApp'");
    expect(dataCore).toContain("'fotos_obra'");
    expect(extensaoFotoPorMime('image/jpeg')).toBe('jpg');
    expect(extensaoFotoPorMime('image/gif')).toBe('');
  });
});
