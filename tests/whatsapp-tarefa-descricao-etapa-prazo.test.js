// WhatsApp — correções do print de 18/12/2026 (14:15): tarefa criada por
// texto livre salvava a obra duplicada na descrição, etapa "não
// identificada" para limpeza, sem prazo (fora do lembrete de atrasadas) e
// resposta de sucesso com código interno (TF007).
import { describe, it, expect } from 'vitest';
import { removerObraDaDescricao } from '../functions/whatsapp/obra-texto.js';
import { detectarEtapas } from '../functions/whatsapp/obra-etapas.js';
import {
  montarPreviewTarefa,
  detectarAcaoPendente,
  montarDraft,
  montarTarefaSalva,
  montarMensagemTarefaSalva,
  extrairPrazo,
  prepararDescricaoTarefa
} from '../functions/whatsapp/tarefas.js';
import { tratarAcaoPendente } from '../functions/whatsapp/fluxo-tarefas.js';
import { montarDraftFinanceiro } from '../functions/whatsapp/financeiro.js';

const HOJE = '2026-12-18'; // sexta-feira

describe('descrição sem a obra duplicada', () => {
  it('exemplo exato do print: "obra timbumba" sai da descrição', () => {
    expect(removerObraDaDescricao('Limpeza no portirary casa 4 obra timbumba', 'Timbumba'))
      .toBe('Limpeza no portirary casa 4');
    expect(prepararDescricaoTarefa(
      'limpeza no portirary casa 4 obra timbumba', 'Timbumba', { hoje: HOJE }
    ).descricao).toBe('Limpeza no portirary casa 4');
  });

  it('remove "na obra X", nome solto no fim e prefixo com separador', () => {
    expect(removerObraDaDescricao('Rebocar parede na obra Timbumba', 'Timbumba'))
      .toBe('Rebocar parede');
    expect(removerObraDaDescricao('Rebocar parede Timbumba', 'Timbumba'))
      .toBe('Rebocar parede');
    expect(removerObraDaDescricao('Timbumba - rebocar parede', 'Timbumba'))
      .toBe('rebocar parede');
    expect(removerObraDaDescricao('Limpeza casa 4 obra Residencial Timbumba', 'Residencial Timbumba'))
      .toBe('Limpeza casa 4');
  });

  it('não mutila menção legítima no meio da frase', () => {
    expect(removerObraDaDescricao('Levar material da Timbumba para a casa 4', 'Timbumba'))
      .toBe('Levar material da Timbumba para a casa 4');
    expect(removerObraDaDescricao('Conferir o muro que divide com a Timbumba vizinha', 'Timbumba'))
      .toBe('Conferir o muro que divide com a Timbumba vizinha');
  });

  it('financeiro: descrição vinda do GPT também perde a obra duplicada', () => {
    const draft = montarDraftFinanceiro({
      comando: { tipoBase: 'despesa', valor: 200, descricao: 'Areia obra Timbumba', nomeDestino: '' },
      destino: null,
      obra: { cod: 'T1', nome: 'Timbumba' },
      user: { nome: 'Ana' }, from: '11999999999', hoje: HOJE
    });
    expect(draft.descricao).toBe('Areia');
    expect(draft.obraNome).toBe('Timbumba');
  });
});

describe('etapa limpeza no catálogo', () => {
  it('"limpeza" e sinônimos identificam etapa (sem GPT)', () => {
    for (const texto of ['limpeza no portirary casa 4', 'faxina na casa 4', 'limpeza final']) {
      const etapas = detectarEtapas(texto);
      expect(etapas.length).toBeGreaterThan(0);
      expect(etapas[0].codigo).toBe('URBA');
    }
  });

  it('prévia do print mostra descrição limpa, etapa e pergunta o prazo', () => {
    const preview = montarPreviewTarefa({
      obra: { cod: 'T1', nome: 'Timbumba' },
      descricao: 'limpeza no portirary casa 4 obra timbumba',
      etapa: detectarEtapas('limpeza no portirary casa 4')[0],
      prioridade: 'Baixa',
      hoje: HOJE
    });
    expect(preview).toContain('Limpeza no portirary casa 4');
    expect(preview).not.toContain('casa 4 obra timbumba');
    expect(preview).not.toContain('não identificada');
    expect(preview).toContain('Prazo:* não informado');
    expect(preview).toContain('PRAZO amanhã');
    expect(preview).toContain('SEM PRAZO');
    expect(preview).toContain('CONFIRMAR');
  });
});

