// tests/exclusoes-adiantamento-medicao.test.js
// Branch 5 do plano de adiantamentos a empreiteiros: guardas de
// exclusão/rejeição. Excluir adiantamento já compensado (total ou parcial)
// bloqueia dizendo quanto e em qual(is) medição(ões) — nunca deixar
// medição com desconto sem adiantamento correspondente. Excluir/rejeitar
// medição já compensada reverte a compensação (pendente volta, líquido em
// caixa estornado) em todos os caminhos: deleteItem, setMedicaoAprovacao,
// edição que muda valor/status (cliente e servidor de aprovações) e
// edição/status do próprio adiantamento. Sem compensação, nada muda.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  adiantamentoPendente, buildFinanceEntries, fmt, fmtDate, parseMoney,
  formatMoneyBR, medicaoAprovacao, bloqueioExclusaoAdiantamento,
  bloqueioEdicaoAdiantamento, reverterCompensacaoMedicao
} from './utils_wrapper.js';
import aprovacoes from '../functions/aprovacoes.js';

const root = path.resolve(import.meta.dirname, '..');
const appCore = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');

const baseDb = () => ({
  financeiro: [], presenca: [], almocos: [], compras: [],
  medicao: [], orcamento: [], trabalhadores: []
});

const adiantamento = (extra = {}) => ({
  obra: 'OB1', etapa: 'Fundação', tipo: 'Adiantamento', forn: 'Edmilson',
  data: '2026-12-10', real: 2000, status: 'Pago', valpago: 2000, ...extra
});

const medicaoCompensada = (extra = {}) => ({
  obra: 'OB1', etapa: 'Fundação', servico: 'Estrutura', serviceId: 'svc-a',
  equipe: 'Edmilson', semana: '2026-12-12', vtotal: 4000,
  pgtoStatus: 'Pago', valpago: 2000, aprovacao: 'Aprovada',
  compensado: 2000, liquido: 2000,
  compensadoDe: [{ idx: 0, data: '2026-12-10', forn: 'Edmilson', desc: '', valor: 2000 }],
  ...extra
});

const caixa = (db) => buildFinanceEntries(db.financeiro, [], db.medicao, []).kpis.pago;

describe('bloqueio de exclusão do adiantamento compensado', () => {
  it('total: diz quanto e em qual medição', () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicaoCompensada()];
    const bloqueio = bloqueioExclusaoAdiantamento(db, 0);
    expect(bloqueio).toMatchObject({ compensado: 2000, aCompensar: 0, valorPago: 2000 });
    expect(bloqueio.medicoes).toEqual([
      { idx: 0, servico: 'Estrutura', semana: '2026-12-12', obra: 'OB1', valor: 2000 }
    ]);
  });

  it('parcial: bloqueia com o compensado e o que ainda falta compensar', () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicaoCompensada({
      vtotal: 1500, valpago: 0, compensado: 1500, liquido: 0,
      compensadoDe: [{ idx: 0, data: '2026-12-10', forn: 'Edmilson', desc: '', valor: 1500 }]
    })];
    expect(bloqueioExclusaoAdiantamento(db, 0)).toMatchObject({
      compensado: 1500, aCompensar: 500
    });
  });

  it('várias medições: lista todas, somando por medição', () => {
    const db = baseDb();
    db.financeiro = [adiantamento({ real: 3000, valpago: 3000 })];
    db.medicao = [
      medicaoCompensada({
        servico: 'Estrutura', vtotal: 1000, valpago: 0, compensado: 1000, liquido: 0,
        compensadoDe: [{ idx: 0, data: '2026-12-10', forn: 'Edmilson', desc: '', valor: 1000 }]
      }),
      medicaoCompensada({
        servico: 'Alvenaria', semana: '2026-12-19', vtotal: 2500, valpago: 500,
        compensado: 2000, liquido: 500,
        compensadoDe: [{ idx: 0, data: '2026-12-10', forn: 'Edmilson', desc: '', valor: 2000 }]
      })
    ];
    const bloqueio = bloqueioExclusaoAdiantamento(db, 0);
    expect(bloqueio.compensado).toBe(3000);
    expect(bloqueio.medicoes.map(m => [m.servico, m.valor]))
      .toEqual([['Estrutura', 1000], ['Alvenaria', 2000]]);
  });

  it('compensação sem referência válida (dado antigo) também bloqueia via FIFO', () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicaoCompensada({ compensadoDe: [] })];
    expect(bloqueioExclusaoAdiantamento(db, 0)).toMatchObject({ compensado: 2000 });
  });

  it('sem compensação a exclusão é livre; não-adiantamento também', () => {
    const db = baseDb();
    db.financeiro = [adiantamento(), adiantamento({ tipo: 'Material', forn: 'Loja' })];
    db.medicao = [medicaoCompensada({
      pgtoStatus: 'Pendente', valpago: 0, compensado: undefined,
      liquido: undefined, compensadoDe: undefined
    })];
    expect(bloqueioExclusaoAdiantamento(db, 0)).toBeNull();
    expect(bloqueioExclusaoAdiantamento(db, 1)).toBeNull();
    expect(bloqueioExclusaoAdiantamento(db, 9)).toBeNull();
  });

  it('medição rejeitada (compensação revertida) não bloqueia', () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    const m = medicaoCompensada();
    reverterCompensacaoMedicao(m);
    m.aprovacao = 'Rejeitada';
    db.medicao = [m];
    expect(bloqueioExclusaoAdiantamento(db, 0)).toBeNull();
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(2000);
  });
});

