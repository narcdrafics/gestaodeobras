// tests/medicao-compensacao.test.js
// Branch 2 do plano de adiantamentos a empreiteiros: compensação registrada
// na baixa da medição (transição para Pago). Sem teto percentual; compensa o
// pendente do contrato (obra + empreiteiro) até o valor da medição, líquido
// nunca negativo, resto continua pendente, FIFO entre adiantamentos.
// `valpago` passa a ser o caixa (líquido); `compensado`/`compensadoDe`/
// `liquido` ficam gravados na medição. Medição antiga sem o campo não é
// reescrita. Parcial também compensa (25/12/2026): caixa explícito
// primeiro, compensação preenche a falta respeitando a fila.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  adiantamentoPendente, previewCompensacaoMedicao, aplicarCompensacaoMedicao,
  buildFinanceEntries, buildOrcamentoBoard, parseMoney, formatMoneyBR
} from './utils_wrapper.js';
import aprovacoes from '../functions/aprovacoes.js';

const root = path.resolve(import.meta.dirname, '..');

const baseDb = () => ({
  financeiro: [], presenca: [], almocos: [], compras: [],
  medicao: [], orcamento: [], trabalhadores: []
});

const adiantamento = (extra = {}) => ({
  obra: 'OB1', etapa: 'Fundação', tipo: 'Adiantamento', forn: 'Edmilson',
  data: '2026-12-10', real: 2000, status: 'Pago', ...extra
});

const medicao = (extra = {}) => ({
  obra: 'OB1', etapa: 'Fundação', servico: 'Estrutura', serviceId: 'svc-a',
  equipe: 'Edmilson', semana: '2026-12-12', vtotal: 4000,
  pgtoStatus: 'Pendente', valpago: 0, aprovacao: 'Aprovada', ...extra
});

describe('compensação na baixa — exemplo canônico ponta a ponta', () => {
  // Contrato 10.000; medição 1 de 3.000 paga; adiantamento de 2.000;
  // medição 2 de 4.000 baixa líquido 2.000; executado = pago = 7.000,
  // saldo 3.000, pendente 0.
  it('medição 2 compensa 2.000, paga 2.000 em caixa e o board fecha em 7.000', () => {
    const db = baseDb();
    db.orcamento = [{ obra: 'OB1', etapa: 'Fundação', desc: 'Estrutura', empreiteiro: 'Edmilson', qtd: 1, vtotal: 10000, id: 'svc-a' }];
    db.medicao = [
      medicao({ qreal: 0.3, vtotal: 3000, pgtoStatus: 'Pago', valpago: 3000 }),
      medicao({ qreal: 0.4, vtotal: 4000 })
    ];
    db.financeiro = [adiantamento()];

    const resultado = aplicarCompensacaoMedicao(db, db.medicao[1], { excludeIdx: 1 });
    expect(resultado).toMatchObject({
      compensado: 2000, liquido: 2000, aPagarAgora: 2000,
      pendenteAntes: 2000, pendenteDepois: 0
    });
    expect(db.medicao[1]).toMatchObject({
      pgtoStatus: 'Pago', compensado: 2000, liquido: 2000, valpago: 2000
    });
    expect(db.medicao[1].compensadoDe).toEqual([
      { idx: 0, data: '2026-12-10', forn: 'Edmilson', desc: '', valor: 2000 }
    ]);
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(0);

    // Financeiro reconhece o líquido: pago (caixa) 7.000, nada a pagar, e o
    // total (custo) também fecha 7.000 — a branch 3 tirou o adiantamento
    // do custo (antes o total somava 9.000).
    const fin = buildFinanceEntries(db.financeiro, [], db.medicao, []);
    expect(fin.kpis.pago).toBe(7000);
    expect(fin.kpis.aPagar).toBe(0);
    expect(fin.kpis.total).toBe(7000);
    const entryMed2 = fin.all.find(e => e.source === 'med' && e.idx === 1);
    expect(entryMed2).toMatchObject({ valor: 4000, compensado: 2000, liquido: 2000, jaPago: 2000, pendente: 0 });

    // Board não soma 9.000 de pago: executado = pago = 7.000, saldo 3.000.
    const board = buildOrcamentoBoard(db, { obra: 'OB1' });
    expect(board.linhas[0].medidoValor).toBe(7000);
    expect(board.linhas[0].pago).toBe(7000);
    expect(board.linhas[0].diferenca).toBe(3000);
    expect(board.linhas[0].resumoEmpreiteiro.aCompensar).toBe(0);
    expect(board.linhas[0].resumoEmpreiteiro.adiantamentoPendente).toBe(0);
  });

  it('prévia não muta a medição', () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    const m = medicao();
    db.medicao = [m];
    const previa = previewCompensacaoMedicao(db, m);
    expect(previa).toMatchObject({ compensado: 2000, liquido: 2000, aPagarAgora: 2000 });
    expect(m.pgtoStatus).toBe('Pendente');
    expect(m.compensado).toBeUndefined();
  });
});

