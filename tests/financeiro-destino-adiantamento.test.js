// tests/financeiro-destino-adiantamento.test.js
// Regressão do resgate de 50f1fd1 + 5c92b23 + be756ea + 73d8e64:
// destino do valor no lançamento financeiro (trabalhador/empreiteiro),
// adiantamento do empreiteiro somando na linha do orçamento com sinalização
// de excesso e indicador "A compensar" (pago x produção medida).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildOrcamentoBoard, parseMoney } from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');
const trecho = (src, inicio, fim) => src.slice(src.indexOf(inicio), src.indexOf(fim, src.indexOf(inicio)));

// Extrai e executa os helpers de vínculo do app_core.js de verdade.
function helpersVinculo() {
  const bloco = trecho(appSrc, 'function normNome(', 'function popularDestinoFinanceiro(');
  const factory = new Function('parseMoney', `
    ${bloco}
    return { normNome, finVinculadoAoTrabalhador, finValorEntrada, finEntradaPaga };
  `);
  return factory(parseMoney);
}

const baseDb = () => ({
  financeiro: [], presenca: [], almocos: [], compras: [],
  medicao: [], orcamento: [], trabalhadores: []
});

describe('financeiro — destino do valor persiste', () => {
  it('modal financeiro tem o seletor de destino', () => {
    const modal = read('public/modals/modal-financeiro.html');
    expect(modal).toContain('id="fn-destino"');
    expect(modal).toContain('onchange="onFinDestinoChange()"');
    expect(modal).toContain('Avulso (sem vínculo)');
  });

  it('saveFinanceiro grava trab (código) e destino (escolha exata)', () => {
    const save = trecho(appSrc, 'async function saveFinanceiro(', 'async function editFinanceiro(');
    expect(save).toContain("destinoVal.startsWith('trab:')");
    expect(save).toContain("destinoVal.startsWith('emp:')");
    expect(save).toContain('if (trabCod) data.trab = trabCod;');
    expect(save).toContain('if (destinoSalvo) data.destino = destinoSalvo;');
    // O vínculo é opcional: erro no destino nunca impede o salvamento.
    expect(save).toContain('destino do valor ignorado');
  });

  it('editFinanceiro restaura o destino gravado ao reabrir', () => {
    const edit = trecho(appSrc, 'async function editFinanceiro(', 'function calcFinDiff(');
    const bloco = edit.length > 200 ? edit
      : appSrc.slice(appSrc.indexOf('async function editFinanceiro('), appSrc.indexOf('async function editFinanceiro(') + 6000);
    expect(bloco).toContain('popularDestinoFinanceiro(desejado)');
    expect(bloco).toContain("let desejado = f.destino || '';");
    expect(bloco).toContain("'trab:' + t.cod");
  });

  it('lançamento novo não herda destino antigo em silêncio', () => {
    const ini = appSrc.indexOf("if (id === 'modal-financeiro')");
    const open = appSrc.slice(ini, ini + 600);
    expect(open).toContain("destinoNovo.value = ''");
    expect(open).toContain('popularDestinoFinanceiro()');
  });
});

describe('financeiro — vínculo com o trabalhador', () => {
  const { finVinculadoAoTrabalhador, finValorEntrada, finEntradaPaga } = helpersVinculo();
  const t = { cod: 'TR001', nome: 'Edmilson Sousa', admissao: '2026-12-01' };

  it('vincula pelo código gravado (destino trab:)', () => {
    expect(finVinculadoAoTrabalhador({ trab: 'TR001', tipo: 'Adiantamento', data: '2026-12-05' }, t)).toBe(true);
    expect(finVinculadoAoTrabalhador({ trab: 'TR999', tipo: 'Adiantamento', data: '2026-12-05' }, t)).toBe(false);
  });

  it('registros antigos sem código casam pelo nome (adiantamento/empreiteiro)', () => {
    expect(finVinculadoAoTrabalhador({ tipo: 'Adiantamento', forn: 'edmilson sousa', data: '2026-12-05' }, t)).toBe(true);
    expect(finVinculadoAoTrabalhador({ tipo: 'Empreiteiro', forn: 'Edmilson Sousa', data: '2026-12-05' }, t)).toBe(true);
    expect(finVinculadoAoTrabalhador({ tipo: 'Material', forn: 'Edmilson Sousa', data: '2026-12-05' }, t)).toBe(false);
    expect(finVinculadoAoTrabalhador({ source: 'pre', forn: 'Edmilson Sousa', data: '2026-12-05' }, t)).toBe(true);
  });

  it('não vincula lançamento anterior à admissão (código reaproveitado)', () => {
    expect(finVinculadoAoTrabalhador({ trab: 'TR001', tipo: 'Adiantamento', data: '2026-11-30' }, t)).toBe(false);
    expect(finVinculadoAoTrabalhador({ trab: 'TR001', tipo: 'Adiantamento', data: '2026-12-01' }, t)).toBe(true);
  });

  it('valor da entrada: parcial usa valpago; pago usa valpago/real/prev via parseMoney', () => {
    expect(finValorEntrada({ status: 'Parcial', valpago: 400, real: 1000 })).toBe(400);
    expect(finValorEntrada({ status: 'Pago', real: 1000 })).toBe(1000);
    expect(finValorEntrada({ status: 'Pago', prev: 700 })).toBe(700);
    expect(finValorEntrada({ status: 'Pago', real: '1.234,56' })).toBe(1234.56);
    expect(finEntradaPaga({ status: 'Pago' })).toBe(true);
    expect(finEntradaPaga({ status: 'Parcial' })).toBe(true);
    expect(finEntradaPaga({ status: 'Pendente' })).toBe(false);
  });

  it('modal do trabalhador lista as entradas vinculadas', () => {
    const modal = read('public/modals/modal-trabalhador.html');
    expect(modal).toContain('id="tr-fin-historico"');
    const edit = trecho(appSrc, 'async function editTrabalhador(', 'function savePresenca(');
    expect(edit).toContain('finVinculadoAoTrabalhador(f, t)');
    expect(edit).toContain('entradasTrab.slice(0, 10)');
  });
});