describe('edição do adiantamento compensado', () => {
  const dbComCompensacao = () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicaoCompensada()];
    return db;
  };

  it('reduzir valor, sair de Pago, trocar tipo/obra/beneficiário bloqueia', () => {
    const db = dbComCompensacao();
    const atual = db.financeiro[0];
    expect(bloqueioEdicaoAdiantamento(db, 0, { ...atual, real: 1500, valpago: 1500 }).motivos)
      .toContain('valor-pago');
    expect(bloqueioEdicaoAdiantamento(db, 0, { ...atual, status: 'Pendente', valpago: 0 }).motivos)
      .toContain('valor-pago');
    expect(bloqueioEdicaoAdiantamento(db, 0, { ...atual, status: 'Parcial', valpago: 1000 }).motivos)
      .toContain('valor-pago');
    expect(bloqueioEdicaoAdiantamento(db, 0, { ...atual, tipo: 'Empreiteiro' }).motivos)
      .toContain('tipo');
    expect(bloqueioEdicaoAdiantamento(db, 0, { ...atual, obra: 'OB2' }).motivos)
      .toContain('obra');
    expect(bloqueioEdicaoAdiantamento(db, 0, { ...atual, forn: 'Outro' }).motivos)
      .toContain('beneficiario');
  });

  it('aumentar valor, corrigir descrição/data e parcial acima do compensado é livre', () => {
    const db = dbComCompensacao();
    const atual = db.financeiro[0];
    expect(bloqueioEdicaoAdiantamento(db, 0, { ...atual, real: 2500, valpago: 2500 })).toBeNull();
    expect(bloqueioEdicaoAdiantamento(db, 0, { ...atual, desc: 'corrigido', data: '2026-12-09' })).toBeNull();
    expect(bloqueioEdicaoAdiantamento(db, 0, { ...atual, status: 'Parcial', valpago: 2000 })).toBeNull();
    // Caixa/acento no beneficiário é o mesmo contrato.
    expect(bloqueioEdicaoAdiantamento(db, 0, { ...atual, forn: 'EDMILSON' })).toBeNull();
  });
});

