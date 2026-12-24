// WhatsApp — entradas financeiras pelo bot (CONFIRMAR antes de salvar).
// Pedido do Tony (12/12/2026): "adicionar adiantamento ao edimilson de
// 600R$ obra timbumba", com o complemento de que o Edmilson pode ser
// empreiteiro presente só no orçamento (sem vínculo com funcionário) —
// a resolução do destino procura trabalhadores E empreiteiros da obra,
// e nome que casa nos dois lados pergunta em vez de chutar.
// Papéis espelham o app/rules: admin direto; engenheiro e RH com o
// módulo Financeiro geram solicitação `financeiro_lancamento` (a mesma
// do painel); encarregado/comprador sem acesso ao financeiro, recusa.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildOrcamentoBoard } from './utils_wrapper.js';
import {
  extrairComandoFinanceiro,
  extrairValor,
  resolverDestino,
  montarDraftFinanceiro,
  montarPreviewFinanceiro,
  montarLancamentoFinanceiro
} from '../functions/whatsapp/financeiro.js';
import {
  modoFinanceiro,
  validarSolicitanteFinanceiro,
  prepararDraftFinanceiro,
  perguntarDestino,
  resolverEscolhaDestino,
  confirmarLancamentoFinanceiro,
  editarDraftFinanceiro
} from '../functions/whatsapp/fluxo-financeiro.js';
import { tratarAcaoPendente } from '../functions/whatsapp/fluxo-tarefas.js';
import { perguntarObra, resolverEscolhaObra } from '../functions/whatsapp/obra-pendente.js';

const root = process.cwd();
const indexSrc = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
const HOJE = '2026-12-12';

