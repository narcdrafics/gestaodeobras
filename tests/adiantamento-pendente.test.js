// tests/adiantamento-pendente.test.js
// Branch 1 do plano de adiantamentos a empreiteiros (13/12/2026): função
// pura adiantamentoPendente(db, obra, empreiteiro) = adiantamentos pagos do
// contrato (obra + empreiteiro, nome normalizado) menos as compensações já
// registradas nas medições (campo `compensado`; medição antiga sem o campo
// vale 0). Só leitura: nenhuma baixa de medição muda nesta branch, e o
// `aCompensar` exibido no orçamento (pago - medido) continua o mesmo — os
// dois divergem até a compensação ser registrada, e o teste fixa isso.
import { describe, it, expect } from 'vitest';
import { adiantamentoPendente, buildOrcamentoBoard } from './utils_wrapper.js';

const baseDb = () => ({
  financeiro: [], presenca: [], almocos: [], compras: [],
  medicao: [], orcamento: [], trabalhadores: []
});

const adiantamento = (extra = {}) => ({
  obra: 'OB1', etapa: 'Fundação', tipo: 'Adiantamento', forn: 'Edmilson',
  real: 2000, status: 'Pago', ...extra
});

describe('adiantamentoPendente — exemplo canônico', () => {
  // Contrato 10.000; medição 1 de 3.000 paga; adiantamento de 2.000;
  // medição 2 de 4.000 compensando os 2.000 -> líquido 2.000,
  // executado = pago = 7.000, saldo 3.000, pendente 0.
  const dbCanonico = (comMedicao2) => {
    const db = baseDb();
    db.orcamento = [{ obra: 'OB1', etapa: 'Fundação', desc: 'Estrutura', empreiteiro: 'Edmilson', qtd: 1, vtotal: 10000, id: 'svc-a' }];
    db.medicao = [
      { obra: 'OB1', etapa: 'Fundação', servico: 'Estrutura', serviceId: 'svc-a', equipe: 'Edmilson', qreal: 0.3, vtotal: 3000, pgtoStatus: 'Pago', valpago: 3000, aprovacao: 'Aprovada' }
    ];
    if (comMedicao2) {
      db.medicao.push({ obra: 'OB1', etapa: 'Fundação', servico: 'Estrutura', serviceId: 'svc-a', equipe: 'Edmilson', qreal: 0.4, vtotal: 4000, pgtoStatus: 'Pago', valpago: 2000, compensado: 2000, aprovacao: 'Aprovada' });
    }
    db.financeiro = [adiantamento()];
    return db;
  };

  it('antes da medição 2, o pendente é o adiantamento inteiro', () => {
    expect(adiantamentoPendente(dbCanonico(false), 'OB1', 'Edmilson')).toBe(2000);
  });

  it('depois da compensação registrada, pendente zera e as contas fecham', () => {
    const db = dbCanonico(true);
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(0);
    const executado = db.medicao.reduce((a, m) => a + m.vtotal, 0);
    const caixa = db.financeiro[0].real
      + db.medicao.reduce((a, m) => a + m.valpago, 0);
    expect(executado).toBe(7000);
    expect(caixa).toBe(7000);
    expect(10000 - executado).toBe(3000);
  });
});

describe('adiantamentoPendente — compensação parcial e soma', () => {
  it('medição menor que o pendente: resto continua pendente', () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [{ obra: 'OB1', equipe: 'Edmilson', vtotal: 1500, pgtoStatus: 'Pago', valpago: 0, compensado: 1500, aprovacao: 'Aprovada' }];
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(500);
  });

  it('vários adiantamentos somam; parcial conta só o pago; pendente não entra', () => {
    const db = baseDb();
    db.financeiro = [
      adiantamento({ real: 1200 }),
      adiantamento({ real: 800 }),
      adiantamento({ real: 1000, valpago: 400, status: 'Parcial' }),
      adiantamento({ real: 5000, status: 'Pendente' }),
      adiantamento({ real: 700, tipo: 'Empreiteiro' })
    ];
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(2400);
  });

  it('medição antiga sem campo compensado vale zero', () => {
    const db = baseDb();
    db.financeiro = [adiantamento()];
    db.medicao = [{ obra: 'OB1', equipe: 'Edmilson', vtotal: 3000, pgtoStatus: 'Pago', valpago: 3000 }];
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(2000);
  });

  it('pendente nunca é negativo', () => {
    const db = baseDb();
    db.financeiro = [adiantamento({ real: 1000 })];
    db.medicao = [{ obra: 'OB1', equipe: 'Edmilson', vtotal: 4000, compensado: 2500, aprovacao: 'Aprovada' }];
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(0);
  });
});