describe('reversão ao excluir/rejeitar medição compensada', () => {
  it('excluir a medição: pendente volta e o líquido sai do caixa', () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicaoCompensada()];
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(0);
    expect(caixa(db)).toBe(4000); // adiantamento 2.000 + líquido 2.000

    db.medicao.splice(0, 1); // o que o deleteItem faz após confirmar
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(2000);
    expect(caixa(db)).toBe(2000); // só o adiantamento, a compensar de novo
  });

  it('reverter: apaga o registro, estorna o líquido e o pendente volta', () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    const m = medicaoCompensada();
    db.medicao = [m];
    const reversao = reverterCompensacaoMedicao(m);
    expect(reversao).toEqual({ compensado: 2000, caixaEstornado: 2000 });
    expect(m).toMatchObject({ pgtoStatus: 'Pendente', valpago: 0 });
    expect('compensado' in m).toBe(false);
    expect('compensadoDe' in m).toBe(false);
    expect('liquido' in m).toBe(false);
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(2000);
    expect(caixa(db)).toBe(2000);
    // A medição em aberto volta a mostrar o líquido esperado (bruto - compensável).
    const entry = buildFinanceEntries(db.financeiro, [], db.medicao, [])
      .all.find(e => e.source === 'med');
    expect(entry).toMatchObject({ pendente: 2000, compensavel: 2000, jaPago: 0 });
  });

  it('reaprovar depois não ressuscita desconto velho nem consome duas vezes', () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    const rejeitada = medicaoCompensada();
    reverterCompensacaoMedicao(rejeitada);
    rejeitada.aprovacao = 'Rejeitada';
    // Outra medição consome o pendente que voltou.
    const outra = medicaoCompensada({ servico: 'Alvenaria', semana: '2026-12-19' });
    db.medicao = [rejeitada, outra];
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(0);
    // Reaprovar a primeira: ela está Pendente sem compensação gravada,
    // então não desconta de novo — o pendente continua 0, sem dobrar.
    rejeitada.aprovacao = 'Aprovada';
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(0);
    const entry = buildFinanceEntries(db.financeiro, [], db.medicao, [])
      .all.find(e => e.source === 'med' && e.idx === 0);
    expect(entry).toMatchObject({ compensado: 0, pendente: 4000 });
  });

  it('medição sem compensação registrada fica intacta (inclusive antiga paga)', () => {
    const antiga = medicaoCompensada({
      compensado: undefined, liquido: undefined, compensadoDe: undefined, valpago: 4000
    });
    expect(reverterCompensacaoMedicao(antiga)).toBeNull();
    expect(antiga).toMatchObject({ pgtoStatus: 'Pago', valpago: 4000 });
    expect(reverterCompensacaoMedicao(null)).toBeNull();
  });

  it('exclusões livres sem compensação: comportamento atual preservado', () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicaoCompensada({
      pgtoStatus: 'Pendente', valpago: 0, compensado: undefined,
      liquido: undefined, compensadoDe: undefined
    })];
    db.medicao.splice(0, 1);
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(2000);
    db.financeiro.splice(0, 1);
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(0);
    expect(caixa(db)).toBe(0);
  });
});

// ---------- caminhos do cliente (app_core extraído) ----------

function trecho(inicio, fim) {
  const a = appCore.indexOf(inicio);
  const b = appCore.indexOf(fim, a);
  expect(a).toBeGreaterThanOrEqual(0);
  expect(b).toBeGreaterThan(a);
  return appCore.slice(a, b);
}