function criarDbFake(inicial = {}) {
  const dados = JSON.parse(JSON.stringify(inicial));
  const segmentos = caminho => String(caminho).split('/').filter(Boolean);
  let seqPush = 0;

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
        remove: async () => remover(caminho),
        push() {
          const key = `-push${++seqPush}`;
          return { key, set: async valor => escrever(`${caminho}/${key}`, valor) };
        },
        transaction: async (fn) => {
          const novo = fn(ler(caminho));
          if (novo === undefined) return { committed: false };
          escrever(caminho, novo);
          return { committed: true };
        }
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

const OBRA = { cod: 'OB001', nome: 'Timbumba', status: 'Ativa' };
const ADMIN = { uid: 'uidAdmin', role: 'admin', nome: 'Admin' };

// Tenant do caso real: Edmilson é empreiteiro no orçamento da Timbumba e
// NÃO existe como funcionário.
function bancoBase(extras = {}) {
  return criarDbFake({
    tenants: {
      t1: {
        obras: [OBRA, { cod: 'OB002', nome: 'Casa 5', status: 'Ativa' }],
        trabalhadores: [{ cod: 'TR001', nome: 'Maria Silva', status: 'Ativo' }],
        orcamento: [{
          obra: 'OB001', etapa: 'Fundação', desc: 'Sapatas',
          empreiteiro: 'Edmilson', qtd: 20, vunit: 100, vtotal: 2000, id: 'svc-a'
        }],
        medicao: [{
          obra: 'OB001', etapa: 'Fundação', servico: 'Sapatas',
          serviceId: 'svc-a', qreal: 8, vtotal: 800, pgtoStatus: 'Pendente'
        }],
        financeiro: [],
        aprovacoes: {},
        ...extras
      }
    },
    profiles: {
      uidEng: { tenantId: 't1', role: 'engenheiro', name: 'Engenheira' },
      uidRh: {
        tenantId: 't1', role: 'rh', name: 'RH',
        modulosPermitidos: { financeiro: true, aprovacoes: true }
      },
      uidRhSemModulo: { tenantId: 't1', role: 'rh', name: 'RH sem módulo', modulosPermitidos: {} },
      uidEnc: { tenantId: 't1', role: 'encarregado', name: 'Encarregado' }
    }
  });
}

async function draftCanonico(db, user = ADMIN, modo = 'direto') {
  const comando = extrairComandoFinanceiro(
    'adicionar adiantamento ao edimilson de 600R$ obra timbumba', { hoje: HOJE });
  const preparado = await prepararDraftFinanceiro({
    db, tenantId: 't1', comando, obra: OBRA, user,
    from: '11999999999',
    textoOriginal: 'adicionar adiantamento ao edimilson de 600R$ obra timbumba',
    hoje: HOJE, modo
  });
  return preparado;
}

function argumentosAcao(db, user, acao, responder) {
  return {
    db, tenantId: 't1', from: '11999999999', user, acao, responder,
    phoneId: '5511999999999',
    podeRegistrarEscrita: async () => ({ ok: true }),
    hoje: HOJE
  };
}

describe('WhatsApp financeiro — detecção local do comando', () => {
  it('exemplo canônico: adiantamento, valor, destino e obra', () => {
    expect(extrairComandoFinanceiro(
      'adicionar adiantamento ao edimilson de 600R$ obra timbumba', { hoje: HOJE }))
      .toMatchObject({
        tipoBase: 'adiantamento', valor: 600, nomeDestino: 'Edimilson',
        obra_nome: 'timbumba', status: 'Pago'
      });
  });

  it('formatos de valor pt-BR', () => {
    expect(extrairValor('de 600R$').valor).toBe(600);
    expect(extrairValor('de R$ 600').valor).toBe(600);
    expect(extrairValor('de 600 reais').valor).toBe(600);
    expect(extrairValor('de 1.234,56').valor).toBe(1234.56);
    expect(extrairValor('de 600,50').valor).toBe(600.5);
    expect(extrairValor('de 5.000').valor).toBe(5000);
    expect(extrairComandoFinanceiro('paguei 600 ao Edmilson obra Casa 5', { hoje: HOJE }))
      .toMatchObject({ tipoBase: 'pagamento', valor: 600, obra_nome: 'Casa 5' });
  });

  it('sem valor: intenção financeira com valor null (quem chama pede o valor)', () => {
    expect(extrairComandoFinanceiro('pagamento ao Edmilson obra Timbumba', { hoje: HOJE }))
      .toMatchObject({ tipoBase: 'pagamento', valor: null });
  });

  it('não confunde tarefa/presença com financeiro', () => {
    expect(extrairComandoFinanceiro('fazer reboco na parede obra Timbumba', { hoje: HOJE }))
      .toBeNull();
    expect(extrairComandoFinanceiro('entrada do Edmilson', { hoje: HOJE })).toBeNull();
    expect(extrairComandoFinanceiro('oi, bom dia', { hoje: HOJE })).toBeNull();
  });

  it('despesa com material, entrada e datas (ontem / dia N)', () => {
    expect(extrairComandoFinanceiro('gasto de 200 com areia obra Casa 5 ontem', { hoje: HOJE }))
      .toMatchObject({
        tipoBase: 'despesa', valor: 200, descricao: 'Areia',
        data: '2026-12-11', material: true
      });
    expect(extrairComandoFinanceiro('entrada de 5.000 do cliente obra Timbumba', { hoje: HOJE }))
      .toMatchObject({ tipoBase: 'entrada', valor: 5000, nomeDestino: 'Cliente' });
    expect(extrairComandoFinanceiro('despesa de 350 com cimento obra Timbumba dia 5', { hoje: HOJE }))
      .toMatchObject({ valor: 350, data: '2026-12-05' });
    expect(extrairComandoFinanceiro('despesa pendente de 900 boleto obra Casa 5 dia 20', { hoje: HOJE }))
      .toMatchObject({ valor: 900, status: 'Pendente', pgto: 'Boleto', data: '2026-11-20' });
  });
});

describe('WhatsApp financeiro — resolução do destino', () => {
  it('empreiteiro só no orçamento (sem funcionário) resolve como empreiteiro', () => {
    const r = resolverDestino('Edimilson', [], ['Edmilson', 'João']);
    expect(r.status).toBe('resolvido');
    expect(r.destino).toMatchObject({ kind: 'empreiteiro', nome: 'Edmilson' });
  });

  it('nome presente nos dois lados (trabalhador e empreiteiro) pergunta', () => {
    const r = resolverDestino('Edimilson',
      [{ cod: 'TR001', nome: 'Edmilson Sousa', status: 'Ativo' }],
      ['Edmilson']);
    expect(r.status).toBe('ambiguo');
    expect(r.candidatos.map(c => c.kind)).toEqual(['trabalhador', 'empreiteiro']);
  });

  it('dois trabalhadores parecidos: ambíguo, sem chutar', () => {
    const r = resolverDestino('Edmilson', [
      { cod: 'TR001', nome: 'Edmilson Sousa', status: 'Ativo' },
      { cod: 'TR002', nome: 'Edmilson Santos', status: 'Ativo' }
    ], []);
    expect(r.status).toBe('ambiguo');
    expect(r.candidatos).toHaveLength(2);
  });

  it('grafia aproximada casa; nome desconhecido vira avulso', () => {
    expect(resolverDestino('edimilson',
      [{ cod: 'TR001', nome: 'Edmilson Sousa', status: 'Ativo' }], []).destino)
      .toMatchObject({ kind: 'trabalhador', cod: 'TR001' });
    expect(resolverDestino('Zeca',
      [{ cod: 'TR001', nome: 'Edmilson Sousa', status: 'Ativo' }], ['Edmilson']))
      .toMatchObject({ status: 'avulso', destino: { kind: 'avulso', nome: 'Zeca' } });
  });
});

describe('WhatsApp financeiro — fluxo completo (admin direto)', () => {
  it('prévia explícita e nada gravado antes do CONFIRMAR', async () => {
    const db = bancoBase();
    const { draft } = await draftCanonico(db);
    expect(draft).toMatchObject({
      tipo: 'financeiro', tipoLancamento: 'Adiantamento', valor: 600,
      destinoKind: 'empreiteiro', destino: 'emp:Edmilson', forn: 'Edmilson',
      obra: 'OB001', data: HOJE, status: 'Pago'
    });
    const preview = montarPreviewFinanceiro(draft);
    expect(preview).toContain('Adiantamento');
    expect(preview).toContain('Edmilson (empreiteiro do orçamento)');
    expect(preview).toContain('600,00');
    expect(preview).toContain('Timbumba');
    expect(preview).toContain('12/12/2026');
    expect(db.dados.tenants.t1.financeiro).toEqual([]);
  });

  it('CONFIRMAR grava no formato do app e alimenta o "a compensar"', async () => {
    const db = bancoBase();
    const { draft } = await draftCanonico(db);
    await db.ref('tarefas_pendentes/t1/11999999999').set(draft);
    const { mensagens, responder } = criarResponder();
    const tratado = await tratarAcaoPendente(argumentosAcao(
      db, ADMIN, { acao: 'confirmar', forte: true }, responder));
    expect(tratado).toBe(true);
    expect(mensagens[0].texto).toContain('Lançamento salvo');

    const financeiro = db.dados.tenants.t1.financeiro;
    expect(financeiro).toHaveLength(1);
    expect(financeiro[0]).toMatchObject({
      data: HOJE, obra: 'OB001', tipo: 'Adiantamento',
      desc: 'Adiantamento — Edimilson', forn: 'Edmilson',
      prev: 0, real: 600, status: 'Pago', valpago: 600,
      destino: 'emp:Edmilson', origem: 'WhatsApp'
    });
    expect(financeiro[0].trab).toBeUndefined();

    // O app enxerga: adiantamento soma na linha do empreiteiro e o pago
    // (600) abaixo da produção medida (800) não gera "a compensar";
    // com 1.200 pagos, compensaria 400.
    const board = buildOrcamentoBoard(db.dados.tenants.t1, { obra: 'OB001' });
    expect(board.linhas[0].adiantamento).toBe(600);
    expect(board.linhas[0].resumoEmpreiteiro.aCompensar).toBe(0);
    const board2 = buildOrcamentoBoard({
      ...db.dados.tenants.t1,
      financeiro: [{ ...financeiro[0], real: 1200, valpago: 1200 }]
    }, { obra: 'OB001' });
    expect(board2.linhas[0].resumoEmpreiteiro.aCompensar).toBe(400);
  });

  it('adiantamento a trabalhador grava trab/destino (entra no saldo dele)', async () => {
    const db = bancoBase({
      trabalhadores: [{ cod: 'TR001', nome: 'Edmilson Sousa', status: 'Ativo', admissao: '2026-12-01' }],
      orcamento: []
    });
    const { draft } = await draftCanonico(db);
    expect(draft).toMatchObject({
      destinoKind: 'trabalhador', trabCod: 'TR001', destino: 'trab:TR001'
    });
    const lancamento = montarLancamentoFinanceiro(draft);
    // Campos que o saldo do trabalhador lê (finVinculadoAoTrabalhador +
    // finEntradaPaga + finValorEntrada): trab, status Pago, valpago.
    expect(lancamento).toMatchObject({
      trab: 'TR001', destino: 'trab:TR001', forn: 'Edmilson Sousa',
      tipo: 'Adiantamento', status: 'Pago', valpago: 600, real: 600,
      pagamentoDiarista: true
    });
  });

  it('destino avulso fica explícito na prévia', async () => {
    const db = bancoBase({ orcamento: [] });
    const { draft } = await draftCanonico(db);
    expect(draft.destinoKind).toBe('avulso');
    expect(montarPreviewFinanceiro(draft)).toContain('avulso, sem vínculo');
  });

  it('CANCELAR descarta sem gravar', async () => {
    const db = bancoBase();
    const { draft } = await draftCanonico(db);
    await db.ref('tarefas_pendentes/t1/11999999999').set(draft);
    const { mensagens, responder } = criarResponder();
    await tratarAcaoPendente(argumentosAcao(
      db, ADMIN, { acao: 'cancelar', forte: true }, responder));
    expect(mensagens[0].texto).toContain('Lançamento descartado');
    expect(db.dados.tenants.t1.financeiro).toEqual([]);
  });

  it('EDITAR corrige valor e destino; EDITAR só valor também vale', async () => {
    const db = bancoBase();
    const { draft } = await draftCanonico(db);
    await db.ref('tarefas_pendentes/t1/11999999999').set(draft);
    const r1 = criarResponder();
    await tratarAcaoPendente(argumentosAcao(db, ADMIN,
      { acao: 'editar', forte: true, novaDescricao: 'adiantamento ao Edmilson de 700' },
      r1.responder));
    expect(r1.mensagens[0].texto).toContain('700,00');
    expect(db.dados.tarefas_pendentes.t1['11999999999'].valor).toBe(700);

    const r2 = criarResponder();
    await tratarAcaoPendente(argumentosAcao(db, ADMIN,
      { acao: 'editar', forte: true, novaDescricao: '750' }, r2.responder));
    expect(db.dados.tarefas_pendentes.t1['11999999999'].valor).toBe(750);
    expect(db.dados.tenants.t1.financeiro).toEqual([]);
  });
});

describe('WhatsApp financeiro — papéis e aprovação', () => {
  it('modo por papel espelha o app', () => {
    expect(modoFinanceiro({ role: 'admin' })).toBe('direto');
    expect(modoFinanceiro({ role: 'super_admin' })).toBe('direto');
    expect(modoFinanceiro({ role: 'engenheiro' })).toBe('aprovacao');
    expect(modoFinanceiro({ role: 'rh' })).toBe('aprovacao');
    expect(modoFinanceiro({ role: 'encarregado' })).toBeNull();
    expect(modoFinanceiro({ role: 'mestre' })).toBeNull();
    expect(modoFinanceiro({ role: 'comprador' })).toBeNull();
    expect(modoFinanceiro({})).toBeNull();
  });

  it('engenheiro gera solicitação financeiro_lancamento (mesma do painel)', async () => {
    const db = bancoBase();
    const eng = { uid: 'uidEng', role: 'engenheiro', nome: 'Engenheira' };
    const { draft } = await draftCanonico(db, eng, 'aprovacao');
    expect(montarPreviewFinanceiro(draft)).toContain('Enviar lançamento para aprovação');
    const resultado = await confirmarLancamentoFinanceiro({
      db, tenantId: 't1', draft, user: eng, agora: 1000
    });
    expect(resultado.ok).toBe(true);
    expect(db.dados.tenants.t1.financeiro).toEqual([]);
    const solicitacoes = Object.values(db.dados.tenants.t1.aprovacoes);
    expect(solicitacoes).toHaveLength(1);
    expect(solicitacoes[0]).toMatchObject({
      tipo: 'financeiro_lancamento', status: 'pendente',
      solicitadoPor: 'uidEng', solicitadoEm: 1000,
      expiraEm: 1000 + 15 * 24 * 60 * 60 * 1000,
      origem: 'WhatsApp'
    });
    expect(solicitacoes[0].payload.obra).toBe('OB001');
    expect(solicitacoes[0].payload.lancamento).toMatchObject({
      tipo: 'Adiantamento', forn: 'Edmilson', destino: 'emp:Edmilson',
      real: 600, status: 'Pago', valpago: 600
    });
  });

  it('RH precisa do módulo Financeiro; com módulo, solicita', async () => {
    const db = bancoBase();
    const semModulo = await validarSolicitanteFinanceiro({
      db, tenantId: 't1',
      user: { uid: 'uidRhSemModulo', role: 'rh' }, obraCod: 'OB001'
    });
    expect(semModulo).toEqual({ ok: false, motivo: 'sem_modulo_financeiro' });

    const comModulo = await validarSolicitanteFinanceiro({
      db, tenantId: 't1', user: { uid: 'uidRh', role: 'rh' }, obraCod: 'OB001'
    });
    expect(comModulo.ok).toBe(true);
    expect(comModulo.modo).toBe('aprovacao');
  });

  it('encarregado e comprador são recusados sem gravar', async () => {
    const db = bancoBase();
    for (const user of [
      { uid: 'uidEnc', role: 'encarregado' },
      { uid: 'uidComp', role: 'comprador' }
    ]) {
      const validacao = await validarSolicitanteFinanceiro({
        db, tenantId: 't1', user, obraCod: 'OB001'
      });
      expect(validacao.ok).toBe(false);
      expect(validacao.motivo).toBe('sem_autoridade');
    }
  });
});

describe('WhatsApp financeiro — perguntas (destino e obra)', () => {
  it('destino ambíguo pergunta com lista e retoma com o número', async () => {
    const db = bancoBase({
      trabalhadores: [{ cod: 'TR001', nome: 'Edmilson Sousa', status: 'Ativo' }]
    });
    const comando = extrairComandoFinanceiro(
      'adiantamento ao edimilson de 600R$ obra timbumba', { hoje: HOJE });
    const preparado = await prepararDraftFinanceiro({
      db, tenantId: 't1', comando, obra: OBRA, user: ADMIN,
      from: '11999999999', textoOriginal: '', hoje: HOJE, modo: 'direto'
    });
    expect(preparado.ambiguo).toHaveLength(2);

    const dados = { intencao: 'lancar_financeiro', financeiro: comando };
    const pergunta = await perguntarDestino({
      db, tenantId: 't1', from: '11999999999', dados, candidatos: preparado.ambiguo
    });
    expect(pergunta).toContain('1) Edmilson Sousa (trabalhador TR001)');
    expect(pergunta).toContain('2) Edmilson (empreiteiro do orçamento)');

    const invalida = await resolverEscolhaDestino({
      db, tenantId: 't1', from: '11999999999', txt: 'sei lá'
    });
    expect(invalida.aviso).toContain('Não entendi');

    const retomada = await resolverEscolhaDestino({
      db, tenantId: 't1', from: '11999999999', txt: '2'
    });
    expect(retomada.dados.financeiro.destinoEscolhido)
      .toEqual({ kind: 'empreiteiro', cod: '', nome: 'Edmilson' });

    const preparado2 = await prepararDraftFinanceiro({
      db, tenantId: 't1', comando, obra: OBRA, user: ADMIN,
      from: '11999999999', textoOriginal: '', hoje: HOJE, modo: 'direto',
      destinoEscolhido: retomada.dados.financeiro.destinoEscolhido
    });
    expect(preparado2.draft.destinoKind).toBe('empreiteiro');
  });

  it('pergunta de destino: cancelar encerra e comando novo abandona', async () => {
    const db = bancoBase();
    const dados = { intencao: 'lancar_financeiro', financeiro: {} };
    const candidatos = [
      { kind: 'trabalhador', cod: 'TR001', nome: 'Edmilson Sousa' },
      { kind: 'empreiteiro', cod: '', nome: 'Edmilson' }
    ];
    await perguntarDestino({ db, tenantId: 't1', from: '11999999999', dados, candidatos });
    expect(await resolverEscolhaDestino({
      db, tenantId: 't1', from: '11999999999', txt: 'cancelar'
    })).toEqual({ cancelado: true });

    await perguntarDestino({ db, tenantId: 't1', from: '11999999999', dados, candidatos });
    expect(await resolverEscolhaDestino({
      db, tenantId: 't1', from: '11999999999',
      txt: 'adiantamento ao João de 100 obra Timbumba'
    })).toBeNull();
  });

  it('pergunta a obra retoma o comando financeiro com a obra escolhida', async () => {
    const db = bancoBase();
    const comando = extrairComandoFinanceiro('adiantamento ao Edmilson de 600', { hoje: HOJE });
    const dados = { intencao: 'lancar_financeiro', financeiro: comando };
    await perguntarObra({
      db, tenantId: 't1', from: '11999999999', dados,
      obras: [OBRA, { cod: 'OB002', nome: 'Casa 5', status: 'Ativa' }]
    });
    const retomada = await resolverEscolhaObra({
      db, tenantId: 't1', from: '11999999999', txt: '1'
    });
    expect(retomada.dados.intencao).toBe('lancar_financeiro');
    expect(retomada.dados.financeiro.obra_nome).toBe('Timbumba');
    expect(retomada.dados.financeiro.valor).toBe(600);
  });
});

describe('WhatsApp financeiro — tipos mapeados e ligação no index', () => {
  it('despesa de material vira Material; entrada vira Geral com aviso', () => {
    const despesa = extrairComandoFinanceiro('gasto de 200 com areia obra Casa 5', { hoje: HOJE });
    const draftDespesa = montarDraftFinanceiro({
      comando: despesa, destino: { kind: 'avulso', nome: '' },
      obra: { cod: 'OB002', nome: 'Casa 5' }, user: ADMIN,
      from: '11999999999', hoje: HOJE, modo: 'direto'
    });
    expect(draftDespesa.tipoLancamento).toBe('Material');

    const entrada = extrairComandoFinanceiro('entrada de 5.000 do cliente obra Timbumba', { hoje: HOJE });
    const draftEntrada = montarDraftFinanceiro({
      comando: entrada, destino: { kind: 'avulso', nome: 'Cliente' },
      obra: OBRA, user: ADMIN, from: '11999999999', hoje: HOJE, modo: 'direto'
    });
    expect(draftEntrada.tipoLancamento).toBe('Geral');
    expect(montarPreviewFinanceiro(draftEntrada)).toContain('financeiro do app é de custos');
  });

  it('index liga detecção local, GPT e handler financeiro', () => {
    expect(indexSrc).toContain("require('./whatsapp/financeiro')");
    expect(indexSrc).toContain("require('./whatsapp/fluxo-financeiro')");
    expect(indexSrc).toContain("'lancar_financeiro'");
    expect(indexSrc).toContain('dados.financeiro?.obra_nome');
    expect(indexSrc).toContain('extrairComandoFinanceiro(txt');
  });

  // Tony (16/12/2026): comando em maiúsculas como TAREFA/PONTO/
  // TRABALHADOR em toda dica de sintaxe; substantivo comum continua
  // minúsculo e a detecção segue case-insensitive.
  it('dicas de sintaxe mostram ADIANTAMENTO maiúsculo', async () => {
    const db = bancoBase();
    const { draft } = await draftCanonico(db);
    const preview = montarPreviewFinanceiro(draft);
    expect(preview).toContain('EDITAR ADIANTAMENTO ao Edmilson de 700');
    expect(preview).not.toContain('EDITAR adiantamento');

    for (const texto of ['', 'xyz', 'adiantamento ao Edmilson']) {
      const r = await editarDraftFinanceiro({
        db, tenantId: 't1', draft, texto, hoje: HOJE
      });
      expect(r.ok).toBe(false);
      expect(r.mensagem).toContain('EDITAR ADIANTAMENTO ao Edmilson de 700');
      expect(r.mensagem).not.toContain('EDITAR adiantamento');
    }

    expect(indexSrc).toContain('Envie: ADIANTAMENTO ao <nome> de R$ <valor> obra <obra>');
    expect(indexSrc).not.toContain('Envie: adiantamento ao');
  });
});
