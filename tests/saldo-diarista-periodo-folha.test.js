// Divergência folha × modal (prints do Tony, 24/12/2026, Valdenir):
// Fechamento de Folha "Todas as Pendências" = 23 dias, R$ 1.610,00;
// modal de adiantamento = saldo histórico integral R$ 14.455,00 gerados
// − R$ 13.055,00 já pagos na presença = R$ 1.400,00. Diferença de
// R$ 210,00 = 3 diárias de R$ 70,00 pendentes que a folha conta e o
// histórico não (aqui reproduzidas antes da admissão cadastrada).
// Alinhamento: Vl. Previsto e lista de trabalhadores usam a folha
// aberta líquida; o histórico integral continua rotulado e a diferença
// sai decomposta por motivo.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { saldoDiarista } from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');

const valdenir = {
  cod: 'TR002', nome: 'Valdenir', funcao: 'Ajudante', vinculo: 'Diarista',
  diaria: 70, admissao: '2026-03-01', status: 'Ativo'
};

const dia = (data, over = {}) => ({
  data, obra: 'OB001', nome: 'Valdenir', trab: 'TR002', funcao: 'Ajudante',
  presenca: 'Presente', hnorm: 8, hextra: 0, diaria: 70, total: 70,
  pgtoStatus: 'Pendente', valpago: 0, ...over
});
const datas = (ini, n) => Array.from({ length: n }, (_, i) => {
  const d = new Date(`${ini}T12:00:00`);
  d.setDate(d.getDate() + i);
  return d.toISOString().slice(0, 10);
});

// Histórico do print: gerado 14.455 (206 dias × 70 + 1 meio período de 35),
// pago na presença 13.055 (186 × 70 + 35), pendente no histórico 1.400
// (20 × 70). Fora do histórico: 3 dias pendentes antes da admissão (210),
// que a folha conta — folha aberta 23 dias / 1.610.
const dbValdenir = () => ({
  trabalhadores: [valdenir],
  presenca: [
    ...datas('2026-02-24', 3).map(d => dia(d)),
    ...datas('2026-03-02', 186).map(d => dia(d, { pgtoStatus: 'Pago', valpago: 70 })),
    dia('2026-09-10', { presenca: 'Meio período', hnorm: 4, total: 35, pgtoStatus: 'Pago', valpago: 35 }),
    ...datas('2026-12-01', 20).map(d => dia(d))
  ],
  financeiro: []
});

describe('saldoDiarista — folha aberta × histórico integral', () => {
  it('reproduz o print: folha 23 dias/1.610, histórico 1.400, diferença 210 explicada', () => {
    const saldo = saldoDiarista(dbValdenir(), valdenir, {
      obra: 'OB001', data: '2026-12-24'
    });
    expect(saldo).toMatchObject({
      gerado: 14455, pagoPresenca: 13055, pagoManual: 0, saldo: 1400,
      folhaAbertaBruta: 1610, folhaAbertaDias: 23,
      folhaAbertaLiquida: 1610, folhaAbertaPositiva: 1610,
      diferencaFolhaHistorico: 210
    });
    expect(saldo.divergenciasFolhaHistorico).toEqual([
      { motivo: 'antes_da_admissao', valor: 210, dias: 3 }
    ]);
  });

  it('adiantamento já pago abate a folha aberta uma vez só', () => {
    const db = dbValdenir();
    db.financeiro = [{
      data: '2026-12-24', obra: 'OB001', tipo: 'Adiantamento',
      forn: 'Valdenir', trab: 'TR002', destino: 'trab:TR002',
      pagamentoDiarista: true, real: 610, status: 'Pago', valpago: 610
    }];
    const saldo = saldoDiarista(db, valdenir, { obra: 'OB001', data: '2026-12-24' });
    expect(saldo.folhaAbertaLiquida).toBe(1000);
    expect(saldo.saldo).toBe(790);
    expect(saldo.diferencaFolhaHistorico).toBe(210);
  });

  it('sem divergência, folha aberta e histórico fecham iguais', () => {
    const db = {
      trabalhadores: [valdenir],
      presenca: [
        dia('2026-12-20', { pgtoStatus: 'Pago', valpago: 70 }),
        dia('2026-12-21'),
        dia('2026-12-22', { pgtoStatus: 'Parcial', valpago: 20 })
      ],
      financeiro: []
    };
    const saldo = saldoDiarista(db, valdenir, { obra: 'OB001', data: '2026-12-24' });
    expect(saldo.saldo).toBe(120);
    expect(saldo.folhaAbertaLiquida).toBe(120);
    expect(saldo.folhaAbertaDias).toBe(2);
    expect(saldo.diferencaFolhaHistorico).toBe(0);
    expect(saldo.divergenciasFolhaHistorico).toEqual([]);
  });

  it('outros motivos de divergência são decompostos, não escondidos', () => {
    const db = {
      trabalhadores: [valdenir],
      presenca: [
        dia('2026-12-20'),
        dia('2026-12-28'), // depois da data do lançamento
        dia('2026-12-21', { presenca: 'Falta', hnorm: 0 }), // falta com total
        dia('2026-12-22', { pgtoStatus: 'pago', valpago: 70 }) // status não exato
      ],
      financeiro: []
    };
    const saldo = saldoDiarista(db, valdenir, { obra: 'OB001', data: '2026-12-24' });
    expect(saldo.saldo).toBe(70);
    expect(saldo.folhaAbertaBruta).toBe(140);
    expect(saldo.diferencaFolhaHistorico).toBe(70);
    // Falta com total e status 'pago' minusculo ja nao divergem: folha e
    // historico usam o mesmo custo de presenca e o mesmo status normalizado.
    expect(saldo.divergenciasFolhaHistorico).toEqual([
      { motivo: 'apos_a_data', valor: 70, dias: 1 }
    ]);
  });
});

describe('superfícies alinhadas no recorte da folha aberta', () => {
  it('modal preenche Vl. Previsto com a folha aberta e rotula o histórico', () => {
    expect(appSrc).toContain("setMoneyInput('fn-prev', saldo.folhaAbertaPositiva ?? saldo.saldoPositivo);");
    expect(appSrc).toContain('Folha aberta de ${t.nome} nesta obra:');
    expect(appSrc).toContain('Saldo histórico integral nesta obra até a data:');
    expect(appSrc).toContain('Diferença folha × histórico:');
  });

  it('lista de trabalhadores mostra a folha aberta, histórico no título', () => {
    expect(appSrc).toContain('saldoObj.folhaAbertaLiquida ?? saldoObj.saldo');
    expect(read('public/pages/trabalhadores.html')).toContain('<th>Saldo folha aberta</th>');
  });

  it('folha em lote abate adiantamento lançado e falta não gera devido', () => {
    expect(appSrc).toContain('window.alocacaoPagamentosDiarista(DB.financeiro');
    expect(appSrc).toContain("normNome(p.presenca) === 'falta'");
    expect(read('public/js/utils.module.js'))
      .toContain('window.alocacaoPagamentosDiarista = alocacaoPagamentosDiarista;');
  });
});