describe('compensação na baixa — casos da regra', () => {
  it('medição menor que o pendente: líquido zero, resto continua pendente', () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicao({ vtotal: 1500 })];
    const r = aplicarCompensacaoMedicao(db, db.medicao[0]);
    expect(r).toMatchObject({ compensado: 1500, liquido: 0, aPagarAgora: 0, pendenteDepois: 500 });
    expect(db.medicao[0]).toMatchObject({ pgtoStatus: 'Pago', valpago: 0, compensado: 1500 });
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(500);
    const entry = buildFinanceEntries([], [], db.medicao, []).all[0];
    expect(entry).toMatchObject({ jaPago: 0, pendente: 0, status: 'Pago' });
  });

  it('FIFO entre dois adiantamentos: consome o mais antigo primeiro', () => {
    const db = baseDb();
    db.financeiro = [
      adiantamento({ real: 800, data: '2026-12-05', desc: 'segundo' }),
      adiantamento({ real: 1200, data: '2026-12-01', desc: 'primeiro', id: 'fin-1' })
    ];
    db.medicao = [medicao({ vtotal: 1500 })];
    const r = aplicarCompensacaoMedicao(db, db.medicao[0]);
    expect(r.compensado).toBe(1500);
    expect(db.medicao[0].compensadoDe).toEqual([
      { idx: 1, id: 'fin-1', data: '2026-12-01', forn: 'Edmilson', desc: 'primeiro', valor: 1200 },
      { idx: 0, data: '2026-12-05', forn: 'Edmilson', desc: 'segundo', valor: 300 }
    ]);
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(500);
  });

  it('compensação anterior com referência consome o pool antes da nova', () => {
    const db = baseDb();
    db.financeiro = [
      adiantamento({ real: 1200, data: '2026-12-01' }),
      adiantamento({ real: 800, data: '2026-12-05' })
    ];
    db.medicao = [
      medicao({ vtotal: 1000, pgtoStatus: 'Pago', valpago: 0, compensado: 1000, liquido: 0,
        compensadoDe: [{ idx: 0, data: '2026-12-01', forn: 'Edmilson', desc: '', valor: 1000 }] }),
      medicao({ vtotal: 1500 })
    ];
    const r = aplicarCompensacaoMedicao(db, db.medicao[1], { excludeIdx: 1 });
    expect(r.compensado).toBe(1000);
    expect(db.medicao[1].compensadoDe.map(x => [x.idx, x.valor])).toEqual([[0, 200], [1, 800]]);
    expect(db.medicao[1].valpago).toBe(500);
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(0);
  });

  it('baixa em lote sequencial: a segunda medição enxerga a compensação da primeira', () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicao({ vtotal: 1500 }), medicao({ vtotal: 1500 })];
    aplicarCompensacaoMedicao(db, db.medicao[0], { excludeIdx: 0 });
    aplicarCompensacaoMedicao(db, db.medicao[1], { excludeIdx: 1 });
    expect(db.medicao[0]).toMatchObject({ compensado: 1500, valpago: 0 });
    expect(db.medicao[1]).toMatchObject({ compensado: 500, liquido: 1000, valpago: 1000 });
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(0);
  });

  it('sem pendente, paga o bruto como antes (compensado zero registrado)', () => {
    const db = baseDb();
    db.medicao = [medicao()];
    const r = aplicarCompensacaoMedicao(db, db.medicao[0]);
    expect(r).toMatchObject({ compensado: 0, liquido: 4000, aPagarAgora: 4000 });
    expect(db.medicao[0]).toMatchObject({ pgtoStatus: 'Pago', valpago: 4000, compensado: 0, compensadoDe: [] });
  });

  it('outra obra, outro empreiteiro e medição avulsa sem equipe não compensam', () => {
    const db = baseDb();
    db.financeiro = [adiantamento(), adiantamento({ forn: 'Outro', real: 9000 })];
    const outraObra = medicao({ obra: 'OB2' });
    expect(previewCompensacaoMedicao(db, outraObra).compensado).toBe(0);
    const avulsa = medicao({ serviceId: '', equipe: '' });
    delete avulsa.serviceId;
    expect(previewCompensacaoMedicao(db, avulsa).compensado).toBe(0);
    const outro = medicao({ equipe: 'Outro' });
    expect(previewCompensacaoMedicao(db, outro).compensado).toBe(9000 > 4000 ? 4000 : 9000);
  });

  it('medição rejeitada não compensa', () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    expect(previewCompensacaoMedicao(db, medicao({ aprovacao: 'Rejeitada' }))).toBeNull();
  });

  it('parcial anterior em caixa reduz o teto da compensação na baixa final', () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicao({ pgtoStatus: 'Parcial', valpago: 1000 })];
    const r = aplicarCompensacaoMedicao(db, db.medicao[0], { caixaAntes: 1000 });
    expect(r).toMatchObject({ compensado: 2000, liquido: 2000, aPagarAgora: 1000, valpago: 2000 });

    const db2 = baseDb();
    db2.financeiro = [adiantamento()];
    db2.medicao = [medicao({ pgtoStatus: 'Parcial', valpago: 3500 })];
    const r2 = aplicarCompensacaoMedicao(db2, db2.medicao[0], { caixaAntes: 3500 });
    expect(r2).toMatchObject({ compensado: 500, liquido: 3500, aPagarAgora: 0, valpago: 3500, pendenteDepois: 1500 });
  });
});

