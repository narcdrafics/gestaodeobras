// WhatsApp — vínculo da tarefa à etapa real do orçamento da obra.
// Pedido do Tony (12/12/2026): "caso definido no audio e tiver orçamento
// criado, ligar a etapa do orçamento". O texto do comando (transcrição do
// áudio ou digitado) casa com as etapas/subetapas cadastradas nos itens do
// orçamento da obra resolvida; o vínculo vence o catálogo de palavras-chave
// e, sem casamento, o comportamento atual fica intacto.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  gruposDoOrcamento,
  casarEtapaOrcamento,
  vincularEtapaOrcamento
} from '../functions/whatsapp/etapa-orcamento.js';
import {
  montarPreviewTarefa,
  montarDraft,
  atualizarDraftComDescricao,
  montarPreviewDraft,
  montarTarefaSalva,
  montarMensagemTarefaSalva
} from '../functions/whatsapp/tarefas.js';
import { tratarAcaoPendente, caminhoDraft } from '../functions/whatsapp/fluxo-tarefas.js';

const root = process.cwd();
const indexSrc = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');

const OBRA = { cod: 'T1', nome: 'Timbumba' };
const ITENS = [
  { obra: 'T1', etapa: 'Revestimentos', subEtapa: 'Casa 10', desc: 'Revestimento casa 10' },
  { obra: 'T1', etapa: 'Revestimentos', subEtapa: 'Casa 5', desc: 'Revestimento casa 5' },
  { obra: 'T1', etapa: 'Estrutura', subEtapa: '', frente: 'Estrutura pesada', desc: 'Laje' },
  { obra: 'T1', etapa: 'Casa', subEtapa: '', desc: 'Etapa genérica' },
  { obra: 'T2', etapa: 'Pintura', subEtapa: 'Casa 10', desc: 'Orçamento de outra obra' }
];

describe('WhatsApp — casamento com a etapa do orçamento', () => {
  it('liga etapa e subetapa citadas no áudio/texto', () => {
    const vinculo = vincularEtapaOrcamento(
      'rebocar a parede na etapa de revestimentos da Casa 10', ITENS, OBRA
    );
    expect(vinculo).toEqual({
      etapa: 'Revestimentos', subEtapa: 'Casa 10', frente: '', fonte: 'orcamento'
    });
  });

  it('subetapa citada sozinha liga a etapa dela', () => {
    const vinculo = vincularEtapaOrcamento('fazer o revestimento da casa 5', ITENS, OBRA);
    expect(vinculo.etapa).toBe('Revestimentos');
    expect(vinculo.subEtapa).toBe('Casa 5');
  });

  it('etapa citada sozinha liga só a etapa, sem chutar subetapa', () => {
    const vinculo = vincularEtapaOrcamento('tarefa na etapa revestimentos', ITENS, OBRA);
    expect(vinculo.etapa).toBe('Revestimentos');
    expect(vinculo.subEtapa).toBe('');
  });

  it('preserva a frente cadastrada no item do orçamento', () => {
    const vinculo = vincularEtapaOrcamento('concretar a laje da estrutura', ITENS, OBRA);
    expect(vinculo.etapa).toBe('Estrutura');
    expect(vinculo.frente).toBe('Estrutura pesada');
  });

  it('sem orçamento ou sem citação, não vincula (catálogo segue valendo)', () => {
    expect(vincularEtapaOrcamento('rebocar a parede', [], OBRA)).toBeNull();
    expect(vincularEtapaOrcamento('rebocar a parede', null, OBRA)).toBeNull();
    expect(vincularEtapaOrcamento('organizar o material no galpão', ITENS, OBRA)).toBeNull();
  });

  it('só casa com o orçamento da obra resolvida', () => {
    // "Pintura" só existe no orçamento da obra T2.
    expect(vincularEtapaOrcamento('começar a pintura amanhã', ITENS, OBRA)).toBeNull();
    expect(gruposDoOrcamento(ITENS, OBRA).map(g => g.etapa))
      .not.toContain('Pintura');
  });

  it('etapa genérica curta não casa por acidente', () => {
    expect(vincularEtapaOrcamento('organizar o material da casa', ITENS, OBRA)).toBeNull();
    expect(vincularEtapaOrcamento('limpar a obra hoje', [
      { obra: 'T1', etapa: 'Obra', subEtapa: '' }
    ], OBRA)).toBeNull();
  });

  it('empate entre etapas diferentes não chuta', () => {
    const itens = [
      { obra: 'T1', etapa: 'Pintura Interna', subEtapa: '' },
      { obra: 'T1', etapa: 'Pintura Externa', subEtapa: '' }
    ];
    // "pintura" cobre metade dos dois nomes com o mesmo score: ambíguo.
    expect(vincularEtapaOrcamento('começar a pintura', itens, OBRA)).toBeNull();
    // Citando o nome inteiro, desempata.
    expect(vincularEtapaOrcamento('começar a pintura externa', itens, OBRA).etapa)
      .toBe('Pintura Externa');
  });

  it('subetapa homônima em duas etapas: a etapa citada desempata', () => {
    const itens = [
      { obra: 'T1', etapa: 'Revestimentos', subEtapa: 'Bloco A' },
      { obra: 'T1', etapa: 'Pintura', subEtapa: 'Bloco A' }
    ];
    expect(vincularEtapaOrcamento('trabalhar no bloco a', itens, OBRA)).toBeNull();
    const vinculo = vincularEtapaOrcamento('pintura do bloco a', itens, OBRA);
    expect(vinculo.etapa).toBe('Pintura');
    expect(vinculo.subEtapa).toBe('Bloco A');
  });

  it('trecho significativo de nome composto casa', () => {
    const itens = [{ obra: 'T1', etapa: 'Revestimento e Acabamento', subEtapa: '' }];
    expect(vincularEtapaOrcamento('começar o revestimento', itens, OBRA).etapa)
      .toBe('Revestimento e Acabamento');
  });
});

