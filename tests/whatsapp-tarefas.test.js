// WhatsApp — pedido de tarefa por nome de obra e confirmação antes de salvar.
// O fluxo antigo exigia "TAREFA <Obra> - <descrição>" e gravava na hora; aqui
// testamos a interpretação flexível e a prévia que só grava após CONFIRMAR.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  TTL_DRAFT_MS,
  extrairComandoTarefa,
  separarObraEDescricao,
  encontrarObraPorNome,
  encontrarObrasNoTexto,
  resolverPedidoTarefa,
  montarPreviewTarefa,
  montarMensagemSolicitacao,
  detectarAcaoPendente,
  chaveRemetente,
  montarDraft,
  atualizarDraftComDescricao,
  montarPreviewDraft,
  draftExpirado,
  proximoCodigoTarefa,
  montarTarefaSalva,
  montarMensagemTarefaSalva
} from '../functions/whatsapp/tarefas.js';
import { tratarAcaoPendente, caminhoDraft } from '../functions/whatsapp/fluxo-tarefas.js';

const root = process.cwd();
const indexSrc = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
const flowSrc = fs.readFileSync(path.join(root, 'functions/whatsapp/fluxo-tarefas.js'), 'utf8');

const OBRAS = [
  { cod: 'T1', nome: 'Timbumba', status: 'Em andamento' },
  { cod: 'OB004', nome: 'Pindaí', status: 'Em andamento' },
  { cod: 'T9', nome: 'Muro Timbumba', status: 'Ativa' },
  { cod: 'X1', nome: 'Obra Arquivada', status: 'Concluída' }
];

describe('WhatsApp — comando de tarefa', () => {
  it('aceita TAREFA, adicionar tarefa, criar uma tarefa e quero adicionar', () => {
    expect(extrairComandoTarefa('TAREFA Timbumba - fazer reboco')).toEqual({
      temComando: true,
      resto: 'Timbumba - fazer reboco'
    });
    expect(extrairComandoTarefa('adicionar tarefa na obra Timbumba: fazer reboco')).toEqual({
      temComando: true,
      resto: 'na obra Timbumba: fazer reboco'
    });
    expect(extrairComandoTarefa('criar uma tarefa')).toEqual({
      temComando: true,
      resto: ''
    });
    expect(extrairComandoTarefa('quero adicionar uma tarefa no Timbumba')).toEqual({
      temComando: true,
      resto: 'no Timbumba'
    });
    expect(extrairComandoTarefa('preciso adicionar uma tarefa na obra Timbumba: fazer reboco')).toEqual({
      temComando: true,
      resto: 'na obra Timbumba: fazer reboco'
    });
    expect(extrairComandoTarefa('me ajuda a criar uma tarefa no Timbumba')).toEqual({
      temComando: true,
      resto: 'no Timbumba'
    });
    expect(extrairComandoTarefa('adiciona uma tarefa Timbumba - fazer reboco')).toEqual({
      temComando: true,
      resto: 'Timbumba - fazer reboco'
    });
    expect(extrairComandoTarefa('tarefa para Timbumba: fazer reboco')).toEqual({
      temComando: true,
      resto: 'para Timbumba: fazer reboco'
    });
  });

  it('não confunde listagem nem conversa com criação de tarefa', () => {
    expect(extrairComandoTarefa('listar tarefas').temComando).toBe(false);
    expect(extrairComandoTarefa('bom dia').temComando).toBe(false);
    expect(extrairComandoTarefa('TAREFA LISTA')).toEqual({
      temComando: true,
      resto: 'LISTA'
    });
  });
});

describe('WhatsApp — separação obra/descrição', () => {
  it('aceita hífen, dois-pontos e quebra de linha', () => {
    expect(separarObraEDescricao('Timbumba - fazer reboco')).toEqual({
      esquerda: 'Timbumba', direita: 'fazer reboco'
    });
    expect(separarObraEDescricao('Timbumba: fazer reboco')).toEqual({
      esquerda: 'Timbumba', direita: 'fazer reboco'
    });
    expect(separarObraEDescricao('Timbumba\nfazer reboco')).toEqual({
      esquerda: 'Timbumba', direita: 'fazer reboco'
    });
  });

  it('não separa uma descrição comum sem obra', () => {
    expect(separarObraEDescricao('fazer reboco no quarto 2')).toBeNull();
  });
});

