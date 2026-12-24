// Print do Tony, 24/12/2026: Raimundo (Ajudante, diária R$ 70) presente
// seg/ter e meio período qua 23/12, mas o quadro semanal marcava
// "3d · R$ 210,00" — valor cheio. Correto: 2,5 diárias, R$ 175,00.
// Causa: trocar o status no modal não recalculava o total (onchange só
// chamava togglePresenca) e o save individual confiava no total do
// formulário; o total cheio gravado entrava em quadro, folha, financeiro
// e saldo porque getPresencaCusto confiava no total gravado.
// Correção: status recalcula, save tem teto, e meio período/informal têm
// teto metade+extra na regra central — total divergente antigo não entra
// em nenhuma soma. Presente mantém override manual; total manual menor
// que o calculado continua valendo.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  getPresencaCusto, presencaDiasTrabalhados, formatarDiasPresenca,
  saldoDiarista, buildFinanceEntries, summarizePresence,
  calcWeeklyPendingPayments, calcCustoObra, calcFechamentoCLT
} from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const appSrc = read('public/js/app_core.js');
const modalSrc = read('public/modals/modal-presenca.html');

const raimundo = {
  cod: 'TR023', nome: 'Raimundo', funcao: 'Ajudante', vinculo: 'Diarista',
  diaria: 70, admissao: '2026-01-01', status: 'Ativo'
};
// Como ficou gravado: meio período com total cheio de R$ 70.
const semanaPrint = () => ([
  { data: '2026-12-21', obra: 'OB001', trab: 'TR023', nome: 'Raimundo', funcao: 'Ajudante', presenca: 'Presente', hnorm: 8, hextra: 0, diaria: 70, total: 70, pgtoStatus: 'Pendente', valpago: 0 },
  { data: '2026-12-22', obra: 'OB001', trab: 'TR023', nome: 'Raimundo', funcao: 'Ajudante', presenca: 'Presente', hnorm: 8, hextra: 0, diaria: 70, total: 70, pgtoStatus: 'Pendente', valpago: 0 },
  { data: '2026-12-23', obra: 'OB001', trab: 'TR023', nome: 'Raimundo', funcao: 'Ajudante', presenca: 'Meio período', hnorm: 4, hextra: 0, diaria: 70, total: 70, pgtoStatus: 'Pendente', valpago: 0 }
]);

afterEach(() => { delete globalThis.DB; });

describe('print Raimundo: 2 dias cheios + meio período = 2,5d / R$ 175', () => {
  it('custo central corta o total cheio gravado no meio período', () => {
    const pres = semanaPrint();
    expect(pres.map(p => getPresencaCusto(p))).toEqual([70, 70, 35]);
    expect(pres.reduce((a, p) => a + presencaDiasTrabalhados(p), 0)).toBe(2.5);
    expect(formatarDiasPresenca(2.5)).toBe('2,5');
    expect(formatarDiasPresenca(3)).toBe('3');
  });

  it('financeiro, saldo/folha aberta, resumo e pendências da semana fecham em 175', () => {
    const pres = semanaPrint();
    const db = { trabalhadores: [raimundo], presenca: pres, financeiro: [], obras: [{ cod: 'OB001', nome: 'Timbumba' }] };

    const { all } = buildFinanceEntries([], pres, [], [], { trabalhadores: [raimundo] });
    const diarias = all.filter(e => e.source === 'pre');
    expect(diarias.map(e => e.custo)).toEqual([70, 70, 35]);
    expect(diarias.reduce((a, e) => a + e.pendente, 0)).toBe(175);
    expect(diarias.reduce((a, e) => a + e.diasPresenca, 0)).toBe(2.5);

    const saldo = saldoDiarista(db, raimundo, { obra: 'OB001', data: '2026-12-24' });
    expect(saldo.gerado).toBe(175);
    expect(saldo.folhaAbertaBruta).toBe(175);
    expect(saldo.folhaAbertaDias).toBe(2.5);
    expect(saldo.folhaAbertaLiquida).toBe(175);

    const resumo = summarizePresence(pres);
    expect(resumo.find(r => r.data === '2026-12-23')).toMatchObject({ total: 35, presentes: 1 });

    const pendentes = calcWeeklyPendingPayments(pres, db.obras, '2026-12-24');
    expect(pendentes).toEqual([
      { obraCod: 'OB001', obraNome: 'Timbumba', totalPendente: 175, count: 3 }
    ]);

    const custoObra = calcCustoObra(
      { ...db, medicao: [], almocos: [], orcamento: [] }, 'OB001',
      { dataInicio: '2026-12-21', dataFim: '2026-12-27' }
    );
    expect(custoObra.maoDeObra).toBe(175);
    expect(custoObra.diarias).toBe(2.5);
  });

  it('quadro semanal, registros, fechamento e folha usam a regra central', () => {
    expect(appSrc).toContain('workedDays += presencaDiasTrabalhados(p);');
    expect(appSrc).toContain('workedValue += (typeof window.trabalhadorCLT');
    expect(appSrc).toContain('getPresencaCusto(p);');
    expect(appSrc).toContain('${formatarDiasPresenca(workedDays)}d');
    expect(appSrc).toContain('porTrab[k].diasTrabalhados += presencaDiasTrabalhados(p);');
    expect(appSrc).toContain('saldos[key].diarias += presencaDiasTrabalhados(p);');
    expect(appSrc).not.toContain('workedValue += Number(p.total)');
  });
});