describe('WhatsApp — rascunho, prévia e tarefa salva com vínculo', () => {
  const PEDIDO = {
    obra: OBRA,
    descricao: 'rebocar a parede',
    etapa: {
      etapa: 'Revestimentos', subEtapa: 'Casa 10', frente: 'Alvenaria',
      codigo: '', prioridade: 'Média', fonte: 'orcamento'
    },
    prioridade: 'Média'
  };

  it('prévia mostra a etapa vinculada como vinda do orçamento', () => {
    const preview = montarPreviewTarefa(PEDIDO);
    expect(preview).toContain('Etapa (orçamento):');
    expect(preview).toContain('Revestimentos · Casa 10');
    expect(preview).toContain('Nada foi salvo ainda.');
  });

  it('rascunho e tarefa salva guardam etapa, subetapa e fonte', () => {
    const draft = montarDraft({ pedido: PEDIDO, user: { nome: 'Ana' }, from: '11999999999' });
    expect(draft.etapa).toBe('Revestimentos');
    expect(draft.subEtapa).toBe('Casa 10');
    expect(draft.etapaFonte).toBe('orcamento');
    expect(draft.etapaCodigo).toBe('');

    const tarefa = montarTarefaSalva(draft, { user: { nome: 'Ana' }, hoje: '2026-12-12', cod: 'TF001' });
    expect(tarefa.etapa).toBe('Revestimentos');
    expect(tarefa.subEtapa).toBe('Casa 10');
    expect(tarefa.etapaFonte).toBe('orcamento');
    expect(montarMensagemTarefaSalva(tarefa, OBRA)).toContain('Revestimentos · Casa 10 (orçamento)');
  });

  it('EDITAR com vínculo troca a etapa; sem vínculo volta ao catálogo', () => {
    const draft = montarDraft({ pedido: PEDIDO, user: { nome: 'Ana' }, from: '11999999999' });

    const comVinculo = atualizarDraftComDescricao(
      draft, 'concretar a laje da estrutura',
      { etapa: 'Estrutura', subEtapa: '', frente: 'Estrutura pesada', fonte: 'orcamento' }
    );
    expect(comVinculo.etapa).toBe('Estrutura');
    expect(comVinculo.subEtapa).toBe('');
    expect(comVinculo.etapaFonte).toBe('orcamento');
    expect(montarPreviewDraft(comVinculo)).toContain('Etapa (orçamento):');

    const semVinculo = atualizarDraftComDescricao(draft, 'instalar tubos de esgoto', null);
    expect(semVinculo.etapa).toBe('Hidrossanitário');
    expect(semVinculo.subEtapa).toBe('');
    expect(semVinculo.etapaFonte).toBe('catalogo');
  });
});