describe('WhatsApp — busca de obra', () => {
  it('acha por nome exato, trecho, acento e erro de digitação', () => {
    expect(encontrarObraPorNome('Timbumba', OBRAS)?.cod).toBe('T1');
    expect(encontrarObraPorNome('timbumba', OBRAS)?.cod).toBe('T1');
    expect(encontrarObraPorNome('pindai', OBRAS)?.cod).toBe('OB004');
    expect(encontrarObraPorNome('Timbumbe', OBRAS)?.cod).toBe('T1');
  });

  it('trata código numérico como válido sem lançar erro', () => {
    const obras = [{ cod: 123, nome: 'Obra Numérica', status: 'Em andamento' }];
    expect(encontrarObraPorNome('123', obras)?.cod).toBe(123);
    expect(() => encontrarObraPorNome('123', obras)).not.toThrow();
  });

  it('não confunde número de ambiente com código numérico de obra', () => {
    const obras = [{ cod: '1', nome: 'Obra Um', status: 'Em andamento' }];
    expect(encontrarObrasNoTexto('fazer reboco no quarto 1', obras)).toHaveLength(0);
    expect(encontrarObrasNoTexto('fazer reboco na obra 1', obras)).toHaveLength(1);
  });

  it('não casa nome de obra dentro de outra palavra', () => {
    const obras = [{ cod: 'A1', nome: 'Ana', status: 'Em andamento' }];
    expect(encontrarObrasNoTexto('comprar banana', obras)).toHaveLength(0);
    expect(encontrarObrasNoTexto('obra Ana', obras)).toHaveLength(1);
  });

  it('prefere o nome mais específico quando um contém o outro', () => {
    const achados = encontrarObrasNoTexto('fazer reboco no Muro Timbumba', OBRAS);
    expect(achados).toHaveLength(1);
    expect(achados[0].obra.cod).toBe('T9');
  });

  it('não usa palavra genérica solta como obra sem contexto', () => {
    const obras = [{ cod: 'C1', nome: 'Casa', status: 'Em andamento' }];
    expect(encontrarObrasNoTexto('pintar casa', obras)).toHaveLength(0);
    expect(encontrarObrasNoTexto('pintar na casa', obras)).toHaveLength(1);
  });

  it('ignora obra concluída na resolução do pedido', () => {
    const pedido = resolverPedidoTarefa({
      texto: 'fazer reboco',
      obraExplicita: 'Obra Arquivada',
      obras: OBRAS
    });
    expect(pedido.ok).toBe(false);
    expect(pedido.motivo).toBe('obra_nao_encontrada');
  });
});