describe('migração suave — medição antiga sem campo compensado', () => {
  it('antiga paga não desconta do pendente nem é reescrita; financeiro mantém Pago = total', () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    const antiga = medicao({ vtotal: 3000, pgtoStatus: 'Pago', valpago: 0 });
    delete antiga.aprovacao;
    db.medicao = [antiga, medicao()];
    const entryAntiga = buildFinanceEntries([], [], [antiga], []).all[0];
    expect(entryAntiga.jaPago).toBe(3000);
    aplicarCompensacaoMedicao(db, db.medicao[1], { excludeIdx: 1 });
    expect(db.medicao[1].compensado).toBe(2000);
    expect('compensado' in antiga).toBe(false);
  });
});

// ---------- Fiação nos caminhos reais de baixa ----------

const appSrc = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');

describe('finApplyPaid — baixa individual/grupo/lote compensa e paga o líquido', () => {
  const codigo = appSrc.slice(
    appSrc.indexOf('function finApplyPaid(entry) {'),
    appSrc.indexOf('async function finAfterPayment() {')
  );
  function carregar(DB) {
    const fabrica = new Function('window', 'DB', 'parseMoney',
      codigo + '\nreturn { finApplyPaid };');
    return fabrica({ aplicarCompensacaoMedicao }, DB, parseMoney).finApplyPaid;
  }

  it('lote: duas medições, adiantamento de 2.000', () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicao({ vtotal: 1500 }), medicao({ vtotal: 1500 })];
    const finApplyPaid = carregar(db);
    expect(finApplyPaid({ source: 'med', idx: 0, status: 'Pendente', pendente: 1500, valor: 1500 })).toBe(true);
    expect(finApplyPaid({ source: 'med', idx: 1, status: 'Pendente', pendente: 1500, valor: 1500 })).toBe(true);
    expect(db.medicao[0]).toMatchObject({ pgtoStatus: 'Pago', compensado: 1500, valpago: 0 });
    expect(db.medicao[1]).toMatchObject({ pgtoStatus: 'Pago', compensado: 500, valpago: 1000 });
  });
});

