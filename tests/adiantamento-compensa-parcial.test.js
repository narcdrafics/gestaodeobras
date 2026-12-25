// Decisão do Tony em 25/12/2026: "Parcial também compensa".
// Caixa explícito primeiro; compensação preenche a falta respeitando o
// pool do contrato (obra + empreiteiro) e a fila das medições aprovadas
// mais antigas. Aprovação pendente não compensa antes de aprovada.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  adiantamentoPendente, previewCompensacaoMedicao, aplicarCompensacaoMedicao,
  reverterCompensacaoMedicao, buildFinanceEntries
} from './utils_wrapper.js';
import aprovacoes from '../functions/aprovacoes.js';

const root = path.resolve(import.meta.dirname, '..');
const baseDb = () => ({
  financeiro: [], presenca: [], almocos: [], compras: [],
  medicao: [], orcamento: [], trabalhadores: []
});
const adiantamento = (extra = {}) => ({
  obra: 'OB001', tipo: 'Adiantamento', forn: 'Edmilson',
  destino: 'emp:Edmilson', data: '2026-12-01', real: 2000,
  status: 'Pago', valpago: 2000, ...extra
});
const medicao = (extra = {}) => ({
  obra: 'OB001', etapa: 'Revestimentos', servico: 'Serviço',
  serviceId: 'svc-a', equipe: 'Edmilson', semana: '2026-12-10',
  vtotal: 1000, pgtoStatus: 'Pendente', valpago: 0,
  aprovacao: 'Aprovada', ...extra
});

// Caso Edmilson de 25/12/2026, refeito sem o registro retroativo:
// pool 2.100; três parciais antigas faltando 100 + 920 + 420 = 1.440;
// medição nova de 2.250 só pode consumir o excedente de 660.
const casoEdmilson = () => {
  const db = baseDb();
  db.financeiro = [
    adiantamento({
      data: '2026-11-23', real: 1500, valpago: 1500,
      desc: 'Pisos e revestimentos casa 10'
    }),
    adiantamento({
      data: '2026-12-12', real: 600, valpago: 600,
      desc: 'Revestimento Casa 5'
    })
  ];
  db.medicao = [
    medicao({
      servico: 'Banheiros Casa 10', serviceId: 'svc-b10',
      semana: '2026-12-03', vtotal: 2100,
      pgtoStatus: 'Parcial', valpago: 2000
    }),
    medicao({
      servico: 'Pisos e revestimentos casa 10', serviceId: 'svc-p10',
      semana: '2026-12-03', vtotal: 1920,
      pgtoStatus: 'Parcial', valpago: 1000
    }),
    medicao({
      servico: 'Revestimentos casa 5', serviceId: 'svc-r5',
      semana: '2026-12-10', vtotal: 1920,
      pgtoStatus: 'Parcial', valpago: 1500
    }),
    medicao({
      servico: 'Banheiros casa 5', serviceId: 'svc-b5',
      semana: '2026-12-23', vtotal: 2250
    })
  ];
  return db;
};