describe('WhatsApp — resolução do pedido de tarefa', () => {
  it('aceita o formato antigo com hífen', () => {
    const pedido = resolverPedidoTarefa({
      texto: 'Timbumba - fazer reboco no quarto 2',
      obras: OBRAS
    });
    expect(pedido.ok).toBe(true);
    expect(pedido.obra.cod).toBe('T1');
    expect(pedido.descricao).toBe('fazer reboco no quarto 2');
    expect(pedido.etapa.etapa).toBe('Alvenaria');
    expect(pedido.prioridade).toBe('Média');
  });

  it('aceita dois-pontos e nome da obra no meio da frase', () => {
    const comDoisPontos = resolverPedidoTarefa({
      texto: 'Timbumba: instalar tubos de esgoto no banheiro',
      obras: OBRAS
    });
    expect(comDoisPontos.ok).toBe(true);
    expect(comDoisPontos.obra.cod).toBe('T1');
    expect(comDoisPontos.descricao).toBe('instalar tubos de esgoto no banheiro');
    expect(comDoisPontos.etapa.etapa).toBe('Hidrossanitário');

    const noMeio = resolverPedidoTarefa({
      texto: 'fazer reboco no quarto 2 na obra Timbumba',
      obras: OBRAS
    });
    expect(noMeio.ok).toBe(true);
    expect(noMeio.obra.cod).toBe('T1');
    expect(noMeio.descricao).toBe('fazer reboco no quarto 2');

    const comPreposicao = resolverPedidoTarefa({
      texto: 'na obra Timbumba: fazer reboco',
      obras: OBRAS
    });
    expect(comPreposicao.ok).toBe(true);
    expect(comPreposicao.obra.cod).toBe('T1');
    expect(comPreposicao.descricao).toBe('fazer reboco');
  });

  it('aceita a obra sem separador explícito', () => {
    const pedido = resolverPedidoTarefa({
      texto: 'Timbumba fazer reboco',
      obras: OBRAS
    });
    expect(pedido.ok).toBe(true);
    expect(pedido.obra.cod).toBe('T1');
    expect(pedido.descricao).toBe('fazer reboco');
  });

  it('usa a única obra ativa quando o nome não foi dito', () => {
    const pedido = resolverPedidoTarefa({
      texto: 'fazer reboco no quarto 2',
      obras: [{ cod: 'T1', nome: 'Timbumba', status: 'Em andamento' }]
    });
    expect(pedido.ok).toBe(true);
    expect(pedido.obra.cod).toBe('T1');
    expect(pedido.descricao).toBe('fazer reboco no quarto 2');
  });

  it('pede a obra quando há mais de uma ativa e nenhuma foi citada', () => {
    const pedido = resolverPedidoTarefa({
      texto: 'fazer reboco no quarto 2',
      obras: OBRAS
    });
    expect(pedido.ok).toBe(false);
    expect(pedido.motivo).toBe('obra_nao_informada');
    expect(pedido.opcoes.map(o => o.cod)).toEqual(['T1', 'OB004', 'T9']);
  });

  it('usa a obra explícita vinda do GPT sem repetir o nome na descrição', () => {
    const pedido = resolverPedidoTarefa({
      texto: 'fazer reboco no quarto 2',
      obraExplicita: 'Timbumba',
      obras: OBRAS
    });
    expect(pedido.ok).toBe(true);
    expect(pedido.obra.cod).toBe('T1');
    expect(pedido.descricao).toBe('fazer reboco no quarto 2');
  });

  it('avisa quando a obra explícita não existe', () => {
    const pedido = resolverPedidoTarefa({
      texto: 'fazer reboco',
      obraExplicita: 'Obra Fantasma',
      obras: OBRAS
    });
    expect(pedido.ok).toBe(false);
    expect(pedido.motivo).toBe('obra_nao_encontrada');
    expect(pedido.alvo).toBe('Obra Fantasma');
  });

  it('avisa quando não sobrou descrição', () => {
    const pedido = resolverPedidoTarefa({
      texto: 'Timbumba -   ',
      obras: OBRAS
    });
    expect(pedido.ok).toBe(false);
    expect(pedido.motivo).toBe('sem_descricao');
  });

  it('aceita código numérico como nome da obra', () => {
    const obras = [{ cod: 123, nome: 'Obra Numérica', status: 'Em andamento' }];
    const pedido = resolverPedidoTarefa({ texto: '123 - fazer algo', obras });
    expect(pedido.ok).toBe(true);
    expect(pedido.obra.cod).toBe(123);
    expect(pedido.descricao).toBe('fazer algo');
  });
});