describe('adiantamentoPendente — identificação do contrato', () => {
  it('outra obra e outro empreiteiro não entram; nome casa normalizado', () => {
    const db = baseDb();
    db.financeiro = [
      adiantamento({ forn: 'EDMILSON ', real: 2000 }),
      adiantamento({ obra: 'OB2', real: 9000 }),
      adiantamento({ forn: 'Outro', real: 7000 })
    ];
    db.medicao = [
      { obra: 'OB2', equipe: 'Edmilson', vtotal: 9000, compensado: 9000, aprovacao: 'Aprovada' },
      { obra: 'OB1', equipe: 'Outro', vtotal: 7000, compensado: 7000, aprovacao: 'Aprovada' }
    ];
    expect(adiantamentoPendente(db, 'OB1', 'edmilson')).toBe(2000);
    expect(adiantamentoPendente(db, 'OB2', 'Edmilson')).toBe(0);
  });

  it('casa pelo trabalhador vinculado e pelo destino explícito', () => {
    const db = baseDb();
    db.trabalhadores = [{ cod: 'TR001', nome: 'Edmilson' }];
    db.financeiro = [
      adiantamento({ forn: 'Apelido', trab: 'TR001', destino: 'trab:TR001', real: 250 }),
      adiantamento({ forn: '', destino: 'emp:Edmilson', real: 350 })
    ];
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(600);
  });

  it('adiantamento com serviceId entra; sem obra conta como legado', () => {
    const db = baseDb();
    db.financeiro = [
      adiantamento({ serviceId: 'svc-a', real: 300 }),
      adiantamento({ obra: '', real: 200 })
    ];
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(500);
  });

  it('compensação casa pela linha do orçamento e rejeitada não desconta', () => {
    const db = baseDb();
    db.orcamento = [{ obra: 'OB1', etapa: 'Fundação', desc: 'Sapatas', empreiteiro: 'Edmilson', qtd: 10, vtotal: 10000, id: 'svc-a' }];
    db.financeiro = [adiantamento()];
    db.medicao = [
      { obra: 'OB1', servico: 'Sapatas', serviceId: 'svc-a', vtotal: 1500, compensado: 1500, aprovacao: 'Aprovada' },
      { obra: 'OB1', equipe: 'Edmilson', vtotal: 500, compensado: 500, aprovacao: 'Rejeitada' }
    ];
    expect(adiantamentoPendente(db, 'OB1', 'Edmilson')).toBe(500);
  });

  it('sem empreiteiro ou db vazio, pendente é zero', () => {
    expect(adiantamentoPendente(baseDb(), 'OB1', 'Edmilson')).toBe(0);
    expect(adiantamentoPendente(null, 'OB1', 'Edmilson')).toBe(0);
    expect(adiantamentoPendente(baseDb(), 'OB1', '')).toBe(0);
  });
});

describe('orçamento — pendente ao lado do aCompensar, sem trocar o exibido', () => {
  it('divergência conhecida: medido não pago desconta do aCompensar, não do pendente', () => {
    const db = baseDb();
    db.orcamento = [{ obra: 'OB1', etapa: 'Fundação', desc: 'Sapatas', empreiteiro: 'Edmilson', qtd: 20, vtotal: 2000, id: 'svc-a' }];
    db.medicao = [{ obra: 'OB1', etapa: 'Fundação', servico: 'Sapatas', serviceId: 'svc-a', qreal: 8, vtotal: 800, pgtoStatus: 'Pendente' }];
    db.financeiro = [adiantamento({ real: 1200 })];

    const resumo = buildOrcamentoBoard(db, { obra: 'OB1' }).linhas[0].resumoEmpreiteiro;
    expect(resumo.aCompensar).toBe(400);
    expect(resumo.adiantamentoPendente).toBe(1200);
  });
});