describe('WhatsApp — EDITAR pelo fluxo refaz o vínculo com o orçamento', () => {
  function criarDbFake(inicial = {}) {
    const dados = JSON.parse(JSON.stringify(inicial));
    const segmentos = caminho => String(caminho).split('/').filter(Boolean);
    const ler = caminho => {
      let atual = dados;
      for (const parte of segmentos(caminho)) {
        if (atual == null) return null;
        atual = atual[parte];
      }
      return atual === undefined ? null : atual;
    };
    const escrever = (caminho, valor) => {
      const partes = segmentos(caminho);
      let atual = dados;
      for (let i = 0; i < partes.length - 1; i++) {
        if (typeof atual[partes[i]] !== 'object' || atual[partes[i]] === null) atual[partes[i]] = {};
        atual = atual[partes[i]];
      }
      atual[partes[partes.length - 1]] = valor;
    };
    return {
      dados,
      ref: caminho => ({
        once: async () => ({ val: () => ler(caminho) }),
        set: async valor => escrever(caminho, valor),
        remove: async () => escrever(caminho, null)
      })
    };
  }

  it('nova descrição citando a etapa do orçamento atualiza o rascunho', async () => {
    const draft = montarDraft({
      pedido: {
        obra: OBRA,
        descricao: 'fazer reboco',
        etapa: { etapa: 'Alvenaria', codigo: 'ALVE', frente: 'Alvenaria', prioridade: 'Média', fonte: 'catalogo' },
        prioridade: 'Média'
      },
      user: { nome: 'Ana' },
      from: '11999999999'
    });
    const db = criarDbFake({
      tarefas_pendentes: { tenant1: { 11999999999: draft } },
      tenants: { tenant1: { orcamento: ITENS } }
    });
    const respostas = [];
    const tratado = await tratarAcaoPendente({
      db,
      tenantId: 'tenant1',
      from: '11999999999',
      user: { nome: 'Ana' },
      acao: { acao: 'editar', forte: true, novaDescricao: 'rebocar a parede na etapa de revestimentos da Casa 10' },
      responder: async (para, msg) => respostas.push(msg),
      phoneId: '11999999999',
      podeRegistrarEscrita: async () => ({ ok: true }),
      hoje: '2026-12-12'
    });
    expect(tratado).toBe(true);
    const atualizado = db.dados.tarefas_pendentes.tenant1['11999999999'];
    expect(atualizado.etapa).toBe('Revestimentos');
    expect(atualizado.subEtapa).toBe('Casa 10');
    expect(atualizado.etapaFonte).toBe('orcamento');
    expect(respostas[0]).toContain('Etapa (orçamento):');
    // Nada gravado em tarefas antes do CONFIRMAR.
    expect(db.dados.tenants.tenant1.tarefas).toBeUndefined();
  });
});

describe('WhatsApp — fiação no index.js', () => {
  it('criação de tarefa vincula pelo orçamento antes do catálogo', () => {
    expect(indexSrc).toContain("require('./whatsapp/etapa-orcamento')");
    expect(indexSrc).toContain('vincularEtapaOrcamento(textoEtapa, orcSnap.val(), obraMatch)');
    // Texto original preservado na pergunta da obra e no rascunho.
    expect(indexSrc).toContain('_textoOriginal: txt');
    expect(indexSrc).toContain('textoOriginal: dados._textoOriginal || txt');
  });
});