describe('prazo da tarefa', () => {
  it('extrai hoje/amanhã/dia da semana/dd/mm e sem prazo', () => {
    expect(extrairPrazo('amanhã', HOJE).prazo).toBe('2026-12-19');
    expect(extrairPrazo('depois de amanhã', HOJE).prazo).toBe('2026-12-20');
    expect(extrairPrazo('hoje', HOJE).prazo).toBe('2026-12-18');
    expect(extrairPrazo('segunda', HOJE).prazo).toBe('2026-12-21');
    expect(extrairPrazo('20/12', HOJE).prazo).toBe('2026-12-20');
    expect(extrairPrazo('05/01', HOJE).prazo).toBe('2027-01-05');
    expect(extrairPrazo('sem prazo', HOJE)).toMatchObject({ prazo: '', semPrazo: true });
    expect(extrairPrazo('quando der', HOJE)).toBeNull();
  });

  it('prazo citado no texto vira campo e sai da descrição', () => {
    const preparo = prepararDescricaoTarefa(
      'rebocar parede amanhã obra timbumba', 'Timbumba', { hoje: HOJE });
    expect(preparo).toEqual({
      descricao: 'Rebocar parede', prazo: '2026-12-19', prazoDefinido: true
    });
  });

  it('reconhece PRAZO <...> e SEM PRAZO como ação pendente', () => {
    expect(detectarAcaoPendente('PRAZO amanhã'))
      .toMatchObject({ acao: 'prazo', prazoTexto: 'amanhã' });
    expect(detectarAcaoPendente('SEM PRAZO'))
      .toMatchObject({ acao: 'prazo', prazoTexto: 'sem prazo' });
    expect(detectarAcaoPendente('CONFIRMAR')).toMatchObject({ acao: 'confirmar' });
  });

  function criarDbFake(draft) {
    const dados = {
      tarefas_pendentes: { t1: { '11999999999': { ...draft, criadoEm: Date.now() } } },
      tenants: { t1: { tarefas: [] } }
    };
    const seg = c => String(c).split('/').filter(Boolean);
    const ler = c => seg(c).reduce((a, p) => (a == null ? null : a[p]), dados) ?? null;
    const escrever = (c, v) => {
      const ps = seg(c);
      let a = dados;
      for (let i = 0; i < ps.length - 1; i++) a = a[ps[i]] ??= {};
      a[ps[ps.length - 1]] = v;
    };
    const remover = c => {
      const ps = seg(c);
      const pai = ps.slice(0, -1).reduce((a, p) => a?.[p], dados);
      if (pai) delete pai[ps[ps.length - 1]];
    };
    return {
      dados,
      ref: c => ({
        once: async () => ({ val: () => ler(c) }),
        set: async v => escrever(c, v),
        remove: async () => remover(c)
      })
    };
  }

  function draftPrint() {
    return montarDraft({
      pedido: {
        obra: { cod: 'T1', nome: 'Timbumba' },
        descricao: 'limpeza no portirary casa 4 obra timbumba',
        etapa: detectarEtapas('limpeza')[0],
        prioridade: 'Baixa',
        hoje: HOJE,
        textoPrazo: 'Tarefa limpeza no portirary casa 4 obra timbumba'
      },
      user: { nome: 'Tony' }, from: '11999999999',
      textoOriginal: 'Tarefa limpeza no portirary casa 4 obra timbumba'
    });
  }

  async function agir(db, texto) {
    const mensagens = [];
    const tratado = await tratarAcaoPendente({
      db, tenantId: 't1', from: '11999999999', user: { nome: 'Tony' },
      acao: detectarAcaoPendente(texto),
      responder: async (para, t) => mensagens.push(t),
      phoneId: '11999999999',
      podeRegistrarEscrita: async () => ({ ok: true }),
      hoje: HOJE
    });
    return { tratado, mensagens };
  }

  it('fluxo do print: PRAZO amanhã atualiza a prévia e CONFIRMAR grava com prazo', async () => {
    const draft = draftPrint();
    expect(draft.descricao).toBe('Limpeza no portirary casa 4');
    expect(draft.prazoDefinido).toBe(false);
    const db = criarDbFake(draft);

    const r1 = await agir(db, 'PRAZO amanhã');
    expect(r1.tratado).toBe(true);
    expect(r1.mensagens[0]).toContain('Prazo:* 19/12/2026');
    expect(db.dados.tenants.t1.tarefas).toHaveLength(0);

    const r2 = await agir(db, 'CONFIRMAR');
    expect(db.dados.tenants.t1.tarefas).toHaveLength(1);
    expect(db.dados.tenants.t1.tarefas[0]).toMatchObject({
      desc: 'Limpeza no portirary casa 4',
      obra: 'T1',
      prazo: '2026-12-19'
    });
    expect(r2.mensagens[0]).toContain('*Tarefa salva!*');
    expect(r2.mensagens[0]).toContain('Prazo:* 19/12/2026');
    expect(r2.mensagens[0]).not.toMatch(/TF\d+/);
  });

  it('SEM PRAZO destrava e CONFIRMAR sem prazo continua salvando', async () => {
    const db = criarDbFake(draftPrint());
    const r1 = await agir(db, 'SEM PRAZO');
    expect(r1.mensagens[0]).toContain('Prazo:* sem prazo');
    expect(r1.mensagens[0]).not.toContain('PRAZO amanhã');
    await agir(db, 'CONFIRMAR');
    expect(db.dados.tenants.t1.tarefas[0].prazo).toBe('');

    const db2 = criarDbFake(draftPrint());
    await agir(db2, 'CONFIRMAR');
    expect(db2.dados.tenants.t1.tarefas).toHaveLength(1);
    expect(db2.dados.tenants.t1.tarefas[0].prazo).toBe('');
  });

  it('PRAZO incompreensível pede o formato sem perder o rascunho', async () => {
    const db = criarDbFake(draftPrint());
    const r = await agir(db, 'PRAZO quando der');
    expect(r.mensagens[0]).toContain('Não entendi o prazo');
    expect(db.dados.tarefas_pendentes.t1['11999999999']).toBeTruthy();
  });
});

describe('resposta de sucesso sem código interno', () => {
  it('mostra descrição, obra e prazo; nunca TF007', () => {
    const tarefa = montarTarefaSalva(
      { obra: 'T1', obraNome: 'Timbumba', descricao: 'Limpeza no portirary casa 4', prazo: '2026-12-19', prioridade: 'Baixa' },
      { user: { nome: 'Tony' }, hoje: HOJE, cod: 'TF007' });
    const msg = montarMensagemTarefaSalva(tarefa, { nome: 'Timbumba' });
    expect(msg).toContain('*Tarefa salva!*');
    expect(msg).not.toContain('TF007');
    expect(msg).toContain('Limpeza no portirary casa 4');
    expect(msg).toContain('Timbumba');
    expect(msg).toContain('19/12/2026');
  });
});