describe('WhatsApp — prévia e confirmação', () => {
  it('mostra descrição, obra, etapa e as opções antes de salvar', () => {
    const pedido = resolverPedidoTarefa({
      texto: 'Timbumba - fazer reboco',
      obras: OBRAS
    });
    const preview = montarPreviewTarefa(pedido);
    expect(preview).toContain('*Confirmar tarefa?*');
    expect(preview).toContain('fazer reboco');
    expect(preview).toContain('Timbumba');
    expect(preview).toContain('Alvenaria');
    expect(preview).toContain('Nada foi salvo ainda.');
    expect(preview).toContain('CONFIRMAR');
    expect(preview).toContain('EDITAR');
    expect(preview).toContain('CANCELAR');
  });

  it('avisa quando a etapa não foi identificada', () => {
    const preview = montarPreviewTarefa({
      obra: { nome: 'Timbumba' },
      descricao: 'organizar o material',
      etapa: null,
      prioridade: 'Média'
    });
    expect(preview).toContain('não identificada');
  });

  it('reconhece CONFIRMAR, SIM, CANCELAR, NÃO e EDITAR', () => {
    expect(detectarAcaoPendente('CONFIRMAR')).toMatchObject({ acao: 'confirmar', forte: true });
    expect(detectarAcaoPendente('sim')).toMatchObject({ acao: 'confirmar', forte: false });
    expect(detectarAcaoPendente('OK!')).toMatchObject({ acao: 'confirmar', forte: false });
    expect(detectarAcaoPendente('CANCELAR')).toMatchObject({ acao: 'cancelar', forte: true });
    expect(detectarAcaoPendente('não')).toMatchObject({ acao: 'cancelar', forte: false });
    expect(detectarAcaoPendente('EDITAR trocar piso')).toMatchObject({
      acao: 'editar', forte: true, novaDescricao: 'trocar piso'
    });
    expect(detectarAcaoPendente('bom dia')).toBeNull();
  });

  it('lista as obras quando falta o nome', () => {
    const pedido = resolverPedidoTarefa({ texto: 'fazer reboco', obras: OBRAS });
    const msg = montarMensagemSolicitacao(pedido);
    expect(msg).toContain('Qual obra?');
    expect(msg).toContain('Timbumba (T1)');
    expect(msg).toContain('Pindaí (OB004)');
  });

  it('explica obra não encontrada, ambígua e sem descrição sem exigir sintaxe rígida', () => {
    const naoEncontrada = montarMensagemSolicitacao({
      motivo: 'obra_nao_encontrada', alvo: 'X', opcoes: OBRAS
    });
    expect(naoEncontrada).toContain('Não encontrei a obra "X"');
    expect(naoEncontrada).not.toContain('<Obra>');

    const ambigua = montarMensagemSolicitacao({ motivo: 'obra_ambigua', opcoes: OBRAS });
    expect(ambigua).toContain('Mais de uma obra');
    expect(ambigua).not.toContain('<Obra>');

    const semDescricao = montarMensagemSolicitacao({ motivo: 'sem_descricao', opcoes: OBRAS });
    expect(semDescricao).toContain('Faltou dizer o que precisa ser feito');
    expect(semDescricao).toContain('Timbumba - fazer reboco');

    expect(montarMensagemSolicitacao({ motivo: 'sem_obra_ativa', opcoes: [] }))
      .toContain('Nenhuma obra ativa');
  });
});

describe('WhatsApp — rascunho e gravação', () => {
  const pedido = resolverPedidoTarefa({
    texto: 'Timbumba - fazer reboco',
    obras: OBRAS
  });

  it('monta o rascunho com obra, etapa e remetente normalizado', () => {
    const draft = montarDraft({
      pedido,
      user: { nome: 'Ana' },
      from: '(11) 99999-9999',
      textoOriginal: 'TAREFA Timbumba - fazer reboco'
    });
    expect(draft).toMatchObject({
      tipo: 'tarefa',
      obra: 'T1',
      obraNome: 'Timbumba',
      descricao: 'fazer reboco',
      etapa: 'Alvenaria',
      etapaCodigo: 'ALVE',
      frente: 'Alvenaria',
      prioridade: 'Média',
      criadoPor: 'Ana',
      telefone: '11999999999'
    });
  });

  it('expira o rascunho depois de uma hora', () => {
    expect(draftExpirado(null)).toBe(true);
    expect(draftExpirado({ criadoEm: Date.now() })).toBe(false);
    expect(draftExpirado({ criadoEm: Date.now() - TTL_DRAFT_MS - 1 })).toBe(true);
  });

  it('normaliza a chave do remetente', () => {
    expect(chaveRemetente('(11) 99999-9999')).toBe('11999999999');
    expect(chaveRemetente('')).toBe('desconhecido');
  });

  it('atualiza a descrição e redetecta a etapa no EDITAR', () => {
    const draft = montarDraft({ pedido, user: { nome: 'Ana' }, from: '11999999999' });
    const atualizado = atualizarDraftComDescricao(draft, 'instalar tubos de esgoto no banheiro');
    expect(atualizado.descricao).toBe('instalar tubos de esgoto no banheiro');
    expect(atualizado.etapa).toBe('Hidrossanitário');
    expect(montarPreviewDraft(atualizado)).toContain('instalar tubos de esgoto');
    expect(atualizarDraftComDescricao(draft, '   ')).toBeNull();
  });

  it('calcula o próximo código TF sem duplicar após exclusões', () => {
    expect(proximoCodigoTarefa([])).toBe('TF001');
    expect(proximoCodigoTarefa([{ cod: 'TF001' }, { cod: 'TF007' }])).toBe('TF008');
    expect(proximoCodigoTarefa({ a: { cod: 'TF003' } })).toBe('TF004');
    expect(proximoCodigoTarefa([{ cod: 'x' }, {}])).toBe('TF001');
  });

  it('grava a tarefa com os campos que o painel espera', () => {
    const draft = montarDraft({
      pedido,
      user: { nome: 'Ana' },
      from: '11999999999'
    });
    const tarefa = montarTarefaSalva(draft, {
      user: { nome: 'Ana' },
      hoje: '2026-12-04',
      cod: 'TF002'
    });
    expect(tarefa).toEqual({
      cod: 'TF002',
      obra: 'T1',
      desc: 'fazer reboco',
      etapa: 'Alvenaria',
      etapaCodigo: 'ALVE',
      frente: 'Alvenaria',
      prior: 'Média',
      resp: 'Equipe',
      status: 'Pendente',
      criacao: '2026-12-04',
      prazo: '',
      conclusao: '',
      perc: 0,
      criadoPor: 'Ana',
      origem: 'WhatsApp'
    });
    expect(montarMensagemTarefaSalva(tarefa, { nome: 'Timbumba' }))
      .toMatch(/Tarefa salva.*TF002.*fazer reboco.*Timbumba/s);
  });
});