describe('saveMedicao — Pago e Parcial compensam; antiga paga não reescreve', () => {
  const codigoSave = appSrc.slice(
    appSrc.indexOf('async function saveMedicao() {'),
    appSrc.indexOf('async function editMedicao(idx) {')
  );
  function carregar(DB, campos = {}) {
    const valores = {
      'md-semana': '2026-12-12', 'md-obra': 'OB1', 'md-orc-key': 'svc-a',
      'md-servico': 'Estrutura', 'md-qreal': '8', 'md-edit-idx': '-1',
      'md-qprev': '100', 'md-vunit': '500', 'md-unid': 'm²', 'md-obs': '',
      'md-pgto-status': 'Pago', 'md-valpago': '4000', 'md-retr-qtd': '0',
      ...campos
    };
    const document = { getElementById: (id) => (id in valores ? { value: valores[id] } : null) };
    const fakeWindow = { aplicarCompensacaoMedicao, previewCompensacaoMedicao };
    const linha = { desc: 'Estrutura', etapa: 'Fundação', empreiteiro: 'Edmilson', unid: 'm²' };
    const fabrica = new Function(
      'window', 'document', 'DB', 'toast', 'parseEditIdx', 'medicaoLinhaOrcamento',
      'closeModal', 'persistDB', 'renderMedicao', 'renderFinanceiro', 'renderDashboard',
      'renderFotos', 'parseMoney', 'formatMoneyBR', 'fecharModalSalvo',
      codigoSave + '\nreturn { saveMedicao };'
    );
    return fabrica(
      fakeWindow, document, DB, () => {},
      (v) => { const n = Number(v); return Number.isInteger(n) && n >= 0 ? n : -1; },
      () => linha, () => {}, async () => {}, () => {}, () => {}, () => {}, () => {},
      parseMoney, formatMoneyBR, () => {}
    ).saveMedicao;
  }

  it('nova medição nasce pendente de aprovação: Pago não compensa antes de aprovada', async () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.orcamento = [{ obra: 'OB1', etapa: 'Fundação', desc: 'Estrutura', empreiteiro: 'Edmilson', id: 'svc-a', vtotal: 10000 }];
    await carregar(db)();
    expect(db.medicao[0]).toMatchObject({
      aprovacao: 'Pendente', pgtoStatus: 'Pago', vtotal: 4000, valpago: 4000
    });
    expect('compensado' in db.medicao[0]).toBe(false);
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(2000);
  });

  it('salvar como Parcial registra compensação sobre a falta', async () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicao()];
    await carregar(db, {
      'md-edit-idx': '0', 'md-pgto-status': 'Parcial', 'md-valpago': '500'
    })();
    // Caixa 500 primeiro; pool 2.000 compensa parte da falta de 3.500.
    expect(db.medicao[0]).toMatchObject({
      pgtoStatus: 'Parcial', valpago: 500, compensado: 2000, liquido: 2000
    });
  });

  it('editar medição antiga já paga sem campo não compensa retroativamente', async () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicao({ pgtoStatus: 'Pago', valpago: 4000 })];
    await carregar(db, { 'md-edit-idx': '0' })();
    expect(db.medicao[0].valpago).toBe(4000);
    expect('compensado' in db.medicao[0]).toBe(false);
  });

  it('sair de Pago estorna a compensação registrada', async () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicao({ pgtoStatus: 'Pago', valpago: 2000, compensado: 2000, liquido: 2000, compensadoDe: [] })];
    await carregar(db, { 'md-edit-idx': '0', 'md-pgto-status': 'Pendente', 'md-valpago': '0' })();
    expect(db.medicao[0].pgtoStatus).toBe('Pendente');
    expect('compensado' in db.medicao[0]).toBe(false);
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(2000);
  });
});

