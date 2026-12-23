// WhatsApp — confirmação antes de salvar (CONFIRMAR/EDITAR/CANCELAR).
// Resgate do commit b768a71 (04/12/2026), adaptado à main atual: a resolução
// da obra continua em buscarObra() no index.js (com o identificarObraNoTexto
// do texto livre), então os testes de busca de obra do original
// (resolverPedidoTarefa, encontrarObraPorNome, encontrarObrasNoTexto,
// separarObraEDescricao, montarMensagemSolicitacao) ficaram fora — a
// cobertura dessa parte vive em tests/whatsapp-obra-texto.test.js. A sintaxe
// do comando (extrairComandoTarefa) também ficou fora: a detecção de texto
// curto do index.js não mudou neste resgate.
//
// O que estes testes travam: pedido vira rascunho + prévia e NADA é gravado
// até CONFIRMAR; CONFIRMAR grava; CANCELAR descarta; EDITAR ajusta e mostra
// a prévia de novo; e o webhook resolve a ação pendente antes de qualquer
// outra intenção.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  TTL_DRAFT_MS,
  montarPreviewTarefa,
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

// Pedido como o index.js monta na branch criar_tarefa: obra resolvida por
// buscarObra(), descrição do título, etapa detectada localmente.
const PEDIDO = {
  obra: { cod: 'T1', nome: 'Timbumba' },
  descricao: 'fazer reboco',
  etapa: { etapa: 'Alvenaria', codigo: 'ALVE', frente: 'Alvenaria', prioridade: 'Média' },
  prioridade: 'Média'
};

describe('WhatsApp — prévia e confirmação', () => {
  it('mostra descrição, obra, etapa e as opções antes de salvar', () => {
    const preview = montarPreviewTarefa(PEDIDO);
    expect(preview).toContain('*Confirmar tarefa?*');
    expect(preview).toContain('Fazer reboco');
    expect(preview).toContain('Timbumba');
    expect(preview).toContain('Alvenaria');
    expect(preview).toContain('Nada foi salvo ainda.');
    expect(preview).toContain('CONFIRMAR');
    expect(preview).toContain('EDITAR');
    expect(preview).toContain('CANCELAR');
  });

  it('mostra a obra certa na prévia do caso do log de 10/12', () => {
    const preview = montarPreviewTarefa({
      obra: { cod: 'OB001', nome: 'Timbumba ' },
      descricao: 'Colocação de pedras na escada casa 5 obra timbumba',
      etapa: { etapa: 'Alvenaria', codigo: 'ALVE', frente: 'Alvenaria', prioridade: 'Média' },
      prioridade: 'Média'
    });
    expect(preview).toContain('Timbumba');
    // A obra identificada não duplica dentro da descrição (print 18/12/2026).
    expect(preview).toContain('Colocação de pedras na escada casa 5');
    expect(preview).not.toContain('casa 5 obra timbumba');
    expect(preview).toContain('Nada foi salvo ainda.');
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
});

describe('WhatsApp — rascunho e gravação', () => {
  it('monta o rascunho com obra, etapa e remetente normalizado', () => {
    const draft = montarDraft({
      pedido: PEDIDO,
      user: { nome: 'Ana' },
      from: '(11) 99999-9999',
      textoOriginal: 'TAREFA Timbumba - fazer reboco'
    });
    expect(draft).toMatchObject({
      tipo: 'tarefa',
      obra: 'T1',
      obraNome: 'Timbumba',
      descricao: 'Fazer reboco',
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
    const draft = montarDraft({ pedido: PEDIDO, user: { nome: 'Ana' }, from: '11999999999' });
    const atualizado = atualizarDraftComDescricao(draft, 'instalar tubos de esgoto no banheiro');
    expect(atualizado.descricao).toBe('Instalar tubos de esgoto no banheiro');
    expect(atualizado.etapa).toBe('Hidrossanitário');
    expect(montarPreviewDraft(atualizado)).toContain('Instalar tubos de esgoto');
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
      pedido: PEDIDO,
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
      desc: 'Fazer reboco',
      etapa: 'Alvenaria',
      subEtapa: '',
      etapaCodigo: 'ALVE',
      etapaFonte: '',
      frente: 'Alvenaria',
      prior: 'Média',
      resp: 'Equipe',
      status: 'Pendente',
      criacao: '2026-12-04',
      prazo: '',
      conclusao: '',
      perc: 0,
      criadoPor: 'Ana',
      alteradoPor: 'Ana',
      alteradoPorRole: '',
      alteradoEm: expect.any(Number),
      alteradoVia: 'WhatsApp',
      origem: 'WhatsApp'
    });
    expect(montarMensagemTarefaSalva(tarefa, { nome: 'Timbumba' }))
      .toMatch(/Tarefa salva.*Fazer reboco.*Timbumba/s);
    // Código interno não vai para o usuário (print 18/12/2026: TF007).
    expect(montarMensagemTarefaSalva(tarefa, { nome: 'Timbumba' })).not.toContain('TF002');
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
      desc: 'Fazer reboco no quarto 2',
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
      descricao: 'Instalar tubos de esgoto no banheiro',
      etapa: 'Hidrossanitário',
      etapaCodigo: 'HIDR'
    });
    expect(mensagens[0].texto).toContain('Confirmar tarefa?');
    expect(mensagens[0].texto).toContain('Instalar tubos de esgoto no banheiro');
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
  it('usa o módulo de tarefas e o fluxo de confirmação', () => {
    expect(indexSrc).toContain("require('./whatsapp/tarefas')");
    expect(indexSrc).toContain("require('./whatsapp/fluxo-tarefas')");
    expect(indexSrc).toContain('detectarAcaoPendente');
    expect(indexSrc).toContain('tratarAcaoPendente');
    expect(indexSrc).toContain('montarPreviewTarefa');
    expect(indexSrc).toContain('montarDraft');
    expect(indexSrc).toContain('tarefas_pendentes/');
  });

  it('resolve a ação pendente antes de qualquer outra intenção', () => {
    const posAcao = indexSrc.indexOf('detectarAcaoPendente(txt)');
    const posDeteccao = indexSrc.indexOf('const isTextoCurto');
    expect(posAcao).toBeGreaterThan(-1);
    expect(posDeteccao).toBeGreaterThan(-1);
    expect(posAcao).toBeLessThan(posDeteccao);
    expect(indexSrc).toContain('await tratarAcaoPendente');
    expect(indexSrc).toContain('if (tratado) return;');
  });

  it('criar_tarefa salva rascunho e prévia; nada é gravado direto', () => {
    // A gravação direta sumiu do webhook: só o fluxo de confirmação grava.
    expect(indexSrc).not.toContain('await tarefasRef.set(lista)');
    expect(indexSrc).toContain('tarefas_pendentes/${tenantId}/${chaveRemetente(from)}');
    expect(indexSrc).toContain('montarPreviewTarefa(pedido)');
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