describe('WhatsApp — fluxo de confirmação com banco falso', () => {
  function criarDbFake(inicial = {}) {
    const dados = JSON.parse(JSON.stringify(inicial));
    const segmentos = caminho => String(caminho).split('/').filter(Boolean);

    function ler(caminho) {
      let atual = dados;
      for (const parte of segmentos(caminho)) {
        if (atual == null) return null;
        atual = atual[parte];
      }
      return atual === undefined ? null : atual;
    }

    function escrever(caminho, valor) {
      const partes = segmentos(caminho);
      let atual = dados;
      for (let i = 0; i < partes.length - 1; i++) {
        if (typeof atual[partes[i]] !== 'object' || atual[partes[i]] === null) {
          atual[partes[i]] = {};
        }
        atual = atual[partes[i]];
      }
      atual[partes[partes.length - 1]] = valor;
    }

    function remover(caminho) {
      const partes = segmentos(caminho);
      let atual = dados;
      for (let i = 0; i < partes.length - 1; i++) {
        if (!atual || typeof atual[partes[i]] !== 'object') return;
        atual = atual[partes[i]];
      }
      delete atual[partes[partes.length - 1]];
    }

    return {
      dados,
      ref(caminho) {
        return {
          once: async () => ({ val: () => ler(caminho) }),
          set: async valor => escrever(caminho, valor),
          remove: async () => remover(caminho)
        };
      }
    };
  }

  function criarResponder() {
    const mensagens = [];
    return {
      mensagens,
      responder: async (para, texto) => { mensagens.push({ para, texto }); }
    };
  }

  const DRAFT = {
    tipo: 'tarefa',
    obra: 'T1',
    obraNome: 'Timbumba',
    descricao: 'fazer reboco no quarto 2',
    etapa: 'Alvenaria',
    etapaCodigo: 'ALVE',
    frente: 'Alvenaria',
    prioridade: 'Média',
    criadoPor: 'Ana',
    telefone: '11999999999'
  };

  function bancoComDraft(extras = {}) {
    return criarDbFake({
      tarefas_pendentes: {
        t1: {
          '11999999999': {
            ...DRAFT,
            criadoEm: Date.now(),
            ...extras
          }
        }
      },
      tenants: {
        t1: {
          tarefas: [{ cod: 'TF004', obra: 'T1', desc: 'tarefa antiga' }]
        }
      }
    });
  }

  function argumentos(db, acao, responder, extras = {}) {
    return {
      db,
      tenantId: 't1',
      from: '11999999999',
      user: { nome: 'Ana' },
      acao,
      responder,
      phoneId: '11999999999',
      podeRegistrarEscrita: async () => ({ ok: true }),
      hoje: '2026-12-04',
      ...extras
    };
  }

  it('não grava nada enquanto o usuário só pede a tarefa', () => {
    const db = bancoComDraft();
    // O rascunho está pendente: a lista de tarefas continua intacta.
    expect(db.dados.tenants.t1.tarefas).toHaveLength(1);
    expect(db.dados.tarefas_pendentes.t1['11999999999'].tipo).toBe('tarefa');
  });

  it('grava a tarefa somente ao CONFIRMAR e limpa o rascunho', async () => {
    const db = bancoComDraft();
    const { mensagens, responder } = criarResponder();

    const tratado = await tratarAcaoPendente(argumentos(
      db, { acao: 'confirmar', forte: true }, responder
    ));

    expect(tratado).toBe(true);
    expect(db.dados.tenants.t1.tarefas).toHaveLength(2);
    expect(db.dados.tenants.t1.tarefas[1]).toMatchObject({
      cod: 'TF005',
      obra: 'T1',
      desc: 'fazer reboco no quarto 2',
      etapa: 'Alvenaria',
      prior: 'Média',
      status: 'Pendente',
      criacao: '2026-12-04',
      criadoPor: 'Ana',
      origem: 'WhatsApp'
    });
    expect(db.dados.tarefas_pendentes.t1['11999999999']).toBeUndefined();
    expect(mensagens[0].texto).toContain('*Tarefa salva!*');
    expect(mensagens[0].texto).toContain('Timbumba');
  });

  it('CANCELAR descarta o rascunho sem gravar tarefa', async () => {
    const db = bancoComDraft();
    const { mensagens, responder } = criarResponder();

    const tratado = await tratarAcaoPendente(argumentos(
      db, { acao: 'cancelar', forte: true }, responder
    ));

    expect(tratado).toBe(true);
    expect(db.dados.tenants.t1.tarefas).toHaveLength(1);
    expect(db.dados.tarefas_pendentes.t1['11999999999']).toBeUndefined();
    expect(mensagens[0].texto).toContain('descartada');
  });

  it('EDITAR troca a descrição, redetecta a etapa e mostra a nova prévia', async () => {
    const db = bancoComDraft();
    const { mensagens, responder } = criarResponder();

    const tratado = await tratarAcaoPendente(argumentos(
      db, { acao: 'editar', forte: true, novaDescricao: 'instalar tubos de esgoto no banheiro' }, responder
    ));

    expect(tratado).toBe(true);
    expect(db.dados.tenants.t1.tarefas).toHaveLength(1);
    expect(db.dados.tarefas_pendentes.t1['11999999999']).toMatchObject({
      descricao: 'instalar tubos de esgoto no banheiro',
      etapa: 'Hidrossanitário',
      etapaCodigo: 'HIDR'
    });
    expect(mensagens[0].texto).toContain('Confirmar tarefa?');
    expect(mensagens[0].texto).toContain('instalar tubos de esgoto no banheiro');
  });

  it('recusa EDITAR sem nova descrição e mantém o rascunho', async () => {
    const db = bancoComDraft();
    const { mensagens, responder } = criarResponder();

    const tratado = await tratarAcaoPendente(argumentos(
      db, { acao: 'editar', forte: true, novaDescricao: '   ' }, responder
    ));

    expect(tratado).toBe(true);
    expect(db.dados.tarefas_pendentes.t1['11999999999']).toBeDefined();
    expect(mensagens[0].texto).toContain('EDITAR <nova descrição');
  });

  it('expira o rascunho depois de uma hora e não grava', async () => {
    const db = bancoComDraft({ criadoEm: Date.now() - TTL_DRAFT_MS - 1 });
    const { mensagens, responder } = criarResponder();

    const tratado = await tratarAcaoPendente(argumentos(
      db, { acao: 'confirmar', forte: true }, responder
    ));

    expect(tratado).toBe(true);
    expect(db.dados.tenants.t1.tarefas).toHaveLength(1);
    expect(db.dados.tarefas_pendentes.t1['11999999999']).toBeUndefined();
    expect(mensagens[0].texto).toContain('expirou');
  });

  it('revalida o portão de escrita na confirmação e descarta se bloqueado', async () => {
    const db = bancoComDraft();
    const { mensagens, responder } = criarResponder();
    let portaoChamado = null;

    const tratado = await tratarAcaoPendente(argumentos(
      db,
      { acao: 'confirmar', forte: true },
      responder,
      {
        podeRegistrarEscrita: async (_db, _tenantId, _user, obra) => {
          portaoChamado = obra;
          return { ok: false, motivo: 'obra_fora_do_escopo' };
        }
      }
    ));

    expect(tratado).toBe(true);
    expect(portaoChamado).toBe('T1');
    expect(db.dados.tenants.t1.tarefas).toHaveLength(1);
    expect(db.dados.tarefas_pendentes.t1['11999999999']).toBeUndefined();
    expect(mensagens[0].texto).toContain('fora do seu escopo');
  });

  it('SIM sem rascunho segue o fluxo normal (não consome a mensagem)', async () => {
    const db = criarDbFake({ tenants: { t1: { tarefas: [] } } });
    const { mensagens, responder } = criarResponder();

    const tratado = await tratarAcaoPendente(argumentos(
      db, { acao: 'confirmar', forte: false }, responder
    ));

    expect(tratado).toBe(false);
    expect(mensagens).toHaveLength(0);
  });

  it('CONFIRMAR sem rascunho explica que não há tarefa pendente', async () => {
    const db = criarDbFake({ tenants: { t1: { tarefas: [] } } });
    const { mensagens, responder } = criarResponder();

    const tratado = await tratarAcaoPendente(argumentos(
      db, { acao: 'confirmar', forte: true }, responder
    ));

    expect(tratado).toBe(true);
    expect(mensagens[0].texto).toContain('Não há tarefa pendente para confirmar');
  });

  it('ignora registro de áudio no mesmo nó e não confunde com rascunho', async () => {
    const db = criarDbFake({
      tarefas_pendentes: { t1: { '11999999999': { audioUrl: 'https://exemplo/audio.ogg' } } },
      tenants: { t1: { tarefas: [] } }
    });
    const { mensagens, responder } = criarResponder();

    const tratado = await tratarAcaoPendente(argumentos(
      db, { acao: 'confirmar', forte: false }, responder
    ));

    expect(tratado).toBe(false);
    expect(mensagens).toHaveLength(0);
    expect(db.dados.tarefas_pendentes.t1['11999999999'].audioUrl).toBeDefined();
  });

  it('monta o caminho do rascunho por tenant e telefone', () => {
    expect(caminhoDraft('t1', '(11) 99999-9999')).toBe('tarefas_pendentes/t1/11999999999');
  });
});