describe('parcial também compensa — caso Edmilson', () => {
  it('exibição e gravação contam a mesma fila: antigas reservam 1.440, nova só 660', () => {
    const db = casoEdmilson();
    const antes = buildFinanceEntries(db.financeiro, [], db.medicao, []);
    const entradas = antes.all.filter(e => e.source === 'med');
    expect(entradas.map(e => e.compensacaoEsperada)).toEqual([100, 920, 420, 660]);
    expect(entradas.map(e => e.pendente)).toEqual([0, 0, 0, 1590]);
    expect(antes.kpis).toMatchObject({ total: 8190, pago: 6600, aPagar: 1590 });

    // Parcial da medição nova antes de gravar as antigas não fura a fila.
    const previaNova = previewCompensacaoMedicao(db, db.medicao[3], {
      excludeIdx: 3, parcial: true, caixaTotal: 0
    });
    expect(previaNova).toMatchObject({
      compensado: 660, reservadoFila: 1440, disponivelFila: 660,
      falta: 1590, pgtoStatus: 'Parcial', pendenteDepois: 1440
    });

    // Gravando os parciais antigos, cada um compensa a própria falta.
    const resultados = [0, 1, 2].map(i => aplicarCompensacaoMedicao(
      db, db.medicao[i], {
        excludeIdx: i, parcial: true,
        caixaTotal: db.medicao[i].valpago, caixaAntes: db.medicao[i].valpago
      }));
    expect(resultados.map(r => r.compensado)).toEqual([100, 920, 420]);
    expect(db.medicao.slice(0, 3).map(m => m.pgtoStatus))
      .toEqual(['Pago', 'Pago', 'Pago']);
    expect(adiantamentoPendente(db, 'OB001', 'Edmilson')).toBe(660);

    const baixaNova = aplicarCompensacaoMedicao(db, db.medicao[3], { excludeIdx: 3 });
    expect(baixaNova).toMatchObject({
      compensado: 660, valpago: 1590, falta: 0, pgtoStatus: 'Pago',
      pendenteDepois: 0
    });
    const depois = buildFinanceEntries(db.financeiro, [], db.medicao, []);
    expect(depois.kpis).toMatchObject({ total: 8190, pago: 8190, aPagar: 0 });
  });

  it('FIFO dos adiantamentos nas referências do parcial', () => {
    const db = casoEdmilson();
    aplicarCompensacaoMedicao(db, db.medicao[0], {
      excludeIdx: 0, parcial: true, caixaTotal: 2000, caixaAntes: 2000
    });
    aplicarCompensacaoMedicao(db, db.medicao[1], {
      excludeIdx: 1, parcial: true, caixaTotal: 1000, caixaAntes: 1000
    });
    expect(db.medicao[0].compensadoDe.map(x => [x.idx, x.valor])).toEqual([[0, 100]]);
    expect(db.medicao[1].compensadoDe.map(x => [x.idx, x.valor]))
      .toEqual([[0, 920]]);
  });
});

