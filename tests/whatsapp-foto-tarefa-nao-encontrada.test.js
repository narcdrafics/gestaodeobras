// Relato do Tony 24/12/2026 19:23: bot respondeu que a tarefa
// ", mudar altura da porta de entrada para 2,15m obra timbumba" não foi
// encontrada ao gravar e a foto não foi anexada, mesmo com a tarefa
// existente. Mock total — nenhuma mensagem real.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  processarFotoObra,
  resolverDestinoFotoPendente,
  montarDestinosFoto
} = require('../functions/whatsapp/foto-obra.js');
const { chaveDescricaoTarefa } = require('../functions/whatsapp/obra-texto.js');
const { concluirPorNumeros, caminhoLista } = require('../functions/whatsapp/lembrete-tarefas.js');

const AGORA = Date.UTC(2026, 11, 24, 22, 23, 0);
const FROM = '5598992151908';
const DESC_RELATO = ', mudar altura da porta de entrada para 2,15m obra timbumba';
const OBRAS = [
  { cod: 'OB001', nome: 'Timbumba', status: 'ativa' },
  { cod: 'OB002', nome: 'Fachada do Galpão', status: 'ativa' }
];

// Fake com semântica de transação do RTDB: a função pode ser chamada
// primeiro com valor local velho/nulo; retornar undefined aborta sem
// rechamada, retornar o valor atual força a rechamada com o servidor.
function fakeDb({ tarefas, transacaoVelha = false }) {
  const store = {
    'tenants/T1/obras': JSON.parse(JSON.stringify(OBRAS)),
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
      if (transacaoVelha && caminho === 'tenants/T1/tarefas') {
        const primeira = fn(null);
        if (primeira === undefined) return { committed: false };
      }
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
  const excluidas = [];
  return {
    respostas,
    excluidas,
    args: {
      db,
      tenantId: 'T1',
      user: { nome: 'Tony', email: 'tony@x.com', role: 'admin' },
      from: FROM,
      imagem: { id: 'media1', legenda: 'porta obra timbumba', mimeType: 'image/jpeg' },
      responder: async (para, texto) => { respostas.push(texto); },
      podeRegistrarEscrita: async () => ({ ok: true }),
      baixarFoto: async () => ({ bytes: Buffer.from([1, 2, 3]), contentType: 'image/jpeg' }),
      processarDesfoque: async () => ({
        bytes: Buffer.from([9, 9, 9]), contentType: 'image/jpeg', rostosBorrados: 0
      }),
      salvarFoto: async () => 'https://storage.example/foto.jpg',
      excluirFoto: async (url) => { excluidas.push(url); },
      consumirCota: async () => {},
      agora: AGORA,
      ...overrides
    }
  };
}

async function enviarEEscolher(db, args, numero) {
  const lista = await processarFotoObra(args);
  const resolvido = await resolverDestinoFotoPendente({
    db, tenantId: 'T1', from: FROM, txt: String(numero), agora: AGORA
  });
  const resultado = await processarFotoObra({
    ...args,
    imagem: resolvido.dados.foto,
    obraEscolhida: resolvido.dados.obra.cod,
    destinoEscolhido: resolvido.dados.destinoEscolhido
  });
  return { lista, resultado };
}

describe('foto em tarefa existente não some ao gravar (relato 24/12)', () => {
  it('chave normalizada: vírgula inicial e sufixo de obra não quebram o casamento', () => {
    expect(chaveDescricaoTarefa(DESC_RELATO, 'Timbumba'))
      .toBe(chaveDescricaoTarefa('Mudar altura da porta de entrada para 2,15m', 'Timbumba'));
    expect(chaveDescricaoTarefa('  , REBOCAR parede obra timbumba', 'Timbumba'))
      .toBe('rebocar parede');
  });

  it('transação chamada primeiro com valor velho/nulo: anexa na tarefa do relato', async () => {
    const tarefas = [{
      cod: '', obra: 'OB001', desc: DESC_RELATO, status: 'Pendente',
      prazo: '', resp: 'Equipe', criacao: '2026-12-24', photos: []
    }];
    const db = fakeDb({ tarefas, transacaoVelha: true });
    const { args, respostas, excluidas } = deps(db);
    const { resultado } = await enviarEEscolher(db, args, 1);

    expect(resultado.ok).toBe(true);
    expect(db.store['tenants/T1/tarefas'][0].photos)
      .toEqual(['https://storage.example/foto.jpg']);
    expect(db.pushed).toHaveLength(0);
    expect(excluidas).toHaveLength(0);
    expect(respostas.at(-1)).toContain('Foto anexada à tarefa');
  });

  it('descrição editada entre lista e escolha (sem vírgula/sufixo) ainda resolve', async () => {
    const tarefas = [{
      cod: '', obra: 'OB001', desc: DESC_RELATO, status: 'Pendente',
      prazo: '2026-12-30', resp: 'Equipe', criacao: '2026-12-24', photos: []
    }];
    const db = fakeDb({ tarefas });
    const { args } = deps(db);
    const lista = await processarFotoObra(args);
    expect(lista.motivo).toBe('aguardando_destino');
    // Edição no app depois da lista: descrição limpa, status e prazo mudam.
    db.store['tenants/T1/tarefas'][0] = {
      ...db.store['tenants/T1/tarefas'][0],
      desc: 'Mudar altura da porta de entrada para 2,15m',
      status: 'Em andamento', prazo: '2027-01-05'
    };
    const resolvido = await resolverDestinoFotoPendente({
      db, tenantId: 'T1', from: FROM, txt: '1', agora: AGORA
    });
    const resultado = await processarFotoObra({
      ...args,
      imagem: resolvido.dados.foto,
      obraEscolhida: resolvido.dados.obra.cod,
      destinoEscolhido: resolvido.dados.destinoEscolhido
    });
    expect(resultado.ok).toBe(true);
    expect(db.store['tenants/T1/tarefas'][0].photos).toHaveLength(1);
  });

  it('código duplicado na obra: descrição normalizada escolhe a tarefa certa', async () => {
    const tarefas = [
      { cod: 'TF010', obra: 'OB001', desc: 'Pintar muro', status: 'Pendente', photos: [] },
      { cod: 'TF010', obra: 'OB001', desc: DESC_RELATO, status: 'Pendente', photos: [] }
    ];
    const { destinos } = montarDestinosFoto({
      tarefas, obra: OBRAS[0], legenda: 'porta', podeCriar: true
    });
    const alvo = destinos.find(d => d.desc === DESC_RELATO);
    const db = fakeDb({ tarefas });
    const { args } = deps(db, {
      obraEscolhida: 'OB001',
      destinoEscolhido: alvo
    });
    const resultado = await processarFotoObra(args);
    expect(resultado.ok).toBe(true);
    expect(db.store['tenants/T1/tarefas'][0].photos).toHaveLength(0);
    expect(db.store['tenants/T1/tarefas'][1].photos).toHaveLength(1);
  });

  it('tarefa some de verdade ao gravar: foto preservada na galeria, nunca apagada', async () => {
    const tarefas = [{
      cod: 'TF011', obra: 'OB001', desc: DESC_RELATO, status: 'Pendente', photos: []
    }];
    const db = fakeDb({ tarefas });
    const { args, respostas, excluidas } = deps(db);
    const lista = await processarFotoObra(args);
    expect(lista.motivo).toBe('aguardando_destino');
    const resolvido = await resolverDestinoFotoPendente({
      db, tenantId: 'T1', from: FROM, txt: '1', agora: AGORA
    });
    // Some depois da conferência, durante o download: o salvarFoto
    // esvazia a lista antes da transação de anexar.
    const resultado = await processarFotoObra({
      ...args,
      imagem: resolvido.dados.foto,
      obraEscolhida: resolvido.dados.obra.cod,
      destinoEscolhido: resolvido.dados.destinoEscolhido,
      salvarFoto: async () => {
        db.store['tenants/T1/tarefas'] = [];
        return 'https://storage.example/foto.jpg';
      }
    });
    expect(resultado).toMatchObject({
      ok: false, motivo: 'tarefa_nao_encontrada', preservadaNaGaleria: true
    });
    expect(db.pushed).toHaveLength(1);
    expect(db.pushed[0].valor).toMatchObject({
      obra: 'OB001', url: 'https://storage.example/foto.jpg'
    });
    expect(excluidas).toHaveLength(0);
    expect(respostas.at(-1)).toContain('guardada na galeria');
  });

  it('destino some antes de baixar: reoferece a lista em vez de descartar', async () => {
    const tarefas = [{
      cod: 'TF011', obra: 'OB001', desc: DESC_RELATO, status: 'Pendente', photos: []
    }];
    const db = fakeDb({ tarefas });
    const { args, respostas } = deps(db);
    await processarFotoObra(args);
    db.store['tenants/T1/tarefas'] = [];
    const resolvido = await resolverDestinoFotoPendente({
      db, tenantId: 'T1', from: FROM, txt: '1', agora: AGORA
    });
    const resultado = await processarFotoObra({
      ...args,
      imagem: resolvido.dados.foto,
      obraEscolhida: resolvido.dados.obra.cod,
      destinoEscolhido: resolvido.dados.destinoEscolhido
    });
    expect(resultado.motivo).toBe('aguardando_destino');
    expect(respostas.at(-1)).toContain('Escolha o destino de novo');
    expect(respostas.at(-1)).toContain('Galeria da obra');
  });
});

describe('concluir por número com o mesmo casamento', () => {
  it('sem código, descrição do relato editada e transação velha: conclui uma vez', async () => {
    const store = {
      tenants: {
        T1: {
          tarefas: [{
            cod: '', obra: 'OB001',
            desc: 'Mudar altura da porta de entrada para 2,15m',
            status: 'Pendente', prazo: '2026-12-20'
          }]
        }
      }
    };
    const listaPath = caminhoLista('T1', FROM);
    const get = (caminho) => caminho.split('/').reduce((o, p) => (o == null ? o : o[p]), store);
    const set = (caminho, v) => {
      const partes = caminho.split('/');
      let o = store;
      for (const p of partes.slice(0, -1)) { o[p] = o[p] || {}; o = o[p]; }
      o[partes.at(-1)] = v;
    };
    set(listaPath, {
      itens: [{ n: 1, cod: '', obra: 'OB001', obraNome: 'Timbumba', desc: DESC_RELATO }],
      expiraEm: AGORA + 3600000
    });
    const db = {
      ref: (caminho) => ({
        once: async () => ({ val: () => get(caminho) ?? null }),
        set: async (v) => set(caminho, v),
        transaction: async (fn) => {
          fn(null); // chamada com valor local velho, como no RTDB
          const novo = fn(get(caminho));
          if (novo !== undefined) set(caminho, novo);
          return { committed: novo !== undefined };
        }
      })
    };
    const msg = await concluirPorNumeros({
      db, tenantId: 'T1', from: FROM,
      user: { nome: 'Tony', role: 'admin' },
      numeros: [1], hoje: '2026-12-24', agora: AGORA,
      podeRegistrarEscrita: async () => ({ ok: true })
    });
    expect(store.tenants.T1.tarefas[0].status).toBe('Concluída');
    expect(msg).toContain('Encerradas');
    expect(msg.match(/Encerradas/g)).toHaveLength(1);
    expect(msg).not.toContain('Não achei');
  });
});