describe('origem: trocar status recalcula e o save tem teto', () => {
  it('modal chama togglePresenca(true) e toggle recalcula', () => {
    expect(modalSrc).toContain('onchange="togglePresenca(true)"');
    expect(appSrc).toContain('function togglePresenca(recalcular = false)');
    expect(appSrc).toContain('if (recalcular) {');
  });

  it('save individual não grava meio período acima de metade + extra', () => {
    expect(appSrc).toContain("return (presencaVal === 'Meio período' || isInformal)");
    expect(appSrc).toContain('? Math.min(totalForm, calculado) : totalForm;');
  });
});

describe('varredura: extra, falta, informal, CLT e override', () => {
  it('meio período com extra: metade + 1,5x, teto sobre total cheio', () => {
    // diária 160, meio + 2h extras = 80 + 60 = 140 (não 160 nem 220)
    expect(getPresencaCusto({
      presenca: 'Meio período', diaria: 160, hnorm: 4, hextra: 2, total: 220
    })).toBe(140);
    expect(getPresencaCusto({
      presenca: 'Meio período', diaria: 160, hnorm: 4, hextra: 2, total: 140
    })).toBe(140);
  });

  it('total manual menor que o calculado continua valendo', () => {
    expect(getPresencaCusto({
      presenca: 'Meio período', diaria: 70, hnorm: 4, hextra: 0, total: 30
    })).toBe(30);
  });

  it('Presente mantém override manual acima do calculado', () => {
    expect(getPresencaCusto({
      presenca: 'Presente', diaria: 160, hnorm: 4, hextra: 2, total: 250
    })).toBe(250);
  });

  it('falta com total gravado vale zero em qualquer soma', () => {
    expect(getPresencaCusto({ presenca: 'Falta', diaria: 70, total: 70 })).toBe(0);
    expect(presencaDiasTrabalhados({ presenca: 'Falta' })).toBe(0);
  });

  it('informal não tem extra: presente vale a diária, meio vale metade', () => {
    expect(getPresencaCusto({
      presenca: 'Presente', vinculo: 'Informal', diaria: 160, hnorm: 8, hextra: 2, total: 220
    })).toBe(160);
    expect(getPresencaCusto({
      presenca: 'Meio período', vinculo: 'Informal', diaria: 160, hnorm: 4, hextra: 2, total: 160
    })).toBe(80);
  });

  it('CLT não gera diária nem com total divergente; meio desconta salário/60 no mensal', () => {
    const maria = {
      cod: 'TR100', nome: 'Maria', funcao: 'Pedreira', vinculo: 'CLT',
      salarioBase: 3000, jornadaSemanal: 42, diaria: 70, admissao: '2026-01-01'
    };
    globalThis.DB = { trabalhadores: [maria] };
    expect(getPresencaCusto({
      data: '2026-12-23', trab: 'TR100', nome: 'Maria',
      presenca: 'Meio período', hnorm: 4, hextra: 0, diaria: 70, total: 70
    })).toBe(0);
    const fechamento = calcFechamentoCLT(maria, '2026-12', [
      { data: '2026-12-23', trab: 'TR100', nome: 'Maria', presenca: 'Meio período', hextra: 0 }
    ]);
    expect(fechamento.meiosPeriodos).toBe(1);
    expect(fechamento.descontoFalta).toBe(50); // 3000/60
  });

  it('meio período sem diária conhecida: total gravado manda (sem como conferir)', () => {
    expect(getPresencaCusto({ presenca: 'Meio período', total: 60 })).toBe(60);
  });
});