describe('parcial também compensa — status, falta e excedente', () => {
  it('caixa primeiro; compensação zera a falta e vira Pago, excedente fica no pool', () => {
    const db = baseDb();
    db.financeiro = [adiantamento({ real: 800, valpago: 800 })];
    db.medicao = [medicao({ pgtoStatus: 'Parcial', valpago: 300 })];
    const r = aplicarCompensacaoMedicao(db, db.medicao[0], {
      parcial: true, caixaTotal: 300, caixaAntes: 300
    });
    expect(r).toMatchObject({
      compensado: 700, valpago: 300, falta: 0,
      pgtoStatus: 'Pago', pendenteDepois: 100
    });
    expect(db.medicao[0]).toMatchObject({
      pgtoStatus: 'Pago', valpago: 300, compensado: 700, liquido: 300
    });
  });

  it('caixa + pool acima do bruto: compensação limitada à falta', () => {
    const db = baseDb();
    db.financeiro = [adiantamento({ real: 800, valpago: 800 })];
    db.medicao = [medicao({ pgtoStatus: 'Parcial', valpago: 900 })];
    const r = aplicarCompensacaoMedicao(db, db.medicao[0], {
      parcial: true, caixaTotal: 900, caixaAntes: 900
    });
    expect(r).toMatchObject({ compensado: 100, falta: 0, pendenteDepois: 700 });
  });

  it('falta restante segue Parcial com caixa e compensado separados', () => {
    const db = baseDb();
    db.financeiro = [adiantamento({ real: 200, valpago: 200 })];
    db.medicao = [medicao({ pgtoStatus: 'Parcial', valpago: 100 })];
    aplicarCompensacaoMedicao(db, db.medicao[0], {
      parcial: true, caixaTotal: 100, caixaAntes: 100
    });
    const entry = buildFinanceEntries(db.financeiro, [], db.medicao, [])
      .all.find(e => e.source === 'med');
    expect(entry).toMatchObject({
      status: 'Parcial', jaPago: 100, compensado: 200,
      compensacaoEsperada: 0, pendente: 700
    });
  });

  it('parcial só com compensação, sem caixa, é Parcial — não Pendente', () => {
    const db = baseDb();
    db.financeiro = [adiantamento({ real: 200, valpago: 200 })];
    db.medicao = [medicao({ pgtoStatus: 'Parcial', valpago: 0 })];
    aplicarCompensacaoMedicao(db, db.medicao[0], {
      parcial: true, caixaTotal: 0
    });
    expect(db.medicao[0]).toMatchObject({
      pgtoStatus: 'Parcial', valpago: 0, compensado: 200
    });
    const entry = buildFinanceEntries(db.financeiro, [], db.medicao, [])
      .all.find(e => e.source === 'med');
    expect(entry).toMatchObject({ status: 'Parcial', jaPago: 0, pendente: 800 });
  });

  it('sem caixa e sem pool, parcial vazio volta a Pendente', () => {
    const db = baseDb();
    db.medicao = [medicao({ pgtoStatus: 'Parcial', valpago: 0 })];
    const r = aplicarCompensacaoMedicao(db, db.medicao[0], {
      parcial: true, caixaTotal: 0
    });
    expect(r).toMatchObject({ compensado: 0, falta: 1000, pgtoStatus: 'Pendente' });
  });

  it('baixa com caixa informado insuficiente não vira Pago', () => {
    const db = baseDb();
    db.financeiro = [adiantamento({ real: 200, valpago: 200 })];
    db.medicao = [medicao()];
    const r = aplicarCompensacaoMedicao(db, db.medicao[0], {
      caixaAntes: 0, caixaAgora: 100
    });
    expect(r).toMatchObject({
      compensado: 200, valpago: 100, falta: 700, pgtoStatus: 'Parcial'
    });
  });

  it('parcial já compensada recebe adicional esperado quando o pool cresce', () => {
    const db = baseDb();
    db.financeiro = [
      adiantamento({ real: 200, valpago: 200 }),
      adiantamento({ data: '2026-12-11', real: 300, valpago: 300 })
    ];
    db.medicao = [medicao({
      pgtoStatus: 'Parcial', valpago: 100, compensado: 200, liquido: 800,
      compensadoDe: [{ idx: 0, data: '2026-12-01', forn: 'Edmilson', valor: 200 }]
    })];
    const entry = buildFinanceEntries(db.financeiro, [], db.medicao, [])
      .all.find(e => e.source === 'med');
    expect(entry).toMatchObject({
      status: 'Parcial', jaPago: 100, compensado: 200,
      compensacaoEsperada: 300, compensavel: 500, pendente: 400
    });
  });
});