describe('orçamento — adiantamento do empreiteiro soma na linha', () => {
  it('soma na linha, sinaliza excesso e conta uma vez no subtotal (com etapa)', () => {
    const db = baseDb();
    db.orcamento = [{ obra: 'OB1', etapa: 'Fundação', desc: 'Sapatas', empreiteiro: 'Edmilson', qtd: 10, vunit: 100, vtotal: 1000, id: 'svc-a' }];
    db.financeiro = [{ obra: 'OB1', etapa: 'Fundação', tipo: 'Adiantamento', forn: 'Edmilson', destino: 'emp:Edmilson', real: 1200, status: 'Pago' }];

    const board = buildOrcamentoBoard(db, { obra: 'OB1' });
    const linha = board.linhas[0];
    expect(linha.adiantamento).toBe(1200);
    expect(linha.pago).toBe(1200);
    expect(linha.excesso).toBe(200);
    // Não duplica: subtotal/total contam o adiantamento uma única vez.
    expect(board.grupos[0].subtotais.pago).toBe(1200);
    expect(board.totais.pago).toBe(1200);
    expect(board.grupos[0].semVinculo?.pago || 0).toBe(0);
  });

  it('distribui entre as linhas do empreiteiro e a sobra vai para a última', () => {
    const db = baseDb();
    db.orcamento = [
      { obra: 'OB1', etapa: 'Fundação', desc: 'A', empreiteiro: 'Edmilson', qtd: 6, vtotal: 600, id: 'svc-a' },
      { obra: 'OB1', etapa: 'Fundação', desc: 'B', empreiteiro: 'Edmilson', qtd: 6, vtotal: 600, id: 'svc-b' }
    ];
    db.financeiro = [{ obra: 'OB1', tipo: 'Adiantamento', forn: 'Edmilson', real: 900, status: 'Pago' }];

    const board = buildOrcamentoBoard(db, { obra: 'OB1' });
    expect(board.linhas[0].adiantamento).toBe(600);
    expect(board.linhas[1].adiantamento).toBe(300);
    expect(board.linhas[0].excesso).toBe(0);
    expect(board.linhas[1].excesso).toBe(0);

    db.financeiro[0].real = 1500;
    const board2 = buildOrcamentoBoard(db, { obra: 'OB1' });
    expect(board2.linhas[0].adiantamento).toBe(600);
    expect(board2.linhas[1].adiantamento).toBe(900);
    expect(board2.linhas[1].excesso).toBe(300);
  });

  it('parcial soma só o valpago e o pendente fica no sem vínculo', () => {
    const db = baseDb();
    db.orcamento = [{ obra: 'OB1', etapa: 'Fundação', desc: 'Sapatas', empreiteiro: 'Edmilson', qtd: 10, vtotal: 1000, id: 'svc-a' }];
    db.financeiro = [{ obra: 'OB1', etapa: 'Fundação', tipo: 'Adiantamento', forn: 'Edmilson', real: 1000, valpago: 400, status: 'Parcial' }];

    const board = buildOrcamentoBoard(db, { obra: 'OB1' });
    expect(board.linhas[0].adiantamento).toBe(400);
    expect(board.linhas[0].pago).toBe(400);
    expect(board.grupos[0].subtotais.pago).toBe(400);
    expect(board.grupos[0].subtotais.aPagar).toBe(600);
  });

  it('pendente não soma; com serviceId conta pelo vínculo direto, sem duplicar', () => {
    const db = baseDb();
    db.orcamento = [{ obra: 'OB1', etapa: 'Fundação', desc: 'Sapatas', empreiteiro: 'Edmilson', qtd: 10, vtotal: 1000, id: 'svc-a' }];
    db.financeiro = [
      { obra: 'OB1', etapa: 'Fundação', tipo: 'Adiantamento', forn: 'Edmilson', real: 500, status: 'Pendente' },
      { obra: 'OB1', etapa: 'Fundação', tipo: 'Adiantamento', forn: 'Edmilson', serviceId: 'svc-a', real: 300, status: 'Pago' }
    ];

    const board = buildOrcamentoBoard(db, { obra: 'OB1' });
    expect(board.linhas[0].adiantamento).toBe(0);
    expect(board.linhas[0].pago).toBe(300);
  });

  it('beneficiário fora do orçamento continua custo sem vínculo da etapa', () => {
    const db = baseDb();
    db.orcamento = [{ obra: 'OB1', etapa: 'Fundação', desc: 'Sapatas', empreiteiro: 'Edmilson', qtd: 10, vtotal: 1000, id: 'svc-a' }];
    db.financeiro = [{ obra: 'OB1', etapa: 'Fundação', tipo: 'Adiantamento', forn: 'Desconhecido', real: 400, status: 'Pago' }];

    const board = buildOrcamentoBoard(db, { obra: 'OB1' });
    expect(board.linhas[0].adiantamento).toBe(0);
    expect(board.linhas[0].pago).toBe(0);
    expect(board.grupos[0].semVinculo.pago).toBe(400);
    expect(board.grupos[0].subtotais.pago).toBe(400);
  });

  it('vincula pelo código do trabalhador mesmo com beneficiário divergente', () => {
    const db = baseDb();
    db.trabalhadores = [{ cod: 'TR001', nome: 'Edmilson' }];
    db.orcamento = [{ obra: 'OB1', etapa: 'Fundação', desc: 'Sapatas', empreiteiro: 'Edmilson', qtd: 10, vtotal: 1000, id: 'svc-a' }];
    db.financeiro = [{ obra: 'OB1', etapa: 'Fundação', tipo: 'Adiantamento', forn: 'Apelido', trab: 'TR001', destino: 'trab:TR001', real: 250, status: 'Pago' }];

    const board = buildOrcamentoBoard(db, { obra: 'OB1' });
    expect(board.linhas[0].adiantamento).toBe(250);
    expect(board.grupos[0].subtotais.pago).toBe(250);
  });
});