describe('cliente — deleteItem', () => {
  function carregar(DB, confirmar = true) {
    const toasts = [];
    const confirmacoes = [];
    const codigo = trecho('// ==================== DELETE', '// ==================== FILTER TABLE');
    const fakeWindow = { bloqueioExclusaoAdiantamento, medicaoAprovacao };
    const fabrica = new Function(
      'window', 'DB', 'toast', 'confirmarAcao', 'persistDB', 'document',
      'renderPage', 'renderOrcamento', 'renderFinanceiro', 'fmt', 'fmtDate', 'parseMoney',
      codigo + '\nreturn { deleteItem };'
    );
    const api = fabrica(
      fakeWindow, DB,
      (msg, tipo) => toasts.push({ msg, tipo }),
      async (opcoes) => { confirmacoes.push(opcoes); return confirmar; },
      async () => {}, { querySelector: () => null },
      () => {}, () => {}, () => {}, fmt, fmtDate, parseMoney
    );
    return { ...api, toasts, confirmacoes };
  }

  it('excluir adiantamento compensado bloqueia com mensagem e não remove', async () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicaoCompensada()];
    const { deleteItem, toasts, confirmacoes } = carregar(db);
    await deleteItem('financeiro', 0);
    expect(db.financeiro).toHaveLength(1);
    expect(confirmacoes).toHaveLength(0); // bloqueio, sem pedir confirmação
    expect(toasts[0].tipo).toBe('error');
    expect(toasts[0].msg).toContain('totalmente compensado');
    expect(toasts[0].msg).toContain('R$ 2.000,00');
    expect(toasts[0].msg).toContain('"Estrutura"');
  });

  it('excluir adiantamento parcialmente compensado bloqueia igual', async () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicaoCompensada({
      vtotal: 1500, valpago: 0, compensado: 1500, liquido: 0,
      compensadoDe: [{ idx: 0, data: '2026-12-10', forn: 'Edmilson', desc: '', valor: 1500 }]
    })];
    const { deleteItem, toasts } = carregar(db);
    await deleteItem('financeiro', 0);
    expect(db.financeiro).toHaveLength(1);
    expect(toasts[0].msg).toContain('parcialmente compensado');
    expect(toasts[0].msg).toContain('R$ 1.500,00');
  });

  it('excluir medição compensada confirma dizendo a reversão e remove', async () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicaoCompensada()];
    const { deleteItem, confirmacoes } = carregar(db);
    await deleteItem('medicao', 0);
    expect(confirmacoes).toHaveLength(1); // sem o genérico depois
    expect(confirmacoes[0].titulo).toBe('Excluir medição compensada');
    expect(confirmacoes[0].mensagem).toContain('R$ 2.000,00');
    expect(confirmacoes[0].mensagem).toContain('volta a ficar pendente');
    expect(db.medicao).toHaveLength(0);
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(2000);
    expect(caixa(db)).toBe(2000);
  });

  it('cancelar a confirmação mantém a medição compensada', async () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicaoCompensada()];
    const { deleteItem } = carregar(db, false);
    await deleteItem('medicao', 0);
    expect(db.medicao).toHaveLength(1);
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(0);
  });

  it('excluir adiantamento/medição sem compensação segue o fluxo atual', async () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicaoCompensada({
      pgtoStatus: 'Pendente', valpago: 0, compensado: undefined,
      liquido: undefined, compensadoDe: undefined
    })];
    const { deleteItem, confirmacoes } = carregar(db);
    await deleteItem('medicao', 0);
    await deleteItem('financeiro', 0);
    expect(confirmacoes.map(c => c.mensagem))
      .toEqual(['Remover este registro?', 'Remover este registro?']);
    expect(db.medicao).toHaveLength(0);
    expect(db.financeiro).toHaveLength(0);
  });
});

describe('cliente — setMedicaoAprovacao (rejeitar)', () => {
  function carregar(DB, confirmar = true) {
    const confirmacoes = [];
    const codigo = trecho('async function setMedicaoAprovacao(', '// Confirma que o serviço');
    const fakeWindow = { medicaoServiceKey: () => '', reverterCompensacaoMedicao };
    const fabrica = new Function(
      'window', 'DB', 'document', 'sessionStorage', 'persistDB', 'renderMedicao',
      'openMedicaoHistorico', 'renderFinanceiro', 'renderDashboard', 'toast',
      'confirmarAcao', 'fmt', 'parseMoney', 'getTodayBR', 'medicaoPapelSessao',
      codigo + '\nreturn { setMedicaoAprovacao };'
    );
    const api = fabrica(
      fakeWindow, DB, { getElementById: () => null },
      { getItem: () => '{}' }, async () => {}, () => {}, () => {}, () => {}, () => {},
      () => {}, async (opcoes) => { confirmacoes.push(opcoes); return confirmar; },
      fmt, parseMoney, () => '13/12/2026', () => 'admin'
    );
    return { ...api, confirmacoes };
  }

  it('rejeitar compensada reverte: pendente volta, líquido estornado', async () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicaoCompensada()];
    const { setMedicaoAprovacao, confirmacoes } = carregar(db);
    await setMedicaoAprovacao(0, 'Rejeitada');
    expect(confirmacoes[0].mensagem).toContain('R$ 2.000,00');
    expect(confirmacoes[0].mensagem).toContain('voltam a ficar pendentes');
    expect(db.medicao[0]).toMatchObject({
      aprovacao: 'Rejeitada', pgtoStatus: 'Pendente', valpago: 0
    });
    expect('compensado' in db.medicao[0]).toBe(false);
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(2000);
    expect(caixa(db)).toBe(2000);
  });

  it('rejeitar sem compensação mantém a mensagem e o comportamento atuais', async () => {
    const db = baseDb();
    db.medicao = [medicaoCompensada({
      pgtoStatus: 'Pendente', valpago: 0, compensado: undefined,
      liquido: undefined, compensadoDe: undefined
    })];
    const { setMedicaoAprovacao, confirmacoes } = carregar(db);
    await setMedicaoAprovacao(0, 'Rejeitada');
    expect(confirmacoes[0].mensagem)
      .toBe('Rejeitar esta medição? Ela deixa de contar como custo e como avanço físico.');
    expect(db.medicao[0]).toMatchObject({ aprovacao: 'Rejeitada', pgtoStatus: 'Pendente' });
  });
});