describe('aprovação pendente não compensa antes de aprovada', () => {
  it('prévia/aplicação retornam null e exibição não reserva', () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [medicao({
      aprovacao: 'Pendente', pgtoStatus: 'Parcial', valpago: 100
    })];
    expect(previewCompensacaoMedicao(db, db.medicao[0], {
      parcial: true, caixaTotal: 100
    })).toBeNull();
    expect(aplicarCompensacaoMedicao(db, db.medicao[0], {
      parcial: true, caixaTotal: 100
    })).toBeNull();
    expect('compensado' in db.medicao[0]).toBe(false);
    const entry = buildFinanceEntries(db.financeiro, [], db.medicao, [])
      .all.find(e => e.source === 'med');
    expect(entry).toMatchObject({
      compensavel: 0, compensacaoEsperada: 0, jaPago: 100, pendente: 900
    });
  });

  it('medição antiga pendente de aprovação não reserva a fila da nova aprovada', () => {
    const db = baseDb();
    db.financeiro = [adiantamento({ real: 500, valpago: 500 })];
    db.medicao = [
      medicao({
        semana: '2026-12-01', aprovacao: 'Pendente',
        pgtoStatus: 'Parcial', valpago: 0
      }),
      medicao({ semana: '2026-12-10' })
    ];
    const r = previewCompensacaoMedicao(db, db.medicao[1], {
      excludeIdx: 1, parcial: true, caixaTotal: 0
    });
    expect(r).toMatchObject({ reservadoFila: 0, compensado: 500 });
  });

  it('aprovar depois registra a compensação do parcial já pago em caixa', () => {
    const db = baseDb();
    db.financeiro = [adiantamento({ real: 500, valpago: 500 })];
    db.medicao = [medicao({
      aprovacao: 'Pendente', pgtoStatus: 'Parcial', valpago: 100
    })];
    db.medicao[0].aprovacao = 'Aprovada';
    aplicarCompensacaoMedicao(db, db.medicao[0], {
      parcial: true, caixaTotal: 100, caixaAntes: 100
    });
    expect(db.medicao[0]).toMatchObject({
      pgtoStatus: 'Parcial', valpago: 100, compensado: 500
    });
  });
});

describe('reversão e edição do parcial compensado', () => {
  it('editar o caixa recalcula a compensação e devolve o excedente ao pool', () => {
    const db = baseDb();
    db.financeiro = [adiantamento({ real: 800, valpago: 800 })];
    db.medicao = [medicao({ pgtoStatus: 'Parcial', valpago: 100 })];
    aplicarCompensacaoMedicao(db, db.medicao[0], {
      parcial: true, caixaTotal: 100, caixaAntes: 100
    });
    expect(db.medicao[0].compensado).toBe(800);
    expect(adiantamentoPendente(db, 'OB001', 'Edmilson')).toBe(0);

    aplicarCompensacaoMedicao(db, db.medicao[0], {
      parcial: true, caixaTotal: 600, caixaAntes: 100
    });
    expect(db.medicao[0]).toMatchObject({
      pgtoStatus: 'Pago', valpago: 600, compensado: 400
    });
    expect(adiantamentoPendente(db, 'OB001', 'Edmilson')).toBe(400);
  });

  it('reverter apaga a compensação, mantém caixa parcial e o pool volta', () => {
    const db = baseDb();
    db.financeiro = [adiantamento({ real: 500, valpago: 500 })];
    db.medicao = [medicao({ pgtoStatus: 'Parcial', valpago: 100 })];
    aplicarCompensacaoMedicao(db, db.medicao[0], {
      parcial: true, caixaTotal: 100, caixaAntes: 100
    });
    const reversao = reverterCompensacaoMedicao(db.medicao[0]);
    expect(reversao).toMatchObject({ compensado: 500, caixaEstornado: 0 });
    expect(db.medicao[0]).toMatchObject({ pgtoStatus: 'Parcial', valpago: 100 });
    expect('compensado' in db.medicao[0]).toBe(false);
    expect(adiantamentoPendente(db, 'OB001', 'Edmilson')).toBe(500);
  });

  it('excluir a medição devolve o compensado ao pool por derivação', () => {
    const db = casoEdmilson();
    aplicarCompensacaoMedicao(db, db.medicao[1], {
      excludeIdx: 1, parcial: true, caixaTotal: 1000, caixaAntes: 1000
    });
    expect(adiantamentoPendente(db, 'OB001', 'Edmilson')).toBe(1180);
    db.medicao.splice(1, 1);
    expect(adiantamentoPendente(db, 'OB001', 'Edmilson')).toBe(2100);
  });
});

