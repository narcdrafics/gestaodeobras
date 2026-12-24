// Varredura da classe inteira (pedido do Tony, 24/12/2026): conferir
// cada tipo de funcionario em folha aberta (saldoDiarista) x financeiro
// (buildFinanceEntries) x modal/lista, procurando divergencia de recorte
// ou de regra. Tabela de conferencia na entrega da branch.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  saldoDiarista, buildFinanceEntries, adiantamentoPendente,
  calcCustoPresenca, calcFechamentoCLT
} from './utils_wrapper.js';

const root = path.resolve(import.meta.dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');

const trab = (over = {}) => ({
  cod: 'TR100', nome: 'Teste', funcao: 'Pedreiro', vinculo: 'Diarista',
  diaria: 160, admissao: '2026-01-01', status: 'Ativo', ...over
});
const pres = (over = {}) => ({
  data: '2026-12-21', obra: 'OB001', nome: 'Teste', trab: 'TR100',
  presenca: 'Presente', hnorm: 8, hextra: 0, diaria: 160, total: 160,
  pgtoStatus: 'Pendente', valpago: 0, ...over
});
const financeiroPresencas = (db) => buildFinanceEntries(
  db.financeiro || [], db.presenca || [], db.medicao || [], [],
  { trabalhadores: db.trabalhadores, orcamento: db.orcamento || [], obras: [] });

describe('conferencia por tipo — folha aberta x financeiro x saldo', () => {
  it('diarista presente: diaria cheia igual nas tres superficies', () => {
    const t = trab();
    const db = { trabalhadores: [t], presenca: [pres()], financeiro: [] };
    const saldo = saldoDiarista(db, t, { obra: 'OB001', data: '2026-12-24' });
    const fin = financeiroPresencas(db);
    expect(saldo.folhaAbertaLiquida).toBe(160);
    expect(saldo.saldo).toBe(160);
    expect(fin.kpis).toMatchObject({ total: 160, aPagar: 160 });
  });

  it('meio periodo: metade da diaria, extra 1,5x por cima', () => {
    const t = trab();
    // 80 + 2h x (160/8) x 1,5 = 80 + 60 = 140
    const p = pres({ presenca: 'Meio período', hnorm: 4, hextra: 2, total: 140 });
    const db = { trabalhadores: [t], presenca: [p], financeiro: [] };
    expect(calcCustoPresenca({ diaria: 160, presenca: 'Meio período', hnorm: 4, hextra: 2 })).toBe(140);
    expect(saldoDiarista(db, t, { obra: 'OB001', data: '2026-12-24' }).folhaAbertaLiquida).toBe(140);
    expect(financeiroPresencas(db).kpis).toMatchObject({ total: 140, aPagar: 140 });
  });

  it('extra 1,5x dia comum e domingo: diarista nao tem extra de 100%', () => {
    const t = trab();
    // 2026-12-20 e domingo; diarista: 160 + 2 x 20 x 1,5 = 220 nos dois dias
    const db = {
      trabalhadores: [t],
      presenca: [
        pres({ data: '2026-12-19', hextra: 2, total: 220 }),
        pres({ data: '2026-12-20', hextra: 2, total: 220 })
      ],
      financeiro: []
    };
    expect(saldoDiarista(db, t, { obra: 'OB001', data: '2026-12-24' }).folhaAbertaLiquida).toBe(440);
    expect(financeiroPresencas(db).kpis.aPagar).toBe(440);
  });

  it('falta e folga/feriado: zero em folha, saldo e financeiro', () => {
    const t = trab();
    const db = {
      trabalhadores: [t],
      presenca: [
        pres({ presenca: 'Falta', hnorm: 0, hextra: 2, total: 160 }),
        pres({ data: '2026-12-22', presenca: 'Falta', hnorm: 0, total: 0 })
      ],
      financeiro: []
    };
    const saldo = saldoDiarista(db, t, { obra: 'OB001', data: '2026-12-24' });
    expect(saldo.folhaAbertaLiquida).toBe(0);
    expect(saldo.saldo).toBe(0);
    expect(financeiroPresencas(db).kpis).toMatchObject({ total: 0, aPagar: 0 });
    // Na folha em lote a falta vira "Folgas/feriados" sem devido.
    expect(appSrc).toContain("normNome(p.presenca) === 'falta'");
  });

  it('informal: sem hora extra; total gravado manda igual em tudo', () => {
    const t = trab({ vinculo: 'Informal' });
    expect(calcCustoPresenca({ diaria: 160, presenca: 'Presente', hnorm: 8, hextra: 2, isInformal: true })).toBe(160);
    const db = {
      trabalhadores: [t],
      presenca: [pres({ vinculo: 'Informal', hextra: 2, total: 160 })],
      financeiro: []
    };
    expect(saldoDiarista(db, t, { obra: 'OB001', data: '2026-12-24' }).folhaAbertaLiquida).toBe(160);
    expect(financeiroPresencas(db).kpis.aPagar).toBe(160);
  });

  it('registro antigo sem total gravado: folha nao some, financeiro cobra igual', () => {
    const t = trab();
    const db = {
      trabalhadores: [t],
      presenca: [pres({ total: 0, hextra: 2 })], // calculado: 160 + 60 = 220
      financeiro: []
    };
    const saldo = saldoDiarista(db, t, { obra: 'OB001', data: '2026-12-24' });
    expect(saldo.folhaAbertaLiquida).toBe(220);
    expect(saldo.saldo).toBe(220);
    expect(financeiroPresencas(db).kpis).toMatchObject({ total: 220, aPagar: 220 });
    expect(appSrc).toContain('window.getPresencaCusto(p)');
  });

  it('CLT mensal: sem saldo de diaria; liquido/custo/provisoes so no fechamento', () => {
    const t = trab({ vinculo: 'CLT', salarioBase: 2000, jornadaSemanal: 42 });
    const db = {
      trabalhadores: [t],
      presenca: [pres({ total: 160 }), pres({ data: '2026-12-22', presenca: 'Falta', hnorm: 0, total: 0 })],
      financeiro: []
    };
    const saldo = saldoDiarista(db, t, { obra: 'OB001', data: '2026-12-24' });
    expect(saldo.ehCLT).toBe(true);
    expect(saldo.folhaAbertaLiquida).toBe(0);
    // Presenca de CLT nao vira diaria no financeiro.
    expect(financeiroPresencas(db).kpis).toMatchObject({ total: 0, aPagar: 0 });
    const fech = calcFechamentoCLT(t, '2026-12', db.presenca, {});
    // Remuneracao 2000 - falta 66,67 = 1933,33; custo = remuneracao +
    // FGTS 8% + patronal 28,8% (sem VT/VA); provisoes fora do custo.
    expect(fech.remuneracao).toBe(1933.33);
    expect(fech.fgts).toBe(154.67);
    expect(fech.patronal).toBe(556.8);
    expect(fech.custoMes).toBe(2644.8);
    expect(fech.liquido).toBeLessThan(fech.remuneracao);
    expect(fech.provisoes.total).toBe(388.89);
    expect(fech.custoComProvisoes).toBe(3033.69);
    // Financeiro com CLT: custo do mes uma vez, pendente = custo.
    const fin = buildFinanceEntries([], db.presenca, [], [], {
      trabalhadores: [t], incluirCLT: true,
      dataInicio: '2026-12-01', dataFim: '2026-12-31'
    });
    expect(fin.kpis).toMatchObject({ total: 2644.8, aPagar: 2644.8 });
    expect(fin.all.find(e => e.source === 'clt').clt.liquido).toBe(fech.liquido);
  });

  it('CLT sem salario base e diarista em todas as superficies (legado)', () => {
    const t = trab({ vinculo: 'CLT', salarioBase: 0 });
    const db = { trabalhadores: [t], presenca: [pres()], financeiro: [] };
    const saldo = saldoDiarista(db, t, { obra: 'OB001', data: '2026-12-24' });
    expect(saldo.ehCLT).toBe(false);
    expect(saldo.folhaAbertaLiquida).toBe(160);
    expect(financeiroPresencas(db).kpis.aPagar).toBe(160);
  });

  it('empreiteiro com adiantamento: compensa medicao, custo uma vez, liquido nunca negativo', () => {
    const db = {
      trabalhadores: [],
      orcamento: [{ obra: 'OB001', etapa: 'Alvenaria', desc: 'Parede', empreiteiro: 'Edmilson', vtotal: 10000, id: 'svc-1' }],
      presenca: [],
      medicao: [{
        data: '2026-12-20', semana: '2026-12-20', obra: 'OB001', equipe: 'Edmilson',
        servico: 'Parede', etapa: 'Alvenaria', vtotal: 4000,
        pgtoStatus: 'Pendente', valpago: 0, aprovacao: 'Aprovada', serviceId: 'svc-1'
      }],
      financeiro: [{
        data: '2026-12-18', obra: 'OB001', tipo: 'Adiantamento', forn: 'Edmilson',
        destino: 'emp:Edmilson', real: 2000, status: 'Pago', valpago: 2000
      }]
    };
    expect(adiantamentoPendente(db, 'OB001', 'Edmilson')).toBe(2000);
    const fin = financeiroPresencas(db);
    const med = fin.all.find(e => e.source === 'med');
    const adiant = fin.all.find(e => e.source === 'fin');
    expect(med).toMatchObject({ custo: 4000, pendente: 2000, compensavel: 2000 });
    expect(adiant).toMatchObject({ categoria: 'adiantamento', custo: 0, jaPago: 2000 });
    // Custo 4.000 uma vez; caixa pago 2.000; a pagar liquido 2.000.
    expect(fin.kpis).toMatchObject({ total: 4000, pago: 2000, aPagar: 2000 });
  });

  it('empreiteiro tambem cadastrado como trabalhador: destino decide o pool', () => {
    const t = trab({ nome: 'Edmilson' });
    const db = {
      trabalhadores: [t],
      orcamento: [{ obra: 'OB001', etapa: 'Alvenaria', desc: 'Parede', empreiteiro: 'Edmilson', vtotal: 10000, id: 'svc-1' }],
      presenca: [pres({ nome: 'Edmilson' })],
      medicao: [],
      financeiro: [
        { data: '2026-12-18', obra: 'OB001', tipo: 'Adiantamento', forn: 'Edmilson', destino: 'emp:Edmilson', real: 700, status: 'Pago', valpago: 700 },
        { data: '2026-12-19', obra: 'OB001', tipo: 'Adiantamento', forn: 'Edmilson', trab: 'TR100', destino: 'trab:TR100', pagamentoDiarista: true, real: 100, status: 'Pago', valpago: 100 }
      ]
    };
    // Pool do empreiteiro so com o destino emp:; folha do diarista so
    // abate o pagamentoDiarista (160 - 100 = 60).
    expect(adiantamentoPendente(db, 'OB001', 'Edmilson')).toBe(700);
    const saldo = saldoDiarista(db, t, { obra: 'OB001', data: '2026-12-24' });
    expect(saldo.folhaAbertaLiquida).toBe(60);
    expect(saldo.pagoManual).toBe(100);
  });
});