describe('cliente — editar medição compensada (saveMedicao)', () => {
  function carregar(DB, campos = {}) {
    const valores = {
      'md-semana': '2026-12-12', 'md-obra': 'OB1', 'md-orc-key': 'svc-a',
      'md-servico': 'Estrutura', 'md-qreal': '8', 'md-edit-idx': '0',
      'md-qprev': '100', 'md-vunit': '500', 'md-unid': 'm²', 'md-obs': '',
      'md-pgto-status': 'Pago', 'md-valpago': '2000', 'md-retr-qtd': '0',
      ...campos
    };
    const document = { getElementById: (id) => (id in valores ? { value: valores[id] } : null) };
    const fakeWindow = {
      aplicarCompensacaoMedicao: window.aplicarCompensacaoMedicao,
      previewCompensacaoMedicao: window.previewCompensacaoMedicao,
      reverterCompensacaoMedicao
    };
    const linha = { desc: 'Estrutura', etapa: 'Fundação', empreiteiro: 'Edmilson', unid: 'm²' };
    const codigo = trecho('async function saveMedicao(', 'async function editMedicao(');
    const fabrica = new Function(
      'window', 'document', 'DB', 'toast', 'parseEditIdx', 'medicaoLinhaOrcamento',
      'closeModal', 'persistDB', 'renderMedicao', 'renderFinanceiro', 'renderDashboard',
      'renderFotos', 'parseMoney', 'formatMoneyBR', 'fecharModalSalvo',
      codigo + '\nreturn { saveMedicao };'
    );
    return fabrica(
      fakeWindow, document, DB, () => {},
      (v) => { const n = Number(v); return Number.isInteger(n) && n >= 0 ? n : -1; },
      () => linha, () => {}, async () => {}, () => {}, () => {}, () => {}, () => {},
      parseMoney, formatMoneyBR, () => {}
    ).saveMedicao;
  }

  it('editar o valor para baixo recalcula a compensação (sem desconto órfão)', async () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.orcamento = [{ obra: 'OB1', etapa: 'Fundação', desc: 'Estrutura', empreiteiro: 'Edmilson', id: 'svc-a', vtotal: 10000 }];
    db.medicao = [medicaoCompensada()];
    await carregar(db, { 'md-qreal': '6' })();
    // Caixa já entregue (2.000) manda; compensação recalcula só a falta.
    expect(db.medicao[0]).toMatchObject({
      vtotal: 3000, pgtoStatus: 'Pago', compensado: 1000, liquido: 2000, valpago: 2000
    });
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(1000);
  });

  it('editar zerando o valor reverte a compensação em vez de deixá-la gravada', async () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.orcamento = [{ obra: 'OB1', etapa: 'Fundação', desc: 'Estrutura', empreiteiro: 'Edmilson', id: 'svc-a', vtotal: 10000 }];
    db.medicao = [medicaoCompensada()];
    await carregar(db, { 'md-vunit': '0' })();
    expect('compensado' in db.medicao[0]).toBe(false);
    expect(db.medicao[0]).toMatchObject({ pgtoStatus: 'Pendente', valpago: 0 });
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(2000);
  });

  it('saveFinanceiro guarda a edição antes de desviar para aprovação', () => {
    const codigo = trecho('async function saveFinanceiro(', 'async function editFinanceiro(');
    expect(codigo).toContain('bloqueioEdicaoAdiantamento');
    expect(codigo.indexOf('bloqueioEdicaoAdiantamento'))
      .toBeLessThan(codigo.indexOf('desviarParaAprovacao'));
    expect(codigo).not.toContain('confirm(');
  });
});

// ---------- servidor (aprovações) ----------