describe('servidor — parcial, fila e aprovação na aplicação', () => {
  const estadoServidor = () => {
    const db = casoEdmilson();
    return {
      financeiro: db.financeiro,
      medicao: db.medicao,
      orcamento: [
        { id: 'svc-b10', obra: 'OB001', desc: 'Banheiros Casa 10', empreiteiro: 'Edmilson', vtotal: 2100 },
        { id: 'svc-p10', obra: 'OB001', desc: 'Pisos casa 10', empreiteiro: 'Edmilson', vtotal: 1920 },
        { id: 'svc-r5', obra: 'OB001', desc: 'Revestimentos casa 5', empreiteiro: 'Edmilson', vtotal: 1920 },
        { id: 'svc-b5', obra: 'OB001', desc: 'Banheiros casa 5', empreiteiro: 'Edmilson', vtotal: 2250 }
      ],
      trabalhadores: []
    };
  };

  it('fechamento parcial aprovado compensa só o excedente da fila', () => {
    const estado = estadoServidor();
    const item = {
      ...estado.medicao[3], qreal: 1, vunit: 2250,
      pgtoStatus: 'Parcial', valpago: 0, aprovacao: 'Pendente'
    };
    const efeitos = aprovacoes.construirEfeitos(null, 't1', {
      tipo: 'medicao_fechamento',
      payload: { indice: 3, item },
      decididoPor: 'uid-admin'
    }, estado, Date.UTC(2026, 11, 25));
    const gravada = efeitos.updates['tenants/t1/medicao'][3];
    expect(gravada).toMatchObject({
      aprovacao: 'Aprovado', pgtoStatus: 'Parcial',
      valpago: 0, compensado: 660, liquido: 1590
    });
  });

  it('correção de parcial aprovada recalcula sobre a falta, preservando caixa', () => {
    const estado = estadoServidor();
    estado.medicao = [estado.medicao[1]];
    estado.medicao[0] = {
      ...estado.medicao[0], qreal: 1, vunit: 1920, qprev: 1
    };
    const efeitos = aprovacoes.construirEfeitos(null, 't1', {
      tipo: 'medicao_correcao',
      payload: {
        indice: 0, obra: 'OB001', motivo: 'Conferência',
        antes: {
          obra: 'OB001', etapa: 'Revestimentos',
          servico: 'Pisos e revestimentos casa 10',
          semana: '2026-12-03', qreal: 1
        },
        depois: {
          semana: '2026-12-03', etapa: 'Revestimentos',
          servico: 'Pisos e revestimentos casa 10',
          serviceId: 'svc-p10', equipe: 'Edmilson',
          qreal: 1, vunit: 2000, qprev: 1, photos: []
        }
      },
      decididoPor: 'uid-admin', solicitadoPor: 'uid-enc'
    }, estado, Date.UTC(2026, 11, 25));
    const gravada = efeitos.updates['tenants/t1/medicao'][0];
    // Total corrigido 2.000, caixa 1.000, pool 2.100 sem fila antiga.
    expect(gravada).toMatchObject({
      vtotal: 2000, pgtoStatus: 'Pago', valpago: 1000,
      compensado: 1000, liquido: 1000
    });
  });
});

describe('fiação no cliente', () => {
  const appSrc = fs.readFileSync(path.join(root, 'public/js/app_core.js'), 'utf8');

  it('salvar parcial e aprovar medição chamam a compensação parcial', () => {
    expect(appSrc).toContain("statusPgto === 'Parcial'");
    expect(appSrc).toContain('parcial: true,\n      caixaTotal: valPago');
    expect(appSrc).toContain("m.pgtoStatus === 'Parcial'");
    expect(appSrc).toContain('parcial: true, caixaTotal: parseMoney(m.valpago)');
  });

  it('valor no Financeiro separa caixa, compensado/esperado e falta', () => {
    expect(appSrc).toContain('`${fmt(entry.jaPago)} caixa`');
    expect(appSrc).toContain('`${fmt(compensado)} compensado`');
    expect(appSrc).toContain('`${fmt(esperado)} compensável`');
    expect(appSrc).toContain('falta ${fmt(entry.pendente)}');
  });
});