describe('Pix — QR pelo líquido e líquido zero sem caixa', () => {
  const pixSrc = fs.readFileSync(path.join(root, 'public/js/pix_ui.js'), 'utf8');
  function carregar(DB) {
    const payloads = [];
    const els = {};
    const el = (id) => (els[id] ||= { textContent: '', innerHTML: '' });
    const fakeWindow = {
      aplicarCompensacaoMedicao, previewCompensacaoMedicao,
      _finPixQueue: null
    };
    const fabrica = new Function(
      'window', 'document', 'DB', 'toast', 'parseMoney', 'fmt', 'generatePixPayload',
      'openModal', 'closeModal', 'fecharModalSalvo', 'persistDB',
      'renderFinanceiro', 'renderDashboard', 'renderAlmocos', 'renderPresenca', 'renderMedicao',
      'prompt',
      pixSrc + '\nreturn { initiatePixPayment: window.initiatePixPayment, confirmPixPaid: window.confirmPixPaid };'
    );
    const api = fabrica(
      fakeWindow, { getElementById: el }, DB, () => {}, parseMoney,
      (v) => `R$ ${v}`,
      (chave, amount) => { payloads.push(amount); return `payload-${amount}`; },
      async () => {}, () => {}, () => {}, async () => {},
      () => {}, () => {}, () => {}, () => {}, () => {},
      () => 'chave-pix'
    );
    return { ...api, payloads };
  }

  it('inicia pelo líquido (2.000) e a confirmação registra a compensação', async () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicao()];
    const { initiatePixPayment, confirmPixPaid, payloads } = carregar(db);
    await initiatePixPayment('med', 0, { amount: 4000, bulk: true });
    expect(payloads).toEqual([2000]);
    await confirmPixPaid();
    expect(db.medicao[0]).toMatchObject({ pgtoStatus: 'Pago', compensado: 2000, liquido: 2000, valpago: 2000 });
  });

  it('líquido zero quita na iniciação, sem gerar Pix', async () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicao({ vtotal: 1500 })];
    const { initiatePixPayment, payloads } = carregar(db);
    await initiatePixPayment('med', 0);
    expect(payloads).toEqual([]);
    expect(db.medicao[0]).toMatchObject({ pgtoStatus: 'Pago', compensado: 1500, valpago: 0 });
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(500);
  });
});

describe('servidor (aprovações) — recalcula a compensação na aplicação', () => {
  const estadoBase = () => ({
    financeiro: [adiantamento()],
    orcamento: [{ obra: 'OB1', etapa: 'Fundação', desc: 'Estrutura', empreiteiro: 'Edmilson', id: 'svc-a', vtotal: 10000 }],
    medicao: [],
    trabalhadores: []
  });
  const aplicar = (estado, payload) => aprovacoes.construirEfeitos(
    null, 't1',
    { tipo: 'medicao_fechamento', payload, decididoPor: 'uid-admin' },
    estado, Date.UTC(2026, 11, 13)
  );

  it('medição criada como Pago com prévia velha: compensado recalculado', () => {
    const estado = estadoBase();
    const efeitos = aplicar(estado, {
      criar: true,
      item: { ...medicao(), qreal: 8, vunit: 500, pgtoStatus: 'Pago', valpago: 4000, compensado: 999 }
    });
    const gravada = efeitos.updates['tenants/t1/medicao'][0];
    expect(gravada).toMatchObject({ pgtoStatus: 'Pago', compensado: 2000, liquido: 2000, valpago: 2000 });
    expect(gravada.compensadoDe).toEqual([
      { idx: 0, data: '2026-12-10', forn: 'Edmilson', desc: '', valor: 2000 }
    ]);
  });

  it('medição antiga já paga sem campo não é reescrita no servidor', () => {
    const estado = estadoBase();
    estado.medicao = [medicao({ vtotal: 3000, pgtoStatus: 'Pago', valpago: 3000 })];
    const efeitos = aplicar(estado, {
      indice: 0,
      item: { ...medicao({ vtotal: 3000 }), qreal: 6, vunit: 500, pgtoStatus: 'Pago', valpago: 3000 }
    });
    const gravada = efeitos.updates['tenants/t1/medicao'][0];
    expect(gravada.valpago).toBe(3000);
    expect('compensado' in gravada).toBe(false);
  });

  it('sair de Pago no servidor estorna a compensação (merge não ressuscita)', () => {
    const estado = estadoBase();
    estado.medicao = [medicao({ pgtoStatus: 'Pago', valpago: 2000, compensado: 2000, liquido: 2000, compensadoDe: [] })];
    const efeitos = aplicar(estado, {
      indice: 0,
      item: { ...medicao(), qreal: 8, vunit: 500, pgtoStatus: 'Pendente', valpago: 0 }
    });
    const gravada = efeitos.updates['tenants/t1/medicao'][0];
    expect(gravada.pgtoStatus).toBe('Pendente');
    expect('compensado' in gravada).toBe(false);
  });
});