describe('orçamento — indicador a compensar (pago x produção)', () => {
  it('aCompensar = pago (com adiantamento) − produção medida', () => {
    const db = baseDb();
    db.orcamento = [{ obra: 'OB1', etapa: 'Fundação', desc: 'Sapatas', empreiteiro: 'Edmilson', qtd: 20, vtotal: 2000, id: 'svc-a' }];
    db.medicao = [{ obra: 'OB1', etapa: 'Fundação', servico: 'Sapatas', serviceId: 'svc-a', qreal: 8, vtotal: 800, pgtoStatus: 'Pendente' }];
    db.financeiro = [{ obra: 'OB1', etapa: 'Fundação', tipo: 'Adiantamento', forn: 'Edmilson', real: 1200, status: 'Pago' }];

    const board = buildOrcamentoBoard(db, { obra: 'OB1' });
    const resumo = board.linhas[0].resumoEmpreiteiro;
    expect(resumo).toBeTruthy();
    expect(resumo.pago).toBe(1200);
    expect(resumo.medido).toBe(800);
    expect(resumo.aCompensar).toBe(400);
    expect(board.resumoEmpreiteiros).toHaveLength(1);
  });

  it('pago abaixo da produção: aCompensar é zero', () => {
    const db = baseDb();
    db.orcamento = [{ obra: 'OB1', etapa: 'Fundação', desc: 'Sapatas', empreiteiro: 'Edmilson', qtd: 20, vtotal: 2000, id: 'svc-a' }];
    db.medicao = [{ obra: 'OB1', etapa: 'Fundação', servico: 'Sapatas', serviceId: 'svc-a', qreal: 8, vtotal: 800, pgtoStatus: 'Pendente' }];
    db.financeiro = [{ obra: 'OB1', etapa: 'Fundação', tipo: 'Adiantamento', forn: 'Edmilson', real: 500, status: 'Pago' }];

    const board = buildOrcamentoBoard(db, { obra: 'OB1' });
    expect(board.linhas[0].resumoEmpreiteiro.aCompensar).toBe(0);
    expect(board.linhas[0].excesso).toBe(0);
  });
});