describe('servidor — guardas de adiantamento compensado', () => {
  const estadoBase = () => ({
    financeiro: [adiantamento()],
    orcamento: [{ obra: 'OB1', etapa: 'Fundação', desc: 'Estrutura', empreiteiro: 'Edmilson', id: 'svc-a', vtotal: 10000 }],
    medicao: [medicaoCompensada()],
    trabalhadores: []
  });
  const aplicar = (estado, tipo, payload) => aprovacoes.construirEfeitos(
    null, 't1', { tipo, payload, decididoPor: 'uid-admin' },
    estado, Date.UTC(2026, 11, 13)
  );

  it('compensadoDoAdiantamentoServidor espelha o cliente', () => {
    expect(aprovacoes.compensadoDoAdiantamentoServidor(estadoBase(), 0))
      .toMatchObject({ compensado: 2000, aCompensar: 0 });
    const livre = estadoBase();
    livre.medicao = [];
    expect(aprovacoes.compensadoDoAdiantamentoServidor(livre, 0)).toBeNull();
  });

  it('financeiro_status saindo de Pago bloqueia; parcial no compensado libera', () => {
    expect(() => aplicar(estadoBase(), 'financeiro_status',
      { indice: 0, status: 'Pendente', valpago: 0 }))
      .toThrow(/já foi compensado em R\$ 2000\.00/);
    expect(() => aplicar(estadoBase(), 'financeiro_status',
      { indice: 0, status: 'Parcial', valpago: 1000 }))
      .toThrow(/já foi compensado/);
    const efeitos = aplicar(estadoBase(), 'financeiro_status',
      { indice: 0, status: 'Parcial', valpago: 2000 });
    expect(efeitos.updates['tenants/t1/financeiro'][0])
      .toMatchObject({ status: 'Parcial', valpago: 2000 });
  });

  it('financeiro_lancamento editando compensado bloqueia (reaplicaria Pendente)', () => {
    expect(() => aplicar(estadoBase(), 'financeiro_lancamento', {
      indice: 0,
      lancamento: { obra: 'OB1', desc: 'Adiantamento', tipo: 'Adiantamento', prev: 2000, real: 2000 }
    })).toThrow(/já foi compensado/);
    // Sem compensação, o caminho segue como antes.
    const livre = estadoBase();
    livre.medicao = [];
    const efeitos = aplicar(livre, 'financeiro_lancamento', {
      indice: 0,
      lancamento: { obra: 'OB1', desc: 'Adiantamento', tipo: 'Adiantamento', prev: 2000, real: 2000 }
    });
    expect(efeitos.updates['tenants/t1/financeiro'][0].status).toBe('Pendente');
  });

  it('editar medição compensada no servidor: valor menor recalcula, sair de Pago estorna', () => {
    const menor = aplicar(estadoBase(), 'medicao_fechamento', {
      indice: 0,
      item: { ...medicaoCompensada(), qreal: 6, vunit: 500, pgtoStatus: 'Pago', valpago: 3000 }
    });
    expect(menor.updates['tenants/t1/medicao'][0]).toMatchObject({
      vtotal: 3000, compensado: 1000, liquido: 2000, valpago: 2000
    });

    const estorno = aplicar(estadoBase(), 'medicao_fechamento', {
      indice: 0,
      item: { ...medicaoCompensada(), qreal: 8, vunit: 500, pgtoStatus: 'Pendente', valpago: 0 }
    });
    const gravada = estorno.updates['tenants/t1/medicao'][0];
    expect(gravada.pgtoStatus).toBe('Pendente');
    expect('compensado' in gravada).toBe(false);
  });

  it('editar zerando o valor no servidor reverte em vez de ressuscitar o merge', () => {
    const efeitos = aplicar(estadoBase(), 'medicao_fechamento', {
      indice: 0,
      item: { ...medicaoCompensada(), qreal: 0, vunit: 500, pgtoStatus: 'Pago', valpago: 0 }
    });
    const gravada = efeitos.updates['tenants/t1/medicao'][0];
    expect('compensado' in gravada).toBe(false);
    expect(gravada).toMatchObject({ pgtoStatus: 'Pendente', valpago: 0 });
  });

  it('rejeitar a solicitação não aplica nada: medição compensada intacta', () => {
    // A decisão "rejeitado" só muda o status da solicitação; construirEfeitos
    // nunca roda para ela (podeAplicar exige aprovado), então a compensação
    // registrada permanece — rejeitar a solicitação não é rejeitar a medição.
    const decisao = aprovacoes.podeAplicar({
      status: 'rejeitado', tipo: 'medicao_fechamento', payload: {},
      decididoPor: 'uid-admin', solicitadoPor: 'uid-eng',
      decididoPorPapel: 'admin', expiraEm: Date.UTC(2027, 0, 1)
    }, Date.UTC(2026, 11, 13));
    expect(decisao.ok).toBe(false);
  });
});