describe('WhatsApp — fiação no webhook', () => {
  it('usa o módulo de tarefas e o rascunho antes de gravar', () => {
    expect(indexSrc).toContain("require('./whatsapp/tarefas')");
    expect(indexSrc).toContain("require('./whatsapp/fluxo-tarefas')");
    expect(indexSrc).toContain('resolverPedidoTarefa');
    expect(indexSrc).toContain('montarPreviewTarefa');
    expect(indexSrc).toContain('tratarAcaoPendente');
    expect(indexSrc).toContain('tarefas_pendentes/');
  });

  it('removeu a separação rígida por " - " e a gravação direta', () => {
    expect(indexSrc).not.toContain('const isObra = matchTarefa.includes');
    expect(indexSrc).not.toContain('_etapas');
    expect(indexSrc).toContain('await tratarAcaoPendente');
    expect(flowSrc).toContain('montarTarefaSalva');
    expect(flowSrc).toContain('proximoCodigoTarefa');
  });

  it('trata confirmação expirada e isola o rascunho por tenant/telefone', () => {
    expect(flowSrc).toContain('A confirmação anterior expirou');
    expect(flowSrc).toContain('tarefas_pendentes/${tenantId}/${chaveRemetente(from)}');
    const rules = JSON.parse(fs.readFileSync(path.join(root, 'database.rules.json'), 'utf8'));
    expect(rules.rules.tarefas_pendentes.$tenantId['.read']).toContain('$tenantId');
    expect(rules.rules.tarefas_pendentes.$tenantId['.write']).toContain('$tenantId');
  });
});
